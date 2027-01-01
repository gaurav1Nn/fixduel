import {DatabaseSync} from 'node:sqlite';
import {digest} from '../core/policy';
import type {Store} from '../core/store';
import {GitHubClient,getGitHubConfig} from '../core/github';
import {approvedRepositories,type ApprovedRepository} from './catalog';
import {currentReviewContext} from './pr-review';
import {loadPrManifest,executionInputHash} from './pr-manifest';
import {enqueuePrJob,listPrJobs,cancelPrJob,reopenClosedPrJob} from './pr-jobs';

export interface PrAutomationState {enabled:boolean;checkedAt?:string;problem?:string}
export class PrAutomationError extends Error {
  constructor(public status:number,message:string){super(message);}
}
type Project=ApprovedRepository;
type Client=Pick<GitHubClient,'request'>;
const commit=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function database<T>(store:Store,project:Project,work:(db:DatabaseSync,scope:string)=>T):T{
  const db=new DatabaseSync(store.path),scope=digest(JSON.stringify([project.profile.id,project.profile.repository.path]));
  try{
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS pr_automation(
        scope TEXT PRIMARY KEY,repo TEXT NOT NULL,configuration_hash TEXT NOT NULL,checked_at TEXT,problem TEXT
      );
      CREATE TABLE IF NOT EXISTS pr_eligibility(
        scope TEXT PRIMARY KEY,configuration_hash TEXT NOT NULL,job_ids TEXT NOT NULL
      )`);
    return work(db,scope);
  }finally{db.close();}
}

/** Completed jobs remain in history when a PR closes. Only the observed open revisions belong in the Inbox. */
export function eligiblePrJobs(store:Store,project:Project):Set<string>|undefined {
  return database(store,project,(db,scope)=>{
    const row=db.prepare('SELECT job_ids FROM pr_eligibility WHERE scope=? AND configuration_hash=?').get(scope,project.summary.configurationHash);
    return row?new Set<string>(JSON.parse(String(row.job_ids))):undefined;
  });
}

export function prAutomationState(store:Store,project:Project):PrAutomationState {
  return database(store,project,(db,scope)=>{
    const row=db.prepare('SELECT * FROM pr_automation WHERE scope=?').get(scope);
    if(!row)return {enabled:false};
    if(row.repo!==project.summary.github?.repo.toLowerCase()||row.configuration_hash!==project.summary.configurationHash)
      return {enabled:false,problem:'The repository configuration changed. Review the current policy and enable automatic PR reviews again.'};
    return {enabled:true,...row.checked_at?{checkedAt:String(row.checked_at)}:{},...row.problem?{problem:String(row.problem)}:{}};
  });
}

export function configurePrAutomation(store:Store,project:Project,enabled:boolean):void {
  if(typeof enabled!=='boolean')throw new PrAutomationError(400,'Choose whether automatic PR reviews are enabled.');
  if(enabled&&!project.summary.github)throw new PrAutomationError(409,'Register a GitHub destination before enabling PR reviews.');
  if(enabled&&!currentReviewContext(store,project))throw new PrAutomationError(409,'Approve a current review policy and its skills before enabling automatic PR reviews.');
  database(store,project,(db,scope)=>{
    if(!enabled){db.prepare('DELETE FROM pr_automation WHERE scope=?').run(scope);return;}
    db.prepare(`INSERT INTO pr_automation(scope,repo,configuration_hash) VALUES(?,?,?)
      ON CONFLICT(scope) DO UPDATE SET repo=excluded.repo,configuration_hash=excluded.configuration_hash,checked_at=NULL,problem=NULL`)
      .run(scope,project.summary.github!.repo.toLowerCase(),project.summary.configurationHash);
  });
}

function checked(store:Store,project:Project,problem?:string){
  database(store,project,(db,scope)=>db.prepare('UPDATE pr_automation SET checked_at=?,problem=? WHERE scope=? AND repo=? AND configuration_hash=?')
    .run(new Date().toISOString(),problem??null,scope,project.summary.github?.repo.toLowerCase()??'',project.summary.configurationHash));
}

/** Polling only schedules trusted work. The execution coordinator separately validates each live PR. */
export async function pollPrReviewJobs(store:Store,project:Project,client:Client|undefined,signal:AbortSignal,manual=false):Promise<number> {
  if(!manual&&!prAutomationState(store,project).enabled)return 0;
  let count=0;
  const problems:string[]=[],problem=(message:string)=>{if(problems.length<6&&!problems.includes(message))problems.push(message);};
  try{
    signal.throwIfAborted();
    if(!project.summary.github){checked(store,project,'Register a GitHub destination before PR reviews can run.');return 0;}
    if(!client){checked(store,project,'Connect GitHub before automatic PR reviews can run.');return 0;}
    const context=currentReviewContext(store,project);
    if(!context){checked(store,project,'Approve the current review policy and selected skills before automatic PR reviews can run.');return 0;}
    let manifest;
    try{manifest=await loadPrManifest(project);}
    catch{signal.throwIfAborted();checked(store,project,'The trusted PR review manifest could not be loaded. Check its paths and checks.');return 0;}
    if(!manifest){checked(store,project,'Configure a trusted PR review manifest for this repository.');return 0;}
    const fresh=()=>{
      if(!manual&&!prAutomationState(store,project).enabled)return false;
      const latest=currentReviewContext(store,project);
      return latest?.policyHash===context.policyHash&&latest?.skillsHash===context.skillsHash;
    };
    if(!fresh()){checked(store,project,'The policy or skill approvals changed during polling. Retrying with the current inputs.');return 0;}
    const repository=project.summary.github!.repo,base=project.summary.github!.base;
    const pulls:Record<string,any>[]=[],openNumbers=new Set<number>();
    let complete=false,validListing=true;
    for(let page=1;page<=20;page++){
      signal.throwIfAborted();
      let response;
      try{response=await client.request(`/repos/${repository}/pulls?state=open&sort=updated&direction=desc&per_page=100&page=${page}`);}
      catch{signal.throwIfAborted();problem('GitHub did not return a complete PR listing. Retrying automatically.');break;}
      signal.throwIfAborted();
      if(!fresh()){checked(store,project,'The policy or skill approvals changed during polling. Retrying with the current inputs.');return 0;}
      if(!Array.isArray(response)||response.length>100){problem('GitHub returned an invalid PR listing. Retrying automatically.');break;}
      for(const pull of response){
        if(!pull||typeof pull!=='object'||Array.isArray(pull)||!Number.isSafeInteger(pull.number)||pull.number<1){
          validListing=false;problem('GitHub returned an invalid PR listing member. Existing jobs were retained.');continue;
        }
        pulls.push(pull);openNumbers.add(pull.number);
      }
      if(response.length<100){complete=validListing;break;}
      if(page===20)problem('The PR listing reached its 2,000-request limit. Jobs absent from this partial listing were retained.');
    }
    const existing=new Map(listPrJobs(store,project).map(job=>[job.id,job]));
    const eligible=new Set<string>();
    for(const pull of pulls){
      signal.throwIfAborted();
      if(!fresh()){problem('The policy or skill approvals changed during polling. Retrying with the current inputs.');break;}
      if(!Number.isSafeInteger(pull.number)||pull.number<1){problem('GitHub returned a PR without a valid number.');continue;}
      const label='Pull request #'+pull.number;
      if(pull.draft===true){problem(label+' is a draft and was not queued.');continue;}
      if(pull.head?.repo?.full_name?.toLowerCase()!==repository.toLowerCase()){problem(label+' comes from a fork or unavailable source repository and was not queued.');continue;}
      if(pull.base?.ref!==base||pull.base?.repo?.full_name!==undefined&&pull.base.repo.full_name.toLowerCase()!==repository.toLowerCase()){
        problem(label+' does not target the registered base branch and repository.');continue;
      }
      if(pull.state!==undefined&&pull.state!=='open'||typeof pull.title!=='string'||typeof pull.base?.sha!=='string'||!commit.test(pull.base.sha)||typeof pull.head?.sha!=='string'||!commit.test(pull.head.sha)){
        problem(label+' has incomplete source revisions and was not queued.');continue;
      }
      try{
        let job=enqueuePrJob(store,project,{
          repository,pull:pull.number,base:pull.base.sha,head:pull.head.sha,configurationHash:project.summary.configurationHash,
          policyHash:context.policyHash,skillsHash:context.skillsHash,datasetHash:executionInputHash(manifest),
        },pull.title);
        const previous=existing.get(job.id);
        if(job.status==='cancelled'&&job.cancelReason==='closed'){
          job=reopenClosedPrJob(store,project,job.id);
          if(job.status==='queued')count++;
        }else if(!previous||job.status==='queued'&&previous.observation!==job.observation)count++;
        existing.set(job.id,job);
        eligible.add(job.id);
      }catch{problem(label+' could not be queued. Check its source inputs and review configuration.');}
    }
    if(fresh()){
      // A partial listing can update observed PRs, but cannot establish that unseen PRs closed.
      const previous=complete?undefined:eligiblePrJobs(store,project);
      for(const job of listPrJobs(store,project)){
        if(job.identity.repository!==repository.toLowerCase()||job.identity.configurationHash!==project.summary.configurationHash||openNumbers.has(job.identity.pull))continue;
        if(!complete){
          if(!previous||previous.has(job.id))eligible.add(job.id);
        }else if(job.status==='queued'||job.status==='running')cancelPrJob(store,project,job.id,'closed');
      }
      database(store,project,(db,scope)=>db.prepare('INSERT OR REPLACE INTO pr_eligibility(scope,configuration_hash,job_ids) VALUES(?,?,?)')
        .run(scope,project.summary.configurationHash,JSON.stringify([...eligible])));
    }
  }catch(error){signal.throwIfAborted();problem('Automatic PR reviews could not read their trusted configuration. Retrying automatically.');}
  checked(store,project,problems.length?problems.join(' '):undefined);
  return count;
}

export async function pollAllPrReviewJobs(store:Store):Promise<void> {
  const projects=(await approvedRepositories()).filter(project=>prAutomationState(store,project).enabled);
  if(!projects.length)return;
  let client:Client|undefined;
  try{const config=getGitHubConfig();if(config)client=new GitHubClient(config);}catch{}
  for(const project of projects)await pollPrReviewJobs(store,project,client,AbortSignal.timeout(120_000));
}
