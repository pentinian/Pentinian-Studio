// Tests for the connector's protocol, its order of refusals, and its seven tools.
// Run: node --no-warnings lib/connector/protocol.test.mjs
//
// No database and no network. The real authenticate() runs over a fake store, and
// the tools run over a fake data layer that records what it was asked to do.
import './test-hooks.mjs';
import assert from 'node:assert/strict';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-service-key';
delete process.env.CONNECTOR_KEY_SECRET;

const { handle, PROTOCOL_VERSIONS } = await import('./protocol.ts');
const { authenticate } = await import('./auth.ts');
const { signConnectorKey } = await import('./key.ts');
const { signMailKey } = await import('../auth/mail-key.ts');
const { INSTRUCTIONS } = await import('./instructions.ts');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const NOW = Date.parse('2026-12-18T20:00:00Z');
const DAVID = '11111111-1111-4111-8111-111111111111';
const STAFF = '44444444-4444-4444-8444-444444444444';
const REVOKED = '55555555-5555-4555-8555-555555555555';
const SUSPENDED = '66666666-6666-4666-8666-666666666666';
const STRANGER = '77777777-7777-4777-8777-777777777777';
const NOBODY = '88888888-8888-4888-8888-888888888888';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const INTERNAL = '99999999-9999-4999-8999-999999999999';
const SUSP_PROJECT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const people = {
  [DAVID]: { id: DAVID, email: 'client@example.test', app_metadata: {} },
  [STAFF]: { id: STAFF, email: 'staff@example.test', app_metadata: { role: 'admin' } },
  [REVOKED]: { id: REVOKED, email: 'r@example.test', app_metadata: { connector_keys_after: NOW / 1000 + 10 } },
  [SUSPENDED]: { id: SUSPENDED, email: 's@example.test', app_metadata: {} },
  [STRANGER]: { id: STRANGER, email: 'x@example.test', app_metadata: {} },
};
const clients = {
  [DAVID]: [{ id: 'c-david', suspended: false }],
  [STAFF]: [{ id: 'c-staff', suspended: false }],
  [REVOKED]: [{ id: 'c-rev', suspended: false }],
  [SUSPENDED]: [{ id: 'c-susp', suspended: true }],
};
const projects = {
  [PROJECT]: { id: PROJECT, name: 'Family Project', client_id: 'c-david', client_facing: true },
  [OTHER]: { id: OTHER, name: 'Someone Else', client_id: 'c-else', client_facing: true },
  [INTERNAL]: { id: INTERNAL, name: 'Internal', client_id: 'c-david', client_facing: false },
  [SUSP_PROJECT]: { id: SUSP_PROJECT, name: 'Suspended Co', client_id: 'c-susp', client_facing: true },
};
const store = {
  async person(id) { return people[id] ?? null; },
  async clientsOf(id) { return clients[id] ?? []; },
  async project(id) { return projects[id] ?? null; },
};

// ------------------------------------------------------------- fake data
const LA = (day, hhmm) => {
  // Studio time in December is UTC-8.
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.parse(`${day}T00:00:00Z`) + ((h + 8) * 60 + m) * 60000).toISOString();
};
const DAY_BODY = `Purpose: Make the order page tell the truth about stock.
8:30 AM to 12 PM. Caveman Gems 3.5 h. Office 3.5 h, remote 0 h.
8:30 AM to 12 PM: Stock counts on the order page [DATA INTEGRITY] (Caveman Gems, office)
  A sold piece still showed as available.
  The order page now reads the live count.
  • Live count on the order page`;
const entries = [
  { id: 'e1', project_id: PROJECT, title: 'Day', area: null, eli5: DAY_BODY, why: null,
    started_at: LA('2026-12-15', '08:30'), ended_at: LA('2026-12-15', '12:00'), minutes: 210,
    shots: [`${PROJECT}/a.png`], links: ['https://example.test/order'], visible: true, release_at: null },
  { id: 'e2', project_id: PROJECT, title: 'Old style entry', area: 'Storefront', eli5: 'Plain words that do not parse.',
    why: 'Data integrity\nWithout it the totals would drift.',
    started_at: LA('2026-12-16', '09:05'), ended_at: LA('2026-12-16', '10:35'), minutes: 90,
    shots: null, links: null, visible: true, release_at: null },
];
const requests = [
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', project_id: PROJECT, kind: 'request', title: 'Gift wrap option',
    body: 'Can buyers add gift wrap?', url: 'https://example.test/gift', shot: `${PROJECT}/files/gift.png`,
    status: 'done', from_client: true, released_at: null, created_at: LA('2026-12-10', '10:00') },
  { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', project_id: PROJECT, kind: 'request', title: 'Faster images',
    body: 'Pictures load slowly.', url: null, shot: `${PROJECT}/held.png`,
    status: 'open', from_client: true, released_at: null, created_at: LA('2026-12-17', '10:00') },
];

function fakeData(opts = {}) {
  const calls = { filed: [], signed: [], ranges: [] };
  const data = {
    async shownEntries(lo, hi) {
      calls.ranges.push([lo, hi]);
      if (opts.explode) throw new Error('connection reset by peer at Socket.read (internal stack)');
      return entries.filter((e) => e.started_at >= lo && e.started_at < hi);
    },
    async newestShown() { return entries.at(-1).started_at; },
    async allShown() { return entries; },
    async requests() { return requests; },
    async request(id) { return requests.find((r) => r.id === id) ?? null; },
    async connectorFilingsSince() { return opts.filedToday ?? 0; },
    async fileRequest(row) { calls.filed.push(row); return { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', created_at: new Date(NOW).toISOString() }; },
    async signShot(path) { calls.signed.push(path); return path.includes('/files/') ? `https://signed.example.test/${path}?token=1h` : null; },
  };
  return { data, calls };
}

function setup(opts = {}) {
  const { data, calls } = fakeData(opts);
  const log = { records: [], notified: [] };
  const deps = {
    authenticate: (h) => authenticate(h, store, NOW),
    dataFor: (caller) => { assert.equal(caller.project, PROJECT); return data; },
    notify: async (caller, note) => { log.notified.push({ caller, note }); },
    record: async (ok, tool, meta) => { log.records.push({ ok, tool, meta }); },
    now: () => NOW,
    site: 'https://studio.pentinian.com',
  };
  return { deps, calls, log };
}

const key = (person = DAVID, project = PROJECT, days = 30, at = NOW) => signConnectorKey(person, project, days, at);
let seq = 0;
async function call(deps, method, params, { headers, id = ++seq, notification = false, raw, http = 'POST', url = 'https://studio.pentinian.com/api/mcp' } = {}) {
  const body = raw ?? JSON.stringify(notification ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params });
  const req = new Request(url, {
    method: http,
    headers: { 'content-type': 'application/json', ...(headers ?? { authorization: `Bearer ${key()}` }) },
    ...(http === 'POST' ? { body } : {}),
  });
  const res = await handle(req, deps);
  const text = await res.text();
  return { res, text, json: text ? JSON.parse(text) : null };
}
const tool = async (deps, name, args) => {
  const r = await call(deps, 'tools/call', { name, arguments: args });
  assert.equal(r.res.status, 200);
  return r.json.result;
};

// ----------------------------------------------------------------- HTTP
await t('GET and DELETE: 405 with Allow: POST', async () => {
  const { deps } = setup();
  for (const http of ['GET', 'DELETE']) {
    const { res } = await call(deps, null, null, { http });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'POST');
  }
});

await t('OPTIONS: 204 with Allow: POST, OPTIONS, no CORS headers, no key needed', async () => {
  const { deps, log } = setup();
  for (const headers of [undefined, {}]) {
    const { res, text } = await call(deps, null, null, { http: 'OPTIONS', headers });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('allow'), 'POST, OPTIONS');
    assert.equal(text, '');
    for (const [h] of res.headers) assert.ok(!h.startsWith('access-control-'), `no CORS header (${h})`);
  }
  assert.equal(log.records.length, 0, 'nothing ran');
});

await t('no key: 401, WWW-Authenticate: Bearer, a JSON-RPC error, on every method', async () => {
  const { deps } = setup();
  for (const method of ['initialize', 'ping', 'tools/list', 'tools/call', 'nonsense']) {
    const { res, json } = await call(deps, method, {}, { headers: {}, id: 7 });
    assert.equal(res.status, 401, method);
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    assert.equal(json.jsonrpc, '2.0');
    assert.equal(json.id, 7);
    assert.match(json.error.message, /No key/);
  }
  const note = await call(deps, 'notifications/initialized', undefined, { headers: {}, notification: true });
  assert.equal(note.res.status, 401);
});

await t('a key in the URL is never read', async () => {
  const { deps } = setup();
  const { res } = await call(deps, 'ping', {}, { headers: {}, url: `https://studio.pentinian.com/api/mcp?key=${key()}&api_key=${key()}` });
  assert.equal(res.status, 401);
});

await t('x-api-key is accepted as well as Authorization: Bearer', async () => {
  const { deps } = setup();
  assert.equal((await call(deps, 'ping', {}, { headers: { 'x-api-key': key() } })).res.status, 200);
  assert.equal((await call(deps, 'ping', {}, { headers: { authorization: `bearer ${key()}` } })).res.status, 200);
  assert.equal((await call(deps, 'ping', {}, { headers: { authorization: key() } })).res.status, 401);
});

await t('each refusal, in order, with its one plain reason', async () => {
  const { deps } = setup();
  const k = key();
  const cases = [
    [`Bearer ${k.slice(0, -3)}xyz`, /not valid or has ended/],
    [`Bearer ${signConnectorKey(DAVID, PROJECT, 1, NOW - 2 * 86400e3)}`, /not valid or has ended/],
    [`Bearer ${signMailKey(DAVID, 8, NOW)}`, /not valid or has ended/],
    [`Bearer ${key(NOBODY)}`, /names nobody/],
    [`Bearer ${key(STAFF)}`, /staff/],
    [`Bearer ${key(REVOKED)}`, /revoked/],
    [`Bearer ${key(STRANGER)}`, /not a client/],
    [`Bearer ${key(SUSPENDED, SUSP_PROJECT)}`, /suspended/],
    [`Bearer ${key(DAVID, OTHER)}`, /not this client's/],
    [`Bearer ${key(DAVID, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')}`, /not this client's/],
    [`Bearer ${key(DAVID, INTERNAL)}`, /not open to its client/],
  ];
  for (const [authorization, reason] of cases) {
    const { res, json } = await call(deps, 'initialize', { protocolVersion: '2025-06-18' }, { headers: { authorization } });
    assert.equal(res.status, 401, String(reason));
    assert.match(json.error.message, reason);
    assert.ok(!/at |Error|stack/.test(json.error.message));
  }
  // Revoked only bites keys issued before the revoke: one issued after it works.
  const after = signConnectorKey(REVOKED, PROJECT, 30, NOW + 20e3);
  const { json } = await call(deps, 'ping', {}, { headers: { authorization: `Bearer ${after}` } });
  assert.match(json.error.message, /not this client's/, 'past the revoke check, stopped at the project');
});

await t('revoke boundary: a key minted in the same second as the revoke is refused, the next second passes', async () => {
  const { deps } = setup();
  const revokedAt = people[REVOKED].app_metadata.connector_keys_after * 1000;
  const same = signConnectorKey(REVOKED, PROJECT, 30, revokedAt);
  const sameLate = signConnectorKey(REVOKED, PROJECT, 30, revokedAt + 999);
  for (const k of [same, sameLate]) {
    const { res, json } = await call(deps, 'ping', {}, { headers: { authorization: `Bearer ${k}` } });
    assert.equal(res.status, 401);
    assert.match(json.error.message, /revoked/);
  }
  const next = signConnectorKey(REVOKED, PROJECT, 30, revokedAt + 1000);
  const { json } = await call(deps, 'ping', {}, { headers: { authorization: `Bearer ${next}` } });
  assert.match(json.error.message, /not this client's/, 'one second later is past the revoke check');
});

await t('a store that throws is a 401 with a plain sentence, not a stack', async () => {
  const { deps } = setup();
  deps.authenticate = async () => { throw new Error('db down at x.js:1'); };
  const { res, json } = await call(deps, 'ping', {});
  assert.equal(res.status, 401);
  assert.match(json.error.message, /could not be checked/);
});

// -------------------------------------------------------------- JSON-RPC
await t('initialize: answers the asked version when known, else the newest', async () => {
  const { deps } = setup();
  for (const v of PROTOCOL_VERSIONS) {
    const { json } = await call(deps, 'initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'c', version: '1' } });
    assert.equal(json.result.protocolVersion, v);
  }
  const { res, json } = await call(deps, 'initialize', { protocolVersion: '2099-01-01' });
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.equal(json.result.protocolVersion, '2025-06-18');
  assert.deepEqual(json.result.capabilities, { tools: {} });
  assert.equal(json.result.serverInfo.name, 'pentinian-window');
  assert.equal(json.result.instructions, INSTRUCTIONS);
});

await t('notifications: 202 with an empty body', async () => {
  const { deps } = setup();
  for (const m of ['notifications/initialized', 'notifications/cancelled', 'notifications/anything']) {
    const { res, text } = await call(deps, m, {}, { notification: true });
    assert.equal(res.status, 202);
    assert.equal(text, '');
  }
});

await t('ping, tools/list, an unknown method', async () => {
  const { deps } = setup();
  assert.deepEqual((await call(deps, 'ping')).json.result, {});
  const list = (await call(deps, 'tools/list')).json.result.tools;
  assert.deepEqual(list.map((x) => x.name), ['whats_new', 'work_log', 'search', 'guide', 'send_to_studio', 'my_requests', 'request']);
  for (const x of list) {
    assert.equal(x.inputSchema.type, 'object');
    assert.ok(x.description.length > 80, x.name);
  }
  const u = await call(deps, 'resources/list', {}, { id: 'abc' });
  assert.equal(u.json.id, 'abc');
  assert.equal(u.json.error.code, -32601);
});

await t('bodies: an array is 400, broken JSON is 400, a non-request is 400', async () => {
  const { deps } = setup();
  const arr = await call(deps, null, null, { raw: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }]) });
  assert.equal(arr.res.status, 400);
  assert.equal((await call(deps, null, null, { raw: '{not json' })).res.status, 400);
  assert.equal((await call(deps, null, null, { raw: JSON.stringify({ id: 1, method: 'ping' }) })).res.status, 400);
  assert.equal((await call(deps, null, null, { raw: JSON.stringify({ jsonrpc: '2.0', id: 1 }) })).res.status, 400);
});

await t('an unknown tool is a JSON-RPC error, and is recorded', async () => {
  const { deps, log } = setup();
  const { json } = await call(deps, 'tools/call', { name: 'drop_tables', arguments: {} });
  assert.equal(json.error.code, -32602);
  assert.deepEqual(log.records, [{ ok: false, tool: 'drop_tables', meta: { project: PROJECT, person: DAVID } }]);
});

// ------------------------------------------------------------------ tools
await t('whats_new: answered requests first, then the days, newest first', async () => {
  const { deps } = setup();
  const r = await tool(deps, 'whats_new', { since: '2026-12-14' });
  const s = r.content[0].text;
  assert.equal(r.isError, undefined);
  assert.ok(s.indexOf('Gift wrap option') < s.indexOf('Wednesday, December 16'));
  assert.ok(s.indexOf('Wednesday, December 16') < s.indexOf('Tuesday, December 15'));
  assert.match(s, /\[Done\] Gift wrap option/);
  assert.match(s, /\[Open\] Faster images/);
  assert.match(s, /https:\/\/studio\.pentinian\.com\/window/);
});

await t('work_log: a day in the grammar reads as its chunks, with reason and why', async () => {
  const { deps } = setup();
  const s = (await tool(deps, 'work_log', { from: '2026-12-15', to: '2026-12-16' })).content[0].text;
  assert.match(s, /Tuesday, December 15, 2026 \(2026-12-15\)\. 3\.5 hours\./);
  assert.match(s, /Purpose: Make the order page tell the truth about stock\./);
  assert.match(s, /By company: Caveman Gems 3\.5\./);
  assert.match(s, /By reason: Data integrity 3\.5\./);
  assert.match(s, /8:30 AM to 12 PM: Stock counts on the order page \(Caveman Gems, Office\)\. Reason: Data integrity\. 3\.5 hours\./);
  assert.match(s, /Why it was needed: A sold piece still showed as available\./);
  assert.match(s, /What was done: The order page now reads the live count\./);
  assert.match(s, /Links: https:\/\/example\.test\/order/);
  assert.match(s, /Attached: 1 picture/);
});

await t('work_log: a day that does not parse is given as its raw text, with its why', async () => {
  const { deps } = setup();
  const s = (await tool(deps, 'work_log', { from: '2026-12-16', to: '2026-12-16' })).content[0].text;
  assert.match(s, /Wednesday, December 16, 2026 \(2026-12-16\)\. 1\.5 hours\./);
  assert.match(s, /9:05 AM, about 1\.5 hours: Old style entry \(Storefront\)\. Reason: Data integrity\./);
  assert.match(s, /Why it was needed: Without it the totals would drift\./);
  assert.match(s, /What happened: Plain words that do not parse\./);
});

await t('work_log: refuses a backwards or too long range, and an empty range says where the log ends', async () => {
  const { deps } = setup();
  assert.equal((await tool(deps, 'work_log', { from: '2026-12-16', to: '2026-12-01' })).isError, true);
  assert.equal((await tool(deps, 'work_log', { from: '2026-01-01', to: '2026-12-01' })).isError, true);
  assert.equal((await tool(deps, 'work_log', { from: '2026-02-30', to: '2026-03-01' })).isError, true);
  const s = (await tool(deps, 'work_log', { from: '2026-11-01', to: '2026-11-07' })).content[0].text;
  assert.match(s, /No days of work are shown/);
  assert.match(s, /newest day it shows is Wednesday, December 16, 2026 \(2026-12-16\)\./);
  assert.match(s, /Today is Friday, December 18, 2026 \(2026-12-18\)\./);
});

await t('search: finds work and requests, and says so plainly when nothing matches', async () => {
  const { deps } = setup();
  const s = (await tool(deps, 'search', { words: 'stock count' })).content[0].text;
  assert.match(s, /Stock counts on the order page/);
  const g = (await tool(deps, 'search', { words: 'gift wrap' })).content[0].text;
  assert.match(g, /Request \[Done\] Gift wrap option/);
  const none = (await tool(deps, 'search', { words: 'zebra' })).content[0].text;
  assert.match(none, /Nothing on the Window matches "zebra"/);
  assert.equal((await tool(deps, 'search', {})).isError, true);
});

await t('guide: with no topics, the exact sentence', async () => {
  const { deps } = setup();
  const s = (await tool(deps, 'guide', {})).content[0].text;
  assert.equal(s, "The studio has not published a guide for this project yet. Use search to answer from the work log, and say that the answer is pieced together from the day by day log, not from the studio's own explanation.");
});

await t('send_to_studio: one open request, body in order, words exact, notified once', async () => {
  const { deps, calls, log } = setup();
  const words = '  i want buyers to   see\nwhen a ring ships  ';
  const r = await tool(deps, 'send_to_studio', { kind: 'problem', title: 'x'.repeat(150), words, note: 'Asked: shipping notice. Exists: none.' });
  assert.equal(r.isError, undefined);
  assert.equal(calls.filed.length, 1);
  const row = calls.filed[0];
  assert.equal(row.title, 'x'.repeat(120));
  assert.equal(row.body, `Problem\n\nHis words:\n${words}\n\nNote from his Claude:\nAsked: shipping notice. Exists: none.\n\nSent through the Claude connector.`);
  assert.equal(log.notified.length, 1);
  assert.equal(log.notified[0].note.body, row.body);
  assert.match(r.content[0].text, /dddddddd-dddd-4ddd-8ddd-dddddddddddd/);
  assert.match(r.content[0].text, /marked Open/);
});

await t('send_to_studio: refused past 8,000 characters and past 20 a day, writing nothing', async () => {
  const big = setup();
  const r1 = await tool(big.deps, 'send_to_studio', { kind: 'recording', title: 'Long', words: 'a'.repeat(8000), note: '' });
  assert.equal(r1.isError, true);
  assert.match(r1.content[0].text, /8,000/);
  assert.equal(big.calls.filed.length, 0);
  assert.equal(big.log.notified.length, 0);

  const capped = setup({ filedToday: 20 });
  const r2 = await tool(capped.deps, 'send_to_studio', { kind: 'request', title: 'One more', words: 'hi', note: 'n' });
  assert.equal(r2.isError, true);
  assert.match(r2.content[0].text, /last 24 hours/);
  assert.equal(capped.calls.filed.length, 0);

  const under = setup({ filedToday: 19 });
  assert.equal((await tool(under.deps, 'send_to_studio', { kind: 'request', title: 'Ok', words: 'hi', note: 'n' })).isError, undefined);
  assert.equal(under.calls.filed.length, 1);

  const bad = setup();
  for (const args of [{ kind: 'wish', title: 't', words: 'w', note: 'n' }, { kind: 'request', title: ' ', words: 'w', note: 'n' }, { kind: 'request', title: 't', words: '  ', note: 'n' }, { kind: 'request', title: 't', words: 'w' }]) {
    assert.equal((await tool(bad.deps, 'send_to_studio', args)).isError, true, JSON.stringify(args));
  }
  assert.equal(bad.calls.filed.length, 0);
});

await t('my_requests: every request with its Window state, filterable', async () => {
  const { deps } = setup();
  const s = (await tool(deps, 'my_requests', {})).content[0].text;
  assert.match(s, /1 Done, 1 Open/);
  assert.match(s, /Link: https:\/\/example\.test\/gift/);
  const done = (await tool(deps, 'my_requests', { status: 'done' })).content[0].text;
  assert.ok(!done.includes('Faster images'));
  assert.equal((await tool(deps, 'my_requests', { status: 'closed' })).isError, true);
});

await t('request: the answer with link and a one hour screenshot, only for a readable object', async () => {
  const { deps, calls } = setup();
  const s = (await tool(deps, 'request', { id: requests[0].id })).content[0].text;
  assert.match(s, /State: Done\./);
  assert.match(s, /Link: https:\/\/example\.test\/gift/);
  assert.match(s, /Screenshot \(this link works for one hour\): https:\/\/signed\.example\.test\//);
  assert.ok(!/No (link|screenshot) is attached/.test(s));
  const h = (await tool(deps, 'request', { id: requests[1].id })).content[0].text;
  assert.ok(!/Screenshot/.test(h), 'a shot the client could not read gets no link');
  assert.match(h, /No link is attached\./);
  assert.deepEqual(calls.signed, [requests[0].shot, requests[1].shot]);
  assert.equal((await tool(deps, 'request', { id: 'not-an-id' })).isError, true);
  assert.equal((await tool(deps, 'request', { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' })).isError, true);
});

await t('a failing data layer is a plain sentence with isError, never a stack', async () => {
  const { deps, log } = setup({ explode: true });
  const r = await tool(deps, 'work_log', { from: '2026-12-15', to: '2026-12-16' });
  assert.equal(r.isError, true);
  assert.equal(r.content[0].text, 'The Window could not be reached just now, and nothing was changed. Try again in a minute.');
  assert.deepEqual(log.records.at(-1), { ok: false, tool: 'work_log', meta: { project: PROJECT, person: DAVID } });
});

await t('every tools/call is recorded: tool and who, never the arguments or the words', async () => {
  const { deps, log } = setup();
  await tool(deps, 'send_to_studio', { kind: 'request', title: 'Secret title', words: 'private words here', note: 'private note' });
  await tool(deps, 'guide', {});
  await tool(deps, 'request', { id: 'nope' });
  assert.deepEqual(log.records.map((r) => [r.ok, r.tool]), [[true, 'send_to_studio'], [true, 'guide'], [false, 'request']]);
  const all = JSON.stringify(log.records);
  assert.ok(!/Secret|private|nope/.test(all));
  for (const r of log.records) assert.deepEqual(r.meta, { project: PROJECT, person: DAVID });
});

await t('instructions: under 300 words, no dashes, no person named', async () => {
  const words = INSTRUCTIONS.split(/\s+/).filter(Boolean).length;
  assert.ok(words < 300, `${words} words`);
  assert.match(INSTRUCTIONS, /"switched off", "not yet on", "behind a switch", "hidden" or "test copy"/);
  assert.match(INSTRUCTIONS, /Never work one out by subtraction\./);
  assert.match(INSTRUCTIONS, /ask once more before the conversation ends/);
  assert.ok(!/[\u2012-\u2015\u2212]/.test(INSTRUCTIONS), 'no em or en dash');
  assert.ok(!/\s-\s|--/.test(INSTRUCTIONS), 'no hyphen used as a dash');
  assert.ok(!/\bPen\b|Pentinian/.test(INSTRUCTIONS));
  assert.match(INSTRUCTIONS, /"the studio"/);
});

// ------------------------------------------------------- the second check
await t('second check: a faulty data layer cannot pass a foreign entry, a held entry or a foreign request', async () => {
  const { deps, log } = setup();
  const FOREIGN_REQ = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const bad = [
    { ...entries[0], id: 'x-foreign', project_id: OTHER, eli5: 'Purpose: FOREIGNWORD ledger.', title: 'FOREIGNWORD',
      started_at: LA('2026-12-17', '09:00'), ended_at: LA('2026-12-17', '10:00') },
    { ...entries[0], id: 'x-held', eli5: 'Purpose: HELDWORD surprise.', title: 'HELDWORD', visible: false,
      started_at: LA('2026-12-17', '11:00'), ended_at: LA('2026-12-17', '12:00') },
    { ...entries[0], id: 'x-later', eli5: 'Purpose: LATERWORD reveal.', title: 'LATERWORD', release_at: new Date(NOW + 86400e3).toISOString(),
      started_at: LA('2026-12-17', '13:00'), ended_at: LA('2026-12-17', '14:00') },
  ];
  const foreignReq = { ...requests[0], id: FOREIGN_REQ, project_id: OTHER, title: 'OTHERCLIENTWORD', body: 'OTHERCLIENTWORD body',
    shot: `${OTHER}/files/x.png` };
  const all = [...entries, ...bad];
  const signed = [];
  const faulty = {
    async shownEntries(lo, hi) { return all.filter((e) => e.started_at >= lo && e.started_at < hi); },
    async newestShown() { return bad[2].started_at; },
    async allShown() { return all; },
    async requests() { return [...requests, foreignReq]; },
    async request(id) { return id === FOREIGN_REQ ? foreignReq : requests.find((r) => r.id === id) ?? null; },
    async connectorFilingsSince() { return 0; },
    async fileRequest() { throw new Error('not in this test'); },
    async signShot(p) { signed.push(p); return `https://signed.example.test/${p}`; },
  };
  deps.dataFor = () => faulty;

  const outs = [
    await tool(deps, 'whats_new', { since: '2026-12-14' }),
    await tool(deps, 'work_log', { from: '2026-12-14', to: '2026-12-18' }),
    await tool(deps, 'search', { words: 'ledger surprise reveal body' }),
    await tool(deps, 'my_requests', {}),
    await tool(deps, 'request', { id: FOREIGN_REQ }),
  ];
  const text = outs.map((r) => r.content.map((c) => c.text).join('\n')).join('\n');
  for (const w of ['FOREIGNWORD', 'HELDWORD', 'LATERWORD', 'OTHERCLIENTWORD', FOREIGN_REQ, OTHER]) {
    assert.ok(!text.includes(w), `${w} never reaches the output`);
  }
  assert.ok(text.includes('Gift wrap option'), 'the rows that pass are still shown');
  assert.ok(!signed.some((p) => !p.startsWith(`${PROJECT}/`)), 'no foreign path is signed');

  const refusals = log.records.filter((r) => r.tool === 'row refused by the second check');
  assert.equal(refusals.length, 5, 'every one of the five calls is recorded as refused');
  for (const r of refusals) assert.equal(r.ok, false);
  const recorded = JSON.stringify(log.records);
  for (const w of ['x-foreign', 'x-held', 'x-later', FOREIGN_REQ, OTHER, 'WORD']) {
    assert.ok(!recorded.includes(w), `the record holds nothing of the refused row (${w})`);
  }
});

await t('second check: a healthy data layer records the tool name, ok, and nothing refused', async () => {
  const { deps, log } = setup();
  await tool(deps, 'whats_new', { since: '2026-12-14' });
  await tool(deps, 'my_requests', {});
  assert.deepEqual(log.records.map((r) => [r.ok, r.tool]), [[true, 'whats_new'], [true, 'my_requests']]);
});

await t('second check: newestShown naming a held day is not believed', async () => {
  const { deps, log } = setup();
  const held = { ...entries[0], id: 'x-h', visible: false, started_at: LA('2026-12-01', '09:00') };
  deps.dataFor = () => ({
    async shownEntries(lo, hi) { return [held].filter((e) => e.started_at >= lo && e.started_at < hi); },
    async newestShown() { return held.started_at; },
    async allShown() { return [held]; },
    async requests() { return []; },
    async request() { return null; },
    async connectorFilingsSince() { return 0; },
    async fileRequest() { throw new Error('no'); },
    async signShot() { return null; },
  });
  const r = await tool(deps, 'whats_new', { since: '2026-12-14' });
  const text = r.content[0].text;
  assert.ok(!/December 1\b|2026-12-01/.test(text), 'the held day is not named');
  assert.match(text, /does not show any days of work yet/);
  assert.equal(log.records.at(-1).tool, 'row refused by the second check');
});

// ---------------------------------------------- the real week, in the new name
// The week of December 10 to 16, 2026, read from the studio's own days file
// (outside the repo) and written in the day grammar by the walk harness's copy of
// the day builder. 48.5 hours: Artinian Gems 28.5, Artinian & Co. 20.
const fs = await import('node:fs');
const WEEK = '/Users/penfinity/Studio/_pentinian/docs/work-logs/weekly/2026-12-10_to_2026-12-16/work-log-2026-12-10-to-2026-12-16-days.json';
const realDays = JSON.parse(fs.readFileSync(WEEK, 'utf8')).days;
const { dayBody, dayTitle } = await import('../../scripts/connector-walk.mjs');
const weekEntries = realDays.map((d, i) => ({
  id: `w${i}`, project_id: PROJECT, title: dayTitle(d), area: null, eli5: dayBody(d), why: null,
  started_at: new Date(d.start).toISOString(), ended_at: new Date(d.finish).toISOString(), minutes: Math.round(d.hours * 60),
  shots: null, links: null, visible: true, release_at: null,
}));
const BARE = { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', project_id: PROJECT, kind: 'request', title: 'Fix the bag count in the header',
  body: 'The number by the bag was wrong.', url: null, shot: null, status: 'done', from_client: true, released_at: null, created_at: LA('2026-12-12', '10:00') };
function weekSetup() {
  const s = setup();
  s.deps.dataFor = () => ({
    async shownEntries(lo, hi) { return weekEntries.filter((e) => e.started_at >= lo && e.started_at < hi); },
    async newestShown() { return weekEntries.at(-1).started_at; },
    async allShown() { return weekEntries; },
    async requests() { return [BARE]; },
    async request(id) { return id === BARE.id ? BARE : null; },
    async connectorFilingsSince() { return 0; },
    async fileRequest() { throw new Error('not in this test'); },
    async signShot() { return null; },
  });
  return s;
}
const allTitles = realDays.flatMap((d) => [...d.entries.map((e) => e.title), ...(d.outside ?? []).map((o) => o.title)]);

await t('real week: the range block reads 48.5 hours, by company, and by reason summing to 48.5', async () => {
  const { deps } = weekSetup();
  const s = (await tool(deps, 'work_log', { from: '2026-12-10', to: '2026-12-16' })).content[0].text;
  assert.match(s, /^Totals for these 7 days: 48\.5 hours\.$/m);
  assert.match(s, /^By company: Artinian Gems 28\.5, Artinian & Co\. 20\.$/m);
  const line = /^By reason, summed from the pieces: (.+?)\.(?: \(|$)/m.exec(s);
  assert.ok(line, 'a by reason line in the range block');
  const sum = line[1].split(', ').reduce((n, x) => n + Number(/ ([\d.]+)$/.exec(x)[1]), 0);
  assert.equal(Math.round(sum * 100) / 100, 48.5);
  // The counted window is the work log's setting, not the connector's: no clock named.
  assert.match(s, /\(11 pieces outside the counted hours are not counted and left out\.\)/);
  assert.ok(!/outside \d{1,2}(:\d\d)? [AP]M to/.test(s.slice(0, s.indexOf('\n\n'))), 'the range block names no clock window');
  // Every day carries its company line and its reason line.
  for (const d of realDays) {
    const day = s.slice(s.indexOf(`(${d.date})`));
    const block = day.slice(0, day.indexOf('\n\n') > 0 ? day.indexOf('\n\n') : undefined);
    const co = Object.entries(d.by_company).filter(([, h]) => h > 0).map(([c, h]) => `${c} ${h}`).join(', ');
    assert.ok(block.includes(`By company: ${co}.`), `${d.date}: By company: ${co}.`);
    assert.match(block, /By reason: /, `${d.date} has a by reason line`);
  }
  assert.ok(!/do not agree on the hours/.test(s));
});

await t('real week: summary by default, under 14,000 characters, every title kept; full on ask', async () => {
  const { deps } = weekSetup();
  const sum = (await tool(deps, 'work_log', { from: '2026-12-10', to: '2026-12-16' })).content[0].text;
  assert.ok(sum.length < 14000, `${sum.length} characters`);
  for (const title of allTitles) assert.ok(sum.includes(title), title);
  assert.ok(!/Why it was needed|Items: /.test(sum), 'summary leaves out why and items');
  assert.match(sum, /What was done: /);
  assert.match(sum, /call work_log with one day as both from and to, or call again with detail full/);
  const full = (await tool(deps, 'work_log', { from: '2026-12-10', to: '2026-12-16', detail: 'full' })).content[0].text;
  assert.ok(full.length > sum.length);
  assert.match(full, /Why it was needed: /);
  assert.match(full, /Items: /);
  const wn = (await tool(deps, 'whats_new', { since: '2026-12-10' })).content[0].text;
  assert.ok(wn.length < 14500, `whats_new ${wn.length} characters`); // the week plus its requests section
  assert.match(wn, /Totals for these 7 days: 48\.5 hours\./);
  const one = (await tool(deps, 'work_log', { from: '2026-12-16', to: '2026-12-16' })).content[0].text;
  assert.match(one, /Why it was needed: /, 'one day defaults to full');
  assert.equal((await tool(deps, 'work_log', { from: '2026-12-16', to: '2026-12-16', detail: 'short' })).isError, true);
  assert.equal((await tool(deps, 'whats_new', { detail: 'all' })).isError, true);
});

await t('real week: search gives at most 8 hits of at most 300 characters, and says how to read more', async () => {
  const { deps } = weekSetup();
  const s = (await tool(deps, 'search', { words: 'ring' })).content[0].text;
  const hits = s.split('\n').filter((l) => l.startsWith('* '));
  assert.ok(hits.length > 0 && hits.length <= 8, `${hits.length} hits`);
  for (const h of hits) assert.ok(h.length <= 300, `${h.length}: ${h}`);
  assert.ok(!/Why it was needed|Items: /.test(s));
  assert.match(s, /open its day with work_log, that date as both from and to/);
});

await t('request: says plainly when no screenshot and no link are attached', async () => {
  const { deps } = weekSetup();
  const s = (await tool(deps, 'request', { id: BARE.id })).content[0].text;
  assert.match(s, /^No link is attached\.$/m);
  assert.match(s, /^No screenshot is attached\.$/m);
});

// ------------------------------------------------- the year, and today (P079)
await t('every day the connector names carries its year, this year too', async () => {
  const { deps } = setup();
  const outs = [
    (await tool(deps, 'whats_new', { since: '2026-12-14' })).content[0].text,
    (await tool(deps, 'work_log', { from: '2026-12-15', to: '2026-12-16' })).content[0].text,
    (await tool(deps, 'search', { words: 'stock' })).content[0].text,
    (await tool(deps, 'search', { words: 'zzqqxx' })).content[0].text,
    (await tool(deps, 'my_requests', {})).content[0].text,
    (await tool(deps, 'request', { id: requests[0].id })).content[0].text,
  ];
  const DAYS = /(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(, \d{4})?/g;
  let seen = 0;
  for (const s of outs) {
    for (const m of s.matchAll(DAYS)) { seen++; assert.ok(m[1], `"${m[0]}" carries its year`); }
  }
  assert.ok(seen >= 10, `${seen} days named`);
  assert.match(outs[0], /^What is new on the Family Project Window since Monday, December 14, 2026\. Today is Friday, December 18, 2026 \(2026-12-18\)\.$/m);
});

await t('work_log asked for 2024 says today, the year and the newest shown day, and names no held day', async () => {
  const { deps } = setup();
  const held = { ...entries[0], id: 'x-h', title: 'HELDWORD', eli5: 'Purpose: HELDWORD.', visible: false, started_at: LA('2026-12-17', '09:00') };
  const later = { ...entries[0], id: 'x-l', title: 'LATERWORD', eli5: 'Purpose: LATERWORD.', release_at: new Date(NOW + 86400e3).toISOString(), started_at: LA('2026-12-17', '13:00') };
  const all = [...entries, held, later];
  deps.dataFor = () => ({
    async shownEntries(lo, hi) { return entries.filter((e) => e.started_at >= lo && e.started_at < hi); },
    async newestShown() { return entries.at(-1).started_at; },
    async allShown() { return entries; },
    async requests() { return requests; },
    async request(id) { return requests.find((r) => r.id === id) ?? null; },
    async connectorFilingsSince() { return 0; },
    async fileRequest() { throw new Error('not in this test'); },
    async signShot() { return null; },
  });
  assert.equal(all.length, 4);
  const s = (await tool(deps, 'work_log', { from: '2024-12-10', to: '2024-12-16' })).content[0].text;
  assert.equal(s, 'The Family Project work log, Tuesday, December 10, 2024 to Monday, December 16, 2024.\n'
    + 'No days of work are shown on the Window in this range. Today is Friday, December 18, 2026 (2026-12-18). '
    + 'The newest day it shows is Wednesday, December 16, 2026 (2026-12-16).');
  for (const w of ['HELDWORD', 'LATERWORD', 'December 17', '2026-12-17', 'held', 'hidden', 'not shown', 'more days']) {
    assert.ok(!s.includes(w), `nothing of a held day (${w})`);
  }
  assert.ok(!/\d+ (days?|entries) (are |is )?(held|hidden)/.test(s), 'no count of held days');
  // A data layer that offers a held day as the newest is not believed: today still shows, the held day does not.
  deps.dataFor = () => ({
    async shownEntries() { return []; },
    async newestShown() { return held.started_at; },
    async allShown() { return []; },
    async requests() { return []; },
    async request() { return null; },
    async connectorFilingsSince() { return 0; },
    async fileRequest() { throw new Error('no'); },
    async signShot() { return null; },
  });
  const h = (await tool(deps, 'work_log', { from: '2024-12-10', to: '2024-12-16' })).content[0].text;
  assert.match(h, /Today is Friday, December 18, 2026 \(2026-12-18\)\.$/);
  assert.ok(!/December 17|2026-12-17|newest day/.test(h), 'the held day is not named');
});

await t('my_requests with a since that finds nothing says today', async () => {
  const { deps } = setup();
  const s = (await tool(deps, 'my_requests', { since: '2026-12-18' })).content[0].text;
  assert.equal(s, 'No requests on the Window match. Today is Friday, December 18, 2026 (2026-12-18).');
  assert.equal((await tool(deps, 'my_requests', { status: 'not_doing' })).content[0].text, 'No requests on the Window match.');
});

await t('a refused key says what to do next, and is still 401 with WWW-Authenticate: Bearer', async () => {
  const { deps } = setup();
  const cases = [
    [`Bearer ${key().slice(0, -3)}xyz`, 'The key is not valid or has ended. Ask the studio for a new one.'],
    [`Bearer ${signConnectorKey(DAVID, PROJECT, 1, NOW - 2 * 86400e3)}`, 'The key is not valid or has ended. Ask the studio for a new one.'],
    [`Bearer ${key(REVOKED)}`, 'The key was revoked. Ask the studio for a new one.'],
  ];
  for (const [authorization, said] of cases) {
    const { res, json } = await call(deps, 'tools/call', { name: 'whats_new', arguments: {} }, { headers: { authorization } });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    assert.equal(json.error.code, -32001);
    assert.equal(json.error.message, said);
  }
});

await t('whats_new tells the model not to guess the year (the instructions are at their 300 word cap)', async () => {
  const { deps } = setup();
  const list = (await call(deps, 'tools/list')).json.result.tools;
  assert.match(list.find((x) => x.name === 'whats_new').description, /Its first line gives today's date with the year: do not guess the year\./);
});

console.log(`${n} tests passed`);
