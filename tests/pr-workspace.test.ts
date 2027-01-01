import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,access,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {command} from '../src/core/process';
import {safeCommandEnv} from '../src/repository/profile';
import type {ApprovedRepository} from '../src/repository/catalog';
import {preparePrWorkspace} from '../src/repository/pr-workspace';

async function fixture(t:TestContext,format:'sha1'|'sha256'='sha1'){
  const root=await mkdtemp(join(tmpdir(),'fixduel-pr-workspace-test-')),source=join(root,'source');
  await mkdir(source);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const git=async(...args:string[])=>{
    const result=await command('git',['--no-pager','-c','core.hooksPath=/dev/null','-c','user.name=Test','-c','user.email=test@example.invalid','-C',source,...args],{env:safeCommandEnv(root)});
    assert.equal(result.code,0,result.stderr);return result.stdout.trim();
  };
  await git('init','-q','-b','main','--object-format='+format);
  await mkdir(join(source,'src'));
  await writeFile(join(source,'src','schedule.txt'),'Initial schedule\n');
  await writeFile(join(source,'src','price.txt'),'Initial price\n');
  await git('add','.');await git('commit','-qm','Initial business behavior');
  const initial=await git('rev-parse','HEAD');
  await git('checkout','-qb','change');
  await writeFile(join(source,'src','schedule.txt'),'Proposed schedule\n');
  await git('commit','-qam','Change scheduling');
  const head=await git('rev-parse','HEAD');
  await git('checkout','-q','main');
  await writeFile(join(source,'src','price.txt'),'Updated price on target branch\n');
  await git('commit','-qam','Independent target change');
  const base=await git('rev-parse','HEAD');
  const project={profile:{id:'test',repository:{path:source,revision:base},budgets:{maxSnapshotBytes:100_000,maxFiles:1}},summary:{id:'test'}} as ApprovedRepository;
  return {root,source,git,initial,base,head,project};
}

test('proposed merge includes target and pull request changes without dirty source edits',async t=>{
  const f=await fixture(t);
  await writeFile(join(f.source,'src','schedule.txt'),'Uncommitted local work\n');
  await writeFile(join(f.source,'untracked.txt'),'Private local scratch\n');
  const before=await f.git('status','--porcelain');
  const work=await preparePrWorkspace(f.project,f.base,f.head,new AbortController().signal);
  t.after(work.cleanup);
  assert.equal(await readFile(join(work.base.root,'src','schedule.txt'),'utf8'),'Initial schedule\n');
  assert.equal(await readFile(join(work.base.root,'src','price.txt'),'utf8'),'Updated price on target branch\n');
  assert.equal(await readFile(join(work.merged.root,'src','schedule.txt'),'utf8'),'Proposed schedule\n');
  assert.equal(await readFile(join(work.merged.root,'src','price.txt'),'utf8'),'Updated price on target branch\n');
  assert.deepEqual(work.changedFiles,['src/schedule.txt']);
  assert.equal(work.base.revision,f.base);assert.match(work.merged.revision,/^[a-f0-9]{40}$/);
  assert.equal(await f.git('status','--porcelain'),before);
  await assert.rejects(access(join(work.merged.root,'untracked.txt')));
  await work.cleanup();await work.cleanup();await assert.rejects(access(work.root));
});

test('only existing full immutable commits can select the simulation source',async t=>{
  const f=await fixture(t),signal=new AbortController().signal;
  for(const [base,head] of [['main',f.head],[f.base,'change'],[f.base.slice(0,10),f.head],['f'.repeat(40),f.head],[f.base,'HEAD']]){
    await assert.rejects(preparePrWorkspace(f.project,base,head,signal),/immutable|commit/i);
  }
});

test('binary assets are preserved byte for byte and credential files are excluded',async t=>{
  const f=await fixture(t),bytes=Buffer.from([0,255,128,13,10,254,42]);
  await writeFile(join(f.source,'src','asset.bin'),bytes);
  await writeFile(join(f.source,'.env.local'),'API_SECRET=never-export-this\n');
  await writeFile(join(f.source,'credentials.json'),'never-export-this');
  await mkdir(join(f.source,'node_modules'));await writeFile(join(f.source,'node_modules','dependency.txt'),'do not export dependencies');
  await f.git('add','-f','.');await f.git('commit','-qm','Add source assets and excluded files');
  const base=await f.git('rev-parse','HEAD');
  const work=await preparePrWorkspace(f.project,base,f.head,new AbortController().signal);t.after(work.cleanup);
  assert.deepEqual(await readFile(join(work.base.root,'src','asset.bin')),bytes);
  assert.deepEqual(await readFile(join(work.merged.root,'src','asset.bin')),bytes);
  for(const directory of [work.base.root,work.merged.root])for(const path of ['.env.local','credentials.json','node_modules','.git'])await assert.rejects(access(join(directory,path)));
  await assert.rejects(access(join(work.root,'objects.git')),'Preparation objects, including excluded tracked data, are removed before execution.');
});

test('snapshot byte budgets reject oversized source instead of returning a partial tree',async t=>{
  const f=await fixture(t);
  f.project.profile.budgets.maxSnapshotBytes=4;
  await assert.rejects(preparePrWorkspace(f.project,f.base,f.head,new AbortController().signal),/budget|size/i);
});

test('conflicting changes with malicious source hooks and merge drivers never execute them',async t=>{
  const f=await fixture(t),marker=join(f.root,'unexpected-hook');
  await writeFile(join(f.source,'.git','hooks','post-checkout'),`#!/bin/sh\ntouch '${marker}'\n`,{mode:0o700});
  await f.git('config','merge.evil.driver',`touch '${marker}'; true`);
  await writeFile(join(f.source,'.gitattributes'),'src/schedule.txt merge=evil\n');
  await writeFile(join(f.source,'src','schedule.txt'),'Conflicting change on target\n');
  await f.git('add','.');await f.git('commit','-qm','Conflicting target with merge attributes');
  const base=await f.git('rev-parse','HEAD');
  const before=await f.git('status','--porcelain');
  await assert.rejects(preparePrWorkspace(f.project,base,f.head,new AbortController().signal),/merge/i);
  assert.equal(await f.git('status','--porcelain'),before);
  await assert.rejects(access(marker));
});

test('tracked symbolic links and submodules cannot enter execution snapshots',async t=>{
  for(const mode of ['120000','160000']){
    const f=await fixture(t);
    const sha=mode==='120000'?await f.git('hash-object','-w','--stdin'):f.base;
    await f.git('update-index','--add','--cacheinfo',mode,sha,'unsafe-entry');
    await f.git('commit','-qm','Unsupported tracked entry');
    const base=await f.git('rev-parse','HEAD');
    await assert.rejects(preparePrWorkspace(f.project,base,f.head,new AbortController().signal),/regular files/i);
  }
});

test('the source file limit is enforced independently from the patch file limit',async t=>{
  const f=await fixture(t);
  await Promise.all(Array.from({length:2001},(_,i)=>writeFile(join(f.source,`file-${i}.txt`),'x')));
  await f.git('add','.');await f.git('commit','-qm','Too many source files');
  const base=await f.git('rev-parse','HEAD');
  await assert.rejects(preparePrWorkspace(f.project,base,f.head,new AbortController().signal),/2,000-file budget/i);
});

test('cancelled workspace preparation stops before creating a simulation',async t=>{
  const f=await fixture(t),controller=new AbortController();controller.abort();
  await assert.rejects(preparePrWorkspace(f.project,f.base,f.head,controller.signal),/abort/i);
});

test('failed preparation removes its entire temporary object database and snapshots',async t=>{
  const f=await fixture(t),previous=process.env.TMPDIR;
  process.env.TMPDIR=f.root;
  t.after(()=>{if(previous===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previous;});
  f.project.profile.budgets.maxSnapshotBytes=4;
  await assert.rejects(preparePrWorkspace(f.project,f.base,f.head,new AbortController().signal),/budget/i);
  assert.deepEqual((await readdir(f.root)).filter(name=>name.startsWith('fixduel-pr-workspace-')),[]);
});

test('the same immutable inputs produce the same proposed merge commit',async t=>{
  const f=await fixture(t),signal=new AbortController().signal;
  const first=await preparePrWorkspace(f.project,f.base,f.head,signal);t.after(first.cleanup);
  const second=await preparePrWorkspace(f.project,f.base,f.head,signal);t.after(second.cleanup);
  assert.equal(first.merged.revision,second.merged.revision);
  assert.notEqual(first.root,second.root);
});

test('repositories with full 64-character commit IDs retain their object format',async t=>{
  const f=await fixture(t,'sha256');
  assert.equal(f.base.length,64);
  const work=await preparePrWorkspace(f.project,f.base,f.head,new AbortController().signal);t.after(work.cleanup);
  assert.match(work.merged.revision,/^[a-f0-9]{64}$/);
  assert.equal(await readFile(join(work.merged.root,'src','schedule.txt'),'utf8'),'Proposed schedule\n');
});

test('preparation does not copy unrelated historical blobs into its temporary Git database',async t=>{
  const f=await fixture(t),previous=process.env.TMPDIR;
  process.env.TMPDIR=f.root;
  t.after(()=>{if(previous===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previous;});
  const unused=join(f.root,'unrelated-history.bin');await writeFile(unused,randomBytes(512_000));
  const blob=await f.git('hash-object','-w',unused);
  // Several regular files keep the exported tree observable while the object database exists.
  await Promise.all(Array.from({length:40},(_,i)=>writeFile(join(f.source,`source-${i}.txt`),'regular source\n')));
  await f.git('add','.');await f.git('commit','-qm','Source tree for storage observation');
  const base=await f.git('rev-parse','HEAD');
  let finished=false,observed=false,copied=false;
  const monitor=(async()=>{
    while(!finished){
      for(const child of await readdir(f.root)){
        if(!child.startsWith('fixduel-pr-workspace-'))continue;
        const database=join(f.root,child,'objects.git');
        if(await access(join(database,'HEAD')).then(()=>true,()=>false))observed=true;
        if(await access(join(database,'objects',blob.slice(0,2),blob.slice(2))).then(()=>true,()=>false))copied=true;
      }
      await new Promise(resolve=>setTimeout(resolve,5));
    }
  })();
  try{
    const work=await preparePrWorkspace(f.project,base,f.head,new AbortController().signal);t.after(work.cleanup);
    assert.equal(await readFile(join(work.merged.root,'source-0.txt'),'utf8'),'regular source\n');
  }finally{finished=true;await monitor;}
  assert.equal(observed,true,'The temporary object database was observed during preparation.');
  assert.equal(copied,false,'Unrelated history must remain in the source object store.');
});
