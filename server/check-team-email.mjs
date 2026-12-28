import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// An email to the team (server/team-email.mjs, dist/staff-team-email.js): only owners, only to people on the team, from updates@ the site's domain,
// with its pictures inside, never twice, and nothing written down that was not sent. Then the page in a real Chrome. Resend is a stand-in: no email leaves.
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
const origin = 'https://gradharbour.example', KEY = 're_' + 'k'.repeat(30);
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com, gradharbour@gmail.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_RESEND_KEY: KEY };
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const one = (query, ...args) => sql.prepare(query).get(...args);
for (const [email, enabled, role] of [['anna@example.com', 1, 'admin'], ['bea@example.com', 1, 'bookings'], ['gone@example.com', 0, 'admin']]) sql.prepare('INSERT INTO booking_access (email, enabled, role, updated_at) VALUES (?, ?, ?, ?)').run(email, enabled, role, new Date().toISOString());
sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run('cust', 'cust@example.com', new Date().toISOString());

const mails = [], really = globalThis.fetch;
let answers = 200;
globalThis.fetch = async (input, init = {}) => {
  if (String(input) !== 'https://api.resend.com/emails') return really(input, init);
  if (answers === 'lost') throw new TypeError('no answer');
  if (answers === 200) mails.push({ headers: init.headers, ...JSON.parse(init.body) });
  return Response.json({}, { status: answers });
};
let ip = 1;
async function call(who, { data, method = data ? 'POST' : 'GET', on = env } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + '/api/staff/team-email', { method, headers: { origin, ...person(who), 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), on);
  const body = await response.json();
  assert.equal(response.status, status, method + ' by ' + who + ': ' + JSON.stringify(body).slice(0, 300));
  return body;
}
const JPG = '/9j/' + 'A'.repeat(40), PNG = 'iVBORw0KGgo' + 'A'.repeat(41);
const letter = (more = {}) => ({ id: crypto.randomUUID(), to: ['olga@example.com', 'anna@example.com'], subject: 'New in Operations', title: 'A <b>new</b> look', intro: 'Hi all,\nread this.', points: [{ title: 'One menu', text: 'Three dots & done.' }], pictures: [], ...more });
const lines = () => one("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Team email%'").n;

// ---------- 1. Who may, and to whom ----------
const start = await call('olga');
assert.deepEqual([start.ready, start.from, start.by, start.left, start.sent], [true, 'updates@gradharbour.example', 'olga@example.com', 20, []]);
assert.deepEqual(start.people.map(({ email, company }) => [email, company]), [['olga@example.com', false], ['gradharbour@gmail.com', true], ['anna@example.com', false], ['bea@example.com', false]], 'the team now, without the one who left');
for (const who of ['anna', 'bea', 'cust', 'gone']) { await call(who, {}, 403); await call(who, { data: letter() }, 403); }
for (const to of [['cust@example.com'], ['gone@example.com', 'anna@example.com'], ['stranger@example.org'], ['ANNA@example.com'], [], 'anna@example.com', ['anna@example.com', 'anna@example.com'], [null]]) await call('olga', { data: letter({ to }) }, 422);
await call('olga', { method: 'DELETE' }, 405);

// ---------- 2. What is refused ----------
for (const wrong of [{ subject: ' ' }, { title: '' }, { subject: 'x'.repeat(121) }, { intro: 5 }, { points: Array(9).fill({ title: 'a', text: '' }) }, { points: [{ title: '', text: 'b' }] }, { points: [null] }, { id: 'one' }, { test: 'yes' }, { more: 1 },
  { pictures: Array(4).fill({ type: 'image/png', data: PNG }) }, { pictures: [{ type: 'image/svg+xml', data: PNG }] }, { pictures: [{ type: 'image/jpeg', data: PNG }] }, { pictures: [{ type: 'image/png', data: PNG + '"' }] }, { pictures: [null] }]) await call('olga', { data: letter(wrong) }, 422);
await call('olga', { data: letter({ pictures: [{ type: 'image/jpeg', data: JPG + 'A'.repeat(1000000) }] }) }, 413);
await call('olga', { data: letter() , on: { ...env, GRADHARBOUR_RESEND_KEY: '' } }, 409);
assert.equal((await call('olga', { on: { ...env, GRADHARBOUR_RESEND_KEY: '' } })).ready, false);
assert.deepEqual([mails.length, lines()], [0, 0], 'nothing was sent and nothing says so');

// ---------- 3. Sending ----------
const mail = letter({ pictures: [{ type: 'image/jpeg', data: JPG, about: 'The "menu"' }, { type: 'image/png', data: PNG }] });
for (const bad of [500, 'lost']) { answers = bad; assert.match((await call('olga', { data: mail }, 502)).error, /nobody got it/); }
assert.equal(lines(), 0, 'a failed email is not written down as sent');
answers = 200;
assert.deepEqual(await call('olga', { data: mail }), { sent: 2, test: false });
const [got] = mails;
assert.deepEqual([got.from, got.to, got.reply_to, got.subject, got.headers['idempotency-key'], got.headers.authorization], ['GradHarbour <updates@gradharbour.example>', mail.to, 'olga@example.com', mail.subject, 'team-email:' + mail.id, 'Bearer ' + KEY]);
assert.deepEqual(got.attachments, [{ filename: 'picture-1.jpg', content: JPG, content_id: 'picture-1' }, { filename: 'picture-2.png', content: PNG, content_id: 'picture-2' }]);
assert.ok(got.html.includes('src="cid:picture-1"') && got.html.includes('src="cid:picture-2"'), 'the pictures are in the email');
assert.ok(got.html.includes('A &#60;b&#62;new&#60;/b&#62; look') && got.html.includes('The &#34;menu&#34;') && got.html.includes('Hi all,<br>read this.') && !got.html.includes('<b>new'), 'words stay words');
assert.ok(got.text.includes('Hi all,\nread this.') && got.text.includes(origin + '/staff'));
await call('olga', { data: mail }, 409);
assert.equal(mails.length, 1, 'never twice');
const kept = one("SELECT actor_email AS who, details FROM staff_activity WHERE action = 'Team email sent'");
assert.deepEqual([kept.who, JSON.parse(kept.details)], ['olga@example.com', { subject: mail.subject, to: mail.to, pictures: 2 }]);
assert.deepEqual(await call('olga', { data: letter({ test: true, to: undefined }) }), { sent: 1, test: true });
assert.deepEqual([mails[1].to, mails[1].subject], [['olga@example.com'], '[Test] New in Operations'], 'a test goes to the one who asks');
await call('olga', { data: letter({ test: true, to: ['anna@example.com'] }) });
assert.deepEqual(mails[2].to, ['olga@example.com'], 'a test never goes to somebody else');
const after = await call('olga');
assert.deepEqual([after.left, after.sent.map(({ by, subject, people }) => [by, subject, people])], [17, [['olga@example.com', mail.subject, 2]]]);
for (let n = 0; n < 17; n += 1) await call('olga', { data: letter() });
await call('olga', { data: letter() }, 429);
assert.equal(mails.length, 20);
sql.exec("DELETE FROM staff_activity WHERE action LIKE 'Team email%'"); mails.length = 0;
console.log('Passed the emails to the team on the server: who may, to whom, pictures inside, never twice, at most 20 a day.');

// ---------- 4. The page ----------
const browser = await openBrowser('Email the team', { worker, env, people: { olga: person('olga'), anna: person('anna') } });
if (!browser) { console.log('email the team: no local Chrome, skipped.'); process.exit(0); }
try {
  const admin = await browser.open('anna', '/staff#team', { width: 1280, height: 900 });
  await admin.sees('#computers h2');
  assert.equal(await admin.run("document.querySelector('#team-email').checkVisibility()"), false, 'an admin does not see it');
  await admin.close();
  const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  for (const width of [1280, 390]) {
    const page = await browser.open('olga', '/staff#team', { width, height: 850 });
    await page.click('#team-email-open');
    await page.sees('.te-people .te-person');
    assert.deepEqual(await page.run("[...document.querySelectorAll('.te-person input')].map((box) => box.checked)"), [true, false, true, true], 'everybody but the company mailbox');
    await page.click('.te-person:has(input):nth-of-type(4) input');
    await page.sees('[data-id=send]', 'Send to 2 people');
    await page.click('[data-id=send]');
    await page.sees('#team-email-feedback', 'Write the subject.');
    assert.equal(await page.run('document.activeElement.name'), 'subject');
    await page.type('.te-form [name=subject]', 'Hello team');
    await page.type('.te-form [name=title]', 'A new look');
    await page.type('.te-form [name=intro]', 'Read this.');
    await page.type('.te-point input', 'One menu');
    await page.type('.te-point textarea', 'Press the dots.');
    await page.click('.te-add');
    assert.equal(await page.run("document.activeElement.getAttribute('aria-label')"), 'Name of point 2');
    await page.upload('#team-email-file', 'dot.png', dot);
    await page.sees('.te-mail img');
    await page.upload('#team-email-file', 'notes.png', Buffer.from('no picture'));
    await page.sees('#team-email-feedback', 'notes.png could not be read');
    await page.sees('.te-mail .te-title', 'A new look');
    assert.ok(await page.run('document.documentElement.scrollWidth <= innerWidth'), 'nothing is wider than the screen');
    await page.click('[data-id=test]');
    await page.sees('#team-email-feedback', 'The test is on its way to your own email.');
    assert.deepEqual([mails.length, mails[0].to, mails[0].points], [1, ['olga@example.com'], undefined]);
    assert.ok(mails[0].attachments[0].content.startsWith('/9j/'), 'made a small JPG');
    await page.reload(); // the words are still there, the pictures are not
    await page.click('#team-email-open');
    assert.equal(await page.run("document.querySelector('.te-form [name=title]').value"), 'A new look');
    await page.click('[data-id=send]');
    await page.sees('.te-ask', 'Send it now to olga@example.com, anna@example.com, bea@example.com?');
    await page.click('.te-foot-row button', 'Go back');
    assert.equal(mails.length, 1, 'nothing goes before the last yes');
    answers = 500;
    await page.click('[data-id=send]'); await page.click('[data-id=yes]');
    await page.sees('#team-email-feedback', 'nobody got it');
    answers = 200;
    await page.click('[data-id=send]'); await page.click('[data-id=yes]');
    await page.sees('#team-email-feedback', 'Sent to 3 people.');
    await page.sees('.te-sent', 'Hello team');
    assert.deepEqual([mails.length, mails[1].to.length, await page.run("document.querySelector('#team-email-box').hidden && !localStorage.getItem('gh-team-email')?.includes('Hello')")], [2, 3, true]);
    await page.click('#team-email-open');
    assert.equal(await page.run("document.querySelector('.te-form [name=subject]').value"), '', 'the next email starts empty');
    await page.close();
    sql.exec("DELETE FROM staff_activity WHERE action LIKE 'Team email%'"); mails.length = 0;
  }
  console.log('Passed the page for it on a computer and a phone: the words, a picture, a test, the question before it goes, and a failed try.');
} finally { await browser.close(); }
process.exit(0);
