// What was archived or deleted on Operations > Database (server/data-page.mjs) keeps its row, with a mark. This check asks for the rest of the site: three made-up
// sites that differ in nothing but such records, one without any, one with archived ones and one with deleted ones of every kind.
//   deleted    every page of the team and of the customer answers as if they were not there, and no timed run sends, makes or tells anything about them
//   archived   the same for every list, badge and timed run. Only what happened still counts: the histories, the statistics and what a customer sees of their own (KEPT)
// Then what brings a record back by itself, and that 30 days later nothing of a deleted one is left in any table.
import assert from 'node:assert/strict';
import { staffReads } from '../scripts/staff-reads.mjs';
import { MARKED, WORDS, day, inside, iso, makeWorld, worker } from '../scripts/data-world.mjs';

const RealDate = Date;
// Always late in the evening: what is "today" for a page is then the same at every hour this check runs (30 December 2026: it failed after 21:00 only).
let clock = RealDate.parse(new RealDate().toISOString().slice(0, 10) + 'T22:00:00Z'), running = '';
// And always the evening before a working day: on days off nobody gets the email about their work (31 December 2026: it failed the day before New Year's Day).
for (let next = clock + 864e5; [0, 6].includes(new RealDate(next).getUTCDay()) || inside.holidays(new RealDate(next).getUTCFullYear()).has(new RealDate(next).toISOString().slice(0, 10)); next += 864e5) clock = next;
globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(clock); } static now() { return clock; } };
const names = ['use', 'del', 'arc'], sites = {}, emails = { use: [], del: [], arc: [] }, questions = { use: [], del: [], arc: [] }; // what leaves each site
globalThis.fetch = async (url, init) => {
  if (url === 'https://api.resend.com/emails') { emails[running].push(init.body); return Response.json({ id: 'email-1' }); }
  if (url === 'https://api.anthropic.com/v1/messages') { questions[running].push(init.body); return Response.json({ content: [{ text: '{"entries":[],"reply":"","handoff":true}' }] }); }
  return assert.fail('No other outside service is called: ' + url);
};
for (const name of names) {
  const site = sites[name] = await makeWorld(name === 'use' ? ['use'] : ['use', name]);
  // Everything the site does by itself is on: emails, drafts for leads and for questions.
  Object.assign(site.env, { ANTHROPIC_API_KEY: 'k'.repeat(30), GRADHARBOUR_RESEND_KEY: 're_' + 'k'.repeat(30) });
  for (const key of ['mail-drafts:funnel', 'mail-drafts:support-ai']) site.add('service_control', { key, value: 'on' });
  site.add('crm_settings', { key: 'company', value: JSON.stringify({ legalName: 'GradHarbour Ltd', croNumber: '', registeredAddress: '1 Example Street, Dublin', location: 'Dublin' }), updated_at: iso(-20), updated_by: 'owner@example.com' });
}
async function everySite(run) { const out = {}; for (const name of names) { running = name; out[name] = await run(sites[name], name); } return out; }

// ---------- Every page ----------
// Archived records still count here: [address, why].
const KEPT = [
  [/reporting|staff\/funnel|crm\/channels|staff\/workflow(\?customer=ada)?$|staff\/outreach(\/numbers|\/customers\/ada)?$/, 'statistics: what came and what was sent does not change when somebody tidies up'],
  [/candidates\/ada\/(file|timeline|progress)|roles\/ada-m1/, 'the history of a customer and of a role'],
  [/crm\/export/, 'the export has everything that is kept'],
  [/staff\/mailings/, 'who got an email with tips, and who can get one: a churned account still can, when they agreed'],
  [/work\/board\?person=all&done=30/, 'the column "Done": it was done'],
];
const reads = staffReads({ customer: 'ada', role: 'ada-m1', run: 'none', job: 1, email: 'person-use@example.net', from: day(-30), today: day(), to: day(14) }).filter((path) => !/engine\/runs\/none|scrapes\/1$|\/staff\/data/.test(path));
// What a customer still sees of their own after the team archived it.
const OWN = [/^\/api\/support$/, /^\/api\/progress$/];
const mine = ['/api/session', '/api/progress', '/api/support', '/api/sessions', '/api/application-service', '/api/me/details', '/api/me/reports', '/api/me/addresses', '/api/changes'];
// Numbers that are drawn anew each time say nothing.
const calm = (text) => text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'uuid').replace(/T\d{6}-[0-9A-Z]{8}/g, 'T');
// What somebody did today stays done when it is put away later: the numbers of today and the column "Done".
const withoutDone = (one) => { delete one.counts?.done; delete one.columns?.done; for (const person of Object.values(one.people || {})) delete person.done; };
function apart(a, b, path = '') {
  if (Object.is(a, b)) return '';
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    if (Array.isArray(a) && a.length !== b.length) return `${path}: ${a.length} and ${b.length} of them`;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) { const found = apart(a[key], b[key], path + '.' + key); if (found) return found; }
    return '';
  }
  return `${path}: ${JSON.stringify(a)?.slice(0, 90)} and ${JSON.stringify(b)?.slice(0, 90)}`;
}
const wrong = [], counted = new Set();
let known = 0; // Contacts is the address book: whoever churned is still somebody we know, and stands there
for (const [who, paths] of [['owner', reads], ['admin', reads], ['desk', reads], ['ada', mine]]) {
  for (const path of paths) {
    const { use, del, arc } = await everySite(async (site) => { try { return calm(JSON.stringify(await site.call(path, { who }))); } catch (error) { return JSON.stringify(calm(String(error.message))); } });
    const [plain, gone, kept] = [use, del, arc].map((text) => JSON.parse(text));
    if (path === '/api/staff/jobs-found' && plain.version) for (const one of [plain, gone, kept]) delete one.version; // the list of jobs is another one when a job was taken out
    if (path === '/api/staff/activity' && plain.activity) for (const one of [plain, gone, kept]) for (const line of one.activity) if (line.details) delete line.details.rows; // how long the exports above were
    if (path === '/api/staff/crm/people' && kept.people) { const n = kept.people.length; kept.people = kept.people.filter(({ email }) => email !== 'account-arc@example.net'); known += n - kept.people.length; for (const [name, number] of Object.entries(kept.counts)) if (number === plain.counts[name] + 1) kept.counts[name] -= 1; }
    const first = apart(plain, gone);
    if (/^\/api\/staff\/work(\/|$)/.test(path) && !/done=30/.test(path)) for (const one of [plain, kept]) withoutDone(one);
    const second = apart(plain, kept);
    if (first || del.includes(WORDS.del)) wrong.push(`deleted, ${who} ${path} ${first || 'names one'}`);
    const why = who === 'ada' ? OWN.find((address) => address.test(path)) : KEPT.find(([address]) => address.test(path));
    if (why && second) counted.add(why); else if (second || JSON.stringify(kept).includes(WORDS.arc)) wrong.push(`archived, ${who} ${path} ${second || 'names one'}`);
  }
}
assert.deepEqual(wrong, [], 'a page shows or counts a record that was put away: its query needs "shelf IS NULL", or for what happened "shelf IS NOT \'deleted\'"');
assert.equal(counted.size, KEPT.length + OWN.length, 'each of these still has the archived ones, or its line is not needed any more');
assert.equal(known, 2, 'an owner and an admin find somebody who churned in Contacts');
console.log('PASS ' + reads.length + ' addresses of the team, asked by three roles, and ' + mine.length + ' of a customer answer without what was deleted; archived records are only in histories, statistics and what a customer sees of their own');

// ---------- The timed runs ----------
const about = /-(del|arc)\b|(dele|arch)word/i;
const tables = sites.use.rows("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((row) => row.name);
const all = (site) => Object.fromEntries(tables.map((table) => [table, site.rows(`SELECT * FROM ${table}`)
  .filter((row) => !(table === 'automation_state' && row.key.startsWith('jobs-fill'))) // which job was looked at last
  .map((row) => calm(JSON.stringify(table === 'ops_runs' && row.job === 'backup' ? { ...row, detail: '' } : row)).replace(/(\\"rows\\":)\d+/, '$1'))])); // how much was saved or exported
const split = (rows, wanted) => Object.fromEntries(Object.entries(rows).map(([table, list]) => [table, list.filter((one) => about.test(one) === wanted).sort()]).filter(([, list]) => list.length));
async function timed(site, cron, at) {
  const waits = [];
  await worker.scheduled({ cron, scheduledTime: at }, site.env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
}
const before = await everySite(async (site) => split(all(site), true));
const began = iso(), from = new RealDate(clock), at = (days, hour, minute) => RealDate.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + days, hour, minute);
const ticks = (time, n) => Array.from({ length: n }, (_, i) => ['*/5 * * * *', time + (i + 1) * 300000]);
const same = async (what) => {
  const { use, del, arc } = await everySite(async (site) => all(site));
  for (const [name, one] of [['del', del], ['arc', arc]]) {
    assert.equal(apart(split(use, false), split(one, false)), '', `${what}: something was made or changed because of records that are ${name === 'del' ? 'deleted' : 'archived'}`);
    assert.equal(apart(before[name], split(one, true)), '', `${what}: something was made or changed about a record that is ${name === 'del' ? 'deleted' : 'archived'}`);
    assert.deepEqual(emails[name].map(calm), emails.use.map(calm), `${what}: the same emails go`);
    assert.deepEqual(questions[name], questions.use, `${what}: the same questions are asked`);
  }
};
for (const [cron, time] of [...ticks(clock, 3), ['15 * * * *', at(1, 3, 15)], ['0 7 * * *', at(1, 7, 0)], ['15 * * * *', at(1, 7, 15)], ['0 8 * * *', at(1, 8, 0)], ...ticks(at(1, 8, 0), 2), ['15 * * * *', at(1, 9, 15)]]) {
  clock = time;
  await everySite((site) => timed(site, cron, time));
  await same(cron + ' at ' + new RealDate(time).toISOString());
}
const { use } = sites;
assert.equal(use.rows("SELECT id FROM mail_drafts WHERE source_key NOT LIKE 'test:%'").length, 2, 'the drafts for a lead and for a missed call were made, for those in use');
assert.ok(emails.use.length >= 3, 'the emails of the morning went');
// The draft answers to emails, with the most in one go: a run of five minutes does one, when it has room.
await everySite((site) => inside.supportDrafts(site.env, began, { limit: 20 }));
await same('Draft answers');
assert.deepEqual(use.rows("SELECT key FROM automation_state WHERE key LIKE 'support-ai:%' ORDER BY key").map((row) => row.key), ['support-ai:in-use'], 'the one email that waits for an answer was looked at');
// What automation rules hear of, from the beginning on.
for (const [type, [, sql]] of Object.entries(inside.events)) {
  const heard = await everySite(async (site) => calm(JSON.stringify(site.rows(sql, '2020-01-01T00:00:00.000Z'))));
  assert.deepEqual([heard.del, heard.arc], [heard.use, heard.use], 'the event ' + type + ' tells of a record that was put away');
}
console.log('PASS the timed runs of a day and what automation rules hear: the same emails, drafts, questions and notes, whatever was archived or deleted');

// ---------- What brings a record back ----------
const { del, arc } = sites, shelf = (site, table, id) => site.row(`SELECT shelf FROM ${table} WHERE id = ?`, id).shelf;
for (const [site, mark, word] of [[del, 'del', 'deleted'], [arc, 'arc', 'archived']]) {
  running = mark;
  // Somebody writes again on WhatsApp, or on the website.
  const chat = 'w-bot-' + mark, { wa_id: number } = site.row('SELECT wa_id FROM wa_chats WHERE id = ?', chat);
  assert.equal(shelf(site, 'wa_chats', chat), word);
  assert.equal((await inside.chatMessage(site.env, { from: number, id: 'wam-again', type: 'text', text: { body: 'Hello again' } }, 'Chat')).chat.id, chat);
  assert.equal(shelf(site, 'wa_chats', chat), null, 'whoever writes is in the list again');
  assert.match(JSON.stringify(await site.call('/api/staff/whatsapp')), new RegExp(chat));
  const person = (email) => site.call('/api/staff/crm/people?q=' + email).then(({ people }) => people.map((one) => one.email));
  const email = `person-${mark}@example.net`;
  assert.deepEqual(await person(email), []);
  clock += 30000; // new forms are read at most every 20 seconds
  site.add('public_enquiries', { id: 'e-again', reply_email: email, message: 'Me again', created_at: iso(), customer_name: 'Person' });
  assert.deepEqual(await person(email), [email], 'a new form brings the contact back');
  // Somebody types or uploads what is on the shelf already: the answer says where it is. A list of contacts brings it back.
  site.put("UPDATE crm_people SET shelf = ?, shelf_at = ?, shelf_by = 'owner@example.com' WHERE email = ?", word, iso(), email);
  assert.match((await site.call('/api/staff/crm/people', { data: { email } }, 409)).error, new RegExp(`was ${word}\\. Put the record back on the Database page`));
  assert.match((await site.call('/api/staff/crm/companies', { data: { name: 'Company', domain: mark + '.example' } }, 409)).error, new RegExp(`was ${word}\\. Put the record back on the Database page`));
  const upload = await site.call('/api/staff/outreach/uploads', { data: { upload: 'list', kind: 'people', preview: false, boxes: { country: 'Ireland', sourceUrl: 'https://acme.ie/team', sourceOn: day(-1) }, rows: [{ email: `hr-${mark}@acme.ie`, name: 'Nora', title: 'HR Manager', company: 'Acme' }] } });
  assert.match(upload.rows[0].why, new RegExp(`It was ${word}\\. Put it back on the Database page`));
  assert.equal((await site.call('/api/staff/crm/imports', { method: 'POST', data: { fileName: 'fair.csv', kind: 'graduate', stage: 'prospect', rows: [{ email, name: 'Person Again' }] } })).updated, 1);
  assert.deepEqual(await person(email), [email], 'an import brings the contact back');
}
console.log('PASS who writes again is back in the list, and who adds a record that was put away is told where it is');

// ---------- After 30 days ----------
// The nightly run removes what was deleted for good, with everything that hung on it. What was archived stays until its own time is over.
// "Delete" on another page of Operations is the same bin.
running = 'use';
for (const [path, table, id] of [['/api/staff/contact/', 'public_enquiries', 'e-use'], ['/api/staff/tasks/', 'staff_tasks', 't-c-use']]) {
  assert.equal(shelf(use, table, id), null);
  await use.call(path + id, { method: 'DELETE', who: 'admin' }, 403);
  if (id === 'e-use') await use.call(path + id, { method: 'DELETE' }, 409); // its call is still to come
  use.put("UPDATE intro_calls SET status = 'cancelled' WHERE id = 'i-next'");
  await use.call(path + id, { method: 'DELETE' }, 204);
  assert.deepEqual(use.row(`SELECT shelf, shelf_by FROM ${table} WHERE id = ?`, id), { shelf: 'deleted', shelf_by: 'owner@example.com' });
  assert.equal((await use.call('/api/staff/data/one?kind=' + (table === 'staff_tasks' ? 'task' : 'website') + '&id=' + id)).record.place, 'deleted');
}
await use.call('/api/staff/tasks/t-c-use', {}, 404);
await use.call('/api/staff/crm/companies/co-use', { method: 'DELETE' }, 409); // somebody still belongs to it
use.put("UPDATE crm_people SET company_id = NULL WHERE company_id = 'co-use'");
await use.call('/api/staff/crm/companies/co-use', { method: 'DELETE' }, 204);
await use.call('/api/staff/crm/companies/co-use', {}, 404);
assert.equal(shelf(use, 'crm_companies', 'co-use'), 'deleted');
// The email about the account went: nobody goes without having been told.
del.put("INSERT INTO service_mail (id, candidate_id, kind, next_at, sent_at, attempts, payload_json) SELECT 'going-acc-del', candidate_id, 'going', requested_at, requested_at, 1, '{}' FROM service_deletion_requests WHERE candidate_id = 'acc-del'");
clock = at(33, 3, 15);
await everySite((site) => timed(site, '15 * * * *', clock));
clock = at(33, 4, 15);
await everySite((site) => timed(site, '*/5 * * * *', clock)); // an account goes in hours of its own (server/accounts.mjs)
const left = (site) => Object.fromEntries(Object.entries(split(all(site), true)).map(([table, list]) => [table, list.map((one) => { const { id, email, message_id: to } = JSON.parse(one); return String(id === undefined ? email : to?.startsWith('s-') ? to : id); }).sort()]));
assert.deepEqual(left(del), { crm_activities: ['act-del'], crm_people: ['p-del'], job_finds: ['2'], mailing_sends: ['m-1.0-del'], public_enquiries: ['e-again'], wa_chats: ['w-bot-del'], wa_messages: ['uuid', 'wm-w-bot-del'] },
  'only who wrote again is still there, and the last job, taken out: no number may ever mean two jobs');
assert.equal(del.row('SELECT status FROM job_finds WHERE id = 2').status, 'dropped');
const kept = left(arc);
assert.deepEqual(MARKED.filter((table) => !kept[table]), ['job_finds'], 'what was archived is all there');
assert.equal(kept.intro_calls.length + kept.mail_drafts.length + kept.staff_tasks.length + kept.support_messages.length, 12);
for (const [table, id] of [['public_enquiries', 'e-use'], ['staff_tasks', 't-c-use'], ['crm_companies', 'co-use']]) assert.equal(use.row(`SELECT 1 AS n FROM ${table} WHERE id = ?`, id), undefined);
assert.equal(use.row("SELECT COUNT(*) AS n FROM staff_notices WHERE ref_id = 'e-use'").n, 0, 'the bell says nothing about what is not there any more');
assert.ok(use.row("SELECT COUNT(*) AS n FROM staff_notices WHERE ref_id = 't-use'").n, 'and still tells of the others');
console.log('PASS after 30 days what was deleted is in no table any more, and what was archived is all there');
