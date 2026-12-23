import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// Customer set-up by the team (Deepak, 10 Dec 2026): a lead becomes a customer on a WhatsApp call and asks the team to
// do it for them. From Operations the team creates the customer's account by email (linked to the CRM lead), fills the
// application form, uploads the CV and turns the application service on, each step recorded with how the customer
// asked, the date and the staff member. It is one shared record: when the customer signs in with that email they see
// the same data, and an edit on either side shows on the other. The customer gets an email for the account and for
// every on, pause or stop, with a way to undo it. Synthetic people only.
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
const files = new Map();
const BUCKET = { put(key, bytes) { files.set(key, new Uint8Array(bytes)); }, get(key) { const bytes = files.get(key); return bytes ? { body: bytes } : null; }, delete(key) { files.delete(key); } };
const sent = [];
const MAIL = { async send(message) { sent.push(message); return { messageId: 'm-' + sent.length }; } };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET, MAIL, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
const origin = 'https://gradharbour.example';
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
const bookings = person('desk');
let ip = 10;
async function call(path, { method = 'GET', data, body, type, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : type ? { 'content-type': type } : {}) }, body: data ? JSON.stringify(data) : body }), env);
  const result = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(result));
  return result;
}
const take = () => sent.splice(0).map((message) => ({ to: message.to, subject: message.subject, text: message.text }));
const dayWords = new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
const tinyPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const form = { name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin', workRight: 'Stamp 1G until 2027', facts: 'MSc Data Analytics, 2026',
  experience: 'Two years of analytics work', skills: 'SQL, Python', sponsorship: 'no', authorised: 'yes', mail: 'each' };

for (const id of ['owner', 'akshay', 'desk']) await call('/api/account', { method: 'POST', headers: person(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'akshay@example.com', role: 'admin', enabled: true } });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
const at = new Date().toISOString();
sql.prepare(`INSERT INTO funnel_leads (id, name, email, phone, country, visa_type, target_role, blocker, recommended_service, score, consent_version, created_at, updated_at)
  VALUES ('lead-riya', 'Riya Test', 'Riya@Example.com', '+353 85 000 0000', 'IE', 'stamp1g', 'Data Analyst', 'no_replies', 'application-support', 70, 'v1', ?, ?)`).run(at, at);

// ---------- 1. The lead becomes a customer ----------
// Only the team can set up a customer; bookings staff and customers cannot. The channel must be one we know.
await call('/api/staff/customers', { method: 'POST', headers: bookings, data: { email: 'riya@example.com', name: 'Riya Test', channel: 'whatsapp-call' } }, 403);
await call('/api/staff/customers', { method: 'POST', headers: person('stranger'), data: { email: 'riya@example.com', name: 'Riya Test', channel: 'whatsapp-call' } }, 403);
await call('/api/staff/customers', { method: 'POST', headers: admin, data: { email: 'riya@example.com', name: 'Riya Test', channel: 'carrier-pigeon' } }, 422);
await call('/api/staff/customers', { method: 'POST', headers: admin, data: { email: 'not-an-email', name: 'Riya Test', channel: 'whatsapp-call' } }, 422);
assert.equal(take().length, 0);

const created = await call('/api/staff/customers', { method: 'POST', headers: admin,
  data: { email: ' Riya@Example.com ', name: 'Riya Test', channel: 'whatsapp-call', note: 'Paid on the call, wants Data Analyst roles' } }, 201);
assert.equal(created.created, true);
assert.match(created.id, /^gh-[0-9a-f-]{36}$/);
const riya = created.id;
assert.equal(sql.prepare('SELECT email FROM candidates WHERE id = ?').get(riya).email, 'riya@example.com');
assert.equal(sql.prepare("SELECT status FROM funnel_leads WHERE id = 'lead-riya'").get().status, 'converted');
let mail = take();
assert.equal(mail.length, 1);
assert.deepEqual([mail[0].to, mail[0].subject], ['riya@example.com', 'Your GradHarbour account is ready']);
assert.match(mail[0].text, new RegExp('set up your GradHarbour account on ' + dayWords + ', with the details you gave us \\(WhatsApp call\\)\\.'));
assert.match(mail[0].text, /https:\/\/gradharbour\.example\/dashboard/);
assert.match(mail[0].text, /If you did not ask for this, reply to this email/);
assert.doesNotMatch(mail[0].text, /Paid on the call|akshay/);

// Setting up the same email again opens the same customer: no second account, no second email.
const again = await call('/api/staff/customers', { method: 'POST', headers: admin, data: { email: 'riya@example.com', name: 'Riya Test', channel: 'phone' } });
assert.deepEqual(again, { id: riya, created: false });
assert.equal(take().length, 0);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM candidates WHERE email = ? COLLATE NOCASE').get('riya@example.com').n, 1);

// ---------- 2. The team fills the form; the customer sees it and edits it ----------
const staffPath = `/api/staff/candidates/${riya}/application-service`;
let view = await call(staffPath, { headers: admin });
assert.equal(view.email, 'riya@example.com');
assert.equal(view.permission, null);
assert.equal(view.draft.profile.name, 'Riya Test');
assert.deepEqual(view.setups.map((row) => [row.action, row.channel, row.staffEmail]), [['account', 'whatsapp-call', 'akshay@example.com']]);
assert.equal(view.setups[0].note, 'Paid on the call, wants Data Analyst roles');
await call(staffPath, { headers: bookings }, 403);

// A save needs a channel. A draft can be partial.
await call(staffPath, { method: 'PUT', headers: admin, data: { mode: 'draft', previous: view.draft.updatedAt, ...form } }, 422);
const draft = await call(staffPath, { method: 'PUT', headers: admin, data: { mode: 'draft', previous: view.draft.updatedAt, channel: 'whatsapp-call', ...form, workRight: '' } });
assert(draft.updatedAt);

// The customer signs in later with that email (a new sign-in id): they open the same record and see what the team filled in.
await call('/api/account', { method: 'POST', headers: person('riya-google', 'riya@example.com') });
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM candidates WHERE email = ? COLLATE NOCASE').get('riya@example.com').n, 1);
const customer = person('riya-google', 'riya@example.com');
const savedForms = () => sql.prepare('SELECT candidate_id AS id, updated_at AS at FROM onboarding_drafts').all().map((row) => ({ ...row }));
let mine = await call('/api/me/details', { headers: customer });
assert.equal(mine.answers.roles, 'Data Analyst');
assert.equal(mine.answers.workRight, '');
assert.equal(mine.service.mode, null);
assert.deepEqual(savedForms(), [{ id: riya, at: draft.updatedAt }], 'one saved form for both sides, the one the team just saved');

// The customer adds their work authorisation; the team sees it. A stale team save is refused, not overwritten.
mine = await call('/api/me/details', { method: 'PUT', headers: customer, data: { values: { workRight: 'Stamp 1G until 2027' } } });
assert.equal(mine.answers.workRight, 'Stamp 1G until 2027');
view = await call(staffPath, { headers: admin });
assert.deepEqual([view.draft.profile.workRight, view.draft.profile.roles], ['Stamp 1G until 2027', 'Data Analyst']);
assert.deepEqual(savedForms(), [{ id: riya, at: view.draft.updatedAt }]);
assert(view.draft.updatedAt > draft.updatedAt, 'the team sees that the form changed after its own save');
const stale = { mode: 'draft', previous: draft.updatedAt, channel: 'whatsapp-call', ...form, workRight: '' };
await call(staffPath, { method: 'PUT', headers: admin, data: stale }, 409);
assert.equal((await call(staffPath, { headers: admin })).draft.profile.workRight, 'Stamp 1G until 2027');

// ---------- 3. The team uploads the CV and turns the service on ----------
await call(staffPath, { method: 'PUT', headers: admin, data: { mode: 'active', revision: 0, channel: 'whatsapp-call', ...form } }, 422);
await call(`/api/staff/candidates/${riya}/cv?channel=whatsapp`, { method: 'POST', headers: bookings, body: tinyPdf, type: 'application/pdf' }, 403);
await call(`/api/staff/candidates/${riya}/cv`, { method: 'POST', headers: admin, body: tinyPdf, type: 'application/pdf' }, 422);
const { cv } = await call(`/api/staff/candidates/${riya}/cv?channel=whatsapp`, { method: 'POST', headers: { ...admin, 'X-Filename': 'Riya-CV.pdf' }, body: tinyPdf, type: 'application/pdf' }, 201);
mine = await call('/api/me/details', { headers: customer });
assert.deepEqual([mine.cv.id, mine.cv.filename], [cv.id, 'Riya-CV.pdf']);

// Turning it on needs the CV and the details, nothing else: the team decides, nobody ticks anything for the customer (Deepak, 23 Dec 2026).
await call(staffPath, { method: 'PUT', headers: admin, data: { mode: 'active', revision: 0, channel: 'whatsapp-call', ...form, roles: '' } }, 422);
const on = await call(staffPath, { method: 'PUT', headers: admin, data: { mode: 'active', revision: 0, channel: 'whatsapp-call', ...form,
  note: 'Agreed on the call to applications and tailored CVs' } });
assert.deepEqual(on, { mode: 'active', revision: 1 });
mail = take();
assert.deepEqual(mail.map((item) => [item.to, item.subject]), [['riya@example.com', 'Your GradHarbour Application Support is on']]);
assert.match(mail[0].text, new RegExp('The GradHarbour team turned on Application Support for you on ' + dayWords + ', with the details you gave us \\(WhatsApp call\\)\\. Our team decides which roles to apply for'));
assert.match(mail[0].text, /pause or stop it in your dashboard at any time/);
assert.doesNotMatch(mail[0].text, /permission|consent|agree|instruction/i);
assert.doesNotMatch(mail[0].text, /Agreed on the call/);

// The customer sees it on, and who turned it on.
mine = await call('/api/me/details', { headers: customer });
assert.equal(mine.service.mode, 'active');
assert.equal(mine.answers.roles, 'Data Analyst');
assert.deepEqual([mine.service.setBy.by, mine.service.setBy.channel], ['team', 'whatsapp-call']);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM onboarding_drafts WHERE candidate_id = ?').get(riya).n, 0);
assert.deepEqual(sql.prepare('SELECT revision, mode FROM application_permission_events WHERE candidate_id = ?').all(riya).map((row) => ({ ...row })), [{ revision: 1, mode: 'active' }]);

// The customer pauses it themselves: the team sees it, the "set by the team" line goes, and a stale team change is refused.
await call('/api/application-service', { method: 'PUT', headers: customer, data: { mode: 'paused', revision: 1 } });
// QA 17 Dec 2026 (G12): the customer's own "paused" email waits 10 minutes, so nothing goes at once.
assert.equal(take().length, 0);
const untold = () => sql.prepare("SELECT json_extract(payload_json, '$.mode') AS mode FROM service_mail WHERE candidate_id = ? AND kind = 'service-mode' AND sent_at IS NULL").all(riya).map((row) => row.mode);
assert.deepEqual(untold(), ['paused']);
view = await call(staffPath, { headers: admin });
assert.deepEqual([view.permission.mode, view.permission.revision], ['paused', 2]);
mine = await call('/api/me/details', { headers: customer });
assert.deepEqual([mine.service.mode, mine.service.revision, mine.service.setBy], ['paused', 2, null]);
await call(staffPath, { method: 'PUT', headers: admin, data: { mode: 'active', revision: 1, channel: 'whatsapp-call', ...form } }, 409);
assert.equal(take().length, 0);

// The customer asks on WhatsApp to stop: the team does it, the profile stays, the customer is told.
await call(staffPath, { method: 'PUT', headers: admin, data: { mode: 'withdrawn', revision: 2, channel: 'whatsapp' } });
mail = take();
assert.deepEqual(mail.map((item) => item.subject), ['Your GradHarbour Application Support is off']);
assert.deepEqual(untold(), [], 'the team email replaces the customer pause that had not gone yet');
assert.match(mail[0].text, new RegExp('The GradHarbour team stopped Application Support for you on ' + dayWords + '\\. We send no more applications for you\\.'));
view = await call(staffPath, { headers: admin });
assert.deepEqual([view.permission.mode, view.permission.profile.roles], ['withdrawn', 'Data Analyst']);
assert.deepEqual(view.setups.map((row) => row.action), ['withdrawn', 'active', 'cv', 'profile', 'account']);
assert.equal(view.setups[1].note, 'Agreed on the call to applications and tailored CVs');
assert.equal(view.setups[1].revision, 1);

// Every team step is in the activity log.
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE actor_email = 'akshay@example.com' AND action LIKE 'Customer set-up:%'").get().n, 5);

// ---------- 4. Deletion requested: the team cannot change the record ----------
await call('/api/application-service/deletion', { method: 'POST', headers: customer, data: { confirm: true } }, 202);
take();
await call(staffPath, { method: 'PUT', headers: admin, data: { mode: 'draft', previous: '', channel: 'phone', ...form } }, 409);
await call(`/api/staff/candidates/${riya}/cv?channel=phone`, { method: 'POST', headers: admin, body: tinyPdf, type: 'application/pdf' }, 409);
await call('/api/staff/candidates/nobody/application-service', { headers: admin }, 404);
assert.equal(take().length, 0);

// ---------- 5. What the team types shows on the customer's card ----------
// QA 23 Dec 2026 (B9, B12, B13): the name, the permission dates and the LinkedIn link of a customer the team sets up were in
// the form only, so the card showed an email address, no dates and an older link.
{
  const card = async (id) => (await call('/api/staff/progress', { headers: owner })).customers.find((row) => row.id === id);
  const link = async (id) => (await call(`/api/staff/candidates/${id}/linkedin`, { headers: owner })).linkedin;
  const { id } = await call('/api/staff/customers', { method: 'POST', headers: admin, data: { email: 'nia@example.com', name: 'Nia Draft', channel: 'phone' } }, 201);
  take();
  assert.equal((await card(id)).name, 'Nia Draft');
  assert.equal((await call(`/api/staff/candidates/${id}/file`, { headers: owner })).file.customer.name, 'Nia Draft');

  const servicePath = `/api/staff/candidates/${id}/application-service`;
  const ends = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  const typed = { ...form, name: 'Nia Draft', visaType: 'stamp-1g', visaExpiry: ends };
  const saveDraft = async (data) => call(servicePath, { method: 'PUT', headers: admin, data: { mode: 'draft', channel: 'phone', ...typed, ...data,
    previous: (await call(servicePath, { headers: admin })).draft.updatedAt } });
  // A link typed into the set-up form is the customer's link; saving the form again without changing it does not touch a newer one.
  await saveDraft({ linkedin: 'https://www.linkedin.com/in/nia-one' });
  assert.deepEqual([(await link(id)).url, (await link(id)).by, (await card(id)).linkedin], ['https://www.linkedin.com/in/nia-one', 'akshay@example.com', 'https://www.linkedin.com/in/nia-one']);
  await call(`/api/staff/candidates/${id}/linkedin`, { method: 'PUT', headers: owner, data: { url: 'linkedin.com/in/nia-two' } });
  await saveDraft({ linkedin: (await call(servicePath, { headers: admin })).draft.profile.linkedin });
  assert.deepEqual([(await link(id)).url, (await link(id)).by], ['https://www.linkedin.com/in/nia-two', 'owner@example.com'], 'nothing changed, so nothing is written');
  // The set-up form was open while the customer saved a newer link. The form says which link it showed (linkedinWas), so the save
  // keeps the newer one everywhere instead of putting the old one back. A link that was changed in the form still wins.
  const [one, two, four] = ['one', 'two', 'four'].map((name) => 'https://www.linkedin.com/in/nia-' + name);
  await saveDraft({ linkedin: one, linkedinWas: one, skills: 'SQL, Power BI' });
  const held = async () => [(await link(id)).url, (await call(servicePath, { headers: admin })).draft.profile.linkedin];
  assert.deepEqual(await held(), [two, two], 'a stale form does not undo a newer link');
  assert.equal((await link(id)).by, 'owner@example.com');
  assert.equal((await call(servicePath, { headers: admin })).draft.profile.skills, 'SQL, Power BI');
  await saveDraft({ linkedin: four, linkedinWas: one });
  assert.deepEqual(await held(), [four, four]);
  await saveDraft({ linkedin: '', linkedinWas: four });
  assert.deepEqual(await held(), [null, ''], 'a link removed in the form is removed');
  // A customer whose link was saved on its own and who has no application form yet: the form the team saves for them takes it over.
  const { id: olga } = await call('/api/staff/customers', { method: 'POST', headers: admin, data: { email: 'olga@example.com', name: 'Olga Test', channel: 'phone' } }, 201);
  take();
  sql.prepare('DELETE FROM onboarding_drafts WHERE candidate_id = ?').run(olga);
  await call(`/api/staff/candidates/${olga}/linkedin`, { method: 'PUT', headers: owner, data: { url: 'linkedin.com/in/olga-own' } });
  await call(`/api/staff/candidates/${olga}/application-service`, { method: 'PUT', headers: admin, data: { mode: 'draft', channel: 'phone', ...typed, previous: '', linkedin: '', linkedinWas: '' } });
  assert.equal((await call(`/api/staff/candidates/${olga}/application-service`, { headers: admin })).draft.profile.linkedin, 'https://www.linkedin.com/in/olga-own');
  assert.deepEqual([(await link(olga)).url, (await link(olga)).by], ['https://www.linkedin.com/in/olga-own', 'owner@example.com']);
  const setupJs = await readFile(new URL('../dist/staff-setup.js', import.meta.url), 'utf8');
  assert.match(setupJs, /data\.linkedinWas = shownLinkedin/, 'the page sends the link its form was filled with');

  // Turned on by the team: the permission answer reaches the customer's page, the lists and the card, as when the customer saves it.
  const { cv: niaCv } = await call(`/api/staff/candidates/${id}/cv?channel=phone`, { method: 'POST', headers: { ...admin, 'X-Filename': 'Nia.pdf' }, body: tinyPdf, type: 'application/pdf' }, 201);
  await call(servicePath, { method: 'PUT', headers: admin, data: { mode: 'active', revision: 0, channel: 'phone', ...typed, linkedin: 'https://www.linkedin.com/in/nia-three' } });
  take();
  assert.deepEqual({ ...sql.prepare('SELECT permission_type AS type, permission_end AS ends FROM candidate_search_preferences WHERE candidate_id = ?').get(id) }, { type: 'Stamp 1G', ends });
  const shown = await card(id);
  assert.deepEqual([shown.name, shown.permissionType, shown.permissionEnd, shown.linkedin], ['Nia Draft', 'Stamp 1G', ends, 'https://www.linkedin.com/in/nia-three']);
  assert.match(shown.behind.join(), /Permission ends in (19|20|21) days/);
  assert.equal((await call('/api/progress', { headers: person('nia-google', 'nia@example.com') })).permission.end, ends);

  // An older record, where only the form has the answer, shows the same on the card and in the customer's workspace.
  sql.prepare('DELETE FROM candidate_search_preferences WHERE candidate_id = ?').run(id);
  const older = await card(id);
  const workspace = (await call(`/api/staff/candidates/${id}/progress`, { headers: owner })).permission;
  assert.deepEqual([older.permissionType, older.permissionEnd, older.daysLeft], [workspace.type, workspace.end, workspace.daysLeft]);
  assert.equal(older.permissionEnd, ends);

  // The words for a date that is today, tomorrow or in the past ("ends in -3 days" was on the card).
  const ending = async (days) => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date());
    sql.prepare(`INSERT INTO candidate_search_preferences (candidate_id, permission_type, permission_end) VALUES (?1, 'Stamp 1G', ?2)
      ON CONFLICT(candidate_id) DO UPDATE SET permission_end = excluded.permission_end`.replace(/\?\d/g, '?')).run(id, new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10));
    return (await card(id)).behind.filter((line) => line.startsWith('Permission'));
  };
  assert.deepEqual(await ending(-3), ['Permission end date has passed (self-declared)']);
  assert.deepEqual(await ending(0), ['Permission ends today (self-declared)']);
  assert.deepEqual(await ending(1), ['Permission ends in 1 day (self-declared)']);
  assert.deepEqual(await ending(60), ['Permission ends in 60 days (self-declared)']);
  assert.deepEqual(await ending(61), []);
}

// ---------- 6. The name the team typed is the name everywhere ----------
// QA 23 Dec 2026 (B12): the lists and emails below read the account profile only. It is empty until the customer saves it, so a
// customer whose name the team had typed was an email address in every list, and their emails began "Hi,".
{
  const { id } = await call('/api/staff/customers', { method: 'POST', headers: admin, data: { email: 'mia@example.com', name: 'Mia Typed', channel: 'phone' } }, 201);
  take();
  const irishToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date());
  const noon = irishToday + 'T12:00:00.000Z';
  const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
  // A role with an interview invitation and a follow-up date today, and a role that waits for the team's decision.
  put('matches', { id: 'mia-sent', candidate_id: id, company: 'Acme', role: 'Analyst', location: 'Dublin', url: 'https://jobs.example.com/mia-1', notes: '', decision: 'approved', created_at: at, decided_at: at });
  put('applications', { id: 'mia-app', match_id: 'mia-sent', status: 'interview', notes: '', evidence_url: '', created_at: at, updated_at: at, submitted_on: irishToday, follow_up_on: irishToday });
  put('delegated_work', { id: 'mia-app', candidate_id: id, vacancy_key: 'mia-1', vacancy_json: '{}', state: 'submitted', reason: '', permission_revision: 1, next_at: at });
  put('job_mail_events', { work_id: 'mia-app', provider_id: 'mia-mail', category: 'interview', received_at: at, subject: 'Invite', meeting_json: JSON.stringify({ start: noon, end: noon }) });
  await call('/api/staff/matches', { method: 'POST', headers: admin, data: { candidateId: id, company: 'Globex', role: 'Analyst', location: 'Dublin', url: 'https://jobs.example.com/mia-2' } }, 201);
  const ends = new Date(Date.parse(irishToday) + 30 * 86400000).toISOString().slice(0, 10);
  await call(`/api/staff/candidates/${id}/services`, { method: 'POST', headers: owner, data: { service: 'cv-rewrite', purchasedOn: irishToday, expiresOn: ends } }, 201);
  assert.match(take()[0].text, /^Hi Mia,\n\nThank you for choosing GradHarbour\./, 'the greeting of a service email');

  const get = (path) => call('/api/staff/' + path, { headers: owner });
  const mine = (rows) => rows.find((row) => [row.id, row.candidateId].includes(id) || ['mia-app', 'mia-sent'].includes(row.id) || row.applicationId === 'mia-app') || {};
  const calendar = await get(`calendar?from=${irishToday}&to=${irishToday}`);
  const sheet = async (name) => { const { columns, rows } = (await get('crm/export?sheet=' + encodeURIComponent(name))).sheets[0];
    return rows.find((row) => row.includes('mia@example.com'))?.[columns.findIndex((column) => column.label === 'Customer')]; };
  const shown = {
    'account search': mine((await get('candidates?q=mia%20typed')).candidates).name, 'account list': mine((await get('candidates?q=')).candidates).name,
    'customer record': (await get('candidates/' + id)).candidate.name, 'Apply queue': mine((await get('apply-queue')).items).customer,
    'interview in the calendar': mine(calendar.interviews).customer, 'follow-up in the calendar': mine(calendar.followUps).customer,
    'employer replies': mine((await get('employer-inbox')).updates).customer, 'list of services': mine((await get('service-access?view=active')).services).name,
    'workflow switcher': mine((await get('workflow/customers')).customers).label, 'their dashboard, read only': (await get(`candidates/${id}/view/session`)).user.name,
    'export of applications': await sheet('Applications'),
  };
  assert.deepEqual(shown, Object.fromEntries(Object.keys(shown).map((place) => [place, 'Mia Typed'])));
  assert.equal((await get('candidates/' + id)).candidate.profile, null, 'the typed name is read, never copied into the customer\'s own profile');
  // The name the customer saves in their profile is the one shown from then on, and their record still has the profile as before.
  put('candidate_profiles', { candidate_id: id, name: 'Mia Own', location: 'Cork', education_level: '', target_roles: '', skills: '', employment_preferences: '', updated_at: at });
  const own = (await get('candidates/' + id)).candidate;
  assert.deepEqual([own.name, own.profile.name, own.profile.location], ['Mia Own', 'Mia Own', 'Cork']);
  assert.deepEqual((await get('candidates?q=mia%20own')).candidates.map((row) => row.id), [id]);
}

// ---------- 7. The customer's own details keep the LinkedIn link in step, as the team's form does ----------
// QA 23 Dec 2026 (B13): the link the customer typed into their own form stayed in the form, so the team's record and the card kept the
// old one, and a form left open put an old link back into the CV contact line.
{
  const lena = person('lena');
  await call('/api/account', { method: 'POST', headers: lena });
  const link = async () => (await call('/api/staff/candidates/lena/linkedin', { headers: owner })).linkedin;
  const teamLink = (url) => call('/api/staff/candidates/lena/linkedin', { method: 'PUT', headers: owner, data: { url } });
  // The saved form is in onboarding_drafts until everything is there, and in application_permissions once applications are on.
  const savedIn = (table) => JSON.parse(sql.prepare(`SELECT profile_json FROM ${table} WHERE candidate_id = 'lena'`).get()?.profile_json || 'null');
  const draftNow = () => savedIn('onboarding_drafts');
  const mine = () => savedIn('application_permissions');
  const save = (values, status) => call('/api/me/details', { method: 'PUT', headers: lena, data: { values } }, status);
  const saves = () => sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = 'lena' AND action LIKE 'LinkedIn link%'").get().n;
  const [one, two, three, four, five] = ['one', 'two', 'three', 'four', 'five'].map((name) => 'https://www.linkedin.com/in/lena-' + name);
  const whole = { ...form, name: 'Lena Test', phone: '+353 85 000 0000', city: 'Dublin', visaType: 'stamp-4', workRight: '', expectedPay: 42000,
    noticePeriod: '1-month', educationLevel: 'master', educationSubject: 'Data Analytics', educationSchool: 'University College Dublin',
    educationYear: 2026 };
  await save({ name: 'Lena Test', linkedin: one, linkedinWas: '' });
  // The team reads the link here, so it sees it too.
  assert.deepEqual([(await link()).url, (await link()).by, draftNow().linkedin], [one, 'customer', one],
    'a link typed into the form is the customer\'s link');
  // The team saved a newer link while the form was open: the form was filled with the old one and did not change it.
  await teamLink(two);
  const { answers } = await save({ linkedin: one, linkedinWas: one, skills: 'SQL, Power BI' });
  assert.equal(answers.linkedin, two, 'the answer says which link the site has now, so the open page can show it');
  assert.deepEqual([(await link()).url, draftNow().linkedin, draftNow().skills], [two, two, 'SQL, Power BI']);
  await save({ linkedin: three, linkedinWas: one });
  assert.deepEqual([(await link()).url, draftNow().linkedin], [three, three], 'a link changed in the form wins');

  // The form and the link are saved together or not at all (QA 23 Dec 2026). When only the link failed, the form had it already, so no later
  // save wrote it. A save that is refused, because the form changed each time it was tried, leaves the link alone.
  const { batch } = DB;
  const writesLink = (queries) => queries.some(({ query }) => query.includes('INSERT INTO candidate_links'));
  const together = async (table, change) => {
    const state = async () => [savedIn(table), (await link()).url, saves()];
    const held = await state();
    const [profile, linkNow, logged] = held;
    const next = { linkedin: one, linkedinWas: linkNow, skills: 'SQL, R' };
    let tried = 0;
    // onWrite: what happens at the moment the save writes. The reads of a save are let through.
    const during = (onWrite) => { DB.batch = (queries) => { if (writesLink(queries)) { tried += 1; onWrite(); } return batch(queries); }; };
    during(() => { throw new Error('Database is not available.'); });
    await save(next, 503);
    assert.equal(tried, 1);
    assert.deepEqual(await state(), held, 'a save that failed changed nothing');
    during(() => sql.exec(`UPDATE ${table} SET ${change} WHERE candidate_id = 'lena'`));
    assert.match((await save(next, 409)).error, /changed in another tab/);
    DB.batch = batch;
    assert.equal(tried, 1 + 3, 'it is tried again on top of what somebody else saved, three times at most');
    assert.deepEqual(await state(), held, 'a save that was refused changed nothing');
    await save(next);
    assert.deepEqual(await state(), [{ ...profile, linkedin: one, skills: 'SQL, R' }, one, logged + 1], 'the same save again works');
  };
  await together('onboarding_drafts', "updated_at = updated_at || '.'");

  // The same when the save completes the details, and from then on. The newer link comes from another tab of the customer here.
  take();
  await call('/api/cv', { method: 'POST', headers: { ...lena, 'X-Filename': 'Lena.pdf' }, body: tinyPdf, type: 'application/pdf' }, 201);
  // When the link cannot be written, applications do not go on either: no email says so, and the progress is still there for the next try.
  const progress = draftNow();
  DB.batch = (queries) => { if (writesLink(queries)) throw new Error('Database is not available.'); return batch(queries); };
  await save({ ...whole, linkedin: four, linkedinWas: one }, 503);
  DB.batch = batch;
  assert.deepEqual([mine(), draftNow(), (await link()).url, take()], [null, progress, one, []]);
  assert.equal((await save({ ...whole, linkedin: four, linkedinWas: one })).service.mode, 'active');
  assert.deepEqual([(await link()).url, mine().linkedin], [four, four]);
  assert.equal(draftNow(), null, 'the saved form takes the place of the progress');
  await save({ linkedin: five, linkedinWas: four });
  assert.equal((await save({ ...whole, linkedin: four, linkedinWas: four })).answers.linkedin, five);
  assert.deepEqual([(await link()).url, mine().linkedin], [five, five], 'an open form does not put the old link back');
  // A pause and "Start applications again" send no form, so they never touch the link, and not the saved progress either: answers the team
  // has typed into its own form and not confirmed yet. Starting again deleted them (QA 23 Dec 2026).
  const before = saves();
  const teamPath = '/api/staff/candidates/lena/application-service';
  const revision = async () => (await call(teamPath, { headers: admin })).permission.revision;
  const setting = async (data) => call('/api/application-service', { method: 'PUT', headers: lena, data: { ...data, revision: await revision() } });
  const teamSave = async (data) => {
    const previous = (await call(teamPath, { headers: admin })).draft?.updatedAt || '';
    return call(teamPath, { method: 'PUT', headers: admin,
      data: { mode: 'draft', channel: 'phone', ...form, name: 'Lena Test', previous, revision: await revision(), ...data } });
  };
  await teamSave({ linkedin: five, linkedinWas: five, skills: 'Tableau' });
  await setting({ mode: 'paused' });
  await setting({ mode: 'active', resume: true });
  assert.deepEqual([draftNow()?.skills, mine().skills], ['Tableau', form.skills], 'the saved progress is still there');
  await save({ linkedin: five, linkedinWas: five });
  assert.deepEqual([(await link()).url, saves()], [five, before], 'nothing changed, so nothing is written');
  await teamSave({ mode: 'active', linkedin: five, linkedinWas: five });
  assert.equal(draftNow(), null, 'the confirmed form takes the place of the saved progress');
  // A save that does not say which link the form showed: an empty box there is no wish to remove the link.
  await save({ linkedin: '' });
  assert.equal((await link()).url, five);
  await save({ linkedin: '', linkedinWas: five });
  assert.deepEqual([(await link()).url, mine().linkedin], [null, ''], 'a link removed in the form is removed');
  // A pause makes the confirmed form newer than the saved progress, but the team's page still shows the saved progress. A save without a change
  // put the older link of the confirmed form in it (QA 23 Dec 2026). An old /pub/ address is not a link we know, so only that form has it.
  const pub = 'https://www.linkedin.com/pub/lena-test/1/2/3';
  await save({ linkedin: five, linkedinWas: '' });
  await teamSave({ linkedin: pub, linkedinWas: five });
  await setting({ mode: 'paused' });
  await teamSave({ linkedin: pub, linkedinWas: pub, skills: 'SQL, R' });
  assert.deepEqual([draftNow().linkedin, draftNow().skills, (await link()).url], [pub, 'SQL, R', five]);
  await teamSave({ mode: 'active', linkedin: pub, linkedinWas: pub });
  assert.deepEqual([mine().linkedin, (await link()).url], [pub, five]);
  // The customer's page has that address in the box too. It does not stop the save of another answer.
  assert.equal((await save({ city: 'Cork', linkedin: pub, linkedinWas: pub })).answers.city, 'Cork');
  assert.deepEqual([mine().linkedin, mine().city, (await link()).url], [pub, 'Cork', five]);
  await save({ linkedin: five, linkedinWas: pub });
  await together('application_permissions', 'revision = revision + 1');
  // Two tabs save in the same millisecond, and both have read the form before one of them writes. The second save is refused once and then goes
  // on top of the first, and the link is the one of the form that was saved last.
  const logged = saves();
  const [Clock, stopped] = [Date, Date.now()];
  globalThis.Date = class extends Clock { constructor(...args) { super(...(args.length ? args : [stopped])); } static now() { return stopped; } };
  let writes = 0;
  let bothRead;
  const start = new Promise((resolve) => { bothRead = resolve; });
  DB.batch = async (queries) => {
    if (writesLink(queries)) { writes += 1; if (writes === 2) bothRead(); await start; }
    return batch(queries);
  };
  await Promise.all([two, three].map((linkedin) => save({ linkedin, linkedinWas: one })));
  globalThis.Date = Clock;
  DB.batch = batch;
  assert.equal(writes, 2 + 1);
  const kept = mine().linkedin;
  assert([two, three].includes(kept));
  assert.deepEqual([(await link()).url, saves()], [kept, logged + 2]);
  take();

  // The page says which link its form showed, and an untouched box follows a link saved elsewhere.
  const page = (await readFile(new URL('../dist/application-service.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.equal(page.match(/linkedinWas:shownLinkedin/g)?.length, 2, 'Save progress and Confirm both send it');
  const sync = page.match(/^let shownLinkedin[\s\S]*?^function linkedinSaved[\s\S]*?^}$/m)?.[0];
  assert(sync, 'syncLinkedin and linkedinSaved in dist/application-service.js');
  const opened = (value) => {
    const box = { value };
    const told = [];
    return { box, told, ...runInNewContext(sync + '\n;({ syncLinkedin, linkedinSaved, linkedinFromCard, shown: () => shownLinkedin })',
      { form: { elements: { linkedin: box } }, CustomEvent: class { constructor(name) { told.push(name); } }, document: { dispatchEvent() {} } }) };
  };
  const ui = opened(one);
  ui.syncLinkedin({ linkedin: one }, null, true);
  assert.equal(ui.shown(), one);
  ui.syncLinkedin({ linkedin: two }, null, false);
  assert.deepEqual([ui.box.value, ui.shown()], [two, two], 'an untouched box shows the newer link');
  ui.box.value = three;
  ui.syncLinkedin({ linkedin: four }, null, false);
  assert.deepEqual([ui.box.value, ui.shown()], [three, two], 'what the customer typed stays, and the page still knows what it showed before');
  // QA 23 Dec 2026: a link typed while the page loads, or put back by the browser after "back", is not a link the form was filled with:
  // the first save dropped it without a word.
  const typed = opened(one);
  typed.syncLinkedin(undefined, null, true);
  assert.deepEqual([typed.box.value, typed.shown()], [one, ''], 'a link that was never saved is one the customer changed');
  // An older form without a link shows the one of the LinkedIn card: a refresh does not empty the box.
  const older = opened(two);
  older.syncLinkedin({ linkedin: '' }, { linkedin: two }, true);
  older.syncLinkedin({ linkedin: '' }, null, false);
  assert.deepEqual([older.box.value, older.shown()], [two, two]);
  // An answer that was asked for before the save does not put the old link back.
  const late = opened(one);
  late.syncLinkedin({ linkedin: one }, null, true);
  late.box.value = two;
  late.linkedinSaved(two, two);
  late.syncLinkedin({ linkedin: one }, null, false);
  assert.deepEqual([late.box.value, late.shown()], [two, two]);
  late.syncLinkedin({ linkedin: two }, null, false);
  assert.deepEqual([late.box.value, late.shown()], [two, two]);

  // Somebody saved a newer link while this form was open, and the save here kept it. The page said "Progress saved" and went on showing the
  // old link in the form and in the card (QA 23 Dec 2026). It shows the one the site has now, and the card is told.
  const open = opened('');
  open.syncLinkedin({ linkedin: one }, null, true);
  open.box.value = one;
  open.linkedinSaved(one, two);
  assert.deepEqual([open.box.value, open.shown(), open.told], [two, two, ['gh:changed']]);
  open.linkedinSaved(two, two);
  assert.deepEqual([open.box.value, open.told.length], [two, 1], 'nothing changed, so nobody is told');
  open.box.value = three; // typed while the save was on its way
  open.linkedinSaved(two, four);
  assert.deepEqual([open.box.value, open.shown()], [three, four], 'what the customer types stays');
  // A customer with no saved form has the link in the card only: a link saved there did not reach the empty form until the next visit.
  const blank = opened('');
  blank.syncLinkedin(undefined, { linkedin: '' }, true);
  blank.linkedinFromCard(one);
  blank.syncLinkedin(undefined, null, false);
  assert.deepEqual([blank.box.value, blank.shown()], [one, one]);
  blank.linkedinFromCard(undefined); // some other part of the page changed something
  assert.deepEqual([blank.box.value, blank.shown()], [one, one]);
  blank.box.value = three;
  blank.linkedinFromCard(two);
  assert.deepEqual([blank.box.value, blank.shown()], [three, one], 'a link that is being typed stays');
  blank.box.value = one;
  blank.linkedinFromCard('');
  assert.deepEqual([blank.box.value, blank.shown()], ['', ''], 'a link removed in the card is gone here too');

  // A first load that failed left the form empty, and the next one took only the date of the saved progress: "Save progress" then saved
  // the empty form over it (QA 23 Dec 2026). The first load that works fills the form, a later one does not touch it. An answer that
  // was asked for before a save does not bring the older date back either, or the next save is refused.
  const load = page.match(/^let filled[\s\S]*?^async function loadService[\s\S]*?^}$/m)?.[0];
  assert(load, 'loadService in dist/application-service.js');
  const part = () => new Proxy({ children: [] }, { get: (kept, name) => kept[name] ?? (() => part()), set: (kept, name, value) => { kept[name] = value; return true; } });
  const elements = { name: { value: '' }, linkedin: { value: '' }, availabilityReplies: {} };
  let down = true;
  const saved = { updatedAt: '2026-12-23T10:00:00.000Z', profile: { name: 'Lena Test', linkedin: two } };
  const screen = { form: { elements }, settings: ['name', 'linkedin'], draftAt: '', savedFacts: '', byId: part, mailboxState: part(), languageRows: part(), node: part, addLink() {}, own: String, tell() {},
    addLanguage() {}, syncVisaExpiry() {}, showNextAction() {}, showModeButtons() {}, syncLinkedin() {}, feedback: null, api: async (path) => {
      if (down) throw new Error('The service is temporarily unavailable.');
      return path.endsWith('/draft') ? { draft: saved } : path.endsWith('checklist') ? { answers: {} } : path.endsWith('/mailbox') ? { mailbox: null } : { permission: null, cv: null, work: [] };
    } };
  const { loadService } = runInNewContext(load + '\n;({ loadService })', screen);
  await assert.rejects(loadService(true));
  assert.deepEqual([elements.name.value, screen.draftAt], ['', '']);
  down = false;
  await loadService(false);
  assert.deepEqual([elements.name.value, screen.draftAt], ['Lena Test', saved.updatedAt], 'the form is filled once the site answers');
  elements.name.value = 'Lena Typed';
  await loadService(false);
  assert.equal(elements.name.value, 'Lena Typed', 'a later load leaves the form alone');
  const asked = loadService(false);
  screen.draftAt = '2026-12-23T10:05:00.000Z'; // a save that ended in the meantime
  await asked;
  assert.equal(screen.draftAt, '2026-12-23T10:05:00.000Z');

  // The LinkedIn card on the same page shows a link the form saved, and the form one the card saved. A link being typed stays.
  const cardJs = (await readFile(new URL('../dist/customer-linkedin.js', import.meta.url), 'utf8')).replace(/^import .*$/m, '');
  const cardBox = { value: '' };
  const heard = {};
  const told = [];
  let submit;
  let answer = { url: one, updatedAt: at, by: 'you' };
  let onItsWay; // the site's answer, held back
  const cardForm = { elements: { url: cardBox }, addEventListener: (_, run) => { submit = run; }, querySelector: () => ({}) };
  const line = () => ({ replaceChildren() {}, append() {} });
  const cardState = { replaceChildren(link) { cardState.link = link.href; } };
  runInNewContext(cardJs, { byId: (id) => ({ 'linkedin-form': cardForm, 'linkedin-state': cardState })[id] || line(), node: line, tell() {}, CustomEvent: class { constructor(name, { detail }) { told.push([name, detail.linkedin]); } }, api: async (_, options) => { await onItsWay; return { linkedin: options ? { ...answer, url: options.data.url } : answer }; },
    document: { addEventListener: (name, run) => { heard[name] = run; }, dispatchEvent() {} } });
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  await settled();
  assert.equal(cardBox.value, one);
  answer = { ...answer, url: two };
  heard['gh:changed']?.();
  await settled();
  assert.equal(cardBox.value, two, 'the card shows the link the form saved');
  cardBox.value = three;
  heard['gh:changed']?.();
  await settled();
  assert.equal(cardBox.value, three, 'a link being typed in the card stays');
  // Also one begun while the answer was on its way, seconds on a slow phone: it was wiped out. The line above the box shows the saved one.
  cardBox.value = two;
  answer = { ...answer, url: one };
  let arrive;
  onItsWay = new Promise((resolve) => { arrive = resolve; });
  heard['gh:changed']?.();
  cardBox.value = three;
  arrive();
  await settled();
  assert.deepEqual([cardBox.value, cardState.link], [three, one]);
  await submit({ preventDefault() {} });
  assert.deepEqual(told, [['gh:changed', three]], 'the card tells the form about the link it saved');
  assert.match(page, /^document\.addEventListener\('gh:changed',event=>linkedinFromCard\(event\.detail\?\.linkedin\)\);$/m);
  assert.equal(page.match(/linkedinSaved\(data\.linkedin,linkedin\)/g)?.length, 2, 'Save progress and Confirm both tell the card');
}

console.log('Customer set-up checks passed.');
