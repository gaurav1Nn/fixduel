import type {ApprovedRepository} from './catalog';
import {mkdir,writeFile,realpath,lstat,rename,link,rm} from 'node:fs/promises';
import {dirname,resolve,isAbsolute,win32,basename,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {PrCheck,PrManifestConfig} from './pr-manifest';
import {containsCredential} from '../core/policy';
import {safePath} from './profile';

const absolute=(value:string)=>isAbsolute(value)||win32.isAbsolute(value);
function portable(argv:string[]):string[]{
  if(!Array.isArray(argv)||!argv.length||argv.length>40||argv.some(value=>typeof value!=='string'||!value||value.length>8000||/[\x00-\x1f\x7f]/.test(value)))throw new Error('Registered checks need bounded portable command arguments.');
  return argv.map((argument,i)=>{
    const normalized=argument.replaceAll('\\','/');
    if(i===0&&(argument===process.execPath||absolute(argument)&&normalized.endsWith('/node')))return 'node';
    if(absolute(argument)&&normalized.endsWith('/node_modules/typescript/bin/tsc'))return '/opt/fixduel/node_modules/typescript/bin/tsc';
    if(i>0&&argv[i-1]==='--typeRoots'&&absolute(argument)&&normalized.endsWith('/node_modules/@types'))return '/opt/fixduel/node_modules/@types';
    const flag=argument.match(/^--[^=]+=(.+)$/)?.[1];
    if(absolute(argument)||flag&&absolute(flag))throw new Error('A registered check contains an unportable host path. Use a relative path or approved worker tool.');
    return argument;
  });
}

async function canonicalDestination(file:string):Promise<string>{
  let ancestor=dirname(file);const tail=[basename(file)];
  for(;;){
    try{return resolve(await realpath(ancestor),...tail);}
    catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      const next=dirname(ancestor);if(next===ancestor)throw new Error('The manifest destination is unavailable.');
      tail.unshift(basename(ancestor));ancestor=next;
    }
  }
}

export async function createPrReviewManifest(projects:ApprovedRepository[],destination:string,options?:{overwrite?:boolean}):Promise<void>{
  if(!Array.isArray(projects)||!projects.length||projects.length>20)throw new Error('Choose one to twenty registered repository profiles.');
  if(new Set(projects.map(project=>project.profile.id)).size!==projects.length)throw new Error('Registered profile IDs must be distinct without duplicates.');
  if(typeof destination!=='string'||!destination.trim()||/[\x00-\x1f\x7f]/.test(destination))throw new Error('Choose a valid external manifest destination.');
  if(options!==undefined&&(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(key=>key!=='overwrite')||options.overwrite!==undefined&&typeof options.overwrite!=='boolean'))throw new Error('Choose an explicit boolean overwrite option.');
  const profiles:PrManifestConfig[]=projects.map(project=>{
    const profile=project.profile;
    if(!/^[-a-z0-9]{1,64}$/.test(profile.id)||!Number.isSafeInteger(profile.budgets.wallTimeMs)||profile.budgets.wallTimeMs<1000
      ||!Number.isSafeInteger(profile.budgets.commandTimeMs)||profile.budgets.commandTimeMs<100||profile.budgets.commandTimeMs>120_000)throw new Error('Registered profiles need valid PR execution budgets.');
    if(!safePath(profile.acceptance.entry))throw new Error('The external acceptance entry must be a relative file.');
    const checks:PrCheck[]=[{id:'frozen-business',category:'business',argv:['node','/checks/'+profile.acceptance.entry,'/tmp/work'],format:'assertions',timeoutMs:profile.budgets.commandTimeMs,repeats:2}];
    for(const name of ['unit','typecheck','build'] as const){
      const check=profile.checks.find(check=>check.name===name)!;
      if(!check||check.cwd!==undefined&&check.cwd!=='.'&&!safePath(check.cwd))throw new Error('Registered checks require a portable working directory.');
      checks.push({id:'project-'+name,category:name==='unit'?'regression':'release',argv:portable(check.argv),format:'exit',timeoutMs:profile.budgets.commandTimeMs,repeats:2,...check.cwd?{cwd:check.cwd}:{}});
    }
    return {profileId:profile.id,checksDirectory:profile.acceptance.directory,seed:42,maxDurationMs:Math.min(profile.budgets.wallTimeMs,900_000),checks};
  });
  const content=JSON.stringify({version:1,profiles},null,2)+'\n';
  if(containsCredential(content))throw new Error('Remove credentials from registered PR review inputs.');
  if(Buffer.byteLength(content)>128_000)throw new Error('The generated PR manifest exceeds its size budget.');
  const roots=await Promise.all(projects.map(project=>realpath(project.profile.repository.path)));
  const outside=(path:string)=>{if(roots.some(root=>path===root||path.startsWith(root+sep)))throw new Error('The PR manifest must stay outside every reviewed repository.');};
  const path=await canonicalDestination(resolve(destination));outside(path);
  const previous=await lstat(path).catch(error=>{if(error.code==='ENOENT')return undefined;throw error;});
  if(previous&&(!previous.isFile()||previous.isSymbolicLink()))throw new Error('The manifest destination must be a regular file without symlinks.');
  await mkdir(dirname(path),{recursive:true,mode:0o700});
  const parent=await realpath(dirname(path));outside(parent);
  if(resolve(parent,basename(path))!==path)throw new Error('The manifest destination changed while being prepared.');
  const temporary=resolve(parent,'.fixduel-manifest-'+randomUUID()+'.tmp');
  try{
    await writeFile(temporary,content,{flag:'wx',mode:0o600});
    if(options?.overwrite)await rename(temporary,path);
    else await link(temporary,path);
  }catch(error){
    if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('The PR review manifest already exists. Pass --overwrite to replace it.');
    throw error;
  }finally{await rm(temporary,{force:true});}
}

