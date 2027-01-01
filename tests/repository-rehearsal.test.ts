import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {reviewFixture} from './helpers/repository-review';
import {saveRehearsalPointer,isRecordablePricingRun,localRehearsalInput} from '../src/repository/rehearsal';

test('a failed or unsupported later rehearsal preserves the last genuinely recordable pricing run',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-replay-pointer-'));
  try{
    const run=reviewFixture(),ids=['quantity-zero','quantity-one','quantity-two','rounding','free-item','receipt-zero','receipt-total','receipt-cents'];
    run.baseline!.checks=ids.map(id=>({id,name:id,passed:false,detail:'Bug observed',durationMs:0}));
    run.repositoryReport!.baseline=structuredClone(run.baseline!);
    for(const candidate of run.candidates)candidate.evaluation!.checks=ids.map(id=>({id,name:id,passed:true,detail:'Passed',durationMs:0}));
    for(const candidate of run.repositoryReport!.candidates){candidate.files=run.candidates[0].files;candidate.attempts[0].verification!.checks=structuredClone(run.candidates[0].evaluation!.checks);}
    assert.equal(await isRecordablePricingRun(run),true);await saveRehearsalPointer(root,run);
    const first=await readFile(join(root,'latest.json'),'utf8');assert.equal(JSON.parse(first).runId,run.id);
    run.id='88888888-8888-4888-8888-888888888888';run.status='failed';
    assert.equal(await saveRehearsalPointer(root,run),false);assert.equal(await readFile(join(root,'latest.json'),'utf8'),first);
    run.status='ready';run.repository!.id='owned-booking';
    assert.equal(await isRecordablePricingRun(run),false);
    assert.equal(await saveRehearsalPointer(root,run),false);assert.equal(await readFile(join(root,'latest.json'),'utf8'),first);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('rehearsing another repository requires its own report and uses its actual repository name',()=>{
  assert.throws(()=>localRehearsalInput({id:'owned-booking',name:'Owned booking repository'}),/report/i);
  const input=localRehearsalInput({id:'owned-booking',name:'Owned booking repository'},'Two users reserve the final seat.');
  assert.equal(input.report,'Two users reserve the final seat.');assert.match(input.title,/Owned booking repository/);
  assert.ok(!input.title.includes('Quantity'));assert.throws(()=>localRehearsalInput({id:'owned-pricing',name:'Pricing'},'  '),/report/i);
  assert.match(localRehearsalInput({id:'owned-pricing',name:'Pricing'}).report,/\$30/);
});
