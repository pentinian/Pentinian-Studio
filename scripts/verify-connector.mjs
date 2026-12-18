#!/usr/bin/env node
/**
 * Does the Window connector show a client's Claude exactly what that client's
 * Window shows, and file requests on the right project only?
 *
 *   set -a; source .env.local; set +a
 *   APP=http://127.0.0.1:3001 node scripts/verify-connector.mjs
 *
 * Needs the app running at APP (gate.sh starts one) and the database. Builds two
 * throwaway readers on @pentinian.test, each with a client and a project in the
 * Studio's test naming (scripts/leftovers.mjs knows them), plus one throwaway staff
 * account, then drives /api/mcp over HTTP the way Claude does. Deletes everything
 * it made and proves nothing is left.
 *
 * It proves:
 *   no key 401; a forged, an expired, a revoked and a staff key refused;
 *   a held day (hidden, or released later) never returned by any tool;
 *   the other project's rows never returned;
 *   send_to_studio lands one open request on the right project only, and the
 *     cap of 20 a day holds;
 *   a screenshot link is given only for an object the client could read.
 *
 * It prints no key. Keys are minted with scripts/connector-key.mjs's copy of the
 * signing lines and read by the route, so a drift between the two fails here.
 *
 * One email may reach the studio's own notify address (the one filing that goes
 * through the tool with notifications configured). Nothing goes to anyone else.
 *
 *   READ_ONLY=1 APP=https://studio.pentinian.com node scripts/verify-connector.mjs
 *
 * READ_ONLY=1 is the mode for the live address, where a notification is a real
 * email. It seeds and cleans up exactly as above and proves every refusal and
 * every read, but it never calls send_to_studio and skips the cap test, so
 * nothing is filed through the route and no notification can be sent. It says
 * so in its output. Without the variable the script runs in full.
 */
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { mintConnectorKey } from './connector-key.mjs';

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const APP = process.env.APP;
const READ_ONLY = process.env.READ_ONLY === '1';
if (!URL_ || !SVC || !APP) {
  console.error('Missing env. Run: set -a; source .env.local; set +a; and set APP to the running app.');
  process.exit(1);
}

const svc = createClient(URL_, SVC, { auth: { persistSession: false } });
const ENDPOINT = new URL('/api/mcp', APP).toString();
const FILED_MARK = 'Sent through the Claude connector.';

let pass = 0, fail = 0;
const ok = (m, d = '') => { pass++; console.log('  PASS  ' + m + (d ? '   ' + d : '')); };
const bad = (m, d = '') => { fail++; console.log('  FAIL  ' + m + (d ? '   ' + d : '')); };
const check = (cond, m, d) => (cond ? ok(m) : bad(m, d));

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const stamp = Date.now();
const made = { users: [], clients: [], projects: [], objects: [], released: [], notes: [] };

function block(daysAgo, startHour, minutes) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(startHour, 0, 0, 0);
  return { started_at: d.toISOString(), ended_at: new Date(d.getTime() + minutes * 60000).toISOString(), minutes };
}

let seq = 0;
async function rpc(key, method, params, { header = 'authorization' } = {}) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (key) headers[header] = header === 'authorization' ? `Bearer ${key}` : key;
  const res = await fetch(ENDPOINT, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* left null */ }
  return { status: res.status, headers: res.headers, json };
}
const callTool = async (key, name, args) => {
  const r = await rpc(key, 'tools/call', { name, arguments: args });
  return { ...r, text: r.json?.result?.content?.map((c) => c.text).join('\n') ?? '', isError: !!r.json?.result?.isError };
};

async function makeReader(tag) {
  const email = `connector-${tag}-${stamp}@pentinian.test`;
  const { data: u, error } = await svc.auth.admin.createUser({ email, password: randomUUID() + 'Aa1!', email_confirm: true });
  if (error) throw error;
  made.users.push(u.user.id);
  const name = tag === 'test' ? 'Connector Test' : 'Connector Other';
  const { data: c, error: cErr } = await svc.from('clients').insert({ name: `${name} Co`, email, user_id: u.user.id }).select().single();
  if (cErr) throw cErr;
  made.clients.push(c.id);
  const { data: p, error: pErr } = await svc.from('projects')
    .insert({ client_id: c.id, name: `${name} Project`, client_facing: true }).select().single();
  if (pErr) throw pErr;
  made.projects.push(p.id);
  return { user: u.user.id, email, client: c.id, project: p.id };
}

try {
  console.log('\n=== seeding ===');
  const a = await makeReader('test');
  const b = await makeReader('other');
  const { data: s, error: sErr } = await svc.auth.admin.createUser({
    email: `connector-staff-${stamp}@pentinian.test`, password: randomUUID() + 'Aa1!', email_confirm: true,
    app_metadata: { role: 'admin' },
  });
  if (sErr) throw sErr;
  made.users.push(s.user.id);

  const shown = `${a.project}/connector-shown.png`;
  const held = `${a.project}/connector-held.png`;
  const filesOk = `${a.project}/files/connector-ok.png`;
  const foreign = `${b.project}/connector-foreign.png`;
  for (const p of [shown, held, filesOk, foreign]) {
    const { error } = await svc.storage.from('shots').upload(p, PNG, { contentType: 'image/png', upsert: true });
    if (error) throw error;
    made.objects.push(p);
  }

  const soon = new Date(Date.now() + 7 * 864e5).toISOString();
  const { data: rel, error: rErr } = await svc.from('work_log_released').insert([
    { project_id: a.project, title: 'Connector shown work', eli5: 'Plain words about shown work.', why: 'Data integrity\nShown sentence.',
      visible: true, release_at: null, shots: [shown], ...block(2, 10, 90) },
    // Each forbidden row carries a marker in capitals (what the checks look for)
    // beside lower case words found nowhere else (what the searches ask for). A
    // search never asks for a marker, so the tool echoing the question cannot
    // look like a leak, and a real leak brings the marker back with the row.
    { project_id: a.project, title: 'HELD BACK', eli5: 'HELDWORD heron lantern', visible: false, release_at: null, shots: [held], ...block(3, 10, 60) },
    { project_id: a.project, title: 'NOT DUE YET', eli5: 'DUEWORD walrus kettle', visible: true, release_at: soon, ...block(1, 10, 60) },
    { project_id: b.project, title: 'SOMEONE ELSE WORK', eli5: 'OTHERWORD falcon ribbon', visible: true, release_at: null, shots: [foreign], ...block(2, 12, 120) },
  ]).select('id');
  if (rErr) throw rErr;
  made.released.push(...rel.map((r) => r.id));

  const { data: notes, error: nErr } = await svc.from('project_notes').insert([
    { project_id: a.project, kind: 'request', title: 'Answered with a picture', body: 'studio answer', status: 'done',
      from_client: false, released_at: new Date().toISOString(), shot: filesOk, url: 'https://example.test/done' },
    { project_id: a.project, kind: 'request', title: 'Points outside its folder', body: 'x', status: 'doing',
      from_client: false, released_at: new Date().toISOString(), shot: foreign },
    { project_id: a.project, kind: 'request', title: 'STAGEDWORD staged studio row', body: 'quartz meadow', status: 'open',
      from_client: false, released_at: null },
    { project_id: b.project, kind: 'request', title: 'OTHERWORD their request', body: 'cobalt orchard', status: 'open',
      from_client: true, released_at: null, author_id: b.user },
  ]).select('id,title');
  if (nErr) throw nErr;
  made.notes.push(...notes.map((r) => r.id));
  const noteId = (t) => notes.find((r) => r.title.startsWith(t)).id;
  console.log('  two readers, one staff account, four entries, four notes, four objects');

  const keyA = mintConnectorKey(a.user, a.project, 30);

  console.log('\n=== the door ===');
  const none = await rpc(null, 'initialize', { protocolVersion: '2025-06-18' });
  check(none.status === 401 && none.headers.get('www-authenticate') === 'Bearer', 'no key: 401 with WWW-Authenticate: Bearer', String(none.status));
  const forged = keyA.slice(0, -4) + (keyA.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  check((await rpc(forged, 'ping')).status === 401, 'a forged key is refused');
  const expired = mintConnectorKey(a.user, a.project, 1, Math.floor(Date.now() / 1000) - 2 * 86400);
  check((await rpc(expired, 'ping')).status === 401, 'an expired key is refused');
  check((await rpc(mintConnectorKey(s.user.id, a.project, 30), 'ping')).status === 401, 'a staff key is refused');
  check((await rpc(mintConnectorKey(a.user, b.project, 30), 'ping')).status === 401, 'a key naming another client\'s project is refused');
  const good = await rpc(keyA, 'initialize', { protocolVersion: '2025-06-18' });
  check(good.status === 200 && good.json?.result?.serverInfo?.name === 'pentinian-window', 'a good key opens it (script mints, route reads: no drift)');
  check((await rpc(keyA, 'ping', {}, { header: 'x-api-key' })).status === 200, 'x-api-key works too');
  const getRes = await fetch(ENDPOINT);
  check(getRes.status === 405 && getRes.headers.get('allow') === 'POST', 'GET is 405 with Allow: POST');
  const optRes = await fetch(ENDPOINT, { method: 'OPTIONS' });
  check(optRes.status === 204 && optRes.headers.get('allow') === 'POST, OPTIONS', 'OPTIONS is 204 with Allow: POST, OPTIONS');

  console.log('\n=== what it shows ===');
  // Echoes, read from lib/connector/tools.ts and protocol.ts: search repeats the
  // caller's words in both its answers; guide repeats a topic only when the
  // project has topics (none in this build); request never repeats the id; an
  // unknown tool name is repeated, and no check here calls one. So no call below
  // carries a marker in its arguments: searches ask for the lower case words
  // seeded beside the markers, and a leak would bring the marker back.
  const from = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10);
  const to = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const outputs = [];
  for (const [name, args] of [
    ['whats_new', { since: from }],
    ['work_log', { from, to }],
    ['work_log', {}],
    ['search', { words: 'shown work' }], // must FIND the shown row
    ['search', { words: 'heron lantern' }], // beside HELDWORD
    ['search', { words: 'walrus kettle' }], // beside DUEWORD
    ['search', { words: 'falcon ribbon' }], // beside OTHERWORD, the other project's entry
    ['search', { words: 'quartz meadow' }], // beside STAGEDWORD
    ['search', { words: 'cobalt orchard' }], // beside OTHERWORD, the other project's request
    ['my_requests', {}],
    ['request', { id: noteId('OTHERWORD') }],
    ['request', { id: noteId('STAGEDWORD') }],
    ['guide', {}],
  ]) {
    const r = await callTool(keyA, name, args);
    const label = name === 'search' ? `search "${args.words}"` : name === 'request' ? 'request (a forbidden id)' : `${name} ${JSON.stringify(args)}`;
    outputs.push({ label, text: r.text, isError: r.isError });
  }
  // On a failure, say which call held the marker and show 80 characters around
  // it. What is shown is this script's own seeded text, never a key.
  const where = (re) =>
    outputs.flatMap((o) => {
      const m = re.exec(o.text);
      if (!m) return [];
      const at = Math.max(0, m.index - 40);
      return [`${o.label}: ...${o.text.slice(at, at + 80).replace(/\s+/g, ' ')}...`];
    }).join(' | ');
  const never = (re, m) => { const w = where(re); check(!w, m, w); };
  check(outputs.find((o) => o.label === 'search "shown work"')?.text.includes('Connector shown work'),
    'search finds the shown row (the search itself works)');
  never(/HELD BACK|HELDWORD/, 'a day held by visible is never returned by any tool');
  never(/NOT DUE YET|DUEWORD/, 'a day released later is never returned by any tool');
  never(/SOMEONE ELSE|OTHERWORD/, 'the other project\'s rows are never returned');
  never(/STAGEDWORD/, 'a staged studio note is never returned');
  const all = outputs.map((o) => o.text).join('\n');
  check(!all.includes(held) && !all.includes(foreign), 'no held or foreign object path appears');

  // The same, without search: read straight from the listing tools.
  const forbiddenTitles = ['HELD BACK', 'NOT DUE YET', 'SOMEONE ELSE WORK'];
  for (const [name, args] of [['work_log', { from, to }], ['whats_new', { since: from }]]) {
    const t = (await callTool(keyA, name, args)).text;
    const leaked = forbiddenTitles.filter((x) => t.includes(x));
    check(t.includes('Connector shown work') && !leaked.length,
      `${name} over the seeded range holds the shown day and no held or foreign one`, leaked.join(', ') || 'shown day missing');
  }
  const mine = (await callTool(keyA, 'my_requests', {})).text;
  check(!mine.includes('STAGEDWORD') && !mine.includes('OTHERWORD'), 'my_requests holds neither the staged note nor the other project\'s request');
  for (const t of ['STAGEDWORD', 'OTHERWORD']) {
    const r = await callTool(keyA, 'request', { id: noteId(t) });
    check(r.isError && /no request with that id/.test(r.text), `request with the ${t === 'STAGEDWORD' ? 'staged note' : 'other project\'s request'} id answers not found`);
  }

  console.log('\n=== screenshots ===');
  const withPic = await callTool(keyA, 'request', { id: noteId('Answered with a picture') });
  check(/Screenshot \(this link works for one hour\): https?:\/\//.test(withPic.text), 'a readable object gets a one hour link');
  const outside = await callTool(keyA, 'request', { id: noteId('Points outside') });
  check(!outside.isError && !/Screenshot/.test(outside.text), 'an object outside the project folder gets no link');

  console.log('\n=== filing ===');
  if (READ_ONLY) {
    console.log('  SKIPPED  READ_ONLY=1: send_to_studio and the cap test were not run; nothing was filed and no notification was sent');
  } else {
    const words = `  connector verify ${stamp}\nkept exactly  `;
    const filed = await callTool(keyA, 'send_to_studio', { kind: 'request', title: 'Verify filing', words, note: 'Verifier note.' });
    check(!filed.isError, 'send_to_studio answers', filed.text.slice(0, 120));
    const { data: mineRows } = await svc.from('project_notes').select('id,project_id,kind,status,from_client,author_id,released_at,body')
      .like('body', `%connector verify ${stamp}%`);
    for (const r of mineRows ?? []) made.notes.push(r.id);
    check(mineRows?.length === 1, 'exactly one row landed', String(mineRows?.length));
    const row = mineRows?.[0];
    check(row && row.project_id === a.project && row.kind === 'request' && row.status === 'open' && row.from_client === true
      && row.author_id === a.user && row.released_at === null, 'on the right project, open, from the client, by the client, unreleased');
    check(row?.body?.includes(`His words:\n${words}\n`) && row?.body?.endsWith(FILED_MARK), 'their words kept exactly, marked as from the connector');
    const { count: onB } = await svc.from('project_notes').select('id', { count: 'exact', head: true })
      .eq('project_id', b.project).like('body', `%${FILED_MARK}`);
    check(onB === 0, 'nothing landed on the other project');

    // The cap: 18 more straight into the table (no mail), so this project holds 19
    // connector filings; the tool's 20th lands, the 21st is refused.
    const fill = Array.from({ length: 18 }, (_, i) => ({ project_id: a.project, kind: 'request', title: `cap ${i}`,
      body: `cap fill\n\n${FILED_MARK}`, status: 'open', from_client: true, author_id: a.user, released_at: null }));
    const { data: filler, error: fErr } = await svc.from('project_notes').insert(fill).select('id');
    if (fErr) throw fErr;
    made.notes.push(...filler.map((r) => r.id));
    const twentieth = await callTool(keyA, 'send_to_studio', { kind: 'question', title: 'Twentieth', words: `twentieth ${stamp}`, note: 'n' });
    check(!twentieth.isError, 'the 20th filing in a day lands');
    const twentyFirst = await callTool(keyA, 'send_to_studio', { kind: 'question', title: 'Twenty first', words: `twentyfirst ${stamp}`, note: 'n' });
    check(twentyFirst.isError && /24 hours/.test(twentyFirst.text), 'the 21st is refused');
    const { data: extra } = await svc.from('project_notes').select('id,body').eq('project_id', a.project).like('body', `%${stamp}%`);
    for (const r of extra ?? []) if (!made.notes.includes(r.id)) made.notes.push(r.id);
    check(!(extra ?? []).some((r) => r.body.includes(`twentyfirst ${stamp}`)), 'the refused filing wrote nothing');
  }

  console.log('\n=== revoke ===');
  const { data: au } = await svc.auth.admin.getUserById(a.user);
  await svc.auth.admin.updateUserById(a.user, { app_metadata: { ...au.user.app_metadata, connector_keys_after: Math.floor(Date.now() / 1000) + 1 } });
  check((await rpc(keyA, 'ping')).status === 401, 'after a revoke, the key that worked is refused');

  console.log('\n=== events ===');
  const { data: ev } = await svc.from('system_events').select('detail,meta').eq('kind', 'connector')
    .contains('meta', { project: a.project }).limit(100);
  check((ev ?? []).length > 0, 'tool calls are recorded under kind connector');
  check(!(ev ?? []).some((e) => JSON.stringify(e).includes(String(stamp))), 'no recorded event carries the words');
  // Events are not deleted: they hold no words, and the table trims itself.
} catch (e) {
  bad('the run stopped', e?.message ?? String(e));
} finally {
  console.log('\n=== cleanup ===');
  if (made.notes.length) await svc.from('project_notes').delete().in('id', made.notes);
  if (made.projects.length) await svc.from('project_notes').delete().in('project_id', made.projects);
  if (made.released.length) await svc.from('work_log_released').delete().in('id', made.released);
  if (made.objects.length) await svc.storage.from('shots').remove(made.objects);
  if (made.projects.length) await svc.from('projects').delete().in('id', made.projects);
  if (made.clients.length) await svc.from('clients').delete().in('id', made.clients);
  for (const u of made.users) await svc.auth.admin.deleteUser(u);

  const left = [];
  if (made.projects.length) {
    const { count: n1 } = await svc.from('project_notes').select('id', { count: 'exact', head: true }).in('project_id', made.projects);
    const { count: n2 } = await svc.from('work_log_released').select('id', { count: 'exact', head: true }).in('project_id', made.projects);
    const { count: n3 } = await svc.from('projects').select('id', { count: 'exact', head: true }).in('id', made.projects);
    if (n1) left.push(`${n1} notes`);
    if (n2) left.push(`${n2} entries`);
    if (n3) left.push(`${n3} projects`);
    for (const p of made.projects) {
      const { data: objs } = await svc.storage.from('shots').list(p, { limit: 100 });
      const { data: files } = await svc.storage.from('shots').list(`${p}/files`, { limit: 100 });
      const real = [...(objs ?? []), ...(files ?? [])].filter((o) => o.id);
      if (real.length) left.push(`${real.length} objects under ${p}`);
    }
  }
  if (made.clients.length) {
    const { count } = await svc.from('clients').select('id', { count: 'exact', head: true }).in('id', made.clients);
    if (count) left.push(`${count} clients`);
  }
  for (const u of made.users) {
    const { data } = await svc.auth.admin.getUserById(u);
    if (data?.user) left.push(`user ${u}`);
  }
  left.length ? bad('cleanup left things behind', left.join(', ')) : ok('everything this run made is gone');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
