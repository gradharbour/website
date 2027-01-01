import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { as, iso, makeWorld, origin, worker } from '../scripts/data-world.mjs';

// Wishes (app-wishes.mjs, "Wishes" in docs/APPLYJET-APP.md): somebody says on the website what shall become of a text, and a computer of the team answers. The page's own way (dist/staff-app-web.js)
// goes to the real server here, and a stand-in for a computer answers it. What a real computer does with a wish: applyjet/tests/test_gradharbour_wishes.py. Nobody in it is real.

const sha = (text) => createHash('sha256').update(text).digest('hex');
let made = 0, ip = 0;
function computer({ add }, name, more = {}) {
  const key = 'gha_' + String(++made).padStart(43, 'k');
  add('agent_keys', { name, key_hash: sha(key), created_by: 'owner@example.com', created_at: iso(-3), last_seen_at: iso(), holder: 'owner@example.com', label: 'PC of ' + name, system: 'Windows', ...more });
  return key;
}
async function send({ env, count }, path, headers, { method = 'GET', data } = {}) {
  count.calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), ...(data === undefined ? {} : { 'content-type': 'application/json' }) }, body: data === undefined ? undefined : JSON.stringify(data) }), env, { waitUntil() {} });
  const text = await response.text();
  assert.ok(count.calls <= 50, `${method} ${path} asks the database ${count.calls} times`);
  return { status: response.status, text, read: /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text, calls: count.calls };
}
const agent = (world, key, path, more) => send(world, '/api/agent/' + path, { authorization: 'Bearer ' + key }, more);
const desk = (world, who, rest, more) => send(world, '/api/staff/' + rest, { origin, ...(who ? as(who) : {}) }, more);
const good = (answer, status = 200) => (assert.equal(answer.status, status, answer.text.slice(0, 400)), answer.read);
const says = (answer, status, text) => assert.deepEqual([answer.status, answer.read.error], [status, text], answer.text.slice(0, 300));

// The page's own function, with its own way to the server. between: what happens before a question of the page, for example no connection.
const page = await readFile(new URL('../dist/staff-app-web.js', import.meta.url), 'utf8');
const [, way] = page.replaceAll('\r\n', '\n').match(/\n(const pause = [\s\S]*?\nasync function wish\([\s\S]*?\n}\n)/);
const host = (world, who, between = () => {}) => new Function('api', way + 'return wish;')(async (method, path, data) => {
  between(method, path);
  const { status, read } = await desk(world, who, path, { method, data });
  if (status !== 200) throw Object.assign(new Error(read.error), { status });
  return read;
});
const ask = (data, who = 'owner') => desk(world, who, 'app/wish', { method: 'POST', data }), asked = async (data, who) => good(await ask(data, who)).id;
const look = (id, who = 'owner', wait = 0) => desk(world, who, `app/wish/${id}?wait=${wait}`);
const next = async (key, wait = 0) => good(await agent(world, key, 'wishes/next?wait=' + wait)).wish;
const answer = (key, id, data) => agent(world, key, 'wishes/' + id, { method: 'POST', data });

const NEW = { state: 'done', text: 'Tester, 40 forms a week.', doubts: ['40'], by: 'Claude' };
const TEXT = { what: 'text', customer: 'ada', kind: 'cv', name: 'Summary', text: 'Tester who tested 40 forms a week.', wish: 'make it shorter', most: 600 };
const WORLD = { page: 'Today', shown: 'Ada is open', fields: ['Subject', 'Summary'], customers: [{ id: 'ada', name: 'Ada', on: true, goal: 5, sent: 0 }, { id: 'ben', name: 'Ben', on: false }],
  acts: [{ act: 'goal', what: 'sets the goal of a day', needs: ['customer', 'number'] }, { act: 'change', what: 'changes a field', needs: 'field, wish' }, { act: 'today', what: 'shows today' },
    ...['submitAll', 'sendMails', 'delete', 'removeAll', 'sign_in', 'log-in', 'captcha', 'human', 'passwords', 'bad act'].map((act) => ({ act, what: 'x' }))] };
const DO = { what: 'do', wish: 'give everybody with nothing sent today a goal of ten', world: WORLD };
const NOBODY = 'No computer of the team is on. Open ApplyJet on a computer and try again.', OVER = 'This wish is over. Say it again.', LATE = 'No computer answered in time. Try again in a moment.';
const world = await makeWorld(['use']), { add, put, row, rows } = world;
const waits = () => row('SELECT COUNT(*) AS n FROM app_wishes').n, ago = (seconds) => iso(-seconds / 86400), older = (seconds) => put('UPDATE app_wishes SET asked_at = ?', ago(seconds)), none = () => put('DELETE FROM app_wishes');
put('UPDATE agent_keys SET last_seen_at = ?', iso(-1));
const lines = () => row('SELECT COUNT(*) AS n FROM staff_activity').n, before = lines();

// ---------- Who may, and what is no wish ----------
for (const [who, status] of [['admin', 200], ['desk', 403], ['ada', 403], [null, 401]]) assert.equal((await ask(TEXT, who)).status, status, String(who));
for (const [data, why] of [
  [{ ...TEXT, wish: ' ' }, 'Say what shall change.'], [{ ...TEXT, wish: 7 }, 'Send wish as text.'], [{ ...TEXT, wish: 'x'.repeat(501) }, 'The wish is too long: 500 characters at most.'],
  [{ ...TEXT, text: 'x'.repeat(8001) }, 'The text is too long: 8,000 characters at most.'], [{ ...TEXT, text: null }, 'Send text as text.'], [{ ...TEXT, kind: 'cvs' }, 'Send kind as cv, letter, email, linkedin, note, facts, answer.'],
  [{ ...TEXT, most: 0 }, 'Send most as a whole number.'], [{ ...TEXT, customer: '' }, 'Customer is required.'], [{ ...TEXT, what: 'other' }, 'Send what as text or do, and with do the world.'], [{ ...DO, world: null }, 'Send what as text or do, and with do the world.'],
  [{ ...DO, world: { ...WORLD, acts: WORLD.acts.slice(3) } }, 'Send the acts that this page knows.'],
  [{ ...DO, world: { ...WORLD, customers: Array.from({ length: 200 }, (_, n) => ({ id: 'c' + n, name: 'x'.repeat(300), note: 'y'.repeat(150) })) } }, 'That is too much for one wish. Choose fewer customers and try again.'],
]) says(await ask(data), 422, why);
says(await ask({ ...TEXT, customer: 'nobody' }), 404, 'This customer was not found.');

// ---------- Nobody there ----------
const nobody = async (why) => { assert.deepEqual(await host(world, 'owner')(TEXT), { state: 'no', why: NOBODY }, why); assert.equal(waits(), 0, 'nothing is kept when nobody can answer'); };
await nobody('every computer is off');
const one = computer(world, 'pc-one', { works: 'paused' });
await nobody('paused');
put("UPDATE agent_keys SET works = 'auto', problem_json = ? WHERE name = 'pc-one'", JSON.stringify({ code: 'claude-signed-out', at: iso() }));
await nobody('its AI can not write');
put("UPDATE agent_keys SET problem_json = NULL WHERE name = 'pc-one'");
computer(world, 'cloud', { holder: null, label: null, system: null });
assert.deepEqual(await host(world, 'owner')({ what: 'ready', customer: 'ada' }), { state: 'done' }, 'the page may say it anywhere. Here it asks nobody');

// ---------- The whole way ----------
{
  const said = host(world, 'owner')(TEXT), wish = await next(one, 5);
  assert.deepEqual({ ...wish.ask, matchId: undefined }, { ...TEXT, matchId: undefined });
  assert.equal(wish.papers.gpt, false);
  assert.ok(wish.seconds > 55 && wish.seconds <= 60, 'so long somebody waits: ' + wish.seconds);
  assert.equal(await next(one), null, 'nobody gets it twice');
  assert.equal(good(await desk(world, 'owner', 'app/pulse')).wishes, 0, 'and none waits for a computer');
  good(await answer(one, wish.id, { said: NEW }));
  assert.deepEqual(await said, NEW);
  assert.equal(waits(), 0, 'read, and gone');
  says(await look(wish.id), 404, OVER);
}
// While the AI thinks the page asks again. No connection for a moment is no end, and a "no" that it understands is one.
{
  let gone = 2;
  const said = host(world, 'owner', (method) => { if (method === 'GET' && gone && gone--) throw new Error('No connection. Is this device online?'); })(TEXT), wish = await next(one, 5);
  await new Promise((resolve) => { setTimeout(resolve, 1700); });
  good(await answer(one, wish.id, { said: NEW }));
  assert.deepEqual([await said, gone], [NEW, 0]);
  assert.deepEqual(await host(world, 'owner', () => { throw new Error('No connection. Is this device online?'); })(TEXT), { state: 'no', why: 'No connection. Is this device online?' });
  assert.deepEqual(await host(world, 'owner')({ ...TEXT, wish: '' }), { state: 'no', why: 'Say what shall change.' });
}
// The text goes as soon as the answer is there, and nobody else reads the answer.
{
  const id = await asked(TEXT), wish = await next(one);
  assert.equal(wish.id, id);
  good(await answer(one, id, { said: NEW }));
  assert.equal(row('SELECT ask_json FROM app_wishes').ask_json, '{}');
  says(await look(id, 'admin'), 404, OVER);
  says(await answer(one, id, { said: NEW }), 409, 'Nobody waits for this wish any more.');
  assert.deepEqual(good(await look(id)), NEW);
  says(await look('x'), 404, 'This page was not found.');
}

// ---------- What the small question says ----------
{
  const pulse = async () => { const { read, calls } = await desk(world, 'owner', 'app/pulse?since=0'); return [read.wishes, calls]; }, quiet = await pulse();
  await asked(TEXT);
  assert.deepEqual([quiet[0], await pulse()], [0, [1, quiet[1]]], 'the number of wishes costs no question of its own');
  older(61);
  assert.equal((await pulse())[0], 0, 'nobody waits for it any more');
  none();
}

// ---------- Which computer ----------
const two = computer(world, 'pc-two', { holder: 'admin@example.com' });
{
  await asked(TEXT);
  assert.equal((await Promise.all([next(one, 1), next(two, 1)])).filter(Boolean).length, 1, 'only one computer gets a wish');
  none();
  // A computer that is paused gets none, and no question of it stays open. A key that is no computer of a teammate gets none at all.
  await asked(TEXT);
  put("UPDATE agent_keys SET works = 'paused' WHERE name = 'pc-two'");
  const began = Date.now();
  assert.deepEqual([await next(two, 24), Date.now() - began < 1500], [null, true]);
  put("UPDATE agent_keys SET works = 'auto' WHERE name = 'pc-two'");
  const cloud = 'gha_' + String(made - 1).padStart(43, 'k');
  for (const path of ['wishes/next?wait=0', 'wishes/papers?customer=ada']) says(await agent(world, cloud, path), 403, 'Only the computer of a teammate takes wishes.');
  // The customer is kept for another computer: that one gets it, as long as it is on.
  put("UPDATE applydesk_autopilot SET computer = 'pc-two' WHERE candidate_id = 'ada'");
  assert.equal(await next(one), null);
  put("UPDATE agent_keys SET last_seen_at = ? WHERE name = 'pc-two'", iso(-1));
  assert.ok(await next(one));
  put("UPDATE agent_keys SET last_seen_at = ? WHERE name = 'pc-two'", iso());
  put("UPDATE applydesk_autopilot SET computer = NULL WHERE candidate_id = 'ada'");
  none();
}
// One whose AI can not write gives it back: the other one tries. When there is no other one, the person hears why.
{
  const id = await asked(TEXT);
  assert.equal((await next(one)).id, id);
  says(await answer(two, id, { back: 'x' }), 409, 'Nobody waits for this wish any more.');
  good(await answer(one, id, { back: 'Nobody is logged in to Claude on this computer.' }));
  assert.deepEqual([good(await look(id)), await next(one), (await next(two)).id], [{ state: 'waits' }, null, id]);
  good(await answer(two, id, { back: 'Claude’s limit is reached.' }));
  assert.deepEqual([good(await look(id)), waits()], [{ state: 'no', why: 'Claude’s limit is reached.' }, 0]);
}

// ---------- A minute, and no longer ----------
{
  const id = await asked(TEXT);
  older(40);
  assert.ok(Math.abs((await next(one)).seconds - 20) <= 1);
  put('UPDATE app_wishes SET taken_by = NULL');
  older(58);
  assert.equal((await next(one)).seconds, 5, 'never less than an AI needs');
  put('UPDATE app_wishes SET taken_by = NULL');
  older(61);
  assert.equal(await next(one), null);
  assert.deepEqual([good(await look(id)), waits()], [{ state: 'no', why: LATE }, 0]);
  // One that nobody came back for goes with the next wish.
  await asked(TEXT);
  older(301);
  await asked(TEXT);
  assert.equal(waits(), 1);
  none();
}
// The clock runs ahead here, so nobody waits for it: a computer's question stays open for 24 seconds, however long it asks for, and the page hears after a minute that nobody answered.
{
  const real = [globalThis.Date, globalThis.setTimeout], [Clock, later] = real;
  let ahead = 0;
  globalThis.Date = class extends Clock { constructor(...when) { super(...(when.length ? when : [Clock.now() + ahead])); } static now() { return Clock.now() + ahead; } };
  globalThis.setTimeout = (work, ms, ...rest) => later(() => { ahead += ms; work(...rest); }, 0);
  try {
    put('UPDATE agent_keys SET last_seen_at = ?', new Date().toISOString());
    const { calls, read } = await agent(world, one, 'wishes/next?wait=999');
    assert.deepEqual([read.wish, ahead >= 22000 && ahead <= 24000, calls <= 16], [null, true, true], `${ahead} ms, ${calls} questions to the database`);
    const began = Date.now(), said = await host(world, 'owner')(TEXT);
    assert.deepEqual([said, Date.now() - began < 65000, waits()], [{ state: 'no', why: LATE }, true, 0]);
  } finally { [globalThis.Date, globalThis.setTimeout] = real; }
  put('UPDATE agent_keys SET last_seen_at = ?', iso());
}
// One person has five that wait, and no more: a page that asks again and again is no reason to ask every computer.
{
  for (let n = 0; n < 5; n++) await asked(TEXT);
  assert.deepEqual(good(await ask(TEXT)), { state: 'no', why: 'Your last 5 wishes still wait for an answer. Try again in a moment.' });
  assert.ok(await asked(TEXT, 'admin'));
  none();
}

// ---------- What the AI may write from ----------
add('matches', { id: 'ben-m1', candidate_id: 'ben', company: 'Quay', role: 'Clerk', location: 'Dublin', url: 'https://jobs.example.net/ben/1', notes: '', decision: 'approved', created_at: iso(-5), decided_at: iso(-5) });
for (const [id, body] of [['ada-m1', 'We look for a tester. ' + 'x'.repeat(30000)], ['ben-m1', 'We look for a clerk.']]) add('role_adverts', { match_id: id, body, agent: 'pc-one', read_at: iso() });
{
  const papers = async (data) => { await asked(data); const { papers: got } = await next(one); none(); return got; }, gpt = (...ids) => put("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('applydesk', ?1, 'owner@example.com', ?2) ON CONFLICT(key) DO UPDATE SET value = ?1", JSON.stringify({ gptFor: ids }), iso());
  assert.deepEqual(await papers(TEXT), { name: 'Ada Customer', facts: '', role: '', company: '', advert: '', gpt: false });
  add('customer_facts', { candidate_id: 'ada', draft_text: '- Not yet confirmed', confirmed_text: '- Tested forms', confirmed_by: 'owner@example.com', confirmed_at: iso(), updated_at: iso() });
  gpt('ada');
  const got = await papers({ ...TEXT, matchId: 'ada-m1' });
  assert.deepEqual({ ...got, advert: got.advert.length }, { name: 'Ada Customer', facts: '- Tested forms', role: 'Data Analyst 1', company: 'Harbour 1', advert: 20000, gpt: true });
  assert.deepEqual(await papers({ ...TEXT, matchId: 'ben-m1' }), { name: 'Ada Customer', facts: '- Tested forms', role: '', company: '', advert: '', gpt: true }, 'never the role of somebody else');
  assert.deepEqual(good(await agent(world, two, 'wishes/papers?customer=ada&role=ada-m1')), got, 'the app on a computer asks for the same');
  says(await agent(world, two, 'wishes/papers?customer=nobody'), 404, 'This customer was not found.');
  // A sentence about several customers goes to ChatGPT only when an owner allowed it for each of them.
  assert.deepEqual(await papers(DO), { gpt: false });
  assert.deepEqual(await papers({ ...DO, world: { ...WORLD, customers: WORLD.customers.slice(0, 1) } }), { gpt: true });
  gpt('ada', 'ben');
  assert.deepEqual(await papers(DO), { gpt: true });
}

// ---------- Only what the page offers comes back ----------
{
  await asked({ ...DO, world: { ...WORLD, customers: [...WORLD.customers, { name: 'nobody' }, 'x'], secret: 'x', page: 'To\nday' } });
  const wish = await next(one), { customers, acts, ...rest } = wish.ask.world;
  assert.deepEqual([rest, customers, acts], [{ page: 'To day', shown: 'Ada is open', fields: ['Subject', 'Summary'] }, WORLD.customers,
    [{ act: 'goal', what: 'sets the goal of a day', needs: ['customer', 'number'] }, { act: 'change', what: 'changes a field', needs: ['field', 'wish'] }, { act: 'today', what: 'shows today', needs: [] }]], 'no act that submits, sends, deletes, signs in or shows a password');
  none();
  const done = async (said) => { const id = await asked(DO); await next(one); good(await answer(one, id, { said: { state: 'done', say: 'Ada gets\nten.', by: 'ChatGPT', ...said } })); return good(await look(id)); };
  const ten = { act: 'goal', customer: 'ada', number: 10 }, no = { state: 'no', why: 'That is nothing this page can do. Say it in other words.' };
  assert.deepEqual(await done({ acts: [{ ...ten, why: 'x' }, { act: 'change', field: 'Subject', wish: 'friendlier', number: 3 }, { act: 'today' }] }),
    { state: 'done', acts: [ten, { act: 'change', field: 'Subject', wish: 'friendlier' }, { act: 'today' }], say: 'Ada gets ten.', by: 'ChatGPT' }, 'each with what it needs and nothing else');
  assert.equal((await done({ acts: Array(12).fill(ten) })).acts.length, 12);
  for (const acts of [Array(13).fill(ten), [], 'goal', [null], [ten, { act: 'delete' }], [{ act: 'submitAll' }], [{ ...ten, customer: 'conor' }], [{ ...ten, number: '10' }], [{ ...ten, number: 1.5 }], [{ act: 'goal', customer: 'ada' }], [{ act: 'change', field: 'Name', wish: 'x' }],
    [{ act: 'change', field: 'Subject', wish: 'x'.repeat(501) }]]) assert.deepEqual(await done({ acts }), no, JSON.stringify(acts).slice(0, 80));
}
// The same for a text: never longer than it may be, and from one of the two that we know.
{
  const id = await asked(TEXT);
  await next(one);
  for (const [said, why] of [[undefined, 'Send said as { state, ... }.'], [{ ...NEW, state: 'saved' }, 'Send said as { state, ... }.'], [{ ...NEW, by: 'Someone' }, 'Send by as Claude or ChatGPT.'], [{ ...NEW, text: ' ' }, 'Send the new text.'],
    [{ ...NEW, text: 'x'.repeat(601) }, 'The text is too long: 600 characters at most.']]) says(await answer(one, id, { said }), 422, why);
  good(await answer(one, id, { said: { ...NEW, doubts: ['a\nb', '', 7, ...Array(30).fill('x')], more: 'x' } }));
  const { doubts, ...rest } = good(await look(id));
  assert.deepEqual([rest, doubts.slice(0, 2), doubts.length], [{ state: 'done', text: NEW.text, by: 'Claude' }, ['a b', 'x'], 18]);
}

// ---------- A customer who went or stopped us ----------
{
  const id = await asked(TEXT);
  put("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'ada'");
  assert.equal(await next(one), null);
  assert.deepEqual(good(await look(id)), { state: 'no', why: 'This customer stopped our work for them.' }, 'within the second in which it waited');
  says(await ask(TEXT), 409, 'This customer stopped our work for them.');
  add('service_deletion_requests', { candidate_id: 'ada', requested_at: iso() });
  const why = 'This customer asked for their data to be deleted. Nothing more is done for them.';
  says(await ask(TEXT), 409, why);
  says(await agent(world, one, 'wishes/papers?customer=ada'), 409, why);
  assert.equal(waits(), 0);
}
assert.deepEqual([lines(), rows("SELECT action FROM staff_activity WHERE action LIKE '%wish%'")], [before, []], 'a wish changes nothing, so the activity log has no line of it, and no text');
console.log('Wishes: who may, what is refused, which computer, a minute at most, what the AI may read, what may come back, and nothing stays');
