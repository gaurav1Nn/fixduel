import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
import {Store} from '../src/core/store';
import {approvedRepositories} from '../src/repository/catalog';
import {executeRepositoryRun} from '../src/repository/dashboard';
import {claudeAccess,claudeEnvironment,knownClaudeAccess,parseClaudeProposal} from '../src/repository/claude';
import {repairersFor,writersOf,type Duel} from '../src/repository/repairers';
import {POST as createRun} from '../src/app/api/runs/route';
import {publicRun} from '../src/core/public-view';
import {safeCommandEnv} from '../src/repository/profile';

const explanation={cause:'Quantity counts one extra item.',changes:'Multiply by the requested quantity.',limitations:[]};
const usage={inputTokens:10,outputTokens:20,cacheReadInputTokens:30,cacheCreationInputTokens:40};
const reply=(value:object={})=>JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output:{summary:'Fix totals',diff:twoFileDiff,explanation},modelUsage:{'claude-test':usage},...value});

/** Stand-ins for both command line tools. They save what they were given and never reach a network. */
async function setup(claude:{signedIn?:boolean;reply?:string;code?:number}={}){
  const f=await fixtureRepository(),names=['PROOF_REPOSITORY_PROFILES','CLAUDE_BIN','CODEX_BIN','ANTHROPIC_API_KEY','CLAUDE_CODE_OAUTH_TOKEN','PROOF_CLAUDE_MODEL','PROOF_OWNER_TOKEN'] as const;
  const previous=names.map(name=>process.env[name]);for(const name of names)delete process.env[name];
  const claudeCalls=join(f.root,'claude.jsonl'),codexCalls=join(f.root,'codex.jsonl');
  await writeFile(claudeCalls,'');await writeFile(codexCalls,'');
  const start=`#!${process.execPath}\nconst fs=require('node:fs');const args=process.argv.slice(2);`;
  process.env.CLAUDE_BIN=join(f.root,'claude');process.env.CODEX_BIN=join(f.root,'codex');
  await writeFile(process.env.CLAUDE_BIN,start+`if(args[0]==='auth'){console.log(JSON.stringify({loggedIn:${claude.signedIn??true}}));process.exit(0);}
const input=fs.readFileSync(0,'utf8');fs.appendFileSync(${JSON.stringify(claudeCalls)},JSON.stringify({args,input,cwd:process.cwd(),env:Object.keys(process.env)})+'\\n');
process.stdout.write(${JSON.stringify(claude.reply??reply())});process.exitCode=${claude.code??0};`,{mode:0o755});
  await writeFile(process.env.CODEX_BIN,start+`const input=fs.readFileSync(0,'utf8');fs.appendFileSync(${JSON.stringify(codexCalls)},JSON.stringify({args,input,env:Object.keys(process.env)})+'\\n');
fs.writeFileSync(args[args.indexOf('--output-last-message')+1],${JSON.stringify(JSON.stringify({summary:'Fix totals',diff:twoFileDiff,explanation}))});
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:5,output_tokens:6}}));`,{mode:0o755});
  process.env.PROOF_REPOSITORY_PROFILES=join(f.root,'catalog.json');
  await writeFile(process.env.PROOF_REPOSITORY_PROFILES,JSON.stringify([{name:'Owned pricing app',profile:f.file,criteria:['Two $10 items cost $20.']}]));
  const store=new Store(join(f.root,'duel.sqlite'));
  const calls=async(file:string)=>(await readFile(file,'utf8')).split('\n').filter(Boolean).map(line=>JSON.parse(line));
  return {...f,store,claude:()=>calls(claudeCalls),codex:()=>calls(codexCalls),
    duel:async(duel?:Duel)=>{
      const [registration]=await approvedRepositories();
      const run=store.createRepository({title:'Repair totals',report:'Two items cost too much.'},registration,undefined,undefined,undefined,duel&&repairersFor(duel));
      store.approve(run.id,run.criteria);store.queue(run.id);
      await executeRepositoryRun(run.id,store,new AbortController(),{dataDir:join(f.root,'data')});
      return store.require(run.id);
    },
    close:async()=>{store.close();names.forEach((name,i)=>{if(previous[i]===undefined)delete process.env[name];else process.env[name]=previous[i];});await f.cleanup();}};
}

test('Claude writes Fix A and Codex writes Fix B from the same brief, and both face the same checks',async()=>{
  const f=await setup();try{
    const run=await f.duel('claude-codex');
    assert.equal(run.status,'ready',run.error);
    assert.deepEqual(run.candidates.map(c=>c.model),['Claude · claude-test','Codex · authenticated subscription']);
    assert.deepEqual(run.candidates.map(c=>c.tokens),[100,11]);
    assert.equal(run.repositoryReport?.tokens,111);assert.equal(run.repositoryReport?.generation,'claude-codex');
    assert.ok(run.repositoryReport?.candidates.every(c=>c.attempts[0].verification?.passed));
    const [claude]=await f.claude(),[codex]=await f.codex();
    assert.equal((await f.claude()).length,1);assert.equal((await f.codex()).length,1);
    const brief=(text:string)=>text.split('\n').filter(line=>!line.startsWith('Strategy: '));
    assert.deepEqual(brief(claude.input),brief(codex.input));
    assert.deepEqual(publicRun(run).repairers,{a:'claude',b:'codex'});
  }finally{await f.close();}
});

test('a duel without a choice still uses Codex for both fixes, and Claude can write both',async()=>{
  const f=await setup();try{
    const codex=await f.duel();
    assert.equal(codex.repairers,undefined);assert.equal(writersOf(codex),'Codex');assert.equal(codex.repositoryReport?.generation,'codex');
    assert.equal((await f.codex()).length,2);assert.equal((await f.claude()).length,0);
    const claude=await f.duel('claude');
    assert.equal(claude.status,'ready',claude.error);assert.equal(claude.repositoryReport?.generation,'claude');
    assert.equal((await f.codex()).length,2);assert.equal((await f.claude()).length,2);
  }finally{await f.close();}
});

test('Claude gets only reading tools in the disposable copy',async()=>{
  const f=await setup();try{
    await f.duel('claude-codex');const [{args,cwd}]=await f.claude();
    assert.equal(args[args.indexOf('--tools')+1],'Read,Grep,Glob');
    for(const flag of ['--restricted','--safe-mode','--strict-mcp-config','--no-session-persistence'])assert.ok(args.includes(flag),flag);
    assert.equal(args[args.indexOf('--permission-mode')+1],'dontAsk');assert.ok(!args.some((a:string)=>/skip-permissions|bypass/i.test(a)));
    assert.ok(!cwd.endsWith('/repo'));assert.ok(!args.includes('--model'));
    process.env.PROOF_CLAUDE_MODEL='opus';await f.duel('claude-codex');
    const second=(await f.claude())[1].args;assert.equal(second[second.indexOf('--model')+1],'opus');
  }finally{await f.close();}
});

test('the Anthropic key reaches Claude and nothing else',async()=>{
  const f=await setup();try{
    process.env.ANTHROPIC_API_KEY='sk-ant-test';process.env.PROOF_OWNER_TOKEN='owner';
    await f.duel('claude-codex');
    const [claude]=await f.claude(),[codex]=await f.codex();
    assert.ok(claude.env.includes('ANTHROPIC_API_KEY'));assert.ok(!claude.env.includes('PROOF_OWNER_TOKEN'));
    assert.ok(!codex.env.includes('ANTHROPIC_API_KEY'));
    assert.equal(claudeEnvironment().ANTHROPIC_API_KEY,'sk-ant-test');
    for(const key of ['ANTHROPIC_API_KEY','CLAUDE_CODE_OAUTH_TOKEN'])assert.equal(safeCommandEnv('/tmp')[key],undefined);
  }finally{await f.close();}
});

test('when Claude fails, the Codex fix can still be reviewed',async()=>{
  const f=await setup({code:1,reply:JSON.stringify({type:'result',subtype:'success',is_error:true,result:'secret detail'})});try{
    const run=await f.duel('claude-codex');
    assert.equal(run.status,'ready',run.error);assert.equal(run.selectedCandidate,'b');
    assert.equal(run.candidates[0].status,'error');assert.match(run.candidates[0].error!,/Claude could not complete/);
    assert.ok(!JSON.stringify(run).includes('secret detail'));
    assert.equal(run.repositoryReport?.usageKnown,false);
  }finally{await f.close();}
});

test('Claude proposals need a valid patch and reported token usage',()=>{
  const helper={...usage,outputTokens:1};
  const proposal=parseClaudeProposal(reply({modelUsage:{'small-helper':helper,'claude-main':usage}}));
  assert.equal(proposal.tokens,181);assert.equal(proposal.model,'Claude · claude-main');assert.equal(proposal.diff,twoFileDiff);
  assert.throws(()=>parseClaudeProposal('not json'),/unreadable/);
  assert.throws(()=>parseClaudeProposal(reply({is_error:true})),/could not complete/);
  assert.throws(()=>parseClaudeProposal(reply({subtype:'error_max_turns'})),/could not complete/);
  assert.throws(()=>parseClaudeProposal(reply({structured_output:{summary:'Fix',diff:''}})),/invalid repository proposal/);
  for(const modelUsage of [undefined,{},{m:{}},{m:{...usage,inputTokens:-1}}])assert.throws(()=>parseClaudeProposal(reply({modelUsage})),/usage is unavailable/);
});

test('a duel can choose Claude only when it is signed in and the repository is approved',async()=>{
  const f=await setup({signedIn:false}),global=globalThis as unknown as {proofStore?:Store},before=global.proofStore;
  global.proofStore=f.store;process.env.PROOF_OWNER_TOKEN='owner-token';
  const post=async(value:object)=>{const r=await createRun(new Request('https://demo.example/api/runs',{method:'POST',headers:{authorization:'Bearer owner-token'},body:JSON.stringify(value)}));return {status:r.status,body:await r.json()};};
  const base={profileId:f.profile.id,title:'Fix',report:'Two items overcharge.'};
  try{
    assert.equal(await claudeAccess(),false);
    const denied=await post({...base,duel:'claude-codex'});assert.equal(denied.status,400);assert.match(denied.body.error,/claude auth login/);
    assert.equal(f.store.all().length,0);
    assert.equal((await post({...base,duel:'gpt'})).status,400);assert.equal((await post({...base,duel:{a:'claude'}})).status,400);
    assert.equal((await post({title:'Fix',report:'Bug',fixture:'booking',duel:'claude'})).status,400);
    assert.equal((await post({...base,qa:'replay',duel:'claude'})).status,400);
    await writeFile(process.env.CLAUDE_BIN!,(await readFile(process.env.CLAUDE_BIN!,'utf8')).replace('loggedIn:false','loggedIn:true'));
    assert.equal(await claudeAccess(),'account');process.env.ANTHROPIC_API_KEY='sk-ant-test';assert.equal(await claudeAccess(),'api-key');
    // A page load reuses the last answer, and returns it at once while a stale one is rechecked.
    assert.equal(knownClaudeAccess(),'api-key');delete process.env.ANTHROPIC_API_KEY;
    assert.equal(knownClaudeAccess(0),'api-key');
    const allowed=await post({...base,duel:'claude-codex'});assert.equal(allowed.status,201);assert.deepEqual(allowed.body.repairers,{a:'claude',b:'codex'});
    process.env.CLAUDE_BIN=join(f.root,'missing');assert.equal(await claudeAccess(),false);
  }finally{if(before)global.proofStore=before;else delete global.proofStore;await f.close();}
});
