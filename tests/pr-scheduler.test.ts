import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPrReviewCycle} from '../src/repository/pr-scheduler';

const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));
test('PR discovery keeps polling while a long worker is running, without duplicate workers',async()=>{
  let polls=0,runs=0,now=0,finish:()=>void=()=>{};
  const active=new Promise<void>(resolve=>{finish=resolve;});
  const cycle=createPrReviewCycle(async()=>{polls++;},async()=>{runs++;await active;},()=>now);
  cycle();await flush();assert.equal(polls,1);assert.equal(runs,1);
  now=61000;cycle();await flush();assert.equal(polls,2);assert.equal(runs,1);
  finish();await flush();cycle();await flush();assert.equal(runs,2);
});
test('polling outages release only polling admission and later cycles recover',async()=>{
  let polls=0,runs=0,now=0;
  const cycle=createPrReviewCycle(async()=>{polls++;throw new Error('Unavailable');},async()=>{runs++;},()=>now,()=>{});
  cycle();await flush();now=61000;cycle();await flush();
  assert.equal(polls,2);assert.equal(runs,2);
});
