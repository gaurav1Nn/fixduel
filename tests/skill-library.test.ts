import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Store} from '../src/core/store';
import type {ApprovedRepository} from '../src/repository/catalog';
import {approveSkill,approvedSkills,discoverSkills,importSkill,listSkills} from '../src/repository/skill-library';

const prompt='---\nname: edge-cases\ndescription: Find missed business scenarios.\n---\n\nCheck retries and concurrent bookings.\n';

async function fixture(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'fixduel-skills-'));
  const store=new Store(join(root,'state.sqlite'));
  const project={profile:{id:'test',repository:{path:join(root,'source'),revision:'a'.repeat(40)}},summary:{id:'test',configurationHash:'config'}} as ApprovedRepository;
  const previous=process.env.PROOF_REVIEW_SKILL_ROOTS;
  delete process.env.PROOF_REVIEW_SKILL_ROOTS;
  t.after(async()=>{store.close();if(previous===undefined)delete process.env.PROOF_REVIEW_SKILL_ROOTS;else process.env.PROOF_REVIEW_SKILL_ROOTS=previous;await rm(root,{recursive:true,force:true});});
  const add=async(base:string,name:string,content=prompt)=>{
    const dir=join(base,name);await mkdir(dir,{recursive:true});await writeFile(join(dir,'SKILL.md'),content);return dir;
  };
  return {root,store,project,add};
}

test('identical Codex and Claude prompts are discovered once with both origins',async t=>{
  const f=await fixture(t),codex=join(f.project.profile.repository.path,'.agents/skills'),claude=join(f.project.profile.repository.path,'.claude/skills');
  await f.add(codex,'edge-cases');await f.add(claude,'edge-cases');
  const found=await discoverSkills(f.project);
  assert.equal(found.length,1);
  assert.equal(found[0].id,createHash('sha256').update(prompt).digest('hex'));
  assert.equal(found[0].content,prompt);
  assert.equal(found[0].name,'edge-cases');
  assert.equal(found[0].description,'Find missed business scenarios.');
  assert.deepEqual(found[0].origins,[join(codex,'edge-cases/SKILL.md'),join(claude,'edge-cases/SKILL.md')].sort());
});

test('discovery uses only configured roots, tolerates missing defaults and parses folded descriptions',async t=>{
  const f=await fixture(t);
  assert.deepEqual(await discoverSkills(f.project),[]);
  const parent=join(f.root,'.agents/skills');await f.add(parent,'parent-only');
  assert.deepEqual(await discoverSkills(f.project),[],'Parent skills are never read implicitly.');
  const configured=join(f.root,'approved-skills');
  await f.add(configured,'security','---\nname: "security-audit"\ndescription: >\n  Check permissions\n  with fixture users.\nmetadata:\n  version: 1\n---\nOnly approved controls.\n');
  process.env.PROOF_REVIEW_SKILL_ROOTS=JSON.stringify([configured]);
  const found=await discoverSkills(f.project);
  assert.equal(found.length,1);assert.equal(found[0].name,'security-audit');
  assert.equal(found[0].description,'Check permissions with fixture users.');
});

test('imports require approval, remain immutable across source edits and retain project scope',async t=>{
  const f=await fixture(t),root=join(f.root,'skills');
  const dir=await f.add(root,'edge-cases');
  const [first]=await discoverSkills(f.project,[root]);
  const imported=importSkill(f.store,f.project,first);
  assert.equal(imported.approved,false);assert.deepEqual(approvedSkills(f.store,f.project),[]);
  approveSkill(f.store,f.project,first.id,true);
  assert.equal(approvedSkills(f.store,f.project)[0].content,prompt);
  assert.equal(importSkill(f.store,f.project,first).importedAt,imported.importedAt);
  assert.equal(listSkills(f.store,f.project).length,1);
  await writeFile(join(dir,'SKILL.md'),prompt+'Check cancellation too.\n');
  const [second]=await discoverSkills(f.project,[root]);
  importSkill(f.store,f.project,second);
  const saved=listSkills(f.store,f.project);
  assert.equal(saved.length,2);
  assert.equal(saved.find(s=>s.id===first.id)?.content,prompt);
  assert.equal(saved.find(s=>s.id===second.id)?.approved,false,'Approval does not transfer to a new prompt.');
  const newRevision={...f.project,profile:{...f.project.profile,repository:{...f.project.profile.repository,revision:'b'.repeat(40)}},summary:{...f.project.summary,configurationHash:'changed'}};
  assert.equal(approvedSkills(f.store,newRevision).length,1,'Rules remain available on later repository revisions.');
  const other={...f.project,profile:{...f.project.profile,repository:{...f.project.profile.repository,path:join(f.root,'other')}}};
  assert.deepEqual(listSkills(f.store,other),[]);
  assert.throws(()=>approveSkill(f.store,other,first.id,true),/not found/i);
  approveSkill(f.store,f.project,first.id,false);
  assert.deepEqual(approvedSkills(f.store,f.project),[]);
});

test('malformed imports cannot forge approval, hashes, metadata or credential-bearing prompts',async t=>{
  const f=await fixture(t),root=join(f.root,'skills');await f.add(root,'edge-cases');
  const [found]=await discoverSkills(f.project,[root]);
  const invalids=[
    {...found,id:'f'.repeat(64)}, {...found,name:'renamed'}, {...found,description:'false description'},
    {...found,approved:true}, {...found,origins:[]}, {...found,origins:['../../secret/SKILL.md']},
    {...found,origins:['/safe/\0SKILL.md']}, {...found,content:prompt+'x'.repeat(65_536)},
    {...found,content:'---\nname: key\ndescription: test\n---\nghp_0123456789012345678901234567890123456789'},
  ];
  for(const invalid of invalids)assert.throws(()=>importSkill(f.store,f.project,invalid),{name:'Error'});
  assert.deepEqual(listSkills(f.store,f.project),[]);
  const imported=importSkill(f.store,f.project,found);
  assert.equal(imported.approved,false);
  assert.throws(()=>approveSkill(f.store,f.project,found.id,'yes' as unknown as boolean));
  assert.equal(listSkills(f.store,f.project)[0].approved,false);
});

test('discovery refuses paths outside its approved roots and accepts shared skills within them',async t=>{
  const f=await fixture(t),root=join(f.root,'skills'),outside=join(f.root,'outside');
  const hidden=await f.add(outside,'private');await mkdir(root);
  await symlink(hidden,join(root,'escape'),'dir');
  await assert.rejects(discoverSkills(f.project,[root]),/outside.*approved|approved.*director/i);
  await rm(join(root,'escape'));
  const original=await f.add(root,'original');
  await symlink(original,join(root,'shared'),'dir');
  const result=await discoverSkills(f.project,[root]);
  assert.equal(result.length,1);assert.equal(result[0].origins.length,2);
});

test('discovery rejects excessive roots, files, malformed prompts and credential-bearing text',async t=>{
  const f=await fixture(t),root=join(f.root,'skills');
  await f.add(root,'empty','---\nname: incomplete\n---\nNo description.');
  await assert.rejects(discoverSkills(f.project,[root]),/skill|metadata|description/i);
  await f.add(root,'empty',prompt+'x'.repeat(65_536));
  await assert.rejects(discoverSkills(f.project,[root]),/size|bounded|large/i);
  await f.add(root,'empty',prompt+'\nghp_0123456789012345678901234567890123456789');
  await assert.rejects(discoverSkills(f.project,[root]),/credential/i);
  await f.add(root,'empty',prompt);
  await assert.rejects(discoverSkills(f.project,Array(9).fill(root)),/roots|directories/i);
  await assert.rejects(discoverSkills(f.project,['../skills']),/absolute|directories/i);
  for(const value of ['{}','null','false','[42]','[]','not-json']){
    process.env.PROOF_REVIEW_SKILL_ROOTS=value;
    await assert.rejects(discoverSkills(f.project),/configur|roots|directories/i);
  }
  await assert.rejects(discoverSkills(f.project,[join(f.root,'absent')]),/unavailable|director/i);
  await Promise.all(Array.from({length:101},(_,i)=>mkdir(join(root,'extra-'+i))));
  await assert.rejects(discoverSkills(f.project,[root]),/100|limit/i);
});

test('every bounded duplicate discovered by the library can be imported',async t=>{
  const f=await fixture(t),root=join(f.root,'skills');
  await Promise.all(Array.from({length:17},(_,i)=>f.add(root,'copy-'+i)));
  const [found]=await discoverSkills(f.project,[root]);
  assert.equal(found.origins.length,17);
  assert.equal(importSkill(f.store,f.project,found).origins.length,17);
});

test('a configured file cannot masquerade as a skill directory',async t=>{
  const f=await fixture(t),file=join(f.root,'not-a-directory');await writeFile(file,prompt);
  await assert.rejects(discoverSkills(f.project,[file]),error=>{
    assert.equal((error as {status:number}).status,400);
    assert.match((error as Error).message,/director/);
    return true;
  });
});

test('a FIFO named SKILL.md is rejected without waiting for a writer',async t=>{
  const f=await fixture(t),root=join(f.root,'skills'),directory=join(root,'fifo');
  await mkdir(directory,{recursive:true});
  const created=spawnSync('mkfifo',[join(directory,'SKILL.md')],{encoding:'utf8'});
  assert.equal(created.status,0,created.stderr);
  // A separate process bounds a regression that would otherwise hang this test worker.
  const modulePath=fileURLToPath(new URL('../src/repository/skill-library.ts',import.meta.url));
  const script=`const {discoverSkills}=require(${JSON.stringify(modulePath)}); discoverSkills(${JSON.stringify(f.project)},${JSON.stringify([root])}).then(()=>process.exitCode=1).catch(error=>{console.error(error.message);process.exitCode=2});`;
  const result=spawnSync(process.execPath,['--import','tsx','--eval',script],{encoding:'utf8',timeout:1500});
  assert.equal(result.error,undefined,'Discovery must reject the FIFO before the child-process timeout.');
  assert.equal(result.status,2,result.stderr);
  assert.match(result.stderr,/not a regular file/);
});
