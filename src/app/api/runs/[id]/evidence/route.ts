import {getStore} from '@/core/store';
import {isOwner,fail} from '@/core/http';
import {renderRepositoryEvidence} from '@/repository/evidence';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  if(!isOwner(request))return new Response('Not found',{status:404});
  try{
    const {id}=await params,store=getStore(),run=store.get(id);
    if(!run?.repository)return new Response('Not found',{status:404});
    const body=await renderRepositoryEvidence(run,store.events(id));
    return new Response(body,{headers:{'Content-Type':'text/html; charset=utf-8','Content-Disposition':`attachment; filename="fixduel-${run.id}-evidence.html"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"}});
  }catch(error){return fail(error);}
}
