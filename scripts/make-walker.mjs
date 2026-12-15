#!/usr/bin/env node
/**
 * Make the walker: one read only account that walks the family Window for checks.
 *
 *   set -a; source .env.local; set +a
 *   node scripts/make-walker.mjs                 # dry run: reads, prints the plan, changes nothing
 *   node scripts/make-walker.mjs --apply         # makes it
 *   node scripts/make-walker.mjs --email x@y.z   # only if walker@pentinian.com is taken
 *
 * Needs supabase/walker.sql applied first (the project_walkers table).
 *
 * What --apply does, and nothing else:
 *   1. creates ONE auth user, email confirmed so no mail of any kind is sent
 *      (createUser never mails; inviteUserByEmail would, and is not used)
 *   2. marks it app_metadata.walker = true, which the routes read to refuse it
 *      before any write. No role, so never admin.
 *   3. writes ONE project_walkers row for the project named exactly
 *      'Artinian Gems and Caveman Gems' (lib/brain/lanes.ts)
 *
 * It is never a clients row. That is the point: David's row stays David's.
 *
 * THE PASSWORD. Supabase wants one, so a random one is made in memory, handed to
 * createUser, and dropped. It is never printed, logged or written anywhere, and
 * nobody knows it. Sign in with scripts/sign-in-link.mjs, or set a password by
 * hand into the vault later.
 *
 * Refuses if a walker already exists (a user marked walker, or any project_walkers
 * row), if the email is taken, or if the family project is not exactly one row.
 */
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';

const FAMILY = 'Artinian Gems and Caveman Gems';
const APPLY = process.argv.includes('--apply');
const ei = process.argv.indexOf('--email');
const EMAIL = (ei > -1 ? process.argv[ei + 1] : 'walker@pentinian.com')?.trim().toLowerCase();

const U = process.env.NEXT_PUBLIC_SUPABASE_URL;
const S = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!U || !S) {
  console.error('Missing env. Run: set -a; source .env.local; set +a');
  process.exit(1);
}
if (!EMAIL || !EMAIL.includes('@')) {
  console.error('Usage: node scripts/make-walker.mjs [--email address] [--apply]');
  process.exit(1);
}

const db = createClient(U, S, { auth: { persistSession: false } });
const stop = (m) => { console.error('REFUSED: ' + m); process.exit(1); };

async function allUsers() {
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    out.push(...data.users);
    if (data.users.length < 200) break;
  }
  return out;
}

console.log(APPLY ? 'APPLY: this run makes the walker.' : 'DRY RUN: nothing will change. Add --apply to act.');

// The table must exist, and must be empty.
const { data: rows, error: tErr } = await db.from('project_walkers').select('user_id,project_id');
if (tErr) stop('project_walkers is not readable (' + tErr.message + '). Apply supabase/walker.sql first.');
if (rows.length) stop(`a walker already exists: ${rows.length} project_walkers row(s). Run remove-walker.mjs first.`);

const users = await allUsers();
const marked = users.filter((u) => u.app_metadata?.walker === true);
if (marked.length) stop(`a user is already marked walker: ${marked.map((u) => u.id).join(', ')}`);
if (users.some((u) => (u.email ?? '').toLowerCase() === EMAIL)) {
  stop(`${EMAIL} is already an account. Pick another with --email; this script never takes over an account.`);
}

const { data: projects, error: pErr } = await db.from('projects').select('id,name,client_id').eq('name', FAMILY);
if (pErr) stop('could not read projects: ' + pErr.message);
if (projects.length !== 1) stop(`expected exactly one project named "${FAMILY}", found ${projects.length}.`);
const project = projects[0];

console.log(`  account   ${EMAIL} (new, email confirmed, no mail, app_metadata.walker = true, no role)`);
console.log(`  project   ${project.name} ${project.id}`);
console.log(`  users now ${users.length}; after: ${users.length + 1}`);

if (!APPLY) {
  console.log('DRY RUN OK. Nothing was changed.');
  process.exit(0);
}

const { data: made, error: cErr } = await db.auth.admin.createUser({
  email: EMAIL,
  email_confirm: true,
  // Made here, used once, never kept. See the header.
  password: randomBytes(32).toString('base64url'),
  app_metadata: { walker: true },
  user_metadata: { name: 'Walker' },
});
if (cErr || !made?.user) stop('createUser failed: ' + (cErr?.message ?? 'no user returned'));
const id = made.user.id;

const { error: wErr } = await db.from('project_walkers').insert({ user_id: id, project_id: project.id });
if (wErr) {
  // Leave nothing half made: an account with no door is still an account.
  await db.auth.admin.deleteUser(id);
  stop('project_walkers insert failed, the new account was deleted again: ' + wErr.message);
}

// Read it back rather than trusting the writes.
const { data: back } = await db.from('project_walkers').select('user_id,project_id');
const { data: asClient } = await db.from('clients').select('id').eq('user_id', id);
console.log(`MADE  user id ${id}`);
console.log(`      project_walkers rows: ${back?.length ?? 0} (expected 1)`);
console.log(`      clients rows for it: ${asClient?.length ?? 0} (expected 0)`);
console.log('Sign in with: node scripts/sign-in-link.mjs ' + EMAIL);
