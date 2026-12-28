import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {command} from '../src/core/process';
test('the CLI verifies three synthetic bug cases and labels scripted proposals honestly',async()=>{
 const root=await mkdtemp(join(tmpdir(),'proof-cli-'));try{
  const out=join(root,'nested','demo'),r=await command(process.execPath,['--import','tsx','scripts/repository-demo.ts','--mode','scripted','--case','all','--output',out],{timeout:60000});
  assert.equal(r.code,0,r.stderr);const summary=JSON.parse(r.stdout);assert.equal(summary.mode,'scripted');assert.equal(summary.modelGenerated,false);assert.equal(summary.cases.length,3);
  for(const c of summary.cases){assert.equal(c.status,'verified');const report=JSON.parse(await readFile(c.report,'utf8'));assert.equal(report.generation,'scripted');assert.equal(report.baseline.checks.length,8);assert.ok(report.baseline.checks.some((c:any)=>!c.passed));assert.ok(report.candidates.every((c:any)=>c.status==='verified'));assert.ok((await readFile(c.review,'utf8')).includes('Scripted integration test'));}
  const rerun=await command(process.execPath,['--import','tsx','scripts/repository-demo.ts','--mode','scripted','--case','all','--output',out],{timeout:10000});assert.notEqual(rerun.code,0);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('the owner CLI rejects missing arguments without starting repairs',async()=>{
 const r=await command(process.execPath,['--import','tsx','scripts/repository.ts'],{timeout:10000});assert.equal(r.code,2);assert.match(r.stderr,/profile|Usage/);
});
