import type {Store} from '../core/store';
import {criteriaDigest,digest,redactPrivateText} from '../core/policy';
import {requireApprovedRepository} from './catalog';
import {regressionMemory,scenarioRunner,withQA} from './qa';

const stale='The approved repository, commit or checks changed. Check the current revision again.';
const unavailable='Choose a completed repository check with a confirmed failure.';

// Resolve the source from private storage at preview and again at intake. The
// browser can edit the report, never the revision, execution backend or cases.
export async function repairSource(store:Store,id:unknown){
  const run=typeof id==='string'?store.get(id):undefined;
  const replay=run?.qa,baseline=run?.baseline,report=run?.repositoryReport,repo=run?.repository;
  if(!run||!repo||run.fixture!=='repository'||run.status!=='checked'||run.cancelRequested||
    replay?.mode!=='replay'||report?.status!=='checked'||report.generation!=='none'||
    baseline?.passed!==false||baseline.timeout||baseline.inconclusive||baseline.infrastructureError||
    !baseline.checks.some(c=>c.passed===false)||baseline.checks.some(c=>c.timeout||c.inconclusive||c.infrastructureError)){
    throw new Error(unavailable);
  }
  const observed=report.baseline;
  if(observed?.passed!==false||report.profileId!==repo.id||report.revision!==repo.revision||
    report.suiteHash!==repo.suiteHash||observed.suiteHash!==repo.suiteHash||baseline.suiteHash!==repo.suiteHash||
    observed.checks.length!==baseline.checks.length||observed.checks.some((check,i)=>{
      const actual=baseline.checks[i];
      return check.id!==actual.id||check.passed!==actual.passed||check.name!==actual.name||check.detail!==actual.detail;
    }))throw new Error(unavailable);

  const registration=await requireApprovedRepository(repo.id).catch(()=>{throw new Error(stale);});
  const current=registration.summary;
  if(current.configurationHash!==repo.configurationHash||current.revision!==repo.revision||
    (current.execution??'local')!==run.backend||digest(await scenarioRunner())!==replay.runnerHash||
    withQA(current,replay).suiteHash!==repo.suiteHash||criteriaDigest(run.criteria)!==run.approvedCriteriaHash){
    throw new Error(stale);
  }
  // New saved cases may have appeared while the draft was open. Preserve the
  // full current suite and refuse to silently drop a previously observed case.
  const cases=regressionMemory(store,registration);
  if(replay.cases.some(previous=>!cases.some(c=>c.id===previous.id&&JSON.stringify(c.input)===JSON.stringify(previous.input)))){
    throw new Error(stale);
  }
  const qa=cases.length?{mode:'memory' as const,tokens:0,runnerHash:replay.runnerHash,cases}:undefined;
  return {run,registration,qa,failed:baseline.checks.filter(c=>!c.passed)};
}

export function repairPreview({failed,registration,qa}:Awaited<ReturnType<typeof repairSource>>){
  const {profile,summary}=registration;
  const clean=(value:string)=>redactPrivateText(value,[profile.repository.path,profile.acceptance.directory])
    .replace(/[\s\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/gu,' ').trim();
  const lines=[failed.length+' failed '+(failed.length===1?'check':'checks')+' on commit '+summary.revision+'.'];
  const visible=failed.slice(0,6);
  for(const check of visible){
    lines.push('• '+clean(check.name).slice(0,200)+' — '+clean(check.detail).slice(0,300));
  }
  if(failed.length>visible.length)lines.push('See the original check for the remaining failures.');
  lines.push('Fix the failing behavior and preserve the passing checks.');
  return {
    profileId:summary.id,name:clean(summary.name),revision:summary.revision,
    execution:summary.execution??'local',savedCases:qa?.cases.length??0,
    title:('Repair · '+clean(failed[0].name)).slice(0,160),report:lines.join('\n'),
  };
}

export type RepairPreview=ReturnType<typeof repairPreview>;
