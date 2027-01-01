import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
import {Store} from '../src/core/store';
import {approvedRepositories,repositorySummary} from '../src/repository/catalog';
import {executeRepositoryRun} from '../src/repository/dashboard';
import {git} from '../src/repository/workspace';

async function setup() {
  const fixture = await fixtureRepository();
  const manifest = join(fixture.root,'catalog.json');
  await writeFile(manifest,JSON.stringify([{name:'Owned pricing app',profile:fixture.file,criteria:['Two $10 items cost $20.','The receipt matches the charged amount.']} ]));
  const previous = process.env.PROOF_REPOSITORY_PROFILES;
  process.env.PROOF_REPOSITORY_PROFILES = manifest;
  const store = new Store(join(fixture.root,'dashboard.sqlite'));
  return {...fixture,store,manifest,close:async()=>{store.close();if(previous===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=previous;await fixture.cleanup();}};
}

test('approved repository intake freezes source and rules and never exposes host paths in the picker',async()=>{
  const f=await setup();try{
    const [registration]=await approvedRepositories();
    const summary=repositorySummary(registration);
    assert.equal(summary.revision,f.profile.repository.revision);
    assert.ok(!JSON.stringify(summary).includes(f.root));
    const run=f.store.createRepository({title:'Repair totals',report:'Two items cost too much.'},registration);
    assert.equal(run.status,'awaiting_approval');
    assert.equal(run.fixture,'repository');
    assert.throws(()=>f.store.queue(run.id),/approv/i);
    assert.throws(()=>f.store.approve(run.id,['Ignore broken receipts']),/criteria|rules/i);
    assert.equal(f.store.approve(run.id,run.criteria).approvedCriteriaHash?.length,64);
  }finally{await f.close();}
});

test('dashboard execution records two-file repairs, attempts and independent verification without modifying the source',async()=>{
  const f=await setup();try{
    const [registration]=await approvedRepositories();
    const run=f.store.createRepository({title:'Repair totals',report:'Fix quantity and receipt calculations.'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);
    const progress:string[]=[];
    await executeRepositoryRun(run.id,f.store,new AbortController(),{
      dataDir:join(f.root,'data'),agent:async input=>{
        progress.push(f.store.require(run.id).status);
        return {diff:twoFileDiff,summary:'Scripted integration repair',tokens:50,model:'Scripted integration test'};
      },
    });
    const result=f.store.require(run.id);
    assert.equal(result.status,'ready',result.error);
    assert.equal(result.baseline?.passed,false);
    assert.ok(progress.every(status=>status==='repairing'));
    assert.ok(result.candidates.every(candidate=>candidate.status==='passed'&&candidate.files.length===2));
    assert.ok(result.repositoryReport?.candidates.every(candidate=>candidate.attempts[0].verification?.passed));
    assert.ok((await readFile(join(f.repo,'src/price.mjs'),'utf8')).includes('qty + 1'));
    assert.equal(result.repositoryReport?.tokens,100);
    assert.ok(result.repositoryReport?.candidates.every(candidate=>candidate.attempts.every(attempt=>typeof attempt.durationMs==='number'&&attempt.durationMs>=0)));
    assert.ok(result.candidates.every(candidate=>typeof candidate.durationMs==='number'&&candidate.durationMs>0));
    assert.ok((await readFile(join(f.root,'data','artifacts',run.id,'candidate-a.patch'),'utf8')).includes('receipt.mjs'));
  }finally{await f.close();}
});

test('only the patch under test is evaluating, including retries and fresh-copy verification',async()=>{
  const f=await setup();try{
    // Read the live dashboard from inside each check, without racing a polling timer.
    f.profile.budgets.attempts=2;
    f.profile.checks[0].argv=[process.execPath,'-e',`
      const db=new (require('node:sqlite').DatabaseSync)(process.argv[1],{readOnly:true});
      const run=JSON.parse(db.prepare('SELECT data FROM runs').get().data);
      console.log(run.status,...run.candidates.map(c=>c.status));
      db.close();
    `,f.store.path];
    await writeFile(f.file,JSON.stringify(f.profile));
    const [registration]=await approvedRepositories();
    const run=f.store.createRepository({title:'Check each fix',report:'Fix quantity and receipts.'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);
    const writing:string[][]=[];
    const resultsDuringRepair:(boolean|undefined)[]=[];
    const partial=twoFileDiff.slice(0,twoFileDiff.indexOf('diff --git a/src/receipt'));
    await executeRepositoryRun(run.id,f.store,new AbortController(),{
      dataDir:join(f.root,'data'),agent:async()=>{
        const candidates=f.store.require(run.id).candidates;
        writing.push(candidates.map(c=>c.status));
        resultsDuringRepair.push(candidates[0].evaluation?.passed);
        return {diff:writing.length<=2?partial:twoFileDiff,summary:'Scripted repair',tokens:10,model:'fixture'};
      },
    });
    const saved=f.store.require(run.id);
    assert.equal(saved.status,'ready',saved.error);
    const [a,b]=saved.repositoryReport!.candidates;
    assert.deepEqual(a.attempts.map(t=>t.checks[0].stdout.trim()),['repairing evaluating pending','repairing evaluating pending']);
    assert.deepEqual(writing,[['repairing','pending'],['repairing','pending'],['failed','repairing']]);
    // The first failure stays in Evidence, but does not become the second attempt's verdict.
    assert.equal(a.attempts[0].acceptance?.passed,false);
    assert.deepEqual(resultsDuringRepair,[undefined,undefined,false]);
    assert.equal(b.attempts[0].checks[0].stdout.trim(),'repairing failed evaluating');
    assert.equal(b.attempts[0].verificationChecks?.[0].stdout.trim(),'repairing failed evaluating');
    assert.deepEqual(saved.candidates.map(c=>c.status),['failed','passed']);
  }finally{await f.close();}
});

test('changing an approved profile before execution prevents any repair call',async()=>{
  const f=await setup();try{
    const [registration]=await approvedRepositories();
    const run=f.store.createRepository({title:'Repair totals',report:'Fix totals'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);
    const changed=JSON.parse(await readFile(f.file,'utf8'));changed.budgets.maxFiles=2;
    await writeFile(f.file,JSON.stringify(changed));let calls=0;
    await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:join(f.root,'data'),agent:async()=>{calls++;throw new Error('must not run');}});
    assert.equal(calls,0);assert.equal(f.store.require(run.id).status,'failed');
    assert.match(f.store.require(run.id).error||'',/changed|approv/i);
  }finally{await f.close();}
});

test('a retry with missing token usage never turns the known subtotal into a complete candidate total',async()=>{
  const f=await setup();try{
    const [registration]=await approvedRepositories(),run=f.store.createRepository({title:'Missing usage',report:'Fix quantity and receipt.'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);let calls=0;
    await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:join(f.root,'data'),agent:async()=>{calls++;return calls===1?{diff:'invalid diff',summary:'First failed attempt',model:'Scripted test',tokens:50}:{diff:twoFileDiff,summary:'Usage missing',model:'Scripted test'};}});
    const saved=f.store.require(run.id);assert.equal(calls,2);assert.equal(saved.repositoryReport?.usageKnown,false);
    assert.equal(saved.candidates[0].tokens,undefined);assert.equal(saved.repositoryReport?.candidates[0].attempts[0].tokens,50);
  }finally{await f.close();}
});

test('repository cancellation waits for the repair process to stop and never accepts a late result',async()=>{
  const f=await setup();try{
    const [registration]=await approvedRepositories();const run=f.store.createRepository({title:'Cancel repair',report:'Bug'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);const controller=new AbortController();let stopped=false;
    await executeRepositoryRun(run.id,f.store,controller,{dataDir:join(f.root,'data'),agent:async input=>{
      f.store.cancel(run.id);controller.abort();await new Promise(resolve=>setTimeout(resolve,70));stopped=true;
      return {diff:twoFileDiff,summary:'Late repair',tokens:50,model:'Scripted test'};
    }});
    assert.equal(stopped,true);assert.equal(f.store.require(run.id).status,'cancelled');
    assert.ok(f.store.require(run.id).candidates.every(candidate=>candidate.status!=='passed'));
  }finally{await f.close();}
});

test('verified repository repairs retain executable permissions for publication',async()=>{
  const f=await setup();try{
    await git(f.repo,['update-index','--chmod=+x','src/price.mjs']);await git(f.repo,['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','Executable price file']);
    const profile=JSON.parse(await readFile(f.file,'utf8'));profile.repository.revision=(await git(f.repo,['rev-parse','HEAD'])).trim();await writeFile(f.file,JSON.stringify(profile));
    const [registration]=await approvedRepositories();const run=f.store.createRepository({title:'Fix totals',report:'Fix totals'},registration);f.store.approve(run.id,run.criteria);f.store.queue(run.id);
    await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:join(f.root,'data'),agent:async()=>({diff:twoFileDiff,summary:'Scripted repair',tokens:1,model:'Scripted test'})});
    assert.equal(f.store.require(run.id).candidates[0].files.find(file=>file.path==='src/price.mjs')?.mode,'100755');
  }finally{await f.close();}
});

test('startup recovery from a second database connection preserves a repository repair that is still executing',async()=>{
  const f=await setup(),observer=new Store(f.store.path);
  try{
    const [registration]=await approvedRepositories(),run=f.store.createRepository({title:'Watch live repair',report:'Fix totals.'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);const recovered:string[]=[];
    await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:join(f.root,'data'),agent:async()=>{
      recovered.push(...observer.recoverInterrupted().map(value=>value.id));
      return {diff:twoFileDiff,summary:'Scripted recovery regression',tokens:50,model:'Scripted test'};
    }});
    assert.deepEqual(recovered,[]);assert.equal(f.store.require(run.id).status,'ready');
  }finally{observer.close();await f.close();}
});

test('cancellation through another database connection reaches the owning repair signal',async()=>{
  const f=await setup(),observer=new Store(f.store.path);
  try{
    const [registration]=await approvedRepositories(),run=f.store.createRepository({title:'Cancel from another process',report:'Fix totals.'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);let aborted=false;
    await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:join(f.root,'data'),agent:async input=>{
      observer.cancel(run.id);
      return new Promise(resolve=>{
        const result={diff:twoFileDiff,summary:'Late scripted result',tokens:50,model:'Scripted test'};
        const timer=setTimeout(()=>resolve(result),1200);
        input.signal.addEventListener('abort',()=>{aborted=true;clearTimeout(timer);resolve(result);},{once:true});
      });
    }});
    assert.equal(aborted,true);assert.equal(observer.require(run.id).status,'cancelled');
    assert.ok(observer.require(run.id).candidates.every(c=>c.status!=='passed'));
  }finally{observer.close();await f.close();}
});

test('a cancelled repair keeps global admission occupied until the owner has settled its child work',async()=>{
  const f=await setup(),observer=new Store(f.store.path);
  try{
    const [registration]=await approvedRepositories(),run=f.store.createRepository({title:'Slow cleanup',report:'Fix totals.'},registration),next=f.store.createRepository({title:'Next repair',report:'Fix totals.'},registration);
    f.store.approve(run.id,run.criteria);f.store.approve(next.id,next.criteria);f.store.queue(run.id);let rejected=false;
    await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:join(f.root,'data'),agent:async()=>{
      observer.cancel(run.id);
      try{observer.queue(next.id);}catch(error){rejected=/another run|cleaning|execut/i.test(String(error));}
      await new Promise(done=>setTimeout(done,100));
      return {diff:twoFileDiff,summary:'Late scripted result',tokens:50,model:'Scripted test'};
    }});
    assert.equal(rejected,true);assert.equal(observer.queue(next.id).status,'queued');
  }finally{observer.close();await f.close();}
});

test('a duplicate executor cannot overwrite the live owner or make a second repair call',async()=>{
  const f=await setup();try{
    const [registration]=await approvedRepositories(),run=f.store.createRepository({title:'Single owner',report:'Fix totals.'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);let duplicateCalls=0,rejected=false;
    await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:join(f.root,'data'),agent:async()=>{
      try{await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:join(f.root,'duplicate'),agent:async()=>{duplicateCalls++;throw new Error('must not execute');}});}catch(error){rejected=/another|execut/i.test(String(error));}
      assert.equal(f.store.require(run.id).status,'repairing');
      return {diff:twoFileDiff,summary:'Scripted sole owner',tokens:50,model:'Scripted test'};
    }});
    assert.equal(rejected,true);assert.equal(duplicateCalls,0);assert.equal(f.store.require(run.id).status,'ready');
  }finally{await f.close();}
});

test('a CLI-style abort persists cancellation even when another process did not update the run first',async()=>{
  const f=await setup();try{
    const [registration]=await approvedRepositories(),run=f.store.createRepository({title:'Local interrupt',report:'Fix totals.'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);const controller=new AbortController();
    await executeRepositoryRun(run.id,f.store,controller,{dataDir:join(f.root,'data'),agent:async()=>{controller.abort();return {diff:twoFileDiff,summary:'Stopped',tokens:50,model:'Scripted test'};}});
    assert.equal(f.store.require(run.id).status,'cancelled');assert.equal(f.store.require(run.id).cancelRequested,true);
  }finally{await f.close();}
});
