import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {preparePricingProfile} from '../src/repository/pricing-profile';
import {loadProfile} from '../src/repository/profile';
import {runRepository} from '../src/repository/engine';
import {scriptedDemoAgent} from '../src/repository/demo';
import {fixtureRepository} from './helpers/repository';
import {approvedRepositories} from '../src/repository/catalog';

test('pricing setup preserves other registrations and verifies quantity, cents and receipt repairs across two files',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-pricing-'));
  const existing=await fixtureRepository();
  try{
    const catalog=join(root,'catalog.json'),booking={name:'Existing booking',profile:existing.file,criteria:['Preserve booking capacity.']};
    await writeFile(catalog,JSON.stringify([booking]));
    const prepared=await preparePricingProfile(join(root,'pricing'),catalog);
    const entries=JSON.parse(await readFile(catalog,'utf8'));
    assert.deepEqual(entries[0],booking);assert.equal(entries.length,2);
    assert.equal(entries[1].name,'Owned pricing and receipts');
    const profile=await loadProfile(prepared.profile);
    assert.equal(profile.id,'owned-pricing');assert.equal(prepared.revision,profile.repository.revision);
    const before=await readFile(join(prepared.source,'src/price.mjs'),'utf8');
    const run=await runRepository(profile,{outputDirectory:join(root,'run'),report:'Two $10 items cost $30 and the receipt adds another dollar. Preserve cents and zero quantity.',generation:'scripted',agent:scriptedDemoAgent});
    assert.equal(run.baseline?.passed,false);assert.equal(run.baseline?.checks.length,8);
    assert.equal(run.status,'verified',run.error||JSON.stringify(run.candidates));
    for(const candidate of run.candidates){
      assert.equal(candidate.files?.length,2);assert.equal(candidate.attempts[0].verification?.checks.length,8);
      assert.ok(candidate.attempts[0].verification?.checks.every(check=>check.passed));
      assert.deepEqual(candidate.attempts[0].verificationChecks?.map(c=>[c.name,c.code]),[['typecheck',0],['unit',0],['build',0]]);
    }
    assert.equal(await readFile(join(prepared.source,'src/price.mjs'),'utf8'),before);
    const saved=await readFile(catalog,'utf8');
    await assert.rejects(preparePricingProfile(join(root,'other'),catalog),/already registered/i);
    assert.equal(await readFile(catalog,'utf8'),saved);
    await assert.rejects(preparePricingProfile(join(root,'pricing')),/exist/i);
  }finally{await existing.cleanup();await rm(root,{recursive:true,force:true});}
});

test('duplicate IDs are refused without changing the existing catalog',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-pricing-catalog-'));
  try{
    const first=await preparePricingProfile(join(root,'first'));
    const duplicate=join(root,'duplicate.json');await writeFile(duplicate,JSON.stringify([{name:'Custom pricing name',profile:first.profile,criteria:['Keep totals consistent.']}]));
    const bytes=await readFile(duplicate,'utf8');
    await assert.rejects(preparePricingProfile(join(root,'duplicate-source'),duplicate),/already registered|duplicate/i);
    assert.equal(await readFile(duplicate,'utf8'),bytes);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('a valid nearly full catalog is never replaced by an oversized registration',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-pricing-catalog-size-'));
  try{
    const first=await preparePricingProfile(join(root,'first'));
    const profile=JSON.parse(await readFile(first.profile,'utf8')),entries=[];
    for(let i=0;i<13;i++){
      const file=join(root,`existing-${i}.json`);await writeFile(file,JSON.stringify({...profile,id:`existing-${i}`}));
      entries.push({name:`Existing valid profile ${i}`,profile:file,criteria:Array.from({length:20},()=> 'x'.repeat(470))});
    }
    let content=JSON.stringify(entries);
    for(const entry of entries)for(let i=0;i<entry.criteria.length&&Buffer.byteLength(content)<127900;i++){
      entry.criteria[i]+='x'.repeat(Math.min(500-entry.criteria[i].length,127900-Buffer.byteLength(content)));content=JSON.stringify(entries);
    }
    const large=join(root,'large.json');await writeFile(large,content);
    const previous=await readFile(large,'utf8');assert.ok(Buffer.byteLength(previous)<128000);assert.ok(Buffer.byteLength(previous)>127500);
    const before=process.env.PROOF_REPOSITORY_PROFILES;process.env.PROOF_REPOSITORY_PROFILES=large;
    try{assert.equal((await approvedRepositories()).length,13);}finally{if(before===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=before;}
    await assert.rejects(preparePricingProfile(join(root,'large-source'),large),/size|128000|large|limit/i);
    assert.equal(await readFile(large,'utf8'),previous);
  }finally{await rm(root,{recursive:true,force:true});}
});
