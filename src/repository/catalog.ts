import {readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {loadProfile,type RepoProfile} from './profile';
import {suiteDigest} from './acceptance';
import {digest} from '../core/policy';

export interface RepositorySummary {
  execution?:'local'|'sprites';
  id:string;name:string;revision:string;criteria:string[];allowedPaths:string[];protectedPaths:string[];
  checks:string[];budgets:RepoProfile['budgets'];configurationHash:string;suiteHash:string;
  github?:{repo:string;base:string};
}
export interface ApprovedRepository {summary:RepositorySummary;profile:RepoProfile}

export async function approvedRepositories():Promise<ApprovedRepository[]> {
  const file=process.env.PROOF_REPOSITORY_PROFILES;
  if(!file)return [];
  const content=await readFile(resolve(/*turbopackIgnore: true*/ file),'utf8');
  return parseRepositoryCatalog(content,file);
}
export async function parseRepositoryCatalog(content:string,file:string):Promise<ApprovedRepository[]> {
  if(Buffer.byteLength(content)>128_000)throw new Error('Repository catalog exceeds its size limit.');
  const entries=JSON.parse(content);
  if(!Array.isArray(entries)||entries.length>20)throw new Error('Repository catalog must contain at most 20 registrations.');
  const registrations:ApprovedRepository[]=[];
  for(const entry of entries){
    if(!entry||typeof entry.name!=='string'||!entry.name.trim()||entry.name.length>120||typeof entry.profile!=='string'||!Array.isArray(entry.criteria)||!entry.criteria.length||entry.criteria.length>20||entry.criteria.some((c:unknown)=>typeof c!=='string'||!c.trim()||c.length>500))throw new Error('Invalid approved repository registration.');
    if(entry.github&&(!/^[-\w.]+\/[-\w.]+$/.test(entry.github.repo)||typeof entry.github.base!=='string'||!entry.github.base||entry.github.base.length>200))throw new Error('Invalid registered GitHub destination.');
    const profile=await loadProfile(resolve(dirname(resolve(file)),entry.profile));
    if(registrations.some(r=>r.profile.id===profile.id))throw new Error('Approved repository IDs must be unique.');
    const suiteHash=await suiteDigest(profile.acceptance.directory);
    const github=entry.github?{repo:entry.github.repo,base:entry.github.base}:undefined;
    if(entry.execution!==undefined&&!['local','sprites'].includes(entry.execution))throw new Error('Invalid repository execution backend.');
    const execution=entry.execution??'local';
    // Preserve the approval digest for previously registered local profiles.
    const configurationHash=digest(JSON.stringify({profile,name:entry.name,criteria:entry.criteria,suiteHash,github,...execution==='sprites'?{execution}:{}}));
    registrations.push({profile,summary:{execution,id:profile.id,name:entry.name,revision:profile.repository.revision,criteria:[...entry.criteria],allowedPaths:[...profile.allowedPaths],protectedPaths:[...profile.protectedPaths],checks:profile.checks.map(c=>c.name),budgets:{...profile.budgets},configurationHash,suiteHash,github}});
  }
  return registrations;
}
export function repositorySummary(registration:ApprovedRepository):RepositorySummary{return structuredClone(registration.summary);}
export async function requireApprovedRepository(id:unknown):Promise<ApprovedRepository>{
  if(typeof id!=='string')throw new Error('Choose an approved repository.');
  const found=(await approvedRepositories()).find(r=>r.profile.id===id);
  if(!found)throw new Error('Repository is not in the approved catalog.');
  return found;
}
