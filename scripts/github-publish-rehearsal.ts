import { readFile,writeFile,cp,mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getStore } from '../src/core/store';
import { GitHubClient,getGitHubConfig,createFixtureRepository,completeFixtureRepository,verifyFixtureRepository,saveGitHubConfig,assertGitHubProposal } from '../src/core/github';
import { digest,validatePatch } from '../src/core/policy';
import { SUITE_HASH } from '../src/core/evaluator';
import { publicationManifest,publish } from '../src/core/publish';
async function main(){
 const proposal=JSON.parse(await readFile('.proof/github-release/proposal.json','utf8'));
 if(process.env.PROOF_APPROVE_GITHUB_CREATE!==proposal.repo||process.env.PROOF_APPROVE_GITHUB_PATCH!==proposal.patchHash)throw new Error('Exact repository creation and evaluated patch approval are required.');
 if(!proposal.after.passed||proposal.after.suiteHash!==SUITE_HASH||digest(JSON.stringify(validatePatch(proposal.files,['booking.mjs'])))!==proposal.patchHash)throw new Error('The prepared release changed. Re-evaluate before publishing.');
 const currentBaseline=await Promise.all(['booking.mjs','server.mjs'].map(async path=>({path,hash:digest(await readFile(resolve('fixtures/booking',path),'utf8'))})));
 const config=getGitHubConfig();if(!config)throw new Error('GitHub connector is not configured.');assertGitHubProposal(proposal,config,currentBaseline);const client=new GitHubClient(config);const account=await client.request('/user');if(proposal.repo.split('/')[0]!==account.login)throw new Error('Connected account changed.');
 const s=getStore(),saved='.proof/github-release/live-run.txt';let id:string;
 if(existsSync(saved)){id=(await readFile(saved,'utf8')).trim();}
 else{
  const target=process.env.PROOF_RESUME_GITHUB_SETUP===proposal.repo?await completeFixtureRepository(client,proposal.repo,true):await createFixtureRepository(client,proposal.repo.split('/')[1],true);await verifyFixtureRepository(client,target.repo);await saveGitHubConfig({...config,repo:target.repo,base:target.base});
  const run=s.create({fixture:'booking',title:'GitHub publication rehearsal · verified Candidate B',report:'Re-evaluate the previously generated Candidate B, then publish only its exact passed patch to the explicitly approved private fixture repository.'});s.approve(run.id,run.criteria);id=run.id;
  const diff=await readFile('.proof/github-release/candidate-b.patch','utf8');
  const baselineFiles=proposal.baselineFiles;
  s.mutate(id,r=>{r.status='ready';r.baseline=proposal.before;r.baselineFiles=baselineFiles;r.sourceHash=baselineFiles[0].hash;r.candidates[0].status='error';r.candidates[0].error='This publication rehearsal re-evaluates the existing Candidate B; no new model attempt was made.';const c=r.candidates[1];Object.assign(c,{status:'passed',files:proposal.files,diff,patchHash:proposal.patchHash,evaluatedPatchHash:proposal.patchHash,evaluation:proposal.after,reasoning:proposal.summary,model:'Previously generated Codex repair · freshly re-evaluated'});c.releaseHash=digest(JSON.stringify(publicationManifest(r,c)));r.selectedCandidate='b';});
  const artifacts=resolve(process.env.PROOF_DATA_DIR||'.proof','artifacts',id);await mkdir(artifacts,{recursive:true});await cp('.proof/github-release/baseline',artifacts+'/baseline',{recursive:true});await cp('.proof/github-release/repaired',artifacts+'/b',{recursive:true});await writeFile(artifacts+'/candidate-b.patch',diff);await writeFile(artifacts+'/baseline.json',JSON.stringify(proposal.before,null,2));await writeFile(artifacts+'/candidate-b.json',JSON.stringify(proposal.after,null,2));
  s.event(id,'rehearsal',`Real candidate ${proposal.sourceRun}/b was freshly evaluated against the unchanged suite. No new AI response was fabricated.`,'success');await writeFile(saved,id);
 }
 const existing=s.require(id);assertGitHubProposal(proposal,getGitHubConfig()!,currentBaseline,existing);const c=existing.candidates[1];const url=await publish(id,'b',c.patchHash!,c.releaseHash!);console.log(JSON.stringify({run:id,repo:proposal.repo,patchHash:c.patchHash,url,merged:false},null,2));
}
main().catch(e=>{console.error(e instanceof Error?e.message:'GitHub rehearsal failed.');process.exitCode=1;});
