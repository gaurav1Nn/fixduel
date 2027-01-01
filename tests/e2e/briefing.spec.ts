import {test,expect} from '@playwright/test';
import type {ProjectBrief} from '../../src/repository/briefing';

const profile={id:'owned-booking',name:'Seat reservations',revision:'b'.repeat(40),criteria:['Only one customer can reserve the last seat.'],configurationHash:'cfg'};
test('the morning briefing separates regressions, test gaps and isolated failures and keeps every repair behind approval',async({page},info)=>{
  const sent:Record<string,unknown>[]=[];
  const at=new Date().toISOString();
  const project:ProjectBrief={
    profileId:profile.id,name:profile.name,revision:profile.revision,dismissed:[],
    investigation:{version:1,configurationHash:'cfg',mode:'investigator',runnerHash:'runner',budget:8,hour:2,timeZone:'Asia/Kolkata',
      enabledAt:at,usedToday:true,paused:false,earlier:[],latest:{id:'i1',runnerHash:'runner',configurationHash:'cfg',at,status:'completed',stale:false,
        result:{seed:352,revision:profile.revision,runnerHash:'runner',proposal:'Preserve the new booking when cancellation retries arrive.',cases:[
          {id:'1',name:'Cancel, rebook, then retry the cancellation',status:'failed',detail:'Expected one active booking. Observed zero.'},
          {id:'2',name:'Reserve with a duplicate key',status:'passed',detail:'One booking.'},
          {id:'3',name:'Concurrent reservations',status:'inconclusive',detail:'Independent worker results disagreed.'},
        ]}}},
    reviews:[{profileId:profile.id,name:profile.name,repository:'owned/booking',number:42,title:'Change reservation retries',head:'c'.repeat(40),
      base:profile.revision,at,reportId:'r42',status:'regression',changedFiles:['booking.mjs'],importers:['server.mjs'],rules:profile.criteria,
      findings:[{category:'Business correctness',kind:'regression',checkId:'booking',rule:'Last seat can only be sold once',basePassed:2,mergedPassed:0,repeats:2,detail:'Two customers received a booking.'}],
      missing:['Compatibility'],proposal:'Restore the reservation guard and rerun the booking checks.'}],
  };
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[]}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[profile]}));
  await page.route('**/api/repositories/memory*',r=>r.fulfill({json:{profileId:profile.id,notes:[],recurring:[],configurationHash:'cfg'}}));
  await page.route('**/api/inbox',r=>r.fulfill({json:{items:[],watches:[]}}));
  await page.route('**/api/inbox/briefing',r=>{
    if(r.request().method()==='GET')return r.fulfill({json:[project]});
    const body=r.request().postDataJSON();sent.push(body);
    if(body.action==='dismiss')project.dismissed=body.dismiss?[body.id]:[];
    if(body.action==='configure')Object.assign(project.investigation,{mode:body.mode,budget:body.budget,version:body.version+1});
    return r.fulfill({json:{ok:true}});
  });
  await page.goto('/#/inbox');
  const brief=page.getByRole('region',{name:'Morning briefing'});
  await expect(brief).toContainText('1 new PR regression');
  await expect(brief).toContainText('1 failed scenario');
  await brief.getByText('PR #42',{exact:false}).first().click();
  await expect(brief).toContainText('Base passed 2/2');
  await expect(brief).toContainText('Merge passed 0/2');
  await expect(brief).toContainText('Compatibility');
  await expect(brief.getByRole('link',{name:'Open PR evidence'})).toHaveAttribute('href','#/reviews/owned-booking/r42');
  await expect(brief.getByText('Restore the reservation guard and rerun the booking checks.')).toBeVisible();
  if(process.env.BRIEFING_SHOT)await page.screenshot({path:process.env.BRIEFING_SHOT+'-'+info.project.name+'.png',fullPage:true});
  await brief.getByRole('button',{name:'Dismiss PR #42'}).click();
  await expect(brief.getByRole('link',{name:'Open PR evidence'})).toBeHidden();
  await brief.getByText('Dismissed reports',{exact:false}).click();
  await brief.getByRole('button',{name:'Restore PR #42'}).click();
  await page.getByLabel('Inbox repository').selectOption(profile.id);
  await brief.getByText('1 failed scenario',{exact:false}).last().click();
  await expect(brief.getByText('Independent worker results disagreed.')).toBeVisible();
  await expect(brief.getByRole('button',{name:'Prepare assignment'})).toHaveCount(0);
  const settings=page.getByRole('region',{name:'Nightly investigations'});
  await settings.getByRole('button',{name:'Edit schedule'}).click();
  await settings.getByLabel('Autonomy').selectOption('repair');
  await settings.getByLabel('Scenarios per day').fill('12');
  await settings.getByRole('button',{name:'Save schedule'}).click();
  await expect(brief.getByRole('button',{name:'Prepare assignment'})).toBeVisible();
  expect(sent.map(s=>s.action)).toEqual(['dismiss','dismiss','configure']);
  expect(sent[2]).toMatchObject({mode:'repair',hour:2,budget:12,version:1,runnerHash:'runner',timeZone:'Asia/Kolkata'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('an app listed only in the briefing offers three fixed macOS checks by opt-in and keeps assignments separate',async({page})=>{
  const sent:Record<string,unknown>[]=[];
  const at=new Date(Date.now()-86400000).toISOString(),revision='a'.repeat(40);
  const project:ProjectBrief={
    profileId:'customer-app',name:'Customer app',appChecks:true,revision,dismissed:[],reviews:[],
    investigation:{mode:'observer',version:0,configurationHash:'cfg-app',runnerHash:'mac',budget:3,hour:2,
      timeZone:'UTC',enabledAt:'',paused:false,usedToday:false,
      earlier:[{id:'older',configurationHash:'cfg-app',runnerHash:'mac',at,status:'inconclusive',stale:false}],
      latest:{id:'today',configurationHash:'cfg-app',runnerHash:'mac',at,status:'completed',stale:false,
        result:{seed:123,revision,runnerHash:'mac',proposal:'Check how simultaneous bookings are handled.',cases:[
          {id:'slot',name:'One slot',status:'failed',detail:'Two customers reserved the same slot.'},
          {id:'checkout',name:'Checkout',status:'passed',detail:'Both suites passed.'},
          {id:'swift',name:'Notifications',status:'inconclusive',detail:'Check the Swift tools.'},
        ]}}},
  };
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[]}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[profile]}));
  await page.route('**/api/inbox',r=>r.fulfill({json:{items:[],watches:[]}}));
  await page.route('**/api/inbox/briefing',r=>{
    if(r.request().method()==='GET')return r.fulfill({json:[project]});
    const body=r.request().postDataJSON();sent.push(body);
    if(body.action==='configure')Object.assign(project.investigation,{version:body.version+1,mode:body.mode,
      requested:false,hour:body.hour,timeZone:body.timeZone});
    if(body.action==='investigate')project.investigation.requested=true;
    return r.fulfill({json:{ok:true}});
  });
  await page.goto('/#/inbox');
  const repository=page.getByLabel('Inbox repository');
  await repository.selectOption(project.profileId);
  const settings=page.getByRole('region',{name:'Nightly investigations'});
  const brief=page.getByRole('region',{name:'Morning briefing'});
  await expect(settings).toContainText('Observer');
  await expect(page.getByRole('button',{name:'Assign work'})).toHaveCount(0);
  await expect(page.getByRole('region',{name:/monitoring|memory/i})).toHaveCount(0);
  await expect(settings.getByRole('button',{name:'Investigate now'})).toHaveCount(0);
  await brief.getByText('Investigation · Customer app').click();
  await expect(brief.getByText('Two customers reserved the same slot.')).toBeVisible();
  await expect(brief.getByText('Check how simultaneous bookings are handled.')).toBeVisible();
  await expect(brief).not.toContainText(/repair|assignment|Docker|seed/i);
  await settings.getByRole('button',{name:'Set schedule'}).click();
  await expect(settings.getByLabel('Autonomy').locator('option')).toHaveText(['Observer','Investigator']);
  await expect(settings.getByLabel('Scenarios per day')).toHaveCount(0);
  await expect(settings).toContainText(revision);
  await expect(settings).toContainText(/three fixed checks twice/i);
  await expect(settings).toContainText(/disposable local Convex/i);
  await expect(settings).toContainText(/React Native checkout.*simulated services/i);
  await expect(settings).toContainText(/Swift.*macOS.*no device/i);
  await expect(settings).not.toContainText(/repair|Docker|seed|price/i);
  await settings.getByLabel('Start hour').selectOption('4');
  expect(sent).toEqual([]);
  await settings.getByRole('button',{name:'Save schedule'}).click();
  await settings.getByRole('button',{name:'Investigate now'}).click();
  await expect(settings).toContainText('Waiting for a worker');
  await settings.getByRole('button',{name:'Stop investigations'}).click();
  await expect(settings.getByRole('button',{name:'Set schedule'})).toBeVisible();
  expect(sent).toMatchObject([
    {profileId:project.profileId,configurationHash:'cfg-app',action:'configure',runnerHash:'mac',version:0,mode:'investigator',budget:3,hour:4},
    {profileId:project.profileId,action:'investigate',version:1},
    {profileId:project.profileId,action:'configure',mode:'observer',budget:3,version:1},
  ]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await repository.selectOption('');
  await expect(page.getByRole('button',{name:'Assign work'})).toBeVisible();
});

test('visitors cannot read the private morning briefing or start an investigation',async({page})=>{
  expect((await page.request.get('/api/inbox/briefing')).status()).toBe(401);
  expect((await page.request.post('/api/inbox/briefing',{data:{action:'investigate'}})).status()).toBe(401);
});

test('a new confirmed regression reaches the navigation before visiting Inbox, and an obsolete warning leaves the count',async({page})=>{
  const at=new Date().toISOString();
  const project:ProjectBrief={
    profileId:profile.id,name:profile.name,revision:profile.revision,dismissed:[],reviews:[],
    investigation:{version:1,configurationHash:'cfg',mode:'investigator',runnerHash:'runner',budget:1,hour:2,timeZone:'UTC',
      enabledAt:at,usedToday:true,paused:false,earlier:[],latest:{id:'alert',runnerHash:'runner',configurationHash:'cfg',at,status:'completed',stale:false,
        result:{seed:22,revision:profile.revision,runnerHash:'runner',cases:[{id:'1',name:'Try two retries',status:'failed',detail:'Duplicate payment.'}]}}},
  };
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[]}));
  await page.route('**/api/inbox',r=>r.fulfill({json:{items:[],watches:[]}}));
  await page.route('**/api/inbox/briefing',r=>r.fulfill({json:[project]}));
  await page.goto('/');
  const inbox=page.getByRole('link',{name:'Inbox',exact:true});
  await expect(inbox.getByTitle('1 report needs attention')).toBeVisible();
  project.investigation.latest!.stale=true;
  await inbox.click();
  await expect(page.getByText('Outdated investigation')).toBeVisible();
  await expect(inbox.getByTitle('1 report needs attention')).toHaveCount(0);
});

test('the Inbox checks release readiness for the current fix without publishing it',async({page})=>{
  const version=new Date().toISOString();
  const item={id:'verified',title:'Correct the price',profileId:profile.id,revision:profile.revision,at:version,updatedAt:version,selectedCandidate:'a',status:'ready',priority:'normal',lane:'review'};
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[]}));
  await page.route('**/api/inbox',r=>r.fulfill({json:{items:[item],watches:[]}}));
  await page.route('**/api/runs/verified/release-plan',r=>{
    expect(r.request().method()).toBe('GET');
    return r.fulfill({json:{runId:item.id,revision:item.revision,updatedAt:version,candidate:'a',readyForReview:false,
      checks:[{passed:true,label:'Business checks'},{passed:false,label:'Pinned source'}]}});
  });
  await page.goto('/#/inbox');
  await expect(page.getByRole('article').filter({hasText:item.title})).toContainText('Release on hold · Pinned source');
});
