import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('hosted validation requires a single explicit HTTPS origin and local rehearsals are restricted to loopback',async()=>{
  const {target}=await import('../scripts/verify-hosted.mjs');
  assert.deepEqual(target(['https://fixduel.example/']),{origin:'https://fixduel.example',local:false});
  assert.deepEqual(target(['--local','http://127.0.0.1:3317']),{origin:'http://127.0.0.1:3317',local:true});
  for(const args of [[],['--local'],['http://localhost:3317'],['http://fixduel.example'],
    ['https://owner:token@fixduel.example'],['https://fixduel.example/#demo'],['https://fixduel.example?key=value'],
    ['https://fixduel.example/path/..'],['https://fixduel.example','--token','secret'],
    ['--local','http://localhost.example'],['--local','http://127.0.0.1@external.example']]){
    assert.throws(()=>target(args));
  }
});

test('anonymous checks precede authentication and the owner secret stays on one GET without redirects',async t=>{
  const {verifyApi}=await import('../scripts/verify-hosted.mjs');
  const hosted={origin:'https://fixduel.example',local:false};
  const requests:string[]=[];
  let mode='ok';
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    const {origin,pathname}=new URL(url);
    assert.equal(origin,hosted.origin);
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'error');
    const auth=new Headers(init.headers).get('authorization');
    requests.push(pathname+(auth?' owner':''));
    if(auth){
      assert.equal(auth,'Bearer test-secret');
      assert.equal(pathname,'/api/hosted');
      return Response.json({sprite:true,github:mode==='ok'});
    }
    if(pathname==='/api/health')return Response.json({service:'proof',ok:true});
    return Response.json({},{status:mode==='public'?200:401});
  });
  await assert.rejects(verifyApi(hosted,''));
  assert.deepEqual(requests,[] as string[]);
  await verifyApi(hosted,'test-secret');
  assert.deepEqual(requests,['/api/health','/api/hosted','/api/inbox','/api/usage','/api/hosted owner']);
  requests.length=0;
  await verifyApi({...hosted,local:true},'test-secret');
  assert.ok(!requests.some(r=>r.includes('owner')));
  mode='missing';
  await assert.rejects(verifyApi(hosted,'test-secret'));
  requests.length=0;
  mode='public';
  await assert.rejects(verifyApi(hosted,'test-secret'));
  assert.ok(!requests.some(r=>r.includes('owner')));
});

async function endpoint(t:TestContext){
  const {GET}=await import('../src/app/api/hosted/route');
  const names=['PROOF_ORIGIN','PROOF_OWNER_TOKEN','PROOF_GITHUB_MODE','PROOF_GITHUB_GATEWAY','PROOF_DATA_DIR'] as const;
  const original=names.map(k=>process.env[k]);
  t.after(()=>names.forEach((k,i)=>{if(original[i]===undefined)delete process.env[k];else process.env[k]=original[i];}));
  process.env.PROOF_ORIGIN='https://fixduel.example';
  process.env.PROOF_OWNER_TOKEN='test-secret';
  process.env.PROOF_GITHUB_MODE='direct';
  process.env.PROOF_GITHUB_GATEWAY='http://sprite.internal/v1/gateway/github/connector-test';
  process.env.PROOF_DATA_DIR='.no-hosted-test-data';
  const state={sprite:true,login:'private-username',requests:[] as string[]};
  const real=fs.statSync;
  t.mock.method(fs,'statSync',(path:string,options:object)=>path==='/.sprite/api.sock'?{isSocket:()=>state.sprite}:real(path,options));
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    state.requests.push([init.method,url].join(' '));
    assert.equal(new Headers(init.headers).get('authorization'),null);
    return Response.json({login:state.login});
  });
  const get=(key='test-secret',origin='https://fixduel.example')=>GET(new Request('https://fixduel.example/api/hosted',{
    headers:{origin,authorization:'Bearer '+key},
  }));
  return {state,get};
}

test('the hosted probe requires explicit owner access and only reads a real Sprite direct GitHub connector',async t=>{
  const {state,get}=await endpoint(t);
  assert.equal((await get('wrong')).status,401);
  assert.equal((await get('test-secret','https://cross.example')).status,401);
  state.sprite=false;
  assert.deepEqual(await (await get()).json(),{sprite:false,github:false});
  state.sprite=true;
  process.env.PROOF_GITHUB_MODE='remote';
  assert.deepEqual(await (await get()).json(),{sprite:true,github:false});
  process.env.PROOF_GITHUB_MODE='direct';
  process.env.PROOF_GITHUB_GATEWAY='https://another.example';
  assert.deepEqual(await (await get()).json(),{sprite:true,github:false});
  delete process.env.PROOF_OWNER_TOKEN;
  assert.equal((await get()).status,401);
  assert.deepEqual(state.requests,[]);
});

test('the runtime proof exposes only booleans and rejects a missing GitHub identity',async t=>{
  const {state,get}=await endpoint(t);
  const response=await get();
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control')||'',/private, no-store/);
  assert.deepEqual(await response.json(),{sprite:true,github:true});
  assert.deepEqual(state.requests,['GET http://sprite.internal/v1/gateway/github/connector-test/user']);
  state.login='';
  assert.deepEqual(await (await get()).json(),{sprite:true,github:false});
});
