import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// A customer connects their Gmail by a button in an email (connect-link.mjs, job-mailbox.mjs; docs/JOB-MAILBOX.md). Google and Gmail are played here: no real address, no
// real customer, nothing leaves this computer. The order of the sections is the order the parts were built in.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    if (args.length > 100) throw new Error('too many SQL variables');
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { calls += 1; return this.read().results[0] || null; }
  all() { calls += 1; return this.read(); }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const sent = [];
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_CONTACT_KEY: 'c'.repeat(40),
  MAIL: { async send(mail) { sent.push(mail); return { messageId: 'm' + sent.length }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret', GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40) };
const bundle = new URL('../dist/server/index.js', import.meta.url), probe = new URL('../dist/server/_connect-link-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(', `export const inside = { enabled: jobMailboxEnabled, encrypt: jobEncrypt, decrypt: jobDecrypt, access: jobMailboxAccess, mailCall: jobMailCall };
export default createWorker(`));
const { default: worker, inside } = await import(probe.href);
await unlink(probe);

// Everything the server writes to its log. No token, key or address may be in it (asked at the end).
const logged = [];
for (const name of ['log', 'info', 'warn', 'error']) { const real = console[name]; console[name] = (...args) => { logged.push(args.map(String).join(' ')); if (process.env.LOUD) real(...args); }; }
const say = (text) => process.stdout.write(text + '\n');

const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, admin, applier, bookings, aoife, bob] = ['owner', 'admin', 'applier', 'bookings', 'aoife', 'bob'].map(person);
let ip = 10;
const answers = []; // every answer of the server, for the last section
async function raw(path, { data, form, method = data || form ? 'POST' : 'GET', headers = {}, cookie = '', from = '192.0.2.' + (ip++ % 250 + 1), using = env } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method, redirect: 'manual', headers: { origin, ...headers, ...(cookie ? { cookie } : {}), 'CF-Connecting-IP': from,
    ...(data ? { 'content-type': 'application/json' } : form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: data ? JSON.stringify(data) : form ? new URLSearchParams(form).toString() : undefined }), using, { waitUntil() {} });
  const text = await response.text();
  answers.push(path.replace(/^\/connect-email\/.*/, '/connect-email/') + ' ' + text);
  return { status: response.status, headers: response.headers, text };
}
async function call(path, options = {}, status = 200) {
  const { text, ...response } = await raw(path, { headers: owner, ...options });
  assert.equal(response.status, status, (options.method || '') + ' ' + path + ' ' + text.slice(0, 400));
  return /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
}
const write = (query, ...args) => sql.prepare(query).run(...args), one = (query, ...args) => sql.prepare(query).get(...args), list = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row }));
const iso = (days) => new Date(Date.now() + days * 86400000).toISOString();
const day = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
async function customer(id, { service = true, jobs = '' } = {}) {
  await call('/api/account', { method: 'POST', headers: person(id) });
  write("INSERT OR IGNORE INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, '', '{}', ?)", id, iso(-20));
  if (service) write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`, 's-' + id, id, day(-20), day(60), iso(-20), iso(-20));
  if (jobs) write('INSERT INTO customer_addresses (candidate_id, jobs_email, jobs_at) VALUES (?, ?, ?)', id, jobs, iso(-10));
}
await customer('aoife', { jobs: 'aoife.jobs@gmail.com' });
await customer('bob');
for (const [email, role] of [['admin@example.com', 'admin'], ['applier@example.com', 'applications'], ['bookings@example.com', 'bookings']]) await call('/api/staff/access', { method: 'PUT', data: { email, role, enabled: true } });

// ---------- Google, as it answers ----------
// google.is: what a code of a log-in stands for. A code is 'code-' and the name of one of these.
const google = { asked: [], revoked: [], down: null, dead: new Set(), is: {} };
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input?.url || input)), body = new URLSearchParams(String(init.body || ''));
  google.asked.push(url.hostname + url.pathname);
  if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/revoke') { google.revoked.push(body.get('token')); return new Response('{}'); }
  if (google.down === 'never') throw new TypeError('connection reset');
  if (typeof google.down === 'number') return Response.json({ error: 'server_error' }, { status: google.down });
  if (url.hostname === 'oauth2.googleapis.com') {
    if (body.get('grant_type') === 'refresh_token') return google.dead.has(body.get('refresh_token')) ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : Response.json({ access_token: 'access-' + body.get('refresh_token').slice(8) });
    const who = google.is[body.get('code').slice(5)];
    assert.match(body.get('code_verifier'), /^[\w-]{43}$/);
    google.verifier = body.get('code_verifier');
    return who ? Response.json({ access_token: 'access-' + who.name, refresh_token: 'refresh-' + who.name, scope: who.scope ?? 'https://www.googleapis.com/auth/gmail.readonly' }) : Response.json({ error: 'invalid_grant' }, { status: 400 });
  }
  if (url.hostname !== 'gmail.googleapis.com') return new Response('{}', { status: 500 });
  const name = init.headers.authorization.slice('Bearer access-'.length), path = url.pathname.split('/users/me/')[1];
  if (path === 'profile') return Response.json({ emailAddress: Object.values(google.is).find((who) => who.name === name).address });
  if (path === 'messages/send') return Response.json({ id: 'sent' });
  return Response.json({}, { status: 404 });
};

// ---------- The key: two values of Google are enough ----------
{
  const off = { ...env, GRADHARBOUR_GOOGLE_CLIENT_ID: '' }, own = { ...env, GRADHARBOUR_JOB_MAILBOX_KEY: 'k'.repeat(40) };
  assert.deepEqual([inside.enabled(env), inside.enabled(own), inside.enabled(off), inside.enabled({ ...env, GRADHARBOUR_PORTAL_VAULT_KEY: 'short' })], [true, true, false, false]);
  const row = async (using, token) => ({ candidate_id: 'aoife', address: 'a@gmail.com', encrypted_token: await inside.encrypt(using, 'aoife', 'a@gmail.com', token) });
  const vault = await row(env, 'refresh-1'), before = await row(own, 'refresh-2');
  assert.equal(await inside.decrypt(env, vault), 'refresh-1');
  assert.ok(!vault.encrypted_token.includes('refresh'));
  // A key of its own that is set later, or was set before, and a new key of the vault: what was sealed can still be opened. Nobody else's row can.
  assert.deepEqual([await inside.decrypt(own, vault), await inside.decrypt(own, before)], ['refresh-1', 'refresh-2']);
  assert.equal(await inside.decrypt({ ...env, GRADHARBOUR_PORTAL_VAULT_KEY: 'w'.repeat(40), GRADHARBOUR_PORTAL_VAULT_KEY_OLD: 'v'.repeat(40), GRADHARBOUR_PORTAL_VAULT_KEY_VERSION: '2' }, vault), 'refresh-1');
  await assert.rejects(inside.decrypt(env, { ...vault, candidate_id: 'bob' }));
  await assert.rejects(inside.decrypt({ ...env, GRADHARBOUR_PORTAL_VAULT_KEY: 'x'.repeat(40) }, vault));
  assert.equal((await call('/api/staff/candidates/aoife/job-mailbox')).googleSet, true);
  assert.equal((await call('/api/staff/candidates/aoife/job-mailbox', { using: off })).googleSet, false);
  assert.match((await call('/api/application-service/mailbox/connect', { method: 'POST', headers: aoife, using: off }, 503)).error, /not set up yet/);
}

// ---------- Reading only ----------
const mailbox = async (id, address, { send = 0, since = iso(-3), token = 'refresh-' + id } = {}) => write('INSERT OR REPLACE INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at, can_send) VALUES (?, ?, ?, ?, ?)', id, address, await inside.encrypt(env, id, address, token), since, send);
{
  assert.equal(one("SELECT dflt_value AS d FROM pragma_table_info('job_mailboxes') WHERE name = 'can_send'").d, '1', 'a mailbox that is connected already keeps what it may do');
  const { url } = await call('/api/application-service/mailbox/connect', { method: 'POST', headers: aoife });
  assert.equal(new URL(url).searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly');
  write('DELETE FROM job_mailbox_states');
  await mailbox('aoife', 'aoife.jobs@gmail.com');
  const access = await inside.access(env, 'aoife');
  assert.equal(access.canSend, false);
  await assert.rejects(inside.mailCall(env, 'aoife', access, 'messages/send', { method: 'POST' }), /reading only/);
  assert.deepEqual(google.asked.filter((path) => path.includes('messages/send')), []);
  const block = await call('/api/staff/candidates/aoife/job-mailbox');
  assert.deepEqual([block.by, block.canSend, block.state], ['google', false, 'connected']);
  await mailbox('aoife', 'aoife.jobs@gmail.com', { send: 1 });
  assert.equal((await call('/api/staff/candidates/aoife/job-mailbox')).canSend, true);
  assert.deepEqual(await inside.mailCall(env, 'aoife', await inside.access(env, 'aoife'), 'messages/send', { method: 'POST' }), { id: 'sent' });
  write('DELETE FROM job_mailboxes');
}

// ---------- Only the Gmail they apply with ----------
{
  // The customer's own button. Answers with what the page says afterwards.
  const own = async (id, name) => {
    const { url } = await call('/api/application-service/mailbox/connect', { method: 'POST', headers: person(id) });
    const back = await raw('/api/application-service/mailbox/callback?code=code-' + name + '&state=' + new URL(url).searchParams.get('state'), { headers: person(id) });
    return new URL(back.headers.get('location')).searchParams.get('mailbox');
  };
  const rows = () => list('SELECT candidate_id AS id, address, disconnected_at AS off, can_send AS send FROM job_mailboxes ORDER BY 1');
  google.is = { jobs: { name: 'jobs', address: 'aoife.jobs@gmail.com' }, private: { name: 'private', address: 'aoife.private@gmail.com' }, dots: { name: 'dots', address: 'aoifejobs@googlemail.com' }, bob: { name: 'bob', address: 'bob@example.com' },
    unticked: { name: 'unticked', address: 'aoife.jobs@gmail.com', scope: 'openid' }, team: { name: 'team', address: 'admin@example.com' } };
  assert.equal(await own('aoife', 'private'), 'wrong');
  assert.deepEqual([rows(), google.revoked], [[], ['refresh-private']], 'nothing is stored, and Google gets its permission back');
  assert.equal(await own('aoife', 'unticked'), 'unticked');
  assert.equal(await own('aoife', 'nobody'), 'unconnected');
  assert.deepEqual([rows(), google.revoked.splice(0)], [[], ['refresh-private', 'refresh-unticked']]);
  for (const down of ['never', 500]) { google.down = down; assert.equal(await own('aoife', 'jobs'), 'unconnected'); }
  google.down = null;
  // Gmail does not look at the dots, and is called googlemail.com in some countries.
  assert.equal(await own('aoife', 'dots'), 'connected');
  assert.deepEqual([rows(), google.revoked], [[{ id: 'aoife', address: 'aoifejobs@googlemail.com', off: null, send: 0 }], []]);
  assert.ok(!one('SELECT encrypted_token AS t FROM job_mailboxes').t.includes('refresh'));
  // Without an address of its own it is the one the customer logs in with. It was refused before.
  assert.equal(await own('bob', 'bob'), 'connected');
  // An address of the team, of the company or of another customer stays refused, also when it is the expected one.
  await customer('carol');
  for (const [address, name] of [['admin@example.com', 'team'], ['aoife.jobs+x@gmail.com', 'jobs']]) {
    write('INSERT OR REPLACE INTO customer_addresses (candidate_id, jobs_email) VALUES (?, ?)', 'carol', address);
    assert.equal(await own('carol', name), 'taken', address);
  }
  assert.deepEqual([rows().length, google.revoked.splice(0)], [2, ['refresh-team']], 'the mailbox of Aoife is connected and keeps its permission at Google');
  write("DELETE FROM customer_addresses WHERE candidate_id = 'carol'");
  write('DELETE FROM job_mailboxes');
}

say('Connecting a Gmail by a link: the key, reading only, the expected address');
