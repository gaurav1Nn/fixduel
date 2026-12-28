import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {digest} from '../src/core/policy';
import {readDiff} from '../src/components/read-diff';
import replay from '../src/components/demo/pricing-replay.json';

test('the public repair walkthrough shows only the reviewed pricing patch and measured results from the same run',()=>{
  const patch=JSON.parse(readFileSync('src/components/demo/pricing-patch.json','utf8'));
  assert.deepEqual(Object.keys(patch).sort(),['commit','diff','durationMs','patchHash','tokens']);
  assert.equal(patch.commit,replay.commit);
  assert.equal(patch.commit,'ca4abd5598');
  assert.equal(patch.durationMs,40802);
  assert.equal(patch.tokens,126348);
  assert.equal(replay.identicalPatches,true);
  assert.equal(patch.patchHash,'6c5e47340196b093d395523fff5c460c60ace5b21850201b8b2e2b97c53eaa86');
  assert.equal(digest(patch.diff),patch.patchHash);
  assert.deepEqual(readDiff(patch.diff).map(file=>file.path),['src/price.mjs','src/receipt.mjs']);
  assert.equal(replay.cases.length,8);
  assert.deepEqual(replay.cases.filter(row=>row.values[0]===row.expected).map(row=>row.id),['free-item']);
  for(const row of replay.cases)assert.deepEqual(row.values.slice(1),[row.expected,row.expected]);
});
