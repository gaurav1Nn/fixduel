import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {Store} from '../src/core/store';
import {requireApprovedRepository} from '../src/repository/catalog';
import {executeRepositoryRun} from '../src/repository/dashboard';
import {reviewRepository} from '../src/repository/review';
import {renderRepositoryEvidence} from '../src/repository/evidence';
import {flags} from './repository-args';
import {publicError} from '../src/core/policy';
import {saveRehearsalPointer,localRehearsalInput} from '../src/repository/rehearsal';

async function main(){
  const args=flags(process.argv.slice(2),['profile','report']);
  const registration=await requireApprovedRepository(args.profile||'owned-pricing');
  const input=localRehearsalInput(registration.summary,args.report);
  const data=resolve(process.env.PROOF_DATA_DIR||'.proof');await mkdir(data,{recursive:true});
  const store=new Store(join(data,'proof.sqlite')),controller=new AbortController(),cancel=()=>controller.abort();
  process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
  try{
    const run=store.createRepository(input,registration);
    store.approve(run.id,run.criteria);const queued=store.queueExecution(run.id);
    store.event(run.id,'rehearsal','Owner-requested local rehearsal approved the registered business rules. Actual Codex proposals are required.');
    console.log(JSON.stringify({runId:run.id,status:'started',profile:registration.summary.id,provider:'authenticated local Codex'}));
    await executeRepositoryRun(run.id,store,controller,{dataDir:data,executionClaim:queued.claim});
    const saved=store.require(run.id),review=await reviewRepository(saved);
    const record={runId:run.id,profile:registration.summary.id,status:saved.status,generation:saved.repositoryReport?.generation,baselinePassed:saved.baseline?.passed,sourceCommit:saved.repository?.revision,durationMs:saved.repositoryReport?.durationMs,tokens:saved.repositoryReport?.tokens,usageKnown:saved.repositoryReport?.usageKnown,candidates:review.candidates.map(c=>({id:c.id,verified:c.verified,files:c.files,attempts:c.attempts,durationMs:c.durationMs,tokens:c.tokens})),remoteWrites:0,cloudExecution:false};
    const directory=join(data,'local-rehearsal');await mkdir(directory,{recursive:true});
    await writeFile(join(directory,run.id+'.json'),JSON.stringify(record,null,2),{mode:0o600});
    await saveRehearsalPointer(directory,saved);
    await writeFile(join(directory,run.id+'-evidence.html'),await renderRepositoryEvidence(saved,store.events(run.id)),{mode:0o600});
    console.log(JSON.stringify(record));
    if(saved.status!=='ready'||saved.repositoryReport?.generation!=='codex'||!review.candidates.some(c=>c.verified))throw new Error(saved.error||'The genuine local rehearsal did not produce a verified repair. Evidence was retained.');
  }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);store.close();}
}
main().catch(error=>{console.error(publicError(error));process.exitCode=1;});
