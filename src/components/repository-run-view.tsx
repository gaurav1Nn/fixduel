import {useState,type KeyboardEvent} from 'react';
import type {RunView} from './run-view';
import {Diff} from './run-view';
import {TestPlanNote,RegressionMemory,OriginalCI} from './qa-results';
import {ReleasePlan} from './release-plan';
import {RepairDraft} from './repair-draft';
import {ProjectMap} from './project-map';
import {ACTIVE,Status,Verdict,artifact,seconds,runStatus} from './shared';
import type {Run} from '@/core/types';
import {RepositoryReviewPanel,useRepositoryReview} from './repository-review';
import {duelOf,fixName,writersOf} from '@/repository/repairers';
import { DuelProgress, DuelResult } from './duel/duel-scene';
import sceneStyles from './duel/duel-scene.module.css';

type Props=Parameters<typeof RunView>[0];
const allTabs=['Overview','Evidence','Changes','Activity'] as const;

export function RepositoryRunView({run,events,busy,isOwner,onBack,onApprove,onCancel,onSelect,onPublish,onTogglePublic}:Props){
  const replay=run.qa?.mode==='replay'||run.status==='checked';
  const tabs=allTabs.filter(name=>!replay||name!=='Changes');
  const [tab,setTab]=useState<typeof allTabs[number]>('Overview');
  const [shown,setShown]=useState<'a'|'b'>(run.selectedCandidate??'a');
  const [approved,setApproved]=useState(false);
  const repository=run.repository!;
  const selected=run.candidates.find(c=>c.id===run.selectedCandidate);
  const candidate=run.candidates.find(c=>c.id===shown);
  const report=run.repositoryReport;
  const {review,unavailable}=useRepositoryReview(run);
  const selectedVerified=review?.candidates.find(c=>c.id===selected?.id)?.verified===true;
  const working = ACTIVE.includes(run.status);
  const compact = !replay && (working || run.status === 'ready' || run.reason === 'neither_passed');
  function moveTab(event:KeyboardEvent){
    const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;
    if(!step)return;event.preventDefault();const next=tabs[(tabs.indexOf(tab)+step+tabs.length)%tabs.length];setTab(next);document.getElementById('repository-tab-'+next)?.focus();
  }
  const source = <>
      <dl className="facts"><div><dt>Source commit</dt><dd><code>{repository.revision}</code></dd></div><div><dt>Editable files</dt><dd>{repository.allowedPaths.join(', ')}</dd></div>
        <div><dt>Protected files</dt><dd>{repository.protectedPaths.map(path=><code key={path}>{path}</code>)}</dd></div>{!replay&&<div><dt>Checks</dt><dd>{repository.checks.join(' → ')}</dd></div>}
        {!replay&&<div><dt>Repair limit</dt><dd>Up to {repository.budgets.attempts} attempts per strategy</dd></div>}</dl>
      <p className="note">{run.backend==='sprites'?
        'Disposable Sprite workers run the registered checks on copies of this commit. Usage charges may apply. '+(replay?'No repair calls or publication.':writersOf(run)+(duelOf(run)==='claude-codex'?' propose':' proposes')+' patches on the coordinator.'):
        replay?'Local checks on a fresh copy. No model calls, repairs or publication.':'Execution uses owned local processes on this server, with '+writersOf(run)+' writing the fixes. Source files are copied from this commit. Your original checkout stays unchanged.'}</p>
    </>;
  return <>
    <button className="back" onClick={onBack}>← All duels</button>
    <div className="run-heading"><div><h1>{run.title}</h1><p className="run-meta"><Status status={runStatus(run)}/><span>{repository.name}</span><span>{run.isPublic?'Public':'Private'}</span></p></div>
      <div className="next-actions">{isOwner&&onTogglePublic&&<button className="button small" disabled={busy} onClick={onTogglePublic}>{run.isPublic?'Make private':'Make public'}</button>}{isOwner&&working&&<button className="button danger" disabled={busy} onClick={onCancel}>Cancel duel</button>}</div>
    </div>
    <section className={compact ? sceneStyles.source : 'repository-source'} aria-label="Repository source">
      {compact ? (
        <details>
          <summary>Source and rules <code>{repository.revision.slice(0, 10)}</code></summary>
          {source}
        </details>
      ) : source}
      {isOwner&&<ProjectMap profileId={repository.id} revision={repository.revision}/>}
      {isOwner&&run.repairFrom&&<p><a href={'#/runs/'+encodeURIComponent(run.repairFrom)}>View failed check</a></p>}
    </section>
    <div className="tabs" role="tablist" aria-label="Repository run details" onKeyDown={moveTab}>{tabs.map(name=><button key={name} id={'repository-tab-'+name} role="tab" aria-selected={tab===name} aria-controls="repository-panel" tabIndex={tab===name?0:-1} onClick={()=>setTab(name)}>{name}</button>)}</div>
    <div id="repository-panel" role="tabpanel" aria-labelledby={'repository-tab-'+tab}>
      {tab==='Overview'&&<>
        {run.status==='awaiting_approval'?<section className="approval"><h2>Review the repository rules</h2><p>{run.report}</p>
          {isOwner&&!!run.memoryNotes?.length&&<div className="qa-note"><strong>Project memory for both repair strategies</strong><p>These private notes will be sent to {writersOf(run)} as context. Your approved checks still decide the result.</p>
            <ul>{run.memoryNotes.map((text,i)=><li key={i}>{text}</li>)}</ul>
          </div>}
          {isOwner&&!replay&&<TestPlanNote run={run}/>}<ol className="criteria">{run.criteria.map(rule=><li key={rule}>{rule}</li>)}</ol>
          {isOwner?<div className="approval-foot"><label><input type="checkbox" checked={approved} onChange={event=>setApproved(event.target.checked)}/>Yes, these rules are correct</label><button className="button primary" disabled={!approved||busy} onClick={onApprove}>{replay?'Approve and check':'Approve and start'}</button></div>:<p>The owner must approve these rules before execution.</p>}
        </section>:<>
          {run.error&&<p className="problem" role="alert">{run.error}</p>}
          {working && (replay ? <p role="status">Checking saved cases on the pinned commit…</p> : <DuelProgress run={run} />)}
          {run.status==='ready'&&selected&&<div className="next turn">
            <div><h2>Fix {selected.id.toUpperCase()} {selectedVerified?'passed independent verification':!report&&selected.status==='passed'?'has a saved passing result':'needs verification review'}</h2><p>{!report?'Detailed verification records are unavailable in this view.':'Review the exact changes and checks before publication.'}</p></div>
            <DuelResult run={run} review={review} />
            <div className="next-actions">{isOwner&&selectedVerified&&<a className="button" href={artifact(run.id,`candidate-${selected.id}.patch`)}>Download patch</a>}{isOwner&&selectedVerified&&repository.github&&<button className="button primary" disabled={busy} onClick={onPublish}>Review &amp; publish</button>}</div>
          </div>}
          {run.status==='published'&&<p className="note">The approved repair was published as a pull request.{isOwner&&run.publishedUrl&&<> <a href={run.publishedUrl} target="_blank" rel="noreferrer">Open pull request</a></>}</p>}
          {run.reason==='neither_passed'&&<div className="next bad"><p>Neither strategy produced a verified repair. No patch can be published.</p><DuelResult run={run} /></div>}
          {isOwner&&<ReleasePlan run={run}/>}
          {isOwner&&run.status==='checked'&&run.baseline?.passed===false&&run.baseline.checks.some(c=>!c.passed)&&
            <RepairDraft runId={run.id} disabled={busy}/>}
          {isOwner&&<><RegressionMemory run={run}/><OriginalCI run={run}/></>}
          <CheckMatrix run={run}/>
          {replay||run.reason==='not_reproduced'
            ? isOwner&&report&&<a className="button small" href={'/api/runs/'+run.id+'/evidence'}>Download evidence report</a>
            : <><RepositoryReviewPanel run={run} isOwner={!!isOwner} review={review} unavailable={unavailable}/>
          <div className="fixes">{run.candidates.map(value=>{const metrics=review?.candidates.find(c=>c.id===value.id);return <section className="fix" key={value.id}><h2>{fixName(run,value.id)} <Status status={value.status}/></h2><p>{value.reasoning||value.error||value.strategy}</p><p>{metrics?.attempts===undefined?'Attempts unavailable':`${metrics.attempts} attempts`} · {metrics?.files===undefined?'Files unavailable':`${metrics.files} files changed`}</p><div className="fix-actions"><button className="link" onClick={()=>{setShown(value.id);setTab('Evidence');}}>See the evidence</button>{value.diff&&<button className="link" onClick={()=>{setShown(value.id);setTab('Changes');}}>See the changes</button>}{isOwner&&run.status==='ready'&&metrics?.verified&&value.id!==run.selectedCandidate&&<button className="button small" disabled={busy} onClick={()=>onSelect(value.id)}>Use fix {value.id.toUpperCase()} instead</button>}</div></section>;})}</div></>}
        </>}
      </>}
      {tab==='Evidence'&&<>
        {isOwner&&<><OriginalCI run={run}/><RegressionMemory run={run}/></>}
        {isOwner&&run.qa?.mode==='codex'&&<p>Codex QA used {run.qa.tokens.toLocaleString()} reported tokens, included in the total.</p>}
        <CheckMatrix run={run}/>
        {report?.generation==='scripted'&&<p className="note">Scripted integration test. Proposals and token figures are test data.</p>}
        {report&&<p>Reported tokens {report.usageKnown?report.tokens.toLocaleString():'unknown'}.</p>}
        {report?.candidates.map(value=><section className="repository-attempts" key={value.id}><h2>{fixName(run,value.id)}</h2>{value.attempts.length===0?<p>No attempt completed yet.</p>:value.attempts.map(attempt=><article key={attempt.number}><h3>Attempt {attempt.number}</h3><p>{attempt.summary||attempt.error||'Waiting for repair output.'}</p>{attempt.error&&attempt.summary&&<p className="problem">{attempt.error}</p>}
          <ul>{attempt.checks.map(check=><li key={check.name}>{check.name} — {check.code===0?'Passed':check.code===null?'Could not complete':'Failed'}{check.durationMs!==undefined&&<> · {seconds(check.durationMs)}</>}{check.code!==0&&(check.stderr||check.stdout)&&<pre>{check.stderr||check.stdout}</pre>}</li>)}</ul>
          {attempt.acceptance&&<p>Acceptance checks {attempt.acceptance.checks.filter(c=>c.passed).length} of {attempt.acceptance.checks.length} passed.</p>}
          {attempt.verification&&<><p>{attempt.verification.passed?'Fresh-copy verification passed':'Fresh-copy verification failed'}</p><ul>{attempt.verificationChecks?.map(check=><li key={check.name}>Independent {check.name} — {check.code===0?'Passed':'Failed'}</li>)}</ul></>}
        </article>)}</section>)}
        {!report&&<p className="empty">Attempt evidence appears after execution starts.</p>}
        {isOwner&&report&&<a className="button" href={artifact(run.id,'repository-report.json')}>Download execution report</a>}
      </>}
      {tab==='Changes'&&<><div className="picker" role="group" aria-label="Choose a fix">{run.candidates.map(value=><button key={value.id} aria-pressed={shown===value.id} onClick={()=>setShown(value.id)}>{fixName(run,value.id)}</button>)}</div>{candidate?.diff?<Diff text={candidate.diff}/>:<p className="empty">No independently verified patch is available for this strategy.</p>}{candidate?.patchHash&&<p className="digest">Patch SHA-256 <code>{candidate.patchHash}</code></p>}</>}
      {tab==='Activity'&&(events.length?<ol className="activity">{events.map(event=><li key={event.id} className={event.level}><time dateTime={event.at}>{new Date(event.at).toLocaleTimeString()}</time><p>{event.message}</p></li>)}</ol>:<p className="empty">No activity has been recorded.</p>)}
    </div>
  </>;
}

function CheckMatrix({run}:{run:Run}){
  const checks=run.baseline?.checks;if(!checks)return null;
  const replay=run.status==='checked'||run.qa?.mode==='replay';
  const candidates=replay?[]:run.candidates;
  return <figure className="results repository-results"><table><thead><tr><th scope="col">Business check</th><th scope="col">Original</th>{candidates.map(c=><th scope="col" key={c.id}>{fixName(run,c.id)}</th>)}</tr></thead><tbody>{checks.map(check=><tr key={check.id}><th scope="row">{check.name}</th><td><Verdict passed={check.passed}/></td>{candidates.map(candidate=>{const found=candidate.evaluation?.checks.find(c=>c.id===check.id);return <td key={candidate.id}>{found?<Verdict passed={found.passed}/>:<span>Not verified</span>}</td>;})}</tr>)}</tbody></table><figcaption>{replay?'Results on the registered commit. Saved cases and the registered suite run together.':'Both strategies face the same frozen acceptance suite. A verified repair passes again in a fresh source copy.'}</figcaption></figure>;
}
