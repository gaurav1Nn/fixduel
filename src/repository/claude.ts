import {command} from '../core/process';
import {safeCommandEnv} from './profile';
import type {Proposal,RepairAgent} from './engine';
import {proposalSchema,readProposal,repairPrompt} from './repair-prompt';
export type ClaudeAccess='account'|'api-key'|false;
const signIn='Run claude auth login on this server, or set ANTHROPIC_API_KEY.';
export function claudeEnvironment():NodeJS.ProcessEnv {
 // Claude needs its own sign-in or API key. Repository commands never receive this environment.
 const env=safeCommandEnv(process.env.HOME||'/tmp');
 for(const key of ['PATH','TMPDIR','USER','CLAUDE_CONFIG_DIR','CLAUDE_CODE_OAUTH_TOKEN','ANTHROPIC_API_KEY'])if(process.env[key])env[key]=process.env[key];
 return env;
}
export function parseClaudeProposal(stdout:string):Proposal {
 let data;try{data=JSON.parse(stdout);}catch{throw new Error('Claude returned an unreadable response.');}
 if(data?.type!=='result'||data.is_error||data.subtype!=='success')throw new Error(`Claude could not complete the repair. Check its account limits. ${signIn}`);
 const proposal=readProposal(data.structured_output,'Claude');
 // Cached input counts too, as it does in the usage Codex reports.
 let tokens=0;const used=Object.entries(data.modelUsage??{}) as [string,Record<string,unknown>][];
 for(const [,usage] of used)for(const key of ['inputTokens','outputTokens','cacheReadInputTokens','cacheCreationInputTokens']){
  const value=usage?.[key];if(!Number.isSafeInteger(value)||value as number<0)throw new Error('Claude token usage is unavailable.');
  tokens+=value as number;
 }
 if(tokens<=0)throw new Error('Claude token usage is unavailable.');
 // A small helper model can appear beside the one that wrote the repair.
 const model=used.sort((x,y)=>(y[1].outputTokens as number)-(x[1].outputTokens as number))[0][0];
 return {...proposal,tokens,model:'Claude · '+model};
}
export function createClaudeAgent():RepairAgent {
 return async input=>{
  const model=process.env.PROOF_CLAUDE_MODEL?.trim();
  // Restricted mode keeps file access inside the workspace, and only reading tools are offered.
  // Safe mode ignores instructions, hooks and tools configured by the repository or this user.
  const result=await command(process.env.CLAUDE_BIN||'claude',['-p','--output-format','json','--json-schema',JSON.stringify(proposalSchema),'--restricted','--safe-mode','--tools','Read,Grep,Glob','--permission-mode','dontAsk','--strict-mcp-config','--disable-slash-commands','--no-session-persistence','--effort','medium',...(model?['--model',model]:[])],{cwd:input.workspace,input:repairPrompt(input),signal:input.signal,timeout:240000,env:claudeEnvironment()});
  if(result.code!==0)throw new Error(`Claude could not complete the repair. Check its account limits. ${signIn}`);
  return parseClaudeProposal(result.stdout);
 };
}
let checkedAt=0,known:ClaudeAccess|undefined;
async function readAccess():Promise<ClaudeAccess> {
 try{
  const result=await command(process.env.CLAUDE_BIN||'claude',['auth','status'],{cwd:process.cwd(),timeout:10000,env:claudeEnvironment()});
  if(JSON.parse(result.stdout).loggedIn!==true)return false;
  return process.env.ANTHROPIC_API_KEY?'api-key':'account';
 }catch{return false;}
}
/** Whether Claude is installed and signed in. An API key is only known to be present, not valid. */
export function claudeAccess():Promise<ClaudeAccess> {
 const access=readAccess();checkedAt=Date.now();
 void access.then(value=>{known=value;});
 return access;
}
/** The latest known answer, refreshed in the background so loading a page never waits for Claude. */
export function knownClaudeAccess(maxAgeMs=30_000):ClaudeAccess|undefined {
 if(Date.now()-checkedAt>=maxAgeMs)void claudeAccess();
 return known;
}
export async function requireClaude():Promise<void> {
 if(!await claudeAccess())throw new Error('Claude is not ready. '+signIn);
}
