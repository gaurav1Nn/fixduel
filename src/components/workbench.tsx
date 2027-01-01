'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Run, RunEvent } from '@/core/types';
import { RepairDemo } from './demo/repair-demo';
import { Challenge } from './demo/challenge';
import {Inbox} from './inbox';
import {useBriefing} from './briefing';
import {Usage} from './usage';
import {BugPatterns} from './bug-patterns';
import {PrReviews} from './pr-reviews';
import {VoiceInput} from './voice-input';
import { IssueIntake } from './issue-intake';
import { RunView } from './run-view';
import { RepositoryRunView } from './repository-run-view';
import type {RepositorySummary} from '@/repository/catalog';
import { Dialog, REPOSITORY, Status, passedCount, runStatus } from './shared';
import { WrittenBest } from './written-best';
import GitHubSetup from './github-setup';
import type { Duel } from '@/repository/repairers';
import type { ClaudeAccess } from '@/repository/claude';

type Integrations = { owner: boolean; backend: 'local' | 'sprites'; agent: string; sprites: boolean; model: boolean; github: boolean; githubConnected?: boolean; repository?: string; branch?: string; codex?: boolean; claude?: ClaudeAccess };
type Modal = 'new' | 'access' | 'publish';

/** The server answered and said no. Anything else means it could not be reached. */
class ApiError extends Error {}
async function api(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal } : undefined);
  const data = await response.json();
  if (!response.ok) throw new ApiError(data.error || 'The request failed.');
  return data;
}

// Each run has its own address (#/runs/<id>), so refresh, Back and shared links work.
const readRoute = () => {
  const [page, id] = window.location.hash.replace(/^#\/?/, '').split('/');
  return { page: page === 'connections'||page==='inbox'||page==='usage'||page==='patterns'||page==='reviews' ? page : 'runs', id: page === 'runs' ? id : undefined };
};
const go = (path: string) => { window.location.hash = `/${path}`; };
const INTRO_KEY = 'proof-intro-hidden';

export default function Workbench() {
  const [route, setRoute] = useState<{ page: string; id?: string }>({ page: 'runs' });
  const [runs, setRuns] = useState<Run[]>();
  const [detail, setDetail] = useState<{ run: Run; events: RunEvent[] }>();
  const [integrations, setIntegrations] = useState<Integrations>();
  const [initialProfile,setInitialProfile]=useState('');
  const [modal, setModal] = useState<Modal>();
  const [error, setError] = useState('');
  const [disconnected, setDisconnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [introHidden, setIntroHidden] = useState(false);
  const reqIdRef = useRef(0);
  const routeIdRef = useRef<string | undefined>(undefined);
  routeIdRef.current = route.id;

  useEffect(() => {
    const sync = () => { setRoute(readRoute()); setModal(undefined); setError(''); window.scrollTo(0, 0); };
    sync();
    setIntroHidden(localStorage.getItem(INTRO_KEY) === '1');
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const refresh = useCallback(async () => {
    if (routeIdRef.current !== route.id) return;
    const reqId = ++reqIdRef.current;
    const id = route.id;
    try {
      const [list, info] = await Promise.all([api('/api/runs'), api('/api/integrations')]);
      if (reqId !== reqIdRef.current) return;
      setRuns(list);
      setIntegrations(info);
      setDisconnected(false);
      if (id) {
        const nextDetail = await api(`/api/runs/${encodeURIComponent(id)}`);
        if (reqId !== reqIdRef.current || routeIdRef.current !== id) return;
        // Preserve expanded evidence while polling an identical snapshot. Any changed bytes
        // must still invalidate the previous verification, even with an unchanged timestamp.
        setDetail(previous=>previous&&JSON.stringify(previous.run)===JSON.stringify(nextDetail.run)
          ? {...nextDetail,run:previous.run}:nextDetail);
      }
    } catch (e) {
      if (reqId !== reqIdRef.current) return;
      if (e instanceof ApiError) { setDisconnected(false); setError(e.message); } else setDisconnected(true);
    }
  }, [route.id]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await refresh();
      if (!stopped) timer = setTimeout(poll, 1600);
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); reqIdRef.current++; };
  }, [refresh]);

  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await work(); await refresh(); } catch (e) { setError(e instanceof ApiError ? e.message : 'The server could not be reached. Try again.'); } finally { setBusy(false); }
  }
  const act = (action: string, extra: Record<string, unknown> = {}) => api(`/api/runs/${route.id}/action`, { action, ...extra });
  const setIntro = (hidden: boolean) => { setIntroHidden(hidden); localStorage.setItem(INTRO_KEY, hidden ? '1' : '0'); };

  const briefing=useBriefing(!!integrations?.owner,route.page==='inbox');
  const visitor = !!integrations && !integrations.owner;
  const run = route.id && detail?.run.id === route.id ? detail.run : undefined;
  const newRun = () => { setInitialProfile(''); setError(''); setModal(visitor ? 'access' : 'new'); };
  const close = () => { setModal(undefined); setError(''); };
  const DetailView = run?.repository ? RepositoryRunView : RunView;
  const found = (runs || []).filter(r => r.title.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <header className="topbar">
        <a className="wordmark" href="#/" aria-label="Fixduel home">Fixduel</a>
        <nav aria-label="Main">
          <a href="#/" aria-current={route.page === 'runs' ? 'page' : undefined}>Duels</a>
          {integrations?.owner&&<a href="#/inbox" aria-current={route.page==='inbox'?'page':undefined}>Inbox{briefing.attention>0&&<span aria-hidden className="inbox-count"
            title={briefing.attention===1?'1 report needs attention':briefing.attention+' reports need attention'}>{briefing.attention}</span>}</a>}
          {integrations?.owner&&<a href="#/patterns" aria-current={route.page==='patterns'?'page':undefined}>Déjà Bug</a>}
          {integrations?.owner&&<a href="#/reviews" aria-current={route.page==='reviews'?'page':undefined}>PR reviews</a>}
          {integrations?.owner&&<a href="#/usage" aria-current={route.page==='usage'?'page':undefined}>Usage</a>}
          <a href="#/connections" aria-current={route.page === 'connections' ? 'page' : undefined}>Connections</a>
        </nav>
        {integrations && (visitor
          ? <button className="button small" onClick={() => setModal('access')}>Sign in</button>
          : <span className="signed-in">Owner access</span>)}
      </header>

      {disconnected && <div className="banner" role="status">Disconnected from server. Trying again every few seconds.</div>}
      {error && !disconnected && !modal && (!route.id || run) && (
        <div className="banner" role="alert">
          <span>{error}</span>
          {/authentication/i.test(error) && <button className="link" onClick={() => setModal('access')}>Sign in</button>}
          <button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={18} /></button>
        </div>
      )}

      <main>
        {run?.status==='awaiting_approval'&&run.blocker&&integrations?.owner&&<p role="status" className="problem">Blocked · {run.blocker} <a href="#/inbox">Manage in inbox</a></p>}
        {route.page==='reviews'?(!integrations?<p>Loading PR reviews…</p>:visitor?
          <button className="button" onClick={()=>setModal('access')}>Sign in to view PR reviews</button>:<PrReviews/>)
        : route.page==='patterns'?(!integrations?<p>Loading bug patterns…</p>:visitor?
          <button className="button" onClick={()=>setModal('access')}>Sign in to view bug patterns</button>:<BugPatterns/>)
        : route.page==='usage'?(!integrations?<p>Loading usage…</p>:visitor?
          <button className="button" onClick={()=>setModal('access')}>Sign in to view usage</button>:<Usage/>)
        : route.page==='inbox' ? (!integrations?<p>Loading inbox…</p>:visitor?
          <button className="button" onClick={()=>setModal('access')}>Sign in to view inbox</button>:
          <Inbox briefing={briefing} onAssign={id=>{setInitialProfile(id);setError('');setModal('new');}}/>)
        : route.page === 'connections' ? <Connections integrations={integrations} onAccess={() => setModal('access')} onConfigured={() => void refresh()} /> : route.id ? (run
          ? <DetailView
              key={run.id}
              run={run}
              events={detail!.events}
              busy={busy||!!run.blocker}
              isOwner={!!integrations?.owner}
              onBack={() => go('')}
              onApprove={() => perform(async () => { await act('approve', { criteria: run.criteria }); await act('start'); })}
              onCancel={() => perform(async () => { await act('cancel'); })}
              onSelect={candidate => perform(async () => { await act('select', { candidate }); })}
              onTogglePublic={() => perform(async () => { await act('visibility', { isPublic: !run.isPublic }); })}
              onPublish={() => setModal('publish')}
            />
          : <p className="empty">{error ? <>This duel is not available. <a href="#/">See all duels</a></> : 'Loading this duel…'}</p>
        ) : <>
          {!introHidden && (
            <section className="intro">
              <h1>Two fixes enter. <br /><span className="marked">The <WrittenBest /> one ships.</span></h1>
              <div className="intro-copy">
                <p>Fixduel brings your bug back, has AI write two fixes, and puts both through the same checks. You decide what goes to GitHub.</p>
                <div className="intro-actions">
                  <button className="button primary" onClick={newRun}>Start a duel</button>
                  <a className="button" href="/demo">View demo</a>
                  <button className="link" onClick={() => setIntro(true)}>Hide this</button>
                </div>
              </div>
              <figure className="intro-demo">
                <RepairDemo />
                <figcaption>Illustration: two people grab the last seat at the same moment. Real results are in the duels below.</figcaption>
              </figure>
            </section>
          )}

          <Challenge />
          <div className="list-head">
            <h2>Duels</h2>
            {(runs?.length || 0) > 5 && <input type="search" aria-label="Search duels" placeholder="Search duels" value={search} onChange={e => setSearch(e.target.value)} />}
            {introHidden && <a className="link" href="/demo">View demo</a>}
            {introHidden && <button className="link" onClick={() => setIntro(false)}>How it works</button>}
            {introHidden && <button className="button primary" onClick={newRun}>Start a duel</button>}
          </div>
          {!runs ? <p className="empty">Loading duels…</p> : !runs.length ? <p className="empty">No duels yet. Start one to bring a bug back and see two fixes face it.</p> : !found.length ? <p className="empty">No duels match “{search}”.</p> : (
            <div className="runs-table">
              <div className="table-head" aria-hidden><span>Bug</span><span>Original</span><span>Fix A</span><span>Fix B</span><span>Status</span><span>Date</span></div>
              {found.map(r => (
                <button className="table-row" key={r.id} onClick={() => go(`runs/${r.id}`)}>
                  <strong>{r.title}</strong>
                  <Score label="Original" evaluation={r.baseline} />
                  {r.candidates.map(c => <Score key={c.id} label={`Fix ${c.id.toUpperCase()}`} evaluation={c.evaluation} none={c.status === 'error' ? 'No patch' : undefined} />)}
                  <span><Status status={runStatus(r)} /></span>
                  <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>
                </button>
              ))}
            </div>
          )}
        </>}
      </main>

      {modal === 'new' && <NewRun initialProfile={initialProfile} busy={busy} error={error} cloud={integrations?.backend === 'sprites'} codex={integrations?.codex} claude={integrations?.claude} onClose={close} onEdit={() => setError('')} onCreate={(draft, signal) => perform(async () => {
        try {
          const created = await api('/api/runs', draft, signal);
          if (signal.aborted) return;
          setModal(undefined);
          go(`runs/${created.id}`);
        } catch (error) {
          if (!signal.aborted) throw error;
        }
      })} />}
      {modal === 'access' && <Access busy={busy} error={error} onClose={close} onSubmit={token => perform(async () => { await api('/api/session', { token }); setModal(undefined); })} />}
      {modal === 'publish' && run && <Publish run={run} integrations={integrations} busy={busy} error={error} onClose={close} onPublish={() => perform(async () => {
        const chosen = run.candidates.find(c => c.id === run.selectedCandidate)!;
        const repo = run.approvedRepo || run.repository?.github?.repo || integrations?.repository;
        const base = run.approvedBase || run.repository?.github?.base || integrations?.branch || 'main';
        await act('publish', { candidate: chosen.id, hash: chosen.patchHash, approveDestination: true, repo, base });
        setModal(undefined);
      })} />}
    </>
  );
}

function Score({ label, evaluation, none }: { label: string; evaluation?: Run['baseline']; none?: string }) {
  if (!evaluation) return <span className={`score ${none ? '' : 'blank'}`}>{none && <span className="score-label">{label} </span>}{none || ''}</span>;
  return <span className={`score ${evaluation.passed ? 'pass' : 'fail'}`}><span className="score-label">{label} </span>{passedCount(evaluation)} of {evaluation.checks.length}</span>;
}

const writerAccess = (duel: Duel, claude?: ClaudeAccess) => {
  const account = claude === 'api-key' ? 'your Anthropic API key' : 'your Claude account';
  return duel === 'codex' ? 'your Codex account' : duel === 'claude' ? account : account + ' and your Codex account';
};
type TestPlan = 'quick' | 'codex' | 'replay' | 'registered' | 'ci';
type NewRunDraft =
  | { fixture: 'booking'; title: string; report: string }
  | { profileId: string; title: string; report: string; qa?: 'quick' | 'codex' | 'ci'; duel?: Duel }
  | { profileId: string; qa: 'replay' };
const bookingTitle = 'Two people can book the final seat';
const bookingReport = 'When two users reserve the last seat at the same time, both bookings succeed. Fix the race, preserve idempotent requests, and keep cancellation and ownership checks working.';

interface NewRunProps {
  initialProfile:string;
  busy: boolean;
  error: string;
  cloud: boolean;
  codex?: boolean;
  claude?: ClaudeAccess;
  onClose: () => void;
  onEdit: () => void;
  onCreate: (draft: NewRunDraft, signal: AbortSignal) => void;
}

function NewRun({ initialProfile,busy, error, cloud, codex, claude, onClose, onEdit, onCreate }: NewRunProps) {
  const [title, setTitle] = useState(initialProfile?'Repair repository behavior':bookingTitle);
  const [report, setReport] = useState(initialProfile?'':bookingReport);
  const [profiles,setProfiles]=useState<(RepositorySummary & { memoryCount?: number })[]>([]);
  const [profileId,setProfileId]=useState(initialProfile);
  const [plan, setPlan] = useState<TestPlan>('quick');
  const [choice, setChoice] = useState<Duel>();
  const [profileError,setProfileError]=useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(()=>{let stopped=false;api('/api/repositories').then(list=>{if(!stopped)setProfiles(list);}).catch(error=>{if(!stopped)setProfileError(error.message);});return()=>{stopped=true;};},[]);
  const selected=profiles.find(profile=>profile.id===profileId);
  const supportsQA = selected?.id === 'owned-pricing' || selected?.id === 'owned-booking';
  const memoryCount = selected?.memoryCount ?? 0;
  const savedCases = memoryCount + (memoryCount === 1 ? ' saved case' : ' saved cases');
  const replay = supportsQA && plan === 'replay' && memoryCount > 0;
  // Only a server that knows Codex is signed out reports false. Older ones leave it unset.
  const ready: Record<Duel, boolean> = { codex: codex !== false, 'claude-codex': !!claude && codex !== false, claude: !!claude };
  const duel = choice ?? (!ready.codex && ready.claude ? 'claude' : 'codex');
  const canCreate = !busy && (!profileId||!!selected) && (replay || !!(title.trim() && report.trim()));

  function chooseProfile(id: string) {
    setProfileId(id);
    setPlan('quick');
    setTitle(id ? 'Repair repository behavior' : bookingTitle);
    setReport(id ? '' : bookingReport);
  }

  function submit() {
    if (!canCreate) return;
    request.current = new AbortController();
    const { signal } = request.current;
    if (!profileId) return onCreate({ title, report, fixture: 'booking' }, signal);
    if (replay) return onCreate({ profileId, qa: 'replay' }, signal);
    const qa = plan === 'ci' || (supportsQA && (plan === 'quick' || plan === 'codex')) ? plan : undefined;
    onCreate({ title, report, profileId, qa, ...(duel === 'codex' ? {} : { duel }) }, signal);
  }

  return (
    <Dialog title="New duel" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); submit(); }} onChange={onEdit}>
        <label className="field">Repository
          <select aria-label="Repository" value={profileId} disabled={busy} onChange={event => chooseProfile(event.target.value)}>
            <option value="">Booking demonstration</option>
            {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </select>
        </label>
        {selected ? <p className="repository-commit">Source commit <code>{selected.revision}</code>. {selected.execution==='sprites'?'Checks send a copy of this commit and the approved suite to disposable Sprite workers. Usage charges may apply.':replay ? 'Checks run locally on this server.' : 'Repairs run locally on this server using '+writerAccess(duel, claude)+'.'}</p> : <p>This runs on <code>{REPOSITORY}</code>, a sample booking app with a real double-booking bug and made-up users. {cloud ? 'It runs on Fly.io Sprites.' : 'It runs on this computer.'}</p>}
        {profileError&&<p className="problem">Approved repository profiles could not be loaded. {profileError}</p>}
        {supportsQA && <>
          <label className="field">Test plan
            <select aria-label="Test plan" disabled={busy} value={plan} onChange={e => setPlan(e.target.value as TestPlan)}>
              <option value="quick">Quick · use reported inputs</option>
              <option value="codex">Codex QA · add edge cases</option>
              <option value="ci">Investigate failing CI</option>
              {memoryCount > 0 && <option value="replay">Replay saved cases</option>}
              <option value="registered">{memoryCount ? 'Registered and saved checks' : 'Registered checks only'}</option>
            </select>
          </label>
          {plan === 'quick' && <p>Build a test locally from one example in your report. Try {profileId === 'owned-pricing'
            ? <>“3 items at $12.49” or “receipt for $20”.</>
            : <>“4 people book the last seat”, “3 retries” or “4 cancellations”.</>}</p>}
          {plan === 'codex' && <p>Continuing sends your report for one extra Codex call to propose a test and edge cases. Repairs wait for your approval.</p>}
          {replay && <p>After you approve the rules, check {savedCases} against this commit. No model calls or repairs.</p>}
          {!replay && memoryCount > 0 && <p>Includes {savedCases} from previously verified fixes.</p>}
        </>}
        {selected&&!supportsQA&&<label className="field"><input type="checkbox" checked={plan==='ci'} disabled={busy} onChange={e=>setPlan(e.target.checked?'ci':'registered')}/> Investigate failing CI</label>}
        {selected && !replay && <>
          <label className="field">Who writes the fixes
            <select aria-label="Who writes the fixes" disabled={busy} value={duel} onChange={e => setChoice(e.target.value as Duel)}>
              <option value="codex" disabled={!ready.codex}>Codex for both</option>
              <option value="claude-codex" disabled={!ready['claude-codex']}>Claude vs Codex</option>
              <option value="claude" disabled={!ready.claude}>Claude for both</option>
            </select>
          </label>
          {duel === 'claude-codex' && <p>Claude writes Fix A and Codex writes Fix B. Both face the same checks.</p>}
          {claude === false && <p>To use Claude, run <code>claude auth login</code> on this server or set <code>ANTHROPIC_API_KEY</code>.</p>}
          {!ready.codex && <p>To use Codex, run <code>codex login</code> on this server.</p>}
        </>}
        {plan==='ci'&&<p>Run the registered project checks {selected?.execution==='sprites'?'on Sprites':'locally'} after approval. Only a failing command starts a repair. Describe the failure below.</p>}
        {!replay && <>
          <IssueIntake key={profileId} profileId={profileId} disabled={busy} onImport={(nextTitle, nextReport) => { onEdit(); setTitle(nextTitle); setReport(nextReport); }} />
          <label className="field">Title<input value={title} disabled={busy} onChange={e => setTitle(e.target.value)} maxLength={160} required /></label>
          <VoiceInput key={'speech-'+profileId} disabled={busy} onUse={text=>{onEdit();setReport(text);}}/>
          <label className="field">What goes wrong?<textarea rows={5} value={report} disabled={busy} onChange={e => setReport(e.target.value)} maxLength={5000} required /></label>
        </>}
        {busy && plan === 'codex' && <p role="status">Codex is drafting the test and edge cases…</p>}
        {error && <p className="problem" role="alert">{error}</p>}
        <footer className="dialog-foot">
          <button type="button" className="button" onClick={onClose}>{busy ? 'Close' : 'Cancel'}</button>
          <button className="button primary" disabled={!canCreate}>Continue to the rules</button>
        </footer>
      </form>
    </Dialog>
  );
}

function Access({ busy, error, onClose, onSubmit }: { busy: boolean; error: string; onClose: () => void; onSubmit: (token: string) => void }) {
  const [token, setToken] = useState('');
  return (
    <Dialog title="Owner sign-in" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); onSubmit(token); }}>
        <p>Anyone can look at public duels. Starting one or publishing a fix needs the owner token set on this server.</p>
        <label className="field">Owner token<input type="password" value={token} onChange={e => setToken(e.target.value)} autoComplete="off" required /></label>
        {error && <p className="problem" role="alert">{error}</p>}
        <footer className="dialog-foot"><button className="button primary" disabled={!token || busy}>Sign in</button></footer>
      </form>
    </Dialog>
  );
}

function Publish({ run, integrations, busy, error, onClose, onPublish }: { run: Run; integrations?: Integrations; busy: boolean; error: string; onClose: () => void; onPublish: () => void }) {
  const chosen = run.candidates.find(c => c.id === run.selectedCandidate);
  const connected = !!(integrations?.github || integrations?.githubConnected);
  const repository = run.approvedRepo || run.repository?.github?.repo || integrations?.repository;
  return (
    <Dialog title={`Publish fix ${run.selectedCandidate?.toUpperCase()}`} onClose={onClose}>
      <p>This opens a pull request with exactly the patch that was checked. You still merge it yourself on GitHub.</p>
      <dl className="facts">
        <div><dt>Destination</dt><dd>{repository ? `${repository} (${run.approvedBase || run.repository?.github?.base || integrations?.branch || 'main'})` : 'No repository is set on the server'}</dd></div>
        <div><dt>Files changed</dt><dd>{chosen?.files.map(f => f.path).join(', ')}</dd></div>
        <div><dt>Patch SHA-256</dt><dd><code>{chosen?.patchHash}</code></dd></div>
      </dl>
      {!connected && <p className="problem">GitHub is not connected, so this can’t be published yet. You can still download the patch.</p>}
      {error && <p className="problem" role="alert">{error}</p>}
      <footer className="dialog-foot">
        <button className="button" onClick={onClose}>Keep reviewing</button>
        <button className="button primary" disabled={busy || !connected || !repository} onClick={onPublish}>Open pull request</button>
      </footer>
    </Dialog>
  );
}

function Connections({ integrations, onAccess, onConfigured }: { integrations?: Integrations; onAccess: () => void; onConfigured: () => void }) {
  if (!integrations) return <p className="empty">Loading connections…</p>;
  const cloud = integrations.backend === 'sprites', codex = integrations.agent === 'codex', openai = integrations.agent === 'openai';
  const rows: { name: string; use: string; ready: boolean; unused?: boolean; setup: ReactNode }[] = [
    { name: 'Fly.io Sprites', use: cloud ? 'Runs each version of the app on its own cloud machine.' : 'Runs happen on this computer instead, without separate machines.', ready: integrations.sprites, unused: !cloud, setup: <>Set <code>SPRITE_TOKEN</code>, or sign in with <code>flyctl</code></> },
    { name: 'AI model', use: codex ? 'Writes the fixes through your signed-in Codex account.' : openai ? 'Writes the fixes through the OpenAI API.' : 'Writes the fixes through the model connector.', ready: integrations.model, setup: codex ? <>Run <code>codex login</code></> : openai ? <>Set <code>OPENAI_API_KEY</code> and <code>PROOF_MODEL</code></> : <>Set <code>PROOF_MODEL_URL</code></> },
    ...(integrations.owner && integrations.claude !== undefined ? [{ name: 'Claude', use: integrations.claude === 'api-key' ? 'Can write fixes in repository duels through your Anthropic API key. That usage is billed to the key.' : 'Can write fixes in repository duels through your signed-in Claude account.', ready: !!integrations.claude, setup: <>Run <code>claude auth login</code> or set <code>ANTHROPIC_API_KEY</code></> }] : []),
    { name: 'GitHub', use: 'Opens a pull request after you approve a fix.', ready: integrations.github, setup: <>Set <code>PROOF_GITHUB_GATEWAY</code> and <code>PROOF_GITHUB_REPO</code></> },
  ];
  return (
    <>
      <h1>Connections</h1>
      <p className="lede">These are set on the server. Fixduel only checks whether each one is configured, not whether it works.</p>
      <ul className="connections">
        {rows.map(r => (
          <li key={r.name}>
            <h2>{r.name}</h2>
            <p>{r.use}</p>
            <div>{r.unused ? <span className="tag">Not in use</span> : r.ready ? <span className="tag green">Configured</span> : <><span className="tag neutral">Not set up</span><p className="setup">{r.setup}</p></>}</div>
          </li>
        ))}
      </ul>
      <GitHubSetup owner={integrations.owner} onAccess={onAccess} onConfigured={onConfigured} />
    </>
  );
}
