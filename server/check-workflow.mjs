import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// Operations > Workflow > Steps (docs/superpowers/specs/2026-12-10-workflow-tab-design.md): one light per major step.
// A step with nothing to measure is grey, never green; errors or a long wait turn it red; the answer holds counts and
// ages only, never a name, an email address or a message.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
const bookingStaff = as('staff', 'bookings@example.com');
async function call(path, headers, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { headers: { origin, ...headers } }), env);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return { body: JSON.parse(text), text };
}
const steps = async () => (await call('/api/staff/workflow', owner)).body;
const step = (data, id) => data.steps.find((item) => item.id === id);
const ago = (hours) => new Date(Date.now() - hours * 3600000).toISOString();

// 1. Empty database: every step listed in order, every light grey.
const empty = await steps();
assert.deepEqual(empty.steps.map((item) => item.id), ['enquiries', 'fit-checks', 'intro-calls', 'sign-ups', 'cv-uploads', 'paid-services',
  'job-search', 'cv-tailoring', 'matches', 'applications', 'replies', 'interviews', 'support', 'mail', 'knowledge']);
for (const item of empty.steps) {
  assert.equal(item.light, 'grey', item.id + ' is grey with nothing to measure');
  for (const key of ['name', 'week', 'waiting', 'oldestAt', 'lastAt', 'errors', 'opens']) assert(key in item, item.id + ' has ' + key);
  assert.match(item.opens, /^#[a-z-]+$/);
}
assert(!Number.isNaN(Date.parse(empty.at)));

// 2. Who may look: owners and admins; bookings teammates may not.
await call('/api/staff/workflow', bookingStaff, 403);

// 3. A website enquiry waiting three days is stuck (red); answered, it is moving (green).
sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name) VALUES ('e1', 'secret.person@example.com', 'Secret message text', ?, 'Secret Name')").run(ago(72));
const stuck = await steps();
assert.equal(step(stuck, 'enquiries').waiting, 1);
assert.equal(step(stuck, 'enquiries').light, 'red');
assert.equal(step(stuck, 'enquiries').week, 1);
assert.doesNotMatch((await call('/api/staff/workflow', owner)).text, /secret/i, 'no name, email or message in the answer');
sql.prepare("UPDATE public_enquiries SET workflow_status = 'replied', replied_at = ? WHERE id = 'e1'").run(ago(1));
const moving = await steps();
assert.equal(step(moving, 'enquiries').waiting, 0);
assert.equal(step(moving, 'enquiries').light, 'green');

// 4. A mail job that failed an hour ago turns Outgoing mail red; a spam enquiry never counts as waiting.
sql.prepare("INSERT INTO crm_jobs (id, kind, topic, ref_id, dedupe, not_before, created_at, attempts, error) VALUES ('j1', 'mail', 'form-alert', 'e1', 'd1', ?, ?, 1, 'bridge answered 500')").run(ago(2), ago(2));
sql.prepare("UPDATE crm_jobs SET lease_until = ? WHERE id = 'j1'").run(ago(1));
const failing = await steps();
assert.equal(step(failing, 'mail').light, 'red');
assert(step(failing, 'mail').errors >= 1);
sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at, spam_status) VALUES ('e2', 'spam@example.com', 'spam', ?, 'spam')").run(ago(80));
assert.equal(step(await steps(), 'enquiries').waiting, 0);

// 5. The weekly job search: a run 10 days ago is overdue (amber); a run today whose discovery failed is red.
sql.prepare("INSERT INTO service_control (key, value) VALUES ('last_run', ?)").run(JSON.stringify({ at: ago(240), discoveryFailure: null }));
const overdue = step(await steps(), 'job-search');
assert.equal(overdue.waiting, 1);
assert.equal(overdue.light, 'amber');
sql.prepare("UPDATE service_control SET value = ? WHERE key = 'last_run'").run(JSON.stringify({ at: ago(1), discoveryFailure: 'source down' }));
const broken = step(await steps(), 'job-search');
assert.equal(broken.errors, 1);
assert.equal(broken.light, 'red');

// 6. Mail held back today (daily caps, mail_held_counts from migration 0030) counts as failed mail.
sql.prepare("UPDATE crm_jobs SET done_at = ?, error = NULL WHERE id = 'j1'").run(ago(0.5));
assert.equal(step(await steps(), 'mail').light, 'green');
sql.exec("CREATE TABLE IF NOT EXISTS mail_held_counts (day TEXT NOT NULL, name TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name))");
sql.prepare("INSERT INTO mail_held_counts (day, name, total) VALUES (?, 'receipt_capped', 2)").run(new Date().toISOString().slice(0, 10));
const heldMail = step(await steps(), 'mail');
assert.equal(heldMail.errors, 2);
assert.equal(heldMail.light, 'red');

// 7. The light rule on its own.
const source = await readFile(new URL('./workflow.mjs', import.meta.url), 'utf8');
const { workflowLight } = runInNewContext(source + '\n;({ workflowLight });', {});
const at = Date.parse('2026-12-10T12:00:00Z');
const hoursBefore = (hours) => new Date(at - hours * 3600000).toISOString();
const ages = { amber: 2, red: 6 };
assert.equal(workflowLight({ rows: 0, waiting: 0, oldestAt: null, errors: 0 }, ages, at), 'grey');
assert.equal(workflowLight({ rows: 3, waiting: 0, oldestAt: null, errors: 0 }, ages, at), 'green');
assert.equal(workflowLight({ rows: 3, waiting: 1, oldestAt: hoursBefore(1), errors: 0 }, ages, at), 'green');
assert.equal(workflowLight({ rows: 3, waiting: 1, oldestAt: hoursBefore(3), errors: 0 }, ages, at), 'amber');
assert.equal(workflowLight({ rows: 3, waiting: 1, oldestAt: hoursBefore(7), errors: 0 }, ages, at), 'red');
assert.equal(workflowLight({ rows: 3, waiting: 0, oldestAt: null, errors: 2 }, ages, at), 'red');
assert.equal(workflowLight({ rows: 0, waiting: 0, oldestAt: null, errors: 1 }, ages, at), 'red', 'errors show even with no rows');

// 8. Review fixes. Mail that gave up in the last day is failed mail; a paid package nobody has delivered waits from the day
// it was granted (ongoing support never waits); employer replies have no "shown to the customer" mark, so they are not
// measured (grey); a missing table greys only its own step.
sql.exec('DROP TABLE mail_held_counts');
sql.prepare("INSERT INTO crm_jobs (id, kind, topic, ref_id, dedupe, not_before, created_at, attempts, error, done_at) VALUES ('j2', 'mail', 'booking-confirmation', 'e1', 'd2', ?, ?, 5, 'gave up after 5 tries', ?)").run(ago(3), ago(3), ago(1));
const gaveUp = step(await steps(), 'mail');
assert.equal(gaveUp.errors, 1);
assert.equal(gaveUp.light, 'red');
sql.prepare("UPDATE crm_jobs SET done_at = ? WHERE id = 'j2'").run(ago(30));
assert.equal(step(await steps(), 'mail').light, 'green', 'a failure older than a day no longer counts');
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c1', 'paid@example.com', ?)").run(ago(100));
const today = new Date().toISOString().slice(0, 10);
const grant = sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES (?, 'c1', ?, ?, '2099-01-01', 'owner@example.com', ?, 'owner@example.com', ?)`);
grant.run('g1', 'career-launch', today, ago(96), ago(96));
grant.run('g2', 'application-support', today, ago(400), ago(400));
const unopened = step(await steps(), 'paid-services');
assert.equal(unopened.waiting, 1, 'a paid package nobody opened is waiting; ongoing support is not');
assert.equal(unopened.light, 'amber');
for (const service of ['cv', 'linkedin', 'cover-letter', 'interview']) {
  sql.prepare("INSERT INTO service_deliverables (candidate_id, service, status, updated_by, updated_at) VALUES ('c1', ?, 'delivered', 'owner@example.com', ?)").run(service, ago(1));
}
assert.equal(step(await steps(), 'paid-services').waiting, 0);
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m1', 'c1', 'Acme', 'Analyst', 'Dublin', 'https://jobs.example/1', '', ?)").run(ago(72));
const review = step(await steps(), 'matches');
assert.equal(review.waiting, 1, 'a pending match waits for the customer');
assert.equal(review.light, 'amber');
const tailor = step(await steps(), 'cv-tailoring');
assert.equal(tailor.waiting, 1, 'a pending match with no tailored CV waits for the resume creator');
assert.equal(tailor.light, 'red');
assert.equal(tailor.name, 'Resume creator');
assert.equal(step(await steps(), 'job-search').name, 'Job scraper');
sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES ('v1', 'c1', 'm1', 'cv.pdf', 1000, ?)").run(ago(2));
const tailored = step(await steps(), 'cv-tailoring');
assert.equal(tailored.waiting, 0);
assert.equal(tailored.week, 1);
assert.equal(tailored.light, 'green');
sql.prepare("UPDATE matches SET decision = 'declined', decided_at = ? WHERE id = 'm1'").run(ago(1));
assert.equal(step(await steps(), 'matches').waiting, 0);
assert.equal(step(await steps(), 'replies').waiting, null, 'employer replies are not measured');
assert.equal(workflowLight({ rows: 3, waiting: null, oldestAt: null, errors: 0 }, ages, at), 'grey');
// Per customer: each paying customer has their own workflow. The switcher lists customers with a live paid service;
// ?customer=<id> counts only that customer's rows, and team-wide steps (leads, the library) show as team-only.
const customers = (await call('/api/staff/workflow/customers', owner)).body.customers;
assert.deepEqual(customers.map((item) => [item.id, item.label]), [['c1', 'paid@example.com']]);
assert.deepEqual([...customers[0].services].sort(), ['application-support', 'career-launch']);
await call('/api/staff/workflow/customers', bookingStaff, 403);
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c2', 'second@example.com', ?)").run(ago(50));
sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('c2', 'Second Customer', '', '', '', '', '', ?)").run(ago(50));
grant.run('g3', 'cv-rewrite', today, ago(5), ago(5));
sql.prepare("UPDATE customer_services SET candidate_id = 'c2' WHERE id = 'g3'").run();
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c3', 'free@example.com', ?)").run(ago(10));
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m2', 'c2', 'Beta', 'Sales', 'Cork', 'https://jobs.example/2', '', ?)").run(ago(30));
const listed = (await call('/api/staff/workflow/customers', owner)).body.customers;
assert.deepEqual(listed.map((item) => [item.id, item.label]), [['c2', 'Second Customer'], ['c1', 'paid@example.com']], 'newest grant first; a free account is not listed');
assert.equal(step(await steps(), 'matches').waiting, 1, 'the whole team still counts every customer');
const mine = (await call('/api/staff/workflow?customer=c1', owner)).body;
assert.equal(mine.customer, 'c1');
assert.deepEqual(mine.steps.map((item) => item.id), empty.steps.map((item) => item.id), 'same steps, same order');
for (const id of ['enquiries', 'fit-checks', 'intro-calls', 'knowledge']) {
  const item = step(mine, id);
  assert.deepEqual([item.team, item.light, item.waiting], [true, 'grey', null], id + ' is team-wide');
}
assert.equal(step(mine, 'matches').waiting, 0, 'c1 has no pending match');
assert.equal(step(mine, 'cv-tailoring').week, 1);
assert.equal(step(mine, 'sign-ups').waiting, 1, 'c1 has not uploaded a CV');
const scraper = step(mine, 'job-search');
assert.equal(scraper.rows, undefined);
assert.equal(scraper.waiting, 1, 'ongoing job search with no search settings: the scraper cannot start');
assert.equal(scraper.light, 'red');
sql.prepare("INSERT INTO candidate_search_preferences (candidate_id, role_family, seniority, keywords) VALUES ('c1', 'sales', 'entry', 'sdr')").run();
assert.equal(step((await call('/api/staff/workflow?customer=c1', owner)).body, 'job-search').waiting, 0);
const second = (await call('/api/staff/workflow?customer=c2', owner)).body;
assert.equal(step(second, 'matches').waiting, 1);
assert.equal(step(second, 'paid-services').waiting, 1, 'c2 cv rewrite not delivered yet');
assert.equal(step(second, 'job-search').waiting, 0, 'no ongoing search, nothing to start');
assert.doesNotMatch(JSON.stringify(second), /second@example\.com|Second Customer/, 'steps carry counts only');
// Where each customer is now: the furthest journey step they reached. Earlier steps with something waiting are held
// up; reached steps with nothing waiting are done; the rest are not yet.
assert.deepEqual(mine.stage, { now: 'matches', next: 'applications', waiting: false, heldUp: ['sign-ups', 'job-search'] }, 'c1 reached matches; no CV and no search settings hold them up');
assert.deepEqual(['sign-ups', 'cv-uploads', 'paid-services', 'job-search', 'cv-tailoring', 'matches', 'applications', 'interviews'].map((id) => step(mine, id).progress),
  ['waiting', 'not-yet', 'done', 'waiting', 'done', 'now', 'not-yet', 'not-yet']);
assert.equal(step(mine, 'support').progress, undefined, 'support and mail are not journey steps');
assert.equal(step(mine, 'enquiries').progress, undefined);
assert.equal((await steps()).stage, undefined, 'the whole team has no single stage');
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('c2', 'cv2', 'cv.pdf', 900, ?)").run(ago(40));
assert.deepEqual((await call('/api/staff/workflow?customer=c2', owner)).body.stage, { now: 'matches', next: 'applications', waiting: true, heldUp: ['paid-services', 'cv-tailoring'] });
sql.prepare("INSERT INTO service_deliverables (candidate_id, service, status, updated_by, updated_at) VALUES ('c2', 'cv', 'delivered', 'owner@example.com', ?)").run(ago(1));
sql.prepare("UPDATE matches SET decision = 'declined', decided_at = ? WHERE id = 'm2'").run(ago(1));
const nextUp = (await call('/api/staff/workflow?customer=c2', owner)).body;
assert.deepEqual(nextUp.stage, { now: 'matches', next: 'applications', waiting: false, heldUp: [] }, 'nothing waiting: up to date, next is applications');
assert.equal(step(nextUp, 'applications').progress, 'not-yet');
assert.equal(step(nextUp, 'matches').progress, 'now');
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c4', 'new@example.com', ?)").run(ago(1));
assert.deepEqual((await call('/api/staff/workflow?customer=c4', owner)).body.stage, { now: 'sign-ups', next: 'cv-uploads', waiting: true, heldUp: [] }, 'a new account is at sign-ups');
await call('/api/staff/workflow?customer=nope', owner, 404);
await call('/api/staff/workflow?customer=c1', bookingStaff, 403);

sql.exec('DROP TABLE kb_versions');
sql.exec('DROP TABLE kb_entries');
const partial = await steps();
assert.equal(step(partial, 'knowledge').light, 'grey', 'a missing table greys its own step');
assert.equal(step(partial, 'enquiries').light, 'green', 'and the other steps still load');

console.log('Passed: workflow steps in order, grey when empty, red when stuck or failing, green when moving, no personal data, owners and admins only, per customer.');
