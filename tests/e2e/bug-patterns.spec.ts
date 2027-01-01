import {test,expect} from '@playwright/test';
import type {PatternPage} from '../../src/repository/bug-pattern-types';

const pattern:PatternPage['patterns'][number]={
  id:'p1',kind:'charge',title:'Wrong total from price and quantity',mistake:'Quantity includes an extra item.',advice:'Multiply by the exact quantity.',
  before:[{file:'src/price.mjs',code:'price * (qty + 1)'}],after:[{file:'src/price.mjs',code:'price * qty'}],files:['src/price.mjs'],
  sourceRun:'run-1',learnedAt:'2026-12-26T10:00:00.000Z',cases:[{kind:'charge',cents:1249,quantity:3}],muted:false,
};
const check:PatternPage['checks'][number]={
  id:'c1',at:'2026-12-28T10:00:00.000Z',baseRevision:'a'.repeat(40),compared:1,tested:1,comment:'### Déjà Bug <img src=x>',
  source:{kind:'pull',number:7,title:'New totals',url:'https://github.com/owner/pricing/pull/7',head:'b'.repeat(40)},
  findings:[{patternId:'p1',level:'repeat',title:pattern.title,advice:pattern.advice,file:'src/price.mjs',line:1,code:'price * (qty + 1)',learnedFrom:'src/price.mjs',learnedAt:pattern.learnedAt,sourceRun:'run-1',proof:'Expected 37.47, observed 49.96'}],
};
test('an owner checks a pull request, sees the proof and posts the warning deliberately',async({page})=>{
  const sent:Record<string,unknown>[]=[];
  const state:PatternPage={profileId:'pricing',github:'owner/pricing',watch:{enabled:false},patterns:[pattern],warnings:[],checks:[]};
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'pricing',name:'Pricing'}]}));
  await page.route('**/api/repositories/patterns*',r=>{
    if(r.request().method()==='POST'){
      const data=r.request().postDataJSON();sent.push(data);
      if(data.action==='check'){state.checks=[check];state.warnings=[check];}
      if(data.action==='watch')state.watch={enabled:data.enabled};
      if(data.action==='comment')state.warnings=[];
      if(data.action==='comment')state.checks=[{...check,commentUrl:'https://github.com/owner/pricing/pull/7#issuecomment-1'}];
      if(data.action==='mute')state.patterns=[{...pattern,muted:data.muted}];
    }
    return r.fulfill({json:state});
  });
  await page.goto('/');
  await page.getByRole('link',{name:'Déjà Bug',exact:true}).click();
  const saved=page.getByRole('region',{name:'Saved bug patterns'});
  await expect(saved.getByRole('heading',{name:pattern.title})).toBeVisible();
  await page.getByLabel('Check a').selectOption('pull');
  await page.getByLabel('Pull request number').fill('7');
  await page.getByRole('button',{name:'Check for repeated bugs'}).click();
  const latest=page.getByRole('region',{name:'Warning for pull request #7'});
  await expect(latest).toContainText('You have made this mistake before');
  await expect(latest).toContainText('Expected 37.47, observed 49.96');
  expect(sent).toEqual([{profileId:'pricing',action:'check',pull:7}]);
  await latest.getByText('Preview the pull request comment').click();
  await expect(latest.getByText('### Déjà Bug <img src=x>')).toBeVisible();
  await latest.getByRole('button',{name:'Post this comment to GitHub'}).click();
  await expect(page.getByRole('region',{name:'Latest check'}).getByRole('link',{name:'View the warning on GitHub'})).toBeVisible();
  await saved.getByRole('button',{name:'Mute this pattern'}).click();
  await expect(saved.getByRole('button',{name:'Turn warnings on'})).toBeVisible();
  expect(sent.slice(1)).toEqual([{profileId:'pricing',action:'comment',checkId:'c1'},{profileId:'pricing',action:'mute',patternId:'p1',muted:true}]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const automatic=page.getByRole('region',{name:'Automatic checks'});
  await automatic.getByRole('button',{name:'Turn on'}).click();
  await expect(automatic).toContainText('checked within about a minute');
  expect(sent.at(-1)).toEqual({profileId:'pricing',action:'watch',enabled:true});
  if(process.env.PATTERN_SHOT)await page.screenshot({path:process.env.PATTERN_SHOT,fullPage:true});
});
test('visitors cannot see bug patterns through the navigation, direct address or API',async({page})=>{
  await page.goto('/#/patterns');
  await expect(page.getByRole('button',{name:'Sign in to view bug patterns'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Déjà Bug',exact:true})).toHaveCount(0);
  expect((await page.request.get('/api/repositories/patterns?profileId=pricing')).status()).toBe(401);
});
test('an outdated PR check keeps its evidence without offering to post a stale comment',async({page})=>{
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'pricing',name:'Pricing'}]}));
  await page.route('**/api/repositories/patterns*',r=>r.fulfill({json:{
    profileId:'pricing',github:'owner/pricing',watch:{enabled:true},patterns:[pattern],warnings:[],checks:[{...check,outdated:true}],
  }}));
  await page.goto('/#/patterns');
  const latest=page.getByRole('region',{name:'Latest check'});
  await expect(latest.getByRole('heading',{name:'Outdated check'})).toBeVisible();
  await expect(latest).toContainText('Expected 37.47, observed 49.96');
  await expect(latest.getByText('Preview the pull request comment')).toHaveCount(0);
  await expect(latest.getByText('Post this comment to GitHub')).toHaveCount(0);
});
test('the inbox announces an automatic warning and opens the right repository',async({page})=>{
  const asked:string[]=[];
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/repositories',r=>r.fulfill({json:[{id:'other',name:'Other',criteria:[]},{id:'pricing',name:'Pricing',criteria:[]}]}));
  await page.route('**/api/inbox',r=>r.fulfill({json:{items:[],watches:[],warnings:[{profileId:'pricing',name:'Pricing',number:7,title:'New totals',repeated:true}]}}));
  await page.route('**/api/repositories/patterns*',r=>{
    asked.push(new URL(r.request().url()).searchParams.get('profileId')!);
    return r.fulfill({json:{profileId:'pricing',github:'owner/pricing',watch:{enabled:true},patterns:[pattern],warnings:[{...check,automatic:true}],checks:[]}});
  });
  await page.goto('/#/inbox');
  const warnings=page.getByRole('region',{name:'Pull request warnings'});
  await expect(warnings).toContainText('Repeated bug · Pricing pull request #7');
  await warnings.getByRole('link',{name:'Review warning'}).click();
  await expect(page.getByRole('region',{name:'Warning for pull request #7'})).toContainText('checked automatically');
  expect(new Set(asked)).toEqual(new Set(['pricing']));
});
