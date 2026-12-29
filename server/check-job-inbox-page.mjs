import assert from 'node:assert/strict';
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { gmailFinds } from '../scripts/gmail-search.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';

// The job inbox (Operations > Messages, dist/staff-mail.js) in a real Chrome at 1280 and at 390: the list beside the open email, the whole email out of the customer's Gmail, an answer, the
// kinds, the search, the way from a customer to their emails, and the keyboard. What the server does is in check-employer-mail.mjs. Google is played here. PICTURES=<folder> keeps a picture
// of each screen. Synthetic people, employers and emails only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    if (args.length > 100) throw new Error('too many SQL variables');
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { calls += 1; return this.read().results[0] || null; }
  all() { calls += 1; return this.read(); }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, MAIL: { async send() { return { messageId: 'm' }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40), GRADHARBOUR_CONTACT_KEY: 'c'.repeat(40), GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret' };
const bundle = new URL('../dist/server/index.js', import.meta.url), probe = new URL('../dist/server/_job-inbox-page-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(', 'export const inside = { encrypt: jobEncrypt };\nexport default createWorker('));
const { default: worker, inside } = await import(probe.href);
await unlink(probe);

// ---------- Gmail, as it answers ----------
const boxes = new Map(), opened = [], real = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input?.url || input));
  if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'access-' + new URLSearchParams(String(init.body)).get('refresh_token').slice(8) });
  if (url.hostname !== 'gmail.googleapis.com') return real(input, init);
  const box = boxes.get(init.headers.authorization.slice('Bearer access-'.length)) || [], path = url.pathname.split('/users/me/')[1];
  if (path === 'messages') return Response.json({ messages: box.filter((mail) => gmailFinds(url.searchParams.get('q'), mail)).map(({ id }) => ({ id, threadId: id })) });
  const mail = box.find(({ id }) => path === 'messages/' + id);
  if (!mail) return Response.json({}, { status: 404 });
  const { text, ...message } = mail;
  if (url.searchParams.get('format') !== 'full') return Response.json({ ...message, payload: { headers: message.payload.headers } });
  opened.push(mail.id);
  return Response.json(message);
};

// ---------- People, applications and emails ----------
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const people = { owner: person('owner') };
const write = (query, ...args) => sql.prepare(query).run(...args), one = (query, ...args) => sql.prepare(query).get(...args);
const iso = (days) => new Date(Date.now() + days * 86400000).toISOString();
let ip = 10;
async function call(path, { data, method = data ? 'POST' : 'GET', headers = people.owner } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const answer = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(answer).slice(0, 300));
  return answer;
}
for (const [id, name] of [['aoife', 'Aoife Byrne'], ['karan', 'Karan Shah'], ['lena', 'Lena Vogel'], ['maya', 'Maya Quinn']]) {
  await call('/api/account', { method: 'POST', headers: person(id) });
  write("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', 'MSc', 'Data Analyst', 'SQL', 'Full time', ?)", id, name, iso(-30));
  write("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, '', '{}', ?)", id, iso(-20));
  write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`,
    's-' + id, id, iso(-20).slice(0, 10), iso(60).slice(0, 10), iso(-20), iso(-20));
  write('INSERT INTO customer_addresses (candidate_id, jobs_email, jobs_at) VALUES (?, ?, ?)', id, id + '.jobs@gmail.com', iso(-20));
  if (id !== 'maya') write('INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at, can_send) VALUES (?, ?, ?, ?, 0)', id, id + '.jobs@gmail.com', await inside.encrypt(env, id, id + '.jobs@gmail.com', 'refresh-' + id), iso(-15));
}
let count = 0;
const ids = {};
function email(key, customer, company, title, subject, html, { state = 'ask', answer = null, why = 'unclear', label = 'other', said = '', hours = 1, more = [], file = '' } = {}) {
  const n = ++count, id = String(n).padStart(32, '0'), host = company.toLowerCase().replace(/[^a-z]/g, '') + '.example', at = iso(-hours / 24), app = 'a-r' + n;
  write(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?1, ?2, ?3, ?4, 'Dublin', ?5, '', 'approved', ?6, ?6)`, 'r' + n, customer, company, title, `https://careers.${host}/${n}`, iso(-9));
  write("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, ?2, 'applied', ?3, ?3)", 'r' + n, customer, iso(-8));
  write("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES (?1, ?2, 'submitted', '', '', ?3, ?3, ?4)", app, 'r' + n, iso(-8), iso(-8).slice(0, 10));
  write(`INSERT INTO employer_mails (id, candidate_id, message_id, application_id, choices_json, sender, subject, received_at, said, label, why, state, answer, decided_by, decided_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?8)`,
    id, customer, 'gmail-' + key, app, JSON.stringify([app, ...more]), 'talent@' + host, subject, at, said, label, why, state, answer, answer && 'agent:applydesk', answer && at);
  const text = html.replace(/<[^>]+>/g, ' ');
  boxes.set(customer, [...(boxes.get(customer) || []), { id: 'gmail-' + key, threadId: key, internalDate: String(Date.parse(at)), labelIds: ['INBOX'], snippet: text.slice(0, 100), text, payload: { mimeType: 'multipart/mixed', filename: '',
    headers: [{ name: 'From', value: `${company} Talent <talent@${host}>` }, { name: 'Subject', value: subject }, { name: 'Message-ID', value: `<${key}@${host}>` }, { name: 'Authentication-Results', value: `mx.google.com; dmarc=${why === 'sender' ? 'fail' : 'pass'} header.from=${host}` }],
    parts: [{ mimeType: 'text/html', filename: '', body: { data: Buffer.from(html).toString('base64url') } }, ...(file ? [{ mimeType: 'application/pdf', filename: file, body: { attachmentId: 'x', size: 900 } }] : [])] } }]);
  ids[key] = id;
}
email('move', 'aoife', 'Northwind', 'Data Analyst', 'About your application', `<p>Dear Aoife,</p><p>Thank you for the time you took to apply for the Data Analyst role at Northwind.</p><p>We decided to go on with other people for this position. Your background in reporting stood out, and we would like to keep your details for a role that opens in spring.</p>
  <p>You can read more about our teams here: <a href="https://careers.northwind.example/teams?src=mail&amp;id=88">Our teams</a></p><p>Your one-time code is 482913.</p><p>Kind regards,<br>Sarah<br>Northwind Talent Team</p>`, { why: 'unclear', label: 'rejection', said: 'We decided to go on with other people for this position.', hours: 2, file: 'Teams at Northwind.pdf' });
email('doubt', 'karan', 'Contoso', 'Cloud Support Engineer', 'Next step in your application', '<p>Hello Karan,</p><p>Please confirm your details here: <a href="https://login.elsewhere.example/verify?x=1">Confirm</a></p>', { why: 'sender', label: 'action', said: 'Please confirm your details here.', hours: 5 });
email('talk', 'lena', 'Fabrikam', 'Marketing Assistant', 'Invitation to an interview', '<p>Hi Lena,</p><p>We would like to invite you to an interview for the Marketing Assistant role.</p>', { state: 'done', answer: 'interview', label: 'interview', said: 'We would like to invite you to an interview.', hours: 7 });
email('test', 'karan', 'Tailspin', 'Junior DevOps Engineer', 'Your online assessment', '<p>Hi Karan,</p><p>Please complete the online assessment by Friday.</p>', { state: 'done', answer: 'test', label: 'assessment', said: 'Please complete the online assessment by Friday.', hours: 26 });
email('offer', 'aoife', 'Litware', 'Reporting Analyst', 'Your offer', '<p>Hi Aoife,</p><p>We are delighted to offer you the position of Reporting Analyst.</p>', { state: 'done', answer: 'offer', label: 'offer', said: 'We are delighted to offer you the position.', hours: 30 });
email('no', 'lena', 'Proseware', 'Content Editor', 'Your application', '<p>Unfortunately, you have not been selected.</p>', { state: 'done', answer: 'no', label: 'rejection', said: 'Unfortunately, you have not been selected.', hours: 50 });
for (let n = 0; n < 40; n += 1) email('old' + n, 'lena', 'Adatum ' + String.fromCharCode(65 + n % 26), 'Office Assistant', 'We received your application', '<p>Thank you for applying.</p>', { state: 'done', answer: 'receipt', label: 'acknowledgement', said: 'Thank you for applying.', hours: 60 + n });
for (const id of ['aoife', 'karan', 'lena']) write("INSERT INTO automation_state (key, value, updated_at) VALUES ('applydesk-mail:' || ?1, ?2, ?2)", id, iso(0)); // read a moment ago

const browser = await openBrowser('job inbox', { worker, env, people });
if (!browser) { console.log('Skipped the screens of the job inbox: no Chrome on this computer.'); process.exit(0); }
const picture = async (page, name) => { if (process.env.PICTURES) await writeFile(process.env.PICTURES + '/' + name + '.png', Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const LIST = '#employer-emails-list', OPEN = '#employer-emails-open', words = (css) => `document.querySelector(${JSON.stringify(css)}).innerText`;
const rows = (page) => page.run(`[...document.querySelectorAll('${LIST} button')].map((row) => row.querySelector('strong').textContent)`);
const seen = (page, css) => page.run(`Boolean(document.querySelector('${css}')?.checkVisibility())`);
const fits = async (page, what) => {
  assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, what + ': the page scrolls sideways');
  assert.deepEqual(await page.run(`[...document.querySelectorAll('#employer-emails :is(p, li, button, input, h2, h3, select)')].filter((node) => node.checkVisibility() && !node.closest('.em-boxes')).filter((node) => { const at = node.getBoundingClientRect(); return at.right > innerWidth + 1 || at.left < -1; }).map((node) => node.textContent.slice(0, 40))`), [], what);
};
try {
  for (const [size, shape] of Object.entries({ desk: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    const phone = size === 'phone', page = await browser.open('owner', '/staff#employer-emails', shape);
    // ---------- 1. What waits stands first ----------
    await page.until(`document.querySelectorAll('${LIST} button').length === 2`, 'the emails that wait');
    assert.deepEqual(await rows(page), ['Northwind', 'Contoso']);
    assert.match(await page.run(words('#employer-emails-box')), /Needs an answer\s*2\s*All\s*Interviews\s*Offers\s*Tests/);
    assert.equal(await seen(page, OPEN), !phone);
    await page.quiet();
    await fits(page, size + ', the list'); await picture(page, size + '-1-list');
    if (phone) await page.sideways(async (side) => { await fits(page, side + ', the list'); await picture(page, side + '-1-list'); });
    // ---------- 2. The whole email ----------
    const before = opened.length;
    await page.click(LIST + ' button', 'Northwind');
    await page.until(`document.querySelector('${OPEN} .em-text')?.innerText.includes('Kind regards')`, 'the whole email');
    assert.deepEqual(opened.slice(before), ['gmail-move'], 'asked for at Gmail once');
    const text = await page.run(words(OPEN));
    assert.match(text, /Northwind, Data Analyst/); assert.match(text, /Aoife Byrne/); assert.match(text, /keep your details for a role that opens in spring/); assert.match(text, /one-time code \[code hidden\]/); assert.match(text, /Teams at Northwind\.pdf/);
    assert.ok(!text.includes('482913'));
    assert.deepEqual(await page.run(`[...document.querySelectorAll('${OPEN} .em-text a')].map((link) => [link.textContent, link.href, link.target, link.rel])`), [['careers.northwind.example', 'https://careers.northwind.example/teams?src=mail&id=88', '_blank', 'noopener noreferrer']]);
    assert.deepEqual([await seen(page, LIST), await seen(page, '#employer-emails-find')], phone ? [false, false] : [true, true], 'on a phone the email takes the place of the list');
    assert.equal(await page.run('document.activeElement.tagName'), 'H3', 'the keyboard is at the email');
    await page.quiet();
    await fits(page, size + ', the email'); await picture(page, size + '-2-email');
    if (phone) await page.sideways(async (side) => { await fits(page, side + ', the email'); await picture(page, side + '-2-email'); });
    // The way to the same email at Gmail stands beside the answers.
    assert.match(await page.run(`document.querySelector('${OPEN} a[href^="https://mail.google.com/"]').href`), /\?authuser=aoife\.jobs%40gmail\.com#all\/./);
    await page.run(`document.querySelector('${OPEN} a[href^="https://mail.google.com/"]').scrollIntoView({ block: 'center' })`); await page.quiet(); await picture(page, size + '-2-answers');
    // ---------- 3. One press answers it ----------
    if (!phone) {
      await page.click(OPEN + ' .em-answers button', 'No');
      await page.until(`document.querySelector('${OPEN}').innerText.includes('The role is closed.')`, 'the answer');
      assert.equal(one("SELECT status FROM applications WHERE id = 'a-r1'").status, 'rejected');
      assert.match(await page.run(words(OPEN + ' .em-text')), /Kind regards/, 'the whole email stays');
      assert.equal(opened.length, before + 1, 'and is not asked for again');
      await page.until(`document.querySelector('#employer-emails-box .crm-col-count').textContent === '1'`, 'the number');
      assert.match(await page.run(`document.querySelector('${LIST} [aria-current="true"]').innerText`), /No/);
      await page.click(OPEN + ' button', 'This was wrong');
      await page.until(`document.querySelector('${OPEN}').innerText.includes('took it back')`, 'the way back');
      write("UPDATE employer_mails SET state = 'ask', answer = NULL, act = NULL WHERE message_id = 'gmail-move'"); // for the phone, and the next screens
    }
    // ---------- 4. Escape, or Back, leads to the list ----------
    if (phone) await page.click(OPEN + ' .crm-back', 'Back to the emails'); else { await page.run(`document.querySelector('${OPEN} h3').focus()`); await page.press('Escape'); }
    await page.until(`document.querySelector('${LIST}').checkVisibility() && !document.querySelector('${OPEN} .em-card')`, 'the list again');
    assert.match(await page.run('document.activeElement.innerText'), /Northwind/, 'at the email it came from');
    // ---------- 5. Nobody proved who sent it: no link ----------
    await page.click(LIST + ' button', 'Contoso');
    await page.until(`document.querySelector('${OPEN} .em-text')?.innerText.includes('Hello Karan')`, 'the other email');
    assert.equal(await page.run(`document.querySelectorAll('${OPEN} .em-text a').length`), 0);
    assert.match(await page.run(words(OPEN)), /Its links cannot be pressed here, because nobody proved who sent it\./);
    if (phone) await page.click(OPEN + ' .crm-back', 'Back to the emails');
    // ---------- 6. The kinds, the older ones and the search ----------
    await page.click('#employer-emails-box button', 'Interviews');
    await page.until(`document.querySelectorAll('${LIST} button').length === 1`, 'the interviews');
    assert.deepEqual(await rows(page), ['Fabrikam']);
    await page.click('#employer-emails-box button', 'All');
    await page.until(`document.querySelectorAll('${LIST} button').length === 40`, 'all of them');
    await page.quiet(); await fits(page, size + ', all'); await picture(page, size + '-3-all');
    await page.click('#employer-emails-more');
    await page.until(`document.querySelectorAll('${LIST} button').length === 46`, 'the older ones');
    assert.equal(await seen(page, '#employer-emails-more'), false);
    await page.type('#employer-emails-find', 'karan');
    await page.until(`document.querySelectorAll('${LIST} button').length === 2`, 'what was looked for');
    assert.deepEqual(await rows(page), ['Contoso', 'Tailspin']);
    await page.click('#refresh-employer-emails');
    await page.until(`!document.querySelector('#refresh-employer-emails').disabled`, 'Refresh'); await page.quiet();
    assert.ok(page.requests.includes('POST /api/staff/employer-emails/read'), 'Refresh reads the mailboxes');
    assert.deepEqual(await rows(page), ['Contoso', 'Tailspin'], 'and what was looked for stays');
    // ---------- 7. From a customer to their emails ----------
    await page.run("location.hash = '#customers?customer=aoife&tab=account'");
    await page.until("sight('.cd-ws a', 'Open mailbox')", 'the way to the emails');
    await page.run("document.querySelector('.cd-ws a[href^=\"#employer-emails\"]').scrollIntoView({ block: 'center' })"); await page.quiet(); await picture(page, size + '-4-customer');
    assert.deepEqual(await page.run("[...document.querySelectorAll('.cd-ws .button.primary')].filter((node) => node.checkVisibility() && node.textContent === 'Use forwarding').length"), 0, 'a Gmail that is connected needs no forwarding');
    await page.click('.cd-ws a', 'Open mailbox');
    await page.until(`document.querySelector('#employer-emails-only').checkVisibility() && document.querySelectorAll('${LIST} button').length === 2`, 'only this customer');
    assert.match(await page.run(words('#employer-emails-only')), /^Only the emails of Aoife Byrne\. /);
    assert.equal(await page.run("Boolean(document.querySelector('.cd-ws')?.open)"), false, 'the window is closed');
    assert.equal(await page.run("document.querySelector('#employer-emails-only a').href"), 'https://mail.google.com/mail/?authuser=aoife.jobs%40gmail.com#inbox');
    await page.click('#employer-emails-only button', 'Show everybody');
    await page.until(`document.querySelectorAll('${LIST} button').length === 40`, 'everybody again');
    // A customer who is not connected: the email with the button goes by itself, and no steps for Cloudflare.
    await page.run("location.hash = '#customers?customer=maya&tab=account'");
    await page.until("sight('.cd-ws p', 'The connect email goes out by itself')", 'the customer who is not connected');
    assert.equal(await page.run("document.querySelector('.cd-ws').innerText.includes('Cloudflare')"), false);
    await page.run("sight('.cd-ws p', 'The connect email goes out by itself').scrollIntoView({ block: 'center' })"); await page.quiet(); await picture(page, size + '-5-not-connected');
    assert.deepEqual(page.problems, [], size);
    console.log('Passed at ' + shape.width + '.');
  }
} finally { await browser.close(); }
console.log('Passed: the job inbox in a real browser, wide and on a phone.');
