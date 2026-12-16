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
await call('/api/staff/crm/people/' + ciara.id, { method: 'DELETE', headers: owner }, 204);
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
