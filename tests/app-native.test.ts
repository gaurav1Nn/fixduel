import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import type {AppCheckInput} from '../src/repository/app-check-types';
import type {appCommand} from '../src/repository/app-command';
import {checkCustomer,checkNotification} from '../src/repository/app-native';

const root='/private/tmp/frozen app',home='/private/tmp/app-check',customer=join(root,'apps/customer');
const input:AppCheckInput={root,home,backend:'unused',signal:new AbortController().signal};
const payment='tests/hooks/use-platform-payment-flow.test.tsx',billing='tests/screens/bill-summary.test.tsx';
const secret='sensitive fixture path /do/not/share';
const swiftMessage='Notification image attachment, origin, limits, deadlines and one-shot delivery passed';
const completed=(stdout:string,code=0,stderr='')=>({stdout,code,stderr});

function report(bad=false){
  const testResults=[payment,billing].map((file,n)=>{
    const failed=bad&&n===1;
    return {name:join(customer,file),status:failed?'failed':'passed',message:secret,
      assertionResults:Array.from({length:n?13:5},(_,i)=>({
        fullName:'Business requirement '+i,status:failed&&!i?'failed':'passed',
        failureDetails:failed&&!i?[{matcherResult:{pass:false,message:secret}}]:[],
        failureMessages:failed&&!i?['Error: expect(received).toBe(expected)\n'+secret]:[],
      }))};
  });
  return {success:!bad,wasInterrupted:false,numTotalTests:18,numPassedTests:bad?17:18,numFailedTests:bad?1:0,
    numTotalTestSuites:2,numPassedTestSuites:bad?1:2,numFailedTestSuites:bad?1:0,numPendingTestSuites:0,
    numRuntimeErrorTestSuites:0,numPendingTests:0,numTodoTests:0,testResults};
}

test('the two customer checkout suites use a single offline Jest process on staged sources',async()=>{
  const calls:Parameters<typeof appCommand>[]=[];
  const result=await checkCustomer(input,async(...args)=>{calls.push(args);return completed(JSON.stringify(report()),0,secret);});
  assert.equal(result.status,'passed');assert.match(result.detail,/18/);assert.ok(!result.detail.includes(secret));
  assert.equal(calls.length,1);
  const [given,binary,args,cwd,timeout,env,loopback]=calls[0];
  assert.equal(given,input);assert.equal(binary,process.execPath);assert.equal(cwd,customer);
  assert.equal(args[0],join(root,'node_modules/jest/bin/jest.js'));
  for(const flag of ['--runInBand','--json','--watchman=false','--no-cache','--runTestsByPath'])assert.ok(args.includes(flag));
  assert.deepEqual(args.slice(args.indexOf('--runTestsByPath')+1),[payment,billing]);
  assert.ok(timeout>0);assert.notEqual(loopback,true);assert.equal(env?.EXPO_OFFLINE,'1');
});

test('a failed billing assertion is a business finding and private runner diagnostics stay out of the outcome',async()=>{
  const result=await checkCustomer(input,async()=>completed(JSON.stringify(report(true)),1,secret));
  assert.equal(result.status,'failed');assert.match(result.detail,/bill/i);
  assert.ok(!JSON.stringify(result).includes(secret));
});

test('negated expectations and missing expected bill text count as assertion failures',async()=>{
  const negative=report(true);
  negative.testResults[1].assertionResults[0].failureDetails[0].matcherResult.pass=true;
  const missing=report(true);
  const item=missing.testResults[1].assertionResults[0];
  Object.assign(item,{failureDetails:[{}],failureMessages:['Error: Unable to find an element with text: '+secret]});
  for(const data of [negative,missing]){
    const result=await checkCustomer(input,async()=>completed(JSON.stringify(data),1));
    assert.equal(result.status,'failed');assert.ok(!result.detail.includes(secret));
  }
});

test('repetition matches the same failed expectations across different Jest orders without revealing titles',async()=>{
  const data=report(true);
  const rows=data.testResults[1].assertionResults;
  rows[0].fullName=secret;
  rows[1]={...rows[0],fullName:'another requirement'};
  data.numFailedTests++;data.numPassedTests--;
  const check=()=>checkCustomer(input,async()=>completed(JSON.stringify(data),1));
  const first=await check();
  assert.match(first.failureKey??'',/^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(first).includes(secret));
  [rows[0],rows[1]]=[rows[1],rows[0]];
  assert.deepEqual(await check(),first);
  rows[0].fullName='different requirement';
  assert.notEqual((await check()).failureKey,first.failureKey);
  rows[0].fullName='';
  assert.equal((await check()).status,'inconclusive');
});

test('missing suites, skipped tests, inconsistent totals, crashes and framework errors cannot report a pass or a business failure',async()=>{
  const mismatched=report();mismatched.testResults[0].name=join(customer,'tests/other.test.tsx');
  const repeated=report();repeated.testResults[0]=repeated.testResults[1];
  const skipped=report();skipped.testResults[0].assertionResults[0].status='pending';
  const timedOut=report(true);
  timedOut.testResults[1].assertionResults[0].failureDetails=[];
  timedOut.testResults[1].assertionResults[0].failureMessages=['Exceeded timeout of 20000 ms '+secret];
  const cases=[completed('',127),completed('not json'),completed(JSON.stringify(report()),1),
    ...[mismatched,repeated,skipped,{...report(),wasInterrupted:true},{...report(),numTotalTests:0},
      {...report(),numRuntimeErrorTestSuites:1},{...report(),numTodoTests:1},{...report(),testResults:[]}]
      .map(data=>completed(JSON.stringify(data))),completed(JSON.stringify(timedOut),1),
    completed(JSON.stringify(report(true)),0)];
  for(const output of cases){
    const outcome=await checkCustomer(input,async()=>output);
    assert.equal(outcome.status,'inconclusive');assert.ok(!outcome.detail.includes(secret));
  }
  const missing=await checkCustomer(input,async()=>{throw new Error(secret);});
  assert.equal(missing.status,'inconclusive');assert.ok(!missing.detail.includes(secret));
});

test('the Swift host check compiles only the staged extension and the offline test, then requires its exact success marker',async()=>{
  const calls:Parameters<typeof appCommand>[]=[];
  const result=await checkNotification(input,async(...args)=>{calls.push(args);return completed(calls.length===1?'':swiftMessage+'\n');});
  assert.equal(result.status,'passed');assert.match(result.detail,/host|macOS/i);
  assert.equal(calls.length,2);
  const [,compiler,flags,compileAt]=calls[0], [,binary,argv,runAt]=calls[1];
  assert.equal(compiler,'/usr/bin/swiftc');assert.equal(compileAt,customer);
  assert.deepEqual(flags.filter(arg=>arg.endsWith('.swift')),['plugins/notification-service/NotificationService.swift','tests/native/notification-service/main.swift']);
  assert.ok(flags[flags.indexOf('-module-cache-path')+1].startsWith(home+'/'));
  assert.equal(flags[flags.indexOf('-o')+1],binary);assert.ok(binary.startsWith(home+'/'));
  assert.deepEqual(argv,[]);assert.equal(runAt,home);
  assert.ok(calls.every(args=>args[6]!==true));
});

test('Swift requires an assertion from the fixture to distinguish failures from setup and crashes',async()=>{
  let calls=0;
  const compiler=await checkNotification(input,async()=>{calls++;return completed('',1,secret);});
  assert.equal(calls,1);assert.equal(compiler.status,'inconclusive');
  for(const [output,status] of [
    [completed('',0),'inconclusive'],
    [completed(swiftMessage,1),'inconclusive'],
    [completed('',1,'dyld: missing library '+secret),'inconclusive'],
    [completed('',1,'main/main.swift:62: Precondition failed: '+secret),'failed'],
  ] as const){
    const result=await checkNotification(input,async(_,binary)=>binary==='/usr/bin/swiftc'?completed(''):output);
    assert.equal(result.status,status);assert.ok(!result.detail.includes(secret));
    assert.equal(result.failureKey,status==='failed'?'62':undefined);
  }
});

test('cancellation stops before starting another process, including between compiling and launching',async()=>{
  const controller=new AbortController(),cancelled={...input,signal:controller.signal};
  let calls=0;
  const runner:typeof appCommand=async()=>{calls++;controller.abort();return completed('');};
  await assert.rejects(checkNotification(cancelled,runner),{name:'AbortError'});
  await assert.rejects(checkCustomer(cancelled,runner),{name:'AbortError'});
  assert.equal(calls,1);
});

test('the JPEG fixture setup failing cannot establish that the notification extension is broken',async()=>{
  const result=await checkNotification(input,async(_,binary)=>binary==='/usr/bin/swiftc'?completed(''):completed('',1,'main/main.swift:15: Precondition failed'));
  assert.equal(result.status,'inconclusive');
});
