import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {createTwoFilesPatch} from 'diff';
import {Store} from '../src/core/store';
import {digest} from '../src/core/policy';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
import {prepareBookingProfile} from '../src/repository/booking-profile';
import {requireApprovedRepository} from '../src/repository/catalog';
import {git} from '../src/repository/workspace';
import {executeRepositoryRun} from '../src/repository/dashboard';
import {huntPlan,huntRunnerHash,huntScript,type HuntInput} from '../src/repository/hunt-runner';
import {bugPatterns,checkBranch} from '../src/repository/bug-patterns';
import {prepareQA,regressionMemory,scenarioRunner,type QaPlan} from '../src/repository/qa';
import {parseScenario} from '../src/repository/qa-planner';

const signal=new AbortController().signal;
const commit=async(path:string)=>{
  await git(path,['-c','user.name=QA','-c','user.email=qa@example.invalid','commit','-qam','Test change']);
  return (await git(path,['rev-parse','HEAD'])).trim();
};

async function setup(t:TestContext,domain:'pricing'|'booking'='pricing'){
  const f=await fixtureRepository(),store=new Store(join(f.root,'state.sqlite'));
  const previous={...process.env};
  t.after(async()=>{
    store.close();
    for(const key of ['PROOF_REPOSITORY_PROFILES','PROOF_HUNT_EXAMPLES']){
      if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];
    }
    await f.cleanup();
  });
  delete process.env.PROOF_HUNT_EXAMPLES;
  let diff=twoFileDiff.replace('=> price * qty;','=> Math.round(Math.round(price * 1000) * qty / 10) / 100;');
  if(domain==='pricing'){
    process.env.PROOF_REPOSITORY_PROFILES=join(f.root,'catalog.json');
    await writeFile(f.file,JSON.stringify({...f.profile,id:'owned-pricing'}));
    await writeFile(process.env.PROOF_REPOSITORY_PROFILES,JSON.stringify([{name:'Pricing',profile:f.file,criteria:['Correct totals']}]));
  }else{
    const {source,profile,catalog}=await prepareBookingProfile(join(f.root,'booking'));
    process.env.PROOF_REPOSITORY_PROFILES=catalog;
    const path=join(source,'booking.mjs'),original=await readFile(path,'utf8');
    const broken=original.replace('if (booking.user !== user)','if (false)').replace("WHERE id=?').run(id)","WHERE active=?').run(1)");
    const fixed=original.replace(/    await new Promise.*\n/,'').replace('if (existing) return','if (existing && existing.user !== user) return {status:409};\n    if (existing) return');
    await writeFile(path,broken);
    const saved=JSON.parse(await readFile(profile,'utf8'));
    saved.repository.revision=await commit(source);
    await writeFile(profile,JSON.stringify(saved));
    diff='diff --git a/booking.mjs b/booking.mjs\n'+createTwoFilesPatch('a/booking.mjs','b/booking.mjs',broken,fixed);
  }
  const project=await requireApprovedRepository('owned-'+domain);
  async function repair(budget:number,failed:(input:HuntInput)=>boolean){
    const plan=huntPlan(project.summary.id,0,budget);
    const qa:QaPlan={mode:'memory',tokens:0,cases:[],runnerHash:digest(await scenarioRunner()),hunt:{
      id:'test-hunt',seed:0,plan,failed:plan.filter(failed).map(c=>c.id),scriptHash:digest(await huntScript()),runnerHash:await huntRunnerHash(),
    }};
    const run=store.createRepository({title:'Hunt repair',report:'Reproduce the confirmed failures.'},project,qa);
    assert.deepEqual(regressionMemory(store,project),[],'An assignment alone is not verification.');
    store.approve(run.id,run.criteria);store.queue(run.id);
    await executeRepositoryRun(run.id,store,new AbortController(),{dataDir:f.root,agent:async()=>({diff,summary:'Repair the fixture.',tokens:1,model:'scripted'})});
    const result=store.require(run.id);
    assert.equal(result.status,'ready',result.error??result.repositoryReport?.candidates[0].attempts[0].error);
    return result;
  }
  return {store,project,repair};
}

test('only reproduced and independently repaired hunt failures become replayable cases with their original precision',async t=>{
  const {store,project,repair}=await setup(t);
  const run=await repair(6,item=>item.id!=='hunt-charge-0-1'&&item.id!=='hunt-checkout-10-2');
  const memory=()=>regressionMemory(store,project);
  assert.deepEqual(memory().map(c=>c.input),[
    {kind:'checkout',mills:20,quantity:2},{kind:'receipt',cents:1,quantity:1},
    {kind:'charge',cents:2,quantity:0},{kind:'charge',mills:25,quantity:2},
  ]);
  assert.ok(memory().every(c=>c.sourceRun===run.id&&c.sourceRevision===project.summary.revision));
  assert.ok(memory().some(c=>c.name.includes('$0.025')));
  assert.equal((await prepareQA(store,project,'replay','',signal))?.cases.length,4);
  assert.deepEqual(bugPatterns(store,project).map(p=>p.kind).sort(),['charge','checkout','receipt']);
  const next=await prepareQA(store,project,'quick','Receipt for $0.01',signal);
  assert.equal(next?.cases.filter(c=>c.input.kind==='receipt'&&'cents' in c.input&&c.input.cents===1).length,1);
  assert.equal(next?.cases[0].sourceRun,run.id);
  assert.throws(()=>parseScenario('pricing',{kind:'charge',mills:25,quantity:2}));
  assert.throws(()=>parseScenario('pricing',{kind:'checkout',mills:20,quantity:2}));
  const [first,second]=run.qa!.hunt!.failed;
  store.mutate(run.id,r=>{r.baseline!.checks.find(c=>c.id===first)!.passed=true;});
  assert.equal(memory().length,3,'A baseline pass is not evidence of a regression.');
  store.mutate(run.id,r=>{for(const c of r.repositoryReport!.candidates){
    const v=c.attempts.at(-1)!.verification!;
    v.checks=v.checks.filter(check=>check.id!==second);
  }});
  assert.equal(memory().length,2,'Aggregate pass without case-level verification is insufficient.');
  store.mutate(run.id,r=>{for(const c of r.candidates)c.diff+='changed';});
  assert.deepEqual(memory(),[],'A changed patch forfeits the proof.');
  assert.deepEqual(bugPatterns(store,project),[]);
});

test('checkout needs both the right charge and matching receipt, and fractional units round only after multiplication',async t=>{
  const {project,store,repair}=await setup(t);
  const fixed=await repair(6,item=>item.id==='hunt-checkout-20-2'||item.id==='hunt-charge-25-2');
  const path=project.profile.repository.path;
  for(const file of fixed.candidates[0].files)await writeFile(join(path,file.path),file.content);
  project.profile.repository.revision=project.summary.revision=await commit(path);
  await git(path,['checkout','-qb','regression']);
  await writeFile(join(path,'src/price.mjs'),'export const total=(price,qty)=>Math.round(price*100)*qty/100;');
  await writeFile(join(path,'src/receipt.mjs'),'export const label=amount=>"USD "+(amount+1);');
  await commit(path);
  const checked=await checkBranch(store,project,'regression',signal);
  assert.equal(checked.tested,2);
  assert.equal(checked.findings.length,2);
  assert.ok(checked.findings.every(f=>f.level==='repeat'));
  assert.ok(checked.findings.some(f=>f.proof?.includes('0.05')&&f.proof.includes('0.06')));
  assert.ok(checked.findings.some(f=>f.proof?.includes('USD 0.04')&&f.proof.includes('USD 1.04')));
});

test('booking memory replays ownership and delayed cancellation against the replacement identity',async t=>{
  const {project,store,repair}=await setup(t,'booking');
  const fixed=await repair(4,()=>true);
  assert.deepEqual(regressionMemory(store,project).map(c=>c.input),['race','retry','rebook','ownership'].map(kind=>({kind,count:2})));
  assert.throws(()=>parseScenario('booking',{kind:'ownership',count:2}));
  assert.throws(()=>parseScenario('booking',{kind:'rebook',count:2}));
  const path=project.profile.repository.path;
  const content=fixed.candidates[0].files[0].content;
  await writeFile(join(path,'booking.mjs'),content);
  project.summary.revision=project.profile.repository.revision=await commit(path);
  await git(path,['checkout','-qb','regression']);
  await writeFile(join(path,'booking.mjs'),content.replace('status: 403','status: 200').replace("WHERE id=?').run(id)","WHERE active=?').run(1)"));
  await commit(path);
  const checked=await checkBranch(store,project,'regression',signal);
  assert.equal(checked.tested,4);
  assert.equal(checked.findings.length,2);
  assert.ok(checked.findings.every(f=>f.level==='repeat'));
  assert.ok(checked.findings.some(f=>/replacement/i.test(f.proof!)));
  assert.ok(checked.findings.some(f=>/denied|403/.test(f.proof!)));
});

test('a broad hunt cannot exceed the twelve distinct saved case limit',async t=>{
  const {store,project,repair}=await setup(t);
  await repair(24,item=>'mills' in item&&item.mills!==0);
  const memory=regressionMemory(store,project);
  assert.equal(memory.length,12);
  assert.equal(new Set(memory.map(c=>c.id)).size,12);
});
