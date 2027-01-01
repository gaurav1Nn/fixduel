import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/core/store';
import {command} from '../src/core/process';
import {requireApprovedRepository} from '../src/repository/catalog';
import {executeRepositoryRun} from '../src/repository/dashboard';
import {scriptedDemoAgent} from '../src/repository/demo';
import {preparePricingProfile} from '../src/repository/pricing-profile';
import {prepareQA} from '../src/repository/qa';
import {bugPatterns,checkBranch,checkPull,commentFor,dismissWarning,mutePattern,openWarnings,pollPulls,postComment,recentChecks,similarity,watchPulls,watchState} from '../src/repository/bug-patterns';
import {GET,POST} from '../src/app/api/repositories/patterns/route';
import {digest} from '../src/core/policy';
import {importSkill,approveSkill} from '../src/repository/skill-library';
import {reviewPage,saveReviewPolicy} from '../src/repository/pr-review';

const extraItem='export const total = (price, qty) => price * (qty + 1);\n';
// One genuine verified repair, then the approved commit advances to the repaired source.
async function setup(t:TestContext,advance=true){
  const root=await mkdtemp(join(tmpdir(),'fixduel-patterns-')),store=new Store(join(root,'state.sqlite'));
  const scope=globalThis as {proofStore?:Store},old=scope.proofStore;
  const names=['PROOF_REPOSITORY_PROFILES','PROOF_OWNER_TOKEN','PROOF_ORIGIN'] as const,values=names.map(n=>process.env[n]);
  t.after(async()=>{
    scope.proofStore=old;store.close();
    names.forEach((n,i)=>{if(values[i]===undefined)delete process.env[n];else process.env[n]=values[i];});
    await rm(root,{recursive:true,force:true});
  });
  const {profile,source}=await preparePricingProfile(join(root,'pricing'));
  const catalog=join(root,'catalog.json');
  process.env.PROOF_REPOSITORY_PROFILES=catalog;process.env.PROOF_OWNER_TOKEN='patterns-owner-secret';process.env.PROOF_ORIGIN='https://example.org';
  scope.proofStore=store;
  await writeFile(catalog,JSON.stringify([{name:'Pricing',profile,criteria:['Correct totals'],github:{repo:'owner/pricing',base:'main'}}]));
  const git=async(...args:string[])=>{
    const r=await command('git',['-C',source,'-c','user.name=Proof','-c','user.email=proof@example.invalid',...args]);
    assert.equal(r.code,0,r.stderr);return r.stdout.trim();
  };
  const main=await git('rev-parse','--abbrev-ref','HEAD');
  let registration=await requireApprovedRepository('owned-pricing');
  const report='3 items at $12.49 each cost $49.96.';
  const run=store.createRepository({title:'Overcharge',report},registration,await prepareQA(store,registration,'quick',report,new AbortController().signal));
  store.approve(run.id,run.criteria);store.queue(run.id);
  await executeRepositoryRun(run.id,store,new AbortController(),{dataDir:root,agent:scriptedDemoAgent});
  const fixed=store.require(run.id);assert.equal(fixed.status,'ready',fixed.error);
  for(const file of fixed.candidates[0].files)await writeFile(join(source,file.path),file.content);
  if(advance)await git('commit','-qam','Repair totals');else await git('checkout','-q','.');
  const saved=JSON.parse(await readFile(profile,'utf8'));saved.repository.revision=await git('rev-parse','HEAD');
  await writeFile(profile,JSON.stringify(saved));
  registration=await requireApprovedRepository('owned-pricing');
  const branch=async(name:string,files:Record<string,string>)=>{
    await git('checkout','-q','-b',name,main);
    for(const [path,content] of Object.entries(files))await writeFile(join(source,path),content);
    await git('add','.');await git('commit','-qm',name);const head=await git('rev-parse','HEAD');await git('checkout','-q',main);return head;
  };
  // Serves the pull request from the real local commit through the GitHub response shapes.
  const client=(head:string,change:{fork?:boolean;mergeBase?:string}={})=>{
    const posted:string[]=[],calls:string[]=[];let current=head;
    return {posted,calls,advance:(sha:string)=>{current=sha;},async request(path:string,method='GET',data?:unknown){
      calls.push(method+' '+path);
      if(method==='POST'){assert.equal(path,'/repos/owner/pricing/issues/7/comments');posted.push((data as {body:string}).body);return {html_url:'https://github.com/owner/pricing/pull/7#issuecomment-1'};}
      if(path==='/repos/owner/pricing/pulls/7')return {number:7,state:'open',title:'New totals @team',html_url:'https://github.com/owner/pricing/pull/7',head:{sha:current,repo:{full_name:change.fork?'stranger/pricing':'owner/pricing'}}};
      const base=registration.summary.revision;
      if(path===`/repos/owner/pricing/compare/${base}...${head}`){
        const names=(await git('diff','--name-status','--no-renames',base,head)).split('\n').map(l=>l.split('\t'));
        return {merge_base_commit:{sha:change.mergeBase??base},files:await Promise.all(names.map(async([s,filename])=>({
          filename,status:s==='A'?'added':s==='D'?'removed':'modified',patch:(await git('diff','-U3',base,head,'--',filename)).replace(/^[\s\S]*?(?=@@)/,''),
        })))};
      }
      const content=path.match(/^\/repos\/owner\/pricing\/contents\/(.+)\?ref=(\w+)$/);
      if(content)return {type:'file',encoding:'base64',content:Buffer.from(await git('show',content[2]+':'+content[1])+'\n').toString('base64')};
      throw new Error('Unexpected request '+path);
    }};
  };
  // Verify another reported input against the original defect. Restore the exact
  // approved revision before polling so only the learned cases have changed.
  const learn=async(report:string)=>{
    await writeFile(profile,JSON.stringify(fixed.repositoryProfile));
    try{
      const original=await requireApprovedRepository('owned-pricing');
      const next=store.createRepository({title:'Another report',report},original,await prepareQA(store,original,'quick',report,signal()));
      store.approve(next.id,next.criteria);store.queue(next.id);
      await executeRepositoryRun(next.id,store,new AbortController(),{dataDir:root,agent:scriptedDemoAgent});
      const verified=store.require(next.id);
      assert.equal(verified.status,'ready',verified.error);
      return verified.id;
    }finally{await writeFile(profile,JSON.stringify(saved));}
  };
  return {root,store,registration,run:fixed,branch,client,source,learn};
}
const signal=()=>new AbortController().signal;

test('similar code is recognised by structure, not by variable names',()=>{
  const bug='export const total = (price, qty) => price * (qty + 1);';
  assert.ok(similarity(bug,'export const shipping = (rate, boxes) => rate * (boxes + 1);')>0.9);
  assert.ok(similarity(bug,'export const total = (price, qty) => price * qty;')<0.9);
  assert.ok(similarity(bug,'import {readFile} from "node:fs/promises";')<0.4);
});

test('a verified repair becomes a bug pattern with its mistake, correction and source',async t=>{
  const f=await setup(t),patterns=bugPatterns(f.store,f.registration);
  assert.equal(patterns.length,1);
  const [p]=patterns;
  assert.equal(p.kind,'charge');assert.equal(p.sourceRun,f.run.id);assert.ok(p.advice);
  assert.ok(p.before.some(l=>l.file==='src/price.mjs'&&l.code.includes('+ 1')));assert.ok(p.after.length);
  assert.ok(!JSON.stringify(patterns).includes(f.root));
});

test('a branch that repeats a fixed bug is proven by a test that passes without it',async t=>{
  const f=await setup(t);await f.branch('repeat',{'src/price.mjs':extraItem});
  const check=await checkBranch(f.store,f.registration,'repeat',signal());
  assert.equal(check.findings.length,1);
  const [finding]=check.findings;
  assert.equal(finding.level,'repeat');assert.equal(finding.file,'src/price.mjs');assert.equal(finding.line,1);
  assert.match(finding.proof!,/Expected 37\.47, observed 49\.96/);
  assert.equal(recentChecks(f.store,f.registration)[0].id,check.id);
  assert.equal(f.store.hasActiveRun(),false,'The worker slot is released.');
  assert.deepEqual((await readdir(tmpdir())).filter(n=>n.startsWith('fixduel-pattern-check-')),[]);
});

test('the same mistake in new code is a note, while safe and unrelated changes stay quiet',async t=>{
  const f=await setup(t);
  await f.branch('similar',{'src/shipping.mjs':'// Rates\nexport const shipping = (rate, boxes) => rate * (boxes + 1);\n'});
  const similar=await checkBranch(f.store,f.registration,'similar',signal());
  assert.deepEqual(similar.findings.map(x=>[x.level,x.file,x.line]),[['similar','src/shipping.mjs',2]]);
  await f.branch('safe',{'src/price.mjs':'export const total = (price, qty) => Math.round(qty * price * 100) / 100;\n'});
  assert.deepEqual((await checkBranch(f.store,f.registration,'safe',signal())).findings,[]);
  await f.branch('docs',{'NOTES.md':'Nothing to see.\n'});
  assert.deepEqual((await checkBranch(f.store,f.registration,'docs',signal())).findings,[]);
});

test('a muted pattern stops warning until it is restored',async t=>{
  const f=await setup(t);await f.branch('repeat',{'src/price.mjs':extraItem});
  const [p]=bugPatterns(f.store,f.registration);
  mutePattern(f.store,f.registration,p.id,true);
  assert.equal(bugPatterns(f.store,f.registration)[0].muted,true);
  assert.deepEqual((await checkBranch(f.store,f.registration,'repeat',signal())).findings,[]);
  mutePattern(f.store,f.registration,p.id,false);
  assert.equal((await checkBranch(f.store,f.registration,'repeat',signal())).findings.length,1);
  assert.throws(()=>mutePattern(f.store,f.registration,'unknown',true),/pattern/i);
});

test('invalid branches are rejected and another active run blocks the check',async t=>{
  const f=await setup(t);
  for(const name of ['--output=/tmp/x','missing','a..b',''])await assert.rejects(checkBranch(f.store,f.registration,name,signal()),/branch/i);
  await f.branch('repeat',{'src/price.mjs':extraItem});
  const claim=f.store.claimPlanner();
  await assert.rejects(checkBranch(f.store,f.registration,'repeat',signal()),/active/i);
  f.store.releaseExecution(claim);
});

test('a pull request is proven through GitHub and commented only on request, once, for the checked commit',async t=>{
  const f=await setup(t),client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem}));
  const check=await checkPull(f.store,f.registration,7,client,signal());
  assert.equal(check.findings[0].level,'repeat');assert.deepEqual(client.posted,[]);
  const body=commentFor(check);
  assert.match(body,/Déjà Bug/);assert.match(body,/`src\/price\.mjs` line 1/);assert.match(body,/observed 49\.96/);assert.ok(!body.includes(f.root));
  client.advance('f'.repeat(40));
  await assert.rejects(postComment(f.store,f.registration,check.id,client),/changed/i);
  client.advance((check.source as {head:string}).head);
  assert.match(await postComment(f.store,f.registration,check.id,client),/issuecomment-1$/);
  assert.deepEqual(client.posted,[body]);
  await assert.rejects(postComment(f.store,f.registration,check.id,client),/already/i);
  assert.equal(client.posted.length,1);
});

test('code from a fork or a different starting commit is never executed',async t=>{
  const f=await setup(t),head=await f.branch('repeat',{'src/price.mjs':extraItem});
  for(const change of [{fork:true},{mergeBase:'e'.repeat(40)}]){
    const client=f.client(head,change),check=await checkPull(f.store,f.registration,7,client,signal());
    assert.deepEqual(check.findings.map(x=>x.level),['similar']);assert.match(check.note!,/fork|commit/i);
    assert.ok(!client.calls.some(c=>c.includes('/contents/')));
  }
});

test('comments keep pull request text inside code spans',async t=>{
  const f=await setup(t);
  await f.branch('mention',{'src/shipping.mjs':'export const shipping = (rate, boxes) => rate * (boxes + 1); // `@team`\n'});
  const check=await checkBranch(f.store,f.registration,'mention',signal());
  assert.equal(check.findings.length,1);
  assert.ok(!commentFor(check).replace(/`[^`\n]*`/g,'').includes('@team'));
});

test('only the owner can read patterns or start checks, and unknown fields are refused',async t=>{
  const f=await setup(t);await f.branch('repeat',{'src/price.mjs':extraItem});
  const url='https://example.org/api/repositories/patterns',headers=(owner:boolean)=>({origin:'https://example.org',authorization:owner?'Bearer patterns-owner-secret':''});
  const get=(owner:boolean)=>GET(new Request(url+'?profileId=owned-pricing',{headers:headers(owner)}));
  const post=(data:object,owner=true)=>POST(new Request(url,{method:'POST',headers:headers(owner),body:JSON.stringify({profileId:'owned-pricing',...data})}));
  assert.equal((await get(false)).status,401);assert.equal((await post({action:'check',branch:'repeat'},false)).status,401);
  const seen=await (await get(true)).json();assert.equal(seen.patterns.length,1);assert.equal(seen.github,'owner/pricing');
  const checked=await post({action:'check',branch:'repeat'});assert.equal(checked.status,200);
  const result=await checked.json();assert.equal(result.checks[0].findings[0].level,'repeat');
  assert.equal((await post({action:'check',branch:'repeat',extra:1})).status,400);
  assert.equal((await post({action:'check',branch:'repeat',pull:7})).status,400);
  assert.equal((await post({action:'merge'})).status,400);
});

test('a bug already on the approved commit is not blamed on the change',async t=>{
  const f=await setup(t,false);await f.branch('edit',{'src/price.mjs':'// Reformatted\n'+extraItem});
  const check=await checkBranch(f.store,f.registration,'edit',signal());
  assert.deepEqual(check.findings.map(x=>x.level),['existing']);
  assert.throws(()=>commentFor(check),/no warning/i);
});

type Pulls=ReturnType<Awaited<ReturnType<typeof setup>>['client']>;
const listing=(client:Pulls,state={open:true})=>({state,async request(path:string,method='GET',data?:unknown){
  if(path!=='/repos/owner/pricing/pulls?state=open&sort=updated&direction=desc&per_page=100')return client.request(path,method,data);
  return state.open?[await client.request('/repos/owner/pricing/pulls/7')]:[];
}});
test('a watched repository checks each new pull request version once, without posting',async t=>{
  const f=await setup(t),client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem})),github=listing(client);
  assert.equal(await pollPulls(f.store,f.registration,github,signal()),0,'Watching is off until the owner enables it.');
  assert.deepEqual(client.calls,[]);
  watchPulls(f.store,f.registration,true);
  const claim=f.store.claimPlanner();
  assert.equal(await pollPulls(f.store,f.registration,github,signal()),0,'A busy worker postpones the check.');
  f.store.releaseExecution(claim);
  assert.equal(await pollPulls(f.store,f.registration,github,signal()),1);
  assert.equal(await pollPulls(f.store,f.registration,github,signal()),0);
  const [warning]=openWarnings(f.store,f.registration);
  assert.equal(warning.automatic,true);assert.equal(warning.findings[0].level,'repeat');
  assert.deepEqual(client.posted,[]);assert.equal(watchState(f.store,f.registration).problem,undefined);
  watchPulls(f.store,f.registration,false);
  assert.equal(watchState(f.store,f.registration).enabled,false);
});
test('a warning outlives later checks and leaves when dismissed or its pull request closes',async t=>{
  const f=await setup(t),client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem})),github=listing(client);
  watchPulls(f.store,f.registration,true);await pollPulls(f.store,f.registration,github,signal());
  await f.branch('docs',{'NOTES.md':'Nothing.\n'});
  for(let i=0;i<11;i++)await checkBranch(f.store,f.registration,'docs',signal());
  const [warning]=openWarnings(f.store,f.registration);assert.ok(warning);
  assert.match(await postComment(f.store,f.registration,warning.id,client),/issuecomment/);
  assert.deepEqual(openWarnings(f.store,f.registration),[]);
  const again=await checkPull(f.store,f.registration,7,client,signal());
  dismissWarning(f.store,f.registration,again.id);assert.deepEqual(openWarnings(f.store,f.registration),[]);
  await checkPull(f.store,f.registration,7,client,signal());assert.equal(openWarnings(f.store,f.registration).length,1);
  github.state.open=false;await pollPulls(f.store,f.registration,github,signal());
  assert.deepEqual(openWarnings(f.store,f.registration),[]);
});
test('a pull request that cannot be checked is retried three times and stays reported',async t=>{
  const f=await setup(t),client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem})),github=listing(client);
  client.advance('d'.repeat(40));watchPulls(f.store,f.registration,true);
  const compares=()=>client.calls.filter(c=>c.includes('/compare/')).length;
  for(let i=0;i<5;i++)await pollPulls(f.store,f.registration,github,signal());
  assert.equal(compares(),3);assert.match(watchState(f.store,f.registration).problem!,/#7/);
  await pollPulls(f.store,f.registration,undefined,signal());
  assert.match(watchState(f.store,f.registration).problem!,/Connect GitHub/);
});
test('only the owner can turn watching on through the API',async t=>{
  await setup(t);
  const post=(data:object,owner=true)=>POST(new Request('https://example.org/api/repositories/patterns',{method:'POST',
    headers:{origin:'https://example.org',authorization:owner?'Bearer patterns-owner-secret':''},body:JSON.stringify({profileId:'owned-pricing',...data})}));
  assert.equal((await post({action:'watch',enabled:true},false)).status,401);
  assert.equal((await post({action:'watch',enabled:'yes'})).status,400);
  assert.equal((await (await post({action:'watch',enabled:true})).json()).watch.enabled,true);
  assert.equal((await (await post({action:'watch',enabled:false})).json()).watch.enabled,false);
});

test('an approved review policy records automatic PR regression evidence without claiming other audits ran',async t=>{
  const f=await setup(t),client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem})),github=listing(client);
  const content='---\nname: edge-cases\ndescription: Check retries\n---\nCheck behavior.\n';
  const skill=importSkill(f.store,f.registration,{id:digest(content),name:'edge-cases',description:'Check retries',content,origins:[join(f.root,'skills/edge-cases/SKILL.md')]});
  approveSkill(f.store,f.registration,skill.id,true);
  saveReviewPolicy(f.store,f.registration,[skill.id],0,f.registration.summary.configurationHash);
  watchPulls(f.store,f.registration,true);
  assert.equal(await pollPulls(f.store,f.registration,github,signal()),1);
  const [report]=reviewPage(f.store,f.registration).reports;
  assert.ok(report,'The completed automatic check must appear in PR reviews.');
  assert.equal(report.assessment.verdict,'blocked');assert.equal(report.assessment.score,null);
  assert.ok(report.assessment.missing.includes('security'));
  assert.ok(report.assessment.missing.includes('simulation'));
  const pull=await client.request('/repos/owner/pricing/pulls/7');assert.ok(pull.head);
  assert.equal(report.identity.head,pull.head.sha);
  assert.deepEqual(client.posted,[]);
});

test('the PR watcher rechecks an unchanged head after its approved configuration changes',async t=>{
  const f=await setup(t),client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem})),github=listing(client);
  watchPulls(f.store,f.registration,true);
  assert.equal(await pollPulls(f.store,f.registration,github,signal()),1);
  const changed=structuredClone(f.registration);changed.summary.configurationHash='d'.repeat(64);
  assert.equal(await pollPulls(f.store,changed,github,signal()),1);
  assert.equal(recentChecks(f.store,changed)[0].configurationHash,changed.summary.configurationHash);
});

test('a new verified input for the same bug rechecks an unchanged PR once, respecting mute and retrying unavailable evidence',async t=>{
  const f=await setup(t),args=[f.store,f.registration] as const;
  const head=await f.branch('two-only',{'src/price.mjs':'export const total = (price, qty) => Math.round(price * (qty === 2 ? 3 : qty) * 100) / 100;\n'});
  const client=f.client(head),github=listing(client);
  watchPulls(...args,true);
  assert.equal(await pollPulls(...args,github,signal()),1);
  assert.equal(recentChecks(...args)[0].tested,1);
  assert.deepEqual(openWarnings(...args),[]);
  const [charge]=bugPatterns(...args);
  mutePattern(...args,charge.id,true);
  const learned=await f.learn('2 items at $10.00 each cost $30.');
  assert.equal(await pollPulls(...args,github,signal()),0);
  mutePattern(...args,charge.id,false);
  const offline={async request(path:string){
    if(path.includes('/contents/'))throw new Error('Temporary error fetching source');
    return github.request(path);
  }};
  assert.equal(await pollPulls(...args,offline,signal()),0);
  assert.match(watchState(...args).problem!,/#7/);
  assert.equal(recentChecks(...args).length,1,'A failed replay must not replace prior results.');
  assert.equal(await pollPulls(...args,github,signal()),1);
  const [warning]=openWarnings(...args);
  assert.equal(warning.source.head,head);
  assert.equal(warning.tested,2);
  assert.equal(warning.findings[0].sourceRun,learned);
  assert.equal(warning.findings[0].level,'repeat');
  assert.match(warning.findings[0].proof!,/Expected 20, observed 30/);
  assert.equal(await pollPulls(...args,github,signal()),0);
  assert.equal(watchState(...args).problem,undefined);
  assert.deepEqual(client.posted,[]);
});

test('learning an unrelated case does not reopen a dismissed warning on the same PR head',async t=>{
  const f=await setup(t),args=[f.store,f.registration] as const;
  const client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem})),github=listing(client);
  watchPulls(...args,true);
  await pollPulls(...args,github,signal());
  dismissWarning(...args,openWarnings(...args)[0].id);
  await f.learn('Receipt for $20 displayed USD 21.');
  assert.equal(await pollPulls(...args,github,signal()),1);
  assert.equal(recentChecks(...args)[0].tested,2);
  assert.deepEqual(openWarnings(...args),[]);
  assert.equal(await pollPulls(...args,github,signal()),0);
  assert.deepEqual(client.posted,[]);
});

test('returning to an earlier PR head restores its actual findings and drops stale warnings',async t=>{
  const f=await setup(t),args=[f.store,f.registration] as const;
  const bad=listing(f.client(await f.branch('repeat',{'src/price.mjs':extraItem})));
  const safe=listing(f.client(await f.branch('safe',{'NOTES.md':'No code changed.\n'})));
  watchPulls(...args,true);
  await pollPulls(...args,bad,signal());
  assert.equal(openWarnings(...args).length,1);
  await pollPulls(...args,safe,signal());
  assert.deepEqual(openWarnings(...args),[]);
  await pollPulls(...args,bad,signal());
  assert.equal(openWarnings(...args)[0]?.findings[0].level,'repeat');
  assert.equal(await pollPulls(...args,bad,signal()),0);
  const changed=structuredClone(f.registration);changed.summary.configurationHash='d'.repeat(64);
  assert.deepEqual(openWarnings(f.store,changed),[]);
});

test('a PR changing during automatic execution cannot publish stale evidence or consume the new version',async t=>{
  const f=await setup(t),args=[f.store,f.registration] as const;
  const head=await f.branch('repeat',{'src/price.mjs':extraItem});
  const client=f.client(head),github=listing(client);
  watchPulls(...args,true);
  const moving={async request(path:string){
    const response=await github.request(path);
    if(path.includes('/contents/'))client.advance('e'.repeat(40));
    return response;
  }};
  assert.equal(await pollPulls(...args,moving,signal()),0);
  assert.deepEqual(recentChecks(...args),[]);
  assert.deepEqual(openWarnings(...args),[]);
  client.advance(head);
  assert.equal(await pollPulls(...args,github,signal()),1);
  assert.equal(openWarnings(...args).length,1);
  assert.deepEqual(client.posted,[]);
});

test('a stale comment is refused and simultaneous confirmations can post only once',async t=>{
  const f=await setup(t),args=[f.store,f.registration] as const;
  const client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem}));
  const first=await checkPull(...args,7,client,signal());
  const current=await checkPull(...args,7,client,signal());
  await assert.rejects(postComment(...args,first.id,client),/changed/);
  assert.deepEqual(client.posted,[]);
  const results=await Promise.allSettled([postComment(...args,current.id,client),postComment(...args,current.id,client)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(client.posted.length,1);
});

test('an inconclusive manual comparison is retried and newly proven evidence can reopen a dismissed similarity',async t=>{
  const f=await setup(t),args=[f.store,f.registration] as const;
  const client=f.client(await f.branch('repeat',{'src/price.mjs':extraItem}));
  const offline={async request(path:string){
    if(path.includes('/contents/'))throw new Error('Source unavailable');
    return client.request(path);
  }};
  const tentative=await checkPull(...args,7,offline,signal());
  assert.equal(tentative.findings[0].level,'similar');
  dismissWarning(...args,tentative.id);
  assert.deepEqual(openWarnings(...args),[]);
  watchPulls(...args,true);
  assert.equal(await pollPulls(...args,listing(client),signal()),1);
  assert.equal(openWarnings(...args)[0]?.findings[0].level,'repeat');
  assert.equal(await pollPulls(...args,listing(client),signal()),0);
  assert.deepEqual(client.posted,[]);
});
