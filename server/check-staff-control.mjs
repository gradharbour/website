import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// Operations > Control in a real Chrome: every setting in exactly one place, a save from its own answer, a save that came second, up to 100
// customers with a preview that equals the result, two open pages that follow each other, the keyboard alone, the phone, and who may do what.
// Fictional example.com people.

// ---------- Who acts on a setting ----------
// The list says for each setting who reads it, and Control shows "Not in use yet" from that. So the word has to be true: each name stands where
// it is said to be read, and one that is said to be only the tool's is read nowhere in the server.
const here = new URL('./', import.meta.url);
const source = await readFile(new URL('engine-settings.mjs', here), 'utf8');
const list = new Function('fail', 'stmt', source + '\nreturn { all: ENGINE_CATALOGUE, groups: ENGINE_GROUPS };')(null, null);
const together = async (folder, kind) => (await Promise.all((await readdir(folder)).filter((name) => kind.test(name) && !/^(check-|engine-settings)/.test(name)).map((name) => readFile(new URL(name, folder), 'utf8')))).join('\n');
// What stands under the list in its own file reads some of them too (the days until a follow-up).
const [server, tool] = [await together(here, /\.mjs$/) + source.split('const ENGINE_BY_KEY')[1], await together(new URL('../applyjet/gradharbour/', here), /\.py$/) + await together(new URL('../applyjet/tools/', here), /\.py$/)];
for (const { key, by, home } of list.all) {
  const read = home === 'engine_settings' ? ["'", '"'].some((mark) => server.includes(mark + key + mark)) : new RegExp('\\b' + key + '\\b').test(server);
  // The note for the writer: the server keeps it out of the log and out of a copy, and does nothing with what it says.
  if (key !== 'gh.note') assert.equal(read, by !== 'tool', key + (by === 'tool' ? ' is said to be the tool’s alone, and the server reads it' : ' is said to be read by the server'));
  // The names that are ours: the tool reads each of them itself. The others are its own (check-engine-link.mjs).
  if (by !== 'server' && key.startsWith('gh.')) assert(tool.includes(key), key + ' is read by the tool');
}
console.log('Passed the list of settings: each one is read where it is said to be read.');

// ---------- A small world ----------
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', here);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { calls += 1; return sql.prepare(this.query).get(...this.args) || null; }
  all() { calls += 1; return this.read(); }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const env = { DB, BUCKET: { async put() {}, async get() { return null; }, async delete() {} }, MAIL: { async send() { return { messageId: 'm' }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32),
  GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example', GRADHARBOUR_PORTAL_VAULT_KEY: Buffer.alloc(32, 7).toString('base64') };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, mate, bookings, c001] = ['owner', 'mate', 'bookings', 'c001'].map(person);
async function call(who, path, { method = 'GET', data, status = 200 } = {}) {
  calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...who, 'CF-Connecting-IP': '192.0.2.9', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data && JSON.stringify(data) }), env);
  const answer = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(answer).slice(0, 300));
  return answer;
}
const put = (query, ...args) => sql.prepare(query).run(...args);
const one = (query, ...args) => sql.prepare(query).get(...args);
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
put("INSERT INTO booking_access (email, enabled, updated_at, role, granted_by) VALUES ('mate@example.com', 1, ?, 'admin', 'owner@example.com')", ago(900));
// 104 customers with the service. All run except c102, who has never been started and has no CV. Customer 104 has no name for a page: an address.
const id = (n) => 'c' + String(n).padStart(3, '0');
sql.exec('BEGIN');
for (let n = 1; n <= 104; n += 1) {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id(n), id(n) + '@example.com', ago(9000 - n));
  put("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', 'MSc', 'Data Analyst', 'SQL', 'Full time', ?)", id(n), 'Person ' + String(n).padStart(3, '0'), ago(900));
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)", id(n) + ':as', id(n), ago(900), ago(900));
  if (n === 102) continue;
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?)", id(n), ago(900));
  put("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, updated_by, updated_at) VALUES (?, 1, 12, ?, 'owner@example.com', ?)", id(n), ago(900), ago(900));
}
sql.exec('COMMIT');
put("INSERT INTO engine_runs (id, candidate_id, agent, state, step, started_at, beat_at, finished_at) VALUES ('run-of-7', 'c007', 'desk-1', 'failed', 'build', ?, ?, ?)", ago(60), ago(50), ago(50));
put("INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, found, built, errors_json, run_id) VALUES ('report-of-7', 'c007', 'desk-1', ?, ?, 3, 0, '[\"The PDF was not made\"]', 'run-of-7')", ago(60), ago(50));

// ---------- 100 customers at once, without a page ----------
{
  const ids = Array.from({ length: 100 }, (item, index) => id(index + 1));
  const rows = (await call(mate, '/api/staff/engine')).customers;
  assert(calls <= 8, 'the list takes ' + calls + ' calls');
  const customers = ids.map((who) => ({ id: who, version: rows.find((row) => row.id === who).version }));
  const ask = (preview, change) => call(mate, '/api/staff/engine/bulk', { method: 'POST', data: { preview, customers, change } });
  const before = one('SELECT COUNT(*) AS n FROM engine_settings').n;
  const change = { settings: { 'schedule.min_fit': 80 } };
  const preview = await ask(true, change);
  assert.equal(one('SELECT COUNT(*) AS n FROM engine_settings').n, before, 'a preview writes nothing');
  const result = await ask(false, change);
  assert(calls <= 8, '100 customers take ' + calls + ' calls');
  assert.deepEqual([result.customers, result.refused], [preview.customers, preview.refused], 'preview equals result');
  assert.equal(result.customers.length, 100);
  await call(mate, '/api/staff/engine/bulk', { method: 'POST', data: { preview: true, customers: [...customers, { id: 'c101', version: '1.0' }], change }, status: 422 });
  // For the page: everybody as before.
  put('DELETE FROM engine_settings');
  // Who may not. What a customer and a bookings teammate ask is refused on the server, not only left out of the page.
  for (const who of [bookings, c001]) for (const [path, method, data] of [['', 'GET'], ['/runs', 'GET'], ['/runs/run-of-7', 'GET'], ['/defaults', 'GET'], ['/bulk', 'POST', { preview: true, customers, change }], ['/orders', 'POST', { kind: 'run', customers: ['c001'] }]])
    await call(who, '/api/staff/engine' + path, { method, data, status: 403 });
  await call(mate, '/api/staff/engine/defaults', { method: 'PUT', data: { version: '', change: { team: { sameJob: 3 } } }, status: 403 });
  console.log('Passed 100 customers at once: within 8 database calls, the preview writes nothing and equals the result, and only owners and admins may.');
}

const browser = await openBrowser('control', { worker, env, people: { owner, mate, bookings } });
if (!browser) { console.log('Skipped the screens of Control: no Chrome on this computer.'); process.exit(0); }
try {
  const line = (who) => `tr[data-customer="${who}"]`;
  const asks = (page, from = 0) => page.requests.slice(from).filter((item) => /\/api\/staff\/(engine|candidates)/.test(item));
  const field = (page, css) => page.run(`(() => { const box = sight(${JSON.stringify(css)}); return box.selectedOptions ? box.selectedOptions[0].text : box.value; })()`);
  const at = (key) => `select[data-id$=":${key}"]`;
  const look = (page) => page.run("dispatchEvent(new Event('online'))"); // the page's own question for news, now
  const rowsShown = (page) => page.run("document.querySelectorAll('tr[data-customer]').length");

  for (const [size, shape] of Object.entries({ desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    const page = await browser.open('owner', '/staff#engine', shape);
    await page.sees(line('c001'));
    assert.match(await page.text('.ctl-strip'), size === 'desktop' ? /^103 running 1 blocked 1 failed$/ : /^4 running 100 blocked 1 failed$/, 'the numbers');
    assert.equal(await rowsShown(page), 50);
    await page.click('.ctl-customers button', 'Show 50 more of 104');
    assert.equal(await rowsShown(page), 100);

    // ---------- One setting, one save ----------
    await page.type('.ctl-customers input[type=search]', 'Person 001');
    await page.until("document.querySelectorAll('tr[data-customer]').length === 1");
    let from = page.requests.length;
    if (size === 'desktop') { // on a phone the lists stand in the settings only
      assert.equal(await field(page, line('c001') + ' ' + at('schedule.min_fit')), '70');
      await page.pick(line('c001') + ' ' + at('schedule.min_fit'), '2');
      await page.sees('#control-feedback', 'Lowest fit saved for Person 001.');
      assert.deepEqual(asks(page, from), ['PUT /api/staff/candidates/c001/engine'], 'a save is one question, its line comes from the answer');
      assert.equal(JSON.parse(one("SELECT settings_json AS v FROM engine_settings WHERE candidate_id = 'c001'").v)['schedule.min_fit'], 80);

      // Somebody else was faster: their value stands in the list, with who it was. Then the same choice works.
      const { version } = await call(mate, '/api/staff/candidates/c001/engine');
      await call(mate, '/api/staff/candidates/c001/engine', { method: 'PUT', data: { version, change: { settings: { 'schedule.min_fit': 60 } } } });
      from = page.requests.length;
      await page.pick(line('c001') + ' ' + at('schedule.min_fit'), '1');
      await page.sees(line('c001') + ' [role=alert]', 'mate@example.com');
      assert.equal(await field(page, line('c001') + ' ' + at('schedule.min_fit')), '60', 'the value of the other person');
      assert.deepEqual(asks(page, from).filter((item) => item.startsWith('GET /api/staff/engine')), [], 'without the whole list');
      page.problems.splice(0, page.problems.length, ...page.problems.filter((item) => !/409/.test(item)));
      await page.pick(line('c001') + ' ' + at('schedule.min_fit'), '2');
      await page.until(`!document.querySelector('${line('c001')} [role=alert]')`, 'the sentence to go');
    }

    // ---------- Many at once ----------
    await page.type('.ctl-customers input[type=search]', '');
    for (const more of ['Show 50 more', 'Show 4 more']) await page.click('.ctl-customers button', more);
    await page.click(line('c001') + ' .ctl-box');
    await page.click('.ctl-bulk button', 'All 104 shown');
    await page.sees('.ctl-bulk', '104 chosen, at most 100');
    assert.equal(await page.run("[...document.querySelectorAll('.ctl-bulk .ctl-bulk-row button')].every((item) => item.disabled)"), true);
    for (const who of ['c101', 'c103', 'c104', 'c100']) await page.click(line(who) + ' .ctl-box');
    await page.sees('.ctl-bulk', '100 chosen');
    const [doing, did] = size === 'desktop' ? ['Pause', 'Paused'] : ['Start', 'Started'];
    from = page.requests.length;
    await page.click('.ctl-bulk button', doing);
    await page.sees('.ctl-sentence');
    const told = await page.text('.ctl-sentence'), switches = () => one('SELECT COUNT(*) AS n FROM applydesk_autopilot WHERE running = 1').n, first = switches();
    if (size === 'desktop') {
      assert.equal(told, 'Pause for 99 customers. 1 is not running.');
      assert.equal(first, 103, 'nothing is written by the preview');
      await page.click('.ctl-outcome .button.primary', 'Pause for 99 customers');
      await page.sees('.ctl-sentence', did);
      assert.equal(await page.text('.ctl-sentence'), told.replace('Pause for', 'Paused for'), 'the result has the numbers of the preview');
      assert.equal(switches(), 4);
      await page.press('Escape');
      await page.gone('.ctl-bulk');
      assert.deepEqual(asks(page, from), ['POST /api/staff/engine/bulk', 'POST /api/staff/engine/bulk', 'GET /api/staff/engine'], 'preview, result, and the list once');
      assert.match(await page.text('.ctl-strip'), /^4 running 100 blocked/, 'paused, and without a CV nobody can start them again');
    } else {
      // These have a permission, but no CV and no answers: each refusal stands with its name and the reason.
      assert.match(told, /^There is nobody to do this for\. 100 cannot start: .+\.$/);
      await page.sees('.ctl-outcome li', 'Person 001');
      await page.click('.ctl-outcome button', 'Show all');
      await page.sees('.ctl-outcome li', 'Person 102');
      assert.equal(await page.run("Boolean(document.querySelector('.ctl-outcome .button.primary'))"), false, 'no button that does nothing');
      await page.press('Escape');
      await page.click('.ctl-bulk .ctl-clear');
    }

    // ---------- Every setting in exactly one place ----------
    await page.type('.ctl-customers input[type=search]', 'Person 001');
    await page.until("document.querySelectorAll('tr[data-customer]').length === 1");
    // A button on a phone, the first line of the menu on a desktop.
    if (size === 'phone') await page.click(line('c001') + ' .ctl-set');
    else { await page.click(line('c001') + ' .ctl-more button', 'More'); await page.click('.cd-pop-item', 'Settings'); }
    await page.sees('.es-rows');
    assert.match(await page.run('location.hash'), /settings=c001/, 'the address leads there');
    const keys = "[...document.querySelectorAll('.d-sheet .es-rows [data-setting]')].map((item) => item.dataset.setting)";
    const found = [];
    for (const { id: tab, label } of list.groups.filter((group) => group.id !== 'team')) {
      await page.click('.d-sheet .cd-seg button', label);
      await page.until(`document.querySelector('.d-sheet [data-id="group:${tab}"]').getAttribute('aria-pressed') === 'true'`);
      const shown = await page.run(keys);
      assert(shown.every((key) => list.all.find((entry) => entry.key === key).group === tab), label + ' holds only its own');
      found.push(...shown);
      assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, label + ' is not wider than the page');
      if (size === 'phone') assert.deepEqual(await page.run("[...document.querySelectorAll('.d-sheet :is(button, select, input[type=text], .crm-check, .es-choice label)')].filter((item) => item.checkVisibility() && item.getBoundingClientRect().height < 43.5).map((item) => item.textContent + ' ' + item.getBoundingClientRect().height)"), [], label + ': 44 points');
    }
    assert.equal(await page.run("document.querySelectorAll('.d-sheet .es-head[data-setting=running]').length"), 1);
    assert.deepEqual([...found, 'running'].sort(), list.all.filter((entry) => entry.who === 'ops').map((entry) => entry.key).sort(), 'each setting of a customer once in the sheet, none missing');
    // Own value, and back to the shared one.
    await page.click('.d-sheet .cd-seg button', 'Search');
    await page.sees('.d-sheet [data-setting="schedule.min_fit"]', 'Own value');
    await page.sees('.d-sheet .es-head', 'Last change');
    await page.click('.d-sheet [data-setting="schedule.min_fit"] .es-choice label', '90');
    await page.sees('.d-sheet .cd-said', 'Saved.');
    assert.equal(JSON.parse(one("SELECT settings_json AS v FROM engine_settings WHERE candidate_id = 'c001'").v)['schedule.min_fit'], 90);
    await page.click('.d-sheet [data-setting="schedule.min_fit"] button', 'Use the shared value (70)');
    await page.sees('.d-sheet [data-setting="schedule.min_fit"]', 'Same for everybody');
    assert.equal(one("SELECT settings_json AS v FROM engine_settings WHERE candidate_id = 'c001'").v, '{}');
    // A saved value that is no choice any more stays in sight.
    await call(owner, '/api/staff/candidates/c001/engine');
    put("UPDATE engine_settings SET settings_json = '{\"gh.skills\":9}', version = version + 1 WHERE candidate_id = 'c001'");
    await page.reload();
    await page.click('.d-sheet .cd-seg button', 'CV');
    assert.equal(await field(page, '.d-sheet [data-setting="gh.skills"] select'), 'Other: 9');
    await page.press('Escape');
    await page.gone('.d-sheet .es-rows');
    put("UPDATE engine_settings SET settings_json = '{\"schedule.min_fit\":80}', version = version + 1 WHERE candidate_id = 'c001'");

    // ---------- Defaults ----------
    await page.click('#control-views button', 'Defaults');
    await page.sees('.es-defaults .set-list');
    const everywhere = await page.run("[...document.querySelectorAll('.es-defaults [data-setting]')].map((item) => item.dataset.setting)");
    assert.deepEqual(everywhere.sort(), list.all.filter((entry) => entry.home === 'engine_settings' || entry.group === 'team').map((entry) => entry.key).sort(), 'each value for everybody once');
    await page.click('.es-defaults summary', 'Search');
    await page.sees('.es-defaults [data-setting="schedule.min_fit"]', '1 customer has a value of their own');

    // ---------- Runs ----------
    await page.click('#control-views button', 'Runs');
    await page.click('#control-root button, #control-root a', 'Person 007');
    await page.sees('.d-sheet', 'Failed');
    assert.match(await page.run('location.hash'), /run=run-of-7/);
    if (size === 'desktop') { // "Run again" is an order. The customer is paused by now, so the server says no with its reason.
      await page.click('.d-sheet button', 'Run again');
      await page.until("/paused/i.test(document.querySelector('.d-sheet').innerText)", 'the reason');
    }
    await page.press('Escape');
    assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true);
    assert.deepEqual(page.problems.filter((item) => !/ 4(09|22)/.test(item)), []);
    await page.close();
  }
  console.log('Passed Control on a desktop and a phone: one question for a save, who was faster, 100 at once with the same numbers before and after, every setting in one place, the defaults and a run.');

  // ---------- Two open pages ----------
  {
    const [a, b] = [await browser.open('owner', '/staff#control'), await browser.open('mate', '/staff#control')];
    for (const page of [a, b]) { await page.sees(line('c101')); await page.type('.ctl-customers input[type=search]', 'Person 10'); await look(page); await page.sees('body'); }
    await a.until(`performance.getEntriesByType('resource').some((item) => item.name.includes('/changes'))`, 'the first question for news');
    await b.until(`performance.getEntriesByType('resource').some((item) => item.name.includes('/changes'))`, 'the first question for news');
    const [fromA, fromB] = [a.requests.length, b.requests.length];
    await a.pick(line('c101') + ' ' + at('dailyCap'), '0');
    await a.sees('#control-feedback', 'CVs a day saved for Person 101.');
    await look(b);
    await b.until(`document.querySelector('${line('c101')} ${at('dailyCap')}').selectedOptions[0].text === '5'`, 'the value of the other page');
    assert.deepEqual(asks(b, fromB), ['GET /api/staff/engine?customer=c101'], 'only that customer is read');
    await look(a);
    await a.until(`performance.getEntriesByType('resource').filter((item) => item.name.includes('/changes')).length >= 2`, 'its own change comes back');
    assert.deepEqual(asks(a, fromA), ['PUT /api/staff/candidates/c101/engine'], 'the page that saved asks nothing more');
    // Not under a finger: while the list of choices is open in b, a change waits.
    await b.run(`sight('${line('c103')} ${at('dailyCap')}').focus()`);
    await b.run("for (const name of ['pointerdown', 'pointerup']) document.activeElement.dispatchEvent(new PointerEvent(name, { bubbles: true }))");
    await b.run("globalThis.held = document.activeElement");
    await a.pick(line('c103') + ' ' + at('dailyCap'), '1');
    await a.sees('#control-feedback', 'CVs a day saved for Person 103.');
    await look(b);
    await new Promise((resolve) => { setTimeout(resolve, 4500); });
    assert.equal(await b.run('held.isConnected && document.activeElement === held'), true, 'the open list is not taken away');
    await b.run('held.blur()');
    await b.until(`document.querySelector('${line('c103')} ${at('dailyCap')}').selectedOptions[0].text === '8'`, 'and then it follows');
    for (const page of [a, b]) { assert.deepEqual(page.problems, []); await page.close(); }
    console.log('Passed two open pages: a change of one shows in the other, which reads only that customer, and never under a finger.');
  }

  // ---------- The keyboard alone ----------
  {
    const page = await browser.open('owner', '/staff#control');
    await page.sees(line('c101'));
    const on = (what = 'dataset.id') => page.run(`document.activeElement?.${what} ?? ''`);
    const tab = async (want, what) => { for (let i = 0; i < 60; i += 1) { if (await on(what) === want) return; await page.press('Tab'); } assert.fail('Tab never came to ' + want + ', it is on ' + await on(what)); };
    await page.run("document.querySelector('.ctl-customers input[type=search]').focus()");
    await page.type('.ctl-customers input[type=search]', 'Person 103');
    await page.until("document.querySelectorAll('tr[data-customer]').length === 1");
    await tab('c103:tick');
    await page.press(' ');
    await page.sees('.ctl-bulk', '1 chosen');
    assert.equal(await on(), 'c103:tick', 'the keyboard stays where it was');
    await tab('bulk:pause');
    await page.press('Enter');
    await page.sees('.ctl-sentence', 'Pause for 1 customer.');
    assert.equal(await on('className'), 'button primary', 'the one button has the keyboard');
    await page.press('Enter');
    await page.sees('.ctl-sentence', 'Paused for 1 customer.');
    await page.press('Escape');
    await page.gone('.ctl-sentence');
    await page.sees(line('c103'), 'Blocked'); // paused, and without a CV
    await page.until("document.activeElement.textContent === 'Customers'", 'the keyboard at the top of the list, because the bar is gone');
    await page.run("document.querySelector('.ctl-customers input[type=search]').focus()");
    const more = 'More for Person 103';
    await tab(more, 'ariaLabel');
    await page.press('Enter');
    await tab('Settings', 'textContent');
    await page.press('Enter');
    await page.sees('.d-sheet .es-rows');
    await tab('group:rhythm');
    await page.press('Enter');
    await page.sees('.d-sheet .es-rows', 'CVs in one run');
    assert.equal(await on(), 'group:rhythm');
    await page.press('Escape');
    await page.gone('.d-sheet .es-rows');
    await page.until(`document.activeElement.ariaLabel === '${more}'`, 'the keyboard back on the menu it was opened from');
    assert.deepEqual(page.problems, []);
    await page.close();
    console.log('Passed the keyboard alone: choose, pause, open the settings, change the part, and back to the same button.');
  }

  // ---------- Who sees what ----------
  {
    // The owner of the queue lost their access: the value stays in sight, and says so.
    put("INSERT OR REPLACE INTO crm_settings (key, value, updated_by, updated_at) VALUES ('applydesk', '{\"owner\":\"gone@example.com\",\"parallel\":4}', 'owner@example.com', ?)", ago(1));
    const admin = await browser.open('mate', '/staff#control?view=defaults');
    await admin.sees('.es-defaults', 'Only an owner changes these values. You can read them.');
    assert.equal(await field(admin, '.es-defaults [data-setting=owner] select'), 'Other: gone@example.com (no access now)');
    await admin.sees('.es-defaults [data-setting=owner]', 'This person has no access now, so the first site owner gets the tasks');
    assert.equal(await admin.run("[...document.querySelectorAll('.es-defaults :is(select, input, textarea)')].every((item) => item.disabled)"), true);
    assert.deepEqual(admin.problems, []);
    await admin.close();
    const desk = await browser.open('bookings', '/staff#control');
    await desk.until("!document.querySelector('#staff-workspace').hidden", 'the console');
    await desk.sees('#older-engine-fold');
    assert.equal(await desk.run("Boolean(sight('#control-root'))"), false, 'a bookings teammate sees only the row of the older engine');
    assert.deepEqual(asks(desk), [], 'and their page asks for nothing of it');
    assert.deepEqual(desk.problems, []);
    await desk.close();
    console.log('Passed the roles: an admin reads the defaults, a teammate without access stays in sight, and bookings has only the older engine.');
  }
} finally { await browser.close(); }
