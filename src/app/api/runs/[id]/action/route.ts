import { getStore } from '@/core/store';
import { body,fail,requireOwner } from '@/core/http';
import { abortRun,launch,selectRepair,activeJobs } from '@/core/orchestrator';
import { publish } from '@/core/publish';
export const runtime='nodejs';
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){try{requireOwner(request);const {id}=await params;const data=await body(request),s=getStore();
  if(data.action==='approve')return Response.json(s.approve(id,data.criteria));
  if(data.action==='start'){if(activeJobs().size)throw new Error('The previous operation is still finishing cleanup.');const r=s.queue(id);launch(id);return Response.json(r);}
  if(data.action==='cancel'){abortRun(id);return Response.json(s.require(id));}
  if(data.action==='select')return Response.json(await selectRepair(id,data.candidate));
  if(data.action==='publish'){if(typeof data.hash!=='string'||typeof data.candidate!=='string'||typeof data.releaseHash!=='string')throw new Error('Approve the exact evaluated patch.');return Response.json({url:await publish(id,data.candidate,data.hash,data.releaseHash)});}
  throw new Error('Unknown action.');
}catch(e){return fail(e);}}
