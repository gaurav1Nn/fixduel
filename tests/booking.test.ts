import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalSandbox } from '../src/platform/local';
import { evaluate } from '../src/core/evaluator';
test('independent business checks reproduce the declared booking bugs and preserve the valid behavior',async()=>{
  const platform=new LocalSandbox(await mkdtemp(join(tmpdir(),'proof-fixture-')));const w=await platform.create('baseline');
  try{const url=await platform.start(w);const result=await evaluate(url,w.evaluationToken);assert.equal(result.passed,false);assert.equal(result.checks.find(c=>c.id==='race')?.passed,false);assert.equal(result.checks.find(c=>c.id==='idempotency')?.passed,false);assert.equal(result.checks.find(c=>c.id==='identity')?.passed,false);for(const id of ['reservation','ownership','cancellation','consistency'])assert.equal(result.checks.find(c=>c.id===id)?.passed,true,id);}finally{await platform.destroy(w);}
});
