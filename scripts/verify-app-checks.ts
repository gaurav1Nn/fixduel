import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/core/store';
import {loadAppProject,appBudget} from '../src/repository/app-checks';
import {briefing} from '../src/repository/briefing';
import {configureInvestigation,requestInvestigation,runInvestigations} from '../src/repository/investigations';

async function verify(){
  delete process.env.PROOF_REPOSITORY_PROFILES;
  const app=await loadAppProject();
  if(!app||app.unavailable||process.platform!=='darwin'){
    console.error('Use macOS and configure PROOF_APP_CHECKOUT, PROOF_APP_REVISION and PROOF_APP_BACKEND. See docs/PROACTIVE.md.');
    process.exitCode=1;
    return;
  }
  // Exercise real scheduling, storage and evidence without changing owner settings.
  const root=await mkdtemp(join(tmpdir(),'fixduel-check-'));
  const store=new Store(join(root,'test.sqlite'));
  try{
    const now=new Date();
    await configureInvestigation(store,app,{mode:'investigator',budget:appBudget,hour:2,timeZone:'UTC',version:0,runnerHash:app.runnerHash},now);
    await requestInvestigation(store,app,1,now);
    await runInvestigations(store,{now});
    const [page]=await briefing(store);
    const check=page?.investigation.latest;
    const cases=check?.result?.cases??[];
    const passed=check?.status==='completed'&&!check.stale&&cases.length===appBudget&&cases.every(row=>row.status==='passed')&&store.all().length===0;
    console.log(JSON.stringify({passed,revision:app.summary.revision,status:check?.status??'unavailable',cases},null,2));
    if(!passed)process.exitCode=1;
  }finally{
    store.close();
    await rm(root,{recursive:true,force:true});
  }
}
verify().catch(()=>{console.error('App verification could not complete. Check the registered inputs and local test tools.');process.exitCode=1;});
