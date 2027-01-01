import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOwner, requireOwner, requireSameOrigin, body, clientKey, checkAuthRateLimit, recordAuthFailure, resetAuthRateLimit } from '../src/core/http';

test('DEMO-01 mutations require exact owner credentials and the configured origin', () => {
  const previous = process.env.PROOF_OWNER_TOKEN;
  process.env.PROOF_OWNER_TOKEN = 'owner-test-secret';
  try {
    assert.equal(isOwner(new Request('https://proof.example/api/runs')), false);
    assert.equal(isOwner(new Request('https://proof.example/api/runs', { headers: { authorization: 'Bearer owner-test-secret-extra' } })), false);
    assert.doesNotThrow(() => requireOwner(new Request('https://proof.example/api/runs', { headers: { cookie: 'proof_owner=owner-test-secret', origin: 'https://proof.example' } })));
    assert.throws(() => requireOwner(new Request('https://proof.example/api/runs', { headers: { authorization: 'Bearer owner-test-secret', origin: 'https://evil.example' } })), /origin/);
  } finally {
    if (previous === undefined) delete process.env.PROOF_OWNER_TOKEN;
    else process.env.PROOF_OWNER_TOKEN = previous;
  }
});

test('DEMO-03 production site with no owner token treats nobody as owner', () => {
  const prevToken = process.env.PROOF_OWNER_TOKEN;
  const prevEnv = process.env.NODE_ENV;
  delete process.env.PROOF_OWNER_TOKEN;
  (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
  try {
    assert.equal(isOwner(new Request('http://127.0.0.1:3100/api/runs')), false);
    assert.equal(isOwner(new Request('http://localhost:3100/api/runs')), false);
    assert.equal(isOwner(new Request('https://proof.example/api/runs')), false);
  } finally {
    if (prevToken === undefined) delete process.env.PROOF_OWNER_TOKEN; else process.env.PROOF_OWNER_TOKEN = prevToken;
    if (prevEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV; else (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
  }
});

test('DEMO-08 repeated failed auth attempts are rate limited', () => {
  resetAuthRateLimit('test-ip');
  for (let i = 0; i < 5; i++) {
    assert.equal(checkAuthRateLimit('test-ip', 1000 + i).allowed, true);
    recordAuthFailure('test-ip', 1000 + i);
  }
  const blocked = checkAuthRateLimit('test-ip', 2000);
  assert.equal(blocked.allowed, false);
  assert.ok((blocked.retryAfterSec ?? 0) > 0);
  assert.equal(checkAuthRateLimit('test-ip', 62_000).allowed, true);
  resetAuthRateLimit('test-ip');
});

function withEnv(values: Record<string, string | undefined>, work: () => void) {
  const env = process.env as Record<string, string | undefined>;
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, env[key]]));
  const apply = (next: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(next)) if (value === undefined) delete env[key]; else env[key] = value;
  };
  apply(values);
  resetAuthRateLimit();
  try { work(); } finally { apply(previous); resetAuthRateLimit(); }
}

test('DEMO-08 client address headers count only when their proxy is configured', () => {
  const request = new Request('https://proof.example', { headers: { 'fly-client-ip': '203.0.113.5', 'x-forwarded-for': 'spoofed-ip, 198.51.100.42', 'x-real-ip': '192.0.2.1' } });
  withEnv({ PROOF_TRUST_PROXY: undefined }, () => assert.equal(clientKey(request), 'local'));
  withEnv({ PROOF_TRUST_PROXY: 'fly' }, () => assert.equal(clientKey(request), '203.0.113.5'));
  withEnv({ PROOF_TRUST_PROXY: 'forwarded' }, () => assert.equal(clientKey(request), '198.51.100.42'));
});

test('guessing owner tokens on any route is rate limited, even for a final correct guess', () => {
  withEnv({ PROOF_OWNER_TOKEN: 'owner-test-secret', PROOF_TRUST_PROXY: undefined }, () => {
    const attempt = (headers: Record<string, string>) => new Request('https://proof.example/api/integrations', { headers });
    for (let i = 0; i < 5; i++) {
      const guess = 'wrong-' + i;
      assert.equal(isOwner(attempt(i % 2 ? { cookie: 'proof_owner=' + guess } : { authorization: 'Bearer ' + guess, 'fly-client-ip': '10.0.0.' + i })), false);
    }
    assert.equal(isOwner(attempt({ authorization: 'Bearer owner-test-secret' })), false);
    assert.throws(() => requireOwner(attempt({ authorization: 'Bearer owner-test-secret' })), /too many/i);
  });
});

test('polling with one stale cookie or no credentials does not lock the owner out', () => {
  withEnv({ PROOF_OWNER_TOKEN: 'owner-test-secret', PROOF_TRUST_PROXY: undefined }, () => {
    for (let i = 0; i < 30; i++) {
      assert.equal(isOwner(new Request('https://proof.example/api/runs', { headers: { cookie: 'proof_owner=previous-token' } })), false);
      assert.equal(isOwner(new Request('https://proof.example/api/runs')), false);
    }
    assert.equal(isOwner(new Request('https://proof.example/api/runs', { headers: { authorization: 'Bearer owner-test-secret' } })), true);
  });
});

test('development owner access requires a loopback Host header, not only a loopback server address', () => {
  withEnv({ PROOF_OWNER_TOKEN: undefined, NODE_ENV: 'development' }, () => {
    const from = (headers: Record<string, string>) => isOwner(new Request('http://127.0.0.1:3100/api/runs', { headers }));
    assert.equal(from({ host: '127.0.0.1:3100' }), true);
    assert.equal(from({ host: 'localhost:3100' }), true);
    assert.equal(from({ host: '[::1]:3100' }), true);
    assert.equal(from({ host: 'evil.example:3100' }), false);
    assert.equal(from({ host: 'localhost.evil.example:3100' }), false);
    assert.equal(from({ host: '127.0.0.1:3100', 'x-forwarded-host': 'tunnel.example' }), false);
    assert.equal(from({ host: 'not a host' }), false);
  });
});

test('development mutations accept the browser loopback host when Next uses another internal loopback name', () => {
  withEnv({ NODE_ENV: 'development', PROOF_ORIGIN: undefined }, () => {
    for (const [url, host, origin] of [
      ['http://localhost:3100/api/session', '127.0.0.1:3100', 'http://127.0.0.1:3100'],
      ['http://127.0.0.1:3100/api/session', 'localhost:3100', 'http://localhost:3100'],
      ['http://localhost:3100/api/session', '[::1]:3100', 'http://[::1]:3100'],
    ]) {
      assert.doesNotThrow(() => requireSameOrigin(new Request(url, { method: 'POST', headers: { host, origin } })), origin);
    }
  });
});

test('development loopback support rejects unrelated origins, ports, schemes and host headers', () => {
  withEnv({ NODE_ENV: 'development', PROOF_ORIGIN: undefined }, () => {
    for (const [url, host, origin] of [
      ['http://localhost:3100/api/session', '127.0.0.1:3100', 'https://evil.example'],
      ['http://localhost:3100/api/session', '127.0.0.1:3100', 'http://127.0.0.1:3101'],
      ['http://localhost:3100/api/session', '127.0.0.1:3101', 'http://127.0.0.1:3101'],
      ['http://localhost:3100/api/session', '127.0.0.1:3100', 'https://127.0.0.1:3100'],
      ['http://localhost:3100/api/session', 'evil.example:3100', 'http://evil.example:3100'],
      ['http://localhost:3100/api/session', 'localhost.evil.example:3100', 'http://localhost.evil.example:3100'],
      ['http://localhost:3100/api/session', 'localhost:3100', 'http://127.0.0.1:3100'],
      ['https://public.example/api/session', '127.0.0.1', 'https://127.0.0.1'],
    ]) {
      assert.throws(() => requireSameOrigin(new Request(url, { method: 'POST', headers: { host, origin } })), /origin/, origin);
    }
    assert.throws(() => requireSameOrigin(new Request('http://localhost:3100/api/session', {
      method: 'POST', headers: { origin: 'http://127.0.0.1:3100' },
    })), /origin/);
  });
});

test('production and configured origins keep exact matching even for loopback browsers', () => {
  for (const env of [
    { NODE_ENV: 'production', PROOF_ORIGIN: undefined },
    { NODE_ENV: 'development', PROOF_ORIGIN: 'http://localhost:3100' },
  ]) {
    withEnv(env, () => {
      const request = (origin: string) => new Request('http://localhost:3100/api/session', {
        method: 'POST', headers: { host: '127.0.0.1:3100', origin },
      });
      assert.throws(() => requireSameOrigin(request('http://127.0.0.1:3100')), /origin/);
      assert.doesNotThrow(() => requireSameOrigin(request('http://localhost:3100')));
    });
  }
});

test('DEMO-06 oversized and malformed intake bodies are rejected', async () => {
  await assert.rejects(body(new Request('http://localhost', { method: 'POST', body: 'x'.repeat(32_001) })), /too large/);
  await assert.rejects(body(new Request('http://localhost', { method: 'POST', body: 'invalid' })), /JSON/);
});

test('owner mutations honor the configured public origin behind a proxy', () => {
  const previousOrigin = process.env.PROOF_ORIGIN;
  const previousToken = process.env.PROOF_OWNER_TOKEN;
  process.env.PROOF_ORIGIN = 'https://demo.example';
  process.env.PROOF_OWNER_TOKEN = 'test-owner';
  try {
    const request = (origin: string) => new Request('http://127.0.0.1:8080/api/runs', { headers: { origin, authorization: 'Bearer test-owner' } });
    assert.doesNotThrow(() => requireOwner(request('https://demo.example')));
    assert.throws(() => requireOwner(request('https://attacker.example')), /origin/i);
    assert.throws(() => requireOwner(request('http://127.0.0.1:8080')), /origin/i);
  } finally {
    if (previousOrigin === undefined) delete process.env.PROOF_ORIGIN; else process.env.PROOF_ORIGIN = previousOrigin;
    if (previousToken === undefined) delete process.env.PROOF_OWNER_TOKEN; else process.env.PROOF_OWNER_TOKEN = previousToken;
  }
});

test('API request bodies must be JSON objects and respect the byte limit', async () => {
  for (const value of ['null', '[]', '"string"', '17']) {
    await assert.rejects(body(new Request('http://localhost', {method:'POST',body:value})), /object/i);
  }
  await assert.rejects(body(new Request('http://localhost', {method:'POST',body:JSON.stringify({text:'€'.repeat(11_000)})})), /too large/i);
  const report = 'न'.repeat(5000);
  assert.equal((await body(new Request('http://localhost', {method:'POST',body:JSON.stringify({report})}))).report, report);
});
