import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// The customer's two addresses and the job mailbox that is read in the cloud (job-inbox.mjs, mailbox-helper.mjs). 1 the two addresses; 2 proving the personal one, and that
// only reports go there; 3 whose mail it is and who wrote it; 4 what a mail does; 5 Google's question; 6 the helper; 7 what the team sees and may; 8 silence; 9 deletion.
// Synthetic people, employers and emails only.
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
const sent = [];
let refuse = false, refuseCopies = false;
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, MAIL: { async send(message) { if (refuse || (refuseCopies && message.cc)) throw new Error('down'); sent.push(message); return { messageId: 'm' }; } },
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40), GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const bundle = new URL('../dist/server/index.js', import.meta.url), probe = new URL('../dist/server/_job-inbox-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(', `export const inside = { silent: mailboxSilent, weekly: deliverWeekly, bridge: crmBridgeWeekly, checklist: detailsChecklist, retention: retentionRun };
export default createWorker(`));
const { default: worker, inside } = await import(probe.href);
await unlink(probe);
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, mate, bookings, aoife, bob, cara] = ['owner', 'mate', 'bookings', 'aoife', 'bob', 'cara'].map(person);
let ip = 10;
async function call(path, { data, method = data ? 'POST' : 'GET', headers = owner, raw = null } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...(headers.Authorization || headers.plain ? {} : { origin }), ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: raw ?? (data ? JSON.stringify(data) : undefined) }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
}
const write = (query, ...args) => sql.prepare(query).run(...args), list = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row })), one = (query, ...args) => list(query, ...args)[0];
const iso = (days) => new Date(Date.now() + days * 86400000).toISOString();
const day = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
let count = 0;
// One application, sent some days ago. The employer has a site of its own unless host says otherwise.
function role(company, { customer = 'aoife', title = 'Data Analyst', days = 5, host = company.toLowerCase().replace(/[^a-z0-9]/g, '') + '.example', location = 'Dublin', status = 'submitted', follow = day(2) } = {}) {
  const id = 'r' + ++count;
  write(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, '', 'approved', ?, ?)`, id, customer, company, title, location, 'https://careers.' + host + '/' + id, iso(-days - 1), iso(-days - 1));
  write("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, ?, 'applied', ?, ?)", id, customer, iso(-days), iso(-days));
  write("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, follow_up_on) VALUES (?, ?, 'submitted', '', '', ?, ?, ?, ?)", 'a-' + id, id, iso(-days), iso(-days), day(-days), follow);
  if (status !== 'submitted') write('UPDATE applications SET status = ? WHERE id = ?', status, 'a-' + id);
  return id;
}
for (const headers of [aoife, bob, cara]) await call('/api/account', { method: 'POST', headers });
for (const [email, access] of [['mate@example.com', 'admin'], ['bookings@example.com', 'bookings']]) await call('/api/staff/access', { method: 'PUT', data: { email, role: access, enabled: true } });
write("UPDATE candidates SET lead_email = 'mate@example.com' WHERE id = 'aoife'");
const stands = (id) => { const row = one('SELECT a.status, q.state AS queue FROM applications a JOIN applydesk_queue q ON q.match_id = a.match_id WHERE a.match_id = ?', id); return [row.status, row.queue]; };
const kept = () => list('SELECT candidate_id AS customer, sender, answer, state, why FROM employer_mails ORDER BY rowid');
const actions = (id) => list('SELECT action FROM staff_activity WHERE candidate_id = ? ORDER BY id', id).map((row) => row.action);
const said = (answer) => answer.error;

// ---------- 1. The two addresses ----------
const mine = (headers, data, status) => call('/api/me/addresses', { headers, ...(data ? { method: 'PUT', data } : {}) }, status);
assert.deepEqual(await mine(aoife), { jobsEmail: '', personalEmail: '', personalConfirmed: false, personalWaits: false });
assert.equal((await mine(aoife, { jobsEmail: ' Aoife.Jobs@Gmail.com ' })).jobsEmail, 'aoife.jobs@gmail.com');
for (const [address, words] of [['aoife@example.com', /You log in with this address/], ['bob@example.com', /can not be used/], ['mate@example.com', /can not be used/], ['x@gradharbour.com', /can not be used/], ['nothing', /full email address/]]) {
  assert.match(said(await mine(aoife, { jobsEmail: address }, 422)), words, address);
}
assert.ok(!/customer|team|belongs/.test(said(await mine(aoife, { jobsEmail: 'bob@example.com' }, 422))), 'a customer does not learn who else is here');
assert.match(said(await mine(bob, { jobsEmail: 'aoife.jobs@gmail.com' }, 422)), /can not be used/);
assert.match(said(await call('/api/staff/candidates/bob/addresses', { method: 'PUT', headers: mate, data: { jobsEmail: 'aoife.jobs@gmail.com' } }, 422)), /belongs to another customer/);
assert.equal((await call('/api/staff/candidates/bob/addresses', { method: 'PUT', headers: mate, data: { jobsEmail: 'bob.jobs@outlook.example' } })).jobsEmail, 'bob.jobs@outlook.example');
assert.deepEqual([actions('aoife').at(-1), actions('bob').at(-1)], ['Email for applications saved', 'Email for applications saved']);
// Not on the list any more once it is there, and never needed.
const ask = async (id) => (await inside.checklist(DB, id)).items.find((item) => item.key === 'application-email');
assert.deepEqual([(await ask('aoife')).status, (await ask('cara')).status, (await ask('cara')).required], ['done', 'missing', false]);

// ---------- 2. The personal address ----------
const link = (message) => /(\/api\/personal-email\?\S+)/.exec(message.text)[1];
const open = (path, method = 'GET', status = 200) => call(path, { method, headers: { plain: '1' } }, status);
let answer = await mine(aoife, { personalEmail: 'aoife.home@mail.example' });
assert.deepEqual([answer.mail, answer.personalConfirmed, answer.personalWaits, sent.at(-1).to], ['sent', false, true, 'aoife.home@mail.example']);
assert.ok(!/aoife|application|job/i.test(sent.at(-1).text.replace(link(sent.at(-1)), '')), 'whoever has this address learns nothing about the customer');
for (const [address, words] of [['aoife@example.com', /go to this address already/], ['Aoife.Jobs@gmail.com', /two different/], ['aoifejobs+x@googlemail.com', /two different/]]) assert.match(said(await mine(aoife, { personalEmail: address }, 422)), words);
const report = (customer, kind = 'weekly', id = kind + '-' + customer + '-' + sent.length) => { write('INSERT INTO service_mail (id, candidate_id, kind, next_at, payload_json) VALUES (?, ?, ?, ?, ?)', id, customer, kind, iso(-0.01), JSON.stringify(kind === 'monthly' ? { month: { start: '2026-11-01' }, label: 'November' } : {})); return id; };
const goes = async (id) => { sent.length = 0; const done = await inside.weekly(env, origin, id); assert.equal(done.sent, 1, JSON.stringify(done)); return sent[0]; };
const first = link(sent.at(-1));
assert.equal((await goes(report('aoife'))).cc, undefined, 'no copy before the address is confirmed');
// Opening the link does nothing (mail scanners open every link). The button does it, once.
assert.match(await open(first), /<button type="submit">Confirm/);
assert.equal((await mine(aoife)).personalConfirmed, false);
// Changed meanwhile: the old link is worth nothing, and the new address needs its own.
write("UPDATE customer_addresses SET proof_sent_at = ? WHERE candidate_id = 'aoife'", iso(-1));
sent.length = 0;
await mine(aoife, { personalEmail: 'aoife.new@mail.example' });
const second = link(sent.at(-1));
assert.match(await open(first, 'POST', 400), /not valid any more/);
write("UPDATE customer_addresses SET proof_until = ? WHERE candidate_id = 'aoife'", iso(-0.01));
assert.match(await open(second, 'POST', 400), /older than 7 days/);
write("UPDATE customer_addresses SET proof_until = ? WHERE candidate_id = 'aoife'", iso(1));
assert.match(await open(second, 'POST'), /Address confirmed/);
assert.match(await open(second, 'POST', 400), /not valid any more/);
assert.equal((await mine(aoife)).personalConfirmed, true);
// Reports go there and nothing else.
write("DELETE FROM service_mail");
const copy = await goes(report('aoife'));
assert.deepEqual([copy.to, copy.cc], ['aoife@example.com', 'aoife.new@mail.example']);
assert.equal((await goes(report('aoife', 'monthly'))).cc, 'aoife.new@mail.example');
for (const kind of ['welcome', 'reconnect']) { const message = await goes(report('aoife', kind)); assert.deepEqual([message.to, message.cc], ['aoife@example.com', undefined], kind); }
// An address that takes no mail any more does not cost the customer their own report: after two tries it goes without the copy.
{
  refuseCopies = true;
  write('DELETE FROM service_mail');
  const id = report('aoife', 'weekly', 'no-copy');
  sent.length = 0;
  for (let tries = 0; tries < 3; tries++) { write('UPDATE service_mail SET next_at = ? WHERE id = ?', iso(-0.01), id); await inside.weekly(env, origin, id); }
  assert.deepEqual(sent.map((message) => [message.to, message.cc, /Stop these copies/.test(message.text)]), [['aoife@example.com', undefined, false]]);
  refuseCopies = false;
}
// The company Gmail sends it as a second recipient.
write('DELETE FROM service_mail');
report('aoife');
{
  const jobs = await inside.bridge({ ...env, MAIL: undefined, GRADHARBOUR_BRIDGE_KEY: 'b'.repeat(40), GRADHARBOUR_MAIL_FROM: undefined }, 'lease-1', iso(0.01), iso(0), 5, { origin, email: 'support@gradharbour.com' });
  if (jobs.length) assert.deepEqual(jobs[0].to, ['aoife@example.com', 'aoife.new@mail.example']);
}
// The link in every copy takes the address off without a log-in, and only this address.
const stop = link(copy);
assert.match(await open(stop.replace(/t=.*/, 't=wrong'), 'POST', 400), /not valid/);
assert.match(await open(stop), /Stop the copies/);
assert.equal((await mine(aoife)).personalEmail, 'aoife.new@mail.example');
assert.match(await open(stop, 'POST'), /No more copies/);
assert.deepEqual([(await mine(aoife)).personalEmail, (await open(stop, 'GET', 400)).includes('not valid')], ['', true]);
write('DELETE FROM service_mail');
assert.equal((await goes(report('aoife'))).cc, undefined);
// A mail that could not leave is said, and at most five links go out in a day.
refuse = true;
assert.equal((await mine(aoife, { personalEmail: 'aoife.home@mail.example' })).mail, 'failed');
refuse = false;
for (let index = 0; index < 8; index++) { write("UPDATE customer_addresses SET proof_sent_at = NULL WHERE candidate_id = 'aoife'"); await call('/api/me/addresses/again', { method: 'POST', headers: aoife }); }
assert.ok(list("SELECT 1 FROM staff_activity WHERE candidate_id = 'aoife' AND action = 'Personal email: link sent'").length <= 5);
await mine(aoife, { personalEmail: '' });
write('DELETE FROM service_mail');

// ---------- 3. Whose mail it is, and who wrote it ----------
const box = (id, headers = mate) => call('/api/staff/candidates/' + id + '/job-mailbox', { headers });
const act = (id, path, data = {}, status = 200, headers = mate) => call('/api/staff/candidates/' + id + '/job-mailbox/' + path, { headers, data }, status);
assert.equal((await box('aoife')).state, 'none');
const [forAoife, forBob] = [(await act('aoife', 'address')).secret, (await act('bob', 'address')).secret];
assert.match(forAoife, /^jobs\+[a-z0-9]{22}@gradharbour\.com$/);
assert.equal((await act('aoife', 'address')).secret, forAoife, 'pressed twice, it is the same address');
assert.ok(!JSON.stringify(list('SELECT * FROM job_inboxes')).includes(forAoife.slice(5, 27)) && !JSON.stringify(list('SELECT * FROM staff_activity')).includes(forAoife.slice(5, 27)), 'only a hash and the sealed text are kept');
assert.deepEqual([(await box('aoife')).state, (await box('aoife')).on], ['off', false]);
let serial = 0;
const caf = (address, to) => address.replace('@', '+caf_=' + to.replace('@', '=') + '@');
// A mail as Cloudflare hands it over. mailbox: who forwarded it. signed: whose DKIM signature held.
function mail(from, subject, body, { to = forAoife, mailbox = 'aoife.jobs@gmail.com', envelope = mailbox && caf(mailbox, to), spf = 'pass', signed = from.split('@')[1], auth = null, id = `<m${++serial}@mail.example>`, head = [], type = 'text/plain; charset=utf-8', raw = null, size = 0 } = {}) {
  const lines = [`Authentication-Results: ${auth || `mx.cloudflare.net; ${signed ? `dkim=pass header.d=${signed} header.s=s1; ` : ''}spf=${spf} (mx.cloudflare.net: domain of x) smtp.mailfrom=${envelope}`}`, `From: Talent Team <${from}>`, `To: ${mailbox}`, `Subject: ${subject}`, ...(id ? [`Message-ID: ${id}`] : []), ...head, `Content-Type: ${type}`];
  const bytes = Buffer.from(raw ?? lines.join('\r\n') + '\r\n\r\n' + body.replace(/\r?\n/g, '\r\n') + 'x'.repeat(size), 'latin1');
  let at = 0, asked = 0;
  const message = { from: envelope, to, rawSize: bytes.length, headers: new Headers(), refused: null, forwards: 0, setReject(reason) { this.refused = reason; }, async forward() { this.forwards += 1; }, read: () => asked,
    raw: new ReadableStream({ pull(controller) { if (at >= bytes.length) return controller.close(); const piece = bytes.subarray(at, at + 65536); at += piece.length; asked = at; controller.enqueue(new Uint8Array(piece)); } }) };
  return Object.assign(message, { id });
}
const arrive = async (...args) => { const message = mail(...args); await worker.email(message, env); assert.equal(message.forwards, 0, 'mail of a customer goes to nobody'); return message; };
const NO = 'Thank you for your interest in the Data Analyst role. Unfortunately, you have not been selected for this position. We wish you well.';
const northwind = role('Northwind'), bobs = role('Northwind', { customer: 'bob' });
// To an address nobody has: refused, counted and nothing kept.
const wrong = 'jobs+' + 'z'.repeat(22) + '@gradharbour.com';
assert.equal((await arrive('talent@northwind.example', 'Your application', NO, { to: wrong })).refused, 'This address does not exist.');
assert.equal((await arrive('talent@northwind.example', 'Your application', NO, { to: 'jobs@gradharbour.com' })).refused, 'This address does not exist.');
assert.deepEqual([Number(one("SELECT value FROM automation_state WHERE key = 'job-inbox-unknown'").value), kept().length, one('SELECT COUNT(*) AS n FROM inbound_mail').n], [2, 0, 0]);
assert.deepEqual([(await box('aoife')).state, (await box('aoife')).on], ['waiting', true]);
// The addresses swapped: Bob's mailbox forwards to Aoife's address. A stranger who knows the address. A sender's address that anybody can write. None of them moves a job.
await arrive('talent@northwind.example', 'Your application', NO, { mailbox: 'bob.jobs@outlook.example' });
await arrive('talent@northwind.example', 'Your application', NO, { mailbox: '', envelope: 'talent@northwind.example' });
await arrive('talent@northwind.example', 'Your application', NO, { spf: 'softfail' });
assert.deepEqual([stands(northwind), stands(bobs), kept().map((row) => [row.customer, row.state, row.why])], [['submitted', 'applied'], ['submitted', 'applied'], Array(3).fill(['aoife', 'ask', 'sender'])]);
answer = await box('aoife');
assert.deepEqual([answer.state, answer.asked, answer.gmail], ['check', 'bob.jobs@outlook.example', true]);
assert.match(said(await act('aoife', 'sender', { right: true, from: answer.asked }, 409)), /at Gmail/);
assert.equal((await act('aoife', 'sender', { right: false, from: answer.asked })).state, 'waiting');
// From the right mailbox, but the employer's own signature is not there, or it is somebody else's: a person looks.
await arrive('talent@northwind.example', 'Your application', NO, { signed: null });
await arrive('talent@northwind.example', 'Your application', NO, { signed: 'evil.example' });
await arrive('talent@northwind.example', 'Your application', NO, { head: ['From: Other <other@northwind.example>'] });
assert.deepEqual([stands(northwind), kept().slice(3).map((row) => row.why)], [['submitted', 'applied'], ['sender', 'sender', 'sender']]);
assert.equal((await box('aoife')).state, 'connected');

// ---------- 4. What a mail does ----------
sql.exec('DELETE FROM employer_mails; DELETE FROM staff_tasks; DELETE FROM job_inbox_ids');
const no = await arrive('talent@mail.northwind.example', 'Your application', NO);
assert.deepEqual([no.refused, stands(northwind), stands(bobs), kept()], [null, ['rejected', 'closed'], ['submitted', 'applied'], [{ customer: 'aoife', sender: 'talent@mail.northwind.example', answer: 'no', state: 'done', why: '' }]]);
await arrive('talent@mail.northwind.example', 'Your application', NO, { id: no.id });
assert.equal(kept().length, 1, 'the same mail twice is one');
const fabrikam = role('Fabrikam');
await arrive('no-reply@fabrikam.example', 'Application received', 'Thank you for applying to Fabrikam. We have received your application for the Data Analyst position and will review it.');
assert.deepEqual([stands(fabrikam), kept().at(-1).answer], [['submitted', 'applied'], 'receipt']);
// An invitation as mail programs send it: text, HTML and a calendar, in quoted-printable and base64. A meeting has a passcode, and it is kept without it.
const adatum = role('Adatum'), start = new Date(Date.now() + 7 * 86400000), words = start.toLocaleDateString('en-IE', { timeZone: 'Europe/Dublin', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const talk = `Dear Aoife,\n\nWe would like to invite you to an interview for the Data Analyst role on ${words} at 14:30 Irish time.\nJoin here: https://meet.google.com/abc-defg-hij\nPasscode: 482913\n\nKind regards,\nAdatum`;
const parts = (text, more = '') => `--b1\r\nContent-Type: multipart/alternative; boundary="b2"\r\n\r\n--b2\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(text).toString('base64')}\r\n--b2\r\nContent-Type: text/html\r\n\r\n<p>${text}</p>\r\n--b2--\r\n--b1\r\nContent-Type: application/pdf; name="Details.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${more || 'JVBERi0='}\r\n--b1--\r\n`;
await arrive('talent@adatum.example', '=?utf-8?B?' + Buffer.from('Interview invitation').toString('base64') + '?=', parts(talk), { type: 'multipart/mixed; boundary="b1"' });
assert.deepEqual([stands(adatum), kept().at(-1).answer], [['interview', 'reply'], 'interview']);
assert.match(one("SELECT meeting_json AS meeting FROM employer_mails WHERE answer = 'interview'").meeting, /T1[34]:30/);
assert.ok(!JSON.stringify(list('SELECT * FROM employer_mails')).includes('482913'), 'a passcode is not kept');
// 25 MB: only the first half megabyte is read. The text stands in front of the file, so it counts.
const contoso = role('Contoso'), big = await arrive('talent@contoso.example', 'Your application', parts(NO, 'QUJD'.repeat(6500000)), { type: 'multipart/mixed; boundary="b1"' });
assert.ok(big.rawSize > 25000000 && big.read() < 1000000, 'read ' + big.read());

assert.deepEqual([big.refused, stands(contoso)], [null, ['rejected', 'closed']]);
// Cut inside the text: a person reads it. Broken mail: no error, nothing moves. The one that names an employer as its sender waits for a person, as every mail of an
// employer's address does that is not a receipt (employerMailDecide): the others name nobody and are only counted.
const litware = role('Litware');
await arrive('talent@litware.example', 'Your application', NO + ' ', { size: 700000 });
assert.deepEqual([stands(litware), kept().at(-1).state], [['submitted', 'applied'], 'ask']);
const readable = kept().length;
for (const raw of ['', '\r\n\r\n', 'From', 'From: a@litware.example\r\nContent-Type: multipart/mixed; boundary=\r\n\r\n--', 'Content-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\n--x\r\n--x--', '\u0000\u0001\u0002=?utf-8?B?x?=']) assert.equal((await arrive('x@litware.example', '', '', { raw })).refused, null);
assert.deepEqual([kept().slice(readable), stands(litware)], [[{ customer: 'aoife', sender: 'a@litware.example', answer: null, state: 'ask', why: 'sender' }], ['submitted', 'applied']]);
const before = kept().length;
// What nobody needs is counted and not kept: newsletters, our own mail, and codes of job sites, wherever the code stands.
const counts = one("SELECT mails, others FROM job_inboxes WHERE candidate_id = 'aoife'");
for (const [from, subject, body] of [['news@shop.example', 'Sale', 'Everything half price.'], ['updates@gradharbour.com', 'Your week', 'Northwind'], ['no-reply@litware.example', 'Your code is 482913', 'Litware'], ['no-reply@litware.example', 'Confirm your email', 'Your verification code for Litware is 482913.']]) await arrive(from, subject, body);
assert.deepEqual([kept().length, one("SELECT mails, others FROM job_inboxes WHERE candidate_id = 'aoife'")], [before, { mails: counts.mails, others: counts.others + 4 }]);
assert.ok(!list('SELECT name FROM sqlite_master WHERE type = ?', 'table').some(({ name }) => JSON.stringify(list(`SELECT * FROM "${name}"`)).includes('482913')), 'no code anywhere in the database');
// The free plan: one mail is one request of at most 50 calls.
calls = 0; role('Proseware'); calls = 0;
await arrive('talent@proseware.example', 'Your application', NO);
assert.ok(calls <= 20, calls + ' calls for one mail');
// Everybody who was ever written to knows the address on the CV. Three hundred mails of a stranger that read like an answer: all are on the list, nothing moves, and the team
// is not buried in tasks (each of them can be an email to a teammate as well).
{
  const asks = () => one("SELECT COUNT(*) AS n FROM staff_tasks WHERE candidate_id = 'aoife' AND title LIKE 'Read this email%'").n;
  sql.exec("DELETE FROM employer_mails; DELETE FROM staff_tasks WHERE title LIKE 'Read this email%'");
  for (let index = 0; index < 300; index++) await arrive('joker@evil.example', 'Your application at Litware', 'Thank you for your interest in the Data Analyst role at Litware. Unfortunately, you have not been selected for this position.');
  assert.deepEqual([kept().length, kept().every((row) => row.state === 'ask'), asks(), stands(litware)], [300, true, 20, ['submitted', 'applied']]);
  // A real answer in the middle of it acts as always.
  const quiet = role('Margies');
  await arrive('talent@margies.example', 'Your application', NO);
  assert.deepEqual(stands(quiet), ['rejected', 'closed']);
  sql.exec("DELETE FROM employer_mails; DELETE FROM staff_tasks WHERE title LIKE 'Read this email%'");
}
// The database is down: refused, so that the sender hears of it, and not sent on to anybody.
{
  const message = mail('talent@litware.example', 'Your application', NO), broken = { ...env, DB: { prepare() { throw new Error('down'); }, batch() { throw new Error('down'); } } };
  await worker.email(message, broken);
  assert.deepEqual([Boolean(message.refused), message.forwards], [true, 0]);
}
// Outlook writes its own envelope. The first time a person says that it is Bob's mailbox.
const outlook = { to: forBob, mailbox: 'bob.jobs@outlook.example' };
await arrive('talent@northwind.example', 'Your application', NO, { ...outlook, envelope: 'forward+SRS=abc=de=northwind.example=talent@outlook.example' });
answer = await box('bob');
assert.deepEqual([answer.asked, stands(bobs), kept().at(-1).why], ['forward@outlook.example', ['submitted', 'applied'], 'sender']);
assert.equal((await act('bob', 'sender', { right: true, from: answer.asked })).asked, null);
assert.match(said(await act('bob', 'sender', { right: true, from: answer.asked }, 409)), /answered this already/);
const bobTwo = role('Tailwind', { customer: 'bob' });
await arrive('talent@tailwind.example', 'Your application', NO, { ...outlook, envelope: 'forward+SRS=abc=de=tailwind.example=talent@outlook.example' });
assert.deepEqual([stands(bobTwo), (await box('bob')).state], [['rejected', 'closed'], 'connected']);

// ---------- 5. Google asks whether the mailbox may forward ----------
const google = (address, more = {}) => arrive('forwarding-noreply@google.com', `(#731905284) Gmail Forwarding Confirmation - Receive Mail from ${address}`, `${address} has requested to automatically forward mail to your email address\n${forAoife}.\nConfirmation code: 731905284\nTo allow it, click:\nhttps://mail-settings.google.com/mail/vf-abc-123\n`,
  { mailbox: '', envelope: 'forwarding-noreply@google.com', signed: 'google.com', ...more });
await google('aoife.jobs@gmail.com', { signed: 'evil.example' });
await google('someone.else@gmail.com');
assert.deepEqual([(await box('aoife')).confirm, (await box('aoife')).asked], [null, 'someone.else@gmail.com']);
await act('aoife', 'sender', { right: false, from: 'someone.else@gmail.com' });
await google('aoife.jobs@gmail.com');
assert.deepEqual((await box('aoife')).confirm, { code: '731905284', link: 'https://mail-settings.google.com/mail/vf-abc-123' });
assert.ok(!JSON.stringify([list('SELECT * FROM job_inboxes'), list('SELECT * FROM staff_activity')]).includes('731905284'), 'sealed, and not in the log');
write("UPDATE job_inboxes SET confirm_until = ? WHERE candidate_id = 'aoife'", iso(-0.01));
assert.equal((await box('aoife')).confirm, null, 'for a day');

// ---------- 6. The helper ----------
const helper = (route, data, status = 200, key = null) => call('/api/mailbox/' + route, { data, headers: key ? { Authorization: 'Bearer ' + key } : { plain: '1' } }, status);
answer = await act('aoife', 'code');
assert.match(answer.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
assert.ok(answer.script.includes("SITE = 'https://gradharbour.com'") && answer.script.includes('function tick()'));
assert.match(said(await helper('hello', { code: answer.code, address: 'bob.jobs@outlook.example', version: '1' }, 409)), /bob\.jobs@outlook\.example, and the code belongs to another one/);
const { key } = await helper('hello', { code: answer.code.toLowerCase().replaceAll('-', ''), address: 'aoifejobs@gmail.com', version: '1' });
assert.match(said(await helper('hello', { code: answer.code, address: 'aoife.jobs@gmail.com' }, 403)), /not valid any more/);
const late = (await act('aoife', 'code')).code;
write("UPDATE job_inboxes SET helper_code_until = ? WHERE candidate_id = 'aoife'", iso(-0.001));
await helper('hello', { code: late, address: 'aoife.jobs@gmail.com' }, 403);
const next = await helper('next', { address: 'aoife.jobs@gmail.com', version: '1' }, 200, key);
assert.deepEqual([Object.keys(next), Date.parse(next.askAgainAt) > Date.now()], [['askAgainAt'], true], 'nothing to send in this part');
assert.equal((await helper('next', { address: 'bob@gmail.com' }, 200, key)).wrongMailbox, true);
assert.equal((await box('aoife')).canSend, true);
await helper('report', { results: [{ id: 'x', result: 'sent' }] }, 200, key);
// What never came by forwarding: the helper names the ids of two days, and brings the missing one as it is. Google's own judgement stands on top of it.
const fourth = role('Fourth Coffee'), lost = '<lost@fourthcoffee.example>';
assert.deepEqual((await helper('report', { seen: [no.id, lost] }, 200, key)).missing, [lost]);
const bring = (raw, extra = {}, status = 200) => call('/api/mailbox/report', { method: 'POST', raw, headers: { Authorization: 'Bearer ' + key, 'content-type': 'message/rfc822', 'X-Mail-At': iso(-1), ...extra } }, status);
const asGmail = (from, id, body, auth = 'dkim=pass header.i=@' + from.split('@')[1]) => `Authentication-Results: mx.google.com; ${auth}\r\nFrom: Talent <${from}>\r\nTo: aoife.jobs@gmail.com\r\nSubject: Your application\r\nMessage-ID: ${id}\r\nContent-Type: text/plain\r\n\r\n${body}`;
await bring(asGmail('talent@fourthcoffee.example', lost, NO));
assert.deepEqual([stands(fourth), (await helper('report', { seen: [no.id, lost] }, 200, key)).missing], [['rejected', 'closed'], []]);
// The helper itself, with a mail whose Message-ID is longer than we keep: the others are brought all the same, and it does not begin again every 15 minutes.
{
  const long = '<' + 'x'.repeat(700) + '@evil.example>', brought = [], store = new Map([['key', 'k']]);
  const mails = [long, '<short@mail.example>'].map((id) => ({ getHeader: () => id, isDraft: () => false, isInTrash: () => false, getDate: () => new Date(), getRawContent: () => 'raw ' + id, getThread: () => ({ isInSpam: () => false }) }));
  const site = { fetch: (url, options) => { const data = options.contentType === 'application/json' ? JSON.parse(options.payload) : null; if (!data) brought.push(options.payload); return { getResponseCode: () => 200, getContentText: () => JSON.stringify(data ? { missing: data.seen.map((one) => one.trim().slice(0, 500)) } : { taken: true }) }; } };
  const { bringMissing } = new Function('GmailApp', 'UrlFetchApp', 'Utilities', answer.script + '\nreturn { bringMissing };')({ search: () => [{ getMessages: () => mails }] }, site, { newBlob: (text) => ({ getBytes: () => text }) });
  bringMissing({ getProperty: (name) => store.get(name) ?? null, setProperty: (name, value) => store.set(name, value) });
  assert.deepEqual([brought.length, store.has('lookedAt')], [2, true]);
}
// By both ways: once.
const wingtip = role('Wingtip'), both = '<both@wingtip.example>';
await arrive('talent@wingtip.example', 'Your application', NO, { id: both });
const rows = kept().length;
assert.equal((await bring(asGmail('talent@wingtip.example', both, NO))).taken, false);
assert.deepEqual([kept().length, stands(wingtip)[0], list('SELECT 1 FROM application_updates WHERE application_id = ?', 'a-' + wingtip).length], [rows, 'rejected', 1]);
// Without Google's judgement, or out of Spam, nothing moves by itself.
const wide = role('Wideworld');
await bring(asGmail('talent@wideworld.example', '<w1@wideworld.example>', NO, 'dkim=fail header.i=@wideworld.example'));
await bring(asGmail('talent@wideworld.example', '<w2@wideworld.example>', NO), { 'X-Mail-Spam': '1' });
assert.deepEqual(stands(wide), ['submitted', 'applied']);
// One key is for one mailbox: nothing of it reaches Bob.
assert.ok(!kept().some((row) => row.customer === 'bob' && /wingtip|fourth|wideworld/.test(row.sender)));
await call('/api/staff/candidates/aoife/job-mailbox/key', { method: 'DELETE', headers: mate });
assert.equal((await helper('next', { address: 'aoife.jobs@gmail.com' }, 410, key)).stop, true);
await helper('report', { seen: [lost] }, 410, key);
await helper('next', {}, 410);

// ---------- 7. Who may, and what they see ----------
for (const headers of [bookings, aoife]) for (const [path, options] of [['addresses', {}], ['job-mailbox', {}], ['job-mailbox/address', { data: { again: true } }], ['job-mailbox/code', { data: {} }], ['job-mailbox/key', { method: 'DELETE' }], ['job-mailbox/sender', { data: { right: false } }]]) await call('/api/staff/candidates/aoife/' + path, { headers, ...options }, 403);
assert.equal((await box('aoife', owner)).secret, forAoife);
const control = await call('/api/staff/engine', { headers: mate });
assert.ok(control.customers.every((row) => row.mailbox?.word));
assert.ok(!JSON.stringify(control).includes('jobs+'), 'the secret address stands in the block alone');
// A new secret address: the old one is refused from then on.
const newer = (await act('aoife', 'address', { again: true })).secret;
assert.notEqual(newer, forAoife);
assert.equal((await arrive('talent@litware.example', 'Your application', NO)).refused, 'This address does not exist.');
await arrive('talent@litware.example', 'Your application', NO, { to: newer });
assert.equal(stands(litware)[0], 'rejected');
// Another address for applications ends what was connected for the old one.
const code = (await act('aoife', 'code')).code, other = (await helper('hello', { code, address: 'aoife.jobs@gmail.com' })).key;
await mine(aoife, { jobsEmail: 'aoife.second@gmail.com' });
await helper('next', { address: 'aoife.jobs@gmail.com' }, 410, other);
assert.equal((await box('aoife')).state, 'waiting');
await mine(aoife, { jobsEmail: 'aoife.jobs@gmail.com' });
// The address on the CV and in forms.
const said7 = list("SELECT action FROM staff_activity WHERE action LIKE 'Job mailbox: %'").map((row) => row.action);
for (const action of ['Job mailbox: secret address made', 'Job mailbox: new secret address', 'Job mailbox: code for the helper made', 'Job mailbox: helper connected', 'Job mailbox: key taken back', 'Job mailbox: first mail arrived']) assert.ok(said7.includes(action), action);

// ---------- 8. Silence ----------
await arrive('news@shop.example', 'Sale', 'x', { to: newer });
write("UPDATE job_inboxes SET heard_at = ? WHERE candidate_id = 'aoife'", iso(-3));
assert.deepEqual([(await box('aoife')).state, (await box('aoife')).word], ['silent', 'Silent for 3 days']);
const silent = () => list("SELECT status, candidate_id AS customer FROM staff_tasks WHERE title LIKE 'Job mailbox is silent%'");
await inside.silent(env, DB, iso(0), 5); await inside.silent(env, DB, iso(0), 5);
assert.deepEqual(silent(), [{ status: 'todo', customer: 'aoife' }]);
await arrive('news@shop.example', 'Sale', 'x', { to: newer });
assert.deepEqual([silent()[0].status, (await box('aoife')).state, one("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE 'mailbox-silent:%'").n], ['done', 'connected', 0]);
write("UPDATE job_inbox_ids SET heard_at = ?", iso(-6));
await inside.retention(env, iso(0));
assert.equal(one('SELECT COUNT(*) AS n FROM job_inbox_ids').n, 0);

// ---------- 9. Their file, and the end ----------
await mine(aoife, { personalEmail: 'aoife.home@mail.example' });
const file = await call('/api/application-service/export', { headers: aoife });
assert.deepEqual([file.addresses.emailForApplications, file.addresses.personalEmail], ['aoife.jobs@gmail.com', 'aoife.home@mail.example']);
assert.ok(!file.activity.some((row) => /Job mailbox: /.test(row.action)), 'how we connect a mailbox is ours');
const lastKey = (await helper('hello', { code: (await act('aoife', 'code')).code, address: 'aoife.jobs@gmail.com' })).key;
write("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', ?)", iso(0));
const quiet = kept().length;
assert.equal((await arrive('talent@adatum.example', 'Your application', NO, { to: newer })).refused, null);
assert.equal(kept().length, quiet, 'an account that is being deleted: taken and dropped');
await mine(aoife, { jobsEmail: '' }, 409);
await act('aoife', 'address', { again: true }, 409);
assert.deepEqual(Object.keys(await helper('next', { address: 'aoife.jobs@gmail.com' }, 200, lastKey)), ['askAgainAt']);
assert.equal((await call('/api/staff/application-service/deletion', { data: { candidateId: 'aoife' } })).removed, true);
await helper('next', { address: 'aoife.jobs@gmail.com' }, 410, lastKey);
assert.deepEqual(['customer_addresses', 'job_inboxes', 'job_inbox_ids'].map((table) => one(`SELECT COUNT(*) AS n FROM ${table} WHERE candidate_id = 'aoife'`).n), [0, 0, 0]);
assert.equal((await arrive('talent@adatum.example', 'Your application', NO, { to: newer })).refused, 'This address does not exist.');

console.log('Job mailbox: the two addresses, whose mail it is, what it does, the helper, rights, silence and deletion passed');
