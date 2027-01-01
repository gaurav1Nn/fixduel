import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/core/store';

const recording=()=>import(new URL('../scripts/record-judges.mjs',import.meta.url).href);

test('judge capture permits only its local server and one exact opt-in for the approved pricing checks',async()=>{
  const {captureGuard}=await recording();
  const origin='http://127.0.0.1:31550',url=origin+'/api/inbox';
  const accepts=captureGuard(origin,'approved');
  const body={action:'watch',profileId:'owned-pricing',configurationHash:'approved'};
  assert.equal(accepts('GET',origin+'/demo'),true);
  assert.equal(accepts('GET','https://external.invalid/'),false);
  assert.equal(accepts('POST',origin+'/api/runs',body),false);
  assert.equal(accepts('POST','http://127.0.0.1:31551/api/inbox',body),false);
  for(const changes of [{action:'stop'},{profileId:'other'},{configurationHash:'stale'},{extra:true}]){
    assert.equal(accepts('POST',url,{...body,...changes}),false);
  }
  assert.equal(accepts('POST',url,body),true);
  assert.equal(accepts('POST',url,body),false);
});

test('the recording server uses a temporary single-run database and local pricing catalog without inherited credentials',async()=>{
  const {prepareCapture}=await recording();
  const root=await mkdtemp(join(tmpdir(),'judge-setup-'));
  try{
    const run={id:'saved-1',backend:'local',repository:{id:'owned-pricing',configurationHash:'approved'}};
    const entry={profile:{id:'owned-pricing'},summary:{...run.repository,execution:'local',name:'Pricing',criteria:['Check receipts']}};
    for(const changes of [{execution:'sprites'},{id:'other'},{configurationHash:'stale'},{github:{repo:'owner/repo'}}]){
      await assert.rejects(prepareCapture(root,run,{...entry,summary:{...entry.summary,...changes}}),/local pricing/);
    }
    const env=await prepareCapture(root,run,entry);
    assert.equal(env.PROOF_DATA_DIR,root);
    assert.equal(env.HOME,root);
    assert.equal(env.PROOF_BACKEND,'local');
    assert.equal(env.SPRITE_TOKEN,undefined);
    assert.equal(env.OPENAI_API_KEY,undefined);
    assert.equal(env.PROOF_GITHUB_GATEWAY,undefined);
    const entries=JSON.parse(await readFile(env.PROOF_REPOSITORY_PROFILES,'utf8'));
    assert.equal(entries.length,1);
    assert.equal(entries[0].execution,'local');
    assert.deepEqual(JSON.parse(await readFile(entries[0].profile,'utf8')),entry.profile);
    const store=new Store(join(root,'proof.sqlite'));
    try{
      assert.deepEqual(store.all().map(r=>r.id),[run.id]);
      assert.deepEqual(store.monitors(),[]);
    }finally{store.close();}
  }finally{await rm(root,{recursive:true,force:true});}
});
