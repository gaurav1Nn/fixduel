import type {Worker,RemoteCommand} from './sprite-worker';
import {mkdir,writeFile,rename,rm,realpath,readFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {digest,publicError,redactPrivateText} from '../core/policy';
import {command} from '../core/process';
import {safeCommandEnv,type RepoProfile} from './profile';
import {snapshotRepository,copyWorkspace,applyDiff,git,assertWorkspaceUnchanged,type RepoSnapshot} from './workspace';
import {freezeSuite,evaluateRepository,Inconclusive,SuiteFault,type Acceptance} from './acceptance';
export interface RepairExplanation {cause:string;changes:string;limitations:string[]}
export interface Proposal {diff:string;summary:string;tokens?:number;model:string;explanation?:RepairExplanation}
export type Generation='codex'|'claude'|'claude-codex'|'scripted';
export interface AgentInput {candidate:'a'|'b';memoryNotes?:string[];workspace:string;attempt:number;strategy:string;report:string;feedback:string;previousDiff:string;signal:AbortSignal;maxDiffBytes:number;allowedPaths:string[];protectedPaths:string[]}
export type RepairAgent=(input:AgentInput)=>Promise<Proposal>;
export interface CommandEvidence {name:string;argv:string[];code:number|null;stdout:string;stderr:string;durationMs:number}
export interface Attempt {number:number;checks:CommandEvidence[];summary?:string;explanation?:RepairExplanation;durationMs?:number;model?:string;tokens?:number;patchHash?:string;paths?:string[];riskFlags?:string[];acceptance?:Acceptance;verification?:Acceptance;verificationChecks?:CommandEvidence[];error?:string}
export interface RepositoryCandidate {id:'a'|'b';strategy:string;status:'pending'|'verified'|'failed'|'inconclusive'|'budget_exhausted'|'cancelled';attempts:Attempt[];patchHash?:string;evaluatedPatchHash?:string;artifact?:string;files?:{path:string;content:string;mode?:'100644'|'100755'}[]}
export interface RepositoryRun {version:1;profileId:string;profileHash:string;revision:string;sourceHash?:string;suiteHash?:string;generation:Generation|'none';status:'running'|'checked'|'verified'|'failed'|'not_reproduced'|'inconclusive'|'cancelled';report:string;createdAt:string;durationMs:number;tokens:number;usageKnown:boolean;baseline?:Acceptance;baselineCommands?:CommandEvidence[];candidates:RepositoryCandidate[];error?:string;cleanupError?:string}
export interface RunOptions {
 worker?:Worker;qa?:import('./qa').QaPlan;approvedSuiteHash?:string;outputDirectory:string;report:string;agent:RepairAgent;generation:Generation;signal?:AbortSignal;
 onProgress?:(run:RepositoryRun)=>void|Promise<void>;
 onEvaluating?:(id:RepositoryCandidate['id'])=>void;
}
/** Evidence for one candidate is unusable. The other candidate's result still stands. */
class CandidateInconclusive extends Inconclusive {}
async function waitForAgent(agent:RepairAgent,input:AgentInput){
 return new Promise<Proposal>((resolve,reject)=>{
  let abortTimer:ReturnType<typeof setImmediate>|undefined;
  // Account for a result already resolving in this turn before rejecting cancellation.
  const aborted=()=>{abortTimer=setImmediate(()=>reject(new Inconclusive('Repair exceeded its time budget or was cancelled.')));};
  if(input.signal.aborted){aborted();return;}input.signal.addEventListener('abort',aborted,{once:true});
  Promise.resolve().then(()=>agent(input)).then(resolve,reject).finally(()=>{input.signal.removeEventListener('abort',aborted);if(abortTimer)clearImmediate(abortTimer);});
 });
}
async function assertExactPatch(workspace:RepoSnapshot,hash:string,signal:AbortSignal){
 const current=await git(workspace.root,['diff','--no-ext-diff','--no-textconv','--binary','--no-renames','HEAD'],signal);
 if(digest(current)!==hash)throw new Inconclusive('Verification commands modified the evaluated source or protected files.');
}
async function projectChecks(profile:RepoProfile,workspace:RepoSnapshot,home:string,signal:AbortSignal,remote?:RemoteCommand):Promise<CommandEvidence[]>{
 const evidence:CommandEvidence[]=[];
 for(const check of profile.checks){
  signal.throwIfAborted();const cwd=await realpath(/*turbopackIgnore: true*/ resolve(workspace.root,check.cwd||'.'));if(cwd!==workspace.root&&!cwd.startsWith(workspace.root+'/'))throw new Inconclusive('Check command escaped its workspace.');
  const start=Date.now();let result;
  try{result=remote?await remote(check.name):await command(check.argv[0],check.argv.slice(1),{cwd,env:safeCommandEnv(home),signal,timeout:profile.budgets.commandTimeMs});}
  catch(e){signal.throwIfAborted();if(remote)throw new Inconclusive('The Sprite could not complete the registered check.');result={code:null,stdout:'',stderr:publicError(e)};}
  evidence.push({name:check.name,argv:check.argv,code:result.code,stdout:publicError(new Error(result.stdout)).slice(-1800),stderr:publicError(new Error(result.stderr)).slice(-1800),durationMs:Date.now()-start});
  if(result.code!==0)break;
 }return evidence;
}
export async function runRepository(inputProfile:RepoProfile,options:RunOptions):Promise<RepositoryRun>{
 // Freeze caller-owned input so asynchronous configuration edits cannot alter this run.
 const qa=structuredClone(options.qa),profile=structuredClone(inputProfile),output=resolve(options.outputDirectory),parent=await realpath(dirname(output));
 const realOutput=join(parent,output.split('/').at(-1)!);
 for(const source of [profile.repository.path,profile.acceptance.directory]){const actual=await realpath(source);if(realOutput===actual||realOutput.startsWith(actual+'/'))throw new Error('Output must be outside repository and acceptance suite.');}
 if(!options.report.trim()||options.report.length>10000)throw new Error('Provide a bug report of at most 10000 characters.');
 await mkdir(realOutput,{mode:0o700});const work=join(realOutput,'work');await mkdir(work);
 const freshHome=async(name:string)=>{const home=join(work,'home-'+name);await mkdir(home);return home;};
 const start=Date.now(),signal=AbortSignal.any([AbortSignal.timeout(profile.budgets.wallTimeMs),...(options.signal?[options.signal]:[])]);
 const run:RepositoryRun={version:1,profileId:profile.id,profileHash:digest('repository-profile-v1'+JSON.stringify(profile)),revision:profile.repository.revision,generation:qa?.mode==='replay'?'none':options.generation,status:'running',report:options.report,createdAt:new Date(start).toISOString(),durationMs:0,tokens:qa?.tokens??0,usageKnown:true,candidates:qa?.mode==='replay'?[]:[{id:'a',strategy:'Minimal targeted correction preserving the public contract.',status:'pending',attempts:[]},{id:'b',strategy:'Independent repair focused on invariant boundaries and consistency.',status:'pending',attempts:[]}]};
 const persist=async()=>{run.durationMs=Date.now()-start;await writeFile(join(realOutput,'report.json.tmp'),JSON.stringify(run,null,2),{mode:0o600});await rename(join(realOutput,'report.json.tmp'),join(realOutput,'report.json'));await options.onProgress?.(structuredClone(run));};
 try{
  await persist();signal.throwIfAborted();const suite=await freezeSuite(profile,join(realOutput,'suite'),qa);run.suiteHash=suite.hash;
  if(options.approvedSuiteHash&&options.approvedSuiteHash!==suite.hash)throw new Inconclusive('The approved suite changed before execution.');
  const baseline=await snapshotRepository(profile,join(work,'baseline'),signal);run.sourceHash=baseline.sourceHash;
  const worker:Worker=options.worker??((_snapshot,_suite,_signal,work)=>work());
  run.baseline=await worker(baseline,suite,signal,async remote=>evaluateRepository(profile,suite,baseline.root,await freshHome('baseline'),signal,undefined,remote));await assertWorkspaceUnchanged(baseline);await persist();
  if(qa?.mode==='replay'){run.status='checked';return run;}
  if(qa?.cases.some(c=>c.id==='report-case')&&run.baseline.checks.find(c=>c.id==='report-case')?.passed!==false){
    run.status='not_reproduced';
    run.error='The reported case passed on the original commit. Other failures cannot establish this report. No repair was attempted.';
    return run;
  }
  if(qa?.hunt&&(!qa.hunt.failed.length||qa.hunt.failed.some(id=>!run.baseline?.checks.some(c=>c.id===id&&!c.passed)))){
    run.status='not_reproduced';
    run.error='The investigation failures did not all reproduce on the approved commit. No repair was attempted.';
    return run;
  }
  if(qa?.mode==='ci'){
    const original=await copyWorkspace(baseline,join(work,'original-ci'),signal);
    run.baselineCommands=await worker(original,suite,signal,async remote=>projectChecks(profile,original,await freshHome('original-ci'),signal,remote));
    await assertWorkspaceUnchanged(original);await suite.assertFrozen();await persist();
    if(run.baselineCommands.some(c=>c.code===null))throw new Inconclusive('A local CI command could not run. Verify the environment before requesting a repair.');
    if(run.baselineCommands.every(c=>c.code===0)){
      run.status='not_reproduced';
      run.error='Every registered CI command passed on the original commit. No repair was attempted.';
      return run;
    }
  }else if(run.baseline.passed){run.status='not_reproduced';return run;}
  const ids=run.baseline.checks.map(c=>c.id);
  const verify=async (copy:RepoSnapshot,home:string,patchHash:string)=>worker(copy,suite,signal,async remote=>{
    const checks=await projectChecks(profile,copy,home,signal,remote);
    await assertExactPatch(copy,patchHash,signal);
    if(checks.length!==3||checks.some(c=>c.code!==0))return {checks};
    const result=await evaluateRepository(profile,suite,copy.root,home,signal,ids,remote);
    await assertExactPatch(copy,patchHash,signal);
    return {checks,result};
  });
  const withheld=new Set(qa?.cases.filter(c=>c.id.startsWith('qa-')).map(c=>c.id));
  const visible=run.baseline.checks.filter(c=>!withheld.has(c.id));
  const initialFeedback=run.baselineCommands?redactPrivateText(JSON.stringify({
    checks:visible,ci:run.baselineCommands.map(({name,code,stdout,stderr})=>({name,code,stdout,stderr})),
  }),[work,profile.repository.path,profile.acceptance.directory]):JSON.stringify(visible);
  // One call without reported usage leaves the run's total unknown, even if later calls report theirs.
  let usageLost=false,unmetered=false;
  for(const candidate of run.candidates){
   // Without reported usage the shared token budget cannot be enforced, so make no more calls.
   if(unmetered){candidate.status='inconclusive';continue;}
   let feedback=initialFeedback,previousDiff='';
   candidate.status='failed';
   for(let n=1;n<=profile.budgets.attempts;n++){
    signal.throwIfAborted();await suite.assertFrozen();if(run.tokens>=profile.budgets.maxTokens){candidate.status='budget_exhausted';break;}
    const attempt:Attempt={number:n,checks:[]};const attemptStarted=Date.now();candidate.attempts.push(attempt);run.usageKnown=false;
    try{
    await persist();
    const workspace=await copyWorkspace(baseline,join(work,`${candidate.id}-${n}`),signal);
    let proposal:Proposal;
    try{proposal=await waitForAgent(options.agent,{candidate:candidate.id,workspace:workspace.root,attempt:n,strategy:candidate.strategy,report:options.report,feedback,previousDiff,signal,maxDiffBytes:profile.budgets.maxDiffBytes,allowedPaths:profile.allowedPaths,protectedPaths:profile.protectedPaths});}
    catch(e){
     usageLost=true;const message=`Repair agent did not complete: ${publicError(e)}`;
     throw signal.aborted?new Inconclusive(message):new CandidateInconclusive(message);
    }
    if(!Number.isSafeInteger(proposal?.tokens)||proposal.tokens!<=0){usageLost=unmetered=true;throw new CandidateInconclusive('Model token usage is missing or invalid; no repair is accepted.');}
    run.tokens+=proposal.tokens!;run.usageKnown=!usageLost;attempt.tokens=proposal.tokens;attempt.model=proposal.model;
    signal.throwIfAborted();await suite.assertFrozen();
    if(typeof proposal.diff!=='string'||typeof proposal.summary!=='string'||typeof proposal.model!=='string'||!proposal.model)throw new CandidateInconclusive('Invalid model proposal.');
    attempt.summary=publicError(new Error(proposal.summary));
    if(proposal.explanation)attempt.explanation={cause:publicError(new Error(proposal.explanation.cause)),changes:publicError(new Error(proposal.explanation.changes)),limitations:proposal.explanation.limitations.slice(0,8).map(value=>publicError(new Error(value)))};
    if(run.tokens>profile.budgets.maxTokens){candidate.status='budget_exhausted';attempt.error='Reported model usage exceeded the shared token budget.';break;}
    try{
     const applied=await applyDiff(workspace,profile,proposal.diff,signal);Object.assign(attempt,{patchHash:applied.patchHash,paths:applied.paths,riskFlags:applied.riskFlags});previousDiff=applied.diff;
     const home=await freshHome(`${candidate.id}-${n}`);
     options.onEvaluating?.(candidate.id);
     const measured=await verify(workspace,home,applied.patchHash);attempt.checks=measured.checks;
     if(!measured.result){feedback=JSON.stringify(attempt.checks);attempt.error=options.worker?'Sprite checks failed.':'Local checks failed.';await persist();continue;}
     attempt.acceptance=measured.result;
     if(!attempt.acceptance.passed){feedback=JSON.stringify(attempt.acceptance.checks);attempt.error='External acceptance checks failed.';await persist();continue;}
     const fresh=await copyWorkspace(baseline,join(work,`${candidate.id}-${n}-verify`),signal),verified=await applyDiff(fresh,profile,applied.diff,signal);
     if(verified.patchHash!==applied.patchHash)throw new Inconclusive('Patch digest changed in independent verification.');
     const verificationHome=await freshHome(`${candidate.id}-${n}-verify`);const repeated=await verify(fresh,verificationHome,applied.patchHash).catch(e=>{throw e instanceof SuiteFault?new CandidateInconclusive('External checks were inconsistent in independent verification.'):e;});attempt.verificationChecks=repeated.checks;
     if(!repeated.result)throw new CandidateInconclusive('Project checks were inconsistent in independent verification.');
     attempt.verification=repeated.result;
     if(!attempt.verification.passed)throw new CandidateInconclusive('External checks were inconsistent in independent verification.');
     candidate.files=await Promise.all(applied.paths.map(async path=>({path,content:await readFile(join(fresh.root,path),'utf8'),mode:(fresh.files[path].executable?'100755':'100644') as '100755'|'100644'})));candidate.status='verified';candidate.patchHash=applied.patchHash;candidate.evaluatedPatchHash=verified.patchHash;candidate.artifact=`candidate-${candidate.id}.patch`;await writeFile(join(realOutput,candidate.artifact),applied.diff,{mode:0o600});await persist();break;
    }catch(e){signal.throwIfAborted();if(e instanceof Inconclusive&&!(e instanceof SuiteFault))throw e;attempt.error=redactPrivateText(publicError(e),[work,realOutput,profile.repository.path,profile.acceptance.directory]);feedback=attempt.error;await persist();}
    }catch(e){
     if(!(e instanceof CandidateInconclusive))throw e;
     candidate.status='inconclusive';attempt.error=publicError(e);break;
    }finally{attempt.durationMs=Date.now()-attemptStarted;await persist();}
   }
  }
  await suite.assertFrozen();
  const unclear=run.candidates.find(c=>c.status==='inconclusive');
  run.status=run.candidates.some(c=>c.status==='verified')?'verified':unclear?'inconclusive':'failed';
  if(run.status==='inconclusive')run.error=unclear!.attempts.at(-1)?.error;
 }catch(e){
  run.status=options.signal?.aborted?'cancelled':'inconclusive';run.error=publicError(e);
  for(const c of run.candidates){c.status=run.status;delete c.evaluatedPatchHash;}
 }finally{
  try{await rm(work,{recursive:true,force:true});}catch(e){run.cleanupError=publicError(e);}
  await persist();
 }
 return run;
}
