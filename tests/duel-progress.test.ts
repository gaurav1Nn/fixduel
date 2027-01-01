import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CandidateStatus, Run } from '../src/core/types';
import { reviewRepository } from '../src/repository/review';
import { progressFor, resultFor } from '../src/components/duel/progress';
import { reviewFixture } from './helpers/repository-review';

function running(a: CandidateStatus, b: CandidateStatus): Run {
  const run = reviewFixture();
  run.status = 'repairing';
  run.selectedCandidate = undefined;
  run.repositoryReport = undefined;
  run.candidates = run.candidates.map(({ id, name, strategy }) => ({
    id, name, strategy, files: [], diff: '', status: id === 'a' ? a : b,
  }));
  return run;
}

test('inspect the original before any patch exists, even when the public view omits the test plan', () => {
  const run = running('pending', 'pending');
  run.status = 'baseline';
  run.baseline = undefined;
  assert.deepEqual(progressFor(run)?.art, { a: 'inspect', b: 'inspect' });
  run.qa = { mode: 'replay', tokens: 0, runnerHash: 'saved', cases: [] };
  assert.equal(progressFor(run), null);
  run.qa = undefined;
  run.status = 'repairing';
  assert.equal(progressFor(run)?.art.scan, undefined);
  assert.doesNotMatch(progressFor(run)!.heading, /writing|fix [ab]/i);
});

test('the repository scanner follows the actual candidate, including a retry after a failed check', () => {
  const run = running('repairing', 'pending');
  assert.deepEqual(progressFor(run)?.art, { a: 'write', b: 'wait' });
  run.candidates[0].status = 'evaluating';
  const checking = progressFor(run)!;
  assert.equal(checking.art.scan, 'a');
  assert.match(checking.detail, /2 checks/);
  assert.match(checking.note!, /Fix B is waiting/);
  run.candidates[0].status = 'repairing';
  run.candidates[0].evaluation = run.baseline;
  assert.deepEqual(progressFor(run)?.art, { a: 'write', b: 'wait' });
  run.candidates[0].status = 'failed';
  run.candidates[1].status = 'evaluating';
  assert.equal(progressFor(run)?.art.scan, 'b');
  assert.equal(progressFor(run)?.art.a, 'broken');
});

test('booking can write in parallel but tests only one patch at a time', () => {
  const run = running('repairing', 'repairing');
  run.fixture = 'booking';
  run.repository = undefined;
  assert.deepEqual(progressFor(run)?.art, { a: 'write', b: 'write' });
  run.candidates[1].status = 'evaluating';
  assert.deepEqual(progressFor(run)?.art, { a: 'write', b: 'wait' });
  run.candidates[0].status = 'evaluating';
  assert.equal(progressFor(run)?.art.scan, undefined);
  run.status = 'evaluating';
  assert.equal(progressFor(run)?.art.scan, 'a');
  run.candidates[0].status = 'passed';
  assert.equal(progressFor(run)?.art.scan, 'b');
  run.candidates[1].status = 'passed';
  assert.equal(progressFor(run)?.art.scan, undefined);
});

test('a cancellation request or a stopped run always takes precedence over stale activity', () => {
  const run = running('evaluating', 'pending');
  run.cancelRequested = true;
  assert.equal(progressFor(run), null);
  run.cancelRequested = false;
  for (const status of ['awaiting_approval', 'ready', 'checked', 'failed', 'cancelled', 'published'] as const) {
    run.status = status;
    assert.equal(progressFor(run), null);
    assert.equal(resultFor(run), null);
  }
});

test('only independently verified repository fixes present a patch, including an identical pair', async () => {
  const run = reviewFixture();
  assert.equal(resultFor(run), null);
  assert.deepEqual(resultFor(run, await reviewRepository(run)), { a: 'present', b: 'present' });
  run.candidates[1].diff += 'changed';
  assert.deepEqual(resultFor(run, await reviewRepository(run)), { a: 'present', b: 'wait' });
  run.selectedCandidate = 'b';
  assert.equal(resultFor(run, await reviewRepository(run)), null);
});

test('show a broken patch for failed checks but never blame a patch for an environment error', () => {
  const run = running('failed', 'failed');
  run.status = 'failed';
  run.reason = 'neither_passed';
  assert.deepEqual(resultFor(run), { a: 'broken', b: 'broken' });
  run.reason = 'infrastructure';
  assert.equal(resultFor(run), null);
  run.fixture = 'booking';
  run.repository = undefined;
  run.status = 'ready';
  run.reason = undefined;
  run.selectedCandidate = 'b';
  run.candidates[1].status = 'passed';
  assert.deepEqual(resultFor(run), { a: 'broken', b: 'present' });
});

test('an inconclusive booking check keeps its mechanic neutral even when the other fix passes', () => {
  for (const issue of [{ timeout: true }, { infrastructureError: 'Browser stopped' }, { inconclusive: true }]) {
    const run = running('failed', 'evaluating');
    run.fixture = 'booking';
    run.repository = undefined;
    run.status = 'evaluating';
    run.candidates[0].evaluation = { ...run.baseline!, ...issue };
    assert.equal(progressFor(run)?.art.a, 'wait');
    run.status = 'ready';
    run.candidates[1].status = 'passed';
    run.selectedCandidate = 'b';
    assert.deepEqual(resultFor(run), { a: 'wait', b: 'present' });
  }
});
