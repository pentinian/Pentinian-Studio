import { readConnectorKey } from './key';
import type { AuthStore, Caller } from './types';

// Who is calling /api/mcp, checked in full on every call.
//
// The key says who and which project, and its signature says the studio made it.
// That is not enough on its own, because a key outlives the facts it was made
// from: a person becomes staff, a client is suspended, a project is moved or made
// internal. So every call reads those facts again, in this order, and stops at the
// first that fails with one plain reason:
//
//   1. the key: present, signed by the studio, not cut, not past its end date;
//   2. the person it names exists;
//   3. the person is not staff (a connector never reads the Atelier's view);
//   4. the key was issued after the second the person's connector keys were last
//      revoked (a key from that same second is refused);
//   5. the person's client row is not suspended;
//   6. the project is that client's, and is client facing.
//
// The key is read from a header, never from the URL: a URL lands in logs, in
// history and in the Referer of whatever loads next. `Authorization: Bearer` is
// what Claude's custom connector sends; `x-api-key` is accepted for clients that
// send a key that way.

export type AuthResult = { ok: true; caller: Caller } | { ok: false; reason: string };

/** The key from the headers, or null. The URL is never consulted. */
export function keyFrom(headers: Headers): string | null {
  const auth = headers.get('authorization');
  if (auth) {
    const m = /^Bearer\s+(\S+)\s*$/i.exec(auth);
    return m ? m[1] : null;
  }
  const alt = headers.get('x-api-key');
  return alt ? alt.trim() || null : null;
}

export async function authenticate(headers: Headers, store: AuthStore, now = Date.now()): Promise<AuthResult> {
  const raw = keyFrom(headers);
  if (!raw) return { ok: false, reason: 'No key. Send the connector key as Authorization: Bearer <key>.' };

  let key = null;
  try {
    key = readConnectorKey(raw, now);
  } catch {
    key = null;
  }
  if (!key) return { ok: false, reason: 'The key is not valid or has ended. Ask the studio for a new one.' };

  const person = await store.person(key.userId);
  if (!person) return { ok: false, reason: 'The key names nobody.' };

  const meta = person.app_metadata ?? {};
  if (meta.role === 'admin') return { ok: false, reason: 'The key names a staff account. The connector is for clients only.' };

  const revokedBefore = Number(meta.connector_keys_after ?? 0);
  // `<=`: a key minted in the same second as a revoke is refused too. Both are
  // whole seconds, so `<` let that one second through; a revoke errs toward refusing.
  if (revokedBefore && key.issued <= revokedBefore) return { ok: false, reason: 'The key was revoked. Ask the studio for a new one.' };

  const clients = await store.clientsOf(person.id);
  if (!clients.length) return { ok: false, reason: 'The key names someone who is not a client.' };
  if (clients.some((c) => c.suspended === true)) return { ok: false, reason: 'This client is suspended.' };

  const project = await store.project(key.projectId);
  if (!project || !clients.some((c) => c.id === project.client_id)) {
    return { ok: false, reason: 'The project in the key is not this client\'s.' };
  }
  if (project.client_facing !== true) return { ok: false, reason: 'The project in the key is not open to its client.' };

  return {
    ok: true,
    caller: {
      person: person.id,
      email: person.email,
      project: project.id,
      projectName: project.name ?? 'Your project',
      issued: key.issued,
      expires: key.expires,
    },
  };
}
