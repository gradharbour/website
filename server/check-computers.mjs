import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import worker from '../dist/server/index.js';

// The team's computers (computers.mjs, docs/COMPUTERS.md): a line that is good once, one key per computer that belongs to a person, an owner
// who allows the computer of an admin, pause and problems, taking away, and nobody else who sees or gets anything of it.

const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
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
  exec() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { return this.exec().results[0] || null; }
  async all() { return this.exec(); }
  async run() { return this.exec(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.exec()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { get: () => null, put() {}, delete() {} }, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const as = (id) => ({ origin, 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, mate, other, desk, booker, customer] = ['owner', 'mate', 'other', 'desk', 'booker', 'aoife'].map(as);
let ip = 0;
async function raw(path, { method = 'GET', data, headers = {} } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await raw(path, options), text = await response.text();
  assert.equal(response.status, status, (options.method || 'GET') + ' ' + path + ' ' + text.slice(0, 300));
  return text ? JSON.parse(text) : {};
}
const post = (path, headers, data, status) => call(path, { method: 'POST', headers, data }, status);
const agent = (path, key, { method = 'GET', data } = {}, status) => call('/api/agent/' + path, { method, data, headers: { authorization: 'Bearer ' + key } }, status);
const get = (query, ...args) => sql.prepare(query).get(...args);
const put = (query, ...args) => sql.prepare(query).run(...args);
const minutes = (count) => new Date(Date.now() + count * 60000).toISOString();
const sha = (text) => createHash('sha256').update(text).digest('hex');
let made = 0;
const newKey = () => 'gha_' + String(++made).padStart(43, 'k');

for (const [id, name] of [['aoife', 'Aoife'], ['brian', 'Brian']]) {
  await post('/api/account', as(id));
  await call('/api/me/details', { method: 'PUT', headers: as(id), data: { values: { name, locations: 'Dublin', educationLevel: 'master', roles: 'Analyst', skills: 'SQL' } } });
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?)", id, minutes(-900));
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)", id + '-s', id, minutes(-900), minutes(-900));
  put("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, updated_by, updated_at) VALUES (?, 1, 4, ?, 'owner@example.com', ?)", id, minutes(-900), minutes(-900));
}
const access = (email, role, enabled = true) => call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: email + '@example.com', role, enabled } });
for (const [email, role] of [['mate', 'admin'], ['other', 'admin'], ['desk', 'applications'], ['booker', 'bookings']]) await access(email, role);

// ---------- The line ----------
const LIST = '/api/staff/computers';
const line = async (who, system = 'windows', status = 201) => { const answer = await post(LIST + '/invites', who, { system }, status); return { ...answer, ticket: answer.line?.match(/join\/([A-Za-z0-9_-]{43})\//)[1] }; };
const join = (ticket, key, label, status = 201, more = {}) => call('/api/agent/join/' + ticket, { method: 'POST', data: { code: sha(key), label, app: 'v1', ...more } }, status);
for (const who of [desk, booker, customer]) {
  await call(LIST, { headers: who }, 403);
  await line(who, 'windows', 403);
}
const first = await line(owner);
assert.equal(first.line, 'irm ' + origin + '/api/agent/join/' + first.ticket + '/windows | iex');
assert.match((await line(owner, 'mac')).line, /^curl -fsSL https:\/\/\S+\/mac \| bash$/);
await line(owner, 'amiga', 422);
assert.equal((await raw('/api/agent/join/' + first.ticket + '/app')).status, 200);
assert(!JSON.stringify(sql.prepare('SELECT * FROM agent_invites').all()).includes(first.ticket), 'the ticket is not stored');
const script = await raw('/api/agent/join/' + first.ticket + '/windows');
assert.equal(script.headers.get('cache-control'), 'no-store');
const text = await script.text();
assert(text.includes(first.ticket) && text.includes(origin) && !text.includes('{{'), 'the program has the address and the ticket');
assert.match(await (await raw('/api/agent/join/' + 'x'.repeat(43) + '/windows')).text(), /^Write-Host "This line was used already/);
await call('/api/agent/join/' + 'x'.repeat(43), {}, 404);
assert.equal((await call('/api/agent/join/' + first.ticket)).state, 'open');

// ---------- The steps of adding it, as the computer tells them ----------
const tell = (ticket, step, more = {}, status) => post('/api/agent/join/' + ticket + '/step', {}, { step, ...more }, status);
const joining = async (who = owner) => (await call(LIST, { headers: who })).joining;
assert.deepEqual([Object.keys((await joining())[0].steps), (await joining())[0].id, (await joining(mate)).length], [['opened'], first.id, 0], 'opened there, and nobody else but the owners hears of it');
await tell(first.ticket, 'python');
await tell(first.ticket, 'office', { stuck: 'LibreOffice is missing. ' + 'x'.repeat(400) });
assert.deepEqual([(await joining())[0].stuck.step, (await joining())[0].stuck.asks, (await joining())[0].stuck.text.length], ['office', false, 200]);
await tell(first.ticket, 'office');
assert.deepEqual([(await joining())[0].stuck, Object.keys((await joining())[0].steps)], [null, ['opened', 'python', 'office']], 'a step that is finished takes away what stopped it');
await tell(first.ticket, 'system', {}, 422); // that is where the computer says what it is, and no step
await tell(first.ticket, 'root', {}, 422);
await tell('x'.repeat(43), 'python', {}, 404);
await call('/api/agent/join/' + first.ticket + '/step', {}, 405);

// ---------- An owner's computer counts at once, one line makes one computer ----------
const key1 = newKey();
assert.deepEqual(await join(first.ticket, key1, 'Desk PC'), { name: 'owner-desk-pc', state: 'allowed' });
assert.deepEqual(await join(first.ticket, key1, 'Desk PC', 200), { name: 'owner-desk-pc', state: 'allowed' }, 'the same code again gets the same answer');
await join(first.ticket, newKey(), 'Thief', 409);
assert.match(await (await raw('/api/agent/join/' + first.ticket + '/windows')).text(), /was used already/);
await tell(first.ticket, 'login', { stuck: 'Log in to Claude', asks: true }); // the ticket was used, and still tells the steps, for a day
assert.deepEqual([(await joining())[0].name, (await joining())[0].stuck.asks, Boolean((await joining())[0].steps.joined)], ['owner-desk-pc', true, true]);
put('UPDATE agent_invites SET made_at = ? WHERE id = ?', minutes(-1500), first.id);
await tell(first.ticket, 'login', {}, 404);
assert.equal((await joining()).length, 0);
await call('/api/agent/join/' + first.ticket + '/app', {}, 404); // a line from a shell history or a screenshot loads no program either
// The answer to the first line was lost, so the person makes a new one. The same computer stays one computer, under the name that it has.
const again = await line(owner);
assert.deepEqual(await join(again.ticket, key1, 'Desk PC', 200), { name: 'owner-desk-pc', state: 'allowed' });
assert.equal(get("SELECT COUNT(*) AS n FROM agent_keys WHERE holder = 'owner@example.com'").n, 1);
await join((await line(mate)).ticket, key1, 'Copied', 409); // the key of somebody else opens no second door
const me = await agent('me', key1);
assert.deepEqual([me.holder, me.label, me.works, me.system], ['owner@example.com', 'Desk PC', 'auto', 'windows']);
const twin = newKey();
assert.equal((await join((await line(owner)).ticket, twin, 'Desk PC')).name, 'owner-desk-pc-2');
const race = await line(owner), raceKeys = [newKey(), newKey()];
const raced = await Promise.all(raceKeys.map((key) => raw('/api/agent/join/' + race.ticket, { method: 'POST', data: { code: sha(key), label: 'Race' } })));
assert.deepEqual(raced.map((answer) => answer.status).sort(), [201, 409], 'two computers with one line: one comes in');
const late = await line(owner);
put('UPDATE agent_invites SET expires_at = ? WHERE id = ?', minutes(-1), late.id);
await join(late.ticket, newKey(), 'Late', 404);

// ---------- Mac and Linux: one script, and the computer says which of the two it is ----------
{
  const { id, ticket, line: there } = await line(owner, 'linux'), script = async (system) => (await raw('/api/agent/join/' + ticket + '/' + system)).text(), seen = async () => (await joining()).find((one) => one.id === id), key = newKey();
  assert.match(there, /^u=https:\/\/\S+\/linux; \(command -v curl >\/dev\/null && curl -fsSL \$u \|\| wget -qO- \$u\) \| bash$/, 'a Linux without curl has wget');
  assert.equal(await script('mac'), await script('linux'));
  assert(!(await script('linux')).includes('\r'), 'a bash reads no Windows line ends');
  assert.deepEqual([(await seen()).system, Object.keys((await seen()).steps)], ['linux', ['opened']]);
  await join(ticket, key, 'Büro', 201, { system: 'linux' });
  assert.deepEqual([(await seen()).system, (await agent('me', key)).system, (await call(LIST, { headers: owner })).computers.find((one) => one.label === 'Büro').system], ['linux', 'linux', 'linux']);
  await agent('me', key, { method: 'DELETE' });
}

// ---------- The program: the team's alone ----------
const zip = await raw('/api/agent/app', { headers: { authorization: 'Bearer ' + key1 } });
const bytes = Buffer.from(await zip.arrayBuffer());
assert.equal(sha(bytes), me.app.sha256);
assert.equal((await raw('/api/agent/app', { headers: { authorization: 'Bearer ' + key1, 'if-none-match': zip.headers.get('etag') } })).status, 304);
assert.equal((await raw('/api/agent/app')).status, 401);
for (const [who, status] of [[{}, 404], [customer, 404], [booker, 200]]) assert.equal((await raw('/staff-computer.zip', { headers: who })).status, status);
assert(bytes.length < 3e6 && !/clients\/demo|\/tests\/|gradharbour\/join|\.env|confirmations/.test(bytes.toString('latin1')), 'no made-up people, no tests, no keys');

// ---------- An admin's computer waits for an owner ----------
const key2 = newKey();
assert.deepEqual(await join((await line(mate, 'mac')).ticket, key2, 'MacBook von Mate'), { name: 'mate-macbook-von-mate', state: 'waiting' });
const asked = await line(mate, 'mac'); // pasted a second line while the first one waits: one request, not two
assert.equal((await join(asked.ticket, key2, 'MacBook von Mate')).state, 'waiting');
put("UPDATE agent_invites SET name = 'mate-macbook-von-mate' WHERE name = 'mate-macbook-von-mate-2'");
await agent('me', key2, {}, 401);
assert.equal((await call('/api/agent/join/' + asked.ticket)).state, 'waiting');
const ownersList = await call(LIST, { headers: owner });
assert.deepEqual(ownersList.requests.map((row) => [row.holder, row.label, row.mine]), [['mate@example.com', 'MacBook von Mate', false]]);
assert(ownersList.mayAllow && !(await call(LIST, { headers: other })).requests.length, 'another admin does not see the request');
assert(JSON.stringify(await post('/api/staff/alerts', owner)).includes('wants to add a computer: MacBook von Mate'), 'the owners hear of it with the hourly look at the site');
const request = LIST + '/requests/' + ownersList.requests[0].id;
await post(request, mate, { allow: true }, 403);
await post(request, owner, {}, 422);
await post(request, owner, { allow: true });
await post(request, owner, { allow: false }, 404);
assert.equal((await call('/api/agent/join/' + asked.ticket)).state, 'allowed');
assert.equal((await agent('me', key2)).holder, 'mate@example.com');
const no = await line(mate), noKey = newKey();
await join(no.ticket, noKey, 'Second');
await post(LIST + '/requests/' + get('SELECT id FROM agent_invites WHERE allowed IS NULL AND used_at IS NOT NULL').id, owner, { allow: false });
assert.equal((await call('/api/agent/join/' + no.ticket)).state, 'refused');
await agent('me', noKey, {}, 401);
for (let n = 0; n < 7; n += 1) await line(mate);
await line(mate, 'windows', 429);

// ---------- Work: orders, pause, problems, two computers and one customer ----------
const beat = (key, data = {}) => agent('beat', key, { method: 'POST', data: { schema: 'gradharbour.applyjet.beat.v1', ...data } });
const lease = (key, id, stage, status) => agent('leases', key, { method: 'POST', data: { candidateId: id, email: id + '@example.com', stage, seconds: 3600 } }, status);
const order = async (id) => { put("INSERT INTO engine_orders (id, candidate_id, kind, note, state, asked_by, asked_at, expires_at) VALUES (?, ?, 'run', '', 'waiting', 'owner@example.com', ?, ?)", Number(id.slice(1)), id === 'o1' ? 'aoife' : 'brian', minutes(0), minutes(1440)); };
await order('o1');
const heard = await beat(key1, { app: 'v0', take: 1 });
assert.deepEqual([heard.orders.length, heard.works, heard.app.version], [1, 'auto', me.app.version]);
assert.equal((await beat(key2, { take: 5 })).orders.length, 0, 'an order goes to one computer');
await lease(key1, 'aoife', 'tailor');
await lease(key2, 'aoife', 'tailor', 409);
assert.equal((await agent('roster', key2)).people.find((person) => person.candidateId === 'aoife').lookedAt, null);
const steps = JSON.stringify([{ step: 'find', at: minutes(-9), seconds: 60, count: 1 }]);
put("INSERT INTO engine_runs (id, candidate_id, agent, state, steps_json, started_at, beat_at, finished_at) VALUES ('run-0001', 'brian', 'owner-desk-pc', 'done', ?, ?, ?, ?)", steps, minutes(-10), minutes(-5), minutes(-5));
assert(get("SELECT finished_at AS at FROM engine_runs WHERE id = 'run-0001'").at === (await agent('roster', key2)).people.find((person) => person.candidateId === 'brian').lookedAt, 'a fresh computer sees when anybody looked last');
const limit = { code: 'claude-limit', until: minutes(90) };
assert.equal((await beat(key1, { take: 5, problem: limit })).orders.length, 0);
assert.equal(get("SELECT state FROM engine_orders WHERE id = 1").state, 'waiting', 'a computer that can not work gives its order back');
// An order of a customer whose applying is paused waits for no computer, so it is counted apart.
const counts = async () => { const { waiting, held } = await call(LIST, { headers: owner }); return [waiting, held]; };
assert.deepEqual(await counts(), [1, 0]);
put("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'aoife'"); assert.deepEqual(await counts(), [0, 1]);
put("UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = 'aoife'");
const row = async (name, who = owner) => (await call(LIST, { headers: who })).computers.find((one) => one.name === name);
assert.deepEqual([(await row('owner-desk-pc')).problem.stops, (await row('owner-desk-pc')).problem.until], [true, limit.until]);
await beat(key1); // an older tool says nothing about problems, and nothing changes
assert((await row('owner-desk-pc')).problem);
await agent('beat', key1, { method: 'POST', data: { schema: 'gradharbour.applyjet.beat.v1', problem: { code: 'nonsense' } } }, 422);
// ChatGPT writes too: its codes stop a computer like Claude's, and the computer's own sentence says which of the two can not go on.
const both = 'Claude’s limit is reached, and nobody is logged in to ChatGPT', stood = async (problem) => { await beat(key1, { problem }); const { code, text, stops } = (await row('owner-desk-pc')).problem; return [code, text, stops]; };
assert.deepEqual(await stood({ code: 'gpt-limit', until: minutes(90) }), ['gpt-limit', 'ChatGPT’s limit is reached', true]);
assert.deepEqual(await stood({ code: 'gpt-signed-out' }), ['gpt-signed-out', 'ChatGPT is not logged in on this computer: open ApplyJet there, then More, This computer', true]);
assert.deepEqual(await stood({ ...limit, text: both }), ['claude-limit', both, true]);
await beat(key1, { problem: null });
assert.equal((await row('owner-desk-pc')).problem, null);
await call(LIST + '/owner-desk-pc', { method: 'PATCH', headers: other, data: { works: 'paused' } }, 403);
await call(LIST + '/owner-desk-pc', { method: 'PATCH', headers: owner, data: { works: 'sometimes' } }, 422);
await call(LIST + '/owner-desk-pc', { method: 'PATCH', headers: owner, data: { works: 'paused', label: 'Office' } });
assert.deepEqual([(await beat(key1, { take: 5 })).orders.length, (await row('owner-desk-pc')).label, (await row('owner-desk-pc')).works], [0, 'Office', 'paused']);
await lease(key1, 'brian', 'find', 409);
await lease(key1, 'aoife', 'tailor'); // what it has it finishes
put("INSERT INTO engine_runs (id, candidate_id, agent, state, step, note, steps_json, started_at, beat_at) VALUES ('run-0002', 'aoife', 'mate-macbook-von-mate', 'working', 'write', 'Acme, Analyst', '[]', ?, ?)", minutes(-3), minutes(-1));
const busy = await row('mate-macbook-von-mate', mate);
assert.deepEqual([busy.now.name, busy.now.step, busy.on, busy.mine, busy.may], ['Aoife', 'write', true, true, true]);
assert.equal((await row('mate-macbook-von-mate', other)).may, false);

// ---------- A customer who is kept for one computer ----------
{
  await call(LIST + '/owner-desk-pc', { method: 'PATCH', headers: owner, data: { works: 'auto' } });
  put("DELETE FROM engine_orders"); put("DELETE FROM agent_leases"); put("DELETE FROM engine_runs WHERE state = 'working'");
  const saved = () => ({ ...get("SELECT running, daily_cap AS cap, computer, version FROM applydesk_autopilot WHERE candidate_id = 'brian'") });
  const switchTo = (data, status) => call('/api/staff/candidates/brian/autopilot', { method: 'PUT', headers: mate, data: { version: saved().version, ...data } }, status);
  await switchTo({ action: 'cap', dailyCap: 5, computer: 'nobody-pc' }, 422);
  await switchTo({ action: 'cap', dailyCap: 5, computer: 'owner-desk-pc' });
  assert.deepEqual([saved().cap, saved().computer], [5, 'owner-desk-pc']);
  await switchTo({ action: 'cap', dailyCap: 6 });
  assert.deepEqual([saved().cap, saved().computer], [6, 'owner-desk-pc'], 'who sends no computer changes none');
  const elsewhere = async (key) => (await agent('roster', key)).people.find((person) => person.candidateId === 'brian').elsewhere;
  await agent('me', key1);
  assert.deepEqual([await elsewhere(key2), await elsewhere(key1)], [true, false]);
  await order('o3');
  assert.equal((await beat(key2, { take: 5 })).orders.length, 0, 'the other computer leaves it');
  assert.match((await lease(key2, 'brian', 'find', 409)).error, /kept for owner-desk-pc/);
  put("UPDATE agent_keys SET last_seen_at = ? WHERE name = 'owner-desk-pc'", minutes(-9)); // it is off: nobody waits for it
  assert.equal(await elsewhere(key2), false);
  assert.equal((await beat(key2, { take: 5 })).orders.length, 1);
  await agent('me', key1);
  await lease(key2, 'brian', 'find'); // what it was given it finishes, although the other one is on again
  await beat(key2, { take: 0, problem: limit });
  put("DELETE FROM agent_leases");
  await beat(key2, { problem: null });
  await beat(key1, { problem: limit });
  assert.equal(await elsewhere(key2), false, 'a computer that can not work keeps nobody waiting');
  await beat(key1, { problem: null });
  assert.equal(await elsewhere(key2), true);
  await switchTo({ action: 'cap', dailyCap: 6, computer: null });
  assert.equal(await elsewhere(key2), false);
  put("DELETE FROM engine_orders"); put("DELETE FROM agent_leases");
  // A letter goes with a CV: its order waits for the computer that brought the CV, also while that one is off.
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES ('m-letter', 'brian', 'Alder', 'Analyst', 'Dublin', 'https://alder.example/1', '', 'approved', ?)", minutes(0));
  put("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES ('cv-letter', 'brian', 'm-letter', 'cv.pdf', 10, ?)", minutes(0)); put("UPDATE matches SET review_cv_id = 'cv-letter' WHERE id = 'm-letter'");
  put("INSERT INTO agent_records (key, candidate_id, kind, agent, result_id, created_at) VALUES (?, 'brian', 'cv', 'owner-desk-pc', 'cv-letter', ?)", 'ab'.repeat(16), minutes(0));
  await order('o4'); put("UPDATE engine_orders SET kind = 'letter', match_id = 'm-letter'");
  put("UPDATE agent_keys SET last_seen_at = ? WHERE name = 'owner-desk-pc'", minutes(-9));
  assert.equal((await beat(key2, { take: 5 })).orders.length, 0, 'another computer can not add it to this CV');
  assert.equal((await beat(key1, { take: 5 })).orders.length, 1);
  put("DELETE FROM engine_orders"); put("DELETE FROM agent_leases"); put("DELETE FROM agent_records WHERE result_id = 'cv-letter'"); put("UPDATE matches SET review_cv_id = NULL WHERE id = 'm-letter'"); put("DELETE FROM application_cv_versions WHERE id = 'cv-letter'"); put("DELETE FROM matches WHERE id = 'm-letter'");
}

// ---------- The email with the steps ----------
{
  const sent = [], plain = globalThis.fetch, clock = Date;
  let works = true;
  globalThis.fetch = async (input, init) => { assert.equal(String(input), 'https://api.resend.com/emails'); if (works) sent.push(JSON.parse(init.body)); return new Response('{"id":"x"}', { status: works ? 200 : 500 }); };
  env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(24);
  env.GRADHARBOUR_ACCOUNT_ORIGIN = origin;
  const email = (who, data, status) => post(LIST + '/email', who, data, status), last = () => sent.at(-1), list = async (who = owner) => call(LIST, { headers: who });
  // The first time: by the button, and by itself when somebody becomes an admin.
  await access('fresh', 'bookings');
  assert.equal(sent.length, 0);
  assert.equal((await access('fresh', 'admin')).steps, 'sent');
  assert.deepEqual([last().to, last().subject, last().from], [['fresh@example.com'], 'Connect your computer to GradHarbour', 'GradHarbour <noreply@gradharbour.example>']);
  assert.match(last().text, /open https:\/\/gradharbour\.example\/staff#team and sign in.*Add a computer.*Windows, Mac or Linux.*ApplyJet opens.*Log in to Claude.*An owner allows a new computer/s);
  assert.doesNotMatch(last().text, /api\/agent|gha_|iex|curl/, 'no line and no key');
  assert.equal((await access('fresh', 'admin')).steps, undefined, 'once');
  const none = (await list()).without;
  assert.deepEqual(none.map((one) => [one.email, Boolean(one.mailedAt)]), [['other@example.com', false], ['fresh@example.com', true]]);
  assert.deepEqual((await list(other)).without.map((one) => one.email), ['other@example.com'], 'others are for the owners');
  await email(owner, { email: 'fresh@example.com' }, 429);
  await email(other, { email: 'fresh@example.com' }, 403);
  await email(booker, {}, 403);
  await email(owner, { email: 'desk@example.com' }, 422);
  await email(owner, { email: 'stranger@example.com' }, 422);
  put("DELETE FROM automation_state WHERE key LIKE 'computer-mail:%'");
  works = false;
  await email(other, {}, 503);
  works = true;
  await email(other, {});
  assert.deepEqual(last().to, ['other@example.com'], 'one that failed can be sent again at once');
  // Lost: Tuesday 27 October 2026, ten in the morning in Ireland. Every other computer is on.
  const day = '2026-10-27T10:00:00.000Z', before = (hours) => new clock(clock.parse(day) - hours * 3600000).toISOString();
  let at = day;
  globalThis.Date = class extends clock { constructor(...args) { super(...(args.length ? args : [at])); } static now() { return clock.parse(at); } };
  const kept = sql.prepare('SELECT name, last_seen_at, problem_json, works FROM agent_keys').all();
  const tick = async (time = day) => { at = time; const n = sent.length, waits = []; await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: clock.parse(time) }, env, { waitUntil: (promise) => waits.push(promise) }); await Promise.all(waits); return sent.slice(n).filter((one) => /^Your computer/.test(one.subject)); };
  const stands = (seen, problem = null, works = 'auto') => { put('UPDATE agent_keys SET last_seen_at = ?, problem_json = NULL', before(-200)); put("UPDATE agent_keys SET last_seen_at = ?, problem_json = ?, works = ? WHERE name = 'mate-macbook-von-mate'", seen, problem && JSON.stringify(problem), works); };
  const label = kept.find((one) => one.name === 'mate-macbook-von-mate') && get("SELECT label FROM agent_keys WHERE name = 'mate-macbook-von-mate'").label;
  stands(before(20));
  assert.equal((await tick()).length, 0, 'a night is no news');
  stands(before(25), null, 'paused');
  assert.equal((await tick()).length, 0, 'nor is a paused one');
  stands(before(25));
  assert.equal((await tick('2026-10-27T03:00:00.000Z')).length, 0, 'nobody is written to at night');
  works = false;
  assert.equal((await tick()).length, 0);
  works = true;
  const [gone] = await tick();
  assert.deepEqual([gone.to, gone.subject], [['mate@example.com'], 'Your computer ' + label + ' is not connected']);
  assert.match(gone.text, /last connected on 26 Oct at 09:00, Irish time.*within 15 minutes.*Add a computer.*Press Remove/s);
  assert.equal((await tick()).length, 0, 'one email for one loss');
  assert.equal((await list()).computers.find((one) => one.name === 'mate-macbook-von-mate').mailedAt, day);
  stands(before(-1)); // it came back, and is lost once more
  assert.equal((await tick('2026-10-28T14:00:00.000Z')).length, 1);
  put("DELETE FROM automation_state WHERE key LIKE 'computer-mail:%'");
  stands('2026-10-30T17:00:00.000Z'); // a Friday evening
  assert.equal((await tick('2026-10-31T18:30:00.000Z')).length, 0, 'the weekend does not count');
  assert.equal((await tick('2026-11-02T10:00:00.000Z')).length, 0);
  assert.equal((await tick('2026-11-03T10:00:00.000Z')).length, 1);
  // Something there needs the person.
  put("DELETE FROM automation_state WHERE key LIKE 'computer-mail:%'");
  for (const code of ['claude-limit', 'gpt-limit']) {
    stands(day, { code, at: before(2) });
    assert.equal((await tick()).length, 0, 'a limit ends by itself');
  }
  stands(day, { code: 'claude-signed-out', at: before(0.2) });
  assert.equal((await tick()).length, 0, 'not at once');
  stands(day, { code: 'claude-signed-out', at: before(1) });
  const [needs] = await tick();
  assert.equal(needs.subject, 'Your computer ' + label + ' needs you');
  assert.match(needs.text, /Claude is not logged in on this computer: open ApplyJet there, then More, This computer\./);
  stands(day, { code: 'other', text: 'C:/Users/Mia/secret', at: before(1) });
  put("DELETE FROM automation_state WHERE key LIKE 'computer-mail:%'");
  assert.doesNotMatch((await tick())[0].text, /Mia/, 'the words of the computer stay in Operations');
  // By the button at the computer.
  at = before(-1);
  await email(other, { name: 'mate-macbook-von-mate' }, 403);
  await email(mate, { name: 'mate-macbook-von-mate' });
  assert.equal(last().subject, 'Your computer ' + label + ' needs you');
  stands(at);
  await email(owner, { name: 'mate-macbook-von-mate' }, 409);
  await email(owner, { name: 'nobody-pc' }, 404);
  assert.match(get("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Computer steps emailed'").n + '', /^2$/);
  globalThis.Date = clock;
  globalThis.fetch = plain;
  delete env.GRADHARBOUR_RESEND_KEY; delete env.GRADHARBOUR_ACCOUNT_ORIGIN;
  for (const one of kept) put('UPDATE agent_keys SET last_seen_at = ?, problem_json = ?, works = ? WHERE name = ?', one.last_seen_at, one.problem_json, one.works, one.name);
  await access('fresh', 'admin', false);
}

// ---------- The key renews itself ----------
const renewed = newKey();
await agent('me/key', key1, { method: 'POST', data: { code: sha(renewed) } });
await agent('me', key1, {}, 401);
assert.equal((await agent('me', renewed)).name, 'owner-desk-pc');
await agent('me/key', renewed, { method: 'POST', data: { code: sha(renewed) } });
const old = (await post('/api/staff/agents', owner, { name: 'desk-old' }, 201)).key;
await agent('me/key', old, { method: 'POST', data: { code: sha(newKey()) } }, 403);
const before = await call('/api/staff/agents', { headers: owner });
assert.deepEqual(before.agents.map((one) => one.name), ['desk-old'], 'the list of keys has no computers');
await call('/api/staff/agents/owner-desk-pc', { method: 'DELETE', headers: owner }, 404);
await agent('me', renewed);
assert.equal(JSON.stringify(sql.prepare('SELECT * FROM agent_keys').all()).includes('gha_'), false);

// ---------- Taken away, and an access that ends ----------
await call(LIST + '/mate-macbook-von-mate', { method: 'DELETE', headers: other }, 403);
await call(LIST + '/owner-desk-pc-2', { method: 'DELETE', headers: owner });
await agent('me', twin, {}, 401);
await order('o2');
await beat(key2, { take: 5 });
await lease(key2, 'brian', 'tailor');
assert(get("SELECT COUNT(*) AS n FROM engine_orders WHERE taken_by = 'mate-macbook-von-mate' AND state = 'taken'").n >= 1);
const open = await line(other);
assert.equal((await call('/api/staff/access', { headers: owner })).members.find((one) => one.email === 'mate@example.com').computers, 1);
const answer = await access('mate', 'applications');
assert.deepEqual([answer.computers, answer.member.role], [1, 'applications']);
await agent('me', key2, {}, 401);
assert.deepEqual({ ...get("SELECT (SELECT COUNT(*) FROM agent_leases WHERE agent = 'mate-macbook-von-mate') AS leases, (SELECT COUNT(*) FROM engine_orders WHERE state = 'taken') AS orders, (SELECT COUNT(*) FROM engine_runs WHERE state = 'working') AS runs, (SELECT COUNT(*) FROM agent_invites WHERE holder = 'mate@example.com' AND used_at IS NULL) AS invites") }, { leases: 0, orders: 0, runs: 0, invites: 0 });
assert.equal((await call('/api/staff/access', { headers: owner })).members.find((one) => one.email === 'other@example.com').computers, undefined);
await access('other', 'admin', false);
await call('/api/agent/join/' + open.ticket, {}, 404);
// Even a key that nobody took away opens nothing when its person is gone from the list in another way.
put("INSERT INTO agent_keys (name, key_hash, scope, created_by, created_at, holder, label, system) VALUES ('ghost', ?, 'all', 'x', ?, 'other@example.com', 'Ghost', 'mac')", sha('gha_' + 'g'.repeat(43)), minutes(0));
assert.match((await agent('roster', 'gha_' + 'g'.repeat(43), {}, 401)).error, /no longer on the team/);
await agent('me', renewed, { method: 'DELETE' });
await agent('me', renewed, {}, 401);
const words = sql.prepare("SELECT DISTINCT action FROM staff_activity WHERE action LIKE 'Computer%' ORDER BY action").all().map((one) => one.action);
assert.deepEqual(words, ['Computer added', 'Computer allowed', 'Computer asks to be added', 'Computer changed', 'Computer line made', 'Computer refused', 'Computer renewed its key', 'Computer steps emailed', 'Computer taken away']);

// ---------- The panel under Team, with clicks ----------
const { openPage } = await import('../scripts/page-probe.mjs');
globalThis.setInterval = () => 0; // the look once a minute would keep this check from ending
const page = await openPage({ html: ['team'], modules: ['staff-computers.js'], session: { role: 'owner', email: 'owner@example.com', can: ['ops', 'team', 'audit'] },
  fetch: (path, init) => (String(path).startsWith('https://api.resend.com') ? new Response('{}') : raw(path, { method: init?.method, data: init?.body && JSON.parse(init.body), headers: owner })) });
const at$ = (id) => page.document.getElementById(id);
at$('computers').hidden = false;
page.show('team');
await page.modules.staffComputers.openComputers();
await page.until(() => at$('computer-now').textContent.startsWith('No computer is on'), 'the words when nothing works');
{ // One that is on and where nobody is logged in to an AI is neither "no computer" nor "1 computer on".
  const { name, ...was } = sql.prepare('SELECT name, last_seen_at AS seen, problem_json AS problem, works FROM agent_keys WHERE holder IS NOT NULL AND revoked_at IS NULL LIMIT 1').get();
  const stands = async ({ seen, problem, works }, words) => { sql.prepare('UPDATE agent_keys SET last_seen_at = ?, problem_json = ?, works = ? WHERE name = ?').run(seen, problem, works, name); await page.modules.staffComputers.openComputers(); await page.until(() => at$('computer-now').textContent.startsWith(words), words); };
  const at = new Date().toISOString();
  await stands({ seen: at, works: 'auto', problem: JSON.stringify({ code: 'claude-signed-out', text: null, until: null, at }) }, '1 computer is on and can’t write CVs now');
  await stands(was, 'No computer is on');
}
// What is rarely needed stands behind the three dots of a line.
const rowOf = (name) => at$('computer-list').children.find((row) => row.textContent.startsWith(name));
const menuOf = (name) => { const menu = rowOf(name).querySelector('.cd-pop'); menu.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'open' })); return menu; };
// Who has none, or one that is not connected, gets the steps by email.
assert.match(rowOf('Race').textContent, /Race Not seen yet/);
assert.deepEqual(menuOf('Race').children.map((one) => one.textContent), ['Rename', 'Email me the steps', 'Remove']);
put("UPDATE agent_keys SET revoked_at = ? WHERE label = 'Race'", minutes(0));
await page.modules.staffComputers.openComputers();
assert.match(at$('computer-list').textContent, /Your computer Not connected yet.*The email says how to connect one/s);
page.button('Email me the steps').click();
await page.until(() => /The email did not go out/.test(at$('computer-feedback').textContent), 'no mail service, no email');
env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(24);
page.button('Email me the steps').click();
await page.until(() => at$('computer-feedback').textContent === 'The steps are in your mailbox.', 'the steps are sent');
assert.match(at$('computer-list').textContent, /The email says how to connect one · emailed at /);
page.button('Add a computer', at$('computers')).click();
await page.until(() => page.button('Windows'), 'the window');
page.button('Windows').click();
await page.until(() => page.document.querySelector('.cp-code'), 'the line');
const shown = page.document.querySelector('.cp-code').value;
assert.match(shown, /^irm https:\/\/gradharbour\.example\/api\/agent\/join\/[^/]+\/windows \| iex$/);
const newest = shown.match(/join\/([^/]+)/)[1], office = newKey(), stepsNow = () => page.document.querySelector('.ck-list').children.map((row) => row.getAttribute('data-tone')).join(' ');
const says = async (words, what) => { await new Promise((resolve) => setTimeout(resolve, 3500)); await page.until(() => words.test(page.document.body.textContent), what); }; // the window looks every four seconds
assert.equal(stepsNow(), 'wait wait wait wait wait wait wait wait wait wait');
await raw('/api/agent/join/' + newest + '/windows');
await tell(newest, 'python', { stuck: 'Python can not be loaded.' });
await says(/It stopped\./, 'the window says that it stopped');
assert.equal(stepsNow(), 'good bad wait wait wait wait wait wait wait wait');
assert.match(at$('computer-list').textContent, /New Windows computer Stopped.*Python: Python can not be loaded\./s, 'and so does the list');
for (const step of ['python', 'program']) await tell(newest, step);
await join(newest, office, 'Office');
await tell(newest, 'window');
// The app is open there. The rest goes on inside it, and what is only on its way is nobody's work.
await beat(office, { problem: { code: 'office-missing', text: 'LibreOffice and Claude are on their way' } });
await says(/Office has ApplyJet now\. The rest goes on there: More, This computer\./, 'the window says where it goes on');
assert.equal(stepsNow(), 'good good good good good now wait wait wait good');
assert.match(at$('computer-list').textContent, /Office.*Being added.*LibreOffice and Claude are on their way\./s);
for (const step of ['office', 'claude', 'login', 'test']) await tell(newest, step);
await beat(office, { problem: null });
await says(/Office is added and works/, 'the window says that the computer is there');
assert.equal(stepsNow(), 'good good good good good good good good good good');
assert(!at$('computer-list').textContent.includes('New Windows computer'));
assert.match(at$('computer-list').textContent, /Office.*It waits for work.*Yours · Windows/s);
page.button('Remove', menuOf('Office')).click();
await page.until(() => at$('computer-feedback').textContent === 'Office is removed.', 'it is taken away');
// What stops a computer and when it goes on are two sentences.
put("UPDATE agent_keys SET last_seen_at = ?, problem_json = ? WHERE name = 'owner-desk-pc-2'", minutes(0), JSON.stringify(limit));
put("UPDATE agent_keys SET revoked_at = NULL WHERE name = 'owner-desk-pc-2'");
await page.modules.staffComputers.openComputers();
assert.match(at$('computer-list').textContent, /Waits for Claude.*limit is reached\. It goes on by itself (at|on) /s);
console.log('Passed the computers of the team: the line, the requests, orders and pause, the key, taking away, and who sees nothing of it.');
