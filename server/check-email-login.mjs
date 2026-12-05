import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Email log-in next to Google: the log-in page parts, the code email, limits, wrong and old codes, sessions,
// team members, the private pilot and plain form posts without JavaScript. The code sender is faked here.
const sql = new DatabaseSync(':memory:');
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

const origin = 'https://gradharbour.example';
const sender = 'https://script.google.com/macros/s/' + 'x'.repeat(40) + '/exec';
const mailKey = 'k'.repeat(32);
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'staff@example.com',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'email-check-client', GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'email-check-secret' };

const sent = [];
let senderAnswer = 'ok';
globalThis.fetch = async (url, options) => {
  assert.equal(url, sender, 'email log-in only calls the code sender');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'follow');
  const body = JSON.parse(options.body);
  assert.equal(body.key, mailKey);
  if (senderAnswer === 'throw') throw new TypeError('network down');
  if (senderAnswer === 'refuse') return Response.json({ ok: false, error: 'Mail quota reached.' });
  sent.push(body);
  return Response.json({ ok: true });
};

let nextIp = 1;
function call(path, { method = 'POST', data, form, cookie, from = origin, json = true, ip } = {}) {
  const headers = { origin: from, 'CF-Connecting-IP': ip || '198.51.100.' + nextIp++ };
  if (json) headers.accept = 'application/json';
  if (cookie) headers.cookie = cookie;
  let body;
  if (data) { headers['content-type'] = 'application/json'; body = JSON.stringify(data); }
  if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
  return worker.fetch(new Request(origin + path, { method, headers, body }), env);
}
const page = async (path, base = origin) => (await worker.fetch(new Request(base + path), env)).text();
const setCookie = (response, name) => response.headers.getSetCookie().find((value) => value.startsWith(name + '='));
const pair = (cookie) => cookie.split(';')[0];
const otherCode = (code) => (code === '000000' ? '111111' : '000000');
const codesFor = (email) => sql.prepare('SELECT COUNT(*) AS n FROM account_email_codes WHERE email = ?').get(email).n;
const sessionUser = async (session) => (await (await worker.fetch(new Request(origin + '/api/session', { headers: { cookie: pair(session) } }), env)).json()).user;
const logged = (email, action, method) => sql.prepare('SELECT * FROM staff_activity WHERE actor_email = ? AND action = ?').all(email, action)
  .some((row) => Object.values(row).some((value) => typeof value === 'string' && value.includes('"method":"' + method + '"')));
async function askCode(email, ip) {
  const before = sent.length;
  const response = await call('/auth/email/start', { data: { email }, ip });
  assert.equal(response.status, 200, await response.clone().text());
  const cookie = setCookie(response, '__Host-gh_email');
  assert.match(cookie, /^__Host-gh_email=[\w-]{43}; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/);
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1).to, email);
  assert.match(sent.at(-1).code, /^\d{6}$/);
  assert.equal(sent.at(-1).minutes, 10);
  return { body: await response.json(), cookie: pair(cookie), code: sent.at(-1).code };
}

// Not set up: Google only, and the email routes answer 404. A short key, another sender or another origin keep it off.
let html = await page('/login');
assert.match(html, /<a class="gh-google" href="\/auth\/sign-in">/);
assert.match(html, /data-login-title>Log in or sign up</);
assert.doesNotMatch(html, /data-email-start|id="code"|email-sign-in/);
let response = await call('/auth/email/start', { data: { email: 'someone@example.com' } });
assert.equal(response.status, 404);
assert.equal((await response.json()).error, 'Email log-in is not available yet. Continue with Google.');
env.GRADHARBOUR_LOGIN_MAIL_KEY = 'too-short';
env.GRADHARBOUR_LOGIN_MAIL_URL = sender;
assert.doesNotMatch(await page('/login'), /data-email-start/);
env.GRADHARBOUR_LOGIN_MAIL_KEY = mailKey;
env.GRADHARBOUR_LOGIN_MAIL_URL = 'https://example.com/macros/s/' + 'x'.repeat(40) + '/exec';
assert.doesNotMatch(await page('/login'), /data-email-start/);
env.GRADHARBOUR_LOGIN_MAIL_URL = sender;
assert.doesNotMatch(await page('/login', 'https://other.example'), /data-email-start/);
assert.equal(sent.length, 0);
console.log('Passed email log-in staying off until the sender, key and site origin are set.');

// Set up: the customer page has the email form and the code step; the team page keeps Google only.
html = await page('/login');
assert.match(html, /data-email-start/);
assert.match(html, /<form id="code"/);
assert.match(html, /New here\?/);
assert.match(html, /<script defer src="\/login.js"><\/script>/);
{
  const staffPage = await page('/login?area=staff');
  assert.match(staffPage, /data-login-title>Team log-in</);
  assert.match(staffPage, /<a class="gh-google" href="\/auth\/sign-in\?area=staff">/);
  assert.doesNotMatch(staffPage, /data-email-start|id="code"|New here\?|dashboard-tour|customer-only/);
}
assert.match(await page('/login.js'), /requestSubmit/);
console.log('Passed the log-in page parts for customers and the team log-in.');

// Asking for a code: GET, other sites, other formats, bad emails and team members are refused. The trap field sends nothing.
assert.equal((await call('/auth/email/start', { method: 'GET' })).status, 405);
assert.equal((await call('/auth/email/start', { data: { email: 'a@example.com' }, from: 'https://evil.example' })).status, 403);
response = await worker.fetch(new Request(origin + '/auth/email/start', { method: 'POST', body: 'a@example.com',
  headers: { origin, accept: 'application/json', 'content-type': 'text/plain', 'CF-Connecting-IP': '192.0.2.40' } }), env);
assert.equal(response.status, 415);
assert.equal((await call('/auth/email/start', { data: { email: 'not-an-email' } })).status, 422);
for (const email of ['owner@example.com', 'Staff@Example.com']) {
  response = await call('/auth/email/start', { data: { email } });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, 'Team members log in with Google.');
}
response = await call('/auth/email/start', { data: { email: 'bot@example.com', website: 'https://spam.example' } });
assert.equal(response.status, 200);
assert.deepEqual(await response.json(), { sent: true, minutes: 10 });
assert.equal(response.headers.getSetCookie().length, 0);
assert.equal(sent.length, 0);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_email_codes').get().n, 0);
console.log('Passed refusing other sites, other formats, bad emails, team members and the trap field.');

// A code email: only keyed hashes are stored, and the code works only in the browser that asked for it.
const first = await askCode('aoife.test@example.com');
assert.deepEqual(first.body, { sent: true, email: 'aoife.test@example.com', minutes: 10 });
const stored = sql.prepare('SELECT * FROM account_email_codes').get();
assert.equal(stored.email, 'aoife.test@example.com');
assert.equal(stored.tries, 0);
assert.match(stored.code_hash, /^[\w-]{43}$/);
assert(!Object.values(stored).includes(first.code), 'the code itself is never stored');
assert.notEqual(stored.token_hash, first.cookie.split('=')[1], 'the browser token is stored as a hash');
assert.equal(Date.parse(stored.expires_at) - Date.parse(stored.created_at), 600000);
response = await call('/auth/email/finish', { data: { code: first.code } });
assert.equal(response.status, 400);
assert.equal((await response.json()).error, 'This code has expired. Ask for a new one.');
response = await call('/auth/email/finish', { data: { code: '12ab' }, cookie: first.cookie });
assert.equal(response.status, 422);
assert.equal((await response.json()).error, 'Enter the 6-digit code from the email.');
response = await call('/auth/email/finish', { data: { code: otherCode(first.code) }, cookie: first.cookie });
assert.equal(response.status, 400);
assert.equal((await response.json()).error, 'That code is not right. Check the email and try again.');
assert.equal(sql.prepare('SELECT tries FROM account_email_codes').get().tries, 1);

// The right code (spaces are fine) signs in once, opens a 12-hour session and logs the sign-in as email.
response = await call('/auth/email/finish', { data: { code: ' ' + first.code.slice(0, 3) + ' ' + first.code.slice(3) + ' ' }, cookie: first.cookie });
assert.equal(response.status, 200);
assert.deepEqual(await response.json(), { signedIn: true, redirect: '/dashboard.html#profile' });
const session = setCookie(response, '__Host-gh_session');
assert.match(session, /^__Host-gh_session=[\w-]{43}; Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax$/);
assert.match(setCookie(response, '__Host-gh_email'), /^__Host-gh_email=; Path=\/; Max-Age=0;/);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_email_codes').get().n, 0, 'a used code is deleted');
assert.match(sql.prepare('SELECT account_id FROM account_sessions').get().account_id, /^email:[a-f0-9]{64}$/);
const customer = await sessionUser(session);
assert.equal(customer.email, 'aoife.test@example.com');
assert.equal(customer.isStaff, false);
assert(logged('aoife.test@example.com', 'Signed in', 'email'));
assert.equal((await call('/auth/email/finish', { data: { code: first.code }, cookie: first.cookie })).status, 400, 'a code works once');
const dashboard = await worker.fetch(new Request(origin + '/dashboard.html', { headers: { cookie: pair(session) } }), env);
assert.equal(dashboard.status, 200);
response = await worker.fetch(new Request(origin + '/api/auth/sign-out', { method: 'POST', headers: { origin, cookie: pair(session) } }), env);
assert.equal(response.status, 303);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n, 0);
assert(logged('aoife.test@example.com', 'Signed out', 'email'));
assert.equal(await sessionUser(session), null);
console.log('Passed asking for a code, wrong codes, signing in once, the session cookie and signing out.');

// Five wrong codes end a code, an old code stops after 10 minutes, and a code from another browser does not work.
const locked = await askCode('niamh.test@example.com');
for (let attempt = 1; attempt <= 5; attempt++) {
  response = await call('/auth/email/finish', { data: { code: otherCode(locked.code) }, cookie: locked.cookie });
  assert.equal(response.status, attempt < 5 ? 400 : 429);
}
assert.equal((await response.json()).error, 'Too many wrong codes. Ask for a new one.');
assert.equal((await call('/auth/email/finish', { data: { code: locked.code }, cookie: locked.cookie })).status, 400);
const late = await askCode('ciara.test@example.com');
sql.prepare('UPDATE account_email_codes SET expires_at = ? WHERE email = ?').run(new Date(Date.now() - 1000).toISOString(), 'ciara.test@example.com');
response = await call('/auth/email/finish', { data: { code: late.code }, cookie: late.cookie });
assert.equal(response.status, 400);
assert.equal((await response.json()).error, 'This code has expired. Ask for a new one.');
const browserOne = await askCode('saoirse.test@example.com');
const browserTwo = await askCode('saoirse.test@example.com');
if (browserOne.code !== browserTwo.code) {
  assert.equal((await call('/auth/email/finish', { data: { code: browserOne.code }, cookie: browserTwo.cookie })).status, 400);
}
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n, 0);
console.log('Passed five-try lockout, 10-minute expiry and codes tied to one browser.');

// Limits: 3 codes an hour and 8 a day for one email, no new code after 15 wrong tries in a day, 5 sends per IP in 15 minutes.
const busy = 'busy.test@example.com';
const age = (email, ms) => sql.prepare('UPDATE account_email_codes SET created_at = ? WHERE email = ?').run(new Date(Date.now() - ms).toISOString(), email);
for (let n = 0; n < 3; n++) await askCode(busy);
response = await call('/auth/email/start', { data: { email: busy } });
assert.equal(response.status, 429);
assert.equal((await response.json()).error, 'We sent several codes to this email. Check your inbox and spam folder, or try again later.');
age(busy, 2 * 3600000);
for (let n = 0; n < 3; n++) await askCode(busy);
age(busy, 2 * 3600000);
for (let n = 0; n < 2; n++) await askCode(busy);
age(busy, 2 * 3600000);
assert.equal(codesFor(busy), 8);
assert.equal((await call('/auth/email/start', { data: { email: busy } })).status, 429, 'eight codes a day at most');
age(busy, 25 * 3600000);
await askCode(busy);
assert.equal(codesFor(busy), 1, 'codes older than a day are cleared');
const guesser = 'guess.test@example.com';
await askCode(guesser);
sql.prepare('UPDATE account_email_codes SET tries = 15 WHERE email = ?').run(guesser);
assert.equal((await call('/auth/email/start', { data: { email: guesser } })).status, 429);
const sameIp = '203.0.113.7';
for (let n = 0; n < 5; n++) await askCode('ip' + n + '.test@example.com', sameIp);
response = await call('/auth/email/start', { data: { email: 'ip5.test@example.com' }, ip: sameIp });
assert.equal(response.status, 429);
assert.equal(codesFor('ip5.test@example.com'), 0);
console.log('Passed the hourly, daily, wrong-try and per-IP limits.');

// A refused or failed send leaves no code behind, says so, and the log line names no email address.
const warnings = [];
const warn = console.warn;
console.warn = (...args) => warnings.push(args);
try {
  for (const answer of ['refuse', 'throw']) {
    senderAnswer = answer;
    response = await call('/auth/email/start', { data: { email: 'fail.test@example.com' } });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'We could not send the email just now. Try again, or continue with Google.');
    assert.equal(response.headers.getSetCookie().length, 0);
  }
} finally {
  console.warn = warn;
  senderAnswer = 'ok';
}
assert.equal(codesFor('fail.test@example.com'), 0);
assert.equal(warnings.length, 2);
assert(!JSON.stringify(warnings).includes('fail.test'), 'the warning names no email address');
console.log('Passed refused and failed code emails.');

// Without JavaScript the forms post normally: redirects on success, a page with a way back on errors.
let before = sent.length;
response = await call('/auth/email/start', { form: { email: 'form.test@example.com', website: '' }, json: false });
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), '/login#code');
assert.equal(sent.length, before + 1);
const formCookie = pair(setCookie(response, '__Host-gh_email'));
const formCode = sent.at(-1).code;
response = await call('/auth/email/finish', { form: { code: otherCode(formCode) }, cookie: formCookie, json: false });
assert.equal(response.status, 400);
const issue = await response.text();
assert.match(issue, /That code is not right\. Check the email and try again\./);
assert.match(issue, /href="\/login#code"/);
response = await call('/auth/email/finish', { form: { code: formCode }, cookie: formCookie, json: false });
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), origin + '/dashboard.html#profile');
assert.equal((await sessionUser(setCookie(response, '__Host-gh_session'))).email, 'form.test@example.com');
response = await call('/auth/email/start', { form: { email: 'nope' }, json: false });
assert.equal(response.status, 422);
assert.match(await response.text(), /href="\/login"/);
console.log('Passed the log-in forms without JavaScript.');

// An email that already has a customer record opens that record. Someone who joins the team later must use Google.
sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run('google-123', 'returning@example.com', new Date().toISOString());
const returning = await askCode('returning@example.com');
response = await call('/auth/email/finish', { data: { code: returning.code }, cookie: returning.cookie });
assert.equal(response.status, 200);
assert.equal((await sessionUser(setCookie(response, '__Host-gh_session'))).id, 'google-123');
const joining = await askCode('later.staff@example.com');
env.HIREBRIDGE_STAFF_EMAILS = 'staff@example.com,later.staff@example.com';
response = await call('/auth/email/finish', { data: { code: joining.code }, cookie: joining.cookie });
assert.equal(response.status, 403);
assert.equal((await response.json()).error, 'Team members log in with Google.');
env.HIREBRIDGE_STAFF_EMAILS = 'staff@example.com';

// The private pilot lets in only invited people.
env.GRADHARBOUR_MODE = 'pilot';
const outsider = await askCode('outsider@example.com');
before = sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n;
response = await call('/auth/email/finish', { data: { code: outsider.code }, cookie: outsider.cookie });
assert.equal(response.status, 403);
assert.equal((await response.json()).error, 'This account has no access to the private GradHarbour pilot.');
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n, before);
delete env.GRADHARBOUR_MODE;
console.log('Passed returning customers, people who join the team later, and the private pilot.');
