import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdir,mkdtemp,realpath,writeFile,readdir,rm,symlink} from 'node:fs/promises';
import {checkConvex} from '../src/repository/app-convex';
import type {AppCheckInput} from '../src/repository/app-check-types';

const start='Deploying test source to the disposable loopback backend...';
const success='PASS: two real backend requests produced one reservation and one gap-unavailable rejection.';
const win='Exactly one competing customer must reserve the gap.';
const output=(stdout:string,stderr='',code=0)=>async()=>({stdout,stderr,code});
async function fixture(t:TestContext){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'fixduel-convex-adapter-')));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const home=join(dir,'scratch'),root=join(dir,'snapshot'),pkg=join(root,'packages/convex'),backend=join(dir,'backend');
  const scripts=join(pkg,'tests/backend');
  await mkdir(home);await mkdir(join(scripts,'fixtures'),{recursive:true});
  await writeFile(backend,'test backend',{mode:0o700});
  for(const name of ['runGapFill30Concurrency.mjs','localBackend.mjs','fixtures/gapFill30.ts']){
    await writeFile(join(scripts,name),'// test fixture');
  }
  const controller=new AbortController();
  const input:AppCheckInput={root,home,backend,signal:controller.signal};
  return {input,pkg,scripts,controller};
}

test('the Convex adapter requests the fixed two-customer loopback race, isolates scratch and accepts only recorded success',async t=>{
  const {input,pkg}=await fixture(t);
  const calls:unknown[][]=[];
  const result=await checkConvex(input,async (...args)=>{
    calls.push(args);
    await writeFile(join(args[0].home,'temporary-state'),'synthetic');
    return {code:0,stdout:start+'\n'+success+'\n',stderr:'A dependency warning'};
  });
  assert.equal(result.status,'passed');
  assert.match(result.detail,/one reservation/i);
  assert.equal(calls.length,1);
  const [staged,node,argv,cwd,timeout,env,loopback]=calls[0];
  assert.equal(node,process.execPath);
  assert.deepEqual(argv,['--preserve-symlinks','tests/backend/runGapFill30Concurrency.mjs']);
  assert.equal(cwd,pkg);
  assert.ok(typeof timeout==='number'&&timeout>0&&timeout<=180_000);
  assert.ok((staged as AppCheckInput).home.startsWith(input.home+'/'));
  assert.deepEqual(env,{CONVEX_TEST_BACKEND_BINARY:input.backend});
  assert.equal(loopback,true);
  assert.deepEqual(await readdir(input.home),[]);
});

test('a double reservation is a business failure, while transport, setup and incomplete output do not blame the application',async t=>{
  const {input}=await fixture(t);
  const failure=await checkConvex(input,output(start+'\n',win+'\n\n2 !== 1\n',1));
  assert.equal(failure.status,'failed');assert.match(failure.detail,/both|two/i);
  for(const invoke of [
    output(''),output(start),output(success),output(success+'\n'+start),output(start+'\n'+success,'cleanup failure',1),
    output(start+'\n'+success+'\n'+success),output(start+'\n'+success+' is a sample'),
    output(start,win+'\n\n0 !== 1\n',1),output('',win+'\n\n2 !== 1\n',1),
    output(start,'Local test deployment failed: '+win+'\n\n2 !== 1\n',1),
    output(start,'private-provider-log '+input.root,1),async()=>{throw Error('private-provider-log '+input.root);},
  ]){
    const result=await checkConvex(input,invoke);
    assert.equal(result.status,'inconclusive');
    assert.ok(!JSON.stringify(result).includes('private-provider-log'));
    assert.ok(!JSON.stringify(result).includes(input.root));
  }
  assert.deepEqual(await readdir(input.home),[]);
});

test('a missing, symlinked or nonlocal harness is never launched',async t=>{
  const {input,scripts}=await fixture(t);
  let calls=0;
  const invoke=async()=>{calls++;return {code:0,stdout:start+'\n'+success,stderr:''};};
  assert.equal((await checkConvex({...input,backend:'relative'},invoke)).status,'inconclusive');
  const file=join(scripts,'localBackend.mjs');
  await rm(file);
  assert.equal((await checkConvex(input,invoke)).status,'inconclusive');
  await symlink(input.backend,file);
  assert.equal((await checkConvex(input,invoke)).status,'inconclusive');
  assert.equal(calls,0);
});

test('cancellation propagates and removes interrupted backend state, even when the process reports success',async t=>{
  const {input,controller}=await fixture(t);
  await assert.rejects(checkConvex(input,async staged=>{
    await writeFile(join(staged.home,'temporary-state'),'synthetic');
    controller.abort();
    return {code:0,stdout:start+'\n'+success,stderr:''};
  }),{name:'AbortError'});
  assert.deepEqual(await readdir(input.home),[]);
  let called=false;
  await assert.rejects(checkConvex(input,async()=>{called=true;throw Error('unexpected');}),{name:'AbortError'});
  assert.equal(called,false);
});

test('a stored-count or duration mismatch is a real post-race failure, but preflight and contradictory diagnostics cannot pass',async t=>{
  const {input}=await fixture(t);
  for(const assertion of ['2 !== 1','0 !== 1','60 !== 30']){
    const outcome=await checkConvex(input,output(start,'Expected values to be strictly equal:\n\n'+assertion+'\n',1));
    assert.equal(outcome.status,'failed');
  }
  const preflight=await checkConvex(input,output(start,'Expected values to be strictly equal:\n\nfalse !== true\n',1));
  assert.equal(preflight.status,'inconclusive');
  const contradictory=await checkConvex(input,output(start+'\n'+success,win+'\n\n2 !== 1\n'));
  assert.equal(contradictory.status,'inconclusive');
});
