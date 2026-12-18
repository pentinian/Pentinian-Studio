#!/usr/bin/env node
/**
 * A walk harness for the Window connector: lets a model use /api/mcp the way a
 * client's Claude would, on a throwaway reader whose project holds a copy of one
 * real week of the work log. No real person's key is made or used.
 *
 *   set -a; source .env.local; set +a; export APP=https://studio.pentinian.com
 *   node scripts/connector-walk.mjs setup --days <days.json> --state <dir>
 *   node scripts/connector-walk.mjs init --state <dir>
 *   node scripts/connector-walk.mjs call <tool> '<json arguments>' --state <dir>
 *   node scripts/connector-walk.mjs teardown --state <dir>
 *
 * APP is set AFTER sourcing: .env.local ships APP empty (gate.sh, note 1).
 *
 * setup makes one throwaway reader on @pentinian.test, the client "Connector Walk
 * Test Co" and the project "Connector Walk Test Project" (both caught by
 * scripts/leftovers.mjs), one released and shown entry per day in the days file,
 * two requests from the client, and a key good for one day. Everything is written
 * with the service key and no signed-in session. Each id is recorded in
 * <state>/made.json the moment it exists, so a run that dies halfway can still be
 * undone by teardown, which also finds this run's rows by its stamp.
 *
 * The key lives only in <state>/key (mode 0600). No command prints the key, the
 * service key or any env value. call refuses send_to_studio: on the live address
 * it would file a request and mail the studio.
 */
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mintConnectorKey } from './connector-key.mjs';

// ---- copied word for word from /Users/penfinity/Studio/_pentinian/worklog-tool/scripts/window_days.mjs ----
// (fmt, hm, dayTitle, dayBody). This is the grammar the Window and the connector
// parse (lib/worklog/parse.ts). Keep in step with that file.
const fmt = (h) => String(Math.round(h * 100) / 100);
const hm = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }).replace(':00', '');
const dayTitle = (d) => `${d.weekday}, ${new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}: ${fmt(d.hours)} hours`;
const dayBody = (d) => {
  const lines = [];
  if (d.purpose) lines.push(`Purpose: ${d.purpose}`);
  const co = Object.entries(d.by_company).filter(([, h]) => h > 0).map(([c, h]) => `${c} ${fmt(h)} h`).join(', ');
  const oh = d.entries.reduce((a, e) => a + (e.office_hours ?? 0), 0), rh = d.entries.reduce((a, e) => a + (e.remote_hours ?? 0), 0);
  lines.push(`${hm(d.start)} to ${hm(d.finish)}. ${co}. Office ${fmt(oh)} h, remote ${fmt(rh)} h.`);
  for (const e of d.entries) {
    // The reason comes first and in capitals, then the sentence on what would have
    // gone wrong without the work; the client asks "did I need that?" per line.
    const tag = e.reason ? ` [${e.reason.toUpperCase()}]` : '';
    if (e.kind === 'office') { lines.push(`${hm(e.start)} to ${hm(e.end)}: ${e.title}${tag} (${e.company}, ${(e.where ?? 'remote').toLowerCase()})`); if (e.why) lines.push(`  ${e.why}`); for (const it of e.items ?? []) lines.push(`  • ${it}`); continue; }
    lines.push(`${hm(e.start)} to ${hm(e.end)}: ${e.title}${tag} (${e.company}${e.parallel ? ', in parallel' : ''}, ${(e.where ?? 'remote').toLowerCase()})`);
    if (e.why) lines.push(`  ${e.why}`);
    if (e.summary) lines.push(`  ${e.summary}`);
    for (const it of e.items) lines.push(`  • ${it}`);
  }
  // Work that ran outside the counted window (5 AM to 10 PM): the content is logged, the hours are not.
  for (const o of d.outside ?? []) {
    lines.push(`${o.span}, not counted: ${o.title}${o.reason ? ` [${o.reason.toUpperCase()}]` : ''} (${o.company}, outside 5 AM to 10 PM)`);
    if (o.why) lines.push(`  ${o.why}`);
    if (o.summary) lines.push(`  ${o.summary}`);
    for (const it of o.items ?? []) lines.push(`  • ${it}`);
  }
  return lines.join('\n');
};
// ---- end of copy ----

export { fmt, hm, dayTitle, dayBody };

const CLIENT_NAME = 'Connector Walk Test Co';
const PROJECT_NAME = 'Connector Walk Test Project';
const EMAIL_PREFIX = 'connector-walk-';
const EMAIL_DOMAIN = '@pentinian.test';
const REFUSE_SEND =
  'send_to_studio is not called in a walk on the live address (it would mail the studio). Write the call you would make into your report instead.';

const REQUESTS = [
  { title: 'Show the carat weight on the ring card',
    body: 'I could not see the carat weight when I looked at a ring on my phone.',
    status: 'open', url: null },
  { title: 'Fix the bag count in the header',
    body: 'The number by the bag was wrong after I changed a reserve to a purchase.',
    status: 'done', url: 'https://artinianco.com/' },
];

function die(msg) {
  console.error(msg);
  process.exit(1);
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function service() {
  const U = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const S = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!U || !S) die('Missing env. Run: set -a; source .env.local; set +a');
  return createClient(U, S, { auth: { persistSession: false } });
}

function endpoint() {
  const APP = process.env.APP;
  if (!APP) die('APP is not set. Export it after sourcing .env.local, e.g. export APP=https://studio.pentinian.com');
  let u;
  try { u = new URL('/api/mcp', APP); } catch { die('APP is not a valid address.'); }
  return u.toString();
}

const files = (state) => ({ made: path.join(state, 'made.json'), key: path.join(state, 'key') });

// ------------------------------------------------------------------ setup ----
async function setup(args) {
  const daysPath = flag(args, '--days');
  const state = flag(args, '--state');
  if (!daysPath || !state) die('Usage: setup --days <days.json> --state <dir>');
  const f = files(state);
  if (fs.existsSync(f.made)) die(`${f.made} already exists. Run teardown --state ${state} first. Nothing was made.`);
  if (fs.existsSync(f.key)) die(`${f.key} already exists. Run teardown --state ${state} first. Nothing was made.`);

  let days;
  try { days = JSON.parse(fs.readFileSync(daysPath, 'utf8')).days; } catch (e) { die(`Could not read the days file: ${e.message}`); }
  if (!Array.isArray(days) || !days.length) die('The days file holds no days.');
  for (const d of days) {
    if (!d?.date || !d?.weekday || !d?.start || !d?.finish || typeof d.hours !== 'number' || !d.by_company || !Array.isArray(d.entries)) {
      die(`A day in the file is missing a field the grammar needs (${d?.date ?? 'no date'}). Nothing was made.`);
    }
  }
  // Build every row's words before touching the database, so a grammar error makes nothing.
  const built = days.map((d) => ({ d, title: dayTitle(d), eli5: dayBody(d) }));

  const svc = service();
  const stamp = Date.now();
  const made = { stamp, email: `${EMAIL_PREFIX}${stamp}${EMAIL_DOMAIN}`, users: [], clients: [], projects: [], released: [], notes: [], key: false };
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  const save = () => fs.writeFileSync(f.made, JSON.stringify(made, null, 2) + '\n', { mode: 0o600 });
  // Written first and with flag wx, so two setups racing on one folder cannot both proceed.
  fs.writeFileSync(f.made, JSON.stringify(made, null, 2) + '\n', { mode: 0o600, flag: 'wx' });

  try {
    const { data: u, error: uErr } = await svc.auth.admin.createUser({
      email: made.email, password: randomUUID() + 'Aa1!', email_confirm: true,
    });
    if (uErr) throw new Error(`user: ${uErr.message}`);
    made.users.push(u.user.id); save();

    const { data: c, error: cErr } = await svc.from('clients')
      .insert({ name: CLIENT_NAME, email: made.email, user_id: u.user.id }).select('id').single();
    if (cErr) throw new Error(`client: ${cErr.message}`);
    made.clients.push(c.id); save();

    const { data: p, error: pErr } = await svc.from('projects')
      .insert({ client_id: c.id, name: PROJECT_NAME, client_facing: true }).select('id').single();
    if (pErr) throw new Error(`project: ${pErr.message}`);
    made.projects.push(p.id); save();

    // One released, shown day per day in the file. No work_log_raw row is made:
    // the client side reads work_log_released only, raw_id is nullable (the
    // verifier inserts the same way), and a raw row would be one more thing to
    // leave behind. ended_at is what a release copies from the raw row, which the
    // quarry route sets to started_at plus minutes.
    let minutesTotal = 0;
    for (const { d, title, eli5 } of built) {
      const minutes = Math.round(d.hours * 60);
      const started = new Date(d.start);
      const { data: r, error: rErr } = await svc.from('work_log_released').insert({
        project_id: p.id, title, eli5, why: '', area: 'Work log',
        started_at: started.toISOString(), ended_at: new Date(started.getTime() + minutes * 60000).toISOString(),
        minutes, shots: [], visible: true, release_at: null,
      }).select('id').single();
      if (rErr) throw new Error(`entry ${d.date}: ${rErr.message}`);
      made.released.push(r.id); save();
      minutesTotal += minutes;
    }

    for (const q of REQUESTS) {
      const { data: n, error: nErr } = await svc.from('project_notes').insert({
        project_id: p.id, kind: 'request', title: q.title, body: q.body, url: q.url, shot: null,
        status: q.status, from_client: true, author_id: u.user.id, released_at: null,
      }).select('id').single();
      if (nErr) throw new Error(`request "${q.title}": ${nErr.message}`);
      made.notes.push(n.id); save();
    }

    // The key: one day, to a file only this user can read. Never printed.
    const key = mintConnectorKey(u.user.id, p.id, 1);
    fs.writeFileSync(f.key, key + '\n', { mode: 0o600, flag: 'wx' });
    fs.chmodSync(f.key, 0o600);
    made.key = true; save();

    console.log(`project ${p.id}`);
    console.log(`made: 1 user, 1 client, 1 project, ${made.released.length} entries (${minutesTotal} minutes), ${made.notes.length} requests, 1 key (file only, good for one day)`);
    console.log(`state: ${state}`);
  } catch (e) {
    console.error(`setup stopped: ${e?.message ?? String(e)}`);
    console.error(`What was made is in ${f.made}. Run teardown --state ${state} to remove it.`);
    process.exit(1);
  }
}

// ---------------------------------------------------------------- the wire ----
let seq = 0;
function readKey(state) {
  const f = files(state);
  if (!fs.existsSync(f.key)) die(`No key in ${state}. Run setup first.`);
  return fs.readFileSync(f.key, 'utf8').trim();
}

async function rpc(key, method, params) {
  const res = await fetch(endpoint(), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${key}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* left null */ }
  return { status: res.status, json };
}

function statusLine(r) {
  if (r.status !== 200) console.log(`HTTP ${r.status}`);
  if (r.json?.error) console.log(`(rpc error) ${r.json.error.code ?? ''} ${r.json.error.message ?? ''}`.trim());
}

async function init(args) {
  const state = flag(args, '--state');
  if (!state) die('Usage: init --state <dir>');
  endpoint();
  const key = readKey(state);

  const i = await rpc(key, 'initialize', {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'connector-walk', version: '1' },
  });
  console.log('=== initialize ===');
  statusLine(i);
  const info = i.json?.result?.serverInfo;
  if (info) console.log(`server: ${info.name ?? ''} ${info.version ?? ''}`.trim());
  if (i.json?.result?.protocolVersion) console.log(`protocol: ${i.json.result.protocolVersion}`);
  console.log('\n--- instructions ---');
  console.log(i.json?.result?.instructions ?? '(none)');

  const t = await rpc(key, 'tools/list', {});
  console.log('\n=== tools/list ===');
  statusLine(t);
  for (const tool of t.json?.result?.tools ?? []) {
    console.log(`\n--- ${tool.name} ---`);
    console.log(tool.description ?? '(no description)');
    console.log('input schema:');
    console.log(JSON.stringify(tool.inputSchema ?? {}, null, 2));
  }
}

async function call(args) {
  const name = args[0];
  const raw = args[1];
  const state = flag(args, '--state');
  if (!name || name.startsWith('--')) die("Usage: call <tool> '<json arguments>' --state <dir>");
  // Refused before anything else is read or sent.
  if (name === 'send_to_studio') { console.log(REFUSE_SEND); process.exit(2); }
  if (!state) die("Usage: call <tool> '<json arguments>' --state <dir>");
  let toolArgs = {};
  if (raw !== undefined && !raw.startsWith('--')) {
    try { toolArgs = JSON.parse(raw); } catch { die('The arguments are not valid JSON.'); }
    if (toolArgs === null || typeof toolArgs !== 'object' || Array.isArray(toolArgs)) die('The arguments must be a JSON object.');
  }
  endpoint();
  const key = readKey(state);
  const r = await rpc(key, 'tools/call', { name, arguments: toolArgs });
  statusLine(r);
  const text = r.json?.result?.content?.map((c) => c.text ?? '').join('\n') ?? '';
  if (text) console.log(text);
  if (r.json?.result?.isError) console.log('(isError)');
}

// --------------------------------------------------------------- teardown ----
async function teardown(args) {
  const state = flag(args, '--state');
  if (!state) die('Usage: teardown --state <dir>');
  const f = files(state);
  if (!fs.existsSync(f.made)) {
    if (fs.existsSync(f.key)) fs.rmSync(f.key, { force: true });
    console.log(`Nothing to remove: no ${f.made} (already torn down).`);
    return;
  }
  const made = JSON.parse(fs.readFileSync(f.made, 'utf8'));
  const stamp = made.stamp;
  const email = made.email ?? `${EMAIL_PREFIX}${stamp}${EMAIL_DOMAIN}`;
  if (!stamp || !email.endsWith(EMAIL_DOMAIN) || !email.startsWith(EMAIL_PREFIX)) die('made.json does not look like this harness wrote it. Nothing was removed.');
  const svc = service();

  // Anything with this run's stamp, found by query, joins what made.json names:
  // a run that died between a create and its save is still undone.
  const users = new Set(made.users ?? []);
  const { data: list, error: lErr } = await svc.auth.admin.listUsers({ perPage: 1000 });
  if (lErr) die(`Could not read the user list: ${lErr.message}. Nothing was removed.`);
  for (const u of list?.users ?? []) if ((u.email ?? '').toLowerCase() === email.toLowerCase()) users.add(u.id);
  const clients = new Set(made.clients ?? []);
  const { data: cs } = await svc.from('clients').select('id').eq('email', email);
  for (const c of cs ?? []) clients.add(c.id);
  const projects = new Set(made.projects ?? []);
  if (clients.size) {
    const { data: ps } = await svc.from('projects').select('id,name').in('client_id', [...clients]);
    for (const p of ps ?? []) if (p.name === PROJECT_NAME) projects.add(p.id);
  }
  const P = [...projects], C = [...clients], N = made.notes ?? [], R = made.released ?? [];

  const removed = {};
  const count = async (q) => (await q).count ?? 0;
  const errs = [];
  const del = async (label, q) => { const { error, count: n } = await q; if (error) errs.push(`${label}: ${error.message}`); removed[label] = (removed[label] ?? 0) + (n ?? 0); };
  if (N.length) await del('notes', svc.from('project_notes').delete({ count: 'exact' }).in('id', N));
  if (P.length) await del('notes', svc.from('project_notes').delete({ count: 'exact' }).in('project_id', P));
  if (R.length) await del('entries', svc.from('work_log_released').delete({ count: 'exact' }).in('id', R));
  if (P.length) await del('entries', svc.from('work_log_released').delete({ count: 'exact' }).in('project_id', P));
  if (P.length) await del('projects', svc.from('projects').delete({ count: 'exact' }).in('id', P));
  if (C.length) await del('clients', svc.from('clients').delete({ count: 'exact' }).in('id', C));
  removed.users = 0;
  for (const u of users) {
    const { error } = await svc.auth.admin.deleteUser(u);
    if (error && !/not found/i.test(error.message)) errs.push(`user: ${error.message}`);
    else if (!error) removed.users++;
  }

  // Proof by query: nothing with this run's stamp is left.
  const left = [];
  if (P.length) {
    const n1 = await count(svc.from('project_notes').select('id', { count: 'exact', head: true }).in('project_id', P));
    const n2 = await count(svc.from('work_log_released').select('id', { count: 'exact', head: true }).in('project_id', P));
    const n3 = await count(svc.from('projects').select('id', { count: 'exact', head: true }).in('id', P));
    if (n1) left.push(`${n1} notes`);
    if (n2) left.push(`${n2} entries`);
    if (n3) left.push(`${n3} projects`);
  }
  if (N.length) {
    const n = await count(svc.from('project_notes').select('id', { count: 'exact', head: true }).in('id', N));
    if (n) left.push(`${n} notes by id`);
  }
  if (R.length) {
    const n = await count(svc.from('work_log_released').select('id', { count: 'exact', head: true }).in('id', R));
    if (n) left.push(`${n} entries by id`);
  }
  const c1 = await count(svc.from('clients').select('id', { count: 'exact', head: true }).eq('email', email));
  if (c1) left.push(`${c1} clients with this run's address`);
  if (C.length) {
    const c2 = await count(svc.from('clients').select('id', { count: 'exact', head: true }).in('id', C));
    if (c2) left.push(`${c2} clients by id`);
  }
  const { data: after, error: aErr } = await svc.auth.admin.listUsers({ perPage: 1000 });
  if (aErr) left.push(`the user list could not be read (${aErr.message})`);
  else {
    const still = (after?.users ?? []).filter((u) => users.has(u.id) || (u.email ?? '').includes(String(stamp)));
    if (still.length) left.push(`${still.length} users with this run's stamp`);
  }

  console.log(`removed: ${removed.notes ?? 0} notes, ${removed.entries ?? 0} entries, ${removed.projects ?? 0} projects, ${removed.clients ?? 0} clients, ${removed.users} users`);
  if (errs.length) console.log(`errors: ${errs.join('; ')}`);
  if (left.length) {
    console.log(`LEFT BEHIND: ${left.join(', ')}. made.json and the key file are kept; run teardown again.`);
    process.exit(1);
  }
  fs.rmSync(f.key, { force: true });
  fs.rmSync(f.made, { force: true });
  console.log(`CLEAN: nothing with stamp ${stamp} is left. The key file and made.json are deleted.`);
}

// ------------------------------------------------------------------- main ----
const direct = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (direct) {
  const [cmd, ...rest] = process.argv.slice(2);
  const run = { setup, init, call, teardown }[cmd];
  if (!run) die("Usage: connector-walk.mjs setup --days <days.json> --state <dir> | init --state <dir> | call <tool> '<json>' --state <dir> | teardown --state <dir>");
  try {
    await run(rest);
  } catch (e) {
    // A message only: no request, header or env value is ever printed.
    die(`${cmd} stopped: ${e?.message ?? String(e)}`);
  }
}
