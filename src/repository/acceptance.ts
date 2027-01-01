import {readdir,lstat,readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {huntExamples} from './hunt-examples';
import {huntScript,huntChecks,huntPlan,huntRunnerHash} from './hunt-runner';
import {command} from '../core/process';
import {digest} from '../core/policy';
import {safePath,excluded,safeCommandEnv,type RepoProfile} from './profile';
import {qaSuiteHash,scenarioRunner,type QaPlan} from './qa';
export class Inconclusive extends Error {}
/** The suite ran but gave no usable result. After a clean baseline, the candidate patch is the cause. */
export class SuiteFault extends Inconclusive {}
export async function suiteDigest(directory:string){return digest(JSON.stringify(await suiteFiles(directory)));}
export interface AcceptanceCheck {id:string;name:string;passed:boolean;detail:string}
export interface Acceptance {passed:boolean;checks:AcceptanceCheck[];durationMs:number;suiteHash:string}
export async function suiteFiles(directory:string,prefix=''):Promise<Record<string,string>>{
 const files:Record<string,string>={};for(const entry of (await readdir(join(directory,prefix))).sort()){
  const path=prefix?`${prefix}/${entry}`:entry;if(!safePath(path)||excluded(path))throw new Inconclusive('Unsafe acceptance suite path.');
  const stat=await lstat(join(directory,path));if(stat.isDirectory())Object.assign(files,await suiteFiles(directory,path));else if(stat.isFile()){
   if(stat.size>500000)throw new Inconclusive('Acceptance file exceeds size limit.');files[path]=await readFile(join(directory,path),'utf8');
  }else throw new Inconclusive('Acceptance suite must contain regular files only.');
  if(Object.keys(files).length>128||Object.values(files).reduce((n,v)=>n+Buffer.byteLength(v),0)>1000000)throw new Inconclusive('Acceptance suite exceeds snapshot limit.');
 }return files;
}
export async function freezeSuite(profile:RepoProfile,directory:string,approved?:QaPlan){
 const qa=structuredClone(approved);
 const hunt=qa?.hunt?await huntScript():undefined;
 const examples=qa?.hunt?await huntExamples().catch(()=>undefined):undefined;
 if(qa?.hunt&&(!examples||digest(hunt!)!==qa.hunt.scriptHash||await huntRunnerHash(examples)!==qa.hunt.runnerHash||
   JSON.stringify(huntPlan(profile.id,qa.hunt.seed,qa.hunt.plan.length,examples))!==JSON.stringify(qa.hunt.plan)))
   throw new Inconclusive('The investigation changed after approval.');
 const runner=qa?await scenarioRunner():undefined;
 if(qa&&digest(runner!)!==qa.runnerHash)throw new Inconclusive('The scenario runner changed after approval.');
 const files=await suiteFiles(profile.acceptance.directory);if(!Object.hasOwn(files,profile.acceptance.entry))throw new Inconclusive('Acceptance entry does not exist.');
 await mkdir(directory);for(const [path,content] of Object.entries(files)){await mkdir(dirname(join(directory,path)),{recursive:true});await writeFile(join(directory,path),content,{mode:0o400});}
 const base=digest(JSON.stringify(files)),hash=qaSuiteHash(base,qa);
 const assertFrozen=async()=>{
   if(qaSuiteHash(base,qa)!==hash||digest(JSON.stringify(await suiteFiles(directory)))!==base||digest(JSON.stringify(await suiteFiles(profile.acceptance.directory)))!==base)
     throw new Inconclusive('Acceptance suite changed during this run.');
 };
 return {directory,hash,assertFrozen,qa,runner,hunt};
}
export async function evaluateRepository(profile:RepoProfile,suite:Awaited<ReturnType<typeof freezeSuite>>,workspace:string,home:string,signal:AbortSignal,expectedIds?:string[],remote?:import('./sprite-worker').RemoteCommand):Promise<Acceptance>{
 await suite.assertFrozen();const start=Date.now();let result;
 try{result=remote?await remote('accept'):await command(process.execPath,[join(suite.directory,profile.acceptance.entry),workspace],{cwd:suite.directory,env:safeCommandEnv(home),signal,timeout:profile.budgets.commandTimeMs});}
 catch(e){
  const message=`Acceptance suite could not complete: ${(e as Error).message}`;
  // A failed Sprite call or a stopped run says nothing about the patch.
  throw remote||signal.aborted?new Inconclusive(message):new SuiteFault(message);
 }
 await suite.assertFrozen();if(result.code!==0)throw new SuiteFault(`Acceptance suite failed to execute: ${result.stderr.slice(-1500)}`);
 let parsed:any;try{parsed=JSON.parse(result.stdout);}catch{throw new SuiteFault('Acceptance suite did not return a structured JSON result.');}
 if(!parsed||!Array.isArray(parsed.checks)||!parsed.checks.length||parsed.checks.length>100)throw new SuiteFault('Acceptance suite returned no named checks.');
 const ids=new Set<string>();for(const c of parsed.checks){if(!c||typeof c.id!=='string'||!/^[-a-z0-9]{1,80}$/.test(c.id)||ids.has(c.id)||typeof c.name!=='string'||!c.name||c.name.length>200||typeof c.passed!=='boolean'||typeof c.detail!=='string'||c.detail.length>4000)throw new SuiteFault('Acceptance suite returned invalid checks.');ids.add(c.id);}
 if(suite.qa?.cases.length){
   const cases=suite.qa.cases;
   if(!suite.runner||digest(suite.runner)!==suite.qa.runnerHash)throw new Inconclusive('The approved scenario runner is unavailable.');
   let observed,answered=false;
   try{
     const output=remote?await remote('qa'):await command(process.execPath,['--input-type=module','-',workspace,JSON.stringify(cases.map(c=>c.input))],{
       input:suite.runner,cwd:suite.directory,env:safeCommandEnv(home),signal,timeout:profile.budgets.commandTimeMs,
     });
     answered=true;
     if(output.code!==0)throw new Error();
     observed=JSON.parse(output.stdout);
   }catch{
     const message='The approved scenarios could not complete.';
     throw signal.aborted||remote&&!answered?new Inconclusive(message):new SuiteFault(message);
   }
   await suite.assertFrozen();
   if(!Array.isArray(observed)||observed.length!==cases.length)throw new SuiteFault('Incomplete QA results.');
   for(const [i,{id,name}] of cases.entries()){
     const result=observed[i];
     if(ids.has(id)||typeof result?.passed!=='boolean'||typeof result?.detail!=='string'||result.detail.length>400)throw new SuiteFault('Invalid or conflicting QA results.');
     ids.add(id);parsed.checks.push({id,name,passed:result.passed,detail:result.detail});
   }
 }
 if(suite.qa?.hunt){
   // This path is available only on an owner-approved local repair. The
   // approved inputs and oracle are external to the editable workspace.
   if(remote||!suite.hunt||digest(suite.hunt)!==suite.qa.hunt.scriptHash)
     throw new Inconclusive('The approved investigation is unavailable.');
   const {plan}=suite.qa.hunt;
   const output=await command(process.execPath,['--input-type=module','-',workspace,JSON.stringify(plan)],{
     input:suite.hunt,cwd:suite.directory,env:safeCommandEnv(home),signal,timeout:profile.budgets.commandTimeMs,
   }).catch(()=>{throw new Inconclusive('The investigation stopped before returning evidence.');});
   if(output.code!==0)throw new Inconclusive('The investigation did not finish.');
   await suite.assertFrozen();
   for(const {id,name,detail,status} of huntChecks(plan,output.stdout)){
     if(ids.has(id)||status==='inconclusive')throw new Inconclusive('Missing or conflicting investigation results.');
     ids.add(id);parsed.checks.push({id,name,detail,passed:status==='passed'});
   }
 }
 if(expectedIds&&JSON.stringify([...ids])!==JSON.stringify(expectedIds))throw new SuiteFault('Acceptance check identities changed between baseline and candidate.');
 return {passed:parsed.checks.every((c:AcceptanceCheck)=>c.passed),checks:parsed.checks,durationMs:Date.now()-start,suiteHash:suite.hash};
}
