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
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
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
  'application-support', 'job-search', 'interview-prep', 'cv-rewrite', 'linkedin', 'career-launch']) assert(all.some((item) => item.id === id), 'seed has ' + id);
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
const ticked = await act('refunds', 'publish', { version: refunds.version, checkedTerms: true });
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
const faqPerson = await save('faq-person', { version: 0, kind: 'faq', topic: 'other', title: 'Hi', answer: 'Hi {first_name}' }, admin);
assert(faqPerson.entry.problems.includes('Unknown placeholder {first_name}'));

// 10. The gate on its own: money patterns.
const source = await readFile(new URL('./knowledge.mjs', import.meta.url), 'utf8');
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

console.log('Passed: knowledge library seed, drafts, owner-only publish, gate, stale versions, history, rollback, archive and export.');
