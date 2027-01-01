// Daily backup (audit item 81; docs/OPERATIONS.md "Alerts, backups and retention"). Run by the hourly ops cron at 03:15 UTC
// (opsHourly in ops-alerts.mjs) into a second private R2 bucket, binding BACKUPS (bucket gradharbour-backups):
// - d1/<YYYY-MM-DD>.ndjson.gz: every database table as gzipped NDJSON. Line 1 describes the file; then one line per row,
//   {"t": table, "r": row}. Short-lived sign-in and rate-limit rows are left out (BACKUP_SKIP_TABLES). Kept 30 days.
// - files/<key>: a copy of every object in the uploads bucket (CVs, Word copies, confirmation screenshots). An object is
//   copied again when it changes. When it is deleted from the uploads bucket (a CV replaced, a customer deleted), its copy
//   is deleted 30 days later, so backups never keep erased data for more than 30 days.
// Without the BACKUPS binding the run is recorded as skipped and the self-check raises a red alert. Nothing is ever read
// back from the backup bucket by the site: restoring is a manual step (docs/OPERATIONS.md).
// The Free plan gives a scheduled run 50 database calls, and the hour's other jobs need some of them (QA 23 Dec 2026, A1): pages of
// many tables are read as one batch, the notes about the files are written as one batch, and the export stops with the name
// BackupTooLarge at BACKUP_CALLS, so the failure can still be recorded and alerted (server/check-free-plan-limits.mjs).
const BACKUP_KEEP_DAYS = 30;
const BACKUP_PAGE_ROWS = 500;
const BACKUP_FILES_PER_RUN = 300;
const BACKUP_REMOVALS_PER_RUN = 300; // with the copies (a read and a write each) under the 1,000 bucket calls a run may make
const BACKUP_CALLS = 24; // batches of pages, at most
const BACKUP_BYTES_PER_CALL = 10000000; // held in memory at once; the size of a row is a guess until its table has been read
const BACKUP_ROWS_PER_CALL = 10000;
const BACKUP_ROW_BYTES = 2000;
// job_finds: found again at any time (Operations > Jobs found > Requests > Read every employer again), and it can be the largest table of all.
// job_fits: which of those jobs suit whom. It points at job_finds and is worked out again; the roles made from it are in matches.
// window_looks: addresses of two browsers, gone after a minute.
// app_wishes: what somebody said to the app, with a customer's text. It is gone when the answer was read, so no copy of it stays either.
// role_adverts: the texts of adverts. They are long, belong to other people, and the tool can send them again.
const BACKUP_SKIP_TABLES = new Set(['account_sessions', 'account_login_attempts', 'account_email_codes', 'job_mailbox_states', 'signup_rate_limits', 'd1_migrations', 'job_finds', 'job_fits', 'role_adverts', 'window_looks', 'app_wishes']);

// A row as JSON: binary values (none today) become {"$base64": ...} so no byte is lost.
function backupValue(_key, value) {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return { $base64: btoa(text) };
  }
  return value;
}

async function backupDatabase(env, at) {
  const db = env.DB;
  const tables = (await all(stmt(db, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")))
    .map((row) => row.name).filter((name) => /^[A-Za-z0-9_]+$/.test(name) && !name.startsWith('sqlite_') && !name.startsWith('_cf_') && !BACKUP_SKIP_TABLES.has(name));
  const gzip = new CompressionStream('gzip');
  const writer = gzip.writable.getWriter();
  const packed = new Response(gzip.readable).arrayBuffer();
  packed.catch(() => {}); // a stopped export is reported once, by the error thrown below
  const encoder = new TextEncoder();
  const counts = Object.fromEntries(tables.map((table) => [table, 0]));
  // Count first, so the pages of every table can be planned. Each table gets one page more than its rows fill, for rows added meanwhile.
  const totals = await batch(db, tables.map((table) => stmt(db, `SELECT COUNT(*) AS n FROM "${table}"`)));
  const pages = tables.flatMap((table, index) => {
    const full = Math.floor(totals[index].results[0].n / BACKUP_PAGE_ROWS);
    return Array.from({ length: full + 1 }, (_, page) => ({ table, offset: page * BACKUP_PAGE_ROWS,
      rows: page < full ? BACKUP_PAGE_ROWS : totals[index].results[0].n % BACKUP_PAGE_ROWS }));
  });
  const rowBytes = {};
  try {
    await writer.write(encoder.encode(JSON.stringify({ backup: 'gradharbour-d1', version: 1, at, tables }) + '\n'));
    for (let next = 0, used = 0; next < pages.length; used += 1) {
      if (used >= BACKUP_CALLS) throw Object.assign(new Error('The database needs more calls than one run may make'), { name: 'BackupTooLarge' });
      const group = [];
      let bytes = 0;
      let rows = 0;
      for (; next < pages.length; next += 1) {
        const size = pages[next].rows * (rowBytes[pages[next].table] || BACKUP_ROW_BYTES);
        if (group.length && (bytes + size > BACKUP_BYTES_PER_CALL || rows + pages[next].rows > BACKUP_ROWS_PER_CALL)) break;
        group.push(pages[next]);
        bytes += size;
        rows += pages[next].rows;
      }
      const results = await batch(db, group.map(({ table, offset }) => stmt(db, `SELECT * FROM "${table}" LIMIT ? OFFSET ?`, BACKUP_PAGE_ROWS, offset)));
      for (const [index, { table }] of group.entries()) {
        const page = results[index].results;
        if (!page.length) continue;
        const text = page.map((row) => JSON.stringify({ t: table, r: row }, backupValue)).join('\n') + '\n';
        await writer.write(encoder.encode(text));
        counts[table] += page.length;
        rowBytes[table] = text.length / page.length;
      }
    }
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch(() => {});
    throw error;
  }
  const bytes = await packed;
  const rows = Object.values(counts).reduce((sum, n) => sum + n, 0);
  await env.BACKUPS.put('d1/' + at.slice(0, 10) + '.ndjson.gz', bytes, { httpMetadata: { contentType: 'application/gzip' },
    customMetadata: { at, tables: String(tables.length), rows: String(rows) } });
  return { tables: tables.length, rows, bytes: bytes.byteLength };
}

// Everything under a prefix of a bucket, page by page.
async function backupList(bucket, options = {}) {
  const objects = [];
  let cursor;
  do {
    const page = await bucket.list({ ...options, limit: 1000, ...(cursor ? { cursor } : {}) });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

async function backupFiles(env, at) {
  const db = env.DB;
  const source = new Map((await backupList(env.BUCKET)).map((object) => [object.key, object]));
  const known = new Map((await all(stmt(db, 'SELECT key, etag, gone_at AS goneAt FROM ops_backup_files'))).map((row) => [row.key, row]));
  const copies = [];
  const back = [];
  let waiting = 0;
  let failed = null;
  for (const [key, object] of source) {
    const row = known.get(key);
    if (row && row.etag === object.etag) {
      if (row.goneAt) back.push(key);
      continue;
    }
    if (copies.length >= BACKUP_FILES_PER_RUN) { waiting += 1; continue; }
    // A file that can not be copied is tried again tomorrow. The others are still copied and noted; the run then ends as failed.
    try {
      const body = await env.BUCKET.get(key);
      if (!body) continue;
      await env.BACKUPS.put('files/' + key, await body.arrayBuffer(), { httpMetadata: body.httpMetadata, customMetadata: { sourceEtag: object.etag } });
      copies.push({ key, etag: object.etag, size: object.size || 0 });
    } catch (error) {
      failed ||= error;
    }
  }
  const gone = [...known.values()].filter((row) => !source.has(row.key) && !row.goneAt).map((row) => row.key);
  const cutoff = new Date(Date.parse(at) - BACKUP_KEEP_DAYS * 86400000).toISOString();
  const named = 'key IN (SELECT value FROM json_each(?))';
  const [, , , ended] = await batch(db, [
    stmt(db, `INSERT INTO ops_backup_files (key, etag, size, copied_at, gone_at)
      SELECT json_extract(value, '$.key'), json_extract(value, '$.etag'), json_extract(value, '$.size'), ?1, NULL FROM json_each(?2) WHERE true
      ON CONFLICT(key) DO UPDATE SET etag = excluded.etag, size = excluded.size, copied_at = excluded.copied_at, gone_at = NULL`, at, JSON.stringify(copies)),
    stmt(db, 'UPDATE ops_backup_files SET gone_at = NULL WHERE ' + named, JSON.stringify(back)),
    stmt(db, 'UPDATE ops_backup_files SET gone_at = ? WHERE gone_at IS NULL AND ' + named, at, JSON.stringify(gone)),
    stmt(db, 'SELECT key FROM ops_backup_files WHERE gone_at IS NOT NULL AND gone_at < ? LIMIT ?', cutoff, BACKUP_REMOVALS_PER_RUN),
  ]);
  const removed = [];
  for (const { key } of ended.results) {
    try {
      await env.BACKUPS.delete('files/' + key);
      removed.push(key);
    } catch (error) {
      failed ||= error;
    }
  }
  if (removed.length) await run(stmt(db, 'DELETE FROM ops_backup_files WHERE gone_at IS NOT NULL AND ' + named, JSON.stringify(removed)));
  if (failed) throw failed;
  return { copied: copies.length, waiting, gone: gone.length, removed: removed.length, total: source.size };
}

// Database exports older than 30 days.
async function backupPurgeExports(env, at) {
  const cutoff = new Date(Date.parse(at) - BACKUP_KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  const old = (await backupList(env.BACKUPS, { prefix: 'd1/' })).map((object) => object.key)
    .filter((key) => /^d1\/\d{4}-\d\d-\d\d\.ndjson\.gz$/.test(key) && key.slice(3, 13) < cutoff);
  for (const key of old) await env.BACKUPS.delete(key);
  return old.length;
}

async function backupRun(env, at = now()) {
  if (!env.BACKUPS) return { status: 'skipped', detail: { reason: 'The BACKUPS bucket binding is missing.' } };
  // A database export that fails does not hold back the copies of the files; the run still ends as failed.
  let failed = null;
  const database = await backupDatabase(env, at).catch((error) => { failed = error; });
  const files = env.BUCKET ? await backupFiles(env, at) : null;
  if (failed) throw failed;
  const oldExports = await backupPurgeExports(env, at);
  return { detail: { database, files, oldExports } };
}
