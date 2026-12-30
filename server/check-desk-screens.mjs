import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { openPage } from '../scripts/page-probe.mjs';
import '../scripts/page-focus.mjs';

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

// Two website messages that wait, and two emails to approve: one ready, one for a person who asked for no contact.
for (const [id, name, email, message] of [['11111111-1111-4111-8111-111111111111', 'Noor Test', 'noor@example.com', 'Can I book a session on Friday?'],
  ['22222222-2222-4222-8222-222222222222', 'Pat Test', 'pat@example.com', 'Do you help with cover letters?']]) {
  run("INSERT INTO public_enquiries (id, customer_name, reply_email, message, created_at) VALUES (?, ?, ?, ?, ?)", id, name, email, message, ago(2));
}
run(`INSERT INTO crm_people (id, email, first_name, do_not_contact, dnc_reason, dnc_at, source, created_by, updated_by, created_at, updated_at)
  VALUES ('p-stop', 'stop@example.com', 'Stop', 1, 'Asked by phone', ?1, 'manual', 'owner@example.com', 'owner@example.com', ?1, ?1)`, ago(90));
const draft = (id, kind, tips, who, email, subject) => run(`INSERT INTO mail_drafts (id, source_key, kind, marketing, candidate_id, to_email, subject, body, state, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, 'Hello,\n\nThe text of the email.\n\nKind regards,\nGradHarbour', 'draft', ?)`, id, 'desk:' + id, kind, tips, who, email, subject, ago(3));
draft('draft-ready', 'application-sent', 0, 'aoife', 'aoife@example.com', 'We sent your application');
draft('draft-stop', 'fit-nurture-2-week', 1, null, 'stop@example.com', 'Your job search this week');

const OWNER = { role: 'owner', email: 'owner@example.com', can: ['ops', 'delete', 'bookings', 'tasks', 'tasks-all', 'audit', 'settings'] };

// ---------- Support inbox (QA 23 Dec 2026) ----------
const supportPage = async (session = OWNER) => {
  const page = await openPage({ views: { today: 'cc-today' }, html: ['messages'], modules: ['staff-support.js'], fetch: site, session });
  page.opened = [];
  window.addEventListener('gh:open-customer', (event) => page.opened.push(event.detail));
  const inbox = page.document.getElementById('inbox');
  inbox.classList.remove('is-off'); // the list the switch would choose (staff-inbox.js)
  for (const part of [page.document.getElementById('messages'), inbox]) part.hidden = false; // as staff.js does for whoever may see it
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
    assert.ok(page.document.activeElement === form.querySelector('textarea'), 'the box has the focus');
    assert.match(form.textContent, line);
    assert.ok(page.button('Send reply', form));
    // Escape closes it, gives the focus back and keeps what was typed.
    form.querySelector('textarea').write('Half an answer');
    form.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    assert.equal(form.hidden, true);
    assert.ok(page.document.activeElement === reply, 'Reply has the focus again');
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
  // "All replies" is the one place that says who answered.
  const all = page.row('roles in Cork').querySelector('.crm-answer details');
  all.open = true;
  all.dispatchEvent(new Event('toggle'));
  await page.until(() => all.querySelectorAll('li').length, 'the replies');
  assert.equal(all.querySelectorAll('li').length, 1);
  assert.match(all.querySelector('li').textContent, /Yes, we will send them today\..*owner@example\.com/s, 'the reply, and who wrote it');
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
const DESK = ['staff-crm.js', 'staff-support.js', 'staff-inbox.js', 'staff-mail-drafts.js', 'staff-mail.js', 'staff-whatsapp.js', 'staff-contacts.js', 'staff-tasks.js', 'staff-hiring-contacts.js', 'staff-outreach.js'];
const VIEWS = ['contacts', 'hiring-contacts', 'messages', 'tasks', 'whatsapp', 'growth'];
// Every desk tab as the page has it, signed in as this teammate, with none of them open. staff.js shows what the role may use and then
// says that the page is ready.
// page.refuse: an address that answers "busy" as long as it is set. page.slow: [words of an address, a promise] holds its answer back.
// page.plus: [an address, more fields] for what this small database does not hold. page.held: the next request with these words waits (hold).
// at: the address Operations is opened with. late: parts of the page that load only after it said that it is ready.
const deskPage = async (session = OWNER, remembered = {}, { at = '', late = [] } = {}) => {
  const busy = () => new Response(JSON.stringify({ error: 'The server is busy. Try again.' }), { status: 503, headers: { 'content-type': 'application/json' } });
  const page = await openPage({ views: { today: 'cc-today' }, html: VIEWS, modules: DESK.filter((name) => !late.includes(name)), late, session,
    fetch: async (path, init) => {
      if (page.slow && path.includes(page.slow[0])) await page.slow[1];
      if (page.held && ((init?.method || 'GET') + ' ' + path).includes(page.held.words)) {
        const { answered } = page.held;
        page.held = null;
        await answered;
      }
      if (page.refuse && path.startsWith(page.refuse)) return busy();
      const answer = await site(path, init);
      if (!page.plus || !path.startsWith(page.plus[0])) return answer;
      return new Response(JSON.stringify({ ...await answer.json(), ...page.plus[1] }), { status: answer.status, headers: { 'content-type': 'application/json' } });
    } });
  for (const [key, value] of Object.entries(remembered)) localStorage.setItem(key, JSON.stringify(value));
  for (const element of page.document.querySelectorAll('[data-need]')) element.hidden = !session.can.includes(element.dataset.need);
  page.opened = [];
  window.addEventListener('gh:open-customer', (event) => page.opened.push(event.detail));
  page.go = (hash) => { location.hash = hash; window.dispatchEvent(new Event('hashchange')); };
  location.hash = at;
  page.start();
  page.document.dispatchEvent(new Event('gh:staff-ready'));
  if (late.length) await page.arrive();
  await page.settle();
  // The list Messages shows, and the choices of its switch as a person reads them.
  page.panel = () => page.document.getElementById('messages').children.filter((item) => item.classList.contains('portal-panel') && !item.hidden && !item.classList.contains('is-off'))
    .map((panel) => panel.id).join();
  page.choices = () => page.document.querySelectorAll('#message-switch button').filter((item) => !item.hidden)
    .map((item) => item.children.filter((part) => !part.hidden && !part.classList.contains('crm-short')).map((part) => part.textContent).join(' '));
  // Which addresses were asked since the last call, without their questions.
  page.asked = () => page.requests.splice(0).map((line) => line.replace(/^GET /, '').split('?')[0]).sort();
  return page;
};
const BADGES = ['/api/staff/contact', '/api/staff/tasks'];
// Keeps the next request with these words ("POST /api/staff/tasks") waiting until the function it returns is called: time for what a person
// does meanwhile.
const hold = (page, words) => {
  let answer;
  page.held = { words, answered: new Promise((resolve) => { answer = resolve; }) };
  return () => answer();
};
// Starts something whose request waits, goes on to another place on the page, and lets the answer come: the keyboard is still there after it.
const meanwhile = async (page, words, start, place, done) => {
  const answer = hold(page, words);
  start();
  place.focus();
  answer();
  await page.until(done, words);
  await page.settle();
  assert.ok(place.isConnected && page.document.activeElement === place, words + ': the keyboard is where the person went');
};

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
  await opens('messages', ['/api/staff/candidates', '/api/staff/employer-emails', '/api/staff/employer-inbox', '/api/staff/mail-drafts', '/api/staff/support', '/api/staff/whatsapp']);
  await opens('whatsapp', []); // "All in one" read the chats a moment ago
  await opens('growth', ['/api/staff/crm/channels', '/api/staff/crm/templates', '/api/staff/leads']);
  await opens('contacts', ['/api/staff/crm/lists', '/api/staff/crm/meta', '/api/staff/crm/people']);
  await opens('hiring-contacts', ['/api/staff/outreach']); // the rounds stand first, the list by role asks when somebody opens it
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
  assert.deepEqual(page.asked(), ['/api/staff/whatsapp']);
  assert.deepEqual(page.choices(), ['All in one', 'Website 2'], 'two lists to choose from');
  page.go('#inbox');
  assert.equal(page.panel(), 'unified-inbox', 'a list the role may not see is not opened');
});

// ---------- Messages: one switch, five lists (QA 23 Dec 2026) ----------
await section('Each address of Messages opens its own list; #messages keeps the one on screen.', async () => {
  const page = await deskPage();
  page.go('#messages');
  assert.equal(page.panel(), 'unified-inbox', 'the first time');
  for (const id of ['enquiries', 'inbox', 'mail-drafts', 'employer-emails', 'unified-inbox']) {
    page.go('#' + id);
    assert.equal(page.panel(), id);
    assert.equal(page.document.querySelector('#message-switch [aria-pressed="true"]').dataset.panel, id);
  }
  page.go('#support-done');
  assert.equal(page.panel(), 'inbox', 'something inside a list opens that list');
  page.go('#today');
  page.go('#messages');
  assert.equal(page.panel(), 'inbox');
});

await section('Operations opened at an address of Messages shows that list, also when the switch loads after the rest of the page.', async () => {
  for (const late of [[], ['staff-inbox.js']]) {
    for (const id of ['enquiries', 'inbox', 'mail-drafts', 'employer-emails', 'unified-inbox']) {
      const page = await deskPage(OWNER, {}, { at: '#' + id, late });
      assert.equal(page.panel(), id, id + (late.length ? ', the switch loads last' : ''));
    }
  }
});

await section('The switch shows what waits in each list, and the address follows it.', async () => {
  const page = await deskPage();
  page.go('#messages');
  await page.until(() => /Support \d.*approve \d/.test(page.choices().join()), 'the numbers on the switch');
  await page.settle();
  const waiting = one("SELECT COUNT(*) AS n FROM support_messages WHERE reply IS NULL").n;
  assert.deepEqual(page.choices(), ['All in one', 'Website 2', 'Support ' + waiting, 'Emails to approve 2', 'Job inbox']);
  page.document.querySelector('#message-switch [data-panel="inbox"]').click();
  assert.equal(page.panel(), 'inbox');
  assert.equal(location.hash, '#inbox', 'reloading the page opens the same list');
  // The website list asks for its reply templates when it is chosen, and for the messages not again.
  page.asked();
  page.document.querySelector('#message-switch [data-panel="enquiries"]').click();
  await page.until(() => page.document.querySelectorAll('#staff-enquiries .crm-msg').length === 2, 'the website messages');
  assert.deepEqual(page.asked(), ['/api/staff/crm/templates']);
});

await section('An action in "All in one" says there what it did; the number in the menu and on the switch follow.', async () => {
  const page = await deskPage();
  page.go('#unified-inbox');
  const chat = (words) => page.document.querySelectorAll('#unified-inbox [data-conversation]').find((item) => item.textContent.includes(words));
  (await page.until(() => chat('Can I book a session'), 'the message in the list')).click();
  const pane = page.document.querySelector('#unified-inbox .harbour-inbox-thread');
  const done = await page.until(() => page.button('Mark replied', pane), 'the open message');
  assert.match(chat('Can I book a session').textContent, /Needs a reply/);
  done.click();
  await page.until(() => /Message updated\./.test(page.document.getElementById('unified-feedback').textContent), 'the confirmation');
  await page.until(() => !/Needs a reply/.test(chat('Can I book a session').textContent), 'the row in the list');
  assert.equal(one("SELECT workflow_status AS state FROM public_enquiries WHERE message LIKE 'Can I book%'").state, 'replied');
  await page.until(() => page.choices().includes('Website 1'), 'the number on the switch');
  assert.ok(page.button('Mark closed', pane), 'the message stays open, with what can be done next');
  assert.ok(page.button('Delete', pane).classList.contains('ct-danger'), 'Delete is red, like Remove and Erase in Contacts and Delete in Tasks');
  assert.equal(page.button('Mark spam', pane).classList.contains('ct-danger'), false);
  run("UPDATE public_enquiries SET workflow_status = 'new', replied_by = NULL, replied_at = NULL WHERE message LIKE 'Can I book%'");
});

await section('A change in "All in one" is said there, also while the Website list shows another form.', async () => {
  const page = await deskPage();
  page.go('#enquiries');
  await page.until(() => page.document.querySelectorAll('#staff-enquiries .crm-msg').length === 2, 'the website messages');
  page.document.getElementById('enquiry-form').choose('fit-check');
  await page.until(() => !page.document.querySelectorAll('#staff-enquiries .crm-msg').length, 'the list of one form');
  page.go('#unified-inbox');
  const chat = () => page.document.querySelectorAll('#unified-inbox [data-conversation]').find((item) => item.textContent.includes('cover letters'));
  (await page.until(chat, 'the message')).click();
  const pane = page.document.querySelector('#unified-inbox .harbour-inbox-thread');
  (await page.until(() => page.button('Mark closed', pane), 'the open message')).click();
  await page.until(() => /Message updated\./.test(page.document.getElementById('unified-feedback').textContent), 'the confirmation');
  await page.until(() => page.button('Reopen', pane), 'what can be done next');
  assert.equal(page.document.getElementById('enquiry-form').value, 'fit-check', 'the filter of the other list stays');
  run("UPDATE public_enquiries SET workflow_status = 'new' WHERE message LIKE 'Do you help%'");
});

await section('A support answer from "All in one" lowers the number of Support and stays on screen.', async () => {
  const page = await deskPage();
  page.go('#unified-inbox');
  const chat = await page.until(() => page.document.querySelectorAll('#unified-inbox [data-conversation]').find((item) => item.textContent.includes('Here is my CV')), 'the message');
  const waiting = one('SELECT COUNT(*) AS n FROM support_messages WHERE reply IS NULL').n;
  await page.until(() => page.choices().includes('Support ' + waiting), 'the number before');
  chat.click();
  const pane = page.document.querySelector('#unified-inbox .harbour-inbox-thread');
  (await page.until(() => page.button('Reply', pane), 'the open message')).click();
  pane.querySelector('textarea').write('We read it on Friday.');
  pane.querySelector('form').submit();
  await page.until(() => /emailed to the customer/.test(pane.textContent), 'the note of the server');
  assert.match(pane.textContent, /We read it on Friday\./);
  await page.until(() => page.choices().includes(waiting > 1 ? 'Support ' + (waiting - 1) : 'Support'), 'the number after');
});

await section('Where a website message came from is said as text; "Direct or unknown" is left out.', async () => {
  run("UPDATE public_enquiries SET source = 'linkedin', source_detail = 'spring post' WHERE message LIKE 'Can I book%'");
  run("UPDATE public_enquiries SET source = 'direct' WHERE message LIKE 'Do you help%'");
  const page = await deskPage();
  page.go('#enquiries');
  const row = (words) => page.document.querySelectorAll('#staff-enquiries .crm-msg').find((item) => item.textContent.includes(words));
  await page.until(() => row('Can I book'), 'the website messages');
  assert.match(row('Can I book').querySelector('.crm-msg-preview').textContent, /From LinkedIn · Can I book/);
  assert.match(row('Can I book').querySelector('.crm-msg-body .crm-meta').textContent, /From LinkedIn \(spring post\)/);
  assert.equal(row('Can I book').querySelectorAll('.d-chip').some((item) => item.textContent.includes('LinkedIn')), false);
  assert.doesNotMatch(row('Do you help').textContent, /Direct/);
});

// Opens the conversation with these words in "All in one", and returns the place it is read in.
const openInAll = async (page, words) => {
  const pane = page.document.querySelector('#unified-inbox .harbour-inbox-thread');
  (await page.until(() => page.document.querySelectorAll('#unified-inbox [data-conversation]').find((item) => item.textContent.includes(words)), words)).click();
  await page.until(() => pane.textContent.includes(words) && !pane.hasAttribute('aria-busy'), 'the open conversation');
  return pane;
};
const supportItem = (page, words) => page.document.querySelectorAll('#staff-support li').concat(page.document.querySelectorAll('#staff-support-done li')).find((item) => item.textContent.includes(words));

await section('A support reply that is being typed stays with its message: after another conversation, in the other list, and when a colleague answered first.', async () => {
  wrote('dash-typed', 'aoife', 5, 'Which roles did you apply for?');
  const page = await deskPage();
  page.go('#unified-inbox');
  const pane = await openInAll(page, 'Which roles did you');
  page.button('Reply', pane).click();
  pane.querySelector('textarea').write('Hello Aoife, we');
  await openInAll(page, 'Can I book a session');
  await openInAll(page, 'Which roles did you');
  assert.equal(pane.querySelector('textarea').value, 'Hello Aoife, we');
  assert.equal(pane.querySelector('form').hidden, false, 'open, so the text is in sight');
  // The list of Support was read before that, and has the same message.
  page.go('#inbox');
  const row = () => supportItem(page, 'Which roles did you');
  assert.equal(row().querySelector('textarea').value, 'Hello Aoife, we');
  row().querySelector('textarea').write('Hello Aoife, we applied for');
  page.go('#unified-inbox');
  assert.equal(pane.querySelector('textarea').value, 'Hello Aoife, we applied for', 'the newer text, not the one from before');
  // A colleague answers meanwhile: the message is drawn again with that answer, and what was typed is still there.
  run("UPDATE support_messages SET reply = 'We applied for two.', replied_at = ? WHERE id = 'dash-typed'", ago(0));
  page.go('#inbox');
  page.document.getElementById('refresh-support').click();
  await page.until(() => row().textContent.includes('We applied for two.'), 'the answer of the colleague');
  assert.equal(row().querySelector('textarea').value, 'Hello Aoife, we applied for');
  // While it is on its way it is not offered a second time, and once it is sent it is gone.
  const answer = hold(page, 'PATCH /api/staff/support/dash-typed');
  row().querySelector('form').submit();
  page.go('#unified-inbox');
  await openInAll(page, 'Can I book a session');
  await openInAll(page, 'Which roles did you');
  assert.equal(pane.querySelector('textarea').value, '');
  answer();
  page.go('#inbox');
  await page.until(() => /emailed/.test(row().textContent), 'the note of the server');
  assert.equal(row().querySelector('textarea').value, '');
  run("DELETE FROM support_messages WHERE id = 'dash-typed'");
});

await section('Whoever goes on writing while something is saved stays in that box; nobody else loses their place.', async () => {
  wrote('dash-one', 'aoife', 6, 'Can I change my phone number?');
  wrote('dash-two', 'mei', 7, 'Is my CV ready?');
  const page = await deskPage();
  page.go('#inbox');
  const row = (words) => supportItem(page, words);
  await page.until(() => row('phone number'), 'the support messages');
  for (const words of ['phone number', 'my CV ready']) page.button('Reply', row(words)).click();
  row('phone number').querySelector('textarea').write('Yes, in your profile.');
  let answer = hold(page, 'PATCH /api/staff/support/dash-one');
  row('phone number').querySelector('form').submit();
  const other = row('my CV ready').querySelector('textarea');
  other.focus();
  other.write('Nearly');
  answer();
  await page.until(() => /emailed/.test(row('phone number').textContent), 'the note of the server');
  await page.settle();
  assert.ok(page.document.activeElement === other, 'still in the other reply');
  // Nobody went on with something else: back on the button of that message.
  page.button('Send reply', row('my CV ready')).focus();
  row('my CV ready').querySelector('form').submit();
  await page.until(() => /emailed/.test(row('my CV ready').textContent), 'the second note');
  assert.ok(page.document.activeElement === page.button('Reply again', row('my CV ready')));
  // The same with a button on a website message in "All in one": the search box, or else the line that says what happened.
  page.go('#unified-inbox');
  const pane = await openInAll(page, 'Can I book a session');
  const line = page.document.getElementById('unified-feedback');
  answer = hold(page, 'PATCH /api/staff/contact/11111111');
  page.button('Mark replied', pane).focus();
  page.button('Mark replied', pane).click();
  const search = page.document.getElementById('unified-search');
  search.focus();
  answer();
  await page.until(() => page.button('Mark closed', pane) && /Message updated\./.test(line.textContent), 'the confirmation');
  await page.settle();
  assert.ok(page.document.activeElement === search, 'still in the search box');
  page.button('Mark closed', pane).focus();
  page.button('Mark closed', pane).click();
  await page.until(() => page.document.activeElement === line, 'the line to have the focus');
  run("UPDATE public_enquiries SET workflow_status = 'new', replied_by = NULL, replied_at = NULL WHERE message LIKE 'Can I book%'");
  run("DELETE FROM support_messages WHERE id IN ('dash-one', 'dash-two')");
});

// ---------- WhatsApp ----------
const chatOf = (id, number, name, state, owner, body, version = 1) => {
  run(`INSERT INTO wa_chats (id, wa_id, name, state, assigned_to, handoff_reason, last_in_at, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, number, name, state, owner, state === 'waiting' ? 'Asked for a person' : '', ago(1), version, ago(1), ago(1));
  run("INSERT INTO wa_messages (id, chat_id, wa_message_id, direction, author, body, status, created_at) VALUES (?, ?, ?, 'in', 'customer', ?, 'received', ?)", 'm-' + id, id, 'wamid.' + id, body, ago(1));
};
chatOf('wa-33333333-3333-4333-8333-333333333333', '353863333333', 'Grace Test', 'waiting', null, 'Do you help with CVs?');
chatOf('wa-44444444-4444-4444-8444-444444444444', '353861111111', 'Riya Test', 'human', 'owner@example.com', 'Is Saturday possible?');
const wroteAt = ago(9 * 24);
run("UPDATE wa_messages SET created_at = ? WHERE body = 'Do you help with CVs?'", wroteAt);
// Contacts knows Grace's number, written another way, next to the account of a customer.
run(`INSERT INTO crm_people (id, email, first_name, phone, candidate_id, source, created_by, updated_by, created_at, updated_at)
  VALUES ('p-mei', 'mei@example.com', 'Mei', '086 333 3333', 'mei', 'account', 'owner@example.com', 'owner@example.com', ?1, ?1)
  ON CONFLICT (email) DO UPDATE SET phone = excluded.phone, candidate_id = excluded.candidate_id`, ago(90));
const openWhatsApp = async (words, session = OWNER) => {
  const page = await deskPage(session);
  page.go('#whatsapp');
  page.pane = page.document.getElementById('wa-conversation');
  page.chat = (text) => page.document.querySelectorAll('#wa-chats [data-chat]').find((item) => item.textContent.includes(text));
  (await page.until(() => page.chat(words), 'the chats')).click();
  await page.until(() => page.pane.querySelector('form'), 'the open chat');
  return page;
};

await section('A reply that is being typed on WhatsApp stays when the chat is taken, and when a colleague was faster.', async () => {
  const page = await openWhatsApp('Grace');
  assert.match(page.chat('Grace').textContent, /Asked for a person.*Do you help with CVs\?.*Needs a person/);
  assert.equal(page.document.getElementById('wa-counts').textContent, '1 needs a person · 1 with the team (1 to answer)', 'what is zero is left out');
  page.pane.querySelector('textarea').write('Hi Grace, yes we do');
  page.button('Take this chat', page.pane).click();
  await page.until(() => /This chat is with you now\./.test(page.pane.textContent), 'the confirmation');
  assert.equal(page.pane.querySelector('textarea').value, 'Hi Grace, yes we do');
  assert.equal(page.button('Take this chat', page.pane), null);
  // A colleague changes the chat meanwhile: the reason, the chat as it is now, and the text is still there.
  run("UPDATE wa_chats SET version = version + 1, assigned_to = 'mate@example.com' WHERE name = 'Grace Test'");
  page.pane.querySelector('form').submit();
  await page.until(() => /Someone else changed this chat\. It has been reloaded\./.test(page.pane.textContent), 'the reason');
  assert.equal(page.pane.querySelector('textarea').value, 'Hi Grace, yes we do');
  assert.ok(page.button('Take this chat', page.pane), 'the chat is with the colleague now');
  // Sent once, also when Send is pressed twice. This server has no WhatsApp connection, and the screen says so.
  page.pane.querySelector('form').submit();
  page.pane.querySelector('form').submit();
  await page.until(() => /The reply is kept here but was not sent\. WhatsApp is not connected yet\./.test(page.pane.textContent), 'what happened to the reply');
  assert.equal(one("SELECT COUNT(*) AS n FROM wa_messages WHERE direction = 'out'").n, 1);
  // Who wrote it and when: a message of today needs the time only, an older one its day too. Whoever writes is not always a customer.
  const lines = page.pane.querySelectorAll('.wa-msg-who').map((item) => item.textContent);
  const wroteOn = new Date(wroteAt).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', timeZone: 'Europe/Dublin' });
  assert.match(lines[0], new RegExp(`^Grace Test · ${wroteOn}(?: \\d{4})?, \\d\\d:\\d\\d$`));
  assert.match(lines.at(-1), /^You · \d\d:\d\d$/);
  assert.equal(page.pane.querySelector('textarea').value, '');
  run("UPDATE wa_chats SET state = 'waiting', assigned_to = NULL WHERE name = 'Grace Test'");
});

await section('A WhatsApp chat of a customer leads to their window, their jobs and their dashboard; the number is enough.', async () => {
  const page = await openWhatsApp('Grace');
  const line = page.pane.querySelector('.crm-customer');
  await page.until(() => !line.hidden, 'the customer');
  page.button('Open customer', line).click();
  page.button('Jobs applied', line).click();
  assert.deepEqual(page.opened, [{ id: 'mei', email: 'mei@example.com', tab: 'overview' }, { id: 'mei', email: 'mei@example.com', tab: 'jobs' }]);
  assert.equal(page.link('Dashboard', line).getAttribute('href'), '/dashboard?customer=mei');
  // Someone who is no customer has no line, and a role that may not see customers does not ask for them.
  const other = await openWhatsApp('Riya');
  await other.settle();
  assert.equal(other.pane.querySelector('.crm-customer').hidden, true);
  const desk = await openWhatsApp('Grace', { role: 'bookings', email: 'desk@example.com', can: ['bookings', 'tasks'] });
  desk.document.querySelectorAll('#wa-filter button').find((item) => item.dataset.filter === 'all').click();
  await desk.settle();
  assert.equal(desk.pane.querySelector('.crm-customer').hidden, true);
  assert.equal(desk.requests.some((line) => /crm\/people|candidates/.test(line)), false);
});

await section('Whoever goes on typing after "Take this chat" stays in the box, on WhatsApp and in "All in one".', async () => {
  const page = await openWhatsApp('Grace');
  const typing = async (pane) => {
    const answer = hold(page, 'POST /api/staff/whatsapp/chats/');
    page.button('Take this chat', pane).click();
    const box = pane.querySelector('textarea');
    box.focus();
    box.write('Hi Grace');
    answer();
    await page.until(() => /This chat is with you now\./.test(pane.textContent), 'the confirmation');
    await page.settle();
    assert.ok(page.document.activeElement === pane.querySelector('textarea') && pane.contains(page.document.activeElement), 'still in the box');
    assert.equal(pane.querySelector('textarea').value, 'Hi Grace');
    run("UPDATE wa_chats SET state = 'waiting', assigned_to = NULL, version = version + 1 WHERE name = 'Grace Test'");
  };
  await typing(page.pane);
  page.go('#unified-inbox');
  await typing(await openInAll(page, 'Do you help with CVs?'));
  // Both show the newest text, also where the chat was open before.
  page.document.querySelector('#unified-inbox textarea').write('Hi Grace, yes');
  page.go('#whatsapp');
  assert.equal(page.pane.querySelector('textarea').value, 'Hi Grace, yes');
});

await section('Whoever goes to the search box while a chat is opened or taken stays in it.', async () => {
  const page = await openWhatsApp('Grace');
  const search = page.document.getElementById('wa-search');
  await meanwhile(page, 'POST /api/staff/whatsapp/chats/', () => page.button('Take this chat', page.pane).click(), search, () => /This chat is with you now\./.test(page.pane.textContent));
  await meanwhile(page, 'GET /api/staff/whatsapp/chats/', () => page.chat('Riya').click(), search, () => page.pane.querySelector('h3')?.textContent === 'Riya Test');
  run("UPDATE wa_chats SET state = 'waiting', assigned_to = NULL, version = version + 1 WHERE name = 'Grace Test'");
  page.go('#unified-inbox');
  const box = page.document.getElementById('unified-search');
  const pane = await openInAll(page, 'Do you help with CVs?');
  await meanwhile(page, 'POST /api/staff/whatsapp/chats/', () => page.button('Take this chat', pane).click(), box, () => /This chat is with you now\./.test(pane.textContent));
  // Without a detour the chat has the keyboard, so a screen reader starts at its name.
  page.document.querySelectorAll('#unified-inbox .wa-chat').find((item) => item.textContent.includes('Riya Test')).focus();
  await openInAll(page, 'Riya Test');
  assert.equal(page.document.activeElement.textContent, 'Riya Test');
  run("UPDATE wa_chats SET state = 'waiting', assigned_to = NULL, version = version + 1 WHERE name = 'Grace Test'");
});

await section('A double click on "Take this chat" leaves the keyboard on what it says, not on the page.', async () => {
  const page = await openWhatsApp('Grace');
  const answer = hold(page, 'POST /api/staff/whatsapp/chats/');
  const take = page.button('Take this chat', page.pane);
  take.focus();
  take.click();
  // The second half lands on a button that is switched off by then, so a browser gives the focus to the part of the page around it.
  page.document.getElementById('whatsapp').focus();
  answer();
  await page.until(() => /This chat is with you now\./.test(page.pane.textContent), 'the confirmation');
  await page.settle();
  assert.ok(page.document.activeElement.classList.contains('portal-feedback'), 'the confirmation has the focus');
  run("UPDATE wa_chats SET state = 'waiting', assigned_to = NULL, version = version + 1 WHERE name = 'Grace Test'");
});

await section('Refresh on WhatsApp asks once for each press, and leaves the number that an owner is typing alone.', async () => {
  const page = await openWhatsApp('Grace');
  const refresh = page.document.getElementById('wa-refresh');
  const number = page.document.getElementById('wa-settings-form').elements.number;
  page.asked();
  number.write('+353 86 444 4444');
  refresh.focus();
  refresh.click();
  refresh.click();
  await page.until(() => !refresh.disabled, 'the chats');
  await page.settle();
  assert.deepEqual(page.asked(), ['/api/staff/whatsapp']);
  assert.ok(page.document.activeElement === refresh);
  assert.equal(number.value, '+353 86 444 4444');
  // A chat that does not load leaves the keyboard on its row, which is drawn again.
  page.refuse = '/api/staff/whatsapp/chats/';
  page.chat('Riya').focus();
  page.chat('Riya').click();
  await page.until(() => /The server is busy/.test(page.document.getElementById('wa-feedback').textContent), 'the reason');
  assert.ok(page.document.activeElement === page.chat('Riya'), 'on the row');
  page.refuse = '';
  // Another owner saved a number meanwhile: that one shows.
  await call('/api/staff/whatsapp/settings', { method: 'PUT', data: { number: '+353 86 555 5555', bot: true, ai: false, handoffTo: [], updatedAt: (await call('/api/staff/whatsapp')).settings.updatedAt } });
  refresh.click();
  await page.until(() => /555 ?5555/.test(number.value), 'the number of the other owner');
});

// ---------- The job inbox (staff-mail.js, server/employer-mail.mjs) ----------
await section('An employer email that is not clear: one press answers it, "This was wrong" takes it back, and a task of it opens the same box.', async () => {
  const mail = (number, why, roles, meeting = null) => {
    const id = String(number).repeat(32);
    run(`INSERT INTO employer_mails (id, candidate_id, message_id, application_id, choices_json, sender, subject, received_at, said, label, why, meeting_json, created_at) VALUES (?, 'aoife', ?, ?, ?, 'jobs@northwind.example', ?, ?, 'We decided about your application.', 'rejection', ?, ?, ?)`,
      id, 'gmail-' + number, roles.length === 1 ? 'a-' + roles[0] : null, JSON.stringify(roles.map((role) => 'a-' + role)), 'Email ' + number, ago(number), why, meeting && JSON.stringify(meeting), ago(number));
    return id;
  };
  for (const [id, role] of [['em-one', 'Data Analyst'], ['em-two', 'Account Manager']]) {
    run("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES (?, 'aoife', 'Northwind', ?, 'Dublin', ?, '', 'approved', ?)", id, role, 'https://northwind.example/' + id, ago(200));
    run("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES (?, ?, 'submitted', '', '', ?, ?)", 'a-' + id, id, ago(190), ago(190));
  }
  const first = mail(3, 'sender', ['em-one']), second = mail(4, 'which', ['em-one', 'em-two']);
  const status = (id) => one('SELECT status FROM applications WHERE id = ?', 'a-' + id).status;
  const page = await deskPage();
  window.confirm = () => true;
  page.go('#employer-emails');
  const card = (id) => page.document.querySelectorAll('.em-card').find((item) => item.dataset.id === id);
  const line = (id) => page.document.querySelectorAll('#employer-emails-list button').find((item) => item.dataset.email === id);
  await page.until(() => line(first), 'the emails');
  assert.equal(page.choices().at(-1), 'Job inbox 2');
  assert.match(line(first).textContent, /Northwind.*Data Analyst.*Email 3.*Needs an answer/);
  line(first).click();
  assert.equal(line(first).getAttribute('aria-current'), 'true');
  assert.match(card(first).textContent, /Northwind, Data Analyst.*Sender not proven.*We decided about your application\..*Gmail could not prove who sent it\. It reads like a no\./);
  assert.deepEqual(card(first).querySelectorAll('.em-answers button').map((item) => item.textContent), ['No', 'Interview', 'Test', 'Offer', 'They need something', 'Application received', 'Nothing']);
  page.button('No', card(first)).click();
  await page.until(() => card(first)?.textContent.includes('The role is closed.'), 'the answer');
  assert.equal(status('em-one'), 'rejected');
  assert.ok(page.document.activeElement === card(first), 'the keyboard stays at the email');
  await page.until(() => page.choices().at(-1) === 'Job inbox 1', 'the number on the switch');
  page.button('This was wrong', card(first)).click();
  await page.until(() => card(first)?.textContent.includes('took it back'), 'the way back');
  assert.equal(status('em-one'), 'submitted');
  page.button('Say what it says', card(first)).click();
  assert.ok(page.button('Offer', card(first)), 'and it can be answered again');
  // Which application: nothing is sent before one is chosen.
  line(second).click();
  assert.equal(card(first), undefined, 'one email is open at a time');
  page.requests.length = 0;
  page.button('Interview', card(second)).click();
  assert.match(card(second).textContent, /Choose which application it is about\./);
  assert.deepEqual(page.requests.filter((line) => line.startsWith('POST')), []);
  card(second).querySelector('select').value = 'a-em-two';
  page.button('Interview', card(second)).click();
  await page.until(() => card(second)?.textContent.includes('Nobody has written down the day yet.'), 'the interview');
  assert.deepEqual([status('em-one'), status('em-two')], ['submitted', 'interview']);
  page.button('Write down the day', card(second)).click();
  assert.ok(card(second).querySelector('[name="interviewDay"]'), 'the form of part 8b');
  // From My work or the Tasks tab.
  const third = mail(5, 'unclear', ['em-one']);
  page.document.dispatchEvent(new CustomEvent('gh:open-task', { detail: { id: 'mail-' + third } }));
  const sheet = await page.until(() => page.document.querySelectorAll('.d-sheet').find((item) => !item.hidden && item.textContent.includes('What does this email say?')), 'the box');
  page.button('Nothing', sheet).click();
  await page.until(() => sheet.textContent.includes('Nothing changed.'), 'the answer in the box');
  run("DELETE FROM staff_tasks WHERE id LIKE 'mail-%'"); // the boards below count their own
  assert.equal(status('em-one'), 'submitted');
});

// ---------- Emails to approve ----------
const draftRow = (page, words) => page.document.querySelectorAll('#mail-drafts-list .crm-draft').find((item) => item.textContent.includes(words));
await section('A refresh, or a decision about another email, keeps what is typed in an email that waits.', async () => {
  const page = await deskPage();
  page.go('#mail-drafts');
  const row = await page.until(() => draftRow(page, 'We sent your application'), 'the emails');
  assert.equal(row.querySelector('details').open, false, 'folded');
  row.querySelector('details').open = true;
  row.querySelector('textarea').write('Hello Aoife, my own words');
  page.document.getElementById('refresh-drafts').click();
  await page.until(() => !page.document.getElementById('refresh-drafts').disabled, 'the refresh');
  await page.settle();
  const after = draftRow(page, 'We sent your application');
  assert.equal(after.querySelector('textarea').value, 'Hello Aoife, my own words');
  assert.equal(after.querySelector('details').open, true);
});

await section('An email that cannot be sent says why without opening it, and can only be discarded.', async () => {
  const page = await deskPage();
  page.go('#mail-drafts');
  const row = await page.until(() => draftRow(page, 'Your job search this week'), 'the emails');
  assert.match(row.textContent, /Cannot be sent/);
  assert.match(row.querySelector('.crm-why').textContent, /asked us not to contact them/i);
  assert.equal(row.querySelector('details').contains(row.querySelector('.crm-why')), false);
  assert.equal(page.button('Send email', row), null);
  assert.equal(row.querySelector('textarea').hasAttribute('readonly'), true);
  page.button('Discard', row).click();
  await page.until(() => /Draft discarded\./.test(page.document.getElementById('draft-feedback').textContent), 'the confirmation');
  await page.until(() => !draftRow(page, 'Your job search this week'), 'the row to go');
  assert.ok(page.document.activeElement === page.document.getElementById('draft-feedback'), 'the focus is on what happened');
  assert.deepEqual(page.choices().at(-2), 'Emails to approve 1');
  assert.match(page.document.getElementById('drafts-done').textContent, /Your job search this week/);
});

await section('Sending an email sends the text on screen once, and says to whom.', async () => {
  const page = await deskPage();
  page.go('#mail-drafts');
  const row = await page.until(() => draftRow(page, 'We sent your application'), 'the emails');
  const before = outbox.length;
  row.querySelector('textarea').write('Hello Aoife,\n\nWe sent your application today.\n\nKind regards,\nGradHarbour');
  row.querySelector('form').submit();
  row.querySelector('form').submit();
  await page.until(() => /Sent to aoife@example\.com\./.test(page.document.getElementById('draft-feedback').textContent), 'the confirmation');
  assert.equal(outbox.length, before + 1);
  assert.match(outbox.at(-1).text, /We sent your application today\./);
  await page.until(() => page.document.getElementById('mail-drafts-list').textContent.includes('No emails are waiting.'), 'the empty list');
});

await section('Whoever types in one email while another one is sent stays in that box.', async () => {
  draft('draft-one', 'application-sent', 0, 'aoife', 'aoife@example.com', 'First email');
  draft('draft-two', 'application-sent', 0, 'mei', 'mei@example.com', 'Second email');
  const page = await deskPage();
  page.go('#mail-drafts');
  await page.until(() => draftRow(page, 'First email'), 'the emails');
  const answer = hold(page, 'POST /api/staff/mail-drafts/draft-one');
  draftRow(page, 'First email').querySelector('form').submit();
  const other = draftRow(page, 'Second email');
  other.querySelector('details').open = true;
  const box = other.querySelector('textarea');
  box.focus();
  box.write('Hello Mei, my own words');
  answer();
  await page.until(() => /Sent to aoife@example\.com\./.test(page.document.getElementById('draft-feedback').textContent), 'the confirmation');
  await page.settle();
  assert.equal(draftRow(page, 'First email'), undefined);
  assert.ok(page.document.activeElement === box && box.isConnected, 'still in the second email');
  assert.equal(box.value, 'Hello Mei, my own words');
  run("DELETE FROM mail_drafts WHERE id = 'draft-two'");
});

// ---------- Contacts ----------
// 62 people, the latest first; one of them has an account, one asked for no contact.
for (let i = 1; i <= 62; i++) {
  const two = String(i).padStart(2, '0');
  run(`INSERT INTO crm_people (id, email, first_name, last_name, phone, lifecycle, source, candidate_id, do_not_contact, dnc_reason, dnc_at, created_by, updated_by, created_at, updated_at, last_activity_at)
    VALUES (?1, ?2, 'Person', ?3, ?4, ?5, 'manual', ?6, ?7, ?8, CASE WHEN ?7 = 1 THEN ?9 END, 'owner@example.com', 'owner@example.com', ?9, ?9, ?9)`, 'person-' + two, 'person' + two + '@example.com', two,
  '087 555 00' + two, i % 2 ? 'lead' : 'prospect', i === 3 ? 'noname' : null, i === 4 ? 1 : 0, i === 4 ? 'Asked us by phone to stop' : '', ago(i));
}
const openContacts = async (session) => {
  const page = await deskPage(session);
  page.box = page.document.getElementById('contacts');
  page.names = () => page.box.querySelectorAll('button.ct-open').map((item) => item.textContent);
  page.line = () => page.box.querySelector('.ct-head').querySelector('.crm-counts').textContent;
  page.sheet = () => page.document.querySelector('.d-sheet-body');
  page.open = async (name) => {
    page.button(name, page.box).focus();
    page.button(name, page.box).click();
    await page.until(() => page.document.getElementById('d-sheet-title')?.textContent === name && page.sheet().querySelector('.s-facts'), 'the sheet of ' + name);
  };
  page.close = () => page.button('Close').click();
  page.show('contacts');
  await page.until(() => page.names().length, 'the people');
  page.asked();
  return page;
};
const total = one('SELECT COUNT(*) AS total FROM crm_people WHERE merged_into IS NULL').total;

await section('Contacts shows 15 people and 15 more with each press; the server is asked again when the first 50 are used up.', async () => {
  const page = await openContacts();
  assert.equal(page.names().length, 15);
  assert.equal(page.line(), '15 of ' + total + ' people');
  const more = page.button('Show more', page.box);
  for (const shown of [30, 45]) {
    more.click();
    await page.settle();
    assert.equal(page.names().length, shown);
  }
  assert.deepEqual(page.asked(), [], 'the answer held 50');
  assert.equal(page.document.activeElement.textContent, page.names()[30], 'on to the first row that is new');
  more.click();
  await page.until(() => page.names().length === 60, 'the next page');
  assert.deepEqual(page.asked(), ['/api/staff/crm/people']);
  while (!more.hidden) { more.click(); await page.settle(); }
  assert.equal(new Set(page.names()).size, total, 'everyone once');
  assert.equal(page.line(), total + ' people');
});

await section('A late answer to an older search does not replace the newer one.', async () => {
  const page = await openContacts();
  let answer;
  page.slow = ['q=Person+1', new Promise((done) => { answer = done; })];
  page.field('Search', page.box).write('Person 1');
  await page.until(() => page.requests.some((line) => line.includes('q=Person+1')), 'the first search');
  page.field('Search', page.box).write('Person 27');
  await page.until(() => page.names().join() === 'Person 27', 'the second search');
  answer();
  await page.settle();
  assert.deepEqual(page.names(), ['Person 27']);
  assert.equal(page.line(), '1 person found');
});

await section('A sheet that changed nothing leaves the list alone; after a change the list is read again where it was, with the same people chosen.', async () => {
  const page = await openContacts();
  page.button('Show more', page.box).click();
  await page.settle();
  const [first, second] = page.box.querySelectorAll('.ct-people tbody input');
  for (const item of [first, second]) { item.checked = true; item.dispatchEvent(new Event('change')); }
  const bar = page.box.querySelector('.ct-bulk');
  assert.match(bar.textContent, /2 people chosen/);
  const name = page.names()[20];
  await page.open(name);
  page.asked();
  page.close();
  await page.settle();
  assert.deepEqual(page.asked(), [], 'nothing changed, nothing asked');
  assert.equal(page.names().length, 30);
  assert.equal(page.document.activeElement.textContent, name);
  await page.open(name);
  page.field('City', page.sheet()).value = 'Cork';
  const form = page.button('Save changes', page.sheet()).closest('form');
  form.submit();
  form.submit();
  await page.until(() => /Saved\./.test(page.sheet().textContent), 'the confirmation');
  assert.equal(page.requests.filter((line) => line.startsWith('PATCH')).length, 1, 'one press, one request');
  assert.match(page.sheet().querySelector('.s-facts').textContent, /Cork/);
  assert.equal(page.document.activeElement.textContent, 'Saved.', 'the focus is on what happened');
  page.asked();
  page.close();
  await page.until(() => page.requests.length, 'the list');
  await page.settle();
  assert.deepEqual(page.asked(), ['/api/staff/crm/people']);
  assert.equal(page.names().length, 30, 'as many rows as before');
  assert.match(bar.textContent, /2 people chosen/);
  assert.equal(page.document.activeElement.textContent, name, 'back on the person');
});

await section('In Contacts a person with an account leads to their window, their jobs and their dashboard.', async () => {
  const page = await openContacts();
  await page.open('Person 03');
  const line = page.sheet().querySelector('.crm-customer');
  assert.equal(line.hidden, false);
  assert.equal(line.querySelector('.d-chip'), null, 'they have not paid, so nobody calls them a customer here');
  assert.equal(page.link('Dashboard', line).getAttribute('href'), '/dashboard?customer=noname');
  page.button('Jobs applied', line).click();
  assert.deepEqual(page.opened, [{ id: 'noname', email: 'person03@example.com', tab: 'jobs' }]);
  assert.equal(page.document.querySelector('.d-sheet').hidden, true, 'the sheet makes room for the window');
  await page.open('Person 05');
  assert.equal(page.sheet().querySelector('.crm-customer'), null);
});

await section('Whoever asked for no contact: said in the list and first in the sheet, with the reason and without a way to write.', async () => {
  const page = await openContacts();
  const row = page.box.querySelectorAll('.ct-people tbody tr').find((item) => item.textContent.includes('Person 04'));
  assert.ok(row.querySelectorAll('.d-chip').some((item) => item.textContent === 'Do not contact' && item.dataset.tip === 'Asked us by phone to stop'));
  await page.open('Person 04');
  assert.ok(page.sheet().textContent.startsWith('Do not contact. Asked us by phone to stop'));
  assert.equal(page.link('Email in Gmail', page.sheet()), null);
  assert.equal(page.link('WhatsApp', page.sheet()), null);
  page.close();
  await page.open('Person 05');
  assert.ok(page.link('Email in Gmail', page.sheet()) && page.link('WhatsApp', page.sheet()));
});

await section('When someone else saved a person first, the sheet says so, shows the record as it is now, and keeps what was typed.', async () => {
  const page = await openContacts();
  await page.open('Person 06');
  run("UPDATE crm_people SET city = 'Galway', job_title = 'Team lead', updated_at = ? WHERE id = 'person-06'", new Date().toISOString());
  page.field('City', page.sheet()).value = 'Cork';
  page.button('Save changes', page.sheet()).closest('form').submit();
  await page.until(() => /Someone else changed this person/.test(page.sheet().textContent), 'the reason');
  assert.match(page.sheet().querySelector('.s-facts').textContent, /Galway/);
  // Nobody loses work: mine stands in its box again beside what the other one wrote, and the second press saves it.
  await page.settle();
  assert.match(page.sheet().textContent, /What you typed is still in its boxes\. Look at it and save again\./);
  assert.deepEqual([page.field('City', page.sheet()).value, page.field('Job title', page.sheet()).value], ['Cork', 'Team lead']);
  page.button('Save changes', page.sheet()).closest('form').submit();
  await page.until(() => one("SELECT city FROM crm_people WHERE id = 'person-06'").city === 'Cork', 'the second press');
  assert.equal(one("SELECT job_title FROM crm_people WHERE id = 'person-06'").job_title, 'Team lead');
});

await section('A company is added once per press, and is removed only after a second question.', async () => {
  const page = await openContacts();
  page.button('Companies', page.box).click();
  await page.until(() => page.line() === '0 companies' || /compan/.test(page.line()), 'the companies');
  page.button('Add company', page.box).click();
  await page.until(() => page.document.getElementById('d-sheet-title')?.textContent === 'Add a company', 'the form');
  page.field('Name', page.sheet()).value = 'Once Limited';
  page.field('Website', page.sheet()).value = 'once.example';
  const form = page.button('Add company', page.sheet()).closest('form');
  form.submit();
  form.submit();
  await page.until(() => page.document.getElementById('d-sheet-title').textContent === 'Once Limited', 'the company');
  await page.settle();
  assert.equal(one("SELECT COUNT(*) AS total FROM crm_companies WHERE name = 'Once Limited'").total, 1);
  assert.equal(page.link('once.example', page.sheet()).getAttribute('href'), 'https://once.example/');
  assert.equal(page.sheet().textContent.split(/website|once\.example/i).length - 1, 2, 'the website is on its button and in the form, not a third time');
  const remove = page.button('Remove company', page.sheet());
  remove.click();
  remove.dispatchEvent(Object.assign(new Event('click', { cancelable: true }), { detail: 2 }));
  await page.settle();
  assert.equal(one("SELECT COUNT(*) AS total FROM crm_companies WHERE name = 'Once Limited'").total, 1, 'the first press asks, and the second half of a double click is no answer');
  page.button('Remove Once Limited for good?', page.sheet()).click();
  await page.until(() => !one("SELECT 1 FROM crm_companies WHERE name = 'Once Limited'"), 'the company to go');
  await page.until(() => /Once Limited was removed\./.test(page.box.textContent), 'the message');
  assert.equal(page.document.querySelector('.d-sheet').hidden, true);
  await page.until(() => !page.names().includes('Once Limited'), 'the list to follow');
});

await section('A change for several people is one request, says how many it changed, and keeps the list where it is.', async () => {
  const page = await openContacts();
  page.button('Show more', page.box).click();
  await page.settle();
  const boxes = page.box.querySelectorAll('.ct-people tbody input');
  for (const item of boxes.slice(0, 3)) { item.checked = true; item.dispatchEvent(new Event('change')); }
  const bar = page.box.querySelector('.ct-bulk');
  page.field('Change', bar).choose('tag');
  page.field('Tag', bar).value = 'january';
  page.button('Apply', bar).closest('form').submit();
  page.button('Apply', bar).closest('form').submit();
  await page.until(() => /Changed 3 of 3 people\./.test(page.box.textContent), 'the message');
  assert.equal(page.requests.filter((line) => line.startsWith('POST')).length, 1);
  await page.settle();
  assert.equal(bar.hidden, true);
  assert.equal(page.names().length, 30);
  // The new tag is a filter now, and the button says that one is on.
  page.field('Tag', page.box).choose('january');
  await page.until(() => page.names().length === 3, 'the people with that tag');
  assert.equal(page.line(), '3 people found');
  assert.equal(page.box.querySelector('.crm-filters').textContent, 'Filters1');
});

const inDays = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
await section('Paid services are one fold that says how many run; a day they were bought has no time, and a state starts with a capital.', async () => {
  for (const [id, service, from, to] of [['s-run', 'application-support', -20, 40], ['s-end', 'cv-rewrite', -90, -5]]) {
    run(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
      VALUES (?, 'noname', ?, ?, ?, 'owner@example.com', ?5, 'owner@example.com', ?5)`.replaceAll('?5', "'" + ago(1) + "'"), id, service, inDays(from), inDays(to));
  }
  const page = await openContacts();
  await page.open('Person 03');
  const fold = page.sheet().querySelectorAll('.ct-fold').find((item) => item.querySelector('h3').textContent === 'Paid services');
  assert.ok(fold && !fold.open, 'folded');
  assert.equal(fold.querySelector('summary').textContent, 'Paid services1 active');
  assert.equal(fold.querySelectorAll('.ct-mini-row').length, 2);
  const bought = page.sheet().querySelectorAll('.ct-timeline li').filter((item) => item.dataset.type === 'service');
  assert.deepEqual(bought.map((item) => item.querySelector('.d-chip').textContent), ['Active', 'Expired']);
  for (const item of bought) assert.match(item.querySelector('.crm-meta').textContent, /^Paid service · \d{1,2} \w+ \d{4}$/);
});

await section('On the deals board a day that has passed is a red chip; any other day is plain words.', async () => {
  for (const [id, stage, day] of [['deal-late', 'qualified', -3], ['deal-soon', 'new', 12], ['deal-won', 'won', -9]]) {
    run(`INSERT INTO crm_deals (id, name, stage, amount_cents, close_on, person_id, closed_at, created_by, created_at, updated_by, updated_at)
      VALUES (?, ?, ?, 45000, ?, 'person-05', ?, 'owner@example.com', ?, 'owner@example.com', ?)`, id, id, stage, inDays(day), stage === 'won' ? ago(1) : null, ago(30), ago(1));
  }
  const page = await openContacts();
  page.button('Deals', page.box).click();
  await page.until(() => page.box.querySelectorAll('.crm-card').length === 3, 'the deals');
  const card = (name) => page.box.querySelectorAll('.crm-card').find((item) => item.querySelector('h4').textContent === name);
  assert.match(card('deal-late').querySelector('.d-chip').textContent, /^Overdue, \d{1,2} \w{3}/);
  assert.equal(card('deal-late').querySelector('.d-chip').dataset.tone, 'bad');
  assert.match(card('deal-soon').querySelector('.crm-meta').textContent, /^€450\.00 · Person 05 · closes \w+, \d/);
  assert.match(card('deal-won').querySelector('.crm-meta').textContent, / · closed \w+, \d/);
  assert.equal(card('deal-soon').querySelector('.d-chip') || card('deal-won').querySelector('.d-chip'), null);
  // Dragging works with a mouse only: those words have a class of their own, which staff-crm.css hides on a touch screen. The same in Tasks.
  const hint = page.box.querySelectorAll('.crm-meta').find((item) => /180 days/.test(item.textContent));
  assert.equal(hint.textContent, 'Open a deal to change it, or drag it to another stage. Won and lost deals stay here for 180 days.');
  assert.equal(hint.querySelector('.crm-drag').textContent, ', or drag it to another stage');
  assert.equal(page.document.getElementById('task-drag').classList.contains('crm-drag'), true);
});

await section('A list of Contacts that did not load says why, can be asked again, and the reason goes when it did load.', async () => {
  const page = await deskPage();
  const box = page.document.getElementById('contacts');
  const line = box.querySelector('.portal-feedback');
  page.refuse = '/api/staff/crm/people';
  page.show('contacts');
  await page.until(() => /The server is busy/.test(line.textContent), 'the reason');
  assert.equal(page.button('Show more', box).hidden, true, 'there is nothing to show more of');
  page.refuse = '';
  const again = page.button('Load the list again', line);
  again.focus();
  again.click();
  await page.until(() => box.querySelectorAll('button.ct-open').length, 'the people');
  assert.equal(line.hidden, true, 'the reason is gone');
  assert.equal(page.document.activeElement.dataset.object, 'people', 'the button is gone, the keyboard is on the choice above the list');
  // The same for the other lists, and by opening the tab again. Whoever is typing meanwhile stays in the box.
  for (const [name, path, there] of [['Companies', '/api/staff/crm/companies', '.ct-companies tbody tr'], ['Deals', '/api/staff/crm/deals', '.crm-card'], ['Imports', '/api/staff/crm/imports', '.ct-import-list tbody tr']]) {
    page.refuse = path;
    page.button(name, box).click();
    const search = name === 'Companies' ? page.field('Search', box) : null;
    search?.focus();
    await page.until(() => /The server is busy/.test(line.textContent), name + ': the reason');
    if (search) assert.ok(page.document.activeElement === search, 'still in the search box');
    page.refuse = '';
    page.show('today');
    await page.settle();
    page.show('contacts');
    await page.until(() => box.querySelector(there), name);
    await page.settle();
    assert.equal(line.hidden, true, name + ': the reason is gone');
  }
});

await section('A change shows in the list behind its sheet, also when the sheet was closed while it was saved; the keyboard is back where it was.', async () => {
  await call('/api/staff/crm/companies', { method: 'POST', data: { name: 'Company One', kind: 'employer' }, status: 201 });
  const page = await openContacts();
  const row = () => page.box.querySelectorAll('.ct-people tbody tr').find((item) => item.textContent.includes('Person 07'));
  await page.open('Person 07');
  page.field('Job title', page.sheet()).value = 'Analyst';
  const answer = hold(page, 'PATCH /api/staff/crm/people/person-07');
  page.button('Save changes', page.sheet()).closest('form').submit();
  page.close();
  answer();
  await page.until(() => /Analyst/.test(row().textContent), 'the change in the list');
  // Deals and companies: the card or the name that opened the sheet is drawn again, and has the focus.
  const opened = async (item, title) => {
    item.focus();
    item.click();
    await page.until(() => page.document.getElementById('d-sheet-title')?.textContent === title && page.button('Save changes', page.sheet()), 'the sheet of ' + title);
  };
  const saved = async (label, value) => {
    page.field(label, page.sheet()).value = value;
    page.button('Save changes', page.sheet()).closest('form').submit();
    await page.until(() => /Saved\./.test(page.sheet().textContent), 'the confirmation');
    page.close();
  };
  page.button('Deals', page.box).click();
  const card = () => page.box.querySelectorAll('.crm-card').find((item) => item.querySelector('h4').textContent === 'deal-soon');
  const before = await page.until(card, 'the deals');
  await opened(before, 'deal-soon');
  await saved('Amount', '260');
  await page.until(() => /260\.00/.test(card()?.textContent), 'the new amount');
  assert.ok(card() !== before && page.document.activeElement === card(), 'back on the deal');
  page.button('Companies', page.box).click();
  const name = await page.until(() => page.button('Company One', page.box), 'the companies');
  await opened(name, 'Company One');
  await saved('City', 'Sligo');
  await page.until(() => /Sligo/.test(page.box.querySelector('.ct-companies').textContent), 'the new city');
  assert.ok(page.document.activeElement === page.button('Company One', page.box) && page.document.activeElement !== name, 'back on the company');
});

await section('What is typed in one part of a sheet stays when another part is saved.', async () => {
  const page = await openContacts();
  await page.open('Person 08');
  const field = (label) => page.field(label, page.sheet());
  const send = (text) => page.button(text, page.sheet()).closest('form').submit();
  field('Note').value = 'Wants to start in March';
  field('City').value = 'Cork';
  // The person goes on writing the note while the details are saved.
  const answer = hold(page, 'PATCH /api/staff/crm/people/person-08');
  send('Save changes');
  field('Note').focus();
  answer();
  await page.until(() => /Saved\./.test(page.sheet().textContent), 'the confirmation');
  assert.match(page.sheet().querySelector('.s-facts').textContent, /Cork/);
  assert.equal(field('Note').value, 'Wants to start in March');
  assert.equal(field('Note').closest('details').open, true, 'its fold is open, so the text is in sight');
  assert.ok(page.document.activeElement === field('Note'), 'still in the note');
  // The other way round: a change of the details waits while the note is added, and can be saved after it.
  field('City').value = 'Galway';
  send('Add to timeline');
  await page.until(() => /Added to the timeline\./.test(page.sheet().textContent), 'the note');
  assert.match(page.sheet().querySelector('.ct-timeline').textContent, /Wants to start in March/);
  assert.equal(field('Note').value, '', 'it is in the timeline now');
  assert.equal(field('City').value, 'Galway');
  send('Save changes');
  await page.until(() => /Galway/.test(page.sheet().querySelector('.s-facts').textContent), 'the city');
  assert.equal(one("SELECT city FROM crm_people WHERE id = 'person-08'").city, 'Galway');
  assert.equal(field('Note').value, '');
});

await section('An answer that comes late leaves a sheet that was opened meanwhile alone.', async () => {
  const page = await openContacts();
  const line = page.box.querySelector('.portal-feedback');
  const title = () => page.document.getElementById('d-sheet-title').textContent;
  // Added, but the form was closed and somebody else is open: the list says it, the open sheet stays.
  const late = async (add, fields, words) => {
    page.button(add, page.box).click();
    await page.until(() => page.sheet()?.querySelector('form') && page.document.getElementById('d-sheet-title').textContent !== 'Person 09', add);
    for (const [label, value] of fields) page.field(label, page.sheet()).value = value;
    const answer = hold(page, 'POST /api/staff/crm/');
    page.sheet().querySelector('form').submit();
    page.close();
    page.button('People', page.box).click();
    await page.until(() => page.names().length, 'the people');
    await page.open('Person 09');
    answer();
    await page.until(() => words.test(line.textContent), add + ': the words');
    await page.settle();
    assert.equal(title(), 'Person 09');
    page.close();
  };
  await late('Add person', [['Email', 'late@example.com']], /Added to Contacts\./);
  page.button('Companies', page.box).click();
  await late('Add company', [['Name', 'Late Limited']], /Company added\./);
  page.button('Deals', page.box).click();
  await late('New deal', [['Deal', 'Late deal'], ['Person', 'person09@example.com']], /Deal opened\./);
  assert.deepEqual([one("SELECT COUNT(*) AS n FROM crm_people WHERE email = 'late@example.com'").n, one("SELECT COUNT(*) AS n FROM crm_companies WHERE name = 'Late Limited'").n,
    one("SELECT COUNT(*) AS n FROM crm_deals WHERE name = 'Late deal'").n], [1, 1, 1]);
  // Erased, and somebody else is open by then.
  await page.open('late@example.com');
  page.button('Erase this person', page.sheet()).click();
  const answer = hold(page, 'DELETE /api/staff/crm/people/');
  page.button('Erase late@example.com for good?', page.sheet()).click();
  page.close();
  await page.open('Person 09');
  answer();
  await page.until(() => /late@example\.com was erased\./.test(line.textContent), 'the words');
  await page.settle();
  assert.equal(title(), 'Person 09');
  assert.equal(page.document.querySelector('.d-sheet').hidden, false);
  page.close();
  await page.until(() => !page.names().includes('late@example.com'), 'the list to follow');
  run("DELETE FROM crm_deals WHERE name = 'Late deal'");
});

await section('Erase says before what goes, and after what stays because it may be somebody else\'s.', async () => {
  const at = ago(1);
  const person = (id, email, name, phone, into = null) => run(`INSERT INTO crm_people (id, email, first_name, last_name, phone, merged_into, source, created_by, updated_by, created_at, updated_at, last_activity_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'manual', 'owner@example.com', 'owner@example.com', ?7, ?7, ?7)`, id, email, ...name.split(' '), phone, into, at);
  person('gone', 'gone@example.com', 'Gone Person', '+353 87 900 1100');
  person('gone-old', 'gone.old@example.com', 'Gone Person', '', 'gone');
  person('home', 'same.home@example.com', 'Same Home', '+353 87 900 1100');
  person('plain', 'plain@example.com', 'Plain Case', '');
  run("INSERT INTO wa_chats (id, wa_id, name, created_at, updated_at) VALUES ('home-chat', '353879001100', 'Home', ?, ?)", at, at);
  run("INSERT INTO staff_tasks (id, title, notes, assignee_email, created_by, created_at, updated_at) VALUES ('gone-task', 'Ask Gone Person about the flat', '', 'owner@example.com', 'owner@example.com', ?, ?)", at, at);
  const page = await openContacts();
  const line = page.box.querySelector('.portal-feedback');
  const erase = async (name, email) => {
    await page.open(name);
    page.button('Erase this person', page.sheet()).click();
    const warning = page.sheet().querySelector('.ct-erase').querySelector('.portal-feedback').textContent;
    page.button('Erase ' + email + ' for good?', page.sheet()).click();
    await page.until(() => line.textContent.startsWith(email), 'the answer');
    return [warning, line.textContent];
  };
  const [plain, simple] = await erase('Plain Case', 'plain@example.com');
  assert.match(plain, /emails they sent to support\. It takes their email out of every task and note, and their name out of those about them\./);
  assert.equal(simple, 'plain@example.com was erased.');
  const [warning, words] = await erase('Gone Person', 'gone@example.com');
  assert.match(warning, /emails they sent to support, also what came from gone\.old@example\.com\. /);
  assert.equal(words, 'gone@example.com was erased. The WhatsApp chat stays, because somebody else gave the same number. '
    + 'Their name still stands in 1 text of the team, maybe about somebody else: search Tasks and Contacts for it.');
  assert.equal(one("SELECT title FROM staff_tasks WHERE id = 'gone-task'").title, 'Ask Gone Person about the flat');
  // The record of a customer goes with the account, so there is no button that can only be refused.
  await page.open('Person 03');
  assert.match(page.sheet().querySelector('.ct-erase').textContent, /customer.*Operations > Control > Older engine/);
  assert.ok(!page.button('Erase this person', page.sheet()));
  page.close();
  run("DELETE FROM staff_tasks WHERE id = 'gone-task'");
  run("DELETE FROM wa_chats WHERE id = 'home-chat'");
  run("DELETE FROM crm_people WHERE id = 'home'");
});

await section('Tab goes round in a sheet that ends with a closed fold, and does not leave it.', async () => {
  const page = await openContacts();
  await page.open(page.names()[0]);
  const sheet = page.document.querySelector('.d-sheet');
  const close = page.button('Close', sheet);
  const end = page.sheet().querySelectorAll('summary').at(-1);
  const inside = page.sheet().querySelectorAll('button').at(-1);
  assert.ok(end.parentNode.contains(inside) && !end.parentNode.open, 'the last button lies in a closed fold');
  const tab = (shiftKey) => sheet.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Tab', shiftKey }));
  end.focus();
  tab(false);
  assert.ok(page.document.activeElement === close, 'after the last fold comes the first button again');
  tab(true);
  assert.ok(page.document.activeElement === end, 'and back');
  sheet.focus();
  tab(true);
  assert.ok(page.document.activeElement === end, 'also straight after it opened, when the sheet itself has the focus');
  end.parentNode.open = true;
  end.focus();
  tab(false);
  assert.ok(page.document.activeElement === end, 'an open fold: the browser goes on to what is in it');
});

await section('Whoever goes on with something else while Contacts works keeps the keyboard there.', async () => {
  const page = await openContacts();
  const search = page.field('Search', page.box);
  const more = page.button('Show more', page.box);
  for (const shown of [30, 45]) { more.click(); await page.until(() => page.names().length === shown, shown + ' people'); }
  await meanwhile(page, 'GET /api/staff/crm/people?', () => more.click(), search, () => page.names().length === 60);
  const first = page.box.querySelector('.ct-people tbody input');
  first.checked = true;
  first.dispatchEvent(new Event('change'));
  const bar = page.box.querySelector('.ct-bulk');
  page.field('Change', bar).choose('tag');
  page.field('Tag', bar).value = 'keyboard';
  await meanwhile(page, 'POST /api/staff/crm/people/bulk', () => page.button('Apply', bar).closest('form').submit(), search, () => /Changed 1 of 1 person\./.test(page.box.textContent));
  await call('/api/staff/crm/imports', { method: 'POST', data: { fileName: 'late.csv', sourceDetail: 'Fair', kind: 'graduate', stage: 'prospect', rows: [{ email: 'late.import@example.com' }] } });
  page.button('Imports', page.box).click();
  const undo = await page.until(() => page.button('Undo', page.box), 'the import');
  undo.focus();
  undo.click();
  await meanwhile(page, 'POST /api/staff/crm/imports/', () => page.button('Undo this import?', page.box).click(), page.button('People', page.box), () => /Undone: 1 person/.test(page.box.textContent));
});

await section('What an import cuts off can be read in full: the names of its columns, and where a list came from.', async () => {
  const page = await openContacts();
  page.button('Imports', page.box).click();
  const file = await page.until(() => page.box.querySelector('input[type="file"]'), 'the import form');
  const notes = 'Notes from the careers fair in the big hall in November';
  file.files = [new File(['Email,' + notes + ',\nlong.names@example.com,Wants to work in Cork or Galway,\n'], 'long-names.csv')];
  file.dispatchEvent(new Event('change'));
  const heads = await page.until(() => { const found = page.box.querySelectorAll('.ct-map-head'); return found.length && found; }, 'the columns');
  assert.deepEqual(heads.map((head) => head.getAttribute('title')), ['Email: long.names@example.com', notes + ': Wants to work in Cork or Galway', null]);
  const from = 'The careers fair of the technical university, first day, second hall';
  await call('/api/staff/crm/imports', { method: 'POST', data: { fileName: 'long-names.csv', sourceDetail: from, kind: 'graduate', stage: 'prospect', rows: [{ email: 'long.names@example.com' }] } });
  page.button('People', page.box).click();
  page.button('Imports', page.box).click();
  const line = await page.until(() => page.box.querySelectorAll('.ct-import-list .ct-email').find((item) => item.textContent === from), 'the import in the list');
  assert.equal(line.getAttribute('title'), from);
  run("DELETE FROM crm_people WHERE email = 'long.names@example.com'");
});

// ---------- Tasks ----------
const inDublin = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
const task = (id, values = {}) => {
  const row = { title: id, notes: null, status: 'todo', priority: 'normal', due: null, contact: null, checklist: '[]', ...values };
  run(`INSERT INTO staff_tasks (id, title, notes, status, priority, assignee_email, due_on, contact_email, checklist, position, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'owner@example.com', ?, ?, ?, 1, 'owner@example.com', ?, ?)`, id, row.title, row.notes, row.status, row.priority, row.due, row.contact, row.checklist, ago(5), ago(5));
};
const openTasks = async () => {
  const page = await deskPage();
  page.show('tasks');
  await page.until(() => page.document.querySelectorAll('#task-board .crm-card').length, 'the board');
  page.card = (title) => page.document.querySelectorAll('#task-board .crm-card').find((item) => item.querySelector('h4').textContent === title);
  page.openTask = async (title) => {
    page.card(title).click();
    await page.until(() => page.document.getElementById('d-sheet-title')?.textContent === title && page.document.querySelector('.crm-task-form'), 'the task');
    return page.document.querySelector('.d-sheet-body');
  };
  return page;
};

await section('On the task board colour is for what needs someone now; the rest of a task is one line of words.', async () => {
  task('Late one', { due: inDublin(-2) });
  task('Today one', { due: inDublin(0), priority: 'high' });
  task('Later one', { due: inDublin(4), priority: 'low', checklist: JSON.stringify([{ text: 'a', done: true }, { text: 'b', done: false }]) });
  const page = await openTasks();
  const chips = (title) => page.card(title).querySelectorAll('.d-chip').map((item) => [item.textContent.replace(/, .*/, ''), item.dataset.tone]);
  assert.deepEqual(chips('Late one'), [['Overdue', 'bad']]);
  assert.deepEqual(chips('Today one'), [['Due today', 'warn'], ['High', 'warn']]);
  assert.deepEqual(chips('Later one'), []);
  assert.match(page.card('Later one').querySelector('.crm-meta').textContent, /^You · due \w+, \d{1,2} \w+ · low priority · 1 of 2 done$/);
  assert.match(page.document.getElementById('task-counts').textContent, /^3 open tasks · 3 for you · 1 overdue across the team$/);
});

await section('What is due first stands first, on the board and in the list; what has no date comes last.', async () => {
  for (const [id, due, priority] of [['No date', null, 'high'], ['Tomorrow, low', inDublin(1), 'low'], ['Tomorrow, urgent', inDublin(1), 'urgent'], ['Tomorrow', inDublin(1), 'normal']]) task(id, { due, priority });
  for (const [id, hours] of [['Done before', 40], ['Done last', 2]]) {
    task(id, { status: 'done', due: inDublin(-3) });
    run('UPDATE staff_tasks SET done_at = ? WHERE id = ?', ago(hours), id);
  }
  const wanted = ['Late one', 'Today one', 'Tomorrow, urgent', 'Tomorrow', 'Tomorrow, low', 'Later one', 'No date'];
  const page = await openTasks();
  const column = (stage) => page.document.querySelectorAll('#task-board .crm-col').find((item) => item.dataset.stage === stage).querySelectorAll('h4').map((item) => item.textContent);
  assert.deepEqual(column('todo'), wanted);
  assert.deepEqual(column('done'), ['Done last', 'Done before'], 'what was done last');
  page.document.querySelector('#task-views [data-view="list"]').click();
  await page.until(() => page.document.querySelectorAll('#task-rows tr').length, 'the list');
  assert.deepEqual(page.document.querySelectorAll('#task-rows th').map((item) => item.textContent.replace('…', '')), [...wanted, 'Done last', 'Done before']);
  run("DELETE FROM staff_tasks WHERE id = 'No date' OR id LIKE 'Tomorrow%' OR id LIKE 'Done %'");
});

// Status and Priority are a row of buttons (choiceRow in dist/staff-pick.js).
const rowOf = (sheet, name) => sheet.querySelectorAll('.pick-row').find((row) => row.querySelector('legend').textContent === name);
await section('Mark done saves the task with what was changed in the sheet, and closes it; Open again takes it back.', async () => {
  task('Quick one', { due: inDublin(6) });
  const page = await openTasks();
  const saved = () => ({ ...one("SELECT status, priority, done_at IS NOT NULL AS done FROM staff_tasks WHERE id = 'Quick one'") });
  const sheet = await page.openTask('Quick one');
  rowOf(sheet, 'Priority').value = 'high';
  page.button('Mark done', sheet).click();
  await page.until(() => page.document.querySelector('.d-sheet').hidden, 'the sheet to close');
  assert.deepEqual(saved(), { status: 'done', priority: 'high', done: 1 });
  assert.equal(page.document.getElementById('task-feedback').textContent, 'Done: Quick one.');
  await page.until(() => page.card('Quick one')?.closest('.crm-col').dataset.stage === 'done', 'the card under Done');
  const again = await page.openTask('Quick one');
  page.button('Open again', again).click();
  await page.until(() => page.button('Mark done', again), 'the task to be open');
  assert.equal(saved().status, 'todo');
  assert.equal(page.document.querySelector('.d-sheet').hidden, false, 'its date can be changed next');
  run("DELETE FROM staff_tasks WHERE id = 'Quick one'");
});

await section('After a save the keyboard is still in the sheet, and Escape closes the sheet wherever the focus went.', async () => {
  task('Keys', { due: inDublin(9) });
  const page = await openTasks();
  const sheet = await page.openTask('Keys');
  const press = async (text, words) => {
    const pressed = page.button(text, sheet);
    pressed.focus();
    pressed.closest('form').submit();
    await page.until(() => sheet.querySelectorAll('.portal-feedback').some((item) => item.textContent === words), words);
    await page.settle();
    assert.ok(page.document.activeElement === pressed, text + ' has the focus again');
  };
  rowOf(sheet, 'Priority').value = 'low';
  await press('Save changes', 'Task saved.');
  page.field('New comment', sheet).value = 'Seen.';
  // The second half of a double click lands on a button that is switched off by then, and leaves the focus on the sheet around it.
  let answer;
  page.slow = ['/comments', new Promise((resolve) => { answer = resolve; })];
  const saved = press('Add comment', 'Comment added.');
  await page.settle();
  page.document.querySelector('.d-sheet').focus();
  answer();
  await saved;
  page.slow = null;
  page.document.activeElement = page.document.body;
  page.document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.equal(page.document.querySelector('.d-sheet').hidden, true);
  // What the server refuses is said, and the reason has the focus.
  const open = await page.openTask('Keys');
  page.refuse = '/api/staff/tasks/Keys';
  const remove = page.button('Delete task', open);
  remove.focus();
  remove.click();
  await page.until(() => /The server is busy/.test(page.document.activeElement.textContent), 'the reason to have the focus');
  assert.ok(page.document.activeElement.classList.contains('portal-feedback'));
  page.refuse = '';
  run("DELETE FROM staff_task_comments");
  run("DELETE FROM staff_tasks WHERE id = 'Keys'");
});

await section('A long task column shows six and the rest on request, also after a refresh.', async () => {
  for (let i = 1; i <= 8; i++) task('Waiting ' + i, { status: 'waiting' });
  const page = await openTasks();
  const waiting = () => page.document.querySelectorAll('#task-board .crm-col').find((item) => item.dataset.stage === 'waiting');
  const shown = () => waiting().querySelectorAll('.crm-card').filter((item) => !item.hidden).length;
  assert.equal(shown(), 6);
  assert.equal(waiting().querySelector('.crm-col-count').textContent, '8', 'the number is of all of them');
  page.button('Show all 8', waiting()).click();
  assert.equal(shown(), 8);
  const before = waiting();
  page.document.getElementById('refresh-tasks').click();
  await page.until(() => waiting() !== before, 'the new board');
  assert.equal(shown(), 8);
});

await section('A task leads to the person it is about, to their customer window, and to the place its notes name.', async () => {
  task('Check the role', { contact: 'aoife@example.com', notes: 'Example Bank needs a person.\nhttps://ops.gradharbour.example/staff#apply-queue?match=m-1.\nAdvert: https://jobs.example.org/1' });
  task('About nobody');
  const page = await openTasks();
  // The menu, with the number a tab can carry.
  const tab = page.kit.el('a', { href: '#apply-queue' }, page.kit.el('span', { class: 's-tab-name', text: 'Apply queue' }), page.kit.el('span', { class: 's-count', text: '16' }));
  page.document.body.append(page.kit.el('nav', { id: 'staff-tabs' }, tab));
  const sheet = await page.openTask('Check the role');
  await page.until(() => sheet.querySelector('.crm-customer') && !sheet.querySelector('.crm-customer').hidden, 'the customer line');
  assert.ok(page.button('Person and history', sheet));
  assert.equal(page.link('jobs.example.org', sheet).getAttribute('href'), 'https://jobs.example.org/1');
  assert.equal(page.link('Dashboard', sheet).getAttribute('href'), '/dashboard?customer=aoife');
  page.button('Open customer', sheet).click();
  assert.deepEqual(page.opened, [{ id: 'aoife', email: 'aoife@example.com', tab: 'overview' }]);
  await page.openTask('Check the role');
  page.button('Open in Apply queue', page.document.querySelector('.d-sheet-body')).click();
  assert.equal(location.hash, '#apply-queue?match=m-1');
  assert.equal(page.document.querySelector('.d-sheet').hidden, true);
  const other = await page.openTask('About nobody');
  assert.deepEqual(other.querySelector('.crm-about').querySelectorAll('button, a').map((item) => item.textContent), ['Mark done', 'Dismiss']);
  // The customer shows by name, and is saved by address. Then their roles can be chosen: the link of one goes into the notes, and no more
  // than one. Another customer takes it out again.
  run("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m-task', 'mei', 'Example Bank', 'Data Analyst', 'Dublin', 'https://jobs.example.org/7', '', ?1), ('m-more', 'mei', 'Sample Cloud', 'BI Analyst', 'Dublin', 'https://jobs.example.org/8', '', ?1)", ago(5));
  const about = page.field('Customer, or another email', other);
  const role = page.field('Role', other);
  const notes = page.field('Notes', other);
  const change = (box, value) => { box.value = value; box.dispatchEvent(new Event('change')); };
  assert.equal(role.closest('.pick').hidden, true, 'no customer, no roles');
  change(notes, 'Call at noon.');
  change(about, 'mei@example.com');
  await page.until(() => !role.closest('.pick').hidden, 'the roles of the customer');
  change(role, 'm-task');
  change(role, 'm-more');
  assert.equal(notes.value, 'Call at noon.\nBI Analyst, Sample Cloud: ' + location.origin + '/staff#apply-queue?match=m-more');
  change(about, 'aoife@example.com');
  await page.until(() => role.closest('.pick').hidden, 'a customer without roles');
  assert.equal(notes.value, 'Call at noon.');
  change(about, 'mei@example.com');
  assert.equal(role.closest('.pick').hidden, true, 'the roles of the customer before are gone while the new ones are on the way');
  await page.until(() => !role.closest('.pick').hidden, 'the roles again');
  // A person written in the task appears once it is saved.
  page.button('Save changes', other).closest('form').submit();
  await page.until(() => page.button('Person and history', other), 'the person');
  await page.until(() => !other.querySelector('.crm-customer').hidden, 'the customer line');
  // The notes of an Apply Desk task name a role already (applydeskNeedsTask). Another one that is chosen is the one that shows afterwards.
  const link = (id) => location.origin + '/staff#apply-queue?match=' + id;
  task('Needs a person', { contact: 'mei@example.com', notes: 'Mei needs a person.\nOpen it in the Apply queue: ' + link('m-task') + '\nBI Analyst, Sample Cloud: ' + link('m-more') });
  const next = await openTasks();
  const third = await next.openTask('Needs a person');
  await next.until(() => !next.field('Role', third).closest('.pick').hidden, 'the roles');
  assert.equal(next.field('Role', third).value, 'm-more');
  // The list holds the 50 newest customers. An older one is found by the address, so their roles are there too.
  for (let n = 0; n < 50; n += 1) run('INSERT INTO candidates (id, email, created_at) VALUES (?1, ?2, ?3)', 'new-' + n, 'new-' + n + '@example.com', ago(-n - 1));
  const later = await openTasks();
  const fourth = await later.openTask('Needs a person');
  await later.until(() => !later.field('Role', fourth).closest('.pick').hidden, 'the roles of an older customer');
  run("DELETE FROM candidates WHERE id LIKE 'new-%'");
});

await section('A task about someone who asked for no contact says so first.', async () => {
  task('Call them', { contact: 'stop@example.com' });
  const page = await openTasks();
  const sheet = await page.openTask('Call them');
  await page.until(() => sheet.querySelector('.is-stop'), 'the red line');
  assert.match(sheet.querySelector('.crm-about').textContent, /^Do not contact\. Asked by phone/);
  run("DELETE FROM staff_tasks WHERE id = 'Call them'");
});

await section('The Done column speaks of the last 30 days only when no filter hides what was done.', async () => {
  task('Finished', { status: 'done' });
  run("UPDATE staff_tasks SET done_at = ? WHERE id = 'Finished'", ago(20));
  task('Still open');
  const page = await openTasks();
  const done = () => page.document.querySelectorAll('#task-board .crm-col').find((item) => item.dataset.stage === 'done');
  assert.ok(page.card('Finished'));
  page.document.getElementById('task-search').write('Still open');
  await page.until(() => !page.card('Finished'), 'the search');
  assert.equal(done().querySelector('.crm-none').textContent, 'No tasks here');
  run("DELETE FROM staff_tasks WHERE status = 'done'");
  page.document.getElementById('task-search').write('');
  await page.until(() => done().querySelector('.crm-none')?.textContent === 'Nothing done in the last 30 days', 'the words without a filter');
  run("DELETE FROM staff_tasks WHERE id = 'Still open'");
});

await section('The filters of Tasks fold behind one button that counts them.', async () => {
  const page = await deskPage(OWNER, { 'gh-crm-tasks': { due: 'overdue', view: 'board' } });
  page.show('tasks');
  await page.settle();
  const toggle = page.document.getElementById('task-filters').querySelector('.crm-filters');
  assert.equal(toggle.textContent, 'Filters1');
  assert.equal(page.document.getElementById('task-filters').classList.contains('is-folded'), true);
  toggle.click();
  assert.equal(page.document.getElementById('task-filters').classList.contains('is-folded'), false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
});

await section('"Show its tasks" shows all tasks of the project, whatever the filters and the view were.', async () => {
  run("INSERT INTO staff_projects (id, name, status, created_by, created_at, updated_at) VALUES ('intake', 'January intake', 'active', 'owner@example.com', ?1, ?1)", ago(9));
  task('Without a date');
  run("UPDATE staff_tasks SET project_id = 'intake', assignee_email = 'mate@example.com' WHERE id = 'Without a date'");
  const page = await deskPage(OWNER, { 'gh-crm-tasks': { view: 'calendar', who: 'me', due: 'custom', from: inDublin(-30), to: inDublin(-20) } });
  page.show('tasks');
  (await page.until(() => page.document.querySelector('#task-projects .crm-project'), 'the project')).click();
  page.button('Show its tasks').click();
  await page.until(() => page.document.querySelectorAll('#task-board .crm-card').length, 'the board');
  assert.deepEqual(page.document.querySelectorAll('#task-board h4').map((item) => item.textContent), ['Without a date']);
  assert.equal(page.document.getElementById('task-board').hidden, false, 'a task without a date is in no calendar');
  assert.equal(page.document.getElementById('task-filters').querySelector('.crm-filters').textContent, 'Filters1');
  assert.equal(page.document.querySelector('.d-sheet').hidden, true);
});

await section('The description of a project stands once: in its box for who may change it, as text for the others.', async () => {
  run("UPDATE staff_projects SET description = 'Graduates starting in January.' WHERE id = 'intake'");
  const words = async (canManage) => {
    const page = await openTasks();
    const project = () => page.document.querySelector('#task-projects .crm-project');
    const before = project();
    page.plus = ['/api/staff/tasks', { canManage }];
    page.document.getElementById('refresh-tasks').click();
    await page.until(() => project() !== before, 'the fresh project');
    project().click();
    const sheet = page.document.querySelector('.d-sheet-body');
    return [sheet.querySelectorAll('p').filter((item) => item.textContent === 'Graduates starting in January.').length, page.field('Description', sheet)?.value];
  };
  assert.deepEqual(await words(true), [0, 'Graduates starting in January.']);
  assert.deepEqual(await words(false), [1, undefined]);
});

await section('When the sheet of a task closes, the focus is on its card, also when the board was drawn again meanwhile.', async () => {
  const page = await openTasks();
  const before = page.card('Later one');
  before.focus();
  const sheet = await page.openTask('Later one');
  rowOf(sheet, 'Status').value = 'doing';
  page.button('Save changes', sheet).closest('form').submit();
  await page.until(() => page.card('Later one') !== before, 'the new board');
  page.button('Close').click();
  assert.ok(page.document.activeElement === page.card('Later one'), 'the focus is on the new card');
});

await section('What did not work after its sheet was closed is said above the list: a change is never gone without a word.', async () => {
  // Contacts: a change, and somebody who was not added. The sheet that was opened meanwhile stays.
  const contacts = await openContacts();
  const line = contacts.box.querySelector('.portal-feedback');
  const refused = async (words, path, submit) => {
    const answer = hold(contacts, words);
    submit();
    contacts.close();
    await contacts.open('Person 09');
    contacts.refuse = path;
    answer();
    await contacts.until(() => /That did not work\. The server is busy/.test(line.textContent), words);
    contacts.refuse = '';
    await contacts.settle();
    assert.equal(contacts.document.getElementById('d-sheet-title').textContent, 'Person 09');
    contacts.close();
  };
  await contacts.open('Person 10');
  contacts.field('City', contacts.sheet()).value = 'Sligo';
  await refused('PATCH /api/staff/crm/people/person-10', '/api/staff/crm/people/person-10', () => contacts.button('Save changes', contacts.sheet()).closest('form').submit());
  contacts.button('Add person', contacts.box).click();
  await contacts.until(() => contacts.field('Email', contacts.sheet()), 'the form');
  contacts.field('Email', contacts.sheet()).value = 'never@example.com';
  await refused('POST /api/staff/crm/people', '/api/staff/crm/people', () => contacts.sheet().querySelector('form').submit());
  assert.deepEqual([one("SELECT city FROM crm_people WHERE id = 'person-10'").city || '', one("SELECT COUNT(*) AS n FROM crm_people WHERE email = 'never@example.com'").n], ['', 0]);
  // Tasks: a changed title, and a comment.
  task('Closed early', { due: inDublin(6) });
  const page = await openTasks();
  const above = page.document.getElementById('task-feedback');
  for (const [words, fill, press] of [['PATCH /api/staff/tasks/', (sheet) => { page.field('Title', sheet).value = 'Another title'; }, 'Save changes'],
    ['POST /api/staff/tasks/', (sheet) => { page.field('New comment', sheet).value = 'Called.'; }, 'Add comment']]) {
    const sheet = await page.openTask('Closed early');
    fill(sheet);
    const answer = hold(page, words);
    page.button(press, sheet).closest('form').submit();
    page.button('Close').click();
    page.refuse = '/api/staff/tasks/Closed%20early';
    answer();
    await page.until(() => /That did not work\. The server is busy/.test(above.textContent), words);
    page.refuse = '';
    page.document.getElementById('refresh-tasks').click();
    await page.until(() => above.hidden, 'the line to go');
  }
  run("DELETE FROM staff_tasks WHERE id = 'Closed early'");
});

await section('Ticking or removing a step of a checklist leaves the keyboard at the same place in it.', async () => {
  task('Steps', { due: inDublin(8), checklist: JSON.stringify(['One', 'Two', 'Three'].map((text) => ({ text, done: false }))) });
  const page = await openTasks();
  const sheet = await page.openTask('Steps');
  const rows = () => sheet.querySelectorAll('.crm-checklist li');
  const box = rows()[1].querySelector('input');
  box.focus();
  box.checked = true;
  box.dispatchEvent(new Event('change'));
  assert.equal(rows()[1].className, 'is-done');
  assert.ok(page.document.activeElement === rows()[1].querySelector('input'), 'on the same box');
  const remove = (index) => { const cross = rows()[index].querySelector('button'); cross.focus(); cross.click(); };
  remove(0);
  assert.ok(page.document.activeElement === rows()[0].querySelector('button') && /Two/.test(rows()[0].textContent), 'on the step that moved up');
  remove(1);
  assert.ok(page.document.activeElement === rows()[0].querySelector('button'), 'the last one is gone: on the one before it');
  remove(0);
  assert.equal(page.document.activeElement.getAttribute('aria-label'), 'New checklist item', 'none left: where a new one is written');
  await page.until(() => one("SELECT checklist FROM staff_tasks WHERE id = 'Steps'").checklist === '[]', 'the saves');
  run("DELETE FROM staff_tasks WHERE id = 'Steps'");
});

await section('Two people in one task: a comment, a step and a save keep what the other one changed, and what is typed here stays.', async () => {
  const later = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
  task('Shared', { due: inDublin(8) });
  const page = await openTasks(), row = () => one("SELECT title, notes, priority, checklist, status FROM staff_tasks WHERE id = 'Shared'");
  const sheet = await page.openTask('Shared'), said = () => [...sheet.querySelector('.crm-task-form').children].at(-1).textContent;
  const save = () => page.button('Save changes', sheet).closest('form').submit();
  // A colleague writes while the sheet is open. The comment brings the new version of the task: a save after it must not write the old words back.
  run("UPDATE staff_tasks SET notes = 'Call before noon', checklist = ?, updated_at = ? WHERE id = 'Shared'", JSON.stringify([{ text: 'Their step', done: false }]), later(1));
  page.field('New comment', sheet).value = 'I look at it.';
  page.button('Add comment', sheet).closest('form').submit();
  await page.until(() => /Comment added/.test(sheet.textContent), 'the comment');
  await page.settle();
  assert.equal(page.field('Notes', sheet).value, 'Call before noon');
  page.field('Title', sheet).value = 'Shared, my title';
  save();
  await page.until(() => row().title === 'Shared, my title', 'the title');
  await page.settle();
  assert.deepEqual([row().notes, JSON.parse(row().checklist).length], ['Call before noon', 1], 'what the colleague wrote is still there');
  // Refused because of a newer version: theirs comes into the form, mine stays, and the same press works the second time.
  run("UPDATE staff_tasks SET priority = 'high', updated_at = ? WHERE id = 'Shared'", later(2));
  page.field('Title', sheet).value = 'Shared, second title';
  save();
  await page.until(() => /Someone else changed this task/.test(said()), 'the reason');
  await page.settle();
  assert.deepEqual([page.field('Title', sheet).value, rowOf(sheet, 'Priority').value], ['Shared, second title', 'high']);
  assert.doesNotMatch(said(), /Both of you/);
  save();
  await page.until(() => row().title === 'Shared, second title', 'the second press');
  assert.equal(row().priority, 'high');
  await page.settle();
  // Both wrote the notes: mine stays in the box, and the sheet says so before it replaces theirs. Mark done with a comment waits for that as well.
  run("UPDATE staff_tasks SET notes = 'Theirs again', updated_at = ? WHERE id = 'Shared'", later(3));
  page.field('Notes', sheet).value = 'Mine';
  page.field('New comment', sheet).value = 'Done soon.';
  page.button('Mark done', sheet).click();
  await page.until(() => /Both of you changed the notes/.test(said()), 'the warning');
  await page.settle();
  assert.deepEqual([row().notes, row().status, page.field('Notes', sheet).value], ['Theirs again', 'todo', 'Mine']);
  save();
  await page.until(() => row().notes === 'Mine', 'mine after the warning');
  run("DELETE FROM staff_task_comments WHERE task_id = 'Shared'");
  run("DELETE FROM staff_tasks WHERE id = 'Shared'");
});

await section('A comment or a step that was typed and not added yet is not lost: Mark done, Save changes and Create task take it along.', async () => {
  task('Typed', { due: inDublin(8) });
  const page = await openTasks();
  let sheet = await page.openTask('Typed');
  const step = () => sheet.querySelectorAll('input').find((item) => item.getAttribute('aria-label') === 'New checklist item');
  const steps = (title) => JSON.parse(one('SELECT checklist FROM staff_tasks WHERE title = ?', title).checklist).map((item) => item.text);
  step().value = 'Ask for the CV';
  page.button('Save changes', sheet).closest('form').submit();
  await page.until(() => steps('Typed').length, 'the step');
  await page.settle();
  assert.deepEqual([steps('Typed'), step().value], [['Ask for the CV'], '']);
  assert.doesNotMatch(sheet.textContent, /Nothing to save/);
  // A comment that is refused keeps the sheet open, with the text and the reason, and the task is not done yet.
  page.field('New comment', sheet).value = 'Called, no answer.';
  page.refuse = '/api/staff/tasks/Typed/comments';
  page.button('Mark done', sheet).click();
  await page.until(() => /The server is busy/.test(sheet.querySelector('.crm-comments-box').textContent), 'the reason');
  await page.settle();
  assert.equal(page.field('New comment', sheet).value, 'Called, no answer.');
  assert.equal(page.document.querySelector('.d-sheet').hidden, false);
  assert.equal(one("SELECT status FROM staff_tasks WHERE id = 'Typed'").status, 'todo');
  assert.equal(rowOf(sheet, 'Status').value, 'todo');
  page.refuse = '';
  page.button('Mark done', sheet).click();
  page.button('Mark done', sheet).click();
  await page.until(() => page.document.querySelector('.d-sheet').hidden, 'the sheet to close');
  assert.equal(one("SELECT status FROM staff_tasks WHERE id = 'Typed'").status, 'done');
  assert.deepEqual(sql.prepare("SELECT body FROM staff_task_comments WHERE task_id = 'Typed'").all().map((row) => row.body), ['Called, no answer.'], 'once');
  // A new task.
  page.document.getElementById('new-task').click();
  await page.until(() => page.button('Create task'), 'the form');
  sheet = page.document.querySelector('.d-sheet-body');
  page.field('Title', sheet).value = 'With a step';
  step().value = 'First step';
  page.button('Create task', sheet).closest('form').submit();
  await page.until(() => one("SELECT 1 FROM staff_tasks WHERE title = 'With a step'"), 'the new task');
  assert.deepEqual(steps('With a step'), ['First step']);
  run("DELETE FROM staff_task_comments");
  run("DELETE FROM staff_tasks WHERE title IN ('Typed', 'With a step')");
});

await section('A task that is saved late leaves the task that was opened meanwhile alone.', async () => {
  for (const id of ['Slow one', 'Next one']) task(id, { due: inDublin(7) });
  const page = await openTasks();
  const title = () => page.document.getElementById('d-sheet-title').textContent;
  const late = async (method, press) => {
    const sheet = await page.openTask('Slow one');
    const answer = hold(page, method + ' /api/staff/tasks/');
    press(sheet);
    page.button('Close').click();
    await page.openTask('Next one');
    answer();
  };
  await late('PATCH', (sheet) => { page.field('Title', sheet).value = 'Slow one, renamed'; page.button('Save changes', sheet).closest('form').submit(); });
  await page.until(() => one("SELECT title FROM staff_tasks WHERE id = 'Slow one'").title === 'Slow one, renamed', 'the save');
  // While the list is still read again, Refresh does nothing: the old card would be taken for the new one.
  await page.until(() => page.card('Slow one, renamed'), 'the new title on the board');
  await page.settle();
  assert.equal(title(), 'Next one');
  run("UPDATE staff_tasks SET title = 'Slow one' WHERE id = 'Slow one'");
  page.button('Close').click();
  page.document.getElementById('refresh-tasks').click();
  await page.until(() => page.card('Slow one'), 'the old title');
  await late('PATCH', (sheet) => page.button('Mark done', sheet).click());
  await page.until(() => /Done: Slow one\./.test(page.document.getElementById('task-feedback').textContent), 'the words');
  assert.equal(page.document.querySelector('.d-sheet').hidden, false, 'the other task stays open');
  assert.equal(title(), 'Next one');
  page.button('Close').click();
  await late('DELETE', (sheet) => page.button('Delete task', sheet).click());
  await page.until(() => /Task deleted\./.test(page.document.getElementById('task-feedback').textContent), 'the words');
  assert.equal(page.document.querySelector('.d-sheet').hidden, false);
  assert.equal(title(), 'Next one');
  run("DELETE FROM staff_tasks WHERE id IN ('Slow one', 'Next one')");
});

await section('"New project" works also when the tasks did not load at first, and says so when they still do not.', async () => {
  const page = await deskPage();
  page.refuse = '/api/staff/tasks';
  page.document.getElementById('refresh-tasks').click();
  await page.until(() => /The server is busy/.test(page.document.getElementById('task-feedback').textContent), 'the reason');
  page.show('tasks');
  await page.settle();
  page.document.getElementById('new-project').click();
  await page.until(() => /did not load/.test(page.document.getElementById('project-feedback').textContent), 'the reason beside the button');
  page.refuse = '';
  page.document.getElementById('new-project').click();
  await page.until(() => page.button('Create project'), 'the form');
  assert.equal(page.document.getElementById('project-feedback').hidden, true);
});

// ---------- A double click ----------
// Goes through the page first, like every click, with the element that stands under the pointer by then. True when it reaches that element.
const reaches = (page, element, detail, type = 'click') => {
  const event = Object.assign(new Event(type, { cancelable: true }), { detail });
  Object.defineProperty(event, 'target', { value: element });
  page.document.dispatchEvent(event);
  return !event.defaultPrevented;
};
await section('The second half of a double click stays with what was pressed, and does not reach what took its place.', async () => {
  const page = await openTasks();
  const [first, next] = page.document.querySelectorAll('#task-board .crm-card');
  assert.equal(reaches(page, first, 1), true);
  assert.equal(reaches(page, next, 2), false, 'another card that moved under the pointer');
  assert.equal(reaches(page, first, 2), true, 'the same card');
  assert.equal(reaches(page, next, 1), true, 'a new click');
  // The shade behind the sheet that the first click opened: the sheet stays.
  first.click();
  const shade = page.document.querySelector('.d-sheet-scrim');
  assert.equal(reaches(page, first, 1), true);
  assert.equal(reaches(page, shade, 2, 'mousedown'), false, 'the focus stays in the sheet, so Escape closes it');
  assert.equal(reaches(page, shade, 2), false);
  assert.equal(reaches(page, shade, 1), true, 'one click beside the sheet closes it');
  // A window that a button of these tabs opens can cover it, whatever that window is made of.
  const cover = page.kit.el('div', {});
  page.document.body.append(cover);
  assert.equal(reaches(page, first, 1), true);
  assert.equal(reaches(page, cover, 2), false);
  // Other tabs have buttons that are made again while someone presses them quickly, such as Next: those are left alone.
  const [one, again] = ['Next', 'Next'].map((text) => page.kit.el('button', { type: 'button', text }));
  page.document.body.append(one, again);
  assert.equal(reaches(page, one, 1), true);
  assert.equal(reaches(page, again, 2), true);
});

// ---------- The calendar of Tasks ----------
const openCalendar = async (remembered = {}, plus = null) => {
  const page = await deskPage(OWNER, { 'gh-crm-tasks': { view: 'calendar', ...remembered } });
  page.plus = plus;
  page.box = page.document.getElementById('task-calendar');
  page.day = (day) => page.box.querySelectorAll('.crm-cal-day').find((item) => item.querySelector('time').getAttribute('datetime') === day);
  page.entries = (day) => (page.day(day)?.querySelectorAll('.crm-cal-entry') || []);
  page.show('tasks');
  await page.until(() => page.box.querySelector('.crm-cal-day'), 'the calendar');
  await page.settle();
  return page;
};
const atNoon = (days, hour = 12) => inDublin(days) + 'T' + hour + ':00:00.000Z';

await section('The calendar shows what falls on each day, by the clock first, and every entry leads to what it stands for.', async () => {
  const day = inDublin(0);
  run(`INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, duration_min, status, created_at)
    VALUES ('call-noor', '11111111-1111-4111-8111-111111111111', 'Noor Test', 'noor@example.com', ?, 30, 'booked', ?)`, atNoon(0, 14), ago(2));
  const page = await openCalendar({}, ['/api/staff/calendar', {
    interviews: [{ id: 'app-1', startsAt: atNoon(0, 11), company: 'Example Bank', role: 'Analyst', customer: 'Aoife Byrne', candidateId: 'aoife' }],
    followUps: [{ id: 'app-2', dueOn: day, company: 'Sample Cloud', role: 'Support', customer: 'Mei Test' }] }]);
  await page.until(() => page.entries(day).length > 3, 'today');
  assert.equal(page.box.querySelectorAll('.crm-cal-day').length, 7);
  assert.match(page.box.querySelector('.crm-cal-day').textContent, /^Mon \d/, 'a week starts on Monday');
  assert.deepEqual(page.entries(day).map((item) => item.dataset.kind), ['interview', 'booking', 'task', 'follow-up']);
  const [interview, call, todo, follow] = page.entries(day);
  const clock = (value) => new Date(value).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
  assert.equal(interview.textContent, clock(atNoon(0, 11)) + ' Example Bank · AnalystInterview · Aoife Byrne');
  assert.equal(call.textContent, clock(atNoon(0, 14)) + ' Noor TestIntro call · 30 min');
  assert.equal(todo.textContent, 'Today oneYou · to do');
  assert.equal(follow.textContent, 'Sample Cloud · SupportFollow up · Mei Test');
  // A customer's interview opens their window on that role. Without their account in the answer it leads to the pipeline.
  interview.querySelector('button').click();
  assert.deepEqual(page.opened, [{ id: 'aoife', tab: 'jobs', job: 'app-1' }]);
  assert.equal(follow.querySelector('a').getAttribute('href'), '#pipeline');
  todo.querySelector('button').click();
  await page.until(() => page.document.getElementById('d-sheet-title')?.textContent === 'Today one', 'the task');
  page.button('Close').click();
  // A call opens the message it was booked with, whatever the list of messages showed before.
  call.querySelector('button').click();
  assert.equal(location.hash, '#enquiries');
  page.show('messages');
  await page.until(() => page.document.querySelectorAll('#staff-enquiries .crm-msg').length === 1, 'the message');
  assert.equal(page.document.querySelector('#staff-enquiries .crm-msg-toggle').getAttribute('aria-expanded'), 'true');
  assert.match(page.document.getElementById('staff-enquiries').textContent, /Noor Test/);
});

await section('What is overdue says so in the calendar, and one day can be shown alone.', async () => {
  const page = await openCalendar({ span: 'day' });
  assert.equal(page.box.querySelectorAll('.crm-cal-day').length, 1);
  page.button('Previous', page.box).click();
  page.button('Previous', page.box).click();
  const [entry] = await page.until(() => page.entries(inDublin(-2)).length && page.entries(inDublin(-2)), 'two days ago');
  assert.equal(entry.querySelector('button').textContent, 'Late one');
  assert.equal(entry.querySelector('.d-chip').textContent, 'Overdue');
  assert.equal(entry.querySelector('.d-chip').dataset.tone, 'bad');
});

await section('Turning a page of the calendar keeps the button, says the new days, and asks for the same days once.', async () => {
  const page = await openCalendar();
  const title = page.box.querySelector('.crm-cal-title');
  const week = title.textContent;
  assert.match(week, /^\d{1,2}( [A-Z][a-z]+)?( \d{4})? to \d{1,2} [A-Z][a-z]+ \d{4}$/);
  assert.equal(title.getAttribute('role'), 'status');
  page.asked();
  const next = page.button('Next', page.box);
  next.focus();
  next.click();
  await page.settle();
  assert.notEqual(title.textContent, week);
  assert.ok(page.button('Next', page.box) === next && page.document.activeElement === next, 'the same button, still with the focus');
  assert.deepEqual(page.asked(), ['/api/staff/calendar']);
  page.button('Previous', page.box).click();
  await page.settle();
  assert.equal(title.textContent, week);
  assert.deepEqual(page.asked(), [], 'these days were read a moment ago');
  // A month has a column for each weekday, and is remembered on this device.
  page.field('Period', page.box).choose('month');
  await page.settle();
  const today = inDublin(0);
  assert.equal(title.textContent, new Date(today + 'T12:00:00Z').toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' }));
  const [year, month] = today.split('-').map(Number);
  assert.equal(page.box.querySelectorAll('.crm-cal-day').length, new Date(Date.UTC(year, month, 0)).getUTCDate());
  assert.equal(page.box.querySelectorAll('.crm-cal-blank').length, (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7);
  assert.equal(JSON.parse(localStorage.getItem('gh-crm-tasks')).span, 'month');
});

await section('When calls and interviews do not load, the calendar says so and keeps the tasks.', async () => {
  const page = await deskPage(OWNER, { 'gh-crm-tasks': { view: 'calendar' } });
  page.refuse = '/api/staff/calendar';
  page.show('tasks');
  const box = page.document.getElementById('task-calendar');
  await page.until(() => /Calls and interviews could not load\. The server is busy/.test(box.textContent), 'the reason');
  assert.ok(box.querySelectorAll('.crm-cal-entry').some((item) => item.textContent.includes('Today one')));
});

// ---------- The person sheet and the leads board (staff-crm.js) ----------
const openPersonSheet = async (email) => {
  const page = await deskPage();
  page.show('messages');
  page.document.dispatchEvent(Object.assign(new Event('gh:open-person'), { detail: { email } }));
  await page.until(() => page.document.querySelector('.d-sheet-body')?.querySelector('.s-facts'), 'the person');
  page.sheet = page.document.querySelector('.d-sheet-body');
  return page;
};
await section('The person sheet has the way to the customer, and says first when someone asked for no contact.', async () => {
  const page = await openPersonSheet('aoife@example.com');
  await page.until(() => !page.sheet.querySelector('.crm-customer').hidden, 'the customer line');
  page.button('Jobs applied', page.sheet).click();
  assert.deepEqual(page.opened, [{ id: 'aoife', email: 'aoife@example.com', tab: 'jobs' }]);
  const stop = await openPersonSheet('stop@example.com');
  assert.ok(stop.sheet.textContent.startsWith('Do not contact. Asked by phone'), stop.sheet.textContent.slice(0, 60));
  assert.equal(stop.sheet.querySelector('.crm-why').classList.contains('is-stop'), true);
  await stop.settle();
  assert.equal(stop.sheet.querySelector('.crm-customer').hidden, true, 'no customer, no line');
});

await section('The name of who wrote stands once in an opened website message, in its heading.', async () => {
  const page = await deskPage();
  page.show('messages');
  page.go('#enquiries');
  const row = await page.until(() => page.document.querySelectorAll('#staff-enquiries .crm-msg').find((item) => item.textContent.includes('Pat Test')), 'the message');
  const facts = (box) => box.querySelectorAll('.s-facts dt').map((item) => item.textContent);
  assert.ok(facts(row).includes('Email') && !facts(row).includes('Name'), facts(row).join());
  page.go('#unified-inbox');
  const pane = await openInAll(page, 'Do you help with cover letters?');
  assert.equal(pane.querySelector('h3').textContent, 'Pat Test');
  assert.ok(facts(pane).includes('Email') && !facts(pane).includes('Name'), facts(pane).join());
});

await section('"Show their messages" shows them all, whatever dates the list was on.', async () => {
  run("INSERT INTO public_enquiries (id, customer_name, reply_email, message, created_at) VALUES ('55555555-5555-4555-8555-555555555555', 'Old Test', 'old@example.com', 'From long ago', ?)", ago(24 * 40));
  const page = await deskPage(OWNER, { 'gh-crm-dates:messages': { choice: 'today' } });
  page.show('messages');
  page.document.dispatchEvent(Object.assign(new Event('gh:open-person'), { detail: { email: 'old@example.com' } }));
  await page.until(() => page.button('Show their messages'), 'the person');
  page.button('Show their messages').click();
  await page.until(() => page.document.querySelectorAll('#staff-enquiries .crm-msg').length === 1, 'their message');
  assert.match(page.document.getElementById('staff-enquiries').textContent, /Old Test/);
});

await section('A lead says when its call is in as few words as it needs.', async () => {
  run("INSERT INTO public_enquiries (id, customer_name, reply_email, message, created_at) VALUES ('33333333-3333-4333-8333-333333333333', 'Lena Test', 'lena@example.com', 'Intro call', ?)", ago(4));
  run(`INSERT INTO funnel_leads (id, enquiry_id, name, email, country, visa_type, target_role, blocker, recommended_service, score, consent_version, created_at, updated_at)
    VALUES ('lead-lena', '33333333-3333-4333-8333-333333333333', 'Lena Test', 'lena@example.com', 'IE', 'Stamp 1G', 'Analyst', 'other', 'cv', 50, 'v1', ?1, ?1)`, ago(4));
  const page = await deskPage();
  page.show('growth');
  await page.until(() => page.document.querySelectorAll('#lead-board .crm-card').length, 'the board');
  const card = page.document.querySelectorAll('#lead-board .crm-card').find((item) => item.textContent.includes('Lena Test'));
  assert.match(card.querySelector('.crm-meta').textContent, /^Fit check 50\/100 · (\d\d:\d\d|\d{1,2} \w+)$/, 'the same words as a CV check');
});

await section('The next step of a lead is a line of words, red only when it is late; a call fits on one line.', async () => {
  const page = await deskPage();
  page.plus = ['/api/staff/leads', { nextOffset: null, leads: [
    { id: 'l-step', name: 'Step Test', email: 'step@example.com', status: 'contacted', source: 'fit-check', score: 40, createdAt: ago(50), nextTask: { title: 'Send the quote', dueOn: inDublin(3) } },
    { id: 'l-late', name: 'Late Test', email: 'late@example.com', status: 'contacted', source: 'fit-check', score: 40, createdAt: ago(50), nextTask: { title: 'Call back', dueOn: inDublin(-3) } },
    { id: 'l-call', name: 'Call Test', email: 'call@example.com', status: 'call_booked', source: 'cv-check', cvScore: 73, createdAt: ago(50), callAt: atNoon(2) }] }];
  page.show('growth');
  await page.until(() => page.document.querySelectorAll('#lead-board .crm-card').length === 3, 'the board');
  const card = (name) => page.document.querySelectorAll('#lead-board .crm-card').find((item) => item.querySelector('h4').textContent === name);
  const chips = (name) => card(name).querySelectorAll('.d-chip').map((item) => [item.textContent, item.dataset.tone]);
  assert.match(card('Step Test').textContent, /Next: Send the quote, \d{1,2} \w{3}/);
  assert.deepEqual(chips('Step Test'), []);
  assert.match(card('Late Test').textContent, /Next: Call back/);
  assert.match(chips('Late Test')[0][0], /^Overdue, \d{1,2} \w{3}/);
  assert.equal(chips('Late Test')[0][1], 'bad');
  assert.match(chips('Call Test')[0][0], /^Call \d{1,2} \w{3,4}(?: \d{4})?, \d\d:\d\d$/); // a day in another year has its year
  // The keyboard stays on the card that was moved, in its new column.
  page.plus = null;
  card('Step Test').focus();
  card('Step Test').click();
  page.refuse = '/api/staff/leads/l-step'; // what the server says to an invented lead is not the point here
  page.button('Move to Closed').click();
  assert.ok(page.document.activeElement === card('Step Test'), 'the focus is on the card');
});

await section('A lead who has an account is one press from their customer window.', async () => {
  run("INSERT INTO public_enquiries (id, customer_name, reply_email, message, created_at) VALUES ('44444444-4444-4444-8444-444444444444', 'Aoife Lead', 'aoife@example.com', 'Fit check', ?)", ago(9));
  run(`INSERT INTO funnel_leads (id, enquiry_id, name, email, country, visa_type, target_role, blocker, recommended_service, score, status, consent_version, created_at, updated_at)
    VALUES ('lead-aoife', '44444444-4444-4444-8444-444444444444', 'Aoife Lead', 'aoife@example.com', 'IE', 'Stamp 1G', 'Analyst', 'other', 'cv', 70, 'converted', 'v1', ?1, ?1)`, ago(9));
  const page = await deskPage();
  page.show('growth');
  await page.until(() => page.document.querySelectorAll('#lead-board .crm-card').length, 'the board');
  page.document.querySelectorAll('#lead-board .crm-card').find((item) => item.textContent.includes('Aoife Lead')).click();
  const sheet = page.document.querySelector('.d-sheet-body');
  await page.until(() => sheet.querySelector('.crm-customer') && !sheet.querySelector('.crm-customer').hidden, 'the customer line');
  page.button('Open customer', sheet).click();
  assert.deepEqual(page.opened, [{ id: 'aoife', email: 'aoife@example.com', tab: 'overview' }]);
});

await section('A lead who asked for no contact says so first, where people read the number to call.', async () => {
  run("INSERT INTO public_enquiries (id, customer_name, reply_email, message, created_at) VALUES ('66666666-6666-4666-8666-666666666666', 'Stop Lead', 'stop@example.com', 'Fit check', ?)", ago(9));
  run(`INSERT INTO funnel_leads (id, enquiry_id, name, email, country, visa_type, target_role, blocker, recommended_service, score, status, consent_version, created_at, updated_at)
    VALUES ('lead-stop', '66666666-6666-4666-8666-666666666666', 'Stop Lead', 'stop@example.com', 'IE', 'Stamp 1G', 'Analyst', 'other', 'cv', 70, 'new', 'v1', ?1, ?1)`, ago(9));
  const page = await deskPage();
  page.show('growth');
  const open = async (name) => {
    await page.until(() => page.document.querySelectorAll('#lead-board .crm-card').length, 'the board');
    page.document.querySelectorAll('#lead-board .crm-card').find((item) => item.textContent.includes(name)).click();
    return page.document.querySelector('.d-sheet-body');
  };
  const sheet = await open('Stop Lead');
  await page.until(() => sheet.querySelector('.is-stop'), 'the red line');
  assert.match(sheet.textContent, /^Do not contact\. Asked by phone/);
  page.button('Close').click();
  const other = await open('Lena Test');
  await page.settle();
  assert.equal(other.querySelector('.is-stop'), null);
  assert.match(other.textContent, /^Email/);
});

await section('"Mark quote sent" is one request for each press, also for two quick ones.', async () => {
  const page = await deskPage();
  page.show('growth');
  await page.until(() => page.document.querySelectorAll('#lead-board .crm-card').length, 'the board');
  page.document.querySelectorAll('#lead-board .crm-card').find((item) => item.textContent.includes('Lena Test')).click();
  const quote = page.button('Mark quote sent');
  quote.click();
  quote.click();
  await page.until(() => /Quote recorded for Lena Test\./.test(page.document.getElementById('lead-feedback').textContent), 'the confirmation');
  assert.equal(page.requests.filter((line) => /^POST .*\/quote/.test(line)).length, 1);
  assert.ok(one("SELECT quote_sent_at AS at FROM funnel_leads WHERE id = 'lead-lena'").at);
});

await section('A quote that is recorded late leaves the lead that was opened meanwhile alone.', async () => {
  run("UPDATE funnel_leads SET quote_sent_at = NULL WHERE id = 'lead-lena'");
  const page = await deskPage();
  page.show('growth');
  const open = (name) => page.document.querySelectorAll('#lead-board .crm-card').find((item) => item.textContent.includes(name)).click();
  await page.until(() => page.document.querySelectorAll('#lead-board .crm-card').length, 'the board');
  open('Lena Test');
  const answer = hold(page, 'POST /api/staff/leads/lead-lena/quote');
  page.button('Mark quote sent').click();
  page.button('Close').click();
  open('Aoife Lead');
  answer();
  await page.until(() => /Quote recorded for Lena Test\./.test(page.document.getElementById('lead-feedback').textContent), 'the confirmation');
  assert.equal(page.document.querySelector('.d-sheet').hidden, false);
  assert.equal(page.document.getElementById('d-sheet-title').textContent, 'Aoife Lead');
});

// ---------- The keyboard in a list that is read again ----------
await section('Refresh keeps the keyboard focus, and older messages go on with the first one that is new.', async () => {
  const page = await deskPage();
  const refreshed = async (view, find) => {
    page.show(view);
    await page.settle();
    await page.settle();
    const pressed = await page.until(() => { const found = find(); return found && !found.disabled && found; }, view);
    pressed.focus();
    pressed.click();
    await page.until(() => !pressed.disabled, view + ' to be read again');
    await page.settle();
    assert.ok(page.document.activeElement === pressed, view + ' keeps the focus on Refresh');
  };
  const byId = (id) => () => page.document.getElementById(id);
  await refreshed('messages', byId('refresh-enquiries'));
  await refreshed('messages', byId('refresh-support'));
  await refreshed('messages', byId('refresh-drafts'));
  await refreshed('messages', () => page.button('Refresh', page.document.getElementById('unified-inbox')));
  await refreshed('tasks', byId('refresh-tasks'));
  await refreshed('growth', byId('refresh-leads'));
  await refreshed('growth', byId('refresh-channels'));
  page.go('#hiring-contacts?view=roles');
  await refreshed('hiring-contacts', () => page.button('Refresh', page.document.getElementById('hc-root')));
  await refreshed('whatsapp', byId('wa-refresh'));
  // Older ones: the button goes when there are no more, so the first new message has the focus.
  for (const [path, items, list, name, row] of [
    ['/api/staff/contact', 'enquiries', 'staff-enquiries', 'enquiries', { id: '77777777-7777-4777-8777-777777777777', name: 'Earlier Test', email: 'earlier@example.com', message: 'From before', createdAt: ago(900), status: 'new' }],
    ['/api/staff/support', 'messages', 'staff-support', 'support', { id: 'earlier', candidateId: 'aoife', email: 'aoife@example.com', message: 'From before', createdAt: ago(900) }]]) {
    const older = await deskPage();
    older.show('messages');
    await older.settle();
    older.plus = [path, { next: { before: ago(800), after: '88888888-8888-4888-8888-888888888888' } }];
    older.document.getElementById('refresh-' + name).click();
    const button = await older.until(() => { const found = older.document.getElementById('more-' + name); return !found.hidden && !found.disabled && found; }, name);
    older.plus = [path, { next: null, [items]: [row] }];
    button.focus();
    button.click();
    await older.until(() => button.hidden && !button.disabled, 'the older ones');
    const fresh = older.document.getElementById(list).children.find((item) => item.textContent.includes('From before'));
    assert.ok(fresh.contains(older.document.activeElement), 'the focus is on the first new row of ' + list);
  }
});

assert.deepEqual(failed, [], failed.length + ' sections failed');
console.log('desk screens: support answers say what Send does and what happened, a refused reply keeps its text, a tab asks when it is opened');
