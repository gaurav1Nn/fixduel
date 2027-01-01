import type {ApprovedRepository} from './catalog';
import type {DiscoveredSkill,SkillSnapshot} from './skill-types';
import type {Store} from '../core/store';
import {readdir,realpath,open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,isAbsolute,basename,relative,sep} from 'node:path';
import {digest,containsCredential} from '../core/policy';
import {DatabaseSync} from 'node:sqlite';

export class SkillError extends Error {
  constructor(public status:number,message:string){super(message);}
}
const MAX_PROMPT_BYTES=65_536;
const invalid=(message='Choose a valid skill snapshot.')=>new SkillError(400,message);
function validate(skill:DiscoveredSkill){
  if(!skill||typeof skill!=='object'||Array.isArray(skill)||Object.keys(skill).sort().join(',')!=='content,description,id,name,origins')throw invalid();
  if(typeof skill.content!=='string'||!skill.content.trim()||Buffer.byteLength(skill.content)>MAX_PROMPT_BYTES||skill.content.includes('\0')||containsCredential(skill.content))throw invalid('Skill prompts must be bounded text without credentials.');
  const {name,description}=metadata(skill.content);
  if(typeof skill.id!=='string'||skill.id!==digest(skill.content)||!/^[a-f0-9]{64}$/.test(skill.id)
    ||typeof skill.name!=='string'||name!==skill.name||!name||name.length>120||/[\x00-\x1f\x7f]/.test(name)
    ||typeof skill.description!=='string'||description!==skill.description||!description||description.length>2000)throw invalid('Skill content and metadata must match the snapshot.');
  if(!Array.isArray(skill.origins)||!skill.origins.length||skill.origins.length>800||skill.origins.some(origin=>typeof origin!=='string'||!isAbsolute(origin)||origin.length>2048||origin.includes('\0')||basename(origin)!=='SKILL.md'||containsCredential(origin)))throw invalid('Choose skill files in approved directories.');
}

function metadata(content:string){
  const front=content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]??'';
  const scalar=(value:string)=>value.trim().replace(/^(['"])([\s\S]*)\1$/,'$2');
  const name=scalar(front.match(/^name:[ \t]*(.*)$/m)?.[1]??'');
  const descriptionMatch=front.match(/^description:[ \t]*(.*)(?:\r?\n((?:[ \t]+[^\r\n]*(?:\r?\n|$))*))?/m);
  const description=scalar([descriptionMatch?.[1]?.replace(/^[>|][-+]?$/,''),descriptionMatch?.[2]].filter(Boolean).join(' ').replace(/\s+/g,' '));
  return {name,description};
}

export async function discoverSkills(project:ApprovedRepository,roots?:string[]):Promise<DiscoveredSkill[]>{
  const found=new Map<string,DiscoveredSkill>();
  let configured:unknown=roots;
  if(configured===undefined&&process.env.PROOF_REVIEW_SKILL_ROOTS!==undefined){
    try{configured=JSON.parse(process.env.PROOF_REVIEW_SKILL_ROOTS);}catch{throw invalid('Configured skill roots must be a JSON array of directories.');}
  }
  if(configured!==undefined&&(!Array.isArray(configured)||!configured.length||configured.length>8||configured.some(root=>typeof root!=='string'||!isAbsolute(root)||root.length>2048||root.includes('\0'))))throw invalid('Configure one to eight absolute skill directories.');
  const selected=configured??[join(project.profile.repository.path,'.agents/skills'),join(project.profile.repository.path,'.claude/skills')];
  const approved:{origin:string;canonical:string}[]=[];
  for(const root of selected as string[]){
    try{approved.push({origin:root,canonical:await realpath(root)});}
    catch(error){if(configured===undefined&&(error as NodeJS.ErrnoException).code==='ENOENT')continue;throw invalid('A configured skill directory is unavailable.');}
  }
  for(const root of approved){
    const children=await readdir(root.canonical,{withFileTypes:true}).catch(()=>{throw invalid('A configured skill directory is unavailable.');});
    if(children.length>100)throw invalid('A skill directory exceeds its 100-entry limit.');
    for(const child of children.sort((a,b)=>a.name.localeCompare(b.name))){
      if(!child.isDirectory()&&!child.isSymbolicLink())continue;
      const origin=join(root.origin,child.name,'SKILL.md');
      let canonical:string;
      try{canonical=await realpath(origin);}
      catch(error){if(['ENOENT','ENOTDIR'].includes((error as NodeJS.ErrnoException).code??''))continue;throw invalid('A skill file is unavailable.');}
      if(!approved.some(allowed=>{const part=relative(allowed.canonical,canonical);return part!==''&&!part.startsWith('..'+sep)&&part!=='..'&&!isAbsolute(part);}))throw invalid('A skill file points outside the approved directories.');
      const handle=await open(canonical,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      let content:string;
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size>MAX_PROMPT_BYTES)throw invalid('Skill prompt exceeds its size limit or is not a regular file.');
        const buffer=Buffer.alloc(MAX_PROMPT_BYTES+1);let size=0;
        while(size<buffer.length){const read=await handle.read(buffer,size,buffer.length-size,size);if(!read.bytesRead)break;size+=read.bytesRead;}
        if(size>MAX_PROMPT_BYTES)throw invalid('Skill prompt exceeds its size limit.');
        try{content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer.subarray(0,size));}
        catch{throw invalid('Skill prompts must contain valid UTF-8 text.');}
      }finally{await handle.close();}
      const id=digest(content),known=found.get(id);
      if(known){if(!known.origins.includes(origin))known.origins.push(origin);known.origins.sort();continue;}
      const skill={id,...metadata(content),content,origins:[origin]};validate(skill);
      found.set(id,skill);
    }
  }
  return [...found.values()];
}
function withSkills<T>(store:Store,project:ApprovedRepository,work:(db:DatabaseSync,scope:string)=>T):T {
  const db=new DatabaseSync(store.path),scope=digest(JSON.stringify([project.profile.id,project.profile.repository.path]));
  try{
    db.exec(`PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS review_skills (
      scope TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(scope,id)
    )`);
    return work(db,scope);
  }finally{db.close();}
}
export function listSkills(store:Store,project:ApprovedRepository):SkillSnapshot[]{
  return withSkills(store,project,(db,scope)=>db.prepare('SELECT data,approved FROM review_skills WHERE scope=? ORDER BY rowid DESC').all(scope)
    .map(row=>({...JSON.parse(String(row.data)),approved:row.approved===1}) as SkillSnapshot));
}
export function importSkill(store:Store,project:ApprovedRepository,skill:DiscoveredSkill):SkillSnapshot {
  validate(skill);
  const snapshot:SkillSnapshot={...skill,origins:[...skill.origins],approved:false,importedAt:new Date().toISOString()};
  withSkills(store,project,(db,scope)=>db.prepare('INSERT OR IGNORE INTO review_skills(scope,id,data) VALUES(?,?,?)').run(scope,skill.id,JSON.stringify(snapshot)));
  return listSkills(store,project).find(item=>item.id===skill.id)!;
}
export function approveSkill(store:Store,project:ApprovedRepository,id:string,approved:boolean):void {
  if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||typeof approved!=='boolean')throw invalid('Choose an imported skill and approval state.');
  withSkills(store,project,(db,scope)=>{
    const result=db.prepare('UPDATE review_skills SET approved=? WHERE scope=? AND id=?').run(approved?1:0,scope,id);
    if(!result.changes)throw new SkillError(404,'Skill not found in this repository.');
  });
}
export function approvedSkills(store:Store,project:ApprovedRepository):SkillSnapshot[]{return listSkills(store,project).filter(skill=>skill.approved);}
