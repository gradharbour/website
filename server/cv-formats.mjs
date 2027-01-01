// Up to three formats for the CVs of one customer: "for a single customer i can have multiple resume format and this option can turned off and on and i can choose 3 preferences of resume
// formate multiple options" (Deepak, 31 December 2026). A format is a look: one of the tool's, or a template of ours that this customer can use (cv-templates.mjs).
//   - Number 1 is the customer's template, as it always was (resume.template). Numbers 2 and 3 are gh.format_2 and gh.format_3, and gh.formats switches them on. Off: one format, as before.
//   - The tool writes each CV once, in number 1. The others are the same words in another look, drawn in the browser of whoever reads (dist/staff-cv-pages.js): nothing is kept for them.
//   - Approve takes what is shown. When the files have another look, a version in the look that was shown is made first; it comes in and is approved in one step, or neither (cvFormatApprove).
//   - By itself goes only number 1, or a CV without a look of its own name, as one that a person gave its own layout (roomsPass, app-rooms.mjs).
//   - Whoever asks names the version they read, and a look counts only while it is one of that customer's own three. So no look of one customer ever gets onto a CV of another.
//   GET /api/staff/candidates/:id/formats   { customer, version, on, places: [one to three looks, in order], looks: [{ id, name, own?, layout }], cv, page }: page = the words of the newest CV, for the pictures
//   PUT /api/staff/candidates/:id/formats   { version, on?, places? } -> the same answer; 409 with current when somebody else was first
// GET /api/staff/cvs/:id/layout has the formats of a CV that waits, and POST /api/staff/apply-queue/:id/decide takes cv, format and mark. For owners and admins ('ops').
const CV_PLACE_TWICE = 'Two places cannot hold the same look. Choose another one.';
const CV_CHANGED = 'The tailored CV changed. Reload and review the current version.', CV_OTHER_FORMAT = 'Somebody approved this CV a moment ago, in another format.';

// ---------- What a customer has ----------
const cvPlaceSaid = (shared, own, key) => (Object.hasOwn(own, key) ? engineValue(ENGINE_BY_KEY.get(key), own[key]) : undefined) ?? shared.customer[key] ?? ENGINE_BY_KEY.get(key).standard;
const cvFormatsOn = (shared, own) => cvPlaceSaid(shared, own, 'gh.formats');
// The looks in their order, one to three. A template that is gone or somebody else's counts as not chosen (engineTemplate), so does a look that stands before it already, and an empty place closes up.
function cvPlacesOf(shared, own, templates) {
  const there = (id) => id === 'none' || Object.hasOwn(CV_LOOKS, id) || templates.some((item) => item.id === id), first = engineTemplate(shared, own, templates).id;
  const others = CV_PLACES.slice(1).map((key) => [own[key], shared.customer[key]].find((id) => typeof id === 'string' && there(id)) ?? 'none');
  return [...new Set([first, ...others.filter((id) => id !== 'none')])];
}
// The formats to flip through: none while the customer has one.
const cvPlacesOn = (shared, own, templates) => { const places = cvFormatsOn(shared, own) ? cvPlacesOf(shared, own, templates) : []; return places.length > 1 ? places : []; };
const cvLookSaid = (id, templates) => templates.find((item) => item.id === id)?.name ?? cvLookName(id);
// What a look means for this customer: their own single values stand over it, as they do over number 1. id: null for number 1 itself.
function cvLookValues(shared, own, templates, id = null) {
  const settings = engineMerge(shared, id ? { ...own, 'resume.template': id } : own, templates);
  return cvTemplateFull(settings, settings['resume.template']);
}
// The formats of a CV on this paper, in their order. mark: says exactly which layout it is, for whoever approves what they saw.
const cvFormatsOf = (shared, own, templates, paper) => Promise.all(cvPlacesOn(shared, own, templates).map(async (id, place) => {
  const values = cvLookValues(shared, own, templates, place ? id : null), layout = layoutOf(values, paper);
  return { id, name: cvLookSaid(id, templates), values, layout, mark: (await serviceHex(jobEncoder.encode(JSON.stringify(layout)))).slice(0, 12) };
}));
async function cvFormatsFor(db, customer, paper) {
  const { one, list } = readTogether(db);
  const [shared, own, templates] = await Promise.all([one("SELECT value FROM crm_settings WHERE key = 'engine'"), one('SELECT settings_json AS json FROM engine_settings WHERE candidate_id = ?', customer), list(CV_TEMPLATES_OF, customer)]);
  return cvFormatsOf(engineShared(shared?.value), engineParse(own?.json), templates.map(cvTemplateRow), paper);
}
// A CV has formats to choose from while the team decides about it, and only its newest version.
const cvWaits = (row) => Boolean(row.newest) && row.decision === 'pending' && row.queue === 'ready-to-decide' && !cvRoleNo(row);

// Which look the files of a version have, '' when a person gave it its own layout or nobody wrote down how it was made. In the database as well, v: the version.
const cvMadeLook = (made) => (made && !made.layout && typeof made.template?.id === 'string' ? made.template.id : '');
const cvLookSql = (v) => `CASE WHEN ${v}.made_json ->> '$.layout' IS NULL THEN COALESCE(${v}.made_json ->> '$.template.id', '') ELSE '' END`;
// Not one that only puts the words of the version before it into another format: the numbers of written CVs count the words once.
const cvWritten = (v) => `${v}.made_json ->> '$.from' IS NULL`;

// For the lists of the app (app-board.mjs, app-rooms.mjs). names: the formats of everybody who has more than one, by customer. lookOf(cv): what the files of a CV that waits are in, undefined when its words can not be
// drawn again, so there is one format to read. held(customer, cv): it waits for a person, because by itself only number 1 goes. people: [{ id, settingsJson }], cvs: [{ cv, customer }].
// While nobody has more than one format, nothing is read.
async function cvFormatsShown(db, shared, people, cvs) {
  const mine = people.map((row) => [row.id, engineParse(row.settingsJson)]).filter(([, own]) => cvFormatsOn(shared, own)), names = new Map(), looks = new Map();
  if (mine.length) {
    const known = new Set(mine.map(([id]) => id)), { list } = readTogether(db);
    const [templates, made] = await Promise.all([list('SELECT id, candidate_id AS customer, name FROM cv_templates'), list(`SELECT v.id, ${cvLookSql('v')} AS look, COALESCE(p.source_text, '') <> '' AS words FROM json_each(?1) j JOIN application_cv_versions v ON v.id = j.value
      JOIN matches m ON m.id = v.match_id AND m.review_cv_id = v.id AND m.decision = 'pending' LEFT JOIN cv_papers p ON p.version_id = v.id`, JSON.stringify([...new Set(cvs.filter((row) => row.cv && known.has(row.customer)).map((row) => row.cv))]))]);
    for (const [id, own] of mine) {
      const usable = templates.filter((item) => !item.customer || item.customer === id), places = cvPlacesOn(shared, own, usable);
      if (places.length) names.set(id, places.map((look) => ({ id: look, name: cvLookSaid(look, usable) })));
    }
    for (const row of made) looks.set(row.id, row);
  }
  return { names, lookOf: (cv) => (looks.get(cv)?.words ? looks.get(cv).look : undefined), held: (customer, cv) => Boolean(names.has(customer) && looks.get(cv)?.look && looks.get(cv).look !== names.get(customer)[0].id) };
}
// The same for a list that has no settings at hand. rows: [{ cv, customer }].
async function cvFormatsListed(db, rows) {
  const saved = rows.length ? await engineSavedFor(readTogether(db).list, rows.map((row) => row.customer), (shared, settingsJson) => ({ shared, settingsJson })) : new Map();
  return cvFormatsShown(db, [...saved.values()][0]?.shared ?? engineShared(null), [...saved].map(([id, { settingsJson }]) => ({ id, settingsJson })), rows);
}
// Number 1 of everybody who has more than one, by customer (roomsPass).
async function cvFirstLooks(db, shared, people) {
  const { names } = await cvFormatsShown(db, shared, people, []);
  return new Map([...names].map(([id, places]) => [id, places[0].id]));
}

// ---------- The choice ----------
async function cvFormatsRead(env, id) {
  const { one, list } = readTogether(env.DB);
  const [person, shared, rows, cv] = await Promise.all([
    one(`SELECT c.id, COALESCE(${CUSTOMER_NAME}, c.email) AS name, a.version AS switchVersion, e.version AS settingsVersion, e.settings_json AS settingsJson FROM candidates c ${CUSTOMER_NAME_JOINS}
      LEFT JOIN applydesk_autopilot a ON a.candidate_id = c.id LEFT JOIN engine_settings e ON e.candidate_id = c.id WHERE c.id = ?1`, id),
    one("SELECT value FROM crm_settings WHERE key = 'engine'"), list(CV_TEMPLATES_OF, id),
    one(`SELECT v.id, m.company, m.role, v.created_at AS at FROM matches m CROSS JOIN application_cv_versions v ON v.match_id = m.id JOIN cv_papers p ON p.version_id = v.id
      WHERE m.candidate_id = ?1 AND v.candidate_id = ?1 AND p.source_text <> '' AND ${CV_PANEL_KEPT} ORDER BY v.created_at DESC, v.id LIMIT 1`, id)]);
  if (!person) fail(404, 'No customer has this ID.');
  const everybody = engineShared(shared?.value), own = engineParse(person.settingsJson), templates = rows.map(cvTemplateRow);
  return { person, everybody, own, templates, cv, places: cvPlacesOf(everybody, own, templates) };
}
async function cvFormatsView(env, id) {
  const { person, everybody, own, templates, cv, places } = await cvFormatsRead(env, id);
  // The pictures of the looks show the words of the customer's newest CV. When they can not be read, there are made-up ones (dist/staff-cv-pages.js).
  const paged = cv && await cvLayoutPage(env, cv.id).catch(() => null), paper = paged?.paper || 'A4';
  const looks = [...Object.keys(CV_LOOKS).map((look) => ({ id: look })), ...templates.filter((item) => !item.archivedAt || places.includes(item.id)).map((item) => ({ id: item.id, ...(item.customer ? { own: true } : {}) }))]
    .map((item) => ({ ...item, name: cvLookSaid(item.id, templates), layout: layoutOf(cvLookValues(everybody, own, templates, item.id === places[0] ? null : item.id), paper) }));
  return { customer: { id, name: person.name }, version: engineVersion(person), on: cvFormatsOn(everybody, own), places, looks, cv: paged ? cv : null, page: paged?.page ?? null };
}

async function cvFormatsSave(request, env, user, id) {
  const { version, on, places } = await readJson(request, 2000), asked = engineAskedVersion(version), known = (look) => typeof look === 'string' && (Object.hasOwn(CV_LOOKS, look) || CV_TEMPLATE_ID.test(look));
  if ((on === undefined && places === undefined) || (on !== undefined && typeof on !== 'boolean')) fail(422, 'Send on as true or false, or places: one to three looks in their order.');
  if (places !== undefined && (!Array.isArray(places) || !places.length || places.length > CV_PLACES.length || !places.every(known))) fail(422, 'Choose one to three looks from the list.');
  if (places && new Set(places).size < places.length) fail(422, CV_PLACE_TWICE);
  const change = on === undefined ? {} : { 'gh.formats': on };
  if (places) {
    const { everybody, own, places: before } = await cvFormatsRead(env, id);
    // Number 1 is written down only when it is another one: whoever has the template for everybody keeps having it.
    if (places[0] !== before[0]) change['resume.template'] = places[0];
    for (const [place, key] of CV_PLACES.entries()) if (place && (places[place] ?? 'none') !== cvPlaceSaid(everybody, own, key)) change[key] = places[place] ?? 'none';
  }
  user.tracked = true; // engineApply writes the line in the log, when something changed
  const { refused: [no] } = Object.keys(change).length ? await engineApply(env, user, [{ id, ...asked }], engineAskedChange({ settings: change })) : { refused: [] };
  if (no?.code === 'unknown') fail(404, no.why);
  const current = await cvFormatsView(env, id);
  return no && no.code !== 'same' ? json({ error: no.why, code: no.code, current }, 409) : json(current);
}

async function cvFormatsRoute(request, env, url, user) {
  const [, id] = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/formats$/) || [];
  if (id === undefined) return null;
  if (request.method === 'PUT') return cvFormatsSave(request, env, user, decodePath(id));
  if (request.method !== 'GET') fail(405, 'Use GET or PUT.');
  return json(await cvFormatsView(env, decodePath(id)));
}

// ---------- Approve what was read ----------
// row: the role as the decision reads it (applydeskTeamDecide). cv: the version that was read, format: the look it was read in, mark: exactly which layout that was. Answers null when the files of that version are
// what was read, { already: true } when somebody pressed the same before, else what has to be made first.
async function cvFormatAsked(env, row, { cv, format, mark }) {
  if (cv === undefined && format === undefined) return null; // a page from before the formats: it shows the files
  if (typeof cv !== 'string' || !cv || [format, mark].some((one) => one !== undefined && (typeof one !== 'string' || !one || one.length > 60))) fail(422, 'Send cv, the version that was read, and format, the look it was read in.');
  const files = cvMadeLook(jsonOr(row.made, null)), other = format !== undefined && format !== files;
  if (cv !== row.reviewCvId || (other && row.decision === 'approved')) return cvFormatLate(row, { cv, format });
  if (!other || row.decision !== 'pending') return null; // the decision itself says what is wrong
  const paged = await cvLayoutPage(env, cv), no = cvRoleNo(paged.row);
  if (no) fail(409, no);
  const found = (await cvFormatsFor(env.DB, row.candidateId, paged.paper)).find((item) => item.id === format);
  if (!found) fail(409, 'This format is not one of this customer’s any more. Open the CV again.');
  if (mark !== undefined && mark !== found.mark) fail(409, 'This format was changed a moment ago. Open the CV again.');
  return { cv, format, found, paged };
}
// Somebody was faster. The same version in the same look counts as pressed twice, everything else is said.
function cvFormatLate({ decision, reviewCvId, made, closedAt }, { cv, format }) {
  const has = jsonOr(made, null);
  if (decision === 'approved' && has?.from === cv && format !== undefined && cvMadeLook(has) === format) return { already: true };
  if (decision === 'approved' && (has?.from === cv || reviewCvId === cv)) fail(409, CV_OTHER_FORMAT);
  if (decision === 'declined') fail(409, 'A decision has already been recorded for this match.');
  fail(409, closedAt ? 'This job closed before we applied, so there is nothing to decide.' : CV_CHANGED);
}

// The version in the look that was read, and its approval: both or neither. Between the look at the role and the last step the files are made, which takes seconds, so the step itself asks again: this version is the
// newest, nobody decided, the job is open (keepTailoredCv, pending). written(at): the lines of the log and what else goes with a decision (applyMatchDecision). later: the PDF could not be made now, the same press can
// work in a moment.
async function cvFormatApprove(request, env, user, matchId, { candidateId }, asked, written) {
  const db = env.DB;
  if (asked.already) return { match: await getMatch(db, matchId), won: false };
  const { cv, format, found, paged } = asked, made = paged.made || { by: 'tool' };
  // The look comes from the format. The words, the sections with their names and how it is written stay those of the version before it.
  const values = Object.fromEntries(cvTemplateEntries().map((entry) => [entry.key, (cvLookSetting(entry) ? found.values : made.values || {})[entry.key]]).filter(([, value]) => value !== undefined));
  try {
    await cvLayoutKeep(env, new URL(request.url), user, paged, found.layout, { ...made, layout: undefined, template: { id: found.id, name: found.name }, values, from: cv }, { pending: true,
      more: (fresh, at) => matchDecisionWrites(db, { candidateId, matchId, decision: 'approved', versionId: fresh, decidedBy: user.email, at }, written) });
  } catch (error) {
    if (error.status === 503 && error.message !== CV_PRINT_DAY) return { later: 'The PDF of this format can not be made at this moment. Nothing was approved. Try again in half a minute.' };
    if (error.status === 503) fail(409, 'The time for PDFs is used up for today, so this format can not be made. Nothing was approved. Take the format that the files have, or wait until tomorrow.');
    if (error.status !== 409) throw error;
    cvFormatLate(await stmt(db, 'SELECT m.decision, m.review_cv_id AS reviewCvId, m.closed_at AS closedAt, v.made_json AS made FROM matches m LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.id = ?', matchId).first() || {}, { cv, format });
    return { match: await getMatch(db, matchId), won: false };
  }
  return { match: await getMatch(db, matchId), won: true };
}
