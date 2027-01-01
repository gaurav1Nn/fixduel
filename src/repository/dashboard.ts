import {cleanRepositoryWorkers,spriteWorker} from './sprite-worker';
import type {SpriteApi} from '../platform/sprites';
import {mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {Store,type ExecutionClaim} from '../core/store';
import {beginExecution,type ExecutionLease} from '../core/execution';
import {criteriaDigest,digest,publicError} from '../core/policy';
import {publicationManifest} from '../core/publish';
import type {Evaluation} from '../core/types';
import {requireApprovedRepository} from './catalog';
import {runRepository,type RepairAgent,type RepositoryRun,type Proposal} from './engine';
import {createCodexAgent} from './codex';
import {createClaudeAgent} from './claude';
import {duelOf,repairersOf} from './repairers';
import type {Acceptance} from './acceptance';
import {holdCoordinatorAwake} from '../platform/coordinator';
import {huntScript,huntRunnerHash} from './hunt-runner';
import {withQA,scenarioRunner} from './qa';

export interface RepositoryExecutionOptions {spriteApi?:SpriteApi;dataDir?:string;agent?:RepairAgent;executionClaim?:ExecutionClaim;executionLease?:ExecutionLease}
const evaluation=(result:Acceptance,at:string):Evaluation=>({checks:result.checks.map(check=>({...check,durationMs:0})),passed:result.passed,startedAt:at,durationMs:result.durationMs,suiteHash:result.suiteHash,trials:0});

export async function assertRepositoryConfiguration(run:ReturnType<Store['require']>) {
  if(!run.repository||!run.repositoryProfile)throw new Error('This run has no approved repository profile.');
  const registration=await requireApprovedRepository(run.repository.id);
  if((registration.summary.execution??'local')!==run.backend||(run.repository.execution??'local')!==run.backend)throw new Error('Repository execution backend changed after approval.');
  if(registration.summary.configurationHash!==run.repository.configurationHash||digest(JSON.stringify(registration.profile))!==digest(JSON.stringify(run.repositoryProfile)))throw new Error('Repository configuration changed after intake. Create and approve a new run.');
  if(run.qa?.hunt&&(run.backend!=='local'||run.qa.hunt.runnerHash!==await huntRunnerHash()||run.qa.hunt.scriptHash!==digest(await huntScript())))throw new Error('The investigation changed. Review a new run.');
  const expected=withQA(registration.summary,run.qa);
  if(expected.suiteHash!==run.repository.suiteHash||(run.qa&&digest(await scenarioRunner())!==run.qa.runnerHash))throw new Error('The approved test plan changed. Review a new run.');
  if(run.approvedCriteriaHash!==criteriaDigest(run.criteria)||JSON.stringify(run.criteria)!==JSON.stringify(expected.criteria))throw new Error('Approve the registered business criteria before execution.');
}

export async function executeRepositoryRun(id:string,store:Store,controller:AbortController,options:RepositoryExecutionOptions={}) {
  const root=resolve(/*turbopackIgnore: true*/ options.dataDir??process.env.PROOF_DATA_DIR??'.proof');
  const output=join(root,'repository-runs',id),artifacts=join(root,'artifacts',id),control=join(root,'agent',id,'repository');
  let release:(()=>Promise<void>)|undefined;
  const lease=options.executionLease??beginExecution(store,id,controller,options.executionClaim);
  const pendingRepairs=new Set<Promise<Proposal>>();
  let lastStage='';
  // Show which patch is being checked without publishing an unfinished attempt as evidence.
  const onEvaluating=(candidateId:'a'|'b')=>{
    lease.check();
    store.mutate(id,run=>{
      if(run.cancelRequested||controller.signal.aborted||run.status!=='repairing')return;
      const candidate=run.candidates.find(c=>c.id===candidateId);
      if(candidate)candidate.status='evaluating';
    });
  };
  const saveProgress=async(report:RepositoryRun)=>{
    if(!controller.signal.aborted)lease?.check();
    const diffs=new Map<string,string>();
    for(const candidate of report.candidates)if(candidate.artifact)diffs.set(candidate.id,await readFile(join(output,candidate.artifact),'utf8'));
    store.mutate(id,run=>{
      if(run.cancelRequested||controller.signal.aborted||run.status==='cancelled')return;
      run.repositoryReport=report;run.sourceHash=report.sourceHash;
      if(report.baseline)run.baseline=evaluation(report.baseline,report.createdAt);
      run.status=report.baseline?'repairing':'baseline';
      for(const source of report.candidates){
        const target=run.candidates.find(c=>c.id===source.id)!;
        const attempt=source.attempts.at(-1);
        const active=report.status==='running'&&attempt&&attempt.durationMs===undefined&&!attempt.error;
        target.status=source.status==='verified'?'passed':source.status==='pending'?'pending':source.status==='inconclusive'||source.status==='cancelled'?'error':active?'repairing':'failed';
        target.files=source.files??[];target.diff=diffs.get(source.id)??'';
        target.patchHash=source.patchHash;target.evaluatedPatchHash=source.evaluatedPatchHash;
        target.reasoning=attempt?.summary;target.model=attempt?.model;
        target.tokens=source.attempts.length&&source.attempts.every(a=>Number.isSafeInteger(a.tokens)&&a.tokens!>0)?source.attempts.reduce((sum,a)=>sum+a.tokens!,0):undefined;
        target.durationMs=source.attempts.length&&source.attempts.every(a=>typeof a.durationMs==='number')?source.attempts.reduce((sum,a)=>sum+a.durationMs!,0):undefined;
        target.error=attempt?.error;target.strategy=source.strategy;
        // Earlier attempts remain in the report, not in the current patch's column.
        const latest=attempt?.verification??attempt?.acceptance;
        target.evaluation=latest?evaluation(latest,report.createdAt):undefined;
      }
    });
    const stage=report.status+':'+report.candidates.map(c=>`${c.id}/${c.attempts.length}/${c.status}`).join(',');
    if(stage!==lastStage){store.event(id,'repairing',`Repository progress ${report.candidates.map(c=>`${c.id.toUpperCase()} attempt ${c.attempts.length}, ${c.status}`).join(' · ')}`);lastStage=stage;}
  };
  try {
    lease.check();
    const run=store.require(id);
    await assertRepositoryConfiguration(run);
    if(controller.signal.aborted||run.cancelRequested)throw new Error('Run cancelled.');
    release=await holdCoordinatorAwake();
    await mkdir(join(root,'repository-runs'),{recursive:true});await mkdir(artifacts,{recursive:true});
    store.transition(id,'baseline');
    store.event(id,'baseline',`Checking ${run.repository!.name} at commit ${run.repository!.revision}.`);
    const agents={codex:createCodexAgent(control),claude:createClaudeAgent()},repairers=repairersOf(run);
    const implementation:RepairAgent=options.agent??(input=>agents[repairers[input.candidate]](input));
    const agent:RepairAgent=input=>{
      const job=Promise.resolve().then(()=>implementation({...input,memoryNotes:run.memoryNotes?.slice()}));pendingRepairs.add(job);
      void job.then(()=>pendingRepairs.delete(job),()=>pendingRepairs.delete(job));return job;
    };
    if(run.backend==='sprites')await cleanRepositoryWorkers(store,options.spriteApi);
    const worker=run.backend==='sprites'?spriteWorker(store,id,run.repositoryProfile!,options.spriteApi):undefined;
    const result=await runRepository(run.repositoryProfile!,{worker,qa:run.qa,approvedSuiteHash:run.repository!.suiteHash,outputDirectory:output,report:run.report,signal:controller.signal,generation:options.agent?'scripted':duelOf(run),agent,onProgress:saveProgress,onEvaluating});
    for(const candidate of result.candidates)if(candidate.artifact)await writeFile(join(artifacts,`candidate-${candidate.id}.patch`),await readFile(join(output,candidate.artifact)));
    await writeFile(join(artifacts,'repository-report.json'),JSON.stringify(result,null,2));
    store.mutate(id,value=>{
      if(value.cancelRequested||controller.signal.aborted||value.status==='cancelled')return;
      value.repositoryReport=result;
      if(result.status==='checked'){
        value.status='checked';
      }else if(result.status==='verified'){
        value.status='ready';value.selectedCandidate=value.candidates.find(c=>c.status==='passed')?.id;
        value.identicalPatches=value.candidates.every(c=>c.status==='passed')&&value.candidates[0].patchHash===value.candidates[1].patchHash;
        for(const candidate of value.candidates)if(candidate.status==='passed')candidate.releaseHash=digest(JSON.stringify(publicationManifest(value,candidate)));
      }else{
        value.status='failed';value.reason=result.status==='not_reproduced'?'not_reproduced':result.status==='inconclusive'?'inconclusive':'neither_passed';value.error=result.error;
      }
    });
    if(result.status==='checked'){
      store.event(id,'review','Regression check completed without repair or publication.',result.baseline?.passed?'success':'warning');
    }else store.event(id,'review',result.status==='verified'?'Independent repository verification finished. Review the exact patch before publication.':`Repository run finished with ${result.status}.`,result.status==='verified'?'success':'warning');
  }catch(error){
    store.mutate(id,run=>{if(run.cancelRequested||run.status==='cancelled')return;run.status='failed';run.reason='error';run.error=publicError(error);});
    store.event(id,'failed',publicError(error),'error');
  }finally{
    try{
      await Promise.allSettled([...pendingRepairs]);
      if(controller.signal.aborted&&!['ready','failed','published','cancelled','checked'].includes(store.require(id).status))store.cancel(id);
      await rm(control,{recursive:true,force:true});
      try{await release?.();}catch(error){store.event(id,'cleanup',publicError(error),'warning');}
    }finally{lease?.release();}
  }
}
