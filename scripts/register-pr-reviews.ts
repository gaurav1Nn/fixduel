import {resolve,join} from 'node:path';
import {approvedRepositories} from '../src/repository/catalog';
import {createPrReviewManifest} from '../src/repository/pr-registration';
import {publicError} from '../src/core/policy';

async function main(){
  const argv=process.argv.slice(2);
  if(argv.includes('--help')){
    process.stdout.write('Generate isolated PR checks from the current approved repository profiles.\n\nUsage\n  npm run setup:pr-reviews -- [--output <manifest.json>] [--overwrite]\n');
    return;
  }
  let destination:string|undefined,overwrite=false;
  for(let i=0;i<argv.length;i++){
    if(argv[i]==='--output'&&destination===undefined&&argv[i+1]&&!argv[i+1].startsWith('--'))destination=argv[++i];
    else if(argv[i]==='--overwrite'&&!overwrite)overwrite=true;
    else throw new Error('Use --output <manifest.json>, --overwrite or --help.');
  }
  const projects=await approvedRepositories();
  const path=resolve(destination??join(process.env.PROOF_DATA_DIR||'.proof','pr-reviews','manifest.json'));
  await createPrReviewManifest(projects,path,{overwrite});
  process.stdout.write('PR review manifest created for '+projects.length+' registered '+(projects.length===1?'repository':'repositories')+'.\n'+path+'\nSet PROOF_PR_REVIEW_MANIFEST to this path. Additional review categories remain pending until their trusted checks are configured.\n');
}

main().catch(error=>{process.stderr.write(publicError(error)+'\n');process.exitCode=1;});
