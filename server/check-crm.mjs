import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Operations CRM (docs/CRM.md): fake-email, bot and spam checks, where each lead came from, new-form alerts, the company
// Gmail bridge (alerts, booking emails, calendar events with Meet links, busy times, Gmail replies and the Google Sheet),
// booking hours and the guest's move-or-cancel link, Messages filters, tasks and projects, a person's history, reply
// templates, leads by channel, the pipeline's next step, exports and the signed form pages.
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

// DNS answers for the email check, given here instead of by Cloudflare's resolver. Other domains take email.
const mx = (data) => ({ Status: 0, Answer: [{ type: 15, data }] });
const DNS = {
  'no-such-place.ie': { MX: { Status: 3 } },
  'null-mx.ie': { MX: mx('0 .') },
  'a-only.ie': { MX: { Status: 0 }, A: { Status: 0, Answer: [{ type: 1, data: '192.0.2.7' }] } },
  'empty.ie': { MX: { Status: 0 }, A: { Status: 0 }, AAAA: { Status: 0 } },
  'servfail.ie': { MX: { Status: 2 } },
};
const dnsAsked = [];
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com,akshay@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40),
  GRADHARBOUR_EMAIL_DNS_CHECK: 'on',
  CRM_DNS: async (name, type) => {
    dnsAsked.push(name + ' ' + type);
    if (name === 'broken.ie') throw new Error('DNS timeout');
    return DNS[name]?.[type] ?? mx('10 mx.' + name + '.');
  } };
const BRIDGE_KEY = env.GRADHARBOUR_BRIDGE_KEY;
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
const mate = as('mate', 'mate@example.com');
const bookingStaff = as('staff', 'bookings@example.com');
let ip = 10;
async function request(path, { method = 'GET', data, headers = {}, from = origin } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { ...(from ? { origin: from } : {}), ...headers,
    'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) },
  body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const text = await response.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { text };
  }
  assert.equal(response.status, status, (options.method || 'GET') + ' ' + path + ' ' + text);
  // The next request comes in a later millisecond. The lists below go by time, and rows of one millisecond by their random ids,
  // so two quick requests now and then came out the other way round (QA 23 Dec 2026).
  const answered = Date.now();
  while (Date.now() === answered) { /* the clock moves on */ }
  return body;
}
async function refusedWith(path, options, status, pattern) {
  const body = await call(path, options, status);
  assert.match(body.error, pattern, path + ' ' + JSON.stringify(options.data));
}
// The company Gmail bridge signs each call with its key and sends no Origin header.
const bridge = (path, data = {}, status = 200, key = BRIDGE_KEY) => call('/api/bridge/' + path,
  { method: 'POST', data, from: null, headers: { Authorization: 'Bearer ' + key } }, status);
const put = (key, value, headers = owner, status = 200) => call('/api/staff/crm/settings', { method: 'PUT', data: { key, value }, headers }, status);
const settings = async () => (await call('/api/staff/crm/settings', { headers: owner })).settings;
// The signed opening time the contact page carries, made ageMs ago.
const stamp = (ageMs = 10000) => {
  const at = String(Date.now() - ageMs);
  return at + '.' + createHmac('sha256', env.GRADHARBOUR_CONTACT_KEY).update('form:' + at).digest('hex').slice(0, 32);
};
const dublinDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date(Date.now() + offset * 86400000));
const plus = (iso, minutes) => new Date(Date.parse(iso) + minutes * 60000).toISOString();
const pause = () => new Promise((resolve) => setTimeout(resolve, 3));
let sent = 0;
// A contact form message from a new person, with a text no one sent before. Returns the email address.
async function contact(fields = {}, status = 201) {
  sent += 1;
  const data = { email: 'person' + sent + '@example.com', message: 'Hello, I would like help with my CV and LinkedIn profile, question ' + sent + '.',
    formStarted: stamp(), ...fields };
  await call('/api/contact', { method: 'POST', data }, status);
  return data.email;
}
const message = (email) => {
  const row = sql.prepare(`SELECT id, spam_status AS spam, spam_reasons AS reasons, source, source_detail AS detail, workflow_status AS status,
    replied_by AS repliedBy, gmail_thread AS thread FROM public_enquiries WHERE reply_email = ? ORDER BY created_at DESC, id LIMIT 1`).get(email);
  return row ? { ...row } : null;
};
const jobs = (where = '1') => sql.prepare(`SELECT id, kind, topic, ref_id AS refId, recipient, dedupe, done_at AS doneAt, error, result,
  not_before AS notBefore, attempts FROM crm_jobs WHERE ${where} ORDER BY created_at, id`).all().map((row) => ({ ...row }));
const clearJobs = () => sql.exec('DELETE FROM crm_jobs');
const closeJobs = (except = '') => sql.prepare(`UPDATE crm_jobs SET done_at = ?, result = 'closed by the check' WHERE done_at IS NULL
  AND (? = '' OR topic <> ?)`).run(new Date().toISOString(), except, except);
const activity = (action) => sql.prepare(`SELECT actor_kind AS kind, actor_email AS actor, subject_id AS subject, details FROM staff_activity
  WHERE action = ? ORDER BY id`).all(action).map((row) => ({ ...row }));
const counts = () => Object.fromEntries(sql.prepare('SELECT name, SUM(total) AS total FROM crm_daily_counts GROUP BY name').all().map((row) => [row.name, row.total]));
const held = () => Object.fromEntries(sql.prepare('SELECT name, SUM(total) AS total FROM mail_held_counts GROUP BY name').all().map((row) => [row.name, row.total]));
const answers = { name: 'Test Lead', email: 'lead@example.com', phone: '', country: 'IE', visaType: 'Stamp 1G', permissionEnd: '2027-09-01',
  graduationDate: '2026-11-01', targetRole: 'Data Analyst', blocker: 'no_replies', consent: true, marketingOptIn: false, elapsedMs: 40000 };
const cvLead = { name: 'CV Person', email: 'cv@example.com', country: 'IE', consent: true, score: 62, elapsedMs: 40000,
  fixes: ['Add your LinkedIn profile link.', 'Give start and end dates for every job and course.'] };
const FORMS = ['message', 'session-request', 'fit-check', 'cv-check', 'intro-call', 'session'];
const alertsOn = { enabled: true, recipients: [], forms: Object.fromEntries(FORMS.map((form) => [form, true])), suspect: true, dailyCap: 80 };
const bookingDefaults = { days: [1, 2, 3, 4, 5], start: '10:00', end: '18:00', minutes: 30, buffer: 0, noticeHours: 2, bookableDays: 14,
  blocked: [], dailyCap: 24, calendar: true, reminders: true, busy: true };

// Settings start from the defaults; only owners see or change them.
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true }, headers: owner });
const view = await call('/api/staff/crm/settings', { headers: owner });
assert.deepEqual(view.settings.alerts, { ...alertsOn, dailyCap: 40 });
assert.deepEqual(view.settings.booking, bookingDefaults);
assert.deepEqual(view.settings.tasks, { assignMail: false }, 'what is due comes in the morning email (team work, 24 Dec 2026)');
assert.deepEqual(view.settings.support, { hours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '10:00', end: '18:00' })), replyTime: 'within two working days' });
assert.deepEqual(view.settings.sheet, { enabled: false });
assert.deepEqual(view.owners, ['owner@example.com', 'akshay@example.com']);
assert.deepEqual(view.team.map((person) => person.email).sort(), ['akshay@example.com', 'bookings@example.com', 'mate@example.com', 'owner@example.com']);
assert.equal(view.bridge.connected, true);
assert.equal(view.bridge.lastSeen, null);
await call('/api/staff/crm/settings', { headers: mate }, 403);
await call('/api/staff/crm/settings', { headers: bookingStaff }, 403);
await put('alerts', alertsOn, mate, 403);
await put('alerts', alertsOn, bookingStaff, 403);
await refusedWith('/api/staff/crm/settings', { method: 'PUT', data: { key: 'colours', value: {} }, headers: owner }, 422, /listed setting/);
await put('alerts', alertsOn);
assert.equal(activity('Changed CRM settings: alerts').at(-1).actor, 'owner@example.com');
// QA 23 Dec 2026 G2: two owners with Settings open. The second save, made from the old copy, is refused, so the first one's work stays.
{
  assert.deepEqual(Object.keys(view.versions).sort(), Object.keys(view.settings).sort());
  assert.equal(view.versions.templates, '', 'never saved: an empty version');
  const akshay = as('akshay', 'akshay@example.com');
  const template = (name) => ({ id: name.toLowerCase(), name, channel: 'email', subject: 'Hello', body: 'Hi {first_name}' });
  const save = (names, version, headers = owner, status = 200) => call('/api/staff/crm/settings',
    { method: 'PUT', data: { key: 'templates', value: { items: names.map(template) }, version }, headers }, status);
  const names = async () => (await settings()).templates.items.map((item) => item.name);
  const first = await save(['One', 'Two'], '');
  assert.match(first.version, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal((await save(['Other'], '', akshay, 409)).error, 'Someone else changed this setting. Reload it to see their version.');
  const loaded = (await call('/api/staff/crm/settings', { headers: akshay })).versions.templates;
  assert.equal(loaded, first.version);
  await pause();
  await save(['One', 'Two', 'Three'], loaded);
  const logged = activity('Changed CRM settings: templates').length;
  await save(['One renamed', 'Two'], loaded, akshay, 409);
  assert.deepEqual(await names(), ['One', 'Two', 'Three'], 'the first owner\'s template is still there');
  assert.equal(activity('Changed CRM settings: templates').length, logged, 'a refused save is not logged');
  await save(['x'], 5, owner, 422);
  // Without a version it saves as before.
  await save(['Only'], undefined);
  assert.deepEqual(await names(), ['Only']);
  sql.exec("DELETE FROM crm_settings WHERE key = 'templates'");
}
console.log('Passed CRM settings defaults, owner-only access and saves from an old copy.');

// 1. Misspelled, throwaway and fake email addresses are refused with a message the person can act on, and only counted.
for (const [email, pattern] of [
  ['ana@gmial.com', /Did you mean ana@gmail\.com\?/], ['ana@mailinator.com', /throwaway/], ['ana@inbox.yopmail.com', /throwaway/],
  ['ana@no-such-place.ie', /can not receive email/], ['ana@null-mx.ie', /can not receive email/], ['ana@empty.ie', /can not receive email/],
]) {
  await refusedWith('/api/contact', { method: 'POST', data: { email, message: 'Please call me back about the CV rewrite service.', formStarted: stamp() } },
    422, pattern);
}
assert.deepEqual(counts(), { typo_email: 1, disposable_email: 2, fake_email: 3 });
// A domain without MX but with its own address takes email; a failed or broken look-up never blocks a real person.
for (const email of ['ana@a-only.ie', 'ana@broken.ie', 'ana@servfail.ie']) assert.equal(message(await contact({ email })).spam, 'clean');
// Big mailbox providers skip the look-up, and each domain is looked up once.
dnsAsked.length = 0;
await contact({ email: 'ana.murphy@gmail.com' });
await contact({ email: 'one@firm.ie' });
await contact({ email: 'two@firm.ie' });
assert.deepEqual(dnsAsked, ['firm.ie MX']);
// The same checks run on the fit check, the CV check and the booking page.
await refusedWith('/api/fit-check', { method: 'POST', data: { ...answers, email: 'lead@hotmial.com' } }, 422, /lead@hotmail\.com/);
await refusedWith('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, email: 'cv@10minutemail.com' } }, 422, /throwaway/);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM public_enquiries WHERE reply_email LIKE 'ana@%' AND reply_email NOT IN ('ana@a-only.ie', 'ana@broken.ie', 'ana@servfail.ie')").get().n, 0);
console.log('Passed misspelled, throwaway and no-mail-server addresses, DNS failures and the look-up cache.');

// 2. Bots fill the hidden field: they get a normal answer, nothing is saved and the day's bot count goes up.
await call('/api/contact', { method: 'POST', data: { email: 'bot1@example.com', message: 'Buy now buy now buy now', website: 'https://spam.example' } }, 201);
await call('/api/book', { method: 'POST', data: { name: 'Bot', email: 'bot2@example.com', message: 'Buy now buy now buy now', website: 'x' } }, 201);
assert.deepEqual(await call('/api/fit-check', { method: 'POST', data: { ...answers, email: 'bot3@example.com', website: 'x' } }, 201), { saved: true, leadId: null });
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, email: 'bot4@example.com', website: 'x' } }, 201);
await call('/api/intro-call', { method: 'POST', data: { name: 'Bot', email: 'bot5@example.com', startsAt: 'x', consent: true, website: 'x' } }, 201);
assert.equal(counts().bot, 5);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM public_enquiries WHERE reply_email LIKE 'bot%'").get().n, 0);
console.log('Passed the hidden bot field on every form.');

// 3. Every saved form gets one result with its reasons: clean, suspect (possible spam) or spam.
const screened = async (fields) => {
  const row = message(await contact(fields));
  return [row.spam, row.reasons];
};
assert.deepEqual(await screened({}), ['clean', null]);
assert.deepEqual(await screened({ formStarted: undefined }), ['suspect', 'sent without opening the form']);
assert.deepEqual(await screened({ formStarted: undefined, elapsedMs: 1500 }), ['spam', 'sent within 2 seconds of opening the form']);
assert.deepEqual(await screened({ formStarted: undefined, elapsedMs: 3000 }), ['suspect', 'sent within 4 seconds of opening the form']);
assert.deepEqual(await screened({ formStarted: undefined, elapsedMs: 9000 }), ['clean', null]);
assert.deepEqual(await screened({ formStarted: stamp(1000) }), ['spam', 'sent within 2 seconds of opening the form']);
// A forged page time does not count; the browser's own count is used instead.
assert.deepEqual(await screened({ formStarted: '1700000000000.' + 'a'.repeat(32) }), ['suspect', 'sent without opening the form']);
assert.deepEqual(await screened({ formStarted: '1700000000000.' + 'a'.repeat(32), elapsedMs: 20000 }), ['clean', null]);
// The contact and session request pages carry a fresh signed time: sending at once is a bot.
for (const page of ['/contact', '/book']) {
  const response = await request(page);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const html = await response.text();
  assert.match(html, /name="formStarted" value="\d{13}\.[0-9a-f]{32}"/);
  if (page === '/contact') {
    const fresh = /name="formStarted" value="([^"]+)"/.exec(html)[1];
    assert.deepEqual(await screened({ formStarted: fresh }), ['spam', 'sent within 2 seconds of opening the form']);
  }
}
assert.deepEqual(await screened({ message: 'My CV is online at https://cv.example/ana, could you have a look please?' }), ['clean', 'a link']);
assert.deepEqual(await screened({ message: 'See https://one.example, https://two.example and www.three.example for my work samples.' }), ['suspect', '3 links']);
assert.deepEqual(await screened({ message: 'Short link to my CV: bit.ly/ana-cv thanks a lot for the help' }), ['suspect', 'a shortened link']);
assert.deepEqual(await screened({ message: 'We offer SEO services, backlinks, casino traffic and crypto signals for your business.' }),
  ['spam', 'spam words (SEO offer, casino, crypto)']);
assert.deepEqual(await screened({ name: 'Visit cheap-pills.xyz' }), ['suspect', 'a link in the name']);
const repeated = 'I graduated in Dublin last year and need help with my job search in data.';
assert.deepEqual(await screened({ message: repeated }), ['clean', null]);
assert.deepEqual(await screened({ message: repeated }), ['suspect', 'the same text was sent in the last day']);
assert.deepEqual(await screened({ formStarted: undefined, elapsedMs: 500, message: 'Earn money from home with crypto, click here: https://x.example' }),
  ['spam', 'sent within 2 seconds of opening the form; a link; spam words (crypto, earnings promise, mass mail)']);
// Names, languages and scripts are never part of the check.
assert.deepEqual(await screened({ name: 'Siobhán Ní Bhriain', message: 'Dia duit! Ba mhaith liom cabhair le mo CV. 我想找工作。 मुझे नौकरी चाहिए।' }), ['clean', null]);
console.log('Passed timing, signed page time, links, spam words, repeated text and the clean result for every language.');

// 4. Where the person came from: campaign tags first, then the referring site.
const sourceOf = async (fields) => {
  const row = message(await contact(fields));
  return [row.source, row.detail];
};
assert.deepEqual(await sourceOf({ utmSource: 'LinkedIn', utmMedium: 'social', utmCampaign: 'winter', referrer: 'l.facebook.com', landingPage: '/services?utm_source=linkedin' }),
  ['linkedin', 'LinkedIn / social / winter · from facebook.com · landing /services']);
assert.deepEqual(await sourceOf({ referrer: 'www.google.ie' }), ['search', 'from google.ie']);
assert.deepEqual(await sourceOf({ referrer: 't.co' }), ['x', 'from t.co']);
assert.deepEqual(await sourceOf({ referrer: 'm.instagram.com' }), ['instagram', 'from instagram.com']);
assert.deepEqual(await sourceOf({ utmSource: 'YouTube' }), ['youtube', 'YouTube']);
assert.deepEqual(await sourceOf({ utmSource: 'whatsapp' }), ['whatsapp', 'whatsapp']);
assert.deepEqual(await sourceOf({ utmMedium: 'newsletter' }), ['email', 'newsletter']);
assert.deepEqual(await sourceOf({ utmSource: 'google', utmMedium: 'cpc' }), ['ads', 'google / cpc']);
assert.deepEqual(await sourceOf({ referrer: 'news.example.org' }), ['referral', 'from news.example.org']);
assert.deepEqual(await sourceOf({ referrer: 'www.gradharbour.com', landingPage: '/faq' }), ['direct', 'from gradharbour.com · landing /faq']);
assert.deepEqual(await sourceOf({ referrer: '<script>', landingPage: 'javascript:alert(1)' }), ['direct', null]);
// Every tag pair the Growth link builder makes (UTM in dist/staff-crm.js) is counted under the channel it was built for.
const builder = (await readFile(new URL('../dist/staff-crm.js', import.meta.url), 'utf8')).match(/const UTM = (\{[^;]+\});/)[1];
const builderTags = Function('return ' + builder)();
assert.deepEqual(Object.keys(builderTags), ['linkedin', 'facebook', 'instagram', 'youtube', 'x', 'whatsapp', 'email']);
for (const [channel, [utmSource, utmMedium]] of Object.entries(builderTags)) {
  assert.equal((await sourceOf({ utmSource, utmMedium, utmCampaign: 'seans-eire-push' }))[0], channel, 'link builder ' + channel);
}
assert.deepEqual(await sourceOf({}), ['direct', null]);
await call('/api/fit-check', { method: 'POST', data: { ...answers, email: 'fit.source@example.com', utmSource: 'facebook', utmMedium: 'paid_social' } }, 201);
assert.deepEqual([message('fit.source@example.com').source, message('fit.source@example.com').detail], ['facebook', 'facebook / paid_social']);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, email: 'cv.source@example.com', referrer: 'www.reddit.com', landingPage: '/cv-checker' } }, 201);
assert.deepEqual([message('cv.source@example.com').source, message('cv.source@example.com').detail], ['reddit', 'from reddit.com · landing /cv-checker']);
await call('/api/book', { method: 'POST', data: { name: 'Source Person', email: 'session.source@example.com', availability: 'Weekday mornings',
  message: 'I would like a one to one session about my applications.', elapsedMs: 30000, utmSource: 'instagram', utmMedium: 'social' } }, 201);
assert.deepEqual([message('session.source@example.com').source, message('session.source@example.com').detail], ['instagram', 'instagram / social']);
// Someone who comes back directly keeps the channel of their latest earlier form (last non-direct click, as in Google
// Analytics); a new channel tag wins; spam never lends its channel.
const returning = await contact({ utmSource: 'instagram' });
await contact({ email: returning, referrer: 'www.gradharbour.com' });
assert.deepEqual([message(returning).source, message(returning).detail], ['instagram', 'from gradharbour.com · came back directly; channel of their earlier form']);
await contact({ email: returning, utmSource: 'youtube' });
assert.equal(message(returning).source, 'youtube');
assert.equal(message(await contact({})).source, 'direct');
console.log('Passed lead sources from campaign tags and referring sites, and the channel kept by people who come back directly.');

// 5. New form alerts: on and off, per form, possible spam, the daily limit and who gets them. Spam never alerts.
clearJobs();
const alerts = (email) => jobs(`topic = 'form-alert' AND dedupe LIKE 'form-alert:%' AND ref_id = '${message(email).id}'`).length;
assert.equal(alerts(await contact({ name: 'Ana Murphy' })), 1);
const spamAlert = await contact({ formStarted: undefined, elapsedMs: 50 });
assert.equal(message(spamAlert).spam, 'spam');
assert.equal(alerts(spamAlert), 0);
const suspectAlert = await contact({ formStarted: undefined });
assert.equal(message(suspectAlert).spam, 'suspect');
assert.equal(alerts(suspectAlert), 1);
await put('alerts', { ...alertsOn, suspect: false });
assert.equal(alerts(await contact({ formStarted: undefined })), 0);
await put('alerts', { ...alertsOn, forms: { ...alertsOn.forms, message: false } });
assert.equal(alerts(await contact()), 0);
await call('/api/fit-check', { method: 'POST', data: { ...answers, email: 'fit.alert@example.com', name: 'Fit Alert' } }, 201);
assert.equal(alerts('fit.alert@example.com'), 1);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, email: 'cv.alert@example.com' } }, 201);
assert.equal(alerts('cv.alert@example.com'), 1);
await call('/api/book', { method: 'POST', data: { name: 'Sam Byrne', email: 'session.alert@example.com', availability: 'Weekday mornings',
  message: 'I would like a one to one session about interviews.', elapsedMs: 30000 } }, 201);
assert.equal(alerts('session.alert@example.com'), 1);
await put('alerts', { ...alertsOn, enabled: false });
assert.equal(alerts(await contact()), 0);
clearJobs();
await put('alerts', { ...alertsOn, dailyCap: 2 });
assert.deepEqual([await contact(), await contact(), await contact()].map(alerts), [1, 1, 0]);
// Without the bridge there is no way to send an alert, so none is queued.
await put('alerts', alertsOn);
delete env.GRADHARBOUR_BRIDGE_KEY;
const offline = await contact();
env.GRADHARBOUR_BRIDGE_KEY = BRIDGE_KEY;
assert.equal(alerts(offline), 0);
for (const [value, pattern] of [
  [{ ...alertsOn, recipients: ['stranger@example.com'] }, /only to owners and team members/],
  [{ ...alertsOn, recipients: ['not an email'] }, /only to owners and team members/],
  [{ ...alertsOn, recipients: Array.from({ length: 11 }, (_, i) => 'p' + i + '@example.com') }, /up to 10 people/],
  [{ ...alertsOn, recipients: 'owner@example.com' }, /up to 10 people/],
  [{ ...alertsOn, dailyCap: 0 }, /Daily alert limit must be a whole number from 1 to 80/],
  [{ ...alertsOn, dailyCap: 2.5 }, /Daily alert limit must be a whole number from 1 to 80/],
  [{ ...alertsOn, enabled: 'yes' }, /Alerts must be on or off/],
  [{ ...alertsOn, forms: { ...alertsOn.forms, 'fit-check': 'no' } }, /Fit check alerts must be on or off/],
  [[], /settings as an object/],
]) {
  await refusedWith('/api/staff/crm/settings', { method: 'PUT', data: { key: 'alerts', value }, headers: owner }, 422, pattern);
}
const chosen = await put('alerts', { ...alertsOn, recipients: ['AKSHAY@example.com', 'mate@example.com', 'akshay@example.com'] });
assert.deepEqual(chosen.value.recipients, ['akshay@example.com', 'mate@example.com']);
console.log('Passed alert switches, per-form and possible-spam alerts, the daily limit and alert recipients.');

// 6. The Gmail bridge: its key, the alert email it is given, and each job's lease, retry and limits.
delete env.GRADHARBOUR_BRIDGE_KEY;
await bridge('claim', {}, 404);
env.GRADHARBOUR_BRIDGE_KEY = BRIDGE_KEY;
await bridge('claim', {}, 401, 'x'.repeat(40));
await bridge('claim', {}, 401, BRIDGE_KEY.slice(1));
await call('/api/bridge/claim', { method: 'POST', data: {}, from: null }, 401);
await call('/api/bridge/claim', { from: null, headers: { Authorization: 'Bearer ' + BRIDGE_KEY } }, 405);
await bridge('nothing', {}, 404);
clearJobs();
const alerted = await contact({ name: 'Ana Murphy', utmSource: 'linkedin', message: 'Hello, can you help me with a CV for data analyst roles in Dublin?' });
const checkFirst = await contact({ name: 'Possible Spam', formStarted: undefined });
let claim = await bridge('claim', { quota: 100, calendar: true, version: 1 });
assert.match(claim.lease, /^[0-9a-f-]{36}$/);
assert.equal(claim.sheet, false);
const alertMail = claim.jobs.find((job) => job.text.includes('Reference: ' + message(alerted).id));
assert.equal(alertMail.kind, 'mail');
assert.equal(alertMail.topic, 'form-alert');
assert.deepEqual(alertMail.to, ['akshay@example.com', 'mate@example.com']);
assert.equal(alertMail.replyTo, alerted);
assert.equal(alertMail.subject, 'New contact message: Ana Murphy');
assert(alertMail.text.includes('Hello, can you help me with a CV for data analyst roles in Dublin?'));
assert(alertMail.text.includes('Came from: LinkedIn (linkedin)'));
assert(alertMail.text.includes('Open in Operations: https://gradharbour.com/staff#messages'));
const checkMail = claim.jobs.find((job) => job.text.includes('Reference: ' + message(checkFirst).id));
assert.equal(checkMail.subject, '[Check] New contact message: Possible Spam');
assert(checkMail.text.includes('Spam check: possible spam (sent without opening the form)'));
const watched = claim.watch.map((item) => item.email);
assert(watched.includes(alerted) && watched.includes(checkFirst));
assert.deepEqual(await bridge('done', { id: alertMail.id, lease: claim.lease, ok: true }), { saved: true });
await bridge('done', { id: alertMail.id, lease: claim.lease, ok: true }, 409);
await bridge('done', { id: checkMail.id, lease: 'another-lease', ok: true }, 409);
assert.deepEqual(await bridge('done', { id: checkMail.id, lease: claim.lease, ok: false, error: 'Gmail said: try later\nsecond line' }), { saved: true, retry: true });
const retried = jobs(`id = '${checkMail.id}'`)[0];
assert.equal(retried.error, 'Gmail said: try later second line');
assert.equal(retried.doneAt, null);
assert(Date.parse(retried.notBefore) > Date.now() + 4 * 60000);
assert.deepEqual((await bridge('claim', { quota: 100, calendar: true })).jobs, []);
const settingsView = await call('/api/staff/crm/settings', { headers: owner });
assert.deepEqual(settingsView.problems.map(({ what, error, retrying }) => ({ what, error, retrying })),
  [{ what: 'New form alert', error: 'Gmail said: try later second line', retrying: true }]);
const seen = settingsView.bridge;
assert.equal(seen.quota, 100);
assert.equal(seen.calendar, true);
assert.match(seen.lastSeen, /^\d{4}-\d{2}-\d{2}T/);
// The alert goes to the owners when no one is chosen, and only to people still on the team.
await put('alerts', alertsOn);
clearJobs();
const ownersOnly = await contact({ name: 'Owners Only' });
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => job.to).sort(), [['owner@example.com', 'akshay@example.com'], [ownersOnly]]);
// Near Gmail's daily limit, alerts are skipped (people's own emails go first); old and failing jobs stop.
// The customer's own "we have your message" receipt still goes.
clearJobs();
const lowQuota = await contact();
assert.deepEqual((await bridge('claim', { quota: 10, calendar: true })).jobs.map((job) => job.to), [[lowQuota]]);
assert.equal(jobs("dedupe LIKE 'form-alert:%'")[0].error, 'Skipped: the Gmail daily limit was nearly reached');
assert.equal(jobs("dedupe LIKE 'form-receipt:%'")[0].error, null);
clearJobs();
await contact();
sql.exec("UPDATE crm_jobs SET not_before = '2020-01-01T00:00:00.000Z', created_at = '2020-01-01T00:00:00.000Z'");
assert.deepEqual((await bridge('claim', { quota: 100, calendar: true })).jobs, []);
assert.equal(jobs()[0].error, 'Not sent within 2 days');
clearJobs();
await contact();
sql.exec('UPDATE crm_jobs SET attempts = 5');
assert.deepEqual((await bridge('claim', { quota: 100, calendar: true })).jobs, []);
assert.equal(jobs()[0].error, 'Stopped after 5 tries');
// At most six emails per claim, and never more than the quota allows.
clearJobs();
for (let i = 0; i < 8; i++) await contact();
assert.equal((await bridge('claim', { quota: 100, calendar: true })).jobs.length, 6);
// Each contact queues two emails: the team alert and the customer's receipt.
assert.equal(jobs('done_at IS NULL AND lease_id IS NULL').length, 10);
// QA 17 Dec 2026 (G11): a customer's weekly update waiting for the company Gmail is not held behind a stream of team email.
// Up to two of the six places are kept for customer emails while that many wait; the team email takes the rest.
sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run('weekly-wait', 'weekly.wait@example.com', new Date().toISOString());
sql.prepare("INSERT INTO service_mail (id, candidate_id, kind, next_at, payload_json) VALUES ('weekly-weekly-wait', 'weekly-wait', 'weekly', ?, '{}')").run(new Date(Date.now() - 60000).toISOString());
const busyClaim = (await bridge('claim', { quota: 100, calendar: true })).jobs;
assert.equal(busyClaim.length, 6, '5 team emails and the waiting weekly update');
assert.deepEqual(busyClaim.filter((job) => job.topic === 'weekly-update').map((job) => job.to), [['weekly.wait@example.com']]);
sql.exec("DELETE FROM service_mail WHERE id = 'weekly-weekly-wait'");
sql.exec("DELETE FROM candidates WHERE id = 'weekly-wait'");
// Alert subjects name the form as it reads mid-sentence: "fit check" and "session request" in lower case, "CV check" as written.
clearJobs();
await call('/api/fit-check', { method: 'POST', data: { ...answers, email: 'fit.subject@example.com', name: 'Fiona Walsh' } }, 201);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, email: 'cv.subject@example.com', name: 'Cara Byrne' } }, 201);
await call('/api/book', { method: 'POST', data: { name: 'Sean Doyle', email: 'session.subject@example.com', availability: 'Friday afternoons',
  message: 'Could we talk about interview practice for analyst roles?', elapsedMs: 30000 } }, 201);
const subjects = (await bridge('claim', { quota: 100, calendar: true })).jobs.map((job) => job.to.join() + ' | ' + job.subject).sort();
assert.deepEqual(subjects, [
  'cv.subject@example.com | Your GradHarbour CV check results',
  'fit.subject@example.com | Your GradHarbour fit check',
  'owner@example.com,akshay@example.com | New CV check: Cara Byrne',
  'owner@example.com,akshay@example.com | New fit check: Fiona Walsh',
  'owner@example.com,akshay@example.com | New session request: Sean Doyle',
  'session.subject@example.com | We received your GradHarbour session request']);
clearJobs();
// One enquiry, one customer receipt and one team alert per contact message, however often the browser retries the post,
// and also when two copies arrive at the same moment.
const retryData = { email: 'retry.person@example.com', name: 'Rita Kelly', formStarted: stamp(), requestId: 'c'.repeat(32),
  message: 'Hello, could you help me with my CV for marketing roles in Cork?' };
await call('/api/contact', { method: 'POST', data: retryData }, 201);
await call('/api/contact', { method: 'POST', data: retryData }, 201);
const pairData = { ...retryData, email: 'pair.person@example.com', requestId: 'e'.repeat(32) };
await Promise.all([call('/api/contact', { method: 'POST', data: pairData }, 201), call('/api/contact', { method: 'POST', data: pairData }, 201)]);
for (const email of ['retry.person@example.com', 'pair.person@example.com']) {
  const rows = sql.prepare('SELECT id FROM public_enquiries WHERE reply_email = ?').all(email);
  assert.equal(rows.length, 1, email);
  assert.equal(jobs(`ref_id = '${rows[0].id}' AND dedupe LIKE 'form-receipt:%'`).length, 1, email);
  assert.equal(jobs(`ref_id = '${rows[0].id}' AND dedupe LIKE 'form-alert:%'`).length, 1, email);
}
// The receipt goes to the customer, replies reach the company inbox, and it names the request.
const refundAsk = await contact({ name: 'Ruth Daly', service: 'refund' });
const spamReceipt = await contact({ formStarted: undefined, elapsedMs: 50 });
assert.equal(jobs(`ref_id = '${message(spamReceipt).id}'`).length, 0);
claim = await bridge('claim', { quota: 100, calendar: true });
const receiptTo = (email) => claim.jobs.find((job) => job.to.length === 1 && job.to[0] === email);
const rita = receiptTo('retry.person@example.com');
assert.equal(rita.subject, 'We received your GradHarbour enquiry');
assert.equal(rita.replyTo, 'gradharbour@example.com');
assert(rita.text.startsWith('Hi Rita,\n'));
assert(rita.text.includes('We will reply by email within two working days.'));
assert(rita.text.endsWith('Request reference: ' + message('retry.person@example.com').id.slice(0, 8).toUpperCase()));
assert(receiptTo(refundAsk).text.includes('replies within 5 working days'));
assert.equal(claim.jobs.filter((job) => job.to.includes(spamReceipt)).length, 0);
// A receipt is not sent when the enquiry's address no longer matches the one it was queued for.
clearJobs();
const moved = await contact();
sql.prepare('UPDATE public_enquiries SET reply_email = ? WHERE id = ?').run('someone.else@example.com', message(moved).id);
claim = await bridge('claim', { quota: 100, calendar: true });
assert.equal(claim.jobs.filter((job) => job.to.length === 1 && job.to[0] !== 'owner@example.com').length, 0);
// Without the bridge, booking mail sends the receipt: one per enquiry, at most 30 a day, and a held receipt is counted.
clearJobs();
delete env.GRADHARBOUR_BRIDGE_KEY;
env.GRADHARBOUR_BOOKING_MAIL_KEY = 'm'.repeat(32);
const viaBookingMail = { ...retryData, email: 'booking.mail@example.com', requestId: 'f'.repeat(32) };
await call('/api/contact', { method: 'POST', data: viaBookingMail }, 201);
await call('/api/contact', { method: 'POST', data: viaBookingMail }, 201);
const contactReceipts = () => sql.prepare("SELECT COUNT(*) AS n FROM booking_mail WHERE enquiry_kind = 'contact'").get().n;
assert.equal(contactReceipts(), 1);
const today = new Date().toISOString();
const fillEnquiry = sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES (?, 'filler@example.com', 'Filler message for the daily limit.', ?)");
const fillDay = sql.prepare("INSERT INTO booking_mail (id, enquiry_id, kind, created_at, enquiry_kind) VALUES (?, ?, 'customer', ?, 'contact')");
for (let i = 0; i < 29; i++) {
  const id = crypto.randomUUID();
  fillEnquiry.run(id, today);
  fillDay.run(crypto.randomUUID(), id, today);
}
const heldBefore = held().receipt_capped || 0;
await contact();
assert.equal(contactReceipts(), 30);
assert.equal(held().receipt_capped, heldBefore + 1);
assert.equal((await call('/api/staff/contact', { headers: owner })).held.receipt_capped, heldBefore + 1);
assert.equal(jobs().length, 0);
sql.exec("DELETE FROM booking_mail WHERE enquiry_kind = 'contact'");
sql.exec("DELETE FROM public_enquiries WHERE reply_email = 'filler@example.com'");
delete env.GRADHARBOUR_BOOKING_MAIL_KEY;
env.GRADHARBOUR_BRIDGE_KEY = BRIDGE_KEY;
// An alert held back by the daily alert limit is counted for Operations too.
await put('alerts', { ...alertsOn, dailyCap: 1 });
const alertHeldBefore = held().alert_capped || 0;
await contact();
await contact();
assert.equal(held().alert_capped, alertHeldBefore + 1);
await put('alerts', alertsOn);
clearJobs();
console.log('Passed the bridge key, alert emails, job leases, retries and Gmail limits.');
console.log('Passed one receipt and one alert per enquiry on retries, receipt text and address checks, and held-mail counts.');

// 7. Booking hours from Settings: call length, a break between calls, days, blocked dates and calendar busy times.
const slotDays = async () => (await call('/api/intro-call/slots')).days;
let days = await slotDays();
assert.equal(days.length, 14);
const lastDay = days.at(-1).date;
const times = (list) => list.find((day) => day.date === lastDay).slots.map((slot) => slot.time);
assert.equal(times(days).length, 16);
await put('booking', { ...bookingDefaults, minutes: 45, buffer: 15 });
days = await slotDays();
assert.deepEqual(times(days), ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00']);
assert.equal((await call('/api/intro-call/slots')).durationMin, 45);
const noon = days.at(-1).slots.find((slot) => slot.time === '12:00').startsAt;
assert.deepEqual(await bridge('busy', { busy: [{ start: plus(noon, 50), end: plus(noon, 60) }, { start: 'soon', end: 'later' },
  { start: plus(noon, 60), end: plus(noon, 30) }, { start: '2020-01-01T10:00:00.000Z', end: '2020-01-01T11:00:00.000Z' },
  { start: '2099-01-01T10:00:00.000Z', end: '2099-01-01T11:00:00.000Z' }] }), { saved: true, busy: 1 });
// 12:50 to 13:00 is busy; with a 15-minute break neither the 12:00 nor the 13:00 call fits.
assert.deepEqual(times(await slotDays()), ['10:00', '11:00', '14:00', '15:00', '16:00', '17:00']);
await put('booking', bookingDefaults);
let open = times(await slotDays());
assert(!open.includes('12:30') && open.includes('12:00') && open.includes('13:00'));
await put('booking', { ...bookingDefaults, busy: false });
assert(times(await slotDays()).includes('12:30'));
await put('booking', bookingDefaults);
assert.deepEqual(await bridge('busy', { busy: [] }), { saved: true, busy: 0 });
await bridge('busy', { busy: 'none' }, 422);
await put('booking', { ...bookingDefaults, days: [1, 3], blocked: [lastDay] });
const narrow = await call('/api/intro-call/slots');
assert.equal(narrow.hours, 'Monday and Wednesday, 10:00 to 18:00 Irish time');
assert(narrow.days.every((day) => [1, 3].includes(new Date(day.date + 'T12:00:00Z').getUTCDay())));
assert(!narrow.days.some((day) => day.date === lastDay));
for (const [change, pattern] of [
  [{ buffer: 7 }, /break of 0, 5, 10, 15 or 30 minutes/], [{ minutes: 25 }, /call length of 15, 20, 30, 45 or 60 minutes/],
  [{ start: '05:00' }, /between 06:00 and 22:00/], [{ start: '17:45' }, /long enough for at least one call/],
  // QA 17 Dec H14: an end before the start says so, not "the day must be long enough".
  [{ start: '18:00', end: '10:00' }, /^The last call must end after the first call starts\.$/], [{ start: '12:00', end: '12:00' }, /must end after the first call starts/],
  [{ start: '9:30' }, /time like 09:30/], [{ days: [] }, /days people can book/], [{ days: [1, 1] }, /days people can book/],
  [{ days: [7] }, /days people can book/], [{ blocked: ['2027-02-30'] }, /Blocked date must be a real date/],
  [{ blocked: Array(121).fill('2027-01-04') }, /up to 120 blocked dates/], [{ noticeHours: 200 }, /Notice must be a whole number from 0 to 168/],
  [{ bookableDays: 0 }, /Bookable days must be a whole number from 1 to 60/], [{ calendar: 'yes' }, /Google Calendar events must be on or off/],
]) {
  await refusedWith('/api/staff/crm/settings', { method: 'PUT', data: { key: 'booking', value: { ...bookingDefaults, ...change } }, headers: owner }, 422, pattern);
}
await put('booking', bookingDefaults, mate, 403);
await put('booking', bookingDefaults);
// What the booking page promises (crmBookingPromise): a confirmation email only when something will send one, a Meet link
// only when the bridge reports Google Calendar and calendar events are on, and change emails only through the bridge.
const promised = async () => {
  const { confirmation, meet, changes } = await call('/api/intro-call/slots');
  return { confirmation, meet, changes };
};
const fullPromise = { confirmation: 'email', meet: true, changes: 'email' };
await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(await promised(), fullPromise);
await put('booking', { ...bookingDefaults, calendar: false });
assert.deepEqual(await promised(), { ...fullPromise, meet: false });
await put('booking', bookingDefaults);
await bridge('claim', { quota: 100, calendar: false });
assert.deepEqual(await promised(), { ...fullPromise, meet: false });
await bridge('claim', { quota: 100, calendar: true });
delete env.GRADHARBOUR_BRIDGE_KEY;
assert.deepEqual(await promised(), { confirmation: 'none', meet: false, changes: 'none' });
env.GRADHARBOUR_BOOKING_MAIL_KEY = 'm'.repeat(32);
assert.deepEqual(await promised(), { confirmation: 'email', meet: false, changes: 'none' });
delete env.GRADHARBOUR_BOOKING_MAIL_KEY;
env.GRADHARBOUR_BRIDGE_KEY = BRIDGE_KEY;
assert.deepEqual(await promised(), fullPromise);
console.log('Passed booking hours, call length, breaks between calls, blocked dates and calendar busy times.');

// 8. A booking: Google Calendar event with a Meet link, confirmation, reminder, and the guest's private move-or-cancel link.
const guestLead = await call('/api/fit-check', { method: 'POST', data: { ...answers, name: 'Guest Person', email: 'guest@example.com', phone: '+353 87 765 4321' } }, 201);
clearJobs();
const lastSlots = (await slotDays()).at(-1).slots.map((slot) => slot.startsAt);
const [slotA, slotB, slotC, slotD, slotE, slotF] = lastSlots;
const book = (fields, status = 201) => call('/api/intro-call', { method: 'POST',
  data: { name: 'Guest Person', email: 'guest@example.com', consent: true, elapsedMs: 30000, ...fields } }, status);
await refusedWith('/api/intro-call', { method: 'POST', data: { name: 'Guest Person', email: 'guest@example.com', consent: true, startsAt: slotA,
  phone: 'call me', elapsedMs: 30000 } }, 422, /valid phone number/);
const botsBefore = counts().bot;
await refusedWith('/api/intro-call', { method: 'POST', data: { name: 'Fast Bot', email: 'fast@example.com', consent: true, startsAt: slotA,
  elapsedMs: 500 } }, 422, /could not book this call online\. Please email gradharbour@example\.com/);
assert.equal(counts().bot, botsBefore + 1);
await refusedWith('/api/intro-call', { method: 'POST', data: { name: 'Typo Person', email: 'typo@gmail.con', consent: true, startsAt: slotA,
  elapsedMs: 30000 } }, 422, /typo@gmail\.com/);
assert.deepEqual(jobs(), []);
const booked = await book({ startsAt: slotA, leadId: guestLead.leadId, phone: '+353 87 765 4321', note: 'Keen to talk about data roles in Dublin.' });
assert.match(booked.manage, /^https:\/\/gradharbour\.com\/book-call\?manage=[0-9a-f-]{36}\.[0-9a-f]{32}$/);
const token = new URL(booked.manage).searchParams.get('manage');
assert(token.startsWith(booked.id + '.'));
assert.deepEqual([booked.confirmation, booked.meet, booked.changes], ['email', true, 'email']);
assert.equal(sql.prepare('SELECT status FROM funnel_leads WHERE id = ?').get(guestLead.leadId).status, 'call_booked');
assert.deepEqual(jobs().map((job) => job.topic).sort(), ['booking-confirmation', 'booking-reminder', 'calendar-create', 'form-alert']);
assert.equal(jobs("topic = 'booking-reminder'")[0].notBefore, new Date(Date.parse(slotA) - 86400000).toISOString());
// The calendar event comes first; the confirmation waits for it so it can carry the Meet link.
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => job.topic).sort(), ['calendar-create', 'form-alert']);
const create = claim.jobs.find((job) => job.topic === 'calendar-create');
assert.equal(create.kind, 'calendar');
assert.equal(create.callId, booked.id);
assert.equal(create.summary, 'GradHarbour intro call (Guest Person)');
assert.deepEqual([create.start, create.end, create.timeZone], [slotA, plus(slotA, 30), 'Europe/Dublin']);
assert.deepEqual(create.guest, { email: 'guest@example.com', name: 'Guest Person' });
assert(create.description.includes('Move or cancel: ' + booked.manage));
assert.equal(claim.jobs.find((job) => job.topic === 'form-alert').subject, 'New intro call: Guest Person');
await bridge('done', { id: create.id, lease: claim.lease, ok: true, eventId: 'evt_guest_123', meetUrl: 'https://meet.google.com/abc-defg-hij' });
for (const job of claim.jobs.filter((item) => item !== create)) await bridge('done', { id: job.id, lease: claim.lease, ok: true });
assert.deepEqual({ ...sql.prepare('SELECT meet_url AS meetUrl, calendar_event_id AS eventId FROM intro_calls WHERE id = ?').get(booked.id) },
  { meetUrl: 'https://meet.google.com/abc-defg-hij', eventId: 'evt_guest_123' });
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => job.topic), ['booking-confirmation']);
const confirmation = claim.jobs[0];
assert.equal(confirmation.subject, 'Your GradHarbour intro call is booked');
assert.deepEqual(confirmation.to, ['guest@example.com']);
assert.equal(confirmation.replyTo, 'gradharbour@example.com');
assert(confirmation.text.startsWith('Hi Guest,'));
assert(confirmation.text.includes('Where: Google Meet: https://meet.google.com/abc-defg-hij'));
assert(confirmation.text.includes('Need to move or cancel it? Use this private link: ' + booked.manage));
assert.equal(confirmation.ics, undefined);
await bridge('done', { id: confirmation.id, lease: claim.lease, ok: true });
// Messages shows the booking with its phone, WhatsApp link and Meet link.
const guestRows = (await call('/api/staff/contact?form=intro-call&q=guest%40example.com', { headers: owner })).enquiries;
assert.equal(guestRows.length, 1);
assert.equal(guestRows[0].phone, '+353 87 765 4321');
assert.equal(guestRows[0].whatsapp, 'https://wa.me/353877654321');
assert.equal(guestRows[0].callId, booked.id);
assert.equal(guestRows[0].form, 'intro-call');
assert(guestRows[0].details.fields.some(([label, value]) => label === 'Google Meet' && value === 'https://meet.google.com/abc-defg-hij'));
assert(guestRows[0].details.fields.some(([label, value]) => label === 'Phone' && value === '+353 87 765 4321'));
// The guest's link: the call and the times it can move to.
const managed = await call('/api/intro-call/manage?token=' + token);
assert.deepEqual({ status: managed.call.status, canChange: managed.call.canChange, meetUrl: managed.call.meetUrl, startsAt: managed.call.startsAt },
  { status: 'booked', canChange: true, meetUrl: 'https://meet.google.com/abc-defg-hij', startsAt: slotA });
assert.equal(managed.timeZone, 'Europe/Dublin');
assert.deepEqual([managed.confirmation, managed.meet, managed.changes], ['email', true, 'email']);
const movable = managed.days.flatMap((day) => day.slots).map((slot) => slot.startsAt);
assert(!movable.includes(slotA) && movable.includes(slotB));
await call('/api/intro-call/manage?token=nonsense', {}, 404);
await call('/api/intro-call/manage?token=' + token.slice(0, -1) + (token.endsWith('0') ? '1' : '0'), {}, 404);
await call('/api/intro-call/manage', {}, 404);
const change = (data, status = 200) => call('/api/intro-call/manage', { method: 'POST', data: { token, ...data } }, status);
await change({ action: 'move', startsAt: slotA }, 422);
await change({ action: 'move', startsAt: '2030-01-01T10:00:00.000Z' }, 422);
await change({ action: 'wait' }, 422);
await call('/api/intro-call/manage', { method: 'POST', data: { token: 'nonsense', action: 'cancel' } }, 404);
await call('/api/intro-call/manage', { method: 'POST', data: { token, action: 'cancel' }, from: 'https://evil.example' }, 403);
const other = await book({ startsAt: slotC, name: 'Other Person', email: 'other@example.com' });
await book({ startsAt: slotC, name: 'Late Person', email: 'late@example.com' }, 409);
assert.match((await book({ startsAt: slotD }, 409)).error, /Use the private link from your booking to move or cancel it, or contact us/);
// A retry after a lost response, and two copies at the same moment, get the same booking back with its private link.
const retryBooking = { startsAt: slotD, name: 'Retry Person', email: 'retry.booking@example.com', requestId: '3c'.repeat(16) };
const firstBooking = await book(retryBooking);
const again = await book(retryBooking);
assert.deepEqual([again.id, again.reference, again.manage, again.startsAt], [firstBooking.id, firstBooking.reference, firstBooking.manage, slotD]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM intro_calls WHERE email = 'retry.booking@example.com'").get().n, 1);
assert.equal(jobs(`topic = 'booking-confirmation' AND ref_id = '${firstBooking.id}'`).length, 1);
const pairBooking = { startsAt: slotE, name: 'Pair Person', email: 'pair.booking@example.com', requestId: '4d'.repeat(16) };
const [pairOne, pairTwo] = await Promise.all([book(pairBooking), book(pairBooking)]);
assert.equal(pairOne.id, pairTwo.id);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM intro_calls WHERE email = 'pair.booking@example.com'").get().n, 1);
// The reference only recovers the booking it made: another person's reference for this time is refused as taken.
await book({ ...pairBooking, email: 'someone.else@example.com', requestId: '5e'.repeat(16) }, 409);
await book({ ...retryBooking, requestId: 'not-a-reference' }, 422);
for (const id of [firstBooking.id, pairOne.id]) sql.prepare("UPDATE intro_calls SET status = 'cancelled' WHERE id = ?").run(id);
// "Most new bookings in 24 hours" counts the calls booked in the last 24 hours, whatever day they are for.
// QA 17 Dec 2026 (H6): a cancelled call does not count, so booking and cancelling cannot pause online booking for everyone,
// and while the cap is reached the slots list says so and offers no times.
const bookedLastDay = sql.prepare("SELECT COUNT(*) AS n FROM intro_calls WHERE created_at >= ? AND status <> 'cancelled'").get(new Date(Date.now() - 86400000).toISOString()).n;
await put('booking', { ...bookingDefaults, dailyCap: bookedLastDay + 1 });
assert.notEqual((await call('/api/intro-call/slots')).paused, true, 'cancelled calls leave room under the cap');
await put('booking', { ...bookingDefaults, dailyCap: bookedLastDay });
const pausedSlots = await call('/api/intro-call/slots');
assert.equal(pausedSlots.paused, true, 'the slots list says booking is paused');
assert.equal(pausedSlots.days.flatMap((day) => day.slots).length, 0, 'and offers no times');
await refusedWith('/api/intro-call', { method: 'POST', data: { name: 'Third Person', email: 'third@example.com', consent: true, startsAt: slotE,
  elapsedMs: 30000 } }, 429, /Online booking is paused for now/);
await put('booking', bookingDefaults);
assert.notEqual((await call('/api/intro-call/slots')).paused, true);
await change({ action: 'move', startsAt: slotC }, 409);
closeJobs('booking-reminder');
const movedCall = await change({ action: 'move', startsAt: slotB });
assert.equal(movedCall.startsAt, slotB);
assert.deepEqual({ ...sql.prepare('SELECT starts_at AS startsAt, moved_from AS movedFrom FROM intro_calls WHERE id = ?').get(booked.id) },
  { startsAt: slotB, movedFrom: slotA });
assert.deepEqual(jobs(`ref_id = '${booked.id}' AND done_at IS NULL`).map((job) => job.dedupe).sort(),
  ['booking-moved:' + booked.id + ':' + slotB, 'booking-reminder:' + booked.id + ':' + slotA, 'booking-reminder:' + booked.id + ':' + slotB,
    'calendar-move:' + booked.id + ':' + slotB].sort());
// The reminder for the old time is dropped when it comes up; the calendar event moves before the new-time email.
sql.prepare('UPDATE crm_jobs SET not_before = ? WHERE dedupe = ?').run(new Date(Date.now() - 3600000).toISOString(), 'booking-reminder:' + booked.id + ':' + slotA);
sql.prepare("UPDATE crm_jobs SET done_at = ?, result = 'closed by the check' WHERE ref_id = ? AND done_at IS NULL").run(new Date().toISOString(), other.id);
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => job.topic), ['calendar-move']);
assert.deepEqual([claim.jobs[0].eventId, claim.jobs[0].start, claim.jobs[0].end], ['evt_guest_123', slotB, plus(slotB, 30)]);
assert.equal(jobs(`dedupe = 'booking-reminder:${booked.id}:${slotA}'`)[0].result, 'Nothing to send: the call moved or has started');
await bridge('done', { id: claim.jobs[0].id, lease: claim.lease, ok: true, eventId: 'evt_guest_123' });
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => job.subject), ['Your GradHarbour intro call has a new time']);
await bridge('done', { id: claim.jobs[0].id, lease: claim.lease, ok: true });
// The guest cancels: the calendar event is cancelled first, then the guest gets a link to book again.
assert.deepEqual(await change({ action: 'cancel' }), { cancelled: true });
assert.deepEqual({ ...sql.prepare('SELECT status, cancelled_by AS cancelledBy FROM intro_calls WHERE id = ?').get(booked.id) },
  { status: 'cancelled', cancelledBy: 'guest' });
assert.equal(sql.prepare('SELECT status FROM funnel_leads WHERE id = ?').get(guestLead.leadId).status, 'contacted');
await change({ action: 'cancel' }, 409);
await change({ action: 'move', startsAt: slotE }, 409);
const afterCancel = await call('/api/intro-call/manage?token=' + token);
assert.equal(afterCancel.call.status, 'cancelled');
assert.equal(afterCancel.call.canChange, false);
assert.deepEqual(afterCancel.days, []);
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => [job.topic, job.eventId]), [['calendar-cancel', 'evt_guest_123']]);
await bridge('done', { id: claim.jobs[0].id, lease: claim.lease, ok: true });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM intro_calls WHERE calendar_event_id = 'evt_guest_123'").get().n, 0, 'taken out of the calendar: the call has no event any more');
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => job.subject), ['Your GradHarbour intro call is cancelled']);
assert(claim.jobs[0].text.includes('Book a new time any day: https://gradharbour.com/book-call'));
await bridge('done', { id: claim.jobs[0].id, lease: claim.lease, ok: true });
// Staff cancel a call from Operations: the same jobs. A call without a calendar event has nothing to cancel there.
await call('/api/staff/intro-calls/' + other.id, { method: 'PATCH', data: { status: 'cancelled' }, headers: owner });
assert.deepEqual(jobs(`ref_id = '${other.id}' AND done_at IS NULL`).map((job) => job.topic).sort(), ['booking-cancelled', 'calendar-cancel']);
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs, []);
assert.equal(jobs(`ref_id = '${other.id}' AND topic = 'calendar-cancel'`)[0].result, 'Nothing to send: there is no calendar event');
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => [job.subject, job.to[0]]), [['Your GradHarbour intro call is cancelled', 'other@example.com']]);
await bridge('done', { id: claim.jobs[0].id, lease: claim.lease, ok: true });
// A cancelled call puts its lead back to Contacted, unless the lead still has another booked call or staff already moved it on.
const staffLead = await call('/api/fit-check', { method: 'POST', data: { ...answers, name: 'Staff Cancel', email: 'staff-cancel@example.com' } }, 201);
const leadStatus = () => sql.prepare('SELECT status FROM funnel_leads WHERE id = ?').get(staffLead.leadId).status;
const leadCall = (id, days) => sql.prepare(`INSERT INTO intro_calls (id, lead_id, name, email, starts_at, created_at)
  VALUES (?, ?, 'Staff Cancel', 'staff-cancel@example.com', ?, ?)`).run(id, staffLead.leadId, new Date(Date.now() + days * 86400000).toISOString(), new Date().toISOString());
leadCall('lead-call-1', 20);
leadCall('lead-call-2', 21);
leadCall('lead-call-3', 22);
sql.prepare("UPDATE funnel_leads SET status = 'call_booked' WHERE id = ?").run(staffLead.leadId);
await call('/api/staff/intro-calls/lead-call-1', { method: 'PATCH', data: { status: 'cancelled' }, headers: owner });
assert.equal(leadStatus(), 'call_booked');
await call('/api/staff/intro-calls/lead-call-2', { method: 'PATCH', data: { status: 'cancelled' }, headers: owner });
assert.equal(leadStatus(), 'call_booked');
await call('/api/staff/intro-calls/lead-call-3', { method: 'PATCH', data: { status: 'cancelled' }, headers: owner });
assert.equal(leadStatus(), 'contacted');
leadCall('lead-call-4', 23);
sql.prepare("UPDATE funnel_leads SET status = 'converted' WHERE id = ?").run(staffLead.leadId);
await call('/api/staff/intro-calls/lead-call-4', { method: 'PATCH', data: { status: 'cancelled' }, headers: owner });
assert.equal(leadStatus(), 'converted');
// With Calendar off in the bridge, the confirmation carries its own calendar file that works in any mail app.
closeJobs();
const third = await book({ startsAt: slotD, name: 'Third Person', email: 'third@example.com' });
claim = await bridge('claim', { quota: 100, calendar: false });
assert.equal(jobs(`ref_id = '${third.id}' AND topic = 'calendar-create'`)[0].result, 'Google Calendar is off in the bridge');
const thirdMail = claim.jobs.find((job) => job.topic === 'booking-confirmation');
assert.equal(thirdMail.icsName, 'gradharbour-call.ics');
assert(thirdMail.ics.includes('\r\nDTSTART:' + slotD.replace(/[-:]/g, '').replace(/\.\d{3}/, '') + '\r\n'));
assert(thirdMail.ics.includes('\r\nUID:' + third.id + '@gradharbour.com\r\n'));
assert(thirdMail.ics.startsWith('BEGIN:VCALENDAR\r\n') && thirdMail.ics.endsWith('END:VCALENDAR\r\n'));
assert(thirdMail.ics.split('\r\n').every((line) => line.length <= 75));
assert(thirdMail.text.includes('Where: Online. We will email you the Google Meet link before the call.'));
// A confirmation waits at most 15 minutes for a calendar event that is not finished.
closeJobs();
const fourth = await book({ startsAt: slotE, name: 'Fourth Person', email: 'fourth@example.com' });
claim = await bridge('claim', { quota: 100, calendar: true });
assert(claim.jobs.some((job) => job.topic === 'calendar-create') && !claim.jobs.some((job) => job.topic === 'booking-confirmation'));
sql.prepare("UPDATE crm_jobs SET created_at = ? WHERE ref_id = ? AND topic = 'calendar-create'").run(new Date(Date.now() - 20 * 60000).toISOString(), fourth.id);
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs.map((job) => job.topic), ['booking-confirmation']);
assert.equal(typeof claim.jobs[0].ics, 'string');
// A time that is busy in the company calendar can not be booked.
await bridge('busy', { busy: [{ start: slotF, end: plus(slotF, 30) }] });
await refusedWith('/api/intro-call', { method: 'POST', data: { name: 'Busy Person', email: 'busy@example.com', consent: true, startsAt: slotF,
  elapsedMs: 30000 } }, 409, /just been taken/);
await bridge('busy', { busy: [] });
console.log('Passed bookings with Meet links, confirmations, reminders, move and cancel links, calendar files and busy times.');

// 9. Replies the team sends from the company Gmail mark the message Replied and link the Gmail thread.
closeJobs();
const replyA = await contact({ email: 'reply.a@example.com' });
const replyB = await contact({ email: 'reply.b@example.com' });
const replySpam = await contact({ email: 'reply.spam@example.com', formStarted: undefined, elapsedMs: 100 });
claim = await bridge('claim', { quota: 100, calendar: true });
const watching = claim.watch.map((item) => item.email);
assert(watching.includes(replyA) && watching.includes(replyB) && !watching.includes(replySpam));
assert.deepEqual(await bridge('replies', { replies: [
  { email: 'Reply.A@example.com', sentAt: new Date().toISOString(), threadId: '18c2f0a1b2c3d4e5' },
  { email: replyB, sentAt: new Date(Date.now() - 3600000).toISOString() },
  { email: replySpam, sentAt: new Date().toISOString() },
  { email: 'not an email', sentAt: new Date().toISOString() },
  { email: 'nobody@example.com', sentAt: 'yesterday' },
  { email: replyB, sentAt: new Date(Date.now() + 86400000).toISOString() },
] }), { updated: 1 });
assert.deepEqual([message(replyA).status, message(replyA).repliedBy, message(replyA).thread], ['replied', 'Gmail', '18c2f0a1b2c3d4e5']);
assert.equal(message(replyB).status, 'new');
assert.equal(message(replySpam).status, 'new');
assert.deepEqual(activity('Marked website message replied from Gmail').map(({ kind, actor, subject }) => ({ kind, actor, subject })),
  [{ kind: 'system', actor: 'gradharbour@example.com', subject: message(replyA).id }]);
assert(!(await bridge('claim', { quota: 100, calendar: true })).watch.some((item) => item.email === replyA));
assert.deepEqual(await bridge('replies', { replies: [] }), { updated: 0 });
await bridge('replies', { replies: 'none' }, 422);
await bridge('replies', { replies: Array(51).fill({ email: replyB, sentAt: new Date().toISOString() }) }, 422);
console.log('Passed Gmail reply sync: replied messages, the thread link and the system audit entry.');

// 10. Messages: date filter, spam view, form type, search, counts, paging, and Not spam.
const yesterday = dublinDay(-1);
const tomorrow = dublinDay(1);
const list = (query, headers = owner, status = 200) => call('/api/staff/contact' + query, { headers }, status);
const inbox = await list('');
assert(inbox.enquiries.every((row) => row.spamStatus !== 'spam'));
assert(inbox.spam > 0 && inbox.waiting > 0);
assert.deepEqual(Object.values(inbox.alsoWaiting).map(Number.isInteger), [true, true], 'the menu counts customers\' questions and WhatsApp too');
assert.deepEqual({ typo: inbox.blocked.typo_email, disposable: inbox.blocked.disposable_email, fake: inbox.blocked.fake_email, bot: inbox.blocked.bot },
  { typo: 3, disposable: 3, fake: 3, bot: counts().bot });
assert(inbox.enquiries.every((row) => row.details && 'sourceLabel' in row));
const onlySpam = await list('?spam=only');
assert(onlySpam.enquiries.length > 0 && onlySpam.enquiries.every((row) => row.spamStatus === 'spam'));
assert.equal(onlySpam.total, inbox.spam);
assert.equal((await list('?spam=all')).total, inbox.total + inbox.spam);
const fitRows = await list('?form=fit-check');
assert(fitRows.enquiries.length > 0 && fitRows.enquiries.every((row) => row.form === 'fit-check'));
// "N spam messages hidden" counts only the spam the other filters (form, status, search, dates) would show.
for (const query of ['?form=fit-check', '?form=message', '?status=replied', '?status=new&form=message', '?q=example.com']) {
  assert.equal((await list(query)).spam, (await list(query + '&spam=only')).total, query);
}
assert.equal((await list('?form=fit-check')).spam, 0);
assert((await list('?form=session-request')).enquiries.some((row) => row.email === 'session.alert@example.com'));
assert((await list('?form=cv-check')).enquiries.some((row) => row.email === 'cv.alert@example.com'));
const found = await list('?q=GUEST%40example.com');
assert(found.enquiries.length === 2 && found.enquiries.every((row) => row.email === 'guest@example.com'));
assert.equal((await list(`?from=${yesterday}&to=${tomorrow}`)).total, inbox.total);
const longAgo = await list('?from=2021-01-01&to=2021-01-31');
assert.deepEqual([longAgo.total, longAgo.enquiries.length, longAgo.spam, longAgo.blocked], [0, 0, 0, {}]);
assert.deepEqual([longAgo.from, longAgo.to], ['2021-01-01', '2021-01-31']);
for (const query of ['?from=2026-02-30', `?from=${tomorrow}&to=${yesterday}`, '?spam=maybe', '?form=letters', '?from=26-01-01', '?q=' + 'x'.repeat(101),
  '?status=lost', '?before=yesterday&after=x']) {
  await list(query, owner, 422);
}
assert(inbox.next, 'more than one page of messages');
const nextPage = await list(`?before=${encodeURIComponent(inbox.next.before)}&after=${inbox.next.after}`);
assert(nextPage.enquiries.length > 0 && !nextPage.enquiries.some((row) => inbox.enquiries.some((first) => first.id === row.id)));
const spamRow = onlySpam.enquiries[0];
const notSpam = await call('/api/staff/contact/' + spamRow.id + '/spam', { method: 'PATCH', data: { spam: false }, headers: bookingStaff });
assert.deepEqual(notSpam, { id: spamRow.id, spamStatus: 'clean', spamReasons: 'Marked not spam by bookings@example.com' });
assert.equal(activity('Marked website message as not spam').at(-1).subject, spamRow.id);
const notSpamCount = activity('Marked website message as not spam').length;
await call('/api/staff/contact/' + spamRow.id + '/spam', { method: 'PATCH', data: { spam: false }, headers: bookingStaff });
assert.equal(activity('Marked website message as not spam').length, notSpamCount, 'no audit entry when nothing changed');
await call('/api/staff/contact/' + spamRow.id + '/spam', { method: 'PATCH', data: { spam: 'no' }, headers: bookingStaff }, 422);
await call('/api/staff/contact/missing-message/spam', { method: 'PATCH', data: { spam: true }, headers: bookingStaff }, 404);
assert.equal((await call('/api/staff/contact/' + spamRow.id + '/spam', { method: 'PATCH', data: { spam: true }, headers: mate })).spamStatus, 'spam');
console.log('Passed the Messages date filter, spam view, form filter, search, counts, paging and Not spam.');

// 11. Tasks and projects: owners and admins manage everything, bookings teammates their own tasks, only owners delete.
const tasks = (query = '', headers = owner, status = 200) => call('/api/staff/tasks' + query, { headers }, status);
const project = await call('/api/staff/projects', { method: 'POST', data: { name: 'January intake', description: 'Graduates starting in January.',
  owner: 'akshay@example.com', dueOn: dublinDay(30) }, headers: owner }, 201);
await call('/api/staff/projects', { method: 'POST', data: { name: 'Mine' }, headers: bookingStaff }, 403);
for (const [data, pattern] of [[{ name: '' }, /Project name is required/], [{ name: 'X', status: 'later' }, /Active, Paused or Done/],
  [{ name: 'X', owner: 'stranger@example.com' }, /lead from the team/], [{ name: 'X', dueOn: '2027-02-30' }, /real date/]]) {
  await refusedWith('/api/staff/projects', { method: 'POST', data, headers: owner }, 422, pattern);
}
clearJobs();
await put('tasks', { assignMail: true }); // off as standard: what is due comes in the morning email
const guestMessage = message('guest@example.com').id;
const task = await call('/api/staff/tasks', { method: 'POST', data: { title: 'Call Guest back', projectId: project.id, assignee: 'mate@example.com',
  dueOn: yesterday, priority: 'high', checklist: [{ text: 'Read the fit check' }, { text: 'Book a call', done: true }], enquiryId: guestMessage,
  notes: 'Ask about the data roles.' }, headers: owner }, 201);
assert.deepEqual({ assignee: task.assignee, contactEmail: task.contactEmail, projectName: task.projectName, status: task.status, priority: task.priority,
  createdBy: task.createdBy, commentCount: task.commentCount },
{ assignee: 'mate@example.com', contactEmail: 'guest@example.com', projectName: 'January intake', status: 'todo', priority: 'high',
  createdBy: 'owner@example.com', commentCount: 0 });
assert.deepEqual(task.checklist, [{ text: 'Read the fit check', done: false }, { text: 'Book a call', done: true }]);
// A task that was saved when the tool had its old name is read with today's, and stays as it was saved.
sql.prepare("INSERT INTO staff_tasks (id, title, notes, status, priority, assignee_email, created_by, created_at, updated_at) VALUES ('old-name', 'Apply Desk: Kaseya needs a person (unreadable)', 'No Apply Desk run has arrived.', 'todo', 'high', 'owner@example.com', 'applydesk', ?1, ?1)").run(new Date().toISOString());
const oldName = (await tasks()).tasks.find((item) => item.id === 'old-name');
assert.deepEqual([oldName.title, oldName.notes], ['ApplyJet: Kaseya needs a person (unreadable)', 'No ApplyJet run has arrived.']);
assert.doesNotMatch(JSON.stringify(await call('/api/staff/work', { headers: owner })), /Apply Desk/);
assert.equal(sql.prepare("SELECT title FROM staff_tasks WHERE id = 'old-name'").get().title, 'Apply Desk: Kaseya needs a person (unreadable)');
sql.exec("DELETE FROM staff_tasks WHERE id = 'old-name'");
const forStaff = await call('/api/staff/tasks', { method: 'POST', data: { title: 'Reply to session requests', assignee: 'bookings@example.com',
  dueOn: dublinDay(3) }, headers: mate }, 201);
const own = await call('/api/staff/tasks', { method: 'POST', data: { title: 'Check the Spam view', assignee: 'owner@example.com' }, headers: bookingStaff }, 201);
assert.equal(own.assignee, 'bookings@example.com', 'a bookings teammate adds tasks only for themselves');
assert.deepEqual(jobs().map((job) => [job.topic, job.refId, job.recipient]),
  [['task-assigned', task.id, 'mate@example.com'], ['task-assigned', forStaff.id, 'bookings@example.com']]);
claim = await bridge('claim', { quota: 100, calendar: true });
const taskMail = claim.jobs.find((job) => job.to[0] === 'mate@example.com');
assert.equal(taskMail.subject, 'New task: Call Guest back');
for (const line of ['Project: January intake', 'Priority: High', 'Person: guest@example.com', 'Ask about the data roles.',
  'Open your tasks: https://gradharbour.com/staff#tasks']) assert(taskMail.text.includes(line), line);
for (const job of claim.jobs) await bridge('done', { id: job.id, lease: claim.lease, ok: true });
for (const [data, pattern] of [
  [{ title: '' }, /Title is required/], [{ title: 'x', status: 'blocked' }, /To do, In progress, Waiting or Done/],
  [{ title: 'x', priority: 'meh' }, /Low, Normal, High or Urgent/], [{ title: 'x', dueOn: '2026-13-01' }, /Due date must be a real date/],
  // QA 17 Dec H14: a real date outside the allowed years names the range, not "must be a real date".
  [{ title: 'x', dueOn: '1999-01-01' }, /^Due date must be between 2020 and 2100\.$/], [{ title: 'x', dueOn: '2101-01-01' }, /between 2020 and 2100/],
  [{ title: 'x', assignee: 'stranger@example.com' }, /owner or a team member/], [{ title: 'x', projectId: 'missing' }, /listed project/],
  [{ title: 'x', enquiryId: 'missing' }, /website message was removed/], [{ title: 'x', checklist: Array(31).fill({ text: 'a' }) }, /up to 30 items/],
  [{ title: 'x', checklist: [{ text: 'a', done: 'yes' }] }, /Tick or untick/], [{ title: 'x', position: 'top' }, /place on the board/],
  [{ title: 'x', contactEmail: 'not-an-email' }, /valid email address/], [{ title: 'x'.repeat(161) }, /at most 160 characters/],
]) {
  await refusedWith('/api/staff/tasks', { method: 'POST', data, headers: owner }, 422, pattern);
}
// QA 23 Dec 2026 G8: a blank project or message id means none. It answered 503.
const blankIds = await call('/api/staff/tasks', { method: 'POST', data: { title: 'Blank ids', projectId: ' ', enquiryId: '  ' }, headers: owner }, 201);
assert.deepEqual([blankIds.projectId, blankIds.enquiryId], [null, null]);
assert.equal((await call('/api/staff/tasks/' + blankIds.id, { method: 'PATCH', data: { projectId: ' ' }, headers: owner })).projectId, null);
await call('/api/staff/tasks/' + blankIds.id, { method: 'DELETE', headers: owner }, 204);
sql.exec("DELETE FROM staff_activity WHERE action = 'Deleted task'");
// A bookings teammate sees and changes only their own tasks.
const staffBoard = await tasks('', bookingStaff);
assert.deepEqual(staffBoard.tasks.map((item) => item.title).sort(), ['Check the Spam view', 'Reply to session requests']);
assert.deepEqual([staffBoard.canManage, staffBoard.canDelete, staffBoard.counts.mine], [false, false, 2]);
await call('/api/staff/tasks/' + task.id, { headers: bookingStaff }, 404);
await call('/api/staff/tasks/' + task.id, { method: 'PATCH', data: { status: 'done' }, headers: bookingStaff }, 404);
await refusedWith('/api/staff/tasks/' + own.id, { method: 'PATCH', data: { assignee: 'owner@example.com' }, headers: bookingStaff }, 403, /owner or admin/);
await pause();
const doing = await call('/api/staff/tasks/' + own.id, { method: 'PATCH', data: { status: 'doing', updatedAt: own.updatedAt }, headers: bookingStaff });
assert.equal(doing.status, 'doing');
await refusedWith('/api/staff/tasks/' + own.id, { method: 'PATCH', data: { status: 'waiting', updatedAt: own.updatedAt }, headers: bookingStaff },
  409, /Someone else changed this task/);
await call('/api/staff/tasks/' + own.id, { method: 'PATCH', data: {}, headers: bookingStaff }, 422);
assert.equal(activity('Task moved to In progress').at(-1).subject, own.id);
const comment = await call('/api/staff/tasks/' + own.id + '/comments', { method: 'POST', data: { body: 'Checked: two real people were in there.' },
  headers: bookingStaff }, 201);
assert.equal(comment.author, 'bookings@example.com');
await call('/api/staff/tasks/' + own.id + '/comments', { method: 'POST', data: { body: ' ' }, headers: bookingStaff }, 422);
await call('/api/staff/tasks/' + task.id + '/comments', { method: 'POST', data: { body: 'Not my task' }, headers: bookingStaff }, 404);
const thread = await call('/api/staff/tasks/' + own.id, { headers: bookingStaff });
assert.deepEqual(thread.comments.map((item) => item.body), ['Checked: two real people were in there.']);
assert.equal(thread.task.commentCount, 1);
// Filters: my tasks, overdue, due today, the next 7 days, this month, no due date, search, project and custom dates.
const mateBoard = await tasks('?assignee=me', mate);
assert.deepEqual(mateBoard.tasks.map((item) => item.id), [task.id]);
assert.deepEqual(mateBoard.counts, { mine: 1, overdue: 1 });
assert.deepEqual((await tasks('?due=overdue')).tasks.map((item) => item.id), [task.id]);
assert.deepEqual((await tasks('?due=week')).tasks.map((item) => item.id), [forStaff.id]);
assert.deepEqual((await tasks('?due=today')).tasks.map((item) => item.id), []);
assert.deepEqual((await tasks('?due=none')).tasks.map((item) => item.id), [own.id]);
{
  // This month: the 1st to the last day of the Irish month, whatever today is.
  const month = dublinDay(0).slice(0, 7);
  const expected = [task, forStaff].filter((item) => item.dueOn.slice(0, 7) === month).map((item) => item.id);
  assert.deepEqual((await tasks('?due=month')).tasks.map((item) => item.id).sort(), expected.sort());
}
assert.deepEqual((await tasks('?q=SPAM')).tasks.map((item) => item.id), [own.id]);
assert.deepEqual((await tasks('?project=' + project.id)).tasks.map((item) => item.id), [task.id]);
assert.deepEqual((await tasks(`?due=custom&from=${yesterday}&to=${yesterday}`)).tasks.map((item) => item.id), [task.id]);
assert.deepEqual((await tasks(`?from=${yesterday}&to=${yesterday}`)).tasks.map((item) => item.id), [task.id], 'dates alone are custom dates');
assert.equal((await tasks(`?due=overdue&from=${dublinDay(3)}`)).tasks.length, 1, 'dates only count with Custom dates');
await tasks('?due=later', owner, 422);
await tasks('?due=custom&from=2027-02-30', owner, 422);
const ownerBoard = await tasks();
assert.deepEqual([ownerBoard.canManage, ownerBoard.canDelete], [true, true]);
assert.deepEqual((({ total, done }) => ({ total, done }))(ownerBoard.projects.find((item) => item.id === project.id)), { total: 1, done: 0 });
assert.deepEqual([(await tasks('', mate)).canManage, (await tasks('', mate)).canDelete], [true, false]);
// Reassigning emails the new assignee; the old email is dropped; task emails can be turned off.
await call('/api/staff/tasks/' + forStaff.id, { method: 'PATCH', data: { assignee: 'akshay@example.com' }, headers: owner });
assert.deepEqual(jobs(`ref_id = '${forStaff.id}' AND done_at IS NULL`).map((job) => job.recipient), ['akshay@example.com']);
await put('tasks', { assignMail: false });
await call('/api/staff/tasks/' + forStaff.id, { method: 'PATCH', data: { assignee: 'mate@example.com' }, headers: owner });
assert.equal(jobs(`ref_id = '${forStaff.id}' AND done_at IS NULL`).length, 1);
await put('tasks', { assignMail: true });
await put('tasks', { assignMail: 'no' }, owner, 422);
claim = await bridge('claim', { quota: 100, calendar: true });
assert.deepEqual(claim.jobs, []);
assert.equal(jobs(`ref_id = '${forStaff.id}'`).at(-1).result, 'Nothing to send: the task was given to someone else');
await call('/api/staff/tasks/' + forStaff.id, { method: 'PATCH', data: { assignee: 'owner@example.com' }, headers: owner });
assert.equal(jobs(`ref_id = '${forStaff.id}' AND done_at IS NULL`).length, 0, 'no email for a task you give yourself');
// Done tasks leave the board after 30 days.
const done = await call('/api/staff/tasks/' + task.id, { method: 'PATCH', data: { status: 'done' }, headers: mate });
assert.match(done.doneAt, /^\d{4}-\d{2}-\d{2}T/);
assert.equal(activity('Task moved to Done').at(-1).subject, task.id);
assert((await tasks()).tasks.some((item) => item.id === task.id));
sql.prepare("UPDATE staff_tasks SET done_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(task.id);
assert(!(await tasks()).tasks.some((item) => item.id === task.id));
// Only owners delete. A deleted project's tasks stay, without a project.
await call('/api/staff/tasks/' + own.id, { method: 'DELETE', headers: mate }, 403);
await call('/api/staff/tasks/' + own.id, { method: 'DELETE', headers: bookingStaff }, 403);
await call('/api/staff/tasks/' + own.id, { method: 'DELETE', headers: owner }, 204);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM staff_task_comments WHERE task_id = ?').get(own.id).n, 0);
await call('/api/staff/tasks/' + own.id, { method: 'DELETE', headers: owner }, 404);
assert.deepEqual(activity('Deleted task').map((row) => row.subject), [own.id]);
assert.equal((await call('/api/staff/projects/' + project.id, { method: 'PATCH', data: { status: 'paused' }, headers: mate })).status, 'paused');
await call('/api/staff/projects/' + project.id, { method: 'PATCH', data: {}, headers: mate }, 422);
await call('/api/staff/projects/missing', { method: 'PATCH', data: { status: 'done' }, headers: mate }, 404);
// QA 23 Dec 2026 G7: a project saved from an old copy is refused, as tasks are. Without a version it still saves.
const projectVersion = async () => (await tasks()).projects.find((item) => item.id === project.id).updatedAt;
const seenProject = await projectVersion();
await refusedWith('/api/staff/projects/' + project.id, { method: 'PATCH', data: { name: 'Old copy', updatedAt: '2020-01-01T00:00:00.000Z' }, headers: mate },
  409, /Someone else changed this project/);
await call('/api/staff/projects/missing', { method: 'PATCH', data: { status: 'done', updatedAt: seenProject }, headers: mate }, 404);
await call('/api/staff/projects/' + project.id, { method: 'PATCH', data: { name: 'x', updatedAt: 7 }, headers: mate }, 422);
assert.equal((await tasks()).projects.find((item) => item.id === project.id).name, 'January intake');
await pause();
await call('/api/staff/projects/' + project.id, { method: 'PATCH', data: { description: 'First cohort', updatedAt: seenProject }, headers: mate });
assert.notEqual(await projectVersion(), seenProject);
const projectSaves = activity('Updated project').length;
await call('/api/staff/projects/' + project.id, { method: 'PATCH', data: { description: 'Second copy', updatedAt: seenProject }, headers: owner }, 409);
assert.equal(activity('Updated project').length, projectSaves, 'a refused save is not logged');
await call('/api/staff/projects/' + project.id, { method: 'PATCH', data: { status: 'done' }, headers: bookingStaff }, 403);
await call('/api/staff/projects/' + project.id, { method: 'DELETE', headers: mate }, 403);
await call('/api/staff/projects/' + project.id, { method: 'DELETE', headers: owner }, 204);
assert.equal(sql.prepare('SELECT project_id AS projectId FROM staff_tasks WHERE id = ?').get(task.id).projectId, null);
await call('/api/staff/projects/' + project.id, { method: 'DELETE', headers: owner }, 404);
console.log('Passed projects, tasks, roles, assignment emails, comments, filters, stale edits and owner-only deletes.');

// Support hours and the reply promise: one row per open day, Monday first, owners only.
const openOn = (day, start = '10:00', end = '18:00') => ({ day, start, end });
assert.deepEqual((await put('support', { hours: [openOn(0, '12:00', '14:00'), openOn(5), openOn(1)], replyTime: ' by the next working day ' })).value,
  { hours: [openOn(1), openOn(5), openOn(0, '12:00', '14:00')], replyTime: 'by the next working day' });
for (const [value, pattern] of [[{ hours: [], replyTime: 'soon' }, /Choose the days/], [{ hours: [openOn(1), openOn(1)], replyTime: 'soon' }, /each day once/],
  [{ hours: [openOn(7)], replyTime: 'soon' }, /Day must be/], [{ hours: [openOn(1, '18:00', '10:00')], replyTime: 'soon' }, /end after they start/],
  [{ hours: [openOn(1, '9am')], replyTime: 'soon' }, /time like 09:30/], [{ hours: [null], replyTime: 'soon' }, /Day must be/],
  [{ hours: [openOn(1)], replyTime: '' }, /Reply time is required/], [{ hours: [openOn(1)], replyTime: 'see https://evil.example' }, /plain words/],
  [{ hours: [openOn(1)], replyTime: 'in {call_minutes}' }, /plain words/], [{ hours: [openOn(1)], replyTime: 'guaranteed today' }, /plain words/]]) {
  await refusedWith('/api/staff/crm/settings', { method: 'PUT', data: { key: 'support', value }, headers: owner }, 422, pattern);
}
await put('support', { hours: [openOn(1)], replyTime: 'soon' }, mate, 403);

// QA 23 Dec 2026 E9: with more open senders than the Gmail script can look up in one go (25), the newest 15 are always on the
// list and the others take turns, so the person who waited longest is looked up too.
{
  const waiting = sql.prepare("SELECT id FROM public_enquiries WHERE workflow_status = 'new'").all().map((row) => row.id);
  sql.exec("UPDATE public_enquiries SET workflow_status = 'closed' WHERE workflow_status = 'new'");
  const people = Array.from({ length: 58 }, (_, i) => 'waits' + String(i).padStart(2, '0') + '@example.com');
  const add = sql.prepare('INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES (?, ?, ?, ?)');
  people.forEach((email, i) => add.run('waits-' + i, email, 'Hello', new Date(Date.now() - (i + 1) * 5 * 3600000).toISOString()));
  const realNow = Date.now;
  const watchAt = async (minutes) => {
    Date.now = () => realNow() + minutes * 60000;
    try { return (await bridge('claim', { quota: 0, calendar: false })).watch.map((item) => item.email); } finally { Date.now = realNow; }
  };
  // The script looks every 15 minutes, or every 20 when its trigger comes a moment early.
  for (const [every, looks] of [[15, 7], [20, 11]]) {
    const looked = new Set();
    for (let i = 0; i < looks; i++) {
      const watch = await watchAt(i * every);
      assert.equal(new Set(watch).size, watch.length);
      assert(watch.length <= 25, 'the script reads at most 25');
      assert(people.slice(0, 15).every((email) => watch.includes(email)), 'the newest are always looked up');
      watch.forEach((email) => looked.add(email));
    }
    assert.deepEqual(people.filter((email) => !looked.has(email)), [], 'everyone is looked up within ' + looks + ' looks, one every ' + every + ' minutes');
  }
  sql.exec("DELETE FROM public_enquiries WHERE id LIKE 'waits-%'");
  for (const id of waiting) sql.prepare("UPDATE public_enquiries SET workflow_status = 'new' WHERE id = ?").run(id);
}

// QA 23 Dec 2026: a website message whose call is still to come can not be deleted: the row holds the only button that cancels the call.
{
  const add = (id, status, hours) => {
    sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES (?, 'held@example.com', 'Booked a call', ?)").run(id, new Date().toISOString());
    sql.prepare("INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, status, created_at) VALUES (?, ?, 'Held', 'held@example.com', ?, ?, ?)")
      .run('call-' + id, id, new Date(Date.now() + hours * 3600000).toISOString(), status, new Date().toISOString());
  };
  add('held-booked', 'booked', 400);
  add('held-cancelled', 'cancelled', 401);
  add('held-past', 'booked', -400);
  const remove = (id) => ['/api/staff/contact/' + id, { method: 'DELETE', headers: owner }];
  await refusedWith(...remove('held-booked'), 409, /Cancel the call first\..*“Cancel call”/);
  assert.equal(sql.prepare("SELECT enquiry_id AS id FROM intro_calls WHERE id = 'call-held-booked'").get().id, 'held-booked');
  assert.equal(activity('Deleted website message').length, 0, 'a refused delete is not logged');
  await call('/api/staff/intro-calls/call-held-booked', { method: 'PATCH', data: { status: 'cancelled' }, headers: owner });
  for (const id of ['held-booked', 'held-cancelled', 'held-past']) await call(...remove(id), 204);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM public_enquiries WHERE id LIKE 'held-%'").get().n, 0);
  assert.equal(activity('Deleted website message').length, 3);
  sql.exec("DELETE FROM intro_calls WHERE id LIKE 'call-held-%'");
  clearJobs();
}
console.log('Passed the reply watch list for every open sender and the guard on deleting a message with a call to come.');

// 12. One person's history, reply templates, leads by channel and the pipeline's next step.
const person = await call('/api/staff/crm/person?email=Guest%40Example.com', { headers: owner });
assert.deepEqual({ email: person.email, name: person.name, phone: person.phone, whatsapp: person.whatsapp },
  { email: 'guest@example.com', name: 'Guest Person', phone: '+353 87 765 4321', whatsapp: 'https://wa.me/353877654321' });
// Each form shows once: the fit check's and the booking's website messages ride on their lead and call.
assert.deepEqual([...new Set(person.items.map((item) => item.type))].sort(), ['call', 'lead', 'task']);
assert(person.items.filter((item) => item.type !== 'task').every((item) => item.message && ['new', 'replied', 'closed'].includes(item.message.status)));
assert.equal(new Set(person.items.filter((item) => item.message).map((item) => item.message.id)).size, 2);
assert(person.items.some((item) => item.type === 'call' && item.status === 'cancelled' && item.meetUrl === 'https://meet.google.com/abc-defg-hij'));
assert(person.items.every((item, i) => i === 0 || String(person.items[i - 1].at) >= String(item.at)), 'newest first');
const staffPerson = await call('/api/staff/crm/person?email=guest@example.com', { headers: bookingStaff });
assert(!staffPerson.items.some((item) => item.type === 'lead' || item.type === 'task'));
// Without the pipeline, the fit check stays a message of its own; the booking still rides on its call.
assert.deepEqual(staffPerson.items.filter((item) => item.type === 'message').map((item) => item.title), ['Fit check']);
assert(staffPerson.items.find((item) => item.type === 'call').message);
const replier = await call('/api/staff/crm/person?email=reply.a@example.com', { headers: bookingStaff });
assert.equal(replier.items[0].gmailThread, '18c2f0a1b2c3d4e5');
assert.match(replier.items[0].detail, /Replied by Gmail/);
await call('/api/staff/crm/person?email=nobody', { headers: owner }, 422);
// The company's social pages: https links on the matching site only. Templates can fill them in.
const pageLinks = (await put('channels', { linkedin: 'https://www.linkedin.com/company/gradharbour', facebook: '', instagram: '', youtube: '', x: '' })).value;
assert.equal(pageLinks.linkedin, 'https://www.linkedin.com/company/gradharbour');
for (const [value, pattern] of [[{ linkedin: 'https://evil.example.com/gradharbour' }, /LinkedIn address/], [{ x: 'http://x.com/gradharbour' }, /X link/],
  [{ youtube: 'https://user:pw@youtube.com/@gradharbour' }, /YouTube link/], [{ instagram: 'https://instagram.com.evil.example/gh' }, /Instagram address/]]) {
  await refusedWith('/api/staff/crm/settings', { method: 'PUT', data: { key: 'channels', value }, headers: owner }, 422, pattern);
}
await put('channels', { linkedin: 'https://www.linkedin.com/company/x' }, mate, 403);
const templates = await call('/api/staff/crm/templates', { headers: bookingStaff });
assert.deepEqual(templates.templates.map((item) => item.id), ['reply', 'book-call', 'fit-check', 'whatsapp-hello']);
assert.equal(templates.mailbox, 'gradharbour@example.com');
// bridge tells Messages whether a cancelled call emails the guest, so the screen promises no email that never goes.
assert.equal(templates.bridge, true);
delete env.GRADHARBOUR_BRIDGE_KEY;
assert.equal((await call('/api/staff/crm/templates', { headers: bookingStaff })).bridge, false);
env.GRADHARBOUR_BRIDGE_KEY = BRIDGE_KEY;
assert.deepEqual(templates.links, { booking_link: 'https://gradharbour.com/book-call', fit_check_link: 'https://gradharbour.com/fit-check',
  site: 'https://gradharbour.com', linkedin: pageLinks.linkedin, facebook: '', instagram: '', youtube: '', x: '' });
const items = [{ id: 'reply', name: 'Reply', channel: 'email', subject: 'Hello', body: 'Hi {first_name}' },
  { id: 'reply', name: 'Chat', channel: 'whatsapp', subject: 'ignored', body: 'Hi {first_name}, book here: {booking_link}' }];
const savedTemplates = await put('templates', { items });
assert.equal(savedTemplates.value.items[0].id, 'reply');
assert.match(savedTemplates.value.items[1].id, /^[0-9a-f-]{36}$/);
assert.equal(savedTemplates.value.items[1].subject, '');
assert.equal((await call('/api/staff/crm/templates', { headers: bookingStaff })).templates.length, 2);
for (const [value, pattern] of [[{ items: [{ name: 'x', channel: 'sms', body: 'x' }] }, /email or WhatsApp/], [{ items: Array(21).fill(items[0]) }, /up to 20/],
  [{ items: [{ name: 'x', channel: 'email', body: '' }] }, /Template text is required/], [{ items: 'none' }, /up to 20/],
  [{ items: [{ name: '', channel: 'email', body: 'x' }] }, /Template name is required/],
  // A chat has a name and a number only, so {email} would leave a gap in the message (QA 23 Dec 2026, E12). An email template keeps it.
  [{ items: [items[0], { name: 'Chat', channel: 'whatsapp', body: 'Hi {name}, we have {email} for you.' }] }, /^A WhatsApp chat has no email address\. Take \{email\} out of "Chat"\.$/],
  [{ items: Array(20).fill({ name: 'x', channel: 'email', subject: 's', body: 'y'.repeat(1000) }) }, /too long all together/]]) {
  await refusedWith('/api/staff/crm/settings', { method: 'PUT', data: { key: 'templates', value }, headers: owner }, 422, pattern);
}
await put('templates', { items }, mate, 403);
assert.equal((await put('templates', { items: [{ ...items[0], body: 'Hi {name}, we have {email} for you.' }, items[1]] })).value.items[0].body, 'Hi {name}, we have {email} for you.');
const channels = await call('/api/staff/crm/channels', { headers: owner });
assert(channels.channels.some((row) => row.source === 'linkedin' && row.label === 'LinkedIn' && row.total >= 2));
assert(channels.channels.some((row) => row.source === 'facebook' && row.fitChecks === 1));
assert.deepEqual((await call('/api/staff/crm/channels?from=2021-01-01&to=2021-01-02', { headers: owner })).channels, []);
await call('/api/staff/crm/channels', { headers: bookingStaff }, 403);
await call('/api/staff/crm/channels?to=2021-13-01', { headers: owner }, 422);
await call('/api/fit-check', { method: 'POST', data: { ...answers, email: 'spam.lead@example.com', elapsedMs: 300 } }, 201);
assert.equal(message('spam.lead@example.com').spam, 'spam');
await call('/api/staff/tasks', { method: 'POST', data: { title: 'Send the fit check results', contactEmail: 'fit.alert@example.com', dueOn: dublinDay(2),
  assignee: 'owner@example.com' }, headers: owner }, 201);
const leads = (await call('/api/staff/leads', { headers: owner })).leads;
assert(!leads.some((lead) => lead.email === 'spam.lead@example.com'), 'spam fit checks stay out of the pipeline');
assert.equal(leads.find((lead) => lead.email === 'fit.alert@example.com').nextTask.title, 'Send the fit check results');
assert.equal(leads.find((lead) => lead.email === 'guest@example.com').nextTask, null);
assert.deepEqual((await call('/api/staff/leads?from=2021-01-01&to=2021-01-02', { headers: owner })).leads, []);
console.log('Passed the person timeline, reply templates, leads by channel and the next step on each lead.');

// 13. Exports (owner only, logged) and the Google Sheet the bridge keeps up to date.
const exported = await call('/api/staff/crm/export', { headers: owner });
assert.equal(exported.timeZone, 'Europe/Dublin');
assert.deepEqual(exported.sheets.map((sheet) => sheet.name), ['Contact messages', 'Session requests', 'Fit checks', 'CV checks', 'Intro calls',
  '1-on-1 sessions', 'Tasks', 'Applications', 'Service deliverables', 'CV templates',
  'People', 'Companies', 'Deals']);
for (const sheet of exported.sheets) assert(sheet.rows.every((row) => row.length === sheet.columns.length), sheet.name);
const contactSheet = exported.sheets[0];
assert.deepEqual(contactSheet.columns[0], { label: 'Received', type: 'datetime' });
assert.equal(contactSheet.columns[10].label, 'Spam check');
assert(!contactSheet.rows.some((row) => row[10] === 'Spam'));
const withSpam = await call('/api/staff/crm/export?spam=include', { headers: owner });
assert(withSpam.sheets[0].rows.some((row) => row[10] === 'Spam'));
const guestCall = exported.sheets[4].rows.find((row) => row[5] === 'guest@example.com');
assert.deepEqual([guestCall[3], guestCall[6], guestCall[7], guestCall[11]], ['Cancelled', '+353 87 765 4321', 'https://meet.google.com/abc-defg-hij', slotA]);
assert(exported.sheets[2].rows.some((row) => row[2] === 'fit.source@example.com' && row[19] === 'Facebook'));
assert(exported.sheets[6].rows.some((row) => row[1] === 'Call Guest back' && row[3] === 'Done' && row[4] === 'High'));
assert(exported.sheets.every((sheet) => sheet.rows.every((row) => row.every((cell) => typeof cell === 'string' || typeof cell === 'number'))));
const nothing = await call('/api/staff/crm/export?from=2021-01-01&to=2021-01-02', { headers: owner });
assert(nothing.sheets.every((sheet) => sheet.rows.length === 0));
await call('/api/staff/crm/export', { headers: mate }, 403);
await call('/api/staff/crm/export', { headers: bookingStaff }, 403);
await call('/api/staff/crm/export?from=2021-02-30', { headers: owner }, 422);
const exportLog = activity('Exported CRM data');
assert.equal(exportLog.length, 3);
assert.deepEqual(JSON.parse(exportLog[0].details), { rows: exported.sheets.reduce((total, sheet) => total + sheet.rows.length, 0), from: null, to: null,
  includeSpam: false });
// QA 23 Dec 2026 G6, H11: the screen offers every sheet of the export, and asks for one sheet at a time in parts of 500 rows.
// The parts together are the same rows, and one export is one line in the activity log however many parts it took.
{
  const screen = await readFile(new URL('../dist/staff-settings.js', import.meta.url), 'utf8');
  const listed = [...screen.slice(screen.indexOf('const SHEETS = ['), screen.indexOf('];', screen.indexOf('const SHEETS = ['))).matchAll(/'([^']+)'/g)].map(([, name]) => name);
  assert.deepEqual(listed, exported.sheets.map((sheet) => sheet.name), 'the CSV menu has every sheet of the export');
  assert.doesNotMatch(screen, /a sheet for each form and one for tasks:/);

  // 1,203 people, many added in the same millisecond, as an import does.
  const add = sql.prepare(`INSERT INTO crm_people (id, email, created_at, updated_at, last_activity_at, kind, lifecycle, source, consent, email_status, created_by, updated_by)
    VALUES (?1, ?1 || '@many.example', ?2, ?2, ?2, 'employer', 'prospect', 'import', 'none', 'unknown', 'owner@example.com', 'owner@example.com')`);
  for (let i = 0; i < 1203; i++) {
    const at = new Date(Date.UTC(2026, 0, 5, 9) + Math.floor(i / 700) * 1000).toISOString();
    add.run('many-' + String(i * 7919 % 1203).padStart(4, '0'), at);
  }
  const asked = [];
  const { prepare } = env.DB;
  env.DB.prepare = (query) => { asked.push(query); return prepare(query); };
  const part = (params, headers = owner, status = 200) => call('/api/staff/crm/export?' + new URLSearchParams(params), { headers }, status);
  const before = activity('Exported CRM data').length;
  const logged = () => activity('Exported CRM data').slice(before);
  let log = '';
  const joined = [];
  const sizes = {};
  for (const name of listed) {
    let after = '';
    const rows = [];
    let columns = null;
    do {
      asked.length = 0;
      const answer = await part({ sheet: name, ...(after ? { after } : {}), ...(log ? { log } : {}) });
      assert.deepEqual(answer.sheets.map((sheet) => sheet.name), [name]);
      assert(answer.sheets[0].rows.length <= 500, 'a part is at most 500 rows');
      assert.equal(asked.some((query) => /FROM people x/.test(query)), name === 'People', 'only the query of the sheet that was asked for runs');
      columns = answer.sheets[0].columns;
      rows.push(...answer.sheets[0].rows);
      sizes[name] = (sizes[name] || 0) + 1;
      log = String(answer.log);
      after = answer.next;
    } while (after);
    joined.push({ name, columns, rows });
  }
  env.DB.prepare = prepare;
  const whole = await call('/api/staff/crm/export', { headers: owner });
  assert.deepEqual(joined, whole.sheets, 'the parts together are the same as the whole export');
  assert.equal(whole.next, undefined);
  assert.equal(sizes.People, 3);
  const total = whole.sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  assert.equal(logged().length, 2, 'one line for the export in parts and one for the whole one');
  assert.deepEqual(JSON.parse(logged()[0].details), { rows: total, from: null, to: null, includeSpam: false, sheets: listed });
  // A part that names another person's export, other dates or nothing real gets its own line: nothing leaves unrecorded.
  const lines = logged().length;
  await part({ sheet: 'Tasks', log }, as('akshay', 'akshay@example.com'));
  await part({ sheet: 'Tasks', log, from: '2021-01-01' });
  await part({ sheet: 'Tasks', log, spam: 'include' });
  await part({ sheet: 'Tasks', log: 'x' });
  assert.equal(logged().length, lines + 4);
  assert.deepEqual(JSON.parse(logged()[0].details).rows, total);
  const spamRows = (await part({ sheet: 'Contact messages', spam: 'include' })).sheets[0].rows;
  assert(spamRows.some((row) => row[10] === 'Spam'));
  await part({ sheet: 'Nobody' }, owner, 422);
  await part({ sheet: 'People', after: 'nonsense' }, owner, 422);
  await part({ sheet: 'People' }, mate, 403);
  sql.exec("DELETE FROM crm_people WHERE id LIKE 'many-%'");
}
assert.deepEqual(await bridge('sheet'), { enabled: false, sheets: [] });
await put('sheet', { enabled: true });
const sheet = await bridge('sheet');
assert.equal(sheet.enabled, true);
assert.deepEqual(sheet.sheets.map((item) => item.name), exported.sheets.map((item) => item.name));
assert(!sheet.sheets[0].rows.some((row) => row[10] === 'Spam'));
assert.equal((await bridge('claim', { quota: 100, calendar: true })).sheet, true);
await put('sheet', { enabled: 'on' }, owner, 422);
console.log('Passed owner-only exports with fixed columns, the export log and the Google Sheet feed.');

// 14. The Excel workbook and CSV file Operations builds in the browser from that export (dist/staff-export.js).
const { buildXlsx, buildCsv, excelDate, csvDate, columnName, crc32 } = await import('../dist/staff-export.js');
const close = (actual, expected, label) => assert(Math.abs(actual - expected) < 1e-9, label + ': ' + actual + ' is not ' + expected);
assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ['A', 'Z', 'AA', 'ZZ', 'AAA']);
assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
// Excel dates are days since 30 Dec 1899 in Irish time: winter is UTC, summer is an hour ahead, and a day has no time.
close(excelDate('2026-01-15T09:30:00.000Z'), 46037 + 9.5 / 24, 'winter time');
close(excelDate('2026-07-01T09:30:00.000Z'), 46204 + 10.5 / 24, 'summer time');
close(excelDate('2026-03-29T00:30:00.000Z'), 46110 + 0.5 / 24, 'before the clocks go forward');
close(excelDate('2026-03-29T01:30:00.000Z'), 46110 + 2.5 / 24, 'after the clocks go forward');
assert.equal(excelDate('2026-07-01', 'date'), 46204);
assert.equal(excelDate('2026-06-30T23:30:00.000Z', 'date'), 46204, 'a date column uses the Irish day');
assert.equal(excelDate('soon'), null);
assert.equal(csvDate('2026-07-01T09:30:00.000Z'), '2026-07-01 10:30');
assert.equal(csvDate('2026-07-01', 'date'), '2026-07-01');
assert.equal(csvDate('soon'), 'soon');

// CSV: a byte order mark so Excel reads the accents, every text quoted, and nothing a spreadsheet would run as a formula.
const csv = buildCsv({ columns: [{ label: 'Name', type: 'text' }, { label: 'Received', type: 'datetime' }, { label: 'Score', type: 'number' }],
  rows: [['=HYPERLINK("https://example.com")', '2026-07-01T09:30:00.000Z', 7], ['Ann "Annie" Ó Sé', '', 0], ['+1 555 0100', null, -3], ['@sum', '', null]] });
assert(csv.startsWith('﻿"Name","Received","Score"\r\n'));
assert(csv.endsWith('\r\n'));
const csvLines = csv.slice(1).trimEnd().split('\r\n');
assert.deepEqual(csvLines.slice(1), ['"\'=HYPERLINK(""https://example.com"")","2026-07-01 10:30",7', '"Ann ""Annie"" Ó Sé","",0', '"\'+1 555 0100","",-3',
  '"\'@sum","",""']);
const contactCsv = buildCsv(exported.sheets[0]).slice(1).trimEnd().split('\r\n');
assert.equal(contactCsv[0], exported.sheets[0].columns.map((column) => '"' + column.label + '"').join(','));

// The workbook: a zip of XML parts. Each part is read back, its checksum checked and its XML compared.
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map();
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    assert.equal(view.getUint16(at + 8, true), 0, 'parts are stored, not compressed');
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const start = at + 30 + nameLength + view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const data = bytes.subarray(start, start + size);
    assert.equal(crc32(data), crc, name + ' checksum');
    files.set(name, new TextDecoder('utf-8', { fatal: true }).decode(data));
    at = start + size;
  }
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50, 'the zip ends with its directory record');
  assert.equal(view.getUint16(end + 10, true), files.size);
  assert.equal(view.getUint32(end + 16, true), at, 'the directory starts after the last part');
  return files;
}
const odd = { name: 'Odd: [values]?', columns: [{ label: 'Text', type: 'text' }, { label: 'When', type: 'datetime' }, { label: 'Day', type: 'date' },
  { label: 'Count', type: 'number' }], rows: [['=1+1 & <b>"x"</b>\u0001', '2026-07-01T09:30:00.000Z', '2026-07-01', 3], ['two\nlines', 'soon', '', null]] };
const workbook = unzip(buildXlsx([...exported.sheets, odd]));
assert.deepEqual([...workbook.keys()].slice(0, 5), ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml']);
assert.equal(workbook.size, 5 + exported.sheets.length + 1);
const bookXml = workbook.get('xl/workbook.xml');
for (const [index, item] of exported.sheets.entries()) assert(bookXml.includes(`<sheet name="${item.name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`), item.name);
const oddSheet = exported.sheets.length + 1;
assert(bookXml.includes(`<sheet name="Odd   values" sheetId="${oddSheet}" r:id="rId${oddSheet}"/>`), 'sheet names drop the characters Excel refuses');
assert(workbook.get('[Content_Types].xml').includes(`/xl/worksheets/sheet${oddSheet}.xml`));
assert(!/<f[ >]/.test([...workbook.values()].join('')), 'no cell is ever a formula');
const oddXml = workbook.get(`xl/worksheets/sheet${oddSheet}.xml`);
assert(oddXml.includes('<c r="A2" t="inlineStr"><is><t>=1+1 &amp; &lt;b&gt;&quot;x&quot;&lt;/b&gt;</t></is></c>'), 'text is escaped and control characters dropped');
assert(oddXml.includes(`<c r="B2" s="2"><v>${excelDate('2026-07-01T09:30:00.000Z')}</v></c>`));
assert(oddXml.includes('<c r="C2" s="3"><v>46204</v></c>'));
assert(oddXml.includes('<c r="D2"><v>3</v></c>'));
assert(oddXml.includes('<c r="A3" t="inlineStr" s="4"><is><t xml:space="preserve">two\nlines</t></is></c>'));
assert(oddXml.includes('<c r="B3" t="inlineStr"><is><t>soon</t></is></c>'), 'a value that is not a date stays as text');
assert(oddXml.includes('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'));
assert(oddXml.includes('<autoFilter ref="A1:D3"/>'));
const contactXml = workbook.get('xl/worksheets/sheet1.xml');
assert(contactXml.includes('<c r="A1" t="inlineStr" s="1"><is><t>Received</t></is></c>'));
assert.equal((contactXml.match(/<row r="/g) || []).length, exported.sheets[0].rows.length + 1);
assert(exported.sheets[0].rows.length && /<c r="A2" s="2"><v>\d+\.\d+<\/v><\/c>/.test(contactXml), 'the received time is a real Excel date');
const tasksXml = workbook.get('xl/worksheets/sheet7.xml');
assert(tasksXml.includes('Call Guest back'));
console.log('Passed the Excel workbook and CSV files: Irish dates, escaping, no formulas and a valid zip.');

// 15. The staff page has every element the CRM screens look up, and every name they import is exported.
// A missing element or name stops a whole screen from starting, and only a browser would show it.
{
  const dist = new URL('../dist/', import.meta.url);
  const page = await readFile(new URL('staff.html', dist), 'utf8');
  for (const file of ['staff.js', 'staff-crm.js', 'staff-contacts.js', 'staff-tasks.js', 'staff-desk.js', 'staff-inbox.js', 'staff-support.js', 'staff-whatsapp.js', 'staff-mail-drafts.js', 'staff-mail.js', 'staff-hiring-contacts.js', 'staff-settings.js', 'staff-crm-kit.js', 'staff-export.js', 'staff-workflow.js', 'staff-canvas.js', 'staff-automations.js']) {
    const code = await readFile(new URL(file, dist), 'utf8');
    for (const [, id] of code.matchAll(/byId\('([a-z0-9-]+)'\)/g)) assert(page.includes(`id="${id}"`), `${file} looks up #${id}, which staff.html does not have`);
    for (const [, names, from] of code.matchAll(/import\s*\{([^}]+)\}\s*from\s*'\.?\/([a-z0-9-]+\.js)'/g)) {
      const target = await readFile(new URL(from, dist), 'utf8');
      for (const name of names.split(',').map((part) => part.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
        const exported = new RegExp(`export (?:async )?(?:function\\*? |const |let |class )${name}\\b|export \\{[^}]*\\b${name}\\b`);
        assert(exported.test(target), `${file} imports ${name}, which ${from} does not export`);
      }
    }
  }
  console.log('Passed the staff page: every element the CRM screens look up exists, and every imported name is exported.');
}
