import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { LOOK } from '../scripts/page-scroll.mjs';
import worker from '../dist/server/index.js';

// Scrolling, on every page of Operations: a computer, a low laptop, a tablet and a phone, with the menu open, folded to icons and behind its
// button. No page is wider than the screen, no text is cut off or squeezed away, everything that scrolls reaches its end, nothing lies on the
// last buttons, and the wheel moves the page wherever the mouse stands. A new page is looked at without a line here. Fictional people.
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
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32),
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin };
const olga = { 'oai-authenticated-user-id': 'olga', 'oai-authenticated-user-email': 'olga@example.com' };
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const iso = (hours = 0) => new Date(Date.now() - hours * 3600000).toISOString();
const long = (n) => iso(n === 1 ? 6000 : n); // one of them waits since 250 days: its day is written with the year, and that needs more room
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });

// ---------- Something on every page, with names as long as real ones ----------
for (const [email, role] of [['anna.with-a-long-name@example.com', 'admin'], ['bea@example.com', 'bookings']]) put('booking_access', { email, enabled: 1, role, updated_at: iso(900) });
const NAMES = ['Ada Demo', 'Maximiliana Longname-Sampleton', 'Ben Demo', 'Cara Demo', 'Dora Demo', 'Emil Demo', 'Finn Demo'];
NAMES.forEach((name, n) => {
  const id = 'c' + n;
  put('candidates', { id, email: name.toLowerCase().replaceAll(' ', '.') + '@example.com', created_at: iso(900), lead_email: n % 3 ? 'olga@example.com' : null });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: iso(900) });
  put('application_permissions', { candidate_id: id, mode: n === 6 ? 'paused' : 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaExpiry":"' + day(700) + '"}', updated_at: iso(900) });
  put('customer_services', { id: 'service-' + id, candidate_id: id, service: 'application-support', purchased_on: day(-60), expires_on: day(300), granted_by: 'olga@example.com', granted_at: iso(900), updated_by: 'olga@example.com', updated_at: iso(900) });
  for (let role = 0; role < 4; role += 1) {
    const match = id + '-m' + role;
    put('matches', { id: match, candidate_id: id, company: role ? 'Company ' + role : 'The International Sample Company of Examples', role: role ? 'Analyst' : 'Senior Associate for Data, Reporting and Analytics', location: 'Dublin', url: 'https://jobs.example/' + match, notes: '', decision: 'pending', created_at: iso(50) });
    put('applydesk_queue', { match_id: match, candidate_id: id, state: ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer'][role], state_at: iso(30), updated_at: iso(30), due_on: day(role - 2) });
  }
  put('support_messages', { id: 'message-' + n, candidate_id: id, message: 'When do you send the next one? I have changed my telephone number.', created_at: long(n) });
  put('public_enquiries', { id: 'visitor-' + n, reply_email: 'visitor' + n + '@example.com', customer_name: 'Vera Visitor ' + n, message: 'Hello, what do you offer?', created_at: iso(n) });
  put('wa_chats', { id: 'chat-' + n, wa_id: '35387000000' + n, name, state: ['waiting', 'human', 'bot'][n % 3], assigned_to: n % 3 === 1 ? 'anna.with-a-long-name@example.com' : null, handoff_reason: n % 3 ? '' : 'Asked for a person', last_in_at: long(n), created_at: iso(6100), updated_at: long(n) });
  put('wa_messages', { id: 'chat-line-' + n, chat_id: 'chat-' + n, direction: 'in', author: 'customer', body: 'I want to talk to a person about my application.', created_at: long(n) });
  put('staff_tasks', { id: 'task-' + n, title: 'Call the college about the letter of ' + name, status: ['todo', 'doing', 'waiting', 'done'][n % 4], priority: 'normal', assignee_email: n % 2 ? 'olga@example.com' : null, due_on: day(n - 3), created_by: 'olga@example.com', created_at: iso(9), updated_at: iso(9) });
});
let turn = 0;
async function call(path, data) {
  const response = await worker.fetch(new Request(origin + path, { method: 'POST', headers: { origin, ...olga, 'CF-Connecting-IP': '192.0.2.' + (turn += 1), 'content-type': 'application/json' }, body: JSON.stringify(data) }), env);
  assert.ok(response.ok, path + ' ' + response.status + ' ' + (await response.text()).slice(0, 200));
}
for (let n = 0; n < 12; n += 1) await call('/api/staff/crm/people', { name: 'Fair Person With Three Names ' + n, email: 'fair.person.with.three.names' + n + '@example.org', company: 'Example College of Further Education' });

const browser = await openBrowser('scrolling of Operations', { worker, env, people: { olga } });
if (!browser) { console.log('scrolling of Operations: no local Chrome, skipped.'); process.exit(0); }
const wrong = [];
try {
  // The next page is asked for as soon as the one before has all its answers, and is looked at while the one after it loads.
  // Until somebody chooses, the menu is open on a computer, folded on a tablet and behind its button on a phone (staff-side.js).
  async function walk(what, size, menu) {
    const page = await browser.open('olga', '/staff', size);
    await page.sees('#my-work .wk-line');
    // WIDE=1: letters as wide as on a computer with other fonts (GitHub's are wider than those of Windows).
    if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1"); // buttons and dropdowns do not take the letters of the page
    if (menu === 'open' && size.width < 1024) await page.click('#staff-side-toggle');
    assert.equal(await page.run("['s-side-off', 's-side-min'].find((name) => document.documentElement.classList.contains(name)) ?? 'open'"), menu, what);
    const pages = await page.run("[...document.querySelectorAll('#staff-tabs a:not([hidden])')].map((link) => link.hash.slice(1))");
    assert.ok(pages.length >= 16, pages.join());
    for (const at of pages) {
      await page.run(`void (location.hash = '${at}')`);
      await page.until(`document.querySelector('.s-view.is-active')?.id === '${at}'`, what + ': ' + at);
      await page.quiet();
      for (const line of await page.run(LOOK)) wrong.push(what + ', ' + at + ': ' + line);
      // What is ticked: its bar lies over the round button, wherever that stands.
      if (menu === 's-side-off' && at === 'contacts') {
        await page.click('#contacts .ct-people input[type="checkbox"]');
        await page.sees('.ct-bulk button', 'Clear');
        for (const line of await page.run(`[...document.querySelectorAll('.ct-bulk button')].filter((node) => node.checkVisibility()).flatMap((node) => {
          const { right, top, height } = node.getBoundingClientRect(), over = document.elementFromPoint(right - 8, top + height / 2);
          return node.contains(over) ? [] : [node.textContent + ' lies under ' + (over?.id || over?.className)];
        })`)) wrong.push(what + ', ' + at + ': ' + line);
        await page.click('.ct-bulk button', 'Clear');
      }
      if (size.width < 500 || at !== 'customers' && at !== 'contacts') continue;
      // The wheel over the page, over the header and over the menu moves the page.
      for (const [where, x, y] of [['the page', size.width * .6, size.height * .6], ['the header', size.width * .5, 20], ...(menu === 's-side-off' ? [] : [['the menu', 34, size.height * .5]])]) {
        await page.run("scrollTo({ top: 0, behavior: 'instant' })");
        if (await page.run('document.documentElement.scrollHeight - innerHeight') < 40) break;
        await page.wheel(x, y, 200);
        try { await page.until("scrollY > 0 || document.getElementById('staff-tabs').scrollTop > 0", 'the wheel over ' + where); } catch { wrong.push(what + ', ' + at + ': the wheel does nothing over ' + where); }
      }
    }
    assert.deepEqual(page.problems, [], what);
    await page.close();
  }
  await Promise.all([walk('a computer', { width: 1280, height: 800 }, 'open'), walk('a tablet, menu folded', { width: 768, height: 1024 }, 's-side-min')]);
  await Promise.all([walk('a low laptop', { width: 1366, height: 600 }, 'open'), walk('a phone', { width: 390, height: 844 }, 's-side-off')]);
  await Promise.all([walk('a small phone', { width: 340, height: 640 }, 's-side-off'), walk('a tablet, menu open', { width: 768, height: 1024 }, 'open')]);
  // From about 1400 px a page may have two columns. A page that is one list keeps the whole width: Control showed its table in one half, with the
  // columns after the first cut off, beside an almost empty half, and Hiring contacts stood beside its own switch.
  const wide = await browser.open('olga', '/staff', { width: 1440, height: 900 });
  for (const [at, part] of [['control', '#control-panel'], ['hiring-contacts', '#outreach-panel']]) {
    await wide.run(`void (location.hash = '${at}')`);
    await wide.until(`document.querySelector('.s-view.is-active')?.id === '${at}'`, at);
    await wide.quiet();
    const [half, whole] = await wide.run(`['${part}', '#${at}'].map((name) => Math.round(document.querySelector(name).getBoundingClientRect().width))`);
    if (half < whole - 2) wrong.push('a wide screen, ' + at + ': ' + half + ' of ' + whole + ' px');
  }
} finally { await browser.close(); }
assert.deepEqual([...new Set(wrong)], [], 'scrolling');
console.log('Passed the scrolling of every page of Operations: a computer, a low laptop, a tablet and two phones.');
