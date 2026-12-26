import {mkdir,rm} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {flags} from './repository-args';
import {demoCases,prepareDemo,scriptedDemoAgent,type DemoCase} from '../src/repository/demo';
import {loadProfile} from '../src/repository/profile';
import {runRepository} from '../src/repository/engine';
import {createCodexAgent} from '../src/repository/codex';
import {writeReview} from '../src/repository/report';
import {publicError} from '../src/core/policy';
async function main(){
 const args=flags(process.argv.slice(2),['mode','case','output']),mode=args.mode||'scripted',kind=args.case||'all';
 if(!['scripted','codex'].includes(mode)||!(kind==='all'||demoCases.includes(kind as DemoCase))||!args.output)throw new Error('Usage: npm run demo:repository -- --mode scripted|codex --case all|quantity-receipt|rounding|zero-quantity --output new-directory');
 const output=resolve(args.output);await mkdir(dirname(output),{recursive:true});await mkdir(output,{mode:0o700});const cases=[];const controller=new AbortController(),cancel=()=>controller.abort();process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{for(const id of kind==='all'?demoCases:[kind as DemoCase]){
  const dir=join(output,id),{file}=await prepareDemo(dir,id),runDir=join(dir,'run'),control=join(dir,'model-control');
  try{const run=await runRepository(await loadProfile(file),{outputDirectory:runDir,generation:mode as 'scripted'|'codex',report:'Correct item quantity calculations, round extended prices to cents, and ensure receipts show the exact charged amount, including zero. Preserve all eight acceptance scenarios.',agent:mode==='codex'?createCodexAgent(control):scriptedDemoAgent,signal:controller.signal});cases.push({id,status:run.status,report:join(runDir,'report.json'),review:await writeReview(runDir,run)});}
  finally{await rm(control,{recursive:true,force:true});}
  if(controller.signal.aborted)break;
 }}finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);}
 console.log(JSON.stringify({mode,modelGenerated:mode==='codex',cases}));process.exitCode=cases.every(c=>c.status==='verified')?0:1;
}
main().catch(e=>{console.error(publicError(e));process.exitCode=2;});
