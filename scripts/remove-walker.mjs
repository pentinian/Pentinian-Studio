#!/usr/bin/env node
/**
 * Remove the walker. The way back from make-walker.mjs.
 *
 *   set -a; source .env.local; set +a
 *   node scripts/remove-walker.mjs           # dry run: lists what would go
 *   node scripts/remove-walker.mjs --apply   # removes it
 *
 * Removes every project_walkers row and every auth user marked
 * app_metadata.walker = true, then prints what is left, which must be none.
 * Touches no other account: a user is only ever deleted here if it carries the
 * walker mark AND is not a clients row AND is not admin.
 *
 * Works whether or not supabase/walker.sql is still applied, so it can run
 * before or after walker-rollback.sql. The intended order is this first.
 */
import { createClient } from '@supabase/supabase-js';

const APPLY = process.argv.includes('--apply');
const U = process.env.NEXT_PUBLIC_SUPABASE_URL;
const S = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!U || !S) {
  console.error('Missing env. Run: set -a; source .env.local; set +a');
  process.exit(1);
}
const db = createClient(U, S, { auth: { persistSession: false } });

async function walkers() {
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    out.push(...data.users.filter((u) => u.app_metadata?.walker === true));
    if (data.users.length < 200) break;
  }
  return out;
}

async function rows() {
  const { data, error } = await db.from('project_walkers').select('user_id,project_id');
  if (error) return { table: false, rows: [] };
  return { table: true, rows: data };
}

console.log(APPLY ? 'APPLY: this run removes the walker.' : 'DRY RUN: nothing will change. Add --apply to act.');

const users = await walkers();
const before = await rows();
console.log(`  project_walkers: ${before.table ? before.rows.length + ' row(s)' : 'table not present'}`);
for (const r of before.rows) console.log(`    ${r.user_id} -> ${r.project_id}`);
console.log(`  walker users: ${users.length}`);
for (const u of users) console.log(`    ${u.id} ${u.email}`);

// Never delete a person. A walker is never a client and never staff; if one is,
// something other than make-walker made it, and a human should look.
for (const u of users) {
  const { data: asClient } = await db.from('clients').select('id').eq('user_id', u.id);
  if ((asClient ?? []).length || u.app_metadata?.role === 'admin') {
    console.error(`REFUSED: ${u.id} is marked walker but is also a client or admin. Nothing removed.`);
    process.exit(1);
  }
}

if (!APPLY) {
  console.log('DRY RUN OK. Nothing was changed.');
  process.exit(0);
}

if (before.table) {
  const { error } = await db.from('project_walkers').delete().not('user_id', 'is', null);
  if (error) console.error('  project_walkers delete failed: ' + error.message);
}
for (const u of users) {
  const { error } = await db.auth.admin.deleteUser(u.id);
  console.log(error ? `  FAILED to delete ${u.id}: ${error.message}` : `  deleted ${u.id}`);
}

const after = await rows();
const left = await walkers();
console.log(`LEFT  project_walkers: ${after.table ? after.rows.length + ' row(s)' : 'table not present'}`);
console.log(`      walker users: ${left.length}`);
if (after.rows.length || left.length) {
  console.error('NOT CLEAN. Something is left; see above.');
  process.exit(1);
}
console.log('CLEAN. None left.');
