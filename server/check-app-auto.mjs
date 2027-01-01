// Two windows of the ApplyJet app (server/app-auto.mjs): "What runs by itself" (dist/staff-app-auto.js) and "Gmail accounts" (dist/staff-app-gmail.js), with made-up customers.
//   1. without a browser: what stands behind each customer, who may see and do it, and the page of Google that is opened on a computer of the team: one link for one customer, the same
//      one that stands in an email which went out, on record, and nothing of it in the log
//   2. in a real Chrome: every button is pressed, and what it does is looked up in the database; what changes there shows in the open window by itself
//   node server/build.mjs && node --no-warnings --import ./scripts/d1-limits.mjs server/check-app-auto.mjs       (PICTURES=<folder> keeps what the windows look like)
import assert from 'node:assert/strict';
import { look } from '../scripts/app-look.mjs';
import { pressApp } from '../scripts/app-press.mjs';
import { fillApp, fillKeys } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, iso, makeWorld, origin, worker } from '../scripts/data-world.mjs';

const site = await makeWorld(['use']), { env, call, add, put, row, rows, count } = site, GMAIL = '/api/staff/app/gmail', AUTO = '/api/staff/app/auto', HERE = (id) => `/api/staff/candidates/${id}/connect-here`;
await fillApp(site);

// ---------- 1. Without a browser ----------
{ // Before Google is set up nobody can be connected, and that is said.
  const { ready, customers } = await call(GMAIL);
  assert.deepEqual([ready, customers.length, new Set(customers.map((one) => one.state)).size], [false, 9, 1]);
  assert.match((await call(HERE('eva'), { data: {} }, 503)).error, /not set up/i);
}
await fillKeys(site);
// Conor is connected and was read some minutes ago. Tomasz was, and Google ended it. Maria got the email with the button yesterday. Sunita's job email is not at Google.
const READ = iso(-0.004), ENDED = iso(-0.5), WAS = iso(-20);
add('automation_state', { key: 'applydesk-mail-cursor:conor', value: READ, updated_at: READ }); add('automation_state', { key: 'google-connections', value: '2', updated_at: READ }); // the count of all who ever said yes
add('customer_addresses', { candidate_id: 'tomasz', jobs_email: 'tomasz.jobs@example.net', jobs_at: iso(-21), jobs_by: 'customer' });
add('job_mailboxes', { candidate_id: 'tomasz', address: 'tomasz.jobs@example.net', encrypted_token: '', connected_at: WAS, disconnected_at: ENDED });
add('service_mail', { id: 'reconnect-tomasz-' + WAS, candidate_id: 'tomasz', kind: 'reconnect', next_at: ENDED, sent_at: ENDED, attempts: 1 });
add('customer_addresses', { candidate_id: 'sunita', jobs_email: 'sunita.jobs@outlook.com', jobs_at: iso(-21), jobs_by: 'customer' });
await call('/api/staff/candidates/maria/connect-email', { data: {} });
put("UPDATE connect_links SET asked_at = ? WHERE candidate_id = 'maria'", iso(-1)); put("UPDATE service_mail SET sent_at = ? WHERE candidate_id = 'maria' AND kind = 'connect'", iso(-1));
{
  const data = await call(GMAIL), reads = count.calls, of = (id) => data.customers.find((one) => one.id === id), short = (id) => { const { state, code, address } = of(id); return [state, code, address]; };
  assert.ok(reads <= 9, 'the list of Gmail accounts takes ' + reads + ' database calls');
  assert.deepEqual([data.ready, data.used, data.most, data.customers.length], [true, 2, 100, 9]);
  assert.deepEqual({ conor: short('conor'), tomasz: short('tomasz'), maria: short('maria'), sunita: short('sunita'), eva: short('eva'), aoife: short('aoife'), liam: short('liam') }, {
    conor: ['connected', 'same', 'conor.jobs@example.net'], tomasz: ['stopped', null, 'tomasz.jobs@example.net'], maria: ['asked', null, 'maria.jobs@example.net'], sunita: ['none', 'address', 'sunita.jobs@outlook.com'], eva: ['none', 'blocked', 'eva@example.com'], aoife: ['none', null, 'aoife@example.com'], liam: ['none', null, 'liam@example.com'] });
  assert.equal(of('eva').left, 'No Application Support now, so it is not read');
  assert.ok(of('conor').read >= READ && of('maria').sent);
  assert.doesNotMatch(JSON.stringify(data), /token|made-up|connect-email\//, 'no permission and no link stands in the list');
}
// The link: one for one customer, good for the page of Google, and given again as long as it works.
const aoife = await call(HERE('aoife'), { data: {} }), link = (id) => row('SELECT token_hash AS hash, mail_id AS mail, asked_by AS "by" FROM connect_links WHERE candidate_id = ?', id);
assert.ok(aoife.url.startsWith(origin + '/connect-email/')); assert.equal(aoife.address, 'aoife@example.com');
assert.deepEqual(await call(HERE('aoife'), { data: {}, who: 'admin' }), aoife, 'a second press opens the same page');
assert.equal(rows("SELECT id FROM service_mail WHERE candidate_id = 'aoife' AND kind = 'connect'").length, 0, 'no email goes out for it');
// It is no email: nobody is told that one went out, the first one still goes by itself, and it does not have to wait ten minutes.
{ const now = (await call(GMAIL)).customers.find((one) => one.id === 'aoife'); assert.deepEqual([now.state, now.code, now.sent], ['none', null, null]); assert.equal((await call('/api/staff/candidates/aoife/job-mailbox')).connect, null); }
const mailed = link('maria'), maria = await call(HERE('maria'), { data: {} });
assert.deepEqual(link('maria'), mailed, 'the button in an email that went out goes on working');
assert.notEqual(maria.url, aoife.url);
for (const [{ url, address }, name] of [[aoife, 'Aoife'], [maria, 'María']]) {
  const page = await call(url.slice(origin.length), { who: null });
  assert.ok(page.includes('Continue with Google') && page.includes(address), 'the page of ' + name + ' names the own address');
  assert.ok(![aoife, maria].some((other) => other.address !== address && page.includes(other.address)), 'and nobody else’s');
}
assert.ok((await call(HERE('tomasz'), { data: {} })).url, 'one that Google ended is connected again');
for (const [id, status, words] of [['conor', 409, /connected already/], ['sunita', 409, /not at Gmail/], ['eva', 409, /./], ['nobody', 404, /not found/]]) assert.match((await call(HERE(id), { data: {} }, status)).error, words, id);
await call(HERE('aoife'), { method: 'GET' }, 405); await call(GMAIL, { data: {} }, 405);
// On record: who opened it for whom. Never the link.
const noted = rows("SELECT * FROM staff_activity WHERE action = 'Job mailbox: connect page opened by the team' ORDER BY occurred_at, tracking_id");
assert.deepEqual(noted.map((one) => [one.actor_email, one.candidate_id]).sort(), [['admin@example.com', 'aoife'], ['owner@example.com', 'aoife'], ['owner@example.com', 'maria'], ['owner@example.com', 'tomasz']]);
assert.ok(noted.every((one) => !JSON.stringify(one).includes(aoife.url.split('/').at(-1))));
// Owners and admins. Nobody else, and no customer.
for (const who of ['desk', 'ada', null]) for (const [path, data] of [[GMAIL], [AUTO], [HERE('liam'), {}]]) {
  const status = await worker.fetch(new Request(origin + path, { method: data ? 'POST' : 'GET', headers: { origin, 'content-type': 'application/json', ...(who ? as(who) : {}) }, body: data && '{}' }), env, { waitUntil() {} }).then((answer) => answer.status);
  assert.ok([401, 403, 404].includes(status), `${who} at ${path}: ${status}`);
}
assert.equal(link('liam'), undefined);

// Sunita looks for work in Germany and in Japan too, María in Germany and London, and Liam, who is switched off, in France. Nobody keeps the jobs of Germany and Japan yet, and the window says who looks there.
{ const { jobs: before } = await call(AUTO); assert.deepEqual([before.keep, before.abroad], [['IE', 'GB'], []]);
  await call('/api/staff/candidates/sunita/details', { method: 'PUT', data: { values: { more: [{ country: 'DE', locations: 'Berlin' }, { country: 'JP' }] }, channel: 'phone', note: '' } });
  await call('/api/staff/candidates/liam/details', { method: 'PUT', data: { values: { more: [{ country: 'FR' }] }, channel: 'phone', note: '' } });
  await call('/api/staff/candidates/maria/details', { method: 'PUT', data: { values: { more: [{ country: 'DE' }, { country: 'GB', locations: 'London' }] }, channel: 'phone', note: '' } });
  assert.deepEqual((await call(AUTO)).jobs.abroad.map((one) => ({ ...one, customers: one.customers.toSorted() })).sort((a, b) => a.code.localeCompare(b.code)), [{ code: 'DE', name: 'Germany', customers: ['María José García-Márquez de la Cruz', 'Sunita Rao'] }, { code: 'JP', name: 'Japan', customers: ['Sunita Rao'] }]); }

// What runs by itself: each automation as it went last, and what the hourly check found (for owners).
for (const [job, status, ago] of [['backup', 'ok', 0.7], ['backup', 'failed', 1.7], ['retention', 'ok', 0.7], ['weekly', 'skipped', 3], ['self-check', 'ok', 0.02]]) add('ops_runs', { id: job + ago, job, status, started_at: iso(-ago), finished_at: iso(-ago), detail: '{}' });
put('INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES (?, ?, ?)', 'tick_done', '1', iso(-0.001));
assert.equal((await call(AUTO)).runs.find((run) => run.job === 'automations').status, 'ok', 'the 5-minute job stands there too');
add('ops_alerts', { key: 'tool:late', level: 'red', title: 'No computer was on since 2026-12-02 23:05 UTC', detail: 'Open ApplyJet on one of them.', first_at: iso(-0.4), last_at: iso(-0.01) });
{
  const data = await call(AUTO), reads = count.calls;
  assert.ok(reads <= 9, 'what runs by itself takes ' + reads + ' database calls');
  assert.deepEqual(Object.keys(await call(AUTO + '?part=jobs')), ['at', 'jobs']); assert.ok(count.calls <= 2, 'the reading alone takes ' + count.calls);
  assert.deepEqual(data.runs.filter((run) => run.job !== 'automations').map((run) => [run.job, run.status]), [['backup', 'ok'], ['retention', 'ok'], ['weekly', 'skipped']]);
  assert.deepEqual([data.gmail.customers, data.gmail.connected, data.gmail.read, data.jobs.ask, data.jobs.last, data.sending], [9, 1, READ, null, null, true]);
  assert.deepEqual(data.alerts.map((one) => [one.key, one.level]), [['tool:late', 'red']]);
  assert.equal((await call(AUTO, { who: 'admin' })).alerts, null, 'what is wrong can name a customer: it is for the owners');
}
console.log('  the page of Google for one customer at a time, on record; who may see what; every automation with its last time');

// ---------- 2. In a real Chrome ----------
const browser = await openBrowser('What runs by itself, and the Gmail accounts', { worker, env, people: { owner: as('owner'), admin: as('admin') } });
if (!browser) { console.log('Skipped the two windows: no Chrome on this computer.'); process.exit(0); }
const app = pressApp(browser), { press, opened } = app, by = (label) => `dialog[open] [aria-label="${label}"]`, close = (page) => press(page, 'dialog[open] header .btn'), ask = () => row("SELECT * FROM scrape_requests WHERE kind = 'project' ORDER BY id DESC");
const more = async (page, title) => { await press(page, 'header.top [aria-label="More"]'); await press(page, by('Open ' + title)); await page.sees('dialog[open] h2', title); };
const card = (id, part) => `dialog[open] .gmail[data-customer="${id}"]${part ? ` [data-part="${part}"]` : ''}`;
const page = await app.open('owner', 'rooms', 'computer', '.strip .goal');

await more(page, 'What runs by itself'); await page.sees('dialog[open] .note', `No computer was on since 2 Dec${Date.now() - Date.parse('2026-12-02T23:05:00Z') > 182 * 86400000 ? ' 2026' : ''} at 23:05. Open ApplyJet on one of them.`);
await look(page, 'auto');
// How often the job pages of all employers are read: chosen here, and it holds.
await page.pick(by('How often every employer is read'), 'morning'); await page.sees('#app-toast', 'Saved: weekdays at 06:30.');
assert.deepEqual([ask().repeat, ask().state, ask().asked_by], ['morning', 'waiting', 'owner@example.com']);
await page.sees('#auto-reads', 'Begins in a moment.');
// The studio takes it: the window says so by itself, and counts.
put("UPDATE scrape_requests SET state = 'taken', taken_at = ?1, progress_done = 30, progress_total = 756, progress_at = ?1 WHERE id = ?2", iso(0), ask().id);
await page.sees('#auto-reads', 'Reads now: 30 of 756 employers.'); assert.equal(await page.run(`document.querySelector(${JSON.stringify(by('Read every employer now'))}).disabled`), true);
put("UPDATE scrape_requests SET state = 'done', done_at = ?1, found = 5358, next_at = ?2 WHERE id = ?3", iso(0), iso(1), ask().id);
await page.sees('#auto-reads', 'Next: '); assert.match(await page.text('#auto-reads'), /^Next: .*\d{2}:\d{2}\. Last: .*, 5,?358 jobs\.$/);
await press(page, by('Read every employer now'), '', 'Every employer is read now.'); assert.deepEqual([ask().state, ask().repeat], ['waiting', 'morning'], 'read now, and it goes on repeating');
await page.pick(by('How often every employer is read'), ''); await page.sees('#app-toast', 'Saved: only when somebody asks.'); assert.deepEqual([ask().state, ask().repeat], ['cancelled', null]);
// A country that customers look in too, and whose jobs nobody keeps: one press, and the other one still stands there.
await page.sees('dialog[open] .line', 'Jobs in Germany are not kept yet'); await press(page, by('Keep jobs in Germany')); await page.gone('dialog[open] .line', 'Jobs in Germany are not kept yet'); await page.sees('dialog[open] .line', 'Jobs in Japan are not kept yet');
{ const { jobs } = await call(AUTO); assert.deepEqual([jobs.keep, jobs.abroad.map((one) => one.code)], [['IE', 'GB', 'DE'], ['JP']]); }
// From here to the Gmail accounts.
await press(page, by('Open Gmail accounts')); await page.sees('dialog[open] h2', 'Gmail accounts'); await page.sees('#gmail-said', '1 of 9 read by themselves, day and night.');
await look(page, 'gmail');
assert.equal(await app.count(page, 'dialog[open] [data-part=here]'), 0, 'a phone or another computer does not know who is signed in on the laptop');
assert.deepEqual(await page.run(`[...document.querySelectorAll('dialog[open] .gmail[data-customer] b')].map((one) => one.textContent.split(' ')[0])`), ['Tomasz', 'Ada', 'Aoife', 'Eva', 'Liam', 'María', 'Seán', 'Sunita', 'Conor'], 'what needs somebody stands first, what works stands last');
// Connect: a press of its own opens the page of Google, for exactly this customer.
await press(page, by('Connect the Gmail of Aoife Byrne')); await page.sees('dialog[open] h2', 'Connect the Gmail'); await page.sees('dialog[open] p', 'choose aoife@example.com'); await look(page, 'gmail-connect', ['computer', 'phone']);
await press(page, 'dialog[open].small-sheet .btn', 'Open Google’s page'); assert.equal(await opened(page), aoife.url);
// The email with the button.
await press(page, by('Email the link to Liam Sample'), '', 'Liam gets an email with the button.'); assert.equal(rows("SELECT id FROM service_mail WHERE candidate_id = 'liam' AND kind = 'connect'").length, 1);
await page.sees(card('liam', 'cloud'), 'Email sent'); assert.equal(await app.count(page, by('Email the link to Liam Sample')) + await app.count(page, by('Send the email again to Liam Sample')), 0, 'not twice within ten minutes');
assert.equal(await app.count(page, by('Send the email again to María José García-Márquez de la Cruz')), 1);
// Aoife says yes at Google: the window shows it without a press.
add('job_mailboxes', { candidate_id: 'aoife', address: 'aoife@example.com', encrypted_token: 'made-up', connected_at: iso(0) });
await page.sees(card('aoife', 'cloud'), 'Connected'); await page.sees('#gmail-said', '2 of 9 read by themselves'); assert.equal(await app.count(page, by('Connect the Gmail of Aoife Byrne')), 0);
// Somebody among many.
await page.type('dialog[open] input[type=search]', 'maria'); await page.quiet(); assert.deepEqual(await page.run(`[...document.querySelectorAll('dialog[open] .gmail[data-customer]')].map((one) => one.dataset.customer)`), ['maria']);
await page.run(`(() => { const box = document.querySelector('dialog[open] input[type=search]'); box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await press(page, by('Forwarding for Sunita Rao')); assert.match(await opened(page), /\/staff#customers\?customer=sunita&tab=account$/);
await close(page);
// An admin uses the same windows and reads no alerts of the owners.
const admin = await app.open('admin', 'rooms', 'phone', '.strip .goal');
await more(admin, 'What runs by itself'); await admin.sees('#auto-reads', 'Last: '); assert.equal(await app.count(admin, 'dialog[open] .note.stop'), 0);
assert.deepEqual(app.faults(), []);
await browser.close?.();
console.log('PASS what runs by itself and the Gmail accounts: every button does what it says, and what changes shows by itself.');
