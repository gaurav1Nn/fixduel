import {realpath,lstat,readdir,open} from 'node:fs/promises';
import {constants,type Stats} from 'node:fs';
import {resolve,dirname,join,isAbsolute} from 'node:path';
import {digest,containsCredential} from '../core/policy';
import {safePath} from './profile';
import {CATEGORIES} from './review-policy';
import type {Category} from './review-types';
import type {ApprovedRepository} from './catalog';

export interface PrCheck {
  id:string;category:Category;argv:string[];cwd?:string;timeoutMs:number;repeats:number;format:'exit'|'assertions'|'mutation';
}
export interface PrManifestConfig {
  profileId:string;checksDirectory?:string;datasetDirectory?:string;seed:number;maxDurationMs:number;checks:PrCheck[];
}
export interface PrManifest {
  config:PrManifestConfig;hash:string;datasetHash:string;checksFiles:Record<string,string>;datasetFiles:Record<string,string>;
}
export const executionInputHash=(manifest:PrManifest)=>digest(JSON.stringify({manifest:manifest.hash,dataset:manifest.datasetHash,image:process.env.PROOF_PR_WORKER_IMAGE??null}));
function exact(value:unknown,required:string[],optional:string[]=[]):asserts value is Record<string,any>{
  if(!value||typeof value!=='object'||Array.isArray(value)||required.some(key=>!Object.hasOwn(value,key))||Object.keys(value).some(key=>!required.includes(key)&&!optional.includes(key)))throw new Error('Invalid PR manifest fields.');
}
function outside(path:string,source:string){if(path===source||path.startsWith(source+'/'))throw new Error('PR manifests, checks and datasets must be outside the reviewed repository.');}
function sameFile(a:Stats,b:Stats){
  return a.isFile()&&b.isFile()&&a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
}
/** Retain bytes only from the regular file that was inspected, within its byte budget. */
async function readInput(path:string,limit:number,expected?:Stats):Promise<string>{
  const inspected=expected??await lstat(path);
  if(!inspected.isFile()||inspected.isSymbolicLink())throw new Error('PR inputs must be regular files.');
  if(inspected.size>limit)throw new Error('PR input exceeds its size budget.');
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const before=await handle.stat();
    if(!sameFile(inspected,before))throw new Error('PR input changed while being opened.');
    const chunks:Buffer[]=[];let size=0;
    for(;;){
      const buffer=Buffer.alloc(Math.min(64*1024,limit-size+1)),{bytesRead}=await handle.read(buffer);
      if(!bytesRead)break;
      size+=bytesRead;if(size>limit)throw new Error('PR input exceeds its size budget.');
      chunks.push(buffer.subarray(0,bytesRead));
    }
    const after=await handle.stat(),current=await lstat(path);
    if(size!==before.size||!sameFile(before,after)||!sameFile(after,current))throw new Error('PR input changed during its snapshot.');
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks));
  }finally{await handle.close();}
}
async function files(directory:string):Promise<Record<string,string>>{
  const result:Record<string,string>=Object.create(null);let bytes=0;
  async function visit(prefix:string){
    for(const entry of (await readdir(join(directory,prefix))).sort()){
      const path=prefix?prefix+'/'+entry:entry;if(!safePath(path))throw new Error('Unsafe PR input path.');
      const full=join(directory,path),stat=await lstat(full);
      if(stat.isSymbolicLink())throw new Error('PR inputs must be regular files without symlinks.');
      if(stat.isDirectory())await visit(path);
      else{
        if(!stat.isFile()||stat.size>500000)throw new Error('PR inputs must be bounded regular files.');
        const text=await readInput(full,Math.min(500_000,2_000_000-bytes),stat);bytes+=Buffer.byteLength(text);
        if(bytes>2_000_000||Object.keys(result).length>=256)throw new Error('PR inputs exceed their snapshot budget.');
        if(text.includes('\0')||containsCredential(text))throw new Error('Remove credentials and binary data from PR fixtures.');
        result[path]=text;
      }
    }
  }
  await visit('');return result;
}
export async function loadPrManifest(project:ApprovedRepository):Promise<PrManifest|undefined>{
  const file=process.env.PROOF_PR_REVIEW_MANIFEST;if(!file)return;
  const source=await realpath(project.profile.repository.path),manifestFile=await realpath(resolve(file));outside(manifestFile,source);
  const raw=await readInput(manifestFile,128_000);if(containsCredential(raw))throw new Error('PR manifest contains credentials.');
  const doc:unknown=JSON.parse(raw);exact(doc,['version','profiles']);
  if(doc.version!==1||!Array.isArray(doc.profiles)||doc.profiles.length>20)throw new Error('Invalid PR manifest version or profile list.');
  const candidates=doc.profiles.filter((p:unknown)=>p&&typeof p==='object'&&!Array.isArray(p)&&(p as {profileId?:unknown}).profileId===project.profile.id);
  if(!candidates.length)return;if(candidates.length!==1)throw new Error('Duplicate PR manifest profile.');
  const entry:unknown=candidates[0];exact(entry,['profileId','seed','maxDurationMs','checks'],['checksDirectory','datasetDirectory']);
  if(!Number.isSafeInteger(entry.seed)||entry.seed<0||entry.seed>0xffffffff||!Number.isSafeInteger(entry.maxDurationMs)||entry.maxDurationMs<1000||entry.maxDurationMs>900000
    ||!Array.isArray(entry.checks)||!entry.checks.length||entry.checks.length>32)throw new Error('Invalid PR execution budget or checks.');
  const ids=new Set<string>();
  const checks:PrCheck[]=entry.checks.map((value:unknown)=>{
    exact(value,['id','category','argv','format','timeoutMs','repeats'],['cwd']);
    if(typeof value.id!=='string'||!/^[-a-z0-9]{1,80}$/.test(value.id)||ids.has(value.id)||!CATEGORIES.some(c=>c.id===value.category)
      ||!Array.isArray(value.argv)||!value.argv.length||value.argv.length>40||value.argv.some((s:unknown)=>typeof s!=='string'||!s||s.length>8000||s.includes('\0'))
      ||!['exit','assertions','mutation'].includes(value.format)||!Number.isSafeInteger(value.timeoutMs)||value.timeoutMs<100||value.timeoutMs>120000
      ||!Number.isSafeInteger(value.repeats)||value.repeats<1||value.repeats>3||value.cwd!==undefined&&(typeof value.cwd!=='string'||value.cwd!=='.'&&!safePath(value.cwd)))throw new Error('Invalid PR check.');
    ids.add(value.id);return {...value} as PrCheck;
  });
  const directories:Record<string,string>={};
  for(const key of ['checksDirectory','datasetDirectory'] as const)if(entry[key]!==undefined){
    if(typeof entry[key]!=='string'||!entry[key]||entry[key].includes('\0'))throw new Error('Invalid PR input directory.');
    const path=await realpath(isAbsolute(entry[key])?entry[key]:resolve(dirname(manifestFile),entry[key]));outside(path,source);
    if(!(await lstat(path)).isDirectory())throw new Error('PR inputs require directories.');directories[key]=path;
  }
  const checksFiles=directories.checksDirectory?await files(directories.checksDirectory):{};
  const datasetFiles=directories.datasetDirectory?await files(directories.datasetDirectory):{};
  const config:PrManifestConfig={profileId:entry.profileId,...directories,seed:entry.seed,maxDurationMs:entry.maxDurationMs,checks};
  return {config,checksFiles,datasetFiles,datasetHash:digest(JSON.stringify({seed:config.seed,files:datasetFiles})),hash:digest(JSON.stringify({config,checksFiles,datasetFiles}))};
}
