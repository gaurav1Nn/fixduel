import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
import {Store} from '../src/core/store';
import {publicRun} from '../src/core/public-view';
import {requireApprovedRepository} from '../src/repository/catalog';
import {executeRepositoryRun,assertRepositoryConfiguration} from '../src/repository/dashboard';
import {git} from '../src/repository/workspace';
import {POST as create} from '../src/app/api/runs/route';
import {reviewRepository} from '../src/repository/review';
import type {Run} from '../src/core/types';
import type {RepairAgent} from '../src/repository/engine';

async function setup(){
  const f=await fixtureRepository(),catalog=join(f.root,'catalog.json');
  const profile={...f.profile,id:'owned-pricing'};
  await writeFile(f.file,JSON.stringify(profile));
  await writeFile(catalog,JSON.stringify([{name:'Test pricing',profile:f.file,criteria:['Multiply the unit price by the item count.','Print the charged amount.']}]));
  const previous=process.env.PROOF_REPOSITORY_PROFILES,token=process.env.PROOF_OWNER_TOKEN;
  const global=globalThis as {proofStore?:Store},prior=global.proofStore;
  process.env.PROOF_REPOSITORY_PROFILES=catalog;process.env.PROOF_OWNER_TOKEN='phase2-test-owner';
  const store=new Store(join(f.root,'data.sqlite'));global.proofStore=store;
  const request=(fields:object={},owner=true)=>create(new Request('https://fixduel.example/api/runs',{method:'POST',headers:owner?{authorization:'Bearer phase2-test-owner'}:{},body:JSON.stringify({profileId:profile.id,title:'Repair overcharge',report:'3 items at $12.49 each cost $49.96',qa:'quick',...fields})}));
  const start=async(run:Run,agent:RepairAgent)=>{
    store.approve(run.id,run.criteria);store.queue(run.id);
    await executeRepositoryRun(run.id,store,new AbortController(),{agent,dataDir:join(f.root,'data')});
    return store.require(run.id);
  };
  const commit=async(code:string)=>{
    await writeFile(join(f.repo,'src/price.mjs'),code+'\n');
    await writeFile(join(f.repo,'src/receipt.mjs'),'export const label = amount => `USD ${amount}`;\n');
    await git(f.repo,['-c','user.name=QA','-c','user.email=qa@example.invalid','commit','-am','Test subsequent revision']);
    profile.repository.revision=(await git(f.repo,['rev-parse','HEAD'])).trim();
    await writeFile(f.file,JSON.stringify(profile));
  };
  return {...f,store,request,start,commit,cleanup:async()=>{
    store.close();global.proofStore=prior;
    if(previous===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=previous;
    if(token===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=token;
    await f.cleanup();
  }};
}
const corrected='Math.round(price * qty * 100) / 100';
const repair=(expression=corrected)=>({diff:twoFileDiff.replace('=> price * qty;', '=> '+expression+';'),summary:'Synthetic pricing test',tokens:5,model:'Test fixture'});
const noRepair=async()=>{throw new Error('No repair expected');};

test('an owner approves the exact reported transaction and challenges, then both repairs face them twice',async()=>{
  const f=await setup();try{
    const response=await f.request();assert.equal(response.status,201);
    const run:Run=await response.json();
    assert.ok(run.criteria.some(c=>c.includes('37.47')&&c.includes('12.49')));
    assert.throws(()=>f.store.approve(run.id,run.criteria.slice(0,2)),/criteria/);
    assert.notEqual(run.repository?.suiteHash,(await requireApprovedRepository('owned-pricing')).summary.suiteHash);
    const result=await f.start(run,async()=>repair());
    assert.equal(result.status,'ready',result.error);
    const primary=result.baseline?.checks.find(c=>c.id==='report-case');
    assert.equal(primary?.passed,false);assert.match(primary!.detail,/49.96/);
    assert.ok(result.baseline!.checks.filter(c=>c.id.startsWith('qa-')).length>=2);
    for(const c of result.repositoryReport!.candidates){
      for(const evaluation of [c.attempts[0].acceptance,c.attempts[0].verification]){
        assert.equal(evaluation?.suiteHash,run.repository?.suiteHash);
        assert.deepEqual(evaluation?.checks.map(c=>c.id),result.baseline?.checks.map(c=>c.id));
        assert.equal(evaluation?.checks.find(c=>c.id==='report-case')?.passed,true);
      }
    }
    assert.ok((await reviewRepository(result)).candidates.every(c=>c.verified));
    assert.equal((await readFile(join(f.repo,'src/price.mjs'),'utf8')).includes('qty + 1'),true);
    result.qa!.cases[0].input={kind:'charge',quantity:4,cents:1249};
    await assert.rejects(assertRepositoryConfiguration(result),/changed|approved/i);
  }finally{await f.cleanup();}
});

test('a passing reported transaction stops repairs even when unrelated checks fail',async()=>{
  const f=await setup();try{
    const run=await (await f.request({report:'3 items at $0.00 each'})).json();
    assert.ok(run.id);let repairs=0;
    const result=await f.start(run,async()=>{repairs++;return repair();});
    assert.equal(result.reason,'not_reproduced');assert.equal(repairs,0);
    assert.equal(result.baseline?.passed,false);
    assert.equal(result.baseline?.checks.find(c=>c.id==='report-case')?.passed,true);
  }finally{await f.cleanup();}
});

test('the QA agent catches an overfit repair and its usage counts towards the shared budget',async()=>{
  const f=await setup();try{
    const {prepareQA}=await import('../src/repository/qa');
    const registration=await requireApprovedRepository('owned-pricing');
    const qa=await prepareQA(f.store,registration,'codex','Receipt is wrong',new AbortController().signal,async()=>({
      primary:{kind:'receipt',cents:451,quantity:1},
      challenges:[{kind:'charge',cents:421,quantity:17},{kind:'charge',cents:300,quantity:8}],tokens:34,
    }));
    const run=f.store.createRepository({title:'Receipt',report:'Receipt is wrong'},registration,qa);
    const result=await f.start(run,async()=>repair('qty===17 ? 0 : '+corrected));
    assert.equal(result.reason,'neither_passed');assert.equal(result.repositoryReport?.tokens,64);
    for(const c of result.candidates){
      assert.equal(c.evaluation?.checks.find(x=>x.id==='report-case')?.passed,true);
      assert.equal(c.evaluation?.checks.filter(x=>!x.passed).length,1);
      assert.match(c.evaluation!.checks.find(x=>!x.passed)!.name,/17/);
      assert.equal(c.releaseHash,undefined);
    }
    assert.equal((await f.request({qa:'replay'})).status,400);
  }finally{await f.cleanup();}
});

test('memory survives reopening SQLite and detects a returning bug on a later commit without invoking the model',async()=>{
  const f=await setup();try{
    const first=await (await f.request()).json();assert.ok(first.id);
    const fixed=await f.start(first,async()=>repair());assert.equal(fixed.status,'ready');
    await f.commit('export const total = (price, qty) => '+corrected+';');
    const reopened=new Store(f.store.path);
    try{
      const {regressionMemory}=await import('../src/repository/qa');
      const registration=await requireApprovedRepository('owned-pricing');
      assert.equal(regressionMemory(reopened,registration).length,1);
      registration.profile.repository.path=join(f.root,'another-repo');
      assert.equal(regressionMemory(reopened,registration).length,0);
    }finally{reopened.close();}
    const passing=await f.start(await (await f.request({qa:'replay'})).json(),noRepair);
    assert.equal(passing.status,'checked');assert.equal(passing.baseline?.passed,true);
    await f.commit('export const total = (price, qty) => qty===3 ? 49.96 : '+corrected+';');
    const result=await f.start(await (await f.request({qa:'replay'})).json(),noRepair);
    assert.equal(result.status,'checked');assert.equal(result.repositoryReport?.tokens,0);
    assert.equal(result.qa?.cases[0].sourceRun,first.id);
    assert.ok(!JSON.stringify(publicRun(result)).includes(first.id));
    assert.equal(result.baseline?.checks.filter(c=>!c.passed).length,1);
    assert.match(result.baseline!.checks.find(c=>!c.passed)!.name,/37.47/);
    assert.ok(result.candidates.every(c=>!c.patchHash));
    const next=await (await f.request({qa:undefined})).json();
    assert.equal(next.qa.cases[0].sourceRun,first.id);
  }finally{await f.cleanup();}
});

test('intake rejects missing details, invalid QA modes, caller supplied checks, unauthorized prompts and empty replay',async()=>{
  const f=await setup();try{
    assert.equal((await f.request({qa:'codex'},false)).status,401);
    for(const fields of [{report:'It is broken'},{report:'3 items at $1.255 each'},{qa:'replay'},{qa:'manual'},{qa:{cases:[]}},{checks:['pass']}]){
      assert.equal((await f.request(fields)).status,400);
    }
    assert.equal(f.store.all().length,0);
  }finally{await f.cleanup();}
});

test('the booking adapter exercises reported concurrency and both retry and cancellation boundaries',async()=>{
  const f=await setup();try{
    const {prepareBookingProfile}=await import('../src/repository/booking-profile');
    const {catalog}=await prepareBookingProfile(join(f.root,'booking'));
    process.env.PROOF_REPOSITORY_PROFILES=catalog;
    const response=await f.request({profileId:'owned-booking',report:'4 people book the last seat at once'});
    assert.equal(response.status,201);
    const run=await response.json();
    const {freezeSuite,evaluateRepository}=await import('../src/repository/acceptance');
    const suite=await freezeSuite(run.repositoryProfile,join(f.root,'frozen'),run.qa);
    const result=await evaluateRepository(run.repositoryProfile,suite,run.repositoryProfile.repository.path,f.root,new AbortController().signal);
    const primary=result.checks.find(c=>c.id==='report-case');
    assert.equal(primary?.passed,false);assert.match(primary!.detail,/4 active/);
    assert.ok(result.checks.some(c=>c.id.startsWith('qa-')&&/retr/i.test(c.name)&&!c.passed));
    assert.ok(result.checks.some(c=>c.id.startsWith('qa-')&&/cancel/i.test(c.name)&&c.passed));
  }finally{await f.cleanup();}
});

test('a running QA planner holds admission and releases it even after an error',async()=>{
  const f=await setup();try{
    const {prepareQA}=await import('../src/repository/qa');
    const registration=await requireApprovedRepository('owned-pricing');
    const observer=new Store(f.store.path);
    try{
      await assert.rejects(prepareQA(f.store,registration,'codex','Bug',new AbortController().signal,async()=>{
        assert.ok(observer.hasActiveRun());
        await assert.rejects(prepareQA(observer,registration,'codex','Bug',new AbortController().signal,noRepair),/active|executing/);
        throw new Error('Planner unavailable');
      }),/Planner unavailable/);
      assert.equal(observer.hasActiveRun(),false);
    }finally{observer.close();}
  }finally{await f.cleanup();}
});

test('independent QA inputs stay hidden on the first attempt and failed cases are disclosed on retry',async()=>{
  const f=await setup();try{
    const run=await (await f.request()).json();
    const feedback:string[]=[];
    const result=await f.start(run,async input=>{
      feedback.push(input.feedback);
      return input.attempt===1?repair('qty===7 ? 0 : '+corrected):repair();
    });
    assert.equal(result.status,'ready');
    assert.equal(feedback.length,4);
    for(const i of [0,2]){
      assert.match(feedback[i],/report-case/);
      assert.doesNotMatch(feedback[i],/qa-1/);
      assert.match(feedback[i+1],/qa-1/);
    }
  }finally{await f.cleanup();}
});

test('a failing build can be repaired when all fixed acceptance tests already pass',async()=>{
  const f=await setup();try{
    await f.commit('export const total = (price, qty) => qty===17 ? 0 : '+corrected+';');
    const profile=JSON.parse(await readFile(f.file,'utf8'));
    profile.checks[2].argv=[process.execPath,'--input-type=module','-e',"import {total} from './src/price.mjs';if(total(1,17)!==17){console.error('17 units must cost 17');process.exit(1)}"];
    await writeFile(f.file,JSON.stringify(profile));
    const response=await f.request({qa:'ci'});
    assert.equal(response.status,201);
    const run=await response.json();
    assert.ok(run.criteria.some((c:string)=>/CI/.test(c)));
    const contexts:string[]=[];
    const result=await f.start(run,async input=>{
      contexts.push(input.feedback);
      const before='export const total = (price, qty) => qty===17 ? 0 : '+corrected+';';
      const after='export const total = (price, qty) => '+corrected+';';
      return {...repair(),diff:'diff --git a/src/price.mjs b/src/price.mjs\n--- a/src/price.mjs\n+++ b/src/price.mjs\n@@ -1 +1 @@\n-'+before+'\n+'+after+'\n'};
    });
    assert.equal(result.baseline?.passed,true);
    assert.equal(result.status,'ready',result.error);
    assert.deepEqual(result.repositoryReport?.baselineCommands?.map(c=>c.code),[0,0,1]);
    assert.equal(contexts.length,2);assert.ok(contexts.every(text=>text.includes('17 units must cost 17')));
    assert.ok(result.repositoryReport!.candidates.every(c=>c.attempts[0].verificationChecks?.[2].code===0));
    assert.ok(!JSON.stringify(publicRun(result)).includes('17 units must cost 17'));
  }finally{await f.cleanup();}
});

test('green CI or a missing executable cannot trigger a CI repair on unrelated failures',async()=>{
  const f=await setup();try{
    let repairs=0;
    const agent=async()=>{repairs++;return repair();};
    const green=await f.start(await (await f.request({qa:'ci'})).json(),agent);
    assert.equal(green.reason,'not_reproduced');
    const profile=JSON.parse(await readFile(f.file,'utf8'));
    profile.checks[0].argv=['fixduel-command-that-does-not-exist'];
    await writeFile(f.file,JSON.stringify(profile));
    const missing=await f.start(await (await f.request({qa:'ci'})).json(),agent);
    assert.equal(missing.reason,'inconclusive');
    assert.equal(repairs,0);
  }finally{await f.cleanup();}
});

test('owner exports distinguish replay from repair and include original CI diagnostics',async()=>{
  const {renderRepositoryEvidence}=await import('../src/repository/evidence');
  const {reviewFixture}=await import('./helpers/repository-review');
  const run=reviewFixture();
  run.qa={mode:'ci',cases:[],tokens:0,runnerHash:'test'};
  run.repositoryReport!.baselineCommands=[{name:'unit',code:1,stdout:'',stderr:'Expected a $20 receipt',durationMs:7,argv:['node','unit']}];
  assert.match(await renderRepositoryEvidence(run,[]),/Expected a \$20 receipt/);
  run.status='checked';run.qa.mode='replay';run.repositoryReport!.generation='none';run.repositoryReport!.baselineCommands=undefined;
  const html=await renderRepositoryEvidence(run,[]);
  assert.match(html,/No model calls/);
  assert.doesNotMatch(html,/Candidate comparison/);
});
