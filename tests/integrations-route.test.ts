import test from 'node:test';
import assert from 'node:assert/strict';
import { GET } from '../src/app/api/integrations/route';

test('only the owner is told which repository a fix would be published to', async t => {
  const names = ['PROOF_OWNER_TOKEN', 'PROOF_GITHUB_REPO', 'PROOF_GITHUB_BASE'] as const;
  const before = names.map(name => process.env[name]);
  t.after(() => names.forEach((name, i) => {
    if (before[i] === undefined) delete process.env[name];
    else process.env[name] = before[i];
  }));
  process.env.PROOF_OWNER_TOKEN = 'test-token';
  process.env.PROOF_GITHUB_REPO = 'example/private-repo';
  delete process.env.PROOF_GITHUB_BASE;

  const url = 'http://localhost/api/integrations';
  const visitor = await GET(new Request(url)).text();
  assert.equal(JSON.parse(visitor).owner, false);
  assert.ok(!visitor.includes('private-repo'));
  assert.equal('claude' in JSON.parse(visitor), false);

  const owner = await GET(new Request(url, { headers: { authorization: 'Bearer test-token' } })).json();
  assert.equal(owner.repository, 'example/private-repo');
  assert.equal(owner.branch, 'main');
});
