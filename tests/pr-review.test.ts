import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fixtureRepository} from './helpers/repository';
import {Store} from '../src/core/store';
import {digest} from '../src/core/policy';
import {requireApprovedRepository} from '../src/repository/catalog';
import {importSkill,approveSkill} from '../src/repository/skill-library';
import {reviewPage,saveReviewPolicy,recordPatternReview,currentReviewContext,recordExecutionReview} from '../src/repository/pr-review';
import {enqueuePrJob,claimPrJob,finishPrJob} from '../src/repository/pr-jobs';
import {executionInputHash,loadPrManifest} from '../src/repository/pr-manifest';
import type {PatternCheck} from '../src/repository/bug-pattern-types';
import {GET,POST} from '../src/app/api/repositories/reviews/route';

async function setup(t:TestContext){
  const f=await fixtureRepository(),store=new Store(join(f.root,'review.sqlite'));
  const shared=globalThis as {proofStore?:Store},old=shared.proofStore;
  const keys=['PROOF_REPOSITORY_PROFILES','PROOF_OWNER_TOKEN','PROOF_ORIGIN','PROOF_REVIEW_SKILL_ROOTS','PROOF_PR_REVIEW_MANIFEST','PROOF_PR_WORKER_IMAGE','PROOF_DATA_DIR'] as const;
  const previous=keys.map(k=>process.env[k]);
  t.after(async()=>{shared.proofStore=old;store.close();keys.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i];});await f.cleanup();});
  const catalog=join(f.root,'catalog.json');
  await writeFile(catalog,JSON.stringify([{name:'Pricing',profile:f.file,criteria:['Correct totals'],github:{repo:'owner/pricing',base:'main'}}]));
  process.env.PROOF_REPOSITORY_PROFILES=catalog;process.env.PROOF_OWNER_TOKEN='review-owner-secret';process.env.PROOF_ORIGIN='https://example.org';process.env.PROOF_DATA_DIR=f.root;delete process.env.PROOF_REVIEW_SKILL_ROOTS;delete process.env.PROOF_PR_REVIEW_MANIFEST;delete process.env.PROOF_PR_WORKER_IMAGE;
  shared.proofStore=store;
  const project=await requireApprovedRepository(f.profile.id);
  const content='---\nname: edge-cases\ndescription: Check booking boundaries\n---\nCheck retries through public entry points.\n';
  const skill=importSkill(store,project,{id:digest(content),name:'edge-cases',description:'Check booking boundaries',content,origins:[join(f.root,'skills/edge-cases/SKILL.md')]});
  const headers={authorization:'Bearer review-owner-secret',origin:'https://example.org'};
  const url='https://example.org/api/repositories/reviews';
  const get=(extra='',owner=true)=>GET(new Request(url+'?profileId='+project.summary.id+extra,{headers:owner?headers:{}}));
  const post=(data:object,owner=true)=>POST(new Request(url,{method:'POST',headers:owner?headers:{},body:JSON.stringify({profileId:project.summary.id,configurationHash:project.summary.configurationHash,...data})}));
  const check:PatternCheck={id:'saved-check',at:'2026-12-28T08:00:00.000Z',baseRevision:project.summary.revision,configurationHash:project.summary.configurationHash,compared:1,tested:1,findings:[],source:{kind:'pull',number:7,title:'Totals',url:'https://github.com/owner/pricing/pull/7',head:'b'.repeat(40)}};
  return {...f,store,project,skill,get,post,check};
}

test('a policy needs approved skill versions and cannot overwrite a concurrent owner decision',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  assert.throws(()=>saveReviewPolicy(...args,[f.skill.id],0,f.project.summary.configurationHash),/approv/i);
  approveSkill(...args,f.skill.id,true);
  const saved=saveReviewPolicy(...args,[f.skill.id],0,f.project.summary.configurationHash);
  assert.equal(saved.version,1);
  assert.equal(saved.policy.required.length,10);
  assert.throws(()=>saveReviewPolicy(...args,[f.skill.id],0,f.project.summary.configurationHash),/changed|reload/i);
  assert.throws(()=>saveReviewPolicy(...args,[f.skill.id],1,'stale'),/changed|reload/i);
  assert.equal(reviewPage(...args).policyStale,false);
  approveSkill(...args,f.skill.id,false);
  assert.equal(reviewPage(...args).policyStale,true);
});

test('pattern evidence never masquerades as a complete security and production simulation review',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  assert.equal(recordPatternReview(...args,f.check),undefined);
  approveSkill(...args,f.skill.id,true);saveReviewPolicy(...args,[f.skill.id],0,f.project.summary.configurationHash);
  const result=recordPatternReview(...args,f.check)!;
  assert.equal(result.assessment.verdict,'incomplete');
  assert.equal(result.assessment.score,null);
  assert.equal(result.scope,'saved-patterns');
  assert.equal(result.identity.merged,undefined);
  assert.ok(result.assessment.missing.includes('simulation'));
  assert.ok(result.assessment.missing.includes('security'));
  assert.ok(result.assessment.missing.includes('mutation'));
  assert.equal(recordPatternReview(...args,f.check)!.id,result.id,'Repeating the same evidence is idempotent.');
  assert.equal(reviewPage(...args).reports.length,1);
});

test('a proven repeat blocks a PR while code similarity alone remains unconfirmed',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  approveSkill(...args,f.skill.id,true);saveReviewPolicy(...args,[f.skill.id],0,f.project.summary.configurationHash);
  const finding={patternId:'p1',title:'Duplicate total',advice:'Preserve quantity',file:'src/price.mjs',learnedFrom:'src/price.mjs',learnedAt:f.check.at,sourceRun:'earlier',proof:'Expected 20, observed 30'};
  const repeat=recordPatternReview(...args,{...f.check,findings:[{...finding,level:'repeat'}]})!;
  assert.equal(repeat.assessment.verdict,'blocked');assert.equal(repeat.assessment.score,null);
  assert.ok(repeat.assessment.blockers.length);
  const similar=recordPatternReview(...args,{...f.check,id:'new-check',source:{...f.check.source,head:'c'.repeat(40)},findings:[{...finding,level:'similar'}]})!;
  assert.equal(similar.assessment.verdict,'incomplete');
  assert.equal(similar.assessment.blockers.length,0);
  const reports=reviewPage(...args).reports;
  assert.equal(reports.find(r=>r.id===repeat.id)!.stale,true);
  assert.equal(reports.find(r=>r.id===similar.id)!.stale,false);
});

test('policy changes and revoked approval invalidate historical reports without deleting the evidence',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  approveSkill(...args,f.skill.id,true);saveReviewPolicy(...args,[f.skill.id],0,f.project.summary.configurationHash);
  const old=recordPatternReview(...args,f.check)!;
  saveReviewPolicy(...args,[f.skill.id],1,f.project.summary.configurationHash);
  assert.equal(reviewPage(...args).reports[0].stale,true);
  const next=recordPatternReview(...args,f.check)!;assert.notEqual(next.fingerprint,old.fingerprint);
  assert.equal(reviewPage(...args).reports.length,2);
  approveSkill(...args,f.skill.id,false);
  assert.ok(reviewPage(...args).reports.every(r=>r.stale));
  assert.equal(recordPatternReview(...args,f.check),undefined);
  const other=structuredClone(f.project);other.profile.repository.path=join(f.root,'other');
  assert.equal(reviewPage(f.store,other).reports.length,0);
});

test('review API authenticates owners, rejects browser evidence and discovers only configured roots',async t=>{
  const f=await setup(t);
  assert.equal((await f.get('',false)).status,401);
  assert.equal((await f.post({action:'discover'},false)).status,401);
  assert.equal((await f.get('&path=/tmp')).status,400);
  assert.equal((await f.post({action:'assess',evidence:[{status:'passed'}]})).status,400);
  assert.equal((await f.post({action:'discover',configurationHash:'old'})).status,409);
  const root=join(f.root,'skills');await mkdir(join(root,'review'),{recursive:true});
  await writeFile(join(root,'review','SKILL.md'),'---\nname: audit\ndescription: Review access\n---\nCheck roles.');
  process.env.PROOF_REVIEW_SKILL_ROOTS=JSON.stringify([root]);
  const scan=await f.post({action:'discover'});assert.equal(scan.status,200);
  const discovered=(await scan.json()).discovered;assert.equal(discovered.length,1);
  assert.equal((await f.post({action:'import',skillId:discovered[0].id})).status,200);
  assert.equal((await f.post({action:'import',skillId:'d'.repeat(64)})).status,409);
  assert.equal((await f.post({action:'approve',skillId:f.skill.id,approved:true})).status,200);
  assert.equal((await f.post({action:'policy',skillIds:[f.skill.id],version:0})).status,200);
  assert.equal((await f.post({action:'policy',skillIds:[f.skill.id],version:0})).status,409);
  const response=await f.get();assert.match(response.headers.get('cache-control')!,/private, no-store/);
  assert.equal((await response.json()).policy.version,1);
});

test('saved checks cannot acquire a new repository destination or new approval configuration',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  approveSkill(...args,f.skill.id,true);saveReviewPolicy(...args,[f.skill.id],0,f.project.summary.configurationHash);
  const moved=structuredClone(f.project);
  moved.summary.github={repo:'owner/other',base:'main'};moved.summary.configurationHash='d'.repeat(64);
  saveReviewPolicy(f.store,moved,[f.skill.id],1,moved.summary.configurationHash);
  assert.equal(recordPatternReview(f.store,moved,f.check),undefined);
  const changed=structuredClone(f.project);changed.summary.configurationHash='e'.repeat(64);
  saveReviewPolicy(f.store,changed,[f.skill.id],2,changed.summary.configurationHash);
  assert.equal(recordPatternReview(f.store,changed,f.check),undefined);
  assert.equal(reviewPage(f.store,changed).reports.length,0);
});

test('checks from another registration cannot make current evidence stale and reports survive a new connection',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  approveSkill(...args,f.skill.id,true);saveReviewPolicy(...args,[f.skill.id],0,f.project.summary.configurationHash);
  const report=recordPatternReview(...args,f.check)!;
  const db=new DatabaseSync(f.store.path);
  try{
    db.exec('CREATE TABLE pattern_checks(id TEXT PRIMARY KEY,scope TEXT NOT NULL,data TEXT NOT NULL)');
    const unrelated={...f.check,id:'another-destination',configurationHash:'f'.repeat(64),source:{...f.check.source,url:'https://github.com/owner/other/pull/7',head:'c'.repeat(40)}};
    db.prepare('INSERT INTO pattern_checks VALUES(?,?,?)').run(unrelated.id,digest(JSON.stringify([f.project.profile.id,f.project.profile.repository.path])),JSON.stringify(unrelated));
  }finally{db.close();}
  const connection=new Store(f.store.path);
  try{
    const [saved]=reviewPage(connection,f.project).reports;
    assert.equal(saved.id,report.id);assert.equal(saved.stale,false);
  }finally{connection.close();}
});

test('owners control automatic execution and queued jobs without supplying worker commands',async t=>{
  const f=await setup(t);
  assert.equal((await f.post({action:'automatic',enabled:true})).status,409);
  approveSkill(f.store,f.project,f.skill.id,true);saveReviewPolicy(f.store,f.project,[f.skill.id],0,f.project.summary.configurationHash);
  const manifestPath=join(f.root,'execution.json');process.env.PROOF_PR_REVIEW_MANIFEST=manifestPath;
  await writeFile(manifestPath,JSON.stringify({version:1,profiles:[{profileId:f.project.profile.id,seed:42,maxDurationMs:10000,
    checks:[{id:'unit',category:'regression',argv:['node','--test'],format:'exit',timeoutMs:1000,repeats:2}]}]}));
  assert.equal((await f.post({action:'automatic',enabled:true},false)).status,401);
  const enabled=await f.post({action:'automatic',enabled:true});assert.equal(enabled.status,200);
  assert.equal((await enabled.json()).automation.enabled,true);
  assert.equal((await f.post({action:'run',argv:['arbitrary']})).status,400);
  const context=currentReviewContext(f.store,f.project)!,manifest=(await loadPrManifest(f.project))!;
  const job=enqueuePrJob(f.store,f.project,{repository:'owner/pricing',pull:7,base:f.project.summary.revision,head:'b'.repeat(40),configurationHash:f.project.summary.configurationHash,
    policyHash:context.policyHash,skillsHash:context.skillsHash,datasetHash:executionInputHash(manifest)},'Example PR');
  const cancelled=await f.post({action:'cancel-job',jobId:job.id});assert.equal(cancelled.status,200);
  assert.equal((await cancelled.json()).jobs[0].status,'cancelled');
  const another=enqueuePrJob(f.store,f.project,{...job.identity,head:'c'.repeat(40)},'Another revision');
  const claimed=claimPrJob(f.store,f.project)!;assert.equal(claimed.job.id,another.id);
  finishPrJob(f.store,f.project,another.id,claimed.token,{status:'incomplete',error:'Tool unavailable'});
  const retried=await f.post({action:'retry-job',jobId:another.id});assert.equal(retried.status,200);
  assert.equal((await retried.json()).jobs[0].status,'queued');
  const disabled=await f.post({action:'automatic',enabled:false});assert.equal((await disabled.json()).automation.enabled,false);
});

test('returning to an already tested PR identity makes its retained execution evidence current again',async t=>{
  const f=await setup(t);approveSkill(f.store,f.project,f.skill.id,true);saveReviewPolicy(f.store,f.project,[f.skill.id],0,f.project.summary.configurationHash);
  const context=currentReviewContext(f.store,f.project)!;
  const identity={repository:'owner/pricing',pull:7,base:f.project.summary.revision,head:'b'.repeat(40),configurationHash:f.project.summary.configurationHash,
    policyHash:context.policyHash,skillsHash:context.skillsHash,datasetHash:digest('frozen fixture')};
  const record=(head:string)=>{
    const job=enqueuePrJob(f.store,f.project,{...identity,head},'Tested PR');const claim=claimPrJob(f.store,f.project)!;
    const report=recordExecutionReview(f.store,f.project,{identity:{...job.identity,merged:'d'.repeat(40)},jobId:job.id,attempt:claim.job.attempts,title:job.title,evidence:[],checks:[],changedFiles:[]});
    finishPrJob(f.store,f.project,job.id,claim.token,{status:'completed',reportId:report.id});return report;
  };
  const first=record('b'.repeat(40)),second=record('c'.repeat(40));
  enqueuePrJob(f.store,f.project,identity,'Back to first source');
  const reports=reviewPage(f.store,f.project).reports;
  assert.equal(reports.find(r=>r.id===first.id)!.stale,false);
  assert.equal(reports.find(r=>r.id===second.id)!.stale,true);
});
