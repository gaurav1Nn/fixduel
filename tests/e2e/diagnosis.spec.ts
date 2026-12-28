import {expect, test} from '@playwright/test';
import {reviewFixture} from '../helpers/repository-review';
import {publicRun} from '../../src/core/public-view';

test('owners can inspect the diagnosis against changed lines and fresh results while visitors see no private analysis', async ({page}) => {
  const source = reviewFixture();
  source.repositoryReport!.candidates[0].attempts[0].explanation = {
    cause: 'The formula counts an extra item. <script>test()</script> Bearer canary123',
    changes: 'Charge the selected quantity.', limitations: [],
  };
  source.repositoryReport!.candidates[0].attempts[0].verification!.checks[0].detail = 'Expected 20, observed 20';
  let owner = true;
  const visible = () => owner ? source : publicRun(source);
  await page.route('**/api/integrations', route => route.fulfill({json:{owner, backend:'local'}}));
  await page.route('**/api/runs', route => route.fulfill({json:[visible()]}));
  await page.route('**/api/runs/*', route => route.fulfill({json:{run:visible(), events:[]}}));
  await page.goto('/#/runs/' + source.id);
  const diagnosis = page.getByRole('region', {name:'Root cause analysis'});
  await expect(diagnosis).toContainText('Expected 20, observed 30');
  await expect(diagnosis).toContainText('Expected 20, observed 20');
  await diagnosis.getByText('Inspect changed lines', {exact:false}).click();
  await expect(diagnosis.getByText('src/price.mjs', {exact:true})).toBeVisible();
  await expect(diagnosis).toContainText('price * (qty + 1)');
  await expect(diagnosis).toContainText('price * qty');
  await expect(diagnosis).toContainText('<script>test()</script>');
  await expect(diagnosis.locator('script')).toHaveCount(0);
  await expect(diagnosis).not.toContainText('canary123');
  await diagnosis.getByText('other failure', {exact:false}).click();
  await expect(diagnosis.getByText('Expected USD 20, observed USD 21')).toBeVisible();
  await page.waitForResponse(response=>response.url().endsWith('/api/runs/'+source.id));
  await expect(diagnosis.getByText('src/price.mjs', {exact:true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  owner = false;
  await page.reload();
  await expect(page.getByRole('table', {name:'Candidate comparison'})).toBeVisible();
  await expect(diagnosis).toHaveCount(0);
});
