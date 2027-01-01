import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExec, assertOwnedName, serviceDefinition, SpritesSandbox } from '../src/platform/sprites';
test('a platform error inside HTTP 200 is a failed command',()=>{
  assert.throws(()=>parseExec('{"type":"error","error":{"code":"exec_timeout","message":"Timed out"}}\n'),/Timed out/);
  assert.throws(()=>parseExec('{"type":"exec","exit_status":1,"stdout":"","stderr":"Build failed"}\n'),/Build failed/);
  assert.deepEqual(parseExec('{"type":"exec","exit_status":0,"stdout":"ready","stderr":""}\n'),{stdout:'ready',stderr:'',exitCode:0});
});
test('a worker upload failure deletes a partially created resource',async()=>{
 const deleted:string[]=[];
 const api={json:async()=>({}),exec:async()=>{throw new Error('upload failed');},call:async(path:string,method:string)=>{if(method==='DELETE')deleted.push(path);return '{}';}};
 const sandbox=new SpritesSandbox('proof-partial',api as any);
 await assert.rejects(sandbox.create('proof-partial-a'),/upload failed/);
 assert.deepEqual(deleted,['/v1/sprites/proof-partial-a']);
});
test('a worker service uses the Sprites 2 process and endpoint contract',()=>{
  const service=serviceDefinition('test-token');
  assert.deepEqual(service.process.argv,['node','/home/sprite/proof-fixture/server.mjs']);
  assert.equal(service.endpoint.port,8080);
  assert.equal(service.process.env.EVALUATION_TOKEN,'test-token');
  assert.equal(service.process.cwd,'/home/sprite/proof-fixture');
});
test('cleanup cannot delete resources that do not belong to this run',()=>{
  assert.doesNotThrow(()=>assertOwnedName('proof-ab12-a','proof-ab12'));
  for(const n of ['customer-production','proof-ab123-a','proof-ab12/../other']) assert.throws(()=>assertOwnedName(n,'proof-ab12'),/ownership/i);
});
