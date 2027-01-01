import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,realpath,writeFile,readFile,rm,stat,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {Store} from '../src/core/store';
import {PrSandboxCleanupError,type SandboxRuntime} from '../src/repository/pr-sandbox';
import {rememberPrSandboxCleanup,recoverPrSandboxes} from '../src/repository/pr-sandbox-recovery';

async function setup(t:TestContext){
  const previousScratchRoot=process.env.PROOF_PR_SCRATCH_ROOT;
  delete process.env.PROOF_PR_SCRATCH_ROOT;
  const root=await mkdtemp(join(tmpdir(),'fixduel-recovery-test-'));
  const staging=await realpath(await mkdtemp(join(tmpdir(),'fixduel-pr-worker-')));
  const name='fixduel-pr-'+randomUUID(),path=join(root,'state.sqlite');
  const calls:string[][]=[];
  const runtime:SandboxRuntime={async run(argv,options){
    calls.push(argv);
    assert.equal(options.signal,undefined);
    assert.equal(options.env?.OPENAI_API_KEY,undefined);
    return {code:0,stdout:'',stderr:''};
  }};
  const store=new Store(path);
  t.after(async()=>{
    if(previousScratchRoot===undefined)delete process.env.PROOF_PR_SCRATCH_ROOT;else process.env.PROOF_PR_SCRATCH_ROOT=previousScratchRoot;
    store.close();await rm(root,{recursive:true,force:true});await rm(staging,{recursive:true,force:true});
  });
  return {root,staging,name,path,calls,runtime,store,error:new PrSandboxCleanupError(name,staging)};
}

test('pending cleanup survives a store restart and is removed only after Docker confirms cleanup',async t=>{
  const f=await setup(t);
  await writeFile(join(f.staging,'scratch.txt'),'owned worker');
  rememberPrSandboxCleanup(f.store,f.error);
  const restarted=new Store(f.path);
  try{
    await recoverPrSandboxes(restarted,f.runtime);
    assert.deepEqual(f.calls,[['rm','--force',f.name]]);
    await assert.rejects(stat(f.staging),{code:'ENOENT'});
    await recoverPrSandboxes(restarted,f.runtime);
    assert.equal(f.calls.length,1,'Recovered resources do not get removed again.');
  }finally{restarted.close();}
});

test('cleanup failure persists and repeatedly blocks admission until recovery succeeds',async t=>{
  const f=await setup(t);rememberPrSandboxCleanup(f.store,f.error);
  const failed:SandboxRuntime={run:async()=>({code:1,stdout:'',stderr:'daemon unavailable'})};
  await assert.rejects(recoverPrSandboxes(f.store,failed),/cleanup.*before|cleanup.*required/i);
  await assert.rejects(recoverPrSandboxes(f.store,failed),/cleanup.*before|cleanup.*required/i);
  assert.ok((await stat(f.staging)).isDirectory());
  await recoverPrSandboxes(f.store,f.runtime);
  await assert.rejects(stat(f.staging),{code:'ENOENT'});
});

test('persisted cleanup uses the explicitly configured scratch root after restart',async t=>{
  const f=await setup(t),scratch=join(f.root,'scratch-root');await mkdir(scratch);
  process.env.PROOF_PR_SCRATCH_ROOT=scratch;
  const staging=await realpath(await mkdtemp(join(scratch,'fixduel-pr-worker-')));
  rememberPrSandboxCleanup(f.store,new PrSandboxCleanupError(f.name,staging));
  const restarted=new Store(f.path);
  try{await recoverPrSandboxes(restarted,f.runtime);}finally{restarted.close();}
  await assert.rejects(stat(staging),{code:'ENOENT'});
  assert.ok((await stat(f.staging)).isDirectory(),'Unrecorded staging outside the configured root stays untouched.');
});

test('an already missing container and staging directory recover idempotently',async t=>{
  const f=await setup(t);rememberPrSandboxCleanup(f.store,f.error);
  await rm(f.staging,{recursive:true,force:true});
  const absent:SandboxRuntime={async run(argv){
    f.calls.push(argv);
    return argv[0]==='rm'?{code:1,stdout:'',stderr:'No such container'}:{code:0,stdout:'',stderr:''};
  }};
  await recoverPrSandboxes(f.store,absent);
  assert.equal(f.calls[1][0],'ps');
  await recoverPrSandboxes(f.store,absent);
  assert.equal(f.calls.length,2);
});

test('unowned names, arbitrary paths and staging symlinks are never recorded or deleted',async t=>{
  const f=await setup(t),outside=join(f.root,'do-not-delete');await writeFile(outside,'preserve me');
  for(const [name,path] of [['somebody-elses-container',f.staging],[f.name,f.root],[f.name,outside]])
    assert.throws(()=>rememberPrSandboxCleanup(f.store,new PrSandboxCleanupError(name,path)),/owned|staging|cleanup/i);
  await rm(f.staging,{recursive:true,force:true});await symlink(f.root,f.staging);
  assert.throws(()=>rememberPrSandboxCleanup(f.store,f.error),/symlink|staging|cleanup/i);
  assert.equal(await readFile(outside,'utf8'),'preserve me');
  await recoverPrSandboxes(f.store,f.runtime);
  assert.equal(f.calls.length,0);
});

test('corrupted cleanup records block admission without touching arbitrary resources',async t=>{
  const f=await setup(t),outside=join(f.root,'do-not-delete');await writeFile(outside,'preserve me');
  rememberPrSandboxCleanup(f.store,f.error);
  const db=new DatabaseSync(f.path);
  try{db.prepare('UPDATE pr_sandbox_cleanup SET staging_directory=? WHERE container_name=?').run(f.root,f.name);}finally{db.close();}
  await assert.rejects(recoverPrSandboxes(f.store,f.runtime),/cleanup.*before|cleanup.*required/i);
  assert.equal(f.calls.length,0);
  assert.equal(await readFile(outside,'utf8'),'preserve me');
});
