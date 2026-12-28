import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/core/store';
import { publish, publicationManifest } from '../src/core/publish';
import { digest } from '../src/core/policy';
import { SUITE_HASH } from '../src/core/evaluator';

const ORIG = 'ORIGINAL_BOOKING_SOURCE';
const FIXED = 'FIXED_BOOKING_SOURCE';

function setupReadyRun(opts: { approvedRepo?: string; approvedBase?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'proof-pub-'));
  const store = new Store(join(dir, 'proof.sqlite'));
  const run = store.create({ title: 'Race bug', report: 'Fix oversell', fixture: 'booking' });
  store.approve(run.id, run.criteria);
  store.queue(run.id);
  store.transition(run.id, 'baseline');
  store.transition(run.id, 'repairing');
  store.transition(run.id, 'evaluating');
  const files = [{ path: 'booking.mjs', content: FIXED }];
  const patchHash = digest(JSON.stringify(files));
  store.mutate(run.id, r => {
    r.publicationTarget = { repo: opts.approvedRepo ?? 'owner/demo', base: opts.approvedBase ?? 'main' };
    r.baselineFiles = [{ path: 'booking.mjs', hash: digest(ORIG) }, { path: 'server.mjs', hash: digest('SERVER') }];
    r.baseline = { checks: [], passed: false, startedAt: new Date().toISOString(), durationMs: 10, suiteHash: SUITE_HASH, trials: 5 };
    r.sourceHash = digest(ORIG);
    r.selectedCandidate = 'a';
    r.candidates[0].status = 'passed';
    r.candidates[0].files = files;
    r.candidates[0].patchHash = patchHash;
    r.candidates[0].evaluatedPatchHash = patchHash;
    r.candidates[0].reasoning = 'Atomic SQL fix';
    r.candidates[0].evaluation = {
      checks: [],
      passed: true,
      startedAt: new Date().toISOString(),
      durationMs: 10,
      suiteHash: SUITE_HASH,
      trials: 5,
    };
    r.candidates[0].releaseHash = digest(JSON.stringify(publicationManifest(r, r.candidates[0])));
  });
  store.transition(run.id, 'ready');
  store.approvePublication(run.id, 'a', patchHash, opts.approvedRepo ?? 'owner/demo', opts.approvedBase ?? 'main');
  return { store, runId: run.id, patchHash };
}

function makeGitHubStub(opts: {
  sourceContent?: string;
  advanceBaseOnSecondRead?: boolean;
  failFirstPr?: boolean;
  statusOverride?: number;
} = {}) {
  let headReads = 0;
  let commitCounter = 0;
  let branchCreated: string | null = null;
  let branchSha: string | null = null;
  let branchTreeSha: string | null = null;
  let prCount = 0;
  let prFailedOnce = false;
  const pulls: Array<{ html_url: string; head: string }> = [];

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    const path = url.pathname.replace('/repos/owner/demo', '');
    if (opts.statusOverride) {
      return new Response('err', { status: opts.statusOverride });
    }
    if (method === 'GET' && path === '/git/ref/heads/main') {
      headReads++;
      const sha = opts.advanceBaseOnSecondRead && headReads >= 2 ? 'head-sha-moved' : 'head-sha-1';
      return new Response(JSON.stringify({ object: { sha } }), { status: 200 });
    }
    if (method === 'GET' && path === '/git/commits/head-sha-1') {
      return new Response(JSON.stringify({ tree: { sha: 'base-tree-1' } }), { status: 200 });
    }
    if (method === 'GET' && path.startsWith('/contents/booking.mjs')) {
      const content = Buffer.from(opts.sourceContent ?? ORIG).toString('base64');
      return new Response(JSON.stringify({ content }), { status: 200 });
    }
    if (method === 'GET' && path.startsWith('/contents/server.mjs')) return Response.json({ content: Buffer.from('SERVER').toString('base64') });
    if (method === 'POST' && path === '/git/blobs') {
      return new Response(JSON.stringify({ sha: 'blob-fixed-1' }), { status: 201 });
    }
    if (method === 'POST' && path === '/git/trees') {
      return new Response(JSON.stringify({ sha: 'tree-fixed-1' }), { status: 201 });
    }
    if (method === 'POST' && path === '/git/commits') {
      commitCounter++;
      return new Response(JSON.stringify({ sha: `commit-sha-${commitCounter}`, tree: { sha: 'tree-fixed-1' } }), { status: 201 });
    }
    if (method === 'GET' && path.startsWith('/git/commits/commit-sha-')) {
      return new Response(JSON.stringify({ tree: { sha: branchTreeSha ?? 'tree-fixed-1' } }), { status: 200 });
    }
    if (method === 'POST' && path === '/git/refs') {
      const body = JSON.parse(String(init?.body || '{}'));
      if (branchCreated) {
        return new Response('Reference already exists', { status: 422 });
      }
      branchCreated = body.ref;
      branchSha = body.sha;
      branchTreeSha = 'tree-fixed-1';
      return new Response(JSON.stringify({ ref: body.ref, object: { sha: body.sha } }), { status: 201 });
    }
    if (method === 'GET' && path.startsWith('/git/ref/heads/proof')) {
      assert.equal(path.includes('%2F'), false, `GitHub ref path must keep literal slashes, got ${path}`);
      return new Response(JSON.stringify({ object: { sha: branchSha } }), { status: 200 });
    }
    if (method === 'GET' && path === '/pulls') {
      return new Response(JSON.stringify(pulls), { status: 200 });
    }
    if (method === 'POST' && path === '/pulls') {
      if (opts.failFirstPr && !prFailedOnce) {
        prFailedOnce = true;
        return new Response('temporary failure', { status: 502 });
      }
      prCount++;
      const pr = { html_url: `https://github.com/owner/demo/pull/${prCount}`, head: 'owner:proof' };
      pulls.push(pr);
      return new Response(JSON.stringify(pr), { status: 201 });
    }
    return new Response(`Unhandled ${method} ${path}`, { status: 404 });
  };

  return { fetchImpl, stats: () => ({ prCount, branchCreated, commitCounter }) };
}

test('PUB-02 changing booking.mjs in target repo after evaluation refuses publish with no branch', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  const gh = makeGitHubStub({ sourceContent: 'MODIFIED_REPO_SOURCE' });
  await assert.rejects(
    () => publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl }),
    /target repository changed/i
  );
  assert.equal(gh.stats().branchCreated, null);
});

test('PUB-03 base branch moving forward during publishing refuses with no branch', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  const gh = makeGitHubStub({ advanceBaseOnSecondRead: true });
  await assert.rejects(
    () => publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl }),
    /base branch advanced/i
  );
  assert.equal(gh.stats().branchCreated, null);
});

test('PUB-04 changing destination repository after owner approval is refused', async () => {
  const { store, runId, patchHash } = setupReadyRun({ approvedRepo: 'owner/original', approvedBase: 'main' });
  const gh = makeGitHubStub();
  await assert.rejects(
    () => publish(runId, 'a', patchHash, { store, repo: 'owner/different', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl }),
    /destination repository changed/i
  );
  assert.equal(gh.stats().branchCreated, null);
});

test('PUB-05 retrying after PR creation failed succeeds with one branch and one PR even with a new commit SHA', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  const gh = makeGitHubStub({ failFirstPr: true });
  await assert.rejects(
    () => publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl }),
    /HTTP 502/
  );
  const url = await publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl });
  assert.equal(url, 'https://github.com/owner/demo/pull/1');
  assert.equal(gh.stats().prCount, 1);
  assert.equal(gh.stats().commitCounter, 2);
  assert.equal(store.require(runId).status, 'published');
});

test('PUB-05 refuses reusing an existing branch whose tree and file content differ', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  const baseStub = makeGitHubStub();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    if (method === 'POST' && url.pathname.endsWith('/git/refs')) {
      return new Response('exists', { status: 422 });
    }
    if (method === 'GET' && url.pathname.includes('/git/ref/heads/proof')) {
      return new Response(JSON.stringify({ object: { sha: 'commit-sha-unrelated' } }), { status: 200 });
    }
    if (method === 'GET' && url.pathname.endsWith('/git/commits/commit-sha-unrelated')) {
      return new Response(JSON.stringify({ tree: { sha: 'different-tree-sha' } }), { status: 200 });
    }
    if (method === 'GET' && url.pathname.endsWith('/contents/booking.mjs') && url.searchParams.get('ref')?.startsWith('proof/')) {
      return new Response(JSON.stringify({ content: Buffer.from('UNRELATED_CONTENT').toString('base64') }), { status: 200 });
    }
    return baseStub.fetchImpl(input, init);
  };
  await assert.rejects(
    () => publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl }),
    /different branch/i
  );
  assert.equal(store.require(runId).status, 'ready');
});

test('PUB-06 concurrent publish requests create only one PR', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  const gh = makeGitHubStub();
  const [u1, u2] = await Promise.all([
    publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl }),
    publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl }),
  ]);
  assert.equal(u1, u2);
  assert.equal(gh.stats().prCount, 1);
});

test('PUB-07 GitHub 403, 429 and 500 surface errors and leave run unpublished', async () => {
  for (const status of [403, 429, 500]) {
    const { store, runId, patchHash } = setupReadyRun();
    const gh = makeGitHubStub({ statusOverride: status });
    await assert.rejects(
      () => publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl }),
      new RegExp(`HTTP ${status}`)
    );
    assert.equal(store.require(runId).status, 'ready');
    assert.equal(store.require(runId).publishedUrl, undefined);
  }
});

test('PUB-05 non-422 errors on branch creation are not swallowed into ref lookup', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  const baseStub = makeGitHubStub();
  let refGets = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    if (method === 'POST' && url.pathname.endsWith('/git/refs')) {
      return new Response('forbidden', { status: 403 });
    }
    if (method === 'GET' && url.pathname.includes('/git/ref/heads/proof')) {
      refGets++;
      return new Response('not found', { status: 404 });
    }
    return baseStub.fetchImpl(input, init);
  };
  await assert.rejects(
    () => publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl }),
    /HTTP 403/
  );
  assert.equal(refGets, 0);
});

test('PUB-01 publish refuses a cancelled run', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  store.mutate(runId, r => { r.status = 'cancelled'; r.cancelRequested = true; });
  const gh = makeGitHubStub();
  await assert.rejects(
    () => publish(runId, 'a', patchHash, { store, repo: 'owner/demo', base: 'main', gateway: 'https://gh.stub', fetchImpl: gh.fetchImpl }),
    /cancelled/i
  );
  assert.equal(gh.stats().prCount, 0);
});

test('a branch with unapproved extra changes cannot be reused even if the repaired file matches', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  const stub = makeGitHubStub();
  const fetchImpl: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (init?.method === 'POST' && path.endsWith('/git/refs')) return new Response('exists', { status: 422 });
    if (path.includes('/git/ref/heads/proof')) return Response.json({ object: { sha: 'unapproved-commit' } });
    if (path.endsWith('/git/commits/unapproved-commit')) return Response.json({ tree: { sha: 'tree-with-extra-changes' } });
    if (path.includes('/contents/booking.mjs') && String(url).includes('ref=proof')) return Response.json({ content: Buffer.from(FIXED).toString('base64') });
    return stub.fetchImpl(url, init);
  };
  await assert.rejects(publish(runId, 'a', patchHash, { store, repo: 'owner/demo', gateway: 'https://gh.stub', fetchImpl }), /different branch/i);
  assert.equal(stub.stats().prCount, 0);
});

test('a conflicting concurrent publication request is rejected instead of receiving another patch publication', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  const stub = makeGitHubStub();
  const options = { store, repo: 'owner/demo', gateway: 'https://gh.stub', fetchImpl: stub.fetchImpl };
  const first = publish(runId, 'a', patchHash, options);
  await assert.rejects(publish(runId, 'b', 'different-hash', options), /different|another|conflict/i);
  await first;
});

test('historical runs without complete publication approval cannot write to GitHub', async () => {
  const { store, runId, patchHash } = setupReadyRun();
  store.mutate(runId, run => {
    delete run.approvedCandidateId; delete run.approvedPatchHash; delete run.approvedReleaseHash;
  });
  let requests = 0;
  const fetchImpl: typeof fetch = async () => { requests++; return Response.json({}); };
  await assert.rejects(publish(runId, 'a', patchHash, { store, repo: 'owner/demo', gateway: 'https://gh.stub', fetchImpl }), /approv/i);
  assert.equal(requests, 0);
});
