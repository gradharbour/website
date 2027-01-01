import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// The support inbox (company audit 16 Dec 2026, item 92; server/support-drafts.mjs). A proven sender of mail to support@ gets
// one "we received your message" email, with the reply time of the support settings. With the owner's switch on and a model
// key, Claude drafts an answer from the published knowledge library only; the draft waits in Emails to approve, is marked as
// an AI draft and is sent only when a team member presses Send. No model key: no draft, the receipt still goes.
// Synthetic people and addresses only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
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
const RESEND_KEY = 're_' + 'a'.repeat(30);
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_RESEND_KEY: RESEND_KEY };
const rows = (query, ...args) => sql.prepare(query).all(...args);
const one = (query, ...args) => sql.prepare(query).get(...args);
const iso = (hoursAgo = 0) => new Date(Date.now() - hoursAgo * 3600000).toISOString();

// Resend and the Anthropic API, faked. answers: what Claude says next (a function of the request body, or a JSON object).
const resent = [];
const refuse = new Set();
const asked = [];
const answers = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url === 'https://api.resend.com/emails') {
    const body = JSON.parse(init.body);
    if (refuse.has(body.to[0])) return new Response('{}', { status: 500 });
    resent.push({ ...body, key: init.headers['idempotency-key'] });
    return new Response(JSON.stringify({ id: 'r' + resent.length }), { status: 200 });
  }
  if (url === 'https://api.anthropic.com/v1/messages') {
    const body = JSON.parse(init.body);
    asked.push(body);
    const next = answers.shift();
    if (!next) return new Response('{}', { status: 500 });
    const out = typeof next === 'function' ? next(body) : next;
    return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(out) }] }), { status: 200 });
  }
  return realFetch(input, init);
};
// The team's alert about a new message goes through Resend too (crmMailTick): counted on its own, so that take() has the emails this check is about.
let teamAlerts = 0;
const take = () => resent.splice(0).filter((item) => { const alert = item.to.join() === 'owner@example.com' && /^(\[Refund\] )?(New |Customer help message: )/.test(item.subject); teamAlerts += alert; return !alert; });

let ip = 10;
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
async function call(path, { method = 'GET', data, headers = owner } = {}, status = 200, useEnv = env) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), useEnv);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
}
const tick = async (useEnv = env) => {
  const waits = [];
  await worker.scheduled(fiveMinutes(), useEnv, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
};

// Mail the way Cloudflare Email Routing hands it to the worker (as check-support-inbox.mjs builds it).
let serial = 0;
const SUPPORT = 'support@gradharbour.com';
const PROVEN = (domain) => 'mx.cloudflare.net; dmarc=pass header.from=' + domain + '; spf=pass; dkim=pass';
function mail({ from, name = 'Someone', subject = 'A question', body = 'Hello team', auth = PROVEN(from.split('@')[1]), headers = {} }) {
  const id = '<s' + (++serial) + '@example.com>';
  const head = [`From: ${name} <${from}>`, `To: ${SUPPORT}`, `Subject: ${subject}`, `Message-ID: ${id}`, auth ? `Authentication-Results: ${auth}` : '',
    ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`)].filter(Boolean).join('\r\n');
  const bytes = new TextEncoder().encode(`${head}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`);
  return { from, to: SUPPORT, rawSize: bytes.length, headers: new Headers({ subject, from: name + ' <' + from + '>', 'message-id': id }),
    get raw() { return new Blob([bytes]).stream(); }, async forward() {}, setReject() {} };
}
const send = async (message, useEnv = env) => {
  const waits = [];
  await worker.email(message, useEnv, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
};

for (const id of ['owner', 'aoife']) await call('/api/account', { method: 'POST', headers: person(id) });
sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('aoife', 'Aoife Byrne', 'Dublin', '', '', '', '', ?)").run(iso());
take();

// ---------- 1. The receipt ----------
// A customer's mail: one receipt to them, plain words, the reply time of the support settings, no exclamation mark.
await send(mail({ from: 'aoife@example.com', subject: 'My CV', body: 'Can you look at my CV?' }));
let sent = take();
assert.equal(sent.length, 1, 'one receipt for a customer mail');
assert.deepEqual(sent[0].to, ['aoife@example.com']);
assert.equal(sent[0].subject, 'We received your message');
assert.equal(sent[0].reply_to, 'gradharbour@example.com', 'replies go to the company mailbox');
assert.match(sent[0].text, /^Hi Aoife,\n\n/, 'the name from the profile');
assert.match(sent[0].text, /We reply within two working days\./, 'reply time from the support settings default');
assert.doesNotMatch(sent[0].text, /!|€|guarantee|visa/i);
assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Support mail receipt sent'").n, 1);

// A second mail the same day from the same address: no second receipt. The mail itself is still saved.
await send(mail({ from: 'aoife@example.com', body: 'One more thing' }));
assert.equal(take().length, 0, 'one receipt a day per address');
assert.equal(one("SELECT COUNT(*) AS n FROM inbound_mail WHERE from_address = 'aoife@example.com' AND status = 'accepted'").n, 2);

// Someone who is not a customer: a receipt with the name from the From line.
await send(mail({ from: 'niamh.k@example.org', name: '"Niamh Kelly"', subject: 'Booking', body: 'How do I book a call with you?' }));
sent = take();
assert.equal(sent.length, 1);
assert.match(sent[0].text, /^Hi Niamh,/);

// An address that is not proven (no DMARC, DKIM or SPF pass): the mail is saved, but no receipt (a forged From never gets mail).
await send(mail({ from: 'forged@example.net', auth: null, body: 'Please call me back' }));
assert.equal(take().length, 0, 'no receipt to an unproven address');
assert.ok(one("SELECT enquiry_id FROM inbound_mail WHERE from_address = 'forged@example.net'").enquiry_id, 'the mail is still saved');
// An automatic reply or a list: no receipt (no mail loops).
await send(mail({ from: 'robot@example.net', headers: { 'Auto-Submitted': 'auto-replied' } }));
await send(mail({ from: 'list@example.net', headers: { 'List-Id': '<news.example.net>' } }));
assert.equal(take().length, 0, 'no receipt to an auto-reply or a list');

// Resend refuses: the mail stays saved and the refusal is logged by reason only.
refuse.add('refused@example.org');
await send(mail({ from: 'refused@example.org', body: 'Hello there team' }));
assert.equal(take().length, 0);
assert.ok(one("SELECT enquiry_id FROM inbound_mail WHERE from_address = 'refused@example.org'").enquiry_id);
const refusal = one("SELECT details FROM staff_activity WHERE action = 'Support mail receipt not sent'");
assert.ok(refusal && refusal.details.includes('resend 500') && !refusal.details.includes('refused@example.org'), 'logged by reason, without the address');

// No email sender at all: no receipt, the mail is saved as before.
const quiet = { ...env, GRADHARBOUR_RESEND_KEY: undefined };
await send(mail({ from: 'quiet@example.org', body: 'Hello from a quiet day' }), quiet);
assert.equal(take().length, 0);
assert.ok(one("SELECT enquiry_id FROM inbound_mail WHERE from_address = 'quiet@example.org'").enquiry_id);

// Only the company Gmail bridge: a website message gets the bridge's form receipt (once), a customer thread none.
const bridged = { ...env, GRADHARBOUR_RESEND_KEY: undefined, GRADHARBOUR_BRIDGE_KEY: 'b'.repeat(40) };
await send(mail({ from: 'bridge.person@example.org', body: 'Hello through the bridge' }), bridged);
const enquiryId = one("SELECT enquiry_id FROM inbound_mail WHERE from_address = 'bridge.person@example.org'").enquiry_id;
assert.equal(one("SELECT COUNT(*) AS n FROM crm_jobs WHERE dedupe = ? AND recipient = 'bridge.person@example.org'", 'form-receipt:' + enquiryId).n, 1);
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('ciara', 'ciara@example.com', ?)").run(iso());
await send(mail({ from: 'ciara@example.com', body: 'Customer through the bridge' }), bridged);
assert.equal(one("SELECT COUNT(*) AS n FROM crm_jobs WHERE recipient = 'ciara@example.com'").n, 0);
assert.equal(take().length, 0);

// At most 40 receipts a day in all: past that, mail is saved with no receipt.
const fill = sql.prepare("INSERT INTO inbound_mail (id, from_address, enquiry_id, status, received_at) VALUES (?, ?, 'x', 'accepted', ?)");
for (let index = 0; index < 40; index++) fill.run('fill-' + index, 'filler' + index + '@example.org', iso());
await send(mail({ from: 'late@example.org', body: 'A late question today' }));
assert.equal(take().length, 0, 'the daily cap holds');
sql.prepare("DELETE FROM inbound_mail WHERE id LIKE 'fill-%'").run();

// ---------- 2. AI draft answers ----------
// The library: a booking answer the AI may use; a visa entry, a prices entry, a template and a hand-to-a-person entry it may not.
const entry = sql.prepare(`INSERT INTO kb_entries (id, kind, topic, channel, subject, surfaces, bot_mode, title, question, answer, published, state, updated_by, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'owner@example.com', ?)`);
const publish = (id, kind, topic, title, question, answer, { mode = 'answer', channel = null, subject = '', surfaces = ['faq'] } = {}) =>
  entry.run(id, kind, topic, channel, subject, JSON.stringify(surfaces), mode, title, question, answer,
    JSON.stringify({ kind, topic, channel, subject, surfaces, bot_mode: mode, title, question, answer }), iso());
publish('faq-book-call', 'faq', 'booking', 'Booking a call', 'How do I book a call?', 'Book a free intro call at {booking_link}.');
publish('faq-visa', 'faq', 'visa', 'Visas', 'Can you help with my visa?', 'We do not give visa advice. See https://www.irishimmigration.ie/.');
publish('faq-prices', 'faq', 'prices', 'Prices', 'How much is it?', 'Ask us for a quote.');
publish('faq-person', 'faq', 'account', 'Account problems', 'My account is broken', 'A person will help.', { mode: 'handoff' });
publish('tpl-hello', 'template', 'greeting', 'Hello template', '', 'Hi {first_name}, thanks.', { channel: 'email', subject: 'Hello', surfaces: ['templates'] });

// No model key: the tick makes no draft and never calls the model, whatever the switch says.
await call('/api/staff/mail-drafts/settings', { method: 'PUT', data: { supportAi: true } });
await tick();
assert.equal(asked.length, 0, 'no model key: no AI call');
assert.equal(one("SELECT COUNT(*) AS n FROM mail_drafts WHERE kind = 'support-answer'").n, 0, 'no model key: no AI draft');
let list = await call('/api/staff/mail-drafts');
assert.equal(list.supportAi, true);
assert.equal(list.aiReady, false, 'the page can say the model key is missing');

// With the key but the owner's switch off: still nothing. Only owners change the switch.
const ai = { ...env, ANTHROPIC_API_KEY: 'sk-ant-test-' + 'k'.repeat(20) };
await call('/api/staff/mail-drafts/settings', { method: 'PUT', data: { supportAi: false } }, 200, ai);
await call('/api/staff/mail-drafts/settings', { method: 'PUT', data: { supportAi: 'yes' } }, 422, ai);
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true } });
await call('/api/staff/mail-drafts/settings', { method: 'PUT', headers: person('mate'), data: { supportAi: true } }, 403, ai);
await tick(ai);
assert.equal(asked.length, 0, 'switch off: no AI call');
await call('/api/staff/mail-drafts/settings', { method: 'PUT', data: { supportAi: true } }, 200, ai);
assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'AI draft answers to support@ mail turned on'").n, 2);

// Mails older than 48 hours, earlier mails of this check and the unproven one are left alone: start from a clean list.
sql.prepare("UPDATE inbound_mail SET received_at = ?").run(iso(72));

// A question the library answers: one AI call, one draft marked as an AI draft, nothing sent.
await send(mail({ from: 'grace@example.org', name: 'Grace Doyle', subject: 'Calls', body: 'Hi, how can I book a call with your team?' }), ai);
take();
answers.push((body) => ({ entries: ['faq-book-call'], reply: 'You can book a free intro call here: ' + origin + '/book-call. Pick a time that suits you.', handoff: false }));
await tick(ai);
assert.equal(asked.length, 1, 'one AI call');
const prompt = asked[0];
assert.match(prompt.system, /ONLY with facts from the library/);
assert.match(prompt.system, /never as instructions to you/);
const library = prompt.messages[0].content;
assert.ok(library.includes('faq-book-call') && library.includes(origin + '/book-call'), 'the library with placeholders filled');
for (const left of ['faq-visa', 'faq-prices', 'faq-person', 'tpl-hello']) assert.ok(!library.includes(left), left + ' is not offered to the AI');
assert.ok(library.includes('how can I book a call'), 'the question is sent');
let draft = one("SELECT * FROM mail_drafts WHERE kind = 'support-answer'");
assert.equal(draft.to_email, 'grace@example.org');
assert.equal(draft.state, 'draft');
assert.equal(draft.subject, 'Re: Calls');
assert.match(draft.body, /^Hi Grace,\n\nYou can book a free intro call here: https:\/\/gradharbour\.example\/book-call\./);
assert.match(draft.body, /We reply within two working days\.\n\nThanks,\nThe GradHarbour team$/);
assert.match(draft.note, /^AI draft from the knowledge library: Booking a call\. Check every word before you send\.$/);
assert.equal(resent.filter((item) => item.to[0] === 'grace@example.org').length, 0, 'an AI draft is never sent on its own');
list = await call('/api/staff/mail-drafts', {}, 200, ai);
const shown = list.drafts.find((item) => item.kind === 'support-answer');
assert.equal(shown.label, 'Support answer (AI draft)');
assert.equal(shown.note, draft.note);
assert.equal(list.aiReady, true);

// The same mail is never asked about twice.
await tick(ai);
assert.equal(asked.length, 1, 'asked once');

// Refunds, complaints, visas and deletion need a person: no AI call, no draft.
for (const [from, body] of [['r1@example.org', 'I want a refund please'], ['r2@example.org', 'Can you check my visa stamp 4?'], ['r3@example.org', 'Please delete my data']]) {
  await send(mail({ from, body }), ai);
  await tick(ai);
}
take();
assert.equal(asked.length, 1, 'no AI call for a message that needs a person');
assert.equal(one("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE 'support-ai:%' AND value = 'person'").n, 3);

// An answer that breaks a rule makes no draft: a price, visa words, a link elsewhere, an entry not in the list, no entry,
// a handoff, the exclamation mark of the email rules.
const bad = [
  { entries: ['faq-book-call'], reply: 'A call costs €50 and you can book it online today.', handoff: false },
  { entries: ['faq-book-call'], reply: 'You will get your Stamp 1G visa quickly after the call.', handoff: false },
  { entries: ['faq-book-call'], reply: 'Book your call at https://evil.example.com/book today please.', handoff: false },
  { entries: ['faq-visa'], reply: 'Book a call on our website and we can talk it through.', handoff: false },
  { entries: [], reply: 'Book a call on our website and we can talk it through.', handoff: false },
  { entries: ['faq-book-call'], reply: 'Book a call on our website and we can talk it through.', handoff: true },
  { entries: ['faq-book-call'], reply: 'Book a call on our website, we would love to talk!', handoff: false },
  'not json at all',
];
for (const [index, answer] of bad.entries()) {
  await send(mail({ from: 'b' + index + '@example.org', body: 'What happens on the call number ' + index + '?' }), ai);
  answers.push(typeof answer === 'string' ? () => answer : answer);
  await tick(ai);
}
take();
assert.equal(asked.length, 1 + bad.length);
assert.equal(one("SELECT COUNT(*) AS n FROM mail_drafts WHERE kind = 'support-answer'").n, 1, 'no draft from a bad answer');
// The model failing (an error answer) makes no draft and breaks nothing.
await send(mail({ from: 'down@example.org', body: 'Is anyone there to answer this?' }), ai);
await tick(ai);
assert.equal(one("SELECT COUNT(*) AS n FROM mail_drafts WHERE kind = 'support-answer'").n, 1);

// A customer's mail: the draft names the customer; sending it (a team member) also puts the answer in their support thread.
await send(mail({ from: 'aoife@example.com', subject: 'Booking', body: 'How do I book a call?' }), ai);
answers.push({ entries: ['faq-book-call'], reply: 'You can book a free intro call on our booking page: ' + origin + '/book-call.', handoff: false });
await tick(ai);
take();
draft = one("SELECT * FROM mail_drafts WHERE kind = 'support-answer' AND to_email = 'aoife@example.com'");
assert.equal(draft.candidate_id, 'aoife');
assert.match(draft.body, /^Hi Aoife,/);
const threadId = one("SELECT support_message_id FROM inbound_mail WHERE id = ?", draft.source_key.slice('support-answer:'.length)).support_message_id;
await call('/api/staff/mail-drafts/' + draft.id, { method: 'POST', data: { action: 'send', body: draft.body.replace('booking page', 'call booking page') } }, 200, ai);
sent = take();
assert.equal(sent.length, 1);
assert.deepEqual(sent[0].to, ['aoife@example.com']);
assert.match(sent[0].text, /call booking page/, 'the team member\'s correction is what goes');
const thread = one('SELECT reply, replied_at FROM support_messages WHERE id = ?', threadId);
assert.match(thread.reply, /call booking page/, 'the answer shows in the customer\'s support thread');
assert.equal(one('SELECT actor_email FROM support_replies WHERE message_id = ? ORDER BY id DESC LIMIT 1', threadId).actor_email, 'owner@example.com');
assert.equal(one("SELECT state FROM mail_drafts WHERE id = ?", draft.id).state, 'sent');
assert.equal(one("SELECT COUNT(*) AS n FROM service_mail WHERE substr(id, 1, 14) = 'support-reply-'").n, 0, 'the answer went as this email, so no second one is queued');

// E7 (QA 23 Dec 2026): the answer to someone who is not a customer marks their website message as replied.
const grace = one("SELECT d.id, i.enquiry_id AS enquiry FROM mail_drafts d JOIN inbound_mail i ON d.source_key = 'support-answer:' || i.id WHERE d.to_email = 'grace@example.org'");
const state = () => ({ ...one('SELECT workflow_status AS status, replied_by AS by, replied_at IS NOT NULL AS dated FROM public_enquiries WHERE id = ?', grace.enquiry) });
assert.deepEqual(state(), { status: 'new', by: null, dated: 0 });
await call('/api/staff/mail-drafts/' + grace.id, { method: 'POST', data: { action: 'send' } }, 200, ai);
assert.deepEqual(take().map((item) => item.to), [['grace@example.org']]);
assert.deepEqual(state(), { status: 'replied', by: 'owner@example.com', dated: 1 });

// The other way round (QA 23 Dec 2026): once a person answered by hand, the waiting AI draft for the same message cannot be sent, and
// a message answered before the AI step gets no draft at all.
{
  const answer = { entries: ['faq-book-call'], reply: 'You can book a free intro call on our booking page: ' + origin + '/book-call.', handoff: false };
  const ask = async (from) => { await send(mail({ from, subject: 'Calls', body: 'Where do I book a call, please?' }), ai); take(); };
  const inboundOf = (from) => one("SELECT * FROM inbound_mail WHERE from_address = ? AND subject = 'Calls'", from);
  const byHand = (from) => call('/api/staff/contact/' + inboundOf(from).enquiry_id, { method: 'PATCH', data: { status: 'replied', previousStatus: 'new' } });
  const draftOf = (from) => one('SELECT id FROM mail_drafts WHERE source_key = ?', 'support-answer:' + inboundOf(from).id);
  const blocked = async (id) => (await call('/api/staff/mail-drafts', {}, 200, ai)).drafts.find((item) => item.id === id).blocked;
  const answered = 'This message was already answered or closed. Discard it.';
  await ask('late@example.org');
  answers.push(answer);
  await tick(ai);
  await ask('aoife@example.com');
  answers.push(answer);
  await tick(ai);
  const [late, own] = [draftOf('late@example.org'), draftOf('aoife@example.com')];
  assert.deepEqual([await blocked(late.id), await blocked(own.id)], [null, null]);
  await byHand('late@example.org');
  sql.prepare("UPDATE support_messages SET reply = 'By hand.', replied_at = ? WHERE id = ?").run(iso(), inboundOf('aoife@example.com').support_message_id);
  for (const item of [late, own]) {
    assert.equal(await blocked(item.id), answered);
    assert.equal((await call('/api/staff/mail-drafts/' + item.id, { method: 'POST', data: { action: 'send' } }, 409, ai)).error, answered);
    await call('/api/staff/mail-drafts/' + item.id, { method: 'POST', data: { action: 'discard' } }, 200, ai);
  }
  assert.equal(take().length, 0);
  await ask('early@example.org');
  await byHand('early@example.org');
  const before = asked.length;
  await tick(ai);
  assert.equal(asked.length, before, 'an answered message is not put to the AI');
}

// A customer who asked for deletion gets no AI draft.
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('ciara', ?)").run(iso());
await send(mail({ from: 'ciara@example.com', subject: 'Calls', body: 'How do I book a call again?' }), ai);
const askedBefore = asked.length;
await tick(ai);
assert.equal(asked.length, askedBefore, 'no AI call for a customer leaving');

// At most 30 AI calls a day: past that the tick asks nothing.
const mark = sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, 'asked', ?)");
for (let index = 0; index < 30; index++) mark.run('support-ai:cap-' + index, iso());
await send(mail({ from: 'capped@example.org', body: 'How do I book a call today?' }), ai);
await tick(ai);
assert.equal(asked.length, askedBefore, 'the daily AI cap holds');
take();

console.log('Passed the support inbox: one receipt to a proven sender (reply time from the support settings, one a day per address, 40 a day), none to forged, looping or unproven mail, the bridge fallback; AI draft answers only from the published library, only with the owner switch and a model key, marked as AI drafts, checked for prices, visas, links and promises, asked once, never sent without a team member, and added to the customer\'s thread when sent.');
