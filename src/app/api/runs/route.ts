import { getStore } from '@/core/store';
import { body,fail,requireOwner } from '@/core/http';
export const runtime='nodejs';export const dynamic='force-dynamic';
export function GET(){return Response.json(getStore().list());}
export async function POST(request:Request){try{requireOwner(request);const data=await body(request);return Response.json(getStore().create({title:data.title,report:data.report,fixture:data.fixture}),{status:201});}catch(e){return fail(e);}}
