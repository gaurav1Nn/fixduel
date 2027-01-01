import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOwner,requireOwner,body } from '../src/core/http';
test('mutations require exact owner credentials and the configured origin',()=>{
  const previous=process.env.PROOF_OWNER_TOKEN;process.env.PROOF_OWNER_TOKEN='owner-test-secret';
  try{
    assert.equal(isOwner(new Request('https://proof.example/api/runs')),false);
    assert.equal(isOwner(new Request('https://proof.example/api/runs',{headers:{authorization:'Bearer owner-test-secret-extra'}})),false);
    assert.doesNotThrow(()=>requireOwner(new Request('https://proof.example/api/runs',{headers:{cookie:'proof_owner=owner-test-secret',origin:'https://proof.example'}})));
    assert.throws(()=>requireOwner(new Request('https://proof.example/api/runs',{headers:{authorization:'Bearer owner-test-secret',origin:'https://evil.example'}})),/origin/);
  }finally{if(previous===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=previous;}
});
test('oversized and malformed intake bodies are rejected',async()=>{
  await assert.rejects(body(new Request('http://localhost',{method:'POST',body:'x'.repeat(12001)})),/too large/);
  await assert.rejects(body(new Request('http://localhost',{method:'POST',body:'invalid'})),/JSON/);
});
