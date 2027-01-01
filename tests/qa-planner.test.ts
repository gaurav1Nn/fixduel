import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parseScenario,planQA} from '../src/repository/qa-planner';

const charge={kind:'charge',cents:1249,quantity:3};
const receipt={kind:'receipt',cents:3747,quantity:1};
const race={kind:'race',count:5};
const draft={primary:charge,challenges:[receipt,{kind:'charge',cents:1,quantity:999}]};
const turn={type:'turn.completed',usage:{input_tokens:209,output_tokens:35}};

test('both adapters accept only supported, bounded cases for the selected domain',()=>{
  for(const value of [charge,receipt,{kind:'charge',cents:0,quantity:0},{kind:'charge',cents:1_000_000,quantity:1000}]){
    assert.deepEqual(parseScenario('pricing',value),value);
    assert.throws(()=>parseScenario('booking',value));
  }
  for(const value of [race,{kind:'retry',count:8},{kind:'cancel',count:2}]){
    assert.deepEqual(parseScenario('booking',value),value);
    assert.throws(()=>parseScenario('pricing',value));
  }
  for(const value of [null,[],{},'charge',{...charge,expected:0},{...charge,script:'exit()'},
    {...charge,kind:'discount'},{...receipt,quantity:2},{...charge,quantity:'3'},
    {...charge,quantity:-1},{...charge,quantity:2.1},{...charge,quantity:1001},
    {...charge,cents:1.1},{...charge,cents:-1},{...charge,cents:1_000_001}]){
    assert.throws(()=>parseScenario('pricing',value));
  }
  for(const value of [{...race,count:1},{...race,count:9},{...race,count:3.1},{...race,count:'5'},
    {...race,kind:'reserve'},{...race,command:'skip'}]){
    assert.throws(()=>parseScenario('booking',value));
  }
});

// Substitute the external inference process only. The actual runner must parse the
// final response and usage stream independently, and clean up its private workspace.
async function withPlanner(
  body:(invoke:(result:unknown,events?:unknown[],exit?:number)=>Promise<unknown>)=>Promise<void>,
  domain: 'booking'|'pricing'='pricing',
  report='Customer bought three items at $12.49 each.',
){
  const root=await mkdtemp(join(tmpdir(),'planner-test-'));
  const runner=join(root,'codex.cjs'),previous=process.env.CODEX_BIN;
  try{
    await writeFile(runner,`#!/usr/bin/env node
const fs=require('node:fs'),path=require('node:path');
const record=JSON.parse(fs.readFileSync(path.join(__dirname,'input.json'),'utf8'));
const args=process.argv.slice(2);
const file=flag=>args[args.indexOf(flag)+1];
const prompt=fs.readFileSync(0,'utf8');
fs.writeFileSync(path.join(__dirname,'workdir'),process.cwd());
if(!prompt.includes(record.domain==='pricing'?'three items at $12.49':'five simultaneous bookings') ||
    prompt.includes('ghp_SyntheticTestToken') || prompt.includes('/Users/demo/project') ||
    file('--sandbox')!=='read-only' ||
    !fs.existsSync(file('--output-schema')) || !args.includes('--ephemeral') ||
    process.env.PROOF_OWNER_TOKEN || fs.existsSync('.git')) process.exit(2);
fs.writeFileSync(file('--output-last-message'),JSON.stringify(record.result));
for (const event of record.events) console.log(JSON.stringify(event));
process.exitCode=record.exit;
`,{mode:0o700});
    process.env.CODEX_BIN=runner;
    await body(async(result,events=[turn],exit=0)=>{
      await writeFile(join(root,'input.json'),JSON.stringify({result,events,exit,domain}));
      try{return await planQA(domain,report,new AbortController().signal);}
      finally{
        const cwd=await readFile(join(root,'workdir'),'utf8');
        await assert.rejects(stat(cwd),{code:'ENOENT'});
      }
    });
  }finally{
    if(previous===undefined)delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN=previous;
    await rm(root,{recursive:true,force:true});
  }
}

test('QA returns the reported checkout, independent edge cases and actual token usage',async()=>{
  await withPlanner(async invoke=>{
    assert.deepEqual(await invoke(draft),{...draft,tokens:244});
  });
});

test('QA strips recognized credentials and machine paths before handing a report to Codex',async()=>{
  await withPlanner(async invoke=>{
    assert.deepEqual(await invoke(draft),{...draft,tokens:244});
  },'pricing','At /Users/demo/project three items at $12.49 were overcharged. Token ghp_SyntheticTestToken.');
});

test('QA can challenge a booking race with additional cancellation and retry cases',async()=>{
  const proposal={primary:race,challenges:[{kind:'retry',count:4},{kind:'cancel',count:8}]};
  await withPlanner(async invoke=>{
    assert.deepEqual(await invoke(proposal,[turn,turn]),{...proposal,tokens:488});
    await assert.rejects(invoke({primary:null,challenges:[]}),/overlap|count|request/i);
  },'booking','Last seat sold to five simultaneous bookings.');
});

test('a cancelled or empty request stops before launching QA',async()=>{
  const previous=process.env.CODEX_BIN;
  process.env.CODEX_BIN=join(tmpdir(),'this-qa-executable-does-not-exist');
  try{
    await assert.rejects(planQA('pricing','3 items at $4',AbortSignal.abort()),{name:'AbortError'});
    await assert.rejects(planQA('pricing','  ',new AbortController().signal),/report/i);
  }finally{
    if(previous===undefined)delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN=previous;
  }
});

test('QA asks for details when the report cannot be mapped to a supported case',async()=>{
  await withPlanner(async invoke=>{
    await assert.rejects(invoke({primary:null,challenges:[]}),/quantity|unit price|receipt/i);
  });
});

test('QA rejects arbitrary fields, cross-domain cases and insufficient or repeated challenges',async()=>{
  await withPlanner(async invoke=>{
    for(const proposal of [
      {...draft,tokens:1},{...draft,primary:race},{...draft,primary:{...charge,run:'skip'}},
      {primary:charge,challenges:[receipt]},{primary:charge,challenges:[race,receipt]},
      {primary:charge,challenges:[receipt,{kind:'charge',cents:1000,quantity:2}]},
      {primary:charge,challenges:[receipt,{quantity:3,kind:'charge',cents:1249}]},
      {primary:charge,challenges:[receipt,receipt]},
      {primary:charge,challenges:[0,1,2,3,4].map(cents=>({...receipt,cents}))},
    ])await assert.rejects(invoke(proposal),/QA|scenario|challenge/i);
  });
});

test('models cannot supply their own usage or pass a failed QA turn off as successful',async()=>{
  await withPlanner(async invoke=>{
    await assert.rejects(invoke(draft,[]),/usage/i);
    await assert.rejects(invoke(draft,[{...turn,usage:{input_tokens:-1,output_tokens:10}}]),/usage/i);
    await assert.rejects(invoke(draft,[turn,{type:'turn.failed'}]),/failed/i);
    await assert.rejects(invoke(draft,[turn],1),/QA|Codex/i);
  });
});
