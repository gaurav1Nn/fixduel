import {requireOwner,fail} from '@/core/http';
import {getStore} from '@/core/store';
import {usageItem} from '@/core/usage';

export const runtime='nodejs';
export async function GET(request:Request){
  try{
    requireOwner(request);
    return Response.json({items:getStore().all().map(usageItem)},{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return fail(error);}
}
