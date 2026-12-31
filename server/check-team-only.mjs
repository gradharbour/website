import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// How we find jobs and apply is ours alone (Deepak, 23 Dec 2026: "dont display applyjet name to customer dashboard its our
// secret automation for appplying job", "no where on frontend website mentions that we apply jobs using ai").
// 1 the scripts and styles of the team's page are for the team only, and nothing the public pages need is locked;
// 2 no file and no answer that a visitor or a customer can read names the team's tools; 3 no public page says that AI or a
// robot applies, and none claims that we use no software, which would be untrue. Synthetic people only.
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
const mails = [];
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com',
  MAIL: { async send(message) { mails.push(message); return { messageId: 'm' }; } } };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
let ip = 0;
const ask = (path, { method = 'GET', data, headers = {} } = {}) => worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers,
  'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
const owner = person('owner');
for (const id of ['owner', 'akshay', 'bea', 'gone', 'cara']) assert.equal((await ask('/api/account', { method: 'POST', headers: person(id) })).status, 200);
const grant = async (id, role, enabled = true) => assert.equal((await ask('/api/staff/access', { method: 'PUT', headers: owner, data: { email: id + '@example.com', role, enabled } })).status, 200);
await grant('akshay', 'admin');
await grant('bea', 'bookings');
await grant('gone', 'admin');
await grant('gone', 'admin', false);

// ---------- 1. The team's files ----------
const dist = new URL('../dist/', import.meta.url);
const files = (await readdir(dist, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name);
const text = new Map();
for (const name of files) if (/\.(html|m?js|css|txt|xml|svg|webmanifest|json)$/.test(name)) text.set(name, await readFile(new URL(name, dist), 'utf8'));
const NAMED = { html: [/\s(?:href|src|data-src|data-poster)="\/?([A-Za-z0-9._-]+)(?:\?[^"]*)?"/g], css: [/url\("?\/([A-Za-z0-9._-]+)"?\)/g],
  js: [/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]\.?\/([A-Za-z0-9._-]+)['"]/g] };
const names = (name) => (NAMED[name.split('.').pop().replace('mjs', 'js')] || []).flatMap((pattern) => [...text.get(name).matchAll(pattern)].map((match) => match[1]))
  .filter((other) => files.includes(other) && !other.endsWith('.html'));
const reach = (pages) => {
  const seen = new Set();
  const visit = (name) => { if (!seen.has(name)) { seen.add(name); names(name).forEach(visit); } };
  pages.forEach(visit);
  return seen;
};
const pages = files.filter((name) => name.endsWith('.html')), TEAM = ['staff.html', 'staff-app.html']; // the two pages of the team: Operations and the ApplyJet app
const open = reach(pages.filter((name) => !TEAM.includes(name)));
const team = new Set([...reach(TEAM)].filter((name) => !TEAM.includes(name) && !open.has(name)));
for (const name of files) if (/^staff[-.]/.test(name) && !TEAM.includes(name)) team.add(name);
assert.ok(team.size > 25 && team.has('staff.js') && team.has('staff-premium.css') && team.has('application-operations.js'), 'the files of the team page were found');
for (const name of team) assert.ok(!open.has(name), name + ' is a file of the team, so no public page may use it');
const outsiders = [['a visitor', {}], ['a customer', person('cara')], ['somebody who left the team', person('gone')]];
const insiders = [['an owner', owner], ['an admin', person('akshay')], ['a bookings teammate', person('bea')]];
for (const name of team) {
  let etag;
  for (const [who, headers] of insiders) {
    const response = await ask('/' + name, { headers });
    assert.equal(response.status, 200, who + ' gets ' + name);
    assert.match(response.headers.get('cache-control'), /^private\b/, name + ' may only be kept by the browser of ' + who);
    etag = response.headers.get('etag');
    assert.equal(await response.text(), (await (await ask('/' + name, { headers: owner })).text()));
  }
  const version = '/' + name + '?v=' + etag.replaceAll('"', '');
  const kept = await ask(version, { headers: owner });
  assert.equal(kept.headers.get('cache-control'), 'private, max-age=31536000, immutable', 'a teammate loads ' + name + ' once per release');
  assert.equal((await ask('/' + name, { headers: { ...owner, 'if-none-match': etag } })).status, 304);
  for (const [who, headers] of outsiders) {
    for (const [path, extra] of [['/' + name, {}], [version, {}], ['/' + name, { 'if-none-match': etag }]]) {
      const response = await ask(path, { headers: { ...headers, ...extra } });
      assert.equal(response.status, 404, who + ' does not get ' + path);
      assert.equal(response.headers.get('etag'), null);
      assert.ok(!/immutable|max-age=[1-9]/.test(response.headers.get('cache-control')), 'the refusal is not kept, so the file is there after the log-in');
      assert.match(response.headers.get('content-type'), /text\/html/, 'the same page as for a file that does not exist');
    }
  }
  assert.equal((await ask('/' + name, { method: 'HEAD' })).status, 404);
}
for (const name of open) if (!name.endsWith('.html')) assert.equal((await ask('/' + name)).status, 200, name + ' is needed by a public page or the customer dashboard');
console.log(`Passed the files: ${team.size} of the team are locked, ${open.size} of the public pages are open.`);

// ---------- 2. Nobody outside the team reads the name of a tool ----------
const TOOLS = /apply[\s_-]?desk|apply[\s_-]?jet|auto-?pilot/i;
for (const [name, content] of text) {
  if (team.has(name) || TEAM.includes(name)) continue;
  const found = content.split('\n').findIndex((line) => TOOLS.test(line));
  assert.equal(found, -1, `${name}:${found + 1} names a tool of the team: ${content.split('\n')[found]?.trim().slice(0, 160)}`);
}
const at = new Date().toISOString();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('cara', 'cv-cara', 'cv.pdf', 10, ?)").run(at);
sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES ('svc-cara', 'cara', 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run(day(-9), day(30), at, at);
sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, started_at, version, updated_by, updated_at) VALUES ('cara', 1, ?1, 1, 'owner@example.com', ?1)").run(at);
const states = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed'];
for (const [index, state] of states.entries()) {
  const sent = state === 'applied' || state === 'reply';
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, decided_at, created_at) VALUES (?, 'cara', 'Globex', 'Data Analyst', 'Dublin', ?, '', ?, ?, ?)")
    .run('m' + index, 'https://jobs.example/' + index, state === 'ready-to-decide' ? 'pending' : state === 'closed' ? 'declined' : 'approved', state === 'ready-to-decide' ? null : at, at);
  sql.prepare('INSERT INTO applydesk_queue (match_id, candidate_id, state, reason, note, state_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('m' + index, 'cara', state, state === 'needs-person' ? 'unreadable' : null, '', at, at);
  if (sent) {
    sql.prepare("INSERT INTO applications (id, match_id, status, submitted_on, evidence_url, notes, created_at, updated_at) VALUES (?, ?, 'submitted', ?, 'https://jobs.example/proof', '', ?, ?)")
      .run('m' + index, 'm' + index, day(-1), at, at);
    sql.prepare('INSERT INTO automation_state (key, value, updated_at) VALUES (?, ?, ?)').run('applydesk-self-applied:m' + index, '1', at);
  }
}
// What the team and its tools did is in the activity log with the names of the tools; the customer's copy says it without them.
for (const [index, action] of ['Apply Desk took a role', 'ApplyJet moved a role to ready-to-apply', 'Changed the autopilot'].entries()) {
  sql.prepare(`INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id)
    VALUES (?, 'agent', 'agent:applyjet', '', ?, 'cara', ?, 'cara')`).run('T-' + index, action, at);
}
// A teammate's or a tool's own words can name a tool: an old message ("Please update your details for Apply Desk" was sent until
// 23 Dec 2026), a reply, a note on a role, an application or an employer email. What the customer reads says "our team" instead.
sql.prepare('INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) VALUES (?1, ?2, ?3, ?4, ?5, ?4)')
  .run('old-ask', 'cara', 'Please update your details for Apply Desk', at, 'Apply Desk needs your phone number.\nApplyJet starts after that. Ask ApplyDesk.');
sql.prepare("INSERT INTO support_replies (message_id, reply, created_at, actor_email) VALUES ('old-ask', 'Apply Desk needs your phone number.\nApplyJet starts after that. Ask ApplyDesk.', ?, 'owner@example.com')").run(at);
sql.prepare("UPDATE matches SET notes = 'ApplyJet: strong fit, found by apply-desk' WHERE candidate_id = 'cara'").run();
sql.prepare("UPDATE applications SET notes = 'Sent with Apply Desk'").run();
sql.prepare(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, sender, subject, received_at, added_by, created_at)
  VALUES ('u5', 'm5', 'cara', 'email', 'received', 'jobs@globex.example', 'Thank you for applying with Apply Desk', ?1, 'agent:applyjet', ?1)`).run(at);
// The papers of an application (cover letter, interview preparation, calendar entry) are made for the role m4: the engine's work and its application have the id of their role.
sql.prepare("UPDATE applications SET status = 'interview', first_interview_at = ? WHERE id = 'm4'").run(at);
sql.prepare(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, cv_id, cover_text)
  VALUES ('m4', 'cara', 'globex', ?, 'submitted', '', 1, ?, 'cv-cara', 'Dear team, I would like to join Globex.')`)
  .run(JSON.stringify({ company: 'Globex', role: 'Data Analyst', url: 'https://jobs.example/4', required: ['SQL'] }), at);
sql.prepare("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject, meeting_json) VALUES ('m4', 'p4', 'interview', ?, 'Interview', ?)")
  .run(at, JSON.stringify({ start: day(3) + 'T10:00:00.000Z', end: day(3) + 'T10:45:00.000Z', timeZone: 'Europe/Dublin', format: 'Video call', location: '', link: '', deadline: null }));
const asked = await ask('/api/staff/candidates/cara/details-checklist/ask', { method: 'POST', headers: owner });
assert.equal(asked.status, 200, await asked.clone().text());
assert.ok(mails.some((mail) => mail.to === 'cara@example.com'), 'the customer was asked for the missing details');
sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('cara', 'active', 1, 'cv-cara', ?, ?)").run(JSON.stringify({
  name: 'Cara Test', roles: 'Data Analyst', locations: 'Dublin', phone: '+353 85 000 0000', city: 'Dublin', visaType: 'eu-eea-uk', noticePeriod: '2-weeks', expectedPay: 42000,
  educationLevel: 'master', educationSubject: 'Data Analytics', educationSchool: 'University College Dublin', educationYear: 2026 }), at);
const moved = await ask('/api/staff/apply-queue/m2/move', { method: 'POST', headers: owner, data: { to: 'waiting-customer', reason: 'unreadable', customerNote: 'Apply Desk needs your portfolio link.', askCustomer: true } });
assert.equal(moved.status, 200, await moved.clone().text());
assert.match(mails.at(-1).text, /A note from our team: Our team needs your portfolio link\./, 'a note that names a tool goes out without the name');
for (const mail of mails) assert.ok(!TOOLS.test(JSON.stringify(mail)), 'an email names a tool: ' + JSON.stringify(mail).match(TOOLS)?.[0]);
const cara = person('cara');
const reads = ['session', 'progress', 'me/details', 'me/reports', 'report/weekly', 'report/monthly', 'sessions/slots', 'support', 'support/old-ask/replies',
  'application-service/export', 'application-service/mailbox', 'application-service/m4/cover', 'application-service/m4/interview-prep', 'application-service/m4/interview.ics'];
let read = 0;
for (const path of reads) {
  const response = await ask('/api/' + path, { headers: cara });
  const answer = await response.text();
  if (response.status === 200) read += 1;
  assert.ok(!TOOLS.test(answer), `/api/${path} names a tool: ${answer.slice(Math.max(0, answer.search(TOOLS) - 80), answer.search(TOOLS) + 80)}`);
}
assert.equal(read, reads.length, 'the customer could read each of these');
const answered = (await (await ask('/api/progress', { headers: cara })).json()).applications.find((item) => item.id === 'm5');
assert.deepEqual(answered.timeline.map((step) => step.subject).filter(Boolean), ['Thank you for applying with our team'], 'the subject of an employer email');
const oldAsk = (await (await ask('/api/support', { headers: cara })).json()).messages.find((message) => message.id === 'old-ask');
assert.equal(oldAsk.message, 'Please update your details for our team');
assert.equal(oldAsk.reply, 'Our team needs your phone number.\nOur team starts after that. Ask our team.');
// The same through the team's look at a customer's dashboard, which must show what the customer sees.
const look = await ask('/api/staff/candidates/cara/view/support', { headers: owner });
assert.equal(look.status, 200, await look.clone().text());
assert.ok(!TOOLS.test(await look.text()), 'the look at a dashboard shows the words the customer reads');
// The team's own pages keep the names, and nothing in the database is changed.
assert.equal(sql.prepare("SELECT message FROM support_messages WHERE id = 'old-ask'").get().message, 'Please update your details for Apply Desk');
for (const [path, data] of [['matches/m0/decision', { decision: 'approved' }], ['matches/m1/decision', { decision: 'withdraw' }], ['me/applications/stop', { matchId: 'm4' }],
  ['me/applications/stop', { matchId: 'none' }], ['support', { message: 'My code is 123456' }]]) {
  const response = await ask('/api/' + path, { method: 'POST', headers: cara, data });
  const answer = await response.text();
  assert.notEqual(answer, '');
  assert.ok(!TOOLS.test(answer), `the answer of /api/${path} names a tool: ${answer.slice(0, 200)}`);
}
console.log('Passed the names: no public file, no answer and no email of a customer names a tool of the team.');

// ---------- 3. No public page says that AI or a robot applies ----------
const AI = /\b(?:AI|A\.I\.|artificial intelligence|machine learning|language models?|chatbots?|robots?|bots?|automat(?:e|ed|es|ic|ically|ing|ion|ions)|algorithms?|Claude|Anthropic|OpenAI|ChatGPT|GPT|Gemini)\b/i;
// What the privacy pages must say about replies to messages (the law), what an employer does, and how long we keep records.
const FINE = [/Our automatic assistant answers only from our published answers/, /to Anthropic/, /Its AI, Claude, suggests a reply/, /Anthropic's AI suggests replies/, /use AI to suggest replies/,
  /Anthropic \(AI reply suggestions\)/, /an automatic reply/, /removes old records automatically/];
const NONE_USED = /\b(?:no|without|never (?:use|uses)|zero) (?:AI|bots?|robots?|automation|software)\b|\b(?:100%|fully|entirely|only) (?:human|manual|by hand)\b/i;
for (const name of pages) {
  if (TEAM.includes(name)) continue;
  const words = text.get(name).replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s(?:content|alt|title|aria-label|placeholder)="([^"]*)"[^>]*>/g, (all, said) => (/name="robots"/.test(all) || /^noindex/.test(said) ? '>' : '> ' + said + '. '))
    .replace(/<\/?(?:strong|em|a|b|i|span)\b[^>]*>/g, '').replace(/<[^>]+>/g, '\n').replaceAll('&amp;', '&').replaceAll('&rsquo;', "'").replaceAll('’', "'");
  for (const sentence of words.split(/(?<=[.!?;:])\s+|\n+/)) {
    if (AI.test(sentence)) assert.ok(FINE.some((fine) => fine.test(sentence)), `${name} says: ${sentence.trim().slice(0, 200)}`);
    assert.ok(!NONE_USED.test(sentence), `${name} makes a claim that is not true: ${sentence.trim().slice(0, 200)}`);
  }
}
console.log('Passed the pages: none says that AI or a robot applies, and none says that we use none.');
