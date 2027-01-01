import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {Store} from '../src/core/store';
import {DatabaseSync} from 'node:sqlite';

const input={title:'Lease regression',report:'Preserve single execution ownership.',fixture:'booking' as const};
test('an actual live child owner survives recovery and its death is recovered without restarting the observer',{timeout:10000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-owner-process-')),store=new Store(join(root,'state.sqlite'));
  let child:ReturnType<typeof spawn>|undefined;
  try{
    const run=store.create(input);store.approve(run.id,run.criteria);store.queue(run.id);
    const code="import {Store} from './src/core/store.ts';const s=new Store(process.argv[1]);const claim=s.claimExecution(process.argv[2]);console.log('owned');setInterval(()=>s.heartbeatExecution(claim),200);";
    child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',code,store.path,run.id],{cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test'}});
    const done=new Promise<void>(resolve=>child!.once('close',()=>resolve()));
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Child did not claim execution.')),5000);
      child!.stdout!.on('data',bytes=>{if(String(bytes).includes('owned')){clearTimeout(timer);resolve();}});
      child!.once('error',error=>{clearTimeout(timer);reject(error);});
      child!.once('exit',()=>{clearTimeout(timer);reject(new Error('Child exited before readiness.'));});
    });
    assert.deepEqual(store.recoverInterrupted(),[]);assert.equal(store.require(run.id).status,'queued');
    child!.kill('SIGKILL');await done;
    const next=store.create(input);store.approve(next.id,next.criteria);
    const queued=store.queueExecution(next.id);
    assert.equal(queued.run.status,'queued');assert.equal(store.require(run.id).reason,'interrupted');
    store.releaseExecution(queued.claim);
  }finally{child?.kill('SIGKILL');store.close();await rm(root,{recursive:true,force:true});}
});

test('a reserved start survives recovery before its first awaited operation and rejects forged release tokens',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-owner-reserve-')),store=new Store(join(root,'state.sqlite'));
  try{
    const run=store.create(input),next=store.create(input);store.approve(run.id,run.criteria);store.approve(next.id,next.criteria);
    const queued=store.queueExecution(run.id);assert.deepEqual(store.recoverInterrupted(),[]);
    store.cancel(run.id);store.releaseExecution({...queued.claim,token:'wrong-token'});
    assert.throws(()=>store.queue(next.id),/another run/i);
    store.releaseExecution(queued.claim);assert.equal(store.queue(next.id).status,'queued');
  }finally{store.close();await rm(root,{recursive:true,force:true});}
});

test('an expired execution cannot be revived by acquiring its old run ID again',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-owner-expired-')),store=new Store(join(root,'state.sqlite'));
  try{
    const run=store.create(input);store.approve(run.id,run.criteria);store.queueExecution(run.id);
    const database=new DatabaseSync(store.path);database.prepare("UPDATE execution_claims SET expires_at=0,host='previous-machine' WHERE run_id=?").run(run.id);database.close();
    assert.throws(()=>store.claimExecution(run.id),/expired|interrupted|new run/i);
    assert.equal(store.require(run.id).status,'failed');assert.equal(store.require(run.id).reason,'interrupted');
    const next=store.create(input);store.approve(next.id,next.criteria);assert.equal(store.queue(next.id).status,'queued');
  }finally{store.close();await rm(root,{recursive:true,force:true});}
});

test('a delayed heartbeat from a still-live local owner cannot admit overlapping work',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-owner-delayed-')),store=new Store(join(root,'state.sqlite'));
  try{
    const run=store.create(input),next=store.create(input);store.approve(run.id,run.criteria);store.approve(next.id,next.criteria);
    const queued=store.queueExecution(run.id);
    const database=new DatabaseSync(store.path);database.prepare('UPDATE execution_claims SET expires_at=0 WHERE run_id=?').run(run.id);database.close();
    assert.deepEqual(store.recoverInterrupted(),[]);
    assert.throws(()=>store.queue(next.id),/another run/i);
    assert.equal(store.heartbeatExecution(queued.claim),true);
    store.cancel(run.id);store.releaseExecution(queued.claim);assert.equal(store.queue(next.id).status,'queued');
  }finally{store.close();await rm(root,{recursive:true,force:true});}
});

for(const [name,pid] of [['this restarted server',process.pid],['an unrelated live process',process.ppid]] as const)
test(`a crashed owner's claim is recovered when its process ID now belongs to ${name}`,async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-owner-reused-')),store=new Store(join(root,'state.sqlite'));
  try{
    const run=store.create(input),next=store.create(input);store.approve(run.id,run.criteria);store.approve(next.id,next.criteria);
    store.queueExecution(run.id);
    const database=new DatabaseSync(store.path);
    database.prepare("UPDATE execution_claims SET pid=?,identity='started-before-the-crash' WHERE run_id=?").run(pid,run.id);database.close();
    assert.deepEqual(store.recoverInterrupted().map(r=>r.id),[run.id]);
    assert.equal(store.require(run.id).reason,'interrupted');
    assert.equal(store.queueExecution(next.id).run.status,'queued');
  }finally{store.close();await rm(root,{recursive:true,force:true});}
});

test('a claims table from an earlier version is upgraded and its expired claim is recovered',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-owner-legacy-')),path=join(root,'state.sqlite');
  const {hostname}=await import('node:os');
  const first=new Store(path),run=first.create(input);first.approve(run.id,run.criteria);first.queue(run.id);first.close();
  const database=new DatabaseSync(path);
  database.exec('DROP TABLE execution_claims; CREATE TABLE execution_claims(run_id TEXT PRIMARY KEY,token TEXT NOT NULL,pid INTEGER NOT NULL,host TEXT NOT NULL,expires_at INTEGER NOT NULL)');
  database.prepare('INSERT INTO execution_claims VALUES(?,?,?,?,?)').run(run.id,'old',process.pid,hostname(),1);database.close();
  const store=new Store(path);
  try{
    assert.deepEqual(store.recoverInterrupted().map(r=>r.id),[run.id]);
    const next=store.create(input);store.approve(next.id,next.criteria);assert.equal(store.queueExecution(next.id).run.status,'queued');
  }finally{store.close();await rm(root,{recursive:true,force:true});}
});
