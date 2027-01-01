import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repair } from '../src/agent/repair';
import { buildSafeEnv } from '../src/core/process';

test('SEC-02 Codex does not receive secret environment variables', async () => {
  const canaryOwner = 'CANARY_OWNER_DO_NOT_LEAK';
  const canarySprite = 'CANARY_SPRITE_DO_NOT_LEAK';
  const canaryModel = 'CANARY_MODEL_DO_NOT_LEAK';
  const env = buildSafeEnv({}, {
    PATH: '/usr/bin',
    HOME: '/tmp/home',
    PROOF_OWNER_TOKEN: canaryOwner,
    SPRITE_TOKEN: canarySprite,
    PROOF_MODEL_API_KEY: canaryModel,
    GITHUB_TOKEN: 'ghp_CANARYSECRET',
  });
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.HOME, '/tmp/home');
  assert.equal(env.PROOF_OWNER_TOKEN, undefined);
  assert.equal(env.SPRITE_TOKEN, undefined);
  assert.equal(env.PROOF_MODEL_API_KEY, undefined);
  assert.equal(env.GITHUB_TOKEN, undefined);

  const dir = await mkdtemp(join(tmpdir(), 'proof-sec02-'));
  const prevOwner = process.env.PROOF_OWNER_TOKEN;
  const prevSprite = process.env.SPRITE_TOKEN;
  process.env.PROOF_OWNER_TOKEN = canaryOwner;
  process.env.SPRITE_TOKEN = canarySprite;
  let capturedEnv: NodeJS.ProcessEnv | undefined;
  try {
    await repair(
      {
        source: 'export class BookingService {}',
        report: 'race bug',
        criteria: ['one booking'],
        strategy: 'minimal',
        directory: dir,
        signal: new AbortController().signal,
        provider: 'codex',
      },
      {
        runCommand: async (_bin, args, opts) => {
          capturedEnv = opts?.env;
          const outIdx = args.indexOf('--output-last-message');
          await writeFile(args[outIdx + 1], JSON.stringify({
            summary: 'Fixed atomicity',
            files: [{ path: 'booking.mjs', content: 'export class BookingService {}' }],
          }));
          return { stdout: '{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":5}}\n', stderr: '', code: 0 };
        },
      }
    );
    assert.ok(capturedEnv);
    assert.equal(capturedEnv!.PROOF_OWNER_TOKEN, undefined);
    assert.equal(capturedEnv!.SPRITE_TOKEN, undefined);
  } finally {
    if (prevOwner === undefined) delete process.env.PROOF_OWNER_TOKEN; else process.env.PROOF_OWNER_TOKEN = prevOwner;
    if (prevSprite === undefined) delete process.env.SPRITE_TOKEN; else process.env.SPRITE_TOKEN = prevSprite;
    await rm(dir, { recursive: true, force: true });
  }
});

test('PLAT-07 invalid JSON, missing summary, extra field, extra file and HTTP error fail cleanly', async () => {
  const prevUrl = process.env.PROOF_MODEL_URL;
  process.env.PROOF_MODEL_URL = 'https://model.stub/v1/chat/completions';
  const dir = await mkdtemp(join(tmpdir(), 'proof-plat07-'));
  const baseInput = {
    source: 'export class BookingService {}',
    report: 'race bug',
    criteria: ['one booking'],
    strategy: 'minimal',
    directory: dir,
    signal: new AbortController().signal,
    provider: 'connector' as const,
  };
  try {
    const cases: Array<{ name: string; fetchImpl: typeof fetch; pattern: RegExp }> = [
      {
        name: 'invalid JSON content',
        fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'not-json{' } }] }), { status: 200 }),
        pattern: /not valid JSON/i,
      },
      {
        name: 'blank summary',
        fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: '   ', files: [{ path: 'booking.mjs', content: 'ok' }] }) } }] }), { status: 200 }),
        pattern: /summary/i,
      },
      {
        name: 'extra field',
        fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: 'ok', extra: true, files: [{ path: 'booking.mjs', content: 'ok' }] }) } }] }), { status: 200 }),
        pattern: /unexpected fields/i,
      },
      {
        name: 'extra disallowed file',
        fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: 'ok', files: [{ path: 'booking.mjs', content: 'ok' }, { path: 'server.mjs', content: 'bad' }] }) } }] }), { status: 200 }),
        pattern: /allowed|path/i,
      },
      {
        name: 'HTTP 500 error',
        fetchImpl: async () => new Response('boom', { status: 500 }),
        pattern: /HTTP 500/,
      },
    ];
    for (const c of cases) {
      await assert.rejects(() => repair(baseInput, { fetchImpl: c.fetchImpl }), c.pattern, c.name);
    }
  } finally {
    if (prevUrl === undefined) delete process.env.PROOF_MODEL_URL; else process.env.PROOF_MODEL_URL = prevUrl;
    await rm(dir, { recursive: true, force: true });
  }
});

test('PLAT-08 model connector exceeding time limit fails with timeout error', async () => {
  const prevUrl = process.env.PROOF_MODEL_URL;
  process.env.PROOF_MODEL_URL = 'https://model.stub/v1/chat/completions';
  const dir = await mkdtemp(join(tmpdir(), 'proof-plat08-'));
  try {
    await assert.rejects(
      () => repair(
        {
          source: 'export class BookingService {}',
          report: 'race bug',
          criteria: ['one booking'],
          strategy: 'minimal',
          directory: dir,
          signal: new AbortController().signal,
          provider: 'connector',
        },
        {
          timeoutMs: 40,
          fetchImpl: (_input, init) => new Promise((_res, rej) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('The operation timed out.');
              err.name = 'TimeoutError';
              rej(err);
            });
          }),
        }
      ),
      /time limit|timed out/i
    );
  } finally {
    if (prevUrl === undefined) delete process.env.PROOF_MODEL_URL; else process.env.PROOF_MODEL_URL = prevUrl;
    await rm(dir, { recursive: true, force: true });
  }
});

test('Codex usage includes every completed turn and rejects missing usage', async () => {
  const directory = await mkdtemp(join(tmpdir(),'fixduel-usage-'));
  const input = {source:'source',report:'Bug',criteria:['Rule'],strategy:'minimal',directory,signal:new AbortController().signal,provider:'codex' as const};
  const runCommand = (events: string): typeof import('../src/core/process').command => async (_binary,args) => {
    await writeFile(args[args.indexOf('--output-last-message') + 1],JSON.stringify({summary:'Fix',files:[{path:'booking.mjs',content:'fixed'}]}));
    return {stdout:events,stderr:'',code:0};
  };
  try {
    const events = [{type:'turn.completed',usage:{input_tokens:10,output_tokens:5}},{type:'turn.completed',usage:{input_tokens:20,output_tokens:5}}].map(event=>JSON.stringify(event)).join('\n');
    assert.equal((await repair(input,{runCommand:runCommand(events)})).tokens,40);
    await assert.rejects(repair(input,{runCommand:runCommand('')}),/usage/i);
  } finally { await rm(directory,{recursive:true,force:true}); }
});
