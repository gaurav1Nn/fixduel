import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureRepository} from './helpers/repository';
import {Store} from '../src/core/store';
import {digest} from '../src/core/policy';
import {requireApprovedRepository} from '../src/repository/catalog';
import {importSkill,approveSkill} from '../src/repository/skill-library';
import {saveReviewPolicy,currentReviewContext,recordExecutionReview} from '../src/repository/pr-review';
import {enqueuePrJob,claimPrJob,finishPrJob} from '../src/repository/pr-jobs';
import {executionInputHash,loadPrManifest} from '../src/repository/pr-manifest';
import {observePrCheck,prEvidence} from '../src/repository/pr-results';
import {pollPrReviewJobs} from '../src/repository/pr-automation';
import {prBriefing} from '../src/repository/pr-briefing';
import {git} from '../src/repository/workspace';

type Outcome='bad'|'good'|'flaky'|'different'|'mixed'|'existing';
async function setup(t:TestContext){
  const f=await fixtureRepository(),store=new Store(join(f.root,'brief.sqlite'));
  const keys=['PROOF_REPOSITORY_PROFILES','PROOF_PR_REVIEW_MANIFEST','PROOF_PR_WORKER_IMAGE'] as const,old=keys.map(k=>process.env[k]);
  t.after(async()=>{store.close();keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});await f.cleanup();});
  await writeFile(join(f.repo,'src/checkout.mjs'),"import {total} from './price.mjs';\nexport {total};\n");
  await git(f.repo,['add','.']);await git(f.repo,['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','Checkout']);
  f.profile.repository.revision=(await git(f.repo,['rev-parse','HEAD'])).trim();await writeFile(f.file,JSON.stringify(f.profile));
  const catalog=join(f.root,'catalog.json');
  await writeFile(catalog,JSON.stringify([{name:'Pricing',profile:f.file,criteria:['Charge for the exact quantity'],github:{repo:'owner/pricing',base:'main'}}]));
  process.env.PROOF_REPOSITORY_PROFILES=catalog;
  const project=await requireApprovedRepository(f.profile.id),args=[store,project] as const;
  const content='---\nname: review\ndescription: Verify pricing\n---\nReview the quantity.\n';
  const skill=importSkill(...args,{id:digest(content),name:'review',description:'Verify pricing',content,origins:[join(f.root,'review/SKILL.md')]});
  approveSkill(...args,skill.id,true);saveReviewPolicy(...args,[skill.id],0,project.summary.configurationHash);
  const manifestPath=join(f.root,'manifest.json');
  await writeFile(manifestPath,JSON.stringify({version:1,profiles:[{profileId:f.profile.id,seed:42,maxDurationMs:30000,checks:[
    {id:'pricing',category:'business',argv:['node','/checks/pricing.mjs'],format:'assertions',timeoutMs:1000,repeats:2}
  ]}]}));
  process.env.PROOF_PR_REVIEW_MANIFEST=manifestPath;process.env.PROOF_PR_WORKER_IMAGE='test-image';
  const manifest=(await loadPrManifest(project))!,context=currentReviewContext(...args)!;
  const queue=(head:string,pull=7)=>enqueuePrJob(...args,{repository:'owner/pricing',pull,base:project.summary.revision,head:head.repeat(40),
    configurationHash:project.summary.configurationHash,policyHash:context.policyHash,skillsHash:context.skillsHash,datasetHash:executionInputHash(manifest)},'Quantity PR');
  const record=(head:string,outcome:Outcome,pull=7,error?:string)=>{
    const job=queue(head,pull),claim=claimPrJob(...args)!;
    assert.equal(claim.job.id,job.id);
    const checks=(['base','merged'] as const).flatMap(side=>[1,2].map(repeat=>{
      const passed=side==='base'||outcome==='good'||outcome==='different'||outcome==='existing'||outcome==='flaky'&&repeat===2;
      return observePrCheck(manifest.config.checks[0],{code:0,timedOut:false,stderr:'RAW STDERR',stdout:JSON.stringify({raw:'RAW STDOUT',checks:[
        {id:outcome==='different'?'tax':'quantity',name:outcome==='different'?'Tax is rounded once':'Two items cost 20',passed,detail:'Expected 20, observed 30. Bearer private123456789. '+f.repo},
        {id:'receipt',name:'Receipt matches charge',passed:outcome!=='mixed'&&outcome!=='existing',detail:'Incorrect receipt'}
      ]})},side,repeat,10);
    }));
    const report=recordExecutionReview(...args,{identity:{...job.identity,merged:'a'.repeat(40)},jobId:job.id,attempt:claim.job.attempts,title:job.title,
      evidence:prEvidence(manifest,checks),checks,changedFiles:['src/price.mjs','.env.local','/tmp/hidden','../private']});
    assert.ok(finishPrJob(...args,job.id,claim.token,{status:error||report.assessment.verdict==='incomplete'?'incomplete':'completed',reportId:report.id,error}));
    return report;
  };
  return {queue,record,manifestPath,skill,args,brief:()=>prBriefing(...args)};
}

test('the Inbox reports each new and existing broken rule separately, with evidence and no raw worker output',async t=>{
  const f=await setup(t);assert.deepEqual(await f.brief(),[]);
  const report=f.record('b','mixed'),[item]=await f.brief();
  assert.equal(item.status,'regression');assert.equal(item.reportId,report.id);
  assert.deepEqual(item.findings.map(f=>[f.kind,f.rule,f.basePassed,f.mergedPassed,f.repeats]),[
    ['regression','Two items cost 20',2,0,2],['existing','Receipt matches charge',0,0,2]
  ]);
  assert.match(item.findings[0].detail,/Expected 20, observed 30/);
  assert.match(item.proposal!,/src\/price.mjs/);assert.match(item.proposal!,/Two items cost 20/);
  assert.deepEqual(item.changedFiles,['src/price.mjs']);assert.deepEqual(item.importers,['src/checkout.mjs']);
  assert.ok(item.rules.includes('Charge for the exact quantity'));
  assert.doesNotMatch(JSON.stringify(item),/RAW STD|private123|proof-repo-test|\.env|\.\.\//);
  assert.deepEqual(await f.brief(),[item]);
});

test('only the newest PR revision is active and a passing correction can still lack required coverage',async t=>{
  const f=await setup(t);
  f.record('b','bad');f.record('c','good');
  const items=await f.brief();assert.equal(items.length,1);
  const [fixed]=items;assert.equal(fixed.status,'resolved');assert.equal(fixed.head,'c'.repeat(40));
  assert.equal(fixed.findings[0].kind,'resolved');assert.equal(fixed.findings[0].mergedPassed,2);
  assert.equal(fixed.missing.length,9);assert.equal(fixed.proposal,undefined);
  f.queue('d');assert.deepEqual(await f.brief(),[]);
});

test('an inconclusive retry cannot erase the last confirmed regression or confirm a fix',async t=>{
  const f=await setup(t);f.record('b','bad');f.record('c','flaky');
  assert.equal((await f.brief())[0].status,'incomplete');
  f.record('d','good');
  assert.equal((await f.brief())[0].status,'resolved');
  f.record('e','good');
  assert.equal((await f.brief())[0].status,'incomplete','Subsequent passes do not announce the same correction.');
});

test('returning to a previously tested passing head is not fresh proof of a later correction',async t=>{
  const f=await setup(t);f.record('b','good');f.record('c','bad');f.queue('b');
  const [item]=await f.brief();
  assert.equal(item.status,'incomplete');assert.equal(item.findings.length,0);
});

test('a flaky result, different assertion, existing issue or interrupted validation cannot claim a new regression or resolution',async t=>{
  const f=await setup(t);
  for(const n of [7,8,9,10])f.record('b','bad',n);
  f.record('c','flaky',7);f.record('c','different',8);f.record('c','existing',9);f.record('c','bad',10,'PR changed after testing');
  const items=await f.brief();assert.equal(items.length,4);
  assert.equal(items.find(item=>item.number===7)?.findings[0].kind,'inconclusive');
  assert.equal(items.find(item=>item.number===8)?.status,'incomplete');
  assert.equal(items.find(item=>item.number===9)?.status,'existing');
  assert.equal(items.find(item=>item.number===10)?.status,'incomplete');
  assert.ok(items.every(item=>!item.proposal));
});

test('a completed result disappears when the PR closes, approvals change, or trusted inputs change',async t=>{
  const f=await setup(t);f.record('b','bad');
  assert.equal((await f.brief()).length,1);
  approveSkill(...f.args,f.skill.id,false);assert.deepEqual(await f.brief(),[]);approveSkill(...f.args,f.skill.id,true);
  process.env.PROOF_PR_WORKER_IMAGE='new-image';assert.deepEqual(await f.brief(),[]);process.env.PROOF_PR_WORKER_IMAGE='test-image';
  assert.equal((await f.brief()).length,1);
  await pollPrReviewJobs(...f.args,{request:async()=>[]},new AbortController().signal,true);
  assert.deepEqual(await f.brief(),[]);
  const pull={number:7,title:'Quantity PR',state:'open',draft:false,head:{sha:'b'.repeat(40),repo:{full_name:'owner/pricing'}},base:{sha:f.args[1].summary.revision,ref:'main'}};
  await pollPrReviewJobs(...f.args,{request:async()=>[pull]},new AbortController().signal,true);
  assert.equal((await f.brief()).length,1);
  await writeFile(f.manifestPath,'malformed');assert.deepEqual(await f.brief(),[]);
});
