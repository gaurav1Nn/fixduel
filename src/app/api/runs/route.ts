import { getStore } from '@/core/store';
import { body, fail, isOwner, requireOwner } from '@/core/http';
import { ensureRecovered } from '@/core/orchestrator';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(request: Request) {
  ensureRecovered();
  const owner = isOwner(request);
  return Response.json(getStore().list({ publicOnly: !owner }));
}
export async function POST(request: Request) {
  try {
    ensureRecovered();
    requireOwner(request);
    const data = await body(request);
    return Response.json(getStore().create({ title: data.title, report: data.report, fixture: data.fixture, isPublic: data.isPublic === true }), { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
