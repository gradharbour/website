import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';
import { FUNNEL_EMAILS, renderFunnelEmail } from './funnel-emails.mjs';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// Synthetic checks for the fit check, intro-call booking, founder lead view and funnel emails.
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
const visitor = {};
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' };
const bookingStaff = { 'oai-authenticated-user-id': 'staff', 'oai-authenticated-user-email': 'bookings@example.com' };
const candidate = { 'oai-authenticated-user-id': 'candidate', 'oai-authenticated-user-email': 'candidate@example.com' };
let ip = 10;
async function call(path, { method = 'GET', data, headers = visitor, secret } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++),
    ...(data ? { 'content-type': 'application/json' } : {}), ...(secret ? { authorization: 'Bearer ' + secret } : {}) },
  body: data ? JSON.stringify(data) : undefined }), env);
  const body = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}

// Pure helpers, loaded from the Worker source without the rest of the app.
const source = (await Promise.all(['services', 'funnel'].map((name) => readFile(new URL('./' + name + '.mjs', import.meta.url), 'utf8')))).join('\n');
const funnel = runInNewContext(source + '\n;({ scoreFunnelLead, recommendFunnelService, introCallSlotsForDay, introCallDays, introCallOpenSlots, isBookableIntroCall, funnelCountryName, FUNNEL_VISAS });', {});
const at = new Date('2026-12-07T09:00:00Z');
assert.equal(funnel.scoreFunnelLead({ visaType: 'Stamp 1G', permissionEnd: '2027-08-01', graduationDate: '2026-10-01', targetRole: 'Data Analyst', phone: '+353 87 123 4567' }, at), 96);
assert.equal(funnel.scoreFunnelLead({ visaType: 'Not sure', targetRole: 'any' }, at), 13);
assert.equal(funnel.scoreFunnelLead({ visaType: 'Graduate Route', permissionEnd: '2026-12-01', targetRole: 'Analyst' }, at), 40);
assert.equal(funnel.recommendFunnelService('resume', null, at), 'application-support');
assert.equal(funnel.recommendFunnelService('no_time', null, at), 'application-support');
assert.equal(funnel.recommendFunnelService('other', '2027-09-01', at), 'linkedin');
assert.equal(funnel.recommendFunnelService('sponsorship', null, at), 'application-support');

// Europe/Dublin slots: 16 per weekday, none at weekends, and the UTC time moves with summer time.
const winter = funnel.introCallSlotsForDay('2027-03-26');
assert.equal(winter.length, 16);
assert.equal(winter[0].toISOString(), '2027-03-26T10:00:00.000Z');
assert.equal(winter.at(-1).toISOString(), '2027-03-26T17:30:00.000Z');
assert.equal(funnel.introCallSlotsForDay('2027-03-30')[0].toISOString(), '2027-03-30T09:00:00.000Z');
assert.equal(funnel.introCallSlotsForDay('2026-10-23')[0].toISOString(), '2026-10-23T09:00:00.000Z');
assert.equal(funnel.introCallSlotsForDay('2026-10-27')[0].toISOString(), '2026-10-27T10:00:00.000Z');
assert.equal(funnel.introCallSlotsForDay('2026-10-26').length, 0, 'October bank holiday');
assert.equal(funnel.introCallSlotsForDay('2027-03-27').length, 0);
assert.equal(funnel.introCallSlotsForDay('2027-02-30').length, 0);
const window = funnel.introCallDays(new Date('2027-03-25T12:00:00Z'));
assert.equal(window.length, 14);
assert(window.includes('2027-03-30') && !window.includes('2027-03-27') && !window.includes('2027-03-28'));
// Irish public holidays are closed: Easter Monday 2027 is 29 March.
assert(!window.includes('2027-03-29'));
const open = funnel.introCallOpenSlots(new Date('2027-03-26T10:10:00Z'), new Set(['2027-03-26T13:00:00.000Z']));
assert.equal(open[0].slots[0].startsAt, '2027-03-26T12:30:00.000Z');
assert(!open[0].slots.some((slot) => slot.startsAt === '2027-03-26T13:00:00.000Z'));
assert.equal(open[1].slots[0].time, '10:00');
assert.equal(funnel.isBookableIntroCall('2027-03-30T09:00:00.000Z', new Date('2027-03-25T12:00:00Z')), true);
assert.equal(funnel.isBookableIntroCall('2027-03-30T09:15:00.000Z', new Date('2027-03-25T12:00:00Z')), false);
assert.equal(funnel.isBookableIntroCall('2027-03-29T09:00:00.000Z', new Date('2027-03-25T12:00:00Z')), false, 'Easter Monday');
// Christmas: 25 and 26 Dec 2026, with St Stephen's Day on a Saturday, so Monday 28 Dec is closed too.
for (const day of ['2026-12-25', '2026-12-28', '2027-01-01', '2027-02-01', '2027-03-17', '2027-05-03', '2027-06-07', '2027-08-02', '2027-10-25', '2027-12-27', '2027-12-28', '2030-02-01', '2030-03-18']) {
  assert.equal(funnel.introCallSlotsForDay(day).length, 0, day + ' is an Irish public holiday');
}
for (const day of ['2026-12-24', '2026-12-29', '2027-02-02', '2027-12-29', '2030-02-04']) assert.equal(funnel.introCallSlotsForDay(day).length, 16, day);
assert.deepEqual([...funnel.introCallDays(new Date('2026-12-21T09:00:00Z')).slice(0, 5)], ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-29']);
assert.equal(funnel.isBookableIntroCall('2027-03-27T10:00:00.000Z', new Date('2027-03-25T12:00:00Z')), false);
assert.equal(funnel.isBookableIntroCall('2027-05-03T09:00:00.000Z', new Date('2027-03-25T12:00:00Z')), false);
console.log('Passed lead scoring, service suggestion and Europe/Dublin slot generation across both summer-time changes.');

// Fit check: honeypot, validation, storage and the existing acknowledgement queue.
const answers = { name: 'Test Lead', email: 'lead@example.com', phone: '', country: 'IE', visaType: 'Stamp 1G', permissionEnd: '2027-09-01',
  graduationDate: '2026-11-01', targetRole: 'Data Analyst', blocker: 'no_replies', consent: true, marketingOptIn: false,
  utmSource: 'linkedin', utmMedium: 'social', utmCampaign: 'winter', landingPage: '/fit-check?utm_source=linkedin' };
assert.deepEqual(await call('/api/fit-check', { method: 'POST', data: { ...answers, website: 'bot' } }, 201), { saved: true, leadId: null });
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM funnel_leads').get().n, 0);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM public_enquiries').get().n, 0);
await call('/api/fit-check', { method: 'POST', data: { ...answers, consent: false } }, 422);
await call('/api/fit-check', { method: 'POST', data: { ...answers, visaType: 'Graduate Route' } }, 422);
await call('/api/fit-check', { method: 'POST', data: { ...answers, blocker: 'money' } }, 422);
await call('/api/fit-check', { method: 'POST', data: answers, headers: { origin: 'https://evil.example' } }, 403);
const lead = await call('/api/fit-check', { method: 'POST', data: answers }, 201);
assert.match(lead.leadId, /^[0-9a-f-]{36}$/);
assert.equal(lead.recommendedService, 'application-support');
const stored = sql.prepare('SELECT * FROM funnel_leads WHERE id = ?').get(lead.leadId);
assert.equal(stored.utm_source, 'linkedin');
assert.equal(stored.landing_page, '/fit-check?utm_source=linkedin');
assert.equal(stored.score, lead.score);
assert.equal(sql.prepare("SELECT enquiry_kind AS kind FROM booking_mail WHERE enquiry_id = ?").get(stored.enquiry_id).kind, 'contact');
// People who live outside Ireland have an answer of their own (QA 23 Dec 2026): no Irish permission date is kept for them, the country
// column can still only hold IE, and nothing the team reads calls that Ireland.
const abroad = { ...answers, email: 'abroad@example.com', visaType: 'I live outside Ireland' };
const outside = await call('/api/fit-check', { method: 'POST', data: abroad }, 201);
const kept = sql.prepare('SELECT * FROM funnel_leads WHERE id = ?').get(outside.leadId);
assert.deepEqual([kept.country, kept.visa_type, kept.permission_end, kept.graduation_date], ['IE', 'I live outside Ireland', null, '2026-11-01']);
const outsideText = sql.prepare('SELECT message FROM public_enquiries WHERE id = ?').get(kept.enquiry_id).message;
assert.match(outsideText, /^Country: Outside Ireland$/m);
assert.doesNotMatch(outsideText, /Country: Ireland|Permission ends/);
assert.match(sql.prepare('SELECT message FROM public_enquiries WHERE id = ?').get(stored.enquiry_id).message, /^Country: Ireland$/m);
assert.deepEqual([funnel.funnelCountryName('IE', 'I live outside Ireland'), funnel.funnelCountryName('IE', 'Stamp 1G'), funnel.funnelCountryName('UK', null)],
  ['Outside Ireland', 'Ireland', 'UK']);
assert.equal(funnel.scoreFunnelLead({ visaType: 'I live outside Ireland', targetRole: 'any' }, at), 13);
const otherCountry = await worker.fetch(new Request(origin + '/api/fit-check', { method: 'POST', headers: { origin, 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.250' },
  body: JSON.stringify({ ...answers, country: 'FR' }) }), env);
assert.equal(otherCountry.status, 422);
assert.doesNotMatch(await otherCountry.text(), /Choose Ireland/);
sql.prepare('DELETE FROM booking_mail WHERE enquiry_id = ?').run(kept.enquiry_id);
sql.prepare('DELETE FROM funnel_leads WHERE id = ?').run(kept.id);
sql.prepare('DELETE FROM public_enquiries WHERE id = ?').run(kept.enquiry_id);
// The page: the same words as the server, no dates question, and a result without "in Ireland" or the Irish immigration link.
const quizPage = await readFile(new URL('../dist/fit-check.js', import.meta.url), 'utf8');
assert.match(quizPage, /const noDates = \(\) => citizen\(\) \|\| outside\(\);/);
assert.match(quizPage, /permissionEnd: noDates\(\) \? '' :/);
const quizForm = await readFile(new URL('../dist/fit-check.html', import.meta.url), 'utf8');
assert.deepEqual([...quizForm.matchAll(/name="visaType" value="([^"]+)"/g)].map((row) => row[1]), [...funnel.FUNNEL_VISAS.get('IE')], 'the page and the server offer the same answers');
console.log('Passed fit check honeypot, validation, UTM capture and the existing contact acknowledgement queue.');

// Intro-call booking: open slots, double-booking refusal and the existing booking mail queue.
const slots = await call('/api/intro-call/slots');
assert.equal(slots.days.length, 14);
const free = slots.days.flatMap((day) => day.slots);
const [first, second] = free;
const booking = { name: 'Test Lead', email: 'lead@example.com', startsAt: first.startsAt, leadId: lead.leadId, consent: true };
await call('/api/intro-call', { method: 'POST', data: { ...booking, startsAt: '2030-01-01T10:00:00.000Z' } }, 422);
const booked = await call('/api/intro-call', { method: 'POST', data: booking }, 201);
assert.equal(booked.startsAt, first.startsAt);
assert.equal(sql.prepare('SELECT status FROM funnel_leads WHERE id = ?').get(lead.leadId).status, 'call_booked');
await call('/api/intro-call', { method: 'POST', data: { ...booking, email: 'other@example.com', leadId: '' } }, 409);
await call('/api/intro-call', { method: 'POST', data: { ...booking, startsAt: second.startsAt } }, 409);
assert(!(await call('/api/intro-call/slots')).days.flatMap((day) => day.slots).some((slot) => slot.startsAt === first.startsAt));
assert.throws(() => sql.prepare(`INSERT INTO intro_calls (id, name, email, starts_at, created_at) VALUES ('x', 'Racer', 'race@example.com', ?, ?)`)
  .run(first.startsAt, new Date().toISOString()), /UNIQUE/);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM intro_calls').get().n, 1);
const claim = await call('/api/booking-mail/claim', { method: 'POST', headers: {}, secret: env.GRADHARBOUR_BOOKING_MAIL_KEY, data: { version: 2 } });
const introMail = claim.messages.filter((row) => row.enquiryKind === 'intro-call');
assert.deepEqual(introMail.map((row) => [row.kind, row.to]), [['staff', 'gradharbour@example.com'], ['customer', 'lead@example.com']]);
assert.equal(introMail[1].startsAt, first.startsAt);

// Run the company mailbox script against that claim: right recipients, booked time, no repeat on a second run.
const sentMail = [];
const receipts = [];
const store = new Map();
const thread = { getId: () => 'thread' + sentMail.length, addLabel() { return this; }, moveToInbox() { return this; }, markUnread() { return this; } };
const script = { Session: { getEffectiveUser: () => ({ getEmail: () => 'gradharbour@gmail.com' }) },
  MailApp: { getRemainingDailyQuota: () => 100 }, LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (name) => store.get(name) ?? null, setProperty: (name, value) => store.set(name, value),
    getProperties: () => Object.fromEntries(store), deleteProperty: (name) => store.delete(name) }) },
  GmailApp: { search: (query) => sentMail.some((mail) => query.includes(mail.subject) && query.includes(mail.ref) && (!query.includes(' to:') || query.includes('to:' + mail.to))) ? [thread] : [],
    sendEmail: (to, subject, body) => sentMail.push({ to, subject, body, ref: (body.match(/reference: ([0-9A-F-]{36})/) || [])[1] }),
    getUserLabelByName: () => ({}), createLabel: () => ({}) },
  Utilities: { formatDate: (date, zone) => new Intl.DateTimeFormat('en-IE', { timeZone: zone, dateStyle: 'full', timeStyle: 'short' }).format(date) },
  UrlFetchApp: { fetch: (url, options) => {
    const payload = JSON.parse(options.payload);
    if (url.endsWith('/sent')) receipts.push(payload);
    const body = url.endsWith('/claim') ? claim : { saved: true };
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
  } }, console };
script.PropertiesService.getScriptProperties().setProperty('BOOKING_MAIL_KEY', 'b'.repeat(32));
runInNewContext(await readFile(new URL('../docs/booking-mail.gs', import.meta.url), 'utf8') + '\n;deliverBookingMail();', script);
const customerMail = sentMail.find((mail) => mail.subject === 'Your GradHarbour intro call is booked');
assert.equal(customerMail.to, 'lead@example.com');
assert(customerMail.body.includes('2') && customerMail.body.includes('(Irish time)'));
assert.equal(sentMail.find((mail) => mail.subject === 'New GradHarbour intro call').to, 'gradharbour@example.com');
assert.equal(sentMail.find((mail) => mail.subject === 'We received your GradHarbour enquiry').to, 'lead@example.com');
assert.equal(sentMail.length, 3);
runInNewContext('deliverBookingMail();', script);
assert.equal(sentMail.length, 3);
for (const receipt of receipts) await call('/api/booking-mail/sent', { method: 'POST', headers: {}, secret: env.GRADHARBOUR_BOOKING_MAIL_KEY, data: receipt });
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM booking_mail WHERE sent_at IS NULL').get().n, 0);
console.log('Passed slot listing, off-grid refusal, double-booking refusal (server and database) the existing booking mail queue and the company mailbox script without repeat sends.');

// Founder-only lead view.
await call('/api/staff/leads', {}, 401);
await call('/api/staff/leads', { headers: candidate }, 403);
await call('/api/staff/leads', { headers: bookingStaff }, 403);
const leads = await call('/api/staff/leads', { headers: owner });
assert.equal(leads.leads.length, 1);
assert.equal(leads.leads[0].callAt, first.startsAt);
assert.equal(leads.leads[0].utmSource, 'linkedin');
await call('/api/staff/leads/' + lead.leadId, { method: 'PATCH', headers: bookingStaff, data: { status: 'contacted', previousStatus: 'call_booked' } }, 403);
assert.equal((await call('/api/staff/leads/' + lead.leadId, { method: 'PATCH', headers: owner, data: { status: 'converted', previousStatus: 'call_booked' } })).status, 'converted');
await call('/api/staff/leads/' + lead.leadId, { method: 'PATCH', headers: owner, data: { status: 'closed', previousStatus: 'call_booked' } }, 409);
assert.equal((await call('/api/staff/contact', { headers: bookingStaff })).enquiries.length, 2);
console.log('Passed founder-only lead list and status changes; booking staff keep Website messages only.');

// Funnel emails: escaping, missing variables and copy rules.
const vars = { firstName: '<script>alert(1)</script>', country: 'Ireland', visaType: 'Stamp 1G', timelineText: 'About 9 months left.',
  targetRole: 'Data & Analytics', serviceName: 'Career Launch Package', servicesUrl: 'https://gradharbour.example/services',
  bookUrl: 'https://gradharbour.example/book-call', irishImmigrationUrl: 'https://www.irishimmigration.ie/', govUkUrl: 'https://www.gov.uk/', postalAddress: 'Dublin, Ireland' };
const result = renderFunnelEmail('fit-result', vars);
assert(!result.html.includes('<script>'));
assert(result.html.includes('&lt;script&gt;') && result.html.includes('Data &amp; Analytics'));
assert(result.text.includes('<script>'));
assert.throws(() => renderFunnelEmail('fit-result', { ...vars, targetRole: ' ' }), /Missing variable for fit-result: targetRole/);
assert.throws(() => renderFunnelEmail('fit-result', { ...vars, bookUrl: 'javascript:alert(1)' }), /must be an http/);
assert.throws(() => renderFunnelEmail('no-such-email', vars), /Unknown email template/);
// QA 23 Dec 2026 (E14): one named place is "one place", and a draft that can wait for approval does not say "today".
{
  const words = (id) => JSON.stringify(FUNNEL_EMAILS.find((item) => item.id === id));
  assert.match(words('fit-nurture-1-sponsorship'), /One place is worth knowing\. In Ireland, the Department of Enterprise publishes statistics/);
  assert.match(words('fit-nurture-1-sponsorship'), /These statistics show what employers have done before/);
  for (const item of FUNNEL_EMAILS) assert.doesNotMatch(JSON.stringify(item), /official sources are|Two places are|These lists/, item.id);
  assert.match(words('fit-result'), /the official source is the Irish Immigration Service/);
  // The fit check asks where the person lives, not where they look for work (I10): "Looking for work in: Outside Ireland" is nobody's answer.
  assert.match(renderFunnelEmail('fit-result', { ...vars, country: funnel.funnelCountryName('IE', 'I live outside Ireland') }).text, /^- Where you live: Outside Ireland$/m);
  assert.match(words('post-call-1-recap'), /Thanks for talking to us\. /);
  for (const id of ['post-call-1-recap', 'intro-call-no-show']) assert.doesNotMatch(words(id), /today/, id);
  assert.match(words('intro-call-no-show'), /your intro call on \{\{callTime\}\}/);
}
assert.equal(renderFunnelEmail('intro-call-confirmation', { firstName: 'Ana\nBcc: x', callTime: 'Monday', postalAddress: 'Dublin' }).subject, 'Your GradHarbour intro call is booked');
const { copyProblems } = runInNewContext(await readFile(new URL('./copy-rules.mjs', import.meta.url), 'utf8') + '\n;({ copyProblems });', {});
for (const email of FUNNEL_EMAILS) {
  const copy = email.subject + (email.subjectB || '') + email.bodyText;
  assert.deepEqual([...copyProblems(copy, 'email')], [], email.id + ' breaks a copy rule');
  if (email.kind === 'marketing') assert(email.variables.includes('unsubscribeUrl') && email.variables.includes('postalAddress') && email.subjectB, email.id);
  else assert(!/unsubscribe/i.test(email.bodyText), email.id);
}
console.log(`Passed ${FUNNEL_EMAILS.length} funnel emails: HTML escaping, missing-variable and unsafe-link errors, and copy rules.`);

// One lead per fit check: a retry after a lost response and a second click at the same moment both get the saved
// result back. Changed answers are a new submission. A broken reference is refused.
const retried = { ...answers, email: 'retry.fit@example.com', requestId: '1a'.repeat(16) };
const firstTry = await call('/api/fit-check', { method: 'POST', data: retried }, 201);
assert.deepEqual(await call('/api/fit-check', { method: 'POST', data: retried }, 201), firstTry);
const leadsFor = (email) => sql.prepare('SELECT COUNT(*) AS n FROM funnel_leads WHERE email = ?').get(email).n;
const enquiriesFor = (email) => sql.prepare('SELECT COUNT(*) AS n FROM public_enquiries WHERE reply_email = ?').get(email).n;
const receiptsFor = (email) => sql.prepare(`SELECT COUNT(*) AS n FROM booking_mail b JOIN public_enquiries e ON e.id = b.enquiry_id
  WHERE e.reply_email = ?`).get(email).n;
assert.deepEqual([leadsFor('retry.fit@example.com'), enquiriesFor('retry.fit@example.com'), receiptsFor('retry.fit@example.com')], [1, 1, 1]);
const pair = { ...answers, email: 'pair.fit@example.com', requestId: '2b'.repeat(16) };
const [pairA, pairB] = await Promise.all([call('/api/fit-check', { method: 'POST', data: pair }, 201), call('/api/fit-check', { method: 'POST', data: pair }, 201)]);
assert.equal(pairA.leadId, pairB.leadId);
assert.deepEqual([leadsFor('pair.fit@example.com'), enquiriesFor('pair.fit@example.com'), receiptsFor('pair.fit@example.com')], [1, 1, 1]);
const edited = await call('/api/fit-check', { method: 'POST', data: { ...retried, targetRole: 'Business Analyst' } }, 201);
assert.notEqual(edited.leadId, firstTry.leadId);
assert.equal(leadsFor('retry.fit@example.com'), 2);
await call('/api/fit-check', { method: 'POST', data: { ...answers, requestId: 'not-a-reference' } }, 422);
console.log('Passed one fit-check lead per submission on retries and double clicks; changed answers make a new one.');

// QA 17 Dec 2026 (H5): a call cancelled before its "booked" emails went never gets them from the booking mailbox.
const later = (await call('/api/intro-call/slots')).days.flatMap((day) => day.slots).at(-1);
const cancelledCall = await call('/api/intro-call', { method: 'POST', data: { name: 'Cara Cancel', email: 'cara.cancel@example.com', startsAt: later.startsAt, consent: true } }, 201);
assert.ok(cancelledCall.booked);
const cancelledEnquiry = sql.prepare("SELECT enquiry_id AS id FROM intro_calls WHERE email = 'cara.cancel@example.com'").get().id;
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM booking_mail WHERE enquiry_id = ? AND sent_at IS NULL').get(cancelledEnquiry).n, 2);
sql.prepare("UPDATE intro_calls SET status = 'cancelled' WHERE email = 'cara.cancel@example.com'").run();
// H4: a booking email queued 5 days ago (the mailbox script was off) is past its 2-day window.
const fiveDaysAgo = new Date(Date.now() - 5 * 86400000).toISOString();
sql.prepare(`INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name) VALUES ('old-enquiry', 'old.session@example.com', 'A session request', ?, 'Orla Old')`).run(fiveDaysAgo);
sql.prepare("INSERT INTO booking_mail (id, enquiry_id, kind, created_at) VALUES ('old-mail', 'old-enquiry', 'customer', ?)").run(fiveDaysAgo);
const mailStep = async () => (await call('/api/staff/workflow', { headers: owner })).steps.find((step) => step.id === 'mail');
const before = await mailStep();
assert.ok(!before.oldestAt || before.oldestAt > fiveDaysAgo, 'an email past its window is not counted as waiting');
const reclaim = await call('/api/booking-mail/claim', { method: 'POST', headers: {}, secret: env.GRADHARBOUR_BOOKING_MAIL_KEY, data: { version: 2 } });
assert.deepEqual(reclaim.messages.filter((row) => row.reference === cancelledEnquiry || row.reference === 'old-enquiry'), [], 'no "booked" email for a cancelled call, none past 2 days');
// The 5-minute tick closes both: removed, each with an activity row giving its reason, and one owner task for the late one.
const tick = async () => {
  const waits = [];
  await worker.scheduled(fiveMinutes(), env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
};
await tick();
await tick();
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM booking_mail WHERE enquiry_id IN (?, 'old-enquiry')").get(cancelledEnquiry).n, 0);
const closed = sql.prepare("SELECT subject_id AS subject, details FROM staff_activity WHERE action = 'Booking email closed unsent' ORDER BY subject_id").all();
assert.equal(closed.length, 3, 'each one closed once');
assert.deepEqual(closed.map((row) => JSON.parse(row.details).reason).sort(),
  ['Not sent: not needed, the call was cancelled.', 'Not sent: not needed, the call was cancelled.', 'Not sent: too late. A booking email goes within 2 days or not at all.']);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_tasks WHERE title = 'Booking emails were not sent in time'").get().n, 1, 'one task for the late one');
const after = await mailStep();
assert.equal(after.waiting, sql.prepare('SELECT COUNT(*) AS n FROM booking_mail WHERE sent_at IS NULL').get().n, 'only the fresh receipts still wait');
assert.ok(after.oldestAt > fiveDaysAgo);
assert.notEqual(after.light, 'red');
console.log('Passed booking emails: none for a cancelled call, none past 2 days, each closed with a reason and one owner task.');
