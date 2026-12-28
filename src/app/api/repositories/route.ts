import {requireOwner,fail} from '@/core/http';
import {approvedRepositories,repositorySummary} from '@/repository/catalog';
import {getStore} from '@/core/store';
import {regressionMemory} from '@/repository/qa';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){
  try{
    requireOwner(request);
    const profiles=(await approvedRepositories()).map(entry=>({
      ...repositorySummary(entry),memoryCount:regressionMemory(getStore(),entry).length,
    }));
    return Response.json(profiles,{headers:{'Cache-Control':'private, no-store'}});
  }
  catch(error){return fail(error);}
}
