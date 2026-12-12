// The knowledge library (Operations > Workflow > Knowledge library; docs/superpowers/specs/2026-12-10-workflow-tab-design.md,
// which follows section 5.2 of the WhatsApp agent design). One place for what we tell customers: FAQ answers, facts,
// policies, services and reply templates. Admins and owners save drafts; only owners publish, archive, roll back or load
// the starter library (staffNeed in staff.mjs). Readers use only the published snapshot. In this build nothing reads the
// library yet: publishing changes no live page, email or bot answer.
// Every save checks the version it started from, so two people editing one entry never overwrite each other (409).
// Every publish, archive and rollback adds a kb_versions row, raises the library version and writes an activity row that
// names the entry, never its text.

const KB_KINDS = ['faq', 'fact', 'policy', 'service', 'template'];
const KB_TOPICS = ['services', 'booking', 'how-it-works', 'data', 'refunds', 'prices', 'visa', 'complaint', 'account', 'greeting', 'other'];
const KB_SURFACES = ['bot', 'bot-system', 'faq', 'home', 'site', 'llms', 'templates', 'agents'];
const KB_RESERVED = ['export', 'seed'];
// Filled on the server for every reader (WhatsApp design 5.2.2). Person placeholders only in templates; {next_open} only
// in bot system messages.
const KB_PLACEHOLDERS = ['whatsapp_number', 'whatsapp_link', 'call_minutes', 'booking_hours', 'booking_link', 'fit_check_link', 'site',
  'linkedin', 'facebook', 'instagram', 'youtube', 'x', 'company_email', 'reply_time', 'support_hours', 'retention_days'];
const KB_PERSON = ['first_name', 'name', 'email'];
// A currency sign, code or word next to a number. Prices stay off the site (AGENTS.md).
const KB_MONEY = /[€£$]\s?\d|\d\s?(?:€|(?:eur|euros?|gbp|usd)\b)|\b(?:eur|gbp|usd)\s?\d/i;
const KB_PROMISE = /\bguarantee|we will refund|we will find you\b/i;
const KB_FIELDS = ['kind', 'topic', 'service_id', 'channel', 'subject', 'surfaces', 'bot_mode', 'title', 'question', 'answer', 'short',
  'legal_anchor', 'also_on', 'match'];
const KB_COLUMNS = 'id, kind, topic, service_id, channel, subject, surfaces, bot_mode, title, question, answer, short, legal_anchor, also_on, '
  + 'match, published, state, has_changes, sort, version, updated_by, updated_at, published_by, published_at';

// The publish gate: what must be true before an entry reaches readers. Returns plain-English problems, none when it passes.
function knowledgeProblems(entry, { hosts = [], checkedTerms = false } = {}) {
  const problems = [];
  const kind = entry.kind;
  const title = String(entry.title || '');
  const answer = String(entry.answer || '');
  const text = [title, entry.question, answer, entry.short, entry.subject].map((part) => String(part || '')).join('\n');
  if (!title.trim() || title.length > 120) problems.push('Title: 1 to 120 characters');
  if (!answer.trim()) problems.push('Answer is empty');
  const most = kind === 'template' ? 2000 : 1500;
  if (answer.length > most) problems.push('Answer: at most ' + most + ' characters');
  if (String(entry.short || '').length > 200) problems.push('Short form: at most 200 characters');
  const allowed = new Set([...KB_PLACEHOLDERS, ...(kind === 'template' ? KB_PERSON : []),
    ...((entry.surfaces || []).includes('bot-system') ? ['next_open'] : [])]);
  for (const name of new Set([...text.matchAll(/\{([a-z_]+)\}/g)].map((found) => found[1]))) {
    if (!allowed.has(name)) problems.push('Unknown placeholder {' + name + '}');
  }
  if (KB_MONEY.test(text)) problems.push('Prices stay off the site');
  if (kind !== 'policy' && KB_PROMISE.test(text)) problems.push('Remove the promise ("guarantee", "we will refund", "we will find you"): only a policy may state one');
  // Read each link's host the way a browser does (a backslash counts as a slash, user@ is not the host).
  const linkHost = (link) => { try { return new URL(link).hostname.toLowerCase(); } catch { return link.toLowerCase(); } };
  for (const host of new Set([...text.matchAll(/https?:\/\/[^\s)"'<>]+/gi)].map((found) => linkHost(found[0])))) {
    if (!hosts.some((ok) => host === ok || host.endsWith('.' + ok))) problems.push('Link not allowed: ' + host);
  }
  if (kind === 'policy') {
    if (!String(entry.legal_anchor || '').startsWith('/')) problems.push('Policy: link the legal page it follows, for example /refunds');
    if (!checkedTerms) problems.push('Tick: I checked this against the Terms');
  }
  if (kind === 'service' && !(typeof SERVICE_ACCESS !== 'undefined' && SERVICE_ACCESS.has(entry.service_id))) {
    problems.push('Service: choose one of the services on sale');
  }
  if (kind === 'template') {
    if (!['email', 'whatsapp'].includes(entry.channel)) problems.push('Template: choose email or WhatsApp');
    else if (entry.channel === 'email' && !String(entry.subject || '').trim()) problems.push('Template: an email needs a subject');
  }
  return problems;
}

// Links an entry may hold: the site, the Irish immigration service, WhatsApp, and the social pages set in Operations.
async function knowledgeHosts(env) {
  const hosts = [new URL(crmSite(env).origin).host, 'irishimmigration.ie', 'wa.me'];
  const pages = await crmSetting(env.DB, 'channels');
  for (const value of Object.values(pages || {})) {
    try { if (value) hosts.push(new URL(value).host.replace(/^www\./, '')); } catch { /* not a link */ }
  }
  return hosts;
}

function kbParse(value, fallback) {
  try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; }
}

function kbDraft(row) {
  return Object.fromEntries(KB_FIELDS.map((key) => [key, ['surfaces', 'also_on'].includes(key) ? kbParse(row[key], []) : row[key] ?? null]));
}

function kbOut(row, hosts) {
  const draft = kbDraft(row);
  return { id: row.id, ...draft, published: kbParse(row.published, null), state: row.state, has_changes: Boolean(row.has_changes),
    sort: row.sort, version: row.version, updated_by: row.updated_by, updated_at: row.updated_at, published_by: row.published_by,
    published_at: row.published_at, problems: knowledgeProblems(draft, { hosts, checkedTerms: true }) };
}

const kbRow = (db, id) => stmt(db, `SELECT ${KB_COLUMNS} FROM kb_entries WHERE id = ?`, id).first();

// Checks one saved draft from Operations. Content rules belong to the gate; this only keeps the row well formed.
function kbInput(body) {
  const text = (key, max, label) => {
    const value = body[key] == null ? '' : String(body[key]).replace(/\r\n/g, '\n').trim();
    if (value.length > max) fail(422, label + ' is too long.');
    return value;
  };
  const list = (key, allowed, label) => {
    const value = body[key] == null ? [] : body[key];
    if (!Array.isArray(value) || value.length > 12 || value.some((item) => typeof item !== 'string' || item.length > 120 || (allowed && !allowed.includes(item)))) {
      fail(422, label + ' has a value we do not use.');
    }
    return [...new Set(value)];
  };
  if (!KB_KINDS.includes(body.kind)) fail(422, 'Choose a kind: faq, fact, policy, service or template.');
  if (!KB_TOPICS.includes(body.topic)) fail(422, 'Choose a topic from the list.');
  const title = text('title', 120, 'The title');
  if (!title) fail(422, 'Add a title.');
  const channel = body.channel == null || body.channel === '' ? null : String(body.channel);
  if (channel && !['email', 'whatsapp'].includes(channel)) fail(422, 'Choose email or WhatsApp.');
  const botMode = body.bot_mode == null || body.bot_mode === '' ? 'answer' : String(body.bot_mode);
  if (!['answer', 'handoff'].includes(botMode)) fail(422, 'Choose answer or hand off.');
  const sort = body.sort == null || body.sort === '' ? 0 : Number(body.sort);
  if (!Number.isSafeInteger(sort) || Math.abs(sort) > 100000) fail(422, 'The order must be a whole number.');
  const serviceId = body.service_id == null || body.service_id === '' ? null : text('service_id', 40, 'The service');
  return { kind: body.kind, topic: body.topic, service_id: serviceId, channel, subject: text('subject', 200, 'The subject'),
    surfaces: list('surfaces', KB_SURFACES, 'Where it shows'), bot_mode: botMode, title, question: text('question', 300, 'The question'),
    answer: text('answer', 4000, 'The answer'), short: text('short', 400, 'The short form'), legal_anchor: text('legal_anchor', 120, 'The legal page'),
    also_on: list('also_on', null, 'Also on'), match: text('match', 400, 'The match words'), sort };
}

function kbVersion(value) {
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 0) fail(422, 'Reload the library and try again.');
  return version;
}

const KB_STALE = 'Someone else changed this entry. Reload to see their version.';

async function kbSave(request, env, user, id) {
  if (!/^[a-z0-9-]{2,60}$/.test(id) || KB_RESERVED.includes(id)) fail(422, 'Use 2 to 60 lowercase letters, digits or dashes for the id.');
  const body = await readJson(request, 16384);
  const version = kbVersion(body.version);
  const entry = kbInput(body);
  const at = now();
  const values = [entry.kind, entry.topic, entry.service_id, entry.channel, entry.subject, JSON.stringify(entry.surfaces), entry.bot_mode,
    entry.title, entry.question, entry.answer, entry.short, entry.legal_anchor, JSON.stringify(entry.also_on), entry.match, entry.sort];
  const result = version === 0
    ? await run(stmt(env.DB, `INSERT INTO kb_entries (id, kind, topic, service_id, channel, subject, surfaces, bot_mode, title, question, answer, short,
        legal_anchor, also_on, match, sort, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`, id, ...values, user.email, at))
    : await run(stmt(env.DB, `UPDATE kb_entries SET kind = ?, topic = ?, service_id = ?, channel = ?, subject = ?, surfaces = ?, bot_mode = ?,
        title = ?, question = ?, answer = ?, short = ?, legal_anchor = ?, also_on = ?, match = ?, sort = ?, version = version + 1,
        has_changes = CASE WHEN state = 'published' THEN 1 ELSE has_changes END, updated_by = ?, updated_at = ?
        WHERE id = ? AND version = ?`, ...values, user.email, at, id, version));
  if (!(result?.meta?.changes > 0)) {
    if (version > 0 && !(await kbRow(env.DB, id))) fail(404, 'This entry was not found.');
    fail(409, KB_STALE);
  }
  return json({ entry: kbOut(await kbRow(env.DB, id), await knowledgeHosts(env)) });
}

// One batch: change the entry only if it is still at the version the owner saw, then record the version, the activity
// and the library version, each only when the change before it happened.
async function kbCommit(env, user, row, { action, label, sets, params, snapshot, note = '' }) {
  const at = now();
  const next = row.version + 1;
  const [changed] = await batch(env.DB, [
    stmt(env.DB, `UPDATE kb_entries SET ${sets}, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ?`,
      ...params, user.email, at, row.id, row.version),
    stmt(env.DB, `INSERT INTO kb_versions (entry_id, version, action, snapshot, actor, at, note)
      SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM kb_entries WHERE id = ? AND version = ? AND updated_at = ?)`,
      row.id, next, action, JSON.stringify(snapshot), user.email, at, note, row.id, next, at),
    auditStaff(env.DB, user, label, row.id, at, true),
    stmt(env.DB, `INSERT INTO kb_meta (key, value, updated_by, updated_at)
      SELECT 'library', '1', ?, ? WHERE EXISTS (SELECT 1 FROM kb_versions WHERE entry_id = ? AND version = ? AND action = ? AND at = ?)
      ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(kb_meta.value AS INTEGER) + 1 AS TEXT), updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`, user.email, at, row.id, next, action, at),
  ]);
  if (!(changed?.meta?.changes > 0)) fail(409, KB_STALE);
  return json({ entry: kbOut(await kbRow(env.DB, row.id), await knowledgeHosts(env)) });
}

async function kbChange(request, env, user, id, action) {
  const body = await readJson(request, 4096);
  const row = await kbRow(env.DB, id);
  if (!row) fail(404, 'This entry was not found.');
  if (kbVersion(body.version) !== row.version) fail(409, KB_STALE);
  const hosts = await knowledgeHosts(env);
  if (action === 'archive') {
    if (row.state === 'archived') fail(409, 'This entry is already archived.');
    return kbCommit(env, user, row, { action, label: 'Archived knowledge entry', sets: "state = 'archived', has_changes = 0", params: [],
      snapshot: kbParse(row.published, null) || kbDraft(row) });
  }
  let draft = kbDraft(row);
  if (action === 'rollback') {
    // Saved drafts are not versioned: rolling back over one loses it, so the owner must say it may go.
    if (row.has_changes && body.discardDraft !== true) fail(409, 'This entry has unpublished changes. Roll back anyway to discard them.');
    const to = kbVersion(body.to);
    const old = await stmt(env.DB, "SELECT snapshot FROM kb_versions WHERE entry_id = ? AND version = ? AND action IN ('publish', 'rollback') ORDER BY at DESC LIMIT 1", id, to).first();
    if (!old) fail(404, 'That version was not found.');
    draft = { ...draft, ...kbParse(old.snapshot, {}) };
  }
  const problems = knowledgeProblems(draft, { hosts, checkedTerms: body.checkedTerms === true });
  if (problems.length) return json({ error: 'Fix these before publishing.', problems }, 422);
  const at = now();
  const fields = KB_FIELDS.map((key) => ['surfaces', 'also_on'].includes(key) ? JSON.stringify(draft[key] || []) : draft[key] ?? null);
  return kbCommit(env, user, row, {
    action, label: action === 'rollback' ? 'Rolled back knowledge entry' : 'Published knowledge entry', snapshot: draft,
    note: action === 'rollback' ? 'Back to version ' + body.to : '',
    sets: KB_FIELDS.map((key) => key + ' = ?').join(', ') + ", published = ?, state = 'published', has_changes = 0, published_by = ?, published_at = ?",
    params: [...fields, JSON.stringify(draft), user.email, at],
  });
}

async function kbSeed(env, user) {
  const at = now();
  const writes = knowledgeSeed().map((entry) => stmt(env.DB, `INSERT INTO kb_entries (id, kind, topic, service_id, channel, subject, surfaces, bot_mode,
    title, question, answer, short, legal_anchor, also_on, match, sort, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING`, entry.id, entry.kind, entry.topic, entry.service_id, entry.channel, entry.subject, JSON.stringify(entry.surfaces),
    entry.bot_mode, entry.title, entry.question, entry.answer, entry.short, entry.legal_anchor, JSON.stringify(entry.also_on), entry.match,
    entry.sort, user.email, at));
  const results = await batch(env.DB, writes);
  const added = results.reduce((sum, result) => sum + (result?.meta?.changes || 0), 0);
  if (added) await run(auditStaff(env.DB, user, 'Loaded starter library', String(added), at));
  return json({ added });
}

async function knowledgeRoute(request, env, url, user) {
  const { pathname } = url;
  if (pathname !== '/api/staff/knowledge' && !pathname.startsWith('/api/staff/knowledge/')) return null;
  const method = request.method;
  if (pathname === '/api/staff/knowledge') {
    if (method !== 'GET') fail(405, 'Use GET to read the library.');
    const [rows, meta, hosts] = await Promise.all([
      all(stmt(env.DB, `SELECT ${KB_COLUMNS} FROM kb_entries ORDER BY kind, sort, id`)),
      stmt(env.DB, "SELECT value FROM kb_meta WHERE key = 'library'").first(),
      knowledgeHosts(env),
    ]);
    return json({ library: Number(kbParse(meta?.value, 0)) || 0, entries: rows.map((row) => kbOut(row, hosts)) });
  }
  if (pathname === '/api/staff/knowledge/seed') {
    if (method !== 'POST') fail(405, 'Use POST to load the starter library.');
    return kbSeed(env, user);
  }
  if (pathname === '/api/staff/knowledge/export') {
    if (method !== 'GET') fail(405, 'Use GET to export the library.');
    const rows = await all(stmt(env.DB, "SELECT id, version, published, published_at AS publishedAt FROM kb_entries WHERE state = 'published' ORDER BY kind, sort, id"));
    const body = JSON.stringify({ exportedAt: now(), entries: rows.map((row) => ({ id: row.id, ...kbParse(row.published, {}), version: row.version,
      publishedAt: row.publishedAt })) }, null, 2);
    return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'attachment; filename="gradharbour-knowledge.json"' } });
  }
  const parts = pathname.slice('/api/staff/knowledge/'.length).split('/');
  const id = decodePath(parts[0]);
  if (parts.length === 1) {
    if (method !== 'PUT') fail(405, 'Use PUT to save a draft.');
    return kbSave(request, env, user, id);
  }
  if (parts.length === 2 && parts[1] === 'history' && method === 'GET') {
    const versions = await all(stmt(env.DB, 'SELECT version, action, actor, at, note FROM kb_versions WHERE entry_id = ? ORDER BY version DESC, at DESC', id));
    return json({ versions });
  }
  if (parts.length === 2 && ['publish', 'archive', 'rollback'].includes(parts[1]) && method === 'POST') return kbChange(request, env, user, id, parts[1]);
  fail(404, 'This page was not found.');
}
