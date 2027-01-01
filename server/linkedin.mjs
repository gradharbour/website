// LinkedIn for a customer (docs/LINKEDIN.md, migration 0077): the new texts of their profile, and the people they write to there. No program of ours opens LinkedIn,
// reads it or writes on it. A person copies the page of the profile and pastes it here, a computer of the team writes the texts from the confirmed facts, and a person
// puts in every text and sends every request by hand.
//   GET    /api/staff/linkedin/:customer              everything about one customer (liView)
//   PUT    /api/staff/linkedin/:customer              { pasted?, seen?, url? }
//   POST   /api/staff/linkedin/:customer/write        { what: 'profile' | 'notes', people? }: an order that a computer of the team takes
//   PUT    /api/staff/linkedin/:customer/texts/:id    { text?, done? }
//   POST   /api/staff/linkedin/:customer/deliver      only when every text is in, and the points are there
//   POST   /api/staff/linkedin/:customer/people       { people: [{ name, title, company, url, matchId }] }, 20 at most
//   PATCH  /api/staff/linkedin/people/:id             { state?, note?, message?, follow?, wrote? }
//   DELETE /api/staff/linkedin/people/:id
//   GET    /api/agent/linkedin/next                   { work }: one piece for this computer, or null
//   POST   /api/agent/linkedin/done                   what came out of it
// Owners and admins (staffNeed: 'ops'). What was pasted is data and is never read as an instruction.
const LI_PASS = 80; // PASS in applyjet/gradharbour/linkedin_profile.py
// LinkedIn stops an account that sends many requests (it lets about 100 a week through). So: this many for each customer on one day, and in 7 days.
const LI_DAY = 10, LI_WEEK = 60;
const LI_PAGE = 30000, LI_PEOPLE = 500, LI_ADD = 20, LI_TOGETHER = 10, LI_COMPANY_DAYS = 60, LI_FOLLOW_DAYS = 7, LI_PAGE_DAYS = 90;

// ---------- The points ----------
// The 12 parts are those of PARTS in linkedin_profile.py. What a person sees by eye is counted here, so a new tick counts at once. What comes from the texts is counted by the
// program that writes them. applyjet/tests/linkedin_seen.json holds examples that both sides are checked against.
const LI_PARTS = [['headline', 'Headline', 12], ['about_open', 'About: first lines', 10], ['about_body', 'About: body', 10], ['featured', 'Featured', 8], ['banner', 'Banner', 6], ['photo', 'Photo', 6],
  ['current_role', 'Current role', 10], ['experience_depth', 'Experience depth', 8], ['skills', 'Skills', 6], ['recommendations', 'Recommendations', 8], ['activity', 'Activity', 10], ['contact', 'Contact', 6]];
const LI_FROM_TEXT = { headline: 12, about_open: 10, about_body: 10, current_role: 10, experience_depth: 8, skills: 4 }; // the other 2 of the skills are the endorsements
const LI_TICKS = ['banner_custom', 'banner_positioning', 'banner_contact', 'photo', 'photo_recent', 'photo_face', 'custom_url', 'contact_link', 'same_handle'];
const LI_COUNTS = { featured: 50, recommendations: 500, top_skills_endorsed: 3 };
const LI_NOTHING_SEEN = JSON.stringify({ ...Object.fromEntries(LI_TICKS.map((key) => [key, false])), featured: 0, recommendations: 0, top_skills_endorsed: 0, last_activity: 'none' });

// { part: [points, [what loses points]] } of what a person saw on the page.
function liEye(seen) {
  const some = (n, what) => [[0, 3, 5][n] ?? 8, n > 2 ? [] : [n + ' of 3 ' + what]];
  const ticks = (...items) => {
    const lost = items.filter(([key, , needs]) => !seen[key] || (needs && !seen[needs])).map(([, why]) => why);
    return [2 * (items.length - lost.length), lost];
  };
  const endorsed = seen.top_skills_endorsed;
  return {
    featured: some(seen.featured, 'things in Featured'),
    banner: ticks(['banner_custom', 'LinkedIn’s own banner, or a stock photo'], ['banner_positioning', 'no line on the banner that says what they do', 'banner_custom'], ['banner_contact', 'no way to reach them on the banner', 'banner_custom']),
    photo: ticks(['photo', 'no photo'], ['photo_recent', 'the photo is older than two years', 'photo'], ['photo_face', 'the face does not fill the photo, or the background is busy', 'photo']),
    recommendations: some(seen.recommendations, 'recommendations of the last two years'),
    activity: { week: [10, []], month: [5, ['the last post or comment is older than a week']] }[seen.last_activity] || [0, ['no post or comment in the last 30 days']],
    contact: ticks(['custom_url', 'the address of the profile is not their own name'], ['contact_link', 'no email or link in Contact info'], ['same_handle', 'another name than on their other profiles']),
    skills: [endorsed === 3 ? 2 : endorsed ? 1 : 0, endorsed === 3 ? [] : [endorsed + ' of 3 top skills have an endorsement']],
  };
}
// { part: { points, lost } }, null where nothing is known yet. points and lost: what the program counted in the texts.
function liCount(seen, points, lost) {
  const eye = seen ? liEye(seen) : {};
  return Object.fromEntries(LI_PARTS.map(([id]) => {
    const text = points?.[id] ?? null, own = lost?.[id] || [];
    if (id === 'skills') return [id, text === null || !seen ? null : { points: text + eye.skills[0], lost: [...own, ...eye.skills[1]] }];
    if (id in LI_FROM_TEXT) return [id, text === null ? null : { points: text, lost: own }];
    return [id, seen ? { points: eye[id][0], lost: eye[id][1] } : null];
  }));
}
const liTotal = (count) => Object.values(count).reduce((sum, one) => (sum === null || !one ? null : sum + one.points), 0);
// Both counts of one row of linkedin_work. Before the first texts there is only what the eye saw.
function liPoints(row) {
  const points = jsonOr(row?.points_json, null), seen = jsonOr(row?.seen_json, null), was = jsonOr(row?.seen_was_json, null) || seen;
  const before = liCount(was, points?.before, points?.lostBefore), after = liCount(seen, points?.after, points?.lost);
  return { before: liTotal(before), after: liTotal(after),
    parts: LI_PARTS.map(([id, label, max]) => ({ id, label, max, before: before[id]?.points ?? null, after: after[id]?.points ?? null, lost: (after[id] || before[id])?.lost || [] })) };
}

// ---------- One customer ----------
const liMax = (id) => ({ headline: 220, about: 2600, skills: 1500, banner: 200 }[id] || 2000); // LinkedIn's own limits; the others are roles
const liHeld = (row, at) => Boolean(row?.taken_until && row.taken_until > at);
// Where a customer stands: paste the page (and tick what is seen there), have the texts written, put them in, done. none: nothing was begun, and no service of theirs asks for it.
const liStep = ({ delivered, pasted, seen, texts, paid, begun }) => (delivered && !pasted ? 'done' : texts ? 'put-in' : pasted && seen ? 'write' : pasted || paid || begun ? 'paste' : 'none');
const liPaidSql = (customer, day) => `EXISTS (SELECT 1 FROM customer_services v WHERE v.candidate_id = ${customer} AND v.removed_at IS NULL AND v.expires_on >= ${day} AND v.service IN (${SERVICE_WORK.linkedin.map((id) => `'${id}'`).join()}))`;
const LI_PERSON = `p.id, p.name, p.title, p.company, p.url, p.match_id AS matchId, m.role, p.note, p.message, p.follow, p.state, p.why, p.added_by AS addedBy, p.added_at AS addedAt, p.state_by AS stateBy, p.state_at AS stateAt,
  p.sent_on AS sentOn, p.sent_by AS sentBy, p.accepted_at AS acceptedAt, p.message_at AS messageAt, p.follow_at AS followAt, p.answered_at AS answeredAt`;
// What is to be sent to somebody who accepted: the message, and a week later once more when no answer came.
const liDue = (person, at) => (person.state !== 'accepted' ? null : !person.messageAt ? (person.message ? 'message' : null)
  : !person.followAt && person.follow && person.messageAt <= retentionBefore(at, LI_FOLLOW_DAYS) ? 'follow' : null);
const liLimits = (days, day) => ({ date: day, day: LI_DAY, week: LI_WEEK, sentToday: days.filter((one) => one === day).length, sentWeek: days.filter((one) => one > accessAddDays(day, -7)).length });
// Companies where nobody is written to: where the customer works now, and what they or the team wrote down (the same as for HR emails, outreach.mjs).
function liNever(row) {
  const own = jsonOr(row.outreach, {}) || {}, employer = own.employer || row.worksAt || '';
  return new Set([/^(?:none|no|n\/a|-|not working|unemployed)$/i.test(employer) ? '' : employer, ...outreachList(own.leaveOut), ...outreachList(row.exclusions)].map(hcCompanyKey).filter(Boolean));
}

async function liCustomer(db, id) {
  const row = await stmt(db, `SELECT c.id, ${CUSTOMER_NAME} AS name, ap.mode, length(f.confirmed_text) > 0 AS facts, x.outreach_json AS outreach, json_extract(ap.profile_json, '$.exclusions') AS exclusions, json_extract(ap.profile_json, '$.currentEmployer') AS worksAt,
      ${liPaidSql('c.id', '?2')} AS paid, EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting, (SELECT w.delivered_at FROM linkedin_work w WHERE w.candidate_id = c.id) AS delivered
    FROM candidates c ${customerNameJoins('c.id')} LEFT JOIN customer_facts f ON f.candidate_id = c.id LEFT JOIN applydesk_autopilot x ON x.candidate_id = c.id WHERE c.id = ?1`, id, todayInDublin()).first();
  if (!row) fail(404, 'This customer was not found.');
  return { ...row, stop: row.deleting ? 'This customer asked for their data to be deleted. Nothing more is done for them.' : row.mode === 'withdrawn' ? 'This customer stopped our work for them.' : '' };
}

async function liView(env, id) {
  const db = gatherReads(env.DB), at = now(), day = todayInDublin(Date.parse(at));
  const [customer, link, row, saved, people, roles, on] = await Promise.all([
    liCustomer(db, id), linkedinFor(db, id), stmt(db, 'SELECT * FROM linkedin_work WHERE candidate_id = ?', id).first(),
    stmt(db, "SELECT status, score, score_before AS before FROM service_deliverables WHERE candidate_id = ? AND service = 'linkedin'", id).first(),
    all(stmt(db, `SELECT ${LI_PERSON} FROM linkedin_people p LEFT JOIN matches m ON m.id = p.match_id WHERE p.candidate_id = ? ORDER BY p.state IN ('answered', 'no', 'skip'), p.added_at, p.rowid LIMIT ${LI_PEOPLE}`, id)),
    // Where this customer applied, or is about to, in the last weeks: the newest role of each company.
    all(stmt(db, `SELECT m.id AS matchId, m.company, m.role, CASE WHEN a.id IS NULL THEN 'approved' ELSE 'sent' END AS state, COALESCE(a.created_at, q.state_at) AS at
      FROM matches m LEFT JOIN applications a ON a.match_id = m.id LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = ?1 AND m.withdrawn_at IS NULL AND m.closed_at IS NULL
        AND ((a.status NOT IN ('rejected', 'withdrawn') AND a.created_at >= ?2) OR (a.id IS NULL AND q.state IN ('ready-to-apply', 'needs-person') AND q.state_at >= ?2)) ORDER BY 5 DESC LIMIT 200`, id, retentionBefore(at, LI_COMPANY_DAYS))),
    stmt(db, `SELECT 1 AS yes FROM agent_keys k WHERE k.holder IS NOT NULL AND k.scope = 'all' AND k.revoked_at IS NULL AND k.works <> 'paused' AND k.last_seen_at > ?1 AND ${computerFree('?2')} LIMIT 1`, computerSince(at), at).first(),
  ]);
  const texts = jsonOr(row?.texts_json, []), seen = jsonOr(row?.seen_json, null), points = liPoints(row), status = saved?.status || 'not_started', held = liHeld(row, at);
  const named = new Set(people.map((one) => hcCompanyKey(one.company))), never = liNever(customer);
  const companies = roles.filter((role) => { const key = hcCompanyKey(role.company); return key && !never.has(key) && !named.has(key) && named.add(key); }).map(({ matchId, company, role, state }) => ({ matchId, company, role, state }));
  const forNotes = people.some((one) => one.state === 'new' && !one.why), waits = Boolean(row?.asked) || forNotes;
  const step = liStep({ delivered: status === 'delivered', pasted: Boolean(row?.pasted), seen: Boolean(seen), texts: texts.length > 0, paid: customer.paid === 1, begun: status !== 'not_started' });
  return {
    id, name: customer.name || '', url: link.url, status, step, paid: customer.paid === 1, facts: customer.facts === 1, pass: LI_PASS,
    // Delivered in the way of before (docs/LINKEDIN.md): the points are only in service_deliverables.
    before: points.before ?? saved?.before ?? null, after: points.after ?? saved?.score ?? null, parts: points.parts,
    pasted: row?.pasted ? { text: row.pasted, at: row.pasted_at, by: row.pasted_by } : null, seen, texts, problems: jsonOr(row?.problems_json, []),
    written: row?.written_at ? { at: row.written_at, by: row.written_by, ai: row.ai } : null, delivered: row?.delivered_at ? { at: row.delivered_at, by: row.delivered_by } : null,
    writing: row?.asked ? (held && row.taken_for !== 'notes' ? 'works' : 'waits') : null, notes: forNotes ? (held && row.taken_for === 'notes' ? 'works' : 'waits') : null,
    stopped: Boolean(customer.stop), // nothing is done for them any more, and why says it
    why: customer.stop || (waits && !customer.facts ? LI_NO_FACTS : waits && !held && !on ? 'No computer of the team is on. The work waits until one is.' : row?.why || null),
    people: people.map((one) => ({ ...one, due: liDue(one, at) })), limits: liLimits(people.map((one) => one.sentOn).filter(Boolean), day), companies,
  };
}
const LI_NO_FACTS = 'The facts of this customer are not confirmed yet. Confirm them in Operations, under "Facts for the CV".';
const LI_DELIVERED = 'This profile is delivered. Paste the page again to begin anew.';

// ---------- The page of the profile, and what is seen on it ----------
// A page copied out of LinkedIn says many things twice, once for the eye and once for a screen reader: "Team LeadTeam Lead". Only one of them stays.
function liPage(text) {
  const lines = [];
  for (const raw of text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').split(/\r\n|[\r\n\u2028\u2029]/)) {
    const line = raw.replace(/\s+/g, ' ').trim(), half = line.length / 2, once = half >= 4 && Number.isInteger(half) && line.slice(0, half) === line.slice(half) ? line.slice(0, half) : line;
    if (once ? once !== lines.at(-1) : lines.at(-1)) lines.push(once);
  }
  return lines.join('\n').trim();
}
function liPasted(value) {
  if (typeof value !== 'string') fail(422, 'Send the page as text.');
  const page = value.length > 400000 ? value : liPage(value);
  if (page.length > LI_PAGE) fail(422, 'The page is too long (' + page.length.toLocaleString('en-IE') + ' characters, ' + LI_PAGE.toLocaleString('en-IE') + ' at most). Copy only from the name down to the skills.');
  if (page && page.length < 100) fail(422, 'This is too short to be a profile. Open the profile, press Ctrl and A, then Ctrl and C, and paste it here.');
  return page || null;
}
function liSeen(value) {
  if (!engineObject(value)) fail(422, 'Send seen as an object.');
  for (const [key, one] of Object.entries(value)) {
    if (LI_TICKS.includes(key)) { if (typeof one !== 'boolean') fail(422, key + ' is true or false.'); }
    else if (Object.hasOwn(LI_COUNTS, key)) { if (!Number.isInteger(one) || one < 0 || one > LI_COUNTS[key]) fail(422, key + ' is a whole number from 0 to ' + LI_COUNTS[key] + '.'); }
    else if (key !== 'last_activity') fail(422, 'There is nothing called ' + engineLine(key, 40) + ' to look at.');
    else if (!['week', 'month', 'none'].includes(one)) fail(422, 'last_activity is week, month or none.');
  }
  return value;
}
// The piece a computer has now is no longer wanted, so its answer does not count. The notes for people are another matter and go on.
const LI_ASIDE = ['taken', 'taken_by', 'taken_until', 'taken_for'].map((name) => `${name} = CASE WHEN linkedin_work.taken_for = 'notes' THEN linkedin_work.${name} END`).join(', ');
const LI_FREE = 'taken = NULL, taken_by = NULL, taken_for = NULL, taken_until = NULL';

async function liSave(request, env, user, id) {
  const data = await readJson(request, 1000000), db = env.DB, at = now(), writes = [];
  const customer = await liCustomer(db, id);
  if (customer.stop) fail(409, customer.stop);
  if (data.pasted === undefined && data.seen === undefined && data.url === undefined) fail(422, 'Send pasted, seen or url.');
  if (data.seen !== undefined && !data.pasted && customer.delivered) fail(409, LI_DELIVERED);
  user.tracked = true;
  const page = data.pasted === undefined ? undefined : liPasted(data.pasted), seen = data.seen === undefined ? null : liSeen(data.seen);
  if (data.url !== undefined) await saveLinkedin(db, user, id, data.url, user.email);
  if (page !== undefined) {
    // A new page begins from the start when the last one was delivered, or when none of its texts is in LinkedIn yet. Else the texts and the points from before stay.
    const old = 'linkedin_work', done = `${old}.delivered_at IS NOT NULL`, fresh = `(${done} OR NOT EXISTS (SELECT 1 FROM json_each(${old}.texts_json) j WHERE j.value ->> 'done'))`;
    const unless = (name, when, empty = 'NULL') => `${name} = CASE WHEN ${when} THEN ${empty} ELSE ${old}.${name} END`;
    writes.push(page === null
      ? stmt(db, `UPDATE linkedin_work SET pasted = NULL, pasted_by = NULL, pasted_at = NULL, asked = CASE WHEN asked = 'write' THEN NULL ELSE asked END, ${LI_ASIDE}, updated_at = ?2 WHERE candidate_id = ?1 AND pasted IS NOT NULL`, id, at)
      : stmt(db, `INSERT INTO linkedin_work (candidate_id, pasted, pasted_by, pasted_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(candidate_id) DO UPDATE SET pasted = excluded.pasted, pasted_by = excluded.pasted_by, pasted_at = excluded.pasted_at,
          ${unless('seen_json', done)}, ${['seen_was_json', 'points_json', 'written_at', 'written_by', 'ai'].map((name) => unless(name, fresh)).join(', ')}, ${['texts_json', 'problems_json'].map((name) => unless(name, fresh, "'[]'")).join(', ')},
          ${unless('asked', `${fresh} AND ${old}.asked = 'check'`)}, ${LI_ASIDE}, tries = 0, why = NULL, delivered_by = NULL, delivered_at = NULL, updated_at = excluded.updated_at`, id, page, user.email, at),
    auditStaff(db, user, page === null ? 'LinkedIn work: page removed' : 'LinkedIn work: page saved', id, at, true));
  }
  if (seen) {
    // The first look is a line in the log, a tick more or less is not.
    writes.push(stmt(db, `INSERT INTO linkedin_work (candidate_id, updated_at) VALUES (?1, ?2) ON CONFLICT(candidate_id) DO NOTHING`, id, at),
      stmt(db, 'UPDATE linkedin_work SET seen_json = ?2 WHERE candidate_id = ?1 AND seen_json IS NULL', id, LI_NOTHING_SEEN), auditStaff(db, user, 'LinkedIn work: profile looked at', id, at, true),
      stmt(db, 'UPDATE linkedin_work SET seen_json = json_patch(seen_json, ?2), updated_at = ?3 WHERE candidate_id = ?1', id, JSON.stringify(seen), at));
  }
  if (writes.length) await batch(db, writes);
  return json(await liView(env, id));
}

// ---------- The texts ----------
// Texts or notes are asked for. What is asked already, or being written, is not asked twice.
async function liAsk(request, env, user, id) {
  const data = await readJson(request, 20000), db = env.DB, at = now();
  if (!['profile', 'notes'].includes(data.what)) fail(422, 'Send what as profile or notes.');
  const customer = await liCustomer(db, id);
  if (customer.stop) fail(409, customer.stop);
  if (!customer.facts) fail(409, LI_NO_FACTS);
  user.tracked = true;
  if (data.what === 'notes') {
    const ids = data.people === undefined ? null : data.people;
    if (ids && (!Array.isArray(ids) || !ids.length || ids.length > LI_PEOPLE || ids.some((one) => typeof one !== 'string'))) fail(422, 'Send people as a list of their ids.');
    await batch(db, [
      stmt(db, `UPDATE linkedin_people SET state = 'new', why = NULL, state_by = ?2, state_at = ?3 WHERE candidate_id = ?1 AND ${ids ? "state IN ('new', 'ready') AND id IN (SELECT value FROM json_each(?4))" : "state = 'new' AND why IS NOT NULL"}`, id, user.email, at, ...(ids ? [JSON.stringify(ids)] : [])),
      auditStaff(db, user, 'LinkedIn work: notes asked for', id, at, true),
      stmt(db, "UPDATE linkedin_work SET tries = 0, updated_at = ?2 WHERE candidate_id = ?1 AND taken_until IS NULL", id, at),
    ]);
    return json(await liView(env, id));
  }
  const row = await stmt(db, 'SELECT pasted IS NOT NULL AS page, seen_json IS NOT NULL AS seen, asked FROM linkedin_work WHERE candidate_id = ?', id).first();
  if (!row?.page) fail(409, 'Paste the profile first.');
  if (!row.seen) fail(409, 'Say first what you see on the page: the ticks beside it.');
  if (row.asked !== 'write') {
    await batch(db, [stmt(db, `UPDATE linkedin_work SET asked = 'write', asked_by = ?2, asked_at = ?3, tries = 0, why = NULL, ${LI_ASIDE}, updated_at = ?3 WHERE candidate_id = ?1 AND asked IS NOT 'write' AND pasted IS NOT NULL`, id, user.email, at),
      auditStaff(db, user, 'LinkedIn work: texts asked for', id, at, true)]);
    const status = await stmt(db, "SELECT status FROM service_deliverables WHERE candidate_id = ? AND service = 'linkedin'", id).first();
    if (status?.status !== 'in_progress') await saveDeliverable(agentInternal({ service: 'linkedin', status: 'in_progress' }), db, user, id);
  }
  return json(await liView(env, id));
}

// One text: changed by hand (then a computer looks at it with the same rules), or ticked as put into LinkedIn. Each is one statement, so two quick ticks both count.
async function liText(request, env, user, id, textId) {
  const data = await readJson(request, 40000), db = env.DB, at = now();
  const customer = await liCustomer(db, id);
  if (customer.stop) fail(409, customer.stop);
  const row = await stmt(db, 'SELECT texts_json, problems_json, asked, delivered_at FROM linkedin_work WHERE candidate_id = ?', id).first();
  const text = jsonOr(row?.texts_json, []).find((one) => one.id === textId);
  if (!text) fail(404, 'This text was not found.');
  if (row.asked === 'write') fail(409, 'New texts are being written. Wait until they are here.');
  if (row.delivered_at) fail(409, LI_DELIVERED);
  if (data.text === undefined && typeof data.done !== 'boolean') fail(422, 'Send text, or done as true or false.');
  user.tracked = true;
  const words = data.text === undefined ? text.text : field(typeof data.text === 'string' ? data.text.replaceAll('\r\n', '\n') : data.text, text.title, liMax(textId), true), changed = words !== text.text;
  const place = "(SELECT '$[' || j.key || ']' FROM json_each(linkedin_work.texts_json) j WHERE j.value ->> 'id' = ?2)", still = `candidate_id = ?1 AND asked IS NOT 'write' AND delivered_at IS NULL AND ${place} IS NOT NULL`;
  if (changed) {
    await batch(db, [stmt(db, `UPDATE linkedin_work SET texts_json = json_set(texts_json, ${place} || '.text', ?3, ${place} || '.changed', json('true'), ${place} || '.done', json('false')), asked = 'check', asked_by = ?4, asked_at = ?5, tries = 0, why = NULL, ${LI_ASIDE}, updated_at = ?5
      WHERE ${still}`, id, textId, words, user.email, at), auditStaff(db, user, 'LinkedIn work: text changed', id, at, true, { text: textId })]);
  } else if (typeof data.done === 'boolean' && data.done !== Boolean(text.done)) {
    const wrong = jsonOr(row.problems_json, []).find((one) => one.id === textId);
    if (data.done && text.changed) fail(409, 'A computer looks at this text first. That takes a minute.');
    if (data.done && wrong) fail(409, 'Put this right first: ' + wrong.text);
    await batch(db, [stmt(db, `UPDATE linkedin_work SET texts_json = json_set(texts_json, ${place} || '.done', json(?3)), updated_at = ?4 WHERE ${still} AND (?3 = 'false' OR COALESCE(json_extract(texts_json, ${place} || '.changed'), 0) = 0)`, id, textId, String(data.done), at),
      auditStaff(db, user, data.done ? 'LinkedIn work: text put in' : 'LinkedIn work: text taken back', id, at, true, { text: textId })]);
  }
  return json(await liView(env, id));
}

// Delivered: every text is in LinkedIn, nothing is wrong with them, and the profile has the points. The page is not needed any more, and there are other people on it.
async function liDeliver(env, user, id) {
  const view = await liView(env, id), left = view.texts.filter((one) => !one.done).length;
  if (view.step === 'done') return json(view);
  if (!view.texts.length) fail(409, 'There are no new texts yet.');
  const why = [view.writing && 'A computer still looks at the texts.', view.problems.length && 'Put right: ' + view.problems.map((one) => one.text).join('; ').slice(0, 300) + '.', left && (left === 1 ? 'One text is' : left + ' texts are') + ' not in LinkedIn yet.',
    view.after === null ? 'The points are missing. Have the texts written again.' : view.after < LI_PASS && 'The profile has ' + view.after + ' points, and ' + LI_PASS + ' is the least. See the list of points.',
    view.after !== null && view.before !== null && view.after >= LI_PASS && view.after <= view.before && 'The profile is not better than before (' + view.before + ' points, now ' + view.after + ').'].filter(Boolean);
  if (why.length) fail(409, why.join(' '));
  const at = now();
  await saveDeliverable(agentInternal({ service: 'linkedin', status: 'delivered', score: view.after, scoreBefore: view.before, detail: { parts: view.parts.map(({ id: part, label, max, before, after }) => ({ id: part, label, max, before, after })) } }), env.DB, user, id);
  await run(stmt(env.DB, 'UPDATE linkedin_work SET delivered_by = ?2, delivered_at = ?3, pasted = NULL, pasted_by = NULL, pasted_at = NULL, updated_at = ?3 WHERE candidate_id = ?1', id, user.email, at));
  return json(await liView(env, id));
}

// ---------- The people a customer writes to ----------
async function liAdd(request, env, user, id) {
  const data = await readJson(request, 60000), db = env.DB, at = now(), list = data.people;
  if (!Array.isArray(list) || !list.length || list.length > LI_ADD || !list.every(engineObject)) fail(422, 'Send 1 to ' + LI_ADD + ' people.');
  const asked = JSON.stringify(list.map((one) => one.matchId).filter((one) => typeof one === 'string'));
  const [customer, link, roles, there] = await Promise.all([liCustomer(db, id), linkedinFor(db, id), all(stmt(db, 'SELECT id, company FROM matches WHERE candidate_id = ?1 AND id IN (SELECT value FROM json_each(?2))', id, asked)),
    stmt(db, 'SELECT COUNT(*) AS n FROM linkedin_people WHERE candidate_id = ?', id).first()]);
  if (customer.stop) fail(409, customer.stop);
  if (there.n + list.length > LI_PEOPLE) fail(409, 'There are ' + there.n + ' people in the list already. ' + LI_PEOPLE + ' is the most.');
  user.tracked = true;
  const never = liNever(customer), byRole = new Map(roles.map((role) => [role.id, role.company])), refused = [], rows = [];
  for (const one of list) {
    const name = engineLine(one.name, 120), url = linkedinOrNull(one.url), matchId = byRole.has(one.matchId) ? one.matchId : null, company = engineLine(one.company, 160) || byRole.get(matchId) || '';
    const why = name.length < 2 ? 'The name is missing.' : !url ? 'This is no link to a LinkedIn profile (linkedin.com/in/...).' : url === link.url ? 'This is the customer.' : !company ? 'The company is missing.'
      : one.matchId && !matchId ? 'The role is not one of this customer.' : never.has(hcCompanyKey(company)) ? 'Nobody at this company is written to: the customer works there, or it is on their list.' : '';
    if (why) refused.push({ name: name || engineLine(one.url, 120), why });
    else rows.push({ id: crypto.randomUUID(), name, title: engineLine(one.title, 200) || null, company, url, matchId });
  }
  let added = 0;
  if (rows.length) {
    const [result] = await batch(db, [
      stmt(db, `INSERT INTO linkedin_people (id, candidate_id, match_id, name, title, company, url, added_by, added_at, state_by, state_at) SELECT j.value ->> 'id', ?2, j.value ->> 'matchId', j.value ->> 'name', j.value ->> 'title', j.value ->> 'company', j.value ->> 'url', ?3, ?4, ?3, ?4
        FROM json_each(?1) j WHERE true ON CONFLICT(candidate_id, url) DO NOTHING`, JSON.stringify(rows), id, user.email, at),
      auditStaff(db, user, 'LinkedIn work: people added', id, at, true, { people: rows.length }),
      stmt(db, 'INSERT INTO linkedin_work (candidate_id, updated_at) VALUES (?1, ?2) ON CONFLICT(candidate_id) DO NOTHING', id, at),
    ]);
    added = result.meta?.changes ?? 0;
  }
  return json({ ...await liView(env, id), added, already: rows.length - added, refused }, added ? 201 : 200);
}

// From where to where a person can go. Back, too: a wrong press is taken back.
const LI_MOVES = { new: ['sent', 'skip'], ready: ['sent', 'skip'], sent: ['accepted', 'answered', 'no', 'ready'], accepted: ['answered', 'no', 'sent'], answered: ['accepted', 'no'], no: ['answered', 'accepted', 'sent'], skip: ['ready'] };
const LI_SAID = { sent: 'request sent', accepted: 'request accepted', answered: 'answer came', no: 'closed without an answer', skip: 'person left out', ready: 'person put back' };
async function liChange(request, env, user, personId) {
  const data = await readJson(request, 20000), db = env.DB, at = now(), day = todayInDublin(Date.parse(at));
  const read = () => stmt(db, `SELECT ${LI_PERSON}, p.candidate_id AS customer FROM linkedin_people p LEFT JOIN matches m ON m.id = p.match_id WHERE p.id = ?`, personId).first();
  const person = await read();
  if (!person) fail(404, 'This person was not found.');
  const customer = await liCustomer(db, person.customer), sets = {}, values = [personId, at, person.state], bind = (value) => '?' + values.push(value), log = [];
  user.tracked = true;
  for (const [key, label, max] of [['note', 'Note', 200], ['message', 'Message', 1000], ['follow', 'Second message', 1000]]) {
    if (data[key] === undefined) continue;
    const words = field(typeof data[key] === 'string' ? data[key].replaceAll('\r\n', '\n') : data[key], label, max) || null;
    if (words === person[key]) continue;
    if (key === 'note' ? person.sentOn : key === 'message' ? person.messageAt : person.followAt) fail(409, 'This went out already, so it stays as it was.');
    sets[key] = bind(words);
    // Written by hand: no computer writes to this person any more.
    if (key === 'note' && person.state === 'new' && words) Object.assign(sets, { state: "'ready'", why: 'NULL', state_by: bind(user.email), state_at: '?2' });
    log[0] = 'text for a person changed';
  }
  const { state } = data, back = state === 'ready' && person.state === 'new'; // it stands there already, only without a note
  let first = false;
  if (state !== undefined && state !== person.state && !back) {
    if (!Object.hasOwn(LI_SAID, state)) fail(422, 'Send state as sent, accepted, answered, no, skip or ready.');
    if (!LI_MOVES[person.state].includes(state)) fail(409, 'That does not follow: this person stands at "' + person.state + '".');
    if (state === 'sent' && customer.stop) fail(409, customer.stop);
    if (state === 'ready' && person.state === 'sent' && person.sentOn !== day) fail(409, 'The request went out on another day, so it counts.');
    first = state === 'sent' && !person.sentOn;
    Object.assign(sets, { state: bind(state === 'ready' && person.state === 'skip' && !person.note ? 'new' : state), state_by: bind(user.email), state_at: '?2' }, {
      sent: { accepted_at: 'NULL', answered_at: 'NULL', ...(first ? { sent_on: bind(day), sent_by: bind(user.email) } : {}) }, ready: { sent_on: 'NULL', sent_by: 'NULL' },
      accepted: { accepted_at: 'COALESCE(accepted_at, ?2)', answered_at: 'NULL' }, answered: { accepted_at: 'COALESCE(accepted_at, ?2)', answered_at: '?2' } }[state]);
    log.push(LI_SAID[state]);
  }
  if (data.wrote !== undefined) {
    if (!['message', 'follow', 'none'].includes(data.wrote)) fail(422, 'Send wrote as message, follow or none.');
    if (data.wrote !== 'none' && !['accepted', 'answered'].includes(state ?? person.state)) fail(409, 'Only somebody who accepted gets a message.');
    if (data.wrote === 'follow' && !person.messageAt) fail(409, 'The first message comes before the second.');
    Object.assign(sets, { message: { message_at: 'COALESCE(message_at, ?2)' }, follow: { follow_at: 'COALESCE(follow_at, ?2)' }, none: { message_at: 'NULL', follow_at: 'NULL' } }[data.wrote]);
    log.push({ message: 'message sent', follow: 'second message sent', none: 'message taken back' }[data.wrote]);
  }
  if (!log.length) return json({ person: { ...person, due: liDue(person, at) }, limits: await liLimitsOf(db, person.customer, day) });
  // The most for a day and for 7 days is looked up in the statement itself, so that two people who press at the same moment cannot go over it.
  const most = (sql, value) => `(SELECT COUNT(*) FROM linkedin_people o WHERE o.candidate_id = linkedin_people.candidate_id AND o.sent_on ${sql} ${bind(value)})`;
  const counts = first ? ` AND ${most('=', day)} < ${LI_DAY} AND ${most('>', accessAddDays(day, -7))} < ${LI_WEEK}` : '';
  const [result] = await batch(db, [stmt(db, `UPDATE linkedin_people SET ${Object.entries(sets).map(([column, sql]) => column + ' = ' + sql).join(', ')} WHERE id = ?1 AND state = ?3${counts}`, ...values),
    auditStaff(db, user, 'LinkedIn work: ' + log.at(-1), person.customer, at, true, { person: personId })]);
  const limits = await liLimitsOf(db, person.customer, day);
  if (!result.meta?.changes) fail(409, first && limits.sentToday >= LI_DAY ? LI_DAY + ' requests went out today for this customer. LinkedIn stops accounts that send many, so the next one goes out tomorrow.'
    : first && limits.sentWeek >= LI_WEEK ? LI_WEEK + ' requests went out in 7 days for this customer. LinkedIn stops accounts that send many, so wait a day or two.' : 'Somebody changed this person at the same moment. Look again.');
  const after = await read();
  return json({ person: { ...after, due: liDue(after, at) }, limits });
}
const liLimitsOf = async (db, customer, day) => liLimits((await all(stmt(db, 'SELECT sent_on AS day FROM linkedin_people WHERE candidate_id = ?1 AND sent_on > ?2', customer, accessAddDays(day, -7)))).map((one) => one.day), day);

// A wrong entry, or somebody who asks to be forgotten.
async function liRemove(env, user, personId) {
  const db = env.DB, person = await stmt(db, 'SELECT candidate_id AS customer FROM linkedin_people WHERE id = ?', personId).first();
  if (!person) fail(404, 'This person was not found.');
  await batch(db, [stmt(db, 'DELETE FROM linkedin_people WHERE id = ?', personId), auditStaff(db, user, 'LinkedIn work: person removed', person.customer, now(), true)]);
  return json({ removed: true });
}

async function linkedinStaffRoute(request, env, url, user) {
  const parts = url.pathname.match(/^\/api\/staff\/linkedin\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?$/), method = request.method;
  if (!parts) return null;
  const [first, second, third] = parts.slice(1).map((part) => (part === undefined ? '' : decodePath(part)));
  if (first === 'people' && second && !third) {
    if (method === 'PATCH') return liChange(request, env, user, second);
    if (method === 'DELETE') return liRemove(env, user, second);
  }
  if (!second && method === 'GET') return json(await liView(env, first));
  if (!second && method === 'PUT') return liSave(request, env, user, first);
  if (second === 'write' && !third && method === 'POST') return liAsk(request, env, user, first);
  if (second === 'texts' && third && method === 'PUT') return liText(request, env, user, first, third);
  if (second === 'deliver' && !third && method === 'POST') return liDeliver(env, user, first);
  if (second === 'people' && !third && method === 'POST') return liAdd(request, env, user, first);
  return null;
}

// ---------- The computers of the team ----------
// What waits, and may be worked on: the facts are confirmed, the customer did not stop us, and no other computer that is on is kept for them. ?1 now, ?2 this computer, ?3 since when a computer counts as on.
const liOpen = (more = '') => `SELECT w.candidate_id FROM linkedin_work w WHERE (w.taken_until IS NULL OR w.taken_until <= ?1) AND (w.asked IS NOT NULL OR EXISTS (SELECT 1 FROM linkedin_people p WHERE p.candidate_id = w.candidate_id AND p.state = 'new' AND p.why IS NULL))
  AND EXISTS (SELECT 1 FROM customer_facts f WHERE f.candidate_id = w.candidate_id AND length(f.confirmed_text) > 0) AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = w.candidate_id)
  AND NOT EXISTS (SELECT 1 FROM application_permissions s WHERE s.candidate_id = w.candidate_id AND s.mode = 'withdrawn') AND ${computerKept('w.candidate_id', '?2', '?1', '?3')} IS NULL${more} ORDER BY w.asked IS NULL, w.asked_at LIMIT 1`;
const linkedinWaiting = (agent, at) => [liOpen(), at, agent.name, computerSince(at)]; // for the beat (engine-link.mjs): is there anything for this computer?
const LI_LAPSED = 'A computer took this ' + ENGINE_TRIES + ' times and never finished.';

// not: customers whom this computer can't write for now (the AI that may read about them is at its limit), so that they do not hold up the others.
async function liNext(env, url, agent) {
  if (agent.works === 'paused') return json({ work: null });
  const db = env.DB, at = now(), claim = crypto.randomUUID(), not = JSON.stringify((url.searchParams.get('not') || '').slice(0, 4000).split(',').slice(0, 50));
  const results = await batch(db, [
    // A piece that was taken and never came back is free again. After ENGINE_TRIES it is given up, and the team reads why.
    stmt(db, `UPDATE linkedin_people SET why = ?2 WHERE state = 'new' AND why IS NULL AND candidate_id IN (SELECT w.candidate_id FROM linkedin_work w WHERE w.taken_for = 'notes' AND w.taken_until <= ?1 AND w.tries >= ${ENGINE_TRIES})`, at, LI_LAPSED),
    stmt(db, `UPDATE linkedin_work SET why = CASE WHEN tries >= ${ENGINE_TRIES} AND taken_for <> 'notes' THEN ?2 ELSE why END, asked = CASE WHEN tries >= ${ENGINE_TRIES} AND taken_for <> 'notes' THEN NULL ELSE asked END,
      tries = CASE WHEN tries >= ${ENGINE_TRIES} THEN 0 ELSE tries END, ${LI_FREE} WHERE taken_until <= ?1`, at, LI_LAPSED),
    stmt(db, `UPDATE linkedin_work SET taken = ?4, taken_by = ?2, taken_until = ?5, tries = tries + 1, taken_for = CASE asked WHEN 'write' THEN 'profile' WHEN 'check' THEN 'check' ELSE 'notes' END WHERE candidate_id = (${liOpen(' AND w.candidate_id NOT IN (SELECT value FROM json_each(?6))')})`,
      at, agent.name, computerSince(at), claim, engineLater(at, ENGINE_LEASE_MINUTES), not),
    stmt(db, `SELECT w.candidate_id AS customer, w.taken_for AS what, w.taken_until AS until, w.pasted, w.texts_json AS texts, ${CUSTOMER_NAME} AS name, json_extract(ap.profile_json, '$.roles') AS roles, f.confirmed_text AS facts
      FROM linkedin_work w JOIN customer_facts f ON f.candidate_id = w.candidate_id ${customerNameJoins('w.candidate_id')} WHERE w.taken = ?`, claim),
    stmt(db, `SELECT p.id, p.name, p.title, p.company, m.role, EXISTS (SELECT 1 FROM applications a WHERE a.match_id = p.match_id AND a.status <> 'withdrawn') AS applied FROM linkedin_people p LEFT JOIN matches m ON m.id = p.match_id
      WHERE p.candidate_id = (SELECT w.candidate_id FROM linkedin_work w WHERE w.taken = ? AND w.taken_for = 'notes') AND p.state = 'new' AND p.why IS NULL ORDER BY p.added_at, p.rowid LIMIT ${LI_TOGETHER}`, claim),
  ]);
  const [row, people] = [results[3].results?.[0], results[4].results || []];
  if (!row) return json({ work: null });
  const { customer, what, until, facts } = row;
  return json({ work: { customer, claim, what, until, name: row.name || '', facts: factJobs(facts).text, targets: outreachList(row.roles).slice(0, 20),
    ...(what === 'profile' ? { pasted: row.pasted || '' } : what === 'check' ? { texts: jsonOr(row.texts, []).map(({ id, role, text }) => ({ id, role: role || '', text })) }
      : { people: people.map((one) => ({ ...one, title: one.title || '', role: one.role || '', applied: one.applied === 1 })) }) } });
}

// ---------- What a computer sends back ----------
const liWords = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max).replace(/\p{Cs}/gu, '') : '');
function liTexts(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 9 || !value.every(engineObject)) fail(422, 'Send texts as a list of 2 to 9.');
  const texts = value.map((one) => {
    if (!/^(?:headline|about|role-[1-5]|skills|banner)$/.test(one.id)) fail(422, 'A text has the id headline, about, role-1 to role-5, skills or banner.');
    if (typeof one.text !== 'string' || !one.text.trim() || one.text.length > liMax(one.id)) fail(422, 'The text ' + one.id + ' needs 1 to ' + liMax(one.id) + ' characters.');
    return { id: one.id, title: engineLine(one.title, 160) || one.id, role: engineLine(one.role, 300), hint: engineLine(one.hint, 300), text: liWords(one.text, liMax(one.id)), max: liMax(one.id), was: liWords(one.was, 5000), done: false };
  });
  const ids = new Set(texts.map((one) => one.id));
  if (ids.size !== texts.length || !ids.has('headline') || !ids.has('about')) fail(422, 'Send each text once, and the headline and About always.');
  return texts;
}
function liTextPoints(value, label) {
  if (!engineObject(value) || !Object.entries(LI_FROM_TEXT).every(([id, max]) => Number.isInteger(value[id]) && value[id] >= 0 && value[id] <= max)) fail(422, 'Send points.' + label + ' with whole numbers for ' + Object.keys(LI_FROM_TEXT).join(', ') + '.');
  return Object.fromEntries(Object.keys(LI_FROM_TEXT).map((id) => [id, value[id]]));
}
const liLost = (value) => Object.fromEntries(Object.keys(LI_FROM_TEXT).map((id) => [id, (engineObject(value) && Array.isArray(value[id]) ? value[id] : []).slice(0, 6).map((one) => engineLine(one, 200)).filter(Boolean)]));
const liProblems = (value) => (Array.isArray(value) ? value : []).filter(engineObject).slice(0, 40).map((one) => ({ id: engineLine(one.id, 20), text: engineLine(one.text, 300) })).filter((one) => one.text);

async function liDone(request, env, agent) {
  const data = await readJson(request, 200000), db = env.DB, at = now();
  const id = typeof data.customer === 'string' ? data.customer : '', claim = typeof data.claim === 'string' ? data.claim : '';
  const row = await stmt(db, 'SELECT taken_for AS what, tries, points_json, EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = linkedin_work.candidate_id) AS deleting FROM linkedin_work WHERE candidate_id = ?1 AND taken = ?2 AND taken_by = ?3', id, claim, agent.name).first();
  if (!row) fail(409, 'This piece is not yours any more: somebody changed it, or it was given out again.');
  const mine = 'candidate_id = ?1 AND taken = ?2', theirs = `candidate_id = ?1 AND state = 'new' AND why IS NULL AND EXISTS (SELECT 1 FROM linkedin_work w WHERE w.candidate_id = ?1 AND w.taken = ?2)`;
  const end = (sets, words, ...values) => [stmt(db, `UPDATE linkedin_work SET ${sets}, ${LI_FREE} WHERE ${mine}`, id, claim, ...values), ...(words ? [auditStaff(db, agent, 'LinkedIn work: ' + words, id, at, true)] : [])];
  agent.tracked = true;
  if (row.deleting) { await batch(db, end('asked = NULL, tries = 0', '')); fail(409, 'This person asked for their data to be deleted. Stop all work for them.'); }
  // It was stopped, not tried: a stop, a limit of the AI, no internet.
  if (data.back === true) { await batch(db, end('tries = max(0, tries - 1)', '')); return json({ ok: true }); }
  if (data.failed !== undefined) {
    const why = engineLine(data.failed, 300) || 'It did not work, and the computer did not say why.', last = data.again !== true || row.tries >= ENGINE_TRIES;
    await batch(db, !last ? end('updated_at = ?3', '', at) : row.what === 'notes'
      ? [stmt(db, `UPDATE linkedin_people SET why = ?3 WHERE ${theirs}`, id, claim, why), ...end('tries = 0, updated_at = ?3', 'no notes', at)] : end('asked = NULL, tries = 0, why = ?4, updated_at = ?3', 'no texts', at, why));
    return json({ ok: true });
  }
  const ai = engineLine(data.ai, 40) || null;
  if (row.what === 'notes') {
    const known = (value, most) => { if (value === undefined) return []; if (!Array.isArray(value) || value.length > most || !value.every((one) => engineObject(one) && typeof one.id === 'string')) fail(422, 'Send notes and failed as lists of people.'); return value; };
    const notes = known(data.notes, LI_TOGETHER).map((one) => ({ id: one.id, note: liWords(one.note, 201), message: liWords(one.message, 1001) || null, follow: liWords(one.follow, 1001) || null })), failed = known(data.out, LI_TOGETHER).map((one) => ({ id: one.id, why: engineLine(one.why, 300) || 'No note came out.' }));
    if (!notes.length && !failed.length) fail(422, 'Send at least one person.');
    for (const one of notes) if (!one.note || one.note.length > 200 || one.message?.length > 1000 || one.follow?.length > 1000) fail(422, 'A note has 1 to 200 characters, a message at most 1,000.');
    await batch(db, [
      ...(failed.length ? [stmt(db, `UPDATE linkedin_people SET why = j.value ->> 'why' FROM json_each(?3) j WHERE linkedin_people.id = j.value ->> 'id' AND ${theirs}`, id, claim, JSON.stringify(failed))] : []),
      ...(notes.length ? [stmt(db, `UPDATE linkedin_people SET note = j.value ->> 'note', message = j.value ->> 'message', follow = j.value ->> 'follow', state = 'ready', state_by = ?4, state_at = ?5 FROM json_each(?3) j
        WHERE linkedin_people.id = j.value ->> 'id' AND ${theirs}`, id, claim, JSON.stringify(notes), agent.email, at)] : []),
      ...end('tries = 0, updated_at = ?3', 'notes written', at),
    ]);
    return json({ ok: true });
  }
  if (!engineObject(data.points)) fail(422, 'Send points.');
  const after = liTextPoints(data.points.after, 'after'), problems = JSON.stringify(liProblems(data.problems)), old = jsonOr(row.points_json, null);
  if (row.what === 'check') {
    await batch(db, end(`texts_json = (SELECT json_group_array(json(json_remove(j.value, '$.changed'))) FROM json_each(linkedin_work.texts_json) j), points_json = ?3, problems_json = ?4, asked = NULL, tries = 0, why = NULL, updated_at = ?5`, 'texts checked',
      JSON.stringify({ ...old, after, lost: liLost(data.lost?.after) }), problems, at));
    return json({ ok: true });
  }
  // The points from before are those of the first writing: later the page may have our own texts on it.
  const points = JSON.stringify({ before: old?.before || liTextPoints(data.points.before, 'before'), lostBefore: old?.before ? old.lostBefore : liLost(data.lost?.before), after, lost: liLost(data.lost?.after) });
  await batch(db, end(`texts_json = ?3, points_json = ?4, problems_json = ?5, seen_was_json = COALESCE(seen_was_json, seen_json), written_at = ?6, written_by = ?7, ai = ?8, asked = NULL, tries = 0, why = NULL, updated_at = ?6`, 'texts written',
    JSON.stringify(liTexts(data.texts)), points, problems, at, agent.email, ai));
  return json({ ok: true });
}

async function linkedinAgentRoute(request, env, url, agent) {
  if (url.pathname === '/api/agent/linkedin/next' && request.method === 'GET') return liNext(env, url, agent);
  if (url.pathname === '/api/agent/linkedin/done' && request.method === 'POST') return liDone(request, env, agent);
  return null;
}

// ---------- For other parts of the site ----------
// The two LinkedIn cells of every customer with a running service, for the board of the app (server/app-board.mjs). Two queries for everybody, by indexes only, because the app asks again and again.
//   [{ id,
//      linkedin: { has: LinkedIn is one of the services, status: 'not_started' | 'in_progress' | 'delivered', before, after: points out of 100 or null,
//                  next: what a person does now ('Paste the profile' | 'Order the texts' | 'Put the texts in' | ''), words: what a computer does ('Being written' | 'Waits for a computer' | '') },
//      people: { has: true, today: requests sent today, limit: the most for today, ready: requests and messages a person can send just now, accepted: who accepted and has not answered,
//                words: 'Notes are written' | '' } }]
// A customer who stopped our work, or is being deleted, asks for nothing: no next, no words, nothing ready. Who is not in the list has no running service, so neither cell has anything.
const LI_NEXT = { paste: 'Paste the profile', write: 'Order the texts', 'put-in': 'Put the texts in' };
async function linkedinBoard(db, at) {
  const day = todayInDublin(Date.parse(at));
  const [rows, people] = await Promise.all([
    all(stmt(db, `SELECT c.id, c.paid, s.status, s.score, s.score_before AS scoreBefore, w.pasted IS NOT NULL AS pasted, w.seen_json, w.seen_was_json, w.points_json, json_array_length(w.texts_json) AS texts, w.asked, w.taken_for, w.taken_until,
        EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id = c.id AND p.mode = 'withdrawn') OR EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS stopped
      FROM (SELECT candidate_id AS id, MAX(service IN (${SERVICE_WORK.linkedin.map((id) => `'${id}'`).join()})) AS paid FROM customer_services WHERE removed_at IS NULL AND expires_on >= ?1 GROUP BY candidate_id) c
        LEFT JOIN service_deliverables s ON s.candidate_id = c.id AND s.service = 'linkedin' LEFT JOIN linkedin_work w ON w.candidate_id = c.id`, day)),
    // Each part by its own index: the table holds every request of a year.
    all(stmt(db, `SELECT id, SUM(toWrite) AS toWrite, SUM(toSend) AS toSend, SUM(accepted) AS accepted, SUM(due) AS due, SUM(today) AS today, SUM(week) AS week FROM (
        SELECT candidate_id AS id, state = 'new' AND why IS NULL AS toWrite, state = 'ready' AS toSend, state = 'accepted' AS accepted,
          COALESCE(state = 'accepted' AND ((message_at IS NULL AND message IS NOT NULL) OR (message_at <= ?3 AND follow_at IS NULL AND follow IS NOT NULL)), 0) AS due, 0 AS today, 0 AS week FROM linkedin_people WHERE state IN ('new', 'ready', 'accepted')
        UNION ALL SELECT candidate_id, 0, 0, 0, 0, sent_on = ?1, 1 FROM linkedin_people WHERE sent_on > ?2) GROUP BY id`, day, accessAddDays(day, -7), retentionBefore(at, LI_FOLLOW_DAYS))),
  ]);
  const of = new Map(people.map((one) => [one.id, one]));
  return rows.map((row) => {
    const points = liPoints(row), { toWrite = 0, toSend = 0, accepted = 0, due = 0, today = 0, week = 0 } = of.get(row.id) || {}, status = row.status || 'not_started', limit = Math.min(LI_DAY, today + Math.max(0, LI_WEEK - week)), asks = row.paid === 1 && row.stopped !== 1;
    const step = liStep({ delivered: status === 'delivered', pasted: row.pasted === 1, seen: Boolean(row.seen_json), texts: row.texts > 0, paid: true, begun: true });
    return { id: row.id,
      linkedin: { has: row.paid === 1, status, before: points.before ?? row.scoreBefore ?? null, after: points.after ?? row.score ?? null, next: (asks && !row.asked && LI_NEXT[step]) || '',
        words: !asks || !row.asked ? '' : liHeld(row, at) && row.taken_for !== 'notes' ? 'Being written' : 'Waits for a computer' },
      people: { has: true, today, limit, ready: row.stopped === 1 ? 0 : Math.min(toSend, Math.max(0, limit - today)) + due, accepted, words: toWrite && row.stopped !== 1 ? 'Notes are written' : '' } };
  });
}

// Every night (retention.mjs): somebody nobody wrote to goes after 30 days, the others a year after the last thing that happened. The page of a profile has other people on it too, so it does not stay for ever.
const linkedinNightly = (db, at) => [
  stmt(db, 'DELETE FROM linkedin_people WHERE (sent_on IS NULL AND state_at < ?1) OR state_at < ?2', retentionBefore(at, OUTREACH_KEEP.unwritten), retentionBefore(at, OUTREACH_KEEP.written)),
  stmt(db, 'UPDATE linkedin_work SET pasted = NULL, pasted_by = NULL, pasted_at = NULL WHERE pasted_at < ? AND asked IS NULL', retentionBefore(at, LI_PAGE_DAYS)),
];

// The customer's own copy of their data (application-admin.mjs): their page, the texts for it, and whom a request went to in their name. How the team works stays out.
const linkedinDownload = (reads, id) => [stmt(reads, 'SELECT pasted, pasted_at, texts_json, delivered_at FROM linkedin_work WHERE candidate_id = ?', id),
  stmt(reads, `SELECT name, title, company, url, note, sent_on AS sentOn, accepted_at AS acceptedAt, CASE WHEN message_at IS NOT NULL THEN message END AS message, message_at AS messageAt, CASE WHEN follow_at IS NOT NULL THEN follow END AS secondMessage, follow_at AS secondMessageAt, answered_at AS answeredAt
    FROM linkedin_people WHERE candidate_id = ? AND sent_on IS NOT NULL ORDER BY sent_on`, id)];
const linkedinOwnCopy = ([work], people) => (work || people.length ? { profile: work?.pasted ? { copiedOn: work.pasted_at, text: work.pasted } : null, newTexts: jsonOr(work?.texts_json, []).map(({ title, text }) => ({ title, text })), delivered: work?.delivered_at || null, requests: people } : null);
const LINKEDIN_LOG_OURS = "action NOT LIKE 'LinkedIn work: %'";
