import { body,fail,requireOwner } from '@/core/http';
import { discoverGitHub,getGitHubConfig,saveGitHubConfig,GitHubClient,verifyFixtureRepository,createFixtureRepository,completeFixtureRepository } from '@/core/github';
export const runtime='nodejs';export const dynamic='force-dynamic';
const state=globalThis as unknown as {proofGitHubSetupBusy?:boolean};
export async function GET(request:Request){try{requireOwner(request);const result=await discoverGitHub();const {config,...visible}=result as any;return Response.json(visible);}catch(e){return fail(e);}}
export async function POST(request:Request){try{
 requireOwner(request);if(state.proofGitHubSetupBusy)throw new Error('GitHub setup is already running.');const data=await body(request);const config=getGitHubConfig();if(!config)throw new Error('Check and authorize the GitHub connection first.');
 if(!['select','create','resume'].includes(data.action))throw new Error('Unknown GitHub setup action.');state.proofGitHubSetupBusy=true;
 try{const client=new GitHubClient(config);let target;
  if(data.action==='create'){if(typeof data.name!=='string')throw new Error('Choose a private repository name.');target=await createFixtureRepository(client,data.name,data.approved===true);await verifyFixtureRepository(client,target.repo);}
  else if(data.action==='resume'){if(typeof data.repo!=='string')throw new Error('Choose the private demo repository.');target=await completeFixtureRepository(client,data.repo,data.approved===true);await verifyFixtureRepository(client,target.repo);}
  else{if(typeof data.repo!=='string')throw new Error('Choose an owned fixture repository.');target=await verifyFixtureRepository(client,data.repo);}
  await saveGitHubConfig({...config,repo:target.repo,base:target.base});return Response.json({connected:true,...target});
 }finally{state.proofGitHubSetupBusy=false;}
}catch(e){return fail(e);}}
