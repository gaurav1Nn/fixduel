import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate, GOLDEN_CHECKS } from '../src/core/evaluator';
import { LocalSandbox } from '../src/platform/local';

test('EVAL-01 an unreachable app is an infrastructure error, not a reproduced bug', async () => {
  const result = await evaluate('http://127.0.0.1:1', 'token', undefined, undefined, { requestTimeoutMs: 500 });
  assert.equal(result.passed, false);
  assert.ok(result.infrastructureError);
  assert.equal(result.timeout, undefined);
});

test('EVAL-02 a booking request timeout is reported as a timeout, not a broken business rule', async () => {
  const result = await evaluate('http://stub.local', 'tok', undefined, undefined, {
    requestTimeoutMs: 60,
    fetchImpl: (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/reset') {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }
      return new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation timed out.');
          err.name = 'TimeoutError';
          rej(err);
        });
      });
    },
  });
  assert.equal(result.passed, false);
  assert.equal(result.timeout, true);
  assert.ok(result.infrastructureError);
  assert.match(result.infrastructureError!, /timed out/i);
});

test('META-05 non-overlapping race requests are marked inconclusive instead of failed or passed', async () => {
  let active = 0;
  let tick = 0;
  const origNow = Date.now;
  Date.now = () => ++tick * 100;
  try {
    const raceOnly = GOLDEN_CHECKS.filter(c => c.id === 'race');
    const result = await evaluate('http://stub.local', 'tok', undefined, undefined, {
      checks: raceOnly,
      // Execute the two requests one after the other so their intervals cannot overlap.
      dispatchRace: async (first, second) => [await first(), await second()],
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/reset') {
          active = 0;
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (url.pathname === '/api/book') {
          const status = active === 0 ? 201 : 409;
          if (status === 201) active = 1;
          return new Response(JSON.stringify({ status, booking: { id: 'b1' } }), { status });
        }
        if (url.pathname === '/api/state') {
          return new Response(JSON.stringify({ capacity: 1, active, available: 1 - active, bookings: active ? [{ id: 'b1', active: 1 }] : [] }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      },
    });
    assert.equal(result.passed, false);
    assert.equal(result.inconclusive, true);
    assert.equal(result.checks[0].inconclusive, true);
    assert.match(result.checks[0].detail, /inconclusive/i);
  } finally {
    Date.now = origNow;
  }
});

test('EVAL-12 a Chromium launch failure prevents passing and records the reason', async () => {
  const origFetch = globalThis.fetch;
  let bookings: Array<{ id: string; user: string; request_key: string; active: number }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/reset') {
      bookings = [];
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.pathname === '/api/state') {
      const active = bookings.filter(b => b.active === 1).length;
      return new Response(JSON.stringify({ capacity: 1, active, available: 1 - active, bookings }), { status: 200 });
    }
    if (url.pathname === '/api/book') {
      const body = JSON.parse(String(init?.body || '{}'));
      const existing = bookings.find(b => b.request_key === body.key);
      if (existing) {
        if (existing.user !== body.user) return new Response(JSON.stringify({ error: 'key owned by another user' }), { status: 409 });
        return new Response(JSON.stringify({ status: 200, booking: existing }), { status: 200 });
      }
      if (bookings.some(b => b.active === 1)) return new Response(JSON.stringify({ error: 'full' }), { status: 409 });
      const b = { id: `id-${bookings.length + 1}`, user: body.user, request_key: body.key, active: 1 };
      bookings.push(b);
      return new Response(JSON.stringify({ status: 201, booking: b }), { status: 201 });
    }
    if (url.pathname === '/api/cancel') {
      const body = JSON.parse(String(init?.body || '{}'));
      const b = bookings.find(x => x.id === body.id);
      if (!b) return new Response(JSON.stringify({ error: 'missing' }), { status: 404 });
      if (b.user !== body.user) return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 });
      b.active = 0;
      return new Response(JSON.stringify({ status: 200, cancelled: b.id }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  const dir = await mkdtemp(join(tmpdir(), 'proof-eval12-'));
  try {
    const result = await evaluate('http://stub.local', 'tok', dir, undefined, {
      launchBrowser: async () => { throw new Error('Simulated Chromium crash'); },
    });
    assert.equal(result.passed, false);
    assert.match(result.infrastructureError!, /Chromium crash/);
    const uiCheck = result.checks.find(c => c.id === 'ui-persistence');
    assert.equal(uiCheck?.passed, false);
    assert.equal(uiCheck?.infrastructureError, true);
  } finally {
    globalThis.fetch = origFetch;
    await rm(dir, { recursive: true, force: true });
  }
});

test('GOLD-04 and GOLD-09 idempotency returns same booking ID and cancelled replay preserves capacity', async () => {
  const origFetch = globalThis.fetch;
  let bookings: Array<{ id: string; user: string; request_key: string; active: number }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/reset') {
      bookings = [];
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.pathname === '/api/state') {
      const active = bookings.filter(b => b.active === 1).length;
      return new Response(JSON.stringify({ capacity: 1, active, available: 1 - active, bookings }), { status: 200 });
    }
    if (url.pathname === '/api/book') {
      const body = JSON.parse(String(init?.body || '{}'));
      const existing = bookings.find(b => b.request_key === body.key);
      if (existing) {
        if (existing.user !== body.user) return new Response(JSON.stringify({ error: 'conflict' }), { status: 409 });
        return new Response(JSON.stringify({ status: 200, booking: existing }), { status: 200 });
      }
      if (bookings.some(b => b.active === 1)) return new Response(JSON.stringify({ error: 'full' }), { status: 409 });
      const b = { id: `id-${bookings.length + 1}`, user: body.user, request_key: body.key, active: 1 };
      bookings.push(b);
      return new Response(JSON.stringify({ status: 201, booking: b }), { status: 201 });
    }
    if (url.pathname === '/api/cancel') {
      const body = JSON.parse(String(init?.body || '{}'));
      const b = bookings.find(x => x.id === body.id);
      if (!b) return new Response(JSON.stringify({ error: 'missing' }), { status: 404 });
      if (b.user !== body.user) return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 });
      b.active = 0;
      return new Response(JSON.stringify({ status: 200, cancelled: b.id }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  try {
    const subset = GOLDEN_CHECKS.filter(c => c.id === 'idempotency' || c.id === 'cancel-replay');
    const result = await evaluate('http://stub.local', 'tok', undefined, undefined, { checks: subset });
    assert.equal(result.passed, true);
    assert.equal(result.checks.find(c => c.id === 'idempotency')?.passed, true);
    assert.equal(result.checks.find(c => c.id === 'cancel-replay')?.passed, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('GOLD-08 state invariant is checked after every check and detects capacity drift', async () => {
  let stateCalls = 0;
  const result = await evaluate('http://stub.local', 'tok', undefined, undefined, {
    checks: GOLDEN_CHECKS.slice(0, 1),
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/reset') return new Response(JSON.stringify({ ok: true }), { status: 200 });
      if (url.pathname === '/api/book') return new Response(JSON.stringify({ status: 201, booking: { id: '1' } }), { status: 201 });
      stateCalls++;
      // First /api/state satisfies the check itself; second call (post-check invariant) reports drift.
      if (stateCalls === 1) {
        return new Response(JSON.stringify({ capacity: 1, active: 1, available: 0, bookings: [{ id: '1', active: 1 }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ capacity: 1, active: 1, available: 1, bookings: [{ id: '1', active: 1 }] }), { status: 200 });
    },
  });
  assert.equal(stateCalls, 2);
  assert.equal(result.passed, false);
  assert.match(result.checks[0].detail, /invariant/i);
});

test('GOLD-10 booking via the page button persists across a full browser refresh', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'proof-gold10-'));
  const sb = new LocalSandbox(join(dir, 'ws'));
  const w = await sb.create('gold10');
  try {
    const url = await sb.start(w);
    const result = await evaluate(url, w.evaluationToken, join(dir, 'art'), undefined, {
      checks: GOLDEN_CHECKS.filter(c => c.id === 'reservation'),
    });
    const uiCheck = result.checks.find(c => c.id === 'ui-persistence');
    assert.equal(uiCheck?.passed, true, uiCheck?.detail);
    assert.equal(result.screenshot, 'screenshot.png');
    assert.equal(result.trace, 'trace.zip');
  } finally {
    await sb.destroy(w);
    await rm(dir, { recursive: true, force: true });
  }
});

test('EVAL-01 programming TypeError is not misclassified as an unreachable infrastructure error', async () => {
  const result = await evaluate('http://stub.local', 'tok', undefined, undefined, {
    checks: GOLDEN_CHECKS.slice(0, 1),
    fetchImpl: async () => {
      throw new TypeError("Cannot read properties of undefined (reading 'foo')");
    },
  });
  assert.equal(result.passed, false);
  assert.equal(result.infrastructureError, undefined);
  assert.match(result.checks[0].detail, /Cannot read properties/);
});
