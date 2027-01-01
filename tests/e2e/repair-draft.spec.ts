import {test,expect,type Page} from '@playwright/test';
import {reviewFixture} from '../helpers/repository-review';
import {inboxItem} from '../../src/core/inbox';

async function setup(page:Page){
  const run=reviewFixture(),repo=run.repository!;
  run.status='checked';run.monitored=true;run.selectedCandidate=undefined;
  run.qa={mode:'replay',tokens:0,runnerHash:'runner',cases:[]};
  Object.assign(run.repositoryReport!,{status:'checked',generation:'none',tokens:0,candidates:[]});
  const assignment={...run,id:'draft',status:'awaiting_approval',repairFrom:run.id,monitored:false,
    qa:undefined,repositoryReport:undefined,baseline:undefined};
  const preview={profileId:repo.id,name:repo.name,revision:repo.revision,execution:'sprites',savedCases:1,
    title:'Repair · Two $10 items cost $20',report:'Two $10 items cost $20 — Expected 20, observed 30'};
  const posts:unknown[]=[];
  let reads=0,stale=false,owner=true;
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[repo]}));
  await page.route('**/api/inbox',r=>r.fulfill({json:{items:[inboxItem(run)],watches:[]}}));
  await page.route('**/api/runs',r=>{
    if(r.request().method()!=='POST')return r.fulfill({json:[run]});
    const body=r.request().postDataJSON();
    posts.push(body);
    assignment.title=body.title;assignment.report=body.report;
    return r.fulfill({status:201,json:assignment});
  });
  await page.route('**/api/runs/*',r=>r.fulfill({json:{run:r.request().url().endsWith('draft')?assignment:run,events:[]}}));
  await page.route('**/api/runs/*/repair-draft',r=>{
    expect(r.request().method()).toBe('GET');
    reads++;
    return stale?r.fulfill({status:409,json:{error:'Check the current revision first.'}}):r.fulfill({json:preview});
  });
  return {run,preview,posts,reads:()=>reads,expire:()=>{stale=true;},visitor:()=>{owner=false;}};
}

test('a failed check opens an editable draft, keeps its source and waits for separate approval',async({page})=>{
  const f=await setup(page);
  await page.goto('/#/inbox');
  const row=page.getByRole('article').filter({hasText:f.run.title});
  const draft=row.getByRole('button',{name:'Draft repair'});
  await expect(draft).toBeVisible();
  expect(f.reads()).toBe(0);
  await draft.click();
  const dialog=page.getByRole('dialog',{name:'Draft repair'});
  await expect(dialog.getByLabel('Title',{exact:true})).toHaveValue(f.preview.title);
  await expect(dialog.getByLabel('What goes wrong?')).toHaveValue(f.preview.report);
  await expect(dialog).toContainText('Sprite');
  await expect(dialog).toContainText('1 saved case');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(f.posts).toEqual([]);
  await row.getByRole('link',{name:f.run.title}).click();
  await page.getByRole('button',{name:'Draft repair'}).click();
  await dialog.getByLabel('Title',{exact:true}).fill('Fix the total');
  await dialog.getByLabel('What goes wrong?').fill('The receipt overcharges.');
  expect(f.posts).toEqual([]);
  await dialog.getByRole('button',{name:'Continue to the rules'}).click();
  await expect(page.getByRole('heading',{name:'Fix the total'})).toBeVisible();
  await expect(page.getByRole('link',{name:'View failed check'})).toHaveAttribute('href','#/runs/'+f.run.id);
  await expect(page.getByRole('button',{name:'Approve and start'})).toBeDisabled();
  expect(f.posts).toEqual([{profileId:f.preview.profileId,title:'Fix the total',report:'The receipt overcharges.',repairFrom:f.run.id}]);
});

test('a stale check cannot create a draft and public views never request private drafts',async({page})=>{
  const f=await setup(page);
  f.expire();
  await page.goto('/#/runs/'+f.run.id);
  const button=page.getByRole('button',{name:'Draft repair'});
  await button.click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('current revision');
  await expect(dialog.getByRole('button',{name:'Continue to the rules'})).toHaveCount(0);
  await dialog.getByRole('button',{name:'Close dialog'}).click();
  f.visitor();await page.reload();
  await expect(page.getByRole('heading',{name:f.run.title})).toBeVisible();
  await expect(button).toHaveCount(0);
  expect(f.reads()).toBe(1);
  expect(f.posts).toEqual([]);
});
