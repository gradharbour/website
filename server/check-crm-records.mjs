import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Contacts database (crm-records.mjs): one person per email in exactly one segment, website forms and accounts flowing in,
// customers only from paid services, imports and the scraper feed that only fill blanks and can be undone, merges,
// erasure that keeps a person out for good, companies, deals, saved lists and roles. Synthetic people only.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
const admin = as('mate', 'mate@example.com');
const bookingStaff = as('staff', 'bookings@example.com');
const alice = as('alice', 'alice@example.com');
const bob = as('bob', 'bob@example.com');
let ip = 10;
async function request(path, { method = 'GET', data, headers = {}, from = origin } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { ...(from ? { origin: from } : {}), ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const body = response.status === 204 ? null : await response.json();
  assert.equal(response.status, status, (options.method || 'GET') + ' ' + path + ' ' + JSON.stringify(body));
  return body;
}
const iso = (offset = 0) => new Date(Date.now() + offset * 1000).toISOString();
const irishDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' });
const todayParts = Object.fromEntries(irishDay.formatToParts(new Date()).map(({ type, value }) => [type, value]));
const today = todayParts.year + '-' + todayParts.month + '-' + todayParts.day;
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
// The website sync runs at most every 20 seconds; the test moves its clock back instead of waiting.
const resync = () => sql.prepare("UPDATE crm_settings SET value = json_set(value, '$.ranAt', '2000-01-01T00:00:00.000Z') WHERE key = 'records_sync'").run();
const people = async (query = '', headers = owner) => (await call('/api/staff/crm/people' + (query ? '?' + query : ''), { headers }));
const byEmail = async (email) => (await people('q=' + encodeURIComponent(email))).people.find((row) => row.email === email);
const record = (id) => call('/api/staff/crm/people/' + encodeURIComponent(id), { headers: owner });
const hash = (email) => createHash('sha256').update(email).digest('hex');
let row = 0;
const enquiry = (email, name, { spam = 'clean', at = iso() } = {}) => {
  const id = 'enq-' + ++row;
  sql.prepare(`INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name, spam_status, source) VALUES (?, ?, 'Hello', ?, ?, ?, 'google')`)
    .run(id, email, at, name, spam);
  return id;
};
const fitCheck = (email, name, { phone = null, optIn = 0, status = 'new', at = iso() } = {}) => sql.prepare(`INSERT INTO funnel_leads (id, enquiry_id, name, email, phone,
  country, visa_type, target_role, blocker, recommended_service, score, consent_version, marketing_opt_in, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, 'IE', 'Stamp 1G', 'Data analyst', 'resume', 'cv-rewrite', 72, 'v1', ?, ?, ?, ?)`)
  .run('lead-' + ++row, enquiry(email, name, { at }), name, email, phone, optIn, status, at, at);

await call('/api/account', { method: 'POST', headers: alice });
await call('/api/account', { method: 'POST', headers: bob });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'mate@example.com', role: 'admin', enabled: true } });

// 1. Roles: the owner and admins work in Contacts; booking staff, customers, signed-out and cross-site calls cannot.
await people('', admin);
await call('/api/staff/crm/people', { headers: bookingStaff }, 403);
await call('/api/staff/crm/people', { headers: alice }, 403);
await call('/api/staff/crm/people', {}, 401);
await call('/api/staff/crm/people', { method: 'POST', headers: owner, data: { email: 'x@example.ie' }, from: 'https://evil.example' }, 403);
await call('/api/staff/crm/meta', { headers: bookingStaff }, 403);
const meta = await call('/api/staff/crm/meta', { headers: admin });
assert.deepEqual(meta.team.map((person) => person.email).sort(), ['bookings@example.com', 'mate@example.com', 'owner@example.com']);
assert.equal(meta.feed, false);
console.log('Passed roles: owner and admins in; booking staff, customers, signed-out and cross-site calls out.');

// 2. Website forms and accounts flow in: one person per email, the latest name, the furthest stage, marketing consent.
fitCheck('niamh.lead@example.ie', 'Niamh Kelly', { phone: '087 123 4567', optIn: 1 });
enquiry('niamh.lead@example.ie', 'Niamh K');
enquiry('spam.only@example.ie', 'Buy Now', { spam: 'spam' });
fitCheck('cian.call@example.ie', 'Cian Doyle', { status: 'call_booked' });
sql.prepare(`INSERT INTO intro_calls (id, name, email, starts_at, created_at) VALUES ('call-1', 'Aoife Byrne', 'AOIFE.CALL@example.ie', ?, ?)`).run(iso(86400), iso());
resync();
let list = await people();
assert.deepEqual(list.people.map((person) => person.email).sort(), ['alice@example.com', 'aoife.call@example.ie', 'bob@example.com', 'cian.call@example.ie',
  'niamh.lead@example.ie']);
const niamh = list.people.find((person) => person.email === 'niamh.lead@example.ie');
assert.equal(niamh.name, 'Niamh K', 'the latest name wins for a new person');
assert.equal(niamh.phone, '087 123 4567');
assert.equal(niamh.consent, 'opt_in');
assert.equal(niamh.stage, 'lead');
assert.equal(niamh.source, 'website');
assert.equal(list.people.find((person) => person.email === 'cian.call@example.ie').stage, 'qualified');
assert.equal(list.people.find((person) => person.email === 'aoife.call@example.ie').stage, 'qualified');
const aliceRow = list.people.find((person) => person.email === 'alice@example.com');
assert.equal(aliceRow.source, 'account');
assert.equal(aliceRow.candidateId, 'alice');
assert.equal(aliceRow.segment, 'leads');
// Running again changes nothing; a later form moves the stage forward and records the latest source.
resync();
await people();
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM crm_people').get().n, 5);
sql.prepare(`INSERT INTO intro_calls (id, name, email, starts_at, created_at) VALUES ('call-2', 'Niamh Kelly', 'niamh.lead@example.ie', ?, ?)`).run(iso(90000), iso(1));
resync();
assert.equal((await byEmail('niamh.lead@example.ie')).stage, 'qualified');
console.log('Passed the website flow: forms and accounts become people, spam stays out, stages only move forward, repeat runs are safe.');

// 3. Segments: customers and past customers only from paid services; every person sits in exactly one segment.
await call('/api/staff/candidates/alice/services', { method: 'POST', headers: owner, data: { service: 'cv-rewrite', purchasedOn: day(-10), expiresOn: day(20), note: '' } }, 201);
await call('/api/staff/candidates/bob/services', { method: 'POST', headers: owner, data: { service: 'linkedin', purchasedOn: day(-90), expiresOn: day(-1), note: '' } }, 201);
list = await people();
assert.equal(list.people.find((person) => person.email === 'alice@example.com').stage, 'customer');
assert.equal(list.people.find((person) => person.email === 'bob@example.com').stage, 'past_customer');
assert.deepEqual((await people('segment=customers')).people.map((person) => person.email), ['alice@example.com']);
assert.deepEqual((await people('segment=past')).people.map((person) => person.email), ['bob@example.com']);
const total = ['customers', 'past', 'leads', 'prospects', 'employers', 'other'].reduce((sum, key) => sum + list.counts[key], 0);
assert.equal(total, list.counts.all);
assert.equal(list.counts.all, 5);
console.log('Passed segments: paid services decide customers, and the segment counts add up to everyone.');

// 4. Adding and changing a person.
await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'not-an-email' } }, 422);
await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'Niamh.Lead@example.ie' } }, 409);
await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'hr@acme.ie', owner: 'stranger@example.com' } }, 422);
await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'hr@acme.ie', consent: 'opt_in' } }, 422);
await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'hr@acme.ie', phone: 'call me' } }, 422);
await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'hr@acme.ie', linkedinUrl: 'https://example.com/x' } }, 422);
const acme = await call('/api/staff/crm/companies', { method: 'POST', headers: admin, data: { name: 'Acme Ireland', website: 'www.acme.ie', kind: 'employer' } }, 201);
await call('/api/staff/crm/companies', { method: 'POST', headers: admin, data: { name: 'Acme Again', domain: 'https://acme.ie/about' } }, 409);
const hr = await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'HR@Acme.ie', firstName: 'Orla', lastName: 'Ryan',
  kind: 'employer', stage: 'lead', companyId: acme.id, owner: 'mate@example.com', linkedinUrl: 'linkedin.com/in/orla-ryan/', tags: ['Hiring', 'hiring', 'Q1'] } }, 201);
let orla = (await record(hr.id)).person;
assert.equal(orla.email, 'hr@acme.ie');
assert.equal(orla.segment, 'employers');
assert.equal(orla.companyName, 'Acme Ireland');
assert.equal(orla.linkedinUrl, 'https://linkedin.com/in/orla-ryan');
assert.deepEqual(orla.tags, ['hiring', 'q1']);
await call('/api/staff/crm/people/' + hr.id, { method: 'PATCH', headers: admin, data: { updatedAt: '2000-01-01', jobTitle: 'Talent lead' } }, 409);
orla = (await call('/api/staff/crm/people/' + hr.id, { method: 'PATCH', headers: admin, data: { updatedAt: orla.updatedAt, jobTitle: 'Talent lead',
  dnc: true, dncReason: 'Asked us to stop' } })).person;
assert.equal(orla.dnc, true);
assert.ok(orla.dncAt);
const aliceId = (await byEmail('alice@example.com')).id;
const alicePerson = (await record(aliceId)).person;
await call('/api/staff/crm/people/' + aliceId, { method: 'PATCH', headers: admin, data: { updatedAt: alicePerson.updatedAt, email: 'new@example.com' } }, 422);
let orlaRecord = await record(hr.id);
assert.ok(orlaRecord.timeline.some((item) => item.type === 'edit' && item.body.includes('job title') && item.body.includes('do not contact')));
assert.ok(orlaRecord.timeline.some((item) => item.type === 'added' && item.title === 'Added by mate@example.com'));
console.log('Passed adding and changing people: checks on every field, one email once, stale edits refused, changes on the timeline.');

// 5. Notes and logged contacts: only the writer or an owner removes one.
await call('/api/staff/crm/activities', { method: 'POST', headers: admin, data: { personId: hr.id, kind: 'call', subject: '', body: '' } }, 422);
await call('/api/staff/crm/activities', { method: 'POST', headers: admin, data: { personId: hr.id, kind: 'stage', subject: 'x' } }, 422);
await call('/api/staff/crm/activities', { method: 'POST', headers: admin, data: { personId: hr.id, kind: 'call', subject: 'Intro call', body: 'Wants 3 graduates in March',
  direction: 'out' } }, 201);
orlaRecord = await record(hr.id);
const callNote = orlaRecord.timeline.find((item) => item.type === 'call');
assert.equal(callNote.createdBy, 'mate@example.com');
assert.ok(orlaRecord.person.lastActivityAt);
await call('/api/staff/crm/activities/' + callNote.id, { method: 'DELETE', headers: bookingStaff }, 403);
const editEntry = orlaRecord.timeline.find((item) => item.type === 'edit');
await call('/api/staff/crm/activities/' + editEntry.id, { method: 'DELETE', headers: owner }, 422);
console.log('Passed notes and logged calls, and who may remove them.');

// 6. Bulk changes write one timeline entry per person changed.
const leads = (await people('segment=leads')).people.map((person) => person.id);
await call('/api/staff/crm/people/bulk', { method: 'POST', headers: admin, data: { ids: leads, action: 'owner', value: 'nobody@example.com' } }, 422);
await call('/api/staff/crm/people/bulk', { method: 'POST', headers: admin, data: { ids: Array.from({ length: 201 }, (_, i) => 'id' + i), action: 'tag', value: 'x' } }, 422);
// Freeze the clock so both calls share one timestamp: a repeat that changes nobody must not log again.
const RealDate = globalThis.Date;
const frozen = RealDate.now();
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [frozen])); }
  static now() { return frozen; }
};
try {
  assert.equal((await call('/api/staff/crm/people/bulk', { method: 'POST', headers: admin, data: { ids: leads, action: 'owner', value: 'mate@example.com' } })).changed, leads.length);
  assert.equal((await call('/api/staff/crm/people/bulk', { method: 'POST', headers: admin, data: { ids: leads, action: 'owner', value: 'mate@example.com' } })).changed, 0);
} finally {
  globalThis.Date = RealDate;
}
await call('/api/staff/crm/people/bulk', { method: 'POST', headers: admin, data: { ids: leads, action: 'tag', value: 'Spring Fair' } });
await call('/api/staff/crm/people/bulk', { method: 'POST', headers: admin, data: { ids: leads, action: 'tag', value: 'spring fair' } });
assert.equal((await people('tag=spring%20fair')).people.length, leads.length);
await call('/api/staff/crm/people/bulk', { method: 'POST', headers: admin, data: { ids: leads, action: 'untag', value: 'spring fair' } });
assert.equal((await people('tag=spring%20fair')).people.length, 0);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM crm_activities WHERE subject = 'Owner: mate@example.com'").get().n, leads.length);
assert.equal((await people('owner=mate%40example.com&segment=leads')).people.length, leads.length);
console.log('Passed bulk owner, tag and untag changes, with one timeline entry per changed person.');

// 7. CSV import: clean rows in, bad and repeated rows out, known people only get blanks filled, companies matched.
const imported = await call('/api/staff/crm/imports', { method: 'POST', headers: admin, data: { fileName: 'careers-fair.csv', sourceDetail: 'Careers fair 2026',
  kind: 'graduate', stage: 'prospect', rows: [
    { email: 'sean.grad@example.ie', name: 'Seán Murphy', phone: '085 555 1234', company: 'Trinity College', city: 'Dublin', tags: 'fair, data' },
    { email: 'SEAN.GRAD@example.ie', name: 'Duplicate Row' },
    { email: 'no-email-here', name: 'Nobody' },
    { email: 'niamh.lead@example.ie', firstName: 'Changed', lastName: 'Name', phone: '000 000 0000', jobTitle: 'Analyst' },
    { email: 'emma.grad@example.ie', firstName: 'Emma', lastName: 'Walsh', domain: 'acme.ie', linkedinUrl: 'not a link', phone: '+353 85 555 1234' },
  ] } });
assert.equal(imported.added, 2);
assert.equal(imported.updated, 1);
assert.equal(imported.skipped, 2);
assert.deepEqual(imported.problems.map((item) => item.reason).sort(), ['No valid email', 'Repeated email']);
const sean = await byEmail('sean.grad@example.ie');
assert.equal(sean.segment, 'prospects');
assert.equal(sean.firstName, 'Seán');
assert.equal(sean.companyName, 'Trinity College');
assert.deepEqual(sean.tags, ['fair', 'data']);
assert.equal(sean.needsReview, true, 'same phone as Emma, last 9 digits');
const emma = await byEmail('emma.grad@example.ie');
assert.equal(emma.companyName, 'Acme Ireland', 'matched by domain');
assert.equal(emma.linkedinUrl, null, 'a bad link is dropped, not the row');
const niamhAfter = await byEmail('niamh.lead@example.ie');
assert.equal(niamhAfter.name, 'Niamh K', 'an import never overwrites a name');
assert.equal(niamhAfter.phone, '087 123 4567', 'an import never overwrites a phone');
assert.equal(niamhAfter.jobTitle, 'Analyst', 'an import fills a blank');
assert.equal(niamhAfter.source, 'website');
assert.equal(niamhAfter.latestSource, 'import');
// A second part of the same file.
const part = await call('/api/staff/crm/imports', { method: 'POST', headers: admin, data: { importId: imported.importId, kind: 'graduate', stage: 'prospect',
  rows: [{ email: 'liam.grad@example.ie', name: 'Liam Byrne' }, { email: 'ciara.grad@example.ie', name: 'Ciara Nolan' }] } });
assert.equal(part.added, 2);
let imports = (await call('/api/staff/crm/imports', { headers: admin })).imports;
assert.equal(imports[0].added, 4);
assert.equal(imports[0].total, 7);
await call('/api/staff/crm/imports', { method: 'POST', headers: admin, data: { rows: [{ email: 'x@example.ie' }], consent: 'opt_in' } }, 422);
await call('/api/staff/crm/imports', { method: 'POST', headers: admin, data: { rows: Array.from({ length: 501 }, (_, i) => ({ email: `p${i}@example.ie` })) } }, 422);
console.log('Passed CSV import: bad and repeated rows reported, blanks filled only, companies matched by domain, parts joined, duplicates flagged.');

// 8. Undo keeps anyone the team worked on, anyone who came back through the website, and what it filled in.
const liam = await byEmail('liam.grad@example.ie');
await call('/api/staff/crm/activities', { method: 'POST', headers: admin, data: { personId: liam.id, kind: 'note', body: 'Met at the stand' } }, 201);
fitCheck('ciara.grad@example.ie', 'Ciara Nolan');
resync();
assert.equal((await byEmail('ciara.grad@example.ie')).stage, 'lead', 'a prospect who fills a form becomes a lead');
const trinity = sql.prepare("SELECT id FROM crm_companies WHERE name = 'Trinity College'").get().id;
const undone = await call(`/api/staff/crm/imports/${imported.importId}/undo`, { method: 'POST', headers: admin });
assert.deepEqual({ removed: undone.removed, kept: undone.kept }, { removed: 2, kept: 2 });
assert.equal(await byEmail('sean.grad@example.ie'), undefined);
assert.equal(await byEmail('emma.grad@example.ie'), undefined);
assert.ok(await byEmail('liam.grad@example.ie'));
assert.ok(await byEmail('ciara.grad@example.ie'));
assert.equal((await byEmail('niamh.lead@example.ie')).jobTitle, 'Analyst');
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM crm_companies WHERE id = ?').get(trinity).n, 0, 'an empty company from the import goes too');
assert.ok(sql.prepare('SELECT 1 FROM crm_companies WHERE id = ?').get(acme.id), 'a company made by hand stays');
await call(`/api/staff/crm/imports/${imported.importId}/undo`, { method: 'POST', headers: admin }, 409);
await call('/api/staff/crm/imports', { method: 'POST', headers: admin, data: { importId: imported.importId, rows: [{ email: 'late@example.ie' }] } }, 409);
console.log('Passed undo: untouched people and empty companies go; worked-on people, returning visitors and filled blanks stay.');

// 9. The scraper feed: off without a key, a bearer key, prospects with no consent, at most 200 a call.
const feed = (data, key = 'f'.repeat(40)) => request('/api/feed/people', { method: 'POST', data, from: null, headers: { authorization: 'Bearer ' + key } });
assert.equal((await feed({ people: [{ email: 'a@b.ie' }] })).status, 404);
env.GRADHARBOUR_FEED_KEY = 'f'.repeat(40);
assert.equal((await feed({ people: [{ email: 'a@b.ie' }] }, 'wrong'.repeat(8))).status, 401);
assert.equal((await feed({ people: Array.from({ length: 201 }, (_, i) => ({ email: `s${i}@example.ie` })) })).status, 422);
const fed = await (await feed({ source: 'Scrape Studio: Dublin HR', people: [
  { email: 'talent@globex.ie', name: 'Mary Quinn', jobTitle: 'Talent Partner', company: 'Globex', domain: 'globex.ie', emailStatus: 'valid', confidence: 92 },
  { email: 'hr@acme.ie', name: 'Someone Else', jobTitle: 'Replaced?' },
] })).json();
assert.deepEqual({ added: fed.added, updated: fed.updated }, { added: 1, updated: 1 });
const mary = await byEmail('talent@globex.ie');
assert.deepEqual({ segment: mary.segment, kind: mary.kind, consent: mary.consent, source: mary.source, emailStatus: mary.emailStatus, confidence: mary.confidence },
  { segment: 'employers', kind: 'employer', consent: 'none', source: 'scraper', emailStatus: 'valid', confidence: 92 });
assert.equal((await byEmail('hr@acme.ie')).jobTitle, 'Talent lead', 'the feed never overwrites');
assert.equal(sql.prepare("SELECT created_by AS by FROM crm_imports WHERE id = ?").get(fed.importId).by, 'feed');
assert.ok(sql.prepare("SELECT 1 FROM staff_activity WHERE action = 'Contacts feed sent people' AND subject_id = ?").get(fed.importId));
console.log('Passed the scraper feed: key required, prospects with no consent, blanks only, a batch limit and an activity row.');

// 10. Merge: blanks filled from the other record, timeline and deals move, the old email still finds the winner.
const dupe = await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'orla.personal@example.ie', firstName: 'Orla', lastName: 'Ryan',
  phone: '01 555 0000', city: 'Cork' } }, 201);
await call('/api/staff/crm/activities', { method: 'POST', headers: admin, data: { personId: dupe.id, kind: 'email', subject: 'Sent the brochure' } }, 201);
assert.ok((await call(`/api/staff/crm/people/${hr.id}/duplicates`, { headers: admin })).people.some((person) => person.id === dupe.id));
await call(`/api/staff/crm/people/${hr.id}/merge`, { method: 'POST', headers: admin, data: { otherId: hr.id } }, 422);
const merged = (await call(`/api/staff/crm/people/${hr.id}/merge`, { method: 'POST', headers: admin, data: { otherId: dupe.id } })).person;
assert.equal(merged.phone, '01 555 0000');
assert.equal(merged.city, 'Cork');
assert.equal(merged.jobTitle, 'Talent lead');
assert.equal(merged.dnc, true);
const opened = await record(dupe.id);
assert.equal(opened.person.id, hr.id, 'the merged id opens the winner');
assert.deepEqual(opened.person.emails, ['hr@acme.ie', 'orla.personal@example.ie']);
assert.ok(opened.timeline.some((item) => item.type === 'email' && item.subject === 'Sent the brochure'));
assert.ok(opened.timeline.some((item) => item.type === 'merge'));
assert.equal(await byEmail('orla.personal@example.ie'), undefined, 'merged rows leave every list');
await call('/api/staff/crm/imports', { method: 'POST', headers: admin, data: { rows: [{ email: 'orla.personal@example.ie', jobTitle: 'x' }] } });
assert.equal(sql.prepare("SELECT latest_source FROM crm_people WHERE id = ?").get(hr.id).latest_source, 'import', 'a merged email updates the winner');
await call(`/api/staff/crm/people/${aliceId}/merge`, { method: 'POST', headers: admin, data: { otherId: (await byEmail('bob@example.com')).id } }, 409);
console.log('Passed merges: blanks filled, timeline moved, merged email resolves to the winner, two customer accounts kept apart.');

// 11. Companies and deals.
const globex = sql.prepare("SELECT id FROM crm_companies WHERE domain = 'globex.ie'").get().id;
let company = await call('/api/staff/crm/companies/' + globex, { headers: admin });
assert.equal(company.people.length, 1);
company = (await call('/api/staff/crm/companies/' + globex, { method: 'PATCH', headers: admin, data: { updatedAt: company.company.updatedAt, industry: 'Software',
  size: '51-200', kind: 'employer', city: '', website: 'globex.ie' } })).company;
assert.equal(company.size, '51-200');
assert.equal((await call('/api/staff/crm/companies/' + globex, { headers: admin })).timeline[0].body, 'Changed industry, size', 'unchanged boxes are not named');
await call('/api/staff/crm/companies/' + globex, { method: 'PATCH', headers: admin, data: { updatedAt: 'old', city: 'Dublin' } }, 409);
await call('/api/staff/crm/companies/' + globex, { method: 'DELETE', headers: admin }, 403);
await call('/api/staff/crm/companies/' + globex, { method: 'DELETE', headers: owner }, 409);
await call('/api/staff/crm/deals', { method: 'POST', headers: admin, data: { name: 'Graduate hiring' } }, 422);
await call('/api/staff/crm/deals', { method: 'POST', headers: admin, data: { name: 'Graduate hiring', companyId: globex, amount: '12,5x' } }, 422);
const deal = await call('/api/staff/crm/deals', { method: 'POST', headers: admin, data: { name: 'CV rewrite for Niamh', personId: niamh.id, amount: '149.50',
  service: 'cv-rewrite', closeOn: day(14), owner: 'mate@example.com' } }, 201);
let deals = (await call('/api/staff/crm/deals', { headers: admin })).deals;
const open = deals.find((item) => item.id === deal.id);
assert.deepEqual({ cents: open.amountCents, stage: open.stage, person: open.personEmail }, { cents: 14950, stage: 'new', person: 'niamh.lead@example.ie' });
const won = (await call('/api/staff/crm/deals/' + deal.id, { method: 'PATCH', headers: admin, data: { updatedAt: open.updatedAt, stage: 'won' } })).deal;
assert.ok(won.closedAt);
assert.ok((await record(niamh.id)).timeline.some((item) => item.type === 'stage' && item.subject.includes('New to Won')));
await call('/api/staff/crm/deals/' + deal.id, { method: 'PATCH', headers: admin, data: { updatedAt: won.updatedAt, stage: 'proposal' } });
deals = (await call('/api/staff/crm/deals', { headers: admin })).deals;
assert.equal(deals.find((item) => item.id === deal.id).closedAt, null, 'reopening clears the close time');
await call('/api/staff/crm/deals/' + deal.id, { method: 'DELETE', headers: admin }, 403);
console.log('Passed companies and deals: edits, stale edits, owner-only deletes, euro amounts, won and reopened deals on the timeline.');

// 12. Saved lists.
await call('/api/staff/crm/lists', { method: 'POST', headers: admin, data: { name: 'Nothing', filter: {} } }, 422);
await call('/api/staff/crm/lists', { method: 'POST', headers: admin, data: { name: 'Hot', filter: { segment: 'bad' } } }, 422);
let lists = (await call('/api/staff/crm/lists', { method: 'POST', headers: admin, data: { name: 'My leads', filter: { segment: 'leads', owner: 'mate@example.com', review: true } } })).lists;
assert.deepEqual(lists[0].filter, { segment: 'leads', owner: 'mate@example.com', review: 1 });
lists = (await call('/api/staff/crm/lists', { method: 'POST', headers: admin, data: { name: 'My leads', filter: { segment: 'prospects' } } })).lists;
assert.equal(lists.length, 1);
assert.deepEqual(lists[0].filter, { segment: 'prospects' });
lists = (await call('/api/staff/crm/lists/' + lists[0].id, { method: 'DELETE', headers: admin })).lists;
assert.equal(lists.length, 0);
console.log('Passed saved lists: checked filters, one list per name, removal.');

// 13. Erase: owners only, never a customer account here; forms go too, and imports and the feed cannot bring them back.
const ciara = await byEmail('ciara.grad@example.ie');
await call('/api/staff/crm/people/' + ciara.id, { method: 'DELETE', headers: admin }, 403);
await call('/api/staff/crm/people/' + aliceId, { method: 'DELETE', headers: owner }, 409);
await call('/api/staff/crm/people/' + ciara.id, { method: 'DELETE', headers: owner });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM funnel_leads WHERE email = 'ciara.grad@example.ie'").get().n, 0);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM public_enquiries WHERE reply_email = 'ciara.grad@example.ie'").get().n, 0);
assert.ok(sql.prepare('SELECT 1 FROM crm_suppressions WHERE email_hash = ?').get(hash('ciara.grad@example.ie')));
const again = await call('/api/staff/crm/imports', { method: 'POST', headers: admin, data: { rows: [{ email: 'ciara.grad@example.ie' }] } });
assert.deepEqual({ added: again.added, reason: again.problems[0].reason }, { added: 0, reason: 'Erased earlier; left out' });
const fedAgain = await (await feed({ people: [{ email: 'Ciara.Grad@example.ie' }] })).json();
assert.equal(fedAgain.added, 0);
assert.equal(await byEmail('ciara.grad@example.ie'), undefined);
console.log('Passed erasure: owner only, customer accounts refused, forms removed, and the email kept out of imports and the feed.');

// 14. Deleting a customer account in Customers removes the contact record and keeps the email out too.
sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run('bob', iso());
await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: 'bob' } });
assert.equal(await byEmail('bob@example.com'), undefined);
assert.ok(sql.prepare('SELECT 1 FROM crm_suppressions WHERE email_hash = ?').get(hash('bob@example.com')));
console.log('Passed account deletion: the contact record goes with the account.');

// 15. Exports carry People, Companies and Deals with their segments.
const exported = await call('/api/staff/crm/export', { headers: owner });
const sheet = exported.sheets.find((item) => item.name === 'People');
assert.ok(sheet.rows.some((cells) => cells[1] === 'alice@example.com' && cells[4] === 'Customers' && cells[5] === 'Customer'));
assert.ok(exported.sheets.find((item) => item.name === 'Deals').rows.some((cells) => cells[3] === 149.5));
await call('/api/staff/crm/export', { headers: admin }, 403);
console.log('Passed exports of people, companies and deals.');

// ---------- QA 23 Dec 2026 (findings C2 to C14, E13): each section runs even when an earlier one fails ----------
const failed = [];
async function section(name, run) {
  try { await run(); console.log('Passed ' + name); } catch (error) { failed.push(name); console.error('FAILED ' + name + '\n  ' + (error?.stack || error).split('\n').slice(0, 14).join('\n  ')); }
}
const patch = async (id, data, status = 200) => call('/api/staff/crm/people/' + id, { method: 'PATCH', headers: admin,
  data: { updatedAt: (await record(id)).person.updatedAt, ...data } }, status);
const person = async (email) => (await people('q=' + encodeURIComponent(email))).people.find((item) => item.email === email || item.mergedEmails?.includes(email));
const sync = async () => { resync(); await people(); };
const spamButton = (id, spam, status = 200) => call('/api/staff/contact/' + id + '/spam', { method: 'PATCH', headers: admin, data: { spam } }, status);
const optIns = (email) => sql.prepare('SELECT marketing_opt_in AS n FROM funnel_leads WHERE email = ? ORDER BY created_at').all(email).map((item) => item.n);
const importRowsOf = (rows, extra = {}, status = 200) => call('/api/staff/crm/imports', { method: 'POST', headers: admin, data: { kind: 'graduate', stage: 'prospect', rows, ...extra } }, status);

await section('C2: a stage or consent set by staff stays until the person sends a new form.', async () => {
  fitCheck('keep.staff@example.ie', 'Keep Staff', { optIn: 1, status: 'call_booked' });
  await sync();
  const before = await person('keep.staff@example.ie');
  assert.deepEqual([before.consent, before.stage], ['opt_in', 'qualified']);
  await patch(before.id, { consent: 'none', stage: 'subscriber' });
  assert.deepEqual(optIns('keep.staff@example.ie'), [0], 'a withdrawn consent also stops the marketing drafts of the fit check (C1)');
  for (let i = 0; i < 2; i++) {
    await sync();
    const after = await person('keep.staff@example.ie');
    assert.deepEqual([after.consent, after.consentNote, after.stage], ['none', '', 'subscriber'], 'the same form read again changes nothing');
  }
  // A new message a moment later: the stage of that message only, and never the old tick (even when the old row still carries it).
  sql.prepare("UPDATE funnel_leads SET marketing_opt_in = 1 WHERE email = 'keep.staff@example.ie'").run();
  enquiry('keep.staff@example.ie', 'Keep Staff', { at: iso(2) });
  await sync();
  let after = await person('keep.staff@example.ie');
  assert.deepEqual([after.consent, after.stage], ['none', 'lead'], 'only the new form counts');
  // Ticking again on a new fit check is a new consent.
  const again = iso(3);
  fitCheck('keep.staff@example.ie', 'Keep Staff', { optIn: 1, at: again });
  await sync();
  after = await person('keep.staff@example.ie');
  assert.deepEqual([after.consent, after.consentAt, after.consentNote], ['opt_in', again, 'Ticked marketing emails on the fit check']);
});

await section('C2: a form that arrived before an import still counts, and a merge does not bring old forms back.', async () => {
  await importRowsOf([{ email: 'import.first@example.ie', name: 'Import First' }]);
  await sync();
  fitCheck('import.first@example.ie', 'Import First', { optIn: 1, at: iso(4) });
  await new Promise((resolve) => setTimeout(resolve, 5));
  sql.prepare("UPDATE crm_people SET latest_source = 'import', latest_source_at = ? WHERE email = 'import.first@example.ie'").run(iso(60));
  await sync();
  assert.deepEqual([(await person('import.first@example.ie')).consent, (await person('import.first@example.ie')).stage], ['opt_in', 'lead'],
    'an import between the form and the sync does not hide the form');
  fitCheck('merge.lose@example.ie', 'Merge Lose', { optIn: 1, at: iso(5) });
  await sync();
  const { id: keep } = await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'merge.keep@example.ie' } }, 201);
  await call('/api/staff/crm/people/' + keep + '/merge', { method: 'POST', headers: admin, data: { otherId: (await person('merge.lose@example.ie')).id } });
  assert.equal((await record(keep)).person.consent, 'opt_in');
  await patch(keep, { consent: 'none', stage: 'other' });
  assert.deepEqual(optIns('merge.lose@example.ie'), [0], 'the merged email counts too');
  sql.prepare("UPDATE funnel_leads SET marketing_opt_in = 1 WHERE email = 'merge.lose@example.ie'").run();
  await sync();
  assert.deepEqual([(await record(keep)).person.consent, (await record(keep)).person.stage], ['none', 'other']);
});

await section('C3: the duplicate check reads everyone a fixed number of times, and an import stops at 5,000 rows.', async () => {
  // Every statement of one part, with its plan: no scan of people or companies for each new row.
  const real = DB.batch;
  const seen = [];
  DB.batch = (queries) => { seen.push(...queries); return real.call(DB, queries); };
  try {
    await importRowsOf([{ email: 'plan.one@example.ie', name: 'Plan One', phone: '086 444 1111', company: 'Plan Works', domain: 'planworks.ie' },
      { email: 'plan.two@example.ie', name: 'Plan Two', phone: '+353 86 444 1111', company: 'plan works', domain: 'www.planworks.ie' },
      { email: 'plan.three@example.ie', name: 'Same Person' }, { email: 'plan.four@example.ie', name: 'SAME person' },
      { email: 'niamh.lead@example.ie', company: 'PLAN WORKS', domain: 'planworks.ie' }]);
  } finally { DB.batch = real; }
  const plans = seen.filter((query) => /crm_people|crm_companies/.test(query.query)).map((query) => sql.prepare('EXPLAIN QUERY PLAN ' + query.query).all(...query.args)
    .map((line) => line.detail));
  assert(plans.length >= 4);
  for (const plan of plans) {
    const inside = plan.findIndex((line) => line.startsWith('CORRELATED'));
    // What runs once per row may look one row up, never read through all people, companies or accounts.
    for (const line of inside < 0 ? [] : plan.slice(inside)) assert.doesNotMatch(line, /^SCAN (o|c|p|crm_people|crm_companies)\b|SEARCH (o|c) .*\(merged_into=\?\)/, plan.join(' | '));
  }
  const reasons = async (email) => (await person(email)).reviewReason;
  assert.equal(await reasons('plan.one@example.ie'), 'Same phone number as another person');
  assert.equal(await reasons('plan.two@example.ie'), 'Same phone number as another person');
  assert.equal(await reasons('plan.three@example.ie'), 'Same name and company as another person');
  assert.equal(await reasons('plan.four@example.ie'), 'Same name and company as another person');
  assert.equal((await person('plan.two@example.ie')).companyName, 'Plan Works');
  // A later part that writes only the name, in other letters, finds the same company.
  await importRowsOf([{ email: 'plan.five@example.ie', company: 'PLAN works' }]);
  assert.equal((await person('plan.five@example.ie')).companyName, 'Plan Works');
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM crm_companies WHERE lower(name) = 'plan works'").get().n, 1);
  // The limit holds on the server too, over all the parts of one file.
  const open = await importRowsOf([{ email: 'limit@example.ie' }]);
  sql.prepare('UPDATE crm_imports SET rows_total = 4999 WHERE id = ?').run(open.importId);
  assert.match((await importRowsOf([{ email: 'limit.a@example.ie' }, { email: 'limit.b@example.ie' }], { importId: open.importId }, 422)).error, /5,000/);
  await importRowsOf([{ email: 'limit.a@example.ie' }], { importId: open.importId });
});

await section('C4: erasing a person removes their email drafts, queued jobs and support mail.', async () => {
  fitCheck('erase.me@example.ie', 'Erase Me');
  const message = enquiry('erase.me@example.ie', 'Erase Me');
  sql.prepare("INSERT INTO intro_calls (id, name, email, starts_at, created_at, status) VALUES ('call-erase', 'Erase Me', 'erase.me@example.ie', ?, ?, 'no_show')").run(iso(-90000), iso(-100000));
  enquiry('stay.here@example.ie', 'Stay Here');
  await sync();
  const { id: other } = await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'erase.old@example.ie' } }, 201);
  const target = (await person('erase.me@example.ie')).id;
  await call('/api/staff/crm/people/' + target + '/merge', { method: 'POST', headers: admin, data: { otherId: other } });
  // Two records of one person mostly have the same name and number: neither of them may keep the other's.
  sql.prepare("UPDATE crm_people SET first_name = 'Erase', last_name = 'Me', phone = '+353 87 555 0909' WHERE id IN (?, ?)").run(target, other);
  const signUp = sql.prepare("INSERT INTO early_access_signups (email, created_at, consent_version) VALUES (?, ?, '1')");
  for (const email of ['erase.me@example.ie', 'erase.old@example.ie', 'stay.here@example.ie']) signUp.run(email, iso());
  const draft = sql.prepare("INSERT INTO mail_drafts (id, source_key, kind, to_email, subject, body, state, created_at) VALUES (?, ?, 'intro-call-no-show', ?, 'We missed you today', 'Hi', ?, ?)");
  draft.run('d-1', 'k-1', 'Erase.Me@example.ie', 'draft', iso());
  draft.run('d-2', 'k-2', 'erase.old@example.ie', 'sent', iso());
  draft.run('d-3', 'k-3', 'stay.here@example.ie', 'draft', iso());
  const job = sql.prepare("INSERT INTO crm_jobs (id, kind, topic, ref_id, recipient, dedupe, not_before, created_at) VALUES (?, 'mail', ?, ?, ?, ?, ?, ?)");
  job.run('j-1', 'form-alert', message, 'erase.me@example.ie', 'form-receipt:' + message, iso(), iso());
  job.run('j-2', 'form-alert', message, null, 'form-alert:' + message, iso(), iso());
  job.run('j-3', 'booking-confirmation', 'call-erase', null, 'booking-confirmation:call-erase', iso(), iso());
  job.run('j-4', 'form-alert', 'enq-elsewhere', 'stay.here@example.ie', 'form-receipt:elsewhere', iso(), iso());
  const mail = sql.prepare("INSERT INTO inbound_mail (id, from_address, subject, body, enquiry_id, received_at) VALUES (?, ?, 'Hello', 'Text', ?, ?)");
  mail.run('m-1', 'Erase.Old@example.ie', null, iso());
  mail.run('m-2', 'alias@example.ie', message, iso());
  mail.run('m-3', 'stay.here@example.ie', null, iso());
  // The team names them in its own texts, and they wrote on WhatsApp from the number on their form (24 Dec 2026).
  const task = sql.prepare("INSERT INTO staff_tasks (id, title, notes, contact_email, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'owner@example.com', ?, ?)");
  task.run('erase-t1', 'Follow up with Erase Me', 'erase.old@example.ie is an old address. Erase Me wants a call.', 'erase.me@example.ie', iso(), iso());
  task.run('erase-t2', 'Erase the whiteboard', 'Stay Here does it.', 'stay.here@example.ie', iso(), iso());
  sql.prepare("UPDATE funnel_leads SET phone = '+353 87 555 0909' WHERE email = 'erase.me@example.ie'").run();
  const chat = sql.prepare('INSERT INTO wa_chats (id, wa_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
  const wrote = sql.prepare("INSERT INTO wa_messages (id, chat_id, direction, author, body, created_at) VALUES (?, ?, 'in', ?, ?, ?)");
  for (const [id, wa, name] of [['erase-wa', '353875550909', 'Erase Me'], ['stay-wa', '353875550808', 'Stay Here']]) {
    chat.run(id, wa, name, iso(), iso());
    wrote.run(id + '-1', id, wa, 'Hi, this is ' + name, iso());
  }
  assert.deepEqual(await call('/api/staff/crm/people/' + target, { method: 'DELETE', headers: owner }), { erased: true, stays: [], textsLeft: 0 });
  assert.deepEqual(sql.prepare('SELECT email FROM early_access_signups').all().map((item) => item.email), ['stay.here@example.ie']);
  const ids = (table) => sql.prepare(`SELECT id FROM ${table} WHERE id LIKE '_-_' ORDER BY id`).all().map((item) => item.id);
  assert.deepEqual([ids('mail_drafts'), ids('crm_jobs'), ids('inbound_mail')], [['d-3'], ['j-4'], ['m-3']]);
  const texts = sql.prepare("SELECT title, notes, contact_email AS contact FROM staff_tasks WHERE id LIKE 'erase-t_' ORDER BY id").all().map((item) => ({ ...item }));
  assert.deepEqual(texts, [{ title: 'Follow up with a deleted contact', notes: 'a deleted contact is an old address. a deleted contact wants a call.', contact: null },
    { title: 'Erase the whiteboard', notes: 'Stay Here does it.', contact: 'stay.here@example.ie' }]);
  assert.deepEqual(sql.prepare('SELECT id FROM wa_chats ORDER BY id').all().map((item) => item.id), ['stay-wa']);
  // Every column of every table, so a new place that keeps people is found here too.
  const holds = (text) => sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().flatMap(({ name: table }) => sql.prepare(`PRAGMA table_info("${table}")`).all()
    .filter(({ name: column }) => sql.prepare(`SELECT 1 FROM "${table}" WHERE instr(lower("${column}"), lower(?)) > 0 LIMIT 1`).get(text)).map(({ name: column }) => table + '.' + column));
  for (const text of ['Erase Me', 'erase.me@example.ie', 'erase.old@example.ie', '555 0909', '353875550909']) assert.deepEqual(holds(text), [], 'nothing holds ' + text);
  assert.ok(holds('Stay Here').length > 3, 'the other person is still there');
  // Somebody the team keeps has the same name (an old address of a customer is erased): the texts may be about them, so only the email goes.
  for (const [email, lastName] of [['twin.old@example.ie', 'Twin'], ['twin.new@example.ie', 'Twin'], ['form.old@example.ie', 'Form']]) {
    await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email, firstName: 'Tara', lastName } }, 201);
  }
  sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('form-customer', 'form.new@example.ie', ?)").run(iso());
  sql.prepare("INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES ('form-customer', '', ?, ?)").run(JSON.stringify({ name: 'tara form' }), iso());
  task.run('erase-t3', 'Follow up with Tara Twin', 'twin.old@example.ie bounced', 'twin.new@example.ie', iso(), iso());
  task.run('erase-t4', 'Next step with Tara Form', 'form.old@example.ie bounced', null, iso(), iso());
  for (const email of ['twin.old@example.ie', 'form.old@example.ie']) await call('/api/staff/crm/people/' + (await person(email)).id, { method: 'DELETE', headers: owner });
  assert.deepEqual(sql.prepare("SELECT title, notes FROM staff_tasks WHERE id IN ('erase-t3', 'erase-t4') ORDER BY id").all().map((item) => Object.values(item)),
    [['Follow up with Tara Twin', 'a deleted contact bounced'], ['Next step with Tara Form', 'a deleted contact bounced']]);
  for (const query of ["onboarding_drafts WHERE candidate_id = 'form-customer'", "crm_people WHERE email = 'form.new@example.ie'", "candidates WHERE id = 'form-customer'"]) sql.exec('DELETE FROM ' + query);
  // A number that somebody else has given too keeps its chat: another contact, or a customer on the application form.
  const chats = () => sql.prepare("SELECT id FROM wa_chats WHERE id LIKE 'shared-%'").all().length;
  for (const email of ['shared.one@example.ie', 'shared.two@example.ie']) await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email, phone: '+353 87 555 0606' } }, 201);
  chat.run('shared-wa', '353875550606', 'Shared', iso(), iso());
  wrote.run('shared-wa-1', 'shared-wa', '353875550606', 'Hi', iso());
  const erase = async (email) => call('/api/staff/crm/people/' + (await person(email)).id, { method: 'DELETE', headers: owner });
  await erase('shared.one@example.ie');
  assert.equal(chats(), 1, 'another contact has this number');
  sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('shared-customer', 'shared.customer@example.ie', ?)").run(iso());
  sql.prepare("INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES ('shared-customer', '', ?, ?)").run(JSON.stringify({ phone: '087 555 0606' }), iso());
  await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'shared.three@example.ie', phone: '087 5550606' } }, 201);
  await erase('shared.two@example.ie');
  await erase('shared.three@example.ie');
  assert.equal(chats(), 1, 'a customer has this number');
  // Once their applications are on, a customer has no draft any more: the number is only on the form.
  sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) SELECT candidate_id, 'active', 1, cv_id, profile_json, updated_at FROM onboarding_drafts WHERE candidate_id = 'shared-customer'").run();
  sql.exec("DELETE FROM onboarding_drafts WHERE candidate_id = 'shared-customer'");
  await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'shared.five@example.ie', phone: '087 5550606' } }, 201);
  assert.deepEqual((await erase('shared.five@example.ie')).stays, ['chat'], 'the owner reads that the chat stays');
  assert.equal(chats(), 1, 'a customer in service has this number');
  sql.exec("DELETE FROM application_permissions WHERE candidate_id = 'shared-customer'");
  for (const query of ["onboarding_drafts WHERE candidate_id = 'shared-customer'", "crm_people WHERE email = 'shared.customer@example.ie'", "candidates WHERE id = 'shared-customer'"]) sql.exec('DELETE FROM ' + query);
  await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'shared.four@example.ie', phone: '087 5550606' } }, 201);
  await erase('shared.four@example.ie');
  assert.deepEqual([chats(), sql.prepare("SELECT COUNT(*) AS n FROM wa_messages WHERE id = 'shared-wa-1'").get().n], [0, 0], 'the last one who has it takes the chat along');
  // What belongs to somebody else stays (review of 24 Dec 2026): a longer name with the erased one inside, a contact who is called like a
  // department, an address that only begins with the erased one, the same name in other capitals, and the address of the team itself.
  const add = async (email, firstName, lastName, phone) => (await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email, firstName, lastName, ...(phone ? { phone } : {}) } }, 201)).id;
  const eraseId = (id, status = 200) => call('/api/staff/crm/people/' + id, { method: 'DELETE', headers: owner }, status);
  const words = (id) => Object.values(sql.prepare('SELECT title, notes, contact_email FROM staff_tasks WHERE id = ?').get(id));
  const annKelly = await add('ann.kelly@example.ie', 'Ann', 'Kelly');
  await add('mary.kelly@example.ie', 'Mary Ann', 'Kelly', '+353 87 111 1111');
  const hrTeam = await add('hr@acme.example', 'HR', 'Team');
  const oldSean = await add('sean.old@example.ie', 'SEÁN', 'BYRNE');
  await add('sean.new@example.ie', 'Seán', 'Byrne');
  fitCheck('mate@example.com', 'Olga Mate');
  await sync();
  task.run('word-1', 'Follow up with Ann Kelly', 'Mary Ann Kelly knows Ann Kelly. ANN KELLY called.', 'ann.kelly@example.ie', iso(), iso());
  task.run('word-2', 'Next step with Mary Ann Kelly', 'Ann Kelly sent her.', 'mary.kelly@example.ie', iso(), iso());
  task.run('word-3', 'Call the HR team at Acme', 'The HR Team answers at hr@acme.example.uk.', 'mary.kelly@example.ie', iso(), iso());
  task.run('word-4', 'Write to hr@acme.example', 'HR Team of Acme', null, iso(), iso());
  task.run('word-5', 'Address of Seán', 'sean.old@example.ie bounced. Seán Byrne has a new one.', 'sean.new@example.ie', iso(), iso());
  task.run('word-6', 'CV of Mary', 'Send it to mate@example.com first, then to gradharbour@example.com.', 'mary.kelly@example.ie', iso(), iso());
  // A teammate signs in with that address, so the log-in stays when somebody tried a form with it.
  sql.prepare("INSERT INTO account_passwords (email, name, password_hash, created_at, updated_at) VALUES ('mate@example.com', 'Mate', 'x', ?, ?)").run(iso(), iso());
  const textsLeft = [];
  for (const id of [annKelly, hrTeam, oldSean, (await person('mate@example.com')).id]) textsLeft.push((await eraseId(id)).textsLeft);
  assert.deepEqual(textsLeft, [1, 1, 1, 0], 'the owner reads how many other texts still hold the name');
  assert.equal(sql.prepare("DELETE FROM account_passwords WHERE email = 'mate@example.com'").run().changes, 1, 'the teammate can still sign in');
  assert.deepEqual(['word-1', 'word-2', 'word-3', 'word-4', 'word-5', 'word-6'].map(words), [
    ['Follow up with a deleted contact', 'Mary Ann Kelly knows a deleted contact. a deleted contact called.', null],
    ['Next step with Mary Ann Kelly', 'Ann Kelly sent her.', 'mary.kelly@example.ie'],
    ['Call the HR team at Acme', 'The HR Team answers at hr@acme.example.uk.', 'mary.kelly@example.ie'],
    ['Write to a deleted contact', 'a deleted contact of Acme', null],
    ['Address of Seán', 'a deleted contact bounced. Seán Byrne has a new one.', 'sean.new@example.ie'],
    ['CV of Mary', 'Send it to mate@example.com first, then to gradharbour@example.com.', 'mary.kelly@example.ie']]);
  // A chat stays while somebody else gave its number: on a booking (Contacts keeps only the first number of a person), or without the country code.
  const johnId = await add('john.phone@example.ie', 'John', 'Phone', '+353 87 555 0505');
  sql.prepare("INSERT INTO intro_calls (id, name, email, phone, starts_at, created_at) VALUES ('call-mary', 'Mary Ann Kelly', 'mary.kelly@example.ie', '087 555 0505', ?, ?)").run(iso(90000), iso());
  const farId = await add('far.one@example.sg', 'Far', 'One', '+65 9123 4567');
  await add('far.two@example.sg', 'Far', 'Two', '9123 4567');
  for (const [id, wa] of [['number-mary', '353875550505'], ['number-far', '6591234567']]) { chat.run(id, wa, 'Somebody', iso(), iso()); wrote.run(id + '-1', id, wa, 'Hi', iso()); }
  for (const id of [johnId, farId]) await eraseId(id);
  assert.deepEqual(sql.prepare("SELECT c.id, COUNT(m.id) AS n FROM wa_chats c LEFT JOIN wa_messages m ON m.chat_id = c.id WHERE c.id LIKE 'number-%' GROUP BY 1 ORDER BY 1").all().map((item) => Object.values(item)),
    [['number-far', 1], ['number-mary', 1]]);
  // Only a first name is asked on the contact page: it goes from the tasks about them, and nowhere else. STOP is kept, as a bare number.
  enquiry('zofia@example.pl', 'Zofia');
  sql.prepare("INSERT INTO intro_calls (id, name, email, phone, starts_at, created_at) VALUES ('call-zofia', 'Zofia', 'zofia@example.pl', '+353 (0)87 555 0404', ?, ?)").run(iso(-95000), iso());
  await sync();
  task.run('word-8', 'Reply to Zofia', 'Zofia rang twice, write to zofia@example.pl', 'zofia@example.pl', iso(), iso());
  task.run('word-9', 'Zofia Byrne wants a call', 'Not our Zofia', 'mary.kelly@example.ie', iso(), iso());
  chat.run('number-stop', '353875550404', 'Zofia', iso(), iso()); wrote.run('number-stop-1', 'number-stop', '353875550404', 'STOP', iso());
  sql.exec("UPDATE wa_chats SET opted_out = 1, state = 'closed' WHERE id = 'number-stop'");
  await eraseId((await person('zofia@example.pl')).id);
  assert.deepEqual(['word-8', 'word-9'].map(words), [['Reply to a deleted contact', 'a deleted contact rang twice, write to a deleted contact', null], ['Zofia Byrne wants a call', 'Not our Zofia', 'mary.kelly@example.ie']]);
  assert.deepEqual([Object.values(sql.prepare("SELECT wa_id, name, opted_out FROM wa_chats WHERE id = 'number-stop'").get()), sql.prepare("SELECT COUNT(*) AS n FROM wa_messages WHERE chat_id = 'number-stop'").get().n], [['353875550404', '', 1], 0]);
  // Somebody who made a log-in and never opened the dashboard has no customer account, so the log-in goes here, with its lines in the log. An
  // employer's contact also stands in Hiring contacts: it moves to the do-not-contact list there, which the team's other tools read too.
  const halfId = await add('half.way@acme.example', 'Half', 'Way');
  const later = iso(90000);
  sql.prepare("INSERT INTO account_passwords (email, name, password_hash, created_at, updated_at) VALUES ('half.way@acme.example', 'Half Way', 'x', ?, ?)").run(iso(), iso());
  sql.prepare("INSERT INTO account_password_failures (email, failures, paused_until, updated_at) VALUES ('half.way@acme.example', 1, NULL, ?)").run(iso());
  sql.prepare("INSERT INTO account_email_codes (token_hash, email, code_hash, tries, created_at, expires_at, purpose, name, password_hash) VALUES ('t-half', 'half.way@acme.example', 'c', 0, ?, ?, 'reset', NULL, 'h')").run(iso(), later);
  sql.prepare("INSERT INTO account_sessions VALUES ('s-half', 'email:half', 'half.way@acme.example', 'Half Way', ?)").run(later);
  const logged = sql.prepare("INSERT INTO staff_activity (actor_kind, actor_id, actor_email, action, subject_id, occurred_at) VALUES (?, ?, 'Half.Way@acme.example', ?, 'email:half', ?)");
  logged.run('customer', 'email:half', 'Account created with email and password', iso());
  logged.run('visitor', 'visitor', 'Wrong password entered', iso());
  sql.prepare("INSERT INTO hiring_contacts (id, email, full_name, title, company, company_domain, kind, verification, synced_by, created_at, updated_at) VALUES ('h-half', 'Half.Way@acme.example', 'Half Way', 'Recruiter', 'Acme', 'acme.example', 'hr', 'vendor', 'x', ?, ?)").run(iso(), iso());
  assert.deepEqual(await eraseId(halfId), { erased: true, stays: ['list'], textsLeft: 0 });
  assert.deepEqual([holds('half.way@acme.example'), holds('Half Way')], [['hiring_contact_optouts.email'], []]);
  assert.deepEqual(Object.values(sql.prepare("SELECT source, reason, recorded_by FROM hiring_contact_optouts WHERE email = 'half.way@acme.example'").get()), ['gradharbour', 'Asked to be forgotten', 'owner@example.com']);
  assert.deepEqual(sql.prepare("SELECT actor_kind, actor_id, actor_email, action, subject_id FROM staff_activity WHERE actor_id = 'deleted-account' AND action <> 'Account opened' ORDER BY action").all().map((item) => Object.values(item)),
    [['customer', 'deleted-account', 'deleted account', 'Account created with email and password', 'deleted-account'], ['visitor', 'deleted-account', 'deleted account', 'Wrong password entered', 'deleted-account']]);
  // A call that is still to come is cancelled first.
  const eveId = await add('eve.call@example.ie', 'Eve', 'Call');
  sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES ('enq-eve', 'eve.call@example.ie', 'Intro call booked', ?)").run(iso());
  sql.prepare("INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, created_at) VALUES ('call-eve', 'enq-eve', 'Eve Call', 'eve.call@example.ie', '2099-01-05T11:00:00.000Z', ?)").run(iso());
  assert.match((await eraseId(eveId, 409)).error, /^Cancel their call on .*5 January.* first: find their message under Messages > Website/);
  // Without its message nobody can press "Cancel call", so such a call stops nothing.
  sql.exec("UPDATE intro_calls SET enquiry_id = NULL WHERE id = 'call-eve'");
  await eraseId(eveId);
  assert.deepEqual(holds('eve.call@example.ie'), []);
  // What may still stand in the team's calendar is said: a call that is over, or one the calendar could not take out. Not one that it did.
  for (const [n, [status, error, stays]] of [['done', null, ['calendar']], ['cancelled', 'Google said no', ['calendar']], ['cancelled', null, []]].entries()) {
    const email = `calendar${n}@example.ie`, id = await add(email, 'Cal', 'Endar' + n);
    sql.prepare("INSERT INTO intro_calls (id, name, email, starts_at, status, calendar_event_id, created_at) VALUES (?, 'Cal', ?, ?, ?, 'event-12345', ?)").run('cal-' + n, email, iso(-9000000 - n * 60000), status, iso());
    if (status === 'cancelled') sql.prepare("INSERT INTO crm_jobs (id, kind, topic, ref_id, dedupe, not_before, created_at, done_at, error) VALUES (?, 'calendar', 'calendar-cancel', ?, ?, ?, ?, ?, ?)")
      .run('cal-job-' + n, 'cal-' + n, 'calendar-cancel:cal-' + n, iso(), iso(), iso(), error);
    assert.deepEqual((await eraseId(id)).stays, stays, `${status} ${error}`);
  }
  // The inbox of a company is the company's: it stays in Hiring contacts when one person who wrote from it is erased.
  const inboxId = await add('jobs@inbox.example', 'One', 'Writer');
  sql.prepare("INSERT INTO hiring_contacts (id, email, company, company_domain, kind, verification, synced_by, created_at, updated_at) VALUES ('h-inbox', 'jobs@inbox.example', 'Inbox', 'inbox.example', 'inbox', 'printed', 'x', ?, ?)").run(iso(), iso());
  sql.prepare("INSERT INTO hiring_contact_sends (id, email, match_id, candidate_id, sent_by, sent_at) VALUES ('s-inbox', 'jobs@inbox.example', 'm', 'c', 'x', ?), ('s-half', 'half.way@acme.example', 'm', 'c', 'x', ?)").run(iso(), iso());
  assert.deepEqual((await eraseId(inboxId)).stays, ['inbox']);
  assert.deepEqual(holds('jobs@inbox.example'), ['hiring_contacts.email', 'hiring_contact_sends.email']);
  // A saved list that searches for them goes, with its name in the log. Other lists stay.
  const listed = await add('petra.quill@example.ie', 'Petra', 'Quill');
  for (const [name, q] of [['Petra Quill friends', 'petra.quill@example.ie'], ['Quill search', 'petra quill'], ['Warm leads', 'quill']]) await call('/api/staff/crm/lists', { method: 'POST', headers: admin, data: { name, filter: { q } } });
  sql.prepare("INSERT INTO staff_activity (actor_id, actor_email, action, subject_id, occurred_at) VALUES ('x', 'owner@example.com', 'Saved a Contacts list', 'Petra Quill friends', ?)").run(iso());
  await eraseId(listed);
  assert.deepEqual([holds('petra.quill@example.ie'), holds('Petra Quill'), sql.prepare('SELECT name FROM crm_lists').all().map((row) => row.name).filter((name) => /quill|warm/i.test(name))], [[], [], ['Warm leads']]);
  const [twin] = [await add('petra.one@example.ie', 'Petra', 'Quill'), await add('petra.two@example.ie', 'Petra', 'Quill')];
  await call('/api/staff/crm/lists', { method: 'POST', headers: admin, data: { name: 'Both Petras', filter: { q: 'Petra Quill' } } });
  assert.deepEqual([(await eraseId(twin)).textsLeft, sql.prepare("SELECT COUNT(*) AS n FROM crm_lists WHERE name = 'Both Petras'").get().n], [1, 1]);
  // Why somebody is not to be contacted is written about them. It stands on their record and goes with it, so the activity log does not repeat it.
  const dncId = await add('dnc.reason@example.ie', 'Dnc', 'Reason');
  await call('/api/staff/crm/people/bulk', { method: 'POST', headers: admin, data: { ids: [dncId], action: 'dnc', value: true, reason: 'Dnc Reason is angry about a refund' } });
  assert.equal((await record(dncId)).person.dncReason, 'Dnc Reason is angry about a refund');
  await eraseId(dncId);
  assert.deepEqual([holds('Dnc Reason'), holds('angry about a refund')], [[], []]);
  // Somebody who opened an account after the list was read is a customer: nothing of theirs goes this way.
  const patId = await add('pat.new@example.ie', 'Pat', 'New');
  task.run('word-7', 'Follow up with Pat New', null, 'pat.new@example.ie', iso(), iso());
  sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('pat-account', 'pat.new@example.ie', ?)").run(iso());
  assert.match((await eraseId(patId, 409)).error, /customer account/);
  assert.deepEqual(words('word-7'), ['Follow up with Pat New', null, 'pat.new@example.ie']);
  sql.exec("DELETE FROM candidates WHERE id = 'pat-account'");
  sql.exec("DELETE FROM wa_messages WHERE chat_id LIKE 'number-%'; DELETE FROM wa_chats WHERE id LIKE 'number-%'; DELETE FROM intro_calls WHERE id = 'call-mary'; DELETE FROM staff_tasks WHERE id LIKE 'word-_'");
  for (const email of ['pat.new@example.ie', 'far.two@example.sg', 'sean.new@example.ie', 'mary.kelly@example.ie']) await eraseId((await person(email)).id);
});

await section('C6: the person sheet data says Do not contact, for a merged email too.', async () => {
  const sheet = (email, headers = owner) => call('/api/staff/crm/person?email=' + encodeURIComponent(email), { headers });
  enquiry('dnc.person@example.ie', 'Dnc Person');
  await sync();
  const plain = await sheet('dnc.person@example.ie');
  assert.deepEqual([plain.dnc, plain.dncReason], [false, '']);
  const { id: old } = await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'dnc.old@example.ie' } }, 201);
  const { id } = await person('dnc.person@example.ie');
  await call('/api/staff/crm/people/' + id + '/merge', { method: 'POST', headers: admin, data: { otherId: old } });
  await patch(id, { dnc: true, dncReason: 'Asked us by phone to stop' });
  for (const email of ['dnc.person@example.ie', 'dnc.old@example.ie']) {
    const { dnc, dncReason } = await sheet(email, bookingStaff);
    assert.deepEqual([dnc, dncReason], [true, 'Asked us by phone to stop'], email);
  }
  assert.equal((await sheet('nobody.known@example.ie')).dnc, false);
});

await section('C8: a deal amount with a decimal comma is refused, thousands commas are fine.', async () => {
  const deal = (amount, status) => call('/api/staff/crm/deals', { method: 'POST', headers: admin, data: { name: 'Amount ' + amount, companyId: globex, amount } }, status);
  for (const amount of ['349,50', '349,5', '0,99', '12,34,56', '1,2345', ',500', '12,5x', '1.234,50', '12345678', '12,345,678', '1,,000']) {
    assert.match((await deal(amount, 422)).error, /for example 349 or 349\.50/, amount);
  }
  // Above what the database holds: a clear answer, not "temporarily unavailable".
  assert.match((await deal('1,234,567', 422)).error, /at most 1,000,000 euro/);
  for (const [amount, cents] of [['349.50', 34950], ['€ 1,234.50', 123450], ['1,000,000', 100000000], ['1 234', 123400], ['0.99', 99], [250, 25000], ['', 0]]) {
    const { id } = await deal(amount, 201);
    assert.equal(sql.prepare('SELECT amount_cents AS n FROM crm_deals WHERE id = ?').get(id).n, cents, String(amount));
  }
});

await section('C9: companies come 50 at a time.', async () => {
  const insert = sql.prepare("INSERT INTO crm_companies (id, name, source, created_by, created_at, updated_by, updated_at) VALUES (?, ?, 'manual', 'x', ?, 'x', ?)");
  for (let i = 0; i < 60; i++) insert.run('bulk-' + i, 'Bulk Co ' + String(i).padStart(2, '0'), iso(), iso());
  const first = await call('/api/staff/crm/companies?q=bulk%20co', { headers: admin });
  const second = await call('/api/staff/crm/companies?q=bulk%20co&page=1', { headers: admin });
  assert.deepEqual([first.companies.length, first.more, second.companies.length, second.more], [50, true, 10, false]);
});

await section('C10: a merged email finds the person it was merged into.', async () => {
  const { id: keep } = await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'win@example.ie', firstName: 'Win' } }, 201);
  const { id: lose } = await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'lose.search@example.ie' } }, 201);
  await call('/api/staff/crm/people/' + keep + '/merge', { method: 'POST', headers: admin, data: { otherId: lose } });
  const found = (await people('q=LOSE.search')).people;
  assert.deepEqual(found.map((item) => [item.id, item.email, item.mergedEmails]), [[keep, 'win@example.ie', ['lose.search@example.ie']]]);
  assert.deepEqual((await people('q=win%40example.ie')).people[0].mergedEmails, ['lose.search@example.ie']);
  assert.deepEqual((await people('q=niamh.lead')).people[0].mergedEmails, []);
  await call('/api/staff/crm/people', { method: 'POST', headers: admin, data: { email: 'lose.search@example.ie' } }, 409);
});

await section('C11: spam stays out of Contacts, and "Not spam" brings the person in.', async () => {
  fitCheck('spam.check@example.ie', 'Spam Check', { phone: '087 000 1234', optIn: 1, at: iso(-3 * 86400000) });
  const held = sql.prepare("SELECT id FROM public_enquiries WHERE reply_email = 'spam.check@example.ie'").get().id;
  sql.prepare("UPDATE public_enquiries SET spam_status = 'spam', spam_reasons = 'spam words' WHERE id = ?").run(held);
  const old = enquiry('spam.message@example.ie', 'Spam Message', { spam: 'spam', at: iso(-3 * 86400000) });
  fitCheck('spam.now@example.ie', 'Spam Now', { optIn: 1, at: iso(6) });
  sql.prepare("UPDATE public_enquiries SET spam_status = 'spam' WHERE reply_email = 'spam.now@example.ie'").run();
  await sync();
  for (const email of ['spam.check@example.ie', 'spam.message@example.ie', 'spam.now@example.ie']) assert.equal(await person(email), undefined, email);
  await spamButton(held, false);
  await spamButton(old, false);
  const mark = () => JSON.parse(sql.prepare("SELECT value FROM crm_settings WHERE key = 'records_sync'").get().value).since;
  const since = mark();
  await sync();
  const check = await person('spam.check@example.ie');
  assert.deepEqual([check?.name, check?.phone, check?.consent, check?.stage, check?.source], ['Spam Check', '087 000 1234', 'opt_in', 'lead', 'website']);
  assert.equal((await person('spam.message@example.ie'))?.name, 'Spam Message');
  assert.equal(mark(), since, 'the sync mark never moves back');
  // Read once: what staff change afterwards stays.
  await patch(check.id, { consent: 'none', stage: 'other' });
  sql.prepare("UPDATE funnel_leads SET marketing_opt_in = 1 WHERE email = 'spam.check@example.ie'").run();
  await sync();
  assert.deepEqual([(await person('spam.check@example.ie')).consent, (await person('spam.check@example.ie')).stage], ['none', 'other']);
  // Marking a known person's message as spam does not remove the person.
  await spamButton(old, true);
  await sync();
  assert.ok(await person('spam.message@example.ie'));
});

await section('E13: a message the filter held gets its receipt after "Not spam", once and only when it is still fresh.', async () => {
  env.GRADHARBOUR_BRIDGE_KEY = 'k'.repeat(40);
  try {
    const jobs = (id) => sql.prepare('SELECT recipient, dedupe FROM crm_jobs WHERE ref_id = ?').all(id).map((item) => ({ ...item }));
    const held = (email, { reasons = 'sent within 4 seconds; 3 links', at = iso(-3600), status = 'new', source = 'google' } = {}) => {
      const id = enquiry(email, 'Held Person', { spam: 'spam', at });
      sql.prepare('UPDATE public_enquiries SET spam_reasons = ?, workflow_status = ?, source = ? WHERE id = ?').run(reasons, status, source, id);
      return id;
    };
    const real = held('held.real@example.ie');
    assert.deepEqual(await spamButton(real, false), { id: real, spamStatus: 'clean', spamReasons: 'Marked not spam by mate@example.com' });
    assert.deepEqual(jobs(real), [{ recipient: 'held.real@example.ie', dedupe: 'form-receipt:' + real }], 'the receipt, no team alert');
    await spamButton(real, false);
    await spamButton(real, true);
    await spamButton(real, false);
    assert.equal(jobs(real).length, 1);
    const none = {
      'marked by hand: it had its receipt when it came': held('held.hand@example.ie', { reasons: 'Marked spam by mate@example.com' }),
      'older than two days': held('held.late@example.ie', { at: iso(-50 * 3600) }),
      'already answered': held('held.done@example.ie', { status: 'replied' }),
      'an email to support@ has its own receipt': held('held.mail@example.ie', { source: 'email' }),
    };
    for (const [why, id] of Object.entries(none)) {
      await spamButton(id, false);
      assert.equal(jobs(id).length, 0, why);
    }
    assert.equal((await spamButton('missing', false, 404)).error, 'This website message was removed.');
  } finally { delete env.GRADHARBOUR_BRIDGE_KEY; }
});

await section('C14: a phone from our own export is kept, a dropped phone is reported, and "(0)" is left out of WhatsApp links.', async () => {
  const result = await importRowsOf([{ email: 'phone.export@example.ie', phone: "'+353 87 555 9999" }, { email: 'phone.plain@example.ie', phone: '+353 87 555 8888' },
    { email: 'phone.two@example.ie', phone: '087 123 4567 / 01 234 5678' }, { email: 'phone.zero@example.ie', phone: '+353 (0)87 123 4567' },
    { email: 'phone.none@example.ie' }, { email: 'phone.word@example.ie', phone: 'n/a' }]);
  assert.deepEqual([result.added, result.skipped, result.problems], [6, 0, []], 'nobody is left out because of a phone');
  assert.equal(result.phonesDropped, 2);
  assert.deepEqual(result.phoneProblems.map((item) => item.row), [3, 6]);
  for (const item of result.phoneProblems) assert.match(item.reason, /^Phone not saved/);
  const phone = async (email) => (await record((await person(email)).id)).person;
  assert.equal((await phone('phone.export@example.ie')).phone, '+353 87 555 9999');
  assert.equal((await phone('phone.two@example.ie')).phone, null);
  assert.equal((await phone('phone.zero@example.ie')).whatsapp, 'https://wa.me/353871234567');
  // A local number in brackets keeps its digits.
  sql.prepare("UPDATE crm_people SET phone = '(087) 123 4567' WHERE email = 'phone.zero@example.ie'").run();
  assert.equal((await phone('phone.zero@example.ie')).whatsapp, 'https://wa.me/353871234567');
});

// ---------- The screens, run with no browser (scripts/page-probe.mjs): real modules, real requests to this worker ----------
const { openPage } = await import('../scripts/page-probe.mjs');
const site = (path, init) => worker.fetch(new Request(origin + path, { method: init.method, body: init.body, headers: { origin, ...owner, ...init.headers,
  'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
const contactsPage = () => openPage({ views: { contacts: 'contacts-root' }, modules: ['staff-contacts.js'], fetch: site });
const names = (page) => page.document.querySelectorAll('button.ct-open').map((item) => item.textContent);

await section('C9 on screen: "Show more" adds the next companies and a new search starts again.', async () => {
  const page = await contactsPage();
  page.start();
  page.show('contacts');
  (await page.until(() => page.button('Companies'))).click();
  await page.until(() => names(page).includes('Bulk Co 00'), 'the companies');
  // 15 rows at a time (QA 23 Dec 2026: 50 rows were 13,500 px on a phone). The next 50 are asked for when those on hand are used up.
  assert.equal(names(page).length, 15);
  const total = Number(page.document.querySelector('.ct-company-view .ct-seg-count').textContent);
  const more = page.button('Show more');
  assert.equal(more.hidden, false);
  while (!more.hidden) {
    const before = names(page).length;
    more.click();
    await page.until(() => names(page).length > before, 'more companies');
  }
  assert.ok(page.requests.some((line) => /companies\?page=1/.test(line)), 'the second page was needed');
  assert.equal(names(page).length, total);
  assert.equal(new Set(names(page)).size, total, 'no company twice');
  assert.equal(page.button('Show more').hidden, true);
  page.field('Search').write('Bulk Co 5');
  await page.until(() => names(page).length === 10, 'the search');
  assert.ok(page.requests.at(-1).includes('page=0'));
});

await section('C10 on screen: the deal form and "Open in Contacts" accept a merged email.', async () => {
  const page = await contactsPage();
  page.start();
  page.show('contacts');
  (await page.until(() => page.button('Deals'))).click();
  (await page.until(() => page.button('New deal'))).click();
  (await page.until(() => page.field('Deal'))).value = 'Merged deal';
  page.field('Person (email)').value = 'lose.search@example.ie';
  page.button('Open deal').closest('form').submit();
  await page.until(() => sql.prepare("SELECT 1 FROM crm_deals WHERE name = 'Merged deal'").get(), 'the deal');
  assert.equal(sql.prepare("SELECT p.email FROM crm_deals d JOIN crm_people p ON p.id = d.person_id WHERE d.name = 'Merged deal'").get().email, 'win@example.ie');
  // Another part of an address is not enough: 'search@example.ie' must not link 'lose.search@example.ie'.
  (await page.until(() => page.button('New deal'))).click();
  (await page.until(() => page.field('Deal') && page.field('Deal').value === '' && page.field('Deal'))).value = 'Wrong person';
  page.field('Person (email)').value = 'search@example.ie';
  page.button('Open deal').closest('form').submit();
  await page.until(() => page.document.body.textContent.includes('Add search@example.ie to Contacts first'), 'the refusal');
  page.document.dispatchEvent(new CustomEvent('gh:open-contact', { detail: { email: 'lose.search@example.ie' } }));
  await page.until(() => page.document.getElementById('d-sheet-title')?.textContent === 'Win', 'the person sheet');
  page.document.dispatchEvent(new CustomEvent('gh:open-contact', { detail: { email: 'not.there@example.ie' } }));
  await page.until(() => page.document.getElementById('contacts-root').textContent.includes('not.there@example.ie is not in Contacts'), 'the message');
});

await section('C3 and C14 on screen: the import box says the limit, reads an Excel CSV with accents, and lists dropped phones.', async () => {
  const page = await contactsPage();
  page.start();
  page.show('contacts');
  (await page.until(() => page.button('Imports'))).click();
  const box = await page.until(() => page.document.querySelector('.ct-imports'));
  assert.match(box.textContent, /at most 5,000 people/i);
  const file = page.field('CSV file');
  const give = (bytes) => { file.files = [new File([bytes], 'list.csv')]; file.dispatchEvent(new Event('change')); };
  give(['Email\n', ...Array.from({ length: 5001 }, (_, i) => `row${i}@example.ie\n`)].join(''));
  await page.until(() => /at most 5,000/.test(box.querySelector('.portal-feedback').textContent), 'the limit message');
  // "Seán" as Excel's plain CSV saves it (Windows-1252), then as UTF-8 with a byte-order mark.
  give(Uint8Array.from('Email,Name,Phone\nexcel.sean@example.ie,Se\u00e1n \u00d3 Br\u00f3in,087 123 4567 / 01 234 5678\n', (letter) => letter.charCodeAt(0)));
  await page.until(() => box.textContent.includes('Se\u00e1n \u00d3 Br\u00f3in'), 'the accents');
  page.field('Where the list came from').value = 'Excel';
  page.button('Import').closest('form').submit();
  await page.until(() => box.textContent.includes('Done.'), 'the import');
  assert.match(box.textContent, /1 phone number was not saved/);
  assert.match(box.textContent, /Row 2: Phone not saved/);
  assert.equal((await person('excel.sean@example.ie')).name, 'Se\u00e1n \u00d3 Br\u00f3in');
  give('\ufeffEmail,Name\nutf.sean@example.ie,Se\u00e1n Utf\n');
  await page.until(() => box.textContent.includes('Se\u00e1n Utf'), 'the UTF-8 file');
});

const crmPage = (session) => openPage({ modules: ['staff-crm.js'], fetch: site, session, views: { contacts: 'contacts-root', messages: [['staff-enquiries', 'ul'], ['more-enquiries', 'button'],
  'enquiry-feedback', 'enquiry-counts', ['refresh-enquiries', 'button'], ['enquiry-filters', 'form'], ['enquiry-status', 'select'], ['enquiry-form', 'select'], ['enquiry-spam', 'select'],
  ['enquiry-search', 'input'], 'enquiry-dates', 'enquiries'] } });
await section('C6 on screen: the person sheet warns and offers no email, WhatsApp or template for a do-not-contact person.', async () => {
  const sheet = async (email, can = []) => {
    const page = await crmPage({ role: 'owner', email: 'owner@example.com', can });
    const opened = [];
    page.document.addEventListener('gh:open-contact', (event) => opened.push([event.detail.email, page.document.getElementById('contacts').classList.contains('is-active')]));
    page.start();
    // The sheet itself needs only 'ops' for its Contacts button; the boards of the other tabs stay out of this page.
    page.kit.openPerson(email);
    await page.until(() => page.button('Copy email'), 'the person sheet');
    return { page, opened, text: page.document.querySelector('.d-sheet-body').textContent, body: page.document.querySelector('.d-sheet-body') };
  };
  fitCheck('sheet.ok@example.ie', 'Sheet Ok', { phone: '087 222 3333', at: iso(7) });
  fitCheck('sheet.stop@example.ie', 'Sheet Stop', { phone: '087 222 4444', at: iso(7) });
  await sync();
  await patch((await person('sheet.stop@example.ie')).id, { dnc: true, dncReason: 'Asked us by phone to stop' });
  const fine = await sheet('sheet.ok@example.ie');
  assert.ok(fine.page.link('Email in Gmail') && fine.page.link('WhatsApp') && fine.text.includes('Write from a template'));
  assert.equal(fine.page.button('Open in Contacts'), null, 'booking staff cannot open Contacts');
  assert.ok(!fine.text.includes('Do not contact'));
  const stop = await sheet('sheet.stop@example.ie');
  assert.ok(stop.text.startsWith('Do not contact. Asked us by phone to stop'), stop.text.slice(0, 80));
  assert.equal(stop.page.link('Email in Gmail'), null);
  assert.equal(stop.page.link('WhatsApp'), null);
  assert.ok(!stop.text.includes('Write from a template'));
  assert.ok(stop.page.button('Copy email') && stop.page.button('Show their messages'));
});
await section('C6 on screen: "Open in Contacts" shows the tab and opens the record.', async () => {
  const page = await openPage({ modules: ['staff-contacts.js', 'staff-crm.js'], fetch: site, session: { role: 'admin', email: 'mate@example.com', can: ['ops'] },
    views: { contacts: 'contacts-root', growth: ['lead-board', ['more-leads', 'button'], 'lead-feedback', ['refresh-leads', 'button'], 'lead-summary', 'lead-dates', 'channel-dates',
      'channel-feedback', ['channel-rows', 'tbody'], ['refresh-channels', 'button'], ['utm-form', 'form'], 'utm-feedback', ['utm-link', 'input'], 'utm-pages'] } });
  page.document.getElementById('utm-form').elements = { channel: { value: 'linkedin' }, campaign: { value: '' }, page: { value: '/' } };
  page.start();
  page.show('growth');
  await page.settle();
  page.kit.openPerson('sheet.stop@example.ie');
  (await page.until(() => page.button('Open in Contacts'), 'the button')).click();
  assert.ok(page.document.getElementById('contacts').classList.contains('is-active'), 'the Contacts tab');
  await page.until(() => page.document.querySelector('.d-sheet-body')?.textContent.includes('Duplicates and merging'), 'the record in Contacts');
  assert.equal(page.document.getElementById('d-sheet-title').textContent, 'Sheet Stop');
});
assert.deepEqual(failed, [], failed.length + ' sections failed');
