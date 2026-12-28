import { getStore } from '@/core/store';
import { fail, isOwner } from '@/core/http';
import { publicRun, publicEvents } from '@/core/public-view';
export const dynamic = 'force-dynamic';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const s = getStore();
    const run = s.require(id);
    if (!run.isPublic && !isOwner(request)) {
      return Response.json({ error: 'Run not found.' }, { status: 404 });
    }
    const owner = isOwner(request);
    return Response.json({ run: owner ? run : publicRun(run), events: owner ? s.events(id) : publicEvents(s.events(id),run) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    return fail(e);
  }
}
