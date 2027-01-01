import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {Store} from '../src/core/store';
import type {Run} from '../src/core/types';
import {publicRun} from '../src/core/public-view';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
import {requireApprovedRepository} from '../src/repository/catalog';
import {executeRepositoryRun} from '../src/repository/dashboard';
import {checkMonitors,configureMonitor} from '../src/repository/monitor';
import {POST} from '../src/app/api/runs/route';

async function fixture(){
  const f=await fixtureRepository(),catalog=join(f.root,'catalog.json');
  const profileId='owned-pricing',token='test-handoff-owner';
  await writeFile(f.file,JSON.stringify({...f.profile,id:profileId}));
  const entries=[{profile:f.file,name:'Checkout',criteria:['Use the ordered quantity.']}];
  await writeFile(catalog,JSON.stringify(entries));
  const global=globalThis as {proofStore?:Store},prior=global.proofStore;
  const previous=process.env.PROOF_REPOSITORY_PROFILES,owner=process.env.PROOF_OWNER_TOKEN;
  process.env.PROOF_REPOSITORY_PROFILES=catalog;
  process.env.PROOF_OWNER_TOKEN=token;
  const store=new Store(join(f.root,'db.sqlite'));
  global.proofStore=store;
  const credentials={authorization:'Bearer '+token};
  const url='https://example.test/api/runs';
  const create=(fields:object,owner=true)=>POST(new Request(url,{
    method:'POST',headers:owner?credentials:{},body:JSON.stringify(fields),
  }));
  async function preview(id:string,owner=true){
    const {GET}=await import('../src/app/api/runs/[id]/repair-draft/route');
    return GET(new Request(url+'/'+id+'/repair-draft',{headers:owner?credentials:{}}),{params:Promise.resolve({id})});
  }
  async function monitor(){
    const entry=await requireApprovedRepository(profileId);
    await configureMonitor(store,profileId,entry.summary.configurationHash);
    await checkMonitors(store);
    const latest=store.all()[0];
    assert.equal(latest.status,'checked',latest.error);
    return latest;
  }
  return {...f,store,create,preview,entries,catalog,profileId,monitor,cleanup:async()=>{
    store.close();global.proofStore=prior;
    if(previous===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=previous;
    if(owner===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=owner;
    await f.cleanup();
  }};
}

test('a failed monitor can become an edited private assignment without inheriting approval or starting a model',async()=>{
  const f=await fixture();try{
    const source=await f.monitor();
    const edited={profileId:f.profileId,repairFrom:source.id,title:'Fix quantities',report:'Prioritize overcharging.'};
    assert.equal((await f.create(edited,false)).status,401);
    const response=await f.create(edited);
    assert.equal(response.status,201);
    const run:Run=await response.json();
    assert.equal(run.title,edited.title);assert.equal(run.report,edited.report);
    assert.equal(run.status,'awaiting_approval');assert.equal(run.isPublic,false);
    assert.equal(run.approvedCriteriaHash,undefined);assert.equal(run.repositoryReport,undefined);
    assert.equal(run.repository?.revision,source.repository?.revision);
    assert.deepEqual(run.criteria,f.entries[0].criteria);
    assert.equal(f.store.require(run.id).repairFrom,source.id);
    assert.ok(!JSON.stringify(publicRun(f.store.require(run.id))).includes(source.id));
    assert.equal(f.store.require(source.id).status,'checked');
    assert.equal(f.store.hasActiveRun(),false);
  }finally{await f.cleanup();}
});

test('draft preview is owner-only, bounded to observed failures, and excludes private context and paths',async()=>{
  const f=await fixture();try{
    await writeFile(join(f.suite,'accept.mjs'),`console.log(JSON.stringify({checks:[
      {id:'sum',name:'Use exact quantity',passed:false,detail:'Expected 20, observed 30 at /tmp/hidden Bearer SENSITIVEACCESSKEY'},
      {id:'pass',name:'Passing test',passed:true,detail:'Unrelated detail'},
      ...Array.from({length:30},(_,i)=>({id:'failed-'+i,name:'Extra failure '+i,passed:false,detail:'x'.repeat(3999)}))
    ]}))`);
    const source=await f.monitor();
    f.store.setPublic(source.id,true);
    assert.equal((await f.preview(source.id,false)).status,401);
    const response=await f.preview(source.id);
    assert.equal(response.status,200);assert.match(response.headers.get('cache-control')??'',/no-store/);
    const value=await response.json();
    assert.equal(value.profileId,f.profileId);
    assert.equal(value.revision,source.repository!.revision);
    assert.match(value.title,/Use exact quantity/);
    assert.match(value.report,/Expected 20, observed 30/);
    assert.match(value.report,/31/);
    assert.doesNotMatch(JSON.stringify(value),/hidden|SENSITIVEACCESSKEY|Passing test|Unrelated detail|repositoryProfile/);
    assert.ok(value.title.length<=160&&value.report.length<=5000);
    assert.equal(f.store.all().length,1);
  }finally{await f.cleanup();}
});

test('a stale, clean or inconclusive result cannot create a repair and an intake cannot change the test plan',async()=>{
  const f=await fixture();try{
    const source=await f.monitor();
    const data={profileId:f.profileId,title:'Repair price',report:'Unexpected total.',repairFrom:source.id};
    for(const patch of [{qa:'codex'},{qa:'replay'},{repairFrom:'missing'},{repairFrom:42},{profileId:undefined,fixture:'booking'}]){
      assert.equal((await f.create({...data,...patch})).status,400);
    }
    assert.equal((await f.preview(source.id)).status,200);
    await writeFile(f.catalog,JSON.stringify([{...f.entries[0],criteria:['Changed after preview.']}]));
    assert.equal((await f.preview(source.id)).status,409);
    assert.equal((await f.create(data)).status,400);
    await writeFile(f.catalog,JSON.stringify([{...f.entries[0],execution:'sprites'}]));
    assert.equal((await f.preview(source.id)).status,409);
    assert.equal((await f.create(data)).status,400);
    await writeFile(f.catalog,JSON.stringify(f.entries));
    const original={...f.profile,id:f.profileId};
    await writeFile(f.file,JSON.stringify({...original,repository:{...original.repository,revision:'a'.repeat(40)}}));
    assert.equal((await f.create(data)).status,400);
    await writeFile(f.file,JSON.stringify(original));
    assert.equal((await f.preview(source.id)).status,200);
    f.store.mutate(source.id,r=>{r.baseline!.inconclusive=true;});
    assert.equal((await f.create(data)).status,400);
    f.store.mutate(source.id,r=>{r.baseline!.inconclusive=false;r.baseline!.passed=true;});
    assert.equal((await f.create(data)).status,400);
    assert.equal(f.store.all().length,1);
  }finally{await f.cleanup();}
});

test('a failing saved case is carried into the reviewed repair and stops being a replay',async()=>{
  const f=await fixture();try{
    const first:Run=await (await f.create({profileId:f.profileId,qa:'quick',title:'Repair totals',report:'3 items at $12.49'})).json();
    const start=async(run:Run)=>{
      f.store.approve(run.id,run.criteria);f.store.queue(run.id);
      await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:f.root,agent:async()=>({
        diff:twoFileDiff.replace('=> price * qty;', '=> Math.round(price * qty * 100) / 100;'),summary:'Test',tokens:1,model:'Test'
      })});
      return f.store.require(run.id);
    };
    assert.equal((await start(first)).status,'ready');
    const replay=await start(await (await f.create({profileId:f.profileId,qa:'replay'})).json());
    const preview=await (await f.preview(replay.id)).json();
    assert.match(preview.report,/37.47/);
    const next:Run=await (await f.create({profileId:f.profileId,title:preview.title,report:preview.report,repairFrom:replay.id})).json();
    assert.equal(next.qa?.mode,'memory');assert.equal(next.qa?.tokens,0);
    assert.deepEqual(next.qa?.cases,replay.qa?.cases);
    assert.equal(next.status,'awaiting_approval');assert.equal(next.qa?.cases[0].sourceRun,first.id);
    assert.equal(next.criteria.some(value=>value.includes('Run checks only')),false);
  }finally{await f.cleanup();}
});
