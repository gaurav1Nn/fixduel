import {mkdir,writeFile,rename,rm,realpath} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {digest,publicError} from '../core/policy';
import {command} from '../core/process';
import {safeCommandEnv,type RepoProfile} from './profile';
import {snapshotRepository,copyWorkspace,applyDiff,git,assertWorkspaceUnchanged,type RepoSnapshot} from './workspace';
import {freezeSuite,evaluateRepository,Inconclusive,type Acceptance} from './acceptance';
export interface Proposal {diff:string;summary:string;tokens?:number;model:string}
export interface AgentInput {workspace:string;attempt:number;strategy:string;report:string;feedback:string;previousDiff:string;signal:AbortSignal;maxDiffBytes:number;allowedPaths:string[];protectedPaths:string[]}
export type RepairAgent=(input:AgentInput)=>Promise<Proposal>;
export interface CommandEvidence {name:string;argv:string[];code:number|null;stdout:string;stderr:string;durationMs:number}
export interface Attempt {number:number;checks:CommandEvidence[];summary?:string;model?:string;tokens?:number;patchHash?:string;paths?:string[];riskFlags?:string[];acceptance?:Acceptance;verification?:Acceptance;verificationChecks?:CommandEvidence[];error?:string}
export interface RepositoryCandidate {id:'a'|'b';strategy:string;status:'pending'|'verified'|'failed'|'inconclusive'|'budget_exhausted'|'cancelled';attempts:Attempt[];patchHash?:string;evaluatedPatchHash?:string;artifact?:string}
export interface RepositoryRun {version:1;profileId:string;profileHash:string;revision:string;sourceHash?:string;suiteHash?:string;generation:'codex'|'scripted';status:'running'|'verified'|'failed'|'not_reproduced'|'inconclusive'|'cancelled';report:string;createdAt:string;durationMs:number;tokens:number;usageKnown:boolean;baseline?:Acceptance;candidates:RepositoryCandidate[];error?:string;cleanupError?:string}
export interface RunOptions {outputDirectory:string;report:string;agent:RepairAgent;generation:'codex'|'scripted';signal?:AbortSignal}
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
async function localChecks(profile:RepoProfile,workspace:RepoSnapshot,home:string,signal:AbortSignal):Promise<CommandEvidence[]>{
 const evidence:CommandEvidence[]=[];
 for(const check of profile.checks){
  signal.throwIfAborted();const cwd=await realpath(resolve(workspace.root,check.cwd||'.'));if(cwd!==workspace.root&&!cwd.startsWith(workspace.root+'/'))throw new Inconclusive('Check command escaped its workspace.');
  const start=Date.now();let result;
  try{result=await command(check.argv[0],check.argv.slice(1),{cwd,env:safeCommandEnv(home),signal,timeout:profile.budgets.commandTimeMs});}
  catch(e){signal.throwIfAborted();result={code:null,stdout:'',stderr:publicError(e)};}
  evidence.push({name:check.name,argv:check.argv,code:result.code,stdout:publicError(new Error(result.stdout)).slice(-1800),stderr:publicError(new Error(result.stderr)).slice(-1800),durationMs:Date.now()-start});
  if(result.code!==0)break;
 }return evidence;
}
export async function runRepository(inputProfile:RepoProfile,options:RunOptions):Promise<RepositoryRun>{
 // Freeze caller-owned input so asynchronous configuration edits cannot alter this run.
 const profile=structuredClone(inputProfile),output=resolve(options.outputDirectory),parent=await realpath(dirname(output));
 const realOutput=join(parent,output.split('/').at(-1)!);
 for(const source of [profile.repository.path,profile.acceptance.directory]){const actual=await realpath(source);if(realOutput===actual||realOutput.startsWith(actual+'/'))throw new Error('Output must be outside repository and acceptance suite.');}
 if(!options.report.trim()||options.report.length>10000)throw new Error('Provide a bug report of at most 10000 characters.');
 await mkdir(realOutput,{mode:0o700});const work=join(realOutput,'work');await mkdir(work);
 const freshHome=async(name:string)=>{const home=join(work,'home-'+name);await mkdir(home);return home;};
 const start=Date.now(),signal=AbortSignal.any([AbortSignal.timeout(profile.budgets.wallTimeMs),...(options.signal?[options.signal]:[])]);
 const run:RepositoryRun={version:1,profileId:profile.id,profileHash:digest('repository-profile-v1'+JSON.stringify(profile)),revision:profile.repository.revision,generation:options.generation,status:'running',report:options.report,createdAt:new Date(start).toISOString(),durationMs:0,tokens:0,usageKnown:true,candidates:[{id:'a',strategy:'Minimal targeted correction preserving the public contract.',status:'pending',attempts:[]},{id:'b',strategy:'Independent repair focused on invariant boundaries and consistency.',status:'pending',attempts:[]}]};
 const persist=async()=>{run.durationMs=Date.now()-start;await writeFile(join(realOutput,'report.json.tmp'),JSON.stringify(run,null,2),{mode:0o600});await rename(join(realOutput,'report.json.tmp'),join(realOutput,'report.json'));};
 try{
  await persist();signal.throwIfAborted();const suite=await freezeSuite(profile,join(realOutput,'suite'));run.suiteHash=suite.hash;
  const baseline=await snapshotRepository(profile,join(work,'baseline'),signal);run.sourceHash=baseline.sourceHash;
  run.baseline=await evaluateRepository(profile,suite,baseline.root,await freshHome('baseline'),signal);await assertWorkspaceUnchanged(baseline);await persist();
  if(run.baseline.passed){run.status='not_reproduced';return run;}
  const ids=run.baseline.checks.map(c=>c.id);
  for(const candidate of run.candidates){
   let feedback=JSON.stringify(run.baseline.checks),previousDiff='';
   candidate.status='failed';
   for(let n=1;n<=profile.budgets.attempts;n++){
    signal.throwIfAborted();await suite.assertFrozen();if(run.tokens>=profile.budgets.maxTokens){candidate.status='budget_exhausted';break;}
    const attempt:Attempt={number:n,checks:[]};candidate.attempts.push(attempt);run.usageKnown=false;await persist();
    const workspace=await copyWorkspace(baseline,join(work,`${candidate.id}-${n}`),signal);
    let proposal:Proposal;
    try{proposal=await waitForAgent(options.agent,{workspace:workspace.root,attempt:n,strategy:candidate.strategy,report:options.report,feedback,previousDiff,signal,maxDiffBytes:profile.budgets.maxDiffBytes,allowedPaths:profile.allowedPaths,protectedPaths:profile.protectedPaths});}
    catch(e){throw new Inconclusive(`Repair agent did not complete: ${publicError(e)}`);}
    if(!Number.isSafeInteger(proposal?.tokens)||proposal.tokens!<=0){run.usageKnown=false;throw new Inconclusive('Model token usage is missing or invalid; no repair is accepted.');}
    run.tokens+=proposal.tokens!;run.usageKnown=true;attempt.tokens=proposal.tokens;attempt.model=proposal.model;
    signal.throwIfAborted();await suite.assertFrozen();
    if(typeof proposal.diff!=='string'||typeof proposal.summary!=='string'||typeof proposal.model!=='string'||!proposal.model)throw new Inconclusive('Invalid model proposal.');
    attempt.summary=publicError(new Error(proposal.summary));
    if(run.tokens>profile.budgets.maxTokens){candidate.status='budget_exhausted';attempt.error='Reported model usage exceeded the shared token budget.';break;}
    try{
     const applied=await applyDiff(workspace,profile,proposal.diff,signal);Object.assign(attempt,{patchHash:applied.patchHash,paths:applied.paths,riskFlags:applied.riskFlags});previousDiff=applied.diff;
     const home=await freshHome(`${candidate.id}-${n}`);attempt.checks=await localChecks(profile,workspace,home,signal);await assertExactPatch(workspace,applied.patchHash,signal);
     if(attempt.checks.length!==3||attempt.checks.some(c=>c.code!==0)){feedback=JSON.stringify(attempt.checks);attempt.error='Local checks failed.';await persist();continue;}
     attempt.acceptance=await evaluateRepository(profile,suite,workspace.root,home,signal,ids);await assertExactPatch(workspace,applied.patchHash,signal);
     if(!attempt.acceptance.passed){feedback=JSON.stringify(attempt.acceptance.checks);attempt.error='External acceptance checks failed.';await persist();continue;}
     const fresh=await copyWorkspace(baseline,join(work,`${candidate.id}-${n}-verify`),signal),verified=await applyDiff(fresh,profile,applied.diff,signal);
     if(verified.patchHash!==applied.patchHash)throw new Inconclusive('Patch digest changed in independent verification.');
     const verificationHome=await freshHome(`${candidate.id}-${n}-verify`);const finalChecks=await localChecks(profile,fresh,verificationHome,signal);attempt.verificationChecks=finalChecks;
     if(finalChecks.length!==3||finalChecks.some(c=>c.code!==0))throw new Inconclusive('Local checks were inconsistent in independent verification.');
     attempt.verification=await evaluateRepository(profile,suite,fresh.root,verificationHome,signal,ids);await assertExactPatch(fresh,applied.patchHash,signal);
     if(!attempt.verification.passed)throw new Inconclusive('External checks were inconsistent in independent verification.');
     candidate.status='verified';candidate.patchHash=applied.patchHash;candidate.evaluatedPatchHash=verified.patchHash;candidate.artifact=`candidate-${candidate.id}.patch`;await writeFile(join(realOutput,candidate.artifact),applied.diff,{mode:0o600});await persist();break;
    }catch(e){signal.throwIfAborted();if(e instanceof Inconclusive)throw e;attempt.error=publicError(e);feedback=attempt.error;await persist();}
   }
  }
  await suite.assertFrozen();run.status=run.candidates.some(c=>c.status==='verified')?'verified':'failed';
 }catch(e){
  run.status=options.signal?.aborted?'cancelled':'inconclusive';run.error=publicError(e);
  for(const c of run.candidates){c.status=run.status;delete c.evaluatedPatchHash;}
 }finally{
  try{await rm(work,{recursive:true,force:true});}catch(e){run.cleanupError=publicError(e);}
  await persist();
 }
 return run;
}
