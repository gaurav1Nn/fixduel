import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,access} from 'node:fs/promises';
import {join} from 'node:path';
import {loadProfile} from '../src/repository/profile';
import {runRepository,type AgentInput,type Proposal} from '../src/repository/engine';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
const proposal=(diff=twoFileDiff):Proposal=>({diff,summary:'Correct item quantities and receipt amounts.',tokens:50,model:'scripted integration proposal'});
const onlyPrice=twoFileDiff.slice(0,twoFileDiff.indexOf('diff --git a/src/receipt'));
test('two independent multi-file repairs receive exact feedback and earn fresh-copy verification',async()=>{
 const f=await fixtureRepository(),inputs:AgentInput[]=[];try{
  const p=await loadProfile(f.file),result=await runRepository(p,{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Quantities and receipts overcharge.',agent:async input=>{inputs.push(input);return proposal(input.attempt===1?onlyPrice:twoFileDiff);}});
  assert.equal(result.status,'verified');assert.equal(result.baseline?.checks.filter(c=>!c.passed).length,2);assert.equal(result.candidates.length,2);
  for(const c of result.candidates){assert.equal(c.status,'verified');assert.equal(c.attempts.length,2);assert.equal(c.attempts[1].paths?.length,2);assert.ok(c.attempts[1].verification?.passed);assert.equal(c.evaluatedPatchHash,c.patchHash);assert.deepEqual(c.attempts[1].verificationChecks?.map(check=>check.name),['typecheck','unit','build']);}
  assert.ok(inputs.filter(i=>i.attempt===2).every(i=>i.feedback.includes('Expected USD 20, observed USD 21')));
  assert.ok(inputs.filter(i=>i.attempt===1).every(i=>i.previousDiff===''));assert.notEqual(inputs[0].workspace,inputs[2].workspace);
  assert.equal(result.tokens,200);assert.equal(JSON.parse(await readFile(join(f.root,'out/report.json'),'utf8')).status,'verified');
  assert.ok((await readFile(join(f.repo,'src/price.mjs'),'utf8')).includes('(qty + 1)'));await assert.rejects(access(join(f.root,'out/work')));
 }finally{await f.cleanup();}
});
test('failed repairs stop at three attempts per independent strategy',async()=>{
 const f=await fixtureRepository();let calls=0;try{
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Repair receipt.',agent:async()=>{calls++;return proposal(onlyPrice);}});
  assert.equal(r.status,'failed');assert.equal(calls,6);assert.deepEqual(r.candidates.map(c=>c.attempts.length),[3,3]);assert.equal(r.tokens,300);
 }finally{await f.cleanup();}
});
test('baseline harness failures are inconclusive and never trigger model work',async()=>{
 const f=await fixtureRepository();try{
  await writeFile(join(f.suite,'accept.mjs'),"throw new Error('startup broke');");let calls=0;
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async()=>{calls++;return proposal();}});
  assert.equal(r.status,'inconclusive');assert.equal(calls,0);assert.match(r.error||'',/acceptance|suite/i);
 }finally{await f.cleanup();}
});
test('an already passing baseline stops without using model tokens',async()=>{
 const f=await fixtureRepository();try{
  await writeFile(join(f.suite,'accept.mjs'),`console.log(JSON.stringify({checks:[{id:'healthy',name:'Healthy baseline',passed:true,detail:'All good'}]}))`);
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async()=>{throw new Error('Must not be called');}});
  assert.equal(r.status,'not_reproduced');assert.equal(r.tokens,0);
 }finally{await f.cleanup();}
});
test('suite tampering cannot become a verified result',async()=>{
 const f=await fixtureRepository();try{
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async()=>{await writeFile(join(f.suite,'accept.mjs'),"console.log('{}')");return proposal();}});
  assert.equal(r.status,'inconclusive');assert.ok(r.candidates.every(c=>c.status!=='verified'));assert.match(r.error||'',/suite.*changed/i);assert.equal(r.tokens,50);assert.equal(r.usageKnown,true);
 }finally{await f.cleanup();}
});
test('missing usage cannot be reported as a free verified repair',async()=>{
 const f=await fixtureRepository();try{
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async()=>({...proposal(),tokens:undefined})});
  assert.equal(r.status,'inconclusive');assert.ok(r.candidates.every(c=>c.status!=='verified'));assert.match(r.error||'',/usage/i);
 }finally{await f.cleanup();}
});
test('a shared token budget stops more attempts and refuses the over-budget patch',async()=>{
 const f=await fixtureRepository();let calls=0;try{
  const p=await loadProfile(f.file);p.budgets.maxTokens=75;
  const r=await runRepository(p,{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async()=>{calls++;return proposal(onlyPrice);}});
  assert.equal(r.status,'failed');assert.equal(calls,2);assert.equal(r.tokens,100);assert.ok(r.candidates.every(c=>c.status!=='verified'));
 }finally{await f.cleanup();}
});
test('command failure feedback reaches the next attempt and protected files cannot be repaired',async()=>{
 const f=await fixtureRepository();const feedback:string[]=[];try{
  const p=await loadProfile(f.file);p.checks[0].argv=[process.execPath,'-e',"console.error('typecheck diagnostic');process.exit(1)"];
  const r=await runRepository(p,{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async i=>{feedback.push(i.feedback);return proposal(i.attempt===1?twoFileDiff.replaceAll('src/price.mjs','tests/contract.mjs'):twoFileDiff);}});
  assert.equal(r.status,'failed');assert.ok(feedback.some(f=>f.includes('protected')));assert.ok(feedback.some(f=>f.includes('typecheck diagnostic')));
  assert.ok(r.candidates.every(c=>c.attempts.every(a=>!a.verification?.passed)));
 }finally{await f.cleanup();}
});
test('cancellation stops model work and persists a cancelled report',async()=>{
 const f=await fixtureRepository(),controller=new AbortController();try{
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',signal:controller.signal,agent:async()=>{controller.abort();return proposal();}});
  assert.equal(r.status,'cancelled');assert.ok(r.candidates.every(c=>c.status!=='verified'));assert.equal(r.tokens,50);assert.equal(r.usageKnown,true);
 }finally{await f.cleanup();}
});
test('a slow model is stopped by the wall-time budget rather than retrying',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file);p.budgets.wallTimeMs=1000;
  const r=await runRepository(p,{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:input=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>resolve(proposal()),5000);input.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(new Error('stopped'))},{once:true});})});
  assert.equal(r.status,'inconclusive');assert.ok(r.durationMs<3000);assert.ok(r.candidates.every(c=>c.status!=='verified'));
 }finally{await f.cleanup();}
});
test('a pass that cannot be reproduced in a fresh copy is inconclusive',async()=>{
 const f=await fixtureRepository();try{
  const original=await readFile(join(f.suite,'accept.mjs'),'utf8');await writeFile(join(f.suite,'accept.mjs'),original.replace("passed:total(10,2)===20","passed:total(10,2)===20&&!process.argv[2].endsWith('-verify')"));
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async()=>proposal()});
  assert.equal(r.status,'inconclusive');assert.ok(r.candidates.every(c=>c.status!=='verified'));assert.match(r.error||'',/inconsistent/);
 }finally{await f.cleanup();}
});
test('a thrown real Codex parsing failure keeps usage unknown rather than reporting zero',async()=>{
 const f=await fixtureRepository();try{
  const {parseCodexProposal}=await import('../src/repository/codex');
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'codex',report:'Bug',agent:async()=>parseCodexProposal(JSON.stringify({summary:'A generated fix',diff:twoFileDiff}),'')});
  assert.equal(r.status,'inconclusive');assert.equal(r.usageKnown,false);
 }finally{await f.cleanup();}
});
test('baseline, candidate and independent verification do not share HOME state',async()=>{
 const f=await fixtureRepository();try{
  const entry=join(f.suite,'accept.mjs');let code=await readFile(entry,'utf8');
  code=code.replace("console.log(JSON.stringify({checks:[",`import {existsSync,writeFileSync} from 'node:fs';const marker=join(process.env.HOME,'acceptance-marker');const fresh=!existsSync(marker);writeFileSync(marker,'seen');\nconsole.log(JSON.stringify({checks:[{id:'fresh-home',name:'No cache carried from another evaluation',passed:fresh,detail:'Evaluation starts with fresh HOME state'},`);
  await writeFile(entry,code);
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async()=>proposal()});
  assert.equal(r.status,'verified');assert.ok(r.candidates.every(c=>c.status==='verified'));
 }finally{await f.cleanup();}
});

const isB=(input:AgentInput)=>input.strategy.startsWith('Independent');
test('a failed model call for one fix keeps the other verified fix',async()=>{
 for(const failing of ['a','b'] as const){
  const f=await fixtureRepository();try{
   const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async input=>{
    if(isB(input)===(failing==='b'))throw new Error('Model unavailable');return proposal();
   }});
   const lost=r.candidates.find(c=>c.id===failing)!,kept=r.candidates.find(c=>c.id!==failing)!;
   assert.equal(r.status,'verified',r.error);assert.equal(kept.status,'verified');assert.equal(kept.evaluatedPatchHash,kept.patchHash);assert.ok(kept.patchHash);
   assert.equal(lost.status,'inconclusive');assert.equal(lost.attempts.length,1);assert.match(lost.attempts[0].error||'',/Model unavailable/);
   assert.equal(r.usageKnown,false,'Tokens from the failed call are unknown.');assert.equal(r.tokens,50);
  }finally{await f.cleanup();}
 }
});
test('a patch that crashes the acceptance suite is a failed attempt for that fix only',async()=>{
 const f=await fixtureRepository(),feedback:string[]=[];try{
  const crash=twoFileDiff.replace('+export const total = (price, qty) => price * qty;',"+export const total = () => { throw new Error('zero quantity'); };");
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async input=>{
   if(!isB(input))return proposal();
   feedback.push(input.feedback);return proposal(input.attempt===1?crash:twoFileDiff);
  }});
  assert.equal(r.status,'verified',r.error);assert.deepEqual(r.candidates.map(c=>c.status),['verified','verified']);
  assert.equal(r.candidates[1].attempts.length,2);assert.match(r.candidates[1].attempts[0].error||'',/acceptance/i);
  assert.match(feedback[1],/zero quantity/);assert.ok(!feedback[1].includes(f.root));
 }finally{await f.cleanup();}
});
test('a patch that hangs the acceptance suite is a failed attempt for that fix only',async()=>{
 const f=await fixtureRepository();try{
  const hang=twoFileDiff.replace('+export const total = (price, qty) => price * qty;','+export const total = () => { for(;;); };');
  const p=await loadProfile(f.file);p.budgets.commandTimeMs=1000;p.budgets.attempts=1;
  const r=await runRepository(p,{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async input=>proposal(isB(input)?hang:twoFileDiff)});
  assert.equal(r.status,'verified',r.error);assert.deepEqual(r.candidates.map(c=>c.status),['verified','failed']);
 }finally{await f.cleanup();}
});
test('suite tampering during the second fix still withdraws the first',async()=>{
 const f=await fixtureRepository();try{
  const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async input=>{
   if(isB(input)){await writeFile(join(f.suite,'accept.mjs'),"console.log('{}')");throw new Error('Model unavailable');}return proposal();
  }});
  assert.equal(r.status,'inconclusive');assert.ok(r.candidates.every(c=>c.status!=='verified'&&!c.evaluatedPatchHash));assert.match(r.error||'',/suite.*changed/i);
 }finally{await f.cleanup();}
});
test('missing usage stops further model calls without withdrawing a verified fix',async()=>{
 for(const [missing,status,calls] of [['a','inconclusive',1],['b','verified',2]] as const){
  const f=await fixtureRepository();let made=0;try{
   const r=await runRepository(await loadProfile(f.file),{outputDirectory:join(f.root,'out'),generation:'scripted',report:'Bug',agent:async input=>{
    made++;return isB(input)===(missing==='b')?{...proposal(),tokens:undefined}:proposal();
   }});
   assert.equal(made,calls);assert.equal(r.status,status);assert.equal(r.usageKnown,false);
   assert.deepEqual(r.candidates.map(c=>c.status),missing==='a'?['inconclusive','inconclusive']:['verified','inconclusive']);
  }finally{await f.cleanup();}
 }
});
