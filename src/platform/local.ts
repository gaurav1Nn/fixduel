import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import type { Sandbox, Workspace } from './types';
const localState=globalThis as unknown as {proofLocalProcesses?:Map<string,ChildProcess>};
const localProcesses=()=>localState.proofLocalProcesses??=new Map<string,ChildProcess>();
export async function freePort() {return new Promise<number>((ok,fail)=>{const s=createServer();s.once('error',fail);s.listen(0,'127.0.0.1',()=>{const port=(s.address() as {port:number}).port;s.close(()=>ok(port));});});}
export async function waitReady(url:string,signal?:AbortSignal) {for(let i=0;i<100;i++){if(signal?.aborted)throw new Error('Run cancelled.');try{const r=await fetch(`${url}/health`,{signal:AbortSignal.timeout(1200)});if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Application did not become ready.');}
export class LocalSandbox implements Sandbox {
  kind='local' as const; private processes=localProcesses(); private owned=new Set<string>();
  constructor(private root=resolve(process.env.PROOF_DATA_DIR||'.proof','workspaces')){this.root=resolve(/*turbopackIgnore: true*/ root);}
  private location(w:Workspace){if(!this.owned.has(w.id)||!w.path||!resolve(w.path).startsWith(resolve(this.root)+'/'))throw new Error('Workspace ownership mismatch.');return w.path;}
  async create(id:string, onCreated?: (workspaceId: string) => void){if(!/^[a-z0-9-]+$/.test(id))throw new Error('Invalid workspace name.');const path=join(this.root,id);await mkdir(this.root,{recursive:true});await mkdir(path);this.owned.add(id);onCreated?.(id);try{await cp(resolve('fixtures/booking'),path,{recursive:true});return {id,path,evaluationToken:randomBytes(24).toString('hex')};}catch(error){await this.destroy({id,path,evaluationToken:''});throw error;}}
  async fork(source:Workspace,id:string, onCreated?: (workspaceId: string) => void){this.location(source);const w=await this.create(id,onCreated);for(const f of ['booking.mjs','server.mjs'])await this.write(w,f,await this.read(source,f));return w;}
  async read(w:Workspace,path:string){if(!['booking.mjs','server.mjs'].includes(path))throw new Error('File access is outside the owned fixture.');return readFile(join(this.location(w),path),'utf8');}
  async write(w:Workspace,path:string,content:string){if(!['booking.mjs','server.mjs'].includes(path))throw new Error('File write is outside the owned fixture.');await writeFile(join(this.location(w),path),content);}
  async start(w:Workspace, signal?: AbortSignal){signal?.throwIfAborted();const port=await freePort();const path=this.location(w);if(this.processes.has(path))throw new Error('Workspace server is already running.');let output='';const p=spawn(process.execPath,['--input-type=module','-e','process.on("disconnect",()=>process.exit(0));await import("./server.mjs");'],{cwd:path,env:{PATH:process.env.PATH,HOME:path,NODE_ENV:'test',PORT:String(port),HOST:'127.0.0.1',EVALUATION_TOKEN:w.evaluationToken},stdio:['ignore','pipe','pipe','ipc']});p.on('error',error=>{output=error.message;});p.stdout?.on('data',c=>{output=(output+c).slice(-4000);});p.stderr?.on('data',c=>{output=(output+c).slice(-4000);});this.processes.set(path,p);w.url=`http://127.0.0.1:${port}`;try{await waitReady(w.url,signal);}catch(e){await this.stop(path);if(signal?.aborted)throw e;throw new Error(`Fixture failed to start. ${output}`);}return w.url;}
  private async stop(path:string){const p=this.processes.get(path);if(p&&p.exitCode===null&&p.signalCode===null){const closed=new Promise<void>(done=>p.once('close',()=>done()));p.kill('SIGTERM');let timer:ReturnType<typeof setTimeout>|undefined;await Promise.race([closed,new Promise<void>(done=>{timer=setTimeout(done,1500);})]);clearTimeout(timer);if(p.exitCode===null&&p.signalCode===null){p.kill('SIGKILL');await closed;}}this.processes.delete(path);}
  async destroy(w:Workspace){if(!this.owned.has(w.id))return;const path=this.location(w);await this.stop(path);await rm(path,{recursive:true,force:true});this.owned.delete(w.id);}
  async deleteById(id:string){if(!/^proof-[a-f0-9]{10}-(?:a|b|eval-[ab]|preview)$/.test(id))throw new Error('Workspace ownership mismatch.');const path=join(this.root,id);await this.stop(path);await rm(path,{recursive:true,force:true});this.owned.delete(id);}
}
