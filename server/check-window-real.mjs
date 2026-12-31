import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';
import { packComputers } from './pack-computers.mjs';

// The ApplyJet window with real customers, not with practice: the packed program as a computer has it, linked to the website, a Chrome for each customer, and employers that
// write down everything they get. The customers are made up, their details are as people type them: accents, one name or four, a phone number with and without the country, an
// address for applications, a Word CV. They come into the database the way they do in use, through Details, the team's page for the facts and the switch of an owner. Looked at:
// only who is switched on, every box and every file of every form, nothing of anybody else, questions to Operations and back, Submit by a person, and what is stored then.
// Nothing leaves the computer. PICTURES=<folder> keeps pictures, SAY=1 prints what stands in each form.
const python = [process.env.PYTHON, ...(process.platform === 'win32' ? [join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'), 'python'] : ['python3', 'python'])].find((path) => {
  try { return path && execFileSync(path, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'True'; } catch { return false; }
});
if (!python) { if (process.env.CI) throw new Error('The window needs Python: set PYTHON.'); console.log('Real customers in the window: skipped, there is no Python on this computer.'); process.exit(0); }
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const born = Date.now(), step = (what) => { if (process.env.TIMES || process.env.SAY) console.log(((Date.now() - born) / 1000).toFixed(1) + ' s: ' + what); };
const until = async (what, look, ms = process.env.QUICK ? 20000 : 90000) => {
  let last = '';
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) { try { const found = await look(); if (found) return found; } catch (error) { if (error instanceof assert.AssertionError) throw error; last = error.message; } }
  throw new Error('Waited too long: ' + (typeof what === 'string' ? what : await what()) + (last && '. ' + last));
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ---------- The website ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() { const prepared = sql.prepare(this.query); return prepared.columns().length ? { success: true, results: prepared.all(...this.args) } : { success: true, results: [], meta: prepared.run(...this.args) }; }
  first() { return this.read().results[0] || null; } all() { return this.read(); } run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row })), one = (query, ...args) => rows(query, ...args)[0];
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
const strangers = [], mails = [], store = new Map();
globalThis.fetch = async (url) => { strangers.push(String(url)); return new Response(null, { status: 503 }); }; // nothing leaves the check
const BUCKET = { async put(key, bytes) { store.set(key, Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes)); }, async delete(key) { for (const name of [key].flat()) store.delete(name); },
  async get(key) { const bytes = store.get(key); return bytes ? { body: new Blob([bytes]).stream(), size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer } : null; } };
const env = { DB, BUCKET, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(40), GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40), GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example',
  GRADHARBOUR_PUBLIC_EMAIL: 'team@gradharbour.example', GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', MAIL: { async send(mail) { mails.push(mail); return { messageId: 'm' + mails.length }; } } };

// ---------- The customers, as people are ----------
const soon = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10), later = new Date(Date.now() + 400 * 86400000).toISOString().slice(0, 10), year = (text) => text.split('-').reverse().join('/');
const same = { mail: 'each', authorised: 'yes', roles: 'Data analyst, Marketing executive', locations: 'Dublin, Cork', startDate: soon, minimumPay: 30000, diversity: 'prefer-not' };
const CUSTOMERS = {
  sean: { email: 'sean.home@example.com', jobs: 'sean.jobs@example.com', first: 'Seán', last: 'Ó Súilleabháin', cv: 'Seán Ó Súilleabháin CV.docx',
    details: { ...same, name: 'Seán  Ó Súilleabháin ', phone: '085 000 0001', city: 'Dublin', linkedin: 'https://www.linkedin.com/in/sean-o-suilleabhain-demo', visaType: 'citizen', sponsorship: 'no', expectedPay: 42000, noticePeriod: '1-month', experience: 'Two years in data',
      educationLevel: 'bachelor', educationSubject: 'Business & Law', educationSchool: "St. Fictional's College, Dublin", educationYear: 2021, currentTitle: 'Data Assistant', currentEmployer: 'Quillstone & Sons Ltd.', languages: [{ language: 'English', level: 'native' }, { language: 'Irish', level: 'B2' }],
      relocate: 'yes', drivingLicence: 'yes', facts: 'Built weekly reports in Python and Excel', skills: 'Python, Excel' },
    facts: '# Seán Ó Súilleabháin\n\n## Experience\n- Data Assistant, Quillstone & Sons Ltd., 2022 to today\n- Built weekly reports in Python and Excel\n' },
  maria: { email: 'maria@example.com', first: 'María', last: 'José García-Márquez de la Cruz', cv: 'Maria-Garcia-CV.docx', pdf: true,
    details: { ...same, name: 'María José García-Márquez de la Cruz', phone: '+353 (0)85 000 0002', city: 'Cork', linkedin: '', visaType: 'stamp-1g', visaExpiry: later, sponsorship: 'needs', expectedPay: 38500, noticePeriod: '2-weeks', experience: 'Marketing for a museum',
      educationLevel: 'master', educationSubject: 'Marketing', educationSchool: 'Universidad Inventada de Sevilla', educationYear: 2023, languages: [{ language: 'Spanish', level: 'native' }, { language: 'English', level: 'C1' }], relocate: 'no', drivingLicence: 'no',
      facts: 'Ran the newsletter in Mailchimp', skills: 'Mailchimp' },
    facts: '# María José García-Márquez de la Cruz\n\n## Experience\n- Marketing Assistant, Museo Inventado, 2023 to today\n- Ran the newsletter in Mailchimp\n' },
  sunita: { email: 'sunita@example.com', first: 'Sunita', last: '', cv: 'Sunita-CV.pdf', only: 'pdf',
    details: { ...same, name: 'Sunita', phone: '00353 85 000 0003', city: 'Galway', linkedin: '', visaType: 'eu-eea-uk', sponsorship: 'no', expectedPay: 61000, noticePeriod: 'immediate', experience: 'Six years in finance', educationLevel: 'phd', educationSubject: 'Economics',
      educationSchool: 'Example Institute of Technology', educationYear: 2019, languages: [{ language: 'English', level: 'C2' }], relocate: 'yes', drivingLicence: 'no', facts: 'Six years in accounts payable at Example Bank', skills: 'SAP' },
    facts: '# Sunita\n\n## Experience\n- Accounts Assistant, Example Bank, 2019 to today\n- Six years in accounts payable, in SAP\n' },
  // On the list and with a role that is ready, but nobody switched the real forms on for them.
  conor: { email: 'conor@example.com', first: 'Conor', last: "O'Brien", cv: 'Conor-CV.docx', details: { ...same, name: "Conor O'Brien", phone: '+353 85 000 0004', city: 'Dublin', visaType: 'citizen', sponsorship: 'no', expectedPay: 40000, noticePeriod: '1-month', experience: 'x',
    educationLevel: 'bachelor', educationSubject: 'Arts', educationSchool: 'Fictional University', educationYear: 2020, facts: 'x', skills: 'x' }, facts: '# Conor\n\n- Works at Example\n' },
};
const ROLES = { sean: ['aldermoor', 'brindlewick', 'dunmarrow', 'glenhaven', 'isleworth'], maria: ['aldermoor', 'glenhaven', 'juniper-lane', 'fennimore', 'dunmarrow'], sunita: ['dunmarrow', 'calder-finch', 'brindlewick', 'harrowgate'], conor: ['aldermoor'] };
const ON = ['sean', 'maria', 'sunita'], LOST = 'maria-dunmarrow'; // whose CV is not there when its form begins
// What stands in each form when it is done: what the customer gave, and what somebody of the team said where nobody can know it.
const NAME = (id) => ({ first: CUSTOMERS[id].first, last: CUSTOMERS[id].last || 'Devi' }), WHY = 'Your team builds things that I use.';
const FORM = {
  'sean-aldermoor': { ...NAME('sean'), email: 'sean.jobs@example.com', dial: 'Ireland +353', phone: '085 000 0001', town: 'Dublin, County Dublin, Ireland', right: 'Yes', sponsor: 'No', python: 'Yes', heard: 'Company website', gender: 'Decline To Self Identify', letter: 'Letter Seán.docx' },
  'sean-brindlewick': { full: 'Seán Ó Súilleabháin', email: 'sean.jobs@example.com', phone: '085 000 0001', company: 'Quillstone & Sons Ltd.', linkedin: 'https://www.linkedin.com/in/sean-o-suilleabhain-demo', notice: 'month', why: WHY, consent: true },
  'sean-dunmarrow': { ...NAME('sean'), email: 'sean.jobs@example.com', phone: '085 000 0001', title: 'Data Assistant', years: '0', education: 'Bachelor degree', start: soon, pay: '42000', licence: 'y' },
  'sean-glenhaven': { ...NAME('sean'), email: 'sean.jobs@example.com', phone: '085 000 0001', country: 'Ireland', post: 'D02 X285', school: "St. Fictional's College, Dublin", degree: "Bachelor's", subject: 'Business & Law', year: '2021', pay: '€40,000 - €50,000' },
  'sean-isleworth': { ...NAME('sean'), email: 'sean.jobs@example.com', phone: '085 000 0001', right: 'Yes', sponsor: 'No, I do not', pay: '36000', notice: '1 month' },
  'maria-aldermoor': { ...NAME('maria'), email: 'maria@example.com', dial: 'Ireland +353', phone: '+353 85 000 0002', town: 'Cork, Ireland', right: 'Yes', sponsor: 'Yes', python: 'No', heard: 'Company website', gender: 'Decline To Self Identify', letter: 'Letter María.pdf' },
  'maria-dunmarrow': { ...NAME('maria'), email: 'maria@example.com', phone: '+353 85 000 0002', title: '', years: '0', education: 'Master degree', start: soon, pay: '38500', licence: 'n' },
  'maria-fennimore': { ...NAME('maria'), email: 'maria@example.com', right: 'Yes', visa: 'Stamp 1G', adult: 'Yes', heard: 'Job posting' },
  'maria-glenhaven': { ...NAME('maria'), email: 'maria@example.com', phone: '+353 85 000 0002', country: 'Ireland', post: 'T12 X000', school: 'Universidad Inventada de Sevilla', degree: "Master's", subject: 'Marketing', year: '2023', pay: '€30,000 - €40,000' },
  'maria-juniper-lane': { full: 'María José García-Márquez de la Cruz', email: 'maria@example.com', again: 'maria@example.com', trap: '', promo: '', post: 'T12 X000', tools: 'Mailchimp', english: 'Advanced', licence: 'No', car: '' },
  'sunita-brindlewick': { full: 'Sunita', email: 'sunita@example.com', phone: '+353 85 000 0003', company: '', linkedin: '', notice: 'none', why: WHY, consent: true },
  'sunita-calder-finch': { right: 'Yes', without: 'Yes', python: 'No', adult: 'Yes', move: 'Yes' },
  'sunita-dunmarrow': { ...NAME('sunita'), email: 'sunita@example.com', phone: '+353 85 000 0003', title: '', years: '6', education: 'Doctorate', start: soon, pay: '61000', licence: 'n' },
  'sunita-harrowgate': { full: 'Sunita', email: 'sunita@example.com', start: year(soon), adult: 'yes', days: ['week'], gender: 'Prefer not to say', disability: 'quiet', consent: true },
};
// Everything that a person is asked, once for each customer. Whatever else is asked is a question too many.
const PRIVACY = 'I have read the privacy policy and agree to Brindlewick keeping my application', LOVE = 'Why would you like to work at Brindlewick?';
const ASKED = {
  sean: { [PRIVACY]: 'Yes', [LOVE]: WHY, 'How many years have you worked in finance?': '0', 'Postal code': 'D02 X285', 'Do you have the right to work in the UK?': 'Yes', 'Do you need sponsorship to work in the United Kingdom?': 'No, I do not', 'Expected salary (GBP)': '36000' },
  maria: { 'First name': 'María', 'Last name': CUSTOMERS.maria.last, 'Have you used Python at work?': 'No', 'Postal code': 'T12 X000' },
  sunita: { [PRIVACY]: 'Yes', [LOVE]: WHY, 'Have you used Python at work?': 'No', 'Last name': 'Devi', 'Which days can you work?': 'Weekdays', 'I consent to Harrowgate Trust processing my personal data for this application': 'Yes' },
};
const SAME = { 'First Name': 'First name', 'Given name': 'First name', 'Last Name': 'Last name', Surname: 'Last name', 'Family name': 'Last name', Postcode: 'Postal code' };

const signedIn = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const people = { olga: signedIn('olga'), anna: signedIn('anna'), computer: {}, ...Object.fromEntries(Object.entries(CUSTOMERS).map(([id, person]) => [id, signedIn(id, person.email)])) };
let ip = 0;
async function call(who, path, data, method = data ? 'POST' : 'GET', status = 200) {
  const answer = await worker.fetch(new Request('https://gradharbour.example' + path, { method, headers: { origin: 'https://gradharbour.example', 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), ...people[who], ...(data ? { 'content-type': 'application/json' } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }), env, { waitUntil() {} });
  const text = await answer.text();
  assert.equal(answer.status, status, who + ' ' + method + ' ' + path + ' ' + text.slice(0, 400));
  return /json/.test(answer.headers.get('content-type') || '') ? JSON.parse(text) : text;
}

// ---------- The employers: the forms of practice, and here they write down what they get ----------
const FORMS = new URL('./practice-forms/', import.meta.url), pages = await readdir(FORMS), got = [];
const employer = createServer(async (ask, answer) => {
  const name = (ask.headers.host || '').split('.')[0], path = ask.url.split('?')[0], html = { 'content-type': 'text/html; charset=utf-8' };
  if (ask.method === 'POST') {
    const parts = []; for await (const part of ask) parts.push(part);
    if (path === '/send') return answer.writeHead(204).end();
    if (path === '/code') return answer.writeHead(Buffer.concat(parts).toString() === '730164' ? 204 : 422).end();
    const sent = await new Response(Buffer.concat(parts), { headers: { 'content-type': ask.headers['content-type'] || 'text/plain' } }).formData().catch(() => new FormData()), files = {};
    for (const [key, file] of sent) if (typeof file !== 'string') files[key] = { name: file.name, sha: sha(Buffer.from(await file.arrayBuffer())) };
    got.push({ name, fields: Object.fromEntries([...sent].filter(([key, value]) => typeof value === 'string' && key !== 'all-of-it')), filled: JSON.parse(sent.get('all-of-it') || 'null'), files });
    return answer.writeHead(200, html).end('<!doctype html><title>Thank you</title><h1>Thank you for applying</h1><p>Your application was received.</p>');
  }
  if (path === '/controls.js' || path === '/look.css') return answer.writeHead(200, { 'content-type': path.endsWith('css') ? 'text/css' : 'text/javascript' }).end(await readFile(new URL('.' + path, FORMS)));
  const file = (path === '/job' && pages.find((one) => one.slice(3) === name + '-advert.html')) || pages.find((one) => one.slice(3) === name + '.html');
  if (name === 'gone') return answer.writeHead(200, html).end('<!doctype html><title>Careers</title><h1>This position has been filled</h1><p>Have a look at our other jobs.</p>');
  if (!file) return answer.writeHead(404).end();
  // The files come too, and with them what the lists and buttons of the page hold.
  return answer.writeHead(200, html).end((await readFile(new URL(file, FORMS), 'utf8')).replace('method="post"', 'method="post" enctype="multipart/form-data"').replace("fetch('/submitted', { method: 'POST' })", 'sendAll()')
    + `<script>addEventListener("formdata", (event) => event.formData.append("all-of-it", JSON.stringify(filled())));
      // One of them has no form at all: a script sends the boxes, and the same page says thank you.
      async function sendAll() { const all = new FormData(); for (const box of document.querySelectorAll("input[name]")) all.append(box.name, box.type === "file" ? box.files[0] || "" : box.value); all.append("all-of-it", JSON.stringify(filled()));
        await fetch("/submitted", { method: "POST", body: all }); document.querySelector("main").innerHTML = "<h1>Thank you for applying</h1><p>Your application was received.</p>"; }</script>`);
});
await new Promise((resolve) => { employer.listen(0, '127.0.0.1', resolve); });
const pageOf = (name) => `http://${name}.localhost:${employer.address().port}/job`;

// ---------- They come in as they do in use ----------
await call('olga', '/api/account', {});
put('booking_access', { email: 'anna@example.com', enabled: 1, role: 'admin', access: '', updated_at: new Date().toISOString() });
const papers = {}, at = new Date(Date.now() - 60000).toISOString(), today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
for (const [id, person] of Object.entries(CUSTOMERS)) {
  await call(id, '/api/account', {});
  await call(id, '/api/me/details', { values: person.details }, 'PUT');
  put('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'my-cv.pdf', bytes: 10, created_at: at });
  await call(id, '/api/me/details', { values: { name: person.details.name, phone: person.details.phone } }, 'PUT'); // with a CV there, the last save switches the service on
  if (person.jobs) await call(id, '/api/me/addresses', { jobsEmail: person.jobs }, 'PUT');
  await call('olga', `/api/staff/candidates/${id}/services`, { service: 'application-support', purchasedOn: today, expiresOn: later, note: '' }, 'POST', 201);
  await call('olga', `/api/staff/candidates/${id}/facts`, { version: (await call('olga', `/api/staff/candidates/${id}/facts`)).version, text: person.facts, confirm: true }, 'PUT');
  put('applydesk_autopilot', { candidate_id: id, running: 1, daily_cap: 4, started_at: at, updated_by: 'olga@example.com', updated_at: at });
  for (const name of ROLES[id]) addRole(id, name);
}
// What the computers hand in for a role: the CV and the letter, each with its own bytes.
function addRole(id, name, { score = null, state = 'ready-to-apply' } = {}) {
    const person = CUSTOMERS[id], match = id + '-' + name, version = 'v-' + match, bytes = (kind) => Buffer.from(kind + ' of ' + match + ', ' + person.details.name + '\u0000\u00ff'.repeat(50));
    put('matches', { id: match, candidate_id: id, company: name[0].toUpperCase() + name.slice(1).replace('-', ' '), role: 'Analyst', location: 'Dublin', url: pageOf(name), notes: '', created_at: at });
    const word = person.only !== 'pdf', pdf = Buffer.concat([bytes('PDF CV'), Buffer.alloc(match === 'sunita-dunmarrow' ? 1.5e6 : 0, 7)]), docx = bytes('Word CV'), letter = bytes('letter');
    put('application_cv_versions', { id: version, candidate_id: id, match_id: match, filename: word ? 'cv.pdf' : person.cv, bytes: pdf.length, sha256: sha(pdf), created_at: at, ats_score: score, ats_kind: score && 'ats-hound', cover_letter_text: 'Dear team,\n\nI would like to work with you.\n\n' + person.details.name.trim(),
      ...(word ? { docx_key: 'candidate-cv-docx/' + version, docx_filename: person.cv, docx_sha256: sha(docx), docx_bytes: docx.length } : {}) });
    store.set('candidate-cvs/' + version, pdf); if (word) store.set('candidate-cv-docx/' + version, docx);
    papers[match] = { cv: { name: person.cv, sha: sha(word ? docx : pdf) }, letter: { name: 'Letter ' + person.first + '.' + (person.pdf ? 'pdf' : 'docx'), sha: sha(letter) } };
    const kind = person.pdf ? 'pdf' : 'docx';
    put('cv_papers', { version_id: version, candidate_id: id, [`letter_${kind}_name`]: 'Letter ' + person.first + '.' + kind, [`letter_${kind}_bytes`]: letter.length, [`letter_${kind}_sha256`]: sha(letter), updated_at: at });
    store.set('candidate-letters/' + version + '.' + kind, letter);
    sql.prepare('UPDATE matches SET review_cv_id = ?, decision = ? WHERE id = ?').run(version, state === 'ready-to-decide' ? 'pending' : 'approved', match);
    put('applydesk_queue', { match_id: match, candidate_id: id, state, route: 'company-portal', assignee_email: 'olga@example.com', state_at: at, updated_at: at });
    put('automation_state', { key: 'applydesk-open:' + match, value: 'olga@example.com', updated_at: at });
}
const hidden = store.get('candidate-cv-docx/v-' + LOST); store.delete('candidate-cv-docx/v-' + LOST);
const view = await openBrowser('real customers in the window', { worker, env, people });
if (!view) { console.log('Real customers in the window: skipped, there is no Chrome on this computer.'); employer.close(); process.exit(0); }

// ---------- The program, as a computer has it ----------
const folder = await mkdtemp(join(tmpdir(), 'gh-real-')), home = join(folder, 'home'), code = join(folder, 'code'), url = view.base('computer'), key = 'gha_' + 'k'.repeat(43), told = join(folder, 'told.txt'), went = join(folder, 'went.txt');
await writeFile(join(folder, 'app.zip'), packComputers().zip);
execFileSync(python, ['-m', 'zipfile', '-e', join(folder, 'app.zip'), code]);
const { line } = await call('olga', '/api/staff/computers/invites', { system: 'windows' }, 'POST', 201);
const joined = await call('computer', '/api/agent/join/' + line.match(/join\/([A-Za-z0-9_-]{43})\//)[1], { code: sha(key), label: 'Desk', app: 'v1' }, 'POST', 201);
await mkdir(home); await mkdir(join(folder, 'keys'));
await writeFile(join(home, 'state.json'), JSON.stringify({ url, name: joined.name }));
await writeFile(join(folder, 'keys', joined.name + '.env'), `GRADHARBOUR_URL=${url}\nGRADHARBOUR_AGENT_KEY=${key}\n`);
// The AI is played: it says what it is told to say here, and the program's own check decides whether a confirmed fact proves it. What it was given to read is written down.
await writeFile(join(folder, 'start.py'), `import json, os, pathlib, sys
sys.path[:0] = [sys.argv[1]]
import desk
SAYS = {"Have you used Python at work?": ("Yes", "Python"), "Which email marketing tools have you used?": ("Mailchimp", "Mailchimp"), "How many years have you worked in finance?": ("6", "Six years")}
desk.pc.keys = lambda: pathlib.Path(sys.argv[2])
desk.pc.python = lambda where=None, window=True: pathlib.Path(sys.executable)
desk.SOON = float(os.environ.get("SOON", desk.SOON))
def proven(self, d):
    with open(sys.argv[3], "a", encoding="utf-8") as f:
        f.write(json.dumps(d) + "\\n")
    text = ""
    for n, q in enumerate(d["questions"], 1):
        answer, word = SAYS.get(q["question"], ("Unknown", ""))
        proof = next((x for x in d["facts"].splitlines() if word and word in x), "")
        text += f"[{n}]\\nAnswer: {answer if proof else 'Unknown'}\\nProof: {proof}\\n"
    return self.program("form_answers.py", "check", stdin=json.dumps({**d, "text": text}), timeout=120)[1]
desk.Here.proven = proven
desk.webbrowser.open = lambda url: bool(pathlib.Path(sys.argv[4]).write_text(url, encoding="utf-8"))
sys.exit(desk.main(False, False))
`);
const open = (more = {}) => spawn(python, ['-X', 'utf8', join(folder, 'start.py'), join(code, 'gradharbour'), join(folder, 'keys'), told, went], { stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, NODE_OPTIONS: '', GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', ...more } });
let child = open(), over = new Promise((resolve) => { child.on('exit', resolve); });

try {
  const address = JSON.parse((await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()).value).url;
  const there = await view.open('computer', '/robots.txt', { width: 460, height: 900 });
  await there.ask('Page.navigate', { url: address });
  await there.sees('.person', 'Conor');
  const jobs = () => there.run(`applyjet.jobs().map((j) => ({ id: j.id, person: j.person, role: j.role, name: j.role.slice(j.person.length + 1), tab: j.tab, state: j.state, note: j.note, reason: j.reason, asks: j.asks, typed: [...j.typed.values()], steps: j.steps.map((s) => s.text) }))`);
  const job = async (id) => (await jobs()).find((item) => item.role === id);
  const inForm = (item, expression) => there.run(`(async () => { const { cdpClient, browserPage, browserEval } = await import('/engine.js'), { line } = await import('/work.js');
    const cdp = cdpClient(line(${JSON.stringify(item.person)})); try { return await browserEval(cdp, (await browserPage(cdp, ${JSON.stringify(item.tab)})).sessionId, ${JSON.stringify(expression)}); } finally { await cdp.close(); } })()`);
  // What the page complains about, without the two refusals that belong here: the CV that is missing, and the form of somebody who was switched off.
  const REFUSED = ['role=' + LOST + '&kind=cv', '/role?person=sunita&role=sunita-harrowgate'];
  const quiet = () => { assert.deepEqual(there.problems.filter((text) => !/robots/.test(text) && !(text.includes('409 (Conflict)') && REFUSED.some((one) => text.endsWith(one)))), []); return there.problems; };
  const refresh = async () => { await there.click('#refresh'); await wait(400); };
  const picture = async (page, name) => { if (process.env.PICTURES) { await mkdir(process.env.PICTURES, { recursive: true }); await writeFile(join(process.env.PICTURES, name + '.png'), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };
  step('open');

  // ---------- Only who is switched on ----------
  assert.deepEqual([await jobs(), await there.run(`document.getElementById('mode').hidden`)], [[], true], 'real customers, and no role while nobody is switched on');
  // Whoever wants to try it first has practice beside the customers: the same window with made-up ones, in a window of its own.
  await writeFile(join(home, 'start.pyw'), 'import pathlib, sys\npathlib.Path(__file__).with_name("began.txt").write_text(" ".join(sys.argv[1:]))\n');
  await picture(there, 'customers');
  await there.click('.people .row button', 'Open');
  await there.sees('#toast', 'Practice opens in a window of its own.');
  assert.equal(await until('the practice window', () => readFile(join(home, 'began.txt'), 'utf8')), 'window --practice');
  // No form yet: the window says what comes first, with a button to the place in Operations.
  const steps = () => there.run("[...document.querySelectorAll('.steps .row')].map((row) => [row.querySelector('b').innerText, row.dataset.done, row.querySelector('button')?.getAttribute('aria-label') || ''])");
  await there.click('.person', 'Conor'); await there.sees('.steps', 'What comes first');
  assert.deepEqual(await steps(), [['Facts for the CV', 'yes', ''], ['CVs', 'yes', ''], ['Approve the roles', 'yes', ''], ['Real forms', 'no', 'Real forms: open it in Operations']], 'in the order in which it happens');
  put('matches', { id: 'conor-x', candidate_id: 'conor', company: 'X', role: 'Analyst', location: 'Dublin', url: pageOf('x'), notes: '', created_at: at });
  put('applydesk_queue', { match_id: 'conor-x', candidate_id: 'conor', state: 'ready-to-decide', route: 'company-portal', assignee_email: 'olga@example.com', state_at: at, updated_at: at });
  sql.exec("UPDATE applydesk_queue SET state = 'ready-to-decide' WHERE match_id = 'conor-aldermoor'; UPDATE customer_facts SET draft_text = confirmed_text, draft_at = confirmed_at, confirmed_text = NULL, confirmed_at = NULL WHERE candidate_id = 'conor'");
  await there.run("window.dispatchEvent(new Event('focus'))"); // back from Operations: it looks again by itself
  await until('the steps that are left', async () => (await steps()).map(([, done]) => done).join() === 'no,yes,no,no');
  sql.prepare("UPDATE customer_facts SET draft_text = draft_text || ? WHERE candidate_id = 'conor'").run('- One more fact about the work at Example\n'.repeat(60));
  const card = await there.run("document.querySelector('.steps').innerText");
  assert.match(card, /1 CV written, 1 to come when the facts are confirmed/); assert.match(card, /1 role waits for Approve or Decline/);
  assert.deepEqual(await there.run("[...document.querySelectorAll('.steps button')].map((one) => one.classList.contains('main'))"), [true, false, false], 'one of them is next');
  await picture(there, 'first-steps');
  // Each button leads to the place in Operations where the next press is, and that press is on the screen. An admin decides; the switch is an owner's.
  const follow = async (who, step, where, press, name) => {
    await rm(went, { force: true });
    await there.click(`.steps button[aria-label="${step}: open it in Operations"]`);
    const address = new URL(await until('the address of ' + step, () => readFile(went, 'utf8')));
    const page = await view.open(who, address.pathname + address.hash, { width: 1536, height: 674 });
    const seen = () => page.run(`(() => { const one = [...document.querySelectorAll(${JSON.stringify(where)})].find((node) => node.innerText.trim() === ${JSON.stringify(press)} && node.checkVisibility()); if (!one || one.disabled) return false;
      const { left, top, width, height } = one.getBoundingClientRect(), over = document.elementFromPoint(left + width / 2, top + height / 2); return Boolean(over && one.contains(over)); })()`);
    await until(async () => press + ' at ' + address.hash + ': ' + (await page.run("(document.querySelector('dialog[open]') || document.querySelector('.s-view.is-active') || document.body).innerText")).slice(0, 700), seen, 15000);
    await picture(page, name);
    await page.sideways(async (size) => { await page.goto('/robots.txt'); await page.goto(address.pathname + address.hash); await until(press + ' on a ' + size, seen, 8000); await picture(page, name + '-' + size); });
    return page;
  };
  await (await follow('anna', 'Facts for the CV', '.cd-ws button', 'Confirm', 'open-facts')).close();
  const queue = await follow('anna', 'Approve the roles', '#apply-queue .aq-row button', 'Approve', 'open-roles');
  assert.deepEqual(await queue.run("[...document.querySelectorAll('.aq-row')].map((row) => [row.dataset.match, [...row.querySelectorAll('button')].some((one) => one.innerText === 'Confirm the facts')])"), [['conor-aldermoor', false], ['conor-x', true]], 'only this customer, first what can be decided');
  await queue.close();
  await (await follow('olga', 'Real forms', '.d-sheet button', 'Switch on', 'open-switch')).close();
  const admin = await view.open('anna', '/staff#control?settings=conor');
  await admin.sees('.d-sheet .es-head', 'Real forms in the ApplyJet window: off. Only an owner can switch them on.');
  await admin.close();
  sql.exec("DELETE FROM applydesk_queue WHERE match_id = 'conor-x'; DELETE FROM matches WHERE id = 'conor-x'; UPDATE applydesk_queue SET state = 'ready-to-apply' WHERE match_id = 'conor-aldermoor'; UPDATE customer_facts SET confirmed_text = draft_text, confirmed_at = draft_at, draft_text = NULL, draft_at = NULL WHERE candidate_id = 'conor'");
  await there.run("document.getElementById('back').click()");
  for (const id of ON) await call('olga', '/api/staff/applydesk/window', { customer: id, on: true }, 'PUT');
  await refresh();
  await until('the roles', async () => (await jobs()).length);
  assert.deepEqual((await jobs()).map((item) => item.role).toSorted(), ON.flatMap((id) => ROLES[id].map((name) => id + '-' + name)).toSorted(), 'the roles of these three and of nobody else');
  step('switched on');

  // News of the program draws the window again. A press that is going on right then still counts, however long somebody holds the button.
  // With a mouse, whose press and release are two things: a finger's tap comes all at once.
  const spot = await there.run(`(() => { const one = [...document.querySelectorAll('.person')].find((node) => node.innerText.includes(${JSON.stringify(CUSTOMERS[ON[0]].first)})); one.scrollIntoView({ block: 'center' });
    const { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2, button: 'left', clickCount: 1 }; })()`);
  await there.ask('Input.dispatchMouseEvent', { type: 'mousePressed', ...spot });
  await there.run("document.querySelectorAll('.person').forEach((one) => { one.dataset.before = 'yes'; }); window.dispatchEvent(new Event('focus'))");
  await wait(500);
  await there.ask('Input.dispatchMouseEvent', { type: 'mouseReleased', ...spot });
  await until('the customer whose button was held while news came in', () => there.run("document.body.classList.contains('in')"), 3000);
  await until('the news that came in meanwhile', () => there.run("!document.querySelector('.person[data-before]')"), 3000);
  await there.run("document.getElementById('back').click()");

  // ---------- All forms, three customers side by side ----------
  const press = async (id, button) => { await there.click('.person', CUSTOMERS[id].first); await there.click('#one button', button); await there.run(`document.getElementById('back').click()`); };
  for (const id of ON) await press(id, 'Start all');
  // Somebody of the team, in Operations and at the window: answers what is asked and types the code. Nothing else.
  const asked = { sean: [], maria: [], sunita: [] };
  const answers = async () => {
    for (const { id: customer, questions } of (await call('olga', '/api/staff/apply-queue/questions')).customers) {
      const list = questions.map((ask) => {
        const question = SAME[ask.question] ?? ask.question, said = ASKED[customer][question];
        asked[customer].push(question);
        assert.ok(said, customer + ' is asked what the saved details say: ' + JSON.stringify(ask));
        return { id: ask.id, answer: said, ...(ask.keep ? { keep: true } : {}) };
      });
      if (process.env.SAY) console.log(customer, JSON.stringify(questions.map(({ question, kind, options }, n) => [question, kind, options, list[n].answer])));
      await call('olga', '/api/staff/apply-queue/questions', { answers: list });
    }
  };
  const typed = new Set();
  await until(async () => 'all the forms. ' + (await jobs()).filter((item) => item.state !== 'ready').map((item) => [item.id, item.state, item.note, ...item.steps.slice(-3)].join(' | ')).join('\n'), async () => {
    const all = await jobs();
    for (const item of all) {
      if (item.role !== LOST) assert.notEqual(item.state, 'stop', item.id + ': ' + item.note);
      if (item.state === 'you' && item.reason === 'code') {
        if (typed.has(item.id)) continue;
        typed.add(item.id);
        await inForm(item, `(() => { const boxes = [...document.querySelectorAll('input')].filter((x) => x.offsetParent); boxes.forEach((x, n) => { x.value = '730164'[n]; x.dispatchEvent(new Event('input', { bubbles: true })); }); })()`);
      } else assert.notEqual(item.state, 'you', item.id + ': ' + item.note);
    }
    if (all.some((item) => item.state === 'ask')) await answers();
    return all.every((item) => item.state === (item.role === LOST ? 'stop' : 'ready'));
  });
  step('filled in');

  // ---------- A CV that is not there: the form stops and says so ----------
  const lost = await job(LOST), lostKey = 'candidate-cv-docx/v-' + LOST;
  assert.match(lost.note, /^The CV did not arrive/, lost.note);
  assert.equal((await inForm(lost, 'window.filled()')).cv, '', 'and nothing else is handed to the employer as the CV');
  await there.click('.person', 'María'); await picture(there, 'no-cv'); await there.run(`document.getElementById('back').click()`);
  store.set(lostKey, hidden);
  await press('maria', 'Go on with 1');
  // Answered at the computer this time, not in Operations.
  await until('the question at the computer', async () => (await job(LOST)).state === 'ask');
  await there.run(`applyjet.answer(applyjet.jobs().find((one) => one.id === ${JSON.stringify(lost.id)}), { 'How many years have you worked in finance?': '0' })`);
  await until('the last form', async () => (await job(LOST)).state === 'ready');
  await until('the answer in Operations', () => one("SELECT answer FROM form_questions WHERE match_id = ? AND question LIKE 'How many years%'", LOST)?.answer === '0');
  assert.equal(one("SELECT keep, answered_by AS by FROM form_questions WHERE match_id = ? AND question LIKE 'How many years%'", LOST).by, 'olga@example.com');
  step('the CV that was missing');
  const filled = Object.fromEntries(await Promise.all((await jobs()).map(async (item) => [item.role, await inForm(item, 'window.filled()')])));
  if (process.env.SAY) for (const [id, all] of Object.entries(filled)) console.log(id, JSON.stringify(all));
  // ---------- Every box, every question ----------
  for (const [id, all] of Object.entries(filled)) assert.deepEqual(all, { ...FORM[id], ...('cv' in all ? { cv: papers[id].cv.name } : {}) }, 'the form ' + id);
  assert.deepEqual(Object.keys(filled).toSorted(), Object.keys(FORM).toSorted());
  for (const id of ON) assert.deepEqual(asked[id].toSorted(), Object.keys(ASKED[id]).toSorted(), id + ': everything once, and nothing that is known');
  // The AI read the confirmed facts of the customer whose form it was, and not one word about anybody else, nor how to reach them.
  const read = (await readFile(told, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(read.length >= 4);
  for (const paper of read) {
    const id = Object.keys(CUSTOMERS).find((one) => paper.facts.includes(CUSTOMERS[one].facts.trim().slice(0, 60))), text = JSON.stringify(paper);
    assert.ok(ON.includes(id), 'whose facts: ' + text.slice(0, 200));
    for (const [other, person] of Object.entries(CUSTOMERS)) { if (other !== id) for (const word of [person.first, person.email]) assert.ok(!text.includes(word), id + ': the AI read ' + word); assert.ok(!/example\.com|000 000\d/.test(text), 'an address or a number: ' + text.slice(0, 300)); }
  }
  // Nothing has left yet, and Operations knows how it stands.
  assert.deepEqual([got, rows('SELECT id FROM applications')], [[], []], 'nobody pressed Submit');
  assert.deepEqual(rows("SELECT DISTINCT state, taken_by AS by FROM applydesk_queue WHERE candidate_id <> 'conor'"), [{ state: 'ready-to-apply', by: 'olga@example.com' }]);
  assert.deepEqual((await call('olga', '/api/staff/apply-queue/questions')).customers, []);

  // ---------- A person presses Submit, in the customer's own Chrome ----------
  const LEFT = ['sean-isleworth', 'sunita-harrowgate'], send = (item) => inForm(item, "[...document.querySelectorAll('[type=submit], button.go')].filter((one) => one.checkVisibility()).at(-1).click()");
  const sent = (await jobs()).filter((item) => !LEFT.includes(item.role));
  for (const item of sent) await send(item);
  await until(async () => 'everything sent. ' + (await jobs()).filter((item) => item.state !== 'sent').map((item) => [item.role, item.state, item.note].join(' | ')).join('\n'), async () => { const now = await jobs(); return sent.every(({ role }) => now.find((item) => item.role === role).state === 'sent'); });
  step('sent');
  // Each employer got one application, with the right values and with the very bytes of this customer's CV and letter for this role.
  assert.equal(got.length, sent.length);
  for (const { role, person, name } of sent) {
    const mine = got.filter((one) => one.name === name && one.fields.email === (CUSTOMERS[person].jobs || CUSTOMERS[person].email));
    assert.equal(mine.length, 1, role + ' came once');
    assert.deepEqual([mine[0].filled, mine[0].files], [filled[role], { cv: papers[role].cv, ...(FORM[role].letter ? { letter: papers[role].letter } : {}) }], role);
  }
  assert.equal(got.find((one) => one.name === 'calder-finch').fields.full, 'Sunita');
  // And it is stored: the application with the CV that went out, the role done, nothing left that waits for anybody.
  await until('Operations knows', () => rows('SELECT id FROM applications').length === sent.length);
  assert.deepEqual(rows('SELECT match_id AS role, cv_version_id AS cv FROM applications ORDER BY match_id'), sent.map(({ role }) => ({ role, cv: 'v-' + role })).toSorted((a, b) => (a.role < b.role ? -1 : 1)));
  assert.deepEqual(rows("SELECT match_id AS role, state FROM applydesk_queue WHERE state <> 'applied' ORDER BY match_id"), [{ role: 'conor-aldermoor', state: 'ready-to-apply' }, ...LEFT.map((role) => ({ role, state: 'ready-to-apply' }))]);
  assert.deepEqual(rows("SELECT DISTINCT note FROM applydesk_queue WHERE state = 'applied'"), [{ note: 'The employer’s page confirmed it' }], 'the customer reads this: nobody of the team in it');
  assert.deepEqual(rows("SELECT id FROM staff_tasks WHERE status <> 'done' AND id IN (SELECT task_id FROM applydesk_queue WHERE state = 'applied')"), []);
  if (process.env.SAY) console.log('mails', mails.map((mail) => JSON.stringify([mail.to, mail.subject])).join('\n'));

  // ---------- Switched off while a form stands there ----------
  await call('olga', '/api/staff/applydesk/window', { customer: 'sunita', on: false }, 'PUT');
  await until('the window says so', async () => { const off = await job('sunita-harrowgate'); return off.state === 'stop' && off.note === 'Real forms are not switched on for this customer.'; });
  await there.click('.person', 'Sunita');
  assert.ok(!(await there.run("document.getElementById('one').innerText")).includes('I press Submit'), 'nobody is told to send it');
  await picture(there, 'switched-off'); await there.run(`document.getElementById('back').click()`);
  await wait(2500);
  assert.equal((await job('sunita-harrowgate')).steps.filter((text) => /^Operations:/.test(text)).length, 1, 'said once');
  assert.equal(one("SELECT state FROM window_forms WHERE match_id = 'sunita-harrowgate'").state, 'stop');
  assert.equal((await job('sean-isleworth')).state, 'ready', 'the forms of the others go on');
  await press('sunita', 'Go on with 1');
  await until('it is refused', async () => { const off = await job('sunita-harrowgate'); return off.state === 'stop' && off.steps.length > 1 && off; });
  // Somebody sends it all the same, in the page that still stands there: it is written down, or it would be sent a second time.
  await send(await job('sunita-harrowgate'));
  await until('that it was sent', () => one("SELECT state FROM applydesk_queue WHERE match_id = 'sunita-harrowgate'").state === 'applied');
  step('switched off');

  // ---------- The next day: the program is opened again and a new role is there ----------
  for (const one of REFUSED) assert.ok(quiet().some((text) => text.endsWith(one)), 'refused by GradHarbour: ' + one);
  child.stdin.end(); await Promise.race([over, wait(30000)]);
  addRole('maria', 'calder-finch');
  child = open({ SOON: '1' }); over = new Promise((resolve) => { child.on('exit', resolve); });
  await there.ask('Page.navigate', { url: JSON.parse((await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()).value).url });
  await there.sees('.person', 'Seán');
  there.problems.length = 0; // the old page lost its program: that is no fault
  await until('the roles that are left', async () => (await jobs()).length);
  assert.deepEqual((await jobs()).map((item) => item.role).toSorted(), ['maria-calder-finch', 'sean-isleworth'], 'nothing that was sent, nobody who was switched off');
  await press('maria', 'Go on with 1'); await press('sean', 'Go on with 1');
  await until(async () => 'both forms ' + JSON.stringify(await jobs()), async () => (await jobs()).every((item) => { assert.ok(!['ask', 'you', 'stop'].includes(item.state), item.role + ' asks again: ' + JSON.stringify([item.note, item.asks])); return item.state === 'ready'; }));
  assert.deepEqual(await inForm(await job('maria-calder-finch'), 'window.filled()'), { right: 'Yes', without: 'No', python: 'No', adult: 'Yes', move: 'No' }, 'what was answered yesterday is known');
  assert.deepEqual(await inForm(await job('sean-isleworth'), 'window.filled()'), filled['sean-isleworth']);
  step('opened again');

  // ---------- Somebody approves a role in Operations: its form begins by itself, and nobody touches this computer ----------
  addRole('sean', 'calder-finch', { score: 92, state: 'ready-to-decide' }); addRole('sean', 'harrowgate', { score: 84, state: 'ready-to-decide' });
  const decide = (role, status) => call('anna', `/api/staff/apply-queue/${role}/decide`, { decision: 'approve' }, 'POST', status);
  assert.equal((await decide('sean-harrowgate', 409)).error, 'This CV scores 84 on ATS Hound. Nothing goes to an employer under 85. Ask for a better CV first.');
  await wait(2500);
  assert.equal(await job('sean-calder-finch'), undefined, 'not before it is approved');
  assert.equal((await decide('sean-calder-finch', 200)).item.fills, 'on');
  await until(async () => 'the form that begins by itself ' + JSON.stringify(await job('sean-calder-finch')), async () => (await job('sean-calder-finch'))?.state === 'ready');
  assert.equal((await job('sean-calder-finch')).steps[0], 'Begins by itself, because the role was approved');
  assert.deepEqual(await inForm(await job('sean-calder-finch'), 'window.filled()'), { right: 'Yes', without: 'Yes', python: 'Yes', adult: 'Yes', move: 'Yes' });
  assert.equal(await job('sean-harrowgate'), undefined);
  await until('Operations sees it', () => one("SELECT state FROM window_forms WHERE match_id = 'sean-calder-finch'")?.state === 'ready');
  await there.click('.person', 'Seán'); await picture(there, 'by-itself'); await there.run(`document.getElementById('back').click()`);
  // The employer took the job away meanwhile: the person reads that, and nothing is typed.
  addRole('sean', 'gone', { score: 91, state: 'ready-to-decide' });
  await decide('sean-gone', 200);
  await until(async () => 'the job that is gone ' + JSON.stringify(await job('sean-gone')), async () => (await job('sean-gone'))?.state === 'you');
  assert.equal((await job('sean-gone')).note, "The employer's page says that this job is gone");
  assert.deepEqual((await job('sean-gone')).typed, []);
  step('by itself');
  assert.equal(got.length, sent.length + 1, 'and nothing went out by itself');
  assert.deepEqual(strangers, [], 'nothing went to anybody else');
  quiet();
} finally {
  child.stdin.end();
  await Promise.race([over, wait(30000)]);
  child.kill();
  employer.close(); employer.closeAllConnections();
  await view.close();
  for (let n = 0; n < 10; n += 1) { try { await rm(folder, { recursive: true, force: true }); break; } catch { await wait(500); } }
}
console.log('Real customers in the ApplyJet window passed.');
