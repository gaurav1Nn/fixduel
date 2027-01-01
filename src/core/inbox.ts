import type {Priority,Run} from './types';
import type {Store} from './store';

export type Lane='approval'|'review'|'blocked'|'working'|'attention'|'closed';
export function inboxItem(run:Run){
  const status=run.status;
  const passing=status==='checked'&&run.baseline?.passed===true;
  const lane:Lane=status==='awaiting_approval'?(run.blocker?'blocked':'approval')
    :status==='ready'?'review'
    :status==='failed'||(status==='checked'&&!passing)?'attention'
    :passing||status==='published'||status==='cancelled'?'closed':'working';
  const failure=run.baseline?.checks.find(c=>!c.passed);
  return {
    id:run.id,title:run.title,status,lane,priority:run.priority??'normal',blocker:run.blocker,
    at:run.statusAt??run.updatedAt,profileId:run.repository?.id,repository:run.repository?.name,
    revision:run.repository?.revision,monitored:run.monitored,reason:run.reason,
    updatedAt:run.updatedAt,selectedCandidate:run.selectedCandidate,
    failingCheck:status==='checked'?failure?.name:undefined,
    passed:run.baseline?.checks.filter(c=>c.passed).length,total:run.baseline?.checks.length,
  };
}
export type InboxItem=ReturnType<typeof inboxItem>;
export function sortInbox(items:InboxItem[]){
  const order:Record<Priority,number>={urgent:0,normal:1,low:2};
  return [...items].sort((a,b)=>Number(a.lane==='closed')-Number(b.lane==='closed')||
    order[a.priority]-order[b.priority]||b.at.localeCompare(a.at));
}
export function inboxItems(store:Store){
  return sortInbox(store.all().map(inboxItem));
}

// The browser's calendar day handles midnight and daylight saving without 24-hour arithmetic.
export function standup(items:InboxItem[],now=new Date()){
  const today=items.filter(item=>new Date(item.at).toDateString()===now.toDateString());
  return {
    completed:today.filter(item=>item.status==='published'||(item.status==='checked'&&item.lane==='closed')),
    failed:today.filter(item=>item.lane==='attention'),
    pending:items.filter(item=>item.lane==='approval'||item.lane==='review'),
    blocked:items.filter(item=>item.lane==='blocked'),
    active:items.filter(item=>item.lane==='working'),
  };
}

export function triage(store:Store,id:unknown,priority:unknown,blocker:unknown){
  if(typeof id!=='string'||(priority!=='urgent'&&priority!=='normal'&&priority!=='low')||
    typeof blocker!=='string'||blocker.length>300)throw new Error('Choose a valid priority and enter up to 300 characters for the blocker.');
  return inboxItem(store.mutate(id,run=>{
    if(inboxItem(run).lane==='closed')throw new Error('This assignment is already closed.');
    if(blocker.trim()&&run.status!=='awaiting_approval')throw new Error('Only an assignment awaiting approval can be blocked.');
    run.priority=priority;
    run.blocker=blocker.trim()||undefined;
  }));
}
