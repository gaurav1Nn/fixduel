import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureRepository} from './helpers/repository';
import {Store} from '../src/core/store';
import {GET as profiles} from '../src/app/api/repositories/route';
import {POST as createRun} from '../src/app/api/runs/route';
import {GET as artifact} from '../src/app/api/artifacts/[...path]/route';

test('only an owner can select server-approved repository profiles and browser paths cannot become commands',async()=>{
  const f=await fixtureRepository();const names=['PROOF_REPOSITORY_PROFILES','PROOF_OWNER_TOKEN','PROOF_DATA_DIR'] as const;
  const previous=names.map(n=>process.env[n]);const global=globalThis as unknown as {proofStore?:Store};const before=global.proofStore;
  const store=new Store(join(f.root,'api.sqlite'));global.proofStore=store;
  await writeFile(join(f.root,'catalog.json'),JSON.stringify([{name:'Approved pricing',profile:f.file,criteria:['Two items cost $20.']}]));
  process.env.PROOF_REPOSITORY_PROFILES=join(f.root,'catalog.json');process.env.PROOF_OWNER_TOKEN='owner-token';process.env.PROOF_DATA_DIR=f.root;
  const request=(payload:unknown,owner=true)=>new Request('https://demo.example/api/runs',{method:'POST',headers:owner?{authorization:'Bearer owner-token'}:{},body:JSON.stringify(payload)});
  try{
    assert.equal((await profiles(new Request('https://demo.example/api/repositories'))).status,401);
    const listing=await profiles(new Request('https://demo.example/api/repositories',{headers:{authorization:'Bearer owner-token'}}));
    const text=await listing.text();assert.ok(text.includes(f.profile.repository.revision));assert.ok(!text.includes(f.root));
    assert.equal((await createRun(request({profileId:f.profile.id,title:'Fix',report:'Bug'},false))).status,401);
    assert.equal((await createRun(request({profileId:'not-approved',title:'Fix',report:'Bug'}))).status,400);
    assert.equal((await createRun(request({profileId:f.profile.id,title:'Fix',report:'Bug',profile:{repository:{path:'/etc'}}}))).status,400);
    const response=await createRun(request({profileId:f.profile.id,title:'Fix receipt',report:'Two items overcharge.'}));
    assert.equal(response.status,201);
    const run=await response.json();assert.equal(run.fixture,'repository');assert.equal(run.isPublic,false);assert.equal(run.repository.revision,f.profile.repository.revision);
    assert.equal(store.all().length,1);
    store.setPublic(run.id,true);
    await mkdir(join(f.root,'artifacts',run.id),{recursive:true});
    const exactPatch='Verified diff context contains ghp_EXAMPLECANARYSECRET123456789';
    await writeFile(join(f.root,'artifacts',run.id,'candidate-a.patch'),exactPatch);
    const params={params:Promise.resolve({path:[run.id,'candidate-a.patch']})};
    assert.equal((await artifact(new Request('https://demo.example/artifact'),params)).status,404);
    assert.equal(await (await artifact(new Request('https://demo.example/artifact',{headers:{authorization:'Bearer owner-token'}}),params)).text(),exactPatch);
  }finally{global.proofStore=before;store.close();names.forEach((n,i)=>{if(previous[i]===undefined)delete process.env[n];else process.env[n]=previous[i];});await f.cleanup();}
});
