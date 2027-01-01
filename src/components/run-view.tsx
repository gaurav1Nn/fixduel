import { useState, type KeyboardEvent } from 'react';
import dynamic from 'next/dynamic';
import { ArrowLeft, Check, Download, ExternalLink, LoaderCircle } from 'lucide-react';
import type { Candidate, Evaluation, Run, RunEvent } from '@/core/types';
import { readDiff } from './read-diff';
import { ACTIVE, LABELS, REPOSITORY, Status, Verdict, artifact, checkName, clock, passedCount, runStatus, seconds, short } from './shared';

// Keep the browser artwork separate from the plain React run and approval controls.
const DuelProgress = dynamic(() => import('./duel/duel-scene').then(m => m.DuelProgress));
const DuelResult = dynamic(() => import('./duel/duel-scene').then(m => m.DuelResult));

export type Tab = 'overview' | 'evidence' | 'changes' | 'activity';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'evidence', label: 'Evidence' },
  { id: 'changes', label: 'Changes' }, { id: 'activity', label: 'Activity' },
];
const letter = (c: Candidate) => c.id.toUpperCase();

interface Props {
  run: Run;
  events: RunEvent[];
  busy: boolean;
  isOwner?: boolean;
  onBack: () => void;
  onApprove: () => void;
  onCancel: () => void;
  onSelect: (candidate: 'a' | 'b') => void;
  onTogglePublic?: () => void;
  onPublish: () => void;
}

export function RunView({ run, events, busy, isOwner, onBack, onApprove, onCancel, onSelect, onTogglePublic, onPublish }: Props) {
  const [tab, setTab] = useState<Tab>('overview');
  const [shown, setShown] = useState<'a' | 'b'>(run.selectedCandidate || 'a');
  const candidate = run.candidates.find(c => c.id === shown);
  const waiting = run.status === 'awaiting_approval';

  function moveTab(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(TABS.findIndex(t => t.id === tab) + step + TABS.length) % TABS.length].id;
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  }

  return (
    <>
      <button className="back" onClick={onBack}><ArrowLeft size={16} aria-hidden />All duels</button>
      <div className="run-heading">
        <div>
          <h1>{run.title}</h1>
          <p className="run-meta">
            <Status status={runStatus(run)} />
            <span>{REPOSITORY}</span>
            {run.sourceHash && <span>version <code>{short(run.sourceHash)}</code></span>}
            <span>started {clock(run.createdAt)}</span>
            <span>{run.isPublic ? 'Public' : 'Private'}</span>
          </p>
        </div>
        <div className="next-actions">
          {isOwner && onTogglePublic && <button className="button small" disabled={busy} onClick={onTogglePublic}>{run.isPublic ? 'Make private' : 'Make public'}</button>}
          {isOwner && ACTIVE.includes(run.status) && <button className="button danger" disabled={busy} onClick={onCancel}>Cancel duel</button>}
        </div>
      </div>

      <Pipeline run={run} />

      <div className="tabs" role="tablist" aria-label="Run details" onKeyDown={moveTab}>
        {TABS.map(t => (
          <button key={t.id} id={`tab-${t.id}`} role="tab" aria-selected={tab === t.id} aria-controls="run-panel" tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      <div id="run-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'overview' && (waiting
          ? isOwner ? <Approval run={run} busy={busy} onApprove={onApprove} /> : <p className="note">The owner must approve these rules before this duel can start.</p>
          : <>
            {ACTIVE.includes(run.status) && <DuelProgress run={run} />}
            <NextStep run={run} busy={busy} isOwner={isOwner} onPublish={onPublish} />
            <Results run={run} />
            {!(hasStopped(run) && neverStarted(run)) && (
              <div className="fixes">
                {run.candidates.map(c => (
                  <Fix key={c.id} run={run} candidate={c} busy={busy} isOwner={isOwner} onSelect={() => onSelect(c.id)} onOpen={next => { setShown(c.id); setTab(next); }} />
                ))}
              </div>
            )}
            {run.identicalPatches && <p className="note">Both fixes came out identical, so they count as one solution.</p>}
          </>)}

        {tab === 'evidence' && <>
          <Picker run={run} shown={shown} onPick={setShown} />
          <Evidence run={run} candidate={candidate} name={`Fix ${shown.toUpperCase()}`} />
        </>}

        {tab === 'changes' && <>
          <Picker run={run} shown={shown} onPick={setShown} />
          {candidate?.reasoning && <p className="summary">{candidate.reasoning}</p>}
          {candidate?.diff ? <Diff text={candidate.diff} /> : <p className="empty">{candidate?.error ? `There is no patch. ${candidate.error}` : 'The patch appears here once this fix is written.'}</p>}
          {candidate?.patchHash && <p className="digest">Patch SHA-256 <code>{candidate.patchHash}</code></p>}
        </>}

        {tab === 'activity' && (events.length
          ? <ol className="activity">{events.map(e => <li key={e.id} className={e.level}><time dateTime={e.at} title={clock(e.at, true)}>{sinceStart(e.at, events[0].at)}</time><p>{e.message.replace(/\bCandidate ([AB])\b/g, 'Fix $1')}</p></li>)}</ol>
          : <p className="empty">Nothing has happened in this duel yet.</p>)}
      </div>
    </>
  );
}

const hasStopped = (run: Run) => run.status === 'failed' || run.status === 'cancelled';
const neverStarted = (run: Run) => run.candidates.every(c => c.status === 'pending');

function Pipeline({ run }: { run: Run }) {
  const settled = (states: string[]) => run.candidates.every(c => states.includes(c.status));
  const stopped = hasStopped(run);
  const steps = [
    { key: 'baseline', label: 'Reproduce the bug', done: !!run.baseline && run.status !== 'baseline' && !(stopped && neverStarted(run)) },
    { key: 'repairing', label: 'Write two fixes', done: settled(['evaluating', 'passed', 'failed', 'error']) },
    { key: 'evaluating', label: 'Run the same checks', done: settled(['passed', 'failed', 'error']) },
    { key: 'ready', label: 'Your review', done: run.status === 'published' },
  ];
  return (
    <section className="pipeline" aria-labelledby="pipeline-title">
      <h2 id="pipeline-title">Execution pipeline</h2>
      <ol>
        {steps.map(step => {
          const current = !step.done && run.status === step.key;
          const yours = current && step.key === 'ready' && !!run.selectedCandidate;
          const state = step.done ? 'Done' : yours ? 'Your turn' : current && step.key !== 'ready' ? 'Working' : stopped ? 'Not finished' : 'Not started';
          return (
            <li key={step.key} className={step.done ? 'done' : yours ? 'yours' : current ? 'current' : ''}>
              <span className="step-mark" aria-hidden>{step.done ? <Check size={14} strokeWidth={2.75} /> : current && step.key !== 'ready' ? <LoaderCircle size={14} className="spin" /> : null}</span>
              <span className="step-label">{step.label}</span>
              <span className="step-state">{state}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Approval({ run, busy, onApprove }: { run: Run; busy: boolean; onApprove: () => void }) {
  const [agreed, setAgreed] = useState(false);
  return (
    <section className="approval">
      <h2>Is this how the app should behave?</h2>
      <p>These rules are locked once you start. The original and both fixes are checked against them.</p>
      <ol className="criteria">{run.criteria.map(c => <li key={c}>{c}</li>)}</ol>
      <div className="reported"><h3>Reported bug</h3><p>{run.report}</p></div>
      <div className="approval-foot">
        <label><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />Yes, these rules are correct</label>
        <button className="button primary" disabled={!agreed || busy} onClick={onApprove}>Approve and start</button>
      </div>
    </section>
  );
}

function NextStep({ run, busy, isOwner, onPublish }: { run: Run; busy: boolean; isOwner?: boolean; onPublish: () => void }) {
  const chosen = run.candidates.find(c => c.id === run.selectedCandidate && c.status === 'passed');
  const rival = run.candidates.find(c => c.id !== run.selectedCandidate);
  if (run.error) return (
    <div className="next bad" role="status"><div><h2>{run.reason === 'neither_passed' ? 'No winner. Nothing ships.' : (run.reason && LABELS[run.reason]) || 'The duel stopped'}</h2><p>{run.error}</p></div><DuelResult run={run} /></div>
  );
  if (chosen && (run.status === 'ready' || run.status === 'published')) return (
    <div className={`next ${run.status === 'published' ? 'good' : 'turn'}`}>
      <div>
        <h2>{run.status === 'published' ? `Fix ${letter(chosen)} is on GitHub` : rival?.status === 'passed' ? `Both fixes passed. Fix ${letter(chosen)} is selected.` : `Fix ${letter(chosen)} wins. Your call.`}</h2>
        <p>{run.status === 'published' ? 'Review and merge the pull request there. Fixduel never merges for you.' : `It passed ${chosen.evaluation ? `all ${chosen.evaluation.checks.length} checks` : 'every check'}. Nothing is published until you approve it.`}</p>
      </div>
      <DuelResult run={run} />
      <div className="next-actions">
        <a className="button" href={artifact(run.id, `candidate-${chosen.id}.patch`)}><Download size={16} aria-hidden />Download patch</a>
        {run.status === 'published'
          ? run.publishedUrl && <a className="button primary" href={run.publishedUrl} target="_blank" rel="noreferrer">Open pull request</a>
          : isOwner && <button className="button primary" onClick={onPublish} disabled={busy}>Review &amp; publish</button>}
      </div>
    </div>
  );
  if (run.status === 'ready') return (
    <div className="next bad"><div><h2>No winner. Nothing ships.</h2><p>Neither fix passed every check. The table shows where each one failed.</p></div><DuelResult run={run} /></div>
  );
  return null;
}

/** The product's central view: one set of checks, three versions of the app. */
function Results({ run }: { run: Run }) {
  const columns: { key: string; name: string; short: string; evaluation?: Evaluation; blank: string }[] = [
    { key: 'original', name: 'Original', short: 'Original', evaluation: run.baseline, blank: 'Not run' },
    ...run.candidates.map(c => ({ key: c.id, name: `Fix ${letter(c)}`, short: letter(c), evaluation: c.evaluation, blank: c.status === 'error' ? 'No patch' : 'Not run' })),
  ];
  const checks = columns.find(c => c.evaluation)?.evaluation?.checks;
  if (!checks) return <p className="empty">{ACTIVE.includes(run.status) ? 'Results appear here as soon as the original app has been checked.' : 'This duel ended before any checks finished.'}</p>;
  return (
    <figure className="results">
      <table>
        <thead>
          <tr>
            <th scope="col">Check</th>
            {columns.map(c => <th scope="col" key={c.key} className={run.selectedCandidate === c.key ? 'chosen' : ''}><span className="wide">{c.name}</span><span className="narrow">{c.short}</span></th>)}
          </tr>
        </thead>
        <tbody>
          {checks.map((check, row) => (
            <tr key={check.id}>
              <th scope="row">{checkName(check)}</th>
              {columns.map(c => {
                // A version that never ran says so once, across the whole column.
                if (!c.evaluation) return row === 0 ? <td key={c.key} className="blank" rowSpan={checks.length}>{c.blank}</td> : null;
                const found = c.evaluation.checks.find(x => x.id === check.id);
                return <td key={c.key} className={run.selectedCandidate === c.key ? 'chosen' : ''}>{found && <Verdict passed={found.passed} inconclusive={found.inconclusive} />}</td>;
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Checks passed</th>
            {columns.map(c => <td key={c.key} className={run.selectedCandidate === c.key ? 'chosen' : ''}>{c.evaluation ? `${passedCount(c.evaluation)} of ${c.evaluation.checks.length}` : ''}</td>)}
          </tr>
        </tfoot>
      </table>
      <figcaption>A pass covers these scenarios only. It does not prove the whole app is free of bugs.</figcaption>
    </figure>
  );
}

function Fix({ run, candidate: c, busy, isOwner, onSelect, onOpen }: { run: Run; candidate: Candidate; busy: boolean; isOwner?: boolean; onSelect: () => void; onOpen: (tab: Tab) => void }) {
  const chosen = run.selectedCandidate === c.id;
  const text = c.reasoning || c.error || (c.status === 'repairing' ? 'The model is writing this fix now.' : 'This fix starts once the bug has been reproduced.');
  return (
    <section className="fix">
      <h2>Fix {letter(c)} <Status status={c.status} /></h2>
      <p>{text}</p>
      {(c.durationMs !== undefined || c.tokens) && (
        <dl>
          {c.durationMs !== undefined && <div><dt>Time to write</dt><dd>{seconds(c.durationMs)}</dd></div>}
          {!!c.tokens && <div><dt>Model tokens</dt><dd>{c.tokens.toLocaleString()}</dd></div>}
          {!!c.files.length && <div><dt>Files changed</dt><dd>{c.files.length}</dd></div>}
        </dl>
      )}
      <div className="fix-actions">
        {c.diff && <button className="link" onClick={() => onOpen('changes')}>See the changes</button>}
        {c.evaluation && <button className="link" onClick={() => onOpen('evidence')}>See the evidence</button>}
        {c.previewUrl && <a className="link" href={c.previewUrl} target="_blank" rel="noreferrer">Open the fixed app<ExternalLink size={14} aria-hidden /></a>}
        {isOwner && c.status === 'passed' && !chosen && run.status === 'ready' && <button className="button small" disabled={busy} onClick={onSelect}>Use fix {letter(c)} instead</button>}
      </div>
    </section>
  );
}

function Picker({ run, shown, onPick }: { run: Run; shown: 'a' | 'b'; onPick: (id: 'a' | 'b') => void }) {
  return (
    <div className="picker" role="group" aria-label="Choose a fix">
      {run.candidates.map(c => <button key={c.id} aria-pressed={shown === c.id} onClick={() => onPick(c.id)}>Fix {letter(c)}</button>)}
    </div>
  );
}

/** One row per check, so what the original did sits next to what the fix did. */
function Evidence({ run, candidate, name }: { run: Run; candidate?: Candidate; name: string }) {
  const before = run.baseline, after = candidate?.evaluation;
  const checks = (before || after)?.checks;
  if (!checks) return <p className="empty">Evidence appears here once the original app has been checked.</p>;
  const rows = checks.map(check => ({ check, was: before?.checks.find(c => c.id === check.id), now: after?.checks.find(c => c.id === check.id) }));
  const differs = rows.filter(r => r.was && r.now && r.was.passed !== r.now.passed);
  const same = rows.filter(r => !differs.includes(r));
  const table = (list: typeof rows) => (
    <ul className="evidence">
      {list.map(({ check, was, now }) => (
        <li key={check.id}>
          <h3>{checkName(check)}</h3>
          {[{ label: 'Original', found: was }, { label: name, found: now }].map(({ label, found }) => (
            <div key={label}>
              <p className="evidence-label">{label} {found && <Verdict passed={found.passed} inconclusive={found.inconclusive} />}</p>
              <p>{found ? found.detail : label === name && candidate?.error ? candidate.error : 'Not run'}</p>
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
  const problem = after?.infrastructureError || before?.infrastructureError;
  return (
    <>
      {!!differs.length && <><h2>What {name.toLowerCase().replace(/[ab]$/, x => x.toUpperCase())} changed</h2>{table(differs)}</>}
      {!!same.length && <><h2>{differs.length ? 'Same result as the original' : 'Every check'}</h2>{table(same)}</>}
      {problem && <p className="problem">{problem}</p>}
      <div className="captures">
        <Capture title="Original" evaluation={before} image={before?.screenshot && artifact(run.id, 'baseline/screenshot.png')} />
        <Capture title={name} evaluation={after} image={after?.screenshot && candidate && artifact(run.id, `${candidate.id}/screenshot.png`)} trace={after?.trace && candidate && artifact(run.id, `${candidate.id}/trace.zip`)} />
      </div>
    </>
  );
}

function Capture({ title, evaluation, image, trace }: { title: string; evaluation?: Evaluation; image?: string; trace?: string }) {
  if (!evaluation) return null;
  return (
    <figure>
      {image && <a href={image} target="_blank" rel="noreferrer"><img src={image} alt={`${title} app, captured during this run`} /></a>}
      <figcaption>
        <strong>{title}</strong> Check suite <code>{short(evaluation.suiteHash)}</code>, {evaluation.trials} completed double-booking trials.
        {evaluation.browserRace && <> Browser race captured {evaluation.browserRace.active} active bookings and {evaluation.browserRace.available} seats remaining.</>}
        {trace && <> <a href={trace}>Download browser trace</a></>}
      </figcaption>
    </figure>
  );
}

export function Diff({ text }: { text: string }) {
  return <>{readDiff(text).map((file, i) => {
    const count = (kind: string) => file.lines.filter(l => l.kind === kind).length;
    return (
      <section className="diff" key={i}>
        <header><strong>{file.path || 'Patch'}</strong><span className="pass">{count('added')} added</span><span className="fail">{count('removed')} removed</span></header>
        <div className="diff-lines" tabIndex={0} role="region" aria-label={`Changes in ${file.path || 'the patch'}`}>
          {file.lines.map((line, n) => line.kind === 'hunk'
            ? (n > 0 && <div key={n} className="hunk" aria-hidden>…</div>)
            : <div key={n} className={line.kind}><span aria-hidden>{line.before}</span><span aria-hidden>{line.after}</span><code>{line.text || ' '}</code></div>)}
        </div>
      </section>
    );
  })}</>;
}

/** Time since the run began: how long things took matters more than the hour. */
function sinceStart(at: string, start: string) {
  const total = Math.max(0, Math.round((Date.parse(at) - Date.parse(start)) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
