// The shapes the connector passes between its parts.
//
// Kept apart from the modules that do the work so that the protocol and the tools
// can be tested with a fake data layer (lib/connector/protocol.test.mjs) without
// loading the database client at all. Nothing in this file runs.

/** A person and a project that a connector key has been checked against, on this
 *  call, in full (lib/connector/auth.ts). Only authenticate() makes one. */
export type Caller = {
  readonly person: string;
  readonly email: string | null;
  readonly project: string;
  readonly projectName: string;
  readonly issued: number;
  readonly expires: number;
};

/** A work_log_released row, as much of it as the Window reads (Log.tsx). */
export type Entry = {
  id: string;
  project_id: string;
  title: string | null;
  area: string | null;
  eli5: string | null;
  why: string | null;
  started_at: string | null;
  ended_at: string | null;
  minutes: number | null;
  shots: string[] | null;
  links: string[] | null;
  visible: boolean | null;
  release_at: string | null;
};

/** A project_notes row, as much of it as the Window's Requests face reads (Console.tsx). */
export type Note = {
  id: string;
  project_id: string;
  kind: string;
  title: string | null;
  body: string | null;
  url: string | null;
  shot: string | null;
  status: string;
  from_client: boolean | null;
  released_at: string | null;
  created_at: string | null;
};

/** Everything the tools may read or write. Bound to one Caller when it is made, so
 *  no method takes a project id. */
export interface ProjectData {
  /** Shown entries that started in [fromIso, toIso), oldest first. */
  shownEntries(fromIso: string, toIso: string): Promise<Entry[]>;
  /** When the newest shown entry started, or null if nothing is shown. */
  newestShown(): Promise<string | null>;
  /** Every shown entry, oldest first, for search. */
  allShown(): Promise<Entry[]>;
  /** Every request row the client can read on their Window, newest first. */
  requests(): Promise<Note[]>;
  /** One request row the client can read, or null. */
  request(id: string): Promise<Note | null>;
  /** How many rows the connector filed on this project since `iso`. */
  connectorFilingsSince(iso: string): Promise<number>;
  /** File one open request as the caller. */
  fileRequest(row: { title: string; body: string }): Promise<{ id: string; created_at: string | null }>;
  /** A link good for one hour, or null when the client could not read the object. */
  signShot(path: string): Promise<string | null>;
}

export type Person = { id: string; email: string | null; app_metadata: Record<string, unknown> | null };
export type ClientRow = { id: string; suspended: boolean | null };
export type ProjectRow = { id: string; name: string | null; client_id: string | null; client_facing: boolean | null };

/** The reads authenticate() needs, so its order of refusals can be tested with fakes. */
export interface AuthStore {
  person(id: string): Promise<Person | null>;
  clientsOf(userId: string): Promise<ClientRow[]>;
  project(id: string): Promise<ProjectRow | null>;
}
