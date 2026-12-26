import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LatestRequest} from '../src/components/latest-request';
test('completed responses from an earlier selection cannot commit their state',()=>{
 const gate=new LatestRequest();let visible='';const a=gate.start();gate.invalidate();const b=gate.start();
 gate.commit(b,()=>{visible='second'});gate.commit(a,()=>{visible='first'});assert.equal(visible,'second');
});
test('out-of-order polls cannot overwrite newer data after navigation',()=>{
 const gate=new LatestRequest();let events=['new'];const old=gate.start(),latest=gate.start();
 gate.commit(latest,()=>{events=['latest']});gate.commit(old,()=>{events=['stale']});assert.deepEqual(events,['latest']);
 gate.invalidate();gate.commit(latest,()=>{events=['unmounted']});assert.deepEqual(events,['latest']);
});
