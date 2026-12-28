import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixtureRepository } from './helpers/repository';
import { POST } from '../src/app/api/github/issue/route';

const owner = { authorization: 'Bearer issue-test-token' };
const getIssue = (payload: unknown, headers: HeadersInit = owner) => POST(new Request(
  'https://demo.example/api/github/issue',
  { method: 'POST', headers, body: JSON.stringify(payload) }
));

function gateway(t: TestContext, reply: (url: string, method: string) => Response) {
  const env = {
    PROOF_OWNER_TOKEN: 'issue-test-token',
    PROOF_ORIGIN: 'https://demo.example',
    PROOF_GITHUB_GATEWAY: 'https://connector.invalid/github/',
    PROOF_GITHUB_MODE: 'direct',
    PROOF_GITHUB_REPO: 'test/booking',
    PROOF_REPOSITORY_PROFILES: '',
    PROOF_DATA_DIR: 'tests/helpers',
  };
  const previous = Object.keys(env).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => reply(url, options.method ?? 'GET'));
}

const issue = {
  number: 42, title: 'Two people reserve the final seat', state: 'open',
  body: 'Two users reserve the final seat, both succeed.\nBearer test_canary_000\n/home/someone/app',
  html_url: 'https://github.com/test/booking/issues/42',
  user: { email: 'not-for-the-model@example.org' },
};

test('the owner gets a private editable open issue draft and a related business rule through a single GitHub read', async t => {
  const reads: string[] = [];
  gateway(t, (url, method) => {
    reads.push(method + ' ' + url);
    return Response.json(issue);
  });
  const response = await getIssue({ number: 42 });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control')!, /private, no-store/);
  assert.deepEqual(reads, ['GET https://connector.invalid/github/repos/test/booking/issues/42']);
  const draft = await response.json();
  assert.equal(draft.url, issue.html_url);
  assert.match(draft.title, /Two people reserve/);
  assert.match(draft.report, /both succeed/);
  assert.match(draft.report, /#42\b/);
  assert.match(draft.suggestedRule, /Only one user can reserve/);
  assert.doesNotMatch(draft.report, /test\/booking/);
  assert.doesNotMatch(JSON.stringify(draft), /canary|someone|email|connector\.invalid|not-for-the-model/);
});

test('profiles read only their own registered GitHub repository and never fall back to the booking destination', async t => {
  const f = await fixtureRepository();
  t.after(f.cleanup);
  const reads: string[] = [];
  gateway(t, url => {
    reads.push(url);
    return Response.json({ ...issue, title: 'Wrong receipt total', body: null, html_url: 'https://github.com/team/pricing/issues/42' });
  });
  const catalog = join(f.root, 'catalog.json');
  process.env.PROOF_REPOSITORY_PROFILES = catalog;
  const registration = { name: 'Pricing', profile: f.file, criteria: ['The receipt matches the total.'] };
  const payload = { number: 42, profileId: f.profile.id };
  await writeFile(catalog, JSON.stringify([registration]));
  assert.equal((await getIssue(payload)).status, 400);
  await writeFile(catalog, JSON.stringify([{ ...registration, github: { repo: 'team/pricing', base: 'main' } }]));
  const response = await getIssue(payload);
  assert.equal(response.status, 200);
  assert.deepEqual(reads, ['https://connector.invalid/github/repos/team/pricing/issues/42']);
  const draft = await response.json();
  assert.match(draft.report, /Wrong receipt total/);
  assert.equal(draft.suggestedRule, registration.criteria[0]);
  assert.equal(draft.revision, f.profile.repository.revision);
});

test('invalid routing input, unauthorized users and cross-origin requests cannot contact the connector', async t => {
  let read = false;
  gateway(t, () => { read = true; return Response.json(issue); });
  assert.equal((await getIssue({ number: 42 }, {})).status, 401);
  assert.equal((await getIssue({ number: 42 }, { ...owner, origin: 'https://other.example' })).status, 400);
  for (const payload of [
    { number: '42' }, { number: '../pulls/1' }, { number: 0 }, { number: -1 }, { number: 0.5 },
    { number: 42, repo: 'another/project' }, { number: 42, profileId: 'unregistered' },
    { number: 42, profileId: '' }, { number: 42, url: issue.html_url }, { number: Number.MAX_SAFE_INTEGER + 1 }
  ]) assert.equal((await getIssue(payload)).status, 400, JSON.stringify(payload));
  process.env.PROOF_GITHUB_REPO = '../wrong';
  assert.equal((await getIssue({ number: 42 })).status, 400);
  delete process.env.PROOF_GITHUB_GATEWAY;
  assert.equal((await getIssue({ number: 42 })).status, 400);
  assert.equal(read, false);
});

test('closed issues, pull requests and mismatched or malformed GitHub responses cannot be imported', async t => {
  let reply: unknown;
  gateway(t, () => Response.json(reply));
  for (const override of [
    { state: 'closed' }, { pull_request: {} }, { number: 99 }, { title: '' }, { body: 4 },
    { html_url: 'https://github.com/other/place/issues/42' }, { html_url: 'https://other.example/issues/42' },
  ]) {
    reply = { ...issue, ...override };
    const response = await getIssue({ number: 42 });
    assert.equal(response.status, 400, JSON.stringify(override));
    assert.doesNotMatch(await response.text(), /canary|Two people reserve|other.example/);
  }
});

test('gateway errors cannot reveal connector data, host paths or upstream response bodies', async t => {
  let offline = false;
  gateway(t, () => {
    if (offline) throw new Error('Internal worker /home/user run canary-secret');
    return Response.json({ message: 'secret canary' }, { status: 404 });
  });
  const missing = await getIssue({ number: 42 });
  assert.equal(missing.status, 404);
  assert.doesNotMatch(await missing.text(), /canary/);
  offline = true;
  const failed = await getIssue({ number: 42 });
  assert.equal(failed.ok, false);
  assert.doesNotMatch(await failed.text(), /canary|home|worker/);
});

test('long Unicode and escaped issue content remains a valid run draft and truncation is visible', async t => {
  gateway(t, () => Response.json({ ...issue, title: '🔎'.repeat(200), body: '調査🧑🏿‍💻"\n'.repeat(1000) }));
  const response = await getIssue({ number: 42 });
  assert.equal(response.status, 200);
  const { title, report, truncated } = await response.json();
  assert.equal(truncated, true);
  assert.ok(title.length <= 160 && report.length <= 5000);
  assert.ok(title.isWellFormed() && report.isWellFormed());
  assert.ok(Buffer.byteLength(JSON.stringify({ title, report, fixture: 'booking' })) < 12_000);
  assert.match(report, /#42\b/);
});
