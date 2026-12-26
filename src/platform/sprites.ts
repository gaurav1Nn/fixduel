import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { command } from '../core/process';
import type { CommandResult, Sandbox, Workspace } from './types';
import { waitReady } from './local';
export function flyctlBinary(){return process.env.FLYCTL_BIN||(existsSync(resolve('tools/flyctl'))?resolve('tools/flyctl'):'flyctl');}
export function assertOwnedName(name:string,prefix:string){if(!new RegExp(`^${prefix}-[a-z0-9-]+$`).test(name))throw new Error('Resource ownership mismatch.');}
export function serviceDefinition(token:string){return {description:'Proof owned booking fixture',endpoint:{port:8080,protocol:'http'},process:{argv:['node','/home/sprite/proof-fixture/server.mjs'],cwd:'/home/sprite/proof-fixture',env:{PORT:'8080',HOST:'0.0.0.0',EVALUATION_TOKEN:token}},desired_state:'running'};}
export function parseExec(text:string):CommandResult {
  const events=text.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
  for(const e of events)if(e.type==='error'||e.error)throw new Error(e.error?.message||e.error||'Sprite command failed.');
  const e=events.findLast(e=>e.type==='exec');if(!e)throw new Error('Sprite returned no command result.');
  if(e.exit_status!==0)throw new Error(e.stderr||`Sprite exited with ${e.exit_status}.`);
  if(e.truncated)throw new Error('Sprite output was truncated.');
  return {stdout:e.stdout||'',stderr:e.stderr||'',exitCode:e.exit_status};
}
export class SpriteApi {
  constructor(private token=process.env.SPRITE_TOKEN||process.env.SPRITES_TOKEN,private org=process.env.FLY_ORG||'personal'){}
  async call(path:string,method='GET',body?:unknown):Promise<string>{
    if(!path.startsWith('/v1/'))throw new Error('Invalid platform API path.');
    if(this.token){const r=await fetch(`https://api.sprites.dev${path}`,{method,headers:{Authorization:`Bearer ${this.token}`,'Sprites-Api-Version':'2026-12-01','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(600_000)});const text=await r.text();if(!r.ok)throw new Error(`Sprites ${r.status}: ${text.slice(0,500)}`);return text;}
    const args=['sprites','api','-o',this.org,path,'-X',method,'-H','Sprites-Api-Version: 2026-12-01','-H','Content-Type: application/json'];if(body)args.push('--data-binary','@-');
    const r=await command(flyctlBinary(),args,{input:body?JSON.stringify(body):undefined,timeout:610_000});if(r.code!==0)throw new Error(`Sprites API failed: ${(r.stdout||r.stderr).slice(0,800)}`);return r.stdout;
  }
  async json(path:string,method='GET',body?:unknown){return JSON.parse(await this.call(path,method,body));}
  async exec(name:string,argv:string[],timeout=60_000){return parseExec(await this.call(`/v1/sprites/${name}/exec`,'POST',{argv,stream:false,timeout_ms:Math.min(timeout,600_000),max_output_bytes:500_000}));}
}
export class SpritesSandbox implements Sandbox {
  kind='sprites' as const;private owned=new Set<string>();private checkpoint=new Map<string,string>();
  constructor(private prefix:string,public api=new SpriteApi()){}
  adopt(id:string){assertOwnedName(id,this.prefix);this.owned.add(id);return {id,evaluationToken:''};}
  private check(w:Workspace){assertOwnedName(w.id,this.prefix);if(!this.owned.has(w.id))throw new Error('Resource ownership mismatch.');}
  async create(id:string){assertOwnedName(id,this.prefix);const w={id,evaluationToken:randomBytes(24).toString('hex'),url:undefined as string|undefined};this.owned.add(id);try{const resource=await this.api.json('/v1/sprites','POST',{name:id,config:{max_cpus:2,max_ram_gb:2,idle_timeout_ms:60_000}});w.url=resource.url||resource.sprite?.url;await this.api.exec(id,['node','--version']);for(const path of ['booking.mjs','server.mjs'])await this.write(w,path,await readFile(resolve('fixtures/booking',path),'utf8'));return w;}catch(e){try{await this.destroy(w);}catch{}throw e;}}
  async fork(source:Workspace,id:string){this.check(source);assertOwnedName(id,this.prefix);let checkpoint=this.checkpoint.get(source.id);if(!checkpoint){const text=await this.api.call(`/v1/sprites/${source.id}/checkpoint`,'POST',{comment:'Proof clean owned baseline'});const events=text.trim().split('\n').map(s=>JSON.parse(s));if(events.some(e=>e.type==='error'))throw new Error('Baseline checkpoint failed.');const complete=events.findLast(e=>e.type==='complete');checkpoint=complete?.id||complete?.checkpoint_id||complete?.checkpoint?.id;if(!checkpoint){const checkpoints=await this.api.json(`/v1/sprites/${source.id}/checkpoints`);const list=Array.isArray(checkpoints)?checkpoints:checkpoints.checkpoints;checkpoint=list?.at(-1)?.id;}if(!checkpoint)throw new Error('Checkpoint ID missing.');this.checkpoint.set(source.id,checkpoint);}
    const w={id,evaluationToken:randomBytes(24).toString('hex'),url:undefined as string|undefined};this.owned.add(id);try{const r=await this.api.json(`/v1/sprites/${source.id}/fork`,'POST',{id:checkpoint,new_sprite_name:id});w.url=r.sprite?.url;return w;}catch(e){try{await this.destroy(w);}catch{}throw e;}}
  async read(w:Workspace,path:string){this.check(w);if(!['booking.mjs','server.mjs'].includes(path))throw new Error('File path is not allowed.');return (await this.api.exec(w.id,['node','-e','process.stdout.write(require("fs").readFileSync(process.argv[1],"utf8"))',`/home/sprite/proof-fixture/${path}`])).stdout;}
  async write(w:Workspace,path:string,content:string){this.check(w);if(!['booking.mjs','server.mjs'].includes(path))throw new Error('File path is not allowed.');await this.api.exec(w.id,['node','-e','const f=require("fs");f.mkdirSync("/home/sprite/proof-fixture",{recursive:true});f.writeFileSync(process.argv[1],Buffer.from(process.argv[2],"base64"))',`/home/sprite/proof-fixture/${path}`,Buffer.from(content).toString('base64')]);}
  async start(w:Workspace){this.check(w);await this.api.exec(w.id,['node','-e','const f=require("fs");for(const x of ["bookings.sqlite","bookings.sqlite-wal","bookings.sqlite-shm"])try{f.unlinkSync("/home/sprite/proof-fixture/"+x)}catch{}']);
    const response=await this.api.call(`/v1/sprites/${w.id}/services/http`,'PUT',serviceDefinition(w.evaluationToken));
    for(const event of response.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)))if(event.type==='error'||event.error)throw new Error(event.error?.message||'Fixture service failed.');
    // Owned synthetic previews are public. The coordinator never shares its token.
    await this.api.json(`/v1/sprites/${w.id}`,'PUT',{url_settings:{auth:'public'}});
    const r=await this.api.json(`/v1/sprites/${w.id}`);w.url=r.url||r.sprite?.url||w.url;if(!w.url)throw new Error('Sprite has no service URL.');await waitReady(w.url);return w.url;
  }
  async destroy(w:Workspace){if(!this.owned.has(w.id))return;this.check(w);try{await this.api.call(`/v1/sprites/${w.id}`,'DELETE');}catch(e){if(!/404|not_found/i.test(String(e)))throw e;}this.owned.delete(w.id);}
}
