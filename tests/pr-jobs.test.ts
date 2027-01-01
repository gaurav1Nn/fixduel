import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/core/store';
import {DatabaseSync} from 'node:sqlite';
import type {ApprovedRepository} from '../src/repository/catalog';
import type {ReviewIdentity} from '../src/repository/review-types';
import {enqueuePrJob,listPrJobs,claimPrJob,heartbeatPrJob,finishPrJob,cancelPrJob,retryPrJob,reopenClosedPrJob,recoverExpiredPrJobs} from '../src/repository/pr-jobs';

async function setup(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'fixduel-pr-jobs-')),path=join(root,'state.sqlite');
  const store=new Store(path),second=new Store(path);
  t.after(async()=>{store.close();second.close();await rm(root,{recursive:true,force:true});});
  const profile:ApprovedRepository['profile']={
    version:1,id:'booking',repository:{path:root,revision:'a'.repeat(40)},allowedPaths:['src/**'],protectedPaths:['tests/**'],
    checks:[{name:'typecheck',argv:['node','--check','src/booking.mjs']},{name:'unit',argv:['node','tests/booking.mjs']},{name:'build',argv:['node','build.mjs']}],
    acceptance:{directory:join(root,'suite'),entry:'accept.mjs'},
    budgets:{attempts:3,wallTimeMs:1000,commandTimeMs:500,maxTokens:100,maxDiffBytes:1000,maxFiles:2,maxSnapshotBytes:1000},
  };
  const project:ApprovedRepository={profile,summary:{id:'booking',name:'Booking',revision:profile.repository.revision,criteria:['One seat is reserved at most once.'],allowedPaths:profile.allowedPaths,protectedPaths:profile.protectedPaths,checks:['typecheck','unit','build'],budgets:profile.budgets,configurationHash:'d'.repeat(64),suiteHash:'e'.repeat(64),github:{repo:'owner/booking',base:'main'}}};
  const identity:ReviewIdentity={repository:'owner/booking',pull:7,base:'a'.repeat(40),head:'b'.repeat(40),configurationHash:'d'.repeat(64),policyHash:'e'.repeat(64),datasetHash:'f'.repeat(64),skillsHash:'0'.repeat(64)};
  return {root,store,second,project,identity};
}

test('enqueue stores one immutable job per review identity and preserves completed results',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const first=enqueuePrJob(...args,f.identity,'A booking change');
  assert.equal(first.status,'queued');assert.equal(first.attempts,0);
  const duplicate=enqueuePrJob(f.second,f.project,{...f.identity},'Changed PR title');
  assert.equal(duplicate.id,first.id);assert.equal(duplicate.title,'A booking change');
  assert.equal(listPrJobs(...args).length,1);
  const owned=claimPrJob(...args,1000)!;
  assert.equal(finishPrJob(...args,first.id,owned.token,{status:'completed',reportId:'report-1'},2000),true);
  assert.equal(enqueuePrJob(...args,f.identity,'Another title').status,'completed');
  assert.equal(listPrJobs(...args)[0].reportId,'report-1');
});

test('a newer head or base supersedes pending work and rejects the prior worker result',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const first=enqueuePrJob(...args,f.identity,'Original PR');
  const owner=claimPrJob(...args,1000)!;
  const updated=enqueuePrJob(f.second,f.project,{...f.identity,head:'c'.repeat(40)},'Updated PR');
  assert.notEqual(updated.id,first.id);
  assert.equal(listPrJobs(...args).find(job=>job.id===first.id)!.status,'superseded');
  assert.equal(heartbeatPrJob(...args,first.id,owner.token,1100),false);
  assert.equal(finishPrJob(...args,first.id,owner.token,{status:'completed',reportId:'obsolete'},1200),false);
  const rebased=enqueuePrJob(...args,{...f.identity,head:'c'.repeat(40),base:'1'.repeat(40)},'New base');
  assert.notEqual(rebased.id,updated.id);
  assert.equal(listPrJobs(...args).find(job=>job.id===updated.id)!.status,'superseded');
  assert.equal(claimPrJob(...args,2000)!.job.id,rebased.id);
});

test('two SQLite connections cannot claim the same project work concurrently',async t=>{
  const f=await setup(t);
  const first=enqueuePrJob(f.store,f.project,f.identity,'First');
  enqueuePrJob(f.store,f.project,{...f.identity,pull:8},'Second');
  const claim=claimPrJob(f.store,f.project,1000)!;
  assert.equal(claim.job.id,first.id);
  assert.equal(claim.job.attempts,1);
  assert.equal(claim.job.lease!.expiresAt,31000);
  assert.equal(claimPrJob(f.second,f.project,1001),undefined);
  assert.equal(heartbeatPrJob(f.second,f.project,first.id,claim.token,2000),true);
  assert.equal(listPrJobs(f.store,f.project).find(job=>job.id===first.id)!.lease!.expiresAt,32000);
  assert.equal(finishPrJob(f.second,f.project,first.id,'wrong-token',{status:'completed'},2100),false);
  assert.equal(finishPrJob(f.second,f.project,first.id,claim.token,{status:'completed',reportId:'verified'},2200),true);
  assert.equal(claimPrJob(f.store,f.project,2300)!.job.identity.pull,8);
});

test('lease recovery survives reopening and stops after three claimed attempts',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Retry interrupted review');
  const first=claimPrJob(...args,1000)!;
  assert.equal(recoverExpiredPrJobs(...args,30999),0);
  assert.equal(recoverExpiredPrJobs(f.second,f.project,31000),1);
  let saved=listPrJobs(...args)[0];
  assert.equal(saved.status,'queued');assert.equal(saved.attempts,1);
  assert.equal(saved.retryAt,36000);
  assert.equal(heartbeatPrJob(...args,job.id,first.token,31001),false);
  assert.equal(finishPrJob(...args,job.id,first.token,{status:'completed'},31001),false);
  assert.equal(claimPrJob(...args,35999),undefined);
  const second=claimPrJob(f.second,f.project,36000)!;
  assert.notEqual(second.token,first.token);assert.equal(second.job.attempts,2);
  assert.equal(recoverExpiredPrJobs(...args,66000),1);
  saved=listPrJobs(...args)[0];assert.equal(saved.retryAt,76000);
  const reopened=new Store(f.store.path);
  try{
    const third=claimPrJob(reopened,f.project,76000)!;
    assert.equal(third.job.attempts,3);
    assert.equal(recoverExpiredPrJobs(reopened,f.project,106000),1);
    saved=listPrJobs(reopened,f.project)[0];
    assert.equal(saved.status,'incomplete');assert.equal(saved.lease,undefined);
    assert.equal(saved.retryAt,undefined);assert.match(saved.error!,/attempt|lease|interrupted/i);
    assert.equal(claimPrJob(reopened,f.project,200000),undefined);
    assert.throws(()=>retryPrJob(reopened,f.project,job.id,200000),/attempt|limit/i);
  }finally{reopened.close();}
});

test('expired workers cannot renew or finish before explicit recovery',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Expired worker');
  const owned=claimPrJob(...args,1000)!;
  assert.equal(heartbeatPrJob(...args,job.id,owned.token,31000),false);
  assert.equal(finishPrJob(...args,job.id,owned.token,{status:'completed'},31000),false);
});

test('cancellation invalidates ownership, remains idempotent and never requeues itself',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Cancelled');
  const owned=claimPrJob(...args,1000)!;
  cancelPrJob(f.second,f.project,job.id);cancelPrJob(...args,job.id);
  assert.equal(listPrJobs(...args)[0].status,'cancelled');
  assert.equal(listPrJobs(...args)[0].lease,undefined);
  assert.equal(finishPrJob(...args,job.id,owned.token,{status:'completed'},1100),false);
  assert.equal(recoverExpiredPrJobs(...args,100000),0);
  assert.equal(enqueuePrJob(...args,f.identity,'Try again').status,'cancelled');
  assert.throws(()=>retryPrJob(...args,job.id,1200),/failed|incomplete|cancel/i);
  assert.equal(claimPrJob(...args,100000),undefined);
});

test('only failed or incomplete jobs can be retried within the attempt budget',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Explicit retry');
  assert.throws(()=>retryPrJob(...args,job.id,1000),/failed|incomplete/i);
  const owned=claimPrJob(...args,1000)!;
  assert.equal(finishPrJob(...args,job.id,owned.token,{status:'failed',error:'Worker unavailable.'},2000),true);
  const retry=retryPrJob(f.second,f.project,job.id,3000);
  assert.equal(retry.status,'queued');assert.equal(retry.attempts,1);assert.equal(retry.error,undefined);
  assert.equal(retry.retryAt,8000);
  assert.equal(claimPrJob(...args,7999),undefined);
  assert.equal(claimPrJob(...args,8000)!.job.attempts,2);
});

test('retained job text removes secrets and private host paths',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const secret='ghp_'+('A1'.repeat(19));
  const job=enqueuePrJob(...args,f.identity,'Investigate '+f.root+'/customer.json '+secret+'\u0000');
  assert.ok(!job.title.includes(f.root));assert.ok(!job.title.includes(secret));assert.ok(!job.title.includes('\u0000'));
  const owned=claimPrJob(...args,1000)!;
  finishPrJob(...args,job.id,owned.token,{status:'incomplete',error:'Failed in '+f.root+'/report '+secret+'\u0000'},2000);
  const error=listPrJobs(...args)[0].error!;
  assert.ok(!error.includes(f.root));assert.ok(!error.includes(secret));assert.ok(!error.includes('\u0000'));
});

test('job actions cannot cross project boundaries or accept malformed source identity',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Private review');
  const other=structuredClone(f.project);other.profile.repository.path=join(f.root,'other');
  assert.equal(listPrJobs(f.second,other).length,0);
  assert.equal(claimPrJob(f.second,other,1000),undefined);
  assert.throws(()=>cancelPrJob(f.second,other,job.id),/not found/i);
  assert.throws(()=>enqueuePrJob(...args,{...f.identity,head:'main'},'Invalid'));
  assert.throws(()=>enqueuePrJob(...args,{...f.identity,repository:'other/booking'},'Wrong repository'));
  assert.throws(()=>enqueuePrJob(...args,{...f.identity,configurationHash:'1'.repeat(64)},'Unapproved config'));
  assert.throws(()=>enqueuePrJob(...args,f.identity,'   '));
  assert.throws(()=>claimPrJob(...args,Number.NaN));
});

test('an outdated failed review cannot be retried over a newer PR identity',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const old=enqueuePrJob(...args,f.identity,'Old PR head');
  const owner=claimPrJob(...args,1000)!;
  finishPrJob(...args,old.id,owner.token,{status:'failed',error:'First head failed.'},2000);
  const current=enqueuePrJob(...args,{...f.identity,head:'1'.repeat(40)},'New PR head');
  assert.throws(()=>retryPrJob(...args,old.id,3000),/newer|supersed/i);
  assert.equal(listPrJobs(...args).find(job=>job.id===old.id)!.error,'First head failed.');
  assert.equal(claimPrJob(...args,3000)!.job.id,current.id);
});

test('completed reports survive cancellation and malformed completion cannot change a running job',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Verified');
  const owner=claimPrJob(...args,1000)!;
  for(const result of [{status:'ready'},{status:'completed',reportId:'../another-project'},
    {status:'failed',error:'x'.repeat(8001)},{status:'completed',score:100}]){
    assert.throws(()=>finishPrJob(...args,job.id,owner.token,result as never,1100));
    assert.equal(listPrJobs(...args)[0].status,'running');
  }
  assert.equal(finishPrJob(...args,job.id,owner.token,{status:'completed',reportId:'report-1'},2000),true);
  cancelPrJob(...args,job.id);
  const saved=listPrJobs(...args)[0];
  assert.equal(saved.status,'completed');assert.equal(saved.reportId,'report-1');
});

test('private URL credentials are removed from retained errors',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Provider failure');
  const owner=claimPrJob(...args,1000)!;
  finishPrJob(...args,job.id,owner.token,{status:'failed',error:'Request https://alice:private-password@example.invalid/api failed.'},2000);
  assert.ok(!listPrJobs(...args)[0].error!.includes('private-password'));
});

test('only a PR closure cancellation can reopen without changing its review identity',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Reopened PR');
  const first=claimPrJob(...args,1000)!;
  cancelPrJob(...args,job.id,'closed');
  assert.equal(listPrJobs(...args)[0].cancelReason,'closed');
  const reopened=reopenClosedPrJob(...args,job.id);
  assert.equal(reopened.id,job.id);assert.equal(reopened.status,'queued');assert.equal(reopened.attempts,1);
  assert.equal(reopened.cancelReason,undefined);
  assert.equal(finishPrJob(...args,job.id,first.token,{status:'completed'},2000),false);
  cancelPrJob(...args,job.id);
  assert.equal(listPrJobs(...args)[0].cancelReason,'owner');
  assert.throws(()=>reopenClosedPrJob(...args,job.id),/closed|owner/i);
});

test('an explicit owner cancellation takes precedence over an earlier closure',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const job=enqueuePrJob(...args,f.identity,'Owner stopped closed PR');
  cancelPrJob(...args,job.id,'closed');
  cancelPrJob(...args,job.id);
  assert.equal(listPrJobs(...args)[0].cancelReason,'owner');
  assert.throws(()=>reopenClosedPrJob(...args,job.id),/closed|owner/i);
});

test('A to B to A observes the current identity even when both events have the same timestamp',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  t.mock.method(Date,'now',()=>1000);
  const a=enqueuePrJob(...args,f.identity,'A');
  const b=enqueuePrJob(f.second,f.project,{...f.identity,head:'c'.repeat(40)},'B');
  const returned=enqueuePrJob(...args,f.identity,'A again');
  assert.equal(returned.id,a.id);assert.equal(returned.title,'A');assert.equal(returned.status,'queued');
  assert.ok(returned.observation!>b.observation!);
  assert.deepEqual(listPrJobs(f.second,f.project).map(job=>job.id),[a.id,b.id]);
  assert.equal(listPrJobs(...args)[1].status,'superseded');
  assert.equal(claimPrJob(f.second,f.project,1100)!.job.id,a.id);
  const duplicate=enqueuePrJob(...args,f.identity,'Still A');
  assert.equal(duplicate.observation,returned.observation);
  assert.equal(duplicate.status,'running');assert.equal(duplicate.attempts,1);
});

test('a completed A report is reusable after B without rewriting its result or attempts',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  t.mock.method(Date,'now',()=>1000);
  const a=enqueuePrJob(...args,f.identity,'Verified A'),owned=claimPrJob(...args,1000)!;
  finishPrJob(...args,a.id,owned.token,{status:'completed',reportId:'report-a'},1500);
  const completed=listPrJobs(...args)[0];
  enqueuePrJob(f.second,f.project,{...f.identity,base:'1'.repeat(40)},'B');
  const returned=enqueuePrJob(...args,f.identity,'Observed A');
  assert.equal(returned.id,a.id);assert.equal(returned.status,'completed');assert.equal(returned.reportId,'report-a');
  assert.equal(returned.attempts,1);assert.equal(returned.createdAt,completed.createdAt);assert.equal(returned.updatedAt,completed.updatedAt);
  assert.ok(returned.observation!>completed.observation!);
  assert.equal(listPrJobs(...args)[0].id,a.id);
  assert.equal(claimPrJob(...args,2000),undefined);
});

test('observing A again preserves an owner cancellation and supersedes active B',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const a=enqueuePrJob(...args,f.identity,'Cancelled A');cancelPrJob(...args,a.id);
  const b=enqueuePrJob(...args,{...f.identity,head:'c'.repeat(40)},'B');
  const returned=enqueuePrJob(f.second,f.project,f.identity,'A again');
  assert.equal(returned.id,a.id);assert.equal(returned.status,'cancelled');assert.equal(returned.cancelReason,'owner');
  assert.equal(listPrJobs(...args)[0].id,a.id);assert.equal(listPrJobs(...args).find(job=>job.id===b.id)!.status,'superseded');
  assert.equal(claimPrJob(...args),undefined);
});

test('an old closed A job becomes the latest observation when reopened after B',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const a=enqueuePrJob(...args,f.identity,'Closed A');cancelPrJob(...args,a.id,'closed');
  const b=enqueuePrJob(...args,{...f.identity,head:'c'.repeat(40)},'B');
  const reopened=reopenClosedPrJob(f.second,f.project,a.id);
  assert.equal(reopened.id,a.id);assert.equal(reopened.status,'queued');assert.ok(reopened.observation!>b.observation!);
  assert.equal(listPrJobs(...args)[0].id,a.id);assert.equal(listPrJobs(...args)[1].status,'superseded');
});

test('legacy jobs without observation numbers retain chronology and can become current again',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const a=enqueuePrJob(...args,f.identity,'Legacy A');
  const b=enqueuePrJob(...args,{...f.identity,head:'c'.repeat(40)},'Legacy B');
  const db=new DatabaseSync(f.store.path);
  try{
    for(const job of [a,b]){
      const saved=JSON.parse(String(db.prepare('SELECT data FROM pr_jobs WHERE id=?').get(job.id)!.data));
      delete saved.observation;db.prepare('UPDATE pr_jobs SET data=? WHERE id=?').run(JSON.stringify(saved),job.id);
    }
  }finally{db.close();}
  assert.deepEqual(listPrJobs(f.second,f.project).map(job=>job.id),[b.id,a.id]);
  const restored=enqueuePrJob(f.second,f.project,f.identity,'Legacy A again');
  assert.equal(restored.id,a.id);assert.equal(restored.status,'queued');assert.ok(Number.isSafeInteger(restored.observation));
  assert.deepEqual(listPrJobs(...args).map(job=>job.id),[a.id,b.id]);
});

test('observing an exhausted superseded job never grants a fourth execution attempt',async t=>{
  const f=await setup(t),args=[f.store,f.project] as const;
  const a=enqueuePrJob(...args,f.identity,'Exhausted A');
  let owner=claimPrJob(...args,1000)!;
  finishPrJob(...args,a.id,owner.token,{status:'failed'},1100);retryPrJob(...args,a.id,1200);
  owner=claimPrJob(...args,6200)!;
  finishPrJob(...args,a.id,owner.token,{status:'failed'},6300);retryPrJob(...args,a.id,6400);
  owner=claimPrJob(...args,16400)!;assert.equal(owner.job.attempts,3);
  enqueuePrJob(f.second,f.project,{...f.identity,head:'c'.repeat(40)},'B');
  const exhausted=enqueuePrJob(...args,f.identity,'A again');
  assert.equal(exhausted.id,a.id);assert.equal(exhausted.status,'incomplete');assert.equal(exhausted.attempts,3);
  assert.equal(claimPrJob(...args,20000),undefined);
});
