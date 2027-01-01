import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs,{mkdir,writeFile,symlink,rename,truncate} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {fixtureRepository} from './helpers/repository';
import {loadPrManifest} from '../src/repository/pr-manifest';
import type {ApprovedRepository} from '../src/repository/catalog';

async function setup(t:TestContext){
  const f=await fixtureRepository(),previous=process.env.PROOF_PR_REVIEW_MANIFEST;
  t.after(async()=>{if(previous===undefined)delete process.env.PROOF_PR_REVIEW_MANIFEST;else process.env.PROOF_PR_REVIEW_MANIFEST=previous;await f.cleanup();});
  const project={profile:f.profile,summary:{id:f.profile.id}} as ApprovedRepository;
  const file=join(f.root,'manifest.json'),checks=join(f.root,'checks'),data=join(f.root,'data');
  await mkdir(checks);await mkdir(data);await writeFile(join(checks,'verify.mjs'),'console.log("verified");\n');
  await writeFile(join(data,'booking.json'),JSON.stringify({capacity:1,customers:['customer-a','customer-b']}));
  const config={profileId:f.profile.id,checksDirectory:'checks',datasetDirectory:'data',seed:42,maxDurationMs:30000,
    checks:[{id:'last-seat',category:'business',argv:['node','/checks/verify.mjs'],format:'assertions',timeoutMs:1000,repeats:2}]};
  process.env.PROOF_PR_REVIEW_MANIFEST=file;
  const save=(value:unknown=config)=>writeFile(file,JSON.stringify({version:1,profiles:[value]}));
  await save();return {...f,project,file,checks,data,config,save};
}
test('trusted manifests bind test scripts, dataset contents and seed to the execution hash',async t=>{
  const f=await setup(t),first=await loadPrManifest(f.project);assert.ok(first);
  assert.equal(first.config.checks[0].repeats,2);assert.equal(first.config.seed,42);
  assert.deepEqual(JSON.parse(first.datasetFiles['booking.json']).customers,['customer-a','customer-b']);
  await writeFile(join(f.data,'booking.json'),JSON.stringify({capacity:2}));
  const next=await loadPrManifest(f.project);assert.notEqual(next!.datasetHash,first.datasetHash);assert.notEqual(next!.hash,first.hash);
  await writeFile(join(f.checks,'verify.mjs'),'console.log("different");\n');
  assert.notEqual((await loadPrManifest(f.project))!.hash,next!.hash);
});
test('missing manifests are explicitly unconfigured and unsupported profiles receive no commands',async t=>{
  const f=await setup(t);delete process.env.PROOF_PR_REVIEW_MANIFEST;
  assert.equal(await loadPrManifest(f.project),undefined);
  process.env.PROOF_PR_REVIEW_MANIFEST=f.file;await f.save({...f.config,profileId:'another'});
  assert.equal(await loadPrManifest(f.project),undefined);
});
test('the PR cannot change its checks, data or worker commands through its own source tree',async t=>{
  const f=await setup(t);
  process.env.PROOF_PR_REVIEW_MANIFEST=join(f.repo,'manifest.json');await writeFile(process.env.PROOF_PR_REVIEW_MANIFEST,await import('node:fs/promises').then(fs=>fs.readFile(f.file,'utf8')));
  await assert.rejects(loadPrManifest(f.project),/outside/i);
  process.env.PROOF_PR_REVIEW_MANIFEST=f.file;
  await f.save({...f.config,checksDirectory:f.repo});await assert.rejects(loadPrManifest(f.project),/outside/i);
  await f.save({...f.config,checksDirectory:'checks'});await symlink(join(f.repo,'src/price.mjs'),join(f.checks,'linked.mjs'));
  await assert.rejects(loadPrManifest(f.project),/regular|symlink/i);
});
test('malformed commands, unsupported categories, duplicate IDs and unbounded runs are refused',async t=>{
  const f=await setup(t),base=f.config.checks[0];
  for(const change of [{argv:[]},{cwd:'../escape'},{category:'made-up'},{timeoutMs:0},{repeats:4},{format:'shell'},{extra:true}]){
    await f.save({...f.config,checks:[{...base,...change}]});await assert.rejects(loadPrManifest(f.project));
  }
  await f.save({...f.config,checks:[base,base]});await assert.rejects(loadPrManifest(f.project));
  await f.save({...f.config,maxDurationMs:99999999});await assert.rejects(loadPrManifest(f.project));
});

test('every regular fixture filename contributes to the frozen dataset hash',async t=>{
  const f=await setup(t);await writeFile(join(f.data,'__proto__'),'first');
  const first=await loadPrManifest(f.project);
  assert.equal(first!.datasetFiles['__proto__'],'first');
  await writeFile(join(f.data,'__proto__'),'changed');
  assert.notEqual((await loadPrManifest(f.project))!.datasetHash,first!.datasetHash);
});

test('a FIFO configured as the manifest is rejected without waiting for a writer',async t=>{
  const f=await setup(t),fifo=join(f.root,'manifest-fifo');
  const created=spawnSync('mkfifo',[fifo],{encoding:'utf8'});assert.equal(created.status,0,created.stderr);
  const modulePath=fileURLToPath(new URL('../src/repository/pr-manifest.ts',import.meta.url));
  const script=`process.env.PROOF_PR_REVIEW_MANIFEST=${JSON.stringify(fifo)}; const {loadPrManifest}=require(${JSON.stringify(modulePath)});loadPrManifest(${JSON.stringify(f.project)}).then(()=>process.exitCode=1).catch(error=>{console.error(error.message);process.exitCode=2});`;
  const result=spawnSync(process.execPath,['--import','tsx','--eval',script],{encoding:'utf8',timeout:1500});
  assert.equal(result.error,undefined,'Manifest reads must not wait for a FIFO writer.');
  assert.equal(result.status,2,result.stderr);assert.match(result.stderr,/regular file/i);
});

test('oversized manifest files are rejected from metadata before allocating their contents',async t=>{
  const f=await setup(t);
  // Sparse allocation is constant-space and Node refuses an unbounded read above 2 GiB.
  await truncate(f.file,3_000_000_000);
  await assert.rejects(loadPrManifest(f.project),/PR input.*size budget/i);
});

test('a trusted fixture replaced between inspection and open cannot enter a frozen snapshot',async t=>{
  const f=await setup(t),target=await fs.realpath(join(f.data,'booking.json')),original=fs.open;
  let replaced=false;
  t.mock.method(fs,'open',async(...args:Parameters<typeof fs.open>)=>{
    if(args[0]===target&&!replaced){
      replaced=true;await rename(target,target+'.old');await writeFile(target,'{"capacity":99}');
    }
    return original(...args);
  });
  await assert.rejects(loadPrManifest(f.project),/changed while|changed during/i);
  assert.equal(replaced,true);
});
