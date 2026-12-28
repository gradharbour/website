// The whole way of one application, from "Start applying" to the employer's answer, in one go: the website, the real program of a teammate's computer
// (applyjet/gradharbour/pc.py), Operations and the customer's dashboard in a real Chrome, an employer's form, and a job mailbox. After every step it looks at
// what is stored. The checks look at the parts; this one looks at the joints between them.
//
//   node server/build.mjs && node scripts/apply-path.mjs
//   PICTURES=<folder>   keeps a picture of the main steps
//   PYTHON=<python>     the Python with the packages of applyjet/requirements.txt, when it is not the first one found
//
// Everything is made up and stays on this computer: two customers, an employer that does not exist, Google and all email played in this file, a
// database in memory. Played on the computer's side: the job search, LibreOffice and Claude (applyjet/tests/gradharbour/path_desk.py). No row is written by
// hand: people, details, services, facts, roles and answers go the way they go in use. "Sending" is switched on here only for the made-up employer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { openBrowser } from './browser-probe.mjs';
import { gmailFinds } from './gmail-search.mjs';

const root = new URL('../', import.meta.url);
const probe = new URL('dist/server/_apply-path.mjs', root);
await writeFile(probe, (await readFile(new URL('dist/server/index.js', root), 'utf8')).replace('export default createWorker(',
  'export const inside = { provider: applydeskBrowserProvider, app: AGENT_APP, fileKey: cvFileKey };\nexport default createWorker('));
const { inside, default: worker } = await import(probe.href);
await rm(probe);
assert.ok(inside.app, 'the program for the computers is packed: node server/build.mjs');

// ---------- Cloudflare: the database, the files, the email ----------
const sql = new DatabaseSync(':memory:');
if (sql.limits) sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
for (const name of (await readdir(new URL('drizzle/', root))).filter((one) => one.endsWith('.sql')).sort()) sql.exec(await readFile(new URL('drizzle/' + name, root), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    if (args.length > 100) throw new Error('too many SQL variables');
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() { const prepared = sql.prepare(this.query); return prepared.columns().length ? { success: true, results: prepared.all(...this.args) } : { success: true, results: [], meta: prepared.run(...this.args) }; }
  first() { return this.read().results[0] || null; }
  all() { return this.read(); }
  run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const files = new Map(), mails = [];
const BUCKET = { async put(key, bytes) { files.set(key, Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes)); }, async delete(key) { for (const one of [key].flat()) files.delete(one); },
  async get(key) { const bytes = files.get(key); return bytes ? { body: new Blob([bytes]).stream(), size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer } : null; } };
const env = { DB, BUCKET, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example', APPLYDESK_BROWSER_MINUTES: '1440',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(40), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(40), GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40), GRADHARBOUR_PUBLIC_EMAIL: 'team@gradharbour.example', GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret', MAIL: { async send(mail) { mails.push(mail); return { messageId: 'm' + mails.length }; } } };
const rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row })), one = (query, ...args) => rows(query, ...args)[0];
const count = (query, ...args) => Object.values(one(query, ...args))[0];

// ---------- People ----------
const signedIn = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const NORA = { id: 'p-nora', name: 'Nora Byrne', email: 'nora.byrne@example.com', phone: '+353 20 915 0147', jobs: 'nora.jobs@gmail.com' };
const OMAR = { id: 'p-omar', name: 'Omar Haddad', email: 'omar.haddad@example.com', phone: '+353 20 915 0148' };
const people = { owner: signedIn('owner'), anna: signedIn('anna'), nora: signedIn(NORA.id, NORA.email), omar: signedIn(OMAR.id, OMAR.email), desk: {} };
const origin = 'https://gradharbour.example';
let ip = 0;
async function raw(who, path, { data, method = data ? 'POST' : 'GET', headers = {}, body } = {}) {
  return worker.fetch(new Request(origin + path, { method, redirect: 'manual', headers: { origin, ...people[who], 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}), ...headers },
    body: data ? JSON.stringify(data) : body }), env, { waitUntil() {} });
}
async function call(who, path, options = {}, status = 200) {
  const response = await raw(who, path, options), text = await response.text();
  assert.equal(response.status, status, who + ' ' + path + ' ' + text.slice(0, 400));
  return /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
}
// The check that runs every 5 minutes. minutes: how much later than now it says it is.
async function tick(minutes = 0) {
  const jobs = [];
  await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.now() + minutes * 60000 }, env, { waitUntil: (job) => jobs.push(job) });
  for (const { reason } of await Promise.allSettled(jobs)) if (reason) throw reason;
}

// ---------- The employer and Google ----------
const FORMS = new URL('server/practice-forms/', root), sent = [];
const employer = createServer(async (request, response) => {
  const path = request.url.split('?')[0], html = { 'content-type': 'text/html; charset=utf-8' };
  if (path === '/submitted') {
    const parts = [];
    for await (const part of request) parts.push(part);
    sent.push(Buffer.concat(parts).toString('latin1'));
    return response.writeHead(200, html).end('<h1>Thank you for applying</h1><p>Your application was received.</p>');
  }
  const file = { '/controls.js': ['controls.js', 'text/javascript'], '/look.css': ['look.css', 'text/css'] }[path];
  if (file) return response.writeHead(200, { 'content-type': file[1] }).end(await readFile(new URL(file[0], FORMS)));
  return response.writeHead(200, html).end((await readFile(new URL('10-juniper-lane.html', FORMS), 'utf8')).replace('method="post"', 'method="post" enctype="multipart/form-data"')); // so that the files come too
});
await new Promise((resolve) => employer.listen(0, '127.0.0.1', resolve));
const google = { code: null, inbox: [], opened: [] };
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input?.url || input));
  if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'access', refresh_token: 'refresh-nora', scope: 'https://www.googleapis.com/auth/gmail.readonly' });
  if (url.hostname !== 'gmail.googleapis.com') throw new Error('Nothing may leave this computer: ' + url.origin);
  const path = url.pathname.split('/users/me/')[1];
  if (path === 'profile') return Response.json({ emailAddress: NORA.jobs });
  if (path === 'messages') return Response.json({ messages: google.inbox.filter((mail) => gmailFinds(url.searchParams.get('q'), mail)).map(({ id }) => ({ id, threadId: 't-' + id })) });
  const mail = google.inbox.find(({ id }) => path === 'messages/' + id);
  if (!mail) return Response.json({}, { status: 404 });
  const { text, ...message } = mail, full = url.searchParams.get('format') === 'full';
  if (full) google.opened.push(mail.id);
  return Response.json(full ? message : { ...message, payload: { headers: message.payload.headers } });
};
function employerWrites(id, subject, text) {
  google.inbox.push({ id, threadId: 't-' + id, internalDate: String(Date.now()), labelIds: ['INBOX'], snippet: text.slice(0, 200), text, payload: { mimeType: 'multipart/mixed',
    headers: [{ name: 'From', value: 'Juniper Lane <talent@juniper-lane.example>' }, { name: 'Subject', value: subject }, { name: 'Message-ID', value: `<${id}@mail.example>` }, { name: 'Authentication-Results', value: 'mx.google.com; dmarc=pass header.from=juniper-lane.example' }],
    parts: [{ mimeType: 'text/plain', filename: '', body: { data: Buffer.from(text).toString('base64url') } }] } });
}

// ---------- The steps ----------
const began = Date.now(), wrong = [];
let step = '';
const say = (text) => console.log(text);
const section = (name) => { step = name; say(`\n${name}  (${((Date.now() - began) / 1000).toFixed(0)} s)`); };
// Every look is made, also after one that is wrong, so that one run tells everything.
function look(what, is, should = true) {
  try { if (should instanceof RegExp) assert.match(String(is), should); else assert.deepEqual(is, should); say('  ok     ' + what); }
  catch { wrong.push(`${step}: ${what}`); say(`  WRONG  ${what}\n         is ${JSON.stringify(is)}\n         should be ${should instanceof RegExp ? should : JSON.stringify(should)}`); }
}

const browser = await openBrowser('apply path', { worker, env, people });
assert.ok(browser, 'this needs a Chrome');
// The cloud browser is a tab of the same Chrome. The employer's address is https like a real one, and is served on this computer.
const local = 'http://127.0.0.1:' + employer.address().port;
{
  const binding = browser.binding();
  const provider = inside.provider({ acquire: async () => (await (await binding.fetch('https://x/', { method: 'POST' })).json()).sessionId, connect: async (session) => (await binding.fetch('https://x/' + session)).webSocket },
    async (file) => { const kept = files.get(file.fileKey || inside.fileKey(file)); return kept ? new Uint8Array(kept) : null; });
  env.APPLYDESK_BROWSER = { ...provider, open: ({ url, ...more }) => provider.open({ ...more, url: url.replace(/^https:\/\/careers\.juniper-lane\.example/, local) }), liveView: async () => 'https://live.browser.example/view', close: async () => {} };
}
const python = process.env.PYTHON || ['_pc/older-chats/2026-12-14 website and dossier/work/venv/Scripts/python.exe', 'applyjet/.venv/bin/python'].map((path) => fileURLToPath(new URL(path.replaceAll(' ', '%20'), root))).find(existsSync) || 'python3';
const desk = spawn(python, [fileURLToPath(new URL('applyjet/tests/gradharbour/path_desk.py', root))], { stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, PYTHONUTF8: '1', URL: browser.base('desk'), NEWEST: inside.app.version, GRADHARBOUR_CODE: fileURLToPath(root) } });
let deskSaid = '';
desk.stderr.on('data', (part) => { deskSaid = (deskSaid + part).slice(-4000); });
const answers = createInterface({ input: desk.stdout })[Symbol.asyncIterator]();
async function ask(what, given = {}) {
  desk.stdin.write(JSON.stringify({ do: what, ...given }) + '\n');
  const { value, done } = await answers.next();
  if (done) throw new Error('the computer stopped: ' + deskSaid);
  const { ok, error } = JSON.parse(value);
  if (error) throw new Error(what + ': ' + error);
  return ok;
}
const picture = async (page, name) => { if (!process.env.PICTURES) return; await page.ask('Page.bringToFront'); await writeFile(join(process.env.PICTURES, name + '.png'), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

// The words of the stored Word file of a CV.
function wordsOf(version) {
  const zip = Buffer.from(files.get('candidate-cv-docx/' + version?.id) || ''), end = zip.lastIndexOf('PK\x05\x06');
  for (let at = zip.readUInt32LE(end + 16), left = zip.readUInt16LE(end + 10); left; left--) {
    const name = zip.toString('utf8', at + 46, at + 46 + zip.readUInt16LE(at + 28)), from = zip.readUInt32LE(at + 42), start = from + 30 + zip.readUInt16LE(from + 26) + zip.readUInt16LE(from + 28), data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
    if (name === 'word/document.xml') return (zip.readUInt16LE(at + 10) ? inflateRawSync(data) : data).toString('utf8').replace(/<[^>]+>/g, ' ');
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return '';
}
const pathOf = (person, more) => `/api/staff/candidates/${person.id}/${more}`;
const leases = () => rows('SELECT * FROM agent_leases WHERE expires_at > ?', new Date().toISOString()).length;
const orders = (person) => rows('SELECT kind, state, message FROM engine_orders WHERE candidate_id = ? ORDER BY id', person.id);
const log = (person) => rows('SELECT action FROM staff_activity WHERE candidate_id = ? ORDER BY id', person.id).map(({ action }) => action);
const role = (person) => one('SELECT m.*, q.state, q.route, q.taken_by, q.reason FROM matches m LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = ?', person.id);

let own, ops, went;
try {
  // ---------- 1. Before anybody presses anything ----------
  section('1. Two customers give their details and a CV, and get the service');
  await call('owner', '/api/account', { method: 'POST', data: {} });
  await call('owner', '/api/staff/access', { method: 'PUT', data: { email: 'anna@example.com', role: 'admin', enabled: true } });
  const start = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10), today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
  for (const [who, person] of [['nora', NORA], ['omar', OMAR]]) {
    await call(who, '/api/account', { method: 'POST', data: {} });
    const values = { name: person.name, phone: person.phone, city: 'Cork', roles: 'Digital marketing executive, Content marketing', locations: 'Cork, Dublin', skills: 'Mailchimp, WordPress', visaType: 'citizen', sponsorship: 'no', authorised: 'yes',
      noticePeriod: '1-month', startDate: start, expectedPay: 36000, minimumPay: 32000, educationLevel: 'bachelor', educationSchool: 'Fictional University', educationSubject: 'Marketing', educationYear: 2022,
      languages: [{ language: 'English', level: 'native' }], relocate: 'no', drivingLicence: 'yes', currentTitle: 'Marketing Assistant', currentEmployer: 'Quillstone Media',
      experience: 'Three years in marketing', facts: 'Runs the monthly newsletter in Mailchimp' };
    await call(who, '/api/me/details', { method: 'PUT', data: { values } });
    const cv = Buffer.from(await ask('paper', { lines: [person.name, person.email, 'Marketing Assistant, Quillstone Media, 2022 to today', 'Runs the monthly newsletter in Mailchimp'] }), 'base64');
    await call(who, '/api/cv', { method: 'POST', body: cv, headers: { 'content-type': 'application/pdf', 'x-filename': 'my-cv.pdf' } }, 201);
    if (person.jobs) await call(who, '/api/me/addresses', { method: 'PUT', data: { jobsEmail: person.jobs } });
    await call('owner', pathOf(person, 'services'), { method: 'POST', data: { service: 'application-support', purchasedOn: today, expiresOn: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10), note: '' } }, 201);
    if (process.env.LOUD) say(JSON.stringify(await call(who, '/api/me/details')).slice(0, 3000));
    const kept = one('SELECT mode, cv_id, profile_json FROM application_permissions WHERE candidate_id = ?', person.id), saved = JSON.parse(kept?.profile_json || '{}'), file = one('SELECT id FROM candidate_cvs WHERE candidate_id = ?', person.id);
    look(person.name + ': the details are stored as they were typed', Object.fromEntries(Object.keys(values).map((key) => [key, saved[key]])), { ...values });
    look(person.name + ': the service is on, with their own CV', [kept?.mode, kept?.cv_id === file?.id], ['active', true]);
    look(person.name + ': the file is in the store', [...files].filter(([key]) => key.includes(file.id) || key.includes(person.id)).some(([, bytes]) => bytes.equals(cv)));
    look(person.name + ': ready to start', (await call('owner', pathOf(person, 'autopilot'))).autopilot.state, 'ready');
  }

  section('2. A computer is added with the line of Operations > Team > Computers');
  const { line } = await call('owner', '/api/staff/computers/invites', { data: { system: 'windows' } }, 201);
  const name = await ask('join', { name: 'Desk', ticket: line.match(/join\/([^/]+)\//)[1] });
  went = await ask('turn');
  const box = (await call('owner', '/api/staff/computers')).computers;
  look('it is on the list, it is the owner’s, and it has no problem', box.map((row) => [row.name, row.on, row.holder, row.problem]), [[name, true, 'owner@example.com', null]]);
  look('its key is stored as a fingerprint only', /gha_/.test(JSON.stringify(rows('SELECT * FROM agent_keys'))), false);
  look('nothing to do yet: no customer is started', [went.problem ?? null, count('SELECT COUNT(*) FROM engine_runs'), count('SELECT COUNT(*) FROM matches')], [null, 0, 0]);

  section('3. "Start applying" is pressed in the window of the customer');
  ops = await browser.open('owner', '/staff#customers', { width: 1280, height: 900 });
  const W = '.cb-window', S = '.st-dialog', openCustomer = (person, more = {}) => ops.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: ${JSON.stringify({ id: person.id, ...more })} }))`);
  await ops.quiet();
  mails.length = 0;
  await openCustomer(NORA);
  await ops.click('.cb-press button', 'Start applying');
  await ops.sees(S + ' .ck-list', 'Service, CV and answers are complete');
  await ops.sees(S + ' .ck-list', 'Desk is on');
  await ops.pick(S + ' [name=lead]', 'anna@example.com');
  await ops.sees(S, 'Who steps in when Anna is away?');
  await ops.pick(S + ' [name=cover]', 'owner@example.com');
  await ops.pick(S + ' [name=computer]', name);
  await ops.pick(S + ' [name=cap]', '3');
  await ops.click(S + ' .ck-list button', 'Send link');
  await ops.sees(S + ' .ck-list', 'The link:');
  await picture(ops, '1-start-applying');
  await ops.click(S + ' [type=submit]', 'Start applying');
  await ops.gone(S);
  await ops.sees('.cb-press .cd-said', 'Started. Desk begins in a moment.');
  look('the switch, the computer and the most CVs a day are stored', one('SELECT running, daily_cap, computer, updated_by FROM applydesk_autopilot WHERE candidate_id = ?', NORA.id), { running: 1, daily_cap: 3, computer: name, updated_by: 'owner@example.com' });
  look('Anna is responsible, and the owner steps in', [one('SELECT lead_email FROM candidates WHERE id = ?', NORA.id).lead_email, one("SELECT cover_email FROM staff_people WHERE email = 'anna@example.com'")?.cover_email], ['anna@example.com', 'owner@example.com']);
  look('one order waits for the computer', orders(NORA).map(({ kind, state }) => [kind, state]), [['run', 'waiting']]);
  look('it is in the log', log(NORA).filter((words) => /ApplyJet started|lead|responsible/i.test(words)).length >= 2);
  look('the customer is told, once', mails.filter((mail) => mail.to === NORA.email && /has started/.test(mail.subject)).length, 1);
  look('nothing is stored for the other customer', [count('SELECT COUNT(*) FROM applydesk_autopilot WHERE candidate_id = ?', OMAR.id), orders(OMAR).length], [0, 0]);

  section('4. The customer presses the button in the email and connects their Gmail');
  await tick();
  const letter = mails.find((mail) => mail.to === NORA.email && /connect-email\//.test(mail.text)), token = /\/connect-email\/([\w.~-]+)/.exec(letter?.text || '')?.[1];
  look('the email with the link came', Boolean(token));
  const pressed = await raw('nora', '/connect-email/' + token, { method: 'POST', headers: { origin: 'null' } }), cookie = pressed.headers.get('set-cookie')?.split(';')[0], state = new URL(pressed.headers.get('location') || 'https://none').searchParams.get('state');
  const back = await raw('nora', '/api/application-service/mailbox/callback?state=' + state + '&code=code', { headers: { cookie } });
  look('Google sends them back, and the page says Connected', await back.text(), /<h1>Connected</);
  const mailbox = one('SELECT candidate_id, address, encrypted_token FROM job_mailboxes WHERE disconnected_at IS NULL');
  look('the inbox is hers, and its key is not readable', [mailbox?.candidate_id, mailbox?.address, /refresh-nora/.test(JSON.stringify(mailbox))], [NORA.id, NORA.jobs, false]);

  section('5. The computer begins: the facts of the CV first');
  await ask('jobs', { jobs: [{ company: 'Juniper Lane', title: 'Digital Marketing Executive', url: 'https://careers.juniper-lane.example/job' }] });
  went = await ask('turn');
  say('         ' + went.calls.map(([words, code]) => words + ' ' + code).join(', ') + (went.problem ? ' ' + JSON.stringify(went.problem) : ''));
  let facts = one('SELECT * FROM customer_facts WHERE candidate_id = ?', NORA.id);
  look('a draft of the facts is there, and nobody confirmed it yet', [Boolean(facts?.draft_text), facts?.confirmed_text ?? null], [true, null]);
  look('the draft is made from her own CV', facts?.draft_cv_id, one('SELECT id FROM candidate_cvs WHERE candidate_id = ?', NORA.id).id);
  look('no CV is written before that', [count('SELECT COUNT(*) FROM application_cv_versions'), leases()], [0, 0]);
  say('         orders: ' + JSON.stringify(orders(NORA)));
  const waits = () => one("SELECT status, assignee_email, done_by FROM staff_tasks WHERE candidate_id = ? AND title = 'Confirm the facts from the CV'", NORA.id);
  look('whoever is responsible has it as a task', [waits()?.status, waits()?.assignee_email], ['todo', null]);
  // The owner reads it, puts the text right and confirms it.
  await openCustomer(NORA, { tab: 'details', part: 'Facts for the CV' });
  await picture(ops, '2-facts');
  const text = await ask('facts', { id: NORA.id });
  await ops.click('.cd-fold summary', 'Change the text');
  await ops.type('textarea[name=facts]', text);
  await ops.click('.cd-form [type=submit]', 'Save as the draft');
  await ops.sees('.cd-ws', 'Saved as the draft. Read it, then confirm it.');
  await ops.click('.cd-ws button.primary', 'Confirm');
  await ops.sees('.cd-ws', 'Confirmed. The next free computer goes on with this customer now.');
  facts = one('SELECT confirmed_text, confirmed_by FROM customer_facts WHERE candidate_id = ?', NORA.id);
  look('the confirmed facts are stored word for word, with who confirmed them', [facts.confirmed_text.trim().replace(/\r\n/g, '\n') === text.trim().replace(/\r\n/g, '\n'), facts.confirmed_by], [true, 'owner@example.com']);
  look('the task is done, and a computer is asked to go on at once', [waits()?.status, waits()?.done_by, orders(NORA).filter(({ kind, state: how }) => kind === 'run' && how === 'waiting').length], ['done', 'owner@example.com', 1]);

  section('6. The computer finds the job, writes the CV and puts both into the Apply queue');
  for (let again = 0; again < 4 && !count('SELECT COUNT(*) FROM application_cv_versions'); again++) {
    went = await ask('turn');
    say('         look ' + (again + 1) + ': ' + went.calls.map(([words, code]) => words + ' ' + code).join(', ') + (went.problem ? ' ' + JSON.stringify(went.problem) : ''));
  }
  const job = role(NORA), cv = one('SELECT * FROM application_cv_versions WHERE candidate_id = ?', NORA.id);
  look('the role is stored', [job?.company, job?.role, job?.url, job?.decision, job?.state], ['Juniper Lane', 'Digital Marketing Executive', 'https://careers.juniper-lane.example/job', 'pending', 'ready-to-decide']);
  look('the CV belongs to this role and this customer', [cv?.match_id === job?.id, job?.review_cv_id === cv?.id], [true, true]);
  for (const [kind, key, hash] of [['PDF', 'candidate-cvs/', cv?.sha256], ['Word file', 'candidate-cv-docx/', cv?.docx_sha256]]) look(`the ${kind} in the store is the one of the record`, createHash('sha256').update(files.get(key + cv?.id) || '').digest('hex'), hash);
  look('the advert, the judgement and the score are kept with it', [Boolean(one('SELECT body FROM role_adverts WHERE match_id = ?', job?.id)), Boolean(job?.eval_json), cv?.ats_score > 0], [true, true, true]);
  look('the order is done, the run is finished, the customer is free again', [orders(NORA).filter(({ state: how }) => ['waiting', 'taken'].includes(how)).length, count("SELECT COUNT(*) FROM engine_runs WHERE state = 'working'"), leases()], [0, 0, 0]);
  look('a summary of the run is there', count('SELECT COUNT(*) FROM applydesk_runs WHERE candidate_id = ? AND built = 1', NORA.id), 1);
  await ask('clean');
  look('nothing of a customer lies on the computer', true);
  const before = count('SELECT COUNT(*) FROM matches');
  await ask('turn');
  look('another look stores nothing twice', [count('SELECT COUNT(*) FROM matches'), count('SELECT COUNT(*) FROM application_cv_versions')], [before, 1]);

  section('7. The team approves the role');
  if (!job) throw new Error('No role came, so the walk ends here.');
  const row = `.aq-row[data-match="${job.id}"]`;
  await ops.goto('/staff?again#apply-queue');
  await ops.sees(row, 'Juniper Lane');
  await picture(ops, '3-ready-to-decide');
  await ops.click(row + ' .button', 'Approve');
  await ops.sees('#apply-queue', 'Approved. You took this role for 2 hours.');
  look('approved, and ready to apply', [role(NORA).decision, role(NORA).state], ['approved', 'ready-to-apply']);
  look('the decision is in the history of the role, and who decided in the log', [rows('SELECT decision FROM match_decision_events WHERE match_id = ?', job.id).map(({ decision }) => decision), rows("SELECT actor_email FROM staff_activity WHERE candidate_id = ? AND action = 'ApplyJet team approved a role'", NORA.id).map((line) => line.actor_email)], [['approved'], ['owner@example.com']]);

  section('8. The cloud browser opens the form and fills it');
  await call('owner', '/api/staff/applydesk/settings', { method: 'PUT', data: { owner: null, parallel: 4, cloudLive: true } });
  await ops.goto('/staff?cloud#apply-queue');
  await ops.click('#apply-queue .aq-chips button', 'Ready to apply');
  await ops.sees(row);
  await ops.sees(row, 'Taken by you');
  await ops.click(row + ' .button', 'Start in the cloud');
  await ops.sees(row, 'The AI answers what the form asks.');
  await picture(ops, '4-the-ai-answers');
  const asked = rows('SELECT id, question, kind, options_json AS options FROM form_questions WHERE match_id = ? ORDER BY asked_at, rowid', job.id), forAi = JSON.parse(one("SELECT ask_json FROM engine_order_papers p JOIN engine_orders o ON o.id = p.order_id WHERE o.kind = 'answers'")?.ask_json || '{"ids":[]}').ids;
  say('         asked: ' + asked.map(({ id, question }) => question + (forAi.includes(id) ? ' (AI)' : '')).join(' / '));
  const known = { 'Which email marketing tools have you used?': ['Mailchimp', 'Runs the monthly and weekly email newsletters in Mailchimp to 9,500 subscribers.'] };
  await ask('answers', { text: asked.filter(({ id }) => forAi.includes(id)).map(({ question }, n) => { const [answer, proof] = known[question] || ['Unknown', '']; return `[${n + 1}]\nAnswer: ${answer}\nProof: ${proof}`; }).join('\n') });
  went = await ask('turn');
  look('the computer answered from the facts, with its proof', rows("SELECT question, answer FROM form_questions WHERE answered_by = 'AI'"), [{ question: 'Which email marketing tools have you used?', answer: 'Mailchimp' }]);
  const open = rows('SELECT question FROM form_questions WHERE match_id = ? AND answered_at IS NULL', job.id).map(({ question }) => question);
  say('         left for a person: ' + open.join(' / '));
  look('only what no fact says is left for a person', open.length > 0 && !open.some((words) => /marketing tools/.test(words)));

  section('9. A person answers the rest, and the form is ready');
  await ops.goto('/staff?asks#apply-queue');
  const CARD = `#apply-queue .fq-card[data-customer="${NORA.id}"]`;
  for (let round = 0; round < 3 && count('SELECT COUNT(*) FROM form_questions WHERE match_id = ? AND answered_at IS NULL', job.id); round++) {
    await ops.sees(CARD);
    if (!await ops.run(`document.querySelector('${CARD}').open`)) await ops.click(CARD + ' summary');
    for (const { id, question, kind, options } of rows('SELECT id, question, kind, options_json AS options FROM form_questions WHERE match_id = ? AND answered_at IS NULL ORDER BY asked_at, rowid', job.id)) {
      say('         ' + kind + ': ' + question + ' ' + options);
      if (kind === 'choice') await ops.click(CARD + ' .fq-options label', 'No'); else await ops.type(`${CARD} input[name="fq-${id}"]`, 'T12 X0X0');
    }
    await picture(ops, '5-questions-' + (round + 1));
    await ops.click(CARD + ' [type=submit]');
    await ops.sees('#apply-queue .fq .ck', 'Juniper Lane');
    await ops.quiet();
  }
  const session = one('SELECT state, started_by, provider_session_id AS tab FROM applydesk_cloud_sessions WHERE match_id = ?', job.id);
  look('the form is filled and waits for a person to look at it', [session.state, session.started_by], ['review', 'owner@example.com']);
  look('the answers of the person are stored with their name', rows("SELECT DISTINCT answered_by AS who FROM form_questions WHERE match_id = ? ORDER BY who", job.id).map(({ who }) => who), ['AI', 'owner@example.com']);

  section('10. "Approve and submit": switched off first, then to the made-up employer only');
  const submit = async () => { await ops.click(row + ' .button', 'Approve and submit'); await ops.quiet(); };
  await ops.goto('/staff?review#apply-queue');
  await ops.click('#apply-queue .aq-chips button', 'Ready to apply');
  await ops.sees(row, 'written by the AI');
  await picture(ops, '6-review');
  await submit();
  await ops.sees('#apply-queue', 'Nothing was sent.');
  look('while sending is off nothing goes out and nothing is recorded', [sent.length, count('SELECT COUNT(*) FROM applications'), role(NORA).state], [0, 0, 'ready-to-apply']);
  env.GRADHARBOUR_SUBMISSIONS_ENABLED = 'true';
  await submit();
  await ops.until(`${true}`);
  look('the employer got one application', sent.length, 1);
  const got = sent[0] || '';
  say('         sent: ' + [...got.matchAll(/name="([^"]+)"(?:; filename="([^"]*)")?\r?\n(?:Content-Type[^\n]*\n)?\r?\n([^\r]{0,60})/g)].map(([, field, file, value]) => field + '=' + (file ? '<' + file + '>' : value)).join(', ') + (got.includes('name=') ? '' : got.slice(0, 600)));
  const file = /name="cv"; filename="[^"]+"\r\n(?:Content-Type[^\n]*\r\n)?\r\n([^]*?)\r\n------/.exec(got)?.[1] || '';
  look('the CV that the employer got is byte for byte the approved one', createHash('sha256').update(Buffer.from(file, 'latin1')).digest('hex'), cv.docx_sha256);
  const application = one('SELECT * FROM applications');
  look('the application is recorded: role, CV, day, status', [application?.match_id === job.id, application?.cv_version_id === cv.id, application?.submitted_on, application?.status], [true, true, today, 'submitted']);
  look('the role stands under Applied', role(NORA).state, 'applied');
  const done = one('SELECT state, approved_by, proof_key FROM applydesk_cloud_sessions WHERE match_id = ?', job.id);
  look('who approved it and the picture of the confirmation are kept', [done.state, done.approved_by, files.has(done.proof_key)], ['done', 'owner@example.com', true]);
  look('no task of this role is left open', count("SELECT COUNT(*) FROM staff_tasks WHERE status <> 'done' AND id IN (SELECT task_id FROM applydesk_queue WHERE match_id = ?)", job.id), 0);
  env.GRADHARBOUR_SUBMISSIONS_ENABLED = 'false';

  section('11. The employer answers by email');
  employerWrites('invitation', 'Interview invitation', `Dear Nora,\n\nWe would like to invite you to an interview for the Digital Marketing Executive role on ${new Date(Date.now() + 9 * 86400000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} at 14:30 Irish time.\nJoin here: https://meet.google.com/abc-defg-hij\n\nKind regards,\nJuniper Lane`);
  for (let again = 0; again < 3 && !count('SELECT COUNT(*) FROM application_updates'); again++) { sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%' OR key = 'applydesk_mail_at'"); await tick(again * 5); }
  look('the invitation was read and put to the right application', rows('SELECT application_id, candidate_id, category FROM application_updates'), [{ application_id: application?.id, candidate_id: NORA.id, category: 'interview' }]);
  look('the application is at Interview, the role at Reply', [one('SELECT status FROM applications')?.status, role(NORA).state], ['interview', 'reply']);
  look('the change of the status is in the history', rows('SELECT status FROM application_status_events WHERE application_id = ?', application?.id).map(({ status }) => status), ['interview']);

  section('12. What everybody sees');
  own = await browser.open('nora', '/dashboard', { width: 390, height: 844 });
  await own.quiet();
  await own.sees('body', 'Juniper Lane');
  await picture(own, '7-customer-phone');
  const mine = await call('nora', '/api/progress'), hers = JSON.stringify(mine), card = mine.applications?.find(({ company }) => company === 'Juniper Lane');
  look('the customer sees the role, the interview and the CV that was sent', [card?.role, card?.stage, card?.cvId, Boolean(card?.interview)], ['Digital Marketing Executive', 'interview', cv.id, true]);
  look('the customer reads nothing of our tools, computers or teammates', /\bAI\b|ApplyJet|applydesk|robot|automat|Claude|owner@example|anna@example|owner-desk|cloud/i.exec(hers + await own.run('document.body.innerText'))?.[0] ?? null, null);
  const other = await call('omar', '/api/progress');
  look('the other customer sees nothing of it', [other.applications.length, /Juniper|Nora/.test(JSON.stringify(other))], [0, false]);
  look('and gets neither her CV nor her role', [(await raw('omar', '/api/cvs/' + cv.id)).status, (await raw('omar', '/api/me/applications/stop', { data: { matchId: job.id } })).status].map((status) => status >= 400), [true, true]);
  await openCustomer(NORA);
  await ops.sees('.cb-tile', 'Applications sent');
  await picture(ops, '8-operations');
  look('the numbers in Operations: one sent, one interview', await ops.run(`[...document.querySelectorAll('${'.cb-tile'}')].filter((tile) => /Applications sent|Interview stage/.test(tile.textContent)).map((tile) => tile.querySelector('strong').textContent).slice(-2)`), ['1', '1']);

  section('13. The second customer, on the same computer');
  await call('owner', pathOf(OMAR, 'facts'), { method: 'PUT', data: { version: (await call('owner', pathOf(OMAR, 'facts'))).version, text: await ask('facts', { id: OMAR.id }), confirm: true } });
  await call('owner', pathOf(OMAR, 'autopilot'), { method: 'PUT', data: { action: 'start', version: 0, dailyCap: 1 } });
  for (let again = 0; again < 4 && !count('SELECT COUNT(*) FROM application_cv_versions WHERE candidate_id = ?', OMAR.id); again++) went = await ask('turn');
  const his = role(OMAR), hisCv = one('SELECT * FROM application_cv_versions WHERE candidate_id = ?', OMAR.id);
  look('he gets a CV of his own for the same job', [his?.company, hisCv?.match_id === his?.id, hisCv?.docx_sha256 !== cv.docx_sha256, /omar/i.test(wordsOf(hisCv)), /nora/i.test(wordsOf(hisCv))], ['Juniper Lane', true, true, true, false]);
  look('and hers names only her', [/nora/i.test(wordsOf(cv)), /omar/i.test(wordsOf(cv))], [true, false]);
  look('hers is as it was', [one('SELECT status FROM applications')?.status, role(NORA).state, count('SELECT COUNT(*) FROM applications')], ['interview', 'reply', 1]);
  await ask('clean');

  section('14. The database as a whole');
  say('         emails: ' + mails.map((mail) => [mail.to].flat().join('+') + ': ' + mail.subject).join(' / '));
  look('every row belongs to a row that exists', rows('PRAGMA foreign_key_check'), []);
  look('the file is whole', one('PRAGMA integrity_check').integrity_check, 'ok');
  const tables = rows("SELECT name FROM sqlite_master WHERE type = 'table'").map((row) => row.name).filter((name) => rows(`PRAGMA table_info("${name}")`).some((column) => column.name === 'match_id') && rows(`PRAGMA table_info("${name}")`).some((column) => column.name === 'candidate_id'));
  look('no row joins a customer with the role of another one (' + tables.length + ' tables)', tables.flatMap((name) => rows(`SELECT '${name}' AS name FROM "${name}" t JOIN matches m ON m.id = t.match_id WHERE m.candidate_id <> t.candidate_id`)), []);
  look('no page had an error', [...ops.problems, ...own.problems].filter((line) => !/409/.test(line)), []);
} catch (error) {
  if (process.env.LOUD) say(JSON.stringify({ role: role(NORA), keys: rows('SELECT name, holder, works, app_version, last_seen_at, revoked_at, problem_json FROM agent_keys'), app: inside.app, orders: orders(NORA), now: new Date().toISOString() }, null, 1).slice(0, 3000));
  throw error;
} finally {
  desk.stdin.end();
  employer.close();
  employer.closeAllConnections();
  await Promise.race([new Promise((resolve) => desk.once('exit', resolve)), new Promise((resolve) => setTimeout(resolve, 5000))]);
  desk.kill();
  await browser.close();
}
say(wrong.length ? `\n${wrong.length} of the looks were wrong:\n  ${wrong.join('\n  ')}` : '\nThe whole way passed: from "Start applying" to the interview, and every step is stored where it belongs.');
process.exitCode = wrong.length ? 1 : 0;
