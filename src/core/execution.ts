import type {Store,ExecutionClaim} from './store';

export interface ExecutionLease {check:()=>void;release:()=>void}

/** A live owner keeps admission through cleanup; other processes may request cancellation. */
export function beginExecution(store:Store,id:string,controller:AbortController,existing?:ExecutionClaim):ExecutionLease{
  if(existing&&existing.runId!==id)throw new Error('Execution claim belongs to another run.');
  const claim=existing??store.claimExecution(id);
  if(!store.heartbeatExecution(claim))throw new Error('Execution claim is not owned by this process.');
  let released=false;
  const check=()=>{
    if(released||!store.heartbeatExecution(claim)){
      const error=new Error('Execution ownership expired or changed.');controller.abort(error);throw error;
    }
    const run=store.require(id);
    if(run.cancelRequested||run.status==='cancelled')controller.abort(new Error('Run cancelled.'));
    controller.signal.throwIfAborted();
  };
  const timer=setInterval(()=>{try{check();}catch(error){controller.abort(error);}},250);timer.unref();
  return {check,release:()=>{if(released)return;released=true;clearInterval(timer);store.releaseExecution(claim);}};
}
