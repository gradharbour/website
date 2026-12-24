import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import worker from '../dist/server/index.js';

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
  }
  // What ApplyJet's own files know (config/schema.json, and settings/schedule in db/schema.json of version b2d7988, 24 Dec 2026). A fixed copy,
  // because the tool is not in this repository yet. Every value of the list was also set once through its own config.put: none was refused.
  const template = /^([^{}/\\:*?"<>|]|\{(name|code|company|role|date)\})+$/;
  const sites = ['indeed', 'linkedin', 'greenhouse', 'ashby', 'lever', 'workday', 'irishjobs', 'jobsie', 'himalayas', 'jobicy', 'weworkremotely'];
  const sections = ['summary', 'skills', 'experience', 'projects', 'education', 'certifications'];
  const percent = (value) => Number.isInteger(value) && value >= 0 && value <= 100;
  const knows = {
    'resume.template': (value) => ['classic', 'modern', 'compact'].includes(value),
    'resume.font': (value) => ['Calibri', 'Arial', 'Georgia', 'Cambria', 'Garamond', 'Helvetica', 'Times New Roman', 'Verdana'].includes(value),
    'resume.page': (value) => ['auto', 'A4', 'Letter'].includes(value), 'resume.space': (value) => ['tight', 'normal', 'airy'].includes(value),
    'resume.name_align': (value) => ['left', 'center'].includes(value), 'resume.heading_caps': (value) => typeof value === 'boolean', 'resume.heading_line': (value) => typeof value === 'boolean',
    // A name must hold the company or the code, and may not be the name of the letter.
    'resume.file_name': (value) => template.test(value) && value.length <= 120 && /\{(company|code)\}/.test(value) && value !== '{name}-Letter-{code}',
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
  // Default, then everybody's value, then the own value. A value nobody chose and the look decides is left out.
  const nobody = list.engineShared(null);
  const plain = list.engineMerge(nobody, {});
  assert.deepEqual([plain['schedule.min_fit'], plain['resume.limits.ats'], plain['resume.limits.aim'], plain['gh.jobs'], plain['sources.sites.workday.on'], plain['resume.sections.projects.on']], [70, 60, 85, 'suggest', false, true]);
  assert(!('resume.font' in plain) && !('running' in plain) && !('dailyCap' in plain));
  const shared = list.engineShared(JSON.stringify({ customer: { 'schedule.min_fit': 80, 'resume.limits.aim': 80, 'gh.note': 'x', 'gh.gone': 1, 'gh.skills': 9 }, team: { sameJob: 3, nothing: 1 } }));
  assert.deepEqual(shared, { customer: { 'schedule.min_fit': 80, 'resume.limits.aim': 80, 'gh.note': 'x' }, team: { sameJob: 3 } }, 'an unknown key and a value outside the choices count as not saved');
  assert.deepEqual(list.engineTeamValues(shared), { autoStart: false, autoClose: false, studioOpen: true, remindHours: 4, sameJob: 3 });
  const both = list.engineMerge(shared, { 'schedule.min_fit': 90, 'resume.limits.ats': 85, 'sources.sites.linkedin.on': false });
  assert.deepEqual([both['schedule.min_fit'], both['gh.note'], both['sources.sites.linkedin.on']], [90, 'x', false]);
  assert.equal(both['resume.limits.aim'], 85, 'a goal for everybody that lies under one customer\'s lowest score is lifted to it');
  for (const broken of ['{', '[]', 'null', '"x"']) assert.deepEqual(list.engineShared(broken), { customer: {}, team: {} });
  // Refusals.
  const change = (values, saved = {}) => list.engineChange(saved, values, own);
  assert.deepEqual(change({ 'schedule.min_fit': 80, 'gh.skills': null }, { 'gh.skills': 4, 'gh.summary': 50 }), { 'gh.summary': 50, 'schedule.min_fit': 80 }, 'null takes the own value away');
  refused(() => change({ 'gh.unknown': 1 }), /no setting "gh\.unknown"/);
  refused(() => change({ constructor: 1 }), /no setting/);
  refused(() => change({ 'schedule.min_fit': 75 }), /"Lowest fit" is one of: 60, 70, 80, 90/);
  refused(() => change({ 'schedule.min_fit': '70' }), /Lowest fit/);
  for (const low of [59, 55, 0, 90]) refused(() => change({ 'resume.limits.ats': low }), /under 60 is never accepted/);
  refused(() => change({ 'gh.note': 'n'.repeat(601) }), /600 characters/);
  refused(() => change({ 'schedule.days': [] }), /at least one/);
  refused(() => change({ 'schedule.days': ['mon', 'someday'] }), /at least one/);
  for (const slots of [[], [{ start: '10:00', end: '09:00' }], [{ start: '8', end: '9' }], [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '14:00' }], 'x']) refused(() => change({ 'schedule.slots': slots }), /one start and one end/);
  refused(() => change({ dailyCap: 5 }), /not changed here/);
  refused(() => change({ sameJob: 5 }), /not changed here/);
  for (const nothing of [null, [], {}, 'x']) refused(() => change(nothing), /Send the settings/);
  assert.deepEqual(change({ 'schedule.days': ['sun', 'mon', 'mon'] })['schedule.days'], ['mon', 'sun'], 'the days in their order, each once');
  assert.deepEqual(change({ 'schedule.slots': [{ start: '09:00', end: '24:00', more: 1 }] })['schedule.slots'], [{ start: '09:00', end: '24:00' }]);
  assert.equal(list.engineScoresFit(nobody, { 'resume.limits.ats': 85 }), true);
  assert.equal(list.engineScoresFit(shared, { 'resume.limits.ats': 85 }), false, 'the goal for everybody is 80');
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
// between: what somebody else does after the reads of a call and before its last batch.
let between = null;
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  calls += 1;
  if (between && queries.some((query) => /^\s*(INSERT|UPDATE|DELETE)/.test(query.query))) { const work = between; between = null; work(); }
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
  assert.deepEqual([whole.settings['schedule.min_fit'], whole.settings['resume.limits.ats'], whole.settings['resume.limits.aim']], [70, 60, 85]);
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
  assert.deepEqual({ ...idle, at: '' }, { at: '', everySeconds: 120, since: log, changed: null, stop: [], orders: [], runsLeftToday: 48 }, 'without since the tool reads everything');
  assert.equal(get('SELECT MAX(id) AS id FROM staff_activity').id, log);
  assert.deepEqual({ ...get("SELECT app_version AS app, next_run_at AS next FROM agent_keys WHERE name = 'desk-1'") }, { app: '2026.12.24+b2d7988', next: '2026-12-24T15:00:00.000Z' });
  await beat({ app: '2026.12.24+b2d7988' });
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
  for (const [why, off, on] of [['deleting', () => put('INSERT INTO service_deletion_requests VALUES (?, ?)', 'brian', minutes(0)), () => put('DELETE FROM service_deletion_requests')],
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
  // An order of another customer is not touched by this customer's run.
  const brians = order(B, 'find');
  await beat();
  await ended(A, { runId: 'r-aoife-0008', orderId: brians });
  assert.equal(orderRow(brians).state, 'taken');
  await ended(A, { state: 'gone' }, 422);
  await beat({ orders: [{ id: brians, state: 'done' }] });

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
