import { getStore } from './store';
import { LocalSandbox } from '../platform/local';
import { SpritesSandbox } from '../platform/sprites';
export async function recoverCoordinator(){
 const store=getStore();store.recoverInterrupted();
 for(const run of store.all()){
  const prefix=`proof-${run.id.replaceAll('-','').slice(0,10)}`;
  const sandbox=run.backend==='sprites'?new SpritesSandbox(prefix):new LocalSandbox();
  for(const id of run.resources){if(!id.startsWith(prefix+'-'))continue;try{await sandbox.destroy(sandbox.adopt(id));}catch(e){store.event(run.id,'cleanup',`Restart cleanup needs attention for ${id}.`,'warning');}}
  store.mutate(run.id,r=>{for(const c of r.candidates)delete c.previewUrl;});
 }
}
