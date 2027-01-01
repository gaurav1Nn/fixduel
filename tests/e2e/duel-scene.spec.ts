import { expect, test, type Page } from '@playwright/test';
import type { Run } from '../../src/core/types';
import { reviewFixture } from '../helpers/repository-review';

function testingRun(): Run {
  const run = reviewFixture();
  run.status = 'repairing';
  run.selectedCandidate = undefined;
  run.repositoryReport = undefined;
  run.candidates = run.candidates.map(({ id, name, strategy }) => ({
    id, name, strategy, files: [], diff: '', status: id === 'a' ? 'evaluating' : 'pending',
  }));
  return run;
}

async function openRun(page: Page, run: Run) {
  await page.route('**/api/integrations', route => route.fulfill({ json: { owner: true, backend: 'local' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: [run] }));
  await page.route('**/api/runs/*', route => route.fulfill({ json: { run, events: [] } }));
  await page.goto('/#/runs/' + run.id);
  await expect(page.getByRole('heading', { name: run.title, exact: true })).toBeVisible();
  return page.getByRole('status', { name: 'Duel progress' });
}

test('the repository scanner follows the fix under test and stays on Overview', async ({ page }) => {
  const run = testingRun();
  const progress = await openRun(page, run);
  await expect(progress.getByRole('heading', { name: 'Testing Fix A' })).toBeVisible();
  const art = progress.locator('img').first();
  await art.scrollIntoViewIfNeeded();
  await expect(art).toBeVisible();
  await expect.poll(() => progress.locator('img').evaluateAll(images =>
    images.length > 0 && images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)
  )).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // The overall run is still repairing when the next snapshot switches to B.
  run.candidates[0] = reviewFixture().candidates[0];
  run.candidates[1].status = 'evaluating';
  await expect(progress.getByRole('heading', { name: 'Testing Fix B' })).toBeVisible();
  await page.getByRole('tab', { name: 'Evidence' }).click();
  await expect(progress).toBeHidden();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(progress.getByRole('heading', { name: 'Testing Fix B' })).toBeVisible();
});

test('booking checks start with A, respect reduced motion and stop on cancellation', async ({ page }) => {
  const run = testingRun();
  run.fixture = 'booking';
  run.repository = undefined;
  run.title = 'Two people can book the final seat';
  run.status = 'evaluating';
  run.candidates[1].status = 'evaluating';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const progress = await openRun(page, run);
  await expect(progress.getByRole('heading', { name: 'Testing Fix A' })).toBeVisible();
  await expect(progress.locator('img').first()).toBeVisible();
  expect(await progress.evaluate(element =>
    element.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')
  )).toBe(false);

  run.status = 'cancelled';
  run.cancelRequested = true;
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(progress).toBeHidden();
});

test('the review handoff keeps the source details in place and the project map accessible', async ({ page }) => {
  const run = testingRun();
  const progress = await openRun(page, run);
  await expect(progress).toBeVisible();
  const source = page.getByText('Source and rules', { exact: false });
  await source.click();
  await expect(page.getByText('Protected files', { exact: true })).toBeVisible();
  Object.assign(run, reviewFixture());
  await expect(page.getByRole('heading', { name: /passed independent verification/ })).toBeVisible();
  await expect(progress).toBeHidden();
  await expect(source).toBeVisible();
  await expect(page.getByText('Protected files', { exact: true })).toBeVisible();
  await source.click();
  await expect(page.getByText('Protected files', { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Explore project' })).toBeVisible();
});
