import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fillApp, PEOPLE } from '../scripts/app-world.mjs';
import { SIZES } from '../scripts/app-look.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, iso, makeWorld, origin, worker } from '../scripts/data-world.mjs';

// An order of your own in the Rooms of the ApplyJet app (docs/APPLYJET-APP.md): a card is dragged to its place, in every room and for every customer, and the work goes by it. First the server, then a real
// Chrome with a mouse, the keys and a finger. PICTURES=<folder> keeps pictures. Nobody in it is real.
const ROOMS = '/api/staff/app/rooms', site = await makeWorld(['use']);
await fillApp(site, PEOPLE);
const { call, put, add, row, rows } = site;
const room = async (key, customer = '') => (await call(ROOMS + (customer && '?customer=' + customer))).rooms[key].cards, ids = async (key, customer) => (await room(key, customer)).filter((card) => card.kind !== 'now').map((card) => card.id); // what a computer has in hand always stands first
const save = (data, status = 200, who = 'owner') => call(ROOMS, { method: 'PUT', data, who }, status), own = (id) => row('SELECT own_order AS n FROM applydesk_queue WHERE match_id = ?', id).n;

// ---------- The server ----------
{
  for (const [who, code] of [['desk', 403], ['ada', 403], [null, 401]]) await save({ order: ['x'] }, code, who);
  for (const data of [{ order: [] }, { order: 'x' }, { order: [7] }, { order: Array(401).fill('x') }, { order: ['x'], best: ['x'] }, { best: [] }]) assert.match((await save(data, 422)).error, /Choose 1 to 400 cards|Send order or best/);
  assert.match((await save({ order: ['nobody-1'] }, 409)).error, /changed a moment ago/);
  const first = await ids('cv', 'conor'), others = await ids('cv', 'sunita'), { mark } = await call(ROOMS), last = first.at(-1);
  assert.ok(first.length > 3);
  await save({ order: [last] }, 200, 'admin');
  assert.deepEqual(await ids('cv', 'conor'), [last, ...first.slice(0, -1)], 'the last one goes first, and the rest stays as it was');
  assert.deepEqual(await ids('cv', 'sunita'), others, 'nobody else is touched');
  assert.equal((await call(ROOMS + '?mark=' + mark)).same, undefined, 'the other screens hear of it');
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet queue put in order' AND candidate_id = 'conor' AND actor_email = 'admin@example.com'").n, 1);
  // A second one before it: what had a place further down stays behind it.
  await save({ order: [first[1]] });
  assert.deepEqual((await ids('cv', 'conor')).slice(0, 2), [first[1], last]); assert.ok(own(last) > own(first[1]));
  // In the view of all, cards of two customers in one line.
  const both = [others[0], first[0]]; await save({ order: both }); assert.deepEqual((await ids('cv')).slice(0, 2), both);
  await save({ best: [first[0]] }); assert.deepEqual(await ids('cv', 'conor'), first, 'the best first again, also those that were not named'); assert.equal(own(others[0]), 1, 'of this customer alone');
  await save({ best: [others[0]] });

  // The door lets the first of this order through, not the best one.
  const low = first.filter((id) => (row('SELECT v.ats_score AS n FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.id = ?', id)?.n ?? 0) >= 85).at(-1), state = (id) => row('SELECT state FROM applydesk_queue WHERE match_id = ?', id).state;
  const of = (await call(ROOMS)).customers.find((one) => one.id === 'conor'), room_ = of.sent + of.line + 1;
  await save({ order: [low] }); await save({ customers: ['conor'], goal: room_, pass: 'auto' });
  assert.equal(state(low), 'ready-to-apply', 'first in the order, first to its form'); assert.equal(rows("SELECT 1 FROM applydesk_queue WHERE candidate_id = 'conor' AND state = 'ready-to-apply' AND decided_by LIKE 'applydesk@%'").length, 1);
  await save({ customers: ['conor'], pass: 'person' });

  // The computers hear of it: the forms in this order, and the roles whose CV comes next.
  const key = 'gha_' + 'o'.repeat(43); add('agent_keys', { name: 'pc-order', label: 'Order', scope: 'all', key_hash: createHash('sha256').update(key).digest('hex'), holder: 'owner@example.com', works: 'auto', created_by: 'owner@example.com', created_at: iso(-10) });
  const ask = async (path) => { site.count.calls = 0; const answer = await worker.fetch(new Request(origin + path, { headers: { authorization: 'Bearer ' + key, 'CF-Connecting-IP': '198.51.100.1' } }), site.env, { waitUntil() {} }); assert.equal(answer.status, 200, path); return answer.json(); };
  const forms = (await ask('/api/agent/window')).people.find((one) => one.id === 'conor')?.roles.map((one) => one.id) || [];
  assert.ok(forms.length > 1, 'forms in line: ' + forms); await save({ order: [forms.at(-1)] });
  assert.equal((await ask('/api/agent/window')).people.find((one) => one.id === 'conor').roles[0].id, forms.at(-1));

  // A job that is only suggested takes its place along when it comes on the list.
  const found = await room('found', 'conor'), jobs = found.filter((card) => card.job), chosen = jobs.at(-1);
  assert.ok(jobs.length > 1); await save({ order: [chosen.id, found[0].id] }); assert.deepEqual((await ids('found', 'conor')).slice(0, 2), [chosen.id, found[0].id]);
  await call('/api/staff/job-fits', { method: 'POST', data: { customer: 'conor', action: 'add', jobs: [chosen.job] } });
  const made = row("SELECT match_id AS id FROM job_fits WHERE candidate_id = 'conor' AND job_id = ?", chosen.job).id; assert.equal(own(made), 1); assert.equal((await ids('found', 'conor'))[0], made);
  await save({ best: [made] }); assert.equal(rows('SELECT 1 FROM applydesk_queue WHERE own_order IS NOT NULL AND match_id IN (SELECT id FROM matches WHERE review_cv_id IS NULL)').length, 0);
  put('UPDATE applydesk_queue SET own_order = NULL'); put('UPDATE job_fits SET own_order = NULL');
}
console.log('The order on the server: rights, one customer and all, the best first again, the door, the forms on a computer, a suggested job');

// ---------- A mouse, the keys, a finger ----------
const browser = await openBrowser('app-order', { worker, env: site.env, people: { owner: as('owner') } });
if (!browser) { console.log('Skipped the dragging in a browser: no Chrome on this computer.'); process.exit(0); }
const pictures = process.env.PICTURES;
if (pictures) await mkdir(pictures, { recursive: true });
async function open(size) {
  const [width, height, theme, phone] = SIZES[size], page = await browser.open('owner', '/staff/app', { width, height, theme, phone });
  await page.sees('.slot'); await page.quiet();
  const list = (key) => page.run(`[...document.querySelectorAll('[data-room=${key}] .slot[data-job]')].filter((one) => one.querySelector('.grip')).map((one) => one.dataset.job)`), card = (id) => `.slot[data-job="${id}"]`;
  const middle = (id) => page.run(`(() => { const at = document.querySelector(${JSON.stringify(card(id))}).getBoundingClientRect(); return at.top + at.height / 2; })()`), grip = (id) => page.run(`(() => { const at = document.querySelector(${JSON.stringify(card(id) + ' .grip')}).getBoundingClientRect(); return at.top + at.height / 2; })()`);
  const saved = async () => { await page.quiet(); await page.until("!document.querySelector('.lifted, .drop, .flies')", 'nothing is left of the dragging'); };
  const picture = async (name) => { if (pictures) await writeFile(`${pictures}/order-${name}-${size}.png`, Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  return Object.assign(page, { list, card, middle, grip, saved, picture });
}
const page = await open('computer');
{
  const before = await page.list('cv'), [one, two, three] = before; assert.ok(before.length > 3);
  // The third card by its words, above the first one. What is seen on the way: the card in the hand, its place, and a line where it would go.
  await page.drag(page.card(three) + ' .what b', undefined, 0, await page.middle(one) - await page.middle(three) - 30, async () => { assert.equal(await page.run("document.querySelectorAll('.lifted').length + document.querySelectorAll('.drop').length + document.querySelectorAll('.flies').length"), 3); await page.picture('on-the-way'); });
  await page.sees('#app-toast', 'They go to their forms in this order.'); await page.saved();
  assert.deepEqual((await page.list('cv')).slice(0, 3), [three, one, two]); assert.equal(own(three), 1); assert.equal(own(one), null, 'what nobody moved goes by the best'); assert.equal(await page.run("Boolean(document.querySelector('dialog[open]'))"), false, 'letting go opens nothing');
  await page.picture('done');
  await page.reload(); await page.sees('.slot'); await page.quiet(); assert.deepEqual((await page.list('cv')).slice(0, 3), [three, one, two], 'it is kept');
  // Escape on the way: nothing happens.
  const calls = site.count ? rows("SELECT 1 FROM staff_activity WHERE action LIKE 'ApplyJet queue%'").length : 0;
  await page.drag(page.card(two) + ' .what b', undefined, 0, -260, () => page.press('Escape')); await page.saved(); assert.deepEqual((await page.list('cv')).slice(0, 3), [three, one, two]); assert.equal(rows("SELECT 1 FROM staff_activity WHERE action LIKE 'ApplyJet queue%'").length, calls);
  // A press without moving is still a press: the name opens what happened so far.
  await page.click(page.card(one) + ' .job-name'); await page.sees('dialog[open]'); await page.press('Escape'); await page.gone('dialog[open]');
  // The keys on the handle.
  const key = async (id, name) => { await page.run(`document.querySelector(${JSON.stringify(page.card(id) + ' .grip')}).focus()`); await page.press(name); await page.saved(); };
  await key(three, 'ArrowDown'); assert.deepEqual((await page.list('cv')).slice(0, 3), [one, three, two]); assert.equal(await page.run('document.activeElement.className'), 'grip', 'the keyboard stays on it');
  await key(two, 'Home'); assert.deepEqual((await page.list('cv')).slice(0, 3), [two, one, three]); assert.deepEqual([two, one, three].map(own), [1, 2, 3]);
  await page.click('[data-room=cv] .room-end .btn', 'Best first'); await page.sees('#app-toast', 'The best stands first again.'); await page.saved(); assert.deepEqual(await page.list('cv'), before); assert.equal(rows('SELECT 1 FROM applydesk_queue WHERE own_order IS NOT NULL').length, 0);
  // Every room, and one customer alone. In "Sent" nothing waits, so nothing is moved there.
  for (const key_ of ['found', 'you']) { const list = await page.list(key_); assert.ok(list.length > 1, key_); await key(list[1], 'Home'); assert.deepEqual((await page.list(key_)).slice(0, 2), [list[1], list[0]], key_); }
  await page.click('[data-room=you] .room-end .btn', 'Longest wait first'); await page.sees('#app-toast', 'Who waits longest stands first again.'); await page.saved(); assert.equal(await page.run("document.querySelectorAll('[data-room=you] .placed').length"), 0);
  assert.equal(await page.run("document.querySelectorAll('[data-room=sent] .grip').length"), 0);
  await page.click('.goal[data-customer=conor] .open'); await page.quiet(); const mine = await page.list('found'); await key(mine.at(-1), 'Home'); assert.equal((await page.list('found'))[0], mine.at(-1)); assert.equal((await ids('found', 'conor')).filter((id) => mine.includes(id))[0], mine.at(-1));
  // What did not work is taken back, with the reason.
  browser.answer('owner', 'PUT /api/staff/app/rooms', 503, { error: 'The server is busy. Try again.' }); const now_ = await page.list('found'); await page.run(`document.querySelector(${JSON.stringify(page.card(now_[1]) + ' .grip')}).focus()`); await page.press('Home'); await page.sees('#app-toast', 'The server is busy.'); await page.saved(); assert.deepEqual(await page.list('found'), now_); browser.answer('owner', 'PUT /api/staff/app/rooms');
  // By voice it is the same handle: the words are in check-app-voice.mjs.
  await page.close();
}
put('UPDATE applydesk_queue SET own_order = NULL');
const phone = await open('phone');
{
  await phone.click('.room-tabs button', 'CVs'); await phone.quiet(); const [one, two] = await phone.list('cv');
  await phone.drag(phone.card(two) + ' .what b', undefined, 0, -120); await phone.saved(); assert.equal(own(two), null, 'a finger on a card scrolls');
  await phone.run("document.querySelector('.rooms').scrollTop = 0; 1"); await phone.quiet();
  await phone.drag(phone.card(two) + ' .grip', undefined, 0, await phone.middle(one) - await phone.grip(two) - 30, () => phone.picture('on-the-way')); await phone.sees('#app-toast', 'They go to their forms in this order.'); await phone.saved();
  assert.deepEqual((await phone.list('cv')).slice(0, 2), [two, one]); assert.equal(own(two), 1); await phone.picture('done'); await phone.close();
}
await browser.close();
console.log('Dragging: a mouse, Escape, the keys, every room, one customer, the best first again, a refusal taken back, and a finger on a phone');
