import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {digest,redactPrivateText} from '../core/policy';
import type {Store} from '../core/store';
import type {ApprovedRepository} from './catalog';
import {reviewFingerprint,validateIdentity} from './review-policy';
import type {ReviewIdentity} from './review-types';
import type {PrJob,PrJobResult} from './pr-job-types';

export const PR_JOB_LEASE_MS=30_000;
export const PR_JOB_MAX_ATTEMPTS=3;

export class PrJobError extends Error {
  constructor(public status:number,message:string){super(message);}
}

type Project=ApprovedRepository;
const read=(row:Record<string,unknown>|undefined):PrJob|undefined=>row?JSON.parse(String(row.data)) as PrJob:undefined;
function time(now:number){
  if(!Number.isSafeInteger(now)||now<0||now>8_640_000_000_000_000-60_000)throw new PrJobError(400,'Choose a valid job time.');
  return new Date(now).toISOString();
}
function retained(value:string,project:Project,size:number){
  return redactPrivateText(value,[project.profile.repository.path,project.profile.acceptance.directory])
    .replace(/\b(?:[a-z0-9_]*token|password|secret|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,'[redacted]')
    .replace(/([a-z]+:\/\/)[^\s/]+@/gi,'$1[redacted]@')
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,size);
}
function database<T>(store:Store,project:Project,write:boolean,work:(db:DatabaseSync,scope:string)=>T):T{
  const db=new DatabaseSync(store.path),scope=digest(JSON.stringify([project.profile.id,project.profile.repository.path]));
  try{
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS pr_jobs(
        id TEXT PRIMARY KEY,scope TEXT NOT NULL,fingerprint TEXT NOT NULL,data TEXT NOT NULL,
        UNIQUE(scope,fingerprint)
      )`);
    if(!write)return work(db,scope);
    db.exec('BEGIN IMMEDIATE');
    try{const result=work(db,scope);db.exec('COMMIT');return result;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }finally{db.close();}
}
function observations(db:DatabaseSync,scope:string){
  return db.prepare('SELECT rowid AS legacy_order,data FROM pr_jobs WHERE scope=? ORDER BY rowid ASC').all(scope)
    .map(row=>{const job=read(row)!;return {job,order:job.observation??Number(row.legacy_order),legacy:Number(row.legacy_order)};})
    .sort((a,b)=>a.order-b.order||a.legacy-b.legacy);
}
function jobs(db:DatabaseSync,scope:string):PrJob[]{
  return observations(db,scope).map(item=>item.job);
}
function nextObservation(db:DatabaseSync,scope:string){
  const next=(observations(db,scope).at(-1)?.order??0)+1;
  if(!Number.isSafeInteger(next))throw new PrJobError(500,'The PR observation sequence exceeded its supported range.');
  return next;
}
function find(db:DatabaseSync,scope:string,id:string){return read(db.prepare('SELECT data FROM pr_jobs WHERE scope=? AND id=?').get(scope,id));}
function save(db:DatabaseSync,scope:string,job:PrJob){db.prepare('UPDATE pr_jobs SET data=? WHERE scope=? AND id=?').run(JSON.stringify(job),scope,job.id);}
function backoff(attempts:number){return Math.min(60_000,5_000*2**Math.max(0,attempts-1));}
function owned(job:PrJob|undefined,token:string,now:number):job is PrJob {
  return !!job&&job.status==='running'&&!!job.lease&&job.lease.token===token&&job.lease.expiresAt>now;
}
function recover(db:DatabaseSync,scope:string,now:number){
  const updatedAt=time(now);let recovered=0;
  for(const job of jobs(db,scope)){
    if(job.status!=='running'||!job.lease||job.lease.expiresAt>now)continue;
    delete job.lease;job.updatedAt=updatedAt;
    if(job.attempts<PR_JOB_MAX_ATTEMPTS){
      job.status='queued';job.retryAt=now+backoff(job.attempts);
      job.error='The worker lease expired. A bounded retry is queued.';
    }else{
      job.status='incomplete';delete job.retryAt;
      job.error='The worker lease expired after three attempts. The review is incomplete.';
    }
    save(db,scope,job);recovered++;
  }
  return recovered;
}

/** A repeated event preserves its original job, while a new identity retires active older work. */
export function enqueuePrJob(store:Store,project:Project,identity:ReviewIdentity,title:string):PrJob {
  const approved=validateIdentity(identity);
  if(approved.repository!==project.summary.github?.repo.toLowerCase()||approved.configurationHash!==project.summary.configurationHash)
    throw new PrJobError(409,'The pull request repository or approved configuration changed.');
  if(typeof title!=='string'||title.length>4000)throw new PrJobError(400,'Write a bounded pull request title.');
  const safeTitle=retained(title,project,200);
  if(!safeTitle)throw new PrJobError(400,'Write a pull request title.');
  const fingerprint=reviewFingerprint(approved),now=Date.now();
  return database(store,project,true,(db,scope)=>{
    const existing=read(db.prepare('SELECT data FROM pr_jobs WHERE scope=? AND fingerprint=?').get(scope,fingerprint));
    const all=jobs(db,scope),current=all.filter(job=>job.identity.repository===approved.repository&&job.identity.pull===approved.pull).at(-1);
    if(existing&&current?.id===existing.id)return existing;
    const createdAt=time(now);
    const observation=nextObservation(db,scope);
    for(const prior of all)if(prior.id!==existing?.id&&prior.identity.repository===approved.repository&&prior.identity.pull===approved.pull&&(prior.status==='queued'||prior.status==='running')){
      prior.status='superseded';prior.updatedAt=createdAt;delete prior.lease;delete prior.retryAt;
      save(db,scope,prior);
    }
    if(existing){
      existing.observation=observation;
      if(existing.status==='superseded'){
        existing.updatedAt=createdAt;delete existing.lease;delete existing.retryAt;
        if(existing.attempts<PR_JOB_MAX_ATTEMPTS){existing.status='queued';delete existing.error;}
        else{existing.status='incomplete';existing.error='The current PR identity reached its three-attempt limit.';}
      }
      save(db,scope,existing);return existing;
    }
    const job:PrJob={id:randomUUID(),profileId:project.profile.id,identity:approved,title:safeTitle,fingerprint,status:'queued',attempts:0,createdAt,updatedAt:createdAt,observation};
    db.prepare('INSERT INTO pr_jobs(id,scope,fingerprint,data) VALUES(?,?,?,?)').run(job.id,scope,fingerprint,JSON.stringify(job));
    return job;
  });
}

export function listPrJobs(store:Store,project:Project):PrJob[]{
  return database(store,project,false,(db,scope)=>jobs(db,scope).reverse());
}

/** SQLite admits one worker per project. The returned token is required for every later write. */
export function claimPrJob(store:Store,project:Project,now=Date.now()):{job:PrJob;token:string}|undefined {
  const updatedAt=time(now);
  return database(store,project,true,(db,scope)=>{
    recover(db,scope,now);
    const all=jobs(db,scope);
    if(all.some(job=>job.status==='running'))return;
    const job=all.find(job=>job.status==='queued'&&(job.retryAt===undefined||job.retryAt<=now));
    if(!job)return;
    if(job.attempts>=PR_JOB_MAX_ATTEMPTS){
      job.status='incomplete';job.updatedAt=updatedAt;job.error='The review reached its three-attempt limit.';delete job.retryAt;
      save(db,scope,job);return;
    }
    const token=randomUUID();
    job.status='running';job.attempts++;job.updatedAt=updatedAt;job.lease={token,expiresAt:now+PR_JOB_LEASE_MS};
    delete job.retryAt;delete job.error;
    save(db,scope,job);return {job,token};
  });
}

export function heartbeatPrJob(store:Store,project:Project,id:string,token:string,now=Date.now()):boolean {
  const updatedAt=time(now);
  if(typeof id!=='string'||typeof token!=='string')return false;
  return database(store,project,true,(db,scope)=>{
    const job=find(db,scope,id);
    if(!owned(job,token,now))return false;
    job.lease={token,expiresAt:now+PR_JOB_LEASE_MS};job.updatedAt=updatedAt;save(db,scope,job);return true;
  });
}

export function finishPrJob(store:Store,project:Project,id:string,token:string,result:PrJobResult,now=Date.now()):boolean {
  const updatedAt=time(now);
  if(!result||typeof result!=='object'||Array.isArray(result)||Object.keys(result).some(key=>!['status','reportId','error'].includes(key))||
    !['completed','incomplete','failed'].includes(result.status)||
    result.reportId!==undefined&&(typeof result.reportId!=='string'||!/^[-a-zA-Z0-9]{1,100}$/.test(result.reportId))||
    result.error!==undefined&&(typeof result.error!=='string'||result.error.length>8000))throw new PrJobError(400,'Choose a valid job result.');
  if(typeof id!=='string'||typeof token!=='string')return false;
  return database(store,project,true,(db,scope)=>{
    const job=find(db,scope,id);
    if(!owned(job,token,now))return false;
    job.status=result.status;job.updatedAt=updatedAt;delete job.lease;delete job.retryAt;
    if(result.reportId!==undefined)job.reportId=result.reportId;
    const error=result.error===undefined?undefined:retained(result.error,project,1800);
    if(error)job.error=error;else delete job.error;
    save(db,scope,job);return true;
  });
}

export function cancelPrJob(store:Store,project:Project,id:string,reason:'owner'|'closed'='owner'):void {
  if(typeof id!=='string'||!['owner','closed'].includes(reason))throw new PrJobError(400,'Choose a valid PR job and cancellation reason.');
  database(store,project,true,(db,scope)=>{
    const job=find(db,scope,id);
    if(!job)throw new PrJobError(404,'PR job not found in this repository.');
    if(job.status!=='queued'&&job.status!=='running'&&!(job.status==='cancelled'&&job.cancelReason==='closed'&&reason==='owner'))return;
    job.status='cancelled';job.cancelReason=reason;job.updatedAt=time(Date.now());delete job.lease;delete job.retryAt;
    save(db,scope,job);
  });
}

/** Reopening a pull request must preserve a deliberate owner cancellation. */
export function reopenClosedPrJob(store:Store,project:Project,id:string):PrJob {
  if(typeof id!=='string')throw new PrJobError(400,'Choose a valid PR job.');
  return database(store,project,true,(db,scope)=>{
    const job=find(db,scope,id);
    if(!job)throw new PrJobError(404,'PR job not found in this repository.');
    if(job.status!=='cancelled'||job.cancelReason!=='closed')throw new PrJobError(409,'Only a job cancelled because its PR closed can reopen.');
    if(job.identity.configurationHash!==project.summary.configurationHash||job.identity.repository!==project.summary.github?.repo.toLowerCase())
      throw new PrJobError(409,'The approved repository configuration changed. Enqueue the current identity.');
    const all=jobs(db,scope),current=all.filter(candidate=>candidate.identity.repository===job.identity.repository&&candidate.identity.pull===job.identity.pull).at(-1);
    if(current?.id!==job.id)job.observation=nextObservation(db,scope);
    job.updatedAt=time(Date.now());delete job.cancelReason;delete job.lease;delete job.retryAt;
    if(job.attempts>=PR_JOB_MAX_ATTEMPTS){
      job.status='incomplete';job.error='The review reached its three-attempt limit before the PR reopened.';
    }else{
      for(const prior of all)if(prior.id!==job.id&&prior.identity.repository===job.identity.repository&&prior.identity.pull===job.identity.pull&&(prior.status==='queued'||prior.status==='running')){
        prior.status='superseded';prior.updatedAt=job.updatedAt;delete prior.lease;delete prior.retryAt;save(db,scope,prior);
      }
      job.status='queued';delete job.error;
    }
    save(db,scope,job);return job;
  });
}

export function retryPrJob(store:Store,project:Project,id:string,now=Date.now()):PrJob {
  const updatedAt=time(now);
  if(typeof id!=='string')throw new PrJobError(400,'Choose a valid PR job.');
  return database(store,project,true,(db,scope)=>{
    const job=find(db,scope,id);
    if(!job)throw new PrJobError(404,'PR job not found in this repository.');
    if(job.status!=='failed'&&job.status!=='incomplete')throw new PrJobError(409,'Only failed or incomplete jobs can be retried.');
    if(job.attempts>=PR_JOB_MAX_ATTEMPTS)throw new PrJobError(409,'This review has reached its three-attempt limit.');
    const all=jobs(db,scope),index=all.findIndex(candidate=>candidate.id===id);
    if(all.slice(index+1).some(candidate=>candidate.identity.repository===job.identity.repository&&candidate.identity.pull===job.identity.pull))
      throw new PrJobError(409,'A newer PR identity supersedes this review.');
    if(job.identity.configurationHash!==project.summary.configurationHash||job.identity.repository!==project.summary.github?.repo.toLowerCase())
      throw new PrJobError(409,'The approved repository configuration changed. Enqueue the current identity.');
    job.status='queued';job.updatedAt=updatedAt;job.retryAt=now+backoff(job.attempts);
    delete job.lease;delete job.error;delete job.reportId;
    save(db,scope,job);return job;
  });
}

export function recoverExpiredPrJobs(store:Store,project:Project,now=Date.now()):number {
  time(now);
  return database(store,project,true,(db,scope)=>recover(db,scope,now));
}
