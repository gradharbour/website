// A small world for the checks of the HR emails (server/check-outreach.mjs, check-outreach-send.mjs, check-outreach-keep.mjs, check-outreach-page.mjs): a database in memory with every migration, the built
// Worker, a clock that the check sets, customers, employers and people. Everybody and everything in it is made up.
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

const RealDate = Date;
export const clock = { at: RealDate.parse('2027-01-12T10:00:00.000Z') }; // a Tuesday
globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(clock.at); } static now() { return clock.at; } };
export const at = () => new Date().toISOString();
export const go = (iso) => { clock.at = RealDate.parse(iso); return at(); };
export const minutes = (n) => { clock.at += n * 60000; return at(); };
export const iso = (days) => new Date(clock.at + days * 86400000).toISOString();
export const day = (days) => iso(days).slice(0, 10);

export const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((one) => one.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
export const count = { calls: 0 };
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    if (args.length > 100) throw new Error('too many SQL variables');
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    let prepared;
    try { prepared = sql.prepare(this.query); } catch (error) { throw new Error(error.message + ' IN ' + this.query.slice(0, 1500)); }
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args).map((row) => ({ ...row })) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { count.calls += 1; return this.read().results[0] || null; }
  async all() { count.calls += 1; return this.read(); }
  run() { return this.all(); }
}
export const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  count.calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
export const files = new Map(), mails = [], outside = [];
globalThis.fetch = async (url) => { outside.push(String(url)); return new Response('{}'); };
export const origin = 'https://gradharbour.example';
export const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, MAIL: { async send(message) { mails.push(message); return { messageId: 'm' }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40), GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), BUCKET: { put() {}, delete() {}, async get(key) { return files.has(key) ? { body: files.get(key) } : null; } } };
const bundle = new URL('../dist/server/index.js', import.meta.url), probe = new URL('../dist/server/_outreach-probe-' + process.pid + '.mjs', import.meta.url);
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(', `export const inside = { next: outreachNext, report: outreachReport, read: outreachRead, check: outreachCheck, fill: outreachFill, last: outreachLastLines, names: outreachNames, wordings: OUTREACH_WORDINGS, wordingOf: outreachWordingOf, firstName: outreachFirstName, role: outreachRole, person: outreachPerson,
  open: outreachOpen, opening: outreachOpening, defaults: OUTREACH_DEFAULTS, counts: outreachCounts, retention: retentionRun, problems: opsProblems, take: mailboxTake, parse: inboundParse, boxRow: MAILBOX_ROW, hash: mailboxHash, keptOut: outreachKeptOut, customerOf: outreachCustomer };
export default createWorker(`));
const loaded = await import(probe.href);
await unlink(probe);
export const { inside } = loaded, worker = loaded.default;

const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
export const [owner, admin, bookings, stranger] = ['owner', 'admin', 'bookings', 'stranger'].map(person);
let ip = 10;
export async function call(path, { data, method = data ? 'POST' : 'GET', headers = owner, raw = null, type = null, from = null } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...(headers.Authorization || headers.plain ? {} : { origin }), ...headers, 'CF-Connecting-IP': from || '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : type ? { 'content-type': type } : {}) }, body: raw ?? (data ? JSON.stringify(data) : undefined) }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 500));
  return /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
}
export const write = (query, ...args) => sql.prepare(query).run(...args), list = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row })), one = (query, ...args) => list(query, ...args)[0];
export const insert = (table, row) => { const keys = Object.keys(row); write(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...Object.values(row)); };
await call('/api/staff/access', { method: 'PUT', data: { email: 'admin@example.com', role: 'admin', enabled: true } });
await call('/api/staff/access', { method: 'PUT', data: { email: 'bookings@example.com', role: 'bookings', enabled: true } });

// ---------- The world ----------
// A customer with a running service, confirmed facts and a job mailbox whose helper has been there for 60 days. What a check does not want, it takes away.
export function customer(id, { name = id[0].toUpperCase() + id.slice(1) + ' Walsh', roles = 'Data Analyst', city = 'Dublin', employer = 'Harbour Cafe', exclusions = '', mailbox = true, since = 60, result = 'I cut the weekly report from six hours to 2.', out = {} } = {}) {
  insert('candidates', { id, email: id + '@gmail.com', created_at: iso(-90) });
  insert('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'CV.pdf', bytes: 1000, created_at: iso(-90) });
  files.set('candidate-cvs/cv-' + id, 'PDF of ' + id);
  insert('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: JSON.stringify({ name, roles, city, exclusions, currentEmployer: employer }), updated_at: iso(-90) });
  insert('customer_services', { id: 's-' + id, candidate_id: id, service: 'application-support', purchased_on: day(-90), expires_on: '2028-01-01', granted_by: 'owner@example.com', granted_at: iso(-90), updated_by: 'owner@example.com', updated_at: iso(-90) });
  insert('customer_facts', { candidate_id: id, confirmed_text: '# Facts\n- Cut the weekly report from 6 hours to 2 hours at the cafe group.\n- Speaks English.', confirmed_by: 'owner@example.com', confirmed_at: iso(-80), version: 1, updated_at: iso(-80) });
  insert('applydesk_autopilot', { candidate_id: id, running: 1, daily_cap: 5, started_at: iso(-80), version: 1, updated_by: 'owner@example.com', updated_at: iso(-80),
    outreach_json: JSON.stringify({ on: true, yesOn: day(-60), result, from: 'Cut the weekly report from 6 hours to 2 hours at the cafe group.', employer: '', leaveOut: [], version: 1, ...out }) });
  if (mailbox) insert('job_inboxes', { candidate_id: id, helper_key_hash: 'k-' + id, helper_address: id + '@gmail.com', helper_version: '2', helper_since: iso(-since), helper_heard_at: at(), heard_at: at() });
  return id;
}
export const awake = () => write('UPDATE job_inboxes SET helper_heard_at = ?1, heard_at = ?1', at());
export const box = (id, address = id + '@gmail.com', proven = address) => ({ candidateId: id, address, provenAddress: proven, connectedAt: iso(-60), canSend: true, forwardingOk: true });
let n = 0;
export function application(id, company, { title = 'Data Analyst', days = 10, host = null, status = 'submitted' } = {}) {
  const match = 'r' + ++n, site = host || company.toLowerCase().replace(/[^a-z0-9]/g, '') + '.ie';
  insert('matches', { id: match, candidate_id: id, company, role: title, location: 'Dublin', url: 'https://careers.' + site + '/' + match, notes: '', decision: 'approved', created_at: iso(-days - 1), decided_at: iso(-days - 1) });
  insert('applications', { id: 'a-' + match, match_id: match, status, notes: '', evidence_url: '', created_at: iso(-days), updated_at: iso(-days), submitted_on: day(-days) });
  return match;
}
export function contact(company, { email = null, name = 'Nora Byrne', title = 'HR Manager', kind = 'hr', invites = 0, field = null, country = 'IE', source = null, ...more } = {}) {
  const site = company.toLowerCase().replace(/[^a-z0-9]/g, '') + '.ie', id = 'h' + ++n;
  insert('hiring_contacts', { id, email: email || name.split(' ')[0].toLowerCase() + '@' + site, full_name: name || null, title, company, company_domain: site, company_key: company.toLowerCase(), kind, job_function: field, verification: 'printed', source: 'Upload', synced_by: 'owner@example.com', created_at: iso(-3), updated_at: iso(-3), country,
    source_url: source || 'https://www.' + site + '/careers', source_on: day(-3), invites, upload_id: 'list 1', ...more });
  return id;
}
export function job(id, company, { title = 'Data Analyst', score = 80, state = 'suggested', seen = 1, agency = 0, status = 'open' } = {}) {
  const site = company.toLowerCase().replace(/[^a-z0-9]/g, '') + '.ie', number = ++n + 1000;
  insert('job_finds', { id: number, studio_id: number, more_words: '', system: 'x', sent_by: 'studio', link: 'https://' + site + '/jobs/' + number, title, company, company_site: site, place: 'Dublin', url: 'https://www.' + site + '/jobs/' + number, found_on: 'Greenhouse', agency, fresh_on: day(-seen), checked_at: iso(-seen), title_words: title.toLowerCase(), status, received_at: iso(-seen), updated_at: iso(-seen), listed_at: iso(-seen) });
  insert('job_fits', { candidate_id: id, job_id: number, score, state, changed_by: 'system', created_at: iso(-seen), updated_at: iso(-seen) });
  return number;
}
export const firm = { firm: 'GradHarbour', legal: '', address: '1 Quay Street, Dublin 1', rest: 30, perMailbox: 5, perDay: 50, follow: 7, everybody: false, mornings: false, wordings: {} };
export const settings = async (change = {}) => call('/api/staff/outreach/settings', { method: 'PUT', data: { ...firm, ...change, version: one("SELECT updated_at AS v FROM crm_settings WHERE key = 'outreach'")?.v || '' } });
export const allow = () => call('/api/staff/outreach/allow', { data: { privacy: true, solicitor: true, test: true } });
// A round from the first press to Start. Returns what the page shows then.
export async function round(choice = {}, { start = true, headers = owner } = {}) {
  let view = await call('/api/staff/outreach/rounds', { data: { customers: 'all', kind: 'best', per: 5, cv: 'asked', ...choice }, headers }, 201);
  const { id } = view;
  do view = await call('/api/staff/outreach/rounds/' + id + '/plan', { method: 'POST', data: {}, headers }); while (view.done < view.of);
  return start ? call('/api/staff/outreach/rounds/' + id + '/start', { data: { plan: view.plan }, headers }) : view;
}
export const ask = (id, more = {}) => { awake(); return inside.next(env, { ...box(id), ...more }, at()); };
export const tell = (id, mail, result = 'sent', more = {}) => inside.report(env, box(id), { id: mail.id, act: mail.act, result, gmailId: result === 'sent' ? 'g-' + mail.id.slice(0, 6) : undefined, threadId: 't-' + mail.id.slice(0, 6), rfcId: '<' + mail.id + '@mail.gmail.com>', ...more }, at());
export const state = (id) => one('SELECT state, why, answer, taken_at AS taken, not_before AS notBefore FROM outreach_mails WHERE id = ?', id);
export const clean = () => {
  sql.exec('PRAGMA foreign_keys=OFF');
  for (const table of ['match_decision_events', 'application_updates', 'application_status_events', 'application_permission_events', 'job_mail_events', 'outreach_mails', 'outreach_rounds', 'hiring_contacts', 'hiring_contact_optouts', 'job_fits', 'job_finds', 'staff_tasks', 'automation_state', 'crm_suppressions', 'crm_people', 'employer_mails', 'applications', 'matches', 'application_permissions', 'customer_services', 'customer_facts', 'customer_addresses', 'applydesk_autopilot', 'job_inboxes', 'job_inbox_ids', 'candidate_cvs', 'service_deletion_requests', 'candidates', 'crm_settings', 'signup_rate_limits'])
    write('DELETE FROM ' + table);
  sql.exec('PRAGMA foreign_keys=ON');
};
// One mail that reaches a job mailbox. The route is the same as for the real one: the parser of the inbox, then mailboxTake.
export async function arrives(id, { from, subject = 'Re: hello', text = '', headers = '', proven = true, type = 'text/plain; charset=utf-8', messageId = 'in-' + ++n + '@acme.ie' }) {
  const raw = `From: ${from}\r\nTo: ${id}@gmail.com\r\nSubject: ${subject}\r\nMessage-ID: <${messageId}>\r\nDate: Tue, 12 Jan 2027 10:00:00 +0000\r\n${headers}Content-Type: ${type}\r\n\r\n${text.replace(/\n/g, '\r\n')}`;
  return inside.take(env, one(inside.boxRow + ' WHERE i.candidate_id = ?', id), inside.parse(new TextEncoder().encode(raw)), { at: at(), millis: clock.at, whole: true, fits: true, heard: true, proven: () => proven, spam: false });
}
