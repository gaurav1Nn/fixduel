'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {Activity,ArrowUpRight,ChevronDown,Plus} from 'lucide-react';
import {standup,type InboxItem,type Lane} from '@/core/inbox';
import type {RepositorySummary} from '@/repository/catalog';
import type {Watch} from '@/repository/monitor';
import type {PullWarning} from '@/repository/bug-pattern-types';
import type {Priority} from '@/core/types';
import type {ReleaseAssessment} from '@/repository/release-plan';
import {Briefing,Schedule,type useBriefing} from './briefing';
import {TeamMemory} from './team-memory';
import {RepairDraft} from './repair-draft';
import styles from './inbox.module.css';

type Snapshot={items:InboxItem[];watches:Watch[];warnings?:PullWarning[];catalogError?:boolean};
type Change=(fields:object)=>Promise<boolean>;
const lanes:Record<Lane,string>={attention:'Needs attention',approval:'Needs approval',review:'Review fix',blocked:'Blocked',working:'In progress',closed:'Closed'};
const priorities:Record<Priority,string>={urgent:'Urgent',normal:'Normal',low:'Low'};
const nameOf=(item:InboxItem)=>item.status==='checked'?(item.lane==='attention'?'Checks failed':'Checks passed')
  :item.status==='published'?'PR opened':item.reason==='not_reproduced'?'Not reproduced'
  :item.status==='cancelled'?'Cancelled':lanes[item.lane];

function Standup({items}:{items:InboxItem[]}){
  const day=new Date();
  const {completed,failed,pending,blocked,active}=standup(items,day);
  const groups=[
    {label:'Completed today',items:completed},
    {label:'Failed today',items:failed},
    {label:'Awaiting you',items:pending},
    {label:'Blocked',items:blocked},
    {label:'In progress',items:active},
  ];
  return <section className={styles.standup} aria-label="Daily standup">
    <div className={styles.line}><h2>Daily standup</h2><time dateTime={day.toISOString()}>{day.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'})}</time></div>
    <div className={styles.metrics}>{groups.map(group=>
      <div key={group.label}><strong>{group.items.length}</strong><span>{group.label}</span></div>)}</div>
    <details>
      <summary>Read the update <ChevronDown size={16} aria-hidden/></summary>
      {groups.every(group=>!group.items.length)&&<p>No activity today or outstanding decisions.</p>}
      {groups.filter(group=>group.items.length).map(group=><div key={group.label}><h3>{group.label}</h3>
        <ul>{group.items.map(item=><li key={item.id}><a href={'#/runs/'+item.id}>{item.title}</a> · {item.blocker||item.failingCheck||nameOf(item)}</li>)}</ul>
      </div>)}
    </details>
  </section>;
}

function ReleaseSummary({item}:{item:InboxItem}){
  const [assessment,setAssessment]=useState<ReleaseAssessment|null>();
  const {id,updatedAt,revision,selectedCandidate}=item;
  useEffect(()=>{
    const request=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const check=async()=>{
      try{
        const response=await fetch('/api/runs/'+encodeURIComponent(id)+'/release-plan',{signal:request.signal,cache:'no-store'});
        if(!response.ok)throw new Error();
        const plan:ReleaseAssessment=await response.json();
        if(plan.runId!==id||plan.updatedAt!==updatedAt||plan.revision!==revision||plan.candidate!==selectedCandidate||!Array.isArray(plan.checks))throw new Error();
        if(!request.signal.aborted)setAssessment(plan);
      }catch{if(!request.signal.aborted)setAssessment(null);}
      if(!request.signal.aborted)timer=setTimeout(check,60000);
    };
    void check();
    return()=>{request.abort();clearTimeout(timer);};
  },[id,updatedAt,revision,selectedCandidate]);
  if(assessment===undefined)return <p>Checking release readiness…</p>;
  if(!assessment)return <p>Release evidence unavailable. Open the repair to review it.</p>;
  return <p>{assessment.readyForReview&&assessment.checks.every(c=>c.passed)
    ?assessment.checks.length+' release checks passed · Ready for owner review'
    :'Release on hold · '+assessment.checks.filter(c=>!c.passed).map(c=>c.label).join(', ')}</p>;
}

function Assignment({item,change,busy}:{item:InboxItem;change:Change;busy:boolean}){
  const [editing,setEditing]=useState(false);
  const [priority,setPriority]=useState(item.priority);
  const [blocker,setBlocker]=useState(item.blocker??'');
  return <article className={styles.assignment}>
    <div className={styles.row}>
      <div>
        <span className={styles.meta}>{item.repository||'Booking demo'}{item.revision&&<> · <code>{item.revision.slice(0,9)}</code></>}</span>
        <a className={styles.title} href={'#/runs/'+item.id}>{item.title}<ArrowUpRight size={15} aria-hidden/></a>
        {item.lane==='review'&&item.profileId&&item.selectedCandidate&&<ReleaseSummary key={item.updatedAt+item.selectedCandidate} item={item}/>}
        {(item.blocker||item.failingCheck)&&<p>{item.blocker||item.failingCheck}</p>}
      </div>
      <span className={item.priority==='urgent'?styles.urgent:styles.meta}>{priorities[item.priority]}</span>
      <span className={styles.status} data-lane={item.lane}>{nameOf(item)}</span>
      {item.lane!=='closed'&&<button type="button" className="link" aria-expanded={editing}
        onClick={()=>{setEditing(!editing);setPriority(item.priority);setBlocker(item.blocker??'');}}>{editing?'Close':'Manage'}</button>}
    </div>
    {item.status==='checked'&&item.profileId&&item.failingCheck&&
      <div className={styles.repair}><RepairDraft runId={item.id} disabled={busy}/></div>}
    {editing&&item.lane!=='closed'&&<form className={styles.editor} onSubmit={async event=>{
      event.preventDefault();
      if(await change({action:'triage',id:item.id,priority,blocker}))setEditing(false);
    }}>
      <label>Priority<select value={priority} onChange={event=>setPriority(event.target.value as Priority)}>
        {Object.entries(priorities).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      {item.status==='awaiting_approval'&&<label>Blocker<input value={blocker} placeholder="Leave empty to allow execution" maxLength={300} onChange={e=>setBlocker(e.target.value)}/></label>}
      <button disabled={busy} className="button small primary">Save</button>
    </form>}
  </article>;
}

function Monitoring({profile,watch,change,busy}:{profile:RepositorySummary;watch?:Watch;change:Change;busy:boolean}){
  const [review,setReview]=useState(false);
  if(profile.execution==='sprites')return <section className={styles.monitor} aria-label="Repository monitoring">
    <h3>Monitoring</h3>
    <p>Automatic checks are off for Sprite profiles. Approve each run separately to control worker usage.</p>
    {watch&&<button className="link" disabled={busy} onClick={()=>void change({action:'stop',profileId:profile.id})}>Stop monitoring</button>}
  </section>;
  return <section className={styles.monitor} aria-label="Repository monitoring">
    <div className={styles.line}><h3><Activity size={17} aria-hidden/> Monitoring</h3>
      <span>{!watch?'Off':watch.state==='watching'?'On':'Paused'}</span>
    </div>
    {watch?.state==='paused'&&<p className="problem">The saved configuration changed. Review the updated rules before resuming.</p>}
    <p>Check the current commit and future server-approved revisions every time the pinned commit changes. Checks run locally while the server is awake. No model calls or automatic repairs.</p>
    {watch?.lastRun&&<p><a href={'#/runs/'+watch.lastRun}>Last check · {watch.lastRevision?.slice(0,9)}</a></p>}
    {watch?.state!=='watching'&&(review?<div className={styles.confirm}>
      <strong>{profile.name}</strong><code>{profile.revision}</code>
      <ul>{profile.criteria.map((rule,i)=><li key={i}>{rule}</li>)}</ul>
      <p>This runs the registered acceptance suite and saved cases on local copies. Only enable it for code you trust.</p>
      <div className={styles.actions}>
        <button className="button primary small" disabled={busy} onClick={async()=>{
          if(await change({action:'watch',profileId:profile.id,configurationHash:profile.configurationHash}))setReview(false);
        }}>Enable monitoring</button>
        <button type="button" className="link" onClick={()=>setReview(false)}>Cancel</button>
      </div>
    </div>:<button className="button small" onClick={()=>setReview(true)}>Review monitoring</button>)}
    {watch&&<button className="link" disabled={busy} onClick={()=>void change({action:'stop',profileId:profile.id})}>Stop monitoring</button>}
  </section>;
}

export function Inbox({onAssign,briefing}:{briefing:ReturnType<typeof useBriefing>;onAssign:(profileId:string)=>void}){
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [profiles,setProfiles]=useState<RepositorySummary[]>([]);
  const [profilesUnavailable,setProfilesUnavailable]=useState(false);
  const [profileId,setProfileId]=useState('');
  const [filter,setFilter]=useState<Lane|'open'|'all'>('open');
  const [limit,setLimit]=useState(12);
  const [error,setError]=useState('');
  const [offline,setOffline]=useState(false);
  const [busy,setBusy]=useState(false);
  const serial=useRef(0);
  const refresh=useCallback(async()=>{
    const id=++serial.current;
    try{
      const response=await fetch('/api/inbox',{cache:'no-store'});
      if(!response.ok)throw new Error();
      const data=await response.json();
      if(id!==serial.current)return;
      setSnapshot(data);setOffline(false);
    }catch{if(id===serial.current)setOffline(true);}
  },[]);
  useEffect(()=>{
    let stopped=false,timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{await refresh();if(!stopped)timer=setTimeout(poll,5000);};
    void poll();
    return()=>{stopped=true;clearTimeout(timer);serial.current++;};
  },[refresh]);
  useEffect(()=>{
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const read=async()=>{
      try{
        const response=await fetch('/api/repositories',{cache:'no-store',signal:controller.signal});
        if(!response.ok)throw new Error();
        const data=await response.json();
        if(!controller.signal.aborted){setProfiles(data);setProfilesUnavailable(false);}
      }catch{if(!controller.signal.aborted){setProfiles([]);setProfilesUnavailable(true);}}
      if(!controller.signal.aborted)timer=setTimeout(read,30000);
    };
    void read();return()=>{controller.abort();clearTimeout(timer);};
  },[]);
  const change:Change=async fields=>{
    if(busy)return false;
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/inbox',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(fields)});
      if(!response.ok){setError((await response.json()).error||'This change could not be saved.');return false;}
      await refresh();
      return true;
    }catch{setError('The server could not confirm this change. Refresh before retrying.');return false;}
    finally{setBusy(false);}
  };
  // App checks are registered for investigations only. They have no repair profile.
  const apps=briefing.projects.filter(p=>p.appChecks);
  const app=apps.find(p=>p.profileId===profileId);
  const profile=app?undefined:profiles.find(p=>p.id===profileId);
  const selectedId=app?.profileId??profile?.id;
  const projects=briefing.projects.filter(p=>!selectedId||p.profileId===selectedId);
  const warnings=(snapshot?.warnings??[]).filter(w=>!app&&(!profile||w.profileId===profile.id)&&
    !projects.some(p=>p.profileId===w.profileId&&p.reviews.some(r=>r.number===w.number&&r.status==='regression'&&!p.dismissed.includes(r.reportId))));
  const selected=selectedId?projects[0]:undefined;
  const items=(snapshot?.items??[]).filter(row=>!profile||row.profileId===profile.id);
  const visible=items.filter(row=>filter==='all'||(filter==='open'?row.lane!=='closed':row.lane===filter));
  return <div className={styles.inbox}>
    <header className={styles.line}>
      <h1>Inbox</h1>
      {!app&&<button className="button primary" onClick={()=>onAssign(profile?.id??'')}><Plus size={17} aria-hidden/> Assign work</button>}
    </header>
    <div className={styles.choose}>
      <label>Repository<select aria-label="Inbox repository" value={selectedId??''} onChange={e=>{setProfileId(e.target.value);setLimit(12);}}>
        <option value="">All repositories</option>
        {profiles.filter(p=>!apps.some(a=>a.profileId===p.id)).map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
        {apps.map(p=><option value={p.profileId} key={p.profileId}>{p.name}</option>)}
      </select></label>
      {!selectedId&&<span>Choose a project to schedule investigations or manage monitoring and memory.</span>}
    </div>
    {offline&&<p role="alert" className="problem">Inbox refresh failed. Retrying in five seconds.</p>}
    {error&&<p role="alert" className="problem">{error}</p>}
    {!app&&snapshot?.catalogError&&<p className="problem">The approved repository catalog is unavailable. Monitoring is paused.</p>}
    {!app&&profilesUnavailable&&!snapshot?.catalogError&&<p role="alert" className="problem">Could not load registered repositories. Retrying in 30 seconds.</p>}
    {!app&&snapshot?.watches.filter(w=>!profiles.some(p=>p.id===w.id)).map(w=><p key={w.id}>{w.id} · <button className="link" disabled={busy} onClick={()=>void change({action:'stop',profileId:w.id})}>Stop monitoring</button></p>)}
    {!!warnings.length&&<section aria-label="Pull request warnings" className="problem">
      {warnings.map(w=><p key={w.profileId+w.number}><strong>{w.repeated?'Repeated bug':'Worth checking'}</strong> · {w.name} pull request #{w.number}, {w.title} · <a href={'#/patterns/'+encodeURIComponent(w.profileId)}>Review warning</a></p>)}
    </section>}
    {snapshot||app?<div className={selectedId?styles.grid:undefined}>
      <div className={styles.queue}>
        {briefing.error&&<p role="alert" className="problem">{briefing.error}</p>}
        <Briefing projects={projects} change={briefing.change} busy={briefing.busy} onSelect={id=>{setProfileId(id);setLimit(12);}}/>
        {!app&&<>
          <Standup items={items}/>
          <div className={styles.line}>
            <h2>Assignments <span>{visible.length}</span></h2>
            <select aria-label="Filter assignments" value={filter} onChange={e=>{setFilter(e.target.value as typeof filter);setLimit(12);}}>
              <option value="open">Open work</option>
              {Object.entries(lanes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
              <option value="all">All work</option>
            </select>
          </div>
          {!visible.length&&<p className="empty">{filter==='open'?'No open assignments. Assign a bug report to begin.':'No matching assignments.'}</p>}
          {visible.slice(0,limit).map(item=><Assignment key={item.id} item={item} change={change} busy={busy}/>)}
          {visible.length>limit&&<button className="button small" onClick={()=>setLimit(limit+12)}>Show more</button>}
        </>}
      </div>
      {selectedId&&<aside>
        {selected&&<Schedule key={[selected.profileId,selected.investigation.version,selected.investigation.configurationHash,selected.investigation.runnerHash].join('/')} project={selected} change={briefing.change} busy={briefing.busy}/>}
        {profile&&<>
          <Monitoring key={profile.configurationHash} profile={profile} watch={snapshot?.watches.find(w=>w.id===profile.id)} change={change} busy={busy}/>
          <TeamMemory profileId={profile.id}/>
        </>}
      </aside>}
    </div>:<p className="empty">Loading assignments…</p>}
  </div>;
}
