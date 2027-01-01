import {body,fail,requireOwner} from '@/core/http';
import {getGitHubConfig,GitHubClient} from '@/core/github';
import {ensureRecovered} from '@/core/orchestrator';
import {getStore} from '@/core/store';
import {bugPatterns,checkBranch,checkPull,commentFor,dismissWarning,mutePattern,openWarnings,postComment,recentChecks,watchPulls,watchState} from '@/repository/bug-patterns';
import type {PatternCheck,PatternPage} from '@/repository/bug-pattern-types';
import {requireApprovedRepository,type ApprovedRepository} from '@/repository/catalog';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};

function page(registration:ApprovedRepository):PatternPage{
  const store=getStore();
  const shown=(check:PatternCheck)=>({...check,
    comment:check.source.kind==='pull'&&check.findings.some(finding=>finding.level!=='existing')?commentFor(check):undefined});
  return {
    profileId:registration.summary.id,github:registration.summary.github?.repo,patterns:bugPatterns(store,registration),watch:watchState(store,registration),
    warnings:openWarnings(store,registration).map(shown),checks:recentChecks(store,registration).map(shown),
  };
}
function client(){
  const config=getGitHubConfig();
  if(!config)throw new Error('Connect GitHub in Connections first, or check a local branch.');
  return new GitHubClient(config);
}

export async function GET(request:Request){
  try{
    requireOwner(request);
    return Response.json(page(await requireApprovedRepository(new URL(request.url).searchParams.get('profileId'))),{headers});
  }catch(error){return fail(error);}
}

export async function POST(request:Request){
  try{
    requireOwner(request);ensureRecovered();
    const data=await body(request),store=getStore();
    const exact=(...keys:string[])=>Object.keys(data).length===keys.length+2&&keys.every(key=>Object.hasOwn(data,key));
    const registration=await requireApprovedRepository(data.profileId);
    if(data.action==='check'&&exact('branch'))await checkBranch(store,registration,data.branch,request.signal);
    else if(data.action==='check'&&exact('pull'))await checkPull(store,registration,data.pull,client(),request.signal);
    else if(data.action==='mute'&&exact('patternId','muted')&&typeof data.muted==='boolean')mutePattern(store,registration,data.patternId,data.muted);
    else if(data.action==='watch'&&exact('enabled')&&typeof data.enabled==='boolean')watchPulls(store,registration,data.enabled);
    else if(data.action==='dismiss'&&exact('checkId'))dismissWarning(store,registration,data.checkId);
    else if(data.action==='comment'&&exact('checkId'))await postComment(store,registration,data.checkId,client());
    else throw new Error('Choose a valid bug pattern action.');
    return Response.json(page(registration),{headers});
  }catch(error){return fail(error);}
}
