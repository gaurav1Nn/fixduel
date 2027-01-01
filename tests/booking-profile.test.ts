import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareBookingProfile} from '../src/repository/booking-profile';
import {loadProfile} from '../src/repository/profile';
import {runRepository} from '../src/repository/engine';
import {createTwoFilesPatch} from 'diff';

test('the booking registration runs actual project checks and independent business acceptance',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-booking-profile-'));
  try{
    const prepared=await prepareBookingProfile(join(root,'booking'));
    const profile=await loadProfile(prepared.profile);
    assert.match(profile.repository.revision,/^[a-f0-9]{40}$/);
    const result=await runRepository(profile,{outputDirectory:join(root,'run'),generation:'scripted',report:'Prevent concurrent overselling and duplicate requests.',agent:async input=>{
      const original=await readFile(join(input.workspace,'booking.mjs'),'utf8');
      const fixed=original.replace('await new Promise(resolve => setTimeout(resolve, 45));','').replace('if (existing) return { status: 200, booking: existing };',"if (existing) return existing.user === user ? { status: 200, booking: existing } : { status: 409, error: 'Key belongs to another user' };");
      return {diff:'diff --git a/booking.mjs b/booking.mjs\n'+createTwoFilesPatch('a/booking.mjs','b/booking.mjs',original,fixed),summary:'Scripted test fix',tokens:1,model:'Scripted test'};
    }});
    assert.equal(result.status,'verified',result.error||JSON.stringify(result.candidates));
    assert.equal(result.baseline?.passed,false);
    assert.ok(result.candidates.every(c=>c.attempts[0].verification?.passed));
    await assert.rejects(prepareBookingProfile(join(root,'booking')),/exist/i);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('a booking repair with matching source context survives incorrect model hunk counts',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-booking-counts-'));
  try{
    const prepared=await prepareBookingProfile(join(root,'booking'));
    const profile=await loadProfile(prepared.profile);
    const result=await runRepository(profile,{outputDirectory:join(root,'run'),generation:'scripted',report:'Prevent concurrent overselling and duplicate requests.',agent:async input=>{
      const original=await readFile(join(input.workspace,'booking.mjs'),'utf8');
      const fixed=original.replace('await new Promise(resolve => setTimeout(resolve, 45));','').replace('if (existing) return { status: 200, booking: existing };',"if (existing) return existing.user === user ? { status: 200, booking: existing } : { status: 409, error: 'Key belongs to another user' };");
      const diff=('diff --git a/booking.mjs b/booking.mjs\n'+createTwoFilesPatch('a/booking.mjs','b/booking.mjs',original,fixed))
        .replace(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/gm,'@@ -$1,1 +$2,1 @@');
      return {diff,summary:'Scripted booking repair with miscounted hunk metadata',tokens:1,model:'Scripted test'};
    }});
    assert.equal(result.status,'verified',JSON.stringify(result.candidates));
    for(const candidate of result.candidates){
      assert.equal(candidate.status,'verified');
      assert.equal(candidate.attempts.length,1);
      assert.equal(candidate.attempts[0].verification?.passed,true);
      assert.deepEqual(candidate.attempts[0].verificationChecks?.map(check=>check.name),['typecheck','unit','build']);
    }
  }finally{await rm(root,{recursive:true,force:true});}
});
