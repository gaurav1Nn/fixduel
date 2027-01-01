'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {BugPattern,Finding,PatternPage,ShownCheck} from '@/repository/bug-pattern-types';
import styles from './bug-patterns.module.css';

type Repository={id:string;name:string;github?:{repo:string}};
const levels:Record<Finding['level'],string>={repeat:'Repeated bug',similar:'Worth checking',existing:'Already on the approved commit'};
const when=(value:string)=>new Date(value).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});

async function read<T>(url:string,init?:RequestInit):Promise<T>{
  const response=await fetch(url,init),data=await response.json().catch(()=>undefined);
  if(!response.ok)throw new Error(data?.error||'The request could not be completed.');
  return data as T;
}

function Warning({finding}:{finding:Finding}){
  return <li className={styles[finding.level]}>
    <strong>{levels[finding.level]} · {finding.title}</strong>
    <p><code>{finding.file}{finding.line?':'+finding.line:''}</code></p>
    {finding.code&&<pre>{finding.code}</pre>}
    {finding.proof&&<p><b>{finding.level==='repeat'?'Proof':'Observed'}</b> {finding.proof}<br/>{finding.level==='repeat'
      ?'The same test passes without this change.':'The same test also fails without this change.'}</p>}
    {finding.level==='similar'&&<p>This resembles an earlier mistake. No test has proven a problem here.</p>}
    <p><b>Avoid it</b> {finding.advice}</p>
    <p className={styles.quiet}>Learned from <a href={'#/runs/'+encodeURIComponent(finding.sourceRun)}>a verified fix in {finding.learnedFrom}</a>, {when(finding.learnedAt)}.</p>
  </li>;
}

function Result({check,label,busy,onPost,onDismiss}:{check:ShownCheck;label:string;busy:boolean;onPost:()=>void;onDismiss?:()=>void}){
  const {source,findings}=check,repeats=findings.filter(f=>f.level==='repeat').length;
  return <section aria-label={label} className={styles.result}>
    <h2>{check.outdated?'Outdated check':repeats?'You have made this mistake before':findings.length?'Review before merging':'No repeated bugs found'}</h2>
    {check.outdated&&<p className={styles.note}>The pull request changed or closed after this check.</p>}
    <p className={styles.quiet}>{source.kind==='pull'?`Pull request #${source.number} · ${source.title}`:`Branch ${source.name}`} · {check.automatic?'checked automatically · ':''}commit <code>{source.head.slice(0,12)}</code> · {check.compared} saved {check.compared===1?'pattern':'patterns'} compared, {check.tested} saved {check.tested===1?'test':'tests'} run.</p>
    {check.note&&<p role="note" className={styles.note}>{check.note}</p>}
    {!findings.length&&<p>This only covers bug types Fixduel has already fixed here. It does not prove the change is free of bugs.</p>}
    {!!findings.length&&<ul>{findings.map(finding=><Warning key={finding.patternId} finding={finding}/>)}</ul>}
    {check.commentUrl?<p><a href={check.commentUrl} target="_blank" rel="noreferrer">View the warning on GitHub</a></p>:!check.outdated&&check.comment&&<details>
      <summary>Preview the pull request comment</summary>
      <pre>{check.comment}</pre>
      <button className="button primary" disabled={busy} onClick={onPost}>Post this comment to GitHub</button>
    </details>}
    {onDismiss&&<button className="button small" disabled={busy} onClick={onDismiss}>Dismiss warning</button>}
  </section>;
}

function Pattern({pattern,busy,onMute}:{pattern:BugPattern;busy:boolean;onMute:()=>void}){
  const bad=pattern.before[0],good=pattern.after.find(line=>line.file===bad?.file)??pattern.after[0];
  return <article className={styles.pattern} data-muted={pattern.muted||undefined}>
    <h3>{pattern.title}</h3>
    <p>{pattern.mistake}</p>
    {bad&&<><small>Before</small><pre className={styles.before}>{bad.code}</pre></>}
    {good&&<><small>After the verified fix</small><pre className={styles.after}>{good.code}</pre></>}
    <p><b>Avoid it</b> {pattern.advice}</p>
    <p className={styles.quiet}>{pattern.cases.length} saved {pattern.cases.length===1?'test':'tests'} · learned {when(pattern.learnedAt)} · <a href={'#/runs/'+encodeURIComponent(pattern.sourceRun)}>See the fix</a></p>
    <button className="button small" disabled={busy} onClick={onMute}>{pattern.muted?'Turn warnings on':'Mute this pattern'}</button>
  </article>;
}

export function BugPatterns(){
  const [repositories,setRepositories]=useState<Repository[]>(),[selected,setSelected]=useState('');
  const [page,setPage]=useState<PatternPage>(),[error,setError]=useState(''),[busy,setBusy]=useState('');
  const [kind,setKind]=useState<'branch'|'pull'>('branch'),[value,setValue]=useState('');
  const current=useRef('');
  useEffect(()=>{
    read<Repository[]>('/api/repositories').then(list=>{setRepositories(list);const wanted=decodeURIComponent(window.location.hash.split('/')[2]??'');const first=list.find(r=>r.id===wanted)??list[0];if(first)setSelected(first.id);}).catch(e=>setError(e.message));
  },[]);
  useEffect(()=>{
    current.current=selected;setPage(undefined);
    if(!selected)return;
    setError('');
    read<PatternPage>('/api/repositories/patterns?profileId='+encodeURIComponent(selected))
      .then(next=>{if(current.current===selected)setPage(next);}).catch(e=>{if(current.current===selected)setError(e.message);});
  },[selected]);
  // Automatic checks finish in the background, so keep an open page current.
  useEffect(()=>{
    if(!selected||busy)return;
    let stale=false;
    const timer=setInterval(()=>void read<PatternPage>('/api/repositories/patterns?profileId='+encodeURIComponent(selected)).then(next=>{if(!stale)setPage(next);}).catch(()=>{}),15_000);
    return()=>{stale=true;clearInterval(timer);};
  },[selected,busy]);
  async function act(label:string,fields:object){
    setBusy(label);setError('');
    try{
      const next=await read<PatternPage>('/api/repositories/patterns',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({profileId:selected,...fields})});
      if(current.current===selected)setPage(next);
    }catch(e){if(current.current===selected)setError(e instanceof Error?e.message:'The request could not be completed.');}
    finally{setBusy('');}
  }
  function submit(event:FormEvent){
    event.preventDefault();
    void act('check',{action:'check',...kind==='pull'?{pull:Number(value)}:{branch:value.trim()}});
  }
  const first=page?.checks[0],newest=page?.warnings.some(warning=>warning.id===first?.id)?undefined:first;
  return <div className={styles.page}>
    <header><h1>Déjà Bug</h1><p>Fixduel remembers every bug it has verified a fix for, then checks new changes for the same mistake before you merge.</p></header>
    {error&&<p role="alert" className="problem">{error}</p>}
    {repositories&&!repositories.length&&<p>Register a repository first to start saving bug patterns.</p>}
    {!!repositories?.length&&<form onSubmit={submit} className={styles.form}>
      <label>Repository<select value={selected} disabled={!!busy} onChange={e=>setSelected(e.target.value)}>{repositories.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      <label>Check a<select value={kind} disabled={!!busy} onChange={e=>{setKind(e.target.value as 'branch'|'pull');setValue('');}}><option value="branch">Local branch</option><option value="pull">GitHub pull request</option></select></label>
      <label>{kind==='pull'?'Pull request number':'Branch name'}<input required value={value} disabled={!!busy} maxLength={200} inputMode={kind==='pull'?'numeric':undefined} pattern={kind==='pull'?'[1-9][0-9]*':undefined} autoComplete="off" onChange={e=>setValue(e.target.value)}/></label>
      <button className="button primary" disabled={!!busy||!page?.patterns.length}>{busy==='check'?'Checking…':'Check for repeated bugs'}</button>
      <p className={styles.quiet}>Runs saved tests on a temporary copy of the changed code on this machine. Check only code you trust. Nothing is posted unless you choose to.</p>
    </form>}
    {page&&<section aria-label="Automatic checks" className={styles.watch}>
      <div><h2>Automatic pull request checks</h2>
        <p>{!page.github?'Add a GitHub destination to this repository to check its pull requests automatically.':page.watch.enabled
          ?'On. New and updated pull requests are checked within about a minute while Fixduel is running. New verified cases trigger another check of open pull requests.'
          :`Off. Turn on to run saved tests on new and updated pull requests from branches in ${page.github}.`}</p>
        {page.watch.enabled&&<p className={styles.quiet}>{!page.patterns.length?'Waiting for the first saved bug pattern.':page.watch.checkedAt?'Last looked '+new Date(page.watch.checkedAt).toLocaleTimeString()+'.':'Waiting for the first check.'}</p>}
        {page.watch.problem&&<p role="note" className={styles.note}>{page.watch.problem}</p>}</div>
      {page.github&&<button className="button" disabled={!!busy} onClick={()=>void act('watch',{action:'watch',enabled:!page.watch.enabled})}>{page.watch.enabled?'Turn off':'Turn on'}</button>}
    </section>}
    <div aria-live="polite">
      {page?.warnings.map(w=><Result key={w.id} check={w} label={w.source.kind==='pull'?'Warning for pull request #'+w.source.number:'Warning'} busy={!!busy}
        onPost={()=>void act('comment',{action:'comment',checkId:w.id})} onDismiss={()=>void act('dismiss',{action:'dismiss',checkId:w.id})}/>)}
      {newest&&<Result check={newest} label="Latest check" busy={!!busy} onPost={()=>void act('comment',{action:'comment',checkId:newest.id})}/>}
    </div>
    {page&&<section aria-label="Saved bug patterns"><h2>Saved bug patterns</h2>
      {page.patterns.length?<div className={styles.grid}>{page.patterns.map(p=><Pattern key={p.id} pattern={p} busy={!!busy} onMute={()=>void act('mute',{action:'mute',patternId:p.id,muted:!p.muted})}/>)}</div>
        :<p>No patterns yet. Fix a reported pricing or booking bug with a quick or Codex test plan, and its pattern appears here once the fix is verified.</p>}
    </section>}
  </div>;
}
