export type RunStatus = 'awaiting_approval' | 'queued' | 'baseline' | 'repairing' | 'evaluating' | 'ready' | 'failed' | 'cancelled' | 'published';
export type CandidateStatus = 'pending' | 'repairing' | 'evaluating' | 'passed' | 'failed' | 'error';
export interface PatchFile { path: string; content: string }
export interface Check { id: string; name: string; passed: boolean; detail: string; durationMs: number }
export interface Evaluation { checks: Check[]; passed: boolean; startedAt: string; durationMs: number; screenshot?: string; trace?: string; suiteHash: string; trials: number; infrastructureError?: string; reproduced?: boolean }
export interface Candidate { id: 'a' | 'b'; name: string; strategy: string; status: CandidateStatus; files: PatchFile[]; diff: string; patchHash?: string; evaluatedPatchHash?: string; reasoning?: string; evaluation?: Evaluation; durationMs?: number; tokens?: number; model?: string; error?: string; previewUrl?: string; resource?: string; releaseHash?: string }
export interface Run { id: string; title: string; report: string; fixture: 'booking'; status: RunStatus; createdAt: string; updatedAt: string; criteria: string[]; approvedCriteriaHash?: string; sourceHash?: string; baseline?: Evaluation; candidates: Candidate[]; selectedCandidate?: 'a'|'b'; error?: string; backend: 'local'|'sprites'; agent: 'codex'|'connector'|'openai'; publishedUrl?: string; publicationTarget?: {repo:string;base:string}; baselineFiles?: {path:string;hash:string}[]; publication?: {candidate:string;hash:string;url:string}; resources: string[]; cancelRequested: boolean }
export interface RunEvent { id: number; runId: string; at: string; stage: string; message: string; level: 'info'|'success'|'warning'|'error' }
export interface RunInput { title: string; report: string; fixture: 'booking' }
export const BOOKING_CRITERIA = [
  'Only one user can reserve the final seat, including overlapping requests.',
  'Repeated requests with the same idempotency key create one booking.',
  'Cancelling a booking restores capacity exactly once.',
  'A user cannot cancel another user’s booking.',
  'Capacity and active booking counts remain consistent after refresh.',
];
