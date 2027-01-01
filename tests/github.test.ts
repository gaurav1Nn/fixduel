import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getStore } from '../src/core/store';
import { publish,publicationManifest } from '../src/core/publish';
import { digest } from '../src/core/policy';
import { SUITE_HASH } from '../src/core/evaluator';
test('GitHub publication checks both baseline files at the immutable commit and reuses only the same approved release',async()=>{
 process.env.PROOF_DATA_DIR=mkdtempSync(join(tmpdir(),'proof-publish-'));process.env.PROOF_GITHUB_REPO='owner/fixture';process.env.PROOF_GITHUB_GATEWAY='https://gateway.example';
 const s=getStore(),r=s.create({title:'Booking race',report:'Do not oversell',fixture:'booking'});s.approve(r.id,r.criteria);
 const ready=s.mutate(r.id,run=>{run.status='ready';run.baseline={checks:[],passed:false,startedAt:'',durationMs:0,suiteHash:SUITE_HASH,trials:1};run.baselineFiles=[{path:'booking.mjs',hash:digest('original')},{path:'server.mjs',hash:digest('server')}];const c=run.candidates[0];c.status='passed';c.files=[{path:'booking.mjs',content:'fixed'}];c.patchHash=digest(JSON.stringify(c.files));c.evaluatedPatchHash=c.patchHash;c.evaluation={...run.baseline,passed:true};c.releaseHash=digest(JSON.stringify(publicationManifest(run,c)));});
 const c=ready.candidates[0],calls:string[]=[],originalFetch=globalThis.fetch;
 globalThis.fetch=async(input:any,init?:any)=>{
  const url=new URL(String(input));const p=url.pathname.replace('/repos/owner/fixture','');calls.push(p+url.search);let data:any={};
  if(p==='/git/ref/heads/main')data={object:{sha:'immutable-head'}};
  else if(p==='/git/commits/immutable-head')data={tree:{sha:'baseline-tree'}};
  else if(p.startsWith('/contents/')){assert.equal(url.searchParams.get('ref'),'immutable-head');data={content:Buffer.from(p.endsWith('booking.mjs')?'original':'server').toString('base64')};}
  else if(p==='/git/blobs')data={sha:'blob'};
  else if(p==='/git/trees')data={sha:'patched-tree'};
  else if(p==='/git/commits')data={sha:'new-commit'};
  else if(p==='/pulls')data=init?.method==='POST'?{html_url:'https://github.com/owner/fixture/pull/1'}:[];
  return Response.json(data);
 };
 try{const url=await publish(r.id,c.id,c.patchHash!,c.releaseHash!);assert.equal(url,'https://github.com/owner/fixture/pull/1');assert.ok(calls.includes('/contents/server.mjs?ref=immutable-head'));const count=calls.length;assert.equal(await publish(r.id,c.id,c.patchHash!,c.releaseHash!),url);assert.equal(calls.length,count);}finally{globalThis.fetch=originalFetch;}
});

test('the legacy publication entry point rejects a stale full release approval before making GitHub requests',async()=>{
 process.env.PROOF_DATA_DIR=mkdtempSync(join(tmpdir(),'proof-publish-'));
 process.env.PROOF_GITHUB_REPO='owner/fixture';process.env.PROOF_GITHUB_GATEWAY='https://gateway.example';
 const s=getStore(),r=s.create({title:'Booking race',report:'Do not oversell',fixture:'booking'});s.approve(r.id,r.criteria);
 const ready=s.mutate(r.id,run=>{run.status='ready';run.baseline={checks:[],passed:false,startedAt:'',durationMs:0,suiteHash:SUITE_HASH,trials:1};run.baselineFiles=[{path:'booking.mjs',hash:digest('original')},{path:'server.mjs',hash:digest('server')}];const c=run.candidates[0];c.status='passed';c.files=[{path:'booking.mjs',content:'fixed'}];c.patchHash=digest(JSON.stringify(c.files));c.evaluatedPatchHash=c.patchHash;c.evaluation={...run.baseline,passed:true};c.releaseHash=digest(JSON.stringify(publicationManifest(run,c)));});
 const originalFetch=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw new Error('No GitHub request was approved.');};
 try{await assert.rejects(publish(r.id,'a',ready.candidates[0].patchHash!,'stale-release'),/manifest changed/i);assert.equal(calls,0);assert.equal(s.require(r.id).approvedReleaseHash,undefined);}finally{globalThis.fetch=originalFetch;}
});
