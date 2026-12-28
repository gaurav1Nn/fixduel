import { expect, test, type Page } from '@playwright/test';

const revision = 'a'.repeat(40);
const profiles = [
  { id: 'owned-pricing', name: 'Pricing', revision, memoryCount: 2 },
  { id: 'owned-booking', name: 'Booking', revision, memoryCount: 0 },
  { id: 'booking-owned', name: 'Custom project', revision },
];

async function openIntake(page: Page) {
  await page.route('**/api/integrations', route => route.fulfill({ json: { owner: true, backend: 'local' } }));
  await page.route('**/api/repositories', route => route.fulfill({ json: profiles }));
  await page.route('**/api/runs', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 400, json: { error: 'Check the reported input.' } })
    : route.fulfill({ json: [] }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a duel', exact: true }).click();
  const dialog = page.getByRole('dialog');
  return {
    dialog,
    repo: dialog.getByLabel('Repository', { exact: true }),
    planner: dialog.getByLabel('Test plan', { exact: true }),
    title: dialog.getByLabel('Title', { exact: true }),
    report: dialog.getByLabel('What goes wrong?'),
    submit: dialog.getByRole('button', { name: 'Continue to the rules' }),
  };
}

const nextDraft = (page: Page) => page.waitForRequest(req => req.url().endsWith('/api/runs') && req.method() === 'POST');

test('quick planning uses the selected profile and keeps registered-only and custom workflows available', async ({ page }) => {
  const { repo, planner, title, report, submit, dialog } = await openIntake(page);
  await expect(planner).toHaveCount(0);
  await repo.selectOption('owned-pricing');
  await expect(planner).toHaveValue('quick');
  await expect(dialog).toContainText('3 items at $12.49');
  await title.fill('Overcharge');
  await report.fill('3 items at $12.49 cost $49.96');
  const quick = nextDraft(page);
  await submit.click();
  expect((await quick).postDataJSON()).toEqual({
    profileId: 'owned-pricing', qa: 'quick', title: 'Overcharge', report: '3 items at $12.49 cost $49.96',
  });
  await expect(dialog.getByRole('alert')).toContainText('Check the reported input.');
  await planner.selectOption('registered');
  await expect(dialog).toContainText('2 saved cases');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const registered = nextDraft(page);
  await submit.click();
  expect((await registered).postDataJSON()).toEqual({
    profileId: 'owned-pricing', title: 'Overcharge', report: '3 items at $12.49 cost $49.96',
  });
  await repo.selectOption('owned-booking');
  await expect(planner).toHaveValue('quick');
  await expect(planner.locator('option[value="replay"]')).toHaveCount(0);
  await expect(dialog).toContainText('4 people book the last seat');
  await expect(report).toHaveValue('');
  await repo.selectOption('booking-owned');
  await expect(planner).toHaveCount(0);
  await report.fill('Custom checks only');
  const custom = nextDraft(page);
  await submit.click();
  expect((await custom).postDataJSON()).not.toHaveProperty('qa');
});

test('Codex planning requires an explicit choice, explains usage and prevents overlapping requests', async ({ page }) => {
  const { dialog, repo, planner, report, submit } = await openIntake(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const posts: unknown[] = [];
  await page.route('**/api/runs', async route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: [] });
    posts.push(route.request().postDataJSON());
    await pending;
    await route.fulfill({ status: 400, json: { error: 'Could not plan this report.' } });
  });
  try {
    await repo.selectOption('owned-booking');
    await report.fill('3 retries make extra bookings.');
    await planner.selectOption('codex');
    await expect(dialog).toContainText('one extra Codex call');
    expect(posts).toEqual([]);
    await submit.click();
    await expect(dialog.getByRole('status')).toContainText('Codex');
    await expect(submit).toBeDisabled();
    await expect(planner).toBeDisabled();
    await expect(repo).toBeDisabled();
    await expect(report).toBeDisabled();
    await expect.poll(() => posts).toEqual([expect.objectContaining({
      profileId: 'owned-booking', qa: 'codex', report: '3 retries make extra bookings.',
    })]);
  } finally { release(); }
  await expect(dialog.getByRole('alert')).toContainText('Could not plan this report.');
  await expect(submit).toBeEnabled();
  await expect(report).toHaveValue('3 retries make extra bookings.');
});

test('replay prepares saved cases for review without sending any draft data', async ({ page }) => {
  const { dialog, repo, planner, title, report, submit } = await openIntake(page);
  await repo.selectOption('owned-pricing');
  await report.fill('A different bug awaiting investigation.');
  await planner.selectOption('replay');
  await expect(dialog).toContainText('2 saved cases');
  await expect(dialog).toContainText('No model calls');
  await expect(title).toHaveCount(0);
  await expect(report).toHaveCount(0);
  await expect(dialog.getByText('Import a GitHub issue')).toHaveCount(0);
  await expect(submit).toBeEnabled();
  const request = nextDraft(page);
  await submit.click();
  expect((await request).postDataJSON()).toEqual({ profileId: 'owned-pricing', qa: 'replay' });
  await planner.selectOption('quick');
  await expect(report).toHaveValue('A different bug awaiting investigation.');
});

test('CI repair is opt-in for both supported and custom owned profiles',async({page})=>{
  const {repo,planner,report,submit,dialog}=await openIntake(page);
  await repo.selectOption('owned-pricing');
  await planner.selectOption('ci');
  await report.fill('Build fails on receipts');
  const first=nextDraft(page);
  await submit.click();
  expect((await first).postDataJSON().qa).toBe('ci');
  await repo.selectOption('booking-owned');
  await dialog.getByLabel('Investigate failing CI').check();
  await report.fill('Project build failed');
  const second=nextDraft(page);
  await submit.click();
  expect((await second).postDataJSON().qa).toBe('ci');
});
