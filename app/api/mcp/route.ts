import { authenticate } from '@/lib/connector/auth';
import { authStore, dataFor } from '@/lib/connector/data';
import { handle } from '@/lib/connector/protocol';
import { notifyOfNote } from '@/lib/notify';
import { record } from '@/lib/events';

// The Window connector: an MCP endpoint a client's Claude adds once (Connectors,
// Add custom connector, this address, the key as Authorization: Bearer) so it can
// read that client's Window and file requests for them. See docs/connector.md.
//
// This file only wires the parts together; each part says why it is the way it is:
//   lib/connector/key.ts       the key: signed, stored nowhere, its own context
//   lib/connector/auth.ts      who is calling, checked in full on every call
//   lib/connector/data.ts      the one door to the database, every policy said again
//   lib/connector/rules.ts     those policies as pure functions, tested without a database
//   lib/connector/tools.ts     the seven tools and how their answers read
//   lib/connector/protocol.ts  JSON-RPC over plain POST, stateless
//
// No session cookie is read or written here; middleware.ts leaves this path out.

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const site = () => (process.env.NEXT_PUBLIC_SITE_URL || 'https://studio.pentinian.com').replace(/\/+$/, '');

const deps = {
  authenticate: (headers: Headers) => authenticate(headers, authStore),
  dataFor,
  // Exactly as app/api/console-note does it: awaited, because a serverless function
  // can be frozen the moment it answers, and a failure swallowed and recorded,
  // because the note is saved either way and a missing email must never read as a
  // filing that failed.
  async notify(caller: { project: string; email: string | null }, note: { title: string; body: string }) {
    try {
      await notifyOfNote({
        projectId: caller.project,
        kind: 'request',
        from: caller.email ?? 'a client',
        title: note.title,
        body: note.body,
        about: null,
      });
      await record('notify', true, 'console note', { kind: 'request' });
    } catch (e: any) {
      console.error('notifyOfNote failed', e);
      await record('notify', false, e?.message ?? 'send failed', { kind: 'request' });
    }
  },
  // The tool name and who called it, never the arguments and never the words.
  record: (ok: boolean, tool: string, meta: { project: string; person: string }) =>
    record('connector', ok, tool, meta),
};

export async function POST(request: Request) {
  return handle(request, { ...deps, site: site() });
}

export async function GET(request: Request) {
  return handle(request, { ...deps, site: site() });
}

export async function DELETE(request: Request) {
  return handle(request, { ...deps, site: site() });
}

export async function OPTIONS(request: Request) {
  return handle(request, { ...deps, site: site() });
}
