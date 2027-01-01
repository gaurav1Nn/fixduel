import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHubClient,parseConnector,verifyFixtureRepository,createFixtureRepository,completeFixtureRepository } from '../src/core/github';
import { readFile } from 'node:fs/promises';
test('a restricted connector cannot be mistaken for an authorized GitHub account',()=>{
 assert.throws(()=>parseConnector({match:'restricted',connector:{gateway_base_url:'http://sprite.internal/v1/gateway/github/one'}}),/access/i);
 assert.throws(()=>parseConnector({match:'available',connector:{setup_url:'https://fly.io/setup'}}),/Connect GitHub/i);
 assert.equal(parseConnector({match:'connected',connector:{gateway_base_url:'http://sprite.internal/v1/gateway/github/one'}}).gateway,'http://sprite.internal/v1/gateway/github/one');
});
test('local development calls GitHub inside only the trusted coordinator without exposing OAuth credentials',async()=>{
 let argv:string[]=[];const client=new GitHubClient({mode:'remote',coordinator:'proof-coordinator',org:'personal',gateway:'http://sprite.internal/v1/gateway/github/one'}, {exec:async(name:string,args:string[])=>{assert.equal(name,'proof-coordinator');argv=args;return {stdout:JSON.stringify({status:200,body:{login:'owner'}})};}} as any);
 assert.deepEqual(await client.request('/user'),{login:'owner'});assert.equal(argv[0],'node');assert.ok(!argv.join(' ').includes('Bearer'));
 await assert.rejects(client.request('https://evil.example'),/path/i);
});
test('a large GitHub request respects the verified 8192-byte per-argument Sprite limit',async()=>{
 let captured:string[]=[];const client=new GitHubClient({mode:'remote',coordinator:'proof-coordinator',org:'personal',gateway:'http://sprite.internal/v1/gateway/github/one'},{exec:async(_name:string,args:string[])=>{captured=args;return {stdout:JSON.stringify({status:201,body:{ok:true}})};}} as any);
 await client.request('/repos/owner/fixture/contents/server.mjs','PUT',{content:'x'.repeat(18000)});assert.ok(captured.every(a=>Buffer.byteLength(a)<=8192));assert.ok(captured.length>4);
});
test('a conflicting environment destination blocks private repository creation before any write',async()=>{
 const previous=process.env.PROOF_GITHUB_REPO;process.env.PROOF_GITHUB_REPO='owner/other';let writes=0;
 try{const client={request:async(_path:string,method='GET')=>{if(method!=='GET')writes++;return {login:'owner'};}};await assert.rejects(createFixtureRepository(client,'approved',true),/destination/i);assert.equal(writes,0);}finally{if(previous===undefined)delete process.env.PROOF_GITHUB_REPO;else process.env.PROOF_GITHUB_REPO=previous;}
});
test('repository verification rejects changed source and requires push permission',async()=>{
 const original=await readFile('fixtures/booking/booking.mjs','utf8'),server=await readFile('fixtures/booking/server.mjs','utf8');let changed=false;
 const client={request:async(path:string)=>path.endsWith('/git/ref/heads/main')?{object:{sha:'immutable'}}:path.includes('/contents/')?{content:Buffer.from(path.includes('booking.mjs')?(changed?'changed':original):server).toString('base64')}:{full_name:'owner/fixture',owner:{login:'owner'},permissions:{push:true},default_branch:'main'}};
 assert.equal((await verifyFixtureRepository(client as any,'owner/fixture')).base,'main');changed=true;await assert.rejects(verifyFixtureRepository(client as any,'owner/fixture'),/baseline/i);
});
test('creating the private demo requires exact approval and never overwrites an existing file',async()=>{
 const writes:any[]=[];const client={request:async(path:string,method='GET',data?:any)=>{writes.push({path,method,data});if(path==='/user')return {login:'owner'};if(path==='/user/repos')return {full_name:'owner/proof-fixture',default_branch:'main',html_url:'https://github.com/owner/proof-fixture'};return {};}};
 await assert.rejects(createFixtureRepository(client as any,'proof-fixture',false),/approve/i);assert.equal(writes.length,0);
 const result=await createFixtureRepository(client as any,'proof-fixture',true);assert.equal(result.repo,'owner/proof-fixture');assert.equal(writes.find(x=>x.path==='/user/repos').data.private,true);const uploads=writes.filter(x=>x.method==='PUT');assert.equal(uploads.length,2);assert.ok(uploads.every(x=>x.data.sha===undefined));
});
test('a read-only GitHub repository is rejected before source verification',async()=>{
 let reads=0;const client={request:async()=>{reads++;return {permissions:{push:false},default_branch:'main'};}};
 await assert.rejects(verifyFixtureRepository(client,'owner/fixture'),/push access/i);assert.equal(reads,1);
});
test('resuming partial private fixture setup creates only missing baseline files',async()=>{
 const original=await readFile('fixtures/booking/booking.mjs','utf8'),writes:any[]=[];
 const client={request:async(path:string,method='GET',data?:any)=>{if(method==='PUT'){writes.push({path,data});return {};}if(path==='/user')return {login:'owner'};if(path.endsWith('/contents/booking.mjs'))return {content:Buffer.from(original).toString('base64')};if(path.endsWith('/contents/server.mjs'))throw new Error('GitHub returned HTTP 404.');return {full_name:'owner/fixture',owner:{login:'owner'},private:true,permissions:{push:true},default_branch:'main',description:'Owned synthetic booking fixture for Proof release verification'};}};
 await completeFixtureRepository(client,'owner/fixture',true);assert.equal(writes.length,1);assert.ok(writes[0].path.endsWith('/server.mjs'));assert.equal(writes[0].data.sha,undefined);
});

test('GitHub connector errors preserve HTTP status for publication recovery', async () => {
  const client = new GitHubClient({mode:'remote',coordinator:'proof-coordinator',org:'personal',gateway:'http://sprite.internal/v1/gateway/github/one'}, {exec:async()=>({stdout:JSON.stringify({status:422,body:{message:'Reference already exists'}})})} as any);
  await assert.rejects(client.request('/repos/owner/demo/git/refs', 'POST', {}), error => (error as {status?: number}).status === 422);
});
