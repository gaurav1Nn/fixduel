import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {command} from '../src/core/process';
import {prepareDemo} from '../src/repository/demo';
import type {Scenario} from '../src/repository/qa-planner';

async function run(root:string,cases:Scenario[]) {
  const input=await readFile('fixtures/repository/scenarios.mjs','utf8');
  const result=await command(process.execPath,['--input-type=module','-',root,JSON.stringify(cases)],{input,timeout:5000});
  assert.equal(result.code,0,result.stderr);
  const observations:{passed:boolean;detail:string}[]=JSON.parse(result.stdout);
  assert.equal(observations.length,cases.length);
  for(const observation of observations){
    assert.deepEqual(Object.keys(observation).sort(),['detail','passed']);
    assert.equal(typeof observation.passed,'boolean');
    assert.equal(typeof observation.detail,'string');
    assert.ok(observation.detail.length>0 && observation.detail.length<=400);
  }
  return observations;
}

test('report checkout and QA receipt independently measure the same input on both source versions',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'fixduel-scenarios-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const {repo}=await prepareDemo(join(temp,'pricing'),'quantity-receipt');
  const cases:Scenario[]=[
    {kind:'charge',cents:1249,quantity:3},{kind:'receipt',cents:3747,quantity:1},
    {kind:'charge',cents:0,quantity:50},{kind:'charge',cents:29,quantity:0},
  ];
  const baseline=await run(repo,cases);
  assert.deepEqual(baseline.map(v=>v.passed),[false,false,true,false]);
  assert.match(baseline[0].detail,/Expected 37\.47, observed 49\.96/);
  assert.match(baseline[1].detail,/Expected USD 37\.47, observed USD 38\.47/);
  await writeFile(join(repo,'src/price.mjs'),'export const total = (unit, n) => Math.round(unit * n * 100) / 100;');
  await writeFile(join(repo,'src/receipt.mjs'),'export const label = amount => "USD " + amount;');
  const repaired=await run(repo,cases);
  assert.ok(repaired.every(result=>result.passed));
  assert.match(repaired[0].detail,/observed 37\.47/);
});

test('a broken implementation cannot suppress the next observation or fill the report with an oversized result',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'fixduel-case-error-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const {repo}=await prepareDemo(join(temp,'pricing'),'quantity-receipt');
  await writeFile(join(repo,'src/price.mjs'),'export const total = (_, n) => {if(n===1) throw new Error("private"); return n===2 ? "x".repeat(800) : 3;};');
  const checks=await run(repo,[1,2,3].map(quantity=>({kind:'charge',cents:100,quantity})));
  assert.deepEqual(checks.map(v=>v.passed),[false,false,true]);
  assert.doesNotMatch(checks[0].detail,/private/);
});

const bookingCases:Scenario[]=[{kind:'race',count:4},{kind:'retry',count:5},{kind:'cancel',count:8}];
const original=resolve('fixtures/booking');

test('booking challenges overlap actual requests and isolate cancellation from earlier overselling',async()=>{
  const baseline=await run(original,bookingCases);
  assert.deepEqual(baseline.map(v=>v.passed),[false,false,true]);
  assert.match(baseline[0].detail,/4 active/);
  assert.match(baseline[1].detail,/5 active/);
  assert.match(baseline[2].detail,/1 available/);
});

test('booking evidence requires valid replies, matching identities and consistent state even if the active count looks correct',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'fixduel-booking-checks-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const source=await readFile(join(original,'booking.mjs'),'utf8');
  const serial=source.replace('await new Promise(resolve => setTimeout(resolve, 45));','');
  await writeFile(join(temp,'serial.mjs'),serial);
  await writeFile(join(temp,'booking.mjs'),serial);
  assert.ok((await run(temp,bookingCases)).every(v=>v.passed));
  await writeFile(join(temp,'booking.mjs'),`
    import {BookingService as Base} from './serial.mjs';
    export class BookingService extends Base {
      async reserve(user,key) {
        const result=await super.reserve(user,key);
        if(result.status===409)return {status:400};
        if(result.status===200)return {status:200,booking:{id:'missing'}};
        return result;
      }
      state(){
        const result=super.state();
        if(result.bookings.length && !result.active)result.available=2;
        return result;
      }
    }
  `);
  assert.deepEqual((await run(temp,bookingCases)).map(v=>v.passed),[false,false,false]);
});
