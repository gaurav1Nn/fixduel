import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appInvocation} from '../src/repository/app-command';

test('trusted app tests can write only inside their own scratch and do not inherit environment secrets',()=>{
  const input={root:'/private/tmp/source',home:'/private/tmp/scratch',backend:'/cache/backend',checkout:'/trusted/app',signal:new AbortController().signal};
  const call=appInvocation(input,'/usr/bin/swiftc',['-o','/private/tmp/scratch/program'],input.root,30000);
  assert.equal(call.binary,'/usr/bin/sandbox-exec');
  assert.equal(call.env.HOME,input.home);
  assert.equal(call.env.TMPDIR,input.home);
  assert.equal(call.env.PROOF_OWNER_TOKEN,undefined);
  assert.equal(call.env.CONVEX_DEPLOYMENT,undefined);
  const profile=call.args[call.args.indexOf('-p')+1];
  assert.match(profile,/deny file-write/);assert.match(profile,/deny network/);
  assert.doesNotMatch(profile,/allow network/);
  assert.throws(()=>appInvocation(input,'node',[],input.root,5000));
  assert.throws(()=>appInvocation(input,process.execPath,[],input.root,5000,{HOME:'/private/tmp/scratch-sibling'}));
});

test('only the backend may use loopback and temporary test credentials',()=>{
  const input={root:'/private/tmp/source',home:'/private/tmp/scratch',backend:'/cache/backend',checkout:'/trusted/app',signal:new AbortController().signal};
  const call=appInvocation(input,process.execPath,['run.mjs'],input.root,10000,{CONVEX_TEST_BACKEND_BINARY:input.backend},true);
  const profile=call.args[call.args.indexOf('-p')+1];
  assert.match(profile,/remote tcp "localhost:\*"/);
  assert.doesNotMatch(profile,/remote tcp "\*:\*"/);
  assert.equal(call.env.CONVEX_TEST_BACKEND_BINARY,input.backend);
  assert.throws(()=>appInvocation(input,process.execPath,[],input.root,10000,{CONVEX_SELF_HOSTED_URL:'https://example.com'}));
});

test('Darwin Foundation writes attachments only into the private scratch subdirectory',async()=>{
  const {darwinSuffix}=await import('../src/repository/app-command');
  assert.equal(darwinSuffix('/private/var/T','/private/var/T/fixduel-app-123/notification-1'),'fixduel-app-123/notification-1');
  for(const outside of ['/private/var/T','/private/var/T-other','/tmp/elsewhere','/private/var/T/../escape'])
    assert.throws(()=>darwinSuffix('/private/var/T',outside));
});

test('Convex can communicate with its own Node executor using a private Unix socket only in scratch',()=>{
  const input={root:'/private/tmp/source',home:'/private/tmp/scratch',backend:'/cache/backend',checkout:'/trusted/app',signal:new AbortController().signal};
  const profile=(backend:boolean)=>{
    const call=appInvocation(input,process.execPath,[],input.root,10000,{},backend);
    return call.args[call.args.indexOf('-p')+1];
  };
  assert.match(profile(true),/allow network-bind network-inbound network-outbound \(subpath \(param "SCRATCH"\)\)/);
  assert.doesNotMatch(profile(false),/allow network/);
});
