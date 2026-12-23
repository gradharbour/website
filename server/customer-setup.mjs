// Customer set-up by the team (Deepak, 10 Dec 2026). A lead becomes a customer on a call and asks the team to do it
// for them: create the account, fill the application form, upload the CV, turn the application service on, pause it or
// withdraw it. Each step writes the customer's own record (candidates, onboarding_drafts, candidate_cvs,
// application_permissions), the same rows the customer's dashboard reads and writes, so there is one record and an
// edit on either side shows on the other. When the customer signs in with that email, canonicalUser (agents.mjs) opens
// this record. Each step also writes a customer_setups row: what was done, how the customer asked, the date and the
// staff member. The customer gets an email for the new account and for every on, pause or withdraw, saying the team
// did it on their instruction and how to undo it. Paid services stay owner-only (service-access.mjs).
// Routes (staff need 'ops': owners and admins):
//   POST /api/staff/customers                              create the customer by email, or open the existing one
//   GET  /api/staff/candidates/:id/application-service     the form, the CV, the setting and the set-up history
//   PUT  /api/staff/candidates/:id/application-service     save a draft, or turn the service on, pause or withdraw
//   POST /api/staff/candidates/:id/cv?channel=…            upload the customer's CV (PDF body, like /api/cv)
const SETUP_CHANNELS = new Map([['whatsapp-call', 'WhatsApp call'], ['whatsapp', 'WhatsApp message'], ['phone', 'phone call'],
  ['email', 'email'], ['in-person', 'in person']]);

function setupChannel(value) {
  if (!SETUP_CHANNELS.has(value)) fail(422, 'Choose how the customer asked: WhatsApp call, WhatsApp message, phone call, email or in person.');
  return value;
}

// "on your instruction (WhatsApp call, 10 December 2026)", for the customer's emails.
function setupInstruction(data) {
  return 'on your instruction (' + (SETUP_CHANNELS.get(data.channel) || 'your request') + ', ' + accessDayWords(data.day) + ')';
}

function setupActivity(db, user, action, candidateId, at) {
  return trackActivity(db, user.isAgent ? 'agent' : 'staff', user, 'Customer set-up: ' + action, candidateId, at, { candidateId, afterWrite: true });
}

async function setupCandidate(db, id) {
  const row = await stmt(db, 'SELECT id, email FROM candidates WHERE id = ?', id).first();
  if (!row) fail(404, 'No customer has this ID.');
  return row;
}

async function setupNotDeleted(db, id) {
  if (await stmt(db, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', id).first()) fail(409, 'This customer has asked for their account to be deleted.');
}

async function setupCreate(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 4000);
  const email = cleanEmail(data.email);
  if (!email) fail(422, 'Enter the customer\'s email address.');
  const name = field(data.name, 'Name', 120, true);
  const channel = setupChannel(data.channel);
  const note = field(data.note, 'Note', 300);
  const at = now();
  // The lead with this email is now a customer (CRM status Customer).
  const convert = stmt(db, "UPDATE funnel_leads SET status = 'converted', updated_at = ? WHERE email = ? COLLATE NOCASE AND status <> 'converted'", at, email);
  const existing = await stmt(db, 'SELECT id FROM candidates WHERE email = ? COLLATE NOCASE ORDER BY created_at, id LIMIT 1', email).first();
  if (existing) {
    await run(convert);
    return json({ id: existing.id, created: false });
  }
  const id = 'gh-' + crypto.randomUUID();
  const notice = 'setup-' + id;
  const profile = serviceProfile({ name, mail: 'each', sponsorship: '', authorised: '' }, true);
  user.tracked = true;
  await batch(db, [
    stmt(db, 'INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, email, at),
    stmt(db, 'INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES (?, ?, ?, ?)', id, '', JSON.stringify(profile), at),
    stmt(db, `INSERT INTO customer_setups (id, candidate_id, revision, action, channel, note, staff_email, created_at)
      VALUES (?, ?, NULL, 'account', ?, ?, ?, ?)`, crypto.randomUUID(), id, channel, note, user.email, at),
    setupActivity(db, user, 'account created', id, at),
    convert,
    stmt(db, `INSERT OR IGNORE INTO service_mail (id, candidate_id, kind, next_at, payload_json) VALUES (?, ?, 'account-setup', ?, ?)`,
      notice, id, at, JSON.stringify({ channel, day: todayInDublin() })),
  ]);
  await accessSendNow(env, new URL(request.url).origin, notice);
  return json({ id, created: true }, 201);
}

async function setupView(env, id) {
  const db = env.DB;
  const candidate = await setupCandidate(db, id);
  const [permission, draft, cv, setups, deletion] = await Promise.all([
    stmt(db, 'SELECT * FROM application_permissions WHERE candidate_id = ?', id).first(),
    stmt(db, 'SELECT cv_id, profile_json, updated_at FROM onboarding_drafts WHERE candidate_id = ?', id).first(),
    getCv(db, id),
    all(stmt(db, `SELECT action, channel, note, staff_email AS staffEmail, revision, created_at AS at FROM customer_setups
      WHERE candidate_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50`, id)),
    stmt(db, 'SELECT requested_at FROM service_deletion_requests WHERE candidate_id = ?', id).first(),
  ]);
  return json({
    id, email: candidate.email, cv, setups, deletion: Boolean(deletion),
    permission: permission ? { mode: permission.mode, revision: permission.revision, cvId: permission.cv_id,
      profile: JSON.parse(permission.profile_json), updatedAt: permission.updated_at } : null,
    draft: draft ? { cvId: draft.cv_id, profile: JSON.parse(draft.profile_json), updatedAt: draft.updated_at } : null,
    channels: [...SETUP_CHANNELS].map(([value, label]) => ({ value, label })),
  });
}

// The customer's LinkedIn link before a save of the form: the one the form shows. That is the saved progress when there is any, else the
// confirmed form (both pages fill the form that way), and when it has none, the link saved on its own (customer-links.mjs). The date of the
// rows says nothing: a pause also gives the confirmed form a new one (QA 23 Dec 2026).
async function linkedinBefore(db, id, draft, permission) {
  return jsonOr((draft || permission)?.profile_json, {})?.linkedin || (await linkedinFor(db, id)).url || '';
}

// The link of a form that is about to be saved, by the team here or by the customer (application-service.mjs). linkedinWas: the
// link the form was filled with. The same link sent back was not changed by the person, so the link saved now stays: somebody
// may have saved a newer one while the form was open, and that does not change the form's date. A page from before linkedinWas
// does not say what it showed, so an empty box there is no wish to remove the link. Returns the link before the save, for
// linkedinFromForm.
async function linkedinInForm(db, id, data, draft, permission) {
  const before = await linkedinBefore(db, id, draft, permission);
  if (data.linkedin === data.linkedinWas || (!data.linkedin && data.linkedinWas === undefined)) data.linkedin = before;
  return before;
}

// The LinkedIn link typed into the form is the customer's link as well (customer-links.mjs), the last change wins (QA 23 Dec
// 2026, B13). Only when it differs from the link before the save (linkedinBefore): a form saved again is not a change. Returns the
// writes for the batch that saves the form in this table at this moment: a link that failed on its own was lost, because the form had it
// already. by: who saved it, as saveLinkedin keeps it (a staff email, or 'customer').
function linkedinFromForm(db, user, id, by, profile, before, table, at) {
  if (profile.linkedin === before || (profile.linkedin && !linkedinOrNull(profile.linkedin))) return [];
  return linkedinWrites(db, user, id, linkedinOrNull(profile.linkedin), by, at, { table, link: profile.linkedin });
}

async function setupSave(request, env, user, id) {
  const db = env.DB;
  await setupCandidate(db, id);
  const data = await readJson(request, 30000);
  const channel = setupChannel(data.channel);
  const note = field(data.note, 'Note', 300);
  await setupNotDeleted(db, id);
  const cv = await getCv(db, id);
  const at = now();
  user.tracked = true;
  const setup = (action) => stmt(db, `INSERT INTO customer_setups (id, candidate_id, revision, action, channel, note, staff_email, created_at)
    SELECT ?, candidate_id, ${action === 'profile' ? 'NULL' : 'revision'}, ?, ?, ?, ?, ? FROM ${action === 'profile' ? 'onboarding_drafts' : 'application_permissions'}
    WHERE candidate_id = ? AND updated_at = ?`, crypto.randomUUID(), action, channel, note, user.email, at, id, at);

  const savedDraft = await stmt(db, 'SELECT profile_json, updated_at FROM onboarding_drafts WHERE candidate_id = ?', id).first();
  const savedPermission = await stmt(db, 'SELECT profile_json, updated_at FROM application_permissions WHERE candidate_id = ?', id).first();
  const savedLinkedin = await linkedinInForm(db, id, data, savedDraft, savedPermission);
  if (data.mode === 'draft') {
    const profile = serviceProfile(serviceKeepAnswers(data, savedDraft, savedPermission), true);
    const [saved] = await batch(db, [
      stmt(db, `INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(candidate_id) DO UPDATE SET cv_id = excluded.cv_id, profile_json = excluded.profile_json, updated_at = excluded.updated_at
        WHERE onboarding_drafts.updated_at = ? RETURNING updated_at`, id, cv?.id || '', JSON.stringify(profile), at, typeof data.previous === 'string' ? data.previous : ''),
      setup('profile'),
      setupActivity(db, user, 'form saved', id, at),
      ...linkedinFromForm(db, user, id, user.email, profile, savedLinkedin, 'onboarding_drafts', at),
    ]);
    if (!saved.results.length) fail(409, 'The customer or a teammate changed this form. Reload it and try again.');
    return json({ updatedAt: at });
  }

  // Turn on, pause or withdraw: the same rules and the same rows as the customer's own setting (application-service.mjs).
  if (!['paused', 'withdrawn', 'active'].includes(data.mode)) fail(422, 'Choose an application setting.');
  const previous = await stmt(db, 'SELECT * FROM application_permissions WHERE candidate_id = ?', id).first();
  if (!Number.isSafeInteger(data.revision) || data.revision !== (previous?.revision || 0)) fail(409, 'The customer or a teammate changed this setting. Reload it and try again.');
  if (data.mode === 'active' && (!cv || data.cvId !== cv.id || data.consent !== SERVICE_CONSENT ||
    data.confirmed !== true || data.apply !== true || data.tailor !== true)) {
    fail(422, 'Upload the customer\'s CV, and confirm they agreed to their facts, to applications and to tailored CVs.');
  }
  const profile = data.mode === 'active' ? serviceProfile(serviceKeepAnswers(data, savedDraft, savedPermission)) : JSON.parse(previous?.profile_json || '{}');
  const modeChanged = previous ? previous.mode !== data.mode : data.mode === 'active';
  const notice = modeChanged ? 'mode-' + id + '-' + data.mode + '-' + at : null;
  const [updated] = await batch(db, [
    stmt(db, `INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, ?, ?, ?)
      ON CONFLICT(candidate_id) DO UPDATE SET mode = excluded.mode, revision = application_permissions.revision + 1, cv_id = excluded.cv_id,
        profile_json = excluded.profile_json, updated_at = excluded.updated_at WHERE application_permissions.revision = ? RETURNING revision`,
      id, data.mode, data.mode === 'active' ? cv.id : previous?.cv_id || '', JSON.stringify(profile), at, data.revision),
    stmt(db, 'INSERT OR IGNORE INTO application_permission_events SELECT candidate_id, revision, mode, updated_at FROM application_permissions WHERE candidate_id = ? AND updated_at = ?', id, at),
    setup(data.mode),
    setupActivity(db, user, { active: 'application service turned on', paused: 'application service paused', withdrawn: 'application service withdrawn' }[data.mode], id, at),
    ...(notice ? [stmt(db, `INSERT OR IGNORE INTO service_mail (id, candidate_id, kind, next_at, payload_json) SELECT ?, ?, 'service-mode', ?, ?
      WHERE EXISTS (SELECT 1 FROM application_permissions WHERE candidate_id = ? AND updated_at = ? AND mode = ?)`,
      notice, id, at, JSON.stringify({ mode: data.mode, by: 'team', channel, day: todayInDublin() }), id, at, data.mode),
      // QA 17 Dec 2026 (G12): the customer's own "paused" or "withdrawn" email waits 10 minutes (application-service.mjs).
      // This team change is sent now, so an earlier customer email that has not gone yet is dropped.
      stmt(db, `DELETE FROM service_mail WHERE candidate_id = ? AND kind = 'service-mode' AND sent_at IS NULL AND id <> ?
        AND json_extract(payload_json, '$.by') IS NULL AND json_extract(payload_json, '$.mode') IN ('paused', 'withdrawn')
        AND EXISTS (SELECT 1 FROM application_permissions WHERE candidate_id = ? AND updated_at = ? AND mode = ?)`, id, notice, id, at, data.mode)] : []),
    ...(data.mode === 'active' ? linkedinFromForm(db, user, id, user.email, profile, savedLinkedin, 'application_permissions', at) : []),
  ]);
  if (!updated.results?.length) fail(409, 'The customer or a teammate changed this setting. Reload it and try again.');
  if (data.mode === 'active') {
    // The permission answer given here shows in My services and on the customer's card too, as when the customer confirms
    // the form (application-service.mjs; QA 23 Dec 2026, B9).
    await batch(db, [stmt(db, 'DELETE FROM onboarding_drafts WHERE candidate_id = ? AND updated_at <= ?', id, at), profileToPermissionWrite(db, id, profile)].filter(Boolean));
  }
  await accessSendNow(env, new URL(request.url).origin, notice);
  return json({ mode: data.mode, revision: updated.results[0].revision });
}

async function setupCv(request, env, user, id) {
  const db = env.DB;
  const candidate = await setupCandidate(db, id);
  const url = new URL(request.url);
  const channel = setupChannel(url.searchParams.get('channel'));
  await setupNotDeleted(db, id);
  const response = await saveCv(request, env, { id, email: candidate.email });
  const at = now();
  user.tracked = true;
  await batch(db, [
    stmt(db, `INSERT INTO customer_setups (id, candidate_id, revision, action, channel, note, staff_email, created_at)
      VALUES (?, ?, NULL, 'cv', ?, '', ?, ?)`, crypto.randomUUID(), id, channel, user.email, at),
    setupActivity(db, user, 'CV uploaded', id, at),
  ]);
  return response;
}

// The customer's own view: who set the live application setting, when it was the team.
async function setupSetBy(db, candidateId, revision) {
  if (!revision) return null;
  const row = await stmt(db, `SELECT channel, created_at FROM customer_setups WHERE candidate_id = ? AND revision = ?
    AND action IN ('active', 'paused', 'withdrawn') ORDER BY created_at DESC, rowid DESC LIMIT 1`, candidateId, revision).first();
  return row ? { by: 'team', channel: row.channel, channelLabel: SETUP_CHANNELS.get(row.channel), at: row.created_at } : null;
}

function setupNoticeCopy(row, origin) {
  const data = JSON.parse(row.payload_json || '{}');
  const dashboard = origin + '/dashboard';
  if (row.kind === 'account-setup') return ['Your GradHarbour account is ready', 'The GradHarbour team set up your GradHarbour account '
    + setupInstruction(data) + '. Log in with this email address to see and change your details, your CV and your application settings:\n\n'
    + dashboard + '\n\nIf you did not ask for this, reply to this email and we will close the account.'];
  if (row.kind !== 'service-mode' || data.by !== 'team') return null;
  const asked = setupInstruction(data);
  if (data.mode === 'active') return ['Your GradHarbour Application Support is on', 'The GradHarbour team turned on Application Support for you '
    + asked + '. Our team decides which roles to apply for, within the job titles and places you set, and a named team member checks each role and CV before we apply. If you did not ask for this, pause or withdraw it in your dashboard or reply to this email.\n\n' + dashboard];
  if (data.mode === 'paused') return ['Your GradHarbour Application Support is paused', 'The GradHarbour team paused Application Support for you '
    + asked + '. No new applications go out while it is paused. Turn it back on in your dashboard when you are ready, or reply to this email.\n\n' + dashboard];
  return ['Your GradHarbour Application Support is off', 'The GradHarbour team withdrew your application permission ' + asked
    + '. We have stopped all applications for you. If this was a mistake, reply to this email or turn it back on in your dashboard.\n\n' + dashboard];
}

async function customerSetupRoute(request, env, url, user) {
  const method = request.method;
  if (url.pathname === '/api/staff/customers') {
    if (method !== 'POST') fail(405, 'Use POST to set up a customer.');
    return setupCreate(request, env, user);
  }
  const service = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/application-service$/);
  if (service) {
    const id = decodePath(service[1]);
    if (method === 'GET') return setupView(env, id);
    if (method === 'PUT') return setupSave(request, env, user, id);
    fail(405, 'Use GET or PUT for the customer\'s application form.');
  }
  const cv = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/cv$/);
  if (cv) {
    if (method !== 'POST') fail(405, 'Use POST to upload the customer\'s CV.');
    return setupCv(request, env, user, decodePath(cv[1]));
  }
  return null;
}
