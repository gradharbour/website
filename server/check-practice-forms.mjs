import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Twelve practice forms from the first page to the last (docs/AUTO-APPLY.md, step 3). The whole way as it is in use: the worker, a real Chrome on
// this computer, the forms of server/practice-forms, and a made-up job mailbox for the emailed codes. For one made-up customer every form is
// filled, only what her saved details do not say is asked, an answer is asked once for all of them, and everything stops before Submit. Fictional
// people and employers only; nothing leaves the computer. PICTURES=<folder> keeps a picture of each filled form.
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));
if (!chromePath) {
  if (process.env.CI) throw new Error('No Chrome found for the practice forms: set CHROME_PATH.');
  console.log('Practice forms: skipped, there is no Chrome on this computer.');
  process.exit(0);
}
const probeFile = new URL('../dist/server/practice-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8')).replace('export default createWorker(',
  'export const __probe = { provider: applydeskBrowserProvider, encrypt: jobEncrypt };\nexport default createWorker('));
const { __probe, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- The worker and one customer ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((one) => one.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() { const prepared = sql.prepare(this.query); return prepared.columns().length ? { success: true, results: prepared.all(...this.args) } : { success: true, results: [], meta: prepared.run(...this.args) }; }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', APPLYDESK_BROWSER_MINUTES: '1440',
  GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret', GRADHARBOUR_JOB_MAILBOX_KEY: 'k'.repeat(40) };
const origin = 'https://gradharbour.example', owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' }, eva = { 'oai-authenticated-user-id': 'eva', 'oai-authenticated-user-email': 'eva@example.com' };
let ip = 1;
async function call(path, { method = 'GET', data, headers = owner } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined }), env), text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const post = (path, data = {}, status = 200) => call(path, { method: 'POST', data }, status);
const at = new Date().toISOString(), start = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
const FORM = { phone: '+353 85 000 0001', city: 'Dublin', visaType: 'stamp-1g', sponsorship: 'no', authorised: 'yes', noticePeriod: '1-month', startDate: start, expectedPay: 42000, minimumPay: 36000, educationLevel: 'master',
  educationSchool: 'Fictional University', educationSubject: 'Business Analytics', educationYear: 2022, languages: [{ language: 'English', level: 'C1' }], relocate: 'yes', drivingLicence: 'yes', currentTitle: 'Data Assistant',
  currentEmployer: 'Northlight', linkedin: 'https://www.linkedin.com/in/eva-example', roles: 'Data Analyst', locations: 'Dublin, Ireland' };
await post('/api/account');
await call('/api/account', { method: 'POST', headers: eva });
await call('/api/me/details', { method: 'PUT', headers: eva, data: { values: { name: 'Eva Example', locations: 'Dublin', educationLevel: 'master', roles: 'Data Analyst', skills: 'Excel' } } });
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('eva', 'cv-eva', 'cv.pdf', 10, ?)").run(at);
sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('eva', 'active', 1, 'cv-eva', ?, ?)").run(JSON.stringify(FORM), at);
sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES ('eva:svc', 'eva', 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`).run(at, at);
sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('eva', 1, 12, ?, 1, 'owner@example.com', ?)").run(at, at);
const settings = (more = {}) => call('/api/staff/applydesk/settings', { method: 'PUT', data: { owner: null, parallel: 4, cloudLive: true, ...more } });
assert.equal((await settings()).settings.cloudCodes, false, 'typing emailed codes is off until an owner turns it on');

// ---------- The employers' sites and the mailbox ----------
const CODES = { everleigh: '482913', fennimore: '730164' }, inbox = [], codesTried = [];
let sent = 0;
function mail(site, code, { from = 'no-reply@' + site + '.example', proven = from.split('@')[1], when = Date.now() } = {}) {
  inbox.push({ id: 'mail-' + (inbox.length + 1), threadId: 't', labelIds: ['INBOX'], internalDate: String(when), snippet: 'Your verification code is ' + code + '. It is valid for ten minutes.',
    payload: { headers: [{ name: 'From', value: 'Careers <' + from + '>' }, { name: 'Subject', value: 'Your verification code' }, { name: 'Authentication-Results', value: 'mx.google.com; dmarc=pass header.from=' + proven }] } });
}
const FORMS = new URL('./practice-forms/', import.meta.url), files = new Map();
for (const name of await readdir(FORMS)) files.set(name, await readFile(new URL(name, FORMS)));
const site = createServer(async (request, response) => {
  const name = (request.headers.host || '').split(':')[0].split('.').at(-2), path = request.url.split('?')[0], html = { 'content-type': 'text/html; charset=utf-8' };
  if (request.method === 'POST') {
    let body = '';
    for await (const part of request) body += part;
    if (path === '/submitted') { sent++; return response.writeHead(200, html).end('<h1>Thank you for applying</h1>'); }
    if (path === '/send') { mail(name, '111111', { from: 'no-reply@' + name + '-careers.example' }); mail(name, CODES[name]); return response.writeHead(204).end(); } // somebody else's email comes with it
    if (path === '/code') { codesTried.push(body); return response.writeHead(body === CODES[name] ? 204 : 422).end(); }
  }
  if (path === '/controls.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(files.get('controls.js'));
  if (path === '/look.css') return response.writeHead(200, { 'content-type': 'text/css' }).end(files.get('look.css'));
  const named = (words) => [...files.keys()].find((one) => one.slice(3) === words + '.html'), file = (path === '/job' && named(name + '-advert')) || named(name);
  return file ? response.writeHead(200, html).end(files.get(file)) : response.writeHead(404).end();
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
globalThis.fetch = async (input) => {
  const url = new URL(String(input?.url || input));
  if (url.href === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'access' });
  if (url.hostname !== 'gmail.googleapis.com') return Response.json({ id: 'e' }); // the team's own email: nothing leaves the check
  const id = url.pathname.split('/').pop();
  if (id !== 'messages') return Response.json(inbox.find((one) => one.id === id));
  // What Gmail would find: newer than "after", one of the senders asked for.
  const query = url.searchParams.get('q'), after = Number(/after:(\d+)/.exec(query)[1]) * 1000, from = [...query.matchAll(/from:([^\s}]+)/g)].map((found) => found[1]);
  return Response.json({ messages: inbox.filter((one) => Number(one.internalDate) >= after && from.some((host) => one.payload.headers[0].value.includes(host))).map(({ id: found }) => ({ id: found, threadId: 't' })).reverse().slice(0, 5) });
};
sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES ('eva', 'eva.jobs@example.com', ?, ?)").run(await __probe.encrypt(env, 'eva', 'eva.jobs@example.com', 'refresh-eva'), at);

// ---------- A real browser ----------
const profileDir = await mkdtemp(join(tmpdir(), 'gh-practice-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profileDir, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1100,1000',
  '--host-resolver-rules=MAP * 127.0.0.1', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
let socketUrl = null;
for (let i = 0; i < 400 && !socketUrl; i++) { // beside other checks a browser can need half a minute
  await new Promise((resolve) => setTimeout(resolve, 150));
  try { const [port, path] = (await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); socketUrl = `ws://127.0.0.1:${port}${path}`; } catch { /* starting */ }
}
assert.ok(socketUrl, 'Chrome started');
const connect = () => new Promise((resolve, reject) => {
  const socket = new WebSocket(socketUrl);
  socket.addEventListener('open', () => resolve(socket), { once: true });
  socket.addEventListener('error', () => reject(new Error('no connection')), { once: true });
});
const provider = __probe.provider({ acquire: async () => 'local', connect }, async (file) => new TextEncoder().encode('made-up file ' + file.filename));
env.APPLYDESK_BROWSER = { ...provider, close: async () => {} }; // one browser for all of them; it is ended below
const inTab = async (matchId, method, params) => {
  const socket = await connect(), target = sql.prepare('SELECT provider_session_id AS id FROM applydesk_cloud_sessions WHERE match_id = ? ORDER BY rowid DESC').get(matchId).id.split('|')[1];
  let number = 0;
  const send = (name, values, sessionId) => new Promise((resolve) => {
    const id = ++number;
    socket.addEventListener('message', function on(event) { const message = JSON.parse(event.data); if (message.id === id) { socket.removeEventListener('message', on); resolve(message.result); } });
    socket.send(JSON.stringify({ id, method: name, params: values, ...(sessionId ? { sessionId } : {}) }));
  });
  const { sessionId } = await send('Target.attachToTarget', { targetId: target, flatten: true }), result = await send(method, params, sessionId);
  socket.close();
  return result;
};
const peek = async (matchId, expression) => (await inTab(matchId, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;

// ---------- The twelve forms ----------
// asks: what has to be asked, and what somebody of the team answers. filled: what must stand in the form in the end.
const ME = { full: 'Eva Example', first: 'Eva', last: 'Example', email: 'eva@example.com', phone: '+353 85 000 0001', cv: 'Eva-Example-CV.pdf' };
const only = (...names) => Object.fromEntries(names.map((name) => [name, ME[name]]));
const PRACTICE = [
  ['aldermoor', [['Have you used Python at work?', 'choice', 'Yes', true]], { ...only('first', 'last', 'email', 'phone', 'cv'), dial: 'Ireland +353', town: 'Dublin, County Dublin, Ireland', letter: 'Eva-Example-Letter.docx', right: 'Yes', sponsor: 'No', python: 'Yes', heard: 'Company website', gender: 'Decline To Self Identify' }],
  ['brindlewick', [['Why would you like to work at Brindlewick?', 'long', 'I like how you treat your customers.', false], ['I have read the privacy policy and agree to Brindlewick keeping my application', 'consent', 'Yes', false]],
    { ...only('full', 'email', 'phone', 'cv'), company: 'Northlight', linkedin: FORM.linkedin, notice: 'month', why: 'I like how you treat your customers.', consent: true }],
  ['calder-finch', [], { right: 'Yes', without: 'Yes', python: 'Yes', adult: 'Yes', move: 'Yes' }],
  ['dunmarrow', [['How many years have you worked in finance?', 'number', '2', true]], { ...only('first', 'last', 'email', 'phone', 'cv'), title: 'Data Assistant', years: '2', education: 'Master degree', start, pay: '42000', licence: 'y' }],
  ['everleigh', [], { ...only('full', 'email', 'phone', 'cv'), country: 'Ireland' }],
  ['fennimore', [], { ...only('first', 'last', 'email', 'cv'), right: 'Yes', visa: 'Stamp 1G', adult: 'Yes', heard: 'Job posting' }],
  ['glenhaven', [['Postal code', 'text', 'D02 X285', true]], { ...only('first', 'last', 'email', 'phone', 'cv'), country: 'Ireland', post: 'D02 X285', school: 'Fictional University', degree: 'Master\'s', subject: 'Business Analytics', year: '2022', pay: '€40,000 - €50,000' }],
  ['harrowgate', [['Which days can you work?', 'choices', 'Weekdays\nSaturdays', true], ['I consent to Harrowgate Trust processing my personal data for this application', 'consent', 'Yes', false]],
    { ...only('full', 'email', 'cv'), start: start.split('-').reverse().join('/'), adult: 'yes', days: ['week', 'sat'], gender: 'Prefer not to say', disability: 'quiet', consent: true }],
  ['isleworth', [['Do you have the right to work in the UK?', 'choice', 'No', true], ['Do you need sponsorship to work in the United Kingdom?', 'choice', 'Yes, I do', true], ['Expected salary (GBP)', 'text', '36000', true]],
    { ...only('first', 'last', 'email', 'phone', 'cv'), right: 'No', sponsor: 'Yes, I do', pay: '36000', notice: '1 month' }],
  ['juniper-lane', [['Which email marketing tools have you used?', 'text', 'Mailchimp', true], ['Do you have your own car?', 'choice', 'No', true]],
    { ...only('full', 'email', 'cv'), again: ME.email, trap: '', promo: '', post: 'D02 X285', tools: 'Mailchimp', english: 'Advanced', licence: 'Yes', car: 'No' }],
  ['kestrel-bay', [], only('full', 'email', 'cv')],
  ['larkspur-mills', [], only('full', 'email', 'phone', 'cv')],
];
const QUEUE = '/api/staff/apply-queue/', times = [];
// A press as a person makes it, also into a frame of another site.
const press = async (id, css) => {
  const { x, y } = await peek(id, `(() => { const one = document.querySelector(${JSON.stringify(css)}); one.scrollIntoView({ block: 'center' }); const { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await inTab(id, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
};
try {
  assert.equal(PRACTICE.length, 12);
  for (const [name, asks, filled] of PRACTICE) {
    const began = Date.now(), id = 'role-' + name;
    sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, 'eva', ?, 'Analyst', 'Dublin', ?, '', ?)").run(id, name[0].toUpperCase() + name.slice(1), 'http://jobs.' + name + '.example:' + site.address().port + '/job', at);
    sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, cover_letter_text) VALUES (?, 'eva', ?, ?, 10, ?, 'Dear team')").run('v-' + id, id, ME.cv, at);
    sql.prepare("INSERT INTO cv_papers (version_id, candidate_id, letter_docx_name, letter_docx_bytes, letter_docx_sha256, updated_at) VALUES (?, 'eva', 'Eva-Example-Letter.docx', 10, ?, ?)").run('v-' + id, 'a'.repeat(64), at);
    sql.prepare("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?").run('v-' + id, id);
    sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, route, state_at, updated_at) VALUES (?, 'eva', 'ready-to-apply', 'company-portal', ?, ?)").run(id, at, at);
    sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, 'owner@example.com', ?)").run('applydesk-open:' + id, at);
    if (CODES[name]) mail(name, '999999', { when: Date.now() - 60000 }); // an older code of the same site
    let { session } = await post(QUEUE + id + '/cloud/start');
    if (name === 'everleigh') {
      // Off, a person does it, as before. On, "Done, continue" looks for it.
      assert.deepEqual([session.state, session.pauseReason, codesTried.length], ['paused', 'code', 0], 'a code waits for a person while the switch is off');
      await settings({ cloudCodes: true });
      ({ session } = await post(QUEUE + id + '/cloud/continue'));
    }
    if (name === 'kestrel-bay') {
      // A human check: software stops, also when it is asked to go on. A person ticks the box, and the form goes on.
      assert.deepEqual([session.state, session.pauseReason], ['paused', 'captcha']);
      await post(QUEUE + id + '/cloud/continue', {}, 409);
      assert.equal(await peek(id, "document.getElementById('form').hidden"), true, 'software never gets past it');
      await press(id, '#human');
      ({ session } = await post(QUEUE + id + '/cloud/continue'));
    }
    if (name === 'larkspur-mills') {
      // A human check at the end: the form is filled in first. The check, in a frame of another site, is a person's, and only then the form is ready.
      assert.deepEqual([session.state, session.pauseReason], ['paused', 'captcha']);
      const { full, cv } = await peek(id, 'window.filled()');
      assert.deepEqual([full, cv], [ME.full, ME.cv], 'filled in before anybody does the check');
      await post(QUEUE + id + '/cloud/continue', {}, 409);
      const answer = "document.querySelector('[name=g-recaptcha-response]').value";
      assert.equal(await peek(id, answer), '', 'software does not do it');
      await press(id, 'gh-human iframe');
      for (let i = 0; i < 40 && !await peek(id, answer); i++) await new Promise((resolve) => setTimeout(resolve, 100));
      assert.match(await peek(id, answer), /^practice-/, 'a real press does');
      ({ session } = await post(QUEUE + id + '/cloud/continue'));
    }
    const met = [];
    for (let round = 0; round < 4 && session.state !== 'review'; round++) {
      assert.deepEqual([session.state, session.pauseReason], ['paused', 'unreadable'], name + ' waits for answers');
      const { customers } = await call(QUEUE + 'questions'), open = customers.flatMap((customer) => customer.questions).filter((question) => question.roles.some((role) => role.matchId === id));
      assert.ok(open.length, name + ': something is asked, and not only "a person is needed"');
      const answers = [];
      for (const question of open) {
        const want = asks.find(([words]) => words === question.question);
        assert.ok(want, name + ' asks what the saved details say or an earlier form asked: ' + question.question);
        assert.deepEqual([question.kind, question.keep], [want[1], want[3]], question.question);
        if (!met.includes(question.question)) met.push(question.question);
        answers.push({ id: question.id, answer: want[2] });
      }
      const { goOn } = await post(QUEUE + 'questions', { answers });
      assert.deepEqual(goOn, [{ matchId: id, how: 'continue' }], name + ': the form can go on');
      ({ session } = await post(QUEUE + id + '/cloud/continue'));
    }
    assert.equal(session.state, 'review', name + ' is filled and waits for a person to look at it');
    assert.deepEqual(met.sort(), asks.map(([words]) => words).sort(), name + ' asks for what is missing and nothing else');
    const stands = await peek(id, 'window.filled()');
    for (const [field, value] of Object.entries(filled)) assert.deepEqual(stands[field], value, name + ', ' + field);
    if (process.env.PICTURES) await writeFile(join(process.env.PICTURES, name + '.png'), Buffer.from((await inTab(id, 'Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
    assert.equal(sent, 0, 'nothing is sent');
    await post(QUEUE + id + '/cloud/approve', {}, 409); // sending is switched off
    await post(QUEUE + id + '/cloud/close');
    times.push(name + ' ' + ((Date.now() - began) / 1000).toFixed(1) + ' s');
  }
  assert.deepEqual(codesTried, ['482913', '730164'], 'the right code, once: not the older one, and not the one from a stranger');
  // A code stands nowhere: not in a table, and so not in the log.
  const tables = sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
  for (const table of tables) assert.doesNotMatch(JSON.stringify(sql.prepare('SELECT * FROM "' + table + '"').all()), /482913|730164/, table);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet used an emailed code'").get().n, 2);
  assert.equal(sent, 0, 'nothing was sent to anybody');
  console.log('Practice forms passed: twelve forms filled, ' + PRACTICE.reduce((sum, [, asks]) => sum + asks.length, 0) + ' details asked, two emailed codes, nothing sent. ' + times.join(', '));
} finally {
  chrome.kill();
  site.close();
  await new Promise((resolve) => setTimeout(resolve, 400));
  await rm(profileDir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
