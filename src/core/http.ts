import { safeEqual, publicError } from './policy';
export function isOwner(request:Request){
  const token=process.env.PROOF_OWNER_TOKEN;
  if(token){const bearer=request.headers.get('authorization')?.replace(/^Bearer /,'');const cookie=request.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith('proof_owner='))?.slice(12);return safeEqual(bearer||cookie||'',token);}
  const host=new URL(request.url).hostname;return process.env.NODE_ENV!=='production'&&['127.0.0.1','localhost','[::1]'].includes(host);
}
export function requireOwner(request:Request){
  if(!isOwner(request))throw new Error('Owner authentication required. Open owner access to connect.');
  requireSameOrigin(request);
}
export function requireSameOrigin(request:Request){const origin=request.headers.get('origin');if(origin&&origin!==new URL(process.env.PROOF_ORIGIN||request.url).origin)throw new Error('Cross-origin actions are not allowed.');}
export async function body(request:Request){const value=await request.text();if(value.length>12_000)throw new Error('Request body is too large.');try{return JSON.parse(value);}catch{throw new Error('A JSON request body is required.');}}
export const fail=(error:unknown)=>Response.json({error:publicError(error)},{status:error instanceof Error&&/authentication/.test(error.message)?401:400});
