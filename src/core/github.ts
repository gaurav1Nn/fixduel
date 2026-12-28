import { existsSync,readFileSync } from 'node:fs';
import { mkdir,writeFile,rename,readFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { command } from './process';
import { digest,publicError } from './policy';
import { SpriteApi,flyctlBinary } from '../platform/sprites';

export interface GitHubConfig {mode:'remote'|'direct';gateway:string;coordinator:string;org:string;repo?:string;base?:string}
export class GitHubApiError extends Error {
 constructor(public status:number,message:string){super(message);this.name='GitHubApiError';}
}
const configPath=()=>resolve(process.env.PROOF_DATA_DIR||'.proof','github.json');
export function getGitHubConfig():GitHubConfig|undefined{
 let saved:GitHubConfig|undefined;const path=configPath();if(existsSync(path))saved=JSON.parse(readFileSync(path,'utf8'));
 const gateway=process.env.PROOF_GITHUB_GATEWAY||saved?.gateway;if(!gateway)return undefined;
 return {mode:process.env.PROOF_GITHUB_MODE==='direct'?'direct':process.env.PROOF_GITHUB_MODE==='remote'?'remote':process.env.PROOF_GITHUB_GATEWAY?'direct':saved?.mode||'remote',gateway,coordinator:process.env.PROOF_COORDINATOR||saved?.coordinator||'proof-coordinator',org:process.env.FLY_ORG||saved?.org||'personal',repo:process.env.PROOF_GITHUB_REPO||saved?.repo,base:process.env.PROOF_GITHUB_BASE||saved?.base||'main'};
}
export async function saveGitHubConfig(config:GitHubConfig){if(config.repo)assertSelectedDestination(config.repo,config.base);const path=configPath();await mkdir(resolve(path,'..'),{recursive:true});const temp=path+'.'+Date.now()+'.tmp';await writeFile(temp,JSON.stringify(config),{mode:0o600});await rename(temp,path);}
export function parseConnector(data:any){
 if(data.match==='restricted')throw new Error('GitHub is connected but this coordinator has no access. Grant only the coordinator access in Fly.io.');
 if(data.match!=='connected')throw new Error('Connect GitHub in Fly.io and grant the private coordinator access first.');
 const gateway=data.connector?.gateway_base_url;if(typeof gateway!=='string'||!/^http:\/\/sprite\.internal\/v1\/gateway\/github\/[a-zA-Z0-9_-]+\/?$/.test(gateway))throw new Error('GitHub connector returned an invalid gateway.');
 return {gateway};
}
export async function discoverGitHub(){
 const previous=getGitHubConfig();if(previous?.mode==='direct'){const client=new GitHubClient(previous);const user=await client.request('/user');return {connected:true,login:user.login,repo:previous.repo,base:previous.base,mode:'direct',config:previous};}
 const coordinator=process.env.PROOF_COORDINATOR||previous?.coordinator||'proof-coordinator',org=process.env.FLY_ORG||previous?.org||'personal';
 const local=process.env.PROOF_GITHUB_MODE==='direct';let data:any;
 if(local){const result=await command('sprite-env',['connectors','find','github'],{timeout:30_000});if(result.code!==0)throw new Error('Unable to discover the GitHub connector.');data=JSON.parse(result.stdout);}
 else{const result=await command(flyctlBinary(),['sprites','connectors','find','-o',org,'-s',coordinator,'github','--json'],{timeout:60_000});if(result.code!==0)throw new Error('Unable to discover GitHub. Verify Fly.io login and coordinator access.');data=JSON.parse(result.stdout);}
 if(data.match!=='connected')return {connected:false,match:data.match,setupUrl:data.connector?.setup_url||data.connector?.manage_url,message:data.match==='restricted'?'Grant GitHub access to this coordinator.':'Authorize GitHub in Fly.io, then check the connection again.'};
 const parsed=parseConnector(data);const config:GitHubConfig={mode:local?'direct':'remote',gateway:parsed.gateway,coordinator,org,repo:previous?.repo,base:previous?.base||'main'};
 const user=await new GitHubClient(config).request('/user');await saveGitHubConfig(config);
 return {connected:true,login:user.login,repo:config.repo,base:config.base,mode:config.mode,config};
}

export class GitHubClient {
 constructor(public config:GitHubConfig,private platform:Pick<SpriteApi,'exec'>=new SpriteApi(undefined,config.org)){}
 async request(path:string,method='GET',data?:unknown):Promise<any>{
  if(!path.startsWith('/')||path.startsWith('//')||path.includes('://')||/[\r\n\\]/.test(path))throw new Error('Invalid GitHub API path.');
  const url=this.config.gateway.replace(/\/$/,'')+path;let status:number,body:any;
  if(this.config.mode==='remote'){
   // This code executes on the private coordinator. The Fly gateway attaches
   // OAuth credentials there; no GitHub token is returned to this process.
   const script='(async()=>{const q=JSON.parse(Buffer.from(process.argv.slice(1).join(""),"base64").toString());const r=await fetch(q.url,{method:q.method,headers:{"Content-Type":"application/json",Accept:"application/vnd.github+json"},body:q.data===undefined?undefined:JSON.stringify(q.data),signal:AbortSignal.timeout(20000)});let body;try{body=await r.json()}catch{body=null}process.stdout.write(JSON.stringify({status:r.status,body}))})().catch(()=>{console.error("GitHub gateway request failed");process.exit(1)})';
   const encoded=Buffer.from(JSON.stringify({url,method,data})).toString('base64');const chunks=encoded.match(/.{1,6000}/g)||[];
   if(chunks.length>120)throw new Error('GitHub request exceeds the coordinator transport limit.');
   const result=await this.platform.exec(this.config.coordinator,['node','-e',script,...chunks],30_000);const response=JSON.parse(result.stdout);status=response.status;body=response.body;
  }else{
   const response=await fetch(url,{method,headers:{'Content-Type':'application/json',Accept:'application/vnd.github+json'},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(20_000)});status=response.status;try{body=await response.json();}catch{body=null;}
  }
  if(status<200||status>=300)throw new GitHubApiError(status,`GitHub returned HTTP ${status}.${status===403?' Check connector scope and repository permissions.':status===422?' The name may already be in use or the request conflicts with existing content.':''}`);
  if(body===null&&status!==204)throw new Error('GitHub returned an invalid response.');return body;
 }
}
function validRepo(repo:string){if(!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo)||repo.split('/').some(x=>x==='.'||x==='..'))throw new Error('Use an owner/repository name.');}
export async function verifyFixtureRepository(client:Pick<GitHubClient,'request'>,repo:string){
 validRepo(repo);const meta=await client.request(`/repos/${repo}`);if(!meta.permissions?.push)throw new Error('GitHub account needs push access to this owned fixture repository.');
 const base=meta.default_branch;if(typeof base!=='string'||!base)throw new Error('Repository has no default branch.');
 const head=await client.request(`/repos/${repo}/git/ref/heads/${encodeURIComponent(base)}`);const sha=head.object?.sha;if(!sha)throw new Error('Repository baseline commit is missing.');
 for(const path of ['booking.mjs','server.mjs']){const file=await client.request(`/repos/${repo}/contents/${path}?ref=${encodeURIComponent(sha)}`);const original=await readFile(resolve('fixtures/booking',path),'utf8');if(typeof file.content!=='string'||digest(Buffer.from(file.content,'base64').toString('utf8'))!==digest(original))throw new Error(`Repository baseline does not match the owned fixture (${path}). No existing files were changed.`);}
 return {repo:meta.full_name||repo,base,url:meta.html_url};
}
export async function createFixtureRepository(client:Pick<GitHubClient,'request'>,name:string,approved:boolean){
 if(approved!==true)throw new Error('Explicitly approve creation of this private demo repository.');
 if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(name)||name==='.'||name==='..')throw new Error('Choose a repository name using letters, numbers, dashes or underscores.');
 const user=await client.request('/user');if(!user.login)throw new Error('GitHub account identity is missing.');
 assertSelectedDestination(`${user.login}/${name}`);
 const created=await client.request('/user/repos','POST',{name,description:'Owned synthetic booking fixture for Proof release verification',private:true,auto_init:true,has_projects:false,has_wiki:false,allow_auto_merge:false});
 const repo=created.full_name;if(repo!==`${user.login}/${name}`)throw new Error('GitHub created an unexpected repository. Stop and inspect it before continuing.');const base=created.default_branch||'main';
 // No existing sha is supplied: this can only create files, never overwrite.
 try{for(const path of ['booking.mjs','server.mjs'])await client.request(`/repos/${repo}/contents/${path}`,'PUT',{message:`Add owned Proof baseline ${path}`,branch:base,content:Buffer.from(await readFile(resolve('fixtures/booking',path),'utf8')).toString('base64')});}
 catch{throw new Error(`Private repository ${repo} was created, but fixture setup is incomplete. No existing repository was overwritten. Inspect it before retrying.`);}
 return {repo,base,url:created.html_url};
}
export async function completeFixtureRepository(client:Pick<GitHubClient,'request'>,repo:string,approved:boolean){
 if(approved!==true)throw new Error('Explicitly approve completion of this private fixture.');validRepo(repo);assertSelectedDestination(repo);
 const user=await client.request('/user'),meta=await client.request(`/repos/${repo}`);
 if(meta.owner?.login!==user.login||!meta.private||!meta.permissions?.push||meta.description!=='Owned synthetic booking fixture for Proof release verification')throw new Error('Only the connected account’s private Proof demo fixture can be resumed.');
 const base=meta.default_branch;assertSelectedDestination(repo,base);
 for(const path of ['booking.mjs','server.mjs']){
  const original=await readFile(resolve('fixtures/booking',path),'utf8');let file:any;
  try{file=await client.request(`/repos/${repo}/contents/${path}`);}catch(e){if(!/HTTP 404\b/.test(String(e)))throw e;}
  if(file){if(typeof file.content!=='string'||digest(Buffer.from(file.content,'base64').toString('utf8'))!==digest(original))throw new Error(`Existing ${path} differs from the baseline. It will not be overwritten.`);continue;}
  await client.request(`/repos/${repo}/contents/${path}`,'PUT',{message:`Complete owned Proof baseline ${path}`,branch:base,content:Buffer.from(original).toString('base64')});
 }
 return {repo,base,url:meta.html_url};
}

export function assertSelectedDestination(repo:string,base?:string){if(process.env.PROOF_GITHUB_REPO&&process.env.PROOF_GITHUB_REPO!==repo)throw new Error('GitHub destination conflicts with the server environment. Update that setting before selecting another repository.');if(base&&process.env.PROOF_GITHUB_BASE&&process.env.PROOF_GITHUB_BASE!==base)throw new Error('GitHub destination branch conflicts with the server environment.');}
export function assertGitHubProposal(proposal:{repo:string;patchHash:string;baselineFiles:{path:string;hash:string}[]},config:{repo?:string},current:{path:string;hash:string}[],run?:any){
 assertSelectedDestination(proposal.repo);if(config.repo&&config.repo!==proposal.repo)throw new Error('Approved GitHub destination differs from the configured destination.');
 const baseline=(files:{path:string;hash:string}[])=>JSON.stringify([...files].sort((a,b)=>a.path.localeCompare(b.path)));
 if(!Array.isArray(proposal.baselineFiles)||proposal.baselineFiles.length!==2||baseline(proposal.baselineFiles)!==baseline(current))throw new Error('The evaluated baseline changed. Prepare and evaluate a new proposal.');
 if(run&&(run.publicationTarget?.repo!==proposal.repo||run.candidates.find((c:any)=>c.id==='b')?.patchHash!==proposal.patchHash||baseline(run.baselineFiles||[])!==baseline(proposal.baselineFiles)))throw new Error('Saved run does not match this approved proposal and patch.');
}
