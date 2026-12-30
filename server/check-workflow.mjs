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
// The 5-minute check asks for the light alone, with its own shorter queries (WORKFLOW_LIGHT_SQL). After every look at the page both must
// say the same: what waits, since when, and whether there is anything at all.
const workflowSource = (await Promise.all(['services', 'workflow'].map((name) => readFile(new URL('./' + name + '.mjs', import.meta.url), 'utf8')))).join('\n');
const { workflowLight, WORKFLOW_SQL, WORKFLOW_LIGHT_SQL } = runInNewContext(workflowSource + '\n;({ workflowLight, WORKFLOW_SQL, WORKFLOW_LIGHT_SQL });', { firstReachSql: () => 'NULL', accountThere: () => '1' });
let compared = 0;
const sameLights = () => {
  if (!sql.prepare("SELECT 1 FROM sqlite_master WHERE name = 'applydesk_queue'").get()) return;
  for (const id of Object.keys(WORKFLOW_LIGHT_SQL)) {
    const [page, light] = [WORKFLOW_SQL, WORKFLOW_LIGHT_SQL].map((list) => DB.prepare(list[id].replaceAll('?2', "'" + ago(168) + "'")).first());
    assert.deepEqual([light.rows > 0, light.waiting, light.oldestAt, light.errors], [page.rows > 0, page.waiting ?? 0, page.oldestAt, page.errors], id);
    compared += light.waiting;
  }
};
const steps = async () => { const { body } = await call('/api/staff/workflow', owner); sameLights(); return body; };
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

// 5. The job scraper is Scrape Studio: grey before it was ever asked, green with an answer, amber and red when a request waits, red when a reading of everybody failed.
const studio = async () => { const { light, waiting, week, errors, lastAt } = step(await steps(), 'job-search'); return { light, waiting, week, errors, lastAt }; };
assert.deepEqual(await studio(), { light: 'grey', waiting: 0, week: 0, errors: 0, lastAt: null });
const asked = (id, kind, state, hours, done = null, repeat = null) => sql.prepare('INSERT INTO scrape_requests (id, kind, value, state, asked_by, asked_at, done_at, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  .run(id, kind, 'x', state, 'mia@example.com', ago(hours), done === null ? null : ago(done), repeat);
const readAt = ago(3);
sql.prepare("INSERT INTO scrape_sources (board, name, added_at, read_at, jobs) VALUES ('greenhouse:acme', 'Acme', ?, ?, 1)").run(ago(5), readAt);
sql.prepare("INSERT INTO job_finds (link, studio_id, title, company, url, fresh_on, title_words, more_words, received_at, updated_at, sent_by) VALUES ('acme.example/1', 'greenhouse:acme:1', 'Data Analyst', 'Acme', 'https://acme.example/1', '2026-01-01', ' data analyst ', ' acme ', ?1, ?1, 'Scrape Studio')").run(ago(3));
asked(1, 'search', 'done', 4, 3);
asked(2, 'employer', 'failed', 4, 3); // a careers page made by hand: an answer, no fault
assert.deepEqual(await studio(), { light: 'green', waiting: 0, week: 1, errors: 0, lastAt: readAt });
asked(3, 'search', 'waiting', 400, null, 'morning'); // asked for weeks ago, due only now
assert.deepEqual([(await studio()).light, (await studio()).waiting], ['green', 1]);
asked(4, 'contacts', 'taken', 2);
assert.equal((await studio()).light, 'amber');
sql.prepare("UPDATE scrape_requests SET asked_at = ? WHERE id = 4").run(ago(8));
assert.equal((await studio()).light, 'red');
sql.prepare("UPDATE scrape_requests SET state = 'done', done_at = ? WHERE id IN (3, 4)").run(ago(1));
asked(5, 'project', 'failed', 3, 2);
assert.deepEqual([(await studio()).light, (await studio()).errors], ['red', 1], 'reading everybody failed');
sql.prepare("DELETE FROM scrape_requests WHERE id = 5").run();
assert.equal((await studio()).light, 'green');

// 6. Mail held back today (daily caps, mail_held_counts from migration 0030) counts as failed mail.
sql.prepare("UPDATE crm_jobs SET done_at = ?, error = NULL WHERE id = 'j1'").run(ago(0.5));
assert.equal(step(await steps(), 'mail').light, 'green');
sql.exec("CREATE TABLE IF NOT EXISTS mail_held_counts (day TEXT NOT NULL, name TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name))");
sql.prepare("INSERT INTO mail_held_counts (day, name, total) VALUES (?, 'receipt_capped', 2)").run(new Date().toISOString().slice(0, 10));
const heldMail = step(await steps(), 'mail');
assert.equal(heldMail.errors, 2);
assert.equal(heldMail.light, 'red');

// 7. The light rule on its own.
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
assert.equal(step(await steps(), 'matches').waiting, 0, 'found before applying was started: in no queue, so nobody can decide it yet');
const inQueue = (id, candidate) => sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, ?, 'ready-to-decide', ?, ?)").run(id, candidate, ago(1), ago(1));
inQueue('m1', 'c1');
const review = step(await steps(), 'matches');
assert.equal(review.waiting, 1, 'a pending match waits for the team');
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
inQueue('m2', 'c2');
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
// The employer's invitation is on record and nobody changed the status: the customer is at interviews, as in their window. An offer the
// team picked by mistake and put back is none.
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at, decision) VALUES ('m4', 'c4', 'Delta', 'Sales', 'Cork', 'https://jobs.example/4', '', ?, 'approved')").run(ago(20));
sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('a4', 'm4', 'submitted', '', '', ?1, ?1)").run(ago(19));
const interviewsBefore = step(await steps(), 'interviews').week;
for (const [status, hours] of [['offer', 18], ['submitted', 17]]) sql.prepare("UPDATE applications SET status = ?, updated_at = ? WHERE id = 'a4'").run(status, ago(hours));
assert.deepEqual([step(await steps(), 'interviews').week, (await call('/api/staff/workflow?customer=c4', owner)).body.stage.now], [interviewsBefore, 'applications']);
sql.prepare("INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at) VALUES ('u4', 'a4', 'c4', 'team', 'interview', ?1, 'owner@example.com', ?1)").run(ago(2));
const invited = (await call('/api/staff/workflow?customer=c4', owner)).body;
assert.deepEqual([invited.stage.now, step(invited, 'interviews').week, step(await steps(), 'interviews').week], ['interviews', 1, interviewsBefore + 1]);
sql.exec("DELETE FROM application_updates WHERE id = 'u4'; DELETE FROM application_status_events WHERE application_id = 'a4'; DELETE FROM applications WHERE id = 'a4'; DELETE FROM matches WHERE id = 'm4'");
await call('/api/staff/workflow?customer=nope', owner, 404);
await call('/api/staff/workflow?customer=c1', bookingStaff, 403);

// 9. QA 23 Dec 2026. Each step opens the screen that holds its waiting items (F5): the id is a section or a tab of the staff page.
const staffPage = await readFile(new URL('../dist/staff.html', import.meta.url), 'utf8');
const opens = Object.fromEntries(empty.steps.map((item) => [item.id, item.opens]));
assert.deepEqual(['fit-checks', 'intro-calls', 'cv-tailoring', 'matches', 'applications'].map((id) => opens[id]),
  ['#leads', '#funnel', '#apply-queue', '#apply-queue', '#apply-queue']);
for (const [id, hash] of Object.entries(opens)) assert(staffPage.includes('id="' + hash.slice(1) + '"'), id + ' opens ' + hash + ', which is on the staff page');
// The Open button in the step sheet names a screen that has no tab of its own (staff-canvas.js screenName).
const tabs = new Set([...staffPage.matchAll(/<a href="(#[a-z-]+)"[^>]*>(?:(?!<\/a>).)*s-tab-name/gs)].map((found) => found[1]));
assert(tabs.has('#messages'), 'the tabs are read');
const canvasSource = await readFile(new URL('../dist/staff-canvas.js', import.meta.url), 'utf8');
const named = canvasSource.slice(canvasSource.indexOf('const SCREENS = {'), canvasSource.indexOf('};', canvasSource.indexOf('const SCREENS = {')));
for (const hash of new Set(Object.values(opens))) assert(tabs.has(hash) || named.includes("'" + hash + "'"), hash + ' has a name for the Open button');
// The team decides on a match, never the customer: the page says who a match waits for.
assert.doesNotMatch(await readFile(new URL('../dist/staff-workflow.js', import.meta.url), 'utf8'), /waiting for approval/);

// A role the team closed in the Apply queue, or a duplicate Apply Desk dropped, waits for nobody (F2, F3): not "approved, not
// applied", not a match to review, not a CV to tailor. The whole team and the customer's own view agree.
const view = async (customer) => { const { body } = await call('/api/staff/workflow' + (customer ? '?customer=' + customer : ''), owner); sameLights(); return body; };
const waitingAt = async (customer) => {
  const data = await view(customer);
  return ['cv-tailoring', 'matches', 'applications'].map((id) => step(data, id).waiting);
};
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c5', 'queue@example.com', ?)").run(ago(200));
const role = sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, decided_at, created_at) VALUES (?, 'c5', 'Acme', 'Analyst', 'Cork', ?, '', ?, ?, ?)");
const queued = sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at) VALUES (?, 'c5', ?, ?, ?, ?)");
role.run('q-open', 'https://jobs.example/q-open', 'approved', ago(2), ago(3));
queued.run('q-open', 'ready-to-apply', null, ago(2), ago(2));
role.run('q-pending', 'https://jobs.example/q-pending', 'pending', null, ago(2));
queued.run('q-pending', 'ready-to-decide', null, ago(2), ago(2));
role.run('q-applied', 'https://jobs.example/q-applied', 'approved', ago(3), ago(4));
sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('a-applied', 'q-applied', 'submitted', '', '', ?, ?)").run(ago(2), ago(2));
const teamBefore = await waitingAt();
assert.deepEqual(await waitingAt('c5'), [1, 1, 1]);
role.run('q-closed', 'https://jobs.example/q-closed', 'approved', ago(96), ago(120));
queued.run('q-closed', 'closed', 'Job expired', ago(1), ago(1));
role.run('q-dropped', 'https://jobs.example/q-dropped', 'pending', null, ago(130));
queued.run('q-dropped', 'closed', 'Dropped: duplicate.', ago(1), ago(1));
assert.deepEqual(await waitingAt('c5'), [1, 1, 1], 'closed queue rows are not waiting in the customer view');
assert.deepEqual(await waitingAt(), teamBefore, 'nor for the whole team');
for (const data of [await view(), await view('c5')]) {
  for (const id of ['cv-tailoring', 'matches', 'applications']) assert.equal(step(data, id).light, 'green', id + ': the oldest wait leaves closed rows out');
}
// A role with no queue row (Apply Desk not running) still waits.
role.run('q-none', 'https://jobs.example/q-none', 'approved', ago(1), ago(1));
assert.equal((await waitingAt('c5'))[2], 2);

// The search settings may come from the customer's application profile, which is what the job search reads (F6).
grant.run('g5', 'application-support', today, ago(400), ago(400));
sql.prepare("UPDATE customer_services SET candidate_id = 'c5' WHERE id = 'g5'").run();
assert.equal(step(await view('c5'), 'job-search').waiting, 1, 'no settings at all: held up');
const permission = sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('c5', 'active', 1, '', ?, ?)");
permission.run('{}', ago(300));
assert.equal(step(await view('c5'), 'job-search').waiting, 1, 'an empty profile is no settings');
sql.prepare("UPDATE application_permissions SET profile_json = ? WHERE candidate_id = 'c5'").run(JSON.stringify({ roles: 'Analyst', locations: 'Cork' }));
const searching = await view('c5');
assert.equal(step(searching, 'job-search').waiting, 0, 'a filled profile is enough to search');
assert(!searching.stage.heldUp.includes('job-search'));

// Outgoing mail also counts customer service emails that failed for good in the last day (F4). A refused email leaves no
// bridge error, a bridge failure does; one the site closed itself ("Not sent: ") is no failure, in either view.
const mailOf = async (customer) => { const item = step(await view(customer), 'mail'); return [item.light, item.waiting, item.errors]; };
assert.deepEqual(await mailOf(), ['green', 0, 0]);
const service = sql.prepare("INSERT INTO service_mail (id, candidate_id, kind, next_at, attempts, bridge_error) VALUES (?, 'c5', 'access', ?, ?, ?)");
service.run('sm-refused', ago(1), 5, null);
assert.deepEqual(await mailOf(), ['red', 0, 1], 'refused five times: red for the team');
assert.deepEqual(await mailOf('c5'), ['red', 1, 1]);
service.run('sm-bridge', ago(2), 2, 'Gmail said no');
assert.deepEqual(await mailOf(), ['red', 0, 2]);
sql.prepare("UPDATE service_mail SET next_at = ?").run(ago(30));
assert.deepEqual(await mailOf(), ['green', 0, 0], 'the team light counts the last day only');
sql.prepare("DELETE FROM service_mail").run();
service.run('sm-late', ago(1), 0, 'Not sent: too late. A welcome or set-up reminder goes within 2 days or not at all.');
service.run('sm-refused-late', ago(1), 5, 'Not sent: too late. This email goes within 8 days or not at all.');
assert.deepEqual(await mailOf(), ['green', 0, 0], 'an email the site closed is not failed mail');
assert.deepEqual(await mailOf('c5'), ['green', 0, 0], 'nor in the customer view, where it used to stay red for ever');
sql.prepare("DELETE FROM service_mail").run();
service.run('sm-due', ago(0.2), 0, null);
assert.deepEqual(await mailOf('c5'), ['green', 1, 0], 'one due and unsent still waits');
sql.prepare("DELETE FROM service_mail").run();

// Only the steps that read the queue go grey when its table is missing.
sql.exec('ALTER TABLE applydesk_queue RENAME TO applydesk_queue_away');
const noQueue = await view();
assert.deepEqual(['cv-tailoring', 'matches', 'applications', 'sign-ups'].map((id) => step(noQueue, id).light === 'grey'), [true, true, true, false]);
sql.exec('ALTER TABLE applydesk_queue_away RENAME TO applydesk_queue');

sql.exec('DROP TABLE kb_versions');
sql.exec('DROP TABLE kb_entries');
const partial = await steps();
assert.equal(step(partial, 'knowledge').light, 'grey', 'a missing table greys its own step');
assert.equal(step(partial, 'enquiries').light, 'green', 'and the other steps still load');
assert(compared > 10, 'the short queries of the 5-minute check were compared while roles waited: ' + compared);

console.log('Passed: workflow steps in order, grey when empty, red when stuck or failing, green when moving, no personal data, owners and admins only, per customer.');
