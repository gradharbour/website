// Operations > Growth > Email marketing (Deepak, 30 Dec 2026: the accounts without a service can be used for it). The team writes one email with tips or an offer, and it goes to the people who
// agreed to that and to nobody else: our privacy page promises it. docs/EMAIL-MARKETING.md is the guide for the team.
//   who agreed    stands in Contacts: crm_people.consent 'opt_in', with when and how. It comes from the box on a form (recSync), from the question in the dashboard or the box under Details there
//                 (tipsAnswer), or from a teammate who writes down where they agreed. The unsubscribe link takes it back everywhere (mailTipsEnd, customer-mail.mjs)
//   how it goes   "Send" writes the mailing with a row for each person and sends the first lot at once. The rest goes by itself, a lot an hour in the daytime (mailingsHourly) and at most
//                 MAILING_DAY in 24 hours: the log-in codes and the emails of customers need what is left of the sender's day. Who takes the consent back before their turn is skipped
//   never twice   a row is claimed before it goes, with the number of its lot. When the answer of the sender gets lost, the same lot goes again under the same key, and the sender knows it
// Routes for owners and admins ('ops'), and one for the customer:
//   GET  /api/staff/mailings          { missing, foot, limit, lot, rest, keep, links, groups: { accounts: { can, lately, ask, no, off }, contacts, customers }, mailings }
//   POST /api/staff/mailings/who      { accounts: [ids] } -> the same without mailings, groups: { chosen: { can, … } }: for accounts that were ticked on the Database page
//   POST /api/staff/mailings          { id, test, to: [groups] or accounts: [ids], again, subject, body, link } -> { test: true } or { mailing }
//   GET  /api/staff/mailings/:id      { mailing, people, more }
//   POST /api/staff/mailings/:id      { act: 'stop' or 'go' } -> { mailing }
//   PUT  /api/me/tips                 { yes: true or false } -> { on }
const MAILING_DAY = 40, MAILING_LOT = 20; // the free plan of the sender takes 100 emails a day
const MAILING_REST_DAYS = 7;    // whoever got one so lately is left out, until the team ticks them in
const MAILING_KEEP_DAYS = 90;   // who got which email. The numbers of a mailing stay
const MAILING_TEST_DAY = 10;
const MAILING_HOURS = [9, 18];  // Irish time
const MAILING_LATE = 10 * 60000, MAILING_KNOWN = 23 * 3600000; // no answer for so long: ask again; and as long as the sender still knows the key (a day)
const MAILING_GROUPS = ['accounts', 'contacts', 'customers'];
const MAILING_LINKS = { services: ['See our services', '/services'], call: ['Book a call', '/book-call'], check: ['Take the fit check', '/fit-check'], dashboard: ['Open my dashboard', '/dashboard'] };
const MAILING_TESTED = 'Marketing email test sent';
const MAILING_ROW = `g.id, g.subject, g.link, g.audience, g.state, g.people, g.sent, g.failed, g.skipped, g.unsubscribed, g.note, g.by_email AS sender, g.created_at AS at, g.over_at AS overAt`;
const mailingOut = ({ audience, ...row }) => ({ ...row, to: JSON.parse(audience) });
const mailingIds = 'IN (SELECT value FROM json_each(?1))';

// ---------- Who can get it ----------
// The people who are meant, one row each, and what stands in the way: can (nothing), lately (got one in the last days), ask (did not agree), no (said no, or Do not contact), off (archived in
// Contacts, or an address that does not work). ?1: the team's own addresses, who never get one. ?2: accounts that were chosen, or null for everybody by groups. ?3: since when is lately.
const MAILING_PEOPLE = `WITH meant AS (
    SELECT CASE WHEN ?2 IS NOT NULL THEN 'chosen' WHEN ${accountServed('c.id')} THEN 'customers' ELSE 'accounts' END AS part, lower(c.email) AS email, c.tips, ${CUSTOMER_NAME} AS name
      FROM candidates c ${CUSTOMER_NAME_JOINS} WHERE (?2 IS NULL OR c.id IN (SELECT value FROM json_each(?2))) AND NOT EXISTS (SELECT 1 FROM service_deletion_requests gone WHERE gone.candidate_id = c.id)
    UNION ALL SELECT 'contacts', x.email, NULL, x.first_name FROM crm_people x WHERE ?2 IS NULL AND x.merged_into IS NULL AND x.shelf IS NOT 'deleted'
      AND NOT EXISTS (SELECT 1 FROM candidates a WHERE a.email = x.email COLLATE NOCASE)),
  people AS (SELECT m.part, m.email, trim(COALESCE(NULLIF(m.name, ''), p.first_name, '')) AS name, p.id AS person,
      CASE WHEN o.do_not_contact = 1 OR p.do_not_contact = 1 OR (m.tips IS 'no' AND p.consent IS NOT 'opt_in') THEN 'no' WHEN p.consent IS NOT 'opt_in' THEN 'ask'
        WHEN p.shelf IS NOT NULL OR p.email_status IN ('invalid', 'bounced') THEN 'off'
        WHEN EXISTS (SELECT 1 FROM mailing_sends s JOIN mailings g ON g.id = s.mailing_id WHERE s.email = m.email AND (s.sent_at >= ?3 OR (s.state IN ('waiting', 'sending') AND g.state = 'going'))) THEN 'lately'
        ELSE 'can' END AS state
    FROM meant m LEFT JOIN crm_people o ON o.email = m.email LEFT JOIN crm_people p ON p.id = COALESCE(o.merged_into, o.id) WHERE m.email NOT IN (SELECT value FROM json_each(?1)))`;
const mailingWho = async (env, accounts, at) => [JSON.stringify([...await teamAccounts(env)]), accounts && JSON.stringify(accounts), retentionBefore(at, MAILING_REST_DAYS)];
// What somebody has to know who writes one: what is still missing, what stands at its foot, how many go out in a day, the buttons, and how many people it can go to.
async function mailingFacts(env, accounts, at) {
  const groups = await mailingNumbers(env, accounts, at), { missing, foot } = await mailingSender(env);
  return { missing, foot, limit: MAILING_DAY, lot: MAILING_LOT, rest: MAILING_REST_DAYS, keep: MAILING_KEEP_DAYS, links: Object.fromEntries(Object.entries(MAILING_LINKS).map(([key, [label]]) => [key, label])), groups };
}
async function mailingNumbers(env, accounts, at) {
  await recSync(env); // a form that came a moment ago counts too
  const groups = Object.fromEntries((accounts ? ['chosen'] : MAILING_GROUPS).map((name) => [name, { can: 0, lately: 0, ask: 0, no: 0, off: 0 }]));
  for (const { part, state, n } of await all(stmt(env.DB, MAILING_PEOPLE + ' SELECT part, state, COUNT(DISTINCT COALESCE(person, email)) AS n FROM people GROUP BY part, state', ...await mailingWho(env, accounts, at)))) groups[part][state] = n;
  return groups;
}
// Asked again when it is somebody's turn: their consent stands, nobody marked them Do not contact or took them off the list, and their account is not being deleted.
const MAILING_AGREED = `(EXISTS (SELECT 1 FROM crm_people o JOIN crm_people p ON p.id = COALESCE(o.merged_into, o.id) WHERE o.email = mailing_sends.email AND p.consent = 'opt_in' AND o.do_not_contact = 0 AND p.do_not_contact = 0 AND p.shelf IS NULL)
  AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d JOIN candidates c ON c.id = d.candidate_id WHERE c.email = mailing_sends.email COLLATE NOCASE))`;

// ---------- The email ----------
// What has to be there before anything goes: the sender, the key that signs the unsubscribe links, and the postal address that stands under every such email.
async function mailingSender(env) {
  const company = await companyDetails(env.DB), address = company.registeredAddress.trim(), key = serviceMailResendKey(env);
  return { key, foot: [company.legalName.trim() || 'GradHarbour', address].filter(Boolean).join(', '), missing: [!key && 'No email sender is set up (docs/HOSTING.md, GRADHARBOUR_RESEND_KEY).',
    !await crmSign(env, 'unsubscribe:check') && 'The key for the unsubscribe links is not set (docs/HOSTING.md, GRADHARBOUR_CONTACT_KEY).',
    !address && 'The company’s postal address has to stand under every such email, and it is empty: Settings, Company details.'].filter(Boolean) };
}

const mailingCampaign = (subject) => subject.normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 60).replace(/-+$/, '') || 'email';
// The email as it arrives. Only the name and the unsubscribe link differ from one person to the next, so the rest is put together once.
function mailingWriter({ subject: title, body: words, link }, { foot }, site) {
  const safe = outreachHtml, subject = outsideWords(title), body = outsideWords(words).replace(/\r\n?/g, '\n').trim(), [label, page] = MAILING_LINKS[link] || [];
  const target = page && site + page + '?' + new URLSearchParams({ utm_source: 'email', utm_medium: 'email', utm_campaign: mailingCampaign(subject) });
  const why = 'You get this email because you agreed to career tips and offers from GradHarbour.', line = (inside) => '<p style="margin:0 0 16px">' + inside + '</p>';
  const middle = body.split(/\n{2,}/).map((part) => line(safe(part).replaceAll('\n', '<br>'))).join('')
    + (target ? '<p style="margin:24px 0"><a href="' + safe(target) + '" style="display:inline-block;background:#0066cc;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">' + safe(label) + '</a></p>' : '');
  return (name, leave) => ({ subject, text: ['Hi ' + (name || 'there') + ',', body, target && label + ': ' + target, 'GradHarbour', '--\n' + why + '\nUnsubscribe: ' + leave + '\n' + foot].filter(Boolean).join('\n\n'),
    html: '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + safe(subject) + '</title></head><body style="margin:0;background:#f2f3f7">'
      + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:20px;text-align:left;font:16px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#1c1c1e">'
      + '<tr><td style="padding:28px 28px 12px"><p style="margin:0 0 16px;color:#0066cc;font-weight:700">GradHarbour</p>' + line('Hi ' + safe(name || 'there') + ',') + middle + '</td></tr>'
      + '<tr><td style="padding:16px 28px 28px;border-top:1px solid #e5e5ea;font-size:13px;color:#6b6b70">' + safe(why) + ' <a href="' + safe(leave) + '" style="color:#6b6b70">Unsubscribe</a><br>' + safe(foot) + '</td></tr></table></td></tr></table></body></html>' });
}
// The link that takes the consent back. It names the person by the number of their contact, never by the address, and the mailing it stands in, for its number of people who left.
const mailingLeave = async (env, person, mailing) => automationOrigin(env) + '/api/unsubscribe?who=' + encodeURIComponent(person) + '&from=' + encodeURIComponent(mailing) + '&t=' + await crmSign(env, 'unsubscribe:person:' + person + ':' + mailing);
async function mailingLetter(env, write, { to, name, person, mailing, test = false }) {
  const site = automationOrigin(env), leave = await mailingLeave(env, person, mailing), { subject, text, html } = write(name, leave);
  return { from: 'GradHarbour <noreply@' + new URL(site).hostname.replace(/^www\./, '') + '>', to: [to], reply_to: serviceMailReplyTo(env), subject: (test ? '[Test] ' : '') + subject, text, html,
    headers: { 'List-Unsubscribe': '<' + leave + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
}

// One call to the sender: [what came of it, why]. sent; wrong: it does not take one of these emails, and none went; refused: nothing went, and later it may; unsure: nobody knows, and the same
// call under the same key is safe.
async function mailingPost(key, letters, once) {
  let response;
  try {
    response = await fetch(ACCOUNT_EMAIL_RESEND + (Array.isArray(letters) ? '/batch' : ''), { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'user-agent': 'gradharbour-site', 'idempotency-key': once }, body: JSON.stringify(letters) });
  } catch (error) { return ['unsure', String(error?.name || 'Error').slice(0, 40)]; }
  if (response.ok) return ['sent', ''];
  const { status } = response, why = 'resend ' + status;
  // The key is known with other words: the first call did arrive (the postal address was changed since, for one).
  if (status === 409) return [/invalid_idempotent_request/.test(await response.text().catch(() => '')) ? 'sent' : 'unsure', why];
  return [status >= 500 ? 'unsure' : [400, 413, 422].includes(status) ? 'wrong' : 'refused', why];
}
// A lot goes in one call. When one address in it is refused, the sender takes none of them, so then each goes alone, two in a second as it allows.
async function mailingLot(key, lot, letters) {
  const whole = await mailingPost(key, letters.map(({ letter }) => letter), 'mailing:' + lot);
  if (whole[0] !== 'wrong') return letters.map(({ id }) => [id, ...whole]);
  const answers = [];
  for (const { id, letter } of letters) {
    const last = answers.at(-1);
    if (last) await new Promise((resolve) => setTimeout(resolve, 550));
    answers.push([id, ...(last?.[1] === 'refused' ? last.slice(1) : await mailingPost(key, letter, 'mailing:' + id))]);
  }
  return answers;
}

// ---------- Sending ----------
// The next lot of one mailing (id), or of the oldest that is going. null: there is nothing to do.
async function mailingTurn(env, { id = null, at = now() } = {}) {
  const db = env.DB, ago = (ms) => new Date(Date.parse(at) - ms).toISOString(), { one } = readTogether(db);
  const [mail, day] = await Promise.all([one("SELECT id, subject, body, link FROM mailings WHERE state = 'going' AND (?1 IS NULL OR id = ?1) ORDER BY created_at, id LIMIT 1", id),
    one("SELECT COUNT(*) AS n FROM mailing_sends WHERE sent_at > ? OR state = 'sending'", ago(86400000))]);
  if (!mail) return null;
  const sender = await mailingSender(env), said = (note) => run(stmt(db, 'UPDATE mailings SET note = ?2 WHERE id = ?1', mail.id, note));
  if (sender.missing.length) { await said(sender.missing.join(' ')); return { sent: 0, failed: 0 }; }
  const lot = crypto.randomUUID(), counted = (column) => stmt(db, `UPDATE mailings SET ${column} = ${column} + changes() WHERE id = ? AND changes() > 0`, mail.id);
  const results = await batch(db, [
    // The sender forgets a key after a day. What has no answer by then may have arrived, so it does not go again.
    stmt(db, "UPDATE mailing_sends SET state = 'failed' WHERE mailing_id = ? AND state = 'sending' AND tried_at < ?", mail.id, ago(MAILING_KNOWN)), counted('failed'),
    stmt(db, `UPDATE mailing_sends SET state = 'skipped' WHERE mailing_id = ? AND state = 'waiting' AND NOT ${MAILING_AGREED}`, mail.id), counted('skipped'),
    stmt(db, "UPDATE mailing_sends SET state = 'sending', lot = ?2, tried_at = ?3 WHERE id IN (SELECT id FROM mailing_sends WHERE mailing_id = ?1 AND state = 'waiting' ORDER BY id LIMIT ?4)", mail.id, lot, at, Math.max(0, Math.min(MAILING_LOT, MAILING_DAY - day.n))),
    stmt(db, "SELECT id, person_id AS person, email, first_name AS name, lot FROM mailing_sends WHERE mailing_id = ?1 AND state = 'sending' AND (lot = ?2 OR tried_at < ?3) ORDER BY lot, id", mail.id, lot, ago(MAILING_LATE)),
  ]);
  const write = mailingWriter(mail, sender, automationOrigin(env)), lots = new Map(), answers = [];
  for (const row of results.at(-1).results) lots.set(row.lot, [...(lots.get(row.lot) || []), { id: row.id, letter: await mailingLetter(env, write, { to: row.email, name: row.name, person: row.person, mailing: mail.id }) }]);
  for (const [number, letters] of lots) answers.push(...await mailingLot(sender.key, number, letters));
  const ids = (what) => JSON.stringify(answers.filter(([, state]) => state === what).map(([one]) => one)), sent = JSON.parse(ids('sent')).length, failed = JSON.parse(ids('wrong')).length;
  const stuck = answers.find(([, state]) => state === 'refused') || answers.find(([, state]) => state === 'unsure');
  const note = !stuck ? null : stuck[1] === 'refused' ? 'The sender takes no more just now (' + stuck[2] + '). It goes on by itself.' : 'The sender did not answer (' + stuck[2] + '). It is asked again within the hour.';
  await batch(db, [
    stmt(db, `UPDATE mailing_sends SET state = 'sent', sent_at = ?2 WHERE state = 'sending' AND id ${mailingIds}`, ids('sent'), at),
    stmt(db, `UPDATE mailing_sends SET state = 'failed' WHERE state = 'sending' AND id ${mailingIds}`, ids('wrong')),
    stmt(db, `UPDATE mailing_sends SET state = 'waiting', lot = NULL, tried_at = NULL WHERE state = 'sending' AND id ${mailingIds}`, ids('refused')),
    stmt(db, 'UPDATE mailings SET sent = sent + ?2, failed = failed + ?3, note = ?4 WHERE id = ?1', mail.id, sent, failed, note),
    stmt(db, "UPDATE mailings SET state = 'done', over_at = ?2 WHERE id = ?1 AND state = 'going' AND NOT EXISTS (SELECT 1 FROM mailing_sends WHERE mailing_id = ?1 AND state IN ('waiting', 'sending'))", mail.id, at),
    systemActivity(db, ACTIVITY_MAILER, 'Marketing email went to everybody', mail.id, null, at),
  ]);
  // A key that is not taken any more is for an owner. Too many emails in a day is not: that passes.
  if (stuck?.[1] === 'refused' && stuck[2] !== 'resend 429') await serviceMailProblem(env, 'A marketing email is not going out', 'The sender answered ' + stuck[2] + '. Check its key and its domain (docs/HOSTING.md), then close this task. The email goes on by itself.');
  return { sent, failed };
}
// The hourly run (opsHourly): the rest of a mailing, in the daytime.
function mailingsHourly(env, at) {
  const { hour } = dublinParts(new Date(at));
  return hour >= MAILING_HOURS[0] && hour < MAILING_HOURS[1] ? mailingTurn(env, { at }) : null;
}

// ---------- What the team does ----------
function mailingInput(data) {
  const { id, test = false, to = null, accounts = null, again = false, subject, body, link = null, ...more } = data, list = (value, most) => Array.isArray(value) && value.length > 0 && value.length <= most && value.every((one) => typeof one === 'string' && one.length <= 80);
  if (Object.keys(more).length || typeof test !== 'boolean' || typeof again !== 'boolean' || typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) fail(422, 'Reload the page and write the email again.');
  if (link !== null && !Object.hasOwn(MAILING_LINKS, link)) fail(422, 'Choose a button from the list.');
  if (!test && !(accounts ? !to && list(accounts, 500) : list(to, MAILING_GROUPS.length) && to.every((name) => MAILING_GROUPS.includes(name)))) fail(422, 'Choose who gets the email, at most 500 accounts at once.');
  const mail = { id, test, to, accounts, again, link, subject: field(subject, 'The subject', 120, true).replace(/\s+/g, ' '), body: field(body, 'The text', 5000, true) }, problems = copyProblems(mail.subject + '\n' + mail.body, 'email');
  if (problems.length) fail(422, problems.join('. ') + '.');
  return mail;
}
async function mailingTest(env, user, mail, at) {
  const sent = await stmt(env.DB, 'SELECT COUNT(*) AS n FROM staff_activity WHERE action = ? AND occurred_at >= ?', MAILING_TESTED, at.slice(0, 10)).first();
  if (sent.n >= MAILING_TEST_DAY) fail(429, 'The team sent ' + MAILING_TEST_DAY + ' tests today. Send the next one tomorrow.');
  const sender = await mailingSender(env), site = automationOrigin(env), letter = await mailingLetter(env, mailingWriter(mail, sender, site), { to: user.email, name: '', person: 'test', mailing: mail.id, test: true });
  const [state, why] = await mailingPost(sender.key, letter, 'mailing-test:' + mail.id);
  if (state !== 'sent') fail(502, 'The test was not sent (' + why + '). Try again in a few minutes.');
  await run(workLog(env.DB, user, MAILING_TESTED, mail.id, at));
  return json({ test: true });
}
const mailingOne = async (db, id) => mailingOut(await stmt(db, `SELECT ${MAILING_ROW} FROM mailings g WHERE g.id = ?`, id).first() || fail(404, 'This email was not found.'));
async function mailingStart(env, user, data) {
  const db = env.DB, at = now(), mail = mailingInput(data), { missing } = await mailingSender(env);
  if (missing.length) fail(409, missing.join(' '));
  if (mail.test) return mailingTest(env, user, mail, at);
  await recSync(env);
  const audience = mail.accounts ? ['chosen'] : MAILING_GROUPS.filter((name) => mail.to.includes(name)), who = await mailingWho(env, mail.accounts, at);
  let made;
  try {
    made = await batch(db, [
      stmt(db, "INSERT INTO mailings (id, subject, body, link, audience, state, by_email, created_at) VALUES (?, ?, ?, ?, ?, 'going', ?, ?)", mail.id, mail.subject, mail.body, mail.link, JSON.stringify(audience), user.email, at),
      stmt(db, `${MAILING_PEOPLE} INSERT OR IGNORE INTO mailing_sends (id, mailing_id, person_id, email, first_name, made_at)
        SELECT ?4 || '.' || person, ?4, person, email, CASE WHEN instr(name, '@') THEN '' ELSE substr(name, 1, min(40, instr(name || ' ', ' ') - 1)) END, ?5 FROM people
        WHERE (state = 'can' OR (state = 'lately' AND ?6 = 1)) AND part IN (SELECT value FROM json_each(?7))`, ...who, mail.id, at, mail.again ? 1 : 0, JSON.stringify(audience)),
      stmt(db, 'UPDATE mailings SET people = (SELECT COUNT(*) FROM mailing_sends WHERE mailing_id = ?1) WHERE id = ?1', mail.id),
      stmt(db, 'DELETE FROM mailings WHERE id = ? AND people = 0', mail.id),
    ]);
  } catch (error) {
    if (!/UNIQUE constraint failed: mailings/i.test(String(error?.message || ''))) throw error;
    // Send was pressed once more because the answer to the first press got lost: the answer says what came of that one, and nothing goes twice.
    const first = await mailingOne(db, mail.id);
    if (first.sender !== user.email || first.subject !== mail.subject) fail(409, 'This email was sent already. It stands in the list.');
    return json({ mailing: first });
  }
  if (made.at(-1).meta?.changes) fail(409, 'Nobody can get it at the moment, so nothing was sent.');
  await run(workLog(db, user, 'Marketing email started', mail.id, at, { details: { subject: mail.subject, to: audience } }));
  await mailingTurn(env, { id: mail.id, at });
  return json({ mailing: await mailingOne(db, mail.id) }, 201);
}
async function mailingAct(env, user, id, { act }) {
  const db = env.DB, at = now(), stop = act === 'stop';
  if (!stop && act !== 'go') fail(422, 'Choose Stop or Go on.');
  const [done] = await batch(db, [
    stop ? stmt(db, "UPDATE mailings SET state = 'stopped', over_at = ?2, note = NULL WHERE id = ?1 AND state = 'going'", id, at)
      : stmt(db, "UPDATE mailings SET state = 'going', over_at = NULL, note = NULL WHERE id = ?1 AND state = 'stopped' AND EXISTS (SELECT 1 FROM mailing_sends WHERE mailing_id = ?1 AND state IN ('waiting', 'sending'))", id),
    workLog(db, user, stop ? 'Marketing email stopped' : 'Marketing email goes on', id, at, { afterWrite: true }),
  ]);
  if (!done.meta?.changes) { await mailingOne(db, id); fail(409, stop ? 'It is over already.' : 'There is nobody left who waits for it.'); }
  if (!stop) await mailingTurn(env, { id, at });
  return json({ mailing: await mailingOne(db, id) });
}
const MAILING_PEOPLE_SHOWN = 200;
async function mailingOpen(env, id) {
  const { one, list } = readTogether(env.DB);
  const [row, people] = await Promise.all([one(`SELECT ${MAILING_ROW}, g.body FROM mailings g WHERE g.id = ?`, id),
    list(`SELECT s.email, s.first_name AS name, s.state, COALESCE(s.sent_at, s.tried_at) AS at, s.left_at AS leftAt FROM mailing_sends s WHERE s.mailing_id = ? AND NOT EXISTS (SELECT 1 FROM crm_people p WHERE p.id = s.person_id AND p.shelf = 'deleted')
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests gone JOIN candidates c ON c.id = gone.candidate_id WHERE c.email = s.email COLLATE NOCASE AND gone.goes_on IS NOT NULL)
      ORDER BY s.left_at IS NULL, s.sent_at IS NULL, s.sent_at DESC, s.email LIMIT ${MAILING_PEOPLE_SHOWN + 1}`, id)]);
  if (!row) fail(404, 'This email was not found.');
  return json({ mailing: mailingOut(row), people: people.slice(0, MAILING_PEOPLE_SHOWN), more: people.length > MAILING_PEOPLE_SHOWN });
}

async function mailingsRoute(request, env, url, user) {
  const found = url.pathname.match(/^\/api\/staff\/mailings(?:\/([^/]+))?$/);
  if (!found) return null;
  const [, id] = found, { method } = request, at = now();
  if (method === 'POST') user.tracked = true; // each act writes its own line, and a question is no act
  if (id === 'who' && method === 'POST') {
    const { accounts } = await readJson(request, 60000);
    if (!Array.isArray(accounts) || !accounts.length || accounts.length > 500 || !accounts.every((one) => typeof one === 'string')) fail(422, 'Choose at most 500 accounts at once.');
    return json(await mailingFacts(env, accounts, at));
  }
  if (id && method === 'GET') return mailingOpen(env, decodePath(id));
  if (id && method === 'POST') return mailingAct(env, user, decodePath(id), await readJson(request, 500));
  if (!id && method === 'POST') return mailingStart(env, user, await readJson(request, 80000));
  if (id || method !== 'GET') fail(405, 'Use GET or POST for marketing emails.');
  const facts = await mailingFacts(env, null, at), mailings = await all(stmt(env.DB, `SELECT ${MAILING_ROW} FROM mailings g ORDER BY g.created_at DESC, g.id LIMIT 100`));
  return json({ ...facts, mailings: mailings.map(mailingOut) });
}

// ---------- What the customer says ----------
// "Career tips and offers by email?" on the first page of the dashboard, once, and the box under Details at any time.
async function tipsAnswer(request, env, user) {
  const db = env.DB, { yes } = await readJson(request, 200), at = now();
  if (typeof yes !== 'boolean') fail(422, 'Choose Yes or No.');
  const { first, last } = recSplitName(user.name && !user.name.includes('@') ? user.name : ''), email = user.email.toLowerCase();
  await batch(db, [ensureCandidate(db, user), stmt(db, 'UPDATE candidates SET tips = ?2, tips_at = ?3 WHERE id = ?1 AND tips IS NOT ?2', user.id, yes ? 'yes' : 'no', at),
    trackActivity(db, 'customer', user, yes ? 'Said yes to tips and offers' : 'Said no to tips and offers', user.id, at, { candidateId: user.id, afterWrite: true }),
    ...(!yes ? mailTipsEnd(db, email, 'account', 'Said no in their dashboard', at) : [
      // Contacts takes in new accounts now and then (recSync). Whoever is quicker gets the record here.
      stmt(db, `INSERT OR IGNORE INTO crm_people (id, email, first_name, last_name, kind, lifecycle, source, source_detail, latest_source, latest_source_at, candidate_id, created_by, created_at, updated_by, updated_at, last_activity_at)
        SELECT ?1, ?2, ?3, ?4, 'graduate', 'lead', 'account', 'Customer account', 'account', c.created_at, c.id, 'website', c.created_at, 'website', ?6, ?6 FROM candidates c WHERE c.id = ?5`, crypto.randomUUID(), email, first, last, user.id, at),
      stmt(db, `UPDATE crm_people SET consent = 'opt_in', consent_at = ?2, consent_note = 'Said yes in their dashboard', shelf = NULL, shelf_at = NULL, shelf_by = NULL, updated_at = ?2
        WHERE consent <> 'opt_in' AND id IN (SELECT COALESCE(merged_into, id) FROM crm_people WHERE email = ?1)`, email, at)])]);
  return json({ on: yes });
}
