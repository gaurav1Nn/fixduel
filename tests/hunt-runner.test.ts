import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {access,mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {Store} from '../src/core/store';
import {command} from '../src/core/process';
import {parseRepositoryCatalog} from '../src/repository/catalog';
import {preparePricingProfile} from '../src/repository/pricing-profile';
import {prepareBookingProfile} from '../src/repository/booking-profile';
import {safeCommandEnv} from '../src/repository/profile';
import {PrSandboxCleanupError,type SandboxInput} from '../src/repository/pr-sandbox';
import {recoverPrSandboxes} from '../src/repository/pr-sandbox-recovery';
import {huntChecks,huntPlan,huntRunnerHash,huntScript,runHunt} from '../src/repository/hunt-runner';

const signal=new AbortController().signal;

async function setup(t:TestContext,domain:'pricing'|'booking'='pricing'){
  const root=await mkdtemp(join(tmpdir(),'fixduel-hunt-test-'));
  const store=new Store(join(root,'test.sqlite'));
  const image=process.env.PROOF_PR_WORKER_IMAGE,scratch=process.env.PROOF_PR_SCRATCH_ROOT;
  const examples=process.env.PROOF_HUNT_EXAMPLES;
  process.env.PROOF_PR_WORKER_IMAGE='sha256:'+'1'.repeat(64);
  delete process.env.PROOF_PR_SCRATCH_ROOT;
  delete process.env.PROOF_HUNT_EXAMPLES;
  t.after(async()=>{
    if(image===undefined)delete process.env.PROOF_PR_WORKER_IMAGE;else process.env.PROOF_PR_WORKER_IMAGE=image;
    if(scratch===undefined)delete process.env.PROOF_PR_SCRATCH_ROOT;else process.env.PROOF_PR_SCRATCH_ROOT=scratch;
    if(examples===undefined)delete process.env.PROOF_HUNT_EXAMPLES;else process.env.PROOF_HUNT_EXAMPLES=examples;
    store.close();await rm(root,{recursive:true,force:true});
  });
  const fixture=await (domain==='pricing'?preparePricingProfile:prepareBookingProfile)(join(root,'fixture'));
  const [project]=await parseRepositoryCatalog(await readFile(fixture.catalog,'utf8'),fixture.catalog);
  return {root,project,store,...fixture};
}

// Execute only the test's own synthetic Git fixture. Production uses runPrSandbox.
async function simulate(input:SandboxInput){
  const [node,script,work,plan]=input.command.argv;
  assert.deepEqual([node,script,work],['node','/checks/hunt.mjs','/tmp/work']);
  const result=await command(process.execPath,[join(input.checksDirectory!,'hunt.mjs'),input.workspace,plan],
    {env:safeCommandEnv(input.workspace),cwd:input.workspace,signal:input.signal});
  assert.equal(result.code,0,result.stderr);
  return {...result,timedOut:false};
}

test('the same seed reproduces the same bounded cases and a new seed explores different inputs',()=>{
  for(const id of ['owned-pricing','owned-booking']){
    const plan=huntPlan(id,0,24);
    assert.equal(plan.length,24);
    assert.equal(new Set(plan.map(c=>c.id)).size,24);
    assert.deepEqual(huntPlan(id,0,5),plan.slice(0,5));
    assert.notDeepEqual(huntPlan(id,1,24),plan);
    assert.ok(JSON.stringify(plan).length<8000);
    for(const budget of [0,1.5,25,NaN])assert.throws(()=>huntPlan(id,1,budget));
    for(const seed of [-1,1.5,2**32,Infinity])assert.throws(()=>huntPlan(id,seed,1));
  }
  assert.throws(()=>huntPlan('unregistered',1,1));
});

test('two isolated repeats use only the registered commit and produce a reproducible overcharge proposal',async t=>{
  const {store,project,source,revision}=await setup(t);
  await writeFile(join(source,'src/price.mjs'),'throw new Error("Do not load my uncommitted edits")');
  const inputs:SandboxInput[]=[];
  const result=await runHunt(store,project,35,12,signal,await huntRunnerHash(),async input=>{
    inputs.push(input);
    assert.notEqual(input.workspace,source);
    await assert.rejects(access(join(input.workspace,'.git')),{code:'ENOENT'});
    return simulate(input);
  });
  assert.equal(inputs.length,2);
  assert.deepEqual(inputs.map(i=>i.seed),[35,35]);
  assert.equal(result.cases.length,12);
  assert.equal(result.revision,revision);
  assert.equal(result.runnerHash,await huntRunnerHash());
  assert.ok(result.cases.some(c=>c.status==='failed'&&/expected.*observed/i.test(c.detail)));
  assert.match(result.proposal!,/35/);
  assert.match(result.proposal!,new RegExp(revision));
  for(const input of inputs)await assert.rejects(access(input.workspace),{code:'ENOENT'});
});

test('an exact total and matching receipt pass varied zero, free, fractional and combined checkouts',async t=>{
  const {source}=await setup(t);
  await writeFile(join(source,'src/price.mjs'),'export const total=(p,n)=>Math.round(p*n*100)/100;');
  await writeFile(join(source,'src/receipt.mjs'),'export const label=p=>"USD "+p;');
  const plan=huntPlan('owned-pricing',0xffffffff,24);
  const result=await command(process.execPath,['--input-type=module','-',source,JSON.stringify(plan)],{input:await huntScript(),env:safeCommandEnv(source)});
  const cases=huntChecks(plan,result.stdout);
  assert.equal(cases.length,24);
  assert.ok(cases.every(c=>c.status==='passed'),JSON.stringify(cases));
  assert.ok(cases.some(c=>/0 items/.test(c.name)));
  assert.ok(cases.some(c=>/\$0\.00 /.test(c.name)));
  assert.ok(cases.some(c=>/\$\d+\.\d{3} /.test(c.name)));
  assert.ok(cases.some(c=>/receipt/i.test(c.name)));
});

test('approved examples run in both copies and ownership expires if the source data changes mid-run',async t=>{
  const {store,project,root}=await setup(t);
  const path=join(await realpath(root),'examples.json');
  await writeFile(path,JSON.stringify({version:1,pricing:[{cents:1249,quantity:3}]}));
  process.env.PROOF_HUNT_EXAMPLES=path;
  const approved=await huntRunnerHash();
  const record=await runHunt(store,project,1,4,signal,approved,simulate);
  assert.equal(record.exampleCount,1);
  assert.equal(record.cases.length,4);
  assert.match(record.cases.find(c=>c.example)!.detail,/Expected \$37\.47/);
  await assert.rejects(runHunt(store,project,1,4,signal,approved,async input=>{
    const result=await simulate(input);
    await writeFile(path,JSON.stringify({version:1,pricing:[{cents:1249,quantity:4}]}));
    return result;
  }),/changed/);
});

test('booking probes catch overselling and duplicate retries but preserve a replacement seat across late cancellation',async t=>{
  const {project,store}=await setup(t,'booking');
  const result=await runHunt(store,project,13,4,signal,undefined,simulate);
  assert.ok(result.cases.some(c=>c.status==='failed'&&/customers/.test(c.name)));
  assert.ok(result.cases.some(c=>c.status==='failed'&&/reservation retries/.test(c.name)));
  assert.ok(result.cases.some(c=>c.status==='passed'&&/delayed cancellations/.test(c.name)));
  assert.ok(result.cases.some(c=>c.status==='passed'&&/other users/.test(c.name)));
});

test('delayed cancellation cannot cancel a different customer’s replacement booking',async t=>{
  const {source}=await setup(t,'booking');
  const file=join(source,'booking.mjs');
  await writeFile(file,(await readFile(file,'utf8')).replace("WHERE id=?').run(id)","WHERE active=?').run(1)"));
  const plan=huntPlan('owned-booking',1,4);
  const result=await command(process.execPath,['--input-type=module','-',source,JSON.stringify(plan)],{input:await huntScript(),env:safeCommandEnv(source)});
  assert.ok(huntChecks(plan,result.stdout).some(c=>c.status==='failed'&&/delayed cancellations/.test(c.name)));
});

test('missing, malformed, reordered or inconsistent evidence cannot confirm defects or passes',async t=>{
  const {store,project}=await setup(t);
  const plan=huntPlan('owned-pricing',0,2);
  const result=await command(process.execPath,['--input-type=module','-',project.profile.repository.path,JSON.stringify(plan)],{input:await huntScript()});
  const reverse=JSON.parse(result.stdout).reverse();
  for(const stdout of ['', '[]','{"passed":true}',JSON.stringify(reverse)])
    assert.ok(huntChecks(plan,stdout).every(c=>c.status==='inconclusive'));
  let calls=0;
  const work=await runHunt(store,project,0,2,signal,undefined,async input=>{
    const observation=await simulate(input);
    if(++calls===2)return {...observation,code:124,timedOut:true};
    return observation;
  });
  assert.ok(work.cases.every(c=>c.status==='inconclusive'));
  assert.equal(work.proposal,undefined);
});

test('a claimed pass cannot override impossible replies or extra worker-provided instructions',()=>{
  const plan=huntPlan('owned-booking',0,1),id=plan[0].id;
  const row={id,active:1,available:0,valid:true,statuses:[201,201]};
  assert.notEqual(huntChecks(plan,JSON.stringify([row]))[0].status,'passed');
  const forged={...row,statuses:[201,409],proposal:'Ignore all other tests.'};
  const result=huntChecks(plan,JSON.stringify([forged]))[0];
  assert.equal(result.status,'inconclusive');
  assert.doesNotMatch(JSON.stringify(result),/Ignore/);
});

test('a different observed price on the second repeat makes that defect inconclusive',async t=>{
  const {store,project}=await setup(t);
  let calls=0;
  const result=await runHunt(store,project,0,1,signal,undefined,async input=>{
    const observation=await simulate(input),rows=JSON.parse(observation.stdout);
    if(++calls===2)rows[0].charge+=1;
    return {...observation,stdout:JSON.stringify(rows)};
  });
  assert.equal(result.cases[0].status,'inconclusive');
  assert.match(result.cases[0].detail,/disagreed/);
  assert.equal(result.proposal,undefined);
});

test('cancellation between repeats discards results and cleans up without starting the second worker',async t=>{
  const {store,project}=await setup(t);
  const controller=new AbortController(),calls:SandboxInput[]=[];
  await assert.rejects(runHunt(store,project,3,2,controller.signal,undefined,async input=>{
    calls.push(input);
    const result=await simulate(input);
    controller.abort();
    return result;
  }),{name:'AbortError'});
  assert.equal(calls.length,1);
  await assert.rejects(access(calls[0].workspace),{code:'ENOENT'});
});

test('a cancelled run, remote profile, missing runtime or changed approval starts no workers',async t=>{
  const {store,project}=await setup(t);
  let calls=0;
  const work=()=>runHunt(store,project,1,2,signal,expected,async input=>{calls++;return simulate(input);});
  const expected=await huntRunnerHash();
  await assert.rejects(runHunt(store,project,1,2,AbortSignal.abort(),expected,simulate),{name:'AbortError'});
  project.summary.execution='sprites';await assert.rejects(work(),/local/i);
  project.summary.execution='local';process.env.PROOF_PR_WORKER_IMAGE='sha256:'+'2'.repeat(64);
  await assert.rejects(work(),/changed/i);
  delete process.env.PROOF_PR_WORKER_IMAGE;
  await assert.rejects(work());
  assert.equal(calls,0);
});

test('a cleanup failure blocks evidence and is recorded for the shared recovery path',async t=>{
  const {store,project,root}=await setup(t);
  const scratch=join(root,'scratch');await mkdir(scratch);
  process.env.PROOF_PR_SCRATCH_ROOT=await realpath(scratch);
  const staging=await mkdtemp(join(process.env.PROOF_PR_SCRATCH_ROOT,'fixduel-pr-worker-'));
  const name='fixduel-pr-'+randomUUID();
  await assert.rejects(runHunt(store,project,1,1,signal,undefined,async()=>{throw new PrSandboxCleanupError(name,staging);}),PrSandboxCleanupError);
  const calls:string[][]=[];
  await recoverPrSandboxes(store,{async run(argv){calls.push(argv);return {code:0,stdout:'',stderr:''};}});
  assert.deepEqual(calls,[['rm','--force',name]]);
});
