import {writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import type {Run} from '../core/types';
import {reviewRepository} from './review';

export function localRehearsalInput(profile:{id:string;name:string},report?:string){
  if(report!==undefined&&!report.trim())throw new Error('Provide a nonempty --report.');
  if(report===undefined&&profile.id!=='owned-pricing')throw new Error('Provide --report when rehearsing another approved repository.');
  return {title:`${profile.name} — live local repair`,report:report??'Two $10 items are charged as $30 and a receipt for $20 displays USD 21. Fix the calculation and displayed amount. Preserve zero quantities, free items and cents.'};
}

const pricingIds=['quantity-zero','quantity-one','quantity-two','rounding','free-item','receipt-zero','receipt-total','receipt-cents'];
export async function isRecordablePricingRun(run:Run):Promise<boolean>{
  if(run.repository?.id!=='owned-pricing'||run.status!=='ready'||run.repositoryReport?.generation!=='codex'||run.baseline?.passed!==false)return false;
  const ids=run.baseline.checks.map(c=>c.id);
  if(ids.length!==pricingIds.length||new Set(ids).size!==pricingIds.length||ids.some(id=>!pricingIds.includes(id)))return false;
  const review=await reviewRepository(run);
  return review.candidates.length===2&&review.candidates.every(c=>c.verified)&&run.candidates.every(c=>['src/price.mjs','src/receipt.mjs'].every(path=>c.files.some(file=>file.path===path)));
}

/** Failed or unsupported later runs must not obscure the last eligible recorded demo. */
export async function saveRehearsalPointer(directory:string,run:Run):Promise<boolean>{
  if(!await isRecordablePricingRun(run))return false;
  const temporary=join(directory,'latest.json.tmp');
  await writeFile(temporary,JSON.stringify({runId:run.id,profile:run.repository!.id,sourceCommit:run.repository!.revision},null,2),{mode:0o600});
  await rename(temporary,join(directory,'latest.json'));return true;
}
