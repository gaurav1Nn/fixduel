import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOwner, requireOwner, body, clientKey, checkAuthRateLimit, recordAuthFailure, resetAuthRateLimit } from '../src/core/http';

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

test('DEMO-08 clientKey prefers fly-client-ip and rightmost proxy X-Forwarded-For', () => {
  assert.equal(
    clientKey(new Request('https://proof.example', { headers: { 'fly-client-ip': '203.0.113.5', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' } })),
    '203.0.113.5'
  );
  assert.equal(
    clientKey(new Request('https://proof.example', { headers: { 'x-forwarded-for': 'spoofed-ip, 198.51.100.42' } })),
    '198.51.100.42'
  );
});

test('DEMO-06 oversized and malformed intake bodies are rejected', async () => {
  await assert.rejects(body(new Request('http://localhost', { method: 'POST', body: 'x'.repeat(12001) })), /too large/);
  await assert.rejects(body(new Request('http://localhost', { method: 'POST', body: 'invalid' })), /JSON/);
});
