import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// The Team view, sharing work out, and the settings of the team in a real Chrome (dist/staff-team-work.js, dist/staff-work-settings.js,
// server/team-work.mjs): the columns, a card moved by dragging and by "Move to" with the same result, a preview that is out of date, and
// who may change what. Fictional example.com people. The clock is the real one, so each due day is written down here.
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
for (const [email, role] of [['anna@example.com', 'admin'], ['ben@example.com', 'admin'], ['cleo@example.com', 'admin'], ['bea@example.com', 'bookings']]) put('booking_access', { email, enabled: 1, role, updated_at: iso(900) });
const lead = (id, email) => sql.prepare('UPDATE candidates SET lead_email = ? WHERE id = ?').run(email && email + '@example.com', id);
const customer = (id, name, who = null) => {
  put('candidates', { id, email: id + '@example.com', created_at: iso(900) });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: iso(900) });
  put('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaExpiry":"' + day(700) + '"}', updated_at: iso(900) });
  put('customer_services', { id: 'service-' + id, candidate_id: id, service: 'application-support', purchased_on: day(-60), expires_on: day(300), granted_by: 'olga@example.com', granted_at: iso(900), updated_by: 'olga@example.com', updated_at: iso(900) });
  lead(id, who);
};
const role = (id, who, more = {}) => {
  put('matches', { id, candidate_id: who, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/' + id, notes: '', decision: 'pending', created_at: iso(50) });
  put('applydesk_queue', { match_id: id, candidate_id: who, state: 'ready-to-decide', state_at: iso(30), updated_at: iso(30), ...more });
};
const settings = (email, more) => put('staff_people', { email: email + '@example.com', updated_by: 'olga@example.com', updated_at: iso(9), ...more });
settings('cleo', { away_from: day(-1), away_until: day(6), cover_email: 'anna@example.com' });
settings('ben', { daily_limit: 5 });
customer('ada', 'Ada Demo', 'anna');
customer('gus', 'Gus Demo');
customer('hal', 'Hal Demo', 'ben');
customer('ivy', 'Ivy Demo', 'ben');
customer('kim', 'Kim Demo', 'cleo');
for (const [id, who, due] of [['a-1', 'ada', -2], ['a-2', 'ada', -1], ['a-3', 'ada', 6], ['g-1', 'gus', -1], ['g-2', 'gus', 6], ['h-1', 'hal', 0], ['h-2', 'hal', 0], ['h-3', 'hal', 0], ['h-4', 'hal', 0], ['i-1', 'ivy', 0], ['i-2', 'ivy', 0], ['i-3', 'ivy', 0], ['k-1', 'kim', 6]]) role(id, who, { due_on: day(due) });
put('public_enquiries', { id: 'visitor', reply_email: 'visitor@example.com', customer_name: 'Vera Visitor', message: 'Hello, what do you offer?', created_at: iso(1) });

const browser = await openBrowser('Team view', { worker, env, people: Object.fromEntries(['olga', 'anna', 'ben', 'bea'].map((id) => [id, person(id)])) });
if (!browser) { console.log('team view: no local Chrome, skipped.'); process.exit(0); }
const TEAM = '#team-work', column = (who) => `${TEAM} .tw-col[data-who="${who === 'none' ? who : who + '@example.com'}"]`, card = (who, id) => `${column(who)} .tw-card[data-customer="${id}"]`;
const option = '.wk-float [role="option"]', switchTo = (page, name) => page.click('.wk-switch button', name);
const fits = async (page, what) => {
  assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, what + ': the page scrolls sideways');
  assert.deepEqual(page.problems, [], what);
};
const who = (customer) => sql.prepare("SELECT match_id AS id, assignee_email AS own FROM applydesk_queue WHERE candidate_id = ? ORDER BY match_id").all(customer).map(({ id, own }) => id + ' ' + (own || '-')).join(', ');
const leadOf = (id) => one('SELECT lead_email AS lead FROM candidates WHERE id = ?', id).lead;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// The page asks at once what is new, and has the answer.
const caughtUp = (page) => page.run("new Promise((done) => { addEventListener('gh:live', () => done(true), { once: true }); dispatchEvent(new Event('online')); })");
// The browser of this check has no mouse that drags: the same events a drag sends, one after the other.
const drag = (page, from, to) => page.run(`(() => {
  const card = document.querySelector(${JSON.stringify(from)}), zone = document.querySelector(${JSON.stringify(to)}), dataTransfer = new DataTransfer();
  const send = (node, name) => node.dispatchEvent(new DragEvent(name, { bubbles: true, cancelable: true, dataTransfer }));
  send(card, 'dragstart'); send(zone, 'dragover'); send(zone, 'drop'); send(card, 'dragend');
})()`);
try {
  // ---------- The columns ----------
  const olga = await browser.open('olga', '/staff');
  await switchTo(olga, 'Team');
  assert.equal(await olga.run("document.activeElement.closest('#team-work') && document.activeElement.textContent"), 'Team', 'the keyboard stays on the switch');
  await olga.sees(card('anna', 'ada'));
  assert.deepEqual(await olga.run(`[...document.querySelectorAll('${TEAM} .tw-col')].map((node) => node.dataset.who.split('@')[0])`), ['none', 'anna', 'bea', 'ben', 'cleo', 'olga'], '"Without a person" first, then the alphabet');
  assert.match(await olga.text(TEAM + ' h2'), /^Team 4 people in · 1 away · 3 without a person$/);
  assert.match(await olga.text(column('none')), /Without a person 3 open · 1 late Roles 2 · Website 1 .*Gus Demo 2 roles, 1 late Move to/);
  assert.match(await olga.text(column('anna')), /Anna 4 open · 2 late/);
  assert.deepEqual(await olga.run(`[...document.querySelectorAll('${column('anna')} .tw-card')].map((node) => node.dataset.customer)`), ['ada', 'kim'], 'late ones first, and the customer she covers');
  assert.match(await olga.text(column('ben')), /7 of 5 roles Share 2 out/);
  assert.doesNotMatch(await olga.text(TEAM), /\b0 (done|today)/, 'nobody is told that they did nothing');
  assert.match(await olga.text(column('cleo')), /Cleo, away to .* Anna covers · 1 customer/);
  assert.doesNotMatch(await olga.text(TEAM), /best|worst|score|rank/i, 'nobody is compared');
  await fits(olga, 'the team at 1280');

  // Somebody who covers and is away too, or has left, covers nobody: the page says what is true.
  settings('anna', { away_from: day(0), away_until: day(2) });
  await olga.click(TEAM + ' button', 'Refresh');
  await olga.sees(column('cleo'), 'Nobody covers · 1 customer');
  await olga.sees(card('none', 'kim'));
  sql.exec("DELETE FROM staff_people WHERE email = 'anna@example.com'; UPDATE staff_people SET cover_email = 'dan@example.com' WHERE email = 'cleo@example.com'");
  await olga.click(TEAM + ' button', 'Refresh');
  await olga.gone(card('none', 'ada'));
  await olga.sees(column('cleo'), 'Nobody covers · 1 customer');
  sql.exec("UPDATE staff_people SET cover_email = 'anna@example.com' WHERE email = 'cleo@example.com'");
  await olga.click(TEAM + ' button', 'Refresh');
  await olga.sees(column('cleo'), 'Anna covers');

  // ---------- The board and the bell, with two people at work: each follows the other, and nothing that somebody types or reads is taken ----------
  {
    const [one_, two] = [await browser.open('olga', '/staff'), await browser.open('anna', '/staff')], BELL = '#s-bell-list', at = 'todo';
    for (const id of ['live-1', 'live-2']) put('staff_tasks', { id, title: 'Task ' + id, status: at, priority: 'urgent', assignee_email: 'anna@example.com', given_by: 'olga@example.com', created_by: 'olga@example.com', due_on: day(-3), created_at: iso(9), updated_at: iso(9) });
    for (const page of [one_, two]) { await switchTo(page, 'Board'); await page.sees('#work-board .wb-choice'); }
    await two.sees('#work-board .wb-card[data-id="task live-1"]');
    await two.click('#work-board .wb-card[data-id="task live-2"] h4 button'); await two.sees('.d-sheet textarea');
    await two.run("(() => { const box = document.querySelector('.d-sheet textarea'); box.focus(); box.value = 'Half a sentence'; box.dispatchEvent(new Event('input', { bubbles: true })); })()");
    const say = (page, path, method, data) => page.run(`fetch('${path}', { method: '${method}', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(data))} }).then((r) => r.status)`);
    assert.equal(await say(one_, '/api/staff/work/status', 'POST', { items: ['live-1', 'live-2'].map((id) => ({ id, was: one('SELECT updated_at AS at FROM staff_tasks WHERE id = ?', id).at, to: 'doing' })) }), 200);
    assert.equal(await say(one_, '/api/staff/tasks/live-2/comments', 'POST', { body: 'Ring after ten.' }), 201);
    await wait(3100); await caughtUp(two);
    assert.equal(await two.run("document.querySelector('.d-sheet textarea').value"), 'Half a sentence', 'what is typed stays while a colleague moves the card');
    await two.run("(() => { const box = document.querySelector('.d-sheet textarea'); box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await two.click('.d-sheet button', 'Close');
    await two.sees('#work-board .wb-col[data-stage="doing"] .wb-card[data-id="task live-1"]');
    // The bell: the number, the line, read by opening it, and the focus back after Escape.
    await two.sees('#s-bell .s-bell-n', '1'); await two.click('#s-bell'); await two.sees(BELL + ' .nb-line', 'Olga wrote a comment on the task “Task live-2”');
    await two.press('Escape'); assert.equal(await two.run("document.activeElement.id + document.querySelector('#s-bell-list').matches(':popover-open')"), 's-bellfalse');
    await two.click('#s-bell'); await two.click(BELL + ' .nb-line', 'Olga wrote a comment'); await two.sees('.d-sheet', 'Task live-2');
    await two.until("document.querySelector('#s-bell .s-bell-n').hidden", 'no number when all is read');
    await fits(two, 'the board and the bell');
    sql.exec("DELETE FROM staff_task_comments; DELETE FROM staff_tasks WHERE id LIKE 'live-%'; DELETE FROM staff_notices");
    await one_.close(); await two.close();
  }

  // ---------- Refresh, and a menu that is opened before the answer is there: nothing is drawn under it ----------
  browser.late('olga', 'GET /api/staff/work/team', 900);
  await olga.click(TEAM + ' button', 'Refresh');
  await olga.run(`document.querySelector('${card('anna', 'ada')}').dataset.before = 'yes'`);
  await olga.click(card('anna', 'ada') + ' button', 'Move to');
  await olga.sees(option, 'Ben');
  await wait(1500);
  assert.equal(await olga.run(`document.querySelector('${card('anna', 'ada')}').dataset.before`), 'yes', 'the columns were drawn anew under an open menu');
  browser.late('olga', 'GET /api/staff/work/team');
  await olga.press('Escape');
  await olga.until(`!document.querySelector('${card('anna', 'ada')}').dataset.before`, 'the answer after the menu is closed');
  await olga.quiet();

  // ---------- Moving: "Move to" and dragging do the same ----------
  await olga.click(card('anna', 'ada') + ' button', 'Move to');
  await olga.sees(option, 'Ben');
  assert.equal(await olga.run(`[...document.querySelectorAll('${option}')].some((line) => /Bea|Anna/.test(line.firstChild.textContent))`), false, 'not to who has it, and not to a role that may not do it');
  await olga.click(option, 'Ben');
  await olga.click(option, 'These 3 roles');
  await olga.sees('.wk-toast', 'Ada Demo, 3 roles, now with Ben.');
  await olga.sees(card('ben', 'ada'));
  await olga.gone(card('anna', 'ada'));
  const moved = who('ada');
  assert.equal(moved, 'a-1 ben@example.com, a-2 ben@example.com, a-3 ben@example.com');
  await olga.click('.wk-undo');
  await olga.sees(card('anna', 'ada'));
  await olga.gone(card('ben', 'ada'));
  assert.equal(who('ada'), 'a-1 -, a-2 -, a-3 -');
  await olga.quiet();
  // An answer from before the move that comes after it does not put the card back.
  browser.late('olga', 'GET /api/staff/work/team', 2500);
  await olga.click(TEAM + ' button', 'Refresh');
  await wait(150);
  browser.late('olga', 'GET /api/staff/work/team');
  await olga.click(card('anna', 'ada') + ' button', 'Move to');
  await olga.click(option, 'Ben');
  await olga.click(option, 'These 3 roles');
  await olga.sees(card('ben', 'ada'));
  await wait(3000);
  await olga.quiet();
  assert.equal(await olga.run(`document.querySelectorAll('${card('ben', 'ada')}, ${card('anna', 'ada')}').length === 1 && Boolean(document.querySelector('${card('ben', 'ada')}'))`), true, 'the older answer put the card back');
  await olga.click('.wk-undo');
  await olga.sees(card('anna', 'ada'));
  await olga.quiet();
  await drag(olga, card('anna', 'ada'), column('ben') + ' .crm-cards');
  await olga.sees(option, 'These 3 roles');
  await olga.press('Escape');
  await olga.gone(option);
  await olga.sees(card('anna', 'ada'));
  assert.equal(await olga.run(`document.querySelectorAll('${TEAM} .tw-card[data-customer="ada"]').length`), 1, 'Escape puts the card back');
  assert.equal(await olga.run(`document.activeElement === document.querySelector('${card('anna', 'ada')} .tw-move')`), true, 'and the keyboard is on it');
  assert.equal(who('ada'), 'a-1 -, a-2 -, a-3 -');
  await drag(olga, card('anna', 'ada'), column('ben') + ' .crm-cards');
  await olga.click(option, 'These 3 roles');
  await olga.sees(card('ben', 'ada'));
  await olga.sees('.wk-toast', 'Ada Demo, 3 roles, now with Ben.');
  assert.equal(who('ada'), moved, 'dragging and "Move to" give the same');
  await olga.click('.wk-undo');
  await olga.sees(card('anna', 'ada'));
  await olga.quiet();
  // For good: the lead. Then away from everybody: no lead.
  await olga.click(card('none', 'gus') + ' button', 'Move to');
  await olga.click(option, 'Olga (you)');
  await olga.click(option, 'The customer for good');
  await olga.sees('.wk-toast', 'Gus Demo, lead: Olga.');
  await olga.sees(card('olga', 'gus'));
  assert.deepEqual([leadOf('gus'), who('gus')], ['olga@example.com', 'g-1 -, g-2 -']);
  await olga.quiet();
  await drag(olga, card('olga', 'gus'), column('none') + ' .crm-cards');
  await olga.sees(option, 'The customer for good');
  assert.equal(await olga.run(`document.querySelectorAll('${option}').length`), 1, 'roles alone have no way to nobody while their customer has a lead');
  await olga.click(option, 'The customer for good');
  await olga.sees('.wk-toast', 'Gus Demo, no lead now.');
  await olga.sees(card('none', 'gus'));
  assert.equal(leadOf('gus'), null);
  await olga.quiet();
  // To somebody who is away: the message says who does it, and the card is with them.
  await olga.click(card('none', 'gus') + ' button', 'Move to');
  await olga.click(option, 'Cleo');
  await olga.click(option, 'The customer for good');
  await olga.sees('.wk-toast', 'Gus Demo, lead: Cleo (Anna covers).');
  await olga.sees(card('anna', 'gus'));
  await olga.click('.wk-undo');
  await olga.sees(card('none', 'gus'));
  await olga.quiet();
  // Given once to somebody who left the team: nobody does it because of that, so it goes with the customer, and nothing says that it stays with Dan.
  sql.exec("UPDATE applydesk_queue SET assignee_email = 'dan@example.com' WHERE candidate_id = 'gus'");
  await olga.click(card('none', 'gus') + ' button', 'Move to');
  await olga.click(option, 'Ben');
  await olga.sees(option, 'The customer for good');
  assert.doesNotMatch(await olga.run(`[...document.querySelectorAll('${option}')].map((line) => line.textContent).join()`), /Dan|stay/);
  await olga.click(option, 'The customer for good');
  await olga.sees(card('ben', 'gus'));
  await olga.quiet();
  await olga.sees(card('ben', 'gus'));
  await olga.click('.wk-undo');
  await olga.sees(card('none', 'gus'));
  await olga.quiet();
  sql.exec("UPDATE applydesk_queue SET assignee_email = NULL WHERE candidate_id = 'gus'");
  // What was given to Ben, away from him: back to the lead. It does not cost the customer their lead. Before the question is there the card is dropped again: that counts once.
  await olga.click(card('anna', 'ada') + ' button', 'Move to');
  await olga.click(option, 'Ben');
  await olga.click(option, 'These 3 roles');
  await olga.sees(card('ben', 'ada'));
  await olga.quiet();
  browser.late('olga', 'GET /api/staff/work', 500);
  await drag(olga, card('ben', 'ada'), column('none') + ' .crm-cards');
  await drag(olga, card('none', 'ada'), column('olga') + ' .crm-cards');
  await olga.sees(option, 'These 3 roles');
  browser.late('olga', 'GET /api/staff/work');
  assert.deepEqual(await olga.run(`[...document.querySelectorAll('${option}')].map((line) => line.textContent)`), ['These 3 rolesback to Anna, the lead']);
  await olga.press('Escape');
  await olga.gone(option);
  await olga.sees(card('ben', 'ada'));
  await drag(olga, card('ben', 'ada'), column('none') + ' .crm-cards');
  await olga.click(option, 'These 3 roles');
  await olga.sees(card('anna', 'ada'));
  assert.deepEqual([who('ada'), leadOf('ada')], ['a-1 -, a-2 -, a-3 -', 'anna@example.com']);
  await olga.quiet();
  // With the keyboard alone: it goes on with the next card of the same column.
  await olga.run(`document.querySelector('${card('anna', 'ada')} .tw-move').focus()`);
  const inTheList = () => olga.until("Boolean(document.activeElement?.closest('.wk-float .pick-pop'))", 'the keyboard in the list'); // it comes a moment after the list is seen
  await olga.press('Enter');
  await olga.sees(option, 'Ben');
  await inTheList();
  await olga.press('Enter');
  await olga.sees(option, 'These 3 roles');
  await inTheList();
  await olga.press('Enter');
  await olga.sees(card('ben', 'ada'));
  await olga.quiet();
  assert.equal(await olga.run(`document.activeElement === document.querySelector('${card('anna', 'kim')} .tw-move')`), true, 'the keyboard was lost with the card');
  await olga.click('.wk-undo');
  await olga.sees(card('anna', 'ada'));
  // Somebody else was faster: nothing is taken from them, and the page shows who has it.
  await olga.quiet();
  await olga.click(card('anna', 'ada') + ' button', 'Move to');
  await olga.sees(option, 'Ben');
  await olga.click(option, 'Ben');
  await olga.sees(option, 'These 3 roles');
  browser.hush('olga', true); sql.exec("UPDATE applydesk_queue SET assignee_email = 'olga@example.com' WHERE candidate_id = 'ada'");
  await olga.click(option, 'These 3 roles');
  await olga.sees('.wk-toast', 'Nothing was changed.'); browser.hush('olga');
  await olga.sees(card('olga', 'ada'));
  assert.match(who('ada'), /a-1 olga/);
  sql.exec("UPDATE applydesk_queue SET assignee_email = NULL WHERE candidate_id = 'ada'");

  // ---------- The list of a colleague, as in My work ----------
  await olga.click(TEAM + ' .wk-tools button', 'Refresh');
  await olga.sees(card('anna', 'ada'));
  await olga.click(column('anna') + ' .tw-name', 'Anna');
  await olga.sees('#my-work-list h2', 'Anna’s work');
  await olga.sees('#my-work-list .wk-line[data-id="role a-1"]');
  assert.equal(await olga.run(`document.querySelectorAll('#my-work-list [data-part="shared"]').length`), 0, 'her list, without the shared one');
  await olga.click('#my-work-list button', 'Back to the team');
  await olga.sees(card('anna', 'ada'));
  await olga.click(column('none') + ' .tw-name', 'Without a person');
  await olga.sees('#my-work-list h2', 'Without a person');
  await olga.sees('#my-work-list .wk-line[data-id="role g-1"]');
  await switchTo(olga, 'My work');
  await olga.sees('#my-work-list h2', 'My work');
  await fits(olga, 'the list of a colleague');

  // ---------- A phone: one column, chosen from a list ----------
  const phone = await browser.open('anna', '/staff', { width: 390, height: 844 });
  await switchTo(phone, 'Team');
  await phone.sees(column('none'));
  assert.equal(await phone.run(`[...document.querySelectorAll('${TEAM} .tw-col')].filter((node) => node.checkVisibility()).length`), 1);
  await phone.pick(TEAM + ' select', 'ben@example.com');
  await phone.sees(card('ben', 'hal'));
  await phone.gone(column('none'));
  await phone.click(card('ben', 'hal') + ' button', 'Move to');
  await phone.click(option, 'Anna (you)');
  await phone.click(option, 'These 4 roles');
  await phone.gone(card('ben', 'hal'));
  assert.match(who('hal'), /^h-1 anna@example.com, .*h-4 anna@example.com$/);
  await phone.click('.wk-undo');
  await phone.sees(card('ben', 'hal'));
  await fits(phone, 'the team on a phone');
  await phone.close();

  // ---------- What a colleague changes: the page says so ----------
  await switchTo(olga, 'Team');
  await olga.sees(card('ben', 'hal'));
  await caughtUp(olga); // what was moved on the phone above
  await olga.click(TEAM + ' .wk-tools button', 'Refresh');
  const upToDate = () => olga.until(`!/Changed/.test(document.querySelector('${TEAM} .tw-stamp').textContent)`, 'a page that is up to date');
  await upToDate();
  const ben = await browser.open('ben', '/staff');
  await switchTo(ben, 'Team');
  await ben.click(card('ben', 'ivy') + ' button', 'Move to');
  await ben.click(option, 'Olga');
  await ben.click(option, 'These 3 roles');
  await ben.sees(card('olga', 'ivy'));
  const end = Date.now() + 20000;
  while (!/Changed/.test(await olga.text(TEAM + ' .tw-stamp'))) { assert.ok(Date.now() < end, 'no word of the change within 20 seconds'); await wait(200); }
  await olga.click(TEAM + ' .wk-tools button', 'Refresh');
  await olga.sees(card('olga', 'ivy'));
  await upToDate();
  await ben.click('.wk-undo');
  await ben.sees(card('ben', 'ivy'));
  await fits(ben, 'the team of Ben');
  await ben.close();
  // The browser takes the pointer away when a drag begins. News that come meanwhile wait: the card in the hand stays.
  await caughtUp(olga);
  await olga.click(TEAM + ' .wk-tools button', 'Refresh');
  await upToDate();
  const news = () => olga.run("dispatchEvent(new CustomEvent('gh:work-changed', { detail: { changed: [], leads: [], refused: [] } }))"), inHand = `document.querySelector('${card('anna', 'ada')}')`;
  await olga.run(`(() => { const node = ${inHand}, send = (event) => node.dispatchEvent(event); node.dataset.before = 'yes'; send(new PointerEvent('pointerdown', { bubbles: true })); send(new DragEvent('dragstart', { bubbles: true, dataTransfer: new DataTransfer() })); send(new PointerEvent('pointercancel', { bubbles: true })); })()`);
  await wait(200);
  await news();
  await wait(1500);
  assert.equal(await olga.run(inHand + '.dataset.before'), 'yes', 'the columns were drawn anew under a drag');
  await olga.run(inHand + ".dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: new DataTransfer() }))");
  await olga.until('!' + inHand + '.dataset.before', 'the news after the drag');
  // The answer counts all open work: a page that nobody uses says that something changed, and asks when somebody is back.
  await upToDate();
  await olga.run("globalThis.clock = Date.now; Date.now = () => clock() + 6 * 60000");
  const asked = () => olga.requests.filter((request) => request === 'GET /api/staff/work/team').length, before5 = asked();
  await olga.run("dispatchEvent(new CustomEvent('gh:changed', { detail: { all: false, runs: [], changes: [{ area: 'work', customer: 'ada', subject: '', own: false }] } })); dispatchEvent(new Event('gh:live'))");
  await olga.sees(TEAM + ' .tw-stamp', 'Changed just now');
  await wait(1200);
  assert.equal(asked(), before5, 'a page that nobody uses asked for all work');
  await olga.press('ArrowDown');
  await olga.run("dispatchEvent(new Event('gh:live'))");
  await upToDate();
  assert.equal(asked(), before5 + 1);
  await olga.run('Date.now = clock');

  // ---------- Sharing out ----------
  const SHEET = '.d-sheet', lines = () => olga.run("[...document.querySelectorAll('.d-sheet .sh-line')].map((node) => node.textContent)");
  await olga.click(TEAM + ' .wk-tools button', 'Refresh');
  await olga.sees(card('ben', 'ivy'));
  // What is offered is what is there now, not what was there when the page was read.
  lead('hal', null);
  await olga.click(TEAM + ' .wk-tools button', 'Share out');
  await olga.sees(SHEET + ' .sh-line');
  assert.equal(await olga.run("document.querySelector('.d-sheet select[name=what]').selectedOptions[0].text"), 'Customers without a lead (2)');
  await olga.press('Escape');
  await olga.gone(SHEET);
  lead('hal', 'ben');
  await olga.click(TEAM + ' .wk-tools button', 'Share out');
  await olga.sees(SHEET + ' .sh-line');
  assert.equal(await olga.run("document.querySelector('.d-sheet select[name=what]').selectedOptions[0].text"), 'Customers without a lead (1)', 'offered first, because it lasts');
  assert.deepEqual(await olga.run("[...document.querySelectorAll('.d-sheet .sh-who input')].map((box) => box.value.split('@')[0] + (box.disabled ? ' off' : box.checked ? ' on' : ''))"), ['anna on', 'ben on', 'cleo off', 'olga on'], 'all who can act today');
  assert.deepEqual(await lines(), ['Olga 1 customer, then 2 open roles']);
  assert.equal(leadOf('gus'), null, 'a preview writes nothing');
  await olga.click(SHEET + ' .sh-who label', 'Olga');
  await olga.sees(SHEET + ' .sh-line', 'Anna 1 customer');
  await olga.click(SHEET + ' button[type=submit]', 'Share out');
  await olga.gone(SHEET);
  await olga.sees('.wk-toast', '1 customer shared out: Anna 1.');
  assert.equal(leadOf('gus'), 'anna@example.com');
  await olga.sees(card('anna', 'gus'));
  await olga.click('.wk-undo');
  await olga.sees('.wk-toast', 'Undone.');
  assert.equal(leadOf('gus'), null);
  await olga.sees(card('none', 'gus'));
  await olga.quiet();
  // Over the limit: exactly what is too much, to the others. Somebody goes away meanwhile, so the preview is not true any more.
  await olga.click(column('ben') + ' button', 'Share 2 out');
  await olga.sees(SHEET + ' .sh-line', 'Olga 2, then 2 open');
  assert.equal(await olga.run("document.querySelector('.d-sheet .sh-who input[value^=ben]').checked"), false, 'not back to the one who has too much');
  const before = who('ivy') + who('hal');
  settings('olga', { away_from: day(0), away_until: day(3) });
  await olga.click(SHEET + ' button[type=submit]', 'Share out');
  await olga.sees(SHEET + ' [role=alert]', 'Something changed since the preview.');
  await olga.sees(SHEET + ' .sh-line', 'Anna 2, then 6 open');
  await olga.sees(SHEET + ' .sh-why', 'Olga is away today');
  assert.equal(who('ivy') + who('hal'), before, 'nothing is written before somebody saw the new preview');
  olga.problems.length = 0; // the refused answer
  await olga.click(SHEET + ' button[type=submit]', 'Share out');
  await olga.sees('.wk-toast', '2 roles shared out: Anna 2.');
  assert.equal(one("SELECT COUNT(*) AS n FROM applydesk_queue WHERE assignee_email = 'anna@example.com'").n, 2);
  // Undo stays when something else is done, and puts back only what nobody changed since.
  await olga.sees(column('ben'), '5 of 5 roles');
  await olga.quiet();
  assert.equal(await olga.run("document.activeElement.className + ' ' + document.activeElement.textContent"), 'tw-name Ben', 'the keyboard was lost with "Share 2 out"');
  sql.exec("DELETE FROM staff_people WHERE email = 'olga@example.com'; UPDATE applydesk_queue SET assignee_email = 'olga@example.com' WHERE match_id = (SELECT match_id FROM applydesk_queue WHERE assignee_email = 'anna@example.com' LIMIT 1)");
  await olga.click(card('none', 'gus') + ' button', 'Move to');
  await olga.click(option, 'Anna');
  await olga.click(option, 'The customer for good');
  await olga.sees('.wk-toast', 'Gus Demo, lead: Anna.');
  assert.equal(await olga.run("document.querySelectorAll('.wk-toast').length"), 2, 'the undo of what was shared out is still there');
  await olga.click('.wk-toast.is-kept .wk-undo');
  await olga.sees('.wk-toast', 'Undone: 1 back, 1 was changed since.');
  sql.exec("UPDATE applydesk_queue SET assignee_email = NULL; UPDATE candidates SET lead_email = NULL WHERE id = 'gus'");
  // Roles of one person, for another day.
  await olga.click(TEAM + ' .wk-tools button', 'Refresh');
  await olga.quiet();
  await olga.click(TEAM + ' .wk-tools button', 'Share out');
  await olga.pick(SHEET + ' select[name=what]', 'of:ben@example.com');
  await olga.sees(SHEET + ' .sh-line', 'Olga');
  await olga.pick(SHEET + ' select[name=day]', 'choose');
  await olga.pick(SHEET + ' input[name=date]', day(9));
  await olga.sees(SHEET + ' .sh-line', 'Olga');
  await olga.click(SHEET + ' button[type=submit]', 'Share out');
  await olga.sees('.wk-toast', '7 roles shared out: ');
  assert.equal(one("SELECT COUNT(*) AS n FROM applydesk_queue WHERE candidate_id IN ('hal', 'ivy') AND due_on = ? AND assignee_email IS NOT NULL", day(9)).n, 7);
  await olga.click('.wk-undo');
  await olga.sees('.wk-toast', 'Undone.');
  assert.equal(one("SELECT COUNT(*) AS n FROM applydesk_queue WHERE candidate_id IN ('hal', 'ivy') AND due_on = ? AND assignee_email IS NULL", day(0)).n, 7);
  // Escape leaves the sheet and gives the keyboard back.
  await olga.click(TEAM + ' .wk-tools button', 'Share out');
  await olga.sees(SHEET + ' .sh-line');
  await olga.press('Escape');
  await olga.gone(SHEET);
  assert.equal(await olga.run('document.activeElement.textContent'), 'Share out');
  await fits(olga, 'sharing out');
  // On Customers: for the chosen ones without a lead.
  await olga.run("location.hash = '#customers'");
  await olga.reload(); // the leads were put back behind the page above
  await olga.click('#cd-view-table');
  for (const id of ['gus', 'ada']) await olga.click(`#customers tr[data-customer="${id}"] .wk-tick input, #customers tr[data-customer="${id}"] input[type="checkbox"]`);
  await olga.click('#cd-bar button', 'Share out');
  await olga.sees(SHEET + ' .sh-line', 'Olga 1 customer');
  assert.equal(await olga.run("document.querySelector('.d-sheet select[name=what]').selectedOptions[0].text"), '1 chosen customer without a lead');
  await olga.click(SHEET + ' button[type=submit]', 'Share out');
  await olga.sees('#customers tr[data-customer="gus"] .cd-lead', 'Olga');
  assert.deepEqual([leadOf('gus'), leadOf('ada')], ['olga@example.com', 'anna@example.com']);
  await olga.click('.wk-undo');
  await olga.sees('#customers tr[data-customer="gus"] .cd-lead', 'Nobody');

  // ---------- The settings of a teammate, from Team access ----------
  const kept = (email) => one("SELECT away_from AS off, away_until AS until, cover_email AS cover, daily_limit AS most, daily_mail AS mail FROM staff_people WHERE email = ?", email + '@example.com');
  const choices = (page, name) => page.run(`[...document.querySelector('.d-sheet select[name=${name}]').options].map((line) => line.text)`), member = (email) => `#booking-members li[data-email="${email}@example.com"]`;
  await olga.run("location.hash = '#team'");
  await olga.click(member('ben') + ' button', 'Work');
  await olga.sees(SHEET + ' h2', 'Work settings of Ben');
  assert.deepEqual(await choices(olga, 'limit'), ['As everybody (no limit)', 'No limit', '5', '8', '10', '12', '15', '20', '25', '30']);
  assert.deepEqual(await choices(olga, 'mail'), ['As everybody (on, at 08:15)', 'On', 'Off']);
  assert.deepEqual((await choices(olga, 'cover')).map((text) => text.replace(/ from .*/, '')), ['Nobody, the work goes to the shared list', 'Anna', 'Cleo, away', 'Olga (you)'], 'only who may do the same work, and who is away herself');
  assert.equal(await olga.run("document.querySelector('.d-sheet select[name=limit]').value"), '5');
  await olga.pick(SHEET + ' input[name=awayFrom]', day(2));
  await olga.click(SHEET + ' button[type=submit]', 'Save');
  await olga.sees(SHEET + ' [role=alert]', 'Choose the first and the last day away.');
  olga.problems.length = 0; // the refused answer
  await olga.pick(SHEET + ' input[name=awayUntil]', day(4));
  await olga.pick(SHEET + ' select[name=cover]', 'cleo@example.com');
  await olga.pick(SHEET + ' select[name=limit]', '12');
  await olga.pick(SHEET + ' select[name=mail]', 'off');
  await olga.click(SHEET + ' button[type=submit]', 'Save');
  await olga.gone(SHEET);
  await olga.sees('.wk-toast', 'Saved. Ben is away from ');
  await olga.sees('.wk-toast', 'Cleo covers, but is away from ');
  assert.deepEqual({ ...kept('ben') }, { off: day(2), until: day(4), cover: 'cleo@example.com', most: 12, mail: 0 });
  assert.equal(await olga.run('document.activeElement.textContent'), 'Work', 'the keyboard is back at the button');
  // Ben changed something meanwhile: nothing is written over it, and the newer values are shown.
  await olga.click(member('ben') + ' button', 'Work');
  await olga.sees(SHEET + ' select[name=limit]');
  sql.exec("UPDATE staff_people SET away_from = NULL, away_until = NULL, version = version + 1 WHERE email = 'ben@example.com'");
  await olga.pick(SHEET + ' select[name=limit]', '0');
  await olga.click(SHEET + ' button[type=submit]', 'Save');
  await olga.sees(SHEET + ' [role=alert]', 'These settings changed since you opened them.');
  assert.deepEqual(await olga.run("['awayFrom', 'awayUntil', 'limit'].map((name) => document.querySelector('.d-sheet').querySelector('[name=' + name + ']').value)"), ['', '', '12']);
  assert.equal(kept('ben').most, 12);
  olga.problems.length = 0; // the refused answer
  await olga.pick(SHEET + ' select[name=limit]', '5');
  await olga.pick(SHEET + ' select[name=cover]', '');
  await olga.pick(SHEET + ' select[name=mail]', '');
  await olga.click(SHEET + ' button[type=submit]', 'Save');
  await olga.gone(SHEET);
  assert.deepEqual({ ...kept('ben') }, { off: null, until: null, cover: null, most: 5, mail: null });
  // A number that is not in the list and a cover who left stay as they are when something else is saved.
  sql.exec("UPDATE staff_people SET daily_limit = 7, cover_email = 'dan@example.com' WHERE email = 'ben@example.com'");
  await olga.click(member('ben') + ' button', 'Work');
  await olga.pick(SHEET + ' select[name=mail]', 'off');
  assert.deepEqual(await olga.run("['limit', 'cover'].map((name) => document.querySelector('.d-sheet select[name=' + name + ']').selectedOptions[0].text)"), ['7', 'Dan, not possible any more']);
  await olga.click(SHEET + ' button[type=submit]', 'Save');
  await olga.gone(SHEET);
  assert.deepEqual({ ...kept('ben') }, { off: null, until: null, cover: 'dan@example.com', most: 7, mail: 0 });
  sql.exec("UPDATE staff_people SET daily_limit = 5, cover_email = NULL, daily_mail = NULL WHERE email = 'ben@example.com'");
  // "Bookings" have no roles, so no number of roles.
  await olga.click(member('bea') + ' button', 'Work');
  await olga.sees(SHEET + ' select[name=cover]');
  assert.equal(await olga.run("document.querySelectorAll('.d-sheet [name=limit]').length"), 0);
  await olga.press('Escape');
  await olga.gone(SHEET);
  await fits(olga, 'the settings of a teammate');

  // ---------- The own settings, from My work ----------
  const anna = await browser.open('anna', '/staff');
  await anna.click('#my-work-list .wk-tools button', '…');
  await anna.click('#my-work-list .cd-pop-item', 'Days away and morning email');
  await anna.sees(SHEET + ' h2', 'My work settings');
  assert.equal(await anna.run("document.querySelector('.d-sheet select[name=limit]').disabled"), true, 'only an owner changes how many roles a day');
  await anna.pick(SHEET + ' input[name=awayFrom]', day(0));
  await anna.pick(SHEET + ' input[name=awayUntil]', day(1));
  await anna.pick(SHEET + ' select[name=cover]', 'ben@example.com');
  await anna.click(SHEET + ' button[type=submit]', 'Save');
  await anna.gone(SHEET);
  await anna.sees('#my-work-list .wk-note', 'Ben covers.');
  assert.deepEqual({ ...kept('anna') }, { off: day(0), until: day(1), cover: 'ben@example.com', most: null, mail: null });
  // And back: the days are taken away in the same place.
  await anna.click('#my-work-list .wk-tools button', '…');
  await anna.click('#my-work-list .cd-pop-item', 'Days away and morning email');
  await anna.click(SHEET + ' button', 'Clear the days');
  await anna.click(SHEET + ' button[type=submit]', 'Save');
  await anna.sees('.wk-toast', 'Saved.');
  await anna.gone('#my-work-list .wk-note', 'You are away');
  assert.equal(kept('anna').off, null);
  // An owner says that she is away: her open page says so by itself.
  await olga.click(member('anna') + ' button', 'Work');
  await olga.pick(SHEET + ' input[name=awayFrom]', day(0));
  await olga.pick(SHEET + ' input[name=awayUntil]', day(1));
  await olga.click(SHEET + ' button[type=submit]', 'Save');
  await olga.gone(SHEET);
  const soon = Date.now() + 30000;
  while (!/You are away until/.test(await anna.text('#my-work-list'))) { assert.ok(Date.now() < soon, 'her page did not say within 30 seconds that she is away'); await wait(200); }
  await anna.click('#my-work-list .wk-note button', 'I am back');
  await anna.gone('#my-work-list .wk-note', 'You are away');
  assert.equal(kept('anna').off, null);
  await fits(anna, 'the own settings');
  await anna.close();

  // ---------- "Bookings" has the board and no Team view, and own settings without roles ----------
  const bea = await browser.open('bea', '/staff', { width: 390, height: 844 });
  await bea.sees('#my-work-list h2', 'My work');
  assert.deepEqual(await bea.run("[...document.querySelectorAll('#my-work-list .wk-switch button')].map((button) => button.textContent)"), ['My work', 'Board']);
  await bea.click('#my-work-list .wk-tools button', '…');
  await bea.click('#my-work-list .cd-pop-item', 'Days away and morning email');
  await bea.sees(SHEET + ' select[name=mail]');
  assert.equal(await bea.run("document.querySelectorAll('.d-sheet [name=limit]').length"), 0);
  await bea.pick(SHEET + ' select[name=mail]', 'on');
  await bea.click(SHEET + ' button[type=submit]', 'Save');
  await bea.sees('.wk-toast', 'Saved.');
  assert.equal(kept('bea').mail, 1);
  await fits(bea, 'My work of "bookings"');
  await bea.close();

  // ---------- Somebody leaves or gets "bookings": the question names the work and asks who gets it ----------
  const access = (email) => one('SELECT enabled, role FROM booking_access WHERE email = ?', email + '@example.com');
  // One choice "Access" for each person. Choosing saves nothing; Save asks who gets the work.
  // The list is drawn again after every change, and its choices are closed until then.
  const choose = async (who, level) => { await olga.until(`!document.querySelector('${member(who)} select[name=access]').disabled`, 'the list to be there again'); await olga.pick(member(who) + ' select[name=access]', level); await olga.click(member(who) + ' .s-access-change button', 'Save'); };
  await olga.run("location.hash = '#team'");
  assert.deepEqual(await olga.run("[...document.querySelectorAll('#booking-members li')].map((row) => [row.dataset.email.split('@')[0], row.querySelector('select').value, row.querySelector('select').disabled])"),
    [['olga', 'owner', true], ['anna', 'admin', false], ['bea', 'bookings', false], ['ben', 'admin', false], ['cleo', 'admin', false]]);
  await olga.sees(member('olga') + ' p', 'Owners are set in the site settings');
  await olga.pick(member('ben') + ' select[name=access]', 'none');
  await olga.sees(member('ben') + ' .s-access-change', 'Admin to No access. They can not open Operations any more');
  await olga.pick(member('bea') + ' select[name=access]', 'admin');
  await olga.gone(member('ben') + ' .s-access-change');
  assert.equal(await olga.run(`document.querySelector('${member('ben')} select').value`), 'admin', 'one open choice at a time');
  await olga.click(member('bea') + ' .s-access-change button', 'Cancel');
  await olga.gone(member('bea') + ' .s-access-change');
  assert.deepEqual([access('ben').role, access('bea').role], ['admin', 'bookings'], 'choosing changes nothing by itself');
  await choose('ben', 'bookings');
  await olga.sees(SHEET + ' h2', 'Give Ben the access Bookings');
  await olga.sees(SHEET + ' .ws-has', 'Ben is the lead of 2 customers and has 7 open roles, messages and calls.');
  assert.deepEqual(await choices(olga, 'giveTo'), ['Nobody, all goes to the shared list', 'Anna', 'Cleo, away', 'Olga (you)']);
  await olga.press('Escape');
  await olga.gone(SHEET);
  assert.deepEqual([access('ben').role, leadOf('hal')], ['admin', 'ben@example.com'], 'closing the question changes nothing');
  await olga.click('#access summary', 'Give someone access');
  await olga.type('#booking-access-form input[name=email]', 'Ben@example.com');
  await olga.click('#booking-access-form button', 'Give access');
  await olga.sees(SHEET + ' .ws-has', 'Ben is the lead of 2 customers');
  await olga.press('Escape');
  await olga.gone(SHEET);
  assert.equal(access('ben').role, 'admin', 'the form asks the same question');
  // Two colleagues have the lists open: they show the new lead by themselves, although the line of this change names no customer.
  const control = await browser.open('anna', '/staff#control'), list = await browser.open('anna', '/staff#customers');
  await control.sees('#control-panel [data-customer="hal"] .ctl-lead', 'Ben');
  await list.click('#cd-view-table');
  await list.sees('#customers tr[data-customer="hal"] .cd-lead', 'Ben');
  for (const page of [control, list]) { await page.quiet(); await caughtUp(page); }
  await choose('ben', 'bookings');
  await olga.pick(SHEET + ' select[name=giveTo]', 'anna@example.com');
  await olga.click(SHEET + ' button[type=submit]', 'Make Bookings');
  await olga.gone(SHEET);
  await olga.sees('#access-feedback', 'Bookings access for ben@example.com. Anna got 2 customers.');
  assert.deepEqual([access('ben').role, leadOf('hal'), leadOf('ivy')], ['bookings', 'anna@example.com', 'anna@example.com']);
  assert.equal(await olga.run(`document.querySelector('${member('ben')} select').value`), 'bookings');
  await wait(3100); // the least time between two questions
  for (const page of [control, list]) await caughtUp(page);
  await control.sees('#control-panel [data-customer="hal"] .ctl-lead', 'Anna');
  await list.run('globalThis.clock = Date.now; Date.now = () => clock() + 120000'); // the whole list is read at most once a minute
  await list.until(`(dispatchEvent(new Event('gh:live')), document.querySelector('#customers tr[data-customer="hal"] .cd-lead').textContent.includes('Anna'))`, 'the new lead in the list of customers');
  await control.close();
  await list.close();
  // Nothing to give: the question has no list. Without a choice the work shows on the shared list, and the Team view has it at once.
  await choose('ben', 'none');
  await olga.sees(SHEET + ' .ws-has', 'Ben has no open work.');
  assert.equal(await olga.run("document.querySelectorAll('.d-sheet select').length"), 0);
  await olga.click(SHEET + ' button[type=submit]', 'Remove access');
  await olga.sees('#access-feedback', 'Access removed for ben@example.com.');
  assert.equal(access('ben').enabled, 0);
  await choose('anna', 'none');
  await olga.sees(SHEET + ' .ws-has', 'Anna is the lead of 3 customers and has ');
  await olga.click(SHEET + ' button[type=submit]', 'Remove access');
  await olga.sees('#access-feedback', 'Access removed for anna@example.com. The open work is on the shared list.');
  await olga.run("location.hash = '#my-work'");
  await switchTo(olga, 'Team');
  await olga.sees(card('none', 'hal'));
  assert.deepEqual(await olga.run(`[...document.querySelectorAll('${TEAM} .tw-col')].map((node) => node.dataset.who.split('@')[0])`), ['none', 'bea', 'cleo', 'olga']);
  await fits(olga, 'the team at the end');
  console.log('Passed the team view in a real browser.');
} finally { await browser.close(); }
