'use client';

import {useEffect, useId, useState} from 'react';
import {ChevronDown, FolderTree} from 'lucide-react';
import type {ProjectOverview} from '@/repository/project-map';
import styles from './project-map.module.css';

type Props = {profileId:string;revision:string};

export function ProjectMap({profileId,revision}:Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className={styles.map}>
    <button className="button small" type="button" aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(!open)}>
      <FolderTree size={16} aria-hidden />{open ? 'Hide project' : 'Explore project'}<ChevronDown size={16} aria-hidden />
    </button>
    <section id={id} hidden={!open} aria-label="Project map">
      {open && <PinnedMap key={profileId + revision} profileId={profileId} revision={revision}/>}
    </section>
  </div>;
}

function PinnedMap({profileId,revision}:Props) {
  const [overview,setOverview] = useState<ProjectOverview>();
  const [error,setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function load(){
      const query = new URLSearchParams({profileId,revision});
      const response = await fetch('/api/repositories/map?'+query,{signal:controller.signal,cache:'no-store'});
      if (!response.ok) {
        if (!controller.signal.aborted) setError(response.status === 409
          ? 'This duel uses an older commit. Explore a duel for the current registration.'
          : 'Could not read this commit. Check owner access and the repository registration.');
        return;
      }
      const data:ProjectOverview = await response.json();
      if (data.profileId !== profileId || data.revision !== revision) throw new Error('Source changed.');
      if (!controller.signal.aborted) setOverview(data);
    }
    load().catch(() => {if (!controller.signal.aborted) setError('Could not read this project map. Close and retry.');});
    return () => controller.abort();
  },[profileId,revision]);

  if (error) return <p className="problem" role="alert">{error}</p>;
  if (!overview) return <p role="status">Reading the pinned source…</p>;
  const folders = Object.groupBy(overview.modules,item => item.path.slice(0,item.path.lastIndexOf('/')+1) || 'Project root');
  return <div className={styles.panel}>
    <div>
      <h3>Source at <code>{revision.slice(0,10)}</code></h3>
      <p>{overview.modules.length} modules · {overview.modules.filter(m => m.editable).length} editable</p>
      <div className={styles.tree}>
        {Object.entries(folders).map(([folder,files]) => <div key={folder}>
          <h4>{folder}</h4>
          <ul>{files?.map(item => <li key={item.path}>
            <code>{item.path}</code>
            <span className={item.editable ? styles.editable : undefined}>{item.editable ? 'Editable' : 'Protected'}</span>
            {item.imports.length > 0 && <small>Imports {item.imports.join(', ')}</small>}
          </li>)}</ul>
        </div>)}
      </div>
    </div>
    <div>
      <h3>Registered business rules</h3>
      <ul className={styles.criteria}>{overview.criteria.map((rule,index) => <li key={index}>{rule}</li>)}</ul>
      <h3>Declared dependencies</h3>
      <p>{overview.dependencies.length ? overview.dependencies.join(', ') : 'None found in the scanned package manifests.'}</p>
    </div>
    <p className={styles.note}>
      {overview.partial && <strong>Partial map. Some files or references were omitted. </strong>}
      This read-only scan shows JavaScript and TypeScript modules, recognizable imports and package names.
      It can miss aliases and runtime imports. No project code runs.
    </p>
  </div>;
}
