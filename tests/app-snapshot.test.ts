import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { stageApp } from '../src/repository/app-snapshot';
import { git } from '../src/repository/workspace';

const payment = 'apps/customer/tests/hooks/use-platform-payment-flow.test.tsx';
const wallet = 'packages/ui/src/wallet.tsx';

async function fixture(t: TestContext) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'app-snapshot-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'checkout'), dest = join(base, 'stage');
  const signal = new AbortController().signal;
  await mkdir(root);
  await git(root, ['init', '-q']);
  async function put(path: string, content: string | Buffer) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  await put('.gitignore', 'node_modules/\n');
  await put(payment, 'fee ₹199\n');
  await mkdir(join(root, 'node_modules'));
  async function commit() {
    await git(root, ['add', '.']);
    await git(root, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'snapshot']);
    return (await git(root, ['rev-parse', 'HEAD'])).trim();
  }
  return { root, dest, signal, put, commit };
}

test('local checks see the pinned code, Swift fixtures, generated contract and workspace imports', async t => {
  const { root, dest, signal, put, commit } = await fixture(t);
  const sources = [
    'apps/customer/jest.config.js', 'apps/customer/babel.config.js',
    'apps/customer/tests/screens/bill-summary.test.tsx', 'apps/customer/tests/mocks/asset-registry.js',
    'apps/customer/tests/support/platform-operation-names.ts', 'apps/customer/lib/platform/payment.ts',
    'apps/customer/plugins/notification-service/NotificationService.swift',
    'apps/customer/tests/native/notification-service/main.swift', 'packages/ui/package.json',
    'packages/convex/package.json', 'packages/convex/convex/_generated/api.js',
    'packages/convex/src/constants.ts', 'packages/convex/tests/backend/localBackend.mjs',
    'packages/convex/tests/backend/runGapFill30Concurrency.mjs', 'packages/convex/tests/backend/fixtures/gapFill30.ts',
  ];
  const excluded = [
    'apps/customer/.env', 'apps/customer/app.json', 'apps/customer/google-services.json',
    'apps/customer/lib/credentials.ts', 'apps/customer/lib/.env.local.ts',
    'apps/customer/assets/payment.png', 'apps/partner/lib/pay.ts', 'apps/customer/tests/hooks/other.test.ts',
    'packages/convex/convex/keys.pem', 'packages/convex/src/private.json', 'packages/convex/.env.local',
    'packages/convex/tests/backend/unrelated.mjs', 'packages/admin/src/admin.ts',
  ];
  for (const path of [...sources, ...excluded]) await put(path, 'fixture');
  const contract = 'packages/platform-customer-api/src/generated/contract.json';
  const content = JSON.stringify('a'.repeat(4_900_000));
  await put(contract, content);
  const parser = 'packages/convex/convex/firebaseCloudMessaging.ts';
  await put(parser, 'const marker = /-----BEGIN PRIVATE KEY-----/;');
  await put(wallet, 'pinned');
  const revision = await commit();
  await put(wallet, 'later commit');
  await commit();
  await put(payment, 'dirty');
  await put('apps/customer/lib/untracked.ts', 'untracked');
  await put('node_modules/jest/bin/jest.js', 'installed');
  await put('node_modules/@types/react/index.d.ts', 'types');
  await put('packages/convex/node_modules/react/index.js', 'local');
  await mkdir(join(root, 'node_modules/@snape'));
  await symlink(join(root, 'packages/ui'), join(root, 'node_modules/@snape/ui'));
  await symlink(join(root, 'apps/customer'), join(root, 'node_modules/customer'));
  await stageApp(root, revision, dest, signal);
  for (const path of sources) assert.equal(await readFile(join(dest, path), 'utf8'), 'fixture');
  for (const path of [...excluded, '.git', 'node_modules/customer', 'apps/customer/lib/untracked.ts']) {
    assert.equal(existsSync(join(dest, path)), false, path);
  }
  assert.equal(await readFile(join(dest, contract), 'utf8'), content);
  assert.equal(await readFile(join(dest, parser), 'utf8'), 'const marker = /-----BEGIN PRIVATE KEY-----/;');
  assert.equal(await readFile(join(dest, payment), 'utf8'), 'fee ₹199\n');
  assert.equal(await readFile(join(dest, 'node_modules/@snape/ui/src/wallet.tsx'), 'utf8'), 'pinned');
  for (const path of ['node_modules/jest', 'node_modules/@types/react', 'packages/convex/node_modules/react']) {
    assert.equal(await realpath(join(dest, path)), join(root, path));
  }
  assert.equal(await readFile(join(root, payment), 'utf8'), 'dirty');
});

test('refuses unsafe source names, links, binary data and credentials without leaving partial work', async t => {
  for (const kind of ['path', 'symlink', 'binary', 'secret', 'pem']) {
    const { root, dest, signal, put, commit } = await fixture(t);
    if (kind === 'path') await put('apps/customer/lib/bad\\name.ts', 'unsafe');
    if (kind === 'symlink') await symlink('/nonexistent', join(root, 'apps/customer/tests/screens'), 'dir');
    if (kind === 'binary') await put(wallet, Buffer.from([0, 1, 2, 255]));
    if (kind === 'secret') await put(wallet, 'github_pat_' + 'a'.repeat(40));
    if (kind === 'pem') await put(wallet, '-----BEGIN PRIVATE KEY-----\\n' + 'a'.repeat(64) + '\\n-----END PRIVATE KEY-----');
    const revision = await commit();
    await assert.rejects(stageApp(root, revision, dest, signal), /unsafe|regular|binary|credential/i);
    assert.equal(existsSync(dest), false);
  }
});

test('requires a full pinned commit, a fresh outside destination and an active run', async t => {
  const { root, dest, signal, commit } = await fixture(t);
  const revision = await commit();
  await assert.rejects(stageApp(root, 'HEAD', dest, signal), /commit|revision/i);
  await assert.rejects(stageApp(root, revision, join(root, 'stage'), signal), /outside/i);
  await assert.rejects(stageApp(root, revision, dest, AbortSignal.abort()), /abort|cancel/i);
  assert.equal(existsSync(dest), false);
  await mkdir(dest);
  await writeFile(join(dest, 'keep'), 'owned');
  await assert.rejects(stageApp(root, revision, dest, signal));
  assert.equal(await readFile(join(dest, 'keep'), 'utf8'), 'owned');
});

test('refuses a redirected dependency tree and an oversized tracked file', async t => {
  const { root, dest, signal, put, commit } = await fixture(t);
  const revision = await commit();
  await symlink(root, join(root, 'apps/customer/node_modules'));
  await assert.rejects(stageApp(root, revision, dest, signal), /dependencies|node_modules/i);
  assert.equal(existsSync(dest), false);
  await put(wallet, 'x'.repeat(9_000_000));
  await assert.rejects(stageApp(root, await commit(), dest, signal), /budget|limit/i);
  assert.equal(existsSync(dest), false);
});
