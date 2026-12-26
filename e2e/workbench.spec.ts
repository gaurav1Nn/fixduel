import {test,expect} from '@playwright/test';
test('public visitors can inspect the app but cannot create a repair',async({page,request})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');await expect(page.getByRole('heading',{name:'From reported bug to verified repair.'})).toBeVisible();
 await page.getByRole('button',{name:'Connections',exact:false}).click();await expect(page.getByRole('heading',{name:'Connected with intention.'})).toBeVisible();
 const blocked=await request.post('/api/runs',{data:{title:'Unauthorized',report:'test',fixture:'booking'}});expect(blocked.status()).toBe(401);expect(errors).toEqual([]);
 const action=await request.post('/api/runs/00000000-0000-0000-0000-000000000000/action',{data:{action:'start'}});expect(action.status()).toBe(401);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('owner can create an intake and must approve fixed business criteria',async({page,request})=>{
 const title=`Browser journey ${Date.now()}`;
 await page.goto('/');await page.getByRole('button',{name:'New repair run',exact:true}).click();await page.getByLabel('Owner token').fill('proof-browser-test-owner');await page.getByRole('button',{name:'Unlock workspace'}).click();await expect(page.getByRole('dialog')).not.toBeVisible();
 await page.getByRole('button',{name:'New repair run',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.getByLabel('Run title').fill(title);await page.getByRole('button',{name:'Review acceptance criteria',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Agree on correct behavior first.'})).toBeVisible();await expect(page.getByRole('button',{name:'Approve & start repair'})).toBeDisabled();
 await page.getByLabel('These criteria describe the expected behavior.').check();await expect(page.getByRole('button',{name:'Approve & start repair'})).toBeEnabled();
 const runs=await (await page.request.get('/api/runs')).json(),created=runs.find((r:any)=>r.title===title);const approved=await page.request.post(`/api/runs/${created.id}/action`,{data:{action:'approve',criteria:created.criteria}});expect(approved.ok()).toBeTruthy();expect((await approved.json()).approvedCriteriaHash).toMatch(/^[a-f0-9]{64}$/);
 await page.reload();await expect(page.getByRole('button',{name:new RegExp(title)}).last()).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('GitHub setup requires explicit repository creation consent',async({page})=>{
 await page.route('**/api/github',async route=>route.fulfill({json:{connected:true,login:'fixture-owner'}}));
 await page.goto('/');await page.getByRole('button',{name:'New repair run',exact:true}).click();await page.getByLabel('Owner token').fill('proof-browser-test-owner');await page.getByRole('button',{name:'Unlock workspace'}).click();await expect(page.getByRole('dialog')).not.toBeVisible();
 await page.getByRole('button',{name:'Connections',exact:false}).click();await page.getByRole('button',{name:'Check GitHub connection'}).click();await expect(page.getByText('fixture-owner',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Create private demo',exact:true}).click();await expect(page.getByRole('button',{name:'Create private fixture',exact:true})).toBeDisabled();
 await page.getByLabel('I approve creating this private demo repository and its two baseline files.').check();await expect(page.getByRole('button',{name:'Create private fixture',exact:true})).toBeEnabled();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
