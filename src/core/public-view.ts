import type { Run, RunEvent, Evaluation } from './types';
import { redactPrivateText } from './policy';

const evaluation = (value?: Evaluation,text:(value:string)=>string=redactPrivateText) => value && ({
  checks: value.checks.map(check => ({ ...check, name:text(check.name),detail: text(check.detail) })),
  passed: value.passed, startedAt: value.startedAt, durationMs: value.durationMs,
  screenshot: value.screenshot, trace: value.trace, suiteHash: value.suiteHash,
  trials: value.trials, browserRace: value.browserRace, infrastructureError: value.infrastructureError && text(value.infrastructureError),
  timeout: value.timeout, inconclusive: value.inconclusive,
});

/** The owner chooses public evidence. Internal execution and approval state stays private. */
export function publicRun(run: Run): Run {
  const text=(value:string)=>redactPrivateText(value,[run.repositoryProfile?.repository.path??'',run.repositoryProfile?.acceptance.directory??'']);
  return {
    id: run.id, title: text(run.title), report: text(run.report), fixture: run.fixture,
    status: run.status, reason: run.reason, createdAt: run.createdAt, updatedAt: run.updatedAt,
    criteria: run.criteria.map(text), sourceHash: run.sourceHash, baseline: evaluation(run.baseline,text),
    candidates: run.candidates.map(candidate => ({
      id: candidate.id, name: text(candidate.name), strategy: text(candidate.strategy), status: candidate.status,
      files: [], diff: text(candidate.diff), patchHash: candidate.patchHash,
      reasoning: candidate.reasoning && text(candidate.reasoning), evaluation: evaluation(candidate.evaluation,text),
      durationMs: candidate.durationMs, tokens: candidate.tokens, model: candidate.model&&text(candidate.model),
      error: candidate.error && text(candidate.error),
    })),
    repository:run.repository?{...run.repository,name:text(run.repository.name),criteria:run.repository.criteria.map(text),github:undefined}:undefined,
    selectedCandidate: run.selectedCandidate, identicalPatches: run.identicalPatches,
    error: run.error && text(run.error), backend: run.backend, agent: run.agent, repairers: run.repairers,
    isPublic: true, resources: [], cleanupPending: [], cancelRequested: run.cancelRequested,
  };
}

export function publicEvents(events: RunEvent[],run?:Run): RunEvent[] {
  return events.filter(event => event.stage !== 'cleanup').map(event => ({ ...event, message: redactPrivateText(event.message,[run?.repositoryProfile?.repository.path??'',run?.repositoryProfile?.acceptance.directory??'']).replace(/proof-[a-z0-9]+-[a-z0-9-]+/g, '[worker]') }));
}
