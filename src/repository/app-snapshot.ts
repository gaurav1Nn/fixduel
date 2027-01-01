import { execFile } from 'node:child_process';
import { lstat, mkdir, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { isUtf8 } from 'node:buffer';
import { containsCredential } from '../core/policy';
import { excluded, safeCommandEnv, safePath } from './profile';
import { git } from './workspace';

const workspaces = ['ui', 'platform-customer-api', 'convex', 'env', 'service-estimate'];
const fixedFiles = new Set([
  'package.json', ...workspaces.map(name => `packages/${name}/package.json`),
  'apps/customer/package.json', 'apps/customer/jest.config.js', 'apps/customer/babel.config.js',
  'apps/customer/tests/hooks/use-platform-payment-flow.test.tsx',
  'apps/customer/tests/screens/bill-summary.test.tsx',
  'apps/customer/tests/support/platform-operation-names.ts',
  'apps/customer/plugins/notification-service/NotificationService.swift',
  'apps/customer/tests/native/notification-service/main.swift',
  'packages/platform-customer-api/src/generated/contract.json',
  'packages/platform-customer-api/src/generated/four-way-sync-v101.json',
  'packages/convex/convex/tsconfig.json',
  'packages/convex/tests/backend/localBackend.mjs',
  'packages/convex/tests/backend/runGapFill30Concurrency.mjs',
  'packages/convex/tests/backend/fixtures/gapFill30.ts',
  'packages/convex/tests/backend/fixtures/nanoMarket.ts',
]);

function included(path: string) {
  if (fixedFiles.has(path)) return true;
  if (!/\.[cm]?[jt]sx?$/.test(path) || /(?:^|\/)(?:credentials?|secrets?|google-services|service[-_]?account)(?:[./_-]|$)/i.test(path)) return false;
  return /^apps\/customer\/(?:components|hooks|lib|providers|tests\/mocks)\//.test(path)
    || /^packages\/convex\/convex\//.test(path)
    || workspaces.some(name => path.startsWith(`packages/${name}/src/`));
}

const offline = ['--no-lazy-fetch', '-c', 'protocol.allow=never'];
const byteLimit = 32_000_000;
type FileEntry = { path: string; oid: string; size: number };

async function listFiles(root: string, revision: string, signal: AbortSignal) {
  const run = (...args: string[]) => git(root, [...offline, ...args], signal);
  if (await realpath((await run('rev-parse', '--show-toplevel')).trim()) !== root) throw new Error('Expected the Git root.');
  if ((await run('rev-parse', '--verify', `${revision}^{commit}`)).trim() !== revision) throw new Error('Expected a pinned commit.');
  const listing = await run('ls-tree', '-rzl', revision, '--', 'package.json', 'apps/customer', ...workspaces.map(name => `packages/${name}`));
  const entries = listing.split('\0').filter(Boolean);
  if (entries.length > 8_000) throw new Error('App tree exceeds entry limit.');
  const files: FileEntry[] = [];
  let bytes = 0;
  for (const entry of entries) {
    const match = /^(\d+) (\w+) ([a-f0-9]+) +(\d+|-)\t([\s\S]+)$/.exec(entry);
    if (!match) throw new Error('Invalid Git tree entry.');
    const [, mode, type, oid, length, path] = match;
    if (!safePath(path) || path.includes('\uFFFD')) throw new Error('Unsafe app path.');
    if (excluded(path.toLowerCase()) || path.split('/').some(part => part.startsWith('.'))) continue;
    if (type !== 'blob' || !['100644', '100755'].includes(mode)) throw new Error('Only regular app files are supported.');
    if (!included(path)) continue;
    const size = Number(length);
    bytes += size;
    if (!Number.isSafeInteger(size) || size > 8_000_000 || bytes > byteLimit || files.length >= 2_400) {
      throw new Error('App snapshot exceeds file or byte limit.');
    }
    files.push({ path, oid, size });
  }
  if (!files.length) throw new Error('Empty app snapshot.');
  return files;
}

async function writeBlobs(root: string, files: FileEntry[], dest: string, signal: AbortSignal) {
  // The generated contract alone exceeds the 4 MB text-command limit. Keep the
  // batch binary until each blob's exact byte boundary and UTF-8 are verified.
  const batch = promisify(execFile)('git', [
    '--no-pager', '--no-replace-objects', ...offline, '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.fsmonitor=false', '-C', root, 'cat-file', '--batch',
  ], { signal, env: safeCommandEnv(dest), encoding: 'buffer', timeout: 30_000, maxBuffer: byteLimit + files.length * 100 });
  batch.child.stdin?.on('error', () => {}).end(files.map(file => file.oid + '\n').join(''));
  const { stdout } = await batch;
  let offset = 0;
  for (const { path, oid, size } of files) {
    signal.throwIfAborted();
    const header = `${oid} blob ${size}\n`;
    if (stdout.toString('utf8', offset, offset + header.length) !== header) throw new Error('Unexpected Git blob.');
    offset += header.length;
    const body = stdout.subarray(offset, offset + size);
    offset += size;
    if (stdout[offset++] !== 10 || !isUtf8(body) || body.includes(0)) throw new Error('Binary app file refused.');
    const text = body.toString();
    // PEM parsers mention the header itself. Refuse actual material following it.
    if (containsCredential(text) || /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\s|\\[nr])*[A-Za-z0-9+/]{16}/.test(text)) {
      throw new Error('App credential refused.');
    }
    const file = join(dest, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body, { flag: 'wx', mode: 0o600, signal });
  }
  if (offset !== stdout.length) throw new Error('Unexpected trailing Git output.');
}

async function linkDependencies(root: string, dest: string, files: FileEntry[], signal: AbortSignal) {
  // Directories contain already-installed third-party code. Never reuse the
  // checkout's workspace links, which resolve to its mutable working tree.
  let count = 0;
  async function linkPackages(source: string, target: string, scoped = false) {
    await mkdir(target, { recursive: true });
    for (const entry of await readdir(source, { withFileTypes: true })) {
      signal.throwIfAborted();
      if (++count > 6_000) throw new Error('Too many installed dependencies.');
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === '@snape') continue;
      const from = join(source, entry.name), to = join(target, entry.name);
      if (!scoped && entry.name.startsWith('@')) await linkPackages(from, to, true);
      else await symlink(from, to, 'dir');
    }
  }
  for (const dir of ['', 'apps/customer', 'packages/convex']) {
    const source = join(root, dir, 'node_modules');
    const info = await lstat(source).catch(error => {
      if (dir && error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!info) continue;
    if (!info.isDirectory() || await realpath(source) !== source) throw new Error('Redirected node_modules refused.');
    await linkPackages(source, join(dest, dir, 'node_modules'));
  }
  const scope = join(dest, 'node_modules/@snape');
  await mkdir(scope);
  for (const name of workspaces) {
    if (files.some(file => file.path === `packages/${name}/package.json`)) {
      await symlink(join(dest, 'packages', name), join(scope, name), 'dir');
    }
  }
}

/** Trusted local checks only. No checkout, package installation or Git filters. */
export async function stageApp(checkout: string, revision: string, destination: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (!isAbsolute(checkout) || !isAbsolute(destination)) throw new Error('Absolute paths required.');
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) throw new Error('Full commit revision required.');
  const root = await realpath(checkout), requested = resolve(destination);
  const dest = join(await realpath(dirname(requested)), basename(requested));
  if (dest === root || dest.startsWith(root + sep)) throw new Error('App snapshot must be outside its repository.');
  const files = await listFiles(root, revision, signal);
  await mkdir(dest, { mode: 0o700 });
  try {
    await writeBlobs(root, files, dest, signal);
    await linkDependencies(root, dest, files, signal);
    signal.throwIfAborted();
  } catch (error) {
    await rm(dest, { recursive: true, force: true });
    throw error;
  }
}
