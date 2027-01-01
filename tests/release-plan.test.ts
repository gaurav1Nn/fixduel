import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile, appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Store} from '../src/core/store';
import type {Run} from '../src/core/types';
import {fixtureRepository, twoFileDiff} from './helpers/repository';
import {git} from '../src/repository/workspace';
import {executeRepositoryRun} from '../src/repository/dashboard';
import {requireApprovedRepository} from '../src/repository/catalog';
import {GET} from '../src/app/api/runs/[id]/release-plan/route';
import {releasePlan, impactOf} from '../src/repository/release-plan';

const global = globalThis as {proofStore?:Store};
const original = global.proofStore;
const names = ['PROOF_REPOSITORY_PROFILES','PROOF_DATA_DIR','PROOF_OWNER_TOKEN','PROOF_GITHUB_GATEWAY'] as const;
const previous = names.map(k=>process.env[k]);
let f:Awaited<ReturnType<typeof fixtureRepository>>, db:Store, saved:Run;
const signal=new AbortController().signal;

before(async()=>{
  f=await fixtureRepository();
  const catalog=join(f.root,'catalog.json');
  await writeFile(join(f.repo,'src/checkout.mjs'),"import {total} from './price.mjs'; export {total};");
  await writeFile(join(f.repo,'tests/contract.mjs'),"import {total} from '../src/checkout.mjs';");
  await writeFile(join(f.repo,'src/other.mjs'),"export const untouched=true;");
  await git(f.repo,['add','.']);
  await git(f.repo,['-c','user.name=Test','-c','user.email=t@example.invalid','commit','-qm','Related modules']);
  f.profile.repository.revision=(await git(f.repo,['rev-parse','HEAD'])).trim();
  await writeFile(f.file,JSON.stringify(f.profile));
  await writeFile(catalog,JSON.stringify([{profile:f.file,name:'Pricing',criteria:['Charge only the selected quantity.'],github:{repo:'owner/test',base:'main'}}]));
  process.env.PROOF_REPOSITORY_PROFILES=catalog;
  process.env.PROOF_DATA_DIR=f.root;
  process.env.PROOF_OWNER_TOKEN='release-plan-test-token';
  delete process.env.PROOF_GITHUB_GATEWAY;
  global.proofStore=db=new Store(join(f.root,'release.sqlite'));
  const reg=await requireApprovedRepository(f.profile.id);
  const run=db.createRepository({title:'Fix pricing',report:'Two $10 items cost $30.'},reg);
  db.approve(run.id,run.criteria);db.queue(run.id);
  await executeRepositoryRun(run.id,db,new AbortController(),{dataDir:f.root,agent:async()=>({
    diff:twoFileDiff,model:'Scripted test',summary:'Fix',tokens:1,
  })});
  saved=db.require(run.id);
  assert.equal(saved.status,'ready',saved.error);
});

after(async()=>{
  global.proofStore=original;
  db?.close();
  names.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];});
  await f?.cleanup();
});

test('an owner gets a reviewable local repair distinct from publication and a scoped recovery plan without changing the run',async()=>{
  const plan=await releasePlan(saved,signal);
  assert.equal(plan.readyForReview,true);
  assert.equal(plan.publication,'disconnected');
  assert.equal(plan.scripted,true);
  assert.equal(plan.improved,2);
  assert.deepEqual(plan.impact?.changed,['src/price.mjs','src/receipt.mjs']);
  assert.deepEqual(plan.impact?.direct,['src/checkout.mjs']);
  assert.deepEqual(plan.impact?.indirect,['tests/contract.mjs']);
  assert.deepEqual(plan.impact?.protectedTests,['tests/contract.mjs']);
  assert.equal(plan.impact?.partial,false);
  const rollback=plan.rollback?.join(' ')||'';
  for(const value of [f.profile.repository.revision,saved.candidates[0].patchHash!,'src/receipt.mjs','src/price.mjs','unit','build','typecheck'])assert.ok(rollback.includes(value));
  assert.match(rollback,/unmerged|before merging/i);
  assert.match(rollback,/after merging|already merged/i);
  assert.match(rollback,/original failure|original bug/i);
  const text=JSON.stringify(plan);
  assert.ok(!text.includes(f.root));assert.ok(!text.includes('price * qty'));assert.ok(!text.includes('PRIVATE_VALUE'));
  assert.deepEqual(db.require(saved.id),saved);
  assert.equal(await git(f.repo,['status','--porcelain']),'');
});

test('impact follows shortest reverse import paths, handles cycles and reports unmapped changes',()=>{
  const impact=impactOf(['src/price.ts','view.css'],{profileId:'p',revision:'r',criteria:[],dependencies:[],partial:false,modules:[
    {path:'src/price.ts',imports:['src/ui.ts'],editable:true},
    {path:'src/cart.ts',imports:['src/price.ts'],editable:true},
    {path:'src/ui.ts',imports:['src/cart.ts','src/price.ts'],editable:true},
    {path:'tests/ui.spec.ts',imports:['src/ui.ts'],editable:false},
    {path:'src/detached.ts',imports:[],editable:true},
  ]});
  assert.deepEqual(impact.direct,['src/cart.ts','src/ui.ts']);
  assert.deepEqual(impact.indirect,['tests/ui.spec.ts']);
  assert.deepEqual(impact.unmapped,['view.css']);
  assert.equal(impact.partial,true);
});

test('failed, stale or missing evidence blocks readiness and suppresses confident rollback instructions',async()=>{
  const mutations:((run:Run)=>void)[]=[
    r=>{r.candidates[0].diff+='changed';},
    r=>{r.candidates[0].files[0].content='different';},
    r=>{r.repositoryReport!.candidates[0].attempts[0].verificationChecks![0].code=1;},
    r=>{r.repositoryReport!.candidates[0].attempts[0].acceptance!.checks[0].passed=false;},
    r=>{delete r.sourceHash;delete r.repositoryReport!.sourceHash;},
    r=>{r.repositoryReport!.sourceHash='wrong';},
    r=>{r.repositoryReport!.baseline!.checks[0].passed=true;},
    r=>{r.repositoryReport!.status='failed';},
    r=>{r.approvedCriteriaHash='outdated';},
    r=>{r.repository!.suiteHash='old';},
    r=>{r.repository!.revision='2'.repeat(40);},
    r=>{r.cancelRequested=true;},
    r=>{r.publicationTarget={repo:'other/repo',base:'main'};},
  ];
  for(const change of mutations){
    const run=structuredClone(saved);change(run);
    const plan=await releasePlan(run,signal);
    assert.equal(plan.readyForReview,false,String(change));
    assert.ok(plan.checks.some(row=>!row.passed));
    assert.equal(plan.rollback,undefined);
    assert.equal(plan.publication,'blocked');
  }
});

test('a configured destination never implies live approval or merge, and publication must match the chosen fix',async()=>{
  process.env.PROOF_GITHUB_GATEWAY='https://test.invalid/gateway';
  try{
    const run=structuredClone(saved);
    run.selectedCandidate='b';
    const plan=await releasePlan(run,signal);
    assert.equal(plan.candidate,'b');
    assert.equal(plan.publication,'configured');
    assert.ok(!JSON.stringify(plan).includes('test.invalid'));
    run.status='published';
    run.publishedUrl='https://github.com/owner/test/pull/1';
    run.publication={url:run.publishedUrl,candidate:'b',hash:run.candidates[1].patchHash!};
    assert.equal((await releasePlan(run,signal)).publication,'published');
    run.publication.candidate='a';
    assert.equal((await releasePlan(run,signal)).readyForReview,false);
  }finally{delete process.env.PROOF_GITHUB_GATEWAY;}
});

test('the API protects private plans, ignores no untrusted overrides and returns only the stored selection',async()=>{
  const call=(auth:boolean,suffix='')=>GET(new Request('https://app.test/api/runs/'+saved.id+'/release-plan'+suffix,{
    headers:auth?{Authorization:'Bearer release-plan-test-token'}:{},
  }),{params:Promise.resolve({id:saved.id})});
  assert.equal((await call(false)).status,401);
  assert.equal((await call(true,'?candidate=b')).status,400);
  db.mutate(saved.id,r=>{r.selectedCandidate='b';});
  const response=await call(true);
  assert.equal(response.status,200);
  assert.match(response.headers.get('Cache-Control')||'',/no-store/);
  assert.equal((await response.json()).candidate,'b');
  db.mutate(saved.id,r=>{r.status='failed';});
  assert.equal((await call(true)).status,409);
});

test('a change to the current registered suite blocks an otherwise valid saved fix',async()=>{
  await appendFile(join(f.suite,'accept.mjs'),'\n// The acceptance suite has changed.\n');
  const plan=await releasePlan(saved,signal);
  assert.equal(plan.readyForReview,false);
  assert.equal(plan.impact,undefined);
  assert.equal(plan.rollback,undefined);
});
