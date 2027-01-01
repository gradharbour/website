// Accounts without a service (server/accounts.mjs, docs/DATABASE-PAGE.md). Nothing happens to one by itself: the team keeps, churns or deletes it, and the person can leave for now or delete it.
// A deleted one has a day, 28 days later, and until then it stays when somebody wants that. A customer's request still waits for an owner.
// On a made-up site with a clock that this check sets. Nobody in it is real.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { inside, makeWorld, worker } from '../scripts/data-world.mjs';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

const RealDate = Date, DAY = 86400000;
let clock = RealDate.UTC(2026, 11, 30, 10);
globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(clock); } static now() { return clock; } };
globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);
const iso = (days = 0) => new Date(clock + days * DAY).toISOString(), dayOf = (days = 0) => iso(days).slice(0, 10);

const site = await makeWorld(['use']);
const { env, call, rows, row, add, put, mails } = site;
const DATA = '/api/staff/data/', WISH = '/api/application-service/deletion';
const leaves = (id) => row('SELECT how, goes_on AS goesOn, by_email AS byEmail FROM service_deletion_requests WHERE candidate_id = ?', id);
const stands = (id) => { const one = row('SELECT standing, standing_by AS by, standing_at AS at FROM candidates WHERE id = ?', id); return one.standing || one.by || one.at ? [one.standing, one.by, one.at] : null; };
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

// ---------- The other checks ask for the five-minute job's own work at any time of the day ----------
{
  for (let minute = 0; minute < 1440; minute += 1) {
    const { cron, scheduledTime } = fiveMinutes(RealDate.UTC(2027, 0, 1, 0, minute, 30)), at = new RealDate(scheduledTime);
    assert.ok(cron === '*/5 * * * *' && at.getUTCMinutes() % 10 < 5, at.toISOString() + ' can be a turn of the accounts that leave');
  }
  // Nobody writes the clock as it stands into that job again: such a check fails from 04:05 to 04:09 UTC, and only then.
  const own = new Set(['server/check-accounts-leave.mjs', 'scripts/five-minutes.mjs']), seen = [];
  for (const folder of ['server/', 'scripts/', 'applyjet/tests/gradharbour/']) for (const name of readdirSync(folder)) {
    if (!name.endsWith('.mjs') || own.has(folder + name) || (folder === 'server/' && !name.startsWith('check-'))) continue;
    if (/cron: '\*\/5 \* \* \* \*'(?: \}|, scheduledTime: Date\.now\(\))/.test(readFileSync(folder + name, 'utf8'))) seen.push(folder + name);
  }
  assert.deepEqual(seen, [], 'these take fiveMinutes() of scripts/five-minutes.mjs');
}
const mailsTo = (id) => mails.filter((mail) => mail.to === id + '@example.com'), warned = (id) => mailsTo(id).filter(({ subject }) => /^We will delete/.test(subject));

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
  for (const act of ['keep', 'restore']) assert.deepEqual(await call(DATA + act, items('ben')), { done: 0, left: [{ kind: 'account', id: 'ben', why: 'They deleted the account themselves. Only they can keep it, in their own dashboard.' }] });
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
  const { done, left, rows: now } = await call(DATA + 'delete', items('cleo', 'dan', 'admin', 'ada'));
  assert.equal(done, 2);
  assert.deepEqual(left.map(({ id, why }) => [id, why]), [['admin', 'This is the account of a teammate, so it is not deleted here.'], ['ada', 'This is not there any more. Refresh the list.']], 'a teammate stays, and a customer is no account without a service');
  assert.deepEqual(now.map(({ id, state, place, sub }) => [id, state, place, sub]).sort(), [['cleo', 'team', 'deleted', 'Goes on 27 Jan 2027 · cleo@example.com · Cork'], ['dan', 'team', 'deleted', 'Goes on 27 Jan 2027 · dan@example.com · Cork']], 'the page is told how they stand now');
  assert.deepEqual(leaves('cleo'), { how: 'team', goesOn: '2027-01-27', byEmail: 'owner@example.com' });
  assert.equal((await one('admin')).acts.delete, 'This is the account of a teammate, so it is not deleted here.');
  assert.deepEqual([(await one('cleo')).put, (await one('cleo')).acts], [{ at: iso(), by: 'owner@example.com', how: 'team', until: '2027-01-27' },
    { archive: 'Keep it first.', delete: 'It is deleted already.', restore: true, erase: 'Open the account and press “Delete account for good…”.', keep: true }]);
  assert.deepEqual(logged('cleo'), ['Database: account deleted']);
  const kind = (await call('/api/staff/data')).groups[0].kinds.find((some) => some.kind === 'account');
  assert.deepEqual([kind.n, kind.deleted, kind.archived, kind.shelf, kind.leave, kind.days], [2, 2, 0, 'churn', true, 28]);

  // They hear of it ten minutes later, so a slip is taken back before that.
  await run(10, 5);
  assert.deepEqual([mailsTo('cleo'), mailsTo('dan')], [[], []]);
  assert.equal((await call(DATA + 'restore', { ...items('cleo'), who: 'admin' })).done, 1);
  assert.deepEqual([leaves('cleo'), stands('cleo')], [undefined, null]);
  assert.deepEqual(logged('cleo'), ['Database: account deleted', 'Database: account put back']);
  await run(10, 15);
  assert.equal(mailsTo('cleo').length, 0, 'taken back in time, it is no news');
  assert.equal(warned('dan').length, 1);
  assert.equal(mailsTo('dan')[0].subject, 'We will delete your GradHarbour account on 27 January 2027');
  assert.match(mailsTo('dan')[0].text, /^Hi Dan,\n\nYou have an account with us but no service, so we delete the account on 27 January 2027, with your CV, your details and your messages\.\n\nTo keep it, log in before that day\. That is all you have to do\.\n\nhttps:\/\/gradharbour\.example\/dashboard\n/);
  await run(10, 25);
  assert.equal(warned('dan').length, 1, 'nobody is told twice');

  // dan opens the dashboard. The page asks for the details at the same moment, and says nothing of a deletion.
  assert.equal((await call('/api/me/details', { who: 'dan' })).deletion, false);
  await call('/api/account', { method: 'POST', data: {}, who: 'dan' });
  assert.deepEqual([leaves('dan'), stands('dan')], [undefined, null], 'logging in keeps the account');
  assert.deepEqual(logged('dan'), ['Database: account deleted', 'Account kept']);
  assert.deepEqual(await call(DATA + 'restore', items('dan')), { done: 0, left: [{ kind: 'account', id: 'dan', why: 'It is in use already.' }] });

  // The team can keep it too, without the owner.
  await call(DATA + 'delete', items('dan'));
  const kept = await call(DATA + 'keep', { ...items('dan'), who: 'admin' });
  assert.deepEqual([kept.done, kept.rows.map(({ state, place }) => [state, place]), leaves('dan'), stands('dan')], [1, [['kept', null]], undefined, ['kept', 'admin@example.com', iso()]]);
  await run(10, 45);
  assert.equal(warned('dan').length, 1);
  console.log('PASS an owner deletes accounts without a service: they have 28 days and an email, no teammate and no customer among them, and they stay when somebody wants that');
}

// ---------- The team keeps and churns ----------
{
  person('eve', { signed: -3 });
  person('finn', { signed: -500 });
  person('ella', { signed: -3 });
  mails.length = 0;
  const stood = (await accounts()).rows.find(({ id }) => id === 'eve').state; // the list counts the days by the clock of the database
  let answer = await call(DATA + 'archive', { ...items('eve', 'finn', 'ada'), who: 'admin' });
  assert.deepEqual([answer.done, answer.left.map(({ id }) => id), answer.rows.map(({ id, state, place }) => [id, state, place]).sort()], [2, ['ada'], [['eve', 'churned', 'archived'], ['finn', 'churned', 'archived']]]);
  assert.deepEqual([stands('eve'), leaves('eve')], [['churned', 'admin@example.com', iso()], undefined]);
  assert.deepEqual((await accounts('&place=archived')).states, { churned: 2 });
  assert.deepEqual([(await one('eve')).put, (await one('eve')).acts], [{ at: iso(), by: 'admin@example.com', how: 'churned', until: null },
    { archive: 'It is churned already.', delete: true, restore: true, erase: 'Open the account and press “Delete account for good…”.', keep: true }]);
  assert.deepEqual(await call(DATA + 'archive', items('eve')), { done: 0, left: [{ kind: 'account', id: 'eve', why: 'It is churned already.' }] });
  assert.deepEqual(logged('eve'), ['Database: account churned']);

  // Nobody writes to them by a clock, and nothing of theirs is lost.
  for (const id of ['eve', 'finn', 'cleo', 'ella']) add('service_mail', { id: 'welcome-' + id, candidate_id: id, kind: 'welcome', next_at: iso(-1) });
  await run(11, 5);
  await inside.reminders(env.DB); // the Monday run makes them
  await run(7, 0, '0 7 * * *');
  await run(12, 5);
  assert.deepEqual(['eve', 'finn', 'cleo'].map((id) => mailsTo(id).length > 0), [false, false, true], 'no welcome and no reminder');
  assert.deepEqual(rows("SELECT candidate_id AS id FROM service_mail WHERE kind = 'onboarding' AND candidate_id IN ('eve', 'ella')"), [{ id: 'ella' }], 'and no reminder is made that would go when they are back');
  put("DELETE FROM service_mail WHERE id LIKE 'welcome-%' OR id LIKE 'onboarding-%'");
  assert.ok(site.files.has('candidate-cvs/cv-eve') && there('eve'));

  // Taken back, kept, and churned again. "Undo" gives back what stood there before.
  await call(DATA + 'restore', items('eve'));
  assert.deepEqual([stands('eve'), (await accounts()).rows.find(({ id }) => id === 'eve').state], [null, stood]);
  answer = await call(DATA + 'keep', items('eve'));
  assert.deepEqual([answer.done, stands('eve'), answer.rows[0].state, answer.rows[0].place], [1, ['kept', 'owner@example.com', iso()], 'kept', null]);
  const { fields, acts } = await one('eve');
  assert.deepEqual([fields.filter(({ label }) => /^Kept/.test(label)).map(({ value }) => value), acts.keep, acts.archive, acts.restore], [['owner@example.com', iso()], 'It is kept already.', true, true]);
  assert.deepEqual((await call(DATA + 'keep', items('eve'))).left.map(({ why }) => why), ['It is kept already.']);
  await call(DATA + 'delete', items('eve', 'finn'));
  assert.deepEqual((await one('eve')).fields.filter(({ label }) => /^Kept/.test(label)), [], 'one that is deleted is not called kept');
  answer = await call(DATA + 'restore', items('eve', 'finn'));
  assert.deepEqual(answer.rows.map(({ id, state, place }) => [id, state, place]).sort(), [['eve', 'kept', null], ['finn', 'churned', 'archived']], 'each as it was');
  assert.deepEqual([stands('eve')[1], stands('finn')[1]], ['owner@example.com', 'admin@example.com']);

  // Whoever opens their dashboard again is back.
  await call('/api/account', { method: 'POST', data: {}, who: 'finn' });
  assert.deepEqual([stands('finn'), logged('finn').at(-1)], [null, 'Account in use again']);
  await call('/api/account', { method: 'POST', data: {}, who: 'finn' });
  assert.equal(logged('finn').filter((action) => action === 'Account in use again').length, 1);
  await call('/api/account', { method: 'POST', data: {}, who: 'eve' });
  assert.equal(stands('eve')[0], 'kept', 'one that is kept stays kept');
  console.log('PASS the team keeps and churns accounts, and takes it back: a churned one gets no email by itself and is back when they log in');
}

// ---------- They leave for now ----------
{
  person('gail', { signed: -40, used: -2 });
  add('funnel_leads', { id: 'l-gail', name: 'Gail Account', email: 'Gail@example.com', country: 'IE', visa_type: 'eu', target_role: 'Analyst', blocker: 'no_replies', recommended_service: 'application-support', score: 60, consent_version: '1', status: 'new', source: 'fit-check',
    marketing_opt_in: 1, created_at: iso(-40), updated_at: iso(-40) });
  add('crm_people', { id: 'p-gail', first_name: 'Gail', last_name: 'Account', email: 'gail@example.com', candidate_id: 'gail', kind: 'graduate', source: 'account', consent: 'opt_in', consent_at: iso(-40), consent_note: 'Fit check',
    created_by: 'owner@example.com', created_at: iso(-40), updated_by: 'owner@example.com', updated_at: iso(-40), lifecycle: 'lead' });
  add('mail_drafts', { id: 'd-gail', source_key: 'test:gail', kind: 'nudge', to_email: 'gail@example.com', subject: 'Tips', body: 'Hello', marketing: 1, state: 'draft', created_at: iso(-1) });
  assert.deepEqual(await call(WISH, { data: { leave: true }, who: 'gail' }), { left: true });
  assert.deepEqual([stands('gail'), leaves('gail'), logged('gail')], [['churned', 'self', iso()], undefined, ['Account left for now']]);
  assert.deepEqual([row("SELECT marketing_opt_in AS n FROM funnel_leads WHERE id = 'l-gail'").n, row("SELECT consent FROM crm_people WHERE id = 'p-gail'").consent, row("SELECT state FROM mail_drafts WHERE id = 'd-gail'").state], [0, 'none', 'discarded'], 'no more tips and offers either');
  await call(WISH, { data: { leave: true }, who: 'gail' });
  assert.deepEqual(logged('gail'), ['Account left for now'], 'pressed twice, it is one step');
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = 'gail' AND action = 'Data deletion requested'").n, 0, 'and the log does not call it a wish to be deleted');

  // The team sees it. It cannot bring them back, but an owner can delete the account, and take that back.
  assert.deepEqual((await accounts('&place=archived')).rows.map(({ id, state }) => [id, state]), [['gail', 'left']]);
  assert.deepEqual((await one('gail')).put, { at: iso(), by: 'self', how: 'left', until: null });
  for (const act of ['keep', 'restore']) assert.deepEqual((await call(DATA + act, items('gail'))).left.map(({ why }) => why), ['They left by themselves, and are back as soon as they log in.']);
  await call(DATA + 'delete', items('gail'));
  assert.equal(leaves('gail').how, 'team');
  const answer = await call(DATA + 'keep', items('gail'));
  assert.deepEqual([answer.rows.map(({ state, place }) => [state, place]), stands('gail').slice(0, 2)], [[['left', 'archived']], ['churned', 'self']], 'the deletion is off, and they are still gone');
  await call('/api/account', { method: 'POST', data: {}, who: 'gail' });
  assert.deepEqual([stands('gail'), logged('gail').at(-1)], [null, 'Account in use again']);

  // One that is being deleted cannot leave as well, and a customer writes to the team.
  await call(WISH, { data: { confirm: true }, who: 'gail' }, 202);
  await call(WISH, { data: { leave: true }, who: 'gail' });
  assert.deepEqual([leaves('gail').how, stands('gail')], ['self', null]);
  await call(WISH, { data: { keep: true }, who: 'gail' });
  assert.equal((await call(WISH, { data: { leave: true }, who: 'ada' }, 409)).error, 'You have a service with us, or had one. Send our team a message.');
  assert.equal(stands('ada'), null);
  console.log('PASS a person leaves for now: nothing is lost, nobody writes to them any more, and logging in brings them back');
}

// ---------- Nothing goes by itself ----------
{
  person('hugo', { signed: -900 });
  add('staff_activity', { actor_kind: 'customer', actor_id: 'hugo', actor_email: 'hugo@example.com', action: 'Account opened', subject_id: 'hugo', occurred_at: iso(-800), candidate_id: 'hugo' });
  person('ines', { signed: -900 });
  later(1);
  await run(4, 5);
  assert.deepEqual([rows('SELECT candidate_id FROM service_deletion_requests'), stands('hugo'), stands('ines')], [[], null, null], 'an account that nobody used for years stays until somebody decides');
  assert.deepEqual(['hugo', 'ines'].map((id) => row('SELECT used_on AS day FROM candidates WHERE id = ?', id).day), [dayOf(-801), dayOf(-901)], 'the night notes when an older account was last used');
  assert.deepEqual(rows("SELECT job, status FROM ops_runs WHERE job = 'accounts' ORDER BY started_at DESC LIMIT 1"), [{ job: 'accounts', status: 'ok' }], 'the run is recorded, so it is missed when it does not come');
  console.log('PASS no account is churned or deleted by itself, however long nobody used it');
}

// ---------- The day has come ----------
{
  person('kim', { signed: -30, used: -20 });
  person('lea', { signed: -30, used: -20 });
  mails.length = 0;
  await run(10, 0);
  await call(DATA + 'delete', items('ines', 'lea'));
  await run(10, 15);
  assert.deepEqual([warned('lea').length, warned('ines').length], [1, 1]);
  await call(WISH, { data: { confirm: true }, who: 'kim' }, 202); // the wish comes last, and goes first
  const day = leaves('kim').goesOn;
  put('UPDATE service_deletion_requests SET goes_on = ?', dayOf(27));
  later(26);
  for (const minute of [15, 25, 35]) await run(4, minute);
  assert.ok(['kim', 'lea', 'ines'].every(there), 'nobody goes a day too early');
  assert.ok(day > dayOf());
  later(1);
  await run(3, 55);
  await run(6, 5);
  assert.ok(['kim', 'lea', 'ines'].every(there), 'only in the quiet hours');
  put("DELETE FROM automation_state WHERE key = 'tick_done'");
  await run(4, 10);
  assert.ok(['kim', 'lea', 'ines'].every(there) && row("SELECT 1 AS yes FROM automation_state WHERE key = 'tick_done'"), 'every second run stays with the automations');
  await run(4, 15);
  assert.deepEqual(['kim', 'lea', 'ines'].map(there), [false, true, true], 'one at a time, and whoever asked for it first');
  assert.ok(!site.files.has('candidate-cvs/cv-kim'), 'with the CV');
  put("UPDATE service_mail SET sent_at = NULL WHERE candidate_id = 'lea'"); // the email about it never went
  await run(4, 25);
  await run(4, 35);
  assert.deepEqual(['lea', 'ines'].map(there), [true, false], 'nobody goes by the team without having been told');
  put("DELETE FROM automation_state WHERE key = 'tick_done'");
  await run(4, 45);
  assert.ok(row("SELECT 1 AS yes FROM automation_state WHERE key = 'tick_done'"), 'nothing to do, so the automations have the run');
  later(1);
  await run(4, 5);
  assert.equal(leaves('lea')?.goesOn, dayOf(28), 'lea has a new day, and gets a new email');
  await run(4, 20);
  assert.equal(warned('lea').length, 2);
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Account deleted on its day'").n, 2);
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = 'kim' OR subject_id = 'kim' OR actor_id = 'kim' OR details LIKE '%kim%'").n, 0, 'the log does not name them');
  console.log('PASS on its day an account goes with everything of theirs: at night, one at a time, never without the email');
}

// ---------- What is in the way ----------
{
  person('mia', { signed: -30, used: -20 });
  person('noa', { signed: -30, used: -20 });
  await call(DATA + 'delete', items('mia', 'noa'));
  put("UPDATE service_mail SET sent_at = next_at WHERE candidate_id IN ('mia', 'noa')");
  put("UPDATE service_deletion_requests SET goes_on = ?, requested_at = CASE candidate_id WHEN 'mia' THEN ? ELSE ? END WHERE candidate_id IN ('mia', 'noa')", dayOf(0), iso(-30), iso(-29));
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'lea'");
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
  person('quin', { signed: -30, used: -20 });
  person('rae', { signed: -30, used: -20 });
  await call(DATA + 'delete', items('oli'));
  await call(WISH, { data: { confirm: true }, who: 'pia' }, 202);
  await call(DATA + 'archive', items('quin'));
  await call(DATA + 'keep', items('rae'));
  for (const id of ['oli', 'pia', 'quin', 'rae']) await call('/api/staff/candidates/' + id + '/services', { data: { service: 'application-support', purchasedOn: dayOf(), expiresOn: dayOf(30), note: '' } }, 201);
  assert.equal(leaves('oli'), undefined, 'a customer has no day');
  assert.deepEqual(leaves('pia'), { how: 'self', goesOn: null, byEmail: null }, 'who asked to be deleted has still asked: an owner decides');
  assert.deepEqual((await call('/api/staff/application-service')).deletions.map(({ id }) => id), ['pia']);
  assert.deepEqual([stands('quin'), stands('rae')], [null, null], 'and no mark: a customer stands in every list');
  // The service comes in the very moment somebody decides about the account, or while it has its day.
  for (const act of ['archive', 'keep', 'delete']) assert.equal((await inside.decides(env.DB, JSON.stringify(['rae']), act, { email: 'owner@example.com' }, iso()).count.run()).meta.changes, 0, act);
  assert.deepEqual([stands('rae'), leaves('rae')], [null, undefined]);
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at, how, goes_on, by_email) VALUES ('oli', ?, 'team', ?, 'owner@example.com')", iso(-30), dayOf());
  add('service_mail', { id: 'going-oli', candidate_id: 'oli', kind: 'going', next_at: iso(-29), sent_at: iso(-29) });
  await run(4, 15);
  assert.ok(there('oli'), 'a customer never goes by the clock');
  // One that slipped through is found at night.
  put("UPDATE candidates SET standing = 'churned', standing_by = 'owner@example.com', standing_at = ? WHERE id = 'quin'", iso());
  later(1);
  await run(4, 5);
  assert.deepEqual([stands('quin'), leaves('oli')], [null, undefined]);
  console.log('PASS a service makes a customer of an account that was churned or was to go');
}

// ---------- What the pages hear ----------
for (const [action, page] of [['Account kept', true], ['Account left for now', true], ['Account in use again', true], ['Database: account deleted', true], ['Database: account churned', true], ['Database: account kept', true], ['Account deleted on its day', false]]) {
  const area = inside.area(action);
  assert.deepEqual([area.area, area.page, area.unknown], ['other', page, undefined], action);
}
console.log('PASS the lists of the team and the page of the person hear of all of it');
