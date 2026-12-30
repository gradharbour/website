// Emails with tips and offers (server/mailings.mjs, docs/EMAIL-MARKETING.md): they go to people who agreed and to nobody else, never twice, at most 40 in a day, and one press stops them for good.
// On a made-up site, with a clock that this check sets and a made-up sender in the place of Resend. Nobody in it is real.
import assert from 'node:assert/strict';
import { inside, makeWorld, worker } from '../scripts/data-world.mjs';

const RealDate = Date, DAY = 86400000, HOUR = 3600000;
let clock = RealDate.UTC(2027, 0, 11, 10); // a Monday, 10:00 in Ireland too
globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(clock); } static now() { return clock; } };
const iso = (days = 0) => new Date(clock + days * DAY).toISOString();

// The sender. answer(letters, call) says what comes back: a status, a [status, body], or an error that is thrown.
const calls = [], good = () => 200;
let answer = good;
globalThis.fetch = async (url, { method, headers, body }) => {
  assert.match(String(url), /^https:\/\/api\.resend\.com\/emails(\/batch)?$/, 'no other service is called');
  if (!headers['idempotency-key'].startsWith('mailing')) return new Response('{}'); // alerts and the morning email of the team go the same way
  const sent = JSON.parse(body), call = { batch: String(url).endsWith('/batch'), key: headers['idempotency-key'], letters: [].concat(sent), body };
  assert.deepEqual([method, headers.authorization, Array.isArray(sent)], ['POST', 'Bearer re_' + 'k'.repeat(24), call.batch]);
  calls.push(call);
  const [status, text = '{}'] = [].concat(answer(call.letters, call));
  return new Response(text, { status, headers: { 'content-type': 'application/json' } });
};
const mailed = () => calls.flatMap(({ letters }) => letters.flatMap(({ to }) => to));

const site = await makeWorld(['use']), { env, call, rows, row, add, put } = site, ROUTE = '/api/staff/mailings';
put('DELETE FROM mailings'); // this check starts without any
const account = (id, { days = -20, name = id[0].toUpperCase() + id.slice(1) + ' Account' } = {}) => {
  add('candidates', { id, email: id + '@example.com', created_at: iso(days) });
  add('candidate_profiles', { candidate_id: id, name, location: 'Cork', education_level: '', target_roles: '', skills: '', employment_preferences: '', updated_at: iso(days) });
};
const says = (id, yes) => call('/api/me/tips', { method: 'PUT', data: { yes }, who: id });
const contact = (id) => row('SELECT consent, consent_at AS at, consent_note AS note, source, candidate_id AS account, first_name AS first FROM crm_people WHERE email = ?', id + '@example.com');
const groups = async (who = 'owner') => (await call(ROUTE, { who })).groups;
let written = 0;
const letter = (more = {}) => ({ id: '00000000-0000-4000-8000-' + String(++written).padStart(12, '0'), subject: 'Three CV mistakes', body: 'Here are three of them.\nThe first one:\n\nA long summary & no numbers.', link: 'check', to: ['accounts'], ...more });
const send = async (more, status = 201) => (await call(ROUTE, { data: letter(more) }, status)).mailing;
const state = (id) => { const one = row('SELECT state, people, sent, failed, skipped, unsubscribed FROM mailings WHERE id = ?', id); return [one.state, one.people, one.sent, one.failed, one.skipped, one.unsubscribed].join(' '); };
async function hourly(at = clock) {
  clock = at;
  site.count.calls = 0;
  const waits = [];
  await worker.scheduled({ cron: '15 * * * *', scheduledTime: clock }, env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.ok(site.count.calls <= 50, 'the hourly run makes ' + site.count.calls + ' database calls, and the Free plan allows 50');
}

// ---------- What has to be there first ----------
{
  const { missing } = await call(ROUTE);
  assert.equal(missing.length, 2, missing.join(' | '));
  assert.match(missing.join(' '), /No email sender is set up.*postal address/);
  await says('ben', true);
  for (const test of [true, false]) assert.match((await call(ROUTE, { data: letter({ test }) }, 409)).error, /No email sender/);
  env.GRADHARBOUR_RESEND_KEY = 're_' + 'k'.repeat(24);
  assert.match((await call(ROUTE, { data: letter() }, 409)).error, /postal address/);
  add('crm_settings', { key: 'company', value: JSON.stringify({ legalName: 'GradHarbour Limited', registeredAddress: '1 Quay Street, Cork' }), updated_by: 'owner@example.com', updated_at: iso() });
  const key = env.GRADHARBOUR_CONTACT_KEY;
  env.GRADHARBOUR_CONTACT_KEY = '';
  assert.match((await call(ROUTE, { data: letter() }, 409)).error, /unsubscribe links/);
  env.GRADHARBOUR_CONTACT_KEY = key;
  assert.deepEqual((await call(ROUTE)).missing, []);
  assert.equal(calls.length, 0, 'nothing went before all of it was there');
}

// ---------- What people say in their dashboard ----------
{
  account('cara');
  const tips = async (id) => (await call('/api/me/details', { who: id })).tips;
  assert.deepEqual([await tips('cara'), await tips('ada')], [{ on: false, ask: true }, { on: false, ask: false }], 'only somebody without a service is asked on the first page');
  for (const yes of ['yes', 1, null]) await call('/api/me/tips', { method: 'PUT', data: { yes }, who: 'cara' }, 422);
  await call('/api/me/tips', { data: { yes: true }, who: 'cara' }, 405);
  assert.deepEqual(await says('cara', true), { on: true });
  assert.deepEqual(contact('cara'), { consent: 'opt_in', at: iso(), note: 'Said yes in their dashboard', source: 'account', account: 'cara', first: '' }, 'Contacts knows it at once, with when and how');
  assert.deepEqual(await tips('cara'), { on: true, ask: false });
  assert.deepEqual(await says('cara', false), { on: false });
  assert.deepEqual([contact('cara').consent, contact('cara').note, await tips('cara')], ['none', 'Said no in their dashboard', { on: false, ask: false }], 'nobody is asked twice');
  assert.deepEqual(rows("SELECT action FROM staff_activity WHERE candidate_id = 'cara' AND action LIKE 'Said%' ORDER BY rowid").map((one) => one.action), ['Said yes to tips and offers', 'Said no to tips and offers']);
  await says('cara', false);
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = 'cara' AND action LIKE 'Said%'").n, 2, 'the same answer again is no news');
  // A tick on a form counts at once, before Contacts took it in, and so does taking it back.
  put("INSERT INTO funnel_leads (id, name, email, country, visa_type, blocker, recommended_service, score, consent_version, marketing_opt_in, status, target_role, created_at, updated_at) VALUES ('l-cara', 'Cara', 'Cara@Example.com', 'IE', 'stamp-1g', 'resume', 'cv-check', 50, '1', 1, 'new', 'Analyst', ?1, ?1)", iso());
  assert.deepEqual(await tips('cara'), { on: true, ask: false });
  await says('cara', false);
  assert.deepEqual([row("SELECT marketing_opt_in AS yes FROM funnel_leads WHERE id = 'l-cara'").yes, await tips('cara')], [0, { on: false, ask: false }]);
  // Whoever ticked it on a form and then made an account is not asked again.
  account('dora');
  add('funnel_leads', { ...row("SELECT * FROM funnel_leads WHERE id = 'l-cara'"), id: 'l-dora', name: 'Dora', email: 'dora@example.com', marketing_opt_in: 1 });
  assert.deepEqual(await tips('dora'), { on: true, ask: false });
  for (const [table, key, id] of [['funnel_leads', 'id', 'l-dora'], ['candidate_profiles', 'candidate_id', 'dora'], ['candidates', 'id', 'dora']]) put(`DELETE FROM ${table} WHERE ${key} = ?`, id);
  // A teammate who takes the consent off in Contacts takes it off here too.
  await says('cara', true);
  const person = (await call('/api/staff/crm/people?q=cara@example.com')).people[0];
  await call('/api/staff/crm/people/' + person.id, { method: 'PATCH', data: { consent: 'none', updatedAt: person.updatedAt } });
  assert.deepEqual([row("SELECT tips FROM candidates WHERE id = 'cara'").tips, await tips('cara')], ['no', { on: false, ask: false }]);
}

// ---------- Who can get one ----------
{
  put("UPDATE crm_people SET consent = 'none'");
  put("UPDATE funnel_leads SET marketing_opt_in = 0");
  put("UPDATE candidates SET tips = NULL, tips_at = NULL");
  const before = await groups();
  assert.deepEqual(before.accounts, { can: 0, lately: 0, ask: 2, no: 0, off: 0 }, 'ben and cara did not say yes yet');
  for (const id of ['yes', 'no', 'silent', 'never', 'shelved', 'broken', 'gone', 'away', 'admin']) account(id);
  add('customer_services', { id: 'sv-old', candidate_id: 'cara', service: 'linkedin', purchased_on: '2026-01-01', expires_on: '2026-02-01', granted_by: 'owner@example.com', granted_at: iso(-300), updated_by: 'owner@example.com', updated_at: iso(-300) });
  for (const id of ['yes', 'never', 'shelved', 'broken', 'gone', 'away', 'admin', 'ada', 'cara']) await says(id, true);
  await says('no', false);
  put("UPDATE crm_people SET do_not_contact = 1, dnc_at = ?1 WHERE email = 'never@example.com'", iso());
  put("UPDATE crm_people SET shelf = 'archived', shelf_at = ?1 WHERE email = 'shelved@example.com'", iso());
  put("UPDATE crm_people SET email_status = 'bounced' WHERE email = 'broken@example.com'");
  add('service_deletion_requests', { candidate_id: 'gone', requested_at: iso(), how: 'team', goes_on: '2027-02-08', by_email: 'owner@example.com' });
  put("UPDATE candidates SET standing = 'churned', standing_at = ?1, standing_by = 'owner@example.com' WHERE id = 'away'", iso());
  const now = await groups();
  assert.deepEqual(now.accounts, { can: 2, lately: 0, ask: 2, no: 2, off: 2 }, 'yes and away (churned by the team) can; ben and silent did not say; no and never do not want; shelved and broken are off. A teammate and a deleted account are not counted');
  assert.deepEqual(now.customers, { can: 2, lately: 0, ask: 0, no: 0, off: 0 }, 'who had a service is a customer, not an account without one');
  assert.equal(now.contacts.can, 0);
  assert.ok(now.contacts.ask >= 3, 'people of our forms without an account');
  // A tick on a form reaches Contacts first, so it counts in the same moment.
  put("UPDATE funnel_leads SET marketing_opt_in = 1, created_at = ?1 WHERE id = 'l-use'", iso(1 / 48));
  clock += HOUR;
  assert.equal((await groups()).contacts.can, 1);
  assert.ok(site.count.calls <= 30, 'the page makes ' + site.count.calls + ' database calls');
  const { mailings, groups: some, ...facts } = await call(ROUTE);
  assert.deepEqual([mailings, Object.keys(some)], [[], ['accounts', 'contacts', 'customers']]);
  assert.deepEqual(facts, { missing: [], foot: 'GradHarbour Limited, 1 Quay Street, Cork', limit: 40, lot: 20, rest: 7, keep: 90, links: { services: 'See our services', call: 'Book a call', check: 'Take the fit check', dashboard: 'Open my dashboard' } });
  const lines = () => row('SELECT COUNT(*) AS n FROM staff_activity').n, written_ = lines();
  assert.deepEqual(await call(ROUTE + '/who', { data: { accounts: ['yes', 'silent', 'no', 'ada'] } }), { ...facts, groups: { chosen: { can: 2, lately: 0, ask: 1, no: 1, off: 0 } } }, 'accounts that were ticked: the same facts, and their own numbers');
  assert.equal(lines(), written_, 'to ask is no act, so the log says nothing');
  for (const accounts of [undefined, [], 'yes', [1], Array.from({ length: 501 }, String)]) await call(ROUTE + '/who', { data: { accounts } }, 422);
  await call(ROUTE, { who: 'desk' }, 403);
  await call(ROUTE, { data: letter(), who: 'desk' }, 403);
  await call(ROUTE, { who: 'yes' }, 403);
}

// ---------- What may be written ----------
for (const [more, words] of [[{ subject: '' }, /subject/i], [{ body: ' ' }, /text/i], [{ subject: 'x'.repeat(121) }, /subject/i], [{ body: 'Great news!' }, /exclamation mark\.$/], [{ subject: 'Only €5' }, /currency sign/], [{ link: 'https://evil.example' }, /button/], [{ to: [] }, /who gets/],
  [{ to: ['everybody'] }, /who gets/], [{ to: ['accounts'], accounts: ['yes'] }, /who gets/], [{ to: null, accounts: [] }, /who gets/], [{ id: 'x' }, /Reload/], [{ again: 'yes' }, /Reload/], [{ html: '<b>' }, /Reload/]]) assert.match((await call(ROUTE, { data: letter(more) }, 422)).error, words, JSON.stringify(more).slice(0, 80));
assert.equal(calls.length, 0);

// ---------- A test goes to oneself ----------
{
  assert.deepEqual(await call(ROUTE, { data: letter({ test: true, to: null }), who: 'admin' }), { test: true });
  assert.deepEqual([calls.length, mailed(), calls[0].letters[0].subject, calls[0].batch], [1, ['admin@example.com'], '[Test] Three CV mistakes', false]);
  assert.equal(row('SELECT COUNT(*) AS n FROM mailings').n, 0, 'a test is no mailing');
  answer = () => 403;
  assert.match((await call(ROUTE, { data: letter({ test: true }) }, 502)).error, /not sent \(resend 403\)/);
  answer = good;
  for (let n = 1; n < 10; n += 1) await call(ROUTE, { data: letter({ test: true }) });
  assert.match((await call(ROUTE, { data: letter({ test: true }) }, 429)).error, /10 tests today/);
}

// ---------- The email, and who got it ----------
let first;
{
  calls.length = 0;
  put("UPDATE candidate_profiles SET name = '<Yes> Account' WHERE candidate_id = 'yes'");
  put("UPDATE candidate_profiles SET name = 'away@example.com' WHERE candidate_id = 'away'"); // as an account that never got a name
  const mail = letter(), { mailing } = await call(ROUTE, { data: mail }, 201);
  first = mailing.id;
  assert.deepEqual([mailing.subject, mailing.to, mailing.state, mailing.people, mailing.sent, mailing.sender, mailing.note], ['Three CV mistakes', ['accounts'], 'done', 2, 2, 'owner@example.com', null]);
  assert.deepEqual([calls.length, calls[0].batch, mailed().sort()], [1, true, ['away@example.com', 'yes@example.com']], 'one call for all of them, and nobody who did not agree');
  const [away, yes] = ['away', 'yes'].map((id) => calls[0].letters.find(({ to }) => to[0] === id + '@example.com'));
  assert.ok(away.text.startsWith('Hi there,') && away.html.includes('Hi there,'), 'an address is no name');
  assert.deepEqual([yes.from, yes.reply_to, yes.subject], ['GradHarbour <noreply@gradharbour.example>', 'gradharbour@example.com', 'Three CV mistakes']);
  const link = /Unsubscribe: (\S+)/.exec(yes.text)[1];
  assert.equal(yes.text, 'Hi <Yes>,\n\nHere are three of them.\nThe first one:\n\nA long summary & no numbers.\n\nTake the fit check: https://gradharbour.example/fit-check?utm_source=email&utm_medium=email&utm_campaign=three-cv-mistakes\n\nGradHarbour\n\n--\n'
    + 'You get this email because you agreed to career tips and offers from GradHarbour.\nUnsubscribe: ' + link + '\nGradHarbour Limited, 1 Quay Street, Cork');
  assert.ok(yes.html.includes('Hi &#60;Yes&#62;,') && yes.html.includes('Here are three of them.<br>The first one:</p>') && yes.html.includes('A long summary &#38; no numbers.') && !yes.html.includes('<Yes>'), 'what people typed is text, never part of the page');
  assert.deepEqual(yes.headers, { 'List-Unsubscribe': '<' + link + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  assert.ok(!/example\.com/.test(link) && away.headers['List-Unsubscribe'] !== yes.headers['List-Unsubscribe'], 'each has a link of their own, and it does not show an address');
  assert.deepEqual((await call(ROUTE, { data: mail })).mailing, mailing, 'pressed again because the answer got lost: it says what came of the first one');
  for (const other of [{ data: { ...mail, subject: 'Another one' } }, { data: mail, who: 'admin' }]) assert.match((await call(ROUTE, other, 409)).error, /sent already/);
  assert.equal(calls.length, 1, 'the same email twice is one');
  const opened = await call(ROUTE + '/' + first);
  assert.deepEqual([opened.mailing.body, opened.more, opened.people.map(({ email, name, state: is }) => [email, name, is])], [mail.body, false, [['away@example.com', '', 'sent'], ['yes@example.com', '<Yes>', 'sent']]]);
  assert.deepEqual(rows("SELECT action FROM staff_activity WHERE action LIKE 'Marketing email%' AND action NOT LIKE '%test%' ORDER BY rowid").map((one) => one.action), ['Marketing email started', 'Marketing email went to everybody'], 'the log says it');
  await call(ROUTE + '/nothing', {}, 404);

  // Whoever got one in the last seven days is left out, until the team wants them too.
  assert.deepEqual((await groups()).accounts, { can: 0, lately: 2, ask: 2, no: 2, off: 2 });
  assert.match((await call(ROUTE, { data: letter() }, 409)).error, /Nobody can get it/);
  assert.equal(row('SELECT COUNT(*) AS n FROM mailings').n, 1, 'an email that nobody gets leaves nothing behind');
  assert.equal((await send({ again: true })).sent, 2);
  assert.equal((await send({ to: null, accounts: ['yes', 'silent', 'ada'] })).people, 1, 'of the accounts that were chosen only who agreed, and got none lately: ada');
}

// ---------- One press ends it ----------
{
  const link = new URL(/Unsubscribe: (\S+)/.exec(calls[0].letters.find(({ to }) => to[0] === 'yes@example.com').text)[1]), path = link.pathname + link.search;
  const open = (at, method = 'GET') => worker.fetch(new Request('https://gradharbour.example' + at, { method, headers: { 'CF-Connecting-IP': '192.0.2.9' } }), env, {});
  assert.equal((await open(path.replace(/t=./, 't=g'))).status, 400);
  assert.equal((await open(path.replace(/who=[^&]+/, 'who=somebody'))).status, 400);
  const page = await open(path);
  assert.equal(page.status, 200);
  const form = /action="([^"]+)"/.exec(await page.text())[1].replaceAll('&amp;', '&');
  assert.equal(contact('yes').consent, 'opt_in', 'a mail scanner that opens the link changes nothing');
  assert.match(await (await open(form, 'POST')).text(), /You are unsubscribed/);
  assert.deepEqual([contact('yes').consent, contact('yes').note, row("SELECT tips FROM candidates WHERE id = 'yes'").tips, state(first)], ['none', 'Unsubscribed by link', 'no', 'done 2 2 0 0 1']);
  await open(form, 'POST');
  assert.deepEqual([state(first), row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Unsubscribed from tips and offers'").n], ['done 2 2 0 0 1', 1], 'a second press changes nothing');
  await says('yes', true);
  await open(form, 'POST');
  assert.deepEqual([state(first), contact('yes').consent], ['done 2 2 0 0 1', 'none'], 'who agreed again and presses the old link once more leaves again, and counts once for that email');
  assert.deepEqual((await groups()).accounts, { can: 0, lately: 1, ask: 2, no: 3, off: 2 });
  assert.equal((await call(ROUTE + '/' + first)).people[0].email, 'yes@example.com', 'whoever left stands first');
  // Somebody whom the team put away in Contacts says no, and later yes: they are back.
  await says('shelved', false);
  await says('shelved', true);
  assert.deepEqual([row("SELECT shelf FROM crm_people WHERE email = 'shelved@example.com'").shelf, (await groups()).accounts], [null, { can: 1, lately: 1, ask: 2, no: 3, off: 1 }]);
  await says('shelved', false);
}

// ---------- To the people in Contacts ----------
{
  // Two records of one person were put together: the email goes to the address that was kept, once.
  const old = row("SELECT * FROM crm_people p WHERE p.consent = 'opt_in' AND p.merged_into IS NULL AND NOT EXISTS (SELECT 1 FROM candidates c WHERE c.email = p.email COLLATE NOCASE)");
  add('crm_people', { ...old, id: 'p-kept', email: 'kept@example.com' });
  put("UPDATE crm_people SET merged_into = 'p-kept' WHERE id = ?", old.id);
  calls.length = 0;
  assert.equal((await groups()).contacts.can, 1);
  assert.deepEqual([(await send({ to: ['contacts'] })).people, mailed()], [1, ['kept@example.com']]);
}

// ---------- Forty a day, in the daytime ----------
const many = Array.from({ length: 45 }, (_, n) => 'crowd' + String(n + 10));
for (const id of many) { account(id); await says(id, true); }
let fans = []; // those who still want one afterwards
clock += 8 * DAY; // everybody had a rest
clock = Math.floor(clock / DAY) * DAY + 10 * HOUR;
{
  calls.length = 0;
  const { id, sent, state: is } = await send();
  assert.deepEqual([sent, is, mailed().length], [20, 'going', 20], 'the first lot goes at once');
  await call(ROUTE, { data: letter() }, 409); // whoever waits for one gets no second one
  await hourly(clock + HOUR / 4);
  assert.equal(state(id), 'going 46 40 0 0 0');
  await hourly(clock + HOUR);
  assert.deepEqual([state(id), calls.length], ['going 46 40 0 0 0', 2], 'no more than 40 in 24 hours');
  await hourly(Math.floor(clock / DAY) * DAY + 32.25 * HOUR);
  assert.equal(calls.length, 2, 'not at a quarter past eight in the morning');
  // Two of the last six take it back before their turn, one asks us to delete the account, and one is put away in Contacts by the team.
  const rest = rows("SELECT email FROM mailing_sends WHERE mailing_id = ? AND state = 'waiting'", id).map(({ email }) => email.split('@')[0]);
  assert.equal(rest.length, 6);
  fans = many.filter((id) => !rest.slice(0, 4).includes(id)).slice(0, 41); // one of the four can be somebody who was there before the crowd
  await says(rest[0], false);
  put('UPDATE crm_people SET do_not_contact = 1, dnc_at = ?2 WHERE email = ?1', rest[1] + '@example.com', iso());
  await call('/api/application-service/deletion', { data: { confirm: true }, who: rest[2] }, 202);
  put("UPDATE crm_people SET shelf = 'archived', shelf_at = ?2 WHERE email = ?1", rest[3] + '@example.com', iso());
  await hourly(clock + 3 * HOUR);
  assert.deepEqual([state(id), calls.at(-1).letters.length], ['done 46 42 0 4 0', 2], 'they are asked again at their turn');
  assert.equal(new Set(mailed()).size, 42, 'nobody got two');
  await hourly(clock + HOUR);
  assert.equal(calls.length, 3);
}

// ---------- When the sender does not answer, or says no ----------
clock += 8 * DAY;
{
  calls.length = 0;
  const lost = () => { throw Object.assign(new Error('gone'), { name: 'TimeoutError' }); };
  answer = lost;
  const mail = await send({ to: null, accounts: fans.slice(0, 5) });
  assert.deepEqual([state(mail.id), mail.note], ['going 5 0 0 0 0', 'The sender did not answer (TimeoutError). It is asked again within the hour.']);
  answer = good;
  await call(ROUTE + '/' + mail.id, { data: { act: 'stop' } });
  await call(ROUTE + '/' + mail.id, { data: { act: 'go' } });
  assert.equal(calls.length, 1, 'not within ten minutes: the first call may still arrive');
  put("UPDATE crm_settings SET value = json_set(value, '$.registeredAddress', '1 Quay Street, Cork') WHERE key = 'company'");
  await hourly(clock + HOUR);
  assert.deepEqual([state(mail.id), calls[1].key === calls[0].key, calls[1].body === calls[0].body], ['done 5 5 0 0 0', true, true], 'the same call under the same key, so the sender sends each once');

  // The first call did arrive and the words are others now: they have it.
  answer = lost;
  const moved = await send({ to: null, accounts: fans.slice(5, 7) });
  answer = () => [409, '{"name":"invalid_idempotent_request"}'];
  await hourly(clock + HOUR);
  assert.equal(state(moved.id), 'done 2 2 0 0 0');
  // Still on its way there: ask again later.
  answer = lost;
  const busy = await send({ to: null, accounts: fans.slice(7, 9) });
  answer = () => [409, '{"name":"concurrent_idempotent_requests"}'];
  await hourly(clock + HOUR);
  assert.equal(state(busy.id), 'going 2 0 0 0 0');
  // No answer for a day: the sender forgot the key by then, so nobody risks a second email.
  answer = lost;
  await hourly(clock + 23 * HOUR);
  const before = calls.length;
  answer = good;
  await hourly(clock + HOUR);
  assert.deepEqual([state(busy.id), calls.length], ['done 2 0 2 0 0', before]);
}
clock = Math.floor(clock / DAY + 8) * DAY + 10 * HOUR;
{
  // One address it does not take: the others go all the same, each alone.
  calls.length = 0;
  answer = (letters) => (letters.some(({ to }) => to[0] === fans[2] + '@example.com') ? 422 : 200);
  const mail = await send({ to: null, accounts: fans.slice(0, 4) });
  assert.deepEqual([state(mail.id), calls.map(({ letters }) => letters.length), new Set(calls.map(({ key }) => key)).size], ['done 4 3 1 0 0', [4, 1, 1, 1, 1], 5]);
  assert.equal(rows("SELECT email FROM mailing_sends WHERE mailing_id = ? AND state = 'failed'", mail.id)[0].email, fans[2] + '@example.com');
  // Full for today: it waits and goes on by itself. Nobody has to do anything.
  answer = () => 429;
  const full = await send({ to: null, accounts: fans.slice(5, 8) });
  assert.deepEqual([state(full.id), full.note, row("SELECT COUNT(*) AS n FROM staff_tasks WHERE title LIKE '%marketing email%'").n], ['going 3 0 0 0 0', 'The sender takes no more just now (resend 429). It goes on by itself.', 0]);
  // The key is not taken any more: an owner has to look.
  answer = () => 403;
  await hourly(clock + HOUR);
  await hourly(clock + HOUR);
  assert.deepEqual([state(full.id), row("SELECT COUNT(*) AS n FROM staff_tasks WHERE title = 'A marketing email is not going out'").n], ['going 3 0 0 0 0', 1]);
  // The key is taken out: it waits and says so.
  delete env.GRADHARBOUR_RESEND_KEY;
  await hourly(clock + HOUR);
  assert.match((await call(ROUTE + '/' + full.id)).mailing.note, /No email sender/);
  env.GRADHARBOUR_RESEND_KEY = 're_' + 'k'.repeat(24);
  answer = good;
  // At a quarter past six in the evening and past eight in the morning there is room, and still nothing goes by itself.
  const today = Math.floor(clock / DAY) * DAY, quiet = calls.length;
  for (const hour of [18.25, 32.25]) await hourly(today + hour * HOUR);
  assert.deepEqual([state(full.id), calls.length], ['going 3 0 0 0 0', quiet]);

  // Stop, and go on.
  const stopped = (await call(ROUTE + '/' + full.id, { data: { act: 'stop' }, who: 'admin' })).mailing;
  assert.deepEqual([stopped.state, stopped.note], ['stopped', null]);
  const before = calls.length;
  await hourly(clock + HOUR);
  assert.equal(calls.length, before, 'nothing goes while it is stopped');
  assert.match((await call(ROUTE + '/' + full.id, { data: { act: 'stop' } }, 409)).error, /over already/);
  assert.equal((await call('/api/staff/data/list?kind=offer&q=' + fans[5])).rows[0].state, 'stopped');
  assert.equal((await call(ROUTE + '/' + full.id, { data: { act: 'go' } })).mailing.state, 'done');
  assert.match((await call(ROUTE + '/' + full.id, { data: { act: 'go' } }, 409)).error, /nobody left/);
  await call(ROUTE + '/' + full.id, { data: { act: 'delete' } }, 422);
  await call(ROUTE + '/nothing', { data: { act: 'stop' } }, 404);
}

// ---------- What is on its way counts for the day ----------
clock = Math.floor(clock / DAY + 8) * DAY + 10 * HOUR;
{
  answer = () => { throw Object.assign(new Error('gone'), { name: 'TimeoutError' }); };
  const lost = await send({ to: null, accounts: fans.slice(0, 20) });
  answer = good;
  const second = await send({ to: null, accounts: fans.slice(20, 40) }), third = await send({ to: null, accounts: fans.slice(40) });
  assert.deepEqual([lost, second, third].map(({ id }) => state(id)), ['going 20 0 0 0 0', 'done 20 20 0 0 0', 'going 1 0 0 0 0'], 'twenty that may have arrived and twenty that did: the day is full');
  await hourly(clock + HOUR);
  assert.equal(state(lost.id), 'done 20 20 0 0 0');
  await hourly(clock + 23 * HOUR + 60000);
  await hourly(clock + HOUR);
  assert.equal(state(third.id), 'done 1 1 0 0 0', 'the next day it goes');
}

// ---------- What is kept, and for whom ----------
{
  const own = await call('/api/application-service/export', { who: fans[0] });
  assert.deepEqual([own.tipsAndOffers.answer, own.marketingEmails.length, own.marketingEmails[0].subject], ['yes', 4, 'Three CV mistakes'], 'their own copy holds the emails and the answer');
  const record = (await call('/api/staff/data/one?kind=account&id=' + fans[0])).record;
  assert.equal(record.fields.find(({ label }) => label === 'Tips and offers by email').value, 'Agreed');
  // Erased with the account, and the numbers of the mailing stay.
  const [{ id }] = rows('SELECT mailing_id AS id FROM mailing_sends WHERE email = ? ORDER BY made_at DESC', fans[0] + '@example.com'), was = state(id);
  await call('/api/staff/data/leave', { data: { id: fans[0], email: fans[0] + '@example.com' } });
  assert.deepEqual([row('SELECT COUNT(*) AS n FROM mailing_sends WHERE email = ?', fans[0] + '@example.com').n, state(id)], [0, was]);
  // Ninety days later nobody can tell any more who got which email. The link in an old one still works.
  const old = /Unsubscribe: (\S+)/.exec(calls.findLast(({ letters }) => letters[0].to[0] === fans[1] + '@example.com').letters[0].text)[1];
  clock += 91 * DAY;
  await inside.retention(env, iso());
  assert.equal(row('SELECT COUNT(*) AS n FROM mailing_sends').n, 0);
  assert.equal(state(id), was);
  assert.equal(contact(fans[1]).consent, 'opt_in');
  await worker.fetch(new Request(old, { method: 'POST', headers: { 'CF-Connecting-IP': '192.0.2.9' } }), env, {});
  assert.equal(contact(fans[1]).consent, 'none');
}
console.log('PASS marketing emails: only to people who agreed, one a week unless the team says so, forty a day, never twice, stopped and unsubscribed by one press, cleared after ' + 90 + ' days.');
