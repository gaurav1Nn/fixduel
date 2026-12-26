import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { command } from '../core/process';
import type { Sandbox, Workspace } from './types';
export async function freePort() {return new Promise<number>((ok,fail)=>{const s=createServer();s.once('error',fail);s.listen(0,'127.0.0.1',()=>{const port=(s.address() as {port:number}).port;s.close(()=>ok(port));});});}
export async function waitReady(url:string,signal?:AbortSignal) {for(let i=0;i<100;i++){if(signal?.aborted)throw new Error('Run cancelled.');try{const r=await fetch(`${url}/health`,{signal:AbortSignal.timeout(1200)});if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Application did not become ready.');}
export class LocalSandbox implements Sandbox {
  kind='local' as const; private processes=new Map<string,ChildProcess>(); private owned=new Set<string>();
  constructor(private root=resolve(process.env.PROOF_DATA_DIR||'.proof','workspaces')){}
  adopt(id:string){if(!/^[a-z0-9-]+$/.test(id))throw new Error('Invalid workspace name.');this.owned.add(id);return {id,path:join(this.root,id),evaluationToken:''};}
  private location(w:Workspace){if(!this.owned.has(w.id)||!w.path||!resolve(w.path).startsWith(resolve(this.root)+'/'))throw new Error('Workspace ownership mismatch.');return w.path;}
  async create(id:string){if(!/^[a-z0-9-]+$/.test(id))throw new Error('Invalid workspace name.');const path=join(this.root,id);await mkdir(path,{recursive:true});await cp(resolve('fixtures/booking'),path,{recursive:true});this.owned.add(id);return {id,path,evaluationToken:randomBytes(24).toString('hex')};}
  async fork(source:Workspace,id:string){this.location(source);const w=await this.create(id);for(const f of ['booking.mjs','server.mjs'])await this.write(w,f,await this.read(source,f));return w;}
  async read(w:Workspace,path:string){if(!['booking.mjs','server.mjs'].includes(path))throw new Error('File access is outside the owned fixture.');return readFile(join(this.location(w),path),'utf8');}
  async write(w:Workspace,path:string,content:string){if(!['booking.mjs','server.mjs'].includes(path))throw new Error('File write is outside the owned fixture.');await writeFile(join(this.location(w),path),content);}
  async start(w:Workspace){const port=await freePort();const path=this.location(w);let output='';const p=spawn(process.execPath,['--preserve-symlinks','--preserve-symlinks-main','--permission',`--allow-fs-read=${path}`,`--allow-fs-write=${path}`,...(Number(process.versions.node.split('.')[0])>=26?['--allow-net']:[]),join(path,'server.mjs')],{cwd:path,env:{PATH:process.env.PATH,HOME:path,NODE_ENV:'test',PORT:String(port),HOST:'127.0.0.1',EVALUATION_TOKEN:w.evaluationToken},stdio:['ignore','pipe','pipe']});p.stdout?.on('data',c=>{output=(output+c).slice(-4000);});p.stderr?.on('data',c=>{output=(output+c).slice(-4000);});this.processes.set(w.id,p);await writeFile(join(path,'.proof-process.json'),JSON.stringify({pid:p.pid}));w.url=`http://127.0.0.1:${port}`;try{await waitReady(w.url);}catch{throw new Error(`Fixture failed to start. ${output}`);}return w.url;}
  async destroy(w:Workspace){if(!this.owned.has(w.id))return;const path=this.location(w);const p=this.processes.get(w.id);if(p&&p.exitCode===null){p.kill('SIGTERM');await Promise.race([new Promise<void>(r=>p.once('exit',()=>r())),new Promise(r=>setTimeout(r,1500))]);if(p.exitCode===null)p.kill('SIGKILL');}else if(!p){try{const meta=JSON.parse(await readFile(join(path,'.proof-process.json'),'utf8'));if(Number.isSafeInteger(meta.pid)&&meta.pid>1){const running=await command('ps',['-p',String(meta.pid),'-o','command=']);if(running.stdout.includes(join(path,'server.mjs'))){try{process.kill(meta.pid,'SIGTERM');}catch{}await new Promise(r=>setTimeout(r,150));try{process.kill(meta.pid,'SIGKILL');}catch{}}}}catch{}}this.processes.delete(w.id);await rm(path,{recursive:true,force:true});this.owned.delete(w.id);}
}
