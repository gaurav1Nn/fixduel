// Shared by the server and the workbench, so nothing here may read files or settings.
export type Provider='codex'|'claude';
export type Duel='codex'|'claude'|'claude-codex';
export interface Repairers {a:Provider;b:Provider}
const duels:Record<Duel,Repairers>={codex:{a:'codex',b:'codex'},claude:{a:'claude',b:'claude'},'claude-codex':{a:'claude',b:'codex'}};
export const providerName=(provider:Provider)=>provider==='claude'?'Claude':'Codex';
export function repairersFor(duel:unknown):Repairers {
 if(duel===undefined)return {...duels.codex};
 if(typeof duel!=='string'||!Object.hasOwn(duels,duel))throw new Error('Choose Codex, Claude or both to write the fixes.');
 return {...duels[duel as Duel]};
}
/** Runs saved before Claude was supported have no choice recorded. Codex wrote both of their fixes. */
export const repairersOf=(run:{repairers?:Repairers}):Repairers=>run.repairers??duels.codex;
export function duelOf(run:{repairers?:Repairers}):Duel {
 const {a,b}=repairersOf(run);return a===b?a:'claude-codex';
}
export function writersOf(run:{repairers?:Repairers}):string {
 const {a,b}=repairersOf(run);return a===b?providerName(a):`${providerName(a)} and ${providerName(b)}`;
}
/** Names the model only when the owner chose one, so earlier duels read as they always have. */
export const fixName=(run:{repairers?:Repairers},id:'a'|'b')=>`Fix ${id.toUpperCase()}`+(run.repairers?` · ${providerName(run.repairers[id])}`:'');
