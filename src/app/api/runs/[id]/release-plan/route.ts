import {requireOwner} from '@/core/http';
import {getStore} from '@/core/store';
import {releasePlan} from '@/repository/release-plan';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const headers={'Cache-Control':'private, no-store'};
const error=(status:number,message:string)=>Response.json({error:message},{status,headers});

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  try{requireOwner(request);}catch{return error(401,'Owner authentication required.');}
  if(new URL(request.url).search)return error(400,'The saved selection determines the release plan.');
  try{
    const {id}=await params;
    const store=getStore(),run=store.get(id);
    if(!run?.repository)return error(404,'Repository run not found.');
    if(!run.selectedCandidate||!['ready','published'].includes(run.status))return error(409,'Wait for a completed repair and select a fix.');
    const plan=await releasePlan(run,request.signal);
    if(JSON.stringify(store.get(id))!==JSON.stringify(run))return error(409,'The run changed. Review the current selection.');
    return Response.json(plan,{headers});
  }catch{return error(422,'The saved release evidence could not be reviewed.');}
}
