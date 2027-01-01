import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

test('the Docker image installs its browser with a Playwright CLI that the packaged app contains', () => {
  const install = readFileSync('Dockerfile', 'utf8').split('\n').find(line => line.startsWith('RUN') && line.includes('chromium'))!;
  // The standalone package has no node_modules/.bin, so npx cannot resolve the command.
  assert.doesNotMatch(install, /\bnpx\b/);
  const cli = install.match(/node (node_modules\/(playwright)\/\S+) install --with-deps chromium/);
  assert.ok(cli, install);
  assert.ok(existsSync(cli[1]));
  assert.match(readFileSync('scripts/package.mjs', 'utf8'), new RegExp(`'${cli[2]}'`));
});
