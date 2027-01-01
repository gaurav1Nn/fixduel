'use client';

import {useEffect,useRef,useState} from 'react';
import type {MemorySnapshot,NoteKind,ProjectNote} from '@/repository/team-memory';
import styles from './team-memory.module.css';

const kinds={convention:'Convention',decision:'Decision',problem:'Recurring problem'};
const endpoint='/api/repositories/memory';

interface Draft {
  original?:ProjectNote;
  kind:NoteKind;
  text:string;
}

export function TeamMemory({profileId}:{profileId:string}) {
  // Switching projects must discard unsaved edits and any earlier response.
  return profileId?<ProjectNotes key={profileId} profileId={profileId}/>:null;
}

function ProjectNotes({profileId}:{profileId:string}){
  const [snapshot,setSnapshot]=useState<MemorySnapshot>();
  const [draft,setDraft]=useState<Draft>();
  const [removing,setRemoving]=useState('');
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [reload,setReload]=useState(0);
  const pending=useRef<AbortController|null>(null);

  useEffect(()=>{
    const request=new AbortController();
    pending.current=request;
    async function read(){
      try{
        const response=await fetch(endpoint+'?'+new URLSearchParams({profileId}),{cache:'no-store',signal:request.signal});
        const data=await response.json();
        if(request.signal.aborted)return;
        if(!response.ok||data.profileId!==profileId){setError(data.error||'Project memory is unavailable.');return;}
        setSnapshot(data);
      }catch{if(!request.signal.aborted)setError('Project memory could not be loaded.');}
      finally{if(!request.signal.aborted)setLoading(false);}
    }
    void read();
    return ()=>pending.current?.abort();
  },[profileId,reload]);

  async function change(fields:object){
    if(!snapshot||loading)return;
    const request=new AbortController();
    pending.current=request;
    setLoading(true);
    setError('');
    try{
      const response=await fetch(endpoint,{
        method:'POST',signal:request.signal,headers:{'Content-Type':'application/json'},
        body:JSON.stringify({profileId,configurationHash:snapshot.configurationHash,...fields}),
      });
      const data=await response.json();
      if(request.signal.aborted)return;
      if(!response.ok||data.profileId!==profileId){setError(data.error||'The change could not be saved.');return;}
      setSnapshot(data);
      setDraft(undefined);
      setRemoving('');
    }catch{if(!request.signal.aborted)setError('Could not confirm the change. Reload notes to check the saved version.');}
    finally{if(!request.signal.aborted)setLoading(false);}
  }

  const editing=loading||!!draft||!!removing;
  const full=(snapshot?.notes.length??0)>=10;
  return <section className={styles.panel} aria-label="Project memory">
    <div className={styles.heading}>
      <h2>Project memory{snapshot&&<small>{snapshot.notes.length} / 10</small>}</h2>
      {snapshot&&<button type="button" className="button small" disabled={editing||full}
        onClick={()=>setDraft({kind:'convention',text:''})}>Add note</button>}
    </div>
    <p className={styles.caption}>Saved notes may go to Codex or Claude with future repairs for this repository. Leave out secrets. Existing runs keep their original context.</p>
    {loading&&!snapshot&&<p role="status">Loading notes…</p>}
    {error&&<div className="problem" role="alert">{error}{' '}
      <button className="link" type="button" disabled={loading} onClick={()=>{
        setDraft(undefined);setRemoving('');setSnapshot(undefined);setError('');setLoading(true);setReload(v=>v+1);
      }}>{draft?'Discard draft and reload':'Reload notes'}</button>
    </div>}
    {snapshot&&<>
      {draft&&<form className={styles.editor} onSubmit={event=>{
        event.preventDefault();
        const original=draft.original;
        void change({kind:draft.kind,text:draft.text.trim(),...(original?{action:'update',id:original.id,version:original.version}:{action:'add'})});
      }}>
        <label>Category<select value={draft.kind} disabled={loading} onChange={e=>setDraft({...draft,kind:e.target.value as NoteKind})}>
          {Object.entries(kinds).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}
        </select></label>
        <label>Memory note<textarea aria-label="Memory note" rows={3} autoFocus required maxLength={300} disabled={loading}
          placeholder="Store prices as integer cents until display."
          value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/></label>
        <div className={styles.actions}>
          <small>{draft.text.length} / 300</small>
          <button type="button" className="link" disabled={loading} onClick={()=>{setDraft(undefined);setError('');}}>Cancel</button>
          <button className="button small primary" disabled={loading||!draft.text.trim()}>Save note</button>
        </div>
      </form>}
      {full&&<p className={styles.caption}>Edit or delete a note to make room.</p>}
      {snapshot.notes.length>0&&<ul className={styles.list}>{snapshot.notes.map(note=>
        <li key={note.id}>
          <div><strong>{kinds[note.kind]}</strong><p>{note.text}</p></div>
          {removing===note.id?<div className={styles.actions}>
            <button className="link" type="button" disabled={loading} onClick={()=>{setRemoving('');setError('');}}>Cancel</button>
            <button className="button small danger" type="button" disabled={loading}
              onClick={()=>void change({action:'delete',id:note.id,version:note.version})}>Confirm deletion</button>
          </div>:<div className={styles.actions}>
            <button className="link" type="button" disabled={editing} onClick={()=>setDraft({original:note,kind:note.kind,text:note.text})}>Edit</button>
            <button className="link" type="button" disabled={editing} onClick={()=>setRemoving(note.id)}>Delete</button>
          </div>}
        </li>)}</ul>}
      {snapshot.recurring.length>0&&<div className={styles.history}>
        <h3>Repeated failures</h3>
        <p className={styles.caption}>Original commits from up to 40 recent runs. Only saved notes become repair context.</p>
        <ul className={styles.list}>{snapshot.recurring.map((item,i)=><li key={i}>
          <div>{item.name}<small>Failed on {item.revisions} distinct commits</small></div>
          <button className="link" type="button" disabled={editing||full}
            onClick={()=>setDraft({kind:'problem',text:'Recheck “'+item.name+'”. This failed on '+item.revisions+' previous commits.'})}>Draft note</button>
        </li>)}</ul>
      </div>}
    </>}
  </section>;
}
