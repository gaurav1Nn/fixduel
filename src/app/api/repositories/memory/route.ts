import {body,requireOwner} from '@/core/http';
import {getStore} from '@/core/store';
import {approvedRepositories} from '@/repository/catalog';
import {changeMemory,MemoryError,projectMemory} from '@/repository/team-memory';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const headers={'Cache-Control':'private, no-store'};
const failure=(status:number,error:string)=>Response.json({error},{status,headers});

async function handle(request:Request,write:boolean) {
  try{requireOwner(request);}catch{return failure(401,'Owner authentication required.');}
  const query=new URL(request.url).searchParams;
  if(write?query.size!==0:query.size!==1)return failure(400,'Choose one approved repository.');
  const data=write?await body(request).catch(()=>undefined):undefined;
  const profileId=write?data?.profileId:query.get('profileId');
  if(typeof profileId!=='string'||!/^[-a-z0-9]{1,64}$/.test(profileId))return failure(400,'Choose one approved repository.');
  try{
    const registration=(await approvedRepositories()).find(entry=>entry.profile.id===profileId);
    if(!registration)return failure(404,'This repository is no longer registered.');
    const store=getStore();
    if(data)changeMemory(store,registration,data);
    return Response.json(projectMemory(store,registration),{headers});
  }catch(error){
    if(error instanceof MemoryError)return failure(error.status,error.message);
    return failure(500,'Repository memory is unavailable. Check the local database and repository registration.');
  }
}

export function GET(request:Request){return handle(request,false);}
export function POST(request:Request){return handle(request,true);}
