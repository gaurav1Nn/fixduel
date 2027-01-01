import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,symlink,link,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runPrSandbox,prSandboxStatus,cleanupPrSandbox,validatePrSandboxCleanup,PrSandboxCleanupError,type SandboxRuntime,type SandboxInput} from '../src/repository/pr-sandbox';

const image='registry.example.invalid/fixduel-worker@sha256:'+'a'.repeat(64);
const daemon={OSType:'linux',MemoryLimit:true,SwapLimit:true,CpuCfsQuota:true,PidsLimit:true,SecurityOptions:['name=seccomp,profile=builtin']};
type Call={argv:string[];options:Parameters<SandboxRuntime['run']>[1]};

async function setup(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'fixduel-sandbox-test-'));
  const workspace=join(root,'workspace'),checks=join(root,'checks'),dataset=join(root,'dataset');
  for(const dir of [workspace,checks,dataset])await mkdir(dir);
  await writeFile(join(workspace,'app.mjs'),'export const value=1;\n');
  await writeFile(join(checks,'accept.mjs'),'console.log("trusted test");\n');
  await writeFile(join(dataset,'input.json'),'{"customers":2}\n');
  const names=['PROOF_PR_WORKER_IMAGE','PROOF_DOCKER_BIN','PROOF_DOCKER_HOST','PROOF_PR_SCRATCH_ROOT','OPENAI_API_KEY','DOCKER_HOST','DOCKER_CONFIG'] as const;
  const old=names.map(name=>process.env[name]);
  process.env.PROOF_PR_WORKER_IMAGE=image;
  delete process.env.PROOF_DOCKER_HOST;
  delete process.env.PROOF_PR_SCRATCH_ROOT;
  process.env.OPENAI_API_KEY='must-not-reach-a-worker';
  process.env.DOCKER_HOST='tcp://must-not-be-inherited.invalid';
  t.after(async()=>{
    names.forEach((name,i)=>{if(old[i]===undefined)delete process.env[name];else process.env[name]=old[i];});
    await rm(root,{recursive:true,force:true});
  });
  const calls:Call[]=[];
  const runtime:SandboxRuntime={async run(argv,options){
    calls.push({argv:[...argv],options});
    if(argv[0]==='info')return {code:0,stderr:'',stdout:JSON.stringify(daemon)};
    if(argv[0]==='image')return {code:0,stderr:'',stdout:JSON.stringify({Os:'linux',Config:{Volumes:null}})};
    if(argv[0]==='run')return {code:0,stderr:'',stdout:'test passed\n'};
    if(argv[0]==='rm')return {code:0,stderr:'',stdout:''};
    throw new Error('Unexpected Docker protocol command.');
  }};
  const input:SandboxInput={workspace,checksDirectory:checks,datasetDirectory:dataset,seed:17,command:{argv:['node','/checks/accept.mjs','$(touch /source/pwned)','semi;colon'],timeoutMs:5000},signal:new AbortController().signal};
  return {root,workspace,checks,dataset,calls,runtime,input};
}

test('unconfigured or unpinned images leave isolated execution unavailable',async t=>{
  const f=await setup(t);
  for(const configured of [undefined,'node:latest','node@sha256:abc',image+';echo stolen']){
    if(configured===undefined)delete process.env.PROOF_PR_WORKER_IMAGE;else process.env.PROOF_PR_WORKER_IMAGE=configured;
    assert.equal((await prSandboxStatus(f.runtime)).available,false);
    await assert.rejects(runPrSandbox(f.input,f.runtime),/image|configured/i);
  }
  assert.equal(f.calls.length,0,'Missing configuration never executes target code or Docker.');
});

test('only a Linux daemon with the required limits and a locally cached bounded image is available',async t=>{
  const f=await setup(t);
  assert.deepEqual(await prSandboxStatus(f.runtime),{available:true});
  for(const bad of [{...daemon,OSType:'windows'},{...daemon,MemoryLimit:false},{...daemon,SwapLimit:false},{...daemon,CpuCfsQuota:false},{...daemon,PidsLimit:false},{...daemon,SecurityOptions:[]}]){
    const runtime:SandboxRuntime={run:async(argv,options)=>argv[0]==='info'?{code:0,stderr:'',stdout:JSON.stringify(bad)}:f.runtime.run(argv,options)};
    assert.equal((await prSandboxStatus(runtime)).available,false);
  }
  const missing:SandboxRuntime={run:async()=>{throw new Error('ENOENT docker');}};
  assert.equal((await prSandboxStatus(missing)).available,false);
  const volume:SandboxRuntime={run:async(argv,options)=>argv[0]==='image'?{code:0,stderr:'',stdout:JSON.stringify({Os:'linux',Config:{Volumes:{'/unbounded':{}}}})}:f.runtime.run(argv,options)};
  assert.equal((await prSandboxStatus(volume)).available,false);
});

test('an explicitly configured Unix Docker socket reaches only the trusted CLI environment',async t=>{
  const f=await setup(t),host='unix:///private/tmp/fixduel-docker.sock';
  process.env.PROOF_DOCKER_HOST=host;
  await runPrSandbox(f.input,f.runtime);
  assert.ok(f.calls.every(call=>call.options.env?.DOCKER_HOST===host));
  assert.ok(f.calls.filter(call=>call.argv[0]==='run').every(call=>!call.argv.join(' ').includes(host)));
  for(const invalid of ['tcp://example.org:2375','unix://relative.sock','unix:///tmp/../socket','unix:///tmp/socket\nPASSWORD=secret']){
    process.env.PROOF_DOCKER_HOST=invalid;
    assert.equal((await prSandboxStatus(f.runtime)).available,false);
  }
});

test('an exact local image content ID is accepted without a mutable tag',async t=>{
  const f=await setup(t),local='sha256:'+'b'.repeat(64);
  process.env.PROOF_PR_WORKER_IMAGE=local;
  assert.deepEqual(await prSandboxStatus(f.runtime),{available:true});
  await runPrSandbox(f.input,f.runtime);
  assert.ok(f.calls.find(call=>call.argv[0]==='run')?.argv.includes(local));
  process.env.PROOF_PR_WORKER_IMAGE='sha256:'+'b'.repeat(63);
  assert.equal((await prSandboxStatus(f.runtime)).available,false);
});

test('an explicit scratch root hosts staging and permits cleanup only within that root',async t=>{
  const f=await setup(t),configured=join(f.root,'configured-scratch');await mkdir(configured);
  process.env.PROOF_PR_SCRATCH_ROOT=configured;
  assert.deepEqual(await prSandboxStatus(f.runtime),{available:true});
  await runPrSandbox(f.input,f.runtime);
  const canonical=await realpath(configured);
  const run=f.calls.find(call=>call.argv[0]==='run')!;
  const mount=run.argv.find(value=>value.includes('dst=/source'))!;
  assert.ok(mount.includes('src='+canonical+'/fixduel-pr-worker-'));
  assert.ok(f.calls.every(call=>call.options.env?.HOME?.startsWith(canonical+'/')));
  const owned=await mkdtemp(join(canonical,'fixduel-pr-worker-'));
  const name='fixduel-pr-11111111-2222-3333-4444-555555555555';
  validatePrSandboxCleanup(name,owned);
  await cleanupPrSandbox(name,owned,f.runtime);
  await assert.rejects(stat(owned),{code:'ENOENT'});
  const other=await mkdtemp(join(tmpdir(),'fixduel-pr-worker-'));
  t.after(()=>rm(other,{recursive:true,force:true}));
  assert.throws(()=>validatePrSandboxCleanup(name,other),/staging|cleanup/i);
});

test('invalid or symlinked scratch roots never start a container',async t=>{
  const f=await setup(t),file=join(f.root,'not-a-directory'),alias=join(f.root,'scratch-alias');
  await writeFile(file,'data');await symlink(f.root,alias);
  for(const value of ['relative/path',f.root+'\nunsafe',file,alias,join(f.root,'missing')]){
    process.env.PROOF_PR_SCRATCH_ROOT=value;
    assert.equal((await prSandboxStatus(f.runtime)).available,false);
    await assert.rejects(runPrSandbox(f.input,f.runtime),/scratch|directory/i);
  }
  assert.ok(f.calls.every(call=>call.argv[0]!=='run'));
});

test('the Docker protocol restricts resources, strips credentials and passes target arguments literally',async t=>{
  const f=await setup(t);
  const result=await runPrSandbox(f.input,f.runtime);
  assert.deepEqual(result,{stdout:'test passed\n',stderr:'',code:0,timedOut:false});
  const call=f.calls.find(item=>item.argv[0]==='run')!;
  const args=call.argv;
  for(const [flag,value] of [['--network','none'],['--cap-drop','ALL'],['--security-opt','no-new-privileges'],['--pids-limit','64'],['--cpus','1'],['--memory','512m'],['--memory-swap','512m'],['--user','65534:65534'],['--entrypoint','/bin/sh']])assert.equal(args[args.indexOf(flag)+1],value,flag);
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('--pull=never'));
  assert.ok(args.some(value=>value.includes('/tmp:')&&value.includes('size=128m')));
  assert.ok(args.some(value=>value.includes('fsize=16777216')));
  const mounts=args.filter((_,i)=>args[i-1]==='--mount');
  assert.equal(mounts.length,3);
  assert.ok(mounts.every(value=>value.endsWith(',readonly')));
  assert.ok(mounts.every(value=>!value.includes(f.workspace)&&!value.includes(f.checks)&&!value.includes(f.dataset)),'Only staged copies are mounted.');
  assert.ok(!args.some(value=>value.includes('docker.sock')||value.includes('OPENAI_API_KEY')||value.includes('must-not')));
  assert.deepEqual(args.slice(-4),f.input.command.argv);
  const script=args[args.indexOf('-c')+1];
  assert.match(script,/env -i/);
  assert.match(script,/FIXDUEL_DATA_DIR=\/tmp\/data/);
  assert.ok(!script.includes('touch /source/pwned'));
  assert.ok(script.includes('"$@"'));
  for(const item of f.calls){
    assert.equal(item.options.env?.OPENAI_API_KEY,undefined);
    assert.equal(item.options.env?.DOCKER_HOST,undefined);
    assert.notEqual(item.options.env?.HOME,process.env.HOME);
  }
  const name=args[args.indexOf('--name')+1];
  assert.match(name,/^fixduel-pr-[a-f0-9-]{36}$/);
  assert.deepEqual(f.calls.at(-1)?.argv,['rm','--force',name]);
  assert.equal(await readFile(join(f.workspace,'app.mjs'),'utf8'),'export const value=1;\n');
});

test('mounted snapshots are readable by the worker and disappear after cleanup',async t=>{
  const f=await setup(t);
  const mounted:string[]=[];
  const runtime:SandboxRuntime={run:async(argv,options)=>{
    if(argv[0]==='run')for(let i=0;i<argv.length;i++)if(argv[i]==='--mount'){
      const source=/src=([^,]+)/.exec(argv[i+1])![1];mounted.push(source);
      const file=argv[i+1].includes('dst=/source')?'app.mjs':argv[i+1].includes('dst=/checks')?'accept.mjs':'input.json';
      assert.equal((await stat(source)).mode&0o005,0o005);
      assert.ok(((await stat(join(source,file))).mode&0o004)!==0);
    }
    return f.runtime.run(argv,options);
  }};
  await runPrSandbox(f.input,runtime);
  for(const path of mounted)await assert.rejects(stat(path),{code:'ENOENT'});
});

test('invalid commands and escaped working directories are refused before runtime execution',async t=>{
  const f=await setup(t);
  for(const change of [
    {argv:[]},{argv:['node','bad\0argument']},{argv:Array(65).fill('node')},{argv:['node'],timeoutMs:0},
    {cwd:'../outside'},{cwd:'/etc'},{cwd:'nested/../../outside'},{cwd:'a\\b'},
  ])await assert.rejects(runPrSandbox({...f.input,command:{...f.input.command,...change}},f.runtime),/command|working|directory|budget/i);
  assert.equal(f.calls.length,0);
});

test('a command cannot start from a missing workspace subdirectory',async t=>{
  const f=await setup(t);
  await assert.rejects(runPrSandbox({...f.input,command:{...f.input.command,cwd:'missing'}},f.runtime),/working directory/i);
  assert.ok(f.calls.every(call=>call.argv[0]!=='run'));
});

test('symlinks, hard links and overlapping support roots cannot enter the mounted snapshot',async t=>{
  const f=await setup(t);
  const outside=join(f.root,'outside');await writeFile(outside,'private');
  await symlink(outside,join(f.workspace,'escape'));
  await assert.rejects(runPrSandbox(f.input,f.runtime),/symlink|regular|snapshot/i);
  await rm(join(f.workspace,'escape'));
  await link(outside,join(f.workspace,'hardlink'));
  await assert.rejects(runPrSandbox(f.input,f.runtime),/hard|regular|snapshot/i);
  await rm(join(f.workspace,'hardlink'));
  await assert.rejects(runPrSandbox({...f.input,checksDirectory:f.workspace},f.runtime),/separate|overlap/i);
  await assert.rejects(runPrSandbox({...f.input,datasetDirectory:f.root},f.runtime),/separate|overlap/i);
  assert.ok(f.calls.every(call=>call.argv[0]!=='run'));
});

test('oversized snapshots are refused before target execution',async t=>{
  const f=await setup(t);
  await writeFile(join(f.workspace,'large.bin'),Buffer.alloc(8*1024*1024+1));
  await assert.rejects(runPrSandbox(f.input,f.runtime),/size|budget|large/i);
  assert.ok(f.calls.every(call=>call.argv[0]!=='run'));
});

test('target failure is preserved while Docker startup failures remain inconclusive',async t=>{
  const f=await setup(t);
  const failed:SandboxRuntime={run:async(argv,options)=>argv[0]==='run'?{code:1,stderr:'assertion failed',stdout:''}:f.runtime.run(argv,options)};
  assert.deepEqual(await runPrSandbox(f.input,failed),{code:1,stderr:'assertion failed',stdout:'',timedOut:false});
  const startup:SandboxRuntime={run:async(argv,options)=>argv[0]==='run'?{code:127,stderr:'missing /bin/sh',stdout:''}:f.runtime.run(argv,options)};
  await assert.rejects(runPrSandbox(f.input,startup),/runtime|start|inconclusive/i);
});

test('timeout is reported separately and still removes the container',async t=>{
  const f=await setup(t);
  const runtime:SandboxRuntime={run:async(argv,options)=>{
    if(argv[0]==='run'){f.calls.push({argv,options});throw new Error('Command exceeded its time budget.');}
    return f.runtime.run(argv,options);
  }};
  const result=await runPrSandbox(f.input,runtime);
  assert.equal(result.timedOut,true);
  assert.equal(result.code,124);
  assert.equal(f.calls.at(-1)?.argv[0],'rm');
  assert.equal(f.calls.at(-1)?.options.signal,undefined,'Cleanup has its own budget even after an execution timeout.');
});

test('a disconnected client and cancellation clean up before returning an error',async t=>{
  const f=await setup(t);
  const runtime:SandboxRuntime={run:async(argv,options)=>{
    if(argv[0]==='run'){f.calls.push({argv,options});throw new Error('connection lost');}
    return f.runtime.run(argv,options);
  }};
  await assert.rejects(runPrSandbox(f.input,runtime),/execution|runtime|inconclusive/i);
  assert.equal(f.calls.at(-1)?.argv[0],'rm');
  const controller=new AbortController();
  const cancelled:SandboxRuntime={run:async(argv,options)=>{
    if(argv[0]==='run'){controller.abort();throw new Error('Run cancelled.');}
    return f.runtime.run(argv,options);
  }};
  await assert.rejects(runPrSandbox({...f.input,signal:controller.signal},cancelled),/cancel/i);
  assert.equal(f.calls.at(-1)?.argv[0],'rm');
});

test('cancellation during cleanup cannot return a passing result',async t=>{
  const f=await setup(t),controller=new AbortController();
  const runtime:SandboxRuntime={run:async(argv,options)=>{
    const result=await f.runtime.run(argv,options);
    if(argv[0]==='rm')controller.abort();
    return result;
  }};
  await assert.rejects(runPrSandbox({...f.input,signal:controller.signal},runtime),/cancel/i);
  assert.equal(f.calls.at(-1)?.argv[0],'rm');
});

test('a cleanup failure prevents a passing assessment',async t=>{
  const f=await setup(t);
  const runtime:SandboxRuntime={run:async(argv,options)=>argv[0]==='rm'?{code:1,stderr:'daemon unavailable',stdout:''}:f.runtime.run(argv,options)};
  let cleanup:PrSandboxCleanupError|undefined;
  await assert.rejects(runPrSandbox(f.input,runtime),error=>{
    assert.ok(error instanceof PrSandboxCleanupError);
    assert.match(error.message,/cleanup/i);
    assert.match(error.containerName,/^fixduel-pr-/);
    cleanup=error;
    return true;
  });
  await rm(cleanup!.stagingDirectory,{recursive:true,force:true});
});

test('oversized runtime output is not accepted as evidence',async t=>{
  const f=await setup(t);
  const runtime:SandboxRuntime={run:async(argv,options)=>argv[0]==='run'?{code:0,stderr:'',stdout:'x'.repeat(4_000_001)}:f.runtime.run(argv,options)};
  await assert.rejects(runPrSandbox(f.input,runtime),/output|limit/i);
  assert.equal(f.calls.at(-1)?.argv[0],'rm');
});
