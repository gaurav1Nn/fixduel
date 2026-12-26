import {readdir,lstat,readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {command} from '../core/process';
import {digest} from '../core/policy';
import {safePath,excluded,safeCommandEnv,type RepoProfile} from './profile';
export class Inconclusive extends Error {}
export interface AcceptanceCheck {id:string;name:string;passed:boolean;detail:string}
export interface Acceptance {passed:boolean;checks:AcceptanceCheck[];durationMs:number;suiteHash:string}
async function suiteFiles(directory:string,prefix=''):Promise<Record<string,string>>{
 const files:Record<string,string>={};for(const entry of (await readdir(join(directory,prefix))).sort()){
  const path=prefix?`${prefix}/${entry}`:entry;if(!safePath(path)||excluded(path))throw new Inconclusive('Unsafe acceptance suite path.');
  const stat=await lstat(join(directory,path));if(stat.isDirectory())Object.assign(files,await suiteFiles(directory,path));else if(stat.isFile()){
   if(stat.size>500000)throw new Inconclusive('Acceptance file exceeds size limit.');files[path]=await readFile(join(directory,path),'utf8');
  }else throw new Inconclusive('Acceptance suite must contain regular files only.');
  if(Object.keys(files).length>128||Object.values(files).reduce((n,v)=>n+Buffer.byteLength(v),0)>1000000)throw new Inconclusive('Acceptance suite exceeds snapshot limit.');
 }return files;
}
export async function freezeSuite(profile:RepoProfile,directory:string){
 const files=await suiteFiles(profile.acceptance.directory);if(!Object.hasOwn(files,profile.acceptance.entry))throw new Inconclusive('Acceptance entry does not exist.');
 await mkdir(directory);for(const [path,content] of Object.entries(files)){await mkdir(dirname(join(directory,path)),{recursive:true});await writeFile(join(directory,path),content,{mode:0o400});}
 const hash=digest(JSON.stringify(files));
 const assertFrozen=async()=>{if(digest(JSON.stringify(await suiteFiles(directory)))!==hash||digest(JSON.stringify(await suiteFiles(profile.acceptance.directory)))!==hash)throw new Inconclusive('Acceptance suite changed during this run.');};
 return {directory,hash,assertFrozen};
}
export async function evaluateRepository(profile:RepoProfile,suite:Awaited<ReturnType<typeof freezeSuite>>,workspace:string,home:string,signal:AbortSignal,expectedIds?:string[]):Promise<Acceptance>{
 await suite.assertFrozen();const start=Date.now();let result;
 try{result=await command(process.execPath,[join(suite.directory,profile.acceptance.entry),workspace],{cwd:suite.directory,env:safeCommandEnv(home),signal,timeout:profile.budgets.commandTimeMs});}
 catch(e){throw new Inconclusive(`Acceptance suite could not complete: ${(e as Error).message}`);}
 await suite.assertFrozen();if(result.code!==0)throw new Inconclusive(`Acceptance suite failed to execute: ${result.stderr.slice(-1500)}`);
 let parsed:any;try{parsed=JSON.parse(result.stdout);}catch{throw new Inconclusive('Acceptance suite did not return a structured JSON result.');}
 if(!parsed||!Array.isArray(parsed.checks)||!parsed.checks.length||parsed.checks.length>100)throw new Inconclusive('Acceptance suite returned no named checks.');
 const ids=new Set<string>();for(const c of parsed.checks){if(!c||typeof c.id!=='string'||!/^[-a-z0-9]{1,80}$/.test(c.id)||ids.has(c.id)||typeof c.name!=='string'||!c.name||c.name.length>200||typeof c.passed!=='boolean'||typeof c.detail!=='string'||c.detail.length>4000)throw new Inconclusive('Acceptance suite returned invalid checks.');ids.add(c.id);}
 if(expectedIds&&JSON.stringify([...ids])!==JSON.stringify(expectedIds))throw new Inconclusive('Acceptance check identities changed between baseline and candidate.');
 return {passed:parsed.checks.every((c:AcceptanceCheck)=>c.passed),checks:parsed.checks,durationMs:Date.now()-start,suiteHash:suite.hash};
}
