import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/core/store';
import { criteriaDigest, validatePatch, assertPublishable } from '../src/core/policy';

const input = { title: 'Two people can reserve the final seat', report: 'Only one booking may succeed. Cancellation must restore the seat.', fixture: 'booking' as const };
const makeStore = () => new Store(join(mkdtempSync(join(tmpdir(), 'proof-test-')), 'db.sqlite'));
test('a run cannot execute before the owner approves its business criteria', () => {
  const s = makeStore(); const run = s.create(input);
  assert.equal(run.status, 'awaiting_approval');
  assert.throws(() => s.queue(run.id), /approve/i);
  const approved = s.approve(run.id, run.criteria);
  assert.equal(approved.approvedCriteriaHash, criteriaDigest(run.criteria));
  assert.equal(s.queue(run.id).status, 'queued');
});
test('one active run prevents another from consuming repair resources', () => {
  const s = makeStore(); const a = s.create(input); const b = s.create(input);
  s.approve(a.id, a.criteria); s.approve(b.id, b.criteria); s.queue(a.id);
  assert.throws(() => s.queue(b.id), /another run/i);
  s.cancel(a.id); assert.equal(s.queue(b.id).status, 'queued');
});
test('an older active run still blocks execution after fifty new intake reports',()=>{
 const s=makeStore(),a=s.create(input);s.approve(a.id,a.criteria);s.queue(a.id);
 for(let i=0;i<52;i++)s.create(input);
 const b=s.create(input);s.approve(b.id,b.criteria);assert.throws(()=>s.queue(b.id),/another run/i);
});
test('restart recovery marks interrupted work inconclusive without inventing a pass',()=>{
 const s=makeStore(),a=s.create(input);s.approve(a.id,a.criteria);s.queue(a.id);
 s.recoverInterrupted();const r=s.require(a.id);assert.equal(r.status,'failed');assert.match(r.error!,/interrupted/i);assert.equal(r.candidates.some(c=>c.status==='passed'),false);
});
test('cancellation is persisted and cannot be undone by a late worker result', () => {
  const s = makeStore(); const run = s.create(input); s.cancel(run.id);
  assert.equal(s.get(run.id)?.status, 'cancelled');
  assert.throws(() => s.transition(run.id, 'repairing'), /cancelled/i);
});
test('runs and sequential event history survive a coordinator restart', () => {
  const s = makeStore(); const run = s.create(input); s.event(run.id, 'owner', 'Expected behavior recorded');
  const reloaded = new Store(s.path); assert.equal(reloaded.get(run.id)?.title, input.title);
  assert.equal(reloaded.events(run.id).at(-1)?.message, 'Expected behavior recorded');
});
test('repair output cannot modify tests, escape its workspace or publish an empty patch', () => {
  for (const path of ['../secrets', '/etc/passwd', 'tests/acceptance.ts', 'package.json', 'server.mjs/../../file']) {
    assert.throws(() => validatePatch([{ path, content: 'oops' }], ['server.mjs']), /allowed|path/i);
  }
  assert.throws(() => validatePatch([], ['server.mjs']), /empty/i);
  assert.deepEqual(validatePatch([{ path: 'server.mjs', content: 'ok' }], ['server.mjs']), [{ path: 'server.mjs', content: 'ok' }]);
});
test('publication requires matching evaluation, exact patch and explicit approval', () => {
  const candidate = { status: 'passed', patchHash: 'patch-a', evaluatedPatchHash: 'patch-a' };
  assert.throws(() => assertPublishable(candidate, 'patch-b'), /changed/i);
  assert.throws(() => assertPublishable({ ...candidate, status: 'failed' }, 'patch-a'), /passed/i);
  assert.throws(() => assertPublishable({ ...candidate, evaluatedPatchHash: 'old' }, 'patch-a'), /evaluated/i);
  assert.doesNotThrow(() => assertPublishable(candidate, 'patch-a'));
});
