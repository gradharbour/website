import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// My work and giving work in a real Chrome (server/team-work.mjs, dist/staff-my-work.js, dist/staff-give.js), as three teammates use it: the
// list, the keyboard alone, from one role to the next, what one person changes in the other's open page, and what "bookings" sees. Fictional
// example.com people. The clock is the real one, because the pages ask for news by it, so each due day is written down here.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) { return new Statement(this.query, args); }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { return this.read().results[0] || null; }
  all() { return this.read(); }
  run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32),
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const one = (query, ...args) => sql.prepare(query).get(...args);
const iso = (hours = 0) => new Date(Date.now() - hours * 3600000).toISOString();
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });

// ---------- The team and its work ----------
for (const [email, role] of [['anna@example.com', 'admin'], ['bea@example.com', 'bookings']]) put('booking_access', { email, enabled: 1, role, updated_at: iso(900) });
const customer = (id, name) => {
  put('candidates', { id, email: id + '@example.com', created_at: iso(900) });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: iso(900) });
  put('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaExpiry":"' + day(700) + '"}', updated_at: iso(900) });
  put('customer_services', { id: 'service-' + id, candidate_id: id, service: 'application-support', purchased_on: day(-60), expires_on: day(300), granted_by: 'olga@example.com', granted_at: iso(900), updated_by: 'olga@example.com', updated_at: iso(900) });
};
const role = (id, who, more = {}, looked = true) => {
  put('matches', { id, candidate_id: who, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/' + id, notes: '', decision: 'pending', created_at: iso(50) });
  put('applydesk_queue', { match_id: id, candidate_id: who, state: 'ready-to-decide', state_at: iso(30), updated_at: iso(30), ...more });
  if (looked) put('automation_state', { key: 'applydesk-open:' + id, value: 'anna@example.com', updated_at: iso(2) }); // somebody looked: the advert is still open
};
const task = (id, more = {}) => put('staff_tasks', { id, title: 'Task ' + id, status: 'todo', priority: 'normal', created_by: 'olga@example.com', created_at: iso(9), updated_at: iso(9), ...more });
customer('ada', 'Ada Demo');
customer('ben', 'Ben Demo');
role('a-1', 'ada', { due_on: day(-3) });
role('a-2', 'ada', { due_on: day(-2) }, false); // nobody looked at its advert
role('a-3', 'ada', { due_on: day(-1) });
role('b-1', 'ben', { due_on: day(5) });
put('support_messages', { id: 'question', candidate_id: 'ben', message: 'When do you send the next one?', created_at: iso(1) });
put('public_enquiries', { id: 'visitor', reply_email: 'visitor@example.com', customer_name: 'Vera Visitor', message: 'Hello, what do you offer?', created_at: iso() }); // just now: an hour ago would be yesterday, right after midnight
task('one', { due_on: day(0), assignee_email: 'olga@example.com' });
task('two', { due_on: day(0), assignee_email: 'olga@example.com' });
task('desk', { due_on: day(0), assignee_email: 'bea@example.com' });

const browser = await openBrowser('My work', { worker, env, people: { olga: person('olga'), anna: person('anna'), bea: person('bea') } });
if (!browser) { console.log('my work: no local Chrome, skipped.'); process.exit(0); }
const LINE = '#my-work .wk-line', line = (id) => `${LINE}[data-id="${id}"]`, option = '.wk-float [role="option"]', queued = (id) => `#apply-queue .aq-row[data-match="${id}"]`;
const ids = (page) => page.run(`[...document.querySelectorAll('${LINE}')].map((node) => node.dataset.id)`);
const here = (page) => page.run("document.activeElement.closest('.wk-line')?.dataset.id ?? document.activeElement.textContent.trim()");
const asksForWork = (page) => page.requests.filter((text) => text.startsWith('GET /api/staff/work')).map((text) => text.slice('GET /api/staff/work'.length));
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// "More" of a role. The list can be drawn again between the press and the release of the mouse, and then the press is lost, as for a person, who presses again.
const more = async (page, row) => {
  const open = () => page.run(`[...document.querySelectorAll('${row} button[aria-expanded="true"]')].some((node) => node.textContent === 'More')`); // "Details" is open too
  for (let turn = 0; turn < 5; turn += 1) {
    await page.click(row + ' button', 'More');
    for (const end = Date.now() + 1500; Date.now() < end; await wait(50)) if (await open()) return;
  }
  assert.fail('"More" does not open at ' + row);
};
// News comes with the next question of an open page: after 15 seconds at most while somebody uses it.
const arrives = async (page, expression, what) => {
  const end = Date.now() + 20000;
  while (!await page.run(expression)) { assert.ok(Date.now() < end, what + ' did not come within 20 seconds'); await wait(200); }
};
const fits = async (page, what) => {
  assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, what + ': the page scrolls sideways');
  assert.deepEqual(page.problems, [], what);
};
try {
  // ---------- Nothing given, no lead: everything is on the shared list, once ----------
  const olga = await browser.open('olga', '/staff');
  await olga.sees(LINE);
  assert.equal(await olga.run("document.querySelector('.s-view.is-active').id"), 'my-work', 'the first page of Operations');
  assert.deepEqual((await ids(olga)).sort(), ['task one', 'task two'], 'what somebody has stands with them');
  await olga.click('[data-part="shared"] h3 button', 'Show');
  await olga.sees(line('role a-1'));
  assert.deepEqual((await ids(olga)).sort(), ['role a-1', 'role a-2', 'role a-3', 'role b-1', 'support question', 'task one', 'task two', 'website visitor']);
  // The Overview is drawn when it is opened, so it is opened first.
  const overview = await browser.open('olga', '/staff#today');
  await overview.sees('#today #cc-firm');
  assert.equal(await overview.run("document.querySelectorAll('#today .cc-actions, #cc-actions, #founder-actions').length"), 0, 'no second list of things to do');
  await fits(overview, 'Overview');
  await overview.close();

  // ---------- The keyboard alone ----------
  await olga.run(`document.querySelector('${line('role a-1')}').focus()`);
  await olga.press(' ');
  await olga.press('ArrowDown');
  await olga.press(' ');
  assert.equal(await here(olga), 'role a-2');
  assert.match(await olga.text('#my-work .wk-bar'), /^2 chosen/);
  await olga.press('Escape');
  await olga.gone('#my-work .wk-bar');
  assert.equal(await here(olga), 'role a-2', 'the place in the list stays');
  await olga.press('g');
  await olga.sees(option, 'Anna');
  await olga.press('Escape');
  await olga.gone(option);
  await olga.until("document.activeElement.dataset.id === 'role a-2'", 'the line that had the keyboard, after Escape');
  assert.equal(one("SELECT assignee_email AS own FROM applydesk_queue WHERE match_id = 'a-2'").own, null);
  await olga.press('Enter');
  await olga.sees(queued('a-2'));
  // Opened with the keyboard, the role has it, and My work gives it back to the line it was opened from, or to the one in its place.
  await olga.until("document.activeElement.matches('.aq-row[data-match=\"a-2\"] .aq-details')", 'the keyboard at the opened role');
  assert.equal(one("SELECT taken_by AS who FROM applydesk_queue WHERE match_id = 'a-2'").who, null, 'opening a role takes nothing');
  await olga.run("location.hash = '#my-work'");
  await olga.sees(line('task one'));
  await olga.until("document.activeElement.dataset.id === 'role a-2'", 'the keyboard at the line it left');

  // ---------- One person's change in the other's open page ----------
  const anna = await browser.open('anna', '/staff', { width: 390, height: 844 });
  await anna.sees('#my-work .empty', 'You have nothing to do now');
  await anna.click('#my-work select', undefined);
  await anna.press('Escape');
  anna.requests.length = 0;
  olga.requests.length = 0;
  // A task: Olga ticks nothing, uses the menu of the line. It leaves her list at once, from the answer.
  await olga.run(`document.querySelector('${line('task two')}').focus()`);
  await olga.press('g');
  await olga.click(option, 'Anna');
  await olga.gone(line('task two'));
  assert.deepEqual(asksForWork(olga).filter((query) => !query.startsWith('/')), [], 'an own change comes from its own answer');
  await arrives(anna, `Boolean(document.querySelector('${line('task two')}'))`, 'the task Olga gave');
  // The first question. At midnight the whole list is read again for the new day, and that can be now.
  assert.match(asksForWork(anna)[0] || '', /[?&](kinds|customers)=/, 'only that kind is read again: ' + asksForWork(anna));
  // Control has no list of leads, but the window of a customer opens over it and names the lead. It is open here at two people.
  const LEAD = '.cd-ws .cd-ws-lead .cd-drop';
  const control = {};
  for (const who of ['olga', 'anna']) {
    control[who] = await browser.open(who, '/staff#control');
    await control[who].click('#control .cd-name', 'Ada Demo');
    await control[who].sees(LEAD, 'Nobody');
  }
  // The lead of a customer: their roles follow, and only this customer is read.
  await olga.run("location.hash = '#customers'");
  await olga.click('#cd-view-table');
  await olga.click('#customers tr[data-customer="ada"] .cd-lead');
  anna.requests.length = 0;
  await olga.click(option, 'Anna');
  await olga.sees('#customers tr[data-customer="ada"] .cd-lead', 'Anna');
  await arrives(anna, `['a-1', 'a-2', 'a-3'].every((id) => document.querySelector('[data-part="late"] .wk-line[data-id="role ' + id + '"]'))`, 'the roles of the customer Anna leads now');
  assert.match(asksForWork(anna)[0] || '', /customers=ada/, 'only this customer is read again: ' + asksForWork(anna));
  for (const [who, page] of Object.entries(control)) await arrives(page, `document.querySelector('${LEAD}')?.textContent === 'Anna'`, 'the new lead in the window over Control of ' + who);
  // Given on in that window: it says so at once there, and in the list of customers another page has open.
  await control.anna.click(LEAD);
  await control.anna.click(option, 'Olga');
  await control.anna.sees(LEAD, 'Olga');
  await arrives(olga, "document.querySelector('#customers tr[data-customer=\"ada\"] .cd-lead').textContent.includes('Olga')", 'the lead in Customers, changed over Control');
  await arrives(control.olga, `document.querySelector('${LEAD}')?.textContent === 'Olga'`, 'the lead in the other window over Control');
  await control.anna.click(LEAD);
  await control.anna.click(option, 'Anna');
  await control.anna.sees(LEAD, 'Anna');
  await arrives(anna, `['a-1', 'a-2', 'a-3'].every((id) => document.querySelector('[data-part="late"] .wk-line[data-id="role ' + id + '"]'))`, 'the roles of the customer Anna leads again');
  for (const [who, page] of Object.entries(control)) { await fits(page, 'Control and the window of ' + who); await page.close(); }

  // ---------- From one role to the next, on a phone. The second one's advert was checked by nobody ----------
  await anna.click(line('role a-1') + ' .wk-main');
  for (const [index, id] of ['a-1', 'a-2', 'a-3'].entries()) {
    await anna.sees(queued(id));
    const row = [one('SELECT taken_by AS who FROM applydesk_queue WHERE match_id = ?', id).who, Boolean(one('SELECT 1 FROM automation_state WHERE key = ?', 'applydesk-open:' + id))];
    assert.deepEqual(row, [null, id !== 'a-2'], 'opening the next role takes nothing and says nothing about its advert');
    await anna.quiet(); // the opened role is read and moved into sight, so the button stays where it is pressed
    await anna.click(queued(id) + ' button', 'Decline');
    await anna.pick(queued(id) + ' form select', 'level');
    await anna.click(queued(id) + ' form button[type="submit"]');
    await anna.sees('.aq-next');
    assert.equal(one('SELECT decision FROM matches WHERE id = ?', id).decision, 'declined');
    if (index < 2) await anna.click('.aq-next button', 'Next');
  }
  await anna.sees('.aq-next', 'That was the last one for today');
  await fits(anna, 'the Apply queue on a phone');
  await anna.click('.aq-next a', 'Back to My work');
  await anna.sees(line('task two'));
  // The shared list stays open: it opened by itself while Anna had nothing, and does not fold when something comes.
  const hers = () => anna.run(`[...document.querySelectorAll('${LINE}')].filter((node) => !node.closest('[data-part="shared"]')).map((node) => node.dataset.id)`);
  assert.deepEqual([await hers(), (await ids(anna)).filter((id) => id.startsWith('role a'))], [['task two'], []], 'what is decided is gone');

  // ---------- "Done", and the second click of a double click ----------
  put('staff_tasks', { id: 'three', title: 'Task three', status: 'todo', priority: 'normal', created_by: 'olga@example.com', created_at: iso(1), updated_at: iso(1), due_on: day(0), assignee_email: 'anna@example.com' });
  await anna.click('#my-work .wk-tools button', 'Refresh');
  await anna.sees(line('task three'));
  const pressTwice = (first) => anna.run(`(() => { const button = document.querySelector('${LINE} .wk-main'); button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    document.querySelector('${LINE} .wk-main').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); return ${first}; })()`);
  await pressTwice(true);
  const tasks = (n) => anna.until(`document.querySelectorAll('${LINE}[data-id^="task"]').length === ${n}`, n + ' of the two tasks');
  await tasks(1);
  await anna.sees('.wk-toast', 'Done: Task');
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_tasks WHERE status = 'done'").n, 1, 'the second click answered for the next task');
  await anna.click('.wk-undo');
  await tasks(2);
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_tasks WHERE status = 'done'").n, 0);
  await fits(anna, 'My work on a phone');

  // ---------- How a call went is saved six seconds later: what is read meanwhile does not bring the call back ----------
  put('intro_calls', { id: 'call', name: 'Carla Caller', email: 'carla@example.com', starts_at: iso(0.2), created_at: iso(30), assignee_email: 'olga@example.com' });
  const calm = await browser.open('olga', '/staff');
  await calm.sees(line('call call'));
  assert.equal(await calm.run('document.querySelectorAll(\'[data-part="shared"] .wk-line\').length'), 0, 'the shared list is folded while there is own work');
  await calm.click(line('call call') + ' .wk-main', 'Showed up');
  await calm.gone(line('call call'));
  const readAgain = async (how) => {
    calm.requests.length = 0;
    await calm.run(how);
    for (const end = Date.now() + 5000; !asksForWork(calm).length; await wait(50)) assert.ok(Date.now() < end, 'nothing was read again');
    await wait(500);
  };
  await readAgain("[...document.querySelectorAll('#my-work .wk-tools button')].find((button) => button.textContent === 'Refresh').click()");
  assert.equal(await calm.run(`document.querySelectorAll('${line('call call')}').length`), 0, 'the call came back while its outcome waits to be saved');
  await readAgain("document.dispatchEvent(new Event('gh:inbox-changed'))");
  await calm.click('.wk-undo');
  await calm.sees(line('call call'));
  assert.equal(await calm.run(`document.querySelectorAll('${line('call call')}').length`), 1, 'once after Undo');
  assert.equal(one("SELECT status FROM intro_calls WHERE id = 'call'").status, 'booked');
  await calm.click(line('call call') + ' .wk-main', 'No-show');
  await calm.gone(line('call call'));
  // With the last own line gone, the shared list opens with what is in it, and stays open when the first of it is taken.
  await calm.click(line('task one') + ' .wk-main', 'Done');
  await calm.sees('[data-part="shared"] .wk-line');
  await calm.click('[data-part="shared"] .wk-line .wk-main', 'Give to me');
  await calm.sees('.wk-toast', 'now with Olga');
  assert.ok(await calm.run('document.querySelectorAll(\'[data-part="shared"] .wk-line\').length') > 0, 'the shared list folded under the hand');
  while (one("SELECT status FROM intro_calls WHERE id = 'call'").status !== 'no_show') await wait(200);
  await fits(calm, 'My work after a call');

  // ---------- A customer is paused in Control: their roles go, and what is left says how many wait, as a page that is opened new ----------
  sql.exec("UPDATE candidates SET lead_email = 'olga@example.com' WHERE id = 'ben'; UPDATE applydesk_queue SET due_on = '" + day(0) + "' WHERE match_id = 'b-1'");
  await calm.click('#my-work .wk-tools button', 'Refresh');
  await calm.sees('#my-work .wk-line[data-id="role b-1"][data-when="today"]');
  const waiting = () => calm.run("[...document.querySelectorAll('#my-work .wk-grey')].map((node) => node.textContent).join(' ')");
  assert.doesNotMatch(await waiting(), /wait/);
  sql.exec("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'ben'");
  await calm.run("window.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: 'ben' } }))");
  await calm.gone(line('role b-1'));
  assert.match(await waiting(), /1 role waits or is over/, 'the page that is open says it too');
  sql.exec("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'ben'");
  await calm.run("window.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: 'ben' } }))");
  await calm.sees(line('role b-1'));
  assert.doesNotMatch(await waiting(), /wait/, 'and not any more');
  sql.exec("UPDATE candidates SET lead_email = NULL WHERE id = 'ben'; UPDATE applydesk_queue SET due_on = '" + day(5) + "' WHERE match_id = 'b-1'");

  // A role that is given to somebody whose page does not know yet that they lead the customer is theirs as the lead, and nobody's for no moment.
  sql.prepare("UPDATE applydesk_queue SET assignee_email = NULL, due_on = ? WHERE match_id = 'b-1'").run(day(0));
  await calm.click('#my-work .wk-tools button', 'Refresh');
  await calm.sees('[data-part="shared"] .wk-line[data-id="role b-1"][data-when="today"]'); // the new answer, not the list from before
  sql.exec("UPDATE candidates SET lead_email = 'olga@example.com' WHERE id = 'ben'");
  await calm.click(line('role b-1') + ' .wk-main', 'Give to me');
  await calm.sees('[data-part="today"] .wk-line[data-id="role b-1"]');
  assert.doesNotMatch(await calm.text('#my-work .wk-body'), /Nobody’s/, 'a line of nobody in my own list');
  // A new answer is not drawn under somebody who is at work: the pressed line stays, and the menu stays at it. The answer of a Refresh pressed just
  // before comes while the menu is open, and the second time while the menu still asks who is on the team.
  const mark = `document.querySelector('${line('role b-1')}').dataset.before`;
  for (const [team, list] of [[0, 900], [1500, 700]]) {
    await calm.quiet();
    browser.late('olga', 'GET /api/staff/work/team', team);
    browser.late('olga', 'GET /api/staff/work', list);
    await calm.click('#my-work .wk-tools button', 'Refresh');
    await calm.run(`${mark} = 'yes'`);
    await calm.run(`document.querySelector('${line('role b-1')}').focus()`);
    await calm.press('g');
    await calm.sees(option, 'Anna');
    await wait(Math.max(0, list - team) + 400);
    assert.equal(await calm.run(mark), 'yes', 'the list was drawn anew under an open menu');
    if (!team) await calm.press('Escape');
  }
  browser.late('olga', 'GET /api/staff/work');
  // The list changes meanwhile: it is read when the menu is shut, and what I choose now still counts.
  sql.exec("UPDATE applydesk_queue SET due_on = '" + day(-1) + "' WHERE match_id = 'b-1'");
  await calm.run("window.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: 'ben' } }))");
  await calm.click(option, 'Anna');
  browser.late('olga', 'GET /api/staff/work/team');
  await calm.sees('.wk-toast', 'now with Anna');
  // Undo after somebody else changed it takes nothing back, and says so.
  sql.exec("UPDATE applydesk_queue SET assignee_email = NULL WHERE match_id = 'b-1'");
  await calm.click('.wk-undo');
  await calm.sees('.wk-toast', 'Nothing was undone: 1 was changed since.');

  // ---------- An answer that was asked for before I gave something is older than what I gave: it takes nothing back ----------
  put('public_enquiries', { id: 'second', reply_email: 'second@example.com', customer_name: 'Sam Second', message: 'Hello again', created_at: iso(1) });
  await calm.click('#my-work .wk-tools button', 'Refresh');
  await calm.sees('[data-part="shared"] .wk-line[data-id="website second"]');
  const oldAnswer = async (page, press, get, give) => {
    await page.quiet(); // the button is switched off while an answer to it is on the way
    browser.late('olga', get, 1500);
    page.requests.length = 0;
    await page.run(`document.querySelector('${press}').click()`);
    for (const end = Date.now() + 15000; !page.requests.some((text) => text.startsWith(get)); await wait(20)) assert.ok(Date.now() < end, 'nothing was asked after ' + press + ' was pressed');
    await wait(100); // the site has worked out its answer
    await give();
    browser.late('olga', get);
    await wait(2500);
  };
  await oldAnswer(calm, '#my-work .wk-tools > button', 'GET /api/staff/work', () => calm.click(line('website second') + ' .wk-main', 'Give to me'));
  assert.deepEqual(await calm.run(`[...document.querySelectorAll('${line('website second')}')].map((node) => node.closest('[data-part]').dataset.part).filter((part) => part === 'shared')`), [], 'an older answer put what I took back on the shared list');

  // ---------- "Next" when the next role was decided by somebody a second ago, with an order from yesterday; a due day alone ends nothing ----------
  for (const id of ['n-1', 'n-2', 'n-3']) role(id, 'ada', { due_on: day(-1) });
  role('free', 'ben', { due_on: day(0) });
  sql.exec("UPDATE candidates SET lead_email = NULL WHERE id = 'ben'; UPDATE candidates SET lead_email = 'olga@example.com' WHERE id = 'ada'");
  await calm.click('#my-work .wk-tools button', 'Refresh');
  await calm.sees(line('role n-3'));
  await calm.click(line('role n-1') + ' .wk-main', 'Decide');
  await calm.sees(queued('n-1'));
  // The order was left here on the day the second one was due later: what is due later is asked today again.
  await calm.run("(() => { const order = JSON.parse(sessionStorage.getItem('gh-work-next')); order.find(({ id }) => id === 'n-2').when = 'later'; sessionStorage.setItem('gh-work-next', JSON.stringify(order)); })()");
  await more(calm, queued('n-1'));
  await calm.click(queued('n-1') + ' button', 'Give to');
  await calm.click(option, 'Anna');
  await calm.sees('.aq-next', 'Next: Analyst at Company n-2');
  assert.doesNotMatch(await calm.text('.aq-next'), /last one/, 'a role that is late is work for today');
  sql.exec("UPDATE applydesk_queue SET state = 'closed' WHERE match_id = 'n-2'; UPDATE matches SET decision = 'declined' WHERE id = 'n-2'");
  await calm.click('.aq-next button', 'Next');
  await calm.until("location.hash === '#apply-queue?match=n-3'", 'one press leads to a role that can still be done');
  await calm.sees(queued('n-3'));
  await calm.run("location.hash = '#my-work'");
  await calm.sees('[data-part="shared"] .wk-line[data-id="role free"]');
  await calm.run("location.hash = '#apply-queue?match=free'");
  await more(calm, queued('free'));
  await calm.click(queued('free') + ' button', 'Due day');
  browser.answer('olga', 'GET /api/staff/work', 500, { error: 'Not now.' });
  await calm.click(option, 'Next working day');
  await calm.sees('.wk-toast', 'now due');
  await calm.run("location.hash = '#my-work'");
  await calm.sees('[data-part="shared"] .wk-line[data-id="role free"]');
  browser.answer('olga', 'GET /api/staff/work');

  // ---------- The Apply queue with slow answers: the role is drawn again when more about it comes, and the menu that was asked for before opens all the same ----------
  sql.exec("UPDATE applydesk_queue SET state = 'ready-to-apply' WHERE match_id = 'free'; UPDATE matches SET decision = 'approved' WHERE id = 'free'");
  browser.late('olga', 'GET /api/staff/work/team', 3500);
  browser.late('olga', 'GET /api/staff/apply-queue/free/cloud', 2000);
  const slow = await browser.open('olga', '/staff#apply-queue?match=free');
  await more(slow, queued('free'));
  await slow.click(queued('free') + ' button', 'Give to');
  await slow.click(option, 'Anna');
  await slow.sees('.wk-toast', 'now with Anna');
  browser.late('olga', 'GET /api/staff/work/team');
  browser.late('olga', 'GET /api/staff/apply-queue/free/cloud');
  await slow.click('.wk-undo');
  await slow.sees('.wk-toast', 'Undone.');
  // Two older answers: of the whole queue, and of the list of customers.
  await oldAnswer(slow, '#apply-queue h2 ~ .button', 'GET /api/staff/apply-queue', async () => {
    await more(slow, queued('free'));
    await slow.click(queued('free') + ' button', 'Give to');
    await slow.click(option, 'Anna');
    await slow.sees('.wk-toast', 'now with Anna');
  });
  assert.match(await slow.text(queued('free')), /Anna/, 'an older answer of the queue took back what was given');
  await slow.run("location.hash = '#customers'");
  await slow.click('#cd-view-table');
  await slow.sees('#customers tr[data-customer="ben"] .cd-lead');
  await oldAnswer(slow, '#refresh-progress', 'GET /api/staff/progress', async () => {
    await slow.click('#customers tr[data-customer="ben"] .cd-lead');
    await slow.click(option, 'Anna');
    await slow.sees('.wk-toast', 'lead: Anna');
  });
  assert.match(await slow.text('#customers tr[data-customer="ben"] .cd-lead'), /Anna/, 'an older answer of the customers took back the lead');
  sql.exec("UPDATE candidates SET lead_email = NULL WHERE id = 'ben'");
  await fits(slow, 'the Apply queue and Customers with slow answers');
  await slow.close();
  calm.problems.length = 0; // the refused answer

  // ---------- "Bookings": website messages, chats and own tasks, nothing more ----------
  // The menu of a line (staff-line-menu.js): dismiss a task, and Undo; give it to a teammate; the arrows; and the own picture beside the name.
  {
    put('staff_tasks', { id: 'menu', title: 'Task menu', status: 'todo', priority: 'normal', created_by: 'olga@example.com', created_at: iso(9), updated_at: iso(9), assignee_email: 'olga@example.com', due_on: day(-1) });
    const page = await browser.open('olga', '/staff'), dots = line('task menu') + ' .is-dots', now_ = () => { const { status, own, by } = one("SELECT status, assignee_email AS own, done_by AS by FROM staff_tasks WHERE id = 'menu'"); return [status, own, by]; };
    await page.sees(line('task menu'));
    await page.click(dots);
    await page.sees('.lm:popover-open .lm-people', 'Anna');
    assert.equal(await page.run("(() => { const box = document.querySelector('.lm:popover-open').getBoundingClientRect(); return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth; })()"), true, 'the menu is inside the window');
    await page.run("document.querySelector('.lm:popover-open button').focus()");
    await page.press('End');
    assert.equal(await page.run('document.activeElement.innerText'), 'Dismiss');
    await page.press('Enter');
    await page.sees('.wk-toast', 'dismissed');
    assert.deepEqual(now_(), ['done', 'olga@example.com', null], 'closed, and counted for nobody');
    await page.click('.wk-undo');
    await page.sees(line('task menu'));
    assert.equal(now_()[0], 'todo');
    await page.click(dots);
    await page.click('.lm:popover-open .lm-people button', 'Anna');
    await page.sees('.wk-toast', 'now with Anna');
    assert.equal(now_()[1], 'anna@example.com');
    await page.click('#staff-account-button');
    await page.click('#staff-picture');
    await page.click('.pf-grid button', 'Owl');
    await page.until("document.querySelector('#staff-account-button [data-animal=\"owl\"]')", 'the owl in the account button');
    assert.equal(one("SELECT animal FROM staff_people WHERE email = 'olga@example.com'").animal, 'owl');
    sql.exec("DELETE FROM staff_tasks WHERE id = 'menu'");
    await page.close?.();
  }

  const bea = await browser.open('bea', '/staff', { width: 390, height: 844 });
  await bea.sees(line('task desk'));
  await bea.click('[data-part="shared"] h3 button', 'Show');
  await bea.sees(line('website visitor'));
  assert.deepEqual((await ids(bea)).sort(), ['task desk', 'website visitor']);
  assert.doesNotMatch(await bea.run('document.body.innerText'), /Ada|Ben Demo|Anna|\(lead\)|No lead|work nobody has/, 'a customer, a lead or a role');
  assert.deepEqual(await bea.run("[...document.querySelector('#my-work select').options].map((one) => one.text)"), ['All', 'Messages', 'Tasks']);
  await bea.click(line('website visitor') + ' .wk-main', 'Take it');
  await bea.sees('.wk-toast', 'now with Bea');
  assert.equal(one("SELECT assignee_email AS own FROM public_enquiries WHERE id = 'visitor'").own, 'bea@example.com');
  await bea.click('[data-part="later"] h3 button', 'Show');
  await bea.click(line('website visitor') + ' .wk-main', 'Answer');
  await bea.until("location.hash.startsWith('#messages') || location.hash.startsWith('#enquiries')", 'the messages');
  await bea.sees('#staff-enquiries', 'Vera Visitor');
  // Many forms have no name. The button opens such a message too, by its first words.
  sql.exec("UPDATE public_enquiries SET customer_name = NULL WHERE id = 'visitor'");
  await bea.run("location.hash = '#my-work'");
  await bea.click('#my-work .wk-tools button', 'Refresh');
  await bea.sees(line('website visitor') + ' .wk-title', 'A visitor');
  await bea.click(line('website visitor') + ' .wk-main', 'Answer');
  await bea.until("document.activeElement.closest('#staff-enquiries > li')?.dataset.id === 'visitor'", 'the message without a name');
  await fits(bea, 'My work of "bookings"');
  await fits(olga, 'My work and Customers of an owner');
  console.log('Passed My work in a real browser: the shared list while nothing is given, the keyboard alone, one change in the other open page by reading only what it is about, "Next" through three roles, one with an unchecked advert, no double answer, and what bookings sees.');
} finally { await browser.close(); }
