// Accounts that leave (docs/DATABASE-PAGE.md, "Accounts without a service"). Whoever has a service, or had one, is a customer: only an owner deletes them, by hand. Everybody else signed up
// and never had one. Such an account goes by itself, ACCOUNT_DAYS after one of three things, and until that day it can stay:
//   'self'    they pressed "Delete my account" in their dashboard. "Keep my account" there takes it back. Nobody of the team does: it is their wish
//   'team'    an owner deleted it on the Database page, where it is put back as well. "Keep my account" works for this one too
//   'unused'  nobody logged in for as long as an owner chose on that page. They get an email, and logging in keeps the account
// Its row in service_deletion_requests has the day then (goes_on). A row without a day waits for an owner, as before (application-admin.mjs). Whatever works for customers leaves out an account
// that has a row there, so nothing else has to know about this.
// The timed part has the quiet hours of the five-minute run (accountsTurn): at 04:05 UTC the unused ones are looked for, and every ten minutes after that one account goes whose day has come.
// One at a time, because a deletion needs half of the 50 database calls of a run: eleven a night at most.
const ACCOUNT_DAYS = 28;                 // a wish to be deleted is done within a month by law
const ACCOUNT_UNUSED = [3, 6, 12, 24];   // the months an owner can choose from; 0 is never
const ACCOUNT_UNUSED_USUAL = 12;
const ACCOUNT_RULE = 'accounts:unused';  // the choice, in automation_state
const ACCOUNT_A_NIGHT = 10;              // so many get the email in one night: about as many can go in one, and the sender has 100 emails a day for everything
const ACCOUNT_HOURS = [4, 5];
const ACCOUNT_LATE = 31;                 // one that is still there after so many days is late: an owner sees it (Needs attention, and a red alert)
const ACCOUNT_LEAVING = 'This account is being deleted, so nothing is changed any more.';

const accountServed = (id) => `EXISTS (SELECT 1 FROM customer_services s WHERE s.candidate_id = ${id} AND s.removed_at IS NULL)`;
const accountUsedOn = (c) => `COALESCE(${c}.used_on, substr(${c}.created_at, 1, 10))`;
// Who may count as unused. ?1: now, ?2: the addresses of the team (JSON). Not somebody we worked for, who has a call to come, or who leaves already.
const ACCOUNT_IDLE = `NOT ${accountServed('c.id')} AND lower(c.email) NOT IN (SELECT value FROM json_each(?2)) AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.candidate_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM intro_calls i WHERE i.status = 'booked' AND i.starts_at > ?1 AND (i.candidate_id = c.id OR lower(i.email) = lower(c.email)))`;
// For the lists and the numbers of the team: an account that has its day is in none of them, like anything else that was deleted. Only the Database page has it. Whoever opens it by a link still sees it.
function accountShown(id) { return `NOT EXISTS (SELECT 1 FROM service_deletion_requests gone WHERE gone.candidate_id = ${id} AND gone.goes_on IS NOT NULL)`; }
const accountTeam = async (env) => JSON.stringify([...await teamAccounts(env)]);

// ---------- Leaving and staying ----------
// The statements that give accounts (ids: a JSON list) their day, with the email that says so. Whoever has a service by then, or has a row already, stays as they are.
const accountMailId = (kind, id, at) => kind + '-' + id + '-' + at;
function accountLeaves(db, ids, how, at, by = null) {
  const kind = { self: 'leaving', unused: 'unused' }[how];
  return [
    stmt(db, `INSERT OR IGNORE INTO service_deletion_requests (candidate_id, requested_at, how, goes_on, by_email) SELECT c.id, ?2, ?3, ?4, ?5 FROM candidates c
      WHERE c.id IN (SELECT value FROM json_each(?1)) AND NOT ${accountServed('c.id')}`, ids, at, how, accessAddDays(todayInDublin(Date.parse(at)), ACCOUNT_DAYS), by),
    ...(kind ? [stmt(db, `INSERT OR IGNORE INTO service_mail (id, candidate_id, kind, next_at, payload_json) SELECT ?3 || candidate_id || '-' || ?2, candidate_id, ?4, ?2, json_object('goesOn', goes_on)
      FROM service_deletion_requests WHERE candidate_id IN (SELECT value FROM json_each(?1)) AND requested_at = ?2 AND how = ?5`, ids, at, kind + '-', kind, how)] : []),
  ];
}
// The statements that take the day away again, from accounts in a JSON list. An email that did not go yet does not go any more. The first one says how many stay.
const accountStays = (db, ids, only = '') => [
  stmt(db, `DELETE FROM service_deletion_requests WHERE candidate_id IN (SELECT value FROM json_each(?1)) AND goes_on IS NOT NULL${only}`, ids),
  stmt(db, `DELETE FROM service_mail WHERE candidate_id IN (SELECT value FROM json_each(?1)) AND kind IN ('leaving', 'unused') AND sent_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = service_mail.candidate_id)`, ids),
];

// The team puts accounts back. One that was to go because nobody used it counts as used today: else the next night would ask again.
function accountPutBack(db, ids, at) {
  const [count, mail] = accountStays(db, ids, " AND how <> 'self'");
  return { before: [stmt(db, `UPDATE candidates SET used_on = ?2 WHERE id IN (SELECT d.candidate_id FROM service_deletion_requests d WHERE d.how = 'unused' AND d.candidate_id IN (SELECT value FROM json_each(?1)))`,
    ids, todayInDublin(Date.parse(at)))], count, after: [mail] };
}

// An account that gets a service is a customer from then on (grantServiceAccess), and every night whoever slipped through (id: null). It has no day any more. Only somebody who asked to be
// deleted has still asked: that waits for an owner now, as with every customer.
const accountGetsService = (db, id = null) => [
  stmt(db, `DELETE FROM service_deletion_requests WHERE (?1 IS NULL OR candidate_id = ?1) AND goes_on IS NOT NULL AND how <> 'self' AND ${accountServed('service_deletion_requests.candidate_id')}`, id),
  stmt(db, `UPDATE service_deletion_requests SET goes_on = NULL WHERE (?1 IS NULL OR candidate_id = ?1) AND goes_on IS NOT NULL AND ${accountServed('service_deletion_requests.candidate_id')}`, id),
];

// Somebody opened their dashboard: the day is noted, and an account that was to go because nobody used it stays.
function accountUsed(db, user, at) {
  const [stays, mail] = accountStays(db, JSON.stringify([user.id]), " AND how = 'unused'");
  return [stmt(db, 'UPDATE candidates SET used_on = ?2 WHERE id = ?1 AND used_on IS NOT ?2', user.id, todayInDublin(Date.parse(at))),
    stays, trackActivity(db, 'customer', user, 'Account kept', user.id, at, { candidateId: user.id, afterWrite: true, details: { how: 'unused' } }), mail];
}

// "Delete my account" and "Request deletion" under Details. A customer's request waits for an owner, and nothing is applied for any more. Whoever never had a service gets a day.
async function accountDeletion(request, env, user, origin) {
  const db = env.DB, data = await readJson(request), at = now();
  if (data.keep === true) {
    user.tracked = true; // else the log calls every request to this address a wish to be deleted (activity.mjs)
    const [stays, mail] = accountStays(db, JSON.stringify([user.id]));
    const [done] = await batch(db, [stays, trackActivity(db, 'customer', user, 'Account kept', user.id, at, { candidateId: user.id, afterWrite: true }), mail]);
    if (!done.meta?.changes && await stmt(db, 'SELECT 1 AS yes FROM service_deletion_requests WHERE candidate_id = ?', user.id).first()) fail(409, 'Our team has your request already. Send us a message to keep your account.');
    return json({ requested: false });
  }
  if (data.confirm !== true) fail(422, 'Confirm that you want to request deletion.');
  const served = await stmt(db, `SELECT 1 AS yes WHERE ${accountServed('?1')}`, user.id).first();
  if (!served) {
    await batch(db, [ensureCandidate(db, user), ...accountLeaves(db, JSON.stringify([user.id]), 'self', at)]);
    await accessSendNow(env, origin, accountMailId('leaving', user.id, at));
    return json({ requested: true }, 202);
  }
  await batch(db, [
    stmt(db, "UPDATE application_permissions SET mode = 'withdrawn', revision = revision + 1, updated_at = ? WHERE candidate_id = ? AND mode <> 'withdrawn'", at, user.id),
    stmt(db, 'INSERT OR IGNORE INTO application_permission_events SELECT candidate_id, revision, mode, updated_at FROM application_permissions WHERE candidate_id = ? AND updated_at = ?', user.id, at),
    stmt(db, 'INSERT OR IGNORE INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)', user.id, at),
  ]);
  return json({ requested: true }, 202);
}

// The two emails (jobMailCopy, job-updates.mjs): [subject, text].
function accountMailCopy(kind, { goesOn }, hi, origin) {
  const day = accessDayWords(goesOn);
  return kind === 'leaving' ? ['Your GradHarbour account will be deleted on ' + day, hi + 'You asked us to delete your account. On ' + day + ' it goes, with your CV, your details and your messages.\n\n'
    + 'Changed your mind? Log in before that day and press “Keep my account”.\n\n' + origin + '/dashboard#your-data']
    : ['We will delete your unused GradHarbour account on ' + day, hi + 'Nobody has logged in to your GradHarbour account for a long time, and you have no service with us. So we delete it on ' + day
      + ', with your CV, your details and your messages.\n\nTo keep it, log in before that day. That is all you have to do.\n\n' + origin + '/dashboard'];
}

// ---------- After how long an unused account goes ----------
const accountMonths = async (db) => { const row = await stmt(db, 'SELECT value FROM automation_state WHERE key = ?', ACCOUNT_RULE).first(); return row ? Number(row.value) : ACCOUNT_UNUSED_USUAL; };
const accountSince = (months) => `-${months} months`;
// For the Database page: the months, and how many accounts each choice would write to tonight.
async function accountRule(env) {
  const db = env.DB, at = now(), team = await accountTeam(env), today = todayInDublin(Date.parse(at));
  const [months, found] = await Promise.all([accountMonths(db), stmt(db, `SELECT ${ACCOUNT_UNUSED.map((n, i) => `COALESCE(SUM(${accountUsedOn('c')} < date(?3, ?${i + 4})), 0) AS n${n}`).join(', ')} FROM candidates c WHERE ${ACCOUNT_IDLE}`,
    at, team, today, ...ACCOUNT_UNUSED.map(accountSince)).first()]);
  return { months, days: ACCOUNT_DAYS, aNight: ACCOUNT_A_NIGHT, choices: [{ months: 0, n: 0 }, ...ACCOUNT_UNUSED.map((n) => ({ months: n, n: found['n' + n] }))] };
}
async function accountRuleChange(request, env, user) {
  const { months } = await readJson(request, 1024), db = env.DB, at = now();
  if (months !== 0 && !ACCOUNT_UNUSED.includes(months)) fail(422, 'Choose never, or ' + ACCOUNT_UNUSED.join(', ') + ' months.');
  // Who was to go and does not count as unused any more stays.
  const stay = (await all(stmt(db, `SELECT d.candidate_id AS id FROM service_deletion_requests d JOIN candidates c ON c.id = d.candidate_id WHERE d.how = 'unused' AND (?2 IS NULL OR ${accountUsedOn('c')} >= date(?1, ?2))`,
    todayInDublin(Date.parse(at)), months ? accountSince(months) : null))).map((row) => row.id);
  const [stays, mail] = accountStays(db, JSON.stringify(stay), " AND how = 'unused'");
  await batch(db, [stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE automation_state.value <> excluded.value`, ACCOUNT_RULE, String(months), at),
    auditStaff(db, user, 'Unused accounts: ' + (months ? 'go after ' + months + ' months' : 'stay'), '', at, true),
    ...(stay.length ? [stays, ...stay.map((id) => trackActivity(db, 'staff', user, 'Account kept', id, at, { candidateId: id, details: { how: 'unused' } })), mail] : [])]);
  return json({ rule: await accountRule(env), stay: stay.length });
}

// ---------- By themselves ----------
// Every night: older accounts get the day they were last used, and who was unused for too long gets a day and an email. An account whose email did not go stays, and is asked again later.
async function accountsUnused(env, at) {
  const db = env.DB, team = await accountTeam(env), months = await accountMonths(db);
  const found = (await batch(db, [
    stmt(db, `UPDATE candidates SET used_on = COALESCE((SELECT substr(MAX(a.occurred_at), 1, 10) FROM staff_activity a WHERE a.candidate_id = candidates.id AND a.actor_kind = 'customer'), substr(created_at, 1, 10)) WHERE used_on IS NULL`),
    stmt(db, `DELETE FROM service_deletion_requests WHERE how = 'unused' AND requested_at < ?1 AND NOT EXISTS (SELECT 1 FROM service_mail m WHERE m.candidate_id = service_deletion_requests.candidate_id
      AND m.kind = 'unused' AND m.sent_at IS NOT NULL AND m.next_at >= service_deletion_requests.requested_at)`, retentionBefore(at, SERVICE_MAIL_DAYS + 1)),
    ...accountGetsService(db),
    stmt(db, `SELECT c.id FROM candidates c WHERE ?4 <> '' AND ${ACCOUNT_IDLE} AND ${accountUsedOn('c')} < date(?3, ?4) ORDER BY ${accountUsedOn('c')}, c.id LIMIT ${ACCOUNT_A_NIGHT}`,
      at, team, todayInDublin(Date.parse(at)), months ? accountSince(months) : ''),
  ])).at(-1);
  const ids = found.results.map((row) => row.id);
  if (ids.length) await batch(db, ids.flatMap((id) => { const [row, mail] = accountLeaves(db, JSON.stringify([id]), 'unused', at);
    return [row, trackActivity(db, 'system', applydeskSystem(), 'Unused account: will be deleted', id, at, { candidateId: id, afterWrite: true }), mail]; }));
  return { detail: { unused: ids.length } };
}

// One account whose day has come. A call that is still to come, or a file that cannot be removed now, is no fault: it is tried again the next day, and an owner sees it when it lasts (ops-alerts.mjs).
async function accountGoes(env, { id, how }, at) {
  const db = env.DB;
  try {
    await serviceDeleteAccount(env, applydeskSystem(), id);
  } catch (error) {
    await run(stmt(db, 'UPDATE service_deletion_requests SET goes_on = ?2 WHERE candidate_id = ?1', id, accessAddDays(todayInDublin(Date.parse(at)), 1)));
    if (!error.status) throw error;
    return { detail: { waits: error.status } };
  }
  await run(trackActivity(db, 'system', applydeskSystem(), 'Account deleted on its day', 'deleted-account', now(), { details: { how } }));
  return { detail: { deleted: 1 } };
}

// What the five-minute run does now in place of its own work: null, or the work and how opsJob records it (the nightly look always, so that it is missed when it does not come; an account that
// went stands in the log). Only in the quiet hours, and only every second time.
async function accountsTurn(env, time) {
  const day = new Date(Number.isFinite(time) ? time : Date.now()), at = day.toISOString(), hour = day.getUTCHours(), minute = day.getUTCMinutes();
  if (!ACCOUNT_HOURS.includes(hour) || minute % 10 < 5) return null;
  if (hour === ACCOUNT_HOURS[0] && minute < 10) return [() => accountsUnused(env, at)];
  // Whoever asked for it goes first. Nobody unused goes without having been told.
  const row = await stmt(env.DB, `SELECT d.candidate_id AS id, d.how FROM service_deletion_requests d WHERE d.goes_on <= ?1 AND NOT ${accountServed('d.candidate_id')}
    AND (d.how <> 'unused' OR EXISTS (SELECT 1 FROM service_mail m WHERE m.candidate_id = d.candidate_id AND m.kind = 'unused' AND m.sent_at IS NOT NULL AND m.next_at >= d.requested_at))
    ORDER BY d.how <> 'self', d.goes_on, d.candidate_id LIMIT 1`, todayInDublin(day.getTime())).first();
  return row ? [() => accountGoes(env, row, at), { recordOk: false }] : null;
}
