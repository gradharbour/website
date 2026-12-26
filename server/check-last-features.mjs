import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// Applications from before as a list (the customer's window > Pipeline > Add several) and the search for roles and employers (Ctrl K): server/role-lists.mjs. Who may, a double
// press, 200 rows, a row with HTML and one with a formula, no email about them; then both in a real Chrome at 1280 and at 390. Synthetic people only. SLOW=900 slows the answers, WIDE=1 makes the letters wider.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) { return new Statement(this.query, args); }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { calls += 1; return this.read().results[0] || null; }
  async all() { calls += 1; return this.read(); }
  async run() { calls += 1; return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  calls += 1;
  await null; // as on the site: another request can come between two calls
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const people = Object.fromEntries(['olga', 'anna', 'alf', 'bea', 'ada'].map((id) => [id, { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' }]));
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const now = new Date().toISOString(), today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
const later = (day, days) => new Date(Date.parse(day + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const count = (table, where = '1') => sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get().n;
let ip = 1;
async function call(path, { who = 'olga', data, status = 200 } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
    headers: { origin, ...people[who], ...(data ? { 'content-type': 'application/json' } : {}), 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
  const answer = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(answer).slice(0, 300));
  return answer;
}
const add = (rows, { candidateId = 'ada', preview = false, ...more } = {}) => call('/api/staff/matches/list', { data: { candidateId, rows, preview }, ...more });
const search = (words, more = {}) => call('/api/staff/search?q=' + encodeURIComponent(words) + (more.employer ? '&employer=1' : ''), more);

for (const [who, role, access] of [['anna', 'admin', ''], ['alf', 'bookings', 'applications'], ['bea', 'bookings', '']]) put('booking_access', { email: who + '@example.com', enabled: 1, role, access, updated_at: now });
for (const [id, name] of [['ada', 'Ada Demo'], ['ben', 'Ben Demo'], ['cleo', 'Cleo Demo'], ['anna', 'Anna Admin']]) {
  put('candidates', { id, email: id + '@example.com', created_at: later(today, -90) + 'T09:00:00.000Z' });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'MSc', target_roles: 'Analyst', skills: 'SQL', employment_preferences: 'Full time', updated_at: now });
  put('customer_services', { id: 's-' + id, candidate_id: id, service: 'application-support', purchased_on: later(today, -80), expires_on: later(today, 80), note: '', granted_by: 'olga@example.com', granted_at: now, updated_by: 'olga@example.com', updated_at: now });
  put('matches', { id: 'zebra-' + id, candidate_id: id, company: 'Zebra Foods', role: 'Buyer', location: 'Cork', url: 'https://zebra.example/' + id, notes: '', decision: 'pending', created_at: now });
}
put('service_deletion_requests', { candidate_id: 'cleo', requested_at: now });

// ---------- 1. Who may ----------
const good = { company: 'Acme Ltd', role: 'Data Analyst', url: 'https://jobs.example.com/1', day: '5/1/2026', state: 'Sent' };
for (const who of ['alf', 'bea', 'ada']) { await add([good], { who, status: 403 }); await search('zebra', { who, status: 403 }); }
await add([good], { who: 'anna', preview: true });
await add([good], { candidateId: 'nobody', status: 404 }); await add([good], { candidateId: 'cleo', status: 409 });
await add([], { status: 422 }); await add(Array.from({ length: 201 }, () => good), { status: 422 }); await add([good], { preview: 'yes', status: 422 });
await call('/api/staff/matches/list', { status: 405 }); await call('/api/staff/search', { data: {}, status: 405 });
assert.equal(count('applications'), 0, 'looking saves nothing');

// ---------- 2. Every row is checked, and says why it is refused ----------
{
  const reason = async (row) => { const [answer] = (await add([{ ...good, ...row }], { preview: true })).rows; return answer.pile + ': ' + answer.why; };
  for (const [row, why] of [[{ company: ' ' }, /No company/], [{ role: '' }, /No job title/], [{ day: '' }, /No day/], [{ day: later(today, 1) }, /in the future/], [{ day: '31/2/2026' }, /not known/], [{ day: '12/25/2025' }, /not known/], [{ day: '2019-12-31' }, /before 2020/],
    [{ state: 'purple' }, /state “purple” is not known/], [{ state: '?' }, /not known/], [{ state: 'constructor' }, /not known/], [{ url: 'http://jobs.example.com' }, /HTTPS/], [{ url: 'javascript:alert(1)' }, /HTTPS/], [{ company: 'x'.repeat(161) }, /at most 160/], [{ company: 5 }, /must be text/]]) assert.match(await reason(row), why), assert.match(await reason(row), /^refused/);
  const { rows: [odd] } = await add([null], { preview: true }); assert.equal(odd.pile, 'refused');
  for (const day of ['2026-01-05', '05/01/2026', '5.1.26', '5 Jan 2026', 'Mon, 5th January 2026', 'Jan 5, 2026', '5-Jan-26', '2026-01-05 00:00:00']) assert.equal((await add([{ ...good, day }], { preview: true })).rows[0].day, '2026-01-05', day);
  for (const [state, status] of [['', 'submitted'], ['Applied', 'submitted'], ['no reply', 'submitted'], ['INTERVIEW', 'interview'], ['Job offer', 'offer'], ['Refused', 'rejected'], ['rejected.', 'rejected'], ['Withdrew', 'withdrawn']]) assert.equal((await add([{ ...good, state }], { preview: true })).rows[0].status, status, state);
}

// ---------- 3. Saved once, also by two presses at the same moment ----------
const HTML = '<img src=x onerror=alert(1)>', FORMULA = '=HYPERLINK("https://bad.example","Click")';
{
  const rows = [good, { ...good, company: 'ACME', role: 'data analyst', url: '' }, { company: 'Beta', role: 'Clerk', url: 'https://jobs.example.com/1/', day: today, state: 'interview' }, { company: HTML, role: FORMULA, url: '', day: later(today, -1), state: 'offer' },
    { company: 'Gamma', role: 'Clerk', url: '', day: today, state: 'refused' }, { company: 'Zebra Foods', role: 'Buyer', url: '', day: today, state: '' }, { company: '', role: 'x', url: '', day: today, state: '' }];
  const looked = await add(rows, { preview: true });
  assert.deepEqual(looked.rows.map(({ pile }) => pile), ['new', 'here', 'here', 'new', 'new', 'here', 'refused']);
  assert.match(looked.rows[1].why, /Twice/); assert.match(looked.rows[5].why, /not sent yet/);
  const lines = count('staff_activity', "action LIKE 'Applications from before%'"), [first, second] = await Promise.all([add(rows), add(rows)]);
  assert.deepEqual([first.added, second.added].sort(), [0, 3], 'two presses');
  assert.equal((await add(rows)).added, 0, 'the same list again');
  assert.equal(count('applications'), 3); assert.equal(count('staff_activity', "action LIKE 'Applications from before%'"), lines + 1, 'one line of the log for the list');
  assert.deepEqual({ ...sql.prepare("SELECT action, actor_email AS who, candidate_id AS customer FROM staff_activity WHERE action LIKE 'Applications from before%'").get() }, { action: 'Applications from before added: 3', who: 'olga@example.com', customer: 'ada' });
  // Nobody has work with them, and no order for the tool, no follow-up and no email comes of them, also not for what was sent today.
  for (const table of ['applydesk_queue', 'staff_tasks', 'engine_orders', 'staff_notices']) assert.equal(count(table), 0, table);
  assert.equal(count('applications', 'follow_up_on IS NOT NULL'), 0);
  put('matches', { id: 'hand', candidate_id: 'ben', company: 'By hand', role: 'Clerk', location: 'Cork', url: 'https://hand.example/1', notes: '', decision: 'approved', created_at: now });
  put('applications', { id: 'hand', match_id: 'hand', status: 'submitted', notes: '', evidence_url: '', submitted_on: today, created_at: now, updated_at: now });
  const works = [];
  await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.now() }, env, { waitUntil: (work) => works.push(work) });
  await Promise.all(works);
  const drafts = sql.prepare("SELECT candidate_id AS customer, subject FROM mail_drafts WHERE kind = 'application-sent'").all().map((row) => row.customer + ' ' + row.subject);
  assert.deepEqual(drafts, ['ben Application sent: Clerk at By hand'], 'an application recorded by hand is written about, the list is not');
  sql.exec("DELETE FROM applications WHERE id = 'hand'; DELETE FROM matches WHERE id = 'hand'");
}
// The customer sees what they see of every application, and nothing of where it came from.
{
  const seen = JSON.stringify(await call('/api/progress', { who: 'ada' }));
  assert(seen.includes('Gamma') && seen.includes('Data Analyst'));
  assert.doesNotMatch(seen, /from before|olga/i);
  const { applications } = await call('/api/staff/candidates/ada/progress');
  assert.deepEqual(applications.filter((item) => item.applicationId).map((item) => [item.stage, item.submittedOn]).sort(), [['offer', later(today, -1)], ['rejected', today], ['submitted', '2026-01-05']]);
}
// 200 rows, and a role that somebody adds between the look and the save.
{
  const rows = Array.from({ length: 200 }, (_, index) => ({ company: 'Company ' + index, role: 'Analyst', url: 'https://big.example/' + index + '?ref=' + 'x'.repeat(200), day: '2026-02-0' + (index % 9 + 1), state: 'sent' }));
  calls = 0;
  assert.equal((await add(rows, { candidateId: 'ben' })).added, 200);
  assert(calls <= 8, '200 rows used ' + calls + ' database calls');
  assert.equal((await add(rows, { candidateId: 'ben' })).added, 0);
}

// ---------- 4. The search ----------
{
  assert.deepEqual(await search('z'), { roles: [], employers: [], more: false });
  const zebra = await search('zebra', { who: 'anna' });
  assert.deepEqual([zebra.roles.map((row) => row.name).sort(), zebra.roles[0].stage, zebra.employers], [['Ada Demo', 'Ben Demo'], 'shortlisted', [{ name: 'Zebra Foods', roles: 2 }]], 'not the team and not an account that is being deleted');
  assert.deepEqual((await search('Buyer at Zebra')).roles.length, 2); assert.deepEqual((await search('ZEBRA foods buyer')).roles.length, 2);
  const many = await search('analyst'); assert.equal(many.roles.length, 5); assert.deepEqual(many.employers, []); assert.equal(many.more, true);
  const five = await search('company 1'); assert.equal(five.employers.length, 5);
  for (const odd of ['%%', '__', '"\'', '\\\\', 'x'.repeat(160), 'ż'.repeat(80), '<img', '=HYPER']) await search(odd);
  assert.deepEqual([(await search('%%')).roles.length, (await search('<img')).roles.length], [0, 1]);
  await search('x'.repeat(161), { status: 422 });
  const one = await search('zebra foods', { employer: true }); assert.deepEqual([one.roles.length, one.employers], [2, []]);
  calls = 0; await search('company'); assert(calls <= 4, 'the search used ' + calls + ' database calls');
}

// ---------- 5. The same in a real browser ----------
const browser = await openBrowser('last-features', { worker, env, people });
if (!browser) { console.log('Skipped the screens: no Chrome on this computer.'); process.exit(0); }
const picture = async (page, name) => { if (process.env.PICTURES) await writeFile(process.env.PICTURES + '/' + name + '.png', Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const W = '.cd-ws', FORM = W + ' .cd-list-form', P = '.d-palette[open]';
const fits = async (page, css, phone) => {
  assert.equal(await page.run(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('${css}').scrollWidth <= document.querySelector('${css}').clientWidth + 1`), true, css + ' scrolls sideways');
  if (phone) assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(button, summary, select, input, li[role="option"])')].filter((node) => node.checkVisibility() && node.getBoundingClientRect().height < 43.5).map((node) => node.className + ' ' + node.textContent.slice(0, 40))`), [], 'too small for a finger');
};
try {
  for (const [size, shape] of Object.entries({ desk: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    const phone = size === 'phone', page = await browser.open('olga', '/staff#customers?customer=ada&tab=jobs', shape), before = count('applications');
    if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1");
    await page.sees(W + ' .cd-role', 'Data Analyst');
    await page.click(W + ' .cd-fold > summary', 'Add several');
    await page.sees(FORM + ' textarea');
    // Rows from Excel with a line of names, in another order than ours.
    await page.type(FORM + ' textarea', ['Job title\tEmployer\tDate applied\tStatus\tJob link', `Tester ${size}\tDelta ${size}\t3/2/2026\tInterview\thttps://delta.example/${size}`, `${FORMULA}\t${HTML} ${size}\t4 Feb 2026\t\t`,
      `Data Analyst\tAcme\t1/1/2026\tSent\t`, `Clerk\t\t1/1/2026\tSent\t`, `Clerk\tEpsilon\t1/1/2026\tpurple\t`].join('\n'));
    await page.click(FORM + ' button', 'Read the rows');
    await page.sees(FORM + ' button', 'Add 2 applications');
    const shown = (await page.text(FORM)).replace(/\s+/g, ' ');
    for (const words of ['Will be added: 2', `Tester ${size} at Delta ${size}`, '3 Feb 2026', 'There already: 1', 'Not added: 2', 'Row 4. No company.', 'Row 5. The state “purple” is not known.', '5 of 5 found', FORMULA]) assert(shown.includes(words), words + ' in ' + shown);
    assert.equal(await page.run(`document.querySelectorAll('${W} img').length`), 0, 'HTML stays text');
    assert.equal(count('applications'), before, 'nothing is saved before the press');
    await fits(page, W + ' .cd-ws-body', phone);
    await page.run(`document.querySelector('${FORM}').scrollIntoView(); 1`); await picture(page, 'q1-list-' + size);
    // Two presses in one moment.
    await page.run(`{ const button = sight('${FORM} button', 'Add 2 applications'); button.click(); button.click(); } 1`);
    await page.sees(W + ' .cd-ws-status', '2 applications added.');
    assert.equal(count('applications'), before + 2);
    assert.equal(page.requests.filter((request) => request === 'POST /api/staff/matches/list').length, 2, 'one look and one save');
    await page.sees(W + ' .cd-role', 'Tester ' + size);
    // A CSV file without a line of names, with the day first as in Ireland; the second time everything is there.
    await page.click(W + ' .cd-fold > summary', 'Add several');
    await page.upload(FORM + ' input[type="file"]', 'old.csv', new TextEncoder().encode(`"Theta, ${size}",Nurse,https://theta.example/${size},13/1/2026,rejected\r\n"Theta, ${size}",Nurse,,13/1/2026,rejected\r\n`));
    await page.sees(FORM + ' button', 'Add 1 application');
    assert.match((await page.text(FORM)).replace(/\s+/g, ' '), /13 Jan 2026 ?Unsuccessful.*Twice in this list/);
    // More than fits.
    await page.type(FORM + ' textarea', Array.from({ length: 201 }, (_, index) => 'Co ' + index + '\tClerk\t\t1/1/2026\tSent').join('\n'));
    await page.click(FORM + ' button', 'Read the rows');
    await page.sees(FORM + ' .cd-said', '201 rows are too many');
    await page.press('Escape'); await page.gone(W + '[open]');

    // ---------- The search ----------
    await page.click('#s-search');
    await page.sees(P + ' input');
    page.requests.length = 0;
    await page.type(P + ' input', 'zebra');
    await page.sees(P + ' li', 'Buyer at Zebra Foods');
    assert.equal(page.requests.filter((request) => request.startsWith('GET /api/staff/search')).length, 1, 'one question for one word');
    const rows = await page.run(`[...document.querySelectorAll('${P} li')].map((row) => row.innerText.replace(/\\s+/g, ' ').trim())`);
    assert.equal(rows.length, 3); assert(rows.some((row) => /Ben Demo · Waiting for the team/.test(row)) && /Zebra Foods 2 roles$/.test(rows[2]), rows.join(' | '));
    await fits(page, P, phone);
    await picture(page, 'q1-search-' + size);
    // A late answer for older words does not replace a newer one.
    browser.late('olga', 'GET /api/staff/search', 1500);
    await page.type(P + ' input', 'tester');
    await page.until("performance.getEntriesByType('resource').length > 0 && new Promise((done) => setTimeout(() => done(true), 400))", 'the question is on its way');
    browser.late('olga', 'GET /api/staff/search');
    await page.type(P + ' input', 'gamma');
    await page.sees(P + ' li', 'Clerk at Gamma');
    await page.run('new Promise((done) => setTimeout(() => done(1), 1600))');
    assert.doesNotMatch(await page.text(P + ' ul'), /Tester/);
    // An employer shows its roles, and a role opens in the window of the customer.
    await page.type(P + ' input', 'zebra');
    await page.click(P + ' li', '2 roles');
    await page.until(`document.querySelectorAll('${P} li').length === 2`, 'the roles of the employer');
    await page.click(P + ' li', 'Ada Demo');
    await page.sees(W + ' .cd-role[open]', 'Zebra Foods');
    assert.equal(await page.text(W + ' #cd-ws-title'), 'Ada Demo');
    await page.press('Escape'); await page.gone(W + '[open]');

    // ---------- Today without a goal ----------
    await page.sees('#cd-board tr[data-board-customer="ada"] .cb-goal-pick');
    assert.match((await page.run(`document.querySelector('#cd-board tr[data-board-customer="ada"] .cb-today-cell > span').textContent`)), /^\d+$/, 'no goal, so no word of');
    await page.quiet(); await page.run(`document.querySelector('#cd-board .cb-table').scrollIntoView(); 1`); await picture(page, 'q1-goal-' + size);
    assert.deepEqual(page.problems, []);
    await page.close();
  }
} finally { await browser.close(); }
console.log('Applications from before as a list, and the search for roles and employers.');
