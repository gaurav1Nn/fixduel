import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/core/store';
import { resetAuthRateLimit } from '../src/core/http';
import { GET as listRuns, POST as createRun } from '../src/app/api/runs/route';
import { GET as getRun } from '../src/app/api/runs/[id]/route';
import { POST as runAction } from '../src/app/api/runs/[id]/action/route';
import { GET as getArtifact } from '../src/app/api/artifacts/[...path]/route';
import { POST as createSession } from '../src/app/api/session/route';
import { activeJobs } from '../src/core/orchestrator';

function setupEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'proof-routes-'));
  const g = globalThis as unknown as { proofStore?: Store };
  const prevStore = g.proofStore;
  const prevDataDir = process.env.PROOF_DATA_DIR;
  const prevToken = process.env.PROOF_OWNER_TOKEN;
  const prevEnv = process.env.NODE_ENV;
  process.env.PROOF_DATA_DIR = dir;
  process.env.PROOF_OWNER_TOKEN = 'route-owner-secret';
  const store = new Store(join(dir, 'proof.sqlite'));
  g.proofStore = store;
  resetAuthRateLimit();
  const cleanup = () => {
    g.proofStore = prevStore;
    if (prevDataDir === undefined) delete process.env.PROOF_DATA_DIR; else process.env.PROOF_DATA_DIR = prevDataDir;
    if (prevToken === undefined) delete process.env.PROOF_OWNER_TOKEN; else process.env.PROOF_OWNER_TOKEN = prevToken;
    if (prevEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV; else (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
    resetAuthRateLimit();
  };
  return { dir, store, cleanup };
}

test('owner sign-in accepts the configured public origin through an internal proxy URL', async () => {
  const { cleanup } = setupEnv();
  const previous = process.env.PROOF_ORIGIN;
  process.env.PROOF_ORIGIN = 'https://demo.example';
  try {
    const response = await createSession(new Request('http://127.0.0.1:8080/api/session', {
      method: 'POST', headers: { origin: 'https://demo.example' }, body: JSON.stringify({ token: 'route-owner-secret' }),
    }));
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie')!, /; Secure/);
  } finally {
    if (previous === undefined) delete process.env.PROOF_ORIGIN; else process.env.PROOF_ORIGIN = previous;
    cleanup();
  }
});

test('public run APIs omit private destinations, approval state and worker identifiers', async () => {
  const { store, cleanup } = setupEnv();
  try {
    const run = store.create({ title: 'Public example', report: 'Synthetic report', fixture: 'booking', isPublic: true });
    store.mutate(run.id, r => {
      r.publicationTarget = { repo: 'owner/private-project', base: 'internal-branch' };
      r.approvedRepo = 'owner/private-project';
      r.resources = ['private-worker-name']; r.cleanupPending = ['private-worker-name'];
      r.candidates[0].resource = 'private-worker-name';
    });
    const list = await listRuns(new Request('https://proof.example/api/runs')).text();
    const detail = await getRun(new Request(`https://proof.example/api/runs/${run.id}`), { params: Promise.resolve({id: run.id}) });
    for (const value of [list, await detail.text()]) {
      assert.ok(!value.includes('private-project'));
      assert.ok(!value.includes('private-worker-name'));
      assert.ok(!value.includes('internal-branch'));
      assert.ok(value.includes('Public example'));
    }
  } finally { cleanup(); }
});

test('a new run stays unqueued while a cancelled job is still cleaning up', async () => {
  const { store, cleanup } = setupEnv();
  const previous = new AbortController();
  activeJobs().set('finishing-job', previous);
  try {
    const run = store.create({title:'Next run',report:'Bug',fixture:'booking'});
    store.approve(run.id, run.criteria);
    const response = await runAction(new Request(`https://proof.example/api/runs/${run.id}/action`, {
      method:'POST', headers:{authorization:'Bearer route-owner-secret'}, body:JSON.stringify({action:'start'}),
    }), {params:Promise.resolve({id:run.id})});
    assert.equal(response.status, 400);
    assert.equal(store.require(run.id).status, 'awaiting_approval');
  } finally { activeJobs().delete('finishing-job'); cleanup(); }
});

test('DEMO-02 visitor calling mutating actions receives 401 and nothing changes', async () => {
  const { store, cleanup } = setupEnv();
  try {
    const run = store.create({ title: 'Test', report: 'Bug', fixture: 'booking' });
    const createRes = await createRun(new Request('https://proof.example/api/runs', {
      method: 'POST',
      body: JSON.stringify({ title: 'X', report: 'Y', fixture: 'booking' }),
    }));
    assert.equal(createRes.status, 401);
    assert.equal(store.all().length, 1);

    for (const action of ['approve', 'start', 'cancel', 'select', 'publish']) {
      const r = await runAction(
        new Request(`https://proof.example/api/runs/${run.id}/action`, {
          method: 'POST',
          body: JSON.stringify({ action, criteria: run.criteria, candidate: 'a', hash: 'h' }),
        }),
        { params: Promise.resolve({ id: run.id }) }
      );
      assert.equal(r.status, 401, action);
    }
    assert.equal(store.require(run.id).status, 'awaiting_approval');
    assert.equal(store.require(run.id).cancelRequested, false);
  } finally {
    cleanup();
  }
});

test('DEMO-04 visitor can list and read only runs marked public and their artifacts', async () => {
  const { dir, store, cleanup } = setupEnv();
  try {
    const priv = store.create({ title: 'Private run', report: 'Secret', fixture: 'booking', isPublic: false });
    const pub = store.create({ title: 'Public run', report: 'Demo', fixture: 'booking', isPublic: true });
    mkdirSync(join(dir, 'artifacts', priv.id), { recursive: true });
    mkdirSync(join(dir, 'artifacts', pub.id), { recursive: true });
    writeFileSync(join(dir, 'artifacts', priv.id, 'baseline.json'), '{"secret":true}');
    writeFileSync(join(dir, 'artifacts', pub.id, 'baseline.json'), '{"public":true}');

    const visitorList = await listRuns(new Request('https://proof.example/api/runs')).json() as Array<{ id: string }>;
    assert.deepEqual(visitorList.map(r => r.id), [pub.id]);

    const ownerList = await listRuns(new Request('https://proof.example/api/runs', {
      headers: { authorization: 'Bearer route-owner-secret' },
    })).json() as Array<{ id: string }>;
    assert.equal(ownerList.length, 2);

    const privDetail = await getRun(new Request(`https://proof.example/api/runs/${priv.id}`), { params: Promise.resolve({ id: priv.id }) });
    assert.equal(privDetail.status, 404);
    const pubDetail = await getRun(new Request(`https://proof.example/api/runs/${pub.id}`), { params: Promise.resolve({ id: pub.id }) });
    assert.equal(pubDetail.status, 200);

    const privArt = await getArtifact(new Request(`https://proof.example/api/artifacts/${priv.id}/baseline.json`), { params: Promise.resolve({ path: [priv.id, 'baseline.json'] }) });
    assert.equal(privArt.status, 404);
    const pubArt = await getArtifact(new Request(`https://proof.example/api/artifacts/${pub.id}/baseline.json`), { params: Promise.resolve({ path: [pub.id, 'baseline.json'] }) });
    assert.equal(pubArt.status, 200);
  } finally {
    cleanup();
  }
});

test('DEMO-05 artifact traversal, unknown filename and bad run ID return 404', async () => {
  const { store, cleanup } = setupEnv();
  try {
    const pub = store.create({ title: 'Public', report: 'Demo', fixture: 'booking', isPublic: true });
    const badPaths = [
      ['..', 'proof.sqlite'],
      [pub.id, '..', 'secret.txt'],
      [pub.id, 'unknown.txt'],
      ['not-a-uuid', 'baseline.json'],
    ];
    for (const path of badPaths) {
      const r = await getArtifact(new Request('https://proof.example/api/artifacts/x'), { params: Promise.resolve({ path }) });
      assert.equal(r.status, 404, path.join('/'));
    }
  } finally {
    cleanup();
  }
});

test('DEMO-08 rapid wrong owner tokens hit 429 rate limit', async () => {
  const { cleanup } = setupEnv();
  try {
    for (let i = 0; i < 5; i++) {
      const r = await createSession(new Request('https://proof.example/api/session', {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ token: `wrong-${i}` }),
      }));
      assert.equal(r.status, 401);
    }
    const blocked = await createSession(new Request('https://proof.example/api/session', {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ token: 'route-owner-secret' }),
    }));
    assert.equal(blocked.status, 429);
  } finally {
    cleanup();
  }
});

test('SEC-06 start route refuses local backend in production', async () => {
  const { store, cleanup } = setupEnv();
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    const run = store.create({ title: 'Prod local', report: 'Should block', fixture: 'booking' });
    store.approve(run.id, run.criteria);
    const res = await runAction(
      new Request(`https://proof.example/api/runs/${run.id}/action`, {
        method: 'POST',
        headers: { authorization: 'Bearer route-owner-secret' },
        body: JSON.stringify({ action: 'start' }),
      }),
      { params: Promise.resolve({ id: run.id }) }
    );
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /local execution backend is disabled/i);
    assert.equal(store.require(run.id).status, 'awaiting_approval');
  } finally {
    cleanup();
  }
});

test('RUN-17 two rapid start requests through the route only allow one run to queue', async () => {
  const { store, cleanup } = setupEnv();
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    const run = store.create({ title: 'Double click', report: 'Bug', fixture: 'booking' });
    store.approve(run.id, run.criteria);
    // Allow local backend in this test only, and cancel immediately so no worker stays running.
    const prevAllow = process.env.PROOF_ALLOW_LOCAL_IN_PROD;
    process.env.PROOF_ALLOW_LOCAL_IN_PROD = '1';
    try {
      const [r1, r2] = await Promise.all([
        runAction(
          new Request(`https://proof.example/api/runs/${run.id}/action`, {
            method: 'POST',
            headers: { authorization: 'Bearer route-owner-secret' },
            body: JSON.stringify({ action: 'start' }),
          }),
          { params: Promise.resolve({ id: run.id }) }
        ),
        runAction(
          new Request(`https://proof.example/api/runs/${run.id}/action`, {
            method: 'POST',
            headers: { authorization: 'Bearer route-owner-secret' },
            body: JSON.stringify({ action: 'start' }),
          }),
          { params: Promise.resolve({ id: run.id }) }
        ),
      ]);
      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, [200, 400]);
      // Clean up the queued run immediately.
      await runAction(
        new Request(`https://proof.example/api/runs/${run.id}/action`, {
          method: 'POST',
          headers: { authorization: 'Bearer route-owner-secret' },
          body: JSON.stringify({ action: 'cancel' }),
        }),
        { params: Promise.resolve({ id: run.id }) }
      );
    } finally {
      if (prevAllow === undefined) delete process.env.PROOF_ALLOW_LOCAL_IN_PROD;
      else process.env.PROOF_ALLOW_LOCAL_IN_PROD = prevAllow;
    }
  } finally {
    cleanup();
  }
});

test('DEMO-01 session sets Secure cookie behind x-forwarded-proto HTTPS proxy', async () => {
  const { cleanup } = setupEnv();
  try {
    const res = await createSession(new Request('http://127.0.0.1:3100/api/session', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': '198.51.100.7' },
      body: JSON.stringify({ token: 'route-owner-secret' }),
    }));
    assert.equal(res.status, 200);
    const cookie = res.headers.get('set-cookie') || '';
    assert.match(cookie, /;\s*Secure\b/i);
    assert.match(cookie, /;\s*HttpOnly\b/i);
  } finally {
    cleanup();
  }
});

test('PUB-04 publish route rejects mismatched destination repo and locks selection after publish', async () => {
  const { store, cleanup } = setupEnv();
  const prevRepo = process.env.PROOF_GITHUB_REPO;
  const prevBase = process.env.PROOF_GITHUB_BASE;
  process.env.PROOF_GITHUB_REPO = 'owner/actual-repo';
  process.env.PROOF_GITHUB_BASE = 'main';
  try {
    const run = store.create({ title: 'Publish guard', report: 'Bug', fixture: 'booking' });
    store.approve(run.id, run.criteria);
    store.queue(run.id);
    store.transition(run.id, 'baseline');
    store.transition(run.id, 'repairing');
    store.transition(run.id, 'evaluating');
    store.mutate(run.id, r => {
      r.candidates[0].status = 'passed';
      r.candidates[0].patchHash = 'h1';
      r.candidates[0].evaluatedPatchHash = 'h1';
      r.candidates[1].status = 'passed';
      r.selectedCandidate = 'a';
    });
    store.transition(run.id, 'ready');

    const badDest = await runAction(
      new Request(`https://proof.example/api/runs/${run.id}/action`, {
        method: 'POST',
        headers: { authorization: 'Bearer route-owner-secret' },
        body: JSON.stringify({ action: 'publish', candidate: 'a', hash: 'h1', approveDestination: true, repo: 'owner/stale-repo', base: 'main' }),
      }),
      { params: Promise.resolve({ id: run.id }) }
    );
    assert.equal(badDest.status, 400);
    assert.match((await badDest.json()).error, /destination repository changed/i);

    store.transition(run.id, 'published');
    const reselect = await runAction(
      new Request(`https://proof.example/api/runs/${run.id}/action`, {
        method: 'POST',
        headers: { authorization: 'Bearer route-owner-secret' },
        body: JSON.stringify({ action: 'select', candidate: 'b' }),
      }),
      { params: Promise.resolve({ id: run.id }) }
    );
    assert.equal(reselect.status, 400);
    assert.equal(store.require(run.id).selectedCandidate, 'a');
  } finally {
    if (prevRepo === undefined) delete process.env.PROOF_GITHUB_REPO; else process.env.PROOF_GITHUB_REPO = prevRepo;
    if (prevBase === undefined) delete process.env.PROOF_GITHUB_BASE; else process.env.PROOF_GITHUB_BASE = prevBase;
    cleanup();
  }
});

test('public evidence JSON hides private paths from visitors but not from the owner', async () => {
  const { dir, store, cleanup } = setupEnv();
  try {
    const run = store.create({ title: 'Public', report: 'Demo', fixture: 'booking', isPublic: true });
    mkdirSync(join(dir, 'artifacts', run.id), { recursive: true });
    const saved = { passed: false, checks: [{ id: 'browser', passed: false, detail: 'ENOENT /Users/someone/project/trace "quoted"' }], infrastructureError: 'Missing /home/someone/app/file.js' };
    for (const file of ['baseline.json', 'candidate-a.json']) {
      writeFileSync(join(dir, 'artifacts', run.id, file), JSON.stringify(saved));
      const get = (headers?: Record<string, string>) => getArtifact(new Request('https://proof.example/api/artifacts/x', { headers }), { params: Promise.resolve({ path: [run.id, file] }) });
      const visitor = await get();
      assert.equal(visitor.status, 200);
      const text = await visitor.text();
      assert.ok(!text.includes('someone'), text);
      assert.equal(JSON.parse(text).checks[0].id, 'browser');
      assert.deepEqual(await (await get({ authorization: 'Bearer route-owner-secret' })).json(), saved);
    }
  } finally { cleanup(); }
});
