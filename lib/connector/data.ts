import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { FILED_MARK, noteReadable, shotReadable, shownToClient } from './rules';
import type { AuthStore, Caller, ClientRow, Entry, Note, ProjectData, ProjectRow } from './types';

// The connector's one door to the database. Nothing else under lib/connector or
// app/api/mcp reads or writes a table.
//
// WHY THE SERVICE KEY, AND WHAT THAT COSTS. A Claude calling /api/mcp carries a
// connector key, not a Supabase session, so there is no auth.uid() for Row Level
// Security to work from. The Window's own routes run on the caller's session and
// let the database refuse (see app/api/window-log and app/api/console-note). Here
// the service key bypasses every policy, so every policy a client is held to is
// applied again in code:
//
//   - the project id is the verified key's, bound once in dataFor() and never taken
//     from a tool's arguments, so there is no id to change that reaches another
//     project;
//   - each read filters in the query AND passes every row through lib/connector/
//     rules.ts, which says the policy as a function. The same rule said twice, the
//     way app/api/window-log/route.ts says it, so one slip is not a held day in a
//     client's chat;
//   - the one write sets every field a client's insert is held to by
//     notes_client_write (console-pipeline.sql), from the key, never from input.
//
// Columns are asked for the way the Window asks (Log.tsx, Console.tsx), and again
// without the newer ones if the query is refused, so a pending migration costs one
// detail rather than the tool.

function db(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase is not configured');
  return createClient(url, key, { auth: { persistSession: false } });
}

const ENTRY_BASE = 'id,project_id,title,area,eli5,why,started_at,ended_at,minutes,shots,visible,release_at';
const NOTE_COLS = 'id,project_id,kind,title,body,url,shot,status,from_client,released_at,created_at';

// ------------------------------------------------------------------ auth reads

/** The reads lib/connector/auth.ts makes. Plain facts about a person, their client
 *  row and one project; no rule is applied here, authenticate() applies them. */
export const authStore: AuthStore = {
  async person(id) {
    const { data } = await db().auth.admin.getUserById(id);
    const u = data?.user;
    if (!u) return null;
    return { id: u.id, email: u.email ?? null, app_metadata: (u.app_metadata as Record<string, unknown>) ?? {} };
  },
  async clientsOf(userId) {
    const { data, error } = await db().from('clients').select('id,suspended').eq('user_id', userId);
    if (error) throw new Error('The client record could not be read.');
    return (data ?? []) as ClientRow[];
  },
  async project(id) {
    const { data, error } = await db()
      .from('projects')
      .select('id,name,client_id,client_facing')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error('The project could not be read.');
    return (data as ProjectRow | null) ?? null;
  },
};

// --------------------------------------------------------------- project reads

/** Everything the tools may touch, bound to the verified caller's one project. */
export function dataFor(caller: Caller): ProjectData {
  const P = caller.project;
  const client = db();

  /**
   * Mirrors supabase/rls.sql, policy released_read on work_log_released.
   * Filter: project_id = <key's project>, visible = true,
   *         release_at is null or release_at <= now(); then shownToClient() per row.
   */
  async function shown(build: (q: any) => any): Promise<Entry[]> {
    const nowIso = new Date().toISOString();
    const ask = (cols: string) =>
      build(
        client
          .from('work_log_released')
          .select(cols)
          .eq('project_id', P)
          .eq('visible', true)
          .or(`release_at.is.null,release_at.lte."${nowIso}"`)
      );
    let { data, error } = await ask(`${ENTRY_BASE},links`);
    if (error) ({ data, error } = await ask(ENTRY_BASE));
    if (error) throw new Error('The work log could not be read.');
    const now = Date.now();
    return ((data ?? []) as Entry[])
      .filter((r) => shownToClient(r, P, now))
      .map((r) => ({ ...r, links: Array.isArray(r.links) ? r.links : null }));
  }

  /**
   * Mirrors supabase/console-pipeline.sql, policy notes_read on project_notes.
   * Filter: project_id = <key's project>, kind = 'request',
   *         released_at is not null or from_client; then noteReadable() per row.
   */
  async function readableRequests(build: (q: any) => any): Promise<Note[]> {
    const { data, error } = await build(
      client
        .from('project_notes')
        .select(NOTE_COLS)
        .eq('project_id', P)
        .eq('kind', 'request')
        .or('released_at.not.is.null,from_client.is.true')
    );
    if (error) throw new Error('The requests could not be read.');
    return ((data ?? []) as Note[]).filter((n) => noteReadable(n, P));
  }

  return {
    // released_read (rls.sql): shown entries that started in [from, to).
    shownEntries(fromIso, toIso) {
      return shown((q) =>
        q.not('started_at', 'is', null).gte('started_at', fromIso).lt('started_at', toIso)
          .order('started_at', { ascending: true }).limit(2000)
      );
    },

    // released_read (rls.sql): the newest shown start, so an empty range can say
    // where the work on the Window actually ends.
    async newestShown() {
      const rows = await shown((q) =>
        q.not('started_at', 'is', null).order('started_at', { ascending: false }).limit(1)
      );
      return rows[0]?.started_at ?? null;
    },

    // released_read (rls.sql): every shown entry, for search.
    allShown() {
      return shown((q) =>
        q.not('started_at', 'is', null).order('started_at', { ascending: true }).limit(5000)
      );
    },

    // notes_read (console-pipeline.sql): every request on the Window's Requests face.
    requests() {
      return readableRequests((q) => q.order('created_at', { ascending: false }).limit(500));
    },

    // notes_read (console-pipeline.sql): one request, by id, inside the key's project.
    async request(id) {
      const rows = await readableRequests((q) => q.eq('id', id).limit(1));
      return rows[0] ?? null;
    },

    // notes_read is not the question here: this counts what the connector itself
    // filed on the key's project, for the cap. Filter: project_id = <key's project>,
    // kind = 'request', from_client, created_at >= since, body ends with FILED_MARK.
    async connectorFilingsSince(iso) {
      const { count, error } = await client
        .from('project_notes')
        .select('id', { count: 'exact', head: true })
        .eq('project_id', P)
        .eq('kind', 'request')
        .eq('from_client', true)
        .gte('created_at', iso)
        .like('body', `%${FILED_MARK}`);
      if (error) throw new Error('The request count could not be read.');
      return count ?? 0;
    },

    // Mirrors notes_client_write (console-pipeline.sql; brand-feedback-fix.sql keeps
    // the same fields): project_id = <key's project>, kind 'request', from_client,
    // author_id = <key's person>, status 'open', released_at null, notion_id null.
    // Every one of those is set here from the key; only title and body come in.
    async fileRequest({ title, body }) {
      const { data, error } = await client
        .from('project_notes')
        .insert({
          project_id: P,
          kind: 'request',
          title,
          body,
          url: null,
          shot: null,
          from_client: true,
          author_id: caller.person,
          status: 'open',
          released_at: null,
          notion_id: null,
        })
        .select('id,created_at')
        .single();
      if (error || !data) throw new Error('The request could not be saved.');
      return { id: (data as any).id as string, created_at: ((data as any).created_at as string) ?? null };
    },

    // Mirrors supabase/shots-gate.sql, policy shots_read on storage.objects. Reads
    // the rows that could vouch for this one path (a shown entry carrying it, a
    // readable note carrying it) and lets shotReadable() decide. Only then signs,
    // for one hour.
    async signShot(path) {
      if (typeof path !== 'string' || !path.startsWith(`${P}/`)) return null;
      const now = Date.now();
      let ok = shotReadable(path, P, [], [], now);
      if (!ok) {
        const released = await shown((q) => q.contains('shots', [path]).limit(5));
        const { data: notes } = await client
          .from('project_notes')
          .select('id,project_id,released_at,from_client,shot')
          .eq('project_id', P)
          .eq('shot', path)
          .limit(5);
        ok = shotReadable(path, P, released, (notes ?? []) as any[], now);
      }
      if (!ok) return null;
      const { data, error } = await client.storage.from('shots').createSignedUrl(path, 60 * 60);
      if (error || !data?.signedUrl) return null;
      return data.signedUrl;
    },
  };
}
