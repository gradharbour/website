import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Customer detail pool (17 Dec 2026, migration 0046). Part 1: the item rules and the onboarding import. Part 2: the worker:
// the agent's read, import and picks doors; the team's Detail pool tab (add, edit, confirm, reject, import, swap a job's
// projects); the customer's read-only view; roles; the audit trail; and that nothing is deleted. Fictional people only.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/customer-pool-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { check: cpCheck, onboarding: cpFromOnboarding, dedupe: cpDedupe };\nexport default createWorker('));
const { __probe: P, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- Part 1: rules ----------
assert.equal(P.check('hobby', {}).reason, 'unknown kind');
assert.match(P.check('role', { employer: 'Acme' }).reason, /title/);
assert.deepEqual(P.check('role', { title: ' Account Executive ', employer: 'Acme Ltd', start: 'Jan 2024', end: 'Present' }),
  { data: { title: 'Account Executive', employer: 'Acme Ltd', start: 'Jan 2024', end: 'Present' }, label: 'Account Executive | Acme Ltd' });
assert.match(P.check('project', { name: 'P', useFor: 'sales' }).reason, /useFor/);
assert.match(P.check('project', { name: 'P', link: 'javascript:alert(1)' }).reason, /https/);
assert.deepEqual(P.check('project', { name: 'Pricing study' }).data, { name: 'Pricing study', skills: [], metrics: [], useFor: [] });
assert.match(P.check('skill', { name: 'Excel', level: 'guru' }).reason, /level/);
assert.match(P.check('skill', { name: 'Excel' }, 'confirmed').reason, /before confirming/, 'a skill is confirmed with its level');
assert.equal(P.check('skill', { name: 'Excel' }).data.level, '', 'an imported skill may wait for its level');
assert.match(P.check('credential', { type: 'badge', name: 'X' }).reason, /type/);
assert.match(P.check('preference', { field: 'minAts', value: '101' }).reason, /60 to 100/);
assert.match(P.check('preference', { field: 'minAts', value: '59' }).reason, /60 to 100/);
assert.equal(P.check('preference', { field: 'minAts', value: '85' }).label, 'minAts: 85');
assert.match(P.check('answer', { key: 'Notice Period', answer: 'x' }).reason, /key/);
assert.equal(P.dedupe('skill', ' Excel  Reporting', null), P.dedupe('skill', 'excel reporting', null), 'a repeat is found whatever the case or spaces');

const form = { city: 'Galway', authorised: 'yes', visaType: 'stamp-1g', visaExpiry: '2027-06-30', sponsorship: 'needs', currentTitle: 'Marketing Executive',
  currentEmployer: 'Seaview Example Ltd', educationLevel: 'bachelor', educationSubject: 'Marketing', educationSchool: 'Example University', educationYear: 2020,
  skills: 'Mailchimp; Canva, Mailchimp', languages: [{ language: 'Irish', level: 'fluent' }], linkedin: 'https://www.linkedin.com/in/dara-example',
  roles: ['Marketing Executive', 'Content Marketer'], locations: 'Galway; Remote', exclusions: 'Globex', minimumPay: 38000, noticePeriod: '1-month',
  answers: 'I can start in January.' };
const imported = P.onboarding({ name: 'Dara Example', location: 'Ireland' }, form);
const pairs = imported.map((i) => i.kind + ':' + i.label);
for (const expected of ['identity:name: Dara Example', 'identity:location: Galway', 'identity:language: Irish', 'role:Marketing Executive | Seaview Example Ltd',
  "credential:education: Bachelor's degree, Marketing", 'skill:Mailchimp', 'skill:Canva', 'preference:role: Content Marketer', 'preference:place: Remote',
  'preference:noGoEmployer: Globex', 'preference:salaryFloor: 38000', 'answer:notice-period', 'answer:own-answers']) {
  assert.ok(pairs.includes(expected), expected + ' in ' + pairs.join(' / '));
}
assert.equal(pairs.filter((p) => p === 'skill:Mailchimp').length, 1, 'a repeated skill is imported once');
assert.match(imported.find((i) => i.data.field === 'rightToWork').data.value, /Stamp 1G; valid until 2027-06-30; needs sponsorship/);
assert.deepEqual(P.onboarding(null, null), [], 'nothing given: nothing imported');

// ---------- Part 2: the worker ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
const names = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
for (const name of names) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
assert.ok(names.includes('0046_customer_pool.sql'));
assert.ok((await readFile(new URL('meta/_journal.json', migrations), 'utf8')).includes('0046_customer_pool'), '0046 is in the journal');
assert.match((await readFile(new URL('0046_customer_pool.sql', migrations), 'utf8')).replace(/--.*$/gm, ''),
  /^\s*CREATE TABLE customer_pool_items[^;]+;\s*CREATE UNIQUE INDEX[^;]+;\s*CREATE INDEX[^;]+;\s*CREATE TABLE customer_pool_events[^;]+;\s*CREATE INDEX[^;]+;\s*CREATE TABLE customer_pool_picks[^;]+;\s*CREATE UNIQUE INDEX[^;]+;\s*$/,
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
let outside = 0;
globalThis.fetch = async () => { outside++; return new Response('{}', { status: 200 }); };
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
async function agent(path, { method = 'GET', data, email = 'dara@example.com', auth } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { authorization: auth ?? ('Bearer ' + key), 'X-Candidate-Email': email,
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
for (const id of ['owner', 'desk', 'admin', 'dara', 'eve']) await call('/api/account', { method: 'POST', headers: as(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'admin@example.com', role: 'admin', enabled: true } });
const admin = as('admin');
await call('/api/profile', { method: 'PUT', headers: as('dara'), data: { name: 'Dara Example', location: 'Galway', educationLevel: 'BA Marketing',
  targetRoles: 'Marketing Executive', skills: 'Mailchimp, Canva', employmentPreferences: '' } });
const at = new Date().toISOString();
sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('dara', 'active', 1, 'cv-1', ?, ?)")
  .run(JSON.stringify(form), at);
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES ('m-1', 'dara', 'Brightpay', 'Marketing Executive', 'Galway', 'https://jobs.example.test/mk', '', 'pending', ?)").run(at);
const base = '/api/staff/candidates/dara/pool';

// Roles: the Detail pool tab is 'ops' (owners and admins), never the bookings desk or a customer.
await call(base, { headers: as('desk') }, 403);
await call(base, { headers: as('dara') }, 403);
await call('/api/staff/candidates/nobody/pool', { headers: admin }, 404);
assert.deepEqual((await call(base, { headers: admin })).counts, { confirmed: 0, unconfirmed: 0, rejected: 0 });

// The team imports the onboarding answers: all unconfirmed, a second import adds nothing.
const first = await call(base + '/import', { method: 'POST', headers: admin, data: {} });
assert.ok(first.added >= 13, JSON.stringify(first));
assert.deepEqual(await call(base + '/import', { method: 'POST', headers: admin, data: {} }), { added: 0, skipped: first.added });
let list = await call(base, { headers: admin });
assert.equal(list.counts.unconfirmed, first.added);
assert.ok(list.items.every((i) => i.source === 'onboarding' && i.status === 'unconfirmed' && i.reviewedBy === null));
const role = list.items.find((i) => i.kind === 'role');
const canva = list.items.find((i) => i.kind === 'skill' && i.data.name === 'Canva');

// The agent: key needed, person checked by id and email.
key = (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-1' } }, 201)).key;
await agent('/api/agent/people/dara/pool', { auth: '' }, 401);
await agent('/api/agent/people/dara/pool', { email: 'eve@example.com' }, 404);
const cvItems = [
  { id: 'cv-r1', kind: 'role', data: { title: 'Junior Copywriter', employer: 'Example Agency', start: 'Sep 2020', end: 'Feb 2022' }, order: 1 },
  { id: 'cv-b1', kind: 'bullet', parentId: 'cv-r1', data: { text: 'Wrote 20 product pages a month.', metric: '20' }, evidence: '- Wrote 20 product pages a month.' },
  { id: 'cv-b2', kind: 'bullet', parentId: 'cv-r9', data: { text: 'Orphan bullet.', metric: '' } },
  { id: 'cv-p1', kind: 'project', data: { name: 'Café loyalty app launch', summary: 'Planned the launch emails.', useFor: ['marketing', 'hospitality'] } },
  { id: 'cv-p2', kind: 'project', data: { name: 'Pricing page test', summary: 'A/B test of the pricing page.', metrics: ['14% more sign-ups'] } },
  { id: 'cv-p3', kind: 'project', data: { name: 'Newsletter redesign', summary: 'New weekly newsletter.' } },
  { id: 'cv-s1', kind: 'skill', data: { name: 'Mailchimp' } },
  { id: 'bad', kind: 'skill', data: { name: '' } },
];
const sent = await agent('/api/agent/people/dara/pool/import', { method: 'POST', data: { source: 'cv', items: cvItems } });
assert.equal(sent.added, 5);
assert.equal(sent.skipped, 1, 'Mailchimp came from onboarding already');
assert.deepEqual(sent.refused.map((r) => r.id), ['cv-b2', 'bad']);
await agent('/api/agent/people/dara/pool/import', { method: 'POST', data: { source: 'staff', items: [] } }, 422);
await agent('/api/agent/people/dara/pool/import', { method: 'POST', data: { source: 'cv', items: Array.from({ length: 401 }, () => cvItems[6]) } }, 413);
await agent('/api/agent/people/dara/pool', { method: 'DELETE' }, 405);
list = await call(base, { headers: admin });
const bullet = list.items.find((i) => i.kind === 'bullet');
const copywriter = list.items.find((i) => i.kind === 'role' && i.data.title === 'Junior Copywriter');
assert.equal(bullet.parentId, copywriter.id, 'the bullet is linked to its role');
assert.equal(bullet.evidence, '- Wrote 20 product pages a month.');
const projects = Object.fromEntries(list.items.filter((i) => i.kind === 'project').map((i) => [i.data.name, i]));

// The team confirms, edits and rejects. Bullets wait for their role; skills need a level; a checked item stays checked.
const patch = (item, data, status = 200, who = admin) => call(base + '/items/' + encodeURIComponent(item.id), { method: 'PATCH', headers: who, data }, status);
await patch(bullet, { status: 'confirmed' }, 422);
let saved = (await patch(copywriter, { status: 'confirmed' })).item;
assert.equal(saved.status, 'confirmed');
assert.equal(saved.reviewedBy, 'admin@example.com');
assert.ok(saved.reviewedAt);
await patch(bullet, { status: 'confirmed' });
await patch(canva, { status: 'confirmed' }, 422);
saved = (await patch(canva, { status: 'confirmed', data: { level: 'strong', evidenceId: projects['Café loyalty app launch'].id } })).item;
assert.deepEqual([saved.status, saved.data.level], ['confirmed', 'strong']);
await patch(canva, { status: 'unconfirmed' }, 422);
await patch(role, { status: 'rejected' });
await patch(role, { data: { title: '' } }, 422);
await patch(projects['Café loyalty app launch'], { status: 'confirmed', data: { when: '2024', skills: ['Canva', 'Mailchimp'] } });
await patch(projects['Pricing page test'], { status: 'confirmed', order: 2 });
await patch(projects['Newsletter redesign'], { status: 'confirmed' });
await patch(bullet, { data: { text: 'Junior Copywriter | Example Agency' } }, 200);
await patch({ id: 'nope' }, { status: 'confirmed' }, 404);
await patch(bullet, { status: 'confirmed' }, 403, as('desk'));
// Staff add an item themselves, confirmed at once; a repeat is refused.
const added = await call(base + '/items', { method: 'POST', headers: admin, data: { kind: 'preference', data: { field: 'minAts', value: '85' }, status: 'confirmed' } }, 201);
assert.deepEqual([added.item.status, added.item.source, added.item.reviewedBy], ['confirmed', 'staff', 'admin@example.com']);
await call(base + '/items', { method: 'POST', headers: admin, data: { kind: 'preference', data: { field: 'minAts', value: '85' } } }, 409);
await call(base + '/items', { method: 'POST', headers: admin, data: { kind: 'skill', data: { name: 'SQL' }, status: 'confirmed' } }, 422);
await call(base + '/items', { method: 'POST', headers: admin, data: { kind: 'skill', data: { name: 'SQL' }, status: 'maybe' } }, 422);

// The agent reads the pool: rejected items are left out; the record of every change is kept; nothing was deleted.
const pool = (await agent('/api/agent/people/dara/pool')).pool;
assert.equal(pool.candidateId, 'dara');
assert.ok(!pool.items.some((i) => i.id === role.id), 'a rejected item never reaches the agent');
assert.ok(pool.items.some((i) => i.id === canva.id && i.status === 'confirmed' && i.data.level === 'strong'));
assert.deepEqual(pool.overrides, {});
const events = sql.prepare('SELECT action, COUNT(*) AS n FROM customer_pool_events GROUP BY action ORDER BY action').all().map((r) => r.action + ':' + r.n);
assert.ok(events.includes('rejected:1') && events.some((e) => e.startsWith('confirmed:')) && events.some((e) => e.startsWith('imported:')) && events.includes('added:1'), events.join(' '));
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM customer_pool_items').get().n, first.added + 5 + 1, 'no item was ever deleted');
assert.ok(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Detail pool%'").get().n >= 5, 'the activity log has the team\'s steps');

// Picks: the agent sends what it picked and why; the team sees it on the job and swaps a project; the agent gets the swap.
const pick = { jobUrl: 'https://www.jobs.example.test/mk/', role: 'Marketing Executive', company: 'Brightpay', family: 'marketing', industries: ['hospitality'],
  projects: [{ id: projects['Café loyalty app launch'].id, name: 'Café loyalty app launch', reason: 'fits the marketing role family; industry: hospitality' },
    { id: projects['Pricing page test'].id, name: 'Pricing page test', reason: 'closest by the pool order (little overlap with the advert)' }],
  skills: [{ id: canva.id, name: 'Canva', reason: 'named in the advert (strong)' }], bullets: [{ id: bullet.id, roleId: copywriter.id, text: 'x', reason: 'proven number: 20' }],
  reasons: ['role family: marketing'], override: false, extra: 'dropped' };
await agent('/api/agent/people/dara/pool/picks', { method: 'POST', data: { picks: [{ ...pick, jobUrl: 'not a link' }] } }, 422);
await agent('/api/agent/people/dara/pool/picks', { method: 'POST', data: { picks: Array.from({ length: 51 }, () => pick) } }, 413);
assert.deepEqual(await agent('/api/agent/people/dara/pool/picks', { method: 'POST', data: { picks: [pick] } }), { saved: 1 });
assert.deepEqual(await agent('/api/agent/people/dara/pool/picks', { method: 'POST', data: { picks: [pick] } }), { saved: 1 }, 'the same job again replaces its picks');
list = await call(base, { headers: admin });
assert.equal(list.picks.length, 1);
const [job] = list.picks;
assert.equal(job.matchId, 'm-1', 'joined to the match by the job link');
assert.deepEqual(job.picks.projects.map((p) => p.reason.split(';')[0]), ['fits the marketing role family', 'closest by the pool order (little overlap with the advert)']);
assert.equal(job.picks.extra, undefined);
const swap = (data, status = 200) => call(base + '/picks/' + encodeURIComponent(job.id), { method: 'PUT', headers: admin, data }, status);
await swap({ projects: [role.id] }, 422);
await swap({ projects: ['a', 'b', 'c', 'd'] }, 422);
const swapped = await swap({ projects: [projects['Newsletter redesign'].id, projects['Café loyalty app launch'].id] });
assert.equal(swapped.override.by, 'admin@example.com');
const after = (await agent('/api/agent/people/dara/pool')).pool.overrides;
assert.deepEqual(Object.values(after).map((o) => [o.projects, o.by]), [[[projects['Newsletter redesign'].id, projects['Café loyalty app launch'].id], 'admin@example.com']]);
assert.equal(Object.keys(after)[0], 'https://jobs.example.test/mk', 'keyed like core.url_key in the agent');
assert.equal((await swap({ projects: [] })).override, null);
assert.deepEqual((await agent('/api/agent/people/dara/pool')).pool.overrides, {});

// The customer reads their own pool, read-only: no evidence, no reviewers, no rejected items, and no one else's pool.
const mine = await call('/api/pool', { headers: as('dara') });
assert.ok(mine.items.length > 5);
assert.ok(mine.items.every((i) => !('evidence' in i) && !('reviewedBy' in i) && i.status !== 'rejected'));
assert.deepEqual((await call('/api/pool', { headers: as('eve') })).items, []);
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await call('/api/pool', { method, headers: as('dara'), data: {} }, 405);

// A customer who asked for deletion: the agent stops, the team can only read.
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('dara', ?)").run(at);
await agent('/api/agent/people/dara/pool', {}, 409);
await call(base, { headers: admin });
await call(base + '/import', { method: 'POST', headers: admin, data: {} }, 409);

assert.equal(outside, 0, 'nothing leaves the worker');

// The pages: the team's tab is for 'ops' and calls the team doors; the customer's card only reads.
const staffPage = await readFile(new URL('../dist/staff-pool.js', import.meta.url), 'utf8');
const staffHtml = await readFile(new URL('../dist/staff.html', import.meta.url), 'utf8');
assert.match(staffHtml, /<script type="module" src="\/staff-pool\.js"><\/script>/);
assert.match(staffPage, /session\.can\.has\('ops'\)/);
for (const door of ["'/items/'", "'/import'", "'/picks/'", "'/items'"]) assert.ok(staffPage.includes(door), door);
assert.doesNotMatch(staffPage, /innerHTML|placeholder/);
const customerPage = await readFile(new URL('../dist/customer-pool.js', import.meta.url), 'utf8');
const dashboard = await readFile(new URL('../dist/dashboard.html', import.meta.url), 'utf8');
assert.match(dashboard, /<script type="module" src="\/customer-pool\.js"><\/script>/);
assert.match(dashboard, /id="pool-card"[^>]*hidden/);
assert.doesNotMatch(customerPage, /method:|innerHTML|automat/i, 'the customer card only reads');
assert.doesNotMatch(dashboard.slice(dashboard.indexOf('id="pool-card"'), dashboard.indexOf('id="details-checklist"')), /automat|<form|<button/i);
console.log('Customer detail pool checks passed.');
