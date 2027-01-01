import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureRepository} from './helpers/repository';
import {Store} from '../src/core/store';
import {digest} from '../src/core/policy';
import {requireApprovedRepository} from '../src/repository/catalog';
import {git} from '../src/repository/workspace';
import {importSkill,approveSkill} from '../src/repository/skill-library';
import {saveReviewPolicy,currentReviewContext,reviewPage} from '../src/repository/pr-review';
import {enqueuePrJob,listPrJobs,cancelPrJob} from '../src/repository/pr-jobs';
import {executionInputHash,loadPrManifest} from '../src/repository/pr-manifest';
import {executeNextPrJob} from '../src/repository/pr-executor';
import type {SandboxInput} from '../src/repository/pr-sandbox';
import {prExecutionPage} from '../src/repository/pr-service';

async function setup(t:TestContext){
  const f=await fixtureRepository(),store=new Store(join(f.root,'jobs.sqlite'));
  const keys=['PROOF_REPOSITORY_PROFILES','PROOF_PR_REVIEW_MANIFEST','PROOF_PR_WORKER_IMAGE'] as const,old=keys.map(k=>process.env[k]);
  t.after(async()=>{store.close();keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});await f.cleanup();});
  await writeFile(join(f.repo,'src/price.mjs'),'export const total = (price, qty) => price * qty;\n');
  await git(f.repo,['add','.']);await git(f.repo,['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','Correct baseline']);
  const base=(await git(f.repo,['rev-parse','HEAD'])).trim();f.profile.repository.revision=base;await writeFile(f.file,JSON.stringify(f.profile));
  const catalog=join(f.root,'catalog.json');await writeFile(catalog,JSON.stringify([{name:'Pricing',profile:f.file,criteria:['Exact quantity'],github:{repo:'owner/pricing',base:'main'}}]));
  process.env.PROOF_REPOSITORY_PROFILES=catalog;const project=await requireApprovedRepository(f.profile.id);
  const content='---\nname: review\ndescription: Check behavior\n---\nPreserve quantity.\n';
  const skill=importSkill(store,project,{id:digest(content),name:'review',description:'Check behavior',content,origins:[join(f.root,'skills/review/SKILL.md')]});
  approveSkill(store,project,skill.id,true);saveReviewPolicy(store,project,[skill.id],0,project.summary.configurationHash);
  await mkdir(join(f.root,'data'));await writeFile(join(f.root,'data/seed.json'),'{"capacity":1}');
  const manifestFile=join(f.root,'manifest.json');
  await writeFile(manifestFile,JSON.stringify({version:1,profiles:[{profileId:project.profile.id,seed:42,maxDurationMs:30000,datasetDirectory:'data',checks:[
    {id:'quantity',category:'business',argv:['node','/checks/quantity.mjs'],format:'assertions',timeoutMs:1000,repeats:2},
  ]}]}));
  process.env.PROOF_PR_REVIEW_MANIFEST=manifestFile;process.env.PROOF_PR_WORKER_IMAGE='node@sha256:'+'a'.repeat(64);
  const makeJob=async(broken=true)=>{
    await writeFile(join(f.repo,'src/price.mjs'),broken?'export const total = (price, qty) => price * (qty + 1);\n':'export const total = (price, qty) => price * qty; // safe\n');
    await git(f.repo,['add','.']);await git(f.repo,['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','Proposed change']);
    const head=(await git(f.repo,['rev-parse','HEAD'])).trim(),context=currentReviewContext(store,project)!,manifest=(await loadPrManifest(project))!;
    return enqueuePrJob(store,project,{repository:'owner/pricing',pull:7,base,head,configurationHash:project.summary.configurationHash,policyHash:context.policyHash,skillsHash:context.skillsHash,datasetHash:executionInputHash(manifest)},'Quantity PR');
  };
  const inputs:SandboxInput[]=[];
  const sandbox=async(input:SandboxInput)=>{
    inputs.push(input);const text=await readFile(join(input.workspace,'src/price.mjs'),'utf8'),passed=!text.includes('qty + 1');
    return {code:0,stdout:JSON.stringify({checks:[{id:'two-items',name:'Two items cost 20',passed,detail:passed?'Expected 20, observed 20':'Expected 20, observed 30'}]}),stderr:'',timedOut:false};
  };
  return {...f,store,project,makeJob,inputs,sandbox,options:{sandbox,status:async()=>({available:true}),isCurrent:async()=>true}};
}
test('a queued PR tests baseline and proposed merge independently and records a proven regression',async t=>{
  const f=await setup(t),job=await f.makeJob();
  await executeNextPrJob(f.store,f.project,f.options);
  assert.equal(listPrJobs(f.store,f.project)[0].status,'completed');
  const [report]=reviewPage(f.store,f.project).reports;
  assert.equal(report.scope,'isolated-pr');assert.equal(report.assessment.verdict,'blocked');assert.equal(report.stale,false);
  assert.equal(report.checks!.length,4);assert.ok(report.identity.merged);assert.equal(report.identity.head,job.identity.head);
  assert.equal(report.assessment.score,null);assert.match(report.assessment.blockers[0],/new regression/i);
  assert.deepEqual(f.inputs.map(i=>i.seed),[42,42,42,42]);assert.equal(f.store.hasActiveRun(),false);
});
test('an unavailable sandbox leaves a visible incomplete job and never executes target commands',async t=>{
  const f=await setup(t);await f.makeJob();let invoked=false;
  await executeNextPrJob(f.store,f.project,{...f.options,status:async()=>({available:false,reason:'Docker unavailable'}),sandbox:async i=>{invoked=true;return f.sandbox(i);}});
  const [job]=listPrJobs(f.store,f.project);assert.equal(job.status,'incomplete');assert.match(job.error!,/Docker/);assert.equal(invoked,false);
  assert.equal(reviewPage(f.store,f.project).reports[0].assessment.verdict,'incomplete');
});
test('cancellation during a check discards passing results and releases admission after cleanup',async t=>{
  const f=await setup(t),job=await f.makeJob(false);
  await executeNextPrJob(f.store,f.project,{...f.options,sandbox:async input=>{cancelPrJob(f.store,f.project,job.id);return f.sandbox(input);}});
  assert.equal(listPrJobs(f.store,f.project)[0].status,'cancelled');assert.equal(reviewPage(f.store,f.project).reports.length,0);
  assert.equal(f.store.hasActiveRun(),false);
});
test('a moved PR or changed dataset cannot retain a current recommendation',async t=>{
  const f=await setup(t);await f.makeJob(false);
  await executeNextPrJob(f.store,f.project,{...f.options,isCurrent:async()=>false});
  assert.equal(listPrJobs(f.store,f.project)[0].status,'incomplete');assert.equal(f.inputs.length,0);
  assert.equal(reviewPage(f.store,f.project).reports[0].assessment.score,null);
});

test('a job-claim database failure releases global execution admission',async t=>{
  const f=await setup(t);await f.makeJob();const path=f.store.path;
  f.store.path=join(f.root,'missing','database.sqlite');
  try{await assert.rejects(executeNextPrJob(f.store,f.project,f.options));}finally{f.store.path=path;}
  assert.equal(f.store.hasActiveRun(),false);
});
test('invalid execution configuration immediately invalidates earlier isolated evidence',async t=>{
  const f=await setup(t);await f.makeJob();await executeNextPrJob(f.store,f.project,f.options);
  await writeFile(process.env.PROOF_PR_REVIEW_MANIFEST!,'not valid JSON');
  const page=await prExecutionPage(f.store,f.project);
  assert.equal(page.reports[0].stale,true);assert.equal(page.execution.available,false);
});
