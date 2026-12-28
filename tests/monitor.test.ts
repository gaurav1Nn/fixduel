import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFile,readFile} from 'node:fs/promises';
import {Store} from '../src/core/store';
import {fixtureRepository} from './helpers/repository';
import {git} from '../src/repository/workspace';
import {requireApprovedRepository} from '../src/repository/catalog';

async function fixture(){
  const f=await fixtureRepository(),store=new Store(join(f.root,'proof.sqlite'));
  const old=process.env.PROOF_REPOSITORY_PROFILES;
  process.env.PROOF_REPOSITORY_PROFILES=join(f.root,'catalog.json');
  await writeFile(process.env.PROOF_REPOSITORY_PROFILES,JSON.stringify([{profile:f.file,name:'Owned',criteria:['Calculate the correct total.']}]));
  const registration=await requireApprovedRepository(f.profile.id);
  return {...f,store,registration,cleanup:async()=>{
    store.close();if(old===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=old;
    await f.cleanup();
  }};
}

test('monitoring requires opt-in, checks each registered revision once, and never runs models or edits the source',async()=>{
  const f=await fixture(),observer=new Store(f.store.path);try{
    const {checkMonitors,configureMonitor}=await import('../src/repository/monitor');
    const {id,configurationHash}=f.registration.summary;
    await checkMonitors(f.store);assert.equal(f.store.all().length,0);
    await assert.rejects(configureMonitor(f.store,id,'wrong-hash'),/changed/i);
    await configureMonitor(f.store,id,configurationHash);
    const claim=f.store.claimPlanner();
    await checkMonitors(observer);assert.equal(f.store.all().length,0);
    f.store.releaseExecution(claim);
    await Promise.all([checkMonitors(f.store),checkMonitors(observer)]);
    const [initial]=f.store.all();
    assert.equal(f.store.all().length,1);
    assert.equal(initial.status,'checked',initial.error);
    assert.equal(initial.baseline?.passed,false);
    assert.equal(initial.repositoryReport?.generation,'none');assert.equal(initial.repositoryReport?.tokens,0);
    assert.equal(initial.isPublic,false);assert.equal(initial.monitored,true);
    assert.ok(initial.candidates.every(c=>!c.patchHash));
    assert.match(await readFile(join(f.repo,'src/price.mjs'),'utf8'),/qty \+ 1/);
    await writeFile(join(f.repo,'src/price.mjs'),'export const total = (price,qty)=>price*qty;');
    await writeFile(join(f.repo,'src/receipt.mjs'),'export const label = amount=>"USD "+amount;');
    await git(f.repo,['-c','user.name=QA','-c','user.email=qa@example.invalid','commit','-am','Repair checkout']);
    await checkMonitors(observer);
    assert.equal(f.store.all().length,1,'Working changes and unregistered HEAD must be ignored');
    f.profile.repository.revision=(await git(f.repo,['rev-parse','HEAD'])).trim();
    await writeFile(f.file,JSON.stringify(f.profile));
    await checkMonitors(observer);
    const [later]=f.store.all();assert.equal(f.store.all().length,2);
    assert.equal(later.repository?.revision,f.profile.repository.revision);assert.equal(later.baseline?.passed,true);
    await checkMonitors(f.store);assert.equal(f.store.all().length,2);
    f.store.stopMonitor(id);
    await writeFile(f.file,JSON.stringify(f.registration.profile));
    await checkMonitors(observer);assert.equal(f.store.all().length,2);
  }finally{observer.close();await f.cleanup();}
});

test('a restart retries an unfinished monitor once while respecting a withdrawn opt-in',async()=>{
  const f=await fixture();try{
    const {configureMonitor,checkMonitors}=await import('../src/repository/monitor');
    const {scenarioRunner}=await import('../src/repository/qa');
    const {digest}=await import('../src/core/policy');
    const {id,configurationHash}=f.registration.summary;
    const plan={mode:'replay' as const,cases:[],tokens:0,runnerHash:digest(await scenarioRunner())};
    for(const stop of [false,true]){
      await configureMonitor(f.store,id,configurationHash);
      const job=f.store.admitMonitor(f.registration,f.store.monitors()[0].scope,plan);
      assert.ok(job);
      if(stop)f.store.stopMonitor(id);
      f.store.releaseExecution(job.claim);
      assert.equal(f.store.recoverInterrupted()[0]?.reason,'interrupted');
      const count=f.store.all().length;
      await checkMonitors(f.store);
      await checkMonitors(f.store);
      assert.equal(f.store.all().length,count+(stop?0:1));
      if(!stop){
        assert.equal(f.store.all()[0].status,'checked');
        assert.equal(f.store.all()[0].repositoryReport?.generation,'none');
        f.store.stopMonitor(id);
      }
    }
  }finally{await f.cleanup();}
});

test('a changed suite suspends monitoring and cannot silently inherit approval',async()=>{
  const f=await fixture();try{
    const {checkMonitors,configureMonitor,monitorList}=await import('../src/repository/monitor');
    const {id,configurationHash}=f.registration.summary;
    await configureMonitor(f.store,id,configurationHash);
    await writeFile(join(f.suite,'accept.mjs'),'throw new Error("Not approved");');
    await checkMonitors(f.store);
    assert.equal(f.store.all().length,0);
    assert.equal((await monitorList(f.store))[0].state,'paused');
    assert.equal(f.store.hasActiveRun(),false);
  }finally{await f.cleanup();}
});
