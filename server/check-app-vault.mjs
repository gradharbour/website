import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { look, MEASURE, SIZES } from '../scripts/app-look.mjs';
import { fillApp, fillKeys } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, day, iso, makeWorld, origin, worker } from '../scripts/data-world.mjs';
import { faultsOf } from '../scripts/page-faults.mjs';

// Passwords for career pages (docs/PASSWORDS.md): what an owner decides for a customer, the saved log-ins, and what the ApplyJet window on a computer gets of them.
//   first the rules, without a browser: who may do what, which password goes where and when, what is counted, what the log says, and which email a code may come from
//   then the pages: "Passwords" of a customer in the app, and the same in Operations
// What the site writes into its own log is collected, and at the end it has to be what this check expects, without a word of a password or an email.
// PART=rules runs the first part alone, PICTURES=<folder> keeps what the pages look like. Every employer, person, password and code in here is made up, and nothing leaves this computer: Google is a function below.

const sha = (text) => createHash('sha256').update(text).digest('hex'), sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let step = 'start';
const part = (name) => { step = name; if (process.env.TIMES) console.log((performance.now() / 1000).toFixed(1) + ' s  ' + name); };
const loud = console.error, logged = [];
process.on('uncaughtException', (error) => { loud('In: ' + step + '\n' + (error?.stack || error)); if (logged.length) loud('Logged:\n' + logged.join('\n')); process.exit(1); });
console.error = (...words) => logged.push(words.map((word) => word?.stack || String(word)).join(' '));

// The pure functions of the Worker, for the tables of addresses and emails below.
const bundle = new URL('../dist/server/index.js', import.meta.url), inner = new URL('../dist/server/_vault-check-' + process.pid + '.mjs', import.meta.url);
await writeFile(inner, (await readFile(bundle, 'utf8')).replace('export default createWorker(', `export const made = { loginPlace, loginByHand, loginSystem, loginFits, loginOpens, loginCodeIn, loginLinkIn, vaultStrong, vaultPage,
  jobEncrypt, VAULT_LOOKED, VAULT_MAY_LOOK, CONNECTION_SITES, applydeskVaultPurge, applydeskVaultReseal, retentionRun, LOGIN_SYSTEMS, LOGIN_SAID, VAULT_KINDS, BOARD_JOB_SITES };\nexport default createWorker(`));
const { made } = await import(inner.href).finally(() => rm(inner));

// ---------- Google, as far as it is needed ----------
const inbox = new Map(), asked = []; // the emails of each customer, and what was asked for
let google = null; // an answer of its own instead, when Google has a bad day
const heard = [], real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init), url = new URL(request.url), token = url.href === 'https://oauth2.googleapis.com/token';
  if (url.hostname === '127.0.0.1') return real(input, init); // the browser of the second part
  if (!token && url.hostname !== 'gmail.googleapis.com') { heard.push(url.href); return new Response(null, { status: 503 }); }
  if (google) return google(token);
  if (token) return Response.json({ access_token: 'access-' + new URLSearchParams(await request.text()).get('refresh_token') });
  // Each customer has a permission of their own, and it opens only their own mailbox.
  const who = /^Bearer access-refresh-(\w+)$/.exec(request.headers.get('authorization'))?.[1], mails = inbox.get(who) || [], id = url.pathname.split('/messages/')[1];
  if (!id) { asked.push({ q: url.searchParams.get('q') }); return Response.json({ messages: mails.map((one) => ({ id: one.id })) }); }
  const one = mails.find((mail) => mail.id === id), whole = url.searchParams.get('format') === 'full';
  if (!one) return new Response(null, { status: 404 });
  asked.push({ id, whole });
  return Response.json(whole ? one : { ...one, payload: { headers: one.payload.headers } });
};
let letters = 0;
const base64 = (text) => Buffer.from(text).toString('base64url');
function mail({ from = 'no-reply@quayside-foods.example', name = 'Careers', proven = from.split('@')[1], pass = 'pass', ago = 0, subject = 'Your verification code', text = '', html = '', snippet = text.replace(/\s+/g, ' ').slice(0, 180), labels = ['INBOX'], who = 'ada' }) {
  const parts = [text && { mimeType: 'text/plain', body: { data: base64(text) } }, html && { mimeType: 'text/html', body: { data: base64(html) } }].filter(Boolean), one = { id: 'mail-' + ++letters, threadId: 't', labelIds: labels, internalDate: String(Date.now() - ago), snippet,
    payload: { mimeType: 'multipart/alternative', parts, headers: [{ name: 'From', value: `${name} <${from}>` }, { name: 'Subject', value: subject }, { name: 'Authentication-Results', value: `mx.google.com; dmarc=${pass} header.from=${proven}` }] } };
  inbox.set(who, [one, ...(inbox.get(who) || [])]);
  return one;
}

// ---------- The world ----------
const world = await makeWorld(['use']), { env, add, put, row, rows, count } = world;
const KEY1 = 'v'.repeat(40), KEY2 = 'w'.repeat(40);
Object.assign(env, { GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret', GRADHARBOUR_JOB_MAILBOX_KEY: 'k'.repeat(40) });
add('booking_access', { email: 'apply@example.com', enabled: 1, role: 'bookings', access: 'applications', updated_at: iso(-90) });
const FORM = (name) => JSON.stringify({ name, roles: 'Data Analyst', locations: 'Dublin', city: 'Dublin', phone: '087 555 0102' });
function customer(id, name, { service = true, ends = '2199-01-01' } = {}) {
  add('candidates', { id, email: id + '@example.com', created_at: iso(-60) });
  add('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'MSc', target_roles: 'Data Analyst', skills: 'SQL', employment_preferences: '', updated_at: iso(-50) });
  add('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'cv.pdf', bytes: 1200, created_at: iso(-50) });
  add('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: FORM(name), updated_at: iso(-40) });
  if (service) add('customer_services', { id: 'sv-' + id, candidate_id: id, service: 'application-support', purchased_on: day(-90), expires_on: ends, granted_by: 'owner@example.com', granted_at: iso(-40), updated_by: 'owner@example.com', updated_at: iso(-40) });
  add('applydesk_autopilot', { candidate_id: id, running: 1, daily_cap: 5, started_at: iso(-39), updated_by: 'owner@example.com', updated_at: iso(-39) });
}
customer('cleo', 'Cleo Customer');
customer('dora', 'Dora Customer');
const jobEmail = (id) => add('customer_addresses', { candidate_id: id, jobs_email: id + '.jobs@example.net', jobs_at: iso(-5), jobs_by: 'customer' });

let turn = 0, crowd = false; // crowd: many at the same moment, whose questions to the database can not be told apart
async function send(path, headers, { method = 'GET', data } = {}) {
  count.calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, 'CF-Connecting-IP': '198.51.100.' + (turn++ % 250 + 1), ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data) }), env, { waitUntil() {} });
  const text = await response.text(), read = /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
  assert.ok(crowd || count.calls <= 50, `${method} ${path} asks the database ${count.calls} times`);
  answers.push({ path, text });
  return { status: response.status, read, text, stored: response.headers.get('cache-control') };
}
const answers = []; // every answer of the site, to look through at the end
const computers = {};
function computer(name, holder) {
  const key = 'gha_' + name.padEnd(43, 'k');
  add('agent_keys', { name, key_hash: sha(key), created_by: 'owner@example.com', created_at: iso(-3), last_seen_at: iso(), holder, label: holder && 'PC of ' + holder.split('@')[0], system: 'Windows' });
  computers[name] = key;
}
for (const who of ['owner', 'admin', 'desk']) computer(who + '-pc', who + '@example.com');
computer('tool', null);
const desk = (who, rest, data, method = data === undefined ? 'GET' : 'POST') => send('/api/staff/candidates/' + rest, { origin, ...as(who) }, { method, data });
const door = (pc, rest, data, method = data === undefined ? 'GET' : 'POST') => send('/api/agent/as/candidates/' + rest, { authorization: 'Bearer ' + computers[pc] }, { method, data });
const good = (answer, status = 200) => (assert.equal(answer.status, status, answer.text.slice(0, 400)), answer.read);
const says = (answer, status, text) => assert.deepEqual([answer.status, answer.read.error], [status, text], answer.text.slice(0, 300));
const lines = (from = 0) => rows('SELECT id, actor_kind AS kind, actor_id AS actor, actor_email AS who, action, subject_id AS subject, candidate_id AS customer, details FROM staff_activity WHERE id > ? ORDER BY id', from).map((line) => ({ ...line, details: line.details && JSON.parse(line.details) }));
const last = () => row('SELECT MAX(id) AS id FROM staff_activity').id || 0;
const during = async (work) => { const from = last(); await work(); return lines(from); };

// ---------- What is decided for a customer ----------
part('what is decided');
const NOT_SET = 'The portal vault is not set up yet.', OWNER = 'Only an owner switches this on or off.', RULES = 'Career pages ask for 8 characters or more, with a small letter, a capital letter, a digit and a sign such as ! or #, without spaces.';
const ONE = 'Lantern-47-boats', TWO = 'Otter#9-meadow';
{
  const nothing = { ready: true, mayChange: true, signsIn: false, acceptsTerms: false, way: 'same', hasPassword: false, email: null, mailbox: 'none', codes: false, version: 0 };
  // The same in the app and in Operations, for the same person. Only an owner may move the switches.
  for (const [ask, no] of [[desk, 403], [(who, ...rest) => door(who + '-pc', ...rest), 401]]) {
    assert.deepEqual(good(await ask('owner', 'ada/vault')), nothing);
    assert.deepEqual(good(await ask('admin', 'ada/vault')), { ...nothing, mayChange: false });
    assert.equal((await ask('desk', 'ada/vault')).status, no, 'somebody who only books calls, whose computer has no say at all');
    assert.equal((await ask('desk', 'ada/vault', { version: 0, way: 'own' }, 'PUT')).status, no);
    says(await ask('owner', 'nobody/vault'), 404, 'No customer has this ID.');
  }
  assert.equal((await desk('apply', 'ada/vault')).status, 403, 'nor somebody who only applies');
  assert.equal((await desk('ada', 'ada/vault')).status, 403, 'nor the customer');
  assert.equal((await door('tool', 'ada/vault')).status, 403, 'nor the key of a tool, which has no person');
  // Without the key of the vault it says so, and nothing is saved.
  env.GRADHARBOUR_PORTAL_VAULT_KEY = 'short';
  assert.deepEqual(good(await desk('owner', 'ada/vault')), { ...nothing, ready: false });
  says(await desk('owner', 'ada/vault', { version: 0, way: 'own' }, 'PUT'), 503, NOT_SET);
  says(await desk('owner', 'ada/vault/reveal', {}), 503, NOT_SET);
  env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY1;

  const save = (data, who = 'owner') => desk(who, 'ada/vault', { version: 0, ...data }, 'PUT');
  for (const [data, text] of [[{ version: undefined, way: 'own' }, 'Send the version you saw.'], [{ version: -1, way: 'own' }, 'Send the version you saw.'], [{ signsIn: 'yes' }, 'A switch is on or off.'], [{ way: 'any' }, 'Choose one password for all, or a strong one for each site.'],
    [{ way: 'own', password: ONE }, 'With a strong password for each site there is none to put in.'], ...['Short-1', 'lantern-47-boats', 'LANTERN-47-BOATS', 'Lantern-forty-boats', 'Lantern47boats', 'Lantern-47 boats', 'Läntern-47-boats', 'Lantern-47-' + 'x'.repeat(60), 7, ''].map((password) => [{ password }, RULES])]) says(await save(data), 422, text);
  // Nothing to switch on yet: no password, then no email that accounts could be made with.
  says(await save({ signsIn: true }), 409, 'Put in the password for new accounts first, or choose a strong one for each site.');
  says(await save({ signsIn: true, way: 'own' }), 409, 'This customer has no job email yet. New accounts are made with it.');
  assert.equal(row('SELECT COUNT(*) AS n FROM customer_vaults').n, 0);
  assert.deepEqual((await during(() => save({}))).filter((line) => line.action.startsWith('Log-ins')), [], 'saving nothing says nothing');

  // An admin chooses the password, an owner the two switches. Every change is one line in the log, with who did it and from which computer.
  jobEmail('ada');
  let seen = await during(async () => assert.deepEqual(good(await door('admin-pc', 'ada/vault', { version: 0, password: ONE }, 'PUT')), { ...nothing, mayChange: false, hasPassword: true, email: 'ada.jobs@example.net', version: 1 }));
  assert.deepEqual(seen.map(({ id: _, actor: __, ...line }) => line), [{ kind: 'staff', who: 'admin@example.com', action: 'Log-ins on career pages: password for new accounts saved', subject: 'ada', customer: 'ada', details: { computer: 'PC of admin' } }]);
  for (const name of ['signsIn', 'acceptsTerms']) for (const ask of [(data) => desk('admin', 'ada/vault', data, 'PUT'), (data) => door('admin-pc', 'ada/vault', data, 'PUT')]) says(await ask({ version: 1, [name]: true }), 403, OWNER);
  good(await desk('admin', 'ada/vault', { version: 1, signsIn: false, acceptsTerms: false }, 'PUT')); // what is off already is no change
  says(await save({ version: 0, signsIn: true }), 409, 'Somebody else changed this meanwhile. Look at it again, then save.');
  says(await save({ version: 7, signsIn: true }), 409, 'Somebody else changed this meanwhile. Look at it again, then save.');
  says(await desk('owner', 'cleo/vault', { version: 3, way: 'own' }, 'PUT'), 409, 'Somebody else changed this meanwhile. Look at it again, then save.'); // what this person saw is gone since
  seen = await during(async () => assert.deepEqual(good(await save({ version: 1, signsIn: true, acceptsTerms: true })), { ...nothing, signsIn: true, acceptsTerms: true, hasPassword: true, email: 'ada.jobs@example.net', version: 2 }));
  assert.deepEqual(seen.map(({ who, action }) => who + ': ' + action), ['owner@example.com: Log-ins on career pages switched on', 'owner@example.com: Log-ins on career pages: terms accepted for new accounts']);
  let saved = row("SELECT * FROM customer_vaults WHERE candidate_id = 'ada'");
  assert.deepEqual([saved.signs_in, saved.signs_in_by, saved.accepts_terms, saved.accepts_terms_by, saved.updated_by, saved.key_version], [1, 'owner@example.com', 1, 'owner@example.com', 'owner@example.com', 1]);
  assert.ok(!JSON.stringify(rows('SELECT * FROM customer_vaults')).includes(ONE), 'the password is sealed');
  // A new password does not touch who switched it on. "own" forgets the one for all, and going back needs a new one while it is switched on.
  good(await desk('admin', 'ada/vault', { version: 2, password: TWO }, 'PUT'));
  saved = row("SELECT * FROM customer_vaults WHERE candidate_id = 'ada'");
  assert.deepEqual([saved.signs_in, saved.signs_in_by, saved.updated_by], [1, 'owner@example.com', 'admin@example.com']);
  seen = await during(async () => assert.deepEqual([good(await save({ version: 3, way: 'own' })), row("SELECT secret_enc FROM customer_vaults WHERE candidate_id = 'ada'").secret_enc].map((one) => one?.hasPassword ?? one), [false, null]));
  assert.deepEqual(seen.map((line) => line.action), ['Log-ins on career pages: a strong password for each site']);
  says(await desk('owner', 'ada/vault/reveal', {}), 404, 'No password for new accounts is saved for this customer.');
  says(await save({ version: 4, way: 'same' }), 409, 'Put in the password for new accounts first, or choose a strong one for each site.');
  seen = await during(async () => assert.equal(good(await save({ version: 4, password: ONE })).way, 'same'));
  assert.deepEqual(seen.map((line) => line.action), ['Log-ins on career pages: one password for all', 'Log-ins on career pages: password for new accounts saved']);
  // Two people at the same moment: one of them hears that the other was faster, and nothing of theirs is written.
  const both = await Promise.all([save({ version: 5, password: ONE }), save({ version: 5, password: TWO })]);
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409]);
  if (both[0].status === 409) good(await save({ version: 6, password: ONE }));
  // Somebody who asked for their data to be deleted: nothing new is saved for them.
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('ada', ?)", iso());
  says(await save({ version: row("SELECT version FROM customer_vaults WHERE candidate_id = 'ada'").version, signsIn: false }), 409, 'This customer asked for their data to be deleted.');
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'ada'");
}

// ---------- Who sees a password ----------
part('who sees a password');
{
  const reveal = (ask, who) => ask(who, 'ada/vault/reveal', {}), app = (who, ...rest) => door(who + '-pc', ...rest), NO = 'Only an owner, an admin or the person working on this customer can see this password.';
  const seen = await during(async () => { for (const ask of [desk, app]) for (const who of ['owner', 'admin']) { const answer = await reveal(ask, who); assert.equal(good(answer).password, ONE); assert.equal(answer.stored, 'no-store'); } });
  assert.deepEqual(seen.map(({ who, action, details }) => [who, action, details.host, details.computer]), [['owner@example.com', undefined], ['admin@example.com', undefined], ['owner@example.com', 'PC of owner'], ['admin@example.com', 'PC of admin']].map(([who, pc]) => [who, 'Portal password viewed', 'new accounts', pc]));
  for (const who of ['desk', 'apply']) says(await reveal(desk, who), 403, NO);
  assert.equal((await reveal(desk, 'ada')).status, 403, 'nor the customer');
  // Who works on a role of this customer right now sees it too. The access "Applications" sees the log-in of the site of its role, and never this one, which opens them all.
  const take = (email, days = 0) => put("UPDATE applydesk_queue SET taken_by = ?, taken_at = ? WHERE match_id = 'ada-m3'", email, iso(days));
  take('desk@example.com', -1);
  says(await reveal(desk, 'desk'), 403, NO);
  take('desk@example.com');
  assert.equal(good(await reveal(desk, 'desk')).password, ONE);
  take('apply@example.com');
  says(await reveal(desk, 'apply'), 403, NO);
  take(null);
  // Nobody works for a customer whose service is over or paused, so nobody needs the password.
  put("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'ada'");
  assert.equal((await reveal(desk, 'owner')).status, 409);
  put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'ada'");
}

// ---------- The log-ins that people save ----------
part('saved by a person');
{
  const save = (data, who = 'admin') => door(who + '-pc', 'dora/portal-accounts', { password: 'Made-up-7-words', ...data }, 'PUT'), list = async (id = 'dora') => good(await door('admin-pc', id + '/portal-accounts')).accounts;
  says(await save({ page: 'careers.quayside-foods.example', loginEmail: '' }), 409, "Connect the customer's job email first."); // what is missing, not that the email is wrong
  jobEmail('dora');
  const own = { loginEmail: 'dora.own@example.org' }, jobs = { loginEmail: 'dora.jobs@example.net' };
  // Gmail and the job sites take any email; they are for a person, and say so. An employer's page takes the job email.
  for (const [site, label, opens] of [['gmail', 'Gmail', 'https://mail.google.com/'], ['linkedin', 'LinkedIn', 'https://www.linkedin.com/login'], ['indeed', 'Indeed', 'https://www.indeed.com/'], ['glassdoor', 'Glassdoor', 'https://www.glassdoor.com/'], ['irishjobs', 'IrishJobs', 'https://www.irishjobs.ie/'], ['jobs-ie', 'Jobs.ie', 'https://www.jobs.ie/']]) {
    const { account } = good(await save({ site, ...own }));
    assert.deepEqual([account.site, account.label, account.opens, account.byHand, account.state, account.making], [site, label, opens, true, 'new', false]);
  }
  says(await save({ site: 'other', page: 'https://careers.quayside-foods.example/', ...own }), 422, "Use the customer's job email for portal accounts.");
  // Whatever somebody pastes from the address bar: the log-in belongs to the host, and what looks like a secret in the address is not kept.
  for (const [page, host, opens = 'https://' + host + '/'] of [['careers.quayside-foods.example', 'careers.quayside-foods.example'], ['http://Careers.Quayside-Foods.example/login?next=/me#top', 'careers.quayside-foods.example', 'https://careers.quayside-foods.example/login'],
    ['https://careers.quayside-foods.example/activate/3f9c1e2b7a5d4c60a1b2', 'careers.quayside-foods.example'], ['https://harbourlogistics.wd3.myworkdayjobs.com/en-US/careers/login?redirect=%2Fuser', 'harbourlogistics.wd3.myworkdayjobs.com', 'https://harbourlogistics.wd3.myworkdayjobs.com/en-US/careers/login'],
    ['https://wd3.myworkdaysite.com/en-US/recruiting/harbourlogistics/careers', 'harbourlogistics.wd3.myworkdayjobs.com', 'https://wd3.myworkdaysite.com/en-US/recruiting/harbourlogistics/careers'],
    ['https://jobs.dayforcehcm.com/en-US/dunemetals/CANDIDATEPORTAL/jobs/4', 'dunemetals.dayforcehcm.com', 'https://jobs.dayforcehcm.com/en-US/dunemetals/CANDIDATEPORTAL/jobs/4'], ['https://boards.greenhouse.io/pierfoods/jobs/99', 'greenhouse.io', 'https://boards.greenhouse.io/pierfoods/jobs/99'],
    ['https://career5.successfactors.eu/career?company=ELMMETALS&career_ns=job', 'elmmetals.successfactors.com', 'https://career5.successfactors.eu/career?company=ELMMETALS']]) {
    const { account } = good(await save({ page, ...jobs }));
    assert.deepEqual([account.host, account.opens, account.byHand, account.site], [host, opens, false, 'other'], page);
  }
  for (const [page, text] of [['https://jobs.dayforcehcm.com/', 'Many employers share this address. Paste the whole address of the employer’s own page there.'], ...['', 'not an address', 'https://careers.quayside-foods.example:8443/', 'https://me:pw@careers.quayside-foods.example/', 'x'.repeat(2100) + '.example']
    .map((one) => [one, 'Paste the address of the page where this customer signs in.']), ...['ftp://careers.quayside-foods.example', 'https://localhost/', 'https://192.0.2.7/login'].map((one) => [one, 'Enter the website as a plain host name, like careers.example.com.'])]) says(await save({ page, ...jobs }), 422, text);
  // A job site is known by its address as well, however it was put in.
  assert.equal(good(await save({ page: 'https://ie.linkedin.com/login', ...own })).account.site, 'linkedin');
  const all = await list();
  assert.deepEqual(all.map((one) => one.host), ['careers.quayside-foods.example', 'dunemetals.dayforcehcm.com', 'elmmetals.successfactors.com', 'glassdoor.com', 'google.com', 'greenhouse.io', 'harbourlogistics.wd3.myworkdayjobs.com', 'indeed.com', 'irishjobs.ie', 'jobs.ie', 'linkedin.com']);
  assert.ok(!JSON.stringify(all).includes('Made-up-7'), 'no password in a list');
  assert.deepEqual(Object.keys(all[0]).sort(), ['byHand', 'createdAt', 'host', 'id', 'label', 'lastRevealedAt', 'loginEmail', 'madeAt', 'making', 'opens', 'reason', 'site', 'state', 'updatedAt', 'usedAt'], 'nor a sealed one');
  assert.equal(row("SELECT site FROM applydesk_portal_accounts WHERE candidate_id = 'dora' AND host = 'google.com'").site, null);

  // The password of the mailbox: every other account can be taken over with it. It is never the one that goes to every career page, whichever is saved first.
  const APART = 'The password for new accounts goes to every career page, so it can not be the one of the mailbox. Choose another one.', gmail = all.find((one) => one.site === 'gmail');
  good(await desk('admin', 'dora/vault', { version: 0, password: ONE }, 'PUT'));
  says(await save({ site: 'gmail', ...own, password: ONE }), 422, APART);
  says(await desk('admin', 'dora/vault', { version: 1, password: 'Made-up-7-words' }, 'PUT'), 422, APART);
  // An owner or an admin sees it, and nobody else, also not who works on a role of this customer.
  add('matches', { id: 'dora-m1', candidate_id: 'dora', company: 'Quayside Foods', role: 'Analyst', location: 'Dublin', url: 'https://careers.quayside-foods.example/jobs/3', notes: '', decision: 'approved', created_at: iso(-2), decided_at: iso(-2) });
  put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES ('dora-m1', 'dora', 'ready-to-apply', ?1, ?1) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state", iso());
  const show = (who, one) => desk(who, `dora/portal-accounts/${one.id}/reveal`, {}), page = all.find((one) => one.host === 'careers.quayside-foods.example'), li = all.find((one) => one.site === 'linkedin');
  for (const [who, role] of [['desk', 'bookings'], ['apply', 'applications']]) {
    put("UPDATE applydesk_queue SET taken_by = ?, taken_at = ? WHERE match_id = 'dora-m1'", who + '@example.com', iso());
    assert.equal(good(await show(who, page)).password, 'Made-up-7-words', role + ' with this role in hand');
    says(await show(who, gmail), 403, 'Only an owner or an admin sees the password of the mailbox.');
  }
  assert.equal((await show('apply', li)).status, 403, 'and "Applications" only the site of the role');
  put("UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL WHERE match_id = 'dora-m1'");
  const seen = await during(async () => { for (const who of ['owner', 'admin']) assert.equal(good(await show(who, gmail)).password, 'Made-up-7-words'); });
  assert.deepEqual(seen.map((line) => [line.action, line.details]), Array(2).fill(['Gmail password viewed', { host: 'google.com' }]));
  // Deleting one leaves the others.
  good(await door('admin-pc', 'dora/portal-accounts/' + li.id, undefined, 'DELETE'));
  assert.equal((await list()).length, all.length - 1);
  assert.equal((await door('admin-pc', 'ada/portal-accounts/' + gmail.id, undefined, 'DELETE')).status, 404, 'the log-in of another customer');
}

// ---------- The ApplyJet window asks for a log-in ----------
part('the log-in of a computer');
const ask = (id, what, data, pc = 'owner-pc', method = 'POST') => send(`/api/agent/window/roles/${id}/${what}`, pc && { authorization: 'Bearer ' + computers[pc] }, { method, data });
const login = (id, url, want = 'in', pc) => ask(id, 'login', { url, want }, pc), told = async (id, url, how, pc) => good(await ask(id, 'login/said', { url, how }, pc)).again;
// The computer tells of a form that stands open there, as it does every 20 seconds.
const stand = async (ids, pc = 'owner-pc') => assert.deepEqual(good(await send('/api/agent/window/forms', { authorization: 'Bearer ' + computers[pc] }, { method: 'POST', data: { forms: ids.map((id) => ({ form: id, state: 'work' })), looks: [] } })).refused, []);
const windowOn = async (id, on = true) => good(await send('/api/staff/applydesk/window', { origin, ...as('owner') }, { method: 'PUT', data: { customer: id, on } }));
function role(id, who, company, url, by = 'owner@example.com') {
  add('matches', { id, candidate_id: who, company, role: 'Analyst', location: 'Dublin', url, notes: '', decision: 'approved', created_at: iso(-2), decided_at: iso(-2) });
  put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at, taken_by, taken_at) VALUES (?1, ?2, 'ready-to-apply', ?3, ?3, ?4, ?3) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state, taken_by = excluded.taken_by, taken_at = excluded.taken_at", id, who, iso(), by);
}
const vault = () => JSON.stringify([rows('SELECT * FROM applydesk_portal_accounts ORDER BY id'), rows('SELECT * FROM customer_vaults ORDER BY candidate_id')]);
// Refused in words: nothing was given, nothing changed, and the log says nothing, however often the window asks.
async function refused(work, status, text) {
  const from = last(), was = vault(), answer = await work();
  says(answer, status, text);
  assert.deepEqual([Object.keys(answer.read), vault() === was, lines(from)], [['error'], true, []], text);
}
const kept = (who, host) => row('SELECT * FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?', who, host);
const listed = async (who, host) => good(await desk('admin', who + '/portal-accounts')).accounts.find((one) => one.host === host);
const secrets = new Set([ONE, TWO, 'Made-up-7-words']); // every password, code and link of this run, to look for at the end
const QUAY = 'https://careers.quayside-foods.example/jobs/11/login', DAYFORCE = (name) => `https://jobs.dayforcehcm.com/en-US/${name}/CANDIDATEPORTAL/jobs/4`;
const OFF = 'Signing in by itself is not switched on for this customer.', SHUT = 'This form is not open on this computer any more.', HAND = (site) => site + ' is for a person. Sign in there by hand, with the log-in from Passwords.', STRANGE = 'This page is neither the employer’s own site nor a known application system. A person signs in there.';
{
  role('a-own', 'ada', 'Quayside Foods', 'https://careers.quayside-foods.example/jobs/11');
  role('a-two', 'ada', 'Quayside Foods', 'https://careers.quayside-foods.example/jobs/12');
  role('a-work', 'ada', 'Harbour Logistics', 'https://harbourlogistics.wd3.myworkdayjobs.com/en-US/careers/job/Dublin/Analyst_JR-1');
  role('a-dune', 'ada', 'Dune Metals', DAYFORCE('dunemetals'));
  role('a-elm', 'ada', 'Elm Metals', DAYFORCE('elmmetals'));
  role('a-pier', 'ada', 'Pier Foods', 'https://boards.greenhouse.io/pierfoods/jobs/99');
  role('a-boat', 'ada', 'Boat Works', 'https://www.linkedin.com/jobs/view/1');
  role('c-own', 'cleo', 'Quayside Foods', 'https://careers.quayside-foods.example/jobs/11');
  put("UPDATE applydesk_queue SET taken_by = 'owner@example.com', taken_at = ? WHERE match_id = 'dora-m1'", iso());
  for (const id of ['ada', 'cleo', 'dora']) await windowOn(id);
  const all = ['a-own', 'a-two', 'a-work', 'a-dune', 'a-elm', 'a-pier', 'c-own', 'dora-m1'];

  // Nothing goes out for a customer whom no owner switched on, though a log-in and a password for new accounts are saved.
  await stand(all);
  for (const want of ['in', 'new']) await refused(() => login('dora-m1', QUAY, want), 409, OFF);
  await refused(() => ask('dora-m1', 'code', { url: QUAY, since: iso() }), 409, OFF);
  await refused(() => login('c-own', QUAY, 'new'), 409, OFF); // nothing decided at all

  // Who may ask: the computer of a teammate, for a role that this person has in hand, whose form stands open on this very computer.
  await refused(() => login('a-own', QUAY, 'new', 'tool'), 403, 'Only the key of a teammate’s computer does this.');
  assert.equal((await ask('a-own', 'login', { url: QUAY, want: 'new' }, null)).status, 401);
  assert.equal((await send('/api/agent/window/roles/a-own/login', { origin, ...as('owner') }, { method: 'POST', data: { url: QUAY, want: 'new' } })).status, 401, 'a person of the team has no such address');
  await refused(() => login('a-own', QUAY, 'new', 'admin-pc'), 409, 'Somebody else has this role now.');
  await refused(() => login('nothing', QUAY, 'new'), 404, 'This role is not for the window.');
  await refused(() => login('a-boat', 'https://www.linkedin.com/login'), 404, 'This role is not for the window.');
  put("UPDATE applydesk_queue SET taken_by = 'admin@example.com' WHERE match_id = 'a-own'");
  await refused(() => login('a-own', QUAY, 'new', 'admin-pc'), 409, SHUT); // open on another computer
  await refused(() => login('a-own', QUAY, 'new'), 409, 'Somebody else has this role now.');
  put("UPDATE applydesk_queue SET taken_by = 'owner@example.com' WHERE match_id = 'a-own'");
  for (const state of ['queue', 'paused', 'stop', 'sent']) {
    put("UPDATE window_forms SET state = ? WHERE match_id = 'a-own'", state);
    await refused(() => login('a-own', QUAY, 'new'), 409, SHUT);
  }
  put("UPDATE window_forms SET state = 'you', seen_at = ? WHERE match_id = 'a-own'", iso(-4 / 1440));
  for (const what of [['login', { want: 'in' }], ['login', { want: 'new' }], ['code', { since: iso() }]]) await refused(() => ask('a-own', what[0], { url: QUAY, ...what[1] }), 409, SHUT);
  await windowOn('ada', false);
  await refused(() => login('a-own', QUAY, 'new'), 409, 'Real forms are not switched on for this customer.');
  await windowOn('ada');
  await stand(all);

  // Where: only a career page over https, and nothing else that a page could send the window to.
  for (const [url, text] of [['https://accounts.google.com/signin', HAND('Gmail')], ['https://login.microsoftonline.com/common/oauth2', HAND('microsoftonline.com')], ['https://github.com/login', HAND('github.com')], ['https://www.facebook.com/login', HAND('facebook.com')],
    ['https://uk.linkedin.com/login', HAND('LinkedIn')], ['https://ie.indeed.com/account/login', HAND('Indeed')], ['https://www.glassdoor.ie/profile/login', HAND('Glassdoor')], ['https://www.irishjobs.ie/login', HAND('IrishJobs')], ['https://www.jobs.ie/login', HAND('Jobs.ie')],
    ['https://careers.elmmetals.example/login', STRANGE], ['https://careers-quayside-foods.example/login', STRANGE], ['https://quayside-foods.example.evil.example/login', STRANGE], ['https://harbourlogistics.wd3.myworkdayjobs.com.evil.example/login', STRANGE], ['https://notgreenhouse.io/users/sign_in', STRANGE],
    ...['http://careers.quayside-foods.example/login', 'https://careers.quayside-foods.example:8443/login', 'https://ada@careers.quayside-foods.example/login', 'https://192.0.2.7/login', 'https://localhost/login', 'about:blank', 'file:///C:/a.html', 'x'.repeat(4000)].map((one) => [one, 'This page has no address that a log-in belongs to. A person signs in there.'])]) {
    for (const want of ['in', 'new']) await refused(() => login('a-own', url, want), 409, text);
    if (text !== HAND('Gmail')) continue;
    await refused(() => ask('a-own', 'code', { url, since: iso() }), 409, text);
  }
  for (const url of [undefined, null, 7, {}, 'x'.repeat(4001)]) await refused(() => login('a-own', url), 422, 'Send the address of the page as url.');
  for (const want of [undefined, null, 'both', true]) await refused(() => login('a-own', QUAY, want === undefined ? null : want), 422, 'Send want as "in" or "new".');
  for (const what of ['login', 'login/said', 'code']) await refused(() => ask('a-own', what, undefined, 'owner-pc', 'GET'), 405, 'Use POST for log-ins and codes.');

  // Nothing is saved for this site: the window hears it, and may accept the terms of a new account, as the owner's second switch says.
  await (async () => { const from = last(); assert.deepEqual(good(await login('a-own', QUAY)), { none: true, terms: true }); assert.deepEqual(lines(from), []); })();

  // A new account: saved first, then given, with the password the founder chose and the job email of this customer. The log names the site, the role and the computer.
  let answer, seen = await during(async () => { answer = await login('a-own', QUAY, 'new'); });
  assert.deepEqual([good(answer), answer.stored], [{ host: 'careers.quayside-foods.example', email: 'ada.jobs@example.net', password: ONE, isNew: true, terms: true }, 'no-store']);
  assert.deepEqual(seen.map(({ id: _, ...line }) => line), [{ kind: 'agent', actor: 'agent:owner-pc', who: 'owner@example.com', action: 'ApplyJet was given a password for a new account', subject: 'a-own', customer: 'ada', details: { host: 'careers.quayside-foods.example', computer: 'PC of owner' } }]);
  let account = kept('ada', 'careers.quayside-foods.example');
  assert.deepEqual([account.making, account.refused, account.made_at, account.used_at, account.login_email, account.created_by, account.site, account.page, account.status], [1, 0, null, null, 'ada.jobs@example.net', 'agent:owner-pc', 'other', 'https://careers.quayside-foods.example/jobs/11/login', 'connected']);
  assert.ok(!JSON.stringify(account).includes(ONE));
  let shown = await listed('ada', account.host);
  assert.deepEqual([shown.state, shown.making, shown.madeAt, shown.usedAt], ['new', true, null, null]);
  // The site did not answer yet, and the window asks again, from another role at the same employer too: the same log-in, and never a second account.
  assert.equal(good(await login('a-two', QUAY, 'new')).password, ONE);
  assert.deepEqual([kept('ada', account.host).making, row("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id = 'ada'").n], [2, 1]);
  seen = await during(async () => assert.equal(await told('a-own', QUAY, 'made'), false));
  assert.deepEqual(seen.map((line) => [line.action, line.details]), [['ApplyJet made an account on a career page', { host: account.host, computer: 'PC of owner' }]]);
  shown = await listed('ada', account.host);
  assert.deepEqual([shown.state, shown.making, shown.madeAt === shown.usedAt, Boolean(shown.usedAt)], ['works', false, true, true]);
  // From now on it signs in with it. "new" gives the same one and says that it is no new one.
  seen = await during(async () => { for (const want of ['in', 'new']) { const { password, isNew } = good(await login('a-two', QUAY, want)); assert.deepEqual([password, isNew], [ONE, false]); } assert.equal(await told('a-two', QUAY, 'in'), false); });
  assert.deepEqual(seen.map((line) => line.action), ['ApplyJet was given a log-in for a career page', 'ApplyJet was given a log-in for a career page', 'ApplyJet signed in on a career page']);

  // Twice refused is a wrong password: it is not tried a third time, whoever asks, until a person puts the right one in. Then the form goes on by itself.
  const WRONG = 'Passwords, careers.quayside-foods.example: The site refused this password twice. Put the right one in.';
  assert.equal(await told('a-own', QUAY, 'refused'), true, 'once can be a slip of the page');
  assert.equal(await told('a-own', QUAY, 'in'), false); // it works after all: the count begins again
  assert.equal(await told('a-own', QUAY, 'refused'), true);
  assert.equal(good(await login('a-own', QUAY)).password, ONE);
  seen = await during(async () => assert.equal(await told('a-own', QUAY, 'refused'), false));
  assert.deepEqual(seen.map((line) => line.action), ['ApplyJet: a career page refused the password']);
  for (const id of ['a-own', 'a-two']) for (const want of ['in', 'new']) await refused(() => login(id, QUAY, want), 409, WRONG);
  shown = await listed('ada', account.host);
  assert.deepEqual([shown.state, shown.reason], ['attention', 'The site refused this password twice. Put the right one in.']);
  assert.equal(await told('a-two', QUAY, 'in'), false); // another tab was in already: a person looks at it all the same
  assert.equal((await listed('ada', account.host)).state, 'attention');
  const RIGHT = 'Put-in-by-hand-3';
  secrets.add(RIGHT);
  good(await door('admin-pc', 'ada/portal-accounts', { host: account.host, loginEmail: 'ada.jobs@example.net', password: RIGHT }, 'PUT'));
  assert.equal((await listed('ada', account.host)).state, 'new');
  assert.equal(good(await login('a-own', QUAY)).password, RIGHT);
  assert.equal(await told('a-own', QUAY, 'in'), false);
  assert.equal((await listed('ada', account.host)).state, 'works');
  // "It works again" begins a new count as well.
  for (const again of [true, false]) assert.equal(await told('a-own', QUAY, 'refused'), again);
  good(await desk('admin', `ada/portal-accounts/${account.id}/attention`, { needsAttention: false }));
  assert.equal(await told('a-own', QUAY, 'refused'), true);
  assert.equal(await told('a-own', QUAY, 'in'), false);
}

part('new accounts');
const vaultOf = (who) => row('SELECT version FROM customer_vaults WHERE candidate_id = ?', who)?.version || 0;
const decide = async (who, data) => good(await desk('owner', who + '/vault', { version: vaultOf(who), ...data }, 'PUT'));
const STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[2-9])(?=.*[!@#$%*_-])[A-Za-z][A-Za-z2-9!@#$%*_-]{15}$/;
{
  // A strong one for each site: 16 letters with everything a career page asks for, another one at every site. Each is saved, so asking again gives the same.
  for (let n = 0; n < 3000; n++) { const word = made.vaultStrong(); assert.match(word, STRONG); assert.ok(!/(.)\1|[lIO01o ]/.test(word), word); }
  await decide('ada', { way: 'own', acceptsTerms: false });
  const WORKDAY = 'https://harbourlogistics.wd3.myworkdayjobs.com/en-US/careers/login';
  // What somebody saved for the maker of a system is not the log-in of an employer there.
  good(await desk('admin', 'ada/portal-accounts', { host: 'myworkdayjobs.com', loginEmail: 'ada.jobs@example.net', password: 'Made-up-7-words' }, 'PUT'));
  assert.deepEqual(good(await login('a-work', WORKDAY)), { none: true, terms: false });
  const first = good(await login('a-work', WORKDAY, 'new'));
  assert.match(first.password, STRONG);
  assert.deepEqual({ ...first, password: '' }, { host: 'harbourlogistics.wd3.myworkdayjobs.com', email: 'ada.jobs@example.net', password: '', isNew: true, terms: false }, 'the owner took the terms back');
  // The site refused it once: then no account was made, and the window makes it once more. Signing in with it makes no sense.
  assert.equal(await told('a-work', WORKDAY, 'refused'), true);
  assert.deepEqual(good(await login('a-work', WORKDAY)), { none: true, terms: false });
  assert.deepEqual(good(await login('a-work', WORKDAY, 'new')), first);
  // The page went away before it said yes: only the log hears of it.
  let was = vault(), seen = await during(async () => assert.equal(await told('a-work', WORKDAY, 'closed'), true));
  assert.deepEqual([vault() === was, seen.map((line) => line.action)], [true, ['ApplyJet: a career page went away before it said yes']]);
  assert.equal(await told('a-work', WORKDAY, 'in'), false); // in after all: that is how the window hears that the account was made
  assert.equal(rows("SELECT action FROM staff_activity ORDER BY id DESC LIMIT 1")[0].action, 'ApplyJet made an account on a career page');
  assert.equal(good(await login('a-work', 'https://wd3.myworkdaysite.com/en-US/recruiting/harbourlogistics/careers/login')).password, first.password, 'the other door to the same account');

  // Many employers at one address: each has its own account, and the page that signs in often does not name the employer. The role in hand does.
  const dune = good(await login('a-dune', DAYFORCE('dunemetals') + '/login', 'new')), elm = good(await login('a-elm', 'https://jobs.dayforcehcm.com/login', 'new'));
  assert.deepEqual([dune.host, elm.host], ['dunemetals.dayforcehcm.com', 'elmmetals.dayforcehcm.com']);
  assert.equal(new Set([first.password, dune.password, elm.password]).size, 3);
  assert.equal(good(await login('a-dune', 'https://jobs.dayforcehcm.com/login')).password, dune.password);
  assert.equal(good(await login('a-elm', DAYFORCE('elmmetals'))).password, elm.password);
  role('a-lost', 'ada', '', 'https://jobs.dayforcehcm.com/');
  await stand(['a-lost']);
  await refused(() => login('a-lost', 'https://jobs.dayforcehcm.com/login', 'new'), 409, 'Many employers share this address, and this one can not be told apart. A person signs in there.');

  // "This email has an account already", at the first try: the account is older than ours, and its password is a person's to put in.
  assert.equal(good(await login('a-dune', DAYFORCE('dunemetals'), 'new')).password, dune.password);
  assert.equal(await told('a-dune', DAYFORCE('dunemetals'), 'exists'), true, 'tried twice and never refused: it was made the first time, and the answer got lost');
  assert.equal(good(await login('a-dune', DAYFORCE('dunemetals'))).password, dune.password);
  const pier = good(await login('a-pier', 'https://my.greenhouse.io/users/sign_up', 'new')), EXISTS = 'An account exists there already. Put its password in.';
  assert.equal(pier.host, 'greenhouse.io', 'one account for all employers there');
  assert.equal(await told('a-pier', 'https://boards.greenhouse.io/pierfoods/jobs/99', 'exists'), false);
  for (const want of ['in', 'new']) await refused(() => login('a-pier', 'https://my.greenhouse.io/users/sign_in', want), 409, 'Passwords, greenhouse.io: ' + EXISTS);
  assert.equal((await listed('ada', 'greenhouse.io')).reason, EXISTS);
  good(await login('a-elm', DAYFORCE('elmmetals'), 'new'));
  assert.equal(await told('a-elm', DAYFORCE('elmmetals'), 'refused'), true);
  assert.equal(await told('a-elm', DAYFORCE('elmmetals'), 'exists'), false, 'refused, and there is one already: not ours');
  for (const word of [first, dune, elm, pier]) secrets.add(word.password);
  // What stands there may be deleted by a person. Then there is none, and nothing can be said about it.
  good(await desk('admin', 'ada/portal-accounts/' + kept('ada', 'greenhouse.io').id, undefined, 'DELETE'));
  assert.deepEqual(good(await login('a-pier', 'https://boards.greenhouse.io/pierfoods/jobs/99')), { none: true, terms: false });
  await refused(() => ask('a-pier', 'login/said', { url: 'https://my.greenhouse.io/', how: 'in' }), 409, 'No log-in is saved for this page.');
  for (const how of [undefined, 'yes', 'toString', 7]) await refused(() => ask('a-own', 'login/said', { url: QUAY, how }), 422, 'Send how as one of in, made, refused, exists, closed.');

  // Two forms at the same employer ask in the same moment: one account, and both get its password.
  const both = await Promise.all(Array.from({ length: 4 }, () => login('a-pier', 'https://boards.greenhouse.io/pierfoods/jobs/99', 'new'))), given = new Set(both.map((one) => good(one).password));
  assert.deepEqual([given.size, rows("SELECT id FROM applydesk_portal_accounts WHERE candidate_id = 'ada' AND host = 'greenhouse.io'").length], [1, 1]);
  secrets.add([...given][0]);

  // Another customer at the same employer has a log-in of their own, and never sees the one of somebody else.
  await refused(() => login('c-own', QUAY, 'new'), 409, OFF);
  jobEmail('cleo');
  await decide('cleo', { way: 'own', signsIn: true });
  assert.deepEqual(good(await login('c-own', QUAY)), { none: true, terms: false });
  const cleo = good(await login('c-own', QUAY, 'new'));
  assert.deepEqual([cleo.email, cleo.isNew, STRONG.test(cleo.password)], ['cleo.jobs@example.net', true, true]);
  secrets.add(cleo.password);

  // The employer's own site: careers., id. and login. are one house. Another part of it can be somebody else's, so its page gets nothing.
  for (const host of ['id', 'login', 'www', 'jobs.ie']) assert.notEqual(good(await login('a-own', `https://${host}.quayside-foods.example/login`)).password, undefined, host);
  assert.equal(good(await login('a-own', 'https://quayside-foods.example/login')).host, 'careers.quayside-foods.example');
  assert.deepEqual(good(await login('a-own', 'https://shop.quayside-foods.example/login')), { none: true, terms: false });

  // Gmail and the job sites are saved for a person. No page gets them, not even one of a firm whose site is Google's.
  for (const [site, password] of [['gmail', 'Mail-box-9-words'], ['linkedin', 'Link-in-8-words']]) { secrets.add(password); good(await desk('admin', 'ada/portal-accounts', { site, loginEmail: 'ada.jobs@example.net', password }, 'PUT')); }
  role('a-search', 'ada', 'Google', 'https://careers.google.com/jobs/7');
  await stand(['a-search']);
  await refused(() => login('a-search', 'https://careers.google.com/login'), 409, HAND('google.com'));
}

part('when something is missing');
// Something changes between the moment a password is read and the moment it is written down that it goes out.
const { batch } = env.DB, meanwhile = (query, table = 'applydesk_portal_accounts') => {
  let left = Boolean(query);
  env.DB.batch = async (queries) => { if (left && new RegExp('^(INSERT INTO|UPDATE) ' + table).test(queries[0].query)) { left = false; put(query); } return batch.call(env.DB, queries); };
};
{
  const none = () => assert.equal(row("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id = 'cleo' AND host <> 'careers.quayside-foods.example'").n, 0);
  role('c-new', 'cleo', 'Reed Boats', 'https://reedboats.teamtailor.com/jobs/5');
  await stand(['c-own', 'c-new']);
  const REED = 'https://reedboats.teamtailor.com/login', fresh = () => login('c-new', REED, 'new');
  put("DELETE FROM customer_addresses WHERE candidate_id = 'cleo'");
  await refused(fresh, 409, 'This customer has no job email yet, so no account can be made for them.');
  jobEmail('cleo');
  put("UPDATE customer_vaults SET new_password = 'same' WHERE candidate_id = 'cleo'");
  await refused(fresh, 409, 'No password for new accounts is chosen for this customer. Choose one under Passwords.');
  put("UPDATE customer_vaults SET new_password = 'own' WHERE candidate_id = 'cleo'");
  env.GRADHARBOUR_PORTAL_VAULT_KEY = '';
  for (const work of [fresh, () => login('c-own', QUAY)]) await refused(work, 409, 'The portal vault is not set up yet.');
  env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY1;
  // Paused, over, or asked for everything to be deleted: nobody applies for this customer now.
  for (const [off, on] of [["UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'cleo'", "UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'cleo'"], [`UPDATE customer_services SET expires_on = '${day(-2)}' WHERE candidate_id = 'cleo'`, "UPDATE customer_services SET expires_on = '2199-01-01' WHERE candidate_id = 'cleo'"],
    ["INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('cleo', '2026-12-01T00:00:00.000Z')", "DELETE FROM service_deletion_requests WHERE candidate_id = 'cleo'"]]) {
    put(off);
    for (const work of [fresh, () => login('c-own', QUAY), () => ask('c-own', 'code', { url: QUAY, since: iso() })]) {
      const from = last(), was = vault(), answer = await work();
      assert.ok([404, 409].includes(answer.status) && Object.keys(answer.read).join() === 'error', off + ': ' + answer.text);
      assert.deepEqual([vault() === was, lines(from)], [true, []]);
    }
    put(on);
  }
  // An owner switches it off, or somebody changes the log-in, between the moment it is read and the moment it is given: then what was read is not true any more, and it does not go out.
  meanwhile("UPDATE customer_vaults SET signs_in = 0, version = version + 1 WHERE candidate_id = 'cleo'");
  let answer = await fresh();
  says(answer, 409, 'This log-in is being changed at this moment. Try again.');
  none();
  await decide('cleo', { signsIn: true });
  meanwhile("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('cleo', '2026-12-01T00:00:00.000Z')");
  says(await fresh(), 409, 'This log-in is being changed at this moment. Try again.');
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'cleo'");
  none();
  meanwhile("UPDATE applydesk_portal_accounts SET status = 'needs-attention', attention_reason = 'Locked' WHERE candidate_id = 'cleo'");
  says(await login('c-own', QUAY), 409, 'Passwords, careers.quayside-foods.example: Locked');
  put("UPDATE applydesk_portal_accounts SET status = 'connected', attention_reason = NULL WHERE candidate_id = 'cleo'");
  // Deleted by a person in that moment: read again, there is none.
  meanwhile("DELETE FROM applydesk_portal_accounts WHERE candidate_id = 'cleo'");
  assert.deepEqual(good(await login('c-own', QUAY)), { none: true, terms: false });
  meanwhile(null);
  answer = good(await fresh());
  secrets.add(answer.password);
  assert.equal(answer.host, 'reedboats.teamtailor.com');
}

// ---------- The code or the link that a page sends by email ----------
part('codes and links from the mailbox');
const code = (data = {}, id = 'a-own', pc) => ask(id, 'code', { url: QUAY, since: iso(-1 / 1440), ...data }, pc);
{
  const NOBODY = 'No Gmail is connected for this customer, so the code has to be put in by hand.';
  const connect = async (id) => add('job_mailboxes', { candidate_id: id, address: id + '.jobs@example.net', encrypted_token: await made.jobEncrypt(env, id, id + '.jobs@example.net', 'refresh-' + id), connected_at: iso(-1) });
  await stand(['a-own', 'a-two', 'a-work', 'c-own']);
  await refused(() => code(), 409, NOBODY);
  assert.deepEqual([good(await desk('owner', 'ada/vault')).mailbox, good(await desk('owner', 'ada/vault')).codes], ['none', false]);
  // An address that only passes its emails on to us is no mailbox to look into.
  add('job_inboxes', { candidate_id: 'ada', heard_at: iso() });
  await refused(() => code(), 409, NOBODY);
  assert.equal(good(await desk('owner', 'ada/vault')).mailbox, 'forwarding');
  for (const id of ['ada', 'cleo']) await connect(id);
  assert.deepEqual([good(await desk('owner', 'ada/vault')).mailbox, good(await desk('owner', 'ada/vault')).codes], ['connected', true]);
  for (const since of [undefined, null, 'soon', 5]) await refused(() => code({ since }), 422, 'Send since as a time.');

  // One email at a time in the box of the customer: who sent it, when, and what it says. The page is the employer's own site, else the one of its application system.
  const box = (...mails) => { inbox.clear(); asked.length = 0; for (const one of mails) mail(one); };
  const said = async (data, id) => { const from = last(), answer = good(await code(data, id)); return [answer.code ?? null, answer.link ?? null, lines(from).map((line) => line.action)]; };
  const text = 'Your verification code is 482913. It works for 10 minutes.', WORK = 'https://harbourlogistics.wd3.myworkdayjobs.com/en-US/careers/login', CODE = ['482913', null, ['ApplyJet used an emailed code']], NONE = [null, null, []];
  secrets.add('482913');
  for (const [why, one, want, data, id] of [
    ['the site itself', {}, CODE], ['another host of the same site', { from: 'no-reply@mail.quayside-foods.example' }, CODE], ['the system behind the site', { from: 'no-reply@icims.com', name: 'Quayside Foods' }, CODE], ['a system that sends from a second domain', { from: 'no-reply@us.greenhouse-mail.io' }, CODE],
    ['the page of a system', { from: 'harbourlogistics@myworkday.com' }, CODE, { url: WORK }, 'a-work'], ['its employer', { from: 'jobs@harbourlogistics.example' }, CODE, { url: WORK }, 'a-work'],
    ['another system than the one of the page', { from: 'no-reply@icims.com' }, NONE, { url: WORK }, 'a-work'], ['a stranger', { from: 'no-reply@careers-help.example' }, NONE], ['a host that only begins like the site', { from: 'no-reply@quayside-foods.example.evil.example' }, NONE], ['a host that only ends like it', { from: 'no-reply@notquayside-foods.example' }, NONE],
    ['a job site', { from: 'jobs-noreply@linkedin.com', name: 'Quayside Foods' }, NONE], ['Google', { from: 'no-reply@accounts.google.com' }, NONE], ['a free mailbox', { from: 'quaysidefoods@gmail.com', name: 'Quayside Foods' }, NONE],
    ['a sender that is not proven', { pass: 'fail' }, NONE], ['proven for another domain', { proven: 'evil.example' }, NONE], ...['SPAM', 'TRASH', 'SENT', 'DRAFT'].map((label) => [label, { labels: [label] }, NONE]),
    ['older than the page', { ago: 120000 }, NONE], ['after the page asked', { ago: 50000 }, CODE], ['long before', { ago: 40 * 60000 }, NONE, { since: iso(-1) }], ['half an hour at most', { ago: 29 * 60000 }, CODE, { since: iso(-1) }],
    ['a computer whose clock runs ahead', { ago: 80000 }, CODE, { since: iso(1) }], ['and an older one then', { ago: 100000 }, NONE, { since: iso(1) }], ['from tomorrow', { ago: -10 * 60000 }, NONE],
  ]) {
    box({ text, ...one });
    assert.deepEqual(await said(data, id), want, why);
    assert.equal(asked.filter((call) => call.whole).length, want === NONE ? 0 : 1, why + ': no email is opened that is not for us');
  }
  assert.match(asked.find((call) => call.q).q, /^-in:sent after:\d{10}$/);
  let seen = await during(async () => { box({ text }); good(await code()); });
  assert.deepEqual(seen.map(({ id: _, ...line }) => line), [{ kind: 'agent', actor: 'agent:owner-pc', who: 'owner@example.com', action: 'ApplyJet used an emailed code', subject: 'a-own', customer: 'ada', details: { host: 'careers.quayside-foods.example', computer: 'PC of owner' } }]);
  // The mailbox of another customer is never looked into: the same code waits there for somebody else.
  inbox.clear();
  mail({ text, who: 'cleo' });
  assert.deepEqual(await said(), NONE);
  assert.deepEqual(await said({}, 'c-own'), CODE);

  // Two forms wait for a code at once, and a system writes for both employers: the email that names the other one is not for us. Once that form is done with, its name says nothing.
  const other = { from: 'no-reply@icims.com', name: 'Harbour Logistics', text };
  box(other);
  assert.deepEqual(await said(), NONE);
  box({ ...other, name: 'Quayside Foods and Harbour Logistics' });
  assert.deepEqual(await said(), CODE);
  put("UPDATE window_forms SET state = 'sent' WHERE match_id = 'a-work'");
  box(other);
  assert.deepEqual(await said(), CODE);
  // Of several, the one that speaks of a code, then the one that names this employer, then the newest. One of them is opened, not more.
  secrets.add('111222').add('333444');
  box({ text: 'Your verification code is 111222.', ago: 30000 }, { text: 'Your verification code is 482913.', ago: 20000 }, { subject: 'Your account', text: 'Welcome to our careers site. 333444 people work here.', ago: 0 });
  assert.deepEqual(await said(), CODE);
  assert.deepEqual([asked.filter((call) => call.whole).length, asked.filter((call) => call.id).length], [1, 4]);
  box({ text: 'Your verification code is 482913.', name: 'Quayside Foods', from: 'no-reply@icims.com', ago: 30000 }, { text: 'Your verification code is 333444.', from: 'no-reply@icims.com', ago: 20000 });
  assert.deepEqual(await said(), CODE);
  box({ text, ago: 30000 }, { from: 'no-reply@icims.com', name: 'Quayside Foods', subject: 'Your account at Quayside Foods', text: 'Welcome, sign in here: https://careers.quayside-foods.example/login', ago: 20000 });
  assert.deepEqual(await said(), CODE, 'the one with the code, though the other one is newer and names the employer');
  // The code stands only in the body, or only in the page of the email.
  box({ text: 'Hello Ada,\n\nenter this code to go on:\n\n482913\n\nThank you', snippet: 'Hello Ada, enter this' });
  assert.deepEqual(await said(), CODE);
  box({ html: '<p>Your one-time passcode:</p><h1>482913</h1>', snippet: 'Your one-time passcode' });
  assert.deepEqual(await said(), CODE);

  // A link instead of a code: only over https, only to this site or a known system, and not the ones that end or change something.
  const LINK = 'https://careers.quayside-foods.example/confirm?token=Ab3dE5fG7h', page = (link, words = 'Confirm your email') => ({ subject: 'Please confirm your email', text: 'Hello Ada, please confirm your email address with the button in this email, so that we can go on.', html: `<p>Hello Ada</p><a href="${link}">${words}</a>` });
  secrets.add('Ab3dE5fG7h');
  for (const [why, one, want] of [['on the page itself', page(LINK), LINK], ['on the system behind the site', page('https://quayside.icims.com/verify/Ab3dE5fG7h'), 'https://quayside.icims.com/verify/Ab3dE5fG7h'], ['in plain words', { subject: 'Verify your email', text: 'Verify it here: ' + LINK + '.' }, LINK],
    ['on a host of somebody else', page('https://careers-quayside-foods.example/confirm?token=Ab3dE5fG7h'), null], ['without https', page('http://careers.quayside-foods.example/confirm?token=Ab3dE5fG7h'), null], ['on a job site', page('https://www.linkedin.com/confirm?token=Ab3dE5fG7h'), null],
    ['another port', page('https://careers.quayside-foods.example:8443/confirm?token=Ab3dE5fG7h'), null], ['a name in front', page('https://careers.quayside-foods.example@evil.example/confirm?token=Ab3dE5fG7h'), null], ['to leave the list', page('https://careers.quayside-foods.example/unsubscribe?token=Ab3dE5fG7h', 'Unsubscribe'), null],
    ['a new password', page('https://careers.quayside-foods.example/reset?token=Ab3dE5fG7h', 'Reset your password'), null]]) {
    box(one);
    assert.deepEqual(await said(), [null, want, want ? ['ApplyJet used an emailed link'] : []], why);
  }
  box({ ...page(WORK.replace('login', 'activate/Ab3dE5fG7h')), from: 'harbourlogistics@myworkday.com' });
  put("UPDATE window_forms SET state = 'work' WHERE match_id = 'a-work'");
  assert.equal((await said({ url: WORK }, 'a-work'))[1], WORK.replace('login', 'activate/Ab3dE5fG7h'));
  box({ ...page('https://quayside.icims.com/verify/Ab3dE5fG7h'), from: 'harbourlogistics@myworkday.com' });
  assert.deepEqual(await said({ url: WORK }, 'a-work'), NONE, 'on the page of one system no link to another');
  // Both in one email: the window takes what its page asks for.
  box({ ...page(LINK), text: 'Your verification code is 482913.' });
  assert.deepEqual(await said(), ['482913', LINK, ['ApplyJet used an emailed code']]);
  // An email that only speaks of an account counts after 15 seconds: until then the one with the code can still come.
  const hello = { subject: 'Your account at Quayside Foods', text: 'Hello Ada, sign in here: https://careers.quayside-foods.example/login?ticket=Ab3dE5fG7h' };
  box({ ...hello, ago: 5000 });
  assert.deepEqual(await said(), NONE);
  box({ ...hello, ago: 20000 });
  assert.equal((await said())[1], 'https://careers.quayside-foods.example/login?ticket=Ab3dE5fG7h');
  // And one that speaks of nothing like it is not opened at all.
  box({ subject: 'We have your application', text: 'Thank you for applying to Quayside Foods. 482913', ago: 20000 });
  assert.deepEqual([await said(), asked.filter((call) => call.whole).length], [NONE, 0]);

  // Where only a person signs in, no code is looked for either; and none for a form that is not open, or a customer who is switched off.
  box({ text });
  for (const [url, why] of [['https://accounts.google.com/', HAND('Gmail')], ['https://careers.elmmetals.example/', STRANGE], ['http://careers.quayside-foods.example/', 'This page has no address that a log-in belongs to. A person signs in there.']]) await refused(() => code({ url }), 409, why);
  await refused(() => code({}, 'a-own', 'admin-pc'), 409, 'Somebody else has this role now.');
  await decide('ada', { signsIn: false });
  await refused(() => code(), 409, OFF);
  await decide('ada', { signsIn: true });
  assert.equal(asked.length, 0, 'nobody looked into the mailbox');

  // Google has a bad day: the window hears that, and not what went wrong inside. A permission that ended is no mailbox any more.
  google = (token) => (token ? Response.json({ access_token: 'access' }) : new Response('Ada 482913', { status: 500 }));
  await refused(() => code(), 502, 'The mailbox could not be read. Try again in a minute.');
  assert.deepEqual(logged.splice(0), ['ApplyJet could not read a mailbox for a code: Error']);
  google = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
  says(await code(), 409, NOBODY);
  google = null;
  assert.equal(good(await desk('owner', 'ada/vault')).codes, false);
  says(await code(), 409, NOBODY);
}

// ---------- The rules one by one ----------
part('tables of words and addresses');
{
  for (const [text, want] of [['Your verification code is 482913.', '482913'], ['Your code: 482 913', '482913'], ['Your code is 482-913.', '482913'], ['Code: 4 8 2 9 1 3', '482913'], ['482913 is your Quayside verification code', '482913'], ['"482913" is the code', '482913'], ['Use the code AB12CD to go on', 'AB12CD'],
    ['Enter this code:\nKx7TqPmw\nThank you', 'Kx7TqPmw'], ['Ihr Code lautet 482913.', '482913'], ['Verification code\n\n4829\n\nIt works for 10 minutes', '4829'], ['Your code expires at 14:30.\nCode: 482913', '482913'], ['The code, which works for ten minutes, is 482913', '482913'], ['Your PIN is 4829', '4829'],
    ['Job code: 482913', null], ['Reference code 482913', null], ['Our post code is 482913', null], ['Use the promo code SAVE2026', null], ['Your code\n2026', null], ['Your passcode is WELCOME', null], ['Please enter the code from LinkedIn', null], ['Our code of conduct: call 01 678 9012', null],
    ['The code is behind https://careers.quayside-foods.example/c/482913', null], ['Ask code482913@quayside-foods.example', null], ['We have 482913 candidates', null], ['', null]]) assert.equal(made.loginCodeIn(text), want, text);
  const own = 'careers.quayside-foods.example', at = 'https://' + own, allowed = (host) => host === own || host.endsWith('.icims.com');
  for (const [text, want] of [[`Confirm your email: ${at}/c/abc`, at + '/c/abc'], [`Confirm your email\n${at}/c/abc\n`, at + '/c/abc'], [`${at}/c/abc confirm your email`, at + '/c/abc'], [`Look: ${at}/verify?x=1.`, at + '/verify?x=1'], [`(${at}/activate/9)`, at + '/activate/9'],
    [`Sign in: ${at}/login\nVerify your email: ${at}/c/abc`, at + '/c/abc'], [`Verify your email: https://a.icims.com/c/1\nVerify your email: ${at}/c/2`, at + '/c/2'], [`Our jobs: ${at}/jobs`, null], [`Not you? ${at}/c/abc`, null], [`Unsubscribe: ${at}/verify-out`, at + '/verify-out'], [`Verify: ${at}/unsubscribe/verify`, null],
    [`Reset your password: ${at}/r/1`, null], [`Confirm: http://${own}/c/abc`, null], ['Confirm: https://evil.example/c/abc', null], [`Confirm: ${at}/${'x'.repeat(2000)}`, null], ['', null]]) assert.equal(made.loginLinkIn(text, own, allowed), want, text);

  // Whose account it is: [address, the role in hand, the place, the page that is kept].
  const place = (url, role) => { const found = made.loginPlace(new URL(url), role); return found && [found.host, found.page]; };
  for (const [url, role, want] of [['https://careers.quayside-foods.example/login', null, ['careers.quayside-foods.example', 'https://careers.quayside-foods.example/login']], ['https://smartrecruiters.com/x', null, ['smartrecruiters.com', 'https://smartrecruiters.com/x']],
    ['https://harbour.tbe.taleo.net/careers/login?org=PIERFOODS&cws=1', null, ['pierfoods.taleo.net', 'https://harbour.tbe.taleo.net/careers/login?org=PIERFOODS']], ['https://pierfoods.taleo.net/careersection/2/login.jsf?lang=en', null, ['pierfoods.taleo.net', 'https://pierfoods.taleo.net/careersection/2/login.jsf']],
    ['https://recruiting2.ultipro.com/PIE1000/JobBoard/5d0c/Account/Login', null, ['pie1000.ultipro.com', 'https://recruiting2.ultipro.com/PIE1000/JobBoard/5d0c/Account/Login']], ['https://sjobs.brassring.com/TGnewUI/Search/Home/Home?partnerid=25666&siteid=5', null, ['25666.brassring.com', 'https://sjobs.brassring.com/TGnewUI/Search/Home/Home?partnerid=25666']],
    ['https://sjobs.brassring.com/login', { url: 'https://careers.pierfoods.example/jobs/1', company: 'Pier Foods Ltd' }, ['pierfoods.brassring.com', null]], ['https://sjobs.brassring.com/login', { url: 'https://ie.indeed.com/viewjob?jk=1', company: 'Pier Foods Ltd' }, ['pierfoods.brassring.com', null]], ['https://sjobs.brassring.com/login', null, null],
    ['https://jobs.dayforcehcm.com/en-US/CANDIDATEPORTAL/login', { url: 'https://jobs.dayforcehcm.com/en-US/pierfoods/CANDIDATEPORTAL/jobs/4', company: '' }, ['pierfoods.dayforcehcm.com', 'https://jobs.dayforcehcm.com/en-US/pierfoods/CANDIDATEPORTAL/jobs/4']]]) assert.deepEqual(place(url, role), want, url);
  // No system stands in two rows, none is a place where only a person signs in, and every row that shares a host says how to find the employer.
  const domains = made.LOGIN_SYSTEMS.flatMap((one) => [...one.on, ...(one.mail || [])]);
  assert.equal(new Set(domains).size, domains.length);
  assert.deepEqual(domains.filter((one) => made.loginByHand(one) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(one)), []);
  assert.deepEqual(made.LOGIN_SYSTEMS.filter((one) => Boolean(one.shared) !== Boolean(one.by)), []);
  // The job sites that the board of roles knows are never signed in to by a program.
  assert.deepEqual(made.BOARD_JOB_SITES.filter((name) => !made.loginByHand('www.' + (name.endsWith('.') ? name + 'com' : name))), []);
}

// ---------- Another key ----------
part('another key');
{
  const later = { GRADHARBOUR_PORTAL_VAULT_KEY: KEY2, GRADHARBOUR_PORTAL_VAULT_KEY_VERSION: '2', GRADHARBOUR_PORTAL_VAULT_KEY_OLD: KEY1 }, UNREAD = 'This saved password cannot be read. Save it again.';
  const versions = () => [rows('SELECT DISTINCT key_version AS v FROM applydesk_portal_accounts ORDER BY 1'), rows('SELECT DISTINCT key_version AS v FROM customer_vaults WHERE secret_enc IS NOT NULL ORDER BY 1')].map((list) => list.map((one) => one.v).join());
  await decide('ada', { password: TWO });
  const dora = good(await desk('admin', 'dora/portal-accounts')).accounts.find((one) => one.site === 'other');
  assert.deepEqual(versions(), ['1', '1']);
  // The key changed and the old one was lost: nothing opens, and nothing breaks. With the old one still there everything opens, and what a person opens is sealed again.
  Object.assign(env, later, { GRADHARBOUR_PORTAL_VAULT_KEY_OLD: '' });
  says(await desk('admin', `dora/portal-accounts/${dora.id}/reveal`, {}), 409, UNREAD);
  says(await desk('admin', 'dora/vault/reveal', {}), 409, UNREAD);
  await refused(() => login('a-own', QUAY), 409, UNREAD);
  await refused(() => login('a-search', 'https://jobs.lever.co/google/7/login', 'new'), 409, UNREAD);
  env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD = KEY1;
  assert.equal(good(await desk('admin', `dora/portal-accounts/${dora.id}/reveal`, {})).password, 'Made-up-7-words');
  assert.equal(good(await desk('admin', 'dora/vault/reveal', {})).password, ONE);
  assert.deepEqual([row('SELECT key_version AS v FROM applydesk_portal_accounts WHERE id = ?', dora.id).v, row("SELECT key_version AS v FROM customer_vaults WHERE candidate_id = 'dora'").v], [2, 2]);
  assert.equal(good(await login('a-own', QUAY)).password, 'Put-in-by-hand-3');
  assert.equal(good(await login('a-search', 'https://jobs.lever.co/google/7/login', 'new')).password, TWO);
  assert.equal(row("SELECT key_version AS v FROM applydesk_portal_accounts WHERE candidate_id = 'ada' AND host = 'jobs.lever.co'").v, 2);
  // The rest is sealed again a few at a time, and then the old key can go.
  let turns = 0, done = 0;
  for (let n = 1; n; turns++) { n = await made.applydeskVaultReseal(env); assert.ok(n <= 3 && turns < 20); done += n; }
  assert.ok(done > 5, 'both kinds of rows: ' + done);
  assert.deepEqual(versions(), ['2', '2']);
  env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD = '';
  assert.equal(good(await desk('owner', 'ada/vault/reveal', {})).password, TWO);
  assert.equal(good(await login('a-own', QUAY)).password, 'Put-in-by-hand-3');
  // A sealed password opens only at its own place: not under another host or customer, and not the one for new accounts as an account, nor the other way round.
  const mine = kept('ada', 'careers.quayside-foods.example'), chosen = row("SELECT secret_enc FROM customer_vaults WHERE candidate_id = 'ada'").secret_enc, theirs = row("SELECT secret_enc FROM applydesk_portal_accounts WHERE id = ?", dora.id).secret_enc;
  for (const [field, value, back] of [['host', 'quayside-foods.example', mine.host], ['secret_enc', chosen, mine.secret_enc], ['secret_enc', theirs, mine.secret_enc]]) {
    put(`UPDATE applydesk_portal_accounts SET ${field} = ? WHERE id = ?`, value, mine.id);
    await refused(() => login('a-own', QUAY), 409, UNREAD);
    put(`UPDATE applydesk_portal_accounts SET ${field} = ? WHERE id = ?`, back, mine.id);
  }
  for (const secret of [mine.secret_enc, row("SELECT secret_enc FROM customer_vaults WHERE candidate_id = 'dora'").secret_enc]) {
    put("UPDATE customer_vaults SET secret_enc = ? WHERE candidate_id = 'ada'", secret);
    says(await desk('owner', 'ada/vault/reveal', {}), 409, UNREAD);
  }
  put("UPDATE customer_vaults SET secret_enc = ? WHERE candidate_id = 'ada'", chosen);
  // Somebody takes it away at the moment it is read: nothing is written down, so nothing goes out.
  meanwhile("UPDATE customer_vaults SET secret_enc = NULL, key_version = NULL WHERE candidate_id = 'dora'", 'customer_vaults');
  const seen = await during(async () => says(await desk('owner', 'dora/vault/reveal', {}), 409, 'Somebody changed this password at this moment. Open it again.'));
  meanwhile(null);
  assert.deepEqual(seen, []);
  assert.equal(good(await login('a-own', QUAY)).password, 'Put-in-by-hand-3');
}

// ---------- When a customer leaves ----------
part('when a customer leaves');
{
  // Thirty days after the last service ended everything goes: the log-ins, and what was decided about new ones. Somebody who never had a service: with the nightly round.
  customer('eli', 'Eli Customer', { ends: day(-31) });
  customer('fay', 'Fay Customer', { ends: day(-29) });
  customer('gus', 'Gus Customer', { service: false });
  const left = (who) => [row('SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id = ?', who).n, row('SELECT COUNT(*) AS n FROM customer_vaults WHERE candidate_id = ?', who).n];
  for (const who of ['eli', 'fay', 'gus']) {
    good(await desk('owner', who + '/vault', { version: 0, password: ONE }, 'PUT'));
    good(await desk('admin', who + '/portal-accounts', { site: 'gmail', loginEmail: who + '@example.com', password: 'Made-up-7-words' }, 'PUT'));
    put('UPDATE applydesk_portal_accounts SET created_at = ?1, updated_at = ?1 WHERE candidate_id = ?2', iso(-400), who);
    put('UPDATE customer_vaults SET updated_at = ? WHERE candidate_id = ?', iso(-400), who);
  }
  let seen = await during(async () => assert.equal(await made.applydeskVaultPurge(env), 2));
  assert.deepEqual([left('eli'), left('fay'), left('gus')], [[0, 0], [1, 1], [1, 1]]);
  assert.deepEqual(seen.map(({ kind, action, customer: who, details }) => [kind, action, who, details]).sort(), [['system', 'Log-ins on career pages: settings deleted (service ended)', 'eli', null], ['system', 'Portal password deleted (service ended)', 'eli', { host: 'google.com' }]]);
  assert.equal(await made.applydeskVaultPurge(env), 0);
  const before = left('ada');
  await made.retentionRun(env);
  assert.deepEqual([left('fay'), left('gus'), left('ada')], [[1, 1], [0, 0], before]);
}

// ---------- Not every password at one go ----------
part('twenty an hour');
{
  // Whoever gets hold of the key file of a computer, or of a page that was left open, sees 20 passwords within an hour and not all there are.
  const LIMIT = '20 passwords were looked at within an hour. Wait a while, or ask an owner to look into Team > Computers.', REACHED = 'Portal password limit reached', app = (who, ...rest) => door(who + '-pc', ...rest), hour = 1 / 24;
  const reached = () => lines().filter((one) => one.action === REACHED), older = (days) => put("UPDATE staff_activity SET occurred_at = ? WHERE action LIKE '%password viewed'", iso(days));
  customer('hal', 'Hal Customer');
  customer('ivy', 'Ivy Customer');
  jobEmail('hal');
  older(-hour - 0.001); // what this check looked at so far is more than an hour ago
  for (const who of ['hal', 'ivy']) good(await desk('owner', who + '/vault', { version: 0, password: ONE }, 'PUT'));
  for (const named of ['gmail', 'linkedin', 'indeed', 'glassdoor', 'irishjobs', 'jobs-ie']) good(await desk('owner', 'hal/portal-accounts', { site: named, loginEmail: 'hal@example.org', password: 'Made-up-7-words' }, 'PUT'));
  const { account: other } = good(await desk('owner', 'ivy/portal-accounts', { site: 'linkedin', loginEmail: 'ivy@example.org', password: 'Made-up-7-words' }, 'PUT'));
  for (let n = 1; n < 18; n += 1) good(await desk('owner', 'hal/portal-accounts', { page: `https://careers.employer-${n}.example/`, loginEmail: 'hal.jobs@example.net', password: 'Made-up-7-words' }, 'PUT'));
  const saved = good(await desk('owner', 'hal/portal-accounts')).accounts, path = (one) => `hal/portal-accounts/${one.id}/reveal`, named = saved.filter((one) => one.site !== 'other'), sites = saved.filter((one) => one.site === 'other');
  assert.deepEqual([named.length, sites.length], [6, 17]);
  // Twenty different ones: every job site, the mailbox, career pages and the password for new accounts, now in the app and now in Operations. The same site of two customers is two.
  const twenty = [...named, ...sites.slice(0, 11)].map(path).concat('hal/vault/reveal', 'ivy/vault/reveal', `ivy/portal-accounts/${other.id}/reveal`), next = path(sites[13]);
  assert.equal(new Set(twenty).size, 20);
  for (const [n, one] of twenty.entries()) good(await (n % 2 ? app : desk)('owner', one, {}));
  assert.deepEqual(reached(), []);
  // The next one is refused in both, whichever kind it is and whoever it belongs to. The page of nobody says that it was looked at, and the diary says it once.
  const before = [kept('hal', sites[13].host), row("SELECT * FROM customer_vaults WHERE candidate_id = 'ada'")];
  const seen = await during(async () => { for (const ask of [app, desk]) for (const one of [next, 'ada/vault/reveal']) { const no = await ask('owner', one, {}); says(no, 429, LIMIT); assert.ok(!('password' in no.read)); } });
  assert.deepEqual(seen.map(({ kind, who, action, customer: whose, details }) => [kind, who, action, whose, details]), [['staff', 'owner@example.com', REACHED, null, { computer: 'PC of owner' }]]);
  assert.deepEqual([kept('hal', sites[13].host), row("SELECT * FROM customer_vaults WHERE candidate_id = 'ada'")], before);
  // One of the twenty again counts once, and somebody else has twenty of their own.
  for (const ask of [app, desk]) for (const one of [twenty[0], twenty[8], 'hal/vault/reveal']) good(await ask('owner', one, {}));
  assert.equal(good(await app('admin', next, {})).password, 'Made-up-7-words');
  says(await desk('owner', next, {}), 429, LIMIT);
  // A log-in that is deleted makes no room, and one that is gone still says so to somebody who has some left.
  good(await desk('owner', path(sites[0]).replace('/reveal', ''), undefined, 'DELETE'));
  says(await desk('owner', next, {}), 429, LIMIT);
  // All at the same moment, and no look is written down before every one of them has asked: not one more slips through. The admin has seen one already, so 19 are left.
  let here = 0, go;
  const everybody = new Promise((done) => { go = done; });
  env.DB.batch = async (queries) => { if (queries.some((one) => one.query.includes('last_revealed_at = ?'))) { if (++here === 21) go(); await everybody; } return batch(queries); };
  crowd = true;
  const rush = await Promise.all([...named, ...sites.slice(1, 17)].filter((one) => path(one) !== next).map((one, n) => (n % 2 ? app : desk)('admin', path(one), {})));
  crowd = false;
  env.DB.batch = batch;
  assert.deepEqual([rush.length, rush.filter((one) => one.status === 200).length, rush.filter((one) => one.status === 429).length], [21, 19, 2]);
  assert.equal(reached().length, 2, 'one line for each of the two');
  // An hour later the diary has another line, and once the looks are an hour old there is room again.
  put('UPDATE staff_activity SET occurred_at = ? WHERE action = ?', iso(-hour - 0.001), REACHED);
  says(await app('owner', next, {}), 429, LIMIT);
  says(await app('owner', next, {}), 429, LIMIT);
  assert.equal(reached().length, 3);
  older(-hour - 0.001);
  assert.equal(good(await app('owner', next, {})).password, 'Made-up-7-words');
  // Counting does not read the whole diary, and the words of every site there is are counted.
  for (const query of [`SELECT ${made.VAULT_MAY_LOOK} AS may`, `SELECT 1 FROM ${made.VAULT_LOOKED} LIMIT 1`]) {
    const plan = world.sql.prepare('EXPLAIN QUERY PLAN ' + query).all().map((one) => one.detail).join('; ');
    assert.ok(plan.includes('USING INDEX staff_activity_viewed (actor_email=? AND occurred_at>?)') && !plan.includes('SCAN staff_activity'), plan);
  }
  for (const one of made.CONNECTION_SITES) if (one.host) assert.ok(made.VAULT_LOOKED.includes(`'${one.label} password viewed'`), one.label + ' is not counted');
}

// ---------- And nowhere a password ----------
part('nowhere in clear');
{
  // What the app and Operations read about a customer, their file, the diary and the copy of their data: asked for once more, now that everything is in there, and looked through below.
  const all = ['app', 'app/list?what=sent', 'app/rooms', 'app/pulse', 'apply-queue', 'roles/a-own', ...['vault', 'portal-accounts', 'connections', 'connect-email', 'autopilot'].map((one) => 'candidates/ada/' + one)], from = answers.length;
  for (const address of all) { good(await send('/api/agent/as/' + address, { authorization: 'Bearer ' + computers['owner-pc'] })); good(await send('/api/staff/' + address, { origin, ...as('owner') })); }
  for (const [path, who, holds] of [['/api/staff/activity', 'owner', 'Portal password viewed'], ['/api/staff/candidates/ada', 'owner', 'Ada'], ['/api/application-service/export', 'ada', 'careers.quayside-foods.example']]) {
    const answer = await send(path, { origin, ...as(who) });
    good(answer);
    assert.ok(answer.text.includes(holds), path + ' does not say ' + holds);
  }
  assert.equal(answers.length - from, all.length * 2 + 3);
}
// A code is six digits, and an ID can have them inside by chance: such a one counts when it stands alone.
const has = (text, secret) => (/^\d+$/.test(secret) ? new RegExp('(?<![\\w-])' + secret + '(?![\\w-])').test(text) : text.includes(secret));
function nowhere(site) {
  // Not in a table, not in the log of the site, and not in an answer that was not asked for one. Nothing was asked of anybody but Google.
  for (const { name } of site.rows("SELECT name FROM sqlite_master WHERE type = 'table'")) { const all = JSON.stringify(site.rows(`SELECT * FROM "${name}"`)); for (const secret of secrets) assert.ok(!has(all, secret), `"${secret}" stands in ${name}`); }
  for (const { path, text } of answers) if (!/\/(?:reveal|login|code)$/.test(path)) for (const secret of secrets) assert.ok(!has(text, secret), `"${secret}" stands in the answer of ${path}`);
  assert.deepEqual([logged, heard], [[], []]);
}
nowhere(world);
console.log('Passed the rules: who decides, who sees a password, what a computer gets and when, codes and links from the right sender only, and no password in clear anywhere.');
if (process.env.PART === 'rules') process.exit(0);

// ---------- The pages ----------
// Made-up customers in a site of their own, an owner and an admin, and a real Chrome. Every button of the tab "Passwords" and of the card in Operations is pressed, and what it does is looked
// up in the database. What goes to the clipboard, into a new tab and onto the clock is caught, so that it can be read.
part('the pages');
const site = await makeWorld(['use']), MADE = 'Made-up-7-words', THREE = 'Harbour-52-lights-long', FOUR = 'Quay!8-lanterns', FIVE = 'Rope%3-and-anchor', pictures = process.env.PICTURES;
for (const secret of [THREE, FOUR, FIVE]) secrets.add(secret);
await fillApp(site); await fillKeys(site);
if (pictures) await mkdir(pictures, { recursive: true });
const written = { async fetch(request, itsEnv) {
  const answer = await worker.fetch(request, itsEnv, { waitUntil() {} }), { pathname } = new URL(request.url);
  if (pathname.startsWith('/api/')) answers.push({ path: pathname, text: await answer.clone().text() });
  return answer;
} };
const browser = await openBrowser('app-vault', { worker: written, env: site.env, people: { owner: as('owner'), admin: as('admin') } });
if (!browser) { console.log('SKIP the pages: no Chrome here.'); process.exit(0); }
const CAUGHT = `Object.assign(globalThis, { opened: [], copied: [], asked: [], yes: true, clock: new Map(), ahead: 0 });
  window.open = (url) => { opened.push(String(url)); return null; };
  window.confirm = (text) => { asked.push(text); return yes; };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { copied.push(text); }, write: async ([one]) => { copied.push(await (await one.getType('text/plain')).text()); } } });
  { const { setTimeout: begin, clearTimeout: end } = globalThis, { now } = Date;
    Date.now = () => now() + ahead;
    globalThis.setTimeout = (work, ms, ...more) => { const id = begin(work, ms, ...more); if (ms > 9000) clock.set(id, { work, ms }); return id; };
    globalThis.clearTimeout = (id) => { clock.delete(id); end(id); }; }
  globalThis.nameOf = (one) => (one.getAttribute('aria-label') || one.labels?.[0]?.innerText || one.innerText).replace(/\\s+/g, ' ').trim();`;
const q = (value) => JSON.stringify(value), pressed = new Set(), there = new Set();
// The same button of another row or another customer is the same button, and so is a switch whose small words changed.
const kindOf = (name) => name.replace(/^Copied$/, 'Copy').replace(/^(Signs in and makes accounts by itself|Accepts the terms of the career page) .*/, '$1').replace(/[\w-]+(?:\.[\w-]+)+|\b(?:Gmail|LinkedIn|Indeed|Glassdoor|IrishJobs|Jobs\.ie)\b/g, '…').replace(/ (?:for|of) (?:Conor|Seán|María|Aoife|Tomasz)\b.*$/, ' of …').replace(/\d+/g, '#');
async function visit(who, path, { width = 1536, height = 640, theme = 'light', phone = false } = {}) {
  const page = await browser.open(who, '/staff-app-kit.js', { width, height, theme, phone }), { click, type, pick } = page, app = path.startsWith('/staff/app'), MINE = app ? '.tab, dialog[open]' : '.cd-ws-card:has([data-id=way])', SAID = app ? '#app-toast' : '.cd-ws-status';
  // As a person does it: the mouse comes from somewhere else, and what was said before is read. Every control in sight is written down, and the one that is pressed.
  async function touch(css, text) {
    await page.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    const [names, name] = await page.run(`(() => { const said = document.querySelector(${q(SAID)}), one = sight(${text === undefined ? q(css) : q(css) + ', ' + q(text)}); if (said && !said.contains(one)) { said.textContent = ''; ${app ? 'said.hidden = true;' : ''} }
      const root = [...document.querySelectorAll(${q(MINE)})];
      return [root.flatMap((box) => [...box.querySelectorAll('button, select, input, summary')]).filter((one) => one.checkVisibility({ visibilityProperty: true })).map(nameOf), one && root.some((box) => box.contains(one)) ? nameOf(one) : '']; })()`);
    for (const one of names) there.add(kindOf(one));
    if (name) pressed.add(kindOf(name));
  }
  await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: CAUGHT });
  page.requests.length = 0;
  await page.goto(path);
  return Object.assign(page, {
    click: async (css, text) => { await page.sees(css, text); await touch(css, text); await click(css, text); }, type: async (css, value) => { await touch(css); await type(css, value); }, pick: async (css, value) => { await touch(css); await pick(css, value); },
    button: (label, root = '') => page.click(`${root} button[aria-label=${q(label)}]`), says: (text) => page.sees(SAID, text), list: (css) => page.run(`[...document.querySelectorAll(${q(css)})].map((one) => one.innerText.replace(/\\s+/g, ' ').trim())`),
    taken: (name) => page.run(name + '.splice(0)'), focus: () => page.run('document.activeElement && nameOf(document.activeElement)'),
    // The clock goes on: whatever waits that long happens now.
    pass: (ms) => page.run(`(() => { const due = [...clock].filter(([, one]) => one.ms === ${ms}); for (const [id, { work }] of due) { clearTimeout(id); work(); } return due.length; })()`),
    // A page asks for news every few seconds, and at once when it comes into sight again: 15 seconds later, by its clock.
    look: async () => { await page.run("ahead += 15000; dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); 1"); await page.quiet(); },
    hears: async (expression, what) => { for (let turns = 0; turns < 40; turns += 1) { await page.look(); if (await page.run(expression)) return; await sleep(250); } throw new Error(who + ': never saw ' + what + '. The page says: ' + (await page.run("(document.querySelector('.tab') ?? document.body).innerText")).replace(/\s+/g, ' ').slice(0, 900)); },
    // The browser writes every refused request into its console. One that is wanted is taken out there again.
    refusal: async (status) => { await page.run('1'); const said = page.wrong(); assert.deepEqual([said.length, said[0]?.includes('status of ' + status)], [1, true], said.join('\n') || 'nothing was refused'); },
    wrong: () => page.problems.splice(0).filter((one) => !one.endsWith('/favicon.ico')), // the empty page it begins on has none
    clean: async (...but) => { const all = await page.run('JSON.stringify([document.documentElement.outerHTML, [...document.querySelectorAll("input, textarea")].map((one) => one.value), { ...localStorage }, { ...sessionStorage }, location.href])'); for (const secret of secrets) if (!but.includes(secret)) assert.ok(!has(all, secret), `"${secret}" stands on the page`); },
    keep: async (name) => { if (pictures) await writeFile(join(pictures, name.replace(/\W+/g, '-') + '.png'), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } });
}
const chosen = (who) => site.row('SELECT * FROM customer_vaults WHERE candidate_id = ?', who), account = (who, host) => site.row('SELECT * FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?', who, host), base = '/api/staff/candidates/';
// Something of another customer changes, so that every page asks anew. And twenty passwords that the owner looked at within the hour.
const moves = () => site.call(base + 'liam/vault', { method: 'PUT', data: { version: chosen('liam')?.version ?? 0, way: chosen('liam')?.new_password === 'own' ? 'same' : 'own' } });
const ENOUGH = '20 passwords were looked at within an hour. Wait a while, or ask an owner to look into Team > Computers.';
const looked = () => { for (let n = 1; n <= 20; n += 1) site.add('staff_activity', { tracking_id: 'T-look-' + n, actor_kind: 'staff', actor_id: 'owner', actor_email: 'owner@example.com', action: 'Portal password viewed', subject_id: 'liam', occurred_at: iso(), candidate_id: 'liam', details: JSON.stringify({ host: `careers.look-${n}.example` }) }); };
const forgotten = () => site.put("DELETE FROM staff_activity WHERE tracking_id LIKE 'T-look-%'");
const opensWith = async (who, rest) => (await site.call(`${base}${who}/${rest}/reveal`, { data: {} })).password;
// What the log of the site says about passwords while something is done: who, what, whose, and the site.
async function noted(work) {
  const from = site.row('SELECT MAX(id) AS id FROM staff_activity').id || 0;
  await work();
  return site.rows('SELECT actor_email AS who, action, candidate_id AS customer, details FROM staff_activity WHERE id > ? ORDER BY id', from).map(({ who, action, customer: whose, details }) => [who.split('@')[0], action, whose, ...[details && JSON.parse(details).host].filter(Boolean)].join(', '));
}

try {
  const SECRET = 'code.secret', NEW = 'the password of new accounts', ALDER = 'careers.aldermoor.example', NORTH = 'northlight.wd3.myworkdayjobs.com', JOBS = 'jobs.brindlewick.example', APPLY = 'apply.dunmarrow.example', mails = { conor: 'conor.jobs@example.net', maria: 'maria.jobs@example.net' };
  const rowOf = (label) => `.key[data-site=${q(label)}]`, inSheet = 'dialog[open]', shown = "document.querySelector('code.secret')?.textContent ?? null";
  const app = await visit('owner', '/staff/app#c/conor/keys');
  const reads = () => app.requests.filter((one) => /\/(?:vault|portal-accounts)(?:$|\?)/.test(one)), looksOf = (page) => page.run(`({ way: [...document.querySelectorAll('#keys-new [aria-pressed]')].map((one) => nameOf(one) + ': ' + one.getAttribute('aria-pressed')),
    switches: [...document.querySelectorAll('#keys-new [role=switch]')].map((one) => [one.getAttribute('aria-checked'), one.disabled].join()), hint: document.getElementById('keys-hint')?.textContent, form: Boolean(document.querySelector('#keys-new form')),
    rows: [...document.querySelectorAll('.key')].map((one) => [one.dataset.site, one.querySelector('.chip').textContent, ...[...one.querySelectorAll('.key-words > *')].map((words) => words.textContent)].join(' | ')) })`);

  // ---------- What stands there ----------
  part('the tab: what stands there');
  await app.sees(rowOf(ALDER)); await app.quiet();
  assert.deepEqual(reads(), ['GET ' + base + 'conor/vault', 'GET ' + base + 'conor/portal-accounts'], 'each is read once');
  assert.deepEqual(await app.run("[...document.querySelectorAll('#person [role=tab]')].map((one) => nameOf(one) + ' ' + one.getAttribute('aria-selected')).at(-1)"), 'Passwords true');
  const start = await looksOf(app), used = (host) => account('conor', host).used_at, at = (iso) => new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', ...(iso.slice(0, 10) === day() ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { day: 'numeric', month: 'short' }) }).format(new Date(iso));
  assert.deepEqual([start.way, start.switches, start.hint, start.form], [['One password for all: true', 'A strong one for each site: false'], ['true,false', 'true,false'], 'Every new account gets this one, so use it nowhere else. A strong one for each site is safer: if a site loses its passwords, only that account is open.', false]);
  assert.deepEqual([start.rows.slice(0, 3), start.rows.slice(3).sort()], [[`${JOBS} | Needs attention | ${mails.conor} | The site refused this password two times`, `${ALDER} | Works | ${mails.conor} · used ${at(used(ALDER))}`, `${NORTH} | Works | ${mails.conor} · used ${at(used(NORTH))}`],
    [`Gmail | Saved | ${mails.conor} · a person signs in`, 'LinkedIn | Saved | conor.own@example.org · a person signs in', `${APPLY} | New | ${mails.conor} · not used yet`]], 'what needs somebody stands first, then what was used last');
  assert.deepEqual([await app.text('#keys-saved .count'), await app.text('#keys-person')], ['6', 'Always a person: “I am human” checks, codes on a phone, “Sign in with Google”, and Submit.']);
  await app.clean(); await app.keep('app list');

  // ---------- Copy and Show ----------
  part('the tab: copy and show');
  const view = (words, whose = 'conor') => `owner, ${words}, ${whose}`;
  assert.deepEqual(await noted(async () => {
    await app.button('Copy ' + NEW); await app.says('Password copied');
    await app.button('Copy the email of new accounts'); await app.says('Email copied');
    await app.button('Copy the password of ' + ALDER); await app.says('Password copied');
    await app.button('Copy the password of LinkedIn'); await app.says('Password copied');
    await app.button('Copy the email of LinkedIn'); await app.says('Email copied');
    await app.button('Copy the password of Gmail'); await app.says('Password copied');
  }), [view('Portal password viewed') + ', new accounts', view('Portal password viewed') + ', ' + ALDER, view('LinkedIn password viewed') + ', linkedin.com', view('Gmail password viewed') + ', google.com'], 'every password that is copied is on record');
  assert.deepEqual(await app.taken('copied'), [ONE, mails.conor, MADE, MADE, 'conor.own@example.org', MADE]);
  await app.clean(); // copied, and never on the page
  assert.deepEqual(await noted(async () => {
    await app.button('Show ' + NEW); await app.sees(SECRET, ONE);
    assert.equal(await app.focus(), 'Hide ' + NEW, 'the keyboard stays on the button');
    await app.button('Show the password of ' + ALDER); await app.sees(rowOf(ALDER) + ' ' + SECRET, MADE); await app.gone('#keys-new ' + SECRET);
    assert.equal(await app.run(`document.querySelectorAll('${SECRET}').length`), 1, 'one password at a time');
    await app.keep('app shown');
    await app.button('Hide the password of ' + ALDER); await app.gone(SECRET); await app.clean();
    await app.button('Show ' + NEW); await app.sees(SECRET, ONE);
  }), [view('Portal password viewed') + ', new accounts', view('Portal password viewed') + ', ' + ALDER, view('Portal password viewed') + ', new accounts']);
  await app.look(); assert.equal(await app.run(shown), ONE, 'news do not take it away');
  assert.ok(await app.pass(15000) >= 1, 'a clock runs for it'); await app.gone(SECRET); assert.equal(await app.focus(), 'Show ' + NEW); await app.clean();
  await app.button('Show ' + NEW); await app.sees(SECRET); await app.button('Hide ' + NEW); await app.gone(SECRET); await app.clean();
  // Whoever goes to another tab and comes back sees no password, and nothing that was typed.
  await app.button('Show ' + NEW); await app.sees(SECRET); await app.run("location.hash = '#c/conor/cv'; 1"); await app.gone('#keys-new'); await app.run("location.hash = '#c/conor/keys'; 1"); await app.sees(rowOf(ALDER)); assert.equal(await app.run(shown), null); await app.clean();
  // Refused by the site: its words are said, and nothing is copied.
  site.put("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'conor'");
  for (const what of ['Copy ', 'Show ']) { await app.button(what + NEW); await app.says("The customer's applications are paused."); await app.refusal(409); }
  site.put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'conor'");
  // Twenty within an hour: the next one is refused, and the page says why.
  looked();
  for (const what of ['Copy ', 'Show ']) { await app.button(what + NEW); await app.says(ENOUGH); await app.refusal(429); }
  forgotten();
  assert.deepEqual([await app.taken('copied'), await app.run(shown)], [[], null]);
  // "Open" goes to the page where one signs in.
  for (const label of [NORTH, 'Gmail']) await app.button('Open ' + label);
  assert.deepEqual(await app.taken('opened'), ['https://northlight.wd3.myworkdayjobs.com/en-US/careers/login', 'https://mail.google.com/']);

  // ---------- The password for new accounts ----------
  part('the tab: the password for new accounts');
  const BOX = '#keys-new .keys-row input', hint = (text) => app.until(`document.getElementById('keys-hint').textContent === ${q(text)}`, text), veiled = () => app.run("document.querySelector('dialog[open] .veiled, #keys-new .veiled') !== null");
  let was = JSON.stringify(chosen('conor'));
  await app.button('Change the password for new accounts'); await app.sees(BOX); await hint('8 characters or more: small and capital letters, a digit and a sign.');
  assert.deepEqual([await app.run('document.activeElement.matches("input")'), await app.run(`document.querySelector('${BOX}').value`), await veiled()], [true, '', true], 'an empty box with hidden letters, and the keyboard in it');
  await app.type(BOX, THREE); await hint('Some career pages take 16 characters at most.'); await app.keep('app change');
  await app.look(); assert.equal(await app.run(`document.querySelector('${BOX}').value`), THREE, 'news do not take away what is typed');
  await app.button('Show or hide what is typed', '#keys-new'); assert.equal(await veiled(), false); await app.button('Show or hide what is typed', '#keys-new'); assert.equal(await veiled(), true);
  await app.button('Leave it as it was'); await app.gone(BOX); assert.equal(await app.focus(), 'Change the password for new accounts', 'the keyboard is not lost'); await app.clean();
  await app.button('Change the password for new accounts'); await app.sees(BOX); assert.equal(await app.run(`document.querySelector('${BOX}').value`), '', 'nothing of it is left');
  // One that career pages would refuse: the reason is said, and what was typed stays.
  await app.type(BOX, 'only-small-letters'); await app.click('#keys-new button', 'Save'); await app.says(RULES); await app.refusal(422);
  assert.deepEqual([await app.run(`document.querySelector('${BOX}').value`), JSON.stringify(chosen('conor')) === was], ['only-small-letters', true]);
  assert.deepEqual(await noted(async () => { await app.type(BOX, FOUR); await app.press('Enter'); await app.says('Saved. New accounts get this password.'); await app.gone(BOX); assert.equal(await app.focus(), 'Change the password for new accounts'); }), [view('Log-ins on career pages: password for new accounts saved')]);
  assert.deepEqual([await opensWith('conor', 'vault'), chosen('conor').new_password, chosen('conor').version], [FOUR, 'same', JSON.parse(was).version + 1]); await app.clean();
  // A strong one for each site: a question first, because the one for all is forgotten. And back again.
  was = JSON.stringify(chosen('conor'));
  await app.click('#keys-new button', 'A strong one for each site'); await app.sees(inSheet, 'The one for all is forgotten here.'); await app.click(inSheet + ' button', 'Cancel'); await app.gone(inSheet); await app.quiet();
  assert.equal(JSON.stringify(chosen('conor')), was, '"Cancel" changes nothing');
  assert.deepEqual(await noted(async () => { await app.click('#keys-new button', 'A strong one for each site'); await app.click(inSheet + ' button', 'Use strong ones'); await app.says('Every new account gets its own password now.'); }), [view('Log-ins on career pages: a strong password for each site')]);
  assert.deepEqual([chosen('conor').new_password, chosen('conor').secret_enc], ['own', null]); await app.sees('#keys-new', 'Another one for each site'); await hint('Every new account gets its own, made here: 16 letters, digits and signs.');
  assert.equal(await app.run("document.querySelectorAll('#keys-new [aria-label*=\"the password of new accounts\"]').length"), 0, 'there is none to copy');
  was = JSON.stringify(chosen('conor'));
  await app.click('#keys-new button', 'One password for all'); await app.sees(BOX); await app.click('#keys-new button', 'A strong one for each site'); await app.gone(BOX); await app.quiet(); assert.equal(JSON.stringify(chosen('conor')), was, 'looked at, and left as it was');
  assert.deepEqual(await noted(async () => { await app.click('#keys-new button', 'One password for all'); await app.type(BOX, TWO); await app.click('#keys-new button', 'Save'); await app.says('Saved. New accounts get this password.'); }), [view('Log-ins on career pages: one password for all'), view('Log-ins on career pages: password for new accounts saved')]);
  assert.deepEqual([chosen('conor').new_password, await opensWith('conor', 'vault')], ['same', TWO]);

  // ---------- The two switches ----------
  part('the tab: the two switches');
  for (const [label, column, off, ask, title, on, words] of [["Sign in and make accounts by itself for Conor O'Brien", 'signs_in', 'Off. A person signs in for Conor.', 'Where Conor has no account it makes one, with conor.jobs@example.net and the password you chose.', 'Sign in by itself for Conor?', 'On. The computer signs in for Conor now.', ['switched off', 'switched on']],
    ["Accept the terms of career pages for Conor O'Brien", 'accepts_terms', 'Off. The form stops at the terms and asks.', 'Boxes for marketing, job alerts and talent pools stay empty.', 'Accept the terms for Conor?', 'On. New accounts are made without a stop at the terms.', [': terms left to a person', ': terms accepted for new accounts']]]) {
    const state = () => [chosen('conor')[column], chosen('conor')[column + '_by']], stands = (value) => app.until(`document.querySelector(${q(`[aria-label=${q(label)}]`)}).getAttribute('aria-checked') === '${value}'`, label + ' to be ' + value), logged = (word) => [view('Log-ins on career pages' + (word[0] === ':' ? word : ' ' + word))];
    assert.deepEqual(await noted(async () => { await app.button(label); await app.says(off); await stands(false); }), logged(words[0]), 'off without a question'); assert.equal(state()[0], 0);
    assert.deepEqual(await noted(async () => { await app.button(label); await app.sees(inSheet, title); await app.sees(inSheet, ask); await app.click(inSheet + ' button', 'Cancel'); await app.gone(inSheet); await app.quiet(); }), []); assert.equal(state()[0], 0, 'on only after a yes');
    assert.deepEqual(await noted(async () => { await app.button(label); await app.click(inSheet + ' button', 'Switch it on'); await app.says(on); await stands(true); }), logged(words[1])); assert.deepEqual(state(), [1, 'owner@example.com']);
  }

  // ---------- The saved accounts ----------
  part('the tab: the saved accounts');
  const SALT = 'careers.saltmarsh.example', box = (label) => app.run(`(() => { const one = [...document.querySelectorAll('dialog[open] label.field')].find((one) => one.firstElementChild.textContent === ${q(label)}); if (!one) return null; one.lastElementChild.id = 'box-' + ${q(label)}.replace(/\\W+/g, '-'); return one.checkVisibility() ? '#' + one.lastElementChild.id : ''; })()`);
  const fill = async (label, value) => { const css = await box(label); assert.ok(css, label + ' is in sight'); await app.type(css, value); };
  await app.button('Add account'); await app.sees(inSheet, 'Address of the log-in page');
  assert.deepEqual([await app.run("[...document.querySelectorAll('dialog[open] select option')].map((one) => one.value + ' ' + one.textContent)"), await box('Email of the account'), await app.run('document.activeElement.tagName')],
    [['other Career page', 'gmail Gmail', 'linkedin LinkedIn', 'indeed Indeed', 'glassdoor Glassdoor', 'irishjobs IrishJobs', 'jobs-ie Jobs.ie'], '', 'SELECT']);
  await app.sees(inSheet, `With ${mails.conor}, the job email. The computer signs in there with it.`); await app.keep('app add');
  // An address that is none: the reason is said, and what was typed stays in the window.
  await fill('Address of the log-in page', 'not an address'); await fill('Password', FIVE); await app.click(inSheet + ' button', 'Save'); await app.says('Paste the address of the page where this customer signs in.'); await app.refusal(422);
  assert.equal(await app.run(`document.querySelector('${await box('Address of the log-in page')}').value`), 'not an address');
  await fill('Address of the log-in page', SALT + '/login?next=1'); assert.equal(await veiled(), true); await app.button('Show or hide what is typed', inSheet); assert.equal(await veiled(), false);
  // The browser takes a closed window off the page a moment later. The password is gone before that.
  await app.run("(() => { const { close } = HTMLDialogElement.prototype; window.left = []; HTMLDialogElement.prototype.close = function () { window.left.push([...this.querySelectorAll('input[type=password], input[type=text]')].map((one) => one.value).join('|')); return close.call(this); }; })()");
  assert.deepEqual(await noted(async () => { await app.click(inSheet + ' button', 'Save'); await app.says(SALT + ' is saved.'); await app.gone(inSheet); }), [view('Portal password saved') + ', ' + SALT]);
  assert.deepEqual(await app.run('window.left.map((one) => one.includes(' + JSON.stringify(FIVE) + '))'), [false], 'a saved password leaves the page with its window');
  await app.sees(rowOf(SALT), 'New'); assert.deepEqual([account('conor', SALT).login_email, await opensWith('conor', 'portal-accounts/' + account('conor', SALT).id)], [mails.conor, FIVE]); await app.clean();
  await app.button('Open ' + SALT); assert.deepEqual(await app.taken('opened'), ['https://careers.saltmarsh.example/login']);
  // A job site: its own email, and no address to paste. Too short a password does not leave the window, and Escape or Cancel saves nothing.
  await app.button('Add account'); await app.pick(inSheet + ' select', 'indeed'); await app.sees(inSheet, 'For a person: no program ever signs in there.');
  assert.equal(await box('Address of the log-in page'), '', 'no address for a job site');
  await fill('Email of the account', 'conor.own@example.org'); await fill('Password', 'short'); await app.click(inSheet + ' button', 'Save'); await app.quiet(); await app.sees(inSheet); assert.equal(account('conor', 'indeed.com'), undefined);
  await fill('Password', FIVE); await app.click(inSheet + ' button', 'Save'); await app.says('Indeed is saved.'); await app.sees(rowOf('Indeed'), 'Saved'); assert.deepEqual([account('conor', 'indeed.com').site, account('conor', 'indeed.com').login_email], ['indeed', 'conor.own@example.org']);
  await app.button('Add account'); await app.pick(inSheet + ' select', 'gmail'); assert.equal(await app.run(`document.querySelector('${await box('Email of the account')}').value`), mails.conor, 'Gmail begins with the job email'); await app.click(inSheet + ' button', 'Cancel'); await app.gone(inSheet);
  await app.button('Add account'); await app.press('Escape'); await app.gone(inSheet);
  await app.button('Add account'); await app.button('Close', inSheet); await app.gone(inSheet);
  // More: change, something is wrong, works again, delete.
  await app.button('More for ' + SALT); await app.sees(rowOf(SALT) + ' .key-more'); assert.equal(await app.run(`document.querySelector('[aria-label="More for ${SALT}"]').getAttribute('aria-expanded')`), 'true'); await app.keep('app more');
  await app.button('More for ' + SALT); await app.gone('.key-more');
  await app.button('More for ' + SALT); await app.button('Change ' + SALT); await app.sees(inSheet, 'New password'); assert.deepEqual([await box('Address of the log-in page'), await box('Email of the account')], ['', '']);
  await fill('New password', FOUR + '-2'); secrets.add(FOUR + '-2'); await app.click(inSheet + ' button', 'Save'); await app.says(SALT + ' is saved.'); await app.gone(inSheet);
  await app.button('Copy the password of ' + SALT); await app.says('Password copied'); assert.deepEqual(await app.taken('copied'), [FOUR + '-2']);
  await app.button('More for LinkedIn'); await app.button('Change LinkedIn'); assert.equal(await app.run(`document.querySelector('${await box('Email of the account')}').value`), 'conor.own@example.org'); await app.click(inSheet + ' button', 'Cancel'); await app.gone(inSheet);
  await app.button('More for ' + SALT); await app.button('Something is wrong with ' + SALT); await app.sees(inSheet, 'The computer does not use this log-in until somebody puts the right password in or says that it works again.'); await app.click(inSheet + ' button', 'Cancel'); await app.gone(inSheet);
  assert.equal(account('conor', SALT).status, 'connected');
  await app.button('Something is wrong with ' + SALT); await app.pick(inSheet + ' select', 'The account is locked');
  assert.deepEqual(await noted(async () => { await app.click(inSheet + ' button', 'Mark it'); await app.says(SALT + ' needs attention.'); }), [view('Portal account marked needs attention') + ', ' + SALT]);
  await app.sees(rowOf(SALT), 'The account is locked'); assert.deepEqual([account('conor', SALT).attention_reason, (await app.list('.key b')).slice(0, 2).sort()], ['The account is locked', [SALT, JOBS]], 'it stands on top now');
  await app.button('More for ' + SALT); assert.deepEqual(await noted(async () => { await app.button(SALT + ' works again'); await app.says(SALT + ' works again.'); }), [view('Portal account marked connected') + ', ' + SALT]); await app.sees(rowOf(SALT), 'New');
  // The right password puts an account in order that needs attention: its button stands in the row.
  await app.button('Change ' + JOBS); await fill('New password', FIVE); await app.click(inSheet + ' button', 'Save'); await app.says(JOBS + ' is saved.'); await app.sees(rowOf(JOBS), 'New'); assert.equal(account('conor', JOBS).status, 'connected');
  await app.button('More for ' + SALT); await app.button('Delete ' + SALT); await app.sees(inSheet, 'The account on the site stays.'); await app.click(inSheet + ' button', 'Cancel'); await app.gone(inSheet); await app.quiet(); assert.ok(account('conor', SALT));
  await app.button('Delete ' + SALT); assert.deepEqual(await noted(async () => { await app.click(inSheet + ' button', 'Delete'); await app.says(SALT + ' is deleted.'); }), [view('Portal password deleted') + ', ' + SALT]);
  await app.gone(rowOf(SALT)); assert.deepEqual([account('conor', SALT), await app.focus(), await app.text('#keys-saved .count')], [undefined, 'Add account', '7']); await app.clean();

  // ---------- Somebody else was faster ----------
  part('the tab: two people at once');
  browser.hush('owner', true); await site.call(base + 'conor/vault', { method: 'PUT', data: { version: chosen('conor').version, acceptsTerms: false } });
  was = JSON.stringify(chosen('conor'));
  await app.button("Sign in and make accounts by itself for Conor O'Brien"); await app.says('Somebody else changed this meanwhile. Look at it again, then save.'); await app.refusal(409); browser.hush('owner');
  assert.equal(JSON.stringify(chosen('conor')), was); await app.until("document.querySelector('[aria-label^=\"Accept the terms\"]').getAttribute('aria-checked') === 'false'", 'what the other one chose'); await app.quiet();
  await app.button("Accept the terms of career pages for Conor O'Brien"); await app.click(inSheet + ' button', 'Switch it on'); await app.says('On. New accounts are made without a stop at the terms.');

  // ---------- Other customers ----------
  part('the tab: other customers');
  const goes = async (who, name) => { await app.run(`location.hash = '#c/${who}/keys'; 1`); await app.sees('.person h1', name); await app.sees('.keys-two'); await app.quiet(); };
  // Many accounts: eight, then all of them, and one is found by its name or its email.
  for (let n = 1; n < 10; n += 1) await site.call(base + 'sean/portal-accounts', { method: 'PUT', data: { page: `careers.harbour-${n}.example`, loginEmail: 'sean.jobs@example.net', password: MADE } });
  await goes('sean', 'Seán'); assert.equal(await app.run("document.querySelectorAll('.key').length"), 8);
  await app.type('#keys-saved [type=search]', 'harbour-7'); await app.until("document.querySelectorAll('.key').length === 1", 'one that fits'); await app.sees(rowOf('careers.harbour-7.example'));
  await app.type('#keys-saved [type=search]', 'nowhere'); await app.sees('#keys-saved', 'No account has this name'); await app.type('#keys-saved [type=search]', ''); await app.until("document.querySelectorAll('.key').length === 8", 'the first ones again');
  await app.click('#keys-saved button', 'Show all 10'); await app.until("document.querySelectorAll('.key').length === 10", 'all of them'); await app.gone('#keys-saved button', 'Show all');
  assert.deepEqual((await looksOf(app)).switches, ['true,false', 'false,false']); await app.sees('#keys-new', 'Another one for each site');
  // Nothing chosen yet: the box for the password stands open, the switch waits for it and says why. The Gmail is connected with an email that has one button.
  await goes('maria', 'María'); assert.deepEqual([(await looksOf(app)).switches, (await looksOf(app)).form], [['false,true', 'false,false'], true]); await app.sees('#keys-new', 'First choose the password.'); await app.sees('#keys-saved', 'No account saved yet');
  assert.equal(await app.run("document.querySelectorAll('[aria-label=\"Leave it as it was\"]').length"), 0, 'there is nothing to go back to');
  await app.type(BOX, FIVE); await app.click('#keys-new button', 'Save'); await app.says('Saved. New accounts get this password.'); await app.until("document.querySelector('[aria-label^=\"Sign in and make\"]').disabled === false", 'the switch to open');
  // Here and now, without an email: the page of Google, by a press of its own. The email can still go afterwards.
  await app.button('Connect the Gmail of María José García-Márquez de la Cruz'); await app.click(inSheet + ' button', 'Connect it here'); await app.sees(inSheet + ' h2', 'Connect the Gmail'); await app.click(inSheet + ' button', 'Open Google’s page'); await app.gone(inSheet);
  const google = await app.taken('opened'); assert.deepEqual([google.length, /\/connect-email\/[\w-]{43}$/.test(google[0])], [1, true], String(google));
  const before = site.mails.length; await app.button('Connect the Gmail of María José García-Márquez de la Cruz'); await app.sees(inSheet, mails.maria); await app.keep('app connect'); await app.click(inSheet + ' button', 'Send the email'); await app.says('The email went to María.'); await app.gone(inSheet);
  const letter = site.mails.slice(before); assert.deepEqual([letter.length, JSON.stringify(letter).includes(mails.maria), /\/connect-email\/[\w-]{43}/.test(JSON.stringify(letter))], [1, true, true]);
  await app.button('Connect the Gmail of María José García-Márquez de la Cruz'); await app.sees(inSheet, 'An email went out in the last 10 minutes.'); await app.click(inSheet + ' button', 'Open Operations'); await app.gone(inSheet);
  await app.button('Connect the Gmail of María José García-Márquez de la Cruz'); await app.click(inSheet + ' button', 'Cancel'); await app.gone(inSheet); assert.equal(site.mails.length, before + 1);
  // Without a job email no account can be made: the way to add one stands there.
  await goes('aoife', 'Aoife'); await app.click('#keys-new button', 'A strong one for each site'); await app.says('Every new account gets its own password now.'); await app.sees('#keys-new', 'It needs a job email first.'); assert.deepEqual((await looksOf(app)).switches, ['false,true', 'false,false']);
  await app.button('Add a job email in Operations'); const ways = await app.taken('opened'); assert.deepEqual([ways.length, ways.every((one) => one.startsWith('/staff#customers?')), /customer=maria&tab=account$/.test(ways[0]), /customer=aoife&tab=details$/.test(ways[1])], [2, true, true, true], ways.join(' '));
  await app.button('Add account'); await app.sees(inSheet, 'Aoife has no job email yet, and a career page needs one.'); await fill('Address of the log-in page', SALT); await fill('Password', FIVE); await app.click(inSheet + ' button', 'Save'); await app.says("Connect the customer's job email first."); await app.refusal(409); await app.press('Escape'); await app.gone(inSheet);

  // ---------- When something is missing ----------
  part('the tab: when something is missing');
  site.env.GRADHARBOUR_PORTAL_VAULT_KEY = '';
  await app.run("location.hash = '#c/conor/keys'; 1"); await app.sees('#keys-new', 'The place for passwords is not set up yet.'); await app.gone('#keys-saved'); app.problems.length = 0;
  site.env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY1;
  for (const what of ['vault', 'portal-accounts']) {
    browser.answer('owner', 'GET ' + base + 'conor/' + what, 500, { error: 'The site is busy. Try again.' });
    await app.goto('/staff-app-kit.js'); await app.goto('/staff/app#c/conor/keys'); await app.sees('.tab', 'The site is busy. Try again.'); assert.equal(await app.run("document.querySelectorAll('.key, .keys-two').length"), 0);
    browser.answer('owner', 'GET ' + base + 'conor/' + what); await app.click('.tab button', 'Try again'); await app.sees(rowOf(ALDER)); await app.quiet(); app.problems.length = 0;
  }
  // What stands there already stays when a later answer fails.
  browser.answer('owner', 'GET ' + base + 'conor/vault', 500, { error: 'The site is busy. Try again.' }); app.requests.length = 0; await moves(); await app.look(); await app.sees(rowOf(ALDER)); assert.ok(reads().length); browser.answer('owner', 'GET ' + base + 'conor/vault'); app.problems.length = 0;

  // An admin chooses the password. The two switches are an owner's, and the page says so.
  part('the tab of an admin');
  const second = await visit('admin', '/staff/app#c/conor/keys'); await second.sees(rowOf(ALDER)); await second.quiet();
  assert.deepEqual((await looksOf(second)).switches, ['true,true', 'true,true']); assert.ok((await second.text('#keys-person')).startsWith('An owner moves the two switches. Always a person: '));
  await second.button('Change the password for new accounts'); await second.type(BOX, THREE); await second.click('#keys-new button', 'Save'); await second.says('Saved. New accounts get this password.');
  assert.deepEqual([chosen('conor').updated_by, chosen('conor').signs_in, await opensWith('conor', 'vault')], ['admin@example.com', 1, THREE]);
  assert.deepEqual(second.wrong(), []); await second.close();
  assert.deepEqual([...there].filter((name) => !pressed.has(name)), [], 'every button of the tab was pressed');

  // ---------- Operations ----------
  part('the card in Operations');
  there.clear(); pressed.clear();
  const CARD = '.cd-ws-card:has([data-id=way])', WAY = CARD + ' [data-id=way]', PASS = CARD + ' [name=newPassword]', tick = (key) => `${CARD} [data-id=${key}]`, cardOf = (page) => page.run(`(() => { const card = document.querySelector('${CARD}'), of = (key) => card.querySelector('[data-id=' + key + ']'); return { chip: card.querySelector('.d-chip, .badge, [class*=chip]')?.textContent, way: of('way').value, ticks: ['signsIn', 'acceptsTerms'].map((key) => [of(key).checked, of(key).disabled].join()) }; })()`);
  const ops = await visit('owner', '/staff#customers?customer=conor&tab=account', { width: 1280, height: 780 }), CODE = CARD + ' .cd-secret code';
  await ops.sees(tick('signsIn')); await ops.quiet(); assert.deepEqual(await cardOf(ops), { chip: 'On', way: 'same', ticks: ['true,false', 'true,false'] }); await ops.clean(); await ops.keep('operations card');
  // What an admin chose on another page a moment ago can be shown and copied, on record, for half a minute.
  assert.deepEqual(await noted(async () => { await ops.button('Show ' + NEW, CARD); await ops.sees(CODE, THREE); }), [view('Portal password viewed') + ', new accounts']);
  assert.equal(await ops.focus(), 'Hide ' + NEW); await ops.click(CARD + ' button', 'Copy'); await ops.sees(CARD, 'Copied'); assert.deepEqual(await ops.taken('copied'), [THREE]); await ops.button('Hide ' + NEW, CARD); await ops.gone(CODE, THREE); await ops.clean();
  await ops.button('Show ' + NEW, CARD); await ops.sees(CODE, THREE); assert.equal(await ops.pass(30000), 1); await ops.gone(CODE, THREE); await ops.clean();
  site.put("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'conor'"); await ops.button('Show ' + NEW, CARD); await ops.says("The customer's applications are paused."); await ops.refusal(409); site.put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'conor'");
  looked(); await ops.button('Show ' + NEW, CARD); await ops.says(ENOUGH); await ops.refusal(429); forgotten(); await ops.clean();
  // The password.
  await ops.button('Change the password for new accounts', CARD); await ops.sees(PASS); assert.equal(await ops.run('document.activeElement.name'), 'newPassword'); assert.equal(await ops.run(`document.querySelector('${PASS}').classList.contains('cd-veiled')`), true);
  await ops.type(PASS, THREE); await ops.sees(CARD, 'Some career pages take 16 characters at most.'); await ops.button('Show or hide what is typed', CARD); assert.equal(await ops.run(`document.querySelector('${PASS}').classList.contains('cd-veiled')`), false); await ops.click(CARD + ' button', 'Cancel'); await ops.gone(PASS); await ops.clean();
  await ops.button('Change the password for new accounts', CARD); await ops.type(PASS, 'only-small-letters'); await ops.click(CARD + ' button', 'Save'); await ops.sees(CARD + ' .cd-said', RULES); await ops.refusal(422); assert.equal(await ops.run(`document.querySelector('${PASS}').value`), 'only-small-letters', 'what was typed stays');
  assert.deepEqual(await noted(async () => { await ops.type(PASS, ONE); await ops.click(CARD + ' button', 'Save'); await ops.says('Saved. New accounts get this password.'); }), [view('Log-ins on career pages: password for new accounts saved')]); assert.equal(await opensWith('conor', 'vault'), ONE); await ops.clean();
  // A strong one for each site, after a question. And back.
  await ops.run('yes = false'); await ops.pick(WAY, 'own'); await ops.quiet(); assert.deepEqual([(await ops.taken('asked')).length, chosen('conor').new_password, (await cardOf(ops)).way], [1, 'same', 'same'], '"Cancel" changes nothing');
  await ops.run('yes = true'); assert.deepEqual(await noted(async () => { await ops.pick(WAY, 'own'); await ops.says('Every new account gets its own password now.'); }), [view('Log-ins on career pages: a strong password for each site')]); assert.match((await ops.taken('asked'))[0], /^A strong password for each site\? .*The one for all is forgotten here\./);
  assert.deepEqual([chosen('conor').new_password, (await cardOf(ops)).way, await ops.run(`document.querySelectorAll('${CARD} .cd-secret').length`)], ['own', 'own', 0]);
  await ops.pick(WAY, 'same'); await ops.sees(PASS); await ops.click(CARD + ' button', 'Cancel'); await ops.gone(PASS); assert.deepEqual([(await cardOf(ops)).way, chosen('conor').new_password], ['own', 'own']);
  await ops.pick(WAY, 'same'); await ops.type(PASS, FOUR); await ops.click(CARD + ' button', 'Save'); await ops.says('Saved. New accounts get this password.'); assert.deepEqual([chosen('conor').new_password, await opensWith('conor', 'vault')], ['same', FOUR]);
  // The two switches: off at once, on after a question.
  for (const [key, column, off, on, ask, words] of [['signsIn', 'signs_in', 'Off. A person signs in for Conor.', 'On. The computer signs in for Conor now.', /^Sign in by itself for Conor\? .*conor\.jobs@example\.net/, ['switched off', 'switched on']],
    ['acceptsTerms', 'accepts_terms', 'Off. The form stops at the terms and asks.', 'On. New accounts are made without a stop at the terms.', /^Accept the terms for Conor\? .*marketing/, [': terms left to a person', ': terms accepted for new accounts']]]) {
    const logged = (word) => [view('Log-ins on career pages' + (word[0] === ':' ? word : ' ' + word))];
    assert.deepEqual(await noted(async () => { await ops.click(tick(key)); await ops.says(off); }), logged(words[0])); assert.deepEqual([chosen('conor')[column], await ops.taken('asked')], [0, []]);
    await ops.run('yes = false'); assert.deepEqual(await noted(async () => { await ops.click(tick(key)); await ops.quiet(); }), []); assert.deepEqual([chosen('conor')[column], await ops.run(`document.querySelector('${tick(key)}').checked`)], [0, false], 'on only after a yes'); assert.match((await ops.taken('asked'))[0], ask); await ops.run('yes = true');
    assert.deepEqual(await noted(async () => { await ops.click(tick(key)); await ops.says(on); }), logged(words[1])); assert.equal(chosen('conor')[column], 1); await ops.taken('asked');
  }
  assert.deepEqual([...there].filter((name) => !pressed.has(name)), [], 'every button of the card was pressed');
  // Somebody else was faster: its words, and what the other one chose.
  browser.hush('owner', true); await site.call(base + 'conor/vault', { method: 'PUT', data: { version: chosen('conor').version, acceptsTerms: false } });
  await ops.click(tick('signsIn')); await ops.says('Somebody else changed this meanwhile. Look at it again, then save.'); await ops.refusal(409); browser.hush('owner'); await ops.until(`document.querySelector('${tick('acceptsTerms')}').checked === false`, 'what the other one chose'); assert.equal(chosen('conor').signs_in, 1);
  // A log-in of a career page and of Gmail among the job accounts.
  await ops.click('.cd-fold > summary', 'Add another website'); const OTHER = '.cd-fold:has([name=page])'; assert.equal(await ops.run(`document.querySelector('${OTHER} [name=loginEmail]').value`), mails.conor, 'the job email stands there already');
  await ops.type(OTHER + ' [name=page]', SALT + '/login'); await ops.type(OTHER + ' [name=password]', FIVE); await ops.click(OTHER + ' button', 'Save'); await ops.says('Saved.'); assert.deepEqual([await opensWith('conor', 'portal-accounts/' + account('conor', SALT).id), account('conor', SALT).page], [FIVE, 'https://careers.saltmarsh.example/login']); await ops.clean();
  assert.deepEqual(await ops.run("['gmail', 'linkedin'].map((site) => document.querySelector('.cd-ws [data-site=' + site + '] .cd-cv-side').innerText.trim())"), ['Saved', 'Saved']);
  await ops.click('.cd-ws [data-site=gmail] .cd-drop', 'More'); assert.deepEqual(await ops.list('.cd-pop:popover-open button'), ['Change', 'Something is wrong', 'Remove'], 'no customer is asked to type the password of a Google account into our page'); await ops.press('Escape');
  await ops.button('Show the password of Gmail'); await ops.sees('.cd-ws [data-site=gmail] .cd-secret code', MADE); await ops.pass(30000); await ops.gone('.cd-ws [data-site=gmail] .cd-secret'); await ops.clean();
  assert.deepEqual(ops.wrong(), []);

  // ---------- One store, two pages ----------
  part('a press here is seen there');
  await app.goto('/staff-app-kit.js'); await app.goto('/staff/app#c/conor/keys'); await app.sees(rowOf(SALT)); await app.quiet();
  await ops.goto('/staff-app-kit.js'); await ops.goto('/staff#customers?customer=conor&tab=account'); await ops.sees(tick('signsIn')); await ops.quiet();
  await app.button("Sign in and make accounts by itself for Conor O'Brien"); await app.says('Off. A person signs in for Conor.'); await ops.hears(`document.querySelector('${tick('signsIn')}')?.checked === false`, 'the switch of the app');
  await ops.click(tick('signsIn')); await ops.says('On. The computer signs in for Conor now.'); await app.hears("document.querySelector('[aria-label^=\"Sign in and make\"]').getAttribute('aria-checked') === 'true'", 'the switch of Operations');
  await site.call(base + 'conor/portal-accounts/' + account('conor', SALT).id, { method: 'DELETE', who: 'admin' }); await app.hears(`!document.querySelector(${q(rowOf(SALT))})`, 'that an account is gone'); await ops.hears("document.querySelector('.cd-ws-status').innerText.includes('Something changed here meanwhile.')", 'that something changed');
  await ops.click('.cd-ws-status button', 'Show it'); await ops.gone('.cd-ws li', SALT); assert.deepEqual([app.wrong(), ops.wrong()], [[], []]);
  await ops.close();
  const less = await visit('admin', '/staff#customers?customer=conor&tab=account', { width: 1280, height: 780 }); await less.sees(tick('signsIn')); await less.quiet(); assert.deepEqual((await cardOf(less)).ticks, ['true,true', 'false,true']); await less.sees(CARD, 'An owner moves the two switches.'); await less.close();

  // ---------- How it looks ----------
  // On a computer, on a phone and in the narrow window of a laptop, light and dark, in the letters of this computer and in wider ones: nothing cut, nothing on top of something else or beyond
  // the edge, every word can be read, and nothing jumps. Verdana is as wide as the letters that a Linux computer has.
  SIZES.narrow = [420, 780, 'light', false];
  const VERDANA = "globalThis.broad ||= new CSSStyleSheet(); broad.replaceSync('* { font-family: Verdana, \"DejaVu Sans\", sans-serif !important; }'); document.adoptedStyleSheets = [broad]; 1", PLAIN = 'document.adoptedStyleSheets = []; 1';
  const APART = `(() => { const said = [], seen = (one) => one.checkVisibility({ visibilityProperty: true }) && one.offsetWidth > 0, at = (one) => one.getBoundingClientRect(), name = (one) => '"' + (nameOf(one) || one.className).slice(0, 50) + '"';
    for (const box of document.querySelectorAll('.key, .keys-row, .keys-two .line, .key .acts, .keys-row .acts')) { const parts = [...box.children].filter(seen); for (const [n, one] of parts.entries()) for (const two of parts.slice(n + 1)) { const a = at(one), b = at(two); if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) said.push(name(one) + ' lies on ' + name(two)); } }
    for (const one of document.querySelectorAll('.key-name b')) if (seen(one) && one.clientWidth < Math.min(one.scrollWidth, 120)) said.push(name(one) + ' has only ' + one.clientWidth + ' points for its name');
    return said.slice(0, 12); })()`;
  // Where the parts stand, counted from the top of the tab.
  const places = (page, css) => page.run(`[...document.querySelectorAll(${q(css)})].map((one) => { const { top, height } = one.getBoundingClientRect(); return (one.id || one.dataset.site || one.className) + ' ' + Math.round(top - document.querySelector('.tab').getBoundingClientRect().top) + ' ' + Math.round(height); })`);
  const PARTS = '#keys-new, #keys-saved, .key', ROWS = PARTS + ', #keys-new .keys-row, #keys-new .line';
  for (const [size, sizes] of [['computer', ['computer', 'dark']], ['phone', ['phone']], ['narrow', ['narrow']]]) {
    part('how it looks: ' + size);
    const [width, height, theme, phone] = SIZES[size], page = await visit('owner', '/staff/app#c/conor/keys', { width, height, theme, phone }), fine = async (name) => {
      await look(page, 'passwords-' + name, sizes, { within: '.tab', after: size });
      assert.deepEqual(await page.run(APART), [], size + ' ' + name);
      await page.run(VERDANA); await page.keep(`passwords-${name}-${size}-verdana`);
      assert.deepEqual([...await page.run(`(${MEASURE})(${phone}, '.tab')`), ...await page.run(APART)], [], `${size} ${name}, Verdana`);
      await page.run(PLAIN);
    };
    await page.sees(rowOf(ALDER)); await page.quiet(); await fine('list');
    const parts = await places(page, PARTS), rows = await places(page, ROWS);
    await page.button('Show ' + NEW); await page.sees(SECRET); assert.deepEqual(await places(page, ROWS), rows, size + ': "Show" moves nothing');
    await page.button('Show the password of ' + ALDER); await page.sees(rowOf(ALDER) + ' ' + SECRET); assert.deepEqual(await places(page, ROWS), rows, size + ': "Show" in a row moves nothing');
    await page.button('More for ' + NORTH); await page.sees('.key-more'); await fine('shown'); await page.button('More for ' + NORTH); await page.gone('.key-more');
    await page.button('Change the password for new accounts'); await page.sees(BOX); assert.deepEqual(await places(page, PARTS), parts, size + ': "Change" moves nothing');
    await page.type(BOX, THREE); await fine('change'); await page.button('Leave it as it was');
    await page.button('Add account'); await page.sees(inSheet); await fine('add'); await page.press('Escape'); await page.gone(inSheet);
    for (const [who, name] of [['maria', 'María'], ['sean', 'Seán']]) { await page.run(`location.hash = '#c/${who}/keys'; 1`); await page.sees('.person h1', name); await page.sees('.keys-two'); await page.quiet(); await fine(who); }
    assert.deepEqual(page.wrong(), []); await page.close();
  }
  for (const [name, width, height, theme] of [['computer', 1280, 780, 'light'], ['phone', 390, 844, 'dark']]) {
    part('how it looks in Operations: ' + name);
    const desk = await visit('owner', '/staff#customers?customer=conor&tab=account', { width, height, theme }), fine = async (what) => { for (const letters of [VERDANA, PLAIN]) { await desk.run(letters); assert.deepEqual(await desk.run(faultsOf('.cd-ws-body')), [], `${name}, ${what}${letters === PLAIN ? '' : ', Verdana'}`); } await desk.keep(`operations-${what}-${name}`); };
    await desk.sees(tick('signsIn')); await desk.quiet(); await desk.run(`document.querySelector('${CARD}').scrollIntoView({ block: 'start' })`); await fine('card');
    await desk.button('Change the password for new accounts', CARD); await desk.type(PASS, THREE); await fine('change'); await desk.click(CARD + ' button', 'Cancel');
    await desk.click('.cd-fold > summary', 'Add another website'); await fine('add');
    assert.deepEqual(desk.wrong(), []); await desk.close();
  }

  // The same news touches nothing on the page.
  part('nothing moves by itself');
  await moves(); await app.look(); // what the pages above have done is known here now
  await app.quiet(); await app.run("globalThis.touched = []; new MutationObserver((all) => { for (const { target, type } of all) touched.push(type + ' ' + ((target.nodeType === 1 ? target : target.parentElement)?.className || target.nodeName)); }).observe(document.querySelector('.tab'), { subtree: true, childList: true, attributes: true, characterData: true }); 1");
  app.requests.length = 0; for (let n = 0; n < 2; n += 1) { await moves(); await app.look(); } assert.deepEqual([await app.taken('touched'), reads().length], [[], 4], 'asked again, and nothing was drawn again');
  assert.deepEqual(app.wrong(), []);
  part('nowhere in clear, on the pages too'); nowhere(site); nowhere(world);
} finally { await browser.close(); }
console.log('Passed the pages: every button of "Passwords" in the app and of the card in Operations, one store for both, on a computer, on a phone and in a narrow window, light and dark, and no password in clear anywhere.');
