import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {digest,redactPrivateText} from '../core/policy';
import type {Store} from '../core/store';
import type {ApprovedRepository} from './catalog';
import type {PatternCheck} from './bug-pattern-types';
import {approvedSkills,listSkills} from './skill-library';
import {assessReview,defaultPolicy,reviewFingerprint} from './review-policy';
import {memoryContext} from './team-memory';
import type {ReviewEvidence,ReviewIdentity} from './review-types';
import type {PullReview,ReviewPage,SavedReviewPolicy} from './pr-review-types';
import type {ReviewIdentity as ExecutionIdentity} from './review-types';
import type {PrCheckRun} from './pr-execution-types';
import {listPrJobs} from './pr-jobs';
import type {PrJob} from './pr-job-types';

export class ReviewError extends Error {
  constructor(public status:number,message:string){super(message);}
}
type Project=ApprovedRepository;
function database<T>(store:Store,project:Project,work:(db:DatabaseSync,scope:string)=>T):T{
  const db=new DatabaseSync(store.path),scope=digest(JSON.stringify([project.profile.id,project.profile.repository.path]));
  try{
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS pr_review_policies(scope TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pr_reviews(id TEXT PRIMARY KEY,scope TEXT NOT NULL,fingerprint TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(scope,fingerprint))`);
    return work(db,scope);
  }finally{db.close();}
}
function storedPolicy(db:DatabaseSync,scope:string):SavedReviewPolicy|undefined{
  const row=db.prepare('SELECT data FROM pr_review_policies WHERE scope=?').get(scope);
  return row?JSON.parse(String(row.data)):undefined;
}
function context(store:Store,project:Project,saved?:SavedReviewPolicy){
  if(!saved||saved.configurationHash!==project.summary.configurationHash)return;
  const available=approvedSkills(store,project),skills=saved.policy.skillIds.map(id=>available.find(skill=>skill.id===id));
  if(skills.some(skill=>!skill))return;
  return {
    policyHash:digest(JSON.stringify({saved,notes:memoryContext(store,project)})),
    skillsHash:digest(JSON.stringify(skills.map(skill=>({id:skill!.id,content:skill!.content})))),
  };
}
export function currentReviewContext(store:Store,project:Project){
  const saved=database(store,project,storedPolicy),current=context(store,project,saved);
  return saved&&current?{saved,...current}:undefined;
}

export function saveReviewPolicy(store:Store,project:Project,skillIds:unknown,version:unknown,configurationHash:unknown):SavedReviewPolicy{
  if(configurationHash!==project.summary.configurationHash)throw new ReviewError(409,'The repository changed. Reload before saving.');
  if(!Number.isSafeInteger(version)||Number(version)<0)throw new ReviewError(400,'Choose the current policy version.');
  if(!Array.isArray(skillIds)||!skillIds.length||skillIds.length>64||skillIds.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))||new Set(skillIds).size!==skillIds.length)
    throw new ReviewError(400,'Select at least one approved skill version.');
  const approved=new Set(approvedSkills(store,project).map(skill=>skill.id));
  if(skillIds.some(id=>!approved.has(id)))throw new ReviewError(409,'Approve every selected skill before saving the policy.');
  return database(store,project,(db,scope)=>{
    db.exec('BEGIN IMMEDIATE');
    try{
      const previous=storedPolicy(db,scope);
      if((previous?.version??0)!==version)throw new ReviewError(409,'The policy changed in another session. Reload before saving.');
      const saved:SavedReviewPolicy={version:Number(version)+1,configurationHash:project.summary.configurationHash,policy:defaultPolicy(skillIds)};
      db.prepare('INSERT INTO pr_review_policies(scope,data) VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET data=excluded.data').run(scope,JSON.stringify(saved));
      db.exec('COMMIT');return saved;
    }catch(error){db.exec('ROLLBACK');throw error;}
  });
}

/** Only coordinator-owned PatternCheck records enter this path. HTTP callers cannot supply evidence. */
export function recordPatternReview(store:Store,project:Project,check:PatternCheck):PullReview|undefined{
  if(check.source.kind!=='pull'||!project.summary.github||check.baseRevision!==project.summary.revision
    ||check.configurationHash!==project.summary.configurationHash
    ||check.source.url.toLowerCase()!==('https://github.com/'+project.summary.github.repo+'/pull/'+check.source.number).toLowerCase())return;
  const source=check.source;
  const saved=database(store,project,storedPolicy),current=context(store,project,saved);
  if(!saved||!current)return;
  const repeat=check.findings.filter(finding=>finding.level==='repeat');
  const clean=(text:string)=>redactPrivateText(text,[project.profile.repository.path,project.profile.acceptance.directory]).slice(0,1500);
  const evidence:ReviewEvidence[]=[{category:'regression',status:repeat.length?'failed':'pending',detail:clean(repeat.length
    ?repeat.map(finding=>finding.title+' — '+(finding.proof??'Saved test fails only on the changed code.')).join('\n')
    :check.tested+' saved cases executed. A full regression suite has not run. '+(check.note??''))}];
  // Bind this limited evidence to its actual source inputs. No simulation dataset or merged tree is claimed.
  const identity:ReviewIdentity={repository:project.summary.github.repo,pull:source.number,base:check.baseRevision,head:source.head,
    configurationHash:project.summary.configurationHash,...current,
    datasetHash:digest(JSON.stringify({scope:'saved-patterns',checkId:check.id,compared:check.compared,tested:check.tested,findings:check.findings,note:check.note??null}))};
  const fingerprint=reviewFingerprint(identity);
  return database(store,project,(db,scope)=>{
    const existing=db.prepare('SELECT data FROM pr_reviews WHERE scope=? AND fingerprint=?').get(scope,fingerprint);
    if(existing)return JSON.parse(String(existing.data)) as PullReview;
    const report:PullReview={id:randomUUID(),at:new Date().toISOString(),checkId:check.id,title:clean(source.title),fingerprint,identity,
      assessment:assessReview(saved.policy,evidence),stale:false,scope:'saved-patterns'};
    db.prepare('INSERT OR IGNORE INTO pr_reviews(id,scope,fingerprint,data) VALUES(?,?,?,?)').run(report.id,scope,fingerprint,JSON.stringify(report));
    return JSON.parse(String(db.prepare('SELECT data FROM pr_reviews WHERE scope=? AND fingerprint=?').get(scope,fingerprint)!.data)) as PullReview;
  });
}

/** Execution evidence is supplied only by the coordinator after its worker has stopped. */
export function recordExecutionReview(store:Store,project:Project,input:{identity:ExecutionIdentity;jobId:string;attempt:number;title:string;evidence:ReviewEvidence[];checks:PrCheckRun[];changedFiles:string[]}):PullReview{
  const current=currentReviewContext(store,project);
  if(!current||input.identity.configurationHash!==project.summary.configurationHash||input.identity.policyHash!==current.policyHash||input.identity.skillsHash!==current.skillsHash
    ||input.identity.repository.toLowerCase()!==project.summary.github?.repo.toLowerCase())throw new ReviewError(409,'The approved PR review inputs changed during execution.');
  const fingerprint=digest(JSON.stringify({source:reviewFingerprint(input.identity),jobId:input.jobId,attempt:input.attempt}));
  return database(store,project,(db,scope)=>{
    const found=db.prepare('SELECT data FROM pr_reviews WHERE scope=? AND fingerprint=?').get(scope,fingerprint);
    if(found)return JSON.parse(String(found.data)) as PullReview;
    const report:PullReview={id:randomUUID(),at:new Date().toISOString(),checkId:input.jobId,title:redactPrivateText(input.title).slice(0,160),fingerprint,identity:input.identity,
      assessment:assessReview(current.saved.policy,input.evidence),stale:false,scope:'isolated-pr',checks:input.checks,changedFiles:input.changedFiles};
    db.prepare('INSERT INTO pr_reviews(id,scope,fingerprint,data) VALUES(?,?,?,?)').run(report.id,scope,fingerprint,JSON.stringify(report));return report;
  });
}

/** Read job-owned evidence on demand, independent of the dashboard history limit. */
export function withExecutionReports<T>(store:Store,project:Project,work:(load:(job:PrJob)=>{report:PullReview;order:number}|undefined)=>T):T{
  return database(store,project,(db,scope)=>{
    const read=db.prepare('SELECT rowid,data FROM pr_reviews WHERE scope=? AND id=?');
    return work(job=>{
      const row=job.reportId&&read.get(scope,job.reportId);
      if(!row)return;
      const report=JSON.parse(String(row.data)) as PullReview;
      if(report.scope!=='isolated-pr'||report.checkId!==job.id||report.id!==job.reportId||
        reviewFingerprint({...report.identity,merged:undefined})!==job.fingerprint)return;
      return {report,order:Number(row.rowid)};
    });
  });
}

export function reviewPage(store:Store,project:Project):ReviewPage{
  const skills=listSkills(store,project),saved=database(store,project,storedPolicy),current=context(store,project,saved);
  const jobs=listPrJobs(store,project);
  const reports=database(store,project,(db,scope)=>{
    const rows=db.prepare('SELECT data FROM pr_reviews WHERE scope=? ORDER BY rowid DESC LIMIT 100').all(scope);
    const latest=new Map<string,string>();
    const hasChecks=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pattern_checks'").get();
    const heads=new Map<number,string>();
    if(hasChecks)for(const row of db.prepare("SELECT data FROM pattern_checks WHERE scope=? AND json_extract(data,'$.source.kind')='pull' ORDER BY rowid DESC").all(scope)){
      const check=JSON.parse(String(row.data)) as PatternCheck;
      if(check.source.kind==='pull'&&check.configurationHash===project.summary.configurationHash&&check.baseRevision===project.summary.revision
        &&check.source.url.toLowerCase()===('https://github.com/'+project.summary.github?.repo+'/pull/'+check.source.number).toLowerCase()
        &&!heads.has(check.source.number))heads.set(check.source.number,check.source.head);
    }
    return rows.map(row=>{
      const report=JSON.parse(String(row.data)) as PullReview,identity=report.identity;
      const key=report.scope+':'+identity.pull;
      if(!latest.has(key))latest.set(key,report.id);
      const latestJob=jobs.find(job=>job.identity.pull===identity.pull&&job.identity.repository.toLowerCase()===identity.repository.toLowerCase());
      const jobStale=report.scope==='isolated-pr'&&(!latestJob||latestJob.id!==report.checkId||latestJob.reportId!==report.id||!['completed','incomplete','failed'].includes(latestJob.status));
      const stale=!current||identity.configurationHash!==project.summary.configurationHash||identity.policyHash!==current.policyHash||identity.skillsHash!==current.skillsHash
        ||report.scope==='saved-patterns'&&identity.base!==project.summary.revision||identity.repository.toLowerCase()!==project.summary.github?.repo.toLowerCase()
        ||report.scope==='saved-patterns'&&latest.get(key)!==report.id||jobStale||report.scope==='saved-patterns'&&(heads.has(identity.pull)&&heads.get(identity.pull)!==identity.head);
      return {...report,stale};
    });
  });
  return {profileId:project.summary.id,configurationHash:project.summary.configurationHash,skills,policy:saved,policyStale:!!saved&&!current,reports};
}
