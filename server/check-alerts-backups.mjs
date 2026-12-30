import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Alerts and backups (audit section 7, items 80 and 81): the hourly self-check records problems as alerts and emails the
// owners at most once a day per problem (Resend, else the Gmail bridge); /api/health is public for an uptime monitor and
// holds no data; owners see the alerts; the daily backup exports every table and mirrors the CV files into the BACKUPS
// bucket, keeps 30 days, skips safely without the binding and alerts when it fails. Synthetic data only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };

// An R2 bucket in memory: put, get, delete and a paged list with etags.
function bucket() {
  const objects = new Map();
  let version = 0;
  const store = {
    objects,
    failPut: false,
    async put(key, value, options = {}) {
      if (store.failPut) throw new Error('R2 put failed');
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
      objects.set(key, { bytes, etag: 'e' + (++version), httpMetadata: options.httpMetadata || {}, customMetadata: options.customMetadata || {} });
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) return null;
      return { body: new Response(object.bytes).body, httpMetadata: object.httpMetadata, arrayBuffer: async () => object.bytes.slice().buffer };
    },
    async delete(key) { objects.delete(key); },
    async list({ prefix = '', limit = 1000, cursor } = {}) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = keys.slice(start, start + Math.min(limit, 2));
      return { objects: page.map((key) => ({ key, etag: objects.get(key).etag, size: objects.get(key).bytes.length })),
        truncated: start + page.length < keys.length, cursor: String(start + page.length) };
    },
  };
  return store;
}
const BUCKET = bucket();
const origin = 'https://gradharbour.example';
const env = { DB, BUCKET, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com, second.owner@example.com',
  GRADHARBOUR_RESEND_KEY: 're_' + 'k'.repeat(30), GRADHARBOUR_ACCOUNT_ORIGIN: origin };
const owner = { 'oai-authenticated-user-id': 'alerts-owner', 'oai-authenticated-user-email': 'owner@example.com' };
const customer = { 'oai-authenticated-user-id': 'alerts-customer', 'oai-authenticated-user-email': 'roisin.customer@example.com' };
const rows = (query, ...args) => sql.prepare(query).all(...args);
const count = (query, ...args) => rows(query, ...args)[0].n;
const ins = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
  .run(...Object.values(row));
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();

async function request(path, { method = 'GET', headers = {}, useEnv = env } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { origin, 'cf-connecting-ip': '203.0.113.9', ...headers } }), useEnv);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return text ? JSON.parse(text) : null;
}
// The 5-minute job is not run here: its heartbeat (automations.mjs) is stamped as if it had just run, unless a check says not.
let tickRunning = true;
async function cron(at, useEnv = env, expression = '15 * * * *') {
  if (tickRunning) sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES ('tick_done', ?1, ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(new Date(at).toISOString());
  const waits = [];
  await worker.scheduled({ cron: expression, scheduledTime: at }, useEnv, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
}

// Resend is mocked: record every email; answer with resendStatus.
const realFetch = globalThis.fetch;
const sent = [];
let resendStatus = 200;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url === 'https://api.resend.com/emails') {
    sent.push({ headers: init.headers, body: JSON.parse(init.body) });
    return new Response(resendStatus === 200 ? '{"id":"email-1"}' : '{"message":"refused"}', { status: resendStatus });
  }
  return realFetch(input, init);
};
const quiet = [];
const realError = console.error;
const realWarn = console.warn;
console.error = (...args) => quiet.push(args.join(' '));
console.warn = (...args) => quiet.push(args.join(' '));

// The cron trigger and the bucket binding are in wrangler.jsonc.
const wrangler = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
assert(wrangler.includes('"15 * * * *"'), 'the hourly ops cron is set');
assert.match(wrangler, /"binding":\s*"BACKUPS",\s*"bucket_name":\s*"gradharbour-backups"/, 'the BACKUPS binding names gradharbour-backups');

// ---------- Item 80: /api/health for an outside uptime monitor ----------
let health = await call('/api/health');
assert.deepEqual(Object.keys(health).sort(), ['checkedAt', 'database', 'selfCheck', 'status'], 'only states, never data');
assert.equal(health.status, 'ok');
assert.equal(health.selfCheck, 'pending', 'no self-check yet after a deploy');
assert.equal((await request('/api/health', { method: 'HEAD' })).status, 200);
assert.equal((await request('/api/health', { method: 'POST' })).status, 405);
const deadDb = { prepare() { throw new Error('D1 down'); }, batch() { throw new Error('D1 down'); } };
let down = await request('/api/health', { useEnv: { ...env, DB: deadDb } });
assert.equal(down.status, 503);
assert.deepEqual(await down.json().then(({ status, database }) => ({ status, database })), { status: 'down', database: 'down' });
ins('ops_runs', { id: 'check-late', job: 'self-check', status: 'ok', started_at: iso(Date.now() - 3 * HOUR), finished_at: iso(Date.now() - 3 * HOUR) });
down = await request('/api/health');
assert.equal(down.status, 503, 'a stopped cron shows as down');
assert.equal((await down.json()).selfCheck, 'late');
ins('ops_runs', { id: 'check-now', job: 'self-check', status: 'ok', started_at: iso(Date.now() - 50 * 60000), finished_at: iso(Date.now() - 50 * 60000) });
health = await call('/api/health');
assert.equal(health.selfCheck, 'ok');
sql.exec("DELETE FROM ops_runs WHERE id IN ('check-late', 'check-now')");
// QA 17 Dec 2026 (H11): with no self-check at all, "pending" lasts only the first 2.5 hours after the monitor first saw the
// site. After that the hourly cron has never run: 503 "late", in the same shape.
assert.ok(sql.prepare("SELECT 1 FROM automation_state WHERE key = 'ops-health-first-seen'").get(), 'the first answer notes when the site was first seen');
sql.prepare("UPDATE automation_state SET value = ?1, updated_at = ?1 WHERE key = 'ops-health-first-seen'").run(iso(Date.now() - 3 * HOUR));
down = await request('/api/health');
assert.equal(down.status, 503, 'a self-check that never ran shows as down');
const never = await down.json();
assert.deepEqual(Object.keys(never).sort(), ['checkedAt', 'database', 'selfCheck', 'status']);
assert.deepEqual([never.status, never.database, never.selfCheck], ['down', 'ok', 'late']);
sql.exec("DELETE FROM automation_state WHERE key = 'ops-health-first-seen'");
console.log('PASS 80: /api/health answers for an uptime monitor without data');

// ---------- Item 81 + 80: without the BACKUPS binding the backup is skipped, a red alert opens and the owners get one email ----------
await call('/api/account', { method: 'POST', headers: customer });
ins('candidate_profiles', { candidate_id: 'alerts-customer', name: 'Roisin Customer', location: 'Cork', education_level: 'Masters', target_roles: 'Analyst',
  skills: 'SQL', employment_preferences: 'Full time', updated_at: iso(Date.now()) });
await BUCKET.put('cv/alerts-customer/one.pdf', new Uint8Array([37, 80, 68, 70]));
await BUCKET.put('cv/alerts-customer/two.pdf', new Uint8Array([37, 80, 68, 71]));
await BUCKET.put('applydesk-proof/alerts-customer.png', new Uint8Array([1, 2, 3]));

const dayOne = new Date(); dayOne.setUTCHours(3, 15, 0, 0);
const t0 = dayOne.getTime() - 2 * DAY; // 03:15 UTC two days ago
await cron(t0);
const skipped = rows("SELECT status, detail FROM ops_runs WHERE job = 'backup'");
assert.equal(skipped.length, 1);
assert.equal(skipped[0].status, 'skipped', 'no binding: the run is recorded as skipped, not failed');
let open = rows('SELECT key, level, title, emailed_at AS emailedAt FROM ops_alerts WHERE resolved_at IS NULL');
const backupOff = open.find((alert) => alert.key === 'backup:off');
assert(backupOff, 'missing binding is an alert');
assert.equal(backupOff.level, 'red');
assert.equal(sent.length, 1, 'one email for the open alerts');
assert.deepEqual(sent[0].body.to, ['owner@example.com', 'second.owner@example.com']);
assert.match(sent[0].body.subject, /GradHarbour alert: 1 red/);
assert.match(sent[0].body.text, /Daily backups are off/);
assert(!/roisin|@example\.com/i.test(sent[0].body.text), 'the email names no customer');
assert.equal(sent[0].headers['idempotency-key'], 'ops-alert:' + iso(t0), 'Resend never sends the same alert twice');
assert(open.every((alert) => alert.emailedAt === iso(t0)));

// At most one email per problem per day.
await cron(t0 + HOUR);
await cron(t0 + 22 * HOUR);
assert.equal(sent.length, 1, 'no repeat within 23 hours while the problem lasts');
// A new problem the same day is emailed at once, with the open ones.
for (let i = 0; i < 5; i += 1) await request('/api/me/details', { headers: { ...customer, 'cf-ray': 'ray-' + i }, useEnv: { ...env, DB: { prepare(query) {
  if (/candidate_profiles/.test(query)) throw new Error('broken'); return DB.prepare(query); }, batch: DB.batch } } });
await cron(t0 + 22 * HOUR + 30 * 60000);
assert.equal(sent.length, 2, 'a new problem is emailed');
assert.match(sent[1].body.text, /5 server errors in the last 24 hours/);
assert.match(sent[1].body.text, /\/api\/me\/details \(5\)/);
assert.match(sent[1].body.text, /Daily backups are off/, 'the email lists every open alert');
// Next day, the backup is still off: one more email.
await cron(t0 + DAY);
assert.equal(sent.length, 2, 'the same alerts were emailed under 23 hours ago');
await cron(t0 + DAY + 23 * HOUR);
assert.equal(sent.length, 3, 'still open a day later: emailed again');

// Owners see the alerts; customers and visitors can not.
const state = await call('/api/staff/alerts', { headers: owner });
assert(state.alerts.some((alert) => alert.key === 'backup:off' && !alert.resolvedAt));
assert.equal(state.backup.bound, false);
assert.equal(state.mail, 'resend');
assert(state.runs.some((run) => run.job === 'backup' && run.status === 'skipped' && run.label === 'Daily backup'));
assert.equal(state.selfCheckAt, iso(t0 + DAY + 23 * HOUR));
assert.equal((await request('/api/staff/alerts', { headers: customer })).status, 403);
assert.equal((await request('/api/staff/alerts')).status, 401);
assert.equal((await request('/api/staff/alerts', { method: 'DELETE', headers: owner })).status, 405);
const before = sent.length;
const checked = await call('/api/staff/alerts', { method: 'POST', headers: owner });
assert(checked.alerts.length >= 1);
assert.equal(sent.length, before, '"Check now" never emails');
console.log('PASS 80: alerts open, email at most once a day, owners only');

// ---------- Item 81: the daily backup ----------
const BACKUPS = bucket();
const withBackups = { ...env, BACKUPS };
await BACKUPS.put('d1/' + iso(t0 - 40 * DAY).slice(0, 10) + '.ndjson.gz', new Uint8Array([1]));
await BACKUPS.put('d1/' + iso(t0 - 10 * DAY).slice(0, 10) + '.ndjson.gz', new Uint8Array([1]));
const t1 = t0 + 2 * DAY;
await cron(t1, withBackups);
const backupRun = rows("SELECT status, detail FROM ops_runs WHERE job = 'backup' ORDER BY started_at DESC, rowid DESC LIMIT 1")[0];
assert.equal(backupRun.status, 'ok', backupRun.detail);
const detail = JSON.parse(backupRun.detail);
assert.equal(detail.files.copied, 3);
assert.equal(detail.oldExports, 1, 'exports older than 30 days are deleted');
assert(!BACKUPS.objects.has('d1/' + iso(t0 - 40 * DAY).slice(0, 10) + '.ndjson.gz'));
assert(BACKUPS.objects.has('d1/' + iso(t0 - 10 * DAY).slice(0, 10) + '.ndjson.gz'));
// The export: gzipped NDJSON, every table but the short-lived sign-in rows.
const exported = BACKUPS.objects.get('d1/' + iso(t1).slice(0, 10) + '.ndjson.gz');
assert(exported, 'the database export is written');
assert.equal(exported.httpMetadata.contentType, 'application/gzip');
const lines = gunzipSync(exported.bytes).toString('utf8').trim().split('\n').map((line) => JSON.parse(line));
assert.equal(lines[0].backup, 'gradharbour-d1');
assert.equal(lines[0].at, iso(t1));
for (const table of ['candidates', 'candidate_profiles', 'ops_alerts', 'customer_services']) assert(lines[0].tables.includes(table), 'exports ' + table);
for (const table of ['account_sessions', 'account_login_attempts', 'account_email_codes', 'd1_migrations']) assert(!lines[0].tables.includes(table), 'leaves out ' + table);
assert(lines.some((line) => line.t === 'candidate_profiles' && line.r.name === 'Roisin Customer'), 'rows are in the export');
assert.equal(lines.length - 1, detail.database.rows);
assert.equal(Number(exported.customMetadata.rows), detail.database.rows);
// The files: copied once; copied again only when they change.
assert.deepEqual([...BACKUPS.objects.keys()].filter((key) => key.startsWith('files/')).sort(),
  ['files/applydesk-proof/alerts-customer.png', 'files/cv/alerts-customer/one.pdf', 'files/cv/alerts-customer/two.pdf']);
assert.deepEqual([...BACKUPS.objects.get('files/cv/alerts-customer/one.pdf').bytes], [37, 80, 68, 70]);
// The backup is back: the red alert resolves.
assert.equal(count("SELECT COUNT(*) AS n FROM ops_alerts WHERE key = 'backup:off' AND resolved_at IS NULL"), 0, 'the alert resolves when the backup works');

await BUCKET.put('cv/alerts-customer/one.pdf', new Uint8Array([9, 9]));
await BUCKET.delete('cv/alerts-customer/two.pdf');
await cron(t1 + DAY, withBackups);
let files = JSON.parse(rows("SELECT detail FROM ops_runs WHERE job = 'backup' ORDER BY started_at DESC, rowid DESC LIMIT 1")[0].detail).files;
assert.equal(files.copied, 1, 'only the changed file is copied again');
assert.equal(files.gone, 1);
assert.deepEqual([...BACKUPS.objects.get('files/cv/alerts-customer/one.pdf').bytes], [9, 9]);
assert(BACKUPS.objects.has('files/cv/alerts-customer/two.pdf'), 'a deleted file keeps its copy for 30 days');
await cron(t1 + 20 * DAY, withBackups);
assert(BACKUPS.objects.has('files/cv/alerts-customer/two.pdf'));
await cron(t1 + 32 * DAY, withBackups);
assert(!BACKUPS.objects.has('files/cv/alerts-customer/two.pdf'), 'then the copy is deleted');
assert.equal(count("SELECT COUNT(*) AS n FROM ops_backup_files WHERE key = 'cv/alerts-customer/two.pdf'"), 0);
assert(!BACKUPS.objects.has('d1/' + iso(t1).slice(0, 10) + '.ndjson.gz'), 'the first export is gone after 30 days');
assert(BACKUPS.objects.has('d1/' + iso(t1 + 32 * DAY).slice(0, 10) + '.ndjson.gz'));
files = JSON.parse(rows("SELECT detail FROM ops_runs WHERE job = 'backup' ORDER BY started_at DESC, rowid DESC LIMIT 1")[0].detail).files;
assert.equal(files.copied, 0, 'unchanged files are not copied again');

// A failing backup is recorded and alerts the owners.
const sentBefore = sent.length;
BACKUPS.failPut = true;
const t2 = t1 + 33 * DAY;
await cron(t2, withBackups);
assert.equal(rows("SELECT status FROM ops_runs WHERE job = 'backup' ORDER BY started_at DESC, rowid DESC LIMIT 1")[0].status, 'failed');
const failedAlert = rows("SELECT level, title FROM ops_alerts WHERE key = 'job:backup' AND resolved_at IS NULL")[0];
assert(failedAlert, 'a failed backup is an alert');
assert.equal(failedAlert.level, 'red');
assert.equal(failedAlert.title, 'Daily backup failed');
assert.equal(sent.length, sentBefore + 1, 'and is emailed');
assert(quiet.some((line) => line.includes('Daily backup failed: Error')), 'the log names the job, not data');
BACKUPS.failPut = false;
await cron(t2 + DAY, withBackups);
assert.equal(count("SELECT COUNT(*) AS n FROM ops_alerts WHERE key = 'job:backup' AND resolved_at IS NULL"), 0, 'resolved by the next good run');
console.log('PASS 81: daily backup of the database and CV files, kept 30 days');

// ---------- Item 80: a job that stops, a failing daily job, and the email fallbacks ----------
const t3 = t2 + 3 * DAY + 5 * HOUR; // 08:15, three days later: nothing ran at 03:15 since
await cron(t3, withBackups);
assert(rows("SELECT key FROM ops_alerts WHERE resolved_at IS NULL").some((alert) => alert.key === 'late:backup'), 'a job that stopped running is an alert');
// The 08:00 clean-up fails: recorded and alerted, with the old log line kept.
const brokenCleanup = { ...withBackups, DB: { prepare(query) { if (/DELETE FROM public_enquiries/.test(query)) throw new Error('cleanup broke'); return DB.prepare(query); }, batch: DB.batch } };
await cron(t3, brokenCleanup, '0 8 * * *');
assert.equal(rows("SELECT status FROM ops_runs WHERE job = 'cleanup' ORDER BY started_at DESC, rowid DESC LIMIT 1")[0]?.status, 'failed');
await cron(t3 + 10 * 60000, withBackups);
assert(rows("SELECT key FROM ops_alerts WHERE resolved_at IS NULL").some((alert) => alert.key === 'job:cleanup'));
// Resend refuses: the alert goes through the company Gmail bridge queue instead.
resendStatus = 500;
const bridged = { ...withBackups, GRADHARBOUR_BRIDGE_KEY: 'b'.repeat(40) };
sql.exec('UPDATE ops_alerts SET emailed_at = NULL');
const t4 = t3 + HOUR;
await cron(t4, bridged);
const job = rows("SELECT topic, dedupe FROM crm_jobs WHERE dedupe LIKE 'ops-alert:%'").map((row) => ({ ...row }));
assert.deepEqual(job, [{ topic: 'form-alert', dedupe: 'ops-alert:' + iso(t4) }], 'one bridge email job');
assert.equal(count('SELECT COUNT(*) AS n FROM ops_alerts WHERE resolved_at IS NULL AND emailed_at = ?', iso(t4)) > 0, true);
// The bridge writes the email when it claims the job: the alerts open then, to the owners, naming no customer.
sql.prepare("UPDATE crm_jobs SET not_before = ?, created_at = ? WHERE dedupe LIKE 'ops-alert:%'").run(iso(Date.now() - 60000), iso(Date.now() - 60000)); // the test runs in the future
const claimed = await worker.fetch(new Request(origin + '/api/bridge/claim', { method: 'POST', body: JSON.stringify({ quota: 100, version: 1 }),
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'b'.repeat(40) } }), bridged);
assert.equal(claimed.status, 200);
const alertJob = (await claimed.json()).jobs.find((item) => item.subject?.startsWith('GradHarbour alert'));
assert(alertJob, 'the bridge gets the alert email');
assert.deepEqual(alertJob.to, ['owner@example.com', 'second.owner@example.com']);
assert.match(alertJob.text, /Daily backup has not run since|Website records clean-up failed/);
assert(!/roisin/i.test(alertJob.text));
// No sender at all: an alert says so and nothing is marked as emailed.
sql.exec('UPDATE ops_alerts SET emailed_at = NULL');
const noMail = { ...withBackups, GRADHARBOUR_RESEND_KEY: undefined };
await cron(t4 + HOUR, noMail);
assert(rows("SELECT key FROM ops_alerts WHERE resolved_at IS NULL").some((alert) => alert.key === 'mail:none'));
assert.equal(count('SELECT COUNT(*) AS n FROM ops_alerts WHERE emailed_at IS NOT NULL'), 0, 'not marked as emailed when nothing was sent');
assert.equal((await call('/api/staff/alerts', { headers: owner, useEnv: noMail })).mail, 'none');
console.log('PASS 80: stopped and failed jobs alert; Resend, then the Gmail bridge');

// ---------- QA 17 Dec 2026 (G15, G16): the 5-minute job's heartbeat and failed steps, jobs that never ran, customer email problems ----------
const t5 = t4 + 3 * HOUR;
const openKeys = () => rows('SELECT key FROM ops_alerts WHERE resolved_at IS NULL').map((row) => row.key);
const alertOf = (key) => rows('SELECT level, title, detail FROM ops_alerts WHERE key = ? AND resolved_at IS NULL', key)[0];
// The 5-minute job last finished 40 minutes ago: a red alert. With no heartbeat at all: never finished.
tickRunning = false;
sql.prepare("UPDATE automation_state SET value = ?1, updated_at = ?1 WHERE key = 'tick_done'").run(iso(t5 - 40 * 60000));
await cron(t5, withBackups);
assert.equal(alertOf('heartbeat:automations')?.level, 'red', 'a stopped 5-minute job is a red alert');
assert.equal(alertOf('heartbeat:automations').title, 'The 5-minute job has not finished since ' + iso(t5 - 40 * 60000).slice(0, 16).replace('T', ' ') + ' UTC');
sql.exec("DELETE FROM automation_state WHERE key = 'tick_done'");
await cron(t5 + HOUR, withBackups);
assert.equal(alertOf('heartbeat:automations').title, 'The 5-minute job has never finished');
tickRunning = true;
await cron(t5 + 2 * HOUR, withBackups);
assert(!openKeys().includes('heartbeat:automations'), 'resolved once the job runs again');
// Steps of the 5-minute job that failed 3 times in 24 hours: one amber alert naming them; fewer: none. Never a "late" or red job alert.
const stepRun = (id, steps, at) => ins('ops_runs', { id, job: 'automation-steps', status: 'failed', started_at: iso(at), finished_at: iso(at), detail: JSON.stringify({ steps }) });
stepRun('step-1', ['Customer email step', 'Email drafts step'], t5);
stepRun('step-2', ['Customer email step'], t5 + HOUR);
await cron(t5 + 2 * HOUR + 5 * 60000, withBackups);
assert(!openKeys().includes('job:automation-steps'), 'two failures are not yet an alert');
stepRun('step-3', ['Customer email step'], t5 + 2 * HOUR);
await cron(t5 + 2 * HOUR + 10 * 60000, withBackups);
assert.equal(alertOf('job:automation-steps')?.level, 'amber');
assert.match(alertOf('job:automation-steps').detail, /^Customer email step \(3\)\. The other steps kept running\./);
assert(!openKeys().some((key) => key === 'late:automation-steps'), 'the steps record is not a scheduled job');
// The list of jobs has one line for the 5-minute job: when it finished last, and what failed in it in the last 24 hours. An older failure is over.
{
  const often = async () => (await call('/api/staff/alerts', { headers: owner, useEnv: withBackups })).runs.filter((run) => /^automation|^studio/.test(run.job));
  const hoursBack = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
  const kept = rows("SELECT * FROM ops_runs WHERE job = 'automation-steps'"), beat = rows("SELECT value, updated_at FROM automation_state WHERE key = 'tick_done'")[0];
  sql.prepare("UPDATE automation_state SET updated_at = ?1 WHERE key = 'tick_done'").run(hoursBack(0.05));
  sql.prepare("UPDATE ops_runs SET started_at = ?1 WHERE job = 'automation-steps'").run(hoursBack(120));
  let list = await often();
  assert.deepEqual(list.map(({ job, label, status, failed }) => ({ job, label, status, failed })), [{ job: 'automations', label: 'The 5-minute job', status: 'ok', failed: [] }], 'a failure of five days ago is over');
  sql.prepare("UPDATE ops_runs SET started_at = ?1 WHERE id IN ('step-1', 'step-2')").run(hoursBack(2));
  [list] = [await often()];
  assert.deepEqual([list.length, list[0].status, list[0].failed.sort()], [1, 'part', ['Customer email step', 'Email drafts step']], 'what failed today is named once');
  sql.prepare("UPDATE automation_state SET updated_at = ?1 WHERE key = 'tick_done'").run(hoursBack(1));
  assert.equal((await often())[0].status, 'failed', 'a job that stopped is not OK');
  sql.prepare("UPDATE automation_state SET updated_at = ?1 WHERE key = 'tick_done'").run(beat.updated_at);
  for (const row of kept) sql.prepare('UPDATE ops_runs SET started_at = ?1 WHERE id = ?2').run(row.started_at, row.id);
}
// A scheduled job that never ran, once it was due, is an alert (G16); its first run closes it.
assert(openKeys().includes('never:service-emails'), 'a job that never ran is an alert');
assert.equal(alertOf('never:service-emails').title, 'Service emails has never run');
await cron(t5, withBackups, '0 7 * * *');
await cron(t5 + 3 * HOUR, withBackups);
assert(!openKeys().includes('never:service-emails'), 'its first run closes it');
// Customer emails a sender refused in 24 hours, and customer emails waiting over 6 hours: one amber alert each.
ins('staff_activity', { actor_id: 'system:mail', actor_email: 'mail sender', action: 'Email not sent: welcome', subject_id: 'm1', occurred_at: iso(t5 + 3 * HOUR), actor_kind: 'system' });
ins('service_mail', { id: 'late-access', candidate_id: 'alerts-customer', kind: 'access', next_at: iso(t5 - 7 * HOUR), payload_json: '{}' });
await cron(t5 + 4 * HOUR, withBackups);
assert.equal(alertOf('mail:customer-failed')?.title, '1 customer email was refused in 24 hours');
// The customer emails of the tool are counted under both spellings of its name, and nothing else is.
for (const [id, action] of [['m2', 'Apply Desk: customer email not sent'], ['m3', 'ApplyJet: customer email not sent'], ['m4', 'ApplyJet: reminder sent']]) {
  ins('staff_activity', { actor_id: 'applydesk', actor_email: 'applydesk@system', action, subject_id: id, occurred_at: iso(t5 + 3 * HOUR), actor_kind: 'system' });
}
await cron(t5 + 4 * HOUR + 60000, withBackups);
assert.equal(alertOf('mail:customer-failed')?.title, '3 customer emails were refused in 24 hours');
sql.exec("DELETE FROM staff_activity WHERE subject_id IN ('m2', 'm3', 'm4')");
assert.match(alertOf('mail:customer-waiting')?.title || '', /^\d+ customer emails? (has|have) waited over 6 hours$/);
sql.prepare('UPDATE service_mail SET sent_at = ? WHERE sent_at IS NULL').run(iso(t5));
await cron(t5 + 5 * HOUR, withBackups);
assert(!openKeys().includes('mail:customer-waiting'), 'closed once they are sent');
// A customer whose account is being deleted gets no more email, so theirs never counts as waiting. The team's answer to a message they
// wrote still goes (serviceMailKept, customer-links.mjs): one that is stuck was missing from the alert (QA 23 Dec 2026).
ins('candidates', { id: 'alerts-leaving', email: 'leaving.customer@example.com', created_at: iso(t5) });
ins('service_deletion_requests', { candidate_id: 'alerts-leaving', requested_at: iso(t5) });
const stuckMail = (id) => ins('service_mail', { id, candidate_id: 'alerts-leaving', kind: 'access', next_at: iso(t5 - 7 * HOUR), payload_json: '{}' });
stuckMail('access-leaving');
await cron(t5 + 5 * HOUR + 10 * 60000, withBackups);
assert(!openKeys().includes('mail:customer-waiting'), 'an email that is never sent is not waiting');
stuckMail('support-reply-thread-1-' + iso(t5 - 7 * HOUR));
await cron(t5 + 5 * HOUR + 20 * 60000, withBackups);
assert.equal(alertOf('mail:customer-waiting')?.title, '1 customer email has waited over 6 hours');
sql.exec("DELETE FROM service_mail WHERE candidate_id = 'alerts-leaving'; DELETE FROM service_deletion_requests WHERE candidate_id = 'alerts-leaving'; DELETE FROM candidates WHERE id = 'alerts-leaving'");
// The company Gmail bridge, when it is on, must ask for work within the hour.
await cron(t5 + 6 * HOUR, bridged);
assert.match(alertOf('bridge:late')?.title || '', /^The company Gmail bridge has not run since /);
// A bridge that runs, but with a script older than docs/crm-bridge.gs: an alert to paste the new copy. The copy in docs is
// that version and checks Sent mail at most every 15 minutes (G11: short runs keep the trigger within Google's daily time).
const script = await readFile(new URL('../docs/crm-bridge.gs', import.meta.url), 'utf8');
assert.match(script, /^const VERSION = 2;/m);
assert.match(script, /REPLIES_AT'\) \|\| 0\) >= 15 \* 60000/);
// A bridge that runs, but with a script older than docs/crm-bridge.gs: an alert to paste the new copy.
sql.prepare("UPDATE crm_settings SET value = ? WHERE key = 'bridge'").run(JSON.stringify({ lastSeen: iso(t5 + 6 * HOUR + 60000), quota: 100, calendar: true, version: 1 }));
await cron(t5 + 6 * HOUR + 5 * 60000, bridged);
assert(!openKeys().includes('bridge:late'));
assert.equal(alertOf('bridge:old')?.title, 'The company Gmail bridge script is out of date');
sql.prepare("UPDATE crm_settings SET value = ? WHERE key = 'bridge'").run(JSON.stringify({ lastSeen: iso(t5 + 6 * HOUR + 60000), quota: 100, calendar: true, version: 2 }));
await cron(t5 + 6 * HOUR + 10 * 60000, bridged);
assert(!openKeys().includes('bridge:old'), 'the current script: no alert');
await cron(t5 + 7 * HOUR, withBackups);
assert(!openKeys().includes('bridge:late'), 'no bridge, no bridge alert');

// The tool that finds roles and writes CVs (24 Dec 2026): missed by its last sign of life, not by its last finished run, and only while
// somebody waits for it. A run that fell silent while the tool still answers is another, smaller alert. Neither names a customer.
const t6 = t5 + 10 * HOUR;
const toolAlert = () => openKeys().filter((key) => key.startsWith('tool:'));
ins('candidates', { id: 'tool-one', email: 'tool.one@example.com', created_at: iso(t5) });
ins('customer_services', { id: 'tool-service', candidate_id: 'tool-one', service: 'application-support', purchased_on: iso(t5).slice(0, 10), expires_on: '2099-01-01', granted_by: 'o', granted_at: iso(t5), updated_by: 'o', updated_at: iso(t5) });
ins('application_permissions', { candidate_id: 'tool-one', mode: 'active', revision: 1, cv_id: '', profile_json: '{}', updated_at: iso(t5) });
ins('applydesk_autopilot', { candidate_id: 'tool-one', running: 1, daily_cap: 12, started_at: iso(t6), version: 1, updated_by: 'o', updated_at: iso(t6) });
ins('agent_keys', { name: 'tool', scope: 'all', key_hash: 't'.repeat(64), created_by: 'o', created_at: iso(t6), last_seen_at: iso(t6 + 4 * HOUR), app_version: '1.0' });
await cron(t6 + 9 * HOUR, withBackups);
assert.deepEqual(toolAlert(), [], 'no finished run for 9 hours, but it called 5 hours ago');
ins('engine_runs', { id: 'tool-run-1', candidate_id: 'tool-one', agent: 'tool', started_at: iso(t6), beat_at: iso(t6 + 4 * HOUR) });
await cron(t6 + 9 * HOUR + 60000, withBackups);
assert.deepEqual(toolAlert(), ['tool:stuck'], 'its run was not heard of for 5 hours');
assert.equal(alertOf('tool:stuck').level, 'amber');
assert.equal(alertOf('tool:stuck').title, '1 run of the tool stopped in the middle');
await cron(t6 + 10 * HOUR + 60000, withBackups);
assert.deepEqual(toolAlert(), ['tool:late'], 'no sign for 6 hours: one alert, not two');
assert.equal(alertOf('tool:late').level, 'red');
assert.equal(alertOf('tool:late').title, 'The tool that finds roles was last heard of on ' + iso(t6 + 4 * HOUR).slice(0, 16).replace('T', ' ') + ' UTC');
assert.match(alertOf('tool:late').detail, /^1 customer waits for new roles and CVs\. Check that the computer it runs on is on and online, open the tool there and start it again\./);
assert.doesNotMatch(JSON.stringify(sql.prepare("SELECT * FROM ops_alerts WHERE key LIKE 'tool:%'").all()), /tool-one|tool\.one/, 'no customer is named');
sql.prepare("UPDATE agent_keys SET next_run_at = ? WHERE name = 'tool'").run(iso(t6 + 14 * HOUR));
sql.exec('DELETE FROM engine_runs');
await cron(t6 + 14 * HOUR, withBackups);
assert.deepEqual(toolAlert(), [], 'it said when it starts again');
await cron(t6 + 15 * HOUR + 60000, withBackups);
assert.deepEqual(toolAlert(), ['tool:late'], 'and did not');
sql.exec("UPDATE agent_keys SET revoked_at = '2026-01-01T00:00:00.000Z' WHERE name = 'tool'");
await cron(t6 + 15 * HOUR + 90000, withBackups);
assert.match(alertOf('tool:late').detail, /No computer has a working key for it\. Add one on the page Team, under Computers\./, 'with no key left it says what to do');
sql.exec("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'tool-one'");
await cron(t6 + 15 * HOUR + 120000, withBackups);
assert.deepEqual(toolAlert(), [], 'nobody waits for it: no alert');
console.log('PASS 24 Dec: the tool is missed by its last sign of life, a silent run is told apart, and no alert names a customer');
console.log('PASS QA 17 Dec: the 5-minute job heartbeat and failed steps, jobs that never ran, refused and waiting customer emails, a stopped Gmail bridge');

// ---------- 26 Dec 2026: a Worker that went live before its migration says which part of the database is missing ----------
const t7 = Date.parse(iso(t6 + 48 * HOUR).slice(0, 10) + 'T03:15:00.000Z');
sql.exec('ALTER TABLE connect_links RENAME TO connect_links_away');
await cron(t7, withBackups);
assert.match(alertOf('job:retention')?.detail || '', /\(no such table: connect_links\)\. A migration is missing/, 'the alert names the missing table and what to do');
assert(quiet.some((line) => line.includes('Retention clean-up failed: no such table: connect_links')), 'and so does the log');
sql.exec('ALTER TABLE connect_links_away RENAME TO connect_links');
await cron(t7 + 24 * HOUR, withBackups);
assert(!openKeys().includes('job:retention'), 'closed by the next run that works');
sql.exec('ALTER TABLE ops_alerts RENAME TO ops_alerts_away');
const broken = await request('/api/staff/alerts', { headers: owner });
assert.equal(broken.status, 503);
assert.doesNotMatch(await broken.text(), /ops_alerts/, 'the answer to the browser stays as it was');
sql.exec('ALTER TABLE ops_alerts_away RENAME TO ops_alerts');
assert(quiet.some((line) => line.includes('GradHarbour request failed:') && line.includes('no such table: ops_alerts')), 'the log of a page names it too');
console.log('PASS 26 Dec: a missing migration is named in the alert and in the logs');

console.error = realError;
console.warn = realWarn;
globalThis.fetch = realFetch;
