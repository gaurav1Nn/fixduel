import {mkdir,mkdtemp,readFile,rm,cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright';
import {Store} from '../src/core/store.ts';
import {isRecordablePricingRun} from '../src/repository/rehearsal.ts';
import {publishLocalRecording} from '../src/repository/recording.ts';
import {command} from '../src/core/process.ts';

const origin='http://127.0.0.1:3379',project=process.cwd(),data=resolve(process.env.PROOF_DATA_DIR||'.proof');
const latest=JSON.parse(await readFile(join(data,'local-rehearsal/latest.json'),'utf8'));
const database=new DatabaseSync(join(data,'proof.sqlite'),{readOnly:true});
const row=database.prepare('SELECT data FROM runs WHERE id=?').get(latest.runId);
if(!row)throw new Error('The genuine local rehearsal is missing.');
const run=JSON.parse(row.data),events=database.prepare('SELECT * FROM events WHERE run_id=? ORDER BY id').all(run.id);database.close();
if(!await isRecordablePricingRun(run))throw new Error('Record only the supported pricing scenario with genuine completed Codex proposals and both matching independently verified multi-file candidates.');
const encoder=await command('ffmpeg',['-version'],{timeout:10000});
if(encoder.code!==0)throw new Error('Recording requires FFmpeg on PATH so both WebM and MP4 stay current.');
const temporary=await mkdtemp(join(tmpdir(),'fixduel-demo-')),output=resolve('demo'),token=randomUUID();
let browser,context,server;
const scenes=[];let started=0;
try{
  // Present only this genuine run. Other private history never enters the recording server.
  const snapshot=new Store(join(temporary,'proof.sqlite'));snapshot.close();
  const target=new DatabaseSync(join(temporary,'proof.sqlite'));target.prepare('INSERT INTO runs(id,data) VALUES(?,?)').run(run.id,JSON.stringify(run));
  for(const event of events)target.prepare('INSERT INTO events(id,run_id,at,stage,message,level) VALUES(?,?,?,?,?,?)').run(event.id,event.run_id,event.at,event.stage,event.message,event.level);
  target.close();
  await mkdir(output,{recursive:true});await mkdir(join(temporary,'videos'));
  await cp(join(data,'artifacts',run.id),join(temporary,'artifacts',run.id),{recursive:true});
  server=spawn(process.execPath,['scripts/start.mjs'],{cwd:project,env:{...process.env,PORT:'3379',HOSTNAME:'127.0.0.1',PROOF_ORIGIN:origin,PROOF_OWNER_TOKEN:token,PROOF_DATA_DIR:temporary,PROOF_BACKEND:'local',PROOF_AGENT:'codex',...(process.env.PROOF_REPOSITORY_PROFILES?{PROOF_REPOSITORY_PROFILES:resolve(process.env.PROOF_REPOSITORY_PROFILES)}:{})},stdio:'ignore'});
  let ready=false;for(let i=0;i<200;i++){try{if((await fetch(origin+'/api/health')).ok){ready=true;break;}}catch{}await new Promise(done=>setTimeout(done,100));}
  if(!ready)throw new Error('The production recording server did not start.');
  browser=await chromium.launch({headless:true});
  context=await browser.newContext({viewport:{width:1440,height:1000},recordVideo:{dir:join(temporary,'videos'),size:{width:1440,height:1000}},reducedMotion:'reduce'});
  await context.addCookies([{name:'proof_owner',value:token,url:origin,httpOnly:true,sameSite:'Strict'}]);
  started=performance.now();
  const page=await context.newPage();
  await page.goto(origin+'/#/runs/'+run.id);await page.getByRole('heading',{name:run.title,exact:true}).waitFor();
  const caption=async(title,description)=>{
    scenes.push({startMs:Math.round(performance.now()-started),title,description});
    await page.evaluate(({title,description})=>{
      let box=document.getElementById('recorded-walkthrough-caption');
      if(!box){box=document.createElement('aside');box.id='recorded-walkthrough-caption';box.style.cssText='position:fixed;bottom:18px;left:24px;right:24px;z-index:9999;padding:14px 20px;background:#111;color:#f3eee3;border-top:4px solid #d9541e;border-radius:4px;box-shadow:0 6px 30px #0004;font:15px/1.5 system-ui;pointer-events:none';document.body.append(box);}
      box.replaceChildren();
      const tag=document.createElement('div');tag.textContent='RECORDED WALKTHROUGH · GENUINE SAVED LOCAL CODEX RUN';tag.style.cssText='font-size:11px;letter-spacing:.08em;color:#e4ba9f;margin-bottom:4px';
      const heading=document.createElement('strong');heading.textContent=title;
      const text=document.createElement('div');text.textContent=description;
      box.append(tag,heading,text);
    },{title,description});
  };
  const hold=ms=>page.waitForTimeout(ms);
  await caption('Two repair strategies. One fixed set of checks.','This replays completed evidence from an actual Codex repair. It does not show new live generation.');await hold(5000);
  await page.getByRole('button',{name:'All duels'}).click();
  await page.getByRole('button',{name:'Start a duel',exact:true}).click();
  await page.getByLabel('Repository',{exact:true}).selectOption('owned-pricing');
  await page.getByLabel('What goes wrong?').fill(run.report);
  await caption('Start with an approved repository and a bug report.','Booking and pricing are registered examples. Source, tests and execution limits are fixed before repair.');await hold(6500);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.goto(origin+'/#/runs/'+run.id);await page.getByRole('heading',{name:run.title,exact:true}).waitFor();
  await caption('A frozen source commit and protected tests.','The repair used copied source. The original checkout and external acceptance suite stayed unchanged.');await hold(6000);
  await page.getByRole('figure').filter({has:page.getByRole('table').filter({hasText:'Business check'})}).first().scrollIntoViewIfNeeded();
  await caption('The original failure is observed, not narrated.','The baseline fails quantity and receipt checks. Both proposals face the same eight business scenarios.');await hold(6500);
  await page.getByRole('table',{name:'Candidate comparison'}).scrollIntoViewIfNeeded();
  await page.getByText(/^Suggested fix [AB]$/).waitFor();
  await caption('Compare verified changes, attempts, time and tokens.','The suggestion favors fewer changed lines and attempts. Owner selection and publication approval stay separate.');await hold(7500);
  const screenshots=join(data,'local-rehearsal/screenshots');await mkdir(screenshots,{recursive:true});
  await page.screenshot({path:join(screenshots,'comparison-desktop.png')});
  await page.getByRole('heading',{name:'Understand the repair',exact:true}).scrollIntoViewIfNeeded();
  await caption('Read the explanation beside the independent result.','The diagnosis is attributed to the agent. Fresh-copy checks establish what actually passed. Scope and risks remain visible.');await hold(7500);
  await page.getByRole('tab',{name:'Evidence',exact:true}).click();
  await page.getByText('Fresh-copy verification passed',{exact:true}).first().scrollIntoViewIfNeeded();
  await caption('Passing once is insufficient.','Each patch passed type checking, unit tests, build and all eight acceptance checks again in a fresh source copy.');await hold(7500);
  await page.getByRole('tab',{name:'Changes',exact:true}).click();
  await page.getByText('src/price.mjs',{exact:true}).waitFor();
  await caption('Review the complete two-file patch.','Quantity calculation and displayed receipts are repaired together. Patch hashes bind the reviewed result to the evaluated bytes.');await hold(8000);
  await page.getByRole('tab',{name:'Overview',exact:true}).click();await page.getByRole('link',{name:'Download evidence report',exact:true}).scrollIntoViewIfNeeded();
  const downloadPromise=page.waitForEvent('download');await page.getByRole('link',{name:'Download evidence report',exact:true}).click();const download=await downloadPromise;
  await download.saveAs(join(data,'local-rehearsal',run.id+'-downloaded.html'));
  await caption('One evidence report, ready for review.','The owner can download source, rules, failures, comparisons, attempts and patches together. No GitHub write or cloud worker was used.');await hold(6500);
  const durationMs=Math.round(performance.now()-started);
  const video=page.video();await context.close();context=undefined;
  await publishLocalRecording(await video.path(),output,{recording:'Replay of genuine saved evidence, not new live generation',runId:run.id,sourceCommit:run.repository.revision,generation:'codex',durationMs,repairDurationMs:run.repositoryReport.durationMs,reportedTokens:run.repositoryReport.tokens,scenes,modelCallsDuringRecording:0,remoteWrites:0,cloudExecution:false});
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,deviceScaleFactor:1,reducedMotion:'reduce'});await mobile.addCookies([{name:'proof_owner',value:token,url:origin,httpOnly:true,sameSite:'Strict'}]);
  const phone=await mobile.newPage();await phone.goto(origin+'/#/runs/'+run.id);await phone.getByRole('table',{name:'Candidate comparison'}).waitFor();await phone.getByRole('table',{name:'Candidate comparison'}).scrollIntoViewIfNeeded();
  if(await phone.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw new Error('The mobile comparison overflows the page.');
  await phone.screenshot({path:join(screenshots,'comparison-mobile.png'),fullPage:true});await mobile.close();
  console.log(JSON.stringify({runId:run.id,video:'demo/local-repository-walkthrough.mp4',original:'demo/local-repository-walkthrough.webm',captions:'demo/local-repository-walkthrough.vtt',durationMs,recording:'genuine saved Codex evidence',modelCallsDuringRecording:0,remoteWrites:0}));
}finally{
  await context?.close();await browser?.close();
  if(server){server.kill('SIGTERM');await new Promise(done=>{server.once('close',done);setTimeout(done,2000);});}
  await rm(temporary,{recursive:true,force:true});
}
