import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CATEGORIES,assessReview,defaultPolicy,reviewFingerprint,validateIdentity,validatePolicy} from '../src/repository/review-policy';
import type {ReviewEvidence,ReviewIdentity} from '../src/repository/review-types';

const identity:ReviewIdentity={repository:'owner/repository',pull:12,base:'a'.repeat(40),head:'b'.repeat(40),merged:'c'.repeat(40),configurationHash:'d'.repeat(64),policyHash:'e'.repeat(64),datasetHash:'f'.repeat(64),skillsHash:'0'.repeat(64)};
const passed=():ReviewEvidence[]=>CATEGORIES.map(category=>({category:category.id,status:'passed',detail:'Recorded check completed successfully.'}));

test('a fully checked PR receives a ready recommendation and complete evidence coverage',()=>{
  const report=assessReview(defaultPolicy(),passed());
  assert.equal(report.score,100);
  assert.equal(report.coverage,100);
  assert.equal(report.verdict,'ready');
  assert.deepEqual(report.blockers,[]);
  assert.deepEqual(report.missing,[]);
});

test('a failed required check blocks a PR even when all other checks pass',()=>{
  const evidence=passed();
  evidence.find(item=>item.category==='release')!.status='failed';
  evidence.find(item=>item.category==='release')!.detail='The required rollback procedure failed.';
  const report=assessReview(defaultPolicy(),evidence);
  assert.equal(report.score,97);
  assert.equal(report.coverage,100);
  assert.equal(report.verdict,'blocked');
  assert.match(report.blockers.join(' '),/rollback/i);
});

test('a confirmed security failure blocks merging even when another check is still pending',()=>{
  const report=assessReview(defaultPolicy(),[
    {category:'security',status:'failed',detail:'A customer can cancel another customer’s booking.'},
  ]);
  assert.equal(report.verdict,'blocked');
  assert.equal(report.score,null);
  assert.equal(report.coverage,10);
  assert.equal(report.missing.length,9);
});

test('missing, pending, inconclusive and not-applicable required checks cannot earn a score',()=>{
  for(const status of [undefined,'pending','inconclusive','not_applicable'] as const){
    const evidence=passed().filter(item=>item.category!=='mutation');
    if(status)evidence.push({category:'mutation',status,detail:'Mutation results are unavailable.'});
    const report=assessReview(defaultPolicy(),evidence);
    assert.equal(report.score,null,status);
    assert.equal(report.coverage,90,status);
    assert.equal(report.verdict,'incomplete',status);
    assert.deepEqual(report.missing,['mutation']);
    assert.equal(report.categories.find(item=>item.category==='mutation')!.status,status??'pending');
  }
});

test('the approved required categories determine the score without counting optional work',()=>{
  const policy=validatePolicy({version:1,required:['regression','business'],skillIds:[]});
  const report=assessReview(policy,[
    {category:'business',status:'passed',detail:'Correct booking amount observed.'},
    {category:'regression',status:'failed',detail:'Duplicate confirmation reappeared.'},
    {category:'architecture',status:'passed',detail:'Optional source review completed.'},
  ]);
  assert.equal(report.score,67);
  assert.equal(report.coverage,100);
  assert.equal(report.verdict,'blocked');
  assert.deepEqual(report.categories.map(item=>item.category),['business','regression']);
});

test('malformed policy and evidence cannot turn an incomplete review into a pass',()=>{
  for(const value of [null,{},[],{version:1,required:[],skillIds:[]},
    {version:1,required:['business','business'],skillIds:[]},
    {version:1,required:['unknown'],skillIds:[]},
    {version:1,required:['business'],skillIds:['bad-id']},
    {version:1,required:['business'],skillIds:['a'.repeat(64),'a'.repeat(64)]},
    {version:1,required:['business'],skillIds:[],merge:true},
  ])assert.throws(()=>validatePolicy(value));
  const invalid=[
    [{category:'security',status:'passed',detail:''}],
    [{category:'security',status:'passed',detail:'  '}],
    [{category:'security',status:'passed',detail:'x'.repeat(2001)}],
    [{category:'security',status:'passed',detail:'Passed',earned:15}],
    [{category:'security',status:'skipped',detail:'Skipped'}],
    [{category:'unknown',status:'passed',detail:'Passed'}],
    [{category:'security',status:'passed',detail:'Passed'},{category:'security',status:'passed',detail:'Passed'}],
    [null],
  ];
  for(const evidence of invalid)assert.throws(()=>assessReview(defaultPolicy(),evidence as ReviewEvidence[]));
  assert.equal(assessReview(defaultPolicy(),[]).score,null);
});

test('policy normalization is deterministic without mutating the owner’s draft',()=>{
  const required=['release','business'] as const;
  const skills=['b'.repeat(64),'a'.repeat(64)];
  const draft={version:1,required:[...required],skillIds:[...skills]};
  const policy=validatePolicy(draft);
  assert.deepEqual(policy.required,['business','release']);
  assert.deepEqual(policy.skillIds,[skills[1],skills[0]]);
  assert.deepEqual(draft.required,required);
  assert.deepEqual(draft.skillIds,skills);
});

test('review evidence belongs to the exact base, head, policy, skills and dataset',()=>{
  const expected=reviewFingerprint(identity);
  assert.equal(expected.length,64);
  assert.equal(reviewFingerprint({...identity}),expected);
  const reordered=Object.fromEntries(Object.entries(identity).reverse()) as unknown as ReviewIdentity;
  assert.equal(reviewFingerprint(reordered),expected);
  for(const field of ['base','head','merged','configurationHash','policyHash','datasetHash','skillsHash'] as const){
    assert.notEqual(reviewFingerprint({...identity,[field]:'1'.repeat(field==='base'||field==='head'||field==='merged'?40:64)}),expected,field);
  }
  assert.notEqual(reviewFingerprint({...identity,pull:13}),expected);
  assert.notEqual(reviewFingerprint({...identity,repository:'owner/other'}),expected);
  assert.notEqual(reviewFingerprint({...identity,merged:undefined}),expected);
});

test('identity validation rejects mutable refs, invalid repositories and undeclared fields',()=>{
  for(const changed of [
    {base:'main'},{head:'abcdef'},{pull:0},{pull:1.2},{pull:Number.MAX_SAFE_INTEGER+1},
    {repository:'https://github.com/owner/repo'},{repository:'owner/../repo'},
    {repository:'-owner/repo'},{repository:'owner/.git'},
    {policyHash:'bad-hash'},{datasetHash:''},{skillsHash:undefined},
    {extra:true},
  ])assert.throws(()=>validateIdentity({...identity,...changed}));
  assert.deepEqual(validateIdentity(identity),identity);
});
