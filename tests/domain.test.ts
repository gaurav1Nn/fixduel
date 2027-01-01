import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/core/store';
import { criteriaDigest, validatePatch, assertPublishable, publicError } from '../src/core/policy';
import { computeSuiteHash, GOLDEN_CHECKS } from '../src/core/evaluator';

const input = { title: 'Two people can reserve the final seat', report: 'Only one booking may succeed. Cancellation must restore the seat.', fixture: 'booking' as const };
const makeStore = () => new Store(join(mkdtempSync(join(tmpdir(), 'proof-test-')), 'db.sqlite'));

test('EVAL-04 a run cannot execute before the owner approves its business criteria', () => {
  const s = makeStore(); const run = s.create(input);
  assert.equal(run.status, 'awaiting_approval');
  assert.throws(() => s.queue(run.id), /approve/i);
  const approved = s.approve(run.id, run.criteria);
  assert.equal(approved.approvedCriteriaHash, criteriaDigest(run.criteria));
  assert.equal(s.queue(run.id).status, 'queued');
});

test('RUN-01 one active run prevents another from consuming repair resources', () => {
  const s = makeStore(); const a = s.create(input); const b = s.create(input);
  s.approve(a.id, a.criteria); s.approve(b.id, b.criteria); s.queue(a.id);
  assert.throws(() => s.queue(b.id), /another run/i);
  s.cancel(a.id); assert.equal(s.queue(b.id).status, 'queued');
});

test('RUN-02 an older active run still blocks execution after fifty new intake reports', () => {
  const s = makeStore(), a = s.create(input); s.approve(a.id, a.criteria); s.queue(a.id);
  for (let i = 0; i < 52; i++) s.create(input);
  const b = s.create(input); s.approve(b.id, b.criteria);
  assert.throws(() => s.queue(b.id), /another run/i);
});

test('RUN-03 invalid status transitions are refused and leave stored state unchanged', () => {
  const s = makeStore();
  const run = s.create(input);
  assert.throws(() => s.transition(run.id, 'published'), /invalid status transition/i);
  assert.equal(s.require(run.id).status, 'awaiting_approval');
  assert.throws(() => s.transition(run.id, 'ready'), /invalid status transition/i);
  assert.equal(s.require(run.id).status, 'awaiting_approval');
  s.approve(run.id, run.criteria);
  s.queue(run.id);
  s.transition(run.id, 'baseline');
  s.transition(run.id, 'repairing');
  s.transition(run.id, 'evaluating');
  s.transition(run.id, 'ready');
  assert.throws(() => s.transition(run.id, 'repairing'), /invalid status transition/i);
  assert.equal(s.require(run.id).status, 'ready');
  s.transition(run.id, 'published');
  assert.throws(() => s.transition(run.id, 'ready'), /invalid status transition/i);
  assert.equal(s.require(run.id).status, 'published');
});

test('RUN-05 restart recovery marks interrupted work inconclusive without inventing a pass', () => {
  const s = makeStore(), a = s.create(input); s.approve(a.id, a.criteria); s.queue(a.id);
  s.recoverInterrupted();
  const r = s.require(a.id);
  assert.equal(r.status, 'failed');
  assert.equal(r.reason, 'interrupted');
  assert.match(r.error!, /interrupted/i);
  assert.equal(r.candidates.some(c => c.status === 'passed'), false);
  const b = s.create(input); s.approve(b.id, b.criteria);
  assert.equal(s.queue(b.id).status, 'queued');
});

test('RUN-04 cancellation is persisted and cannot be undone by a late worker result', () => {
  const s = makeStore(); const run = s.create(input); s.cancel(run.id);
  assert.equal(s.get(run.id)?.status, 'cancelled');
  assert.throws(() => s.transition(run.id, 'repairing'), /cancelled/i);
});

test('RUN-16 runs and sequential event history survive a coordinator restart', () => {
  const s = makeStore(); const run = s.create(input); s.event(run.id, 'owner', 'Expected behavior recorded');
  const reloaded = new Store(s.path); assert.equal(reloaded.get(run.id)?.title, input.title);
  assert.equal(reloaded.events(run.id).at(-1)?.message, 'Expected behavior recorded');
});

test('EVAL-07 and EVAL-08 repair output cannot modify tests, escape its workspace or publish an empty patch', () => {
  for (const path of ['../secrets', '/etc/passwd', 'tests/acceptance.ts', 'package.json', 'server.mjs/../../file']) {
    assert.throws(() => validatePatch([{ path, content: 'oops' }], ['server.mjs']), /allowed|path/i);
  }
  assert.throws(() => validatePatch([], ['server.mjs']), /empty/i);
  assert.deepEqual(validatePatch([{ path: 'server.mjs', content: 'ok' }], ['server.mjs']), [{ path: 'server.mjs', content: 'ok' }]);
});

test('EVAL-09 duplicate files, excessive file count and oversized files are refused', () => {
  const allowed = Array.from({ length: 15 }, (_, i) => `file-${i}.mjs`);
  assert.throws(() => validatePatch([{ path: 'file-0.mjs', content: 'a' }, { path: 'file-0.mjs', content: 'b' }], allowed), /allowed|path/i);
  const thirteen = Array.from({ length: 13 }, (_, i) => ({ path: `file-${i}.mjs`, content: 'ok' }));
  assert.throws(() => validatePatch(thirteen, allowed), /file count/i);
  assert.throws(() => validatePatch([{ path: 'file-0.mjs', content: 'x'.repeat(150_001) }], allowed), /size/i);
});

test('EVAL-03 suite digest changes whenever any golden check changes', () => {
  const base = computeSuiteHash(GOLDEN_CHECKS);
  const renamed = GOLDEN_CHECKS.map((c, i) => i === 0 ? { ...c, name: 'Modified check name' } : c);
  const modifiedBody = GOLDEN_CHECKS.map((c, i) => i === 0 ? { ...c, run: async () => 'changed logic' } : c);
  assert.notEqual(computeSuiteHash(renamed), base);
  assert.notEqual(computeSuiteHash(modifiedBody), base);
  assert.notEqual(computeSuiteHash(GOLDEN_CHECKS, 5, { invariantSpec: 'changed-invariant' }), base);
  assert.notEqual(computeSuiteHash(GOLDEN_CHECKS, 5, { uiSpec: 'changed-ui' }), base);
  assert.equal(computeSuiteHash(GOLDEN_CHECKS), base);
});

test('PUB-01 and PUB-04 publication requires matching evaluation, exact patch, destination and approval', () => {
  const candidate = { status: 'passed', patchHash: 'patch-a', evaluatedPatchHash: 'patch-a' };
  assert.throws(() => assertPublishable(candidate, 'patch-b'), /changed/i);
  assert.throws(() => assertPublishable({ ...candidate, status: 'failed' }, 'patch-a'), /passed/i);
  assert.throws(() => assertPublishable({ ...candidate, evaluatedPatchHash: 'old' }, 'patch-a'), /evaluated/i);
  assert.throws(() => assertPublishable(candidate, 'patch-a', { approvedRepo: 'owner/a', currentRepo: 'owner/b' }), /destination repository/i);
  assert.throws(() => assertPublishable(candidate, 'patch-a', { approvedBase: 'main', currentBase: 'release' }), /destination branch/i);
  assert.doesNotThrow(() => assertPublishable(candidate, 'patch-a', { approvedRepo: 'owner/a', currentRepo: 'owner/a', approvedBase: 'main', currentBase: 'main' }));
});

test('SEC-04 secret token formats are redacted from public errors', () => {
  const canaryGhp = 'ghp_1234567890abcdefghij1234567890';
  const canaryPat = 'github_pat_1234567890_abcdefghijklmnop';
  const canaryBearer = 'CANARY_BEARER_TOKEN_SECRET';
  const canarySk = 'sk-proj-CANARYSECRET999';
  const canaryFm = 'fm2_CANARYFLYTOKEN';
  const canaryCookie = 'CANARYCOOKIE123';
  const out = publicError(new Error(`fail ${canaryGhp} ${canaryPat} Bearer ${canaryBearer} ${canarySk} ${canaryFm} proof_owner=${canaryCookie}`));
  for (const secret of [canaryGhp, canaryPat, canaryBearer, canarySk, canaryFm, canaryCookie]) {
    assert.equal(out.includes(secret), false, `Secret leaked in publicError: ${secret}`);
  }
  assert.match(out, /\[redacted\]/);
});

test('public errors redact the configured owner credential even without a recognizable token prefix', () => {
  const before = process.env.PROOF_OWNER_TOKEN;
  process.env.PROOF_OWNER_TOKEN = 'custom-owner-secret-value';
  try { assert.ok(!publicError(new Error('Failed with custom-owner-secret-value')).includes('custom-owner-secret-value')); }
  finally { if (before === undefined) delete process.env.PROOF_OWNER_TOKEN; else process.env.PROOF_OWNER_TOKEN = before; }
});
