import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Service access: owners give, change and remove a customer's paid services; the team sees them; each customer sees
// only their own, with the purchase date, the expiry date and the days left. Synthetic people only.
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
  return worker.fetch(new Request(origin + path, { method, headers: { origin: from, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const body = await response.json();
  assert.equal(response.status, status, (options.method || 'GET') + ' ' + path + ' ' + JSON.stringify(body));
  return body;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
// What a customer sees of their services: the list on their own page.
const own = async (headers) => plain((await call('/api/progress', { headers })).services);
const irishDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' });
const todayParts = Object.fromEntries(irishDay.formatToParts(new Date()).map(({ type, value }) => [type, value]));
const today = todayParts.year + '-' + todayParts.month + '-' + todayParts.day;
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const rows = () => sql.prepare('SELECT * FROM customer_services ORDER BY granted_at, id').all().map((row) => ({ ...row }));
const audit = () => sql.prepare("SELECT actor_email AS actor, action, subject_id AS subject FROM staff_activity WHERE action LIKE '% access%' AND subject_id IN ('alice', 'bob') ORDER BY id")
  .all().map((row) => ({ ...row }));
const services = (who, candidate) => `/api/staff/candidates/${encodeURIComponent(candidate)}/services` + (who ? '/' + encodeURIComponent(who) : '');

await call('/api/account', { method: 'POST', headers: alice });
await call('/api/account', { method: 'POST', headers: bob });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'mate@example.com', role: 'admin', enabled: true } });

// 1. Who may do what. Owners have the service-access permission; admins and booking staff do not.
assert.ok((await call('/api/session', { headers: owner })).user.can.includes('service-access'));
assert.ok(!(await call('/api/session', { headers: admin })).user.can.includes('service-access'));
assert.deepEqual(await own(alice), []);
const first = { service: 'cv-rewrite', purchasedOn: day(-10), expiresOn: day(20), note: 'Paid by bank transfer' };
await call(services('', 'alice'), { method: 'POST', headers: admin, data: first }, 403);
await call(services('', 'alice'), { method: 'POST', headers: bookingStaff, data: first }, 403);
await call(services('', 'alice'), { headers: bookingStaff }, 403);
await call(services('', 'alice'), { method: 'POST', headers: alice, data: first }, 403);
await call('/api/staff/service-access', { headers: alice }, 403);
await call(services('', 'alice'), { method: 'POST', data: first }, 401);
await call(services('', 'alice'), { method: 'POST', headers: owner, data: first, from: 'https://evil.example' }, 403);
// The customer's own list can only be read, and the address that a page still open in a browser asks for takes nothing.
await call('/api/progress', { method: 'POST', headers: alice, data: first }, 405);
await call('/api/services', { method: 'POST', headers: alice, data: first }, 410);
assert.equal(rows().length, 0);
console.log('Passed roles: owners give access; admins, booking staff, customers, signed-out and cross-site calls cannot.');

// 2. Give a service. The owner sees the record; the customer sees their own, without the note or who gave it.
const given = await call(services('', 'alice'), { method: 'POST', headers: owner, data: first }, 201);
assert.equal(given.services.length, 1);
const cv = given.services[0];
assert.match(cv.id, /^[0-9a-f-]{36}$/);
assert.deepEqual({ ...plain(cv), id: 'id', grantedAt: 'at', updatedAt: 'at' }, { id: 'id', service: 'cv-rewrite', label: 'CV Rewrite', purchasedOn: day(-10),
  expiresOn: day(20), state: 'active', daysLeft: 20, endedOn: null, note: 'Paid by bank transfer', grantedBy: 'owner@example.com', grantedAt: 'at',
  updatedBy: 'owner@example.com', updatedAt: 'at', removedBy: null, removedAt: null });
assert.deepEqual(await own(alice), [{ service: 'cv-rewrite', label: 'CV Rewrite', purchasedOn: day(-10), expiresOn: day(20), state: 'active', daysLeft: 20,
  endedOn: null }]);
assert.deepEqual(await own(bob), []);
// Admins can see it, in the customer's record and in the list across customers.
assert.equal((await call(services('', 'alice'), { headers: admin })).services[0].note, 'Paid by bank transfer');
assert.equal((await call('/api/staff/candidates/alice/progress', { headers: admin })).services[0].id, cv.id);
assert.deepEqual(plain((await call(services('', 'alice'), { headers: owner })).catalogue.map((item) => item.service)),
  ['application-support', 'linkedin', 'linkedin-posts', 'hr-outreach', 'job-search', 'interview-prep', 'cv-rewrite', 'career-launch']);
console.log('Passed giving access: dates, days left, the owner\'s record, and the customer\'s own view without team notes.');

// 3. Wrong input changes nothing.
const bad = [
  [{ ...first, service: 'gold-plan' }, 'Choose a listed service.'],
  [{ ...first, service: 7 }, 'Service must be text.'],
  [{ ...first, purchasedOn: day(1) }, 'The purchase date cannot be after today.'],
  [{ ...first, expiresOn: day(-11) }, 'The expiry date must be on or after the purchase date.'],
  [{ ...first, purchasedOn: '2026-02-30' }, 'Enter the purchase date as a real date.'],
  [{ ...first, expiresOn: '9 March' }, 'Enter the expiry date as a real date.'],
  [{ ...first, expiresOn: undefined }, 'Enter the expiry date as a real date.'],
  [{ ...first, purchasedOn: '2019-12-31' }, 'Enter the purchase date as a real date.'],
  [{ ...first, expiresOn: day(-10 + 3 * 366 + 1) }, 'Access can run for up to 3 years from the purchase date.'],
  [{ ...first, note: 'x'.repeat(301) }, 'Note must be at most 300 characters.'],
];
for (const [data, error] of bad) assert.equal((await call(services('', 'alice'), { method: 'POST', headers: owner, data }, 422)).error, error);
await call(services('', 'nobody'), { method: 'POST', headers: owner, data: first }, 404);
assert.equal(rows().length, 1);
console.log('Passed checks: unknown service, future purchase, expiry before purchase, impossible dates, over 3 years, long note, unknown customer.');

// 4. One live purchase per service. A second one is refused; a past purchase that already ended can be recorded.
const twice = await call(services('', 'alice'), { method: 'POST', headers: owner, data: { ...first, purchasedOn: day(0), expiresOn: day(90) } }, 409);
assert.equal(twice.error, 'This customer already has CV Rewrite until ' + day(20) + '. Change those dates instead.');
const past = await call(services('', 'alice'), { method: 'POST', headers: owner, data: { service: 'cv-rewrite', purchasedOn: day(-400), expiresOn: day(-300) } }, 201);
const linkedin = await call(services('', 'alice'), { method: 'POST', headers: owner, data: { service: 'linkedin', purchasedOn: day(0), expiresOn: day(0) } }, 201);
// Active first, the soonest to end at the top; then the ended ones.
assert.deepEqual(plain(linkedin.services.map((item) => [item.label, item.state, item.daysLeft, item.endedOn])),
  [['LinkedIn Profile Optimisation', 'active', 0, null], ['CV Rewrite', 'active', 20, null], ['CV Rewrite', 'expired', null, day(-300)]]);
assert.equal(past.services.find((item) => item.state === 'expired').expiresOn, day(-300));
assert.equal(rows().length, 3);
console.log('Passed one live purchase per service, past purchases on record, and the order: ending soonest first, ended last.');

// 5. Change dates. A real change is saved and logged once; the same values change nothing. An expired purchase can be
// renewed only when no other purchase of that service is live.
const expired = linkedin.services.find((item) => item.state === 'expired');
const longer = await call(services(cv.id, 'alice'), { method: 'PATCH', headers: owner, data: { purchasedOn: day(-10), expiresOn: day(45) } });
assert.deepEqual(plain(longer.services.find((item) => item.id === cv.id)).daysLeft, 45);
assert.equal(longer.services.find((item) => item.id === cv.id).note, 'Paid by bank transfer');
const before = audit().length;
await call(services(cv.id, 'alice'), { method: 'PATCH', headers: owner, data: { purchasedOn: day(-10), expiresOn: day(45) } });
assert.equal(audit().length, before);
await call(services(cv.id, 'alice'), { method: 'PATCH', headers: admin, data: { purchasedOn: day(-10), expiresOn: day(99) } }, 403);
assert.equal((await call(services(expired.id, 'alice'), { method: 'PATCH', headers: owner, data: { purchasedOn: day(-400), expiresOn: day(30) } }, 409)).error,
  'This customer already has CV Rewrite until ' + day(45) + '. Change those dates instead.');
await call(services(cv.id, 'alice'), { method: 'PATCH', headers: owner, data: { purchasedOn: day(5), expiresOn: day(45) } }, 422);
await call(services(cv.id, 'bob'), { method: 'PATCH', headers: owner, data: { purchasedOn: day(-10), expiresOn: day(50) } }, 404);
await call(services('not-a-grant', 'alice'), { method: 'DELETE', headers: owner }, 404);
const noted = await call(services(cv.id, 'alice'), { method: 'PATCH', headers: owner, data: { purchasedOn: day(-10), expiresOn: day(45), note: 'Invoice 12' } });
assert.equal(noted.services.find((item) => item.id === cv.id).note, 'Invoice 12');
console.log('Passed changing dates: saved and logged once, no change on the same values, renewals cannot overlap, owner only.');

// 6. Remove access. The record stays, marked removed today, for the team and the customer. It cannot be removed or
// changed again; the service can be given again.
await call(services(cv.id, 'alice'), { method: 'DELETE', headers: admin }, 403);
const removed = await call(services(cv.id, 'alice'), { method: 'DELETE', headers: owner });
const gone = removed.services.find((item) => item.id === cv.id);
assert.deepEqual([gone.state, gone.endedOn, gone.daysLeft, gone.removedBy], ['removed', today, null, 'owner@example.com']);
assert.equal((await call(services(cv.id, 'alice'), { method: 'DELETE', headers: owner }, 409)).error, 'This access was already removed.');
assert.equal((await call(services(cv.id, 'alice'), { method: 'PATCH', headers: owner, data: { purchasedOn: day(-10), expiresOn: day(60) } }, 409)).error,
  'This access was removed. Give the service again instead.');
const seen = await own(alice);
assert.deepEqual(seen.map((item) => [item.label, item.state, item.endedOn]),
  [['LinkedIn Profile Optimisation', 'active', null], ['CV Rewrite', 'removed', today], ['CV Rewrite', 'expired', day(-300)]]);
assert.ok(seen.every((item) => !('id' in item) && !('note' in item) && !('removedBy' in item)));
await call(services('', 'alice'), { method: 'POST', headers: owner, data: { service: 'cv-rewrite', purchasedOn: day(0), expiresOn: day(30) } }, 201);
console.log('Passed removing access: kept on record, shown as ended to the customer, no double removal, and the service can be given again.');

// 7. Operations: the list across customers with counts, the Customers table and today's actions.
await call(services('', 'bob'), { method: 'POST', headers: owner, data: { service: 'career-launch', purchasedOn: day(-60), expiresOn: day(120) } }, 201);
const list = await call('/api/staff/service-access?view=active', { headers: admin });
assert.deepEqual(plain(list.counts), { active: 3, ending: 2, expired: 1, removed: 1, all: 5 });
assert.deepEqual(plain(list.services.map((item) => [item.email, item.label, item.daysLeft])),
  [['alice@example.com', 'LinkedIn Profile Optimisation', 0], ['alice@example.com', 'CV Rewrite', 30], ['bob@example.com', 'Career Launch Package', 120]]);
assert.equal((await call('/api/staff/service-access?view=ending', { headers: owner })).services.length, 2);
assert.deepEqual(plain((await call('/api/staff/service-access?view=expired', { headers: owner })).services.map((item) => item.endedOn)), [day(-300)]);
assert.deepEqual(plain((await call('/api/staff/service-access?view=removed', { headers: owner })).services.map((item) => item.state)), ['removed']);
assert.equal((await call('/api/staff/service-access?view=all', { headers: owner })).services.length, 5);
await call('/api/staff/service-access?view=everything', { headers: owner }, 422);
const progress = await call('/api/staff/progress', { headers: owner });
assert.deepEqual(plain(progress.customers.find((row) => row.id === 'alice').services.map((item) => item.label)), ['LinkedIn Profile Optimisation', 'CV Rewrite']);
assert.deepEqual(plain(progress.customers.find((row) => row.id === 'bob').services.map((item) => item.daysLeft)), [120]);
assert.ok(progress.actions.includes('LinkedIn Profile Optimisation for alice@example.com ends today'));
assert.ok(!progress.actions.some((text) => text.startsWith('CV Rewrite for alice')));
console.log('Passed Operations: list across customers with counts, each view, the Customers table and services ending this week in Today.');

// 8. Every change is in the activity log, by who and for which customer; reads are not logged.
assert.deepEqual(audit(), [
  { actor: 'owner@example.com', action: `Gave CV Rewrite access (bought ${day(-10)}, expires ${day(20)})`, subject: 'alice' },
  { actor: 'owner@example.com', action: `Gave CV Rewrite access (bought ${day(-400)}, expires ${day(-300)})`, subject: 'alice' },
  { actor: 'owner@example.com', action: `Gave LinkedIn Profile Optimisation access (bought ${day(0)}, expires ${day(0)})`, subject: 'alice' },
  { actor: 'owner@example.com', action: `Changed CV Rewrite access (bought ${day(-10)}, expires ${day(45)})`, subject: 'alice' },
  { actor: 'owner@example.com', action: `Changed CV Rewrite access (bought ${day(-10)}, expires ${day(45)})`, subject: 'alice' },
  { actor: 'owner@example.com', action: 'Removed CV Rewrite access', subject: 'alice' },
  { actor: 'owner@example.com', action: `Gave CV Rewrite access (bought ${day(0)}, expires ${day(30)})`, subject: 'alice' },
  { actor: 'owner@example.com', action: `Gave Career Launch Package access (bought ${day(-60)}, expires ${day(120)})`, subject: 'bob' },
]);
console.log('Passed activity log: one row per real change, with who and which customer.');

// 8b. From services we no longer offer to today's (Akshay, 28 Dec 2026): in one step, never shorter, the old ones stay on record, no email.
{
  const move = (who, data, status = 200) => call(services('move', 'bob'), { method: 'POST', headers: who, data }, status);
  sql.prepare("DELETE FROM customer_services WHERE candidate_id = 'bob'").run();
  const give = (service, from, to) => call(services('', 'bob'), { method: 'POST', headers: owner, data: { service, purchasedOn: day(from), expiresOn: day(to) } }, 201);
  await give('application-support', -20, 13);
  for (const old of ['job-search', 'interview-prep', 'cv-rewrite', 'career-launch']) await give(old, -11, 19);
  await give('linkedin', -11, 40);
  const catalogue = (await call(services('', 'bob'), { headers: owner })).catalogue;
  assert.deepEqual(plain(catalogue.find((item) => item.service === 'career-launch').becomes), ['linkedin', 'application-support']);
  const mails = sql.prepare('SELECT COUNT(*) AS n FROM service_mail').get().n, logged = audit().length;
  await move(admin, { services: ['linkedin'] }, 403);
  for (const wrong of [undefined, [], ['job-search'], ['gold'], ['linkedin', 'linkedin'], 'linkedin']) await move(owner, { services: wrong }, 422);
  const moved = plain((await move(owner, { services: ['application-support', 'linkedin', 'linkedin-posts'] })).services);
  assert.deepEqual(moved.filter((item) => item.state === 'active').map((item) => [item.service, item.daysLeft]).sort(), [['application-support', 19], ['linkedin', 40], ['linkedin-posts', 19]], 'longer where an old one ran longer, never shorter');
  assert.deepEqual(moved.filter((item) => item.state === 'removed').map((item) => item.service).sort(), ['career-launch', 'cv-rewrite', 'interview-prep', 'job-search'], 'the old ones stay on record');
  assert.match(moved.find((item) => item.service === 'linkedin-posts').note, /^In place of /);
  assert.equal(audit().length - logged, 6, 'one line each: one longer, one given, four ended');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM service_mail').get().n, mails, 'no email goes out');
  await move(owner, { services: ['linkedin'] }, 409);
  console.log('Passed moving to today\'s services: owners only, never shorter, on record, no email, once.');
}

// 9. A deleted customer's services go with them (the deletion list and the foreign key).
assert.match(await readFile(new URL('./application-admin.mjs', import.meta.url), 'utf8'), /'customer_services'/);
sql.prepare("DELETE FROM customer_services WHERE candidate_id = 'nobody'").run();
sql.exec('PRAGMA foreign_keys=ON');
assert.throws(() => sql.prepare("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES ('x', 'ghost', 'cv-rewrite', '2026-01-01', '2026-02-01', 'o', 't', 'o', 't')").run());
assert.throws(() => sql.prepare("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES ('y', 'bob', 'cv-rewrite', '2026-03-01', '2026-02-01', 'o', 't', 'o', 't')").run());
console.log('Passed storage rules: deletion list, unknown customer and expiry before purchase are refused by the database too.');
