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

// The ApplyJet app on a computer with real customers, not with practice: the packed program as a computer has it, linked to the website, a Chrome for each customer, and employers that
// write down everything they get. The customers are made up, their details are as people type them: accents, one name or four, a phone number with and without the country, an
// address for applications, a Word CV. They come into the database the way they do in use, through Details, the team's page for the facts and the switch of an owner. Looked at:
// only who is switched on, every box and every file of every form, nothing of anybody else, questions to Operations and back, Submit by a person, and what is stored then. Everything goes
// through the rooms of the app. There is room for four open forms: each customer has a turn, trouble in one form stops that one alone, and what is pressed on another device counts here too.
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
const ROLES = { sean: ['kestrel-bay', 'aldermoor', 'brindlewick', 'dunmarrow', 'glenhaven', 'isleworth'], maria: ['aldermoor', 'glenhaven', 'juniper-lane', 'fennimore', 'dunmarrow'], sunita: ['brindlewick', 'oakhollow', 'calder-finch', 'dunmarrow', 'harrowgate'], conor: ['aldermoor'] };
const ON = ['sean', 'maria', 'sunita'], LOST = 'maria-dunmarrow', MIXED = 'sunita-oakhollow'; // LOST: its CV is not there when its form begins. MIXED: somebody else is signed in at this employer
// What stands in each form when it is done: what the customer gave, and what somebody of the team said where nobody can know it.
const NAME = (id) => ({ first: CUSTOMERS[id].first, last: CUSTOMERS[id].last || 'Devi' }), WHY = 'Your team builds things that I use.';
const FORM = {
  'sean-aldermoor': { ...NAME('sean'), email: 'sean.jobs@example.com', dial: 'Ireland +353', phone: '085 000 0001', town: 'Dublin, County Dublin, Ireland', right: 'Yes', sponsor: 'No', python: 'Yes', heard: 'Company website', gender: 'Decline To Self Identify', letter: 'Letter Seán.docx' },
  'sean-brindlewick': { full: 'Seán Ó Súilleabháin', email: 'sean.jobs@example.com', phone: '085 000 0001', company: 'Quillstone & Sons Ltd.', linkedin: 'https://www.linkedin.com/in/sean-o-suilleabhain-demo', notice: 'month', why: WHY, consent: true },
  'sean-dunmarrow': { ...NAME('sean'), email: 'sean.jobs@example.com', phone: '085 000 0001', title: 'Data Assistant', years: '0', education: 'Bachelor degree', start: soon, pay: '42000', licence: 'y' },
  'sean-glenhaven': { ...NAME('sean'), email: 'sean.jobs@example.com', phone: '085 000 0001', country: 'Ireland', post: 'D02 X285', school: "St. Fictional's College, Dublin", degree: "Bachelor's", subject: 'Business & Law', year: '2021', pay: '€40,000 - €50,000' },
  'sean-kestrel-bay': { full: 'Seán Ó Súilleabháin', email: 'sean.jobs@example.com' },
  'sean-isleworth': { ...NAME('sean'), email: 'sean.jobs@example.com', phone: '085 000 0001', right: 'Yes', sponsor: 'No, I do not', pay: '36000', notice: '1 month' },
  'maria-aldermoor': { ...NAME('maria'), email: 'maria@example.com', dial: 'Ireland +353', phone: '+353 85 000 0002', town: 'Cork, Ireland', right: 'Yes', sponsor: 'Yes', python: 'No', heard: 'Company website', gender: 'Decline To Self Identify', letter: 'Letter María.pdf' },
  'maria-dunmarrow': { ...NAME('maria'), email: 'maria@example.com', phone: '+353 85 000 0002', title: '', years: '0', education: 'Master degree', start: soon, pay: '38500', licence: 'n' },
  'maria-fennimore': { ...NAME('maria'), email: 'maria@example.com', right: 'Yes', visa: 'Stamp 1G', adult: 'Yes', heard: 'Job posting' },
  'maria-glenhaven': { ...NAME('maria'), email: 'maria@example.com', phone: '+353 85 000 0002', country: 'Ireland', post: 'T12 X000', school: 'Universidad Inventada de Sevilla', degree: "Master's", subject: 'Marketing', year: '2023', pay: '€30,000 - €40,000' },
  'maria-juniper-lane': { full: 'María José García-Márquez de la Cruz', email: 'maria@example.com', again: 'maria@example.com', trap: '', promo: '', post: 'T12 X000', tools: 'Mailchimp', english: 'Advanced', licence: 'No', car: '' },
  'sunita-brindlewick': { full: 'Sunita', email: 'sunita@example.com', phone: '+353 85 000 0003', company: '', linkedin: '', notice: 'none', why: WHY, consent: true },
  'sunita-calder-finch': { right: 'Yes', without: 'Yes', python: 'No', adult: 'Yes', move: 'Yes' },
  'sunita-dunmarrow': { ...NAME('sunita'), email: 'sunita@example.com', phone: '+353 85 000 0003', title: '', years: '6', education: 'Doctorate', start: soon, pay: '61000', licence: 'n' },
  'sunita-oakhollow': { full: 'Sunita', email: 'sunita@example.com' },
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
const READ = 'You write clear reports for our team in Dublin every week. '.repeat(10).trim();
const employer = createServer(async (ask, answer) => {
  const name = (ask.headers.host || '').split('.')[0], path = ask.url.split('?')[0], html = { 'content-type': 'text/html; charset=utf-8' };
  const shape = { 'calder-two': 'calder-finch', 'quiet-hill': 'calder-finch' }[name] || name; // two more employers with a form of the same shape: one says thank you, one does not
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
  // An advert that answers only a real browser, and a page that asks for a log-in instead.
  if (name === 'reedmoor') return /Chrome/.test(ask.headers['user-agent'] || '') ? answer.writeHead(200, html).end('<!doctype html><title>Jobs</title><main><h1>Analyst</h1><p>' + READ + '</p></main>') : answer.writeHead(403).end();
  if (name === 'lockwick') return answer.writeHead(200, html).end('<!doctype html><title>Jobs</title><p>Please sign in to view this job.</p><input type="password">');
  const file = (path === '/job' && pages.find((one) => one.slice(3) === shape + '-advert.html')) || pages.find((one) => one.slice(3) === shape + '.html');
  if (name === 'gone') return answer.writeHead(200, html).end('<!doctype html><title>Careers</title><h1>This position has been filled</h1><p>Have a look at our other jobs.</p>');
  // An employer with accounts, where somebody else is signed in: their address stands in the form and can not be changed there.
  if (name === 'oakhollow') return answer.writeHead(200, html).end(`<!doctype html><title>Oakhollow</title><h1>Analyst at Oakhollow</h1><p id="who">Signed in as somebody@example.net <button type="button" id="out">Sign out</button></p>
    <form method="post" action="/submitted" enctype="multipart/form-data"><p><label>Full name * <input name="full" required></label></p><p><label>Email * <input name="email" type="email" required readonly value="somebody@example.net"></label></p><p><label>CV * <input name="cv" type="file" required></label></p>
    <button type="submit">Submit application</button></form><script>window.filled = () => Object.fromEntries([...document.querySelectorAll('input')].map((one) => [one.name, one.type === 'file' ? one.files[0]?.name || '' : one.value]));
    document.getElementById('out').onclick = () => { document.getElementById('who').remove(); const box = document.querySelector('[name=email]'); box.readOnly = false; box.value = ''; };
    addEventListener('formdata', (event) => event.formData.append('all-of-it', JSON.stringify(filled())));</script>`);
  if (!file) return answer.writeHead(404).end();
  // The files come too, and with them what the lists and buttons of the page hold.
  return answer.writeHead(200, html).end((await readFile(new URL(file, FORMS), 'utf8')).replace('method="post"', 'method="post" enctype="multipart/form-data"').replace("fetch('/submitted', { method: 'POST' })", 'sendAll()')
    + `<script>addEventListener("formdata", (event) => event.formData.append("all-of-it", JSON.stringify(filled())));
      // One of them has no form at all: a script sends the boxes, and the same page says thank you.
      async function sendAll() { const all = new FormData(); for (const box of document.querySelectorAll("input[name]")) all.append(box.name, box.type === "file" ? box.files[0] || "" : box.value); all.append("all-of-it", JSON.stringify(filled()));
        await fetch("/submitted", { method: "POST", body: all }); document.querySelector("main").innerHTML = ${JSON.stringify(name === 'quiet-hill' ? '<h1>Our offices</h1>' : '<h1>Thank you for applying</h1><p>Your application was received.</p>')}; }</script>`);
});
await new Promise((resolve) => { employer.listen(0, '127.0.0.1', resolve); });
const pageOf = (name) => `http://${name}.localhost:${employer.address().port}/job`;

// ---------- They come in as they do in use ----------
await call('olga', '/api/account', {});
put('booking_access', { email: 'anna@example.com', enabled: 1, role: 'admin', access: '', updated_at: new Date().toISOString() });
const papers = {}, at = new Date(Date.now() - 60000).toISOString(), today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
let turn = 0; // whose role was ready first comes first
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
function addRole(id, name, { score = 90, state = 'ready-to-apply' } = {}) {
    // Every change on the site leaves a line, and by that line an open window hears that something is new.
    put('staff_activity', { actor_kind: 'staff', actor_id: 'anna', actor_email: 'anna@example.com', action: 'Tailored CV added', subject_id: id + '-' + name, candidate_id: id, occurred_at: new Date().toISOString() });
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
    put('applydesk_queue', { match_id: match, candidate_id: id, state, route: 'company-portal', assignee_email: 'olga@example.com', state_at: new Date(Date.parse(at) + 1000 * ++turn).toISOString(), updated_at: at });
    put('automation_state', { key: 'applydesk-open:' + match, value: 'olga@example.com', updated_at: at });
}
const hidden = store.get('candidate-cv-docx/v-' + LOST); store.delete('candidate-cv-docx/v-' + LOST);
// Once GradHarbour hands out the papers of somebody else, to see that the program takes none of them.
let swapped = null;
const site = { ...worker, async fetch(ask, ...more) {
  const answer = await worker.fetch(ask, ...more);
  return swapped && new URL(ask.url).pathname === `/api/agent/window/roles/${swapped.role}/open` ? Response.json({ ...(await answer.json()), whose: swapped.whose }) : answer;
} };
const view = await openBrowser('real customers in the window', { worker: site, env, people });
if (!view) { console.log('Real customers in the window: skipped, there is no Chrome on this computer.'); employer.close(); process.exit(0); }

// ---------- The program, as a computer has it ----------
const folder = await mkdtemp(join(tmpdir(), 'gh-real-')), home = join(folder, 'home'), code = join(folder, 'code'), url = view.base('computer'), key = 'gha_' + 'k'.repeat(43), told = join(folder, 'told.txt'), went = join(folder, 'went.txt'), began = join(home, 'began.txt');
await writeFile(join(folder, 'app.zip'), packComputers().zip);
execFileSync(python, ['-m', 'zipfile', '-e', join(folder, 'app.zip'), code]);
const { line } = await call('olga', '/api/staff/computers/invites', { system: 'windows' }, 'POST', 201);
const joined = await call('computer', '/api/agent/join/' + line.match(/join\/([A-Za-z0-9_-]{43})\//)[1], { code: sha(key), label: 'Desk', app: 'v1' }, 'POST', 201);
await mkdir(home); await mkdir(join(folder, 'keys'));
// What the program would start on this computer, as start.pyw does: it is written down, and nothing starts.
await writeFile(join(home, 'start.pyw'), 'import pathlib, sys\nwith open(pathlib.Path(__file__).with_name("began.txt"), "a", encoding="utf-8") as f:\n    f.write(" ".join(sys.argv[1:]) + "\\n")\n');
await writeFile(join(home, 'state.json'), JSON.stringify({ url, name: joined.name }));
await writeFile(join(folder, 'keys', joined.name + '.env'), `GRADHARBOUR_URL=${url}\nGRADHARBOUR_AGENT_KEY=${key}\n`);
// The AI is played: it says what it is told to say here, and the program's own check decides whether a confirmed fact proves it. What it was given to read is written down.
await writeFile(join(folder, 'start.py'), `import json, pathlib, sys
sys.path[:0] = [sys.argv[1]]
import desk
SAYS = {"Have you used Python at work?": ("Yes", "Python"), "Which email marketing tools have you used?": ("Mailchimp", "Mailchimp"), "How many years have you worked in finance?": ("6", "Six years")}
desk.pc.keys = lambda: pathlib.Path(sys.argv[2])
desk.pc.python = lambda where=None, window=True: pathlib.Path(sys.executable)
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
desk.pilot.Pilot.steps = lambda self, *page: {"none": "Nobody is logged in to an AI here"}
desk.webbrowser.open = lambda url: bool(pathlib.Path(sys.argv[4]).write_text(url, encoding="utf-8"))
sys.exit(desk.main(False, False))
`);
const open = () => spawn(python, ['-X', 'utf8', join(folder, 'start.py'), join(code, 'gradharbour'), join(folder, 'keys'), told, went], { stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, NODE_OPTIONS: '', GRADHARBOUR_HOME: home, GRADHARBOUR_HEADLESS: '1', GRADHARBOUR_MOST: '4', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' } });
let child = open(), over = new Promise((resolve) => { child.on('exit', resolve); }), shown = null;

try {
  const address = JSON.parse((await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()).value).url;
  const there = await view.open('computer', '/robots.txt', { width: 1536, height: 780, phone: false });
  await there.ask('Page.navigate', { url: address });
  const named = (label) => `[aria-label="${label}"]`, tile = (id) => `.strip [data-customer="${id}"]`, card = (room, role) => `[data-room="${room}"] [data-job="${role}"]`;
  await there.sees(tile('conor'), 'Conor');
  // A hand moves between two presses, and the rooms count on it: when another job came under a pointer at rest, a press in the same half second does not count. Nor does one in the first half second of the page.
  shown = there;
  const press_ = there.click; there.click = async (css, text) => { await there.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }); await press_(css, text); if (/strip|goal/.test(css)) await wait(120); }; // the row of customers is drawn anew a moment after a press in it, and its buttons move: a hand is slower than that
  await there.until('performance.now() > 600');
  const jobs = () => there.run(`applyjet.jobs().map((j) => ({ id: j.id, person: j.person, role: j.role, name: j.role.slice(j.person.length + 1), tab: j.tab, state: j.state, held: Boolean(j.held), note: j.note, help: j.help, reason: j.reason, asks: j.asks, typed: [...j.typed.values()], steps: j.steps.map((s) => s.text), at: j.steps.map((s) => s.at.getTime()) }))`);
  const job = async (id) => (await jobs()).find((item) => item.role === id), story = (item) => (item ? [item.role, item.state, item.note, ...item.steps.slice(-3)].join(' | ') : 'not there');
  const becomes = (role, state) => until(async () => role + ': ' + state + '. ' + story(await job(role)), async () => { const now = await job(role); return now?.state === state && now; });
  const inTab = (item, work) => there.run(`(async () => { const { cdpClient, browserPage, browserEval } = await import('/engine.js'), { line } = await import('/work.js');
    const cdp = cdpClient(line(${JSON.stringify(item.person)})); try { const { sessionId } = await browserPage(cdp, ${JSON.stringify(item.tab)}); ${work} } finally { await cdp.close(); } })()`);
  const inForm = (item, expression) => inTab(item, `return await browserEval(cdp, sessionId, ${JSON.stringify(expression)});`);
  // A real press in the page of a form, as a person's: the box that asks whether somebody is human counts no other.
  const pressIn = (item, css) => inTab(item, `const spot = await browserEval(cdp, sessionId, ${JSON.stringify(`(() => { const one = document.querySelector(${JSON.stringify(css)}); one.scrollIntoView({ block: 'center' }); const { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })()`)});
    for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 }, sessionId);`);
  // What the page complains about, without the refusals that belong here: the CV that is missing, somebody who was switched off, papers of somebody else, an advert that nobody has read,
  // and the code from an email while nobody has switched on that the app signs in by itself: then a person types it.
  const REFUSED = ['role=' + LOST + '&kind=cv', '/role?person=sunita&role=sunita-harrowgate', '/code'];
  const quiet = () => { assert.deepEqual(there.problems.filter((text) => !/robots/.test(text) && !(/ 40[49] \(/.test(text) && REFUSED.some((one) => text.endsWith(one))) && !/404 .*advert$/.test(text) && !/424 .*role=maria-everleigh$/.test(text) && !/409 .*\/send$/.test(text)), []); return there.problems; };
  const picture = async (page, name) => { if (process.env.PICTURES) { await mkdir(process.env.PICTURES, { recursive: true }); await writeFile(join(process.env.PICTURES, name + '.png'), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };
  const toasted = (words) => there.sees('#app-toast', words), rooms = () => there.click('.views button', 'Rooms'), look = () => there.run("for (const name of ['focus', 'online']) window.dispatchEvent(new Event(name))"), launched = async () => (existsSync(began) ? (await readFile(began, 'utf8')).split(/\r?\n/).filter(Boolean) : []);
  step('open');

  // ---------- Only who is switched on ----------
  assert.deepEqual([await jobs(), await there.run(`/Practice/.test(document.querySelector('header.top').innerText)`)], [[], false], 'real customers, and no form while nobody is switched on');
  assert.deepEqual(await launched(), [], 'opening the app starts nothing');
  await picture(there, 'real-rooms');
  // Whoever wants to try it first has practice beside the customers: the same app with made-up ones, in a window of its own.
  await there.click('header.top ' + named('More')); await there.click('dialog[open] ' + named('Open Practice')); await toasted('Practice opens in a window of its own.');
  assert.deepEqual(await until('the practice window', async () => { const words = await launched(); return words.length && words; }), ['window --practice']);
  // What comes first for a customer stands in the rooms, in the order in which it happens, and the press for it is right there: the facts, the CV, Approve, the real forms.
  put('matches', { id: 'conor-x', candidate_id: 'conor', company: 'X', role: 'Analyst', location: 'Dublin', url: pageOf('x'), notes: '', created_at: at });
  put('applydesk_queue', { match_id: 'conor-x', candidate_id: 'conor', state: 'ready-to-decide', route: 'company-portal', assignee_email: 'olga@example.com', state_at: at, updated_at: at });
  sql.exec("UPDATE applydesk_queue SET state = 'ready-to-decide' WHERE match_id = 'conor-aldermoor'; UPDATE matches SET decision = 'pending' WHERE id = 'conor-aldermoor'; UPDATE customer_facts SET draft_text = confirmed_text, draft_at = confirmed_at, confirmed_text = NULL, confirmed_at = NULL WHERE candidate_id = 'conor'");
  await look(); // back from Operations: it looks again by itself
  await there.click(tile('conor') + ' button.open');
  await there.sees(tile('conor') + ' .btn.main', 'Confirm the facts'); await there.sees(card('found', 'conor-x'), 'Waits for confirmed facts'); await there.sees(card('cv', 'conor-aldermoor') + ' button', 'Approve');
  assert.equal(await there.run(`document.querySelectorAll('${tile('conor')} .btn.main').length`), 1, 'one of them is next');
  await picture(there, 'real-first');
  await there.click(tile('conor') + ' .btn.main'); await there.click('#facts button', 'Confirm'); await toasted('Confirmed.');
  assert.match(one("SELECT confirmed_text AS text FROM customer_facts WHERE candidate_id = 'conor'").text, /Works at Example/);
  await rooms(); await there.gone(tile('conor') + ' .btn.main'); await there.sees(card('found', 'conor-x'), 'Its CV comes next');
  await there.click(card('cv', 'conor-aldermoor') + ' button', 'Approve'); await there.sees(card('apply', 'conor-aldermoor'), 'Real forms are off'); await there.sees(card('apply', 'conor-aldermoor') + ' button', 'Switch on');
  assert.deepEqual([one("SELECT state FROM applydesk_queue WHERE match_id = 'conor-aldermoor'").state, await jobs()], ['ready-to-apply', []], 'approved, and still nothing opens');
  // An admin decides; the switch is an owner's.
  const admin = await view.open('anna', '/staff#control?settings=conor');
  await admin.sees('.d-sheet .es-head', 'Real forms in the ApplyJet window: off. Only an owner can switch them on.'); await admin.close();
  // What stays in Operations is one press away, at the right place.
  const follow = async (press, hash, words) => {
    await rm(went, { force: true }); await press();
    const place = new URL(await until('the address of ' + hash, () => readFile(went, 'utf8')));
    assert.equal(place.pathname + place.hash, '/staff#' + hash);
    const page = await view.open('olga', place.pathname + place.hash, { width: 1536, height: 780 }); await page.sees('.s-view.is-active, dialog[open]', words); await page.close();
  };
  await follow(async () => { await there.click('header.top ' + named('More')); await there.click('dialog[open] ' + named('Open Computers')); }, 'computers', 'Desk');
  await there.click('.views button', 'Customers'); await there.click('.who button.open[aria-label^="Open Conor"]'); await there.click('#person [role=tab]', 'CV');
  await follow(() => there.click('#cvs ' + named('Change the CV template')), 'customers?customer=conor&tab=resume', 'Conor');
  sql.exec("DELETE FROM applydesk_queue WHERE match_id = 'conor-x'; DELETE FROM matches WHERE id = 'conor-x'");
  step('what comes first');

  // The computer is paused in Operations, or on a phone: the app says so by itself. So the three below are switched on first, and then begin together.
  const works = (how) => call('olga', '/api/staff/computers/' + joined.name, { works: how }, 'PATCH');
  let since = Date.now();
  await works('paused'); await there.sees('header.top .doing', 'Paused in Operations'); step('a pause from elsewhere is here after ' + ((Date.now() - since) / 1000).toFixed(1) + ' s'); assert.ok(Date.now() - since < 12000);
  // An owner switches three of them on, at each of the three places where that can be done.
  await rooms(); await there.click(tile('sean') + ' button.open'); await there.click(tile('sean') + ' .switch[aria-label^="Real forms for"]'); await toasted('Real forms are on for Seán. You press Submit.');
  await there.click('.strip .all button.open'); await there.click('.strip ' + named('Goals and rules')); await there.click('dialog[open] [data-customer="maria"] .switch[aria-label^="Real forms for"]'); await toasted('Real forms are on for María. You press Submit.'); await there.click('dialog[open] header ' + named('Close'));
  await there.click('.views button', 'Customers'); await there.click('.who button.open[aria-label^="Open Sunita"]'); await there.click('#person [role=tab]', 'Jobs'); await there.click('.switch[aria-label^="Fill in real forms for Sunita"]'); await there.click('dialog[open] button', 'Switch it on'); await there.gone('dialog[open]');
  await rooms();
  const wanted = ON.flatMap((id) => ROLES[id].map((name) => id + '-' + name)).toSorted();
  await until(async () => 'the forms of these three and of nobody else: ' + (await jobs()).map((item) => item.role), async () => (await jobs()).map((item) => item.role).toSorted().join() === wanted.join());
  await wait(1500); assert.deepEqual((await jobs()).filter((item) => item.tab || !['new', 'queue'].includes(item.state)).map(story), [], 'nothing begins while the computer is paused');
  step('switched on');

  // ---------- All forms, three customers side by side ----------
  // Looked at all the time: how many forms stand open, and in which order their pages opened.
  await there.run(`globalThis.seen = { most: 0, order: [], shut: [] }; setInterval(() => { const all = applyjet.jobs(), open = all.filter((j) => j.running || (j.tab && ['queue', 'ask', 'you', 'ready'].includes(j.state)));
    seen.most = Math.max(seen.most, open.length); for (const j of all) { if (j.tab && !seen.order.includes(j.role)) seen.order.push(j.role); if (j.state === 'ask' && !j.tab && !seen.shut.includes(j.role)) seen.shut.push(j.role); } }, 40); 0`);
  since = Date.now(); await works('auto');
  await until('the first form', async () => (await there.run('seen.order')).length); step('and it goes on after ' + ((Date.now() - since) / 1000).toFixed(1) + ' s');
  // News draws the page again. A press that is going on right then still counts, however long somebody holds the button.
  const spot = await there.run(`(() => { const { left, top, width, height } = document.querySelector('${tile('sean')} button.open').getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2, button: 'left', clickCount: 1 }; })()`);
  await there.ask('Input.dispatchMouseEvent', { type: 'mousePressed', ...spot });
  sql.exec("UPDATE applydesk_autopilot SET running = 0, version = version + 1 WHERE candidate_id = 'conor'"); await look(); await wait(700);
  await there.ask('Input.dispatchMouseEvent', { type: 'mouseReleased', ...spot });
  await until('the customer whose button was held while news came in', () => there.run(`document.querySelector('${tile('sean')}').classList.contains('here')`), 3000);
  await there.sees(tile('conor'), 'Switched off'); // the news that came in meanwhile
  sql.exec("UPDATE applydesk_autopilot SET running = 1, version = version + 1 WHERE candidate_id = 'conor'");
  await there.click('.strip .all button.open');

  // Somebody of the team, in Operations and at the computer: answers what is asked, types the code, says that they are human, reads each form and presses Submit. Nothing else.
  const LEFT = ['sean-isleworth', 'sunita-harrowgate'], WAITS = 'sunita-brindlewick', HUMAN = 'sean-kestrel-bay';
  const asked = { sean: [], maria: [], sunita: [] }, typed = new Set(), filled = {}, sent = [];
  let quietSoFar = false;
  const answers = async () => {
    for (const { id: customer, questions } of (await call('olga', '/api/staff/apply-queue/questions')).customers) {
      // The two questions of one form are left alone until its page has gone.
      const list = questions.filter((ask) => quietSoFar || customer !== 'sunita' || ![PRIVACY, LOVE].includes(ask.question)).map((ask) => {
        const question = SAME[ask.question] ?? ask.question, said = ASKED[customer][question];
        asked[customer].push(question);
        assert.ok(said, customer + ' is asked what the saved details say: ' + JSON.stringify(ask));
        return { id: ask.id, answer: said, ...(ask.keep ? { keep: true } : {}) };
      });
      if (process.env.SAY) console.log(customer, JSON.stringify(list));
      if (list.length) await call('olga', '/api/staff/apply-queue/questions', { answers: list });
    }
  };
  const send = (item) => inForm(item, "[...document.querySelectorAll('[type=submit], button.go')].filter((one) => one.checkVisibility()).at(-1).click()");
  // Every box and every file of a form, before it is sent.
  const compare = async (item) => {
    const all = filled[item.role] = await inForm(item, 'window.filled()');
    if (process.env.SAY) console.log(item.role, JSON.stringify(all));
    assert.deepEqual(all, { ...FORM[item.role], ...('cv' in all ? { cv: papers[item.role].cv.name } : {}) }, 'the form ' + item.role);
  };
  await until(async () => 'all the forms. ' + (await jobs()).filter((item) => !sent.includes(item)).map(story).join('\n'), async () => {
    const all = await jobs();
    // Until the page of the question that waits has closed by itself nobody presses Submit, so nothing may have left.
    if (!quietSoFar && (await there.run('seen.shut')).includes(WAITS)) { assert.deepEqual([got, rows('SELECT id FROM applications')], [[], []], 'nobody pressed Submit'); quietSoFar = true; step('a question waits without its page'); }
    for (const item of all) {
      if (![LOST, MIXED].includes(item.role)) assert.notEqual(item.state, 'stop', story(item));
      if (item.state === 'you' && item.reason === 'code') {
        if (typed.has(item.id)) continue;
        typed.add(item.id);
        await inForm(item, `(() => { const boxes = [...document.querySelectorAll('input')].filter((x) => x.offsetParent); boxes.forEach((x, n) => { x.value = '730164'[n]; x.dispatchEvent(new Event('input', { bubbles: true })); }); })()`);
      } else if (item.state === 'you' && item.reason === 'captcha' && item.role === HUMAN) {
        // It waits for a person, and the next form of the same customer has begun meanwhile.
        if (typed.has(item.id) || !all.some((other) => other.person === item.person && other.role !== HUMAN && other.tab)) continue;
        typed.add(item.id); await pressIn(item, '#human');
      } else assert.notEqual(item.state, 'you', story(item));
      if (item.state === 'ready' && !(item.role in filled)) await compare(item);
      if (item.state === 'ready' && quietSoFar && !LEFT.includes(item.role) && !typed.has('sent ' + item.role)) { typed.add('sent ' + item.role); sent.push(item); await send(item); }
    }
    if (all.some((item) => item.state === 'ask')) await answers();
    return all.every((item) => (LEFT.includes(item.role) ? item.state === 'ready' : [LOST, MIXED].includes(item.role) ? item.state === 'stop' : item.state === 'sent'));
  }, 240000);
  const seen = await there.run('seen');
  assert.ok(seen.most <= 4, 'never more forms open than this computer has room for: ' + seen.most);
  assert.equal(new Set(seen.order.slice(0, 3).map((role) => role.split('-')[0])).size, 3, 'each customer has a turn first: ' + seen.order.slice(0, 5));
  assert.ok((await job(WAITS)).typed.length > 3, 'opened again and filled in again after the answer');
  step('filled in and sent');

  // ---------- What went wrong in one form stopped that one alone, and a person puts it right ----------
  const openForm = async (role) => { await rooms(); await there.sees(card('you', role), (await job(role)).note); /* the card stands where it stays: a press while it moves does not count */ 
    // A new card that comes on top moves the others, and a press in that moment does not count (dist/staff-app-rooms.js). A person presses again, and so does this.
    const name = (await job(role)).name.split('-')[0].replace(/^./, (x) => x.toUpperCase());
    const open = () => there.run(`Boolean(sight('.form-card', ${JSON.stringify(name)}))`); // the card of the form before is still there, out of sight
    for (let n = 0; n < 3 && !(await open()); n += 1) {
      await there.click(card('you', role) + ' button', 'Open the form');
      for (let look = 0; look < 12 && !(await open()); look += 1) await new Promise((done) => { setTimeout(done, 250); });
    }
    await there.sees('.form-card', name);
  };
  const lost = await job(LOST);
  assert.match(lost.note, /^The CV did not arrive/, lost.note);
  assert.equal((await inForm(lost, 'window.filled()')).cv, '', 'and nothing else is handed to the employer as the CV');
  await openForm(LOST); await there.sees('.form-who', 'María'); await picture(there, 'real-no-cv');
  store.set('candidate-cv-docx/v-' + LOST, hidden);
  await there.click('.form-card button', 'Go on');
  // Answered at the computer this time, not in Operations.
  await becomes(LOST, 'ask'); await there.sees('.form-asks', 'How many years have you worked in finance?'); await there.type('.form-asks input', '0'); await there.click('.form-asks button', 'Fill it in');
  await compare(await becomes(LOST, 'ready'));
  await until('the answer in Operations', () => one("SELECT answer FROM form_questions WHERE match_id = ? AND question LIKE 'How many years%'", LOST)?.answer === '0');
  assert.equal(one("SELECT answered_by AS by FROM form_questions WHERE match_id = ? AND question LIKE 'How many years%'", LOST).by, 'olga@example.com');
  // Somebody else is signed in at this employer: their address stands in the form, so it is never sent as it is.
  const mixed = await job(MIXED);
  assert.deepEqual([mixed.reason, mixed.note], ['mixed', 'Another email address stands in this form: somebody@example.net']);
  await openForm(MIXED); await there.sees('.form-say', 'It has to be sunita@example.com.'); await picture(there, 'real-mixed');
  await pressIn(mixed, '#out'); await there.click('.form-card button', 'Go on'); await compare(await becomes(MIXED, 'ready'));
  for (const role of [LOST, MIXED]) { sent.push(await job(role)); await send(await job(role)); await becomes(role, 'sent'); }
  step('put right');

  // ---------- Every question, and what the AI read ----------
  assert.deepEqual(Object.keys(filled).toSorted(), Object.keys(FORM).toSorted());
  for (const id of ON) assert.deepEqual(asked[id].toSorted(), Object.keys(ASKED[id]).toSorted(), id + ': everything once, and nothing that is known');
  // The AI read the confirmed facts of the customer whose form it was, and not one word about anybody else, nor how to reach them.
  const read = (await readFile(told, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(read.length >= 4);
  for (const paper of read) {
    const id = Object.keys(CUSTOMERS).find((one) => paper.facts.includes(CUSTOMERS[one].facts.trim().split('\n').at(-1))), text = JSON.stringify(paper);
    assert.ok(ON.includes(id), 'whose facts: ' + text.slice(0, 200));
    for (const [other, person] of Object.entries(CUSTOMERS)) { if (other !== id) for (const word of [person.first, person.email]) assert.ok(!text.includes(word), id + ': the AI read ' + word); assert.ok(!/example\.com|000 000\d/.test(text), 'an address or a number: ' + text.slice(0, 300)); }
  }
  assert.deepEqual((await call('olga', '/api/staff/apply-queue/questions')).customers, []);

  // ---------- What a person sent, in the customer's own Chrome ----------
  // Each employer got one application, with the right values and with the very bytes of this customer's CV and letter for this role.
  assert.equal(got.length, sent.length); assert.equal(sent.length, wanted.length - LEFT.length);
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
  // The rooms count the same: each customer their own.
  await rooms();
  for (const id of ON) await there.sees(tile(id), sent.filter((item) => item.person === id).length + ' of ');
  await there.sees('[data-room="sent"] .count', String(sent.length)); await picture(there, 'real-sent');
  if (process.env.SAY) console.log('mails', mails.map((mail) => JSON.stringify([mail.to, mail.subject])).join('\n'));

  // ---------- Switched off while a form stands there ----------
  await call('olga', '/api/staff/applydesk/window', { customer: 'sunita', on: false }, 'PUT');
  await until('the window says so', async () => { const off = await job('sunita-harrowgate'); return off.state === 'stop' && off.note === 'Real forms are not switched on for this customer.'; });
  await openForm('sunita-harrowgate'); await there.sees('.form-say', 'Close its page and do not send it.');
  assert.ok(!/Submit is yours|press Submit/.test(await there.text('.form-card')), 'nobody is told to send it'); await picture(there, 'real-switched-off');
  await wait(2500);
  assert.equal((await job('sunita-harrowgate')).steps.filter((text) => /^Operations:/.test(text)).length, 1, 'said once');
  assert.equal(one("SELECT state FROM window_forms WHERE match_id = 'sunita-harrowgate'").state, 'stop');
  assert.equal((await job('sean-isleworth')).state, 'ready', 'the forms of the others go on');
  const before = (await job('sunita-harrowgate')).steps.length;
  await there.click('.form-card button', 'Go on');
  await until('it is refused', async () => { const off = await job('sunita-harrowgate'); return off.state === 'stop' && off.steps.length > before && off; });
  // Somebody sends it all the same, in the page that still stands there: it is written down, or it would be sent a second time.
  await send(await job('sunita-harrowgate'));
  await until('that it was sent', () => one("SELECT state FROM applydesk_queue WHERE match_id = 'sunita-harrowgate'").state === 'applied');
  step('switched off');

  // ---------- The next day: the program is opened again and a new role is there ----------
  for (const one of REFUSED) assert.ok(quiet().some((text) => text.endsWith(one)), 'refused by GradHarbour: ' + one);
  child.stdin.end(); await Promise.race([over, wait(30000)]);
  addRole('maria', 'calder-finch');
  child = open(); over = new Promise((resolve) => { child.on('exit', resolve); });
  await there.ask('Page.navigate', { url: JSON.parse((await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()).value).url });
  await there.sees(tile('sean'), 'Seán');
  there.problems.length = 0; // the old page lost its program: that is no fault
  // Both begin by themselves: what stood ready yesterday, and what was approved in the night. Nothing that was sent, nobody who was switched off.
  await until(async () => 'both forms ' + (await jobs()).map(story).join('\n'), async () => { const now = await jobs(); for (const item of now) assert.ok(!['ask', 'you', 'stop'].includes(item.state), item.role + ' asks again: ' + JSON.stringify([item.note, item.asks])); return now.length === 2 && now.every((item) => item.state === 'ready'); });
  assert.deepEqual((await jobs()).map((item) => item.role).toSorted(), ['maria-calder-finch', 'sean-isleworth']);
  assert.deepEqual(await inForm(await job('maria-calder-finch'), 'window.filled()'), { right: 'Yes', without: 'No', python: 'No', adult: 'Yes', move: 'No' }, 'what was answered yesterday is known');
  assert.deepEqual(await inForm(await job('sean-isleworth'), 'window.filled()'), filled['sean-isleworth']);
  step('opened again');

  // ---------- Somebody approves a role elsewhere: its form begins by itself, and nobody touches this computer ----------
  addRole('sean', 'calder-finch', { score: 92, state: 'ready-to-decide' }); addRole('sean', 'harrowgate', { score: 84, state: 'ready-to-decide' });
  const decide = (role, status) => call('anna', `/api/staff/apply-queue/${role}/decide`, { decision: 'approve' }, 'POST', status);
  assert.equal((await decide('sean-harrowgate', 409)).error, 'This CV scores 84 on ATS Hound. Nothing goes to an employer under 85. Ask for a better CV first.');
  await there.click(tile('sean') + ' button.open'); // a press, as somebody has who sits here: the app looks often again
  await there.sees(card('cv', 'sean-harrowgate'), 'Under 85: it does not go out'); await there.sees(card('cv', 'sean-calder-finch') + ' button', 'Approve');
  assert.equal(await there.run(`[...document.querySelectorAll('${card('cv', 'sean-harrowgate')} button')].some((one) => /^Approve/.test(one.innerText))`), false, 'nobody can approve it here either');
  await wait(2500); assert.equal(await job('sean-calder-finch'), undefined, 'not before it is approved');
  since = Date.now(); assert.equal((await decide('sean-calder-finch', 200)).item.fills, 'on');
  await until(async () => 'the form that begins by itself. ' + story(await job('sean-calder-finch')), async () => (await job('sean-calder-finch'))?.tab, 20000);
  step('approved on another device, and its page is open here after ' + ((Date.now() - since) / 1000).toFixed(1) + ' s');
  assert.equal((await becomes('sean-calder-finch', 'ready')).steps[0], 'Begins by itself, because the role was approved');
  await there.sees(card('you', 'sean-calder-finch'), 'Read it, press Submit'); await picture(there, 'real-by-itself');
  assert.deepEqual(await inForm(await job('sean-calder-finch'), 'window.filled()'), { right: 'Yes', without: 'Yes', python: 'Yes', adult: 'Yes', move: 'Yes' });
  assert.equal(await job('sean-harrowgate'), undefined);
  await until('Operations sees it', () => one("SELECT state FROM window_forms WHERE match_id = 'sean-calder-finch'")?.state === 'ready');
  await there.click('.strip .all button.open');
  // Approved here: it begins at once.
  addRole('maria', 'isleworth', { score: 88, state: 'ready-to-decide' }); await look();
  await there.click(card('cv', 'maria-isleworth') + ' button', 'Approve'); since = Date.now();
  await until(async () => 'the form that was approved here. ' + story(await job('maria-isleworth')), async () => (await job('maria-isleworth'))?.tab, 15000);
  step('approved here, and its page is open after ' + ((Date.now() - since) / 1000).toFixed(1) + ' s');
  await until(async () => 'a question or a form. ' + story(await job('maria-isleworth')), async () => ['ask', 'ready'].includes((await job('maria-isleworth')).state));
  // The employer took the job away meanwhile: the person reads that, and nothing is typed. "Job is closed" ends it.
  addRole('sean', 'gone', { score: 91, state: 'ready-to-decide' });
  await decide('sean-gone', 200);
  assert.equal((await becomes('sean-gone', 'you')).note, "The employer's page says that this job is gone");
  assert.deepEqual((await job('sean-gone')).typed, []);
  await openForm('sean-gone'); await there.click('.form-card button', 'Job is closed'); await toasted('Closed: this job is over.');
  assert.equal(one("SELECT state FROM applydesk_queue WHERE match_id = 'sean-gone'").state, 'closed');
  // This computer has room for four forms, and four are open. A person sends one of them, and there is room for the next.
  sent.push(await becomes('maria-calder-finch', 'ready')); await send(sent.at(-1)); await becomes('maria-calder-finch', 'sent');
  // Papers of somebody else, whatever went wrong at GradHarbour: nothing is filled in, and it says so although the form began by itself.
  swapped = { role: 'maria-everleigh', whose: { customer: 'sean', role: 'sean-everleigh' } };
  addRole('maria', 'everleigh', { score: 93 }); await look();
  assert.equal((await becomes('maria-everleigh', 'stop')).note, 'GradHarbour sent the papers of somebody else. Nothing was filled in.');
  assert.deepEqual([(await job('maria-everleigh')).tab, (await job('maria-everleigh')).typed], [null, []], 'its page was never opened');
  swapped = null;
  step('by itself');
  assert.equal(got.length, sent.length + 1, 'and nothing went out by itself');
  // An owner lets ApplyJet press Submit for María: it is filled in, sent once, and stands in her applications. Nobody touches it.
  await call('olga', '/api/staff/applydesk/send', { customer: 'maria', on: true }, 'PUT');
  addRole('maria', 'calder-two', { score: 91 }); await look();
  const alone = await becomes('maria-calder-two', 'sent'), two = () => got.filter((one) => one.name === 'calder-two');
  assert.deepEqual([alone.steps.at(-1), two().length, two()[0].files.cv?.name ?? Object.values(two()[0].files)[0]?.name], ['ApplyJet sent it. The employer has it', 1, papers['maria-calder-two'].cv.name]);
  await until('it stands in the applications', () => one("SELECT state FROM applydesk_queue WHERE match_id = 'maria-calder-two'").state === 'applied');
  // No thank-you: a person looks, and it is not pressed again, also not after Go on.
  addRole('maria', 'quiet-hill', { score: 91 }); await look();
  assert.equal((await becomes('maria-quiet-hill', 'you')).note, 'Submit was pressed. Look whether the employer has it');
  await until('Operations hears of it', () => one("SELECT state FROM applydesk_queue WHERE match_id = 'maria-quiet-hill'").state === 'needs-person');
  assert.equal((await there.run("import('/work.js').then(({ ask }) => ask('send', { person: 'maria', role: 'maria-quiet-hill' })).catch((error) => error.message)")), 'Submit was pressed for this job before. Look whether the employer has it before you press it again.');
  // Seán's stands filled in and waits for a person, as before.
  assert.deepEqual([(await job('sean-calder-finch')).state, got.filter((one) => one.name === 'quiet-hill').length], ['ready', 1]);
  step('sent by itself, once, and only for whom it is switched on');
  // The window starts anew and the page of that form is gone. "Open the form" opens it again and fills it in, and now a person presses Submit.
  // The take of the role is over too, as after a few hours: this window does not have the role in its list any more.
  sql.exec("UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL WHERE match_id = 'maria-quiet-hill'"); await there.run("import('/work.js').then(({ ask }) => ask('refresh', {})).then(() => true)");
  await there.run('setTimeout(() => location.reload(), 50)'); await wait(1500); await there.sees(tile('sean'), 'Seán');
  sql.exec("UPDATE window_forms SET seen_at = '2020-01-01T00:00:00.000Z' WHERE match_id = 'maria-quiet-hill'");
  await rooms(); await look(); // Cards still come and go just after the start. A press on one that moved away counts for nothing, and the app says so: then it is pressed again, as by a person.
  const word = () => there.run("(() => { const box = document.getElementById('app-toast'); return box && !box.hidden ? box.textContent : ''; })()"), press = () => there.click(card('you', 'maria-quiet-hill') + ' button', 'Open the form');
  await press(); assert.equal(await until('the word of the app', async () => { const said = await word(); if (/^The page moved/.test(said)) { await wait(700); await press(); return null; } return said; }), 'Its page was closed. It opens again now and is filled in.');
  assert.match((await becomes('maria-quiet-hill', 'ready')).help, /^Submit was pressed for this job before/);
  assert.equal(got.filter((one) => one.name === 'quiet-hill').length, 1, 'never sent twice');
  step('opened again after a restart');
  // Adverts that no program can read: the customer's own browser opens their pages out of sight, one after the other, and GradHarbour keeps what stands there.
  for (const name of ['reedmoor', 'lockwick']) {
    addRole('maria', name, { state: 'ready-to-decide' });
    sql.prepare('UPDATE matches SET review_cv_id = NULL WHERE id = ?').run('maria-' + name); sql.prepare("UPDATE applydesk_queue SET reason = 'unreadable', note = 'A program can’t read the page' WHERE match_id = ?").run('maria-' + name);
  }
  await look();
  await until('the advert is read', () => one("SELECT body FROM role_adverts WHERE match_id = 'maria-reedmoor'")?.body === 'Analyst\n\n' + READ);
  await until('the other page is told of', () => one("SELECT note FROM applydesk_queue WHERE match_id = 'maria-lockwick'").note === 'In the browser: The page asks for a log-in.');
  assert.equal(one("SELECT reason FROM applydesk_queue WHERE match_id = 'maria-reedmoor'").reason, null);
  await until('and their pages are closed', async () => !(await there.run("Boolean(window.applyjet.desk.reading())")));
  step('adverts read in the browser');
  // Start is for the program that writes the CVs too: it begins to work through the day.
  await rooms(); await there.click('header.top button', 'Start'); await until('the program of the day', async () => (await launched()).includes('run'));
  assert.deepEqual(strangers, [], 'nothing went to anybody else');
  quiet();
} catch (error) {
  if (shown) console.log('The window says: ' + (await shown.run("(document.querySelector('dialog[open]') ?? document.body).innerText").catch(() => '')).replace(/\s+/g, ' ').slice(0, 2500));
  throw error;
} finally {
  child.stdin.end();
  await Promise.race([over, wait(30000)]);
  child.kill();
  employer.close(); employer.closeAllConnections();
  await view.close();
  for (let n = 0; n < 10; n += 1) { try { await rm(folder, { recursive: true, force: true }); break; } catch { await wait(500); } }
}
console.log('Real customers in the ApplyJet window passed.');
