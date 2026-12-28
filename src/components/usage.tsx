'use client';

import {useEffect,useState} from 'react';
import {ArrowUpRight,RefreshCw} from 'lucide-react';
import {displayCost,estimateCost,summarizeUsage,type UsageItem} from '@/core/usage';
import {seconds,Status} from './shared';
import styles from './usage.module.css';

const kinds:Record<UsageItem['kind'],string>={
  monitor:'Monitoring',replay:'Replay',booking:'Booking',scripted:'Scripted',repair:'Repair',
};
function duration(ms:number|null){
  if(ms===null)return '—';
  if(ms<60_000)return seconds(ms);
  const whole=Math.floor(ms/1000);
  if(whole<3600)return Math.floor(whole/60)+'m '+whole%60+'s';
  return Math.floor(whole/3600)+'h '+Math.floor(whole%3600/60)+'m';
}
function reported(tokens:number,partial:boolean){
  return partial&&!tokens?'Unknown':tokens.toLocaleString()+(partial?' (partial)':'');
}
function estimate(tokens:number,rate:string,partial:boolean){
  const amount=estimateCost(tokens,rate);
  return amount===null||(!tokens&&partial)?'—':displayCost(amount);
}

function RunningTotals({items,rate,onRate}:{items:UsageItem[];rate:string;onRate:(value:string)=>void}){
  const total=summarizeUsage(items);
  const invalid=rate.trim()!==''&&estimateCost(total.tokens,rate)===null;
  return <>
    <section className={styles.summary} aria-label="Usage summary">
      <dl className={styles.metrics}>
        <div><dt>Assignments</dt><dd>{items.length.toLocaleString()}</dd>
          <small>{total.monitors.toLocaleString()} monitoring {total.monitors===1?'check':'checks'}</small></div>
        <div><dt>Reported tokens</dt><dd>{total.partial&&!total.tokens?'Unknown':total.tokens.toLocaleString()}</dd>
          <small>Includes {total.qaTokens.toLocaleString()} for QA</small></div>
        <div><dt>Measured work</dt><dd>{total.timed?duration(total.durationMs):'—'}</dd>
          <small>Timing on {total.timed} of {items.length} {items.length===1?'assignment':'assignments'}</small></div>
      </dl>
      {total.partial>0&&<p className={styles.warning}>
        {total.partial===1?'1 assignment has':total.partial+' assignments have'} incomplete token data. Totals and estimates include only reported usage.
      </p>}
    </section>
    <section aria-label="Token cost estimate" className={styles.estimate}>
      <div>
        <h2>Token cost estimate</h2>
        <p>Apply your own blended rate to reported tokens. This local estimate excludes hosting and subscription fees.</p>
        <p>Actual charges depend on your provider and plan.</p>
      </div>
      <label>USD per million tokens
        <input type="text" inputMode="decimal" autoComplete="off" maxLength={16} value={rate}
          placeholder="Enter a rate" aria-invalid={invalid} onChange={event=>onRate(event.target.value)}/>
      </label>
      <div className={styles.amount} aria-live="polite">
        {invalid?<p role="alert">Enter a positive rate in USD.</p>:rate.trim()?<>
          <small>Estimated cost</small>
          <strong>{estimate(total.tokens,rate,!!total.partial)}</strong>
        </>:<p>Set a rate to estimate cost.</p>}
      </div>
    </section>
  </>;
}

function Entry({item,rate}:{item:UsageItem;rate:string}){
  return <article className={styles.entry}>
    <div>
      <small>{item.project} · {item.kind!=='booking'&&kinds[item.kind]+' · '}{item.backend==='sprites'?'Sprites':'Local'}</small>
      <h3><a href={'#/runs/'+item.id}>{item.title} <ArrowUpRight size={16} aria-hidden/></a></h3>
      <small>{new Date(item.createdAt).toLocaleDateString()} · <Status status={item.status}/></small>
    </div>
    <dl>
      <div><dt>Tokens</dt><dd>{reported(item.tokens,item.partial)}</dd>
        {item.qaTokens>0&&<small>{item.qaTokens.toLocaleString()} for QA</small>}</div>
      <div><dt>Work time</dt><dd>{duration(item.durationMs)}</dd></div>
      <div><dt>Estimate</dt><dd>{estimate(item.tokens,rate,item.partial)}</dd></div>
    </dl>
  </article>;
}

export function Usage(){
  const [items,setItems]=useState<UsageItem[]>();
  const [project,setProject]=useState('*');
  const [rate,setRate]=useState('');
  const [limit,setLimit]=useState(12);
  const [reload,setReload]=useState(0);
  const [loading,setLoading]=useState(true);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function read(){
      try{
        const response=await fetch('/api/usage',{signal:controller.signal,cache:'no-store'});
        if(!response.ok)throw new Error();
        const data:{items:UsageItem[]}=await response.json();
        if(!controller.signal.aborted){setItems(data.items);setFailed(false);}
      }catch{
        if(!controller.signal.aborted){setItems(undefined);setFailed(true);}
      }finally{if(!controller.signal.aborted)setLoading(false);}
    }
    void read();
    return ()=>controller.abort();
  },[reload]);
  const projects=new Map<string,string>();
  for(const item of items??[])if(!projects.has(item.projectId))projects.set(item.projectId,item.project);
  const selected=projects.has(project)?project:'*';
  const visible=(items??[]).filter(item=>selected==='*'||item.projectId===selected);
  return <div className={styles.usage}>
    <header>
      <h1>Usage</h1>
      <div>
        <select aria-label="Filter by project" value={selected} onChange={e=>{setProject(e.target.value);setLimit(12);}}>
          <option value="*">All projects</option>
          {[...projects].map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        <button className="button small" disabled={loading} onClick={()=>{setLoading(true);setReload(v=>v+1);}}>
          <RefreshCw size={15} aria-hidden/>Refresh
        </button>
      </div>
    </header>
    {loading&&<p role="status">Loading recorded usage…</p>}
    {failed&&!loading&&<p role="alert" className="problem">Could not load usage. Check owner access and select Refresh.</p>}
    {items&&<>
      <RunningTotals items={visible} rate={rate} onRate={setRate}/>
      <h2>Assignment history</h2>
      <p className={styles.hint}>Repository runs use recorded elapsed time. Booking adds measured steps, including overlapping repairs. Missing times and scripted repair tokens are excluded.</p>
      {visible.length===0&&<p className="empty">Create your first assignment to track usage.</p>}
      {visible.slice(0,limit).map(item=><Entry key={item.id} item={item} rate={rate}/>)}
      {visible.length>limit&&<button className="button small" onClick={()=>setLimit(value=>value+12)}>Show more</button>}
    </>}
  </div>;
}
