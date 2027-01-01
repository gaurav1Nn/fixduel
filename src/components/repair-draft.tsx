import {useEffect,useRef,useState} from 'react';
import type {RepairPreview} from '@/repository/repair-draft';
import {Dialog} from './shared';

interface Props {runId:string; disabled?:boolean}

export function RepairDraft({runId,disabled}:Props){
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className="button small primary" disabled={disabled} onClick={()=>setOpen(true)}>Draft repair</button>
    {open&&<Editor key={runId} runId={runId} close={()=>setOpen(false)}/>}
  </>;
}

function Editor({runId,close}:{runId:string;close:()=>void}){
  const [draft,setDraft]=useState<RepairPreview>();
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const submission=useRef<AbortController|null>(null);
  useEffect(()=>{
    const request=new AbortController();
    async function load(){
      const response=await fetch('/api/runs/'+encodeURIComponent(runId)+'/repair-draft',{signal:request.signal,cache:'no-store'});
      const data=await response.json();
      if(request.signal.aborted)return;
      if(response.ok)setDraft(data);
      else setError(data.error||'Could not confirm this failed check.');
    }
    load().catch(()=>{if(!request.signal.aborted)setError('Could not load the failed check. Try again.');});
    return ()=>{request.abort();submission.current?.abort();};
  },[runId]);

  async function save(){
    if(!draft||submission.current||!draft.title.trim()||!draft.report.trim())return;
    const request=new AbortController();
    submission.current=request;
    setSaving(true);setError('');
    try{
      const {profileId,title,report}=draft;
      const response=await fetch('/api/runs',{
        method:'POST',headers:{'Content-Type':'application/json'},signal:request.signal,
        body:JSON.stringify({profileId,title,report,repairFrom:runId}),
      });
      const data=await response.json();
      if(request.signal.aborted)return;
      if(!response.ok){setError(data.error||'Could not create this assignment.');return;}
      close();
      window.location.hash='/runs/'+encodeURIComponent(data.id);
    }catch{
      if(!request.signal.aborted)setError('The assignment could not be confirmed. Check the inbox before retrying.');
    }finally{
      submission.current=null;
      if(!request.signal.aborted)setSaving(false);
    }
  }

  return <Dialog title="Draft repair" onClose={()=>{if(!saving)close();}}>
    {!draft&&!error&&<p role="status">Checking the registered commit and failed checks…</p>}
    {draft&&<form onSubmit={event=>{event.preventDefault();void save();}}>
      <p className="repository-commit"><strong>{draft.name}</strong> · <code>{draft.revision}</code></p>
      <p>Registered checks{draft.savedCases>0&&<> and {draft.savedCases} saved {draft.savedCases===1?'case':'cases'}</>} will run after you approve the rules.
        {draft.execution==='sprites'?' Checks use Sprite workers.':' Checks run locally.'}</p>
      <label className="field">Title<input required maxLength={160} value={draft.title} disabled={saving}
        onChange={event=>setDraft({...draft,title:event.target.value})}/></label>
      <label className="field">What goes wrong?<textarea required maxLength={5000} rows={7} value={draft.report} disabled={saving}
        onChange={event=>setDraft({...draft,report:event.target.value})}/></label>
      <p className="note">Review the recorded details and remove private information before sharing them with Codex or Claude.</p>
      {error&&<p role="alert" className="problem">{error}</p>}
      <footer className="dialog-foot" style={{flexWrap:'wrap'}}>
        <button className="button" type="button" onClick={close} disabled={saving}>Cancel</button>
        <button className="button primary" disabled={saving||!draft.title.trim()||!draft.report.trim()}>Continue to the rules</button>
      </footer>
    </form>}
    {!draft&&error&&<p role="alert" className="problem">{error}</p>}
  </Dialog>;
}
