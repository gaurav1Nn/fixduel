import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BookingService } from '../fixtures/booking/booking.mjs';
import { evaluate, GOLDEN_CHECKS } from '../src/core/evaluator';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LocalSandbox } from '../src/platform/local';

async function exercise(id: string, alter?: (response: Response, path: string, count: number) => Response) {
  const service = new BookingService(':memory:');
  let books = 0;
  try {
    return await evaluate('https://fixture.test', 'test', undefined, undefined, {
      checks: GOLDEN_CHECKS.filter(c => c.id === id),
      fetchImpl: async (url, init) => {
        const path = new URL(String(url)).pathname;
        const data = JSON.parse(String(init?.body || '{}'));
        if (path === '/api/reset') { service.reset(); return Response.json({ ok: true }); }
        if (path === '/api/state') return Response.json(service.state());
        if (path === '/api/book') books++;
        const result = path === '/api/book' ? await service.reserve(data.user, data.key) : await service.cancel(data.user, data.id);
        const response = Response.json(result, { status: result.status });
        return alter?.(response, path, books) ?? response;
      },
    });
  } finally { service.db.close(); }
}

test('a cancelled-key replay returning a server error never passes', async () => {
  const result = await exercise('cancel-replay', (response, path, count) => path === '/api/book' && count === 2 ? Response.json({ error: 'crashed' }, { status: 500 }) : response);
  assert.equal(result.passed, false);
  assert.ok(result.infrastructureError);
});

test('server errors during a race are infrastructure failures and never evidence of overselling', async () => {
  const result = await exercise('race', (response, path) => path === '/api/book' ? Response.json({ error: 'crashed' }, { status: 500 }) : response);
  assert.equal(result.passed, false);
  assert.ok(result.infrastructureError);
});

test('a race report counts only trials it actually executed', async () => {
  const result = await exercise('race');
  assert.equal(result.passed, false);
  assert.equal(result.trials, 5);
  assert.match(result.checks[0].detail, /5.*trials|trials.*5/i);
});

test('unexecuted race checks report zero trials', async () => {
  const result = await exercise('reservation');
  assert.equal(result.trials, 0);
});

test('concurrent idempotent responses must identify the same persisted booking', async () => {
  let calls = 0;
  const result = await evaluate('https://fixture.test', 'test', undefined, undefined, {
    checks: GOLDEN_CHECKS.filter(c => c.id === 'idempotency'),
    fetchImpl: async url => {
      const path = new URL(String(url)).pathname;
      if (path === '/api/book') return Response.json({ booking: { id: ++calls === 2 ? 'different-id' : 'original-id' } }, { status: 200 });
      if (path === '/api/state') return Response.json({ capacity: 1, active: 1, available: 0, bookings: [{ id: 'original-id', active: 1 }] });
      return Response.json({ ok: true });
    },
  });
  assert.equal(result.passed, false);
});

test('a server reporting capacity zero cannot pass the capacity-one contract', async () => {
  const result = await evaluate('https://fixture.test', 'test', undefined, undefined, {
    checks: [{ id: 'state', name: 'Read state', run: async () => 'Read' }],
    fetchImpl: async () => Response.json({ capacity: 0, active: 0, available: 0, bookings: [] }),
  });
  assert.equal(result.passed, false);
});

test('before and after captures show the actual concurrent booking result', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fixduel-capture-'));
  const sandbox = new LocalSandbox(join(directory, 'workspaces'));
  const baseline = await sandbox.create('capture-baseline');
  const fixed = await sandbox.create('capture-fixed');
  try {
    const source = await sandbox.read(fixed, 'booking.mjs');
    await sandbox.write(fixed, 'booking.mjs', source
      .replace('await new Promise(resolve => setTimeout(resolve, 45));', '')
      .replace('if (existing) return { status: 200, booking: existing };', "if (existing) return existing.user === user ? { status: 200, booking: existing } : { status: 409, error: 'Key belongs to another user' };"));
    const before = await evaluate(await sandbox.start(baseline), baseline.evaluationToken, join(directory, 'before'));
    const after = await evaluate(await sandbox.start(fixed), fixed.evaluationToken, join(directory, 'after'));
    assert.equal(before.passed, false);
    assert.equal(after.passed, true);
    assert.equal(before.browserRace?.active, 2);
    assert.equal(before.browserRace?.available, -1);
    assert.equal(after.browserRace?.active, 1);
    assert.equal(after.browserRace?.available, 0);
    assert.notDeepEqual(await readFile(join(directory, 'before/screenshot.png')), await readFile(join(directory, 'after/screenshot.png')));
  } finally {
    await sandbox.destroy(baseline); await sandbox.destroy(fixed);
    await rm(directory, { recursive: true, force: true });
  }
});
