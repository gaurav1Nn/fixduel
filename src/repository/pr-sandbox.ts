import {randomUUID} from 'node:crypto';
import {constants,lstatSync,realpathSync} from 'node:fs';
import {lstat,mkdir,mkdtemp,open,readdir,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {command} from '../core/process';
import {safePath} from './profile';
import {isImmutablePrImage} from './pr-worker-image';

export interface SandboxCommand {argv:string[];cwd?:string;timeoutMs:number}
export interface SandboxResult {stdout:string;stderr:string;code:number;timedOut:boolean}
export interface SandboxInput {
  workspace:string;
  checksDirectory?:string;
  datasetDirectory?:string;
  seed?:number;
  command:SandboxCommand;
  signal:AbortSignal;
}
export interface SandboxRuntime {
  run(argv:string[],options:{signal?:AbortSignal;timeout?:number;env?:NodeJS.ProcessEnv}):Promise<{stdout:string;stderr:string;code:number}>;
}
export class PrSandboxCleanupError extends Error {
  constructor(public containerName:string,public stagingDirectory:string){
    super('PR sandbox cleanup failed. Container '+containerName+' requires cleanup before its evidence can be accepted.');
  }
}

function declaredScratchRoot():string{
  const configured=process.env.PROOF_PR_SCRATCH_ROOT;
  const selected=configured??tmpdir();
  if(typeof selected!=='string'||!isAbsolute(selected)||selected.length>4096||/[\x00-\x1f\x7f,]/.test(selected)||configured!==undefined&&resolve(selected)!==selected)
    throw new Error('The PR scratch root must be an absolute directory path without control characters.');
  try{
    const info=lstatSync(selected),canonical=realpathSync(selected);
    if(!info.isDirectory()||info.isSymbolicLink()||/[\x00-\x1f\x7f,]/.test(canonical))throw new Error('Invalid scratch directory.');
    return canonical;
  }catch{throw new Error('The PR scratch root must be an existing regular directory without a symlink.');}
}

/** Only resources named and staged by this runner can enter cleanup recovery. */
export function validatePrSandboxCleanup(name:string,stagingDirectory:string):void{
  if(typeof name!=='string'||!/^fixduel-pr-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(name))
    throw new Error('PR sandbox cleanup requires an owned container name.');
  if(typeof stagingDirectory!=='string'||!isAbsolute(stagingDirectory)||resolve(stagingDirectory)!==stagingDirectory||
    dirname(stagingDirectory)!==declaredScratchRoot()||!/^fixduel-pr-worker-[A-Za-z0-9]{6}$/.test(basename(stagingDirectory)))
    throw new Error('PR sandbox cleanup requires its owned staging directory.');
  let info;
  try{info=lstatSync(stagingDirectory);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
  if(info.isSymbolicLink()||!info.isDirectory()||realpathSync(stagingDirectory)!==stagingDirectory)
    throw new Error('PR sandbox cleanup refuses symlinked or non-directory staging.');
}

const MAX_FILE_BYTES=8*1024*1024;
const MAX_TOTAL_BYTES=64*1024*1024;
const MAX_ENTRIES=5_000;
const OUTPUT_LIMIT=4_000_000;
const daemonTimeout=5_000;

// All variable values are positional arguments. PR-controlled strings never
// become shell source. The image must provide sh, cp, mkdir, chmod and env.
const bootstrap=`set -eu
umask 077
fixduel_cwd="$1"
fixduel_seed="$2"
shift 2
mkdir -p /tmp/work /tmp/data /tmp/home /tmp/cache
cp -R /source/. /tmp/work/
chmod -R u+rwX /tmp/work
if [ -d /dataset ]; then
  cp -R /dataset/. /tmp/data/
  chmod -R u+rwX /tmp/data
fi
cd "/tmp/work/$fixduel_cwd"
exec /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp/home TMPDIR=/tmp TMP=/tmp TEMP=/tmp XDG_CACHE_HOME=/tmp/cache LANG=C.UTF-8 CI=1 NODE_ENV=test GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 FIXDUEL_DATA_DIR=/tmp/data FIXDUEL_SEED="$fixduel_seed" "$@"`;

export function prDockerClientConfiguration(){
  const binary=process.env.PROOF_DOCKER_BIN||'docker';
  if(binary.length>1024||/[\x00-\x1f\x7f]/.test(binary))throw new Error('The configured Docker binary is invalid.');
  const host=process.env.PROOF_DOCKER_HOST;
  if(host!==undefined&&(!/^unix:\/\/\/[A-Za-z0-9_./-]+$/.test(host)||host.slice(7).split('/').some(part=>part==='..'||part==='.')))
    throw new Error('The configured Docker host must be an absolute Unix socket URI.');
  return {binary,host};
}
function configuration(){
  const image=process.env.PROOF_PR_WORKER_IMAGE;
  if(!isImmutablePrImage(image))
    throw new Error('Configure PROOF_PR_WORKER_IMAGE with an immutable image digest before isolated PR execution.');
  return {image,...prDockerClientConfiguration()};
}
const defaultRuntime:SandboxRuntime={run:(argv,options)=>command(prDockerClientConfiguration().binary,argv,options)};

async function driverEnvironment(root:string):Promise<NodeJS.ProcessEnv>{
  const home=join(root,'driver-home'),config=join(root,'docker-config');
  await mkdir(home,{mode:0o700});await mkdir(config,{mode:0o700});
  return {
    PATH:[dirname(process.execPath),'/usr/local/bin','/opt/homebrew/bin','/usr/bin','/bin'].join(':'),
    HOME:home,DOCKER_CONFIG:config,TMPDIR:root,LANG:'C.UTF-8',LC_ALL:'C',NODE_ENV:'test',
    ...(prDockerClientConfiguration().host?{DOCKER_HOST:prDockerClientConfiguration().host}:{}),
  };
}

/** Cleanup does not require the worker image to remain configured or cached. */
export async function cleanupPrSandbox(name:string,stagingDirectory:string,runtime:SandboxRuntime=defaultRuntime):Promise<void>{
  validatePrSandboxCleanup(name,stagingDirectory);
  const driver=await realpath(await mkdtemp(join(declaredScratchRoot(),'fixduel-pr-cleanup-')));
  try{
    const env=await driverEnvironment(driver);
    const removed=await runtime.run(['rm','--force',name],{timeout:daemonTimeout,env});
    boundedOutput(removed);
    if(removed.code!==0){
      const remaining=await runtime.run(['ps','--all','--filter','name=^/'+name+'$','--format','{{.Names}}'],{timeout:daemonTimeout,env});
      boundedOutput(remaining);
      if(remaining.code!==0||remaining.stdout.trim()!=='')throw new Error('The owned PR container could not be removed.');
    }
    validatePrSandboxCleanup(name,stagingDirectory);
    await rm(stagingDirectory,{recursive:true,force:true});
  }finally{await rm(driver,{recursive:true,force:true});}
}

function boundedOutput(result:{stdout:string;stderr:string;code:number}){
  if(typeof result.stdout!=='string'||typeof result.stderr!=='string'||!Number.isInteger(result.code)||
    Buffer.byteLength(result.stdout)>OUTPUT_LIMIT||Buffer.byteLength(result.stderr)>OUTPUT_LIMIT)
    throw new Error('PR sandbox output exceeded its limit or returned invalid runtime evidence.');
}
async function availability(runtime:SandboxRuntime,image:string,env:NodeJS.ProcessEnv){
  const info=await runtime.run(['info','--format','{{json .}}'],{timeout:daemonTimeout,env});
  boundedOutput(info);
  if(info.code!==0)throw new Error('Docker daemon is unavailable for isolated PR execution.');
  let daemon:Record<string,unknown>;
  try{daemon=JSON.parse(info.stdout);}catch{throw new Error('Docker daemon capability evidence is invalid.');}
  if(!daemon||daemon.OSType!=='linux'||!['MemoryLimit','SwapLimit','CpuCfsQuota','PidsLimit'].every(key=>daemon[key]===true)||
    !Array.isArray(daemon.SecurityOptions)||!daemon.SecurityOptions.some(value=>typeof value==='string'&&/^name=seccomp(?:,|$)/.test(value)&&!value.includes('unconfined')))
    throw new Error('Docker must provide Linux containers with memory, swap, CPU, PID and seccomp controls.');
  const inspected=await runtime.run(['image','inspect','--format','{{json .}}',image],{timeout:daemonTimeout,env});
  boundedOutput(inspected);
  if(inspected.code!==0)throw new Error('The pinned PR worker image is not available locally. Images are never pulled during review.');
  let details:{Os?:string;Config?:{Volumes?:unknown}};
  try{details=JSON.parse(inspected.stdout);}catch{throw new Error('The pinned worker image metadata is invalid.');}
  const volumes=details?.Config?.Volumes;
  if(details?.Os!=='linux'||!details.Config||volumes!==null&&volumes!==undefined&&
    (typeof volumes!=='object'||Array.isArray(volumes)||Object.keys(volumes).length>0))
    throw new Error('The pinned worker image must be Linux and declare no writable Docker volumes.');
}

/** Availability checks do not run the PR or fetch an image. */
export async function prSandboxStatus(runtime:SandboxRuntime=defaultRuntime):Promise<{available:boolean;reason?:string}>{
  let root:string|undefined;
  try{
    const {image}=configuration();
    root=await realpath(await mkdtemp(join(declaredScratchRoot(),'fixduel-pr-status-')));
    await availability(runtime,image,await driverEnvironment(root));
    return {available:true};
  }catch(error){
    const message=error instanceof Error?error.message:'';
    return {available:false,reason:/^(Configure PROOF_PR_WORKER_IMAGE|Docker |The pinned|The configured|The PR scratch)/.test(message)?message:'Docker is unavailable for isolated PR execution.'};
  }finally{if(root)await rm(root,{recursive:true,force:true});}
}

function validateInput(input:SandboxInput){
  const work=input?.command;
  if(!input||!work||!Array.isArray(work.argv)||!work.argv.length||work.argv.length>64||
    work.argv.some(value=>typeof value!=='string'||!value||value.length>8000||/[\x00-\x1f\x7f]/.test(value))||
    !Number.isSafeInteger(work.timeoutMs)||work.timeoutMs<100||work.timeoutMs>120_000)
    throw new Error('Choose a bounded PR sandbox command and time budget.');
  if(work.cwd!==undefined&&work.cwd!=='.'&&!safePath(work.cwd))throw new Error('The command working directory must stay inside its workspace.');
  if(input.seed!==undefined&&(!Number.isSafeInteger(input.seed)||input.seed<0||input.seed>0xffff_ffff))throw new Error('Choose a valid simulation seed.');
  if(!input.signal||typeof input.signal.throwIfAborted!=='function')throw new Error('A cancellation signal is required for sandbox commands.');
  input.signal.throwIfAborted();
}
async function inputRoots(input:SandboxInput){
  const result:{source:string;name:string}[]=[];
  for(const [name,path] of [['source',input.workspace],['checks',input.checksDirectory],['dataset',input.datasetDirectory]] as const){
    if(path===undefined)continue;
    if(typeof path!=='string'||!path||path.length>4096||/[\x00-\x1f\x7f,]/.test(path))throw new Error('The snapshot directory is invalid.');
    const info=await lstat(path);
    if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Snapshot roots must be regular directories without symlinks.');
    const source=await realpath(path);
    if(/[\x00-\x1f\x7f,]/.test(source))throw new Error('The canonical snapshot directory is invalid.');
    result.push({source,name});
  }
  if(!result.some(root=>root.name==='source'))throw new Error('A source workspace directory is required.');
  for(let i=0;i<result.length;i++)for(let j=i+1;j<result.length;j++){
    const a=result[i].source,b=result[j].source;
    if(a===b||a.startsWith(b+sep)||b.startsWith(a+sep))throw new Error('Workspace, checks and dataset directories must be separate and cannot overlap.');
  }
  return result;
}

/** Copy into an owned staging tree so Docker never mounts a mutable checkout. */
async function snapshot(roots:Awaited<ReturnType<typeof inputRoots>>,staging:string,signal:AbortSignal){
  let entries=0,totalBytes=0;
  for(const root of roots){
    const target=join(staging,root.name);await mkdir(target,{mode:0o755});
    const visit=async(path:string,destination:string,depth:number):Promise<void>=>{
      signal.throwIfAborted();
      if(depth>20||++entries>MAX_ENTRIES)throw new Error('Snapshot exceeds its file count or depth budget.');
      const rel=relative(root.source,path);
      if(!rel||rel.startsWith('..'+sep)||resolve(root.source,rel)!==path||!safePath(rel.split(sep).join('/')))
        throw new Error('Snapshot paths must stay inside their input root.');
      const info=await lstat(path);
      if(info.isSymbolicLink()||await realpath(path)!==path)throw new Error('Snapshot symlinks are not supported.');
      if(info.isDirectory()){
        await mkdir(destination,{mode:0o755});
        for(const child of await readdir(path))await visit(join(path,child),join(destination,child),depth+1);
        return;
      }
      if(!info.isFile()||info.nlink!==1)throw new Error('Snapshots accept regular files only, without hard links or special files.');
      if(info.size>MAX_FILE_BYTES||totalBytes+info.size>MAX_TOTAL_BYTES)throw new Error('Snapshot exceeds its size budget.');
      const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const before=await handle.stat();
        if(!before.isFile()||before.nlink!==1||before.dev!==info.dev||before.ino!==info.ino||before.size!==info.size)throw new Error('Snapshot changed while being prepared.');
        const chunks:Buffer[]=[];let size=0;
        for(;;){
          signal.throwIfAborted();
          const buffer=Buffer.alloc(64*1024),{bytesRead}=await handle.read(buffer);
          if(!bytesRead)break;
          size+=bytesRead;
          if(size>MAX_FILE_BYTES||totalBytes+size>MAX_TOTAL_BYTES)throw new Error('Snapshot exceeds its size budget.');
          chunks.push(buffer.subarray(0,bytesRead));
        }
        const after=await handle.stat();
        if(after.size!==size||before.size!==size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)throw new Error('Snapshot changed while being prepared.');
        totalBytes+=size;
        await writeFile(destination,Buffer.concat(chunks),{flag:'wx',mode:info.mode&0o111?0o755:0o644});
      }finally{await handle.close();}
    };
    for(const child of await readdir(root.source))await visit(join(root.source,child),join(target,child),0);
  }
}

/** Protocol tests can inject Docker responses. The default never executes on the host. */
export async function runPrSandbox(input:SandboxInput,runtime:SandboxRuntime=defaultRuntime):Promise<SandboxResult>{
  const {image}=configuration();
  validateInput(input);
  const roots=await inputRoots(input);
  const staging=await realpath(await mkdtemp(join(declaredScratchRoot(),'fixduel-pr-worker-')));
  const name='fixduel-pr-'+randomUUID();
  let started=false,cleanupFailed=false;
  try{
    if(/[\x00-\x1f\x7f,]/.test(staging))throw new Error('The sandbox staging directory cannot be represented safely by Docker.');
    const env=await driverEnvironment(staging);
    await snapshot(roots,staging,input.signal);
    const workdir=await lstat(join(staging,'source',input.command.cwd??'.')).catch(()=>undefined);
    if(!workdir?.isDirectory())throw new Error('The command working directory does not exist in the snapshot.');
    await availability(runtime,image,env);
    input.signal.throwIfAborted();
    const argv=[
      'run','--pull=never','--name',name,'--network','none','--read-only',
      '--cap-drop','ALL','--security-opt','no-new-privileges',
      '--pids-limit','64','--cpus','1','--memory','512m','--memory-swap','512m',
      '--user','65534:65534','--ipc','private','--shm-size','16m',
      '--tmpfs','/tmp:rw,nosuid,nodev,size=128m,mode=1777',
      '--ulimit','nofile=256:256','--ulimit','fsize=16777216:16777216',
      '--log-driver','none','--stop-timeout','1',
      ...roots.flatMap(root=>['--mount','type=bind,src='+join(staging,root.name)+',dst=/'+root.name+',readonly']),
      '--workdir','/tmp','--entrypoint','/bin/sh',image,'-c',bootstrap,'fixduel-pr',input.command.cwd??'.',String(input.seed??0),...input.command.argv,
    ];
    started=true;
    try{
      const result=await runtime.run(argv,{signal:input.signal,timeout:input.command.timeoutMs,env});
      boundedOutput(result);
      if([125,126,127,137].includes(result.code))throw new Error('The PR sandbox runtime could not start or complete the command. Its result is inconclusive.');
      return {...result,timedOut:false};
    }catch(error){
      if(input.signal.aborted)throw new Error('PR sandbox execution was cancelled.');
      if(error instanceof Error&&error.message==='Command exceeded its time budget.')return {stdout:'',stderr:'PR sandbox command exceeded its time budget.',code:124,timedOut:true};
      if(error instanceof Error&&/^(PR sandbox output|The PR sandbox runtime)/.test(error.message))throw error;
      throw new Error('PR sandbox execution failed before a trustworthy result was collected.');
    }finally{
      try{
        const cleaned=await runtime.run(['rm','--force',name],{timeout:daemonTimeout,env});
        if(cleaned.code!==0)throw new Error('Container removal failed.');
      }catch{cleanupFailed=true;throw new PrSandboxCleanupError(name,staging);}
      if(input.signal.aborted)throw new Error('PR sandbox execution was cancelled.');
    }
  }finally{
    if(!started||!cleanupFailed)await rm(staging,{recursive:true,force:true});
  }
}
