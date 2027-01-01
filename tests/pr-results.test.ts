import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observePrCheck,prEvidence} from '../src/repository/pr-results';
import type {PrCheck,PrManifest} from '../src/repository/pr-manifest';
import type {PrCheckRun} from '../src/repository/pr-execution-types';

const check:PrCheck={id:'capacity',category:'business',argv:['node','/checks/seat.mjs'],timeoutMs:1000,repeats:2,format:'assertions'};
const manifest={config:{checks:[check]}} as PrManifest;
function run(revision:'base'|'merged',repeat:number,passed:boolean,id='last-seat'){
  return observePrCheck(check,{code:0,stdout:JSON.stringify({checks:[{id,name:'Last seat',passed,detail:passed?'One reservation':'Two reservations'}]}),stderr:'',timedOut:false},revision,repeat,12);
}
test('independent repeats identify a new regression and distinguish an existing failure',()=>{
  const runs=[run('base',1,true),run('base',2,true),run('merged',1,false),run('merged',2,false)];
  const result=prEvidence(manifest,runs)[0];assert.equal(result.status,'failed');assert.match(result.detail,/new regression/i);
  runs[0]=run('base',1,false);runs[1]=run('base',2,false);
  assert.match(prEvidence(manifest,runs)[0].detail,/already fail/i);
});
test('a repaired behavior passes only after baseline and merged checks complete twice',()=>{
  const runs=[run('base',1,false),run('base',2,false),run('merged',1,true),run('merged',2,true)];
  assert.equal(prEvidence(manifest,runs)[0].status,'passed');
  assert.equal(prEvidence(manifest,runs.slice(0,3))[0].status,'pending');
});
test('timeouts, missing tools, malformed results and changing assertion identities cannot pass',()=>{
  for(const result of [{code:0,timedOut:true,stdout:''},{code:127,timedOut:false,stdout:''},{code:0,timedOut:false,stdout:'{}'}]){
    assert.equal(observePrCheck(check,{...result,stderr:''},'merged',1,1).status,'inconclusive');
  }
  const changed=[run('base',1,true),run('base',2,true),run('merged',1,true,'new-case'),run('merged',2,true,'new-case')];
  assert.equal(prEvidence(manifest,changed)[0].status,'inconclusive');
  const flaky=[run('base',1,true),run('base',2,true),run('merged',1,true),run('merged',2,false)];
  assert.equal(prEvidence(manifest,flaky)[0].status,'inconclusive');
});
test('mutation results require valid baselines and report surviving deliberate bugs',()=>{
  const mutation={...check,category:'mutation' as const,format:'mutation' as const};
  const observe=(status:string)=>observePrCheck(mutation,{code:0,stdout:JSON.stringify({mutations:[{id:'remove-guard',status}]}),stderr:'',timedOut:false},'merged',1,1);
  assert.equal(observe('killed').status,'passed');assert.equal(observe('survived').status,'failed');
  for(const status of ['invalid','timeout','equivalent','made-up'])assert.equal(observe(status).status,'inconclusive');
});
test('retained output is bounded and recognized credentials are redacted',()=>{
  const result=observePrCheck({...check,format:'exit'},{code:1,stdout:'Bearer token12345678901234567890123456789 '+ 'x'.repeat(10000),stderr:'',timedOut:false},'merged',1,1);
  assert.equal(result.status,'failed');assert.ok(result.stdout.length<=4000);assert.ok(!result.stdout.includes('token123456789'));
});

test('a different failing assertion on the proposed merge is a new regression despite a baseline bug',()=>{
  const result=(revision:'base'|'merged',repeat:number)=>observePrCheck(check,{code:0,stderr:'',timedOut:false,stdout:JSON.stringify({checks:[
    {id:'old-bug',name:'Old behavior',passed:revision==='merged',detail:'Old issue'},
    {id:'new-bug',name:'Protected behavior',passed:revision==='base',detail:'A newly broken rule'},
  ]})},revision,repeat,1);
  const evidence=prEvidence(manifest,[result('base',1),result('base',2),result('merged',1),result('merged',2)])[0];
  assert.equal(evidence.status,'failed');assert.match(evidence.detail,/new regression/i);
});
test('different failing assertions across repeats are inconsistent even when both runs fail',()=>{
  const one=run('merged',1,false),two=run('merged',2,false);
  one.assertions=[{id:'old',passed:true},{id:'new',passed:false}];
  two.assertions=[{id:'old',passed:false},{id:'new',passed:true}];
  const first=run('base',1,false),second=run('base',2,false);
  first.assertions=second.assertions=[{id:'old',passed:false},{id:'new',passed:true}];
  assert.equal(prEvidence(manifest,[first,second,one,two])[0].status,'inconclusive');
});
test('the same failed rule remains reproducible when diagnostic text varies between repeats',()=>{
  const first=run('merged',1,false);
  const second=observePrCheck(check,{code:0,stdout:JSON.stringify({checks:[{id:'last-seat',name:'Last seat',passed:false,detail:'Two reservations, elapsed 1s'}]}),stderr:'',timedOut:false},'merged',2,1000);
  assert.equal(first.assertions?.[0].name,'Last seat');
  assert.equal(first.assertions?.[0].detail,'Two reservations');
  assert.equal(prEvidence(manifest,[run('base',1,true),run('base',2,true),first,second])[0].status,'failed');
});
test('two repetitions must cover both approved attempts and identical assertion identifiers',()=>{
  const first=run('base',1,true,'a\nb'),second=run('base',2,true,'a\nb');
  const one=run('merged',1,false),two=run('merged',2,false);
  one.assertions=two.assertions=[{id:'a',passed:false},{id:'b',passed:false}];
  assert.equal(prEvidence(manifest,[first,second,one,two])[0].status,'inconclusive');
  assert.equal(prEvidence(manifest,[run('base',1,true),run('base',3,true),run('merged',1,false),run('merged',2,false)])[0].status,'pending');
});
test('mutation output cannot retain unbounded identifiers',()=>{
  const mutation={...check,format:'mutation' as const};
  const result=observePrCheck(mutation,{code:0,stdout:JSON.stringify({mutations:[{id:'x'.repeat(300000),status:'killed'}]}),stderr:'',timedOut:false},'merged',1,1);
  assert.equal(result.status,'inconclusive');assert.equal(result.assertions,undefined);
});
