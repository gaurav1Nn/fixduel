import { SpritesSandbox } from '../src/platform/sprites';
import { evaluate } from '../src/core/evaluator';
import { getStore } from '../src/core/store';
import type { Workspace } from '../src/platform/types';
async function main(){
 const sandbox=new SpritesSandbox(`proof-check-${Date.now().toString(36)}`);const owned:Workspace[]=[];
 try{
  const source=getStore().list().find(r=>r.candidates.some(c=>c.status==='passed'))?.candidates.find(c=>c.status==='passed');if(!source)throw new Error('A genuinely evaluated repair is required.');
  const prefix=`proof-check-${Date.now().toString(36)}`;
  // Keep exactly coordinator + A + B/evaluator at every point.
  const a=await sandbox.create(`${(sandbox as any).prefix}-a`);owned.push(a);console.log('Created clean cloud baseline');
  const b=await sandbox.fork(a,`${(sandbox as any).prefix}-b`);owned.push(b);console.log('Forked baseline checkpoint');await sandbox.destroy(b);
  const baseline=await evaluate(await sandbox.start(a),a.evaluationToken);console.log('Cloud baseline',baseline.checks.map(c=>`${c.id}:${c.passed}`).join(' '));if(baseline.checks.find(c=>c.id==='race')?.passed!==false)throw new Error('Cloud race was not reproduced.');
  const e=await sandbox.fork(a,`${(sandbox as any).prefix}-eval`);owned.push(e);for(const f of source.files)await sandbox.write(e,f.path,f.content);
  const result=await evaluate(await sandbox.start(e),e.evaluationToken,'.proof/cloud-evidence');console.log('Cloud repair',JSON.stringify(result));if(!result.passed)throw new Error('Cloud repair did not pass.');
 }finally{for(const w of owned.reverse())await sandbox.destroy(w);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
