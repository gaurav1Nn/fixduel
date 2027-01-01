export type RunStatus = 'checked' | 'awaiting_approval' | 'queued' | 'baseline' | 'repairing' | 'evaluating' | 'ready' | 'failed' | 'cancelled' | 'published';
export type RunReason = 'not_reproduced' | 'interrupted' | 'timeout' | 'infrastructure' | 'inconclusive' | 'neither_passed' | 'error';
export type CandidateStatus = 'pending' | 'repairing' | 'evaluating' | 'passed' | 'failed' | 'error';
export interface PatchFile { path: string; content: string; mode?: '100644'|'100755' }
export interface Check { id: string; name: string; passed: boolean; detail: string; durationMs: number; inconclusive?: boolean; timeout?: boolean; infrastructureError?: boolean }
export interface Evaluation { checks: Check[]; passed: boolean; startedAt: string; durationMs: number; screenshot?: string; trace?: string; suiteHash: string; trials: number; browserRace?: { statuses: number[]; active: number; available: number }; infrastructureError?: string; timeout?: boolean; inconclusive?: boolean }
export interface Candidate { id: 'a' | 'b'; name: string; strategy: string; status: CandidateStatus; files: PatchFile[]; diff: string; patchHash?: string; evaluatedPatchHash?: string; reasoning?: string; evaluation?: Evaluation; durationMs?: number; tokens?: number; model?: string; error?: string; previewUrl?: string; resource?: string; releaseHash?: string }
export type Priority = 'urgent'|'normal'|'low';
export interface Run {
  priority?:Priority;
  blocker?:string;
  statusAt?:string;
  monitored?:boolean;
  repairFrom?:string;
  memoryNotes?:string[];
  /** Who writes each fix in a repository duel. Codex writes both when this is absent. */
  repairers?:import('../repository/repairers').Repairers;
  qa?:import('../repository/qa').QaPlan; id: string; title: string; report: string; fixture: 'booking'|'repository'; repository?: RepositorySummary; repositoryProfile?: RepoProfile; repositoryReport?: RepositoryRun; status: RunStatus; reason?: RunReason; createdAt: string; updatedAt: string; criteria: string[]; approvedCriteriaHash?: string; sourceHash?: string; baseline?: Evaluation; candidates: Candidate[]; selectedCandidate?: 'a'|'b'; identicalPatches?: boolean; approvedPatchHash?: string; approvedCandidateId?: 'a'|'b'; approvedRepo?: string; approvedBase?: string; error?: string; backend: 'local'|'sprites'; agent: 'codex'|'connector'|'openai'; baselineFiles?: {path:string;hash:string}[]; publicationTarget?: {repo:string;base:string}; approvedReleaseHash?: string; publication?: {candidate:string;hash:string;url:string}; publishedUrl?: string; resources: string[]; cleanupPending: string[]; isPublic: boolean; cancelRequested: boolean }
export interface RunEvent { id: number; runId: string; at: string; stage: string; message: string; level: 'info'|'success'|'warning'|'error' }
export interface RunInput { title: string; report: string; fixture: 'booking'; isPublic?: boolean }
export const BOOKING_CRITERIA = [
  'Only one user can reserve the final seat, including overlapping requests.',
  'Repeated requests with the same idempotency key create one booking.',
  'Cancelling a booking restores capacity exactly once.',
  'A user cannot cancel another user’s booking.',
  'Capacity and active booking counts remain consistent after refresh.',
];
import type {RepoProfile} from '../repository/profile';
import type {RepositorySummary} from '../repository/catalog';
import type {RepositoryRun} from '../repository/engine';
