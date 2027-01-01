import { mkdir,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { getStore } from '../src/core/store';
import { digest,assertPublishable } from '../src/core/policy';
import { LocalSandbox } from '../src/platform/local';
import { evaluate } from '../src/core/evaluator';
async function main(){
 const run=getStore().require('0e1fe0ef-8911-4284-86f2-e28337645328'),candidate=run.candidates.find(c=>c.id==='b')!;assertPublishable(candidate,candidate.patchHash!);if(digest(JSON.stringify(candidate.files))!==candidate.patchHash)throw new Error('Stored candidate changed.');
 const sandbox=new LocalSandbox(),prefix=`proof-gh-${Date.now().toString(36)}`,directory=resolve('.proof/github-release');await mkdir(directory,{recursive:true});const baseline=await sandbox.create(prefix+'-baseline'),repaired=await sandbox.create(prefix+'-repaired');
 try{const baselineFiles=await Promise.all(['booking.mjs','server.mjs'].map(async path=>({path,hash:digest(await sandbox.read(baseline,path))})));const before=await evaluate(await sandbox.start(baseline),baseline.evaluationToken,join(directory,'baseline'));for(const f of candidate.files)await sandbox.write(repaired,f.path,f.content);const after=await evaluate(await sandbox.start(repaired),repaired.evaluationToken,join(directory,'repaired'));if(before.passed||before.infrastructureError||before.inconclusive||before.checks.find(c=>c.id==='race')?.passed!==false||!after.passed)throw new Error('Fresh baseline/repair verification failed.');
 const proposal={baselineFiles,repo:'gaurav1Nn/proof-booking-fixture',private:true,sourceRun:run.id,sourceCandidate:candidate.id,patchHash:candidate.patchHash,files:candidate.files,summary:candidate.reasoning,before,after};await writeFile(join(directory,'proposal.json'),JSON.stringify(proposal,null,2));await writeFile(join(directory,'candidate-b.patch'),candidate.diff);console.log(JSON.stringify({repo:proposal.repo,private:true,sourceRun:run.id,candidate:candidate.id,patchHash:proposal.patchHash,baselineFailures:before.checks.filter(c=>!c.passed).length,checks:after.checks.length,passed:after.passed,proposalPath:join(directory,'proposal.json')},null,2));
 }finally{await sandbox.destroy(baseline);await sandbox.destroy(repaired);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
