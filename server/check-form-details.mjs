import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Every answer typed into a website or dashboard form is saved as typed and shown, labelled, in Operations.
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
const BUCKET = { put(key, bytes) { files.set(key, new Uint8Array(bytes)); }, get(key) {
  const bytes = files.get(key);
  return bytes ? { body: bytes, arrayBuffer: async () => bytes.slice().buffer } : null;
}, delete(key) { files.delete(key); } };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32),
  GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' };
const customer = { 'oai-authenticated-user-id': 'customer-1', 'oai-authenticated-user-email': 'niamh.customer@example.com' };
const drafter = { 'oai-authenticated-user-id': 'customer-2', 'oai-authenticated-user-email': 'draft.customer@example.com' };
let ip = 10;
async function call(path, { method = 'GET', data, body, type, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, body: data ? JSON.stringify(data) : body,
    headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++), ...(data ? { 'content-type': 'application/json' } : type ? { 'content-type': type } : {}) } }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 300));
  return text ? JSON.parse(text) : null;
}
const callLabel = (startsAt) => new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', weekday: 'long', day: 'numeric', month: 'long',
  year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(startsAt)) + ' (Irish time)';
const services = { cv: 'CV Rewrite', linkedin: 'LinkedIn Profile Optimisation', 'career-launch-package': 'Career Launch Package', 'application-support': 'Application Support' };

// ---------- Website forms, with accents, apostrophes and line breaks as people type them ----------
const fit = { name: 'Siobhán O’Brien', email: 'siobhan@example.com', phone: '+353 87 123 4567', country: 'IE', visaType: 'Stamp 1G',
  permissionEnd: '2027-08-01', graduationDate: '2026-10-01', targetRole: 'Data Analyst', blocker: 'no_replies', consent: true,
  marketingOptIn: true, utmSource: 'linkedin', utmMedium: 'social', utmCampaign: 'spring', landingPage: '/fit-check' };
const fitResult = await call('/api/fit-check', { method: 'POST', data: fit }, 201);
const cvLead = { name: 'Tomás Kelly', email: 'tomas@example.com', consent: true, marketingOptIn: false, score: 64,
  fixes: ['Add a skills section near the top.', 'Use the same date format in every role.'] };
await call('/api/cv-check-lead', { method: 'POST', data: cvLead }, 201);
const openTimes = (await call('/api/intro-call/slots')).days.flatMap((day) => day.slots).map((slot) => slot.startsAt);
const intro = { name: fit.name, email: fit.email, startsAt: openTimes[0], leadId: fitResult.leadId, consent: true,
  note: 'Can we talk about Stamp 1G?\nMornings suit me best.' };
await call('/api/intro-call', { method: 'POST', data: intro }, 201);
const contact = { service: 'pricing', name: 'Aoife Byrne', email: 'aoife@example.com', message: 'How does the CV Rewrite work?\n\nI finish my Masters in May.' };
await call('/api/contact', { method: 'POST', data: contact }, 201);
// Typed text that looks like a label stays part of the message.
const plain = { email: 'nameless@example.com', message: 'Name: not a field, just my question about LinkedIn.' };
await call('/api/contact', { method: 'POST', data: plain }, 201);
// Refund claims and data requests have their own topics, linked from the Refunds and privacy pages (9 Dec 2026).
const refundClaim = { service: 'refund', name: 'Sean Example', email: 'sean@example.com', message: 'Interview refund: my support period ended last week.' };
const dataRequest = { service: 'data', email: 'mary@example.com', message: 'Please send me a copy of my data, then delete it.' };
for (const data of [refundClaim, dataRequest]) await call('/api/contact', { method: 'POST', data }, 201);
await call('/api/contact', { method: 'POST', data: { ...dataRequest, service: 'refunds' } }, 422);
const request = { name: 'Ciarán Walsh', email: 'ciaran@example.com', availability: 'Weekday mornings', service: 'interview', message: 'I have a final round next week.' };
await call('/api/book', { method: 'POST', data: request }, 201);

// ---------- Customer dashboard forms ----------
await call('/api/account', { method: 'POST', headers: customer });
const customerId = sql.prepare('SELECT id FROM candidates WHERE email = ?').get(customer['oai-authenticated-user-email']).id;
// Answers of older forms that are still on file. No form asks for them any more, and a save of the details leaves them as they are.
const older = { employmentPreferences: 'Hybrid, full time', roleFamily: 'Data and analytics', keywords: 'SQL' };
sql.prepare(`INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at)
  VALUES (?, '', '', '', '', '', ?, '2026-09-01T09:00:00.000Z')`).run(customerId, older.employmentPreferences);
sql.prepare('INSERT INTO candidate_search_preferences (candidate_id, role_family, keywords) VALUES (?, ?, ?)')
  .run(customerId, older.roleFamily, older.keywords);
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const { cv } = await call('/api/cv', { method: 'POST', body: pdf, type: 'application/pdf', headers: customer }, 201);
// The customer's whole form, in two parts: the team's form has the first part too, and leaves the second one as the customer saved it.
const shared = { name: 'Niamh Customer', experience: 'Graduate analyst.', skills: 'SQL, Power BI',
  facts: 'MSc Business Analytics, University of Galway.\nBuilt a sales dashboard.', linkedin: 'https://www.linkedin.com/in/niamh-example',
  roles: 'Data Analyst, BI Analyst', locations: 'Galway, Dublin', workModes: 'Hybrid', seniority: 'Entry or graduate',
  authorised: 'yes', workRight: 'Stamp 1G until August 2027', sponsorship: 'needs', minimumPay: 38000, exclusions: 'Example Bank', mail: 'digest' };
const own = { phone: '+353 86 123 4567', city: 'Galway', visaType: 'stamp-1g', visaExpiry: '2027-08-31', noticePeriod: 'immediate', startDate: '2027-02-01',
  expectedPay: 42000, currentTitle: 'Intern Analyst', currentEmployer: 'Café Example', educationLevel: 'master', educationSubject: 'Business Analytics',
  educationSchool: 'University of Galway', educationYear: 2026, languages: [{ language: 'Irish', level: 'B2' }, { language: 'English', level: 'native' }],
  relocate: 'no', drivingLicence: 'yes', portfolio: 'https://niamh.example.com/work', diversity: 'answer-own' };
await call('/api/me/details', { method: 'PUT', headers: customer, data: { values: { ...shared, ...own } } });
// The lists, the emails and the agents read copies of the details, and the LinkedIn link has a record of its own. Looked at twice: the
// customer's save writes them by itself, and the team's save below writes them again, which would hide that the first one did not.
const copiesAreRight = (goal) => {
  const savedProfile = sql.prepare('SELECT * FROM candidate_profiles WHERE candidate_id = ?').get(customerId);
  assert.deepEqual([savedProfile.name, savedProfile.location, savedProfile.education_level, savedProfile.target_roles, savedProfile.skills,
    savedProfile.employment_preferences], [shared.name, shared.locations, "Master's", shared.roles, shared.skills, older.employmentPreferences]);
  const savedSearch = sql.prepare('SELECT * FROM candidate_search_preferences WHERE candidate_id = ?').get(customerId);
  assert.deepEqual([savedSearch.role_family, savedSearch.seniority, savedSearch.minimum_annual_pay, savedSearch.currency, savedSearch.keywords,
    savedSearch.weekly_goal, savedSearch.permission_type, savedSearch.permission_end],
    [older.roleFamily, 'entry', shared.minimumPay, 'EUR', older.keywords, goal, 'Stamp 1G', own.visaExpiry]);
  assert.deepEqual({ ...sql.prepare('SELECT linkedin_url AS url, updated_by AS by FROM candidate_links WHERE candidate_id = ?').get(customerId) },
    { url: shared.linkedin, by: 'customer' });
};
copiesAreRight(null);
// Only the team's form has these answers. It opens with what the customer saved and sends that back with them. The team sets the weekly goal.
const team = { industries: 'Finance', commute: '45 minutes', employmentTypes: 'Full time', programmeTypes: 'Graduate programme',
  availability: 'Tuesday afternoons', availabilityReplies: true, dailyLimit: 4, answers: 'Notice period: none.' };
const record = '/api/staff/candidates/' + encodeURIComponent(customerId);
const { permission } = await call(record + '/application-service', { headers: owner });
const filled = Object.fromEntries(Object.keys(shared).map((key) => [key, permission.profile[key]]));
await call(record + '/application-service', { method: 'PUT', headers: owner,
  data: { ...filled, ...team, channel: 'phone', note: '', mode: 'active', revision: permission.revision } });
const weeklyGoal = 10;
await call(record + '/weekly-goal', { method: 'PUT', headers: owner, data: { weeklyGoal } });
const answers = { ...shared, ...own, ...team };
const sessionTime = (await call('/api/sessions/slots', { headers: customer })).days.flatMap((day) => day.slots)[0].startsAt;
await call('/api/sessions', { method: 'POST', data: { startsAt: sessionTime, note: 'Please look at my cover letter.' }, headers: customer }, 201);
await call('/api/support', { method: 'POST', data: { message: 'Can you check my LinkedIn headline?' }, headers: customer }, 201);
// A form that is not complete yet.
await call('/api/me/details', { method: 'PUT', headers: drafter, data: { values: { name: 'Draft Person', roles: 'QA Analyst', mail: 'each' } } });

// ---------- Saved as typed ----------
const lead = sql.prepare('SELECT * FROM funnel_leads WHERE id = ?').get(fitResult.leadId);
for (const [key, column] of [['name', 'name'], ['email', 'email'], ['phone', 'phone'], ['visaType', 'visa_type'], ['permissionEnd', 'permission_end'],
  ['graduationDate', 'graduation_date'], ['targetRole', 'target_role'], ['blocker', 'blocker'], ['utmSource', 'utm_source'],
  ['utmMedium', 'utm_medium'], ['utmCampaign', 'utm_campaign'], ['landingPage', 'landing_page']]) assert.equal(lead[column], fit[key], column);
assert.equal(lead.marketing_opt_in, 1);
const cvRow = sql.prepare("SELECT * FROM funnel_leads WHERE source = 'cv-check'").get();
assert.equal(cvRow.name, cvLead.name);
assert.equal(cvRow.cv_score, 64);
assert.equal(cvRow.marketing_opt_in, 0);
const introRow = sql.prepare("SELECT * FROM intro_calls WHERE kind = 'intro'").get();
assert.deepEqual([introRow.name, introRow.email, introRow.starts_at, introRow.duration_min, introRow.status, introRow.lead_id],
  [fit.name, fit.email, intro.startsAt, 30, 'booked', fitResult.leadId]);
const message = (id) => sql.prepare('SELECT message FROM public_enquiries WHERE id = ?').get(id).message;
assert(message(introRow.enquiry_id).endsWith('\nNote: ' + intro.note));
const contactRow = sql.prepare('SELECT * FROM public_enquiries WHERE reply_email = ?').get(contact.email);
assert.equal(contactRow.message, 'Pricing and quotes\n\nName: Aoife Byrne\n\n' + contact.message);
assert.equal(contactRow.customer_name, contact.name);
copiesAreRight(weeklyGoal);
const savedService = sql.prepare('SELECT mode, profile_json FROM application_permissions WHERE candidate_id = ?').get(customerId);
assert.equal(savedService.mode, 'active');
const savedAnswers = JSON.parse(savedService.profile_json);
for (const [key, value] of Object.entries(answers)) assert.deepEqual(savedAnswers[key], value, key);
assert.deepEqual((await call('/api/me/details', { headers: customer })).answers, { ...shared, ...own }, 'the customer sees every answer as typed');
assert.equal(sql.prepare('SELECT id FROM candidate_cvs WHERE candidate_id = ?').get(customerId).id, cv.id);
assert.deepEqual(Buffer.from(files.get('candidate-cvs/' + cv.id)), pdf);
assert.equal(sql.prepare('SELECT message FROM support_messages WHERE candidate_id = ?').get(customerId).message, 'Can you check my LinkedIn headline?');

// ---------- Shown, labelled, in Operations ----------
const inbox = await call('/api/staff/contact?status=all', { headers: owner });
assert.equal(inbox.waiting, 9);
const card = (type) => {
  const found = inbox.enquiries.filter((entry) => entry.details.type === type);
  assert.equal(found.length, 1, type);
  return found[0].details;
};
assert.deepEqual(card('fit-check'), { type: 'fit-check', title: 'Fit check', fields: [
  ['Score', fitResult.score + ' of 100'], ['Name', fit.name], ['Email', fit.email], ['Phone', fit.phone], ['Country', 'Ireland'],
  ['Permission (self-declared)', 'Stamp 1G'], ['Permission ends', '1 Aug 2027'], ['Graduation', '1 Oct 2026'], ['Target role', 'Data Analyst'],
  ['Biggest blocker', 'I apply and hear nothing back'], ['Suggested service', services[fitResult.recommendedService]],
  ['Marketing emails', 'Yes'], ['Campaign', 'linkedin / social / spring']] });
assert.deepEqual(card('cv-check'), { type: 'cv-check', title: 'CV check', list: cvLead.fixes, fields: [
  ['CV score', '64 of 100'], ['Name', cvLead.name], ['Email', cvLead.email], ['Marketing emails', 'No']] }, 'nobody is asked for a country');
assert.deepEqual(card('intro-call'), { type: 'intro-call', title: 'Intro call', fields: [
  ['When', callLabel(intro.startsAt)], ['Length', '30 minutes'], ['Status', 'Booked'], ['Name', fit.name], ['Email', fit.email],
  ['Fit check', 'Score ' + fitResult.score + ' of 100 · Data Analyst'], ['Note', intro.note]] });
assert.deepEqual(card('session'), { type: 'session', title: '1-on-1 session', fields: [
  ['When', callLabel(sessionTime)], ['Length', '30 minutes'], ['Status', 'Booked'], ['Name', answers.name],
  ['Email', customer['oai-authenticated-user-email']], ['Note', 'Please look at my cover letter.']] });
assert.deepEqual(card('session-request'), { type: 'session-request', title: 'Session request', text: request.message, fields: [
  ['Name', request.name], ['Email', request.email], ['Preferred time', request.availability], ['Topic', 'Interview preparation']] });
const messages = inbox.enquiries.filter((entry) => entry.details.type === 'message').map((entry) => entry.details);
assert.deepEqual(messages.find((entry) => entry.text === contact.message),
  { type: 'message', title: 'Message', text: contact.message, fields: [['Enquiry', 'Pricing and quotes'], ['Name', contact.name], ['Email', contact.email]] });
assert.deepEqual(messages.find((entry) => entry.text === plain.message),
  { type: 'message', title: 'Message', text: plain.message, fields: [['Email', plain.email]] });
assert.deepEqual(messages.find((entry) => entry.text === refundClaim.message), { type: 'message', title: 'Message', text: refundClaim.message,
  fields: [['Enquiry', 'Refund or cancellation'], ['Name', refundClaim.name], ['Email', refundClaim.email]] });
assert.deepEqual(messages.find((entry) => entry.text === dataRequest.message), { type: 'message', title: 'Message', text: dataRequest.message,
  fields: [['Enquiry', 'Your data: copy or deletion'], ['Email', dataRequest.email]] });
assert(inbox.enquiries.every((entry) => !('leadJson' in entry) && !('callJson' in entry)));

const { leads } = await call('/api/staff/leads', { headers: owner });
assert.deepEqual(leads.find((item) => item.source === 'cv-check').fixes, cvLead.fixes);
assert(leads.every((item) => !('message' in item)));
const fitLead = leads.find((item) => item.source === 'fit-check');
assert.deepEqual([fitLead.phone, fitLead.permissionEnd, fitLead.graduationDate, fitLead.utmCampaign, fitLead.marketingOptIn], [fit.phone, fit.permissionEnd, fit.graduationDate, 'spring', 1]);

// A person who answered "I live outside Ireland" is not shown as living in Ireland, on the message and in the export; the CV check has no
// country, because nobody is asked (QA 23 Dec 2026, I10).
{
  const abroad = { ...fit, name: 'Ana Abroad', email: 'ana.abroad@example.com', visaType: 'I live outside Ireland', permissionEnd: '' };
  await call('/api/fit-check', { method: 'POST', data: abroad }, 201);
  const { enquiries } = await call('/api/staff/contact?status=all', { headers: owner });
  const shown = Object.fromEntries(enquiries.map(({ details }) => Object.fromEntries(details.fields)).filter((fields) => fields.Score).map((fields) => [fields.Name, fields.Country]));
  assert.deepEqual(shown, { [fit.name]: 'Ireland', 'Ana Abroad': 'Outside Ireland' });
  const { sheets } = await call('/api/staff/crm/export', { headers: owner });
  const labels = (name) => sheets.find((sheet) => sheet.name === name).columns.map((column) => column.label);
  const fitRows = sheets.find((sheet) => sheet.name === 'Fit checks').rows;
  assert.deepEqual(Object.fromEntries(fitRows.map((row) => [row[labels('Fit checks').indexOf('Name')], row[labels('Fit checks').indexOf('Country')]])), shown);
  assert.equal(labels('CV checks').includes('Country'), false);
}

const { bookings } = await call('/api/staff/overview', { headers: owner });
const introBooking = bookings.find((item) => item.kind === 'intro');
assert.deepEqual([introBooking.note, introBooking.durationMin, introBooking.leadScore, introBooking.leadRole, introBooking.phone],
  [intro.note, 30, fitResult.score, 'Data Analyst', fit.phone]);
assert.equal(bookings.find((item) => item.kind === 'session').note, 'Please look at my cover letter.');
assert(bookings.every((item) => !('message' in item)));

const { candidate } = await call(record, { headers: owner });
assert.deepEqual([candidate.preferences.permissionType, candidate.preferences.permissionEnd], ['Stamp 1G', answers.visaExpiry]);
assert.deepEqual([candidate.profile.employmentPreferences, candidate.preferences.roleFamily, candidate.preferences.keywords], Object.values(older),
  'the team still sees the older answers');
assert.equal(candidate.service.status, 'On');
assert.deepEqual(candidate.service.answers, [
  ['Full name', answers.name], ['Experience summary', answers.experience], ['Verified skills', answers.skills],
  ['Verified experience, education and achievements', answers.facts], ['LinkedIn', answers.linkedin], ['Target roles', answers.roles],
  ['Preferred locations', answers.locations], ['Industries', answers.industries], ['Acceptable commute', answers.commute],
  ['Work arrangements', answers.workModes], ['Experience level', answers.seniority], ['Employment types', answers.employmentTypes],
  ['Programme types', answers.programmeTypes], ['Availability to share', answers.availability], ['Share availability with recruiters', 'Yes'],
  ['Daily application limit', '4'], ['Authorised to work where you are applying', 'Yes'], ['Work authorisation details', answers.workRight],
  ['Sponsorship', 'Needs sponsorship'], ['Minimum annual salary', '€38,000'], ['Excluded employers', answers.exclusions],
  ['Reusable application answers', answers.answers], ['Application emails', 'Daily digest'],
  ['Phone', answers.phone], ['City or county', answers.city], ['Visa or residence status', 'Stamp 1G'], ['Permission valid until', '31 Aug 2027'],
  ['Notice period', 'Immediate'], ['Earliest start date', '1 Feb 2027'], ['Expected salary (EUR per year)', '€42,000'],
  ['Current job title', answers.currentTitle], ['Current employer', answers.currentEmployer], ['Highest education', "Master's degree"],
  ['Subject', answers.educationSubject], ['College or university', answers.educationSchool], ['Year finished', '2026'],
  ['Languages and level', 'Irish (B2), English (native)'], ['Willing to relocate', 'No'], ['Full driving licence', 'Yes'],
  ['Portfolio or website', answers.portfolio], ['Diversity questions', 'Answer on their own: the team asks each time']]);
const draftId = sql.prepare('SELECT id FROM candidates WHERE email = ?').get(drafter['oai-authenticated-user-email']).id;
const draft = (await call('/api/staff/candidates/' + encodeURIComponent(draftId), { headers: owner })).candidate.service;
assert.equal(draft.status, 'Draft, not switched on');
assert.deepEqual(draft.answers.map(([label]) => label), ['Full name', 'Target roles', 'Share availability with recruiters', 'Daily application limit', 'Application emails']);
assert.equal((await call('/api/staff/support', { headers: owner })).messages[0].message, 'Can you check my LinkedIn headline?');

// A returning visitor: fit check, then CV check, then a booking without the fit check reference. The booking links to
// the fit check, and a booking saved before that rule (linked to the CV check) still shows the fit check.
const returning = { ...fit, email: 'returning@example.com', phone: '+353 86 765 4321', targetRole: 'Product Analyst' };
const returningFit = await call('/api/fit-check', { method: 'POST', data: returning }, 201);
const returningCv = await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, email: returning.email } }, 201);
const laterTime = (await call('/api/intro-call/slots')).days.flatMap((day) => day.slots)[0].startsAt;
const later = await call('/api/intro-call', { method: 'POST', data: { name: returning.name, email: returning.email, startsAt: laterTime, consent: true } }, 201);
assert.equal(sql.prepare('SELECT lead_id FROM intro_calls WHERE id = ?').get(later.id).lead_id, returningFit.leadId);
const returningShown = async () => [
  (await call('/api/staff/contact?status=all', { headers: owner })).enquiries
    .find((entry) => entry.email === returning.email && entry.details.type === 'intro-call').details.fields.find(([label]) => label === 'Fit check')[1],
  (await call('/api/staff/overview', { headers: owner })).bookings.filter((item) => item.email === returning.email).map((item) => [item.leadScore, item.leadRole, item.phone])[0]];
const returningExpected = ['Score ' + returningFit.score + ' of 100 · Product Analyst', [returningFit.score, 'Product Analyst', returning.phone]];
assert.deepEqual(await returningShown(), returningExpected);
sql.prepare('UPDATE intro_calls SET lead_id = ? WHERE id = ?').run(returningCv.leadId, later.id);
assert.deepEqual(await returningShown(), returningExpected);

// A signed-in customer's help question that gets no automatic answer goes to the team: one alert email through the
// company Gmail bridge, "[Refund]" first in the subject for a refund or billing complaint, and the answer says so.
env.GRADHARBOUR_BRIDGE_KEY = 'k'.repeat(40);
sql.exec('DELETE FROM crm_jobs');
const refundHelp = await call('/api/support', { method: 'POST', headers: customer,
  data: { message: 'I had no interviews in my support period. Can I get my refund?' } }, 201);
assert.deepEqual(refundHelp, { saved: true, answered: false, toTeam: true, refund: true });
const plainHelp = await call('/api/support', { method: 'POST', headers: customer, data: { message: 'Can you look at my cover letter?' } }, 201);
assert.deepEqual(plainHelp, { saved: true, answered: false, toTeam: true, refund: false });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM crm_jobs WHERE dedupe LIKE 'support-alert:%'").get().n, 2);
const routine = await call('/api/support', { method: 'POST', headers: customer, data: { message: 'How many applications have you submitted?' } }, 201);
assert.equal(routine.answered, true);
assert.equal(routine.toTeam, false);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM crm_jobs WHERE dedupe LIKE 'support-alert:%'").get().n, 2);
// The plain question came as an email to support@ (support-inbox.mjs keeps the link to the message it became).
sql.prepare(`INSERT INTO inbound_mail (id, from_address, candidate_id, support_message_id, received_at)
  SELECT 'mail-1', 'niamh.customer@example.com', candidate_id, id, created_at FROM support_messages WHERE message = 'Can you look at my cover letter?'`).run();
const helpClaim = await call('/api/bridge/claim', { method: 'POST', data: { quota: 100, calendar: false },
  headers: { Authorization: 'Bearer ' + env.GRADHARBOUR_BRIDGE_KEY } });
// The same claim also carries the welcome email queued when this customer opened the account (audit item 37) and the
// "service is on" email queued when this customer's details were complete above. The team's save after it sends no second one.
const helpSubjects = helpClaim.jobs.map((job) => job.subject).filter((subject) => subject.includes('Customer help message')).sort();
assert.deepEqual(helpSubjects, ['Customer help message: niamh.customer@example.com', '[Refund] Customer help message: niamh.customer@example.com']);
assert.deepEqual(helpClaim.jobs.map((job) => job.subject).filter((subject) => !subject.includes('Customer help message')), ['Welcome to GradHarbour, Niamh', 'Your GradHarbour Application Support is on']);
const refundMail = helpClaim.jobs.find((job) => job.subject.startsWith('[Refund]'));
assert.deepEqual(refundMail.to, ['owner@example.com']);
assert(refundMail.text.includes('I had no interviews in my support period. Can I get my refund?'));
// QA 23 Dec 2026 E10, I8: the link opens the support inbox, where the reply box is, and the first line says how the question came.
assert.match(refundMail.text, /^A customer asked for help in their dashboard\./);
const mailedHelp = helpClaim.jobs.find((job) => job.subject.startsWith('Customer help message'));
assert.match(mailedHelp.text, /^A customer sent an email to support@\./);
for (const mail of [refundMail, mailedHelp]) assert.match(mail.text, /\/staff#inbox\n/);
sql.prepare("DELETE FROM inbound_mail WHERE id = 'mail-1'").run(); // From here on it is a dashboard message again.
delete env.GRADHARBOUR_BRIDGE_KEY;

// QA 23 Dec 2026 (I9): the team's answer to a dashboard message sends one short notice with a link, never the answer itself.
{
  const notices = [];
  env.MAIL = { async send(message) { notices.push(message); return { messageId: 'n' + notices.length }; } };
  env.GRADHARBOUR_MAIL_FROM = 'updates@gradharbour.example';
  // Its own message, sent here from the dashboard: the ones above are used for other cases.
  await call('/api/support', { method: 'POST', headers: customer, data: { message: 'Can you read my second cover letter?' } }, 201);
  const asked = (await call('/api/staff/support', { headers: owner })).messages.find((message) => message.message === 'Can you read my second cover letter?');
  assert.deepEqual([asked.byEmail, asked.cut, asked.attachments], [false, false, 0]);
  const path = '/api/staff/support/' + asked.id;
  // Dashboard text may hold what an email may not, because it is not emailed.
  const saved = await call(path, { method: 'PATCH', headers: owner, data: { reply: 'Of course! We changed the second paragraph.' } });
  assert.deepEqual([saved.emailed, saved.emailKind], [true, 'notice']);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].to, 'niamh.customer@example.com');
  assert.equal(notices[0].subject, 'We answered your message');
  assert(notices[0].text.startsWith('Hi Niamh,') && notices[0].text.includes(origin + '/dashboard#support'), notices[0].text);
  assert(!notices[0].text.includes('second paragraph') && !notices[0].text.includes('cover letter') && !notices[0].text.includes('!'), 'no text of the reply or the message');
  assert(!sql.prepare("SELECT group_concat(payload_json) AS p FROM service_mail").get().p.includes('second paragraph'));
  const again = await call(path, { method: 'PATCH', headers: owner, data: { reply: 'Of course! We changed the second paragraph.' } });
  assert.deepEqual([again.emailed, again.emailKind, notices.length], [false, null, 1]);
  delete env.MAIL;
  delete env.GRADHARBOUR_MAIL_FROM;
}

console.log('Form details checks passed.');
