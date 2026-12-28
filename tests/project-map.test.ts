import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {access, mkdir, readFile, symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureRepository} from './helpers/repository';
import {git} from '../src/repository/workspace';
import {GET} from '../src/app/api/repositories/map/route';

async function registration(t:TestContext) {
  const f = await fixtureRepository();
  const catalog = join(f.root,'catalog.json');
  const names = ['PROOF_OWNER_TOKEN','PROOF_REPOSITORY_PROFILES'] as const;
  const previous = names.map(name => process.env[name]);
  process.env.PROOF_OWNER_TOKEN = 'project-map-owner';
  process.env.PROOF_REPOSITORY_PROFILES = catalog;
  t.after(async () => {
    names.forEach((name,i) => {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    });
    await f.cleanup();
  });
  await writeFile(catalog,JSON.stringify([{name:'Approved',profile:f.file,criteria:['Charge the exact order total.',`Receipt at ${f.root}/private. Bearer hidden-token`]}]));
  const commit = async () => {
    await git(f.repo,['add','-f','.']);
    await git(f.repo,['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','Test revision']);
    f.profile.repository.revision = (await git(f.repo,['rev-parse','HEAD'])).trim();
    await writeFile(f.file,JSON.stringify(f.profile));
  };
  const request = (extra:Record<string,string>={},owner=true) => {
    const query = new URLSearchParams({profileId:f.profile.id,revision:f.profile.repository.revision,...extra});
    return GET(new Request('https://example.org/api/repositories/map?'+query,{headers:owner?{authorization:'Bearer project-map-owner'}:{}}));
  };
  return {...f,catalog,commit,request};
}

test('only the owner can map an exact approved revision and supply no filesystem or command parameters',async t => {
  const f = await registration(t);
  assert.equal((await f.request({},false)).status,401);
  assert.equal((await f.request({profileId:'elsewhere'})).status,404);
  assert.equal((await f.request({revision:'HEAD'})).status,400);
  assert.equal((await f.request({revision:'a'.repeat(40)})).status,409);
  assert.equal((await f.request({path:'/tmp',command:'git checkout'})).status,400);
  process.env.PROOF_REPOSITORY_PROFILES = join(f.root,'unknown.json');
  const unavailable = await f.request();
  assert.ok(!unavailable.ok);
  assert.ok(!(await unavailable.text()).includes(f.root));
});

test('onboarding reads the pinned tree, maps imports and protections, and never runs repository code or exposes private text',async t => {
  const f = await registration(t);
  const marker = join(f.root,'should-never-exist');
  await mkdir(join(f.repo,'packages','util'),{recursive:true});
  await writeFile(join(f.repo,'package.json'),JSON.stringify({
    scripts:{install:'echo private-script'}, dependencies:{react:'https://user:pwd@private.invalid', 'sk-EXAMPLECANARY':'private-version'},
    devDependencies:{'@types/node':'private-version'},
  }));
  await writeFile(join(f.repo,'packages','util','package.json'),JSON.stringify({peerDependencies:{'@scope/helper':'workspace:*'}}));
  await writeFile(join(f.repo,'src','app.ts'),`
    import {total} from './price.mjs';
    import React from 'react';
    import {writeFileSync} from 'node:fs';
    import helper from '@scope/helper/tool';
    import '/Users/person/private.js';
    import 'https://user:pwd@example.org';
    // import {label} from './receipt.mjs';
    const fake = "import './receipt.mjs'";
    writeFileSync(${JSON.stringify(marker)},'DO NOT RUN');
  `);
  await writeFile(join(f.repo,'src','config.ts'),'export const privateKey = "hidden-token";');
  await writeFile(join(f.repo,'src','ghp_EXAMPLECANARY1234567890.js'),'// secret path');
  await symlink(join(f.repo,'src','app.ts'),join(f.repo,'src','sym.js'));
  f.profile.protectedPaths.push('src/receipt.mjs');
  await f.commit();
  await writeFile(join(f.repo,'src','app.ts'),"import './receipt.mjs';");
  await writeFile(join(f.repo,'src','untracked.ts'),'throw new Error("private")');
  await writeFile(join(f.repo,'package.json'),'{}');
  const response = await f.request();
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control') ?? '',/private, no-store/);
  const text = await response.text();
  for(const secret of ['EXAMPLECANARY','private-version','workspace:*','hidden-token','private-script','private.invalid','private.js',f.root,'node_modules','untracked.ts','sym.js','config.ts','DO NOT RUN','writeFileSync']) {
    assert.ok(!text.includes(secret),secret);
  }
  const data = JSON.parse(text);
  assert.equal(data.revision,f.profile.repository.revision);
  assert.deepEqual(data.dependencies,['@scope/helper','@types/node','react']);
  assert.equal(data.criteria[0],'Charge the exact order total.');
  assert.deepEqual(data.modules.find((m:{path:string}) => m.path==='src/app.ts'),
    {path:'src/app.ts',editable:true,imports:['@scope/helper','node:fs','react','src/price.mjs']});
  assert.ok(data.modules.some((m:{path:string;editable:boolean}) => m.path==='src/receipt.mjs' && !m.editable));
  assert.ok(data.modules.some((m:{path:string;editable:boolean}) => m.path==='tests/contract.mjs' && !m.editable));
  await assert.rejects(access(marker));
  assert.equal(await readFile(join(f.repo,'package.json'),'utf8'),'{}');
});

test('oversize sources and malformed manifests produce an explicitly partial map without leaking contents',async t => {
  const f = await registration(t);
  await writeFile(join(f.repo,'package.json'),'bad-content');
  await writeFile(join(f.repo,'src','oversized.ts'),'a'.repeat(110000));
  await f.commit();
  const response = await f.request();
  assert.equal(response.status,200);
  const data = await response.json();
  assert.equal(data.partial,true);
  assert.ok(!JSON.stringify(data).includes('bad-content'));
  assert.ok(!JSON.stringify(data).includes('oversized.ts'));
  assert.ok(data.modules.some((m:{path:string})=>m.path==='src/price.mjs'));
});
