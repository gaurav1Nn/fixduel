import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {getGitHubConfig,GitHubClient} from '../core/github';
import {redactPrivateText} from '../core/policy';
import type {Store} from '../core/store';
import type {ApprovedRepository} from './catalog';
import {approvedRepositories} from './catalog';
import {claimPrJob,finishPrJob,heartbeatPrJob} from './pr-jobs';
import type {PrJob} from './pr-job-types';
import {currentReviewContext,recordExecutionReview} from './pr-review';
import {executionInputHash,loadPrManifest} from './pr-manifest';
import type {PrManifest} from './pr-manifest';
import {preparePrWorkspace,type PrWorkspace} from './pr-workspace';
import {ensurePrCommits} from './pr-source-sync';
import {prSandboxStatus,runPrSandbox,PrSandboxCleanupError} from './pr-sandbox';
import {rememberPrSandboxCleanup,recoverPrSandboxes} from './pr-sandbox-recovery';
import type {SandboxInput,SandboxResult} from './pr-sandbox';
import {observePrCheck,prEvidence} from './pr-results';
import type {PrCheckRun} from './pr-execution-types';
import type {ReviewIdentity,ReviewEvidence} from './review-types';
import type {PullReview} from './pr-review-types';

export interface PrExecutorOptions {
  signal?:AbortSignal;
  sandbox?:(input:SandboxInput)=>Promise<SandboxResult>;
  status?:()=>Promise<{available:boolean;reason?:string}>;
  isCurrent?:(job:PrJob)=>Promise<boolean>;
}
async function currentPull(project:ApprovedRepository,job:PrJob){
  const config=getGitHubConfig();if(!config)return false;
  const value=await new GitHubClient(config).request(`/repos/${job.identity.repository}/pulls/${job.identity.pull}`);
  return value?.state==='open'&&!value.draft&&value.base?.ref===project.summary.github?.base
    &&value.head?.repo?.full_name?.toLowerCase()===job.identity.repository.toLowerCase()
    &&value.base?.sha===job.identity.base&&value.head?.sha===job.identity.head;
}
async function stage(directory:string,files:Record<string,string>){
  await mkdir(directory,{recursive:true});
  for(const [path,content] of Object.entries(files)){await mkdir(dirname(join(directory,path)),{recursive:true});await writeFile(join(directory,path),content,{mode:0o600});}
}

/** One durable job owns global admission until every worker and source copy has settled. */
export async function executeNextPrJob(store:Store,project:ApprovedRepository,options:PrExecutorOptions={}):Promise<PullReview|undefined>{
  let admission;
  try{admission=store.claimPlanner();}catch{return;}
  const controller=new AbortController();
  const signal=options.signal?AbortSignal.any([controller.signal,options.signal]):controller.signal;
  let timer:ReturnType<typeof setInterval>|undefined,timeout:ReturnType<typeof setTimeout>|undefined;
  let workspace:PrWorkspace|undefined,staged:string|undefined;
  let claimed;
  try{claimed=claimPrJob(store,project);}catch(error){store.releaseExecution(admission);throw error;}
  if(!claimed){store.releaseExecution(admission);return;}
  const {job,token}=claimed;
  let manifest:PrManifest|undefined,identity:ReviewIdentity={...job.identity};
  const runs:PrCheckRun[]=[];
  const keep=()=>{
    if(!store.heartbeatExecution(admission)||!heartbeatPrJob(store,project,job.id,token))controller.abort(new Error('PR job ownership changed or the job was cancelled.'));
    signal.throwIfAborted();
  };
  const cleanup=async()=>{
    if(workspace){await workspace.cleanup();workspace=undefined;}
    if(staged){await rm(staged,{recursive:true,force:true});staged=undefined;}
  };
  timer=setInterval(()=>{try{keep();}catch(error){controller.abort(error);}},250);timer.unref();
  try{
    keep();
    manifest=await loadPrManifest(project);
    const context=currentReviewContext(store,project);
    if(!manifest||!context||executionInputHash(manifest)!==job.identity.datasetHash||context.policyHash!==job.identity.policyHash||context.skillsHash!==job.identity.skillsHash)
      throw new Error('The approved policy, skills or execution inputs changed. Queue a current PR review.');
    timeout=setTimeout(()=>controller.abort(new Error('The PR review exceeded its total time budget.')),manifest.config.maxDurationMs);timeout.unref();
    if(!await (options.isCurrent??(job=>currentPull(project,job)))(job))throw new Error('The pull request changed, closed or cannot be refreshed from GitHub.');
    const runtime=await (options.status??prSandboxStatus)();
    if(!runtime.available)throw new Error(runtime.reason??'The isolated worker runtime is unavailable.');
    await recoverPrSandboxes(store);
    await ensurePrCommits(project,job.identity.base,job.identity.head,signal);
    workspace=await preparePrWorkspace(project,job.identity.base,job.identity.head,signal);keep();
    identity={...job.identity,merged:workspace.merged.revision};
    staged=await mkdtemp(join(tmpdir(),'fixduel-pr-inputs-'));
    const checks=join(staged,'checks'),dataset=join(staged,'dataset');
    await stage(checks,manifest.checksFiles);await stage(dataset,manifest.datasetFiles);
    for(const check of manifest.config.checks)for(const revision of ['base','merged'] as const)for(let repeat=1;repeat<=check.repeats;repeat++){
      keep();const started=Date.now();
      const result=await (options.sandbox??runPrSandbox)({workspace:workspace[revision].root,checksDirectory:checks,datasetDirectory:dataset,seed:manifest.config.seed,
        command:{argv:check.argv,cwd:check.cwd,timeoutMs:check.timeoutMs},signal});
      keep();runs.push(observePrCheck(check,result,revision,repeat,Date.now()-started));
    }
    if(!await (options.isCurrent??(job=>currentPull(project,job)))(job))throw new Error('The pull request changed or could not be refreshed after testing.');
    const latest=await loadPrManifest(project);
    if(!latest||executionInputHash(latest)!==job.identity.datasetHash)throw new Error('The test manifest, dataset or worker image changed during execution.');
    const changedFiles=workspace.changedFiles;
    await cleanup();keep();
    const report=recordExecutionReview(store,project,{identity,jobId:job.id,attempt:job.attempts,title:job.title,evidence:prEvidence(manifest,runs),checks:runs,changedFiles});
    if(!finishPrJob(store,project,job.id,token,{status:report.assessment.verdict==='incomplete'?'incomplete':'completed',reportId:report.id}))return;
    return report;
  }catch(error){
    if(error instanceof PrSandboxCleanupError)rememberPrSandboxCleanup(store,error);
    const reason=redactPrivateText(error instanceof Error?error.message:'PR execution could not complete.').slice(0,1500);
    if(!signal.aborted&&heartbeatPrJob(store,project,job.id,token)){
      let report:PullReview|undefined;
      try{
        const evidence:ReviewEvidence[]=manifest?prEvidence(manifest,runs):[];
        const at=evidence.findIndex(item=>item.category==='release');
        const failure:ReviewEvidence={category:'release',status:'inconclusive',detail:reason};
        if(at>=0)evidence[at]=failure;else evidence.push(failure);
        report=recordExecutionReview(store,project,{identity,jobId:job.id,attempt:job.attempts,title:job.title,evidence,checks:runs,changedFiles:workspace?.changedFiles??[]});
      }catch{}
      finishPrJob(store,project,job.id,token,{status:'incomplete',error:reason,...report?{reportId:report.id}:{}});
      return report;
    }
    // A cancelled or superseded job cannot retain a result from its former owner.
    finishPrJob(store,project,job.id,token,{status:'incomplete',error:reason});
  }finally{
    clearInterval(timer);clearTimeout(timeout);
    try{await cleanup();}finally{store.releaseExecution(admission);}
  }
}

export async function executeQueuedPrReviews(store:Store){
  for(const project of await approvedRepositories()){
    if(store.hasActiveRun())return;
    await executeNextPrJob(store,project);
  }
}
