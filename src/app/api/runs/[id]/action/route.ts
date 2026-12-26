import { getStore } from '@/core/store';
import { body, fail, requireOwner } from '@/core/http';
import { abortRun, ensureRecovered, isLocalBackendBlocked, launch } from '@/core/orchestrator';
import { publish } from '@/core/publish';
export const runtime = 'nodejs';
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    ensureRecovered();
    requireOwner(request);
    const { id } = await params;
    const data = await body(request);
    const s = getStore();
    if (data.action === 'approve') return Response.json(s.approve(id, data.criteria));
    if (data.action === 'visibility') return Response.json(s.setPublic(id, data.isPublic === true));
    if (data.action === 'start') {
      const target = s.require(id);
      if (isLocalBackendBlocked(target.backend)) {
        throw new Error('Local execution backend is disabled on deployed environments. Configure Fly.io Sprites.');
      }
      const r = s.queue(id);
      launch(id);
      return Response.json(r);
    }
    if (data.action === 'cancel') {
      abortRun(id);
      return Response.json(s.require(id));
    }
    if (data.action === 'select') {
      const r = s.mutate(id, r => {
        if (r.status !== 'ready') throw new Error('Selection can only change while the run is ready for review.');
        const c = r.candidates.find(c => c.id === data.candidate);
        if (c?.status !== 'passed') throw new Error('Select a candidate that passed every check.');
        r.selectedCandidate = c.id;
      });
      return Response.json(r);
    }
    if (data.action === 'publish') {
      if (typeof data.hash !== 'string' || typeof data.candidate !== 'string') throw new Error('Approve the exact evaluated patch.');
      const repo = process.env.PROOF_GITHUB_REPO;
      const base = process.env.PROOF_GITHUB_BASE || 'main';
      if (typeof data.repo === 'string' && repo && data.repo !== repo) {
        throw new Error('The destination repository changed after approval. Review it again.');
      }
      if (typeof data.base === 'string' && data.base !== base) {
        throw new Error('The destination branch changed after approval. Review it again.');
      }
      if (data.approveDestination === true && repo) {
        if (data.repo !== repo || (data.base && data.base !== base)) {
          throw new Error('Explicitly confirm the current destination repository and branch before publishing.');
        }
        s.approvePublication(id, data.candidate as 'a' | 'b', data.hash, repo, base);
      }
      return Response.json({ url: await publish(id, data.candidate, data.hash) });
    }
    throw new Error('Unknown action.');
  } catch (e) {
    return fail(e);
  }
}
