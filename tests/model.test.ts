import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpenAIResponse } from '../src/agent/repair';
test('the model adapter accepts only completed structured repair output',()=>{
 const repair={summary:'Fixed atomic reservation',files:[{path:'booking.mjs',content:'source'}]};
 assert.deepEqual(parseOpenAIResponse({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(repair)}]}]}),repair);
 assert.throws(()=>parseOpenAIResponse({status:'incomplete',output:[]}),/incomplete/i);
 assert.throws(()=>parseOpenAIResponse({status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:'Cannot complete'}]}]}),/refused/i);
 assert.throws(()=>parseOpenAIResponse({status:'completed',output:[]}),/no repair/i);
});
