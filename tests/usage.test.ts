import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {Store} from '../src/core/store';
import {reviewFixture} from './helpers/repository-review';

test('a repair counts the planner and every attempt once, even before approval or after retries',async()=>{
  const {usageItem,summarizeUsage}=await import('../src/core/usage');
  const run=reviewFixture();
  run.qa={mode:'codex',tokens:45,cases:[],runnerHash:'runner'};
  const report=run.repositoryReport!;
  report.candidates[0].attempts.push({number:2,tokens:70,checks:[]});
  report.tokens=315;
  const result=usageItem(run);
  assert.equal(result.tokens,315);
  assert.equal(result.qaTokens,45);
  assert.equal(result.partial,false);
  assert.equal(result.durationMs,5000);

  const draft=usageItem({...run,status:'awaiting_approval',repositoryReport:undefined,candidates:[],baseline:undefined});
  assert.equal(draft.tokens,45);
  assert.equal(draft.durationMs,null);
  assert.equal(draft.partial,false);
  const totals=summarizeUsage([result,draft]);
  assert.equal(totals.tokens,360);
  assert.equal(totals.qaTokens,90);
  assert.equal(totals.durationMs,5000);
  assert.equal(totals.timed,1);
});

test('check-only monitoring reports a genuine zero while scripted repairs contribute no fabricated tokens',async()=>{
  const {usageItem,summarizeUsage}=await import('../src/core/usage');
  const run=reviewFixture();
  const monitor=usageItem({...run,monitored:true,status:'checked',qa:{mode:'replay',cases:[],tokens:0,runnerHash:'runner'},
    repositoryReport:{...run.repositoryReport!,status:'checked',generation:'none',tokens:0,candidates:[],durationMs:176}});
  assert.equal(monitor.tokens,0);
  assert.equal(monitor.partial,false);
  assert.equal(monitor.kind,'monitor');
  run.repositoryReport!.generation='scripted';
  run.qa={mode:'codex',tokens:12,runnerHash:'runner',cases:[]};
  const scripted=usageItem(run);
  assert.equal(scripted.kind,'scripted');
  assert.equal(scripted.tokens,12);
  assert.equal(summarizeUsage([scripted,monitor]).monitors,1);
});

test('missing usage stays visible on interrupted and incomplete runs, preserving measured partial totals',async()=>{
  const {usageItem,summarizeUsage}=await import('../src/core/usage');
  const run=reviewFixture();
  run.repositoryReport!.usageKnown=false;
  run.repositoryReport!.tokens=100;
  delete run.repositoryReport!.candidates[1].attempts[0].tokens;
  const partial=usageItem({...run,status:'failed',reason:'interrupted'});
  assert.equal(partial.partial,true);
  assert.equal(partial.tokens,100);
  const unknown=usageItem({...run,status:'failed',reason:'interrupted',repositoryReport:undefined,candidates:[]});
  assert.equal(unknown.partial,true);
  assert.equal(unknown.durationMs,null);
  assert.equal(summarizeUsage([partial,unknown]).partial,2);
  assert.equal(summarizeUsage([partial,unknown]).tokens,100);
  assert.equal(usageItem({...run,repositoryReport:{...run.repositoryReport!,usageKnown:true,tokens:-1}}).partial,true);
});

test('booking activity adds measured steps, preserves missing provider usage and excludes idle approval time',async()=>{
  const {usageItem}=await import('../src/core/usage');
  const source=reviewFixture();
  const run={...source,fixture:'booking' as const,repository:undefined,repositoryReport:undefined};
  run.updatedAt='2030-01-01T00:00:00.000Z';
  const result=usageItem(run);
  assert.equal(result.kind,'booking');
  assert.equal(result.tokens,200);
  assert.equal(result.partial,false);
  assert.equal(result.durationMs,4060);
  delete run.candidates[0].tokens;
  const missing=usageItem(run);
  assert.equal(missing.partial,true);
  assert.equal(missing.tokens,100);
  assert.equal(usageItem({...run,candidates:[],status:'awaiting_approval',baseline:undefined}).partial,false);
});

test('only an explicit positive USD rate yields a token estimate and tiny charges remain visible',async()=>{
  const {estimateCost,displayCost}=await import('../src/core/usage');
  for(const value of ['',' ', '0','-5','10$','Infinity','0x10','1e5','1,50'])assert.equal(estimateCost(100,value),null);
  assert.equal(estimateCost(250_000,' 7.50 '),1.875);
  assert.equal(estimateCost(-1,'7.50'),null);
  assert.equal(estimateCost(0,'7.50'),0);
  assert.equal(displayCost(0),'$0.00');
  assert.equal(displayCost(0.000001),'<$0.01');
});

test('the owner usage feed includes older assignments and omits all execution artifacts and private notes',async t=>{
  const {GET}=await import('../src/app/api/usage/route');
  const root=await mkdtemp(join(tmpdir(),'usage-'));
  const db=new Store(join(root,'proof.sqlite'));
  const scope=globalThis as {proofStore?:Store},previous=scope.proofStore;
  const oldToken=process.env.PROOF_OWNER_TOKEN,oldOrigin=process.env.PROOF_ORIGIN;
  t.after(async()=>{
    scope.proofStore=previous;
    if(oldToken===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=oldToken;
    if(oldOrigin===undefined)delete process.env.PROOF_ORIGIN;else process.env.PROOF_ORIGIN=oldOrigin;
    db.close();await rm(root,{recursive:true,force:true});
  });
  scope.proofStore=db;
  process.env.PROOF_OWNER_TOKEN='usage-owner';
  process.env.PROOF_ORIGIN='https://example.org';
  const request=(owner=true,origin='https://example.org')=>new Request('https://example.org/api/usage',{
    headers:{origin,authorization:owner?'Bearer usage-owner':''},
  });
  for(let i=0;i<52;i++){
    const run=db.create({fixture:'booking',title:'Task '+i,report:'confidential report'});
    db.mutate(run.id,r=>{r.memoryNotes=['hidden rule'];r.candidates[0].diff='private diff';r.blocker='secret blocker';});
  }
  assert.equal((await GET(request(false))).status,401);
  assert.equal((await GET(request(true,'https://unrelated.example'))).ok,false);
  const response=await GET(request());
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control')||'',/private, no-store/);
  const data=await response.json();
  assert.equal(data.items.length,52);
  assert.equal(data.items.at(-1).title,'Task 0');
  assert.doesNotMatch(JSON.stringify(data),/confidential report|hidden rule|private diff|secret blocker/);
});
