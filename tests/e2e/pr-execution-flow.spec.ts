import {test,expect} from '@playwright/test';
import {spawn,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join,relative} from 'node:path';
import {fixtureRepository} from '../helpers/repository';
import {safeCommandEnv} from '../../src/repository/profile';
import {createPrReviewManifest} from '../../src/repository/pr-registration';
import type {ApprovedRepository} from '../../src/repository/catalog';

test('the packaged server resolves a relative PR manifest before changing its working directory',async({request})=>{
  const f=await fixtureRepository(),token=randomUUID(),catalog=join(f.root,'catalog.json'),manifest=join(f.root,'reviews','manifest.json');
  let server:ChildProcess|undefined;
  try{
    const project={profile:f.profile,summary:{id:f.profile.id}} as ApprovedRepository;
    await createPrReviewManifest([project],manifest);
    await writeFile(catalog,JSON.stringify([{profile:f.file,name:'Pricing',criteria:['Charge the exact quantity.']}]));
    const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
    const address=socket.address();socket.close();await once(socket,'close');
    if(!address||typeof address==='string')throw new Error('No local port for the packaged PR test.');
    const origin='http://127.0.0.1:'+address.port,manifestPath=relative(process.cwd(),manifest);
    server=spawn(process.execPath,['scripts/start.mjs'],{stdio:'ignore',env:{
      ...safeCommandEnv(f.root),NODE_ENV:'production',PORT:String(address.port),HOSTNAME:'127.0.0.1',PROOF_ORIGIN:origin,
      PROOF_OWNER_TOKEN:token,PROOF_DATA_DIR:relative(process.cwd(),join(f.root,'state')),PROOF_REPOSITORY_PROFILES:catalog,
      PROOF_PR_REVIEW_MANIFEST:manifestPath,
    }});
    await expect.poll(async()=>request.get(origin+'/api/health',{timeout:1000}).then(response=>response.ok(),()=>false),{timeout:10000}).toBe(true);
    const url=origin+'/api/repositories/reviews?profileId='+f.profile.id;
    const visitor=await request.get(url);expect(visitor.status()).toBe(401);
    const publicBody=await visitor.text();
    for(const privateValue of [f.root,f.repo,f.suite,manifest,manifestPath])expect(publicBody).not.toContain(privateValue);
    const owner=await request.get(url,{headers:{Authorization:'Bearer '+token}});
    expect(owner.status()).toBe(200);expect(owner.headers()['cache-control']).toContain('private');
    const page=await owner.json();
    expect(page.profileId).toBe(f.profile.id);
    expect(page.execution.configured).toBe(true);
    expect(page.execution.available).toBe(false);
    expect(page.execution.reason).toContain('PROOF_PR_WORKER_IMAGE');
  }finally{
    if(server&&server.exitCode===null&&server.signalCode===null){const done=once(server,'exit');server.kill('SIGTERM');await done;}
    await f.cleanup();
  }
});
