'use client';

import {useEffect,useRef,useState} from 'react';
import type {ReviewPage,PullReview} from '@/repository/pr-review-types';
import type {DiscoveredSkill} from '@/repository/skill-types';
import type {Category} from '@/repository/review-types';
import type {PrJob} from '@/repository/pr-job-types';
import styles from './pr-reviews.module.css';

type Repository={id:string;name:string};
const categories:{id:Category;label:string;weight:number}[]=[
  {id:'business',label:'Business correctness',weight:20},
  {id:'security',label:'Security and privacy',weight:15},
  {id:'simulation',label:'Production simulation',weight:15},
  {id:'regression',label:'Regression testing',weight:10},
  {id:'mutation',label:'Mutation testing',weight:10},
  {id:'edgeCases',label:'Edge cases',weight:10},
  {id:'performance',label:'Performance',weight:8},
  {id:'compatibility',label:'Compatibility',weight:5},
  {id:'architecture',label:'Architecture',weight:4},
  {id:'release',label:'Release readiness',weight:3},
];
const labels=Object.fromEntries(categories.map(category=>[category.id,category.label])) as Record<Category,string>;
const verdicts={ready:'Ready for owner review',blocked:'Changes required',incomplete:'Review incomplete'};
const statuses={passed:'Passed',failed:'Failed',pending:'Pending',inconclusive:'Inconclusive',not_applicable:'Not applicable'};
const jobStatuses={queued:'Queued',running:'Running',completed:'Completed',incomplete:'Incomplete',failed:'Failed',cancelled:'Cancelled',superseded:'Superseded'};

async function read<T>(url:string,init?:RequestInit):Promise<T>{
  const response=await fetch(url,init);
  const data=await response.json().catch(()=>undefined);
  if(!response.ok)throw new Error(data?.error||'The review request could not be completed.');
  return data as T;
}

function Prompt({skill}:{skill:DiscoveredSkill}){
  return <details className={styles.prompt}>
    <summary>View prompt</summary>
    <pre>{skill.content}</pre>
    <p className={styles.quiet}>Content version <code>{skill.id.slice(0,12)}</code>. Referenced files and scripts are separate from this prompt snapshot.</p>
  </details>;
}

function Report({report}:{report:PullReview}){
  const assessment=report.assessment;
  return <section id={'review-'+report.id} tabIndex={-1} aria-label={'PR #'+report.identity.pull+' review'} className={styles.report}>
    <div className={styles.heading}>
      <div><p className={styles.quiet}>Pull request #{report.identity.pull}</p><h3>{report.title}</h3></div>
      <strong className={assessment.verdict==='blocked'?styles.failed:undefined}>{report.stale?'Outdated evidence':verdicts[assessment.verdict]}</strong>
    </div>
    <p className={styles.score}>{assessment.score===null?'Score unavailable':assessment.score+'/100'} <small>{assessment.coverage}% of required checks completed</small></p>
    <p className={styles.quiet}>{report.scope==='isolated-pr'?'Isolated PR verification':'Saved pattern evidence only'} · {report.identity.repository} · {new Date(report.at).toLocaleString()}</p>
    <p className={styles.quiet}>{report.scope==='isolated-pr'?'Pinned base':'Registered base'} <code>{report.identity.base.slice(0,12)}</code> · PR head <code>{report.identity.head.slice(0,12)}</code>{report.identity.merged&&<> · Merged tree <code>{report.identity.merged.slice(0,12)}</code></>}</p>
    {report.stale&&<p className={styles.note}>The source, policy or approved skills changed. This assessment cannot establish readiness for the current configuration.</p>}
    {assessment.blockers.length>0&&<ul className={styles.blockers}>{assessment.blockers.map((blocker,i)=><li key={i}>{blocker}</li>)}</ul>}
    <div className={styles.results}>{assessment.categories.map(item=><div key={item.category} className={styles.result}>
      <div><strong>{labels[item.category]}</strong><span className={item.status==='failed'?styles.failed:styles.quiet}>{statuses[item.status]}</span></div>
      <p>{item.detail}</p>
    </div>)}</div>
    {!!report.checks?.length&&<details className={styles.commands}><summary>Command evidence</summary>
      {report.checks.map(check=><details key={[check.id,check.revision,check.repeat].join(':')} className={styles.command}>
        <summary>{check.id+' · '+check.revision+' · repeat '+check.repeat}</summary>
        <p><strong className={check.status==='failed'?styles.failed:undefined}>{statuses[check.status]}</strong> · {labels[check.category]} · exit {check.code} · {check.durationMs} ms</p>
        <p>{check.detail}</p>
        {check.stdout&&<><h4>Standard output</h4><pre>{check.stdout.slice(0,20_000)}</pre></>}
        {check.stderr&&<><h4>Standard error</h4><pre>{check.stderr.slice(0,20_000)}</pre></>}
        {(check.stdout.length>20_000||check.stderr.length>20_000)&&<p className={styles.quiet}>Showing the first 20,000 characters of each output stream.</p>}
      </details>)}
    </details>}
    {!!report.changedFiles?.length&&<details className={styles.identity}><summary>Affected files</summary><ul>{report.changedFiles.map(file=><li key={file}><code>{file}</code></li>)}</ul></details>}
    <details className={styles.identity}><summary>Evidence identity</summary><dl>
      <dt>Review fingerprint</dt><dd><code>{report.fingerprint}</code></dd>
      <dt>Policy</dt><dd><code>{report.identity.policyHash}</code></dd>
      <dt>Skills</dt><dd><code>{report.identity.skillsHash}</code></dd>
      <dt>Dataset</dt><dd><code>{report.identity.datasetHash}</code></dd>
    </dl></details>
  </section>;
}

function Job({job,busy,onAction}:{job:PrJob;busy:boolean;onAction:(action:string,jobId:string)=>void}){
  return <article aria-label={'PR #'+job.identity.pull+' job'} className={styles.job}>
    <div className={styles.heading}><div><p className={styles.quiet}>Pull request #{job.identity.pull}</p><h3>{job.title}</h3></div><strong>{jobStatuses[job.status]}</strong></div>
    <p className={styles.quiet}>Attempt {job.attempts} of 3 · base <code>{job.identity.base.slice(0,12)}</code> · head <code>{job.identity.head.slice(0,12)}</code></p>
    {job.error&&<p className={styles.note}>{job.error}</p>}
    {job.retryAt!==undefined&&<p className={styles.quiet}>Retry after {new Date(job.retryAt).toLocaleString()}</p>}
    {(job.status==='queued'||job.status==='running')&&<button className="button small" disabled={busy} onClick={()=>onAction('cancel-job',job.id)}>Cancel review</button>}
    {(job.status==='failed'||job.status==='incomplete')&&job.attempts<3&&<button className="button small" disabled={busy} onClick={()=>onAction('retry-job',job.id)}>Retry review</button>}
    {job.attempts>=3&&(job.status==='failed'||job.status==='incomplete')&&<p className={styles.quiet}>The attempt limit has been reached.</p>}
  </article>;
}

export function PrReviews(){
  const [repositories,setRepositories]=useState<Repository[]>(),[selected,setSelected]=useState('');
  const [snapshot,setSnapshot]=useState<ReviewPage>(),[draftIds,setDraftIds]=useState<string[]>([]);
  const [error,setError]=useState(''),[busy,setBusy]=useState(''),[loading,setLoading]=useState(false),[reload,setReload]=useState(0),[inventoryReload,setInventoryReload]=useState(0);
  const [refreshProblem,setRefreshProblem]=useState('');
  const current=useRef(selected),requestId=useRef(0);
  current.current=selected;

  useEffect(()=>{
    const controller=new AbortController();
    read<Repository[]>('/api/repositories',{signal:controller.signal}).then(list=>{
      if(controller.signal.aborted)return;
      setRepositories(list);
      const wanted=window.location.hash.split('/')[2];
      if(list[0])setSelected((list.find(item=>encodeURIComponent(item.id)===wanted)??list[0]).id);
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[inventoryReload]);

  useEffect(()=>{
    if(!selected)return;
    const controller=new AbortController(),id=++requestId.current;
    setSnapshot(undefined);setDraftIds([]);setError('');setRefreshProblem('');setLoading(true);
    read<ReviewPage>('/api/repositories/reviews?profileId='+encodeURIComponent(selected),{signal:controller.signal}).then(next=>{
      if(controller.signal.aborted||id!==requestId.current||current.current!==selected)return;
      setSnapshot(next);setDraftIds((next.policy?.policy.skillIds??[]).filter(skillId=>next.skills.some(skill=>skill.id===skillId&&skill.approved)));
    }).catch(e=>{if(!controller.signal.aborted&&id===requestId.current)setError(e.message);})
      .finally(()=>{if(id===requestId.current)setLoading(false);});
    return ()=>controller.abort();
  },[selected,reload]);

  const linkedReport=useRef('');
  useEffect(()=>{
    const [, ,profile,id]=window.location.hash.split('/');
    if(!snapshot||profile!==encodeURIComponent(selected)||!id||linkedReport.current===id)return;
    const report=snapshot.reports.find(item=>encodeURIComponent(item.id)===id);
    if(!report)return;
    linkedReport.current=id;
    const section=document.getElementById('review-'+report.id);
    section?.focus({preventScroll:true});
    section?.scrollIntoView({block:'start'});
  },[snapshot,selected]);

  const activeJobs=!!snapshot?.jobs?.some(job=>job.status==='queued'||job.status==='running');
  const watching=!!snapshot?.automation?.enabled;
  useEffect(()=>{
    if(!selected||busy||!activeJobs&&!watching)return;
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      const version=requestId.current;
      try{
        const next=await read<ReviewPage>('/api/repositories/reviews?profileId='+encodeURIComponent(selected),{signal:controller.signal});
        if(controller.signal.aborted||current.current!==selected||requestId.current!==version)return;
        setSnapshot(previous=>({...next,discovered:previous?.discovered}));
        setRefreshProblem('');
      }catch{
        if(!controller.signal.aborted&&current.current===selected&&requestId.current===version)setRefreshProblem('Job updates could not be loaded. Retrying automatically.');
      }finally{if(!controller.signal.aborted)timer=setTimeout(poll,activeJobs?2000:5000);}
    };
    timer=setTimeout(poll,activeJobs?2000:5000);
    return ()=>{controller.abort();clearTimeout(timer);};
  },[selected,busy,activeJobs,watching]);

  async function act(action:string,fields:Record<string,unknown>={}){
    if(!snapshot||busy)return;
    const profileId=selected,id=++requestId.current;
    setBusy(action);setError('');
    try{
      const next=await read<ReviewPage>('/api/repositories/reviews',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({profileId,configurationHash:snapshot.configurationHash,action,...fields}),
      });
      if(id!==requestId.current||current.current!==profileId)return;
      setSnapshot(previous=>({...next,discovered:next.discovered??previous?.discovered}));
      setDraftIds(previous=>action==='policy'?(next.policy?.policy.skillIds??[]):previous.filter(skillId=>next.skills.some(skill=>skill.id===skillId&&skill.approved)));
    }catch(e){if(id===requestId.current&&current.current===profileId)setError(e instanceof Error?e.message:'The review server could not be reached.');}
    finally{if(id===requestId.current)setBusy('');}
  }

  const approved=snapshot?.skills.filter(skill=>skill.approved)??[];
  const canQueue=!!snapshot?.policy&&!snapshot.policyStale&&!!snapshot.execution?.configured;
  const queuedJobs=!!snapshot?.jobs?.some(job=>job.status==='queued');
  return <div className={styles.page}>
    <header><p className={styles.eyebrow}>Engineering review</p><h1>PR reviews</h1>
      <p className={styles.lede}>Keep approved skill prompts and review requirements together. Inspect saved evidence before deciding whether a pull request is ready.</p>
    </header>
    {error&&<div role="alert" className={styles.error}><p>{error}</p><button className="button small" disabled={!!busy} onClick={()=>{
      setError('');
      if(repositories===undefined)setInventoryReload(n=>n+1);
      else setReload(n=>n+1);
    }}>Reload review</button></div>}
    {!repositories&&!error&&<p role="status">Loading repositories…</p>}
    {repositories?.length===0&&<p className="empty">Register a repository to prepare PR reviews.</p>}
    {!!repositories?.length&&<div className={styles.toolbar}><label>Repository<select value={selected} disabled={!!busy} onChange={event=>setSelected(event.target.value)}>{repositories.map(repository=><option key={repository.id} value={repository.id}>{repository.name}</option>)}</select></label>
      <a href="#/patterns" className="link">Open saved pattern checks</a>
    </div>}
    {loading&&<p role="status">Loading review policy…</p>}
    {snapshot&&<>
      <p className={styles.notice}>Review evidence comes from registered checks and saved bug patterns. An imported skill is available for planning after approval. Required checks without execution evidence keep the score unavailable.</p>
      <section aria-label="Automatic PR reviews" className={styles.section}>
        <div className={styles.heading}><div><h2>Automatic PR reviews</h2><p className={styles.quiet}>{snapshot.automation?.enabled
          ?'On. New and updated pull requests enter the review queue while Fixduel is running.'
          :'Off. Turn on to watch the registered repository for new PR revisions.'}</p></div>
          <button className="button" disabled={!!busy||!snapshot.automation?.enabled&&!canQueue} onClick={()=>void act('automatic',{enabled:!snapshot.automation?.enabled})}>{snapshot.automation?.enabled?'Turn off automatic reviews':'Turn on automatic reviews'}</button>
        </div>
        {!snapshot.execution?.configured&&<p className={styles.note}>Configure a PR execution manifest on the server before enabling automatic reviews.</p>}
        {snapshot.execution?.available?<p className={styles.quiet}>The isolated execution worker is available.</p>:<p className={styles.note}>Worker unavailable. {snapshot.execution?.reason??'Configure a pinned worker image and an available Docker runtime.'} Queued reviews need a worker before they can run.</p>}
        {snapshot.automation?.checkedAt&&<p className={styles.quiet}>Last checked {new Date(snapshot.automation.checkedAt).toLocaleString()}</p>}
        {snapshot.automation?.problem&&<p className={styles.note}>{snapshot.automation.problem}</p>}
        {refreshProblem&&<p role="status" className={styles.note}>{refreshProblem}</p>}
        <div className={styles.actions}><button className="button" disabled={!!busy||!canQueue} onClick={()=>void act('poll')}>Check open pull requests</button>
          <button className="button" disabled={!!busy||!snapshot.execution?.available||!queuedJobs} onClick={()=>void act('run')}>Run next queued review</button></div>
      </section>
      <section aria-label="Review jobs" className={styles.section}>
        <div className={styles.heading}><h2>Review jobs</h2><span className={styles.quiet}>{snapshot.jobs?.length??0} recorded</span></div>
        {!snapshot.jobs?.length&&<p className="empty">No queued reviews yet.</p>}
        <div aria-live="polite">{snapshot.jobs?.map(job=><Job key={job.id} job={job} busy={!!busy} onAction={(action,jobId)=>void act(action,{jobId})}/>)}</div>
      </section>
      <section aria-label="Skill library" className={styles.section}>
        <div className={styles.heading}><div><h2>Skill library</h2><p className={styles.quiet}>Import a local prompt, inspect its content and approve that version for review planning.</p></div>
          <button className="button" disabled={!!busy} onClick={()=>void act('discover')}>{busy==='discover'?'Discovering…':'Discover local skills'}</button>
        </div>
        {!snapshot.skills.length&&<p className="empty">No skill snapshots imported yet.</p>}
        <div className={styles.skills}>{snapshot.skills.map(skill=><article className={styles.skill} key={skill.id}>
          <div className={styles.heading}><h3>{skill.name}</h3><span className={styles.quiet}>{skill.approved?'Approved':'Awaiting approval'}</span></div>
          <p>{skill.description}</p><p className={styles.origins}>{skill.origins.join(' · ')}</p>
          <Prompt skill={skill}/>
          <button className="button small" aria-label={(skill.approved?'Revoke ':'Approve ')+skill.name} disabled={!!busy} onClick={()=>void act('approve',{skillId:skill.id,approved:!skill.approved})}>{skill.approved?'Revoke approval':'Approve this version'}</button>
        </article>)}</div>
        {snapshot.discovered&&<div className={styles.discovery}><h3>Discovered prompts</h3>
          {!snapshot.discovered.length&&<p>No prompts found in the configured skill folders. Configure folders on the server, then try again.</p>}
          {snapshot.discovered.map(skill=><article key={skill.id} className={styles.discovered}>
            <div><strong>{skill.name}</strong><p>{skill.description}</p><p className={styles.origins}>{skill.origins.join(' · ')}</p></div>
            {snapshot.skills.some(saved=>saved.id===skill.id)?<span className={styles.quiet}>Imported</span>:<button className="button small" aria-label={'Import '+skill.name} disabled={!!busy} onClick={()=>void act('import',{skillId:skill.id})}>Import prompt</button>}
          </article>)}
        </div>}
      </section>

      <section aria-label="Review policy" className={styles.section}>
        <div className={styles.heading}><h2>Review policy</h2><span className={styles.quiet}>{snapshot.policy?'Policy version '+snapshot.policy.version:'No approved policy'}</span></div>
        <p className={styles.quiet}>A failed required check blocks readiness. A pending or inconclusive check keeps the review incomplete.</p>
        {snapshot.policyStale&&<p className={styles.note}>The saved policy needs approval for the current repository configuration and skills.</p>}
        <div className={styles.categories}>{categories.map(category=><div key={category.id}><span>{category.label}</span><strong>{category.weight}</strong></div>)}</div>
        <fieldset className={styles.picks} disabled={!!busy}><legend>Skills included in this policy</legend>
          {!approved.length&&<p className={styles.quiet}>Approve a prompt above to make it available here.</p>}
          {approved.map(skill=><label key={skill.id}><input type="checkbox" checked={draftIds.includes(skill.id)} onChange={event=>setDraftIds(ids=>event.target.checked?[...ids,skill.id]:ids.filter(id=>id!==skill.id))}/><span>Use {skill.name}<small>Version {skill.id.slice(0,12)}</small></span></label>)}
        </fieldset>
        <button className="button primary" disabled={!!busy||!draftIds.length} onClick={()=>void act('policy',{skillIds:draftIds,version:snapshot.policy?.version??0})}>{busy==='policy'?'Saving…':'Save review policy'}</button>
      </section>

      <section aria-label="Pull request assessments" className={styles.section}>
        <div className={styles.heading}><div><h2>Pull request assessments</h2><p className={styles.quiet}>Refresh uses stored pattern evidence. It does not start a new test run.</p></div>
          <button className="button" disabled={!!busy||!snapshot.policy} onClick={()=>void act('assess')}>{busy==='assess'?'Refreshing…':'Refresh assessments'}</button>
        </div>
        {!snapshot.reports.length&&<p className="empty">No assessments yet. Save a review policy, then queue an eligible PR or check saved bug patterns in Déjà Bug.</p>}
        <div aria-live="polite">{snapshot.reports.map(report=><Report key={report.id} report={report}/>)}</div>
      </section>
    </>}
  </div>;
}
