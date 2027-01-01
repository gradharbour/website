import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, day, iso, makeWorld, worker } from '../scripts/data-world.mjs';
import { packComputers } from './pack-computers.mjs';

// The saved passwords and the ApplyJet window together (docs/PASSWORDS.md): the real Worker with its vault, the packed program as a connected computer has it, and a real Chrome for each customer.
// check-app-vault.mjs asks the vault alone, check-window-login.mjs plays the vault for the window. Here nobody plays one of the two, so a word that one side says and the other does not know
// shows here. What an owner decided goes in through the pages' own addresses, and then the forms begin by themselves:
//   a new account with "one password for all" and a code from the customer's Gmail, one with a link from there, one with a strong password of its own, an account that is saved already, one whose
//   saved password is wrong until a person puts the right one in, and a customer for whom nobody switched it on.
// The employers stand on this computer under names that the vault takes for career pages: Chrome is told to look for them here. Nothing leaves the computer, and no form is sent.
// TIMES=1 says how it goes, PICTURES=<folder> keeps what the app shows.
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));
const python = [process.env.PYTHON, ...(process.platform === 'win32' ? [join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'), 'python'] : ['python3', 'python'])].find((path) => {
  try { return path && execFileSync(path, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'True'; } catch { return false; }
});
const folder = await mkdtemp(join(tmpdir(), 'gh-vault-')), home = join(folder, 'home'), code = join(folder, 'code'), ours = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
// An employer with https needs a certificate. It is made here, for this one run, and Chrome is told not to mind that nobody knows it.
let sealed = false;
try { execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=made-up', '-keyout', ours[0], '-out', ours[1]], { stdio: 'ignore' }); sealed = true; } catch { /* said below */ }
const lacks = !chromePath ? 'Chrome' : !python ? 'Python' : !sealed ? 'openssl' : '';
if (lacks) {
  await rm(folder, { recursive: true, force: true });
  if (process.env.CI) throw new Error('The vault and the window need ' + lacks + '.');
  console.log('The vault and the window together: skipped, there is no ' + lacks + ' on this computer.');
  process.exit(0);
}
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const born = Date.now(), step = (what) => { if (process.env.TIMES) console.log(((Date.now() - born) / 1000).toFixed(1) + ' s: ' + what); };
const until = async (what, look, ms = 120000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) { const found = await look(); if (found) return found; }
  throw new Error('Waited too long: ' + (typeof what === 'string' ? what : await what()));
};

// ---------- Google: the mailbox that each customer connected ----------
const inbox = new Map(), strangers = [], real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init), url = new URL(request.url);
  if (url.hostname === '127.0.0.1') return real(input, init);
  if (url.href === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'access-' + new URLSearchParams(await request.text()).get('refresh_token') });
  if (url.hostname !== 'gmail.googleapis.com') { strangers.push(url.href); return new Response(null, { status: 503 }); }
  const who = /^Bearer access-refresh-(\w+)$/.exec(request.headers.get('authorization'))?.[1], mails = inbox.get(who) || [], id = url.pathname.split('/messages/')[1];
  if (!id) return Response.json({ messages: mails.map((one) => ({ id: one.id })) });
  const one = mails.find((mail) => mail.id === id);
  return one ? Response.json(url.searchParams.get('format') === 'full' ? one : { ...one, payload: { headers: one.payload.headers } }) : new Response(null, { status: 404 });
};
let letters = 0;
function letter(who, from, subject, text) {
  inbox.set(who, [{ id: 'mail-' + ++letters, threadId: 't', labelIds: ['INBOX'], internalDate: String(Date.now()), snippet: text.slice(0, 180), payload: { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: Buffer.from(text).toString('base64url') } }],
    headers: [{ name: 'From', value: `Careers <${from}>` }, { name: 'Subject', value: subject }, { name: 'Authentication-Results', value: `mx.google.com; dmarc=pass header.from=${from.split('@')[1]}` }] } }, ...(inbox.get(who) || [])]);
}

// ---------- The employers ----------
const box = (label, name, more = '') => `<p><label>${label} <input name="${name}" ${more}></label></p>`, form = (action, ...inside) => `<form method="post" action="${action}">${inside.join('')}</form>`, button = (label) => `<button type="submit">${label}</button>`;
const mailBox = box('Email address *', 'mail', 'type="email" required'), wordBox = (label = 'Password *', name = 'word') => box(label, name, 'type="password" required'), alert = (words) => (words ? `<p role="alert">${words}</p>` : '');
const APPLICATION = '<h1>Your application</h1>' + form('/submitted', box('First name *', 'first', 'required'), box('Last name *', 'last', 'required'), mailBox, box('Phone *', 'phone', 'type="tel" required'), button('Submit application'));
// proof: how a new account proves its email address. from: who sends that email. known: the accounts that are there, email -> password.
const EMPLOYERS = {
  'merrow.wd3.myworkdayjobs.com': { company: 'Merrow', job: '/en-US/careers/job/Dublin/Analyst_R1', proof: 'code', from: 'merrow@myworkday.com' },
  'careers.quayside.example': { company: 'Quayside', job: '/jobs/7', proof: 'link', from: 'no-reply@quayside.example' },
  'jobs.northolme.example': { company: 'Northolme', job: '/jobs/3', from: 'jobs@northolme.example' },
  'careers.osprey.example': { company: 'Osprey', job: '/jobs/9', from: 'jobs@osprey.example' },
};
const said = [], sessions = new Map(), sent = [], wrong = [];
for (const [host, one] of Object.entries(EMPLOYERS)) Object.assign(one, { host, known: new Map(), codes: new Map() });
const sites = createServer({ key: await readFile(ours[0]), cert: await readFile(ours[1]) }, async (ask, answer) => {
  try {
    const { pathname: path, searchParams: query } = new URL(ask.url, 'https://x'), here = EMPLOYERS[(ask.headers.host || '').split(':')[0]], parts = [];
    for await (const part of ask) parts.push(part);
    if (!here || path === '/favicon.ico') return answer.writeHead(404).end();
    const post = ask.method === 'POST' ? Object.fromEntries(new URLSearchParams(Buffer.concat(parts).toString())) : null, id = /sid=([\w-]+)/.exec(ask.headers.cookie || '')?.[1] || crypto.randomUUID(), me = sessions.get(id) || {};
    sessions.set(id, me);
    const cookie = { 'set-cookie': `sid=${id}; Path=/; Secure` }, go = (to) => answer.writeHead(303, { location: to, ...cookie }).end(), tell = (what) => said.push([here.company, what, post?.mail || me.mail || '', post?.word || ''].join(' | ').replace(/[ |]+$/, ''));
    const page = (html) => answer.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...cookie }).end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>${here.company}</title><main>${html}</main>`);
    const signIn = (words) => page('<h1>Sign in to your account</h1>' + alert(words) + form('/signin', mailBox, wordBox(), button('Sign in')) + '<p><a href="/register">Create Account</a></p>');
    if (path === '/submitted') { sent.push(here.company); return page('<h1>Thank you for applying</h1>'); }
    if (path === '/activate') { me.mail = [...here.codes].find(([, token]) => token === query.get('t'))?.[0]; if (me.mail) here.open = (here.open || new Set()).add(me.mail); tell('opens the link'); return page('<h1>Thank you, your account is open</h1>'); }
    if (path === '/register') {
      if (!post) return page('<h1>Create your account</h1>' + form('/register', mailBox, wordBox(), wordBox('Verify new password *', 'again'), '<p><label><input type="checkbox" name="terms" required> I accept the terms of use and the privacy notice *</label></p>',
        '<p><label><input type="checkbox" name="news" checked> Send me job alerts and news by email</label></p>', button('Create Account')) + '<p>Already have an account? <a href="/signin">Sign in</a></p>');
      if (post.word !== post.again || !post.terms || post.news) { wrong.push(here.company + ': ' + JSON.stringify({ ...post, word: '', again: '' })); return signIn('Something is missing.'); }
      if (here.known.has(post.mail)) return signIn('An account with this email address already exists.');
      here.known.set(post.mail, post.word); me.mail = post.mail; tell('makes an account');
      const who = post.mail.split('.')[0];
      if (here.proof === 'code') { here.codes.set(post.mail, '482913'); letter(who, here.from, 'Verify your candidate account', 'Your verification code is 482913. It works for 10 minutes.'); return go('/verify'); }
      if (here.proof === 'link') { const token = 't' + crypto.randomUUID().slice(0, 8); here.codes.set(post.mail, token); letter(who, here.from, 'Confirm your email address', `Please confirm your email address: https://${here.host}/activate?t=${token}`); return go('/sent'); }
      me.in = true; return go(here.job);
    }
    if (path === '/verify') {
      if (post) { if (post.code === here.codes.get(me.mail)) { me.in = true; said.push(here.company + ' | the right code | ' + me.mail); return go(here.job); } wrong.push(here.company + ': a wrong code'); }
      return page('<h1>One more step</h1><p>Enter the code that we sent to your email address.</p>' + form('/verify', box('Verification code', 'code', 'maxlength="8"'), button('Verify')));
    }
    if (path === '/sent') return page('<h1>Thank you for registering</h1><p>We have sent you an email. Click the link in it to activate your account.</p><p><a href="/signin">Sign in</a></p>');
    if (path === '/signin' && post) {
      const right = here.known.get(post.mail) === post.word && (here.proof !== 'link' || here.open?.has(post.mail));
      Object.assign(me, { mail: post.mail, in: right }); tell(right ? 'signs in' : 'is refused');
      return right ? go(here.job) : signIn('The email address or password you entered is incorrect.');
    }
    return me.in ? page(APPLICATION) : signIn();
  } catch (error) { wrong.push(error.stack); return answer.writeHead(500).end(); }
});
await new Promise((resolve) => { sites.listen(0, '127.0.0.1', resolve); });

// ---------- The site, its customers and what an owner decided ----------
const bundle = new URL('../dist/server/index.js', import.meta.url), inner = new URL('../dist/server/_window-vault-' + process.pid + '.mjs', import.meta.url);
await writeFile(inner, (await readFile(bundle, 'utf8')).replace('export default createWorker(', 'export const seal = jobEncrypt;\nexport default createWorker('));
const { seal } = await import(inner.href).finally(() => rm(inner));
const { env, add, put, row, rows, call, sql } = await makeWorld(['use']), store = new Map(), at = new Date(Date.now() - 60000).toISOString(), later = iso(400).slice(0, 10);
Object.assign(env, { GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret', GRADHARBOUR_JOB_MAILBOX_KEY: 'k'.repeat(40),
  BUCKET: { async put(key, bytes) { store.set(key, Buffer.from(bytes)); }, async delete(key) { store.delete(key); }, async get(key) { const bytes = store.get(key); return bytes ? { body: new Blob([bytes]).stream(), size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer } : null; } } });
const ONE = 'Eva-One-4-all!', SAVED = 'Tom-Merrow-1!', OLD = 'Tom-Old-word-2!', RIGHT = 'Tom-New-word-3!';
const PEOPLE = {
  eva: { first: 'Eva', last: 'Muster', phone: '+353 85 000 0011', roles: ['merrow.wd3.myworkdayjobs.com', 'careers.quayside.example'] },
  tom: { first: 'Tom', last: 'Sample', phone: '+353 85 000 0012', roles: ['merrow.wd3.myworkdayjobs.com', 'careers.osprey.example', 'jobs.northolme.example'] },
  ida: { first: 'Ida', last: 'Fictional', phone: '+353 85 000 0013', roles: ['careers.quayside.example'] },
};
const role = (id, host) => id + '-' + EMPLOYERS[host].company.toLowerCase(), mailOf = (id) => id + '.jobs@example.net', staff = (id, rest) => `/api/staff/candidates/${id}/${rest}`;
let turn = 0;
for (const [id, person] of Object.entries(PEOPLE)) {
  const name = person.first + ' ' + person.last, details = { mail: 'each', authorised: 'yes', roles: 'Data analyst', locations: 'Dublin', startDate: iso(45).slice(0, 10), minimumPay: 30000, diversity: 'prefer-not', name, phone: person.phone, city: 'Dublin', visaType: 'citizen', sponsorship: 'no',
    expectedPay: 40000, noticePeriod: '1-month', experience: 'x', educationLevel: 'bachelor', educationSubject: 'Arts', educationSchool: 'Fictional University', educationYear: 2020, facts: 'x', skills: 'x' };
  await call('/api/account', { data: {}, who: id });
  await call('/api/me/details', { data: { values: details }, method: 'PUT', who: id });
  add('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'my-cv.pdf', bytes: 10, created_at: at });
  await call('/api/me/details', { data: { values: { name, phone: person.phone } }, method: 'PUT', who: id }); // with a CV there, the last save switches the service on
  await call('/api/me/addresses', { data: { jobsEmail: mailOf(id) }, method: 'PUT', who: id });
  await call(staff(id, 'services'), { data: { service: 'application-support', purchasedOn: day(), expiresOn: later, note: '' } }, 201);
  await call(staff(id, 'facts'), { data: { version: (await call(staff(id, 'facts'))).version, text: `# ${name}\n\n- Works at Example\n`, confirm: true }, method: 'PUT' });
  add('applydesk_autopilot', { candidate_id: id, running: 1, daily_cap: 5, started_at: at, updated_by: 'owner@example.com', updated_at: at });
  add('job_mailboxes', { candidate_id: id, address: mailOf(id), encrypted_token: await seal(env, id, mailOf(id), 'refresh-' + id), connected_at: at });
  for (const host of person.roles) {
    const match = role(id, host), version = 'v-' + match, bytes = Buffer.from('CV of ' + match);
    add('matches', { id: match, candidate_id: id, company: EMPLOYERS[host].company, role: 'Analyst', location: 'Dublin', url: 'https://' + host + EMPLOYERS[host].job, notes: '', created_at: at });
    add('application_cv_versions', { id: version, candidate_id: id, match_id: match, filename: person.first + '-CV.pdf', bytes: bytes.length, sha256: sha(bytes), created_at: at, ats_score: 90, ats_kind: 'ats-hound' });
    store.set('candidate-cvs/' + version, bytes);
    put("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?", version, match);
    add('applydesk_queue', { match_id: match, candidate_id: id, state: 'ready-to-apply', route: 'company-portal', assignee_email: 'owner@example.com', state_at: new Date(Date.parse(at) + 1000 * ++turn).toISOString(), updated_at: at });
  }
}
const vault = async (id, ...steps) => { for (const data of steps) await call(staff(id, 'vault'), { data: { version: (await call(staff(id, 'vault'))).version, ...data }, method: 'PUT' }); };
const account = (id, host, password) => call(staff(id, 'portal-accounts'), { data: { page: 'https://' + host + EMPLOYERS[host].job, loginEmail: mailOf(id), password }, method: 'PUT' });
await vault('eva', { password: ONE }, { signsIn: true }, { acceptsTerms: true });
await vault('tom', { way: 'own' }, { signsIn: true }, { acceptsTerms: true });
await vault('ida', { password: 'Ida-Word-5-off!' });
EMPLOYERS['merrow.wd3.myworkdayjobs.com'].known.set(mailOf('tom'), SAVED); await account('tom', 'merrow.wd3.myworkdayjobs.com', SAVED);
EMPLOYERS['jobs.northolme.example'].known.set(mailOf('tom'), RIGHT); await account('tom', 'jobs.northolme.example', OLD);

// ---------- The program, as a computer has it ----------
const view = await openBrowser('the vault and the window', { worker, env, people: { owner: as('owner'), computer: {} } });
if (!view) { console.log('The vault and the window together: skipped, there is no Chrome on this computer.'); sites.close(); await rm(folder, { recursive: true, force: true }); process.exit(0); }
const url = view.base('computer'), key = 'gha_' + 'v'.repeat(43);
await writeFile(join(folder, 'app.zip'), packComputers().zip);
execFileSync(python, ['-m', 'zipfile', '-e', join(folder, 'app.zip'), code]);
const { line } = await call('/api/staff/computers/invites', { data: { system: 'windows' } }, 201);
const joined = await call('/api/agent/join/' + line.match(/join\/([A-Za-z0-9_-]{43})\//)[1], { data: { code: sha(key), label: 'Desk', app: 'v1' }, who: null }, 201);
await mkdir(home); await mkdir(join(folder, 'keys'));
await writeFile(join(home, 'state.json'), JSON.stringify({ url, name: joined.name }));
await writeFile(join(folder, 'keys', joined.name + '.env'), `GRADHARBOUR_URL=${url}\nGRADHARBOUR_AGENT_KEY=${key}\n`);
// No AI is asked here, and nothing is started on this computer. Chrome looks for the employers here, with a certificate that nobody knows.
await writeFile(join(folder, 'start.py'), `import pathlib, sys
sys.path[:0] = [sys.argv[1]]
import desk
desk.pc.keys = lambda: pathlib.Path(sys.argv[2])
desk.pc.launch = lambda *words: None
desk.Here.proven = lambda self, d: ""
desk.pilot.Pilot.steps = lambda self, *page: {"none": "Nobody is logged in to an AI here"}
desk.webbrowser.open = lambda url: True
desk.LIGHT += ["--ignore-certificate-errors", "--host-resolver-rules=" + sys.argv[3]]
sys.exit(desk.main(False, False))
`);
const child = spawn(python, ['-X', 'utf8', join(folder, 'start.py'), join(code, 'gradharbour'), join(folder, 'keys'), Object.keys(EMPLOYERS).map((host) => `MAP ${host}:443 127.0.0.1:${sites.address().port}`).join(',')], { stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, NODE_OPTIONS: '', GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1', GRADHARBOUR_MOST: '8', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' } });
const over = new Promise((resolve) => { child.on('exit', resolve); });

try {
  const address = JSON.parse((await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()).value).url;
  const there = await view.open('computer', '/robots.txt', { width: 1536, height: 780, phone: false });
  await there.ask('Page.navigate', { url: address });
  await there.until('window.applyjet', 'the app');
  const jobs = () => there.run('applyjet.jobs().map((j) => ({ role: j.role, state: j.state, note: j.note, help: j.help, reason: j.reason, typed: [...j.typed.values()].map((one) => [one.label, one.value]), steps: j.steps.map((s) => s.text) }))');
  const job = async (id) => (await jobs()).find((item) => item.role === id), told = async () => (await jobs()).map((item) => [item.role, item.state, item.note, ...item.steps.slice(-4)].join(' | ')).join('\n') + '\n' + said.join('\n') + '\n' + wrong.join('\n');
  const becomes = (id, state) => until(async () => id + ': ' + state + '\n' + await told(), async () => { const now = await job(id); return now?.state === state && now; });
  // Real forms are on for all three: now everything begins by itself.
  for (const id of Object.keys(PEOPLE)) await call('/api/staff/applydesk/window', { data: { customer: id, on: true }, method: 'PUT' });
  step('ready to begin');
  const filled = async (id, host) => {
    const now = await becomes(role(id, host), 'ready'), { first, last, phone } = PEOPLE[id];
    assert.deepEqual(now.typed.toSorted(), [['Email', mailOf(id)], ['First name', first], ['Last name', last], ['Phone', phone]], role(id, host));
    return now;
  };
  // Nobody switched it on: a person signs in, and reads why.
  const off = await becomes('ida-quayside', 'you');
  assert.equal(off.reason, 'sign-in'); assert.match(off.help, /^Signing in by itself is not switched on for this customer\. Sign in on the page yourself\./); step('not switched on');
  const [code1, link, saved, own] = [await filled('eva', 'merrow.wd3.myworkdayjobs.com'), await filled('eva', 'careers.quayside.example'), await filled('tom', 'merrow.wd3.myworkdayjobs.com'), await filled('tom', 'careers.osprey.example')];
  step('four forms are filled in');
  for (const [now, words] of [[code1, ['Made an account at merrow.wd3.myworkdayjobs.com', 'Typed the code from the email']], [link, ['Made an account at careers.quayside.example', 'Opened the link from the email']], [saved, ['Signed in at merrow.wd3.myworkdayjobs.com']], [own, ['Made an account at careers.osprey.example']]]) {
    for (const text of words) assert.ok(now.steps.some((one) => one.startsWith(text)), now.role + ': ' + text + '\n' + now.steps.join('\n'));
  }
  // The saved password is wrong: twice, and never a third time. A person puts the right one in, and the form goes on by itself.
  const stuck = await becomes('tom-northolme', 'you');
  assert.match(stuck.help, /^jobs\.northolme\.example refused the password\. Put the right one into Passwords, or sign in yourself\./);
  assert.equal(said.filter((one) => one.startsWith('Northolme | is refused')).length, 2, said.join('\n'));
  const { accounts } = await call(staff('tom', 'portal-accounts')), bad = accounts.find((one) => one.host === 'jobs.northolme.example');
  assert.deepEqual([bad.state, accounts.filter((one) => one.state === 'attention').length], ['attention', 1]); step('refused twice');
  if (process.env.PICTURES) { await mkdir(process.env.PICTURES, { recursive: true }); await writeFile(join(process.env.PICTURES, 'vault-window.png'), Buffer.from((await there.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  await call(staff('tom', 'portal-accounts'), { data: { host: 'jobs.northolme.example', loginEmail: mailOf('tom'), password: RIGHT }, method: 'PUT' });
  await filled('tom', 'jobs.northolme.example'); step('the right one: it goes on');

  // ---------- What each employer got: the account of this customer, and nobody else's ----------
  const strong = EMPLOYERS['careers.osprey.example'].known.get(mailOf('tom'));
  assert.match(strong, /^[A-Za-z](?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%*_-]).{15}$/);
  assert.deepEqual(said.toSorted(), ['Merrow | makes an account | eva.jobs@example.net | ' + ONE, 'Merrow | signs in | tom.jobs@example.net | ' + SAVED, 'Merrow | the right code | eva.jobs@example.net',
    'Northolme | is refused | tom.jobs@example.net | ' + OLD, 'Northolme | is refused | tom.jobs@example.net | ' + OLD, 'Northolme | signs in | tom.jobs@example.net | ' + RIGHT, 'Osprey | makes an account | tom.jobs@example.net | ' + strong,
    'Quayside | makes an account | eva.jobs@example.net | ' + ONE, 'Quayside | opens the link | eva.jobs@example.net', 'Quayside | signs in | eva.jobs@example.net | ' + ONE].toSorted());
  assert.deepEqual([wrong, sent, strangers], [[], [], []], 'nothing went wrong, nothing was sent, and nobody else was asked');

  // ---------- What stands in GradHarbour afterwards ----------
  const kept = rows("SELECT candidate_id AS who, host, status, making, refused, made_at IS NOT NULL AS made, used_at IS NOT NULL AS used FROM applydesk_portal_accounts WHERE candidate_id IN ('eva', 'tom', 'ida') ORDER BY 1, 2").map(Object.values).map((one) => one.join(' '));
  assert.deepEqual(kept, ['eva careers.quayside.example connected 0 0 1 1', 'eva merrow.wd3.myworkdayjobs.com connected 0 0 1 1', 'tom careers.osprey.example connected 0 0 1 1', 'tom jobs.northolme.example connected 0 0 0 1', 'tom merrow.wd3.myworkdayjobs.com connected 0 0 0 1']);
  const osprey = accounts.find((one) => one.host === 'careers.osprey.example');
  assert.equal((await call(staff('tom', `portal-accounts/${osprey.id}/reveal`), { data: {} })).password, strong, 'the strong password that was made is the one that is saved');
  const lines = rows("SELECT candidate_id || ': ' || action AS text FROM staff_activity WHERE action LIKE 'ApplyJet%' AND candidate_id IN ('eva', 'tom', 'ida') AND json_extract(details, '$.host') IS NOT NULL").map((one) => one.text), many = Object.fromEntries([...new Set(lines)].toSorted().map((text) => [text, lines.filter((one) => one === text).length]));
  assert.deepEqual([many['eva: ApplyJet made an account on a career page'], many['tom: ApplyJet made an account on a career page'], many['eva: ApplyJet used an emailed code'], many['eva: ApplyJet used an emailed link'], many['tom: ApplyJet: a career page refused the password'], lines.filter((one) => one.startsWith('ida')).length], [2, 1, 1, 1, 2, 0], JSON.stringify(many));
  // No password and no code stands anywhere else: not in the database, not in the app, not in the files of the program. The customers' own Chrome remembers which pages it opened, so the
  // link with its code stands in there; a password does not.
  const words = { 'the password for all': ONE, 'the saved password': SAVED, 'the wrong password': OLD, 'the right password': RIGHT, 'the strong password': strong }, codes = { 'the code': '482913', ...Object.fromEntries([...EMPLOYERS['careers.quayside.example'].codes.values()].map((code, n) => ['link ' + (n + 1), code])) };
  const hold = (what, text, secrets = { ...words, ...codes }) => { for (const [name, one] of Object.entries(secrets)) assert.ok(!text.includes(one) && !text.includes([...one].join('\0')), what + ' holds ' + name); };
  for (const { name } of rows("SELECT name FROM sqlite_schema WHERE type = 'table'")) hold('the table ' + name, JSON.stringify(sql.prepare(`SELECT * FROM "${name}"`).all()));
  hold('the app', JSON.stringify(await jobs()) + await there.run('document.documentElement.outerHTML'));
  let read = 0;
  for (const entry of await readdir(home, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath ?? entry.path, entry.name);
    if (!entry.isFile()) continue;
    const name = relative(home, path), chrome = /^(?:people|window)[\\/]/.test(name), text = await readFile(path, 'latin1').catch(() => ''); read += 1; hold(name, text, chrome ? words : undefined);
  }
  assert.ok(read > 50, 'the files of the program and of the browsers were read: ' + read);
  assert.equal(row("SELECT COUNT(*) AS n FROM applications WHERE match_id LIKE 'eva-%' OR match_id LIKE 'tom-%' OR match_id LIKE 'ida-%'").n, 0, 'no application was sent'); step('nothing stands anywhere else');
} finally {
  child.stdin.end();
  await Promise.race([over, wait(20000)]);
  if (child.exitCode === null) child.kill();
  await view.close(); sites.close(); sites.closeAllConnections();
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
}
console.log('The saved passwords and the ApplyJet window together: new accounts with a code, a link and a strong password, a saved one, a wrong one put right, and one that is not switched on.');
