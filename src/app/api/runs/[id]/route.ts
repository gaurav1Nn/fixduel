import { getStore } from '@/core/store';
import { fail } from '@/core/http';
export const dynamic='force-dynamic';
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){try{const {id}=await params;const s=getStore();return Response.json({run:s.require(id),events:s.events(id)});}catch(e){return fail(e);}}
