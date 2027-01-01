import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
import {approvedRepositories} from '../src/repository/catalog';
import {executeRepositoryRun} from '../src/repository/dashboard';
import {Store} from '../src/core/store';
import {publish} from '../src/core/publish';

test('repository publication requires the pinned commit and exact verified multiple-file repair',async()=>{
  const f=await fixtureRepository(),previous=process.env.PROOF_REPOSITORY_PROFILES;
  const store=new Store(join(f.root,'publication.sqlite'));
  await writeFile(join(f.root,'catalog.json'),JSON.stringify([{name:'Pricing',profile:f.file,criteria:['Two items cost $20.'],github:{repo:'owner/pricing',base:'main'}}]));
  process.env.PROOF_REPOSITORY_PROFILES=join(f.root,'catalog.json');
  try{
    const [registration]=await approvedRepositories();
    const run=store.createRepository({title:'Fix pricing',report:'Fix quantity and receipt'},registration);
    store.approve(run.id,run.criteria);store.queue(run.id);
    await executeRepositoryRun(run.id,store,new AbortController(),{dataDir:join(f.root,'data'),agent:async()=>({diff:twoFileDiff,summary:'Scripted test repair',tokens:10,model:'Scripted test'})});
    const ready=store.require(run.id),candidate=ready.candidates[0];assert.equal(candidate.status,'passed');
    store.approvePublication(run.id,'a',candidate.patchHash!,'owner/pricing','main');
    let moved=true,writes=0;const blobs:string[]=[];
    const fetchImpl:typeof fetch=async(url,init)=>{
      const path=new URL(String(url)).pathname;const method=init?.method||'GET';if(method!=='GET')writes++;
      if(path.endsWith('/git/ref/heads/main'))return Response.json({object:{sha:moved?'changed-head':f.profile.repository.revision}});
      if(path.includes('/git/commits/')&&method==='GET')return Response.json({tree:{sha:'base-tree'}});
      if(path.endsWith('/git/blobs')){blobs.push(JSON.parse(String(init?.body)).content);return Response.json({sha:'blob-'+blobs.length});}
      if(path.endsWith('/git/trees'))return Response.json({sha:'verified-tree'});
      if(path.endsWith('/git/commits'))return Response.json({sha:'new-commit'});
      if(path.endsWith('/git/refs'))return Response.json({});
      if(path.endsWith('/pulls')&&method==='GET')return Response.json([]);
      if(path.endsWith('/pulls'))return Response.json({html_url:'https://github.com/owner/pricing/pull/1'});
      throw new Error(`Unexpected request ${path}`);
    };
    const options={store,repo:'owner/pricing',base:'main',gateway:'https://github.stub',fetchImpl};
    await assert.rejects(publish(run.id,'a',candidate.patchHash!,options),/commit|source|revision/i);assert.equal(writes,0);
    moved=false;
    assert.equal(await publish(run.id,'a',candidate.patchHash!,options),'https://github.com/owner/pricing/pull/1');
    assert.equal(blobs.length,2);assert.ok(blobs.some(content=>content.includes('price * qty')));assert.ok(blobs.some(content=>content.includes('USD ${amount}')));
  }finally{store.close();if(previous===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=previous;await f.cleanup();}
});
