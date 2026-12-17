'use strict';

// YIR-14163: the sidebar groups by the manager's lane group in every view, folds
// a lane group's finished rows into one "N done" row, and sorts a row the manager
// marked close_ok last in its workspace.

const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../lib/config');
const fleet = require('../lib/fleet');
const herdr = require('../lib/herdr');
const state = require('../lib/state');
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

test('done and idle rows are counted into one N done row; the rest stay out', () => {
  const rows = [
    row('w', 'working'),
    row('d1', 'done'),
    row('d2', 'idle_stale'),
    row('d3', 'idle'),
    row('b', 'blocked'),
  ];
  assert.deepEqual([...fleet.foldDone(rows, () => 'A')], [['d1', 3]]);
});

test('a heavy-context, needs-you, lead or close_ok row, and a lone done row, are not folded', () => {
  const rows = [
    row('d1', 'done', { ctx: { tier: 'near', size: '900k' } }),
    row('d2', 'done', { ctx: { tier: 'over', size: '1m' } }),
    row('d3', 'done', { ctx: { tier: 'ok', size: '10k' } }),
    row('d4', 'done', { need: 'YOU' }),
    row('d5', 'done', { lead: true }),
    row('d6', 'done', { closeOk: true }),
  ];
  assert.equal(fleet.foldDone(rows, () => 'A').size, 0);
});

test('each family folds on its own, and folding removes no pane', () => {
  const rows = [
    row('a1', 'done'),
    row('a2', 'done'),
    { pane: 'b1', workspace: 'B', display: 'done' },
    { pane: 'b2', workspace: 'B', display: 'idle' },
    { pane: 'b3', workspace: 'B', display: 'working' },
  ];
  const before = rows.map((r) => r.pane);
  assert.deepEqual(
    [...fleet.foldDone(rows, (ws) => ws)],
    [
      ['a1', 2],
      ['b1', 2],
    ],
  );
  assert.deepEqual(
    rows.map((r) => r.pane),
    before,
  );
});

test('the frame draws the keeper as N done, and a close_ok row with the glyph on its own word', async (t) => {
  t.mock.property(config, 'fleetView', true);
  const writes = new Map();
  t.mock.method(herdr, 'reportMetadataAsync', async (pane, src, tokens) => {
    writes.set(pane, tokens);
    return true;
  });
  const frame = new Frame('test');
  const order = { wsKeys: new Map(), rowKeys: new Map(), folds: new Map([['k', 3]]) };
  const jobs = [];
  frame.fleetJobs({ pane: 'k', workspace: 'A' }, 'done', 1000, [], jobs, order);
  frame.fleetJobs({ pane: 'o', workspace: 'A', closeOk: true }, 'done', 1000, [], jobs, order);
  frame.fleetJobs({ pane: 'n', workspace: 'A' }, 'done', 1000, [], jobs, order);
  await Promise.all(jobs);
  assert.equal(writes.get('k').fleet_badge, '3 done');
  assert.ok(writes.get('o').fleet_badge.startsWith(fleet.CLOSE_GLYPH), 'the close_ok row wears it');
  assert.ok(!String(writes.get('n').fleet_badge ?? '').includes(fleet.CLOSE_GLYPH), 'no other row does');
  assert.ok(!String(writes.get('k').fleet_badge).includes(fleet.CLOSE_GLYPH));
});

test('the snapshot carries group in every view and close_ok only in the fleet view', async (t) => {
  t.mock.method(herdr, 'agentsAsync', async () => [
    {
      pane_id: 'w1:p1',
      agent_status: 'idle',
      agent: 'claude',
      terminal_title_stripped: 'Auto title',
      tokens: { hm_group: 'lane-x', hm_close_ok: '1' },
    },
  ]);
  const was = config.fleetView;
  t.after(() => {
    config.fleetView = was;
  });
  for (const on of [false, true]) {
    config.fleetView = on;
    const [e] = await state.snapshot();
    assert.deepEqual([e.group, e.closeOk], ['lane-x', on]);
  }
});

test('a close_ok row sorts last in its workspace', () => {
  const rows = [
    { pane: 'h', workspace: 'A', rank: '5', minute: minute(10) },
    { pane: 'ok', workspace: 'A', rank: '1', minute: minute(99), closeOk: true },
    { pane: 'x', workspace: 'A', rank: '5', minute: minute(1) },
  ];
  const { rowKeys } = fleet.orderKeys(rows, (ws) => ws);
  const order = [...rowKeys].sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([pane]) => pane);
  assert.deepEqual(order, ['h', 'x', 'ok']);
});
