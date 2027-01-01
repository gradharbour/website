// The look of a CV as a template (Operations > Control > CV and prompts > CV templates, dist/staff-cv-templates.js): the five looks the tool brings and our
// own, for everybody or for one customer. A template may also say how the CV is written (gh.style), for the AI: that is how a CV that somebody likes counts. A template holds a value for each setting of the look. Which one a customer uses is their setting
// "resume.template", so its versions, its line in the log and "Use the shared value" are those of every setting. What counts for a customer: the standard,
// the values for everybody, the template, their own single values (engineMerge). The tool gets the finished values and never hears of a template of ours.
//   GET  /api/staff/cv-templates                 the looks, our templates, the settings a template holds, the customers one can be for
//   POST /api/staff/cv-templates                 { name, customer (id or null), values }: a new one -> its id and all of them
//   PUT  /api/staff/cv-templates/:id             { version, name, values }
//   POST /api/staff/cv-templates/:id/archive     { version, archived }: nobody new can choose it, who uses it keeps it
//   POST /api/staff/cv-templates/:id/delete      { version }: only one that nobody uses
// "Add an inspiration CV" reads a Word or PDF file in the browser (dist/staff-cv-read.js). The file and its words never come here, only its look and what was
// counted in it, as a text that a person can change.
const CV_TEMPLATE_ID = /^own-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const CV_TEMPLATES_MOST = 200;
// The settings a template holds: the look, the sections with their names and order, and the two marked "template" in the list (paper, bullets).
const cvTemplateEntries = () => ENGINE_CATALOGUE.filter((entry) => ['look', 'sections'].includes(entry.group) || entry.template);
const cvTemplateFull = (values, look = 'classic') => Object.fromEntries(cvTemplateEntries().map((entry) => [entry.key, values[entry.key] ?? CV_LOOKS[look][entry.key] ?? entry.standard]).filter(([, value]) => value !== null));
// A value for each setting, checked against the list as every setting is. What is not said is as in Classic.
function cvTemplateValues(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) fail(422, 'Send the values of the template.');
  return cvTemplateFull(Object.keys(values).length ? engineChange({}, values, cvTemplateEntries()) : {});
}

// The values in words, for the owner's export.
const cvTemplateWords = (values) => cvTemplateEntries().filter((entry) => ![undefined, ''].includes(values[entry.key])).map((entry) => {
  const value = values[entry.key], label = (item) => entry.choices?.find((choice) => choice.value === item)?.label ?? String(item);
  return entry.label + ': ' + (entry.kind === 'switch' ? (value ? 'On' : 'Off') : [value].flat().map(label).join(', '));
}).join('\n');

// ---------- What a customer can use ----------
const CV_TEMPLATE_COLUMNS = 't.id, t.candidate_id AS customer, t.name, t.values_json AS valuesJson, t.version, t.archived_at AS archivedAt';
const CV_TEMPLATES_OF = `SELECT ${CV_TEMPLATE_COLUMNS} FROM cv_templates t WHERE t.candidate_id IS NULL OR t.candidate_id = ?1 ORDER BY t.candidate_id IS NULL, t.name COLLATE NOCASE, t.id`;
// Those for everybody and those of this customer, never one of somebody else. No customer: only those for everybody.
const cvTemplatesOf = async (db, customer = null) => (await all(stmt(db, CV_TEMPLATES_OF, customer))).map(cvTemplateRow);
const cvTemplateRow = ({ valuesJson, ...row }) => ({ ...row, values: jsonOr(valuesJson, {}) });
// The list of settings with our templates among the choices of "Template" and of the formats 2 and 3 (cv-formats.mjs). An archived one stays a choice only where it is used (used: ids).
const cvTemplateChoices = (catalogue, templates, used = []) => catalogue.map((entry) => (!CV_PLACES.includes(entry.key) ? entry : { ...entry, choices: [...entry.choices, ...templates.filter((item) => !item.archivedAt || used.includes(item.id))
  .map((item) => ({ value: item.id, label: item.name + (item.archivedAt ? ' (archived)' : ''), ...(item.customer ? { own: true } : {}) }))] }));
// Why this customer cannot have this template now, or null. customer: null for the values for everybody. held: they have it already.
function cvTemplateNo(template, customer, held = false) {
  if (!template) return 'This template is not there any more. Choose another one.';
  if (template.customer && template.customer !== customer) return 'This template belongs to one customer. Nobody else can use it.';
  return template.archivedAt && !held ? 'This template is archived. Use it again under CV templates first.' : null;
}
// Is a look that this change puts in place 2 or 3 in another place already? A new number 1 takes it out of the others by itself (cvPlacesOf).
function cvPlaceTwice(shared, own, change) {
  const at = (key) => own[key] ?? shared.customer[key] ?? ENGINE_BY_KEY.get(key).standard;
  return CV_PLACES.slice(1).some((key) => ![undefined, null, 'none'].includes(change?.[key]) && CV_PLACES.some((other) => other !== key && at(other) === at(key)));
}
const cvTemplateById = (db, id) => stmt(db, `SELECT ${CV_TEMPLATE_COLUMNS} FROM cv_templates t WHERE t.id = ?`, id).first();

// ---------- What a CV was made with ----------
// Written down with a new CV: { by: 'tool', edited, app, template: { id, name }, own, values, layout }. edited: a person changed its words and the tool made the files. layout: a person chose its layout (cv-layout.mjs). own: how many single values of the customer stood over the template.
// A CV that a person uploads was made elsewhere, so nothing is said about its look, and nothing at all of one from before the customer joined (past).
async function cvMadeWith(db, user, customer, { past = false, edited = false } = {}) {
  if (past) return null;
  if (!user.isAgent) return JSON.stringify({ by: 'person' });
  const { one, list } = readTogether(db);
  const [shared, own, key, templates] = await Promise.all([one("SELECT value FROM crm_settings WHERE key = 'engine'"), one('SELECT settings_json AS json FROM engine_settings WHERE candidate_id = ?', customer),
    one('SELECT app_version AS app FROM agent_keys WHERE name = ?', user.name), list(CV_TEMPLATES_OF, customer)]);
  const everybody = engineShared(shared?.value), mine = engineParse(own?.json), rows = templates.map(cvTemplateRow);
  const chosen = engineTemplate(everybody, mine, rows), settings = engineMerge(everybody, mine, rows);
  const values = cvTemplateFull(settings, settings['resume.template']);
  return JSON.stringify({ by: 'tool', ...(edited ? { edited } : {}), app: key?.app || null, template: { id: chosen.id, name: chosen.template?.name ?? cvLookName(chosen.id) },
    own: cvTemplateEntries().filter((entry) => Object.hasOwn(mine, entry.key) && engineValue(entry, mine[entry.key]) !== undefined).length, values });
}
const cvLookName = (id) => ENGINE_BY_KEY.get('resume.template').choices.find((choice) => choice.value === id)?.label ?? id;
// For the pages of the team, null when nothing was written down. writer: the numbers of the writer's rules, from the tool's report. open: this person may open
// the template, so its values come along.
function cvMadeView(json, writer, open = false) {
  const made = jsonOr(json, null);
  if (!made && !writer) return null;
  return { by: made?.by ?? null, ...(made?.edited ? { edited: true } : {}), ...(made?.layout ? { layout: true } : {}), app: made?.app ?? null, writer: writer || null, template: made?.template?.name ?? null, own: made?.own ?? 0, ...(open ? { open } : {}), ...(open && made?.values ? { values: made.values, templateId: made.template.id } : {}) };
}

// ---------- The page of the templates ----------
async function cvTemplatesView(env) {
  const { one, list } = readTogether(env.DB);
  const [rows, shared, customers, more] = await Promise.all([
    list(`SELECT ${CV_TEMPLATE_COLUMNS}, t.updated_by AS updatedBy, t.updated_at AS updatedAt, COALESCE(${CUSTOMER_NAME}, c.email) AS customerName, COALESCE(u.n, 0) AS uses FROM cv_templates t LEFT JOIN candidates c ON c.id = t.candidate_id ${CUSTOMER_NAME_JOINS}
      LEFT JOIN (SELECT j.value AS id, COUNT(DISTINCT e.candidate_id) AS n FROM engine_settings e, json_each(json_array(${CV_PLACES.map((key) => `e.settings_json ->> '$."${key}"'`).join(', ')})) j GROUP BY 1) u ON u.id = t.id ORDER BY t.archived_at IS NOT NULL, t.name COLLATE NOCASE, t.id LIMIT ${CV_TEMPLATES_MOST}`),
    one("SELECT value FROM crm_settings WHERE key = 'engine'"),
    list(`SELECT c.id, COALESCE(${CUSTOMER_NAME}, c.email) AS name FROM candidates c ${CUSTOMER_NAME_JOINS} WHERE EXISTS (SELECT 1 FROM customer_services s WHERE s.candidate_id = c.id AND s.removed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests x WHERE x.candidate_id = c.id) ORDER BY name COLLATE NOCASE LIMIT 500`), engineNews(env.DB)]);
  const everybody = engineShared(shared?.value).customer['resume.template'] ?? ENGINE_BY_KEY.get('resume.template').standard;
  return { everybody, looks: Object.keys(CV_LOOKS).map((id) => ({ id, name: cvLookName(id), values: cvTemplateFull({}, id) })), templates: rows.map((row) => ({ ...cvTemplateRow(row), everybody: row.id === everybody })), customers,
    catalogue: engineListed(more, cvTemplateEntries()), groups: ENGINE_GROUPS };
}

async function cvTemplatesRoute(request, env, url, user) {
  const match = /^\/api\/staff\/cv-templates(?:\/([a-z0-9-]{1,60})(?:\/(archive|delete))?)?$/.exec(url.pathname);
  if (!match) return null;
  const { DB: db } = env, { method } = request, [, id, what] = match;
  if (!id && method === 'GET') return json(await cvTemplatesView(env));
  if (method !== (id && !what ? 'PUT' : 'POST')) fail(405, 'Use GET to read the templates, POST for a new one and PUT to change one.');
  const data = await readJson(request, 20000), at = now();
  const old = id ? CV_TEMPLATE_ID.test(id) ? await cvTemplateById(db, id) : null : { customer: data.customer ?? null };
  if (!old) fail(404, 'This template was not found.');
  const stale = async () => json({ error: 'Somebody else changed this template. You see their version now.', current: await cvTemplatesView(env) }, 409);
  if (id && !Number.isSafeInteger(data.version)) fail(422, 'Send the version you last saw.');
  if (id && data.version !== old.version) return stale();
  // The name of a customer's own template stays out of the log: the log is kept when the customer is deleted.
  const log = (action, details = {}, subject = id) => trackActivity(db, 'staff', user, 'CV template: ' + action, subject, at, { candidateId: old.customer, afterWrite: true, details: { ...(old.customer ? {} : { name: data.name ?? old.name }), ...details } });
  const placed = (column, from) => `?1 IN (${CV_PLACES.map((key) => `${column} ->> '${from}."${key}"'`).join(', ')})`;
  const used = `(EXISTS (SELECT 1 FROM engine_settings e WHERE ${placed('e.settings_json', '$')}) OR EXISTS (SELECT 1 FROM crm_settings g WHERE g.key = 'engine' AND ${placed('g.value', '$.customer')}))`;

  if (what === 'delete') {
    const [gone] = await batch(db, [stmt(db, `DELETE FROM cv_templates WHERE id = ?1 AND version = ?2 AND NOT ${used} RETURNING id`, id, data.version), log('deleted')]);
    return gone.results?.length ? json(await cvTemplatesView(env)) : fail(409, 'This template is in use. Archive it instead: who uses it keeps it, and nobody new can choose it.');
  }
  if (what === 'archive') {
    if (typeof data.archived !== 'boolean') fail(422, 'Send archived as true or false.');
    const [saved] = await batch(db, [stmt(db, 'UPDATE cv_templates SET archived_at = ?3, version = version + 1, updated_by = ?4, updated_at = ?5 WHERE id = ?1 AND version = ?2 RETURNING id', id, data.version, data.archived ? at : null, user.email, at),
      log(data.archived ? 'archived' : 'offered again')]);
    return saved.results?.length ? json(await cvTemplatesView(env)) : stale();
  }

  const name = field(data.name, 'Name', 60, true), values = cvTemplateValues(data.values), sent = JSON.stringify(values);
  if (old.customer !== null) {
    if (typeof old.customer !== 'string') fail(422, 'Choose who the template is for.');
    const person = await stmt(db, 'SELECT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting FROM candidates c WHERE c.id = ?', old.customer).first();
    if (!person) fail(404, 'No customer has this ID.');
    if (person.deleting) fail(409, BLOCK_DELETING);
  } else if (await writerNamesCustomer(db, name)) fail(422, 'The name of a customer stands in the name. Make it a template for this customer only, or choose another name.');
  // The AI reads it, so it is held to what every prompt is held to: no names, no links, no keys, no commands.
  const wrong = values['gh.style'] && await writerProblem(db, null, values['gh.style'], ENGINE_BY_KEY.get('gh.style').max);
  if (wrong) fail(422, 'How it is written: ' + wrong);
  if (Object.keys(CV_LOOKS).some((look) => cvLookName(look).toLowerCase() === name.toLowerCase())) fail(422, 'The tool has a look with this name. Choose another name.');
  const same = await stmt(db, 'SELECT 1 AS yes FROM cv_templates WHERE lower(name) = lower(?1) AND id <> ?2 AND (candidate_id IS NULL OR ?3 IS NULL OR candidate_id = ?3)', name, id || '', old.customer).first();
  if (same) fail(409, 'There is a template with this name. Choose another name.');

  if (!id) {
    const fresh = 'own-' + crypto.randomUUID();
    const [made] = await batch(db, [stmt(db, `INSERT INTO cv_templates (id, candidate_id, name, values_json, created_by, created_at, updated_by, updated_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?5, ?6 WHERE (SELECT COUNT(*) FROM cv_templates) < ${CV_TEMPLATES_MOST} RETURNING id`,
      fresh, old.customer, name, sent, user.email, at), log('added', {}, fresh)]);
    if (!made.results?.length) fail(409, 'There are ' + CV_TEMPLATES_MOST + ' templates. Delete one that nobody uses first.');
    return json({ id: fresh, ...(await cvTemplatesView(env)) }, 201);
  }
  const changed = cvTemplateEntries().filter((entry) => JSON.stringify(old.valuesJson ? jsonOr(old.valuesJson, {})[entry.key] : undefined) !== JSON.stringify(values[entry.key])).map((entry) => entry.label);
  const won = 'EXISTS (SELECT 1 FROM cv_templates WHERE id = ?1 AND version = ?2 AND updated_at = ?3)';
  const [saved] = await batch(db, [
    stmt(db, 'UPDATE cv_templates SET name = ?3, values_json = ?4, version = version + 1, updated_by = ?5, updated_at = ?6 WHERE id = ?1 AND version = ?2 RETURNING id', id, data.version, name, sent, user.email, at),
    log('changed', changed.length ? { changed } : {}),
    // Whoever uses it has new settings: the version of theirs goes up, so the tool reads them with its next look (engineRev).
    ...(changed.length ? [stmt(db, `UPDATE engine_settings SET version = version + 1, updated_by = ?4, updated_at = ?3 WHERE json_extract(settings_json, '$."resume.template"') = ?1 AND ${won}`, id, data.version + 1, at, user.email),
      stmt(db, `UPDATE crm_settings SET updated_by = ?4, updated_at = ?3 WHERE key = 'engine' AND json_extract(value, '$.customer."resume.template"') = ?1 AND ${won}`, id, data.version + 1, at, user.email)] : []),
  ]);
  return saved.results?.length ? json({ id, ...(await cvTemplatesView(env)) }) : stale();
}
