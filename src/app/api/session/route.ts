import { body, checkAuthRateLimit, clientKey, fail, isHttpsRequest, recordAuthFailure, resetAuthRateLimit } from '@/core/http';
import { safeEqual } from '@/core/policy';
export async function POST(request: Request) {
  try {
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) throw new Error('Invalid request origin.');
    const key = clientKey(request);
    const limit = checkAuthRateLimit(key);
    if (!limit.allowed) {
      return Response.json(
        { error: 'Too many authentication attempts. Try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec ?? 60) } }
      );
    }
    const { token } = await body(request);
    const expected = process.env.PROOF_OWNER_TOKEN;
    if (!expected || typeof token !== 'string' || !safeEqual(token, expected)) {
      recordAuthFailure(key);
      return Response.json({ error: 'Owner token is incorrect.' }, { status: 401 });
    }
    resetAuthRateLimit(key);
    const secure = isHttpsRequest(request) ? '; Secure' : '';
    return Response.json(
      { ok: true },
      { headers: { 'Set-Cookie': `proof_owner=${encodeURIComponent(expected)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}` } }
    );
  } catch (e) {
    return fail(e);
  }
}
