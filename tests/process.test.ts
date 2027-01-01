import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { command } from '../src/core/process';
test('time budgets terminate a SIGTERM-ignoring command before releasing ownership',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'proof-process-')),file=join(dir,'pid');
 await assert.rejects(command(process.execPath,['-e',`require('fs').writeFileSync(${JSON.stringify(file)},String(process.pid));process.on('SIGTERM',()=>{});setInterval(()=>{},100);`],{timeout:350}),/time budget/);
 const pid=Number(await readFile(file,'utf8'));try{assert.throws(()=>process.kill(pid,0));}finally{try{process.kill(pid,'SIGKILL');}catch{}};
});

test('multi-byte characters survive command output split across chunks',async()=>{
 const code="process.stdout.write('€'.repeat(100000));process.stderr.write('x'+'€'.repeat(3000));";
 const result=await command(process.execPath,['-e',code]);
 assert.equal(result.stdout,'€'.repeat(100000));assert.ok(!result.stderr.includes('\uFFFD'));
});
for(const signal of ['SIGTERM','SIGINT'] as const)test(`${signal} to the server also stops its running commands`,{timeout:15000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'proof-orphan-')),file=join(dir,'pid');
 const work=`require('fs').writeFileSync(${JSON.stringify(file)},String(process.pid));process.on('SIGTERM',()=>{});setInterval(()=>{},100);`;
 const parent=spawn(process.execPath,['--import','tsx','--input-type=module','-e',`import {command} from './src/core/process.ts';command(process.execPath,['-e',${JSON.stringify(work)}],{timeout:60000}).catch(()=>{});`],{stdio:'ignore'});
 const ended=new Promise<NodeJS.Signals|null>(done=>parent.once('exit',(_code,by)=>done(by)));
 let pid=0;
 try{
  while(!pid){await new Promise(done=>setTimeout(done,50));pid=Number(await readFile(file,'utf8').catch(()=>''));}
  parent.kill(signal);assert.equal(await ended,signal);
  const gone=()=>{try{process.kill(pid,0);return false;}catch{return true;}};
  for(let i=0;i<40&&!gone();i++)await new Promise(done=>setTimeout(done,50));
  assert.ok(gone(),'The command outlived its server.');
 }finally{parent.kill('SIGKILL');if(pid)try{process.kill(pid,'SIGKILL');}catch{}}
});
