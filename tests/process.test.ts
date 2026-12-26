import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { command } from '../src/core/process';
test('time budgets terminate a SIGTERM-ignoring command before releasing ownership',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'proof-process-')),file=join(dir,'pid');
 await assert.rejects(command(process.execPath,['-e',`require('fs').writeFileSync(${JSON.stringify(file)},String(process.pid));process.on('SIGTERM',()=>{});setInterval(()=>{},100);`],{timeout:350}),/time budget/);
 const pid=Number(await readFile(file,'utf8'));try{assert.throws(()=>process.kill(pid,0));}finally{try{process.kill(pid,'SIGKILL');}catch{}};
});
