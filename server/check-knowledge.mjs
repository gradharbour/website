import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// Operations > Workflow > Knowledge library (docs/superpowers/specs/2026-12-10-workflow-tab-design.md): admins and owners
// save drafts, only owners publish, archive, roll back or load the starter library. The publish gate refuses prices,
// unknown placeholders, outside links, promises outside policies and unticked policies. Every change is versioned.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
const admin = as('mate', 'mate@example.com');
let ip = 0;
async function request(path, { method = 'GET', data, headers = owner } = {}) {
  return worker.fetch(new Request(origin + path, { method, body: data ? JSON.stringify(data) : undefined,
    headers: { origin, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}), ...headers } }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const library = (headers = owner) => call('/api/staff/knowledge', { headers });
const entry = async (id) => (await library()).entries.find((item) => item.id === id);
const save = (id, data, headers = owner, status = 200) => call('/api/staff/knowledge/' + id, { method: 'PUT', data, headers }, status);
const act = (id, action, data, headers = owner, status = 200) => call('/api/staff/knowledge/' + id + '/' + action, { method: 'POST', data, headers }, status);
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true } });

// 1. Starter library: owners load it as drafts; loading twice adds nothing; admins may not load it.
assert.deepEqual((await library()).entries, []);
await call('/api/staff/knowledge/seed', { method: 'POST', data: {}, headers: admin }, 403);
const seeded = await call('/api/staff/knowledge/seed', { method: 'POST', data: {} });
assert(seeded.added >= 20, 'the starter library has the FAQ, policies, services, facts and templates');
const all = (await library()).entries;
assert.equal(all.length, seeded.added);
assert(all.every((item) => item.state === 'draft' && item.published === null));
assert.deepEqual((await call('/api/staff/knowledge/seed', { method: 'POST', data: {} })).added, 0);
for (const id of ['refunds', 'data-use', 'visa-questions', 'booking-call', 'reply', 'book-call', 'fit-check', 'whatsapp-hello',
  'application-support', 'linkedin']) assert(all.some((item) => item.id === id), 'seed has ' + id);
assert.deepEqual(all.filter((item) => item.kind === 'service').map((item) => item.id).sort(), ['application-support', 'hr-outreach', 'linkedin', 'linkedin-posts'], 'only the services on offer');
assert.equal(all.find((item) => item.id === 'visa-questions').bot_mode, 'handoff');
// The starter library says what the site says since #91: the team picks the roles, the customer does not approve each one.
for (const id of ['who-decides', 'job-logins', 'how-we-apply', 'job-accounts', 'interview-guarantee', 'never-invent', 'pause-withdraw',
  'search-plan']) assert(all.some((item) => item.id === id), 'seed has ' + id);
assert(!all.some((item) => item.id === 'approve-each'), 'the old "Do I approve each application?" answer is gone');
for (const item of all) {
  const words = [item.title, item.question, item.answer, item.short].join(' ');
  assert(!/you approve|approve that job|roles you approve/i.test(words), item.id + ' still says the customer approves each job');
}
for (const id of ['who-decides', 'job-logins', 'cost', 'refunds', 'booking-call', 'contact']) {
  assert(all.find((item) => item.id === id).match.length > 0, id + ' has words that bring it up on WhatsApp');
}
assert.equal(all.find((item) => item.id === 'job-accounts').legal_anchor, '/terms#job-accounts');
assert.equal(all.find((item) => item.id === 'interview-guarantee').legal_anchor, '/refunds');
// GradHarbour is for people in every country: both answers about places say so, and the FAQ page says the same (QA 23 Dec 2026, I10).
const places = all.find((item) => item.id === 'countries').answer;
assert.equal(places, 'Any country. Tell us where you want to work and our team searches there.');
assert((await readFile(new URL('../dist/faq.html', import.meta.url), 'utf8')).includes(places), 'the FAQ page gives the same answer');
for (const item of all) assert.doesNotMatch([item.title, item.answer, item.short].join(' '), /Ireland only|only in Ireland|jobs in Ireland/i, item.id);
for (const item of all) assert.deepEqual(item.problems, [], item.id + ' passes the gate: ' + item.problems.join('; '));

// 2. Admins save drafts but cannot publish.
const faq = await entry('who-for');
const edited = await save('who-for', { ...faq, answer: 'Anyone looking for a job in Ireland.' }, admin);
assert.equal(edited.entry.version, faq.version + 1);
assert.equal(edited.entry.updated_by, 'mate@example.com');
await act('who-for', 'publish', { version: edited.entry.version }, admin, 403);

// 3. Stale version: the second of two saves from the same version is refused, and nothing is overwritten.
const stale = await save('who-for', { ...faq, answer: 'Someone else wrote this.' }, owner, 409);
assert.match(stale.error, /Someone else changed this entry/);
assert.equal((await entry('who-for')).answer, 'Anyone looking for a job in Ireland.');

// 4. Publish blocked: a price, an outside link, an unknown placeholder. The live snapshot stays empty.
const current = await entry('who-for');
const bad = await save('who-for', { ...current, answer: 'Only €49! See https://evil.example/offer or {mystery}.' });
assert(bad.entry.problems.includes('Prices stay off the site'));
assert(bad.entry.problems.includes('Link not allowed: evil.example'));
assert(bad.entry.problems.includes('Unknown placeholder {mystery}'));
const blocked = await act('who-for', 'publish', { version: bad.entry.version }, owner, 422);
assert(blocked.problems.includes('Prices stay off the site'));
assert.equal((await entry('who-for')).published, null);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM kb_versions').get().n, 0);

// 5. A promise word is refused outside policies; a policy needs its legal page and the Terms tick.
const promise = await save('who-for', { ...(await entry('who-for')), answer: 'We guarantee you an interview.' });
assert(promise.entry.problems.some((text) => /promise/i.test(text)));
const refunds = await entry('refunds');
assert.equal(refunds.kind, 'policy');
await act('refunds', 'publish', { version: refunds.version }, owner, 422);
// Terms ticked but its numbers (the 14-day refund) not confirmed: still refused.
await act('refunds', 'publish', { version: refunds.version, checkedTerms: true }, owner, 422);
const ticked = await act('refunds', 'publish', { version: refunds.version, checkedTerms: true, checkedNumbers: refunds.numbers });
assert.equal(ticked.entry.state, 'published');
assert.equal(ticked.entry.published.answer, refunds.answer);

// 6. Publish: a version row, the library version goes up, the activity row names the entry, not the text.
const good = await save('who-for', { ...(await entry('who-for')), answer: 'Anyone looking for a job in Ireland, first role or a step up.' });
const published = await act('who-for', 'publish', { version: good.entry.version });
assert.equal(published.entry.state, 'published');
assert.equal(published.entry.has_changes, false);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM kb_versions WHERE entry_id = 'who-for' AND action = 'publish'").get().n, 1);
assert.equal(JSON.parse(sql.prepare("SELECT value FROM kb_meta WHERE key = 'library'").get().value), 2);
const activity = sql.prepare("SELECT action, subject_id AS subject, details FROM staff_activity WHERE action = 'Published knowledge entry' ORDER BY id DESC").get();
assert.equal(activity.subject, 'who-for');
assert.doesNotMatch(JSON.stringify(activity), /first role or a step up/);
assert.equal((await library()).library, 2);

// 7. Editing a published entry keeps the live snapshot until the next publish; roll back restores an older one.
const v1 = (await entry('who-for')).published.answer;
const changed = await save('who-for', { ...(await entry('who-for')), answer: 'Graduates and career changers in Ireland.' });
assert.equal(changed.entry.state, 'published');
assert.equal(changed.entry.has_changes, true);
assert.equal(changed.entry.published.answer, v1);
const second = await act('who-for', 'publish', { version: changed.entry.version });
assert.equal(second.entry.published.answer, 'Graduates and career changers in Ireland.');
const history = (await call('/api/staff/knowledge/who-for/history')).versions;
assert.deepEqual(history.map((row) => row.action), ['publish', 'publish']);
const first = history.at(-1).version;
await act('who-for', 'rollback', { version: second.entry.version, to: first }, admin, 403);
const rolled = await act('who-for', 'rollback', { version: second.entry.version, to: first });
assert.equal(rolled.entry.published.answer, v1);
assert.equal((await call('/api/staff/knowledge/who-for/history')).versions[0].action, 'rollback');

// 8. Archive takes an entry out of use; export holds only published entries, never drafts or archived ones.
const archived = await act('refunds', 'archive', { version: (await entry('refunds')).version });
assert.equal(archived.entry.state, 'archived');
const exported = await request('/api/staff/knowledge/export');
assert.equal(exported.status, 200);
assert.match(exported.headers.get('content-disposition'), /attachment; filename="gradharbour-knowledge.json"/);
const file = JSON.parse(await exported.text());
assert.deepEqual(file.entries.map((item) => item.id), ['who-for']);
assert.equal(file.entries[0].answer, v1);

// 9. A new entry from Operations: a bad id or kind is refused; a template may use person placeholders.
await save('Bad Id!', { version: 0, kind: 'faq', topic: 'other', title: 'x', answer: 'y' }, owner, 422);
await save('new-entry', { version: 0, kind: 'nonsense', topic: 'other', title: 'x', answer: 'y' }, owner, 422);
const created = await save('hello-template', { version: 0, kind: 'template', topic: 'greeting', channel: 'email', subject: 'Hello',
  title: 'Hello', answer: 'Hi {first_name}, book here: {booking_link}' }, admin);
assert.deepEqual(created.entry.problems, []);
await save('hello-template', { version: 0, kind: 'template', topic: 'greeting', channel: 'email', title: 'Again', answer: 'x' }, admin, 409);
// An email template follows the email rules before it is published: an automation that uses it would fail on each customer (QA 23 Dec 2026,
// F9). The rules are for what is sent, the subject and the answer, not for the title the team sees.
for (const [subject, answer, problem] of [['Hello', 'Great news! We have started your job search.', /exclamation mark/], ['Good news!', 'We have started.', /exclamation mark/],
  ['Hello', 'We guarantee an answer soon.', /promise/]]) {
  const broken = await save('loud-template', { version: (await entry('loud-template'))?.version || 0, kind: 'template', topic: 'other', channel: 'email', subject, title: 'Loud!', answer }, admin);
  assert.match(broken.entry.problems.join('; '), problem);
  await act('loud-template', 'publish', { version: broken.entry.version }, owner, 422);
}
const quiet = await save('loud-template', { version: (await entry('loud-template')).version, kind: 'template', topic: 'other', channel: 'email', subject: 'Hello',
  title: 'Loud!', answer: 'We have started your job search.' }, admin);
assert.deepEqual(quiet.entry.problems, []);
await act('loud-template', 'publish', { version: quiet.entry.version });
sql.exec("DELETE FROM kb_versions WHERE entry_id = 'loud-template'; DELETE FROM kb_entries WHERE id = 'loud-template';");
const faqPerson = await save('faq-person', { version: 0, kind: 'faq', topic: 'other', title: 'Hi', answer: 'Hi {first_name}' }, admin);
assert(faqPerson.entry.problems.includes('Unknown placeholder {first_name}'));

// 10. The gate on its own: money patterns.
const source = await readFile(new URL('./copy-rules.mjs', import.meta.url), 'utf8') + await readFile(new URL('./knowledge.mjs', import.meta.url), 'utf8');
const { knowledgeProblems } = runInNewContext(source + '\n;({ knowledgeProblems });', { SERVICE_ACCESS: new Map([['cv-rewrite', 'CV Rewrite']]), URL });
const gate = (answer) => knowledgeProblems({ kind: 'faq', topic: 'other', title: 'T', answer }, { hosts: ['gradharbour.example'] });
for (const text of ['€49', '£ 20', '$5', '49 EUR', '120 euros', 'EUR 300', '30usd']) assert(gate(text).includes('Prices stay off the site'), text);
for (const text of ['A 30-minute call', 'Up to 90 days', '2 rounds of revisions', 'https://gradharbour.example/book-call']) assert.deepEqual([...gate(text)], [], text);

// 11. Review fixes: a price written after the number; a backslash link (browsers read it as a slash); a roll back over a
// saved draft needs the owner to say the draft may go.
for (const text of ['Now only 49€', '49 €.', '49,00 €']) assert(gate(text).includes('Prices stay off the site'), text);
assert(gate('https://evil.example\\.gradharbour.example/x').includes('Link not allowed: evil.example'));
const pending = await save('who-for', { ...(await entry('who-for')), answer: 'An unpublished draft.' });
assert.equal(pending.entry.has_changes, true);
const kept = await act('who-for', 'rollback', { version: pending.entry.version, to: first }, owner, 409);
assert.match(kept.error, /unpublished changes/);
assert.equal((await entry('who-for')).answer, 'An unpublished draft.');
const discarded = await act('who-for', 'rollback', { version: pending.entry.version, to: first, discardDraft: true });
assert.equal(discarded.entry.published.answer, v1);
assert.equal(discarded.entry.has_changes, false);

// 12. Typed live values are refused, and the message names the placeholder. Shared copy rules run by surface.
const body = (extra) => ({ version: 0, kind: 'faq', topic: 'other', title: 'A question', surfaces: ['faq'], ...extra });
const problemsOf = async (id, extra) => (await save(id, body(extra))).entry.problems;
env.GRADHARBOUR_WHATSAPP_NUMBER = '+353894072044';
for (const [index, [answer, use]] of [['A 30-minute call', '{call_minutes}'], ['We open at 10:00', '{booking_hours} or {support_hours}'],
  ['Open Monday to Friday', '{booking_hours} or {support_hours}'], ['Text 089 407 2044', '{whatsapp_number} or {whatsapp_link}'],
  ['Write to gradharbour@gmail.com', '{company_email}'], ['Kept for 90 days', '{retention_days}'], ['We reply within two working days', '{reply_time}']].entries()) {
  const list = await problemsOf('typed-' + index, { answer });
  assert.equal(list.length, 1, answer + ': ' + list.join('; '));
  assert(list[0].startsWith('Use ' + use + ' instead of "'), list[0]);
}
assert.deepEqual(await problemsOf('rule-page', { answer: 'Our bot applies for you.' }), ['Do not say applications are automated or sent by a bot']);
assert.deepEqual(await problemsOf('rule-agents', { answer: 'Our bot applies for you.', surfaces: ['agents'] }), [], 'agent notes are not customer copy');
assert.equal((await problemsOf('rule-wa', { answer: 'Book a visa check with us.', surfaces: ['bot'] })).length, 1);
// The patterns follow the live setting, not a fixed list.
await call('/api/staff/crm/settings', { method: 'PUT', data: { key: 'booking', value: { days: [1, 2, 3, 4, 5], start: '10:00', end: '18:00', minutes: 45, buffer: 0,
  noticeHours: 12, bookableDays: 14, blocked: [], dailyCap: 20, calendar: true, reminders: true, busy: true } } });
assert.deepEqual((await entry('typed-0')).problems, []);
assert.equal((await problemsOf('typed-45', { answer: 'A 45 minute call' })).length, 1);

// 13. Numbers in a WhatsApp answer are listed, and publishing needs the owner to confirm exactly those.
const counted = (await save('numbers', body({ answer: 'You get 2 rounds, 100% yours, in {retention_days} days.', surfaces: ['bot'] }))).entry;
assert.deepEqual(counted.numbers, ['2', '100%']);
assert.deepEqual(counted.problems, []);
for (const checkedNumbers of [undefined, true, ['2'], ['2', '50%']]) {
  const refused = await act('numbers', 'publish', { version: counted.version, checkedNumbers }, owner, 422);
  assert.deepEqual(refused.problems, ['Tick: these numbers are right (2; 100%)']);
}
await act('numbers', 'publish', { version: counted.version, checkedNumbers: ['2', '100%'] });
assert.deepEqual((await entry('typed-45')).numbers, [], 'only WhatsApp answers list their numbers');

// 14. Reply templates merge by id: Settings items, with published library templates on top.
const templates = async (headers = owner) => (await call('/api/staff/crm/templates', { headers })).templates;
const before = await templates();
assert.deepEqual(before.map((item) => item.id), ['reply', 'book-call', 'fit-check', 'whatsapp-hello'], 'drafts change nothing');
const reply = await entry('reply');
await act('reply', 'publish', { version: (await save('reply', { ...reply, title: 'Library reply', subject: 'About {site}',
  answer: 'Hi {first_name}, calls last {call_minutes} minutes: {booking_link}' })).entry.version });
let merged = await templates();
assert.deepEqual(merged.map((item) => item.id), ['reply', 'book-call', 'fit-check', 'whatsapp-hello'], 'publishing one never drops the others');
assert.deepEqual(merged[0], { id: 'reply', name: 'Library reply', channel: 'email', subject: 'About https://gradharbour.example',
  body: 'Hi {first_name}, calls last 45 minutes: https://gradharbour.example/book-call' });
assert.deepEqual(merged.slice(1), before.slice(1));
// A saved draft over a published entry is not served; a library-only template comes last.
await save('reply', { ...(await entry('reply')), answer: 'Unpublished words' });
await act('hello-template', 'publish', { version: (await save('hello-template', { ...(await entry('hello-template')), surfaces: ['templates'] })).entry.version });
merged = await templates();
assert.match(merged[0].body, /45 minutes/);
assert.equal(merged.at(-1).id, 'hello-template');
// No template placeholder reaches the browser unless it is about the person.
for (const item of merged) for (const [token] of (item.subject + item.body).matchAll(/\{[a-z_]+\}/g)) assert(['{first_name}', '{name}', '{email}'].includes(token), item.id + ' ' + token);
// Archiving takes the template away, even one that was only ever in Settings before.
await act('fit-check', 'archive', { version: (await entry('fit-check')).version });
assert.deepEqual((await templates()).map((item) => item.id), ['reply', 'book-call', 'whatsapp-hello', 'hello-template']);
// Bot system messages are never offered to staff, and a second WhatsApp template is refused until go-live.
const system = { version: 0, kind: 'template', topic: 'greeting', channel: 'whatsapp', title: 'Stopped', answer: 'You will get no more messages.' };
await act('stop-text', 'publish', { version: (await save('stop-text', { ...system, surfaces: ['bot-system'] })).entry.version });
assert(!(await templates()).some((item) => item.id === 'stop-text'));
const extra = await save('wa-extra', { ...system, surfaces: ['templates'] });
await act('wa-extra', 'publish', { version: extra.entry.version }, owner, 422);
assert.match(extra.entry.problems[0], /only whatsapp-hello/);
// The WhatsApp one is filled for a chat, which has no email address: refused as in Settings (QA 23 Dec 2026, E12).
const hello = await entry('whatsapp-hello');
const withEmail = await save('whatsapp-hello', { ...hello, answer: 'Hi {first_name}, we have {email} for you.' });
assert.deepEqual(withEmail.entry.problems, ['A WhatsApp chat has no email address. Take out {email}']);
await act('whatsapp-hello', 'publish', { version: withEmail.entry.version }, owner, 422);
await save('whatsapp-hello', { ...withEmail.entry, answer: hello.answer });
await act('whatsapp-hello', 'publish', { version: (await entry('whatsapp-hello')).version });
assert.deepEqual((await templates()).filter((item) => item.channel === 'whatsapp').map((item) => item.id), ['whatsapp-hello']);
// Someone who answers messages but cannot open the library still gets the merged templates.
await call('/api/staff/access', { method: 'PUT', data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
assert.equal((await templates(as('desk', 'desk@example.com'))).length, 4);

// 15. "Copy current templates into the library": one draft each, nothing overwritten, problems listed, never aborted.
await call('/api/staff/crm/settings', { method: 'PUT', data: { key: 'templates', value: { items: [
  { id: 'reply', name: 'Reply to a message', channel: 'email', subject: 'Hello', body: 'Settings words' },
  { id: 'price-note', name: 'Price note', channel: 'email', subject: 'Price', body: 'It costs €49.' },
  { id: 'thanks', name: 'Thanks', channel: 'email', subject: 'Thanks', body: 'Hi {first_name}, thanks.' }] } } });
const replyVersion = (await entry('reply')).version;
await call('/api/staff/knowledge/import-templates', { method: 'POST', data: {}, headers: admin }, 403);
const copied = await call('/api/staff/knowledge/import-templates', { method: 'POST', data: {} });
assert.equal(copied.added, 2);
assert.deepEqual(copied.kept, [{ id: 'reply', title: 'Reply to a message', differs: true }]);
assert.deepEqual(copied.problems, [{ id: 'price-note', title: 'Price note', problems: ['Prices stay off the site', 'Take out the currency sign'] }]);
assert.equal((await entry('reply')).version, replyVersion);
assert.deepEqual([(await entry('thanks')).state, (await entry('thanks')).answer], ['draft', 'Hi {first_name}, thanks.']);
const again = await call('/api/staff/knowledge/import-templates', { method: 'POST', data: {} });
assert.deepEqual([again.added, again.kept.length, again.kept.find((item) => item.id === 'thanks').differs], [0, 3, false]);

// 16. Code facts: the first starter load acknowledges them. After a release that changes one, owners see which entries to
// review until one of them acknowledges it. Nothing acknowledged: every fact counts.
let view = await library();
assert.equal(view.facts.acknowledged, true);
assert.deepEqual(view.services, { noEntry: [], notOnSale: [] }, 'every service on sale has an entry');
const ackRow = () => JSON.parse(sql.prepare("SELECT value FROM kb_meta WHERE key = 'facts_ack'").get().value);
const old = ackRow();
sql.prepare("UPDATE kb_meta SET value = ? WHERE key = 'facts_ack'").run(JSON.stringify({ hash: '0'.repeat(16), facts: { ...old.facts, retentionDays: 60 } }));
view = await library(admin);
assert.deepEqual([view.facts.acknowledged, view.facts.changed], [false, ['retentionDays']]);
assert(view.facts.review.some((item) => item.id === 'data-use') && !view.facts.review.some((item) => item.id === 'booking-call'));
await call('/api/staff/knowledge/facts-ack', { method: 'POST', data: { hash: view.facts.hash }, headers: admin }, 403);
await call('/api/staff/knowledge/facts-ack', { method: 'POST', data: { hash: '0'.repeat(16) } }, 409);
await call('/api/staff/knowledge/facts-ack', { method: 'POST', data: { hash: view.facts.hash } });
assert.deepEqual(ackRow(), old);
assert.equal((await library()).facts.acknowledged, true);
sql.exec("DELETE FROM kb_meta WHERE key = 'facts_ack'");
view = await library();
assert.deepEqual(view.facts.changed, ['area', 'retentionDays', 'services', 'booking', 'support']);
await call('/api/staff/knowledge/seed', { method: 'POST', data: {} });
assert.equal((await library()).facts.acknowledged, false, 'a later load of the starter library does not hide the notice');
await act('linkedin', 'archive', { version: (await entry('linkedin')).version });
await save('old-service', { version: 0, kind: 'service', topic: 'services', service_id: 'retired', title: 'Retired service', answer: 'x' });
assert.deepEqual((await library()).services, { noEntry: ['LinkedIn Profile Optimisation'], notOnSale: ['Retired service'] });

console.log('Passed: knowledge library seed, drafts, owner-only publish, gate, stale versions, history, rollback, archive, export, typed live values, number checks, merged reply templates, template copy and changed code facts.');
