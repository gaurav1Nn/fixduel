import fs from 'node:fs';
import {requireOwner} from '@/core/http';
import {getGitHubConfig,GitHubClient,parseConnector} from '@/core/github';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};

export async function GET(request:Request){
  try{
    if(!process.env.PROOF_OWNER_TOKEN)throw new Error();
    requireOwner(request);
  }catch{return Response.json({error:'Owner authentication required.'},{headers,status:401});}
  let sprite=false,github=false;
  try{
    sprite=fs.statSync(/*turbopackIgnore: true*/ '/.sprite/api.sock',{throwIfNoEntry:false})?.isSocket()===true;
    // Discovery can persist a new configuration. This probe only reads an existing one.
    const config=sprite&&getGitHubConfig();
    if(config&&config.mode==='direct'){
      parseConnector({match:'connected',connector:{gateway_base_url:config.gateway}});
      const user=await new GitHubClient(config).request('/user','GET');
      github=typeof user?.login==='string'&&user.login.trim().length>0;
    }
  }catch{ /* Connector diagnostics and identity must stay on the coordinator. */ }
  return Response.json({sprite,github},{headers});
}
