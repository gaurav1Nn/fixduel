import { test, expect } from '@playwright/test';

const makeRun = (overrides: Record<string, unknown> = {}) => ({
  id: '11111111-1111-1111-1111-111111111111',
  title: 'Two people can book the final seat',
  report: 'Concurrent bookings oversell capacity.',
  fixture: 'booking',
  status: 'ready',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  criteria: ['Only one user can reserve the final seat.'],
  sourceHash: 'abcdef1234567890',
  selectedCandidate: 'a',
  backend: 'local',
  agent: 'codex',
  resources: [],
  cleanupPending: [],
  isPublic: true,
  cancelRequested: false,
  baseline: {
    checks: [{ id: 'race', name: 'Prevent concurrent overselling', passed: false, detail: 'Oversold', durationMs: 12 }],
    passed: false,
    startedAt: new Date().toISOString(),
    durationMs: 25,
    suiteHash: 'suite123456789',
    trials: 5,
  },
  candidates: [
    {
      id: 'a',
      name: 'Candidate A',
      strategy: 'Minimal correction',
      status: 'passed',
      files: [{ path: 'booking.mjs', content: 'export class BookingService {}' }],
      diff: '--- baseline/booking.mjs\n+++ Candidate A/booking.mjs\n@@ -1 +1 @@\n-old\n+new',
      patchHash: '123456789abcdef',
      evaluatedPatchHash: '123456789abcdef',
      reasoning: 'Uses BEGIN IMMEDIATE transaction.',
      evaluation: {
        checks: [{ id: 'race', name: 'Prevent concurrent overselling', passed: true, detail: '5/5 passed', durationMs: 10 }],
        passed: true,
        startedAt: new Date().toISOString(),
        durationMs: 20,
        suiteHash: 'suite123456789',
        trials: 5,
      },
    },
    {
      id: 'b',
      name: 'Candidate B',
      strategy: 'Independent alternative',
      status: 'failed',
      files: [],
      diff: '',
    },
  ],
  ...overrides,
});

async function mockApi(page: import('@playwright/test').Page, runs: Array<Record<string, unknown>>, options: { fail?: () => boolean } = {}) {
  await page.route('**/api/integrations', async route => {
    if (options.fail?.()) return route.abort('failed');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ owner: true, backend: 'local', agent: 'codex', sprites: false, model: true, github: true, box: false, voice: false }),
    });
  });
  await page.route('**/api/runs', async route => {
    if (options.fail?.()) return route.abort('failed');
    if (route.request().method() === 'POST') {
      const body = JSON.parse(route.request().postData() || '{}');
      const created = makeRun({ id: '99999999-9999-9999-9999-999999999999', title: body.title, report: body.report, status: 'awaiting_approval', selectedCandidate: undefined });
      runs.unshift(created);
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(runs) });
  });
  await page.route('**/api/runs/*', async route => {
    if (options.fail?.()) return route.abort('failed');
    const id = route.request().url().split('/').pop();
    const run = runs.find(r => r.id === id) || runs[0];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ run, events: [] }) });
  });
}

test('UI-01 shows stages, exact diff, and destination before publishing', async ({ page }) => {
  const run = makeRun({ approvedRepo: 'owner/demo', approvedBase: 'main' });
  await mockApi(page, [run]);
  await page.goto('/');
  await page.locator('.runs-table .table-row').filter({ hasText: 'Two people can book the final seat' }).click();
  await expect(page.getByText('Execution pipeline')).toBeVisible();
  await page.getByRole('tab', { name: 'Changes' }).click();
  await expect(page.getByText('+new')).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByRole('button', { name: /Review & publish/i }).click();
  await expect(page.getByRole('dialog').getByText('owner/demo (main)')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('123456789')).toBeVisible();
});

test('UI-02 distinguishes passed, failed, not reproduced, neither passed and cancelled labels', async ({ page }) => {
  const runs = [
    makeRun({ id: 'a1111111-1111-1111-1111-111111111111', title: 'Published fix', status: 'published', reason: undefined }),
    makeRun({ id: 'b2222222-2222-2222-2222-222222222222', title: 'Failed run', status: 'failed', reason: undefined, selectedCandidate: undefined }),
    makeRun({ id: 'c3333333-3333-3333-3333-333333333333', title: 'No repro run', status: 'failed', reason: 'not_reproduced', selectedCandidate: undefined }),
    makeRun({ id: 'd4444444-4444-4444-4444-444444444444', title: 'Cancelled run', status: 'cancelled', reason: undefined, selectedCandidate: undefined }),
    makeRun({ id: 'e5555555-5555-5555-5555-555555555555', title: 'Neither run', status: 'ready', reason: 'neither_passed', selectedCandidate: undefined }),
  ];
  await mockApi(page, runs);
  await page.goto('/');
  await expect(page.getByText('Published', { exact: true })).toBeVisible();
  await expect(page.getByText('Failed', { exact: true })).toBeVisible();
  await expect(page.getByText('Not reproduced', { exact: true })).toBeVisible();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(page.getByText('Neither passed', { exact: true })).toBeVisible();
  const notReproRow = page.getByRole('button', { name: /No repro run/ }).locator('.tag');
  await expect(notReproRow).not.toHaveClass(/\bgreen\b/);
  const neitherRow = page.getByRole('button', { name: /Neither run/ }).locator('.tag');
  await expect(neitherRow).not.toHaveClass(/\bgreen\b/);
});

test('UI-03 escapes script tags in title, report and diff', async ({ page }) => {
  let alertFired = false;
  page.on('dialog', () => { alertFired = true; });
  const xss = '<script>alert("xss")</script>';
  const run = makeRun({
    title: `Bug ${xss}`,
    report: `Report ${xss}`,
    candidates: [
      {
        id: 'a',
        name: 'Candidate A',
        strategy: 'Minimal',
        status: 'passed',
        files: [{ path: 'booking.mjs', content: xss }],
        diff: `+${xss}`,
        patchHash: '123456789abcdef',
        evaluatedPatchHash: '123456789abcdef',
      },
      { id: 'b', name: 'Candidate B', strategy: 'Alt', status: 'pending', files: [], diff: '' },
    ],
  });
  await mockApi(page, [run]);
  await page.goto('/');
  const row = page.locator('.runs-table .table-row').filter({ hasText: `Bug ${xss}` });
  await expect(row).toBeVisible();
  await row.click();
  await page.getByRole('tab', { name: 'Changes' }).click();
  await expect(page.getByText(`+${xss}`)).toBeVisible();
  expect(alertFired).toBe(false);
});

test('UI-04 refreshing during a run keeps showing stage and does not start a new run', async ({ page }) => {
  let postCount = 0;
  const activeRun = makeRun({ status: 'repairing', selectedCandidate: undefined });
  await mockApi(page, [activeRun]);
  page.on('request', req => {
    if (req.url().endsWith('/api/runs') && req.method() === 'POST') postCount++;
  });
  await page.goto('/');
  await page.locator('.runs-table .table-row').filter({ hasText: 'Two people can book the final seat' }).click();
  await expect(page.getByText('Repairing').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Repairing').first()).toBeVisible();
  expect(postCount).toBe(0);
});

test('UI-05 shows disconnected banner when server stops and recovers when it returns', async ({ page }) => {
  let offline = false;
  await mockApi(page, [makeRun()], { fail: () => offline });
  await page.goto('/');
  await expect(page.locator('.runs-table .table-row').filter({ hasText: 'Two people can book the final seat' })).toBeVisible();
  offline = true;
  await expect(page.getByText(/Disconnected from server/i)).toBeVisible({ timeout: 6000 });
  offline = false;
  await expect(page.getByText(/Disconnected from server/i)).toBeHidden({ timeout: 6000 });
});

test('UI-06 core controls are reachable via keyboard with visible focus', async ({ page }) => {
  await mockApi(page, [makeRun()]);
  await page.goto('/');
  await page.keyboard.press('Tab');
  const focused = page.locator(':focus');
  await expect(focused).toBeVisible();
  await page.getByRole('button', { name: /Start a duel/i }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('UI-08 headline word is written once, reads as plain text, and is shown at once under reduced motion', async ({ page }) => {
  await mockApi(page, []);
  const strokesLeft = () => page.locator('.written mask path').evaluateAll((paths) => paths.map((path) => parseFloat(getComputedStyle(path).strokeDashoffset)));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Two fixes enter. The best one ships.');
  await expect(page.locator('.written mask path')).toHaveCount(2);
  expect((await strokesLeft())[1]).toBeGreaterThan(0);
  await expect.poll(strokesLeft).toEqual([0, 0]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(page.locator('.written mask path')).toHaveCount(2);
  expect(await strokesLeft()).toEqual([0, 0]);
});

test('leaving a run closes its publication dialog', async ({ page }) => {
  const run = makeRun({approvedRepo:'owner/demo',approvedBase:'main'});
  await mockApi(page, [run]);
  await page.goto(`/#/runs/${run.id}`);
  await page.getByRole('button', {name:'Review & publish'}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(() => { window.location.hash = '/connections'; });
  await expect(page.getByRole('heading', {name:'Connections',exact:true})).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(id => { window.location.hash = `/runs/${id}`; }, run.id);
  await expect(page.getByRole('heading', {name:run.title,exact:true})).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('OpenAI connections show the correct provider setup instructions', async ({ page }) => {
  await page.route('**/api/integrations', route => route.fulfill({json:{owner:true,backend:'local',agent:'openai',sprites:false,model:false,github:false}}));
  await page.route('**/api/runs', route => route.fulfill({json:[]}));
  await page.goto('/#/connections');
  const model = page.locator('.connections li').filter({has:page.getByRole('heading',{name:'AI model'})});
  await expect(model).toContainText('OPENAI_API_KEY');
  await expect(model).toContainText('PROOF_MODEL');
});
