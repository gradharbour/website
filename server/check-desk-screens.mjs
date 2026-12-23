import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { openPage } from '../scripts/page-probe.mjs';

// The desk screens of Operations, run with no browser (scripts/page-probe.mjs): the real page modules against this worker and a small
// database. Messages (All in one, Website, Support, Emails to approve), Contacts, Tasks, WhatsApp and Hiring contacts: what is asked
// from the server and when, what a click does, and what stays on screen when something is refused. Fictional people only.
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const outbox = [];
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ADMIN_EMAILS: 'mate@example.com',
  GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_PUBLIC_EMAIL: 'team@gradharbour.example',
  MAIL: { async send(message) { outbox.push(message); return { messageId: 'm' + outbox.length }; } } };
let ip = 1;
const site = (path, init = {}) => worker.fetch(new Request(origin + path, { method: init.method, body: init.body, headers: { origin,
  'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com', ...init.headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
const call = async (path, { method = 'GET', data, status = 200 } = {}) => {
  const response = await site(path, { method, body: data && JSON.stringify(data), headers: data ? { 'content-type': 'application/json' } : {} });
  const body = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(body));
  return body;
};
const ago = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
const run = (query, ...args) => sql.prepare(query).run(...args);
const one = (query, ...args) => sql.prepare(query).get(...args);

const failed = [];
async function section(name, test) {
  try { await test(); console.log('Passed ' + name); } catch (error) { failed.push(name); console.error('FAILED ' + name + '\n  ' + (error?.stack || error).split('\n').slice(0, 14).join('\n  ')); }
}

// ---------- People ----------
for (const [id, email, name] of [['aoife', 'aoife@example.com', 'Aoife Byrne'], ['mei', 'mei@example.com', 'Mei Test'], ['noname', 'no.name@example.com', '']]) {
  run('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, email, ago(900));
  if (name) run("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, '', '', '', '', '', ?)", id, name, ago(800));
}
const wrote = (id, who, hours, message) => run('INSERT INTO support_messages (id, candidate_id, message, created_at) VALUES (?, ?, ?, ?)', id, who, message, ago(hours));
const mailed = (id, who, from, subject, body, files = 0) => run(`INSERT INTO inbound_mail (id, message_id, from_address, subject, body, candidate_id, support_message_id, attachments, status, received_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'accepted', ?)`, 'in-' + id, '<' + id + '@mail.example>', from, subject, body, who, id, files, ago(1));
const LONG = 'I have a question about the roles in Cork and Galway. '.repeat(60);
wrote('dash-new', 'aoife', 3, 'Can you check my cover letter?');
wrote('mail-cut', 'mei', 120, ('Roles\n\n' + LONG).slice(0, 2000));
mailed('mail-cut', 'mei', 'mei.other@example.net', 'Roles', LONG, 2);
wrote('mail-file', 'noname', 30, 'My CV\n\nHere is my CV.');
mailed('mail-file', 'noname', 'no.name@example.com', 'My CV', 'Here is my CV.', 1);
wrote('dash-done', 'aoife', 200, 'When does my service end?');
run("UPDATE support_messages SET reply = 'It ends on 3 March.', replied_at = ? WHERE id = 'dash-done'", ago(190));

const OWNER = { role: 'owner', email: 'owner@example.com', can: ['ops', 'delete', 'bookings', 'tasks', 'tasks-all', 'audit', 'settings'] };

// ---------- Support inbox (QA 23 Dec 2026) ----------
const supportPage = async (session = OWNER) => {
  const page = await openPage({ views: { today: 'cc-today' }, html: ['messages'], modules: ['staff-support.js'], fetch: site, session });
  page.opened = [];
  window.addEventListener('gh:open-customer', (event) => page.opened.push(event.detail));
  page.start();
  page.show('messages');
  await page.until(() => page.document.querySelectorAll('#staff-support li').length, 'the support messages');
  // The row that holds these words.
  page.row = (words) => page.document.querySelectorAll('#staff-support li').concat(page.document.querySelectorAll('#staff-support-done li')).find((item) => item.textContent.includes(words));
  return page;
};

await section('A message that came by email says so, and what is missing from it.', async () => {
  const page = await supportPage();
  const cut = page.row('roles in Cork');
  assert.match(cut.textContent, /By email/);
  assert.match(cut.textContent, /Shortened here, 2 files\. The full email is in the owner’s mailbox\./);
  const whole = page.row('Here is my CV.');
  assert.match(whole.textContent, /By email/);
  assert.match(whole.textContent, /1 file came with it\. It is in the owner’s mailbox\./);
  assert.doesNotMatch(whole.textContent, /Shortened/);
  const typed = page.row('cover letter');
  assert.doesNotMatch(typed.textContent, /By email|Shortened|mailbox/);
});

await section('Messages that wait stand first, the longest wait on top; answered ones are folded with a count.', async () => {
  const page = await supportPage();
  assert.deepEqual(page.document.querySelectorAll('#staff-support li').map((item) => ['roles in Cork', 'Here is my CV', 'cover letter'].findIndex((words) => item.textContent.includes(words))), [0, 1, 2]);
  const done = page.document.getElementById('support-done');
  assert.equal(done.hidden, false);
  assert.equal(done.open, false, 'folded');
  assert.equal(done.querySelectorAll('#staff-support-done li').length, 1);
  assert.match(done.textContent, /It ends on 3 March\./);
});

await section('The reply form is folded until Reply is pressed, and says what Send does before it is pressed.', async () => {
  const page = await supportPage();
  for (const [words, line] of [['roles in Cork', /by email to the address they wrote from/i], ['cover letter', /in their dashboard.*short email that there is an answer/i]]) {
    const row = page.row(words);
    const form = row.querySelector('form');
    assert.equal(form.hidden, true, words + ': folded');
    const reply = page.button('Reply', row);
    assert.equal(reply.getAttribute('aria-expanded'), 'false');
    reply.click();
    assert.equal(form.hidden, false);
    assert.equal(reply.getAttribute('aria-expanded'), 'true');
    assert.equal(page.document.activeElement, form.querySelector('textarea'), 'the box has the focus');
    assert.match(form.textContent, line);
    assert.ok(page.button('Send reply', form));
    // Escape closes it, gives the focus back and keeps what was typed.
    form.querySelector('textarea').write('Half an answer');
    form.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    assert.equal(form.hidden, true);
    assert.equal(page.document.activeElement, reply);
    assert.equal(form.querySelector('textarea').value, 'Half an answer');
  }
});

await section('A refused reply keeps the typed text, with the reason beside the box; a saved one shows what happened to the email.', async () => {
  const page = await supportPage();
  const row = page.row('roles in Cork');
  page.button('Reply', row).click();
  const form = row.querySelector('form');
  const box = form.querySelector('textarea');
  box.write('Yes, we will send them today!');
  form.submit();
  await page.until(() => /emailed to the customer, so change it first/.test(form.textContent), 'the reason');
  assert.equal(form.hidden, false);
  assert.equal(box.value, 'Yes, we will send them today!', 'the text is still there');
  assert.equal(one("SELECT reply FROM support_messages WHERE id = 'mail-cut'").reply, null);
  assert.equal(outbox.length, 0);
  const heard = [];
  page.document.addEventListener('gh:inbox-changed', (event) => heard.push(event.detail));
  box.write('Yes, we will send them today.');
  form.submit();
  await page.until(() => /The reply is saved and was emailed to the customer\./.test(row.textContent), 'the note of the server');
  assert.equal(form.hidden, true, 'folded again');
  assert.equal(box.value, '');
  assert.match(row.textContent, /Yes, we will send them today\./);
  assert.deepEqual(heard, ['support']);
  assert.deepEqual([outbox.length, outbox[0].to], [1, 'mei.other@example.net']);
  assert.ok(page.document.querySelector('#staff-support').contains(row), 'the row stays where the person is looking');
  // A dashboard message: the short notice, and the note says so.
  const other = page.row('cover letter');
  page.button('Reply', other).click();
  other.querySelector('textarea').write('It reads well.');
  other.querySelector('form').submit();
  await page.until(() => /emailed that there is an answer in their dashboard/.test(other.textContent), 'the note for a dashboard message');
  // After a reload both are answered.
  page.document.getElementById('refresh-support').click();
  await page.until(() => page.document.querySelectorAll('#staff-support-done li').length === 3, 'the answered ones move');
  assert.equal(page.document.querySelectorAll('#staff-support li').length, 1);
});

await section('A refresh keeps a reply that is being typed.', async () => {
  const page = await supportPage();
  const row = page.row('Here is my CV');
  page.button('Reply', row).click();
  row.querySelector('textarea').write('We read it on Friday');
  page.document.getElementById('refresh-support').click();
  await page.until(() => !page.document.getElementById('refresh-support').disabled, 'the refresh');
  await page.settle();
  const after = page.row('Here is my CV');
  assert.equal(after.querySelector('textarea').value, 'We read it on Friday');
  assert.equal(after.querySelector('form').hidden, false);
});

await section('The name opens the customer window on their emails; the dashboard link is only for people who may open it.', async () => {
  const page = await supportPage();
  const row = page.row('Here is my CV');
  page.button('no.name@example.com', row).click();
  assert.deepEqual(page.opened, [{ id: 'noname', email: 'no.name@example.com', tab: 'emails' }], 'no name on record: the email is the button');
  const named = page.document.querySelectorAll('#staff-support-done li').find((item) => item.textContent.includes('It ends on 3 March'));
  page.button('Aoife Byrne', named).click();
  assert.deepEqual(page.opened.at(-1), { id: 'aoife', email: 'aoife@example.com', tab: 'emails' });
  assert.equal(page.link('Dashboard', named).getAttribute('href'), '/dashboard?customer=aoife#support');
  assert.equal(page.link('Dashboard', named).target, '_blank');
  const less = await supportPage({ ...OWNER, role: 'admin', can: ['ops', 'bookings', 'tasks'] });
  assert.equal(less.link('Dashboard', less.document.getElementById('messages')), null);
});

// ---------- What is asked from the server, and when (QA 23 Dec 2026) ----------
const DESK = ['staff-crm.js', 'staff-support.js', 'staff-inbox.js', 'staff-mail-drafts.js', 'staff-whatsapp.js', 'staff-contacts.js', 'staff-tasks.js', 'staff-hiring-contacts.js'];
const VIEWS = ['contacts', 'hiring-contacts', 'messages', 'tasks', 'whatsapp', 'growth'];
// Every desk tab as the page has it, signed in as this teammate, with none of them open. staff.js shows what the role may use and then
// says that the page is ready.
// page.refuse: an address that answers "busy" as long as it is set.
const deskPage = async (session = OWNER, remembered = {}) => {
  const busy = () => new Response(JSON.stringify({ error: 'The server is busy. Try again.' }), { status: 503, headers: { 'content-type': 'application/json' } });
  const page = await openPage({ views: { today: 'cc-today' }, html: VIEWS, modules: DESK, session,
    fetch: (path, init) => (page.refuse && path.startsWith(page.refuse) ? busy() : site(path, init)) });
  for (const [key, value] of Object.entries(remembered)) localStorage.setItem(key, JSON.stringify(value));
  for (const element of page.document.querySelectorAll('[data-need]')) element.hidden = !session.can.includes(element.dataset.need);
  page.opened = [];
  window.addEventListener('gh:open-customer', (event) => page.opened.push(event.detail));
  page.go = (hash) => { location.hash = hash; window.dispatchEvent(new Event('hashchange')); };
  page.start();
  page.document.dispatchEvent(new Event('gh:staff-ready'));
  await page.settle();
  // Which addresses were asked since the last call, without their questions.
  page.asked = () => page.requests.splice(0).map((line) => line.replace(/^GET /, '').split('?')[0]).sort();
  return page;
};
const BADGES = ['/api/staff/contact', '/api/staff/tasks'];

await section('At the start only the two menu numbers are read; a tab asks when it is opened, each address once.', async () => {
  const page = await deskPage();
  page.show('today');
  await page.settle();
  assert.deepEqual(page.asked(), BADGES, 'the start');
  const opens = async (view, wanted) => {
    page.show(view);
    await page.settle();
    await page.settle();
    assert.deepEqual(page.asked(), wanted, view);
  };
  await opens('messages', ['/api/staff/candidates', '/api/staff/crm/templates', '/api/staff/employer-inbox', '/api/staff/mail-drafts', '/api/staff/support', '/api/staff/whatsapp']);
  await opens('whatsapp', []); // "All in one" read the chats a moment ago
  await opens('growth', ['/api/staff/crm/channels', '/api/staff/leads']);
  await opens('contacts', ['/api/staff/crm/lists', '/api/staff/crm/meta', '/api/staff/crm/people']);
  await opens('hiring-contacts', ['/api/staff/hiring-contacts']);
  await opens('tasks', []);
  await opens('messages', []);
});

await section('A tab opened again after a minute reads its lists again.', async () => {
  const page = await deskPage();
  page.show('messages');
  await page.settle();
  page.show('tasks');
  await page.settle();
  page.asked();
  const clock = Date.now;
  Date.now = () => clock() + 90_000;
  try {
    page.show('messages');
    await page.settle();
    await page.settle();
    const asked = page.asked();
    for (const path of ['/api/staff/contact', '/api/staff/support', '/api/staff/mail-drafts', '/api/staff/whatsapp']) assert.equal(asked.filter((item) => item === path).length, 1, path);
    page.show('tasks');
    await page.settle();
    assert.deepEqual(page.asked(), ['/api/staff/tasks']);
  } finally { Date.now = clock; }
});

await section('A list that did not load is asked again when its tab is opened again.', async () => {
  const page = await deskPage();
  page.refuse = '/api/staff/support';
  page.show('messages');
  await page.settle();
  await page.until(() => /server is busy/.test(page.document.getElementById('inbox-feedback').textContent), 'the reason');
  page.refuse = '';
  page.show('today');
  await page.settle();
  page.asked();
  page.show('messages');
  await page.until(() => page.document.querySelectorAll('#staff-support li').length, 'the support messages');
  assert.ok(page.asked().includes('/api/staff/support'));
  assert.equal(page.document.getElementById('inbox-feedback').hidden, true, 'the old reason is gone');
});

await section('The calendar asks for bookings when Tasks is opened, not at the start.', async () => {
  const page = await deskPage(OWNER, { 'gh-crm-tasks': { view: 'calendar' } });
  page.show('today');
  await page.settle();
  assert.deepEqual(page.asked(), BADGES);
  page.show('tasks');
  await page.settle();
  assert.deepEqual(page.asked(), ['/api/staff/calendar']);
  assert.ok(page.button('Previous', page.document.getElementById('task-calendar')));
});

await section('A bookings teammate asks only for what the role may see.', async () => {
  const page = await deskPage({ role: 'bookings', email: 'desk@example.com', can: ['bookings', 'tasks'] });
  assert.deepEqual(page.asked(), BADGES);
  page.show('messages');
  await page.settle();
  await page.settle();
  assert.deepEqual(page.asked(), ['/api/staff/crm/templates', '/api/staff/whatsapp']);
});

assert.deepEqual(failed, [], failed.length + ' sections failed');
console.log('desk screens: support answers say what Send does and what happened, a refused reply keeps its text, a tab asks when it is opened');
