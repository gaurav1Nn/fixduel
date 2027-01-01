import type {Run} from '../core/types';
import type {RepositoryReview} from '../repository/review';
import {readDiff} from './read-diff';

interface Excerpt {
  path: string;
  lines: {side:'removed'|'added'; number:number; text:string}[];
}
type Source = {id:'a'|'b'};
interface Patch {
  agents: (Source & {cause:string})[];
  hunks: Excerpt[];
}
interface Failure {
  name: string;
  original: string;
  results: (Source & {detail:string})[];
}
interface DiagnosisData {
  report?: string;
  failures: Failure[];
  patches: Patch[];
}

// This client-side preview must never import server environment variables or Node crypto.
function displayText(run:Run) {
  const privateRoots = [run.repositoryProfile?.repository.path, run.repositoryProfile?.acceptance.directory];
  return (value:string, limit = 480) => {
    for (const root of privateRoots) if (root) value = value.replaceAll(root, '[private path]');
    const safe = value
      .replace(/\b(?:Bearer\s+|FlyV1\s+|gh[pousr]_|github_pat_|sk-|fm2_|proof_owner=)[\w.\-+/=:]+/gi, '[redacted]')
      .replace(/\b(?:password|token|secret|api[_-]?key)\s*[:=]\s*["']?[^\s"']+/gi, '[redacted]')
      .replace(/(?:file:\/\/|\b[A-Za-z]:[\\/]|\\\\|(?<![\w./-])\/(?:Users|home|private|tmp|var|opt|usr|workspace|workspaces|root|Volumes|mnt|media|srv|app|data)\/)[^\s"'<>`]+/g, '[private path]')
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
    return safe.length > limit ? safe.slice(0, limit) + '…' : safe;
  };
}

function excerpts(diff:string, preferred:string | undefined, text:ReturnType<typeof displayText>) {
  const files = readDiff(diff).sort((a,b) => Number(b.path === preferred) - Number(a.path === preferred));
  const samples: Excerpt[] = [];
  for (const file of files) {
    if (!file.path) continue;
    let hunk: Excerpt | undefined;
    let removed = 0, added = 0;
    for (const line of file.lines) {
      if (line.kind === 'hunk') {
        if (samples.length === 4) return samples;
        hunk = {path: text(file.path), lines: []};
        removed = added = 0;
      } else if (hunk && (line.kind === 'removed' || line.kind === 'added')) {
        const number = line.kind === 'removed' ? line.before : line.after;
        if (!number || !Number.isSafeInteger(number)) continue;
        if ((line.kind === 'removed' ? ++removed : ++added) > 3) continue;
        if (!hunk.lines.length) samples.push(hunk);
        hunk.lines.push({side:line.kind, number, text:text(line.text.slice(1), 240)});
      }
    }
  }
  return samples;
}

/** Pair observed failures with fresh checks by ID. A patch is evidence at the whole-change level. */
export function diagnosisData(run:Run, review:RepositoryReview): DiagnosisData | undefined {
  if (!run.repositoryReport || !run.repository || !review.observedFailures.length) return;
  const text = displayText(run);
  const reported = run.qa?.cases.find(c => c.id === 'report-case');
  // Prioritize the module exercised directly by the approved scenario adapter.
  const preferred = !reported ? undefined : reported.input.kind === 'charge' ? 'src/price.mjs'
    : reported.input.kind === 'receipt' ? 'src/receipt.mjs' : 'booking.mjs';
  const original = [...review.observedFailures].sort((a,b) => Number(b.id === reported?.id) - Number(a.id === reported?.id));
  const failures: Failure[] = original.map(c => ({name:text(c.name), original:text(c.detail), results:[]}));
  const patches = new Map<string, Patch>();
  for (const candidate of review.candidates) {
    if (!candidate.verified || candidate.integrity !== 'verified' || !candidate.explanation?.cause) continue;
    const {id} = candidate;
    const change = run.candidates.find(c => c.id === id);
    const record = run.repositoryReport.candidates.find(c => c.id === id);
    const checked = record?.attempts.at(-1)?.verification;
    if (!checked?.passed || !change?.diff || !change.patchHash || change.patchHash !== record?.evaluatedPatchHash) continue;
    const results = new Map(checked.checks.filter(c => c.passed).map(c => [c.id, c.detail]));
    if (original.some(c => !results.has(c.id))) continue;
    original.forEach((c,i) => failures[i].results.push({id, detail:text(results.get(c.id)!)}));
    const patch: Patch = patches.get(change.patchHash) ?? {agents:[], hunks:excerpts(change.diff, preferred, text)};
    patch.agents.push({id, cause:text(candidate.explanation.cause)});
    patches.set(change.patchHash, patch);
  }
  if (!patches.size) return;
  return {
    report: reported && original[0].id === reported.id ? undefined : text(run.report, 280),
    failures,
    patches: [...patches.values()],
  };
}
