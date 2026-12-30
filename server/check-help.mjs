import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// The small "?" beside a heading of Operations and its texts (dist/staff-help.js): first the words, then each one in a real Chrome at 1280 and at 390,
// for an owner, for Applications and for Bookings. Synthetic people only. SLOW=900 slows the answers, WIDE=1 makes the letters wider.

// ---------- 1. The words ----------
const dist = new URL('../dist/', import.meta.url), read = (name) => readFile(new URL(name, dist), 'utf8');
const source = await read('staff-help.js'), HELP = {};
for (const [, key, name, text] of source.matchAll(/^  '?([\w-]+)'?: \['([^']+)', '([^']+)'\],\r?$/gm)) HELP[key] = [name, text];
assert.equal(Object.keys(HELP).length, (source.match(/^  \S+: \[/gm) || []).length, 'every line of HELP is read here');
const used = new Set();
for (const name of (await readdir(dist)).filter((name) => /^staff.*\.(js|html)$/.test(name) && name !== 'staff-help.js')) {
  for (const [, one, two] of (await read(name)).matchAll(/data-help="([^"]+)"|helpButton\('([^']+)'\)/g)) { assert.ok(HELP[one || two], name + ' asks for the text ' + (one || two)); used.add(one || two); }
}
assert.deepEqual(Object.keys(HELP).filter((key) => !used.has(key)), [], 'a text that no page shows');
for (const key of ['control', 'apply-queue', 'jobs-found', 'board', 'access', 'employer-emails', 'job-mailbox', 'computers', 'hr-emails']) assert.ok(HELP[key], key + ' has its text');
const CODE = /\b(API|server|database|endpoint|JSON|token|cron|worker|sync|deploy|bug|cache|backend|queue state|parameter|URL|Cloudflare|migration|flag|boolean|null)\b/i;
for (const [key, [, text]] of Object.entries(HELP)) {
  const words = text.split(/\s+/).length;
  assert.ok(words >= 15 && words <= 40, key + ' has ' + words + ' words');
  assert.doesNotMatch(text, /[\u2013\u2014!]|please|simply|just /i, key);
  assert.doesNotMatch(text, CODE, key + ' uses a word of programmers');
  assert.match(text, /[.?]$/, key);
}
// What a text calls by name stands on the screen under that name.
const screens = (await Promise.all((await readdir(dist)).filter((name) => /^staff.*\.(js|html)$/.test(name) && name !== 'staff-help.js').map(read))).join('\n');
for (const [key, names] of Object.entries({ 'my-work': ['Days away and morning email'], 'team-work': ['Share out', 'Move to'], 'jobs-found': ["'Add'", "'Skip'"], 'apply-queue': ['Mark applied', 'You took this role for 2 hours.'], 'hr-emails': ['By role', 'Allow sending'],
  messages: ['Needs a reply'], 'employer-emails': ['This was wrong'], whatsapp: ['Take this chat'], computers: ['Needs you'], control: ["'Runs'", "'Defaults'"], 'job-mailbox': ['Job mailbox'] })) for (const name of names) assert.ok(screens.includes(name), key + ' speaks of ' + name + ', and no screen says it');
console.log('Passed the words: ' + used.size + ' texts, each of them used, short and plain.');

// ---------- 2. The pages ----------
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
  async first() { return this.read().results[0] || null; }
  async all() { return this.read(); }
  async run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const people = Object.fromEntries(['olga', 'anna', 'alf', 'bea'].map((id) => [id, { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' }]));
const now = new Date().toISOString(), day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
for (const [who, role, access] of [['anna', 'admin', ''], ['alf', 'bookings', 'applications'], ['bea', 'bookings', '']]) put('booking_access', { email: who + '@example.com', enabled: 1, role, access, updated_at: now });
put('candidates', { id: 'ada', email: 'ada@example.com', created_at: now });
put('candidate_profiles', { candidate_id: 'ada', name: 'Ada Demo', location: 'Dublin', education_level: 'MSc', target_roles: 'Analyst', skills: 'SQL', employment_preferences: 'Full time', updated_at: now });
put('customer_services', { id: 's-ada', candidate_id: 'ada', service: 'application-support', purchased_on: day(-20), expires_on: day(60), note: '', granted_by: 'olga@example.com', granted_at: now, updated_by: 'olga@example.com', updated_at: now });

const browser = await openBrowser('help', { worker, env, people });
if (!browser) { console.log('Skipped the screens with a "?": no Chrome on this computer.'); process.exit(0); }
const start = async (who, path, shape) => {
  const page = await browser.open(who, path, shape);
  if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1");
  return page;
};
// Where each one is: the page, and what is pressed there first.
const SPOTS = { 'my-work': ['my-work'], board: ['my-work', ['.wk-switch button', 'Board']], 'team-work': ['my-work', ['.wk-switch button', 'Team']], overview: ['today'], pipeline: ['pipeline'], customers: ['customers'], contacts: ['contacts'], 'jobs-found': ['jobs-found'],
  'apply-queue': ['apply-queue'], 'hr-emails': ['hiring-contacts'], messages: ['messages'], 'employer-emails': ['messages', ['#message-switch button', 'Job inbox']], tasks: ['tasks'], workflow: ['workflow'], whatsapp: ['whatsapp'], growth: ['growth'], mailings: ['growth'], access: ['team'], computers: ['team'], 'team-email': ['team'],
  database: ['database'], settings: ['settings'], control: ['control'], 'job-mailbox': ['customers?customer=ada&tab=account'] };
assert.deepEqual(Object.keys(SPOTS).sort(), Object.keys(HELP).sort(), 'every text is looked at');
const spot = (key) => `.hp[aria-label="Help: ${HELP[key][0]}"]`;
const seen = (page) => page.run(`[...document.querySelectorAll('.hp')].filter((node) => node.checkVisibility()).map((node) => node.getAttribute('aria-label').slice(6))`);
try {
  for (const [size, shape] of Object.entries({ desk: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    const page = await start('olga', '/staff', shape);
    for (const [key, [place, press]] of Object.entries(SPOTS)) {
      await page.goto('/staff#' + place);
      if (press) await page.click(...press);
      await page.sees(spot(key));
      await page.quiet();
      assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, key + ' at ' + size + ' scrolls sideways');
      await page.click(spot(key));
      await page.sees('.hp-pop', HELP[key][1]);
      const at = await page.run(`(() => { const a = document.querySelector('${spot(key)}').getBoundingClientRect(), b = document.querySelector('.hp-pop').getBoundingClientRect(); return { w: a.width, h: a.height, left: b.left, right: innerWidth - b.right, top: b.top, bottom: innerHeight - b.bottom, apart: Math.min(Math.abs(b.top - a.bottom), Math.abs(a.top - b.bottom)) }; })()`);
      assert.ok(at.left >= 0 && at.right >= 0 && at.top >= 0 && at.bottom >= 0 && at.apart < 12, key + ' at ' + size + ' opens beside its button: ' + JSON.stringify(at));
      if (size === 'phone') assert.ok(at.w >= 44 && at.h >= 44, key + ' is too small for a finger: ' + JSON.stringify(at));
      assert.equal(await page.run("document.activeElement.className"), 'cd-pop hp-pop', 'a screen reader says the words');
      await page.press('Escape');
      await page.until("!document.querySelector('.hp-pop')", key + ' closes with Escape');
      assert.equal(await page.run(`document.activeElement === document.querySelector('${spot(key)}')`), true, key + ': the button has the focus again');
      // What is open around it stays open, and the heading is read without the text.
      if (key === 'job-mailbox') assert.equal(await page.run("Boolean(document.querySelector('.cd-ws[open]'))"), true, 'Escape closes the words, not the window');
    }
    // By keyboard, and a second press closes it.
    await page.goto('/staff#tasks');
    await page.sees(spot('tasks'));
    await page.run(`document.querySelector('${spot('tasks')}').focus()`);
    await page.press('Enter');
    await page.sees('.hp-pop', HELP.tasks[1]);
    await page.press('Escape');
    await page.click(spot('tasks')); await page.sees('.hp-pop');
    await page.click(spot('tasks')); await page.until("!document.querySelector('.hp-pop')", 'the second press closes it');
    assert.deepEqual(page.problems, []);
    await page.close();
    // A smaller access has the pages it may open, and the "?" of nothing else.
    for (const [who, allowed] of [['alf', ['My work', 'Board', 'Apply queue', 'Tasks']], ['bea', ['My work', 'Board', 'Messages', 'Tasks', 'WhatsApp']]]) {
      const other = await start(who, '/staff', shape), found = new Set();
      await other.sees('.s-view.is-active');
      for (const hash of await other.run("[...document.querySelectorAll('#staff-tabs a:not([hidden])')].map((link) => link.hash)")) { await other.goto('/staff' + hash); await other.quiet(); for (const name of await seen(other)) found.add(name); }
      await other.goto('/staff#my-work'); await other.click('.wk-switch button', 'Board'); await other.sees(spot('board')); found.add('Board');
      assert.deepEqual([...found].sort(), [...allowed].sort(), who);
      assert.deepEqual(other.problems, []);
      await other.close();
    }
  }
} finally { await browser.close(); }
console.log('Passed the "?" on every page in a real Chrome, at 1280 and at 390.');
