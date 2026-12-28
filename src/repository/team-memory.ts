import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {digest,redactPrivateText} from '../core/policy';
import type {Store} from '../core/store';
import type {ApprovedRepository} from './catalog';

type Project = ApprovedRepository;
const labels = {convention:'Convention', decision:'Decision', problem:'Recurring problem'};
export type NoteKind = keyof typeof labels;
export interface ProjectNote {
  id:string;
  kind:NoteKind;
  text:string;
  version:number;
}
export interface MemorySnapshot {
  profileId:string;
  configurationHash:string;
  notes:ProjectNote[];
  recurring:{name:string;revisions:number}[];
}

export class MemoryError extends Error {
  constructor(public status:number,message:string){super(message);}
}

function withProjectDatabase<T>(store:Store,project:Project,work:(db:DatabaseSync,scope:string)=>T):T {
  // loadProfile already resolves the source through realpath. A new revision at the
  // same location retains context, while a different checkout starts empty.
  const scope=digest(JSON.stringify([project.profile.id,project.profile.repository.path]));
  const db=new DatabaseSync(store.path);
  try{
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS project_notes (
        scope TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL,
        text TEXT NOT NULL, version INTEGER NOT NULL,
        PRIMARY KEY(scope,id)
      )`);
    return work(db,scope);
  }finally{db.close();}
}

function scrub(value:string,project:Project){
  return redactPrivateText(value,[project.profile.repository.path,project.profile.acceptance.directory])
    .replace(/\b(?:[a-z0-9_]*token|password|secret|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,'[redacted]')
    .replace(/([a-z]+:\/\/)[^\s/]+@/gi,'$1[redacted]@')
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
}

function notes(db:DatabaseSync,scope:string,project:Project):ProjectNote[]{
  const rows=db.prepare('SELECT id, kind, text, version FROM project_notes WHERE scope=? ORDER BY rowid DESC LIMIT 10').all(scope);
  return rows.map(row=>({
    id:String(row.id),kind:row.kind as NoteKind,version:Number(row.version),
    text:scrub(String(row.text),project).slice(0,300),
  }));
}

// Snapshots include only explicitly saved notes. Repeated failures are observations
// shown in the inbox and become model context only after a deliberate owner action.
export function memoryContext(store:Store,registration:ApprovedRepository):string[]{
  return withProjectDatabase(store,registration,(db,scope)=>
    notes(db,scope,registration).map(note=>labels[note.kind]+' · '+note.text));
}

function recurring(db:DatabaseSync,project:Project):MemorySnapshot['recurring']{
  const rows=db.prepare(`WITH history AS (
    SELECT json_extract(data,'$.repository.revision') AS revision,
           json_extract(data,'$.baseline.checks') AS checks
    FROM runs
    WHERE json_extract(data,'$.repository.id')=?
      AND json_extract(data,'$.repositoryProfile.repository.path')=?
      AND json_extract(data,'$.status') IN ('ready','failed','published','checked')
      AND json_extract(data,'$.baseline.checks') IS NOT NULL
    ORDER BY rowid DESC LIMIT 40
  )
  SELECT json_extract(c.value,'$.name') AS name, count(DISTINCT h.revision) AS revisions
  FROM history h, json_each(h.checks) c
  WHERE json_extract(c.value,'$.passed')=0
    AND json_extract(c.value,'$.id') NOT LIKE 'qa-%'
    AND json_extract(c.value,'$.id') NOT LIKE 'memory-%'
    AND json_extract(c.value,'$.id')!='report-case'
  GROUP BY json_extract(c.value,'$.id'), json_extract(c.value,'$.name')
  HAVING count(DISTINCT h.revision)>1
  ORDER BY revisions DESC, name LIMIT 5`).all(project.profile.id,project.profile.repository.path);
  return rows.map(row=>({name:scrub(String(row.name),project).slice(0,200),revisions:Number(row.revisions)}));
}

export function projectMemory(store:Store,project:Project):MemorySnapshot {
  return withProjectDatabase(store,project,(db,scope)=>({
    profileId:project.profile.id,configurationHash:project.summary.configurationHash,
    notes:notes(db,scope,project),recurring:recurring(db,project),
  }));
}

export function changeMemory(store:Store,project:Project,values:Record<string,unknown>) {
  const {action,id,version,kind,text,configurationHash}=values;
  const fields=['profileId','configurationHash','action'];
  if(action!=='add')fields.push('id','version');
  if(action!=='delete')fields.push('kind','text');
  if((action!=='add'&&action!=='update'&&action!=='delete')||
    fields.length!==Object.keys(values).length||!fields.every(field=>Object.hasOwn(values,field))||
    values.profileId!==project.profile.id)throw new MemoryError(400,'Choose a valid memory action.');
  if(configurationHash!==project.summary.configurationHash)throw new MemoryError(409,'The repository changed. Reload before saving.');
  if(action!=='add'&&(typeof id!=='string'||id.length!==36||typeof version!=='number'||!Number.isSafeInteger(version)||version<1))
    throw new MemoryError(400,'Choose an existing note.');
  const safe=typeof text==='string'?scrub(text,project):'';
  if(action!=='delete'&&(typeof text!=='string'||text.length>300||!safe||safe.length>300||typeof kind!=='string'||!Object.hasOwn(labels,kind)))
    throw new MemoryError(400,'Choose a category and write a note of up to 300 characters.');

  withProjectDatabase(store,project,(db,scope)=>{
    db.exec('BEGIN IMMEDIATE');
    try{
      if(action==='add'){
        const count=db.prepare('SELECT count(*) AS n FROM project_notes WHERE scope=?').get(scope);
        if(Number(count?.n)>=10)throw new MemoryError(409,'All 10 notes are in use. Edit or remove one before adding another.');
        db.prepare('INSERT INTO project_notes(scope,id,kind,text,version) VALUES(?,?,?,?,1)').run(scope,randomUUID(),String(kind),safe);
      }else{
        const result=action==='update'
          ? db.prepare('UPDATE project_notes SET kind=?, text=?, version=version+1 WHERE scope=? AND id=? AND version=?').run(String(kind),safe,scope,String(id),Number(version))
          : db.prepare('DELETE FROM project_notes WHERE scope=? AND id=? AND version=?').run(scope,String(id),Number(version));
        if(!result.changes)throw new MemoryError(409,'This note changed in another session. Reload before editing.');
      }
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  });
}
