import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataRoot } from '@/core/orchestrator';
import { getStore } from '@/core/store';
import { isOwner } from '@/core/http';
import { redactPrivateText } from '@/core/policy';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (path.length < 2 || path.length > 3 || !path.every(p => /^[a-zA-Z0-9_.-]+$/.test(p) && p !== '.' && p !== '..') || !/^[a-f0-9-]{36}$/.test(path[0])) {
    return new Response('Not found', { status: 404 });
  }
  const file = path.at(-1)!;
  if (!/^(screenshot\.png|trace\.zip|baseline\.json|repository-report\.json|candidate-[ab]\.(patch|json))$/.test(file)) {
    return new Response('Not found', { status: 404 });
  }
  const run = getStore().get(path[0]);
  if (!run || (!run.isPublic && !isOwner(request))) {
    return new Response('Not found', { status: 404 });
  }
  if(file==='repository-report.json'&&!isOwner(request))return new Response('Not found',{status:404});
  if(run.fixture==='repository'&&file.endsWith('.patch')&&!isOwner(request))return new Response('Not found',{status:404});
  try {
    const bytes = await readFile(join(dataRoot(), 'artifacts', ...path));
    // Visitors see the same redaction here as in the run API.
    const content = file.endsWith('.json') && !isOwner(request)
      ? JSON.stringify(JSON.parse(bytes.toString('utf8'), (_key, value) => typeof value === 'string' ? redactPrivateText(value) : value))
      : bytes;
    return new Response(content, {
      headers: {
        'Content-Type': file.endsWith('.png') ? 'image/png' : file.endsWith('.zip') ? 'application/zip' : file.endsWith('.json') ? 'application/json' : 'text/plain',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
        ...(file.endsWith('.zip') || file.endsWith('.patch') ? { 'Content-Disposition': `attachment; filename="${file}"` } : {}),
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
