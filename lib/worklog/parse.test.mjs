// Tests for lib/worklog/parse.ts. Run: node --no-warnings lib/worklog/parse.test.mjs
// The fixtures are synthetic but keep the real grammar line for line (p33-days.mjs).
// The run over every real body lives outside the repo, in the r718 proof folder
// (parse-test.mjs), because those bodies are the client's record.
import '../connector/test-hooks.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseDay, hoursFor, jobsOf, switchovers, to24, clock12, jobOf } from './parse.ts';
// document.ts imports './parse' with no extension, so it loads after the hooks.
const { buildLog, toCsv } = await import('./document.ts');
const { dayBody } = await import('../../scripts/connector-walk.mjs');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };

const DAY = `Purpose: Sample purpose sentence.
8:30 AM to 10 PM. Artinian Gems 4 h, Caveman Gems 9.5 h. Office 7 h, remote 6.5 h.
8:30 AM to 12 PM: First piece [DATA INTEGRITY] (Artinian Gems, in parallel, office)
  Why it was needed.
  What was done.
  • Item one
  • Item two
8:30 AM to 3:30 PM: Second piece [AT YOUR REQUEST] (Caveman Gems, in parallel, office)
  Why.
  • Item
3:30 PM to 4:15 PM: Third piece [OPERATIONS] (Artinian Gems, in parallel, remote)
  • Item
3:30 PM to 10 PM: Fourth piece [AT YOUR REQUEST] (Caveman Gems, in parallel, remote)
  • Item
8:30 PM to 10 PM: Fifth piece [OPERATIONS] (Artinian Gems, in parallel, remote)
  • Item
10:05 PM to 11:58 PM, not counted: Late piece [OPERATIONS] (Artinian Gems, outside 5 AM to 10 PM)
  • Item`;

t('clock conversions', () => {
  assert.equal(to24('8:30 AM'), '08:30');
  assert.equal(to24('12 PM'), '12:00');
  assert.equal(to24('12 AM'), '00:00');
  assert.equal(to24('10:05 PM'), '22:05');
  assert.equal(clock12('13:00'), '1 PM');
  assert.equal(clock12('08:30'), '8:30 AM');
});

t('a body that does not parse falls back with its raw text', () => {
  for (const b of ['', 'Plain prose about the work.', '8 AM to 9 AM: A (Artinian Gems, office)\nstray line', '  • orphan\n8 AM to 9 AM: A (Artinian Gems, office)']) {
    const d = parseDay(b);
    assert.equal(d.chunks.length, 0);
    assert.equal(d.raw, b);
  }
  assert.equal(parseDay(null).chunks.length, 0);
});

t('the day: header, chunks, fields', () => {
  const d = parseDay(DAY);
  assert.deepEqual(d.ran, { start: '08:30', end: '22:00' });
  assert.equal(d.purpose, 'Sample purpose sentence.');
  assert.equal(d.chunks.length, 6);
  const c = d.chunks[0];
  assert.equal(c.start, '08:30'); assert.equal(c.end, '12:00');
  assert.equal(c.title, 'First piece'); assert.equal(c.reason, 'Data integrity');
  assert.equal(c.job, 'artinian'); assert.equal(c.place, 'office'); assert.equal(c.parallel, true);
  assert.deepEqual(c.lines, ['Why it was needed.', 'What was done.', 'Item one', 'Item two']);
  assert.deepEqual(c.items, ['Item one', 'Item two']);
  const late = d.chunks[5];
  assert.equal(late.counted, false); assert.equal(late.hours, null); assert.equal(late.place, null);
});

t('hours: builder block rule, totals agree with the day sentence', () => {
  const d = parseDay(DAY);
  assert.deepEqual(d.chunks.map((c) => c.hours), [2.25, 4.75, 0.5, 4.75, 1.25, null]);
  assert.equal(d.hoursAgree, true);
  assert.equal(hoursFor(d, null), 13.5); // 8:30 AM to 3:30 PM is 7 h, 3:30 PM to 10 PM is 6.5 h
  assert.equal(hoursFor(d, 'artinian'), 4);
  assert.equal(hoursFor(d, 'caveman'), 9.5);
  assert.deepEqual(jobsOf(d).map((j) => j.job), ['artinian', 'caveman']);
});

t('office and remote match the sentence; switchover at 3:30 PM', () => {
  const d = parseDay(DAY);
  const off = d.chunks.reduce((a, c) => a + (c.office ?? 0), 0);
  const rem = d.chunks.reduce((a, c) => a + (c.remote ?? 0), 0);
  assert.equal(off, 7);
  assert.equal(rem, 6.5);
  assert.deepEqual(switchovers(d), [{ at: '15:30', to: 'remote' }]);
});

t('a disagreeing sentence withholds per chunk hours rather than show them wrong', () => {
  const d = parseDay(DAY.replace('Artinian Gems 4 h', 'Artinian Gems 9 h'));
  assert.equal(d.hoursAgree, false);
  assert.ok(d.chunks.every((c) => c.hours === null));
  assert.equal(hoursFor(d, 'artinian'), 9);
});

t('office, then remote: one chunk crossing at 4 PM', () => {
  const d = parseDay('8 AM to 6 PM: Long piece (Caveman Gems, office, then remote)\n  • Item');
  const c = d.chunks[0];
  assert.equal(c.place, null); assert.equal(c.placeLabel, 'Office, then remote'); assert.equal(c.switchAt, '16:00');
  assert.equal(c.office, 8); assert.equal(c.remote, 2);
  assert.deepEqual(switchovers(d), [{ at: '16:00', to: 'remote' }]);
});

t('quarter hours round half to even, as the builder does', () => {
  // 11 AM to 6 PM block is 7 h; spans 7 and 1 give 7 * 7 / 8 = 6.125 -> 6, last takes 1.
  const d = parseDay('11 AM to 6 PM: A (Artinian Gems, in parallel, remote)\n11:45 AM to 12:45 PM: B (Caveman Gems, in parallel, remote)');
  assert.deepEqual(d.chunks.map((c) => c.hours), [6, 1]);
});

// ---- the shop's new name: Caveman Gems is Artinian & Co. from December 10, 2026.
// The real week is read from the studio's own file, outside the repo; with the
// file absent these tests say so and stop rather than pass on nothing.
const WEEK = '/Users/penfinity/Studio/_pentinian/docs/work-logs/weekly/2026-12-10_to_2026-12-16/work-log-2026-12-10-to-2026-12-16-days.json';
const realDays = fs.existsSync(WEEK) ? JSON.parse(fs.readFileSync(WEEK, 'utf8')).days : null;
const want = (co) => (/artinian\s+(&|and)\s+co/i.test(co) ? 'caveman' : /artinian/i.test(co) ? 'artinian' : 'caveman');

t('jobOf: the new name is the old job; both only when both are named', () => {
  for (const n of ['Artinian & Co.', 'Artinian & Co', 'Artinian and Co', 'Artinian and Co.', 'artinian & co.', 'Caveman Gems', 'Caveman']) assert.equal(jobOf(n), 'caveman', n);
  for (const n of ['Artinian Gems', 'Artinian', 'Artinian Gems online']) assert.equal(jobOf(n), 'artinian', n);
  for (const n of ['Artinian Gems and Artinian & Co.', 'Artinian Gems and Caveman Gems', 'Artinian Gems, Caveman Gems']) assert.equal(jobOf(n), 'both', n);
  assert.equal(jobOf('Storefront'), null);
  assert.equal(jobOf(null), null);
});

t('a day in the new name: the day line holds "&" and "."', () => {
  const d = parseDay(`9 AM to 9:15 PM. Artinian Gems 4.5 h, Artinian & Co. 6.25 h. Office 6 h, remote 4.75 h.
9 AM to 1:30 PM: A [OPERATIONS] (Artinian Gems, office)
  • Item
1:30 PM to 3 PM: B [OPERATIONS] (Artinian & Co., office)
  • Item
3 PM to 7:45 PM: C [OPERATIONS] (Artinian & Co., remote)
  • Item`);
  assert.deepEqual(d.totals.jobs.map((j) => [j.job, j.label, j.hours]), [['artinian', 'Artinian Gems', 4.5], ['caveman', 'Artinian & Co.', 6.25]]);
  assert.equal(d.totals.hours, 10.75);
  assert.equal(d.hoursAgree, true);
  assert.deepEqual(jobsOf(d), [{ job: 'artinian', label: 'Artinian Gems' }, { job: 'caveman', label: 'Artinian & Co.' }]);
});

t('the real week of December 10 to 16: every day agrees with the file', () => {
  assert.ok(realDays, `the real days file is missing: ${WEEK}`);
  assert.equal(realDays.length, 7);
  for (const day of realDays) {
    const d = parseDay(dayBody(day));
    assert.ok(d.chunks.length, `${day.date} parses`);
    const file = Object.fromEntries(Object.entries(day.by_company).filter(([, h]) => h > 0));
    assert.deepEqual(Object.fromEntries(d.totals.jobs.map((j) => [j.label, j.hours])), file, `${day.date} by company`);
    assert.equal(d.totals.hours, day.hours, `${day.date} hours`);
    assert.equal(d.hoursAgree, true, `${day.date} hoursAgree`);
    assert.equal(hoursFor(d, null), day.hours, `${day.date} chunk hours`);
    for (const c of d.chunks) assert.equal(c.job, want(c.company), `${day.date} ${c.title}: ${c.company}`);
    for (const [label, h] of Object.entries(file)) assert.equal(hoursFor(d, want(label)), h, `${day.date} ${label}`);
  }
});

t('December 10, all Artinian & Co.: one company, the caveman job, hours kept', () => {
  assert.ok(realDays);
  const d = parseDay(dayBody(realDays.find((x) => x.date === '2026-12-10')));
  assert.deepEqual(d.totals.jobs, [{ job: 'caveman', label: 'Artinian & Co.', hours: 1.75 }]);
  assert.equal(d.hoursAgree, true);
  assert.ok(d.chunks.every((c) => c.job === 'caveman' && c.company === 'Artinian & Co.'));
  assert.equal(hoursFor(d, 'caveman'), 1.75);
  assert.deepEqual(jobsOf(d), [{ job: 'caveman', label: 'Artinian & Co.' }]);
});

const entryOf = (date, body, hours, id) => ({
  id, title: 'Day', eli5: body, why: null,
  started_at: `${date}T17:00:00.000Z`, ended_at: `${date}T23:00:00.000Z`, minutes: Math.round(hours * 60),
});

t('downloads: an old day beside a new day in one range, each read by its own name', () => {
  assert.ok(realDays);
  const neu = realDays.find((x) => x.date === '2026-12-16');
  const m = buildLog({
    project: 'P', from: '2026-12-09', to: '2026-12-16', staff: false,
    entries: [entryOf('2026-12-09', DAY, 13.5, 'a'), entryOf('2026-12-16', dayBody(neu), neu.hours, 'b')],
  });
  assert.deepEqual(m.jobs, ['artinian', 'caveman']);
  assert.deepEqual(m.columns, { artinian: 'Artinian Gems', caveman: 'Artinian & Co.' });
  const [old, now] = m.days;
  assert.deepEqual(old.jobs, { artinian: 240, caveman: 570 });
  assert.deepEqual(now.jobs, { artinian: neu.by_company['Artinian Gems'] * 60, caveman: neu.by_company['Artinian & Co.'] * 60 });
  const csv = toCsv(m).split('\r\n');
  assert.ok(csv.some((l) => l.startsWith('2026-12-09,') && l.includes(',Caveman Gems,')), 'old day keeps its old name');
  assert.ok(csv.some((l) => l.startsWith('2026-12-16,') && l.includes(',Artinian & Co.,')), 'new day prints its new name');
  assert.ok(!csv.some((l) => l.startsWith('2026-12-16,') && l.includes('Caveman')));
});

t('downloads: a range of old days only keeps today\'s headings', () => {
  const m = buildLog({ project: 'P', from: '2026-12-09', to: '2026-12-09', staff: false, entries: [entryOf('2026-12-09', DAY, 13.5, 'a')] });
  assert.deepEqual(m.columns, { artinian: 'Artinian', caveman: 'Caveman' });
});

console.log(`${n} tests passed`);
