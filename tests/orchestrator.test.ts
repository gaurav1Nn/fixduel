import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/core/store';
import { executeRun, isLocalBackendBlocked, recoverAndCleanup } from '../src/core/orchestrator';
import { SUITE_HASH } from '../src/core/evaluator';
import type { Evaluation } from '../src/core/types';
import type { Sandbox, Workspace } from '../src/platform/types';

const input = { title: 'Race bug', report: 'Two users can book the last seat.', fixture: 'booking' as const };

function makeStore() {
  const dir = mkdtempSync(join(tmpdir(), 'proof-orch-'));
  return { dir, store: new Store(join(dir, 'proof.sqlite')) };
}

function makeEval(opts: Partial<Evaluation> & { racePassed?: boolean } = {}): Evaluation {
  const racePassed = opts.racePassed ?? true;
  return {
    checks: [
      { id: 'reservation', name: 'Reserve', passed: true, detail: 'ok', durationMs: 1 },
      { id: 'race', name: 'Race', passed: racePassed, detail: racePassed ? 'ok' : 'oversold', durationMs: 1 },
    ],
    passed: opts.passed ?? racePassed,
    startedAt: new Date().toISOString(),
    durationMs: 5,
    suiteHash: SUITE_HASH,
    trials: 5,
    ...opts,
  };
}

class FakeSandbox implements Sandbox {
  kind = 'sprites' as const;
  log: string[] = [];
  files = new Map<string, Map<string, string>>();
  active = new Set<string>();
  maxActive = 0;
  failDestroyFor = new Set<string>();
  failCreateCommand = false;
  onWrite?: (id: string, path: string, content: string) => void;
  onDestroy?: (id: string) => void;
  onFork?: (id: string) => void;

  async create(id: string, onCreated?: (id: string) => void): Promise<Workspace> {
    this.log.push(`create:${id}`);
    this.active.add(id);
    this.maxActive = Math.max(this.maxActive, this.active.size);
    onCreated?.(id);
    if (this.failCreateCommand) {
      throw new Error(`Setup command failed on ${id}`);
    }
    this.files.set(id, new Map([['booking.mjs', 'ORIGINAL_SOURCE'], ['server.mjs', 'SERVER']]));
    return { id, url: `https://${id}.sprites.app`, evaluationToken: `tok-${id}` };
  }
  async fork(source: Workspace, id: string, onCreated?: (id: string) => void): Promise<Workspace> {
    this.log.push(`fork:${source.id}->${id}`);
    this.active.add(id);
    this.maxActive = Math.max(this.maxActive, this.active.size);
    onCreated?.(id);
    this.onFork?.(id);
    this.files.set(id, new Map(this.files.get(source.id) ?? []));
    return { id, url: `https://${id}.sprites.app`, evaluationToken: `tok-${id}` };
  }
  async read(w: Workspace, path: string): Promise<string> {
    return this.files.get(w.id)?.get(path) ?? '';
  }
  async write(w: Workspace, path: string, content: string): Promise<void> {
    this.log.push(`write:${w.id}:${path}`);
    this.files.get(w.id)?.set(path, content);
    this.onWrite?.(w.id, path, content);
  }
  async start(w: Workspace): Promise<string> {
    this.log.push(`start:${w.id}`);
    return w.url ?? `https://${w.id}.sprites.app`;
  }
  async destroy(w: Workspace): Promise<void> {
    this.log.push(`destroy:${w.id}`);
    this.onDestroy?.(w.id);
    if (this.failDestroyFor.has(w.id)) {
      throw new Error(`Could not delete ${w.id}`);
    }
    this.active.delete(w.id);
  }
  async deleteById(id: string): Promise<void> {
    this.log.push(`deleteById:${id}`);
    if (this.failDestroyFor.has(id)) {
      throw new Error(`Could not delete ${id}`);
    }
    this.active.delete(id);
  }
}

test('failed worker deletion prevents creating another evaluator beyond the resource limit', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria); store.queue(run.id);
  const sb = new FakeSandbox();
  sb.failDestroyFor.add(`proof-${run.id.replaceAll('-', '').slice(0, 10)}-b`);
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir, sandbox: sb,
    evaluateFn: async () => makeEval({ racePassed: false }),
    repairFn: async () => ({ files: [{ path: 'booking.mjs', content: 'FIX' }], summary: 'Fix', model: 'stub' }),
  });
  assert.equal(store.require(run.id).reason, 'infrastructure');
  assert.ok(!sb.log.some(l => l.startsWith('fork:') && l.includes('-eval-')));
});

test('cancellation waits for both repair attempts before returning and releasing admission', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria); store.queue(run.id);
  const controller = new AbortController();
  let finished = false;
  let calls = 0;
  await executeRun(run.id, store, controller, {
    dataDir: dir, sandbox: new FakeSandbox(),
    evaluateFn: async () => makeEval({ racePassed: false }),
    repairFn: async () => {
      if (++calls === 1) { await new Promise(r => setTimeout(r, 10)); store.cancel(run.id); controller.abort(); }
      else { await new Promise(r => setTimeout(r, 50)); finished = true; }
      return { files: [{ path: 'booking.mjs', content: 'FIX' }], summary: 'Fix', model: 'stub' };
    },
  });
  assert.equal(finished, true);
});

test('cancelling while the preview starts does not retain its worker', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria); store.queue(run.id);
  const sb = new FakeSandbox();
  const start = sb.start.bind(sb);
  sb.start = async workspace => {
    if (workspace.id.endsWith('-preview')) store.cancel(run.id);
    return start(workspace);
  };
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir, sandbox: sb,
    evaluateFn: async url => makeEval({ racePassed: url.includes('-eval-') }),
    repairFn: async () => ({ files: [{ path: 'booking.mjs', content: 'FIX' }], summary: 'Fix', model: 'stub' }),
  });
  assert.equal(store.require(run.id).status, 'cancelled');
  assert.equal(sb.active.size, 0);
});

test('a run deadline stops repair work, records timeout and releases its keep-awake hold', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria); store.queue(run.id);
  const sb = new FakeSandbox();
  let held = false;
  let released = false;
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir, sandbox: sb, wallTimeMs: 100,
    keepAwake: async () => { held = true; return async () => { released = true; }; },
    evaluateFn: async () => makeEval({ racePassed: false }),
    repairFn: async ({signal}) => new Promise((_resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
    }),
  });
  assert.equal(held, true);
  assert.equal(released, true);
  assert.equal(store.require(run.id).reason, 'timeout');
  assert.equal(sb.active.size, 0);
});

test('EVAL-01 and EVAL-02 unreachable or timed-out baseline never calls repair', async () => {
  for (const mode of ['infra', 'timeout'] as const) {
    const { dir, store } = makeStore();
    const run = store.create(input);
    store.approve(run.id, run.criteria);
    store.queue(run.id);
    let repairCalls = 0;
    const sb = new FakeSandbox();
    await executeRun(run.id, store, new AbortController(), {
      dataDir: dir,
      sandbox: sb,
      evaluateFn: async () => makeEval({
        passed: false,
        racePassed: false,
        infrastructureError: mode === 'timeout' ? 'Timed out' : 'Unreachable',
        timeout: mode === 'timeout' ? true : undefined,
      }),
      repairFn: async () => { repairCalls++; throw new Error('must not be called'); },
    });
    const after = store.require(run.id);
    assert.equal(after.status, 'failed');
    assert.equal(after.reason, mode === 'timeout' ? 'timeout' : 'infrastructure');
    assert.equal(repairCalls, 0);
    assert.equal(sb.active.size, 0);
  }
});

test('EVAL-06 non-reproduced baseline sets not_reproduced reason and never calls repair', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  let repairCalls = 0;
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: new FakeSandbox(),
    evaluateFn: async () => makeEval({ passed: true, racePassed: true }),
    repairFn: async () => { repairCalls++; throw new Error('must not be called'); },
  });
  const after = store.require(run.id);
  assert.equal(after.status, 'failed');
  assert.equal(after.reason, 'not_reproduced');
  assert.equal(repairCalls, 0);
});

test('EVAL-05 changing criteria after approval stops execution', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  store.mutate(run.id, r => { r.criteria = [...r.criteria, 'Tampered rule']; });
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: new FakeSandbox(),
    evaluateFn: async () => { throw new Error('should not evaluate'); },
  });
  const after = store.require(run.id);
  assert.equal(after.status, 'failed');
  assert.match(after.error!, /criteria changed/i);
});

test('RUN-06 failed setup on created Sprite cleans up and records cleanup state', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  const sb = new FakeSandbox();
  sb.failCreateCommand = true;
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: sb,
  });
  const after = store.require(run.id);
  assert.equal(after.status, 'failed');
  assert.equal(after.resources.length, 1);
  assert.equal(sb.active.size, 0);
  assert.equal(after.cleanupPending.length, 0);
});

test('RUN-06 failed setup plus failed delete retains Sprite ID in cleanupPending', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  const prefix = `proof-${run.id.replaceAll('-', '').slice(0, 10)}`;
  const sb = new FakeSandbox();
  sb.failCreateCommand = true;
  sb.failDestroyFor.add(`${prefix}-a`);
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: sb,
  });
  const after = store.require(run.id);
  assert.equal(after.status, 'failed');
  assert.ok(after.cleanupPending.includes(`${prefix}-a`));
  assert.ok(store.events(run.id).some(e => e.level === 'warning' && e.message.includes(`${prefix}-a`)));
});

test('RUN-07 recoverAndCleanup marks interrupted runs failed and deletes leftover Sprites', async () => {
  const { store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  store.trackResource(run.id, `proof-${run.id.replaceAll('-', '').slice(0, 10)}-a`);
  const sb = new FakeSandbox();
  sb.active.add(store.require(run.id).cleanupPending[0]);
  const res = await recoverAndCleanup(store, () => sb);
  assert.equal(res.recovered.length, 1);
  assert.equal(res.deleted.length, 1);
  assert.equal(res.failed.length, 0);
  assert.equal(store.require(run.id).status, 'failed');
  assert.equal(store.require(run.id).cleanupPending.length, 0);
});

test('RUN-08 starting a new run deletes an old preview from the prior run first', async () => {
  const { dir, store } = makeStore();
  const prev = store.create(input);
  store.approve(prev.id, prev.criteria);
  store.queue(prev.id);
  const prevPrefix = `proof-${prev.id.replaceAll('-', '').slice(0, 10)}`;
  store.trackResource(prev.id, `${prevPrefix}-preview`);
  store.cancel(prev.id);

  const next = store.create(input);
  store.approve(next.id, next.criteria);
  store.queue(next.id);
  const sb = new FakeSandbox();
  await executeRun(next.id, store, new AbortController(), {
    dataDir: dir,
    sandboxForPrefix: () => sb,
    evaluateFn: async () => makeEval({ passed: true, racePassed: true }),
    repairFn: async () => { throw new Error('repair must not be called when baseline does not reproduce'); },
  });
  const deleteIdx = sb.log.findIndex(x => x === `deleteById:${prevPrefix}-preview`);
  const createIdx = sb.log.findIndex(x => x.endsWith('-a') && x.startsWith('create:'));
  assert.ok(deleteIdx >= 0 && deleteIdx < createIdx, `Expected old preview cleanup before new candidate creation, log=${sb.log.join(',')}`);
  assert.equal(store.require(prev.id).cleanupPending.length, 0);
  assert.ok(sb.maxActive <= 3, `Expected <=3 active workspaces, saw ${sb.maxActive}`);
});

test('RUN-09 cancelling during baseline, repair and evaluation stops work and cleans up', async () => {
  for (const phase of ['baseline', 'repair', 'eval'] as const) {
    const { dir, store } = makeStore();
    const run = store.create(input);
    store.approve(run.id, run.criteria);
    store.queue(run.id);
    const controller = new AbortController();
    const sb = new FakeSandbox();
    let evalCount = 0;
    await executeRun(run.id, store, controller, {
      dataDir: dir,
      sandbox: sb,
      evaluateFn: async () => {
        evalCount++;
        if (phase === 'baseline' && evalCount === 1) {
          store.cancel(run.id);
          controller.abort();
        }
        if (phase === 'eval' && evalCount === 2) {
          store.cancel(run.id);
          controller.abort();
        }
        return makeEval({ passed: false, racePassed: false });
      },
      repairFn: async () => {
        if (phase === 'repair') {
          store.cancel(run.id);
          controller.abort();
        }
        return { files: [{ path: 'booking.mjs', content: 'FIX' }], summary: 'fix', model: 'stub' };
      },
    });
    assert.equal(store.require(run.id).status, 'cancelled');
    assert.equal(sb.active.size, 0, `Phase ${phase} leaked workspaces`);
  }
});

test('RUN-10 failed destroy stays in cleanupPending and records a warning naming the resource', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  const prefix = `proof-${run.id.replaceAll('-', '').slice(0, 10)}`;
  const sb = new FakeSandbox();
  sb.failDestroyFor.add(`${prefix}-b`);
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: sb,
    evaluateFn: async () => makeEval({ passed: false, racePassed: false }),
    repairFn: async () => ({ files: [{ path: 'booking.mjs', content: 'FIX' }], summary: 'stub fix', model: 'stub' }),
  });
  const after = store.require(run.id);
  assert.ok(after.cleanupPending.includes(`${prefix}-b`));
  assert.ok(store.events(run.id).some(e => e.level === 'warning' && e.message.includes(`${prefix}-b`)));
});

test('RUN-12, RUN-15 and EVAL-13 save patches before deleting B, destroy B before eval, and isolate candidate B', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  const sb = new FakeSandbox();
  let call = 0;
  let evalBSawPatchA = false;
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: sb,
    repairFn: async ({ strategy }) => {
      call++;
      const isA = strategy.includes('smallest');
      return {
        files: [{ path: 'booking.mjs', content: isA ? 'PATCH_A_ONLY' : 'PATCH_B_ONLY' }],
        summary: isA ? 'A summary' : 'B summary',
        model: 'stub',
      };
    },
    evaluateFn: async (url) => {
      if (url.includes('-a.')) return makeEval({ passed: false, racePassed: false });
      if (url.includes('-eval-a')) return makeEval({ passed: false, racePassed: false });
      // Verify evaluator B holds ONLY B's patch, never A's.
      const evalBId = [...sb.files.keys()].find(k => k.endsWith('-eval-b'));
      if (evalBId && sb.files.get(evalBId)?.get('booking.mjs') === 'PATCH_A_ONLY') {
        evalBSawPatchA = true;
      }
      return makeEval({ passed: true, racePassed: true });
    },
  });
  assert.equal(evalBSawPatchA, false);
  const after = store.require(run.id);
  assert.equal(after.status, 'ready');
  assert.equal(after.candidates[0].status, 'failed');
  assert.equal(after.candidates[1].status, 'passed');
  assert.equal(after.selectedCandidate, 'b');
  // Order check: write B patch before destroy B, destroy B before fork eval-a.
  const writeB = sb.log.findIndex(x => x.includes('-b:booking.mjs'));
  const destroyB = sb.log.findIndex(x => x.startsWith('destroy:') && x.endsWith('-b'));
  const forkEvalA = sb.log.findIndex(x => x.startsWith('fork:') && x.endsWith('-eval-a'));
  assert.ok(writeB >= 0 && writeB < destroyB && destroyB < forkEvalA, `Bad ordering: ${sb.log.join(',')}`);
});

test('RUN-13 neither candidate passing records neither_passed and leaves no selectedCandidate', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: new FakeSandbox(),
    repairFn: async () => ({ files: [{ path: 'booking.mjs', content: 'BAD' }], summary: 'bad', model: 'stub' }),
    evaluateFn: async () => makeEval({ passed: false, racePassed: false }),
  });
  const after = store.require(run.id);
  assert.equal(after.status, 'ready');
  assert.equal(after.reason, 'neither_passed');
  assert.equal(after.selectedCandidate, undefined);
});

test('RUN-14 identical patches from both candidates are flagged', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: new FakeSandbox(),
    repairFn: async () => ({ files: [{ path: 'booking.mjs', content: 'SAME_PATCH' }], summary: 'same', model: 'stub' }),
    evaluateFn: async (url) => makeEval(url.includes('-a.') ? { passed: false, racePassed: false } : { passed: true, racePassed: true }),
  });
  assert.equal(store.require(run.id).identicalPatches, true);
});

test('EVAL-11 a syntax-error patch fails candidate A while candidate B continues and passes', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  const sb = new FakeSandbox();
  sb.start = async (w: Workspace) => {
    const content = sb.files.get(w.id)?.get('booking.mjs');
    if (content === 'SYNTAX_ERROR') throw new Error('SyntaxError: Unexpected token');
    return w.url ?? `https://${w.id}.sprites.app`;
  };
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: sb,
    repairFn: async ({ strategy }) => {
      const isA = strategy.includes('smallest');
      return { files: [{ path: 'booking.mjs', content: isA ? 'SYNTAX_ERROR' : 'GOOD_FIX' }], summary: isA ? 'broken' : 'fixed', model: 'stub' };
    },
    evaluateFn: async (url) => makeEval(url.includes('-a.') ? { passed: false, racePassed: false } : { passed: true, racePassed: true }),
  });
  const after = store.require(run.id);
  assert.equal(after.candidates[0].status, 'error');
  assert.match(after.candidates[0].error!, /SyntaxError/);
  assert.equal(after.candidates[1].status, 'passed');
  assert.equal(after.selectedCandidate, 'b');
});

test('SEC-06 local backend is blocked in production environments', () => {
  assert.equal(isLocalBackendBlocked('local', { NODE_ENV: 'production' }), true);
  assert.equal(isLocalBackendBlocked('local', { NODE_ENV: 'development', FLY_APP_NAME: 'proof-prod' }), true);
  assert.equal(isLocalBackendBlocked('sprites', { NODE_ENV: 'production' }), false);
  assert.equal(isLocalBackendBlocked('local', { NODE_ENV: 'test' }), false);
});

test('RUN-12 optional preview boot failure leaves a verified passing run ready with warning', async () => {
  const { dir, store } = makeStore();
  const run = store.create(input);
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  const sb = new FakeSandbox();
  const origStart = sb.start.bind(sb);
  sb.start = async (w: Workspace) => {
    if (w.id.endsWith('-preview')) throw new Error('Preview port failed to bind');
    return origStart(w);
  };
  await executeRun(run.id, store, new AbortController(), {
    dataDir: dir,
    sandbox: sb,
    repairFn: async () => ({ files: [{ path: 'booking.mjs', content: 'GOOD' }], summary: 'fix', model: 'stub' }),
    evaluateFn: async (url) => makeEval(url.includes('-a.') ? { passed: false, racePassed: false } : { passed: true, racePassed: true }),
  });
  const after = store.require(run.id);
  assert.equal(after.status, 'ready');
  assert.ok(after.selectedCandidate);
  assert.ok(store.events(run.id).some(e => e.level === 'warning' && /optional preview/i.test(e.message)));
});
