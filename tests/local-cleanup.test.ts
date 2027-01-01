import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalSandbox } from '../src/platform/local';

test('a later sandbox instance can remove a prior local preview and stop its server', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fixduel-preview-'));
  const first = new LocalSandbox(root);
  const workspace = await first.create('proof-a123456789-preview');
  try {
    const url = await first.start(workspace);
    assert.equal((await fetch(url + '/health')).status, 200);
    await new LocalSandbox(root).deleteById(workspace.id);
    await assert.rejects(fetch(url + '/health'));
    await assert.rejects(new LocalSandbox(root).deleteById('../other'), /ownership|name/i);
  } finally {
    await first.destroy(workspace);
    await rm(root, { recursive: true, force: true });
  }
});
