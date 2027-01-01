import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {command} from '../src/core/process';
import {loadProfile,canChange,safeCommandEnv} from '../src/repository/profile';
import {snapshotRepository,applyDiff} from '../src/repository/workspace';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
test('profiles reject unsafe budgets and give protected globs precedence',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file);assert.equal(canChange(p,'src/price.mjs'),true);assert.equal(canChange(p,'src/price.test.mjs'),false);assert.equal(canChange(p,'../price.mjs'),false);
  p.protectedPaths.push('src/price.mjs');assert.equal(canChange(p,'src/price.mjs'),false);
  for(const bad of [{...f.profile,budgets:{...f.profile.budgets,attempts:4}},{...f.profile,extra:'ignored'},{...f.profile,repository:{...f.profile.repository,revision:'main'}}]){
   await writeFile(f.file,JSON.stringify(bad));await assert.rejects(loadProfile(f.file));
  }
 }finally{await f.cleanup();}
});
test('snapshot pins committed bytes and excludes dirty files, untracked files and environment secrets',async()=>{
 const f=await fixtureRepository();try{
  await writeFile(join(f.repo,'src/price.mjs'),'dirty change');await writeFile(join(f.repo,'untracked.txt'),'untracked');
  const p=await loadProfile(f.file),s=await snapshotRepository(p,join(f.root,'snapshot'));
  assert.equal(await readFile(join(s.root,'src/price.mjs'),'utf8'),'export const total = (price, qty) => price * (qty + 1);\n');
  await assert.rejects(readFile(join(s.root,'.env.local')));await assert.rejects(readFile(join(s.root,'untracked.txt')));
  assert.equal(await readFile(join(f.repo,'src/price.mjs'),'utf8'),'dirty change');assert.equal(s.revision,f.profile.repository.revision);
  assert.equal(s.sourceHash.length,64);
 }finally{await f.cleanup();}
});
test('multi-file diffs apply only to allowed existing regular files',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file),s=await snapshotRepository(p,join(f.root,'snapshot'));
  const applied=await applyDiff(s,p,twoFileDiff);assert.deepEqual(applied.paths,['src/price.mjs','src/receipt.mjs']);assert.equal(applied.patchHash.length,64);
  assert.equal(await readFile(join(s.root,'src/price.mjs'),'utf8'),'export const total = (price, qty) => price * qty;\n');
  assert.equal(await readFile(join(f.repo,'src/price.mjs'),'utf8'),'export const total = (price, qty) => price * (qty + 1);\n');
 }finally{await f.cleanup();}
});
test('protected, traversal, mode-change and oversized diffs are rejected before changing files',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file),s=await snapshotRepository(p,join(f.root,'snapshot'));
  for(const patch of [twoFileDiff.replaceAll('src/price.mjs','tests/contract.mjs'),twoFileDiff.replaceAll('src/price.mjs','../escape'),twoFileDiff.replace('--- a/src/price.mjs','old mode 100644\nnew mode 120000\n--- a/src/price.mjs'),'x'.repeat(20001)])await assert.rejects(applyDiff(s,p,patch));
  assert.equal(await readFile(join(s.root,'src/price.mjs'),'utf8'),'export const total = (price, qty) => price * (qty + 1);\n');
 }finally{await f.cleanup();}
});
test('tracked symlinks cannot escape repository snapshots',async()=>{
 const f=await fixtureRepository();try{
  await symlink('/etc/passwd',join(f.repo,'src/link'));await command('git',['-C',f.repo,'add','src/link']);await command('git',['-C',f.repo,'-c','user.name=Proof','-c','user.email=proof@example.invalid','commit','-qm','Link']);
  f.profile.repository.revision=(await command('git',['-C',f.repo,'rev-parse','HEAD'])).stdout.trim();await writeFile(f.file,JSON.stringify(f.profile));
  await assert.rejects(snapshotRepository(await loadProfile(f.file),join(f.root,'snapshot')),/regular|symlink/);
 }finally{await f.cleanup();}
});
test('candidate commands do not inherit provider, GitHub or owner credentials',()=>{
 const env=safeCommandEnv('/tmp/proof-empty-home');assert.equal(env.HOME,'/tmp/proof-empty-home');
 for(const name of ['OPENAI_API_KEY','GITHUB_TOKEN','PROOF_OWNER_TOKEN','NODE_OPTIONS','CODEX_HOME'])assert.equal(env[name],undefined);
});
test('snapshots cannot overwrite an existing directory',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file);await assert.rejects(snapshotRepository(p,f.suite),/exist/);
  assert.ok((await readFile(join(f.suite,'accept.mjs'),'utf8')).includes('checks'));
 }finally{await f.cleanup();}
});
test('a quoted Git path cannot hide a protected file from patch checks',async()=>{
 const f=await fixtureRepository();try{
  await writeFile(join(f.repo,'src/price table.mjs'),'export const price = 1;\n');await command('git',['-C',f.repo,'add','.']);await command('git',['-C',f.repo,'-c','user.name=Proof','-c','user.email=proof@example.invalid','commit','-qm','Spaced filename']);
  f.profile.repository.revision=(await command('git',['-C',f.repo,'rev-parse','HEAD'])).stdout.trim();f.profile.protectedPaths.push('src/price table.mjs');await writeFile(f.file,JSON.stringify(f.profile));
  const p=await loadProfile(f.file),s=await snapshotRepository(p,join(f.root,'snapshot'));
  const diff='diff --git "a/src/price table.mjs" "b/src/price table.mjs"\n--- "a/src/price table.mjs"\n+++ "b/src/price table.mjs"\n@@ -1 +1 @@\n-export const price = 1;\n+export const price = 2;\n';
  await assert.rejects(applyDiff(s,p,diff),/protected/);
 }finally{await f.cleanup();}
});
test('a symlinked output parent cannot create a snapshot inside the original repository',async()=>{
 const f=await fixtureRepository();try{
  await symlink(f.repo,join(f.root,'alias'));
  await assert.rejects(snapshotRepository(await loadProfile(f.file),join(f.root,'alias','snapshot')),/outside/);
  await assert.rejects(readFile(join(f.repo,'snapshot/src/price.mjs')));
 }finally{await f.cleanup();}
});
test('acceptance directory aliases cannot resolve into the source repository',async()=>{
 const f=await fixtureRepository();try{
  await symlink(f.repo,join(f.root,'suite-alias'));f.profile.acceptance.directory=join(f.root,'suite-alias');await writeFile(f.file,JSON.stringify(f.profile));
  await assert.rejects(loadProfile(f.file),/outside/);
 }finally{await f.cleanup();}
});

test('common test and configuration names are protected regardless of case or separator',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file);p.protectedPaths.push('src/Billing/**');
  for(const path of ['src/cart_test.js','src/cart-test.ts','src/cart_spec.rb','src/test_cart.py','src/e2e/checkout.ts','src/Tests/cart.ts','src/spec/cart.ts','src/__mocks__/api.ts','src/config/db.ts','src/Configs/db.ts','src/Cart.Test.ts','src/billing/total.ts'])assert.equal(canChange(p,path),false,path);
  for(const path of ['src/latest.js','src/contest/entry.ts','src/inspect.ts','src/attestation.ts','src/specials.ts'])assert.equal(canChange(p,path),true,path);
 }finally{await f.cleanup();}
});
test('a correct diff without a final newline still applies',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file),s=await snapshotRepository(p,join(f.root,'snapshot')),t=await snapshotRepository(p,join(f.root,'other'));
  const expected=await applyDiff(s,p,twoFileDiff),applied=await applyDiff(t,p,twoFileDiff.trimEnd());
  assert.equal(applied.patchHash,expected.patchHash);
 }finally{await f.cleanup();}
});
test('miscounted patches still require matching source context and permitted paths',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file),s=await snapshotRepository(p,join(f.root,'snapshot'));
  const miscounted=twoFileDiff.replaceAll('@@ -1 +1 @@','@@ -1,99 +1,99 @@');
  await assert.rejects(applyDiff(s,p,miscounted.replace('price * (qty + 1)','price * (qty + 3)')),/patch|apply/i);
  p.protectedPaths.push('src/receipt.mjs');
  await assert.rejects(applyDiff(s,p,miscounted),/protected/);
  assert.equal(await readFile(join(s.root,'src/price.mjs'),'utf8'),'export const total = (price, qty) => price * (qty + 1);\n');
 }finally{await f.cleanup();}
});
test('blank separators between file diffs do not become source context',async()=>{
 const f=await fixtureRepository();try{
  const p=await loadProfile(f.file),s=await snapshotRepository(p,join(f.root,'snapshot'));
  const diff=twoFileDiff.replace('\ndiff --git a/src/receipt','\n\ndiff --git a/src/receipt')+'\n';
  await applyDiff(s,p,diff);
  assert.equal(await readFile(join(s.root,'src/price.mjs'),'utf8'),'export const total = (price, qty) => price * qty;\n');
  assert.equal(await readFile(join(s.root,'src/receipt.mjs'),'utf8'),'export const label = amount => `USD ${amount}`;\n');
 }finally{await f.cleanup();}
});
async function commitSource(f:Awaited<ReturnType<typeof fixtureRepository>>,path:string,content:string){
 await writeFile(join(f.repo,path),content);await command('git',['-C',f.repo,'-c','core.autocrlf=false','add','.']);
 await command('git',['-C',f.repo,'-c','user.name=Proof','-c','user.email=proof@example.invalid','commit','-qm','Source']);
 f.profile.repository.revision=(await command('git',['-C',f.repo,'rev-parse','HEAD'])).stdout.trim();await writeFile(f.file,JSON.stringify(f.profile));
 return loadProfile(f.file);
}
test('an LF diff repairs a CRLF file and preserves its line endings',async()=>{
 const f=await fixtureRepository();try{
  const p=await commitSource(f,'src/windows.mjs','// one\r\n\r\nexport const a = 1;\r\nexport const z = 1;');
  const s=await snapshotRepository(p,join(f.root,'snapshot'));
  const diff=twoFileDiff+'diff --git a/src/windows.mjs b/src/windows.mjs\n--- a/src/windows.mjs\n+++ b/src/windows.mjs\n@@ -1,4 +1,5 @@\n // one\n \n-export const a = 1;\n+export const a = 2;\n+export const b = 3;\n export const z = 1;\n\\ No newline at end of file\n';
  await applyDiff(s,p,diff);
  assert.equal(await readFile(join(s.root,'src/windows.mjs'),'utf8'),'// one\r\n\r\nexport const a = 2;\r\nexport const b = 3;\r\nexport const z = 1;');
  assert.equal(await readFile(join(s.root,'src/price.mjs'),'utf8'),'export const total = (price, qty) => price * qty;\n');
 }finally{await f.cleanup();}
});
test('a large UTF-8 source file is not mistaken for a binary file',async()=>{
 const f=await fixtureRepository();try{
  const content='// '+'€'.repeat(100000)+'\n',p=await commitSource(f,'src/text.mjs',content);
  assert.equal((await snapshotRepository(p,join(f.root,'snapshot'))).files['src/text.mjs'].content,content);
 }finally{await f.cleanup();}
});
