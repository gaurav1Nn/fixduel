import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureRepository} from './helpers/repository';
import {Store} from '../src/core/store';
import {requireApprovedRepository} from '../src/repository/catalog';
import {memoryContext} from '../src/repository/team-memory';
import {GET,POST} from '../src/app/api/repositories/memory/route';

async function setup(t:TestContext) {
  const f=await fixtureRepository();
  const catalog=join(f.root,'catalog.json'),path=join(f.root,'memory.sqlite');
  const store=new Store(path),scope=globalThis as {proofStore?:Store};
  const old=scope.proofStore,names=['PROOF_REPOSITORY_PROFILES','PROOF_OWNER_TOKEN','PROOF_ORIGIN'] as const;
  const values=names.map(name=>process.env[name]);
  t.after(async()=>{
    scope.proofStore=old;
    store.close();
    names.forEach((name,i)=>{if(values[i]===undefined)delete process.env[name];else process.env[name]=values[i];});
    await f.cleanup();
  });
  process.env.PROOF_REPOSITORY_PROFILES=catalog;
  process.env.PROOF_OWNER_TOKEN='memory-owner-secret';
  process.env.PROOF_ORIGIN='https://example.org';
  scope.proofStore=store;
  const profileId=f.profile.id;
  await writeFile(catalog,JSON.stringify([{name:'Pricing',profile:f.file,criteria:['Multiply correctly.']}]));
  const registration=await requireApprovedRepository(profileId);
  const url='https://example.org/api/repositories/memory';
  function requestHeaders(owner:boolean,origin='https://example.org') {
    return owner?{origin,authorization:'Bearer memory-owner-secret'}:{origin,authorization:''};
  }
  const get=(extra='',owner=true)=>GET(new Request(url+'?profileId='+profileId+extra,{headers:requestHeaders(owner)}));
  const post=(fields:object,owner=true,origin?:string)=>POST(new Request(url,{
    method:'POST',headers:requestHeaders(owner,origin),body:JSON.stringify({profileId,configurationHash:registration.summary.configurationHash,...fields}),
  }));
  return {...f,path,registration,store,get,post};
}

test('only an owner may read or change memory for a registered project',async t=>{
  const f=await setup(t);
  const add={action:'add',kind:'decision',text:'Use integer cents.'};
  assert.equal((await f.get('',false)).status,401);
  assert.equal((await f.post(add,false)).status,401);
  assert.equal((await f.post(add,true,'https://other.example')).ok,false);
  assert.equal((await f.get('&profileId=other')).status,400);
  assert.equal((await f.get('&path=/tmp')).status,400);
  assert.equal((await f.post({...add,path:'/tmp'})).status,400);
  assert.equal((await f.post({...add,profileId:'missing'})).status,404);
  assert.equal((await f.post({...add,configurationHash:'stale'})).status,409);
  const response=await f.get();
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control')??'',/private, no-store/);
  assert.deepEqual((await response.json()).notes,[]);
  process.env.PROOF_REPOSITORY_PROFILES=join(f.root,'missing.json');
  const missing=await f.get();
  assert.equal(missing.ok,false);
  assert.ok(!(await missing.text()).includes(f.root));
});

test('project memory persists across connections and commits while other profiles and directories stay isolated',async t=>{
  const f=await setup(t);
  for(const [kind,text] of [['decision','Store cents.'],['convention','Prefer named exports.'],['problem','Watch zero quantities.']]){
    assert.equal((await f.post({action:'add',kind,text})).ok,true);
  }
  const second=new Store(f.path);
  try{
    const future=structuredClone(f.registration);
    future.profile.repository.revision='a'.repeat(40);
    const context=memoryContext(second,future);
    assert.equal(context.length,3);
    assert.ok(context.some(line=>line.includes('Store cents.')));
    assert.ok(context.some(line=>line.includes('Prefer named exports.')));
    assert.ok(context.some(line=>line.includes('Watch zero quantities.')));
    future.profile.repository.path=join(f.root,'other');
    assert.deepEqual(memoryContext(second,future),[]);
    const renamed=structuredClone(f.registration);renamed.profile.id='other';
    assert.deepEqual(memoryContext(second,renamed),[]);
  }finally{second.close();}
});

test('notes are advisory and bounded, reject malformed input and scrub recognized credentials and host paths',async t=>{
  const f=await setup(t);
  for (const fields of [{text:'   '},{text:'x'.repeat(301)},{text:3},{kind:'command'},{action:'run'},{execute:true}]) {
    assert.equal((await f.post({action:'add',kind:'decision',text:'Check it.',...fields})).status,400);
  }
  const note='Prefer receipts. memory-owner-secret ghp_FAKECANARYSECRET12345 Bearer canary-token api_key=secretvalue '+f.repo+'/src/private';
  const added=await f.post({action:'add',kind:'convention',text:note});
  assert.equal(added.ok,true);
  const snapshot=await added.text()+await (await f.get()).text()+JSON.stringify(memoryContext(f.store,f.registration));
  assert.ok(snapshot.includes('Prefer receipts.'));
  for(const value of ['memory-owner-secret','FAKECANARY','canary-token','secretvalue',f.root])assert.ok(!snapshot.includes(value));
  assert.equal(f.store.all().length,0);
  for(let i=0;i<9;i++)assert.ok((await f.post({action:'add',kind:'decision',text:String(i).repeat(300)})).ok);
  assert.equal((await f.post({action:'add',kind:'decision',text:'Excess'})).ok,false);
  const context=memoryContext(f.store,f.registration);
  assert.equal(context.length,10);assert.ok(context.join('\n').length<3500);
});

test('edits and deletion change future context but a stale tab cannot overwrite or remove a newer decision',async t=>{
  const f=await setup(t);
  const added=await (await f.post({action:'add',kind:'convention',text:'Old rule'})).json();
  const {id,version}=added.notes[0];
  const snapshot=memoryContext(f.store,f.registration);
  const change={action:'update',kind:'decision',text:'Current rule',id,version};
  const updated=await f.post(change);
  assert.ok(updated.ok);
  assert.equal((await f.post({...change,text:'Stale rule'})).status,409);
  assert.equal((await f.post({action:'delete',id,version})).status,409);
  assert.match(snapshot.join(''),/Old rule/);
  assert.match(memoryContext(f.store,f.registration).join(''),/Current rule/);
  const latest=(await updated.json()).notes[0];
  assert.ok((await f.post({action:'delete',id,version:latest.version})).ok);
  assert.deepEqual(memoryContext(f.store,f.registration),[]);
});

test('repeat failures are counted across distinct revisions and remain advisory until the owner saves a note',async t=>{
  const f=await setup(t);
  for(const revision of ['a','a','b']){
    const registration=structuredClone(f.registration);
    registration.summary.revision=revision.repeat(40);
    const run=f.store.createRepository({title:'Pricing issue',report:'A private report'},registration);
    f.store.mutate(run.id,r=>{
      r.status='failed';
      r.baseline={checks:[
        {id:'total',name:'Wrong total',passed:false,detail:'private log',durationMs:3},
        {id:'receipt',name:'Receipt label',passed:revision==='b',detail:'private log',durationMs:3},
      ],passed:false,startedAt:run.createdAt,durationMs:6,suiteHash:registration.summary.suiteHash,trials:0};
    });
  }
  const text=await (await f.get()).text();
  assert.ok(!text.includes('private log')&&!text.includes('private report'));
  assert.deepEqual(JSON.parse(text).recurring,[{name:'Wrong total',revisions:2}]);
  assert.deepEqual(memoryContext(f.store,f.registration),[]);
});
