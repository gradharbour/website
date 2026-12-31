import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// Every page of Operations in a real Chrome for each access: Owner, Admin, Applications and Bookings, on a computer and on a phone. The menu shows
// only what opens, the first page is My work with this person's work, no page is empty without a sentence, and nothing is refused. Then the Apply
// queue of somebody who only applies, and "See Operations as". What the server allows is in check-staff-levels. Fictional people.
const sql = new DatabaseSync(':memory:');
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
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const iso = (hours = 0) => new Date(Date.now() - hours * 3600000).toISOString();
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });

for (const [who, role, access] of [['anna', 'admin', ''], ['bea', 'bookings', ''], ['ava', 'bookings', 'applications']]) put('booking_access', { email: who + '@example.com', enabled: 1, role, access, updated_at: iso(900) });
for (const [id, name] of [['c1', 'Ada Demo'], ['c2', 'Ben Demo']]) {
  put('candidates', { id, email: id + '@example.com', created_at: iso(900), lead_email: id === 'c1' ? 'anna@example.com' : null });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: iso(900) });
  put('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaExpiry":"' + day(700) + '"}', updated_at: iso(900) });
  put('customer_services', { id: 'service-' + id, candidate_id: id, service: 'application-support', purchased_on: day(-60), expires_on: day(300), granted_by: 'olga@example.com', granted_at: iso(900), updated_by: 'olga@example.com', updated_at: iso(900) });
}
for (const [id, customer, state, more] of [['free', 'c2', 'ready-to-apply'], ['hers', 'c1', 'ready-to-apply', { assignee_email: 'ava@example.com', due_on: day(0) }], ['leads', 'c1', 'needs-person', { reason: 'captcha', taken_by: 'anna@example.com', taken_at: iso(0) }], ['open', 'c2', 'ready-to-decide']]) {
  put('matches', { id, candidate_id: customer, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/' + id, notes: '', decision: state === 'ready-to-decide' ? 'pending' : 'approved', created_at: iso(50) });
  put('applydesk_queue', { match_id: id, candidate_id: customer, state, state_at: iso(3), updated_at: iso(3), ...more });
  put('automation_state', { key: 'applydesk-open:' + id, value: 'anna@example.com', updated_at: iso(1) }); // somebody looked: the advert is still open
}
put('support_messages', { id: 'question', candidate_id: 'c1', message: 'When do you send the next one?', created_at: iso(1) });
put('public_enquiries', { id: 'visitor', reply_email: 'visitor@example.com', customer_name: 'Vera Visitor', message: 'Hello, what do you offer?', created_at: iso(1) });
for (const who of ['olga', 'anna', 'bea', 'ava']) put('staff_tasks', { id: 'task-' + who, title: 'Task of ' + who, status: 'todo', priority: 'normal', assignee_email: who + '@example.com', due_on: day(0), created_by: 'olga@example.com', created_at: iso(9), updated_at: iso(9) });

const people = Object.fromEntries(['olga', 'anna', 'bea', 'ava'].map((id) => [id, { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' }]));
const browser = await openBrowser('every page for every access', { worker, env, people });
if (!browser) { console.log('every page for every access: no local Chrome, skipped.'); process.exit(0); }
const MENU = "[...document.querySelectorAll('#staff-tabs a:not([hidden])')].map((link) => link.hash.slice(1))";
const OWN = { bea: ['my-work', 'messages', 'tasks', 'whatsapp', 'control'], ava: ['my-work', 'apply-queue', 'tasks'] };
const wrong = [];
const chosen = '#aq-root .aq-chips [aria-pressed="true"]';
try {
  async function walk(who, size) {
    const page = await browser.open(who, '/staff', size), what = who + ' at ' + size.width;
    await page.sees('#my-work.is-active .wk-line', 'Task of ' + who);
    const pages = await page.run(MENU);
    if (OWN[who]) assert.deepEqual([...pages].sort(), [...OWN[who]].sort(), what);
    else assert.ok(pages.length >= 15, what + ': ' + pages);
    for (const at of pages) {
      await page.run(`void (location.hash = '${at}')`);
      await page.until(`document.querySelector('.s-view.is-active')?.id === '${at}'`, what + ': ' + at);
      await page.quiet();
      // A panel or a list that is in sight and says nothing, and a sentence that says no.
      for (const line of await page.run(`(() => { const view = document.querySelector('.s-view.is-active');
        return [...view.querySelectorAll('.portal-panel, ul, tbody, [role=region]')].filter((node) => node.checkVisibility() && node.getBoundingClientRect().height > 1 && !node.innerText.trim() && !node.querySelector('canvas, svg, img, input')).map((node) => 'empty: ' + node.tagName + ' ' + node.id + ' ' + node.className)
          .concat(view.innerText.match(/Your team role does not include|Primary owner access|did not load|did not open/g) || []); })()`)) wrong.push(what + ', ' + at + ': ' + line);
    }
    // A page of somebody else, by its address: the first page.
    if (OWN[who]) for (const at of ['customers', 'settings', 'team', who === 'bea' ? 'apply-queue' : 'messages']) {
      await page.run(`void (location.hash = '${at}')`); await page.quiet();
      assert.notEqual(await page.run("document.querySelector('.s-view.is-active')?.id"), at, what + ' opened ' + at);
    }
    assert.deepEqual(page.problems, [], what);
    await page.close();
  }
  for (const who of Object.keys(people)) await Promise.all([walk(who, { width: 1280, height: 900 }), walk(who, { width: 390, height: 844 })]);

  // The queue opens where something is to do: Anna has the only role of Needs a person herself, for the others the next state is the first with work.
  for (const [who, state] of [['anna', 'needs-person'], ['olga', 'ready-to-apply'], ['ava', 'ready-to-apply']]) {
    const page = await browser.open(who, '/staff#apply-queue', { width: 1280, height: 900 });
    await page.sees('.aq-row');
    assert.equal(await page.run(`sight('${chosen}').dataset.state`), state, who);
    if (who === 'olga') { // a link wins
      await page.run("void (location.hash = 'apply-queue?match=leads')");
      await page.until(`sight('${chosen}')?.dataset.state === 'needs-person'`, 'the state of the link');
    }
    await page.close();
  }

  // Somebody who only applies: their roles, a take, and nothing that decides or closes.
  const ava = await browser.open('ava', '/staff#apply-queue', { width: 1280, height: 900 });
  await ava.sees('.aq-row[data-match="hers"]'); await ava.sees('.aq-row[data-match="free"]');
  assert.deepEqual(await ava.run("[...document.querySelectorAll('.aq-chips button')].map((node) => node.dataset.state).sort()"), ['needs-person', 'ready-to-apply', 'waiting-customer']);
  assert.doesNotMatch(await ava.run("document.querySelector('#aq-root').innerText"), /Decline|Results by source|Company leads|Company open/);
  await ava.click('.aq-row[data-match="hers"] button', 'Take');
  await ava.sees('.aq-row[data-match="hers"]', 'Taken by you');
  await ava.quiet();
  assert.doesNotMatch(await ava.run("sight('.aq-row[data-match=\"hers\"]').innerText"), /Mark job closed|Close/);
  assert.deepEqual(ava.problems, []);
  await ava.close();

  // The board and the bell of somebody who only applies: their roles and tasks. No way to a customer, and nothing that the server then refuses.
  put('matches', { id: 'sent', candidate_id: 'c2', company: 'Company sent', role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/sent', notes: '', decision: 'approved', created_at: iso(50) });
  put('applydesk_queue', { match_id: 'sent', candidate_id: 'c2', state: 'applied', state_at: iso(0), updated_at: iso(0) });
  put('applications', { id: 'app-sent', match_id: 'sent', status: 'submitted', notes: '', evidence_url: '', created_at: iso(0), updated_at: iso(0), recorded_by: 'ava@example.com' });
  for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const at = (text) => 'Ava at ' + size.width + ': ' + text, page = await browser.open('ava', '/staff#my-work', size);
    await page.sees('.wk-switch button', 'Board');
    await page.run("localStorage.setItem('gh-work-board', JSON.stringify({ person: 'me', by: '', kind: 'support', done: 'week' }))"); // somebody else chose this here before
    await page.click('.wk-switch button', 'Board');
    await page.until("document.querySelector('#work-board .wb-card[data-id=\"role hers\"]')", at('her role is on the board'));
    assert.deepEqual(await page.run("[...document.querySelectorAll('#work-board .wb-choice select')].map((node) => [...node.options].map(({ text }) => text).join()).filter((text) => /Roles/.test(text))"), ['All,Roles,Tasks'], at('the kinds'));
    if (size.width < 700) await page.pick('#work-board .wk-pick', 'doing');
    await page.click('#work-board .wb-card[data-id="role hers"] h4 button');
    await page.sees('.wb-facts .wb-actions button', 'Open'); await page.quiet();
    assert.equal(await page.run("[...document.querySelectorAll('.wb-facts .wb-actions button')].map((node) => node.innerText).join()"), 'Open', at('a way to a customer, or to give a role on'));
    await page.click('.d-sheet-close');
    if (size.width < 700) await page.pick('#work-board .wk-pick', 'done');
    await page.click('#work-board .wb-card[data-id="role sent"] h4 button');
    await page.sees('.wb-facts', 'It is sent. Owners and admins follow what comes of it.'); await page.quiet();
    assert.equal(await page.run("document.querySelectorAll('.wb-facts .wb-actions button').length"), 0, at('a sent role can be opened'));
    await page.click('.d-sheet-close');
    await page.click('#s-bell');
    await page.sees('#s-bell-list');
    await page.quiet();
    assert.doesNotMatch(await page.run("document.querySelector('#s-bell-list').innerText"), /customers write|did not load/, at('the bell'));
    assert.deepEqual(page.problems, [], at('board and bell'));
    await page.close();
  }

  put('staff_notices', { id: 9001, email: '', kind: 'news', by_email: 'anna@example.com', title: 'What a day', body: 'Thank you.', created_at: iso(1) });
  put('staff_notices', { id: 9002, email: 'olga@example.com', kind: 'news', ref_id: '9001', by_email: 'anna@example.com', created_at: iso(1) });
  // An owner looks as Applications: the pages of that access, no change, a sentence that says so, and the way back.
  const olga = await browser.open('olga', '/staff#team', { width: 390, height: 844 });
  await olga.click('#access summary', 'See Operations as someone with less access');
  await olga.sees('#see-as button', 'Applications');
  const saved = () => JSON.stringify(['applydesk_queue', 'booking_access', 'staff_tasks', 'staff_people', 'staff_notices'].map((table) => sql.prepare('SELECT * FROM ' + table).all())), stood = saved();
  await olga.click('#see-as button', 'Applications');
  await olga.sees('.s-see-bar', 'You see Operations as Applications');
  await olga.until(`${MENU}.join() === 'my-work,tasks,apply-queue'`, 'the menu of Applications');
  await olga.run("void (location.hash = 'apply-queue')");
  await olga.click('.aq-row[data-match="free"] button', 'Take');
  await olga.sees('.aq-status', 'You are only looking, as Applications. Nothing was saved.');
  assert.equal(await olga.run("(() => { const [bar, menu] = ['.s-see-bar', '.s-bar'].map((css) => document.querySelector(css).getBoundingClientRect()); return bar.bottom <= menu.top || menu.bottom <= bar.top; })()"), true, 'the sentence lies on the menu of the phone');
  // Her own bell, as Applications sees it: a line opens, and stays new for her.
  await olga.click('#s-bell');
  await olga.sees('#s-bell-list .nb-line.is-new', 'What a day');
  assert.equal(await olga.run("Boolean(sight('#s-bell-list button', 'Mark all as read'))"), false, 'mark all, while she looks');
  const number = await olga.text('#s-bell .s-bell-n');
  await olga.click('#s-bell-list .nb-line.is-new', 'What a day'); await olga.quiet();
  assert.deepEqual([number, await olga.text('#s-bell .s-bell-n'), await olga.run("Boolean(sight('#s-bell-list .nb-line.is-new', 'What a day'))"), await olga.run("Boolean(sight('#s-bell-list button', 'Mark all as read'))")], ['1', '1', true, false], 'her bell after a click');
  assert.equal(saved(), stood, 'something was saved while she looked');
  await olga.click('.s-see-bar button', 'Back to your own');
  await olga.until(`!document.querySelector('.s-see-bar') && ${MENU}.length > 14`, 'her own menu');
  await olga.close();
} finally { await browser.close(); }
assert.deepEqual([...new Set(wrong)], []);
console.log('Passed every page of Operations for Owner, Admin, Applications and Bookings, on a computer and a phone.');
