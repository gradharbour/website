import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// The dashboard of one customer and of all of them (server/customer-board.mjs, dist/staff-board.js): every number against the same number counted
// alone, who may read it, who is left out, and that what a number opens holds as many lines as it says. Then the same in a real Chrome at 1280
// and at 390. Synthetic people only. SLOW=900 slows the answers, WIDE=1 makes the letters wider.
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
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const people = Object.fromEntries(['olga', 'anna', 'alf', 'bea', 'ada', 'ben'].map((id) => [id, { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' }]));
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
const later = (day, days) => new Date(Date.parse(day + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const monday = later(today, -((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7)), now = new Date().toISOString();
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
let ip = 1;
async function get(path, status = 200, who = 'olga') {
  const response = await worker.fetch(new Request(origin + path, { headers: { origin, ...people[who], 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
  const answer = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(answer).slice(0, 300));
  return answer;
}

// ---------- Ada and Ben are customers, Cleo's account is being deleted, and Anna of the team has an account of her own ----------
for (const [who, role, access] of [['anna', 'admin', ''], ['alf', 'bookings', 'applications'], ['bea', 'bookings', '']]) put('booking_access', { email: who + '@example.com', enabled: 1, role, access, updated_at: now });
for (const [id, name, lead, goal] of [['ada', 'Ada Demo', 'anna@example.com', 12], ['ben', 'Ben Demo', null, null], ['cleo', 'Cleo Demo', null, 40], ['anna', 'Anna Admin', null, 40]]) {
  put('candidates', { id, email: id + '@example.com', created_at: later(today, -90) + 'T09:00:00.000Z', lead_email: lead });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'MSc', target_roles: 'Analyst', skills: 'SQL', employment_preferences: 'Full time', updated_at: now });
  put('customer_services', { id: 's-' + id, candidate_id: id, service: 'application-support', purchased_on: later(today, -80), expires_on: later(today, 80), note: '', granted_by: 'olga@example.com', granted_at: now, updated_by: 'olga@example.com', updated_at: now });
  if (goal) put('candidate_search_preferences', { candidate_id: id, weekly_goal: goal });
}
put('service_deletion_requests', { candidate_id: 'cleo', requested_at: now });
let made = 0;
function sent(id, who, day, { url = 'https://careers.example/' + id, source = null, role = 'Data Analyst', ...more } = {}) {
  put('matches', { id: 'm-' + id, candidate_id: who, company: 'Company ' + id, role, location: 'Dublin', url, notes: '', decision: 'approved', created_at: later(day, -1) + 'T09:00:00.000Z', source });
  put('applications', { id, match_id: 'm-' + id, status: 'submitted', notes: '', evidence_url: '', submitted_on: day, created_at: ago(600 - (made += 1)), updated_at: ago(made), ...more });
}
const wrote = (id, who, category, at = now, meeting = null) => put('application_updates', { id: 'u-' + id + '-' + category, application_id: id, candidate_id: who, source: 'team', category, subject: 'About ' + id, received_at: at, added_by: 'anna@example.com', created_at: at, meeting_json: meeting && JSON.stringify(meeting) });
sent('a1', 'ada', today, { url: 'https://ie.linkedin.com/jobs/view/1', role: 'Sales Executive' });
sent('a2', 'ada', today, { url: 'https://ie.indeed.com/viewjob?jk=1', role: 'Senior Accountant' });
sent('a3', 'ada', later(today, -1), { role: 'Data Engineer', status: 'interview', first_interview_at: ago(90) });
sent('a4', 'ada', later(today, -9), { role: 'Marketing Executive' });
sent('a5', 'ada', later(today, -16), { url: 'https://www.irishjobs.ie/job/5', role: 'Junior Software Developer', status: 'rejected' });
sent('a6', 'ada', later(today, -20), { url: '', source: 'linkedin', role: 'Florist', status: 'offer', first_interview_at: ago(3000), first_offer_at: ago(200) });
sent('a7', 'ada', later(today, -33), { role: 'Customer Support Agent', follow_up_on: later(today, -2) });
sent('a8', 'ada', later(today, -60), { role: 'HR Assistant', follow_up_on: later(today, 3) });
sent('b1', 'ben', today, { role: 'Quality Engineer' }); sent('b2', 'ben', later(today, -12), { role: 'IT Technician', status: 'interview', first_interview_at: ago(4000) });
sent('c1', 'cleo', today); sent('t1', 'anna', today);
wrote('a3', 'ada', 'interview', ago(90), { start: later(today, 2) + 'T11:00:00.000Z', timeZone: 'Europe/Dublin' });
wrote('a4', 'ada', 'received', ago(400)); wrote('a5', 'ada', 'rejection', ago(80)); wrote('a6', 'ada', 'offer', ago(200)); wrote('a1', 'ada', 'info', ago(30));
wrote('b2', 'ben', 'rejection', ago(60)); wrote('c1', 'cleo', 'offer', ago(5)); wrote('t1', 'anna', 'offer', ago(4)); // Ben's interview ended with a no
const MAIL = 'e'.repeat(32);
put('employer_mails', { id: MAIL, candidate_id: 'ada', message_id: 'message-1', application_id: 'a7', sender: 'jobs@example.org', subject: 'Your application', received_at: ago(10), label: 'unclear', state: 'ask', created_at: now });
// A role that went out as an email and that the employer has not confirmed: the list of the window counts it as applied, so these numbers do too.
put('matches', { id: 'm-mail', candidate_id: 'ada', company: 'Company mail', role: 'Office Coordinator', location: 'Dublin', url: '', notes: '', decision: 'approved', created_at: ago(3000), source: null });
put('delegated_work', { id: 'm-mail', candidate_id: 'ada', vacancy_key: 'mail', vacancy_json: '{}', state: 'emailed', reason: '', permission_revision: 1, next_at: now, delivery_day: later(today, -3) });
for (const [id, about, more] of [['one', 'ada@example.com', { due_on: later(today, 1) }], ['two', 'ada@example.com', { due_on: null }], ['three', 'ada@example.com', { due_on: today, status: 'done', done_at: now }], ['four', null, {}], ['five', 'cleo@example.com', {}]]) {
  put('staff_tasks', { id: 'task-' + id, title: 'Task ' + id, status: 'todo', priority: 'normal', assignee_email: 'anna@example.com', contact_email: about, due_on: today, created_by: 'olga@example.com', created_at: now, updated_at: now, ...more });
}
put('applydesk_autopilot', { candidate_id: 'ben', running: 1, daily_cap: 8, started_at: now, updated_by: 'olga@example.com', updated_at: now });

// ---------- 1. The numbers, counted a second time in another way ----------
const all = await get('/api/staff/board'), ada = await get('/api/staff/board?customer=ada'), ben = await get('/api/staff/board?customer=ben');
const rows = sql.prepare("SELECT m.candidate_id AS who, a.id, a.submitted_on AS day, a.status FROM applications a JOIN matches m ON m.id = a.match_id").all().concat({ who: 'ada', id: 'mail', day: later(today, -3), status: 'submitted' });
// The customer's own Overview counts with dist/board-parts.js from GET /api/progress, and says the same as Operations.
const { boardNumbers } = await import('../dist/board-parts.js');
for (const [who, { totals }] of [['ada', ada], ['ben', ben]]) {
  const own = await get('/api/progress', 200, who), numbers = boardNumbers(own.applications, Date.parse(own.week.start));
  assert.deepEqual([numbers.sent, numbers.week, numbers.waiting, numbers.interviews, numbers.offers], [totals.sent, totals.week, totals.waiting, totals.interviews, totals.offers], who + ': the customer sees the numbers of Operations');
}
const ANSWERED = new Set(['a1', 'a3', 'a5', 'a6', 'b2']), REFUSED = new Set(['a5', 'b2']); // a receipt is no answer, and an email nobody has sorted is none yet
for (const [name, board, who] of [['all', all, ['ada', 'ben']], ['Ada', ada, ['ada']], ['Ben', ben, ['ben']]]) {
  const mine = rows.filter((row) => who.includes(row.who)), days = (from) => mine.filter((row) => row.day >= from).length;
  const waits = mine.filter((row) => row.status === 'submitted' && !ANSWERED.has(row.id)), { totals } = board;
  assert.deepEqual([totals.sent, totals.month, totals.today, totals.week], [mine.length, days(today.slice(0, 8) + '01'), days(today), days(monday)], name);
  assert.deepEqual([totals.waiting, totals.oldest], [waits.length, waits.map((row) => row.day).sort()[0]], name + ' waiting');
  assert.equal(totals.waitingDays, Math.round((Date.parse(today) - Date.parse(totals.oldest)) / 86400000));
  assert.deepEqual([totals.interviews, totals.interview, totals.offers, totals.offerFrom], name === 'Ben' ? [1, 0, 0, null] : [name === 'all' ? 3 : 2, 1, 1, 'Company a6'], name + ' interviews: one that ended with a no is no interview now');
  assert.deepEqual([board.days.length, board.days[6].day, board.weeks.length, board.weeks[5].from], [7, today, 6, monday]);
  for (const { day, sent: n } of board.days) assert.equal(n, mine.filter((row) => row.day === day).length, name + ' ' + day);
  for (const { from, to, sent: n, answered } of board.weeks) {
    const those = mine.filter((row) => row.day >= from && row.day <= to);
    assert.deepEqual([n, answered], [those.length, those.filter((row) => ANSWERED.has(row.id)).length], name + ' ' + from);
  }
  for (const part of ['places', 'kinds']) assert.deepEqual([board[part].reduce((n, row) => n + row.sent, 0), board[part].reduce((n, row) => n + row.answered, 0)], [mine.length, mine.filter((row) => ANSWERED.has(row.id)).length], name + ' ' + part);
}
assert.deepEqual(ada.places.map((row) => [row.name, row.sent, row.answered]), [['Company site', 4, 1], ['LinkedIn', 2, 2], ['Indeed', 1, 0], ['Other', 2, 1]]);
assert.deepEqual(Object.fromEntries([...ada.kinds, ...ben.kinds].map((row) => [row.name, row.sent])), { 'Sales and accounts': 1, Marketing: 1, Finance: 1, 'Data and analysis': 1, 'Software and IT': 1, 'Customer service': 1, 'Operations and office': 2, Other: 1, 'Engineering and science': 1 });
assert.equal(ada.kinds.at(-1).name, 'Other', 'what no rule knows comes last');
// The goal of a day is a fifth of the week's, else the most a day of a customer the tool works for.
assert.deepEqual([ada.goal, ben.goal, all.goal], [{ week: 12, day: 3 }, { week: 0, day: 8 }, { week: 12, day: 11 }]);
assert.deepEqual(ada.customers.map((one) => [one.goalOwn, one.goalAuto, one.cap, one.today]), [[null, 3, 12, ada.totals.today]]);
// A goal a day of their own wins, "a fifth" stays one, one for everybody counts for whoever has none, and without a paid service there is no goal.
{ const own = async (settings) => { sql.prepare('INSERT INTO engine_settings (candidate_id, settings_json, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(candidate_id) DO UPDATE SET settings_json = excluded.settings_json').run('ada', JSON.stringify(settings), 'olga@example.com', now); return (await get('/api/staff/board?customer=ada')); };
  const five = await own({ 'gh.day_goal': 5 }); assert.deepEqual([five.goal, five.customers[0].goalOwn, five.customers[0].goalAuto], [{ week: 12, day: 5 }, 5, 3]);
  assert.equal((await get('/api/staff/board')).goal.day, 13);
  put('crm_settings', { key: 'engine', value: JSON.stringify({ customer: { 'gh.day_goal': 4 } }), updated_by: 'olga@example.com', updated_at: now });
  assert.deepEqual([(await own({ 'gh.day_goal': 'week' })).goal.day, (await own({})).goal.day, (await get('/api/staff/board')).goal.day], [3, 4, 8]);
  sql.exec("DELETE FROM crm_settings WHERE key = 'engine'"); sql.exec("UPDATE customer_services SET removed_at = granted_at, removed_by = 'olga@example.com' WHERE candidate_id = 'ada'");
  assert.equal((await own({ 'gh.day_goal': 5 })).goal.day, 0); sql.exec("UPDATE customer_services SET removed_at = NULL, removed_by = NULL WHERE candidate_id = 'ada'"); sql.exec("DELETE FROM engine_settings WHERE candidate_id = 'ada'"); }
// ... and it is the number the customer's page and the window say.
const progress = await get('/api/staff/progress?customer=ada'), row = progress.customers.find(({ candidateId, id }) => (candidateId || id) === 'ada');
assert.deepEqual([row.appliedTotal, row.appliedThisWeek, row.interviews, row.offers], [ada.totals.sent, ada.totals.week, ada.totals.interviews, ada.totals.offers], 'the same as in Cards and Table, also with one that went out as an email');

// ---------- 2. Reminders, the newest applications and replies ----------
assert.deepEqual(ada.reminders.map((row) => [row.kind, row.what, row.day]), [['follow', 'Company a7', later(today, -2)], ['task', 'Task one', later(today, 1)], ['interview', 'Company a3', later(today, 2)], ['task', 'Task two', null]]);
assert.deepEqual([all.remindersTotal, ben.remindersTotal], [4, 0]);
assert.deepEqual(ada.newest.map((row) => row.role), ['m-a2', 'm-a1', 'm-a3', 'm-mail', 'm-a4', 'm-a5', 'm-a6', 'm-a7', 'm-a8'], 'all of them, up to 40');
assert.deepEqual(ada.newest.map((row) => row.stage), ['submitted', 'reply', 'interview', 'submitted', 'submitted', 'rejected', 'offer', 'submitted', 'submitted']);
assert.deepEqual(ada.replies.map((row) => [row.company, row.kind, row.mail]), [['Company a7', 'unclear', MAIL], ['Company a1', 'update', null], ['Company a5', 'refusal', null], ['Company a3', 'interview', null], ['Company a6', 'offer', null], ['Company a4', 'received', null]]);
assert.equal(all.replies.length, 7); assert.equal(all.replies.find((row) => row.customer === 'ben').name, 'Ben Demo');
assert(!/cleo|Cleo|Anna Admin/.test(JSON.stringify(all)), 'an account that is being deleted and one of the team are not in the numbers for everybody');
assert.deepEqual(all.customers.map((row) => [row.id, row.sent, row.week, row.waiting, row.interview, row.offers]).sort(), [['ada', 9, ada.totals.week, 5, 1, 1], ['ben', 2, ben.totals.week, 1, 0, 0]]);

// ---------- 3. The customers of one lead, and the list behind every number ----------
assert.deepEqual((await get('/api/staff/board?lead=anna%40example.com')).totals, ada.totals);
assert.deepEqual((await get('/api/staff/board?lead=nobody')).totals, ben.totals);
const list = async (asked) => (await get('/api/staff/board?' + new URLSearchParams(asked)));
for (const [name, n] of [['sent', all.totals.sent], ['waiting', all.totals.waiting], ['interview', all.totals.interview], ['interviews', all.totals.interviews], ['offers', all.totals.offers]]) {
  const { total, roles } = await list({ list: name });
  assert.deepEqual([total, roles.length], [n, n], name);
}
for (const [part, key] of [['places', 'place'], ['kinds', 'kind']]) for (const { id, sent: n, answered } of all[part]) {
  assert.equal((await list({ list: 'sent', [key]: id })).total, n, id); assert.equal((await list({ list: 'sent', [key]: id, answered: 1 })).total, answered, id);
}
for (const { from, to, sent: n } of all.weeks) assert.equal((await list({ list: 'sent', from, to })).total, n, from);
assert.equal((await list({ list: 'sent', lead: 'nobody' })).total, 2); assert.equal((await list({ list: 'sent', customer: 'ada' })).total, 9);
await get('/api/staff/board?list=toString', 422); await get('/api/staff/board?list=sent&place=moon', 422); await get('/api/staff/board?list=sent&from=yesterday', 422); await get('/api/staff/board?customer=nobody-here', 404);

// ---------- 4. When the tool works again ----------
assert.equal(ada.customers[0].nextRun, null, 'nobody started it for Ada');
assert.equal(ben.tool.known, false);
const next = async () => (await get('/api/staff/board?customer=ben')).customers[0].nextRun;
assert(['open', 'later'].includes((await next()).state), 'the hours of every customer are 8 to 22');
put('engine_settings', { candidate_id: 'ben', settings_json: JSON.stringify({ 'schedule.slots': [{ start: '00:00', end: '24:00' }] }), updated_by: 'olga@example.com', updated_at: now });
assert.equal((await next()).state, 'open');
const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], tomorrow = later(today, 1);
sql.prepare('UPDATE engine_settings SET settings_json = ?').run(JSON.stringify({ 'schedule.days': [names[new Date(tomorrow + 'T12:00:00Z').getUTCDay()]], 'schedule.slots': [{ start: '09:30', end: '12:00' }] }));
const start = await next();
assert.deepEqual([start.state, new Date(start.at).toLocaleString('sv-SE', { timeZone: 'Europe/Dublin' }).slice(0, 16)], ['later', tomorrow + ' 09:30']);
put('engine_runs', { id: 'run-board-1', candidate_id: 'ben', agent: 'desk', started_at: now, beat_at: now });
assert.deepEqual(await next(), { state: 'now' });
sql.exec("DELETE FROM engine_runs");
// The CV is read and nobody confirmed its facts yet: nothing is written before that, so the page says it. Confirmed facts with a newer draft stop nothing.
put('customer_facts', { candidate_id: 'ben', draft_text: 'Worked at Acme', draft_at: now, updated_at: now });
assert.deepEqual(await next(), { state: 'facts' });
sql.exec("UPDATE customer_facts SET confirmed_text = 'Worked at Acme', confirmed_at = '2026-01-01T00:00:00.000Z', confirmed_by = 'olga@example.com'"); assert.notEqual((await next()).state, 'facts');
sql.exec('DELETE FROM customer_facts');
// An order that ended without any work: the page says why, until there is a newer one.
const missed = async () => (await get('/api/staff/board?customer=ben')).customers[0].missed, ran = (state, message) => put('engine_orders', { candidate_id: 'ben', kind: 'run', match_id: '', asked_by: 'olga@example.com', asked_at: now, expires_at: later(today, 1), state, message, done_at: state === 'waiting' ? null : now });
assert.equal(await missed(), null);
ran('failed', 'No work for this customer now: the service is over'); assert.equal(await missed(), 'No work for this customer now: the service is over');
ran('done', null); assert.equal(await missed(), null);
sql.exec('DELETE FROM engine_orders');

// ---------- 5. Owners and admins only, a handful of calls, and through indexes ----------
await get('/api/staff/board', 200, 'anna'); for (const who of ['alf', 'bea', 'ada']) { await get('/api/staff/board', 403, who); await get('/api/staff/board?customer=ada', 403, who); await get('/api/staff/board?list=sent', 403, who); }
for (const path of ['/api/staff/board', '/api/staff/board?customer=ada', '/api/staff/board?list=sent']) { calls = 0; await get(path); assert(calls <= 8, path + ' used ' + calls + ' database calls'); }

// ---------- 6. The same in a real browser ----------
const browser = await openBrowser('customer-board', { worker, env, people });
if (!browser) { console.log('Skipped the screens of the dashboards: no Chrome on this computer.'); process.exit(0); }
const openAt = async (path, shape) => {
  const page = await browser.open('olga', path, shape);
  if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1");
  return page;
};
const texts = (page, css) => page.run(`[...document.querySelectorAll('${css}')].map((node) => node.textContent.replace(/\\s+/g, ' ').trim())`);
const fits = async (page, css, phone) => {
  assert.equal(await page.run(`document.documentElement.scrollWidth <= innerWidth && (document.querySelector('.cd-ws-body')?.scrollWidth || 0) <= (document.querySelector('.cd-ws-body')?.clientWidth || 0)`), true, css + ' scrolls sideways');
  assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(.cd-ws-card, .cb-tile, .cb-card)')].filter((node) => node.checkVisibility() && node.scrollWidth > node.clientWidth + 1).map((node) => node.className + ' ' + node.textContent.slice(0, 60))`), [], 'something is wider than its card');
  if (phone) assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(button, summary, select, a)')].filter((node) => node.checkVisibility() && node.getBoundingClientRect().height < 43.5).map((node) => node.className + ' ' + node.textContent.slice(0, 40))`), [], 'too small for a finger');
};
const tiles = (board) => [['Applications sent', board.totals.sent], ['Interview stage', board.totals.interview], ['Offers', board.totals.offers], ['Awaiting reply', board.totals.waiting]].map(([name, value]) => name + ' ' + value);
const tilesOf = (page, css) => page.run(`[...document.querySelectorAll('${css} .cb-tile')].map((tile) => tile.querySelector('.cb-tile-name').textContent + ' ' + tile.querySelector('strong').textContent)`);
const picture = async (page, name) => { if (process.env.PICTURES) await writeFile(process.env.PICTURES + '/' + name + '.png', Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
// A phone and a tablet on their side: nothing scrolls sideways, every button is large enough for a finger, and most of a window is left for what stands in it.
const sideways = (page, css, name) => page.sideways(async (size) => {
  await picture(page, name + '-' + size); await fits(page, css, true);
  const room = await page.run(`(() => { const [box, head] = ['.cd-ws-body', '.cd-ws-top'].map((part) => document.querySelector('${css} ' + part)?.getBoundingClientRect()); return box ? (box.bottom - head.bottom) / innerHeight : 1; })()`);
  assert(room > .5, name + ', ' + size + ': only ' + Math.round(room * 100) + '% of the screen is left under the head of the window');
});
// The news of what another teammate did: the line of the log that tells them, and the page asks now.
const news = async (page, customer) => { put('staff_activity', { actor_id: 'anna', actor_email: 'anna@example.com', action: 'Application recorded', subject_id: customer, candidate_id: customer, occurred_at: now }); await page.run('document.dispatchEvent(new Event("visibilitychange"))'); };
try {
  for (const [size, shape] of Object.entries({ desk: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    const phone = size === 'phone', all = await get('/api/staff/board'), ada = await get('/api/staff/board?customer=ada'), B = '#cd-board', W = '.cd-ws';
    // ---------- Everybody ----------
    const page = await openAt('/staff#customers', shape);
    await page.sees(B + ' .cb-table', 'Ada Demo');
    assert.deepEqual(await tilesOf(page, B), tiles(all));
    assert.deepEqual(await texts(page, B + ' .cb-grid h3'), ['Today', 'Reminders', 'Latest applications', 'Inbox replies', 'Applications by week', 'Where we applied', 'Kind of job']);
    assert.equal(await page.run(`document.querySelector('${B} .cb-ring').getAttribute('aria-label')`), all.totals.today + ' of ' + all.goal.day + ' sent today');
    assert.equal(await page.run(`document.querySelectorAll('${B} .cb-week .ch-plot li').length`), 7);
    assert((await texts(page, B + ' .cb-line')).filter((text) => /Ada Demo|Ben Demo/.test(text)).length === all.reminders.length + all.newest.length + all.replies.length, 'every line says whose it is');
    assert.equal(await page.run(`document.querySelector('#cd-lists').checkVisibility()`), false, 'no number twice: the totals of the cards are not here');
    await fits(page, B, phone); if (phone) await sideways(page, B, 'board');
    // What a number opens holds as many lines as it says, and a line opens its role.
    await page.click(B + ' .cb-tile', 'Awaiting reply');
    await page.sees('.d-sheet .cb-list li');
    assert.equal((await texts(page, '.d-sheet .cb-list li')).length, all.totals.waiting);
    await fits(page, '.d-sheet .cb-list', phone);
    await page.click('.d-sheet .cb-line', 'Company b1');
    await page.sees(W + ' .cd-role[open]', 'Quality Engineer');
    assert.equal(await page.text(W + ' #cd-ws-title'), 'Ben Demo');
    await page.press('Escape'); await page.gone(W + '[open]');
    // One line for each customer, and the dropdown Lead narrows all of it.
    assert.deepEqual((await texts(page, B + ' .cb-table .cd-name')).sort(), ['Ada Demo', 'Ben Demo']);
    await page.pick('#cd-board-lead', 'anna@example.com');
    await page.until(`document.querySelectorAll('${B} .cb-table tbody tr').length === 1`, 'the customers of Anna');
    assert.deepEqual(await tilesOf(page, B), tiles(ada));
    await page.pick('#cd-board-lead', '');
    await page.until(`document.querySelectorAll('${B} .cb-table tbody tr').length === 2`, 'everybody again');
    // The goal of a day is chosen in the line of the customer, and the ring and the line of the week follow.
    const G = B + ' tr[data-board-customer="ada"] .cb-goal-pick', goalOf = () => page.run(`document.querySelector('${B} .cb-ring').getAttribute('aria-label')`);
    await page.pick(G, '6');
    await page.until(`document.querySelector('${B} .cb-ring').getAttribute('aria-label') === '${all.totals.today} of ${all.goal.day + 3} sent today'`, 'the new goal');
    assert.equal(JSON.parse(sql.prepare("SELECT settings_json AS s FROM engine_settings WHERE candidate_id = 'ada'").get().s)['gh.day_goal'], 6);
    await page.pick(G, '');
    await page.until(`document.querySelector('${B} .cb-ring').getAttribute('aria-label') === '${all.totals.today} of ${all.goal.day} sent today'`, 'the goal worked out by itself: ' + await goalOf());
    // The view is remembered on this computer.
    await page.click('#cd-view-table'); await page.sees('#founder-customers tr[data-customer="ada"]'); await page.reload(); await page.sees('#founder-customers tr[data-customer="ada"]');
    await page.click('#cd-view-dashboard'); await page.sees(B + ' .cb-table', 'Ada Demo');

    // ---------- One customer ----------
    await page.click(B + ' .cb-table .cd-name', 'Ada Demo');
    await page.sees(W + ' .cb-grid', 'From found to offer');
    assert.deepEqual(await tilesOf(page, W), tiles(ada));
    assert.deepEqual(await texts(page, W + ' .cb-grid h3'), ['Today', 'Reminders', 'Latest applications', 'Inbox replies', 'Applications by week', 'Where we applied', 'Kind of job', 'From found to offer']);
    await page.pick(W + ' .cb-goal-pick', '20');
    await page.until(`document.querySelector('${W} .cb-ring').getAttribute('aria-label') === '${ada.totals.today} of 20 sent today'`, 'the goal in the window');
    assert.match(await page.text(W), /The tool makes at most 12 CVs a day/, 'a goal over the most CVs a day is told');
    await page.pick(W + ' .cb-goal-pick', '');
    await page.until(`document.querySelector('${W} .cb-ring').getAttribute('aria-label') === '${ada.totals.today} of 3 sent today'`, 'the goal in the window, worked out again');
    assert.match(await page.text(W + ' .cb-goal'), new RegExp('This week\\s*' + ada.totals.week + ' of 12'));
    if (!phone) assert(await page.run(`document.querySelector('${W}').getBoundingClientRect().width > innerWidth - 60 && document.querySelector('${W}').getBoundingClientRect().height > innerHeight - 40`), 'the window is nearly as large as the page');
    assert.equal(await page.run(`getComputedStyle(document.querySelector('${W} .cb-grid')).gridTemplateColumns.split(' ').length`), phone ? 1 : 3);
    await fits(page, W, phone); if (phone) await sideways(page, W, 'window');
    const back = async () => { await page.click(W + ' [role="tab"]', 'Overview'); await page.sees(W + ' .cb-grid', 'From found to offer'); };
    const roles = (n, what) => page.until(`document.querySelectorAll('${W} .cd-role').length === ${n} && !document.querySelector('${W} .cb-grid')`, what + ': ' + n + ' roles');
    for (const [name, n] of [['Applications sent', ada.totals.sent], ['Interview stage', ada.totals.interview], ['Offers', ada.totals.offers], ['Awaiting reply', ada.totals.waiting]]) { await page.click(W + ' .cb-tile', name); await roles(n, name); await back(); }
    // The long list scrolls inside its card, and every card of a list or a graph can be shown large and small again.
    const card = (title) => `[...document.querySelectorAll('${W} .cb-grid .cd-ws-card')].find((node) => node.querySelector('h3')?.textContent === '${title}')`;
    assert.deepEqual(await page.run(`(() => { const list = ${card('Latest applications')}.querySelector('.cb-scroll'); list.scrollTop = 999; return [list.querySelectorAll('.cb-line').length, list.scrollTop > 0, list.tabIndex, list.getAttribute('aria-label')]; })()`), [ada.newest.length, true, 0, 'Latest applications, ' + ada.newest.length + ' lines']);
    await page.run(`${card('Latest applications')}.scrollIntoView({ block: 'center' })`); await page.quiet(); await picture(page, 'lists-' + size);
    const large = async (title) => { await page.click(W + ` [aria-label="Show large: ${title}"]`); await page.sees('dialog.lg[open] h3', title); await page.quiet(); };
    await large('Latest applications');
    assert.deepEqual(await page.run(`(() => { const box = document.querySelector('dialog.lg'), list = box.querySelector('.cb-scroll'); return [list.scrollHeight <= list.clientHeight + 1, box.scrollWidth <= box.clientWidth, box.getBoundingClientRect().right <= innerWidth, box.scrollHeight - list.offsetHeight < 140, Boolean(${card('Latest applications')})]; })()`), [true, true, true, true, false], 'all lines stand in the large one');
    await fits(page, 'dialog.lg', phone); if (phone) await sideways(page, 'dialog.lg', 'large-list');
    await picture(page, 'large-list-' + size);
    await page.press('Escape'); await page.gone('dialog.lg[open]');
    assert.deepEqual(await page.run(`[document.querySelector('${W}').open, ${card('Latest applications')}.contains(document.activeElement), document.activeElement.getAttribute('aria-label')]`), [true, true, 'Show large: Latest applications'], 'the window stays, and the keyboard is where it was');
    await large('Latest applications'); await page.click('dialog.lg .lg-button'); await page.gone('dialog.lg[open]');
    await large('Latest applications'); await page.click('dialog.lg .cb-line', 'Company a4'); await page.gone('dialog.lg[open]'); await page.sees(W + ' .cd-role[open]', 'Marketing Executive'); await back();
    assert.deepEqual(await page.run(`[...document.querySelectorAll('${W} .cb-grid .lg-button')].map((node) => node.getAttribute('aria-label').slice(12))`), ['Reminders', 'Latest applications', 'Inbox replies', 'Applications by week', 'Where we applied', 'Kind of job', 'From found to offer']);
    await large('Applications by week');
    await picture(page, 'large-graph-' + size); if (phone) await sideways(page, 'dialog.lg', 'large-graph');
    await page.click('dialog.lg .ch-key', 'sent'); await page.gone('dialog.lg[open]'); await roles(ada.weeks.reduce((sum, row) => sum + row.sent, 0), 'from the large graph'); await back();
    // On a tablet all buttons of the head stand in one line.
    if (!phone) {
      const wide = (width, height) => page.ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await wide(768, 1024); await page.quiet();
      assert.equal(await page.run(`new Set([...document.querySelectorAll('${W} .cd-ws-side > *, ${W} .cd-ws-close')].map((node) => { const { top, height } = node.getBoundingClientRect(); return Math.round((top + height / 2) / 8); })).size`), 1, 'one line of buttons');
      await picture(page, 'window-tablet'); await wide(shape.width, shape.height); await page.quiet();
    }
    // Without a connected mailbox the button leads to where it is connected.
    await page.click(W + ' .cd-ws-side button', 'Mailbox'); await page.sees(W + ' .cd-ws-card', 'Job mailbox'); await back();
    await picture(page, 'window-' + size);
    // A bar opens exactly what it counts, and says so over the list.
    await page.click(`${W} .cb-week .ch-cell[aria-label*="Open the list"]`); // the first day with something
    const first = ada.days.find((day) => day.sent);
    await roles(first.sent, 'the day'); assert.match(await page.text(W + ' .cd-ws-body'), /Sent on /);
    await page.click(W + ' .gh-link-button', 'Show all of them'); await roles(ada.totals.sent, 'all of them'); await back();
    const linkedin = ada.places.find(({ id }) => id === 'linkedin'), places = `${W} .ch[aria-labelledby="ch-board-places-one"]`;
    await page.click(places + ' .ch-cell[aria-label^="LinkedIn"]'); await roles(linkedin.sent, 'LinkedIn, all of them'); await back();
    await page.click(places + ' .ch-switch'); await page.click(places + ' .ch-word[aria-label^="LinkedIn"][aria-label*="answered"]'); await roles(linkedin.answered, 'LinkedIn, answered, from the list'); await back();
    await page.click(places + ' .ch-switch');
    // The legend opens its own list over the whole graph.
    await page.click(places + ' .ch-key', 'Answered'); await roles(ada.places.reduce((sum, row) => sum + row.answered, 0), 'answered, everywhere'); await back();
    await page.click(W + ' .ch[aria-labelledby="ch-board-weeks-one"] .ch-key', 'sent'); await roles(ada.weeks.reduce((sum, row) => sum + row.sent, 0), 'sent in the six weeks'); await back();
    await page.click(W + ' .cb-line', 'Company a4'); await page.sees(W + ' .cd-role[open]', 'Marketing Executive'); await back();

    // ---------- Their pipeline ----------
    await page.click(W + ' [role="tab"]', 'Pipeline'); await page.sees(W + ' .cd-role');
    assert.match(await page.run('location.hash'), /tab=jobs/, 'the address stays');
    await page.click(W + ' .cb-views button', 'Board'); await page.sees(W + ' .cb-board .cb-card');
    assert.deepEqual(await texts(page, W + ' .cb-col h4'), ['To decide0', 'To apply0', 'Applied' + (size === 'desk' ? 6 : 7), 'Interview1', 'Offer1', 'Closed1'], 'each step with its number');
    await fits(page, W, phone);
    await page.click(W + ' [data-role="m-a4"] .cd-drop', 'More'); await page.sees('.cd-pop:popover-open', 'Set to Interview');
    await page.press('Escape');
    await page.click(W + ' [data-role="m-a4"] .cb-card-open'); await page.sees(W + ' .cd-role[open]', 'Marketing Executive');
    await page.click(W + ' [role="tab"]', 'Overview'); await page.click(W + ' [role="tab"]', 'Pipeline'); await page.sees(W + ' .cb-board', 'To decide', 'the view is remembered');
    await page.click(W + ' .cb-views button', 'List'); await page.sees(W + ' .cd-role'); await back();

    // ---------- It follows the news ----------
    if (!phone) {
      sent('live', 'ada', today, { role: 'Payroll Clerk' });
      await news(page, 'ada');
      await page.until(`document.querySelector('${W} .cb-tile strong').textContent === '${ada.totals.sent + 1}'`, 'the new application in the window');
      // A status from the menu of a card: asked first, and saved once.
      await page.click(W + ' [role="tab"]', 'Pipeline'); await page.click(W + ' .cb-views button', 'Board');
      await page.click(W + ' [data-role="m-a4"] .cd-drop', 'More'); await page.click('.cd-pop:popover-open button', 'Set to Withdrawn');
      await page.sees(W + ' [data-step="closed"] [data-role="m-a4"]');
      assert.equal(sql.prepare("SELECT status FROM applications WHERE id = 'a4'").get().status, 'withdrawn');
      assert.equal(page.dialogs.length, 1);
      sql.exec("UPDATE applications SET status = 'submitted' WHERE id = 'a4'");
      await page.click(W + ' .cb-views button', 'List');
      await page.press('Escape'); await page.gone(W + '[open]');
      // The switch and Run now stand in Today, and a run that begins shows without a press.
      sql.exec("DELETE FROM engine_orders");
      put('candidate_cvs', { candidate_id: 'ben', id: 'cv-ben', filename: 'cv.pdf', bytes: 10, created_at: now }); // without a CV and their answers there is no Run now
      put('application_permissions', { candidate_id: 'ben', mode: 'active', revision: 1, cv_id: 'cv-ben', updated_at: now, profile_json: JSON.stringify({ roles: 'Analyst', locations: 'Dublin', phone: '1', city: 'Dublin', visaType: 'citizen', noticePeriod: 'None', expectedPay: '1', educationLevel: 'master', educationSubject: 'Data', educationSchool: 'UCD', educationYear: '2024' }) });
      await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ben' } }))`);
      await page.sees(W + ' .cb-press button', 'Pause applying'); await page.sees(W + ' .cb-press button', 'Run now');
      await page.click(W + ' .cb-press button', 'Run now'); await page.sees(W + ' .cb-press .cd-said', 'Asked for.');
      assert.equal(sql.prepare("SELECT count(*) AS n FROM engine_orders WHERE candidate_id = 'ben' AND kind = 'run'").get().n, 1);
      await page.sees(W + ' .cb-today', 'Asked for, it starts when the computer is on'); await page.gone(W + ' .cb-press button', 'Run now');
      await page.click(W + ' .cb-press button', 'Pause applying'); await page.sees(W + ' .cb-press .cd-said', 'Paused.'); await page.sees(W + ' .cb-today', 'Not started');
      put('applydesk_runs', { id: 'run-ben', candidate_id: 'ben', agent: 'anna-pc', started_at: now, finished_at: now, found: 9, built: 0, errors_json: JSON.stringify(['Three adverts need words that nobody confirmed.']) });
      await page.click(W + ' .cb-press button', 'Start applying');
      // The window of Start: who, who steps in, which computer, how many, and what is missing. The work is asked for at once.
      const S = '.st-dialog'; sql.exec("DELETE FROM engine_orders"); await page.sees(S + ' .ck-list', 'Service, CV and answers are complete');
      for (const words of ['Facts from the CV are read first', 'No computer is on', 'Inbox is not connected', 'After Approve, a person fills in the form', 'The last run made no CV', 'Three adverts need words that nobody confirmed.']) await page.sees(S + ' .ck-list', words);
      // An owner lets the computers fill in the forms of this customer, from here too. The question names the customer.
      const asked = page.dialogs.length;
      await page.click(S + ' .ck button', 'Switch on'); await page.sees(S + ' .ck-list', 'After Approve, the form fills itself in'); await page.sees(S + ' .cd-said', 'Switched on.');
      assert.equal(page.dialogs.length, asked + 1);
      assert.equal(sql.prepare("SELECT json_extract(value, '$.windowFor[0]') AS who FROM crm_settings WHERE key = 'applydesk'").get().who, 'ben');
      await page.run(`document.querySelector('${S} [name=cap]').value = '5'`);
      sql.exec("DELETE FROM applydesk_runs WHERE id = 'run-ben'");
      await page.click(S + ' button', 'Start applying'); await page.gone(S); await page.sees(W + ' .cb-press .cd-said', 'Started.');
      assert.deepEqual({ ...sql.prepare("SELECT daily_cap AS cap, computer, (SELECT count(*) FROM engine_orders WHERE candidate_id = 'ben' AND kind = 'run' AND state = 'waiting') AS orders FROM applydesk_autopilot WHERE candidate_id = 'ben'").get() }, { cap: 5, computer: null, orders: 1 });
      await page.sees(W + ' .cb-live', 'Asked for.');
      await page.click(W + ' .cb-press button', 'Who does it'); await page.sees(S + ' button', 'Save'); await page.press('Escape'); await page.gone(S); await page.sees(W + ' .cb-press button', 'Pause applying');
      assert.equal(sql.prepare("SELECT running FROM applydesk_autopilot WHERE candidate_id = 'ben'").get().running, 1);
      await page.press('Escape'); await page.gone(W + '[open]');
      // The computer read the CV and stopped for a person: the page says so and leads there, and one press confirms the facts and lets the work go on.
      sql.exec("DELETE FROM engine_orders");
      put('customer_facts', { candidate_id: 'ben', draft_text: '**DRAFT, to be confirmed.** From their own CV.\n\n## Experience (to be confirmed)\n\n### Analyst | Acme, Dublin | Jan 2020 - Mar 2023', draft_at: now, draft_cv_id: 'cv-ben', updated_at: now });
      await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ben' } }))`); await page.sees(W + ' .cb-press button', 'Pause applying');
      await page.sees(W + ' .cb-live', 'Confirm its facts once'); await page.sees(W + ' .cb-today', 'When the facts are confirmed'); await page.gone(W + ' .cb-press button', 'Run now');
      await page.quiet(); await picture(page, 'facts-overview'); await sideways(page, W, 'facts-overview');
      await page.click(W + ' .cb-live button', 'Look and confirm'); await page.sees(W + ' .cd-fact-text', 'Analyst | Acme');
      assert.equal((await page.text(W + ' .cd-fact-text')).includes('to be confirmed'), false);
      await page.run(`[...document.querySelectorAll('${W} button')].find((node) => node.textContent === 'Confirm').scrollIntoView({ block: 'center' })`); await page.quiet(); await picture(page, 'facts-confirm'); await sideways(page, W, 'facts-confirm');
      await page.click(W + ' button.primary', 'Confirm'); await page.sees(W + ' .cd-ws-status', 'The next free computer goes on with this customer now.');
      assert.deepEqual({ ...sql.prepare("SELECT f.confirmed_by AS who, (SELECT count(*) FROM engine_orders WHERE candidate_id = 'ben' AND kind = 'run' AND state = 'waiting') AS orders FROM customer_facts f WHERE f.candidate_id = 'ben'").get() }, { who: 'olga@example.com', orders: 1 });
      // Adverts ask for skills that no fact says. The window of Start says so and leads there. Only what somebody presses goes in, and the work goes on at once.
      sql.exec("DELETE FROM engine_orders");
      const thin = (id, words) => { put('matches', { id: 'm-thin-' + id, candidate_id: 'ben', company: 'Thin ' + id, role: 'Data Analyst', location: 'Dublin', url: 'https://jobs.example/thin-' + id, notes: '', decision: 'pending', created_at: now });
        return { kind: 'fact', matchId: 'm-thin-' + id, text: 'The facts are too thin for this advert: it can reach 71 on ATS Hound, 85 is the lowest. Confirm what is true: ' + words }; };
      put('engine_runs', { id: 'run-thin-1', candidate_id: 'ben', agent: 'desk', state: 'done', started_at: now, beat_at: now, finished_at: now, waits_json: JSON.stringify([thin(1, 'Power BI, dbt, stakeholder reporting'), thin(2, 'Power BI, Kafka')]) });
      await page.click(W + ' [role="tab"]', 'Overview'); await page.click(W + ' .cb-press button', 'Who does it'); await page.sees(S + ' .ck-list', 'Adverts ask for 4 skills that no fact says');
      await page.quiet(); await picture(page, 'start-words');
      await page.click(S + ' .ck button', 'Look'); await page.gone(S); await page.sees(W + ' .cd-words', 'Power BI');
      await page.click(W + ' .cd-word', 'Kafka'); await page.click(W + ' .cd-word', 'Kafka'); await page.click(W + ' .cd-word', 'Power BI'); await page.click(W + ' .cd-word', 'dbt');
      await page.run(`document.querySelector('${W} .cd-words').scrollIntoView({ block: 'center' })`); await page.quiet(); await picture(page, 'facts-words'); await sideways(page, W, 'facts-words');
      await page.click(W + ' [data-words]', 'Add 2 true skills'); await page.sees(W + ' .cd-ws-status', 'Added. The next free computer goes on with this customer now.');
      await page.gone(W + ' .cd-word', 'Power BI'); await page.sees(W + ' .cd-word', 'Kafka');
      assert.deepEqual({ ...sql.prepare("SELECT f.confirmed_text AS text, (SELECT count(*) FROM engine_orders WHERE candidate_id = 'ben' AND kind = 'run' AND state = 'waiting') AS orders FROM customer_facts f WHERE f.candidate_id = 'ben'").get() }, { text: '## Experience\n\n### Analyst | Acme, Dublin | Jan 2020 - Mar 2023\n\n## Skills\n- Power BI, dbt', orders: 1 });
      sql.exec("DELETE FROM matches WHERE id LIKE 'm-thin-%'; DELETE FROM engine_runs WHERE id = 'run-thin-1'");
      await page.click(W + ' [role="tab"]', 'Overview'); await page.sees(W + ' .cb-live', 'Asked for.');
      put('engine_runs', { id: 'run-board-2', candidate_id: 'ben', agent: 'desk', started_at: now, beat_at: new Date().toISOString() });
      await page.run('document.dispatchEvent(new Event("visibilitychange"))'); await page.sees(W + ' .cb-today', 'Working now'); await page.sees(W + ' .cb-live', 'desk is at work');
      sql.exec("DELETE FROM engine_runs");
      await page.press('Escape'); await page.gone(W + '[open]');
      await page.run('const real = Date.now.bind(Date); Date.now = () => real() + 10 * 60000; document.dispatchEvent(new Event("visibilitychange"))');
      await page.until(`document.querySelector('${B} .cb-tile strong').textContent === '${all.totals.sent + 1}'`, 'and on the dashboard of all of them');
    }
    assert.deepEqual(page.problems, []);
    await page.close();
    console.log('Passed the dashboards at ' + shape.width + ' px.');
  }
} finally { await browser.close(); }

console.log('Customer dashboard check passed.');
