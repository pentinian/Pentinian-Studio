#!/usr/bin/env node
/**
 * Mint a connector key: what a client's Claude sends to /api/mcp so it can read
 * that client's Window and file requests for them.
 *
 *   set -a; source .env.local; set +a
 *   node scripts/connector-key.mjs someone@example.com                       their one project, 90 days
 *   node scripts/connector-key.mjs someone@example.com --project <uuid>      a named project
 *   node scripts/connector-key.mjs someone@example.com --days 30
 *   node scripts/connector-key.mjs someone@example.com --revoke              end every connector key they hold
 *
 * The address is the one their ACCOUNT carries. Nothing is created: an unknown
 * address is refused, and so is staff (the route refuses an admin outright too).
 *
 * The key is a live credential until its end date or a revoke. It prints to stdout
 * once and nowhere else: not to a log, not to a file, not into a chat or a ticket.
 * Everything a person should read prints to stderr. Minting one for a real person
 * is Pen's call, and so is handing it over.
 *
 * The signing lines below are a copy of lib/connector/key.ts on purpose (a script
 * cannot import the app's TypeScript). scripts/verify-connector.mjs mints with this
 * copy and reads through the route, so if the two ever drift apart it fails.
 */
import { createClient } from '@supabase/supabase-js';
import { createHmac } from 'node:crypto';

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---- copy of lib/connector/key.ts: keep in step ----
const CONTEXT = 'pentinian connector key v1';
export function connectorKeySecret() {
  if (process.env.CONNECTOR_KEY_SECRET) return process.env.CONNECTOR_KEY_SECRET;
  return createHmac('sha256', SVC).update(CONTEXT).digest('hex');
}

/** `issued` is in seconds; passing it is how the verifier makes an old key. */
export function mintConnectorKey(userId, projectId, days, issued = Math.floor(Date.now() / 1000)) {
  const body = Buffer.from(
    JSON.stringify({ u: userId, p: projectId, i: issued, e: issued + Math.round(days * 86400) })
  ).toString('base64url');
  const sig = createHmac('sha256', connectorKeySecret()).update(`${CONTEXT}\n${body}`).digest('base64url');
  return `pwk_${body}.${sig}`;
}
// ---- end of copy ----

const direct = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (direct) {
  if (!URL_ || !SVC) {
    console.error('Missing env. Run: set -a; source .env.local; set +a');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const email = args.find((a) => a.includes('@'));
  const flag = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (!email) {
    console.error('Usage: node scripts/connector-key.mjs someone@example.com [--project <uuid>] [--days 90] [--revoke]');
    process.exit(1);
  }

  const admin = createClient(URL_, SVC, { auth: { persistSession: false } });
  const { data: list, error } = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (error) {
    console.error('Could not read the user list:', error.message);
    process.exit(1);
  }
  const user = (list?.users ?? []).find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) {
    console.error(`No account for ${email}. This script never creates one.`);
    process.exit(1);
  }
  if (user.app_metadata?.role === 'admin') {
    console.error('That account is staff. A connector key is for a client only.');
    process.exit(1);
  }

  if (args.includes('--revoke')) {
    const now = Math.floor(Date.now() / 1000);
    const { error: upErr } = await admin.auth.admin.updateUserById(user.id, {
      app_metadata: { ...user.app_metadata, connector_keys_after: now },
    });
    if (upErr) {
      console.error('Could not revoke:', upErr.message);
      process.exit(1);
    }
    console.error(`Every connector key issued to ${email} up to and including this second is dead, from their next call on. A new key minted from the next second on works.`);
    process.exit(0);
  }

  const days = Number(flag('--days') ?? 90);
  if (!(Number.isFinite(days) && days >= 1 && days <= 366)) {
    console.error('--days must be between 1 and 366.');
    process.exit(1);
  }

  const { data: clients, error: cErr } = await admin.from('clients').select('id,suspended').eq('user_id', user.id);
  if (cErr || !clients?.length) {
    console.error(`${email} is not a client. A connector key needs a client row.`);
    process.exit(1);
  }
  if (clients.some((c) => c.suspended)) {
    console.error(`${email} is suspended. The route would refuse the key.`);
    process.exit(1);
  }
  const { data: projects, error: pErr } = await admin
    .from('projects')
    .select('id,name,client_facing')
    .in('client_id', clients.map((c) => c.id));
  if (pErr) {
    console.error('Could not read their projects:', pErr.message);
    process.exit(1);
  }
  const open = (projects ?? []).filter((p) => p.client_facing === true);

  let project;
  const wanted = flag('--project');
  if (wanted) {
    if (!UUID.test(wanted)) {
      console.error('--project must be a project id.');
      process.exit(1);
    }
    project = open.find((p) => p.id === wanted);
    if (!project) {
      console.error('That project is not one of theirs, or is not client facing.');
      process.exit(1);
    }
  } else if (open.length === 1) {
    project = open[0];
  } else {
    console.error(
      open.length
        ? `${email} has ${open.length} client facing projects. Name one with --project:\n${open.map((p) => `  ${p.id}  ${p.name}`).join('\n')}`
        : `${email} has no client facing project.`
    );
    process.exit(1);
  }

  const key = mintConnectorKey(user.id, project.id, days);
  const ends = new Date((Math.floor(Date.now() / 1000) + Math.round(days * 86400)) * 1000);
  console.error(
    `Connector key for ${email} on ${project.name}, good until ${ends.toISOString().slice(0, 16).replace('T', ' ')} UTC. Revoke: --revoke.`
  );
  process.stdout.write(key + '\n');
}
