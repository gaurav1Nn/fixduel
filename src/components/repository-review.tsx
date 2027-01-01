import {useEffect,useState} from 'react';
import type {Run} from '@/core/types';
import {reviewRepository,type RepositoryReview} from '@/repository/review';
import {seconds} from './shared';
import {Diagnosis} from './diagnosis';
import {fixName} from '@/repository/repairers';

const count=(value?:number)=>value===undefined?'Unavailable':value.toLocaleString();

export function useRepositoryReview(run:Run){
  const [state,setState]=useState<{run:Run;review?:RepositoryReview;unavailable?:boolean}>();
  useEffect(()=>{
    let active=true;
    void reviewRepository(run).then(review=>{if(active)setState({run,review});}).catch(()=>{if(active)setState({run,unavailable:true});});
    return()=>{active=false;};
  },[run]);
  return state?.run===run?{review:state.review,unavailable:state.unavailable}:{};
}

export function RepositoryReviewPanel({run,isOwner,review,unavailable}:{run:Run;isOwner:boolean;review?:RepositoryReview;unavailable?:boolean}){
  return <section className="repository-review" aria-label="Repair comparison and explanation">
    <div className="review-heading"><div><h2>Compare the fixes</h2><p>Verification comes first. Size and attempts help you review the options.</p></div>{isOwner&&<a className="button small" href={`/api/runs/${run.id}/evidence`}>Download evidence report</a>}</div>
    {!review?<p role="status">{unavailable?'Comparison could not be calculated in this browser. The saved checks and owner evidence report remain available.':'Preparing the comparison…'}</p>:<>
      <div className="comparison-scroll"><table className="candidate-comparison" aria-label="Candidate comparison"><thead><tr><th scope="col">Measure</th>{review.candidates.map(c=><th scope="col" key={c.id}>{fixName(run,c.id)}{run.selectedCandidate===c.id&&<span className="comparison-selected">Owner selection</span>}</th>)}</tr></thead><tbody>
        <tr><th scope="row">Independent verification</th>{review.candidates.map(c=><td key={c.id}>{c.verified?'Verified':c.integrity==='mismatch'?'Patch changed':c.status==='passed'&&!run.repositoryReport?(isOwner?'Saved pass · details unavailable':'Saved pass · details private'):'Not verified'}</td>)}</tr>
        <tr><th scope="row">Files changed</th>{review.candidates.map(c=><td key={c.id}>{count(c.files)}</td>)}</tr>
        <tr><th scope="row">Lines added / removed</th>{review.candidates.map(c=><td key={c.id}>{c.added===undefined||c.removed===undefined?'Unavailable':`+${c.added} / −${c.removed}`}</td>)}</tr>
        <tr><th scope="row">Attempts</th>{review.candidates.map(c=><td key={c.id}>{count(c.attempts)}</td>)}</tr>
        <tr><th scope="row">Repair duration</th>{review.candidates.map(c=><td key={c.id}>{c.durationMs===undefined?'Unavailable':seconds(c.durationMs)}</td>)}</tr>
        <tr><th scope="row">Reported tokens</th>{review.candidates.map(c=><td key={c.id}>{count(c.tokens)}</td>)}</tr>
      </tbody></table></div>
      <div className="review-suggestion"><strong>{review.recommended?`Suggested fix ${review.recommended.toUpperCase()}`:'No verified recommendation'}</strong><p>{review.recommendationReason}</p><p className="note">Your selection stays unchanged until you choose a fix. Publishing always requires separate approval.</p></div>
      {review.identicalPatches&&<p className="note identical-patches">Both strategies produced the same verified patch.</p>}
      {run.repositoryReport?.generation==='scripted'&&<p className="note">Scripted integration proposals. Token figures are test data.</p>}
      <h2>Understand the repair</h2><p className="note">Agent explanation — independent checks establish the observed result. The diagnosis is the agent’s assessment.</p>
      {isOwner&&review.candidates.some(c=>c.verified&&c.explanation?.cause)
        ? <Diagnosis run={run} review={review}/>
        : review.observedFailures.length>0&&<div className="observed-failure"><h3>What failed originally</h3><ul>{review.observedFailures.map(check=><li key={check.id}><strong>{check.name}</strong><p>{check.detail}</p></li>)}</ul></div>}
      <div className="repair-explanations">{review.candidates.map(c=><article key={c.id}><h3>{fixName(run,c.id)}</h3>{c.explanation?<><h4>Agent diagnosis</h4><p>{c.explanation.cause}</p><h4>What changed</h4><p>{c.explanation.changes}</p></>:<p>{c.summary??'No agent explanation was recorded.'}</p>}<h4>What the checks established</h4>{c.verified?<p>{c.improvements.length} originally failing business checks passed in a fresh source copy. Type checking, unit tests and build checks also passed.</p>:c.status==='passed'&&!run.repositoryReport?<p>A passing result was saved. Detailed independent verification records are {isOwner?'unavailable':'private in this view'}.</p>:<p>A complete matching independent verification is unavailable. Review the Evidence tab before relying on this candidate.</p>}<details><summary>Scope and remaining risks</summary><ul>{c.limitations.map((value,index)=><li key={index}>{value}</li>)}</ul>{c.explanation&&c.explanation.limitations.length>0&&<><h4>Agent-reported limits before coordinator verification</h4><ul>{c.explanation.limitations.map((value,index)=><li key={index}>{value}</li>)}</ul></>}</details></article>)}</div>
    </>}
  </section>;
}
