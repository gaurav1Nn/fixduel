import {dirname} from 'node:path';
import {digest} from '../core/policy';
import type {Store} from '../core/store';
import {approvedRepositories,requireApprovedRepository,type ApprovedRepository} from './catalog';
import {executeRepositoryRun} from './dashboard';
import {regressionMemory,scenarioRunner} from './qa';

export type Watch = {id:string;state:'watching'|'paused';lastRevision?:string;lastRun?:string};

// Only the trusted catalog's commit may advance. Permissions, suite, paths, budgets,
// commands and the scenario interpreter remain bound to the owner's opt-in.
function scope(entry:ApprovedRepository,runnerHash:string) {
  const {profile,summary}=entry;
  return digest(JSON.stringify({
    profile:{...profile,repository:{path:profile.repository.path}},
    name:summary.name,criteria:summary.criteria,suiteHash:summary.suiteHash,github:summary.github,runnerHash,
  }));
}

export async function configureMonitor(store:Store,id:string,configurationHash:string){
  const entry=await requireApprovedRepository(id);
  if(entry.summary.execution==='sprites')throw new Error('Automatic monitoring is limited to local checks.');
  if(entry.summary.configurationHash!==configurationHash)throw new Error('The repository changed. Review the current commit and rules.');
  store.startMonitor(id,scope(entry,digest(await scenarioRunner())));
}

export async function monitorList(store:Store):Promise<Watch[]>{
  const records=store.monitors();
  if(!records.length)return [];
  const entries=await approvedRepositories();
  const runnerHash=digest(await scenarioRunner());
  return records.map(({id,scope:expected,lastRevision,lastRun})=>{
    const entry=entries.find(e=>e.summary.id===id);
    const enabled=entry&&entry.summary.execution!=='sprites'&&scope(entry,runnerHash)===expected;
    return {id,state:enabled?'watching':'paused',lastRevision,lastRun};
  });
}

export async function checkMonitors(store:Store){
  const watches=store.monitors();
  if(!watches.length)return;
  const profiles=await approvedRepositories();
  const runnerHash=digest(await scenarioRunner());
  for(const record of watches){
    const entry=profiles.find(e=>e.summary.id===record.id);
    if(!entry||entry.summary.execution==='sprites'||scope(entry,runnerHash)!==record.scope||entry.summary.revision===record.lastRevision)continue;
    const job=store.admitMonitor(entry,record.scope,{
      mode:'replay',tokens:0,runnerHash,cases:regressionMemory(store,entry),
    });
    if(!job)continue;
    await executeRepositoryRun(job.run.id,store,new AbortController(),{executionClaim:job.claim,dataDir:dirname(store.path)});
  }
}
