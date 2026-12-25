import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// WhatsApp (server/whatsapp.mjs, docs/WHATSAPP.md): the number as one setting, Meta's signed webhook, the automatic
// assistant answering only from published library entries, handoff to the team with an alert, STOP, and the staff inbox.
// Meta and Anthropic are stubbed; synthetic people only.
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
const SECRET = 's'.repeat(32);
const VERIFY = 'v'.repeat(24);
const PHONE_ID = '1234567890';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_WHATSAPP_NUMBER: '+353894072044', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example',
  WHATSAPP_APP_SECRET: SECRET, WHATSAPP_VERIFY_TOKEN: VERIFY, WHATSAPP_PHONE_NUMBER_ID: PHONE_ID, GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40) };
const origin = 'https://gradharbour.example';
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
const desk = person('desk');
const stranger = person('nobody');
const stamp = new Date().toISOString();
sql.prepare("INSERT INTO booking_access (email, enabled, updated_at, role, granted_by) VALUES ('akshay@example.com', 1, ?, 'admin', 'owner@example.com'), ('desk@example.com', 1, ?, 'bookings', 'owner@example.com')").run(stamp, stamp);
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  try { return JSON.parse(text); } catch { return text; }
}

// Meta and Anthropic stubs.
const graph = [];
const anthropic = [];
let graphAnswer = () => new Response(JSON.stringify({ messages: [{ id: 'wamid.out' + graph.length }] }), { status: 200 });
let aiAnswer = () => new Response(JSON.stringify({ content: [{ text: '{"entry": null, "reply": "", "handoff": true}' }] }), { status: 200 });
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url.startsWith('https://graph.facebook.com/')) { graph.push({ url, init, body: JSON.parse(init.body) }); return graphAnswer(); }
  if (url.startsWith('https://api.anthropic.com/')) { anthropic.push(JSON.parse(init.body)); return aiAnswer(); }
  throw new Error('Unexpected fetch ' + url);
};

let counter = 0;
function hook(messages, { phoneId = PHONE_ID, statuses = [], name = 'Riya Test' } = {}) {
  return { object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp',
    metadata: { phone_number_id: phoneId }, contacts: messages.map((item) => ({ wa_id: item.from, profile: { name } })), messages, statuses } }] }] };
}
const text = (from, body, id = 'wamid.in' + (++counter)) => ({ from, id, timestamp: '1', type: 'text', text: { body } });
async function post(payload, { secret = SECRET, status = 200 } = {}) {
  const body = JSON.stringify(payload);
  const signature = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
  const response = await worker.fetch(new Request(origin + '/api/whatsapp/webhook', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature, 'CF-Connecting-IP': '203.0.113.' + (ip++ % 250 + 1) }, body }), env);
  assert.equal(response.status, status, await response.clone().text());
  return response;
}
const chatOf = (waId) => sql.prepare('SELECT * FROM wa_chats WHERE wa_id = ?').get(waId);
const outOf = (waId) => sql.prepare("SELECT m.* FROM wa_messages m JOIN wa_chats c ON c.id = m.chat_id WHERE c.wa_id = ? AND m.direction = 'out' ORDER BY m.created_at, m.rowid").all(waId);
const lastOut = (waId) => outOf(waId).at(-1);
function entry(id, fields) {
  const published = { kind: 'faq', topic: 'booking', surfaces: ['bot'], bot_mode: 'answer', title: id, question: '', answer: '', short: '', match: '', ...fields };
  sql.prepare(`INSERT INTO kb_entries (id, kind, topic, surfaces, bot_mode, title, answer, short, match, published, state, updated_by, updated_at)
    VALUES (?, 'faq', 'booking', ?, ?, ?, ?, ?, ?, ?, 'published', 'owner@example.com', ?)`)
    .run(id, JSON.stringify(published.surfaces), published.bot_mode, published.title, published.answer, published.short, published.match, JSON.stringify(published), stamp);
}

// ---------- 1. The number is one setting ----------
let info = await call('/api/site-info');
assert.equal(info.whatsappUrl, 'https://wa.me/353894072044', 'the hosting number until Operations saves one');
assert.equal(info.whatsappNumber, '+353 89 407 2044', 'written the Irish way for people to read');
let view = await call('/api/staff/whatsapp', { headers: owner });
assert.equal(view.number.source, 'host');
assert.equal(view.number.display, '+353 89 407 2044');
assert.equal(view.canSettings, true);
const settings = (patch = {}) => ({ number: '', bot: true, ai: false, handoffTo: [], updatedAt: view.settings.updatedAt, ...patch });
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: admin, data: settings({ number: '+353871112222' }) }, 403);
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: desk, data: settings({ number: '+353871112222' }) }, 403);
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: owner, data: settings({ number: '12345' }) }, 422);
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: owner, data: settings({ handoffTo: ['outsider@example.com'] }) }, 422);
view = await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: owner, data: settings({ number: '087 111 2222', handoffTo: ['desk@example.com'] }) });
assert.equal(view.number.number, '+353871112222', 'an Irish 08x number gets +353');
assert.equal(view.number.source, 'operations');
assert.equal(view.number.updatedBy, 'owner@example.com');
info = await call('/api/site-info');
assert.equal(info.whatsappUrl, 'https://wa.me/353871112222', 'the website follows the number saved in Operations');
assert.equal(info.whatsappNumber, '+353 87 111 2222');
// A save from an old copy of the settings is refused.
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: owner, data: { ...settings(), updatedAt: null } }, 409);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Changed WhatsApp settings: number%'").get().n, 1);
// Admins and booking staff see the tab but cannot change settings; strangers get nothing.
assert.equal((await call('/api/staff/whatsapp', { headers: admin })).canSettings, false);
assert.equal((await call('/api/staff/whatsapp', { headers: desk })).canSettings, false);
await call('/api/staff/whatsapp', { headers: stranger }, 403);

// ---------- 2. Meta's webhook ----------
assert.equal(await call('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=' + VERIFY + '&hub.challenge=abc123'), 'abc123');
await call('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong-token-wrong-token&hub.challenge=abc123', {}, 403);
await post(hook([text('353861234567', 'hello')]), { secret: 'x'.repeat(32), status: 401 });
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM wa_messages').get().n, 0, 'an unsigned post saves nothing');
await post(hook([text('353861234567', 'hello')], { phoneId: '999' }));
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM wa_messages').get().n, 0, 'a message for another number is ignored');

// ---------- 3. Answers from the library ----------
entry('book-call', { title: 'Booking a call', match: 'book a call, booking, intro call', short: 'Pick a time here: {booking_link}' });
entry('call-length', { title: 'How long is the call', match: 'how long', short: 'The call takes {call_minutes} minutes, {booking_hours}. We answer {support_hours}, {reply_time}.' });
entry('next-open', { title: 'When do you open', match: 'when do you open', short: 'We open {next_open}.' });
entry('old-service', { title: 'An old service', match: 'old service', short: 'We still sell it.', kind: 'service', service_id: 'retired' });
entry('refunds', { title: 'Refunds', match: 'refund', short: 'A founder will look at this.', bot_mode: 'handoff' });
entry('draft-only', { title: 'Not on WhatsApp', match: 'visa', short: 'Visa answer', surfaces: ['faq'] });
// Not connected yet: the reply is kept and marked not sent.
const riya = '353861234567';
await post(hook([text(riya, 'Can I book a call please?', 'wamid.fixed1')]));
let out = lastOut(riya);
assert.equal(out.status, 'not-sent');
assert.equal(out.error, 'WhatsApp is not connected yet');
assert.match(out.body, /^Hi, this is GradHarbour's automatic assistant\. Reply PERSON/);
assert.match(out.body, /Pick a time here: https:\/\/gradharbour\.example\/book-call$/);
assert.equal(out.kb_entry, 'book-call');
assert.equal(chatOf(riya).name, 'Riya Test');
// Meta sends the same message again: nothing new is saved or answered.
await post(hook([text(riya, 'Can I book a call please?', 'wamid.fixed1')]));
assert.equal(outOf(riya).length, 1);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM wa_messages WHERE direction = 'in'").get().n, 1);
// Connected: the reply goes through the Cloud API, without the introduction the second time.
env.WHATSAPP_TOKEN = 't'.repeat(40);
await post(hook([text(riya, 'What about booking for next week')]));
out = lastOut(riya);
assert.equal(out.status, 'sent');
assert.equal(out.body, 'Pick a time here: https://gradharbour.example/book-call');
assert.equal(graph.at(-1).url, 'https://graph.facebook.com/v21.0/' + PHONE_ID + '/messages');
assert.equal(graph.at(-1).body.to, riya);
assert.equal(graph.at(-1).init.headers.authorization, 'Bearer ' + env.WHATSAPP_TOKEN);
// Delivery statuses move the message forward; an older status never moves it back.
await post(hook([], { statuses: [{ id: out.wa_message_id, status: 'read' }] }));
await post(hook([], { statuses: [{ id: out.wa_message_id, status: 'delivered' }] }));
assert.equal(lastOut(riya).status, 'read');
// A Meta error is kept on the message.
graphAnswer = () => new Response(JSON.stringify({ error: { message: 'Synthetic refusal' } }), { status: 400 });
await post(hook([text(riya, 'booking again')]));
assert.equal(lastOut(riya).status, 'failed');
assert.equal(lastOut(riya).error, 'Synthetic refusal');
graphAnswer = () => new Response(JSON.stringify({ messages: [{ id: 'wamid.out' + graph.length }] }), { status: 200 });
// Pictures and voice notes get a request to type.
await post(hook([{ from: riya, id: 'wamid.img1', type: 'image', image: { id: 'm1' } }]));
assert.match(lastOut(riya).body, /^I can only read typed messages here/);
assert.equal(sql.prepare("SELECT body FROM wa_messages WHERE wa_message_id = 'wamid.img1'").get().body, '[image]');

// ---------- 4. Handoff to a person ----------
// Booking and support facts come from their settings. A service that is not on sale in code is never offered.
const ana = '353868888888';
await post(hook([text(ana, 'how long does it take')], { name: 'Ana Test' }));
assert.ok(lastOut(ana).body.endsWith('The call takes 30 minutes, Monday to Friday, 10:00 to 18:00 Irish time. '
  + 'We answer Monday to Friday, 10:00 to 18:00 Irish time, within two working days.'), lastOut(ana).body);
await post(hook([text(ana, 'old service')], { name: 'Ana Test' }));
assert.equal(chatOf(ana).handoff_reason, 'No answer in the library');
const before = sql.prepare("SELECT COUNT(*) AS n FROM crm_jobs WHERE dedupe LIKE 'wa-handoff:%'").get().n;
// An entry with a placeholder the site cannot fill is never sent: no answer, so a person takes it.
const sam = '353869999999';
await post(hook([text(sam, 'when do you open')], { name: 'Sam Test' }));
assert.equal(chatOf(sam).state, 'waiting');
assert.equal(chatOf(sam).handoff_reason, 'No answer in the library');
assert.match(lastOut(sam).body, /I have passed it to our team/);
assert.ok(!outOf(sam).some((item) => item.body.includes('{next_open}')));
// While it waits, the assistant stays quiet.
await post(hook([text(sam, 'booking please')], { name: 'Sam Test' }));
assert.equal(outOf(sam).length, 1);
// Asking for a person, and an entry set to "Hand to a person", both hand over.
const lee = '353865555555';
await post(hook([text(lee, 'Can I talk to a person')], { name: 'Lee Test' }));
assert.equal(chatOf(lee).handoff_reason, 'Asked for a person');
const kim = '353864444444';
await post(hook([text(kim, 'I want a refund')], { name: 'Kim Test' }));
assert.equal(chatOf(kim).handoff_reason, 'Library: Refunds');
// An entry not shown on WhatsApp replies is not used.
const ava = '353863333333';
await post(hook([text(ava, 'visa question')], { name: 'Ava Test' }));
assert.equal(chatOf(ava).state, 'waiting');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM crm_jobs WHERE dedupe LIKE 'wa-handoff:%'").get().n, before + 4, 'one alert per handoff');
// The alert goes to the handoff list, with the last message, when the Gmail bridge claims it.
const claim = await call('/api/bridge/claim', { method: 'POST', data: { quota: 100, calendar: false }, headers: { Authorization: 'Bearer ' + env.GRADHARBOUR_BRIDGE_KEY } });
const alerts = claim.jobs.filter((job) => job.subject.startsWith('WhatsApp needs a person'));
assert.equal(alerts.length, 5);
assert.deepEqual(alerts.find((job) => job.subject.includes('Lee Test')).to, ['desk@example.com']);
assert.match(alerts.find((job) => job.subject.includes('Lee Test')).text, /Why: Asked for a person[\s\S]*Can I talk to a person[\s\S]*\/staff#whatsapp/);
// The assistant off: every new message goes to the team.
view = await call('/api/staff/whatsapp', { headers: owner });
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: owner, data: { number: view.number.number, bot: false, ai: false, handoffTo: ['desk@example.com'], updatedAt: view.settings.updatedAt } });
const noa = '353862222222';
await post(hook([text(noa, 'book a call')], { name: 'Noa Test' }));
assert.equal(chatOf(noa).handoff_reason, 'The automatic assistant is off');
view = await call('/api/staff/whatsapp', { headers: owner });
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: owner, data: { number: view.number.number, bot: true, ai: false, handoffTo: ['desk@example.com'], updatedAt: view.settings.updatedAt } });

// ---------- 5. STOP and START ----------
await post(hook([text(riya, 'STOP')]));
assert.equal(chatOf(riya).opted_out, 1);
assert.match(lastOut(riya).body, /^You will not get any more messages/);
const afterStop = outOf(riya).length;
await post(hook([text(riya, 'booking')]));
assert.equal(outOf(riya).length, afterStop, 'nothing is sent after STOP');
await post(hook([text(riya, 'START')]));
await post(hook([text(riya, 'booking')]));
assert.equal(chatOf(riya).opted_out, 0);
assert.equal(lastOut(riya).body, 'Pick a time here: https://gradharbour.example/book-call');

// ---------- 6. The staff inbox ----------
view = await call('/api/staff/whatsapp', { headers: desk });
assert.equal(view.counts.waiting, 6);
assert.equal(view.chats[0].state, 'waiting', 'chats waiting for a person come first');
assert.ok(view.replies.some((item) => item.id === 'book-call' && item.words.includes('book a call')));
assert.ok(!view.replies.some((item) => item.id === 'draft-only'));
let lee1 = view.chats.find((chat) => chat.waId === lee);
let detail = await call('/api/staff/whatsapp/chats/' + lee1.id, { headers: desk });
assert.deepEqual(detail.messages.map((item) => item.author), ['customer', 'bot']);
// Take, with a stale copy refused.
let chat = (await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: desk, data: { action: 'take', version: lee1.version } })).chat;
assert.equal(chat.state, 'human');
assert.equal(chat.assignedTo, 'desk@example.com');
await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: admin, data: { action: 'take', version: lee1.version } }, 409);
// Give it to a teammate; only people on the team. An email about it goes only when emails for each task are on in Settings (24 Dec 2026).
sql.exec("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('tasks', '{\"assignMail\":true}', 'owner@example.com', 'x')");
await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: desk, data: { action: 'assign', to: 'outsider@example.com', version: chat.version } }, 422);
chat = (await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: desk, data: { action: 'assign', to: 'akshay@example.com', version: chat.version } })).chat;
assert.equal(chat.assignedTo, 'akshay@example.com');
// QA 23 Dec 2026 (E6): the teammate who is given a chat gets one email about it. Taking a chat, or giving it to yourself, sends none.
const teamJobs = () => sql.prepare("SELECT dedupe, recipient, done_at AS doneAt FROM crm_jobs WHERE dedupe LIKE 'wa-handoff:%' AND recipient IS NOT NULL ORDER BY created_at, rowid").all().map((row) => ({ ...row }));
const bridge = async () => (await call('/api/bridge/claim', { method: 'POST', data: { quota: 100, calendar: false }, headers: { Authorization: 'Bearer ' + env.GRADHARBOUR_BRIDGE_KEY } })).jobs;
assert.deepEqual(teamJobs().map((job) => job.recipient), ['akshay@example.com']);
let mails = (await bridge()).filter((job) => /Lee Test/.test(job.subject));
assert.deepEqual(mails.map((job) => [job.to, job.subject]), [[['akshay@example.com'], 'WhatsApp chat given to you: Lee Test']]);
assert.match(mails[0].text, /Can I talk to a person[\s\S]*\/staff#whatsapp/);
chat = (await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: desk, data: { action: 'assign', to: 'akshay@example.com', version: chat.version } })).chat;
assert.equal(teamJobs().length, 1, 'given to the person who has it already: no second email');
// A chat a teammate has needs a reply while the customer's message is the newest one.
const seen = async () => { const all = await call('/api/staff/whatsapp', { headers: desk }); return { chat: all.chats.find((item) => item.waId === lee), counts: all.counts }; };
let now6 = await seen();
assert.equal(now6.chat.needsReply, true, 'taken but not answered');
assert.deepEqual([now6.counts.waiting, now6.counts.human, now6.counts.needsReply], [5, 1, 6]);
// Reply: sent through the Cloud API under the teammate's name in the log; the assistant stays quiet afterwards. A reply that names
// one of our tools goes out as "our team" (Deepak, 23 Dec 2026: how we work is ours alone).
const reply = await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: admin, data: { action: 'reply', text: 'Hi Lee, Akshay here. Apply Desk needs your phone number.', version: chat.version } });
assert.equal(reply.sent.status, 'sent');
assert.equal(reply.sent.author, 'akshay@example.com');
assert.equal(graph.at(-1).body.text.body, 'Hi Lee, Akshay here. Our team needs your phone number.');
await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: admin, data: { action: 'reply', text: '', version: reply.chat.version } }, 422);
now6 = await seen();
assert.deepEqual([now6.chat.needsReply, now6.counts.needsReply], [false, 5], 'answered');
// A thumbs-up is no question: nothing is sent, nothing needs a reply.
const outBefore = outOf(lee).length;
await post(hook([{ from: lee, id: 'wamid.react1', type: 'reaction', reaction: { message_id: 'x', emoji: '+1' } }], { name: 'Lee Test' }));
assert.equal((await seen()).chat.needsReply, false);
assert.equal(teamJobs().length, 1);
// Two messages in one post, then a third: the chat needs a reply again and the teammate gets one email.
await post(hook([text(lee, 'booking'), text(lee, 'It is urgent')], { name: 'Lee Test' }));
await post(hook([text(lee, 'Are you there?')], { name: 'Lee Test' }));
assert.equal(outOf(lee).length, outBefore);
assert.equal(lastOut(lee).author, 'akshay@example.com', 'no assistant reply while a teammate has the chat');
now6 = await seen();
assert.deepEqual([now6.chat.needsReply, now6.chat.state, now6.counts.needsReply, now6.counts.waiting], [true, 'human', 6, 5]);
assert.equal(teamJobs().length, 2, 'one email for each time the customer writes back');
mails = (await bridge()).filter((job) => /Lee Test/.test(job.subject));
assert.deepEqual(mails.map((job) => [job.to, job.subject]), [[['akshay@example.com'], 'WhatsApp: Lee Test wrote again']]);
assert.match(mails[0].text, /Are you there\?/);
// Answered before the bridge ran: the email is skipped. A reply WhatsApp refused is no answer.
const say6 = async (words, headers = admin) => { const { chat: at } = await call('/api/staff/whatsapp/chats/' + lee1.id, { headers });
  return call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers, data: { action: 'reply', text: words, version: at.version } }); };
await say6('Here I am.');
await post(hook([text(lee, 'Thanks, and one more thing')], { name: 'Lee Test' }));
graphAnswer = () => new Response(JSON.stringify({ error: { message: 'Synthetic refusal' } }), { status: 400 });
await say6('This one is refused.');
assert.equal((await seen()).chat.needsReply, true, 'a refused reply did not reach them');
graphAnswer = () => new Response(JSON.stringify({ messages: [{ id: 'wamid.out' + graph.length }] }), { status: 200 });
await say6('Go on.');
assert.equal(teamJobs().length, 3);
assert.equal((await bridge()).filter((job) => /Lee Test/.test(job.subject)).length, 0, 'already answered');
// The teammate left the team: the people on the handoff list are told, so the chat does not go quiet.
await post(hook([text(lee, 'Still there?')], { name: 'Lee Test' }));
sql.exec("UPDATE booking_access SET enabled = 0 WHERE email = 'akshay@example.com'");
mails = (await bridge()).filter((job) => /Lee Test/.test(job.subject));
assert.deepEqual(mails.map((job) => job.to), [['desk@example.com']]);
sql.exec("UPDATE booking_access SET enabled = 1 WHERE email = 'akshay@example.com'");
// Hand back to the assistant: it answers again.
chat = (await call('/api/staff/whatsapp/chats/' + lee1.id, { headers: admin })).chat;
chat = (await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: admin, data: { action: 'release', version: chat.version } })).chat;
assert.equal(chat.state, 'bot');
await post(hook([text(lee, 'booking')], { name: 'Lee Test' }));
assert.equal(lastOut(lee).kb_entry, 'book-call');
// Close; a new message opens it again for the assistant.
chat = (await call('/api/staff/whatsapp/chats/' + lee1.id, { headers: admin })).chat;
chat = (await call('/api/staff/whatsapp/chats/' + lee1.id, { method: 'POST', headers: admin, data: { action: 'close', version: chat.version } })).chat;
assert.equal(chat.state, 'closed');
// A reaction, a sticker or a number change does not open it and gets no answer (QA 23 Dec 2026). It is kept.
const quietBefore = outOf(lee).length;
for (const kind of ['reaction', 'sticker', 'system']) await post(hook([{ from: lee, id: 'wamid.' + kind, type: kind }], { name: 'Lee Test' }));
assert.equal(chatOf(lee).state, 'closed');
assert.equal(outOf(lee).length, quietBefore);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM wa_messages WHERE body IN ('[reaction]', '[sticker]', '[system]')").get().n, 4);
await post(hook([text(lee, 'booking')], { name: 'Lee Test' }));
assert.equal(chatOf(lee).state, 'bot');
// H14 (QA 23 Dec 2026): the message and the time on the chat are saved together. When the second write fails nothing is kept, so
// WhatsApp's next try is a new message and is answered.
sql.exec("CREATE TRIGGER wa_break BEFORE UPDATE OF last_in_at ON wa_chats BEGIN SELECT RAISE(ABORT, 'broken'); END");
const quiet = console.error;
console.error = () => {};
await post(hook([text(lee, 'booking', 'wamid.half')], { name: 'Lee Test' }), { status: 503 });
console.error = quiet;
sql.exec('DROP TRIGGER wa_break');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM wa_messages WHERE wa_message_id = 'wamid.half'").get().n, 0);
await post(hook([text(lee, 'booking', 'wamid.half')], { name: 'Lee Test' }));
assert.equal(outOf(lee).length, quietBefore + 2, 'answered on the second try');
// One post can bring messages from two people. When saving the second one fails, the first is already kept and WhatsApp's next try
// skips it, so it has to be answered now.
{
  const [ann, bob] = ['353862000001', '353862000002'];
  const both = hook([text(ann, 'booking', 'wamid.pair1'), text(bob, 'booking', 'wamid.pair2')], { name: 'Pair Test' });
  sql.exec("CREATE TRIGGER wa_break BEFORE INSERT ON wa_messages WHEN NEW.wa_message_id = 'wamid.pair2' BEGIN SELECT RAISE(ABORT, 'broken'); END");
  console.error = () => {};
  await post(both, { status: 503 });
  console.error = quiet;
  sql.exec('DROP TRIGGER wa_break');
  assert.equal(outOf(ann).length, 1, 'the first person is answered although the second message failed');
  await post(both);
  assert.deepEqual([outOf(ann).length, outOf(bob).length], [1, 1], 'the next try answers only the second person');
  // WhatsApp can deliver one message twice at the same moment, even in the same millisecond: it is answered once.
  const RealDate = Date;
  const frozen = RealDate.now();
  globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [frozen])); } static now() { return frozen; } };
  try {
    const twice = hook([text(ann, 'booking', 'wamid.twice')], { name: 'Pair Test' });
    await post(twice);
    await post(twice);
  } finally { globalThis.Date = RealDate; }
  assert.equal(outOf(ann).length, 2, 'the same message twice in one millisecond gets one answer');
}
// The 24-hour window: after it, a free reply is refused.
sql.prepare("UPDATE wa_chats SET last_in_at = '2026-01-01T00:00:00.000Z' WHERE wa_id = ?").run(kim);
const kimChat = (await call('/api/staff/whatsapp', { headers: desk })).chats.find((item) => item.waId === kim);
assert.equal(kimChat.windowOpen, false);
await call('/api/staff/whatsapp/chats/' + kimChat.id, { method: 'POST', headers: desk, data: { action: 'reply', text: 'Hello', version: kimChat.version } }, 422);
await call('/api/staff/whatsapp/chats/wa-00000000-0000-0000-0000-000000000000', { headers: desk }, 404);
await call('/api/staff/whatsapp/chats/' + kimChat.id, { headers: stranger }, 403);
assert.ok(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action IN ('Took a WhatsApp chat', 'Replied on WhatsApp', 'WhatsApp chat given to a teammate')").get().n >= 3);

// ---------- 7. AI answers (only when turned on and a key is set) ----------
view = await call('/api/staff/whatsapp', { headers: owner });
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: owner, data: { number: view.number.number, bot: true, ai: true, handoffTo: ['desk@example.com'], updatedAt: view.settings.updatedAt } });
const zoe = '353861111111';
await post(hook([text(zoe, 'When can we speak?')], { name: 'Zoe Test' }));
assert.equal(anthropic.length, 0, 'no key, no AI call');
assert.equal(chatOf(zoe).state, 'waiting');
env.ANTHROPIC_API_KEY = 'a'.repeat(40);
aiAnswer = () => new Response(JSON.stringify({ content: [{ text: '{"entry": "book-call", "reply": "You can pick a call time on our booking page.", "handoff": false}' }] }), { status: 200 });
const max = '353867777777';
await post(hook([text(max, 'When can we speak?')], { name: 'Max Test' }));
assert.equal(anthropic.length, 1);
assert.ok(!JSON.stringify(anthropic[0].messages).includes('Refunds'), 'handoff entries are not offered to the AI');
assert.match(lastOut(max).body, /You can pick a call time on our booking page\.$/);
assert.equal(lastOut(max).kb_entry, 'book-call');
// An AI reply with a price, or naming no listed entry, is never sent.
aiAnswer = () => new Response(JSON.stringify({ content: [{ text: '{"entry": "book-call", "reply": "It costs €99.", "handoff": false}' }] }), { status: 200 });
const pia = '353868888888';
await post(hook([text(pia, 'What does it cost to speak?')], { name: 'Pia Test' }));
assert.equal(chatOf(pia).state, 'waiting');
assert.ok(!outOf(pia).some((item) => item.body.includes('€')));

// ---------- 8. Automations see handoffs ----------
const rules = await call('/api/staff/automations', { headers: owner });
assert.equal(rules.events['whatsapp.handoff'].label, 'WhatsApp chat needs a person');

// ---------- 9. The screens (QA 23 Dec 2026) ----------
const screen = await readFile(new URL('../dist/staff-whatsapp.js', import.meta.url), 'utf8');
assert.match(screen, /text\.value = fill\(item\.body, \{ name: chat\.name \}\)/, 'E12: a template is filled like an email reply');
assert.match(screen, /import \{[^}]*\bfill\b[^}]*\} from '\/staff-crm-kit\.js'/);
assert.match(screen, /chat\.state === 'human' && chat\.needsReply \? chip\('Needs a reply'/, 'E6: the chat list shows it');
assert.match(await readFile(new URL('../dist/staff-inbox.js', import.meta.url), 'utf8'), /waiting: row\.needsReply/);

console.log('Passed: WhatsApp number setting, signed webhook, library answers, handoff with alerts, STOP, staff inbox, AI guardrails, automation event.');
