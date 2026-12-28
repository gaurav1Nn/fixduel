import {requireOwner} from '@/core/http';
import {getStore} from '@/core/store';
import {repairPreview,repairSource} from '@/repository/repair-draft';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  try{requireOwner(request);}
  catch{return Response.json({error:'Owner authentication required.'},{status:401,headers});}
  try{
    const {id}=await params;
    const source=await repairSource(getStore(),id);
    return Response.json(repairPreview(source),{headers});
  }catch{
    return Response.json({error:'This check is unavailable or its repository changed. Run the checks on the current revision first.'},{status:409,headers});
  }
}
