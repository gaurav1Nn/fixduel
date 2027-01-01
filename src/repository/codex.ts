import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {command} from '../core/process';
import {safeCommandEnv} from './profile';
import type {Proposal,RepairAgent} from './engine';
import {proposalSchema,readProposal,repairPrompt} from './repair-prompt';
export function codexEnvironment():NodeJS.ProcessEnv {
 // The CLI needs its own ChatGPT login, but repository commands never receive this environment.
 return {...safeCommandEnv(process.env.HOME||'/tmp'),PATH:process.env.PATH,...(process.env.CODEX_HOME?{CODEX_HOME:process.env.CODEX_HOME}:{}),...(process.env.TMPDIR?{TMPDIR:process.env.TMPDIR}:{})};
}
export function parseCodexProposal(text:string,events:string):Proposal{
 const proposal=readProposal(JSON.parse(text),'Codex');
 let tokens=0,reported=false;
 for(const line of events.split('\n').filter(Boolean)){
  let event;try{event=JSON.parse(line);}catch{continue;}
  if(event.type==='turn.failed')throw new Error('Codex repair turn failed.');
  if(event.type==='turn.completed'){
   const usage=event.usage;if(!Number.isSafeInteger(usage?.input_tokens)||usage.input_tokens<0||!Number.isSafeInteger(usage?.output_tokens)||usage.output_tokens<0)throw new Error('Codex token usage is unavailable.');
   tokens+=usage.input_tokens+usage.output_tokens;reported=true;
  }
 }
 if(!reported||tokens<=0)throw new Error('Codex token usage is unavailable.');
 return {...proposal,tokens,model:'Codex · authenticated subscription'};
}
export function createCodexAgent(controlDirectory:string):RepairAgent {
 return async input=>{
  await mkdir(controlDirectory,{recursive:true,mode:0o700});const id=randomUUID(),schemaPath=join(controlDirectory,`${id}.schema.json`),out=join(controlDirectory,`${id}.response.json`);await writeFile(schemaPath,JSON.stringify(proposalSchema),{mode:0o600});
  const result=await command(process.env.CODEX_BIN||'codex',['exec','--ignore-user-config','--ephemeral','-c','model_reasoning_effort="medium"','--sandbox','read-only','--skip-git-repo-check','--output-schema',schemaPath,'--output-last-message',out,'--json','-'],{cwd:input.workspace,input:repairPrompt(input),signal:input.signal,timeout:240000,env:codexEnvironment()});
  if(result.code!==0)throw new Error('Codex could not complete the repair. Check local login and account limits.');
  return parseCodexProposal(await readFile(out,'utf8'),result.stdout);
 };
}
