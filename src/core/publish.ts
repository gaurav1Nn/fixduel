import { assertPublishable, digest, publicError } from './policy';
import { Store, getStore } from './store';

const publishState = globalThis as unknown as { proofInFlightPublishes?: Map<string, Promise<string>> };
const getInFlightPublishes = () => publishState.proofInFlightPublishes ??= new Map<string, Promise<string>>();

/** Encode each path segment while preserving literal slashes required by GitHub REST ref/content endpoints. */
export function encodeGitHubPath(path: string): string {
  return path.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

class GitHubApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'GitHubApiError';
  }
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
  options: PublishOptions = {}
): Promise<string> {
  const inFlight = getInFlightPublishes();
  const existingJob = inFlight.get(id);
  if (existingJob) return existingJob;

  const job = executePublish(id, candidateId, approvedHash, options).finally(() => {
    inFlight.delete(id);
  });
  inFlight.set(id, job);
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

  const repo = options.repo ?? process.env.PROOF_GITHUB_REPO;
  const base = options.base ?? process.env.PROOF_GITHUB_BASE ?? 'main';
  const gateway = options.gateway ?? process.env.PROOF_GITHUB_GATEWAY;

  assertPublishable(candidate, approvedHash, {
    approvedRepo: run.approvedRepo,
    currentRepo: repo,
    approvedBase: run.approvedBase,
    currentBase: base,
  });
  if (digest(JSON.stringify(candidate.files)) !== approvedHash) {
    throw new Error('Patch bytes changed after evaluation.');
  }
  if (run.publishedUrl) return run.publishedUrl;

  if (!repo || !/^[-\w.]+\/[-\w.]+$/.test(repo) || !gateway) {
    throw new Error('Connect the GitHub connector and configure an owned fixture repository before publication. You can download the verified patch now.');
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const api = async (path: string, method = 'GET', data?: unknown) => {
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
  const commit = await api(`/git/commits/${head.object.sha}`);

  // Only publish against the original fixture bytes, never arbitrary or changed code.
  const current = await api(`/contents/booking.mjs?ref=${encodeURIComponent(base)}`);
  if (digest(Buffer.from(current.content, 'base64').toString('utf8')) !== run.sourceHash) {
    throw new Error('The target repository changed. Evaluate its current source before publishing.');
  }

  const blobs = await Promise.all(
    candidate.files.map(async f => ({
      path: f.path,
      mode: '100644',
      type: 'blob',
      sha: (await api('/git/blobs', 'POST', { content: f.content, encoding: 'utf-8' })).sha,
    }))
  );
  const tree = await api('/git/trees', 'POST', { base_tree: commit.tree.sha, tree: blobs });
  const created = await api('/git/commits', 'POST', {
    message: `Repair booking integrity — Fixduel ${id.slice(0, 8)}`,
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
        // Also fall back to comparing the approved file content if a gateway computes different tree SHAs.
        const fileCheck = await Promise.all(
          candidate.files.map(async f => {
            const remote = await api(`/contents/${encodeGitHubPath(f.path)}?ref=${encodeURIComponent(branch)}`);
            const remoteContent = Buffer.from(remote.content, 'base64').toString('utf8');
            return digest(remoteContent) === digest(f.content);
          })
        );
        if (!fileCheck.every(Boolean)) {
          throw new Error('A different branch already uses this publication name.');
        }
      }
    }
  }

  const existingPulls = await api(`/pulls?head=${encodeURIComponent(repo.split('/')[0] + ':' + branch)}&state=open`);
  const pr = existingPulls[0] || await api('/pulls', 'POST', {
    title: 'Repair booking capacity and request integrity',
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
    r.status = 'published';
    r.selectedCandidate = candidate.id;
  });
  store.event(id, 'published', 'Approved patch published as a pull request.', 'success');
  return pr.html_url as string;
}
