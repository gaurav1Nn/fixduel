import {test,expect} from '@playwright/test';

test('public demo can be discovered from the workbench',async({page})=>{
  await page.goto('/');
  await page.getByRole('link',{name:'View demo'}).click({timeout:3000});
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByRole('heading',{name:'Two items, charged for three.'})).toBeVisible();
});
test('a cloud profile warns before approval and cannot run automatic monitoring',async({page})=>{
  const profile={id:'shop',name:'Pricing',revision:'a'.repeat(40),criteria:['Use cents.'],execution:'sprites',configurationHash:'cfg'};
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[]}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[profile]}));
  await page.route('**/api/repositories/memory*',r=>r.fulfill({json:{profileId:profile.id,notes:[],recurring:[],configurationHash:'cfg'}}));
  await page.route('**/api/inbox',r=>r.fulfill({json:{items:[],watches:[]}}));
  await page.goto('/#/inbox');
  await page.getByLabel('Inbox repository').selectOption(profile.id);
  const region=page.getByRole('region',{name:'Repository monitoring'});
  await expect(region).toContainText('Sprite',{timeout:2500});
  await expect(region.getByRole('button',{name:'Review monitoring'})).toHaveCount(0);
  await page.getByRole('button',{name:'Assign work'}).click();
  await expect(page.getByRole('dialog')).toContainText('Sprite');
  await expect(page.getByRole('dialog')).toContainText('charges');
});
