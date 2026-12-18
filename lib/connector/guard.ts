import { noteReadable, shownToClient } from './rules';
import type { Entry, Note, ProjectData } from './types';

// The second check: every row the data layer hands back is put through the pure
// rules again, with the key's project, before a tool can format a word of it.
//
// lib/connector/data.ts already filters with the same rules, so on a healthy day
// this drops nothing. It is here because without it every guarantee rests on one
// file: a later edit to data.ts that widens a query, or a fake handed in by a
// test, would flow straight into a client's chat. With it, a row from another
// project, a held day or a note the client could not read is dropped here too,
// and the call is recorded as not ok so the slip is seen rather than shown.
//
// Only the fact of a refusal is reported (`onRefuse`), never the refused row's
// words or ids: the record must not become the leak it caught.

export function guarded(
  data: ProjectData,
  projectId: string,
  now: number,
  onRefuse: () => void
): ProjectData {
  const entries = (rows: Entry[]): Entry[] => {
    const list = Array.isArray(rows) ? rows : [];
    const kept = list.filter((r) => shownToClient(r, projectId, now));
    if (kept.length !== list.length) onRefuse();
    return kept;
  };
  const notes = (rows: Note[]): Note[] => {
    const list = Array.isArray(rows) ? rows : [];
    const kept = list.filter((n) => noteReadable(n, projectId));
    if (kept.length !== list.length) onRefuse();
    return kept;
  };

  return {
    async shownEntries(fromIso, toIso) {
      return entries(await data.shownEntries(fromIso, toIso));
    },
    // A bare date carries no row to check, so it is only believed when a shown
    // entry that passes the rules starts at exactly that moment. Otherwise the
    // date of a held day could be named in a sentence.
    async newestShown() {
      const iso = await data.newestShown();
      if (iso == null) return null;
      const at = Date.parse(iso);
      if (!Number.isFinite(at)) {
        onRefuse();
        return null;
      }
      const rows = entries(await data.shownEntries(new Date(at).toISOString(), new Date(at + 1).toISOString()));
      if (rows.some((r) => r.started_at != null && Date.parse(r.started_at) === at)) return iso;
      onRefuse();
      return null;
    },
    async allShown() {
      return entries(await data.allShown());
    },
    async requests() {
      return notes(await data.requests());
    },
    async request(id) {
      const n = await data.request(id);
      if (n == null) return null;
      if (n.id === id && noteReadable(n, projectId)) return n;
      onRefuse();
      return null;
    },
    connectorFilingsSince: (iso) => data.connectorFilingsSince(iso),
    fileRequest: (row) => data.fileRequest(row),
    // data.ts signs only what shots-gate.sql would let the client read; this belt
    // only checks the folder, which is the part a foreign row would get wrong.
    async signShot(path) {
      if (typeof path !== 'string' || !path.startsWith(`${projectId}/`)) {
        onRefuse();
        return null;
      }
      return data.signShot(path);
    },
  };
}
