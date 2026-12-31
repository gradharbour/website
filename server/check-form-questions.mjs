import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// What a form asks and no saved answer says (server/form-questions.mjs, dist/staff-questions.js): who reads and answers it, what is used again, and the
// page as a teammate uses it on an iPad and a phone, in a real Chrome. The cloud browser is a stand-in that asks what its form asks;
// check-practice-forms.mjs fills real forms. Fictional example.com people only. PICTURES=<folder> keeps pictures of the page.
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
// The forms: what each role's form asks. fill() gives back what nobody answered yet, as the real browser does (applydeskFormPlan).
const ask = (question, kind, keep = true, options = []) => ({ key: 'w:' + question.toLowerCase(), question, kind, options, keep });
const PYTHON = ask('Have you used Python at work?', 'choice', true, ['Yes', 'No']), COUNTRIES = ['Austria', 'Belgium', 'Croatia', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Ireland', 'Spain'];
const FORMS = {
  'a-1': [PYTHON, ask('Why would you like to work here?', 'long', false), ask('I agree to the privacy policy of Aldermoor', 'consent', false)],
  'a-2': [PYTHON, ask('Which country do you live in?', 'choice', true, COUNTRIES), ask('Which days can you work?', 'choices', true, ['Weekdays', 'Saturdays', 'Sundays'])],
  'b-1': [PYTHON, ask('How many years have you worked in finance?', 'number')],
  'b-2': [ask('From which day can you start?', 'date')],
};
const BY_HAND = { 'a-2': ['PPS number'] }; // a form that insists on what nobody needs to apply
const pages = new Map(), fills = [];
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), APPLYDESK_BROWSER_MINUTES: '1440', BUCKET: { put() {}, get() { return null; }, delete() {} },
  APPLYDESK_BROWSER: {
    async open({ url }) { const sessionId = 's' + (pages.size + 1); pages.set(sessionId, new URL(url).pathname.slice(1)); return { sessionId }; },
    async look() { return { text: 'Apply for Analyst', flags: [], atReview: true }; },
    async fill(sessionId, { given }) { const form = pages.get(sessionId); fills.push(form); return { unanswered: FORMS[form].filter((one) => !given.own.has(one.key) && !(one.keep && given.kept.has(one.key))), byHand: BY_HAND[form] || [] }; }, async who() { return []; },
    async liveView(sessionId) { return 'https://live.browser.example/view/' + sessionId; }, async submit() { throw new Error('nothing is sent'); }, async close() {},
  } };
globalThis.fetch = async () => Response.json({ id: 'e' }); // the team's own email: nothing leaves the check

const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' }), origin = 'https://gradharbour.example';
let ip = 0;
async function call(who, path, { method = 'GET', data } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...(typeof who === 'string' ? person(who) : who), 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data && JSON.stringify(data) }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const one = (query, ...args) => sql.prepare(query).get(...args), rows = (query, ...args) => sql.prepare(query).all(...args);
const at = new Date(Date.now() - 3600000).toISOString(), day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const QUEUE = '/api/staff/apply-queue/', ASKED = QUEUE + 'questions';
for (const [who, role, access] of [['anna', 'admin', ''], ['bea', 'bookings', ''], ['petra', 'bookings', 'applications']]) put('booking_access', { email: who + '@example.com', enabled: 1, role, access, updated_at: at });
for (const [id, name] of [['ada', 'Ada Demo'], ['ben', 'Ben Demo']]) {
  put('candidates', { id, email: id + '@example.com', created_at: at });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: at });
  put('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'cv.pdf', bytes: 10, created_at: at });
  put('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaType":"eu-eea-uk"}', updated_at: at });
  put('customer_services', { id: 'svc-' + id, candidate_id: id, service: 'application-support', purchased_on: '2025-01-01', expires_on: '2099-12-31', granted_by: 'olga@example.com', granted_at: at, updated_by: 'olga@example.com', updated_at: at });
}
const COMPANY = { 'a-1': 'Aldermoor', 'a-2': 'Brindlewick', 'b-1': 'Dunmarrow', 'b-2': 'Everleigh' };
for (const [id, company] of Object.entries(COMPANY)) {
  const customer = id[0] === 'a' ? 'ada' : 'ben';
  put('matches', { id, candidate_id: customer, company, role: 'Analyst', location: 'Dublin', url: 'https://careers.' + company.toLowerCase() + '.example/' + id, notes: '', created_at: at });
  put('application_cv_versions', { id: 'v-' + id, candidate_id: customer, match_id: id, filename: 'tailored.pdf', bytes: 10, created_at: at });
  sql.prepare("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?").run('v-' + id, id);
  put('applydesk_queue', { match_id: id, candidate_id: customer, state: 'ready-to-apply', route: 'company-portal', assignee_email: id === 'b-2' ? 'petra@example.com' : 'olga@example.com', state_at: at, updated_at: at });
  put('automation_state', { key: 'applydesk-open:' + id, value: 'olga@example.com', updated_at: at });
}
await call('olga', '/api/staff/applydesk/settings', { method: 'PUT', data: { owner: null, parallel: 4, cloudLive: true } });
const start = (id, who = 'olga') => call(who, QUEUE + id + '/cloud/start', { method: 'POST', data: {} });
const answer = (who, list, status = 200) => call(who, ASKED, { method: 'POST', data: { answers: list } }, status);
const queue = (id) => one('SELECT state, reason, note, taken_by AS by FROM applydesk_queue WHERE match_id = ?', id);

// ---------- Who reads it, and how it is asked ----------
assert.deepEqual(await call('olga', ASKED), { customers: [], count: 0 });
for (const id of Object.keys(COMPANY)) await start(id);
let { customers, count } = await call('olga', ASKED);
const of = (list, id) => list.find((customer) => customer.id === id)?.questions ?? [], named = (list, text) => list.find(({ question }) => question.startsWith(text));
assert.deepEqual([customers.map(({ name }) => name), count, of(customers, 'ada').length], [['Ada Demo', 'Ben Demo'], 8, 5]);
assert.deepEqual(named(of(customers, 'ada'), 'Have').roles.map(({ company }) => company), ['Aldermoor', 'Brindlewick'], 'the same question on two forms is asked once');
assert.deepEqual([queue('a-1').state, queue('a-1').reason], ['needs-person', 'unreadable']);
assert.match(queue('a-1').note, /Answer in Operations, on the Apply queue page/);
const line = (await call('olga', '/api/staff/work')).items.find(({ id }) => id === 'a-1');
assert.equal(line.questions, 3, 'My work says how many');
await call('bea', ASKED, {}, 403);
await call('ada', ASKED, {}, 403);
assert.equal((await call('anna', ASKED)).count, 8, 'a role in nobody’s hands is asked of everybody');
sql.prepare("UPDATE applydesk_queue SET taken_by = 'olga@example.com', taken_at = ? WHERE match_id <> 'b-2'").run(new Date().toISOString());
assert.deepEqual((await call('anna', ASKED)).customers.map(({ id, questions }) => [id, questions.length]), [['ben', 1]], 'a role that somebody else holds is theirs');
assert.deepEqual((await call('petra', ASKED)).customers.map(({ id, questions }) => [id, questions.map(({ question }) => question)]), [['ben', ['From which day can you start?']]], 'who only applies sees the roles that are theirs');

// ---------- What is refused ----------
const id = (customer, text) => named(of(customers, customer), text).id;
for (const [list, why] of [[[], /1 to 60/], [[{ id: id('ada', 'Have'), answer: '' }], /Write an answer/], [[{ id: id('ada', 'Have'), answer: 'Perhaps' }], /one of the answers of the form/],
  [[{ id: id('ada', 'I agree'), answer: 'No' }], /one of the answers/], [[{ id: id('ben', 'How many'), answer: 'two' }], /number/], [[{ id: id('ben', 'From'), answer: day(-3) }], /from today on/],
  [[{ id: id('ada', 'Have'), answer: 'Yes' }, { id: id('ben', 'Have'), answer: 'Yes' }], /one customer at a time/]]) assert.match((await answer('olga', list, 422)).error, why);
await answer('olga', [{ id: 'nothing', answer: 'Yes' }], 409);
assert.match((await answer('anna', [{ id: id('ada', 'Have'), answer: 'Yes' }], 409)).error, /olga@example\.com is working on this role/);
await answer('petra', [{ id: id('ada', 'Have'), answer: 'Yes' }], 409);
assert.equal(one('SELECT COUNT(*) AS n FROM form_questions WHERE answered_at IS NOT NULL').n, 0, 'nothing of it was kept');

// ---------- Somebody who only applies: answered, and the cloud browser is not theirs to drive ----------
assert.deepEqual(await answer('petra', [{ id: id('ben', 'From'), answer: day(20) }]), { saved: 1, left: 0, goOn: [{ matchId: 'b-2', how: null }] });
assert.deepEqual([queue('b-2').state, queue('b-2').by], ['ready-to-apply', 'petra@example.com']);

// ---------- The page on an iPad ----------
const browser = await openBrowser('form questions', { worker, env, people: { olga: person('olga') } });
if (!browser) { console.log('form questions: the rules passed; no local Chrome, so the page was not looked at.'); process.exit(0); }
const picture = async (page, name) => { if (process.env.PICTURES) await writeFile(process.env.PICTURES + '/' + name + '.png', Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const wide = (page) => page.run('document.documentElement.scrollWidth - document.documentElement.clientWidth');
try {
  const page = await browser.open('olga', '/staff#apply-queue', { width: 820, height: 1180 });
  const CARD = '#apply-queue .fq-card', card = (who) => `${CARD}[data-customer="${who}"]`, option = '.fq-options label';
  await page.sees('#apply-queue .fq h3', 'Forms ask for 7 answers');
  await page.sees('#apply-queue .aq-row', '3 questions to answer');
  assert.equal(await page.run(`[...document.querySelectorAll('${CARD}')].map((node) => node.open).join()`), 'true,false', 'the first customer is open');
  assert.equal(await page.run(`document.querySelector('${card('ada')} [type=submit]').disabled`), true, 'nothing to save yet');
  await picture(page, 'queue-820');
  await page.click(card('ada') + ' ' + option, 'Yes');
  await page.sees(card('ada') + ' [type=submit]', 'Save 1 of 5');
  await page.type(card('ada') + ' textarea', 'I like the team.');
  // Somebody else changes something: what is typed here stays.
  await page.run("dispatchEvent(new CustomEvent('gh:changed', { detail: { all: true, changes: [] } }))");
  await page.quiet();
  assert.equal(await page.run(`document.querySelector('${card('ada')} textarea').value`), 'I like the team.');
  await page.click(card('ada') + ' ' + option, 'Tick it for this form');
  // The long list of countries is searched.
  await page.click(card('ada') + ' .pick-open');
  await page.type('.pick-find', 'irel');
  await page.click('.pick-line', 'Ireland');
  for (const days of ['Weekdays', 'Saturdays']) await page.click(card('ada') + ' ' + option, days);
  await page.sees(card('ada') + ' [type=submit]', 'Save and go on');
  assert.doesNotMatch(await page.run(`document.querySelector('${card('ada')}').innerText`), /PPS/, 'a number of somebody’s papers is not asked');
  assert.ok(await wide(page) <= 0, 'nothing stands beyond the edge');
  await picture(page, 'answered-820');
  fills.length = 0;
  await page.click(card('ada') + ' [type=submit]');
  await page.sees('#apply-queue .fq .ck', 'Aldermoor: the form is filled');
  await page.sees('#apply-queue .fq .ck', 'Brindlewick needs a person'); // it insists on a number that is never asked here
  await page.quiet();
  assert.deepEqual([queue('a-2').state, one("SELECT COUNT(*) AS n FROM form_questions WHERE question LIKE 'PPS%'").n], ['needs-person', 0]);
  assert.match(queue('a-2').note, /only a person can fill it.*PPS number/);
  assert.deepEqual([fills, one("SELECT state FROM applydesk_cloud_sessions WHERE match_id = 'a-1'").state], [['a-1', 'a-2'], 'review'], 'one form after the other');
  assert.ok(await page.run("document.querySelector('#apply-queue .fq .ck').getBoundingClientRect().top") > 60, 'how far the forms are is in sight');
  await picture(page, 'gone-on-820');
  assert.deepEqual(rows("SELECT question, answer, keep, answered_by AS by FROM form_questions WHERE match_id = 'a-2' AND answered_at IS NOT NULL ORDER BY question").map((row) => ({ ...row })), [
    { question: 'Have you used Python at work?', answer: 'Yes', keep: 1, by: 'olga@example.com' }, { question: 'Which country do you live in?', answer: 'Ireland', keep: 1, by: 'olga@example.com' }, { question: 'Which days can you work?', answer: 'Weekdays\nSaturdays', keep: 1, by: 'olga@example.com' }]);
  assert.equal(of((await call('olga', ASKED)).customers, 'ben').length, 2, 'one customer’s answer is never another’s');
  const log = JSON.stringify(rows("SELECT * FROM staff_activity WHERE action LIKE '%questions of a form%'"));
  assert.match(log, /Which country/);
  assert.doesNotMatch(log, /I like the team|Saturdays/, 'the log has the questions and not the answers');

  // From a row to its card; an answer for one form only is not used again.
  await page.click('#apply-queue .aq-row[data-match="b-1"] .button', 'Answer');
  assert.equal(await page.run(`document.querySelector('${card('ben')}').open`), true);
  await page.click(card('ben') + ' ' + option, 'No');
  await page.click(card('ben') + ' .fq-keep', 'Use it for later forms too');
  await page.type(card('ben') + ' input[type=number]', '2');
  await page.click(card('ben') + ' [type=submit]', 'Save and go on');
  await page.sees('#apply-queue .fq .ck', 'Dunmarrow: the form is filled');
  assert.deepEqual(rows("SELECT keep FROM form_questions WHERE match_id = 'b-1' ORDER BY question").map(({ keep }) => keep), [0, 1]);

  // My work on a phone: the same card for my own roles. The next page of that form asks for one thing more.
  put('form_questions', { id: 'late', candidate_id: 'ada', match_id: 'a-2', ask_key: 'w:which tools do you know', question: 'Which tools do you know?', kind: 'text', keep: 1, asked_at: new Date().toISOString() });
  const phone = await browser.open('olga', '/staff#my-work', { width: 390, height: 844, theme: 'dark' });
  await phone.sees('#my-work .fq h3', 'Forms ask for 1 answer');
  await phone.sees('#my-work .fq-card', 'Which tools do you know?');
  await phone.click('#my-work .wk-part[data-part="later"] .gh-link-button', 'Show');
  await phone.sees('#my-work .wk-line', '1 question to answer');
  await phone.sees('#my-work .wk-line[data-id="role a-2"] .wk-main', 'Answer');
  assert.ok(await wide(phone) <= 0, 'nothing stands beyond the edge of a phone');
  await picture(phone, 'my-work-390');
  assert.deepEqual([page.problems, phone.problems], [[], []]);
  await phone.close();

  // What is used again stands in the customer's window: changed, and taken out of use.
  const kept = () => call('olga', '/api/staff/candidates/ada/form-answers').then(({ answers }) => answers.map(({ question, answer: text }) => question.split(' ')[0] + ' ' + text.replace('\n', '+')));
  assert.deepEqual(await kept(), ['Have Yes', 'Which Ireland', 'Which Weekdays+Saturdays']);
  await page.run("dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ada', tab: 'details', part: 'Answers for forms' } }))");
  await page.sees('.cd-fold summary', 'Answers for forms');
  if (!await page.run("sight('.cd-fold', 'Answers for forms').open")) await page.click('.cd-fold summary', 'Answers for forms');
  await page.sees('.cd-fold', 'Have you used Python at work?');
  await picture(page, 'window-820');
  await page.click('[aria-label="Change the answer to Have you used Python at work?"]');
  await page.pick('.cd-form select[name=answer]', 'No');
  await page.click('.cd-form [type=submit]', 'Save');
  await page.sees('.cd-fold', 'The next form gets this answer.');
  await page.click('[aria-label="Remove the answer to Which days can you work?"]');
  await page.sees('.cd-fold', 'The next form asks again.');
  assert.deepEqual(await kept(), ['Have No', 'Which Ireland']);
  await call('bea', '/api/staff/candidates/ada/form-answers', {}, 403);
  await call('petra', '/api/staff/candidates/ada/form-answers', {}, 403);
  assert.deepEqual(page.problems, []);
} finally { await browser.close(); }
console.log('Form questions passed: who answers, what is refused, what is used again, and the page on an iPad and a phone.');
