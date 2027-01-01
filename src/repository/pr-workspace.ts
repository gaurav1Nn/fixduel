import type {ApprovedRepository} from './catalog';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {command} from '../core/process';
import {excluded,safePath,safeCommandEnv} from './profile';
import {execFile} from 'node:child_process';

export interface PrWorkspace {
  root:string;
  base:{root:string;revision:string};
  merged:{root:string;revision:string};
  changedFiles:string[];
  cleanup:()=>Promise<void>;
}

export async function preparePrWorkspace(project:ApprovedRepository,base:string,head:string,signal:AbortSignal):Promise<PrWorkspace>{
  if(![base,head].every(commit=>typeof commit==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)))throw new Error('Choose full immutable Git commit IDs.');
  signal.throwIfAborted();
  const root=await realpath(await mkdtemp(join(tmpdir(),'fixduel-pr-workspace-')));
  const cleanup=()=>rm(root,{recursive:true,force:true});
  const environment={...safeCommandEnv(root),GIT_ALLOW_PROTOCOL:'file',GIT_NO_LAZY_FETCH:'1',GIT_ATTR_NOSYSTEM:'1',GIT_AUTHOR_DATE:'2000-01-01T00:00:00+0000',GIT_COMMITTER_DATE:'2000-01-01T00:00:00+0000'};
  const argumentsFor=(directory:string,args:string[])=>['--no-pager','--no-replace-objects','--no-lazy-fetch','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','user.name=Fixduel','-c','user.email=review@fixduel.invalid','-C',directory,...args];
  const git=async(directory:string,args:string[],input?:string)=>{
    const result=await command('git',argumentsFor(directory,args),{signal,input,env:environment,timeout:30_000});
    if(result.code!==0)throw new Error('Unable to prepare the proposed Git merge.');
    return result.stdout;
  };
  try{
    const objects=join(root,'objects.git');
    // Borrow immutable local objects while preparing the merge. Exported snapshots
    // become independent before this private database is deleted.
    await git(root,['clone','--bare','--local','--shared','--template=','--no-tags','--',project.profile.repository.path,objects]);
    for(const commit of [base,head]){
      let resolved:string;
      try{resolved=(await git(objects,['rev-parse','--verify',`${commit}^{commit}`])).trim();}
      catch{throw new Error('The immutable Git commit is unavailable locally.');}
      if(resolved!==commit)throw new Error('The source must be an immutable Git commit.');
    }
    const tree=(await git(objects,['merge-tree','--write-tree',base,head])).trim();
    const revision=(await git(objects,['commit-tree',tree,'-p',base,'-p',head],`Fixduel proposed pull request merge\n`)).trim();
    const snapshot=async(commit:string,directory:string)=>{
      await mkdir(directory,{mode:0o700});
      const entries=(await git(objects,['ls-tree','-r','--long','-z',commit])).split('\0').filter(Boolean);
      if(entries.length>2000)throw new Error('PR snapshot exceeds its 2,000-file budget.');
      let total=0;
      for(const entry of entries){
        signal.throwIfAborted();
        const match=/^(\d+) (\w+) ([a-f0-9]+) +([0-9-]+)\t([\s\S]+)$/.exec(entry);
        if(!match)throw new Error('Invalid repository tree.');
        const [,mode,type,sha,bytes,path]=match;
        if(type!=='blob'||!['100644','100755'].includes(mode))throw new Error('PR snapshots permit regular files only.');
        if(!safePath(path))throw new Error('Unsafe repository path.');
        if(excluded(path))continue;
        const size=Number(bytes);total+=size;
        if(!Number.isSafeInteger(size)||size<0||total>project.profile.budgets.maxSnapshotBytes)throw new Error('PR snapshot exceeds its byte budget.');
        const content=await new Promise<Buffer>((resolve,reject)=>{
          execFile('git',argumentsFor(objects,['cat-file','blob',sha]),{signal,env:environment,timeout:30_000,encoding:'buffer',maxBuffer:size+1},(error,stdout)=>{
            if(error)reject(new Error('Unable to read the bounded Git blob.'));else resolve(stdout);
          });
        });
        if(content.length!==size)throw new Error('Git blob size changed during snapshot.');
        await mkdir(dirname(join(directory,path)),{recursive:true});
        await writeFile(join(directory,path),content,{mode:mode==='100755'?0o700:0o600});
      }
    };
    const baseRoot=join(root,'base'),mergedRoot=join(root,'merged');
    await snapshot(base,baseRoot);await snapshot(revision,mergedRoot);
    const changedFiles=(await git(objects,['diff','--name-only','--no-ext-diff','--no-textconv','--no-renames','-z',base,revision])).split('\0').filter(Boolean);
    // Only filtered snapshots survive preparation. The object database also holds
    // excluded historical blobs and must never be mounted into an execution worker.
    await rm(objects,{recursive:true,force:true});
    return {root,base:{root:baseRoot,revision:base},merged:{root:mergedRoot,revision},changedFiles,cleanup};
  }catch(error){await cleanup();throw error;}
}
