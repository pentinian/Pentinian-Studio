#!/usr/bin/env node
/**
 * The walker, measured. Written for the Lead to run once the walker exists.
 *
 *   set -a; source .env.local; set +a
 *   APP=http://127.0.0.1:3001 node scripts/verify-walker.mjs
 *
 * Prerequisites: supabase/walker.sql applied, make-walker.mjs --apply run, and an
 * app answering at APP that carries this branch's route guard.
 *
 * Makes no account and sends no mail. Signs in as the walker only, through a
 * minted magic link token that is exchanged in memory (generateLink returns it
 * instead of mailing it). Never signs in as David or Pen: their access is checked
 * from the service side, by reading the rows that grant it.
 *
 * Every write probe is built so that if the fence FAILED, nothing real changes:
 * updates set a column to the value it already has, inserts are refused by the
 * database or the route before they land (and are cleaned up and failed if they
 * land anyway), and no delete is ever aimed at a real row. The delete fence is
 * proven instead by my_project_ids() answering empty for the walker, because
 * every client delete policy keys on it.
 */
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { randomUUID } from 'node:crypto';

const FAMILY = 'Artinian Gems and Caveman Gems';
const DAVID = (process.env.DAVID_EMAIL || 'david@artiniangems.com').toLowerCase();
const U = process.env.NEXT_PUBLIC_SUPABASE_URL;
const A = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const S = process.env.SUPABASE_SERVICE_ROLE_KEY;
const APP = process.env.APP || 'http://127.0.0.1:3001';
const WALKER_MSG = 'This account only reads. Nothing was saved.';

if (!U || !A || !S) {
  console.error('Missing env. Run: set -a; source .env.local; set +a');
  process.exit(1);
}

const svc = createClient(U, S, { auth: { persistSession: false } });
let pass = 0, fail = 0;
const ok = (m, d = '') => { pass++; console.log('  PASS  ' + m + (d ? '   ' + d : '')); };
const bad = (m, d = '') => { fail++; console.log('  FAIL  ' + m + (d ? '   ' + d : '')); };
const check = (cond, m, d = '') => (cond ? ok(m, d) : bad(m, d));

async function allUsers() {
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    out.push(...data.users);
    if (data.users.length < 200) break;
  }
  return out;
}

/* ------------------------------------------------------------- setup ---- */
const users = await allUsers();
const walkers = users.filter((u) => u.app_metadata?.walker === true);
if (walkers.length !== 1) {
  console.error(`Expected exactly one walker user, found ${walkers.length}. Run make-walker.mjs first.`);
  process.exit(1);
}
const walker = walkers[0];
const { data: fam } = await svc.from('projects').select('id,name,client_id').eq('name', FAMILY).single();
const { data: everyProject } = await svc.from('projects').select('id,name');
const others = (everyProject ?? []).filter((p) => p.id !== fam.id);

// A session for the walker with nothing mailed and no password known.
const { data: link, error: linkErr } = await svc.auth.admin.generateLink({ type: 'magiclink', email: walker.email });
if (linkErr) { console.error('Could not mint the walker a token: ' + linkErr.message); process.exit(1); }
const w = createClient(U, A, { auth: { persistSession: false } });
const { data: sess, error: otpErr } = await w.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token });
if (otpErr || !sess?.session) { console.error('Walker sign in failed: ' + (otpErr?.message ?? 'no session')); process.exit(1); }

const jar = [];
const sw = createServerClient(U, A, { cookies: { getAll: () => [], setAll: (l) => jar.push(...l) } });
await sw.auth.setSession({ access_token: sess.session.access_token, refresh_token: sess.session.refresh_token });
const cookie = jar.map((k) => `${k.name}=${k.value}`).join('; ');

console.log(`\nwalker ${walker.id}, family project ${fam.id}, against ${APP}`);

try {
  /* ------------------------------------------------ the mark itself ---- */
  console.log('\n=== who the walker is ===');
  check(walker.app_metadata?.role !== 'admin', 'the walker is not staff');
  const { data: asClient } = await svc.from('clients').select('id').eq('user_id', walker.id);
  check((asClient ?? []).length === 0, 'the walker is no clients row');
  const { data: wp } = await svc.from('project_walkers').select('project_id').eq('user_id', walker.id);
  check(wp?.length === 1 && wp[0].project_id === fam.id, 'one project_walkers row, the family project');
  const { data: mine, error: mineErr } = await w.rpc('my_project_ids');
  check(!mineErr && (mine ?? []).length === 0, 'my_project_ids() is empty for the walker, so every client write policy is false',
    mineErr?.message ?? JSON.stringify(mine));
  const { data: walks } = await w.rpc('walker_project_ids');
  check(JSON.stringify(walks) === JSON.stringify([fam.id]) || (walks?.length === 1 && String(walks[0]?.walker_project_ids ?? walks[0]) === fam.id),
    'walker_project_ids() is the family project and nothing else', JSON.stringify(walks));

  /* ------------------------------------------------------- reads ------- */
  console.log('\n=== what the Window reads ===');
  const { data: projs } = await w.from('projects').select('id,name');
  check(projs?.length === 1 && projs[0].id === fam.id, 'projects: the family project only', JSON.stringify(projs?.map((p) => p.name)));

  const nowIso = new Date().toISOString();
  const { count: wantLog } = await svc.from('work_log_released').select('id', { count: 'exact', head: true })
    .eq('project_id', fam.id).eq('visible', true).or(`release_at.is.null,release_at.lte.${nowIso}`);
  const { data: log } = await w.from('work_log_released').select('id,visible,release_at,project_id');
  check((log ?? []).length === wantLog && wantLog > 0, 'work_log_released: every released visible entry, nothing more', `${log?.length} of ${wantLog}`);
  check((log ?? []).every((r) => r.project_id === fam.id && r.visible !== false && (!r.release_at || r.release_at <= nowIso)),
    'and no held, hidden or other project entry');

  const { data: notes } = await w.from('project_notes').select('id,project_id,released_at,from_client');
  check((notes ?? []).every((n) => n.project_id === fam.id && (n.released_at || n.from_client)),
    'project_notes: released or client written, family only', String(notes?.length));
  const { count: wantNotes } = await svc.from('project_notes').select('id', { count: 'exact', head: true })
    .eq('project_id', fam.id).or('released_at.not.is.null,from_client.eq.true');
  check((notes ?? []).length === wantNotes, 'project_notes: the same count David would see', `${notes?.length} of ${wantNotes}`);

  const { data: com } = await w.from('comments').select('id,project_id');
  const { count: wantCom } = await svc.from('comments').select('id', { count: 'exact', head: true }).eq('project_id', fam.id);
  check((com ?? []).length === wantCom && (com ?? []).every((c) => c.project_id === fam.id), 'comments: the family thread only', `${com?.length} of ${wantCom}`);

  const { data: kit } = await w.from('window_brain').select('id');
  console.log(`  NOTE  window_brain returns ${kit?.length ?? 0} rows for the walker (known gap: the view keys on my_project_ids)`);

  const { data: files, error: filesErr } = await w.storage.from('shots').list(`${fam.id}/files`, { limit: 500 });
  const { data: filesSvc } = await svc.storage.from('shots').list(`${fam.id}/files`, { limit: 500 });
  check(!filesErr && (files ?? []).length === (filesSvc ?? []).length, 'storage: the files/ folder lists in full', `${files?.length} of ${filesSvc?.length}`);

  const releasedShot = (await svc.from('work_log_released').select('shots').eq('project_id', fam.id).eq('visible', true)
    .not('shots', 'is', null).limit(50)).data?.flatMap((r) => r.shots ?? [])[0];
  if (releasedShot) {
    const { data: s, error: e } = await w.storage.from('shots').createSignedUrl(releasedShot, 60);
    check(!e && s?.signedUrl, 'storage: a released screenshot signs', releasedShot);
  } else console.log('  NOTE  no released screenshot on the family project to sign');

  const res = await fetch(`${APP}/api/window-log?project=${fam.id}&from=2026-11-01&to=2026-11-30&format=csv`, { headers: { cookie } });
  check(res.status === 200, 'the work log download (csv) answers the walker', String(res.status));
  const pdf = await fetch(`${APP}/api/window-log?project=${fam.id}&from=2026-11-01&to=2026-11-30&format=pdf`, { headers: { cookie } });
  check(pdf.status === 200, 'the work log download (pdf) answers the walker', String(pdf.status));

  const win = await fetch(`${APP}/window`, { headers: { cookie }, redirect: 'manual' });
  check(win.status === 200, '/window opens', `${win.status} ${win.headers.get('location') ?? ''}`);

  /* --------------------------------------------- what it must not read -- */
  console.log('\n=== what it must not read ===');
  for (const p of others) {
    const { data } = await w.from('projects').select('id').eq('id', p.id);
    const { data: l } = await w.from('work_log_released').select('id').eq('project_id', p.id).limit(1);
    check(!(data ?? []).length && !(l ?? []).length, `no other project: ${p.name}`);
    const r = await fetch(`${APP}/api/window-log?project=${p.id}&from=2026-11-01&to=2026-11-30&format=csv`, { headers: { cookie } });
    check(r.status === 403, `  and its log download refuses`, String(r.status));
  }
  for (const t of ['work_log_raw', 'clients', 'sessions', 'questions', 'site_config', 'mail_ledger',
                   'access_requests', 'system_events', 'brain_entries', 'project_walkers']) {
    const { data, error } = await w.from(t).select('*').limit(1);
    check(error || (data ?? []).length === 0, `${t}: nothing`, error ? 'refused: ' + error.message : '0 rows');
  }
  const heldShot = (await svc.from('work_log_raw').select('shots').eq('project_id', fam.id).not('shots', 'is', null).limit(200)).data
    ?.flatMap((r) => r.shots ?? []);
  const releasedAll = new Set((await svc.from('work_log_released').select('shots').eq('project_id', fam.id)).data?.flatMap((r) => r.shots ?? []));
  const unreleased = (heldShot ?? []).find((p) => !releasedAll.has(p) && !p.split('/')[1]?.startsWith('files'));
  if (unreleased) {
    const { error } = await w.storage.from('shots').createSignedUrl(unreleased, 60);
    check(!!error, 'storage: an unreleased screenshot does not sign', unreleased);
  } else console.log('  NOTE  no unreleased screenshot to probe');

  const at = await fetch(`${APP}/atelier`, { headers: { cookie }, redirect: 'manual' });
  check(at.status === 307 && (at.headers.get('location') ?? '').includes('/no-access'), '/atelier refuses', `${at.status} -> ${at.headers.get('location')}`);
  for (const [m, p] of [['GET', '/api/quarry'], ['GET', '/api/projects'], ['GET', '/api/people'], ['GET', '/api/mail'],
                        ['GET', '/api/health'], ['GET', '/api/brain'], ['GET', '/api/console'], ['GET', '/api/comments'],
                        ['GET', '/api/access-request']]) {
    const r = await fetch(`${APP}${p}`, { method: m, headers: { cookie }, cache: 'no-store' });
    check(r.status === 403 || r.status === 401, `staff route refuses: ${m} ${p}`, String(r.status));
  }

  /* ------------------------------------------------------- writes ------ */
  console.log('\n=== every write path refuses ===');
  const anEntry = (log ?? [])[0];
  const anNote = (notes ?? [])[0];

  // The two routes a signed-in non-staff person writes through. The walker must be
  // refused by the route's own guard (its message), not only by the database.
  const c1 = await fetch(`${APP}/api/comments`, {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ entry_id: anEntry?.id ?? randomUUID(), project_id: fam.id, body: 'walker probe, must not land' }),
  });
  const c1b = await c1.json().catch(() => ({}));
  check(c1.status === 403 && c1b.error === WALKER_MSG, 'POST /api/comments refuses at the route', `${c1.status} ${c1b.error}`);

  const c2 = await fetch(`${APP}/api/console-note`, {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_id: fam.id, kind: 'request', body: 'walker probe, must not land' }),
  });
  const c2b = await c2.json().catch(() => ({}));
  check(c2.status === 403 && c2b.error === WALKER_MSG, 'POST /api/console-note refuses at the route', `${c2.status} ${c2b.error}`);

  for (const [m, p] of [['PATCH', '/api/console'], ['POST', '/api/console'], ['DELETE', '/api/console'],
                        ['POST', '/api/quarry'], ['PATCH', '/api/quarry'], ['PATCH', '/api/projects'],
                        ['PATCH', '/api/people'], ['POST', '/api/mail'], ['PATCH', '/api/mail'],
                        ['POST', '/api/brain'], ['POST', '/api/brain/press'], ['POST', '/api/brain/sync-hekate'],
                        ['POST', '/api/notion-sync'], ['PATCH', '/api/access-request']]) {
    const r = await fetch(`${APP}${p}`, { method: m, headers: { cookie, 'Content-Type': 'application/json' },
      ...(m === 'DELETE' ? {} : { body: '{}' }), cache: 'no-store' });
    check(r.status === 403 || r.status === 401, `staff write refuses: ${m} ${p}`, String(r.status));
  }

  // Straight at the database with the walker's own session, the way a browser could.
  const probeTag = 'walker-probe-' + randomUUID();
  const ins1 = await w.from('comments').insert({ project_id: fam.id, entry_id: anEntry?.id, author_id: walker.id, from_staff: false, body: probeTag });
  check(!!ins1.error, 'database: comments insert refused', ins1.error?.message);
  const ins2 = await w.from('project_notes').insert({ project_id: fam.id, kind: 'request', from_client: true, author_id: walker.id, body: probeTag, status: 'open' });
  check(!!ins2.error, 'database: project_notes insert refused', ins2.error?.message);
  if (anNote) {
    const { data: cur } = await svc.from('project_notes').select('title').eq('id', anNote.id).single();
    const up = await w.from('project_notes').update({ title: cur.title }).eq('id', anNote.id).select('id');
    check(!(up.data ?? []).length, 'database: project_notes update reaches no row', up.error?.message ?? '0 rows');
  }
  if (anEntry) {
    const { data: cur } = await svc.from('work_log_released').select('title').eq('id', anEntry.id).single();
    const up = await w.from('work_log_released').update({ title: cur.title }).eq('id', anEntry.id).select('id');
    check(!(up.data ?? []).length, 'database: work_log_released update reaches no row', up.error?.message ?? '0 rows');
  }
  const { data: q } = await svc.from('questions').select('id,status').eq('project_id', fam.id).limit(1);
  if (q?.[0]) {
    const up = await w.from('questions').update({ status: q[0].status }).eq('id', q[0].id).select('id');
    check(!(up.data ?? []).length, 'database: questions answer reaches no row', up.error?.message ?? '0 rows');
  }
  const pup = await w.from('projects').update({ name: fam.name }).eq('id', fam.id).select('id');
  check(!(pup.data ?? []).length, 'database: projects update reaches no row', pup.error?.message ?? '0 rows');

  const probePath = `${fam.id}/files/${probeTag}.txt`;
  const upl = await w.storage.from('shots').upload(probePath, new Blob(['walker probe']), { contentType: 'text/plain' });
  check(!!upl.error, 'storage: upload refused', upl.error?.message);
  if (!upl.error) await svc.storage.from('shots').remove([probePath]);

  // Whatever happened above, nothing tagged may exist.
  const { count: leftC } = await svc.from('comments').select('id', { count: 'exact', head: true }).eq('body', probeTag);
  const { count: leftN } = await svc.from('project_notes').select('id', { count: 'exact', head: true }).eq('body', probeTag);
  check(!leftC && !leftN, 'no probe row landed anywhere');
  if (leftC) await svc.from('comments').delete().eq('body', probeTag);
  if (leftN) await svc.from('project_notes').delete().eq('body', probeTag);

  /* ------------------------------------- David and Pen, unchanged ------ */
  console.log('\n=== David and Pen, unchanged ===');
  const david = users.find((u) => (u.email ?? '').toLowerCase() === DAVID);
  check(!!david, `David's account exists (${DAVID})`);
  if (david) {
    const { data: dRow } = await svc.from('clients').select('id,user_id,suspended').eq('user_id', david.id);
    check(dRow?.length === 1 && dRow[0].id === fam.client_id && !dRow[0].suspended,
      'David is still the family client row, not suspended');
    check(david.app_metadata?.walker !== true && david.app_metadata?.role !== 'admin', 'David carries no walker mark and no staff role');
    const { data: dw } = await svc.from('project_walkers').select('user_id').eq('user_id', david.id);
    check(!(dw ?? []).length, 'David has no project_walkers row');
  }
  const admins = users.filter((u) => u.app_metadata?.role === 'admin');
  check(admins.length >= 1 && admins.every((u) => u.app_metadata?.walker !== true), `staff unchanged: ${admins.length} admin(s), none marked walker`);
  console.log('  NOTE  policy and function definitions are proven unchanged by supabase/walker-catalog.sql, not here');
} finally {
  await w.auth.signOut().catch(() => {});
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
