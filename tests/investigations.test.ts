import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFile,realpath} from 'node:fs/promises';
import {Store} from '../src/core/store';
import {fixtureRepository} from './helpers/repository';
import {requireApprovedRepository} from '../src/repository/catalog';
import {configureInvestigation,investigationState,requestInvestigation,runInvestigations,createHuntAssignment} from '../src/repository/investigations';
import {huntPlan,huntRunnerHash} from '../src/repository/hunt-runner';

async function fixture(t:import('node:test').TestContext){
  const f=await fixtureRepository(),store=new Store(join(f.root,'proof.sqlite'));
  const old={...process.env};
  t.after(async()=>{
    store.close();
    for(const key of ['PROOF_REPOSITORY_PROFILES','PROOF_PR_WORKER_IMAGE']){
      if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
    }
    await f.cleanup();
  });
  f.profile.id='owned-pricing';
  await writeFile(f.file,JSON.stringify(f.profile));
  process.env.PROOF_REPOSITORY_PROFILES=join(f.root,'catalog.json');
  process.env.PROOF_PR_WORKER_IMAGE='sha256:'+'1'.repeat(64);
  await writeFile(process.env.PROOF_REPOSITORY_PROFILES,JSON.stringify([{profile:f.file,name:'Pricing',criteria:['Use cents.']}]));
  const project=await requireApprovedRepository(f.profile.id);
  const runnerHash=await huntRunnerHash();
  const preferences={version:0,mode:'investigator',budget:6,hour:2,timeZone:'Asia/Kolkata',runnerHash} as const;
  const runs:number[]=[];
  async function runner(_store:Store,_project:typeof project,seed:number,budget:number){
    runs.push(seed);
    return {seed,revision:project.summary.revision,runnerHash,proposal:'Reproduce the price mismatch.',
      cases:huntPlan(project.summary.id,seed,budget).map(({id,name,kind})=>({id,name,status:kind==='receipt'?'failed' as const:'passed' as const,detail:'Recorded mismatch'}))};
  }
  const at=(date:string)=>new Date('2026-12-'+date+'Z');
  const state=()=>investigationState(store,project,runnerHash,at('26T22:00'));
  return {...f,project,store,runner,preferences,runs,at,state};
}

test('nightly investigations require opt-in, use the selected local hour and serialize across server processes',async t=>{
  const {store,project,preferences,runs,runner,at,state}=await fixture(t);
  const other=new Store(store.path);t.after(()=>other.close());
  const tick=(at:Date,db=store)=>runInvestigations(db,{now:at,runner});
  await tick(at('25T22:00'));
  assert.equal(state().mode,'observer');assert.equal(runs.length,0);
  await configureInvestigation(store,project,preferences,at('26T15:00'));
  await tick(at('26T20:29'));
  assert.equal(runs.length,0);
  const claim=store.claimPlanner();
  await tick(at('26T20:30'),other);
  assert.equal(runs.length,0);store.releaseExecution(claim);
  await Promise.all([tick(at('26T20:36')),tick(at('26T20:36'),other)]);
  await tick(at('27T05:00'));
  assert.equal(runs.length,1);
  assert.equal(state().latest?.result?.cases.length,6);
  assert.equal(state().latest?.status,'completed');
  assert.equal(store.all().length,0);
  await tick(at('27T21:00'));
  assert.equal(runs.length,2);assert.notEqual(runs[0],runs[1]);
  assert.equal(store.hasActiveRun(),false);
});

test('manual checks share the daily budget and a changed worker or configuration suspends the schedule',async t=>{
  const {store,project,preferences,runs,runner,at,state}=await fixture(t);
  const now=at('26T21:00');
  await configureInvestigation(store,project,preferences,now);
  await runInvestigations(store,{now,runner});
  assert.equal(runs.length,0,'do not backfill time before opt-in');
  await requestInvestigation(store,project,1,now);
  await assert.rejects(requestInvestigation(store,project,1,now),/today|queued/i);
  await runInvestigations(store,{now,runner});
  assert.equal(runs.length,1);
  await assert.rejects(requestInvestigation(store,project,1,now),/today/i);
  assert.equal(state().latest?.result?.proposal,'Reproduce the price mismatch.');
  for(const invalid of [{budget:25},{budget:0},{hour:24},{mode:'autopush'},{timeZone:'Mars'}])
    await assert.rejects(configureInvestigation(store,project,{...preferences,version:1,...invalid},now));
  await assert.rejects(configureInvestigation(store,project,preferences,now),/changed/i);
  const changed={...project,summary:{...project.summary,configurationHash:'other'}};
  assert.equal(investigationState(store,changed,preferences.runnerHash,now).paused,true);
  process.env.PROOF_PR_WORKER_IMAGE='sha256:'+'2'.repeat(64);
  await runInvestigations(store,{now:at('27T22:00'),runner});
  assert.equal(runs.length,1);
  const stale=investigationState(store,project,await huntRunnerHash(),now);
  assert.ok(stale.paused&&stale.latest?.stale);
});

test('withdrawing consent during an investigation invalidates its result, even across store handles',async t=>{
  const {store,project,preferences,runner,at,state}=await fixture(t);
  const other=new Store(store.path);t.after(()=>other.close());
  const now=at('26T21:00');
  await configureInvestigation(store,project,preferences,at('26T15:00'));
  await runInvestigations(store,{now,runner:async (...args)=>{
    await configureInvestigation(other,project,{...preferences,mode:'observer',version:1},now);
    return runner(args[0],args[1],args[2],args[3]);
  }});
  assert.equal(state().mode,'observer');
  assert.equal(state().latest?.status,'cancelled');
  assert.equal(state().latest?.result,undefined);
  assert.equal(store.hasActiveRun(),false);
});

test('a worker exception is private, inconclusive and releases the shared slot',async t=>{
  const {store,project,preferences,at,state}=await fixture(t);
  await configureInvestigation(store,project,preferences,at('26T15:00'));
  await runInvestigations(store,{now:at('26T21:00'),runner:async()=>{throw Error('private /customer/path');}});
  assert.equal(state().latest?.status,'inconclusive');
  assert.doesNotMatch(JSON.stringify(state()),/customer/);
  assert.equal(store.hasActiveRun(),false);
});

test('only the repair level can turn current confirmed evidence into a private assignment pending separate approval',async t=>{
  const {store,project,preferences,runner,at,state}=await fixture(t);
  const now=at('26T21:00');
  await configureInvestigation(store,project,preferences,at('26T15:00'));
  await runInvestigations(store,{now,runner});
  const id=state().latest!.id;
  await assert.rejects(createHuntAssignment(store,project,id,1),/repair/i);
  await configureInvestigation(store,project,{...preferences,version:1,mode:'repair'},now);
  await assert.rejects(createHuntAssignment(store,project,'unknown',2));
  const run=await createHuntAssignment(store,project,id,2);
  assert.equal(run.status,'awaiting_approval');assert.equal(run.isPublic,false);
  assert.equal(run.qa?.hunt?.plan.length,6);assert.equal(run.qa?.hunt?.failed.length,1);
  assert.equal(run.qa?.tokens,0);
  assert.equal((await createHuntAssignment(store,project,id,2)).id,run.id);
  assert.equal(store.all().length,1);
  process.env.PROOF_PR_WORKER_IMAGE='sha256:'+'3'.repeat(64);
  await assert.rejects(createHuntAssignment(store,project,id,2));
});

test('repair verification runs the discovered scenario against the baseline and both candidate copies, and refuses unrelated failures',async t=>{
  const {store,project,preferences,runner,at,state,root}=await fixture(t);
  const {runRepository}=await import('../src/repository/engine');
  const {twoFileDiff}=await import('./helpers/repository');
  await configureInvestigation(store,project,{...preferences,mode:'repair',budget:6},at('26T15:00'));
  await runInvestigations(store,{now:at('26T21:00'),runner});
  const run=await createHuntAssignment(store,project,state().latest!.id,1);
  const qa=run.qa!,id=qa.hunt!.failed[0];
  const options={qa,generation:'scripted' as const,report:run.report,outputDirectory:join(root,'out'),
    agent:async()=>({diff:twoFileDiff.replace('+export const total = (price, qty) => price * qty;','+export const total = (price, qty) => Math.round(Math.round(price * 1000) * qty / 10) / 100;'),tokens:22,model:'scripted',summary:'Correct total and receipt.'})};
  const result=await runRepository(project.profile,options);
  assert.equal(result.baseline?.checks.find(c=>c.id===id)?.passed,false);
  assert.equal(result.status,'verified',result.error);
  for(const candidate of result.candidates){
    assert.equal(candidate.attempts[0].acceptance?.checks.find(c=>c.id===id)?.passed,true);
    assert.equal(candidate.attempts[0].verification?.checks.find(c=>c.id===id)?.passed,true);
  }
  qa.hunt!.failed=['not-the-discovered-failure'];
  const other=await runRepository(project.profile,{...options,outputDirectory:join(root,'other')});
  assert.notEqual(other.status,'verified');assert.equal(other.tokens,0);
  qa.hunt!.scriptHash='f'.repeat(64);
  const stale=await runRepository(project.profile,{...options,outputDirectory:join(root,'stale')});
  assert.equal(stale.status,'inconclusive');assert.equal(stale.tokens,0);
});

test('private briefing authenticates reads and rejects forged evidence, extra settings and stale approvals',async t=>{
  const {project,preferences}=await fixture(t);
  const oldDir=process.env.PROOF_DATA_DIR,oldOwner=process.env.PROOF_OWNER_TOKEN;
  process.env.PROOF_DATA_DIR=join(project.profile.acceptance.directory,'..','briefing-data');
  process.env.PROOF_OWNER_TOKEN='owner-briefing-test';
  t.after(()=>{
    if(oldDir)process.env.PROOF_DATA_DIR=oldDir;else delete process.env.PROOF_DATA_DIR;
    if(oldOwner)process.env.PROOF_OWNER_TOKEN=oldOwner;else delete process.env.PROOF_OWNER_TOKEN;
  });
  const {GET,POST}=await import('../src/app/api/inbox/briefing/route');
  const url='http://localhost/api/inbox/briefing',headers={authorization:'Bearer owner-briefing-test'};
  assert.equal((await GET(new Request(url))).status,401);
  const response=await GET(new Request(url,{headers}));
  assert.equal(response.status,200);assert.match(response.headers.get('cache-control')! ,/private, no-store/);
  const page=await response.json();
  assert.equal(page[0].investigation.mode,'observer');
  assert.ok(!JSON.stringify(page).includes(project.profile.repository.path));
  const input={action:'configure',profileId:project.summary.id,configurationHash:project.summary.configurationHash,...preferences};
  const post=(data:object,origin='http://localhost')=>POST(new Request(url,{method:'POST',headers:{...headers,origin},body:JSON.stringify(data)}));
  assert.equal((await post(input,'https://untrusted.example')).status,403);
  assert.equal((await post({...input,cases:[{passed:true}]})).status,400);
  assert.equal((await post({...input,configurationHash:'stale'})).status,409);
  assert.equal((await post(input)).status,200);
  assert.equal((await post(input)).status,409);
  assert.equal((await post({action:'repair',version:1,profileId:input.profileId,configurationHash:input.configurationHash,id:'fake'})).status,409);
});

test('approved numeric examples survive the repair handoff and bad example input never hides the Inbox or prevents stopping',async t=>{
  const {store,project,preferences,at,root}=await fixture(t);
  const {projectBrief,dismissReport}=await import('../src/repository/briefing');
  const {huntExamples}=await import('../src/repository/hunt-examples');
  const {freezeSuite}=await import('../src/repository/acceptance');
  const old=process.env.PROOF_HUNT_EXAMPLES;
  t.after(()=>{if(old===undefined)delete process.env.PROOF_HUNT_EXAMPLES;else process.env.PROOF_HUNT_EXAMPLES=old;});
  const file=join(await realpath(root),'examples.json');
  process.env.PROOF_HUNT_EXAMPLES=file;
  await writeFile(file,JSON.stringify({version:1,pricing:[{quantity:3,cents:1249}]}));
  const runnerHash=await huntRunnerHash();
  const now=at('26T21:00');
  await configureInvestigation(store,project,{...preferences,mode:'repair',runnerHash},at('26T15:00'));
  await runInvestigations(store,{now,runner:async (_store,_project,seed,budget)=>({
    seed,runnerHash,revision:project.summary.revision,proposal:'Fix this overcharge.',
    cases:huntPlan(project.summary.id,seed,budget,await huntExamples()).map(row=>({...row,status:row.example?'failed':'passed',detail:'Recorded.'})),
  })});
  const item=(await projectBrief(store,project)).investigation.latest!;
  await dismissReport(store,project,item.id,true);
  assert.deepEqual((await projectBrief(store,project)).dismissed,[item.id]);
  await assert.rejects(dismissReport(store,project,'forged',true));
  await dismissReport(store,project,item.id,false);
  assert.deepEqual((await projectBrief(store,project)).dismissed,[]);
  const run=await createHuntAssignment(store,project,item.id,1);
  const suite=await freezeSuite(project.profile,join(root,'frozen'),run.qa);
  assert.equal(suite.qa?.hunt?.plan[0].example,true);
  await writeFile(file,'{"unexpected":"data"}');
  const state=(await projectBrief(store,project)).investigation;
  assert.equal(state.paused,true);
  assert.ok(state.unavailable);
  await assert.rejects(createHuntAssignment(store,project,item.id,1));
  await configureInvestigation(store,project,{...preferences,mode:'observer',version:1},now);
  assert.equal((await projectBrief(store,project)).investigation.mode,'observer');
});
