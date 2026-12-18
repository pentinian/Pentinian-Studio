// What a client may see, said as plain functions over rows.
//
// The connector reads with the service key, because a Claude calling /api/mcp has
// no cookie session for Row Level Security to work from. The service key bypasses
// every policy, so the policies are said again here, in code, and lib/connector/
// data.ts applies them to every row it hands back. These are pure on purpose: the
// tests (lib/connector/rules.test.mjs) run them over rows with no database, so a
// slip here shows up as a red line rather than as a held day in a client's chat.
//
// Each function names the policy it mirrors. If a policy changes, the function
// beside it changes in the same commit, or the connector shows something the
// Window does not.

/** The last line of every body the connector files. The 24 hour cap counts rows
 *  that end with it, so a request typed in the Window never uses up the cap. */
export const FILED_MARK = 'Sent through the Claude connector.';

export type ReleasedRow = {
  id: string;
  project_id: string | null;
  visible: boolean | null;
  release_at: string | null;
  shots?: string[] | null;
};

export type NoteRow = {
  id: string;
  project_id: string | null;
  released_at: string | null;
  from_client: boolean | null;
  shot?: string | null;
};

/**
 * Mirrors supabase/rls.sql, policy released_read on work_log_released, for a client:
 *   project_id in (select public.my_project_ids())
 *   and visible
 *   and (release_at is null or release_at <= now())
 * `projectId` is the one project the verified key names. `visible` must be exactly
 * true: in SQL a null `visible` makes the AND null, and a null policy denies.
 */
export function shownToClient(row: ReleasedRow, projectId: string, now: number): boolean {
  if (!row || row.project_id !== projectId) return false;
  if (row.visible !== true) return false;
  if (row.release_at == null) return true;
  const at = Date.parse(row.release_at);
  return Number.isFinite(at) && at <= now;
}

/**
 * Mirrors supabase/console-pipeline.sql, policy notes_read on project_notes (the
 * newest definition; brand-feedback.sql and brand-feedback-fix.sql replace only the
 * write policies), for a client:
 *   project_id in (select public.my_project_ids())
 *   and (released_at is not null or from_client)
 */
export function noteReadable(row: NoteRow, projectId: string): boolean {
  if (!row || row.project_id !== projectId) return false;
  return row.released_at != null || row.from_client === true;
}

/**
 * Mirrors supabase/shots-gate.sql, policy shots_read on storage.objects, for a
 * client, narrowed to the key's one project:
 *   bucket_id = 'shots'
 *   and (storage.foldername(name))[1] in my projects (compared as text)
 *   and ( (storage.foldername(name))[2] = 'files'
 *         or the path is in `shots` of a work_log_released row the client can read
 *         or the path is the `shot` of a project_notes row the client can read )
 *
 * storage.foldername() is the folders only, without the file name, so
 * "<project>/files/a.png" has "files" as its second folder and "<project>/files"
 * (a file named files) does not. The rows passed in are re-checked with the two
 * functions above, so a caller that hands in an unfiltered list still cannot widen
 * this.
 */
export function shotReadable(
  path: string,
  projectId: string,
  released: ReleasedRow[],
  notes: NoteRow[],
  now: number
): boolean {
  if (typeof path !== 'string' || !path) return false;
  const parts = path.split('/');
  const folders = parts.slice(0, -1);
  if (folders[0] !== projectId) return false;
  if (folders[1] === 'files') return true;
  if (released.some((r) => shownToClient(r, projectId, now) && Array.isArray(r.shots) && r.shots.includes(path))) {
    return true;
  }
  return notes.some((n) => noteReadable(n, projectId) && n.shot === path);
}
