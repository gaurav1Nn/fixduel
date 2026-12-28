import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewFixture} from './helpers/repository-review';
import {challengeEvidence} from '../scripts/export-challenge';

// Synthetic records exercise the exporter without access to a private database.
function pricingRun(){
  const run = reviewFixture();
  run.report = 'PRIVATE: do not copy the report';
  const details = [
    ['receipt-zero','USD 0','USD 1'],
    ['receipt-total','USD 20','USD 21'],
    ['receipt-cents','USD 2.51','USD 3.51'],
    ['quantity-zero','0','10'],
    ['quantity-one','10','20'],
    ['quantity-two','20','30'],
    ['rounding','2.51','3.7649999999999997'],
    ['free-item','0','0'],
  ];
  const checks = (baseline: boolean) => details.map(([id, expected, original]) => ({
    id, name: 'PRIVATE: filename', durationMs: 0,
    detail: `Expected ${expected}, observed ${baseline ? original : expected}`,
    passed: !baseline || original === expected,
  }));
  run.baseline!.checks = checks(true);
  run.repositoryReport!.baseline!.checks = checks(true);
  for (const candidate of run.candidates) candidate.evaluation!.checks = checks(false);
  for (const candidate of run.repositoryReport!.candidates) {
    const attempt = candidate.attempts[0];
    attempt.verification!.checks = checks(false).reverse();
    attempt.acceptance = structuredClone(attempt.verification);
  }
  return run;
}

test('visitors get measured original and fresh-copy values for all cases, including a passing baseline and tied fixes', async () => {
  const run = pricingRun();
  const evidence = await challengeEvidence(run);
  assert.equal(evidence.cases.length, 8);
  assert.deepEqual(evidence.cases.find(row => row.id === 'quantity-two')?.values, ['30','20','20']);
  assert.deepEqual(evidence.cases.find(row => row.id === 'receipt-total')?.values, ['USD 21','USD 20','USD 20']);
  assert.deepEqual(evidence.cases.find(row => row.id === 'free-item')?.values, ['0','0','0']);
  assert.equal(evidence.identicalPatches, true);
  for (const row of evidence.cases) {
    assert.ok(row.choices.includes(row.values[0]));
    assert.equal(new Set(row.choices).size, 3);
  }
  const output = JSON.stringify(evidence);
  for (const text of [run.id, 'PRIVATE', 'diff --git', 'src/price.mjs', 'Repair quantity', 'Codex · authenticated subscription']) {
    assert.ok(!output.includes(text));
  }
});

test('scripted or altered proposals cannot be presented as genuine verified repairs', async () => {
  const run = pricingRun();
  run.repositoryReport!.generation = 'scripted';
  await assert.rejects(challengeEvidence(run));
  run.repositoryReport!.generation = 'codex';
  run.candidates[1].diff += 'edited';
  await assert.rejects(challengeEvidence(run));
});

test('reject contradictions, unexpected private text and edited measurements in the saved records', async () => {
  const changed = pricingRun();
  changed.repositoryReport!.candidates[1].attempts[0].verification!.checks[0].detail = 'Expected 0, observed 40';
  await assert.rejects(challengeEvidence(changed));
  const exposed = pricingRun();
  exposed.repositoryReport!.baseline!.checks[0].detail = exposed.baseline!.checks[0].detail = 'Expected USD 0, observed USD 1 PRIVATE';
  await assert.rejects(challengeEvidence(exposed));
  const inconsistent = pricingRun();
  inconsistent.baseline!.checks[0].detail = 'Expected USD 0, observed USD 2';
  await assert.rejects(challengeEvidence(inconsistent));
  const contradictory = pricingRun();
  contradictory.baseline!.checks[0].passed = contradictory.repositoryReport!.baseline!.checks[0].passed = true;
  await assert.rejects(challengeEvidence(contradictory));
});

test('a contradictory green baseline or a missing acceptance run cannot be replayed as a verified repair', async () => {
  const green = pricingRun();
  green.repositoryReport!.baseline!.passed = true;
  await assert.rejects(challengeEvidence(green));
  const incomplete = pricingRun();
  delete incomplete.repositoryReport!.candidates[0].attempts[0].acceptance;
  await assert.rejects(challengeEvidence(incomplete));
});
