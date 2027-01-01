import { test, expect } from '@playwright/test';

const profile = {
  id: 'test-pricing', name: 'Pricing', revision: 'a'.repeat(40),
  github: { repo: 'team/pricing', base: 'main' },
};
const draft = {
  number: 42, repo: 'team/pricing', url: 'https://github.com/team/pricing/issues/42',
  title: '#42 · Wrong quantity', report: 'Wrong quantity\n\nTwo $10 items cost $30.\n\nGitHub issue #42',
  revision: profile.revision, suggestedRule: 'The charged total matches the quantity.', truncated: false,
};

test('owner previews an issue and edits it without automatically submitting a run', async ({ page }) => {
  const submissions: unknown[] = [];
  await page.route('**/api/integrations', route => route.fulfill({ json: { owner: true, backend: 'local', github: true } }));
  await page.route('**/api/repositories', route => route.fulfill({ json: [profile] }));
  await page.route('**/api/runs', route => {
    if (route.request().method() === 'POST') submissions.push(route.request().postDataJSON());
    return route.fulfill({ json: [] });
  });
  await page.route('**/api/github/issue', route => {
    expect(route.request().postDataJSON()).toEqual({ profileId: profile.id, number: 42 });
    return route.fulfill({ json: draft });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a duel', exact: true }).click();
  await page.getByLabel('Repository', { exact: true }).selectOption(profile.id);
  const title = page.getByLabel('Title', { exact: true });
  const report = page.getByLabel('What goes wrong?');
  await title.fill('My current title');
  await report.fill('My current report');
  await page.getByText('Import a GitHub issue', { exact: true }).click();
  const number = page.getByLabel('GitHub issue number');
  await number.fill('42');
  await number.press('Enter');
  await expect(page.getByRole('link', { name: 'team/pricing#42' })).toHaveAttribute('href', draft.url);
  await expect(page.getByRole('dialog')).toContainText(draft.suggestedRule);
  await expect(report).toHaveValue('My current report');
  await expect(title).toHaveValue('My current title');
  await page.getByRole('button', { name: 'Use this issue' }).click();
  await expect(title).toHaveValue(draft.title);
  await expect(report).toHaveValue(draft.report);
  await report.fill('My edited bug report');
  await expect(report).toHaveValue('My edited bug report');
  expect(submissions).toEqual([]);
  expect(await page.getByRole('dialog').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('changing the repository discards pending GitHub issue reads', async ({ page }) => {
  await page.route('**/api/integrations', route => route.fulfill({ json: { owner: true, backend: 'local', github: true } }));
  await page.route('**/api/repositories', route => route.fulfill({ json: [profile] }));
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/github/issue', async route => {
    await paused;
    await route.fulfill({ json: draft }).catch(() => {});
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a duel', exact: true }).click();
  await page.getByLabel('Repository', { exact: true }).selectOption(profile.id);
  await page.getByText('Import a GitHub issue', { exact: true }).click();
  await page.getByLabel('GitHub issue number').fill('42');
  const pending = page.waitForRequest('**/api/github/issue');
  await page.getByRole('button', { name: 'Preview issue' }).click();
  await pending;
  await page.getByLabel('Repository', { exact: true }).selectOption('');
  release();
  await page.getByText('Import a GitHub issue', { exact: true }).click();
  await expect(page.getByLabel('GitHub issue number')).toHaveValue('');
  await expect(page.getByRole('link', { name: 'team/pricing#42' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Use this issue' })).toHaveCount(0);
});
