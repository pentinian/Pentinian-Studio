// Tests for lib/connector/rules.ts. Run: node --no-warnings lib/connector/rules.test.mjs
// The visibility rule as a pure function over rows: each row a client may not read
// must be dropped, and nothing else.
import './test-hooks.mjs';
import assert from 'node:assert/strict';

const { shownToClient, noteReadable, shotReadable } = await import('./rules.ts');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };

const MINE = '22222222-2222-4222-8222-222222222222';
const THEIRS = '33333333-3333-4333-8333-333333333333';
const NOW = Date.parse('2026-12-18T20:00:00Z');
const past = new Date(NOW - 3600e3).toISOString();
const future = new Date(NOW + 3600e3).toISOString();

const rows = [
  { id: 'shown', project_id: MINE, visible: true, release_at: null, shots: [`${MINE}/a.png`] },
  { id: 'shown-due', project_id: MINE, visible: true, release_at: past, shots: [] },
  { id: 'shown-now', project_id: MINE, visible: true, release_at: new Date(NOW).toISOString() },
  { id: 'held-visible', project_id: MINE, visible: false, release_at: null, shots: [`${MINE}/held.png`] },
  { id: 'held-null-visible', project_id: MINE, visible: null, release_at: null },
  { id: 'held-future', project_id: MINE, visible: true, release_at: future, shots: [`${MINE}/soon.png`] },
  { id: 'held-both', project_id: MINE, visible: false, release_at: future },
  { id: 'other-project', project_id: THEIRS, visible: true, release_at: null, shots: [`${THEIRS}/x.png`] },
  { id: 'no-project', project_id: null, visible: true, release_at: null },
  { id: 'bad-date', project_id: MINE, visible: true, release_at: 'not a date' },
];

t('released_read: only visible, due, own project rows pass', () => {
  const kept = rows.filter((r) => shownToClient(r, MINE, NOW)).map((r) => r.id);
  assert.deepEqual(kept, ['shown', 'shown-due', 'shown-now']);
});

t('held by visible: dropped', () => {
  assert.equal(shownToClient(rows[3], MINE, NOW), false);
  assert.equal(shownToClient(rows[4], MINE, NOW), false);
});

t('held by a future release_at: dropped, then shown once due', () => {
  assert.equal(shownToClient(rows[5], MINE, NOW), false);
  assert.equal(shownToClient(rows[5], MINE, NOW + 7200e3), true);
});

t('another project\'s row: dropped even when shown to its own client', () => {
  assert.equal(shownToClient(rows[7], MINE, NOW), false);
  assert.equal(shownToClient(rows[7], THEIRS, NOW), true);
});

const notes = [
  { id: 'released', project_id: MINE, released_at: past, from_client: false, shot: `${MINE}/n1.png` },
  { id: 'theirs', project_id: MINE, released_at: null, from_client: true, shot: `${MINE}/n2.png` },
  { id: 'staged', project_id: MINE, released_at: null, from_client: false, shot: `${MINE}/staged.png` },
  { id: 'other', project_id: THEIRS, released_at: past, from_client: true, shot: `${THEIRS}/n.png` },
];

t('notes_read: released or their own, own project only', () => {
  assert.deepEqual(notes.filter((x) => noteReadable(x, MINE)).map((x) => x.id), ['released', 'theirs']);
});

t('shots_read: files folder, a shown entry\'s shot, a readable note\'s shot; nothing else', () => {
  const ok = (p) => shotReadable(p, MINE, rows, notes, NOW);
  assert.equal(ok(`${MINE}/files/brief.pdf`), true);
  assert.equal(ok(`${MINE}/files/deep/nested.png`), true);
  assert.equal(ok(`${MINE}/a.png`), true);
  assert.equal(ok(`${MINE}/n1.png`), true);
  assert.equal(ok(`${MINE}/n2.png`), true);
  assert.equal(ok(`${MINE}/held.png`), false, 'a held entry\'s shot');
  assert.equal(ok(`${MINE}/soon.png`), false, 'a future entry\'s shot');
  assert.equal(ok(`${MINE}/staged.png`), false, 'a staged note\'s shot');
  assert.equal(ok(`${MINE}/files`), false, 'a file named files is not the files folder');
  assert.equal(ok(`${MINE}/loose.png`), false, 'claimed by nothing');
  assert.equal(ok(`${THEIRS}/files/x.pdf`), false, 'another project\'s files');
  assert.equal(ok(`${THEIRS}/x.png`), false, 'another project\'s shown shot');
  assert.equal(ok(`${THEIRS}/n.png`), false, 'another project\'s note shot');
  assert.equal(ok(''), false);
  assert.equal(ok(`x${MINE}/files/a.png`), false);
});

t('a row handed in unfiltered still cannot widen the shots rule', () => {
  const sneaky = [{ id: 's', project_id: MINE, visible: false, release_at: null, shots: [`${MINE}/held.png`] }];
  assert.equal(shotReadable(`${MINE}/held.png`, MINE, sneaky, [], NOW), false);
});

console.log(`${n} tests passed`);
