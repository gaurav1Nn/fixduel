import {getStore} from '@/core/store';
import {body,requireOwner} from '@/core/http';
import {investigationProjects,isAppProject} from '@/repository/app-checks';
import {briefing,dismissReport} from '@/repository/briefing';
import {InvestigationError,configureInvestigation,requestInvestigation,runInvestigations,createHuntAssignment} from '@/repository/investigations';

export const runtime='nodejs';
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const invalid=()=>json({error:'Choose a valid briefing action.'},400);
async function handle(request:Request,write:boolean){
  try{requireOwner(request);}catch(error){return json({error:'Owner access on the same origin is required.'},/Cross-origin/.test(String(error))?403:401);}
  try{
    if(new URL(request.url).search)return invalid();
    const store=getStore();
    if(!write)return json(await briefing(store));
    const data=await body(request);
    const exact=(...fields:string[])=>['profileId','configurationHash','action',...fields].every(key=>Object.hasOwn(data,key))
      &&Object.keys(data).length===3+fields.length;
    const project=(await investigationProjects()).find(p=>p.summary.id===data.profileId);
    if(!project||project.summary.configurationHash!==data.configurationHash)return json({error:'The project changed. Refresh the Inbox.'},409);
    if(data.action==='configure'&&exact('version','mode','budget','hour','timeZone','runnerHash')){
      await configureInvestigation(store,project,data);
    }else if(data.action==='investigate'&&exact('version')){
      await requestInvestigation(store,project,data.version);
      void runInvestigations(store).catch(()=>console.warn('The investigation could not start. The coordinator will check the queue again.'));
    }else if(data.action==='repair'&&!isAppProject(project)&&exact('version','id')&&typeof data.id==='string'){
      const run=await createHuntAssignment(store,project,data.id,data.version);
      return json({id:run.id});
    }else if(data.action==='dismiss'&&exact('id','dismiss')&&typeof data.id==='string'&&typeof data.dismiss==='boolean'){
      await dismissReport(store,project,data.id,data.dismiss);
    }else return invalid();
    return json({ok:true});
  }catch(error){
    if(error instanceof InvestigationError)return json({error:error.message},409);
    return json({error:'Could not load the briefing. Check the repository settings and try again.'},write?400:503);
  }
}
export function GET(request:Request){return handle(request,false);}
export function POST(request:Request){return handle(request,true);}
