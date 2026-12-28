import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { command } from '../core/process';
import type { CommandResult, Sandbox, Workspace } from './types';
import { waitReady } from './local';

export const SPRITES_API_VERSION = '2026-12-01';
export const SPRITES_API_ORIGIN = 'https://api.sprites.dev';
export class SpriteApiError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'SpriteApiError'; }
}
export function flyctlBinary() {
  return process.env.FLYCTL_BIN || (existsSync(resolve('tools/flyctl')) ? resolve('tools/flyctl') : 'flyctl');
}

export function assertOwnedName(name: string, prefix: string) {
  if (!new RegExp(`^${prefix}-[a-z0-9-]+$`).test(name)) {
    throw new Error('Resource ownership mismatch.');
  }
}

export function validateSpritePath(path: string) {
  if (!path.startsWith('/v1/') || path.includes('..') || path.includes('\\') || path.includes('://') || path.includes('@')) {
    throw new Error('Invalid platform API path.');
  }
}

export function serviceDefinition(token: string) {
  return {
    description: 'Proof owned booking fixture',
    endpoint: { port: 8080, protocol: 'http' },
    process: { argv: ['node', '/workspace/server.mjs'], cwd: '/workspace', env: { PORT: '8080', HOST: '0.0.0.0', EVALUATION_TOKEN: token } },
    desired_state: 'running',
  };
}

export function parseExec(text: string): CommandResult {
  const lines = text.trim().split('\n').filter(Boolean);
  if (!lines.length) throw new Error('Sprite returned no command result.');
  const events = lines.map(line => JSON.parse(line));
  for (const e of events) {
    if (e.type === 'error' || e.error) throw new Error(e.error?.message || e.error || 'Sprite command failed.');
  }
  const e = events.findLast(ev => ev.type === 'exec');
  if (!e) throw new Error('Sprite returned no command result.');
  if (typeof e.exit_status !== 'number') throw new Error('Sprite returned no exit status.');
  if (e.exit_status !== 0) throw new Error(e.stderr || `Sprite exited with ${e.exit_status}.`);
  if (e.truncated) throw new Error('Sprite output was truncated.');
  return { stdout: e.stdout || '', stderr: e.stderr || '', exitCode: e.exit_status };
}

export class SpriteApi {
  constructor(
    private token = process.env.SPRITE_TOKEN || process.env.SPRITES_TOKEN,
    private org = process.env.FLY_ORG || 'personal',
    private fetchImpl: typeof fetch = fetch
  ) {}
  async call(path: string, method = 'GET', body?: unknown, signal?:AbortSignal): Promise<string> {
    validateSpritePath(path);
    const targetUrl = new URL(path, SPRITES_API_ORIGIN);
    if (targetUrl.origin !== SPRITES_API_ORIGIN) {
      throw new Error('Invalid platform API origin.');
    }
    if (this.token) {
      const r = await this.fetchImpl(targetUrl.toString(), {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Sprites-Api-Version': SPRITES_API_VERSION,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: signal?AbortSignal.any([signal,AbortSignal.timeout(600_000)]):AbortSignal.timeout(600_000),
      });
      const text = await r.text();
      if (!r.ok) throw new SpriteApiError(r.status, `Sprites ${r.status}: ${text.slice(0, 500)}`);
      return text;
    }
    const args = ['sprites', 'api', '-o', this.org, path, '-X', method, '-H', `Sprites-Api-Version: ${SPRITES_API_VERSION}`, '-H', 'Content-Type: application/json'];
    if (body) args.push('--data-binary', '@-');
    const r = await command(flyctlBinary(), args, { input: body ? JSON.stringify(body) : undefined, timeout: 610_000, signal });
    if (r.code !== 0) {
      const message = `Sprites API failed: ${(r.stdout || r.stderr).slice(0, 800)}`;
      // flyctl reports the HTTP status on stderr and exits with curl's --fail code.
      const status = r.stderr.match(/answered with HTTP (\d{3})\b/)?.[1];
      throw status ? new SpriteApiError(Number(status), message) : new Error(message);
    }
    return r.stdout;
  }
  async json(path: string, method = 'GET', body?: unknown) {
    return JSON.parse(await this.call(path, method, body));
  }
  async exec(name: string, argv: string[], timeout = 60_000, signal?:AbortSignal) {
    return parseExec(await this.call(`/v1/sprites/${name}/exec`, 'POST', {
      argv,
      stream: false,
      timeout_ms: Math.min(timeout, 600_000),
      max_output_bytes: 500_000,
    },signal));
  }
  async list(): Promise<string[]> {
    const r = await this.json('/v1/sprites', 'GET');
    const items = Array.isArray(r) ? r : (r?.sprites ?? []);
    return items.map((s: any) => String(s?.name ?? '')).filter(Boolean);
  }
}

export class SpritesSandbox implements Sandbox {
  kind = 'sprites' as const;
  private owned = new Set<string>();
  private checkpoint = new Map<string, string>();
  constructor(private prefix: string, public api = new SpriteApi(), private retryDelayMs = 10) {}
  private check(w: Workspace) {
    assertOwnedName(w.id, this.prefix);
    if (!this.owned.has(w.id)) throw new Error('Resource ownership mismatch.');
  }
  private async deleteWithRetry(id: string, attempts = 3): Promise<void> {
    let lastError: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        await this.api.call(`/v1/sprites/${id}`, 'DELETE');
        // Sprites deletion is asynchronous. Its slot remains occupied while deleting.
        let released = false;
        for (let poll = 0; poll < 30; poll++) {
          if (!(await this.api.list()).includes(id)) { released = true; break; }
          if (this.retryDelayMs > 0) await new Promise(resolve => setTimeout(resolve, 1000));
        }
        if (!released) throw new Error(`Sprite ${id} is still deleting.`);
        return;
      } catch (e) {
        if (e instanceof SpriteApiError && e.status === 404) return;
        lastError = e;
        if (i < attempts - 1 && this.retryDelayMs > 0) {
          await new Promise(r => setTimeout(r, this.retryDelayMs * (i + 1)));
        }
      }
    }
    throw new Error(`Failed to delete Sprite ${id} after ${attempts} attempts: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }
  /** Record the name before requesting it. A lost response must not leave an unknown Sprite running. */
  private async provision(id: string, path: string, body: unknown, onCreated?: (workspaceId: string) => void) {
    this.owned.add(id);
    onCreated?.(id);
    try { return await this.api.json(path, 'POST', body); }
    catch (error) {
      // If this deletion also fails, the recorded name is retried by later cleanup.
      try { await this.destroy({ id, evaluationToken: '' }); } catch {}
      throw error;
    }
  }
  async create(id: string, onCreated?: (workspaceId: string) => void) {
    assertOwnedName(id, this.prefix);
    const resource = await this.provision(id, '/v1/sprites', { name: id, labels: ['fixduel-worker'], config: { max_cpus: 2, max_ram_gb: 2, idle_timeout_ms: 60_000 } }, onCreated);
    const w: Workspace = { id, evaluationToken: randomBytes(24).toString('hex'), url: resource.url || resource.sprite?.url };
    try {
      await this.api.exec(id, ['node', '--version']);
      await this.api.exec(id, ['sudo', 'install', '-d', '-o', 'sprite', '-g', 'sprite', '-m', '700', '/workspace']);
      for (const path of ['booking.mjs', 'server.mjs']) {
        await this.write(w, path, await readFile(resolve('fixtures/booking', path), 'utf8'));
      }
      return w;
    } catch (e) {
      try {
        await this.destroy(w);
      } catch (cleanupErr) {
        const msg = e instanceof Error ? e.message : String(e);
        const cmsg = cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr);
        throw new Error(`Sprite ${id} setup failed (${msg}). Cleanup also failed (${cmsg}).`);
      }
      throw e;
    }
  }
  async fork(source: Workspace, id: string, onCreated?: (workspaceId: string) => void) {
    this.check(source);
    assertOwnedName(id, this.prefix);
    let checkpoint = this.checkpoint.get(source.id);
    if (!checkpoint) {
      const text = await this.api.call(`/v1/sprites/${source.id}/checkpoint`, 'POST', { comment: 'Proof clean owned baseline' });
      const events = text.trim().split('\n').filter(Boolean).map(s => JSON.parse(s));
      if (events.some(e => e.type === 'error')) throw new Error('Baseline checkpoint failed.');
      const complete = events.findLast(e => e.type === 'complete');
      checkpoint = complete?.id || complete?.checkpoint_id || complete?.checkpoint?.id;
      if (!checkpoint) {
        const checkpoints = await this.api.json(`/v1/sprites/${source.id}/checkpoints`);
        const list = Array.isArray(checkpoints) ? checkpoints : checkpoints.checkpoints;
        checkpoint = list?.at(-1)?.id;
      }
      if (!checkpoint) throw new Error('Checkpoint ID missing.');
      this.checkpoint.set(source.id, checkpoint);
    }
    const r = await this.provision(id, `/v1/sprites/${source.id}/fork`, { id: checkpoint, new_sprite_name: id }, onCreated);
    const createdId = r.sprite_name || r.sprite?.name || id;
    if (createdId !== id) {
      this.owned.add(createdId);
      onCreated?.(createdId);
    }
    try {
      assertOwnedName(createdId, this.prefix);
    } catch (e) {
      try { await this.destroy({ id: createdId, evaluationToken: '' }); } catch {}
      throw e;
    }
    return { id: createdId, evaluationToken: randomBytes(24).toString('hex'), url: r.sprite?.url };
  }
  async read(w: Workspace, path: string) {
    this.check(w);
    if (!['booking.mjs', 'server.mjs'].includes(path)) throw new Error('File path is not allowed.');
    return (await this.api.exec(w.id, ['node', '-e', 'process.stdout.write(require("fs").readFileSync(process.argv[1],"utf8"))', `/workspace/${path}`])).stdout;
  }
  async write(w: Workspace, path: string, content: string) {
    this.check(w);
    if (!['booking.mjs', 'server.mjs'].includes(path)) throw new Error('File path is not allowed.');
    const chunks = Buffer.from(content).toString('base64').match(/.{1,6000}/g) || [''];
    await this.api.exec(w.id, ['node', '-e', 'const f=require("fs");f.mkdirSync("/workspace",{recursive:true});f.writeFileSync(process.argv[1],Buffer.from(process.argv.slice(2).join(""),"base64"))', `/workspace/${path}`, ...chunks]);
  }
  async start(w: Workspace, signal?: AbortSignal) {
    signal?.throwIfAborted();
    this.check(w);
    await this.api.exec(w.id, ['node', '-e', 'const f=require("fs");for(const x of ["bookings.sqlite","bookings.sqlite-wal","bookings.sqlite-shm"])try{f.unlinkSync("/workspace/"+x)}catch{}']);
    const response = await this.api.call(`/v1/sprites/${w.id}/services/http`, 'PUT', serviceDefinition(w.evaluationToken));
    for (const event of response.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))) {
      if (event.type === 'error' || event.error) throw new Error(event.error?.message || 'Fixture service failed.');
    }
    // Owned synthetic previews are public. The coordinator never shares its token.
    await this.api.json(`/v1/sprites/${w.id}`, 'PUT', { url_settings: { auth: 'public' } });
    const r = await this.api.json(`/v1/sprites/${w.id}`);
    w.url = r.url || r.sprite?.url || w.url;
    if (!w.url) throw new Error('Sprite has no service URL.');
    await waitReady(w.url, signal);
    return w.url;
  }
  async destroy(w: Workspace) {
    if (!this.owned.has(w.id)) return;
    this.check(w);
    await this.deleteWithRetry(w.id);
    this.owned.delete(w.id);
  }
  async deleteById(id: string) {
    assertOwnedName(id, this.prefix);
    await this.deleteWithRetry(id);
    this.owned.delete(id);
  }
  async listOwned(): Promise<string[]> {
    const names = await this.api.list();
    return names.filter(n => new RegExp(`^${this.prefix}-[a-z0-9-]+$`).test(n));
  }
}
