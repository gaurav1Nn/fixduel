import type {Store} from '../core/store';
import type {ApprovedRepository} from './catalog';
import {reviewPage} from './pr-review';
import {loadPrManifest,executionInputHash} from './pr-manifest';
import {prAutomationState} from './pr-automation';
import {listPrJobs} from './pr-jobs';
import {prSandboxStatus} from './pr-sandbox';

export async function prExecutionPage(store:Store,project:ApprovedRepository){
  const page=reviewPage(store,project);
  try{
    const manifest=await loadPrManifest(project),runtime=manifest?await prSandboxStatus():{available:false,reason:'Configure a trusted PR review manifest to enable isolated verification.'};
    return {...page,jobs:listPrJobs(store,project),automation:prAutomationState(store,project),execution:{configured:!!manifest,...runtime},
      reports:page.reports.map(report=>({...report,stale:report.stale||report.scope==='isolated-pr'&&(!manifest||report.identity.datasetHash!==executionInputHash(manifest))}))};
  }catch{return {...page,reports:page.reports.map(report=>({...report,stale:report.stale||report.scope==='isolated-pr'})),jobs:listPrJobs(store,project),automation:prAutomationState(store,project),execution:{configured:false,available:false,reason:'The trusted PR review manifest is unavailable or invalid.'}};}
}
