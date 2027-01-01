import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {Store} from '../src/core/store';
import {publicRun} from '../src/core/public-view';
import {reviewFixture} from './helpers/repository-review';

async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'fixduel-inbox-'));
  const store=new Store(join(root,'proof.sqlite'));
  const draft=(title:string)=>store.create({fixture:'booking',title,report:'Two reservations for one seat'});
  return {store,draft,cleanup:async()=>{store.close();await rm(root,{recursive:true,force:true});}};
}

test('only the owner can prioritize an assignment, and a private blocker prevents execution across processes',async()=>{
  const f=await fixture();
  const global=globalThis as {proofStore?:Store},before=global.proofStore,token=process.env.PROOF_OWNER_TOKEN;
  const observer=new Store(f.store.path);
  try{
    const run=f.draft('Fix seats');
    process.env.PROOF_OWNER_TOKEN='inbox-test-token';global.proofStore=f.store;
    const {GET,POST}=await import('../src/app/api/inbox/route');
    const req=(data?:object,owner=true,origin='https://test.example')=>new Request('https://test.example/api/inbox',{
      method:data?'POST':'GET',headers:{origin,...owner?{authorization:'Bearer inbox-test-token'}:{}},body:data?JSON.stringify(data):undefined,
    });
    const change={action:'triage',id:run.id,priority:'urgent',blocker:'Waiting for partner approval'};
    assert.equal((await GET(req(undefined,false))).status,401);
    assert.equal((await POST(req(change,false))).status,401);
    assert.equal((await POST(req(change,true,'https://elsewhere.example'))).status,400);
    for(const patch of [{priority:'danger'},{blocker:'x'.repeat(301)},{status:'ready'},{blocker:42}]){
      assert.equal((await POST(req({...change,...patch}))).status,400);
    }
    f.store.approve(run.id,run.criteria);
    assert.equal((await POST(req(change))).status,200);
    assert.equal(observer.require(run.id).priority,'urgent');
    const inbox=await (await GET(req())).json();
    assert.equal(inbox.items[0].blocker,change.blocker);
    assert.ok(!('report' in inbox.items[0]));
    assert.equal(JSON.stringify(publicRun(observer.require(run.id))).includes(change.blocker),false);
    assert.throws(()=>observer.queue(run.id),/blocked/i);
    assert.equal((await POST(req({...change,blocker:''}))).status,200);
    assert.equal(observer.queue(run.id).status,'queued');
    assert.equal((await POST(req(change))).status,400);
  }finally{
    global.proofStore=before;if(token===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=token;
    observer.close();await f.cleanup();
  }
});

test('an unavailable checkout can be stopped without losing access to the inbox or leaving a monitoring warning',async()=>{
  const f=await fixture(),global=globalThis as {proofStore?:Store},before=global.proofStore;
  const catalog=process.env.PROOF_REPOSITORY_PROFILES,token=process.env.PROOF_OWNER_TOKEN;
  try{
    global.proofStore=f.store;
    process.env.PROOF_REPOSITORY_PROFILES=f.store.path+'.missing';
    process.env.PROOF_OWNER_TOKEN='inbox-test-token';
    const {GET,POST}=await import('../src/app/api/inbox/route');
    const headers={origin:'https://test.example',authorization:'Bearer inbox-test-token'};
    const url='https://test.example/api/inbox';
    const read=async()=>await (await GET(new Request(url,{headers}))).json();
    const task=f.draft('Handle seat conflict');
    f.store.startMonitor('demo','previous-approval');
    const snapshot=await read();
    assert.equal(snapshot.items[0].id,task.id);
    assert.equal(snapshot.watches[0].state,'paused');
    assert.ok(snapshot.catalogError);
    const stopped=await POST(new Request(url,{method:'POST',headers,body:JSON.stringify({action:'stop',profileId:'demo'})}));
    assert.equal(stopped.status,200);
    const after=await read();
    assert.deepEqual(after.watches,[]);
    assert.ok(!after.catalogError);
  }finally{
    global.proofStore=before;
    if(token===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=token;
    if(catalog===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=catalog;
    await f.cleanup();
  }
});

test('the standup uses local calendar days, separates verified patches from publication and includes older pending decisions',async()=>{
  const {inboxItem,standup,sortInbox}=await import('../src/core/inbox');
  const now=new Date(2026,11,28,10),today=now.toISOString(),yesterday=new Date(2026,11,27,23,59).toISOString();
  const run=reviewFixture();
  const rows=[
    inboxItem({...run,id:'older',status:'published',statusAt:yesterday,updatedAt:today}),
    inboxItem({...run,id:'new',status:'published',statusAt:today}),
    inboxItem({...run,id:'review',status:'ready',statusAt:yesterday}),
    inboxItem({...run,id:'queued',status:'awaiting_approval',statusAt:yesterday}),
    inboxItem({...run,id:'blocked',status:'awaiting_approval',blocker:'Need example',statusAt:yesterday}),
    inboxItem({...run,id:'check',status:'checked',statusAt:today,priority:'urgent'}),
    inboxItem({...run,id:'repair',status:'failed',statusAt:today}),
    inboxItem({...run,id:'cancel',status:'cancelled',statusAt:today}),
  ];
  const report=standup(rows,now);
  assert.deepEqual(report.completed.map(i=>i.id),['new']);
  assert.deepEqual(report.failed.map(i=>i.id),['check','repair']);
  assert.deepEqual(report.pending.map(i=>i.id),['review','queued']);
  assert.deepEqual(report.blocked.map(i=>i.id),['blocked']);
  assert.equal(sortInbox(rows)[0].id,'check');
  assert.equal(rows[0].id,'older');
});

test('recovery today counts an interrupted assignment started on an earlier day in today’s standup',async()=>{
  const {inboxItems,standup}=await import('../src/core/inbox');
  const f=await fixture();
  try{
    const run=f.draft('Overnight repair');
    f.store.approve(run.id,run.criteria);
    const queued=f.store.queue(run.id);
    queued.statusAt=new Date(2000,0,1).toISOString();
    f.store.save(queued);
    assert.equal(f.store.recoverInterrupted()[0]?.reason,'interrupted');
    assert.deepEqual(standup(inboxItems(f.store)).failed.map(item=>item.id),[run.id]);
  }finally{await f.cleanup();}
});

test('inbox covers more than the 50 most recent duels, without exposing patches, private notes or filesystem paths',async()=>{
  const f=await fixture();try{
    const first=f.draft('Still needs approval');
    f.store.mutate(first.id,r=>{r.memoryNotes=['Internal note'];r.candidates[0].diff='sensitive diff';});
    for(let i=0;i<51;i++)f.draft('Task '+i);
    const {inboxItems}=await import('../src/core/inbox');
    const result=inboxItems(f.store);
    assert.equal(result.length,52);assert.ok(result.some(r=>r.id===first.id));
    assert.doesNotMatch(JSON.stringify(result),/sensitive diff|Internal note/);
    assert.doesNotMatch(JSON.stringify(publicRun(f.store.require(first.id))),/Internal note/);
  }finally{await f.cleanup();}
});

test('repository intake freezes private notes that reach both repair strategies even when future memory changes',async()=>{
  const {fixtureRepository,twoFileDiff}=await import('./helpers/repository');
  const {executeRepositoryRun}=await import('../src/repository/dashboard');
  const {requireApprovedRepository}=await import('../src/repository/catalog');
  const {changeMemory}=await import('../src/repository/team-memory');
  const {writeFile}=await import('node:fs/promises');
  const {POST}=await import('../src/app/api/runs/route');
  const f=await fixtureRepository(),global=globalThis as {proofStore?:Store},before=global.proofStore;
  const old=process.env.PROOF_REPOSITORY_PROFILES,token=process.env.PROOF_OWNER_TOKEN;
  const store=new Store(join(f.root,'proof.sqlite'));
  try{
    global.proofStore=store;process.env.PROOF_OWNER_TOKEN='test-notes';
    process.env.PROOF_REPOSITORY_PROFILES=join(f.root,'catalog.json');
    await writeFile(process.env.PROOF_REPOSITORY_PROFILES,JSON.stringify([{name:'Shop',profile:f.file,criteria:['Correct totals']}]));
    const registration=await requireApprovedRepository(f.profile.id);
    const add=(text:string)=>changeMemory(store,registration,{profileId:f.profile.id,configurationHash:registration.summary.configurationHash,action:'add',kind:'convention',text});
    add('Use integer cents.');
    const response=await POST(new Request('https://test.example/api/runs',{method:'POST',headers:{authorization:'Bearer test-notes'},body:JSON.stringify({profileId:f.profile.id,title:'Fix prices',report:'Extra item charged'})}));
    const run=await response.json();assert.equal(response.status,201);
    assert.match(JSON.stringify(run.memoryNotes)||'',/integer cents/);
    add('Later note');
    const context:string[][]=[];
    store.approve(run.id,run.criteria);store.queue(run.id);
    await executeRepositoryRun(run.id,store,new AbortController(),{dataDir:f.root,agent:async input=>{
      context.push(input.memoryNotes??[]);
      return {diff:twoFileDiff,summary:'Synthetic',model:'Fixture',tokens:1};
    }});
    assert.deepEqual(context,[run.memoryNotes,run.memoryNotes]);
    const result=store.require(run.id);
    assert.equal(result.status,'ready',result.error);
    assert.doesNotMatch(JSON.stringify(publicRun(result)),/integer cents|Later note/);
    assert.doesNotMatch(JSON.stringify(result.repositoryReport),/integer cents|Later note/);
  }finally{
    store.close();global.proofStore=before;
    if(old===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=old;
    if(token===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=token;
    await f.cleanup();
  }
});
