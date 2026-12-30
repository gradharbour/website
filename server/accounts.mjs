// Accounts without a service (docs/DATABASE-PAGE.md, "Accounts without a service"). Whoever has a service, or had one, is a customer: only an owner deletes them, by hand. Everybody else signed up
// and never had one. Nothing happens to such an account by itself: the team decides on the Database page, and the person can leave or delete it in their dashboard.
//   kept      candidates.standing 'kept': a teammate looked at it, and it stays
//   churned   candidates.standing 'churned': they are gone for now. The account is in no list and no number of the daily work (accountShown) and gets no email by itself. Everything of theirs
//             stays. standing_by is the teammate, or 'self' when they pressed "Leave for now". Whoever opens their dashboard again is back
//   deleted   a row in service_deletion_requests with a day (goes_on), ACCOUNT_DAYS later. On that day the account goes, with everything of theirs. how 'self': they pressed "Delete my account",
//             and only "Keep my account" there takes that back. how 'team': an owner deleted it. They get an email about it, and opening the dashboard keeps it, as "Keep" on the Database page does
// A row without a day waits for an owner, as before (application-admin.mjs). Whatever works for customers leaves out an account that has a row there, so nothing else has to know about this.
// The timed part has the quiet hours of the five-minute run (accountsTurn): at 04:05 UTC the look after them all, and every ten minutes after that one account goes whose day has come.
// One at a time, because a deletion needs half of the 50 database calls of a run: eleven a night at most.
const ACCOUNT_DAYS = 28;      // a wish to be deleted is done within a month by law
const ACCOUNT_MINUTES = 10;   // the email about a deletion by the team waits so long: a slip is taken back before anybody hears of it
const ACCOUNT_HOURS = [4, 5];
const ACCOUNT_LATE = 31;      // one that is still there after so many days is late: an owner sees it (Needs attention, and a red alert)
const ACCOUNT_LEAVING = 'This account is being deleted, so nothing is changed any more.';

const accountServed = (id) => `EXISTS (SELECT 1 FROM customer_services s WHERE s.candidate_id = ${id} AND s.removed_at IS NULL)`;
const accountUsedOn = (c) => `COALESCE(${c}.used_on, substr(${c}.created_at, 1, 10))`;
// For the team's lists and numbers. accountThere: it has no day, so nobody deleted it. accountShown: and it is not churned. Only the Database page has the others; whoever opens one by a link still sees it.
function accountThere(id) { return `NOT EXISTS (SELECT 1 FROM service_deletion_requests gone WHERE gone.candidate_id = ${id} AND gone.goes_on IS NOT NULL)`; }
function accountShown(id) { return `${accountThere(id)} AND NOT EXISTS (SELECT 1 FROM candidates off WHERE off.id = ${id} AND off.standing = 'churned')`; }

// ---------- Leaving and staying ----------
const accountSome = (column) => `${column} IN (SELECT value FROM json_each(?1))`; // accounts in a JSON list
const accountMailId = (kind, id, at) => kind + '-' + id + '-' + at;
const accountGoesOn = (at) => accessAddDays(todayInDublin(Date.parse(at)), ACCOUNT_DAYS);
// The email about the day of every account whose row was written just now (requested_at). It says the day of that row.
const accountTells = (db, ids, how, at) => stmt(db, `INSERT OR IGNORE INTO service_mail (id, candidate_id, kind, next_at, payload_json) SELECT ?3 || '-' || candidate_id || '-' || ?2, candidate_id, ?3, ?4, json_object('goesOn', goes_on)
  FROM service_deletion_requests WHERE ${accountSome('candidate_id')} AND requested_at = ?2 AND how = ?5`, ids, at, how === 'self' ? 'leaving' : 'going', how === 'self' ? at : new Date(Date.parse(at) + ACCOUNT_MINUTES * 60000).toISOString(), how);
// The statements that give accounts their day. Whoever has a service by then, or has a row already, stays as they are.
const accountLeaves = (db, ids, how, at, by = null) => [
  stmt(db, `INSERT OR IGNORE INTO service_deletion_requests (candidate_id, requested_at, how, goes_on, by_email) SELECT c.id, ?2, ?3, ?4, ?5 FROM candidates c
    WHERE ${accountSome('c.id')} AND NOT ${accountServed('c.id')}`, ids, at, how, accountGoesOn(at), by),
  accountTells(db, ids, how, at)];
// The statements that take the day away again. An email that did not go yet does not go any more. The first one says how many stay.
const accountStays = (db, ids, how) => [
  stmt(db, `DELETE FROM service_deletion_requests WHERE ${accountSome('candidate_id')} AND goes_on IS NOT NULL AND (?2 IS NULL OR how = ?2)`, ids, how),
  stmt(db, `DELETE FROM service_mail WHERE ${accountSome('candidate_id')} AND kind IN ('leaving', 'going') AND sent_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = service_mail.candidate_id)`, ids),
];

// What the team decides on the Database page: { before, count, after }, and the middle one says how many. "restore" takes the last decision back (Undo): the day of a deletion, so that the mark from
// before it counts again, else the mark.
function accountDecides(db, ids, act, user, at) {
  const [stays, mail] = accountStays(db, ids, 'team');
  // Whoever left by themselves is back when they log in, and not because we say so: "Keep" takes only the deletion back there. Whoever got a service a moment ago has no mark.
  const stands = (standing) => stmt(db, `UPDATE candidates SET ${['standing', 'standing_at', 'standing_by'].map((column, i) => `${column} = CASE WHEN standing_by = 'self' THEN ${column} ELSE ?${i + 2} END`).join(', ')}
    WHERE ${accountSome('id')} AND NOT ${accountServed('candidates.id')}`, ids, standing, at, user.email);
  if (act === 'delete') { const [row, letter] = accountLeaves(db, ids, 'team', at, user.email); return { count: row, after: [letter] }; }
  if (act === 'archive') return { count: stands('churned') };
  if (act === 'keep') return { before: [stays], count: stands('kept'), after: [mail] };
  const was = (column) => `${column} = CASE WHEN EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = candidates.id) THEN ${column} END`;
  return { count: stmt(db, `UPDATE candidates SET ${['standing', 'standing_at', 'standing_by'].map(was).join(', ')} WHERE ${accountSome('id')}`, ids), after: [stays, mail] };
}

// An account that gets a service is a customer from then on (grantServiceAccess), and every night whoever slipped through (id: null). It has no mark and no day any more. Only somebody who asked to
// be deleted has still asked: that waits for an owner now, as with every customer.
const accountGetsService = (db, id = null) => [
  stmt(db, `UPDATE candidates SET standing = NULL, standing_at = NULL, standing_by = NULL WHERE (?1 IS NULL OR id = ?1) AND standing IS NOT NULL AND ${accountServed('candidates.id')}`, id),
  stmt(db, `DELETE FROM service_deletion_requests WHERE (?1 IS NULL OR candidate_id = ?1) AND goes_on IS NOT NULL AND how <> 'self' AND ${accountServed('service_deletion_requests.candidate_id')}`, id),
  stmt(db, `UPDATE service_deletion_requests SET goes_on = NULL WHERE (?1 IS NULL OR candidate_id = ?1) AND goes_on IS NOT NULL AND ${accountServed('service_deletion_requests.candidate_id')}`, id),
];

// Somebody opened their dashboard: the day is noted, an account that was churned is back, and one that the team deleted stays.
function accountUsed(db, user, at) {
  const [stays, mail] = accountStays(db, JSON.stringify([user.id]), 'team'), told = (action) => trackActivity(db, 'customer', user, action, user.id, at, { candidateId: user.id, afterWrite: true });
  return [stmt(db, 'UPDATE candidates SET used_on = ?2 WHERE id = ?1 AND used_on IS NOT ?2', user.id, todayInDublin(Date.parse(at))), stays, told('Account kept'), mail,
    stmt(db, "UPDATE candidates SET standing = NULL, standing_at = NULL, standing_by = NULL WHERE id = ? AND standing = 'churned'", user.id), told('Account in use again')];
}

// "Leave for now", "Delete my account" and "Request deletion" under Details. A customer's request waits for an owner, and nothing is applied for any more. Whoever never had a service gets a day.
async function accountDeletion(request, env, user, origin) {
  const db = env.DB, data = await readJson(request), at = now(), ids = JSON.stringify([user.id]);
  const told = (action) => trackActivity(db, 'customer', user, action, user.id, at, { candidateId: user.id, afterWrite: true });
  if (data.keep === true || data.leave === true) user.tracked = true; // else the log calls every request to this address a wish to be deleted (activity.mjs)
  if (data.keep === true) {
    const [stays, mail] = accountStays(db, ids, null);
    const [done] = await batch(db, [stays, told('Account kept'), mail]);
    if (!done.meta?.changes && await stmt(db, 'SELECT 1 AS yes FROM service_deletion_requests WHERE candidate_id = ?', user.id).first()) fail(409, 'Our team has your request already. Send us a message to keep your account.');
    return json({ requested: false });
  }
  const served = await stmt(db, `SELECT 1 AS yes WHERE ${accountServed('?1')}`, user.id).first();
  if (data.leave === true) {
    if (served) fail(409, 'You have a service with us, or had one. Send our team a message.');
    await batch(db, [ensureCandidate(db, user), stmt(db, `UPDATE candidates SET standing = 'churned', standing_at = ?2, standing_by = 'self' WHERE id = ?1 AND ${accountThere('?1')} AND (standing IS NOT 'churned' OR standing_by IS NOT 'self')`, user.id, at),
      told('Account left for now'), ...mailTipsEnd(db, user.email, 'account', 'Left for now, in their dashboard', at)]);
    return json({ left: true });
  }
  if (data.confirm !== true) fail(422, 'Confirm that you want to request deletion.');
  if (!served) {
    await batch(db, [ensureCandidate(db, user), ...accountLeaves(db, ids, 'self', at)]);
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
    : ['We will delete your GradHarbour account on ' + day, hi + 'You have an account with us but no service, so we delete the account on ' + day + ', with your CV, your details and your messages.\n\n'
      + 'To keep it, log in before that day. That is all you have to do.\n\n' + origin + '/dashboard'];
}

// ---------- By the clock ----------
// The email about a deletion by the team went, or the address does not take it. We say that we write 28 days before, so nobody goes without that.
const accountTold = `EXISTS (SELECT 1 FROM service_mail m WHERE m.candidate_id = d.candidate_id AND m.kind = 'going' AND m.next_at >= d.requested_at AND (m.sent_at IS NOT NULL OR m.attempts >= ${SERVICE_MAIL_TRIES}))`;
// Every night: older accounts get the day they were last used, and a deletion whose email never went (no sender for days) gets a new day and a new email.
async function accountsNight(env, at) {
  const db = env.DB;
  const [days, , , , late] = await batch(db, [
    stmt(db, `UPDATE candidates SET used_on = COALESCE((SELECT substr(MAX(a.occurred_at), 1, 10) FROM staff_activity a WHERE a.candidate_id = candidates.id AND a.actor_kind = 'customer'), substr(created_at, 1, 10)) WHERE used_on IS NULL`),
    ...accountGetsService(db),
    stmt(db, `SELECT d.candidate_id AS id FROM service_deletion_requests d WHERE d.how = 'team' AND d.goes_on IS NOT NULL AND d.requested_at < ?1 AND NOT ${accountTold} LIMIT 50`, retentionBefore(at, SERVICE_MAIL_DAYS + 1)),
  ]);
  const ids = JSON.stringify(late.results.map((row) => row.id));
  if (late.results.length) await batch(db, [stmt(db, `UPDATE service_deletion_requests SET requested_at = ?2, goes_on = ?3 WHERE ${accountSome('candidate_id')} AND how = 'team'`, ids, at, accountGoesOn(at)), accountTells(db, ids, 'team', at)]);
  return { detail: { days: days.meta?.changes || 0, again: late.results.length } };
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
  if (hour === ACCOUNT_HOURS[0] && minute < 10) return [() => accountsNight(env, at)];
  const row = await stmt(env.DB, `SELECT d.candidate_id AS id, d.how FROM service_deletion_requests d WHERE d.goes_on <= ?1 AND NOT ${accountServed('d.candidate_id')} AND (d.how = 'self' OR ${accountTold})
    ORDER BY d.how <> 'self', d.goes_on, d.candidate_id LIMIT 1`, todayInDublin(day.getTime())).first(); // whoever asked for it goes first
  return row ? [() => accountGoes(env, row, at), { recordOk: false }] : null;
}
