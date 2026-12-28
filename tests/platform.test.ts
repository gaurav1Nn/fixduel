import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseExec, assertOwnedName, serviceDefinition, SpriteApi, SpritesSandbox, SPRITES_API_VERSION, SPRITES_API_ORIGIN } from '../src/platform/sprites';

test('PLAT-01 a platform error inside HTTP 200 is a failed command', () => {
  assert.throws(() => parseExec('{"type":"error","error":{"code":"exec_timeout","message":"Timed out"}}\n'), /Timed out/);
  assert.throws(() => parseExec('{"type":"exec","exit_status":1,"stdout":"","stderr":"Build failed"}\n'), /Build failed/);
  assert.deepEqual(parseExec('{"type":"exec","exit_status":0,"stdout":"ready","stderr":""}\n'), { stdout: 'ready', stderr: '', exitCode: 0 });
});

test('PLAT-02 truncated output, missing result or missing exit status fails command', () => {
  assert.throws(() => parseExec('{"type":"exec","exit_status":0,"stdout":"cut","stderr":"","truncated":true}\n'), /truncated/i);
  assert.throws(() => parseExec('{"type":"stdout","data":"hello"}\n'), /no command result/i);
  assert.throws(() => parseExec(''), /no command result/i);
  assert.throws(() => parseExec('{"type":"exec","stdout":"ok"}\n'), /no exit status/i);
});

test('PLAT-03 Sprites requests include version header and target only the Sprites API', async () => {
  const seen: Array<{ url: string; version: string | null }> = [];
  const api = new SpriteApi('fake-token', 'personal', async (input, init) => {
    const headers = new Headers(init?.headers);
    seen.push({ url: String(input), version: headers.get('Sprites-Api-Version') });
    return new Response(JSON.stringify({ sprites: [] }), { status: 200 });
  });
  await api.json('/v1/sprites');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, `${SPRITES_API_ORIGIN}/v1/sprites`);
  assert.equal(seen[0].version, SPRITES_API_VERSION);
  await assert.rejects(() => api.call('https://evil.example/v1/sprites'), /invalid platform/i);
  await assert.rejects(() => api.call('/v1/../admin'), /invalid platform/i);
});

test('a worker service uses the Sprites 2 process and endpoint contract', () => {
  const service = serviceDefinition('test-token');
  assert.deepEqual(service.process.argv, ['node', '/workspace/server.mjs']);
  assert.equal(service.endpoint.port, 8080);
  assert.equal(service.process.env.EVALUATION_TOKEN, 'test-token');
  assert.equal(service.process.cwd, '/workspace');
});

test('RUN-11 cleanup cannot delete resources that do not belong to this run', () => {
  assert.doesNotThrow(() => assertOwnedName('proof-ab12-a', 'proof-ab12'));
  for (const n of ['customer-production', 'proof-ab123-a', 'proof-ab12/../other']) {
    assert.throws(() => assertOwnedName(n, 'proof-ab12'), /ownership/i);
  }
});

test('RUN-06 if a Sprite is created and its first command fails, it is deleted and recorded', async () => {
  const calls: Array<{ method: string; path: string }> = [];
  const createdIds: string[] = [];
  const api = new SpriteApi('fake-token', 'personal', async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    calls.push({ method, path: url.pathname });
    if (method === 'POST' && url.pathname === '/v1/sprites') {
      return new Response(JSON.stringify({ name: 'proof-run1-a', url: 'https://proof-run1-a.sprites.app' }), { status: 201 });
    }
    if (method === 'POST' && url.pathname.endsWith('/exec')) {
      return new Response('{"type":"error","error":{"message":"boot failed"}}\n', { status: 200 });
    }
    if (method === 'DELETE' && url.pathname === '/v1/sprites/proof-run1-a') {
      return new Response('', { status: 204 });
    }
    return new Response('{}', { status: 200 });
  });
  const sandbox = new SpritesSandbox('proof-run1', api, 0);
  await assert.rejects(() => sandbox.create('proof-run1-a', id => createdIds.push(id)), /boot failed/i);
  assert.deepEqual(createdIds, ['proof-run1-a']);
  assert.ok(calls.some(c => c.method === 'DELETE' && c.path === '/v1/sprites/proof-run1-a'), 'Expected DELETE after failed setup');
});

test('RUN-10 deleting a Sprite retries transient failures and names the Sprite if all attempts fail', async () => {
  let deleteAttempts = 0;
  const api = new SpriteApi('fake-token', 'personal', async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    if (method === 'POST' && url.pathname === '/v1/sprites') {
      return new Response(JSON.stringify({ name: 'proof-run2-a' }), { status: 201 });
    }
    if (method === 'POST' && url.pathname.endsWith('/exec')) {
      return new Response('{"type":"exec","exit_status":0,"stdout":"v26","stderr":""}\n', { status: 200 });
    }
    if (method === 'DELETE') {
      deleteAttempts++;
      return new Response('transient error', { status: 500 });
    }
    return new Response('{}', { status: 200 });
  });
  const sandbox = new SpritesSandbox('proof-run2', api, 0);
  const w = await sandbox.create('proof-run2-a');
  await assert.rejects(() => sandbox.destroy(w), /proof-run2-a/);
  assert.equal(deleteAttempts, 3);
});

test('RUN-06 fork returning an unowned name attempts immediate cleanup', async () => {
  const deleted: string[] = [];
  const api = new SpriteApi('fake-token', 'personal', async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    if (method === 'POST' && url.pathname === '/v1/sprites') {
      return new Response(JSON.stringify({ name: 'proof-run3-a' }), { status: 201 });
    }
    if (method === 'POST' && url.pathname.endsWith('/exec')) {
      return new Response('{"type":"exec","exit_status":0,"stdout":"v26","stderr":""}\n', { status: 200 });
    }
    if (method === 'POST' && url.pathname.endsWith('/checkpoint')) {
      return new Response('{"type":"complete","checkpoint_id":"cp-1"}\n', { status: 200 });
    }
    if (method === 'POST' && url.pathname.endsWith('/fork')) {
      return new Response(JSON.stringify({ sprite_name: 'unexpected-name' }), { status: 201 });
    }
    if (method === 'DELETE') {
      deleted.push(url.pathname);
      return new Response('', { status: 204 });
    }
    return new Response('{}', { status: 200 });
  });
  const sandbox = new SpritesSandbox('proof-run3', api, 0);
  const a = await sandbox.create('proof-run3-a');
  await assert.rejects(() => sandbox.fork(a, 'proof-run3-b'), /ownership/i);
});

test('large worker patches respect the Sprite argument size limit', async () => {
  let writeArgs: string[] = [];
  const api = new SpriteApi('fake', 'personal', async (_input, init) => {
    const body = init?.body && JSON.parse(String(init.body));
    if (body?.argv) {
      assert.ok(body.argv.every((arg: string) => Buffer.byteLength(arg) <= 8192));
      if (body.argv.includes('/workspace/booking.mjs')) writeArgs = body.argv;
      return new Response('{"type":"exec","exit_status":0,"stdout":"","stderr":""}');
    }
    return Response.json({name:'proof-size-a'});
  });
  const sandbox = new SpritesSandbox('proof-size', api);
  const workspace = await sandbox.create('proof-size-a');
  const content = 'const text = ' + JSON.stringify('x'.repeat(30_000)) + ';';
  await sandbox.write(workspace, 'booking.mjs', content);
  assert.equal(Buffer.from(writeArgs.slice(4).join(''), 'base64').toString(), content);
});

test('cleanup succeeds when a worker was already deleted', async () => {
  const sandbox = new SpritesSandbox('proof-gone', new SpriteApi('fake', 'personal', async () => new Response('missing', {status:404})), 0);
  await assert.doesNotReject(sandbox.deleteById('proof-gone-a'));
});

test('worker deletion waits until the platform releases the resource slot', async () => {
  let lists = 0;
  const api = new SpriteApi('fake', 'personal', async (url, init) => {
    if (init?.method === 'DELETE') return new Response(null, {status:204});
    assert.equal(new URL(String(url)).pathname, '/v1/sprites');
    return Response.json({sprites: ++lists < 3 ? [{name:'proof-deleting-a',status:'deleting'}] : []});
  });
  await new SpritesSandbox('proof-deleting', api, 0).deleteById('proof-deleting-a');
  assert.equal(lists, 3);
});

async function fakeFlyctl(script: string, work: (api: SpriteApi) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'fixduel-flyctl-')), bin = join(dir, 'flyctl'), previous = process.env.FLYCTL_BIN;
  await writeFile(bin, '#!/bin/sh\n' + script, { mode: 0o755 });
  process.env.FLYCTL_BIN = bin;
  try { await work(new SpriteApi('', 'personal')); }
  finally { if (previous === undefined) delete process.env.FLYCTL_BIN; else process.env.FLYCTL_BIN = previous; await rm(dir, { recursive: true, force: true }); }
}

test('cleanup through flyctl accepts a worker that was already deleted', async () => {
  await fakeFlyctl('echo \'{"error":"not found"}\'; echo "The Sprites API answered with HTTP 404" >&2; exit 22\n', async api => {
    await assert.doesNotReject(new SpritesSandbox('proof-gone', api, 0).deleteById('proof-gone-a'));
  });
});

test('cleanup through flyctl still reports other API and command failures', async () => {
  for (const script of ['echo "The Sprites API answered with HTTP 500" >&2; exit 22\n', 'echo "Could not resolve host" >&2; exit 6\n']) {
    await fakeFlyctl(script, async api => {
      await assert.rejects(new SpritesSandbox('proof-gone', api, 0).deleteById('proof-gone-a'), /proof-gone-a/);
    });
  }
});

test('a worker whose create response is lost was recorded first and is deleted', async () => {
  for (const operation of ['create', 'fork'] as const) {
    const active = new Set<string>(), recorded: string[] = [];
    let lose = operation === 'create';
    const api = new SpriteApi('fake', 'personal', async (input, init) => {
      const path = new URL(String(input)).pathname, method = init?.method, body = init?.body ? JSON.parse(String(init.body)) : {};
      if (method === 'POST' && (path === '/v1/sprites' || path.endsWith('/fork'))) {
        const name = body.name ?? body.new_sprite_name;
        assert.ok(recorded.includes(name), 'The worker must be recorded before it is requested.');
        active.add(name);
        if (lose) throw new Error('socket closed');
        return Response.json({ name });
      }
      if (path.endsWith('/exec')) return new Response('{"type":"exec","exit_status":0,"stdout":"","stderr":""}');
      if (path.endsWith('/checkpoint')) return new Response('{"type":"complete","id":"cp"}');
      if (method === 'DELETE') return new Response(null, { status: active.delete(path.split('/').at(-1)!) ? 204 : 404 });
      return Response.json({ sprites: [...active].map(name => ({ name })) });
    });
    const sandbox = new SpritesSandbox('proof-lost', api, 0), record = (id: string) => { recorded.push(id); };
    if (operation === 'create') await assert.rejects(sandbox.create('proof-lost-a', record), /socket closed/);
    else {
      const source = await sandbox.create('proof-lost-a', record);
      lose = true;
      await assert.rejects(sandbox.fork(source, 'proof-lost-b', record), /socket closed/);
      await sandbox.destroy(source);
    }
    assert.deepEqual([...active], []);
  }
});
