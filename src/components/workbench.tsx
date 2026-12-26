'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Run, RunEvent } from '@/core/types';
import { RepairDemo } from './demo/repair-demo';
import { RunView } from './run-view';
import { Dialog, REPOSITORY, Status, passedCount, runStatus } from './shared';

type Integrations = { owner: boolean; backend: 'local' | 'sprites'; agent: string; sprites: boolean; model: boolean; github: boolean; repository?: string; branch?: string };
type Modal = 'new' | 'access' | 'publish';

/** The server answered and said no. Anything else means it could not be reached. */
class ApiError extends Error {}
async function api(path: string, body?: unknown) {
  const response = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await response.json();
  if (!response.ok) throw new ApiError(data.error || 'The request failed.');
  return data;
}

// Each run has its own address (#/runs/<id>), so refresh, Back and shared links work.
const readRoute = () => {
  const [page, id] = window.location.hash.replace(/^#\/?/, '').split('/');
  return { page: page === 'connections' ? 'connections' : 'runs', id: page === 'runs' ? id : undefined };
};
const go = (path: string) => { window.location.hash = `/${path}`; };
const INTRO_KEY = 'proof-intro-hidden';

export default function Workbench() {
  const [route, setRoute] = useState<{ page: string; id?: string }>({ page: 'runs' });
  const [runs, setRuns] = useState<Run[]>();
  const [detail, setDetail] = useState<{ run: Run; events: RunEvent[] }>();
  const [integrations, setIntegrations] = useState<Integrations>();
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
    const sync = () => { setRoute(readRoute()); setError(''); window.scrollTo(0, 0); };
    sync();
    setIntroHidden(localStorage.getItem(INTRO_KEY) === '1');
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const refresh = useCallback(async () => {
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
        setDetail(nextDetail);
      }
    } catch (e) {
      if (reqId !== reqIdRef.current) return;
      if (e instanceof ApiError) { setDisconnected(false); setError(e.message); } else setDisconnected(true);
    }
  }, [route.id]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 1600);
    return () => clearInterval(timer);
  }, [refresh]);

  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await work(); await refresh(); } catch (e) { setError(e instanceof ApiError ? e.message : 'The server could not be reached. Try again.'); } finally { setBusy(false); }
  }
  const act = (action: string, extra: Record<string, unknown> = {}) => api(`/api/runs/${route.id}/action`, { action, ...extra });
  const setIntro = (hidden: boolean) => { setIntroHidden(hidden); localStorage.setItem(INTRO_KEY, hidden ? '1' : '0'); };

  const visitor = !!integrations && !integrations.owner;
  const run = route.id && detail?.run.id === route.id ? detail.run : undefined;
  const newRun = () => { setError(''); setModal(visitor ? 'access' : 'new'); };
  const close = () => { setModal(undefined); setError(''); };
  const found = (runs || []).filter(r => r.title.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <header className="topbar">
        <a className="wordmark" href="#/">Fixduel</a>
        <nav aria-label="Main">
          <a href="#/" aria-current={route.page === 'runs' ? 'page' : undefined}>Duels</a>
          <a href="#/connections" aria-current={route.page === 'connections' ? 'page' : undefined}>Connections</a>
          {introHidden && <button onClick={() => { setIntro(false); go(''); }}>How it works</button>}
        </nav>
        {integrations && (visitor
          ? <button className="button small" onClick={() => setModal('access')}>Owner sign-in</button>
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
        {route.page === 'connections' ? <Connections integrations={integrations} /> : route.id ? (run
          ? <RunView
              key={run.id}
              run={run}
              events={detail!.events}
              busy={busy}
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
              <h1>Two fixes enter. <span className="marked">The best one ships.</span></h1>
              <div className="intro-copy">
                <p>Fixduel brings your bug back, has AI write two fixes, and puts both through the same checks. You decide what goes to GitHub.</p>
                <div className="intro-actions">
                  <button className="button primary" onClick={newRun}>Start a duel</button>
                  <button className="link" onClick={() => setIntro(true)}>Hide this</button>
                </div>
              </div>
              <figure className="intro-demo">
                <RepairDemo />
                <figcaption>Illustration: two people grab the last seat at the same moment. Real results are in the duels below.</figcaption>
              </figure>
            </section>
          )}

          <div className="list-head">
            <h2>Duels</h2>
            {(runs?.length || 0) > 5 && <input type="search" aria-label="Search duels" placeholder="Search duels" value={search} onChange={e => setSearch(e.target.value)} />}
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

      {modal === 'new' && <NewRun busy={busy} error={error} cloud={integrations?.backend === 'sprites'} onClose={close} onCreate={(title, report) => perform(async () => {
        const created = await api('/api/runs', { title, report, fixture: 'booking' });
        setModal(undefined);
        go(`runs/${created.id}`);
      })} />}
      {modal === 'access' && <Access busy={busy} error={error} onClose={close} onSubmit={token => perform(async () => { await api('/api/session', { token }); setModal(undefined); })} />}
      {modal === 'publish' && run && <Publish run={run} integrations={integrations} busy={busy} error={error} onClose={close} onPublish={() => perform(async () => {
        const chosen = run.candidates.find(c => c.id === run.selectedCandidate)!;
        const repo = run.approvedRepo || integrations?.repository;
        const base = run.approvedBase || integrations?.branch || 'main';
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

function NewRun({ busy, error, cloud, onClose, onCreate }: { busy: boolean; error: string; cloud: boolean; onClose: () => void; onCreate: (title: string, report: string) => void }) {
  const [title, setTitle] = useState('Two people can book the final seat');
  const [report, setReport] = useState('When two users reserve the last seat at the same time, both bookings succeed. Fix the race, preserve idempotent requests, and keep cancellation and ownership checks working.');
  return (
    <Dialog title="New duel" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); onCreate(title, report); }}>
        <p>This runs on <code>{REPOSITORY}</code>, a sample booking app with a real double-booking bug and made-up users. {cloud ? 'It runs on Fly.io Sprites.' : 'It runs on this computer.'}</p>
        <label className="field">Title<input value={title} onChange={e => setTitle(e.target.value)} maxLength={160} required /></label>
        <label className="field">What goes wrong?<textarea rows={5} value={report} onChange={e => setReport(e.target.value)} maxLength={5000} required /></label>
        {error && <p className="problem" role="alert">{error}</p>}
        <footer className="dialog-foot">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button className="button primary" disabled={busy || !title.trim() || !report.trim()}>Continue to the rules</button>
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
  const connected = !!integrations?.github;
  const repository = run.approvedRepo || integrations?.repository;
  return (
    <Dialog title={`Publish fix ${run.selectedCandidate?.toUpperCase()}`} onClose={onClose}>
      <p>This opens a pull request with exactly the patch that was checked. You still merge it yourself on GitHub.</p>
      <dl className="facts">
        <div><dt>Destination</dt><dd>{repository ? `${repository} (${run.approvedBase || integrations?.branch || 'main'})` : 'No repository is set on the server'}</dd></div>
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

function Connections({ integrations }: { integrations?: Integrations }) {
  if (!integrations) return <p className="empty">Loading connections…</p>;
  const cloud = integrations.backend === 'sprites', codex = integrations.agent === 'codex';
  const rows: { name: string; use: string; ready: boolean; unused?: boolean; setup: ReactNode }[] = [
    { name: 'Fly.io Sprites', use: cloud ? 'Runs each version of the app on its own cloud machine.' : 'Runs happen on this computer instead, without separate machines.', ready: integrations.sprites, unused: !cloud, setup: <>Set <code>SPRITE_TOKEN</code>, or sign in with <code>flyctl</code></> },
    { name: 'AI model', use: codex ? 'Writes the fixes through your signed-in Codex account.' : 'Writes the fixes through the model connector.', ready: integrations.model, setup: codex ? <>Run <code>codex login</code></> : <>Set <code>PROOF_MODEL_URL</code></> },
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
    </>
  );
}
