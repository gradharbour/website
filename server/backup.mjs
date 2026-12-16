// Daily backup (audit item 81; docs/OPERATIONS.md "Alerts, backups and retention"). Run by the hourly ops cron at 03:15 UTC
// (opsHourly in ops-alerts.mjs) into a second private R2 bucket, binding BACKUPS (bucket gradharbour-backups):
// - d1/<YYYY-MM-DD>.ndjson.gz: every database table as gzipped NDJSON. Line 1 describes the file; then one line per row,
//   {"t": table, "r": row}. Short-lived sign-in and rate-limit rows are left out (BACKUP_SKIP_TABLES). Kept 30 days.
// - files/<key>: a copy of every object in the uploads bucket (CVs, Word copies, confirmation screenshots). An object is
//   copied again when it changes. When it is deleted from the uploads bucket (a CV replaced, a customer deleted), its copy
//   is deleted 30 days later, so backups never keep erased data for more than 30 days.
// Without the BACKUPS binding the run is recorded as skipped and the self-check raises a red alert. Nothing is ever read
// back from the backup bucket by the site: restoring is a manual step (docs/OPERATIONS.md).
const BACKUP_KEEP_DAYS = 30;
const BACKUP_PAGE_ROWS = 500;
const BACKUP_FILES_PER_RUN = 300;
const BACKUP_SKIP_TABLES = new Set(['account_sessions', 'account_login_attempts', 'account_email_codes', 'job_mailbox_states', 'signup_rate_limits', 'd1_migrations']);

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
  const encoder = new TextEncoder();
  const counts = {};
  try {
    await writer.write(encoder.encode(JSON.stringify({ backup: 'gradharbour-d1', version: 1, at, tables }) + '\n'));
    for (const table of tables) {
      counts[table] = 0;
      for (let offset = 0; ; offset += BACKUP_PAGE_ROWS) {
        const page = await all(stmt(db, `SELECT * FROM "${table}" LIMIT ? OFFSET ?`, BACKUP_PAGE_ROWS, offset));
        if (page.length) await writer.write(encoder.encode(page.map((row) => JSON.stringify({ t: table, r: row }, backupValue)).join('\n') + '\n'));
        counts[table] += page.length;
        if (page.length < BACKUP_PAGE_ROWS) break;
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
  let copied = 0;
  let waiting = 0;
  for (const [key, object] of source) {
    const row = known.get(key);
    if (row && row.etag === object.etag) {
      if (row.goneAt) await run(stmt(db, 'UPDATE ops_backup_files SET gone_at = NULL WHERE key = ?', key));
      continue;
    }
    if (copied >= BACKUP_FILES_PER_RUN) { waiting += 1; continue; }
    const body = await env.BUCKET.get(key);
    if (!body) continue;
    await env.BACKUPS.put('files/' + key, await body.arrayBuffer(), { httpMetadata: body.httpMetadata, customMetadata: { sourceEtag: object.etag } });
    await run(stmt(db, `INSERT INTO ops_backup_files (key, etag, size, copied_at, gone_at) VALUES (?, ?, ?, ?, NULL)
      ON CONFLICT(key) DO UPDATE SET etag = excluded.etag, size = excluded.size, copied_at = excluded.copied_at, gone_at = NULL`,
    key, object.etag, object.size || 0, at));
    copied += 1;
  }
  const gone = [...known.values()].filter((row) => !source.has(row.key) && !row.goneAt).map((row) => row.key);
  for (const key of gone) await run(stmt(db, 'UPDATE ops_backup_files SET gone_at = ? WHERE key = ? AND gone_at IS NULL', at, key));
  const cutoff = new Date(Date.parse(at) - BACKUP_KEEP_DAYS * 86400000).toISOString();
  let removed = 0;
  for (const { key } of await all(stmt(db, 'SELECT key FROM ops_backup_files WHERE gone_at IS NOT NULL AND gone_at < ? LIMIT 500', cutoff))) {
    await env.BACKUPS.delete('files/' + key);
    await run(stmt(db, 'DELETE FROM ops_backup_files WHERE key = ? AND gone_at IS NOT NULL', key));
    removed += 1;
  }
  return { copied, waiting, gone: gone.length, removed, total: source.size };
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
  const database = await backupDatabase(env, at);
  const files = env.BUCKET ? await backupFiles(env, at) : null;
  const oldExports = await backupPurgeExports(env, at);
  return { detail: { database, files, oldExports } };
}
