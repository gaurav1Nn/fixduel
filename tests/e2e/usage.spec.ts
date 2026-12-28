import {test,expect} from '@playwright/test';
import {reviewFixture} from '../helpers/repository-review';
import {usageItem} from '../../src/core/usage';

test('owners filter reported usage, price it locally and open a specific assignment',async({page})=>{
  const fixture=reviewFixture();
  const repair=usageItem(fixture);
  const monitor=usageItem({...fixture,id:'watch-id',title:'Watch pricing',monitored:true,status:'checked',
    repositoryReport:{...fixture.repositoryReport!,tokens:0,generation:'none',status:'checked',candidates:[]}});
  const booking=usageItem({...fixture,id:'booking-id',title:'Book a seat',fixture:'booking',repository:undefined,
    repositoryReport:undefined,candidates:fixture.candidates.map(c=>({...c,tokens:c.id==='b'?undefined:100}))});
  const reads:string[]=[];
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[fixture]}));
  await page.route('**/api/runs/'+fixture.id,r=>r.fulfill({json:{run:fixture,events:[]}}));
  await page.route('**/api/usage*',r=>{
    reads.push(r.request().method()+' '+new URL(r.request().url()).search);
    return r.fulfill({json:{items:[repair,monitor,booking]}});
  });
  await page.goto('/');
  await page.getByRole('link',{name:'Usage',exact:true}).click();
  const totals=page.getByRole('region',{name:'Usage summary'});
  await expect(totals.getByText('300',{exact:true})).toBeVisible();
  await expect(page.getByText(/1 assignment has incomplete token data/)).toBeVisible();
  const estimate=page.getByRole('region',{name:'Token cost estimate'});
  await expect(estimate).not.toContainText('$');
  const rate=estimate.getByLabel('USD per million tokens');
  await rate.fill('500');
  await expect(estimate).toContainText('$0.15');
  await page.getByLabel('Filter by project').selectOption({label:'Owned pricing and receipts'});
  await expect(totals.getByText('200',{exact:true})).toBeVisible();
  await expect(estimate).toContainText('$0.10');
  await expect(page.getByRole('link',{name:'Book a seat'})).toHaveCount(0);
  await expect(page.getByRole('article').filter({hasText:'Watch pricing'})).toContainText('$0.00');
  await rate.fill('-2');
  await expect(estimate).toContainText('Enter a positive rate');
  await expect(estimate).not.toContainText('$');
  expect(reads).toEqual(['GET ']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole('link',{name:fixture.title}).click();
  await expect(page.getByRole('heading',{name:fixture.title})).toBeVisible();
});

test('visitors cannot inspect usage through the navigation, direct address or API',async({page})=>{
  let requested=false;
  page.on('request',r=>{if(r.url().endsWith('/api/usage'))requested=true;});
  await page.goto('/#/usage');
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Usage',exact:true})).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Usage summary'})).toHaveCount(0);
  expect(requested).toBe(false);
  expect((await page.request.get('/api/usage')).status()).toBe(401);
});
