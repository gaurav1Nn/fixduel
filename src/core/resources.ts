import type { Sandbox,Workspace } from '../platform/types';
import type { Store } from './store';
export class PreviewPool {
 private entries=new Map<string,{workspace:Workspace;sandbox:Sandbox;timer:ReturnType<typeof setTimeout>}>();
 constructor(private ttl=15*60_000){}
 retain(id:string,workspace:Workspace,sandbox:Sandbox,store:Store){const timer=setTimeout(()=>{void this.close(id,store).catch(e=>store.event(id,'cleanup',String(e),'warning'));},this.ttl);timer.unref();this.entries.set(id,{workspace,sandbox,timer});}
 async close(id:string,store:Store){const entry=this.entries.get(id);if(!entry)return;clearTimeout(entry.timer);await entry.sandbox.destroy(entry.workspace);this.entries.delete(id);store.mutate(id,r=>{for(const c of r.candidates)delete c.previewUrl;});store.event(id,'preview','Preview closed. Evidence and patches remain available.');}
 async clear(store:Store){for(const id of this.entries.keys())await this.close(id,store);}
}
const state=globalThis as unknown as {proofPreviewPool?:PreviewPool};
export const previews=()=>state.proofPreviewPool??=new PreviewPool();
