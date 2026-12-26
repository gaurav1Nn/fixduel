import {mkdir,rm} from 'node:fs/promises';
import {dirname,resolve,join} from 'node:path';
import {flags} from './repository-args';
import {loadProfile} from '../src/repository/profile';
import {runRepository} from '../src/repository/engine';
import {createCodexAgent} from '../src/repository/codex';
import {writeReview} from '../src/repository/report';
import {publicError} from '../src/core/policy';
async function main(){
 const args=flags(process.argv.slice(2),['profile','report','output']);if(!args.profile||!args.report||!args.output)throw new Error('Usage: npm run repair:repo -- --profile profile.json --report "Bug description" --output new-directory');
 const profile=await loadProfile(resolve(args.profile)),output=resolve(args.output),control=join(dirname(output),'.proof-model-'+Date.now());await mkdir(dirname(output),{recursive:true});
 const controller=new AbortController(),cancel=()=>controller.abort();process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{const run=await runRepository(profile,{outputDirectory:output,report:args.report,generation:'codex',agent:createCodexAgent(control),signal:controller.signal});const review=await writeReview(output,run);console.log(JSON.stringify({status:run.status,generation:run.generation,tokens:run.tokens,report:join(output,'report.json'),review}));process.exitCode=run.status==='verified'?0:1;}
 finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await rm(control,{recursive:true,force:true});}
}
main().catch(e=>{console.error(publicError(e));process.exitCode=2;});
