import {test,expect} from '@playwright/test';
test('public visitors can inspect the app but cannot create a repair',async({page,request})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');await expect(page.getByRole('heading',{name:'From reported bug to verified repair.'})).toBeVisible();
 await page.getByRole('button',{name:'Connections',exact:false}).click();await expect(page.getByRole('heading',{name:'Connected with intention.'})).toBeVisible();
 const blocked=await request.post('/api/runs',{data:{title:'Unauthorized',report:'test',fixture:'booking'}});expect(blocked.status()).toBe(401);expect(errors).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('owner can create an intake and must approve fixed business criteria',async({page,request})=>{
 const title=`Browser journey ${Date.now()}`;
 await page.goto('/');await page.getByRole('button',{name:'New repair run',exact:true}).click();await page.getByLabel('Owner token').fill('proof-browser-test-owner');await page.getByRole('button',{name:'Unlock workspace'}).click();await expect(page.getByRole('dialog')).not.toBeVisible();
 await page.getByRole('button',{name:'New repair run',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.getByLabel('Run title').fill(title);await page.getByRole('button',{name:'Review acceptance criteria',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Agree on correct behavior first.'})).toBeVisible();await expect(page.getByRole('button',{name:'Approve & start repair'})).toBeDisabled();
 await page.getByLabel('These criteria describe the expected behavior.').check();await expect(page.getByRole('button',{name:'Approve & start repair'})).toBeEnabled();
 await page.reload();await expect(page.getByRole('button',{name:new RegExp(title)}).last()).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
