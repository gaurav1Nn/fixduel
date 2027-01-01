import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,stat,access,symlink,chmod,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureRepository} from './helpers/repository';
import {command} from '../src/core/process';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadPrManifest} from '../src/repository/pr-manifest';
import type {ApprovedRepository} from '../src/repository/catalog';
import {createPrReviewManifest} from '../src/repository/pr-registration';

async function fixture(t:TestContext){
  const f=await fixtureRepository(),old=process.env.PROOF_PR_REVIEW_MANIFEST;
  t.after(async()=>{if(old===undefined)delete process.env.PROOF_PR_REVIEW_MANIFEST;else process.env.PROOF_PR_REVIEW_MANIFEST=old;await f.cleanup();});
  const project={profile:f.profile,summary:{id:f.profile.id}} as ApprovedRepository;
  const destination=join(f.root,'reviews','manifest.json');return {...f,project,destination};
}

test('registered business and project checks become an external versioned manifest without target changes',async t=>{
  const f=await fixture(t),before=(await command('git',['-C',f.repo,'status','--porcelain'])).stdout;
  await createPrReviewManifest([f.project],f.destination);
  assert.equal((await stat(f.destination)).mode&0o777,0o600);
  const document=JSON.parse(await readFile(f.destination,'utf8'));
  assert.equal(document.version,1);assert.equal(document.profiles.length,1);
  const profile=document.profiles[0];
  assert.equal(profile.profileId,'synthetic-pricing');assert.equal(profile.seed,42);assert.equal(profile.maxDurationMs,30000);
  assert.equal(profile.checksDirectory,f.suite);assert.equal(profile.datasetDirectory,undefined);
  assert.deepEqual(profile.checks[0],{id:'frozen-business',category:'business',argv:['node','/checks/accept.mjs','/tmp/work'],format:'assertions',timeoutMs:3000,repeats:2});
  assert.deepEqual(profile.checks.slice(1).map((check:{category:string;format:string;repeats:number;argv:string[]})=>({category:check.category,format:check.format,repeats:check.repeats,argv:check.argv})),[
    {category:'regression',format:'exit',repeats:2,argv:['node','--check','src/receipt.mjs']},
    {category:'release',format:'exit',repeats:2,argv:['node','--check','src/price.mjs']},
    {category:'release',format:'exit',repeats:2,argv:['node','--input-type=module','-e',"import './src/price.mjs';import './src/receipt.mjs'"]},
  ]);
  process.env.PROOF_PR_REVIEW_MANIFEST=f.destination;
  const loaded=await loadPrManifest(f.project);assert.ok(loaded);assert.match(loaded.hash,/^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(loaded.datasetFiles),[]);
  assert.equal((await command('git',['-C',f.repo,'status','--porcelain'])).stdout,before);
});

test('Node and TypeScript tool paths translate to worker paths while relative working directories survive',async t=>{
  const f=await fixture(t);
  f.project.profile.checks[0]={name:'typecheck',argv:['/host/tools/node','/host/tools/node_modules/typescript/bin/tsc','--noEmit','--typeRoots','/host/tools/node_modules/@types'],cwd:'packages/convex'};
  f.project.profile.checks[1]={name:'unit',argv:['node','--test','tests/business.test.mjs']};
  f.project.profile.checks[2]={name:'build',argv:['/other/runtime/node','--check','src/build.mjs'],cwd:'.'};
  f.project.profile.budgets.wallTimeMs=900_000;
  await createPrReviewManifest([f.project],f.destination);
  const {profiles}=JSON.parse(await readFile(f.destination,'utf8'));
  assert.equal(profiles[0].maxDurationMs,900_000);
  assert.deepEqual(profiles[0].checks[2].argv,['node','/opt/fixduel/node_modules/typescript/bin/tsc','--noEmit','--typeRoots','/opt/fixduel/node_modules/@types']);
  assert.equal(profiles[0].checks[2].cwd,'packages/convex');
  assert.deepEqual(profiles[0].checks[3].argv,['node','--check','src/build.mjs']);
  assert.equal(profiles[0].checks[3].cwd,'.');
});

test('unportable host paths and credentials fail before a manifest is written',async t=>{
  const f=await fixture(t),unit=f.project.profile.checks[1];
  for(const argv of [['node','/host/private/custom-test.mjs'],['node','--config=/host/private/config.json'],['node','ghp_0123456789012345678901234567890123456789']]){
    unit.argv=argv;
    await assert.rejects(createPrReviewManifest([f.project],f.destination),/portable|host|credential/i);
    await assert.rejects(access(f.destination));
  }
});

test('an existing manifest is preserved unless overwrite is explicit and overwritten files stay private',async t=>{
  const f=await fixture(t);await createPrReviewManifest([f.project],f.destination);
  const original=await readFile(f.destination,'utf8');
  f.project.profile.checks[1].argv=['node','--test','tests/new-business.test.mjs'];
  await assert.rejects(createPrReviewManifest([f.project],f.destination),/already exists|EEXIST/i);
  assert.equal(await readFile(f.destination,'utf8'),original);
  await chmod(f.destination,0o644);
  await createPrReviewManifest([f.project],f.destination,{overwrite:true});
  assert.notEqual(await readFile(f.destination,'utf8'),original);
  assert.equal((await stat(f.destination)).mode&0o777,0o600);
});

test('destination paths stay outside every source repository even through symlinked parents',async t=>{
  const f=await fixture(t),another=await fixtureRepository();t.after(another.cleanup);
  const second={profile:{...another.profile,id:'second-profile'},summary:{id:'second-profile'}} as ApprovedRepository;
  const alias=join(f.root,'source-alias');await symlink(f.repo,alias,'dir');
  for(const destination of [join(f.repo,'new/review.json'),join(alias,'nested/review.json'),join(another.repo,'review.json')]){
    await assert.rejects(createPrReviewManifest([f.project,second],destination),/outside.*repositor/i);
    await assert.rejects(access(destination));
  }
  await assert.rejects(access(join(f.repo,'new')),'Rejected paths cannot create source directories.');
  await assert.rejects(access(join(f.repo,'nested')));
});

test('invalid profile sets, budgets and overwrite flags cannot create manifests',async t=>{
  const f=await fixture(t);
  await assert.rejects(createPrReviewManifest([],f.destination),/registered|profile|repositor/i);
  await assert.rejects(createPrReviewManifest([f.project,f.project],f.destination),/duplicate|distinct/i);
  await assert.rejects(createPrReviewManifest([f.project],f.destination,{overwrite:'yes' as unknown as boolean}),/overwrite/i);
  f.project.profile.budgets.commandTimeMs=0;
  await assert.rejects(createPrReviewManifest([f.project],f.destination),/budget/i);
  await assert.rejects(access(f.destination));
});

test('overwrite never follows a destination symlink into source code',async t=>{
  const f=await fixture(t),target=join(f.repo,'src/price.mjs'),before=await readFile(target,'utf8');
  await mkdir(join(f.root,'reviews'));await symlink(target,f.destination);
  await assert.rejects(createPrReviewManifest([f.project],f.destination,{overwrite:true}),/symlink|regular|outside/i);
  assert.equal(await readFile(target,'utf8'),before);
});

test('the setup command loads approved profiles and requires an explicit overwrite flag',async t=>{
  const f=await fixture(t),catalog=join(f.root,'catalog.json'),data=join(f.root,'proof');
  await writeFile(catalog,JSON.stringify([{name:'Pricing',profile:f.file,criteria:['Correct amount']} ]));
  const script=fileURLToPath(new URL('../scripts/register-pr-reviews.ts',import.meta.url));
  const env={...process.env,PROOF_REPOSITORY_PROFILES:catalog,PROOF_DATA_DIR:data};
  const invoke=(...args:string[])=>spawnSync(process.execPath,['--import','tsx',script,...args],{encoding:'utf8',env,timeout:10000});
  const first=invoke();assert.equal(first.status,0,first.stderr);assert.match(first.stdout,/1 registered repositor/i);
  assert.equal(JSON.parse(await readFile(join(data,'pr-reviews/manifest.json'),'utf8')).profiles[0].profileId,'synthetic-pricing');
  const repeat=invoke();assert.equal(repeat.status,1);assert.match(repeat.stderr,/already exists/);
  const overwrite=invoke('--overwrite');assert.equal(overwrite.status,0,overwrite.stderr);
});
