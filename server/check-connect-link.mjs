import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { gmailFinds } from '../scripts/gmail-search.mjs';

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
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(', `export const inside = { enabled: jobMailboxEnabled, encrypt: jobEncrypt, decrypt: jobDecrypt, access: jobMailboxAccess, mailCall: jobMailCall, tokens: connectTokens, hash: connectHash, deliver: deliverWeekly, tick: applydeskMailTick, self: connectSelf, health: applydeskMailboxHealth, retention: retentionRun };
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
const write = (query, ...args) => sql.prepare(query).run(...args), one = (query, ...args) => { const row = sql.prepare(query).get(...args); return row && { ...row }; }, list = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row }));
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
const google = { asked: [], revoked: [], boxes: {}, opened: [], down: null, dead: new Set(), is: {} };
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
  const box = google.boxes[name] || [];
  if (path === 'messages') return Response.json({ messages: box.filter((mail) => gmailFinds(url.searchParams.get('q'), mail)).map(({ id }) => ({ id, threadId: 't-' + id })) });
  const mail = box.find(({ id }) => path === 'messages/' + id);
  if (mail) {
    const { text, ...message } = mail, full = url.searchParams.get('format') === 'full';
    if (full) google.opened.push(mail.id);
    return Response.json(full ? message : { ...message, payload: { headers: message.payload.headers } });
  }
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

// ---------- The link: to Google and back without a log-in ----------
let links = 0;
const given = []; // every link that was given out here
// A link as our email carries it, asked for some days ago.
async function link(id, { days = 0 } = {}) {
  const mail = 'connect-' + id + '-' + ++links, [token] = await inside.tokens(env, mail);
  write('INSERT OR REPLACE INTO connect_links (candidate_id, token_hash, mail_id, asked_at, asked_by) VALUES (?, ?, ?, ?, ?)', id, await inside.hash(token), mail, iso(-days), 'owner@example.com');
  given.push(token);
  return token;
}
const place = (token) => '/connect-email/' + token;
const callback = (state, name) => '/api/application-service/mailbox/callback?state=' + state + (name ? '&code=code-' + name : '&error=access_denied');
// The press on the button: the cookie of this browser, and what Google was asked.
async function press(token) {
  const answer = await raw(place(token), { method: 'POST', headers: { origin: 'null' } });
  assert.equal(answer.status, 303, answer.text);
  const cookie = answer.headers.get('set-cookie'), asked = new URL(answer.headers.get('location')).searchParams;
  return { cookie: cookie.split(';')[0], set: cookie, asked, state: asked.get('state') };
}
const linkRow = (id) => one('SELECT opened_at AS opened, wrong_at AS wrong, used_at AS used, ended_at AS ended FROM connect_links WHERE candidate_id = ?', id);
const connected = (id) => one('SELECT address FROM job_mailboxes WHERE candidate_id = ? AND disconnected_at IS NULL', id)?.address;
const DEAD = /<h1>This link does not work any more<\/h1><p>Is your Gmail connected already\? Then there is nothing more to do\. Did you get a newer email from us\? Then use the button in that one\. If not, ask us for a new link\./;
{
  const token = await link('aoife'), first = await press(token);
  assert.match(first.set, /^__Host-gh-connect=[\w-]{43}\.[\w-]{43}; Path=\/; Max-Age=900; HttpOnly; Secure; SameSite=Lax$/);
  assert.deepEqual([first.asked.get('login_hint'), first.asked.get('scope'), first.asked.get('code_challenge_method'), first.asked.get('access_type')], ['aoife.jobs@gmail.com', 'https://www.googleapis.com/auth/gmail.readonly', 'S256', 'offline']);
  assert.ok(!first.asked.toString().includes(token), 'Google does not get our link');
  assert.ok(!JSON.stringify(list('SELECT * FROM job_mailbox_states')).includes(first.state), 'the state is not stored');
  // Another browser has another cookie, or none: nothing is connected, and the right browser can still go on.
  const other = await press(await link('bob'));
  for (const cookie of ['', other.cookie, first.cookie.slice(0, -3) + 'xyz']) {
    const { status, text } = await raw(callback(first.state, 'jobs'), { cookie });
    assert.deepEqual([status, /<h1>This page is over<\/h1>/.test(text)], [400, true]);
  }
  assert.equal(connected('aoife'), undefined);
  // Somebody else is logged in here: the mailbox belongs to the customer of the link.
  const done = await raw(callback(first.state, 'jobs'), { cookie: first.cookie, headers: bob });
  assert.match(done.text, /<h1>Connected<\/h1><p><strong>aoife\.jobs@gmail\.com<\/strong> is connected/);
  assert.match(done.headers.get('set-cookie'), /^__Host-gh-connect=; .*Max-Age=0/);
  assert.equal(createHash('sha256').update(google.verifier).digest('base64url'), first.asked.get('code_challenge'));
  assert.deepEqual([connected('aoife'), connected('bob'), Boolean(linkRow('aoife').used)], ['aoife.jobs@gmail.com', undefined, true]);
  // The state counts once, and the link has done its work.
  // A phone loads the page once more when the customer comes back to it: it may not say that nothing is connected.
  const reloaded = await raw(callback(first.state, 'jobs'));
  assert.match(reloaded.text, /<h1>This page is over<\/h1><p>Did it say "Connected" before\? Then all is done\./);
  assert.match((await raw(callback(first.state, 'jobs'), { cookie: first.cookie })).text, /<h1>This page is over<\/h1>/);
  assert.match((await raw(place(token))).text, DEAD);
  assert.equal((await raw(place(token), { method: 'POST' })).status, 404);
  // Pressed in two tabs: the page of the first one does not take the cookie of the second one away.
  write('DELETE FROM job_mailboxes');
  const twice = await link('aoife'), one1 = await press(twice), two = await press(twice), late1 = await raw(callback(one1.state, 'jobs'), { cookie: two.cookie });
  assert.deepEqual([late1.status, late1.headers.get('set-cookie')], [400, null]);
  assert.match((await raw(callback(two.state, 'jobs'), { cookie: two.cookie })).text, /<h1>Connected</);

  // What can go wrong at Google: nothing is stored, the link still works, and the page says what to do.
  write('DELETE FROM job_mailboxes');
  const again = await link('aoife'), goes = async (name) => { const { state, cookie } = await press(again); return (await raw(callback(state, name), { cookie })).text; };
  google.revoked.length = 0;
  const wrong = await goes('private');
  assert.match(wrong, /<h1>This is another Gmail<\/h1>.*We need <strong>aoife\.jobs@gmail\.com<\/strong>/);
  assert.ok(wrong.includes('href="' + place(again) + '">Try again</a>') && !wrong.includes('aoife.private'));
  assert.ok(linkRow('aoife').wrong && !linkRow('aoife').used);
  assert.match(await goes('unticked'), /<h1>Reading was not allowed<\/h1>/);
  assert.match(await goes(''), /<h1>Nothing is connected<\/h1>/);
  for (const down of ['never', 500]) { google.down = down; assert.match(await goes('jobs'), /<h1>Google did not answer<\/h1>/); google.down = null; }
  assert.deepEqual([connected('aoife'), google.revoked.splice(0)], [undefined, ['refresh-private', 'refresh-unticked']]);
  assert.ok(!JSON.stringify(list('SELECT * FROM staff_activity')).includes('aoife.private'));
  // 15 minutes for Google, and a link that ended in between.
  const slow = await press(again);
  write('UPDATE job_mailbox_states SET created_at = ?', iso(-16 / 1440));
  assert.match((await raw(callback(slow.state, 'jobs'), { cookie: slow.cookie })).text, /<h1>This page is over<\/h1>.*15 minutes/);
  const late = await press(again);
  write("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', ?)", iso(0));
  assert.match((await raw(callback(late.state, 'jobs'), { cookie: late.cookie })).text, DEAD);
  write('DELETE FROM service_deletion_requests');
  assert.equal(connected('aoife'), undefined);
  write('DELETE FROM connect_links');
}

// ---------- The page behind the link ----------
{
  const token = await link('aoife'), before = JSON.stringify(['job_mailbox_states', 'job_mailboxes', 'staff_activity', 'staff_tasks'].map((table) => list('SELECT * FROM ' + table)));
  const { status, headers, text } = await raw(place(token));
  assert.equal(status, 200);
  assert.deepEqual(['referrer-policy', 'x-robots-tag', 'cache-control'].map((name) => headers.get(name)), ['no-referrer', 'noindex', 'no-store']);
  assert.match(headers.get('content-security-policy'), /default-src 'none'.*form-action 'self' https:\/\/accounts\.google\.com;.*frame-ancestors 'none'/);
  assert.match(text, /<strong>aoife\.jobs@gmail\.com<\/strong>/);
  assert.match(text, /We do not send, change or delete anything in your mailbox/);
  assert.match(text, /People of our team read those emails/);
  assert.match(text, /Google has not reviewed our app yet, so it shows a warning first\. Choose "Advanced", then the link below it that goes to GradHarbour\./);
  assert.match(text, /This link is only for you\. Did somebody else send it to you\? Then close this page\./);
  assert.ok(text.includes('<form method="post" action="' + place(token) + '"><button type="submit">Continue with Google</button></form>'));
  assert.ok(!/<script|https?:|ApplyJet|Apply Desk|software|automatic|\bAI\b/i.test(text), 'no file of anybody else, and nothing about how we work');
  // A scanner opens the link ten times: the first time is kept, and nothing else happens.
  const { opened } = linkRow('aoife');
  for (let n = 0; n < 10; n += 1) assert.equal((await raw(place(token))).status, 200);
  assert.deepEqual(linkRow('aoife'), { ...linkRow('aoife'), opened, wrong: null, used: null, ended: null });
  assert.equal(JSON.stringify(['job_mailbox_states', 'job_mailboxes', 'staff_activity', 'staff_tasks'].map((table) => list('SELECT * FROM ' + table))), before);
  assert.equal((await raw(place(token), { method: 'PUT' })).status, 405);

  // Guessed, foreign, older than 7 days, ended, without a service, stopped, being deleted: the same page, and no word about whose it was.
  const dead = async (one, why) => { const page = await raw(place(one)); assert.deepEqual([page.status, DEAD.test(page.text), page.text.includes('aoife')], [404, true, false], why); assert.equal((await raw(place(one), { method: 'POST' })).status, 404, why); return page.text; };
  const texts = [await dead('x'.repeat(43), 'guessed'), await dead('short', 'no token'), await dead(token + 'a', 'longer')];
  texts.push(await dead(await link('aoife', { days: 7.01 }), 'after 7 days'));
  const alive = await link('aoife', { days: 6.9 });
  assert.equal((await raw(place(alive))).status, 200);
  for (const [why, off, on] of [['ended', "UPDATE connect_links SET ended_at = 'x'", 'UPDATE connect_links SET ended_at = NULL'], ['stopped', "UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'aoife'", "UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'"],
    ['without a service', `UPDATE customer_services SET expires_on = '${day(-5)}' WHERE candidate_id = 'aoife'`, `UPDATE customer_services SET expires_on = '${day(60)}' WHERE candidate_id = 'aoife'`],
    ['being deleted', `INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', '${iso(0)}')`, 'DELETE FROM service_deletion_requests']]) { sql.exec(off); texts.push(await dead(alive, why)); sql.exec(on); }
  assert.equal(new Set(texts).size, 1);
  // A pause is no reason: employers go on writing to somebody who is paused, by the team or by the customer.
  sql.exec("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'aoife'");
  write("INSERT INTO applydesk_autopilot (candidate_id, running, started_at, updated_by, updated_at) VALUES ('aoife', 0, ?1, 'x', ?1)", iso(-1));
  assert.equal((await raw(place(alive))).status, 200);
  assert.equal((await call('/api/staff/candidates/aoife/connect-email')).left, null);
  sql.exec("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'"); write("DELETE FROM applydesk_autopilot WHERE candidate_id = 'aoife'");
  // It counts from the day the email went out, not from the day somebody asked for it.
  const waited = await link('aoife', { days: 9 });
  write("INSERT INTO service_mail (id, candidate_id, kind, next_at, sent_at) SELECT mail_id, 'aoife', 'connect', ?1, ?1 FROM connect_links WHERE candidate_id = 'aoife'", iso(-3));
  assert.equal((await raw(place(waited))).status, 200);
  // A mailbox that was connected another way ends the link too. And without the two values of Google there is no button.
  assert.deepEqual([(await raw(place(waited), { using: { ...env, GRADHARBOUR_GOOGLE_CLIENT_ID: '' } })).status], [503]);
  await mailbox('aoife', 'aoife.jobs@gmail.com', { since: iso(-1) });
  await dead(waited, 'connected on the dashboard');
  write('DELETE FROM job_mailboxes'); write('DELETE FROM connect_links'); write('DELETE FROM service_mail');
  // Ten presses in 15 minutes from one network.
  const busy = await link('bob'), codes = [];
  for (let n = 0; n < 12; n += 1) codes.push((await raw(place(busy), { method: 'POST', from: '198.51.100.7' })).status);
  assert.deepEqual([codes.filter((code) => code === 303).length, codes.at(-1)], [10, 429]);
  assert.equal(list('SELECT * FROM job_mailbox_states').length, 1);
  write('DELETE FROM connect_links');
}

// ---------- The email ----------
const LINK = /https:\/\/gradharbour\.example(\/connect-email\/[\w-]{43})/;
{
  const path = '/api/staff/candidates/aoife/connect-email', mails = () => list("SELECT id, kind, sent_at IS NOT NULL AS sent, attempts, bridge_error AS why FROM service_mail WHERE kind IN ('connect', 'reconnect') ORDER BY rowid");
  assert.deepEqual(await call(path), { ready: true, address: 'aoife.jobs@gmail.com', left: null, connect: null });
  sent.length = 0;
  const answer = await call(path, { method: 'POST' });
  assert.equal(sent.length, 1);
  const { to, subject, text, html } = sent[0], [, first] = LINK.exec(text);
  assert.deepEqual([to, subject], ['aoife@example.com', 'Connect your job email']);
  assert.match(text, /We use aoife\.jobs@gmail\.com for your job applications\..*It takes about a minute\.\n\nhttps:.*\n\nChoose aoife\.jobs@gmail\.com at Google, no other address\. The link works for 7 days\./s);
  assert.deepEqual([html.match(/<a /g).length, html.includes('href="' + origin + first + '"'), />Connect my Gmail<.*<\/a>/.test(html), html.replace(/href="[^"]*"/, '').includes(first)], [1, true, true, false], 'one button, and the link is only in it');
  assert.ok(!/ApplyJet|software|\u2014/.test(text + html));
  assert.equal(answer.connect.state, 'sent');
  assert.equal((await raw(first)).status, 200);
  assert.equal((await call(path)).connect.word, 'Opened');
  // No list, log or table of ours has the link.
  const token = first.split('/').at(-1), dump = JSON.stringify(list("SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => list('SELECT * FROM "' + name + '"')));
  assert.ok(!dump.includes(token) && dump.includes(await inside.hash(token)));
  assert.ok(!JSON.stringify([answer, await call('/api/staff/candidates/aoife/job-mailbox'), await call('/api/staff/activity')]).includes(token));
  // Not again within 10 minutes, and two people at once ask for one email.
  assert.match((await call(path, { method: 'POST' }, 409)).error, /last 10 minutes/);
  write("UPDATE connect_links SET asked_at = ? WHERE candidate_id = 'aoife'", iso(-11 / 1440));
  const both = await Promise.all([owner, admin].map((headers) => raw(path, { method: 'POST', headers })));
  assert.deepEqual([both.map(({ status }) => status).sort(), sent.length], [[200, 409], 2]);
  // "Send again" ended the old link.
  const [, second] = LINK.exec(sent[1].text);
  assert.deepEqual([(await raw(first)).status, (await raw(second)).status], [404, 200]);
  assert.deepEqual(list("SELECT action FROM staff_activity WHERE action LIKE 'Job mailbox: connect%'").length, 2);
  // The sender is down: the email waits and goes on a later run, with the same link.
  const refused = { ...env, MAIL: { async send() { throw new Error('down'); } } };
  write("UPDATE connect_links SET asked_at = ? WHERE candidate_id = 'aoife'", iso(-1));
  assert.equal((await call(path, { method: 'POST', using: refused })).connect.state, 'waiting');
  write('UPDATE service_mail SET next_at = ?', iso(0));
  await inside.deliver(env, origin);
  assert.equal((await raw(LINK.exec(sent.at(-1).text)[1])).status, 200);
  // Stopped before it goes: it does not go at all, and the team reads that.
  write("UPDATE connect_links SET asked_at = ? WHERE candidate_id = 'aoife'", iso(-1));
  await call(path, { method: 'POST', using: refused });
  write("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'aoife'"); write('UPDATE service_mail SET next_at = ? WHERE sent_at IS NULL', iso(0));
  const count = sent.length;
  await inside.deliver(env, origin); await inside.deliver(env, origin);
  assert.deepEqual([sent.length, mails().at(-1).why], [count, 'Not sent: its link has ended.']);
  assert.deepEqual((await call(path)).left, 'Application Support is stopped for this customer.');
  assert.equal((await call(path)).connect.word, 'Connect email not sent');
  await call(path, { method: 'POST' }, 409);
  write("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'");
  // Each word of the team, from the row itself.
  const words = async (set, ...args) => { write('UPDATE service_mail SET sent_at = ?, bridge_error = NULL', iso(-2)); write("UPDATE connect_links SET opened_at = NULL, wrong_at = NULL, used_at = NULL, ended_at = NULL, asked_at = ?", iso(-2)); if (set) write(set, ...args); return (await call('/api/staff/candidates/aoife/job-mailbox')).word; };
  assert.deepEqual([await words(), await words('UPDATE connect_links SET opened_at = ?', iso(-1)), await words('UPDATE connect_links SET opened_at = ?1, wrong_at = ?1', iso(-1)), await words('UPDATE connect_links SET ended_at = ?', iso(-1)), await words('UPDATE service_mail SET sent_at = ?', iso(-8))],
    ['Connect email sent', 'Opened', 'Wrong Gmail chosen', 'Link ended', 'Link ended']);
  await mailbox('aoife', 'aoife.jobs@gmail.com', { since: iso(-1) });
  const block = await call('/api/staff/candidates/aoife/job-mailbox');
  assert.deepEqual([block.connect.word, block.word, (await call(path)).left], ['Connected', 'Connected', 'This Gmail is connected already.']);
  write('DELETE FROM job_mailboxes'); write('DELETE FROM connect_links'); write('DELETE FROM service_mail');

  // Who gets none: without a service, being deleted, not at Gmail, an address of the team. And without the two values of Google nobody.
  await customer('dora', { service: false });
  await customer('eve', { jobs: 'eve.jobs@outlook.com' });
  await customer('finn', { jobs: 'admin@example.com' });
  await customer('gail', { jobs: 'gail@gail.example' });
  const left = async (id) => (await call('/api/staff/candidates/' + id + '/connect-email')).left;
  assert.deepEqual([await left('dora'), await left('eve'), await left('finn'), await left('gail')], ["This customer's service has ended.", 'This address is not at Gmail. Use forwarding.', 'This address belongs to the team or the company.', null]);
  write("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('gail', ?)", iso(0));
  assert.equal(await left('gail'), 'This customer asked for their data to be deleted.');
  for (const id of ['dora', 'eve', 'finn', 'gail']) await call('/api/staff/candidates/' + id + '/connect-email', { method: 'POST' }, 409);
  assert.match((await call(path, { method: 'POST', using: { ...env, GRADHARBOUR_GOOGLE_CLIENT_SECRET: '' } }, 503)).error, /^Google connection is not set up yet/);
  write('DELETE FROM service_deletion_requests');
  assert.deepEqual([sent.length, list('SELECT * FROM connect_links').length], [count, 0]);

  // "Applications" for the customers of their roles, "Bookings" and a customer never.
  await call(path, { headers: applier }, 404); await call(path, { method: 'POST', headers: applier }, 404);
  write("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES ('r1', 'aoife', 'Acme', 'Analyst', 'Dublin', 'https://acme.example/1', '', 'approved', ?1, ?1)", iso(-1));
  write("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES ('r1', 'aoife', 'ready-to-apply', ?1, ?1)", iso(-1));
  assert.equal((await call(path, { method: 'POST', headers: applier })).connect.state, 'sent');
  await call('/api/staff/candidates/bob/connect-email', { headers: applier }, 404);
  await call('/api/staff/candidates/aoife/job-mailbox', { headers: applier }, 403);
  for (const headers of [bookings, aoife]) { await call(path, { headers }, 403); await call(path, { method: 'POST', headers }, 403); }
  await call(path, { method: 'DELETE' }, 405);
  write('DELETE FROM connect_links'); write('DELETE FROM service_mail');
}

// ---------- The first customer ----------
// He logs in with a Gmail, has no email for applications, and a forwarding address was made for him that never heard a mail. From the button to the first answer of an employer.
{
  const id = 'first', gmail = 'first.customer@gmail.com', block = () => call('/api/staff/candidates/' + id + '/job-mailbox'), row = async () => (await call('/api/staff/engine')).customers.find((one) => one.id === id).mailbox;
  await customer(id);
  write('UPDATE candidates SET email = ? WHERE id = ?', gmail, id);
  const { secret } = await call('/api/staff/candidates/' + id + '/job-mailbox/address', { method: 'POST', data: { again: false } });
  assert.ok(secret);
  assert.deepEqual([(await block()).left, (await block()).address], [null, gmail]);
  sent.length = 0;
  await call('/api/staff/candidates/' + id + '/connect-email', { method: 'POST' });
  assert.deepEqual([sent.length, sent[0].to], [1, gmail]);
  // The team reads how the email stands, also when a forwarding address waits beside it.
  assert.deepEqual([(await block()).word, (await row()).word], ['Connect email sent', 'Connect email sent']);
  const token = LINK.exec(sent[0].text)[1].split('/').at(-1);
  await raw(place(token));
  assert.equal((await row()).word, 'Opened');
  // Google does not know our two values, or the Gmail API is not switched on: the team can find that out, and nothing is stored.
  const goes = async (name) => { const { state, cookie } = await press(token); return (await raw(callback(state, name), { cookie })).text; };
  logged.length = 0;
  google.down = 401; assert.match(await goes('jobs'), /<h1>Google did not answer</); google.down = null;
  assert.ok(logged.some((line) => /Gmail connection failed:.*401/.test(line)), logged.join());
  assert.match(await goes('unticked'), /<h1>Reading was not allowed</);
  assert.deepEqual(list("SELECT action FROM staff_activity WHERE candidate_id = 'first' AND action LIKE 'Job mailbox: %' AND actor_id <> 'owner' ORDER BY id").map(({ action }) => action), ['Job mailbox: Google gave no connection', 'Job mailbox: reading was not allowed at Google']);
  await goes('private');
  assert.equal((await row()).word, 'Wrong Gmail chosen');
  google.is.first = { name: 'first', address: gmail };
  assert.match(await goes('first'), /<h1>Connected<\/h1><p><strong>first\.customer@gmail\.com</);
  assert.deepEqual([(await block()).word, (await row()).word, (await block()).by, (await block()).canSend], ['Connected', 'Connected', 'google', false]);
  write('DELETE FROM job_mailboxes'); write('DELETE FROM connect_links'); write('DELETE FROM service_mail');
}

// ---------- What arrives lands where a forwarded mail lands ----------
// Three applications of a customer, sent 5 days ago.
const roles = (id) => { for (const company of ['Northwind', 'Adatum', 'Contoso']) {
  const role = company + '-' + id, at = iso(-5);
  write("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?1, ?2, ?3, 'Data Analyst', 'Dublin', ?4, '', 'approved', ?5, ?5)", role, id, company, `https://careers.${company.toLowerCase()}.example/${role}`, at);
  write("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, ?2, 'applied', ?3, ?3)", role, id, at);
  write("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, follow_up_on) VALUES (?1, ?2, 'submitted', '', '', ?3, ?3, ?4, ?5)", 'a-' + role, role, at, day(-5), day(2));
} };
const readAll = async () => { write("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%' OR key = 'applydesk_mail_at'"); await inside.tick(env, iso(Math.floor(Date.now() / 300000) % 2 ? -5 / 1440 : 0)); };
{
  // Greta connected with Google, Fred forwards. The same three employers write the same words to both.
  await customer('greta', { jobs: 'greta.jobs@gmail.com' });
  await customer('fred', { jobs: 'fred.jobs@gmail.com' });
  write("INSERT INTO automation_state (key, value, updated_at) VALUES ('job-inbox-on', '1', ?)", iso(-1));
  const { secret } = await call('/api/staff/candidates/fred/job-mailbox/address', { method: 'POST', data: { again: false } });
  google.is.greta = { name: 'greta', address: 'greta.jobs@gmail.com' };
  const { state, cookie } = await press(await link('greta'));
  assert.match((await raw(callback(state, 'greta'), { cookie })).text, /<h1>Connected</);
  roles('greta'); roles('fred');
  const LETTERS = [['refused', 'talent@northwind.example', 'Your application', 'Thank you for your interest in the Data Analyst role. Unfortunately, you have not been selected for this position.'],
    ['talk', 'talent@adatum.example', 'Interview invitation', 'We would like to invite you to an interview for the Data Analyst role. Please tell us when you are free next week.'],
    ['ask', 'talent@contoso.example', 'Your application', 'Thank you for your application for the Data Analyst role. Please provide a copy of your degree and two references.'],
    ['private', 'mum@family.example', 'Sunday dinner', 'Are you coming on Sunday? Bring the blue folder.']];
  const gmail = ([id, from, subject, text]) => ({ id, threadId: 't-' + id, internalDate: String(Date.now() - 1800000), labelIds: ['INBOX'], snippet: text, text, payload: { mimeType: 'text/plain', filename: '', body: { data: Buffer.from(text).toString('base64url') },
    headers: [{ name: 'From', value: `Team <${from}>` }, { name: 'Subject', value: subject }, { name: 'Message-ID', value: `<${id}@mail.example>` }, { name: 'Authentication-Results', value: `mx.google.com; dmarc=pass header.from=${from.split('@')[1]}` }] } });
  const forward = async (to, mailbox, [id, from, subject, text]) => {
    const envelope = mailbox.replace('@', '+caf_=' + to.replace('@', '=') + '@');
    const bytes = new TextEncoder().encode([`Authentication-Results: mx.cloudflare.net; dkim=pass header.d=${from.split('@')[1]} header.s=s1; spf=pass (mx.cloudflare.net: domain of x) smtp.mailfrom=${envelope}`,
      `From: Team <${from}>`, `To: ${mailbox}`, `Subject: ${subject}`, `Message-ID: <${id}@mail.example>`, 'Content-Type: text/plain; charset=utf-8', '', text].join('\r\n'));
    await worker.email({ from: envelope, to, rawSize: bytes.length, headers: new Headers(), raw: new Response(bytes).body, setReject(reason) { throw new Error(reason); }, async forward() {} }, env);
  };
  google.boxes.greta = LETTERS.map(gmail);
  await readAll();
  for (const letter of LETTERS) await forward(secret, 'fred.jobs@gmail.com', letter);
  const lands = (id) => ({
    mails: list('SELECT sender, subject, state, answer, said, why FROM employer_mails WHERE candidate_id = ? ORDER BY sender', id),
    roles: list('SELECT m.company, a.status, a.follow_up_on AS follow, a.first_interview_at IS NOT NULL AS interview, q.state FROM applications a JOIN matches m ON m.id = a.match_id JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = ? ORDER BY m.company', id),
    updates: list("SELECT m.company, u.category, u.sender, u.subject FROM application_updates u JOIN applications a ON a.id = u.application_id JOIN matches m ON m.id = a.match_id WHERE u.candidate_id = ? ORDER BY m.company, u.category", id),
    tasks: list('SELECT title, due_on AS due, status FROM staff_tasks WHERE candidate_id = ? ORDER BY title', id),
  });
  const greta = lands('greta');
  assert.deepEqual(greta.roles.map(({ company, status, interview, state }) => [company, status, interview, state]), [['Adatum', 'interview', 1, 'reply'], ['Contoso', 'submitted', 0, 'reply'], ['Northwind', 'rejected', 0, 'closed']]);
  assert.deepEqual([greta.mails.length, greta.updates.length, greta.tasks.map(({ title }) => title)], [3, 3, ['Answer needed: Contoso', 'Write down when: interview at Adatum']]);
  assert.deepEqual(lands('fred'), greta, 'the same mails, answers, updates and tasks, whichever way they came');
  // The bell and the timeline of the customer are made out of the same rows. The private mail was never opened in full and nothing of it is kept.
  assert.deepEqual([...new Set(google.opened)].sort(), ['ask', 'refused', 'talk']);
  assert.ok(!/mum@family|Sunday/.test(JSON.stringify(list("SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => list('SELECT * FROM "' + name + '"')))));
  // The same mails once more, by forwarding, for the customer who is connected with Google as well: each counts once.
  const both = (await call('/api/staff/candidates/greta/job-mailbox/address', { method: 'POST', data: { again: false } })).secret;
  for (const letter of LETTERS) await forward(both, 'greta.jobs@gmail.com', letter);
  await readAll();
  assert.deepEqual(lands('greta'), greta);
  // Two mailboxes never mix: a mail in the mailbox of Hugo about an employer that only Greta applied to does nothing for either.
  await customer('hugo', { jobs: 'hugo.jobs@gmail.com' });
  await mailbox('hugo', 'hugo.jobs@gmail.com');
  google.boxes.hugo = [gmail(['mixed', 'talent@contoso.example', 'Your application', 'Unfortunately, you have not been selected for the Data Analyst role at Contoso.'])];
  await readAll();
  assert.deepEqual([lands('hugo').mails, lands('greta')], [[], greta]);
  write('DELETE FROM job_mailboxes'); write('DELETE FROM connect_links');
}

// ---------- When it stops ----------
{
  await customer('ines', { jobs: 'ines.jobs@gmail.com' });
  await mailbox('ines', 'ines.jobs@gmail.com', { since: iso(-0.5) });
  roles('ines');
  const block = () => call('/api/staff/candidates/ines/job-mailbox'), tasks = () => list("SELECT title, status FROM staff_tasks WHERE candidate_id = 'ines'"), token = () => one("SELECT encrypted_token AS t FROM job_mailboxes WHERE candidate_id = 'ines'").t;
  // Google is slow, broken or not there, or it does not know our own two values: nothing is lost by that.
  for (const down of ['never', 500, 401, 400]) { google.down = down; await readAll(); assert.ok(token(), String(down)); }
  google.down = null;
  assert.deepEqual([tasks(), (await block()).word], [[], 'Connected']);
  // The customer took it back at Google: one task for the lead, one email with a new link to our page, however often it is asked.
  google.dead.add('refresh-ines');
  await readAll(); await readAll();
  assert.deepEqual([token(), (await block()).word, (await block()).connect.state, tasks()], ['', 'Stopped', 'waiting', [{ title: 'ApplyJet: reconnect job email for A customer', status: 'todo' }]]);
  write("DELETE FROM service_mail WHERE kind = 'welcome'");
  const before = sent.length;
  await inside.deliver(env, origin); await inside.deliver(env, origin);
  assert.equal(sent.length, before + 1);
  assert.deepEqual([sent.at(-1).to, sent.at(-1).subject], ['ines@example.com', 'Reconnect your job email']);
  assert.ok(!sent.at(-1).text.includes('/dashboard'));
  const again = LINK.exec(sent.at(-1).text)[1].split('/').at(-1);
  // While the tool runs, it asks again after 3 days, not before: the same link, so the one of the first email still opens.
  write("INSERT INTO applydesk_autopilot (candidate_id, running, updated_by, updated_at) VALUES ('ines', 1, 'x', ?)", iso(0));
  await inside.health(env, iso(0.01)); await inside.health(env, iso(1.1));
  assert.equal(sent.length, before + 1);
  await inside.health(env, iso(3.1));
  assert.deepEqual([sent.length, LINK.exec(sent.at(-1).text)[1]], [before + 2, place(again)]);
  assert.equal(tasks().length, 1);
  google.is.ines = { name: 'ines2', address: 'ines.jobs@gmail.com' };
  const { state, cookie } = await press(again);
  assert.match((await raw(callback(state, 'ines'), { cookie })).text, /<h1>Connected</);
  assert.deepEqual([(await block()).word, tasks()[0].status, one("SELECT can_send AS send FROM job_mailboxes WHERE candidate_id = 'ines'").send], ['Connected', 'done', 0]);

  // "Disconnect" of the team: given back to Google and wiped, and nobody is asked to connect it again.
  google.revoked.length = 0;
  const path = '/api/staff/candidates/ines/job-mailbox/google';
  await call(path, { method: 'DELETE', headers: applier }, 403); await call(path, { method: 'DELETE', headers: bookings }, 403);
  const ended = await call(path, { method: 'DELETE', headers: admin });
  assert.deepEqual([ended.revoked, ended.word, ended.by, token(), google.revoked], [true, 'Not connected', null, '', ['refresh-ines2']]);
  await call(path, { method: 'DELETE' }, 409);
  const count = sent.length;
  await inside.health(env, iso(3)); await readAll(); await inside.deliver(env, origin);
  assert.deepEqual([sent.length, tasks().filter(({ status }) => status !== 'done')], [count, []]);

  // What we keep goes: used and ended links after 30 days, and everything with the customer. Their data file has the days and never the link.
  const file = JSON.parse((await raw('/api/application-service/export', { headers: person('ines') })).text);
  assert.deepEqual(Object.keys(file.connectEmail), ['askedAt', 'openedAt', 'connectedAt', 'endedAt']);
  write("UPDATE connect_links SET used_at = ? WHERE candidate_id = 'ines'", iso(-29));
  await inside.retention(env);
  assert.ok(linkRow('ines'));
  write("UPDATE connect_links SET used_at = ? WHERE candidate_id = 'ines'", iso(-31));
  await link('bob', { days: 38 }); await link('aoife', { days: 36 });
  await inside.retention(env);
  assert.deepEqual(['ines', 'bob', 'aoife'].map((id) => Boolean(linkRow(id))), [false, false, true]);
  write('DELETE FROM connect_links'); write('DELETE FROM job_mailboxes'); write('DELETE FROM service_mail');
}

// ---------- Many at once, and the limit of 100 ----------
{
  const many = (data, status = 200, headers) => call('/api/staff/connect-emails', { method: 'POST', data, headers: headers || owner }, status), used = () => one("SELECT value FROM automation_state WHERE key = 'google-connections'")?.value;
  const codes = (answer) => Object.fromEntries(answer.refused.map(({ id, code }) => [id, code]));
  await many({ customers: null, preview: true }, 403, applier); await many({ customers: null, preview: true }, 403, bookings);
  for (const data of [{}, { customers: [] }, { customers: 'aoife' }, { customers: null, preview: 'yes' }]) await many(data, 422);
  for (let i = 0; i < 28; i += 1) await customer('many' + i, { jobs: 'many' + i + '.jobs@gmail.com' });
  await customer('noservice', { service: false, jobs: 'no.service@gmail.com' });
  await customer('outlook', { jobs: 'out.look@outlook.com' });
  await customer('leaves', { jobs: 'leaves.jobs@gmail.com' });
  write("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('leaves', ?)", iso(0));
  await mailbox('many0', 'many0.jobs@gmail.com');
  // First the list, and nothing is written by it.
  const chosen = ['many0', 'many1', 'noservice', 'outlook', 'leaves', 'nobody'], first = await many({ customers: chosen, preview: true });
  assert.deepEqual([first.customers, first.rest], [[{ id: 'many1', name: first.customers[0].name, address: 'many1.jobs@gmail.com' }], 0]);
  assert.deepEqual(codes(first), { many0: 'same', noservice: 'blocked', outlook: 'address', leaves: 'blocked', nobody: 'unknown' });
  assert.equal(one('SELECT COUNT(*) AS n FROM connect_links').n, 0);
  // Then one press. Two people who press at the same moment: one email each.
  const [mine, other] = await Promise.all([many({ customers: chosen }), many({ customers: chosen })]);
  assert.equal(mine.customers.length + other.customers.length, 1);
  assert.deepEqual(list("SELECT candidate_id AS id, kind FROM service_mail WHERE kind = 'connect'"), [{ id: 'many1', kind: 'connect' }]);
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Job mailbox: connect email asked for' AND candidate_id = 'many1'").n, 1);
  // Everybody without a mailbox: 25 in one time and few calls, whoever waits comes with the next press, and nobody twice while the link works.
  calls = 0;
  const all = await many({ customers: null }), rest = await many({ customers: null });
  assert.ok(calls < 40, 'calls to the database: ' + calls);
  assert.deepEqual([all.customers.length, all.rest > 0, codes(all).many1], [25, true, 'soon']);
  assert.ok(rest.customers.length === all.rest && !rest.customers.some(({ id }) => all.customers.some((row) => row.id === id)));
  write('UPDATE connect_links SET asked_at = ?', iso(-1)); write("UPDATE service_mail SET sent_at = ? WHERE kind = 'connect'", iso(-1));
  const again = await many({ customers: null, preview: true });
  assert.deepEqual([again.customers, codes(again).many1], [[], 'asked']);
  assert.equal((await many({ customers: ['many1'], preview: true })).customers.length, 1, 'one who is chosen can get it again');

  // The count: once for a person, also when the customer is deleted, and it names nobody.
  write("DELETE FROM automation_state WHERE key = 'google-connections'");
  const connects = async (id, address) => {
    google.is[id] = { name: id, address };
    const { state, cookie } = await press(await link(id));
    await raw(callback(state, id), { cookie });
  };
  await connects('many2', 'many2.jobs@gmail.com'); await connects('many3', 'many3.jobs@gmail.com');
  await connects('many4', 'another@gmail.com');
  assert.equal(used(), '2');
  await call('/api/staff/candidates/many2/job-mailbox/google', { method: 'DELETE' });
  await connects('many2', 'many2.jobs@gmail.com');
  assert.equal(used(), '2');
  write("DELETE FROM job_mailboxes WHERE candidate_id = 'many2'");
  const control = async () => (await call('/api/staff/engine')).tool.google;
  assert.deepEqual(await control(), { ready: true, used: 2, most: 100 });
  // At 100 no email goes out any more, for one or for many. Somebody who was counted already can still come back.
  write("UPDATE automation_state SET value = '100' WHERE key = 'google-connections'");
  await call('/api/staff/candidates/many3/job-mailbox/google', { method: 'DELETE' });
  write('DELETE FROM connect_links'); write("DELETE FROM service_mail WHERE kind = 'connect'");
  assert.match((await call('/api/staff/candidates/many5/connect-email', { method: 'POST' }, 409)).error, /All 100 Gmail connections are used/);
  const full = await many({ customers: ['many3', 'many5'] });
  assert.deepEqual([full.customers.map(({ id }) => id), codes(full)], [['many3'], { many5: 'full' }]);
  assert.equal((await control()).used, 100);
  await call('/api/staff/connect-emails', { method: 'POST', data: { customers: null, preview: true }, using: { ...env, GRADHARBOUR_GOOGLE_CLIENT_ID: '' } }, 503);
}

// ---------- Two ways to the same mailbox ----------
{
  // Asked for with many others, so the email waits. The customer connects on the dashboard first: the email, with a link that is over by then, does not go.
  await customer('vera'); await customer('wim');
  write("DELETE FROM automation_state WHERE key = 'google-connections'"); // the 100 of the section before
  write("DELETE FROM service_mail WHERE candidate_id IN ('vera', 'wim')");
  await call('/api/staff/connect-emails', { method: 'POST', data: { customers: ['vera', 'wim'] } });
  await mailbox('vera', 'vera@example.com', { since: iso(0.0001) });
  await inside.deliver(env, origin); await inside.deliver(env, origin);
  assert.deepEqual(['vera', 'wim'].map((id) => sent.filter((mail) => mail.to === id + '@example.com' && mail.subject === 'Connect your job email').length), [0, 1]);
  assert.match(one("SELECT bridge_error AS error FROM service_mail WHERE candidate_id = 'vera'").error, /^Not sent: /);
  // Back from Google the page opens at the mailbox. At the top of Details nobody on a phone sees what became of it.
  assert.match((await raw('/api/application-service/mailbox/callback?state=x&code=y', { headers: person('vera') })).headers.get('location'), /\/dashboard\?mailbox=unconnected#mailbox$/);
  // The customer ends it with the own button: one email, in case it was a mistake, and not one every day. The task of the lead stays.
  write("INSERT INTO applydesk_autopilot (candidate_id, running, updated_by, updated_at) VALUES ('vera', 1, 'x', ?)", iso(0));
  await call('/api/application-service/mailbox/disconnect', { method: 'POST', headers: person('vera') });
  for (const days of [0.01, 1.1, 2.2, 3.3]) await inside.health(env, iso(days));
  assert.equal(sent.filter((mail) => mail.to === 'vera@example.com' && mail.subject === 'Reconnect your job email').length, 1, 'whoever ended it is asked once');
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_tasks WHERE candidate_id = 'vera' AND status = 'todo' AND title LIKE '%reconnect job email%'").n, 1);
}

// ---------- The email goes out by itself ----------
{
  // Everybody of the sections before is out of the way. 
  write('DELETE FROM applydesk_autopilot'); write('DELETE FROM connect_links'); write('DELETE FROM service_mail'); write("DELETE FROM automation_state WHERE key LIKE 'connect-%' OR key = 'google-connections'"); write('DELETE FROM job_mailboxes');
  // Two weeks of March without a holiday, so the day this runs on does not matter. The hours of the team are the usual ones, on every day of the week here.
  const when = (days, hour) => new Date(Date.UTC(2026, 2, 2 + days, hour)).toISOString(), noon = (days) => when(days, 13), night = (days) => when(days, 2);
  const run = async (at) => { calls = 0; return inside.self(env, at); };
  write("INSERT OR REPLACE INTO crm_settings (key, value, updated_by, updated_at) VALUES ('support', ?, 'x', ?)", JSON.stringify({ hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '10:00', end: '18:00' })), replyTime: 'within two working days' }), iso(-20));
  // The emails go now, and an email or a link of March would be too old: for the sending both were asked for a minute ago.
  const post = async () => {
    const before = list('SELECT candidate_id AS id, asked_at AS at FROM connect_links');
    write('UPDATE connect_links SET asked_at = ?', iso(-1 / 1440)); write('UPDATE service_mail SET next_at = ? WHERE sent_at IS NULL', iso(-1 / 1440));
    await inside.deliver(env, origin); await inside.deliver(env, origin);
    for (const { id, at } of before) write('UPDATE connect_links SET asked_at = ? WHERE candidate_id = ?', at, id);
  };
  const running = (id, on = 1) => write("INSERT OR REPLACE INTO applydesk_autopilot (candidate_id, running, updated_by, updated_at) VALUES (?, ?, 'x', ?)", id, on, iso(-14));
  const mark = (id) => JSON.parse(one("SELECT value FROM automation_state WHERE key = 'connect-self:' || ?", id)?.value || 'null'), tasks = (id) => list("SELECT title, status, notes FROM staff_tasks WHERE candidate_id = ? AND title LIKE 'Ask for the job Gmail: %'", id);
  const emails = (id) => list("SELECT payload_json AS more FROM service_mail WHERE candidate_id = ? AND kind = 'connect' ORDER BY rowid", id).map(({ more }) => more), went = (id) => sent.filter((mail) => mail.to === id + '@example.com' && /connect your job email/i.test(mail.subject));
  await customer('sela', { jobs: 'sela.jobs@gmail.com' }); await customer('sol', { jobs: 'sol.jobs@outlook.com' }); await customer('sam', { jobs: 'sam.jobs@gmail.com' }); await customer('sid', { jobs: 'sid.jobs@gmail.com' });
  await customer('sue', { jobs: 'sue.jobs@gmail.com' }); await customer('stan', { jobs: 'stan.jobs@gmail.com' }); await customer('sven', { jobs: 'sven.jobs@gmail.com' });
  write("DELETE FROM service_mail WHERE kind = 'welcome'");
  // Nobody applies for anyone yet, or an owner has it off: one question to the database, and nothing goes out.
  assert.deepEqual([await run(noon(0)), calls], [{ asked: [], tasks: 0 }, 1]);
  for (const id of ['sela', 'sol', 'sid', 'sue', 'stan', 'sven']) running(id);
  running('sam', 0);
  await mailbox('sid', 'sid.jobs@gmail.com'); write("UPDATE job_mailboxes SET disconnected_at = ? WHERE candidate_id = 'sid'", iso(-14)); // the way of a mailbox that stopped
  write("INSERT INTO job_inboxes (candidate_id, secret_hash, heard_at) VALUES ('sue', 'h', ?)", iso(-14)); // forwards already
  write("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('stan', ?)", iso(-14));
  const sven = await call('/api/staff/candidates/sven/connect-email', { method: 'POST' }); // asked by a person
  assert.equal(sven.connect.state, 'sent');
  write("UPDATE connect_links SET asked_at = ? WHERE candidate_id = 'sven'", when(-1, 13));
  const team = await call('/api/staff/engine/defaults');
  const off = await call('/api/staff/engine/defaults', { method: 'PUT', data: { version: team.version, change: { team: { autoConnect: false } } } });
  assert.deepEqual([await run(noon(0)), calls], [{ asked: [], tasks: 0 }, 1]);
  await call('/api/staff/engine/defaults', { method: 'PUT', data: { version: off.version, change: { team: { autoConnect: true } } } });
  // Started late in the evening: the email goes out with the start. Who is not at Gmail gets none, and whoever has the customer reads why.
  const first = await run(night(0));
  assert.ok(calls <= 14, 'calls: ' + calls);
  assert.deepEqual(first, { asked: ['sela'], tasks: 1 });
  assert.deepEqual([emails('sela'), emails('sol'), tasks('sol').map(({ title, status }) => [title, status]), mark('sela').step, mark('sven').step], [[null], [], [['Ask for the job Gmail: A customer', 'todo']], 1, 1]);
  assert.match(tasks('sol')[0].notes, /not at Gmail.*free Gmail only for job applications.*Email for applications/s);
  assert.deepEqual([await run(night(0)), calls], [{ asked: [], tasks: 0 }, 1], 'and not once more in the next run');
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Job mailbox: connect email, by itself'").n, 1);
  await post();
  assert.deepEqual(went('sela').map(({ subject }) => subject), ['Connect your job email']);
  const old = LINK.exec(went('sela')[0].text)[1];
  assert.equal((await raw(old)).status, 200);
  // The reminder waits 3 days and for the hours of the team. It says that it is one, has a link of its own, and the old one leads to a page that says so.
  assert.deepEqual((await run(noon(2))).asked, ['sven'], 'the email of a person was the first one');
  assert.deepEqual([await run(night(4)), emails('sela').length], [{ asked: [], tasks: 0 }, 1]);
  assert.deepEqual((await run(noon(4))).asked, ['sela']);
  assert.deepEqual(emails('sela'), [null, '{"again":true}']);
  await post();
  assert.deepEqual(went('sela').map(({ subject }) => subject), ['Connect your job email', 'Reminder: connect your job email']);
  assert.match(went('sela')[1].text, /Your Gmail is not connected yet\. This is a new link; the one before does not work any more\./);
  const fresh = LINK.exec(went('sela')[1].text)[1];
  assert.match((await raw(old)).text, DEAD);
  assert.equal((await raw(fresh)).status, 200);
  // Three more days: one task for whoever has the customer, and nothing more after that, however long it takes.
  let made = 0;
  for (let days = 5; days < 19; days += 1) made += (await run(noon(days))).tasks;
  assert.deepEqual([tasks('sela').length, tasks('sven').length, tasks('sol').length, made, emails('sela').length, emails('sven').length], [1, 1, 1, 2, 2, 2]);
  assert.deepEqual([mark('sela').step, mark('sela').next], [3, null]);
  assert.match(tasks('sela')[0].notes, /Two emails with the button went to A customer/);
  // The Gmail is connected: the task closes by itself.
  google.is.sela = { name: 'sela', address: 'sela.jobs@gmail.com' };
  const { state, cookie } = await press(fresh.split('/').at(-1));
  assert.match((await raw(callback(state, 'sela'), { cookie })).text, /<h1>Connected</);
  assert.equal(tasks('sela')[0].status, 'done');
  // Somebody writes down a Gmail: the email with the button goes by itself, without a person.
  write("UPDATE customer_addresses SET jobs_email = 'sol.jobs@gmail.com' WHERE candidate_id = 'sol'");
  assert.deepEqual((await run(noon(20))).asked.concat(emails('sol').length), ['sol', 1]);
  assert.deepEqual(['sam', 'sid', 'sue', 'stan'].map((id) => [emails(id).length, tasks(id).length, mark(id)]), Array(4).fill([0, 0, null]));
  // What the customer's window says: it goes by itself, and "Not connected" instead of the steps for Cloudflare.
  await call('/api/staff/candidates/sam/job-mailbox/address', { method: 'POST', data: { again: false } });
  write("DELETE FROM automation_state WHERE key = 'job-inbox-on'");
  const block = await call('/api/staff/candidates/sam/job-mailbox');
  assert.deepEqual([block.word, block.self, block.left], ['Not connected', true, null]);
  assert.equal((await call('/api/staff/engine')).customers.find((one) => one.id === 'sam').mailbox.word, 'Not connected', 'and the list in Control says the same');
  assert.equal((await call('/api/staff/candidates/sam/job-mailbox', { using: { ...env, GRADHARBOUR_GOOGLE_CLIENT_ID: '' } })).word, 'Not switched on yet');
  write('DELETE FROM applydesk_autopilot');
}

// ---------- Nothing leaks ----------
// Everything above, looked at once more: no link, no permission of Google and no value of ours is in an answer, the log or the activity log, and no address of a wrong Gmail anywhere.
{
  const activity = JSON.stringify(list('SELECT * FROM staff_activity')), tokens = [...given, ...sent.map(({ text }) => /\/connect-email\/([\w-]{43})/.exec(text || '')?.[1]).filter(Boolean)], secrets = /refresh-[a-z]|access-[a-z]|client-secret|v{40}|c{40}/;
  assert.ok(answers.length > 200 && logged.length && tokens.length > 10);
  for (const [where, text] of [['answers', answers.join('\n')], ['log', logged.join('\n')], ['activity', activity]]) {
    assert.ok(!secrets.test(text), where + ': ' + secrets.exec(text)?.[0]);
    // The page itself has its own address in its form; that is the only place.
    const open = where === 'answers' ? text.split('\n').filter((line) => !line.startsWith('/connect-email/') && !line.startsWith('/api/application-service/mailbox/callback')).join('\n') : text;
    for (const token of tokens) assert.ok(!open.includes(token), where + ' has a link');
  }
  assert.ok(!/@gmail\.com/.test(logged.join('\n') + activity));
  assert.ok(!/another@gmail\.com/.test(JSON.stringify(list("SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => list('SELECT * FROM "' + name + '"')))));
}

say('Connecting a Gmail by a link: the key, reading only, the expected address, to Google and back, the page, the email, what arrives, when it stops, many at once, the limit of 100, and the email that goes out by itself');
