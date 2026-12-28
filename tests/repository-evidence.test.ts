import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/core/store';
import {reviewFixture} from './helpers/repository-review';
import {renderRepositoryEvidence} from '../src/repository/evidence';
import {GET} from '../src/app/api/runs/[id]/evidence/route';
import {publicRun,publicEvents} from '../src/core/public-view';

test('the evidence report contains frozen rules, before/after checks, comparisons, attempts and the verified multi-file patch',async()=>{
  const run=reviewFixture();const html=await renderRepositoryEvidence(run,[]);
  for(const value of [run.title,run.report,run.repository!.revision,run.repository!.suiteHash,'Expected 20, observed 30','Fix A','Fix B','typecheck','unit','build','src/price.mjs','src/receipt.mjs','Fresh-copy verification'])assert.ok(html.includes(value),value);
  const decoded=html.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&#39;',"'").replaceAll('&quot;','"').replaceAll('&amp;','&');
  assert.ok(decoded.includes(run.candidates[0].diff));
  assert.match(html,/Codex/);assert.match(html,/No automatic publication/);
  run.candidates[0].diff+='\n+unverified content';
  const stale=await renderRepositoryEvidence(run,[]);assert.match(stale,/Patch integrity mismatch/);
});

test('report text cannot execute markup or reveal configured credentials and host paths',async()=>{
  const run=reviewFixture();run.title='<script>alert("x")</script>';run.report='ghp_EXAMPLESECRET123456789 /Users/private-owner/project checkout';
  run.repositoryReport!.candidates[0].attempts[0].checks[0].stderr='/private/tmp/private-work/check.js <img src=x onerror=alert(1)>';
  const html=await renderRepositoryEvidence(run,[]);
  assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img '));
  assert.ok(!html.includes('ghp_EXAMPLESECRET'));assert.ok(!html.includes('/Users/private-owner'));assert.ok(!html.includes('/private/tmp/private-work'));
  assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('[redacted]'));
});

test('public projections and portable reports hide host paths across all free-text evidence',async()=>{
  const run=reviewFixture(),paths=['/Users/private-owner/project/file','/private/tmp/check.js','/Volumes/private-disk/project/file','C:\\Users\\private-owner\\project\\file'];
  const text=paths.join(' ')+' a/home/component.mjs src/Users/card.mjs';run.title=text;run.report=text;run.criteria=[text];run.error=text;
  run.baseline!.checks[0].name=text;run.baseline!.checks[0].detail=text;
  run.candidates[0].reasoning=text;run.candidates[0].error=text;run.candidates[0].evaluation!.checks[0].detail=text;
  run.repository!.name=text;run.repository!.criteria=[text];
  run.repositoryReport!.candidates[0].attempts[0].checks[0].stderr=text;
  const events=[{id:1,runId:run.id,at:run.createdAt,stage:'review',message:text,level:'info' as const}];
  const projected=JSON.stringify({run:publicRun(run),events:publicEvents(events)}),html=await renderRepositoryEvidence(run,events);
  for(const path of paths){assert.ok(!projected.includes(path.replaceAll('\\','\\\\')),path);assert.ok(!html.includes(path),path);}
  assert.ok(projected.includes('a/src/price.mjs'));assert.ok(html.includes('src/price.mjs'));
  assert.ok(projected.includes('a/home/component.mjs'));assert.ok(html.includes('src/Users/card.mjs'));
});

test('even public repository runs require owner access for downloadable full evidence',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-evidence-')),store=new Store(join(root,'state.sqlite'));
  const global=globalThis as unknown as {proofStore?:Store},before=global.proofStore,owner=process.env.PROOF_OWNER_TOKEN;
  global.proofStore=store;process.env.PROOF_OWNER_TOKEN='report-owner-token';
  try{
    const record=store.create({title:'Evidence',report:'Bug',fixture:'booking'}),fixture=reviewFixture();
    store.mutate(record.id,r=>Object.assign(r,fixture,{id:record.id,isPublic:true}));
    const params={params:Promise.resolve({id:record.id})};
    assert.equal((await GET(new Request('https://demo.example/report'),params)).status,404);
    const response=await GET(new Request('https://demo.example/report',{headers:{authorization:'Bearer report-owner-token'}}),params);
    assert.equal(response.status,200);assert.match(response.headers.get('content-disposition')||'',/attachment.*\.html/);
    assert.equal(response.headers.get('cache-control'),'private, no-store');assert.ok((await response.text()).includes('Fresh-copy verification'));
  }finally{global.proofStore=before;if(owner===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=owner;store.close();await rm(root,{recursive:true,force:true});}
});
