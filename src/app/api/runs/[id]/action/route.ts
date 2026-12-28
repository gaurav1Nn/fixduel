import { getStore } from '@/core/store';
import { body, fail, requireOwner } from '@/core/http';
import { abortRun, activeJobs, ensureRecovered, isLocalBackendBlocked, launch } from '@/core/orchestrator';
import { publish } from '@/core/publish';
import { getGitHubConfig } from '@/core/github';
import {assertRepositoryConfiguration} from '@/repository/dashboard';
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
      if (activeJobs().size) throw new Error('Another run is still finishing or cleaning up.');
      const target = s.require(id);
      if (target.fixture!=='repository' && isLocalBackendBlocked(target.backend)) {
        throw new Error('Local execution backend is disabled on deployed environments. Configure Fly.io Sprites.');
      }
      if(target.fixture==='repository')await assertRepositoryConfiguration(target);
      const {run:r,claim} = s.queueExecution(id);
      try{launch(id,claim);}catch(error){s.releaseExecution(claim);s.mutate(id,run=>{if(run.status==='queued'){run.status='failed';run.reason='error';run.error='Execution could not start. Create a new run.';}});throw error;}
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
      const config = getGitHubConfig();
      const current=s.require(id);
      const repo = current.repository?.github?.repo || config?.repo || process.env.PROOF_GITHUB_REPO;
      const base = current.repository?.github?.base || config?.base || process.env.PROOF_GITHUB_BASE || 'main';
      if(current.fixture==='repository'&&!current.repository?.github)throw new Error('This profile has no approved GitHub destination. Download the verified patch.');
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
