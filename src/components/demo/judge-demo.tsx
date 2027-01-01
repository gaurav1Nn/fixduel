'use client';

import {useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,Check,ReceiptText,RotateCcw,X} from 'lucide-react';
import {readDiff} from '../read-diff';
import replay from './pricing-replay.json';
import patch from './pricing-patch.json';
import styles from './judge-demo.module.css';

const amount=(value:string)=>value.startsWith('USD ')?value:'$'+value;
const failures=replay.cases.filter(row=>row.values[0]!==row.expected);
const files=readDiff(patch.diff);
const stages=['Reproduce','Compare','Review'];

function Reproduce(){
  const [receipt,setReceipt]=useState(false);
  const row=replay.cases.find(item=>item.id===(receipt?'receipt-total':'quantity-two'))!;
  return <div className={styles.split}>
    <div>
      <h1>{receipt?'The receipt added a dollar.':'Two items, charged for three.'}</h1>
      <p className={styles.lead}>{receipt
        ?'The receipt added one dollar to any amount it printed. Fixing the cart alone would still leave customers with the wrong receipt.'
        :'Checkout counted one extra item. Fixduel reproduced the overcharge and found a second bug in the receipt. Explore both failures from the original code.'}</p>
      <div className={styles.toggle} role="group" aria-label="Choose a failure">
        <button aria-pressed={!receipt} onClick={()=>setReceipt(false)}>Cart total</button>
        <button aria-pressed={receipt} onClick={()=>setReceipt(true)}>Receipt label</button>
      </div>
    </div>
    <div className={styles.desk}>
      <section className={styles.slip} aria-label="Recorded checkout" aria-live="polite">
        <h2><ReceiptText size={19} aria-hidden/> {receipt?'Receipt check':'Cart check'}</h2>
        <p>{row.input}</p>
        <div>Expected <strong>{amount(row.expected)}</strong></div>
        <div className={styles.observed}>{receipt?'Printed':'Charged'} <strong>{amount(row.values[0])}</strong></div>
        <div className="fail"><X size={18} aria-hidden/> Failed on original</div>
      </section>
    </div>
  </div>;
}

function Compare(){
  const [filtered,setFiltered]=useState(false);
  return <>
    <h1>Same tests. Two fixes.</h1>
    <p className={styles.lead}>The original failed {failures.length} of {replay.cases.length} checks. Each Codex repair passed all {replay.cases.length} twice, including a repeat on a clean copy. Here are the recorded results from that repeat.</p>
    <div className={styles.filter}>
      <span>Original <strong className="fail">{replay.cases.length-failures.length}/{replay.cases.length}</strong> passed</span>
      <button className="button small" aria-pressed={filtered} onClick={()=>setFiltered(!filtered)}>
        {filtered&&<Check size={15} aria-hidden/>}Failures only
      </button>
    </div>
    <table className={styles.table} aria-label="Measured outputs">
      <thead><tr><th scope="col">Scenario</th>{['Original','Fix A','Fix B'].map(v=><th key={v} scope="col">{v}</th>)}</tr></thead>
      <tbody>{(filtered?failures:replay.cases).map(row=><tr key={row.id}>
        <th scope="row">{row.input}<small>Expected {amount(row.expected)}</small></th>
        {row.values.map((value,i)=>{
          const passed=value===row.expected;
          const Icon=passed?Check:X;
          return <td key={i} className={passed?'pass':'fail'}>
            <span className="visually-hidden">{passed?'Passed':'Failed'} </span>
            <Icon size={14} aria-hidden/> {amount(value)}
          </td>;
        })}
      </tr>)}</tbody>
    </table>
  </>;
}

function Review(){
  return <>
    <h1>Two strategies. One patch.</h1>
    <p className={styles.lead}>Both fixes produced identical patches. The first change uses the actual quantity and rounds the total to cents. The second prints the amount as charged.</p>
    <div className={styles.changes}>
      {files.map(file=><section key={file.path}>
        <h2><code>{file.path}</code></h2>
        {file.lines.map((line,i)=>line.kind==='added'||line.kind==='removed'
          ?<code key={i} data-kind={line.kind}>{line.text}</code>:null)}
      </section>)}
    </div>
    <div className={styles.metrics}>
      <span><strong>{(patch.durationMs/1000).toFixed(1)} s</strong> saved run time</span>
      <span><strong>{patch.tokens.toLocaleString('en-US')}</strong> reported tokens</span>
      <span>Patch SHA-256 <code>{patch.patchHash.slice(0,12)}</code></span>
    </div>
    <p className={styles.guard}>The owner reviews this exact patch before opening a pull request. This recorded run ended at review. No changes were published.</p>
  </>;
}

export function JudgeDemo(){
  const [step,setStep]=useState(0);
  const main=useRef<HTMLElement>(null);
  function go(next:number){
    setStep(next);
    main.current?.focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  return <>
    <header className={styles.header}>
      <a className="wordmark" href="/">Fixduel</a>
      <a className="link" href="/">Open workbench <ArrowRight size={16} aria-hidden/></a>
    </header>
    <main className={styles.demo} ref={main} tabIndex={-1} aria-label={stages[step]}>
      <div className={styles.context}>
        <strong>Saved Codex run</strong> · Local replay · <code>{replay.commit}</code>
      </div>
      <nav className={styles.steps} aria-label="Repair walkthrough">
        {stages.map((name,i)=><button key={name} aria-current={step===i?'step':undefined} onClick={()=>go(i)}>
          <span>0{i+1}</span> {name}
        </button>)}
      </nav>
      {step===0?<Reproduce/>:step===1?<Compare/>:<Review/>}
      <div className={styles.actions}>
        {step>0&&<button className="link" onClick={()=>go(step-1)}><ArrowLeft size={16} aria-hidden/> Back</button>}
        {step===2
          ?<button className="button primary" onClick={()=>go(0)}><RotateCcw size={16} aria-hidden/> Start over</button>
          :<button className="button primary" onClick={()=>go(step+1)}>{step===0?'Compare fixes':'Inspect patch'} <ArrowRight size={17} aria-hidden/></button>}
      </div>
      <p className={styles.note}>Read-only demo. Exploring this run makes no model calls or changes to a repository.</p>
    </main>
  </>;
}
