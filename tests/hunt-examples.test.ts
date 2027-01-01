import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {link,mkdir,mkdtemp,realpath,rm,symlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {huntExamples} from '../src/repository/hunt-examples';
import {huntPlan,huntRunnerHash} from '../src/repository/hunt-runner';

async function setup(t:TestContext){
  const old=process.env.PROOF_HUNT_EXAMPLES;
  const root=await realpath(await mkdtemp(join(tmpdir(),'hunt-inputs-')));
  const file=join(root,'examples.json');
  t.after(async()=>{
    if(old===undefined)delete process.env.PROOF_HUNT_EXAMPLES;else process.env.PROOF_HUNT_EXAMPLES=old;
    await rm(root,{recursive:true,force:true});
  });
  delete process.env.PROOF_HUNT_EXAMPLES;
  return {root,file};
}

const examples={version:1,pricing:[{quantity:3,cents:1249}],booking:[{kind:'rebook',count:4}]};

test('approved numeric examples are optional, digest-bound and share the fixed daily budget',async t=>{
  const {file}=await setup(t);
  const empty=await huntExamples(),before=await huntRunnerHash();
  assert.deepEqual(empty,{pricing:[],booking:[]});
  assert.deepEqual(huntPlan('owned-pricing',35,4,empty),huntPlan('owned-pricing',35,4));
  process.env.PROOF_HUNT_EXAMPLES=file;
  await writeFile(file,JSON.stringify(examples));
  const inputs=await huntExamples(),approved=await huntRunnerHash();
  assert.notEqual(approved,before);
  assert.equal(approved,await huntRunnerHash(inputs));
  for(const id of ['owned-pricing','owned-booking']){
    const plan=huntPlan(id,35,6,inputs);
    assert.equal(plan.length,6);
    assert.equal(plan.filter(row=>row.example).length,1);
    assert.ok(plan.find(row=>row.example)?.name.includes(id==='owned-pricing'?'$12.49':'4 delayed cancellations'));
    assert.deepEqual(huntPlan(id,35,6,inputs),plan);
  }
  await writeFile(file,JSON.stringify({...examples,pricing:[{quantity:4,cents:1249}]}));
  assert.notEqual(await huntRunnerHash(),approved);
});

test('overlapping examples cannot crowd out synthetic exploration or create duplicate cases',async t=>{
  const {file}=await setup(t);
  process.env.PROOF_HUNT_EXAMPLES=file;
  const booking=['race','retry','rebook','ownership'].flatMap(kind=>Array.from({length:7},(_,i)=>({kind,count:2+i})));
  await writeFile(file,JSON.stringify({version:1,booking}));
  const inputs=await huntExamples();
  for(const size of [1,2,5,24]){
    const plan=huntPlan('owned-booking',0,size,inputs);
    assert.equal(plan.length,size);
    assert.equal(new Set(plan.map(row=>row.id)).size,size);
    assert.ok(plan.filter(row=>row.example).length<=Math.floor(size/2));
  }
});

test('private fields, commands, invalid amounts and excessive inputs are rejected without echoing data',async t=>{
  const {file}=await setup(t);
  process.env.PROOF_HUNT_EXAMPLES=file;
  for(const value of [
    {version:2,pricing:examples.pricing},{version:1},{...examples,customer:'Private'},
    {pricing:[{quantity:1,cents:1,email:'Private'}]}, {pricing:[{quantity:2,cents:1.5}]},
    {pricing:[{quantity:-1,cents:5}]},{pricing:[{quantity:1001,cents:0}]},
    {pricing:[{quantity:2,cents:1000000}]},{pricing:[{quantity:'3',cents:1}]},
    {booking:[{kind:'Private',count:2}]},{booking:[{kind:'retry',count:1}]},
    {booking:[{kind:'retry',count:9}]},{booking:[{kind:'race',count:3,script:'Private'}]},
    {pricing:Array.from({length:129},(_,i)=>({quantity:1,cents:i}))},
  ]){
    await writeFile(file,JSON.stringify({version:1,...value}));
    await assert.rejects(huntExamples(),error=>error instanceof Error&&!error.message.includes('Private')&&!error.message.includes(file));
  }
  await writeFile(file,JSON.stringify(examples)+' '.repeat(20_000));
  await assert.rejects(huntExamples());
});

test('inputs must be bounded external regular files with no aliases or symlinked components',async t=>{
  const {root,file}=await setup(t);
  await writeFile(file,JSON.stringify(examples));
  const alias=join(root,'alias.json'),parent=join(root,'parent'),inside=join(root,'checkout');
  await symlink(file,alias);await symlink(root,parent);
  await mkdir(inside);await mkdir(join(inside,'.git'));
  await writeFile(join(inside,'examples.json'),JSON.stringify(examples));
  for(const invalid of ['examples.json',root,alias,join(parent,'examples.json'),join(inside,'examples.json')]){
    process.env.PROOF_HUNT_EXAMPLES=invalid;
    await assert.rejects(huntExamples());
  }
  await link(file,join(root,'another-name.json'));
  process.env.PROOF_HUNT_EXAMPLES=file;
  await assert.rejects(huntExamples());
});
