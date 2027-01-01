// One scheduler per long-lived Node server. SQLite serializes admission across processes.
export async function register(){
  if(process.env.NEXT_RUNTIME!=='nodejs'||process.env.NEXT_PHASE==='phase-production-build')return;
  const {startPrReviewScheduler}=await import('./repository/pr-scheduler');
  startPrReviewScheduler();
  const shared=globalThis as {fixduelMonitor?:ReturnType<typeof setInterval>;fixduelPulls?:ReturnType<typeof setInterval>};
  if(shared.fixduelMonitor)return;
  const {getStore}=await import('./core/store');
  const {ensureRecovered}=await import('./core/orchestrator');
  const {checkMonitors}=await import('./repository/monitor');
  const {runInvestigations}=await import('./repository/investigations');
  let running=false;
  const tick=async()=>{
    if(running||(!process.env.PROOF_REPOSITORY_PROFILES&&!process.env.PROOF_APP_CHECKOUT))return;
    running=true;
    try{
      const store=getStore();
      ensureRecovered(store);
      if(process.env.PROOF_REPOSITORY_PROFILES)await checkMonitors(store);
      await runInvestigations(store);
    }catch{console.warn('Fixduel monitoring could not check the approved catalog. Retrying next cycle.');}
    finally{running=false;}
  };
  shared.fixduelMonitor=setInterval(tick,30_000);
  shared.fixduelMonitor.unref();
  const {pollWatchedPulls}=await import('./repository/bug-patterns');
  let polling=false;
  shared.fixduelPulls=setInterval(async()=>{
    if(polling||!process.env.PROOF_REPOSITORY_PROFILES)return;
    polling=true;
    try{const store=getStore();ensureRecovered(store);await pollWatchedPulls(store);}
    catch{console.warn('Fixduel could not check pull requests. Retrying next cycle.');}
    finally{polling=false;}
  },60_000);
  shared.fixduelPulls.unref();
}
