import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BOOKING_CRITERIA, type Run, type RunInput, type RunEvent, type RunReason, type RunStatus } from './types';
import { criteriaDigest } from './policy';

const ACTIVE = new Set<RunStatus>(['queued', 'baseline', 'repairing', 'evaluating']);
const ALLOWED_TRANSITIONS: Record<RunStatus, ReadonlySet<RunStatus>> = {
  awaiting_approval: new Set(['queued', 'cancelled']),
  queued: new Set(['baseline', 'failed', 'cancelled']),
  baseline: new Set(['repairing', 'failed', 'cancelled']),
  repairing: new Set(['evaluating', 'failed', 'cancelled']),
  evaluating: new Set(['ready', 'failed', 'cancelled']),
  ready: new Set(['published']),
  failed: new Set([]),
  cancelled: new Set([]),
  published: new Set([]),
};

function hydrate(raw: string): Run {
  const run = JSON.parse(raw) as Run;
  if (!Array.isArray(run.resources)) run.resources = [];
  if (!Array.isArray(run.cleanupPending)) run.cleanupPending = [];
  if (typeof run.isPublic !== 'boolean') run.isPublic = false;
  return run;
}

export class Store {
  private db: DatabaseSync;
  constructor(public path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,run_id TEXT NOT NULL,at TEXT NOT NULL,stage TEXT NOT NULL,message TEXT NOT NULL,level TEXT NOT NULL);');
  }
  close() {
    this.db.close();
  }
  create(input: RunInput): Run {
    if (!input.title?.trim() || !input.report?.trim()) throw new Error('Describe the bug before creating a run.');
    if (input.fixture !== 'booking') throw new Error('This repository is not in the approved fixture list.');
    const now = new Date().toISOString();
    const run: Run = {
      title: input.title.trim().slice(0, 160),
      report: input.report.trim().slice(0, 5000),
      fixture: input.fixture,
      id: randomUUID(),
      status: 'awaiting_approval',
      createdAt: now,
      updatedAt: now,
      criteria: [...BOOKING_CRITERIA],
      backend: process.env.PROOF_BACKEND === 'sprites' ? 'sprites' : 'local',
      agent: process.env.PROOF_AGENT === 'connector' ? 'connector' : 'codex',
      resources: [],
      cleanupPending: [],
      isPublic: input.isPublic === true,
      cancelRequested: false,
      candidates: [
        { id: 'a', name: 'Candidate A', strategy: 'Minimal correction', status: 'pending', files: [], diff: '' },
        { id: 'b', name: 'Candidate B', strategy: 'Independent alternative', status: 'pending', files: [], diff: '' },
      ],
    };
    this.db.prepare('INSERT INTO runs VALUES (?,?)').run(run.id, JSON.stringify(run));
    this.event(run.id, 'intake', 'Bug report received. Review the acceptance criteria.');
    return run;
  }
  all(): Run[] {
    return this.db.prepare('SELECT data FROM runs ORDER BY rowid DESC').all().map(r => hydrate(String(r.data)));
  }
  list(options?: { limit?: number; publicOnly?: boolean }): Run[] {
    const limit = options?.limit ?? 50;
    if (!options?.publicOnly) {
      return this.db.prepare('SELECT data FROM runs ORDER BY rowid DESC LIMIT ?').all(limit).map(r => hydrate(String(r.data)));
    }
    return this.all().filter(r => r.isPublic).slice(0, limit);
  }
  hasActiveRun(excludeId?: string): boolean {
    const rows = this.db.prepare('SELECT id, data FROM runs').all();
    for (const row of rows) {
      if (excludeId && String(row.id) === excludeId) continue;
      const run = hydrate(String(row.data));
      if (ACTIVE.has(run.status)) return true;
    }
    return false;
  }
  get(id: string): Run | undefined {
    const row = this.db.prepare('SELECT data FROM runs WHERE id=?').get(id);
    return row ? hydrate(String(row.data)) : undefined;
  }
  require(id: string): Run {
    const r = this.get(id);
    if (!r) throw new Error('Run not found.');
    return r;
  }
  save(run: Run) {
    run.updatedAt = new Date().toISOString();
    this.db.prepare('UPDATE runs SET data=? WHERE id=?').run(JSON.stringify(run), run.id);
    return run;
  }
  mutate(id: string, fn: (run: Run) => void): Run {
    let begun = false;
    this.db.exec('BEGIN IMMEDIATE');
    begun = true;
    try {
      const r = this.require(id);
      fn(r);
      this.save(r);
      this.db.exec('COMMIT');
      begun = false;
      return r;
    } catch (e) {
      if (begun) {
        try { this.db.exec('ROLLBACK'); } catch {}
      }
      throw e;
    }
  }
  approve(id: string, criteria: string[]) {
    if (!Array.isArray(criteria) || criteria.length !== BOOKING_CRITERIA.length || criteria.some((s, i) => s !== BOOKING_CRITERIA[i])) {
      throw new Error('This fixture uses the fixed published business criteria.');
    }
    return this.mutate(id, r => {
      if (r.status !== 'awaiting_approval') throw new Error('Criteria are frozen after execution starts.');
      r.approvedCriteriaHash = criteriaDigest(criteria);
    });
  }
  approvePublication(id: string, candidateId: 'a' | 'b', patchHash: string, repo: string, base: string) {
    return this.mutate(id, r => {
      if (r.status !== 'ready') throw new Error('Run must finish evaluation before approving publication.');
      const c = r.candidates.find(x => x.id === candidateId);
      if (!c || c.status !== 'passed') throw new Error('Only a passed candidate may be approved for publication.');
      if (c.patchHash !== patchHash || c.evaluatedPatchHash !== patchHash) throw new Error('The patch changed since evaluation.');
      r.selectedCandidate = candidateId;
      r.approvedCandidateId = candidateId;
      r.approvedPatchHash = patchHash;
      r.approvedRepo = repo;
      r.approvedBase = base;
    });
  }
  setPublic(id: string, isPublic: boolean) {
    return this.mutate(id, r => {
      r.isPublic = isPublic;
    });
  }
  queue(id: string) {
    return this.mutate(id, r => {
      if (!r.approvedCriteriaHash) throw new Error('Approve acceptance criteria first.');
      if (r.status !== 'awaiting_approval') throw new Error('This run has already started.');
      if (this.hasActiveRun(id)) throw new Error('Another run is already active.');
      r.status = 'queued';
    });
  }
  transition(id: string, status: RunStatus, reason?: RunReason) {
    return this.mutate(id, r => {
      if (r.cancelRequested || r.status === 'cancelled') throw new Error('Run cancelled.');
      if (!ALLOWED_TRANSITIONS[r.status].has(status)) {
        throw new Error(`Invalid status transition from ${r.status} to ${status}.`);
      }
      r.status = status;
      if (reason !== undefined) r.reason = reason;
    });
  }
  cancel(id: string) {
    return this.mutate(id, r => {
      if (['ready', 'failed', 'published'].includes(r.status)) throw new Error('This run has already finished.');
      r.cancelRequested = true;
      r.status = 'cancelled';
    });
  }
  trackResource(id: string, resourceId: string) {
    return this.mutate(id, r => {
      if (!r.resources.includes(resourceId)) r.resources.push(resourceId);
      if (!r.cleanupPending.includes(resourceId)) r.cleanupPending.push(resourceId);
    });
  }
  releaseResource(id: string, resourceId: string) {
    return this.mutate(id, r => {
      r.cleanupPending = r.cleanupPending.filter(x => x !== resourceId);
    });
  }
  pendingResources(backend?: 'local' | 'sprites'): Array<{ runId: string; resourceId: string; prefix: string }> {
    const found: Array<{ runId: string; resourceId: string; prefix: string }> = [];
    for (const r of this.all()) {
      if (backend && r.backend !== backend) continue;
      const prefix = `proof-${r.id.replaceAll('-', '').slice(0, 10)}`;
      for (const resourceId of r.cleanupPending) {
        found.push({ runId: r.id, resourceId, prefix });
      }
    }
    return found;
  }
  recoverInterrupted(): Run[] {
    const recovered: Run[] = [];
    let begun = false;
    this.db.exec('BEGIN IMMEDIATE');
    begun = true;
    try {
      const rows = this.db.prepare('SELECT id, data FROM runs').all();
      for (const row of rows) {
        const r = hydrate(String(row.data));
        if (!ACTIVE.has(r.status)) continue;
        r.status = 'failed';
        r.reason = 'interrupted';
        r.error = 'Run interrupted by coordinator restart. No patch was marked passed.';
        for (const c of r.candidates) {
          if (c.status === 'repairing' || c.status === 'evaluating') {
            c.status = 'error';
            c.error = 'Interrupted by coordinator restart.';
          }
        }
        this.save(r);
        this.event(r.id, 'recovery', 'Run interrupted by coordinator restart. Marked inconclusive.', 'warning');
        recovered.push(r);
      }
      this.db.exec('COMMIT');
      begun = false;
    } catch (e) {
      if (begun) {
        try { this.db.exec('ROLLBACK'); } catch {}
      }
      throw e;
    }
    return recovered;
  }
  event(id: string, stage: string, message: string, level: RunEvent['level'] = 'info') {
    this.db.prepare('INSERT INTO events(run_id,at,stage,message,level) VALUES(?,?,?,?,?)').run(id, new Date().toISOString(), stage, message, level);
  }
  events(id: string): RunEvent[] {
    return this.db.prepare('SELECT id,run_id,at,stage,message,level FROM events WHERE run_id=? ORDER BY id').all(id).map(r => ({ id: Number(r.id), runId: String(r.run_id), at: String(r.at), stage: String(r.stage), message: String(r.message), level: r.level as RunEvent['level'] }));
  }
}

const globalStore = globalThis as unknown as { proofStore?: Store };
export const getStore = () => globalStore.proofStore ??= new Store(resolve(process.env.PROOF_DATA_DIR || '.proof', 'proof.sqlite'));
