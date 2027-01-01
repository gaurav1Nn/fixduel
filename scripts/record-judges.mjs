// npm run build, then node --env-file-if-exists=.env.local --import tsx scripts/record-judges.mjs
// Append --check to validate the reviewed evidence without opening a browser or a server.
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright';
import {Store} from '../src/core/store.ts';
import {digest} from '../src/core/policy.ts';
import {command} from '../src/core/process.ts';
import {requireApprovedRepository} from '../src/repository/catalog.ts';
import {safeCommandEnv} from '../src/repository/profile.ts';
import {publishLocalRecording} from '../src/repository/recording.ts';
import {releasePlan} from '../src/repository/release-plan.ts';
import {challengeEvidence} from './export-challenge.ts';

const pricing='owned-pricing';
const readJson=async file=>JSON.parse(await readFile(file,'utf8'));

// The browser may inspect only this loopback server. Its sole permitted mutation
// enables check-only monitoring for the exact registration in the disposable DB.
export function captureGuard(origin,configurationHash){
  let enabled=false;
  return (method,url,body)=>{
    if(new URL(url).origin!==origin)return false;
    if(method==='GET')return true;
    if(enabled||method!=='POST'||url!==origin+'/api/inbox'||body?.action!=='watch'||
      body.profileId!==pricing||body.configurationHash!==configurationHash||Object.keys(body).length!==3)return false;
    enabled=true;
    return true;
  };
}

export async function prepareCapture(root,run,{profile,summary}){
  if(run.backend!=='local'||run.repository?.id!==pricing||profile.id!==pricing||summary.id!==pricing||
    summary.execution!=='local'||summary.github||summary.configurationHash!==run.repository.configurationHash){
    throw new Error('Recording requires the approved local pricing profile without a publication destination.');
  }
  const catalog=join(root,'catalog.json'),file=join(root,'profile.json'),dbPath=join(root,'proof.sqlite');
  await writeFile(file,JSON.stringify(profile),{flag:'wx',mode:0o600});
  await writeFile(catalog,JSON.stringify([{name:summary.name,criteria:summary.criteria,execution:'local',profile:file}]),{flag:'wx',mode:0o600});
  const store=new Store(dbPath);
  store.close();
  const snapshot=new DatabaseSync(dbPath);
  try{snapshot.prepare('INSERT INTO runs(id,data) VALUES(?,?)').run(run.id,JSON.stringify(run));}
  finally{snapshot.close();}
  return {
    ...safeCommandEnv(root),NODE_ENV:'production',HOSTNAME:'127.0.0.1',NEXT_TELEMETRY_DISABLED:'1',
    PROOF_DATA_DIR:root,PROOF_BACKEND:'local',PROOF_REPOSITORY_PROFILES:catalog,
    CODEX_BIN:join(root,'disabled'),PROOF_OWNER_TOKEN:randomUUID(),
  };
}

async function evidence(){
  const data=resolve(process.env.PROOF_DATA_DIR||'.proof');
  const {runId}=await readJson(join(data,'local-rehearsal/latest.json'));
  const db=new DatabaseSync(join(data,'proof.sqlite'),{readOnly:true});
  let run;
  try{
    const row=db.prepare('SELECT data FROM runs WHERE id=?').get(runId);
    if(!row)throw new Error('The saved pricing rehearsal is missing.');
    run=JSON.parse(row.data);
  }finally{db.close();}
  const entry=await requireApprovedRepository(pricing);
  const replay=await readJson('src/components/demo/pricing-replay.json');
  const patch=await readJson('src/components/demo/pricing-patch.json');
  const observed=await challengeEvidence(run);
  const report=run.repositoryReport,repo=run.repository;
  // Keep the reviewed original source, suite and visible copy fixed. A different
  // rehearsal needs its own review before any free-form text goes into the video.
  const copy=[run.title,run.report,repo.name,run.criteria,repo.allowedPaths,repo.protectedPaths,
    run.baseline.checks.map(c=>[c.name,c.detail]),report.candidates.map(c=>c.attempts.map(a=>[a.summary,a.explanation,a.riskFlags]))];
  if(digest(JSON.stringify(copy))!=='6d2cb9d37ef61f1fcfc32fbc652b70cf7aca4791c1e948e4cc3453d261681a18'||
    repo.revision!=='ca4abd559847e6d47d21e79079040f1a1177ccf4'||
    repo.suiteHash!=='b2abfd05afc908fd2f44fa12c04ee94060d79efb1e614117d39ec47b21efc2b1'||
    run.memoryNotes?.length||run.error||run.qa||run.isPublic||run.backend!=='local'||entry.summary.execution!=='local'||
    JSON.stringify({commit:repo.revision.slice(0,10),...observed})!==JSON.stringify(replay)||
    patch.commit!==replay.commit||!observed.identicalPatches||!run.candidates.every(c=>c.diff===patch.diff&&c.patchHash===patch.patchHash)||
    report.tokens!==patch.tokens||report.durationMs!==patch.durationMs){
    throw new Error('Saved evidence differs from the reviewed public demo. Review it before recording.');
  }
  const plan=await releasePlan(run,AbortSignal.timeout(15000));
  if(!plan.readyForReview||plan.publication!=='unregistered'||plan.checks.length!==6||!plan.rollback?.length){
    throw new Error('The genuine pricing repair is no longer ready for local review.');
  }
  const encoder=await command('ffmpeg',['-version'],{timeout:10000});
  if(encoder.code!==0)throw new Error('Recording requires FFmpeg on PATH.');
  return {entry,run};
}

async function freePort(){
  const socket=createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const {port}=socket.address();
  socket.close();
  await once(socket,'close');
  return String(port);
}

async function walk(page,origin,run,token,started){
  const scenes=[];
  const button=name=>page.getByRole('button',{name,exact:true});
  const heading=name=>page.getByRole('heading',{name,exact:true});
  const frame=async(locator,top=56)=>{
    await locator.waitFor();
    await locator.evaluate((el,offset)=>window.scrollBy(0,el.getBoundingClientRect().top-offset),top);
  };
  async function scene(label,title,description,ms){
    const startMs=Math.round(performance.now()-started);
    await page.evaluate(({label,title,description})=>{
      document.getElementById('recorded-caption')?.remove();
      const box=document.createElement('aside');
      box.id='recorded-caption';
      box.style.cssText='position:fixed;bottom:0;left:0;right:0;z-index:9999;padding:17px 48px 20px;background:#111;color:#f3eee3;border-top:4px solid #d9541e;font:18px/1.45 system-ui;pointer-events:none;text-align:left';
      const tag=document.createElement('span');tag.textContent='FIXDUEL   /   '+label;
      tag.style.cssText='color:#f8ad86;font:600 13px system-ui;letter-spacing:.09em;margin-right:22px';
      const text=document.createElement('strong');text.textContent=title;text.style.fontSize='22px';
      const detail=document.createElement('div');detail.textContent=description;detail.style.marginTop='5px';
      box.append(tag,text,detail);
      (document.querySelector('dialog[open]')??document.body).append(box);
    },{label,title,description});
    scenes.push({startMs,title,description});
    await page.waitForTimeout(ms);
  }

  await page.goto(origin+'/demo');
  await heading('Two items, charged for three.').waitFor();
  await page.evaluate(()=>document.fonts.ready.then(()=>true));
  await scene('PUBLIC REPLAY','A $20 cart charged $30.','Fixduel reproduced a checkout bug on a local pricing project. These are the saved results from a real Codex repair.',4800);
  await button('Receipt label').click();
  await page.getByText('USD 21',{exact:true}).waitFor();
  await scene('PUBLIC REPLAY','A separate bug added a dollar to receipts.','The receipt for a $20 charge printed USD 21. Both behaviors needed a fix.',3800);
  await button('Compare fixes').click();
  await frame(heading('Same tests. Two fixes.'),24);
  await scene('PUBLIC REPLAY','Seven failures, eight checks.','Two repair strategies faced the same frozen tests. Both passed all eight again on clean copies.',5200);
  await button('Inspect patch').click();
  await page.getByText('src/receipt.mjs',{exact:true}).waitFor();
  await scene('PUBLIC REPLAY','Both strategies wrote the same patch.','Fixduel shows the tie and the exact changes to quantity, rounding and receipt formatting.',4700);

  await page.context().addCookies([{name:'proof_owner',value:token,url:origin,httpOnly:true,sameSite:'Strict'}]);
  await page.goto(origin+'/#/inbox');
  await page.getByLabel('Inbox repository').selectOption(pricing);
  await button('Review monitoring').click();
  await button('Enable monitoring').waitFor();
  await scene('LOCAL MONITOR','Can the agent find the bug on its own?','In a temporary owner workspace, we opt in to checks on the original pricing commit and future approved revisions.',4800);
  await button('Enable monitoring').click();
  await scene('LOCAL MONITOR','The server checks a fresh copy.','This check runs during the recording. It uses no model tokens and cannot start a repair.',3000);
  await button('Draft repair').waitFor();
  await scene('LOCAL MONITOR','The failed check lands in the Inbox.','The daily standup separates failures from work awaiting review. The earlier verified repair is still waiting for its owner.',4900);
  await button('Draft repair').click();
  const field=page.getByLabel('What goes wrong?');
  await field.waitFor();
  if(!(await field.inputValue()).startsWith('7 failed checks on commit '+run.repository.revision))throw new Error('Unexpected draft evidence.');
  await scene('OWNER REVIEW','Turn the failure into an editable assignment.','The draft includes the pinned commit and measured failures. We leave it unsubmitted. Repairs require owner approval.',5900);
  await button('Cancel').click();

  await page.getByRole('article').getByRole('link',{name:run.title,exact:true}).click();
  await heading(run.title).waitFor();
  await page.getByRole('table',{name:'Candidate comparison'}).waitFor();
  await scene('SAVED CODEX RUN','Back to the earlier completed repair.','This separate run on the same commit generated the two fixes shown in the public replay. No model runs during this recording.',5000);
  await frame(page.getByRole('table').filter({hasText:'Business check'}),30);
  await scene('SAVED CODEX RUN','Compare both fixes against the original.','Zero quantities, free items and cents all matter. The owner can inspect each result before selecting a patch.',5000);
  await frame(page.getByRole('table',{name:'Candidate comparison'}),110);
  await scene('SAVED CODEX RUN','Review the evidence behind the suggestion.','Compare attempts, changed files, elapsed time and reported tokens. The owner still makes the release decision.',4600);
  await button('Review release plan').click();
  const panel=page.getByRole('region',{name:'Release plan'});
  await panel.getByText(/Ready for owner review/).waitFor();
  await frame(panel,24);
  await scene('RELEASE PLAN','Six checks tie the decision to the verified patch.','The release plan checks the source, rules and evidence. A repository map identifies files and callers to review.',5800);
  await frame(heading('Rollback plan'),130);
  await scene('RELEASE PLAN','Plan recovery before shipping.','If the change ships, the plan names the patch to revert and the checks to repeat. No merge, deployment or rollback occurs here.',4800);
  await page.getByRole('link',{name:'Usage',exact:true}).click();
  await page.getByRole('region',{name:'Usage summary'}).getByText(run.repositoryReport.tokens.toLocaleString('en-US'),{exact:true}).waitFor();
  await scene('USAGE','One earlier repair. One new check.','Only the saved repair used model tokens. Fixduel catches regressions, prepares the work and leaves publication to the owner.',6200);
  return {scenes,durationMs:Math.round(performance.now()-started)};
}

async function main(){
  const {entry,run}=await evidence();
  if(process.argv.includes('--check')){
    console.log('Verified the reviewed local Codex evidence, pricing profile, release plan and encoder.');
    return;
  }
  const root=await mkdtemp(join(tmpdir(),'fixduel-judges-'));
  let browser,server;
  try{
    const env=await prepareCapture(root,run,entry);
    const port=await freePort(),origin='http://127.0.0.1:'+port;
    server=spawn(process.execPath,['scripts/start.mjs'],{env:{...env,PORT:port,PROOF_ORIGIN:origin},stdio:'ignore'});
    let ready=false;
    for(let i=0;i<180&&server.exitCode===null;i++){
      try{if((await fetch(origin+'/api/health',{redirect:'error',signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{}
      await wait(100);
    }
    if(!ready)throw new Error('Build and package the local production app before recording.');
    browser=await chromium.launch({headless:true});
    const size={width:1440,height:1050};
    const context=await browser.newContext({viewport:size,recordVideo:{dir:join(root,'videos'),size},reducedMotion:'reduce',locale:'en-US',serviceWorkers:'block'});
    const accepts=captureGuard(origin,entry.summary.configurationHash);
    let blocked=false;
    await context.route('**/*',route=>{
      const request=route.request();
      const body=request.method()==='POST'?request.postDataJSON():undefined;
      if(accepts(request.method(),request.url(),body))return route.continue();
      blocked=true;
      return route.abort();
    });
    const started=performance.now(),page=await context.newPage();
    page.setDefaultTimeout(15000);
    const timing=await walk(page,origin,run,env.PROOF_OWNER_TOKEN,started);
    const video=page.video();
    await context.close();
    if(blocked)throw new Error('Unexpected network action. Recording discarded.');
    const store=new Store(join(root,'proof.sqlite'));
    try{
      const results=store.all(),check=results.find(r=>r.monitored);
      if(results.length!==2||check?.status!=='checked'||check.backend!=='local'||check.repositoryReport?.generation!=='none'||
        check.repositoryReport.tokens!==0||check.sourceHash!==run.sourceHash||check.baseline?.passed!==false){
        throw new Error('The local monitoring evidence could not be confirmed.');
      }
    }finally{store.close();}
    await publishLocalRecording(await video.path(),resolve('demo/judges'),{
      recording:'Recorded local monitor and editable draft alongside a separate earlier Codex repair.',
      sourceCommit:run.repository.revision,repairDurationMs:run.repositoryReport.durationMs,
      reportedTokens:run.repositoryReport.tokens,monitorTokens:0,modelCallsDuringRecording:0,remoteWrites:0,
      cloudExecution:false,...timing,
    });
    console.log('Saved demo/judges/local-repository-walkthrough.mp4, WebM, WebVTT and recording metadata.');
  }finally{
    await browser?.close();
    if(server&&server.exitCode===null&&server.signalCode===null){
      const done=once(server,'exit');
      server.kill('SIGTERM');
      await done;
    }
    await rm(root,{recursive:true,force:true});
  }
}

if(import.meta.url===pathToFileURL(resolve(process.argv[1]||'')).href)await main();
