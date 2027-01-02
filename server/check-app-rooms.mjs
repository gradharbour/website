// The rooms of the ApplyJet app (server/app-rooms.mjs, dist/staff-app-rooms.js), with made-up customers (scripts/app-world.mjs), first without a browser:
//   1. every card stands with its own customer, role and CV, also where two customers have the same employer and the same job; the numbers are right; few reads
//   2. the door "85+ goes to the form": only CVs of 85 or more on ATS Hound, the best first, exactly up to the goal of the day, also with two calls at the same moment
//   3. who may use it, wrong requests, and a role whose form is filled in again
// and then in a real browser: every button of the page is pressed, and what it does is looked up in the database.
//   node server/build.mjs && node --no-warnings --import ./scripts/d1-limits.mjs server/check-app-rooms.mjs       (PICTURES=<folder> keeps what the page looks like)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { as, makeWorld, worker, origin, iso, day } from '../scripts/data-world.mjs';
import { MEASURE } from '../scripts/app-look.mjs';
import { fillApp, PEOPLE } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { faultsOf } from '../scripts/page-faults.mjs';

const ROOMS = '/api/staff/app/rooms', names = ['found', 'cv', 'apply', 'you', 'sent'];
const said = (text) => console.log('  ' + text), sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const applying = { services: ['application-support'], running: 1, cap: 12, facts: 'confirmed' };
// The made-up customers, and one thing more: an advert that no program can read stops a role before it has a CV (Sunita's).
async function fill(site, people) {
  await fillApp(site, people);
  for (const { id } of site.rows("SELECT match_id AS id FROM applydesk_queue WHERE reason = 'unreadable'")) for (const change of ["UPDATE applydesk_queue SET state = 'ready-to-decide', decided_at = NULL WHERE match_id = ?", "UPDATE matches SET decision = 'pending', decided_at = NULL, review_cv_id = NULL WHERE id = ?",
    'DELETE FROM application_cv_versions WHERE match_id = ?', 'DELETE FROM role_adverts WHERE match_id = ?']) site.put(change, id);
}
// A computer of the team gives a sign of life. Each call to the server comes from an address of its own, as in scripts/data-world.mjs.
let computers = 0;
const computer = (site, works = 'auto') => {
  const key = 'gha_' + String(computers += 1).padStart(43, 'x');
  site.add('agent_keys', { name: 'pc-' + computers, label: 'Computer ' + computers, scope: 'all', key_hash: createHash('sha256').update(key).digest('hex'), holder: 'owner@example.com', works, created_by: 'owner@example.com', created_at: iso(-10) });
  const ask = async (path, data) => {
    site.count.calls = 0;
    const answer = await worker.fetch(new Request(origin + path, { method: data ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.' + computers }, body: data && JSON.stringify(data) }), site.env, { waitUntil() {} });
    assert.equal(answer.status, 200, path + ': ' + (await answer.clone().text()).slice(0, 300));
    return answer.json();
  };
  return { ask, beat: () => ask('/api/agent/beat', { schema: 'gradharbour.applyjet.beat.v1', app: 'v1', take: 0 }) };
};
const passed = (site, customer) => site.rows("SELECT match_id AS id FROM applydesk_queue WHERE candidate_id = ? AND state = 'ready-to-apply' AND decided_by = 'applydesk@system' ORDER BY match_id", customer).map(({ id }) => id);
const scoresOf = (site, ids) => ids.map((id) => site.row('SELECT v.ats_score AS score FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.id = ?', id).score).sort((a, b) => b - a);

// ---------- 1. What the rooms say ----------
{
  const site = await makeWorld(['use']), { call, count, put, add, row } = site;
  const many = Array.from({ length: 20 }, (_, n) => 98 - n % 14);
  await fill(site, [...PEOPLE, { ...applying, id: 'rita', name: 'Rita Many', goal: 5, decide: many }, { ...applying, id: 'gone', name: 'Gone Away', goal: 5, decide: [90], found: 1 }, { ...applying, id: 'over', name: 'Over Now', goal: 5, decide: [90], sent: [1] },
    { ...applying, id: 'mixed', name: 'Mixed Up', goal: 5, decide: [95], sent: [1] }]);
  add('service_deletion_requests', { candidate_id: 'gone', requested_at: iso(-1), how: 'team', goes_on: day(26), by_email: 'owner@example.com' });
  put('UPDATE customer_services SET expires_on = ? WHERE candidate_id = ?', day(-1), 'over');
  // A role and an application of this customer point at the CV of somebody else. It may never happen, and if it does, nobody sees it here.
  const other = row("SELECT id FROM application_cv_versions WHERE candidate_id = 'conor' LIMIT 1").id, own = row("SELECT id, review_cv_id AS cv FROM matches WHERE candidate_id = 'mixed' AND decision = 'pending'");
  put('UPDATE matches SET review_cv_id = ? WHERE id = ?', other, own.id);
  put("UPDATE applications SET cv_version_id = ? WHERE match_id IN (SELECT id FROM matches WHERE candidate_id = 'mixed')", other);

  const data = await call(ROOMS), reads = count.calls, cards = names.flatMap((room) => data.rooms[room].cards.map((card) => ({ ...card, room })));
  assert.ok(reads <= 4, 'the rooms take ' + reads + ' database calls');
  assert.deepEqual([data.day, data.floor, data.customer, names.every((room) => Array.isArray(data.rooms[room].cards))], [new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Dublin' }), 85, null, true]);

  // Each card against the rows of the database: whose role it is, whose CV, whose form, whose suggestion.
  const looked = (card) => {
    const text = card.room + ' ' + card.id + ' of ' + card.customer;
    if (card.job) {
      const job = row('SELECT f.candidate_id AS customer, f.score AS fit, j.title AS role, j.company FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = ? AND f.job_id = ?', card.customer, card.job);
      return assert.deepEqual([card.id, card.role, card.company, card.fit], ['job:' + card.job + ':' + card.customer, job.role, job.company, job.fit], text);
    }
    const role = row('SELECT candidate_id AS customer, company, role, location AS place FROM matches WHERE id = ?', card.id);
    assert.deepEqual([card.customer, card.company, card.role, card.place], [role.customer, role.company, role.role, role.place], text);
    if (card.cv) assert.deepEqual({ customer: card.customer, id: card.id, score: card.score }, row('SELECT candidate_id AS customer, match_id AS id, ats_score AS score FROM application_cv_versions WHERE id = ?', card.cv), text + ': its CV');
    else assert.equal(card.score ?? null, null, text + ' has no CV and a score');
    if (card.form) assert.deepEqual({ customer: card.customer, id: card.id }, row('SELECT candidate_id AS customer, match_id AS id FROM window_forms WHERE id = ?', card.form.form), text + ': its form');
  };
  cards.forEach(looked);
  assert.equal(new Set(cards.map((card) => card.id)).size, cards.length, 'no role stands in two places');
  assert.ok(!/@/.test(JSON.stringify(data.rooms)), 'no email address on a card');
  const alike = Map.groupBy(cards.filter((card) => !card.job), (card) => card.company + ', ' + card.role);
  assert.ok([...alike.values()].filter((list) => new Set(list.map((card) => card.customer)).size > 1).length >= 5, 'the test has customers with the same employer and the same job');
  said(`${cards.length} cards of ${data.customers.length} customers, each with its own role and CV; ${reads} database calls`);

  // The numbers, by what each customer was given.
  const expected = (one) => {
    const now = one.work && one.next ? 1 : 0, waits = (one.forms || []).filter((state) => ['ask', 'you', 'ready', 'stop'].includes(state)).length;
    return { found: (one.next || 0) - now + Math.min(5, one.found || 0), cv: (one.decide || []).length + (one.low || []).length + now, apply: (one.fill || 0) - waits, you: (one.person ? 1 : 0) + waits, sent: one.sent?.[0] || 0 };
  };
  const plan = new Map(PEOPLE.filter((one) => one.services.includes('application-support')).map((one) => [one.id, expected(one)]));
  plan.set('rita', { found: 0, cv: 20, apply: 0, you: 0, sent: 0 }).set('mixed', { found: 1, cv: 0, apply: 0, you: 0, sent: 1 }).set('ada', { found: 1, cv: 1, apply: 0, you: 0, sent: 0 });
  assert.deepEqual(data.customers.map((one) => one.id).sort(), [...plan.keys()].sort(), 'only who has a live service that covers applying, and nobody who asked to be deleted');
  for (const room of names) assert.equal(data.rooms[room].count, [...plan.values()].reduce((sum, one) => sum + one[room], 0), 'the number of ' + room);
  for (const room of names) for (const [id, mine] of Map.groupBy(data.rooms[room].cards, (card) => card.customer)) assert.equal(mine.length, Math.min(8, plan.get(id)[room]), room + ': ' + id + ' has a few cards in the view of all');
  const of = (id) => data.customers.find((one) => one.id === id);
  assert.deepEqual([of('conor').goal, of('conor').sent, of('conor').pass, of('conor').real, of('conor').line], [10, 3, 'auto', true, 2]);
  assert.deepEqual([of('sean').goal, of('sean').sent, of('sean').pass, of('sean').line, of('rita').pass, of('rita').real], [5, 1, 'person', 2, 'person', false], 'by itself the door is closed, and so are the real forms');
  assert.deepEqual([of('liam').on, of('liam').paused, of('aoife').on, of('aoife').paused, of('maria').facts, of('liam').facts], [false, day(5), false, null, 'check', 'none']);

  // A role that waited longer than the days of its customer is counted and stands in no room, until somebody asks for its CV or chooses more days.
  assert.deepEqual([of('ada').old, of('ada').days, of('conor').old], [1, 7, 0]);

  // One customer alone: all of theirs, and nothing of anybody else.
  for (const id of ['rita', 'conor', 'sunita', 'mixed', 'ada']) {
    const one = await call(ROOMS + '?customer=' + id), all = names.flatMap((room) => one.rooms[room].cards.map((card) => ({ ...card, room })));
    assert.ok(count.calls <= 4, count.calls + ' database calls for one customer');
    assert.equal(one.customer, id);
    assert.ok(all.length && all.every((card) => card.customer === id), 'only cards of ' + id);
    all.forEach(looked);
    assert.deepEqual(Object.fromEntries(names.map((room) => [room, [one.rooms[room].count, one.rooms[room].cards.length]])), Object.fromEntries(names.map((room) => [room, [plan.get(id)[room], plan.get(id)[room]]])), 'all of ' + id);
    assert.deepEqual(one.customers.map((row_) => [row_.id, row_.line, row_.sent]), data.customers.map((row_) => [row_.id, row_.line, row_.sent]), 'the numbers of the others stay right');
  }
  const nobody = await call(ROOMS + '?customer=over');
  assert.equal(names.reduce((sum, room) => sum + nobody.rooms[room].count, 0), 0, 'a customer whose service ended has no cards');

  // What a card says about its state.
  const card = (id) => cards.find((one) => one.id === id), role = (customer, state, n = 0) => site.rows('SELECT match_id AS id FROM applydesk_queue WHERE candidate_id = ? AND state = ? ORDER BY match_id', customer, state)[n].id;
  const hand = cards.filter((one) => one.kind === 'now');
  assert.deepEqual(hand.map((one) => [one.customer, one.room, one.now.step]).sort(), [['conor', 'cv', 'write'], ['sean', 'cv', 'read']], 'the role that a computer has in hand stands with the CVs');
  assert.deepEqual([card('ada-m3').room, card('ada-m3').kind], ['cv', 'cv'], 'approved without a CV: no form begins, so it is not "next in line"');
  const unread = cards.find((one) => one.customer === 'sunita' && one.reason === 'unreadable');
  assert.deepEqual([unread.room, unread.kind, unread.cv], ['you', 'person', null], 'an advert that no program can read waits for a person');

  // Asking again costs next to nothing while nothing happens, and says at once when something did.
  const again = await call(ROOMS + '?mark=' + data.mark);
  assert.deepEqual([again.same, again.mark, Object.keys(again.now).sort(), count.calls, 'rooms' in again], [true, data.mark, ['conor', 'sean', 'tomasz'], 2, false], 'two calls: who asks, and whether something happened');
  put("UPDATE engine_runs SET done = 3 WHERE candidate_id = 'conor'");
  assert.equal((await call(ROOMS + '?mark=' + data.mark)).now.conor.done, 3, 'how far a computer is comes with the short answer');
  assert.ok((await call(ROOMS + '?mark=' + data.mark + '&customer=conor')).rooms, 'the view of one customer has a mark of its own');
  put("UPDATE window_forms SET state = 'ready', state_at = ? WHERE candidate_id = 'conor'", iso(0));
  const news = await call(ROOMS + '?mark=' + data.mark);
  assert.ok(news.rooms.you.cards.some((one) => one.customer === 'conor' && one.kind === 'ready') && news.mark !== data.mark, 'a form that waits for Submit is news');
  await call('/api/staff/apply-queue/' + role('rita', 'ready-to-decide') + '/open', { data: {} });
  assert.ok((await call(ROOMS + '?mark=' + news.mark)).rooms, 'and so is whatever stands in the log');

  // Two forms of one role, one at work and one that waits its turn on another computer: the one at work counts. A role with an application is not open any more.
  const twice = row("SELECT match_id AS id FROM applydesk_queue WHERE candidate_id = 'conor' AND state = 'ready-to-apply' AND match_id NOT IN (SELECT match_id FROM window_forms)").id;
  add('window_forms', { id: 'form-b', agent: 'pc-other', form: twice, practice: 0, candidate_id: 'conor', match_id: twice, state: 'queue', note: '', asks_json: '[]', state_at: iso(0), seen_at: iso(0) });
  add('window_forms', { id: 'form-a', agent: 'pc-made-up', form: twice, practice: 0, candidate_id: 'conor', match_id: twice, state: 'work', note: '', asks_json: '[]', state_at: iso(-0.01), seen_at: iso(0) });
  const old = role('sean', 'ready-to-decide');
  add('applications', { id: 'a-late', match_id: old, status: 'submitted', notes: '', evidence_url: '', created_at: iso(-0.001), updated_at: iso(0), submitted_on: day(0), cv_version_id: 'v-' + old });
  put("UPDATE applydesk_queue SET state = 'ready-to-decide' WHERE match_id = ?", old);
  put('UPDATE application_cv_versions SET ats_detail_json = ? WHERE id = ?', '{broken', 'v-' + role('rita', 'ready-to-decide'));
  const now = await call(ROOMS), all = names.flatMap((room) => now.rooms[room].cards.map((one) => ({ ...one, room })));
  assert.deepEqual(all.filter((one) => one.id === twice).map((one) => [one.room, one.form.form]), [['apply', 'form-a']]);
  assert.deepEqual(all.filter((one) => one.id === old).map((one) => one.room), ['sent']);
}

// Many customers with many roles: every one is counted, whatever is shown.
{
  const site = await makeWorld(['use']), { call, count } = site;
  await fill(site, Array.from({ length: 16 }, (_, n) => ({ ...applying, id: 'c' + n, name: 'C' + String.fromCharCode(97 + n) + ' Many', goal: 5, decide: Array(18).fill(90), low: Array(6).fill(70), next: 5,  found: 5 })));
  const from = performance.now(), data = await call(ROOMS), took = performance.now() - from;
  assert.deepEqual([data.rooms.found.count, data.rooms.cv.count, data.customers.length], [16 * 10 + 1, 16 * 24 + 1, 17], 'nobody is left out');
  assert.deepEqual([new Set(data.rooms.found.cards.map((card) => card.customer)).size >= 16, new Set(data.rooms.cv.cards.map((card) => card.customer)).size >= 16, data.rooms.cv.cards.length <= 40], [true, true, true], 'everybody has a card in the first two rooms');
  assert.ok(count.calls <= 4, count.calls + ' database calls');
  said(`704 open roles of 17 customers: ${Math.round(took)} ms, ${count.calls} database calls, ${Math.round(JSON.stringify(data).length / 1024)} KB`);
}

// ---------- 2. The door from the CV to the form ----------
{
  const site = await makeWorld(['use']), { call, count, put, add, row, rows } = site, auto = { ...applying, pass: 'auto' }, three = [90, 91, 92];
  const odd = Array(15).fill(95); // one role for each reason why it does not go by itself, two that go, and one that scores too low
  odd[11] = 84;
  odd[13] = 86;
  await fill(site, [
    { ...auto, id: 'best', name: 'Best First', goal: 3, decide: [86, 97, 85, 91, 84] }, { ...auto, id: 'counted', name: 'Counted Too', goal: 4, sent: [2], fill: 1, decide: three },
    { ...auto, id: 'recent', name: 'Recent Wait', goal: 2, person: 'captcha', decide: three }, { ...auto, id: 'older', name: 'Older Wait', goal: 2, person: 'captcha', decide: three }, { ...auto, id: 'full', name: 'Full Already', goal: 2, sent: [2], decide: three },
    { ...auto, id: 'off', name: 'Switched Off', running: 0, goal: 5, decide: three }, { ...auto, id: 'paused', name: 'Paused Now', running: 0, paused: 5, goal: 5, decide: three }, { ...auto, id: 'rests', name: 'Rests Now', paused: 5, goal: 5, decide: three },
    { ...applying, pass: 'person', id: 'byhand', name: 'By Hand', goal: 5, decide: three }, { ...applying, id: 'nobody', name: 'Nobody Asked', goal: 5, decide: three },
    { ...auto, id: 'ended', name: 'Ended Now', goal: 5, decide: three }, { ...auto, id: 'leaves', name: 'Leaves Us', goal: 5, decide: three }, { ...auto, id: 'halted', name: 'Halted Now', goal: 5, decide: three },
    { ...auto, id: 'odd', name: 'Odd Roles', goal: 20, cap: 20, decide: odd }, { ...auto, id: 'boards', name: 'Job Sites', goal: 1, decide: [99, 88] },
  ]);
  const role = (customer, n) => rows('SELECT m.id FROM matches m WHERE m.candidate_id = ? AND m.id IN (SELECT match_id FROM applydesk_queue) ORDER BY m.rowid', customer)[n].id;
  const captcha = (customer) => row("SELECT match_id AS id FROM applydesk_queue WHERE candidate_id = ? AND state = 'needs-person'", customer).id;
  put('UPDATE applydesk_queue SET decided_at = ?, state_at = ? WHERE match_id = ?', iso(-1), iso(-0.5), captcha('recent'));
  put('UPDATE applydesk_queue SET decided_at = ?, state_at = ? WHERE match_id = ?', iso(-4), iso(-0.5), captcha('older')); // approved four days ago: it holds no place any more
  put("UPDATE customer_services SET expires_on = ? WHERE candidate_id = 'ended'", day(-1));
  add('service_deletion_requests', { candidate_id: 'leaves', requested_at: iso(-1), how: 'team', goes_on: day(26), by_email: 'owner@example.com' });
  put("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'halted'");
  put('UPDATE matches SET url = ? WHERE id = ?', 'https://www.linkedin.com/jobs/view/4000', role('boards', 0)); // the best one, but there a person applies by hand: it goes after the others
  const why = ['held by a teammate', null, 'has a reason', 'looks like a duplicate', 'closed by the employer', 'stopped by the customer', 'its advert is over', 'measured by another scorer', 'has no score', 'CV of another customer', 'CV of another role', 'scores 84', 'declined', null, 'has an application'];
  const at = (n) => role('odd', n);
  put('UPDATE applydesk_queue SET taken_by = ?, taken_at = ? WHERE match_id = ?', 'admin@example.com', iso(0), at(0));
  put('UPDATE applydesk_queue SET taken_by = ?, taken_at = ? WHERE match_id = ?', 'admin@example.com', iso(-0.2), at(1)); // almost five hours ago: that is over
  put("UPDATE applydesk_queue SET reason = 'sign-in' WHERE match_id = ?", at(2));
  put("UPDATE applydesk_queue SET note = 'Looks like a duplicate: the same job at the same employer.' WHERE match_id = ?", at(3));
  put('UPDATE matches SET closed_at = ? WHERE id = ?', iso(-0.1), at(4));
  put('UPDATE matches SET withdrawn_at = ? WHERE id = ?', iso(-0.1), at(5));
  add('job_finds', { id: 5000, link: 'https://jobs.example.net/' + at(6), studio_id: 'made-up:5000', title: 'Closed', company: 'Closed', place: 'Dublin', url: 'https://jobs.example.net/' + at(6), posted_on: day(-9), fresh_on: day(-9), first_on: day(-9), checked_at: iso(-0.1), country: 'IE', way: 'hybrid', title_words: ' closed ', more_words: ' ', status: 'closed', closed_at: iso(-0.2),
    sent_by: 'made-up', received_at: iso(-9), updated_at: iso(-0.2) });
  put("UPDATE application_cv_versions SET ats_kind = 'requirements' WHERE match_id = ?", at(7));
  put('UPDATE application_cv_versions SET ats_score = NULL, ats_kind = NULL WHERE match_id = ?', at(8));
  put('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'v-' + role('best', 1), at(9));
  put('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'v-' + at(13), at(10));
  put("UPDATE matches SET decision = 'declined' WHERE id = ?", at(12));
  put("UPDATE applydesk_queue SET state = 'ready-to-decide' WHERE match_id = ?", at(12));
  add('applications', { id: 'a-odd', match_id: at(14), status: 'submitted', notes: '', evidence_url: '', created_at: iso(-20), updated_at: iso(-20), submitted_on: day(-20), cv_version_id: 'v-' + at(14) });
  put("UPDATE applydesk_queue SET state = 'ready-to-decide' WHERE match_id = ?", at(14));

  // What the page says about these roles before anything goes.
  const before = await call(ROOMS + '?customer=odd'), waits = (n) => names.flatMap((room) => before.rooms[room].cards).find((card) => card.id === at(n));
  assert.deepEqual([waits(0).waits, waits(1).waits ?? null, waits(2).waits, waits(3).waits, waits(6).kind, waits(7).kind, waits(8).kind, waits(11).kind], ['held', null, 'person', 'twice', 'over', 'read', 'read', 'low'], 'each card says why it does not go by itself');

  const ready = row("SELECT COUNT(*) AS n FROM applydesk_queue WHERE state = 'ready-to-decide'").n;

  // A paused computer opens no door. The next one does.
  await computer(site, 'paused').beat();
  assert.equal(row("SELECT COUNT(*) AS n FROM applydesk_queue WHERE decided_by = 'applydesk@system'").n, 0, 'nothing goes by itself while that computer is paused');
  await computer(site).beat();
  const beat = count.calls;
  for (const [customer, expected, text] of [['best', [97, 91, 86], 'the best three of five'], ['counted', [92], 'two are sent and one is on its way, so one more makes four'], ['recent', [92], 'one that waits for a person since yesterday holds its place'], ['older', [92, 91], 'one that waits for four days does not'], ['full', [], 'the goal is reached'],
    ['off', [], 'switched off'], ['paused', [], 'paused'], ['rests', [], 'paused until a day'], ['byhand', [], 'a person decides'], ['nobody', [], 'nobody switched the door on'], ['ended', [], 'the service ended'], ['leaves', [], 'asked to be deleted'], ['halted', [], 'the service is paused'], ['boards', [88], 'a role on LinkedIn goes after the others']])
    assert.deepEqual(scoresOf(site, passed(site, customer)), expected, customer + ': ' + text);
  assert.deepEqual(why.map((text, n) => [n, text, passed(site, 'odd').includes(at(n))]), why.map((text, n) => [n, text, text === null]), 'of the odd ones exactly two go');
  const diary = rows("SELECT candidate_id AS customer, details ->> 'role' AS role, actor_kind AS kind, actor_email AS email, subject_id AS subject FROM staff_activity WHERE action = 'ApplyJet team rule approved a role'");
  const gone = rows("SELECT match_id AS role, candidate_id AS customer FROM applydesk_queue WHERE decided_by = 'applydesk@system' AND state = 'ready-to-apply'");
  assert.deepEqual(diary.map((line) => [line.customer, line.role, line.kind, line.email, line.subject]).sort(), gone.map((one) => [one.customer, one.role, 'agent', 'applydesk@system', one.customer]).sort(), 'the diary names the rule, once for each role');
  assert.equal(row("SELECT COUNT(*) AS n FROM matches WHERE decision = 'approved' AND id IN (SELECT match_id FROM applydesk_queue WHERE decided_by = 'applydesk@system') AND decided_at IS NOT NULL").n, gone.length, 'and the roles are approved');
  const rest = computer(site);
  await rest.beat();
  assert.equal(row("SELECT COUNT(*) AS n FROM applydesk_queue WHERE decided_by = 'applydesk@system'").n, gone.length, 'the next sign of life changes nothing: every goal is reached');
  said(`the door let ${gone.length} of ${ready} CVs through; that sign of life took ${beat} database calls, the next one ${count.calls}`);

  // Afterwards the way is counted the same by the page as by the door.
  const after = await call(ROOMS);
  for (const id of ['best', 'counted', 'recent', 'older', 'boards']) { const one = after.customers.find((item) => item.id === id); assert.equal(one.sent + one.line, one.goal, id + ': what is sent and on its way is the goal of the day'); }
}

// Calls at the same moment: people who press, and computers. Every database call takes a moment here, so that they really overlap. No role is approved twice, and nobody gets
// more than the goal.
for (const [text, moment] of [['two computers', ({ beat }) => [beat(), beat()]], ['two people', ({ press }) => [press(), press()]], ['three people and two computers', ({ beat, press }) => [press(), beat(), press(), beat(), press()]]]) {
  const site = await makeWorld(['use']), { env, call, rows } = site, people = ['one', 'two', 'three'];
  await fill(site, people.map((id, n) => ({ ...applying, pass: 'auto', id, name: id[0].toUpperCase() + id.slice(1) + ' Number', goal: 3 + n, decide: Array.from({ length: 12 }, (_, k) => 86 + k) })));
  const calls = moment({ beat: () => computer(site).beat(), press: () => call(ROOMS, { method: 'PUT', data: { customers: people, pass: 'auto' } }) }), { batch } = env.DB, kind = Object.getPrototypeOf(env.DB.prepare('SELECT 1'));
  const late = (work) => async function (...all) { await new Promise((resolve) => { setTimeout(resolve, 2); }); return work.apply(this, all); };
  Object.assign(env.DB, { batch: late(batch) });
  for (const name of ['all', 'first']) kind[name] = late(kind[name]);
  await Promise.all(calls);
  for (const [n, id] of people.entries()) assert.deepEqual(scoresOf(site, passed(site, id)), Array.from({ length: 3 + n }, (_, k) => 97 - k), text + ', customer ' + id + ': the best, and exactly up to the goal');
  const diary = rows("SELECT details ->> 'role' AS role FROM staff_activity WHERE action = 'ApplyJet team rule approved a role'").map((line) => line.role);
  assert.deepEqual([diary.length, new Set(diary).size], [12, 12], text + ': each role stands in the diary once');
}
said('at the same moment two computers, two people, and three people with two computers: each customer up to the goal, no role twice');

// ---------- 3. Who may, and what a wrong request is told ----------
{
  const site = await makeWorld(['use']), { call, put, add, row, count } = site;
  await fill(site, [...PEOPLE, { ...applying, id: 'elsa', name: 'Elsa Else', goal: 5, decide: [90], person: 'sign-in', sent: [0, 1] }]);
  const put_ = (data, status = 200, who = 'owner') => call(ROOMS, { method: 'PUT', data, who }, status);
  for (const who of ['owner', 'admin']) { await call(ROOMS, { who }); await put_({ customers: ['aoife'], goal: 6 }, 200, who); }
  for (const [who, code] of [['desk', 403], ['ada', 403], [null, 401]]) {
    const refused = [await call(ROOMS, { who }, code), await put_({ customers: ['aoife'], goal: 5 }, code, who)];
    assert.ok(refused.every((answer) => !JSON.stringify(answer).includes('conor')), 'nobody hears a name');
    for (const file of ['staff-app.js', 'staff-app-rooms.js', 'staff-app.css']) if (who !== 'desk') { const answer = await worker.fetch(new Request(origin + '/' + file, { headers: { 'CF-Connecting-IP': '203.0.113.9', ...(who ? { 'oai-authenticated-user-id': who, 'oai-authenticated-user-email': who + '@example.com' } : {}) } }), site.env, { waitUntil() {} }); assert.equal(answer.status, 404, file + ' for ' + who); }
  }
  for (const method of ['POST', 'DELETE', 'PATCH']) await call(ROOMS, { method, data: { customers: ['aoife'] } }, 405);
  for (const [data, words] of [[{}, /Choose 1 to 200 customers/], [{ customers: [], goal: 5 }, /Choose 1 to 200/], [{ customers: Array.from({ length: 201 }, (_, n) => 'c' + n), goal: 5 }, /Choose 1 to 200/], [{ customers: [7], goal: 5 }, /Choose 1 to 200/], [{ customers: 'conor', goal: 5 }, /Choose 1 to 200/],
    [{ customers: ['conor'], goal: 21 }, /Choose a goal: 1, 2, 3/], [{ customers: ['conor'], goal: '5' }, /Choose a goal/], [{ customers: ['conor'], pass: 'yes' }, /Choose auto or person/], [{ customers: ['conor'], jobs: 'all' }, /Choose add or suggest/], [{ customers: ['conor'], days: 4 }, /Choose how old a job may be: 1, 2, 3, 5, 7, 14, 30 days/], [{ customers: ['conor'] }, /Nothing to change/], [{ again: 7 }, /Choose/]])
    assert.match((await put_(data, 422)).error, words, JSON.stringify(data).slice(0, 80));
  assert.deepEqual((await put_({ customers: ['conor', 'nobody-here'], goal: 12 })).refused.map((one) => [one.id, one.why]), [['nobody-here', 'No customer has this ID.']]);

  // The number of CVs a day goes up with the goal and never down.
  const cap = (id) => row('SELECT daily_cap AS n FROM applydesk_autopilot WHERE candidate_id = ?', id).n, own = (id) => JSON.parse(row('SELECT settings_json AS text FROM engine_settings WHERE candidate_id = ?', id)?.text || '{}');
  assert.deepEqual([cap('sunita'), cap('conor')], [8, 12]);
  await put_({ customers: ['sunita', 'conor'], goal: 15 });
  assert.deepEqual([cap('sunita'), cap('conor'), own('sunita')['gh.day_goal'], own('conor')['gh.day_goal']], [15, 15, 15, 15]);
  await put_({ customers: ['sunita', 'conor'], goal: 2 });
  assert.deepEqual([cap('sunita'), cap('conor'), own('sunita')['gh.day_goal']], [15, 15, 2]);
  await put_({ customers: ['tomasz'], jobs: 'add', pass: 'person' });
  assert.deepEqual([own('tomasz')['gh.jobs'], own('tomasz')['gh.pass'], own('tomasz')['gh.day_goal']], ['add', 'person', 4], 'the other settings stay');
  // More days let a role that waited too long come in, and so does somebody who asks for its CV.
  {
    const ada = async () => { const { rooms, customers } = await call(ROOMS + '?customer=ada'); return [rooms.found.count, rooms.cv.count, customers.find((one) => one.id === 'ada').old]; }, save = (days) => call(ROOMS, { method: 'PUT', data: { customers: ['ada'], days } });
    assert.deepEqual(await ada(), [1, 1, 1]); await save(30); assert.deepEqual(await ada(), [2, 1, 0]); await save(7); assert.deepEqual(await ada(), [1, 1, 1]);
    const late = row("SELECT m.id FROM matches m JOIN applydesk_queue q ON q.match_id = m.id WHERE q.candidate_id = 'ada' AND q.state = 'ready-to-decide' AND m.review_cv_id IS NULL AND m.created_at < ?", day(-7)).id;
    site.add('engine_orders', { id: 9001, candidate_id: 'ada', kind: 'cv', match_id: late, state: 'waiting', asked_by: 'owner@example.com', asked_at: iso(0), expires_at: iso(1) });
    const asked = await ada(); assert.equal(asked[2], 0, 'somebody asked for it: ' + asked); site.put("DELETE FROM engine_orders WHERE id = 9001");
  }

  // "Fill in again": a role that waits for a person goes back into the line, so that a computer begins its form anew.
  const waiting = (id) => row("SELECT match_id AS id FROM applydesk_queue WHERE candidate_id = ? AND state = 'needs-person'", id).id, state = (id) => row('SELECT state, reason, note, taken_by AS holder FROM applydesk_queue WHERE match_id = ?', id);
  const sean = waiting('sean'), window = computer(site), goes = async (id) => (await window.ask('/api/agent/window')).people.flatMap((one) => one.roles).find((one) => one.id === id);
  put("UPDATE applydesk_queue SET task_id = 't-use' WHERE match_id = ?", sean);
  add('window_forms', { id: 'form-old', agent: 'pc-other', form: sean, practice: 0, candidate_id: 'sean', match_id: sean, state: 'stop', note: 'Closed', asks_json: '[]', state_at: iso(-1), seen_at: iso(-1) });
  assert.equal(await goes(sean), undefined, 'a role that waits for a person begins nowhere by itself');
  const done = await put_({ again: sean }, 200, 'admin');
  assert.deepEqual([done.id, state(sean)], [sean, { state: 'ready-to-apply', reason: null, note: null, holder: null }]);
  assert.deepEqual([(await goes(sean))?.go, row("SELECT status FROM staff_tasks WHERE id = 't-use'").status, row("SELECT COUNT(*) AS n FROM window_forms WHERE id = 'form-old'").n], [true, 'done', 0], 'a computer begins it by itself, and the task for a person is done');
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet moved a role to Ready to apply' AND details ->> 'role' = ?", sean).n, 1);
  assert.match((await put_({ again: sean }, 409)).error, /in line/);
  // ApplyJet pressed Submit in it and heard no thank-you: it may be filled in again, and that it was pressed stays known, so it is never sent twice.
  put("UPDATE applydesk_queue SET state = 'needs-person', reason = 'unreadable' WHERE match_id = ?", sean);
  add('window_forms', { id: 'form-pressed', agent: 'pc-other', form: sean, practice: 0, candidate_id: 'sean', match_id: sean, state: 'you', note: 'Look', asks_json: '[]', state_at: iso(-1), seen_at: iso(-1), pressed_at: iso(-1) });
  await put_({ again: sean });
  assert.deepEqual([(await goes(sean))?.go, row("SELECT pressed_at IS NOT NULL AS pressed FROM window_forms WHERE id = 'form-pressed'").pressed], [true, 1]);
  put("DELETE FROM window_forms WHERE id = 'form-pressed'");
  const stopped = row("SELECT match_id AS id FROM applydesk_queue WHERE candidate_id = 'conor' AND state = 'ready-to-apply' AND match_id NOT IN (SELECT match_id FROM window_forms)").id;
  add('window_forms', { id: 'form-stop', agent: 'pc-other', form: stopped, practice: 0, candidate_id: 'conor', match_id: stopped, state: 'stop', note: 'Closed', asks_json: '[]', state_at: iso(-1), seen_at: iso(-1) });
  const shown = (await call(ROOMS + '?customer=conor')).rooms.you.cards.find((card) => card.id === stopped);
  assert.equal(shown?.kind, 'stopped', 'a form that a person stopped waits for a person');
  assert.equal((await goes(stopped)).go, undefined);
  await put_({ again: stopped });
  assert.equal((await goes(stopped)).go, true, 'and begins again');

  const refuse = async (id, status, words, who = 'owner') => assert.match((await put_({ again: id }, status, who)).error, words, id);
  await refuse('no-such-role', 404, /not in the Apply queue/);
  await refuse(waiting('elsa'), 409, /Real forms are not switched on/);
  await refuse(row("SELECT match_id AS id FROM window_forms WHERE candidate_id = 'sunita'").id, 409, /open on a computer/);
  await refuse(row("SELECT match_id AS id FROM applydesk_queue WHERE candidate_id = 'conor' AND state = 'ready-to-decide' LIMIT 1").id, 409, /not approved/);
  await call('/api/staff/applydesk/window', { method: 'PUT', data: { customer: 'elsa', on: true } });
  const elsa = waiting('elsa');
  put("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'elsa'");
  await refuse(elsa, 409, /paused/);
  put("UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = 'elsa'");
  put('UPDATE applydesk_queue SET taken_by = ?, taken_at = ? WHERE match_id = ?', 'owner@example.com', iso(0), elsa);
  await refuse(elsa, 409, /owner@example.com is working on this role/, 'admin');
  put('UPDATE application_cv_versions SET ats_score = 80 WHERE match_id = ?', elsa);
  await refuse(elsa, 409, /scores 80/);
  put('UPDATE application_cv_versions SET ats_score = 90 WHERE match_id = ?', elsa);
  put('UPDATE matches SET closed_at = ? WHERE id = ?', iso(0), elsa);
  await refuse(elsa, 409, /closed/);
  put('UPDATE matches SET closed_at = NULL, url = ? WHERE id = ?', 'https://www.linkedin.com/jobs/view/4001', elsa);
  await refuse(elsa, 409, /by hand/);
  put("UPDATE matches SET url = 'https://jobs.example.net/elsa' WHERE id = ?", elsa);
  const [a, b] = await Promise.all([1, 2].map(() => worker.fetch(new Request(origin + ROOMS, { method: 'PUT', headers: { origin, 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com', 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.20' }, body: JSON.stringify({ again: elsa }) }), site.env, { waitUntil() {} })));
  assert.deepEqual([a.status, b.status].sort(), [200, 409], 'two presses at the same moment: one of them does it');
  for (const [who, code] of [['desk', 403], ['ada', 403], [null, 401]]) await put_({ again: elsa }, code, who);
  said('rights, wrong requests, the number of CVs a day and "Fill in again"');
}

// ---------- 4. Every button, in a real browser ----------
{
  const site = await makeWorld(['use']), { env, call, row, rows, put, add } = site;
  await fill(site, [...PEOPLE.map((one) => (one.id === 'maria' ? { ...one, next: 1 } : one)), { ...applying, id: 'nora', name: 'Nora Reasons', goal: 5, real: true, decide: [95, 88], low: [70], next: 5, found: 2, person: 'captcha', sent: [1] },
    { ...applying, id: 'omar', name: 'Omar Byhand', goal: 5, decide: [94, 91, 89], fill: 2, person: 'sign-in', sent: [0, 1] }]);
  const NAMES = Object.fromEntries(rows('SELECT candidate_id AS id, name FROM candidate_profiles').map((one) => [one.id, one.name]));
  const roles = (customer, state, cv = true) => rows(`SELECT q.match_id AS id FROM applydesk_queue q JOIN matches m ON m.id = q.match_id LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id
    WHERE q.candidate_id = ? AND q.state = ? AND (v.id IS NOT NULL) = ? ORDER BY v.ats_score DESC, m.rowid`, customer, state, Number(cv)).map(({ id }) => id);
  // Nora: why four of her roles have no CV yet, as the last run said it.
  const [byHand, noCv, thin, plain, refused] = roles('nora', 'ready-to-decide', false), [linked, over, unmeasured] = roles('omar', 'ready-to-decide'), [without, off] = roles('omar', 'ready-to-apply');
  add('engine_runs', { id: 'run-nora', candidate_id: 'nora', agent: 'pc-made-up', state: 'done', step: 'send', started_at: iso(-0.01), beat_at: iso(-0.01), finished_at: iso(-0.01), waits_json: JSON.stringify([{ matchId: byHand, kind: 'form', text: 'The page did not open.' }, { matchId: noCv, kind: 'cv', text: 'No version passed.' }, { matchId: refused, kind: 'cv', text: 'GradHarbour did not take the finished CV: The CV is larger than 5 MB.' },
    { matchId: thin, kind: 'fact', text: 'The facts are too thin for this advert: it can reach 78 on ATS Hound, 85 is the lowest. Confirm what is true: Tableau' }]) });
  // Omar: a role on LinkedIn, one whose advert was seen closed, a CV that ATS Hound did not measure, and an approved role without a CV.
  put('UPDATE matches SET url = ? WHERE id = ?', 'https://www.linkedin.com/jobs/view/4000', linked);
  add('job_finds', { id: 6000, link: 'https://jobs.example.net/' + over, studio_id: 'made-up:6000', title: 'Closed', company: 'Closed', place: 'Dublin', url: 'https://jobs.example.net/' + over, posted_on: day(-9), fresh_on: day(-9), first_on: day(-9), checked_at: iso(-0.1), country: 'IE', way: 'hybrid', title_words: ' closed ', more_words: ' ', status: 'closed', closed_at: iso(-0.2),
    sent_by: 'made-up', received_at: iso(-9), updated_at: iso(-0.2) });
  put("UPDATE application_cv_versions SET ats_kind = 'requirements' WHERE match_id = ?", unmeasured);
  put('UPDATE matches SET review_cv_id = NULL WHERE id = ?', without);

  const browser = await openBrowser('app-rooms', { worker, env, people: { owner: as('owner'), admin: as('admin') } });
  // A window that is open calls every few seconds. Its forms count as there for a minute after each call (server/window-link.mjs), and this check takes longer than that.
  const calls = setInterval(() => put('UPDATE window_forms SET seen_at = ? WHERE seen_at > ?', iso(0), iso(-0.02)), 5000);
  if (!browser) { console.log('Passed without a browser. SKIP every button of the rooms: no Chrome here'); process.exit(0); }
  const pictures = process.env.PICTURES, pressed = [];
  if (pictures) await mkdir(pictures, { recursive: true });
  // What faultsOf does not know: a card and all that stands in it, the cards of a room one under the other, rooms wide enough to read, no word of a button or a heading cut.
  const MEASURED = `(() => {
    const said = [], seen = (one) => one instanceof HTMLElement && one.checkVisibility({ visibilityProperty: true }) && one.offsetWidth > 0, name = (one) => (one.dataset.job || one.dataset.customer || one.className) + ' "' + one.textContent.trim().slice(0, 30) + '"', at = (one) => one.getBoundingClientRect();
    if (document.documentElement.scrollWidth > innerWidth) said.push('the page is ' + document.documentElement.scrollWidth + ' wide');
    for (const box of document.querySelectorAll('.slot, .goal, .door, .room > header, .none, .room-end, .room-tabs button, .rule, .stepper, .own')) if (seen(box)) for (const one of box.querySelectorAll('*')) if (seen(one)) {
      const [a, b] = [at(one), at(box)];
      if (a.left < b.left - 1 || a.right > b.right + 1 || a.top < b.top - 4 || a.bottom > b.bottom + 4) said.push(name(one) + ' stands beyond ' + name(box));
    }
    for (const one of document.querySelectorAll('.rooms .btn, .rules .btn, .small-sheet .btn, .room-tabs span, .room h2')) if (seen(one) && one.scrollWidth > one.clientWidth + 1) said.push(name(one) + ' is cut');
    for (const list of document.querySelectorAll('.room > ul')) [...list.children].filter(seen).reduce((above, one) => { if (above && at(one).top < at(above).bottom + 2) said.push(name(one) + ' lies on ' + name(above)); return one; }, null);
    for (const one of document.querySelectorAll('.room')) if (seen(one) && one.offsetWidth < 230) said.push(name(one) + ' is ' + one.offsetWidth + ' wide');
    return said.slice(0, 12);
  })()`;
  async function open(who, look) {
    const page = await browser.open(who, '/staff-app-kit.js', look), { click, news } = page, label = `${who}, ${look.width} by ${look.height}, ${look.theme}`;
    await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: 'globalThis.opened = []; window.open = (url) => { opened.push(String(url)); return null; };' }); // what would open in a tab of its own
    page.requests.length = 0; await page.goto('/staff/app'); await page.sees('.slot'); await page.quiet();
    return Object.assign(page, {
      // As a person does it: the mouse comes from somewhere else, and what was said before is read.
      click: async (css, text) => { pressed.push(css + ' ' + (text || '')); await page.run("(document.getElementById('app-toast') || {}).hidden = true"); await page.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }); await click(css, text); if (/strip|goal|data-customer/.test(css)) await page.run('new Promise((done) => setTimeout(done, 120))'); }, // the row of customers is drawn anew a moment after a press in it, and its buttons move: a hand is slower than that
      said: (text) => page.sees('#app-toast', text), count: (text) => page.requests.filter((one) => one.startsWith(text)).length,
      // The small question of the app, now and not in five seconds. Twice: the first may meet one that is on its way already.
      news: async () => { for (let n = 0; n < 2; n += 1) { await page.run("dispatchEvent(new Event('online')); 1"); await page.quiet(); } },
      in: (room, id, text) => page.sees(`[data-room=${room}] .slot[data-job="${id}"]`, text), away: (id) => page.until(`!document.querySelector('.slot[data-job="${id}"]')`, id + ' to go'), opens: async (url) => { await page.until('opened.length', url + ' to open'); assert.deepEqual(await page.run('opened.splice(0)'), [url]); },
      goes: async (hash, then = '.slot') => { await page.until(`location.hash === '${hash}'`, hash); await page.run("location.hash = '#rooms'; 1"); await page.sees('.rooms.here ' + then); await page.quiet(); },
      fine: async (what, root = '.rooms') => {
        if (pictures) await writeFile(join(pictures, `${look.width}x${look.height}-${look.theme}-${what.replace(/\W+/g, '-')}.png`), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        assert.deepEqual([...await page.run(faultsOf(root)), ...await page.run(MEASURED), ...await page.run(`(${MEASURE})(${Boolean(look.phone ?? look.width < 500)}, '.rooms')`)], [], `${label}: ${what}`);
      } });
  }
  const at = (id) => `.slot[data-job="${id}"] button`, state = (id) => row('SELECT state, reason, decided_by AS who FROM applydesk_queue WHERE match_id = ?', id), own = (id) => JSON.parse(row('SELECT settings_json AS text FROM engine_settings WHERE candidate_id = ?', id)?.text || '{}');
  const ordered = (id) => row("SELECT COUNT(*) AS n FROM engine_orders WHERE kind = 'cv' AND match_id = ? AND state = 'waiting'", id).n === 1, real = () => JSON.parse(row("SELECT value ->> 'windowFor' AS text FROM crm_settings WHERE key = 'applydesk'").text), link = (id) => 'https://jobs.example.net/' + id;
  // Every card of the page beside the same card of the server, and that beside the rows of the database.
  async function compared(page, customer = '') {
    const read = async () => { const data = await call(ROOMS + (customer && '?customer=' + customer)); return { data, cards: names.flatMap((room) => data.rooms[room].cards.map((card) => ({ ...card, room }))) }; };
    const look = async () => (await page.run(`[...document.querySelectorAll('.slot[data-job]')].map((one) => [one.dataset.job, one.dataset.customer, one.closest('.room').dataset.room, one.querySelector('.whose .grow').textContent, one.querySelector('.what b').textContent, one.querySelector('.what .small').textContent, Number(one.querySelector('.score')?.textContent) || null])`)).sort();
    const wanted = (cards) => cards.map((card) => [card.id, card.customer, card.room, NAMES[card.customer], card.company, card.role, card.room === 'found' ? null : card.score]).sort();
    // The page draws a moment after it heard the news: it has a few seconds to say the same as the server.
    let { data, cards } = await read(), seen = await look();
    for (let n = 0; n < 25 && !isDeepStrictEqual(seen, wanted(cards)); n += 1) { await new Promise((done) => { setTimeout(done, 200); }); ({ data, cards } = await read()); seen = await look(); }
    const other = seen.filter((one) => !wanted(cards).some((each) => isDeepStrictEqual(each, one))), missing = wanted(cards).filter((one) => !seen.some((each) => isDeepStrictEqual(each, one)));
    assert.deepEqual({ other, missing, cards: seen.length }, { other: [], missing: [], cards: cards.length }, 'every card stands in its room, with the name of its own customer, its own job and its own score');
    for (const { id, customer: whose, company, role, cv, score, job } of cards) {
      const known = job ? row('SELECT f.candidate_id AS customer, j.company, j.title AS role FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.job_id = ? AND f.candidate_id = ?', job, whose) : row('SELECT candidate_id AS customer, company, role FROM matches WHERE id = ?', id);
      assert.deepEqual({ customer: whose, company, role }, known, id);
      if (cv) { const paper = row('SELECT candidate_id AS customer, match_id AS id, ats_score AS score, ats_kind AS kind FROM application_cv_versions WHERE id = ?', cv); assert.deepEqual([paper.customer, paper.id, score], [whose, id, paper.kind === 'ats-hound' ? paper.score : null], id + ' has its own CV'); }
    }
    for (const room of names) assert.equal(await page.run(`document.querySelector('[data-room=${room}] .count').textContent`), String(data.rooms[room].count), 'the number over ' + room);
    return cards;
  }

  try {
    // ---------- What stands on the page ----------
    put('UPDATE matches SET created_at = ? WHERE id = ?', iso(-1), 'ada-m2'); // fresh enough to stand in a room
    put("UPDATE application_permissions SET profile_json = json_remove(profile_json, '$.locations') WHERE candidate_id = 'tomasz'"); // nobody wrote down where he looks
    const page = await open('owner', { width: 1536, height: 780, theme: 'light' });
    assert.deepEqual(page.requests.filter((one) => one.includes('app/rooms')), ['GET /api/staff/app/rooms', 'GET /api/staff/app/rooms?words=1'], 'the rooms are read once, and once with the words why a CV is missing');
    said(`${(await compared(page)).length} cards on the page, each with its own customer, job and score`);
    const maria = roles('maria', 'ready-to-decide', false)[0];
    for (const [id, text] of [[byHand, 'No program can read its page'], [noCv, 'No version passed our checks'], [refused, 'GradHarbour did not take the finished CV: The CV is larger than 5 MB.'], [thin, 'The facts reach 78 of 85'], [plain, 'Its CV comes next'], ['ada-m2', 'Waits for the facts'], [maria, 'Waits for confirmed facts'], [linked, '12 of 12 keywords'], [unmeasured, 'Not measured on ATS Hound'], [without, 'Approved, but without a CV'], [off, 'Real forms are off']])
      assert.ok((await page.run(`document.querySelector('.slot[data-job="${id}"]').innerText`)).includes(text), id + ' says "' + text + '"');
    await page.fine('all');

    // ---------- Nothing jumps ----------
    await page.run(`globalThis.touched = []; new MutationObserver((all) => { for (const { target, type } of all) { const one = target.nodeType === 1 ? target : target.parentElement; if (!one?.closest('time')) touched.push(type + ' ' + (one?.className || one?.tagName) + ' ' + one?.textContent.slice(0, 40)); } })
      .observe(document.querySelector('.rooms'), { subtree: true, childList: true, attributes: true, characterData: true }); 1`);
    const still = async (what) => { await page.news(); assert.deepEqual(await page.run('touched.splice(0)'), [], what + ' touches nothing on the page'); };
    await still('the same news');
    add('staff_activity', { tracking_id: 'made-up', actor_kind: 'staff', actor_id: 'owner', actor_email: 'owner@example.com', action: 'Changed company details', subject_id: 'made-up', occurred_at: iso(0) }); page.requests.length = 0;
    await still('news about something else');
    assert.ok(page.count('GET /api/staff/app/rooms?mark=') >= 1, 'it did read again, with the mark: ' + page.requests);
    // How far a computer is goes onto the page without a question. Another role in hand, or a run that ended: read again.
    const hand = await page.run("document.querySelector('.slot[data-customer=conor][data-kind=now]').dataset.job"), other = roles('conor', 'ready-to-decide', false).find((id) => id !== hand), run = (id, values) => put(`UPDATE engine_runs SET ${Object.keys(values).map((key) => key + ' = ?').join(', ')} WHERE candidate_id = ?`, ...Object.values(values), id);
    page.requests.length = 0; run('conor', { step: 'check', done: 3 }); run('tomasz', { done: 13 }); await page.news();
    await page.in('cv', hand, 'Checks it on ATS Hound'); await page.sees('.slot.run[data-customer=tomasz]', 'Looks for jobs, 13 of 40');
    assert.equal(page.count('GET /api/staff/app/rooms'), 0, 'how far a computer is costs no question about the rooms');
    const { company, role } = row('SELECT company, role FROM matches WHERE id = ?', other);
    run('conor', { step: 'read', note: company + ', ' + role }); run('tomasz', { state: 'done', finished_at: iso(0) }); await page.news();
    await page.in('cv', other, 'Reads the advert'); await page.in('found', hand); await page.gone('.slot.run[data-customer=tomasz]');
    // A form that needs a person stands in room 4 a moment later, with the time of its alert.
    const work = roles('conor', 'ready-to-apply').find((id) => row('SELECT 1 AS yes FROM window_forms WHERE match_id = ?', id)), needs = Number(await page.text('[data-room=you] .count'));
    await page.in('apply', work, 'Fills in 14 boxes');
    put("UPDATE window_forms SET state = 'you', reason = 'captcha', note = 'The page asks whether you are human.', state_at = ?1, told_at = ?1 WHERE match_id = ?2", iso(0), work); await page.news();
    await page.in('you', work, 'Human check'); await page.in('you', work, 'Alert sent'); assert.equal(await page.text('[data-room=you] .count'), String(needs + 1));
    // A card under a finger stays, whatever happens meanwhile. When the finger goes up it goes on.
    const spotOf = (css, text) => page.run(`(() => { const one = sight(${JSON.stringify(css)}, ${JSON.stringify(text)}); one.scrollIntoView({ block: 'center' }); const { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })()`);
    const mouse = (type, spot, clickCount = 1) => page.ask('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount }), decide = (id) => `/api/staff/apply-queue/${id}/decide`;
    const [best, second] = roles('sunita', 'ready-to-decide'), spot = await spotOf(`.slot[data-job="${second}"] .whose .grow`, 'Sunita');
    await mouse('mouseMoved', spot); await mouse('mousePressed', spot);
    await call(decide(second), { method: 'POST', data: { decision: 'approve' }, who: 'admin' }); await page.news(); await page.in('cv', second);
    await mouse('mouseReleased', spot); await page.in('apply', second, 'Next in line'); assert.equal(state(second).who, 'admin@example.com');
    said('the same news touches nothing on the page; how far a computer is costs no question; a card under a finger stays');

    // ---------- From the CV to the form ----------
    const [forSean] = roles('sean', 'ready-to-decide'), [first] = roles('nora', 'ready-to-decide'), pending = () => rows("SELECT match_id AS id FROM applydesk_queue WHERE state = 'ready-to-decide'").map(({ id }) => id);
    browser.late('owner', 'POST ' + decide(forSean), 1200);
    const since = Date.now(); await page.click(at(forSean), 'Approve'); await page.in('apply', forSean); assert.ok(Date.now() - since < 1000, 'the card goes on before the server has answered');
    await page.said('Approved.'); browser.late('owner', 'POST ' + decide(forSean)); assert.deepEqual(state(forSean), { state: 'ready-to-apply', reason: null, who: 'owner@example.com' });
    browser.answer('owner', 'POST ' + decide(best), 409, { error: 'This role changed a moment ago. Look at it again.' });
    await page.click(at(best), 'Approve'); await page.said('This role changed a moment ago. Look at it again.'); await page.in('cv', best, 'Approve'); assert.equal(state(best).state, 'ready-to-decide');
    // A second press a moment later, on the card that came there meanwhile, does not count, and the app says so. The clock stands still, so the moment is the same on every computer.
    browser.late('owner', 'POST ' + decide(best), 1500); await page.quiet(); await sleep(350);
    const one_ = await spotOf(at(best), 'Approve'), waiting = pending(), clock = (more) => page.run(`(() => { const now = globalThis.still ??= performance.now(); performance.now = () => now + ${more}; })()`), presses = async () => { await mouse('mousePressed', one_); await mouse('mouseReleased', one_); };
    await mouse('mouseMoved', { x: 2, y: 2 }); await mouse('mouseMoved', one_); await clock(0); await presses(); await page.in('apply', best);
    await clock(400); await presses(); await page.said('The page moved just then. Press again.'); await page.run('delete performance.now');
    await page.said('This role changed a moment ago. Look at it again.'); await page.in('cv', best, 'Approve'); assert.deepEqual(pending(), waiting, 'nobody was approved by it');
    browser.late('owner', 'POST ' + decide(best)); browser.answer('owner', 'POST ' + decide(best));
    // A double click on Approve, slow or fast: the card goes, another one comes under the mouse, and the second press is not for that one.
    for (const [id, pause] of [[first, 130], [linked, 30]]) {
      await page.quiet(); await sleep(350); const before = pending(), there = await spotOf(at(id), 'Approve'); // a person sees the button before the first press (dist/staff-app-kit.js, SEEN)
      await mouse('mouseMoved', { x: 2, y: 2 }); await mouse('mouseMoved', there);
      for (const n of [1, 2]) { await mouse('mousePressed', there, n); await mouse('mouseReleased', there, n); await sleep(pause); }
      await page.until(`document.querySelector('.slot[data-job="${id}"]').closest('.room').dataset.room !== 'cv'`, 'the card goes on'); await page.quiet();
      assert.deepEqual(before.filter((one) => !pending().includes(one)), [id], 'a double click approves one role');
    }
    await page.in('apply', first, 'Next in line'); await page.in('you', linked, 'Apply by hand'); // on LinkedIn a person applies
    // Read: the CV and the advert of the right customer and role, side by side.
    await page.click(at(best), 'Read'); page.requests.length = 0;
    const of = row('SELECT company, role FROM matches WHERE id = ?', best); await page.sees('dialog.wide h2', of.company + ', ' + of.role); await page.sees('dialog.wide h2', NAMES.sunita);
    await page.sees('dialog.wide .advert', of.role + ' at ' + of.company + ', Dublin'); await page.until("document.querySelector('dialog.wide .paper canvas')?.width > 100", 'the CV'); await page.fine('read', '.sheet');
    await page.press('Escape'); await page.gone('dialog');
    // The question of a form is answered on its card. After that the form goes on by itself.
    const asks = roles('sunita', 'ready-to-apply').find((id) => row('SELECT 1 AS yes FROM form_questions WHERE match_id = ?', id)), open_ = () => row('SELECT COUNT(*) AS n FROM form_questions WHERE match_id = ? AND answered_at IS NULL', asks).n;
    await page.click(at(asks), 'Answer'); await page.sees('dialog h2', 'asks'); await page.fine('answer', '.sheet');
    await page.click('dialog .q-picks span', 'Sometimes'); await page.type('dialog textarea', 'The work with numbers.'); await page.click('dialog button', 'Save and go on');
    await page.said('Saved. The form goes on by itself.'); await page.in('apply', asks, 'Answered: the form goes on by itself'); assert.equal(open_(), 0);
    said('Approve goes at once, comes back when it was refused, and a double click approves one; Read and Answer open the right customer and role');

    // ---------- Jobs found ----------
    const suggested = (customer) => rows("SELECT job_id AS id FROM job_fits WHERE candidate_id = ? AND state = 'suggested' ORDER BY score DESC", customer).map(({ id }) => id), card = (job, customer) => `job:${job}:${customer}`, fit = (job, customer) => row('SELECT state, match_id AS role FROM job_fits WHERE job_id = ? AND candidate_id = ?', job, customer);
    const [wanted, skipped] = suggested('tomasz'), [advert] = suggested('conor'), shut = card(advert, 'conor');
    await page.click(`.slot[data-job="${shut}"] .job-name`); await page.opens(link(advert)); // the name of a job found opens its advert
    browser.answer('owner', 'POST /api/staff/job-fits', 200, { added: [], left: [{ id: advert, why: 'This job is closed now.' }] });
    await page.click(at(shut), 'Write a CV'); await page.said('This job is closed now.'); await page.in('found', shut, 'Write a CV'); browser.answer('owner', 'POST /api/staff/job-fits');
    await page.click(at(card(wanted, 'tomasz')), 'Write a CV'); await page.said('On the list. Its CV comes next.'); await page.away(card(wanted, 'tomasz'));
    const made = fit(wanted, 'tomasz'); assert.equal(made.state, 'added'); assert.equal(row('SELECT candidate_id AS id FROM matches WHERE id = ?', made.role).id, 'tomasz'); await page.in('found', made.role, 'Its CV comes next');
    await page.click(at(card(skipped, 'tomasz')), 'Skip'); await page.said('Skipped: '); await page.away(card(skipped, 'tomasz')); await page.until("document.querySelector('#app-toast').hidden", 'the moment to take it back is over'); await page.quiet(); assert.equal(fit(skipped, 'tomasz').state, 'skipped');
    // Why a role has no CV yet, and what helps.
    for (const [id, text] of [[plain, 'Write it now'], [noCv, 'Write it again']]) { await page.click(at(id), text); await page.said('Ordered. The computer writes it next.'); await page.in('found', id, 'Asked for: it comes next'); assert.ok(ordered(id), text); }
    for (const [id, text, place] of [[thin, 'Add facts', '#c/nora/cv'], ['ada-m2', 'Add them', '#c/ada/cv'], [maria, 'Read them', '#c/maria/cv']]) { await page.click(at(id), text); await page.goes(place); }
    const unread = rows("SELECT match_id AS id FROM applydesk_queue WHERE reason = 'unreadable'")[0].id, words = 'Data Analyst in Dublin. You build the weekly report in Excel and Power BI, and you clean the data with SQL. '.repeat(6).trim();
    for (const id of [byHand, unread]) {
      await page.click(at(id), 'Job page'); await page.opens(link(id));
      await page.click(at(id), 'Paste the advert'); await page.sees('dialog h2', 'Paste the advert of ' + row('SELECT company FROM matches WHERE id = ?', id).company);
      await page.type('dialog textarea', 'Data Analyst in Dublin.'); await page.click('dialog button', 'Save'); await page.said('That is not the whole advert. Paste all of it.');
      await page.type('dialog textarea', words); await page.click('dialog button', 'Save'); await page.said('Saved. The computer reads it and writes the CV.'); await page.gone('dialog');
      assert.equal(row('SELECT body FROM role_adverts WHERE match_id = ?', id).body, words); await page.in('found', id, 'Its CV comes next');
    }

    // ---------- CVs that do not go yet ----------
    const lowOf = (customer) => row('SELECT match_id AS id FROM application_cv_versions v JOIN matches m ON m.review_cv_id = v.id WHERE v.candidate_id = ? AND v.ats_score < 85', customer).id, [lowConor, lowNora] = [lowOf('conor'), lowOf('nora')];
    await page.click(at(lowConor), 'Add facts'); await page.goes('#c/conor/cv');
    await page.click(at(lowConor), 'Read'); await page.sees('dialog.wide h2', NAMES.conor); await page.press('Escape'); await page.gone('dialog');
    for (const [id, text] of [[lowNora, 'Write again'], [unmeasured, 'Write it again']]) { await page.click(at(id), text); await page.said('Ordered.'); await page.in('cv', id, 'A new CV comes next'); assert.ok(ordered(id), text); }
    // One that says something else about a job than the confirmed facts goes to nobody, whatever it scores: the card says what, and a new one is asked for (server/check-cv-facts.mjs).
    const says = 'It names Harbour & Co, and the confirmed facts do not.'; put('UPDATE application_cv_versions SET facts_wrong = ?, ats_score = 93 WHERE match_id = ?', says, lowConor);
    add('staff_activity', { tracking_id: 'made-up-facts', actor_kind: 'staff', actor_id: 'owner', actor_email: 'owner@example.com', action: 'Changed company details', subject_id: 'made-up-facts', occurred_at: iso(0) }); await page.news();
    await page.in('cv', lowConor, says); await page.click(at(lowConor), 'The facts'); await page.goes('#c/conor/cv'); await page.click(at(lowConor), 'Write again'); await page.said('Ordered.'); await page.in('cv', lowConor, 'A new CV comes next'); assert.ok(ordered(lowConor));
    await page.click(at(without), 'Write it again'); await page.said('Ordered.'); await page.in('found', without, 'Asked for: it comes next'); assert.ok(ordered(without)); assert.equal(state(without).state, 'ready-to-decide', 'a new CV comes back to the door');
    said('Jobs found and CVs: written, skipped, pasted, ordered again, each for its own customer');

    // ---------- What needs a person ----------
    const [forSeanHand] = roles('sean', 'needs-person'), [forNora] = roles('nora', 'needs-person'), [forOmar] = roles('omar', 'needs-person'), companyOf = (id) => row('SELECT company FROM matches WHERE id = ?', id).company;
    await page.click(at(forSeanHand), 'Job page'); await page.opens(link(forSeanHand));
    await page.click(at(forSeanHand), 'Fill in again'); await page.said('In line again. Its form opens by itself.'); await page.in('apply', forSeanHand, 'Next in line'); assert.deepEqual([state(forSeanHand).state, state(forSeanHand).reason], ['ready-to-apply', null]);
    await page.click(at(forNora), 'I sent it'); await page.sees('dialog h2', `Did you send it to ${companyOf(forNora)}?`); await page.fine('question', '.sheet'); await page.click('dialog button', 'Cancel'); await page.gone('dialog');
    assert.equal(state(forNora).state, 'needs-person'); await page.in('you', forNora);
    await page.click(at(forNora), 'I sent it'); await page.click('dialog button', 'Yes, it is sent'); await page.said('Written down: sent to ' + companyOf(forNora)); await page.in('sent', forNora);
    assert.deepEqual(rows('SELECT status, submitted_on AS day FROM applications WHERE match_id = ?', forNora), [{ status: 'submitted', day: day(0) }]); await page.sees('.goal[data-customer=nora]', '2 of 5 sent');
    // Real forms are off for Omar, so no form begins again by itself.
    assert.ok(!(await page.run(`document.querySelector('.slot[data-job="${forOmar}"]').innerText`)).includes('Fill in again')); await page.click(at(forOmar), 'Open the job'); await page.opens(link(forOmar));
    await page.click(at(forOmar), 'Closed'); await page.said('Closed: this job is over.'); await page.away(forOmar); assert.ok(row('SELECT closed_at AS at FROM matches WHERE id = ?', forOmar).at);
    await page.in('you', over, 'Is the job still open?'); await page.click(at(over), 'Open the job'); await page.opens(link(over));
    await page.click(at(over), 'Still open'); await page.said('Good. It counts as open for a day.'); await page.in('cv', over, 'Approve');
    await page.click(at(linked), 'Open the job'); await page.opens('https://www.linkedin.com/jobs/view/4000');
    await page.click('[data-room=you] .door button', 'Alerts'); await page.opens('/staff#your-alerts');
    // A form, live: the one of this card.
    const ready = roles('sean', 'ready-to-apply').find((id) => row("SELECT 1 AS yes FROM window_forms WHERE match_id = ? AND state = 'ready'", id));
    await page.in('you', ready, 'Read it, press Submit'); await page.click(at(ready), 'See it live'); await page.sees(`dialog.ll[aria-label="Live: ${companyOf(ready)}"]`);
    // The CV that goes with this form, from the live view and from the card, and a letter for it.
    await page.click('dialog.ll button', 'Read the CV'); await page.sees('dialog.wide h2', companyOf(ready)); await page.sees('dialog.wide footer', 'This CV goes with the form'); await page.press('Escape'); await page.gone('dialog.wide');
    await page.click('dialog.ll button', 'Close'); await page.gone('dialog');
    await page.click(at(ready), 'Read the CV'); await page.sees('dialog.wide h2', companyOf(ready)); await page.sees('dialog.wide .words', 'No cover letter yet.'); await page.fine('read-form', '.sheet');
    assert.equal(await page.run("[...document.querySelectorAll('dialog.wide footer button')].length"), 0, 'what is in its form is only read');
    await page.click('dialog.wide .words button', 'Write the letter'); await page.said('Ordered.'); assert.equal(row("SELECT COUNT(*) AS n FROM engine_orders WHERE kind = 'letter' AND match_id = ? AND candidate_id = 'sean'", ready).n, 1);
    await page.press('Escape'); await page.gone('dialog');
    // Real forms, from the card that waits for them.
    await page.in('apply', off, 'Real forms are off'); await page.click(at(off), 'Switch on'); await page.sees('dialog h2', 'Real forms for Omar Byhand?'); await page.click('dialog button', 'Cancel'); await page.gone('dialog'); assert.ok(!real().includes('omar'));
    await page.click(at(off), 'Switch on'); await page.click('dialog button', 'Switch on'); await page.said('Real forms are on for Omar. You press Submit.'); await page.in('apply', off, 'Next in line'); assert.ok(real().includes('omar'));
    // The story of a job: what happened with it, its CV and its page, and "Not this one".
    const [, , third] = roles('conor', 'ready-to-decide'), sentCard = rows("SELECT match_id AS id FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = 'sunita' AND a.submitted_on = ?", day(0))[0].id;
    await page.click(at(sentCard), 'Read the CV'); await page.sees('dialog.wide footer', 'This CV was sent'); await page.press('Escape'); await page.gone('dialog');
    await page.click(`.slot[data-job="${sentCard}"] .job-name`); await page.sees('dialog h2', companyOf(sentCard)); await page.sees('.story li'); await page.fine('story', '.sheet'); await page.click('dialog button', 'Open the job'); await page.opens(link(sentCard));
    await page.click('dialog button', 'Read the CV and the advert'); await page.sees('dialog.wide h2', NAMES.sunita); await page.press('Escape'); await page.gone('dialog');
    await page.click(`.slot[data-job="${third}"] .job-name`); await page.click('dialog button', 'Not this one'); await page.sees('dialog h2', 'Why not ' + companyOf(third)); await page.click('dialog button', 'Wrong level'); await page.said('Declined.'); await page.away(third);
    assert.equal(row('SELECT decision FROM matches WHERE id = ?', third).decision, 'declined');
    said('What needs a person: filled in again, sent, closed, still open, live, real forms, the story');

    // ---------- Goals ----------
    // Several presses are one saving. Everybody gets their own number, and nobody else's changes.
    const tile = (id) => `.goal[data-customer=${id}]`, less = (id) => tile(id) + ' .stepper button[aria-label^="One less"]', more = (id) => tile(id) + ' .stepper button[aria-label^="One more"]', goals = () => Object.fromEntries(Object.keys(NAMES).map((id) => [id, own(id)['gh.day_goal']])), cap = (id) => row('SELECT daily_cap AS cap FROM applydesk_autopilot WHERE candidate_id = ?', id).cap;
    const were = goals(); page.requests.length = 0;
    for (let n = 0; n < 5; n += 1) await page.click(more('conor')); // one by one
    await page.click(less('sean')); await page.until(`document.querySelector('${tile('conor')} .stepper b').textContent === '15'`, 'the new number');
    await page.said('Saved: the goals of 2 customers.'); await page.quiet(); assert.deepEqual(goals(), { ...were, conor: 15, sean: 4 }); assert.deepEqual([cap('conor'), cap('sean')], [15, 12], 'as many CVs a day as the goal, at least');
    assert.equal(page.count('PUT /api/staff/app/rooms'), 2, 'one saving for each number'); await page.sees(tile('conor'), ' of 15 sent');
    await page.click(more('sunita')); await page.click(more('sunita')); await page.said('Saved: 10 applications a day for Sunita.'); assert.deepEqual([own('sunita')['gh.day_goal'], cap('sunita')], [10, 10]);
    browser.answer('owner', 'PUT /api/staff/app/rooms', 503, { error: 'The server is busy. Try again.' });
    await page.click(more('sunita')); await page.said('The server is busy. Try again.'); await page.until(`document.querySelector('${tile('sunita')} .stepper b').textContent === '10'`, 'the number that the server has'); browser.answer('owner', 'PUT /api/staff/app/rooms');

    // ---------- One customer ----------
    const mine = async (id) => { await page.until(`[...document.querySelectorAll('.slot[data-customer]')].every((one) => one.dataset.customer === '${id}')`, 'only cards of ' + id); await page.quiet(); return compared(page, id); };
    page.requests.length = 0; await page.click(tile('conor') + ' .open'); await page.sees(tile('conor') + ' .own'); await page.quiet(); assert.equal(page.count('GET /api/staff/app/rooms?customer=conor'), 2, 'read once, and once with the words');
    await mine('conor'); await page.fine('one customer');
    const mode = (id) => { const { running, paused_until: until } = row('SELECT running, paused_until FROM applydesk_autopilot WHERE candidate_id = ?', id); return running === 1 && !until; }, press = (label) => page.click(`[aria-label="${label}"]`), stays = roles('conor', 'ready-to-decide', false).at(-1);
    // A switch shows its new place as soon as that is said, also while everything is still read again, which takes long here. The next press on it counts right then, and an answer that was asked
    // for before it does not turn it back.
    const shows = (label, on) => page.until(`(({ ariaChecked, dataset }) => ariaChecked === '${on}' && !dataset.busy)(document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)}))`, label + ': ' + on, 700);
    const slowly = async (ms) => { for (const what of ['app', 'app/rooms']) browser.late('owner', 'GET /api/staff/' + what, ms); if (!ms) await page.quiet(); };
    await slowly(1500);
    await press("Work for Conor O'Brien"); await page.said('Off. Nothing more is done for Conor.'); await shows("Work for Conor O'Brien", false); await page.sees(tile('conor'), 'Switched off'); assert.equal(mode('conor'), false);
    await page.in('found', stays, 'Waits: switched off');
    await press("Work for Conor O'Brien"); await page.said('On. The computer works for Conor now.'); await page.sees(tile('conor'), ' of 15 sent'); assert.equal(mode('conor'), true);
    await shows("Work for Conor O'Brien", true); await slowly(0); await shows("Work for Conor O'Brien", true); await slowly(1500);
    await press("Real forms for Conor O'Brien"); await page.said('Real forms are off for Conor.'); assert.ok(!real().includes('conor')); await shows("Real forms for Conor O'Brien", false);
    await press("Real forms for Conor O'Brien"); await page.said('Real forms are on for Conor.'); assert.ok(real().includes('conor')); await shows("Real forms for Conor O'Brien", true);
    await page.run(`globalThis.turned = 0; globalThis.turning = setInterval(() => { if (document.querySelector('.own [aria-label^="Real forms for"]')?.ariaChecked !== 'true') turned += 1; }, 15); 0`);
    await slowly(0); assert.equal(await page.run('clearInterval(turning), turned'), 0, 'an older answer does not turn it back');
    await press("Open the page of Conor O'Brien"); await page.goes('#c/conor/jobs'); await page.sees(tile('conor') + '.here');
    await page.click(tile('maria') + ' .open'); await page.click(tile('maria') + ' .own button', 'Confirm the facts'); await page.goes('#c/maria/cv');
    await page.click(tile('liam') + ' .open'); await page.click(tile('liam') + ' .own button', 'Facts are missing'); await page.goes('#c/liam/cv', '.none');

    // ---------- The doors ----------
    // For one customer, then for everybody after a question.
    const [door1, door2] = ['Best jobs get a CV', '85+ goes to the form'], on = (id) => [own(id)['gh.jobs'] === 'add', own(id)['gh.pass'] === 'auto'], byRule = (id) => passed(site, id), left = roles('nora', 'ready-to-decide').filter((id) => row('SELECT ats_score AS score FROM application_cv_versions WHERE match_id = ?', id).score >= 85);
    // From one customer to the next, and back to all: their cards stand there at once, before the server has answered.
    const whose = () => page.run("[...new Set([...document.querySelectorAll('.slot[data-customer]')].map((one) => one.dataset.customer))]");
    browser.late('owner', 'GET /api/staff/app/rooms', 900); await page.click(tile('nora') + ' .open'); await page.sees(tile('nora') + '.here'); assert.deepEqual(await whose(), ['nora']);
    await page.click(tile('omar') + ' .open'); await page.sees(tile('omar') + '.here'); assert.deepEqual(await whose(), ['omar']); await page.click('.goal.all .open'); await page.gone('.goal.here'); assert.ok((await whose()).length > 6, 'everybody at once'); browser.late('owner', 'GET /api/staff/app/rooms', 0);
    await page.quiet(); await compared(page); await page.click(tile('nora') + ' .open'); await mine('nora'); assert.deepEqual([on('nora'), left.length], [[false, false], 1]);
    await press(door1 + ' for Nora Reasons'); await page.said('The best jobs get a CV by themselves.'); assert.deepEqual(on('nora'), [true, false]);
    await press(door2 + ' for Nora Reasons'); await page.said('From 85 on a CV goes to its form by itself, up to the goal of the day. 1 CV goes on now.'); await page.in('apply', left[0], 'Next in line'); assert.deepEqual([on('nora'), byRule('nora')], [[true, true], left]);
    await press(door1 + ' for Nora Reasons'); await page.said('You choose which jobs get a CV.'); assert.deepEqual(on('nora'), [false, true]); assert.deepEqual(on('omar'), [false, false], 'nobody else is touched');
    await page.click('.goal.all .open'); await page.gone('.own'); await compared(page);
    // Goals and rules of everybody in one window.
    const line = (id) => `.rule[data-customer=${id}]`;
    await page.click('[aria-label="Goals and rules"]'); await page.sees('.rules'); await page.fine('goals and rules', '.sheet');
    await page.click(line('omar') + ' .stepper button[aria-label^="One more"]'); await page.said('Saved: 6 applications a day for Omar.'); assert.equal(own('omar')['gh.day_goal'], 6);
    const inside = (label) => page.click(`.rules [aria-label="${label}"]`);
    await inside(door1 + ' for Omar Byhand'); await page.said('The best jobs get a CV by themselves.'); assert.deepEqual(on('omar'), [true, false]);
    await inside('Real forms for Omar Byhand'); await page.said('Real forms are off for Omar.'); assert.ok(!real().includes('omar'));
    const choose = (who, value) => page.run(`(() => { const box = document.querySelector('.rules [aria-label="Jobs from, for ${who}"]'); box.value = '${value}'; box.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await choose('Omar Byhand', 2); await page.said('Older jobs are left out from now on.'); assert.deepEqual([own('omar')['gh.job_days'], own('nora')['gh.job_days']], [2, undefined]);
    await choose('all customers', 5); await page.said('Older jobs are left out from now on.'); assert.deepEqual([own('omar')['gh.job_days'], own('nora')['gh.job_days']], [5, 5]);
    await choose('all customers', 7); await page.said('Older jobs are left out from now on.'); assert.equal(own('omar')['gh.job_days'], 7);
    await page.click('.rules [aria-label="Where Omar Byhand looks for work"]'); await page.sees('.land-sheet', 'Where Omar lives and looks for work'); await page.click('.land-sheet .btn', 'Cancel'); await page.gone('.land-sheet');
    await page.click(line('tomasz') + ' button', 'Choose'); await page.sees('.land-sheet', 'Where Tomasz lives'); await page.press('Escape'); await page.gone('.land-sheet');
    const all_ = Object.keys(NAMES).filter((id) => id !== 'eva' && id !== 'ben'), every = (n) => all_.filter((id) => !on(id)[n]);
    await inside(door1 + ' for all customers'); await page.sees('dialog.small-sheet', `This is for all ${all_.length} customers.`); await page.click('dialog.small-sheet button', 'Cancel'); await page.gone('dialog.small-sheet'); assert.ok(every(0).length > 5, 'Cancel changes nothing');
    await inside(door1 + ' for all customers'); await page.click('dialog.small-sheet button', 'Switch on for all'); await page.said('The best jobs get a CV by themselves.'); assert.deepEqual(every(0), []);
    await inside(door1 + ' for all customers'); await page.click('dialog.small-sheet button', 'Switch off for all'); await page.said('You choose which jobs get a CV.'); assert.equal(every(0).length, all_.length);
    await inside(door2 + ' for all customers'); await page.click('dialog.small-sheet button', 'Switch on for all'); await page.said('go on now.'); assert.deepEqual(every(1), []);
    await page.press('Escape'); await page.gone('dialog'); await compared(page);
    const wentOn = all_.flatMap(byRule); assert.ok(wentOn.length > 3 && scoresOf(site, wentOn).every((score) => score >= 85), 'only CVs of 85 or more went on: ' + scoresOf(site, wentOn));
    await page.click('[data-room=apply] .door button', 'Rules'); await page.sees('.rules'); await page.press('Escape'); await page.gone('dialog');
    said('Goals, one customer, both doors for one and for all, the window with the rules');

    // ---------- An admin, on a low and dark screen ----------
    // Everything works but what only an owner may switch.
    const desk = await open('admin', { width: 1536, height: 639, theme: 'dark' }), chosenRing = (id) => tile(id) + '.here';
    const quietly = (one) => assert.deepEqual(one.problems.filter((text) => !/status of (?:409|503)|favicon/.test(text)), [], 'no fault but the refusals that were asked for');
    await compared(desk); await desk.fine('all');
    assert.deepEqual(await desk.run(`[document.querySelectorAll('[data-room=apply] .door button').length, [...document.querySelectorAll('.slot[data-job="${off}"] .acts button')].map((one) => one.textContent.trim()).join()]`), [0, 'Read the CV,Skip'], 'no way to the real forms, only its CV and Skip'); await desk.in('apply', off, 'Real forms are off');
    await desk.click(tile('conor') + ' .open'); await desk.sees(chosenRing('conor')); await desk.quiet(); assert.ok(await desk.run(`document.querySelector('.own [aria-label^="Real forms for"]').disabled`)); await desk.fine('one customer');
    await desk.click('.goal.all .round'); await desk.sees('.rules'); assert.ok(await desk.run(`[...document.querySelectorAll('.rules [aria-label^="Real forms for"]')].every((one) => one.disabled)`));
    for (let n = 0; n < 2; n += 1) await desk.click(line('liam') + ' .stepper button[aria-label^="One less"]');
    await desk.said('Saved: 10 applications a day for Liam.'); assert.equal(own('liam')['gh.day_goal'], 10); await desk.press('Escape'); await desk.gone('dialog');
    await desk.click('.goal.all .open'); await desk.gone('.goal.here'); await desk.quiet();
    // "I sent it" by somebody who is no owner: the role is taken in hand first. With motion on the card flies to its new room, once, and lands.
    const media = (one, motion, theme) => one.ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion }, { name: 'prefers-color-scheme', value: theme }] });
    await media(desk, 'no-preference', 'dark');
    await desk.run("globalThis.flew = []; new MutationObserver((all) => { for (const { addedNodes } of all) for (const one of addedNodes) if (one.classList?.contains('flies')) flew.push(one.dataset.job); }).observe(document.body, { childList: true }); 1");
    await desk.click(at(linked), 'I sent it'); await desk.click('dialog button', 'Yes, it is sent'); await desk.said('Written down: sent to ' + companyOf(linked)); await desk.in('sent', linked); await desk.until("!document.querySelector('.flies, .lands')", 'the card to land');
    assert.deepEqual([await desk.run(`flew.filter((id) => id === '${linked}').length`), row('SELECT COUNT(*) AS n FROM applications WHERE match_id = ?', linked).n], [1, 1]); await media(desk, 'reduce', 'dark');
    // The wheel of a mouse moves the customers sideways. A card that goes away above does not move the ones that somebody reads.
    const middle = await desk.run("(() => { const { left, top, width, height } = document.querySelector('.strip').getBoundingClientRect(); return [left + width / 2, top + height / 2]; })()");
    await desk.wheel(...middle, 300); await desk.until("document.querySelector('.strip').scrollLeft > 100", 'the customers to slide');
    const reads = `(() => { const list = document.querySelector('[data-room=found] > ul'), top = list.getBoundingClientRect().top, one = [...list.children].find((it) => it.getBoundingClientRect().top >= top); return [one.dataset.job, Math.round(one.getBoundingClientRect().top)]; })()`;
    await desk.run("document.querySelector('[data-room=found] > ul').scrollTop = 420; 1"); await sleep(120);
    const above = await desk.run("[...document.querySelectorAll('[data-room=found] .slot[data-kind=next]')][0].dataset.job"), place_ = await desk.run(reads); assert.notEqual(place_[0], above);
    await call(decide(above), { method: 'POST', data: { decision: 'decline', reason: 'level' } }); await desk.news(); await desk.away(above); const after = await desk.run(reads);
    assert.ok(after[0] === place_[0] && Math.abs(after[1] - place_[1]) <= 1, `the place in a list stays, but for the rounding of one pixel: ${place_}, then ${after}`);
    // Wide letters, as GitHub and some phones have them.
    await desk.run(`document.adoptedStyleSheets = [new CSSStyleSheet()]; document.adoptedStyleSheets[0].replaceSync('* { font-family: Verdana, "DejaVu Sans" !important; }'); 1`);
    await desk.fine('wide letters'); await desk.click(tile('maria') + ' .open'); await desk.sees(chosenRing('maria')); await desk.quiet(); await desk.fine('wide letters, one customer');
    await desk.click('.goal.all .round'); await desk.sees('.rules'); await desk.fine('wide letters, goals and rules', '.sheet'); quietly(desk); await desk.close();
    said('An admin: what an owner switches is closed, the rest works; a card flies and lands, places stay, wide letters fit');

    // ---------- A tablet ----------
    const tablet = await open('owner', { width: 820, height: 1180, theme: 'light', phone: true });
    await tablet.fine('all'); await tablet.click(tile('sunita') + ' .open'); await tablet.sees(chosenRing('sunita')); await tablet.quiet(); await compared(tablet, 'sunita'); await tablet.fine('one customer');
    await tablet.click('.goal.all .round'); await tablet.sees('.rules'); await tablet.fine('goals and rules', '.sheet'); await tablet.press('Escape'); await tablet.gone('dialog'); quietly(tablet); await tablet.close();

    // ---------- A phone ----------
    // One room at a time. The numbers of all five are always seen.
    const phone = await open('owner', { width: 390, height: 844, theme: 'light' }), turn = async (key) => { await phone.click(`.room-tabs [data-tab=${key}]`); await phone.until(`[...document.querySelectorAll('.room')].filter((one) => one.checkVisibility()).map((one) => one.dataset.room).join() === '${key}'`, 'only the room ' + key); };
    const numbers = (await call(ROOMS)).rooms;
    for (const theme of ['light', 'dark']) { await media(phone, 'reduce', theme); for (const key of names) { await turn(key); assert.equal(await phone.text(`.room-tabs [data-tab=${key}] b`), String(numbers[key].count)); await phone.fine(theme + ' ' + key); } }
    // A finger moves the list. After that the news still comes, and the next room begins at its first card.
    await turn('found'); await phone.drag('.room.here .slot:nth-child(4) .whose .grow', undefined, 0, -420); await phone.until("document.querySelector('.rooms').scrollTop > 200", 'the list to move');
    const [next_] = suggested('sean'); await call('/api/staff/job-fits', { method: 'POST', data: { customer: 'sean', action: 'skip', jobs: [next_] } }); await phone.news(); await phone.away(card(next_, 'sean'));
    await turn('sent'); assert.ok(await phone.run("document.querySelector('.room.here').getBoundingClientRect().top >= document.querySelector('.room-tabs').getBoundingClientRect().bottom - 1"), 'the next room begins at its first card');
    await turn('found'); const [last_] = suggested('sean'); await phone.click(at(card(last_, 'sean')), 'Skip'); await phone.said('Skipped: '); await phone.away(card(last_, 'sean')); await phone.until("document.querySelector('#app-toast').hidden", 'the moment to take it back is over'); await phone.quiet(); assert.equal(fit(last_, 'sean').state, 'skipped');
    await phone.click(tile('conor') + ' .open'); await phone.sees(chosenRing('conor')); await phone.quiet(); await phone.fine('one customer'); await phone.click('.goal.all .round'); await phone.sees('.rules'); await phone.fine('goals and rules', '.sheet'); await phone.press('Escape'); await phone.gone('dialog');
    // The rooms do not open: why, and a way to try again.
    browser.answer('owner', 'GET /api/staff/app/rooms', 503, { error: 'The server is busy. Try again.' }); await phone.reload(); await phone.sees('.rooms', 'The rooms do not open'); await phone.sees('.rooms', 'The server is busy. Try again.'); browser.answer('owner', 'GET /api/staff/app/rooms');
    pressed.push('Try again'); await phone.click('.rooms button', 'Try again'); await phone.sees('.slot'); await phone.gone('.rooms', 'The rooms do not open'); quietly(phone); await phone.close();
    said('A tablet and a phone: every room in light and dark, the finger, the way back when the rooms do not open');

    // ---------- Nothing was left out ----------
    // Every button that the page can draw was pressed above. "Open the form" is only there on a computer of the team, where the form stands beside the page. "Add a computer" is pressed in check-app-install.mjs, the two ways back to the usual order in check-app-order.mjs.
    const drawn = [...(await readFile('dist/staff-app-rooms.js', 'utf8')).matchAll(/\b(?:button|write|facts|round|sure)\(([^\n]{0,260})/g)].flatMap(([, rest]) => [...rest.split(/, (?:'(?:main|soft|link)'|look|async|\(\) =>|rules)/)[0].matchAll(/'([A-Z][^']+)'/g)].map(([, text]) => text));
    assert.deepEqual([...new Set(drawn)].filter((text) => !['Open the form', 'Add a computer', 'Best first', 'Longest wait first'].includes(text) && !/[.?]$|^Did you|^Real forms for|^It is written|^The form of/.test(text) && !pressed.some((one) => one.includes(text))), [], 'every button was pressed');
    quietly(page);
  } finally { clearInterval(calls); await browser.close(); }
}
