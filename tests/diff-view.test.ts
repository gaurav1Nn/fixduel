import test from 'node:test';
import assert from 'node:assert/strict';
import { readDiff } from '../src/components/read-diff';

test('a patch shows the real line numbers of each side, without raw headers', () => {
  const [file, ...rest] = readDiff('Index: booking.mjs\n=====\n--- booking.mjs\tbaseline\n+++ booking.mjs\tCandidate A\n@@ -4,3 +4,4 @@\n same\n-old\n+new\n+more\n last\n');
  assert.equal(rest.length, 0);
  assert.equal(file.path, 'booking.mjs');
  assert.deepEqual(file.lines.slice(1), [
    { kind: '', text: ' same', before: 4, after: 4 },
    { kind: 'removed', text: '-old', before: 5 },
    { kind: 'added', text: '+new', after: 5 },
    { kind: 'added', text: '+more', after: 6 },
    { kind: '', text: ' last', before: 6, after: 7 },
  ]);
});

test('every changed line survives, even ones that look like headers', () => {
  const lines = readDiff('--- a/x.sql\n+++ b/x.sql\n@@ -1,2 +1,2 @@\n--- old comment\n+++ counter\n =====\n').flatMap(f => f.lines).map(l => l.text);
  assert.deepEqual(lines.slice(1), ['--- old comment', '+++ counter', ' =====']);
});

test('several files, and text with no hunk header, are all kept', () => {
  const files = readDiff('Index: a.ts\n===\n--- a.ts\n+++ a.ts\n@@ -1 +1 @@\n-a\n+b\nIndex: c.ts\n===\n--- c.ts\n+++ c.ts\n@@ -1 +1 @@\n-c\n+d\n');
  assert.deepEqual(files.map(f => f.path), ['a.ts', 'c.ts']);
  assert.equal(readDiff('+<script>')[0].lines[0].text, '+<script>');
});
