// Tests for the guide's words: every topic a client's Claude can read.
// Run: node --no-warnings lib/connector/guide.test.mjs
//
// No database and no network. Checks each project's topics for the four fields,
// a unique slug, a body of 120 to 350 words, no long dashes, and none of the
// words that must never reach a client (an old shop name, the studio's own
// working words, the names of its tools).
import './test-hooks.mjs';
import assert from 'node:assert/strict';

const { GUIDE, ARTINIAN_PROJECT, topicsFor } = await import('./guide.ts');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const BANNED = ['Caveman', 'lane', 'worktree', 'Supabase', 'localhost'];
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

await t('the Artinian project has its topics, between 8 and 14', async () => {
  const topics = topicsFor(ARTINIAN_PROJECT);
  assert.ok(topics.length >= 8 && topics.length <= 14, `${topics.length} topics`);
});

await t('an unknown project still has no guide', async () => {
  assert.deepEqual(topicsFor('00000000-0000-4000-8000-000000000000'), []);
  assert.deepEqual(topicsFor('constructor'), []);
});

for (const [project, topics] of Object.entries(GUIDE)) {
  await t(`${project}: every topic has slug, title, summary and body as text`, async () => {
    for (const x of topics) {
      for (const k of ['slug', 'title', 'summary', 'body']) {
        assert.equal(typeof x[k], 'string', `${x.slug}.${k}`);
        assert.ok(x[k].trim().length > 0, `${x.slug}.${k} is empty`);
      }
      assert.match(x.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/, `slug ${x.slug}`);
    }
  });

  await t(`${project}: slugs and titles are unique`, async () => {
    const slugs = topics.map((x) => x.slug);
    assert.equal(new Set(slugs).size, slugs.length, slugs.join(', '));
    const titles = topics.map((x) => x.title.toLowerCase());
    assert.equal(new Set(titles).size, titles.length);
  });

  await t(`${project}: every body is 120 to 350 words`, async () => {
    for (const x of topics) {
      const w = words(x.body);
      assert.ok(w >= 120 && w <= 350, `${x.slug}: ${w} words`);
    }
  });

  await t(`${project}: no en or em dash anywhere`, async () => {
    for (const x of topics) {
      for (const k of ['slug', 'title', 'summary', 'body']) {
        assert.ok(!/[\u2013\u2014]/.test(x[k]), `${x.slug}.${k} has a long dash`);
      }
    }
  });

  await t(`${project}: none of the banned words`, async () => {
    for (const x of topics) {
      const all = `${x.slug} ${x.title} ${x.summary} ${x.body}`;
      for (const b of BANNED) {
        assert.ok(!new RegExp(`\\b${b}\\b`, 'i').test(all), `${x.slug} says ${b}`);
      }
    }
  });

  await t(`${project}: no web address but the public shop, no file path`, async () => {
    for (const x of topics) {
      const all = `${x.summary} ${x.body}`;
      assert.ok(!/https?:\/\//i.test(all), `${x.slug} has a link`);
      assert.ok(!/\b[\w-]+\.(php|ts|js|mjs|json|py|sql|md)\b/i.test(all), `${x.slug} names a file`);
      for (const m of all.match(/\b[\w-]+(\.[\w-]+)+\.?(com|net|org|io)\b/gi) ?? []) {
        assert.equal(m.toLowerCase(), 'artinianco.com', `${x.slug} names ${m}`);
      }
    }
  });

  await t(`${project}: every summary is one sentence`, async () => {
    for (const x of topics) {
      const ends = x.summary.trim().match(/[.!?](\s|$)/g) ?? [];
      assert.ok(ends.length <= 2 && /[.!?]$/.test(x.summary.trim()), `${x.slug}: ${x.summary}`);
    }
  });
}

console.log(`${n} passed`);
