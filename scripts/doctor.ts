import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { command } from '../src/core/process';
import { claudeAccess } from '../src/repository/claude';
async function main(){
 const report:{check:string;ready:boolean;detail:string}[]=[];const agent=process.env.PROOF_AGENT||'codex',backend=process.env.PROOF_BACKEND||'local';
 report.push({check:'Node.js',ready:Number(process.versions.node.split('.')[0])>=24,detail:process.version});
 report.push({check:'Browser',ready:existsSync(chromium.executablePath()),detail:existsSync(chromium.executablePath())?'Chromium installed':'Run npm exec playwright install chromium'});
 if(agent==='codex'){try{const r=await command(process.env.CODEX_BIN||'codex',['login','status']);report.push({check:'Repair model',ready:r.code===0,detail:r.code===0?'Codex authenticated':'Run codex login'});}catch{report.push({check:'Repair model',ready:false,detail:'Codex CLI not installed'});}}
 else report.push({check:'Repair model',ready:agent==='openai'?!!(process.env.OPENAI_API_KEY&&process.env.PROOF_MODEL):!!process.env.PROOF_MODEL_URL,detail:agent==='openai'?'OpenAI key/model presence only; no paid API request made':'Connector configuration presence only'});
 report.push({check:'Execution',ready:backend==='local'||!!(process.env.SPRITE_TOKEN||process.env.SPRITES_TOKEN||existsSync(join(homedir(),'.fly/config.yml'))),detail:backend==='local'?'Owned local fixture only; not hostile-code isolation':'Fly.io configuration presence; live lifecycle is verified separately'});
 report.push({check:'Owner access',ready:process.env.NODE_ENV!=='production'||!!process.env.PROOF_OWNER_TOKEN,detail:process.env.PROOF_OWNER_TOKEN?'Configured':'Local development access only'});
 const claude=await claudeAccess();
 // Claude is optional, so a missing sign-in is reported without failing the check.
 console.log(claude?`Claude for repository duels: ready with ${claude==='api-key'?'an API key (not verified)':'a signed-in account'}.`:'Claude for repository duels: not set up. Run claude auth login or set ANTHROPIC_API_KEY.');
 console.table(report);if(report.some(r=>!r.ready))process.exitCode=1;
}
main().catch(()=>{console.error('Readiness check failed. No credentials were printed.');process.exitCode=1;});
