'use strict';

// YIR-14163: the sidebar groups by the manager's lane group in every view, folds
// a lane group's finished rows into one "N done" row, and sorts a row the manager
// marked close_ok last in its workspace.

const test = require('node:test');
const assert = require('node:assert/strict');

const fleet = require('../lib/fleet');
const { Frame } = require('../lib/frame');

const minute = (m) => String(m).padStart(12, '0');

function keysFor(entries, parents = new Map()) {
  const frame = Object.create(Frame.prototype);
  frame.lastWorkingAt = new Map();
  return frame.sortKeys(entries, parents, new Map());
}

test('workspaces sharing a group are one family, even a worktree off its parent', () => {
  const entries = [
    { pane: 'p1', workspace: 'A', group: 'lane-x' },
    { pane: 'p2', workspace: 'B', group: 'lane-x' },
    { pane: 'p3', workspace: 'C', group: null },
  ];
  const keys = keysFor(entries, new Map([['B', 'C']]));
  assert.equal(keys.familyOf('A'), 'group:lane-x');
  assert.equal(keys.familyOf('B'), 'group:lane-x');
  assert.equal(keys.familyOf('C'), 'C', "no group: today's family");
});

const row = (pane, display, extra = {}) => ({ pane, workspace: 'A', display, ...extra });

test('done and idle rows fold into one N done row; the rest stay', () => {
  const rows = [
    row('w', 'working'),
    row('d1', 'done'),
    row('d2', 'idle_stale'),
    row('d3', 'idle'),
    row('b', 'blocked'),
  ];
  const out = fleet.foldDone(rows, () => 'A');
  assert.deepEqual(
    out.entries.map((r) => r.pane),
    ['w', 'd1', 'b'],
  );
  assert.equal(out.counts.get('d1'), 3);
});

test('a heavy-context row, a needs-you row and a lone done row stay unfolded', () => {
  const rows = [
    row('d1', 'done', { ctx: { tier: 'near', size: '900k' } }),
    row('d2', 'done', { ctx: { tier: 'over', size: '1m' } }),
    row('d3', 'done', { ctx: { tier: 'ok', size: '10k' } }),
    row('d4', 'done', { need: 'YOU' }),
  ];
  const out = fleet.foldDone(rows, () => 'A');
  assert.deepEqual(
    out.entries.map((r) => r.pane),
    ['d1', 'd2', 'd3', 'd4'],
  );
  assert.equal(out.counts.size, 0);
});

test('each family folds on its own', () => {
  const rows = [
    row('a1', 'done'),
    row('a2', 'done'),
    { pane: 'b1', workspace: 'B', display: 'done' },
    { pane: 'b2', workspace: 'B', display: 'idle' },
    { pane: 'b3', workspace: 'B', display: 'working' },
  ];
  const out = fleet.foldDone(rows, (ws) => ws);
  assert.deepEqual(
    out.entries.map((r) => r.pane),
    ['a1', 'b1', 'b3'],
  );
  assert.deepEqual(
    [...out.counts],
    [
      ['a1', 2],
      ['b1', 2],
    ],
  );
});

test('a close_ok row sorts last in its workspace and wears the glyph', () => {
  const rows = [
    { pane: 'h', workspace: 'A', rank: '5', minute: minute(10) },
    { pane: 'ok', workspace: 'A', rank: '1', minute: minute(99), closeOk: true },
    { pane: 'x', workspace: 'A', rank: '5', minute: minute(1) },
  ];
  const { rowKeys } = fleet.orderKeys(rows, (ws) => ws);
  const order = [...rowKeys].sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([pane]) => pane);
  assert.deepEqual(order, ['h', 'x', 'ok']);
  assert.ok(fleet.CLOSE_GLYPH.length > 0);
});
