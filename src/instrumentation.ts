// One scheduler per long-lived Node server. SQLite serializes admission across processes.
export async function register(){
  if(process.env.NEXT_RUNTIME!=='nodejs'||process.env.NEXT_PHASE==='phase-production-build')return;
  const shared=globalThis as {fixduelMonitor?:ReturnType<typeof setInterval>};
  if(shared.fixduelMonitor)return;
  const {getStore}=await import('./core/store');
  const {ensureRecovered}=await import('./core/orchestrator');
  const {checkMonitors}=await import('./repository/monitor');
  let running=false;
  const tick=async()=>{
    if(running||!process.env.PROOF_REPOSITORY_PROFILES)return;
    running=true;
    try{
      const store=getStore();
      ensureRecovered(store);
      await checkMonitors(store);
    }catch{console.warn('Fixduel monitoring could not check the approved catalog. Retrying next cycle.');}
    finally{running=false;}
  };
  shared.fixduelMonitor=setInterval(tick,30_000);
  shared.fixduelMonitor.unref();
}
