import {test,expect} from '@playwright/test';
import {spawn,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {Store} from '../../src/core/store';
import {safeCommandEnv} from '../../src/repository/profile';
import {git} from '../../src/repository/workspace';
import {fixtureRepository} from '../helpers/repository';

test('the packaged server monitors a new approved revision with the dashboard closed',async({page},info)=>{
  test.setTimeout(65000);
  const f=await fixtureRepository(),token=randomUUID(),catalog=join(f.root,'catalog.json');
  let server:ChildProcess|undefined;
  const db=new Store(join(f.root,'proof.sqlite'));
  try{
    const socket=createServer();
    socket.listen(0,'127.0.0.1');await once(socket,'listening');
    const address=socket.address();
    socket.close();await once(socket,'close');
    if(!address||typeof address==='string')throw new Error('No local port.');
    const port=String(address.port),origin='http://127.0.0.1:'+port;
    await writeFile(catalog,JSON.stringify([{profile:f.file,name:'Pricing and receipts',criteria:['Charge the correct quantity.','Print the charged total on the receipt.']}]));
    server=spawn(process.execPath,['scripts/start.mjs'],{stdio:'ignore',env:{
      ...safeCommandEnv(f.root),NODE_ENV:'production',PORT:port,HOSTNAME:'127.0.0.1',
      PROOF_REPOSITORY_PROFILES:catalog,PROOF_DATA_DIR:f.root,PROOF_OWNER_TOKEN:token,
      PROOF_ORIGIN:origin,CODEX_BIN:join(f.root,'disabled'),
    }});
    await expect.poll(async()=>fetch(origin+'/api/health').then(r=>r.ok,()=>false)).toBe(true);
    expect((await page.request.post(origin+'/api/session',{data:{token}})).ok()).toBe(true);
    await page.goto(origin+'/#/inbox');
    await page.getByLabel('Inbox repository').selectOption(f.profile.id);
    await page.getByRole('button',{name:'Add note'}).click();
    await page.getByLabel('Memory note').fill('Keep prices in cents until checkout.');
    await page.getByRole('button',{name:'Save note'}).click();
    await expect(page.getByRole('region',{name:'Project memory'})).toContainText('Keep prices in cents until checkout.');
    await page.getByRole('button',{name:'Review monitoring'}).click();
    expect(db.all()).toHaveLength(0);
    await page.getByRole('button',{name:'Enable monitoring'}).click();
    await expect(page.getByRole('article')).toContainText('Checks failed',{timeout:10000});
    expect(db.all()).toHaveLength(1);
    expect(db.all()[0].repositoryReport?.tokens).toBe(0);
    await page.getByRole('button',{name:'Assign work'}).click();
    await page.getByLabel('What goes wrong?').fill('Incorrect totals at checkout');
    await page.getByLabel('Title',{exact:true}).fill('Investigate receipt mismatch');
    await page.getByRole('button',{name:'Continue to the rules'}).click();
    await expect(page.getByText('Convention · Keep prices in cents until checkout.')).toBeVisible();
    await page.getByRole('link',{name:'Inbox'}).click();
    await page.getByLabel('Inbox repository').selectOption(f.profile.id);
    await expect(page.getByRole('article')).toHaveCount(2);
    await expect(page.getByRole('region',{name:'Project memory'})).toContainText('Keep prices in cents until checkout.');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath('inbox.png'),fullPage:true,scale:'css'});
    await page.close();
    await writeFile(join(f.repo,'src/price.mjs'),'export const total = (price,qty)=>price*qty;');
    await writeFile(join(f.repo,'src/receipt.mjs'),'export const label = amount=>"USD "+amount;');
    await git(f.repo,['-c','user.name=QA','-c','user.email=qa@example.invalid','commit','-am','Repair checkout']);
    f.profile.repository.revision=(await git(f.repo,['rev-parse','HEAD'])).trim();
    await writeFile(f.file,JSON.stringify(f.profile));
    await expect.poll(()=>db.all().find(r=>r.repository?.revision===f.profile.repository.revision)?.status,{timeout:42000,intervals:[1000]}).toBe('checked');
    const latest=db.all()[0];
    expect(latest.baseline?.passed).toBe(true);
    expect(latest.repositoryReport?.generation).toBe('none');
    expect(latest.memoryNotes).toBeUndefined();
    expect(db.all().filter(r=>r.monitored)).toHaveLength(2);
  }finally{
    if(server&&server.exitCode===null&&server.signalCode===null){
      const done=once(server,'exit');server.kill('SIGTERM');await done;
    }
    db.close();await f.cleanup();
  }
});
