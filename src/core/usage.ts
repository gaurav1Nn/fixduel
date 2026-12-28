import type {Run} from './types';

export interface UsageItem {
  id:string;
  title:string;
  createdAt:string;
  project:string;
  projectId:string;
  kind:'booking'|'monitor'|'replay'|'scripted'|'repair';
  status:string;
  backend:Run['backend'];
  durationMs:number|null;
  qaTokens:number;
  tokens:number;
  partial:boolean;
}

const count=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;

export function usageItem(run:Run):UsageItem {
  const report=run.repositoryReport;
  const qaTokens=run.qa?.mode==='codex'?run.qa.tokens:0;
  const item:UsageItem={
    id:run.id,title:run.title,createdAt:run.createdAt,
    project:run.repository?.name??'Booking demo',projectId:run.repository?.id??'',
    kind:'repair',backend:run.backend,
    status:run.status==='checked'&&run.baseline?(run.baseline.passed?'clean':'regression'):run.reason??run.status,
    durationMs:count(report?.durationMs)?report.durationMs:null,
    qaTokens:count(qaTokens)?qaTokens:0,tokens:count(qaTokens)?qaTokens:0,
    partial:run.qa?.mode==='codex'&&(!count(qaTokens)||qaTokens===0),
  };

  if(run.monitored||run.qa?.mode==='replay'||report?.generation==='none'){
    item.kind=run.monitored?'monitor':'replay';
  }else if(report?.generation==='scripted'){
    // Synthetic model totals in test runs are never treated as real model usage.
    item.kind='scripted';
  }else if(report){
    // The engine total already contains the planner and all repair attempts.
    const attempts=report.candidates.flatMap(c=>c.attempts);
    const recorded=attempts.reduce((total,a)=>total+(count(a.tokens)?a.tokens:0),item.qaTokens);
    item.tokens=count(report.tokens)&&report.tokens>=item.qaTokens?report.tokens:recorded;
    item.partial||=!report.usageKnown||report.status==='running'||report.tokens!==recorded||
      attempts.some(a=>!count(a.tokens)||a.tokens===0);
  }else{
    // Booking saves separate, potentially overlapping step times. Never infer
    // runtime from changes to the assignment or time spent awaiting approval.
    if(run.fixture==='booking'){
      item.kind='booking';
      const times=[run.baseline?.durationMs,...run.candidates.flatMap(c=>[c.durationMs,c.evaluation?.durationMs])].filter(count);
      if(times.length)item.durationMs=times.reduce((sum,time)=>sum+time,0);
    }else if(!['awaiting_approval','queued','baseline','cancelled'].includes(run.status)){
      item.partial=true;
    }
    for(const candidate of run.candidates){
      if(count(candidate.tokens)&&candidate.tokens>0)item.tokens+=candidate.tokens;
      else if(candidate.status!=='pending')item.partial=true;
    }
  }
  return item;
}

export function summarizeUsage(items:UsageItem[]){
  const totals={tokens:0,qaTokens:0,durationMs:0,timed:0,monitors:0,partial:0};
  for(const item of items){
    totals.tokens+=item.tokens;
    totals.qaTokens+=item.qaTokens;
    if(item.durationMs!==null){totals.durationMs+=item.durationMs;totals.timed++;}
    if(item.kind==='monitor')totals.monitors++;
    if(item.partial)totals.partial++;
  }
  return totals;
}

export function estimateCost(tokens:number,rate:string):number|null {
  if(!count(tokens)||!/^([0-9]+(\.[0-9]+)?|\.[0-9]+)$/.test(rate.trim()))return null;
  const dollars=Number(rate);
  const amount=tokens*dollars/1_000_000;
  return dollars>0&&Number.isFinite(amount)?amount:null;
}

const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
export function displayCost(value:number){return value>0&&value<0.01?'<$0.01':usd.format(value);}
