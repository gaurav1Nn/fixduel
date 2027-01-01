import {test,expect} from '@playwright/test';

test('an owner assigns work, blocks it, and resumes the same assignment after reopening the inbox',async({page})=>{
  const title='Seat conflict '+Date.now();
  expect((await page.request.post('/api/session',{data:{token:'proof-browser-test-owner'}})).ok()).toBe(true);
  await page.goto('/');
  await page.getByRole('link',{name:'Inbox',exact:true}).click();
  await page.getByRole('button',{name:'Assign work'}).click();
  await page.getByLabel('Title',{exact:true}).fill(title);
  await page.getByRole('button',{name:'Continue to the rules'}).click();
  await expect(page.getByRole('heading',{name:title})).toBeVisible();
  await page.getByRole('link',{name:'Inbox',exact:true}).click();
  const row=page.getByRole('article').filter({hasText:title});
  await row.getByRole('button',{name:'Manage'}).click();
  await row.getByLabel('Priority').selectOption('urgent');
  await row.getByLabel('Blocker').fill('Waiting for booking details');
  await row.getByRole('button',{name:'Save'}).click();
  await expect(row.getByText('Waiting for booking details',{exact:true})).toBeVisible();
  await page.reload();
  await expect(row).toContainText('Urgent');
  await expect(page.getByRole('region',{name:'Daily standup'})).toContainText('Blocked');
  await row.getByRole('link',{name:title}).click();
  await expect(page.getByRole('heading',{name:title})).toBeVisible();
  await expect(page.getByRole('status').filter({hasText:'Waiting for booking details'})).toBeVisible();
  await page.getByRole('checkbox',{name:'Yes, these rules are correct'}).check();
  await expect(page.getByRole('button',{name:'Approve and start'})).toBeDisabled();
  await page.getByRole('link',{name:'Inbox',exact:true}).click();
  await row.getByRole('button',{name:'Manage'}).click();
  await row.getByLabel('Blocker').fill('');
  await row.getByRole('button',{name:'Save'}).click();
  await expect(row).toContainText('Needs approval');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('visitors cannot see inbox data or assign work through the private route',async({page})=>{
  await page.goto('/#/inbox');
  await expect(page.getByRole('button',{name:'Sign in to view inbox'})).toBeVisible();
  await expect(page.getByRole('region',{name:'Daily standup'})).toHaveCount(0);
  expect((await page.request.get('/api/inbox')).status()).toBe(401);
});

test('monitoring requires deliberate opt-in and can be stopped without triggering a repair',async({page})=>{
  const profile={id:'owned-pricing',name:'Pricing',revision:'a'.repeat(40),criteria:['Use cents.'],configurationHash:'cfg'};
  const posts:unknown[]=[];let enabled=false;
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[]}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[profile]}));
  await page.route('**/api/repositories/memory*',r=>r.fulfill({json:{profileId:profile.id,notes:[],recurring:[],configurationHash:'cfg'}}));
  await page.route('**/api/inbox',r=>{
    if(r.request().method()==='POST'){
      const body=r.request().postDataJSON();posts.push(body);enabled=body.action==='watch';
      return r.fulfill({json:{enabled}});
    }
    return r.fulfill({json:{items:[],watches:enabled?[{id:profile.id,state:'watching'}]:[]}});
  });
  await page.goto('/#/inbox');
  await page.getByLabel('Inbox repository').selectOption(profile.id);
  const monitor=page.getByRole('region',{name:'Repository monitoring'});
  await monitor.getByRole('button',{name:'Review monitoring'}).click();
  await expect(monitor).toContainText('Use cents.');
  expect(posts).toEqual([]);
  await monitor.getByRole('button',{name:'Enable monitoring'}).click();
  await monitor.getByRole('button',{name:'Stop monitoring'}).click();
  await expect(monitor.getByRole('button',{name:'Review monitoring'})).toBeVisible();
  expect(posts).toEqual([{action:'watch',profileId:profile.id,configurationHash:'cfg'},{action:'stop',profileId:profile.id}]);
});
