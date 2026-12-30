import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// Synthetic checks for the funnel upgrades: step counts, CV check leads, quiz recovery, founder funnel and public page rules.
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
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' };
const bookingStaff = { 'oai-authenticated-user-id': 'staff', 'oai-authenticated-user-email': 'bookings@example.com' };
const alice = { 'oai-authenticated-user-id': 'alice', 'oai-authenticated-user-email': 'alice@example.com' };
let ip = 10;
async function request(path, { method = 'GET', data, headers = {} } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const body = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}
const at = Date.now();
const iso = (offsetMs) => new Date(at + offsetMs).toISOString();
const answers = { name: 'Synthetic Lead', email: 'lead@example.com', country: 'IE', visaType: 'Stamp 1G', permissionEnd: '2027-08-01',
  graduationDate: '', targetRole: 'Data Analyst', blocker: 'no_replies', consent: true, utmSource: 'linkedin', utmMedium: 'social' };

// 7. Anonymous step counts: totals only, own origin, listed events, rate limited per visitor.
await call('/api/funnel-event', { method: 'POST', data: { event: 'quiz_start' }, headers: { origin: 'https://evil.example' } }, 403);
await call('/api/funnel-event', { method: 'POST', data: { event: 'email=lead@example.com' } }, 422);
for (let i = 0; i < 3; i++) assert.equal((await request('/api/funnel-event', { method: 'POST', data: { event: 'quiz_start', email: 'ignored@example.com' } })).status, 204);
assert.equal((await request('/api/funnel-event', { method: 'POST', data: { event: 'quiz_complete' } })).status, 204);
assert.equal((await request('/api/funnel-event', { method: 'POST', data: { event: 'cv_check' } })).status, 204);
assert.deepEqual(sql.prepare('PRAGMA table_info(funnel_events)').all().map((column) => column.name), ['day', 'event', 'total']);
assert.equal(sql.prepare("SELECT total FROM funnel_events WHERE event = 'quiz_start'").get().total, 3);
const limited = [];
for (let i = 0; i < 6; i++) {
  limited.push((await worker.fetch(new Request(origin + '/api/funnel-event', { method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.7' }, body: JSON.stringify({ event: 'book_view' }) }), env)).status);
}
assert.deepEqual(limited, [204, 204, 204, 204, 204, 429]);
console.log('Passed anonymous step counts: own origin, listed events only, totals without personal data, per-visitor rate limit.');

// 2. CV checker results become a lead with the score; CV text is never accepted or stored.
const cvLead = { name: 'CV Person', email: 'cv@example.com', country: 'IE', consent: true, score: 62,
  fixes: ['Add your LinkedIn profile link.', 'Give start and end dates for every job and course.'] };
assert.deepEqual(await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, website: 'x' } }, 201), { saved: true });
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, consent: false } }, 422);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, score: 101 } }, 422);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, fixes: Array(13).fill('x') } }, 422);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, country: 'FR' } }, 422);
await call('/api/cv-check-lead', { method: 'POST', data: cvLead, headers: { origin: 'https://evil.example' } }, 403);
const saved = await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, cvText: 'SECRET CV BODY' } }, 201);
const row = sql.prepare(`SELECT l.source, l.cv_score, l.blocker, l.recommended_service, l.consent_version, e.message
  FROM funnel_leads l JOIN public_enquiries e ON e.id = l.enquiry_id WHERE l.id = ?`).get(saved.leadId);
assert.deepEqual([row.source, row.cv_score, row.blocker, row.recommended_service, row.consent_version], ['cv-check', 62, 'resume', 'application-support', 'cv-check-v1']);
assert.match(row.message, /CV structure score 62 of 100/);
assert.match(row.message, /- Add your LinkedIn profile link\./);
assert.equal(JSON.stringify(sql.prepare('SELECT * FROM funnel_leads').all()).includes('SECRET CV BODY'), false);
assert.equal(JSON.stringify(sql.prepare('SELECT * FROM public_enquiries').all()).includes('SECRET CV BODY'), false);
assert.equal((await call('/api/staff/leads', { headers: owner })).leads.find((lead) => lead.id === saved.leadId).cvScore, 62);
const page = (name) => readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
assert.doesNotMatch(await page('cv-lead.js'), /readFile|arrayBuffer|FileReader|cv-paste-text/);
console.log('Passed CV check leads: opt-in consent, score and fix list only, CV text never stored, founder lead list shows the score.');

// CV check results by email. The claim gives the company mailbox script the score and only the fix sentences the CV
// check can show (the real scorer's sentences below), so the form cannot put other text into an email from the company
// mailbox. Other text, and contact messages that imitate a CV check request, get the plain acknowledgement.
const scorerSource = await page('cv-score.js');
const scorer = { window: {} };
runInNewContext(scorerSource, scorer);
const scoreCv = (text) => JSON.parse(JSON.stringify(scorer.window.HBScore.score(text)));
const weakCv = scoreCv('Jo Example\nI am a hard-working team player.\n' + 'Helped the team with weekly reports and customer emails every day.\n'.repeat(6));
assert.equal(weakCv.fixes.length, scorerSource.match(/^\s+add\(/gm).length, 'the weak sample CV must miss every check');
const longFix = scoreCv('Experience\n' + 'Led a team that built weekly reports for managers in Dublin.\n'.repeat(130)).fixes.find((fix) => fix.startsWith('Your CV is long'));
const noFix = (await page('preview.js')).match(/score\.fixes\.length \? score\.fixes : \['([^']+)'\]/)[1];
const evil = 'Visit https://evil.example to claim a prize.';
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, name: 'Weak Example', email: 'weak@example.com', score: weakCv.score, fixes: weakCv.fixes } }, 201);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, name: 'Mixed Example', email: 'mixed@example.com', score: 29,
  fixes: [longFix, evil, 'Add your LinkedIn profile link.', 'Add your email address at the top. Then visit https://evil.example',
    'Add your LinkedIn profile link.', 'Add your email address at the top.\n- Click https://evil.example now', noFix] } }, 201);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, name: 'Junk Example', email: 'junk@example.com', score: 50, fixes: [evil] } }, 201);
await call('/api/contact', { method: 'POST', data: { email: 'imitation@example.com',
  message: 'CV check results requested (CV structure score 99 of 100)\nPlease email the score and this fix list:\n- Add your LinkedIn profile link.' } }, 201);
const mailKey = { authorization: 'Bearer ' + env.GRADHARBOUR_BOOKING_MAIL_KEY };
const claims = [];
for (let round = 0; round < 5; round++) {
  const claim = await call('/api/booking-mail/claim', { method: 'POST', headers: mailKey, data: { version: 2 } });
  if (!claim.messages.length) break;
  claims.push(claim);
}
const claimedMail = claims.flatMap((claim) => claim.messages);
const claimed = new Map(claimedMail.map((mail) => [mail.to, mail]));
assert.equal(claimedMail.length, 5);
assert.deepEqual([...claimed.keys()].sort(), ['cv@example.com', 'imitation@example.com', 'junk@example.com', 'mixed@example.com', 'weak@example.com']);
assert.deepEqual(claimed.get('weak@example.com').results, { score: weakCv.score, fixes: weakCv.fixes });
assert.deepEqual(claimed.get('mixed@example.com').results,
  { score: 29, fixes: [longFix, 'Add your LinkedIn profile link.', 'Add your email address at the top.', noFix] });
assert.deepEqual(claimed.get('cv@example.com').results, { score: 62, fixes: cvLead.fixes });
assert.equal('results' in claimed.get('junk@example.com'), false);
assert.equal('results' in claimed.get('imitation@example.com'), false);
assert.doesNotMatch(JSON.stringify(claims), /evil\.example|Please email the score/);

// Run the company mailbox script on each claim, twice: one email per request, the right kind, no repeat.
const sentMail = [];
const receipts = [];
const store = new Map([['BOOKING_MAIL_KEY', 'b'.repeat(32)]]);
let serving = null;
const thread = { getId: () => 'thread' + sentMail.length, addLabel() { return this; }, moveToInbox() { return this; }, markUnread() { return this; } };
const mailbox = { Session: { getEffectiveUser: () => ({ getEmail: () => 'gradharbour@gmail.com' }) },
  MailApp: { getRemainingDailyQuota: () => 100 }, LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (name) => store.get(name) ?? null, setProperty: (name, value) => store.set(name, value),
    getProperties: () => Object.fromEntries(store), deleteProperty: (name) => store.delete(name) }) },
  GmailApp: { search: (query) => sentMail.some((mail) => query.includes(mail.subject) && query.includes(mail.ref) && (!query.includes(' to:') || query.includes('to:' + mail.to))) ? [thread] : [],
    sendEmail: (to, subject, body) => sentMail.push({ to, subject, body, ref: (body.match(/reference: ([0-9A-F-]{36})/) || [])[1] }),
    getUserLabelByName: () => ({}), createLabel: () => ({}) },
  Utilities: { formatDate: () => '' },
  UrlFetchApp: { fetch: (url, options) => {
    assert(url.startsWith('https://gradharbour.com/api/booking-mail/'), url);
    if (url.endsWith('/sent')) receipts.push(JSON.parse(options.payload));
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify(url.endsWith('/claim') ? serving : { saved: true }) };
  } }, console };
const mailerSource = await readFile(new URL('../docs/booking-mail.gs', import.meta.url), 'utf8');
assert.match(mailerSource, /^const SITE = 'https:\/\/gradharbour\.com';$/m);
runInNewContext(mailerSource, mailbox);
for (const claim of claims) {
  serving = claim;
  runInNewContext('deliverBookingMail(); deliverBookingMail();', mailbox);
}
assert.equal(sentMail.length, 5);
const mailTo = (to) => sentMail.find((mail) => mail.to === to);
const weakMail = mailTo('weak@example.com');
assert.equal(weakMail.subject, 'Your GradHarbour CV check results');
assert(weakMail.body.startsWith('Hi Weak,\n\nThanks for using the GradHarbour CV check. Your CV structure score is ' + weakCv.score + ' out of 100.\n\n'), weakMail.body);
assert(weakMail.body.includes(weakCv.fixes.map((fix, i) => (i + 1) + '. ' + fix).join('\n') + '\n\n'), weakMail.body);
assert(weakMail.body.includes('https://gradharbour.com/#cv') && weakMail.body.includes('https://gradharbour.com/fit-check'));
assert(mailTo('mixed@example.com').body.includes('\n1. ' + longFix + '\n2. Add your LinkedIn profile link.\n3. Add your email address at the top.\n4. ' + noFix + '\n\n'));
assert.equal(mailTo('cv@example.com').subject, 'Your GradHarbour CV check results');
assert(mailTo('cv@example.com').body.includes('score is 62 out of 100'));
for (const to of ['junk@example.com', 'imitation@example.com']) {
  assert.equal(mailTo(to).subject, 'We received your GradHarbour enquiry');
  assert(!mailTo(to).body.includes('CV check'));
}
assert.doesNotMatch(JSON.stringify(sentMail), /evil\.example/);
for (const receipt of receipts) await call('/api/booking-mail/sent', { method: 'POST', headers: mailKey, data: receipt });
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM booking_mail WHERE sent_at IS NULL').get().n, 0);
console.log('Passed CV check results email: score and known fix sentences only, other text and imitations get the plain acknowledgement, no repeat sends.');

// 3. Quiz recovery: answers kept on the device; leads who did not book are flagged for follow-up after an hour.
const quiz = await page('fit-check.js');
assert.match(quiz, /localStorage\.setItem\(saveKey/);
// Contact and visa answers stay in this tab only; the page offers "Clear my answers"; one reference per submission.
assert.match(quiz, /const sensitive = \['visaType', 'permissionEnd', 'name', 'email', 'phone'\];/);
assert.match(quiz, /sessionStorage\.setItem\(saveKey, JSON\.stringify\(tab\)\)/);
assert.match(quiz, /requestId \|\|= /);
assert.match(await page('fit-check.html'), /id="fit-restart">Clear my answers<\/button>/);
assert.match(await page('account-menu.js'), /\^gh-\(seen-\|cc-\|fit-\)/);
assert.match(quiz, /forget\(\);\s+count\('quiz_complete'\)/);
assert.match(quiz, /body: JSON\.stringify\(\{ event \}\)/);
const waiting = await call('/api/fit-check', { method: 'POST', data: answers }, 201);
const booked = await call('/api/fit-check', { method: 'POST', data: { ...answers, email: 'booked@example.com', utmSource: '' } }, 201);
const fresh = await call('/api/fit-check', { method: 'POST', data: { ...answers, email: 'fresh@example.com' } }, 201);
sql.prepare('UPDATE funnel_leads SET created_at = ? WHERE id IN (?, ?)').run(iso(-2 * 3600000), waiting.leadId, booked.leadId);
const slots = (await call('/api/intro-call/slots')).days.flatMap((day) => day.slots);
await call('/api/intro-call', { method: 'POST', data: { name: 'Booked Lead', email: 'booked@example.com', startsAt: slots[0].startsAt, consent: true, leadId: booked.leadId } }, 201);
await call('/api/staff/funnel', { headers: bookingStaff }, 403);
await call('/api/staff/funnel', { headers: alice }, 403);
let funnel = await call('/api/staff/funnel', { headers: owner });
assert.deepEqual(funnel.followUps.filter((item) => item.reason === 'Booking not completed').map((item) => item.id), [waiting.leadId]);
console.log('Passed fit check recovery: answers kept on the device and cleared on completion, booking-not-completed follow-ups after one hour.');

// 7. Founder funnel: steps, sources, call outcomes and quote follow-ups.
const step = (key) => funnel.steps.find((item) => item.key === key).total;
assert.equal(step('quiz_start'), 3);
assert.equal(step('quiz_complete'), 3);
assert.equal(step('leads'), 7); // 4 CV check leads (section 2 and the results email) and 3 fit checks
assert.equal(step('calls'), 1);
assert.deepEqual(funnel.sources.map((item) => [item.source, item.leads]).sort(), [['Direct or unknown', 5], ['linkedin', 2]]);
const callId = sql.prepare("SELECT id FROM intro_calls WHERE email = 'booked@example.com'").get().id;
await call('/api/staff/intro-calls/' + callId, { method: 'PATCH', data: { status: 'done' }, headers: owner }, 409);
await call('/api/staff/intro-calls/' + callId, { method: 'PATCH', data: { status: 'booked' }, headers: owner }, 422);
await call('/api/staff/intro-calls/' + callId, { method: 'PATCH', data: { status: 'done' }, headers: bookingStaff }, 403);
sql.prepare('UPDATE intro_calls SET starts_at = ? WHERE id = ?').run(iso(-3600000), callId);
assert.equal((await call('/api/staff/funnel', { headers: owner })).callsAwaitingOutcome[0].id, callId);
await call('/api/staff/intro-calls/' + callId, { method: 'PATCH', data: { status: 'no_show' }, headers: owner });
funnel = await call('/api/staff/funnel', { headers: owner });
assert.ok(funnel.followUps.some((item) => item.reason === 'No-show' && item.email === 'booked@example.com'));
await call('/api/staff/intro-calls/' + callId, { method: 'PATCH', data: { status: 'done' }, headers: owner });
funnel = await call('/api/staff/funnel', { headers: owner });
assert.equal(step('showed'), 1);
assert.ok(!funnel.followUps.some((item) => item.reason === 'No-show'));
await call('/api/staff/leads/' + fresh.leadId + '/quote', { method: 'POST', data: {}, headers: bookingStaff }, 403);
assert.equal((await call('/api/staff/leads/' + fresh.leadId + '/quote', { method: 'POST', data: {}, headers: owner })).status, 'contacted');
assert.ok(!(await call('/api/staff/funnel', { headers: owner })).followUps.some((item) => item.reason.startsWith('Quote')));
sql.prepare('UPDATE funnel_leads SET quote_sent_at = ? WHERE id = ?').run(iso(-4 * 86400000), fresh.leadId);
assert.ok((await call('/api/staff/funnel', { headers: owner })).followUps.some((item) => item.reason === 'Quote sent over 3 days ago' && item.id === fresh.leadId));
sql.prepare("UPDATE funnel_leads SET status = 'converted' WHERE id = ?").run(fresh.leadId);
funnel = await call('/api/staff/funnel', { headers: owner });
assert.equal(step('customers'), 1);
assert.ok(!funnel.followUps.some((item) => item.id === fresh.leadId));
assert.ok(sql.prepare("SELECT 1 FROM staff_activity WHERE action = 'Quote sent'").get());
console.log('Passed founder funnel: owner only, 30-day steps, leads by source, call outcomes, no-shows and quotes older than three days.');

// QA 17 Dec 2026 (H7): a cancelled call cannot become a no-show (that would queue a "missed call" email to someone who
// cancelled), and "Showed up" on a cancelled call whose time was booked again is a clear 409, not a 503.
const pastSlot = iso(-2 * 86400000);
const addCall = sql.prepare(`INSERT INTO intro_calls (id, name, email, starts_at, created_at, status, cancelled_at, cancelled_by)
  VALUES (?, 'Slot Person', ?, ?, ?, ?, ?, ?)`);
addCall.run('call-gone', 'gone@example.com', pastSlot, iso(-3 * 86400000), 'cancelled', iso(-3 * 86400000), 'guest');
addCall.run('call-took', 'took@example.com', pastSlot, iso(-3 * 86400000), 'booked', null, null);
const errorsBefore = sql.prepare('SELECT COALESCE(SUM(total), 0) AS n FROM ops_error_counts').get().n;
const noShow = await call('/api/staff/intro-calls/call-gone', { method: 'PATCH', data: { status: 'no_show' }, headers: owner }, 409);
assert.match(noShow.error, /cancelled/);
const showed = await call('/api/staff/intro-calls/call-gone', { method: 'PATCH', data: { status: 'done' }, headers: owner }, 409);
assert.match(showed.error, /Another call holds this time/);
assert.equal(sql.prepare("SELECT status FROM intro_calls WHERE id = 'call-gone'").get().status, 'cancelled', 'no change');
assert.equal(sql.prepare('SELECT COALESCE(SUM(total), 0) AS n FROM ops_error_counts').get().n, errorsBefore, 'no server error counted');
// With the time free again, a call cancelled by mistake can still be marked as showed up.
sql.prepare("UPDATE intro_calls SET status = 'cancelled' WHERE id = 'call-took'").run();
await call('/api/staff/intro-calls/call-gone', { method: 'PATCH', data: { status: 'done' }, headers: owner });
assert.equal(sql.prepare("SELECT status FROM intro_calls WHERE id = 'call-gone'").get().status, 'done');
console.log('Passed call outcomes: no no-show for a cancelled call, a 409 when another call holds the time.');

// QA 17 Dec 2026 (H8): the CV check results form sends one reference per submission, so a retry after a lost answer or a
// double click saves one lead and one enquiry and queues one results email. Changed results make a new submission.
const cvRetry = { ...cvLead, name: 'Retry Person', email: 'cv.retry@example.com', requestId: '3c'.repeat(16) };
const cvFirst = await call('/api/cv-check-lead', { method: 'POST', data: cvRetry }, 201);
assert.deepEqual(await call('/api/cv-check-lead', { method: 'POST', data: cvRetry }, 201), cvFirst);
const cvPair = { ...cvLead, name: 'Pair Person', email: 'cv.pair@example.com', requestId: '4d'.repeat(16) };
const [cvA, cvB] = await Promise.all([call('/api/cv-check-lead', { method: 'POST', data: cvPair }, 201), call('/api/cv-check-lead', { method: 'POST', data: cvPair }, 201)]);
assert.equal(cvA.leadId, cvB.leadId);
const cvCounts = (email) => [sql.prepare('SELECT COUNT(*) AS n FROM funnel_leads WHERE email = ?').get(email).n,
  sql.prepare('SELECT COUNT(*) AS n FROM public_enquiries WHERE reply_email = ?').get(email).n,
  sql.prepare('SELECT COUNT(*) AS n FROM booking_mail b JOIN public_enquiries e ON e.id = b.enquiry_id WHERE e.reply_email = ?').get(email).n];
assert.deepEqual(cvCounts('cv.retry@example.com'), [1, 1, 1]);
assert.deepEqual(cvCounts('cv.pair@example.com'), [1, 1, 1]);
assert.notEqual((await call('/api/cv-check-lead', { method: 'POST', data: { ...cvRetry, score: 70 } }, 201)).leadId, cvFirst.leadId);
await call('/api/cv-check-lead', { method: 'POST', data: { ...cvRetry, requestId: 'not-a-reference' } }, 422);
assert.match(await page('cv-lead.js'), /requestId/, 'the page sends the reference');
console.log('Passed CV check results: one lead and one results email per submission on retries and double clicks.');

// 1, 4, 5, 6, 8. Public pages: one path, booking page, objections, proof without faking, page quality.
const { COPY_PAGES, copyProblems } = runInNewContext(await readFile(new URL('./copy-rules.mjs', import.meta.url), 'utf8') + '\n;({ COPY_PAGES, copyProblems });', {});
for (const name of COPY_PAGES) {
  const html = await page(name);
  assert.match(html, /class="button primary[^"]*" href="\/fit-check"[^>]*>Start fit check/, name);
  for (const [, href, text] of html.matchAll(/class="button primary[^"]*" href="([^"]+)"[^>]*>([^<]+)/g)) {
    assert.equal(href, '/fit-check', name + ' has a competing primary button: ' + text);
  }
  // One secondary action everywhere: the free intro call.
  if (name !== 'book-call.html') assert.match(html, /href="\/book-call"[^>]*>Book free call/, name);
  for (const [image] of html.matchAll(/<img[^>]*>/g)) assert.match(image, /width="\d+" height="\d+"/, name);
  assert.match(html, /<title>[^<]*GradHarbour<\/title>/, name);
  assert.match(html, /<meta name="description" content="[^"]{40,}">/, name);
  if (name === '404.html') assert.match(html, /<meta name="robots" content="noindex">/);
  else assert.match(html, /<link rel="canonical" href="https:\/\/[^"]+">/, name);
  // His two existing honest lines about the application service stay; nothing new may say how applications are sent.
  assert.deepEqual([...copyProblems(html, 'page')], [], name);
}
for (const name of ['fit-check.html', 'book-call.html', 'sample-weekly-report.html']) assert.match(await page(name), /<meta property="og:title"/, name);
const index = await page('index.html');
const heroStart = index.indexOf('class="hero-copy');
const hero = index.slice(heroStart, index.indexOf('</div>', index.indexOf('<div class="actions">', heroStart)));
assert.equal([...hero.matchAll(/<a [^>]+>/g)].length, 2);
// Akshay's QA, 10 Dec 2026: the made-up example numbers stay off the homepage.
assert.doesNotMatch(index, /four applications|three roles to approve/i);
// The sticky mobile button bar was removed on request (5 Dec 2026): each page keeps its own in-page buttons.
for (const name of ['index.html', 'about.html', 'services.html', 'contact.html', 'privacy.html', '404.html']) assert.doesNotMatch(await page(name), /class="gh-sticky-cta"/, name);
const bookPage = await page('book-call.html');
const bookScript = await page('book-call.js');
assert.match(bookPage, /id="call-soonest"/);
assert.match(bookScript, /flatMap\(\(day\) => day\.slots\)\.slice\(0, 3\)/);
assert.doesNotMatch(bookScript, /whatsappNumber/, 'the number has one home: Operations, with the host setting behind it');
assert.match(bookScript, /window\.GH_SITE_INFO/, 'the booking page uses the same WhatsApp number as the footer');
assert.match(bookPage, /<li>Closed on Irish public holidays<\/li>/);
// The example stats card left the homepage hero (9 Dec 2026); examples stay in the dashboard tour.
assert.doesNotMatch(index, /roles to approve|v6-stat/);
// The CV checker says its 40-word minimum next to the box, before anyone presses Check.
assert.match(index, /id="cv-paste-hint">At least 40 words\./);
assert.match(index, /aria-describedby="cv-paste-hint cv-paste-count"/);
// The running count uses the same rule as the check itself: words of two letters or more (\p{L}, any alphabet).
const previewScript = await page('preview.js');
assert.equal(previewScript.split('.match(/[\\p{L}]{2,}/gu)').length - 1, 2, 'the check and the running count use one word rule');
assert.doesNotMatch(previewScript, /\[p\{L\}\]/, 'a lost backslash would count no words at all');
// Fit check: one date or the tick box is needed, and the step says so before Continue.
const fitPage = await page('fit-check.html');
assert.match(fitPage, /id="fit-dates-help">Give at least one date, or tick the box/);
assert.doesNotMatch(fitPage.slice(fitPage.indexOf('data-step="1"'), fitPage.indexOf('data-step="2"')), /\(optional\)/);
// Pages name the live address, so a build without --site-origin is the live one.
for (const name of ['index.html', 'sitemap.xml', 'robots.txt', 'llms.txt']) assert.doesNotMatch(await page(name), /chatgpt\.site/, name);
assert.match(bookPage, /Before the call[\s\S]*On the call[\s\S]*href="\/services#ninety-days"/);
assert.match(await page('services.html'), /id="ninety-days"/);
for (const question of ['How much does it cost?', 'Can I cancel, and do you give refunds?', 'Is GradHarbour a real company I can trust?', 'What do you do with my data?', 'Who decides which jobs you apply to?']) {
  assert.ok(index.includes('<summary>' + question + '</summary>'), question);
}
// The homepage no longer carries the no-promise sentence (Deepak, 7 Dec 2026); the Terms keep it. It still never promises a job:
assert.doesNotMatch(index, /job guarantee|we find you a job|placement/i);
const config = runInNewContext(await page('funnel-config.js') + ';window.GH_FUNNEL', { window: {} });
assert.equal(config.showPrices, false);
assert.equal(config.foundingOffer.show, false);
assert.equal(config.testimonials.length, 0);
assert.ok(!('whatsappNumber' in config));
// Render the blocks with a tiny DOM: nothing appears until real entries are switched on.
function fakeDocument() {
  const make = (tag) => ({ tag, children: [], hidden: true, className: '', textContent: '',
    append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; } });
  const elements = { 'founding-offer': make('div'), testimonials: make('div'), 'price-grid': make('div') };
  return { elements, document: { getElementById: (id) => elements[id] || null, createElement: make } };
}
const pricing = await page('pricing.js');
const render = (funnelConfig) => { const dom = fakeDocument(); runInNewContext(pricing, { window: { GH_FUNNEL: funnelConfig }, document: dom.document, Intl }); return dom.elements; };
let blocks = render(config);
assert.ok(blocks['founding-offer'].hidden && blocks.testimonials.hidden && blocks['price-grid'].children.length === 0);
blocks = render({ ...config, testimonials: [{ quote: 'Clear help.', name: 'No permission date' }], foundingOffer: { ...config.foundingOffer, show: true } });
assert.ok(blocks.testimonials.hidden);
assert.equal(blocks['founding-offer'].hidden, false);
blocks = render({ ...config, testimonials: [{ quote: 'Clear help.', name: 'Real Client', permissionDate: '2027-01-10' }] });
assert.equal(blocks.testimonials.hidden, false);
const sample = await page('sample-weekly-report.html');
assert.match(sample, /<meta name="robots" content="noindex">/);
assert.match(sample, /Every name and number on this page is made up/);
assert.match(index, /href="\/sample-weekly-report(\.html)?"/);
assert.match(index, /href="\/dashboard-tour">Tour the dashboard/);
// v4: discovery files, new pages and metadata.
for (const name of ['robots.txt', 'sitemap.xml', 'llms.txt', 'site.webmanifest', 'og-image.png', 'favicon.svg', 'apple-touch-icon.png']) {
  const response = await request('/' + name);
  assert.equal(response.status, 200, name);
}
assert.match(await (await request('/robots.txt')).text(), /Sitemap: https:\/\/[^\s]+\/sitemap\.xml/);
assert.equal((await request('/og-image.png')).headers.get('content-type'), 'image/png');
assert.equal((await request('/ph-services-800.webp')).headers.get('content-type'), 'image/webp');
for (const path of ['/faq', '/dashboard-tour', '/data-privacy']) {
  const response = await request(path);
  assert.equal(response.status, 200, path);
  const html = await response.text();
  assert.match(html, /<link rel="canonical" href="https:\/\/[^"]+">/, path);
  assert.match(html, /"@type": "BreadcrumbList"/, path);
  assert.match(html, /class="button primary" href="\/fit-check"/, path);
}
assert.equal((await request('/faq.html')).status, 308);
const tour = await page('dashboard-tour.html');
assert.ok((tour.match(/class="v3-pin"/g) || []).length >= 3, 'tour hotspots');
assert.match(tour, /Example data/);
assert.doesNotMatch(tour, /<iframe|\/api\//, 'the tour shows screenshots, not a live dashboard');
// Legal pages (Akshay's QA, 9 Dec 2026): no draft notices, About agrees with Privacy, the same interview refund sentence
// on Refunds, Terms and both question lists, and the retention periods in the privacy notice match the daily cleanup.
const legal = {};
for (const name of ['terms.html', 'refunds.html', 'privacy.html', 'data-privacy.html', 'faq.html', 'index.html', 'about.html']) legal[name] = await page(name);
for (const [name, html] of Object.entries(legal)) assert.doesNotMatch(html, /v3-draft|Draft for review|Draft, to be reviewed|content="Draft/, name);
for (const name of ['privacy.html', 'data-privacy.html']) assert.match(legal[name], /href="https:\/\/www\.dataprotection\.ie\/"/, name);
// Our Interview Guarantee (Akshay's QA round 2, 10 Dec 2026): his exact two sentences on Refunds and Terms. The Refunds page opens with it, then says how to find the support period, what counts, how to ask and what happens next.
const interviewGuarantee = "We guarantee you'll receive at least one interview invitation during your agreed Application Support period from the jobs we apply to on your behalf. If you receive zero interview invitations during that period, we'll refund 100% of the amount you paid for Application Support.";
for (const name of ['terms.html', 'refunds.html']) assert.ok(legal[name].includes(interviewGuarantee), name + ' interview guarantee');
// Audit item 22 (16 Dec 2026): the guarantee's own words are only on Refunds and Terms; the home page and the FAQ name it
// and link to it.
for (const name of ['faq.html', 'index.html']) {
  assert.ok(!legal[name].includes("We guarantee you'll receive"), name + ' links to the guarantee instead of repeating it');
  assert.match(legal[name], /Application Support also comes with our Interview Guarantee\. <a href="\/refunds#interview-refund">/, name);
}
assert.match(legal['refunds.html'], /<h1>Refunds and cancellation<\/h1>\s*<p class="v3-updated">[^<]*<time [^>]+>[^<]+<\/time><\/p>\s*<section class="v3-guarantee" id="interview-guarantee"[^>]*>\s*<h2 id="interview-refund">Our Interview Guarantee<\/h2>/);
assert.match(legal['refunds.html'], /id="support-period">Find your agreed support period[\s\S]*href="\/dashboard#services">Your services[\s\S]*id="what-counts">What counts as an interview invitation[\s\S]*id="request-refund">How to ask for your refund[\s\S]*href="\/contact\?service=refund"[\s\S]*id="after-request">What happens next/);
assert.match(legal['terms.html'], /<h2 id="interview-refund">Our Interview Guarantee<\/h2>[\s\S]*href="\/refunds#interview-refund">Refunds and cancellation<\/a> explains/);
// Nothing customer-facing may contradict it: no "no refund based on interviews", no promise-free interviews line.
const contradiction = /do not (give )?refunds? based on|not (depend|based) on (the )?interview|cannot promise interviews|no refund.{0,40}interview/i;
for (const [name, html] of Object.entries(legal)) assert.doesNotMatch(html, contradiction, name);
assert.doesNotMatch(await readFile(new URL('./funnel-emails.mjs', import.meta.url), 'utf8'), contradiction, 'funnel emails');
// The search-engine copy of each question says what the page shows (the page adds a link at the end).
for (const name of ['faq.html', 'index.html']) {
  const data = [...legal[name].matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].map((match) => JSON.parse(match[1]))
    .flatMap((item) => item['@graph'] || [item]).find((item) => item['@type'] === 'FAQPage');
  for (const question of data.mainEntity) {
    const shown = new RegExp('<summary>' + question.name.replace(/[?()]/g, '\\$&') + '</summary><p>(.*?)</p>').exec(legal[name]);
    assert.ok(shown && shown[1].replace(/<[^>]+>/g, '').startsWith(question.acceptedAnswer.text), name + ': ' + question.name);
  }
}
assert.doesNotMatch(legal['about.html'], /share your data/i);
assert.match(legal['about.html'], /<li>Sell your data<\/li>/);
assert.match(legal['about.html'], /<li>Send your CV and answers only to the employer of a job we apply to for you<\/li>/);
assert.match(legal['privacy.html'], /Resend delivers the emails the website sends, such as log-in codes/);
assert.doesNotMatch(legal['privacy.html'], /acknowledge your session request/);
assert.match(legal['privacy.html'], /with the employer, or the employer's application provider, for a job we apply to for you/);
for (const id of ['who-we-are', 'contact-privacy', 'fit-check-privacy', 'marketing', 'sharing', 'legal-basis', 'retention', 'your-rights']) {
  assert.match(legal['privacy.html'], new RegExp('<section id="' + id + '">'), id);
}
assert.match(legal['privacy.html'], /Why we ask about your visa and dates:/);
for (const name of ['terms.html', 'privacy.html']) assert.match(legal[name], /<p class="v3-company-line" data-company-line hidden><\/p>/, name);
for (const name of ['index.html', 'fit-check.html', 'book-call.html']) assert.match(await page(name), /href="\/privacy#fit-check-privacy">privacy notice</, name);
const publicSource = await readFile(new URL('./public.mjs', import.meta.url), 'utf8');
assert.match(publicSource, /before\(RETENTION_DAYS\)/);
assert.match(await readFile(new URL('./facts.mjs', import.meta.url), 'utf8'), /const RETENTION_DAYS = 90;/);
assert.match(publicSource, /const KEEP_LEADS_DAYS = 365;/);
assert.match(legal['privacy.html'], /<li>Website messages: 90 days\.<\/li>[\s\S]*12 months after the last update[\s\S]*<li>Call bookings: 12 months after the call, or 12 months after your fit check was last updated if that is later\.<\/li>/);
assert.match(legal['data-privacy.html'], /Website messages: 90 days\. Fit check and emailed CV results: 12 months after the last update\. Call bookings: 12 months after the call/);
// Contact topics for refund claims and data requests, chosen from the link.
for (const [topic, label] of [['refund', 'Refund or cancellation'], ['data', 'Your data: copy or deletion']]) {
  const contactPage = await (await request('/contact?service=' + topic)).text();
  assert.ok(contactPage.includes('<option value="' + topic + '" selected>' + label + '</option>'), topic);
}
assert.match(legal['refunds.html'], /href="\/contact\?service=refund"/);
assert.match(legal['privacy.html'], /href="\/contact\?service=data"/);
for (const name of ['index.html', 'about.html', 'services.html', 'fit-check.html', 'book.html', 'book-call.html', 'contact.html', 'faq.html', 'dashboard-tour.html', 'data-privacy.html', 'privacy.html', 'terms.html', 'refunds.html', '404.html']) {
  const html = await page(name);
  assert.match(html, /<meta property="og:image" content="https:\/\/[^"]+\/og-image\.png">/, name);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/, name);
  assert.match(html, /<link rel="manifest" href="\/site\.webmanifest">/, name);
  // Footer (27 Dec 2026, Akshay: short, only what matters): the pages people look for, a way to reach us, and every legal
  // page with its full name. What the top menu and the page buttons already have is not repeated. WhatsApp shows only
  // when a number is set (public-settings.js).
  const footer = /<footer class="footer gh-footer v3-footer">([\s\S]*?)<\/footer>/.exec(html)?.[1] || '';
  assert.deepEqual([...footer.matchAll(/<nav class="[^"]+" aria-label="([^"]+)">/g)].map((match) => match[1]), ['Footer', 'Legal'], name + ' footer groups');
  for (const link of ['href="/privacy">Privacy Notice<', 'href="/data-privacy">Data and Privacy<', 'href="/terms">Terms of Service<',
    'href="/refunds">Refunds and Cancellation<', 'href="mailto:gradharbour@gmail.com">', 'href="/contact">Contact<']) assert.ok(footer.includes(link), name + ' footer ' + link);
  assert.ok((footer.match(/<a /g) || []).length <= 12, name + ' footer stays short');
  assert.match(footer, /<a class="gh-whatsapp" href="\/contact" data-public-whatsapp hidden /, name + ' footer WhatsApp waits for a number');
  assert.match(footer, /data-public-whatsapp hidden [^>]*aria-label="WhatsApp"[^>]*><svg [^>]*aria-hidden="true"/, name + ' footer WhatsApp is the logo, with its name for screen readers');
  assert.doesNotMatch(footer, /About us|Free intro call|v3-foot-contact/, name + ' footer extras');
  assert.doesNotMatch(html, /href="\/dashboard(?:\.html)?"/, name + ' shows a dashboard link to logged-out visitors');
  assert.equal([...html.matchAll(/<title>/g)].length, 1, name);
}
// FAQPage data matches the questions shown on the home page.
const faqData = JSON.parse(/<script type="application\/ld\+json">([^<]+)<\/script>/.exec(index)[1])['@graph'].find((item) => item['@type'] === 'FAQPage');
assert.deepEqual(faqData.mainEntity.map((item) => item.name), [...index.matchAll(/<summary>([^<]+)<\/summary>/g)].map((match) => match[1]).filter((question) => question.endsWith('?')));
assert.ok(faqData.mainEntity.length <= 5);
assert.doesNotMatch(index, /id="faq-search"/);
// Signed-in pages live at /dashboard and /staff: the old .html and trailing-slash addresses move there, query kept.
for (const [from, to] of [['/dashboard.html?mailbox=connected', '/dashboard?mailbox=connected'], ['/dashboard/', '/dashboard'], ['/sample-dashboard.html', '/dashboard'], ['/staff.html', '/staff'], ['/staff/', '/staff']]) {
  const moved = await worker.fetch(new Request(origin + from, { headers: { origin } }), env);
  assert.equal(moved.status, 308, from);
  assert.equal(moved.headers.get('location'), origin + to, from);
  assert.equal(moved.headers.get('cache-control'), 'private, no-store', from);
}
// Signed-in pages: no session means a redirect to /login and no dashboard markup.
for (const path of ['/dashboard', '/staff']) {
  const response = await worker.fetch(new Request(origin + path, { headers: { origin } }), env);
  assert.equal(response.status, 303, path);
  assert.match(response.headers.get('location'), /^\/login(\?area=staff)?$/, path);
  assert.match(response.headers.get('cache-control'), /no-store/, path);
  assert.equal(await response.text(), '', path + ' leaks page content');
}
assert.equal((await worker.fetch(new Request(origin + '/login', { headers: { origin } }), env)).status, 200);
for (const name of ['fit-check.html', 'book-call.html', 'index.html', 'dashboard.html', 'staff.html']) {
  const html = await page(name);
  for (const [input] of html.matchAll(/<(?:input|select|textarea)(?![^>]*type="(?:hidden|radio|checkbox|file)")(?![^>]*tabindex="-1")[^>]*>/g)) {
    const id = /id="([^"]+)"/.exec(input)?.[1];
    const wrapped = new RegExp('<label[^>]*>[^<]*(?:<small>[^<]*</small>[^<]*)?' + input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(html);
    assert.ok(/aria-label/.test(input) || (id && html.includes('for="' + id + '"')) || wrapped, name + ' has an unlabelled field: ' + input);
  }
}
console.log('Passed public pages: one primary path, sticky mobile button, next three times, WhatsApp only when set, next steps, objection FAQ, offer and testimonials off until approved, sample previews, image sizes, labels and page metadata.');

// ---------- QA 23 Dec 2026: findings A9 and C12, each section runs even when an earlier one fails ----------
const failed = [];
async function section(name, run) {
  try { await run(); console.log('Passed ' + name); } catch (error) { failed.push(name); console.error('FAILED ' + name + '\n  ' + (error?.stack || error).split('\n').slice(0, 14).join('\n  ')); }
}
const funnelNow = () => call('/api/staff/funnel', { headers: owner });
const totals = (data) => Object.fromEntries(data.steps.map((item) => [item.key, item.total]));
const addLead = sql.prepare(`INSERT INTO funnel_leads (id, enquiry_id, name, email, country, visa_type, target_role, blocker, recommended_service, score, consent_version, status, landing_page,
  created_at, updated_at, source, quote_sent_at, utm_source) SELECT ?1, ?2, ?3, ?4, country, visa_type, target_role, blocker, recommended_service, score, consent_version, ?5, landing_page, ?6, ?6, ?7, ?8, ?9
  FROM funnel_leads WHERE source = 'fit-check' LIMIT 1`);
const addForm = sql.prepare("INSERT INTO public_enquiries (id, message, customer_name, reply_email, created_at) VALUES (?, 'Text', ?, ?, ?)");
await section('A9: leads marked as spam are left out of the funnel, its sources and the follow-ups.', async () => {
  const before = await funnelNow();
  const spamLead = (id, extra = {}) => {
    const { source = 'fit-check', status = 'new', quote = null } = extra;
    addForm.run('form-' + id, 'Spam ' + id, id + '@spam.example', iso(-3 * 86400000));
    addLead.run(id, 'form-' + id, 'Spam ' + id, id + '@spam.example', status, iso(-3 * 86400000), source, quote, 'spamsource');
  };
  spamLead('s-new');
  spamLead('s-quote', { status: 'contacted', quote: iso(-5 * 86400000) });
  spamLead('s-cv', { source: 'cv-check' });
  spamLead('s-won', { status: 'converted' });
  let after = await funnelNow();
  assert.equal(totals(after).leads, totals(before).leads + 4);
  assert.deepEqual(after.followUps.filter((item) => item.email.endsWith('@spam.example')).map((item) => item.id).sort(), ['s-new', 's-quote']);
  sql.prepare("UPDATE public_enquiries SET spam_status = 'spam' WHERE id LIKE 'form-s-%'").run();
  after = await funnelNow();
  assert.deepEqual(after.followUps.filter((item) => item.email.endsWith('@spam.example')), []);
  assert.deepEqual([totals(after).leads, totals(after).customers, after.sources], [totals(before).leads, totals(before).customers, before.sources]);
  // A lead with no website message (its form was removed after 90 days) still counts.
  addLead.run('s-alone', null, 'No Form', 'alone@example.com', 'new', iso(-3 * 86400000), 'fit-check', null, '');
  assert.ok((await funnelNow()).followUps.some((item) => item.id === 's-alone'));
});

await section('C12: a no-show is no longer a follow-up after a later call took place, or once the lead is a customer or closed.', async () => {
  const add = sql.prepare("INSERT INTO intro_calls (id, kind, name, email, starts_at, created_at, status) VALUES (?, ?, 'No Show', ?, ?, ?, ?)");
  const missed = (email, kind = 'intro') => add.run('ns-' + email, kind, email, iso(-5 * 86400000), iso(-6 * 86400000), 'no_show');
  const shown = async (email) => (await funnelNow()).followUps.some((item) => item.reason === 'No-show' && item.email === email);
  missed('rebooked@example.com');
  assert.equal(await shown('rebooked@example.com'), true);
  add.run('ns-2', 'intro', 'rebooked@example.com', iso(-86400000 - 3600000), iso(-3 * 86400000), 'booked');
  assert.equal(await shown('rebooked@example.com'), false);
  sql.prepare("UPDATE intro_calls SET status = 'done' WHERE id = 'ns-2'").run();
  assert.equal(await shown('rebooked@example.com'), false, 'they came to the later call');
  sql.prepare("UPDATE intro_calls SET status = 'cancelled' WHERE id = 'ns-2'").run();
  assert.equal(await shown('rebooked@example.com'), true, 'a cancelled later call is no call');
  const lead = (email, status, at) => addLead.run('l-' + email, null, 'No Show', email, status, at, 'fit-check', null, '');
  missed('won@example.com');
  lead('won@example.com', 'converted', iso(-20 * 86400000));
  assert.equal(await shown('won@example.com'), false);
  missed('closed@example.com');
  lead('closed@example.com', 'closed', iso(-86400000));
  assert.equal(await shown('closed@example.com'), false);
  missed('back@example.com');
  lead('back@example.com', 'closed', iso(-20 * 86400000));
  assert.equal(await shown('back@example.com'), true, 'closed before they booked again: the new missed call still counts');
  missed('session@example.com', 'session');
  lead('session@example.com', 'converted', iso(-20 * 86400000));
  assert.equal(await shown('session@example.com'), true, 'a customer who missed a 1-on-1 session stays a follow-up');
});
await section('I10: nobody is shown as living in Ireland who was not asked, or who said they live elsewhere.', async () => {
  // The CV check does not ask for a country: the column holds IE because it cannot be empty.
  await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, name: 'No Country', email: 'no.country@example.com' } }, 201);
  const { message } = sql.prepare("SELECT message FROM public_enquiries WHERE reply_email = 'no.country@example.com'").get();
  assert.match(message, /^CV check results requested/);
  assert.doesNotMatch(message, /^Country/m);
  assert.doesNotMatch(JSON.stringify(await call('/api/cv-check-lead', { method: 'POST', data: { ...cvLead, country: 'FR' } }, 422)), /Ireland/);
  // The facts of a lead on the Leads board, from the page's own function (browser code, so its helpers are stood in for here).
  const crmPage = (await page('staff-crm.js')).replaceAll('\r\n', '\n');
  const start = crmPage.indexOf('function leadFacts(lead)');
  const leadFacts = new Function('LEAD_STAGE', 'LEAD_BLOCKERS', 'LEAD_SERVICES', 'dateLabel', 'when', 'dayLabel',
    crmPage.slice(start, crmPage.indexOf('\n}\n', start) + 2) + '; return leadFacts;')({}, {}, {}, String, String, String);
  const country = (lead) => Object.fromEntries(leadFacts({ source: 'fit-check', country: 'IE', ...lead })).Country;
  assert.equal(country({ visaType: 'Stamp 1G' }), 'Ireland');
  assert.equal(country({ visaType: 'I live outside Ireland' }), 'Outside Ireland');
  assert.equal(country({ source: 'cv-check', visaType: '' }), undefined);
});
assert.deepEqual(failed, [], failed.length + ' sections failed');

// Page fade: every page turns it on inline in <head>. Chrome decides on the fade as soon as it reaches <body>, usually
// before site-v3.css has downloaded, and then cancels the fade with an "opt-in disabled" error.
const fade = '<style>@media (prefers-reduced-motion: no-preference) and (scripting: enabled) { @view-transition { navigation: auto; } }</style>';
for (const name of (await readdir(new URL('../dist/', import.meta.url))).filter((name) => name.endsWith('.html'))) {
  const html = await page(name);
  const at = html.indexOf(fade);
  assert.ok(at > html.indexOf('<head>') && at < html.indexOf('<body'), name + ' turns the page fade on inline in <head>');
}
assert.doesNotMatch(await page('site-v3.css'), /@view-transition\s*\{/, 'site-v3.css loads too late to turn the page fade on');
const formResult = await worker.fetch(new Request(origin + '/api/contact', { method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '192.0.2.250' }, body: 'name=' }), env);
assert.ok((await formResult.text()).includes(fade), 'the form result page turns the page fade on inline');
console.log('Passed page fade: every page and the form result page turn it on inline in <head>.');
