import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {fixtureRepository,twoFileDiff} from './helpers/repository';
import {Store} from '../src/core/store';
import {command} from '../src/core/process';
import {SpriteApi} from '../src/platform/sprites';
import {approvedRepositories} from '../src/repository/catalog';
import {configureMonitor,checkMonitors,monitorList} from '../src/repository/monitor';
import {executeRepositoryRun,assertRepositoryConfiguration} from '../src/repository/dashboard';
import {safeCommandEnv} from '../src/repository/profile';
import {scenarioRunner} from '../src/repository/qa';
import {digest} from '../src/core/policy';

// Only provisioning and transport are substituted. Each worker gets a separate
// filesystem, executes the real runner and leaves its files available for assertions.
class Workers extends SpriteApi {
  created:string[]=[];active=new Set<string>();commands:string[][]=[];
  failDelete=false;abort?:AbortController;
  constructor(public directory:string){super('test-only');}
  override async json(path:string,method?:string,body?:unknown){
    assert.equal(path,'/v1/sprites');assert.equal(method,'POST');
    assert.equal(this.active.size,0);
    const {name}=body as {name:string};
    assert.match(name,/^proof-[a-f0-9]+-repo-/);
    await mkdir(join(this.directory,name));this.created.push(name);this.active.add(name);
    return {name};
  }
  override async list(){return [...this.active];}
  override async call(path:string,method?:string){
    assert.equal(method,'DELETE');
    if(this.failDelete)throw new Error('Simulated deletion failure');
    assert.equal(this.active.delete(path.split('/').at(-1)!),true);
    return '';
  }
  override async exec(name:string,argv:string[],timeout?:number){
    assert.ok(this.active.has(name));this.commands.push(argv);
    this.abort?.abort();
    const cwd=join(this.directory,name);
    const env=safeCommandEnv(cwd);
    env.PATH=join(process.cwd(),'node_modules/.bin')+':'+env.PATH;
    const result=await command(argv[0],argv.slice(1),{cwd,timeout,env});
    if(result.code!==0)throw new Error(result.stderr);
    return {...result,exitCode:result.code};
  }
}
async function setup(){
  const f=await fixtureRepository(),store=new Store(join(f.root,'db')),api=new Workers(f.root);
  const prior=process.env.PROOF_REPOSITORY_PROFILES;
  const catalog=join(f.root,'catalog.json');process.env.PROOF_REPOSITORY_PROFILES=catalog;
  const register=async(execution?:string)=>{
    await writeFile(catalog,JSON.stringify([{name:'Receipts',profile:f.file,criteria:['Charge the exact total.'],execution}]));
    return (await approvedRepositories())[0];
  };
  async function start(){
    const entry=await register('sprites');
    const run=store.createRepository({title:'Broken checkout',report:'Incorrect price'},entry,undefined,['Private note only for the coordinator.']);
    store.approve(run.id,run.criteria);store.queue(run.id);return run.id;
  }
  const execute=(id:string,controller=new AbortController())=>executeRepositoryRun(id,store,controller,{
    dataDir:f.root,spriteApi:api,agent:async()=>({diff:twoFileDiff,summary:'Test repair',model:'fixture',tokens:25}),
  });
  return {...f,store,api,register,start,execute,close:async()=>{
    store.close();if(prior===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=prior;
    await f.cleanup();
  }};
}
test('switching execution invalidates a local approval and pauses monitoring, without starting a cloud worker',async()=>{
  const f=await setup();try{
    const local=await f.register();
    const run=f.store.createRepository({title:'Check',report:'Test price'},local);
    f.store.approve(run.id,run.criteria);
    await configureMonitor(f.store,local.summary.id,local.summary.configurationHash);
    const cloud=await f.register('sprites');
    assert.notEqual(cloud.summary.configurationHash,local.summary.configurationHash);
    await assert.rejects(assertRepositoryConfiguration(f.store.require(run.id)),/changed/);
    assert.equal((await monitorList(f.store))[0].state,'paused');
    await checkMonitors(f.store);assert.equal(f.store.all().length,1);
    await assert.rejects(configureMonitor(f.store,cloud.summary.id,cloud.summary.configurationHash),/local/i);
    await assert.rejects(f.register('invalid'),/execution/i);
  }finally{await f.close();}
});
test('Sprite profiles run the original, each candidate and each verification on five distinct workers',async()=>{
  const f=await setup();try{
    const id=await f.start();
    assert.equal(f.store.require(id).backend,'sprites');
    await f.execute(id);
    const result=f.store.require(id);
    assert.equal(result.status,'ready',result.error);
    assert.equal(result.baseline?.passed,false);
    assert.deepEqual(result.candidates.map(c=>c.status),['passed','passed']);
    assert.equal(f.api.created.length,5);assert.equal(new Set(f.api.created).size,5);
    assert.deepEqual(result.resources,f.api.created);assert.deepEqual(result.cleanupPending,[]);
    assert.equal(f.api.active.size,0);
    assert.ok(!JSON.stringify(f.api.commands).includes(f.root));
    for(const name of f.api.created){
      const root=join(f.root,name,'source');
      await assert.rejects(readFile(join(root,'.env.local')));
      await assert.rejects(readFile(join(root,'.git/config')));
      assert.ok((await readFile(join(root,'src/price.mjs'),'utf8')).includes('qty'));
    }
    assert.match(await readFile(join(f.repo,'src/price.mjs'),'utf8'),/qty \+ 1/);
  }finally{await f.close();}
});
test('a worker that modifies checked source cannot pass and there is no local fallback',async()=>{
  const f=await setup();try{
    await writeFile(join(f.suite,'accept.mjs'),"import fs from 'node:fs';fs.writeFileSync(process.argv[2]+'/src/price.mjs','changed'); console.log(JSON.stringify({checks:[{id:'a',passed:true,name:'test',detail:''}]}));");
    const id=await f.start();await f.execute(id);
    const run=f.store.require(id);assert.equal(run.status,'failed');assert.equal(run.reason,'inconclusive');
    assert.equal(f.api.created.length,1);assert.equal(f.api.active.size,0);
  }finally{await f.close();}
});
test('stopped cloud execution releases its active worker and cleanup failures are durable and block verification',async()=>{
  const f=await setup();try{
    const id=await f.start();
    const controller=new AbortController();f.api.abort=controller;
    await f.execute(id,controller);
    assert.equal(f.store.require(id).status,'cancelled');
    assert.equal(f.api.active.size,0);assert.equal(f.api.created.length,1);
    f.api.abort=undefined;f.api.failDelete=true;
    const second=await f.start();await f.execute(second);
    assert.equal(f.store.require(second).status,'failed');
    assert.deepEqual(f.store.require(second).cleanupPending,[f.api.created[1]]);
    assert.equal(f.api.created.length,2);
  }finally{await f.close();}
});
test('cloud replay runs the frozen suite and saved cases without generation',async()=>{
  const f=await setup();try{
    const registration=await f.register('sprites');
    const run=f.store.createRepository({title:'Replay',report:'Check price'},registration,{
      mode:'replay',tokens:0,runnerHash:digest(await scenarioRunner()),
      cases:[{id:'memory-1',name:'No overcharge',input:{kind:'charge',quantity:2,cents:1000}}],
    });
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);await f.execute(run.id);
    const value=f.store.require(run.id);
    assert.equal(value.status,'checked',value.error);
    assert.equal(value.repositoryReport?.generation,'none');
    assert.equal(value.baseline?.checks.at(-1)?.id,'memory-1');assert.equal(value.baseline?.checks.at(-1)?.passed,false);
    assert.equal(f.api.created.length,1);assert.equal(f.api.active.size,0);
  }finally{await f.close();}
});

test('a later approved cloud run clears only its confirmed leftover workers before provisioning',async()=>{
  const f=await setup();try{
    f.api.failDelete=true;
    const first=await f.start();await f.execute(first);
    const next=await f.start();await f.execute(next);
    assert.equal(f.store.require(next).status,'failed');
    assert.equal(f.api.created.length,1);
    f.api.failDelete=false;
    const retry=await f.start();await f.execute(retry);
    assert.deepEqual(f.store.require(first).cleanupPending,[]);
    assert.equal(f.store.require(retry).status,'ready');
    assert.equal(f.api.active.size,0);
  }finally{await f.close();}
});

test('a Sprite command transport outage blocks both strategies and cannot count as a reproduced CI failure',async()=>{
  const f=await setup();try{
    const entry=await f.register('sprites');
    const run=f.store.createRepository({title:'CI',report:'CI failed'},entry,{mode:'ci',tokens:0,runnerHash:digest(await scenarioRunner()),cases:[]});
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);
    const exec=f.api.exec.bind(f.api);
    f.api.exec=async(name,argv,timeout)=>{
      if(argv.includes('typecheck'))throw new Error('network offline');
      return exec(name,argv,timeout);
    };
    await f.execute(run.id);
    const result=f.store.require(run.id);
    assert.equal(result.reason,'inconclusive');
    assert.equal(result.repositoryReport?.tokens,0);
    assert.equal(f.api.created.length,2);assert.equal(f.api.active.size,0);
  }finally{await f.close();}
});

test('the owned pricing profile exercises all eight rules and TypeScript through the worker protocol',async()=>{
  const f=await setup();try{
    const {preparePricingProfile}=await import('../src/repository/pricing-profile');
    const {scriptedDemoAgent}=await import('../src/repository/demo');
    const {profile}=await preparePricingProfile(join(f.root,'pricing'));
    await writeFile(process.env.PROOF_REPOSITORY_PROFILES!,JSON.stringify([{name:'Pricing',profile,execution:'sprites',criteria:['Correct totals']}]));
    const [registration]=await approvedRepositories();
    const run=f.store.createRepository({title:'Pricing',report:'Cart overcharge'},registration);
    f.store.approve(run.id,run.criteria);f.store.queue(run.id);
    await executeRepositoryRun(run.id,f.store,new AbortController(),{dataDir:f.root,agent:scriptedDemoAgent,spriteApi:f.api});
    const result=f.store.require(run.id);
    assert.equal(result.status,'ready',result.error);
    assert.equal(result.baseline?.checks.filter(c=>!c.passed).length,7);
    for(const c of result.repositoryReport!.candidates){
      const attempt=c.attempts.at(-1)!;
      assert.equal(attempt.verification?.checks.length,8);
      assert.equal(attempt.verification?.passed,true);
      assert.deepEqual(attempt.verificationChecks?.map(c=>c.code),[0,0,0]);
    }
    assert.equal(f.api.created.length,5);
  }finally{await f.close();}
});

test('a repository worker whose create response is lost stays recorded until its deletion is confirmed',async()=>{
  for(const failDelete of [false,true]){
    const f=await setup();try{
      const id=await f.start(),json=f.api.json.bind(f.api);
      f.api.failDelete=failDelete;
      f.api.json=async(...args)=>{await json(...args);throw new Error('socket closed');};
      await f.execute(id);
      const run=f.store.require(id);
      assert.equal(run.status,'failed');assert.equal(f.api.created.length,1);assert.deepEqual(run.resources,f.api.created);
      assert.deepEqual(run.cleanupPending,failDelete?f.api.created:[]);assert.equal(f.api.active.size,failDelete?1:0);
    }finally{await f.close();}
  }
});
async function runWithNotes(notes:string){
  const f=await setup();try{
    await writeFile(join(f.repo,'NOTES.md'),notes);
    await command('git',['-C',f.repo,'add','NOTES.md']);
    await command('git',['-C',f.repo,'-c','user.name=Proof','-c','user.email=proof@example.invalid','commit','-qm','Notes']);
    f.profile.repository.revision=(await command('git',['-C',f.repo,'rev-parse','HEAD'])).stdout.trim();
    await writeFile(f.file,JSON.stringify(f.profile));
    const id=await f.start();await f.execute(id);
    return {run:f.store.require(id),created:f.api.created.length};
  }finally{await f.close();}
}
test('ordinary text about tokens and locales does not block a Sprite run',async()=>{
  const {run}=await runWithNotes('Send a Bearer token in the header. Locales: sk-SK, en-GB. Class sk-chasing-dot-before.\n');
  assert.equal(run.status,'ready',run.error);
});
test('a realistic credential still blocks the upload and names its file',async()=>{
  for(const secret of ['ghp_'+'aB3'.repeat(12),'sk-proj-'+'aB3_'.repeat(10),'Authorization: Bearer '+'eyJhbGciOiJIUzI1NiJ9.'+'aB3'.repeat(10)]){
    const {run,created}=await runWithNotes('value = '+secret+'\n');
    assert.equal(run.status,'failed');assert.match(run.error||'',/credential.*NOTES\.md/i);assert.ok(!run.error!.includes(secret));assert.equal(created,0);
  }
});
