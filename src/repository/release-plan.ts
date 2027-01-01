import {digest, redactPrivateText} from '../core/policy';
import {getGitHubConfig} from '../core/github';
import {publicationManifest} from '../core/publish';
import type {Run, Candidate} from '../core/types';
import {assertRepositoryConfiguration} from './dashboard';
import {canChange} from './profile';
import {projectMap, type ProjectOverview} from './project-map';
import {reviewRepository} from './review';
import type {CommandEvidence} from './engine';
import type {Acceptance} from './acceptance';

export interface ReleaseAssessment {
  runId: string;
  updatedAt: string;
  revision: string;
  candidate: Candidate['id'];
  patchHash?: string;
  scripted: boolean;
  readyForReview: boolean;
  improved: number;
  checks: {label:string; passed:boolean; detail:string}[];
  publication: 'blocked'|'unregistered'|'disconnected'|'configured'|'published';
  impact?: ReturnType<typeof impactOf>;
  rollback?: string[];
}

/** Breadth-first traversal keeps a direct importer direct even when a longer path also exists. */
export function impactOf(changed:string[], map:ProjectOverview) {
  const modules = new Map(map.modules.map(item=>[item.path,item]));
  const reverse = new Map<string,string[]>();
  for(const item of map.modules) {
    for(const name of item.imports) {
      if(!modules.has(name))continue;
      const importers=reverse.get(name)??[];
      importers.push(item.path);
      reverse.set(name,importers);
    }
  }
  const queue=[...changed],seen=new Set(queue);
  const direct:string[]=[], indirect:string[]=[], protectedTests:string[]=[];
  for(const [index,path] of queue.entries()) {
    for(const importer of reverse.get(path)??[]) {
      if(seen.has(importer))continue;
      seen.add(importer);queue.push(importer);
      (index<changed.length?direct:indirect).push(importer);
      if(!modules.get(importer)?.editable && /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(importer))protectedTests.push(importer);
    }
  }
  const unmapped=changed.filter(path=>!modules.has(path));
  return {changed,direct:direct.sort(),indirect:indirect.sort(),protectedTests:protectedTests.sort(),unmapped,partial:map.partial||unmapped.length>0};
}

const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

function publication(run:Run):ReleaseAssessment['publication'] {
  if(run.status==='published')return 'published';
  if(!run.repository?.github)return 'unregistered';
  try{return getGitHubConfig()?.gateway?'configured':'disconnected';}
  catch{return 'disconnected';}
}

function rollback(revision:string,hash:string,impact:ReturnType<typeof impactOf>,total:number) {
  return [
    'If the pull request is unmerged, pause it and review the failure. No deployed change has been established.',
    'If already merged, identify the actual merge or squash commit and deployed version. Compare the patch with SHA-256 '+hash+' against the original commit '+revision+'. Stop if the change differs.',
    'On a new branch from the current target, prepare a revert of only this change in '+impact.changed.join(', ')+'. Preserve later edits and inspect conflicts before seeking approval.',
    'Run typecheck, unit and build, then repeat the '+total+' business checks on a clean copy.'+
      (impact.protectedTests.length?' Include these dependent tests in review — '+impact.protectedTests.join(', ')+'.':'')+
      ' The original bug may return. If any check fails, resolve the failure before rollout.',
    'Review the recovery pull request separately. After an approved rollout, repeat the reported scenario and check the affected workflows for errors.',
  ];
}

export async function releasePlan(run:Run,signal:AbortSignal):Promise<ReleaseAssessment> {
  const repo=run.repository, profile=run.repositoryProfile, report=run.repositoryReport;
  const chosen=run.candidates.find(c=>c.id===run.selectedCandidate);
  if(!repo||!chosen)throw new Error('Choose a repository repair first.');
  const review=await reviewRepository(run);
  const selected=review.candidates.find(c=>c.id===chosen.id);
  const saved=report?.candidates.find(c=>c.id===chosen.id);
  const attempt=saved?.attempts.at(-1);
  const checks:ReleaseAssessment['checks']=[];
  function check(label:string,passed:boolean,ok:string,problem:string) {
    checks.push({label,passed,detail:passed?ok:problem});
  }

  let current=false;
  try{
    await assertRepositoryConfiguration(run);
    current=!!profile && repo.revision===profile.repository.revision && repo.id===profile.id
      && report?.profileHash===digest('repository-profile-v1'+JSON.stringify(profile));
  }catch{ /* Registration and host path errors stay private. */ }
  check('Approved rules',current,'The registered profile, approval and frozen suite match.','The registration, suite or approval has changed or is unavailable. Review a new duel.');

  const changed=chosen.files.map(f=>f.path);
  const patch=!!profile&&!!chosen.patchHash&&selected?.integrity==='verified'&&attempt?.patchHash===chosen.patchHash
    && changed.length>0&&same(attempt.paths,changed)&&same(saved?.files,chosen.files)
    && changed.every(path=>canChange(profile,path)&&redactPrivateText(path)===path)
    && chosen.releaseHash===digest(JSON.stringify(publicationManifest(run,chosen)));
  check('Selected patch',patch,'The diff and file contents match the verified release record.','The selected bytes or release record no longer match. Verify the patch again.');

  const baseline=run.baseline?.checks??[];
  const original=report?.baseline;
  const sameBaseline=!!original&&baseline.length>0&&baseline.length===original.checks.length
    &&baseline.every((c,i)=>c.id===original.checks[i].id&&c.passed===original.checks[i].passed)
    &&original.passed===run.baseline?.passed&&original.passed===baseline.every(c=>c.passed);
  const reproduced=run.qa?.mode==='ci'
    ? !!report?.baselineCommands?.some(c=>typeof c.code==='number'&&c.code!==0)
    : baseline.some(c=>!c.passed)&&(!run.qa?.cases.some(c=>c.id==='report-case')||baseline.some(c=>c.id==='report-case'&&!c.passed));
  const accepted=(result?:Acceptance)=>!!result?.passed&&result.suiteHash===repo.suiteHash
    &&result.checks.length===baseline.length&&result.checks.every((c,i)=>c.id===baseline[i].id&&c.passed);
  const hunt=run.qa?.hunt;
  const repeated=!hunt||hunt.failed.length>0&&hunt.failed.every(id=>baseline.some(c=>c.id===id&&!c.passed))
    &&hunt.plan.every(input=>baseline.some(c=>c.id===input.id));
  const business=sameBaseline&&reproduced&&repeated&&accepted(attempt?.acceptance)&&accepted(attempt?.verification);
  check('Business checks',business,baseline.length+' checks passed twice after reproducing a failure.','The original failure or matching results from both checks are incomplete.');
  const commands=(items?:CommandEvidence[])=>items?.length===3&&items.every((c,i)=>c.code===0&&c.name===profile?.checks[i]?.name&&same(c.argv,profile?.checks[i]?.argv));
  const commandPass=commands(attempt?.checks)&&commands(attempt?.verificationChecks);
  check('Project checks',commandPass,'Typecheck, unit and build passed on the patch and on a fresh copy.','Project command results are missing, changed or unsuccessful.');

  const target=run.status==='published'
    ? !!run.publishedUrl && run.publication?.url===run.publishedUrl&&run.publication?.candidate===chosen.id&&run.publication?.hash===chosen.patchHash
    : run.status==='ready'&&!run.publication&&!run.publishedUrl;
  const evidence=!!selected?.verified&&report?.status==='verified'&&!!run.sourceHash&&/^[a-f0-9]{64}$/.test(run.sourceHash)
    &&!run.cancelRequested&&target&&same(run.publicationTarget,repo.github);
  check('Release record',evidence,'The completed verification matches this source, fix and intended destination.','The saved evidence or publication target is incomplete or inconsistent.');

  let map:ProjectOverview|undefined;
  if(current&&profile&&patch&&evidence){
    try{map=await projectMap({profile,summary:repo},signal);}catch{signal.throwIfAborted();}
  }
  check('Pinned source',!!map,'The registered Git commit is available for impact review.','Cannot confirm the pinned source. Check the registration and repository before proceeding.');
  const readyForReview=checks.every(c=>c.passed);
  const plan:ReleaseAssessment={
    runId:run.id,updatedAt:run.updatedAt,candidate:chosen.id,patchHash:chosen.patchHash,revision:repo.revision,
    scripted:report?.generation==='scripted',readyForReview,improved:business?baseline.filter(c=>!c.passed).length:0,
    publication:readyForReview?publication(run):'blocked',checks,
  };
  if(readyForReview&&map&&chosen.patchHash){
    plan.impact=impactOf(changed,map);
    plan.rollback=rollback(repo.revision,chosen.patchHash,plan.impact,baseline.length);
  }
  return plan;
}
