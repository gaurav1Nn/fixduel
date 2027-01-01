import {createHash} from 'node:crypto';
import {constants,createReadStream} from 'node:fs';
import {access,chmod,copyFile,lstat,mkdir,mkdtemp,realpath,rm} from 'node:fs/promises';
import {appTempRoot,convexNode} from './app-command';
import {isAbsolute,join} from 'node:path';
import {digest} from '../core/policy';
import {approvedRepositories,type ApprovedRepository} from './catalog';
import {stageApp} from './app-snapshot';
import {checkConvex} from './app-convex';
import {checkCustomer,checkNotification} from './app-native';
import type {AppCheckInput,AppOutcome} from './app-check-types';
import type {HuntCase,HuntResult} from './hunt-runner';

// This namespace cannot be registered as a repair or pull request profile.
const id='app:clean-fanatics';
const suites=[
  {id:'convex',name:'Convex · one reservation per 30-minute slot',review:'Check the reservation transaction and the competing requests.'},
  {id:'customer',name:'React Native · payment and bill summary',review:'Review the payment hook and bill summary assertions with simulated services.'},
  {id:'notification',name:'Swift · notification delivery on macOS',review:'Check attachment validation, deadlines and one-shot delivery in the Swift host fixture.'},
] as const;
export const appBudget=suites.length;
export interface AppProject {
  kind:'app';
  summary:{id:string;name:string;revision:string;configurationHash:string};
  profile:{id:string;repository:{path:string;revision:string}};
  backend:string;
  backendHash:string;
  runnerHash:string;
  unavailable?:string;
}
export type InvestigationProject=ApprovedRepository|AppProject;
export const isAppProject=(p:InvestigationProject):p is AppProject=>'kind' in p&&p.kind==='app';

async function checksum(file:string){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}

// Avoid hashing the entire backend on every Inbox poll. Recheck the actual
// bytes of the private executable independently before launching any suite.
let cached:{key:string;hash:string}|undefined;
async function binaryHash(path:string){
  const file=await lstat(path,{bigint:true});
  if(!file.isFile()||file.size===0n||file.size>536870912n)throw Error();
  await access(path,constants.X_OK);
  const key=[path,file.dev,file.ino,file.size,file.ctimeNs,file.mtimeNs].join('/');
  if(key===cached?.key)return cached.hash;
  const hash=await checksum(path);
  cached={key,hash};
  return hash;
}

export async function loadAppProject():Promise<AppProject|undefined>{
  const {PROOF_APP_CHECKOUT:path='',PROOF_APP_REVISION:ref='',PROOF_APP_BACKEND:binary=''}=process.env;
  if(!path&&!ref&&!binary)return;
  const revision=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(ref)?ref:'';
  let checkout=path,backend='',backendHash='',unavailable:string|undefined;
  try{
    if(!isAbsolute(path))throw Error();
    checkout=await realpath(/*turbopackIgnore: true*/ path);
    if(checkout==='/'||!revision||!isAbsolute(binary)||!(await lstat(join(checkout,'node_modules'))).isDirectory())throw Error();
    backend=await realpath(/*turbopackIgnore: true*/ binary);
    backendHash=await binaryHash(backend);
  }catch{
    unavailable='Check the app checkout, installed dependencies, full Git commit and local Convex executable on the server.';
  }
  const profile={id,repository:{path:checkout,revision}};
  const configurationHash=digest(JSON.stringify({profile,backend}));
  // Increment when changing the fixed suites, their interpretation or host policy.
  const runnerHash=digest(JSON.stringify({adapter:1,suites,backendHash,node:process.version,executor:await realpath(convexNode()).catch(()=>null),platform:process.platform}));
  return {kind:'app',profile,summary:{id,name:'Clean Fanatics',revision,configurationHash},backend,backendHash,runnerHash,unavailable};
}

export async function investigationProjects():Promise<InvestigationProject[]>{
  const [projects,app]=await Promise.all([approvedRepositories(),loadAppProject()]);
  return app?[...projects,app]:projects;
}

type Check=(input:AppCheckInput)=>Promise<AppOutcome>;
const checks={stage:stageApp,convex:checkConvex,customer:checkCustomer,notification:checkNotification};
type Checks={stage:typeof stageApp}&Record<typeof suites[number]['id'],Check>;

export async function runAppChecks(project:AppProject,seed:number,signal:AbortSignal,run:Checks=checks):Promise<HuntResult>{
  signal.throwIfAborted();
  if(project.unavailable||!project.backendHash)throw Error('App checks are not configured.');
  const {path:checkout,revision}=project.profile.repository;
  const temp=await appTempRoot();
  // Convex constructs a Unix socket under its scratch folder. Darwin has
  // a short socket path limit, while Swift needs the per-user temp root.
  const directory=await mkdtemp(join(process.platform==='darwin'?'/private/tmp':temp,'fd-'));
  const backend=join(directory,'convex-local-backend');
  try{
    await copyFile(project.backend,backend,constants.COPYFILE_EXCL);
    await chmod(backend,0o500);
    if(await checksum(backend)!==project.backendHash)throw Error('The approved backend changed.');
    async function round(index:number){
      const root=join(directory,'source-'+index);
      signal.throwIfAborted();
      await run.stage(checkout,revision,root,signal);
      const results:AppOutcome[]=[];
      for(const {id} of suites){
        signal.throwIfAborted();
        const home=await mkdtemp(join(id==='notification'?temp:directory,'fd-'));
        try{results.push(await run[id]({root,home,checkout,backend,signal}));}
        catch{results.push({status:'inconclusive',detail:'The local check could not finish.'});}
        finally{await rm(home,{recursive:true,force:true,maxRetries:3});}
        signal.throwIfAborted();
      }
      return results;
    }
    const first=await round(1),second=await round(2);
    const cases:HuntCase[]=suites.map(({id,name},i)=>{
      const a=first[i],b=second[i];
      if(a.status!==b.status||a.detail!==b.detail||a.failureKey!==b.failureKey)
        return {id,name,status:'inconclusive',detail:'The two runs did not agree. No failure was confirmed.'};
      return {id,name,status:a.status,detail:a.detail};
    });
    const proposal=suites.filter((_,i)=>cases[i].status==='failed').map(s=>s.review).join(' ')||undefined;
    return {revision,runnerHash:project.runnerHash,seed,cases,proposal};
  }finally{
    await rm(directory,{recursive:true,force:true,maxRetries:3});
  }
}
