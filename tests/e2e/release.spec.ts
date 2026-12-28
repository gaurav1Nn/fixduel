import { test, expect } from '@playwright/test';

test('public visitors cannot start repairs or configure GitHub', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Two fixes enter. The best one ships.');
  expect((await request.post('/api/runs', { data: { title: 'Blocked', report: 'test', fixture: 'booking' } })).status()).toBe(401);
  expect((await request.get('/api/github')).status()).toBe(401);
  await page.getByRole('link', { name: 'Connections', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Owner access to configure' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('owner intake persists and execution requires explicit criteria approval', async ({ page }) => {
  const title = `Release acceptance ${Date.now()}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Owner token').fill('proof-browser-test-owner');
  await page.getByRole('dialog').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Start a duel', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByRole('button', { name: 'Continue to the rules' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve and start' })).toBeDisabled();
  await page.getByLabel('Yes, these rules are correct').check();
  await expect(page.getByRole('button', { name: 'Approve and start' })).toBeEnabled();
  await page.reload();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve and start' })).toBeDisabled();
});

test('GitHub repository creation remains disabled until the owner consents', async ({ page }) => {
  await page.route('**/api/integrations', r => r.fulfill({ json: { owner: true, backend: 'local', agent: 'codex', model: true } }));
  await page.route('**/api/github', r => r.fulfill({ json: { connected: true, login: 'fixture-owner' } }));
  await page.goto('/#/connections');
  await page.getByRole('button', { name: 'Check GitHub connection' }).click();
  await page.getByRole('button', { name: 'Create private demo', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Create private fixture', exact: true })).toBeDisabled();
  await page.getByLabel('I approve creating this private demo repository and its two baseline files.').check();
  await expect(page.getByRole('button', { name: 'Create private fixture', exact: true })).toBeEnabled();
});

test('slow responses still populate the run list', async ({ page }) => {
  const run = { id: '55555555-5555-4555-8555-555555555555', title: 'Slow network run', status: 'failed', createdAt: new Date().toISOString(), candidates: [] };
  await page.route('**/api/runs', async r => {
    await new Promise(resolve => setTimeout(resolve, 2000));
    await r.fulfill({ json: [run] }).catch(() => {});
  });
  await page.goto('/');
  await expect(page.locator('.runs-table .table-row').filter({ hasText: run.title })).toBeVisible({ timeout: 7000 });
});
