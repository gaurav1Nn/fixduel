import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { digest } from './policy';
import type { Check, Evaluation } from './types';

export const SUITE_VERSION = 'booking-business-v3';
export const RACE_TRIALS = 5;

interface ResponseData { status: number; body: any; start: number; end: number }
interface RequestContext {
  request: (path: string, body?: unknown) => Promise<ResponseData>;
  reset: () => Promise<ResponseData>;
  expect: (condition: boolean, message: string) => void;
  assertConsistentState: () => Promise<void>;
  dispatchRace: <T>(first: () => Promise<T>, second: () => Promise<T>) => Promise<[T, T]>;
}

export class InfrastructureError extends Error {
  constructor(message: string, public isTimeout = false) {
    super(message);
    this.name = 'InfrastructureError';
  }
}

export class InconclusiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InconclusiveError';
  }
}

class BusinessRuleError extends Error {}

export interface GoldenCheck {
  id: string;
  name: string;
  run: (ctx: RequestContext) => Promise<string>;
}

export const GOLDEN_CHECKS: GoldenCheck[] = [
  {
    id: 'reservation',
    name: 'Reserve the final seat',
    async run({ request, reset, expect }) {
      await reset();
      const a = await request('/api/book', { user: 'alice', key: randomUUID() });
      const s = (await request('/api/state')).body;
      expect(a.status === 201 && s.active === 1 && s.available === 0, `Expected one successful reservation, received status ${a.status} and ${s.active} active bookings.`);
      return 'One reservation created. Capacity is zero.';
    },
  },
  {
    id: 'race',
    name: 'Prevent concurrent overselling',
    async run({ request, reset, expect, dispatchRace }) {
      let overlaps = 0;
      const failures: string[] = [];
      for (let trial = 0; trial < RACE_TRIALS; trial++) {
        await reset();
        const [a, b] = await dispatchRace(
          () => request('/api/book', { user: 'alice', key: randomUUID() }),
          () => request('/api/book', { user: 'bob', key: randomUUID() }),
        );
        if (Math.max(a.start, b.start) <= Math.min(a.end, b.end)) overlaps++;
        const s = (await request('/api/state')).body;
        const successes = [a, b].filter(x => x.status === 201).length;
        if (!(successes === 1 && [a, b].some(x => x.status === 409) && s.active === 1 && s.available === 0)) {
          failures.push(`Trial ${trial + 1}/${RACE_TRIALS}: responses ${a.status}/${b.status}; ${s.active} active bookings, ${s.available} seats remaining.`);
        }
      }
      if (overlaps < RACE_TRIALS) {
        throw new InconclusiveError(`Only ${overlaps}/${RACE_TRIALS} request intervals overlapped. Race evidence is inconclusive.`);
      }
      expect(failures.length === 0, `${failures.length}/${RACE_TRIALS} overlapping trials failed. ${failures.join(' ')}`);
      return `${RACE_TRIALS}/${RACE_TRIALS} overlapping request trials preserved one active booking. This does not prove all interleavings.`;
    },
  },
  {
    id: 'idempotency',
    name: 'Replay a request without duplicate bookings',
    async run({ request, reset, expect }) {
      await reset();
      const key = randomUUID();
      const responses = await Promise.all([
        request('/api/book', { user: 'alice', key }),
        request('/api/book', { user: 'alice', key }),
      ]);
      const s = (await request('/api/state')).body;
      expect(responses.every(r => r.status === 200 || r.status === 201) && s.active === 1, `Expected one booking after concurrent replay; observed ${s.active}.`);
      const firstId = responses[0].body?.booking?.id;
      expect(typeof firstId === 'string' && firstId.length > 0 && responses.every(r => r.body?.booking?.id === firstId), 'Concurrent idempotent requests must return the same booking ID.');
      const sequential = await request('/api/book', { user: 'alice', key });
      const sAfter = (await request('/api/state')).body;
      expect(
        (sequential.status === 200 || sequential.status === 201) &&
        sequential.body?.booking?.id === firstId &&
        sAfter.active === 1 &&
        sAfter.available === 0,
        `Sequential idempotent replay must return the original booking ID ${firstId}; received status ${sequential.status} and ID ${sequential.body?.booking?.id}.`
      );
      return 'Concurrent and sequential replays return the same single booking.';
    },
  },
  {
    id: 'identity',
    name: 'Reject a reused key from a different user',
    async run({ request, reset, expect }) {
      await reset();
      const key = randomUUID();
      await request('/api/book', { user: 'alice', key });
      const b = await request('/api/book', { user: 'bob', key });
      expect(b.status === 409, `A different user reused the request key. Expected 409, received ${b.status}.`);
      return 'Request key is bound to its original owner.';
    },
  },
  {
    id: 'ownership',
    name: 'Keep cancellations scoped to their owner',
    async run({ request, reset, expect }) {
      await reset();
      const a = await request('/api/book', { user: 'alice', key: randomUUID() });
      const b = await request('/api/cancel', { user: 'bob', id: a.body.booking.id });
      const s = (await request('/api/state')).body;
      expect(b.status === 403 && s.active === 1, `Expected cancellation rejection; received ${b.status}, active=${s.active}.`);
      return 'Bob cannot cancel Alice’s booking.';
    },
  },
  {
    id: 'cancellation',
    name: 'Restore a cancelled seat exactly once',
    async run({ request, reset, expect }) {
      await reset();
      const a = await request('/api/book', { user: 'alice', key: randomUUID() });
      await Promise.all([
        request('/api/cancel', { user: 'alice', id: a.body.booking.id }),
        request('/api/cancel', { user: 'alice', id: a.body.booking.id }),
      ]);
      const empty = (await request('/api/state')).body;
      expect(empty.available === 1 && empty.active === 0, 'Repeated cancellation corrupted capacity.');
      const b = await request('/api/book', { user: 'bob', key: randomUUID() });
      const s = (await request('/api/state')).body;
      expect(b.status === 201 && s.active === 1 && s.available === 0, 'The released seat was not available to another user.');
      return 'Cancellation is idempotent and the released seat can be booked.';
    },
  },
  {
    id: 'cancel-replay',
    name: 'Preserve capacity when replaying a cancelled key',
    async run({ request, reset, expect }) {
      await reset();
      const key = randomUUID();
      const a = await request('/api/book', { user: 'alice', key });
      expect(a.status === 201 && Boolean(a.body?.booking?.id), `Expected initial booking to succeed, received ${a.status}.`);
      const cancelled = await request('/api/cancel', { user: 'alice', id: a.body.booking.id });
      expect(cancelled.status === 200, `Expected cancellation to succeed, received ${cancelled.status}.`);
      const replay = await request('/api/book', { user: 'alice', key });
      const s = (await request('/api/state')).body;
      expect(
        s.active === 0 && s.available === 1 && (replay.status === 200 ? replay.body?.booking?.id === a.body.booking.id : replay.status >= 400 && replay.status < 500),
        `Replaying a cancelled request key corrupted state or created a new active booking. Status ${replay.status}, active=${s.active}, available=${s.available}.`
      );
      return 'Replaying a cancelled key never resurrects or duplicates an active booking.';
    },
  },
  {
    id: 'consistency',
    name: 'Preserve state across fresh requests',
    async run({ request, expect }) {
      const a = (await request('/api/state')).body;
      const b = (await request('/api/state')).body;
      expect(JSON.stringify(a) === JSON.stringify(b) && a.active >= 0 && a.active <= a.capacity && a.available === a.capacity - a.active, 'Booking state is inconsistent.');
      return 'Fresh reads agree with the persisted reservation count.';
    },
  },
];

export const INVARIANT_SPEC = 'capacity-active-available-match-rows-v1';
export const UI_PERSISTENCE_SPEC = 'reserve-button-visible-available-zero-after-reload-and-gated-two-user-browser-race-v2';

export function computeSuiteHash(
  checks: GoldenCheck[] = GOLDEN_CHECKS,
  trials = RACE_TRIALS,
  extras: { invariantSpec?: string; uiSpec?: string } = {}
): string {
  return digest(JSON.stringify({
    version: SUITE_VERSION,
    trials,
    invariantSpec: extras.invariantSpec ?? INVARIANT_SPEC,
    uiSpec: extras.uiSpec ?? UI_PERSISTENCE_SPEC,
    checks: checks.map(c => ({ id: c.id, name: c.name, body: c.run.toString() })),
  }));
}

export const SUITE_HASH = computeSuiteHash();

export interface EvaluateOptions {
  requestTimeoutMs?: number;
  checks?: GoldenCheck[];
  launchBrowser?: () => Promise<import('@playwright/test').Browser>;
  dispatchRace?: <T>(first: () => Promise<T>, second: () => Promise<T>) => Promise<[T, T]>;
  fetchImpl?: typeof fetch;
}

function isTimeoutError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { name?: string; code?: string; message?: string };
  return err.name === 'TimeoutError' || err.code === 'UND_ERR_HEADERS_TIMEOUT' || err.code === 'UND_ERR_BODY_TIMEOUT' || /timed? out/i.test(err.message || '');
}

function isTransportError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { name?: string; code?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = err.code || err.cause?.code || '';
  if (['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'EAI_AGAIN', 'EPIPE'].includes(code)) {
    return true;
  }
  return /fetch failed|Failed to fetch|ECONNREFUSED|ENOTFOUND|socket hang up/i.test(err.message || '');
}

export async function evaluate(
  url: string,
  token: string,
  directory?: string,
  signal?: AbortSignal,
  options: EvaluateOptions = {}
): Promise<Evaluation> {
  const start = Date.now();
  const checks: Check[] = [];
  const activeChecks = options.checks ?? GOLDEN_CHECKS;
  const suiteHash = options.checks ? computeSuiteHash(activeChecks) : SUITE_HASH;
  const requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
  const dispatch = options.dispatchRace ?? (<T>(first: () => Promise<T>, second: () => Promise<T>) => Promise.all([first(), second()]));
  let completedTrials = 0;
  const dispatchRace: RequestContext['dispatchRace'] = async (first, second) => {
    const responses = await dispatch(first, second);
    completedTrials++;
    return responses;
  };
  const fetchFn = options.fetchImpl ?? fetch;

  const request = async (path: string, body?: unknown): Promise<ResponseData> => {
    if (signal?.aborted) throw new Error('Run cancelled.');
    const reqStart = Date.now();
    try {
      const r = await fetchFn(url + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', 'x-evaluation-token': token },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.any([AbortSignal.timeout(requestTimeoutMs), ...(signal ? [signal] : [])]),
      });
      const text = await r.text();
      if (r.status >= 500) throw new InfrastructureError(`Application returned HTTP ${r.status} for ${path}. The business scenario could not be evaluated.`);
      let parsed: any;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        throw new InfrastructureError(`Application returned non-JSON response (HTTP ${r.status}) for ${path}.`);
      }
      return { status: r.status, body: parsed, start: reqStart, end: Date.now() };
    } catch (e) {
      if (signal?.aborted) throw new Error('Run cancelled.');
      if (e instanceof InfrastructureError) throw e;
      if (isTimeoutError(e)) {
        throw new InfrastructureError(`Request to ${path} timed out after ${requestTimeoutMs}ms.`, true);
      }
      if (isTransportError(e)) {
        throw new InfrastructureError(`Application unreachable at ${path}: ${e instanceof Error ? e.message : String(e)}`, false);
      }
      throw e;
    }
  };

  const reset = async () => {
    const r = await request('/api/reset', {});
    if (r.status !== 200) {
      throw new InfrastructureError(`Fixture reset failed with HTTP ${r.status}.`);
    }
    return r;
  };

  const expect = (condition: boolean, message: string) => {
    if (!condition) throw new BusinessRuleError(message);
  };

  const assertConsistentState = async () => {
    const s = (await request('/api/state')).body;
    const activeCount = Array.isArray(s.bookings) ? s.bookings.filter((b: any) => b.active === 1).length : s.active;
    expect(
      s.capacity === 1 &&
      Number.isInteger(s.active) && s.active >= 0 && s.active <= s.capacity &&
      Number.isInteger(s.available) &&
      s.active === activeCount &&
      s.available === s.capacity - s.active,
      `State invariant broken after check: capacity=${s.capacity}, active=${s.active}, available=${s.available}, activeRows=${activeCount}.`
    );
  };

  let infrastructureError: string | undefined;
  let timedOut = false;
  let inconclusive = false;

  for (const golden of activeChecks) {
    const t = Date.now();
    try {
      const detail = await golden.run({ request, reset, expect, assertConsistentState, dispatchRace });
      await assertConsistentState();
      checks.push({ id: golden.id, name: golden.name, passed: true, detail, durationMs: Date.now() - t });
    } catch (e) {
      if (signal?.aborted) throw e;
      if (e instanceof InfrastructureError) {
        infrastructureError = e.message;
        timedOut = timedOut || e.isTimeout;
        checks.push({
          id: golden.id,
          name: golden.name,
          passed: false,
          detail: e.message,
          durationMs: Date.now() - t,
          timeout: e.isTimeout || undefined,
          infrastructureError: true,
        });
        break;
      }
      if (e instanceof InconclusiveError) {
        inconclusive = true;
        checks.push({
          id: golden.id,
          name: golden.name,
          passed: false,
          detail: e.message,
          durationMs: Date.now() - t,
          inconclusive: true,
        });
        continue;
      }
      checks.push({
        id: golden.id,
        name: golden.name,
        passed: false,
        detail: e instanceof Error ? e.message : String(e),
        durationMs: Date.now() - t,
      });
    }
  }

  const result: Evaluation = {
    checks,
    passed: !infrastructureError && !inconclusive && checks.length === activeChecks.length && checks.every(c => c.passed),
    startedAt: new Date(start).toISOString(),
    durationMs: Date.now() - start,
    suiteHash,
    trials: completedTrials,
    ...(infrastructureError ? { infrastructureError } : {}),
    ...(timedOut ? { timeout: true } : {}),
    ...(inconclusive ? { inconclusive: true } : {}),
  };

  if (directory && !infrastructureError) {
    await mkdir(directory, { recursive: true });
    let browser: import('@playwright/test').Browser | undefined;
    let ctx;
    let page;
    let browserCheck = 'ui-persistence';
    const closeOnAbort = () => { void browser?.close().catch(() => {}); };
    const browserStart = Date.now();
    try {
      await reset();
      const launcher = options.launchBrowser ?? (() => chromium.launch({ headless: true, chromiumSandbox: process.platform === 'linux' }));
      browser = await launcher();
      signal?.throwIfAborted();
      signal?.addEventListener('abort', closeOnAbort, { once: true });
      ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
      await ctx.tracing.start({ screenshots: true, snapshots: true, sources: false });
      page = await ctx.newPage();
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.locator('#reserve').click();
      await page.locator('#bookings li').first().waitFor({ state: 'visible', timeout: 5000 });
      const beforeReload = (await page.locator('#available').textContent())?.trim();
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('#bookings li').first().waitFor({ state: 'visible', timeout: 5000 });
      const afterReload = (await page.locator('#available').textContent())?.trim();
      expect(beforeReload === '0' && afterReload === '0', `UI persistence failed after reload (before=${beforeReload}, after=${afterReload}).`);
      checks.push({
        id: 'ui-persistence',
        name: 'Persist a booking made in the browser across refresh',
        passed: true,
        detail: 'Clicking Reserve updates the seat count to 0 and survives a full page refresh.',
        durationMs: Date.now() - browserStart,
      });

      browserCheck = 'ui-race';
      await reset();
      const other = await ctx.newPage();
      await Promise.all([page.reload({ waitUntil: 'networkidle' }), other.goto(url, { waitUntil: 'networkidle' })]);
      await other.locator('#user').selectOption('bob');
      // Hold both browser requests until both users have clicked Reserve.
      let arrivals = 0;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const intercept = async (route: import('@playwright/test').Route) => {
        if (++arrivals === 2) release();
        await gate;
        await route.continue();
      };
      await Promise.all([page.route('**/api/book', intercept), other.route('**/api/book', intercept)]);
      const responses = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === '/api/book', { timeout: 10_000 }),
        other.waitForResponse(response => new URL(response.url()).pathname === '/api/book', { timeout: 10_000 }),
        page.locator('#reserve').click(), other.locator('#reserve').click(),
      ]);
      const statuses = [responses[0].status(), responses[1].status()];
      if (statuses.some(status => status >= 500)) throw new InfrastructureError('Application failed during the browser race.');
      const state = (await request('/api/state')).body;
      result.browserRace = { statuses, active: state.active, available: state.available };
      await page.reload({ waitUntil: 'networkidle' });
      const visible = (await page.locator('#available').textContent())?.trim();
      expect(statuses.filter(status => status === 201).length === 1 && statuses.includes(409) && state.active === 1 && state.available === 0 && visible === '0',
        `Two browser users received ${statuses.join('/')}; ${state.active} bookings, ${state.available} seats remaining, browser displays ${visible}.`);
      checks.push({ id: 'ui-race', name: 'Prevent overselling through two browser users', passed: true, detail: 'Two browser users reserved concurrently. One booking succeeded and one was rejected. The page shows zero seats.', durationMs: Date.now() - browserStart });
    } catch (e) {
      if (signal?.aborted) throw e;
      const detail = e instanceof BusinessRuleError ? e.message : `Browser evidence unavailable: ${e instanceof Error ? e.message : 'browser failure'}`;
      if (!(e instanceof BusinessRuleError)) result.infrastructureError = detail;
      result.passed = false;
      checks.push({
        id: browserCheck,
        name: browserCheck === 'ui-race' ? 'Prevent overselling through two browser users' : 'Persist a booking made in the browser across refresh',
        passed: false,
        detail,
        durationMs: Date.now() - browserStart,
        infrastructureError: e instanceof BusinessRuleError ? undefined : true,
      });
    } finally {
      // Always attempt to save screenshot and trace even if the UI assertion failed.
      if (page) {
        try {
          await page.screenshot({ path: join(directory, 'screenshot.png'), fullPage: true });
          result.screenshot = 'screenshot.png';
        } catch {}
      }
      if (ctx) {
        try {
          await ctx.tracing.stop({ path: join(directory, 'trace.zip') });
          result.trace = 'trace.zip';
        } catch {}
        try { await ctx.close(); } catch {}
      }
      signal?.removeEventListener('abort', closeOnAbort);
      await browser?.close();
    }
  }

  result.durationMs = Date.now() - start;
  return result;
}
