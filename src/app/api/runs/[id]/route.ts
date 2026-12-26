import { getStore } from '@/core/store';
import { fail, isOwner } from '@/core/http';
export const dynamic = 'force-dynamic';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const s = getStore();
    const run = s.require(id);
    if (!run.isPublic && !isOwner(request)) {
      return Response.json({ error: 'Run not found.' }, { status: 404 });
    }
    return Response.json({ run, events: s.events(id) });
  } catch (e) {
    return fail(e);
  }
}
