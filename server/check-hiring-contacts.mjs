import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Hiring contacts (job engine v2, spec section 6, master plan Contract 3). Part 1: the rules (webmail, one-person firms, work
// addresses, verification words, linking a role to its employer's contacts, the draft and its opt-out line). Part 2: the worker:
// the agent push and opt-out routes, the staff list, "Mark sent by hand" (one message per contact per role), "Do not contact",
// the audit log, roles and permissions, and that nothing is ever sent. Fictional people and companies only.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/hiring-contacts-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { webmail: hcWebmail, site: hcSite, domain: hcDomain, roleDomain: hcRoleDomain, companyKey: hcCompanyKey, fn: hcFunction,'
  + ' check: hcCheckContact, link: hcRoleContacts, draft: hcDraft, OPT_OUT: HC_OPT_OUT, VERIFY: HC_VERIFICATION, KINDS: HC_KINDS };\nexport default createWorker('));
const { __probe: P, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- Part 1: rules ----------
for (const d of ['gmail.com', 'googlemail.com', 'outlook.com', 'outlook.ie', 'hotmail.com', 'hotmail.co.uk', 'live.ie', 'yahoo.com', 'yahoo.ie', 'yahoo.co.uk',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'protonmail.com', 'proton.me', 'pm.me', 'gmx.de', 'eircom.net', 'iol.ie', 'upcmail.ie', 'mail.com', 'zoho.com']) {
  assert.equal(P.webmail(d), true, d + ' is personal webmail');
}
for (const d of ['stripe.com', 'eir.ie', 'sky.uk', 'vodafone.com', 'mailchimp.com', 'outlookgroup.ie', 'gmailify.io', 'acme.ie', 'hubspot.com']) {
  assert.equal(P.webmail(d), false, d + ' is a company domain');
}
assert.deepEqual(['careers.acme.ie', 'jobs.acme.co.uk', 'acme.com', 'a.b.acme.com.au', 'localhost', ''].map(P.site),
  ['acme.ie', 'acme.co.uk', 'acme.com', 'acme.com.au', '', '']);
assert.deepEqual(['https://www.Acme.ie/about', 'www.acme.ie', 'ACME.IE.', 'not a domain', 'x', 42].map(P.domain), ['acme.ie', 'acme.ie', 'acme.ie', '', '', '']);
assert.deepEqual(['https://boards.greenhouse.io/acme/jobs/1', 'https://acme.wd3.myworkdayjobs.com/x', 'https://www.linkedin.com/jobs/view/1',
  'https://careers.acme.ie/jobs/9', 'https://jobs.acme.co.uk/r/1', 'nonsense'].map(P.roleDomain), ['', '', '', 'acme.ie', 'acme.co.uk', '']);
assert.equal(P.companyKey('Acme Ltd.'), P.companyKey('ACME Limited'));
assert.equal(P.companyKey('Café Teoranta'), 'cafe');
assert.notEqual(P.companyKey('Acme'), P.companyKey('Acme Health'));
assert.deepEqual(['Sales Development Representative', 'Head of Sales', 'Customer Success Manager', 'Software Engineer', 'Financial Analyst',
  'Data Analyst', 'Marketing Executive', 'Talent Partner', 'Barista'].map(P.fn),
['sales', 'sales', 'customer', 'engineering', 'finance', 'data', 'marketing', 'people', null]);
assert.deepEqual(Object.values(P.VERIFY), ['Printed on their site', 'Vendor verified', 'Pattern guess', 'Unknown'], 'verification in words');

const rec = (extra = {}) => ({ email: 'nora.hr@acme.ie', full_name: 'Nora Byrne', title: 'Talent Partner', company: 'Acme Ltd', company_domain: 'acme.ie',
  kind: 'talent', verification: 'vendor', source: 'Enrow', do_not_contact: false, opted_out_at: null, ...extra });
const ok = P.check(rec());
assert.equal(ok.ok, true, JSON.stringify(ok));
assert.deepEqual(ok.contact, { email: 'nora.hr@acme.ie', fullName: 'Nora Byrne', title: 'Talent Partner', company: 'Acme Ltd', companyDomain: 'acme.ie',
  kind: 'talent', jobFunction: null, verification: 'vendor', source: 'Enrow' });
const why = (extra) => P.check(rec(extra)).reason;
assert.equal(why({ do_not_contact: true }), 'do-not-contact');
assert.equal(P.check(rec({ do_not_contact: true })).optOut, true, 'a do-not-contact record goes on the list');
assert.equal(why({ opted_out_at: '2026-12-01T00:00:00Z' }), 'do-not-contact', 'an opted-out record is never stored');
for (const mail of ['nora@gmail.com', 'nora@outlook.ie', 'nora@hotmail.co.uk', 'nora@yahoo.com', 'nora@icloud.com']) {
  assert.equal(why({ email: mail, company_domain: mail.split('@')[1] }), 'personal-webmail', mail);
  assert.equal(why({ email: mail }), 'personal-webmail', mail + ' with a company domain');
}
assert.equal(why({ company_size: 1 }), 'one-person-firm');
assert.equal(why({ one_person: true }), 'one-person-firm');
assert.equal(why({ company_size: 0 }), 'one-person-firm');
assert.equal(P.check(rec({ company_size: 2 })).ok, true);
assert.equal(why({ email: 'nora@acme-holdings.com' }), 'not-company-address', 'a work address is at the company\'s own domain');
assert.equal(P.check(rec({ email: 'nora@eu.acme.ie' })).ok, true, 'a sub-domain of the company is a work address');
assert.equal(why({ email: 'not-an-email' }), 'invalid-email');
assert.equal(why({ kind: 'friend' }), 'invalid-kind');
assert.equal(why({ verification: 'sure' }), 'invalid-verification');
assert.equal(why({ company: '' }), 'invalid');
assert.equal(why({ full_name: 'x'.repeat(121) }), 'invalid');
assert.equal(why({ full_name: 'a@b.ie' }), 'invalid');
assert.equal(why({ company_domain: 'gmail.com', email: 'x@gmail.com' }), 'personal-webmail');
assert.equal(why({ company_domain: '' }), 'invalid-company-domain');
assert.equal(P.check(null).reason, 'invalid');
assert.equal(P.check(rec({ kind: 'hiring-manager', title: 'Head of Sales' })).contact.jobFunction, 'sales');

// Linking: HR and talent first, then the hiring manager for the role's function, then the inbox; best-verified first.
const C = (id, extra) => ({ id, email: id + '@acme.ie', fullName: id, title: null, company: 'Acme Ltd', companyDomain: 'acme.ie', kind: 'hr', jobFunction: null,
  verification: 'unknown', ...extra });
const pool = [C('inbox', { kind: 'inbox', verification: 'printed' }), C('eng-mgr', { kind: 'hiring-manager', jobFunction: 'engineering', verification: 'printed' }),
  C('sales-mgr', { kind: 'hiring-manager', jobFunction: 'sales', verification: 'pattern' }), C('hr-guess', { verification: 'pattern' }),
  C('talent', { kind: 'talent', verification: 'printed' }), C('other', { kind: 'other', verification: 'printed' }),
  C('elsewhere', { companyDomain: 'globex.ie', company: 'Globex', verification: 'printed' })];
const salesRole = { url: 'https://careers.acme.ie/jobs/1', company: 'Acme', role: 'Sales Development Representative' };
assert.deepEqual(P.link(salesRole, pool).map((c) => c.id), ['talent', 'hr-guess', 'sales-mgr', 'inbox']);
assert.deepEqual(P.link({ ...salesRole, url: 'https://boards.greenhouse.io/acme/jobs/1', company: 'ACME Limited' }, pool).map((c) => c.id),
  ['talent', 'hr-guess', 'sales-mgr', 'inbox'], 'a role on a hiring system is linked by the company name');
assert.deepEqual(P.link({ ...salesRole, url: 'https://boards.greenhouse.io/x/1', company: 'Initech' }, pool), [], 'no employer match: no contacts');
assert.deepEqual(P.link({ ...salesRole, role: 'Barista' }, pool).map((c) => c.id), ['talent', 'hr-guess', 'inbox'], 'no function: no hiring manager');

// The draft: the record's facts only, never guessed, always the opt-out line, never as the customer.
const role = { company: 'Acme', role: 'Sales Development Representative' };
const draft = P.draft({ customer: { name: 'Eva Example', educationLevel: 'MSc Marketing', skills: 'Sales, CRM, Cold calling, Excel, Spanish', location: 'Dublin' },
  role, contact: { fullName: 'Nora Byrne' }, staffName: 'Sam Staff' });
assert.equal(draft.subject, 'Sales Development Representative application: Eva Example');
assert.match(draft.body, /^Hello Nora,\n/);
assert.match(draft.body, /Eva Example recently applied for the Sales Development Representative role at Acme\./);
assert.match(draft.body, /- Education: MSc Marketing\n- Skills: Sales, CRM, Cold calling, Excel\n- Based in: Dublin/);
assert.ok(draft.body.endsWith(P.OPT_OUT.replace('{company}', 'Acme')), 'the opt-out line closes every draft');
assert.match(draft.body, /Sam Staff\nGradHarbour/);
assert.ok(!/\bI am Eva\b|\bmy CV\b|\bI applied\b/i.test(draft.body), 'never written as the customer');
const bare = P.draft({ customer: { name: 'Eva Example' }, role, contact: {}, staffName: 'sam@gradharbour.example' });
assert.match(bare.body, /^Hello,\n/);
assert.ok(!bare.body.includes('In short:') && !bare.body.includes('Education'), 'a fact the record lacks is left out');
assert.match(bare.body, /The GradHarbour team\nGradHarbour/, 'an email address is never used as a signature');
assert.ok(bare.body.includes('reply "no thanks"'));
assert.equal(P.draft({ customer: { name: '  ' }, role, contact: {} }), null, 'no customer name: no draft');

// ---------- Part 2: the worker ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
const names = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
for (const name of names) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
assert.ok(names.includes('0043_hiring_contacts.sql'));
assert.ok((await readFile(new URL('meta/_journal.json', migrations), 'utf8')).includes('0043_hiring_contacts'), '0043 is in the journal');
assert.match((await readFile(new URL('0043_hiring_contacts.sql', migrations), 'utf8')).replace(/--.*$/gm, ''),
  /^\s*CREATE TABLE hiring_contacts[^;]+;\s*CREATE INDEX[^;]+;\s*CREATE TABLE hiring_contact_optouts[^;]+;\s*CREATE INDEX[^;]+;\s*CREATE TABLE hiring_contact_sends[^;]+;\s*CREATE INDEX[^;]+;\s*$/,
  'the migration only adds');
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com',
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_RESEND_KEY: 're_' + 'a'.repeat(30) };
// Nothing on this page may leave the worker: every outside call is counted and must stay at zero.
let outside = 0;
globalThis.fetch = async () => { outside++; return new Response('{"id":"e"}', { status: 200 }); };
const origin = 'https://gradharbour.example';
const as = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
let key;
async function agent(path, { method = 'GET', data, auth } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { authorization: auth ?? ('Bearer ' + key),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const at = new Date().toISOString();
for (const id of ['owner', 'desk', 'admin']) await call('/api/account', { method: 'POST', headers: as(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'admin@example.com', role: 'admin', enabled: true } });
for (const id of ['eva', 'liam', 'noname']) await call('/api/account', { method: 'POST', headers: as(id) });
await call('/api/me/details', { method: 'PUT', headers: as('eva'), data: { values: { name: 'Eva Example', locations: 'Dublin', educationLevel: 'master',
  educationSubject: 'Marketing', roles: 'SDR', skills: 'Sales, CRM, Cold calling' } } });
await call('/api/me/details', { method: 'PUT', headers: as('liam'), data: { values: { name: 'Liam Test', locations: 'Cork', educationLevel: 'bachelor',
  roles: 'Engineer', skills: 'Python' } } });
const addRole = (id, candidate, company, title, url, status = 'submitted') => {
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES (?, ?, ?, ?, 'Dublin', ?, '', 'approved', ?)")
    .run(id, candidate, company, title, url, at);
  sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES (?, ?, ?, '', '', ?, ?)").run('a-' + id, id, status, at, at);
};
addRole('m-acme', 'eva', 'Acme', 'Sales Development Representative', 'https://careers.acme.ie/jobs/1');
addRole('m-acme-gh', 'liam', 'ACME Limited', 'Software Engineer', 'https://boards.greenhouse.io/acme/jobs/2');
addRole('m-globex', 'eva', 'Globex', 'Account Executive', 'https://jobs.lever.co/globex/3');
addRole('m-noname', 'noname', 'Acme', 'Sales Development Representative', 'https://careers.acme.ie/jobs/4');
addRole('m-gone', 'eva', 'Acme', 'Sales Manager', 'https://careers.acme.ie/jobs/5', 'withdrawn');
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES ('m-pending', 'eva', 'Acme', 'SDR', 'Dublin', 'https://careers.acme.ie/jobs/6', '', 'pending', ?)").run(at);

// The agent door: an agent key only.
key = (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'ops-console' } }, 201)).key;
await agent('/api/agent/contacts', { method: 'POST', data: { contacts: [] }, auth: '' }, 401);
await agent('/api/agent/contacts', { method: 'POST', data: { contacts: [] }, auth: 'Bearer gh_agent_' + 'x'.repeat(40) }, 401);
await call('/api/agent/contacts', { method: 'POST', headers: owner, data: { contacts: [] } }, 401);
await agent('/api/agent/contacts', { method: 'GET' }, 405);
await agent('/api/agent/contacts', { method: 'POST', data: { people: [] } }, 422);
await agent('/api/agent/contacts', { method: 'POST', data: { contacts: Array.from({ length: 201 }, () => rec()) } }, 413);
const push = async (contacts) => agent('/api/agent/contacts', { method: 'POST', data: { contacts } });
const first = await push([
  rec({ email: 'nora@acme.ie', kind: 'talent', verification: 'vendor' }),
  rec({ email: 'hr@acme.ie', full_name: null, title: null, kind: 'inbox', verification: 'printed' }),
  rec({ email: 'sean@acme.ie', full_name: 'Sean Head', title: 'Head of Sales', kind: 'hiring-manager', verification: 'pattern' }),
  rec({ email: 'ciara@acme.ie', full_name: 'Ciara Dev', title: 'Engineering Manager', kind: 'hiring-manager', verification: 'printed' }),
  rec({ email: 'aoife@acme.ie', full_name: 'Aoife People', title: 'HR Manager', kind: 'hr', verification: 'unknown' }),
  rec({ email: 'cfo@acme.ie', full_name: 'Finn Money', title: 'CFO', kind: 'other', verification: 'printed' }),
  rec({ email: 'nora@acme.ie' }),
  rec({ email: 'pat@gmail.com', company_domain: 'gmail.com' }),
  rec({ email: 'solo@solo.ie', company: 'Solo', company_domain: 'solo.ie', company_size: 1 }),
  rec({ email: 'dnc@acme.ie', do_not_contact: true }),
  rec({ email: 'old@acme.ie', opted_out_at: '2026-11-01T10:00:00Z' }),
  rec({ email: 'x@globex.ie', company: 'Globex', company_domain: 'globex.ie', kind: 'talent', verification: 'vendor' }),
  rec({ email: 'bad', kind: 'talent' }),
]);
assert.deepEqual(first.results.map((r) => r.state + (r.reason ? ' ' + r.reason : '')), ['created', 'created', 'created', 'created', 'created', 'created',
  'rejected duplicate', 'rejected personal-webmail', 'rejected one-person-firm', 'rejected do-not-contact', 'rejected do-not-contact', 'created', 'rejected invalid-email']);
assert.deepEqual(first.counts, { created: 7, updated: 0, unchanged: 0, rejected: 6, removed: 0 });
const stored = () => sql.prepare('SELECT email FROM hiring_contacts ORDER BY email').all().map((r) => r.email);
assert.ok(!stored().some((email) => /gmail|solo|dnc@|old@/.test(email)), 'nothing rejected is stored');
assert.deepEqual(sql.prepare('SELECT email, source FROM hiring_contact_optouts ORDER BY email').all().map((r) => ({ ...r })),
  [{ email: 'dnc@acme.ie', source: 'ops-console' }, { email: 'old@acme.ie', source: 'ops-console' }], 'an Ops Console opt-out is kept for good');
assert.equal(sql.prepare("SELECT job_function FROM hiring_contacts WHERE email = 'sean@acme.ie'").get().job_function, 'sales');
// Audited, one entry a batch, counts only: no address or name in the log.
const synced = () => sql.prepare("SELECT actor_kind, actor_email, details FROM staff_activity WHERE action = 'Hiring contacts synced' ORDER BY occurred_at").all();
assert.equal(synced().length, 1);
assert.equal(synced()[0].actor_kind, 'agent');
assert.equal(synced()[0].actor_email, 'agent:ops-console');
assert.ok(!/@|Nora|Byrne/.test(synced()[0].details), 'the log holds counts only');
// Again: unchanged; then a change: updated; a do-not-contact on a stored one: removed and on the list; an opted-out one: refused.
const again = await push([rec({ email: 'nora@acme.ie', kind: 'talent', verification: 'vendor' })]);
assert.equal(again.results[0].state, 'unchanged');
const changed = await push([rec({ email: 'nora@acme.ie', kind: 'talent', verification: 'printed', title: 'Senior Talent Partner' })]);
assert.equal(changed.results[0].state, 'updated');
assert.equal(sql.prepare("SELECT verification FROM hiring_contacts WHERE email = 'nora@acme.ie'").get().verification, 'printed');
await push([rec({ email: 'gone@acme.ie', kind: 'hr' })]);
const removed = await push([{ email: 'GONE@acme.ie', do_not_contact: true }]);
assert.deepEqual(removed.results[0], { email: 'gone@acme.ie', state: 'rejected', reason: 'do-not-contact', removed: true });
assert.ok(!stored().includes('gone@acme.ie'), 'an opt-out on the Ops Console side removes our copy');
assert.deepEqual((await push([rec({ email: 'gone@acme.ie', kind: 'hr' })])).results[0], { email: 'gone@acme.ie', state: 'rejected', reason: 'opted-out' },
  'an address on the list is never stored again');
assert.equal(synced().length, 6, 'every batch is audited');
// Somebody who was erased in Contacts, where only a hash of the address stays, is never stored again either.
const { createHash } = await import('node:crypto');
sql.prepare("INSERT INTO crm_suppressions (email_hash, reason, created_by, created_at) VALUES (?, 'erased', 'owner@example.com', '2026-12-24T00:00:00.000Z')")
  .run(createHash('sha256').update('erased@acme.ie').digest('hex'));
assert.deepEqual((await push([rec({ email: 'Erased@acme.ie', kind: 'hr' })])).results[0], { email: 'erased@acme.ie', state: 'rejected', reason: 'opted-out' });
assert.ok(!stored().includes('erased@acme.ie'));
// A copy from before the erasing goes with the next sync. The inbox of a company stays the company's, also when somebody who wrote from it was erased.
const old = (email, kind) => sql.prepare(`INSERT INTO hiring_contacts (id, email, company, company_domain, kind, verification, synced_by, created_at, updated_at)
  VALUES (?, ?, 'Acme', 'acme.ie', ?, 'vendor', 'x', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`).run('old-' + kind, email, kind);
old('erased@acme.ie', 'hr'); old('jobs@acme.ie', 'inbox');
sql.prepare("INSERT INTO crm_suppressions (email_hash, reason, created_by, created_at) VALUES (?, 'erased', 'owner@example.com', '2026-12-24T00:00:00.000Z')").run(createHash('sha256').update('jobs@acme.ie').digest('hex'));
const synced2 = await push([rec({ email: 'erased@acme.ie', kind: 'hr' }), rec({ email: 'jobs@acme.ie', kind: 'inbox', full_name: 'Erased Person', title: 'Recruiter' })]);
assert.deepEqual(Object.values(sql.prepare("SELECT kind, full_name, title FROM hiring_contacts WHERE email = 'jobs@acme.ie'").get()), ['inbox', null, null], 'the inbox, without the person');
assert.deepEqual([synced2.results[0], synced2.results[1].state, synced2.counts.removed], [{ email: 'erased@acme.ie', state: 'rejected', reason: 'opted-out', removed: true }, 'updated', 1]);
assert.deepEqual((await push([rec({ email: 'jobs@acme.ie', kind: 'hr' })])).results[0], { email: 'jobs@acme.ie', state: 'rejected', reason: 'opted-out' }, 'no person is added under that address');
assert.deepEqual([stored().includes('erased@acme.ie'), stored().includes('jobs@acme.ie')], [false, true]);
sql.exec("DELETE FROM hiring_contacts WHERE email = 'jobs@acme.ie'");

// Opt-outs back to the Ops Console.
const optAll = await agent('/api/agent/contacts/optouts');
assert.deepEqual(optAll.optouts.map((o) => o.email).sort(), ['dnc@acme.ie', 'gone@acme.ie', 'old@acme.ie']);
assert.equal(optAll.next, null);
await agent('/api/agent/contacts/optouts?since=yesterday-ish', {}, 422);
await agent('/api/agent/contacts/optouts', { method: 'POST', data: {} }, 405);
assert.deepEqual((await agent('/api/agent/contacts/optouts?since=' + encodeURIComponent(new Date(Date.now() + 60000).toISOString()))).optouts, []);
await agent('/api/agent/contacts/optouts', { auth: '' }, 401);

// ---------- The staff page ----------
await call('/api/staff/hiring-contacts', { headers: as('desk') }, 403);
await call('/api/staff/hiring-contacts', { headers: as('eva') }, 403);
await call('/api/staff/hiring-contacts', {}, 401);
const list = async (headers = owner) => call('/api/staff/hiring-contacts', { headers });
let data = await list(as('admin'));
const byMatch = (id) => data.roles.find((r) => r.matchId === id);
assert.deepEqual(data.roles.map((r) => r.matchId).sort(), ['m-acme', 'm-acme-gh', 'm-globex', 'm-noname'], 'sent roles only: not withdrawn, not pending');
assert.deepEqual(byMatch('m-acme').contacts.map((c) => c.email), ['nora@acme.ie', 'aoife@acme.ie', 'sean@acme.ie', 'hr@acme.ie'],
  'HR and talent first, then the sales manager for a sales role, then the inbox; the engineering manager and the CFO left out');
assert.deepEqual(byMatch('m-acme-gh').contacts.map((c) => c.email), ['nora@acme.ie', 'aoife@acme.ie', 'ciara@acme.ie', 'hr@acme.ie'],
  'a Greenhouse role is linked by the company name, with the engineering manager');
assert.deepEqual(byMatch('m-globex').contacts.map((c) => c.email), ['x@globex.ie'], 'a Lever role is linked to Globex by name, not to Acme');
const nora = byMatch('m-acme').contacts[0];
assert.deepEqual([nora.kindLabel, nora.verificationLabel, byMatch('m-acme').contacts[2].verificationLabel, byMatch('m-acme').contacts[1].verificationLabel],
  ['Talent', 'Printed on their site', 'Pattern guess', 'Unknown']);
assert.equal(nora.sent, null);
// The text of a draft is read when it is opened, not in the list (QA 23 Dec 2026, H5): the same rules, one contact at a time.
const draftOf = async (matchId, contactId, status = 200, headers = owner) => call('/api/staff/hiring-contacts/draft?' + new URLSearchParams({ matchId, contactId }), { headers }, status);
const noraDraft = (await draftOf('m-acme', nora.id)).draft;
assert.match(noraDraft.body, /^Hello Nora,/);
assert.match(noraDraft.body, /Eva Example recently applied for the Sales Development Representative role at Acme\./);
assert.match(noraDraft.body, /\n- Education: Master's\n- Skills: Sales, CRM, Cold calling\n- Based in: Dublin\n/,
  'the facts are the ones the customer saved in the form');
let drafts = 0;
for (const r of data.roles) for (const c of r.contacts) {
  const { draft: text } = await draftOf(r.matchId, c.id);
  assert.equal(Boolean(text), c.canDraft, 'canDraft says if there is a draft');
  if (text) { assert.ok(text.body.endsWith(P.OPT_OUT.replace('{company}', r.company)), 'opt-out line in every draft'); drafts++; }
}
assert.equal(drafts, 9);
assert.ok(byMatch('m-noname').contacts.every((c) => c.canDraft === false), 'a customer with no name in the record gets no draft');
await draftOf('m-acme', nora.id, 403, as('desk'));
await draftOf('m-acme', nora.id, 403, as('eva'));
await draftOf('m-pending', nora.id, 404);
await draftOf('m-acme', 'no-such-contact', 404);
await draftOf('m-acme', byMatch('m-globex').contacts[0].id, 422);
await call('/api/staff/hiring-contacts/draft', { headers: owner }, 422);
await call('/api/staff/hiring-contacts/draft', { method: 'POST', headers: owner, data: {} }, 405);
assert.deepEqual(data.counts, { roles: 4, withContacts: 4, contacts: 7, sent: 0, doNotContact: 3 });
// The customer never sees any of it.
const theirPage = await call('/api/progress', { headers: as('eva') });
assert.ok(theirPage.applications.some((item) => item.id === 'm-acme'), 'the customer sees the role');
for (const answer of [theirPage, await call('/api/me/details', { headers: as('eva') })]) {
  assert.doesNotMatch(JSON.stringify(answer), /nora@|hiring/i, 'nothing of its contacts on the customer\'s pages');
}

// Mark sent by hand: once per contact per role, only a linked contact, only a sent role.
const sent = (matchId, contactId, status = 200, headers = owner) => call('/api/staff/hiring-contacts/sent', { method: 'POST', headers, data: { matchId, contactId } }, status);
await sent('m-acme', nora.id, 403, as('desk'));
const done = await sent('m-acme', nora.id);
assert.equal(done.sent.by, 'owner@example.com');
assert.match((await sent('m-acme', nora.id, 409)).error, /^One message per contact per role: owner@example\.com already sent this one on /);
await sent('m-pending', nora.id, 404);
await sent('m-gone', nora.id, 404);
await sent('m-nope', nora.id, 404);
await sent('m-acme', 'no-such-contact', 404);
const ciara = byMatch('m-acme-gh').contacts.find((c) => c.email === 'ciara@acme.ie');
assert.match((await sent('m-acme', ciara.id, 422)).error, /not linked/, 'the engineering manager is not a contact for the sales role');
await call('/api/staff/hiring-contacts/sent', { method: 'POST', headers: owner, data: { matchId: 'm-acme' } }, 422);
await call('/api/staff/hiring-contacts/sent', { method: 'GET', headers: owner }, 405);
// The same contact for another role is a new message.
await sent('m-acme-gh', nora.id);
data = await list();
assert.deepEqual(byMatch('m-acme').contacts[0].sent.by, 'owner@example.com');
assert.equal(byMatch('m-acme').contacts[0].canDraft, false, 'sent: no second draft');
assert.ok(byMatch('m-acme').contacts[1].canDraft, 'the other contacts keep their drafts');
assert.equal(data.counts.sent, 2);
const sentLog = sql.prepare("SELECT actor_email, subject_id, candidate_id, details FROM staff_activity WHERE action = 'Hiring contact email sent by hand' ORDER BY occurred_at").all();
assert.deepEqual(sentLog.map((r) => [r.actor_email, r.subject_id, r.candidate_id]), [['owner@example.com', 'm-acme', 'eva'], ['owner@example.com', 'm-acme-gh', 'liam']],
  'each mark is audited, a refused one is not');
assert.ok(!sentLog.some((r) => r.details.includes('@')), 'no address in the log');

// Do not contact: off the list for good, here and (through the opt-out route) in the Ops Console.
const sean = byMatch('m-acme').contacts.find((c) => c.email === 'sean@acme.ie');
await call('/api/staff/hiring-contacts/do-not-contact', { method: 'POST', headers: as('desk'), data: { contactId: sean.id } }, 403);
await call('/api/staff/hiring-contacts/do-not-contact', { method: 'POST', headers: owner, data: { contactId: sean.id, reason: 'Replied no thanks' } });
assert.ok(!stored().includes('sean@acme.ie'));
await call('/api/staff/hiring-contacts/do-not-contact', { method: 'POST', headers: owner, data: { contactId: sean.id } }, 404);
await call('/api/staff/hiring-contacts/do-not-contact', { method: 'POST', headers: owner, data: { email: 'Someone.Else@Initech.ie' } });
await call('/api/staff/hiring-contacts/do-not-contact', { method: 'POST', headers: owner, data: { email: 'nope' } }, 422);
await sent('m-acme', sean.id, 404);
const opt = await agent('/api/agent/contacts/optouts?since=' + encodeURIComponent(at));
assert.deepEqual(opt.optouts.filter((o) => o.source === 'gradharbour').map((o) => o.email).sort(), ['sean@acme.ie', 'someone.else@initech.ie'],
  'our opt-outs go back to the Ops Console');
assert.equal(sql.prepare("SELECT reason, recorded_by FROM hiring_contact_optouts WHERE email = 'sean@acme.ie'").get().recorded_by, 'owner@example.com');
assert.equal((await push([rec({ email: 'sean@acme.ie', kind: 'hiring-manager', title: 'Head of Sales' })])).results[0].reason, 'opted-out',
  'the Ops Console cannot bring the address back');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Hiring contact set to do not contact'").get().n, 2);
data = await list();
assert.ok(!data.roles.some((r) => r.contacts.some((c) => c.email === 'sean@acme.ie')));
assert.equal(data.counts.doNotContact, 5);

// Software never sends: no outside call was made by any of the above.
assert.equal(outside, 0, 'no email or other outside call');
const page = await readFile(new URL('../dist/staff-hiring-contacts.js', import.meta.url), 'utf8');
for (const words of ['Mark sent by hand', 'Do not contact', "chip('Draft'", 'nothing is sent', 'One message per contact per role']) assert.ok(page.includes(words), words);
assert.ok(!/mail-drafts|\/send\b|resend|mailto:/i.test(page), 'the page has no send action');
assert.equal(page.split('One message per contact per role').length, 2, 'said once: on a draft that is closed for that reason');
// Files may be checked out with CRLF line ends (Windows); the check reads staff.html with LF.
const html = (await readFile(new URL('../dist/staff.html', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
assert.match(html, /<a href="#hiring-contacts" data-need="ops" hidden>/);
assert.match(html, /<div class="s-view" id="hiring-contacts" data-need="ops" hidden>\n<section class="portal-panel" id="hc-root"/);
assert.match(html, /<script type="module" src="\/staff-hiring-contacts\.js"><\/script>/);
// Account deletion removes the customer's sent marks.
assert.match(await readFile(new URL('./application-admin.mjs', import.meta.url), 'utf8'), /'hiring_contact_sends'/);

// ---------- QA 23 Dec 2026: findings C7, C13 and H5, each section runs even when an earlier one fails ----------
const failed = [];
async function section(name, run) {
  try { await run(); console.log('Passed ' + name); } catch (error) { failed.push(name); console.error('FAILED ' + name + '\n  ' + (error?.stack || error).split('\n').slice(0, 14).join('\n  ')); }
}
const contactOf = (list, matchId, email) => list.roles.find((r) => r.matchId === matchId)?.contacts.find((c) => c.email === email);
await section('C7: the opt-out line does not promise one message, and a contact says when we last wrote to them.', async () => {
  assert.match(P.OPT_OUT, /^You are getting this message because /);
  const before = await list();
  const ciaraNow = contactOf(before, 'm-acme-gh', 'ciara@acme.ie');
  assert.deepEqual([ciaraNow.sent, ciaraNow.lastSent], [null, null]);
  const mark = sql.prepare("INSERT INTO hiring_contact_sends (id, email, match_id, candidate_id, sent_by, sent_at) VALUES (?, 'aoife@acme.ie', ?, ?, ?, ?)");
  mark.run('older', 'm-noname', 'noname', 'admin@example.com', '2026-12-01T09:00:00.000Z');
  mark.run('newer', 'm-acme-gh', 'liam', 'owner@example.com', '2026-12-05T09:00:00.000Z');
  const open = contactOf(await list(), 'm-acme', 'aoife@acme.ie');
  assert.equal(open.sent, null, 'still one message per contact per role: this role is open');
  assert.equal(open.canDraft, true, 'and still has its draft');
  assert.deepEqual(open.lastSent, { by: 'owner@example.com', at: '2026-12-05T09:00:00.000Z' }, 'the latest one, for any role');
});

// The page, run with no browser (scripts/page-probe.mjs).
const { openPage } = await import('../scripts/page-probe.mjs');
await import('../scripts/page-focus.mjs');
const site = (path, init) => worker.fetch(new Request(origin + path, { method: init.method, body: init.body, headers: { origin, ...owner, ...init.headers,
  'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
let held = null; // a promise that the next change waits for: time for what a person does meanwhile
const hiringPage = async () => {
  const probe = await openPage({ views: { today: 'cc-today', 'hiring-contacts': 'hc-root' }, modules: ['staff-hiring-contacts.js'],
    fetch: async (path, init) => { if (init?.method === 'POST') await held; return site(path, init); },
    session: { role: 'owner', email: 'owner@example.com', can: ['ops', 'audit'] } });
  probe.start();
  probe.show('today');
  // The item of one contact under one role ("SDR at Acme").
  const item = (role, email) => probe.document.querySelectorAll('#hc-root li').find((li) => li.querySelector('h3')?.textContent.startsWith(role))
    ?.querySelectorAll('li').find((li) => li.textContent.includes(email));
  return { ...probe, item };
};
const SALES = 'Sales Development Representative at Acme';
sql.prepare("UPDATE applications SET status = 'withdrawn' WHERE match_id = 'm-noname'").run();

await section('H5: the page asks for the list when its tab opens, not when the console starts.', async () => {
  const probe = await hiringPage();
  await probe.settle();
  assert.deepEqual(probe.requests, []);
  probe.show('hiring-contacts');
  await probe.until(() => probe.item(SALES, 'aoife@acme.ie'), 'the list');
  probe.show('today');
  probe.show('hiring-contacts');
  await probe.settle();
  assert.deepEqual(probe.requests, ['GET /api/staff/hiring-contacts'], 'once');
});

await section('C7 on screen: "Already written to" on a contact with an open draft.', async () => {
  const probe = await hiringPage();
  probe.show('hiring-contacts');
  const item = await probe.until(() => probe.item(SALES, 'aoife@acme.ie'), 'the list');
  assert.match(item.textContent, /Already written to on .*5 Dec/);
  assert.doesNotMatch(probe.item(SALES, 'hr@acme.ie').textContent, /Already written to/);
  assert.doesNotMatch(probe.item(SALES, 'nora@acme.ie').textContent, /Already written to/, 'sent for this role: it says so already');
});

// Opens a draft like a click on it does, and waits for its text.
const readDraft = async (probe, role, email) => {
  const details = probe.item(role, email).querySelector('details');
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  return probe.until(() => !details.querySelector('textarea').disabled && details.querySelector('textarea'), 'the draft text');
};

await section('Whoever reads or writes one draft stays there while another contact is marked sent.', async () => {
  const probe = await hiringPage();
  probe.show('hiring-contacts');
  await probe.until(() => probe.item(SALES, 'aoife@acme.ie'), 'the list');
  const text = await readDraft(probe, SALES, 'aoife@acme.ie');
  const mark = async (meanwhile) => {
    let answer;
    held = new Promise((resolve) => { answer = resolve; });
    const button = probe.button('Mark sent by hand', probe.item(SALES, 'hr@acme.ie'));
    button.focus();
    button.click();
    meanwhile();
    answer();
    await probe.until(() => probe.item(SALES, 'hr@acme.ie').textContent.includes('Sent by hand'), 'the mark');
    await probe.settle();
    sql.prepare("DELETE FROM hiring_contact_sends WHERE email = 'hr@acme.ie' AND match_id = 'm-acme'").run();
  };
  // Only read: the draft is still open, and the focus is on the line that says what the button did.
  await mark(() => {});
  assert.equal(text.isConnected && text.closest('details').open, true, 'the open draft stays open');
  assert.match(probe.document.activeElement.textContent, /^Marked as sent by you\./);
  probe.button('Refresh').click();
  await probe.until(() => probe.button('Mark sent by hand', probe.item(SALES, 'hr@acme.ie')), 'the contact again');
  // Written in meanwhile: still there, with what was typed.
  await mark(() => { text.focus(); text.write('My own words'); });
  assert.ok(probe.document.activeElement === text && text.isConnected, 'still in the box');
  assert.equal(text.value, 'My own words');
  // This contact changed itself: drawn again, open, with what was typed.
  sql.prepare("INSERT INTO hiring_contact_sends (id, email, match_id, candidate_id, sent_by, sent_at) VALUES ('newest', 'aoife@acme.ie', 'm-other', 'liam', 'owner@example.com', '2026-12-20T09:00:00.000Z')").run();
  probe.button('Refresh').click();
  const item = () => probe.item(SALES, 'aoife@acme.ie');
  await probe.until(() => /20 Dec 2026/.test(item().textContent), 'the later message');
  assert.equal(item().querySelector('textarea').value, 'My own words');
  assert.equal(item().querySelector('details').open, true);
  sql.prepare("DELETE FROM hiring_contact_sends WHERE id = 'newest'").run();
});

await section('C13: edits in the other drafts stay after Mark sent, Do not contact, Refresh and the tick box.', async () => {
  const probe = await hiringPage();
  probe.show('hiring-contacts');
  await probe.until(() => probe.item(SALES, 'aoife@acme.ie'), 'the list');
  const boxes = (email) => { const item = probe.item(SALES, email); return [item?.querySelector('input'), item?.querySelector('textarea')]; };
  const openDraft = (role, email) => readDraft(probe, role, email);
  const first = boxes('aoife@acme.ie')[1];
  assert.equal(first.disabled, true, 'no typing before the text is there');
  await openDraft(SALES, 'aoife@acme.ie');
  assert.match(first.value, /^Hello Aoife,/);
  boxes('aoife@acme.ie')[0].write('My own subject');
  first.write('My own words');
  (await openDraft(SALES, 'hr@acme.ie')).write('Words for the inbox');
  const kept = async (what) => {
    await probe.until(() => boxes('aoife@acme.ie')[1] && !probe.button('Refresh').disabled, what);
    assert.deepEqual(boxes('aoife@acme.ie').map((box) => box.value), ['My own subject', 'My own words'], what);
    assert.equal(probe.item(SALES, 'aoife@acme.ie').querySelector('details').open, true, 'an edited draft is shown open');
  };
  probe.button('Refresh').click();
  await kept('Refresh');
  const tick = probe.document.getElementById('hc-only-with');
  tick.dispatchEvent(new Event('change'));
  await kept('the tick box');
  probe.button('Mark sent by hand', probe.item(SALES, 'hr@acme.ie')).click();
  await probe.until(() => probe.item(SALES, 'hr@acme.ie').textContent.includes('Sent by hand'), 'the mark');
  await kept('Mark sent');
  // Another role of the same contact has its own draft.
  assert.match((await openDraft('Software Engineer at ACME', 'hr@acme.ie')).value, /Software Engineer role/);
  // Do not contact on another person keeps it; on this person the edits go with the contact.
  probe.button('Do not contact', probe.item(SALES, 'hr@acme.ie')).click();
  await probe.until(() => !probe.item(SALES, 'hr@acme.ie'), 'the removal');
  await kept('Do not contact');
  probe.button('Mark sent by hand', probe.item(SALES, 'aoife@acme.ie')).click();
  await probe.until(() => probe.item(SALES, 'aoife@acme.ie').textContent.includes('Sent by hand'), 'the second mark');
  sql.prepare("DELETE FROM hiring_contact_sends WHERE email = 'aoife@acme.ie' AND match_id = 'm-acme'").run();
  probe.button('Refresh').click();
  await probe.until(() => boxes('aoife@acme.ie')[1], 'the draft again');
  assert.match((await openDraft(SALES, 'aoife@acme.ie')).value, /^Hello Aoife,/, 'a sent draft leaves no old edit behind');
});

// ---------- The look of the list (QA 23 Dec 2026): short rows that open, the customer one click away, words beside what was pressed ----------
const roleOf = (probe, name) => probe.document.querySelectorAll('#hc-root .crm-draft').find((li) => li.querySelector('h3').textContent.startsWith(name));
const openRole = (row, open = true) => { const details = row.querySelector('details'); details.open = open; details.dispatchEvent(new Event('toggle')); };

await section('Each role is one short row that says what is left to do; an opened row stays open after Refresh.', async () => {
  const probe = await hiringPage();
  probe.show('hiring-contacts');
  const row = await probe.until(() => roleOf(probe, SALES), 'the list');
  const folds = () => probe.document.querySelectorAll('#hc-root .crm-draft').map((item) => item.querySelector('details').open);
  assert.ok(folds().length > 1 && folds().every((open) => !open), 'closed at first');
  assert.match(row.querySelector('summary').textContent, /\d to write/);
  openRole(row);
  probe.button('Refresh').click();
  await probe.until(() => roleOf(probe, SALES) && roleOf(probe, SALES) !== row, 'the new list');
  assert.equal(roleOf(probe, SALES).querySelector('details').open, true);
  assert.equal(folds().filter(Boolean).length, 1, 'only this one');
  openRole(roleOf(probe, SALES), false);
});

await section('From a role there is one click to the customer, on this role, and to their dashboard and the advert.', async () => {
  const probe = await hiringPage();
  const opened = [];
  window.addEventListener('gh:open-customer', (event) => opened.push(event.detail));
  probe.show('hiring-contacts');
  const row = await probe.until(() => roleOf(probe, SALES), 'the list');
  const role = (await list()).roles.find((item) => item.matchId === 'm-acme');
  probe.button('Open customer', row).click();
  assert.deepEqual(opened.map(({ id, tab, job }) => ({ id, tab, job })), [{ id: role.candidateId, tab: 'jobs', job: 'm-acme' }]);
  assert.equal(probe.link('Dashboard', row).getAttribute('href'), '/dashboard?customer=' + role.candidateId + '#jobs');
  assert.equal(probe.link('Job advert', row).getAttribute('href'), role.url);
});

await section('What a button did is said beside that contact, where the focus goes; a colleague who was faster is named.', async () => {
  const probe = await hiringPage();
  probe.show('hiring-contacts');
  await probe.until(() => probe.item(SALES, 'aoife@acme.ie'), 'the list');
  const mark = probe.button('Mark sent by hand', probe.item(SALES, 'aoife@acme.ie'));
  mark.click();
  mark.click();
  await probe.until(() => /Marked as sent by you/.test(probe.item(SALES, 'aoife@acme.ie').textContent), 'the words');
  assert.equal(probe.requests.filter((line) => line.startsWith('POST')).length, 1, 'one press, one request');
  assert.match(probe.document.activeElement.textContent, /^Marked as sent by you/);
  assert.equal(probe.button('Mark sent by hand', probe.item(SALES, 'aoife@acme.ie')), null);
  // The same contact on another page that was read before: the server refuses, the row shows how it stands now.
  sql.prepare("DELETE FROM hiring_contact_sends WHERE email = 'aoife@acme.ie' AND match_id = 'm-acme'").run();
  probe.button('Refresh').click();
  await probe.until(() => probe.button('Mark sent by hand', probe.item(SALES, 'aoife@acme.ie')), 'the draft again');
  sql.prepare("INSERT INTO hiring_contact_sends (id, email, match_id, candidate_id, sent_by, sent_at) VALUES ('faster', 'aoife@acme.ie', 'm-acme', ?, 'admin@example.com', ?)")
    .run((await list()).roles.find((item) => item.matchId === 'm-acme').candidateId, new Date().toISOString());
  probe.button('Mark sent by hand', probe.item(SALES, 'aoife@acme.ie')).click();
  await probe.until(() => /sent by admin@example\.com/.test(probe.item(SALES, 'aoife@acme.ie').textContent), 'the mark of the colleague');
  assert.equal(probe.document.activeElement.hasAttribute('data-error'), true, probe.document.activeElement.textContent);
});

await section('The search looks at the role, the employer, the customer and the contact.', async () => {
  const probe = await hiringPage();
  probe.show('hiring-contacts');
  await probe.until(() => roleOf(probe, SALES), 'the list');
  const search = probe.document.getElementById('hc-search');
  const titles = () => probe.document.querySelectorAll('#hc-root .crm-draft h3').map((title) => title.textContent);
  const all = titles().length;
  search.write('  AOIFE@acme ');
  assert.ok(titles().length && titles().length < all && titles().every((title) => / at acme/i.test(title)), titles().join());
  search.write('zzz');
  assert.match(probe.document.querySelector('#hc-root .empty').textContent, /No sent role matches this search\./);
  search.write('');
  assert.equal(titles().length, all);
});

await section('H5: the work grows with the contacts, not with contacts times roles, and a big answer stays small.', async () => {
  const add = sql.prepare(`INSERT INTO hiring_contacts (id, email, full_name, title, company, company_domain, kind, job_function, verification, source, synced_by, created_at, updated_at)
    VALUES (?, ?, 'Big Name', 'Talent Partner', ?, ?, 'talent', NULL, 'vendor', 'test', 'test', ?, ?)`);
  // 200 sent roles at 160 employers with five contacts each (800), as in the finding.
  for (let i = 0; i < 200; i++) addRole('m-big-' + i, 'eva', 'Bigco ' + (i % 160) + ' Ltd', 'Data Analyst', 'https://boards.greenhouse.io/x/jobs/' + i);
  for (let i = 0; i < 800; i++) add.run('big-' + i, 'p' + i + '@bigco' + (i % 160) + '.ie', 'Bigco ' + (i % 160), 'bigco' + (i % 160) + '.ie', at, at);
  const normalize = String.prototype.normalize;
  let keys = 0;
  String.prototype.normalize = function count(...args) { if (args[0] === 'NFKD') keys++; return normalize.apply(this, args); };
  let big;
  try { big = await list(); } finally { String.prototype.normalize = normalize; }
  assert.ok(keys < 3000, 'company names were read ' + keys + ' times');
  const roles = big.roles.filter((r) => r.matchId.startsWith('m-big-'));
  assert.ok(roles.length > 190 && roles.every((r) => r.contacts.length === 5), 'five contacts for each role');
  const size = JSON.stringify(big).length;
  console.log('  200 roles and 800 contacts: ' + Math.round(size / 1024) + ' KB, company names read ' + keys + ' times.');
  assert.ok(size < 350 * 1024, size + ' bytes');
  // The same contacts in the same order as the rule itself gives over everyone.
  const everyone = sql.prepare("SELECT id, email, full_name AS fullName, title, company, company_domain AS companyDomain, kind, job_function AS jobFunction, verification FROM hiring_contacts").all();
  for (const r of big.roles) assert.deepEqual(r.contacts.map((c) => c.email), P.link({ url: r.url, company: r.company, role: r.role }, everyone).map((c) => c.email), r.matchId);
});

await section('A long list shows ten roles and the rest on request.', async () => {
  const probe = await hiringPage();
  probe.show('hiring-contacts');
  await probe.until(() => probe.document.querySelectorAll('#hc-root .crm-draft').length > 100, 'the list');
  const rows = probe.document.querySelectorAll('#hc-root .crm-draft');
  const shown = () => rows.filter((row) => !row.hidden).length;
  assert.equal(shown(), 10);
  probe.button('Show all ' + rows.length).click();
  assert.equal(shown(), rows.length);
});
assert.deepEqual(failed, [], failed.length + ' sections failed');

console.log('Hiring contacts checks passed.');
