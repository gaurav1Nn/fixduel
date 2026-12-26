import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store';
import { PreviewPool } from '../src/core/resources';
test('a previous preview is disposed before another run consumes worker slots',async()=>{
 const s=new Store(':memory:'),r=s.create({title:'bug',report:'race',fixture:'booking'}),deleted:string[]=[];
 const pool=new PreviewPool();pool.retain(r.id,{id:'preview',evaluationToken:''},{destroy:async(w:any)=>{deleted.push(w.id);}} as any,s);
 await pool.clear(s);await pool.clear(s);assert.deepEqual(deleted,['preview']);
});
