// Tests for scripts/shots-residue.mjs. Run: node --no-warnings scripts/shots-residue.test.mjs
// A stubbed storage client stands in for the shots bucket: no network, no key.
import assert from 'node:assert/strict';
import { orphanShotFolders } from './shots-residue.mjs';

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const LIVE = '11111111-1111-4111-8111-111111111111';
const GONE_A = '78f32b03-417d-4f1e-a896-50f11fbc2b91';
const GONE_B = 'f9591ec8-d0ae-44e0-90fd-5ba1b717e31d';

// A bucket as a flat list of object paths; list() answers the way supabase-js
// does: one entry per name at that level, folders with id null.
function stubStorage(paths, { failOn = null, calls = [] } = {}) {
  return {
    calls,
    from(bucket) {
      return {
        async list(prefix, { limit = 100, offset = 0 } = {}) {
          calls.push({ bucket, prefix, limit, offset });
          if (failOn !== null && prefix === failOn) return { data: null, error: { message: 'boom' } };
          const base = prefix ? prefix + '/' : '';
          const seen = new Map();
          for (const p of paths) {
            if (!p.startsWith(base)) continue;
            const rest = p.slice(base.length);
            const [head, ...tail] = rest.split('/');
            if (!seen.has(head)) seen.set(head, tail.length ? { name: head, id: null } : { name: head, id: 'obj-' + p });
          }
          return { data: [...seen.values()].slice(offset, offset + limit), error: null };
        },
      };
    },
  };
}

await t('clean bucket: every folder has a live project', async () => {
  const s = stubStorage([`${LIVE}/a.png`, `${LIVE}/files/b.png`]);
  assert.deepEqual(await orphanShotFolders(s, [LIVE]), []);
});

await t('the 2026-12-18 shape: two gone folders, four files, nested one included', async () => {
  const s = stubStorage([
    `${LIVE}/keep.png`,
    `${GONE_A}/connector-held.png`,
    `${GONE_A}/connector-shown.png`,
    `${GONE_A}/files/connector-ok.png`,
    `${GONE_B}/connector-foreign.png`,
  ]);
  const got = await orphanShotFolders(s, [LIVE]);
  assert.deepEqual(got.map((o) => o.folder), [GONE_A, GONE_B]);
  assert.deepEqual(got[0].files.sort(), [
    `${GONE_A}/connector-held.png`,
    `${GONE_A}/connector-shown.png`,
    `${GONE_A}/files/connector-ok.png`,
  ]);
  assert.deepEqual(got[1].files, [`${GONE_B}/connector-foreign.png`]);
});

await t('a gone folder with no files is still named', async () => {
  // A folder only exists in storage through an object, so model it with the placeholder.
  const s = stubStorage([`${GONE_A}/.emptyFolderPlaceholder`]);
  const got = await orphanShotFolders(s, []);
  assert.equal(got.length, 1);
  assert.equal(got[0].folder, GONE_A);
});

await t('a picture at the bucket root is residue; the root placeholder is not', async () => {
  const s = stubStorage(['stray.png', '.emptyFolderPlaceholder', `${LIVE}/a.png`]);
  assert.deepEqual(await orphanShotFolders(s, [LIVE]), [{ folder: null, files: ['stray.png'] }]);
});

await t('only the shots bucket is read, and only by list', async () => {
  const calls = [];
  const s = stubStorage([`${GONE_B}/x.png`], { calls });
  await orphanShotFolders(s, []);
  assert.ok(calls.length > 0);
  assert.ok(calls.every((c) => c.bucket === 'shots'));
});

await t('pages past the first thousand entries', async () => {
  const many = Array.from({ length: 1001 }, (_, i) => `live-${i}/a.png`);
  const s = stubStorage([...many, `${GONE_A}/late.png`]);
  const live = Array.from({ length: 1001 }, (_, i) => `live-${i}`);
  const got = await orphanShotFolders(s, live);
  assert.deepEqual(got.map((o) => o.folder), [GONE_A]);
});

await t('a storage error fails loudly instead of reading as clean', async () => {
  const s = stubStorage([`${LIVE}/a.png`], { failOn: '' });
  await assert.rejects(() => orphanShotFolders(s, [LIVE]), /could not list shots/);
});

console.log(`${n} tests passed`);
