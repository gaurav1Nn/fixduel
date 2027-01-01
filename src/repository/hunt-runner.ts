import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {digest} from '../core/policy';
import type {Store} from '../core/store';
import type {ApprovedRepository} from './catalog';
import {PrSandboxCleanupError,runPrSandbox,type SandboxInput,type SandboxResult} from './pr-sandbox';
import {recoverPrSandboxes,rememberPrSandboxCleanup} from './pr-sandbox-recovery';
import {isImmutablePrImage} from './pr-worker-image';
import {snapshotRepository} from './workspace';
import {huntExamples,type HuntExamples} from './hunt-examples';

type BookingKind=HuntExamples['booking'][number]['kind'];
type PricingKind='charge'|'receipt'|'checkout';
export type HuntInput={id:string;name:string;example?:true}&(
  | {kind:PricingKind;mills:number;quantity:number}
  | {kind:BookingKind;count:number}
);
export interface HuntCase {
  id:string;
  name:string;
  example?:true;
  status:'passed'|'failed'|'inconclusive';
  detail:string;
}
export interface HuntResult {
  seed:number;
  revision:string;
  runnerHash:string;
  cases:HuntCase[];
  exampleCount?:number;
  proposal?:string;
}

export const huntScript=()=>readFile(resolve('fixtures/repository/hunt.mjs'),'utf8');
// Bump the plan version when changing how seeds or assertions are interpreted.
const runnerIdentity=(script:string,examples:HuntExamples)=>digest(JSON.stringify({
  planVersion:1,script,image:process.env.PROOF_PR_WORKER_IMAGE??null,
  ...(examples.pricing.length||examples.booking.length?{examples}:{}),
}));
export const huntRunnerHash=async(examples?:HuntExamples)=>runnerIdentity(await huntScript(),examples??await huntExamples());

function bookingCase(kind:BookingKind,count:number):HuntInput {
  const names={
    race:count+' customers compete for the last seat',
    retry:count+' concurrent reservation retries use one key',
    rebook:'Book, cancel, rebook for another customer, then send '+count+' delayed cancellations',
    ownership:count+' other users try to cancel an occupied seat',
  };
  return {id:'hunt-'+kind+'-'+count,name:names[kind],kind,count};
}

function booking(seed:number,index:number):HuntInput {
  const count=2+(seed+Math.floor(index/4))%7;
  return bookingCase((['race','retry','rebook','ownership'] as const)[(index+seed)%4],count);
}

function pricingCase(kind:PricingKind,mills:number,quantity:number):HuntInput {
  const unit='$'+(mills/1000).toFixed(mills%10?3:2);
  const name=kind==='receipt'?'Display a receipt for '+unit:
    quantity+(quantity===1?' item':' items')+' at '+unit+' each'+(kind==='checkout'?', then print the receipt':'');
  return {id:'hunt-'+kind+'-'+mills+'-'+quantity,name,kind,mills,quantity};
}

function pricing(seed:number,index:number):HuntInput {
  // Use thousandths of a dollar so the oracle can round the extended price
  // in integers. Avoid ambiguous half-cent ties on fractional unit prices.
  const round=Math.floor(index/6),offset=(seed+round)%997;
  // Keep combined charges in the supported receipt range and reserve the
  // one-cent boundary for its own distinct checkout in every round.
  const cents=2+((seed*31+round*97)%999);
  const [kind,mills,quantity]=([
    ['checkout',cents*10,2+offset],
    ['receipt',(1+offset)*10,1],
    ['charge',cents*10,0],
    ['charge',0,1+offset],
    ['charge',cents*10+5,2+round*2],
    ['checkout',10,2+offset],
  ] as const)[(index+seed)%6];
  return pricingCase(kind,mills,quantity);
}

export function huntPlan(profileId:string,seed:number,budget:number,examples?:HuntExamples):HuntInput[]{
  if(!Number.isSafeInteger(seed)||seed<0||seed>0xffff_ffff||!Number.isSafeInteger(budget)||budget<1||budget>24)
    throw new Error('Choose a 32-bit seed and a budget of 1 to 24 scenarios.');
  const generate=profileId==='owned-booking'?booking:profileId==='owned-pricing'?pricing:undefined;
  if(!generate)throw new Error('Hunts support the owned pricing and booking repositories.');
  const synthetic=Array.from({length:budget},(_,index)=>generate(seed,index));
  if(!examples)return synthetic;
  const candidates=profileId==='owned-booking'?examples.booking:examples.pricing;
  const selected:HuntInput[]=[];
  // Rotate without replacement. Always reserve at least half the budget for
  // exploration, skipping generated cases that duplicate a selected example.
  for(let i=0;i<Math.min(candidates.length,Math.floor(budget/2));i++){
    const row=candidates[(seed+i)%candidates.length];
    const item='cents' in row?pricingCase('checkout',row.cents*10,row.quantity):bookingCase(row.kind,row.count);
    selected.push({...item,example:true});
  }
  const ids=new Set(selected.map(c=>c.id));
  return [...selected,...synthetic.filter(item=>!ids.has(item.id))].slice(0,budget);
}

const identity=({id,name,example}:HuntInput)=>({id,name,...(example?{example}:{})});
const incomplete=(input:HuntInput,detail='A worker could not supply complete evidence.'):HuntCase=>
  ({...identity(input),status:'inconclusive',detail});

function repliesMatch(kind:BookingKind,statuses:number[]){
  switch(kind){
    case 'race':return statuses.filter(v=>v===201).length===1&&statuses.every(v=>v===201||v===409);
    case 'retry':return statuses.every(v=>v===200||v===201);
    case 'ownership':return statuses.every(v=>v===403);
    case 'rebook':return statuses.every(v=>[200,404,409].includes(v));
  }
}

/** Only bounded observations become evidence. The worker cannot author a
 * repair prompt, assign different tests or change the expected prices. */
export function huntChecks(plan:HuntInput[],stdout:string):HuntCase[]{
  let rows;
  try{if(stdout.length<=32_000)rows=JSON.parse(stdout);}catch{}
  if(!Array.isArray(rows)||rows.length!==plan.length||plan.some((input,i)=>input.id!==rows[i]?.id))
    return plan.map(input=>incomplete(input));
  return plan.map((input,i):HuntCase=>{
    const row=rows[i];
    if(row.incomplete)return incomplete(input);
    if('mills' in input){
      if(Object.keys(row).length!==3||!(row.charge===null||Number.isFinite(row.charge))||
        !(row.label===null||typeof row.label==='string'&&/^USD -?\d{1,12}(?:\.\d{1,12})?$/.test(row.label)))return incomplete(input);
      const expected=Math.round(input.mills*input.quantity/10)/100;
      const receipt=input.kind!=='charge';
      const passed=row.charge===expected&&(!receipt||row.label==='USD '+expected);
      const detail='Expected $'+expected.toFixed(2)+', observed '+(row.charge??'an invalid charge')+'.'
        +(receipt?' Expected receipt USD '+expected+', observed '+(row.label??'an invalid amount')+'.':'');
      return {...identity(input),status:passed?'passed':'failed',detail};
    }
    if(Object.keys(row).length!==5||typeof row.valid!=='boolean'||!Number.isSafeInteger(row.active)||!Number.isSafeInteger(row.available)||
      !Array.isArray(row.statuses)||row.statuses.length!==input.count||
      !row.statuses.every((v:unknown)=>typeof v==='number'&&Number.isInteger(v)&&v>=100&&v<=599))return incomplete(input);
    const passed=row.valid&&row.active===1&&row.available===0&&repliesMatch(input.kind,row.statuses);
    const rule={race:'one winner',retry:'one shared booking',rebook:'the replacement booking to stay active',ownership:'all cancellations to be denied'}[input.kind];
    const detail='Expected '+rule+' and no free seats. Observed '+row.active+' active and '+row.available+' available. Replies '+row.statuses.join(', ')+'.'
      +(row.valid?'':' The active booking did not match the expected reservation.');
    return {...identity(input),status:passed?'passed':'failed',detail};
  });
}

/** The scheduler owns the execution lease. Each call to runPrSandbox creates
 * a separate offline worker from the same immutable source and test inputs. */
export async function runHunt(store:Store,project:ApprovedRepository,seed:number,budget:number,cancel:AbortSignal,
  expectedHash?:string,sandbox:(input:SandboxInput)=>Promise<SandboxResult>=runPrSandbox):Promise<HuntResult>{
  const {profile,summary}=project;
  const signal=AbortSignal.any([cancel,AbortSignal.timeout(Math.min(90_000,profile.budgets.wallTimeMs))]);
  signal.throwIfAborted();
  if(summary.execution==='sprites'||summary.revision!==profile.repository.revision||summary.id!==profile.id)
    throw new Error('Choose a pinned local repository for hunts.');
  const examples=await huntExamples(),script=await huntScript(),runnerHash=runnerIdentity(script,examples);
  const plan=huntPlan(profile.id,seed,budget,examples);
  if(expectedHash!==undefined&&expectedHash!==runnerHash)throw new Error('The hunt runner changed. Review its settings.');
  if(!isImmutablePrImage(process.env.PROOF_PR_WORKER_IMAGE))throw new Error('Configure an immutable PR worker image before running a hunt.');
  await recoverPrSandboxes(store);
  const root=await mkdtemp(join(tmpdir(),'fixduel-hunt-'));
  try{
    const snapshot=await snapshotRepository(profile,join(root,'source'),signal);
    // snapshotRepository initializes a fresh Git database for repairs. The
    // hunt has no use for it and sandbox inputs must exclude Git metadata.
    await rm(join(snapshot.root,'.git'),{recursive:true});
    const checksDirectory=join(root,'checks');
    await mkdir(checksDirectory);
    await writeFile(join(checksDirectory,'hunt.mjs'),script,{mode:0o600});
    const repeat=async()=>{
      signal.throwIfAborted();
      if(runnerIdentity(script,examples)!==runnerHash)throw new Error('The hunt worker image changed.');
      const result=await sandbox({workspace:snapshot.root,checksDirectory,seed,signal,command:{
        argv:['node','/checks/hunt.mjs','/tmp/work',JSON.stringify(plan)],timeoutMs:Math.min(30_000,profile.budgets.commandTimeMs),
      }});
      signal.throwIfAborted();
      return huntChecks(plan,result.code===0&&!result.timedOut?result.stdout:'');
    };
    const first=await repeat(),second=await repeat();
    if(await huntRunnerHash()!==runnerHash)throw new Error('The hunt runner changed during execution.');
    signal.throwIfAborted();
    const cases=first.map((item,i)=>item.status!==second[i].status||item.detail!==second[i].detail?
      incomplete(plan[i],'Independent worker results disagreed.'):item);
    const failure=cases.find(item=>item.status==='failed');
    const proposal=failure?'Reproduce the failure on '+snapshot.revision+' using seed '+seed+' and '+budget+' scenarios. '+
      failure.name+'. '+failure.detail+' Correct the failing behavior and preserve the passing cases.':undefined;
    return {seed,revision:snapshot.revision,runnerHash,cases,proposal,exampleCount:cases.filter(c=>c.example).length};
  }catch(error){
    if(error instanceof PrSandboxCleanupError)rememberPrSandboxCleanup(store,error);
    throw error;
  }finally{await rm(root,{recursive:true,force:true});}
}
