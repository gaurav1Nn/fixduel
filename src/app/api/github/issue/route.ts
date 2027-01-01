import { body, fail, requireOwner } from '@/core/http';
import { readIssueDraft } from '@/core/issue-intake';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    requireOwner(request);
    const draft = await readIssueDraft(await body(request));
    return Response.json(draft, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return fail(error);
  }
}
