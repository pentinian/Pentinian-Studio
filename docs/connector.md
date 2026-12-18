# The Window connector

One address on the Studio, `https://studio.pentinian.com/api/mcp`, that a client's Claude adds once so it can read that client's Window and file requests for them. It speaks MCP (the protocol Claude connectors use) over plain HTTPS POST: one JSON-RPC message in, one JSON answer out, nothing held between calls.

It shows a client's Claude only what the client's own Window shows them: their one project, the days released to them, the requests on their Requests face. Held days, another project, staff views, raw logs and mail are never read.

Nothing about it is live for a person until a key is minted for them, and minting is the studio's call.

## The parts

| File | What it does |
|---|---|
| `app/api/mcp/route.ts` | Wires the parts together. No cookie is read or written; `middleware.ts` leaves this path out. |
| `lib/connector/key.ts` | The key: signed, stored nowhere, its own context string, `pwk_` prefix, 1 to 366 days. |
| `lib/connector/auth.ts` | Reads the key from `Authorization: Bearer` (or `x-api-key`), never the URL, and checks the person on every call. |
| `lib/connector/data.ts` | The only module that touches the database for the connector. Service key, so every client policy is applied again in code. |
| `lib/connector/rules.ts` | Those policies as pure functions, each naming the SQL policy it mirrors. |
| `lib/connector/tools.ts` | The seven tools and how their answers read. |
| `lib/connector/protocol.ts` | JSON-RPC over POST, stateless. |
| `lib/connector/instructions.ts` | The standing note a client's Claude receives on connecting. |
| `lib/connector/guide.ts` | The studio's guide to each build, by project. Empty until written and approved. |

## The seven tools

| Tool | Reads or writes | Returns |
|---|---|---|
| `whats_new` (since, default 7 days, 92 at most) | reads | answered requests and any filed since the date, then each shown day, newest first |
| `work_log` (from, to; 92 days at most) | reads | each shown day: hours, by company and by reason, every piece with its reason and why it was needed, links, the Window address |
| `search` (words) | reads | matching pieces of shown work, requests and guide topics |
| `guide` (topic, optional) | reads | the list of topics, or one topic. Until the studio publishes one: "The studio has not published a guide for this project yet. Use search to answer from the work log." |
| `send_to_studio` (kind, title, words, note) | writes one row | one open `project_notes` request on the key's project, their words kept exactly. At most 8,000 characters and 20 filings a day per project. The studio is notified the way a request typed in the Window is. |
| `my_requests` (status, since) | reads | every request on their Requests face, in the Window's words (Open, In hand, Done, Not doing) |
| `request` (id) | reads | one request in full: text, state, link, and a screenshot link good for one hour when the client could read that object |

Every tool call is written to `system_events` under kind `connector`: the tool name, whether it worked, and `{ project, person }`. Never the arguments, never anyone's words.

## Who is let in

On every call, in this order, the first failure ends it with HTTP 401 and one plain reason:

1. the key is present, signed by the studio, whole, and not past its end;
2. the person it names exists;
3. the person is not staff (`app_metadata.role === 'admin'` is refused outright);
4. the key was issued after `app_metadata.connector_keys_after`, when that is set (a key issued in that same second is refused, since both are whole seconds);
5. the person's client row is not suspended;
6. the project in the key is that client's and is client facing.

## Minting and revoking a key

Both need the Studio's env (`set -a; source .env.local; set +a`) and reach the live database. Minting a key for a real person is Pen's call, and so is handing it over.

```
node scripts/connector-key.mjs someone@example.com                    their one client facing project, 90 days
node scripts/connector-key.mjs someone@example.com --project <uuid>   when they have more than one
node scripts/connector-key.mjs someone@example.com --days 30          1 to 366
node scripts/connector-key.mjs someone@example.com --revoke           ends every connector key they hold
```

The key prints once, to stdout, and nowhere else. The script creates no account and refuses staff, unknown addresses, suspended clients, and a person with more than one client facing project when `--project` is not given.

A revoke ends every key issued at or before the second it ran, including one minted in that same second; mint a new key at least one second later. It takes effect on the key's next call. It does not touch their mail keys or their Window sign-in.

## Adding it in Claude

The person does this once, in Claude on the web or the desktop app; it then works on the phone as well.

1. Open Settings, then Connectors.
2. Choose Add custom connector.
3. Name: Pentinian Window. Address: `https://studio.pentinian.com/api/mcp`.
4. For the sign-in method, choose API key (sent as `Authorization: Bearer`) and paste the key.
5. Save, then turn the connector on in a chat and ask "what is new on my project?"

The key goes in the key field, never in the address: a key in an address ends up in logs and history.

## Proving it

- Without a database: `node --no-warnings lib/connector/key.test.mjs`, `node --no-warnings lib/connector/rules.test.mjs`, `node --no-warnings lib/connector/protocol.test.mjs`.
- Against the live database and a running app: `APP=http://127.0.0.1:3001 node scripts/verify-connector.mjs`. It makes two throwaway readers and a throwaway staff account on `@pentinian.test`, proves the refusals, that held days and the other project never come back, that a filing lands on the right project and the cap holds, and that a screenshot link is given only for a readable object, then removes everything it made and proves nothing is left. `node scripts/leftovers.mjs` confirms.

## The way back

1. Revoke: `node scripts/connector-key.mjs <email> --revoke` for each person holding a key. Every key they hold is refused from its next call.
2. Remove the endpoint: `git revert` the commits of branch `window/connector`, then deploy. That removes `app/api/mcp`, `lib/connector`, the two scripts and this file, and puts back the middleware matcher and the `EventKind` line.
3. Nothing to undo in the database: the connector added no table, column or policy. Rows it filed are ordinary requests on the client's Requests face, each ending "Sent through the Claude connector.", and stay unless the studio removes them.
