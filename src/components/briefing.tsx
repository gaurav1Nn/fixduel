'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {ChevronDown,Clock3,Sunrise} from 'lucide-react';
import type {ProjectBrief} from '@/repository/briefing';
import type {PrBrief} from '@/repository/pr-briefing';
import type {InvestigationMode,InvestigationState} from '@/repository/investigations';
import styles from './briefing.module.css';

const url='/api/inbox/briefing';
const appModes={observer:'Observer',investigator:'Investigator'};
const modes={...appModes,repair:'Repair engineer'};
const labels={regression:'New regression',existing:'Also fails on base',incomplete:'Incomplete review',resolved:'Regression fixed',passed:'All required checks passed'};
const finding={regression:'Regression',existing:'Existing failure',inconclusive:'Inconclusive',resolved:'Corrected'};
const when=(iso:string)=>new Date(iso).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const count=(n:number,label:string)=>n+' '+label+(n===1?'':'s');
type Check=NonNullable<InvestigationState['latest']>;
type Change=(project:ProjectBrief,fields:Record<string,unknown>)=>Promise<boolean>;
type Actions={change:Change;busy:boolean};

export function useBriefing(owner:boolean,inbox:boolean){
  const [projects,setProjects]=useState<ProjectBrief[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[offline,setOffline]=useState(false);
  const serial=useRef(0),mounted=useRef(false);
  const refresh=useCallback(async()=>{
    const token=++serial.current;
    try{
      const response=await fetch(url,{cache:'no-store'});
      if(!response.ok)throw new Error();
      const data=await response.json();
      if(!Array.isArray(data))throw new Error();
      if(token===serial.current&&mounted.current){setProjects(data);setOffline(false);}
    }catch{if(token===serial.current&&mounted.current)setOffline(true);}
  },[]);
  const running=projects.some(p=>p.investigation.requested||p.investigation.latest?.status==='running');
  useEffect(()=>{
    if(!owner){setProjects([]);setError('');setOffline(false);return;}
    mounted.current=true;
    let stopped=false,timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{await refresh();if(!stopped)timer=setTimeout(poll,inbox?(running?2500:15000):60000);};
    void poll();
    return()=>{mounted.current=false;serial.current++;stopped=true;clearTimeout(timer);};
  },[refresh,running,inbox,owner]);
  const change:Change=async({profileId,investigation},fields)=>{
    if(busy||offline)return false;
    setBusy(true);setError('');
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({profileId,configurationHash:investigation.configurationHash,...fields})});
      const data=await response.json();
      if(!response.ok){setError(data.error||'Reload the briefing and try again.');await refresh();return false;}
      if(fields.action==='repair'&&mounted.current&&window.location.hash==='#/inbox')window.location.hash='/runs/'+encodeURIComponent(data.id);
      else await refresh();
      return true;
    }catch{setError('Could not confirm this change. Check the briefing before trying again.');return false;}
    finally{setBusy(false);}
  };
  const attention=offline?0:projects.flatMap(entries).filter(r=>r.rank<=1&&!r.project.dismissed.includes(r.id)).length;
  return {projects,change,attention,busy:busy||offline,error:offline?'The briefing could not refresh. The results below may be outdated. Retrying automatically.':error};
}

export function Schedule({project,change,busy}:{project:ProjectBrief}&Actions){
  const settings=project.investigation;
  const {appChecks}=project;
  const {latest,usedToday,paused,requested,unavailable}=settings;
  const mode=appChecks&&settings.mode==='repair'?'observer':settings.mode;
  const [editing,setEditing]=useState(false);
  const [choice,choose]=useState<InvestigationMode>(mode);
  const [hour,setHour]=useState(settings.hour),[budget,setBudget]=useState(String(settings.budget));
  const browserZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone=settings.version?settings.timeZone:browserZone==='Asia/Calcutta'?'Asia/Kolkata':browserZone;
  const active=mode!=='observer';
  const save=(value:InvestigationMode)=>change(project,{action:'configure',version:settings.version,mode:value,
    hour,budget:appChecks?3:Number(budget),timeZone:zone,runnerHash:settings.runnerHash});
  return <section aria-label="Nightly investigations" className={styles.schedule}>
    <h3><Clock3 size={17} aria-hidden/> Nightly investigations</h3>
    <p><strong>{paused?'Paused':modes[mode]}</strong>{active&&!paused?' · '+String(settings.hour).padStart(2,'0')+':00 '+settings.timeZone:''}</p>
    {unavailable?<p>{unavailable}</p>:<>
      {paused&&<p role="status">The approved inputs changed. Review the new settings to resume.</p>}
      {appChecks?<AppCoverage revision={project.revision}/>:!paused&&(active?
        <p>{count(settings.budget,'scenario')} each day, twice in separate Docker workers. No model calls.</p>:
        <p>Review incoming evidence here. Schedule daily tests to explore new ways a user could hit a bug.</p>)}
    </>}
    {editing?<form onSubmit={async e=>{e.preventDefault();if(await save(choice))setEditing(false);}}>
      <label>Autonomy<select value={choice} onChange={e=>choose(e.target.value as InvestigationMode)}>
        {Object.entries(appChecks?appModes:modes).map(([value,name])=><option key={value} value={value}>{name}</option>)}
      </select></label>
      {choice==='observer'?<p>Stop queued and running investigations.{!appChecks&&' Existing monitors and PR watches keep their own settings.'}</p>:<>
        {appChecks?<p>Only enable this schedule for code you trust. The server must be awake to run the checks.</p>:
          <p>{choice==='repair'?'Prepare a repair assignment from a confirmed failure. Each repair waits for your approval.':'Run checks and suggest a repair when a failure repeats.'}</p>}
        <label>Start hour · {zone}<select value={hour} onChange={e=>setHour(Number(e.target.value))}>
          {Array.from({length:24},(_,i)=><option key={i} value={i}>{String(i).padStart(2,'0')}:00</option>)}
        </select></label>
        {appChecks?<p>Changes to the commit or test setup pause this schedule for review.</p>:<>
          <label>Scenarios per day<input type="number" min="1" max="24" step="1" required value={budget} onChange={e=>setBudget(e.target.value)}/></label>
          <p>Check <code>{project.revision.slice(0,10)}</code> twice in isolated local workers while the server is running. Changes to the source or worker pause this schedule.</p>
          <p>{project.profileId==='owned-booking'?'Try competing reservations, retries, ownership checks and delayed cancellations.':'Try zero and fractional prices, different quantities and checkout receipts.'}</p>
          {!!settings.exampleCount&&<p>{count(settings.exampleCount,'approved example')} available. Up to half of the daily checks can use these inputs.</p>}
        </>}
        {latest?.status==='running'&&<p>Saving will stop the current investigation.</p>}
      </>}
      <div className={styles.actions}>
        <button className="button primary small" disabled={busy}>Save schedule</button>
        <button className="link" type="button" onClick={()=>setEditing(false)}>Cancel</button>
      </div>
    </form>:<>
      {active&&!paused&&<p role="status">{requested?'Waiting for a worker.':latest?.status==='running'?'Running isolated checks…':usedToday?'Today’s budget has been used.':'An immediate check uses today’s budget.'}</p>}
      <div className={styles.actions}>
        {!unavailable&&<button className="button small" disabled={busy} onClick={()=>{
          choose(active?mode:'investigator');setBudget(String(settings.budget));setHour(settings.hour);setEditing(true);
        }}>{active?'Edit schedule':'Set schedule'}</button>}
        {active&&!paused&&!usedToday&&!requested&&<button className="link" disabled={busy} onClick={()=>void change(project,{action:'investigate',version:settings.version})}>Investigate now</button>}
        {active&&<button className="link" disabled={busy} onClick={()=>void change(project,{action:'configure',version:settings.version,mode:'observer',hour:settings.hour,budget:appChecks?3:settings.budget,timeZone:settings.timeZone,runnerHash:settings.runnerHash})}>Stop investigations</button>}
      </div>
    </>}
  </section>;
}

function AppCoverage({revision}:{revision:string}){
  return <>
    <p>Each daily investigation runs three fixed checks twice on the macOS server.</p>
    <p>Pinned commit <code>{revision}</code></p>
    <ul aria-label="App checks">
      <li><p><strong>Slot race</strong> · Two customers try to book one slot on a disposable local Convex backend.</p></li>
      <li><p><strong>React Native checkout</strong> · The payment flow and bill summary use simulated services.</p></li>
      <li><p><strong>Swift notifications</strong> · The attachment test runs on the macOS host with no device involved.</p></li>
    </ul>
  </>;
}

function ReviewEvidence({review:r}:{review:PrBrief}){
  return <>
    <p>{r.title} · Base <code>{r.base.slice(0,8)}</code> · Head <code>{r.head.slice(0,8)}</code></p>
    {r.findings.map((f,i)=><div key={i} className={styles.case}>
      <strong>{f.rule}</strong> · {finding[f.kind]}
      <p>{f.detail}</p>
      <p>Base passed {f.basePassed}/{f.repeats} · Merge passed {f.mergedPassed}/{f.repeats}</p>
    </div>)}
    {!!r.missing.length&&<p>Still unverified · {r.missing.join(', ')}</p>}
    {!!r.changedFiles.length&&<p>Changed files · <code>{r.changedFiles.join(', ')}</code></p>}
    {!!r.importers?.length&&<p>Direct callers to inspect · <code>{r.importers.join(', ')}</code></p>}
    {!!r.rules.length&&<details><summary>Business rules and prior fixes</summary>{r.rules.map((rule,i)=><p key={i}>{rule}</p>)}</details>}
    {r.proposal&&<div className={styles.plan}><h3>Repair proposal</h3><p>{r.proposal}</p></div>}
    <a className="link" href={'#/reviews/'+encodeURIComponent(r.profileId)+'/'+encodeURIComponent(r.reportId)}>Open PR evidence</a>
  </>;
}

function InvestigationEvidence({project,check,change,busy}:{project:ProjectBrief;check:Check}&Actions){
  const {result}=check;
  if(!result)return <p>{check.status==='running'?'Checks are in progress.':check.status==='cancelled'?'The schedule changed before this check completed.':
    project.appChecks?'Could not finish both runs. Check the local macOS test tools and app dependencies.':
    'Could not finish both runs. Check Docker and the worker image before the next run.'}</p>;
  const {mode,version,paused}=project.investigation;
  const rank={failed:0,inconclusive:1,passed:2};
  return <>
    <p>Commit <code>{result.revision.slice(0,10)}</code> · {project.appChecks?'Two local macOS runs':<>Seed {result.seed} · Two independent runs</>}</p>
    {check.stale&&<p>Historical evidence. The approved inputs have changed.</p>}
    {result.proposal&&!check.stale&&<div className={styles.plan}>
      <h3>{project.appChecks?'What to check':'Repair proposal'}</h3><p>{result.proposal}</p>
      {!project.appChecks&&(check.assignment?<a href={'#/runs/'+check.assignment} className="link">View assignment</a>:mode==='repair'&&!paused?<>
        <p>Review the rules before starting Codex. Approved repairs run locally and replay these same cases.</p>
        <button type="button" disabled={busy} className="button small primary" onClick={()=>void change(project,{action:'repair',version,id:check.id})}>Prepare assignment</button>
      </>:<p>Choose Repair engineer in this repository’s schedule to prepare an assignment.</p>)}
    </div>}
    {result.cases.slice().sort((a,b)=>rank[a.status]-rank[b.status]).map(item=><div key={item.id} className={styles.case}>
      <strong data-result={item.status}>{item.status==='passed'?'Passed':item.status==='failed'?'Failed':'Inconclusive'}</strong> · {item.name}{item.example?' · Approved example':''}
      <p>{item.detail}</p>
    </div>)}
  </>;
}

type Entry={id:string;name:string;label:string;rank:number;at:string;project:ProjectBrief;check?:Check;review?:PrBrief};
function entries(project:ProjectBrief):Entry[]{
  const {investigation,reviews}=project;
  const rows:Entry[]=reviews.map(review=>({id:review.reportId,name:'PR #'+review.number,label:labels[review.status],
    rank:{regression:0,existing:2,incomplete:3,resolved:4,passed:5}[review.status],at:review.at,project,review}));
  const check=investigation.latest;
  if(check){
    const cases=check.result?.cases??[],failed=cases.filter(c=>c.status==='failed').length;
    const gaps=cases.filter(c=>c.status==='inconclusive').length;
    const label=check.stale?'Outdated investigation':check.status==='running'?'Investigation running':
      check.status==='cancelled'?'Investigation stopped':!check.result?'Investigation incomplete':
      failed?count(failed,'failed scenario'):gaps?gaps+' inconclusive':count(cases.length,'scenario')+' passed';
    rows.push({id:check.id,name:'Investigation',label,rank:check.stale?5:failed?1:gaps||!check.result?3:5,at:check.at,project,check});
  }
  return rows;
}

export function Briefing({projects,change,busy,onSelect}:{projects:ProjectBrief[];onSelect:(id:string)=>void}&Actions){
  const rows=projects.flatMap(entries).sort((a,b)=>a.rank-b.rank||b.at.localeCompare(a.at));
  const current=rows.filter(row=>!row.project.dismissed.includes(row.id));
  const hidden=rows.filter(row=>row.project.dismissed.includes(row.id));
  const regressions=current.filter(r=>r.rank===0).length;
  const failed=current.reduce((n,r)=>n+(r.rank===1?r.check!.result!.cases.filter(c=>c.status==='failed').length:0),0);
  const missing=current.filter(r=>r.review&&(r.review.missing.length||r.review.status==='incomplete')).length;
  const gaps=current.reduce((n,r)=>n+(!r.check||r.check.stale?0:r.check.result?.cases.filter(c=>c.status==='inconclusive').length??0),0);
  const notes=[regressions&&count(regressions,'new PR regression'),failed&&count(failed,'failed scenario'),
    gaps&&count(gaps,'inconclusive scenario'),missing&&count(missing,'incomplete review')].filter(Boolean);
  const recent=current.filter(r=>Date.now()-Date.parse(r.at)<86400000).length;
  const earlier=projects.flatMap(project=>project.investigation.earlier.map(check=>({project,check})));
  if(!projects.length)return null;
  return <section className={styles.brief} aria-label="Morning briefing">
    <div className={styles.heading}><h2><Sunrise size={21} aria-hidden/> Morning briefing</h2>
      <span>{count(recent,'report')} in the last 24 hours</span></div>
    <p className={styles.lead}>{notes.length?notes.join(' · '):current.length?'Review the latest checks below.':
      hidden.length?'No outstanding reports.':projects.every(p=>p.appChecks)?'App check results will appear here.':'New PR findings and overnight checks will appear here.'}</p>
    {projects.map(p=>p.reviewProblem&&<p key={p.profileId} className="problem">{p.name} · {p.reviewProblem}</p>)}
    {current.map(({id,at,name,rank,project,label,review,check})=><details className={styles.entry} key={id}>
      <summary><span><strong>{name} · {project.name}</strong><time dateTime={at}>{when(at)}</time></span>
        <b data-rank={rank}>{label}</b><ChevronDown size={16} aria-hidden/></summary>
      <div className={styles.body}>
        {review&&<ReviewEvidence review={review}/>}
        {check&&<InvestigationEvidence check={check} project={project} busy={busy} change={change}/>}
        <div className={styles.actions}>
          {projects.length>1&&<button className="link" onClick={()=>onSelect(project.profileId)}>View repository</button>}
          {check?.status!=='running'&&<button className="link" disabled={busy} aria-label={'Dismiss '+name} onClick={()=>void change(project,{action:'dismiss',id,dismiss:true})}>Dismiss</button>}
        </div>
      </div>
    </details>)}
    {!!hidden.length&&<details className={styles.more}><summary>Dismissed reports ({hidden.length})</summary>
      {hidden.map(row=><p key={row.id}>{row.project.name} · {row.label} · <button className="link" disabled={busy}
        onClick={()=>void change(row.project,{action:'dismiss',id:row.id,dismiss:false})}>Restore {row.name}</button></p>)}
    </details>}
    {!!earlier.length&&<details className={styles.more}><summary>Earlier investigations ({earlier.length})</summary>
      {earlier.map(({project,check})=><details key={check.id}>
        <summary>{project.name} · {when(check.at)} · {check.stale?'Outdated':check.result?count(check.result.cases.filter(c=>c.status==='failed').length,'failure'):check.status}</summary>
        <InvestigationEvidence project={project} check={check} busy={busy} change={change}/>
      </details>)}
    </details>}
  </section>;
}
