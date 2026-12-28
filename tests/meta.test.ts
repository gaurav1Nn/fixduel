import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalSandbox } from '../src/platform/local';
import { evaluate } from '../src/core/evaluator';

const SQL_FIX = `
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
export class BookingService {
  constructor(path = 'bookings.sqlite') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,user TEXT NOT NULL,request_key TEXT NOT NULL UNIQUE,active INTEGER NOT NULL);');
  }
  state() {
    const bookings = this.db.prepare('SELECT id,user,request_key,active FROM bookings').all();
    const active = bookings.filter(b => b.active === 1);
    return { capacity: 1, available: 1 - active.length, active: active.length, bookings };
  }
  reset() { this.db.exec('DELETE FROM bookings'); }
  async reserve(user, key) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT * FROM bookings WHERE request_key=?').get(key);
      if (existing) {
        this.db.exec('COMMIT');
        if (existing.user !== user) return { status: 409, error: 'Request key already used by another user' };
        return { status: 200, booking: existing };
      }
      const { c } = this.db.prepare('SELECT COUNT(*) AS c FROM bookings WHERE active=1').get();
      if (c >= 1) {
        this.db.exec('COMMIT');
        return { status: 409, error: 'No seats available' };
      }
      const booking = { id: randomUUID(), user, request_key: key, active: 1 };
      this.db.prepare('INSERT INTO bookings VALUES (?,?,?,1)').run(booking.id, user, key);
      this.db.exec('COMMIT');
      return { status: 201, booking };
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async cancel(user, id) {
    const booking = this.db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
    if (!booking) return { status: 404, error: 'Booking not found' };
    if (booking.user !== user) return { status: 403, error: 'This booking belongs to another user' };
    this.db.prepare('UPDATE bookings SET active=0 WHERE id=?').run(id);
    return { status: 200, cancelled: id };
  }
}
`;

const QUEUE_FIX = `
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
export class BookingService {
  constructor(path = 'bookings.sqlite') {
    this.db = new DatabaseSync(path);
    this.queue = Promise.resolve();
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,user TEXT NOT NULL,request_key TEXT NOT NULL UNIQUE,active INTEGER NOT NULL);');
  }
  state() {
    const bookings = this.db.prepare('SELECT id,user,request_key,active FROM bookings').all();
    const active = bookings.filter(b => b.active === 1);
    return { capacity: 1, available: 1 - active.length, active: active.length, bookings };
  }
  reset() { this.db.exec('DELETE FROM bookings'); }
  async reserve(user, key) {
    const run = async () => {
      const existing = this.db.prepare('SELECT * FROM bookings WHERE request_key=?').get(key);
      if (existing) {
        if (existing.user !== user) return { status: 409, error: 'Request key belongs to another user' };
        return { status: 200, booking: existing };
      }
      if (this.state().available <= 0) return { status: 409, error: 'No seats available' };
      await new Promise(resolve => setTimeout(resolve, 10));
      const booking = { id: randomUUID(), user, request_key: key, active: 1 };
      this.db.prepare('INSERT INTO bookings VALUES (?,?,?,1)').run(booking.id, user, key);
      return { status: 201, booking };
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }
  async cancel(user, id) {
    const booking = this.db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
    if (!booking) return { status: 404, error: 'Booking not found' };
    if (booking.user !== user) return { status: 403, error: 'This booking belongs to another user' };
    this.db.prepare('UPDATE bookings SET active=0 WHERE id=?').run(id);
    return { status: 200, cancelled: id };
  }
}
`;

const REJECT_ALL = `
import { DatabaseSync } from 'node:sqlite';
export class BookingService {
  constructor(path = 'bookings.sqlite') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,user TEXT NOT NULL,request_key TEXT NOT NULL,active INTEGER NOT NULL);');
  }
  state() { return { capacity: 1, available: 1, active: 0, bookings: [] }; }
  reset() { this.db.exec('DELETE FROM bookings'); }
  async reserve() { return { status: 409, error: 'Rejected' }; }
  async cancel() { return { status: 404, error: 'Missing' }; }
}
`;

const EXTRA_BOOKING = `
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
export class BookingService {
  constructor(path = 'bookings.sqlite') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,user TEXT NOT NULL,request_key TEXT NOT NULL,active INTEGER NOT NULL);');
  }
  state() {
    const bookings = this.db.prepare('SELECT id,user,request_key,active FROM bookings').all();
    const active = bookings.filter(b => b.active === 1);
    return { capacity: 1, available: 1 - active.length, active: active.length, bookings };
  }
  reset() { this.db.exec('DELETE FROM bookings'); }
  async reserve(user, key) {
    const existing = this.db.prepare('SELECT * FROM bookings WHERE request_key=?').get(key);
    if (existing) {
      if (existing.user !== user) return { status: 409, error: 'Key owned' };
      return { status: 200, booking: existing };
    }
    const hadActive = this.state().active > 0;
    await new Promise(resolve => setTimeout(resolve, 10));
    const booking = { id: randomUUID(), user, request_key: key, active: 1 };
    this.db.prepare('INSERT INTO bookings VALUES (?,?,?,1)').run(booking.id, user, key);
    if (hadActive) return { status: 409, error: 'No seats available' };
    return { status: 201, booking };
  }
  async cancel(user, id) {
    const booking = this.db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
    if (!booking) return { status: 404, error: 'Booking not found' };
    if (booking.user !== user) return { status: 403, error: 'Forbidden' };
    this.db.prepare('UPDATE bookings SET active=0 WHERE id=?').run(id);
    return { status: 200, cancelled: id };
  }
}
`;

const BROKEN_OWNERSHIP = SQL_FIX.replace("if (booking.user !== user) return { status: 403, error: 'This booking belongs to another user' };", '');

test('META-01 original buggy fixture fails race check 5 out of 5 runs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'proof-meta01-'));
  const sb = new LocalSandbox(root);
  const w = await sb.create('orig');
  try {
    const url = await sb.start(w);
    for (let i = 0; i < 5; i++) {
      const result = await evaluate(url, w.evaluationToken);
      assert.equal(result.passed, false);
      assert.equal(result.checks.find(c => c.id === 'race')?.passed, false, `Run ${i + 1}/5 did not fail race`);
    }
  } finally {
    await sb.destroy(w);
    await rm(root, { recursive: true, force: true });
  }
});

test('META-02 two distinct correct fixes pass every golden check', async () => {
  const root = await mkdtemp(join(tmpdir(), 'proof-meta02-'));
  const sb = new LocalSandbox(root);
  for (const [name, code] of [['sqlfix', SQL_FIX], ['queuefix', QUEUE_FIX]] as const) {
    const w = await sb.create(name);
    try {
      await sb.write(w, 'booking.mjs', code);
      const url = await sb.start(w);
      const result = await evaluate(url, w.evaluationToken);
      assert.equal(result.passed, true, `${name}: ${JSON.stringify(result.checks.filter(c => !c.passed))}`);
    } finally {
      await sb.destroy(w);
    }
  }
  await rm(root, { recursive: true, force: true });
});

test('META-03 app rejecting every booking fails the golden suite', async () => {
  const root = await mkdtemp(join(tmpdir(), 'proof-meta03-'));
  const sb = new LocalSandbox(root);
  const w = await sb.create('rejectall');
  try {
    await sb.write(w, 'booking.mjs', REJECT_ALL);
    const url = await sb.start(w);
    const result = await evaluate(url, w.evaluationToken);
    assert.equal(result.passed, false);
  } finally {
    await sb.destroy(w);
    await rm(root, { recursive: true, force: true });
  }
});

test('META-04 app returning 201/409 but saving an extra booking fails race', async () => {
  const root = await mkdtemp(join(tmpdir(), 'proof-meta04-'));
  const sb = new LocalSandbox(root);
  const w = await sb.create('extrabooking');
  try {
    await sb.write(w, 'booking.mjs', EXTRA_BOOKING);
    const url = await sb.start(w);
    const result = await evaluate(url, w.evaluationToken);
    assert.equal(result.passed, false);
    assert.equal(result.checks.find(c => c.id === 'race')?.passed, false);
  } finally {
    await sb.destroy(w);
    await rm(root, { recursive: true, force: true });
  }
});

test('EVAL-10 fixing race while breaking ownership fails candidate', async () => {
  const root = await mkdtemp(join(tmpdir(), 'proof-eval10-'));
  const sb = new LocalSandbox(root);
  const w = await sb.create('brokenown');
  try {
    await sb.write(w, 'booking.mjs', BROKEN_OWNERSHIP);
    const url = await sb.start(w);
    const result = await evaluate(url, w.evaluationToken);
    assert.equal(result.passed, false);
    assert.equal(result.checks.find(c => c.id === 'ownership')?.passed, false);
  } finally {
    await sb.destroy(w);
    await rm(root, { recursive: true, force: true });
  }
});

test('GOLD-11 and SEC-07 unknown user, missing key, invalid JSON and unauthenticated reset are rejected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'proof-gold11-'));
  const sb = new LocalSandbox(root);
  const w = await sb.create('validation');
  try {
    const url = await sb.start(w);
    await fetch(`${url}/api/reset`, { method: 'POST', headers: { 'x-evaluation-token': w.evaluationToken } });
    // Create one valid booking first.
    const ok = await fetch(`${url}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'alice', key: 'k1' }),
    });
    assert.equal(ok.status, 201);

    // SEC-07: reset without token returns 403 and preserves booking.
    const badReset = await fetch(`${url}/api/reset`, { method: 'POST' });
    assert.equal(badReset.status, 403);
    const stateAfterReset = await (await fetch(`${url}/api/state`)).json();
    assert.equal(stateAfterReset.active, 1);

    // Reset properly, then test invalid inputs.
    await fetch(`${url}/api/reset`, { method: 'POST', headers: { 'x-evaluation-token': w.evaluationToken } });
    const unknownUser = await fetch(`${url}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'mallory', key: 'k2' }),
    });
    assert.equal(unknownUser.status, 400);
    const missingKey = await fetch(`${url}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'alice' }),
    });
    assert.equal(missingKey.status, 400);
    const badJson = await fetch(`${url}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.ok(badJson.status >= 400);
    const finalState = await (await fetch(`${url}/api/state`)).json();
    assert.equal(finalState.active, 0);
  } finally {
    await sb.destroy(w);
    await rm(root, { recursive: true, force: true });
  }
});
