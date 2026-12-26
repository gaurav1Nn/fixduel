import { resolve, join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { createTwoFilesPatch } from 'diff';
import { Store, getStore } from './store';
import { digest, publicError, criteriaDigest } from './policy';
import { evaluate } from './evaluator';
import { LocalSandbox } from '../platform/local';
import { SpritesSandbox } from '../platform/sprites';
import { repair } from '../agent/repair';
import type { Workspace, Sandbox } from '../platform/types';
import type { Candidate } from './types';
import { previews } from './resources';
import { publicationManifest } from './publish';
const jobs=globalThis as unknown as {proofJobs?:Map<string,AbortController>};
export const activeJobs=()=>jobs.proofJobs??=new Map();
export const dataRoot=()=>resolve(/*turbopackIgnore: true*/ process.env.PROOF_DATA_DIR||'.proof');
export const artifactRoot=(id:string)=>join(dataRoot(),'artifacts',id);
export function launch(id:string){if(activeJobs().size)throw new Error('Another operation is already active.');const controller=new AbortController();activeJobs().set(id,controller);void executeRun(id,getStore(),controller).finally(()=>activeJobs().delete(id));}
export function abortRun(id:string){getStore().cancel(id);activeJobs().get(id)?.abort();}
export async function selectRepair(id:string,candidateId:string){
 const store=getStore(),run=store.require(id),candidate=run.candidates.find(c=>c.id===candidateId);
 if(run.status!=='ready'||candidate?.status!=='passed')throw new Error('Select a passed repair after evaluation.');
 if(activeJobs().size)throw new Error('Wait for the active operation to finish.');
 const controller=new AbortController();activeJobs().set(id,controller);const prefix=`proof-${id.replaceAll('-','').slice(0,10)}`;
 const sandbox:Sandbox=run.backend==='sprites'?new SpritesSandbox(prefix):new LocalSandbox();let workspace:Workspace|undefined;
 try{await previews().clear(store);const name=`${prefix}-preview-${candidate.id}`;store.mutate(id,r=>{r.resources.push(name);});workspace=await sandbox.create(name);for(const f of candidate.files)await sandbox.write(workspace,f.path,f.content);await sandbox.start(workspace);previews().retain(id,workspace,sandbox,store);store.mutate(id,r=>{r.selectedCandidate=candidate.id;r.candidates.find(c=>c.id===candidate.id)!.previewUrl=workspace!.url;});return store.require(id);}catch(e){if(workspace)await sandbox.destroy(workspace);throw e;}finally{activeJobs().delete(id);}
}
export async function executeRun(id:string,store:Store,controller:AbortController){
  const initial=store.require(id);const prefix=`proof-${id.replaceAll('-','').slice(0,10)}`;
  const sandbox:Sandbox=initial.backend==='sprites'?new SpritesSandbox(prefix):new LocalSandbox();const workspaces:Workspace[]=[];let keep:Workspace|undefined;
  const check=()=>{const r=store.require(id);if(controller.signal.aborted||r.cancelRequested)throw new Error('Run cancelled.');if(r.approvedCriteriaHash!==criteriaDigest(r.criteria))throw new Error('Acceptance criteria changed after approval.');};
  const update=(fn:(r:ReturnType<Store['require']>)=>void)=>store.mutate(id,r=>{check();fn(r);});
  const event=(stage:string,message:string,level:'info'|'success'|'warning'|'error'='info')=>store.event(id,stage,message,level);
  try{
    check();await previews().clear(store);store.transition(id,'baseline');event('baseline',`Preparing the owned booking fixture on ${sandbox.kind==='sprites'?'Fly.io Sprites':'local development processes'}.`);
    update(r=>{r.resources.push(`${prefix}-a`,`${prefix}-b`);});
    const a=await sandbox.create(`${prefix}-a`);workspaces.push(a);update(r=>{r.resources.push(a.id);});const original=await sandbox.read(a,'booking.mjs');const server=await sandbox.read(a,'server.mjs');update(r=>{r.baselineFiles=[{path:'booking.mjs',hash:digest(original)},{path:'server.mjs',hash:digest(server)}];});
    const b=await sandbox.fork(a,`${prefix}-b`);workspaces.push(b);update(r=>{r.sourceHash=digest(original);r.resources.push(b.id);});event('baseline','Both workspaces share the same source baseline.');
    const url=await sandbox.start(a);check();const baseline=await evaluate(url,a.evaluationToken,join(artifactRoot(id),'baseline'),controller.signal);update(r=>{r.baseline=baseline;});
    await mkdir(artifactRoot(id),{recursive:true});await writeFile(join(artifactRoot(id),'baseline.json'),JSON.stringify(baseline,null,2));
    if(baseline.infrastructureError)throw new Error(baseline.infrastructureError);
    if(baseline.passed||!baseline.reproduced)throw new Error('The reported race was not reproduced. No repair was attempted.');
    event('baseline',`Bug reproduced. ${baseline.checks.filter(c=>!c.passed).length} of ${baseline.checks.length} business checks failed.`,'success');
    store.transition(id,'repairing');
    await Promise.all(initial.candidates.map(async(candidate,i)=>{
      const workspace=i===0?a:b;const start=Date.now();update(r=>{r.candidates[i].status='repairing';r.candidates[i].resource=workspace.id;});event('repairing',`${candidate.name} started a real ${initial.agent} repair attempt.`);
      try{
        const result=await repair({source:original,report:initial.report,criteria:initial.criteria,strategy:i===0?'Make the smallest correct atomic allocation and identity fix.':'Develop an independent implementation with an explicit transaction or serialized reservation boundary. Preserve the contract.',directory:join(dataRoot(),'agent',id,candidate.id),signal:controller.signal,provider:initial.agent});check();
        for(const f of result.files)await sandbox.write(workspace,f.path,f.content);
        const changed=result.files.map(f=>createTwoFilesPatch(f.path,f.path,original,f.content,'baseline',candidate.name)).join('\n');const hash=digest(JSON.stringify(result.files));
        update(r=>{Object.assign(r.candidates[i],{files:result.files,diff:changed,patchHash:hash,reasoning:result.summary,tokens:result.tokens,model:result.model,durationMs:Date.now()-start,status:'evaluating'});});
        await writeFile(join(artifactRoot(id),`candidate-${candidate.id}.patch`),changed);event('repairing',`${candidate.name} produced a patch. It still needs independent evaluation.`,'success');
      }catch(e){if(controller.signal.aborted)throw e;update(r=>{r.candidates[i].status='error';r.candidates[i].error=publicError(e);r.candidates[i].durationMs=Date.now()-start;});event('repairing',`${candidate.name} could not produce a repair. ${publicError(e)}`,'error');}
    }));
    check();await sandbox.destroy(b);event('evaluating','Candidate B archived. Its resource slot is released for clean evaluation.');store.transition(id,'evaluating');
    for(let i=0;i<2;i++){
      check();const candidate=store.require(id).candidates[i];if(candidate.status==='error')continue;
      update(r=>{r.resources.push(`${prefix}-eval-${candidate.id}`);});const e=await sandbox.fork(a,`${prefix}-eval-${candidate.id}`);workspaces.push(e);
      try{
        // Local forks copy current A, so replace the baseline before applying the
        // candidate. On Sprites, fork always uses the original checkpoint.
        await sandbox.write(e,'booking.mjs',original);for(const file of candidate.files)await sandbox.write(e,file.path,file.content);
        const target=await sandbox.start(e);const result=await evaluate(target,e.evaluationToken,join(artifactRoot(id),candidate.id),controller.signal);check();
        update(r=>{const c=r.candidates[i];c.evaluation=result;c.evaluatedPatchHash=c.patchHash;c.status=result.passed?'passed':'failed';c.error=result.infrastructureError;c.releaseHash=digest(JSON.stringify(publicationManifest(r,c)));});
        await writeFile(join(artifactRoot(id),`candidate-${candidate.id}.json`),JSON.stringify(result,null,2));
        event('evaluating',`${candidate.name}: ${result.checks.filter(c=>c.passed).length}/${result.checks.length} checks passed.${result.infrastructureError?' Browser evidence failed.':''}`,result.passed?'success':'warning');
      }catch(err){if(controller.signal.aborted)throw err;update(r=>{r.candidates[i].status='error';r.candidates[i].error=publicError(err);});event('evaluating',`${candidate.name} evaluation failed. ${publicError(err)}`,'error');}
      finally{await sandbox.destroy(e);}
    }
    const run=store.require(id);const best=run.candidates.filter(c=>c.status==='passed').sort((x,y)=>(x.diff.length-y.diff.length))[0];
    if(best){await sandbox.destroy(a);update(r=>{r.resources.push(`${prefix}-preview`);});const preview=await sandbox.create(`${prefix}-preview`);workspaces.push(preview);for(const f of best.files)await sandbox.write(preview,f.path,f.content);await sandbox.start(preview);check();keep=preview;previews().retain(id,preview,sandbox,store);update(r=>{r.selectedCandidate=best.id;r.candidates.find(c=>c.id===best.id)!.previewUrl=preview.url;});event('review','A verified patch is ready for your review. The synthetic preview is available for 15 minutes or until the next run.','success');}
    else event('review','Neither candidate passed all required checks. The evidence is preserved; no patch can be published.','warning');
    store.transition(id,'ready');
  }catch(e){const cancelled=controller.signal.aborted||store.require(id).cancelRequested;if(!cancelled)store.mutate(id,r=>{r.status='failed';r.error=publicError(e);});event(cancelled?'cancelled':'failed',cancelled?'Run cancelled. Cleaning up owned resources.':publicError(e),cancelled?'warning':'error');}
  finally{
    for(const w of workspaces)if(w!==keep)try{await sandbox.destroy(w);}catch(e){event('cleanup',`Cleanup needs attention for ${w.id}. ${publicError(e)}`,'warning');}
  }
}
