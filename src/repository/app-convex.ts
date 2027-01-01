import {constants} from 'node:fs';
import {access,lstat,mkdtemp,realpath,rm} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import type {AppCheckInput,AppOutcome} from './app-check-types';
import {appCommand} from './app-command';

const entry='tests/backend/runGapFill30Concurrency.mjs';
const started='Deploying test source to the disposable loopback backend...';
const passed='PASS: two real backend requests produced one reservation and one gap-unavailable rejection.';
const incomplete:AppOutcome={status:'inconclusive',detail:'The local Convex race did not return complete evidence. Check the backend binary, dependencies and harness.'};

// The trusted fixture prints its final marker after checking the loser, the
// stored reservation, its status, visit length, winning user and address.
// The CLI and backend can include private paths in diagnostics. Never forward them.
function outcome({code,stdout,stderr}:Awaited<ReturnType<typeof appCommand>>):AppOutcome{
  const lines=stdout.trim().split(/\r?\n/);
  if(lines[0]!==started)return incomplete;
  const diagnostic=stderr.trim();
  if(code===0&&lines.length===2&&lines[1]===passed){
    if(/Exactly one competing customer must reserve the gap\.|Expected values to be strictly equal:|Local test deployment failed:/.test(diagnostic))return incomplete;
    return {status:'passed',detail:'Two customers competed for the same 30-minute slot. Convex stored one reservation for the winner and rejected the other request.'};
  }
  if(code!==1||lines.length!==1)return incomplete;
  // Zero winners could mean a transport error. Only an explicit double
  // success establishes an oversell from this harness's text protocol.
  if(/^Exactly one competing customer must reserve the gap\.\s+2 !== 1$/.test(diagnostic)){
    return {status:'failed',detail:'Convex accepted both customer requests for the same 30-minute slot. Only one reservation should succeed.'};
  }
  // The fixture only uses numeric strict-equality assertions after the race.
  const mismatch=/^Expected values to be strictly equal:\s+(\d+) !== (1|30)$/.exec(diagnostic);
  if(mismatch&&mismatch[1]!==mismatch[2]){
    return {status:'failed',detail:mismatch[2]==='1'?'The race did not leave exactly one reservation.':'The stored reservation did not retain its 30-minute duration.'};
  }
  return incomplete;
}

export async function checkConvex(input:AppCheckInput,execute=appCommand):Promise<AppOutcome>{
  const {root,home,backend,signal}=input;
  signal.throwIfAborted();
  let scratch:string|undefined;
  try{
    if(![root,home,backend].every(isAbsolute))return incomplete;
    const cwd=join(root,'packages/convex');
    for(const path of [backend,join(cwd,entry),join(cwd,'tests/backend/localBackend.mjs'),join(cwd,'tests/backend/fixtures/gapFill30.ts')]){
      if(!(await lstat(path)).isFile()||await realpath(/*turbopackIgnore: true*/ path)!==path)return incomplete;
    }
    await access(backend,constants.X_OK);
    scratch=await mkdtemp(join(home,'convex-race-'));
    signal.throwIfAborted();
    // Keep the helper's node_modules link inside the staged dependency tree.
    // The helper starts and stops a fresh backend with temporary local auth.
    const result=await execute({...input,home:scratch},process.execPath,['--preserve-symlinks',entry],cwd,180_000,
      {CONVEX_TEST_BACKEND_BINARY:backend},true);
    signal.throwIfAborted();
    return outcome(result);
  }catch{
    signal.throwIfAborted();
    return incomplete;
  }finally{
    // Cancellation can end the process group before its own cleanup runs.
    if(scratch)await rm(scratch,{recursive:true,force:true});
  }
}
