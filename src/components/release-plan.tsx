'use client';

import {useEffect,useId,useState} from 'react';
import {Check,ChevronDown,ClipboardCheck,X} from 'lucide-react';
import type {Run} from '@/core/types';
import type {ReleaseAssessment} from '@/repository/release-plan';
import styles from './release-plan.module.css';

const publication:Record<ReleaseAssessment['publication'],string>={
  blocked:'Resolve the failed checks before considering publication.',
  unregistered:'No GitHub destination is registered. Review the verified patch locally.',
  disconnected:'The profile names a GitHub destination. Connect the gateway to publish.',
  configured:'GitHub is configured. Owner approval and a live branch check are still required.',
  published:'A pull request was recorded. Confirm merge and deployment status separately.',
};

export function ReleasePlan({run}:{run:Run}){
  const id=useId();
  const [opened,setOpened]=useState<Run>();
  if(!run.repository||!run.selectedCandidate||!['ready','published'].includes(run.status))return null;
  // The workbench preserves object identity only while the whole stored run is unchanged.
  const open=opened===run;
  return <div className={styles.plan}>
    <button type="button" className="button small" aria-controls={id} aria-expanded={open}
      onClick={()=>setOpened(open?undefined:run)}>
      <ClipboardCheck size={16} aria-hidden/>{open?'Hide release plan':'Review release plan'}
      <ChevronDown size={16} aria-hidden/>
    </button>
    {open&&<section id={id} className={styles.panel} aria-label="Release plan">
      <Assessment run={run}/>
    </section>}
  </div>;
}

function Paths({title,paths}:{title:string;paths:string[]}){
  if(!paths.length)return null;
  return <div className={styles.paths}>
    <h4>{title}</h4>
    <ul>{paths.map(path=><li key={path}><code>{path}</code></li>)}</ul>
  </div>;
}

function Assessment({run}:{run:Run}){
  const [result,setResult]=useState<ReleaseAssessment>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      const response=await fetch('/api/runs/'+encodeURIComponent(run.id)+'/release-plan',{
        signal:controller.signal,cache:'no-store',
      });
      if(!response.ok)throw new Error();
      const data:ReleaseAssessment=await response.json();
      const chosen=run.candidates.find(c=>c.id===run.selectedCandidate);
      if(data.runId!==run.id||data.updatedAt!==run.updatedAt||data.candidate!==run.selectedCandidate||
          data.revision!==run.repository?.revision||data.patchHash!==chosen?.patchHash)throw new Error();
      if(!controller.signal.aborted)setResult(data);
    }
    load().catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return ()=>controller.abort();
  },[run]);
  if(failed)return <p role="alert" className="problem">Could not confirm this selection. Check owner access and reopen the latest plan.</p>;
  if(!result)return <p role="status">Checking the selected patch and its dependencies…</p>;
  const impact=result.impact;
  return <>
    <div className={styles.summary}>
      <h2>Fix {result.candidate.toUpperCase()} · {result.readyForReview?'Ready for owner review':'Review blocked'}</h2>
      {result.scripted&&<strong>Scripted test proposals. This assessment uses test data.</strong>}
      <p>{publication[result.publication]}</p>
      <small>Saved evidence only. No new checks, merge or deployment.</small>
    </div>
    <div className={styles.grid}>
      <div>
        <h3>Release readiness</h3>
        <ul className={styles.checks}>{result.checks.map(check=>{
          const Icon=check.passed?Check:X;
          return <li key={check.label}>
            <strong className={check.passed?'pass':'fail'}>
              <Icon aria-hidden size={16}/>{check.passed?'Pass':'Hold'} · {check.label}
            </strong>
            <p>{check.detail}</p>
          </li>;
        })}</ul>
      </div>
      {impact&&<div>
        <h3>Potential impact</h3>
        <p>{impact.partial&&<strong>Partial map. </strong>}Imports at <code>{result.revision.slice(0,10)}</code> can miss aliases, runtime calls and new dependencies.</p>
        <Paths title="Changed files" paths={impact.changed}/>
        <Paths title="Direct importers" paths={impact.direct}/>
        <Paths title="Indirect importers" paths={impact.indirect}/>
        {!impact.direct.length&&<p>No direct importers were found in the scanned modules. Review external callers separately.</p>}
        <Paths title="Protected tests to review" paths={impact.protectedTests}/>
        <Paths title="Outside the scanned modules" paths={impact.unmapped}/>
      </div>}
    </div>
    {result.rollback&&<div className={styles.rollback}>
      <h3>Rollback plan</h3>
      <ol>{result.rollback.map(step=><li key={step}>{step}</li>)}</ol>
    </div>}
  </>;
}
