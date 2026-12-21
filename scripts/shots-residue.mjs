/**
 * Storage residue: shots folders whose project no longer exists.
 *
 * The shots bucket keeps one top folder per project id. A verifier that dies
 * before its teardown can delete its project rows yet leave the pictures, and a
 * residue check that reads only database rows calls that clean (row X43,
 * 2026-12-18: four 70 byte test pictures under two deleted test projects).
 *
 * Read only. Takes a storage client shaped like supabase-js
 * (`storage.from(bucket).list(prefix, { limit, offset })`) so it can be tested
 * with a stub, and the set of project ids that still exist.
 *
 * Returns [{ folder, files: [path, ...] }]. A file sitting at the bucket root,
 * outside any project folder, is reported as its own entry with folder null.
 */

const PAGE = 1000;

async function listAll(storage, bucket, prefix) {
  const out = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await storage.from(bucket).list(prefix, { limit: PAGE, offset });
    if (error) throw new Error(`could not list ${bucket}/${prefix}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

// supabase-js lists a folder as an entry with id null.
const isFolder = (o) => o.id === null || o.id === undefined;

async function filesUnder(storage, bucket, prefix) {
  const files = [];
  for (const o of await listAll(storage, bucket, prefix)) {
    const full = `${prefix}/${o.name}`;
    if (isFolder(o)) files.push(...(await filesUnder(storage, bucket, full)));
    else files.push(full);
  }
  return files;
}

export async function orphanShotFolders(storage, liveProjectIds, bucket = 'shots') {
  const live = new Set(liveProjectIds);
  const orphans = [];
  for (const o of await listAll(storage, bucket, '')) {
    if (!isFolder(o)) {
      // Supabase's empty-folder placeholder is not a picture.
      if (o.name !== '.emptyFolderPlaceholder') orphans.push({ folder: null, files: [o.name] });
      continue;
    }
    if (live.has(o.name)) continue;
    orphans.push({ folder: o.name, files: await filesUnder(storage, bucket, o.name) });
  }
  return orphans;
}
