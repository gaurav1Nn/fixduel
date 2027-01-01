import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../src/app/api/session/route';
import { publicError } from '../src/core/policy';
test('rotating untrusted forwarding headers cannot bypass owner login throttling', async () => {
 const old=process.env.PROOF_OWNER_TOKEN;process.env.PROOF_OWNER_TOKEN='throttle-test';
 try {
  // Current sign-in policy blocks after five failures, rather than the earlier ten.
  for(let i=0;i<5;i++) {
   const r=await POST(new Request('https://proof.example/api/session',{method:'POST',headers:{'x-forwarded-for':`203.0.113.${i}`,'x-real-ip':String(i)},body:JSON.stringify({token:'wrong'})}));
   assert.equal(r.status,401);
  }
  const r=await POST(new Request('https://proof.example/api/session',{method:'POST',headers:{'x-forwarded-for':'new-address'},body:JSON.stringify({token:'wrong'})}));
  assert.equal(r.status,429);assert.ok(Number(r.headers.get('Retry-After'))>0);
 } finally {if(old===undefined)delete process.env.PROOF_OWNER_TOKEN;else process.env.PROOF_OWNER_TOKEN=old;}
});
test('public errors do not expose GitHub tokens or owner cookies',()=>{
 const value=publicError(new Error('ghp_abc123 github_pat_abc123 Bearer secret-value proof_owner=my-owner-secret; nope'));
 for(const secret of ['ghp_abc123','github_pat_abc123','secret-value','my-owner-secret'])assert.equal(value.includes(secret),false);
});
test('a login throttle permits attempts again when the window expires',async()=>{
 const {LoginThrottle}=await import('../src/core/login');let now=1000;const limiter=new LoginThrottle(2,1000,()=>now);
 assert.equal(limiter.attempt(),0);assert.equal(limiter.attempt(),0);assert.equal(limiter.attempt(),1);
 now=2000;assert.equal(limiter.attempt(),0);
});
