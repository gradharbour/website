import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// Everything that names a service is connected to the one list, server/services.mjs (Akshay, 28 Dec 2026: "keep everthing and every features connected
// so that yo can get to know what to change next"). 1: every place a visitor or a customer reads is compared with the list, and each one that differs
// is named with what to do; node server/check-services-connected.mjs --list prints them all. 2: one change, followed in a real Chrome: a customer with
// older services, moved in Operations, reads today's services on their own dashboard. Fictional people.
const listing = process.argv.includes('--list');
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const { SERVICE_CATALOGUE: list, serviceIdFor } = new Function(await read('server/services.mjs') + '\nreturn { SERVICE_CATALOGUE, serviceIdFor };')();
const today = list.filter((item) => item.onSale).map(({ name }) => name), older = list.filter((item) => !item.onSale).map(({ name }) => name);

// ---------- 1. Every place ----------
const problems = [];
let places = 0;
function place(where, found, wanted = today) {
  const add = wanted.filter((name) => !found.includes(name)), out = found.filter((name) => !wanted.includes(name));
  places += 1;
  if (listing) console.log((add.length || out.length ? 'CHANGE  ' : 'ok      ') + where);
  if (add.length) problems.push(where + ': add ' + add.join(', '));
  if (out.length) problems.push(where + ': take out or rename ' + out.join(', '));
}
const all = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);
const named = (text, names) => names.filter((name) => text.toLowerCase().includes(name.toLowerCase()));
place('dist/index.html, the cards', all(await read('dist/index.html'), /href="\/services#[a-z-]+">(?:(?!<\/a>)[\s\S])*?<h3>([^<]+)<\/h3>/g));
place('dist/services.html, the cards', all(await read('dist/services.html'), /<article class="v3-card v5-service[^"]*" id="[a-z-]+">[\s\S]*?<h3>([^<]+)<\/h3>/g));
for (const page of ['contact', 'book']) place('dist/' + page + '.html, the choices', [...(await read('dist/' + page + '.html')).matchAll(/<option value="([a-z-]+)">([^<]+)<\/option>/g)].filter(([, key]) => serviceIdFor(key)).map(([, , name]) => name));
const page = {};
new Function('window', await read('dist/funnel-config.js'))(page);
place('dist/funnel-config.js', page.GH_FUNNEL.services.map(({ name }) => name));
for (const path of ['dist/faq.html', 'dist/llms.txt', 'dist/refunds.html']) place(path + ', the text', named(await read(path), today));
const seed = (await read('server/knowledge-seed.mjs')).split('const KB_SEED_SERVICES = [')[1].split(/\n\];/)[0];
place('server/knowledge-seed.mjs, the knowledge library', all(seed, /^  \['([a-z-]+)',/gm).map((id) => list.find((item) => item.id === id)?.name || id));
// Nothing a visitor or a customer opens names a service we no longer offer. customer-job.js: there it is the heading of the notes for an interview.
for (const file of (await readdir(new URL('../dist/', import.meta.url))).filter((name) => /\.(html|js|txt)$/.test(name) && !name.startsWith('staff') && name !== 'customer-job.js')) {
  const found = named(await read('dist/' + file), older);
  if (found.length || listing) place('dist/' + file + ', no older service', found, []);
}
assert.deepEqual(problems, [], problems.length + ' places differ from server/services.mjs. Change next:\n' + problems.join('\n'));
console.log('Passed: ' + places + ' places name exactly the services of server/services.mjs.');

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
// ---------- 2. One change, from Operations to the customer ----------
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32) };
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' }), at = new Date().toISOString();
// The two pages a customer with older services was seen on, on 28 Dec 2026: six services, five of them for the same days.
put('candidates', { id: 'ada', email: 'ada@example.com', created_at: at });
put('candidate_profiles', { candidate_id: 'ada', name: 'Ada Demo', location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: at });
for (const [service, ends] of [['application-support', 13], ['job-search', 19], ['interview-prep', 19], ['cv-rewrite', 19], ['linkedin', 19], ['career-launch', 19]]) {
  put('customer_services', { id: 'svc-' + service, candidate_id: 'ada', service, purchased_on: day(-12), expires_on: day(ends), granted_by: 'olga@example.com', granted_at: at, updated_by: 'olga@example.com', updated_at: at });
}
const browser = await openBrowser('services connected', { worker, env, people: { olga: person('olga'), ada: person('ada') } });
if (!browser) { console.log('services connected: no local Chrome, skipped.'); process.exit(0); }
try {
  const hers = await browser.open('ada', '/dashboard#services', { width: 1280, height: 900 });
  await hers.sees('#services-body', 'Career Launch Package');
  const desk = await browser.open('olga', '/staff#customers', { width: 1280, height: 900 });
  await desk.click('#customers button', 'Ada Demo');
  // The menu at the top of the window: which are not offered any more, and the way to put it right.
  await desk.click('.cd-ws-side .cd-drop', '6 services');
  await desk.sees('.cd-ws-side .cd-pop-list', '4 services no longer offered');
  await desk.click('.cd-ws-side .cd-pop .button', 'Move to today’s services');
  await desk.click('.cd-move .button', 'Move to today’s services');
  for (const name of ['LinkedIn Daily Posts', 'HR Email Outreach']) await desk.click('.cd-move label', name);
  await desk.click('.cd-move .cd-form button', 'Move');
  await desk.sees('.cd-ws-status', 'Moved to today’s services.');
  // Every other place of Operations that names what she has.
  const side = await desk.until("[...document.querySelectorAll('.cd-ws-side .cd-drop')].find((one) => one.textContent.startsWith('4 services'))?.textContent", 'the menu at the top of the window');
  assert.equal(side, '4 services', 'nothing ends soon any more');
  await desk.click('.cd-ws-side .cd-drop', '4 services');
  const menu = await desk.run("document.querySelector('.cd-ws-side .cd-pop-list').textContent");
  assert.deepEqual([named(menu, today), named(menu, older)], [today, []], menu);
  for (const path of ['/api/staff/progress', '/api/staff/service-access?view=active']) {
    const answer = await worker.fetch(new Request('https://gradharbour.example' + path, { headers: person('olga') }), env), data = await answer.json();
    // Only the names: the team note of a new one may say what it is in place of.
    const text = data.services ? data.services.map((item) => item.label).join('\n') : JSON.stringify(data);
    assert.equal(answer.status, 200, path);
    assert.deepEqual([named(text, today), named(text, older)], [today, []], path);
  }
  await desk.close();
  await hers.click('#c-refresh-quick');
  await hers.sees('#services-body', 'Past services (4)');
  // What she reads now, without the folded past: today's four and nothing else, all to the later day; the work is on LinkedIn alone.
  const now = await hers.run(`(() => { const body = document.querySelector('#services-body').cloneNode(true); body.querySelector('details').remove(); return body.textContent; })()`);
  assert.deepEqual([named(now, today), named(now, older)], [today, []], now);
  assert.match(now, /4 services19 days left/);
  assert.ok(!(await hers.run("document.querySelector('#home-next')?.textContent ?? ''")).includes('ends in 13 days'), 'the reminder of the earlier end is gone too');
  console.log('Passed the way of one change: moved in Operations, and the customer reads today’s services on their dashboard.');
} finally { await browser.close(); }
process.exit(0);
