import type {Run,Candidate,Check} from '../core/types';
import type {RepairExplanation} from './engine';

export interface CandidateReview {
  id:'a'|'b';status:string;verified:boolean;integrity:'verified'|'unavailable'|'mismatch';
  files?:number;added?:number;removed?:number;attempts?:number;durationMs?:number;tokens?:number;
  summary?:string;explanation?:RepairExplanation;improvements:Check[];limitations:string[];
}
export interface RepositoryReview {observedFailures:Check[];candidates:CandidateReview[];identicalPatches:boolean;recommended?:'a'|'b';recommendationReason:string}

function changes(candidate:Candidate){
  if(!candidate.diff)return {};
  let added=0,removed=0,files=0,hunk=false;
  for(const line of candidate.diff.split('\n')){
    if(line.startsWith('diff --git ')){files++;hunk=false;}
    else if(line.startsWith('@@ '))hunk=true;
    else if(hunk&&line.startsWith('+'))added++;
    else if(hunk&&line.startsWith('-'))removed++;
  }
  return {files,added,removed};
}
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const hash=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))).map(n=>n.toString(16).padStart(2,'0')).join('');

/** Recommendations explain saved evidence; owner selection and publication remain separate actions. */
export async function reviewRepository(run:Run):Promise<RepositoryReview>{
  const observedFailures=run.baseline?.checks.filter(c=>!c.passed)??[];
  const candidates=await Promise.all(run.candidates.map(async(candidate):Promise<CandidateReview>=>{
    const saved=run.repositoryReport?.candidates.find(c=>c.id===candidate.id),last=saved?.attempts.at(-1);
    const hasHash=!!candidate.diff&&!!candidate.patchHash&&!!candidate.evaluatedPatchHash;
    const sameHash=hasHash&&candidate.patchHash===candidate.evaluatedPatchHash&&await hash(candidate.diff)===candidate.patchHash;
    const integrity=sameHash?'verified':hasHash?'mismatch':'unavailable';
    const independent=last?.verification;
    const suite=run.repository?.suiteHash;
    const ids=run.baseline?.checks.map(c=>c.id)??[];
    const complete=(value?:{passed:boolean;checks:{id:string;passed:boolean}[]})=>!!value&&value.passed&&ids.length>0&&new Set(ids).size===ids.length&&value.checks.length===ids.length&&new Set(value.checks.map(c=>c.id)).size===ids.length&&value.checks.every(c=>c.passed&&ids.includes(c.id));
    const exactChecks=last?.verificationChecks?.length===3&&last.verificationChecks.every((c,i)=>c.name===['typecheck','unit','build'][i]&&c.code===0);
    const report=run.repositoryReport,repository=run.repository;
    const baselineIds=report?.baseline?.checks.map(c=>c.id)??[];
    const frozenSource=!!report&&!!repository&&report.suiteHash===suite&&report.revision===repository.revision&&report.profileId===repository.id&&report.sourceHash===run.sourceHash;
    const frozenChecks=baselineIds.length===ids.length&&new Set(baselineIds).size===ids.length&&baselineIds.every(id=>ids.includes(id))&&report?.baseline?.suiteHash===suite&&run.baseline?.suiteHash===suite;
    const matchingAttempt=last?.patchHash===undefined||last.patchHash===candidate.patchHash;
    const verified=!!(sameHash&&candidate.status==='passed'&&complete(candidate.evaluation)&&saved?.status==='verified'&&saved.patchHash===candidate.patchHash&&saved.evaluatedPatchHash===candidate.patchHash&&matchingAttempt&&complete(independent)&&independent?.suiteHash===suite&&candidate.evaluation?.suiteHash===suite&&frozenSource&&frozenChecks&&exactChecks);
    const limitations=['Verification covers the registered checks and source commit. It does not prove every possible input or production workload.',run.backend==='sprites'?'Checks use disposable Sprite workers for reviewed owned code.':'Execution used local processes for reviewed owned code.'];
    if(!verified)limitations.unshift(integrity==='mismatch'?'The current patch does not match its independently verified hash.':'Complete independent verification records are unavailable or did not pass.');
    if(run.repositoryReport?.generation==='scripted')limitations.unshift('Scripted proposal used for integration testing. No model-generated repair was exercised.');
    if(last?.riskFlags)limitations.push(...last.riskFlags);
    return {id:candidate.id,status:candidate.status,verified,integrity,...changes(candidate),attempts:saved?.attempts.length,durationMs:finite(candidate.durationMs)?candidate.durationMs:undefined,tokens:finite(candidate.tokens)?candidate.tokens:undefined,summary:last?.summary??candidate.reasoning,explanation:last?.explanation,improvements:verified?observedFailures.filter(check=>independent!.checks.some(c=>c.id===check.id&&c.passed)):[],limitations};
  }));
  const eligible=['ready','published'].includes(run.status)?candidates.filter(c=>c.verified):[];
  eligible.sort((a,b)=>((a.added??Infinity)+(a.removed??Infinity))-((b.added??Infinity)+(b.removed??Infinity))||(a.attempts??Infinity)-(b.attempts??Infinity)||a.id.localeCompare(b.id));
  const recommended=eligible[0]?.id;
  const recommendationReason=recommended?(eligible.length===1?`Fix ${recommended.toUpperCase()} is the only candidate with a matching patch and complete independent verification.`:`Fix ${recommended.toUpperCase()} passes the same independent checks with the fewest changed lines, then the fewest attempts. Exact ties use candidate ID. This is a review aid; it does not establish lower production risk.`):'No recommendation is available until a completed run has a matching patch and complete independent verification.';
  const verified=candidates.filter(c=>c.verified);
  const identicalPatches=verified.length===2&&run.candidates.find(c=>c.id===verified[0].id)?.patchHash===run.candidates.find(c=>c.id===verified[1].id)?.patchHash;
  return {observedFailures,candidates,identicalPatches,recommended,recommendationReason};
}
