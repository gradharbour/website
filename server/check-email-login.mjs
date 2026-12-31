import assert from 'node:assert/strict';
import { createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Email accounts next to Google: the log-in page parts, Create account (name, email, password and a 6-digit code that
// confirms the email), Sign in with the password, the pause after wrong passwords, Forgot password, code limits,
// sessions, team members, the private pilot and plain form posts without JavaScript. The code sender is faked here.
// Every password typed here is checked at the end: none may be stored or logged as typed.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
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
const passwordKey = 'p'.repeat(32);
const resendKey = 're_' + 'r'.repeat(36);
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'staff@example.com',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'email-check-client', GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'email-check-secret' };

const RULE = 'Use at least 8 characters, with a letter and a number.';
const WRONG = 'Email or password is not right.';
const PAUSE = 'Too many wrong passwords. Wait 15 minutes, or reset your password.';
const TEAM = 'Team members log in with Google.';
const EXPIRED = 'This code has expired. Ask for a new one.';
const PILOT = 'This account cannot use GradHarbour yet. If you think this is a mistake, use the contact form on our website.';
const TAKEN = 'This email already has a GradHarbour account. Log in, or reset your password.';
const HASH = /^pbkdf2-sha256\$20000\$[\w-]{22}\$[\w-]{43}$/;
const typed = new Set();

// The code sender gets the email, the code, the minutes and what the code is for, never a name or a password.
// Resend gets the sender, the address, the subject and the text, with its key in the Authorization header.
const sent = [];
const resent = [];
let senderAnswer = 'ok';
let resendAnswer = 'ok';
globalThis.fetch = async (url, options) => {
  if (url === 'https://api.resend.com/emails') {
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.authorization, 'Bearer ' + resendKey);
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body).sort(), ['from', 'html', 'subject', 'text', 'to']);
    assert.equal(body.from, 'GradHarbour <noreply@gradharbour.example>');
    assert(options.signal instanceof AbortSignal, 'a Resend call that hangs is given up');
    if (resendAnswer === 'throw') throw new TypeError('network down');
    if (resendAnswer === 'timeout') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    if (resendAnswer === 'redirect') return new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/emails' } });
    if (resendAnswer === 'refuse') return Response.json({ name: 'daily_quota_exceeded', message: 'Daily quota reached.' }, { status: 429 });
    resent.push(body);
    return Response.json({ id: 'email-' + resent.length });
  }
  assert.equal(url, sender, 'email accounts only call the code senders');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'follow');
  const body = JSON.parse(options.body);
  assert.equal(body.key, mailKey);
  assert.deepEqual(Object.keys(body).sort(), ['code', 'key', 'minutes', 'purpose', 'to']);
  assert(['create', 'reset'].includes(body.purpose), 'every code email says what it is for');
  if (senderAnswer === 'throw') throw new TypeError('network down');
  if (senderAnswer === 'refuse') return Response.json({ ok: false, error: 'Mail quota reached.' });
  sent.push(body);
  return Response.json({ ok: true });
};
const logs = [];
for (const level of ['warn', 'error']) {
  const write = console[level];
  console[level] = (...args) => { logs.push(args); write(...args); };
}

let nextIp = 1;
function call(path, { method = 'POST', data, form, cookie, from = origin, json = true, ip } = {}) {
  const headers = { origin: from, 'CF-Connecting-IP': ip || '198.51.100.' + nextIp++ };
  if (json) headers.accept = 'application/json';
  if (cookie) headers.cookie = cookie;
  let body;
  for (const value of [data?.password, form?.password]) if (typeof value === 'string' && value) typed.add(value);
  if (data) { headers['content-type'] = 'application/json'; body = JSON.stringify(data); }
  if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
  return worker.fetch(new Request(origin + path, { method, headers, body }), env);
}
const page = async (path, base = origin) => (await worker.fetch(new Request(base + path), env)).text();
const setCookie = (response, name) => response.headers.getSetCookie().find((value) => value.startsWith(name + '='));
const pair = (cookie) => cookie.split(';')[0];
const errorOf = async (response) => (await response.json()).error;
const otherCode = (code) => (code === '000000' ? '111111' : '000000');
const count = (table, where = '1', ...args) => sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...args).n;
const codesFor = (email) => count('account_email_codes', 'email = ?', email);
const accountOf = (email) => sql.prepare('SELECT * FROM account_passwords WHERE email = ?').get(email);
const failuresOf = (email) => sql.prepare('SELECT * FROM account_password_failures WHERE email = ?').get(email);
const sessionUser = async (session) => (await (await worker.fetch(new Request(origin + '/api/session', { headers: { cookie: pair(session) } }), env)).json()).user;
const logged = (email, action, method) => sql.prepare('SELECT * FROM staff_activity WHERE actor_email = ? AND action = ?').all(email, action)
  .some((row) => Object.values(row).some((value) => typeof value === 'string' && value.includes('"method":"' + method + '"')));
const tables = sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
const stored = (text) => tables.some((table) => sql.prepare(`SELECT * FROM "${table}"`).all()
  .some((row) => Object.values(row).some((value) => typeof value === 'string' && value.includes(text))));
// The stored hash, worked out again with Node's own crypto: PBKDF2-SHA256 over the NFKC password, sealed with HMAC-SHA256.
const seal = (password, salt, rounds, key = passwordKey) => createHmac('sha256', key)
  .update(pbkdf2Sync(Buffer.from(password.normalize('NFKC')), Buffer.from(salt, 'base64url'), rounds, 32, 'sha256')).digest('base64url');
function sealedFor(hash, password) {
  const [scheme, rounds, salt, sealed] = hash.split('$');
  return scheme === 'pbkdf2-sha256' && sealed === seal(password, salt, Number(rounds));
}

async function askCode(path, data, ip) {
  const before = sent.length;
  const response = await call(path, { data, ip });
  assert.equal(response.status, 200, await response.clone().text());
  const cookie = setCookie(response, '__Host-gh_email');
  assert.match(cookie, /^__Host-gh_email=[\w-]{43}; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/);
  assert.equal(sent.length, before + 1);
  const mail = sent.at(-1);
  assert.equal(mail.to, data.email.trim().toLowerCase());
  assert.match(mail.code, /^\d{6}$/);
  assert.equal(mail.minutes, 10);
  assert.equal(mail.purpose, path === '/auth/email/reset' ? 'reset' : 'create');
  return { body: await response.json(), cookie: pair(cookie), code: mail.code };
}
const askCreate = (name, email, password, ip) => askCode('/auth/email/create', { name, email, password }, ip);
const askReset = (email, password, ip) => askCode('/auth/email/reset', { email, password }, ip);
const finish = (asked, code = asked.code) => call('/auth/email/finish', { data: { code }, cookie: asked.cookie });
const signIn = (email, password, ip) => call('/auth/email/sign-in', { data: { email, password }, ip });
// A signed-in answer: the dashboard to go to and a 12-hour session cookie, which this returns.
async function opened(response) {
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { signedIn: true, redirect: '/dashboard' });
  const session = setCookie(response, '__Host-gh_session');
  assert.match(session, /^__Host-gh_session=[\w-]{43}; Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax$/);
  return pair(session);
}
const makeAccount = async (name, email, password) => opened(await finish(await askCreate(name, email, password)));
async function refused(response, status, message) {
  assert.equal(response.status, status);
  assert.equal(await errorOf(response), message);
}

// Not set up: Google only, and every email route answers 404. A short or reused key, another sender or another origin
// keep email accounts off.
let html = await page('/login');
assert.match(html, /<a class="gh-google" href="\/auth\/sign-in">/);
assert.match(html, /data-login-title>Log in</);
assert.match(html, /Your first log-in creates your account\./);
// One word for the way in (Deepak, 9 Dec 2026): the menu and the page say "Log in", never "Sign in" or "Sign up".
assert.equal((html.match(/<a href="\/login" data-account-link>Log in<\/a>/g) || []).length, 2, 'menu and mobile menu say Log in');
assert.doesNotMatch(html, />[^<]*\b(?:Sign in|Sign up|sign-in)\b[^<]*</i);
assert.doesNotMatch(html, /gh-login-hint/, 'Google only: the line above the button already says it');
assert.doesNotMatch(html, /placeholder=/, 'no example inside any box');
assert.match(html, /<meta name="description" content="Log in to follow every job GradHarbour applies to for you\. New here\? Google creates your account\.">/);
assert.doesNotMatch(html, /data-login-views|data-login-switch|id="sign-in"|id="code"|email-sign-in/);
const anyStep = { name: 'Some One', email: 'someone@example.com', password: 'harbour2026', code: '123456' };
for (const path of ['/auth/email/create', '/auth/email/reset', '/auth/email/finish', '/auth/email/sign-in']) {
  await refused(await call(path, { data: anyStep }), 404, 'Email accounts are not available yet. Continue with Google.');
}
const emailPage = async (base) => /data-login-views/.test(await page('/login', base));
env.GRADHARBOUR_LOGIN_MAIL_URL = sender;
env.GRADHARBOUR_PASSWORD_KEY = passwordKey;
env.GRADHARBOUR_LOGIN_MAIL_KEY = 'too-short';
assert.equal(await emailPage(), false, 'a short mail key keeps email accounts off');
env.GRADHARBOUR_LOGIN_MAIL_KEY = mailKey;
env.GRADHARBOUR_LOGIN_MAIL_URL = 'https://example.com/macros/s/' + 'x'.repeat(40) + '/exec';
assert.equal(await emailPage(), false, 'only an Apps Script sender is used');
env.GRADHARBOUR_LOGIN_MAIL_URL = sender;
delete env.GRADHARBOUR_PASSWORD_KEY;
assert.equal(await emailPage(), false, 'no password key, no email accounts');
env.GRADHARBOUR_PASSWORD_KEY = 'p'.repeat(31);
assert.equal(await emailPage(), false, 'a short password key keeps email accounts off');
env.GRADHARBOUR_PASSWORD_KEY = mailKey;
assert.equal(await emailPage(), false, 'the password key must differ from the mail key');
await refused(await call('/auth/email/sign-in', { data: anyStep }), 404, 'Email accounts are not available yet. Continue with Google.');
env.GRADHARBOUR_PASSWORD_KEY = passwordKey;
assert.equal(await emailPage('https://other.example'), false, 'only the site origin offers email accounts');
assert.equal(await emailPage(), true);
assert.equal(sent.length, 0);
console.log('Passed email accounts staying off until the sender, both keys and the site origin are set.');

// Set up: customers get Log in / Create account, the four email steps and "Welcome back"; the team log-in keeps Google only.
html = await page('/login');
assert.match(html, /data-login-title>Welcome back</);
for (const part of ['<a class="gh-google" href="/auth/sign-in">', 'data-login-switch', '<form id="sign-in"', '<form id="create"',
  '<form id="forgot"', '<form id="code"', 'action="/auth/email/sign-in"', 'action="/auth/email/create"', 'action="/auth/email/reset"',
  'action="/auth/email/finish"', 'autocomplete="current-password"', 'autocomplete="new-password"', 'autocomplete="one-time-code"',
  'Forgot password?', 'At least 8 characters, with a letter and a number.', 'href="/dashboard-tour"', '<script defer src="/login.js?v=']) {
  assert(html.includes(part), 'the log-in page has ' + part);
}
assert.doesNotMatch(html, /Your first log-in creates your account|google-only|strong password|password strength/i);
// Under the Google button a new person reads that Google makes the account; every button and link says Log in.
assert(html.includes('<p class="gh-login-sub gh-login-hint">New here? Google creates your account.</p>'));
for (const part of ['data-login-go="sign-in">Log in</a>', 'type="submit">Log in</button>', 'data-login-go="sign-in">Back to log in</a>']) {
  assert(html.includes(part), 'the log-in page has ' + part);
}
assert.doesNotMatch(html, />[^<]*\b(?:Sign in|Sign up|sign-in)\b[^<]*</i);
// No example inside the boxes (Deepak, 9 Dec 2026): each box has only its label, Name, Email, Password.
assert.doesNotMatch(html, /placeholder=/);
for (const label of ['for="create-name">Name<', 'for="signin-email">Email<', 'for="create-email">Email<', 'for="forgot-email">Email<']) {
  assert(html.includes(label), 'the log-in page has the label ' + label);
}
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'every id on the log-in page is unique');
for (const [, target] of html.matchAll(/\s(?:for|aria-describedby)="([^"]+)"/g)) assert(ids.includes(target), target + ' points at an element');
{
  const staffPage = await page('/login?area=staff');
  assert.match(staffPage, /data-login-title>Team log-in</);
  assert.match(staffPage, /<a class="gh-google" href="\/auth\/sign-in\?area=staff">/);
  assert.doesNotMatch(staffPage, /data-login-views|data-login-switch|id="code"|dashboard-tour|customer-only|Your first log-in/);
  // The team's second page, /staff/app, has the same log-in, and it leads back there.
  assert.equal(await page('/login?area=app'), staffPage.replace('/auth/sign-in?area=staff', '/auth/sign-in?area=app'));
}
const script = await page('/login.js');
assert.match(script, /requestSubmit/);
assert.match(script, /Welcome back/);
console.log('Passed the log-in page parts for customers and the team log-in.');

// A link in an email keeps its place through the log-in (QA 23 Dec 2026, I7). The browser brings the part after the # to the
// log-in page, which has steps of its own there, so login.js keeps it in this browser tab, for the team and for customers
// apart. staff-views.js (check-command-centre.mjs) and portal.js open it once.
{
  const tab = new Map();
  const sessionStorage = { getItem: (key) => tab.get(key) ?? null, setItem: (key, value) => { tab.set(key, value); }, removeItem: (key) => { tab.delete(key); } };
  const visit = (search, hash) => { tab.clear(); new Function('document', 'location', 'sessionStorage', script)({ querySelector: () => null }, { search, hash }, sessionStorage); return Object.fromEntries(tab); };
  assert.deepEqual(visit('?area=staff', '#apply-queue?match=role-1'), { 'gh-place-staff': '#apply-queue?match=role-1' });
  assert.deepEqual(visit('?area=staff', '#apply-queue?live=0c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f'), { 'gh-place-staff': '#apply-queue?live=0c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f' }, 'an alert opens its form after the log-in');
  assert.deepEqual(visit('?area=app', '#form/0c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f'), { 'gh-place-app': '#form/0c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f' }, 'and the same in the app');
  assert.deepEqual([visit('?area=app', '#c/a%20b/jobs'), visit('?area=app', '#<b>'), visit('?area=app', '')], [{ 'gh-place-app': '#c/a%20b/jobs' }, {}, {}]);
  assert.deepEqual(visit('', '#services'), { 'gh-place': '#services' });
  assert.deepEqual(visit('', '#applications?company=Synthetic+Co&status=interview'), { 'gh-place': '#applications?company=Synthetic+Co&status=interview' });
  // The steps of the log-in page itself, and anything that is no place, are not kept.
  for (const hash of ['', '#', '#sign-in', '#create', '#forgot', '#code', '#main', '#<b>x</b>', '#/other', '#services?x="y"']) assert.deepEqual(visit('', hash), {}, hash);
  const portal = (await page('/portal.js')).replace(/\r/g, '');
  const [open] = portal.match(/try \{\n  const place = sessionStorage[\s\S]+?\n\}[^\n]*/);
  const arrive = (hash, kept, search = '') => {
    tab.clear();
    if (kept) tab.set('gh-place', kept);
    let address = '/dashboard' + search + hash;
    new Function('location', 'history', 'sessionStorage', open)({ pathname: '/dashboard', search, hash }, { replaceState: (state, title, url) => { address = url; } }, sessionStorage);
    assert.equal(tab.size, 0, 'it is used once');
    return address;
  };
  assert.equal(arrive('#profile', '#services'), '/dashboard#services', 'the log-in itself opens Profile; the place that was asked for wins');
  assert.equal(arrive('', '#cv'), '/dashboard#cv');
  assert.equal(arrive('#matches', '#services'), '/dashboard#matches', 'an address with a place of its own stays');
  assert.equal(arrive('#profile', null), '/dashboard#profile');
  assert.ok(portal.indexOf(open) < portal.indexOf('function navigate('), 'before the page reads its address');
}
console.log('Passed keeping the place of a link through the log-in.');

// Create account and Forgot password refuse GET, other sites, other formats, bad emails, missing names, weak or long
// passwords and team members. The trap field sends nothing.
const aoife = { name: 'Aoife Byrne', email: 'aoife.test@example.com', password: 'harbour2026' };
assert.equal((await call('/auth/email/create', { method: 'GET' })).status, 405);
assert.equal((await call('/auth/email/create', { data: aoife, from: 'https://evil.example' })).status, 403);
let response = await worker.fetch(new Request(origin + '/auth/email/create', { method: 'POST', body: aoife.email,
  headers: { origin, accept: 'application/json', 'content-type': 'text/plain', 'CF-Connecting-IP': '192.0.2.40' } }), env);
assert.equal(response.status, 415);
await refused(await call('/auth/email/create', { data: { ...aoife, email: 'not-an-email' } }), 422, 'Enter a valid email address.');
await refused(await call('/auth/email/create', { data: { ...aoife, name: '   ' } }), 422, 'Enter your name.');
await refused(await call('/auth/email/create', { data: { ...aoife, name: 'x'.repeat(81) } }), 422, 'Use a shorter name (80 characters at most).');
for (const password of ['', 'harb26', 'harbourside', '2026202620']) {
  await refused(await call('/auth/email/create', { data: { ...aoife, password } }), 422, RULE);
  await refused(await call('/auth/email/reset', { data: { email: aoife.email, password } }), 422, RULE);
}
await refused(await call('/auth/email/create', { data: { ...aoife, password: 'a1'.repeat(101) } }), 422, 'Use a shorter password (200 characters at most).');
for (const email of ['owner@example.com', 'Staff@Example.com']) {
  await refused(await call('/auth/email/create', { data: { ...aoife, email } }), 403, TEAM);
  await refused(await call('/auth/email/reset', { data: { email, password: aoife.password } }), 403, TEAM);
}
response = await call('/auth/email/create', { data: { ...aoife, email: 'bot@example.com', website: 'https://spam.example' } });
assert.equal(response.status, 200);
assert.deepEqual(await response.json(), { sent: true, minutes: 10 });
assert.equal(response.headers.getSetCookie().length, 0);
assert.equal(sent.length, 0);
assert.equal(count('account_email_codes'), 0);
console.log('Passed refusing other sites, other formats, bad emails, missing names, weak passwords, team members and the trap.');

// Create account: the new password waits on the code row, hashed and sealed, and becomes an account only with the right
// code. Only keyed hashes are stored, and the code works only in the browser that asked for it.
const created = await askCreate(aoife.name, aoife.email, aoife.password);
assert.deepEqual(created.body, { sent: true, email: aoife.email, minutes: 10 });
const waiting = sql.prepare('SELECT * FROM account_email_codes').get();
assert.equal(waiting.email, aoife.email);
assert.equal(waiting.tries, 0);
assert.equal(waiting.purpose, 'create');
assert.equal(waiting.name, aoife.name);
assert.match(waiting.code_hash, /^[\w-]{43}$/);
assert.match(waiting.password_hash, HASH);
assert(sealedFor(waiting.password_hash, aoife.password), 'the waiting password is a sealed PBKDF2 hash');
assert(!stored(aoife.password), 'the password itself is never stored');
assert(!Object.values(waiting).includes(created.code), 'the code itself is never stored');
assert.notEqual(waiting.token_hash, created.cookie.split('=')[1], 'the browser token is stored as a hash');
assert.equal(Date.parse(waiting.expires_at) - Date.parse(waiting.created_at), 600000);
assert.equal(count('account_passwords'), 0, 'no account before the code is right');
await refused(await signIn(aoife.email, aoife.password), 401, WRONG);
assert.equal(failuresOf(aoife.email).failures, 1);
await refused(await call('/auth/email/finish', { data: { code: created.code } }), 400, EXPIRED);
await refused(await call('/auth/email/finish', { data: { code: '12ab' }, cookie: created.cookie }), 422, 'Enter the 6-digit code from the email.');
await refused(await finish(created, otherCode(created.code)), 400, 'That code is not right. Check the email and try again.');
assert.equal(sql.prepare('SELECT tries FROM account_email_codes').get().tries, 1);

// The right code (spaces are fine) makes the account once, opens a 12-hour session and logs the sign-in as email.
response = await finish(created, ' ' + created.code.slice(0, 3) + ' ' + created.code.slice(3) + ' ');
let session = await opened(response);
assert.match(setCookie(response, '__Host-gh_email'), /^__Host-gh_email=; Path=\/; Max-Age=0;/);
assert.equal(count('account_email_codes'), 0, 'a used code is deleted');
let account = accountOf(aoife.email);
assert.equal(account.name, aoife.name);
assert.match(account.password_hash, HASH);
assert(sealedFor(account.password_hash, aoife.password));
assert.equal(account.created_at, account.updated_at);
assert.equal(failuresOf(aoife.email), undefined, 'a confirmed password clears wrong-password counts');
assert.match(sql.prepare('SELECT account_id FROM account_sessions').get().account_id, /^email:[a-f0-9]{64}$/);
const aoifeId = sql.prepare('SELECT account_id FROM account_sessions').get().account_id;
let customer = await sessionUser(session);
assert.equal(customer.email, aoife.email);
assert.equal(customer.name, aoife.name);
assert.equal(customer.isStaff, false);
assert(logged(aoife.email, 'Signed in', 'email'));
assert.equal((await finish(created)).status, 400, 'a code works once');
assert.equal((await worker.fetch(new Request(origin + '/dashboard', { headers: { cookie: session } }), env)).status, 200);
console.log('Passed Create account: the hashed password waits for the code, wrong codes, one use, the session cookie.');

// Sign in: the email and password open a session (the email in any case), and both a wrong password and an unknown
// email get the same answer.
response = await worker.fetch(new Request(origin + '/api/auth/sign-out', { method: 'POST', headers: { origin, cookie: session } }), env);
assert.equal(response.status, 303);
assert.equal(count('account_sessions'), 0);
assert(logged(aoife.email, 'Signed out', 'email'));
assert.equal(await sessionUser(session), null);
response = await signIn(aoife.email, aoife.password);
session = await opened(response);
assert.equal(setCookie(response, '__Host-gh_email'), undefined);
customer = await sessionUser(session);
assert.equal(customer.email, aoife.email);
assert.equal(customer.name, aoife.name);
assert(logged(aoife.email, 'Signed in', 'password'));
await opened(await signIn('  AOIFE.Test@Example.COM ', aoife.password));
await refused(await signIn(aoife.email, 'harbour2025'), 401, WRONG);
await refused(await signIn('nobody.test@example.com', aoife.password), 401, WRONG);
await refused(await signIn(aoife.email, 'h2'.repeat(101)), 401, WRONG);
await refused(await signIn(aoife.email, ''), 422, 'Enter your password.');
await refused(await signIn('nope', aoife.password), 422, 'Enter a valid email address.');
assert.equal((await call('/auth/email/sign-in', { method: 'GET' })).status, 405);
assert.equal((await call('/auth/email/sign-in', { data: aoife, from: 'https://evil.example' })).status, 403);
assert.equal(failuresOf(aoife.email).failures, 2);
await opened(await signIn(aoife.email, aoife.password));
assert.equal(failuresOf(aoife.email), undefined, 'signing in clears wrong-password counts');
// The same password typed another way (a composed or a decomposed é) is the same password.
await makeAccount('Cafe Test', 'cafe.test@example.com', 'Café2026');
await opened(await signIn('cafe.test@example.com', 'Café2026'));
// Letters of any alphabet count as letters.
await makeAccount('Olena Test', 'olena.test@example.com', 'пароль2026');
console.log('Passed Sign in: any case of the email, one answer for wrong passwords and unknown emails, NFKC passwords.');

// Five wrong passwords in a row pause sign-in for that email for 15 minutes, with the same answers for an email that has
// no account. The pause holds even for the right password; after it, counting starts again.
for (const [email, right] of [[aoife.email, aoife.password], ['never.made@example.com', 'anything1']]) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    await refused(await signIn(email, 'wrong-pass-' + attempt), attempt < 5 ? 401 : 429, attempt < 5 ? WRONG : PAUSE);
  }
  const pause = failuresOf(email);
  assert.equal(pause.failures, 0);
  const left = Date.parse(pause.paused_until) - Date.now();
  assert(left > 14 * 60000 && left <= 15 * 60000, 'a 15-minute pause');
  await refused(await signIn(email, right), 429, PAUSE);
}
sql.prepare('UPDATE account_password_failures SET paused_until = ? WHERE email = ?').run(new Date(Date.now() - 1000).toISOString(), aoife.email);
await refused(await signIn(aoife.email, 'wrong-pass-6'), 401, WRONG);
assert.equal(failuresOf(aoife.email).failures, 1);
await opened(await signIn(aoife.email, aoife.password));
assert.equal(failuresOf(aoife.email), undefined);
// Counts go a day after the last wrong try.
sql.prepare('INSERT INTO account_password_failures (email, failures, paused_until, updated_at) VALUES (?, 2, NULL, ?)')
  .run('stale.test@example.com', new Date(Date.now() - 2 * 86400000).toISOString());
await refused(await signIn('someone.else@example.com', 'wrong-pass-1'), 401, WRONG);
assert.equal(failuresOf('stale.test@example.com'), undefined);
// 20 sign-in tries per IP in 15 minutes.
const busyIp = '203.0.113.20';
for (let n = 0; n < 20; n++) await refused(await signIn('ip' + n + '.signin@example.com', 'wrong-pass-1', busyIp), 401, WRONG);
await refused(await signIn(aoife.email, aoife.password, busyIp), 429, 'Too many attempts. Try again in a few minutes.');
console.log('Passed the 15-minute pause after 5 wrong passwords, for accounts and unknown emails alike, and the IP limit.');

// Forgot password: the new password waits for the code; the old one works until then. The right code saves it, keeps the
// name, clears wrong-password counts and ends every other session of the account.
const otherBrowser = await opened(await signIn(aoife.email, aoife.password));
await refused(await signIn(aoife.email, 'wrong-pass-1'), 401, WRONG);
const resetAsk = await askReset(aoife.email, 'newHarbour77');
assert.deepEqual(resetAsk.body, { sent: true, email: aoife.email, minutes: 10 });
const resetRow = sql.prepare('SELECT * FROM account_email_codes WHERE email = ?').get(aoife.email);
assert.equal(resetRow.purpose, 'reset');
assert.equal(resetRow.name, null);
assert(sealedFor(resetRow.password_hash, 'newHarbour77'));
await refused(await signIn(aoife.email, 'newHarbour77'), 401, WRONG);
assert(count('account_sessions', 'account_id = ?', aoifeId) >= 2);
session = await opened(await finish(resetAsk));
assert.equal(count('account_sessions', 'account_id = ?', aoifeId), 1, 'a new password ends the other sessions');
assert.equal(await sessionUser(otherBrowser), null);
assert.equal((await sessionUser(session)).name, aoife.name, 'a new password keeps the name');
assert.equal(failuresOf(aoife.email), undefined);
assert(sealedFor(accountOf(aoife.email).password_hash, 'newHarbour77'));
await refused(await signIn(aoife.email, aoife.password), 401, WRONG);
aoife.password = 'newHarbour77';
await opened(await signIn(aoife.email, aoife.password));
// Forgot password for an email with no account gets the same answers, and the code makes the account.
const stranger = await askReset('new.person@example.com', 'firstPass9');
assert.deepEqual(stranger.body, { sent: true, email: 'new.person@example.com', minutes: 10 });
assert.equal((await sessionUser(await opened(await finish(stranger)))).name, 'new.person@example.com');
assert.equal(accountOf('new.person@example.com').name, null);
await opened(await signIn('new.person@example.com', 'firstPass9'));
// Create account for an email that already has one says so (in any letter case), sends no code and changes nothing: the
// person logs in or resets the password (Deepak, 9 Dec 2026).
const sentBefore = sent.length;
const codesBefore = codesFor(aoife.email);
const aoifeBefore = accountOf(aoife.email);
for (const email of [aoife.email, ' ' + aoife.email.toUpperCase() + ' ', 'new.person@example.com']) {
  response = await call('/auth/email/create', { data: { name: 'Aoife B.', email, password: 'thirdPass33' } });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: TAKEN, taken: true });
  assert.equal(response.headers.getSetCookie().length, 0, 'no code cookie');
}
assert.equal(sent.length, sentBefore, 'no code email');
assert.equal(codesFor(aoife.email), codesBefore);
assert.deepEqual(accountOf(aoife.email), aoifeBefore);
await opened(await signIn(aoife.email, aoife.password));
// The IP limit counts these answers too, so nobody can test many emails from one address.
for (let attempt = 1; attempt <= 5; attempt++) {
  assert.equal((await call('/auth/email/create', { data: { name: 'Probe', email: aoife.email, password: 'harbour2026' }, ip: '203.0.113.77' })).status, 409);
}
assert.equal((await call('/auth/email/create', { data: { name: 'Probe', email: 'probe.next@example.com', password: 'harbour2026' }, ip: '203.0.113.77' })).status, 429);
assert.equal(codesFor('probe.next@example.com'), 0);
// IPv6 counts per /64: new last groups do not reset the limit, another /64 is counted on its own, and an IPv4 address
// written the IPv6 way still counts on its own.
for (const ip of ['2001:db8:5:6::1', '2001:0db8:0005:0006:aaaa::2', '2001:db8:5:6:ffff:1:2:3', '2001:DB8:5:6::4', '2001:db8:5:6::5']) {
  assert.equal((await call('/auth/email/create', { data: { name: 'Probe', email: aoife.email, password: 'harbour2026' }, ip })).status, 409, ip);
}
assert.equal((await call('/auth/email/create', { data: { name: 'Probe', email: aoife.email, password: 'harbour2026' }, ip: '2001:db8:5:6::9' })).status, 429);
assert.equal((await call('/auth/email/create', { data: { name: 'Probe', email: aoife.email, password: 'harbour2026' }, ip: '2001:db8:5:7::9' })).status, 409);
for (let n = 1; n <= 5; n++) {
  assert.equal((await call('/auth/email/create', { data: { name: 'Probe', email: aoife.email, password: 'harbour2026' }, ip: '::ffff:203.0.113.' + (100 + n) })).status, 409);
}
console.log('Passed Forgot password, and Create account for an email that already has an account or none.');

// Five wrong codes end a code, an old code stops after 10 minutes, and a code from another browser does not work.
const locked = await askCreate('Niamh Test', 'niamh.test@example.com', 'harbour2026');
for (let attempt = 1; attempt <= 5; attempt++) {
  response = await finish(locked, otherCode(locked.code));
  assert.equal(response.status, attempt < 5 ? 400 : 429);
}
assert.equal(await errorOf(response), 'Too many wrong codes. Ask for a new one.');
await refused(await finish(locked), 400, EXPIRED);
assert.equal(accountOf('niamh.test@example.com'), undefined);
const late = await askCreate('Ciara Test', 'ciara.test@example.com', 'harbour2026');
sql.prepare('UPDATE account_email_codes SET expires_at = ? WHERE email = ?').run(new Date(Date.now() - 1000).toISOString(), 'ciara.test@example.com');
await refused(await finish(late), 400, EXPIRED);
const browserOne = await askCreate('Saoirse Test', 'saoirse.test@example.com', 'harbour2026');
const browserTwo = await askCreate('Saoirse Test', 'saoirse.test@example.com', 'harbour2026');
if (browserOne.code !== browserTwo.code) assert.equal((await finish(browserTwo, browserOne.code)).status, 400);
assert.equal(accountOf('saoirse.test@example.com'), undefined);
console.log('Passed five-try lockout, 10-minute expiry and codes tied to one browser.');

// Limits: 3 codes an hour and 8 a day for one email (Create account and Forgot password together), no new code after 15
// wrong tries in a day, 5 code emails per IP in 15 minutes.
const busy = 'busy.test@example.com';
const age = (email, ms) => sql.prepare('UPDATE account_email_codes SET created_at = ? WHERE email = ?').run(new Date(Date.now() - ms).toISOString(), email);
for (let n = 0; n < 3; n++) await askCreate('Busy Test', busy, 'harbour2026');
await refused(await call('/auth/email/create', { data: { name: 'Busy Test', email: busy, password: 'harbour2026' } }), 429,
  'We sent several codes to this email. Check your inbox and spam folder, or try again later.');
await refused(await call('/auth/email/reset', { data: { email: busy, password: 'harbour2026' } }), 429,
  'We sent several codes to this email. Check your inbox and spam folder, or try again later.');
age(busy, 2 * 3600000);
for (let n = 0; n < 3; n++) await askReset(busy, 'harbour2026');
age(busy, 2 * 3600000);
for (let n = 0; n < 2; n++) await askCreate('Busy Test', busy, 'harbour2026');
age(busy, 2 * 3600000);
assert.equal(codesFor(busy), 8);
assert.equal((await call('/auth/email/create', { data: { name: 'Busy Test', email: busy, password: 'harbour2026' } })).status, 429, 'eight codes a day at most');
age(busy, 25 * 3600000);
await askCreate('Busy Test', busy, 'harbour2026');
assert.equal(codesFor(busy), 1, 'codes older than a day are cleared');
const guesser = 'guess.test@example.com';
await askCreate('Guess Test', guesser, 'harbour2026');
sql.prepare('UPDATE account_email_codes SET tries = 15 WHERE email = ?').run(guesser);
assert.equal((await call('/auth/email/reset', { data: { email: guesser, password: 'harbour2026' } })).status, 429);
const sameIp = '203.0.113.7';
for (let n = 0; n < 5; n++) await askCreate('Ip Test', 'ip' + n + '.test@example.com', 'harbour2026', sameIp);
await refused(await call('/auth/email/reset', { data: { email: 'ip5.test@example.com', password: 'harbour2026' }, ip: sameIp }), 429,
  'Too many attempts. Try again in a few minutes.');
assert.equal(codesFor('ip5.test@example.com'), 0);
console.log('Passed the hourly, daily, wrong-try and per-IP code limits.');

// A refused or failed send leaves no code behind, says so, and the log line names no email address.
const warnings = [];
const warn = console.warn;
console.warn = (...args) => warnings.push(args);
try {
  for (const answer of ['refuse', 'throw']) {
    senderAnswer = answer;
    response = await call('/auth/email/create', { data: { name: 'Fail Test', email: 'fail.test@example.com', password: 'harbour2026' } });
    await refused(response, 503, 'We could not send the email just now. Try again, or continue with Google.');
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

// Resend (Deepak, 9 Dec 2026: codes come from GradHarbour <noreply@ the site's domain>, not the company Gmail). A key in
// another format is ignored. When Resend refuses or fails, the company Gmail sends the same code; when both fail, no code
// is left behind. The email carries the code and what it is for, never the name or the password.
env.GRADHARBOUR_RESEND_KEY = 'not-a-resend-key';
await askCreate('Gmail Still', 'gmail.still@example.com', 'harbour2026');
assert.equal(resent.length, 0, 'a key in another format is not used');
env.GRADHARBOUR_RESEND_KEY = resendKey;
try {
  let gmailBefore = sent.length;
  response = await call('/auth/email/create', { data: { name: 'Resend Test', email: ' Resend.Test@example.com ', password: 'harbour2026' } });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(sent.length, gmailBefore, 'the company Gmail sends nothing when Resend takes the code');
  assert.equal(resent.length, 1);
  let mail = resent.at(-1);
  assert.deepEqual(mail.to, ['resend.test@example.com']);
  assert.match(mail.subject, /^\d{6} is your GradHarbour code$/);
  const resendCode = mail.subject.slice(0, 6);
  assert(mail.text.includes(resendCode) && mail.html.includes(resendCode));
  assert.match(mail.text, /to confirm your email: \d{6}\n\nIt works for 10 minutes\./);
  assert(!JSON.stringify(mail).includes('Resend Test') && !JSON.stringify(mail).includes('harbour2026'), 'no name or password in the email');
  await opened(await finish({ cookie: pair(setCookie(response, '__Host-gh_email')) }, resendCode));
  response = await call('/auth/email/reset', { data: { email: 'resend.test@example.com', password: 'harbour2027' } });
  assert.equal(response.status, 200);
  assert.equal(resent.length, 2);
  mail = resent.at(-1);
  assert.match(mail.text, /to set your new password: \d{6}\n\nIt works for 10 minutes\. If you did not ask for a new password/);
  await opened(await finish({ cookie: pair(setCookie(response, '__Host-gh_email')) }, mail.subject.slice(0, 6)));
  await opened(await signIn('resend.test@example.com', 'harbour2027'));
  // Akshay's QA, 10 Dec 2026: a Resend call that times out or answers with a redirect also falls back to Gmail,
  // and each fallback is counted for Operations (Messages, "not emailed").
  const heldBefore = sql.prepare("SELECT COALESCE(SUM(total), 0) AS n FROM mail_held_counts WHERE name = 'code_mail_resend_failed'").get().n;
  for (const answer of ['refuse', 'throw', 'timeout', 'redirect']) {
    resendAnswer = answer;
    gmailBefore = sent.length;
    const resentBefore = resent.length;
    const asked = await askCreate('Fallback Test', 'fallback.' + answer + '@example.com', 'harbour2026');
    assert.equal(resent.length, resentBefore);
    assert.equal(sent.length, gmailBefore + 1, 'the company Gmail sends the code instead');
    await opened(await finish(asked));
  }
  assert.equal(sql.prepare("SELECT COALESCE(SUM(total), 0) AS n FROM mail_held_counts WHERE name = 'code_mail_resend_failed'").get().n, heldBefore + 4);
  assert(JSON.stringify(logs).includes('timeout'), 'a timeout is logged as a timeout');
  assert(!JSON.stringify(logs).includes('fallback.'), 'the log names no email address');
  assert(!JSON.stringify(logs).includes(resendKey), 'the Resend key is never logged');
  resendAnswer = 'refuse';
  senderAnswer = 'refuse';
  response = await call('/auth/email/create', { data: { name: 'Both Fail', email: 'both.fail@example.com', password: 'harbour2026' } });
  await refused(response, 503, 'We could not send the email just now. Try again, or continue with Google.');
  assert.equal(response.headers.getSetCookie().length, 0);
  assert.equal(codesFor('both.fail@example.com'), 0);
} finally {
  resendAnswer = 'ok';
  senderAnswer = 'ok';
  delete env.GRADHARBOUR_RESEND_KEY;
}
assert(!stored(resendKey), 'the Resend key is never in the database');
console.log('Passed code emails from noreply@ through Resend, with the company Gmail when Resend refuses or fails.');

// Without JavaScript the forms post normally: redirects on success, a page with a way back to the same step on errors.
let before = sent.length;
response = await call('/auth/email/create', { form: { name: 'Form Test', email: 'form.test@example.com', password: 'harbour2026', website: '' }, json: false });
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), '/login#code');
assert.equal(sent.length, before + 1);
const formCookie = pair(setCookie(response, '__Host-gh_email'));
const formCode = sent.at(-1).code;
response = await call('/auth/email/finish', { form: { code: otherCode(formCode) }, cookie: formCookie, json: false });
assert.equal(response.status, 400);
let issue = await response.text();
assert.match(issue, /That code is not right\. Check the email and try again\./);
assert.match(issue, /href="\/login#code"/);
response = await call('/auth/email/finish', { form: { code: formCode }, cookie: formCookie, json: false });
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), origin + '/dashboard');
assert.equal((await sessionUser(setCookie(response, '__Host-gh_session'))).email, 'form.test@example.com');
for (const [path, form, status, message, retry] of [
  ['/auth/email/create', { name: '', email: 'form.test@example.com', password: 'harbour2026' }, 422, 'Enter your name\\.', '/login#create'],
  ['/auth/email/reset', { email: 'form.test@example.com', password: 'short' }, 422, 'Use at least 8 characters, with a letter and a number\\.', '/login#forgot'],
  ['/auth/email/sign-in', { email: 'form.test@example.com', password: 'wrong-pass-1' }, 401, 'Email or password is not right\\.', '/login'],
  ['/auth/email/create', { name: 'Form Test', email: 'form.test@example.com', password: 'harbour2026' }, 409, 'This email already has a GradHarbour account\\. Log in, or reset your password\\.', '/login'],
]) {
  response = await call(path, { form, json: false });
  assert.equal(response.status, status);
  issue = await response.text();
  assert.match(issue, new RegExp(message));
  assert.match(issue, new RegExp('href="' + retry + '"'));
}
response = await call('/auth/email/sign-in', { form: { email: 'form.test@example.com', password: 'harbour2026' }, json: false });
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), origin + '/dashboard');
assert.equal((await sessionUser(setCookie(response, '__Host-gh_session'))).email, 'form.test@example.com');
console.log('Passed the account forms without JavaScript.');

// An email that already has a customer record opens that record. Someone who joins the team later must use Google, and a
// wrong password still gets the usual answer. The private pilot lets in only invited people.
sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run('google-123', 'Returning@Example.com', new Date().toISOString());
// Create account gets the same answer as for an email account (it does not show how the person signs in); Reset password
// adds a password to the customer record.
response = await call('/auth/email/create', { data: { name: 'Returning Person', email: 'returning@example.com', password: 'harbour2026' } });
assert.equal(response.status, 409);
assert.deepEqual(await response.json(), { error: TAKEN, taken: true });
assert.equal(accountOf('returning@example.com'), undefined);
assert.equal((await sessionUser(await opened(await finish(await askReset('returning@example.com', 'harbour2026'))))).id, 'google-123');
assert.equal((await sessionUser(await opened(await signIn('returning@example.com', 'harbour2026')))).id, 'google-123');
await makeAccount('Later Staff', 'later.staff@example.com', 'harbour2026');
const pendingStaff = await askReset('later.staff@example.com', 'harbour2027');
env.HIREBRIDGE_STAFF_EMAILS = 'staff@example.com,later.staff@example.com';
await refused(await signIn('later.staff@example.com', 'harbour2026'), 403, TEAM);
await refused(await signIn('later.staff@example.com', 'wrong-pass-1'), 401, WRONG);
await refused(await finish(pendingStaff), 403, TEAM);
assert(sealedFor(accountOf('later.staff@example.com').password_hash, 'harbour2026'), 'a refused code changes nothing');
env.HIREBRIDGE_STAFF_EMAILS = 'staff@example.com';
env.GRADHARBOUR_MODE = 'pilot';
const outsider = await askCreate('Outside Person', 'outsider@example.com', 'harbour2026');
before = count('account_sessions');
await refused(await finish(outsider), 403, PILOT);
await refused(await signIn(aoife.email, aoife.password), 403, PILOT);
assert.equal(count('account_sessions'), before);
assert.equal(accountOf('outsider@example.com'), undefined);
delete env.GRADHARBOUR_MODE;
console.log('Passed returning customers, people who join the team later, and the private pilot.');

// A hash with fewer rounds than today's still works and is rehashed at sign-in. A hash in another format, or sealed with
// another key, never matches: a copy of the database is no use without the password key.
const at = new Date().toISOString();
const salt = randomBytes(16).toString('base64url');
const addAccount = (email, hash) => sql.prepare('INSERT INTO account_passwords (email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
  .run(email, 'Old Account', hash, at, at);
addAccount('old.hash@example.com', 'pbkdf2-sha256$1000$' + salt + '$' + seal('oldHarbour1', salt, 1000));
await opened(await signIn('old.hash@example.com', 'oldHarbour1'));
const rehashed = accountOf('old.hash@example.com').password_hash;
assert.match(rehashed, HASH);
assert(sealedFor(rehashed, 'oldHarbour1'));
await opened(await signIn('old.hash@example.com', 'oldHarbour1'));
assert.equal(accountOf('old.hash@example.com').password_hash, rehashed, 'a current hash is left alone');
addAccount('odd.hash@example.com', 'bcrypt$12$' + 'x'.repeat(53));
await refused(await signIn('odd.hash@example.com', 'oddHarbour1'), 401, WRONG);
addAccount('other.key@example.com', 'pbkdf2-sha256$20000$' + salt + '$' + seal('harbour2026', salt, 20000, 'q'.repeat(32)));
await refused(await signIn('other.key@example.com', 'harbour2026'), 401, WRONG);
console.log('Passed rehashing older hashes and refusing hashes in another format or under another key.');

// Nothing typed as a password is stored or logged, and the password key is never in the database.
assert(typed.size >= 10);
for (const password of typed) assert(!stored(password), 'a password is stored as typed');
assert(!stored(passwordKey));
assert(!logs.some((args) => [...typed].some((password) => JSON.stringify(args).includes(password))), 'a password was logged');
console.log('Passed: no password is stored or logged as typed.');
