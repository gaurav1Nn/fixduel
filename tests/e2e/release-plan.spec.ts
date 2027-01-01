import {expect,test} from '@playwright/test';
import {reviewFixture} from '../helpers/repository-review';

test('owners request the selected release plan on demand and stale impact disappears after a selection change',async({page})=>{
  const run=reviewFixture();
  let owner=true,reads=0;
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[run]}));
  await page.route('**/api/runs/*',r=>r.fulfill({json:{run,events:[]}}));
  await page.route('**/api/runs/*/release-plan',r=>{
    reads++;
    expect(r.request().method()).toBe('GET');
    const a=run.selectedCandidate==='a';
    return r.fulfill({json:{
      runId:run.id,candidate:run.selectedCandidate,revision:run.repository!.revision,patchHash:run.candidates[0].patchHash,updatedAt:run.updatedAt,
      readyForReview:a,improved:2,publication:a?'unregistered':'blocked',scripted:false,
      checks:[{label:'Verified patch',passed:a,detail:a?'All checks passed.':'Patch changed since evaluation.'}],
      impact:a?{changed:['src/receipt.mjs'],direct:['src/checkout.mjs'],indirect:['tests/checkout.spec.ts'],protectedTests:['tests/checkout.spec.ts'],partial:true,unmapped:[]}:undefined,
      rollback:a?['Confirm the deployment and reverse only the verified changes.','Rerun typecheck, unit and build.']:undefined,
    }});
  });
  await page.goto('/#/runs/'+run.id);
  const trigger=page.getByRole('button',{name:'Review release plan'});
  await expect(trigger).toBeVisible();
  expect(reads).toBe(0);
  await trigger.click();
  const panel=page.getByRole('region',{name:'Release plan'});
  await expect(panel).toContainText('Ready for owner review');
  await expect(panel).toContainText('src/checkout.mjs');
  await expect(panel).toContainText('tests/checkout.spec.ts');
  await expect(panel).toContainText('Partial map');
  await expect(panel).toContainText('Rerun typecheck');
  await expect(panel).toContainText('No GitHub destination');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  run.selectedCandidate='b';
  await expect(panel).not.toBeVisible();
  expect(reads).toBe(1);
  await trigger.click();
  await expect(panel).toContainText('Patch changed since evaluation.');
  await expect(panel).not.toContainText('Rerun typecheck');
  owner=false;
  await page.reload();
  await expect(page.getByRole('heading',{name:run.title})).toBeVisible();
  await expect(trigger).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  expect(reads).toBe(2);
});
