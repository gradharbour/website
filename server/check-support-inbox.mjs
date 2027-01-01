import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// Mail sent to support@gradharbour.com (server/support-inbox.mjs): customer threads, public enquiries, the spam and loop
// guards and deletion. Synthetic people only; no real addresses.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
const stamp = new Date().toISOString();
const rows = (query, ...args) => sql.prepare(query).all(...args);
const count = (table) => rows('SELECT COUNT(*) AS n FROM ' + table)[0].n;
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c1', 'customer@example.com', ?)").run(stamp);
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c2', 'other@example.com', ?)").run(stamp);
sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES ('c1', 'jobs.customer@example.net', 'x', ?)").run(stamp);

let serial = 0;
const SUPPORT = 'support@gradharbour.com';
// Builds a message the way Cloudflare Email Routing hands it to the worker; raw is read once.
function mail({ from = 'customer@example.com', to = SUPPORT, subject = 'Help please', body = 'Hello team', headers = {}, raw = null, rawSize = null, auth = 'mx.cloudflare.net; dmarc=pass header.from=example.com; spf=pass; dkim=pass', id = '<m' + (++serial) + '@example.com>', forward = null } = {}) {
  const head = [`From: Someone <${from}>`, `To: ${SUPPORT}`, `Subject: ${subject}`, id ? `Message-ID: ${id}` : '', auth ? `Authentication-Results: ${auth}` : '',
    ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`)].filter(Boolean).join('\r\n');
  const text = raw ?? `${head}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`;
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
  let reads = 0;
  const message = { from, to, rawSize: rawSize ?? bytes.length, headers: new Headers({ subject, from: 'Someone <' + from + '>', ...(id ? { 'message-id': id } : {}) }), forwards: [],
    get raw() { reads++; return new Blob([bytes]).stream(); }, get reads() { return reads; },
    async forward(address) { message.forwards.push(address); if (forward) throw forward; }, setReject(reason) { message.rejected = true; message.reason = reason; } };
  return message;
}
const waits = [];
const send = async (message, useEnv = env) => { await worker.email(message, useEnv, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits.splice(0)); return message; };
const inbound = (query = '1=1') => rows('SELECT * FROM inbound_mail WHERE ' + query);

// customer email -> support thread; the body is read once
let m = await send(mail({ subject: 'My CV question', body: 'Can you change my CV?' }));
assert.equal(m.reads, 1, 'raw read once');
let [row] = inbound("from_address = 'customer@example.com'");
assert.equal(row.candidate_id, 'c1');
assert.ok(row.support_message_id && !row.enquiry_id && row.status === 'accepted');
const thread = rows('SELECT * FROM support_messages WHERE id = ?', row.support_message_id)[0];
assert.equal(thread.candidate_id, 'c1');
assert.ok(thread.message.includes('Can you change my CV?') && thread.message.includes('My CV question') && thread.reply === null);
assert.deepEqual(m.forwards, ['owner@example.com'], 'forwarded to the owner');

// job mailbox address -> same customer
await send(mail({ from: 'Jobs.Customer@example.net', body: 'From my job mailbox', auth: 'mx.cloudflare.net; dmarc=pass header.from=example.net' }));
assert.equal(inbound("from_address = 'jobs.customer@example.net'")[0].candidate_id, 'c1');
assert.equal(count('support_messages'), 2);

// unknown sender -> public enquiry marked source email
m = await send(mail({ from: 'stranger@example.org', subject: 'Price?', body: 'How much is it?', auth: 'mx.cloudflare.net; dmarc=pass header.from=example.org' }));
[row] = inbound("from_address = 'stranger@example.org'");
assert.ok(row.enquiry_id && !row.support_message_id && !row.candidate_id);
const enquiry = rows('SELECT * FROM public_enquiries WHERE id = ?', row.enquiry_id)[0];
assert.equal(enquiry.source, 'email');
assert.equal(enquiry.reply_email, 'stranger@example.org');
assert.ok(enquiry.message.includes('How much is it?'));
assert.equal(enquiry.spam_status, 'clean');

// duplicate Message-ID ignored
const before = [count('inbound_mail'), count('support_messages'), count('public_enquiries')];
m = await send(mail({ id: '<dup@example.com>', body: 'once' }));
await send(mail({ id: '<dup@example.com>', body: 'twice' }));
assert.equal(count('inbound_mail'), before[0] + 1);
assert.equal(count('support_messages'), before[1] + 1);
assert.equal(count('public_enquiries'), before[2]);

// quoted-printable, base64 and latin1
await send(mail({ id: '<qp@example.com>', raw: 'From: customer@example.com\r\nSubject: =?UTF-8?B?Q2Fmw6k=?=\r\nMessage-ID: <qp@example.com>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nCaf=C3=A9 soft=\r\nbreak =E2=82=AC5\r\n' }));
row = inbound("message_id = '<qp@example.com>'")[0];
assert.equal(row.body.trim(), 'Café softbreak €5');
assert.equal(row.subject, 'Café');
await send(mail({ id: '<b64@example.com>', raw: `From: customer@example.com\r\nMessage-ID: <b64@example.com>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from('Grüße aus Köln').toString('base64')}\r\n` }));
assert.equal(inbound("message_id = '<b64@example.com>'")[0].body.trim(), 'Grüße aus Köln');
await send(mail({ id: '<l1@example.com>', raw: 'From: customer@example.com\r\nMessage-ID: <l1@example.com>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com\r\nContent-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nCaf=E9\r\n' }));
assert.equal(inbound("message_id = '<l1@example.com>'")[0].body.trim(), 'Café');

// HTML-only stripped
await send(mail({ id: '<html@example.com>', raw: 'From: customer@example.com\r\nMessage-ID: <html@example.com>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><style>p{color:red}</style><body><p>Hello <b>team</b></p><script>alert(1)</script><p>Bye &amp; thanks</p></body></html>\r\n' }));
const html = inbound("message_id = '<html@example.com>'")[0].body;
assert.ok(html.includes('Hello team') && html.includes('Bye & thanks'));
assert.ok(!/[<>]|alert|color:red/.test(html), html);

// multipart: plain part wins, attachment counted not stored
const boundary = 'BOUNDARY42';
await send(mail({ id: '<multi@example.com>', raw: ['From: customer@example.com', 'Message-ID: <multi@example.com>', 'Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com', `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
  `--${boundary}`, 'Content-Type: multipart/alternative; boundary="ALT"', '', '--ALT', 'Content-Type: text/plain; charset=utf-8', '', 'Plain words', '--ALT', 'Content-Type: text/html; charset=utf-8', '', '<p>HTML words</p>', '--ALT--', '',
  `--${boundary}`, 'Content-Type: application/pdf; name="cv.pdf"', 'Content-Disposition: attachment; filename="cv.pdf"', 'Content-Transfer-Encoding: base64', '', 'SECRETPDFBYTES1234', `--${boundary}`,
  'Content-Type: image/png; name="a.png"', 'Content-Transfer-Encoding: base64', '', 'SECRETPNGBYTES5678', `--${boundary}--`, ''].join('\r\n') }));
row = inbound("message_id = '<multi@example.com>'")[0];
assert.equal(row.body.trim(), 'Plain words');
assert.equal(row.attachments, 2);
assert.ok(!JSON.stringify(rows('SELECT * FROM inbound_mail')).includes('SECRETP'), 'attachment bytes are not stored');

// body cap
await send(mail({ id: '<big@example.com>', body: 'x'.repeat(50000) }));
assert.equal(inbound("message_id = '<big@example.com>'")[0].body.length, 20000);

// SPF fail -> rejected: no thread, no enquiry, no forward
m = await send(mail({ id: '<spf@example.com>', auth: 'mx.cloudflare.net; spf=fail smtp.mailfrom=customer@example.com; dkim=pass' }));
row = inbound("message_id = '<spf@example.com>'")[0];
assert.equal(row.status, 'rejected');
assert.ok(!row.support_message_id && !row.enquiry_id && !row.candidate_id && m.forwards.length === 0);
// DKIM fail too, over 1 MB too (raw not read)
await send(mail({ id: '<dkim@example.com>', auth: 'mx.cloudflare.net; dkim=fail; dmarc=pass header.from=example.com' }));
assert.equal(inbound("message_id = '<dkim@example.com>'")[0].status, 'rejected');
m = await send(mail({ id: '<huge@example.com>', rawSize: 2 * 1024 * 1024 }));
assert.equal(m.reads, 0, 'an oversized message is not read');
row = inbound("message_id = '<huge@example.com>'")[0];
assert.equal(row.status, 'rejected');
assert.equal(row.body, null);
// QA 23 Dec 2026 (E1): the sender of a mail we do not keep is told, by a refusal their mail server passes on. Before, it vanished.
assert.equal(m.reason, 'Your email is over 1 MB. Please send it without the file, or upload your CV in your dashboard.');
assert.ok(m.forwards.length === 0 && !row.support_message_id && !row.enquiry_id);
const refusals = () => rows("SELECT title, notes FROM staff_tasks WHERE title LIKE 'Mail to support@ was refused%'");
assert.equal(refusals().length, 1, 'the owner gets one task');
assert.ok(!JSON.stringify(refusals()).includes('customer@example.com'), 'without the address');
// Bulk or automatic mail over 1 MB, and an oversized mail to another address, are dropped without an answer (no mail loops).
for (const [name, extra] of [['hugebulk', { headers: { Precedence: 'bulk' } }], ['hugeauto', { headers: { 'Auto-Submitted': 'auto-replied' } }], ['hugeto', { to: 'billing@gradharbour.com' }]]) {
  m = mail({ id: '<' + name + '@example.com>', rawSize: 2 * 1024 * 1024, ...extra });
  for (const [key, value] of Object.entries(extra.headers || {})) m.headers.set(key, value);
  await send(m);
  assert.equal(inbound("message_id = '<" + name + "@example.com>'")[0].status, 'rejected', name);
  assert.ok(!m.rejected, name + ' gets no refusal');
}
// Ordinary forwarding breaks SPF but not DMARC: that mail is kept (DKIM fail and DMARC fail stay refused).
m = await send(mail({ id: '<forwarded@example.com>', auth: 'mx.cloudflare.net; spf=fail smtp.mailfrom=customer@example.com; dkim=pass; dmarc=pass header.from=example.com' }));
row = inbound("message_id = '<forwarded@example.com>'")[0];
assert.equal(row.status, 'accepted', 'an SPF fail with a DMARC pass is kept');
assert.equal(row.candidate_id, 'c1');
await send(mail({ id: '<dmarcfail@example.com>', auth: 'mx.cloudflare.net; spf=fail; dmarc=fail header.from=example.com' }));
assert.equal(inbound("message_id = '<dmarcfail@example.com>'")[0].status, 'rejected');
// Only our own receiver's result is read, so a dmarc=pass written by the sender does not save a failing mail.
await send(mail({ id: '<fakepass@example.com>', raw: 'From: customer@example.com\r\nMessage-ID: <fakepass@example.com>\r\nAuthentication-Results: mx.cloudflare.net; spf=fail\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com\r\n\r\nhi' }));
assert.equal(inbound("message_id = '<fakepass@example.com>'")[0].status, 'rejected');

// forged From without DMARC pass -> enquiry, never the customer's thread
const threads = count('support_messages');
for (const [index, auth] of [[1, null], [2, 'mx.cloudflare.net; dmarc=none; spf=none'], [3, 'mx.cloudflare.net; dmarc=temperror']]) {
  m = await send(mail({ id: '<forged' + index + '@example.com>', auth, body: 'Forged ' + index }));
  row = inbound("message_id = '<forged" + index + "@example.com>'")[0];
  assert.ok(row.enquiry_id && !row.support_message_id && !row.candidate_id, 'forged ' + index);
  assert.equal(row.status, 'accepted');
}
assert.equal(count('support_messages'), threads, 'no thread without DMARC');
// SPF or DKIM aligned with the From domain also counts
await send(mail({ id: '<aligned@example.com>', auth: 'mx.cloudflare.net; dmarc=none; dkim=pass header.d=example.com; spf=pass smtp.mailfrom=bounce@other.test' }));
assert.equal(inbound("message_id = '<aligned@example.com>'")[0].candidate_id, 'c1');
await send(mail({ id: '<notaligned@example.com>', auth: 'mx.cloudflare.net; dmarc=none; dkim=pass header.d=attacker.test; spf=pass smtp.mailfrom=x@attacker.test' }));
assert.equal(inbound("message_id = '<notaligned@example.com>'")[0].candidate_id, null);

// Authentication-Results must come from our own receiver and be about the From domain
const notCustomer = async (name, options, extra = '') => {
  const t = count('support_messages');
  await send(mail({ id: `<${name}@example.com>`, ...options }));
  const found = inbound(`message_id = '<${name}@example.com>'`)[0];
  assert.ok(found.enquiry_id && !found.support_message_id && !found.candidate_id, name);
  assert.equal(count('support_messages'), t, name);
};
await notCustomer('evilserv', { auth: 'evil.test; dmarc=pass header.from=example.com' });
await notCustomer('below', { auth: 'mx.cloudflare.net; dmarc=none', raw: 'From: customer@example.com\r\nMessage-ID: <below@example.com>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=none\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com\r\n\r\nhi' });
await notCustomer('otherfrom', { auth: 'mx.cloudflare.net; dmarc=pass header.from=other.test' });
await notCustomer('inprop', { auth: 'mx.cloudflare.net; dmarc=none; dkim=none (dmarc=pass header.from=example.com) x=dmarc=pass header.from=example.com' });
await notCustomer('twofrom', { raw: 'From: customer@example.com\r\nFrom: other@example.org\r\nMessage-ID: <twofrom@example.com>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com\r\n\r\nhi' });
// a sender matching two customers (sign-in of one, job mailbox of another) is not matched
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c3', 'shared@example.com', ?)").run(stamp);
sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES ('c2', 'shared@example.com', 'x', ?)").run(stamp);
await notCustomer('shared', { from: 'shared@example.com' });
// attacker HTML finishes fast and is stored safely
for (const [name, chunk] of [['bomb1', '<script'], ['bomb2', '<<<<'], ['bomb3', '<a ']]) {
  const started = Date.now();
  await send(mail({ id: `<${name}@example.com>`, raw: 'From: customer@example.com\r\nMessage-ID: <' + name + '@example.com>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com\r\nContent-Type: text/html; charset=utf-8\r\n\r\n' + chunk.repeat(Math.floor(1000000 / chunk.length)) }));
  assert.ok(Date.now() - started < 1000, name + ' took ' + (Date.now() - started) + ' ms');
  assert.ok(inbound(`message_id = '<${name}@example.com>'`)[0].body.length <= 20000);
}
// cheap rejection first: a failing 1 MB message is rejected without the body being parsed
{
  const started = Date.now();
  await send(mail({ id: '<failbomb@example.com>', auth: 'mx.cloudflare.net; spf=fail', raw: 'From: customer@example.com\r\nMessage-ID: <failbomb@example.com>\r\nAuthentication-Results: mx.cloudflare.net; spf=fail\r\nContent-Type: text/html\r\n\r\n' + '<script'.repeat(140000) }));
  assert.ok(Date.now() - started < 500);
  assert.equal(inbound("message_id = '<failbomb@example.com>'")[0].status, 'rejected');
}

// loops: auto-reply, bulk, list, own domain -> accepted, no thread, no enquiry, no forward
const totals = () => [count('support_messages'), count('public_enquiries')];
for (const [name, extra, from] of [['auto', { 'Auto-Submitted': 'auto-replied' }], ['gen', { 'Auto-Submitted': 'auto-generated' }], ['bulk', { Precedence: 'bulk' }], ['junk', { Precedence: 'junk' }],
  ['list', { Precedence: 'list' }], ['listid', { 'List-Id': '<news.example.com>' }], ['own', {}, 'noreply@gradharbour.com'], ['sub', {}, 'x@mail.gradharbour.com']]) {
  const t = totals();
  m = await send(mail({ id: `<${name}@example.com>`, headers: extra, from: from || 'customer@example.com', auth: 'mx.cloudflare.net; dmarc=pass header.from=example.com' }));
  row = inbound(`message_id = '<${name}@example.com>'`)[0];
  assert.equal(row.status, 'accepted', name);
  assert.ok(!row.support_message_id && !row.enquiry_id && !row.candidate_id, name);
  assert.deepEqual(totals(), t, name);
  assert.equal(m.forwards.length, 0, name + ' not forwarded');
}
// Auto-Submitted: no is a normal mail
m = await send(mail({ id: '<no@example.com>', headers: { 'Auto-Submitted': 'no' } }));
assert.ok(inbound("message_id = '<no@example.com>'")[0].support_message_id);

// wrong envelope to -> rejected
m = await send(mail({ id: '<wrongto@example.com>', to: 'billing@gradharbour.com' }));
row = inbound("message_id = '<wrongto@example.com>'")[0];
assert.equal(row.status, 'rejected');
assert.ok(!row.support_message_id && !row.enquiry_id && m.forwards.length === 0);
await send(mail({ id: '<upper@example.com>', to: 'Support@GradHarbour.com' }));
assert.equal(inbound("message_id = '<upper@example.com>'")[0].status, 'accepted');

// forward failure does not throw; stays stored
const failing = mail({ id: '<fwdfail@example.com>', forward: new Error('destination not verified') });
const quiet = console.error;
const logged = [];
console.error = (...args) => logged.push(args.join(' '));
await send(failing);
console.error = quiet;
assert.ok(inbound("message_id = '<fwdfail@example.com>'")[0].support_message_id);
assert.ok(logged.length && !logged.join('').includes('Hello team') && !logged.join('').includes('customer@example.com'), 'failure logged without mail content');
// no owner set: nothing forwarded, no throw
m = await send(mail({ id: '<noowner@example.com>' }), { DB });
assert.equal(m.forwards.length, 0);
// QA 17 Dec 2026: a database error never loses the mail. It goes to the owner as it came; with no owner (or a forward that
// fails too) it is refused, so the sender's server reports it instead of the mail vanishing.
const brokenDB = { prepare() { throw new Error('D1_ERROR: database unavailable'); }, batch() { throw new Error('D1_ERROR: database unavailable'); } };
console.error = () => {};
m = await send(mail({ id: '<dbdown@example.com>' }), { ...env, DB: brokenDB });
assert.deepEqual(m.forwards, ['owner@example.com'], 'database down: the mail is forwarded to the owner');
assert.ok(!m.rejected, 'and not refused');
m = await send(mail({ id: '<dbdown2@example.com>' }), { DB: brokenDB });
assert.ok(m.rejected, 'database down and no owner: refused so the sender is told');
m = await send(mail({ id: '<dbdown3@example.com>', forward: new Error('destination not verified') }), { ...env, DB: brokenDB });
assert.ok(m.rejected, 'database down and the forward fails: refused');
console.error = quiet;
assert.equal(inbound("message_id LIKE '<dbdown%'").length, 0);

// a customer replying with a sign-in code: not saved, not forwarded, body not stored
{
  const threadsBefore = count('support_messages');
  m = await send(mail({ id: '<code@example.com>', subject: 'Re: code needed', body: 'My verification code is 482913' }));
  row = inbound("message_id = '<code@example.com>'")[0];
  assert.equal(row.status, 'rejected');
  assert.ok(!row.support_message_id && !row.enquiry_id && row.body === null, 'code mail keeps no body');
  assert.equal(count('support_messages'), threadsBefore, 'code mail is not saved as a support message');
  assert.equal(m.forwards.length, 0, 'code mail is not forwarded');
  assert.equal(m.reason, 'Your email looks like it holds a log-in code, so we did not keep it. Please send it again without the code or number.', 'the sender is told');
  assert.equal(refusals().length, 2, 'one owner task for each kind of refusal');
  assert.ok(!JSON.stringify(refusals()).match(/482913|customer@example\.com/), 'the task holds neither the code nor the address');
  // a code in the subject alone is not stored either
  m = await send(mail({ id: '<codesubj@example.com>', subject: 'Code 482913', body: 'Here you go' }));
  row = inbound("message_id = '<codesubj@example.com>'")[0];
  assert.equal(row.status, 'rejected');
  assert.equal(row.subject, null, 'code in the subject is not stored');
  assert.ok(row.body === null && row.attachments === 0);
  assert.equal(m.forwards.length, 0);
  // Final review I2: a code from a sender who matches no customer (or whose address is not proven) is never stored or forwarded either.
  const enquiriesBefore = count('public_enquiries');
  for (const [id, extra] of [['unmatched', { from: 'stranger@elsewhere.example' }], ['unproven', { from: 'customer@example.com', auth: 'mx.cloudflare.net; dmarc=none' }],
    ['loop', { from: 'portal@elsewhere.example', headers: { 'auto-submitted': 'auto-generated' } }]]) {
    m = await send(mail({ id: '<code-' + id + '@example.com>', subject: 'Re: your code', body: 'My verification code is 482913', ...extra }));
    row = inbound("message_id = '<code-" + id + "@example.com>'")[0];
    assert.equal(row.status, 'rejected', id);
    assert.ok(row.body === null && row.subject === null && !row.support_message_id && !row.enquiry_id, id + ': no body kept');
    assert.equal(m.forwards.length, 0, id + ': not forwarded');
    assert.equal(Boolean(m.rejected), id !== 'loop', id + ': only a person is told');
  }
  assert.equal(refusals().length, 2, 'the tasks are not repeated while they are open');
  assert.equal(count('public_enquiries'), enquiriesBefore, 'no enquiry is made from a code mail');
  assert.ok(!JSON.stringify(rows('SELECT * FROM inbound_mail')).includes('482913') && !JSON.stringify(rows('SELECT * FROM public_enquiries')).includes('482913'), 'the code is nowhere in D1');
}

// a bad parse never throws and nothing breaks
await send(mail({ id: '<garbage@example.com>', raw: new Uint8Array([0xff, 0xfe, 0x00, 0x41]) }));
await send(mail({ id: '<nofrom@example.com>', raw: 'Subject: nothing\r\n\r\nbody' }));

// QA 23 Dec 2026 (E2, I9): the team's answer to a customer who wrote by email is emailed to them in full, once for each saved
// reply, to the address they wrote from. The answer to a dashboard message is a short notice (check-form-details.mjs).
{
  const site = 'https://gradharbour.example';
  const outbox = [];
  let refuse = false;
  const MAIL = { async send(message) { if (refuse) throw Object.assign(new Error('rejected'), { code: 'E_DELIVERY_FAILED' }); outbox.push(message); return { messageId: 'm' + outbox.length }; } };
  const mailEnv = { ...env, MAIL, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_ACCOUNT_ORIGIN: site, GRADHARBOUR_PUBLIC_EMAIL: 'team@gradharbour.example' };
  let ip = 20;
  const staff = async (path, data, status = 200, useEnv = mailEnv) => {
    const response = await worker.fetch(new Request(site + path, { method: data ? 'PATCH' : 'GET', body: data ? JSON.stringify(data) : undefined,
      headers: { origin: site, ...(data ? { 'content-type': 'application/json' } : {}), 'CF-Connecting-IP': '192.0.2.' + (ip++), 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' } }), useEnv);
    const body = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
    return body;
  };
  const queued = () => rows("SELECT * FROM service_mail WHERE substr(id, 1, 14) = 'support-reply-' ORDER BY next_at, id");
  sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('c1', 'Aoife Byrne', '', '', '', '', '', ?)").run(stamp);
  await send(mail({ id: '<ask@example.net>', from: 'jobs.customer@example.net', subject: 'Re: My CV!', body: 'Please change my phone number. ' + 'x'.repeat(3000), auth: 'mx.cloudflare.net; dmarc=pass header.from=example.net' }));
  const asked = inbound("message_id = '<ask@example.net>'")[0];
  const id = asked.support_message_id;
  const path = '/api/staff/support/' + id;
  sql.prepare("UPDATE inbound_mail SET attachments = 2 WHERE id = ?").run(asked.id);
  // An AI draft that waits for the same email is put away once a person answers, so the customer is not answered twice.
  sql.prepare(`INSERT INTO mail_drafts (id, source_key, kind, candidate_id, to_email, subject, body, state, created_at) VALUES ('ai1', ?, 'support-answer', 'c1', 'jobs.customer@example.net', 'Re: My CV', 'x', 'draft', ?)`)
    .run('support-answer:' + asked.id, stamp);
  // The list says what came by email and what was cut or left out.
  const listed = (await staff('/api/staff/support')).messages;
  const shown = listed.find((message) => message.id === id);
  assert.deepEqual([shown.byEmail, shown.cut, shown.attachments], [true, true, 2]);
  assert.ok(listed.some((message) => message.byEmail && !message.cut && message.attachments === 0));
  // Words an email may not hold are refused before anything is saved, because this answer goes out as an email.
  assert.match((await staff(path, { reply: 'Done!' }, 422)).error, /emailed.*exclamation mark/i);
  assert.equal(rows('SELECT reply FROM support_messages WHERE id = ?', id)[0].reply, null);
  let answer = await staff(path, { reply: 'Yes, we changed it today.' });
  assert.equal(answer.message.reply, 'Yes, we changed it today.');
  assert.deepEqual([answer.emailed, answer.emailKind], [true, 'reply']);
  assert.match(answer.emailNote, /emailed/);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].to, 'jobs.customer@example.net', 'to the address they wrote from, not the log-in email');
  assert.equal(outbox[0].subject, 'Re: My CV');
  assert.ok(outbox[0].text.startsWith('Hi Aoife,\n\nYes, we changed it today.\n\n') && outbox[0].text.includes('The GradHarbour team'), outbox[0].text);
  assert.equal(outbox[0].replyTo, 'team@gradharbour.example');
  assert.equal(rows("SELECT state FROM mail_drafts WHERE id = 'ai1'")[0].state, 'discarded');
  assert.ok(rows("SELECT 1 FROM staff_activity WHERE action = 'Service email sent' AND candidate_id = 'c1'").length);
  // The same reply saved again sends nothing.
  answer = await staff(path, { reply: 'Yes, we changed it today.' });
  assert.deepEqual([answer.emailed, answer.emailKind, outbox.length, queued().length], [false, null, 1, 1]);
  // A sender that refuses never loses the reply: it is saved, waits, and goes on a later run, once. A newer reply replaces a waiting one.
  refuse = true;
  console.error = () => {};
  answer = await staff(path, { reply: 'Dear Aoife, first try.' });
  assert.deepEqual([answer.message.reply, answer.emailed, answer.emailKind], ['Dear Aoife, first try.', false, 'reply']);
  assert.match(answer.emailNote, /try again/);
  await new Promise((done) => setTimeout(done, 5));
  answer = await staff(path, { reply: 'Dear Aoife, second try.' });
  console.error = quiet;
  assert.deepEqual(queued().filter((item) => !item.sent_at).map((item) => JSON.parse(item.payload_json).reply), ['Dear Aoife, second try.'], 'only the newest answer waits');
  refuse = false;
  sql.prepare("UPDATE service_mail SET next_at = ? WHERE sent_at IS NULL AND substr(id, 1, 14) = 'support-reply-'").run(new Date(Date.now() - 1000).toISOString());
  const cron = async () => { const jobs = []; await worker.scheduled(fiveMinutes(), mailEnv, { waitUntil: (job) => jobs.push(job) }); await Promise.all(jobs); };
  await cron();
  await cron();
  const second = outbox.filter((message) => message.text.includes('second try'));
  assert.equal(second.length, 1, 'sent once by the 5-minute run');
  assert.ok(second[0].text.startsWith('Dear Aoife, second try.'), 'a reply with its own greeting gets no second one');
  assert.ok(!outbox.some((message) => message.text.includes('first try')));
  // Through the company Gmail bridge the answer goes to the same address.
  const gmailEnv = { ...env, GRADHARBOUR_ACCOUNT_ORIGIN: site, GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40), GRADHARBOUR_PUBLIC_EMAIL: 'team@gradharbour.example' };
  answer = await staff(path, { reply: 'By the bridge.' }, 200, gmailEnv);
  assert.deepEqual([answer.emailed, answer.emailKind], [false, 'reply']);
  assert.match(answer.emailNote, /few minutes/);
  const claimed = await (await worker.fetch(new Request(site + '/api/bridge/claim', { method: 'POST', body: JSON.stringify({ quota: 100, calendar: false }),
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + 'k'.repeat(40), 'CF-Connecting-IP': '192.0.2.200' } }), gmailEnv)).json();
  const bridged = claimed.jobs.find((job) => job.text.includes('By the bridge.'));
  assert.deepEqual([bridged.to, bridged.subject], [['jobs.customer@example.net'], 'Re: My CV']);
  // With no sender at all the reply is saved and the screen is told no email went.
  answer = await staff(path, { reply: 'No sender now.' }, 200, { ...env, GRADHARBOUR_ACCOUNT_ORIGIN: site });
  assert.deepEqual([answer.message.reply, answer.emailed], ['No sender now.', false]);
  assert.match(answer.emailNote, /no email sender/i);
  // A customer who asked for deletion and then wrote to us is still answered.
  sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c1', ?)").run(stamp);
  answer = await staff(path, { reply: 'Your account will be deleted this week.' });
  assert.equal(answer.emailed, true);
  assert.equal(outbox.at(-1).to, 'jobs.customer@example.net');
  sql.exec("DELETE FROM service_deletion_requests");
  await staff('/api/staff/support/nothing', { reply: 'Hello' }, 404);
}

// customer deletion removes inbound rows
assert.ok(inbound("candidate_id = 'c1'").length >= 3);
sql.prepare("INSERT INTO inbound_mail (id, message_id, from_address, subject, body, candidate_id, received_at) VALUES ('keep', '<keep@example.com>', 'other@example.com', 's', 'b', 'c2', ?)").run(stamp);
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c1', ?)").run(stamp);
const origin = 'https://gradharbour.example';
const response = await worker.fetch(new Request(origin + '/api/staff/application-service/deletion', { method: 'POST', body: JSON.stringify({ candidateId: 'c1' }),
  headers: { origin, 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.9', 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' } }), { ...env, GRADHARBOUR_ACCOUNT_ORIGIN: origin });
assert.equal(response.status, 200, await response.clone().text());
const deletion = await readFile(new URL('./application-admin.mjs', import.meta.url), 'utf8');
assert.match(deletion, /'inbound_mail']/, 'inbound_mail is in the deletion list');
assert.equal(inbound("candidate_id = 'c1'").length, 0, 'c1 inbound rows deleted with the customer');
assert.equal(inbound("id = 'keep'").length, 1, 'other customers are untouched');
console.log('support inbox ok');
