import { digest, safeEqual, publicError } from './policy';

const AUTH_WINDOW_MS = 60_000;
const AUTH_MAX_FAILURES = 5;
const AUTH_MAX_KEYS = 2_000;
type AuthFailure = { at: number; guess?: string };
const authFailures = new Map<string, AuthFailure[]>();

function pruneAuthFailures(now: number) {
  const cutoff = now - AUTH_WINDOW_MS;
  for (const [key, times] of authFailures) {
    const recent = times.filter(t => t.at > cutoff);
    if (recent.length === 0) authFailures.delete(key);
    else authFailures.set(key, recent);
  }
  while (authFailures.size > AUTH_MAX_KEYS) {
    const oldest = authFailures.keys().next().value;
    if (oldest === undefined) break;
    authFailures.delete(oldest);
  }
}

export function clientKey(request: Request): string {
  // Anyone can send these headers. Believe one only when the operator says a proxy sets it.
  // Otherwise every caller shares one limit, which header changes cannot avoid.
  const proxy = process.env.PROOF_TRUST_PROXY;
  const address = proxy === 'fly' ? request.headers.get('fly-client-ip')
    // The nearest proxy appends the rightmost address. The rest is client-supplied.
    : proxy === 'forwarded' ? request.headers.get('x-forwarded-for')?.split(',').at(-1)
    : undefined;
  return address?.trim() || 'local';
}

export function isHttpsRequest(request: Request): boolean {
  if (process.env.PROOF_ORIGIN) return new URL(process.env.PROOF_ORIGIN).protocol === 'https:';
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto) return proto === 'https';
  return new URL(request.url).protocol === 'https:';
}

export function checkAuthRateLimit(key: string, now = Date.now()): { allowed: boolean; retryAfterSec?: number } {
  const cutoff = now - AUTH_WINDOW_MS;
  const recent = (authFailures.get(key) ?? []).filter(t => t.at > cutoff);
  if (recent.length === 0) {
    authFailures.delete(key);
    return { allowed: true };
  }
  authFailures.set(key, recent);
  if (recent.length >= AUTH_MAX_FAILURES) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0].at + AUTH_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true };
}

/** Pass the credential when it is sent automatically, so repeats of one stale value count once. */
export function recordAuthFailure(key: string, now = Date.now(), credential?: string) {
  if (authFailures.size >= AUTH_MAX_KEYS) pruneAuthFailures(now);
  const cutoff = now - AUTH_WINDOW_MS;
  const recent = (authFailures.get(key) ?? []).filter(t => t.at > cutoff);
  const guess = credential === undefined ? undefined : digest(credential);
  if (guess && recent.some(t => t.guess === guess)) return;
  recent.push({ at: now, guess });
  authFailures.set(key, recent);
}

export function resetAuthRateLimit(key?: string) {
  if (key) authFailures.delete(key);
  else authFailures.clear();
}

function isLoopback(host: string) {
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL('http://' + host).hostname); }
  catch { return false; }
}

export function isOwner(request: Request) {
  const token = process.env.PROOF_OWNER_TOKEN;
  if (token) {
    const authHeader = request.headers.get('authorization');
    const bearer = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1];
    const rawCookie = request.headers.get('cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith('proof_owner='))?.slice(12);
    let cookie = '';
    if (rawCookie) {
      try { cookie = decodeURIComponent(rawCookie); } catch { cookie = ''; }
    }
    const credential = bearer || cookie;
    if (!credential) return false;
    // Check the limit first. A correct guess must not reveal itself once guessing is blocked.
    const key = clientKey(request);
    if (!checkAuthRateLimit(key).allowed) return false;
    if (safeEqual(credential, token)) return true;
    recordAuthFailure(key, Date.now(), credential);
    return false;
  }
  // Next builds request.url from its own address. Only the Host headers show what the browser
  // asked for, so a site rebinding its name to this machine is caught here.
  const hosts = [new URL(request.url).host, request.headers.get('host'), request.headers.get('x-forwarded-host')];
  return process.env.NODE_ENV !== 'production' && hosts.every(host => host === null || isLoopback(host));
}

export function requireOwner(request: Request) {
  if (!isOwner(request) && process.env.PROOF_OWNER_TOKEN && !checkAuthRateLimit(clientKey(request)).allowed) throw new Error('Too many failed attempts. Try again shortly.');
  if (!isOwner(request)) throw new Error('Owner authentication required. Open owner access to connect.');
  requireSameOrigin(request);
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return;
  const configured = process.env.PROOF_ORIGIN;
  const expected = new URL(configured || request.url);
  if (origin === expected.origin) return;
  // In development Next can use localhost internally even when the browser
  // requested 127.0.0.1. Match that browser's loopback Host, including its port.
  if (!configured && process.env.NODE_ENV === 'development' && isLoopback(expected.host)) {
    const host = request.headers.get('host');
    if (host && isLoopback(host)) {
      const browser = new URL(expected.protocol + '//' + host);
      if (browser.port === expected.port && origin === browser.origin) return;
    }
  }
  throw new Error('Cross-origin actions are not allowed.');
}

// Fits the 5,000-character report limit in any script, including JSON escapes.
export const MAX_BODY_BYTES = 32_000;

export async function body(request: Request) {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY_BYTES) { await reader.cancel(); throw new Error('Request body is too large.'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('A JSON request body is required.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('A JSON object is required.');
  return parsed as Record<string, any>;
}

export const fail = (error: unknown) => {
  const msg = error instanceof Error ? error.message : '';
  const status = /authentication/i.test(msg)
    ? 401
    : /not found/i.test(msg)
      ? 404
      : /too many/i.test(msg)
        ? 429
        : 400;
  return Response.json({ error: publicError(error) }, { status });
};
