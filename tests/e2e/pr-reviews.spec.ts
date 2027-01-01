import {test,expect} from '@playwright/test';
import type {ReviewPage,PullReview} from '../../src/repository/pr-review-types';
import type {PrJob} from '../../src/repository/pr-job-types';

const skill={id:'a'.repeat(64),name:'edge-cases',description:'Check races and retries.',content:'# Edge cases\n<img src=x onerror=alert(1)>\nCheck concurrent booking.',origins:['Codex','Claude']};
const categories=['business','security','simulation','regression','mutation','edgeCases','performance','compatibility','architecture','release'] as const;
const report:PullReview={
  id:'review-1',checkId:'check-1',at:'2026-12-28T10:00:00Z',title:'Totals <script>alert(1)</script>',fingerprint:'f'.repeat(64),scope:'saved-patterns',stale:false,
  identity:{repository:'owner/pricing',pull:7,base:'a'.repeat(40),head:'b'.repeat(40),configurationHash:'c'.repeat(64),policyHash:'d'.repeat(64),datasetHash:'e'.repeat(64),skillsHash:'f'.repeat(64)},
  assessment:{score:null,coverage:10,verdict:'blocked',blockers:['The saved total check failed.'],missing:categories.filter(c=>c!=='regression'),categories:categories.map(category=>({category,status:category==='regression'?'failed':'pending',detail:category==='regression'?'Expected 20, observed 30.':'Required verification has not run.'}))},
};

test('an owner imports a skill, approves its prompt and saves an evidence policy',async({page})=>{
  const sent:Record<string,unknown>[]=[];
  const state:ReviewPage={profileId:'pricing',configurationHash:'c'.repeat(64),skills:[],policyStale:false,reports:[]};
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'pricing',name:'Pricing'}]}));
  await page.route('**/api/repositories/reviews*',r=>{
    if(r.request().method()==='POST'){
      const body=r.request().postDataJSON();sent.push(body);
      if(body.action==='discover')state.discovered=[skill];
      if(body.action==='import')state.skills=[{...skill,approved:false,importedAt:'2026-12-28T10:00:00Z'}];
      if(body.action==='approve')state.skills=[{...state.skills[0],approved:body.approved}];
      if(body.action==='policy')state.policy={version:1,configurationHash:state.configurationHash,policy:{version:1,required:[...categories],skillIds:body.skillIds}};
      if(body.action==='assess')state.reports=[report];
    }
    return r.fulfill({json:state});
  });
  await page.goto('/');
  await page.getByRole('link',{name:'PR reviews',exact:true}).click();
  await page.getByRole('button',{name:'Discover local skills'}).click();
  await page.getByRole('button',{name:'Import edge-cases'}).click();
  const library=page.getByRole('region',{name:'Skill library'});
  await library.getByText('View prompt').click();
  await expect(library.getByText(skill.content,{exact:true})).toBeVisible();
  expect(await library.locator('img').count()).toBe(0);
  await library.getByRole('button',{name:'Approve edge-cases'}).click();
  await page.getByLabel('Use edge-cases').check();
  await page.getByRole('button',{name:'Save review policy'}).click();
  await expect(page.getByRole('region',{name:'Review policy'})).toContainText('Policy version 1');
  await page.getByRole('button',{name:'Refresh assessments'}).click();
  const result=page.getByRole('region',{name:'PR #7 review'});
  await expect(result).toContainText('Changes required');
  await expect(result).toContainText('Score unavailable');
  await expect(result).toContainText('Saved pattern evidence only');
  await expect(result).toContainText('Expected 20, observed 30.');
  await expect(result).toContainText('Totals <script>alert(1)</script>');
  expect(await result.locator('script').count()).toBe(0);
  const base={profileId:'pricing',configurationHash:'c'.repeat(64)};
  expect(sent).toEqual([
    {...base,action:'discover'}, {...base,action:'import',skillId:skill.id},
    {...base,action:'approve',skillId:skill.id,approved:true},
    {...base,action:'policy',skillIds:[skill.id],version:0}, {...base,action:'assess'},
  ]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(process.env.REVIEW_SHOT)await page.screenshot({path:process.env.REVIEW_SHOT,fullPage:true});
});

test('a policy conflict keeps the draft visible and offers a fresh server snapshot',async({page})=>{
  let loads=0;
  const state:ReviewPage={profileId:'pricing',configurationHash:'c'.repeat(64),skills:[{...skill,approved:true,importedAt:'2026-12-28T10:00:00Z'}],policyStale:false,reports:[{...report,stale:true}]};
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'pricing',name:'Pricing'}]}));
  await page.route('**/api/repositories/reviews*',r=>{
    if(r.request().method()==='POST')return r.fulfill({status:409,json:{error:'The policy changed in another session. Reload before saving.'}});
    loads++;return r.fulfill({json:state});
  });
  await page.goto('/#/reviews');
  await page.getByLabel('Use edge-cases').check();
  await page.getByRole('button',{name:'Save review policy'}).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('policy changed');
  await expect(page.getByLabel('Use edge-cases')).toBeChecked();
  await expect(page.getByRole('region',{name:'PR #7 review'})).toContainText('Outdated evidence');
  await page.getByRole('button',{name:'Reload review'}).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await expect.poll(()=>loads).toBe(2);
});

test('visitors cannot open private PR reviews or their API',async({page})=>{
  await page.goto('/#/reviews');
  await expect(page.getByRole('button',{name:'Sign in to view PR reviews'})).toBeVisible();
  await expect(page.getByRole('link',{name:'PR reviews',exact:true})).toHaveCount(0);
  expect((await page.request.get('/api/repositories/reviews?profileId=pricing')).status()).toBe(401);
});

test('an owner with no registered repositories sees the setup state',async({page})=>{
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[]}));
  await page.goto('/#/reviews');
  await expect(page.getByText('Register a repository to prepare PR reviews.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Save review policy'})).toHaveCount(0);
});

test('a slow previous repository cannot replace the newly selected review',async({page})=>{
  const asked:string[]=[];
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'pricing',name:'Pricing'},{id:'other',name:'Other'}]}));
  await page.route('**/api/repositories/reviews*',async r=>{
    const profileId=new URL(r.request().url()).searchParams.get('profileId')!;
    asked.push(profileId);
    if(profileId==='pricing')await new Promise(resolve=>setTimeout(resolve,300));
    const state:ReviewPage={profileId,configurationHash:'c'.repeat(64),skills:profileId==='pricing'?[{...skill,approved:true,importedAt:'2026-12-28T10:00:00Z'}]:[],policyStale:false,reports:[]};
    await r.fulfill({json:state}).catch(()=>{});
  });
  await page.goto('/#/reviews');
  await expect.poll(()=>asked.includes('pricing')).toBe(true);
  await page.getByRole('combobox',{name:'Repository',exact:true}).selectOption('other');
  await expect(page.getByRole('region',{name:'Skill library'})).toContainText('No skill snapshots imported yet.');
  await expect.poll(()=>asked.includes('other')).toBe(true);
  await expect(page.getByRole('combobox',{name:'Repository',exact:true})).toHaveValue('other');
  await expect(page.getByLabel('Use edge-cases')).toHaveCount(0);
});

test('reload retries a failed repository inventory',async({page})=>{
  let inventories=0;
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>{
    inventories++;
    return inventories===1?r.fulfill({status:503,json:{error:'Repository inventory is temporarily unavailable.'}}):r.fulfill({json:[{id:'pricing',name:'Pricing'}]});
  });
  const state:ReviewPage={profileId:'pricing',configurationHash:'c'.repeat(64),skills:[],policyStale:false,reports:[]};
  await page.route('**/api/repositories/reviews*',r=>r.fulfill({json:state}));
  await page.goto('/#/reviews');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Repository inventory is temporarily unavailable.');
  await page.getByRole('button',{name:'Reload review'}).click();
  await expect(page.getByRole('region',{name:'Skill library'})).toContainText('No skill snapshots imported yet.');
  await expect(page.getByRole('combobox',{name:'Repository',exact:true})).toHaveValue('pricing');
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  expect(inventories).toBe(2);
});

const job:PrJob={id:'job-1',profileId:'pricing',identity:report.identity,title:'Booking reservation',fingerprint:'f'.repeat(64),status:'queued',attempts:0,createdAt:'2026-12-28T10:00:00Z',updatedAt:'2026-12-28T10:00:00Z'};
const configuredState=():ReviewPage=>({
  profileId:'pricing',configurationHash:'c'.repeat(64),skills:[{...skill,approved:true,importedAt:'2026-12-28T10:00:00Z'}],
  policy:{version:1,configurationHash:'c'.repeat(64),policy:{version:1,required:[...categories],skillIds:[skill.id]}},
  policyStale:false,reports:[],automation:{enabled:false},jobs:[],execution:{configured:true,available:true},
});

test('automatic reviews show queued work, preserve a skill draft while polling and display isolated evidence',async({page})=>{
  const state=configuredState(),sent:Record<string,unknown>[]=[];
  const isolated:PullReview={...report,scope:'isolated-pr',identity:{...report.identity,merged:'9'.repeat(40)},changedFiles:['src/booking.ts'],checks:[{
    id:'reservation-check',category:'business',revision:'merged',repeat:1,status:'failed',detail:'Two reservations were created.',stdout:'Expected 1 reservation, observed 2. <script>alert(1)</script>',stderr:'',code:1,durationMs:140,
  }]};
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'pricing',name:'Pricing'}]}));
  await page.route('**/api/repositories/reviews*',r=>{
    if(r.request().method()==='POST'){
      const body=r.request().postDataJSON();sent.push(body);
      if(body.action==='automatic')state.automation={enabled:body.enabled};
      if(body.action==='poll')state.jobs=[job];
      if(body.action==='run')state.jobs=[{...job,status:'running',attempts:1}];
    }else if(state.jobs?.[0]?.status==='running'){
      state.jobs=[{...job,status:'completed',attempts:1,reportId:isolated.id}];state.reports=[isolated];
    }
    return r.fulfill({json:state});
  });
  await page.goto('/#/reviews');
  const automatic=page.getByRole('region',{name:'Automatic PR reviews'});
  await automatic.getByRole('button',{name:'Turn on automatic reviews'}).click();
  await page.getByLabel('Use edge-cases').uncheck();
  await automatic.getByRole('button',{name:'Check open pull requests'}).click();
  const queue=page.getByRole('region',{name:'Review jobs'});
  await expect(queue).toContainText('Queued');
  await automatic.getByRole('button',{name:'Run next queued review'}).click();
  await expect(queue).toContainText('Running');
  await expect(queue).toContainText('Completed',{timeout:7000});
  await expect(page.getByLabel('Use edge-cases')).not.toBeChecked();
  const result=page.getByRole('region',{name:'PR #7 review'});
  await expect(result).toContainText('Isolated PR verification');
  await expect(result).toContainText('Merged tree');
  await result.getByText('Command evidence').click();
  await result.getByText('reservation-check · merged · repeat 1').click();
  await expect(result).toContainText('Expected 1 reservation, observed 2. <script>alert(1)</script>');
  expect(await result.locator('script').count()).toBe(0);
  expect(sent.map(value=>value.action)).toEqual(['automatic','poll','run']);
});

test('an owner can cancel queued work and retry an incomplete job within its attempt limit',async({page})=>{
  const state=configuredState(),sent:Record<string,unknown>[]=[];
  state.jobs=[job,{...job,id:'job-2',identity:{...job.identity,pull:8},status:'incomplete',attempts:1,error:'Worker connection failed.'},{...job,id:'job-3',identity:{...job.identity,pull:9},status:'failed',attempts:3,error:'Attempt limit reached.'}];
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'pricing',name:'Pricing'}]}));
  await page.route('**/api/repositories/reviews*',r=>{
    if(r.request().method()==='POST'){
      const body=r.request().postDataJSON();sent.push(body);
      state.jobs=state.jobs!.map(item=>item.id===body.jobId?{...item,status:body.action==='cancel-job'?'cancelled':'queued'}:item);
    }
    return r.fulfill({json:state});
  });
  await page.goto('/#/reviews');
  const first=page.getByRole('article',{name:'PR #7 job'});
  await first.getByRole('button',{name:'Cancel review'}).click();
  await expect(first).toContainText('Cancelled');
  const second=page.getByRole('article',{name:'PR #8 job'});
  await expect(second).toContainText('Worker connection failed.');
  await second.getByRole('button',{name:'Retry review'}).click();
  await expect(second).toContainText('Queued');
  await expect(page.getByRole('article',{name:'PR #9 job'}).getByRole('button',{name:'Retry review'})).toHaveCount(0);
  expect(sent.map(({action,jobId})=>({action,jobId}))).toEqual([{action:'cancel-job',jobId:'job-1'},{action:'retry-job',jobId:'job-2'}]);
});

test('an unavailable execution worker keeps required checks incomplete and cannot start a job',async({page})=>{
  const state=configuredState();
  state.execution={configured:true,available:false,reason:'Configure an immutable PR worker image and start Docker.'};
  state.automation={enabled:true,problem:'Waiting for an isolated worker.'};state.jobs=[{...job,status:'incomplete',attempts:1,error:'Isolated worker unavailable.'}];
  state.reports=[{...report,scope:'isolated-pr',assessment:{...report.assessment,verdict:'incomplete',blockers:[]}}];
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'pricing',name:'Pricing'}]}));
  await page.route('**/api/repositories/reviews*',r=>r.fulfill({json:state}));
  await page.goto('/#/reviews');
  const automatic=page.getByRole('region',{name:'Automatic PR reviews'});
  await expect(automatic).toContainText('Configure an immutable PR worker image and start Docker.');
  await expect(automatic.getByRole('button',{name:'Run next queued review'})).toBeDisabled();
  await expect(page.getByRole('region',{name:'PR #7 review'})).toContainText('Score unavailable');
  await expect(page.getByRole('region',{name:'PR #7 review'})).toContainText('Review incomplete');
});
