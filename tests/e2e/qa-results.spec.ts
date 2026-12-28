import {test,expect,type Page} from '@playwright/test';
import {reviewFixture} from '../helpers/repository-review';
import type {Run} from '../../src/core/types';

async function open(page:Page,run:Run){
  await page.route('**/api/integrations',r=>r.fulfill({json:{owner:true,backend:'local'}}));
  await page.route('**/api/runs',r=>r.fulfill({json:[run]}));
  await page.route('**/api/runs/*',r=>r.fulfill({json:{run,events:[]}}));
  await page.goto('/#/runs/'+run.id);
}

test('memory distinguishes a failing replay from a repair and links to the original verified run',async({page})=>{
  const run=reviewFixture(),sourceRun='57777777-7777-4777-8777-777777777777';
  run.status='checked';run.selectedCandidate=undefined;run.candidates.forEach(c=>{c.status='pending';c.evaluation=undefined;});
  run.qa={mode:'replay',tokens:0,runnerHash:'test',cases:[{id:'total',name:'Regression · Two $10 items cost $20',input:{kind:'charge',quantity:2,cents:1000},sourceRun,sourceRevision:'2'.repeat(40)}]};
  Object.assign(run.repositoryReport!,{status:'checked',generation:'none',candidates:[],tokens:0});
  await open(page,run);
  const memory=page.getByRole('region',{name:'Regression memory'});
  await expect(memory).toContainText('1 of 1 saved cases failed');
  await expect(memory).toContainText('Expected 20, observed 30');
  await expect(memory.getByRole('link')).toHaveAttribute('href','#/runs/'+sourceRun);
  await expect(page.getByText('Compare the fixes')).toHaveCount(0);
  await expect(page.getByText(/No model calls/)).toBeVisible();
  await expect(page.getByRole('link',{name:'Download evidence report'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('CI mode shows the failed original command alongside independently rerun checks',async({page})=>{
  const run=reviewFixture();
  run.qa={mode:'ci',tokens:0,runnerHash:'test',cases:[]};
  run.repositoryReport!.baselineCommands=[{name:'build',argv:['node','build'],durationMs:25,code:1,stdout:'',stderr:'Cannot build receipt'}];
  await open(page,run);
  await expect(page.getByRole('region',{name:'Original CI results'})).toContainText('Cannot build receipt');
  await page.getByRole('tab',{name:'Evidence',exact:true}).click();
  await expect(page.getByText('Independent build — Passed')).toHaveCount(2);
});

test('the owner sees the cost and the exact generated rule before starting a repair',async({page})=>{
  const run=reviewFixture();
  run.status='awaiting_approval';run.repositoryReport=undefined;run.baseline=undefined;
  run.qa={mode:'codex',tokens:809,runnerHash:'test',cases:[{id:'report-case',name:'Reported case · 3 × $12.49 must cost $37.47.',input:{kind:'charge',cents:1249,quantity:3}}]};
  run.criteria.push(run.qa.cases[0].name);
  await open(page,run);
  await expect(page.getByText(/809 reported tokens/)).toBeVisible();
  await expect(page.getByText(/3 × \$12.49 must cost \$37.47/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Approve and start'})).toBeDisabled();
});
