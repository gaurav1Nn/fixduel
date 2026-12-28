import {test,expect} from '@playwright/test';

test('a visitor follows the original overcharge to the verified patch without accessing the API',async({page})=>{
  const calls:string[]=[];
  page.on('request',request=>{
    if(request.method()!=='GET'||new URL(request.url()).pathname.startsWith('/api/'))calls.push(request.url());
  });
  const fits=()=>expect(page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).resolves.toBe(true);
  await page.goto('/demo');
  await expect(page.getByRole('heading',{name:'Two items, charged for three.'})).toBeVisible();
  const receipt=page.getByRole('region',{name:'Recorded checkout'});
  await expect(receipt).toContainText('$30');
  await expect(receipt).toContainText('$20');
  await fits();
  await page.getByRole('button',{name:'Receipt label'}).click();
  await expect(receipt).toContainText('USD 21');
  await expect(receipt).toContainText('USD 20');
  await page.getByRole('button',{name:'Compare fixes'}).click();
  const table=page.getByRole('table',{name:'Measured outputs'});
  await expect(table.getByRole('row')).toHaveCount(9);
  await expect(table).toContainText('3.7649999999999997');
  await expect(table).toContainText('2 free items');
  await fits();
  await page.getByRole('button',{name:'Failures only'}).click();
  await expect(table.getByRole('row')).toHaveCount(8);
  await expect(table).not.toContainText('2 free items');
  await page.getByRole('button',{name:'Inspect patch'}).click();
  await expect(page.getByText('src/price.mjs',{exact:true})).toBeVisible();
  await expect(page.getByText('src/receipt.mjs',{exact:true})).toBeVisible();
  await expect(page.getByRole('main')).toContainText('qty + 1');
  await expect(page.getByRole('main')).toContainText('126,348');
  await fits();
  await page.getByRole('button',{name:'Start over'}).click();
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText('$30');
  await expect(page.getByRole('link',{name:'Open workbench'})).toHaveAttribute('href','/');
  expect(calls).toEqual([]);
});
