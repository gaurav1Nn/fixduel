import {getStore} from '../core/store';
import {pollAllPrReviewJobs} from './pr-automation';
import {executeQueuedPrReviews} from './pr-executor';

export function createPrReviewCycle(poll:()=>Promise<void>,run:()=>Promise<void>,now=Date.now,onError=()=>console.warn('PR review cycle could not complete. Durable jobs remain available for recovery.')){
  let polling=false,working=false,lastPoll=-Infinity;
  return ()=>{
    if(!polling&&now()-lastPoll>=60_000){
      polling=true;lastPoll=now();
      void Promise.resolve().then(poll).catch(onError).finally(()=>{polling=false;});
    }
    if(!working){working=true;void Promise.resolve().then(run).catch(onError).finally(()=>{working=false;});}
  };
}

/** A durable queue survives this timer. Only the coordinator executes jobs. */
export function startPrReviewScheduler(){
  const shared=globalThis as {fixduelPrJobs?:ReturnType<typeof setInterval>};
  if(shared.fixduelPrJobs)return;
  const cycle=createPrReviewCycle(()=>pollAllPrReviewJobs(getStore()),()=>executeQueuedPrReviews(getStore()));
  shared.fixduelPrJobs=setInterval(()=>{if(process.env.PROOF_REPOSITORY_PROFILES)cycle();},5_000);
  shared.fixduelPrJobs.unref();
}
