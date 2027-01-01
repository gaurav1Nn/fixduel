import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../src/core/store';
import {prepareBookingProfile} from '../src/repository/booking-profile';
import {preparePricingProfile} from '../src/repository/pricing-profile';
import {approvedRepositories} from '../src/repository/catalog';
import {configureInvestigation,createHuntAssignment,runInvestigations} from '../src/repository/investigations';
import {huntRunnerHash} from '../src/repository/hunt-runner';
import {briefing} from '../src/repository/briefing';
import {recoverPrSandboxes} from '../src/repository/pr-sandbox-recovery';
import {prSandboxStatus} from '../src/repository/pr-sandbox';

async function verify(){
  const runtime=await prSandboxStatus();
  if(!runtime.available)throw new Error(runtime.reason||'Docker is unavailable.');
  const root=await realpath(await mkdtemp(join(tmpdir(),'fixduel-investigation-check-')));
  const store=new Store(join(root,'check.sqlite'));
  try{
    // Never use the owner's registrations, examples, scheduling state or PRs.
    delete process.env.PROOF_APP_CHECKOUT;
    delete process.env.PROOF_APP_REVISION;
    delete process.env.PROOF_APP_BACKEND;
    const {catalog}=await prepareBookingProfile(join(root,'booking'));
    await preparePricingProfile(join(root,'pricing'),catalog);
    process.env.PROOF_REPOSITORY_PROFILES=catalog;
    process.env.PROOF_HUNT_EXAMPLES=join(root,'examples.json');
    await writeFile(process.env.PROOF_HUNT_EXAMPLES,JSON.stringify({
      version:1,pricing:[{quantity:3,cents:1249}],booking:[{kind:'rebook',count:4}],
    }));
    const projects=await approvedRepositories();
    const runnerHash=await huntRunnerHash();
    for(const project of projects)await configureInvestigation(store,project,{
      mode:'repair',version:0,hour:2,budget:12,timeZone:'UTC',runnerHash,
    },new Date('2026-12-28T01:00:00Z'));
    const now=new Date('2026-12-28T02:00:00Z');
    await runInvestigations(store,{now});
    const reports=await briefing(store);
    assert.equal(reports.length,2);
    assert.equal(store.all().length,0);
    const results=[];
    for(const project of projects){
      const check=reports.find(p=>p.profileId===project.summary.id)!.investigation.latest!;
      assert.equal(check.status,'completed');
      assert.ok(check.result?.proposal);
      assert.equal(check.result.cases.length,12);
      assert.equal(check.result.exampleCount,1);
      const failed=check.result.cases.filter(c=>c.status==='failed').length;
      assert.ok(failed>0);
      const draft=await createHuntAssignment(store,project,check.id,1);
      assert.equal(draft.status,'awaiting_approval');
      assert.equal(draft.qa?.hunt?.failed.length,failed);
      assert.equal(draft.qa?.hunt?.plan.length,12);
      assert.equal(draft.qa?.tokens,0);
      results.push({profile:project.summary.id,failed,inconclusive:check.result.cases.filter(c=>c.status==='inconclusive').length,assignment:draft.status});
    }
    await runInvestigations(store,{now});
    assert.ok((await briefing(store)).every(p=>!p.investigation.earlier.length));
    assert.ok(!store.hasActiveRun());
    await recoverPrSandboxes(store);
    console.log(JSON.stringify({passed:true,workers:4,syntheticCases:24,modelCalls:0,results}));
  }finally{
    store.close();
    await rm(root,{recursive:true,force:true});
  }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
