import {redactPrivateText} from '../core/policy';
import type {Store} from '../core/store';
import {bugPatterns} from './bug-patterns';
import type {ApprovedRepository} from './catalog';
import {eligiblePrJobs} from './pr-automation';
import {listPrJobs} from './pr-jobs';
import type {PrJob} from './pr-job-types';
import {executionInputHash,loadPrManifest,type PrCheck,type PrManifest} from './pr-manifest';
import {comparePrCheck} from './pr-results';
import {currentReviewContext,withExecutionReports} from './pr-review';
import type {PullReview} from './pr-review-types';
import {canChange,excluded,safePath} from './profile';
import {projectMap,type ProjectOverview} from './project-map';
import {CATEGORIES} from './review-policy';

export interface PrFinding {
  kind:'regression'|'existing'|'inconclusive'|'resolved';
  category:string;
  checkId:string;
  rule:string;
  detail:string;
  basePassed:number;
  mergedPassed:number;
  repeats:number;
}
export interface PrBrief {
  profileId:string;
  name:string;
  repository:string;
  number:number;
  title:string;
  head:string;
  base:string;
  at:string;
  reportId:string;
  status:'regression'|'existing'|'incomplete'|'resolved'|'passed';
  findings:PrFinding[];
  missing:string[];
  changedFiles:string[];
  importers?:string[];
  rules:string[];
  proposal?:string;
}

const label=(id:string)=>CATEGORIES.find(c=>c.id===id)?.label??id;
type Scrub=(value:string,size?:number)=>string;

// A project map is an optional hint about direct callers, never proof of a regression.
// Cache the immutable registered revision, including concurrent Inbox requests.
const maps=new Map<string,Promise<ProjectOverview|undefined>>();
function baseMap(project:ApprovedRepository){
  const key=project.summary.configurationHash;
  let map=maps.get(key);
  if(!map){
    if(maps.size>=20)maps.delete(maps.keys().next().value!);
    map=projectMap(project,AbortSignal.timeout(2000)).catch(()=>{maps.delete(key);return undefined;});
    maps.set(key,map);
  }
  return map;
}

/** Compare assertion IDs, never display strings. Exit-only commands supply one result for the whole command. */
function compareRules(check:PrCheck,report:PullReview){
  const result=comparePrCheck(check,report.checks??[]);
  const {base,merged,status}=result;
  if(status!=='passed'&&status!=='failed')return {...result,rules:[]};
  const previous=new Map(base[0].assertions?.map(a=>[a.id,a.passed]));
  const rules=merged[0].assertions?.map(a=>({
    id:a.id,rule:a.name||a.id,detail:a.detail,base:previous.get(a.id)===true,merged:a.passed
  }))??[{id:check.id,rule:check.id,detail:undefined,base:base[0].status==='passed',merged:merged[0].status==='passed'}];
  return {...result,rules};
}

/** An interrupted or flaky check cannot replace the last reliable observation of that rule. */
function previousFailures(manifest:PrManifest,history:Iterable<PullReview>){
  const prior=new Map<string,string[]>();
  for(const report of history){
    for(const check of manifest.config.checks){
      if(prior.has(check.id))continue;
      const {rules}=compareRules(check,report);
      if(rules.length)prior.set(check.id,rules.filter(rule=>rule.base&&!rule.merged).map(rule=>rule.id));
    }
    if(prior.size===manifest.config.checks.length)break;
  }
  return prior;
}

function summarize(manifest:PrManifest,report:PullReview,prior:Map<string,string[]>,interrupted:boolean,scrub:Scrub){
  const findings:PrFinding[]=[];
  for(const check of manifest.config.checks){
    const {base,merged,rules,detail}=compareRules(check,report);
    const common={checkId:check.id,category:label(check.category),repeats:check.repeats};
    if(interrupted||!rules.length){
      findings.push({...common,kind:'inconclusive',rule:check.id,
        basePassed:base.filter(r=>r.status==='passed').length,mergedPassed:merged.filter(r=>r.status==='passed').length,
        detail:interrupted?'The review stopped before the results could be verified.':scrub(detail)});
      continue;
    }
    const unresolved=new Set(prior.get(check.id));
    for(const rule of rules){
      const wasBroken=unresolved.delete(rule.id);
      if(rule.merged&&!wasBroken)continue;
      const kind=rule.merged?'resolved':rule.base?'regression':'existing';
      const note=kind==='resolved'?'This previously failing rule now passes on the proposed merge.'
        :rule.detail|| (rules.length===1?merged[0].detail:kind==='existing'?'This rule also failed on the baseline.':'This rule failed only on the proposed merge.');
      findings.push({...common,kind,rule:scrub(rule.rule,160),detail:scrub(note),
        basePassed:rule.base?check.repeats:0,mergedPassed:rule.merged?check.repeats:0});
    }
    if(unresolved.size) findings.push({...common,kind:'inconclusive',rule:check.id,basePassed:0,mergedPassed:0,
      detail:'A previously failing assertion was absent from this review. Its correction has not been verified.'});
  }
  const order={regression:0,existing:1,inconclusive:2,resolved:3};
  findings.sort((a,b)=>order[a.kind]-order[b.kind]);
  const first=findings[0]?.kind;
  const status:PrBrief['status']=first==='inconclusive'?'incomplete':first??(report.assessment.verdict==='ready'?'passed':'incomplete');
  return {findings,status};
}

/** Read the most recent observed job per PR. A newer queued, cancelled or obsolete job hides older findings. */
export async function prBriefing(store:Store,project:ApprovedRepository):Promise<PrBrief[]>{
  const {summary,profile}=project;
  if(!summary.github||!process.env.PROOF_PR_REVIEW_MANIFEST)return [];
  const recorded=listPrJobs(store,project).filter(job=>job.reportId);
  if(!recorded.length)return [];
  const map=recorded.some(job=>job.identity.base===summary.revision)?await baseMap(project):undefined;
  const manifest=await loadPrManifest(project).catch(()=>undefined);
  if(!manifest)return [];
  const context=currentReviewContext(store,project);
  if(!context)return [];
  const inputs=executionInputHash(manifest),eligible=eligiblePrJobs(store,project);
  const latest=new Map<number,PrJob>(),prior=new Map<number,PrJob[]>();
  const seen=new Set<number>();
  for(const job of listPrJobs(store,project)){
    const identity=job.identity;
    if(identity.repository!==summary.github.repo.toLowerCase())continue;
    const current=!seen.has(identity.pull);
    seen.add(identity.pull);
    if(!job.reportId||!['completed','incomplete','failed'].includes(job.status)||identity.configurationHash!==summary.configurationHash||
      identity.policyHash!==context.policyHash||identity.skillsHash!==context.skillsHash||identity.datasetHash!==inputs)continue;
    if(current){
      if(!eligible||eligible.has(job.id))latest.set(identity.pull,job);
    }else if(latest.has(identity.pull)&&!job.error&&job.status!=='failed'){
      const history=prior.get(identity.pull)??[];
      history.push(job);
      prior.set(identity.pull,history);
    }
  }
  if(!latest.size)return [];

  const patterns=bugPatterns(store,project).filter(pattern=>!pattern.muted);
  const scrub:Scrub=(value,size=320)=>redactPrivateText(value,[profile.repository.path,profile.acceptance.directory])
    .replace(/\b(?:[a-z0-9_]*token|password|secret|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,'[redacted]')
    .replace(/([a-z]+:\/\/)[^\s/]+@/gi,'$1[redacted]@')
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,size);
  const safeFile=(file:string)=>safePath(file)&&!excluded(file)&&scrub(file)===file;
  return withExecutionReports(store,project,load=>[...latest.values()].flatMap((job):PrBrief[]=>{
    const current=load(job);
    if(!current)return [];
    const {report,order}=current;
    const {pull,repository,head,base,merged}=report.identity;
    function* history(){
      for(const candidate of prior.get(pull)??[]){
        const previous=load(candidate);
        if(!previous)continue;
        // Returning to an earlier commit cannot prove a fresh correction.
        if(previous.order>=order)break;
        if(previous.report.identity.merged)yield previous.report;
      }
    }
    const interrupted=!!job.error||job.status==='failed'||!merged;
    const failures=interrupted?new Map<string,string[]>():previousFailures(manifest,history());
    const {status,findings}=summarize(manifest,report,failures,interrupted,scrub);
    const files=new Set((report.changedFiles??[]).filter(safeFile));
    const importers=map?.revision===base?map.modules.filter(module=>!files.has(module.path)&&module.imports.some(path=>files.has(path))).map(module=>module.path).filter(safeFile).slice(0,8):[];
    const related=patterns.filter(pattern=>pattern.files.some(path=>files.has(path))).map(pattern=>'A previous fix in a changed file addressed “'+pattern.title+'”.');
    const rules=[...summary.criteria,...related].map(rule=>scrub(rule)).filter(Boolean);
    const changedFiles=[...files].slice(0,12);
    const target=changedFiles.find(file=>canChange(profile,file));
    const first=findings[0];
    const proposal=status==='regression'?
      'Reproduce “'+first.rule+'” with '+first.checkId+'. Compare the baseline and proposed merge'+(target?' in '+target:'')+'. Restore the passing behavior and rerun the same checks on both revisions.':undefined;
    return [{profileId:summary.id,name:scrub(summary.name),repository,number:pull,title:scrub(report.title,160),head,base,at:report.at,reportId:report.id,
      status,findings:findings.slice(0,12),missing:report.assessment.missing.map(label),changedFiles,importers,rules,...proposal?{proposal}:{}}];
  }));
}
