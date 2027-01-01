import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,symlink,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {preparePrWorkerBuildContext} from '../src/repository/pr-worker-image';

const base='node@sha256:'+'a'.repeat(64);
async function fixture(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'fixduel-worker-image-test-')),modules=join(root,'node_modules'),context=join(root,'context');
  for(const [name,version] of [['typescript','5.9.3'],['@types/node','24.10.0'],['undici-types','7.16.0']]){
    await mkdir(join(modules,name),{recursive:true});
    await writeFile(join(modules,name,'package.json'),JSON.stringify({name,version}));
  }
  await mkdir(join(modules,'typescript','bin'));await writeFile(join(modules,'typescript','bin','tsc'),'#!/usr/bin/env node\nconsole.log("tsc");');
  await writeFile(join(root,'.env.local'),'PRIVATE=must-not-copy');
  await mkdir(join(modules,'unrelated'));await writeFile(join(modules,'unrelated','private.txt'),'must-not-copy');
  t.after(()=>rm(root,{recursive:true,force:true}));
  return {root,modules,context};
}

test('the build context contains only approved installed public dependencies and a fixed Dockerfile',async t=>{
  const f=await fixture(t),built=await preparePrWorkerBuildContext(f.context,f.modules,base);
  assert.deepEqual(built.versions,{typescript:'5.9.3',nodeTypes:'24.10.0',undiciTypes:'7.16.0'});
  assert.deepEqual((await readdir(f.context)).sort(),['Dockerfile','node_modules']);
  assert.deepEqual((await readdir(join(f.context,'node_modules'))).sort(),['@types','typescript','undici-types']);
  assert.deepEqual(await readdir(join(f.context,'node_modules','@types')),['node']);
  assert.equal(await readFile(join(f.context,'Dockerfile'),'utf8'),'FROM '+base+'\nCOPY node_modules/ /opt/fixduel/node_modules/\nRUN ln -s /opt/fixduel/node_modules/typescript/bin/tsc /usr/local/bin/tsc\n');
  assert.match(await readFile(join(f.context,'node_modules','typescript','bin','tsc'),'utf8'),/tsc/);
  await assert.rejects(stat(join(f.context,'.env.local')),{code:'ENOENT'});
});

test('mutable base images and mismatched package identities are rejected',async t=>{
  const f=await fixture(t);
  await assert.rejects(preparePrWorkerBuildContext(f.context,f.modules,'node:latest'),/immutable|digest/i);
  await writeFile(join(f.modules,'typescript','package.json'),JSON.stringify({name:'private-project',version:'1.0.0'}));
  await assert.rejects(preparePrWorkerBuildContext(f.context,f.modules,base),/identity|package/i);
});

test('dependency symlinks, credential files and oversized files cannot enter a build context',async t=>{
  const f=await fixture(t),pkg=join(f.modules,'typescript');
  await symlink(join(f.root,'.env.local'),join(pkg,'escape'));
  await assert.rejects(preparePrWorkerBuildContext(f.context,f.modules,base),/symlink|regular/i);
  await rm(join(pkg,'escape'));await writeFile(join(pkg,'.env'),'private');
  await assert.rejects(preparePrWorkerBuildContext(f.context,f.modules,base),/credential|environment|private/i);
  await rm(join(pkg,'.env'));await writeFile(join(pkg,'oversized'),Buffer.alloc(16*1024*1024+1));
  await assert.rejects(preparePrWorkerBuildContext(f.context,f.modules,base),/size|budget/i);
});
