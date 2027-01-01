import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {digest} from '../core/policy';
import type {Store} from '../core/store';
import type {ApprovedRepository,RepositorySummary} from './catalog';
import type {HuntInput} from './hunt-runner';
import {parseScenario,planQA,type QaDraft,type Scenario,type ScenarioDomain} from './qa-planner';

// These additional inputs can come only from a verified investigation repair.
// The QA planner and report parser continue to accept the original scenarios.
export type ReplayInput=Scenario
  | {kind:'charge'|'checkout';mills:number;quantity:number}
  | {kind:'rebook'|'ownership';count:number};
export interface QaCase {
  id:string;
  name:string;
  input:ReplayInput;
  sourceRun?:string;
  sourceRevision?:string;
  sourceCandidate?:'a'|'b';
}
export interface QaPlan {
  mode:'codex'|'quick'|'memory'|'replay'|'ci';
  tokens:number;
  runnerHash:string;
  cases:QaCase[];
  hunt?:{id:string;seed:number;plan:HuntInput[];scriptHash:string;runnerHash:string;failed:string[]};
}

export function domainFor(id:string):ScenarioDomain|undefined {
  if(id==='owned-pricing')return 'pricing';
  if(id==='owned-booking')return 'booking';
}
export const scenarioRunner=()=>readFile(resolve('fixtures/repository/scenarios.mjs'),'utf8');
export const qaSuiteHash=(base:string,plan?:QaPlan)=>plan?digest(JSON.stringify({base,plan})):base;

export function withQA(summary:RepositorySummary,plan?:QaPlan):RepositorySummary {
  if(!plan)return summary;
  const criteria=[...summary.criteria,...plan.cases.map(c=>c.name)];
  if(plan.hunt)criteria.push(...plan.hunt.plan.map(c=>'Investigation · '+c.name));
  if(plan.mode==='replay')criteria.push('Run checks only. Do not attempt repairs or publish changes.');
  if(plan.mode==='ci')criteria.push('Reproduce a failing local CI command before attempting repairs. All three project commands and all business checks must pass twice.');
  return {...summary,criteria,suiteHash:qaSuiteHash(summary.suiteHash,plan)};
}

function description(input:ReplayInput) {
  if('mills' in input){
    const unit=(input.mills/1000).toFixed(input.mills%10?3:2);
    const total=(Math.round(input.mills*input.quantity/10)/100).toFixed(2);
    return input.quantity+' × $'+unit+' must cost $'+total+(input.kind==='checkout'?' and the receipt must match.':'.');
  }
  if('cents' in input){
    const dollars=(input.cents/100).toFixed(2);
    return input.kind==='receipt'
      ? 'A $'+dollars+' charge displays as USD '+input.cents/100+'.'
      : input.quantity+' × $'+dollars+' must cost $'+(input.quantity*input.cents/100).toFixed(2)+'.';
  }
  if(input.kind==='race')return input.count+' simultaneous customers can book the last seat only once.';
  if(input.kind==='retry')return input.count+' simultaneous retries must return the same booking.';
  if(input.kind==='ownership')return input.count+' other users must be unable to cancel the booking.';
  if(input.kind==='rebook')return input.count+' delayed cancellations must preserve the replacement booking.';
  return input.count+' simultaneous cancellations must restore exactly one seat.';
}

const numbers=['zero','one','two','three','four','five','six','seven','eight','nine','ten'];
const count=(text:string)=>numbers.includes(text)?numbers.indexOf(text):Number(text);
const cents=(text:string)=>Math.round(Number(text)*100);

// Parse only explicit inputs. Never use an observed overcharge as the expected price.
function quickDraft(domain:ScenarioDomain,report:string):QaDraft {
  const text=report.toLowerCase();
  let primary:Scenario;
  let extra:Scenario[];
  if(domain==='pricing'){
    const charge=text.match(/(?<![\w.$+-])(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:(?:items?|units?|products?)\s+at\s*|[×x@]\s*)?\$(\d+(?:\.\d{1,2})?)(?!\d|[.,]\d)/);
    const receipt=text.match(/\breceipt\s+(?:for|of|on)\s+\$(\d+(?:\.\d{1,2})?)(?!\d|[.,]\d)/);
    if(charge)primary=parseScenario(domain,{kind:'charge',cents:cents(charge[2]),quantity:count(charge[1])});
    else if(receipt)primary=parseScenario(domain,{kind:'receipt',cents:cents(receipt[1]),quantity:1});
    else throw new Error('Include a quantity and unit price like “3 items at $12.49” or “receipt for $20”. Use up to two decimal places.');
    extra=[{kind:'charge',quantity:7,cents:1},{kind:'charge',quantity:0,cents:523},{kind:'receipt',quantity:1,cents:1234},{kind:'charge',quantity:12,cents:0}];
  }else{
    const match=text.match(/(?<![\w.+-])(\d+|two|three|four|five|six|seven|eight)\s+(?:(?:simultaneous|concurrent|overlapping)\s+)?(people|customers|users|reservations|bookings|retries|cancellations)\b/);
    if(!match)throw new Error('Describe 2–8 simultaneous users, retries or cancellations. For example, “4 people book the last seat”.');
    const kind=match[2]==='retries'?'retry':match[2]==='cancellations'?'cancel':'race';
    primary=parseScenario(domain,{kind,count:count(match[1])});
    extra=[{kind:'retry',count:5},{kind:'cancel',count:4},{kind:'race',count:8}];
  }
  const challenges=extra.map(c=>parseScenario(domain,c)).filter(c=>JSON.stringify(c)!==JSON.stringify(primary)).slice(0,3);
  return {primary,challenges,tokens:0};
}

// Retain numeric inputs only. Canonicalize equivalent cases so a later
// customer report of the exact same defect does not run a second copy.
function replayInput(domain:ScenarioDomain,item:HuntInput):ReplayInput|undefined{
  if('mills' in item){
    const {kind,mills,quantity}=item;
    if(domain!=='pricing'||item.id!==`hunt-${kind}-${mills}-${quantity}`
      ||!Number.isSafeInteger(mills)||mills<0||mills>10_000_000
      ||!Number.isSafeInteger(quantity)||quantity<0||quantity>1000)return;
    if(kind==='checkout'||kind==='charge'&&mills%10!==0)return {kind,mills,quantity};
    if(kind==='charge'||kind==='receipt'&&quantity===1&&mills%10===0)return {kind,cents:mills/10,quantity};
  }else{
    const {kind,count}=item;
    if(domain==='booking'&&item.id===`hunt-${kind}-${count}`&&Number.isSafeInteger(count)&&count>=2&&count<=8
      &&['race','retry','rebook','ownership'].includes(kind))return {kind,count};
  }
}

/** Learn only reported or confirmed failures that the exact patch independently fixed. */
export function regressionMemory(store:Store,registration:ApprovedRepository):QaCase[]{
  const domain=domainFor(registration.profile.id);
  if(!domain)return [];
  const found=new Map<string,QaCase>();
  for(const run of store.verifiedHistory(registration.profile)){
    if(!run.qa||!run.repository||run.baseline?.suiteHash!==run.repository.suiteHash)continue;
    const hunt=run.qa.hunt;
    const targets=hunt?hunt.plan.filter(item=>hunt.failed.includes(item.id)).map(item=>({id:item.id,input:replayInput(domain,item)}))
      :run.qa.cases.filter(item=>item.id==='report-case').map(item=>({id:item.id,input:parseScenario(domain,item.input)}));
    const verified=run.candidates.flatMap(c=>{
      const record=run.repositoryReport?.candidates.find(r=>r.id===c.id);
      const attempt=record?.attempts.at(-1),result=attempt?.verification;
      if(c.status!=='passed'||record?.status!=='verified'||!c.diff||c.patchHash!==digest(c.diff)
        ||c.patchHash!==c.evaluatedPatchHash||c.patchHash!==record.evaluatedPatchHash
        ||c.patchHash!==record.patchHash||c.patchHash!==attempt?.patchHash
        ||!result?.passed||result.suiteHash!==run.repository?.suiteHash)return [];
      return [{id:c.id,checks:result.checks}];
    });
    for(const {id,input} of targets){
      if(!input||run.baseline.checks.find(c=>c.id===id)?.passed!==false)continue;
      const fixes=verified.filter(c=>c.checks.some(check=>check.id===id&&check.passed));
      const fix=fixes.find(c=>c.id===run.selectedCandidate)??fixes[0];
      if(!fix)continue;
      const key=JSON.stringify(input);
      if(!found.has(key))found.set(key,{id:'memory-'+digest(key).slice(0,16),input,name:'Regression · '+description(input),
        sourceRun:run.id,sourceRevision:run.repository.revision,sourceCandidate:fix.id});
      if(found.size===12)return [...found.values()];
    }
  }
  return [...found.values()];
}

async function askPlanner(store:Store,planner:typeof planQA,domain:ScenarioDomain,report:string,signal:AbortSignal) {
  const claim=store.claimPlanner();
  const controller=new AbortController();
  const timer=setInterval(()=>{
    try{if(!store.heartbeatExecution(claim))controller.abort();}
    catch{controller.abort();}
  },1000);
  timer.unref();
  try{
    const combined=AbortSignal.any([signal,controller.signal]);
    const draft=await planner(domain,report,combined);
    combined.throwIfAborted();
    return draft;
  }finally{clearInterval(timer);store.releaseExecution(claim);}
}

export async function prepareQA(store:Store,registration:ApprovedRepository,mode:unknown,report:string,signal:AbortSignal,planner=planQA):Promise<QaPlan|undefined>{
  if(mode!==undefined&&mode!=='quick'&&mode!=='codex'&&mode!=='replay'&&mode!=='ci')throw new Error('Invalid QA mode.');
  const domain=domainFor(registration.profile.id);
  const memory=regressionMemory(store,registration);
  if(mode==='ci')return {mode,cases:memory,tokens:0,runnerHash:digest(await scenarioRunner())};
  if(!domain){
    if(mode)throw new Error('This repository has no registered scenario adapter.');
    return;
  }
  if(!mode&&!memory.length)return;
  if(mode==='replay'&&!memory.length)throw new Error('No verified cases have been saved for this repository yet.');
  const cases:QaCase[]=[];
  let tokens=0;
  if(mode==='codex'||mode==='quick'){
    const draft=mode==='codex'?await askPlanner(store,planner,domain,report,signal):quickDraft(domain,report);
    tokens=draft.tokens;
    if(tokens>=registration.profile.budgets.maxTokens)throw new Error('QA used the available token budget. No repair has started.');
    for(const [i,value] of [draft.primary,...draft.challenges].entries()){
      const input=parseScenario(domain,value);
      cases.push({id:i?'qa-'+i:'report-case',input,name:(i?'QA '+i:'Reported case')+' · '+description(input)});
    }
  }
  for(const saved of memory){
    const same=cases.find(c=>JSON.stringify(c.input)===JSON.stringify(saved.input));
    if(same){same.sourceRun=saved.sourceRun;same.sourceRevision=saved.sourceRevision;}
    else cases.push(saved);
  }
  return {mode:mode??'memory',cases,tokens,runnerHash:digest(await scenarioRunner())};
}
