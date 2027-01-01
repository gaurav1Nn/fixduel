import type { Candidate, Run } from '@/core/types';
import type { RepositoryReview } from '@/repository/review';
import { providerName } from '@/repository/repairers';

type Id = Candidate['id'];
export type Pose = 'inspect' | 'write' | 'wait' | 'present' | 'broken';
export type Scene = { a: Pose; b: Pose; scan?: Id };
interface Progress { heading: string; detail: string; note?: string; art: Scene }

const inspectors: Scene = { a: 'inspect', b: 'inspect' };
const waiting: Scene = { a: 'wait', b: 'wait' };

function patchFailed({ status, evaluation }: Candidate) {
  return status === 'failed' && !evaluation?.infrastructureError && !evaluation?.timeout && !evaluation?.inconclusive;
}

/** The animation follows the latest snapshot, including retries and skipped steps. */
export function progressFor(run: Run): Progress | null {
  if (run.cancelRequested || run.qa?.mode === 'replay') return null;
  if (run.status === 'queued') {
    return { heading: 'Waiting to start', detail: 'The original version will be checked first.', art: waiting };
  }
  if (run.status === 'baseline') {
    return {
      heading: 'Reproducing the bug',
      detail: run.fixture === 'repository' ? 'Checking the original commit against the approved rules.' : 'Trying to book the last seat twice.',
      art: inspectors,
    };
  }
  if (run.status !== 'repairing' && run.status !== 'evaluating') return null;

  // In booking, “evaluating” also means a patch is queued until both writers finish.
  // Repository checks instead run inside each individual repair attempt.
  const testing = (run.fixture === 'repository' || run.status === 'evaluating')
    ? run.candidates.find(c => c.status === 'evaluating') : undefined;
  const art: Scene = { ...waiting };
  for (const c of run.candidates) {
    if (patchFailed(c)) art[c.id] = 'broken';
    if (c.status === 'repairing') art[c.id] = 'write';
  }
  if (testing) {
    const other = run.candidates.find(c => c.id !== testing.id);
    const count = run.baseline?.checks.length;
    const suite = count && count > 1 ? count + ' checks' : 'checks';
    return {
      heading: 'Testing Fix ' + testing.id.toUpperCase(),
      detail: 'Both fixes face the same ' + suite + '.',
      note: other && (other.status === 'pending' || other.status === 'evaluating')
        ? 'Fix ' + other.id.toUpperCase() + ' is waiting.' : undefined,
      art: { ...art, scan: testing.id },
    };
  }

  const writers = run.candidates.filter(c => c.status === 'repairing');
  if (writers.length) {
    return {
      heading: writers.length === 2 ? 'Writing two fixes' : (run.repairers ? providerName(run.repairers[writers[0].id]) + ' is writing Fix ' : 'Writing Fix ') + writers[0].id.toUpperCase(),
      detail: 'Each strategy works from the original code and the same bug report.',
      art,
    };
  }
  if (run.candidates.every(c => c.status === 'pending')) {
    return { heading: 'Checking the original', detail: 'Collecting results from the approved checks.', art: inspectors };
  }
  return { heading: 'Preparing the next step', detail: 'Saving the latest results and evidence.', art };
}

export function resultFor(run: Run, review?: RepositoryReview): Scene | null {
  if (run.cancelRequested || (run.status !== 'ready' && run.status !== 'failed')) return null;
  const neither = run.reason === 'neither_passed';
  const art = { ...waiting };
  for (const c of run.candidates) {
    if (patchFailed(c)) art[c.id] = 'broken';
    if (!neither && c.status === 'passed' && (run.fixture === 'booking' || review?.candidates.some(r => r.id === c.id && r.verified))) {
      art[c.id] = 'present';
    }
  }
  if (neither) return art.a === 'broken' || art.b === 'broken' ? art : null;
  return run.status === 'ready' && run.selectedCandidate && art[run.selectedCandidate] === 'present' ? art : null;
}
