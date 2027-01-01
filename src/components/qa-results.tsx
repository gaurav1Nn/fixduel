import type {Run} from '@/core/types';
import {Verdict, short} from './shared';

export function TestPlanNote({run}:{run:Run}){
  const plan=run.qa;
  if(!plan)return null;
  if(plan.mode==='replay')return <p>Only registered checks and saved cases will run. No model calls or code changes.</p>;
  if(plan.mode==='ci')return <p>Fixduel will run the registered CI commands on {run.backend==='sprites'?'a disposable Sprite':'a separate copy'} of this commit. It stops at the first failing command and shares its output with both repair strategies.</p>;
  if(plan.mode==='memory')return <p>Saved cases will run alongside this repository’s registered checks.</p>;
  return <div className="qa-note">
    <strong>{plan.mode==='codex'?'Codex QA · '+plan.tokens.toLocaleString()+' reported tokens':'Quick plan · local rules'}</strong>
    <p>Confirm the reported inputs below. Repairs start only if this case fails. Each strategy sees the extra QA cases after an unsuccessful acceptance check.</p>
  </div>;
}

export function RegressionMemory({run}:{run:Run}){
  const checks=run.qa?.cases.filter(c=>c.sourceRun);
  if(!checks?.length||!run.baseline)return null;
  const saved=checks.map(c=>({...c,result:run.baseline?.checks.find(r=>r.id===c.id)}));
  const failed=saved.filter(c=>c.result?.passed===false).length;
  const complete=saved.every(c=>c.result);
  return <section className="qa-memory" aria-label="Regression memory">
    <h2>Regression memory</h2>
    <p><strong className={complete?(failed?'fail':'pass'):undefined}>{complete
      ? failed+' of '+saved.length+' saved cases failed on this commit.'
      : 'Some saved cases have no result.'}</strong> Each case passed on a previous verified patch. Merge status is unknown.</p>
    <ul>{saved.map(c=><li key={c.id}>
      <div>{c.result&&<Verdict passed={c.result.passed}/>} {c.name}</div>
      <p>{c.result?.detail} <a href={'#/runs/'+c.sourceRun}>Prior fix for {short(c.sourceRevision)}</a></p>
    </li>)}</ul>
  </section>;
}

export function OriginalCI({run}:{run:Run}){
  const commands=run.repositoryReport?.baselineCommands;
  if(!commands)return null;
  return <section className="qa-memory" aria-label="Original CI results">
    <h2>Original CI results</h2>
    <ul>{commands.map(c=><li key={c.name}>
      <strong>{c.name}</strong> <Verdict passed={c.code===0} inconclusive={c.code===null}/>
      {c.code!==0&&<pre>{c.stderr||c.stdout||'No diagnostic output was recorded.'}</pre>}
    </li>)}</ul>
  </section>;
}
