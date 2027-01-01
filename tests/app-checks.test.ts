import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {access,mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/core/store';
import {loadAppProject,runAppChecks,type AppProject} from '../src/repository/app-checks';
import {configureInvestigation,requestInvestigation,runInvestigations} from '../src/repository/investigations';
import {briefing} from '../src/repository/briefing';
import type {AppCheckInput,AppOutcome} from '../src/repository/app-check-types';

async function fixture(t:TestContext){
  const base=await realpath(await mkdtemp(join(tmpdir(),'app-owner-')));
  const checkout=join(base,'checkout'),backend=join(base,'backend'),revision='b'.repeat(40);
  await mkdir(join(checkout,'node_modules'),{recursive:true});
  await writeFile(backend,'test-only binary',{mode:0o700});
  const store=new Store(join(base,'schedule.sqlite'));
  const old={...process.env};
  t.after(async()=>{
    for(const key of ['PROOF_REPOSITORY_PROFILES','PROOF_APP_CHECKOUT','PROOF_APP_BACKEND','PROOF_APP_REVISION','PROOF_DATA_DIR','PROOF_OWNER_TOKEN']){
      if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
    }
    store.close();await rm(base,{force:true,recursive:true});
  });
  delete process.env.PROOF_REPOSITORY_PROFILES;
  Object.assign(process.env,{PROOF_APP_CHECKOUT:checkout,PROOF_APP_BACKEND:backend,PROOF_APP_REVISION:revision});
  const project=(await loadAppProject())!;
  const preferences={mode:'investigator',hour:1,budget:3,timeZone:'UTC',version:0,runnerHash:project.runnerHash};
  return {base,checkout,backend,revision,store,project,preferences};
}
const pass=async():Promise<AppOutcome>=>({status:'passed',detail:'Passed.'});
const stage=async(_path:string,_revision:string,root:string)=>{await mkdir(root);};
const now=new Date('2026-12-28T11:02:00Z');

test('without registration the app is absent, and a partial registration or moving ref cannot activate host execution',async t=>{
  const {store,project}=await fixture(t);
  assert.ok(project.runnerHash);
  process.env.PROOF_APP_REVISION='main';
  assert.ok((await briefing(store))[0].investigation.unavailable);
  delete process.env.PROOF_APP_REVISION;delete process.env.PROOF_APP_BACKEND;
  assert.ok((await briefing(store))[0].investigation.unavailable);
  delete process.env.PROOF_APP_CHECKOUT;
  assert.deepEqual(await briefing(store),[]);
});

test('app checks repeat on two fresh copies and require the same failure twice, without leaking temporary paths',async t=>{
  const {project,checkout,revision}=await fixture(t);
  const roots=new Set<string>(),homes=new Set<string>();
  let round=0;
  const result=await runAppChecks(project,7,new AbortController().signal,{
    stage:async(path,ref,root)=>{assert.equal(path,checkout);assert.equal(ref,revision);roots.add(root);round++;await mkdir(root);},
    convex:async({home})=>{homes.add(home);return {status:'failed',detail:'Two winners.'};},
    customer:async({home})=>{homes.add(home);return {status:'failed',detail:'One failed.',failureKey:'test-'+round};},
    notification:async({home})=>{homes.add(home);throw Error('private compiler diagnostics');},
  });
  assert.equal(roots.size,2);assert.equal(homes.size,6);
  for(const path of [...roots,...homes])await assert.rejects(access(path));
  assert.deepEqual(result.cases.map(row=>row.status),['failed','inconclusive','inconclusive']);
  assert.ok(result.proposal);assert.doesNotMatch(JSON.stringify(result),/private|test-1|test-2/);
  assert.equal(result.revision,revision);
});

test('cancellation ends local work immediately and clears all staged files',async t=>{
  const {project}=await fixture(t);
  const controller=new AbortController();
  let folder='',calls=0;
  const cancel=async({root}:AppCheckInput)=>{folder=root;calls++;controller.abort();return pass();};
  await assert.rejects(runAppChecks(project,0,controller.signal,{stage,convex:cancel,customer:cancel,notification:cancel}),{name:'AbortError'});
  assert.equal(calls,1);await assert.rejects(access(folder));
});

test('only the owner can enable three app checks and the app never accepts repair assignments or browser commands',async t=>{
  const {base,project,preferences}=await fixture(t);
  process.env.PROOF_OWNER_TOKEN='app-owner-test';process.env.PROOF_DATA_DIR=join(base,'route');
  const {GET,POST}=await import('../src/app/api/inbox/briefing/route');
  const url='http://localhost/api/inbox/briefing',headers={authorization:'Bearer app-owner-test',origin:'http://localhost'};
  assert.equal((await GET(new Request(url))).status,401);
  const response=await GET(new Request(url,{headers})),page=await response.json();
  assert.ok(page[0].appChecks);assert.equal(page[0].investigation.budget,3);
  assert.equal(page[0].investigation.mode,'observer');assert.ok(!JSON.stringify(page).includes(base));
  const fields={profileId:project.summary.id,configurationHash:project.summary.configurationHash};
  const post=(input:object)=>POST(new Request(url,{method:'POST',headers,body:JSON.stringify({...fields,...input})}));
  const config={action:'configure',...preferences};
  for(const invalid of [{mode:'repair'},{budget:4},{runnerHash:'old'},{executable:'command'}])
    assert.ok((await post({...config,...invalid})).status>=400);
  assert.equal((await post(config)).status,200);
  assert.equal((await post({action:'repair',version:1,id:'anything'})).status,400);
});

test('the app can run alone once per day with no Docker, reapproval is required on a new commit or backend',async t=>{
  const {project,store,preferences,backend}=await fixture(t);
  let calls=0;
  const appRunner=async(p:AppProject,seed:number,signal:AbortSignal)=>{
    calls++;return runAppChecks(p,seed,signal,{stage,convex:pass,customer:pass,notification:pass});
  };
  const state=async()=>(await briefing(store))[0].investigation;
  await runInvestigations(store,{now,appRunner});
  assert.equal(calls,0);
  await configureInvestigation(store,project,preferences,now);
  await requestInvestigation(store,project,1,now);
  await runInvestigations(store,{now,appRunner});
  await runInvestigations(store,{now,appRunner});
  assert.equal(calls,1);assert.equal((await state()).latest?.result?.cases.length,3);
  assert.equal(store.all().length,0);
  process.env.PROOF_APP_REVISION='c'.repeat(40);
  assert.ok((await state()).paused);assert.ok((await state()).latest?.stale);
  process.env.PROOF_APP_REVISION=project.summary.revision;
  await writeFile(backend,'changed binary');
  assert.ok((await state()).paused);
  await runInvestigations(store,{now:new Date('2026-12-29T11:02:00Z'),appRunner});
  assert.equal(calls,1);
});
