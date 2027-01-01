import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {getGitHubConfig,GitHubApiError,GitHubClient} from '../core/github';
import {digest,redactPrivateText} from '../core/policy';
import {command} from '../core/process';
import {encodeGitHubPath} from '../core/publish';
import type {Store} from '../core/store';
import {approvedRepositories,type ApprovedRepository} from './catalog';
import type {BugPattern,ChangedLine,Finding,PatternCheck,PullWarning,PullWatch} from './bug-pattern-types';
import {excluded,safeCommandEnv,safePath} from './profile';
import {regressionMemory,scenarioRunner,type ReplayInput} from './qa';
import {copyWorkspace,git,snapshotRepository,type RepoSnapshot} from './workspace';
import {recordPatternReview} from './pr-review';

type Project=ApprovedRepository;
type Client=Pick<GitHubClient,'request'>;
interface Change {path:string;added:{line:number;code:string}[]}
/** Returns the changed source, or explains why it must not or cannot run. */
type Head=(base:RepoSnapshot,directory:string)=>Promise<RepoSnapshot>;

const lessons:Record<ReplayInput['kind'],[title:string,mistake:string,advice:string]>={
  race:['Double booking under simultaneous requests','Several requests can pass the same availability check before any of them saves.','Check availability and save in one transaction.'],
  retry:['Duplicate result from a retried request','A retry with the same request key is handled as new work.','Return the original result when a request key is reused.'],
  cancel:['Repeated cancellation restores capacity twice','Cancelling the same item again changes the state a second time.','Change capacity only when the item moves from active to cancelled.'],
  rebook:['Late cancellation affects a replacement booking','A delayed request changes a seat that has since been booked by someone else.','Cancel only the original active booking by its ID.'],
  ownership:['Another user can cancel a booking','Cancellation does not verify the booking owner.','Verify ownership before changing the booking and reject other users.'],
  charge:['Wrong total from price and quantity','The charged total does not equal the unit price times the quantity.','Multiply the unit price by the exact quantity, then round once to cents.'],
  receipt:['Receipt differs from the amount charged','The displayed amount is changed after the charge is calculated.','Display the charged amount without adding, rounding or defaulting it.'],
  checkout:['Checkout total or receipt is incorrect','The total or printed receipt differs from the expected charge.','Round the extended price once and print the exact amount charged.'],
};
const keywords=new Set('async await break case catch class const continue delete do else export extends finally for function if import in instanceof let new null of return static switch this throw true false try typeof undefined var void while yield'.split(' '));

/** Local names become placeholders. Operators, numbers, called functions and properties stay. */
function shape(code:string){
  const text=code.replace(/(['"])(?:\\.|(?!\1).)*\1/g,' "" ').replace(/\/\/.*$/,'').replace(/^\s*(?:\/?\*).*$/,'');
  const tokens=text.match(/[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|[^\s\w]/g)??[];
  return tokens.map((token,i)=>!/^[A-Za-z_]/.test(token)||keywords.has(token)||tokens[i-1]==='.'||tokens[i+1]==='('?token:'v');
}
/** Overlap of neighbouring tokens, from 0 (unrelated) to 1 (same structure). */
export function similarity(left:string,right:string){
  const pairs=(tokens:string[])=>tokens.slice(1).map((token,i)=>tokens[i]+' '+token);
  const a=shape(left),b=shape(right);
  // Very short lines look alike without sharing a mistake.
  if(a.length<8||b.length<8)return 0;
  const first=pairs(a),rest=pairs(b),total=first.length+rest.length;
  let shared=0;
  for(const pair of first){const i=rest.indexOf(pair);if(i>=0){shared++;rest.splice(i,1);}}
  return 2*shared/total;
}
const SIMILAR=0.85;

function parsePatch(path:string,patch:string){
  const added:Change['added']=[],removed:string[]=[];let line=0,inside=false;
  for(const text of patch.split('\n')){
    const hunk=/^@@ -\d+(?:,\d+)? \+(\d+)/.exec(text);
    if(hunk){line=Number(hunk[1]);inside=true;}
    else if(!inside)continue;
    else if(text.startsWith('+'))added.push({line:line++,code:text.slice(1)});
    else if(text.startsWith('-'))removed.push(text.slice(1));
    else if(text.startsWith(' ')||text==='')line++;
  }
  return {path,added,removed};
}
function parseDiff(diff:string){
  return diff.split(/^(?=diff --git )/m).filter(Boolean).map(part=>parsePatch(/^\+\+\+ "?b\/(.+?)"?$/m.exec(part)?.[1]??'',part)).filter(file=>file.path);
}

function withDatabase<T>(store:Store,project:Project,work:(db:DatabaseSync,scope:string)=>T):T{
  const scope=digest(JSON.stringify([project.profile.id,project.profile.repository.path])),db=new DatabaseSync(store.path);
  try{
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS pattern_mutes(scope TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(scope,id));
      CREATE TABLE IF NOT EXISTS pattern_watches(scope TEXT PRIMARY KEY,repo TEXT NOT NULL,checked_at TEXT,problem TEXT);
      CREATE TABLE IF NOT EXISTS pattern_seen(scope TEXT NOT NULL,version TEXT NOT NULL,failures INTEGER NOT NULL,done INTEGER NOT NULL,PRIMARY KEY(scope,version));
      CREATE TABLE IF NOT EXISTS pattern_checks(id TEXT PRIMARY KEY,scope TEXT NOT NULL,data TEXT NOT NULL)`);
    return work(db,scope);
  }finally{db.close();}
}

/** Patterns are derived only from repairs that passed independent verification. */
export function bugPatterns(store:Store,project:Project):BugPattern[]{
  const clean=(text:string,size:number)=>redactPrivateText(text,[project.profile.repository.path,project.profile.acceptance.directory]).trim().slice(0,size);
  const muted=withDatabase(store,project,(db,scope)=>new Set(db.prepare('SELECT id FROM pattern_mutes WHERE scope=?').all(scope).map(row=>String(row.id))));
  const found=new Map<string,BugPattern>();
  for(const saved of regressionMemory(store,project)){
    const known=found.get(saved.input.kind);
    if(known){known.cases.push(saved.input);continue;}
    const run=saved.sourceRun?store.get(saved.sourceRun):undefined;
    const fix=run?.candidates.find(c=>c.id===saved.sourceCandidate);
    if(!run||!fix)continue;
    const files=parseDiff(fix.diff),[title,mistake,advice]=lessons[saved.input.kind];
    const lines=(pick:(file:ReturnType<typeof parsePatch>)=>string[]):ChangedLine[]=>files.flatMap(file=>pick(file).filter(code=>code.trim()).map(code=>({file:file.path,code:clean(code,300)}))).slice(0,40);
    const cause=run.repositoryReport?.candidates.find(c=>c.id===fix.id)?.attempts.at(-1)?.explanation?.cause;
    found.set(saved.input.kind,{
      id:digest('bug-pattern-'+saved.input.kind).slice(0,16),kind:saved.input.kind,title,mistake:clean(cause||mistake,400),advice,
      before:lines(file=>file.removed),after:lines(file=>file.added.map(line=>line.code)),files:files.map(file=>file.path),
      sourceRun:run.id,learnedAt:run.createdAt,cases:[saved.input],muted:false,
    });
  }
  return [...found.values()].map(pattern=>({...pattern,muted:muted.has(pattern.id)}));
}

export function mutePattern(store:Store,project:Project,id:unknown,muted:boolean){
  if(typeof id!=='string'||!bugPatterns(store,project).some(pattern=>pattern.id===id))throw new Error('Choose a saved bug pattern.');
  withDatabase(store,project,(db,scope)=>db.prepare(muted?'INSERT OR IGNORE INTO pattern_mutes(scope,id) VALUES(?,?)':'DELETE FROM pattern_mutes WHERE scope=? AND id=?').run(scope,id));
}

// A new input for an existing mistake matters. Re-verifying identical inputs
// in a different order, or changing a run's timestamp, does not.
function activePatterns(store:Store,project:Project){
  return bugPatterns(store,project).filter(pattern=>!pattern.muted);
}
function patternHash(patterns:BugPattern[],runner:string){
  const inputs=patterns.map(({id,before,after,files,cases})=>({
    id,before,after,files,cases:cases.map(input=>JSON.stringify(input)).sort(),
  })).sort((a,b)=>a.id.localeCompare(b.id));
  return digest(JSON.stringify({inputs,runner}));
}

export function recentChecks(store:Store,project:Project):PatternCheck[]{
  return withDatabase(store,project,(db,scope)=>db.prepare('SELECT data FROM pattern_checks WHERE scope=? ORDER BY rowid DESC LIMIT 10').all(scope).map(row=>JSON.parse(String(row.data)) as PatternCheck));
}
function findCheck(store:Store,project:Project,id:unknown):PatternCheck|undefined{
  if(typeof id!=='string')return;
  return withDatabase(store,project,(db,scope)=>{
    const row=db.prepare('SELECT data FROM pattern_checks WHERE scope=? AND id=?').get(scope,id);
    return row&&JSON.parse(String(row.data)) as PatternCheck;
  });
}
function save(store:Store,project:Project,check:PatternCheck){
  withDatabase(store,project,(db,scope)=>db.prepare('INSERT INTO pattern_checks(id,scope,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(check.id,scope,JSON.stringify(check)));
}

function latestPulls(store:Store,project:Project){
  const saved=withDatabase(store,project,(db,scope)=>db.prepare(`SELECT data FROM pattern_checks WHERE rowid IN (
    SELECT max(rowid) FROM pattern_checks WHERE scope=? AND json_extract(data,'$.source.kind')='pull' GROUP BY json_extract(data,'$.source.number')
  ) ORDER BY rowid DESC`).all(scope));
  const latest=new Map<number,PatternCheck>();
  for(const row of saved){
    const item=JSON.parse(String(row.data)) as PatternCheck;
    if(item.source.kind==='pull'&&item.baseRevision===project.summary.revision&&item.configurationHash===project.summary.configurationHash
      &&item.source.url===`https://github.com/${project.summary.github?.repo}/pull/${item.source.number}`)latest.set(item.source.number,item);
  }
  return latest;
}

function alreadyChecked(prior:PatternCheck|undefined,head:string,hash:string):prior is PatternCheck{
  return !!prior&&!prior.outdated&&!prior.retryable&&prior.source.head===head&&prior.patternHash===hash;
}

function closest(pattern:BugPattern,changes:Change[]){
  let best:{file:string;line:number;code:string;score:number}|undefined;
  for(const change of changes)for(const {line,code} of change.added){
    const score=Math.max(0,...pattern.before.map(old=>similarity(old.code,code)));
    // Code that looks at least as much like the correction is not the mistake.
    if(score<SIMILAR||score<=Math.max(0,...pattern.after.map(fix=>similarity(fix.code,code))))continue;
    if(!best||score>best.score)best={file:change.path,line,code:code.trim().slice(0,200),score};
  }
  return best;
}

async function observe(project:Project,workspace:string,home:string,cases:ReplayInput[],runner:string,signal:AbortSignal){
  await mkdir(home);
  const result=await command(process.execPath,['--input-type=module','-',workspace,JSON.stringify(cases)],{
    input:runner,cwd:home,env:safeCommandEnv(home),signal,timeout:project.profile.budgets.commandTimeMs,
  });
  const values=result.code===0?JSON.parse(result.stdout):undefined;
  if(!Array.isArray(values)||values.length!==cases.length||values.some(v=>typeof v?.passed!=='boolean'||typeof v?.detail!=='string'))throw new Error('Incomplete result.');
  return values as {passed:boolean;detail:string}[];
}

/** Runs the same saved cases on the approved commit and on the change, in temporary copies. */
async function prove(project:Project,cases:ReplayInput[],head:Head,runner:string,signal:AbortSignal){
  const root=await realpath(await mkdtemp(join(tmpdir(),'fixduel-pattern-check-')));
  try{
    const base=await snapshotRepository(project.profile,join(root,'base'),signal);
    const changed=await head(base,join(root,'head'));
    const before=await observe(project,base.root,join(root,'home-base'),cases,runner,signal);
    const after=await observe(project,changed.root,join(root,'home-head'),cases,runner,signal);
    return {before,after};
  }finally{await rm(root,{recursive:true,force:true});}
}

class CheckSuperseded extends Error {}

async function check(store:Store,project:Project,source:PatternCheck['source'],changes:Change[],head:Head|string,signal:AbortSignal,confirmHead?:()=>Promise<boolean>){
  const runner=await scenarioRunner().catch(()=>''),patterns=activePatterns(store,project),hash=patternHash(patterns,runner);
  if(confirmHead&&source.kind==='pull'){
    if(!patterns.length||!watchState(store,project).enabled)throw new CheckSuperseded();
    // Another poller may have finished this same work before we claimed the worker.
    const prior=latestPulls(store,project).get(source.number);
    if(alreadyChecked(prior,source.head,hash))return prior;
  }
  const relevant=patterns.map(pattern=>({pattern,match:closest(pattern,changes),touched:changes.find(change=>pattern.files.includes(change.path))?.path})).filter(item=>item.match||item.touched);
  const cases=relevant.flatMap(item=>item.pattern.cases);
  let note=typeof head==='string'?head:undefined,proof:Awaited<ReturnType<typeof prove>>|undefined,retryable:true|undefined;
  if(cases.length&&typeof head!=='string'){
    if(project.summary.execution==='sprites')note='This repository runs on Sprites, where pattern tests are not available yet. Results compare code only.';
    else try{
      if(!runner)throw new Error('The scenario runner is unavailable.');
      proof=await prove(project,cases,head,runner,signal);
    }
    catch(error){
      signal.throwIfAborted();
      // A temporary fetch or runner failure must not replace the last check
      // with a clean result and permanently consume this automatic replay.
      if(confirmHead)throw error;
      retryable=true;
      note='The saved tests could not run on this change. Results compare code only.';
    }
  }
  const findings:Finding[]=[];let offset=0;
  for(const {pattern,match,touched} of relevant){
    const range=pattern.cases.map((_,i)=>offset+i);offset+=pattern.cases.length;
    const failing=range.filter(i=>proof&&!proof.after[i].passed),added=failing.find(i=>proof!.before[i].passed);
    const level=added!==undefined?'repeat':failing.length?'existing':'similar';
    // The saved test covers the files of the original fix, so a pass there clears them.
    if(level==='similar'&&(!match||proof&&pattern.files.includes(match.file)))continue;
    const place=match??{file:touched!,line:changes.find(change=>change.path===touched)?.added[0]?.line,code:undefined};
    const shown=added??failing[0];
    findings.push({
      patternId:pattern.id,level,title:pattern.title,advice:pattern.advice,file:place.file,line:place.line,code:place.code,
      learnedFrom:pattern.files[0],learnedAt:pattern.learnedAt,sourceRun:pattern.sourceRun,proof:shown===undefined?undefined:proof!.after[shown].detail,
    });
  }
  const order={repeat:0,similar:1,existing:2};
  findings.sort((a,b)=>order[a.level]-order[b.level]);
  const result:PatternCheck={
    id:randomUUID(),at:new Date().toISOString(),source,baseRevision:project.summary.revision,
    configurationHash:project.summary.configurationHash,patternHash:hash,compared:patterns.length,tested:proof?cases.length:0,
    findings,note:cases.length?note:undefined,automatic:confirmHead?true:undefined,retryable,
  };
  if(confirmHead&&source.kind==='pull'){
    if(!await confirmHead()||!watchState(store,project).enabled||patternHash(activePatterns(store,project),runner)!==hash)throw new CheckSuperseded();
    signal.throwIfAborted();
    const previous=latestPulls(store,project).get(source.number);
    // Unrelated lessons must not resurface a handled warning. A newly
    // confirmed regression still needs attention after a similarity notice.
    if(previous?.source.head===source.head&&findings.every(f=>f.level==='existing'||previous.findings.some(old=>old.patternId===f.patternId&&old.level===f.level))){
      result.dismissed=previous.dismissed;
      result.commentUrl=previous.commentUrl;
    }
  }
  save(store,project,result);
  recordPatternReview(store,project,result);
  return result;
}

/** One local job at a time, including repairs, so checks never compete for the worker. */
async function exclusively<T>(store:Store,signal:AbortSignal,work:(signal:AbortSignal)=>Promise<T>){
  const claim=store.claimPlanner(),controller=new AbortController();
  const timer=setInterval(()=>{try{if(!store.heartbeatExecution(claim))controller.abort();}catch{controller.abort();}},1000);
  timer.unref();
  try{return await work(AbortSignal.any([signal,controller.signal]));}
  finally{clearInterval(timer);store.releaseExecution(claim);}
}
const moved='This change does not start from the registered commit, so saved tests did not run. Results compare code only.';

export async function checkBranch(store:Store,project:Project,name:unknown,signal:AbortSignal):Promise<PatternCheck>{
  const {path,revision}=project.profile.repository;
  if(typeof name!=='string'||!/^[A-Za-z0-9][\w./-]{0,199}$/.test(name)||name.includes('..'))throw new Error('Enter a valid local branch name.');
  const head=(await git(path,['rev-parse','--verify','--quiet','--end-of-options',`refs/heads/${name}^{commit}`],signal).catch(()=>{throw new Error('This local branch was not found.');})).trim();
  return exclusively(store,signal,async active=>{
    const base=(await git(path,['merge-base',revision,head],active).catch(()=>{throw new Error('This branch shares no history with the registered commit.');})).trim();
    const changes=parseDiff(await git(path,['diff','--no-ext-diff','--no-textconv','--no-color','--no-renames','-U0',base,head],active));
    return check(store,project,{kind:'branch',name,head},changes,base!==revision?moved:(_base,directory)=>
      snapshotRepository({...project.profile,repository:{path,revision:head}},directory,active),active);
  });
}

async function readPull(client:Client,repo:string,number:number){
  const pull=await client.request(`/repos/${repo}/pulls/${number}`).catch(error=>{
    throw new Error(error instanceof GitHubApiError&&error.status===404?'Pull request not found. Check the number and repository access.':'Could not read this pull request. Check GitHub connector access and try again.');
  });
  if(pull?.number!==number||typeof pull.title!=='string'||!/^[a-f0-9]{40}$/.test(pull.head?.sha??''))throw new Error('GitHub did not return a matching pull request.');
  if(pull.state!=='open')throw new Error('Only open pull requests can be checked.');
  return pull;
}
function destination(project:Project){
  const repo=project.summary.github?.repo;
  if(!repo)throw new Error('Add a GitHub destination to this repository registration, or check a local branch.');
  return repo;
}

export async function checkPull(store:Store,project:Project,number:unknown,client:Client,signal:AbortSignal,automatic?:true):Promise<PatternCheck>{
  const repo=destination(project),{revision}=project.summary;
  if(typeof number!=='number'||!Number.isSafeInteger(number)||number<1)throw new Error('Enter a positive pull request number.');
  const pull=await readPull(client,repo,number),head:string=pull.head.sha;
  const compared=await client.request(`/repos/${repo}/compare/${revision}...${head}`).catch(()=>{throw new Error('GitHub could not compare this pull request with the registered commit. Push that commit first.');});
  if(!Array.isArray(compared?.files))throw new Error('GitHub did not return the changed files.');
  const files=(compared.files as {filename:string;status:string;patch?:string;previous_filename?:string}[]).filter(file=>safePath(file.filename));
  const changes=files.filter(file=>file.status!=='removed').map(file=>parsePatch(file.filename,file.patch??''));
  const blocked=pull.head.repo?.full_name?.toLowerCase()!==repo.toLowerCase()?'This pull request comes from a fork. Its code was not run on this machine. Results compare code only.'
    :compared.merge_base_commit?.sha!==revision?moved
    :compared.files.length>=300||files.length!==compared.files.length?'This pull request is too large or has unsupported file names, so saved tests did not run.':undefined;
  const source={kind:'pull' as const,number,title:redactPrivateText(pull.title).slice(0,200),url:`https://github.com/${repo}/pull/${number}`,head};
  return exclusively(store,signal,active=>check(store,project,source,changes,blocked??(async(base,directory)=>{
    const next={...base.files};
    for(const file of files){
      active.throwIfAborted();
      if(file.previous_filename)delete next[file.previous_filename];
      if(file.status==='removed'){delete next[file.filename];continue;}
      if(excluded(file.filename))continue;
      const saved=await client.request(`/repos/${repo}/contents/${encodeGitHubPath(file.filename)}?ref=${head}`);
      if(saved?.type!=='file'||saved.encoding!=='base64'||typeof saved.content!=='string')throw new Error('Unsupported file.');
      next[file.filename]={content:Buffer.from(saved.content,'base64').toString('utf8'),executable:base.files[file.filename]?.executable??false};
    }
    return copyWorkspace({...base,files:next},directory,active);
  }),active,automatic?async()=>(await readPull(client,repo,number)).head.sha===head:undefined));
}

// Pull request text is untrusted. Inside a code span it cannot mention people or add markup.
const span=(text:string)=>'`'+(redactPrivateText(text).replace(/[`\r\n]+/g,' ').trim().slice(0,300)||' ')+'`';
export function commentFor(result:PatternCheck){
  const shown=result.findings.filter(finding=>finding.level!=='existing').slice(0,3);
  if(!shown.length)throw new Error('This check has no warning to post.');
  const parts=shown.map(finding=>[
    `**${finding.level==='repeat'?'🔴 Repeated bug':'🟡 Worth checking'}: ${finding.title}**`,
    `${span(finding.file)}${finding.line?' line '+finding.line:''}${finding.code?': '+span(finding.code):''}`,
    finding.level==='repeat'?`**Proof:** ${span(finding.proof!)}. The same test passes without this change.`:'This resembles code that caused a bug before. No test has proven a problem here.',
    `**Avoid it:** ${finding.advice}`,
    `Learned from a verified fix in ${span(finding.learnedFrom)} on ${finding.learnedAt.slice(0,10)}.`,
  ].join('\n\n'));
  return ['### 👀 Déjà Bug: you have fixed this before',...parts,`---\nChecked commit ${span(result.source.head.slice(0,12))} with Fixduel. This is advice and does not block merging.`].join('\n\n');
}

const posting=new Set<string>();
export async function postComment(store:Store,project:Project,id:unknown,client:Client){
  const repo=destination(project),result=findCheck(store,project,id);
  if(!result||result.source.kind!=='pull')throw new Error('Choose a saved pull request check.');
  if(result.commentUrl||posting.has(result.id))throw new Error('This warning was already posted.');
  const body=commentFor(result),{number,head}=result.source;
  posting.add(result.id);
  try{
    const runner=await scenarioRunner().catch(()=>''),latest=latestPulls(store,project).get(number);
    if(!latest||latest.outdated||latest.id!==result.id||result.patternHash!==patternHash(activePatterns(store,project),runner))
      throw new Error('The saved check changed. Check it again before commenting.');
    if((await readPull(client,repo,number)).head.sha!==head)throw new Error('The pull request changed after this check. Check it again before commenting.');
    const created=await client.request(`/repos/${repo}/issues/${number}/comments`,'POST',{body});
    result.commentUrl=typeof created?.html_url==='string'&&created.html_url.startsWith('https://github.com/')?created.html_url:`https://github.com/${repo}/pull/${number}`;
    save(store,project,result);
    return result.commentUrl!;
  }finally{posting.delete(result.id);}
}

/** The newest check of each pull request, while its warning still needs the owner. */
export function openWarnings(store:Store,project:Project):PatternCheck[]{
  const waiting=[...latestPulls(store,project).values()].filter(item=>!item.outdated&&!item.commentUrl&&!item.dismissed&&item.findings.some(finding=>finding.level!=='existing'));
  if(!waiting.length)return [];
  const active=new Set(activePatterns(store,project).map(pattern=>pattern.id));
  return waiting.map(item=>({...item,findings:item.findings.filter(f=>active.has(f.patternId))})).filter(item=>item.findings.some(f=>f.level!=='existing'));
}
export function dismissWarning(store:Store,project:Project,id:unknown){
  const found=findCheck(store,project,id);
  if(!found)throw new Error('Choose a saved pull request check.');
  save(store,project,{...found,dismissed:true});
}

/** Watching belongs to one GitHub destination, so changing the destination turns it off. */
export function watchState(store:Store,project:Project):PullWatch{
  const row=withDatabase(store,project,(db,scope)=>db.prepare('SELECT * FROM pattern_watches WHERE scope=?').get(scope));
  if(!row||row.repo!==project.summary.github?.repo)return {enabled:false};
  return {enabled:true,checkedAt:row.checked_at?String(row.checked_at):undefined,problem:row.problem?String(row.problem):undefined};
}
export function watchPulls(store:Store,project:Project,enabled:boolean){
  const repo=enabled?destination(project):'';
  withDatabase(store,project,(db,scope)=>{
    if(enabled)db.prepare('INSERT INTO pattern_watches(scope,repo) VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET repo=excluded.repo,checked_at=NULL,problem=NULL').run(scope,repo);
    else db.prepare('DELETE FROM pattern_watches WHERE scope=?').run(scope);
  });
}

/** Recheck open pulls when the source, configuration or verified cases change. */
export async function pollPulls(store:Store,project:Project,client:Client|undefined,signal:AbortSignal):Promise<number>{
  // With nothing to compare, a version must not be recorded as checked.
  if(!watchState(store,project).enabled||store.hasActiveRun())return 0;
  const patterns=activePatterns(store,project);
  if(!patterns.length)return 0;
  const repo=destination(project);let checked=0,problem:string|undefined;
  try{
    if(!client)throw new Error('Connect GitHub in Connections to watch pull requests.');
    const runner=await scenarioRunner().catch(()=>'');
    if(!runner)throw new Error('The saved tests are unavailable. Retrying automatically.');
    const hash=patternHash(patterns,runner);
    const open=await client.request(`/repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=100`).catch(()=>undefined);
    if(!Array.isArray(open))throw new Error('Could not read pull requests from GitHub. Retrying automatically.');
    const latest=latestPulls(store,project);
    // A full page may hide more open pull requests, so absence proves nothing then.
    for(const [number,prior] of latest){
      const pull=open.find(item=>item?.number===number);
      if(!prior.outdated&&(pull?pull.head?.sha!==prior.source.head:open.length<100))save(store,project,{...prior,outdated:true});
    }
    for(const pull of open){
      signal.throwIfAborted();
      if(!Number.isSafeInteger(pull?.number)||!/^[a-f0-9]{40}$/.test(pull.head?.sha??''))continue;
      const prior=latest.get(pull.number);
      if(alreadyChecked(prior,pull.head.sha,hash))continue;
      const version=[pull.number,pull.head.sha,project.summary.revision,project.summary.configurationHash,hash].join(':');
      const seen=withDatabase(store,project,(db,scope)=>db.prepare('SELECT failures FROM pattern_seen WHERE scope=? AND version=?').get(scope,version));
      const failed=`Pull request #${pull.number} could not be checked automatically. Check it by hand.`;
      if(Number(seen?.failures??0)>=3){problem??=failed;continue;}
      if(checked>=5||store.hasActiveRun()||!watchState(store,project).enabled)break;
      try{
        const result=await checkPull(store,project,pull.number,client,signal,true);
        latest.set(pull.number,result);
        if(seen)withDatabase(store,project,(db,scope)=>db.prepare('DELETE FROM pattern_seen WHERE scope=? AND version=?').run(scope,version));
        checked++;
      }catch(error){
        signal.throwIfAborted();
        // Another job took the worker first. That is not a failure of this pull request.
        if(store.hasActiveRun()||!watchState(store,project).enabled)break;
        if(error instanceof CheckSuperseded)continue;
        withDatabase(store,project,(db,scope)=>db.prepare(`INSERT INTO pattern_seen(scope,version,failures,done) VALUES(?,?,1,0)
          ON CONFLICT(scope,version) DO UPDATE SET failures=failures+1`).run(scope,version));
        problem??=failed;
      }
    }
  }catch(error){problem=error instanceof Error?error.message:'Pull requests could not be checked.';}
  withDatabase(store,project,(db,scope)=>db.prepare('UPDATE pattern_watches SET checked_at=?,problem=? WHERE scope=?').run(new Date().toISOString(),problem??null,scope));
  return checked;
}
// Without watches or saved pull requests, an unavailable checkout is not this feature's concern.
function saved(store:Store,table:'pattern_watches'|'pattern_checks'){
  const db=new DatabaseSync(store.path);
  try{
    db.exec('PRAGMA busy_timeout=5000');
    return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)
      &&!!db.prepare(table==='pattern_watches'?'SELECT 1 FROM pattern_watches LIMIT 1':"SELECT 1 FROM pattern_checks WHERE json_extract(data,'$.source.kind')='pull' LIMIT 1").get();
  }finally{db.close();}
}
export async function pollWatchedPulls(store:Store){
  if(!saved(store,'pattern_watches'))return;
  const watched=(await approvedRepositories()).filter(project=>watchState(store,project).enabled);
  if(!watched.length)return;
  const config=getGitHubConfig(),client=config&&new GitHubClient(config);
  for(const project of watched)await pollPulls(store,project,client,AbortSignal.timeout(600_000));
}
export async function patternWarnings(store:Store):Promise<PullWarning[]>{
  if(!saved(store,'pattern_checks'))return [];
  return (await approvedRepositories()).flatMap(project=>openWarnings(store,project).flatMap(({source,findings})=>source.kind!=='pull'?[]:[{
    profileId:project.summary.id,name:project.summary.name,number:source.number,title:source.title,repeated:findings.some(finding=>finding.level==='repeat'),
  }]));
}
