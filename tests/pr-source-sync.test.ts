import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {fixtureRepository} from './helpers/repository';
import {command} from '../src/core/process';
import type {ApprovedRepository} from '../src/repository/catalog';
import {ensurePrCommits,type PrSourceTransport} from '../src/repository/pr-source-sync';

async function fixture(t:TestContext){
  const f=await fixtureRepository();t.after(f.cleanup);
  const project={profile:f.profile,summary:{id:f.profile.id,github:{repo:'owner/project',base:'main'}}} as ApprovedRepository;
  return {...f,project};
}

test('existing immutable local commits require no network and leave worktree and branches intact',async t=>{
  const f=await fixture(t),beforeStatus=await command('git',['-C',f.repo,'status','--porcelain']),beforeRefs=await command('git',['-C',f.repo,'show-ref']);
  let inspections=0;
  const transport:PrSourceTransport=async(binary,args,options)=>{
    assert.ok(!args.includes('fetch'),'Existing objects must never trigger a fetch.');
    assert.ok(args.includes('cat-file'));inspections++;
    return command(binary,args,options);
  };
  await ensurePrCommits(f.project,f.profile.repository.revision,f.profile.repository.revision,new AbortController().signal,transport);
  assert.ok(inspections>=1);
  assert.equal((await command('git',['-C',f.repo,'status','--porcelain'])).stdout,beforeStatus.stdout);
  assert.equal((await command('git',['-C',f.repo,'show-ref'])).stdout,beforeRefs.stdout);
});

test('missing objects are fetched only by SHA from the registered GitHub URL with an allowlisted environment',async t=>{
  const f=await fixture(t),base=f.profile.repository.revision,head='b'.repeat(40),existing=new Set([base]);
  const secrets=['OPENAI_API_KEY','GITHUB_TOKEN','PROOF_OWNER_TOKEN','SPRITE_TOKEN','CODEX_HOME','GIT_CONFIG_COUNT','DOCKER_HOST'];
  const previous=secrets.map(key=>process.env[key]);
  for(const name of secrets)process.env[name]='sentinel-never-forwarded';
  t.after(()=>secrets.forEach((name,i)=>{if(previous[i]===undefined)delete process.env[name];else process.env[name]=previous[i];}));
  let fetched=0,verifiedAfterFetch=0;
  const transport:PrSourceTransport=async(binary,args,options)=>{
    assert.equal(binary,'git');assert.ok(options?.env);
    for(const key of secrets)assert.equal(Object.hasOwn(options.env,key),false,key);
    assert.equal(options.env.GIT_TERMINAL_PROMPT,'0');assert.equal(options.env.GCM_INTERACTIVE,'Never');
    assert.equal(options.env.GIT_CONFIG_NOSYSTEM,'1');assert.equal(options.env.HOME,process.env.HOME);
    assert.ok(args.includes('core.hooksPath=/dev/null'));assert.ok(args.includes('core.fsmonitor=false'));assert.ok(args.includes('credential.interactive=false'));
    assert.equal(args[args.indexOf('-C')+1],f.repo);
    if(args.includes('fetch')){
      fetched++;
      assert.deepEqual(args.slice(args.indexOf('fetch')+1),['--no-tags','--recurse-submodules=no','--no-write-fetch-head','--no-auto-maintenance','--no-prune','--refmap=','--','https://github.com/owner/project.git',head]);
      existing.add(head);return {code:0,stdout:'',stderr:''};
    }
    assert.ok(args.includes('cat-file'));assert.ok(args.includes('--no-lazy-fetch'));
    if(fetched)verifiedAfterFetch++;
    const id=args.at(-1)!.replace(/\^\{commit\}$/,'');
    return {code:existing.has(id)?0:128,stdout:'',stderr:''};
  };
  await ensurePrCommits(f.project,base,head,new AbortController().signal,transport);
  assert.equal(fetched,1);assert.equal(verifiedAfterFetch,2);
});

test('mutable refs and unsafe GitHub destinations are rejected before Git runs',async t=>{
  const f=await fixture(t),commit=f.profile.repository.revision;
  let calls=0;const transport:PrSourceTransport=async()=>{calls++;return {code:0,stdout:'',stderr:''};};
  for(const ref of ['main','HEAD',commit.slice(0,12),'a'.repeat(41),'--upload-pack=evil','a'.repeat(40)+'\n']){
    await assert.rejects(ensurePrCommits(f.project,ref,commit,new AbortController().signal,transport),/immutable|commit/i);
  }
  for(const repo of ['https://github.com/owner/project','owner/project?access=secret','owner/../project','owner/project/extra','-owner/project','owner/.git','']){
    const project={...f.project,summary:{...f.project.summary,github:{repo,base:'main'}}};
    await assert.rejects(ensurePrCommits(project,commit,commit,new AbortController().signal,transport),/registered|repository/i);
  }
  const unregistered={...f.project,summary:{...f.project.summary,github:undefined}};
  await assert.rejects(ensurePrCommits(unregistered,commit,commit,new AbortController().signal,transport),/registered|repository/i);
  assert.equal(calls,0);
});

test('fetch and transport failures retain generic errors without provider output or private paths',async t=>{
  const f=await fixture(t),base='a'.repeat(40),head='b'.repeat(40);
  for(const stage of ['fetch-fails','missing-after-fetch','throws'] as const){
    let fetched=0;
    const transport:PrSourceTransport=async(_binary,args)=>{
      if(stage==='throws')throw new Error('private /Users/secret/project token=do-not-retain');
      if(args.includes('fetch')){fetched++;return {code:stage==='fetch-fails'?128:0,stdout:'',stderr:'private /Users/secret/project token=do-not-retain'};}
      return {code:128,stdout:'',stderr:'private /Users/secret/project token=do-not-retain'};
    };
    await assert.rejects(ensurePrCommits(f.project,base,head,new AbortController().signal,transport),error=>{
      const message=(error as Error).message;
      assert.match(message,/synchroniz|unavailable/i);assert.ok(!message.includes('/Users/'));assert.ok(!message.includes('do-not-retain'));return true;
    });
    if(stage!=='throws')assert.equal(fetched,1);
  }
});

test('both missing immutable objects are requested once and cancellation never starts Git',async t=>{
  const f=await fixture(t),base='a'.repeat(64),head='b'.repeat(64);let fetched=false,calls=0;
  const transport:PrSourceTransport=async(_binary,args)=>{
    calls++;
    if(args.includes('fetch')){assert.deepEqual(args.slice(-2),[base,head]);fetched=true;return {code:0,stdout:'',stderr:''};}
    return {code:fetched?0:128,stdout:'',stderr:''};
  };
  await ensurePrCommits(f.project,base,head,new AbortController().signal,transport);
  const before=calls,controller=new AbortController();controller.abort();
  await assert.rejects(ensurePrCommits(f.project,base,head,controller.signal,transport),/cancel|abort/i);
  assert.equal(calls,before);
});
