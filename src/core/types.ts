export type RunStatus = 'awaiting_approval' | 'queued' | 'baseline' | 'repairing' | 'evaluating' | 'ready' | 'failed' | 'cancelled' | 'published';
export type RunReason = 'not_reproduced' | 'interrupted' | 'timeout' | 'infrastructure' | 'inconclusive' | 'neither_passed' | 'error';
export type CandidateStatus = 'pending' | 'repairing' | 'evaluating' | 'passed' | 'failed' | 'error';
export interface PatchFile { path: string; content: string }
export interface Check { id: string; name: string; passed: boolean; detail: string; durationMs: number; inconclusive?: boolean; timeout?: boolean; infrastructureError?: boolean }
export interface Evaluation { checks: Check[]; passed: boolean; startedAt: string; durationMs: number; screenshot?: string; trace?: string; suiteHash: string; trials: number; infrastructureError?: string; timeout?: boolean; inconclusive?: boolean }
export interface Candidate { id: 'a' | 'b'; name: string; strategy: string; status: CandidateStatus; files: PatchFile[]; diff: string; patchHash?: string; evaluatedPatchHash?: string; reasoning?: string; evaluation?: Evaluation; durationMs?: number; tokens?: number; model?: string; error?: string; previewUrl?: string; resource?: string }
export interface Run { id: string; title: string; report: string; fixture: 'booking'; status: RunStatus; reason?: RunReason; createdAt: string; updatedAt: string; criteria: string[]; approvedCriteriaHash?: string; sourceHash?: string; baseline?: Evaluation; candidates: Candidate[]; selectedCandidate?: 'a'|'b'; identicalPatches?: boolean; approvedPatchHash?: string; approvedCandidateId?: 'a'|'b'; approvedRepo?: string; approvedBase?: string; error?: string; backend: 'local'|'sprites'; agent: 'codex'|'connector'; publishedUrl?: string; resources: string[]; cleanupPending: string[]; isPublic: boolean; cancelRequested: boolean }
export interface RunEvent { id: number; runId: string; at: string; stage: string; message: string; level: 'info'|'success'|'warning'|'error' }
export interface RunInput { title: string; report: string; fixture: 'booking'; isPublic?: boolean }
export const BOOKING_CRITERIA = [
  'Only one user can reserve the final seat, including overlapping requests.',
  'Repeated requests with the same idempotency key create one booking.',
  'Cancelling a booking restores capacity exactly once.',
  'A user cannot cancel another user’s booking.',
  'Capacity and active booking counts remain consistent after refresh.',
];
