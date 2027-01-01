import {mkdir,writeFile,readFile,lstat,realpath} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {command} from '../core/process';
import {digest} from '../core/policy';
import {canChange,excluded,safePath,safeCommandEnv,type RepoProfile} from './profile';
export interface RepoSnapshot {root:string;revision:string;sourceHash:string;files:Record<string,{content:string;executable:boolean}>}
export async function git(root:string,args:string[],signal?:AbortSignal,input?:string){
 const result=await command('git',['--no-pager','--no-replace-objects','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-C',root,...args],{input,signal,env:safeCommandEnv(root),timeout:30000});
 if(result.code!==0)throw new Error(`Git operation failed: ${result.stderr.slice(-1500)}`);return result.stdout;
}
async function initialize(snapshot:RepoSnapshot,signal?:AbortSignal){
 await mkdir(snapshot.root);
 for(const [path,file] of Object.entries(snapshot.files)){await mkdir(dirname(join(snapshot.root,path)),{recursive:true});await writeFile(join(snapshot.root,path),file.content,{mode:file.executable?0o700:0o600});}
 await git(snapshot.root,['init','-q'],signal);await git(snapshot.root,['add','-f','.'],signal);await git(snapshot.root,['-c','user.name=Proof','-c','user.email=proof@example.invalid','commit','-qm','Pinned baseline'],signal);
 return snapshot;
}
export async function snapshotRepository(profile:RepoProfile,destination:string,signal?:AbortSignal):Promise<RepoSnapshot>{
 const root=await realpath(profile.repository.path),requested=resolve(destination),target=join(await realpath(dirname(requested)),requested.split('/').at(-1)!);
 if(target===root||target.startsWith(root+'/'))throw new Error('Snapshot must be outside the source repository.');
 const top=(await git(root,['rev-parse','--show-toplevel'],signal)).trim();if(await realpath(top)!==root)throw new Error('Repository path must be its Git root.');
 const revision=(await git(root,['rev-parse',`${profile.repository.revision}^{commit}`],signal)).trim();if(revision!==profile.repository.revision)throw new Error('Revision is not an immutable commit.');
 const entries=(await git(root,['ls-tree','-r','-z',revision],signal)).split('\0').filter(Boolean);if(entries.length>2000)throw new Error('Snapshot exceeds file count limit.');
 const files:RepoSnapshot['files']={};let size=0;
 for(const entry of entries){
  const m=/^(\d+) (\w+) ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);if(!m)throw new Error('Invalid Git tree entry.');
  const [,mode,type,sha,path]=m;if(type!=='blob'||!['100644','100755'].includes(mode))throw new Error('Snapshots permit regular files only; symlinks and submodules are rejected.');
  if(!safePath(path))throw new Error('Unsafe repository path.');if(excluded(path))continue;
  const content=await git(root,['cat-file','blob',sha],signal);size+=Buffer.byteLength(content);if(size>profile.budgets.maxSnapshotBytes)throw new Error('Snapshot exceeds byte budget.');
  if(content.includes('\0')||content.includes('\uFFFD'))throw new Error('This adapter supports UTF-8 text repositories only.');
  files[path]={content,executable:mode==='100755'};
 }
 if(!Object.keys(files).length)throw new Error('Snapshot is empty.');
 return initialize({root:target,revision,sourceHash:digest(JSON.stringify(files)),files},signal);
}
export async function copyWorkspace(baseline:RepoSnapshot,destination:string,signal?:AbortSignal){return initialize({...baseline,root:resolve(destination)},signal);}
/** Models write LF diffs, often without the final newline. Git needs both to match the source. */
function normalizeDiff(diff:string,files:RepoSnapshot['files']){
 // Empty formatting separators have no diff prefix. Actual blank source lines
 // retain their space, + or - prefix and must stay inside the hunk.
 const lines=diff.replace(/\n\n+(?=diff --git )/g,'\n').replace(/\n+$/,'').split('\n');let crlf=false,before=0,after=0;
 return lines.map((line,i)=>{
  if(before>0||after>0){
   if(line.startsWith('\\'))return line;
   if(!line.startsWith('+'))before--;if(!line.startsWith('-'))after--;
   return crlf&&!line.endsWith('\r')&&!lines[i+1]?.startsWith('\\')?(line||' ')+'\r':line;
  }
  const source=/^--- "?a\/(.+?)"?$/.exec(line),hunk=/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
  if(source){const content=Object.hasOwn(files,source[1])?files[source[1]].content:'';crlf=content.includes('\r\n')&&!/(?<!\r)\n/.test(content);}
  if(hunk){before=Number(hunk[1]??1);after=Number(hunk[2]??1);}
  return line;
 }).join('\n')+'\n';
}
export async function applyDiff(snapshot:RepoSnapshot,profile:RepoProfile,diff:string,signal?:AbortSignal){
 if(typeof diff!=='string'||!diff.trim()||Buffer.byteLength(diff)>profile.budgets.maxDiffBytes)throw new Error('Patch is empty or exceeds diff budget.');
 if(/^(?:old mode|new mode|new file mode|deleted file mode|rename |copy |similarity index|GIT binary patch|Binary files)/m.test(diff))throw new Error('Only text modifications to existing regular files are supported.');
 diff=normalizeDiff(diff,snapshot.files);
 // Models can miscount hunk lengths even when every source/context line matches.
 // Recount metadata at each stage; Git still checks context and the index exactly.
 const stats=await git(snapshot.root,['apply','--recount','--numstat','-z','-'],signal,diff),paths:string[]=[];
 for(const stat of stats.split('\0').filter(Boolean)){
  const m=/^(\d+)\t(\d+)\t([\s\S]+)$/.exec(stat);if(!m||!canChange(profile,m[3])||!Object.hasOwn(snapshot.files,m[3])||paths.includes(m[3]))throw new Error('Patch touches a protected, missing or unsafe path.');
  const path=m[3];if(!(await lstat(join(snapshot.root,path))).isFile())throw new Error('Patch target is not a regular file.');paths.push(path);
 }
 if(!paths.length||paths.length>profile.budgets.maxFiles)throw new Error('Patch exceeds file budget or has no changes.');
 await git(snapshot.root,['apply','--recount','--check','--index','-'],signal,diff);await git(snapshot.root,['apply','--recount','--index','--whitespace=nowarn','-'],signal,diff);
 const exported=await git(snapshot.root,['diff','--cached','--no-ext-diff','--no-textconv','--binary','--no-renames','HEAD'],signal);
 // Bind the canonical exported diff, not model whitespace or a different workspace.
 for(const path of paths)if(!(await lstat(join(snapshot.root,path))).isFile())throw new Error('Patch produced a non-regular file.');
 return {paths,diff:exported,patchHash:digest(exported),riskFlags:paths.filter(p=>/auth|pric|bill|payment|schema|migration/i.test(p)).map(p=>`Review sensitive path: ${p}`)};
}
export async function assertWorkspaceUnchanged(snapshot:RepoSnapshot){
 for(const [path,file] of Object.entries(snapshot.files))if(!(await lstat(join(snapshot.root,path))).isFile()||await readFile(join(snapshot.root,path),'utf8')!==file.content)throw new Error('Pinned baseline changed unexpectedly.');
}
