// Customer detail pool (17 Dec 2026, migration 0046). One checked set of facts per customer, modelled on the founder's own
// job-hunt project pool (name, when, source, summary, use_for, link, order). The CV builder (apply-desk tailor.py) picks the
// 2-3 best projects, the skills and the bullets for each job from it (apply-desk/applydesk/pool.py pick_for_job), and the
// fact guard lets only confirmed pool facts into a CV or a cover letter.
// The team makes every decision: imports (the customer's CV, their onboarding form, an old record.md) arrive unconfirmed;
// a team member confirms, edits or rejects each item on the customer's Detail pool tab. Nothing is ever deleted. The
// customer sees their pool read-only.
// Routes:
//   GET  /api/agent/people/:id/pool            an agent (X-Candidate-Email) -> { pool: { candidateId, items, overrides } } (no rejected items)
//   POST /api/agent/people/:id/pool/import     an agent { source: cv|record, items } -> { added, skipped, refused }
//   POST /api/agent/people/:id/pool/picks      an agent { picks: [{ jobUrl, role, company, family, industries, projects, skills, bullets, reasons, override }] }
//   GET  /api/staff/candidates/:id/pool        'ops' -> { items, picks, counts }
//   POST /api/staff/candidates/:id/pool/items  'ops' { kind, data, parentId?, order?, evidence?, status? } -> { item }
//   PATCH /api/staff/candidates/:id/pool/items/:itemId   'ops' { data?, evidence?, order?, status? } -> { item }
//   POST /api/staff/candidates/:id/pool/import 'ops' -> { added, skipped } (from the onboarding form and profile)
//   PUT  /api/staff/candidates/:id/pool/picks/:pickId    'ops' { projects: [ids] } ([] goes back to the picker's choice)
//   GET  /api/pool                             the customer -> { items } (read-only; any other method is refused)

const CP_KINDS = ['identity', 'role', 'bullet', 'project', 'skill', 'credential', 'answer', 'preference'];
const CP_STATUSES = ['confirmed', 'unconfirmed', 'rejected'];
const CP_LEVELS = ['basic', 'working', 'strong', 'expert'];
const CP_IDENTITY = ['name', 'location', 'rightToWork', 'language', 'link'];
const CP_CREDENTIALS = ['education', 'certification', 'award'];
const CP_PREFERENCES = ['role', 'place', 'salaryFloor', 'noGoEmployer', 'minAts'];
const CP_IMPORT_MAX = 400;
const CP_PICKS_MAX = 50;

const cpText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const cpOpt = (value, max) => value == null || (typeof value === 'string' && value.length <= max);
const cpList = (value, size, max) => Array.isArray(value) && value.length <= size && value.every((v) => cpText(v, max));
const cpTrim = (value) => (typeof value === 'string' ? value.trim() : value);
const cpNorm = (text) => String(text || '').toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();

// One kind's data checked and cleaned. Returns { data, label } or { reason }. The same rules as pool.py check_item.
function cpCheck(kind, raw, status = 'unconfirmed') {
  if (!CP_KINDS.includes(kind)) return { reason: 'unknown kind' };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { reason: 'data must be an object' };
  const d = {};
  const keep = (...keys) => { for (const key of keys) if (raw[key] != null) d[key] = Array.isArray(raw[key]) ? raw[key].map(cpTrim) : cpTrim(raw[key]); };
  if (kind === 'identity') {
    if (!CP_IDENTITY.includes(raw.field)) return { reason: 'identity field must be one of ' + CP_IDENTITY.join(', ') };
    if (!cpText(raw.value, 300) || !cpOpt(raw.level, 40) || !cpOpt(raw.label, 80)) return { reason: 'identity value is missing or too long' };
    keep('field', 'value', 'level', 'label');
    return { data: d, label: d.field + ': ' + d.value };
  }
  if (kind === 'role') {
    if (!cpText(raw.title, 160) || !cpText(raw.employer, 160)) return { reason: 'a role needs a title and an employer' };
    if (!['location', 'start', 'end'].every((key) => cpOpt(raw[key], 120))) return { reason: 'role location and dates are short text' };
    keep('title', 'employer', 'location', 'start', 'end');
    return { data: d, label: d.title + ' | ' + d.employer };
  }
  if (kind === 'bullet') {
    if (!cpText(raw.text, 400) || !cpOpt(raw.metric, 120)) return { reason: 'a bullet needs its text (metric is short text)' };
    keep('text', 'metric');
    return { data: d, label: d.text };
  }
  if (kind === 'project') {
    if (!cpText(raw.name, 160)) return { reason: 'a project needs a name' };
    if (![['when', 40], ['role', 120], ['summary', 600], ['link', 300]].every(([key, max]) => cpOpt(raw[key], max))) return { reason: 'project when, role, summary and link are short text' };
    for (const [key, size, max] of [['skills', 20, 80], ['metrics', 10, 160], ['useFor', 12, 40]]) {
      if (raw[key] != null && !cpList(raw[key], size, max)) return { reason: `project ${key} must be a list of up to ${size} short texts` };
    }
    if (raw.link && !/^https?:\/\//.test(raw.link)) return { reason: 'a project link starts with https://' };
    keep('name', 'when', 'role', 'summary', 'skills', 'metrics', 'useFor', 'link');
    for (const key of ['skills', 'metrics', 'useFor']) d[key] = d[key] || [];
    return { data: d, label: d.name };
  }
  if (kind === 'skill') {
    const level = raw.level || '';
    if (!cpText(raw.name, 80)) return { reason: 'a skill needs a name' };
    if (![...CP_LEVELS, ''].includes(level) || (status === 'confirmed' && !level)) return { reason: 'set the skill level (basic, working, strong or expert) before confirming' };
    if (!cpOpt(raw.evidenceId, 200) || (raw.soft != null && typeof raw.soft !== 'boolean')) return { reason: 'skill evidenceId is an item id and soft is true or false' };
    keep('name', 'evidenceId');
    d.level = level;
    d.soft = raw.soft === true;
    return { data: d, label: d.name };
  }
  if (kind === 'credential') {
    if (!CP_CREDENTIALS.includes(raw.type)) return { reason: 'credential type must be education, certification or award' };
    if (!cpText(raw.name, 200) || !cpOpt(raw.issuer, 200) || !cpOpt(raw.year, 20)) return { reason: 'a credential needs a name (issuer and year are short text)' };
    keep('type', 'name', 'issuer', 'year');
    return { data: d, label: d.type + ': ' + d.name };
  }
  if (kind === 'answer') {
    if (typeof raw.key !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(raw.key)) return { reason: 'an answer key is 1-40 lower-case letters, digits or dashes' };
    if (!cpText(raw.answer, 1000) || !cpOpt(raw.question, 200)) return { reason: 'an answer needs its text' };
    keep('key', 'question', 'answer');
    return { data: d, label: d.key };
  }
  if (!CP_PREFERENCES.includes(raw.field)) return { reason: 'preference field must be one of ' + CP_PREFERENCES.join(', ') };
  if (!cpText(raw.value, 200)) return { reason: 'a preference needs a value' };
  const value = raw.value.trim();
  if (raw.field === 'minAts' && !(/^\d+$/.test(value) && Number(value) >= 60 && Number(value) <= 100)) return { reason: 'minAts must be a whole number from 60 to 100' };
  if (raw.field === 'salaryFloor' && !/^\d+$/.test(value)) return { reason: 'salaryFloor is a whole number of euro a year' };
  keep('field', 'value');
  return { data: d, label: d.field + ': ' + d.value };
}

const cpDedupe = (kind, label, parentId) => (kind + '|' + (parentId || '') + '|' + cpNorm(label)).slice(0, 500);

// The onboarding form (application_permissions.profile_json) and the account profile as unconfirmed pool items.
// Pure, so the check covers it. Local ids link nothing here (no bullets come from the form).
const CP_NOTICE = { immediate: 'Immediate', '1-week': '1 week', '2-weeks': '2 weeks', '1-month': '1 month', '2-months': '2 months', '3-months': '3 months' };
const CP_VISA = { 'eu-eea-uk': 'EU, EEA or UK citizen', 'stamp-4': 'Stamp 4', 'stamp-1g': 'Stamp 1G', 'stamp-2': 'Stamp 2',
  'critical-skills': 'Critical Skills Employment Permit', 'general-employment': 'General Employment Permit', other: 'Other' };
const CP_EDUCATION = { secondary: 'Secondary school', certificate: 'Certificate or diploma', bachelor: "Bachelor's degree", master: "Master's degree", phd: 'PhD', other: 'Other' };
function cpListOf(value) {
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;\n]/) : [];
  return [...new Set(parts.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
}
function cpFromOnboarding(profile, form) {
  const p = profile || {};
  const f = form && typeof form === 'object' ? form : {};
  const out = [];
  const add = (kind, data) => out.push({ kind, data });
  const str = (value) => (value == null ? '' : String(value).trim());
  if (str(p.name)) add('identity', { field: 'name', value: str(p.name) });
  if (str(f.city) || str(p.location)) add('identity', { field: 'location', value: str(f.city) || str(p.location) });
  const rtw = [f.authorised === 'yes' ? 'Right to work in Ireland: yes' : f.authorised === 'no' ? 'Right to work in Ireland: no' : '',
    CP_VISA[f.visaType] || str(f.visaType), str(f.visaExpiry) ? 'valid until ' + str(f.visaExpiry) : '',
    f.sponsorship === 'needs' ? 'needs sponsorship' : f.sponsorship === 'no' ? 'no sponsorship needed' : ''].filter(Boolean);
  if (rtw.length) add('identity', { field: 'rightToWork', value: rtw.join('; ') });
  for (const lang of Array.isArray(f.languages) ? f.languages : []) {
    if (lang && str(lang.language)) add('identity', { field: 'language', value: str(lang.language), ...(str(lang.level) ? { level: str(lang.level) } : {}) });
  }
  if (str(f.linkedin)) add('identity', { field: 'link', value: str(f.linkedin), label: 'LinkedIn' });
  if (str(f.portfolio)) add('identity', { field: 'link', value: str(f.portfolio), label: 'Portfolio' });
  if (str(f.currentTitle) && str(f.currentEmployer)) add('role', { title: str(f.currentTitle), employer: str(f.currentEmployer), start: '', end: 'Present' });
  const school = [CP_EDUCATION[f.educationLevel] || str(f.educationLevel || p.educationLevel), str(f.educationSubject)].filter(Boolean).join(', ');
  if (school) add('credential', { type: 'education', name: school, issuer: str(f.educationSchool), year: str(f.educationYear) });
  for (const name of cpListOf(f.skills ?? p.skills)) add('skill', { name, level: '', evidenceId: '', soft: false });
  for (const value of cpListOf(f.roles ?? p.targetRoles)) add('preference', { field: 'role', value });
  for (const value of cpListOf(f.locations)) add('preference', { field: 'place', value });
  for (const value of cpListOf(f.exclusions)) add('preference', { field: 'noGoEmployer', value });
  if (Number.isInteger(f.minimumPay) && f.minimumPay > 0) add('preference', { field: 'salaryFloor', value: String(f.minimumPay) });
  const answers = [['notice-period', 'Notice period', CP_NOTICE[f.noticePeriod] || str(f.noticePeriod)], ['start-date', 'Earliest start date', str(f.startDate)],
    ['expected-pay', 'Expected salary (EUR per year)', str(f.expectedPay)], ['relocate', 'Willing to relocate', str(f.relocate)],
    ['driving-licence', 'Full driving licence', str(f.drivingLicence)], ['own-answers', "The customer's own saved answers", str(f.answers)]];
  for (const [key, question, answer] of answers) if (answer) add('answer', { key, question, answer: answer.slice(0, 1000) });
  return out.map((item) => ({ ...item, ...cpCheck(item.kind, item.data) })).filter((item) => !item.reason);
}

const CP_ITEM_SQL = `SELECT id, kind, parent_id AS parentId, label, data_json AS dataJson, sort_order AS "order", source, evidence, status,
  reviewed_by AS reviewedBy, reviewed_at AS reviewedAt, created_by AS createdBy, created_at AS createdAt, updated_at AS updatedAt
  FROM customer_pool_items WHERE candidate_id = ?`;
function cpRow({ dataJson, ...row }) {
  let data = {};
  try { data = JSON.parse(dataJson); } catch { data = {}; }
  return { ...row, data };
}
async function cpItems(db, candidateId, where = '') {
  return (await all(stmt(db, CP_ITEM_SQL + where + ' ORDER BY kind, sort_order, created_at', candidateId))).map(cpRow);
}
async function cpCandidate(db, id) {
  const row = await stmt(db, `SELECT c.id, EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting
    FROM candidates c WHERE c.id = ?`, id).first();
  if (!row) fail(404, 'No customer with this id.');
  return row;
}
const cpEvent = (db, itemId, candidateId, action, actor, at, details = null) => stmt(db,
  'INSERT INTO customer_pool_events (item_id, candidate_id, action, actor, at, details_json) VALUES (?, ?, ?, ?, ?, ?)',
  itemId, candidateId, action, actor, at, details ? JSON.stringify(details).slice(0, 4000) : null);

// Insert checked items for one customer. items: [{ id?(local), kind, data, parentId?(local or real), order?, evidence? }].
// A repeat of an item the pool holds is skipped. Bullets need their role in the same call or already in the pool.
async function cpInsert(db, candidateId, items, { source, actor, status = 'unconfirmed', action = 'imported' }) {
  const at = now();
  const known = new Map();
  for (const row of await all(stmt(db, 'SELECT id, dedupe_key AS dedupeKey FROM customer_pool_items WHERE candidate_id = ?', candidateId))) known.set(row.dedupeKey, row.id);
  const realIds = new Set(known.values());
  const local = new Map();
  const refused = [];
  const saved = [];
  let skipped = 0;
  for (const [index, raw] of items.entries()) {
    const kind = raw?.kind;
    const checked = cpCheck(kind, raw?.data, status);
    const ref = typeof raw?.id === 'string' ? raw.id.slice(0, 200) : String(index);
    if (checked.reason) { refused.push({ id: ref, reason: checked.reason }); continue; }
    let parentId = null;
    if (kind === 'bullet') {
      parentId = local.get(raw.parentId) || (realIds.has(raw.parentId) ? raw.parentId : null);
      if (!parentId) { refused.push({ id: ref, reason: 'a bullet needs its role in the pool' }); continue; }
    }
    const evidence = raw.evidence == null || raw.evidence === '' ? null : typeof raw.evidence === 'string' ? raw.evidence.slice(0, 1000) : null;
    const order = Number.isInteger(raw.order) && raw.order >= 0 && raw.order <= 99999 ? raw.order : index;
    const key = cpDedupe(kind, checked.label, parentId);
    if (known.has(key)) { local.set(ref, known.get(key)); skipped++; continue; }
    const id = crypto.randomUUID();
    known.set(key, id);
    local.set(ref, id);
    saved.push([stmt(db, `INSERT INTO customer_pool_items (id, candidate_id, kind, parent_id, label, dedupe_key, data_json, sort_order, source, evidence, status,
        reviewed_by, reviewed_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(candidate_id, dedupe_key) DO NOTHING`, id, candidateId, kind, parentId, checked.label.slice(0, 200), key, JSON.stringify(checked.data), order,
    source, evidence, status, status === 'unconfirmed' ? null : actor.email, status === 'unconfirmed' ? null : at, actor.email, at, at),
    cpEvent(db, id, candidateId, action, actor.email, at, { kind, source })]);
  }
  // Rows are written one by one so a bullet's role exists before the bullet (parent_id refers to it).
  for (const pair of saved) await batch(db, pair);
  return { added: saved.length, skipped, refused, ids: [...local.values()] };
}

// ---------- the agent's doors ----------
async function cpAgentRoute(request, env, url) {
  const match = url.pathname.match(/^\/api\/agent\/people\/([^/]+)\/pool(\/import|\/picks)?$/);
  if (!match) return null;
  const agent = await agentFromRequest(request, env);
  const db = env.DB;
  const person = await agentPerson(db, decodePath(match[1]), request.headers.get('X-Candidate-Email'));
  if (person.deleting) fail(409, 'This person asked for their data to be deleted: stop all work for them.');
  const candidateId = person.candidateId;
  if (!match[2]) {
    if (request.method !== 'GET') fail(405, 'Use GET to read the detail pool.');
    const items = await cpItems(db, candidateId, " AND status <> 'rejected'");
    const overrides = {};
    for (const row of await all(stmt(db, 'SELECT url_key AS urlKey, override_json AS o, override_by AS by, override_at AS at FROM customer_pool_picks WHERE candidate_id = ? AND override_json IS NOT NULL', candidateId))) {
      try { overrides[row.urlKey] = { projects: JSON.parse(row.o).projects, by: row.by, at: row.at }; } catch { /* a broken row is skipped */ }
    }
    return json({ pool: { candidateId, items: items.map(({ createdBy, ...item }) => item), overrides } });
  }
  if (request.method !== 'POST') fail(405, 'Use POST.');
  const data = await readJson(request, 400000);
  if (match[2] === '/import') {
    if (!['cv', 'record'].includes(data.source)) fail(422, 'Name the source: cv or record.');
    if (!Array.isArray(data.items)) fail(422, 'Send items: a list of pool items.');
    if (data.items.length > CP_IMPORT_MAX) fail(413, `Send at most ${CP_IMPORT_MAX} items per call.`);
    const result = await cpInsert(db, candidateId, data.items, { source: data.source, actor: agent });
    if (result.added) await run(trackActivity(db, 'agent', agent, 'Detail pool items imported', candidateId, now(), { candidateId, details: { source: data.source, added: result.added } }));
    return json({ added: result.added, skipped: result.skipped, refused: result.refused });
  }
  if (!Array.isArray(data.picks)) fail(422, 'Send picks: a list of job picks.');
  if (data.picks.length > CP_PICKS_MAX) fail(413, `Send at most ${CP_PICKS_MAX} job picks per call.`);
  const at = now();
  const rows = [];
  for (const pick of data.picks) {
    const jobUrl = typeof pick?.jobUrl === 'string' ? pick.jobUrl.trim() : '';
    const key = /^https?:\/\//.test(jobUrl) ? agentUrlKey(jobUrl) : '';
    if (!key || jobUrl.length > 2048) fail(422, 'Each pick needs the job link (jobUrl).');
    const list = (value, n, keys) => (Array.isArray(value) ? value.slice(0, n).map((x) => Object.fromEntries(keys.map((k) => [k, typeof x?.[k] === 'string' ? x[k].slice(0, 400) : '']))) : []);
    const body = { family: typeof pick.family === 'string' ? pick.family.slice(0, 40) : '',
      industries: Array.isArray(pick.industries) ? pick.industries.filter((x) => typeof x === 'string').slice(0, 8).map((x) => x.slice(0, 40)) : [],
      projects: list(pick.projects, 3, ['id', 'name', 'reason']), skills: list(pick.skills, 12, ['id', 'name', 'reason']),
      bullets: list(pick.bullets, 16, ['id', 'roleId', 'text', 'reason']),
      reasons: Array.isArray(pick.reasons) ? pick.reasons.filter((x) => typeof x === 'string').slice(0, 8).map((x) => x.slice(0, 300)) : [],
      override: pick.override === true };
    rows.push(stmt(db, `INSERT INTO customer_pool_picks (id, candidate_id, url_key, job_url, company, role, picks_json, picked_by, picked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(candidate_id, url_key) DO UPDATE SET job_url = excluded.job_url, company = excluded.company,
      role = excluded.role, picks_json = excluded.picks_json, picked_by = excluded.picked_by, picked_at = excluded.picked_at`,
    crypto.randomUUID(), candidateId, key, jobUrl, typeof pick.company === 'string' ? pick.company.slice(0, 200) : null,
    typeof pick.role === 'string' ? pick.role.slice(0, 200) : null, JSON.stringify(body).slice(0, 16000), agent.name, at));
  }
  if (rows.length) await batch(db, rows);
  return json({ saved: rows.length });
}

// ---------- the team's Detail pool tab ----------
async function cpStaffList(env, candidateId) {
  const db = env.DB;
  const items = await cpItems(db, candidateId);
  const matches = await all(stmt(db, 'SELECT id, url, decision FROM matches WHERE candidate_id = ?', candidateId));
  const byKey = new Map(matches.map((m) => [agentUrlKey(m.url), m]));
  const picks = (await all(stmt(db, `SELECT id, url_key AS urlKey, job_url AS jobUrl, company, role, picks_json AS picksJson, picked_by AS pickedBy, picked_at AS pickedAt,
      override_json AS overrideJson, override_by AS overrideBy, override_at AS overrideAt FROM customer_pool_picks WHERE candidate_id = ? ORDER BY picked_at DESC LIMIT 100`, candidateId)))
    .map(({ picksJson, overrideJson, urlKey, ...row }) => {
      let picked = {};
      let override = null;
      try { picked = JSON.parse(picksJson); } catch { picked = {}; }
      try { override = overrideJson ? JSON.parse(overrideJson) : null; } catch { override = null; }
      const match = byKey.get(urlKey);
      return { ...row, picks: picked, override: override ? { ...override, by: row.overrideBy, at: row.overrideAt } : null,
        matchId: match?.id || null, decision: match?.decision || null };
    });
  const counts = Object.fromEntries(CP_STATUSES.map((s) => [s, items.filter((i) => i.status === s).length]));
  return json({ items, picks, counts });
}

async function cpStaffAdd(request, env, user, candidateId) {
  const data = await readJson(request, 16000);
  const status = data.status == null ? 'unconfirmed' : data.status;
  if (!CP_STATUSES.includes(status)) fail(422, 'Status is confirmed, unconfirmed or rejected.');
  const result = await cpInsert(env.DB, candidateId, [{ id: 'new', kind: data.kind, data: data.data, parentId: data.parentId, order: data.order, evidence: data.evidence }],
    { source: 'staff', actor: user, status, action: 'added' });
  if (result.refused.length) fail(422, result.refused[0].reason);
  if (result.skipped) fail(409, 'The pool already has this item.');
  await run(trackActivity(env.DB, 'staff', user, 'Detail pool item added', result.ids[0], now(), { candidateId, details: { kind: data.kind, status } }));
  const [item] = (await cpItems(env.DB, candidateId)).filter((row) => row.id === result.ids[0]);
  return json({ item }, 201);
}

async function cpStaffEdit(request, env, user, candidateId, itemId) {
  const db = env.DB;
  const data = await readJson(request, 16000);
  const [item] = (await cpItems(db, candidateId)).filter((row) => row.id === itemId);
  if (!item) fail(404, 'This pool item was not found for this customer.');
  const status = data.status ?? item.status;
  if (!CP_STATUSES.includes(status)) fail(422, 'Status is confirmed, unconfirmed or rejected.');
  if (status === 'unconfirmed' && item.status !== 'unconfirmed') fail(422, 'A checked item stays checked: confirm or reject it.');
  const checked = cpCheck(item.kind, data.data ? { ...item.data, ...data.data } : item.data, status);
  if (checked.reason) fail(422, checked.reason);
  if (status === 'confirmed' && item.kind === 'bullet') {
    const parent = await stmt(db, "SELECT status FROM customer_pool_items WHERE id = ? AND candidate_id = ?", item.parentId, candidateId).first();
    if (parent?.status !== 'confirmed') fail(422, 'Confirm the role first: a bullet counts only under a confirmed role.');
  }
  const evidence = data.evidence === undefined ? item.evidence : field(data.evidence, 'Evidence', 1000) || null;
  const order = data.order === undefined ? item.order : data.order;
  if (!Number.isInteger(order) || order < 0 || order > 99999) fail(422, 'Order is a whole number from 0 to 99999.');
  const key = cpDedupe(item.kind, checked.label, item.parentId);
  const clash = await stmt(db, 'SELECT id FROM customer_pool_items WHERE candidate_id = ? AND dedupe_key = ? AND id <> ?', candidateId, key, itemId).first();
  if (clash) fail(409, 'Another pool item already says this.');
  const at = now();
  const reviewed = status !== item.status || data.data !== undefined;
  const action = status !== item.status ? status : 'edited';
  await batch(db, [stmt(db, `UPDATE customer_pool_items SET label = ?, dedupe_key = ?, data_json = ?, sort_order = ?, evidence = ?, status = ?,
      reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND candidate_id = ?`, checked.label.slice(0, 200), key, JSON.stringify(checked.data), order, evidence, status,
  status === 'unconfirmed' ? null : reviewed ? user.email : item.reviewedBy, status === 'unconfirmed' ? null : reviewed ? at : item.reviewedAt, at, itemId, candidateId),
  cpEvent(db, itemId, candidateId, action, user.email, at, { before: { status: item.status, data: item.data }, after: { status, data: checked.data } }),
  trackActivity(db, 'staff', user, 'Detail pool item ' + action, itemId, at, { candidateId, details: { kind: item.kind } })]);
  const [saved] = (await cpItems(db, candidateId)).filter((row) => row.id === itemId);
  return json({ item: saved });
}

async function cpStaffImport(env, user, candidateId) {
  const db = env.DB;
  const [profile, permission] = await Promise.all([getProfile(db, candidateId),
    stmt(db, 'SELECT profile_json FROM application_permissions WHERE candidate_id = ?', candidateId).first()]);
  let form = {};
  try { form = JSON.parse(permission?.profile_json || '{}') || {}; } catch { form = {}; }
  const items = cpFromOnboarding(profile, form).map(({ kind, data }) => ({ kind, data }));
  const result = await cpInsert(db, candidateId, items, { source: 'onboarding', actor: user });
  await run(trackActivity(db, 'staff', user, 'Detail pool imported from onboarding', candidateId, now(), { candidateId, details: { added: result.added } }));
  return json({ added: result.added, skipped: result.skipped });
}

async function cpStaffOverride(request, env, user, candidateId, pickId) {
  const db = env.DB;
  const data = await readJson(request, 2048);
  if (!Array.isArray(data.projects) || data.projects.length > 3 || !data.projects.every((id) => typeof id === 'string')) fail(422, 'Choose up to 3 projects.');
  const pick = await stmt(db, 'SELECT id FROM customer_pool_picks WHERE id = ? AND candidate_id = ?', pickId, candidateId).first();
  if (!pick) fail(404, 'These job picks were not found for this customer.');
  const ids = [...new Set(data.projects)];
  if (ids.length) {
    const ok = await all(stmt(db, `SELECT id FROM customer_pool_items WHERE candidate_id = ? AND kind = 'project' AND status = 'confirmed' AND id IN (${ids.map(() => '?').join(',')})`, candidateId, ...ids));
    if (ok.length !== ids.length) fail(422, 'Choose confirmed projects from this customer\'s pool.');
  }
  const at = now();
  await batch(db, [stmt(db, 'UPDATE customer_pool_picks SET override_json = ?, override_by = ?, override_at = ? WHERE id = ?',
    ids.length ? JSON.stringify({ projects: ids }) : null, ids.length ? user.email : null, ids.length ? at : null, pickId),
  trackActivity(db, 'staff', user, ids.length ? 'Detail pool projects swapped for a job' : 'Detail pool job swap cleared', pickId, at, { candidateId, details: { projects: ids } })]);
  return json({ override: ids.length ? { projects: ids, by: user.email, at } : null });
}

// Called from staffRoute (staff.mjs). null when the path is not ours. Permission: 'ops' (staffNeed's default).
async function customerPoolStaffRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/pool(?:\/(items|import|picks)(?:\/([^/]+))?)?$/);
  if (!match) return null;
  const candidate = await cpCandidate(env.DB, decodePath(match[1]));
  const method = request.method;
  const [, , part, sub] = match;
  if (!part) {
    if (method !== 'GET') fail(405, 'Use GET to read the detail pool.');
    return cpStaffList(env, candidate.id);
  }
  if (candidate.deleting) fail(409, 'This customer asked for their data to be deleted.');
  if (part === 'items' && !sub) {
    if (method !== 'POST') fail(405, 'Use POST to add a pool item.');
    return cpStaffAdd(request, env, user, candidate.id);
  }
  if (part === 'items' && sub) {
    if (method !== 'PATCH') fail(405, 'Use PATCH to edit, confirm or reject a pool item.');
    return cpStaffEdit(request, env, user, candidate.id, decodePath(sub));
  }
  if (part === 'import' && !sub) {
    if (method !== 'POST') fail(405, 'Use POST to import the onboarding answers.');
    return cpStaffImport(env, user, candidate.id);
  }
  if (part === 'picks' && sub) {
    if (method !== 'PUT') fail(405, 'Use PUT to swap the projects for a job.');
    return cpStaffOverride(request, env, user, candidate.id, decodePath(sub));
  }
  fail(404, 'This page was not found.');
}

// Called from candidateRoute (worker.mjs). The customer reads their own pool; every change is the team's.
async function customerPoolRoute(request, env, url, user) {
  if (url.pathname !== '/api/pool') return null;
  if (request.method !== 'GET') fail(405, 'Your details are checked and changed by our team. Ask us in Support if something is wrong.');
  const items = await cpItems(env.DB, user.id, " AND status <> 'rejected'");
  return json({ items: items.map(({ id, kind, parentId, data, status, order }) => ({ id, kind, parentId, data, status, order })) });
}
