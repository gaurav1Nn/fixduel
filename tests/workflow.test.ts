import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../src/core/store';
import { executeRun, cleanupPendingResources } from '../src/core/orchestrator';
import { LocalSandbox } from '../src/platform/local';

test('a complete local workflow reproduces, repairs, verifies, previews and cleans up using real browser evidence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fixduel-workflow-'));
  const store = new Store(join(directory, 'proof.sqlite'));
  try {
    const run = store.create({title:'Workflow regression',report:'Two people book the last seat.',fixture:'booking'});
    store.mutate(run.id, value => { value.backend = 'local'; });
    store.approve(run.id, run.criteria); store.queue(run.id);
    await executeRun(run.id, store, new AbortController(), {
      dataDir: directory,
      // This is a labelled scripted repair. All execution and verdicts use real services and browsers.
      repairFn: async ({source}) => ({
        files: [{path:'booking.mjs',content:source
          .replace('await new Promise(resolve => setTimeout(resolve, 45));', '')
          .replace('if (existing) return { status: 200, booking: existing };', "if (existing) return existing.user === user ? { status: 200, booking: existing } : { status: 409, error: 'Key belongs to another user' };")}],
        summary:'Scripted integration fixture with atomic reservation and owner-bound replay keys.', model:'Scripted test fixture',
      }),
    });
    const after = store.require(run.id);
    assert.equal(after.status, 'ready', after.error);
    assert.equal(after.baseline?.passed, false);
    assert.equal(after.baseline?.browserRace?.active, 2);
    assert.equal(after.identicalPatches, true);
    for (const candidate of after.candidates) {
      assert.equal(candidate.status, 'passed', candidate.error);
      assert.equal(candidate.evaluation?.browserRace?.active, 1);
      assert.equal(candidate.patchHash, candidate.evaluatedPatchHash);
      assert.ok(candidate.releaseHash);
      assert.ok((await readFile(join(directory,'artifacts',run.id,`candidate-${candidate.id}.patch`),'utf8')).includes('booking.mjs'));
    }
    const preview = after.candidates.find(candidate => candidate.id === after.selectedCandidate)?.previewUrl;
    assert.ok(preview);
    assert.equal((await fetch(preview + '/health')).status, 200);
    const cleanup = await cleanupPendingResources(store,'local',() => new LocalSandbox(join(directory,'workspaces')));
    assert.equal(cleanup.failed.length, 0);
    assert.equal(store.require(run.id).cleanupPending.length, 0);
    await assert.rejects(fetch(preview + '/health'));
  } finally {
    await cleanupPendingResources(store,'local',() => new LocalSandbox(join(directory,'workspaces')));
    store.close(); await rm(directory,{recursive:true,force:true});
  }
});
