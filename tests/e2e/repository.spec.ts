import {test,expect} from '@playwright/test';
import {reviewFixture} from '../helpers/repository-review';
import {publicRun} from '../../src/core/public-view';
const revision='1234567890abcdef1234567890abcdef12345678';
const summary={id:'booking-owned',name:'Owned booking repository',revision,criteria:['Only one customer books the last seat.'],allowedPaths:['booking.mjs','src/**'],protectedPaths:['tests/**','server.mjs'],checks:['typecheck','unit','build'],budgets:{attempts:3},configurationHash:'config',suiteHash:'suite'};
const run={id:'77777777-7777-4777-8777-777777777777',title:'Fix booking retries',report:'Retries duplicate a booking.',fixture:'repository',repository:summary,status:'awaiting_approval',createdAt:new Date().toISOString(),criteria:summary.criteria,backend:'local',agent:'codex',resources:[],cleanupPending:[],isPublic:false,cancelRequested:false,candidates:[{id:'a',name:'Candidate A',strategy:'Minimal',status:'pending',files:[],diff:''},{id:'b',name:'Candidate B',strategy:'Independent',status:'pending',files:[],diff:''}]};

test('an owner selects an approved repository and reviews its commit and protected files before execution',async({page})=>{
  const current=structuredClone(run);let starts=0;
  await page.route('**/api/integrations',route=>route.fulfill({json:{owner:true,backend:'local',agent:'codex',model:true,github:false}}));
  await page.route('**/api/repositories',route=>route.fulfill({json:[summary]}));
  await page.route('**/api/runs',route=>{
    if(route.request().method()==='POST'){
      const body=route.request().postDataJSON();expect(body.profileId).toBe('booking-owned');expect(body).not.toHaveProperty('profile');current.title=body.title;current.report=body.report;
      return route.fulfill({status:201,json:current});
    }
    return route.fulfill({json:[current]});
  });
  await page.route('**/api/runs/*',route=>route.fulfill({json:{run:current,events:[]}}));
  await page.route('**/api/runs/*/action',route=>{if(route.request().postDataJSON().action==='start')starts++;return route.fulfill({json:current});});
  await page.goto('/');await page.getByRole('button',{name:'Start a duel',exact:true}).click();
  await page.getByLabel('Repository',{exact:true}).selectOption('booking-owned');
  await expect(page.getByRole('dialog')).toContainText(revision);
  await page.getByLabel('Title',{exact:true}).fill('Fix booking retries');await page.getByLabel('What goes wrong?').fill('Retries duplicate a booking.');
  await page.getByRole('button',{name:'Continue to the rules'}).click();
  await expect(page.getByRole('heading',{name:'Fix booking retries',exact:true})).toBeVisible();
  await expect(page.getByText('tests/**',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Approve and start'})).toBeDisabled();expect(starts).toBe(0);
  await page.reload();await expect(page.getByRole('heading',{name:'Fix booking retries',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Approve and start'})).toBeDisabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('repository review displays multiple-file changes and independent verification evidence',async({page})=>{
  const current:any=structuredClone(run);current.status='ready';current.selectedCandidate='a';
  current.baseline={checks:[{id:'booking',name:'One booking per request',passed:false,detail:'Two bookings persisted',durationMs:1}],passed:false,suiteHash:'suite',trials:0};
  current.candidates[0]={...current.candidates[0],status:'passed',files:[{path:'src/booking.mjs',content:'fixed'},{path:'src/receipt.mjs',content:'fixed'}],diff:'diff --git a/src/booking.mjs b/src/booking.mjs\n--- a/src/booking.mjs\n+++ b/src/booking.mjs\n@@ -1 +1 @@\n-old\n+fixed\ndiff --git a/src/receipt.mjs b/src/receipt.mjs\n--- a/src/receipt.mjs\n+++ b/src/receipt.mjs\n@@ -1 +1 @@\n-old\n+fixed',evaluation:{...current.baseline,passed:true,checks:[{id:'booking',name:'One booking per request',passed:true,detail:'Exactly one booking persisted',durationMs:1}]}};
  current.repositoryReport={generation:'codex',usageKnown:true,tokens:200,candidates:[{id:'a',status:'verified',attempts:[{number:1,error:'Local checks failed.',checks:[{name:'unit',code:1,stderr:'Duplicate booking'}]},{number:2,summary:'Preserve request identity',checks:[{name:'typecheck',code:0},{name:'unit',code:0},{name:'build',code:0}],verification:{passed:true,checks:[{id:'booking',name:'One booking per request',passed:true,detail:'Exactly one booking persisted'}]}}]},{id:'b',status:'failed',attempts:[]}]};
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local',agent:'codex',model:true,github:false}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[current]}));await page.route('**/api/runs/*',r=>r.fulfill({json:{run:current,events:[]}}));
  await page.goto('/#/runs/'+run.id);
  await page.getByRole('tab',{name:'Evidence',exact:true}).click();
  await expect(page.getByText('Attempt 2',{exact:true})).toBeVisible();await expect(page.getByText('Fresh-copy verification passed',{exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Changes',exact:true}).click();
  await expect(page.getByText('src/booking.mjs',{exact:true})).toBeVisible();await expect(page.getByText('src/receipt.mjs',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('comparison explains a verified suggestion without replacing owner selection and offers a complete evidence export',async({page})=>{
  const current=reviewFixture();current.selectedCandidate='b';
  Object.assign(current.repositoryReport!.candidates[0].attempts[0],{durationMs:2000,explanation:{cause:'Quantity calculation includes an extra item.',changes:'Multiply by quantity and display the charged amount.',limitations:['Only the registered synthetic currency cases were checked.']}});
  let selectionWrites=0;
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local',agent:'codex',model:true,github:false}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[current]}));await page.route('**/api/runs/*',r=>r.fulfill({json:{run:current,events:[]}}));
  await page.route('**/api/runs/*/action',r=>{selectionWrites++;return r.fulfill({json:current});});
  await page.goto('/#/runs/'+current.id);
  await expect(page.getByText('Suggested fix A',{exact:true})).toBeVisible();
  await expect(page.getByText('Both strategies produced the same verified patch.',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Fix B passed independent verification',exact:true})).toBeVisible();
  const comparison=page.getByRole('table',{name:'Candidate comparison'});
  await expect(comparison).toContainText('2.0 s');await expect(comparison).toContainText('+2 / −2');await expect(comparison).toContainText('100');
  await expect(page.getByRole('link',{name:'Download evidence report',exact:true})).toHaveAttribute('href',`/api/runs/${current.id}/evidence`);
  await expect(page.getByText('Quantity calculation includes an extra item.',{exact:true})).toBeVisible();
  await expect(page.getByText(/Agent explanation.*independent checks/i)).toBeVisible();
  expect(selectionWrites).toBe(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('a modified patch receives no verified suggestion and visitors cannot download the full report',async({page})=>{
  const current=reviewFixture();current.candidates[0].diff+='\n+Unverified change';current.candidates[1].status='failed';
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:false,backend:'local',agent:'codex',model:true,github:false}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[current]}));await page.route('**/api/runs/*',r=>r.fulfill({json:{run:current,events:[]}}));
  await page.goto('/#/runs/'+current.id);
  await expect(page.getByText('No verified recommendation',{exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Download evidence report',exact:true})).toHaveCount(0);
});

test('a public saved result distinguishes private verification records from zero attempts or files',async({page})=>{
  const current=publicRun({...reviewFixture(),isPublic:true});
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:false,backend:'local',agent:'codex',model:true,github:false}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[current]}));await page.route('**/api/runs/*',r=>r.fulfill({json:{run:current,events:[]}}));
  await page.goto('/#/runs/'+current.id);
  await expect(page.getByRole('heading',{name:'Fix A has a saved passing result',exact:true})).toBeVisible();
  await expect(page.getByRole('table',{name:'Candidate comparison'})).toContainText('Saved pass · details private');
  await expect(page.getByText('0 attempts · 0 files changed',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Attempts unavailable · 2 files changed',{exact:true})).toHaveCount(2);
});
