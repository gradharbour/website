// A made-up site with records of every kind that Operations > Database shows (server/data-kinds.mjs), for the checks of that page: check-data-page.mjs (its
// routes), check-data-shelf.mjs (everything else hides what was archived or deleted) and check-data-screens.mjs (the page in a browser). Nobody in it is real.
//   const site = await makeWorld(['use']);                     only records in use
//   const site = await makeWorld(['use', 'arc', 'del']);       the same, and of each kind that can be put away some that were archived and some that were deleted
// The words "Usedword", "Archword" and "Deleword" stand in every one of them, so an answer shows by its text which ones it holds.
import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

const DAY = 86400000;
export const iso = (days = 0) => new Date(Date.now() + days * DAY).toISOString();
export const day = (days = 0) => iso(days).slice(0, 10);
export const WORDS = { use: 'Usedword', arc: 'Archword', del: 'Deleword' };
const MARKS = { use: null, arc: 'archived', del: 'deleted' };
// The tables with a mark (drizzle/0073_database_page.sql). job_finds: only deleted. outreach_mails: only archived.
export const MARKED = ['public_enquiries', 'funnel_leads', 'early_access_signups', 'intro_calls', 'crm_people', 'crm_companies', 'hiring_contacts', 'support_messages', 'inbound_mail', 'wa_chats', 'employer_mails', 'mail_drafts', 'outreach_mails', 'job_finds', 'staff_tasks'];

// The built Worker with a door to what is inside it.
const bundle = new URL('../dist/server/index.js', import.meta.url), door = new URL('../dist/server/_data-world-' + process.pid + '.mjs', import.meta.url);
const source = await readFile(bundle, 'utf8');
assert.ok(source.includes('export default createWorker('), 'build first: node server/build.mjs');
await writeFile(door, source.replace('export default createWorker(', 'export const inside = { kinds: DP_KINDS, groups: DP_GROUPS, logWords: dpLogWords, nightly: dpNightly, retention: retentionRun, area: liveArea, days: DP_DAYS, events: AUTOMATION_SOURCES, chatMessage: waInbound, holidays: irishPublicHolidays, supportDrafts: supportDraftsTick, jobsFill: jobsFillTick, decides: accountDecides, reminders: jobScheduleCustomerUpdates };\nexport default createWorker('));
const loaded = await import(door.href);
await rm(door);
export const { inside } = loaded, worker = loaded.default;

const migrations = new URL('../drizzle/', import.meta.url);
const schema = (await Promise.all((await readdir(migrations)).filter((one) => one.endsWith('.sql')).sort().map((name) => readFile(new URL(name, migrations), 'utf8')))).join('\n');
export const origin = 'https://gradharbour.example';
export const as = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });

export async function makeWorld(marks = ['use']) {
  const sql = new DatabaseSync(':memory:');
  sql.limits.compoundSelect = 5;
  sql.exec('PRAGMA foreign_keys=ON');
  sql.exec(schema);
  const count = { calls: 0 };
  class Statement {
    constructor(query, args = []) { this.query = query; this.args = args; }
    bind(...args) {
      assert.ok(args.length <= 100, 'too many SQL variables');
      const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
      return new Statement(query, indexed.length ? indexed : args);
    }
    read() {
      let prepared;
      try { prepared = sql.prepare(this.query); } catch (error) { throw new Error(error.message + ' IN ' + this.query.slice(0, 1500)); }
      if (prepared.columns().length) return { success: true, results: prepared.all(...this.args).map((row) => ({ ...row })), meta: { changes: 0, size_after: 7340032 } };
      return { success: true, results: [], meta: prepared.run(...this.args) };
    }
    async first() { count.calls += 1; return this.read().results[0] || null; }
    async all() { count.calls += 1; return this.read(); }
    run() { return this.all(); }
  }
  const DB = { prepare: (query) => new Statement(query), async batch(queries) {
    count.calls += 1;
    sql.exec('BEGIN');
    try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
  } };
  const files = new Map(), mails = [];
  const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32),
    GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40), GRADHARBOUR_MAIL_FROM: 'updates@example.com', MAIL: { async send(message) { mails.push(message); return { messageId: 'm' }; } },
    BUCKET: { async put(key, body) { files.set(key, body); }, async delete(key) { files.delete(key); }, async list() { return { objects: [...files.keys()].map((key) => ({ key, etag: 'e', size: 1200 })), truncated: false }; },
      async get(key) { return files.has(key) ? { body: files.get(key), httpMetadata: {}, arrayBuffer: async () => new TextEncoder().encode(files.get(key)).buffer } : null; } },
    BACKUPS: { async put() {}, async list() { return { objects: [], truncated: false }; }, async delete() {} } };
  let ip = 1;
  async function call(path, { data, method = data ? 'POST' : 'GET', who = 'owner' } = {}, status = 200) {
    count.calls = 0;
    const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...(who ? as(who) : {}), 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env, { waitUntil() {} });
    const text = await response.text();
    assert.equal(response.status, status, `${method} ${path} (${who}): ${text.slice(0, 500)}`);
    return /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
  }
  const put = (query, ...args) => sql.prepare(query).run(...args), rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row })), row = (query, ...args) => rows(query, ...args)[0];
  const add = (table, record) => { const names = Object.keys(record); put(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(record)); };

  // ---------- Who is there ----------
  for (const [email, role] of [['admin@example.com', 'admin'], ['desk@example.com', 'bookings']]) add('booking_access', { email, enabled: 1, role, updated_at: iso(-90) });
  for (const [id, name, service] of [['ada', 'Ada Customer', true], ['ben', 'Ben Customer', false]]) {
    add('candidates', { id, email: id + '@example.com', created_at: iso(service ? -60 : -59) });
    add('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'MSc', target_roles: 'Data Analyst', skills: 'SQL', employment_preferences: '', updated_at: iso(-50) });
    add('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'cv-' + id + '.pdf', bytes: 1200, created_at: iso(-50) });
    files.set('candidate-cvs/cv-' + id, 'PDF of ' + id);
    if (service) {
      add('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: JSON.stringify({ name, roles: 'Data Analyst', locations: 'Dublin', city: 'Dublin', phone: '087 555 0101' }), updated_at: iso(-40) });
      add('customer_services', { id: 'sv-' + id, candidate_id: id, service: 'application-support', purchased_on: day(-40), expires_on: '2199-01-01', granted_by: 'owner@example.com', granted_at: iso(-40), updated_by: 'owner@example.com', updated_at: iso(-40) });
      add('applydesk_autopilot', { candidate_id: id, running: 1, daily_cap: 5, started_at: iso(-39), updated_by: 'owner@example.com', updated_at: iso(-39) });
    }
  }
  for (const [n, state] of [[1, null], [2, 'ready-to-decide'], [3, 'ready-to-apply']]) {
    add('matches', { id: 'ada-m' + n, candidate_id: 'ada', company: 'Harbour ' + n, role: 'Data Analyst ' + n, location: 'Dublin', url: 'https://jobs.example.net/ada/' + n, notes: '', decision: n === 2 ? 'pending' : 'approved', created_at: iso(-20 + n), decided_at: n === 2 ? null : iso(-19 + n) });
    if (state) put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, 'ada', ?2, ?3, ?3) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state", 'ada-m' + n, state, iso(-1));
  }
  add('application_cv_versions', { id: 'ver-1', candidate_id: 'ada', match_id: 'ada-m1', filename: 'Ada-Harbour.pdf', bytes: 2400, created_at: iso(-18), ats_score: 88 });
  add('applications', { id: 'ada-a1', match_id: 'ada-m1', status: 'submitted', notes: '', evidence_url: '', created_at: iso(-17), updated_at: iso(-17), submitted_on: day(-17), cv_version_id: 'ver-1' });
  add('application_updates', { id: 'up-1', application_id: 'ada-a1', candidate_id: 'ada', source: 'team', category: 'received', sender: 'Harbour 1', subject: 'We have your application', received_at: iso(-16), added_by: 'owner@example.com', created_at: iso(-16) });
  add('service_mail', { id: 'sm-1', candidate_id: 'ada', kind: 'weekly', next_at: iso(-7), sent_at: iso(-7), attempts: 1 });
  add('crm_jobs', { id: 'cj-1', kind: 'mail', topic: 'booking-reminder', ref_id: 'i-use', recipient: 'lead-use@example.net', dedupe: 'booking-reminder:i-use', not_before: iso(-2), created_at: iso(-3), done_at: iso(-2) });
  add('outreach_rounds', { id: 'round-1', name: 'First round', state: 'done', choice_json: '{}', made_by: 'owner@example.com', made_at: iso(-12), started_by: 'owner@example.com', started_at: iso(-12) });

  // One email with tips, and below it goes to a contact and to an account of each mark (server/mailings.mjs).
  add('mailings', { id: 'm-1', subject: 'Three tips ' + WORDS.use, body: 'Read the advert twice. ' + WORDS.use, link: 'call', audience: '["accounts","contacts"]', state: 'done', people: 9, sent: 9, by_email: 'owner@example.com', created_at: iso(-12), over_at: iso(-12) });

  // ---------- The same records, once for each mark ----------
  for (const [turn, mark] of marks.entries()) {
    const word = WORDS[mark], put_away = MARKS[mark] ? { shelf: MARKS[mark], shelf_at: iso(-2), shelf_by: 'owner@example.com' } : {}, hour = (days, n = 0) => iso(days + (turn * 3 + n) / 24);
    const archives = mark !== 'del', deletes = mark !== 'arc';
    const guest = (n) => `${n}-${mark}@example.net`;
    // What people wrote on the website, and what came of it.
    add('public_enquiries', { id: 'e-' + mark, reply_email: guest('guest'), message: 'A question about the service. ' + word, created_at: hour(-3), customer_name: 'Guest ' + word, source: 'contact', ...put_away });
    add('public_enquiries', { id: 'e-lead-' + mark, reply_email: guest('lead'), message: 'Fit check. ' + word, created_at: hour(-2), customer_name: 'Lead ' + word, source: 'fit-check', ...put_away });
    add('public_enquiries', { id: 'e-done-' + mark, reply_email: guest('done'), message: 'Thank you. ' + word, created_at: hour(-9), customer_name: 'Done ' + word, workflow_status: 'replied', replied_at: hour(-8), replied_by: 'admin@example.com', ...put_away });
    add('public_enquiries', { id: 'e-spam-' + mark, reply_email: guest('spam'), message: 'Buy links. ' + word, created_at: hour(-4), customer_name: 'Spam ' + word, spam_status: 'spam', ...put_away });
    add('funnel_leads', { id: 'l-' + mark, enquiry_id: 'e-lead-' + mark, name: 'Lead ' + word, email: guest('lead'), phone: '+353 86 100 20' + (10 + turn), country: 'IE', visa_type: 'stamp-1g', target_role: 'Analyst ' + word, blocker: 'no_replies', recommended_service: 'application-support', score: 70,
      consent_version: '1', marketing_opt_in: 1, status: 'new', created_at: hour(-2), updated_at: hour(-2), ...put_away });
    add('funnel_leads', { id: 'l-old-' + mark, name: 'Older ' + word, email: guest('older'), country: 'IE', visa_type: 'stamp-1g', target_role: 'Tester ' + word, blocker: 'resume', recommended_service: 'cv-check', score: 50, consent_version: '1', status: 'contacted', source: 'cv-check', cv_score: 61,
      created_at: hour(-12), updated_at: hour(-11), ...put_away });
    add('early_access_signups', { email: guest('early'), created_at: hour(-30), consent_version: '1', ...put_away });
    add('intro_calls', { id: 'i-' + mark, enquiry_id: 'e-lead-' + mark, lead_id: 'l-' + mark, name: 'Lead ' + word, email: guest('lead'), phone: '+353 86 100 20' + (10 + turn), starts_at: hour(-1), status: 'booked', created_at: hour(-2), ...put_away });
    add('intro_calls', { id: 'i-no-' + mark, name: 'Missed ' + word, email: guest('missed'), starts_at: hour(-1, 1), status: 'no_show', created_at: hour(-5), ...put_away });
    add('intro_calls', { id: 'i-s-' + mark, name: 'Ada Customer ' + word, email: 'ada@example.com', candidate_id: 'ada', kind: 'session', starts_at: hour(-6), status: 'done', created_at: hour(-8), ...put_away });
    if (mark === 'use') add('intro_calls', { id: 'i-next', enquiry_id: 'e-use', name: 'Guest ' + word, email: guest('guest'), starts_at: hour(2), status: 'booked', created_at: hour(-1) });
    // An account that never had a service is churned instead of archived, and a deleted one has a day on which it goes. Its marks stand in tables of their own.
    if (mark !== 'use') {
      const id = 'acc-' + mark;
      add('candidates', { id, email: guest('account'), created_at: hour(-40), used_on: day(-20), ...(mark === 'arc' ? { standing: 'churned', standing_at: put_away.shelf_at, standing_by: put_away.shelf_by } : {}) });
      add('candidate_profiles', { candidate_id: id, name: 'Account ' + word, location: 'Cork', education_level: 'MSc', target_roles: 'Tester ' + word, skills: '', employment_preferences: '', updated_at: hour(-40) });
      add('application_permissions', { candidate_id: id, mode: 'paused', revision: 1, cv_id: '', profile_json: JSON.stringify({ name: 'Account ' + word, roles: 'Tester ' + word, phone: '087 555 0177' }), updated_at: hour(-39) });
      add('candidate_search_preferences', { candidate_id: id, role_family: 'data', weekly_goal: 10 });
      if (mark === 'del') add('service_deletion_requests', { candidate_id: id, requested_at: put_away.shelf_at, how: 'team', goes_on: day(26), by_email: put_away.shelf_by });
    }
    // Contacts, their companies, and people at employers.
    add('crm_companies', { id: 'co-' + mark, name: 'Company ' + word, domain: mark + '.example', kind: 'employer', industry: 'Ships', city: 'Cork', source: 'manual', created_by: 'owner@example.com', created_at: hour(-15), updated_by: 'owner@example.com', updated_at: hour(-15), ...put_away });
    add('crm_people', { id: 'p-' + mark, email: guest('person'), first_name: 'Person', last_name: word, phone: '+353 85 200 30' + (10 + turn), job_title: 'Buyer', company_id: 'co-' + mark, city: 'Cork', kind: 'employer', source: 'manual', created_by: 'owner@example.com', created_at: hour(-14),
      updated_by: 'owner@example.com', updated_at: hour(-14), last_activity_at: hour(-13), tags: JSON.stringify(['tag-' + word.toLowerCase()]), needs_review: 1, review_reason: 'Two ' + word, owner_email: 'admin@example.com', ...put_away });
    for (const [n, of] of ['person', 'account'].entries()) add('mailing_sends', { id: `m-1.${n}-${mark}`, mailing_id: 'm-1', person_id: n ? 'pa-' + mark : 'p-' + mark, email: guest(of), first_name: 'Person', state: 'sent', sent_at: hour(-12), made_at: hour(-12) });
    add('crm_activities', { id: 'act-' + mark, kind: 'note', subject: 'Note', body: 'We spoke. ' + word, occurred_at: hour(-13), source: 'manual', person_id: 'p-' + mark, created_by: 'admin@example.com', created_at: hour(-13) });
    add('hiring_contacts', { id: 'h-' + mark, email: 'hr-' + mark + '@acme.ie', full_name: 'Nora ' + word, title: 'HR Manager', company: 'Acme', company_domain: 'acme.ie', company_key: 'acme', kind: 'hr', verification: 'printed', source: 'Upload', country: 'IE', note: 'Note ' + word, tag: 'tag ' + word,
      source_url: 'https://www.acme.ie/team', source_on: day(-3), synced_by: 'owner@example.com', created_at: hour(-10), updated_at: hour(-10), ...put_away });
    // What customers and strangers wrote to us, and what employers wrote to a customer.
    add('support_messages', { id: 's-' + mark, candidate_id: 'ada', message: 'Please look at this. ' + word, created_at: hour(-2), match_id: 'ada-m1', ...put_away });
    add('support_messages', { id: 's-ok-' + mark, candidate_id: 'ada', message: 'Is it sent? ' + word, created_at: hour(-7), reply: 'Yes, it is. ' + word, replied_at: hour(-6), ...put_away });
    add('support_replies', { message_id: 's-ok-' + mark, reply: 'One more thing. ' + word, created_at: hour(-5), actor_email: 'admin@example.com' });
    add('inbound_mail', { id: 'in-' + mark, message_id: '<in-' + mark + '@example.net>', from_address: 'ada@example.com', subject: 'About my CV ' + word, body: 'Here it is. ' + word, candidate_id: 'ada', support_message_id: 's-' + mark, status: 'accepted', received_at: hour(-1), ...put_away });
    add('inbound_mail', { id: 'in-new-' + mark, message_id: '<in-new-' + mark + '@example.net>', from_address: guest('guest'), subject: 'Hello ' + word, body: 'Who are you? ' + word, enquiry_id: 'e-' + mark, status: 'accepted', received_at: hour(-3), ...put_away });
    add('inbound_mail', { id: 'in-no-' + mark, from_address: guest('nobody'), subject: 'Refused ' + word, status: 'rejected', received_at: hour(-3), ...put_away });
    for (const [n, state] of ['waiting', 'human', 'bot'].entries()) {
      const id = `w-${state}-${mark}`;
      add('wa_chats', { id, wa_id: '35385' + (4000000 + turn * 10 + n), name: 'Chat ' + state + ' ' + word, state, assigned_to: state === 'human' ? 'admin@example.com' : null, handoff_reason: state === 'waiting' ? 'Asked for a person' : '', handoff_at: state === 'waiting' ? hour(-1) : null,
        last_in_at: hour(-1), created_at: hour(-2), updated_at: hour(-1), ...put_away });
      add('wa_messages', { id: 'wm-' + id, chat_id: id, wa_message_id: 'wam-' + id, direction: 'in', author: 'customer', body: 'Can you help? ' + word, created_at: hour(-1) });
    }
    for (const state of mark === 'use' ? ['ask', 'done', 'undone'] : ['done', 'undone']) add('employer_mails', { id: (state + '-' + mark + '-').padEnd(32, '0'), candidate_id: 'ada', message_id: 'gm-' + state + '-' + mark, application_id: 'ada-a1', sender: 'Talent ' + word, subject: 'Your application ' + word,
      received_at: hour(-4), said: 'We wrote to you. ' + word, label: 'unclear', why: state === 'ask' ? 'unclear' : '', state, answer: state === 'ask' ? null : 'nothing', act: state === 'ask' ? null : 'act-' + state + mark, decided_by: state === 'ask' ? null : 'admin@example.com', decided_at: state === 'ask' ? null : hour(-3), created_at: hour(-4), ...put_away });
    // Emails: what waits for a yes, what went, and what went to people at employers.
    for (const state of ['draft', 'failed', 'sent', 'discarded']) add('mail_drafts', { id: `d-${state}-${mark}`, source_key: `test:${state}:${mark}`, kind: 'support-answer', candidate_id: 'ada', to_email: 'ada@example.com', subject: `Draft ${state} ${word}`, body: 'Hello. ' + word, state, created_at: hour(-2),
      ...(state === 'sent' ? { sent_at: hour(-1), decided_at: hour(-1), decided_by: 'admin@example.com' } : state === 'discarded' ? { decided_at: hour(-1), decided_by: 'admin@example.com' } : {}), note: 'Note ' + word, ...put_away });
    if (archives) for (const [n, state] of ['sent', 'stopped'].entries()) add('outreach_mails', { id: `o-${state}-${mark}`, round_id: 'round-1', candidate_id: 'ada', contact_id: 'h-' + mark, email: `hr-${mark}@acme.ie`, company: 'Acme', company_key: 'acme', site: 'acme.ie', kind: 'best', step: n + 1, match_id: 'ada-m1',
      subject: `Hello from Ada ${word}`, body: 'I would like to work with you. ' + word, state, ...(state === 'sent' ? { taken_at: hour(-9), sent_at: hour(-9), gmail_id: 'g-' + mark, answer: 'reply', answer_text: 'Call us. ' + word, answer_from: `hr-${mark}@acme.ie`, answer_at: hour(-8) } : { why: 'round' }), made_at: hour(-11), updated_at: hour(-8), ...put_away });
    // Jobs found, and what the team has to do.
    if (deletes) {
      const n = mark === 'use' ? 1 : 2; // a suggestion goes with its job, so only the first one is suggested
      add('job_finds', { id: n, link: 'jobs.acme.ie/' + n, studio_id: 'lever:acme:' + n, title: 'Data Analyst ' + word, company: 'Acme', company_site: 'acme.ie', place: 'Dublin, Ireland', url: 'https://jobs.acme.ie/' + n, posted_on: day(-2), fresh_on: day(-2), first_on: day(-2), checked_at: hour(-1), country: 'IE', way: 'hybrid',
        speaks: '', speaks_plus: '', title_words: ' data analyst ' + word.toLowerCase() + ' ', more_words: ' acme dublin ireland ', status: 'open', system: 'lever', found_on: 'Lever', sent_by: 'Scrape Studio', received_at: hour(-2), updated_at: hour(-1), listed_at: hour(-1), ...put_away });
      if (mark === 'use') add('job_fits', { candidate_id: 'ada', job_id: n, score: 80, state: 'suggested', changed_by: 'system', created_at: hour(-1), updated_at: hour(-1) });
    }
    add('staff_tasks', { id: 't-' + mark, title: 'Call them ' + word, notes: 'Ask about the date. ' + word, status: 'todo', priority: 'high', assignee_email: 'admin@example.com', due_on: day(-1), contact_email: guest('guest'), enquiry_id: 'e-' + mark, created_by: 'owner@example.com', created_at: hour(-3), updated_at: hour(-3), ...put_away });
    add('staff_tasks', { id: 't-c-' + mark, title: 'Look at the CV ' + word, status: 'waiting', priority: 'normal', candidate_id: 'ada', match_id: 'ada-m1', due_on: day(1), created_by: 'owner@example.com', created_at: hour(-3), updated_at: hour(-3), ...put_away });
    add('staff_tasks', { id: 't-ok-' + mark, title: 'Done already ' + word, status: 'done', priority: 'normal', assignee_email: 'admin@example.com', created_by: 'owner@example.com', created_at: hour(-6), updated_at: hour(-5), done_at: hour(-5), done_by: 'admin@example.com', ...put_away });
    add('staff_task_comments', { id: 'tc-' + mark, task_id: 't-' + mark, author_email: 'owner@example.com', body: 'Try the afternoon. ' + word, created_at: hour(-2) });
    // What the bell tells a teammate about them, and what anybody did with those in use.
    for (const [kind, id] of [['website', 'e-'], ['support', 's-'], ['call', 'i-'], ['task', 't-'], ['chat', 'w-human-']]) add('staff_notices', { email: 'admin@example.com', kind: 'given', ref_kind: kind, ref_id: id + mark, by_email: 'owner@example.com', created_at: hour(-1) });
    if (mark === 'use') add('staff_activity', { actor_kind: 'staff', actor_id: 'admin', actor_email: 'admin@example.com', action: 'Website message updated', subject_id: 'e-' + mark, occurred_at: hour(-2) });
  }
  return { sql, env, call, put, rows, row, add, count, files, mails };
}
