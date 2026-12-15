import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Google log-in from start to end, with a test signing key in place of Google's: a person with no GradHarbour account
// logs in with Google and the account is made (Deepak, 9 Dec 2026: there is no separate sign-up step). Logging in again
// opens the same account, and a Google log-in with an email that already has an account opens that account, never a
// second one. A Google answer that is not verified opens nothing.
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
const client = 'google-check-client';
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'staff@example.com',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: client, GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'google-check-secret' };

// Google's two answers: the signing keys and the code exchange. The ID token is signed with the test key.
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'check-key', alg: 'RS256', use: 'sig' };
const base64url = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
function idToken(claims) {
  const head = base64url({ alg: 'RS256', kid: 'check-key', typ: 'JWT' }) + '.' + base64url(claims);
  return head + '.' + createSign('RSA-SHA256').update(head).sign(privateKey).toString('base64url');
}
let next;
globalThis.fetch = async (url, options = {}) => {
  if (url === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [jwk] });
  assert.equal(url, 'https://oauth2.googleapis.com/token', 'the log-in only calls Google');
  const body = new URLSearchParams(options.body);
  assert.equal(body.get('client_id'), client);
  assert.equal(body.get('code'), next.code);
  assert.equal(body.get('redirect_uri'), origin + '/auth/google/callback');
  assert.match(body.get('code_verifier'), /^[\w-]{20,}$/);
  return Response.json({ id_token: idToken(next.claims) });
};
const warnings = [];
console.warn = (...args) => warnings.push(args);

const cookieOf = (response, name) => response.headers.getSetCookie().map((line) => line.split(';')[0])
  .find((pair) => pair.startsWith(name + '='))?.slice(name.length + 1);
const get = (path, cookie) => worker.fetch(new Request(origin + path, { headers: cookie ? { cookie } : {}, redirect: 'manual' }), env);

// One Google log-in: Log in, Google's page (skipped here), back to GradHarbour. Returns the answer and the session cookie.
let codes = 0;
async function googleLogIn(person, change = {}) {
  const start = await get('/auth/sign-in');
  assert.equal(start.status, 303);
  const google = new URL(start.headers.get('location'));
  assert.equal(google.origin + google.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(google.searchParams.get('prompt'), 'select_account');
  const state = google.searchParams.get('state');
  assert.equal(cookieOf(start, '__Host-gh_login'), state);
  const second = Math.floor(Date.now() / 1000);
  next = { code: 'code-' + ++codes, claims: { iss: 'https://accounts.google.com', aud: client, azp: client,
    nonce: google.searchParams.get('nonce'), iat: second, exp: second + 600, email_verified: true, ...person, ...change } };
  const back = await get('/auth/google/callback?state=' + state + '&code=' + next.code, '__Host-gh_login=' + state);
  return { back, session: cookieOf(back, '__Host-gh_session') };
}
const openDashboard = (session) => worker.fetch(new Request(origin + '/api/account', { method: 'POST',
  headers: { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', cookie: '__Host-gh_session=' + session },
  body: '{}' }), env);
const records = (email) => sql.prepare('SELECT id, email FROM candidates WHERE email = ? COLLATE NOCASE').all(email).map((row) => ({ ...row }));

// A new person: no account before, one account after the first Google log-in, the dashboard opens.
const aoife = { sub: '104857600000000000001', email: 'aoife.new@gmail.com', name: 'Aoife New' };
assert.equal(records(aoife.email).length, 0);
let { back, session } = await googleLogIn(aoife);
assert.equal(back.status, 303);
assert.equal(back.headers.get('location'), origin + '/dashboard#profile');
assert.match(session, /^[\w-]{20,}$/);
assert.equal((await get('/dashboard', '__Host-gh_session=' + session)).status, 200, 'the dashboard opens');
let opened = await openDashboard(session);
assert.equal(opened.status, 200);
assert.deepEqual(await opened.json(), { registered: true });
const [account] = records(aoife.email);
assert.match(account.id, /^google:[0-9a-f]{64}$/, 'the account belongs to the Google identity, not to the email');
assert.equal(account.email, aoife.email);
assert.equal(sql.prepare("SELECT count(*) AS n FROM staff_activity WHERE action = 'Account opened' AND subject_id = ?").get(account.id).n, 1);
const loginPage = await get('/login', '__Host-gh_session=' + session);
assert.equal(loginPage.status, 303, 'signed in, Log in leads to the dashboard');
assert.match(loginPage.headers.get('location'), /\/dashboard$/);
console.log('Passed: a first Google log-in makes the account and opens the dashboard.');

// The same person again: same account, nothing made twice.
({ session } = await googleLogIn(aoife));
assert.deepEqual(await (await openDashboard(session)).json(), { registered: true });
assert.deepEqual(records(aoife.email), [account]);
assert.equal(sql.prepare("SELECT count(*) AS n FROM staff_activity WHERE action = 'Account opened' AND subject_id = ?").get(account.id).n, 1);
console.log('Passed: logging in again opens the same account.');

// An email that already has an account (made with email and password): Google opens that account.
sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run('email:existing-1', 'niamh.here@gmail.com', new Date().toISOString());
({ session } = await googleLogIn({ sub: '104857600000000000002', email: 'Niamh.Here@gmail.com', name: 'Niamh Here' }));
assert.deepEqual(await (await openDashboard(session)).json(), { registered: true });
assert.deepEqual(records('niamh.here@gmail.com'), [{ id: 'email:existing-1', email: 'niamh.here@gmail.com' }]);
assert.equal(sql.prepare('SELECT count(*) AS n FROM candidates').get().n, 2);
console.log('Passed: a Google log-in with an email that has an account opens that account.');

// Google answers that are not verified, or meant for another site, or replayed: no session and no account.
const count = () => sql.prepare('SELECT count(*) AS n FROM candidates').get().n;
for (const [why, change] of [['unverified email', { email_verified: false }], ['another site', { aud: 'other-client' }],
  ['wrong nonce', { nonce: 'not-the-nonce' }], ['expired', { exp: Math.floor(Date.now() / 1000) - 5 }],
  ['not Google', { iss: 'https://evil.example' }], ['email domain Google cannot vouch for', { email: 'someone@company.example' }]]) {
  const before = count();
  const result = await googleLogIn({ sub: '104857600000000000099', email: 'other.person@gmail.com', name: 'Other' }, change);
  assert.equal(result.back.status, 403, why);
  assert.equal(result.session, undefined, why + ' opens no session');
  assert.equal(count(), before, why + ' makes no account');
}
assert.equal(records('other.person@gmail.com').length, 0);
const replay = await get('/auth/google/callback?state=used&code=x', '__Host-gh_login=used');
assert.equal(replay.status, 400, 'an unknown or used log-in attempt is refused');
assert(warnings.every(([message]) => message === 'Google account sign-in rejected'), 'only the expected warnings');
console.log('Passed: Google answers that are not verified open nothing.');
