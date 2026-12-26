import { assertPublishable, digest,criteriaDigest } from './policy';
import { getStore } from './store';
import { SUITE_HASH } from './evaluator';
import type { Run,Candidate } from './types';
export function publicationManifest(run:Run,candidate:Candidate){return {run:run.id,candidate:candidate.id,patch:candidate.patchHash,baseline:run.baselineFiles,criteria:run.approvedCriteriaHash,suite:candidate.evaluation?.suiteHash,destination:run.publicationTarget};}
export function assertPublicationContext(run:Run,candidate:Candidate,approvedHash:string,releaseHash:string,target:{repo:string;base:string}){
 assertPublishable(candidate,approvedHash);
 if(!['ready','published'].includes(run.status))throw new Error('Wait for completed evaluation.');
 if(run.publication&&(run.publication.candidate!==candidate.id||run.publication.hash!==approvedHash))throw new Error('A different candidate was already published for this run.');
 if(run.publicationTarget?.repo!==target.repo||run.publicationTarget?.base!==target.base)throw new Error('Publication destination changed. Create and evaluate a new run.');
 if(run.approvedCriteriaHash!==criteriaDigest(run.criteria)||candidate.evaluation?.suiteHash!==SUITE_HASH||run.baseline?.suiteHash!==SUITE_HASH)throw new Error('Acceptance suite changed. Evaluate a new run.');
 if(!candidate.evaluation?.passed||!candidate.releaseHash||candidate.releaseHash!==releaseHash||digest(JSON.stringify(publicationManifest(run,candidate)))!==releaseHash)throw new Error('Release manifest changed. Review the complete evaluated release again.');
 if(!run.baselineFiles?.some(f=>f.path==='server.mjs')||!run.baselineFiles.some(f=>f.path==='booking.mjs'))throw new Error('Complete baseline is required.');
}
const locks=globalThis as unknown as {proofPublicationLocks?:Set<string>};
export async function publish(id:string,candidateId:string,approvedHash:string,releaseHash:string){const pending=locks.proofPublicationLocks??=new Set();if(pending.has(id))throw new Error('Publication is already in progress.');pending.add(id);try{return await publishLocked(id,candidateId,approvedHash,releaseHash);}finally{pending.delete(id);}}
async function publishLocked(id:string,candidateId:string,approvedHash:string,releaseHash:string){
  const store=getStore(),run=store.require(id),candidate=run.candidates.find(c=>c.id===candidateId);if(!candidate)throw new Error('Candidate not found.');
  assertPublishable(candidate,approvedHash);if(digest(JSON.stringify(candidate.files))!==approvedHash)throw new Error('Patch bytes changed after evaluation.');
  const repo=process.env.PROOF_GITHUB_REPO;const base=process.env.PROOF_GITHUB_BASE||'main';const gateway=process.env.PROOF_GITHUB_GATEWAY;
  if(!repo||!/^[-\w.]+\/[-\w.]+$/.test(repo)||!gateway)throw new Error('Connect the GitHub connector and configure an owned fixture repository before publication. You can download the verified patch now.');
  assertPublicationContext(run,candidate,approvedHash,releaseHash,{repo,base});if(run.publication)return run.publication.url;
  const api=async(path:string,method='GET',data?:unknown)=>{const r=await fetch(`${gateway.replace(/\/$/,'')}/repos/${repo}${path}`,{method,headers:{'Content-Type':'application/json',Accept:'application/vnd.github+json'},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(20_000)});if(!r.ok)throw new Error(`GitHub returned HTTP ${r.status}.`);return r.json();};
  const head=await api(`/git/ref/heads/${encodeURIComponent(base)}`);const commit=await api(`/git/commits/${head.object.sha}`);
  // Only publish against the original fixture bytes, never arbitrary or changed code.
  for(const file of run.baselineFiles!){const current=await api(`/contents/${file.path}?ref=${encodeURIComponent(head.object.sha)}`);if(digest(Buffer.from(current.content,'base64').toString('utf8'))!==file.hash)throw new Error('The target repository changed. Evaluate its current source before publishing.');}
  const blobs=await Promise.all(candidate.files.map(async f=>({path:f.path,mode:'100644',type:'blob',sha:(await api('/git/blobs','POST',{content:f.content,encoding:'utf-8'})).sha})));
  const tree=await api('/git/trees','POST',{base_tree:commit.tree.sha,tree:blobs});const created=await api('/git/commits','POST',{message:`Repair booking integrity — Proof ${id.slice(0,8)}`,tree:tree.sha,parents:[head.object.sha]});
  const latest=await api(`/git/ref/heads/${encodeURIComponent(base)}`);if(latest.object.sha!==head.object.sha)throw new Error('The base branch advanced during publication. Please re-evaluate.');
  const branch=`proof/${id.slice(0,8)}-${candidate.id}`;
  try{await api('/git/refs','POST',{ref:`refs/heads/${branch}`,sha:created.sha});}catch{const existing=await api(`/git/ref/heads/${branch}`);const existingCommit=await api(`/git/commits/${existing.object.sha}`);if(existingCommit.tree.sha!==tree.sha||existingCommit.parents?.[0]?.sha!==head.object.sha)throw new Error('A different branch already uses this publication name.');}
  const existing=await api(`/pulls?head=${encodeURIComponent(repo.split('/')[0]+':'+branch)}&state=open`);
  const pr=existing[0]||await api('/pulls','POST',{title:'Repair booking capacity and request integrity',head:branch,base,body:`This patch passed Proof's fixed business acceptance suite.\n\nRun ${id}\nPatch ${approvedHash}\nSuite ${candidate.evaluation?.suiteHash}\n\n${candidate.reasoning||''}\n\nReview required. No automatic merge.`});
  store.mutate(id,r=>{r.publishedUrl=pr.html_url;r.publication={candidate:candidate.id,hash:approvedHash,url:pr.html_url};r.status='published';r.selectedCandidate=candidate.id;});store.event(id,'published','Approved patch published as a pull request.','success');return pr.html_url as string;
}
