import { resolve, join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { createTwoFilesPatch } from 'diff';
import { Store, getStore,type ExecutionClaim } from './store';
import {beginExecution,type ExecutionLease} from './execution';
import { digest, publicError, criteriaDigest } from './policy';
import { evaluate } from './evaluator';
import { LocalSandbox } from '../platform/local';
import { SpritesSandbox } from '../platform/sprites';
import { repair } from '../agent/repair';
import type { Workspace, Sandbox } from '../platform/types';
import type { RunReason } from './types';
import { publicationManifest } from './publish';
import { holdCoordinatorAwake } from '../platform/coordinator';

const jobs = globalThis as unknown as { proofJobs?: Map<string, AbortController>; proofRecovered?: boolean };
export const activeJobs = () => jobs.proofJobs ??= new Map();
export const dataRoot = () => resolve(/*turbopackIgnore: true*/ process.env.PROOF_DATA_DIR || '.proof');
export const artifactRoot = (id: string) => join(dataRoot(), 'artifacts', id);

/** Run interrupted-job recovery once per process (idempotent, no external network calls). */
export function ensureRecovered(store: Store = getStore()): void {
  if (jobs.proofRecovered) return;
  jobs.proofRecovered = true;
  try {
    store.recoverInterrupted();
  } catch (error) {
    jobs.proofRecovered = false;
    throw error;
  }
}

export function isLocalBackendBlocked(backend: 'local' | 'sprites', env: NodeJS.ProcessEnv = process.env): boolean {
  return backend === 'local' && (env.NODE_ENV === 'production' || Boolean(env.FLY_APP_NAME)) && env.PROOF_ALLOW_LOCAL_IN_PROD !== '1';
}

export interface ExecuteDeps {
  executionLease?:ExecutionLease;
  sandbox?: Sandbox;
  sandboxForPrefix?: (prefix: string) => Sandbox;
  evaluateFn?: typeof evaluate;
  repairFn?: typeof repair;
  dataDir?: string;
  wallTimeMs?: number;
  keepAwake?: () => Promise<() => Promise<void>>;
}

class RunFailure extends Error {
  constructor(message: string, public reason: RunReason) {
    super(message);
    this.name = 'RunFailure';
  }
}

export function launch(id: string,claim?:ExecutionClaim) {
  if (activeJobs().has(id)) throw new Error('Run is already active.');
  const store = getStore();
  if (activeJobs().size) throw new Error('Another run is still finishing or cleaning up.');
  const run = store.require(id);
  if (run.fixture!=='repository' && isLocalBackendBlocked(run.backend)) {
    throw new Error('Local execution backend is disabled on deployed environments. Configure Fly.io Sprites.');
  }
  const controller = new AbortController();
  const lease=beginExecution(store,id,controller,claim);
  activeJobs().set(id, controller);
  const execution=run.fixture==='repository'
    ? import('../repository/dashboard').then(({executeRepositoryRun})=>executeRepositoryRun(id,store,controller,{executionLease:lease}))
    : executeRun(id, store, controller,{executionLease:lease});
  void execution.catch(error=>{try{store.mutate(id,r=>{if(['queued','baseline','repairing','evaluating'].includes(r.status)){r.status='failed';r.reason='error';r.error=publicError(error);}});store.event(id,'failed',publicError(error),'error');}catch{}}).finally(() => {lease.release();activeJobs().delete(id);});
}

export function abortRun(id: string) {
  getStore().cancel(id);
  activeJobs().get(id)?.abort();
}

export async function cleanupPendingResources(
  store: Store,
  backend: 'local' | 'sprites',
  sandboxForPrefix: (prefix: string) => Sandbox = (prefix) => backend === 'sprites' ? new SpritesSandbox(prefix) : new LocalSandbox()
): Promise<{ deleted: string[]; failed: Array<{ resourceId: string; error: string }> }> {
  const deleted: string[] = [];
  const failed: Array<{ resourceId: string; error: string }> = [];
  for (const item of store.pendingResources(backend)) {
    const sb = sandboxForPrefix(item.prefix);
    try {
      if (sb.deleteById) {
        await sb.deleteById(item.resourceId);
      } else {
        await sb.destroy({ id: item.resourceId, evaluationToken: '' });
      }
      store.releaseResource(item.runId, item.resourceId);
      store.event(item.runId, 'cleanup', `Removed leftover resource ${item.resourceId}.`, 'info');
      deleted.push(item.resourceId);
    } catch (e) {
      const msg = publicError(e);
      store.event(item.runId, 'cleanup', `Could not remove leftover resource ${item.resourceId}. ${msg}`, 'warning');
      failed.push({ resourceId: item.resourceId, error: msg });
    }
  }
  return { deleted, failed };
}

export async function recoverAndCleanup(
  store: Store,
  sandboxForPrefix?: (prefix: string) => Sandbox
) {
  const recovered = store.recoverInterrupted();
  const localCleanup = await cleanupPendingResources(store, 'local', sandboxForPrefix);
  const spriteCleanup = await cleanupPendingResources(store, 'sprites', sandboxForPrefix);
  return {
    recovered,
    deleted: [...localCleanup.deleted, ...spriteCleanup.deleted],
    failed: [...localCleanup.failed, ...spriteCleanup.failed],
  };
}

export async function executeRun(id: string, store: Store, controller: AbortController, deps: ExecuteDeps = {}) {
  const initial = store.require(id);
  const lease=deps.executionLease??beginExecution(store,id,controller);
  const prefix = `proof-${id.replaceAll('-', '').slice(0, 10)}`;
  const rootDir = deps.dataDir ?? dataRoot();
  const artifactsDir = join(rootDir, 'artifacts', id);
  const sandboxFactory = deps.sandboxForPrefix ?? ((p: string) => initial.backend === 'sprites' ? new SpritesSandbox(p) : new LocalSandbox(join(rootDir, 'workspaces')));
  const sandbox: Sandbox = deps.sandbox ?? sandboxFactory(prefix);
  const evaluateFn = deps.evaluateFn ?? evaluate;
  const repairFn = deps.repairFn ?? repair;
  const workspaces: Workspace[] = [];
  const destroyed = new Set<string>();
  let keep: Workspace | undefined;
  let releaseHold: (() => Promise<void>) | undefined;
  let timedOut = false;
  const deadline = setTimeout(() => { timedOut = true; controller.abort(new Error('Run exceeded its time budget.')); }, deps.wallTimeMs ?? 900_000);

  const isCancelled = () => {
    if (controller.signal.aborted && !timedOut) return true;
    try { return store.require(id).cancelRequested; } catch { return false; }
  };
  const check = () => {
    lease.check();
    if (timedOut) throw new RunFailure('Run exceeded its 15-minute execution budget.', 'timeout');
    const r = store.require(id);
    if (controller.signal.aborted || r.cancelRequested || r.status === 'cancelled') throw new Error('Run cancelled.');
    if (r.approvedCriteriaHash !== criteriaDigest(r.criteria)) throw new RunFailure('Acceptance criteria changed after approval.', 'error');
  };
  const update = (fn: (r: ReturnType<Store['require']>) => void) => store.mutate(id, r => {
    lease.check();
    if (controller.signal.aborted || r.cancelRequested || r.status === 'cancelled') throw new Error('Run cancelled.');
    if (r.approvedCriteriaHash !== criteriaDigest(r.criteria)) throw new RunFailure('Acceptance criteria changed after approval.', 'error');
    fn(r);
  });
  const event = (stage: string, message: string, level: 'info' | 'success' | 'warning' | 'error' = 'info') => {
    store.event(id, stage, publicError(new Error(message)), level);
  };
  const safeDestroy = async (w: Workspace) => {
    if (destroyed.has(w.id)) return;
    try {
      await sandbox.destroy(w);
      destroyed.add(w.id);
      store.releaseResource(id, w.id);
    } catch (e) {
      event('cleanup', `Cleanup needs attention for ${w.id}. ${publicError(e)}`, 'warning');
    }
  };
  const trackCreated = (workspaceId: string) => {
    if (!workspaces.some(w => w.id === workspaceId)) {
      workspaces.push({ id: workspaceId, evaluationToken: '' });
    }
    store.trackResource(id, workspaceId);
  };

  try {
    if (isLocalBackendBlocked(initial.backend)) {
      throw new RunFailure('Local execution backend is disabled on deployed environments. Configure Fly.io Sprites.', 'error');
    }
    check();
    releaseHold = await (deps.keepAwake ?? holdCoordinatorAwake)();
    check();
    // Release any stale preview or leftover resource from earlier runs so the
    // coordinator stays within the three-Sprite Free limit.
    const priorPending = store.pendingResources(initial.backend).filter(p => p.runId !== id);
    if (priorPending.length > 0) {
      const cleaned = await cleanupPendingResources(store, initial.backend, p => (deps.sandbox && p === prefix) ? deps.sandbox : sandboxFactory(p));
      if (cleaned.failed.length > 0 && initial.backend === 'sprites') {
        const names = cleaned.failed.map(f => f.resourceId).join(', ');
        throw new RunFailure(`Could not release prior Sprite resources before starting: ${names}. Delete them manually to stay within the 3-Sprite Free limit.`, 'infrastructure');
      }
    }

    store.transition(id, 'baseline');
    event('baseline', `Preparing the owned booking fixture on ${sandbox.kind === 'sprites' ? 'Fly.io Sprites' : 'local development processes'}.`);

    const a = await sandbox.create(`${prefix}-a`, trackCreated);
    trackCreated(a.id);
    const aIdx = workspaces.findIndex(w => w.id === a.id);
    if (aIdx >= 0) workspaces[aIdx] = a; else workspaces.push(a);

    const original = await sandbox.read(a, 'booking.mjs');
    const server = await sandbox.read(a, 'server.mjs');
    update(r => { r.baselineFiles = [{ path: 'booking.mjs', hash: digest(original) }, { path: 'server.mjs', hash: digest(server) }]; });
    const b = await sandbox.fork(a, `${prefix}-b`, trackCreated);
    trackCreated(b.id);
    const bIdx = workspaces.findIndex(w => w.id === b.id);
    if (bIdx >= 0) workspaces[bIdx] = b; else workspaces.push(b);

    update(r => { r.sourceHash = digest(original); });
    event('baseline', 'Both workspaces share the same source baseline.');

    const url = await sandbox.start(a, controller.signal);
    check();
    const baseline = await evaluateFn(url, a.evaluationToken, join(artifactsDir, 'baseline'), controller.signal);
    update(r => { r.baseline = baseline; });
    await mkdir(artifactsDir, { recursive: true });
    await writeFile(join(artifactsDir, 'baseline.json'), JSON.stringify(baseline, null, 2));

    if (baseline.timeout) {
      throw new RunFailure(baseline.infrastructureError || 'Baseline evaluation timed out.', 'timeout');
    }
    if (baseline.infrastructureError) {
      throw new RunFailure(baseline.infrastructureError, 'infrastructure');
    }
    if (baseline.inconclusive) {
      throw new RunFailure('Baseline race trials did not overlap. Evidence is inconclusive.', 'inconclusive');
    }
    if (baseline.passed || baseline.checks.find(c => c.id === 'race')?.passed !== false) {
      throw new RunFailure('The reported race was not reproduced. No repair was attempted.', 'not_reproduced');
    }

    event('baseline', `Bug reproduced. ${baseline.checks.filter(c => !c.passed).length} of ${baseline.checks.length} business checks failed.`, 'success');
    store.transition(id, 'repairing');

    const repairs = await Promise.allSettled(initial.candidates.map(async (candidate, i) => {
      const workspace = i === 0 ? a : b;
      const start = Date.now();
      update(r => { r.candidates[i].status = 'repairing'; r.candidates[i].resource = workspace.id; });
      event('repairing', `${candidate.name} started a real ${initial.agent} repair attempt.`);
      try {
        const result = await repairFn({
          source: original,
          report: initial.report,
          criteria: initial.criteria,
          strategy: i === 0
            ? 'Make the smallest correct atomic allocation and identity fix.'
            : 'Develop an independent implementation with an explicit transaction or serialized reservation boundary. Preserve the contract.',
          directory: join(rootDir, 'agent', id, candidate.id),
          signal: controller.signal,
          provider: initial.agent,
        });
        check();
        for (const f of result.files) await sandbox.write(workspace, f.path, f.content);
        const changed = result.files.map(f => createTwoFilesPatch(f.path, f.path, original, f.content, 'baseline', candidate.name)).join('\n');
        const hash = digest(JSON.stringify(result.files));
        update(r => {
          Object.assign(r.candidates[i], {
            files: result.files,
            diff: changed,
            patchHash: hash,
            reasoning: result.summary,
            tokens: result.tokens,
            model: result.model,
            durationMs: Date.now() - start,
            status: 'evaluating',
          });
        });
        await writeFile(join(artifactsDir, `candidate-${candidate.id}.patch`), changed);
        event('repairing', `${candidate.name} produced a patch. It still needs independent evaluation.`, 'success');
      } catch (e) {
        if (isCancelled()) throw e;
        const msg = publicError(e);
        update(r => {
          r.candidates[i].status = 'error';
          r.candidates[i].error = msg;
          r.candidates[i].durationMs = Date.now() - start;
        });
        event('repairing', `${candidate.name} could not produce a repair. ${msg}`, 'error');
      }
    }));
    const rejected = repairs.find(result => result.status === 'rejected');
    check();
    if (rejected?.status === 'rejected') throw rejected.reason;

    check();
    // Detect identical patches produced by both candidates.
    const postRepair = store.require(id);
    const [candA, candB] = postRepair.candidates;
    if (candA.patchHash && candB.patchHash && candA.patchHash === candB.patchHash) {
      update(r => { r.identicalPatches = true; });
      event('repairing', 'Both candidates produced identical patches.', 'info');
    }

    // Both patches are saved before deleting B; B is deleted before creating any evaluator.
    await safeDestroy(b);
    if (!destroyed.has(b.id)) throw new RunFailure('Candidate B could not be deleted. No additional worker was created.', 'infrastructure');
    event('evaluating', 'Candidate B archived. Its resource slot is released for clean evaluation.');
    store.transition(id, 'evaluating');

    for (let i = 0; i < 2; i++) {
      check();
      const candidate = store.require(id).candidates[i];
      if (candidate.status === 'error') continue;
      const e = await sandbox.fork(a, `${prefix}-eval-${candidate.id}`, trackCreated);
      trackCreated(e.id);
      const eIdx = workspaces.findIndex(w => w.id === e.id);
      if (eIdx >= 0) workspaces[eIdx] = e; else workspaces.push(e);
      try {
        // Local forks copy current A, so restore the baseline before applying the
        // candidate. On Sprites, fork always uses the original checkpoint.
        await sandbox.write(e, 'booking.mjs', original);
        for (const file of candidate.files) await sandbox.write(e, file.path, file.content);
        const target = await sandbox.start(e, controller.signal);
        const result = await evaluateFn(target, e.evaluationToken, join(artifactsDir, candidate.id), controller.signal);
        check();
        update(r => {
          const c = r.candidates[i];
          c.evaluation = result;
          c.evaluatedPatchHash = c.patchHash;
          c.status = result.passed ? 'passed' : 'failed';
          c.error = result.infrastructureError;
          c.releaseHash = digest(JSON.stringify(publicationManifest(r, c)));
        });
        await writeFile(join(artifactsDir, `candidate-${candidate.id}.json`), JSON.stringify(result, null, 2));
        event('evaluating', `${candidate.name}: ${result.checks.filter(c => c.passed).length}/${result.checks.length} checks passed.${result.infrastructureError ? ' Browser evidence failed.' : ''}`, result.passed ? 'success' : 'warning');
      } catch (err) {
        if (isCancelled()) throw err;
        const msg = publicError(err);
        update(r => { r.candidates[i].status = 'error'; r.candidates[i].error = msg; });
        event('evaluating', `${candidate.name} evaluation failed. ${msg}`, 'error');
      } finally {
        await safeDestroy(e);
      }
      if (!destroyed.has(e.id)) throw new RunFailure('The evaluation worker could not be deleted. No additional worker was created.', 'infrastructure');
    }

    check();
    const run = store.require(id);
    const best = run.candidates.filter(c => c.status === 'passed').sort((x, y) => x.diff.length - y.diff.length)[0];
    if (best) {
      await safeDestroy(a);
      update(r => { r.selectedCandidate = best.id; });
      try {
        if (!destroyed.has(a.id)) throw new Error('The baseline worker could not be deleted. No preview was created.');
        const preview = await sandbox.create(`${prefix}-preview`, trackCreated);
        trackCreated(preview.id);
        const pIdx = workspaces.findIndex(w => w.id === preview.id);
        if (pIdx >= 0) workspaces[pIdx] = preview; else workspaces.push(preview);
        for (const f of best.files) await sandbox.write(preview, f.path, f.content);
        await sandbox.start(preview, controller.signal);
        update(r => {
          r.candidates.find(c => c.id === best.id)!.previewUrl = preview.url;
        });
        keep = preview;
        event('review', 'A verified patch is ready for your review. The synthetic preview is available.', 'success');
      } catch (previewErr) {
        if (isCancelled()) throw previewErr;
        // Never fail an already-verified passing repair solely because the optional preview failed to boot.
        event('review', `A verified patch is ready for your review, but the optional preview could not start. ${publicError(previewErr)}`, 'warning');
      }
      store.transition(id, 'ready');
    } else {
      event('review', 'Neither candidate passed all required checks. The evidence is preserved; no patch can be published.', 'warning');
      store.transition(id, 'ready', 'neither_passed');
    }
  } catch (e) {
    const cancelled = isCancelled();
    if(cancelled&&!['ready','failed','published','cancelled'].includes(store.require(id).status))store.cancel(id);
    if (!cancelled) {
      const reason: RunReason = timedOut ? 'timeout' : e instanceof RunFailure ? e.reason : 'error';
      store.mutate(id, r => {
        if (r.cancelRequested || r.status === 'cancelled') return;
        r.status = 'failed';
        r.reason = reason;
        r.error = publicError(e);
      });
    }
    event(cancelled ? 'cancelled' : 'failed', cancelled ? 'Run cancelled. Cleaning up owned resources.' : publicError(e), cancelled ? 'warning' : 'error');
  } finally {
    try{
      clearTimeout(deadline);
      for (const w of workspaces) {
        if (w !== keep || store.require(id).status !== 'ready') await safeDestroy(w);
      }
      try { await releaseHold?.(); } catch (error) { event('cleanup', publicError(error), 'warning'); }
    }finally{lease.release();}
  }
}
