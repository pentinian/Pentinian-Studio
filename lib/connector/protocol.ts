import { guarded } from './guard';
import { INSTRUCTIONS } from './instructions';
import { TOOLS, isTool, runTool, type FiledNote, type ToolResult } from './tools';
import type { AuthResult } from './auth';
import type { Caller, ProjectData } from './types';

// MCP over Streamable HTTP, in its smallest honest form, with no SDK.
//
// Stateless: every POST carries one JSON-RPC 2.0 message and gets one JSON answer
// (or 202 for a notification). No session id, no server-sent stream, nothing held
// between calls, so it runs as an ordinary serverless function and a cold start
// loses nothing. GET (the optional stream) and DELETE (ending a session there is
// none of) answer 405, which the protocol allows. OPTIONS answers 204.
//
// The key is checked BEFORE the message is acted on, for every method, including
// initialize: an address that tells a stranger which protocol versions it speaks
// has already told them something. 401 carries WWW-Authenticate: Bearer and a
// JSON-RPC error body, so a client reading either sees why.
//
// Everything that touches the world comes in through `deps`, so the tests
// (lib/connector/protocol.test.mjs) drive this with fakes and no database.

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
const MAX_BODY_BYTES = 64 * 1024;

export type Deps = {
  authenticate: (headers: Headers) => Promise<AuthResult>;
  dataFor: (caller: Caller) => ProjectData;
  /** Tell the studio a note arrived. Must not throw; route.ts swallows and records. */
  notify: (caller: Caller, note: FiledNote) => Promise<void>;
  /** lib/events.ts record(), under kind 'connector'. Must not throw. */
  record: (ok: boolean, tool: string, meta: { project: string; person: string }) => Promise<void>;
  now?: () => number;
  site: string;
};

type Id = string | number | null;

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });

const rpcError = (id: Id, code: number, message: string, status = 200, extra: Record<string, string> = {}) =>
  json({ jsonrpc: '2.0', id, error: { code, message } }, status, extra);

const rpcResult = (id: Id, result: unknown) => json({ jsonrpc: '2.0', id, result });

/** The id of a message, if one can be read, so even a refusal answers the right call. */
function idOf(msg: unknown): Id {
  if (msg && typeof msg === 'object' && !Array.isArray(msg)) {
    const id = (msg as any).id;
    if (typeof id === 'string' || typeof id === 'number') return id;
  }
  return null;
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  // OPTIONS says what the address takes and nothing more. No CORS headers: this
  // endpoint is called by servers (a client's Claude), never by a page in a browser.
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS', 'Cache-Control': 'no-store' } });
  }
  if (req.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
  }

  const raw = await req.text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    return rpcError(null, -32600, 'The message is too large.', 413);
  }
  let msg: unknown;
  let parsed = true;
  try {
    msg = JSON.parse(raw);
  } catch {
    parsed = false;
  }

  // The key, before anything else is done or said.
  let auth: AuthResult;
  try {
    auth = await deps.authenticate(req.headers);
  } catch {
    auth = { ok: false, reason: 'The key could not be checked just now. Try again in a minute.' };
  }
  if (!auth.ok) {
    return rpcError(idOf(msg), -32001, auth.reason, 401, { 'WWW-Authenticate': 'Bearer' });
  }
  const caller = auth.caller;

  if (!parsed) return rpcError(null, -32700, 'The body is not JSON.', 400);
  if (Array.isArray(msg)) return rpcError(null, -32600, 'Send one message per request. Batches are not accepted.', 400);
  if (!msg || typeof msg !== 'object') return rpcError(null, -32600, 'Not a JSON-RPC message.', 400);
  const m = msg as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: any };
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
    return rpcError(idOf(m), -32600, 'Not a JSON-RPC 2.0 request.', 400);
  }

  // A notification has no id and wants no answer.
  const isNotification = !('id' in m);
  if (isNotification) return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  const id = idOf(m);
  if (id === null) return rpcError(null, -32600, 'The id must be a string or a number.', 400);

  const params = m.params && typeof m.params === 'object' ? m.params : {};
  switch (m.method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      const version = (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      return rpcResult(id, {
        protocolVersion: version,
        capabilities: { tools: {} },
        serverInfo: { name: 'pentinian-window', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, { tools: TOOLS });
    case 'tools/call': {
      const name = params.name;
      const meta = { project: caller.project, person: caller.person };
      if (!isTool(name)) {
        await deps.record(false, typeof name === 'string' ? name.slice(0, 80) : 'unnamed', meta);
        return rpcError(id, -32602, `There is no tool called ${typeof name === 'string' ? `"${name.slice(0, 80)}"` : 'that'}.`);
      }
      let result: ToolResult;
      const now = (deps.now ?? Date.now)();
      // lib/connector/guard.ts: every row is checked again against the key's
      // project before a tool reads it. A refusal is recorded without the row.
      let refused = false;
      try {
        result = await runTool(name, params.arguments, {
          caller,
          data: guarded(deps.dataFor(caller), caller.project, now, () => { refused = true; }),
          notify: (note) => deps.notify(caller, note),
          now,
          site: deps.site,
        });
      } catch {
        result = {
          content: [{ type: 'text', text: 'The Window could not be reached just now, and nothing was changed. Try again in a minute.' }],
          isError: true,
        };
      }
      if (refused) await deps.record(false, 'row refused by the second check', meta);
      else await deps.record(!result.isError, name, meta);
      return rpcResult(id, result);
    }
    default:
      return rpcError(id, -32601, `Method not found: ${m.method.slice(0, 80)}`);
  }
}
