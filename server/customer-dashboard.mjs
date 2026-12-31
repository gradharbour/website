// The customer's dashboard. Two answers fill it, one route saves what the customer tells us and one stops a role before it is sent.
// The customer gets what is important and mandatory: the jobs, the reports, their own details and CV, support and the account. How the team
// works stays with the team: scores, missing keywords, notes, reminders, file names, and the roles it skipped or has not prepared yet
// (Deepak, 23 Dec 2026: "only which are important and mandatory, most access and features remain with our backend team only").
//   GET  /api/progress               Overview and Jobs: the roles, the paid services and the work on them, the sessions, the weekly goal
//   GET, PUT /api/me/addresses       the email for applications and the personal email (POST /again sends its link once more; job-inbox.mjs)
//   GET  /api/me/details             Details: the answers, what is still missing, the CV, the setting, the job-search mailbox
//   PUT  /api/me/details             body { values: { <answer>: … } }: one part of the form or all of it. An answer that is not sent stays as it is
//   POST /api/me/details/tick        body { item, done }: the ticks of the checklist that are the customer's (details-checklist.mjs)
//   PUT  /api/me/tips                body { yes }: may we send tips and offers by email? (mailings.mjs)
//   POST /api/me/applications/stop   body { matchId }: "Stop this application"
//   PUT  /api/staff/candidates/:id/weekly-goal   body { weeklyGoal: 1 to 250, or null }: the team sets it, the customer sees it
// The save that completes the details turns applications on, and so does a CV that comes last. Nobody approves anything.
// The team sees the same two answers through its look at the dashboard (customer-view.mjs).

// ---------- Overview and Jobs ----------
// A role that closed before we applied, or that the customer stopped, still shows for this many days.
const CUSTOMER_ROLE_DAYS = 14;
// The roles a customer sees: every one we applied for, the ones the team is preparing (chosen, or with a tailored CV ready), and for a while
// the ones that closed or were stopped. A pending role whose Apply queue row is closed was dropped, such as a duplicate.
// m: matches, a: applications, d: delegated_work. ?2: the moment CUSTOMER_ROLE_DAYS ago.
const CUSTOMER_PREPARING = `(m.closed_at IS NULL AND m.withdrawn_at IS NULL AND (m.decision = 'approved' OR (m.decision = 'pending' AND m.review_cv_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = m.id AND q.state = 'closed'))))`;
const CUSTOMER_ROLES = `AND (a.id IS NOT NULL OR d.state = 'emailed' OR m.withdrawn_at >= ?2 OR ${CUSTOMER_PREPARING}
      OR (m.closed_at >= ?2 AND (m.decision = 'approved' OR (m.decision = 'pending' AND m.review_cv_id IS NOT NULL))))`;
// How many roles are under "In preparation" and not stopped or closed, for the report's next steps.
const customerPreparing = (db, candidateId) => stmt(db, `SELECT COUNT(*) AS total FROM matches m LEFT JOIN applications a ON a.match_id = m.id
  LEFT JOIN delegated_work d ON d.id = m.id AND d.candidate_id = m.candidate_id
  WHERE m.candidate_id = ? AND a.id IS NULL AND COALESCE(d.state, '') <> 'emailed' AND ${CUSTOMER_PREPARING}`, candidateId).first();

// The work of the team on a customer's CV, LinkedIn profile, letter and interview, and the services that include it. The customer sees what is
// begun and what one of their services includes. The letters of Application Support go out with each role, so they are no work of their own.
const CUSTOMER_WORK = SERVICE_WORK; // services.mjs

async function customerHome(db, candidateId) {
  const reads = gatherReads(db);
  const [applications, deliverables, sessions, permission, services, wishes, wroteTo] = await Promise.all([
    customerProgress(reads, candidateId, { mine: true }), listDeliverables(reads, candidateId), customerSessions(reads, candidateId),
    customerPermission(reads, candidateId), serviceAccessFor(reads, candidateId),
    stmt(reads, 'SELECT weekly_goal AS goal FROM candidate_search_preferences WHERE candidate_id = ?', candidateId).first(),
    outreachWrote(reads, candidateId),
  ]);
  // week: this week as the reports count it (customerWeek), Monday 00:00 Irish time to the next Monday.
  const { start, end } = customerWeek(todayInDublin());
  const included = new Set(services.filter((item) => item.state === 'active').map((item) => item.service));
  const work = deliverables.filter((item) => item.status !== 'not_started' || CUSTOMER_WORK[item.service]?.some((service) => included.has(service)));
  return { applications, deliverables: work.map(({ detail, ...item }) => item), sessions, services,
    permission: { end: permission.end, daysLeft: permission.daysLeft }, goal: wishes?.goal ?? null, week: { start, end }, ...(wroteTo.length ? { wroteTo } : {}) };
}

// One role as the customer sees it: the job, where it stands and its dated steps. item and row: the role as customerProgress built and read it.
// The team's decision is no step: a role in preparation is being prepared, decided or not. The CV, the letter and the proof show once they
// were sent. A message from the employer is a step with its kind, who sent it and its subject; the newest CUSTOMER_MESSAGES of a role keep
// these words, and the ones before them only their name and day.
const CUSTOMER_MESSAGES = 20;
const CUSTOMER_MAIL_MARK = /\s*\|\s*GH-[A-Za-z0-9-]+\s*$/; // the end of the subject of our own emails, which an answer brings back
function customerRole(item, row) {
  const steps = item.timeline.filter((step) => step.stage !== 'approved');
  // Found and sent first, then what came back in the order of its dates (the day of sending has no time of day).
  const head = steps[1]?.stage === 'submitted' ? 2 : 1;
  const timeline = [...steps.slice(0, head), ...steps.slice(head).sort((a, b) => String(a.date).localeCompare(String(b.date)))];
  let told = 0;
  for (const step of [...timeline].reverse()) if (step.kind) {
    told += 1;
    if (step.subject) step.subject = step.subject.replace(CUSTOMER_MAIL_MARK, '');
    for (const key of ['sender', 'subject']) if (told > CUSTOMER_MESSAGES || !step[key]) delete step[key];
  }
  const mine = { id: item.id, company: item.company, role: item.role, location: item.location, url: row.url, stage: item.stage, timeline };
  for (const key of ['appliedBy', 'unconfirmed', 'stoppedByCustomer']) if (item[key]) mine[key] = item[key];
  if (!row.applicationId && row.workState !== 'emailed') return mine;
  if (row.cvVersionId) mine.cvId = row.cvVersionId;
  if (row.hasCover) mine.cover = true;
  if (row.evidenceUrl) mine.proofUrl = row.evidenceUrl;
  // cancelled: for a page that was open before the interview had a state.
  if (item.interview) mine.interview = { ...item.interview, ...(item.interview.state === 'cancelled' ? { cancelled: true } : {}) };
  if (row.applicationId === row.id && row.interviewAt) mine.prep = true; // /api/application-service/:id/interview-prep has a page for it
  if (row.prepared) mine.prepared = row.prepared; // the team shows a page to prepare this interview, at the same address
  return mine;
}

// "About" in a message or a 1-on-1: one of the customer's own roles, or null for something general. The words go into the text itself, so the
// team reads them wherever the message shows; a message keeps the role too (support_messages.match_id).
async function customerAbout(db, user, matchId) {
  if (matchId == null || matchId === '') return null;
  const role = typeof matchId === 'string' && matchId.length <= 200
    && await stmt(db, 'SELECT id, company, role FROM matches WHERE id = ? AND candidate_id = ?', matchId, user.id).first();
  if (!role) fail(422, 'Choose one of your roles, or General.');
  return { id: role.id, name: role.role + ' at ' + role.company };
}

// "Stop this application", for a role in preparation. The role, its Apply queue row and the task about it end together, so nobody goes on with
// it. Pressing it again is no error. A role that was sent, by us or by email, can not be stopped here.
const STOPPED_BY_CUSTOMER = 'The customer stopped this application'; // the note on the Apply queue row
async function customerStop(db, user, matchId) {
  if (typeof matchId !== 'string' || !matchId || matchId.length > 200) fail(422, 'Choose the role to stop.');
  const at = now();
  // 'checking': it went out, and the employer's confirmation is not there yet.
  const SENT = "EXISTS (SELECT 1 FROM applications a WHERE a.match_id = matches.id) OR EXISTS (SELECT 1 FROM delegated_work d WHERE d.id = matches.id AND d.state IN ('checking', 'emailed', 'submitted'))";
  const [stopped] = await batch(db, [
    stmt(db, `UPDATE matches SET decision = 'declined', decided_at = ?1, withdrawn_at = ?1
      WHERE id = ?2 AND candidate_id = ?3 AND decision IN ('approved', 'pending') AND closed_at IS NULL AND NOT (${SENT}) RETURNING id`, at, matchId, user.id),
    trackActivity(db, 'customer', user, 'Customer stopped the application', matchId, at, { candidateId: user.id, afterWrite: true }),
    // Asks only that the customer stopped the role, so pressing again also closes a row that was left open.
    stmt(db, `UPDATE applydesk_queue SET state = 'closed', taken_by = NULL, taken_at = NULL, note = ?1, state_at = ?2, updated_at = ?2
      WHERE match_id = ?3 AND state IN ('ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer')
        AND EXISTS (SELECT 1 FROM matches WHERE id = ?3 AND candidate_id = ?4 AND withdrawn_at IS NOT NULL AND NOT (${SENT}))`, STOPPED_BY_CUSTOMER, at, matchId, user.id),
    stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?1, updated_at = ?1 WHERE status <> 'done'
      AND id = (SELECT task_id FROM applydesk_queue WHERE match_id = ?2 AND candidate_id = ?3 AND state = 'closed')`, at, matchId, user.id),
  ]);
  if (stopped.results?.length) return { stopped: true, matchId };
  const role = await stmt(db, `SELECT withdrawn_at AS stoppedAt, (${SENT}) AS sent FROM matches WHERE id = ? AND candidate_id = ?`, matchId, user.id).first();
  if (!role) fail(404, 'This role is not in your list.');
  if (role.sent) fail(409, 'We already applied for this role, so it cannot be stopped here. Send us a message if you want to withdraw.');
  if (role.stoppedAt) return { stopped: true, matchId };
  fail(409, 'This role is already closed.');
}

// ---------- Details ----------
// "Work authorisation details" in an employer's form: our own sentence from the status and its date. The customer writes a note only when there
// is more to say, and always for "Other", which says nothing by itself.
function workRightText(profile) {
  if (!profile.visaType || profile.visaType === 'other') return '';
  return FORM_VISA_LABELS.get(profile.visaType) + (profile.visaExpiry ? ', valid until ' + accessDayWords(profile.visaExpiry) : '');
}
// Whether a saved text is such a sentence, also one from an earlier status or date. Anything else is the customer's own note.
function workRightOurs(text) {
  return [...FORM_VISA_LABELS.values()].some((label) => text === label || (text.startsWith(label + ', valid until ') && /, valid until \d{1,2} [A-Z][a-z]+ \d{4}$/.test(text)));
}

// Every answer there is, in the shape the form is saved in: what is known (customerKnownAnswers), an empty value for the rest, and our own
// sentence about the right to work unless the customer wrote one.
function detailsWhole(known) {
  const profile = { ...serviceProfile({ mail: 'each', sponsorship: '', authorised: '' }, true), ...known };
  const own = String(profile.workRight || '').trim();
  if (!own || workRightOurs(own)) profile.workRight = workRightText(profile);
  return profile;
}

// Complete and valid, so our team can apply with it.
function detailsReady(profile) {
  if (detailsMissing(profile).length) return false;
  try { serviceProfile(profile); return true; } catch { return false; }
}

async function detailsRecord(db, candidateId) {
  const reads = gatherReads(db);
  const [permission, draft, cv, deletion, known] = await Promise.all([
    stmt(reads, 'SELECT * FROM application_permissions WHERE candidate_id = ?', candidateId).first(),
    stmt(reads, 'SELECT profile_json, updated_at FROM onboarding_drafts WHERE candidate_id = ?', candidateId).first(),
    getCv(reads, candidateId),
    stmt(reads, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', candidateId).first(),
    customerKnownAnswers(reads, candidateId),
  ]);
  return { permission, draft, cv, deletion: Boolean(deletion), known };
}

async function customerDetails(env, user) {
  const reads = gatherReads(env.DB);
  const [list, permission, cv, deletion, mailbox] = await Promise.all([
    detailsChecklist(reads, user.id),
    stmt(reads, 'SELECT mode, revision, updated_at AS updatedAt FROM application_permissions WHERE candidate_id = ?', user.id).first()
      .then(async (row) => row && { ...row, setBy: await setupSetBy(reads, user.id, row.revision) }),
    getCv(reads, user.id),
    // An account that the team deleted stays from the moment they are here (accountUsed), and this may be read a moment earlier.
    stmt(reads, `SELECT ${accountServed('?1')} AS served, d.candidate_id AS leaves, d.goes_on AS goesOn, ${mailTipsAgreed('?2')} AS agreed, (SELECT tips FROM candidates WHERE id = ?1) AS tips
      FROM (SELECT 1) LEFT JOIN service_deletion_requests d ON d.candidate_id = ?1 AND d.how IS NOT 'team'`, user.id, user.email).first(),
    jobMailboxRow(reads, user.id),
  ]);
  const answers = Object.fromEntries(DETAILS_FORM.filter(([key]) => list.answers[key] !== undefined).map(([key]) => [key, list.answers[key]]));
  if (workRightOurs(String(answers.workRight || ''))) answers.workRight = '';
  // served: they have or had a service, so our team deletes the account when they ask. Everybody else's goes by itself on goesOn, and until then they can keep it (accounts.mjs).
  // tips: whether they get tips and offers by email, and whether the first page still asks (mailings.mjs): once, and only somebody without a service.
  return { answers, items: list.items, open: list.open, complete: list.complete, cv, deletion: Boolean(deletion.leaves), goesOn: deletion.goesOn, served: Boolean(deletion.served),
    tips: { on: Boolean(deletion.agreed), ask: !deletion.agreed && !deletion.tips && !deletion.served },
    service: permission || { mode: null, revision: 0, updatedAt: null, setBy: null },
    mailbox: { available: jobMailboxOffered(env, user), address: mailbox?.address || null, connected: Boolean(mailbox && !mailbox.disconnected_at) },
    visaMax: permissionEndMax() };
}

// by: the teammate who fills it in for the customer ({ user, channel, note }): the same record and the same checks, except that a part may
// stay unfinished, because a call seldom brings every answer.
async function detailsSave(request, env, user, by = null) {
  const { values, ...told } = await readJson(request, 60000);
  if (by) Object.assign(by, { channel: setupChannel(told.channel), note: field(told.note, 'Note', 300) });
  const sent = {};
  const keys = [...DETAILS_FORM.map(([key]) => key), ...(by ? DETAILS_TEAM : [])];
  if (values && typeof values === 'object' && !Array.isArray(values)) for (const key of keys) if (values[key] !== undefined) sent[key] = values[key];
  if (!Object.keys(sent).length) fail(422, 'Send the details to save.');
  // Somebody else can save another part at the same moment (a second tab, the team): then this part goes on top of what they saved.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (await detailsSaveOnce(env, user, new URL(request.url).origin, { ...sent }, values.linkedinWas, by)) return json(await customerDetails(env, user));
  }
  fail(409, by ? 'The customer or a teammate is changing these details now. Try again.' : 'Your details changed in another tab. Reload this page and try again.');
}

// Saves the answers that were sent. False when the saved details changed since they were read here, and nothing was written then.
async function detailsSaveOnce(env, user, origin, sent, linkedinWas, by = null) {
  const db = env.DB;
  const record = await detailsRecord(db, user.id);
  const { permission, draft, cv, known } = record;
  if (record.deletion) fail(409, ACCOUNT_LEAVING);
  const has = (...keys) => keys.some((key) => sent[key] !== undefined);
  // linkedinWas: the link the page was filled with. The same link sent back was not changed by the customer, so a newer one that the team saved
  // meanwhile stays (as linkedinInForm does for the team's form).
  const linkBefore = known.linkedin || '';
  if (has('linkedin')) sent.linkedin = sent.linkedin === linkedinWas || (!sent.linkedin && linkedinWas === undefined) ? linkBefore : linkedinProfileUrl(sent.linkedin) || '';
  // Only what was sent is checked, with the answer it belongs to: a date with its status, one salary with the other.
  const form = { mail: 'each', sponsorship: '', authorised: '', ...sent };
  for (const pair of [['visaType', 'visaExpiry'], ['expectedPay', 'minimumPay'], ['lives', 'phone']]) if (has(...pair)) for (const key of pair) if (form[key] === undefined) form[key] = known[key];
  // Permission and pay are those of a country: a new country is checked with the permission that is saved, and a phone gets the code of the place where they live.
  form.country ??= known.country;
  if (has('country')) form.visaType ??= known.visaType;
  if (has('lives') && known.phone) sent.phone ??= known.phone;
  const clean = serviceProfile(form, true);
  const next = { ...known };
  for (const key of Object.keys(sent)) next[key] = clean[key];
  if (has('visaType')) { sent.visaExpiry ??= clean.visaExpiry; next.visaExpiry = clean.visaExpiry; sent.workRight ??= next.workRight || ''; }
  const profile = detailsWhole(next);
  const missing = detailsMissing(profile).filter(([key]) => has(key));
  if (missing.length && !by) fail(422, 'Fill in: ' + missing.map(([, label]) => detailsLabel(label, profile.country)).join(', ') + '.');
  const at = now();
  if (has('roles', 'locations')) profile.jobWantedAt = at;
  // How the team got the answers stays on record, as for its other work on the set-up (customer-setup.mjs).
  const setup = by ? [stmt(db, `INSERT INTO customer_setups (id, candidate_id, revision, action, channel, note, staff_email, created_at) VALUES (?, ?, NULL, 'profile', ?, ?, ?, ?)`,
    crypto.randomUUID(), user.id, by.channel, by.note, by.user.email, at)] : [];
  if (!permission && cv && detailsReady(profile)) return detailsSwitchOn(env, user, origin, record, profile, Object.keys(sent), at, by?.user || null, setup);

  const table = permission ? 'application_permissions' : 'onboarding_drafts';
  const text = JSON.stringify(profile);
  const saved = [`EXISTS (SELECT 1 FROM ${table} WHERE candidate_id = ? AND updated_at = ? AND profile_json = ?)`, user.id, at, text];
  const [, written] = await batch(db, [
    by ? stmt(db, 'SELECT 1') : ensureCandidate(db, user),
    permission
      // The setting stays as it is: a pause stays a pause, and only "Start applications again" ends it.
      ? stmt(db, `UPDATE application_permissions SET profile_json = ?, revision = revision + 1, updated_at = ? WHERE candidate_id = ? AND revision = ? RETURNING updated_at`,
        text, at, user.id, permission.revision)
      : stmt(db, `INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(candidate_id) DO UPDATE SET cv_id = excluded.cv_id, profile_json = excluded.profile_json, updated_at = excluded.updated_at
          WHERE onboarding_drafts.updated_at = ? AND onboarding_drafts.profile_json = ? RETURNING updated_at`,
        user.id, cv?.id || '', text, at, draft?.updated_at || '', draft?.profile_json || ''),
    trackActivity(db, by ? 'staff' : 'customer', by?.user || user, 'Details saved', user.id, at, { candidateId: user.id, afterWrite: true, details: { answers: Object.keys(sent) } }),
    ...setup,
    ...(permission ? [stmt(db, `INSERT OR IGNORE INTO application_permission_events SELECT candidate_id, revision, mode, updated_at FROM application_permissions
        WHERE candidate_id = ? AND updated_at = ?`, user.id, at)] : []),
    // The team's form opens with its own saved progress when there is any, so the same answers go there too.
    ...(permission && draft ? [stmt(db, `UPDATE onboarding_drafts SET profile_json = ?, updated_at = ? WHERE candidate_id = ? AND profile_json = ? AND ${saved[0]}`,
      JSON.stringify({ ...jsonOr(draft.profile_json, {}), ...Object.fromEntries(Object.keys(sent).map((key) => [key, profile[key]])) }), at, user.id, draft.profile_json, ...saved.slice(1))] : []),
    ...detailsCopies(db, user.id, profile, Object.keys(sent), at, saved),
    // Last: it writes the link into the form again, and the copies above look for the form as it was saved.
    ...linkedinFromForm(db, by?.user || user, user.id, by ? by.user.email : 'customer', profile, linkBefore, table, at),
  ]);
  return written.results.length > 0;
}

// The first time everything is there: applications go on, and the customer gets the email that says so. by: the teammate, when it was not the
// customer who brought the last piece.
async function detailsSwitchOn(env, user, origin, { cv, draft, known }, profile, keys, at, by = null, more = []) {
  const db = env.DB;
  profile.jobWantedAt = at;
  const text = JSON.stringify(profile);
  const saved = ['EXISTS (SELECT 1 FROM application_permissions WHERE candidate_id = ? AND updated_at = ? AND profile_json = ?)', user.id, at, text];
  // Who wrote the LinkedIn link: the teammate only when it was among the answers they typed.
  const linkBy = by && keys.includes('linkedin') ? by : null;
  const revision = await serviceSettingSave(env, user, origin, { previous: null, mode: 'active', cvId: cv.id, profile, at, more: [
    trackActivity(db, !by ? 'customer' : by.isAgent ? 'agent' : 'staff', by || user, 'Application service turned on', user.id, at, { candidateId: user.id, afterWrite: true, details: { mode: 'active', revision: 1 } }),
    ...(draft ? [stmt(db, `DELETE FROM onboarding_drafts WHERE candidate_id = ? AND profile_json = ? AND ${saved[0]}`, user.id, draft.profile_json, ...saved.slice(1))] : []),
    ...detailsCopies(db, user.id, profile, keys, at, saved),
    ...linkedinFromForm(db, linkBy || user, user.id, linkBy ? linkBy.email : 'customer', profile, known.linkedin || '', 'application_permissions', at),
    ...more,
  ] });
  return revision !== null;
}

// Turns applications on when everything is there and nothing was ever on. True when it did. "Start" on the page asks for it too.
async function detailsStart(env, user, origin, by = null) {
  const record = await detailsRecord(env.DB, user.id);
  if (record.permission || record.deletion || !record.cv) return false;
  const profile = detailsWhole(record.known);
  return detailsReady(profile) && detailsSwitchOn(env, { ...user }, origin, record, profile, [], now(), by);
}

// After a CV upload, by the customer or by our team: details that waited only for the CV are complete now. The CV is saved in any case, so
// a start that fails is no answer to the upload: the page offers "Start" then.
async function detailsAfterCv(env, user, origin, by = null) {
  try { await detailsStart(env, user, origin, by); } catch (error) { console.error('Applications not turned on after a CV upload:', error?.name || 'Error'); }
}

// The answers of the form in the two older records that the lists, the emails and the agents read: the account's profile and the search
// preferences. They are copies: the form is where a detail is asked and changed. sent: the answers of this save, which are copied as they
// are, also empty; of the others only the ones that have a value, so nothing older is lost. saved: SQL that is true when the form was
// written in this same batch, and its values.
const DETAILS_EDUCATION_COPY = { bachelor: "Bachelor's", master: "Master's", phd: 'Doctorate', certificate: 'Diploma', secondary: 'Other', other: 'Other' };
function detailsCopies(db, candidateId, profile, sent, at, saved = ['1']) {
  const [guard, ...proof] = saved;
  const copy = (key, value = String(profile[key] ?? '')) => (sent.includes(key) || value ? value : null);
  const level = detailsLevel(profile.seniority || '');
  const seniority = !level || DETAILS_LEVELS.some(([word]) => word === level) ? level : null;
  // The older record knows six kinds of money (0008_search_preferences.sql). An amount in another one stays in the form alone.
  const money = landMoney(profile.country || 'IE'), pay = Number.isSafeInteger(profile.minimumPay) && ['EUR', 'GBP', 'USD', 'CAD', 'AUD', 'INR'].includes(money) ? profile.minimumPay : null;
  const payKept = sent.includes('minimumPay') || pay !== null ? 0 : 1;
  const visa = profile.visaType ? { type: VISA_TO_PERMISSION[profile.visaType] ?? null, end: SERVICE_VISA_NO_EXPIRY.includes(profile.visaType) ? null : profile.visaExpiry || null } : null;
  return [
    stmt(db, `INSERT INTO candidate_profiles (candidate_id, name, location, target_roles, skills, education_level, employment_preferences, updated_at)
      SELECT candidate_id, COALESCE(name, ''), COALESCE(location, ''), COALESCE(roles, ''), COALESCE(skills, ''), COALESCE(education, ''), '', at
      FROM (SELECT ? AS candidate_id, ? AS name, ? AS location, ? AS roles, ? AS skills, ? AS education, ? AS at) WHERE ${guard}
      ON CONFLICT(candidate_id) DO UPDATE SET name = COALESCE(?, candidate_profiles.name), location = COALESCE(?, candidate_profiles.location),
        target_roles = COALESCE(?, candidate_profiles.target_roles), skills = COALESCE(?, candidate_profiles.skills),
        education_level = COALESCE(?, candidate_profiles.education_level), updated_at = excluded.updated_at`,
    candidateId, ...[copy('name'), copy('locations'), copy('roles'), copy('skills'), DETAILS_EDUCATION_COPY[profile.educationLevel] ?? null], at, ...proof,
    copy('name'), copy('locations'), copy('roles'), copy('skills'), DETAILS_EDUCATION_COPY[profile.educationLevel] ?? null),
    stmt(db, `INSERT INTO candidate_search_preferences (candidate_id) SELECT ? WHERE ${guard} ON CONFLICT(candidate_id) DO NOTHING`, candidateId, ...proof),
    // A minimum in another currency was given in the older form and is not the amount asked here: an empty box leaves it.
    stmt(db, `UPDATE candidate_search_preferences SET seniority = COALESCE(?, seniority),
        minimum_annual_pay = CASE WHEN ? = 1 OR (? IS NULL AND currency NOT IN ('', ?)) THEN minimum_annual_pay ELSE ? END,
        currency = CASE WHEN ? = 1 OR (? IS NULL AND currency NOT IN ('', ?)) THEN currency WHEN ? IS NULL THEN '' ELSE ? END,
        permission_type = COALESCE(?, permission_type), permission_end = CASE WHEN ? = 1 THEN ? ELSE permission_end END
      WHERE candidate_id = ? AND ${guard}`,
    sent.includes('seniority') || seniority ? seniority : null, payKept, pay, money, pay, payKept, pay, money, pay, money, visa?.type ?? null, visa ? 1 : 0, visa?.end ?? null, candidateId, ...proof),
  ];
}

// ---------- Routes ----------
// The page before 23 Dec 2026 asked for these addresses. One that is still open in a browser is told to load the new page. The two older
// addresses of "Stop this application" still work, because a role can be sent any minute. Both can go with the release after this one.
const CUSTOMER_OLD_PAGE = /^(?:GET \/api\/(?:sessions|cv|application-service)|[A-Z]+ \/api\/(?:overview|report|cv-versions|matches|applications(?:\/[^/]+\/history)?|profile|search-preferences|linkedin|services|deliverables|me\/(?:job-accounts|details-checklist(?:\/tick)?)|application-service\/(?:draft|linkedin-copy|feedback\/[^/]+)))$/;

async function customerDashboardRoute(request, env, url, user) {
  const { pathname } = url;
  const { method } = request;
  const only = (...allowed) => { if (!allowed.includes(method)) fail(405, 'Use ' + allowed.join(' or ') + ' here.'); };
  if (pathname === '/api/progress') {
    only('GET');
    return json(await customerHome(env.DB, user.id));
  }
  if (pathname === '/api/me/details') {
    only('GET', 'PUT');
    return method === 'PUT' ? detailsSave(request, env, user) : json(await customerDetails(env, user));
  }
  if (pathname === '/api/me/addresses') {
    only('GET', 'PUT');
    return method === 'PUT' ? addressesSave(request, env, user.id, { kind: 'customer', user }) : json(addressesView(await customerAddresses(env.DB, user.id)));
  }
  if (pathname === '/api/me/addresses/again') { only('POST'); return personalProofAgain(env, user.id, { kind: 'customer', user }); }
  if (pathname === '/api/me/tips') { only('PUT'); return tipsAnswer(request, env, user); }
  if (pathname === '/api/me/details/tick') {
    only('POST');
    await detailsTick(request, env, user, user.id, false);
    return json(await customerDetails(env, user));
  }
  if (pathname === '/api/me/applications/stop' || pathname === '/api/me/applydesk/stop') {
    only('POST');
    return json(await customerStop(env.DB, user, (await readJson(request, 500)).matchId));
  }
  const decision = pathname.match(/^\/api\/matches\/([^/]+)\/decision$/);
  if (decision) {
    only('POST');
    if ((await readJson(request, 2000)).decision !== 'withdraw') fail(409, 'Our team decides on roles for you. You can only stop an application.');
    return json(await customerStop(env.DB, user, decodePath(decision[1])));
  }
  if (CUSTOMER_OLD_PAGE.test(method + ' ' + pathname)) fail(410, 'Your dashboard was updated. Reload this page.');
  return null;
}

// PUT /api/staff/candidates/:id/details { values, channel, note }: the team fills in the customer's own details (staff-customer-setup.js).
async function staffDetails(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/details$/);
  if (!match) return null;
  if (request.method !== 'PUT') fail(405, 'Use PUT to save the details.');
  const customer = await stmt(env.DB, 'SELECT id, email FROM candidates WHERE id = ?', decodePath(match[1])).first();
  if (!customer) fail(404, 'This customer was not found.');
  user.tracked = true;
  return detailsSave(request, env, customer, { user });
}

async function staffWeeklyGoal(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/weekly-goal$/);
  if (!match) return null;
  if (request.method !== 'PUT') fail(405, 'Use PUT to set the weekly goal.');
  const id = decodePath(match[1]);
  if (!await candidateExists(env.DB, id)) fail(404, 'This customer was not found.');
  const { weeklyGoal } = await readJson(request, 200);
  if (weeklyGoal !== null && (!Number.isInteger(weeklyGoal) || weeklyGoal < 1 || weeklyGoal > 250)) fail(422, 'Set a weekly goal from 1 to 250, or none.');
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO candidate_search_preferences (candidate_id, weekly_goal) VALUES (?, ?)
      ON CONFLICT(candidate_id) DO UPDATE SET weekly_goal = excluded.weekly_goal`, id, weeklyGoal),
    auditStaff(env.DB, user, weeklyGoal ? 'Set the weekly goal to ' + weeklyGoal + ' applications' : 'Removed the weekly goal', id, now()),
  ]);
  return json({ weeklyGoal });
}
