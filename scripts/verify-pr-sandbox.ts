import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {command} from '../src/core/process';
import {redactPrivateText} from '../src/core/policy';
import {runPrSandbox,prSandboxStatus,cleanupPrSandbox,PrSandboxCleanupError,type SandboxRuntime} from '../src/repository/pr-sandbox';

const check=(condition:unknown,label:string)=>{if(!condition)throw new Error(label+' verification failed.');};
const canary='fixduel-canary-'+randomUUID();
const priorCanary=process.env.FIXDUEL_HOST_CANARY;
const binary=process.env.PROOF_DOCKER_BIN||'docker';
const names:string[]=[];
const assertions:Record<string,boolean>={};
let root:string|undefined,phase='setup';

// This wrapper invokes the real Docker CLI. No runtime responses are simulated.
const runtime:SandboxRuntime={async run(argv,options){
  if(argv[0]==='run')names.push(argv[argv.indexOf('--name')+1]);
  const result=await command(binary,argv,options);
  if(argv[0]==='run'&&result.code===0){
    const name=argv[argv.indexOf('--name')+1];
    const inspected=await command(binary,['inspect','--format','{{json .}}',name],{timeout:5000,env:options.env});
    check(inspected.code===0,'Container inspection');
    const info=JSON.parse(inspected.stdout),host=info.HostConfig;
    check(host.NetworkMode==='none','Network namespace');
    check(host.ReadonlyRootfs===true,'Read-only root');
    check(host.Memory===512*1024*1024&&host.MemorySwap===512*1024*1024,'Memory and swap limits');
    check(host.NanoCpus===1_000_000_000,'CPU quota');
    check(host.PidsLimit===64,'Process limit');
    check(info.Config.User==='65534:65534','Container user');
    check(Array.isArray(host.CapDrop)&&host.CapDrop.includes('ALL'),'Dropped capabilities');
    check(Array.isArray(host.SecurityOpt)&&host.SecurityOpt.includes('no-new-privileges'),'Privilege restriction');
    check(host.Tmpfs?.['/tmp']?.includes('size=128m'),'Scratch size limit');
    check(info.Mounts.every((mount:{Type:string;RW:boolean;Destination:string})=>mount.Type!=='bind'||mount.RW===false),'Read-only bind mounts');
    assertions.runtimeLimits=true;
  }
  return result;
}};

async function main(){
try{
  const status=await prSandboxStatus(runtime);
  check(status.available,status.reason??'Isolated runtime availability');
  root=await realpath(await mkdtemp(join(tmpdir(),'fixduel-pr-live-verification-')));
  const workspace=join(root,'source'),checks=join(root,'checks'),dataset=join(root,'dataset');
  for(const directory of [workspace,checks,dataset])await mkdir(directory);
  await writeFile(join(workspace,'source.txt'),'original source');
  const hostCanary=join(root,'host-only-canary.txt');
  await writeFile(hostCanary,canary,{mode:0o600});
  await writeFile(join(dataset,'input.json'),'{"bookings":2}\n');
  process.env.FIXDUEL_HOST_CANARY=canary;
  const target=`import fs from 'node:fs';
import net from 'node:net';
const verify=(condition,name)=>{if(!condition)throw new Error(name+' failed');};
const rejected=(path)=>{try{fs.writeFileSync(path,'forbidden');return false;}catch(error){return ['EROFS','EACCES','EPERM'].includes(error.code);}};
verify(process.getuid()===65534&&process.getgid()===65534,'nonroot');
verify(rejected('/source/source.txt'),'sourceReadonly');
verify(rejected('/root-write-probe'),'rootReadonly');
fs.writeFileSync('source.txt','scratch changed');
verify(fs.readFileSync('source.txt','utf8')==='scratch changed','scratchWritable');
verify(process.env.FIXDUEL_HOST_CANARY===undefined&&process.env.OPENAI_API_KEY===undefined&&process.env.PROOF_DOCKER_HOST===undefined&&process.env.DOCKER_HOST===undefined,'hostEnvironmentAbsent');
verify(!fs.existsSync(process.argv[2]),'hostFileAbsent');
verify(process.env.FIXDUEL_SEED==='17','seed');
verify(fs.readFileSync('/tmp/data/input.json','utf8')==='{"bookings":2}\\n','datasetCopy');
verify(rejected('/checks/write-probe'),'checksReadonly');
const memory=fs.readFileSync('/sys/fs/cgroup/memory.max','utf8').trim();
const pids=fs.readFileSync('/sys/fs/cgroup/pids.max','utf8').trim();
const cpu=fs.readFileSync('/sys/fs/cgroup/cpu.max','utf8').trim().split(/\\s+/).map(Number);
verify(memory===String(512*1024*1024)&&pids==='64'&&cpu[0]/cpu[1]===1,'cgroupLimits');
const scratch=fs.statfsSync('/tmp');
verify(scratch.blocks*scratch.bsize<=128*1024*1024,'scratchBound');
const networkDenied=await new Promise(resolve=>{const socket=net.connect({host:'1.1.1.1',port:443});socket.once('connect',()=>{socket.destroy();resolve(false);});socket.once('error',()=>resolve(true));socket.setTimeout(1500,()=>{socket.destroy();resolve(false);});});
verify(networkDenied,'networkDenied');
console.log(JSON.stringify({nonRoot:true,sourceReadonly:true,rootReadonly:true,scratchWritable:true,hostEnvironmentAbsent:true,hostFileAbsent:true,seed:true,datasetCopy:true,checksReadonly:true,cgroupLimits:true,scratchBound:true,networkDenied:true}));
`;
  await writeFile(join(checks,'verify.mjs'),target);
  phase='isolation';
  const isolated=await runPrSandbox({workspace,checksDirectory:checks,datasetDirectory:dataset,seed:17,command:{argv:['node','/checks/verify.mjs',hostCanary],timeoutMs:15_000},signal:new AbortController().signal},runtime);
  check(isolated.code===0&&!isolated.timedOut,'Isolated checks');
  const observed=JSON.parse(isolated.stdout.trim());
  check(Object.values(observed).every(value=>value===true),'Isolation assertions');
  Object.assign(assertions,observed);
  check(await readFile(join(workspace,'source.txt'),'utf8')==='original source','Host source preservation');
  check(await readFile(hostCanary,'utf8')===canary,'Host canary preservation');
  assertions.hostSourceUnchanged=true;
  phase='timeout';
  const timed=await runPrSandbox({workspace,command:{argv:['node','-e','setInterval(()=>{},1000)'],timeoutMs:500},signal:new AbortController().signal},runtime);
  check(timed.timedOut&&timed.code===124,'Timeout classification');
  assertions.timeout=true;
  phase='cleanup';
  for(const name of names){
    const remaining=await command(binary,['ps','--all','--filter','name=^/'+name+'$','--format','{{.Names}}'],{timeout:5000,env:{NODE_ENV:'test',PATH:process.env.PATH,HOME:root,DOCKER_CONFIG:root,DOCKER_HOST:process.env.PROOF_DOCKER_HOST}});
    check(remaining.code===0&&remaining.stdout.trim()==='','Owned container cleanup');
  }
  assertions.createdContainersRemoved=true;
  console.log(JSON.stringify({passed:true,kind:'live-docker-isolation',assertions}));
}catch(error){
  if(error instanceof PrSandboxCleanupError){
    try{await cleanupPrSandbox(error.containerName,error.stagingDirectory,runtime);}catch{}
  }
  const reason=redactPrivateText(error instanceof Error?error.message:'Unknown verification failure').replaceAll(canary,'[redacted]');
  console.log(JSON.stringify({passed:false,kind:'live-docker-isolation',phase,reason,assertions}));
  process.exitCode=1;
}finally{
  if(priorCanary===undefined)delete process.env.FIXDUEL_HOST_CANARY;else process.env.FIXDUEL_HOST_CANARY=priorCanary;
  if(root)await rm(root,{recursive:true,force:true});
}
}
void main();
