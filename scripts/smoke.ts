import { Store } from '../src/core/store';
import { executeRun } from '../src/core/orchestrator';
import { resolve } from 'node:path';
async function main(){
const store=new Store(resolve(process.env.PROOF_DATA_DIR||'.proof','proof.sqlite'));
const run=store.create({fixture:'booking',title:'Two people can book the final seat',report:'Two people can both reserve capacity one. Fix concurrent overselling and repeat requests. Keep ownership and cancellation working.'});
store.approve(run.id,run.criteria);store.queue(run.id);console.log(`Running genuine end-to-end repair ${run.id}`);
const timer=setInterval(()=>{const r=store.require(run.id);console.log(r.status,r.candidates.map(c=>`${c.id}:${c.status}`).join(' '));},10_000);
await executeRun(run.id,store,new AbortController());clearInterval(timer);const result=store.require(run.id);console.log(JSON.stringify({id:result.id,status:result.status,backend:result.backend,baseline:result.baseline?.checks.map(c=>({id:c.id,passed:c.passed})),candidates:result.candidates.map(c=>({id:c.id,status:c.status,model:c.model,tokens:c.tokens,error:c.error,checks:c.evaluation?.checks.map(x=>({id:x.id,passed:x.passed,detail:x.detail}))})),error:result.error},null,2));
process.exit(result.status==='ready'&&result.candidates.some(c=>c.status==='passed')?0:1);

}
main().catch(e=>{console.error(e);process.exit(1);});
