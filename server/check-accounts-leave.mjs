// Accounts without a service leave (server/accounts.mjs, docs/DATABASE-PAGE.md): the person deletes their own, an owner deletes one on the Database page, and one that nobody used for as
// long as an owner chose goes by itself. Each has a day, 28 days later, and until then it stays when somebody wants that. A customer's request still waits for an owner.
// On a made-up site with a clock that this check sets. Nobody in it is real.
import assert from 'node:assert/strict';
import { inside, makeWorld, worker } from '../scripts/data-world.mjs';

const RealDate = Date, DAY = 86400000;
let clock = RealDate.UTC(2026, 11, 30, 10);
globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(clock); } static now() { return clock; } };
globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);
const iso = (days = 0) => new Date(clock + days * DAY).toISOString(), dayOf = (days = 0) => iso(days).slice(0, 10);

const site = await makeWorld(['use']);
const { env, call, rows, row, add, put, mails } = site;
const DATA = '/api/staff/data/', WISH = '/api/application-service/deletion';
const leaves = (id) => row('SELECT how, goes_on AS goesOn, by_email AS byEmail FROM service_deletion_requests WHERE candidate_id = ?', id);
const there = (id) => Boolean(row('SELECT 1 AS yes FROM candidates WHERE id = ?', id));
const logged = (id) => rows("SELECT action FROM staff_activity WHERE candidate_id = ? AND (action LIKE '%ccount%') ORDER BY rowid", id).map((one) => one.action).filter((action) => !/opened|service activated/.test(action));
const accounts = (query = '', who = 'owner') => call(DATA + 'list?kind=account' + query, { who });
const items = (...ids) => ({ data: { items: ids.map((id) => ({ kind: 'account', id })) } });
const one = async (id) => (await call(DATA + 'one?kind=account&id=' + id)).record;
function person(id, { signed = -400, used = null, name = id[0].toUpperCase() + id.slice(1) + ' Account' } = {}) {
  add('candidates', { id, email: id + '@example.com', created_at: iso(signed), used_on: used === null ? null : dayOf(used) });
  add('candidate_profiles', { candidate_id: id, name, location: 'Cork', education_level: '', target_roles: '', skills: '', employment_preferences: '', updated_at: iso(signed) });
  add('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: id + '.pdf', bytes: 900, created_at: iso(signed) });
  site.files.set('candidate-cvs/cv-' + id, 'PDF of ' + id);
}
// One run of the five-minute clock, at this time of the day. Answers how many database calls it made.
async function run(hour, minute, cron = '*/5 * * * *') {
  clock = Math.floor(clock / DAY) * DAY + (hour * 60 + minute) * 60000;
  const waits = [];
  site.count.calls = 0;
  await worker.scheduled({ cron, scheduledTime: clock }, env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.ok(site.count.calls <= 50, `the run at ${hour}:${minute} makes ${site.count.calls} database calls, and the Free plan allows 50`);
  return site.count.calls;
}
const later = (days) => { clock += days * DAY; };
const mailsTo = (id) => mails.filter((mail) => mail.to === id + '@example.com');

// ---------- They delete their own account ----------
{
  put("UPDATE candidates SET used_on = NULL WHERE id = 'ben'");
  add('application_permissions', { candidate_id: 'ben', mode: 'paused', revision: 3, cv_id: 'cv-ben', profile_json: '{"name":"Ben Customer"}', updated_at: iso(-20) });
  await call('/api/account', { method: 'POST', data: {}, who: 'ben' });
  assert.equal(row("SELECT used_on AS day FROM candidates WHERE id = 'ben'").day, '2026-12-30', 'opening the dashboard is noted by its day');
  let details = await call('/api/me/details', { who: 'ben' });
  assert.deepEqual([details.deletion, details.goesOn, details.served], [false, null, false]);
  await call(WISH, { data: {}, who: 'ben' }, 422);
  assert.equal(leaves('ben'), undefined, 'nothing happens without the tick');

  mails.length = 0;
  assert.deepEqual(await call(WISH, { data: { confirm: true }, who: 'ben' }, 202), { requested: true });
  assert.deepEqual(leaves('ben'), { how: 'self', goesOn: '2027-01-27', byEmail: null });
  assert.equal(mailsTo('ben').length, 1, 'they are told at once, by email');
  assert.equal(mailsTo('ben')[0].subject, 'Your GradHarbour account will be deleted on 27 January 2027');
  assert.match(mailsTo('ben')[0].text, /^Hi Ben,\n\nYou asked us to delete your account\. On 27 January 2027 it goes, with your CV, your details and your messages\.\n\nChanged your mind\? Log in before that day and press “Keep my account”\.\n\nhttps:\/\/gradharbour\.example\/dashboard#your-data\n/);
  details = await call('/api/me/details', { who: 'ben' });
  assert.deepEqual([details.deletion, details.goesOn, details.service.mode], [true, '2027-01-27', 'paused'], 'nothing else is touched, so keeping it brings everything back');
  await call(WISH, { data: { confirm: true }, who: 'ben' }, 202);
  assert.equal(mailsTo('ben').length, 1, 'pressed twice, it is one wish and one email');
  assert.equal((await call('/api/me/details', { method: 'PUT', data: { values: { city: 'Cork' } }, who: 'ben' }, 409)).error, 'This account is being deleted, so nothing is changed any more.');
  await call('/api/account', { method: 'POST', data: {}, who: 'ben' });
  assert.equal(leaves('ben').how, 'self', 'looking at the dashboard again does not take the wish back');

  // The team sees it, and cannot take the wish back.
  const { rows: gone, states } = await accounts('&place=deleted');
  assert.deepEqual([gone.map(({ id, state, place }) => [id, state, place]), states], [[['ben', 'self', 'deleted']], { self: 1 }]);
  assert.ok(!(await accounts()).rows.some(({ id }) => id === 'ben'), 'it is not in use any more');
  assert.deepEqual((await one('ben')).put, { at: iso(), by: '', how: 'self', until: '2027-01-27' });
  assert.deepEqual((await call(DATA + 'restore', items('ben'))).left, [{ kind: 'account', id: 'ben', why: 'They deleted the account themselves. Only they can keep it, in their own dashboard.' }]);
  assert.ok(leaves('ben'));

  assert.deepEqual(await call(WISH, { data: { keep: true }, who: 'ben' }), { requested: false });
  details = await call('/api/me/details', { who: 'ben' });
  assert.deepEqual([details.deletion, details.goesOn, details.service.mode, leaves('ben')], [false, null, 'paused', undefined]);
  await call(WISH, { data: { keep: true }, who: 'ben' });
  assert.deepEqual(logged('ben'), ['Account kept'], 'it stands in their history once');
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = 'ben' AND action = 'Data deletion requested'").n, 2, 'and is not written down as another wish to be deleted');
  console.log('PASS a person deletes their own account: a day, an email, and "Keep my account" brings everything back');
}

// ---------- A customer's request waits for an owner, as before ----------
{
  await call(WISH, { data: { confirm: true }, who: 'ada' }, 202);
  assert.deepEqual(leaves('ada'), { how: null, goesOn: null, byEmail: null });
  const details = await call('/api/me/details', { who: 'ada' });
  assert.deepEqual([details.deletion, details.goesOn, details.served, details.service.mode], [true, null, true, 'withdrawn']);
  assert.equal((await call(WISH, { data: { keep: true }, who: 'ada' }, 409)).error, 'Our team has your request already. Send us a message to keep your account.');
  assert.deepEqual((await call('/api/staff/application-service')).deletions.map(({ id }) => id), ['ada'], 'it is what the owner has to do');
  assert.equal(mailsTo('ada').length, 0);
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'ada'");
  put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'ada'");
  console.log('PASS a customer asks as before: applications stop, and an owner completes it');
}

// ---------- An owner deletes accounts on the Database page ----------
{
  person('cleo', { signed: -20, used: -3 });
  person('dan', { signed: -90, used: -40 });
  person('admin', { signed: -90, used: -1 }); // a teammate with an account of their own
  mails.length = 0;
  await call(DATA + 'delete', { ...items('cleo'), who: 'admin' }, 403);
  const { done, left } = await call(DATA + 'delete', items('cleo', 'dan', 'admin', 'ada'));
  assert.equal(done, 2);
  assert.deepEqual(left.map(({ id, why }) => [id, why]), [['admin', 'This is the account of a teammate, so it is not deleted here.'], ['ada', 'This is not there any more. Refresh the list.']], 'a teammate stays, and a customer is no account without a service');
  assert.deepEqual(leaves('cleo'), { how: 'team', goesOn: '2027-01-27', byEmail: 'owner@example.com' });
  assert.equal(mails.length, 0, 'nobody gets an email about it');
  assert.equal((await one('admin')).acts.delete, 'This is the account of a teammate, so it is not deleted here.');
  assert.deepEqual([(await one('cleo')).put, (await one('cleo')).acts.restore], [{ at: iso(), by: 'owner@example.com', how: 'team', until: '2027-01-27' }, true]);
  assert.deepEqual(logged('cleo'), ['Database: account deleted']);
  assert.deepEqual(logged('dan'), ['Database: account deleted']);
  const kind = (await call('/api/staff/data')).groups[0].kinds.find((some) => some.kind === 'account');
  assert.deepEqual([kind.n, kind.deleted, kind.archived, kind.shelf, kind.leave, kind.days], [2, 2, 0, 'delete', true, 28]);

  // Put back by the team, or kept by the person.
  assert.deepEqual(await call(DATA + 'restore', { ...items('cleo'), who: 'admin' }), { done: 1, left: [] });
  assert.equal(leaves('cleo'), undefined);
  assert.deepEqual(logged('cleo'), ['Database: account deleted', 'Database: account put back']);
  assert.equal((await call('/api/me/details', { who: 'dan' })).goesOn, '2027-01-27');
  await call(WISH, { data: { keep: true }, who: 'dan' });
  assert.equal(leaves('dan'), undefined);
  assert.deepEqual(await call(DATA + 'restore', items('dan')), { done: 0, left: [{ kind: 'account', id: 'dan', why: 'It is in use already.' }] });
  console.log('PASS an owner deletes accounts without a service: they have 28 days, no teammate and no customer among them, and go back in use');
}

// ---------- Who counts as unused ----------
const team = JSON.parse(JSON.stringify(await accounts())).rule;
{
  assert.deepEqual([team.months, team.days, team.choices.map(({ months }) => months)], [12, 28, [0, 3, 6, 12, 24]]);
  person('eve', { signed: -500 });                                 // from before: when they were last here stands in the log
  add('staff_activity', { actor_kind: 'customer', actor_id: 'eve', actor_email: 'eve@example.com', action: 'Account opened', subject_id: 'eve', occurred_at: iso(-100), candidate_id: 'eve' });
  person('finn', { signed: -500 });                                // never came back
  person('gail', { signed: -900, used: -800 });
  person('hugo', { signed: -500, used: -450 });                    // has a role
  add('matches', { id: 'hugo-m', candidate_id: 'hugo', company: 'Quay', role: 'Analyst', location: 'Cork', url: 'https://jobs.example.net/hugo', notes: '', decision: 'pending', created_at: iso(-450) });
  person('ines', { signed: -500, used: -450 });                    // a call to come
  add('intro_calls', { id: 'i-ines', name: 'Ines Account', email: 'ines@example.com', starts_at: iso(3), status: 'booked', created_at: iso(-1) });
  put("UPDATE candidates SET created_at = ?, used_on = ? WHERE id = 'admin'", iso(-500), dayOf(-480));
  put("UPDATE candidates SET created_at = ?, used_on = ? WHERE id = 'ada'", iso(-500), dayOf(-480)); // a customer
  const { rule } = await accounts();
  assert.deepEqual(rule.choices, [{ months: 0, n: 0 }, { months: 3, n: 3 }, { months: 6, n: 3 }, { months: 12, n: 3 }, { months: 24, n: 1 }], 'before the first night eve counts by the day she signed up');

  await call(DATA + 'unused', { data: { months: 6 }, who: 'admin' }, 403);
  for (const months of [1, '6', null, 6.5]) await call(DATA + 'unused', { data: { months } }, 422);
  assert.equal((await call(DATA + 'unused', { data: { months: 24 } })).rule.months, 24);
  assert.equal((await accounts('', 'admin')).rule.months, 24, 'an admin sees it');
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Unused accounts: go after 24 months'").n, 1);
  await call(DATA + 'unused', { data: { months: 24 } });
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Unused accounts:%'").n, 1, 'the same choice again is no news');
  await call(DATA + 'unused', { data: { months: 0 } });
  later(1);
  await run(4, 5);
  assert.equal(row("SELECT COUNT(*) AS n FROM service_deletion_requests").n, 0, 'never means never');
  assert.equal(row("SELECT used_on AS day FROM candidates WHERE id = 'eve'").day, dayOf(-101), 'older accounts have their day from the log now');
  assert.equal(row("SELECT used_on AS day FROM candidates WHERE id = 'finn'").day, dayOf(-501));
  await call(DATA + 'unused', { data: { months: 12 } });
  console.log('PASS who counts as unused: nobody of the team, no customer, nobody with roles or a call to come; an owner chooses the time, and never means never');
}

// ---------- The night, the email, and somebody who comes back ----------
{
  mails.length = 0;
  later(1);
  await run(4, 5);
  assert.deepEqual(rows('SELECT candidate_id AS id, how, goes_on AS goesOn FROM service_deletion_requests ORDER BY id'), [{ id: 'finn', how: 'unused', goesOn: dayOf(28) }, { id: 'gail', how: 'unused', goesOn: dayOf(28) }]);
  assert.deepEqual(rows("SELECT job, status FROM ops_runs WHERE job = 'accounts' ORDER BY started_at DESC LIMIT 1"), [{ job: 'accounts', status: 'ok' }], 'the run is recorded, so it is missed when it does not come');
  await run(4, 10);
  const mail = mailsTo('finn')[0];
  assert.ok(mail && mailsTo('gail').length === 1, 'the next run of the clock sends the emails');
  const [, month, dayNo] = dayOf(28).split('-'), words = Number(dayNo) + ' ' + ['January', 'February'][month - 1] + ' 2027';
  assert.equal(mail.subject, 'We will delete your unused GradHarbour account on ' + words);
  assert.match(mail.text, new RegExp('^Hi Finn,\\n\\nNobody has logged in to your GradHarbour account for a long time, and you have no service with us\\. So we delete it on ' + words
    + ', with your CV, your details and your messages\\.\\n\\nTo keep it, log in before that day\\. That is all you have to do\\.\\n\\nhttps://gradharbour\\.example/dashboard\\n'));
  await run(4, 5);
  assert.equal(mailsTo('finn').length, 1, 'nobody is told twice');
  assert.deepEqual((await accounts('&place=deleted')).states, { unused: 2 });

  // finn opens the dashboard. The page asks for the details at the same moment, and says nothing of a deletion.
  assert.equal((await call('/api/me/details', { who: 'finn' })).deletion, false);
  await call('/api/account', { method: 'POST', data: {}, who: 'finn' });
  assert.equal(leaves('finn'), undefined, 'logging in keeps the account');
  assert.deepEqual(logged('finn'), ['Unused account: will be deleted', 'Account kept']);
  later(1);
  await run(4, 5);
  assert.equal(leaves('finn'), undefined, 'finn was here, so nobody asks again');
  console.log('PASS an unused account gets a day and an email, and logging in keeps it');
}

// ---------- The day has come ----------
{
  person('kim', { signed: -30, used: -20 });
  person('lea', { signed: -30, used: -20 });
  await call(WISH, { data: { confirm: true }, who: 'kim' }, 202);
  await call(DATA + 'delete', items('lea'));
  // finn's wish comes on the last day: it goes first, although it is the newest.
  const day = leaves('kim').goesOn;
  put('UPDATE service_deletion_requests SET goes_on = ?', dayOf(27));
  later(26);
  for (const minute of [15, 25, 35]) await run(4, minute);
  assert.ok(['kim', 'lea', 'gail'].every(there), 'nobody goes a day too early');
  assert.ok(day > dayOf());
  later(1);
  await run(3, 55);
  await run(6, 5);
  assert.ok(['kim', 'lea', 'gail'].every(there), 'only in the quiet hours');
  put("DELETE FROM automation_state WHERE key = 'tick_done'");
  await run(4, 10);
  assert.ok(['kim', 'lea', 'gail'].every(there) && row("SELECT 1 AS yes FROM automation_state WHERE key = 'tick_done'"), 'every second run stays with the automations');
  await run(4, 15);
  assert.deepEqual(['kim', 'lea', 'gail'].map(there), [false, true, true], 'one at a time, and whoever asked for it first');
  assert.ok(!site.files.has('candidate-cvs/cv-kim'), 'with the CV');
  put("UPDATE service_mail SET sent_at = NULL WHERE candidate_id = 'gail'"); // the email about it never went
  await run(4, 25);
  await run(4, 35);
  assert.deepEqual(['lea', 'gail'].map(there), [false, true], 'nobody unused goes without having been told');
  put("DELETE FROM automation_state WHERE key = 'tick_done'");
  await run(4, 45);
  assert.ok(row("SELECT 1 AS yes FROM automation_state WHERE key = 'tick_done'"), 'nothing to do, so the automations have the run');
  later(1);
  await run(4, 5);
  assert.equal(leaves('gail')?.goesOn, dayOf(28), 'gail is asked again, with a new day');
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Account deleted on its day'").n, 2);
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = 'kim' OR subject_id = 'kim' OR actor_id = 'kim' OR details LIKE '%kim%'").n, 0, 'the log does not name them');
  console.log('PASS on its day an account goes with everything of theirs: at night, one at a time, never without the email');
}

// ---------- What is in the way ----------
{
  person('mia', { signed: -30, used: -20 });
  person('noa', { signed: -30, used: -20 });
  await call(DATA + 'delete', items('mia', 'noa'));
  put("UPDATE service_deletion_requests SET goes_on = ?, requested_at = CASE candidate_id WHEN 'mia' THEN ? ELSE ? END WHERE candidate_id IN ('mia', 'noa')", dayOf(0), iso(-30), iso(-29));
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'gail'");
  // A confirmation picture that the file store does not give up just now.
  add('matches', { id: 'mia-m', candidate_id: 'mia', company: 'Quay', role: 'Analyst', location: 'Cork', url: 'https://jobs.example.net/mia', notes: '', decision: 'pending', created_at: iso(-20) });
  add('applydesk_cloud_sessions', { id: 'cloud-mia', match_id: 'mia-m', candidate_id: 'mia', context_id: 'context-mia', state: 'closed', started_by: 'owner@example.com', last_activity_at: iso(-20), created_at: iso(-20), updated_at: iso(-20), closed_at: iso(-20), proof_key: 'applydesk-proof/mia/x.jpg' });
  const remove = env.BUCKET.delete;
  env.BUCKET.delete = async (key) => { if (String(key).includes('mia')) throw new Error('Not now.'); return remove(key); };
  await run(4, 15);
  assert.equal(leaves('mia').goesOn, dayOf(1), 'it is tried again the next day');
  await run(4, 25);
  assert.deepEqual([there('mia'), there('noa')], [true, false], 'and the next one goes');
  const alerts = async () => { await call('/api/staff/alerts', { method: 'POST', data: {} }); return (await call('/api/staff/alerts')).alerts.filter(({ title }) => /deletion request/.test(title)).map(({ title }) => title); };
  const waiting = async () => (await call('/api/staff/application-service')).deletions.map(({ id }) => id);
  assert.deepEqual([await alerts(), await waiting()], [[], []], 'until day 31 it is nobody\'s to do');
  later(2);
  await run(3, 15, '15 * * * *');
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_tasks WHERE title LIKE 'Deletion request waiting%'").n, 0, 'the task for day 21 is only for a request that waits for an owner');
  assert.deepEqual([(await alerts()).length, await waiting()], [1, ['mia']], 'after that an owner sees it');
  env.BUCKET.delete = remove;
  clock = Math.floor(clock / DAY) * DAY + 10 * 3600000;
  await call(DATA + 'leave', { data: { id: 'mia', email: 'mia@example.com' } });
  assert.equal(there('mia'), false, 'and can do it by hand');
  console.log('PASS what cannot go is tried again every night, and after 31 days an owner sees it');
}

// ---------- Somebody gets a service after all ----------
{
  person('oli', { signed: -30, used: -20 });
  person('pia', { signed: -30, used: -20 });
  await call(DATA + 'delete', items('oli'));
  await call(WISH, { data: { confirm: true }, who: 'pia' }, 202);
  for (const id of ['oli', 'pia']) await call('/api/staff/candidates/' + id + '/services', { data: { service: 'application-support', purchasedOn: dayOf(), expiresOn: dayOf(30), note: '' } }, 201);
  assert.equal(leaves('oli'), undefined, 'a customer has no day');
  assert.deepEqual(leaves('pia'), { how: 'self', goesOn: null, byEmail: null }, 'who asked to be deleted has still asked: an owner decides');
  assert.deepEqual((await call('/api/staff/application-service')).deletions.map(({ id }) => id), ['pia']);
  console.log('PASS a service makes a customer of an account that was to go');
}

// ---------- What the pages hear ----------
for (const [action, page] of [['Account kept', true], ['Unused account: will be deleted', true], ['Database: account deleted', true], ['Unused accounts: go after 6 months', false], ['Account deleted on its day', false]]) {
  const area = inside.area(action);
  assert.deepEqual([area.area, area.page, area.unknown], ['other', page, undefined], action);
}
console.log('PASS the lists of the team and the page of the person hear of all of it');
