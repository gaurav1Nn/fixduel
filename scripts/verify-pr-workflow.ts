import {strict as assert} from 'node:assert';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {command} from '../src/core/process';
import {digest,redactPrivateText} from '../src/core/policy';
import {Store} from '../src/core/store';
import type {ApprovedRepository} from '../src/repository/catalog';
import {importSkill,approveSkill} from '../src/repository/skill-library';
import {saveReviewPolicy,currentReviewContext,reviewPage} from '../src/repository/pr-review';
import {enqueuePrJob,listPrJobs} from '../src/repository/pr-jobs';
import {executionInputHash,loadPrManifest} from '../src/repository/pr-manifest';
import {executeNextPrJob} from '../src/repository/pr-executor';
import {prSandboxStatus} from '../src/repository/pr-sandbox';
import {recoverPrSandboxes} from '../src/repository/pr-sandbox-recovery';

const guard="  if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error('Invalid quantity');";
const good=`export function total(unitCents, quantity) {\n${guard}\n  return unitCents * quantity;\n}\n`;
const bad=good.replace('unitCents * quantity','unitCents * (quantity + 1)');
const environmentKeys=['PROOF_PR_REVIEW_MANIFEST'] as const;
const previous=environmentKeys.map(key=>process.env[key]);
let root:string|undefined,store:Store|undefined,phase='setup';

// These checks remain outside both reviewed source revisions.
const contracts=String.raw`import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
let attempt=0;
export async function pricingChecks() {
  const input=JSON.parse(await readFile(join(process.env.FIXDUEL_DATA_DIR,'pricing.json'),'utf8'));
  if(process.env.FIXDUEL_SEED!=='42')throw new Error('Unexpected fixture seed');
  const {total}=await import(pathToFileURL(join(process.cwd(),'src/price.mjs')).href+'?attempt='+ ++attempt);
  const observed=total(input.unitCents,input.quantity);
  let rejected=false;
  try { total(100,-1); } catch { rejected=true; }
  return [
    {id:'three-items',name:'Three items at 1,249 cents cost 3,747 cents',passed:observed===3747,detail:'Expected 3747, observed '+observed},
    {id:'zero-quantity',name:'Zero items cost zero cents',passed:total(1249,0)===0,detail:'A zero quantity must not add a charge'},
    {id:'negative-quantity',name:'A negative quantity is rejected',passed:rejected,detail:'Negative quantities cannot create negative charges'},
  ];
}
`;
const business=String.raw`import {pricingChecks} from './contracts.mjs';
console.log(JSON.stringify({checks:await pricingChecks()}));
`;
const mutation=String.raw`import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pricingChecks} from './contracts.mjs';
const file=join(process.cwd(),'src/price.mjs');
const original=await readFile(file,'utf8');
const marker="  if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error('Invalid quantity');";
let status='invalid';
try {
  const baseline=await pricingChecks();
  if(baseline.every(check=>check.passed)&&original.includes(marker)) {
    await writeFile(file,original.replace(marker,''));
    const altered=await pricingChecks();
    status=altered.some(check=>check.id==='negative-quantity'&&!check.passed)?'killed':'survived';
  }
} finally { await writeFile(file,original); }
console.log(JSON.stringify({mutations:[{id:'remove-negative-quantity-guard',status}]}));
`;

async function dockerNames(directory:string):Promise<string[]> {
  const result=await command(process.env.PROOF_DOCKER_BIN||'docker',[
    'ps','--all','--filter','name=^/fixduel-pr-','--format','{{.Names}}',
  ],{timeout:5000,env:{PATH:process.env.PATH,HOME:directory,DOCKER_CONFIG:directory,NODE_ENV:'test',
    ...(process.env.PROOF_DOCKER_HOST?{DOCKER_HOST:process.env.PROOF_DOCKER_HOST}:{}),
  }});
  assert.equal(result.code,0,'Owned container cleanup inspection must succeed.');
  return result.stdout.split('\n').map(name=>name.trim()).filter(Boolean).sort();
}

async function main(){
  let summary:Record<string,unknown>|undefined;
  try{
    const availability=await prSandboxStatus();
    assert.equal(availability.available,true,availability.reason??'The real isolated Docker runtime must be available.');
    root=await realpath(await mkdtemp(join(tmpdir(),'fixduel-pr-workflow-')));
    const source=join(root,'source'),checks=join(root,'checks'),data=join(root,'data'),driver=join(root,'driver');
    for(const directory of [join(source,'src'),checks,data,driver])await mkdir(directory,{recursive:true});
    const beforeContainers=await dockerNames(driver);
    await writeFile(join(source,'src/price.mjs'),good);
    await writeFile(join(source,'package.json'),JSON.stringify({type:'module',private:true}));
    await writeFile(join(checks,'contracts.mjs'),contracts);
    await writeFile(join(checks,'business.mjs'),business);
    await writeFile(join(checks,'mutation.mjs'),mutation);
    await writeFile(join(data,'pricing.json'),JSON.stringify({unitCents:1249,quantity:3,expectedCents:3747}));
    const frozenInputs=await Promise.all(['contracts.mjs','business.mjs','mutation.mjs'].map(name=>readFile(join(checks,name),'utf8')));
    const git=async(...args:string[])=>{
      const result=await command('git',['-c','core.hooksPath=/dev/null','-c','user.name=Fixduel fixture','-c','user.email=fixture@fixduel.invalid','-C',source,...args],{timeout:30000});
      assert.equal(result.code,0,'Synthetic fixture Git operation must succeed.');
      return result.stdout.trim();
    };
    await git('init','-q');await git('add','.');await git('commit','-qm','Correct pricing baseline');
    const base=await git('rev-parse','HEAD');
    const profile:ApprovedRepository['profile']={version:1,id:'workflow-pricing',repository:{path:source,revision:base},allowedPaths:['src/**'],protectedPaths:['tests/**'],
      checks:[{name:'typecheck',argv:['node','--check','src/price.mjs']},{name:'unit',argv:['node','/checks/business.mjs']},{name:'build',argv:['node','--check','src/price.mjs']}],
      acceptance:{directory:checks,entry:'business.mjs'},
      budgets:{attempts:3,wallTimeMs:180000,commandTimeMs:10000,maxTokens:1000,maxDiffBytes:10000,maxFiles:4,maxSnapshotBytes:1000000}};
    const project:ApprovedRepository={profile,summary:{id:profile.id,name:'Synthetic pricing workflow',revision:base,
      criteria:['Three items at 1249 cents cost 3747 cents.','Zero quantity costs zero.','Reject negative quantities.'],
      allowedPaths:profile.allowedPaths,protectedPaths:profile.protectedPaths,checks:profile.checks.map(check=>check.name),budgets:profile.budgets,
      configurationHash:digest(JSON.stringify(profile)),suiteHash:digest(frozenInputs.join('\n')),github:{repo:'fixture/pricing',base:'main'}}};
    store=new Store(join(root,'state.sqlite'));
    const content='---\nname: pricing-review\ndescription: Verify approved pricing rules\n---\nPreserve exact quantities and reject negative quantities.\n';
    const skill=importSkill(store,project,{id:digest(content),name:'pricing-review',description:'Verify approved pricing rules',content,origins:[join(root,'skills/pricing-review/SKILL.md')]});
    approveSkill(store,project,skill.id,true);saveReviewPolicy(store,project,[skill.id],0,project.summary.configurationHash);
    const manifestFile=join(root,'manifest.json');
    await writeFile(manifestFile,JSON.stringify({version:1,profiles:[{profileId:profile.id,checksDirectory:checks,datasetDirectory:data,seed:42,maxDurationMs:180000,checks:[
      {id:'pricing-contract',category:'business',argv:['node','/checks/business.mjs'],format:'assertions',timeoutMs:10000,repeats:2},
      {id:'pricing-guard-mutation',category:'mutation',argv:['node','/checks/mutation.mjs'],format:'mutation',timeoutMs:10000,repeats:2},
    ]}]}));
    process.env.PROOF_PR_REVIEW_MANIFEST=manifestFile;
    const manifest=await loadPrManifest(project);assert.ok(manifest);
    const context=currentReviewContext(store,project);assert.ok(context);
    const enqueue=async(title:string)=>enqueuePrJob(store!,project,{
      repository:'fixture/pricing',pull:1,base,head:await git('rev-parse','HEAD'),configurationHash:project.summary.configurationHash,
      policyHash:context.policyHash,skillsHash:context.skillsHash,datasetHash:executionInputHash(manifest),
    },title);
    // This one override replaces a remote GitHub freshness read for a local fixture.
    // The actual merge, database, check commands and Docker executor remain real.
    const localFixture={isCurrent:async()=>true};
    phase='regression';
    await writeFile(join(source,'src/price.mjs'),bad);await git('add','.');await git('commit','-qm','Introduce extra-item charge');
    const brokenJob=await enqueue('Extra-item pricing regression');
    const broken=await executeNextPrJob(store,project,localFixture);assert.ok(broken,'The first real execution must retain a report.');
    assert.equal(broken.scope,'isolated-pr');assert.equal(broken.assessment.verdict,'blocked');assert.equal(broken.assessment.score,null);
    assert.equal(broken.checks?.length,8);assert.ok(broken.identity.merged);
    assert.equal(broken.assessment.categories.find(category=>category.category==='business')?.status,'failed');
    assert.match(broken.assessment.blockers.join(' '),/new regression/i);
    assert.equal(broken.checks!.filter(run=>run.id==='pricing-contract'&&run.revision==='base'&&run.status==='passed').length,2);
    assert.equal(broken.checks!.filter(run=>run.id==='pricing-contract'&&run.revision==='merged'&&run.status==='failed').length,2);
    assert.equal(store.hasActiveRun(),false);
    phase='correction';
    await writeFile(join(source,'src/price.mjs'),good+'// Reviewed correction preserves the negative-quantity guard.\n');
    await git('add','.');await git('commit','-qm','Restore exact quantity');
    const correctedJob=await enqueue('Corrected pricing change');assert.notEqual(correctedJob.id,brokenJob.id);
    const corrected=await executeNextPrJob(store,project,localFixture);assert.ok(corrected,'The corrected execution must retain a report.');
    assert.equal(corrected.scope,'isolated-pr');assert.equal(corrected.assessment.verdict,'incomplete');assert.equal(corrected.assessment.score,null);
    assert.equal(corrected.checks?.length,8);assert.ok(corrected.checks!.every(run=>run.status==='passed'));
    assert.equal(corrected.assessment.categories.find(category=>category.category==='business')?.status,'passed');
    assert.equal(corrected.assessment.categories.find(category=>category.category==='mutation')?.status,'passed');
    assert.ok(corrected.assessment.missing.includes('security'));assert.ok(corrected.assessment.missing.includes('simulation'));
    assert.deepEqual(corrected.assessment.blockers,[]);
    const page=reviewPage(store,project);
    assert.equal(page.reports.find(report=>report.id===broken.id)?.stale,true);
    assert.equal(page.reports.find(report=>report.id===corrected.id)?.stale,false);
    assert.equal(listPrJobs(store,project).length,2);assert.equal(store.hasActiveRun(),false);
    phase='cleanup';
    await recoverPrSandboxes(store);
    const db=new DatabaseSync(store.path);
    try{assert.equal(Number(db.prepare('SELECT count(*) AS n FROM pr_sandbox_cleanup').get()!.n),0);}finally{db.close();}
    assert.deepEqual(await dockerNames(driver),beforeContainers,'No newly created worker container may remain.');
    assert.deepEqual(await Promise.all(['contracts.mjs','business.mjs','mutation.mjs'].map(name=>readFile(join(checks,name),'utf8'))),frozenInputs);
    assert.equal(await readFile(join(source,'src/price.mjs'),'utf8'),good+'// Reviewed correction preserves the negative-quantity guard.\n');
    summary={passed:true,kind:'live-docker-pr-workflow',fixture:'synthetic integer-cents pricing',github:'local fixture freshness only',modelCalls:0,
      jobs:2,workerRuns:broken.checks!.length+corrected.checks!.length,independentRepeats:2,
      regression:{verdict:broken.assessment.verdict,score:broken.assessment.score,businessFailedRepeats:2},
      correction:{verdict:corrected.assessment.verdict,score:corrected.assessment.score,businessPassedRepeats:2,mutationPassedRepeats:2,missingCategories:corrected.assessment.missing.length},
      priorReportStale:true,cleanup:{newContainersRemaining:0,pendingRecovery:0,frozenChecksUnchanged:true,sourcePreserved:true,admissionReleased:true}};
  }catch(error){
    summary={passed:false,kind:'live-docker-pr-workflow',phase,reason:redactPrivateText(error instanceof Error?error.message:'Workflow verification failed.',root?[root]:[])};
    process.exitCode=1;
  }finally{
    let removeFixture=true;
    if(store){
      try{await recoverPrSandboxes(store);}
      catch{
        removeFixture=false;process.exitCode=1;
        summary={passed:false,kind:'live-docker-pr-workflow',phase:'cleanup',reason:'Owned worker cleanup did not complete. Recovery records were retained.',recoveryStateRetained:true};
      }
      try{store.close();}
      catch{
        removeFixture=false;process.exitCode=1;
        summary={passed:false,kind:'live-docker-pr-workflow',phase:'cleanup',reason:'The fixture database could not close. Its recovery state was retained.',recoveryStateRetained:true};
      }
      store=undefined;
    }
    environmentKeys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];});
    if(root&&removeFixture){
      try{
        const ownedRoot=root;await rm(ownedRoot,{recursive:true,force:true});
        let removed=false;try{await stat(ownedRoot);}catch(error){removed=(error as NodeJS.ErrnoException).code==='ENOENT';}
        assert.equal(removed,true);
        if(summary?.passed===true)(summary.cleanup as Record<string,unknown>).fixtureRemoved=true;
      }catch{
        process.exitCode=1;
        summary={passed:false,kind:'live-docker-pr-workflow',phase:'cleanup',reason:'The temporary fixture could not be completely removed.'};
      }
    }
    console.log(JSON.stringify(summary??{passed:false,kind:'live-docker-pr-workflow',phase}));
  }
}
void main();
