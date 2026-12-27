// The knowledge library (Operations > Workflow > Knowledge library; docs/superpowers/specs/2026-12-10-workflow-tab-design.md,
// which follows section 5.2 of the WhatsApp agent design). One place for what we tell customers: FAQ answers, facts,
// policies, services and reply templates. Admins and owners save drafts; only owners publish, archive, roll back or load
// the starter library (staffNeed in staff.mjs). Readers use only the published snapshot: the WhatsApp assistant
// (whatsapp.mjs), the reply templates in Messages (knowledgeTemplates) and ApplyJet (agentKnowledge). The public pages
// do not read it yet.
// Every save checks the version it started from, so two people editing one entry never overwrite each other (409).
// Every publish, archive and rollback adds a kb_versions row, raises the library version and writes an activity row that
// names the entry, never its text.

const KB_KINDS = ['faq', 'fact', 'policy', 'service', 'template'];
const KB_TOPICS = ['services', 'booking', 'how-it-works', 'data', 'refunds', 'prices', 'visa', 'complaint', 'account', 'greeting', 'other'];
const KB_SURFACES = ['bot', 'bot-system', 'faq', 'home', 'site', 'llms', 'templates', 'agents'];
const KB_RESERVED = ['export', 'seed', 'import-templates', 'facts-ack'];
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

// Where the rules for public pages and for WhatsApp apply (copy-rules.mjs).
const KB_PAGE_SURFACES = ['faq', 'home', 'site', 'llms'];
const KB_BOT_SURFACES = ['bot', 'bot-system'];
// The staff WhatsApp button uses the first WhatsApp template, so there is one until the button changes at go-live (5.2.6).
const KB_WHATSAPP_TEMPLATE = 'whatsapp-hello';

const kbText = (entry) => [entry.title, entry.question, entry.answer, entry.short, entry.subject].map((part) => String(part || '')).join('\n');

// Every number in a WhatsApp answer, placeholders left out. The owner confirms them on publish, because the assistant
// repeats them word for word.
function knowledgeNumbers(entry) {
  if (!(entry.surfaces || []).includes('bot')) return [];
  return [...new Set(kbText(entry).replace(/\{[a-z_]+\}/g, ' ').match(/\d+(?:[.,:]\d+)*(?:\s?%)?/g) || [])];
}

// The publish gate: what must be true before an entry reaches readers. Returns plain-English problems, none when it passes.
// hosts and owned come from knowledgeLive. checkedNumbers is the list of numbers the owner confirmed, or true to skip that.
function knowledgeProblems(entry, { id = '', hosts = [], owned = [], checkedTerms = false, checkedNumbers = [] } = {}) {
  const problems = [];
  const kind = entry.kind;
  const title = String(entry.title || '');
  const answer = String(entry.answer || '');
  const text = kbText(entry);
  const surfaces = entry.surfaces || [];
  if (!title.trim() || title.length > 120) problems.push('Title: 1 to 120 characters');
  if (!answer.trim()) problems.push('Answer is empty');
  const most = kind === 'template' ? 2000 : 1500;
  if (answer.length > most) problems.push('Answer: at most ' + most + ' characters');
  if (String(entry.short || '').length > 200) problems.push('Short form: at most 200 characters');
  const allowed = new Set([...KB_PLACEHOLDERS, ...(kind === 'template' ? KB_PERSON : []),
    ...(surfaces.includes('bot-system') ? ['next_open'] : [])]);
  for (const name of new Set([...text.matchAll(/\{([a-z_]+)\}/g)].map((found) => found[1]))) {
    if (!allowed.has(name)) problems.push('Unknown placeholder {' + name + '}');
  }
  if (kind === 'template' && entry.channel === 'whatsapp' && text.includes('{email}')) problems.push(WHATSAPP_NO_EMAIL + ' Take out {email}');
  if (KB_MONEY.test(text)) problems.push('Prices stay off the site');
  if (kind !== 'policy' && KB_PROMISE.test(text)) problems.push('Remove the promise ("guarantee", "we will refund", "we will find you"): only a policy may state one');
  const copy = [...(surfaces.some((surface) => KB_PAGE_SURFACES.includes(surface)) ? copyProblems(text, 'page') : []),
    // A "hand it to a person" entry is never sent on WhatsApp: the team answers instead.
    ...(entry.bot_mode !== 'handoff' && surfaces.some((surface) => KB_BOT_SURFACES.includes(surface)) ? copyProblems(text, 'whatsapp') : []),
    // What an email template sends, by the same rules as an automation that uses it (automationCustomerDraft): refused here, or every
    // customer's email would fail there (QA 23 Dec 2026, F9).
    ...(kind === 'template' && entry.channel === 'email' ? copyProblems(String(entry.subject || '') + '\n' + answer, 'email') : [])];
  problems.push(...new Set(copy));
  // A live value typed by hand goes wrong as soon as the setting changes.
  const typed = new Map(copyOwnedFound(text, owned).map((hit) => [hit.text.toLowerCase(), hit]));
  for (const hit of typed.values()) problems.push('Use ' + hit.names.map((name) => '{' + name + '}').join(' or ') + ' instead of "' + hit.text + '"');
  const numbers = knowledgeNumbers(entry);
  if (checkedNumbers !== true && numbers.some((number) => !checkedNumbers.includes(number))) {
    problems.push('Tick: these numbers are right (' + numbers.join('; ') + ')');
  }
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
    if (entry.channel === 'whatsapp' && surfaces.includes('templates') && id !== KB_WHATSAPP_TEMPLATE) {
      problems.push('Template: for now only ' + KB_WHATSAPP_TEMPLATE + ' can be the WhatsApp reply template');
    }
  }
  return problems;
}

// ---------- Live values ----------

// Support hours as rows of days that share the same times, Monday first: [{ days, start, end }].
function kbHourRows(hours) {
  const rows = new Map();
  for (const { day, start, end } of [...hours].sort((a, b) => (a.day + 6) % 7 - (b.day + 6) % 7)) {
    const key = start + '-' + end;
    if (!rows.has(key)) rows.set(key, { days: [], start, end });
    rows.get(key).days.push(day);
  }
  return [...rows.values()];
}

// Everything an entry can take from the settings, read once: values fill the placeholders (null when a value is not set),
// hosts are the links an entry may hold (the site, the Irish immigration service, WhatsApp and our social pages), and
// owned finds a live value that was typed by hand.
async function knowledgeLive(env) {
  const site = crmSite(env);
  const [whatsapp, pages, booking, support] = await Promise.all([companyWhatsApp(env), crmSetting(env.DB, 'channels'),
    crmSetting(env.DB, 'booking'), crmSetting(env.DB, 'support')]);
  const supportRows = kbHourRows(support.hours);
  const values = { site: site.origin, booking_link: site.origin + '/book-call', fit_check_link: site.origin + '/fit-check', company_email: site.email,
    whatsapp_number: whatsapp.display || null, whatsapp_link: whatsapp.url, call_minutes: String(booking.minutes), booking_hours: introCallHours(booking),
    support_hours: supportRows.map((row) => introCallHours(row).replace(/ Irish time$/, '')).join('; ') + ' Irish time', reply_time: support.replyTime,
    retention_days: String(RETENTION_DAYS) };
  const hosts = [new URL(site.origin).host, 'irishimmigration.ie', 'wa.me'];
  for (const name of ['linkedin', 'facebook', 'instagram', 'youtube', 'x']) {
    values[name] = pages?.[name] || null;
    try { if (values[name]) hosts.push(new URL(values[name]).host.replace(/^www\./, '')); } catch { /* not a link */ }
  }
  const owned = copyOwned({ callMinutes: booking.minutes, booking: [booking], support: supportRows, whatsapp: whatsapp.number, email: site.email,
    retentionDays: RETENTION_DAYS, replyTime: support.replyTime });
  return { values, hosts, owned };
}

// The one placeholder filler. Returns null when a placeholder has no value, so nobody ever reads "{call_minutes}". Person
// placeholders stay when person is true: the browser fills those for the person the teammate writes to.
function knowledgeFill(text, values, { person = false } = {}) {
  let missing = false;
  const filled = String(text || '').replace(/\{([a-z_]+)\}/g, (all, name) => {
    if (values[name]) return values[name];
    if (!(person && KB_PERSON.includes(name))) missing = true;
    return all;
  });
  return missing ? null : filled;
}

// ---------- Readers ----------

// Reply templates for Messages, people and WhatsApp: the ones in Settings, with the library's on top, by id. A published
// library template shown on "Reply templates" wins, an archived one takes its template away, and templates only the library
// has come last. A draft changes nothing. Bot system messages are never offered to staff.
async function knowledgeTemplates(env, values) {
  const [{ items }, rows] = await Promise.all([crmSetting(env.DB, 'templates'),
    all(stmt(env.DB, `SELECT id, kind, state, published FROM kb_entries WHERE state <> 'draft'
      AND (kind = 'template' OR json_extract(published, '$.kind') = 'template') ORDER BY sort, id`))]);
  const merged = new Map(items.map((item) => [item.id, item]));
  for (const row of rows) {
    if (row.state === 'archived') {
      merged.delete(row.id);
      continue;
    }
    const entry = kbParse(row.published, {});
    const surfaces = entry.surfaces || [];
    if (entry.kind !== 'template' || !surfaces.includes('templates') || surfaces.includes('bot-system')) continue;
    merged.set(row.id, { id: row.id, name: entry.title, channel: entry.channel, subject: entry.subject || '', body: entry.answer });
  }
  // A value that is not set leaves a gap the teammate sees before sending, as the browser's own filling always did.
  const fill = (text) => String(text || '').replace(/\{([a-z_]+)\}/g, (all, name) => KB_PLACEHOLDERS.includes(name) ? values[name] || '' : all);
  return [...merged.values()].map((item) => ({ ...item, subject: fill(item.subject), body: fill(item.body) }));
}

async function kbLibrary(db) {
  return Number(kbParse((await stmt(db, "SELECT value FROM kb_meta WHERE key = 'library'").first())?.value, 0)) || 0;
}

// Changes when an entry is published, archived or rolled back, or when a release changes a code fact.
async function knowledgeVersion(env) {
  return factsDigest(JSON.stringify([await kbLibrary(env.DB), await factsHash()]));
}

// GET /api/agent/knowledge (docs/AGENT-LINK.md): the published entries shown on "Agent notes", placeholders filled. An entry
// with a placeholder that has no value is left out. The version is read first, so a publish in between is fetched next time.
async function agentKnowledge(env) {
  const version = await knowledgeVersion(env);
  const [{ values }, rows] = await Promise.all([knowledgeLive(env),
    all(stmt(env.DB, "SELECT id, published, published_at AS publishedAt FROM kb_entries WHERE state = 'published' ORDER BY kind, sort, id"))]);
  const entries = [];
  for (const row of rows) {
    const entry = kbParse(row.published, {});
    if (!(entry.surfaces || []).includes('agents')) continue;
    const [title, question, answer, short] = ['title', 'question', 'answer', 'short'].map((key) => knowledgeFill(entry[key], values, { person: entry.kind === 'template' }));
    if ([title, question, answer, short].includes(null)) continue;
    entries.push({ id: row.id, kind: entry.kind, topic: entry.topic, service: entry.service_id || null, title, question, answer, short, publishedAt: row.publishedAt });
  }
  return json({ knowledgeVersion: version, entries });
}

// ---------- Code facts changed in a release ----------

// Which entries state a code fact: by topic, kind or placeholder.
const KB_FACT_ENTRIES = {
  area: { topics: ['services'] },
  retentionDays: { topics: ['data'], placeholders: ['retention_days'] },
  services: { topics: ['services'], kinds: ['service'] },
  booking: { topics: ['booking'], placeholders: ['call_minutes', 'booking_hours'] },
  support: { placeholders: ['support_hours', 'reply_time'] },
};

// Compares the facts in this release with the ones an owner last acknowledged. Nothing acknowledged yet: every fact counts.
async function kbFacts(db, rows) {
  const ack = await stmt(db, "SELECT value, updated_by AS by, updated_at AS at FROM kb_meta WHERE key = 'facts_ack'").first();
  const saved = kbParse(ack?.value, null);
  const hash = await factsHash();
  if (saved?.hash === hash) return { hash, acknowledged: true, changed: [], review: [] };
  const facts = factsManifest();
  const changed = Object.keys(facts).filter((key) => JSON.stringify(facts[key]) !== JSON.stringify(saved?.facts?.[key]));
  const states = (row, { topics = [], kinds = [], placeholders = [] }) => topics.includes(row.topic) || kinds.includes(row.kind)
    || placeholders.some((name) => (kbText(row) + (row.published || '')).includes('{' + name + '}'));
  const review = rows.filter((row) => row.state !== 'archived' && changed.some((key) => states(row, KB_FACT_ENTRIES[key] || {})));
  return { hash, acknowledged: false, changed, review: review.map((row) => ({ id: row.id, title: row.title })) };
}

const kbFactsValue = async () => JSON.stringify({ hash: await factsHash(), facts: factsManifest() });

async function kbFactsAck(request, env, user) {
  const { hash } = await readJson(request, 1024);
  if (hash !== await factsHash()) fail(409, 'The site was updated since you opened this page. Reload the library and check again.');
  const at = now();
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO kb_meta (key, value, updated_by, updated_at) VALUES ('facts_ack', ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`, await kbFactsValue(), user.email, at),
    auditStaff(env.DB, user, 'Acknowledged changed code facts', hash, at),
  ]);
  return json({ acknowledged: true });
}

// ---------- Drafts and publishing ----------

function kbParse(value, fallback) {
  try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; }
}

function kbDraft(row) {
  return Object.fromEntries(KB_FIELDS.map((key) => [key, ['surfaces', 'also_on'].includes(key) ? kbParse(row[key], []) : row[key] ?? null]));
}

function kbOut(row, live) {
  const draft = kbDraft(row);
  return { id: row.id, ...draft, published: kbParse(row.published, null), state: row.state, has_changes: Boolean(row.has_changes),
    sort: row.sort, version: row.version, updated_by: row.updated_by, updated_at: row.updated_at, published_by: row.published_by,
    published_at: row.published_at, numbers: knowledgeNumbers(draft),
    problems: knowledgeProblems(draft, { ...live, id: row.id, checkedTerms: true, checkedNumbers: true }) };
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
  return json({ entry: kbOut(await kbRow(env.DB, id), await knowledgeLive(env)) });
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
  return json({ entry: kbOut(await kbRow(env.DB, row.id), await knowledgeLive(env)) });
}

async function kbChange(request, env, user, id, action) {
  const body = await readJson(request, 4096);
  const row = await kbRow(env.DB, id);
  if (!row) fail(404, 'This entry was not found.');
  if (kbVersion(body.version) !== row.version) fail(409, KB_STALE);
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
  const problems = knowledgeProblems(draft, { ...await knowledgeLive(env), id, checkedTerms: body.checkedTerms === true,
    checkedNumbers: Array.isArray(body.checkedNumbers) ? body.checkedNumbers : [] });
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

// Adds entries as drafts. An id the library already has is never touched. Returns the ids that were added.
async function kbAddDrafts(env, user, entries, at) {
  const results = await batch(env.DB, entries.map((entry) => stmt(env.DB, `INSERT INTO kb_entries (id, kind, topic, service_id, channel, subject, surfaces, bot_mode,
    title, question, answer, short, legal_anchor, also_on, match, sort, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING`, entry.id, entry.kind, entry.topic, entry.service_id, entry.channel, entry.subject, JSON.stringify(entry.surfaces),
    entry.bot_mode, entry.title, entry.question, entry.answer, entry.short, entry.legal_anchor, JSON.stringify(entry.also_on), entry.match,
    entry.sort, user.email, at)));
  return entries.filter((_, index) => results[index]?.meta?.changes > 0).map((entry) => entry.id);
}

// The starter entries are written for this release's facts, so the first load also acknowledges them. A later load does not:
// it must not hide a notice about entries that were already there.
async function kbSeed(env, user) {
  const at = now();
  const added = (await kbAddDrafts(env, user, knowledgeSeed(), at)).length;
  if (added) {
    await batch(env.DB, [
      auditStaff(env.DB, user, 'Loaded starter library', String(added), at),
      stmt(env.DB, "INSERT INTO kb_meta (key, value, updated_by, updated_at) VALUES ('facts_ack', ?, ?, ?) ON CONFLICT(key) DO NOTHING",
        await kbFactsValue(), user.email, at),
    ]);
  }
  return json({ added });
}

// "Copy current templates into the library": one draft per reply template in Settings. Nothing is overwritten or published,
// and one bad template never stops the rest. kept: ids the library already had, and whether their text differs from Settings.
async function kbImportTemplates(env, user) {
  const at = now();
  const { items } = await crmSetting(env.DB, 'templates');
  const entries = items.map((item, index) => knowledgeEntry(item.id, 'template', item.channel === 'whatsapp' ? 'greeting' : 'other', item.name,
    { channel: item.channel, subject: item.subject || '', answer: item.body, surfaces: ['templates'], sort: 1000 + index * 10 }));
  const usable = entries.filter((entry) => entry.id.length >= 2);
  const added = usable.length ? await kbAddDrafts(env, user, usable, at) : [];
  const live = await knowledgeLive(env);
  const kept = [];
  for (const entry of usable.filter((item) => !added.includes(item.id))) {
    const row = await kbRow(env.DB, entry.id);
    kept.push({ id: entry.id, title: entry.title, differs: ['channel', 'subject', 'title', 'answer'].some((key) => (row?.[key] || '') !== (entry[key] || '')) });
  }
  const problems = entries.map((entry) => ({ id: entry.id, title: entry.title, problems: entry.id.length < 2 ? ['Not copied: the id is too short']
    : added.includes(entry.id) ? knowledgeProblems(entry, { ...live, id: entry.id }) : [] })).filter((item) => item.problems.length);
  if (added.length) await run(auditStaff(env.DB, user, 'Copied reply templates to the library', String(added.length), at));
  return json({ added: added.length, kept, problems });
}

async function knowledgeRoute(request, env, url, user) {
  const { pathname } = url;
  if (pathname !== '/api/staff/knowledge' && !pathname.startsWith('/api/staff/knowledge/')) return null;
  const method = request.method;
  if (pathname === '/api/staff/knowledge') {
    if (method !== 'GET') fail(405, 'Use GET to read the library.');
    const [rows, library, live] = await Promise.all([
      all(stmt(env.DB, `SELECT ${KB_COLUMNS} FROM kb_entries ORDER BY kind, sort, id`)), kbLibrary(env.DB), knowledgeLive(env)]);
    const services = rows.filter((row) => row.kind === 'service' && row.state !== 'archived');
    return json({ library, entries: rows.map((row) => kbOut(row, live)), facts: await kbFacts(env.DB, rows),
      serviceChoices: SERVICE_CATALOGUE.map((item) => [item.id, serviceChoiceName(item)]),
      services: { noEntry: SERVICE_CATALOGUE.filter((service) => service.onSale && !services.some((row) => row.service_id === service.id)).map((service) => service.name),
        notOnSale: services.filter((row) => !serviceOnSale(row.service_id)).map((row) => row.title) } });
  }
  if (pathname === '/api/staff/knowledge/seed') {
    if (method !== 'POST') fail(405, 'Use POST to load the starter library.');
    return kbSeed(env, user);
  }
  if (pathname === '/api/staff/knowledge/import-templates') {
    if (method !== 'POST') fail(405, 'Use POST to copy the templates.');
    return kbImportTemplates(env, user);
  }
  if (pathname === '/api/staff/knowledge/facts-ack') {
    if (method !== 'POST') fail(405, 'Use POST to acknowledge the changed facts.');
    return kbFactsAck(request, env, user);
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
