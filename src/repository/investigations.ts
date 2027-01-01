import type {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {digest} from '../core/policy';
import type {Store} from '../core/store';
import {requireApprovedRepository,type ApprovedRepository} from './catalog';
import {appBudget,investigationProjects,isAppProject,loadAppProject,runAppChecks,type InvestigationProject} from './app-checks';
import {domainFor,regressionMemory,scenarioRunner,type QaPlan} from './qa';
import {memoryContext} from './team-memory';
import {huntPlan,huntRunnerHash,huntScript,runHunt,type HuntResult} from './hunt-runner';
import {huntExamples} from './hunt-examples';
import {isImmutablePrImage} from './pr-worker-image';

export class InvestigationError extends Error {}
export type InvestigationMode='observer'|'investigator'|'repair';
interface Settings {
  version:number; mode:InvestigationMode; budget:number; hour:number; timeZone:string;
  configurationHash:string; runnerHash:string; enabledAt:string; requested?:boolean;
}
interface Investigation {
  id:string; at:string; status:'running'|'cancelled'|'completed'|'inconclusive';
  configurationHash:string; runnerHash:string; result?:HuntResult; assignment?:string;
}
export interface InvestigationState extends Settings {
  exampleCount?:number; paused:boolean; unavailable?:string; usedToday:boolean;
  latest?:Investigation & {stale:boolean};
  earlier:(Investigation & {stale:boolean})[];
}
const scopeOf=({profile}:InvestigationProject)=>digest(JSON.stringify([profile.id,profile.repository.path]));
const changed='The investigation settings changed. Refresh and review the current settings.';
const noRepair='Choose a current confirmed failure with Repair engineer enabled.';
async function runnerFor(project:InvestigationProject){
  return isAppProject(project)?project.runnerHash:huntRunnerHash();
}
async function currentProject(project:InvestigationProject){
  if(!isAppProject(project))return requireApprovedRepository(project.summary.id);
  const app=await loadAppProject();
  if(!app||app.unavailable)throw new InvestigationError(changed);
  return app;
}
function unavailable(project:InvestigationProject){
  if(isAppProject(project))return project.unavailable;
  if(project.summary.execution==='sprites'||!domainFor(project.summary.id))return 'Scheduled scenarios require a local pricing or booking profile.';
  if(!isImmutablePrImage(process.env.PROOF_PR_WORKER_IMAGE))return 'Configure a pinned Docker worker image to enable investigations.';
}

function clock(at:Date,timeZone:string){
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
  const parts=Object.fromEntries(formatter.formatToParts(at).map(p=>[p.type,p.value]));
  return {date:parts.year+'-'+parts.month+'-'+parts.day,hour:Number(parts.hour)};
}

function records<T>(store:Store,project:InvestigationProject,work:(db:DatabaseSync,scope:string,settings:Settings|undefined)=>T){
  return store.transaction(db=>{
    db.exec(`CREATE TABLE IF NOT EXISTS investigation_settings(scope TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS investigations(id TEXT PRIMARY KEY,scope TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS investigations_project ON investigations(scope)`);
    const scope=scopeOf(project);
    const row=db.prepare('SELECT data FROM investigation_settings WHERE scope=?').get(scope);
    return work(db,scope,row?JSON.parse(String(row.data)):undefined);
  });
}
function save(db:DatabaseSync,scope:string,settings:Settings){
  db.prepare('INSERT OR REPLACE INTO investigation_settings VALUES(?,?)').run(scope,JSON.stringify(settings));
}
function recent(db:DatabaseSync,scope:string,limit=1):Investigation[]{
  return db.prepare('SELECT data FROM investigations WHERE scope=? ORDER BY rowid DESC LIMIT ?').all(scope,limit)
    .map(row=>JSON.parse(String(row.data)));
}
function update(db:DatabaseSync,item:Investigation){
  db.prepare('UPDATE investigations SET data=? WHERE id=?').run(JSON.stringify(item),item.id);
}
function used(item:Investigation|undefined,now:Date,zone:string){
  return !!item&&clock(new Date(item.at),zone).date>=clock(now,zone).date;
}
function matches(settings:Settings|Investigation,project:InvestigationProject,hash:string){
  return settings.configurationHash===project.summary.configurationHash&&settings.runnerHash===hash;
}

export function investigationState(store:Store,project:InvestigationProject,hash:string,now=new Date()):InvestigationState{
  return records(store,project,(db,scope,saved)=>{
    const settings:Settings=saved??{version:0,mode:'observer',hour:2,budget:isAppProject(project)?appBudget:12,timeZone:'UTC',configurationHash:project.summary.configurationHash,runnerHash:hash,enabledAt:''};
    const [latest,...earlier]=recent(db,scope,7).map(item=>({...item,stale:!matches(item,project,hash)}));
    const reason=hash?unavailable(project):'Check the investigation runner and approved examples on the server.';
    return {...settings,runnerHash:hash,configurationHash:project.summary.configurationHash,unavailable:reason,
      paused:settings.mode!=='observer'&&(!matches(settings,project,hash)||!!reason),
      usedToday:used(latest,now,settings.timeZone),latest,earlier};
  });
}

export async function configureInvestigation(store:Store,project:InvestigationProject,input:Record<string,unknown>,now=new Date()){
  const {version,mode,hour,budget,timeZone,runnerHash}=input;
  if((mode!=='observer'&&mode!=='investigator'&&mode!=='repair')||
    typeof budget!=='number'||!Number.isInteger(budget)||budget<1||budget>24||
    typeof hour!=='number'||!Number.isInteger(hour)||hour<0||hour>23||
    typeof timeZone!=='string'||!timeZone||timeZone.length>80)throw new InvestigationError('Choose a valid mode, hour, time zone and 1 to 24 scenarios.');
  try{clock(now,timeZone);}catch{throw new InvestigationError('Choose a valid time zone.');}
  if(isAppProject(project)&&(mode==='repair'||budget!==appBudget))
    throw new InvestigationError('App investigations support only the three fixed checks and cannot create repairs.');
  const hash=await runnerFor(project).catch(()=>'');
  if(mode!=='observer'){
    const reason=unavailable(project);
    if(reason)throw new InvestigationError(reason);
    if(!hash||hash!==runnerHash)throw new InvestigationError(changed);
  }
  return records(store,project,(db,scope,saved)=>{
    if((saved?.version??0)!==version)throw new InvestigationError(changed);
    const latest=recent(db,scope)[0];
    if(latest?.status==='running')update(db,{...latest,status:'cancelled'});
    save(db,scope,{version:Number(version)+1,mode,budget,hour,timeZone,runnerHash:hash,configurationHash:project.summary.configurationHash,enabledAt:now.toISOString()});
  });
}

export async function requestInvestigation(store:Store,project:InvestigationProject,version:unknown,now=new Date()){
  const hash=await runnerFor(project);
  records(store,project,(db,scope,saved)=>{
    if(!saved||saved.version!==version||saved.mode==='observer'||!matches(saved,project,hash)||unavailable(project))throw new InvestigationError(changed);
    if(saved.requested||used(recent(db,scope)[0],now,saved.timeZone))throw new InvestigationError('An investigation is already queued or has used today’s budget.');
    save(db,scope,{...saved,requested:true});
  });
}

// Never backfill hours before opt-in. The first tick after sleep catches up on
// today's scheduled work only. A manual request spends the same daily budget.
function due(settings:Settings,now:Date){
  if(settings.requested)return true;
  const local=clock(now,settings.timeZone),start=clock(new Date(settings.enabledAt),settings.timeZone);
  return local.hour>=settings.hour&&(start.date<local.date||start.date===local.date&&start.hour<settings.hour);
}
function admit(store:Store,project:InvestigationProject,hash:string,now:Date){
  return records(store,project,(db,scope,saved)=>{
    const latest=recent(db,scope)[0];
    // We already own the global execution slot. An older running record lost its coordinator.
    if(latest?.status==='running')update(db,{...latest,status:'inconclusive'});
    if(!saved||saved.mode==='observer'||!matches(saved,project,hash)||unavailable(project)||!due(saved,now)||used(latest,now,saved.timeZone))return;
    const item:Investigation={id:randomUUID(),at:now.toISOString(),status:'running',runnerHash:hash,configurationHash:project.summary.configurationHash};
    db.prepare('INSERT INTO investigations VALUES(?,?,?)').run(item.id,scope,JSON.stringify(item));
    save(db,scope,{...saved,requested:false});
    const seed=parseInt(digest(scope+clock(now,saved.timeZone).date).slice(0,7),16);
    return {item,settings:saved,seed};
  });
}

export async function runInvestigations(store:Store,options:{now?:Date; runner?:typeof runHunt; appRunner?:typeof runAppChecks}={}){
  const projects=await investigationProjects();
  let standardHash:Promise<string>|undefined;
  for(const project of projects){
    const hash=isAppProject(project)?project.runnerHash:await (standardHash??=huntRunnerHash().catch(()=>''));
    if(!hash)continue;
    const now=options.now??new Date();
    const state=investigationState(store,project,hash,now);
    if(state.mode==='observer'||state.paused||state.latest?.status!=='running'&&(state.usedToday||!due(state,now)))continue;
    let claim;
    try{claim=store.claimPlanner();}catch{return;}
    try{
      const job=admit(store,project,hash,now);
      if(!job)continue;
      const {item,settings,seed}=job;
      const controller=new AbortController();
      const keep=()=>store.heartbeatExecution(claim)&&records(store,project,(_db,_scope,saved)=>saved?.version===settings.version);
      const timer=setInterval(()=>{try{if(!keep())controller.abort();}catch{controller.abort();}},1000);
      timer.unref();
      let result:HuntResult|undefined;
      try{
        const current=await currentProject(project);
        if(!matches(settings,current,await runnerFor(current))||!keep())throw new InvestigationError(changed);
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(isAppProject(current)?900_000:120_000)]);
        const observed=isAppProject(current)
          ?await (options.appRunner??runAppChecks)(current,seed,signal)
          :await (options.runner??runHunt)(store,current,seed,settings.budget,signal,hash);
        const after=await currentProject(project);
        if(observed.seed===seed&&observed.runnerHash===hash&&observed.revision===project.summary.revision&&
          observed.cases.length===settings.budget&&matches(settings,after,await runnerFor(after))&&!signal.aborted&&keep())result=observed;
      }catch{/* Infrastructure and stale inputs never establish a business failure. */}
      finally{clearInterval(timer);}
      records(store,project,(db,scope,saved)=>{
        const latest=recent(db,scope)[0];
        if(latest?.id===item.id&&latest.status==='running'&&saved?.version===settings.version)
          update(db,{...item,status:result?'completed':'inconclusive',result});
      });
    }finally{store.releaseExecution(claim);}
  }
}

export async function createHuntAssignment(store:Store,project:ApprovedRepository,id:unknown,version:unknown){
  const examples=await huntExamples();
  const [hash,script,runner,current]=await Promise.all([huntRunnerHash(examples),huntScript(),scenarioRunner(),requireApprovedRepository(project.summary.id)]);
  if(current.summary.configurationHash!==project.summary.configurationHash||unavailable(project))throw new InvestigationError(changed);
  const memory=regressionMemory(store,project),notes=memoryContext(store,project);
  return records(store,project,(db,scope,saved)=>{
    const item=recent(db,scope,7).find(row=>row.id===id);
    if(!saved||saved.version!==version||saved.mode!=='repair'||!matches(saved,project,hash)||!item||item.status!=='completed'||
      !matches(item,project,hash)||!item.result?.proposal||item.result.revision!==project.summary.revision)throw new InvestigationError(noRepair);
    if(item.assignment)return store.require(item.assignment);
    const result=item.result,failures=result.cases.filter(c=>c.status==='failed');
    const plan=huntPlan(project.summary.id,result.seed,result.cases.length,examples);
    if(!failures.length||plan.some((p,i)=>p.id!==result.cases[i].id||p.name!==result.cases[i].name))throw new InvestigationError(noRepair);
    const qa:QaPlan={mode:'memory',tokens:0,cases:memory,runnerHash:digest(runner),
      hunt:{id:item.id,seed:result.seed,plan,scriptHash:digest(script),runnerHash:hash,failed:failures.map(c=>c.id)}};
    const report=[result.proposal,'On approved commit '+result.revision+' with seed '+result.seed+'.',
      ...failures.map(c=>c.name+' — '+c.detail),'Keep all other approved checks passing.'].join('\n').slice(0,5000);
    const run=store.createRepository({title:('Repair · '+failures[0].name).slice(0,160),report},project,qa,notes);
    update(db,{...item,assignment:run.id});
    return run;
  });
}
