import { assertPublishable, criteriaDigest, digest, publicError } from './policy';
import { Store, getStore } from './store';
import { getGitHubConfig, GitHubClient, GitHubApiError } from './github';
import { SUITE_HASH } from './evaluator';
import type { Run, Candidate } from './types';

export function publicationManifest(run: Run, candidate: Candidate) {
  return { run: run.id, candidate: candidate.id, patch: candidate.patchHash, baseline: run.baselineFiles, criteria: run.approvedCriteriaHash, suite: candidate.evaluation?.suiteHash, destination: run.publicationTarget,
    ...(run.repository?{repository:run.repository,files:digest(JSON.stringify(candidate.files))}:{}) };
}

export function assertPublicationContext(run: Run, candidate: Candidate, approvedHash: string, releaseHash: string, target: { repo: string; base: string }) {
  assertPublishable(candidate, approvedHash);
  if (run.cancelRequested || !['ready', 'published'].includes(run.status)) throw new Error('Wait for completed evaluation.');
  if ((run.publication && run.publication.candidate !== candidate.id) || (run.publishedUrl && run.selectedCandidate !== candidate.id)) throw new Error('A different candidate was already published for this run.');
  if (run.publicationTarget?.repo !== target.repo || run.publicationTarget?.base !== target.base) throw new Error('Publication destination changed. Create and evaluate a new run.');
  const suiteHash=run.repository?.suiteHash??SUITE_HASH;
  if (run.approvedCriteriaHash !== criteriaDigest(run.criteria) || candidate.evaluation?.suiteHash !== suiteHash || run.baseline?.suiteHash !== suiteHash) throw new Error('Acceptance suite changed. Evaluate a new run.');
  if (!candidate.evaluation?.passed || !candidate.releaseHash || candidate.releaseHash !== releaseHash || digest(JSON.stringify(publicationManifest(run, candidate))) !== releaseHash) throw new Error('Release manifest changed. Review the complete evaluated release again.');
  if (!run.repository && (!run.baselineFiles?.some(f => f.path === 'server.mjs') || !run.baselineFiles.some(f => f.path === 'booking.mjs'))) throw new Error('Complete baseline is required.');
}

const publishState = globalThis as unknown as { proofInFlightPublishes?: Map<string, { identity: string; job: Promise<string> }> };
const getInFlightPublishes = () => publishState.proofInFlightPublishes ??= new Map<string, { identity: string; job: Promise<string> }>();

/** Encode each path segment while preserving literal slashes required by GitHub REST ref/content endpoints. */
export function encodeGitHubPath(path: string): string {
  return path.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

export interface PublishOptions {
  store?: Store;
  repo?: string;
  base?: string;
  gateway?: string;
  fetchImpl?: typeof fetch;
}

export async function publish(
  id: string,
  candidateId: string,
  approvedHash: string,
  approvalOrOptions: PublishOptions | string = {}
): Promise<string> {
  // The earlier CLI supplies an explicit full release hash as its fourth argument.
  // Validate that same manifest and destination before recording owner approval.
  const options = typeof approvalOrOptions === 'string' ? {} : approvalOrOptions;
  if (typeof approvalOrOptions === 'string') {
    const store = getStore(), run = store.require(id);
    const candidate = run.candidates.find(c => c.id === candidateId);
    if (!candidate) throw new Error('Candidate not found.');
    const config = getGitHubConfig();
    const target = run.repository?.github ?? config;
    const repo = target?.repo || '', base = target?.base || 'main';
    assertPublicationContext(run, candidate, approvedHash, approvalOrOptions, {repo, base});
    if (!run.publishedUrl) store.approvePublication(id, candidate.id, approvedHash, repo, base);
  }
  const inFlight = getInFlightPublishes();
  const config = getGitHubConfig();
  const target = (options.store ?? getStore()).require(id).repository?.github;
  const identity = JSON.stringify([candidateId, approvedHash, options.repo ?? target?.repo ?? config?.repo, options.base ?? target?.base ?? config?.base ?? 'main']);
  const existingJob = inFlight.get(id);
  if (existingJob) {
    if (existingJob.identity !== identity) throw new Error('A different publication is already running for this run.');
    return existingJob.job;
  }

  const job = executePublish(id, candidateId, approvedHash, options).finally(() => {
    inFlight.delete(id);
  });
  inFlight.set(id, { identity, job });
  return job;
}

async function executePublish(
  id: string,
  candidateId: string,
  approvedHash: string,
  options: PublishOptions
): Promise<string> {
  const store = options.store ?? getStore();
  const run = store.require(id);
  if (run.cancelRequested || run.status === 'cancelled') {
    throw new Error('Cannot publish a cancelled run.');
  }
  if (!['ready', 'published'].includes(run.status)) {
    throw new Error(`Run must be ready before publishing (current status: ${run.status}).`);
  }
  const candidate = run.candidates.find(c => c.id === candidateId);
  if (!candidate) throw new Error('Candidate not found.');

  const config = getGitHubConfig();
  const repo = options.repo ?? run.repository?.github?.repo ?? config?.repo;
  const base = options.base ?? run.repository?.github?.base ?? config?.base ?? 'main';
  const gateway = options.gateway ?? config?.gateway;

  assertPublishable(candidate, approvedHash, {
    approvedRepo: run.approvedRepo,
    currentRepo: repo,
    approvedBase: run.approvedBase,
    currentBase: base,
  });
  if ((run.repository?digest(candidate.diff):digest(JSON.stringify(candidate.files))) !== approvedHash) {
    throw new Error('Patch bytes changed after evaluation.');
  }
  if (run.approvedCandidateId !== candidate.id || run.approvedPatchHash !== approvedHash || !run.approvedReleaseHash) {
    throw new Error('Explicit approval of the complete evaluated release is required. Review and approve a new release.');
  }
  assertPublicationContext(run, candidate, approvedHash, run.approvedReleaseHash, { repo: repo || '', base });
  if(run.repository)await (await import('../repository/dashboard')).assertRepositoryConfiguration(run);
  if (run.publishedUrl) return run.publishedUrl;

  if (!repo || !/^[-\w.]+\/[-\w.]+$/.test(repo) || !gateway) {
    throw new Error('Connect the GitHub connector and configure an owned fixture repository before publication. You can download the verified patch now.');
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const api = async (path: string, method = 'GET', data?: unknown) => {
    if (!options.fetchImpl && config?.mode === 'remote') return new GitHubClient(config).request(`/repos/${repo}${path}`, method, data);
    const r = await fetchFn(`${gateway.replace(/\/$/, '')}/repos/${repo}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/vnd.github+json' },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) {
      throw new GitHubApiError(r.status, publicError(new Error(`GitHub returned HTTP ${r.status}.`)));
    }
    return r.json();
  };

  const encodedBase = encodeGitHubPath(base);
  const head = await api(`/git/ref/heads/${encodedBase}`);
  if(run.repository&&head.object.sha!==run.repository.revision)throw new Error('The source commit changed. Evaluate the current repository revision before publication.');
  const commit = await api(`/git/commits/${head.object.sha}`);

  // Only publish against the original fixture bytes, never arbitrary or changed code.
  for (const file of run.repository?[]:run.baselineFiles || [{ path: 'booking.mjs', hash: run.sourceHash }]) {
    const current = await api(`/contents/${encodeGitHubPath(file.path)}?ref=${encodeURIComponent(run.baselineFiles ? head.object.sha : base)}`);
    if (digest(Buffer.from(current.content, 'base64').toString('utf8')) !== file.hash) {
      throw new Error('The target repository changed. Evaluate its current source before publishing.');
    }
  }

  const blobs = await Promise.all(
    candidate.files.map(async f => ({
      path: f.path,
      mode: f.mode ?? '100644',
      type: 'blob',
      sha: (await api('/git/blobs', 'POST', { content: f.content, encoding: 'utf-8' })).sha,
    }))
  );
  const tree = await api('/git/trees', 'POST', { base_tree: commit.tree.sha, tree: blobs });
  const created = await api('/git/commits', 'POST', {
    message: `${run.repository?'Repair '+run.title:'Repair booking integrity'} — Fixduel ${id.slice(0, 8)}`,
    tree: tree.sha,
    parents: [head.object.sha],
  });

  const latest = await api(`/git/ref/heads/${encodedBase}`);
  if (latest.object.sha !== head.object.sha) {
    throw new Error('The base branch advanced during publication. Please re-evaluate.');
  }

  const branch = `proof/${id.slice(0, 8)}-${candidate.id}`;
  const encodedBranch = encodeGitHubPath(branch);
  try {
    await api('/git/refs', 'POST', { ref: `refs/heads/${branch}`, sha: created.sha });
  } catch (err) {
    // Only reconcile an existing ref when GitHub reports it already exists (HTTP 422).
    if (!(err instanceof GitHubApiError && err.status === 422)) {
      throw err;
    }
    const existing = await api(`/git/ref/heads/${encodedBranch}`);
    if (existing.object.sha !== created.sha) {
      // GitHub commits carry timestamps, so retries produce a new commit SHA for
      // identical file contents. Compare the tree SHA instead of only the commit SHA.
      const existingCommit = await api(`/git/commits/${existing.object.sha}`);
      const treeMatches = existingCommit?.tree?.sha === tree.sha;
      if (!treeMatches) {
        throw new Error('A different branch already uses this publication name.');
      }
    }
  }

  const existingPulls = await api(`/pulls?head=${encodeURIComponent(repo.split('/')[0] + ':' + branch)}&state=open`);
  const pr = existingPulls[0] || await api('/pulls', 'POST', {
    title: run.repository?run.title:'Repair booking capacity and request integrity',
    head: branch,
    base,
    body: `This patch passed Fixduel's fixed business acceptance suite.\n\nRun ${id}\nPatch ${approvedHash}\nSuite ${candidate.evaluation?.suiteHash}\n\n${candidate.reasoning || ''}\n\nReview required. No automatic merge.`,
  });

  store.mutate(id, r => {
    if (r.cancelRequested || r.status === 'cancelled') {
      throw new Error('Run cancelled before publication state could be recorded.');
    }
    if (r.status !== 'ready' && r.status !== 'published') {
      throw new Error(`Invalid status transition from ${r.status} to published.`);
    }
    r.publishedUrl = pr.html_url;
    r.publication = { candidate: candidate.id, hash: approvedHash, url: pr.html_url };
    r.status = 'published';
    r.selectedCandidate = candidate.id;
  });
  store.event(id, 'published', 'Approved patch published as a pull request.', 'success');
  return pr.html_url as string;
}
