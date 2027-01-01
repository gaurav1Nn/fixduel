import {join} from 'node:path';
import {digest} from '../core/policy';
import {appCommand} from './app-command';
import type {AppCheckInput,AppOutcome} from './app-check-types';

const payment='tests/hooks/use-platform-payment-flow.test.tsx';
const billing='tests/screens/bill-summary.test.tsx';
const swiftSuccess='Notification image attachment, origin, limits, deadlines and one-shot delivery passed';
const incomplete=(detail:string):AppOutcome=>({status:'inconclusive',detail});
type Output=Awaited<ReturnType<typeof appCommand>>;

function assertionFailure(details:unknown,messages:unknown){
  if(!Array.isArray(details)||!details.length)return false;
  // Jest keeps the raw matcher result even for a failed .not expectation.
  // React Native's getByText throws before the matcher sees missing bill text.
  return details.every((item,i)=>typeof item?.matcherResult?.pass==='boolean'||
    Array.isArray(messages)&&typeof messages[i]==='string'&&
    /^(?:Error: )?(?:Unable to find an element|Found multiple elements) with text: /.test(messages[i]));
}

// A Jest setup error, missing suite or interrupted run says nothing about
// checkout correctness. Only count matched suites and completed assertions.
function customerResults(cwd:string,{code,stdout}:Output):AppOutcome{
  const unknown=incomplete('Jest did not verify both the payment hook and bill summary. Check the customer dependencies and test setup.');
  let report;
  try{report=JSON.parse(stdout);}catch{return unknown;}
  if(!report||!Array.isArray(report.testResults)||report.testResults.length!==2||report.numTotalTestSuites!==2||
    report.wasInterrupted!==false||report.numRuntimeErrorTestSuites!==0||report.numPendingTestSuites!==0||
    report.numPendingTests!==0||report.numTodoTests!==0)return unknown;
  const failed:string[]=[],names:string[]=[];
  let total=0;
  for(const [file,label] of [[payment,'payment hook'],[billing,'bill summary']]){
    const suite=report.testResults.find((item:{name?:string}|null)=>item?.name===join(/*turbopackIgnore: true*/ cwd,file));
    if(!Array.isArray(suite?.assertionResults)||!suite.assertionResults.length)return unknown;
    let suiteFailed=false;
    for(const item of suite.assertionResults){
      total++;
      if(item?.status==='passed')continue;
      if(item?.status!=='failed'||typeof item.fullName!=='string'||!item.fullName.trim()||
        !assertionFailure(item.failureDetails,item.failureMessages))return unknown;
      names.push(file+'\0'+item.fullName);suiteFailed=true;
    }
    if(suite.status!==(suiteFailed?'failed':'passed'))return unknown;
    if(suiteFailed)failed.push(label);
  }
  const failures=names.length;
  if(report.numTotalTests!==total||report.numPassedTests!==total-failures||report.numFailedTests!==failures||
    report.numFailedTestSuites!==failed.length||report.numPassedTestSuites!==2-failed.length||
    report.success!==(failures===0)||code!==(failures?1:0))return unknown;
  if(failures)return {status:'failed',failureKey:digest(JSON.stringify(names.sort())),
    detail:failures+' of '+total+' React Native tests failed in the '+failed.join(' and ')+'.'};
  return {status:'passed',detail:total+' React Native tests passed for the payment hook and bill summary using simulated services.'};
}

export async function checkCustomer(input:AppCheckInput,run=appCommand):Promise<AppOutcome>{
  const cwd=join(input.root,'apps/customer');
  input.signal.throwIfAborted();
  try{
    const output=await run(input,process.execPath,[
      join(input.root,'node_modules/jest/bin/jest.js'),'--config','jest.config.js',
      '--runInBand','--watchman=false','--no-cache','--json','--ci',
      '--runTestsByPath',payment,billing,
    ],cwd,120_000,{EXPO_OFFLINE:'1',EXPO_NO_TELEMETRY:'1',EXPO_NO_DOTENV:'1'});
    input.signal.throwIfAborted();
    return customerResults(cwd,output);
  }catch{
    input.signal.throwIfAborted();
    return incomplete('The React Native checks could not finish. Check the local Jest and Expo installation.');
  }
}

export async function checkNotification(input:AppCheckInput,run=appCommand):Promise<AppOutcome>{
  const binary=join(input.home,'notification-service-test');
  const cache=join(input.home,'swift-modules');
  input.signal.throwIfAborted();
  try{
    const compiled=await run(input,'/usr/bin/swiftc',[
      '-module-cache-path',cache,'plugins/notification-service/NotificationService.swift',
      'tests/native/notification-service/main.swift','-o',binary,
    ],join(input.root,'apps/customer'),90_000,{CLANG_MODULE_CACHE_PATH:cache});
    input.signal.throwIfAborted();
    if(compiled.code!==0)return incomplete('The notification fixture could not compile. Check the Swift toolchain and macOS SDK.');
    const result=await run(input,binary,[],input.home,30_000);
    input.signal.throwIfAborted();
    if(result.code===0&&result.stdout.trim()===swiftSuccess)
      return {status:'passed',detail:'The macOS host test passed notification attachments, origin checks, limits and one-shot delivery with simulated responses.'};
    const assertion=/^(?:[^\n]*\/)?main\.swift:(\d+): (?:Precondition failed|Assertion failed)\b/m.exec(result.stderr);
    // The pinned test builds its sample JPEG before the first delivery check.
    if(result.code!==0&&assertion&&Number(assertion[1])>=40)
      return {status:'failed',failureKey:assertion[1],detail:'A Swift notification delivery assertion failed in the macOS host test.'};
    return incomplete('The macOS host test did not return a verified notification result.');
  }catch{
    input.signal.throwIfAborted();
    return incomplete('The Swift host check could not finish. Check the macOS command line tools.');
  }
}
