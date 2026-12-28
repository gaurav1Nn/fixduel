import {test,expect} from '@playwright/test';
import type {ProjectNote} from '../../src/repository/team-memory';

test('an owner reviews a recurring failure before saving a note, then edits and explicitly removes it',async({page})=>{
  const configurationHash='1'.repeat(64);
  const profiles=['owned-pricing','owned-booking'].map(id=>({
    id,name:id,configurationHash,revision:'a'.repeat(40),allowedPaths:['src/**'],protectedPaths:['tests/**'],
    criteria:['Use whole cents.'],checks:['typecheck','unit','build'],budgets:{attempts:3},
  }));
  const notes:ProjectNote[]=[];
  const writes:string[]=[];
  await page.route('**/api/repositories',route=>route.fulfill({json:profiles}));
  await page.route('**/api/repositories/memory**',route=>{
    const request=route.request();
    const query=new URL(request.url()).searchParams;
    const data=request.method()==='POST'?request.postDataJSON():undefined;
    const profileId=data?.profileId??query.get('profileId');
    if(data){
      expect(profileId).toBe('owned-pricing');
      expect(data.configurationHash).toBe(configurationHash);
      writes.push(data.action);
      if(data.action==='add')notes.push({id:'n',kind:data.kind,text:data.text,version:1});
      if(data.action==='update')notes[0]={id:'n',kind:data.kind,text:data.text,version:2};
      if(data.action==='delete'){expect(data.version).toBe(2);notes.splice(0);}
    }
    return route.fulfill({json:{profileId,configurationHash,notes:profileId==='owned-pricing'?notes:[],
      recurring:profileId==='owned-pricing'?[{name:'Receipt keeps cents',revisions:2}]:[]}});
  });
  expect((await page.request.post('/api/session',{data:{token:'proof-browser-test-owner'}})).ok()).toBe(true);
  await page.goto('/#/inbox');
  const picker=page.getByLabel('Inbox repository',{exact:true});
  await picker.selectOption('owned-pricing');
  const panel=page.getByRole('region',{name:'Project memory'});
  await expect(panel).toContainText('Codex');
  await panel.getByRole('button',{name:'Draft note'}).click();
  const field=panel.getByLabel('Memory note',{exact:true});
  await expect(field).toHaveValue(/Receipt keeps cents/);
  expect(writes).toEqual([]);
  await field.fill('Keep decimals on printed receipts.');
  await panel.getByRole('button',{name:'Save note'}).click();
  await expect(panel).toContainText('Keep decimals on printed receipts.');
  await panel.getByRole('button',{name:'Edit',exact:true}).click();
  await field.fill('Keep integer cents until display.');
  await panel.getByRole('button',{name:'Save note'}).click();
  await expect(panel).toContainText('Keep integer cents until display.');
  await picker.selectOption('owned-booking');
  await expect(panel).not.toContainText('Keep integer cents until display.');
  await picker.selectOption('owned-pricing');
  await panel.getByRole('button',{name:'Delete',exact:true}).click();
  expect(writes).toEqual(['add','update']);
  await panel.getByRole('button',{name:'Confirm deletion'}).click();
  await expect(panel).not.toContainText('Keep integer cents until display.');
  expect(writes).toEqual(['add','update','delete']);
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});
