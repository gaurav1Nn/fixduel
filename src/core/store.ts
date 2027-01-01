import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import {hostname} from 'node:os';
import { BOOKING_CRITERIA, type Run, type RunInput, type RunEvent, type RunReason, type RunStatus } from './types';
import { criteriaDigest } from './policy';
import { getGitHubConfig } from './github';
import { processIdentity } from './process';
import {withQA,type QaPlan} from '../repository/qa';
import type {ApprovedRepository} from '../repository/catalog';

const ACTIVE = new Set<RunStatus>(['queued', 'baseline', 'repairing', 'evaluating']);
export interface MonitorRecord {id:string;scope:string;lastRevision?:string;lastRun?:string}
export interface ExecutionClaim {runId:string;token:string}
const CLAIM_LIFETIME_MS=30_000;
type ClaimRow={run_id:string;token:string;pid:number;host:string;expires_at:number;identity:string|null};
function ownerAlive(row:ClaimRow){
  if(row.host!==hostname())return row.expires_at>Date.now();
  // A suspended laptop can delay every timer while its child processes remain alive.
  // Never admit overlapping local work solely because a heartbeat was delayed.
  try{process.kill(row.pid,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return false;}
  // The ID may now belong to another process, or to this server after a container restart.
  const current=row.identity?processIdentity(row.pid):undefined;
  return current?current===row.identity:row.expires_at>Date.now();
}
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
  checked: new Set([]),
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
  // Synchronous coordinator operations sometimes need to bind an evidence
  // record and a new assignment in the same SQLite commit.
  transaction<T>(work:(db:DatabaseSync)=>T):T{
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const result=work(this.db);
      if(result instanceof Promise)throw new Error('A store transaction must be synchronous.');
      this.db.exec('COMMIT');
      return result;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  private claims():ClaimRow[]{
    return this.db.prepare('SELECT run_id,token,pid,host,expires_at,identity FROM execution_claims').all() as unknown as ClaimRow[];
  }
  private claimsReady=false;
  private ensureClaims(){
    if(this.claimsReady)return;
    this.db.exec('CREATE TABLE IF NOT EXISTS execution_claims(run_id TEXT PRIMARY KEY,token TEXT NOT NULL,pid INTEGER NOT NULL,host TEXT NOT NULL,expires_at INTEGER NOT NULL,identity TEXT)');
    const upgraded=()=>this.db.prepare('PRAGMA table_info(execution_claims)').all().some(column=>column.name==='identity');
    if(!upgraded())try{this.db.exec('ALTER TABLE execution_claims ADD COLUMN identity TEXT');}catch(error){if(!upgraded())throw error;}
    // A rolled-back transaction also undoes this table, so remember it only outside one.
    this.claimsReady=!this.db.isTransaction;
  }
  private interrupt(run:Run){
    run.status='failed';run.reason='interrupted';run.error='Run interrupted by coordinator restart. No patch was marked passed.';
    run.statusAt=new Date().toISOString();
    // Only a still-enabled watch pointing to this interrupted check may try again.
    if(run.monitored)this.db.prepare('UPDATE monitors SET revision=NULL,run_id=NULL WHERE run_id=?').run(run.id);
    for(const c of run.candidates)if(c.status==='repairing'||c.status==='evaluating'){c.status='error';c.error='Interrupted by coordinator restart.';}
    this.save(run);this.event(run.id,'recovery','Run interrupted by coordinator restart. Marked inconclusive.','warning');
    return run;
  }
  private reapClaims():Run[]{
    this.ensureClaims();const recovered:Run[]=[];
    for(const claim of this.claims())if(!ownerAlive(claim)){
      this.db.prepare('DELETE FROM execution_claims WHERE run_id=? AND token=?').run(claim.run_id,claim.token);
      const run=this.get(claim.run_id);if(run&&ACTIVE.has(run.status))recovered.push(this.interrupt(run));
    }
    return recovered;
  }
  private insertClaim(id:string):ExecutionClaim{
    const token=randomUUID();
    this.db.prepare('INSERT INTO execution_claims(run_id,token,pid,host,expires_at,identity) VALUES(?,?,?,?,?,?)').run(id,token,process.pid,hostname(),Date.now()+CLAIM_LIFETIME_MS,processIdentity(process.pid)??null);
    return {runId:id,token};
  }
  // Planning precedes the duel ID but still holds the single-worker slot.
  claimPlanner():ExecutionClaim{
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.reapClaims();
      if(this.hasActiveRun())throw new Error('Another run is already active.');
      const claim=this.insertClaim('qa-'+randomUUID());
      this.db.exec('COMMIT');
      return claim;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  claimExecution(id:string):ExecutionClaim{
    let claim:ExecutionClaim|undefined;
    let expired=false;
    this.mutate(id,run=>{
      if(this.reapClaims().some(recovered=>recovered.id===id)){
        Object.assign(run,this.require(id));expired=true;return;
      }
      if(!ACTIVE.has(run.status)||run.cancelRequested)throw new Error('Only a queued or active run may claim execution.');
      if(this.claims().some(ownerAlive)||this.hasActiveRun(id))throw new Error('Another run is still executing or cleaning up.');
      claim=this.insertClaim(id);
    });
    if(expired)throw new Error('Execution expired and was interrupted. Create a new run.');
    return claim!;
  }
  heartbeatExecution(claim:ExecutionClaim):boolean{
    this.ensureClaims();
    return this.db.prepare('UPDATE execution_claims SET expires_at=? WHERE run_id=? AND token=? AND pid=? AND host=?').run(Date.now()+CLAIM_LIFETIME_MS,claim.runId,claim.token,process.pid,hostname()).changes===1;
  }
  releaseExecution(claim:ExecutionClaim){
    this.ensureClaims();this.db.prepare('DELETE FROM execution_claims WHERE run_id=? AND token=?').run(claim.runId,claim.token);
  }
  close() {
    this.db.close();
  }
  private newRun(input: RunInput): Run {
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
      statusAt: now,
      updatedAt: now,
      criteria: [...BOOKING_CRITERIA],
      backend: process.env.PROOF_BACKEND === 'sprites' ? 'sprites' : 'local',
      agent: process.env.PROOF_AGENT === 'openai' ? 'openai' : process.env.PROOF_AGENT === 'connector' ? 'connector' : 'codex',
      publicationTarget: getGitHubConfig()?.repo ? { repo: getGitHubConfig()!.repo!, base: getGitHubConfig()!.base || 'main' } : undefined,
      resources: [],
      cleanupPending: [],
      isPublic: input.isPublic === true,
      cancelRequested: false,
      candidates: [
        { id: 'a', name: 'Candidate A', strategy: 'Minimal correction', status: 'pending', files: [], diff: '' },
        { id: 'b', name: 'Candidate B', strategy: 'Independent alternative', status: 'pending', files: [], diff: '' },
      ],
    };
    return run;
  }
  private insertRun(run:Run){
    this.db.prepare('INSERT INTO runs VALUES (?,?)').run(run.id, JSON.stringify(run));
  }
  create(input: RunInput): Run {
    const run=this.newRun(input);
    this.insertRun(run);
    this.event(run.id, 'intake', 'Bug report received. Review the acceptance criteria.');
    return run;
  }
  all(): Run[] {
    return this.db.prepare('SELECT data FROM runs ORDER BY rowid DESC').all().map(r => hydrate(String(r.data)));
  }
  *verifiedHistory(profile:ApprovedRepository['profile']):Generator<Run>{
    const rows=this.db.prepare(`SELECT data FROM runs
      WHERE json_extract(data,'$.repository.id') = ?
        AND json_extract(data,'$.repositoryProfile.repository.path') = ?
        AND (json_extract(data,'$.qa.mode') IN ('quick','codex')
          OR (json_extract(data,'$.qa.mode')='memory' AND json_type(data,'$.qa.hunt')='object'))
        AND json_extract(data,'$.status') IN ('ready','published')
      ORDER BY rowid DESC`).iterate(profile.id,profile.repository.path);
    for(const row of rows)yield hydrate(String(row.data));
  }
  private draftRepository(input:{title:string;report:string},registration:ApprovedRepository,qa?:QaPlan):Run {
    const run=this.newRun({...input,fixture:'booking',isPublic:false});
    run.fixture='repository';run.repository=structuredClone(withQA(registration.summary,qa));
    if(qa)run.qa=structuredClone(qa);
    run.repositoryProfile=structuredClone(registration.profile);
    run.criteria=[...run.repository.criteria];run.backend=registration.summary.execution??'local';run.agent='codex';
    run.publicationTarget=registration.summary.github?{...registration.summary.github}:undefined;
    return run;
  }
  createRepository(input:{title:string;report:string},registration:ApprovedRepository,qa?:QaPlan,notes?:string[],repairFrom?:string,repairers?:Run['repairers']):Run {
    const run=this.draftRepository(input,registration,qa);
    if(repairFrom)run.repairFrom=repairFrom;
    if(repairers&&qa?.mode!=='replay')run.repairers={...repairers};
    if(notes?.length&&qa?.mode!=='replay')run.memoryNotes=[...notes];
    this.insertRun(run);
    this.event(run.id,'intake','Bug report received. Review the acceptance criteria.');
    return run;
  }
  private ensureMonitors(){
    this.db.exec('CREATE TABLE IF NOT EXISTS monitors(id TEXT PRIMARY KEY,scope TEXT NOT NULL,revision TEXT,run_id TEXT)');
  }
  monitors():MonitorRecord[]{
    this.ensureMonitors();
    return this.db.prepare('SELECT * FROM monitors').all().map(row=>({
      id:String(row.id),scope:String(row.scope),lastRevision:row.revision?String(row.revision):undefined,lastRun:row.run_id?String(row.run_id):undefined,
    }));
  }
  startMonitor(id:string,scope:string){
    this.ensureMonitors();
    this.db.prepare('INSERT INTO monitors(id,scope) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET scope=excluded.scope, revision=NULL, run_id=NULL WHERE monitors.scope<>excluded.scope').run(id,scope);
  }
  stopMonitor(id:string){
    this.ensureMonitors();
    this.db.prepare('DELETE FROM monitors WHERE id=?').run(id);
  }
  // Compare the current opt-in and reserve execution in the same transaction as the run.
  admitMonitor(registration:ApprovedRepository,scope:string,qa:QaPlan){
    if(qa.mode!=='replay')throw new Error('Monitoring only permits checks.');
    const {id,name,revision}=registration.summary;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.reapClaims();
      const record=this.monitors().find(row=>row.id===id);
      if(!record||record.scope!==scope||record.lastRevision===revision||this.hasActiveRun()){
        this.db.exec('COMMIT');return;
      }
      const run=this.draftRepository({title:'Monitor · '+name,report:'Check the approved commit and saved cases without attempting repairs.'},registration,qa);
      run.monitored=true;run.approvedCriteriaHash=criteriaDigest(run.criteria);run.status='queued';
      this.insertRun(run);
      this.event(run.id,'monitor','Owner-enabled monitoring queued this registered revision. Checks only.');
      const claim=this.insertClaim(run.id);
      this.db.prepare('UPDATE monitors SET revision=?,run_id=? WHERE id=?').run(revision,run.id,id);
      this.db.exec('COMMIT');
      return {run,claim};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  list(options?: { limit?: number; publicOnly?: boolean }): Run[] {
    const limit = options?.limit ?? 50;
    if (!options?.publicOnly) {
      return this.db.prepare('SELECT data FROM runs ORDER BY rowid DESC LIMIT ?').all(limit).map(r => hydrate(String(r.data)));
    }
    return this.all().filter(r => r.isPublic).slice(0, limit);
  }
  hasActiveRun(excludeId?: string): boolean {
    this.ensureClaims();
    if(this.claims().some(c=>c.run_id!==excludeId&&ownerAlive(c)))return true;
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
      const prior=r.status;
      r.statusAt??=r.updatedAt;
      fn(r);
      if(prior!==r.status)r.statusAt=new Date().toISOString();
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
    const expected=this.require(id).repository?.criteria??BOOKING_CRITERIA;
    if (!Array.isArray(criteria) || criteria.length !== expected.length || criteria.some((s, i) => s !== expected[i])) {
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
      if (r.publicationTarget && (r.publicationTarget.repo !== repo || r.publicationTarget.base !== base)) throw new Error('The destination repository changed after evaluation. Create a new run.');
      r.approvedReleaseHash = c.releaseHash;
    });
  }
  setPublic(id: string, isPublic: boolean) {
    return this.mutate(id, r => {
      r.isPublic = isPublic;
    });
  }
  private enqueue(id:string,reserve:boolean){
    let claim:ExecutionClaim|undefined;
    const run=this.mutate(id, r => {
      this.reapClaims();
      if(r.blocker)throw new Error('This assignment is blocked. Unblock it in the inbox first.');
      if (!r.approvedCriteriaHash) throw new Error('Approve acceptance criteria first.');
      if (r.status !== 'awaiting_approval') throw new Error('This run has already started.');
      if (this.hasActiveRun(id)) throw new Error('Another run is already active.');
      r.status = 'queued';
      if(reserve)claim=this.insertClaim(id);
    });
    return {run,claim};
  }
  queue(id:string){return this.enqueue(id,false).run;}
  queueExecution(id:string):{run:Run;claim:ExecutionClaim}{
    const result=this.enqueue(id,true);return {run:result.run,claim:result.claim!};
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
      if (['ready', 'failed', 'published','checked'].includes(r.status)) throw new Error('This run has already finished.');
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
      recovered.push(...this.reapClaims());
      const live=new Set(this.claims().filter(ownerAlive).map(c=>c.run_id));
      const rows = this.db.prepare('SELECT id, data FROM runs').all();
      for (const row of rows) {
        const r = hydrate(String(row.data));
        if (!ACTIVE.has(r.status)||live.has(r.id)) continue;
        recovered.push(this.interrupt(r));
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
