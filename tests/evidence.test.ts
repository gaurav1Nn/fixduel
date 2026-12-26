import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { evaluate } from '../src/core/evaluator';
test('broken API responses are infrastructure failure, never bug reproduction',async()=>{
 const server=createServer((q,r)=>r.end('not-json'));await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{const port=(server.address() as any).port;const result=await evaluate(`http://127.0.0.1:${port}`,'test');assert.equal(result.passed,false);assert.ok(result.infrastructureError);assert.equal(result.trials,0);}finally{server.close();}
});
