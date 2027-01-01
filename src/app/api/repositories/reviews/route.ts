import {body,requireOwner} from '@/core/http';
import {getStore} from '@/core/store';
import {approvedRepositories} from '@/repository/catalog';
import {discoverSkills,importSkill,approveSkill,SkillError} from '@/repository/skill-library';
import {recordPatternReview,reviewPage,saveReviewPolicy,ReviewError} from '@/repository/pr-review';
import {recentChecks} from '@/repository/bug-patterns';
import {getGitHubConfig,GitHubClient} from '@/core/github';
import {loadPrManifest} from '@/repository/pr-manifest';
import {configurePrAutomation,pollPrReviewJobs,PrAutomationError} from '@/repository/pr-automation';
import {cancelPrJob,retryPrJob,PrJobError} from '@/repository/pr-jobs';
import {executeNextPrJob} from '@/repository/pr-executor';
import {prExecutionPage} from '@/repository/pr-service';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
const failure=(status:number,error:string)=>Response.json({error},{status,headers});

async function handle(request:Request,write:boolean){
  try{requireOwner(request);}catch(error){return failure(/Cross-origin/.test(String(error))?403:401,'Owner access on the same origin is required.');}
  try{
    const query=new URL(request.url).searchParams;
    if(write?query.size!==0:query.size!==1||!query.has('profileId'))throw new ReviewError(400,'Choose one approved repository.');
    const data=write?await body(request):undefined,profileId=data?.profileId??query.get('profileId');
    if(typeof profileId!=='string'||!/^[-a-z0-9]{1,64}$/.test(profileId))throw new ReviewError(400,'Choose one approved repository.');
    const project=(await approvedRepositories()).find(entry=>entry.summary.id===profileId);
    if(!project)throw new ReviewError(404,'This repository is no longer registered.');
    const store=getStore();
    let discovered;
    if(data){
      if(data.configurationHash!==project.summary.configurationHash)throw new ReviewError(409,'The repository changed. Reload before saving.');
      const exact=(...extra:string[])=>Object.keys(data).length===3+extra.length&&['profileId','configurationHash','action',...extra].every(key=>Object.hasOwn(data,key));
      if(data.action==='discover'&&exact())discovered=await discoverSkills(project);
      else if(data.action==='import'&&exact('skillId')){
        const skill=(await discoverSkills(project)).find(skill=>skill.id===data.skillId);
        if(!skill)throw new ReviewError(409,'The skill changed or is no longer available. Discover skills again.');
        importSkill(store,project,skill);
      }else if(data.action==='approve'&&exact('skillId','approved')&&typeof data.skillId==='string'&&typeof data.approved==='boolean')
        approveSkill(store,project,data.skillId,data.approved);
      else if(data.action==='policy'&&exact('skillIds','version'))saveReviewPolicy(store,project,data.skillIds,data.version,data.configurationHash);
      else if(data.action==='automatic'&&exact('enabled')&&typeof data.enabled==='boolean'){
        if(data.enabled&&!await loadPrManifest(project))throw new ReviewError(409,'Configure a trusted PR manifest before enabling automatic reviews.');
        configurePrAutomation(store,project,data.enabled);
      }else if(data.action==='poll'&&exact()){
        const config=getGitHubConfig();await pollPrReviewJobs(store,project,config?new GitHubClient(config):undefined,request.signal,true);
      }else if(data.action==='run'&&exact()){
        if(!await loadPrManifest(project))throw new ReviewError(409,'Configure a trusted PR manifest before running a job.');
        void executeNextPrJob(store,project).catch(()=>console.warn('The PR job stopped. Inspect its durable status before retrying.'));
      }else if(data.action==='cancel-job'&&exact('jobId')&&typeof data.jobId==='string')cancelPrJob(store,project,data.jobId);
      else if(data.action==='retry-job'&&exact('jobId')&&typeof data.jobId==='string')retryPrJob(store,project,data.jobId);
      else if(!(data.action==='assess'&&exact()))throw new ReviewError(400,'Choose a valid PR review action.');
      // Saving a policy also revisits checks already seen by the existing PR watcher.
      if(['assess','policy'].includes(data.action))for(const check of recentChecks(store,project).slice().reverse())recordPatternReview(store,project,check);
    }
    return Response.json({...await prExecutionPage(store,project),...(discovered?{discovered}:{})},{headers});
  }catch(error){
    if(error instanceof ReviewError||error instanceof SkillError||error instanceof PrJobError||error instanceof PrAutomationError)return failure(error.status,error.message);
    return failure(400,'PR reviews are unavailable. Check the repository registration and skill root configuration.');
  }
}
export function GET(request:Request){return handle(request,false);}
export function POST(request:Request){return handle(request,true);}
