import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Screens that keep up by themselves (server/live.mjs, dist/live.js): every action the server writes has an area, a teammate gets ids of
// what their role may open, a customer gets a number that moves only with their own page, and nobody asks while nobody looks.

// ---------- Every log line has its area ----------
// The first words of each action are read from the source. An action that starts with a value (a label, a site) is listed below with
// where its values come from. A new one that this check can not read stops it, so it is never forgotten.
const here = new URL('./', import.meta.url);
const names = (await readdir(here)).filter((name) => name.endsWith('.mjs') && !/^(check-|build\.|eval-)/.test(name));
const sources = new Map(await Promise.all(names.map(async (name) => [name, await readFile(new URL(name, here), 'utf8')])));
const probe = new URL('../dist/server/_live-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8')).replace('export default createWorker(',
  'export const __probe = { LIVE_AREAS, liveArea, liveTable, CONNECTION_SITES, ACTIVITY_LABELS, ENQUIRY_STATES, LEAD_STATES, SERVICE_ACCESS, DELIVERABLES, DETAILS_STAFF_TICKS, DETAILS_CUSTOMER_TICKS, WORK_ACTIONS, DP_KINDS, DP_ACTS, dpDone, dpLogWords, LOGIN_SAID };\nexport default createWorker('));
const { __probe: made, default: worker } = await import(probe.href).finally(() => unlink(probe));
const { LIVE_AREAS, liveArea, liveTable } = made;

// Which argument of each of these is the action.
const WRITERS = { trackActivity: 3, auditStaff: 2, systemActivity: 2, applydeskLog: 1, vaultAudit: 2, connectionAudit: 2, trackAccountEvent: 3, trackLook: 3, workLog: 2, workLogMany: 2, loginLine: 3 };
function calls(text, name) {
  const found = [];
  for (const match of text.matchAll(new RegExp('\\b' + name + '\\(', 'g'))) {
    if (/function $|=>\s*$/.test(text.slice(Math.max(0, match.index - 9), match.index)) && !/=>\s*$/.test(text.slice(0, match.index))) continue;
    let depth = 1, quote = null, args = [''];
    for (let i = match.index + match[0].length; i < text.length && depth; i += 1) {
      const c = text[i];
      if (quote) { args[args.length - 1] += c; if (c === '\\') args[args.length - 1] += text[++i]; else if (c === quote) quote = null; continue; }
      if (c === "'" || c === '"' || c === '`') quote = c;
      if ('([{'.includes(c)) depth += 1;
      if (')]}'.includes(c)) { depth -= 1; if (!depth) break; }
      if (c === ',' && depth === 1) args.push(''); else args[args.length - 1] += c;
    }
    found.push(args.map((arg) => arg.trim()));
  }
  return found;
}
// The words an expression can start with: [words, whether something follows]. null: it starts with a value.
function starts(source) {
  const text = source.trim();
  const depthAt = (test) => { let depth = 0, quote = null; for (let i = 0; i < text.length; i += 1) { const c = text[i]; if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = null; continue; }
    if (c === "'" || c === '`' || c === '"') { quote = c; continue; } if ('([{'.includes(c)) depth += 1; else if (')]}'.includes(c)) depth -= 1; else if (!depth && test(c, i)) return i; } return -1; };
  const ask = depthAt((c, i) => c === '?' && text[i + 1] !== '?' && text[i - 1] !== '?' && text[i + 1] !== '.');
  if (ask > 0) { const rest = text.slice(ask + 1); let depth = 0, at = -1, quote = null;
    for (let i = 0; i < rest.length && at < 0; i += 1) { const c = rest[i]; if (quote) { if (c === quote) quote = null; continue; } if (c === "'") quote = c; else if ('([{?'.includes(c)) depth += 1; else if (')]}'.includes(c)) depth -= 1; else if (c === ':') { if (depth) depth -= 1; else at = i; } }
    const both = [starts(rest.slice(0, at)), starts(rest.slice(at + 1))]; return both.includes(null) ? null : both.flat(); }
  const plus = depthAt((c) => c === '+');
  if (plus > 0) return starts(text.slice(0, plus))?.map(([words]) => [words, true]) ?? null;
  if (text[0] === '(' && depthAt((c, i) => i === text.length - 1 && c !== ')') < 0 && text.endsWith(')')) return starts(text.slice(1, -1));
  const words = /^'((?:[^'\\]|\\.)*)'$/.exec(text);
  return words ? [[words[1].replace(/\\(.)/g, '$1'), false]] : null;
}
const sites = made.CONNECTION_SITES.map((site) => site.label).concat('Portal');
const lines = (list) => list.map((words) => [words, false]);
const VALUES = {
  'outreach.mjs what': [['Outreach round started', false], ['Outreach round stopped', false]],
  'activity.mjs action': lines([...made.ACTIVITY_LABELS.map(([, label]) => label), 'Application service turned on', 'Application service paused', 'Application service stopped', 'Signed in', 'Signed out', 'POST /api/support/:id/replies',
    'PUT /api/staff/candidates/x/services', 'PATCH /api/staff/x', 'DELETE /api/staff/x', 'POST /api/intro-call/manage']),
  "activity.mjs label || 'Email sent: ' + String(row.kind).replace(/-/g, ' ')": lines(['Weekly report sent', 'Monthly report sent', 'Service email sent', 'Application service email sent', 'Account set-up email sent', 'Email sent: welcome']),
  'staff.mjs action': [], // auditStaff itself
  'job-inbox.mjs action': [], // the log of mailboxStaffRoute: its calls are read below
  'staff.mjs ENQUIRY_STATES.get(status)': lines([...made.ENQUIRY_STATES.values()]),
  'funnel.mjs LEAD_STATES.get(status)': lines([...made.LEAD_STATES.values()]),
  'applydesk-connections.mjs action': [], 'window-login.mjs action': [], // connectionAudit and loginLine themselves
  'applydesk-vault.mjs action': lines([...sources.get('applydesk-vault.mjs').matchAll(/'(Log-ins on career pages[^']*)'/g)].map(([, words]) => words)), // vaultAudit itself, and what vaultNewSave says of each change
  "window-login.mjs LOGIN_SAID[how === 'in' && row.making ? 'made' : how]": lines(Object.values(made.LOGIN_SAID)),
  "applydesk-vault.mjs label + (data.needsAttention ? ' account marked needs attention' : ' account marked connected')": lines(sites.flatMap((site) => [site + ' account marked needs attention', site + ' account marked connected'])),
  "applydesk-vault.mjs site === 'other' ? 'Portal password viewed' : connectionSite(site).label + ' password viewed'": lines(sites.map((site) => site + ' password viewed')),
  "applydesk-connections.mjs connectionLabelOf(link) + ' login received from the customer'": lines(sites.map((site) => site + ' login received from the customer')),
  "applydesk-autopilot.mjs log + (on ? 'on' : 'off')": lines([...sources.get('applydesk-autopilot.mjs').matchAll(/ log: '([^']+ )' }/g)].flatMap(([, words]) => [words + 'on', words + 'off'])),
  "customer-mail.mjs label + ' turned ' + (data[name] ? 'on' : 'off')": lines([...sources.get('customer-mail.mjs').matchAll(/_SWITCH, '([^']+)'\]/g)].map((match) => match[1] + ' turned on')),
  'customer-file.mjs FILE_OPENED': lines(['Customer file opened']), 'customer-view.mjs VIEW_OPENED': lines(['Customer dashboard viewed']), 'customer-file.mjs action': [], // trackAccountEvent itself
  'employer-mail.mjs action': [], // its own log, read below
  "data-page.mjs dpLogWords(k) + 'changed'": lines(Object.values(made.DP_KINDS).filter((kind) => kind.edit).map((kind) => made.dpLogWords(kind) + 'changed')),
  'data-page.mjs dpLogWords(k) + dpDone(k, act)': lines(Object.values(made.DP_KINDS).filter((kind) => kind.shelf && kind.shelf !== 'leave').flatMap((kind) => Object.keys(made.DP_ACTS).map((act) => made.dpLogWords(kind) + made.dpDone(kind, act)))),
  'accounts.mjs action': lines(['Account kept', 'Account in use again', 'Account left for now']),
  'team-work.mjs action': [], 'team-work.mjs WORK_GIVEN[kind]': lines(made.WORK_ACTIONS), // workLog itself, and one line for each kind of work
  'team-email.mjs action': lines(['Team email sent', 'Team email test sent']), 'mailings.mjs MAILING_TESTED': lines(['Marketing email test sent']),
  'details-checklist.mjs action': lines([...made.DETAILS_STAFF_TICKS.values()].flatMap((text) => ['Marked ' + text, 'Cleared ' + text]).concat([...made.DETAILS_CUSTOMER_TICKS.values()].flatMap((text) => ['Customer marked ' + text, 'Customer cleared ' + text]))),
  'service-access.mjs': lines([...made.SERVICE_ACCESS.values()].flatMap((name) => ['Gave ' + name + ' access (bought', 'Changed ' + name + ' access (bought', 'Removed ' + name + ' access'])),
  'customer-services.mjs': lines([...made.DELIVERABLES.values()].map((name) => 'Updated ' + name + ' to delivered')),
};
const expected = new Map(); // action's first words -> where
const add = (list, where) => { for (const [words, open] of list) expected.set(words + (open ? '…' : ''), { words, open, where }); };
const unread = [];
for (const [name, text] of sources) {
  for (const [writer, index] of Object.entries(WRITERS)) {
    for (const args of calls(text, writer)) {
      const source = (args[index] || '').replace(/\s+/g, ' ');
      if (/^(action|label)$/.test(source) && name !== 'activity.mjs' && VALUES[name + ' ' + source] === undefined) {
        // "const label = ..." in the same file: its words, or those of the list it takes them from.
        const own = [...text.matchAll(new RegExp('(?:const|let) ' + source + ' = (.*?);\\r?\\n', 'g'))].flatMap((match) => starts(match[1]) || [...match[1].matchAll(/'((?:[A-Z][^'\\]*))'( \+)?/g)].map((found) => [found[1], Boolean(found[2])]));
        const set = [...text.matchAll(new RegExp('\\b' + source + ' = (\'[^;]*);', 'g')), ...text.matchAll(new RegExp('\\b' + source + ": ([^,\\n]*'[^,\\n]*),", 'g'))].flatMap((match) => starts(match[1].trim()) || []);
        const found = [...own, ...set].filter(([words]) => words);
        if (found.length) add(found, name); else unread.push(name + ' ' + source);
        continue;
      }
      if (VALUES[name + ' ' + source]) { add(VALUES[name + ' ' + source], name); continue; }
      const found = starts(source);
      if (!found) unread.push(name + ' ' + source);
      else if (found.some(([words, open]) => open && VALUES[name] && /^(Gave|Changed|Removed|Updated) $/.test(words))) add(VALUES[name], name);
      else add(found, name);
    }
  }
}
for (const args of calls(sources.get('customer-setup.mjs'), 'setupActivity')) add([['Customer set-up: ' + (starts(args[2])?.[0][0] ?? ''), true]], 'customer-setup.mjs');
for (const name of ['applydesk-autopilot.mjs', 'employer-mail.mjs', 'job-inbox.mjs']) for (const args of calls(sources.get(name), 'log')) add(starts(args[0]) || [], name);
add(lines(['Granted admin access', 'Granted applications access', 'Granted booking access', 'Removed admin access', 'Removed applications access', 'Removed booking access']), 'staff.mjs, straight into the table');
add([['Asked the engine: ', true], ['ApplyJet started', false], ['ApplyJet paused', false], ['ApplyJet paused until ', true], ['ApplyJet paused, not started again on the chosen day', false], ['ApplyJet daily cap set to ', true], ['Set the weekly goal to ', true], ['Removed the weekly goal', false], ['Changed the engine settings', false]], 'engine-staff.mjs, straight into the table');
assert.deepEqual(unread, [], 'log lines whose words this check can not read: list them in VALUES');
// "Decline for many" in the Apply queue (feat/cv-panel) writes all its lines in one statement. So this holds before and after that merge.
const many = /INSERT INTO staff_activity/.test(sources.get('applydesk-autopilot.mjs')) ? ['applydesk-autopilot.mjs'] : [];
if (many.length) add(lines(['ApplyJet team declined a role', 'ApplyJet declined a role after the block: ']), 'applydesk-autopilot.mjs, many at once');
add(lines(['ApplyJet team rule approved a role']), 'app-rooms.mjs, many at once');
// Lines written without one of the helpers. A new place belongs in the list above.
assert.deepEqual([...sources].flatMap(([name, text]) => [...text.matchAll(/INSERT INTO staff_activity/g)].map(() => name)).sort(), ['app-rooms.mjs', ...many, 'common.mjs', 'customer-view.mjs', ...Array(4).fill('engine-staff.mjs'), 'staff.mjs', 'team-work.mjs']);
const engineLabels = /const label = \{([\s\S]*?)\}\[kind\]/.exec(sources.get('engine-staff.mjs'))?.[1] || '';
for (const [, words] of engineLabels.matchAll(/'([A-Z][^']*)'/g)) assert(!liveArea(words).unknown, 'engine-staff.mjs writes "' + words + '"');
const table = liveTable();
const knows = ({ words, open }) => !liveArea(words).unknown || (open && table.some(({ start }) => start.startsWith(words)));
assert.deepEqual([...expected.values()].filter((item) => !knows(item)).map((item) => item.words + ' (' + item.where + ')'), [], 'actions without an area in LIVE_AREAS (server/live.mjs)');
assert(expected.size > 150, 'the actions were read: ' + expected.size);
// The tool is called ApplyJet and was called Apply Desk. The log keeps its older lines, so both names lead to the same area.
const named = [...expected.values()].map(({ words }) => words).filter((words) => words.includes('ApplyJet'));
assert(named.length > 15, 'lines with the name of the tool: ' + named.length);
for (const words of named) {
  const { area, need, page } = liveArea(words), other = liveArea(words.replace('ApplyJet', 'Apply Desk'));
  assert.deepEqual([other.area, other.need, other.page, Boolean(other.unknown)], [area, need, page, false], words + ' with the old name');
}
// And the other way round: no words that nobody writes, except the general ones.
const general = /^(POST|PUT|PATCH|DELETE) \/|^(Apply Desk|ApplyJet)$|^\*/;
const unused = table.filter(({ start }) => !general.test(start) && !start.includes('Apply Desk') && ![...expected.values()].some(({ words }) => words.startsWith(start) || start.startsWith(words)));
assert.deepEqual(unused.map(({ start }) => start), [], 'words in LIVE_AREAS that no action starts with');
assert.equal(new Set(table.map(({ start }) => start)).size, table.length, 'each beginning stands in one area');
assert(LIVE_AREAS.every(({ area }) => ['queue', 'engine', 'jobs', 'messages', 'mailings', 'tasks', 'work', 'other', null].includes(area)));

// ---------- A small copy of the site ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let dbCalls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { dbCalls += 1; return this.read().results[0] || null; }
  async all() { dbCalls += 1; return this.read(); }
  async run() { dbCalls += 1; return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  dbCalls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'live-check-client',
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'live-check-secret', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);
const soon = new Date(Date.now() + 3600000).toISOString(), at = new Date().toISOString();
const put = (query, ...args) => sql.prepare(query).run(...args);
const person = (id, email) => {
  const token = randomBytes(32).toString('base64url');
  put('INSERT INTO account_sessions VALUES (?, ?, ?, ?, ?)', createHash('sha256').update(token).digest('hex'), id, email, email, soon);
  return '__Host-gh_session=' + token;
};
let ip = 1;
async function call(path, cookie, status = 200, method = 'GET', data) {
  dbCalls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, accept: 'application/json', 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), ...(cookie ? { cookie } : {}), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined }), env);
  const body = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(body).slice(0, 300));
  return body;
}
for (const [id, email] of [['cara', 'cara@example.com'], ['dan', 'dan@example.com']]) put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, email, at);
for (const [email, role] of [['mate@example.com', 'admin'], ['desk@example.com', 'bookings']]) put('INSERT INTO booking_access (email, enabled, role, updated_at) VALUES (?, 1, ?, ?)', email, role, at);
const owner = person('owner', 'owner@example.com'), mate = person('mate', 'mate@example.com'), desk = person('desk', 'desk@example.com'), cara = person('cara', 'cara@example.com'), dan = person('dan', 'dan@example.com');
const log = (action, { customer = null, subject = '', who = 'mate' } = {}) => Number(put("INSERT INTO staff_activity (actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES ('staff', ?, ?, ?, ?, ?, ?)",
  who, who + '@example.com', action, subject, at, customer).lastInsertRowid);
const news = (since, cookie = owner) => call('/api/staff/changes?since=' + since, cookie);

// ---------- The team ----------
await call('/api/staff/changes', null, 401);
await call('/api/staff/changes', cara, 403);
await call('/api/staff/changes', owner, 405, 'POST', {});
await call('/api/staff/changes?since=-1', owner, 422);
await call('/api/staff/changes?since=x', owner, 422);
const zero = log('Signed in', { subject: 'mate' });
assert.deepEqual(await call('/api/staff/changes', owner), { id: zero, all: false, changes: [], runs: [], fresh: 0 }, 'the first question gives the number only');
assert.deepEqual(await news(zero), { id: zero, all: false, changes: [], runs: [], fresh: 0 });
{
  log('ApplyJet moved a role to Ready to apply', { customer: 'cara', subject: 'm-1' });
  log('ApplyJet moved a role to Ready to apply', { customer: 'cara', subject: 'm-1' });
  log('Facts confirmed', { customer: 'dan', subject: 'dan', who: 'owner' });
  log('Website message updated', { subject: 'e-1' });
  log('Task moved to Done', { subject: 't-1' });
  log('Granted admin access', { subject: 'somebody@example.com' });
  log('Customer file opened', { customer: 'cara', subject: 'cara' });
  const last = log('Jobs received from Scrape Studio', { subject: 'jobs' });
  put(`INSERT INTO engine_runs (id, candidate_id, agent, step, done, total, started_at, beat_at) VALUES ('r-live-0001', 'cara', 'desk-1', 'write', 3, 6, ?1, ?1), ('r-live-0002', 'dan', 'desk-1', 'check', 0, 0, ?1, ?1)`, at);
  put("UPDATE engine_runs SET state = 'done', finished_at = ? WHERE id = 'r-live-0002'", at);
  const seen = await news(zero);
  assert.deepEqual(seen, { id: last, all: false, changes: [
    { area: 'queue', customer: 'cara', subject: 'm-1', own: false }, { area: 'engine', customer: 'dan', subject: 'dan', own: true }, { area: 'messages', customer: null, subject: 'e-1', own: false },
    { area: 'tasks', customer: null, subject: 't-1', own: false }, { area: 'other', customer: null, subject: '', own: false }, { area: 'jobs', customer: null, subject: 'jobs', own: false },
  ], runs: [{ customer: 'cara', id: 'r-live-0001', step: 'write', done: 3, total: 6, at }], fresh: 0 }, 'ids only: no address of a teammate, and an opened file is no news');
  assert(dbCalls <= 3, 'three database calls at the most: ' + dbCalls);
  // The booking role: the messages it answers, and that something about tasks moved. No customer, no role, no run, no job.
  assert.deepEqual(await news(zero, desk), { id: last, all: false, changes: [{ area: 'messages', customer: null, subject: 'e-1', own: false }, { area: 'tasks', customer: null, subject: '', own: false }], runs: [], fresh: 0 });
  // The same line written by this person and by somebody else is not their own.
  const more = log('Support reply sent', { customer: 'cara', subject: 's-1', who: 'owner' });
  assert.equal((await news(more - 1)).changes[0].own, true);
  assert.equal((await news(more - 1, mate)).changes[0].own, false);
  assert.deepEqual((await news(more - 1, desk)).changes, [], 'a customer message is not for the booking role');
  log('Support reply sent', { customer: 'cara', subject: 's-1' });
  assert.equal((await news(more - 1)).changes[0].own, false);
  // 50 lines are told one by one, 51 are "everything".
  const start = log('Signed out');
  for (let n = 0; n < 50; n += 1) log('Job closed', { customer: 'cara', subject: 'm-' + n });
  assert.equal((await news(start)).changes.length, 50);
  const end = log('Job closed', { customer: 'cara', subject: 'm-x' });
  const much = await news(start);
  assert.deepEqual([much.id, much.all, much.changes], [end, true, []]);
  assert.equal((await news(end + 5)).all, true, 'a number from before a restored copy');
  // The line of a deleted account names nobody any more, so the lists are read as a whole.
  const gone = log('Account data deletion approved', { subject: 'request-1' });
  assert.equal((await news(gone - 1)).all, true, 'a deleted customer leaves the open lists');
}

// ---------- Who does what (team-work.mjs) ----------
{
  // The team learns which customer or item. The booking role: a website message, that some task moved, that somebody's settings changed. No address.
  const start = log('Roles given to a teammate', { customer: 'cara', subject: 'cara' }) - 1;
  for (const [action, subject, customer] of [['Responsible teammate changed', 'dan', 'dan'], ['Customer message given to a teammate', 's-9', 'cara'], ['Call given to a teammate', 'k-9'], ['Website message given to a teammate', 'e-9'], ['Task given to a teammate', 't-9', 'cara'],
    ['Work settings of a teammate changed', 'desk@example.com']]) log(action, { subject, customer: customer || null });
  const told = (answer) => answer.changes.map(({ area, customer, subject }) => [area, customer, subject]);
  assert.deepEqual(told(await news(start)), [['work', 'cara', 'cara'], ['work', 'dan', 'dan'], ['work', 'cara', 's-9'], ['work', null, 'k-9'], ['work', null, 'e-9'], ['work', 'cara', 't-9'], ['work', null, '']]);
  assert.deepEqual(told(await news(start, desk)), [['work', null, 'e-9'], ['work', null, '']]);
}

// ---------- The customer ----------
{
  await call('/api/changes', null, 401);
  await call('/api/changes', cara, 405, 'POST', {});
  const line = log('Application updated', { customer: 'cara', subject: 'a-1' });
  const answer = await call('/api/changes', cara);
  const about = answer.id;
  assert.deepEqual([Object.keys(answer), Number.isSafeInteger(about), about > 0], [['id'], true, true], 'a number and nothing else');
  // The number of the log would tell a customer how much is done for everybody: 40 more today, 900 more this week.
  assert.notEqual(about, line, 'not the number of the log');
  assert(dbCalls <= 3, 'three database calls at the most: ' + dbCalls);
  assert.deepEqual(await call('/api/changes', dan), { id: 0 }, 'the facts of dan are not on his page');
  // What the team does behind the page does not move the number, nor does anything about somebody else.
  for (const action of ['ApplyJet took a role', 'ApplyJet paused', 'Asked the engine: search', 'Run summary', 'Roles evaluated', 'Facts changed', 'Customer file opened', 'Customer dashboard viewed', 'Email sent: welcome', 'Portal password viewed',
    'LinkedIn login received from the customer', 'Hiring contacts synced', 'Email draft approved and sent: reminder', 'Base CV read']) log(action, { customer: 'cara', subject: 'cara' });
  log('Application updated', { customer: 'dan', subject: 'a-2' });
  assert.deepEqual(await call('/api/changes', cara), { id: about });
  for (const action of made.WORK_ACTIONS) log(action, { customer: 'cara', subject: 'cara' });
  assert.deepEqual(await call('/api/changes', cara), { id: about }, 'who of the team does what is not told to a customer');
  for (let n = 0; n < 45; n += 1) log('ApplyJet took a role', { customer: 'cara', subject: 'm-1' });
  assert.deepEqual(await call('/api/changes', cara), { id: about }, 'also when many of them came since');
  assert(dbCalls <= 3, 'three database calls at the most: ' + dbCalls);
  const page = ['CV uploaded', 'Support reply sent', 'Job closed', 'Set the weekly goal to 20 applications', 'Removed the weekly goal', 'Employer update recorded: interview', 'Employer update: rejected', 'Tailored CV added', 'Weekly report sent',
    'Gave Application Support access (bought 2026-12-01, expires 2027-01-01)', 'Updated CV Rewrite to delivered', 'Application service paused', 'Job mailbox disconnected', 'LinkedIn link saved', 'Customer set-up: form saved', 'POST /api/support/:id/replies',
    'ApplyJet team declined a role', 'Asked the customer to update their details (2 items)', 'Email draft approved and sent: support-answer', 'Support mail receipt sent'];
  let last = about;
  for (const action of page) { log(action, { customer: 'cara', subject: 'cara' }); const { id } = await call('/api/changes', cara); assert.notEqual(id, last, action); last = id; }
  // The team's look at this customer's page gets the same number, and a booking teammate gets none.
  assert.deepEqual(await call('/api/staff/candidates/cara/view/changes', mate), await call('/api/changes', cara));
  await call('/api/staff/candidates/cara/view/changes', desk, 403);
  // A real request of the customer moves it.
  const before = (await call('/api/changes', dan)).id;
  await call('/api/support', dan, 201, 'POST', { message: 'When do you start?' });
  assert.notEqual((await call('/api/changes', dan)).id, before);
}
// ---------- The page that asks (dist/live.js) ----------
// Its clock, its page and its server are played here, so two hours pass in a moment.
{
  const text = await readFile(new URL('../dist/live.js', import.meta.url), 'utf8');
  assert(!/desk|scrape|studio|hound|jet|\bAI\b|robot|engine|\bagent/i.test(text), 'both pages load dist/live.js: no name of how we work in it');
  for (const page of ['staff.html', 'dashboard.html']) assert.match(await readFile(new URL('../dist/' + page, import.meta.url), 'utf8'), /<script type="module" src="\/live\.js"><\/script>/, page + ' loads it');
  const { keepUp } = await import('data:text/javascript,' + encodeURIComponent(text.replace("import { api, saves } from '/portal-shared.js';", 'const api = null, saves = null;')));
  const SEC = 1000;
  const open = (team, server, { hidden = false, own = new Map() } = {}) => {
    const [page, win] = [new EventTarget(), new EventTarget()];
    page.hidden = hidden;
    let [time, next] = [0, 1];
    const [timers, asks, told] = [new Map(), [], []];
    for (const name of ['gh:changed', 'gh:customer-changed']) win.addEventListener(name, (event) => { if (event.detail.live !== undefined || name === 'gh:changed') told.push([name.slice(3), event.detail]); });
    keepUp({ team, page, win, own, now: () => time, wait: (run, ms) => { timers.set(next, { run, at: time + ms }); return next++; }, stop: (key) => timers.delete(key),
      ask: async (path) => { asks.push([time / SEC, path]); return server(path, time / SEC); } });
    const pass = async (seconds) => {
      const end = time + seconds * SEC;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        time = Math.max(time, due[1].at);
        due[1].run();
        await new Promise((done) => setImmediate(done));
      }
      time = end;
    };
    return { page, win, asks, told, pass, taken: () => told.splice(0), times: () => asks.splice(0).map(([at]) => at), use: () => win.dispatchEvent(new Event('pointerdown')),
      show: (seen) => { page.hidden = !seen; page.dispatchEvent(new Event('visibilitychange')); } };
  };
  const calm = (id = 7, changes = [], runs = []) => ({ id, all: false, changes, runs });
  const failed = (status) => Object.assign(new Error('no'), status ? { status } : {});

  // Every 5 seconds while it is used, every 15 when nobody used it for 2 minutes, and at once when somebody comes back to it.
  let one = open(true, () => calm());
  await one.pass(20);
  assert.deepEqual(one.asks.map(([, path]) => path).slice(0, 2), ['/api/staff/changes', '/api/staff/changes?since=7']);
  assert.deepEqual(one.times(), [0, 5, 10, 15, 20]);
  await one.pass(130);
  assert.deepEqual(one.times(), [...Array.from({ length: 20 }, (_, n) => 25 + n * 5), 135, 150]);
  await one.pass(8);
  one.use();
  await one.pass(6);
  assert.deepEqual(one.times(), [158, 163]);
  // Never while it is hidden, and at once when it is looked at again. Going back and forth is one question.
  one.show(false);
  await one.pass(7200);
  assert.deepEqual(one.times(), []);
  for (let n = 0; n < 5; n += 1) { one.show(true); one.show(false); }
  one.show(true);
  await one.pass(1);
  assert.equal(one.times().length, 1);
  assert.deepEqual(one.told, [], 'nothing new: no screen reads anything');

  // The customer's page: every 10 seconds, every 30 when nobody uses it, and one word when the number moved.
  let id = 4;
  one = open(false, () => ({ id }));
  await one.pass(25);
  assert.deepEqual([one.asks[0][1], one.times()], ['/api/changes', [0, 10, 20]]);
  await one.pass(160);
  assert.deepEqual(one.times().slice(-3), [120, 150, 180]);
  id = 5;
  await one.pass(30);
  assert.deepEqual(one.taken(), [['changed', { id: 5 }]]);

  // What is new: the answer, and each customer in it once.
  let answer = calm();
  one = open(true, () => answer);
  await one.pass(1);
  const line = (area, customer, own = false) => ({ area, customer, subject: 'x', own });
  answer = calm(9, [line('queue', 'c1'), line('other', 'c1'), line('tasks', null), line('queue', 'c2')]);
  await one.pass(5);
  assert.deepEqual(one.taken(), [['changed', answer], ['customer-changed', { id: 'c1', live: true }], ['customer-changed', { id: 'c2', live: true }]]);
  // A run went one step on: no line, but the column "Now" moves. The same step again is no news.
  answer = calm(9, [], [{ customer: 'c1', id: 'r', step: 'write', done: 1, total: 2, at: 'now' }]);
  await one.pass(10);
  assert.deepEqual(one.taken(), [['changed', answer]]);
  answer = { id: 99, all: true, changes: [], runs: [] };
  await one.pass(5);
  assert.deepEqual(one.taken(), [['changed', answer], ['customer-changed', { id: null, live: true, all: true }]]);
  // An own save is left out when it comes back, once. A second page of the same person did not save it, so it hears of it.
  const save = (customer) => one.win.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: customer } }));
  save('c1');
  answer = calm(100, [line('queue', 'c1', true), line('queue', 'c2', true)]);
  await one.pass(5);
  assert.deepEqual(one.taken().map(([, detail]) => detail.changes?.length ?? detail.id), [1, 'c2']);
  answer = calm(101, [line('queue', 'c1', true)]);
  await one.pass(5);
  assert.deepEqual(one.taken().map(([, detail]) => detail.changes?.length ?? detail.id), [1, 'c1']);
  // The line of an own save is here before the page has told of it: the save is still on its way, or the page reads the new list first. It is told as this page's own (dist/portal-shared.js, saves).
  const own = new Map(), held = one, ids = () => one.taken().filter(([name]) => name === 'customer-changed').map(([, { id, own: mine }]) => [id, mine || false]);
  one = open(true, () => answer, { own });
  answer = calm(100); await one.pass(1);
  own.set('c1', { going: 1, at: 0 }); answer = calm(101, [line('queue', 'c1', true), line('queue', 'c2', false)]); await one.pass(5);
  assert.deepEqual(ids(), [['c1', true], ['c2', false]]);
  // Answered at second 7: its line is in the answer after that. A line that comes later is one of another page of the same person.
  own.set('c1', { going: 0, at: 7 * SEC }); answer = calm(102, [line('queue', 'c1', true)]); await one.pass(5); assert.deepEqual(ids(), [['c1', true]]);
  answer = calm(103, [line('queue', 'c1', true)]); await one.pass(5); assert.deepEqual(ids(), [['c1', false]]);
  // A save whose address names no customer. And a colleague at the same customer in the same moment: that is news.
  own.set('', { going: 0, at: 17 * SEC }); answer = calm(104, [line('queue', 'c4', true)]); await one.pass(5); assert.deepEqual(ids(), [['c4', true]]);
  own.set('', { going: 0, at: 22 * SEC }); answer = calm(105, [line('queue', 'c4', true), line('queue', 'c4', false)]); await one.pass(5); assert.deepEqual(ids(), [['c4', false]]);
  one = held;
  // A colleague's change to the same customer is told, also right after an own save.
  save('c1');
  answer = calm(102, [line('queue', 'c1', false)]);
  await one.pass(5);
  assert.equal(one.taken().length, 2);
  // An own answer to a message: the list of messages has it, the customer's line is asked for.
  one.page.dispatchEvent(new CustomEvent('gh:inbox-changed', { detail: 'support' }));
  answer = calm(103, [line('messages', 'c1', true)]);
  await one.pass(5);
  assert.deepEqual(one.taken(), [['customer-changed', { id: 'c1', live: true }]]);

  // The connection is gone: fewer and fewer questions, at the most one every 5 minutes, and one at once when it is back.
  let broken = null;
  one = open(true, () => { if (broken) throw broken; return calm(); });
  await one.pass(1);
  one.times();
  broken = failed();
  await one.pass(3600);
  assert(one.asks.length <= 16, 'an hour without a connection: ' + one.asks.length + ' questions');
  one.times();
  broken = null;
  one.win.dispatchEvent(new Event('online'));
  await one.pass(1);
  assert.equal(one.times().length, 1);
  // A log-in that ended, and a newer release that is asked in another way: no more questions until somebody looks again, then one.
  for (const status of [401, 403, 404, 422]) {
    broken = failed(status);
    await one.pass(61);
    assert.equal(one.times().length, 1, String(status));
    await one.pass(3600);
    assert.equal(one.times().length, 0, String(status));
    one.show(false); one.show(true);
    await one.pass(120);
    assert.equal(one.times().length, 1, String(status));
    broken = null;
    one.show(false); one.show(true);
    await one.pass(1);
    assert.equal(one.times().length, 1);
  }
  // While a release goes out the server can be away for a moment (503) or busy (429): that waits like a lost connection.
  broken = failed(503);
  await one.pass(120);
  assert(one.times().length <= 4);
  assert.deepEqual(one.told, []);
  // A page that was opened behind another one asks when it is seen, and then its screens read again: they are older than the first number.
  one = open(true, () => calm(), { hidden: true });
  await one.pass(600);
  assert.deepEqual(one.times(), []);
  one.show(true);
  await one.pass(1);
  assert.deepEqual(one.told.map(([name, detail]) => [name, detail.all]), [['changed', true], ['customer-changed', true]]);
}
// ---------- The screens that listen ----------
// The Customers list, with the page of scripts/page-probe.mjs: which question goes out after which news, and when it waits.
{
  const { openPage } = await import('../scripts/page-probe.mjs');
  const row = (id, more = {}) => ({ id, email: id + '@example.com', name: id, behind: [], services: [{ service: 'application-support', label: 'Application Support', daysLeft: 90 }], pendingReview: 0, appliedTotal: 0,
    appliedThisWeek: 0, interviews: 0, offers: 0, weeklyGoal: 0, atsAverage: null, matchAverage: null, team: false, ...more });
  const customers = ['ann', 'ben', 'cat', 'dan', 'eve', 'fin', 'gus'].map((id) => row(id));
  const win = Object.assign(new EventTarget(), { scrollTo() {} });
  let down = false;
  const { now } = Date;
  let ahead = 0;
  Date.now = () => now() + ahead;
  const minute = (count = 1) => { ahead += count * 61000; };
  const page = await openPage({ html: ['customers'], modules: ['staff-customers.js'], extra: { window: win, addEventListener: win.addEventListener.bind(win), matchMedia: () => ({ matches: false }), innerHeight: 800,
    ResizeObserver: class { observe() {} }, sessionStorage: { getItem: () => null, setItem() {} }, localStorage: { getItem: (key) => (key === 'gh-customers-screen' ? '"cards"' : null), setItem() {} } }, // the cards: the dashboard is in check-customer-board.mjs
    fetch: async (path) => { const id = new URLSearchParams(path.split('?')[1]).get('customer');
      if (down) return Response.json({ error: 'no' }, { status: 500 });
      return Response.json({ customers: id ? customers.filter((item) => item.id === id) : customers, actions: [], totalAccounts: customers.length }); } });
  page.start();
  page.show('customers');
  const cards = () => page.document.querySelectorAll('.cd-card');
  await page.until(() => cards().length, 'the customers');
  const asked = () => page.requests.splice(0);
  asked();
  const hear = (id, live = true) => win.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id, live } }));
  // Nothing in the line changed: it is read, and the card stays the same one.
  const first = cards()[0];
  hear('ann');
  await page.settle();
  assert.deepEqual([asked(), cards()[0] === first], [['GET /api/staff/progress?customer=ann'], true]);
  // The number changed: only this customer is read, and the button that had the keyboard has it again.
  Object.assign(customers[1], { appliedTotal: 3 });
  page.document.querySelector('[data-customer="ben"] .cd-stat').focus();
  hear('ben');
  await page.until(() => page.button('Jobs applied (3)'), 'the new number');
  assert.deepEqual(asked(), ['GET /api/staff/progress?customer=ben']);
  const at = page.document.activeElement;
  assert.deepEqual([at.closest('.cd-card').dataset.customer, at.classList.contains('cd-stat')], ['ben', true]);
  // Under a finger nothing is drawn: it waits until the button is up again, and one question serves all the news about her.
  page.document.dispatchEvent(new Event('pointerdown'));
  for (let n = 0; n < 4; n += 1) hear('cat');
  await page.settle();
  assert.deepEqual(asked(), []);
  page.document.dispatchEvent(new Event('pointerup'));
  await new Promise((done) => setTimeout(done, 1100));
  assert.deepEqual(asked(), ['GET /api/staff/progress?customer=cat']);
  // An answer can take seconds: somebody opened a menu by the time it is there. It is not drawn under it, and it is drawn afterwards.
  minute();
  Object.assign(customers[2], { appliedTotal: 5 });
  hear('cat');
  page.document.body.classList.add('gh-menu-open');
  await page.settle();
  assert.deepEqual([asked(), page.button('Jobs applied (5)')], [['GET /api/staff/progress?customer=cat'], null]);
  page.document.body.classList.remove('gh-menu-open');
  await page.until(() => page.button('Jobs applied (5)'), 'the late answer');
  assert.deepEqual(asked(), [], 'and nothing is asked twice');
  // One line reads every role of that customer, and the engine writes a line for each role it works on: once a minute is enough.
  Object.assign(customers[2], { appliedTotal: 6 });
  for (let n = 0; n < 4; n += 1) { hear('cat'); win.dispatchEvent(new Event('gh:live')); await page.settle(); }
  assert.deepEqual(asked(), []);
  minute();
  win.dispatchEvent(new Event('gh:live'));
  await page.until(() => page.button('Jobs applied (6)'), 'the number a minute later');
  assert.deepEqual(asked(), ['GET /api/staff/progress?customer=cat']);
  minute();
  // Words that are marked, to copy them, wait as well: a minute, not for ever.
  const words = { type: 'Range', anchorNode: cards()[0] };
  globalThis.getSelection = () => words;
  page.document.dispatchEvent(new Event('selectionchange'));
  hear('cat');
  await page.settle();
  assert.deepEqual(asked(), []);
  words.type = 'Caret';
  await new Promise((done) => setTimeout(done, 1100));
  assert.deepEqual(asked(), ['GET /api/staff/progress?customer=cat']);
  // A question that fails is asked again a minute later: news is told only once.
  for (const [who, more] of [['ben', { appliedTotal: 8 }], [null, { appliedTotal: 9 }]]) {
    minute();
    Object.assign(customers[1], more);
    down = true;
    win.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: who, live: true, all: !who } }));
    await page.settle();
    down = false;
    assert.equal(Boolean(page.button('Jobs applied (' + more.appliedTotal + ')')), false);
    asked();
    minute();
    for (let n = 0; n < 3; n += 1) { win.dispatchEvent(new Event('gh:live')); await page.settle(); }
    assert.deepEqual([asked(), Boolean(page.button('Jobs applied (' + more.appliedTotal + ')'))], [['GET /api/staff/progress' + (who ? '?customer=' + who : '')], true]);
  }
  // News about many of them is one question for the whole list, and so is "too much to name".
  minute();
  page.document.body.classList.add('gh-menu-open');
  for (const { id } of customers) hear(id);
  page.document.body.classList.remove('gh-menu-open');
  await new Promise((done) => setTimeout(done, 1100));
  assert.deepEqual(asked(), ['GET /api/staff/progress']);
  win.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: null, live: true, all: true } }));
  await page.settle();
  assert.deepEqual(asked(), [], 'the whole list goes through every role of everybody: not twice in a minute');
  minute();
  win.dispatchEvent(new Event('gh:live'));
  await page.settle();
  assert.deepEqual(asked(), ['GET /api/staff/progress']);
  // Another tab is open: nothing is asked until somebody comes back to this one.
  page.show('');
  await page.settle();
  hear('dan');
  await page.settle();
  assert.deepEqual(asked(), []);
  page.show('customers');
  await page.until(() => page.requests.length, 'the question of the opened tab');
  assert.deepEqual(asked(), ['GET /api/staff/progress?customer=dan']);
  Date.now = now;
}
// Every tab with a list of its own listens. A list that nobody told about news stays as old as the moment it was opened.
{
  const read = async (name) => readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
  const listens = (await Promise.all(['staff-crm.js', 'staff-support.js', 'staff-inbox.js', 'staff-whatsapp.js', 'staff-mail-drafts.js', 'staff-mail.js', 'staff-tasks.js'].map(read)))
    .flatMap((text) => [...text.matchAll(/onNews\([\s\S]*?key: '([\w-]+)'/g)].map((match) => match[1]));
  assert.deepEqual(listens.sort(), ['all-in-one', 'employer-emails', 'leads', 'mail-drafts', 'support', 'tasks', 'website', 'whatsapp']);
  // Today, Pipeline and the older engine in Control: which areas make which answer old. The log lines are those that change the answer.
  const about = /const ABOUT = \{(.*?)\};/.exec(await read('staff-command.js'))[1];
  const areas = (name) => [...new RegExp('\\[' + name + '\\]: \\[([^\\]]*)\\]').exec(about)[1].matchAll(/'(\w+)'/g)].map((match) => match[1]);
  for (const [name, actions] of Object.entries({ OVERVIEW: ['Application updated', 'Support message sent', 'Weekly report sent'], PROGRESS: ['Match added', 'ApplyJet started', 'ApplyJet paused', 'ApplyJet daily cap set to 6', 'Set the weekly goal to 10'],
    FUNNEL: ['Fit check received', 'Lead status changed'], ENGINE: ['ApplyJet paused', 'Account opened', 'Data deletion requested', 'Email not sent: welcome', 'Jobs received from Scrape Studio: 3'] })) {
    for (const action of actions) assert(areas(name).includes(liveArea(action).area), name + ' is old after "' + action + '"');
  }
}
// The Tasks tab: a task of a colleague comes in by itself, a question that fails leaves the board, and the number in the menu follows too.
{
  const { openPage } = await import('../scripts/page-probe.mjs');
  const win = Object.assign(new EventTarget(), { scrollTo() {} });
  const task = (id) => ({ id, title: 'Task ' + id, status: 'todo', priority: 'normal', checklist: [], commentCount: 0, assignee: 'owner@example.com', dueOn: null });
  let [tasks, broken] = [[task('one')], false];
  const page = await openPage({ html: ['tasks'], modules: ['staff-tasks.js'], extra: { window: win, addEventListener: win.addEventListener.bind(win), matchMedia: () => ({ matches: false }) },
    fetch: async () => (broken ? Response.json({ error: 'no' }, { status: 500 }) : Response.json({ tasks, projects: [], team: [], me: 'owner@example.com', canManage: true, counts: { mine: tasks.length, overdue: 0 } })) });
  page.start();
  page.show('tasks');
  const has = (id) => page.document.querySelectorAll('.crm-card').some((card) => card.dataset.id === id);
  await page.until(() => has('one'), 'the first task');
  const hear = (area) => win.dispatchEvent(new CustomEvent('gh:changed', { detail: { id: 5, all: false, changes: [{ area, customer: null, subject: '', own: false }], runs: [] } }));
  await page.settle();
  page.requests.splice(0);
  hear('queue');
  await page.settle();
  assert.deepEqual(page.requests, []);
  tasks = [task('one'), task('two')];
  hear('tasks');
  await page.until(() => has('two'), 'the task of a colleague');
  const card = page.document.querySelectorAll('.crm-card')[0];
  broken = true;
  hear('tasks');
  await page.settle();
  assert.deepEqual([has('one'), has('two')], [true, true]);
  broken = false;
  hear('tasks');
  await page.settle();
  assert.equal(page.document.querySelectorAll('.crm-card')[0] === card, true, 'the same answer is not drawn again');
}

console.log('Live check passed: ' + expected.size + ' actions have an area, the team gets ids of what a role may open, a customer gets a number that moves only with their own page, and a page nobody looks at asks nothing.');
