import type {ApprovedRepository} from './catalog';
import {command} from '../core/process';
import {isAbsolute} from 'node:path';

export type PrSourceTransport=typeof command;

export async function ensurePrCommits(project:ApprovedRepository,base:string,head:string,signal:AbortSignal,transport:PrSourceTransport=command):Promise<void>{
  if(![base,head].every(commit=>typeof commit==='string'&&commit.trim()===commit&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)))throw new Error('Choose full immutable PR commit IDs.');
  const repository=project?.summary?.github?.repo,parts=typeof repository==='string'?repository.split('/'):[];
  if(typeof repository!=='string'||repository.trim()!==repository||parts.length!==2
    ||!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(parts[0])||!/^[a-z0-9_.-]{1,100}$/i.test(parts[1])||['.','..','.git'].includes(parts[1].toLowerCase()))throw new Error('Choose a registered GitHub repository.');
  const source=project.profile.repository.path;
  if(typeof source!=='string'||!isAbsolute(source)||/[\x00-\x1f\x7f]/.test(source))throw new Error('Choose a registered local repository.');
  const cancelled=()=>{if(signal.aborted)throw new Error('PR source synchronization was cancelled.');};
  cancelled();
  const env:NodeJS.ProcessEnv=Object.assign(Object.create(null),{GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'});
  for(const key of ['PATH','HOME','TMPDIR','LANG'])if(process.env[key]!==undefined)env[key]=process.env[key];
  const args=['--no-pager','--no-replace-objects','--no-lazy-fetch','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','credential.interactive=false','-c','maintenance.auto=false','-c','gc.auto=0','-c','protocol.allow=never','-c','protocol.https.allow=always','-C',project.profile.repository.path];
  const exists=async(commit:string)=>{
    cancelled();
    const result=await transport('git',[...args,'cat-file','-e',`${commit}^{commit}`],{signal,timeout:30_000,env});
    cancelled();return result.code===0;
  };
  try{
    const commits=[...new Set([base,head])],missing:string[]=[];
    for(const commit of commits)if(!await exists(commit))missing.push(commit);
    if(!missing.length)return;
    cancelled();
    const fetched=await transport('git',[...args,'fetch','--no-tags','--recurse-submodules=no','--no-write-fetch-head','--no-auto-maintenance','--no-prune','--refmap=','--',`https://github.com/${repository}.git`,...missing],{signal,timeout:120_000,env});
    cancelled();
    if(fetched.code!==0)throw new Error();
    for(const commit of commits)if(!await exists(commit))throw new Error();
  }catch{
    cancelled();throw new Error('Unable to synchronize the registered PR commit objects.');
  }
}
