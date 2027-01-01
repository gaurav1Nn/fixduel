import {mkdtemp,mkdir,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {command} from '../src/core/process';
import {redactPrivateText} from '../src/core/policy';
import {prDockerClientConfiguration} from '../src/repository/pr-sandbox';
import {DEFAULT_PR_WORKER_BASE,isImmutablePrImage,preparePrWorkerBuildContext} from '../src/repository/pr-worker-image';

async function main(){
  let root:string|undefined;
  try{
    const client=prDockerClientConfiguration(),base=process.env.PROOF_PR_WORKER_BASE_IMAGE||DEFAULT_PR_WORKER_BASE;
    if(!isImmutablePrImage(base))throw new Error('Configure an immutable worker base image digest.');
    root=await realpath(await mkdtemp(join(tmpdir(),'fixduel-pr-image-')));
    const config=join(root,'docker-config'),home=join(root,'home'),context=join(root,'context'),iidfile=join(root,'image-id');
    await mkdir(config);await mkdir(home);
    const env:NodeJS.ProcessEnv={NODE_ENV:'test',PATH:[dirname(process.execPath),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'].join(':'),HOME:home,DOCKER_CONFIG:config,TMPDIR:root,LANG:'C.UTF-8',...(client.host?{DOCKER_HOST:client.host}:{})};
    const inspected=await command(client.binary,['image','inspect',base],{env,timeout:10_000});
    if(inspected.code!==0)throw new Error('The pinned base image must already exist locally before building.');
    const {versions}=await preparePrWorkerBuildContext(context,resolve('node_modules'),base);
    const built=await command(client.binary,['build','--pull=false','--network=none','--iidfile',iidfile,context],{env,timeout:120_000});
    if(built.code!==0)throw new Error('Worker image build failed. '+redactPrivateText(built.stderr).slice(0,1000));
    const image=(await readFile(iidfile,'utf8')).trim();
    if(!/^sha256:[a-f0-9]{64}$/.test(image))throw new Error('Docker did not return an immutable local image ID.');
    const tested=await command(client.binary,[
      'run','--rm','--pull=never','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges',
      '--user','65534:65534','--pids-limit','64','--cpus','1','--memory','512m','--memory-swap','512m',
      '--entrypoint','/bin/sh',image,'-c','/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin node --version && /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin tsc --version',
    ],{env,timeout:15_000});
    if(tested.code!==0)throw new Error('The built worker could not execute its Node and TypeScript tools.');
    const lines=tested.stdout.trim().split('\n');
    if(lines.length!==2||!/^v\d+\.\d+\.\d+$/.test(lines[0])||lines[1]!=='Version '+versions.typescript)throw new Error('Worker tool versions did not match installed public packages.');
    console.log('PROOF_PR_WORKER_IMAGE='+image);
    console.log(JSON.stringify({node:lines[0],typescript:versions.typescript,nodeTypes:versions.nodeTypes,undiciTypes:versions.undiciTypes}));
  }catch(error){
    console.error(redactPrivateText(error instanceof Error?error.message:'Worker image setup failed.'));
    process.exitCode=1;
  }finally{if(root)await rm(root,{recursive:true,force:true});}
}
void main();
