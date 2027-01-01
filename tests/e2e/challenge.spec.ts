import {test, expect} from '@playwright/test';

test('a visitor predicts real outcomes and reveals the tie without launching a run', async ({page}) => {
  const writes: string[] = [];
  page.on('request', request => {
    if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('button', {name: 'Hide this'}).click();
  const open = page.getByRole('button', {name: 'Try the pricing challenge'});
  await open.click();
  const challenge = page.getByRole('region', {name: 'Pricing challenge'});
  await expect(challenge).toContainText('Saved Codex run');
  const scenario = challenge.getByLabel('Pricing scenario');
  await expect(scenario.locator('option')).toHaveCount(8);
  const results = challenge.getByRole('list', {name:'Observed outputs'});
  await expect(results).toHaveCount(0);
  await challenge.getByRole('button', {name:'$20', exact:true}).click();
  await expect(challenge).toContainText('You picked $20');
  await expect(results.getByRole('listitem')).toHaveCount(3);
  await expect(results.getByRole('listitem').nth(0)).toContainText('$30');
  await expect(results.getByRole('listitem').nth(1)).toContainText('$20');
  await expect(results.getByRole('listitem').nth(2)).toContainText('$20');
  await expect(challenge).toContainText('identical patches');
  await scenario.selectOption('free-item');
  await expect(results).toHaveCount(0);
  await challenge.getByRole('button', {name:'$0', exact:true}).click();
  await expect(challenge).toContainText('Correct');
  await expect(results.getByText('Passed', {exact:true})).toHaveCount(3);
  await scenario.selectOption('rounding');
  await challenge.getByRole('button', {name:'$2.51', exact:true}).click();
  await expect(results).toContainText('3.7649999999999997');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await challenge.getByRole('button', {name:'Next scenario'}).click();
  await expect(results).toHaveCount(0);
  expect(writes).toEqual([]);
});
