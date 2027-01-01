import {test} from 'node:test';
import assert from 'node:assert/strict';
import {digest} from '../src/core/policy';
import {reviewRepository} from '../src/repository/review';
import {reviewFixture} from './helpers/repository-review';

test('recommend the smallest independently verified repair while preserving owner selection',async()=>{
  const run=reviewFixture(),a=run.candidates[0];
  a.diff=a.diff.replace('@@ -1 +1 @@','@@ -1 +1,2 @@').replace('+export const total = (price, qty) => price * qty;','+// Preserve the quantity contract.\n+export const total = (price, qty) => price * qty;');
  a.patchHash=a.evaluatedPatchHash=digest(a.diff);Object.assign(run.repositoryReport!.candidates[0],{patchHash:a.patchHash,evaluatedPatchHash:a.patchHash});
  const review=await reviewRepository(run);
  assert.equal(review.recommended,'b');assert.equal(run.selectedCandidate,'a');
  assert.equal(review.identicalPatches,false);
  assert.match(review.recommendationReason,/changed lines/i);
  assert.deepEqual(review.candidates.map(c=>[c.files,c.added,c.removed]),[[2,3,2],[2,2,2]]);
  assert.equal(review.observedFailures.length,2);assert.equal(review.candidates[1].improvements.length,2);
});

test('modified patch bytes, a failed fresh check and a different suite cannot receive a recommendation',async()=>{
  for(const mutate of [
    (r:ReturnType<typeof reviewFixture>)=>{r.candidates[0].diff+='\n+unverified change';},
    (r:ReturnType<typeof reviewFixture>)=>{r.repositoryReport!.candidates[0].attempts[0].verificationChecks![0].code=1;},
    (r:ReturnType<typeof reviewFixture>)=>{r.repositoryReport!.suiteHash='other-suite';},
    (r:ReturnType<typeof reviewFixture>)=>{r.repositoryReport!.candidates[0].attempts[0].verification!.checks.pop();},
    (r:ReturnType<typeof reviewFixture>)=>{r.repositoryReport!.candidates[0].attempts[0].patchHash='different-attempt';},
    (r:ReturnType<typeof reviewFixture>)=>{r.candidates[0].evaluation!.checks[0].passed=false;},
    (r:ReturnType<typeof reviewFixture>)=>{r.repositoryReport!.candidates[0].attempts[0].verification!.checks[1].id='total';},
  ]){
    const run=reviewFixture();run.candidates[1].status='failed';mutate(run);
    const review=await reviewRepository(run);assert.equal(review.recommended,undefined);assert.equal(review.candidates[0].verified,false);
  }
});

test('missing historical metrics stay unavailable and ties are deterministic',async()=>{
  const run=reviewFixture();run.candidates.reverse();
  let review=await reviewRepository(run);assert.equal(review.recommended,'a');
  assert.equal(review.identicalPatches,true);
  delete run.repositoryReport;delete run.candidates[0].durationMs;delete run.candidates[0].tokens;
  review=await reviewRepository(run);
  assert.equal(review.candidates[0].attempts,undefined);assert.equal(review.candidates[0].durationMs,undefined);assert.equal(review.candidates[0].tokens,undefined);
  assert.equal(review.recommended,undefined);assert.match(review.candidates[0].limitations.join(' '),/verification|record/i);
});
