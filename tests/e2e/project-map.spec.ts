import {test,expect} from '@playwright/test';
import {reviewFixture} from '../helpers/repository-review';

test('owner explores a pinned project on demand while visitors see no project controls',async({page})=>{
  const run = reviewFixture();
  const {id:profileId,revision} = run.repository!;
  let owner = true;
  const queries:string[] = [];
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner,backend:'local',agent:'codex'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[run]}));
  await page.route('**/api/runs/*',r=>r.fulfill({json:{run,events:[]}}));
  await page.route('**/api/repositories/map?*',r=>{
    queries.push(new URL(r.request().url()).search);
    return r.fulfill({json:{
      profileId,revision,modules:[
        {path:'src/view.ts',editable:true,imports:['src/price.mjs','react']},
        {path:'src/price.mjs',editable:true,imports:[]},
        {path:'tests/unit.mjs',editable:false,imports:['src/price.mjs']},
      ],dependencies:['react'],criteria:['Show the price on the receipt.'],partial:true,
    }});
  });
  await page.goto('/#/runs/'+run.id);
  const explore = page.getByRole('button',{name:'Explore project'});
  await expect(explore).toBeVisible();
  expect(queries).toHaveLength(0);
  await explore.click();
  const panel = page.getByRole('region',{name:'Project map'});
  await expect(panel).toContainText('src/view.ts');
  await expect(panel).toContainText('src/price.mjs');
  await expect(panel).toContainText('Show the price on the receipt.');
  await expect(panel).toContainText('Partial map');
  await expect(panel).toContainText('Protected');
  expect(queries).toEqual(['?profileId='+profileId+'&revision='+revision]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole('button',{name:'Hide project'}).click();
  await expect(panel).toBeHidden();
  owner=false;
  await page.reload();
  await expect(page.getByRole('heading',{name:run.title,exact:true})).toBeVisible();
  await expect(explore).toHaveCount(0);
});
