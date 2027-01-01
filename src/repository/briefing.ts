import {digest} from '../core/policy';
import type {Store} from '../core/store';
import {investigationProjects,isAppProject,type InvestigationProject} from './app-checks';
import {huntExamples} from './hunt-examples';
import {domainFor} from './qa';
import {huntRunnerHash} from './hunt-runner';
import {investigationState,InvestigationError,type InvestigationState} from './investigations';
import {prBriefing,type PrBrief} from './pr-briefing';
import {prAutomationState} from './pr-automation';

export interface ProjectBrief {
  appChecks?:boolean;
  profileId:string;
  name:string;
  revision:string;
  investigation:InvestigationState;
  reviews:PrBrief[];
  dismissed:string[];
  reviewProblem?:string;
}

function dismissals(store:Store,project:InvestigationProject,change?:{id:string;dismiss:boolean}){
  const scope=digest(JSON.stringify([project.profile.id,project.profile.repository.path]));
  return store.transaction(db=>{
    db.exec('CREATE TABLE IF NOT EXISTS briefing_dismissed(scope TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(scope,id))');
    if(change)db.prepare(change.dismiss?'INSERT OR IGNORE INTO briefing_dismissed VALUES(?,?)':
      'DELETE FROM briefing_dismissed WHERE scope=? AND id=?').run(scope,change.id);
    return db.prepare('SELECT id FROM briefing_dismissed WHERE scope=?').all(scope).map(row=>String(row.id));
  });
}

export async function projectBrief(store:Store,project:InvestigationProject):Promise<ProjectBrief>{
  const {id:profileId,name,revision}=project.summary;
  if(isAppProject(project)){
    const investigation=investigationState(store,project,project.runnerHash);
    const visible=new Set([investigation.latest?.id,...investigation.earlier.map(i=>i.id)]);
    const dismissed=dismissals(store,project).filter(id=>visible.has(id));
    return {appChecks:true,profileId,name,revision,investigation,reviews:[],dismissed};
  }
  let reviewProblem=prAutomationState(store,project).problem;
  const reviews=await prBriefing(store,project).catch(()=>{
    reviewProblem='Could not refresh pull request evidence. Open PR reviews to check the worker.';
    return [];
  });
  const examples=await huntExamples().catch(()=>undefined),domain=domainFor(profileId);
  const hash=examples?await huntRunnerHash(examples).catch(()=>''):'';
  const investigation=investigationState(store,project,hash);
  if(examples&&domain)investigation.exampleCount=examples[domain].length;
  const visible=new Set([...reviews.map(r=>r.reportId),investigation.latest?.id,...investigation.earlier.map(i=>i.id)]);
  const dismissed=dismissals(store,project).filter(id=>visible.has(id));
  return {profileId,name,revision,investigation,reviews,dismissed,reviewProblem};
}

export async function briefing(store:Store){
  return Promise.all((await investigationProjects()).map(project=>projectBrief(store,project)));
}

// Dismissals refer to one immutable report. They never suppress a later PR revision.
export async function dismissReport(store:Store,project:InvestigationProject,id:string,dismiss:boolean){
  const {reviews,investigation}=await projectBrief(store,project);
  if(!reviews.some(r=>r.reportId===id)&&![investigation.latest,...investigation.earlier].some(i=>i?.id===id))
    throw new InvestigationError('The report changed. Reload the briefing.');
  dismissals(store,project,{id,dismiss});
}
