import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// The link between Operations and the tool that finds roles and writes CVs (docs/AGENT-LINK.md): the one list of settings and how a
// customer's values are put together, beats, orders, evaluations, facts, the pause, and the routes of Operations for all of it.
// Two customers and two keys everywhere: nothing of one ever shows up at the other.

// ---------- The list of settings ----------
const settingsSource = await readFile(new URL('engine-settings.mjs', import.meta.url), 'utf8');
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }
const list = new Function('fail', 'stmt', settingsSource + '\nreturn { ENGINE_CATALOGUE, ENGINE_GROUPS, engineCustomerKeys, engineTeamKeys, engineShared, engineMerge, engineChange, engineScoresFit, engineRev, engineTeamValues };')(
  (status, message) => { throw new Refused(status, message); }, null);
const refused = (work, pattern) => assert.throws(work, (error) => error.status === 422 && pattern.test(error.message), String(pattern));
{
  const { ENGINE_CATALOGUE: all, engineCustomerKeys: own } = list;
  assert.equal(new Set(all.map((entry) => entry.key)).size, all.length, 'each setting is there once');
  for (const entry of all) {
    assert(list.ENGINE_GROUPS.some((group) => group.id === entry.group), entry.key + ' has a group');
    assert(entry.label && !/[\u2014!]/.test(entry.label + (entry.hint || '')), entry.key + ' has a plain label');
    assert(['ops', 'settings'].includes(entry.who) && entry.home, entry.key + ' says who and where');
    assert(['server', 'tool', 'both'].includes(entry.by), entry.key + ' says who acts on it');
  }
  // What ApplyJet's own files know (config/schema.json, and settings/schedule in db/schema.json of version b2d7988, 24 Dec 2026). A fixed copy,
  // because the tool is not in this repository yet. Every value of the list was also set once through its own config.put: none was refused.
  const template = /^([^{}/\\:*?"<>|]|\{(name|code|company|role|date)\})+$/;
  const sites = ['indeed', 'linkedin', 'greenhouse', 'ashby', 'lever', 'workday', 'irishjobs', 'jobsie', 'workable', 'personio', 'boards'];
  const sections = ['summary', 'skills', 'experience', 'projects', 'education', 'certifications'];
  // A colour is dark enough when it has 4.5 to 1 against white paper.
  const light = (hex) => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((sum, c, n) => sum + c * [.2126, .7152, .0722][n], 0);
  const dark = (value) => /^[0-9A-F]{6}$/.test(value) && 1.05 / (light(value) + .05) >= 4.5;
  const percent = (value) => Number.isInteger(value) && value >= 0 && value <= 100;
  const knows = {
    'resume.template': (value) => ['gradharbour', 'classic', 'modern', 'compact', 'recruiter'].includes(value), 'resume.layout': (value) => ['title', 'role', 'company'].includes(value),
    'resume.font': (value) => ['Calibri', 'Arial', 'Georgia', 'Cambria', 'Garamond', 'Helvetica', 'Times New Roman', 'Verdana'].includes(value),
    'resume.page': (value) => ['auto', 'A4', 'Letter'].includes(value), 'resume.space': (value) => ['tight', 'normal', 'airy'].includes(value),
    'resume.name_align': (value) => ['left', 'center'].includes(value), 'resume.heading_caps': (value) => typeof value === 'boolean', 'resume.heading_line': (value) => typeof value === 'boolean',
    // A name must hold the company or the code, and may not be the name of the letter.
    'resume.file_name': (value) => template.test(value) && value.length <= 120 && /\{(company|code)\}/.test(value) && value !== '{name}-Letter-{code}',
    'resume.letter_name': (value) => template.test(value) && value.length <= 120 && /\{(company|code)\}/.test(value) && !value.includes('-CV-'),
    'resume.color': dark, 'resume.color2': dark, 'resume.contact_sep': (value) => value.length >= 1 && value.length <= 10,
    ...Object.fromEntries([['name', 12, 36], ['contact', 7, 14], ['heading', 8, 20], ['job', 8, 18], ['company', 7, 16], ['body', 9.5, 12]].map(([id, least, most]) => ['resume.size.' + id, (value) => value >= least && value <= most])),
    ...Object.fromEntries(['top', 'side'].map((id) => ['resume.margin.' + id, (value) => value >= 1.2 && value <= 2.5])),
    ...Object.fromEntries(sections.map((id) => ['resume.sections.' + id + '.l', (value) => value.length >= 1 && value.length <= 60])),
    'resume.contact': (value) => value.length <= 12 && value.every((id) => ['city', 'phone', 'email', 'linkedin', 'website'].includes(id)),
    'resume.limits.ats': percent, 'resume.limits.aim': percent, 'resume.limits.keywords': percent, 'schedule.min_fit': percent, 'schedule.max_per_run': percent,
    'schedule.days': (value) => value.every((day) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(day)),
    'schedule.slots': (value) => value.every((slot) => /^\d\d:\d\d$/.test(slot.start) && /^\d\d:\d\d$/.test(slot.end) && Object.keys(slot).length === 2),
    ...Object.fromEntries(sites.map((id) => ['sources.sites.' + id + '.on', (value) => typeof value === 'boolean'])),
    ...Object.fromEntries(sections.map((id) => ['resume.sections.' + id + '.on', (value) => typeof value === 'boolean'])),
  };
  for (const entry of own) {
    if (entry.key.startsWith('gh.')) continue;
    assert(knows[entry.key], entry.key + ' is a path the tool knows');
    const values = entry.kind === 'switch' ? [true, false] : entry.kind === 'choice' ? entry.choices.map((choice) => choice.value) : entry.kind === 'list' ? [entry.choices.map((choice) => choice.value)] : [entry.standard];
    for (const value of entry.standard === null ? values : [...values, entry.standard]) assert(knows[entry.key](value), entry.key + ' takes ' + JSON.stringify(value));
  }
  // A switch that does nothing is not there: the three lists that the search does not read, and a site we only take links of says so in one line.
  for (const id of ['himalayas', 'jobicy', 'weworkremotely']) assert(!own.some((entry) => entry.key.includes(id)), id + ' has no switch, because nothing reads it');
  for (const id of ['linkedin', 'indeed', 'irishjobs', 'jobsie']) assert.match(own.find((entry) => entry.key === 'sources.sites.' + id + '.on').partHint, /left out\. Software never applies on these sites\.$/);
  // The run of the tool reads the same names, and takes the two that came last as on, like the list (applyjet/gradharbour/run.py).
  {
    const run = await readFile(new URL('../applyjet/gradharbour/run.py', import.meta.url), 'utf8');
    const read = [...run.slice(run.indexOf('SITES = {')).split('}')[0].matchAll(/"(\w+)": r"/g)].map((match) => match[1]);
    assert(read.length >= 11, 'the sites of the run were found');
    for (const id of read) assert(own.some((entry) => entry.key === 'sources.sites.' + id + '.on'), id + ' has its switch');
    for (const id of ['workable', 'personio', 'boards']) assert.deepEqual(own.filter((entry) => entry.key === 'sources.sites.' + id + '.on').map((entry) => [entry.standard, entry.group, entry.part]), [[true, 'search', 'Where to look']]);
    assert.match(run, /sources\.sites\.\{s\}\.on", s != "workday"/, 'the run takes a site it has no word for as on, except Workday');
    assert.match(run, /\*sources_ie\.LISTS, "workday", "boards"\} if any[\s\S]*"boards" in need[\s\S]*"workday" in need/, 'and so does the reading of the big employers');
  }
  // Default, then everybody's value, then the own value. A value nobody chose and the look decides is left out.
  const nobody = list.engineShared(null);
  const plain = list.engineMerge(nobody, {});
  assert.deepEqual([plain['schedule.min_fit'], plain['resume.limits.ats'], plain['resume.limits.aim'], plain['gh.jobs'], plain['sources.sites.workday.on'], plain['resume.sections.projects.on']], [70, 85, 90, 'suggest', false, true]);
  assert(!('resume.font' in plain) && !('running' in plain) && !('dailyCap' in plain));
  const shared = list.engineShared(JSON.stringify({ customer: { 'schedule.min_fit': 80, 'resume.limits.aim': 85, 'gh.note': 'x', 'gh.gone': 1, 'gh.skills': 9 }, team: { sameJob: 3, nothing: 1 } }));
  assert.deepEqual(shared, { customer: { 'schedule.min_fit': 80, 'resume.limits.aim': 85, 'gh.note': 'x' }, team: { sameJob: 3 } }, 'an unknown key and a value outside the choices count as not saved');
  assert.deepEqual(list.engineTeamValues(shared), { autoStart: false, autoConnect: true, autoClose: false, studioOpen: true, remindHours: 4, sameJob: 3 });
  const both = list.engineMerge(shared, { 'schedule.min_fit': 90, 'resume.limits.ats': 90, 'sources.sites.linkedin.on': false });
  assert.deepEqual([both['schedule.min_fit'], both['gh.note'], both['sources.sites.linkedin.on']], [90, 'x', false]);
  assert.equal(both['resume.limits.aim'], 90, 'a goal for everybody that lies under one customer\'s lowest score is lifted to it');
  for (const broken of ['{', '[]', 'null', '"x"']) assert.deepEqual(list.engineShared(broken), { customer: {}, team: {} });
  // Refusals.
  const change = (values, saved = {}) => list.engineChange(saved, values, own);
  assert.deepEqual(change({ 'schedule.min_fit': 80, 'gh.skills': null }, { 'gh.skills': 4, 'gh.summary': 50 }), { 'gh.summary': 50, 'schedule.min_fit': 80 }, 'null takes the own value away');
  refused(() => change({ 'gh.unknown': 1 }), /no setting "gh\.unknown"/);
  refused(() => change({ constructor: 1 }), /no setting/);
  refused(() => change({ 'schedule.min_fit': 75 }), /"Lowest fit" is one of: 60, 70, 80, 90/);
  refused(() => change({ 'schedule.min_fit': '70' }), /Lowest fit/);
  for (const low of [84, 80, 75, 60, 0, 100]) refused(() => change({ 'resume.limits.ats': low }), /one of 85, 90, 95\. Only an owner sets a lower one, for one customer/);
  refused(() => change({ 'gh.note': 'n'.repeat(601) }), /600 characters/);
  refused(() => change({ 'schedule.days': [] }), /at least one/);
  refused(() => change({ 'schedule.days': ['mon', 'someday'] }), /at least one/);
  for (const slots of [[], [{ start: '10:00', end: '09:00' }], [{ start: '8', end: '9' }], [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '14:00' }], 'x']) refused(() => change({ 'schedule.slots': slots }), /one start and one end/);
  const order = ['summary', 'experience', 'skills', 'projects', 'education', 'certifications'];
  assert.deepEqual(change({ 'gh.sections': order })['gh.sections'], order, 'an order stays as it was sent');
  for (const wrong of [order.slice(1), [...order, 'summary'], ['summary', 'summary', ...order.slice(2)], [...order.slice(1), 'photo'], 'summary', {}]) refused(() => change({ 'gh.sections': wrong }), /names each of these once/);
  for (const [key, wrong] of [['resume.size.body', 9], ['resume.size.body', 12.5], ['resume.margin.side', 1], ['resume.margin.top', 3], ['resume.color', 'FFFFFF'], ['resume.sections.skills.l', 'What I love'], ['resume.contact_sep', '<b>']]) refused(() => change({ [key]: wrong }), /is one of/);
  // Every setting chosen at once still fits into one customer's row.
  assert(JSON.stringify(Object.fromEntries(own.map((entry) => [entry.key, entry.kind === 'text' ? 'n'.repeat(entry.max) : entry.kind === 'list' || entry.kind === 'order' ? entry.choices.map((one) => one.value) : entry.kind === 'choice' ? entry.choices.map((one) => one.value).sort((a, b) => String(b).length - String(a).length)[0] : entry.standard]))).length < 6000);
  refused(() => change({ dailyCap: 5 }), /not changed here/);
  refused(() => change({ sameJob: 5 }), /not changed here/);
  for (const nothing of [null, [], {}, 'x']) refused(() => change(nothing), /Send the settings/);
  assert.deepEqual(change({ 'schedule.days': ['sun', 'mon', 'mon'] })['schedule.days'], ['mon', 'sun'], 'the days in their order, each once');
  assert.deepEqual(change({ 'schedule.slots': [{ start: '09:00', end: '24:00', more: 1 }] })['schedule.slots'], [{ start: '09:00', end: '24:00' }]);
  assert.equal(list.engineScoresFit(nobody, { 'resume.limits.ats': 90 }), true);
  assert.equal(list.engineScoresFit(shared, { 'resume.limits.ats': 90 }), false, 'the goal for everybody is 85');
  // settingsRev is short and changes with each part.
  const parts = { revPermission: 12, revSwitch: 4, revSettings: 3, revGoal: 25, revCv: '1f2e3d4a', revFacts: 2 };
  const rev = list.engineRev(parts, [{ expiresOn: '2027-01-31' }, { expiresOn: '2026-12-31' }], '2026-12-24T10:00:00.000Z');
  assert.match(rev, /^p12\.a4\.e3\.g25\.c1f2e3d4a\.s2-20270131\.f2\.d[0-9a-z]+$/);
  assert(rev.length <= 64 && list.engineRev(Object.fromEntries(Object.keys(parts).map((name) => [name, 99999])), Array(9).fill({ expiresOn: '2027-01-31' }), '2099-12-24T10:00:00.000Z').length <= 64);
  assert.equal(list.engineRev({}, [], null), 'p0.a0.e0.g0.c0.s0.f0.d0');
}
console.log('Passed the list of settings: known paths and values, the order of the three places, the refusals and settingsRev.');

// ---------- The world: Aoife and Brian, two keys, an owner and an admin ----------
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  exec() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { calls += 1; return this.exec().results[0] || null; }
  async all() { calls += 1; return this.exec(); }
  async run() { return this.all(); }
}
// between: what somebody else does after the reads of a call and before its first batch that writes, or the one that makes an order.
let between = null;
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  calls += 1;
  if (between && queries.some((query) => (between.order ? /^\s*INSERT INTO engine_orders/ : /^\s*(INSERT|UPDATE|DELETE)/).test(query.query))) { const work = between; between = null; work(); }
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.exec()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const files = new Map();
const BUCKET = { put(key, bytes) { files.set(key, new Uint8Array(bytes)); }, get(key) { const bytes = files.get(key); return bytes ? { body: bytes, arrayBuffer: async () => bytes.slice().buffer } : null; }, delete(key) { files.delete(key); } };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com'), mate = as('mate', 'mate@example.com'), booker = as('booker', 'booker@example.com');
const aoife = as('aoife', 'aoife@example.com'), brian = as('brian', 'brian@example.com');
let ip = 0;
async function send(path, { method = 'GET', data, body, headers = {} } = {}, status = 200) {
  calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: body ?? (data ? JSON.stringify(data) : undefined) }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return text ? JSON.parse(text) : {};
}
const call = (path, options = {}, status) => send(path, { ...options, headers: { origin, ...options.headers } }, status);
let key1;
const agent = (path, { key = key1, headers = {}, ...options } = {}, status) => send(path, { ...options, headers: { ...headers, authorization: 'Bearer ' + key } }, status);
const get = (query, ...args) => sql.prepare(query).get(...args);
const rowsOf = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row }));
const put = (query, ...args) => sql.prepare(query).run(...args);
const minutes = (count) => new Date(Date.now() + count * 60000).toISOString();
const A = { candidateId: 'aoife', email: 'aoife@example.com' }, B = { candidateId: 'brian', email: 'brian@example.com' };
for (const [headers, name] of [[aoife, 'Aoife'], [brian, 'Brian']]) {
  await call('/api/account', { method: 'POST', headers });
  await call('/api/me/details', { method: 'PUT', headers, data: { values: { name, locations: 'Dublin', educationLevel: 'master', roles: 'Analyst', skills: 'SQL' } } });
}
for (const id of ['aoife', 'brian']) {
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?)", id, minutes(-900));
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)", id + ':as', id, minutes(-900), minutes(-900));
  put("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, updated_by, updated_at) VALUES (?, 1, 4, ?, 'owner@example.com', ?)", id, minutes(-900), minutes(-900));
}
for (const [email, role] of [['mate@example.com', 'admin'], ['booker@example.com', 'bookings']]) await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email, role, enabled: true } });
const newKey = async (name, scope) => (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name, scope } }, 201)).key;
key1 = await newKey('desk-1');
const key2 = await newKey('desk-2');
const studio = await newKey('studio', 'scraper');
let keys = 0;
const hex = () => (++keys).toString(16).padStart(32, '0');
const V2 = 'gradharbour.applydesk.push.v2', V3 = 'gradharbour.applyjet.push.v3';
const sync = async (records, { key, schema = V3 } = {}) => {
  const answer = await agent('/api/agent/sync', { method: 'POST', key, data: { schema, records: records.map((record) => ({ key: hex(), ...record })) } });
  assert.equal(answer.schema, schema, 'the answer repeats the schema that was sent');
  return answer.results;
};
const lease = (who, stage, status, key) => agent('/api/agent/leases', { method: 'POST', key, data: { ...who, stage, seconds: 3600 } }, status);
const job = (name) => 'https://jobs.example.com/' + name;
const role = async (who, name, more = {}) => {
  const [result] = await sync([{ kind: 'match', ...who, url: job(name), company: 'Company ' + name, role: 'Analyst', location: 'Dublin', ...more }]);
  assert.equal(result.state, 'created', JSON.stringify(result));
  return result.id;
};
for (const who of [A, B]) for (const stage of ['find', 'tailor', 'apply', 'track']) await lease(who, stage);

// ---------- The roster and the person's file ----------
const BEAT = 'gradharbour.applyjet.beat.v1';
const beat = (data = {}, options = {}, status) => agent('/api/agent/beat', { method: 'POST', data: { schema: BEAT, ...data }, ...options }, status);
const file = (who, query = '', status, key) => agent('/api/agent/people/' + who.candidateId + query, { key, headers: { 'X-Candidate-Email': who.email } }, status);
const onRoster = async (who) => (await agent('/api/agent/roster')).people.find((person) => person.candidateId === who.candidateId);
const a1 = await role(A, 'a1', { runId: 'r-old-0001' });
const a2 = await role(A, 'a2');
const b1 = await role(B, 'b1');
assert.equal(get('SELECT run_id AS id FROM matches WHERE id = ?', a1).id, 'r-old-0001', 'a role keeps the run that found it');
{
  const [bad] = await sync([{ kind: 'match', ...A, url: job('a9'), company: 'C', role: 'R', runId: 'no spaces here' }]);
  assert.deepEqual([bad.state, bad.status], ['rejected', 422]);
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES ('hand', 'aoife', 'Hand', 'Analyst', 'Dublin', ?, '', 'pending', ?)", job('hand'), minutes(-600));
  const list = await agent('/api/agent/roster');
  assert(calls <= 4, 'the roster takes ' + calls + ' calls');
  assert.equal(list.sameJob, 2);
  assert.equal(list.logId, get('SELECT MAX(id) AS id FROM staff_activity').id);
  const before = list.people.find((person) => person.candidateId === 'aoife');
  assert.deepEqual([before.paused, before.autopilot, before.dailyCap, before.builtToday], [false, true, 4, 0]);
  const whole = await file(A);
  assert(calls <= 8, 'the person\'s file takes ' + calls + ' calls');
  assert.equal(whole.settingsRev, before.settingsRev, 'the roster and the file name the same version');
  assert.equal(whole.jobsRev, before.jobsRev);
  assert.deepEqual(whole.facts, { state: 'none', version: 0, text: '', cvId: null, draftCvId: null });
  assert.deepEqual([whole.settings['schedule.min_fit'], whole.settings['resume.limits.ats'], whole.settings['resume.limits.aim']], [70, 85, 90]);
  assert.deepEqual(whole.matches.map((match) => [match.id, match.queue, match.addedBy]).sort(), [[a1, 'ready-to-decide', 'tool'], [a2, 'ready-to-decide', 'tool'], ['hand', null, 'team']].sort());
  // An own value reaches only its customer, and changes only that customer's settingsRev.
  const other = (await onRoster(B)).settingsRev;
  put("INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at) VALUES ('aoife', '{\"schedule.min_fit\":90}', 1, 'owner@example.com', ?)", minutes(0));
  assert.notEqual((await onRoster(A)).settingsRev, before.settingsRev);
  assert.equal((await onRoster(B)).settingsRev, other);
  assert.deepEqual([(await file(A)).settings['schedule.min_fit'], (await file(B)).settings['schedule.min_fit']], [90, 70]);
  // A value for everybody changes it for both.
  put("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('engine', '{\"customer\":{\"schedule.min_fit\":80},\"team\":{\"sameJob\":3}}', 'owner@example.com', ?)", minutes(0));
  assert.notEqual((await onRoster(B)).settingsRev, other);
  assert.deepEqual([(await file(A)).settings['schedule.min_fit'], (await file(B)).settings['schedule.min_fit'], (await agent('/api/agent/roster')).sameJob], [90, 80, 3]);
  put("DELETE FROM crm_settings WHERE key = 'engine'"); put('DELETE FROM engine_settings');
  // since: only what changed at that moment or later. The rest of the file is whole.
  put('UPDATE applydesk_queue SET updated_at = ? WHERE match_id = ?', minutes(-30), a1);
  put('UPDATE matches SET created_at = ? WHERE id IN (?, ?)', minutes(-60), a1, a2);
  put('UPDATE applydesk_queue SET updated_at = ? WHERE match_id = ?', minutes(-50), a2);
  const rev = (await file(A)).jobsRev;
  assert.equal(rev, get('SELECT updated_at AS at FROM applydesk_queue WHERE match_id = ?', a1).at);
  const part = await file(A, '?since=' + encodeURIComponent(rev));
  assert.deepEqual(part.matches.map((match) => match.id), [a1], 'the newest one again, the older ones not');
  assert.equal(part.profile.name, 'Aoife');
  put('UPDATE matches SET closed_at = ? WHERE id = ?', minutes(0), 'hand');
  assert.deepEqual((await file(A, '?since=' + encodeURIComponent(rev))).matches.map((match) => match.id).sort(), [a1, 'hand'].sort(), 'a closed role counts as changed');
  await file(A, '?since=yesterday', 422);
  await file({ ...A, email: B.email }, '', 404);
}

// ---------- Beats ----------
const order = (who, kind, more = {}) => Number(put(`INSERT INTO engine_orders (candidate_id, kind, match_id, note, asked_by, asked_at, expires_at) VALUES (?, ?, ?, ?, 'mate@example.com', ?, ?)`,
  who.candidateId, kind, more.matchId || '', more.note || null, minutes(more.asked ?? 0), minutes((more.asked ?? 0) + 1440)).lastInsertRowid);
const orderRow = (id) => ({ ...get('SELECT state, tries, taken_by AS by, message, run_id AS run FROM engine_orders WHERE id = ?', id) });
const runRow = (id) => { const row = get('SELECT state, agent, step, done, total, candidate_id AS who FROM engine_runs WHERE id = ?', id); return row ? { ...row } : null; };
const work = (who, runId, more = {}) => ({ runId, ...who, startedAt: minutes(-5), step: 'write', done: 1, total: 3, ...more });
{
  // Who may beat at all, and what is not taken.
  assert.match((await beat({}, { key: studio }, 403)).error, /Scrape Studio/);
  assert.match((await agent('/api/agent/evals', { method: 'POST', key: studio, data: {} }, 403)).error, /Scrape Studio/);
  assert.match((await agent('/api/agent/people/aoife/facts', { method: 'POST', key: studio, data: {} }, 403)).error, /Scrape Studio/);
  await agent('/api/agent/beat', { method: 'POST', key: 'gha_' + 'x'.repeat(43), data: { schema: BEAT } }, 401);
  await beat({ schema: V3 }, {}, 422);
  for (const wrong of [{ runs: 'x' }, { runs: [1] }, { runs: [work(A, 'short')] }, { runs: [work(A, 'r-00000001', { step: 'apply' })] }, { runs: [work(A, 'r-00000001'), work(A, 'r-00000002')] }, { runs: [work(A, 'r-00000001'), work(B, 'r-00000001')] },
    { orders: [{ id: 1, state: 'waiting' }] }, { since: -1 }, { take: 6 }, { nextRunAt: 'soon' }]) await beat(wrong, {}, 422);
  assert.equal(get('SELECT COUNT(*) AS n FROM engine_runs').n, 0);

  // An idle beat. The log gets no line, the key keeps the version of the tool and the next start.
  const log = get('SELECT MAX(id) AS id FROM staff_activity').id;
  const idle = await beat({ app: '2026.12.24+b2d7988', nextRunAt: '2026-12-24T15:00:00Z' });
  assert(calls <= 6, 'a beat takes ' + calls + ' calls');
  assert.deepEqual({ ...idle, at: '', app: null }, { at: '', everySeconds: 120, since: log, changed: null, stop: [], orders: [], runsLeftToday: 48, works: 'auto', app: null }, 'without since the tool reads everything');
  assert.equal(get('SELECT MAX(id) AS id FROM staff_activity').id, log);
  assert.deepEqual({ ...get("SELECT app_version AS app, next_run_at AS next FROM agent_keys WHERE name = 'desk-1'") }, { app: '2026.12.24+b2d7988', next: '2026-12-24T15:00:00.000Z' });
  await beat({ app: '2026.12.24+b2d7988' });
  // Settings that only one side knows. An older tool names those of our list it does not know, a newer one those that we do not have. Nothing stops for it.
  {
    const told = async () => { const { tool, catalogue } = await call('/api/staff/engine', { headers: owner }); return { ...tool.news, marked: catalogue.filter((entry) => entry.unknownTo).map((entry) => [entry.key, entry.unknownTo]) }; };
    const none = { unknown: [], more: [], marked: [] };
    assert.deepEqual(await told(), none, 'a tool that says nothing about it is no news');
    for (const settings of ['x', {}, { unknown: 'gh.length', more: [] }]) await beat({ settings }, {}, 422);
    // gh.jobs is read by the website only, "gh.nothing" is in no list, and names that are none are left out.
    await beat({ settings: { unknown: ['gh.sections', 'resume.color', 'gh.jobs', 'gh.nothing', '<b>', 7], more: [{ key: 'resume.photo_size', name: 'Photo size' }, { key: 'resume.font', name: 'Font' }, { key: 'x y', name: 'Odd' }, null] } });
    assert.deepEqual(await told(), { unknown: [{ label: 'Own order', tools: ['desk-1'] }, { label: 'Colour of the headings', tools: ['desk-1'] }], more: ['Photo size'], marked: [['resume.color', ['desk-1']], ['gh.sections', ['desk-1']]] });
    assert.ok((await call('/api/staff/engine/defaults', { headers: owner })).catalogue.find((entry) => entry.key === 'gh.sections').unknownTo);
    await beat({});
    assert.equal((await told()).more.length, 1, 'a beat in the middle of a run says nothing about it and changes nothing');
    await beat({ settings: { unknown: Array.from({ length: 5000 }, (_, i) => 'gh.k' + i), more: Array.from({ length: 300 }, (_, i) => ({ key: 'resume.k' + i, name: 'n'.repeat(500) })) } });
    assert.ok(get("SELECT length(value) AS n FROM automation_state WHERE key = 'engine-settings:desk-1'").n <= 400, 'a tool gone wrong fills nothing');
    await beat({ settings: { unknown: [], more: [] } });
    assert.deepEqual(await told(), none, 'after its update it knows all of them');
  }
  assert.equal(get("SELECT next_run_at AS next FROM agent_keys WHERE name = 'desk-1'").next, null, 'no next start said: none is shown');

  // The first beat makes the row, the same beat again changes nothing else.
  const first = work(A, 'r-aoife-0001', { note: 'Company a1,\n analyst', settingsRev: 'p1', steps: [{ step: 'find', at: '2026-12-24T14:00:12Z', seconds: 210, count: 14 }, { step: 'nonsense' }], waits: [{ kind: 'fact', text: 'Two job dates are missing' }, { kind: 'odd', text: 'x' }, { kind: 'cv' }] });
  assert.equal((await beat({ runs: [first] })).everySeconds, 60);
  const saved = get("SELECT note, steps_json AS steps, waits_json AS waits, settings_rev AS rev FROM engine_runs WHERE id = 'r-aoife-0001'");
  assert.deepEqual([saved.note, JSON.parse(saved.steps), JSON.parse(saved.waits), saved.rev], ['Company a1, analyst', [{ step: 'find', at: '2026-12-24T14:00:12.000Z', seconds: 210, count: 14 }],
    [{ kind: 'fact', matchId: '', text: 'Two job dates are missing' }, { kind: 'other', matchId: '', text: 'x' }], 'p1']);
  await beat({ runs: [first] });
  assert.deepEqual(rowsOf('SELECT id, state FROM engine_runs'), [{ id: 'r-aoife-0001', state: 'working' }], 'the same beat twice is one row');
  await beat({ runs: [work(A, 'r-aoife-0001', { step: 'check', done: 3 }), work(B, 'r-brian-0001')] });
  assert.deepEqual([runRow('r-aoife-0001').step, runRow('r-aoife-0001').done, runRow('r-brian-0001').who], ['check', 3, 'brian']);

  // A customer named with another's email is unknown, and nothing is written for either.
  const mixed = await beat({ runs: [work({ candidateId: 'aoife', email: B.email }, 'r-mixed-001'), work({ candidateId: 'nobody', email: 'n@example.com' }, 'r-mixed-002')] });
  assert.deepEqual(mixed.stop, [{ candidateId: 'aoife', why: 'unknown' }, { candidateId: 'nobody', why: 'unknown' }]);
  assert.equal(runRow('r-mixed-001'), null);
  // A run id cannot be moved to another customer.
  assert.deepEqual((await beat({ runs: [work(B, 'r-aoife-0001')] })).stop, [{ candidateId: 'brian', why: 'busy' }]);
  assert.equal(runRow('r-aoife-0001').who, 'aoife');
  // Nor is a word of the run written over, by another customer's beat or by another key that uses the same id.
  await beat({ runs: [work(B, 'r-aoife-0001', { step: 'find', note: 'Not hers' })] });
  await beat({ runs: [work(A, 'r-aoife-0001', { step: 'find', note: 'Not this key\'s' })] }, { key: key2 });
  assert.deepEqual({ ...get("SELECT step, agent, candidate_id AS who, note FROM engine_runs WHERE id = 'r-aoife-0001'") }, { step: 'check', agent: 'desk-1', who: 'aoife', note: null });

  // Two keys at once: the working run wins, the newcomer reads its customer in stop. After 20 silent minutes it gives way.
  assert.deepEqual((await beat({ runs: [work(A, 'r-aoife-k2-1')] }, { key: key2 })).stop, [{ candidateId: 'aoife', why: 'busy' }]);
  assert.equal(runRow('r-aoife-k2-1'), null);
  put("UPDATE engine_runs SET beat_at = ? WHERE id = 'r-aoife-0001'", minutes(-21));
  assert.deepEqual((await beat({ runs: [work(A, 'r-aoife-k2-1')] }, { key: key2 })).stop, []);
  assert.deepEqual([runRow('r-aoife-0001').state, runRow('r-aoife-k2-1').state, runRow('r-aoife-k2-1').agent], ['stopped', 'working', 'desk-2']);
  // The beat that comes too late: the row stays closed.
  assert.deepEqual((await beat({ runs: [work(A, 'r-aoife-0001')] })).stop, [{ candidateId: 'aoife', why: 'busy' }]);
  assert.equal(runRow('r-aoife-0001').state, 'stopped');
  // A newer run of the same key closes the older one. A late beat of the older one does not take its place back.
  await beat({ runs: [work(A, 'r-aoife-k2-2', { startedAt: minutes(-1) })] }, { key: key2 });
  assert.deepEqual([runRow('r-aoife-k2-1').state, runRow('r-aoife-k2-2').state], ['stopped', 'working']);
  await beat({ runs: [work(A, 'r-aoife-k2-0', { startedAt: minutes(-30) })] }, { key: key2 });
  assert.equal(runRow('r-aoife-k2-0'), null);
  assert.equal(get("SELECT COUNT(*) AS n FROM engine_runs WHERE state = 'working' AND candidate_id = 'aoife'").n, 1);
  // Both keys start for the same customer in the same moment: the second finds the row that came in between.
  put("UPDATE engine_runs SET state = 'done'");
  between = () => put("INSERT INTO engine_runs (id, candidate_id, agent, started_at, beat_at) VALUES ('r-between-1', 'aoife', 'desk-2', ?, ?)", minutes(0), minutes(0));
  assert.deepEqual((await beat({ runs: [work(A, 'r-aoife-0002')] })).stop, [{ candidateId: 'aoife', why: 'busy' }]);
  assert.equal(runRow('r-aoife-0002'), null);
  put("UPDATE engine_runs SET state = 'done'");

  // changed: only customers with lines this key did not write. null after more than 200 lines, a since from the future, or a value for everybody.
  const since = get('SELECT MAX(id) AS id FROM staff_activity').id;
  assert.deepEqual((await beat({ since })).changed, []);
  const line = (by, who, subject = who) => put("INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES (?, 'staff', ?, ?, 'Tested', ?, ?, ?)", 'T-test-' + hex(), by, by, subject, minutes(0), who);
  line('agent:desk-1', 'aoife'); line('mate@example.com', 'brian'); line('mate@example.com', 'brian'); line('mate@example.com', null, 'invoice');
  const news = await beat({ since });
  assert.deepEqual([news.changed, news.since], [['brian'], since + 4]);
  assert.deepEqual((await beat({ since }, { key: key2 })).changed.sort(), ['aoife', 'brian']);
  assert.equal((await beat({ since: since + 999 })).changed, null);
  // Who of the team does what is no news for the tool, else one share-out would make it read every customer again.
  put("INSERT INTO staff_activity (actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES ('staff', 'mate', 'mate@example.com', 'Roles given to a teammate', 'aoife', ?, 'aoife'), ('staff', 'mate', 'mate@example.com', 'Responsible teammate changed', 'aoife', ?, 'aoife')", minutes(0), minutes(0));
  assert.deepEqual((await beat({ since })).changed, ['brian']);
  line('owner@example.com', null, 'engine');
  assert.equal((await beat({ since: since + 4 })).changed, null, 'values for everybody touch every customer');
  const many = get('SELECT MAX(id) AS id FROM staff_activity').id;
  for (let i = 0; i < 200; i += 1) line('mate@example.com', 'brian');
  assert.deepEqual((await beat({ since: many })).changed, ['brian']);
  line('mate@example.com', 'brian');
  assert.equal((await beat({ since: many })).changed, null);
}

// ---------- Orders over the beat ----------
{
  const one = order(A, 'run'), two = order(B, 'cv', { matchId: b1, note: 'Put the reporting work first' });
  assert.deepEqual((await beat({ take: 0 })).orders, [], 'take 0: the tool has no hands free');
  const given = await beat();
  assert.deepEqual(given.orders.map(({ leaseUntil, ...rest }) => rest), [{ id: one, candidateId: 'aoife', kind: 'run', matchId: '', note: '' }, { id: two, candidateId: 'brian', kind: 'cv', matchId: b1, note: 'Put the reporting work first' }]);
  assert.equal(given.everySeconds, 60);
  assert.deepEqual((await beat({}, { key: key2 })).orders, [], 'an order goes to one key');
  // Each beat makes the lease longer, the number of tries stays.
  put('UPDATE engine_orders SET lease_until = ? WHERE id = ?', minutes(1), one);
  const again = (await beat()).orders.find((item) => item.id === one);
  assert(again.leaseUntil > minutes(14));
  assert.equal(orderRow(one).tries, 1);
  // A lapsed lease: the order waits again and the other key takes it. The first key's answer then comes too late and changes nothing.
  put('UPDATE engine_orders SET lease_until = ? WHERE id = ?', minutes(-1), one);
  assert.deepEqual((await beat({}, { key: key2 })).orders.map((item) => item.id), [one]);
  assert.deepEqual([orderRow(one).by, orderRow(one).tries], ['desk-2', 2]);
  await beat({ orders: [{ id: one, state: 'done', message: 'Done' }] });
  assert.equal(orderRow(one).state, 'taken');
  // The key that lost its lease but finished before anybody else took it: the answer counts.
  put('UPDATE engine_orders SET lease_until = ? WHERE id = ?', minutes(-1), two);
  await beat({ take: 0 }, { key: key2 });
  assert.equal(orderRow(two).state, 'waiting');
  await beat({ take: 0, orders: [{ id: two, state: 'done', message: 'CV version 3 is there', runId: 'r-brian-0009' }] });
  assert.deepEqual(orderRow(two), { state: 'done', tries: 1, by: 'desk-1', message: 'CV version 3 is there', run: 'r-brian-0009' });
  await beat({ take: 0, orders: [{ id: two, state: 'failed', message: 'No' }] });
  assert.equal(orderRow(two).state, 'done', 'an order that is done stays done');
  // The third time nobody finishes it: it fails with the reason. A waiting one that nobody took for a day runs out.
  put('UPDATE engine_orders SET lease_until = ?, tries = 3 WHERE id = ?', minutes(-1), one);
  const old = order(B, 'find', { asked: -1500 });
  await beat({ take: 0 });
  assert.deepEqual([orderRow(one).state, orderRow(one).message], ['failed', 'Taken 3 times and never finished.']);
  assert.deepEqual([orderRow(old).state, orderRow(old).message], ['expired', 'Nobody took it within 24 hours.']);
  // Never more than five at a time.
  const roles = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].map((name) => order(A, 'cv', { matchId: name }));
  assert.equal((await beat({ take: 3 })).orders.length, 3);
  assert.equal((await beat()).orders.length, 5);
  assert.equal(orderRow(roles[5]).state, 'waiting');
  // Nothing for a customer another key works for.
  await beat({ take: 0, runs: [work(B, 'r-brian-k2')] }, { key: key2 });
  const taken = order(B, 'run');
  assert(!(await beat({ orders: roles.slice(0, 5).map((id) => ({ id, state: 'done' })) })).orders.some((item) => item.id === taken));
  assert((await beat({}, { key: key2 })).orders.some((item) => item.id === taken));
  // Deleting, ended and withdrawn customers: no order is given, one that was given is taken back, and the reason is said.
  for (const [why, off, on] of [['deleting', () => put('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)', 'brian', minutes(0)), () => put('DELETE FROM service_deletion_requests')],
    ['ended', () => put("UPDATE customer_services SET expires_on = '2026-01-01' WHERE candidate_id = 'brian'"), () => put("UPDATE customer_services SET expires_on = '2099-12-31' WHERE candidate_id = 'brian'")],
    ['stopped', () => put("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'brian'"), () => put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'brian'")]]) {
    off();
    const answer = await beat({ runs: [work(B, 'r-brian-k2')] }, { key: key2 });
    assert.deepEqual([answer.stop, answer.orders.filter((item) => item.candidateId === 'brian')], [[{ candidateId: 'brian', why }], []], why);
    assert.deepEqual((await beat({ take: 0 }, { key: key2 })).stop, [{ candidateId: 'brian', why }], 'also said when only the order is left');
    on();
  }
  put("UPDATE engine_orders SET state = 'cancelled' WHERE state IN ('waiting', 'taken')");
  put("UPDATE engine_runs SET state = 'done' WHERE state = 'working'");
}

// ---------- Evaluations ----------
const evals = (who, items, more = {}, status, key) => agent('/api/agent/evals', { method: 'POST', key, data: { ...who, evals: items, ...more } }, status);
const roleRow = (id) => ({ ...get('SELECT fit_json AS fit, eval_json AS eval, decision FROM matches WHERE id = ?', id) });
{
  const good = { matchId: a1, score: 84, verdict: 'Apply', flags: ['Level not stated'], confidence: 'high', real: 'Open on the employer\'s own board', gaps: ['Power BI', 'b', 'c', 'd', 'e', 'too many'], lead: ['Monthly reporting in SQL'],
    rows: [{ need: 'SQL', weight: 3, fit: 'strong', proof: 'Reporting job, 2023 to 2026' }, { need: '' }] };
  const { results } = await evals(A, [good, { ...good, matchId: b1 }, { ...good, matchId: 'nothing' }, { ...good, matchId: a2, score: 101 }, { ...good, score: 10 }], { runId: 'r-aoife-0003' });
  assert(calls <= 4, 'the evaluations take ' + calls + ' calls');
  assert.deepEqual(results.map((item) => [item.matchId, item.state]), [[a1, 'saved'], [b1, 'ignored'], ['nothing', 'ignored'], [a2, 'rejected'], [a1, 'ignored']]);
  assert.equal(results[1].why, results[2].why, 'another customer\'s role and one that does not exist answer the same');
  assert.deepEqual(JSON.parse(roleRow(a1).fit), { score: 84, verdict: 'Apply', flags: ['Level not stated'] });
  const kept = JSON.parse(roleRow(a1).eval);
  assert.deepEqual([kept.gaps.length, kept.rows.length, kept.confidence, kept.runId], [5, 1, 'high', 'r-aoife-0003']);
  assert.deepEqual([roleRow(b1).eval, roleRow(a2).eval], [null, null]);
  // Sent again: written over in place. Very long: the rows go, the rest stays, and the database takes it.
  await evals(A, [{ ...good, score: 71, rows: Array(12).fill({ need: 'n'.repeat(120), weight: 1, fit: 'weak', proof: 'ü'.repeat(200) }) }]);
  assert.deepEqual([JSON.parse(roleRow(a1).fit).score, JSON.parse(roleRow(a1).eval).rows.length < 12, roleRow(a1).eval.length <= 4000], [71, true, true]);
  // Half an emoji counts six letters in JSON. It goes, also when no row is left that could make room.
  const half = '\udc00a\ud83d '.repeat(60);
  await evals(A, [{ ...good, score: 71, real: half, gaps: Array(5).fill(half), lead: Array(3).fill(half), rows: [] }]);
  assert.deepEqual([JSON.parse(roleRow(a1).eval).real.slice(0, 5), roleRow(a1).eval.length <= 4000], ['a a a', true]);
  // A decided and a closed role stay as they are, also when the team decides in that very moment.
  put("UPDATE matches SET decision = 'declined', decided_at = ? WHERE id = ?", minutes(0), a2);
  assert.match((await evals(A, [{ ...good, matchId: a2 }])).results[0].why, /already decided/);
  between = () => put("UPDATE matches SET decision = 'approved', decided_at = ? WHERE id = ?", minutes(0), a1);
  assert.deepEqual((await evals(A, [{ ...good, score: 99 }])).results.map((item) => item.state), ['ignored']);
  assert.equal(JSON.parse(roleRow(a1).fit).score, 71);
  put("UPDATE matches SET decision = 'pending', decided_at = NULL");
  await evals({ ...A, email: B.email }, [good], {}, 404);
  await evals(A, [], {}, 422);
  await evals(A, Array(21).fill(good), {}, 422);
  // Nothing of it is ever at the customer.
  const pages = JSON.stringify(await Promise.all(['/api/progress', '/api/me/details'].map((path) => call(path, { headers: aoife }))));
  assert.doesNotMatch(pages, /Level not stated|Monthly reporting in SQL|"eval|"fit"/);
}

// ---------- Facts ----------
const facts = (who, data, status, key) => agent('/api/agent/people/' + who.candidateId + '/facts', { method: 'POST', key, data, headers: { 'X-Candidate-Email': who.email } }, status);
{
  put("INSERT INTO candidate_cvs (id, candidate_id, filename, bytes, created_at) VALUES ('cv-aoife-1', 'aoife', 'cv.pdf', 100, ?)", minutes(-60));
  put("INSERT INTO candidate_cvs (id, candidate_id, filename, bytes, created_at) VALUES ('cv-brian-1', 'brian', 'cv.pdf', 100, ?)", minutes(-60));
  const before = (await onRoster(A)).settingsRev;
  assert.deepEqual(await facts(A, { text: 'Worked at X\r\nfrom 2020: to be confirmed', cvId: 'cv-aoife-1' }, 201), { state: 'created', version: 1 });
  assert(calls <= 4, 'the facts take ' + calls + ' calls');
  assert.deepEqual(await facts(A, { text: 'Worked at X\nfrom 2020: to be confirmed', cvId: 'cv-aoife-1' }), { state: 'duplicate', version: 1 });
  assert.deepEqual(await facts(A, { text: 'Worked at X from 2020', cvId: 'cv-aoife-1' }, 201), { state: 'created', version: 2 });
  assert.match((await facts(A, { text: 'x', cvId: 'cv-brian-1' }, 409)).error, /another CV/);
  await facts({ ...A, email: B.email }, { text: 'x' }, 404);
  await facts(A, { text: ' ' }, 422);
  await facts(A, { text: 'x'.repeat(60001) }, 422);
  assert.notEqual((await onRoster(A)).settingsRev, before);
  // A draft never leaves the server. Only the confirmed text does.
  const draft = await file(A);
  assert.deepEqual(draft.facts, { state: 'draft', version: 2, text: '', cvId: null, draftCvId: 'cv-aoife-1' });
  assert(!JSON.stringify(draft).includes('Worked at X'));
  put("UPDATE customer_facts SET confirmed_text = 'Confirmed facts', confirmed_cv_id = 'cv-aoife-1' WHERE candidate_id = 'aoife'");
  assert.deepEqual([(await file(A)).facts.state, (await file(A)).facts.text, (await file(B)).facts.state], ['confirmed', 'Confirmed facts', 'none']);
}

// ---------- A CV with its run, its order and the longer report ----------
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
let copies = 0;
const report64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const cv = (who, name, extra = {}, status = 201, key) => {
  const body = Buffer.concat([pdf, Buffer.from('\n'.repeat(copies += 1))]); // each file is a new one
  return agent('/api/agent/cv', { method: 'PUT', key, body, headers: { 'content-type': 'application/pdf', 'x-record-key': hex(), 'x-candidate-id': who.candidateId, 'x-candidate-email': who.email, 'x-job-url': job(name),
    'x-content-sha256': createHash('sha256').update(body).digest('hex'), 'x-ats-score': '88', 'x-filename': 'cv.pdf', ...extra } }, status);
};
const cvRow = (id) => ({ ...get('SELECT run_id AS run, order_id AS "order", ats_detail_json AS detail FROM application_cv_versions WHERE id = ?', id) });
{
  await beat({ runs: [work(A, 'r-aoife-0004')] });
  const report = { overall: 88, technical: { pct: 90, got: 18, total: 20 }, pages: 1, missing: ['power bi'], scorer: 'ATS Hound 2026.12', rules: 'p12', goal: 85, keywords: { found: 38, total: 40 }, matched: ['sql', 'python', 'sql'], checks: [{ name: 'pages', ok: true, note: '1 of 1' }] };
  const made = await cv(A, 'a1', { 'x-run-id': 'r-aoife-0004', 'x-ats-report': report64(report) });
  assert.deepEqual([cvRow(made.id).run, cvRow(made.id).order], ['r-aoife-0004', null]);
  const kept = JSON.parse(cvRow(made.id).detail);
  assert.deepEqual([kept.scorer, kept.rules, kept.goal, kept.keywords, kept.matched, kept.checks], ['ATS Hound 2026.12', 'p12', 85, { found: 38, total: 40 }, ['sql', 'python'], [{ name: 'pages', ok: true, note: '1 of 1' }]]);
  // The old report is stored exactly as before.
  const old = await cv(A, 'a2', { 'x-ats-report': report64({ overall: 88, pages: 1, humanize: 0 }) });
  assert.equal(cvRow(old.id).detail, '{"pages":1,"humanize":0}');
  // Too long for the column: the notes of passed checks go first, then matched words from the end. A failed check keeps its note.
  const long = await cv(A, 'a2', { 'x-ats-report': report64({ overall: 88, matched: Array.from({ length: 40 }, (_, i) => 'w' + String(i).padStart(2, '0') + 'x'.repeat(37)), checks: Array.from({ length: 20 }, (_, i) => ({ name: 'check-' + i, ok: i > 3, note: 'n'.repeat(80) })),
    title: { detected: 't'.repeat(120), inCv: true }, degree: { ok: true, note: 'd'.repeat(200) } }) });
  const short = JSON.parse(cvRow(long.id).detail);
  assert(cvRow(long.id).detail.length <= 4000);
  assert.deepEqual([short.checks.length, short.checks.slice(0, 4).every((check) => check.note.length === 80), short.checks.some((check) => check.ok && !check.note)], [20, true, true]);
  for (const wrong of [{ goal: 101 }, { matched: ['x'.repeat(41)] }, { matched: Array(41).fill('x') }, { checks: [{ name: 'x' }] }, { checks: Array(21).fill({ name: 'x', ok: true }) }, { keywords: 3 }]) await cv(A, 'a2', { 'x-ats-report': report64({ overall: 88, ...wrong }) }, 422);
  await cv(A, 'a2', { 'x-run-id': 'x' }, 422);
  await cv(B, 'b1', { 'x-run-id': 'r-aoife-0004' }, 409);
  await cv(B, 'b1', { 'x-candidate-email': A.email }, 404);

  // The daily limit is 4. Aoife has 3 today: one more, then no more, except the CV the team asked for.
  assert.equal((await onRoster(A)).builtToday, 3);
  await cv(A, 'a2');
  await cv(A, 'a2', {}, 429);
  const asked = order(A, 'cv', { matchId: a2 });
  await cv(A, 'a2', {}, 429); // nobody took it yet
  await beat();
  const forOrder = await cv(A, 'a2');
  assert.equal(cvRow(forOrder.id).order, asked);
  assert.equal((await onRoster(A)).builtToday, 4, 'it does not count');
  await beat({ orders: [{ id: asked, state: 'done' }] });
  await cv(A, 'a2', {}, 429);
  assert.equal((await onRoster(B)).builtToday, 0);
}

// ---------- The end of a run ----------
const ended = (who, data = {}, status = 201, key) => agent('/api/agent/runs', { method: 'POST', key, data: { ...who, startedAt: minutes(-20), finishedAt: minutes(0), found: 3, built: 1, ...data } }, status);
const summaries = (who) => get('SELECT COUNT(*) AS n FROM applydesk_runs WHERE candidate_id = ?', who.candidateId).n;
{
  // As the older tool sends it: without a run, without an email. With an email, it must be the right one.
  assert.deepEqual(Object.keys(await ended({ candidateId: 'aoife' })), ['id']);
  await ended({ candidateId: 'nobody' }, {}, 404);
  await ended({ candidateId: 'aoife', email: B.email }, {}, 404);
  await ended({ candidateId: 'aoife' }, { runId: 'r-aoife-0004' }, 404);
  assert.equal(summaries(A), 1);
  // With runId it closes the run and its order, once.
  const asked = order(A, 'run');
  await beat({ runs: [work(A, 'r-aoife-0004', { orderId: asked })] });
  const closed = await ended(A, { runId: 'r-aoife-0004', settingsRev: 'p13', checkedOpenUrls: [job('a1')] });
  assert.deepEqual([runRow('r-aoife-0004').state, orderRow(asked).state, orderRow(asked).run, summaries(A)], ['done', 'done', 'r-aoife-0004', 2]);
  assert.equal(get("SELECT settings_rev AS rev FROM engine_runs WHERE id = 'r-aoife-0004'").rev, 'p13');
  assert(get("SELECT value FROM automation_state WHERE key = ?", 'applydesk-open:' + a1), 'roles seen open are noted as before');
  const log = get('SELECT COUNT(*) AS n FROM staff_activity').n;
  assert.deepEqual(await ended(A, { runId: 'r-aoife-0004' }, 200), { id: closed.id, state: 'duplicate' });
  assert.deepEqual([summaries(A), get('SELECT COUNT(*) AS n FROM staff_activity').n], [2, log]);
  await ended(B, { runId: 'r-aoife-0004' }, 409);
  await ended(A, { runId: 'r-aoife-0004' }, 409, key2);
  // The beat after the end changes nothing and says so.
  assert.deepEqual((await beat({ runs: [work(A, 'r-aoife-0004')] })).stop, [{ candidateId: 'aoife', why: 'over' }]);
  assert.equal(runRow('r-aoife-0004').state, 'done');
  // Sent twice in the same moment: one summary.
  between = () => put("INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, run_id) VALUES ('same-time', 'aoife', 'desk-1', ?, ?, 'r-aoife-0005')", minutes(-9), minutes(-1));
  assert.deepEqual(await ended(A, { runId: 'r-aoife-0005' }, 200), { id: 'same-time', state: 'duplicate' });
  // A run that was stopped by the clock and then ends after all, one that never sent a beat, and one that failed.
  await beat({ runs: [work(A, 'r-aoife-0006')] });
  put("UPDATE engine_runs SET state = 'stopped' WHERE id = 'r-aoife-0006'");
  await ended(A, { runId: 'r-aoife-0006' });
  assert.equal(runRow('r-aoife-0006').state, 'done');
  const late = order(A, 'find');
  await beat();
  await ended(A, { runId: 'r-aoife-0007', orderId: late, state: 'failed', errors: ['The job boards did not answer.'] });
  assert.deepEqual([runRow('r-aoife-0007').state, orderRow(late).state, orderRow(late).message], ['failed', 'failed', 'The job boards did not answer.']);
  // A computer that was switched off in the middle says so later. Nobody did the order, so it waits again and any computer may take it, three times at most.
  const broken = order(A, 'run'), off = { orderId: broken, state: 'failed', errors: ['The computer was switched off in between.'] };
  for (const [n, key, state] of [[1, undefined, 'waiting'], [2, key2, 'waiting'], [3, undefined, 'failed']]) {
    await beat({}, { key });
    assert.deepEqual([orderRow(broken).state, orderRow(broken).tries], ['taken', n], 'the order can be taken a ' + n + '. time');
    await ended(A, { runId: 'r-aoife-off-' + n, ...off }, 201, key);
    assert.deepEqual([runRow('r-aoife-off-' + n).state, orderRow(broken).state, orderRow(broken).message], ['failed', state, state === 'failed' ? off.errors[0] : null]);
  }
  {
    // What a run left to a person comes back with the role, the newest word about it. What only our program could not do (kinds cv and fact) lasts until the
    // facts or the settings change, and never because somebody pressed Start or Pause.
    const one = 'left-1', two = 'left-2';
    for (const id of [one, two]) put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES (?, 'aoife', ?, 'Analyst', 'Dublin', ?, '', 'pending', ?)", id, id, job(id), minutes(-600));
    const left = async () => Object.fromEntries((await file(A)).matches.filter((match) => match.waitsFor).map((match) => [match.id, [match.waitsFor, match.waitsApp]]));
    const run = (id, minute, rev, waits) => put("INSERT INTO engine_runs (id, candidate_id, agent, state, waits_json, settings_rev, started_at, beat_at, finished_at) VALUES (?, 'aoife', 'desk-1', 'done', ?, ?, ?, ?, ?)", id, JSON.stringify(waits), rev, minutes(minute), minutes(minute), minutes(minute));
    assert.deepEqual(await left(), {});
    await beat({ runs: [work(A, 'r-aoife-left', { waits: [{ kind: 'cv', matchId: one, text: 'The CV failed our checks 3 times: facts, Tableau', app: '0a1b2c3d4e5f' }, { kind: 'other', matchId: two, text: 'Left alone: in Cork' }] })] });
    assert.deepEqual(JSON.parse(get("SELECT waits_json AS waits FROM engine_runs WHERE id = 'r-aoife-left'").waits)[0].app, '0a1b2c3d4e5f', 'a run says which version of the program gave up');
    await ended(A, { runId: 'r-aoife-left' });
    const rev = (await file(A)).settingsRev;
    put("UPDATE engine_runs SET settings_rev = ? WHERE id = 'r-aoife-left'", rev);
    assert.deepEqual(await left(), { [one]: ['The CV failed our checks 3 times: facts, Tableau', '0a1b2c3d4e5f'] }, 'a role that was only left alone is looked at again by itself');
    run('r-aoife-left-1', -500, rev, [{ kind: 'form', matchId: two, text: 'unreadable: an old word' }, { kind: 'login', matchId: one, text: 'an old word' }]);
    run('r-aoife-left-2', -400, rev, [{ kind: 'login', matchId: two, text: 'The form asks for a log-in', app: 'v2' }]);
    assert.deepEqual((await left())[two], ['The form asks for a log-in', 'v2'], 'the newest word counts');
    // An advert that a person pasted after that: the role is free again, and the tool hears that the text is here. One that a program sent changes nothing.
    const kept = (agent, minute) => put("INSERT INTO role_adverts (match_id, body, agent, read_at) VALUES (?, 'You bring Excel', ?, ?) ON CONFLICT(match_id) DO UPDATE SET agent = excluded.agent, read_at = excluded.read_at", two, agent, minutes(minute));
    const about = async () => { const { waitsFor, advertAt, advertBy } = (await file(A)).matches.find((match) => match.id === two); return [Boolean(waitsFor), Boolean(advertAt), advertBy]; };
    assert.deepEqual(await about(), [true, false, undefined]);
    kept('desk-1', -10); assert.deepEqual(await about(), [true, true, 'tool']);
    kept('mate@example.com', -410); assert.deepEqual(await about(), [true, true, 'team'], 'the run looked again after it was pasted');
    kept('mate@example.com', -10); assert.deepEqual(await about(), [false, true, 'team']);
    put('DELETE FROM role_adverts');
    put("INSERT INTO applydesk_autopilot (candidate_id, running, version, daily_cap, updated_by, updated_at) VALUES ('aoife', 1, 9, 4, 'x', ?) ON CONFLICT(candidate_id) DO UPDATE SET version = version + 1", minutes(0));
    assert.equal(Object.keys(await left()).length, 2, 'Start and Pause change nothing about a CV');
    put("INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at) VALUES ('aoife', '{\"schedule.min_fit\":71}', 91, 'owner@example.com', ?) ON CONFLICT(candidate_id) DO UPDATE SET version = 91", minutes(0));
    assert.deepEqual(await left(), { [two]: ['The form asks for a log-in', 'v2'] }, 'after a change the CV is tried again, and the log-in still waits for a person');
    put("DELETE FROM engine_settings WHERE candidate_id = 'aoife' AND version = 91");
    put("DELETE FROM engine_runs WHERE id LIKE 'r-aoife-left%'"); put("DELETE FROM matches WHERE id LIKE 'left-%'");
  }
  // An order of another customer is not touched by this customer's run.
  const brians = order(B, 'find');
  await beat();
  await ended(A, { runId: 'r-aoife-0008', orderId: brians });
  assert.equal(orderRow(brians).state, 'taken');
  await ended(A, { state: 'gone' }, 422);
  // Nor by a run of another key for the same customer.
  await ended(B, { runId: 'r-brian-k2-9', orderId: brians }, 201, key2);
  assert.equal(orderRow(brians).state, 'taken');
  // What the team took back stays taken back, whatever the tool says about it later.
  put("UPDATE engine_orders SET state = 'cancelled' WHERE id = ?", brians);
  await beat({ take: 0, orders: [{ id: brians, state: 'done' }] });
  await ended(B, { runId: 'r-brian-0020', orderId: brians });
  assert.equal(orderRow(brians).state, 'cancelled');

  // An interview in an employer's email.
  const meeting = { start: '2027-01-12T10:00:00+00:00', end: '2027-01-12T10:30:00+00:00', timeZone: 'Europe/Dublin', format: 'Video', link: 'https://meet.example.com/x', with: 'Ms Byrne' };
  assert.equal((await sync([{ kind: 'application', ...A, url: job('a1'), appliedBy: 'customer', submittedOn: minutes(-3000).slice(0, 10) }]))[0].state, 'created');
  const mail = (more) => sync([{ kind: 'email', ...A, url: job('a1'), category: 'interview', from: 'hr@example.com', subject: 'Interview', receivedOn: minutes(0).slice(0, 10), ...more }]);
  const [noted] = await mail({ meeting });
  assert.equal(noted.state, 'created', JSON.stringify(noted));
  const stored = JSON.parse(get('SELECT meeting_json AS meeting FROM application_updates WHERE id = ?', noted.id).meeting);
  assert.deepEqual([stored.with, stored.state, stored.timeZone, stored.link], ['Ms Byrne', 'confirmed', 'Europe/Dublin', 'https://meet.example.com/x']);
  assert.equal((await mail({ meeting: { ...meeting, state: 'maybe' } }))[0].status, 422);
  assert.equal((await mail({ meeting: 'tomorrow' }))[0].status, 422);
  assert.equal((await mail({ subject: 'Without one' }))[0].state, 'created');
  // A link too long for the column: the interview comes in without it, and the other records of the call are not lost.
  const [far, next] = await sync([{ kind: 'email', ...A, url: job('a1'), category: 'interview', from: 'hr@example.com', subject: 'Long link', receivedOn: minutes(0).slice(0, 10), meeting: { ...meeting, link: 'https://meet.example.com/' + 'x'.repeat(1950) } },
    { kind: 'email', ...A, url: job('a1'), category: 'info', from: 'hr@example.com', subject: 'After it', receivedOn: minutes(0).slice(0, 10) }]);
  assert.deepEqual([far.state, next.state], ['created', 'created']);
  assert.deepEqual([JSON.parse(get('SELECT meeting_json AS meeting FROM application_updates WHERE id = ?', far.id).meeting)].map((item) => [item.link, item.with]), [['', 'Ms Byrne']]);
}

// ---------- Paused by the team (decision 7) ----------
{
  const PAUSED = /paused/i;
  const pause = (who, on) => put('UPDATE applydesk_autopilot SET running = ?, version = version + 1 WHERE candidate_id = ?', on ? 0 : 1, who.candidateId);
  // Before the pause: a role with a sent application, and an order and a run at work.
  await beat({ runs: [work(A, 'r-aoife-0010')] });
  const waiting = order(A, 'run');
  await beat();
  pause(A, true);
  assert.deepEqual([(await onRoster(A)).paused, (await onRoster(B)).paused], [true, false]);
  // The beat says it at once, gives no order and keeps none. A new run does not begin.
  const told = await beat({ runs: [work(A, 'r-aoife-0010')] });
  assert.deepEqual([told.stop, told.orders.filter((item) => item.id === waiting)], [[{ candidateId: 'aoife', why: 'paused' }], []]);
  await ended(A, { runId: 'r-aoife-0010' });
  assert.equal(runRow('r-aoife-0010').state, 'done', 'the end of a run still passes');
  await beat({ runs: [work(A, 'r-aoife-0011')] });
  assert.equal(runRow('r-aoife-0011'), null);
  // No new role, no CV, no Word file, no evaluation, no facts, no find or tailor lease. Leases that are held already change nothing.
  const [newRole] = await sync([{ kind: 'match', ...A, url: job('p1'), company: 'Company', role: 'Analyst', location: 'Dublin' }]);
  assert.deepEqual([newRole.state, newRole.status], ['rejected', 409]); assert.match(newRole.error, PAUSED);
  assert.match((await cv(A, 'a2', {}, 409)).error, PAUSED);
  assert.match((await cv(A, 'a2', { 'x-past-application': 'true' }, 409)).error, PAUSED);
  for (const stage of ['find', 'tailor']) assert.match((await lease(A, stage, 409)).error, PAUSED);
  assert.match((await evals(A, [{ matchId: a2, score: 80 }], {}, 409)).error, PAUSED);
  assert.match((await facts(A, { text: 'x' }, 409)).error, PAUSED);
  // What already happened still comes in: outcomes, emails, closed jobs, and what was sent before or by the customer. The past role comes in
  // the same call as its application, and the apply lease is enough for it.
  put("DELETE FROM agent_leases WHERE candidate_id = 'aoife'");
  for (const stage of ['apply', 'track']) await lease(A, stage);
  const past = minutes(-3000).slice(0, 10);
  const states = (await sync([{ kind: 'status', ...A, url: job('a1'), status: 'interview' }, { kind: 'email', ...A, url: job('a1'), category: 'info', from: 'hr@example.com', subject: 'Later', receivedOn: past }, { kind: 'close', ...A, url: job('a2'), reason: 'Gone' },
    { kind: 'match', ...A, url: job('p2') + '?utm_source=x', company: 'Past', role: 'Analyst', location: 'Dublin' }, { kind: 'application', ...A, url: job('p2'), appliedBy: 'customer', submittedOn: past }])).map((item) => item.state + (item.error || ''));
  assert.deepEqual(states, ['updated', 'created', 'updated', 'created', 'created']);
  assert.equal(get("SELECT COUNT(*) AS n FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE m.url = ?", job('p2')).n, 0, 'nothing for the team to decide');
  // The application of another job or of another customer does not open the door.
  const [other] = await sync([{ kind: 'match', ...A, url: job('p3'), company: 'Company', role: 'Analyst', location: 'Dublin' }, { kind: 'application', ...B, url: job('p3'), appliedBy: 'customer', submittedOn: past }]);
  assert.match(other.error, PAUSED);
  await agent('/api/agent/leases/release', { method: 'POST', data: { ...A, stage: 'apply' } });
  // Brian is not touched. Never started is not paused.
  assert.equal((await sync([{ kind: 'match', ...B, url: job('p1'), company: 'Company', role: 'Analyst', location: 'Dublin' }]))[0].state, 'created');
  put("UPDATE applydesk_autopilot SET started_at = NULL WHERE candidate_id = 'aoife'");
  for (const stage of ['find', 'tailor']) await lease(A, stage);
  assert.equal((await sync([{ kind: 'match', ...A, url: job('p1'), company: 'Company', role: 'Analyst', location: 'Dublin' }]))[0].state, 'created');
  put("UPDATE applydesk_autopilot SET started_at = ? WHERE candidate_id = 'aoife'", minutes(-900));
  // Started again: at once.
  pause(A, false);
  assert.deepEqual((await beat({ take: 0 })).stop, []);
  await lease(A, 'find');
  // The team's own switch of the whole service says the same.
  put("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'aoife'");
  assert.deepEqual((await beat({ take: 0, runs: [work(A, 'r-aoife-0012')] })).stop, [{ candidateId: 'aoife', why: 'paused' }]);
  assert.equal(runRow('r-aoife-0012'), null);
  put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'");
  put("UPDATE engine_orders SET state = 'cancelled' WHERE state IN ('waiting', 'taken')");
}

// ---------- A customer who is deleted in the middle of a run ----------
{
  await beat({ runs: [work(B, 'r-brian-0002')] });
  // Between the reads and the writes of one beat: nothing is written for a customer who is gone, and the call does not fail.
  const parts = ['engine_orders', 'engine_runs', 'engine_settings', 'customer_facts'];
  const gone = () => { sql.exec('PRAGMA foreign_keys=OFF'); for (const table of parts) put('DELETE FROM ' + table + " WHERE candidate_id = 'brian'"); put("UPDATE candidates SET id = 'brian-gone', email = 'gone@example.com' WHERE id = 'brian'"); sql.exec('PRAGMA foreign_keys=ON'); };
  const back = () => { sql.exec('PRAGMA foreign_keys=OFF'); put("UPDATE candidates SET id = 'brian', email = 'brian@example.com' WHERE id = 'brian-gone'"); sql.exec('PRAGMA foreign_keys=ON'); };
  between = gone;
  assert.deepEqual((await beat({ runs: [work(B, 'r-brian-0003')] })).stop, [{ candidateId: 'brian', why: 'over' }]);
  assert.equal(get("SELECT COUNT(*) AS n FROM engine_runs WHERE candidate_id = 'brian'").n, 0);
  assert.deepEqual((await beat({ runs: [work(B, 'r-brian-0003')] })).stop, [{ candidateId: 'brian', why: 'unknown' }]);
  await ended(B, { runId: 'r-brian-0003' }, 404);
  back();
  between = gone;
  await ended(B, { runId: 'r-brian-0004' }, 404);
  back();
  between = gone;
  await facts(B, { text: 'Facts' }, 404);
  back();
  assert.equal(get("SELECT COUNT(*) AS n FROM engine_runs WHERE id LIKE 'r-brian-000%'").n, 0);
}
console.log('Passed the tool\'s side: roster, file, beats, orders, evaluations, facts, CVs, ends of runs, the pause and a deletion in between.');

// ---------- Operations > Control (engine-staff.mjs) ----------
// Two new customers who are ready to start, beside Aoife (running, nothing uploaded) and Brian.
const FULL = JSON.stringify({ roles: 'Data Analyst', locations: 'Dublin', phone: '+353871234567', city: 'Dublin', visaType: 'citizen', noticePeriod: '2 weeks', expectedPay: '40000', educationLevel: 'master', educationSubject: 'Data', educationSchool: 'UCD', educationYear: '2024' });
const ready = (id, more = {}) => {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, id + '@example.com', minutes(-5000));
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', ?, ?)", id, JSON.stringify({ ...JSON.parse(FULL), ...more }), minutes(-900));
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?1, ?2, 'application-support', '2025-01-01', '2099-12-31', 'o', ?3, 'o', ?3)", id + ':as', id, minutes(-900));
  put("INSERT INTO candidate_cvs (id, candidate_id, filename, bytes, created_at) VALUES (?, ?, 'cv.pdf', 100, ?)", 'cv-' + id, id, minutes(-900));
};
const E = '/api/staff/engine';
const staff = (path, { who = owner, ...options } = {}, status) => call(path, { ...options, headers: who }, status);
const grid = async (id, who) => (await staff(E + '?customer=' + id, { who })).customers[0];
const bulk = (customers, change, { status, ...more } = {}) => staff(E + '/bulk', { method: 'POST', data: { customers: customers.map((item) => Array.isArray(item) ? { id: item[0], version: item[1] } : item), change, ...more } }, status);
const own = (id) => '/api/staff/candidates/' + id + '/engine';
const logOf = (id, action) => rowsOf('SELECT actor_email AS who, details, tracking_id AS tracking FROM staff_activity WHERE candidate_id = ? AND action = ? ORDER BY id', id, action);
const mailKeys = () => rowsOf("SELECT key FROM automation_state WHERE key LIKE 'applydesk-start-mail:%' OR key LIKE 'applydesk-pause-mail:%' ORDER BY key").map((row) => row.key);
ready('cara'); ready('dan');
put("DELETE FROM engine_orders");
put("DELETE FROM engine_settings");
put("DELETE FROM customer_facts");

// Who may do what.
for (const [path, method, data] of [[E], [E + '/runs'], [E + '/runs/r-1'], [E + '/defaults'], [E + '/bulk', 'POST', {}], [E + '/orders', 'POST', {}], [E + '/orders/1', 'DELETE'], [own('aoife')], [own('aoife'), 'PUT', {}], ['/api/staff/candidates/aoife/facts'], ['/api/staff/candidates/aoife/facts', 'PUT', {}]]) {
  await staff(path, { who: booker, method, data }, 403);
  await staff(path, { who: aoife, method, data }, 403);
}
await staff(E + '/defaults', { who: mate });
await staff(E + '/defaults', { who: mate, method: 'PUT', data: { version: '', change: { customer: { 'schedule.min_fit': 80 } } } }, 403);
// The addresses of the parts to come do not exist yet, and no wrong method answers. (What is new came with part 2: check-live.mjs.)
for (const path of [E + '/nothing', '/api/staff/cvs/x']) await staff(path, {}, 404);
await staff('/api/staff/job-fits', {}, 422); // came with part 7: it needs a customer (check-job-fits.mjs)
for (const [path, method] of [[E, 'POST'], [E + '/bulk', 'GET'], [E + '/orders', 'GET'], [E + '/orders/1', 'GET'], [E + '/runs', 'DELETE'], [own('aoife'), 'DELETE']]) await staff(path, { method, data: method === 'GET' ? undefined : {} }, 405);

// The values for everybody.
{
  const first = await staff(E + '/defaults');
  assert(calls <= 4, 'defaults: ' + calls);
  assert.deepEqual([first.own, first.odd, first.toolReads, first.desk, first.spend.version, first.spend.value.cloudRuns], [{}, {}, true, { version: '', team: ['owner@example.com', 'mate@example.com'], cloudLive: false, cloudCodes: false, windowFor: 0, accountAccessLive: false }, '', 50]);
  assert.deepEqual([first.version, first.changed, first.customer], ['', null, {}]);
  assert.deepEqual(first.team, { autoStart: false, autoConnect: true, autoClose: false, studioOpen: true, remindHours: 4, sameJob: 2, owner: null, parallel: 4, cloudRuns: 50 });
  assert.deepEqual(list.ENGINE_CATALOGUE.map((entry) => entry.key).filter((key) => !first.catalogue.some((entry) => entry.key === key)), ['gh.style'], 'how a CV is written belongs to a template (check-cv-templates.mjs)');
  const save = (version, change, status, who = owner) => staff(E + '/defaults', { method: 'PUT', who, data: { version, change } }, status);
  const second = await save('', { customer: { 'schedule.min_fit': 80 }, team: { sameJob: 3 } });
  assert.deepEqual([second.customer, second.team.sameJob, second.changed.updatedBy], [{ 'schedule.min_fit': 80 }, 3, 'owner@example.com']);
  // Somebody who still has the old values: who, when, and the new ones.
  const late = await save('', { customer: { 'schedule.min_fit': 60 } }, 409);
  assert.match(late.error, /^Changed by owner@example\.com at \d\d:\d\d\.$/);
  assert.deepEqual([late.current.version, late.current.customer], [second.version, { 'schedule.min_fit': 80 }]);
  // Two at the same moment: both read the same version, one wins.
  between = () => put("UPDATE crm_settings SET updated_at = '2099-01-01T00:00:00.000Z', updated_by = 'other@example.com' WHERE key = 'engine'");
  assert.match((await save(second.version, { customer: { 'schedule.min_fit': 60 } }, 409)).error, /^Changed by other@example\.com on 1 Jan at/);
  put("UPDATE crm_settings SET updated_at = ? WHERE key = 'engine'", second.version);
  await save(second.version, { customer: { 'resume.limits.ats': 90, 'resume.limits.aim': 85 } }, 422);
  await save(second.version, { customer: { sameJob: 3 } }, 422);
  await save(second.version, {}, 422);
  await save(undefined, { team: { sameJob: 2 } }, 422);
  assert.equal(get("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Changed the engine settings for everybody'").n, 1);
  // The tool hears of it as "read everybody again".
  const since = get('SELECT MAX(id) AS id FROM staff_activity').id;
  const third = await save(second.version, { customer: { 'schedule.min_fit': null, 'gh.jobs': 'add' } });
  assert.deepEqual(third.customer, { 'gh.jobs': 'add' });
  assert.equal((await beat({ take: 0, since })).changed, null);
  // How many customers have a value of their own, for each setting. A name nobody knows and a customer who is being deleted are left out.
  for (const [id, values] of [['cara', '{"schedule.min_fit":90,"gh.skills":4}'], ['aoife', '{"schedule.min_fit":60,"gone":1}'], ['dan', '{"schedule.min_fit":60}']]) put("INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at) VALUES (?, ?, 1, 'o', ?)", id, values, minutes(0));
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('dan', ?)", minutes(0));
  assert.deepEqual((await staff(E + '/defaults', { who: mate })).own, { 'schedule.min_fit': 2, 'gh.skills': 1 });
  put('DELETE FROM service_deletion_requests'); put('DELETE FROM engine_settings');
}

// Start, pause, limit, goal and settings: for one and for many the same way.
{
  const before = await staff(E);
  assert(calls <= 7, 'the overview: ' + calls + ' calls with the check of the role');
  const names = before.customers.map((row) => row.id);
  assert.deepEqual([...names].sort(), ['aoife', 'brian', 'cara', 'dan']);
  assert.deepEqual([names.indexOf('cara') > 1, before.customers.filter((row) => row.state === 'ready').length, before.customers.filter((row) => row.running).length, before.totals], [true, 2, 2, undefined]);
  const cara = before.customers.find((row) => row.id === 'cara');
  assert.deepEqual([cara.version, cara.state, cara.running, cara.dailyCap, cara.goal, cara.facts, cara.ownSettings, cara.jobs, cara.minFit], ['0.0', 'ready', false, 12, null, 'none', 0, { mode: 'add', mostToday: 12, waiting: 0 }, 70]);
  // What the grid says beside the numbers: the customer's own limits for a score, how many jobs wait, and what ended when. Of nobody else.
  assert.deepEqual([cara.cvLimits, cara.visaEnded, cara.endedOn, before.tool.reads], [{ goal: 90, lowest: 85 }, false, null, true]);
  put("INSERT INTO job_finds (id, link, studio_id, title, company, url, fresh_on, title_words, more_words, sent_by, received_at, updated_at) SELECT 900 + value, 'found.example.com/' || value, 'st-' || value, 'Analyst', 'Company', 'https://found.example.com/' || value, '2026-12-24', ' analyst ', ' company ', 'studio', ?1, ?1 FROM json_each('[1,2,3]')", minutes(-9));
  put("INSERT INTO job_fits (candidate_id, job_id, score, state, changed_by, created_at, updated_at) SELECT CASE value WHEN 3 THEN 'dan' ELSE 'cara' END, 900 + value, 80, CASE value WHEN 2 THEN 'skipped' ELSE 'suggested' END, 'system', ?1, ?1 FROM json_each('[1,2,3]')", minutes(-9));
  put("UPDATE customer_services SET expires_on = '2026-12-20' WHERE candidate_id = 'dan'");
  put("INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at) VALUES ('dan', '{\"resume.limits.aim\":95}', 1, 'o', ?)", minutes(0));
  const [one, two] = [await grid('cara'), await grid('dan')];
  assert.deepEqual([one.jobs.waiting, two.jobs.waiting, two.state, two.endedOn, two.cvLimits], [1, 1, 'service-ended', '2026-12-20', { goal: 95, lowest: 85 }]);
  put('DELETE FROM job_fits'); put('DELETE FROM job_finds'); put("DELETE FROM engine_settings WHERE candidate_id = 'dan'"); put("UPDATE customer_services SET expires_on = '2099-12-31' WHERE candidate_id = 'dan'");
  assert.deepEqual(before.tool.agents.map((item) => item.name).sort(), ['desk-1', 'desk-2'], 'the scraper is not the tool');
  await staff(E + '?customer=nobody', {}, 404);

  // A look beforehand says exactly what will happen, and changes nothing.
  put("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.visaExpiry', '2020-01-01', '$.visaType', 'stamp-1g') WHERE candidate_id = 'dan'");
  const line = get('SELECT MAX(id) AS id FROM staff_activity').id;
  const asked = [['cara', '0.0'], ['dan', '0.0'], ['nobody', '0.0'], ['aoife', (await grid('aoife')).version]];
  const look = await bulk(asked, { running: true }, { preview: true });
  assert.deepEqual([look.preview, look.changed, look.customers], [true, 1, ['cara']]);
  assert.deepEqual(look.refused.map((item) => [item.id, item.code]), [['dan', 'visa'], ['nobody', 'unknown'], ['aoife', 'same']]);
  assert.equal((await grid('dan')).visaEnded, true, 'the grid says it before anybody presses Start');
  assert.equal(get('SELECT MAX(id) AS id FROM staff_activity').id, line);
  assert.equal(get("SELECT 1 AS n FROM applydesk_autopilot WHERE candidate_id = 'cara'"), undefined);
  // Roles that came before the start go into the queue, those of each customer to that customer. A twin is dropped.
  const waiting = (id, name, company = 'Acme') => put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES (?, ?, ?, 'Data Analyst', 'Dublin', ?, '', 'pending', ?)", name, id, company, job(name), minutes(-50 + name.length));
  waiting('cara', 'w-c'); waiting('cara', 'w-c-twin'); waiting('dan', 'w-d');
  put("UPDATE application_permissions SET profile_json = json_remove(profile_json, '$.visaExpiry') WHERE candidate_id = 'dan'");
  put("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.visaType', 'citizen') WHERE candidate_id = 'dan'");
  const done = await bulk(asked, { running: true });
  assert(calls <= 9, 'a bulk start: ' + calls + ' calls with the check of the role');
  assert.deepEqual([done.changed, [...done.customers].sort(), done.refused.map((item) => item.code)], [2, ['cara', 'dan'], ['unknown', 'same']]);
  assert.deepEqual(rowsOf("SELECT match_id AS id, candidate_id AS who, state FROM applydesk_queue WHERE match_id LIKE 'w-%' ORDER BY match_id"), [{ id: 'w-c', who: 'cara', state: 'ready-to-decide' }, { id: 'w-c-twin', who: 'cara', state: 'closed' }, { id: 'w-d', who: 'dan', state: 'ready-to-decide' }]);
  assert.deepEqual([logOf('cara', 'ApplyJet started').length, logOf('dan', 'ApplyJet started').length, logOf('aoife', 'ApplyJet started').length], [1, 1, 0]);
  assert.notEqual(logOf('cara', 'ApplyJet started')[0].tracking, logOf('dan', 'ApplyJet started')[0].tracking);
  assert.deepEqual(mailKeys(), ['applydesk-start-mail:cara', 'applydesk-start-mail:dan'], 'the emails wait for the scheduled job');
  // Pressed twice, or with the version of before.
  assert.deepEqual((await bulk([['cara', '0.0'], ['dan', '1.0']], { running: true })).refused.map((item) => item.code), ['changed', 'same']);
  // Paused before the email went out: the customer hears of neither.
  assert.equal((await bulk([['cara', '1.0']], { running: false })).changed, 1);
  assert.deepEqual(mailKeys(), ['applydesk-start-mail:dan']);
  assert.equal((await grid('cara')).state, 'paused');
  // A pause the customer was not told of and a start: neither as well.
  put('DELETE FROM automation_state');
  assert.equal((await bulk([['cara', '2.0']], { running: true })).changed, 1);
  put('DELETE FROM automation_state');
  assert.equal((await bulk([['cara', '3.0']], { running: false })).changed, 1);
  assert.deepEqual(mailKeys(), ['applydesk-pause-mail:cara']);
  assert.equal((await bulk([['cara', '4.0']], { running: true })).changed, 1);
  assert.deepEqual(mailKeys(), []);
  // The old switch in the customer's window knows the waiting email too.
  put("INSERT INTO automation_state (key, value, updated_at) VALUES ('applydesk-start-mail:cara', '5', ?)", minutes(0));
  await staff('/api/staff/candidates/cara/autopilot', { method: 'PUT', data: { action: 'pause', version: 5 } });
  assert.deepEqual(mailKeys(), []);
  await staff('/api/staff/candidates/cara/autopilot', { method: 'PUT', data: { action: 'start', version: 6 } });
  assert.deepEqual(rowsOf("SELECT candidate_id AS id, kind, state, asked_by AS who FROM engine_orders"), [{ id: 'cara', kind: 'run', state: 'waiting', who: 'owner@example.com' }], 'Start gives the first work out at once');
  put('DELETE FROM engine_orders');

  // The limit a day: part of the switch. For somebody never started it starts nothing.
  assert.equal((await bulk([['cara', '7.0'], ['dan', '1.0']], { dailyCap: 6 })).changed, 2);
  assert.deepEqual(rowsOf("SELECT candidate_id AS id, running, daily_cap AS cap, version FROM applydesk_autopilot WHERE candidate_id IN ('cara', 'dan') ORDER BY candidate_id"), [{ id: 'cara', running: 1, cap: 6, version: 8 }, { id: 'dan', running: 1, cap: 6, version: 2 }]);
  // Two people at the same moment: only one of them wins, and nothing of the other's is written.
  between = () => put("UPDATE applydesk_autopilot SET version = 9, updated_by = 'other@example.com' WHERE candidate_id = 'cara'");
  const race = await bulk([['cara', '8.0'], ['dan', '2.0']], { dailyCap: 7 });
  assert.deepEqual([race.customers, race.refused.map((item) => [item.id, item.code])], [['dan'], [['cara', 'changed']]]);
  assert.equal(logOf('cara', 'ApplyJet daily cap set to 7').length, 0);
  assert.equal(get("SELECT daily_cap AS cap FROM applydesk_autopilot WHERE candidate_id = 'cara'").cap, 6);

  // The goal of the week raises the version of the settings, so the second person is told.
  assert.equal((await bulk([['cara', '9.0'], ['dan', '3.0']], { goal: 25 })).changed, 2);
  assert(calls <= 9, 'a bulk goal: ' + calls);
  assert.deepEqual([(await grid('cara')).goal, (await grid('cara')).version, (await grid('aoife')).goal], [25, '9.1', null]);
  assert.deepEqual((await bulk([['cara', '9.0']], { goal: 30 })).refused.map((item) => item.code), ['changed']);
  assert.equal((await bulk([['cara', '9.1']], { goal: null })).changed, 1);
  assert.equal((await grid('cara')).goal, null);

  // Settings, copying and going back to the shared values.
  assert.equal((await bulk([['cara', '9.2'], ['dan', '3.1']], { settings: { 'schedule.min_fit': 90, 'gh.note': 'Only for Cara and Dan' } })).changed, 2);
  assert.deepEqual([(await grid('cara')).minFit, (await grid('cara')).ownSettings, (await grid('aoife')).minFit], [90, 2, 70]);
  const aoifeVersion = (await grid('aoife')).version;
  assert.equal((await bulk([['aoife', aoifeVersion]], { copyFrom: 'cara' })).changed, 1);
  assert.deepEqual(JSON.parse(get("SELECT settings_json AS json FROM engine_settings WHERE candidate_id = 'aoife'").json), { 'schedule.min_fit': 90 }, 'the note about one person is not copied');
  await bulk([['aoife', aoifeVersion]], { copyFrom: 'nobody' }, { status: 404 });
  assert.equal((await bulk([['dan', '3.2']], { clear: ['schedule.min_fit'] })).changed, 1);
  assert.deepEqual((await grid('dan')).ownSettings, 1);
  assert.equal((await bulk([['dan', '3.3']], { clear: 'all' })).changed, 1);
  assert.deepEqual([(await grid('dan')).ownSettings, (await grid('dan')).minFit, (await grid('cara')).minFit], [0, 70, 90]);
  // A lowest score over the goal is refused for the customer it does not fit, not for the others.
  put("UPDATE engine_settings SET settings_json = '{\"resume.limits.aim\":85}' WHERE candidate_id = 'dan'");
  const scores = await bulk([['dan', '3.4'], ['cara', '9.3']], { settings: { 'resume.limits.ats': 90 } });
  assert.deepEqual([scores.customers, scores.refused.map((item) => item.code)], [['cara'], ['scores']]);
  // What is not asked for properly.
  for (const change of [{}, { running: 1 }, { running: true, dailyCap: 3 }, { dailyCap: 0 }, { dailyCap: 21 }, { goal: 0 }, { goal: 251 }, { settings: {} }, { settings: { 'resume.limits.ats': 55 } }, { settings: { sameJob: 2 } }, { clear: [] }, { clear: ['x'] }, { copyFrom: 3 }, { apply: true }, null]) await bulk([['cara', '9.4']], change, { status: 422 });
  for (const customers of [[], [['cara', 9]], [['cara', '9']], [['cara', '9.4'], ['cara', '9.4']], Array.from({ length: 101 }, (_, index) => ['x' + index, '0.0'])]) await bulk(customers, { dailyCap: 3 }, { status: 422 });
  // Being deleted: nobody acts for that customer.
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('dan', ?)", minutes(0));
  assert.deepEqual((await bulk([['dan', '3.4']], { dailyCap: 3 })).refused.map((item) => item.code), ['deleting']);
  assert(!(await staff(E)).customers.some((row) => row.id === 'dan'));
  await staff('/api/staff/candidates/dan/facts', { method: 'PUT', data: { version: 0, text: 'x' } }, 409);
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'dan'");
  // Deleted between the reads and the writes: no row is made for somebody who is gone.
  ready('eve');
  put("DELETE FROM customer_services WHERE candidate_id = 'eve'"); put("DELETE FROM application_permissions WHERE candidate_id = 'eve'"); put("DELETE FROM candidate_cvs WHERE candidate_id = 'eve'");
  between = () => put("DELETE FROM candidates WHERE id = 'eve'");
  assert.deepEqual((await bulk([['eve', '0.0'], ['dan', '3.4']], { goal: 10 })).customers, ['dan']);
}

// One customer's sheet.
{
  const page = await staff(own('cara'), { who: mate });
  assert(calls <= 5, 'the sheet: ' + calls);
  assert.deepEqual([page.customer.id, page.version, page.state, page.missing, page.running, page.dailyCap, page.own['schedule.min_fit'], page.shared, page.settings['gh.jobs']], ['cara', '9.4', 'running', [], true, 6, 90, { 'gh.jobs': 'add' }, 'add']);
  assert(page.catalogue.every((entry) => entry.who === 'ops') && !page.groups.some((group) => group.id === 'team'));
  await staff(own('nobody'), {}, 404);
  const save = (version, change, status, who = mate) => staff(own('cara'), { method: 'PUT', who, data: { version, change } }, status);
  const saved = await save('9.4', { settings: { 'schedule.min_fit': 80 } });
  assert(calls <= 7, 'saving the sheet: ' + calls);
  assert.deepEqual([saved.version, saved.own['schedule.min_fit'], saved.changed.updatedBy], ['9.5', 80, 'mate@example.com']);
  // The second person changes the same setting from the values of before.
  const late = await save('9.4', { settings: { 'schedule.min_fit': 60 } }, 409, owner);
  assert.match(late.error, /^Changed by mate@example\.com at \d\d:\d\d\.$/);
  assert.deepEqual([late.code, late.current.own['schedule.min_fit'], late.current.version], ['changed', 80, '9.5']);
  // At the very same moment.
  between = () => put("UPDATE engine_settings SET version = 6, settings_json = '{\"schedule.min_fit\":70}' WHERE candidate_id = 'cara'");
  assert.equal((await save('9.5', { settings: { 'schedule.min_fit': 60 } }, 409)).current.own['schedule.min_fit'], 70);
  await save('9.6', { settings: { 'resume.limits.ats': 90, 'resume.limits.aim': 85 } }, 422);
  await save('9.6', { settings: { 'gh.unknown': 1 } }, 422);
  assert.equal((await save('9.6', { settings: { 'schedule.min_fit': 70 } })).version, '9.6', 'the same value again changes nothing');
  assert.equal(logOf('cara', 'Changed the engine settings').at(-1).who, 'mate@example.com');
  // The start of somebody with a part missing says what is missing.
  put("DELETE FROM candidate_cvs WHERE candidate_id = 'dan'");
  await staff(own('dan'), { method: 'PUT', data: { version: '3.5', change: { running: false } } });
  const no = await staff(own('dan'), { method: 'PUT', data: { version: '4.5', change: { running: true } } }, 409);
  assert.deepEqual([no.code, no.error], ['missing-cv', "The customer's CV is not uploaded."]);
  // A value that is no choice any more counts as not saved, and the sheet still says what it was. Not by the way of a name nobody knows.
  put("UPDATE engine_settings SET settings_json = '{\"schedule.min_fit\":75,\"gh.skills\":4,\"gone\":1}' WHERE candidate_id = 'cara'");
  const older = await staff(own('cara'));
  assert.deepEqual([older.own, older.odd, older.settings['schedule.min_fit']], [{ 'gh.skills': 4 }, { 'schedule.min_fit': 75 }, 70]);
  // Since when the tool works with exactly this: from the first run that began with it. Another customer's run says nothing.
  assert.deepEqual([older.toolReads, older.usedSince], [true, null]);
  for (const [id, who, ago] of [['r-rev-0002', 'cara', -5], ['r-rev-0001', 'cara', -9], ['r-rev-0003', 'dan', -30]]) put("INSERT INTO engine_runs (id, candidate_id, agent, state, settings_rev, started_at, beat_at) VALUES (?, ?, 'desk-1', 'done', ?, ?, ?)", id, who, older.settingsRev, minutes(ago), minutes(ago));
  const since = (await staff(own('cara'))).usedSince;
  assert.equal(since, get("SELECT started_at AS at FROM engine_runs WHERE id = 'r-rev-0001'").at);
  const next = await staff(own('cara'), { method: 'PUT', data: { version: older.version, change: { settings: { 'schedule.min_fit': 70 } } } });
  assert.deepEqual([next.usedSince, next.odd], [null, {}], 'a change is not in use before a run begins with it');
  put("DELETE FROM engine_runs WHERE id LIKE 'r-rev-%'");
  // The tool sees the same values as the sheet.
  const seen = await file({ candidateId: 'cara', email: 'cara@example.com' });
  const sheet = await staff(own('cara'));
  assert.deepEqual([seen.settings['schedule.min_fit'], seen.settingsRev], [sheet.settings['schedule.min_fit'], sheet.settingsRev]);
}

// Facts: the tool's draft, the person's corrections, and what a CV may use.
{
  const C = { candidateId: 'cara', email: 'cara@example.com' };
  const path = '/api/staff/candidates/cara/facts';
  const save = (data, status, who = mate) => staff(path, { method: 'PUT', who, data }, status);
  assert.deepEqual(await staff(path), { state: 'none', version: 0, cv: { id: 'cv-cara', filename: 'cv.pdf', createdAt: (await staff(path)).cv.createdAt }, open: [], asked: [], jobs: [], ask: '', draft: null, confirmed: null });
  await agent('/api/agent/people/cara/facts', { method: 'POST', headers: { 'X-Candidate-Email': C.email }, data: { text: 'Worked at Acme 2020 to 2023\nTeam size: to be confirmed', cvId: 'cv-cara' } }, 201);
  const page = await staff(path);
  assert(calls <= 4, 'facts: ' + calls);
  assert.deepEqual([page.state, page.version, page.open, page.draft.cvId], ['check', 1, ['Team size: to be confirmed'], 'cv-cara']);
  // No CV is written before a person confirmed them, so whoever is responsible has it as a task, once.
  const task = () => rowsOf("SELECT status, assignee_email AS who, due_on AS due, done_by AS done, notes LIKE '%Worked at%' AS told FROM staff_tasks WHERE candidate_id = 'cara' AND title = 'Confirm the facts from the CV'");
  const runs = () => rowsOf("SELECT state, asked_by AS who FROM engine_orders WHERE candidate_id = 'cara' AND kind = 'run'");
  await agent('/api/agent/people/cara/facts', { method: 'POST', headers: { 'X-Candidate-Email': C.email }, data: { text: 'Worked at Acme 2020 to 2023\nTeam size is to be confirmed', cvId: 'cv-cara' } }, 201);
  put("UPDATE customer_facts SET draft_text = ?, version = 1 WHERE candidate_id = 'cara'", page.draft.text);
  const lead = get("SELECT lead_email AS lead FROM candidates WHERE id = 'cara'").lead;
  assert.deepEqual(task(), [{ status: 'todo', who: lead ? null : 'owner@example.com', due: task()[0].due, done: null, told: 0 }], 'one task, without a word of the facts');
  assert.equal((await grid('cara')).facts, 'check');
  assert.match((await save({ version: 1, text: page.draft.text, confirm: true }, 422)).error, /Clear this line first: "Team size: to be confirmed"/);
  await save({ version: 0, text: 'x' }, 409);
  const good = await save({ version: 1, text: '### Tester | Acme, Dublin | 2020 to 2023\nTeam of 4', confirm: true });
  assert.deepEqual([good.state, good.version, good.confirmed.by, good.confirmed.cvId, good.draft.text.includes('to be confirmed')], ['confirmed', 2, 'mate@example.com', 'cv-cara', true]);
  // The work had stopped to wait for this: the task is done and the next free computer goes on now, not with its next hour.
  assert.deepEqual([good.goesOn, task().map(({ status, done }) => [status, done]), runs()], [true, [['done', 'mate@example.com']], [{ state: 'waiting', who: 'mate@example.com' }]]);
  put("DELETE FROM engine_orders WHERE candidate_id = 'cara'");
  assert.equal((await file(C)).facts.text, '### Tester | Acme, Dublin | 2020 to 2023\nTeam of 4');
  // The program's own marks on its draft (facts_draft in applyjet/tools/gradharbour.py) are not work for anybody: whoever reads it confirms all of it with one press.
  {
    const written = await readFile(new URL('../applyjet/tools/gradharbour.py', import.meta.url), 'utf8');
    for (const words of ['**DRAFT, {UNSURE}.**', '\\n\\n## {h} ({UNSURE})\\n\\n', '- Missing: one line for each job', '(No text could be read.']) assert(written.includes(words), 'the program writes ' + words);
    const marked = (more) => '# Candidate facts: Cara Demo\n\n**DRAFT, to be confirmed.** From the customer\'s form and their own CV. [draft 0123456789ab]\n\n## Experience (to be confirmed)\n\n### Analyst | Acme, Dublin | Jan 2020 - Mar 2023\n' + more + '\n## Education (to be confirmed)\n\n- Highest: Master';
    const kept = get("SELECT * FROM customer_facts WHERE candidate_id = 'cara'"), drafted = (text) => put("UPDATE customer_facts SET draft_text = ?, draft_at = ?, confirmed_text = NULL, confirmed_at = NULL, confirmed_by = NULL WHERE candidate_id = 'cara'", text, new Date().toISOString());
    drafted(marked('- Reports'));
    const read = await staff(path);
    assert.deepEqual([read.state, read.open, read.draft.text], ['check', [], '# Candidate facts: Cara Demo\n\n## Experience\n\n### Analyst | Acme, Dublin | Jan 2020 - Mar 2023\n- Reports\n## Education\n\n- Highest: Master']);
    const sure = await save({ version: read.version, text: read.draft.text, confirm: true });
    assert.deepEqual([sure.state, sure.goesOn, (await file(C)).facts.text], ['confirmed', true, read.draft.text], 'one press, and the work goes on');
    // A page that was open before this change sends the marks along: they go here too. What the program could not read is a real question.
    drafted(marked('- Reports'));
    assert.equal((await save({ version: sure.version, text: marked('- Reports'), confirm: true })).confirmed.text, read.draft.text);
    for (const line of ['- Team size (to be confirmed)', '- Missing: one line for each job, written like this', '(No text could be read. Open the CV in GradHarbour\'s Operations.)']) {
      drafted(marked(line));
      const page = await staff(path);
      assert.deepEqual(page.open, [line]); assert.match((await save({ version: page.version, text: page.draft.text, confirm: true }, 422)).error, /^Clear this line first/);
    }
    put("DELETE FROM engine_orders WHERE candidate_id = 'cara'");
    put("UPDATE customer_facts SET draft_text = ?, draft_at = ?, confirmed_text = ?, confirmed_at = ?, confirmed_by = ?, version = ? WHERE candidate_id = 'cara'", kept.draft_text, kept.draft_at, kept.confirmed_text, kept.confirmed_at, kept.confirmed_by, kept.version);
  }
  // The facts are too thin for some adverts, and the runs said which skills are missing: they stand together, the ones that most roles ask for first. What the facts say
  // already, a role that is over and one that has its CV do not count. Adding a true one lets the work go on at once.
  {
    assert((await readFile(new URL('../applyjet/gradharbour/truth.py', import.meta.url), 'utf8')).includes('is the lowest. Confirm what is true: "'), 'the program says it in these words, and the page reads the skills after them');
    const wait = (id, words) => ({ kind: 'fact', matchId: id, text: 'The facts are too thin for this advert: it can reach 71 on ATS Hound, 85 is the lowest. Confirm what is true: ' + words });
    for (const id of ['t-1', 't-2', 't-over']) put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, closed_at) VALUES (?, 'cara', ?, 'Analyst', 'Dublin', ?, '', 'pending', ?, ?)", id, id, job(id), minutes(-600), id === 't-over' ? minutes(-5) : null);
    const run = (id, minute, waits) => put("INSERT INTO engine_runs (id, candidate_id, agent, state, waits_json, started_at, beat_at, finished_at) VALUES (?, 'cara', 'desk-1', 'done', ?, ?, ?, ?)", id, JSON.stringify(waits), minutes(minute), minutes(minute), minutes(minute));
    run('r-thin-0001', -90, [wait('t-1', 'Kafka, an old word')]);
    run('r-thin-0002', -80, [wait('t-1', 'Power BI, C++, Acme'), wait('t-2', 'power BI, dbt'), wait('t-over', 'COBOL'), { kind: 'login', matchId: 't-2', text: 'x' }]);
    const page = await staff(path);
    assert(calls <= 4, 'facts: ' + calls);
    assert.deepEqual(page.asked, [{ word: 'power BI', roles: 2 }, { word: 'C++', roles: 1 }, { word: 'dbt', roles: 1 }].map((one) => ({ ...one, word: one.word === 'power BI' ? page.asked[0].word : one.word })));
    assert.equal(page.asked[0].word.toLowerCase(), 'power bi');
    const kept = get("SELECT * FROM customer_facts WHERE candidate_id = 'cara'");
    const other = await save({ version: page.version, text: page.confirmed.text + '\n\n## Skills\n- reading', confirm: true });
    assert.deepEqual([other.goesOn, other.asked.length], [undefined, 3], 'nothing that a role waited for');
    const helped = await save({ version: other.version, text: other.confirmed.text + '\n- C++, Power BI', confirm: true });
    assert.deepEqual([helped.goesOn, helped.asked, runs().length], [true, [{ word: 'dbt', roles: 1 }], 1]);
    put("DELETE FROM engine_orders WHERE candidate_id = 'cara'"); put("DELETE FROM engine_runs WHERE id LIKE 'r-thin-%'"); put("DELETE FROM matches WHERE id LIKE 't-%' AND candidate_id = 'cara'");
    put("UPDATE customer_facts SET confirmed_text = ?, confirmed_at = ?, confirmed_by = ?, version = ? WHERE candidate_id = 'cara'", kept.confirmed_text, kept.confirmed_at, kept.confirmed_by, kept.version);
  }
  // The tool sends the same draft again: nothing new to check. The other customer never sees any of it.
  assert.equal((await agent('/api/agent/people/cara/facts', { method: 'POST', headers: { 'X-Candidate-Email': C.email }, data: { text: 'Worked at Acme 2020 to 2023\nTeam size: to be confirmed', cvId: 'cv-cara' } })).state, 'duplicate');
  assert.equal((await staff(path)).state, 'confirmed');
  assert.deepEqual([(await staff('/api/staff/candidates/aoife/facts')).confirmed, (await staff('/api/staff/candidates/aoife/facts')).draft], [null, null]);
  // Saving without confirming leaves the confirmed text as it is, and asks for a check.
  const draft = await save({ version: 2, text: 'Worked at Acme 2020 to 2024' });
  assert.deepEqual([draft.state, draft.version, draft.confirmed.text], ['check', 3, '### Tester | Acme, Dublin | 2020 to 2023\nTeam of 4']);
  between = () => put("UPDATE customer_facts SET version = 9 WHERE candidate_id = 'cara'");
  assert.equal((await save({ version: 3, text: 'Mine', confirm: true }, 409)).current.version, 9);
  // Confirmed again: CVs were written all the time, so nothing extra is asked for. The first time for somebody who is paused: nothing starts by itself.
  assert.equal('goesOn' in await save({ version: 9, text: '### Tester | Acme, Dublin | 2020 to 2025', confirm: true }), false);
  // Somebody wrote the facts before any computer asked for them: none stopped to wait, so none is asked to go on.
  const kept = get("SELECT draft_text AS text, draft_cv_id AS cv, draft_at AS at FROM customer_facts WHERE candidate_id = 'cara'");
  put("UPDATE customer_facts SET confirmed_text = NULL, confirmed_by = NULL, confirmed_at = NULL, draft_text = NULL, draft_cv_id = NULL, draft_at = NULL, version = 9 WHERE candidate_id = 'cara'");
  assert.deepEqual(['goesOn' in await save({ version: 9, text: '### Tester | Acme, Dublin | 2020 to 2025', confirm: true }), runs()], [false, []]);
  put('UPDATE customer_facts SET draft_text = ?, draft_cv_id = ?, draft_at = ? WHERE candidate_id = \'cara\'', kept.text, kept.cv, kept.at);
  put("UPDATE customer_facts SET confirmed_text = NULL, confirmed_by = NULL, confirmed_at = NULL WHERE candidate_id = 'cara'");
  put("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'cara'");
  assert.equal((await save({ version: 10, text: '### Tester | Acme, Dublin | 2020 to 2023\nTeam of 4', confirm: true })).goesOn, false);
  assert.deepEqual(runs(), []);
  put("UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = 'cara'");
  put("UPDATE customer_facts SET version = 9 WHERE candidate_id = 'cara'");
  for (const data of [{ version: 9 }, { version: 9, text: ' ' }, { version: 9, text: 'x'.repeat(60001) }, { text: 'x' }, { version: 9, text: 'x', confirm: 'yes' }]) await save(data, 422);
  await staff('/api/staff/candidates/nobody/facts', {}, 404);
}

// Orders from the team.
{
  const ask = (data, status) => staff(E + '/orders', { method: 'POST', who: mate, data }, status);
  // A look beforehand says exactly what will happen, and asks for nothing.
  const newest = get('SELECT MAX(id) AS id FROM staff_activity').id;
  const look = await ask({ customers: ['aoife', 'cara', 'dan', 'nobody'], kind: 'run', preview: true });
  assert.deepEqual([get('SELECT COUNT(*) AS n FROM engine_orders').n, get('SELECT MAX(id) AS id FROM staff_activity').id], [0, newest]);
  await ask({ customers: ['aoife'], kind: 'run', preview: 1 }, 422);
  const first = await ask({ customers: ['aoife', 'cara', 'dan', 'nobody'], kind: 'run' }, 201);
  assert.deepEqual([look.preview, look.asked.map((item) => item.customer).sort(), look.refused], [true, first.asked.map((item) => item.customer).sort(), first.refused]);
  assert(calls <= 5, 'asking: ' + calls);
  assert.deepEqual([first.asked.map((item) => item.customer).sort(), first.refused.map((item) => [item.customer, item.code])], [['aoife', 'cara'], [['dan', 'paused'], ['nobody', 'unknown']]]);
  // Pressed twice: the open one is told, and there is still one.
  const again = await ask({ customers: ['cara'], kind: 'run' });
  assert.deepEqual([again.asked, again.refused[0].code, again.refused[0].orderId], [[], 'open', first.asked.find((item) => item.customer === 'cara').id]);
  assert.match(again.refused[0].why, /^Already asked at \d\d:\d\d\.$/);
  // Two people in the same moment.
  const justBefore = (work) => { between = Object.assign(work, { order: true }); };
  justBefore(() => put("INSERT INTO engine_orders (candidate_id, kind, asked_by, asked_at, expires_at) VALUES ('cara', 'find', 'other@example.com', ?, ?)", minutes(0), minutes(600)));
  assert.deepEqual((await ask({ customers: ['cara'], kind: 'find' })).refused.map((item) => item.code), ['open']);
  assert.equal(get("SELECT COUNT(*) AS n FROM engine_orders WHERE candidate_id = 'cara' AND kind = 'find'").n, 1);
  assert.equal(logOf('cara', 'Asked the engine: Look for jobs').length, 0, 'nothing is logged for the one that lost');
  assert.equal(logOf('cara', 'Asked the engine: Full run').length, 1);
  // The grid shows it, and it can be taken back once.
  const mine = (await grid('cara')).orders.find((order) => order.kind === 'run');
  assert.deepEqual([mine.state, mine.askedBy], ['waiting', 'mate@example.com']);
  await staff(E + '/orders/' + mine.id, { method: 'DELETE' });
  await staff(E + '/orders/' + mine.id, { method: 'DELETE' });
  assert.equal(orderRow(mine.id).state, 'cancelled');
  assert.equal(logOf('cara', 'Took an order back from the engine').length, 1);
  await staff(E + '/orders/999999', { method: 'DELETE' }, 404);
  await staff(E + '/orders/x', { method: 'DELETE' }, 404);
  put("UPDATE engine_orders SET state = 'done' WHERE candidate_id = 'aoife'");
  await staff(E + '/orders/' + first.asked.find((item) => item.customer === 'aoife').id, { method: 'DELETE' }, 409);

  // For one role: only of that customer, only while something can still change.
  for (const data of [{ customers: ['cara', 'aoife'], kind: 'cv', matchId: 'w-c' }, { customers: ['cara'], kind: 'cv' }, { customers: ['cara'], kind: 'run', matchId: 'w-c' }, { customers: ['cara'], kind: 'apply' }, { customers: ['cara'], kind: 'constructor' }, { customers: [], kind: 'run' }, { customers: ['cara'], kind: 'run', note: 'n'.repeat(501) }]) await ask(data, 422);
  assert.equal((await ask({ customers: ['aoife'], kind: 'cv', matchId: 'w-c' })).refused[0].code, 'unknown-role', 'a role of another customer');
  const [order] = (await ask({ customers: ['cara'], kind: 'cv', matchId: 'w-c', note: 'Lead with SQL' }, 201)).asked;
  assert.deepEqual({ ...get('SELECT match_id AS role, note FROM engine_orders WHERE id = ?', order.id) }, { role: 'w-c', note: 'Lead with SQL' });
  put('DELETE FROM engine_orders');
  // An approved role asks first, because a new CV takes the approval back. Nobody may be working on it.
  put("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES ('cv-w', 'cara', 'w-c', 'cv.pdf', 10, ?)", minutes(0));
  put("UPDATE matches SET decision = 'approved', decided_at = ?, review_cv_id = 'cv-w' WHERE id = 'w-c'", minutes(-5));
  put("UPDATE applydesk_queue SET state = 'ready-to-apply', taken_by = 'other@example.com', taken_at = ? WHERE match_id = 'w-c'", minutes(-1));
  assert.equal((await ask({ customers: ['cara'], kind: 'cv', matchId: 'w-c', takeBack: true })).refused[0].code, 'taken');
  put("UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL WHERE match_id = 'w-c'");
  assert.equal((await ask({ customers: ['cara'], kind: 'cv', matchId: 'w-c' })).refused[0].code, 'approved');
  assert.equal(get("SELECT decision FROM matches WHERE id = 'w-c'").decision, 'approved');
  assert.equal((await ask({ customers: ['cara'], kind: 'letter', matchId: 'w-c' }, 201)).asked.length, 1, 'a letter changes no decision');
  assert.equal((await ask({ customers: ['cara'], kind: 'cv', matchId: 'w-c', takeBack: true }, 201)).asked.length, 1);
  assert.deepEqual([get("SELECT decision FROM matches WHERE id = 'w-c'").decision, get("SELECT state FROM applydesk_queue WHERE match_id = 'w-c'").state], ['pending', 'ready-to-decide']);
  assert.equal(logOf('cara', 'Asked the engine: Write the CV, approval taken back').length, 1);
  put('DELETE FROM engine_orders');
  // Approved by hand before there was a place in the queue: the team decides only there, so it gets one, and the tool hears of the change.
  const C = { candidateId: 'cara', email: 'cara@example.com' };
  for (const [id, ago, decision] of [['w-hand', -500, 'approved'], ['w-new', -1, 'pending']]) put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, 'cara', ?, 'Analyst', 'Dublin', ?, '', ?, ?, ?)",
    id, 'Company ' + id, job(id), decision, minutes(ago), decision === 'approved' ? minutes(ago) : null);
  const known = (await file(C)).jobsRev;
  assert.equal((await ask({ customers: ['cara'], kind: 'cv', matchId: 'w-hand', takeBack: true }, 201)).asked.length, 1);
  assert.equal(get("SELECT state FROM applydesk_queue WHERE match_id = 'w-hand'")?.state, 'ready-to-decide');
  assert.deepEqual((await file(C, '?since=' + encodeURIComponent(known))).matches.filter((match) => match.id === 'w-hand').map((match) => match.decision), ['pending']);
  put("UPDATE matches SET closed_at = ? WHERE id IN ('w-hand', 'w-new')", minutes(0));
  put('DELETE FROM engine_orders');
  // Applied for in the same moment: the order stands, the decision and what was sent stay.
  put("UPDATE matches SET decision = 'approved' WHERE id = 'w-c'");
  justBefore(() => put("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('app-w', 'w-c', 'submitted', '', '', ?, ?)", minutes(0), minutes(0)));
  await ask({ customers: ['cara'], kind: 'cv', matchId: 'w-c', takeBack: true }, 201);
  assert.equal(get("SELECT decision FROM matches WHERE id = 'w-c'").decision, 'approved');
  put('DELETE FROM engine_orders');
  assert.equal((await ask({ customers: ['cara'], kind: 'cv', matchId: 'w-c' })).refused[0].code, 'sent');
  put("UPDATE matches SET closed_at = ? WHERE id = 'w-d'", minutes(0));
  await staff(own('dan'), { method: 'PUT', data: { version: (await grid('dan')).version, change: { dailyCap: 9 } } });
  put("UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = 'dan'");
  assert.equal((await ask({ customers: ['dan'], kind: 'cv', matchId: 'w-d' })).refused[0].code, 'closed');
  put("UPDATE matches SET closed_at = NULL, decision = 'declined' WHERE id = 'w-d'");
  assert.equal((await ask({ customers: ['dan'], kind: 'letter', matchId: 'w-d' })).refused[0].code, 'declined');
  put("UPDATE applydesk_autopilot SET running = 0, started_at = NULL WHERE candidate_id = 'dan'");
  assert.equal((await ask({ customers: ['dan'], kind: 'run' })).refused[0].code, 'not-started');
}

// Runs, newest first, with those of the older tool among them.
{
  put('DELETE FROM engine_runs');
  const C = { candidateId: 'cara', email: 'cara@example.com' };
  for (const stage of ['find', 'tailor']) await lease(C, stage);
  await staff(E + '/orders', { method: 'POST', data: { customers: ['cara'], kind: 'run' } }, 201);
  const [order] = (await beat({})).orders;
  await beat({ runs: [work(C, 'r-cara-0001', { orderId: order.id, step: 'write', done: 2, total: 6, steps: [{ step: 'find', at: minutes(-3), seconds: 210, count: 14 }], waits: [{ kind: 'fact', text: 'Team size?' }] })] });
  const now = (await grid('cara')).now;
  assert.deepEqual([now.id, now.step, now.done, now.total, now.waits, now.silent, now.orderId], ['r-cara-0001', 'write', 2, 6, 1, false, order.id]);
  const made = await role(C, 'run-c', { runId: 'r-cara-0001' });
  // A role of somebody else that names the same run is not shown with it.
  await role(B, 'run-b', { runId: 'r-cara-0001' });
  put("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind, ats_detail_json, ats_missing_json, run_id) VALUES ('cv-run', 'cara', ?, 'Cara.pdf', 10, ?, 88, 'ats-hound', ?, '[\"dbt\"]', 'r-cara-0001')", made, minutes(0),
    JSON.stringify({ pages: 1, goal: 85, checks: [{ name: 'pages', ok: true, note: null }] }));
  const run = await staff(E + '/runs/r-cara-0001');
  assert(calls <= 4, 'one run: ' + calls);
  assert.deepEqual([run.run.customer, run.run.steps.length, run.run.waits[0].text, run.order.kind, run.roles.map((item) => item.id), run.cvs.length], ['cara', 1, 'Team size?', 'run', [made], 1]);
  assert.deepEqual([run.cvs[0].score.score, run.cvs[0].score.goal, run.cvs[0].score.checks.length, run.cvs[0].score.missing, run.cvs[0].score.keywords], [88, 85, 1, ['dbt'], null]);
  await staff(E + '/runs/r-nobody-01', {}, 404);
  put("UPDATE engine_runs SET beat_at = ? WHERE id = 'r-cara-0001'", minutes(-21));
  assert.equal((await grid('cara')).now.silent, true);
  await ended(C, { runId: 'r-cara-0001', state: 'failed', errors: ['The PDF was not made'] }, 201);
  const old = (id, who, ago) => put("INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, found, built) VALUES (?, ?, 'old-desk', ?, ?, 3, 1)", id, who, minutes(-ago), minutes(-ago + 5));
  put('DELETE FROM applydesk_runs WHERE run_id IS NULL');
  for (let index = 0; index < 60; index += 1) old('old-' + String(index).padStart(2, '0'), index % 2 ? 'aoife' : 'brian', 100 + index);
  const page1 = await staff(E + '/runs');
  assert(calls <= 3, 'runs: ' + calls);
  const page2 = await staff(E + '/runs?before=' + encodeURIComponent(page1.nextBefore));
  assert.deepEqual([page1.runs.length, page2.runs.length, page2.nextBefore, new Set([...page1.runs, ...page2.runs].map((item) => item.id)).size], [50, 11, null, 61]);
  assert.deepEqual([page1.runs[0].id, page1.runs[0].state, page1.runs[0].problems], ['r-cara-0001', 'failed', ['The PDF was not made']]);
  assert.deepEqual((await staff(E + '/runs?customer=cara')).runs.map((item) => item.id), ['r-cara-0001']);
  assert.deepEqual((await staff(E + '/runs?state=failed')).runs.map((item) => item.id), ['r-cara-0001']);
  assert((await staff(E + '/runs?customer=brian&state=done')).runs.every((item) => item.customer === 'brian'));
  await staff(E + '/runs?state=odd', {}, 422);
  // A report of the older tool opens too: its numbers, and nothing it never kept.
  const older = await staff(E + '/runs/old-01');
  assert.deepEqual([older.older, older.run.customer, older.run.found, older.run.steps, older.roles, older.cvs, older.order], [true, 'aoife', 3, [], [], [], null]);
  await staff(E + '/runs?before=yesterday', {}, 422);
  const row = await grid('cara');
  assert.deepEqual([row.now, row.lastRun.state, row.lastRun.id], [null, 'failed', 'r-cara-0001']);
  assert.deepEqual((await staff(E)).customers.filter((item) => item.lastRun?.state === 'failed' && !item.now).map((item) => item.id), ['cara']);
}

// What the activity log keeps of a change. The log stays when a customer is deleted, so it holds no note and no number of another customer, and
// a change that is long for the log is still saved.
{
  ready('fay'); ready('gus');
  const save = (id, version, change, status) => staff(own(id), { method: 'PUT', data: { version, change } }, status);
  await save('fay', '0.0', { settings: { 'gh.note': 'Same course as Aoife Byrne', 'schedule.min_fit': 90 } });
  await save('fay', '0.1', { settings: { 'gh.note': 'Ask gus@example.com' } });
  await save('gus', '0.0', { copyFrom: 'fay' });
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES ('fay-1', 'fay', 'Delta', 'Analyst', 'Dublin', ?, '', 'pending', ?)", job('fay-1'), minutes(-5));
  await staff(E + '/orders', { method: 'POST', data: { customers: ['fay'], kind: 'cv', matchId: 'fay-1', note: 'Like the one of Aoife Byrne' } }, 201);
  const shared = await staff(E + '/defaults');
  await staff(E + '/defaults', { method: 'PUT', data: { version: shared.version, change: { customer: { 'gh.note': 'Not like Aoife Byrne' } } } });
  const kept = rowsOf('SELECT action, details FROM staff_activity ORDER BY id DESC LIMIT 7').map((row) => row.details || '');
  assert.doesNotMatch(kept.join(' '), /Byrne|gus@example\.com|"copyFrom":"fay"/);
  assert.deepEqual(logOf('fay', 'Changed the engine settings').map((row) => JSON.parse(row.details)), [
    { before: {}, change: { settings: { 'gh.note': 'written', 'schedule.min_fit': 90 } } }, { before: { 'gh.note': 'written', 'schedule.min_fit': 90 }, change: { settings: { 'gh.note': 'written' } } }], 'that there was a note is kept');
  assert.deepEqual(JSON.parse(logOf('gus', 'Changed the engine settings to those of another customer')[0].details), { before: {}, change: { settings: { 'schedule.min_fit': 90 } } });
  assert.deepEqual(JSON.parse(logOf('fay', 'Asked the engine: Write the CV')[0].details), { kind: 'cv', note: true });
  // Longer than a line of the log may be: saved for everybody, and the line says that it was cut.
  const long = [{ start: '08:00', end: '22:00', more: 'x'.repeat(5000) }];
  assert.equal((await bulk([['fay', '0.2'], ['gus', '0.1']], { settings: { 'schedule.slots': long } })).changed, 2);
  assert.equal(logOf('gus', 'Changed the engine settings')[0].details, '{"truncated":true}');
  await staff(E + '/defaults', { method: 'PUT', data: { version: (await staff(E + '/defaults')).version, change: { customer: { 'gh.note': null } } } });

  // A goal of her own of 85, then everybody's lowest score goes over it: the tool gets 90 for both, and other settings can still be changed.
  const forAll = async (change) => staff(E + '/defaults', { method: 'PUT', data: { version: (await staff(E + '/defaults')).version, change: { customer: change } } });
  await save('fay', '0.3', { settings: { 'resume.limits.aim': 85 } });
  await forAll({ 'resume.limits.ats': 90 });
  assert.equal((await staff(own('fay'))).settings['resume.limits.aim'], 90);
  assert.equal((await save('fay', '0.4', { settings: { 'schedule.min_fit': 80 } })).version, '0.5');
  assert.equal((await save('fay', '0.5', { clear: ['schedule.min_fit'] })).version, '0.6');
  await save('fay', '0.6', { settings: { 'schedule.min_fit': 80, 'resume.limits.ats': 90 } }, 422);
  await save('fay', '0.6', { clear: ['resume.limits.aim'] });
  await forAll({ 'resume.limits.ats': null });
}

// Ready customers start by themselves: a step of the 5-minute job, off until an owner turns it on, and only in the hours the team answers.
{
  // The job reads the clock itself, so each check here has a time of its own. All of them lie around the August holiday of 2027, when the
  // clock in Dublin is an hour ahead of UTC.
  const OPEN = '2027-08-03T09:00:00.000Z'; // Tuesday, 10:00 in Dublin: the team has just opened
  const Clock = globalThis.Date;
  const at = async (time, work) => {
    const stopped = Clock.parse(time);
    globalThis.Date = class extends Clock { constructor(...args) { super(...(args.length ? args : [stopped])); } static now() { return stopped; } };
    try { return await work(); } finally { globalThis.Date = Clock; }
  };
  const job = async () => { calls = 0; const work = []; await worker.scheduled(fiveMinutes(), env, { waitUntil: (promise) => work.push(promise) }); await Promise.all(work); return calls; };
  const check = (time = OPEN) => at(time, job);
  const news = () => rowsOf("SELECT candidate_id AS id, running, version, updated_by AS who FROM applydesk_autopilot WHERE candidate_id LIKE 'new-%' ORDER BY updated_at, candidate_id");
  const turn = (value) => put(`INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('engine', ?1, 'owner@example.com', ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, value, minutes(0));
  put("UPDATE application_permissions SET mode = 'paused'"); // everybody from above is out of the way, and so are their emails
  put("DELETE FROM automation_state WHERE key LIKE 'applydesk-start-mail:%' OR key LIKE 'applydesk-pause-mail%'");
  for (const [id, more, granted] of [['new-old', {}, -800], ['new-last', {}, -100], ['new-visa', { visaType: 'stamp-1g', visaExpiry: '2020-01-01' }, -10], ['new-facts', { phone: '' }, -11], ['new-roles', { roles: '' }, -12],
    ['new-cv', {}, -13], ['new-ended', {}, -14], ['new-removed', {}, -15], ['new-off', {}, -16], ['new-leaving', {}, -17], ['new-paused', {}, -18]]) {
    ready(id, more);
    put('UPDATE customer_services SET granted_at = ? WHERE candidate_id = ?', minutes(granted), id);
  }
  put("DELETE FROM candidate_cvs WHERE candidate_id = 'new-cv'");
  put("UPDATE customer_services SET expires_on = '2025-02-01' WHERE candidate_id = 'new-ended'");
  put("UPDATE customer_services SET removed_at = ?, removed_by = 'o' WHERE candidate_id = 'new-removed'", minutes(0));
  put("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'new-off'");
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('new-leaving', ?)", minutes(0));
  const paused = '2026-01-01T00:00:00.000Z';
  put("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('new-paused', 0, 12, ?1, 2, 'mate@example.com', ?1)", paused);
  put("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, version, updated_by, updated_at) VALUES ('new-old', 0, 5, 1, 'mate@example.com', ?1)", paused); // only the daily limit was set
  const before = news();
  for (const off of [null, '{}', '{"team":{"autoStart":false}}', '{"team":{"autoStart":"yes"}}', '[]']) {
    if (off === null) put("DELETE FROM crm_settings WHERE key = 'engine'"); else turn(off);
    await check();
    assert.deepEqual(news(), before, 'off: ' + off);
  }
  const quiet = await check();
  turn('{"team":{"autoStart":true}}');
  // The customer gets an email with the start, so nobody starts while the team is away: the support hours of the settings, in Irish time.
  const support = (value) => put(`INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('support', ?1, 'owner@example.com', ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, value, minutes(0));
  const NIGHT = '2027-08-03T23:30:00.000Z';
  for (const [closed, why] of [['2027-07-31T11:00:00.000Z', 'a Saturday'], ['2027-08-02T11:00:00.000Z', 'a public holiday, a Monday'], ['2027-08-03T08:55:00.000Z', 'five minutes before the team opens'],
    ['2027-08-03T17:00:00.000Z', '18:00 in Dublin, although it is 17:00 UTC'], [NIGHT, 'the night']]) {
    await check(closed);
    assert.deepEqual(news(), before, 'nobody starts: ' + why);
  }
  const night = await check(NIGHT);
  turn('{"team":{"autoStart":false}}');
  assert.equal(await check(NIGHT), night, 'a check at night asks the same while it is on and while it is off');
  turn('{"team":{"autoStart":true}}');
  support('{"hours":[{"day":2,"start":"10:05","end":"18:00"}]}');
  await check();
  assert.deepEqual(news(), before, 'the hours the team saved count, not the ones we began with');
  put("DELETE FROM crm_settings WHERE key = 'support'");
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES ('new-role', 'new-last', 'Gamma', 'Data Analyst', 'Dublin', 'https://jobs.example/new-role', '', 'pending', ?)", minutes(-50));
  const used = await check();
  assert(used - quiet <= 8, 'a start by itself takes ' + (used - quiet) + ' calls more than a check without one');
  assert.deepEqual(news().filter((row) => row.running).map((row) => [row.id, row.version, row.who]), [['new-last', 1, 'applydesk@system']], 'one a check, the newest service first; expired, ended, incomplete, paused and leaving customers never');
  assert.equal(get("SELECT state FROM applydesk_queue WHERE match_id = 'new-role'").state, 'ready-to-decide', 'the same Start as the button: the waiting roles go into the queue');
  assert.deepEqual(rowsOf("SELECT actor_kind AS kind, actor_email AS who FROM staff_activity WHERE action = 'ApplyJet started' AND candidate_id = 'new-last'"), [{ kind: 'system', who: 'applydesk@system' }]);
  assert.equal(get("SELECT COUNT(*) AS n FROM automation_state WHERE key IN ('applydesk-start-mail:new-last', 'applydesk-pause-mail-try:new-last')").n > 0, true, 'the email about the start waits or was tried');
  // Two checks at once start the next one once.
  await at(OPEN, () => Promise.all([job(), job()]));
  assert.deepEqual(news().filter((row) => row.running).map((row) => [row.id, row.version]).sort(), [['new-last', 1], ['new-old', 2]]);
  assert.equal(get("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet started' AND candidate_id = 'new-old'").n, 1);
  assert.equal(get("SELECT daily_cap AS cap FROM applydesk_autopilot WHERE candidate_id = 'new-old'").cap, 5, 'the daily limit somebody chose stays');
  await check();
  assert.equal(news().filter((row) => row.running).length, 2, 'nobody else is ready');
  // Put right, they start: the permission to work first, then the facts.
  put("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.visaExpiry', '2099-01-01') WHERE candidate_id = 'new-visa'");
  await check('2027-08-03T16:55:00.000Z');
  assert.equal(get("SELECT running FROM applydesk_autopilot WHERE candidate_id = 'new-visa'")?.running, 1, 'the last check before the team closes still starts one');
  turn('{"team":{"autoStart":false}}');

  // ---------- Paused until a day ----------
  // The same step starts them again on the day somebody chose, whatever the switch for ready customers says.
  put("UPDATE applydesk_autopilot SET running = 0, paused_until = NULL");
  put("DELETE FROM automation_state WHERE key LIKE 'applydesk-start-mail:%' OR key LIKE 'applydesk-pause-mail%'");
  const row = (id) => get('SELECT running, paused_until AS day, version, updated_by AS who FROM applydesk_autopilot WHERE candidate_id = ?', id);
  const change = async (time, id, asked, status = 200) => at(time, async () => staff(own(id), { method: 'PUT', data: { version: (row(id)?.version ?? 0) + '.0', change: asked } }, status));
  const TUESDAY = '2027-08-03T09:00:00.000Z';
  ready('hold-a'); ready('hold-b'); ready('hold-c'); ready('hold-d'); ready('hold-new');
  for (const id of ['hold-a', 'hold-b', 'hold-c', 'hold-d']) await change(TUESDAY, id, { running: true });
  put("DELETE FROM automation_state WHERE key LIKE 'applydesk-start-mail:%'");
  // The day: after today in Dublin, real, and within a year. 23:30 UTC on 3 August is already the 4th there.
  for (const [time, day] of [[TUESDAY, '2027-08-03'], [TUESDAY, '2027-08-02'], ['2027-08-03T23:30:00.000Z', '2027-08-04'], [TUESDAY, '2028-08-02'], [TUESDAY, '2028-02-30'], [TUESDAY, '2027-13-01'], [TUESDAY, '1999-01-01'],
    [TUESDAY, 'tomorrow'], [TUESDAY, ''], [TUESDAY, null], [TUESDAY, true], [TUESDAY, 20270901], ['2027-08-03T09:00:00.000Z', '2029-02-29']]) await change(time, 'hold-a', { pausedUntil: day }, 422);
  assert.equal(row('hold-a').running, 1, 'a day that does not fit changes nothing');
  assert.equal((await change(TUESDAY, 'hold-d', { pausedUntil: '2028-02-29' })).pausedUntil, '2028-02-29', '29 February is a day when there is one');
  // Nobody pauses what was never started, and nobody keeps a version that is old.
  assert.equal((await change(TUESDAY, 'hold-new', { pausedUntil: '2027-08-05' }, 409)).code, 'not-started');
  await at(TUESDAY, () => staff(own('hold-a'), { method: 'PUT', data: { version: '0.0', change: { pausedUntil: '2027-08-05' } } }, 409));
  // Many at once: the look beforehand and the result say the same.
  const many = (preview, asked, ids) => at(TUESDAY, () => staff(E + '/bulk', { method: 'POST', data: { preview, change: asked, customers: ids.map((id) => ({ id, version: (row(id)?.version ?? 0) + '.0' })) } }));
  const seen = await many(true, { pausedUntil: '2027-08-08' }, ['hold-a', 'hold-b', 'hold-c', 'hold-new']);
  assert.equal(row('hold-a').day, null, 'a look changes nothing');
  assert.deepEqual([seen.customers, seen.refused.map((one) => [one.id, one.code])], [['hold-a', 'hold-b', 'hold-c'], [['hold-new', 'not-started']]]);
  const didMany = await many(false, { pausedUntil: '2027-08-08' }, ['hold-a', 'hold-b', 'hold-c', 'hold-new']);
  assert.deepEqual([didMany.customers.sort(), didMany.refused], [seen.customers, seen.refused]);
  assert.deepEqual([row('hold-a').running, row('hold-a').day], [0, '2027-08-08']);
  const line = await at(TUESDAY, () => staff(E + '?customer=hold-a'));
  assert.deepEqual([line.customers[0].state, line.customers[0].pausedUntil, line.customers[0].started], ['paused', '2027-08-08', true]);
  assert.equal((await at(TUESDAY, () => staff('/api/staff/candidates/hold-a/autopilot'))).autopilot?.pausedUntil ?? null, '2027-08-08', 'the window of the customer knows the day too');
  assert.equal(logOf('hold-a', 'ApplyJet paused until 8 August').length, 1);
  const waits = (id) => rowsOf("SELECT key FROM automation_state WHERE key IN ('applydesk-start-mail:' || ?1, 'applydesk-pause-mail:' || ?1)", id).map((item) => item.key.split(':')[0]);
  assert.deepEqual(waits('hold-a'), ['applydesk-pause-mail'], 'the customer hears of the pause');
  // Told of the pause, they are not told again for another day, nor when the day goes.
  put("DELETE FROM automation_state WHERE key LIKE 'applydesk-pause-mail:%'");
  await change(TUESDAY, 'hold-b', { pausedUntil: '2027-08-09' });
  const same = row('hold-b').version;
  await change(TUESDAY, 'hold-b', { pausedUntil: '2027-08-09' });
  assert.equal(row('hold-b').version, same, 'the same day twice is no change');
  await change(TUESDAY, 'hold-b', { dailyCap: 5 });
  assert.equal(row('hold-b').day, '2027-08-09', 'the daily limit leaves the day alone');
  await change(TUESDAY, 'hold-b', { running: false });
  assert.deepEqual([row('hold-b').running, row('hold-b').day], [0, null], 'paused without a day from now on');
  assert.deepEqual(waits('hold-b'), []);
  await change(TUESDAY, 'hold-b', { pausedUntil: '2027-08-08' });
  // A person can start earlier, here and in the window of the customer, and both take the day away.
  for (const start of [() => change(TUESDAY, 'hold-b', { running: true }), () => at(TUESDAY, () => staff('/api/staff/candidates/hold-b/autopilot', { method: 'PUT', data: { action: 'start', version: row('hold-b').version } }))]) {
    await start();
    assert.deepEqual([row('hold-b').running, row('hold-b').day], [1, null]);
    await change(TUESDAY, 'hold-b', { pausedUntil: '2027-08-08' });
  }
  await at(TUESDAY, () => staff('/api/staff/candidates/hold-b/autopilot', { method: 'PUT', data: { action: 'cap', dailyCap: 6, version: row('hold-b').version } }));
  assert.equal(row('hold-b').day, '2027-08-08');
  await at(TUESDAY, () => staff('/api/staff/candidates/hold-b/autopilot', { method: 'PUT', data: { action: 'pause', version: row('hold-b').version } }));
  assert.equal(row('hold-b').day, null, 'a pause without a day in the window takes it away');
  await change(TUESDAY, 'hold-b', { pausedUntil: '2027-08-08' });
  put("DELETE FROM automation_state WHERE key LIKE 'applydesk-start-mail:%' OR key LIKE 'applydesk-pause-mail%'");
  // The day is a Sunday, and they start on it from 08:00 in Dublin (07:00 UTC in August), one a check. hold-c ended meanwhile.
  put("UPDATE customer_services SET expires_on = '2027-08-07' WHERE candidate_id = 'hold-c'");
  const base = await check('2027-08-07T12:00:00.000Z');
  for (const early of ['2027-08-07T22:59:00.000Z', '2027-08-07T23:05:00.000Z', '2027-08-08T06:55:00.000Z']) await check(early);
  assert.deepEqual(['hold-a', 'hold-b', 'hold-c'].map((id) => row(id).running), [0, 0, 0], 'nobody starts before the morning of the day');
  const woke = await check('2027-08-08T07:00:00.000Z');
  assert(woke - base <= 8, 'a start on the chosen day takes ' + (woke - base) + ' calls more than a check without one');
  assert.deepEqual(['hold-a', 'hold-b', 'hold-c'].map((id) => row(id).running), [1, 0, 0], 'one a check, on a Sunday too, and with the switch for ready customers off');
  assert.deepEqual([row('hold-a').day, row('hold-a').who], [null, 'applydesk@system']);
  assert.equal(get("SELECT actor_kind AS kind FROM staff_activity WHERE action = 'ApplyJet started' AND candidate_id = 'hold-a' ORDER BY occurred_at DESC, rowid DESC LIMIT 1").kind, 'system', 'the log says it started by itself');
  // The next day, because the job did not run on Sunday: still started. Two checks at once start once.
  const before2 = row('hold-b').version;
  await at('2027-08-09T07:05:00.000Z', () => Promise.all([job(), job()]));
  assert.deepEqual([row('hold-b').running, row('hold-b').version], [1, before2 + 1]);
  const left = await check('2027-08-09T07:10:00.000Z');
  assert(left - base <= 8);
  assert.deepEqual([row('hold-c').running, row('hold-c').day], [0, null], 'a service that ended does not start, and the day is gone');
  assert.equal(logOf('hold-c', 'ApplyJet paused, not started again on the chosen day').length, 1);
  const left2 = () => sql.prepare("SELECT title, notes, status, assignee_email AS who, due_on AS due FROM staff_tasks WHERE candidate_id = 'hold-c' AND title = 'ApplyJet did not start again'").all().map((one) => ({ ...one }));
  assert.equal(left2().length, 1, 'somebody counts on the day: a task says that nobody started');
  assert.match(left2()[0].notes, /^The pause ended today, but ApplyJet could not start for this customer\. .+\. When this is put right, press Start in Control\.$/);
  assert.deepEqual([left2()[0].status, left2()[0].due], ['todo', '2027-08-09']);
  const version = row('hold-c').version;
  put("UPDATE customer_services SET expires_on = '2099-01-01' WHERE candidate_id = 'hold-c'");
  await check('2027-08-09T07:15:00.000Z');
  assert.deepEqual([row('hold-c').running, row('hold-c').version], [0, version], 'a new service later is no surprise start: a person presses Start');
  assert.equal(left2().length, 1, 'told once');
  // Permission to work that ended, and an account that is being deleted.
  await at('2027-08-09T09:00:00.000Z', () => staff(own('hold-a'), { method: 'PUT', data: { version: row('hold-a').version + '.0', change: { pausedUntil: '2027-08-10' } } }));
  await at('2027-08-09T09:00:00.000Z', () => staff(own('hold-b'), { method: 'PUT', data: { version: row('hold-b').version + '.0', change: { pausedUntil: '2027-08-10' } } }));
  put("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.visaType', 'stamp-1g', '$.visaExpiry', '2020-01-01') WHERE candidate_id = 'hold-a'");
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('hold-b', ?)", minutes(0));
  await check('2027-08-10T08:00:00.000Z');
  assert.deepEqual(['hold-a', 'hold-b'].map((id) => [row(id).running, row(id).day]), [[0, null], [0, null]], 'neither starts');
  // The change of the clock: on 31 October 2027 08:00 in Dublin is 08:00 UTC again.
  put("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.visaExpiry', '2099-01-01') WHERE candidate_id = 'hold-a'");
  put("UPDATE applydesk_autopilot SET paused_until = '2027-10-31' WHERE candidate_id = 'hold-a'");
  await check('2027-10-31T07:30:00.000Z');
  assert.equal(row('hold-a').running, 0, '07:30 in Dublin after the clock went back');
  await check('2027-10-31T08:00:00.000Z');
  assert.equal(row('hold-a').running, 1);
  assert.deepEqual([row('hold-d').running, row('hold-d').day], [0, '2028-02-29'], 'who waits for a later day still waits');
  console.log('Passed the pause until a day: a real day within a year, one or many with the same preview, any start and any other pause takes it away, and the morning of the day starts them once or says why not.');
}
console.log('Passed the start of ready customers: off as standard, in the support hours only, one a check, newest first, and everything that stops the button stops it.');

// Nothing of this reaches a customer's page.
for (const path of ['/api/progress', '/api/me/details']) {
  const text = JSON.stringify(await call(path, { headers: as('cara', 'cara@example.com') }));
  assert(!/min_fit|settingsRev|engine_|Team of 4|r-cara-0001|Lead with SQL|ApplyJet|Apply Desk/i.test(text), path);
}
// Their own copy says what was done for them, in the words of the site: no order, no evaluation, no word about an engine and none about its
// settings. The line about a changed daily limit was in the copy before the link with the tool, so it is still in it.
{
  const copy = await call('/api/application-service/export', { headers: as('cara', 'cara@example.com') });
  const actions = copy.activity.map((row) => row.action);
  assert(logOf('cara', 'Asked the engine: Full run').length && logOf('cara', 'Took an order back from the engine').length, 'the team did ask');
  assert(logOf('cara', 'Changed the engine settings').length && logOf('cara', 'ApplyJet daily cap set to 6').length, 'and changed settings');
  for (const action of ['Job applications started', 'Job applications daily cap set to 6']) assert(actions.includes(action), actions.join('; '));
  assert.doesNotMatch(actions.join('; '), /engine|evaluated|order|settings|drafted/i);
}
console.log('Passed Control: rights, the values for everybody, one customer and many, emails of a start, facts, orders and runs.');
