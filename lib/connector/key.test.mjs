// Tests for lib/connector/key.ts. Run: node --no-warnings lib/connector/key.test.mjs
// No database and no network: the signing secret is a throwaway set below.
import './test-hooks.mjs';
import assert from 'node:assert/strict';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-service-key';
delete process.env.CONNECTOR_KEY_SECRET;
delete process.env.MAIL_KEY_SECRET;

const { signConnectorKey, readConnectorKey } = await import('./key.ts');
const { signMailKey, readMailKey } = await import('../auth/mail-key.ts');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };

const PERSON = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const NOW = Date.parse('2026-12-18T20:00:00Z');

t('round trip: person, project, issued and end come back', () => {
  const k = signConnectorKey(PERSON, PROJECT, 30, NOW);
  assert.ok(k.startsWith('pwk_'));
  const r = readConnectorKey(k, NOW + 1000);
  assert.deepEqual(r, { userId: PERSON, projectId: PROJECT, issued: NOW / 1000, expires: NOW / 1000 + 30 * 86400 });
});

t('forged: a changed signature or a changed body is refused', () => {
  const k = signConnectorKey(PERSON, PROJECT, 30, NOW);
  const [body, sig] = k.slice(4).split('.');
  const flip = (s) => s.slice(0, -1) + (s.endsWith('A') ? 'B' : 'A');
  assert.equal(readConnectorKey(`pwk_${body}.${flip(sig)}`, NOW), null);
  const other = Buffer.from(JSON.stringify({ u: PERSON, p: '33333333-3333-4333-8333-333333333333', i: NOW / 1000, e: NOW / 1000 + 86400 })).toString('base64url');
  assert.equal(readConnectorKey(`pwk_${other}.${sig}`, NOW), null);
});

t('cut: a key with pieces missing is refused', () => {
  const k = signConnectorKey(PERSON, PROJECT, 30, NOW);
  assert.equal(readConnectorKey(k.slice(0, -5), NOW), null);
  assert.equal(readConnectorKey(k.split('.')[0], NOW), null);
  assert.equal(readConnectorKey(k + '.extra', NOW), null);
  assert.equal(readConnectorKey('pwk_', NOW), null);
  assert.equal(readConnectorKey('', NOW), null);
  assert.equal(readConnectorKey(null, NOW), null);
  assert.equal(readConnectorKey('pwk_' + 'a'.repeat(700), NOW), null);
});

t('past its end: refused at the end second and after', () => {
  const k = signConnectorKey(PERSON, PROJECT, 1, NOW);
  assert.ok(readConnectorKey(k, NOW + 86399 * 1000));
  assert.equal(readConnectorKey(k, NOW + 86400 * 1000), null);
  assert.equal(readConnectorKey(k, NOW + 400 * 86400 * 1000), null);
});

t('a mail key offered as a connector key is refused', () => {
  const mail = signMailKey(PERSON, 8, NOW);
  assert.ok(readMailKey(mail, NOW));
  assert.equal(readConnectorKey(mail, NOW), null);
  assert.equal(readConnectorKey('pwk_' + mail, NOW), null);
});

t('a connector key offered to readMailKey is refused', () => {
  const k = signConnectorKey(PERSON, PROJECT, 30, NOW);
  assert.equal(readMailKey(k, NOW), null);
  assert.equal(readMailKey(k.slice(4), NOW), null);
});

t('even with one secret set for both, the two kinds do not cross', () => {
  process.env.MAIL_KEY_SECRET = 'same-secret-for-both';
  process.env.CONNECTOR_KEY_SECRET = 'same-secret-for-both';
  const k = signConnectorKey(PERSON, PROJECT, 30, NOW);
  const mail = signMailKey(PERSON, 8, NOW);
  assert.ok(readConnectorKey(k, NOW));
  assert.equal(readMailKey(k.slice(4), NOW), null);
  assert.equal(readConnectorKey('pwk_' + mail, NOW), null);
  delete process.env.MAIL_KEY_SECRET;
  delete process.env.CONNECTOR_KEY_SECRET;
});

t('a key signed under another secret is refused', () => {
  const k = signConnectorKey(PERSON, PROJECT, 30, NOW);
  process.env.CONNECTOR_KEY_SECRET = 'a-different-secret';
  assert.equal(readConnectorKey(k, NOW), null);
  delete process.env.CONNECTOR_KEY_SECRET;
  assert.ok(readConnectorKey(k, NOW));
});

t('minting: days 1 to 366 only, and ids must be ids', () => {
  assert.throws(() => signConnectorKey(PERSON, PROJECT, 0, NOW));
  assert.throws(() => signConnectorKey(PERSON, PROJECT, 367, NOW));
  assert.throws(() => signConnectorKey(PERSON, PROJECT, Number.NaN, NOW));
  assert.throws(() => signConnectorKey('someone', PROJECT, 30, NOW));
  assert.throws(() => signConnectorKey(PERSON, 'a project', 30, NOW));
  assert.ok(readConnectorKey(signConnectorKey(PERSON, PROJECT, 366, NOW), NOW));
  assert.ok(signConnectorKey(PERSON, PROJECT, 366, NOW).length < 600);
});

// The script's copy of the signing lines, read by the app's reader. Importing the
// script runs nothing: its main block only runs when it is the file node started.
const { mintConnectorKey } = await import('../../scripts/connector-key.mjs');
t('scripts/connector-key.mjs mints what lib/connector/key.ts reads (no drift)', () => {
  const k = mintConnectorKey(PERSON, PROJECT, 30, NOW / 1000);
  assert.deepEqual(readConnectorKey(k, NOW), { userId: PERSON, projectId: PROJECT, issued: NOW / 1000, expires: NOW / 1000 + 30 * 86400 });
  assert.equal(k, signConnectorKey(PERSON, PROJECT, 30, NOW));
});

console.log(`${n} tests passed`);
