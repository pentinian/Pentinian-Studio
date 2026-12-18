import { createHmac, timingSafeEqual } from 'node:crypto';

// A connector key: what a client's Claude sends to /api/mcp so it can read that
// client's Window and file requests for them.
//
// Shaped like the mail key (lib/auth/mail-key.ts) on purpose: signed, stored
// nowhere, checked by signature, capped in length, compared in constant time. It
// differs in three ways, each for a reason:
//
//   1. It names a PROJECT as well as a person. The connector never takes a project
//      id from the caller; the one in the key is the only one it will read, so a
//      key for one project cannot be pointed at another.
//   2. It is signed under its OWN context string, so a mail key never reads as a
//      connector key and a connector key never opens /auth/mail. Two doors, two
//      keys, and neither cuts the other's lock. The `pwk_` prefix makes a pasted
//      key recognizable at a glance; the context string is what makes it safe.
//   3. It lives longer (up to 366 days), because a connector is set up once and
//      left in place. What pays for that is the revoke: every key issued at or before
//      `app_metadata.connector_keys_after` is dead (scripts/connector-key.mjs
//      --revoke), and the route checks staff, suspension and the project on every
//      single call, not only when the key was made.
//
// The signing secret is CONNECTOR_KEY_SECRET when set. Otherwise it is derived
// from the service role key under this file's context string, so no new setting
// is needed, and rotating the service key ends every outstanding connector key,
// which is the right side to fail on. scripts/connector-key.mjs carries the same
// few lines (a script cannot import the app's TypeScript); verify-connector.mjs
// mints with the script's copy and reads through the route, so if the two ever
// drift apart it fails.

export type ConnectorKey = { userId: string; projectId: string; issued: number; expires: number };

const CONTEXT = 'pentinian connector key v1';
const PREFIX = 'pwk_';
const MAX_LENGTH = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function secret(): string {
  const own = process.env.CONNECTOR_KEY_SECRET;
  if (own) return own;
  const svc = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!svc) throw new Error('No signing secret: SUPABASE_SERVICE_ROLE_KEY is missing');
  return createHmac('sha256', svc).update(CONTEXT).digest('hex');
}

// The context is signed in as well as used to derive the secret. If someone ever
// sets CONNECTOR_KEY_SECRET equal to MAIL_KEY_SECRET, the two kinds still cannot
// stand in for each other, because the signed bytes differ.
const sign = (body: string) =>
  createHmac('sha256', secret()).update(`${CONTEXT}\n${body}`).digest('base64url');

/** Mint a key for one person on one project, good for `days` (1 to 366). */
export function signConnectorKey(userId: string, projectId: string, days: number, now = Date.now()): string {
  if (!UUID.test(userId) || !UUID.test(projectId)) throw new Error('A connector key names a person and a project by id.');
  if (!(Number.isFinite(days) && days >= 1 && days <= 366)) throw new Error('A connector key lasts 1 to 366 days.');
  const issued = Math.floor(now / 1000);
  const body = Buffer.from(
    JSON.stringify({ u: userId, p: projectId, i: issued, e: issued + Math.round(days * 86400) })
  ).toString('base64url');
  return `${PREFIX}${body}.${sign(body)}`;
}

/** Read a key. Null for anything malformed, forged, cut short or past its end date. */
export function readConnectorKey(key: string | null | undefined, now = Date.now()): ConnectorKey | null {
  if (!key || key.length > MAX_LENGTH || !key.startsWith(PREFIX)) return null;
  const [body, sig, extra] = key.slice(PREFIX.length).split('.');
  if (!body || !sig || extra !== undefined) return null;
  let good: Buffer, given: Buffer;
  try {
    good = Buffer.from(sign(body));
    given = Buffer.from(sig);
  } catch {
    return null;
  }
  if (good.length !== given.length || !timingSafeEqual(good, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof p.u !== 'string' || typeof p.p !== 'string') return null;
    if (typeof p.i !== 'number' || typeof p.e !== 'number') return null;
    if (!UUID.test(p.u) || !UUID.test(p.p)) return null;
    if (p.e * 1000 <= now) return null;
    return { userId: p.u, projectId: p.p, issued: p.i, expires: p.e };
  } catch {
    return null;
  }
}
