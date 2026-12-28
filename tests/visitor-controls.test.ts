import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RunView } from '../src/components/run-view';
import type { Run } from '../src/core/types';

test('public run pages offer no owner approval, cancel, selection or publication controls', () => {
  const action = () => {};
  for (const status of ['awaiting_approval', 'repairing', 'ready'] as const) {
    const run: Run = {
      id: 'example', title: 'Synthetic run', report: 'Report', fixture: 'booking', status,
      criteria: ['Rule'], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      backend: 'local', agent: 'codex', resources: [], cleanupPending: [], isPublic: true, cancelRequested: false,
      selectedCandidate: status === 'ready' ? 'a' : undefined,
      candidates: ['a', 'b'].map(id => ({ id: id as 'a' | 'b', name: id, strategy: 'Fix', status: 'passed', files: [], diff: '' })),
    };
    const html = renderToStaticMarkup(createElement(RunView, { run, events: [], busy: false, isOwner: false, onBack: action, onApprove: action, onCancel: action, onSelect: action, onPublish: action }));
    for (const label of ['Approve and start', 'Cancel duel', 'Review &amp; publish', 'Use fix B instead']) assert.ok(!html.includes(label), `${status} offered ${label} to a visitor`);
  }
});
