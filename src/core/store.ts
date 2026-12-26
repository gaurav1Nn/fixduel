import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BOOKING_CRITERIA, type Run, type RunInput, type RunEvent, type RunStatus } from './types';
import { criteriaDigest } from './policy';
import { getGitHubConfig } from './github';
const ACTIVE = new Set<RunStatus>(['queued','baseline','repairing','evaluating']);
export class Store {
  private db: DatabaseSync;
  constructor(public path: string) {
    mkdirSync(dirname(path), { recursive: true }); this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,run_id TEXT NOT NULL,at TEXT NOT NULL,stage TEXT NOT NULL,message TEXT NOT NULL,level TEXT NOT NULL);');
  }
  create(input: RunInput): Run {
    if (!input.title?.trim() || !input.report?.trim()) throw new Error('Describe the bug before creating a run.');
    if(input.fixture!=='booking') throw new Error('This repository is not in the approved fixture list.');
    const now = new Date().toISOString();
    const github=getGitHubConfig();
    const run: Run = { ...input, title: input.title.trim().slice(0,160), report: input.report.trim().slice(0,5000), id: randomUUID(), status:'awaiting_approval',createdAt:now,updatedAt:now,criteria:[...BOOKING_CRITERIA],backend: process.env.PROOF_BACKEND==='sprites'?'sprites':'local',agent: process.env.PROOF_AGENT==='openai'?'openai':process.env.PROOF_AGENT==='connector'?'connector':'codex',resources:[],publicationTarget:github?.repo?{repo:github.repo,base:github.base||'main'}:undefined,cancelRequested:false,candidates:[{id:'a',name:'Candidate A',strategy:'Minimal correction',status:'pending',files:[],diff:''},{id:'b',name:'Candidate B',strategy:'Independent alternative',status:'pending',files:[],diff:''}] };
    this.db.prepare('INSERT INTO runs VALUES (?,?)').run(run.id,JSON.stringify(run)); this.event(run.id,'intake','Bug report received. Review the acceptance criteria.'); return run;
  }
  list(): Run[] { return this.db.prepare('SELECT data FROM runs ORDER BY rowid DESC LIMIT 50').all().map(r=>JSON.parse(String(r.data))); }
  all(): Run[] {return this.db.prepare('SELECT data FROM runs ORDER BY rowid DESC').all().map(r=>JSON.parse(String(r.data)));}
  recoverInterrupted(){for(const run of this.all())if(ACTIVE.has(run.status)){this.mutate(run.id,r=>{r.status='failed';r.error='Execution was interrupted by a coordinator restart. Results are inconclusive; start a new run.';});this.event(run.id,'recovery','Interrupted execution marked inconclusive. Owned resources will be reconciled.','warning');}}
  get(id: string): Run | undefined { const row=this.db.prepare('SELECT data FROM runs WHERE id=?').get(id); return row?JSON.parse(String(row.data)):undefined; }
  require(id:string):Run {const r=this.get(id);if(!r)throw new Error('Run not found.');return r;}
  save(run: Run) {run.updatedAt=new Date().toISOString();this.db.prepare('UPDATE runs SET data=? WHERE id=?').run(JSON.stringify(run),run.id);return run;}
  mutate(id:string,fn:(run:Run)=>void):Run {this.db.exec('BEGIN IMMEDIATE');try{const r=this.require(id);fn(r);this.save(r);this.db.exec('COMMIT');return r;}catch(e){this.db.exec('ROLLBACK');throw e;}}
  approve(id:string,criteria:string[]) {if(criteria.length!==BOOKING_CRITERIA.length || criteria.some((s,i)=>s!==BOOKING_CRITERIA[i]))throw new Error('This fixture uses the fixed published business criteria.');return this.mutate(id,r=>{if(r.status!=='awaiting_approval')throw new Error('Criteria are frozen after execution starts.');r.approvedCriteriaHash=criteriaDigest(criteria);});}
  queue(id:string) {return this.mutate(id,r=>{if(!r.approvedCriteriaHash)throw new Error('Approve acceptance criteria first.');if(r.status!=='awaiting_approval')throw new Error('This run has already started.');if(this.all().some(x=>x.id!==id&&ACTIVE.has(x.status)))throw new Error('Another run is already active.');r.status='queued';});}
  transition(id:string,status:RunStatus) {return this.mutate(id,r=>{if(r.cancelRequested||r.status==='cancelled')throw new Error('Run cancelled.');r.status=status;});}
  cancel(id:string) {return this.mutate(id,r=>{if(['ready','failed','published'].includes(r.status))throw new Error('This run has already finished.');r.cancelRequested=true;r.status='cancelled';});}
  event(id:string,stage:string,message:string,level:RunEvent['level']='info') {this.db.prepare('INSERT INTO events(run_id,at,stage,message,level) VALUES(?,?,?,?,?)').run(id,new Date().toISOString(),stage,message,level);}
  events(id:string):RunEvent[] {return this.db.prepare('SELECT id,run_id,at,stage,message,level FROM events WHERE run_id=? ORDER BY id').all(id).map(r=>({id:Number(r.id),runId:String(r.run_id),at:String(r.at),stage:String(r.stage),message:String(r.message),level:r.level as RunEvent['level']}));}
}
const globalStore=globalThis as unknown as {proofStore?:Store};
export const getStore=()=>globalStore.proofStore??=new Store(resolve(process.env.PROOF_DATA_DIR||'.proof','proof.sqlite'));
