import { readFile,writeFile } from 'node:fs/promises';
import { getGitHubConfig,GitHubClient } from '../src/core/github';
import { getStore } from '../src/core/store';
import { digest } from '../src/core/policy';
async function main(){
 const id=(await readFile('.proof/github-release/live-run.txt','utf8')).trim(),run=getStore().require(id),config=getGitHubConfig();if(!config||!run.publication||!run.publishedUrl)throw new Error('No completed GitHub publication to verify.');
 const client=new GitHubClient(config),repo=run.publicationTarget!.repo,number=new URL(run.publishedUrl).pathname.split('/').at(-1);if(!/^\d+$/.test(number||''))throw new Error('Invalid PR URL.');
 const pr=await client.request(`/repos/${repo}/pulls/${number}`),files=await client.request(`/repos/${repo}/pulls/${number}/files?per_page=100`);const candidate=run.candidates.find(c=>c.id===run.publication!.candidate)!;
 if(pr.merged||pr.state!=='open'||files.length!==1||files[0].filename!=='booking.mjs')throw new Error('PR changed unexpected files or merge state.');
 for(const expected of candidate.files){const actual=await client.request(`/repos/${repo}/contents/${expected.path}?ref=${pr.head.sha}`);if(digest(Buffer.from(actual.content,'base64').toString('utf8'))!==digest(expected.content))throw new Error('Remote PR bytes differ from the evaluated patch.');}
 const report={repo,url:pr.html_url,state:pr.state,merged:pr.merged,changedFiles:files.map((x:any)=>x.filename),patchHash:candidate.patchHash,remoteBytesMatch:true,checks:candidate.evaluation?.checks.length,run:id};await writeFile('.proof/github-release/published-verification.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e instanceof Error?e.message:'Verification failed.');process.exitCode=1;});
