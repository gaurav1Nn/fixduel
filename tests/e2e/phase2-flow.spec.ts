import {test,expect} from '@playwright/test';
import {spawn,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {Store} from '../../src/core/store';
import {requireApprovedRepository} from '../../src/repository/catalog';
import {executeRepositoryRun} from '../../src/repository/dashboard';
import {safeCommandEnv} from '../../src/repository/profile';
import {prepareQA} from '../../src/repository/qa';
import {git} from '../../src/repository/workspace';
import {fixtureRepository,twoFileDiff} from '../helpers/repository';

async function freePort(){
  const socket=createServer();
  socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const address=socket.address();
  socket.close();await once(socket,'close');
  if(!address||typeof address==='string')throw new Error('No local port for the test server.');
  return address.port;
}

// Exercise the packaged Next server, SQLite and real Git revisions. Only the initial
// repair proposals are scripted. The browser server has no model or connector credentials.
test('a new commit passes fixed checks but the packaged app catches a saved overcharge',async({page},info)=>{
  const f=await fixtureRepository(),token=randomUUID(),catalog=join(f.root,'catalog.json');
  const previous=process.env.PROOF_REPOSITORY_PROFILES;
  const profile={...f.profile,id:'owned-pricing'};
  let server:ChildProcess|undefined;
  try{
    await writeFile(f.file,JSON.stringify(profile));
    await writeFile(catalog,JSON.stringify([{profile:f.file,name:'Test pricing',criteria:['Charge for exactly the requested quantity.']}]));
    process.env.PROOF_REPOSITORY_PROFILES=catalog;
    const db=new Store(join(f.root,'proof.sqlite'));
    let sourceId:string;
    try{
      const registration=await requireApprovedRepository(profile.id);
      const report='3 items at $12.49 each cost $49.96.';
      const plan=await prepareQA(db,registration,'quick',report,new AbortController().signal);
      const run=db.createRepository({title:'Verified test repair',report},registration,plan);
      sourceId=run.id;
      db.approve(run.id,run.criteria);db.queue(run.id);
      await executeRepositoryRun(run.id,db,new AbortController(),{dataDir:f.root,agent:async()=>({
        diff:twoFileDiff.replace('=> price * qty;','=> Math.round(price * qty * 100) / 100;'),
        model:'Scripted test',summary:'Pricing fixture only',tokens:1,
      })});
      expect(db.require(run.id).status).toBe('ready');
    }finally{db.close();}
    await writeFile(join(f.repo,'src/price.mjs'),'export const total = (price, qty) => qty===3 ? 49.96 : Math.round(price * qty * 100) / 100;\n');
    await writeFile(join(f.repo,'src/receipt.mjs'),'export const label = amount => `USD ${amount}`;\n');
    await git(f.repo,['-c','user.name=QA','-c','user.email=qa@example.invalid','commit','-am','Return of the three-item bug']);
    profile.repository.revision=(await git(f.repo,['rev-parse','HEAD'])).trim();
    await writeFile(f.file,JSON.stringify(profile));
    const port=await freePort(),origin='http://127.0.0.1:'+port;
    server=spawn(process.execPath,['scripts/start.mjs'],{stdio:'ignore',env:{
      ...safeCommandEnv(f.root),NODE_ENV:'production',PORT:String(port),HOSTNAME:'127.0.0.1',
      PROOF_REPOSITORY_PROFILES:catalog,PROOF_DATA_DIR:f.root,PROOF_OWNER_TOKEN:token,
      PROOF_ORIGIN:origin,CODEX_BIN:join(f.root,'disabled'),
    }});
    await expect.poll(async()=>fetch(origin+'/api/health').then(r=>r.ok,()=>false)).toBe(true);
    expect((await page.request.post(origin+'/api/session',{data:{token}})).ok()).toBe(true);
    await page.goto(origin);
    await page.getByRole('button',{name:'Start a duel'}).click();
    await page.getByLabel('Repository',{exact:true}).selectOption(profile.id);
    await page.getByLabel('Test plan').selectOption('replay');
    await page.getByRole('button',{name:'Continue to the rules'}).click();
    await expect(page.getByText(/3 × \$12.49 must cost \$37.47/)).toBeVisible();
    await page.getByRole('button',{name:'Explore project'}).click();
    await expect(page.getByRole('region',{name:'Project map'})).toContainText('src/price.mjs');
    await page.getByRole('button',{name:'Hide project'}).click();
    await page.getByRole('checkbox',{name:'Yes, these rules are correct'}).check();
    await page.getByRole('button',{name:'Approve and check'}).click();
    const memory=page.getByRole('region',{name:'Regression memory'});
    await expect(memory).toContainText('Expected 37.47, observed 49.96',{timeout:12000});
    await expect(memory.getByRole('link')).toHaveAttribute('href','#/runs/'+sourceId);
    const saved=await (await page.request.get(origin+'/api/runs/'+page.url().split('/').pop())).json();
    expect(saved.run.repositoryReport.generation).toBe('none');
    expect(saved.run.repositoryReport.tokens).toBe(0);
    expect(saved.run.baseline.checks.map((c:{passed:boolean})=>c.passed)).toEqual([true,true,false]);
    await page.screenshot({path:info.outputPath('regression-replay.png'),fullPage:true});
  }finally{
    if(server&&server.exitCode===null&&server.signalCode===null){
      const done=once(server,'exit');server.kill('SIGTERM');await done;
    }
    if(previous===undefined)delete process.env.PROOF_REPOSITORY_PROFILES;else process.env.PROOF_REPOSITORY_PROFILES=previous;
    await f.cleanup();
  }
});
