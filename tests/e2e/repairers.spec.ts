import { expect, test, type Page } from '@playwright/test';
import { reviewFixture } from '../helpers/repository-review';

const profiles = [{ id: 'owned-pricing', name: 'Pricing', revision: 'a'.repeat(40), memoryCount: 2 }];

async function openForm(page: Page, access: object) {
  await page.route('**/api/integrations', r => r.fulfill({ json: { owner: true, backend: 'local', agent: 'codex', model: true, ...access } }));
  await page.route('**/api/repositories', r => r.fulfill({ json: profiles }));
  await page.route('**/api/runs', r => r.request().method() === 'POST'
    ? r.fulfill({ status: 400, json: { error: 'Stop here.' } }) : r.fulfill({ json: [] }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a duel', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Repository', { exact: true }).selectOption('owned-pricing');
  return { dialog, writers: dialog.getByLabel('Who writes the fixes', { exact: true }) };
}

test('the owner can set Claude against Codex and sees which accounts it uses', async ({ page }) => {
  const { dialog, writers } = await openForm(page, { codex: true, claude: 'account' });
  await expect(writers).toHaveValue('codex');
  await writers.selectOption('claude-codex');
  await expect(dialog).toContainText('Claude writes Fix A and Codex writes Fix B.');
  await expect(dialog).toContainText('using your Claude account and your Codex account.');
  await dialog.getByLabel('What goes wrong?').fill('3 items at $12.49 cost $49.96');
  const post = page.waitForRequest(r => r.url().endsWith('/api/runs') && r.method() === 'POST');
  await dialog.getByRole('button', { name: 'Continue to the rules' }).click();
  expect((await post).postDataJSON()).toMatchObject({ profileId: 'owned-pricing', qa: 'quick', duel: 'claude-codex' });
  await dialog.getByLabel('Test plan', { exact: true }).selectOption('replay');
  await expect(writers).toHaveCount(0);
});

test('Claude stays unavailable until it is signed in, and an API key is named as one', async ({ page }) => {
  const first = await openForm(page, { codex: true, claude: false });
  await expect(first.writers.locator('option[value="claude-codex"]')).toBeDisabled();
  await expect(first.writers.locator('option[value="claude"]')).toBeDisabled();
  await expect(first.dialog).toContainText('claude auth login');
  await page.unrouteAll();
  const second = await openForm(page, { codex: false, claude: 'api-key' });
  await expect(second.writers).toHaveValue('claude');
  await expect(second.writers.locator('option[value="codex"]')).toBeDisabled();
  await expect(second.dialog).toContainText('using your Anthropic API key.');
});

test('results name the AI behind each fix', async ({ page }) => {
  const run = { ...reviewFixture(), repairers: { a: 'claude', b: 'codex' } };
  await page.route('**/api/integrations', r => r.fulfill({ json: { owner: true, backend: 'local', claude: 'account' } }));
  await page.route('**/api/runs', r => r.fulfill({ json: [run] }));
  await page.route(`**/api/runs/${run.id}`, r => r.fulfill({ json: { run, events: [] } }));
  await page.goto(`/#/runs/${run.id}`);
  const table = page.getByRole('table', { name: 'Candidate comparison' });
  await expect(table.getByRole('columnheader', { name: /Fix A · Claude/ })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /Fix B · Codex/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Changes' }).click();
  await expect(page.getByRole('button', { name: 'Fix A · Claude' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
