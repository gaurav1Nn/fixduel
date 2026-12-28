import { safeEqual, publicError } from './policy';

const AUTH_WINDOW_MS = 60_000;
const AUTH_MAX_FAILURES = 5;
const AUTH_MAX_KEYS = 2_000;
const authFailures = new Map<string, number[]>();

function pruneAuthFailures(now: number) {
  const cutoff = now - AUTH_WINDOW_MS;
  for (const [key, times] of authFailures) {
    const recent = times.filter(t => t > cutoff);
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
  // Prefer proxy-set client IP header over client-supplied leftmost X-Forwarded-For.
  const flyIp = request.headers.get('fly-client-ip')?.trim();
  if (flyIp) return flyIp;
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    const parts = fwd.split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  const real = request.headers.get('x-real-ip')?.trim();
  return real || 'local';
}

export function isHttpsRequest(request: Request): boolean {
  if (process.env.PROOF_ORIGIN) return new URL(process.env.PROOF_ORIGIN).protocol === 'https:';
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto) return proto === 'https';
  return new URL(request.url).protocol === 'https:';
}

export function checkAuthRateLimit(key: string, now = Date.now()): { allowed: boolean; retryAfterSec?: number } {
  const cutoff = now - AUTH_WINDOW_MS;
  const recent = (authFailures.get(key) ?? []).filter(t => t > cutoff);
  if (recent.length === 0) {
    authFailures.delete(key);
    return { allowed: true };
  }
  authFailures.set(key, recent);
  if (recent.length >= AUTH_MAX_FAILURES) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + AUTH_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true };
}

export function recordAuthFailure(key: string, now = Date.now()) {
  if (authFailures.size >= AUTH_MAX_KEYS) pruneAuthFailures(now);
  const cutoff = now - AUTH_WINDOW_MS;
  const recent = (authFailures.get(key) ?? []).filter(t => t > cutoff);
  recent.push(now);
  authFailures.set(key, recent);
}

export function resetAuthRateLimit(key?: string) {
  if (key) authFailures.delete(key);
  else authFailures.clear();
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
    return safeEqual(bearer || cookie || '', token);
  }
  const host = new URL(request.url).hostname;
  return process.env.NODE_ENV !== 'production' && ['127.0.0.1', 'localhost', '[::1]'].includes(host);
}

export function requireOwner(request: Request) {
  if (!isOwner(request)) throw new Error('Owner authentication required. Open owner access to connect.');
  requireSameOrigin(request);
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(process.env.PROOF_ORIGIN || request.url).origin) throw new Error('Cross-origin actions are not allowed.');
}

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
        if (size > 12_000) { await reader.cancel(); throw new Error('Request body is too large.'); }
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
