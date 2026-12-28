import {test} from 'node:test';
import assert from 'node:assert/strict';
import {digest} from '../src/core/policy';
import {publicRun} from '../src/core/public-view';
import {reviewRepository} from '../src/repository/review';
import {diagnosisData} from '../src/components/diagnosis-data';
import {reviewFixture} from './helpers/repository-review';

function explainedRun() {
  const run = reviewFixture();
  for (const candidate of run.repositoryReport!.candidates) {
    candidate.attempts[0].explanation = {
      cause: candidate.id === 'a' ? 'The formula adds a unit.' : 'An extra item is charged.',
      changes: 'Charge only the requested quantity.', limitations: [],
    };
  }
  return run;
}

function setVerifiedDiff(run: ReturnType<typeof explainedRun>, diff: string) {
  const hashes = { patchHash: digest(diff), evaluatedPatchHash: digest(diff) };
  Object.assign(run.candidates[0], hashes, {diff});
  Object.assign(run.repositoryReport!.candidates[0], hashes);
}

test('the reported transaction comes first and each result uses the fresh verification by check ID', async () => {
  const run = explainedRun();
  run.qa = {mode: 'quick', tokens: 0, runnerHash: 'runner', cases: [
    {id: 'report-case', name: 'Receipt for $20', input: {kind: 'receipt', quantity: 1, cents: 2000}},
  ]};
  const baseline = run.baseline!.checks[1];
  baseline.id = 'report-case';
  for (const candidate of run.candidates) {
    Object.assign(candidate.evaluation!.checks[1], {id: 'report-case', detail: 'Earlier proposal'});
    const fresh = run.repositoryReport!.candidates.find(c => c.id === candidate.id)!.attempts[0].verification!;
    Object.assign(fresh.checks[1], {id: 'report-case', detail: 'Observed USD 20, copy ' + candidate.id});
    fresh.checks.reverse();
  }
  const diagnosis = diagnosisData(run, await reviewRepository(run))!;
  assert.equal(diagnosis.failures[0].original, 'Expected USD 20, observed USD 21');
  assert.equal(diagnosis.failures[0].name, 'Receipt matches charged amount');
  assert.deepEqual(diagnosis.failures[0].results, [
    {id: 'a', detail: 'Observed USD 20, copy a'}, {id: 'b', detail: 'Observed USD 20, copy b'},
  ]);
  assert.equal(diagnosis.failures[1].original, 'Expected 20, observed 30');
  assert.equal(diagnosis.patches[0].hunks[0].path, 'src/receipt.mjs');
  assert.equal(diagnosis.patches[0].hunks[1].path, 'src/price.mjs');
  assert.equal(diagnosis.patches.length, 1, 'one code excerpt for identical patches');
  assert.deepEqual(diagnosis.patches[0].agents, [
    {id: 'a', cause: 'The formula adds a unit.'}, {id: 'b', cause: 'An extra item is charged.'},
  ]);
});

test('each changed line retains the real old or new line number, including noncontiguous changes and Git-quoted paths', async () => {
  const run = explainedRun();
  const diff = '--- "a/src/caf\\303\\251.mjs"\n+++ "b/src/caf\\303\\251.mjs"\n@@ -5,2 +6,3 @@\n keep\n-old\n+replacement\n+extra\n@@ -20 +22 @@\n--- old comment\n+++ new comment\n';
  setVerifiedDiff(run, diff);
  const diagnosis = diagnosisData(run, await reviewRepository(run))!;
  assert.equal(diagnosis.report, run.report);
  assert.equal(diagnosis.patches.length, 2);
  assert.deepEqual(diagnosis.patches[0].hunks, [
    {path:'src/café.mjs', lines:[
      {side:'removed', number:6, text:'old'},
      {side:'added', number:7, text:'replacement'},
      {side:'added', number:8, text:'extra'},
    ]},
    {path:'src/café.mjs', lines:[
      {side:'removed', number:20, text:'-- old comment'},
      {side:'added', number:22, text:'++ new comment'},
    ]},
  ]);
  assert.equal(diagnosis.patches[1].hunks[0].path, 'src/price.mjs');
});

test('only verified explanations can be linked to code, and a public run never has a diagnosis', async () => {
  const run = explainedRun();
  const completeReview = await reviewRepository(run);
  assert.equal(diagnosisData(publicRun(run), completeReview), undefined);
  run.candidates[0].diff += '+tampered\n';
  const diagnosis = diagnosisData(run, await reviewRepository(run))!;
  assert.deepEqual(diagnosis.patches.flatMap(p => p.agents.map(agent => agent.id)), ['b']);
  assert.deepEqual(diagnosis.failures[0].results.map(r => r.id), ['b']);
  run.repositoryReport!.candidates[1].attempts[0].verification!.checks.pop();
  assert.equal(diagnosisData(run, await reviewRepository(run)), undefined);
  const unexplained = reviewFixture();
  assert.equal(diagnosisData(unexplained, await reviewRepository(unexplained)), undefined);
});

test('excerpts mask recognizable secrets and host paths on every surface and bound large hunks on both sides', async () => {
  const run = explainedRun();
  const privateText = 'Bearer canary12345 ghp_canarysecret123456 /Users/canary/source';
  run.report = privateText;
  run.baseline!.checks[0].detail = privateText;
  run.repositoryReport!.candidates[0].attempts[0].verification!.checks[0].detail = privateText;
  run.repositoryReport!.candidates[0].attempts[0].explanation!.cause = privateText;
  const oldLines = Array.from({length:20}, (_,i) => '-' + privateText + i);
  const added = Array.from({length:20}, (_,i) => '+display(' + i + ')');
  setVerifiedDiff(run, ['--- a/src/a.mjs','+++ b/src/a.mjs','@@ -1,20 +1,20 @@',...oldLines,...added,''].join('\n'));
  const diagnosis = diagnosisData(run, await reviewRepository(run))!;
  const serialized = JSON.stringify(diagnosis);
  assert.doesNotMatch(serialized, /canary/);
  assert.match(serialized, /redacted/);
  const lines = diagnosis.patches[0].hunks[0].lines;
  assert.ok(lines.length <= 8);
  assert.equal(lines[0].side, 'removed');
  assert.equal(lines.at(-1)?.side, 'added');
});
