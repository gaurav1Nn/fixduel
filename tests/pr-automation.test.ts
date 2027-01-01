import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest} from '../src/core/policy';
import {Store} from '../src/core/store';
import type {ApprovedRepository} from '../src/repository/catalog';
import {importSkill,approveSkill} from '../src/repository/skill-library';
import {saveReviewPolicy} from '../src/repository/pr-review';
import {listPrJobs,claimPrJob,cancelPrJob} from '../src/repository/pr-jobs';
import {prAutomationState,configurePrAutomation,pollPrReviewJobs,eligiblePrJobs} from '../src/repository/pr-automation';

async function setup(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'fixduel-pr-automation-')),repo=join(root,'repo');
  await mkdir(repo);
  const store=new Store(join(root,'state.sqlite'));
  const keys=['PROOF_PR_REVIEW_MANIFEST','PROOF_PR_WORKER_IMAGE'] as const,previous=keys.map(key=>process.env[key]);
  t.after(async()=>{store.close();keys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];});await rm(root,{recursive:true,force:true});});
  const profile:ApprovedRepository['profile']={version:1,id:'booking',repository:{path:repo,revision:'a'.repeat(40)},allowedPaths:['src/**'],protectedPaths:['tests/**'],checks:[{name:'typecheck',argv:['node','--check','src/booking.mjs']},{name:'unit',argv:['node','tests/booking.mjs']},{name:'build',argv:['node','build.mjs']}],acceptance:{directory:join(root,'suite'),entry:'accept.mjs'},budgets:{attempts:3,wallTimeMs:1000,commandTimeMs:500,maxTokens:100,maxDiffBytes:1000,maxFiles:2,maxSnapshotBytes:1000}};
  const project:ApprovedRepository={profile,summary:{id:'booking',name:'Booking',revision:profile.repository.revision,criteria:['One reservation per seat.'],allowedPaths:profile.allowedPaths,protectedPaths:profile.protectedPaths,checks:['typecheck','unit','build'],budgets:profile.budgets,configurationHash:'d'.repeat(64),suiteHash:'e'.repeat(64),github:{repo:'owner/booking',base:'main'}}};
  const content='---\nname: edge-cases\ndescription: Check slot boundaries\n---\nKeep the last reservation unique.\n';
  const skill=importSkill(store,project,{id:digest(content),name:'edge-cases',description:'Check slot boundaries',content,origins:[join(root,'skills/edge-cases/SKILL.md')]});
  approveSkill(store,project,skill.id,true);
  saveReviewPolicy(store,project,[skill.id],0,project.summary.configurationHash);
  const manifest={version:1,profiles:[{profileId:profile.id,seed:42,maxDurationMs:30000,checks:[{id:'business',category:'business',argv:['node','/checks/test.mjs'],format:'assertions',timeoutMs:1000,repeats:1}]}]};
  const manifestFile=join(root,'manifest.json');await writeFile(manifestFile,JSON.stringify(manifest));
  process.env.PROOF_PR_REVIEW_MANIFEST=manifestFile;process.env.PROOF_PR_WORKER_IMAGE='approved-test-image';
  const signal=new AbortController().signal;
  const pull=(number=7,head='b'.repeat(40),base='a'.repeat(40))=>({number,title:'Booking change',state:'open',draft:false,head:{sha:head,repo:{full_name:'owner/booking'}},base:{ref:'main',sha:base,repo:{full_name:'owner/booking'}}});
  const client=(pages:unknown[][])=>({calls:[] as string[],async request(path:string,method='GET'){
    assert.equal(method,'GET');this.calls.push(path);
    const page=Number(new URL('https://example.invalid'+path).searchParams.get('page'));
    assert.match(path,/^\/repos\/owner\/booking\/pulls\?/);
    return pages[page-1]??[];
  }});
  return {root,store,project,skill,manifest,manifestFile,signal,pull,client};
}

test('approved automation queues PR identities once and rechecks changes to the head or base',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  assert.equal(prAutomationState(...args).enabled,false);
  configurePrAutomation(...args,true);
  let client=f.client([[f.pull()]]);
  assert.equal(await pollPrReviewJobs(...args,client,f.signal),1);
  assert.equal(await pollPrReviewJobs(...args,client,f.signal),0);
  const original=listPrJobs(...args)[0];assert.equal(original.identity.base,'a'.repeat(40));
  client=f.client([[f.pull(7,'c'.repeat(40))]]);
  assert.equal(await pollPrReviewJobs(...args,client,f.signal),1);
  client=f.client([[f.pull(7,'c'.repeat(40),'1'.repeat(40))]]);
  assert.equal(await pollPrReviewJobs(...args,client,f.signal),1);
  const jobs=listPrJobs(...args);assert.equal(jobs.length,3);
  assert.equal(jobs[0].status,'queued');assert.equal(jobs[0].identity.base,'1'.repeat(40));
  assert.equal(jobs[1].status,'superseded');assert.equal(jobs[2].status,'superseded');
  const state=prAutomationState(...args);assert.equal(state.enabled,true);assert.ok(state.checkedAt);assert.equal(state.problem,undefined);
});

test('the PR watcher has no dependency on saved bug patterns and follows all response pages',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  const page1=Array.from({length:100},(_,i)=>f.pull(i+1));
  const client=f.client([page1,[f.pull(101)]]);
  assert.equal(await pollPrReviewJobs(...args,client,f.signal),101);
  assert.equal(client.calls.length,2);assert.match(client.calls[1],/page=2/);
  assert.equal(listPrJobs(...args).length,101);
});

test('forks, drafts and mismatched base branches cannot queue code execution',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  const fork=f.pull(7);fork.head.repo.full_name='other/booking';
  const draft=f.pull(8);draft.draft=true;
  const wrongBase=f.pull(9);wrongBase.base.ref='release';
  const wrongRepo=f.pull(10);wrongRepo.base.repo.full_name='other/booking';
  const invalidSha=f.pull(11);invalidSha.base.sha='main';
  assert.equal(await pollPrReviewJobs(...args,f.client([[fork,draft,wrongBase,wrongRepo,invalidSha]]),f.signal),0);
  assert.equal(listPrJobs(...args).length,0);
  assert.match(prAutomationState(...args).problem!,/fork|draft|base|revision/i);
});

test('closed PR jobs cancel only after a complete open-PR listing',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal);
  const job=listPrJobs(...args)[0],owned=claimPrJob(...args)!;
  assert.equal(owned.job.id,job.id);
  await pollPrReviewJobs(...args,f.client([[]]),f.signal);
  assert.equal(listPrJobs(...args)[0].status,'cancelled');
});

test('a later page outage preserves jobs absent from the partial listing',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  await pollPrReviewJobs(...args,f.client([[f.pull(999)]]),f.signal);
  const old=listPrJobs(...args)[0];
  const client={async request(path:string){
    if(path.includes('page=2'))throw new Error('private remote gateway failure');
    return Array.from({length:100},(_,i)=>f.pull(i+1));
  }};
  await pollPrReviewJobs(...args,client,f.signal);
  assert.equal(listPrJobs(...args).find(job=>job.id===old.id)!.status,'queued');
  const state=prAutomationState(...args);assert.match(state.problem!,/complete|GitHub|listing|retry/i);assert.ok(!state.problem!.includes('private remote'));
});

test('missing credentials, manifests or skill approvals produce a visible incomplete setup',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  assert.equal(await pollPrReviewJobs(...args,undefined,f.signal),0);
  assert.match(prAutomationState(...args).problem!,/GitHub/i);
  delete process.env.PROOF_PR_REVIEW_MANIFEST;
  assert.equal(await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal),0);
  assert.match(prAutomationState(...args).problem!,/manifest/i);
  process.env.PROOF_PR_REVIEW_MANIFEST=f.manifestFile;
  approveSkill(...args,f.skill.id,false);
  assert.equal(await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal),0);
  assert.match(prAutomationState(...args).problem!,/policy|skill|approv/i);
  assert.equal(listPrJobs(...args).length,0);
});

test('changing approved configuration pauses automation until explicitly enabled again',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  const changed=structuredClone(f.project);changed.summary.configurationHash='1'.repeat(64);
  assert.equal(prAutomationState(f.store,changed).enabled,false);
  assert.equal(await pollPrReviewJobs(f.store,changed,f.client([[f.pull()]]),f.signal),0);
  assert.throws(()=>configurePrAutomation(f.store,changed,true),/policy|approv/i);
  configurePrAutomation(...args,false);assert.equal(prAutomationState(...args).enabled,false);
});

test('disabling the watcher or changing policy during a GitHub request prevents stale enqueue',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  await pollPrReviewJobs(...args,{async request(){configurePrAutomation(...args,false);return [f.pull()];}},f.signal);
  assert.equal(listPrJobs(...args).length,0);
  configurePrAutomation(...args,true);
  await pollPrReviewJobs(...args,{async request(){saveReviewPolicy(...args,[f.skill.id],1,f.project.summary.configurationHash);return [f.pull()];}},f.signal);
  assert.equal(listPrJobs(...args).length,0);
});

test('a changed manifest or image creates a fresh identity for the same PR commits',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal);
  const first=listPrJobs(...args)[0];
  await writeFile(f.manifestFile,JSON.stringify({...f.manifest,profiles:f.manifest.profiles.map(entry=>({...entry,seed:99}))}));
  assert.equal(await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal),1);
  process.env.PROOF_PR_WORKER_IMAGE='different-approved-image';
  assert.equal(await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal),1);
  const jobs=listPrJobs(...args);assert.equal(jobs.length,3);
  assert.ok(jobs.every(job=>job.id===first.id||job.identity.datasetHash!==first.identity.datasetHash));
});

test('a reopened PR resumes its closed job while an owner cancellation stays cancelled',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal);
  const original=listPrJobs(...args)[0];
  await pollPrReviewJobs(...args,f.client([[]]),f.signal);
  assert.equal(listPrJobs(...args)[0].cancelReason,'closed');
  assert.equal(await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal),1);
  assert.equal(listPrJobs(...args)[0].id,original.id);
  assert.equal(listPrJobs(...args)[0].status,'queued');
  cancelPrJob(...args,original.id);
  assert.equal(await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal),0);
  assert.equal(listPrJobs(...args)[0].cancelReason,'owner');
});

test('an invalid listing member cannot establish that another PR closed',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal);
  const original=listPrJobs(...args)[0];
  await pollPrReviewJobs(...args,f.client([[null]]),f.signal);
  assert.equal(listPrJobs(...args).find(job=>job.id===original.id)!.status,'queued');
  assert.match(prAutomationState(...args).problem!,/invalid|incomplete|listing/i);
});

test('a deliberate manual poll queues current PRs while automatic reviews stay disabled',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  assert.equal(prAutomationState(...args).enabled,false);
  assert.equal(await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal,true),1);
  assert.equal(listPrJobs(...args).length,1);
  assert.equal(prAutomationState(...args).enabled,false);
});

test('polling A to B to A reactivates the existing job and retires the obsolete head',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  configurePrAutomation(...args,true);
  await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal);
  const a=listPrJobs(...args)[0];
  await pollPrReviewJobs(...args,f.client([[f.pull(7,'c'.repeat(40))]]),f.signal);
  assert.equal(await pollPrReviewJobs(...args,f.client([[f.pull()]]),f.signal),1);
  const current=listPrJobs(...args);
  assert.equal(current.length,2);assert.equal(current[0].id,a.id);assert.equal(current[0].status,'queued');assert.equal(current[1].status,'superseded');
});

test('only an observed ineligible PR or a complete listing can withdraw a review from the Inbox',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const poll=(pulls:unknown[])=>pollPrReviewJobs(...args,f.client([pulls]),f.signal,true);
  assert.equal(eligiblePrJobs(...args),undefined);
  await poll([f.pull(7),f.pull(8)]);
  const jobs=listPrJobs(...args),seven=jobs.find(job=>job.identity.pull===7)!,eight=jobs.find(job=>job.identity.pull===8)!;
  assert.deepEqual(eligiblePrJobs(...args),new Set([seven.id,eight.id]));
  await poll([null,{...f.pull(7),draft:true}]);
  assert.deepEqual(eligiblePrJobs(...args),new Set([eight.id]));
  await poll([f.pull(7)]);
  assert.deepEqual(eligiblePrJobs(...args),new Set([seven.id]));
  await poll([]);
  assert.equal(eligiblePrJobs(...args)!.size,0);
  assert.equal(eligiblePrJobs(f.store,{...f.project,summary:{...f.project.summary,configurationHash:'b'.repeat(64)}}),undefined);
});
