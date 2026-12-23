// Contacts database (drizzle/0026_crm_records.sql; docs/CRM.md, "Contacts"): people, companies, deals and one timeline,
// kept the way a clean CRM keeps them.
//   * One person per lower-case email. A merge keeps the losing row (merged_into), so its email still finds the winner.
//   * Every person sits in exactly one segment (REC_PEOPLE): customers and past customers come only from paid services
//     (customer_services, given by an owner); then employers and partners; then prospects, other, and leads.
//   * Website forms and customer accounts flow in on their own (recSync). CSV imports and the scraper feed add people and
//     only fill blank fields. They never bring back an erased person (crm_suppressions).
//   * Every staff change to a person is on their timeline, so an import can be undone without losing anyone's work.
// Staff routes need 'ops' (the owner and admins); deleting needs 'delete' (owners), see staffNeed in staff.mjs.

const REC_STAGES = ['prospect', 'subscriber', 'lead', 'qualified', 'other'];
const REC_STAGE_LABELS = { prospect: 'Prospect', subscriber: 'Subscriber', lead: 'Lead', qualified: 'Qualified', other: 'Other',
  customer: 'Customer', past_customer: 'Past customer' };
const REC_KINDS = ['graduate', 'employer', 'partner', 'other'];
const REC_LEAD_STATUS = ['new', 'attempting', 'connected', 'bad_timing', 'unqualified'];
const REC_CONSENT = ['none', 'opt_in', 'customer', 'legitimate_interest'];
const REC_EMAIL_STATUS = ['unknown', 'valid', 'risky', 'invalid', 'bounced'];
const REC_COMPANY_KINDS = ['employer', 'university', 'agency', 'partner', 'other'];
const REC_SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+'];
const REC_DEAL_STAGES = ['new', 'qualified', 'proposal', 'won', 'lost'];
const REC_DEAL_STAGE_LABELS = { new: 'New', qualified: 'Qualified', proposal: 'Proposal sent', won: 'Won', lost: 'Lost' };
const REC_SEGMENTS = ['customers', 'past', 'leads', 'prospects', 'employers', 'other'];
const REC_SOURCES = ['website', 'account', 'import', 'scraper', 'manual'];
const REC_LOG_KINDS = ['note', 'call', 'email', 'meeting', 'linkedin', 'social'];
const REC_SORTS = { recent: 'COALESCE(x.last_activity_at, x.updated_at) DESC, x.id', created: 'x.created_at DESC, x.id',
  name: "lower(CASE WHEN x.first_name || x.last_name = '' THEN x.email ELSE x.first_name || ' ' || x.last_name END), x.id" };
const REC_PAGE = 50;
const REC_IMPORT_ROWS = 500;
const REC_FEED_ROWS = 200;
// One import, all its parts together (staff-contacts.js refuses a longer file first). QA 23 Dec 2026: was 20,000, too much for the
// database's free daily limits.
const REC_IMPORT_MAX = 5000;
const REC_MAX_TAGS = 10;

// People with their segment. ?1 is today's Irish date: a service runs to the end of its expiry day.
const REC_PEOPLE = `WITH paid AS (SELECT candidate_id, MAX(expires_on >= ?1) AS live FROM customer_services WHERE removed_at IS NULL GROUP BY candidate_id),
  people AS (SELECT p.*, CASE WHEN paid.live = 1 THEN 'customers' WHEN paid.live = 0 THEN 'past'
      WHEN p.kind IN ('employer', 'partner') THEN 'employers' WHEN p.lifecycle = 'prospect' THEN 'prospects'
      WHEN p.lifecycle = 'other' THEN 'other' ELSE 'leads' END AS segment
    FROM crm_people p LEFT JOIN paid ON paid.candidate_id = p.candidate_id WHERE p.merged_into IS NULL)`;
const REC_PERSON_FIELDS = `x.id, x.email, x.first_name AS firstName, x.last_name AS lastName, x.phone, x.job_title AS jobTitle,
  x.company_id AS companyId, c.name AS companyName, x.linkedin_url AS linkedinUrl, x.city, x.kind, x.lifecycle, x.segment,
  x.lead_status AS leadStatus, x.owner_email AS owner, x.source, x.source_detail AS sourceDetail, x.latest_source AS latestSource,
  x.latest_source_at AS latestSourceAt, x.consent, x.consent_at AS consentAt, x.consent_note AS consentNote, x.do_not_contact AS dnc,
  x.dnc_reason AS dncReason, x.dnc_at AS dncAt, x.email_status AS emailStatus, x.confidence, x.tags, x.needs_review AS needsReview,
  x.review_reason AS reviewReason, x.candidate_id AS candidateId, x.import_id AS importId, x.last_activity_at AS lastActivityAt,
  x.created_by AS createdBy, x.created_at AS createdAt, x.updated_by AS updatedBy, x.updated_at AS updatedAt`;

// ---------- Small helpers ----------
async function recHash(email) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function recPick(value, allowed, label) {
  if (!allowed.includes(value)) fail(422, 'Choose a valid ' + label + '.');
  return value;
}

function recTags(row) {
  try {
    const tags = JSON.parse(row.tags || '[]');
    return Array.isArray(tags) ? tags : [];
  } catch {
    return [];
  }
}

function recPersonOut(row) {
  const { tags, dnc, needsReview, ...rest } = row;
  const stage = row.segment === 'customers' ? 'customer' : row.segment === 'past' ? 'past_customer' : row.lifecycle;
  return { ...rest, name: [row.firstName, row.lastName].filter(Boolean).join(' '), stage, stageLabel: REC_STAGE_LABELS[stage],
    tags: recTags({ tags }), dnc: dnc === 1, needsReview: needsReview === 1 };
}

// Clean text for an import or feed row: trimmed, control characters removed, cut to the column size. Bad values are
// dropped rather than failing the whole row, so one messy cell never loses a contact.
function recLoose(value, max) {
  if (value == null) return '';
  const text = String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.slice(0, max).trim();
}

function recPhone(value, strict = false) {
  // Our own CSV export writes '+353... with an apostrophe in front, so a spreadsheet does not read it as a formula.
  const text = recLoose(value, 40).replace(/^'(?=[+\d])/, '');
  if (!text) return null;
  if (/^[+0-9][0-9 ().-]{5,29}$/.test(text) && text.replace(/\D/g, '').length >= 6) return text;
  if (strict) fail(422, 'Enter a valid phone number.');
  return null;
}

function recLinkedIn(value, strict = false) {
  const text = recLoose(value, 300);
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
    if (/(^|\.)linkedin\.com$/i.test(url.hostname) && url.pathname.length > 1 && !url.username && !url.password) {
      return ('https://' + url.hostname.toLowerCase() + url.pathname.replace(/\/+$/, '')).slice(0, 300);
    }
  } catch {
    // Not a link.
  }
  if (strict) fail(422, 'Enter a LinkedIn link (linkedin.com/in/... or linkedin.com/company/...).');
  return null;
}

function recDomain(value, strict = false) {
  let text = recLoose(value, 300).toLowerCase();
  if (!text) return null;
  try {
    if (/^https?:\/\//.test(text) || text.includes('/')) text = new URL(/^https?:\/\//.test(text) ? text : 'https://' + text).hostname;
  } catch {
    text = '';
  }
  text = text.replace(/^www\./, '');
  if (/^(?=.{3,120}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/.test(text)) return text;
  if (strict) fail(422, 'Enter a website domain, for example company.ie.');
  return null;
}

function recSplitName(full) {
  const parts = recLoose(full, 160).split(' ').filter(Boolean);
  return { first: (parts.shift() || '').slice(0, 80), last: parts.join(' ').slice(0, 80) };
}

function recTagList(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;|]/) : [];
  const tags = [];
  for (const raw of list) {
    const tag = recLoose(raw, 30).toLowerCase();
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags.slice(0, REC_MAX_TAGS);
}

async function recTeamEmails(env) {
  return new Set((await crmTeam(env)).map((person) => person.email));
}

async function recOwner(env, value) {
  const owner = field(value, 'Owner', 254).toLowerCase();
  if (!owner) return null;
  if (!(await recTeamEmails(env)).has(owner)) fail(422, 'Choose an owner from the team.');
  return owner;
}

function recLog(db, { kind, subject = '', body = '', personId = null, companyId = null, dealId = null, user, at, source = 'manual', direction = null }) {
  return stmt(db, `INSERT INTO crm_activities (id, kind, direction, subject, body, occurred_at, source, person_id, company_id, deal_id, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, crypto.randomUUID(), kind, direction, subject.slice(0, 200), body.slice(0, 4000), at, source,
  personId, companyId, dealId, user.email, at);
}

// ---------- Website forms and customer accounts flow in ----------
// Reads form and account rows since the last run (crm_settings 'records_sync'), at most every 20 seconds. New emails become
// people; known people get blank fields filled, their stage moved forward (never back) and their latest source. Each run
// reads the 5 minutes before the last row again, so a row saved a moment late is never missed. Each form moves the stage and
// the consent once, when it is new for the person, so a stage or consent staff set by hand is not put back by an old form
// (QA 23 Dec 2026). Spam stays out, fit checks and CV checks too; "Not spam" brings an older form in on the next run.
async function recSync(env) {
  const db = env.DB;
  const mark = await stmt(db, "SELECT value FROM crm_settings WHERE key = 'records_sync'").first();
  let since = '';
  let ranAt = '';
  try { ({ since = '', ranAt = '' } = JSON.parse(mark?.value || '{}')); } catch { since = ''; }
  const at = now();
  if (ranAt && Date.parse(at) - Date.parse(ranAt) < 20000) return;
  // A form staff marked "Not spam" can be older than this window. It counts until its person has a source at least as new.
  const released = `e.spam_status = 'clean' AND e.spam_reasons LIKE 'Marked not spam by%' AND NOT EXISTS (SELECT 1 FROM crm_people o
    JOIN crm_people t ON t.id = COALESCE(o.merged_into, o.id) WHERE o.email = lower(e.reply_email) AND t.latest_source_at >= e.created_at)`;
  const rows = await all(stmt(db, `SELECT email, name, phone, source, detail, stage, optIn, candidateId, at FROM (
      SELECT lower(l.email) AS email, l.name, l.phone, 'website' AS source, CASE WHEN l.source = 'cv-check' THEN 'CV check' ELSE 'Fit check' END AS detail,
        CASE WHEN l.status IN ('call_booked', 'converted') THEN 'qualified' ELSE 'lead' END AS stage, l.marketing_opt_in AS optIn, NULL AS candidateId,
        l.created_at AS at FROM funnel_leads l LEFT JOIN public_enquiries e ON e.id = l.enquiry_id
        WHERE COALESCE(e.spam_status, '') <> 'spam' AND (l.created_at >= ?1 OR (${released}))
      UNION ALL SELECT lower(e.reply_email), e.customer_name, NULL, 'website', 'Website message', 'lead', 0, NULL, e.created_at FROM public_enquiries e
        WHERE e.reply_email IS NOT NULL AND e.spam_status <> 'spam' AND (e.created_at >= ?1 OR (${released}))
      UNION ALL SELECT lower(email), name, phone, 'website', CASE WHEN kind = 'session' THEN '1-on-1 session' ELSE 'Intro call' END, 'qualified', 0,
        candidate_id, created_at FROM intro_calls WHERE created_at >= ?1
      UNION ALL SELECT lower(c.email), p.name, NULL, 'account', 'Customer account', 'lead', 0, c.id, c.created_at FROM candidates c
        LEFT JOIN candidate_profiles p ON p.candidate_id = c.id WHERE c.created_at >= ?1)
    WHERE email LIKE '%_@_%._%' ORDER BY at LIMIT 1000`, since ? new Date(Date.parse(since) - 300000).toISOString() : ''));
  const byEmail = new Map();
  const rank = { prospect: 0, subscriber: 1, lead: 2, qualified: 3 };
  for (const row of rows) {
    const email = cleanEmail(row.email);
    if (!email) continue;
    const { first, last } = recSplitName(row.name);
    const seen = byEmail.get(email);
    if (!seen) {
      byEmail.set(email, { id: crypto.randomUUID(), email, first, last, phone: recPhone(row.phone), source: row.source, detail: row.detail,
        stage: row.stage, optIn: row.optIn ? 1 : 0, candidateId: row.candidateId, firstAt: row.at, at: row.at,
        forms: [{ at: row.at, rank: rank[row.stage], optIn: row.optIn ? 1 : 0 }] });
      continue;
    }
    seen.forms.push({ at: row.at, rank: rank[row.stage], optIn: row.optIn ? 1 : 0 });
    if (first) Object.assign(seen, { first, last });
    seen.phone = recPhone(row.phone) || seen.phone;
    if (rank[row.stage] > rank[seen.stage]) seen.stage = row.stage;
    seen.optIn = seen.optIn || (row.optIn ? 1 : 0);
    seen.candidateId = seen.candidateId || row.candidateId;
    seen.at = row.at;
    seen.latest = row.source;
  }
  const people = [...byEmail.values()].map((row) => ({ ...row, latest: row.latest || row.source }));
  // Never back: the last row can be an old form that was marked "Not spam".
  const last = rows.length && rows.at(-1).at > since ? rows.at(-1).at : since;
  const statements = [];
  if (people.length) {
    const list = JSON.stringify(people);
    const newForm = `(json_extract(f.value, '$.at') > COALESCE(t.latest_source_at, '')
      OR (t.latest_source IN ('import', 'scraper') AND json_extract(f.value, '$.at') > ?2))`;
    statements.push(
      stmt(db, `INSERT OR IGNORE INTO crm_people (id, email, first_name, last_name, phone, kind, lifecycle, source, source_detail, latest_source,
          latest_source_at, consent, consent_at, consent_note, candidate_id, created_by, created_at, updated_by, updated_at, last_activity_at)
        SELECT json_extract(value, '$.id'), json_extract(value, '$.email'), json_extract(value, '$.first'), json_extract(value, '$.last'),
          json_extract(value, '$.phone'), 'graduate', json_extract(value, '$.stage'), json_extract(value, '$.source'), json_extract(value, '$.detail'),
          json_extract(value, '$.latest'), json_extract(value, '$.at'),
          CASE WHEN json_extract(value, '$.optIn') = 1 THEN 'opt_in' ELSE 'none' END,
          CASE WHEN json_extract(value, '$.optIn') = 1 THEN json_extract(value, '$.at') END,
          CASE WHEN json_extract(value, '$.optIn') = 1 THEN 'Ticked marketing emails on the fit check' ELSE '' END,
          (SELECT c.id FROM candidates c WHERE c.id = json_extract(value, '$.candidateId') OR c.email = json_extract(value, '$.email') COLLATE NOCASE LIMIT 1),
          'website', json_extract(value, '$.firstAt'), 'website', ?2, json_extract(value, '$.at')
        FROM json_each(?1) WHERE NOT EXISTS (SELECT 1 FROM crm_people p WHERE p.email = json_extract(value, '$.email'))`, list, at),
      // Known people (a merged email updates the person it was merged into). Only forms newer than the person's latest source
      // count for the stage and the consent. An import or the feed also sets that source, so after one of those the last run
      // (?2) decides which forms were counted.
      stmt(db, `UPDATE crm_people AS p SET
          first_name = CASE WHEN p.first_name = '' AND p.last_name = '' THEN r.first ELSE p.first_name END,
          last_name = CASE WHEN p.first_name = '' AND p.last_name = '' THEN r.last ELSE p.last_name END,
          phone = COALESCE(p.phone, r.phone),
          lifecycle = CASE WHEN p.lifecycle <> 'other' AND (CASE p.lifecycle WHEN 'prospect' THEN 0 WHEN 'subscriber' THEN 1 WHEN 'lead' THEN 2 ELSE 3 END)
            < r.newRank THEN (CASE r.newRank WHEN 3 THEN 'qualified' ELSE 'lead' END) ELSE p.lifecycle END,
          consent = CASE WHEN p.consent = 'none' AND r.optedAt IS NOT NULL THEN 'opt_in' ELSE p.consent END,
          consent_at = CASE WHEN p.consent = 'none' AND r.optedAt IS NOT NULL THEN r.optedAt ELSE p.consent_at END,
          consent_note = CASE WHEN p.consent = 'none' AND r.optedAt IS NOT NULL THEN 'Ticked marketing emails on the fit check' ELSE p.consent_note END,
          candidate_id = COALESCE(p.candidate_id, (SELECT c.id FROM candidates c WHERE c.id = r.candidateId OR c.email = r.email COLLATE NOCASE LIMIT 1)),
          latest_source = CASE WHEN r.at >= COALESCE(p.latest_source_at, '') THEN r.latest ELSE p.latest_source END,
          latest_source_at = MAX(COALESCE(p.latest_source_at, ''), r.at), last_activity_at = MAX(COALESCE(p.last_activity_at, ''), r.at)
        FROM (SELECT t.id AS target, json_extract(j.value, '$.email') AS email, json_extract(j.value, '$.first') AS first,
            json_extract(j.value, '$.last') AS last, json_extract(j.value, '$.phone') AS phone, json_extract(j.value, '$.candidateId') AS candidateId,
            json_extract(j.value, '$.at') AS at, json_extract(j.value, '$.latest') AS latest,
            (SELECT MAX(json_extract(f.value, '$.rank')) FROM json_each(j.value, '$.forms') f WHERE ${newForm}) AS newRank,
            (SELECT MIN(json_extract(f.value, '$.at')) FROM json_each(j.value, '$.forms') f WHERE ${newForm} AND json_extract(f.value, '$.optIn') = 1) AS optedAt
          FROM json_each(?1) j JOIN crm_people o ON o.email = json_extract(j.value, '$.email') JOIN crm_people t ON t.id = COALESCE(o.merged_into, o.id)) AS r
        WHERE p.id = r.target`, list, since),
      recFlagDuplicates(db, "created_by = 'website' AND updated_at = ?1", at),
    );
  }
  statements.push(stmt(db, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('records_sync', ?, 'website', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  JSON.stringify({ since: last, ranAt: at }), at));
  await batch(db, statements);
}

// New people who share a phone number, or a full name and company, with someone already in Contacts go to the review
// queue. where picks the new rows (?1 is its one value). The shared phones and names are worked out once for everybody:
// comparing each new row with every person made one import read millions of rows (QA 23 Dec 2026).
function recFlagDuplicates(db, where, value) {
  const phone = "substr(replace(replace(replace(replace(replace(phone, ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), -9)";
  const name = "lower(first_name) || char(9) || lower(last_name) || char(9) || COALESCE(company_id, '')";
  const shared = (key, has) => `(${has} AND ${key} IN (SELECT ${key} FROM crm_people WHERE merged_into IS NULL AND ${has} GROUP BY 1 HAVING COUNT(*) > 1))`;
  const samePhone = shared(phone, 'phone IS NOT NULL');
  return stmt(db, `UPDATE crm_people SET needs_review = 1,
      review_reason = CASE WHEN ${samePhone} THEN 'Same phone number as another person' ELSE 'Same name and company as another person' END
    WHERE ${where} AND needs_review = 0 AND merged_into IS NULL AND (${samePhone} OR ${shared(name, "first_name <> '' AND last_name <> ''")})`, value);
}

// ---------- People ----------
function recPeopleFilter(query) {
  const segment = query.get('segment') || '';
  if (segment && !REC_SEGMENTS.includes(segment)) fail(422, 'Choose a valid segment.');
  const stage = query.get('stage') || '';
  if (stage && !REC_STAGES.includes(stage)) fail(422, 'Choose a valid stage.');
  const source = query.get('source') || '';
  if (source && !REC_SOURCES.includes(source)) fail(422, 'Choose a valid source.');
  const sort = query.get('sort') || 'recent';
  if (!REC_SORTS[sort]) fail(422, 'Choose a valid order.');
  return { segment, stage, source, sort, q: field(query.get('q'), 'Search', 120), owner: field(query.get('owner'), 'Owner', 254).toLowerCase(),
    tag: field(query.get('tag'), 'Tag', 30).toLowerCase(), company: field(query.get('company'), 'Company', 80),
    review: query.get('review') === '1' ? 1 : 0, dnc: query.get('dnc') === '1' ? 1 : 0 };
}

async function recPeople(env, query) {
  await recSync(env);
  const db = env.DB;
  const filter = recPeopleFilter(query);
  const page = Math.min(Math.max(Number.parseInt(query.get('page') || '0', 10) || 0, 0), 400);
  const today = todayInDublin();
  const [rows, counts, tags] = await Promise.all([
    all(stmt(db, `${REC_PEOPLE} SELECT ${REC_PERSON_FIELDS} FROM people x LEFT JOIN crm_companies c ON c.id = x.company_id
      WHERE (?2 = '' OR x.segment = ?2)
        AND (?3 IS NULL OR instr(${searchSql(`x.email || ' ' || x.first_name || ' ' || x.last_name || ' ' || COALESCE(c.name, '') || ' ' || COALESCE(x.job_title, '')
          || ' ' || COALESCE(x.phone, '')`)}, ?3) > 0
          OR x.id IN (SELECT m.merged_into FROM crm_people m WHERE m.merged_into IS NOT NULL AND instr(${searchSql('m.email')}, ?3) > 0))
        AND (?4 = '' OR x.owner_email = ?4 OR (?4 = '-' AND x.owner_email IS NULL))
        AND (?5 = 0 OR x.needs_review = 1) AND (?6 = 0 OR x.do_not_contact = 1) AND (?7 = '' OR x.lifecycle = ?7)
        AND (?8 = '' OR EXISTS (SELECT 1 FROM json_each(x.tags) t WHERE t.value = ?8)) AND (?9 = '' OR x.source = ?9)
        AND (?10 = '' OR x.company_id = ?10)
      ORDER BY ${REC_SORTS[filter.sort]} LIMIT ?11 OFFSET ?12`, today, filter.segment, searchText(filter.q), filter.owner, filter.review, filter.dnc,
    filter.stage, filter.tag, filter.source, filter.company, REC_PAGE + 1, page * REC_PAGE)),
    all(stmt(db, `${REC_PEOPLE} SELECT segment, COUNT(*) AS total, SUM(needs_review) AS review, SUM(do_not_contact) AS dnc FROM people GROUP BY segment`, today)),
    all(stmt(db, `SELECT t.value AS tag, COUNT(*) AS total FROM crm_people p, json_each(p.tags) t WHERE p.merged_into IS NULL
      GROUP BY t.value ORDER BY total DESC, tag LIMIT 40`)),
  ]);
  const count = { all: 0, review: 0, dnc: 0, ...Object.fromEntries(REC_SEGMENTS.map((segment) => [segment, 0])) };
  for (const row of counts) {
    count[row.segment] = row.total;
    count.all += row.total;
    count.review += row.review || 0;
    count.dnc += row.dnc || 0;
  }
  // The other addresses of each person (merged records), so a search for an old email shows why this person was found.
  const shown = rows.slice(0, REC_PAGE);
  const merged = shown.length ? await all(stmt(db, `SELECT merged_into AS id, email FROM crm_people
    WHERE merged_into IN (SELECT value FROM json_each(?)) ORDER BY email`, JSON.stringify(shown.map((row) => row.id)))) : [];
  return json({ people: shown.map((row) => ({ ...recPersonOut(row), mergedEmails: merged.filter((item) => item.id === row.id).map((item) => item.email) })),
    more: rows.length > REC_PAGE, page, counts: count, tags });
}

// One record by id. A merged id opens the person it was merged into.
async function recPersonRow(db, id) {
  const today = todayInDublin();
  const read = (key) => stmt(db, `${REC_PEOPLE} SELECT ${REC_PERSON_FIELDS} FROM people x LEFT JOIN crm_companies c ON c.id = x.company_id WHERE x.id = ?2`,
    today, key).first();
  let row = await read(id);
  if (!row) {
    const merged = await stmt(db, 'SELECT merged_into AS mergedInto FROM crm_people WHERE id = ?', id).first();
    if (merged?.mergedInto) row = await read(merged.mergedInto);
  }
  if (!row) fail(404, 'This person is no longer in Contacts.');
  return recPersonOut(row);
}

async function recPerson(env, user, id) {
  const db = env.DB;
  const person = await recPersonRow(db, id);
  const [losers, deals, activities, services, imported] = await Promise.all([
    all(stmt(db, 'SELECT id, email FROM crm_people WHERE merged_into = ? ORDER BY email', person.id)),
    all(stmt(db, `SELECT id, name, stage, amount_cents AS amountCents, close_on AS closeOn, service FROM crm_deals WHERE person_id = ?
      ORDER BY stage IN ('won', 'lost'), updated_at DESC`, person.id)),
    all(stmt(db, `SELECT id, kind, direction, subject, body, occurred_at AS at, source, created_by AS createdBy FROM crm_activities
      WHERE person_id = ? ORDER BY occurred_at DESC LIMIT 150`, person.id)),
    person.candidateId ? all(stmt(db, `SELECT id, service, purchased_on AS purchasedOn, expires_on AS expiresOn, removed_at AS removedAt
      FROM customer_services WHERE candidate_id = ? ORDER BY purchased_on DESC`, person.candidateId)) : [],
    person.importId ? stmt(db, 'SELECT file_name AS fileName, source, source_detail AS sourceDetail, created_by AS createdBy FROM crm_imports WHERE id = ?',
      person.importId).first() : null,
  ]);
  const emails = [person.email, ...losers.map((row) => row.email)];
  const sheets = await Promise.all(emails.map((email) => crmPersonData(env, user, email)));
  const today = todayInDublin();
  const added = person.source === 'import' || person.source === 'scraper'
    ? 'Added from ' + (imported?.fileName || imported?.sourceDetail || (person.source === 'scraper' ? 'the scraper feed' : 'an import'))
    : person.source === 'manual' ? 'Added by ' + person.createdBy : person.source === 'account' ? 'Opened a customer account' : 'First came through the website';
  const timeline = [
    ...activities.map((row) => ({ ...row, type: row.kind })),
    ...sheets.flatMap((sheet) => sheet.items),
    ...services.map((row) => ({ at: row.purchasedOn + 'T12:00:00.000Z', type: 'service', id: row.id,
      title: 'Bought ' + (SERVICE_ACCESS.get(row.service) || row.service),
      status: row.removedAt ? 'removed' : row.expiresOn < today ? 'expired' : 'active', detail: 'Expires ' + formDate(row.expiresOn) })),
    { at: person.createdAt, type: 'added', title: added, detail: person.sourceDetail || '' },
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const phone = person.phone || sheets.find((sheet) => sheet.phone)?.phone || null;
  return json({ person: { ...person, emails, whatsapp: crmWhatsApp(phone) }, deals, timeline,
    services: services.map((row) => ({ ...row, label: SERVICE_ACCESS.get(row.service) || row.service })) });
}

// The editable fields of a person. current is the stored record for a change (only the fields sent change).
async function recPersonInput(env, data, current = null) {
  const has = (key) => current === null || Object.hasOwn(data, key);
  const out = {};
  if (current === null || Object.hasOwn(data, 'email')) {
    const email = cleanEmail(data.email);
    if (!email) fail(422, 'Enter a valid email address.');
    out.email = email;
  }
  if (has('firstName')) out.first_name = field(data.firstName, 'First name', 80);
  if (has('lastName')) out.last_name = field(data.lastName, 'Last name', 80);
  if (has('phone')) out.phone = recPhone(field(data.phone, 'Phone', 30), true);
  if (has('jobTitle')) out.job_title = field(data.jobTitle, 'Job title', 120) || null;
  if (has('linkedinUrl')) out.linkedin_url = recLinkedIn(field(data.linkedinUrl, 'LinkedIn', 300), true);
  if (has('city')) out.city = field(data.city, 'City', 80) || null;
  if (has('companyId')) {
    const companyId = field(data.companyId, 'Company', 80);
    if (companyId && !await stmt(env.DB, 'SELECT 1 FROM crm_companies WHERE id = ? AND merged_into IS NULL', companyId).first()) {
      fail(422, 'Choose a company in Contacts.');
    }
    out.company_id = companyId || null;
  }
  if (has('kind')) out.kind = recPick(data.kind ?? 'graduate', REC_KINDS, 'type');
  if (has('stage')) out.lifecycle = recPick(data.stage ?? 'lead', REC_STAGES, 'stage');
  if (has('leadStatus')) out.lead_status = recPick(data.leadStatus ?? 'new', REC_LEAD_STATUS, 'lead status');
  if (has('owner')) out.owner_email = await recOwner(env, data.owner);
  if (has('emailStatus')) out.email_status = recPick(data.emailStatus ?? 'unknown', REC_EMAIL_STATUS, 'email status');
  if (has('tags')) out.tags = JSON.stringify(recTagList(data.tags ?? []));
  if (has('consent')) {
    out.consent = recPick(data.consent ?? 'none', REC_CONSENT, 'consent');
    out.consent_note = field(data.consentNote, 'Consent note', 200);
    if (out.consent === 'opt_in' && !out.consent_note) fail(422, 'Say where they agreed to marketing emails.');
    if (!current || current.consent !== out.consent) out.consent_at = out.consent === 'none' ? null : now();
  }
  if (has('dnc')) {
    const on = data.dnc === true;
    out.do_not_contact = on ? 1 : 0;
    out.dnc_reason = on ? field(data.dncReason, 'Reason', 200) : '';
    if (!current || current.dnc !== on) out.dnc_at = on ? now() : null;
    else if (on) out.dnc_at = current.dncAt;
  }
  if (has('needsReview')) {
    out.needs_review = data.needsReview === true ? 1 : 0;
    out.review_reason = data.needsReview === true ? field(data.reviewReason, 'Review reason', 200) : '';
  }
  return out;
}

const REC_FIELD_NAMES = { email: 'email', first_name: 'first name', last_name: 'last name', phone: 'phone', job_title: 'job title',
  linkedin_url: 'LinkedIn', city: 'city', company_id: 'company', kind: 'type', lifecycle: 'stage', lead_status: 'lead status',
  owner_email: 'owner', email_status: 'email status', tags: 'tags', consent: 'consent', consent_note: 'consent note',
  do_not_contact: 'do not contact', dnc_reason: 'do-not-contact reason', needs_review: 'review' };

async function recCreatePerson(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 8192);
  const input = await recPersonInput(env, data);
  if (await stmt(db, 'SELECT 1 FROM crm_people WHERE email = ?', input.email).first()) fail(409, 'This email is already in Contacts. Search for it to open the record.');
  const at = now();
  const id = crypto.randomUUID();
  const row = { first_name: '', last_name: '', phone: null, job_title: null, company_id: null, linkedin_url: null, city: null, kind: 'graduate',
    lifecycle: 'lead', lead_status: 'new', owner_email: null, email_status: 'unknown', tags: '[]', consent: 'none', consent_note: '', consent_at: null,
    do_not_contact: 0, dnc_reason: '', dnc_at: null, needs_review: 0, review_reason: '', ...input };
  const columns = Object.keys(row);
  await batch(db, [
    stmt(db, `INSERT INTO crm_people (id, ${columns.join(', ')}, source, source_detail, candidate_id, created_by, created_at, updated_by, updated_at)
      VALUES (?, ${columns.map(() => '?').join(', ')}, 'manual', '', (SELECT id FROM candidates WHERE lower(email) = ? LIMIT 1), ?, ?, ?, ?)`,
    id, ...columns.map((key) => row[key]), row.email, user.email, at, user.email, at),
    auditStaff(db, user, 'Added a person to Contacts', id, at),
  ]);
  return json({ id }, 201);
}

async function recUpdatePerson(request, env, user, id) {
  const db = env.DB;
  const data = await readJson(request, 8192);
  const current = await recPersonRow(db, id);
  if (current.id !== id) fail(409, 'This person was merged into another record. Open that record instead.');
  if (data.updatedAt !== current.updatedAt) fail(409, 'Someone else changed this person. The record has been reloaded.');
  const input = await recPersonInput(env, data, current);
  if (input.email && input.email !== current.email) {
    if (current.candidateId) fail(422, 'A customer\'s email comes from their account and cannot be changed here.');
    if (await stmt(db, 'SELECT 1 FROM crm_people WHERE email = ?', input.email).first()) fail(409, 'This email is already in Contacts.');
  }
  const stored = { email: current.email, first_name: current.firstName, last_name: current.lastName, phone: current.phone, job_title: current.jobTitle,
    linkedin_url: current.linkedinUrl, city: current.city, company_id: current.companyId, kind: current.kind, lifecycle: current.lifecycle,
    lead_status: current.leadStatus, owner_email: current.owner, email_status: current.emailStatus, tags: JSON.stringify(current.tags),
    consent: current.consent, consent_note: current.consentNote, do_not_contact: current.dnc ? 1 : 0, dnc_reason: current.dncReason,
    needs_review: current.needsReview ? 1 : 0 };
  const changed = Object.keys(input).filter((key) => key in stored ? stored[key] !== input[key] : false);
  if (!changed.length) return json({ person: current });
  const at = now();
  const columns = Object.keys(input);
  // Opt-in taken away: the ticks on their fit checks go too, because marketing drafts are written from those.
  const withdrawn = current.consent === 'opt_in' && ['none', 'customer'].includes(input.consent);
  const result = await batch(db, [
    stmt(db, `UPDATE crm_people SET ${columns.map((key) => key + ' = ?').join(', ')}, updated_by = ?, updated_at = ? WHERE id = ? AND updated_at = ?`,
      ...columns.map((key) => input[key]), user.email, at, id, current.updatedAt),
    ...(withdrawn ? [stmt(db, `UPDATE funnel_leads SET marketing_opt_in = 0, updated_at = ?2 WHERE marketing_opt_in = 1
      AND lower(email) IN (SELECT email FROM crm_people WHERE id = ?1 OR merged_into = ?1)
      AND EXISTS (SELECT 1 FROM crm_people WHERE id = ?1 AND updated_at = ?2 AND consent <> 'opt_in')`, id, at)] : []),
    recLog(db, { kind: changed.includes('lifecycle') ? 'stage' : 'edit', personId: id, user, at,
      subject: changed.includes('lifecycle') ? 'Stage: ' + REC_STAGE_LABELS[current.lifecycle] + ' to ' + REC_STAGE_LABELS[input.lifecycle] : 'Edited',
      body: 'Changed ' + changed.map((key) => REC_FIELD_NAMES[key]).join(', ') }),
    auditStaff(db, user, 'Changed a person in Contacts', id, at, true),
  ]);
  if (!result[0].meta?.changes) fail(409, 'Someone else changed this person. The record has been reloaded.');
  return json({ person: await recPersonRow(db, id) });
}

// The same change for many people at once (at most 200): owner, stage, type, lead status, do not contact, or a tag.
async function recBulk(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 32768);
  const ids = Array.isArray(data.ids) ? [...new Set(data.ids.filter((id) => typeof id === 'string' && id.length <= 80))] : [];
  if (!ids.length || ids.length > 200) fail(422, 'Choose between 1 and 200 people.');
  const action = data.action;
  const at = now();
  const list = JSON.stringify(ids);
  const target = 'id IN (SELECT value FROM json_each(?)) AND merged_into IS NULL';
  // Each change is a SET clause and the condition that picks only the people it really changes.
  let set;
  let when;
  let note;
  if (action === 'owner') {
    const owner = await recOwner(env, data.value);
    set = ['owner_email = ?', owner];
    when = ['owner_email IS NOT ?', owner];
    note = owner ? 'Owner: ' + owner : 'Owner removed';
  } else if (action === 'stage') {
    const stage = recPick(data.value, REC_STAGES, 'stage');
    set = ['lifecycle = ?', stage];
    when = ['lifecycle <> ?', stage];
    note = 'Stage: ' + REC_STAGE_LABELS[stage];
  } else if (action === 'kind') {
    const kind = recPick(data.value, REC_KINDS, 'type');
    set = ['kind = ?', kind];
    when = ['kind <> ?', kind];
    note = 'Type: ' + kind;
  } else if (action === 'leadStatus') {
    const status = recPick(data.value, REC_LEAD_STATUS, 'lead status');
    set = ['lead_status = ?', status];
    when = ['lead_status <> ?', status];
    note = 'Lead status: ' + status.replace('_', ' ');
  } else if (action === 'dnc') {
    const on = data.value === true;
    const reason = on ? field(data.reason, 'Reason', 200) : '';
    set = ['do_not_contact = ?, dnc_reason = ?, dnc_at = CASE WHEN ? = 1 THEN COALESCE(dnc_at, ?) END', on ? 1 : 0, reason, on ? 1 : 0, at];
    when = ['do_not_contact <> ?', on ? 1 : 0];
    note = on ? 'Do not contact' + (reason ? ': ' + reason : '') : 'Contact allowed again';
  } else if (action === 'tag' || action === 'untag') {
    const [tag] = recTagList([data.value]);
    if (!tag) fail(422, 'Enter a tag.');
    if (action === 'tag') {
      set = ["tags = json_insert(tags, '$[#]', ?)", tag];
      when = [`json_array_length(tags) < ${REC_MAX_TAGS} AND NOT EXISTS (SELECT 1 FROM json_each(crm_people.tags) WHERE value = ?)`, tag];
    } else {
      set = ['tags = (SELECT json_group_array(value) FROM json_each(crm_people.tags) WHERE value <> ?)', tag];
      when = ['EXISTS (SELECT 1 FROM json_each(crm_people.tags) WHERE value = ?)', tag];
    }
    note = (action === 'tag' ? 'Tag added: ' : 'Tag removed: ') + tag;
  } else {
    fail(422, 'Choose a valid change.');
  }
  // The timeline rows are written first, for exactly the people the update is about to change,
  // so a repeat in the same millisecond cannot log people it did not change.
  const result = await batch(db, [
    stmt(db, `INSERT INTO crm_activities (id, kind, subject, body, occurred_at, source, person_id, created_by, created_at)
      SELECT lower(hex(randomblob(16))), ?, ?, 'Changed for several people at once', ?, 'manual', id, ?, ? FROM crm_people
      WHERE ${target} AND ${when[0]}`,
    action === 'stage' ? 'stage' : 'edit', note, at, user.email, at, list, ...when.slice(1)),
    stmt(db, `UPDATE crm_people SET ${set[0]}, updated_by = ?, updated_at = ? WHERE ${target} AND ${when[0]}`,
      ...set.slice(1), user.email, at, list, ...when.slice(1)),
    auditStaff(db, user, 'Changed people in Contacts: ' + note, ids.length + ' chosen', at),
  ]);
  return json({ changed: result[1].meta?.changes ?? 0 });
}

// Possible duplicates of one person: same phone (last 9 digits), same full name, or same LinkedIn page.
async function recDuplicates(env, id) {
  const db = env.DB;
  const person = await recPersonRow(db, id);
  const digits = (person.phone || '').replace(/\D/g, '').slice(-9);
  const rows = await all(stmt(db, `${REC_PEOPLE} SELECT ${REC_PERSON_FIELDS} FROM people x LEFT JOIN crm_companies c ON c.id = x.company_id
    WHERE x.id <> ?2 AND ((length(?3) = 9 AND substr(replace(replace(replace(replace(replace(replace(COALESCE(x.phone, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), '+', ''), -9) = ?3)
      OR (?4 <> '' AND ?5 <> '' AND lower(x.first_name) = ?4 AND lower(x.last_name) = ?5)
      OR (?6 IS NOT NULL AND x.linkedin_url = ?6))
    ORDER BY x.updated_at DESC LIMIT 5`, todayInDublin(), person.id, digits, person.firstName.toLowerCase(), person.lastName.toLowerCase(), person.linkedinUrl));
  return json({ people: rows.map(recPersonOut) });
}

// Merges other into the person: blank fields are filled from other, their timelines, deals and merged emails move over,
// and other's row stays (merged_into) so its email keeps finding this person. Two customer accounts are never merged.
async function recMerge(request, env, user, id) {
  const db = env.DB;
  const data = await readJson(request);
  const otherId = field(data.otherId, 'Person', 80, true);
  if (otherId === id) fail(422, 'Choose another person to merge.');
  const [keep, other] = await Promise.all([recPersonRow(db, id), recPersonRow(db, otherId)]);
  if (keep.id !== id || other.id !== otherId) fail(409, 'One of these people was already merged. Reload and try again.');
  if (keep.candidateId && other.candidateId && keep.candidateId !== other.candidateId) fail(409, 'Both are customer accounts, so they stay separate.');
  const rank = { prospect: 0, subscriber: 1, lead: 2, qualified: 3, other: -1 };
  const older = keep.createdAt <= other.createdAt ? keep : other;
  const newer = (other.latestSourceAt || '') > (keep.latestSourceAt || '') ? other : keep;
  const at = now();
  const merged = {
    first_name: keep.firstName || keep.lastName ? keep.firstName : other.firstName,
    last_name: keep.firstName || keep.lastName ? keep.lastName : other.lastName,
    phone: keep.phone || other.phone, job_title: keep.jobTitle || other.jobTitle, company_id: keep.companyId || other.companyId,
    linkedin_url: keep.linkedinUrl || other.linkedinUrl, city: keep.city || other.city,
    lifecycle: rank[other.lifecycle] > rank[keep.lifecycle] ? other.lifecycle : keep.lifecycle,
    owner_email: keep.owner || other.owner, email_status: keep.emailStatus !== 'unknown' ? keep.emailStatus : other.emailStatus,
    tags: JSON.stringify([...new Set([...keep.tags, ...other.tags])].slice(0, REC_MAX_TAGS)),
    consent: keep.consent !== 'none' ? keep.consent : other.consent, consent_at: keep.consent !== 'none' ? keep.consentAt : other.consentAt,
    consent_note: keep.consent !== 'none' ? keep.consentNote : other.consentNote,
    do_not_contact: keep.dnc || other.dnc ? 1 : 0, dnc_reason: keep.dnc ? keep.dncReason : other.dncReason,
    dnc_at: keep.dnc ? keep.dncAt : other.dnc ? other.dncAt : null, candidate_id: keep.candidateId || other.candidateId,
    source: older.source, source_detail: older.sourceDetail, created_at: older.createdAt, needs_review: 0, review_reason: '',
    last_activity_at: [keep.lastActivityAt, other.lastActivityAt].filter(Boolean).sort().at(-1) || null,
    // The newer source of the two: recSync uses it to know which of their forms were already counted.
    latest_source: newer.latestSource, latest_source_at: newer.latestSourceAt,
  };
  const columns = Object.keys(merged);
  await batch(db, [
    stmt(db, `UPDATE crm_people SET merged_into = ?, candidate_id = NULL, needs_review = 0, review_reason = '', updated_by = ?, updated_at = ? WHERE id = ?`,
      id, user.email, at, otherId),
    stmt(db, 'UPDATE crm_people SET merged_into = ? WHERE merged_into = ?', id, otherId),
    stmt(db, `UPDATE crm_people SET ${columns.map((key) => key + ' = ?').join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`,
      ...columns.map((key) => merged[key]), user.email, at, id),
    stmt(db, 'UPDATE crm_activities SET person_id = ? WHERE person_id = ?', id, otherId),
    stmt(db, 'UPDATE crm_deals SET person_id = ? WHERE person_id = ?', id, otherId),
    recLog(db, { kind: 'merge', subject: 'Merged ' + other.email + ' into this person', personId: id, user, at }),
    auditStaff(db, user, 'Merged two people in Contacts', id, at),
  ]);
  return json({ person: await recPersonRow(db, id) });
}

// Erases a person (owners only): their record, timeline, merged emails and website forms, the email drafts and queued emails
// to them, and the emails they sent to support. A hash of each email stops imports and the scraper feed adding them again.
// A customer account is deleted in Customers, which removes this too.
async function recErase(env, user, id) {
  const db = env.DB;
  const person = await recPersonRow(db, id);
  if (person.id !== id) fail(409, 'This person was merged into another record. Open that record instead.');
  if (person.candidateId && await stmt(db, 'SELECT 1 FROM candidates WHERE id = ?', person.candidateId).first()) {
    fail(409, 'This person has a customer account. Delete the account in Customers; the contact record goes with it.');
  }
  const losers = await all(stmt(db, 'SELECT id, email FROM crm_people WHERE merged_into = ?', id));
  const emails = [person.email, ...losers.map((row) => row.email)];
  const ids = JSON.stringify([id, ...losers.map((row) => row.id)]);
  const list = JSON.stringify(emails);
  const hashes = JSON.stringify(await Promise.all(emails.map(recHash)));
  const at = now();
  const theirs = '(SELECT value FROM json_each(?1))';
  await batch(db, [
    // Found by address and by their forms, so these go before the forms do (booking_mail goes with its enquiry).
    stmt(db, `DELETE FROM mail_drafts WHERE lower(to_email) IN ${theirs} OR lead_id IN (SELECT id FROM funnel_leads WHERE lower(email) IN ${theirs})`, list),
    stmt(db, `DELETE FROM crm_jobs WHERE lower(recipient) IN ${theirs} OR ref_id IN (SELECT id FROM public_enquiries WHERE lower(reply_email) IN ${theirs}
      UNION SELECT id FROM funnel_leads WHERE lower(email) IN ${theirs}
      UNION SELECT id FROM intro_calls WHERE candidate_id IS NULL AND lower(email) IN ${theirs})`, list),
    stmt(db, `DELETE FROM inbound_mail WHERE lower(from_address) IN ${theirs} OR enquiry_id IN (SELECT id FROM public_enquiries WHERE lower(reply_email) IN ${theirs})`, list),
    stmt(db, 'DELETE FROM crm_activities WHERE person_id IN (SELECT value FROM json_each(?))', ids),
    stmt(db, 'UPDATE crm_deals SET person_id = NULL WHERE person_id IN (SELECT value FROM json_each(?))', ids),
    stmt(db, 'DELETE FROM crm_people WHERE merged_into = ?', id),
    stmt(db, 'DELETE FROM crm_people WHERE id = ?', id),
    stmt(db, 'DELETE FROM intro_calls WHERE candidate_id IS NULL AND lower(email) IN (SELECT value FROM json_each(?))', list),
    stmt(db, 'DELETE FROM funnel_leads WHERE lower(email) IN (SELECT value FROM json_each(?))', list),
    stmt(db, 'DELETE FROM public_enquiries WHERE lower(reply_email) IN (SELECT value FROM json_each(?))', list),
    stmt(db, 'UPDATE staff_tasks SET contact_email = NULL WHERE lower(contact_email) IN (SELECT value FROM json_each(?))', list),
    stmt(db, `INSERT OR IGNORE INTO crm_suppressions (email_hash, reason, created_by, created_at) SELECT value, 'erased', ?, ? FROM json_each(?)`,
      user.email, at, hashes),
    auditStaff(db, user, 'Erased a person from Contacts', id, at),
  ]);
  return new Response(null, { status: 204 });
}

// ---------- Timeline entries staff add (notes, calls, emails, meetings, LinkedIn and social touches) ----------
async function recAddActivity(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 16384);
  const kind = recPick(data.kind, REC_LOG_KINDS, 'entry type');
  const subject = field(data.subject, 'Subject', 200);
  const body = field(data.body, 'Note', 4000);
  if (!subject && !body) fail(422, 'Write a subject or a note.');
  const direction = data.direction == null || data.direction === '' ? null : recPick(data.direction, ['in', 'out'], 'direction');
  let at = now();
  if (data.occurredAt) {
    const time = Date.parse(String(data.occurredAt));
    if (!Number.isFinite(time) || time > Date.now() + 86400000 || time < Date.now() - 5 * 366 * 86400000) fail(422, 'Choose a date in the last five years.');
    at = new Date(time).toISOString();
  }
  const personId = field(data.personId, 'Person', 80) || null;
  const companyId = field(data.companyId, 'Company', 80) || null;
  const dealId = field(data.dealId, 'Deal', 80) || null;
  if (!personId && !companyId && !dealId) fail(422, 'Choose a person, company or deal.');
  if (personId && !await stmt(db, 'SELECT 1 FROM crm_people WHERE id = ? AND merged_into IS NULL', personId).first()) fail(404, 'This person is no longer in Contacts.');
  if (companyId && !await stmt(db, 'SELECT 1 FROM crm_companies WHERE id = ? AND merged_into IS NULL', companyId).first()) fail(404, 'This company is no longer in Contacts.');
  if (dealId && !await stmt(db, 'SELECT 1 FROM crm_deals WHERE id = ?', dealId).first()) fail(404, 'This deal was removed.');
  const created = now();
  await batch(db, [
    stmt(db, `INSERT INTO crm_activities (id, kind, direction, subject, body, occurred_at, source, person_id, company_id, deal_id, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?)`, crypto.randomUUID(), kind, direction, subject, body, at, personId, companyId, dealId, user.email, created),
    stmt(db, 'UPDATE crm_people SET last_activity_at = MAX(COALESCE(last_activity_at, \'\'), ?) WHERE id = ?', at, personId),
  ]);
  return json({ saved: true }, 201);
}

async function recDeleteActivity(env, user, id) {
  const db = env.DB;
  const row = await stmt(db, 'SELECT kind, source, created_by AS createdBy FROM crm_activities WHERE id = ?', id).first();
  if (!row) fail(404, 'This entry was already removed.');
  if (!REC_LOG_KINDS.includes(row.kind) || row.source !== 'manual') fail(422, 'Only notes and logged contacts can be removed.');
  if (row.createdBy !== user.email && !user.isOwner) fail(403, 'Only the person who wrote this entry, or an owner, can remove it.');
  await batch(db, [stmt(db, 'DELETE FROM crm_activities WHERE id = ?', id), auditStaff(db, user, 'Removed a timeline entry in Contacts', id, now(), true)]);
  return new Response(null, { status: 204 });
}

// ---------- Companies ----------
const REC_COMPANY_FIELDS = `c.id, c.name, c.domain, c.website, c.linkedin_url AS linkedinUrl, c.kind, c.industry, c.size, c.city,
  c.owner_email AS owner, c.source, c.source_detail AS sourceDetail, c.created_at AS createdAt, c.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM crm_people p WHERE p.company_id = c.id AND p.merged_into IS NULL) AS people,
  (SELECT COUNT(*) FROM crm_deals d WHERE d.company_id = c.id AND d.stage NOT IN ('won', 'lost')) AS openDeals,
  (SELECT COALESCE(SUM(amount_cents), 0) FROM crm_deals d WHERE d.company_id = c.id AND d.stage NOT IN ('won', 'lost')) AS openCents`;

async function recCompanies(env, query) {
  const kind = query.get('kind') || '';
  if (kind && !REC_COMPANY_KINDS.includes(kind)) fail(422, 'Choose a valid company type.');
  const q = field(query.get('q'), 'Search', 120);
  const page = Math.min(Math.max(Number.parseInt(query.get('page') || '0', 10) || 0, 0), 400);
  const db = env.DB;
  const [rows, counts] = await Promise.all([
    all(stmt(db, `SELECT ${REC_COMPANY_FIELDS} FROM crm_companies c WHERE c.merged_into IS NULL AND (?1 = '' OR c.kind = ?1)
      AND (?2 IS NULL OR instr(${searchSql("c.name || ' ' || COALESCE(c.domain, '') || ' ' || COALESCE(c.city, '') || ' ' || COALESCE(c.industry, '')")}, ?2) > 0)
      ORDER BY lower(c.name), c.id LIMIT ?3 OFFSET ?4`, kind, searchText(q), REC_PAGE + 1, page * REC_PAGE)),
    all(stmt(db, 'SELECT kind, COUNT(*) AS total FROM crm_companies WHERE merged_into IS NULL GROUP BY kind')),
  ]);
  const count = { all: 0, ...Object.fromEntries(REC_COMPANY_KINDS.map((key) => [key, 0])) };
  for (const row of counts) { count[row.kind] = row.total; count.all += row.total; }
  return json({ companies: rows.slice(0, REC_PAGE), more: rows.length > REC_PAGE, page, counts: count });
}

async function recCompanyInput(env, data, current = null) {
  const has = (key) => current === null || Object.hasOwn(data, key);
  const out = {};
  if (has('name')) out.name = field(data.name, 'Company name', 160, true);
  if (has('website')) {
    const website = field(data.website, 'Website', 300);
    out.website = website ? httpsUrl(/^https?:\/\//i.test(website) ? website.replace(/^http:/i, 'https:') : 'https://' + website, 'Website') : null;
  }
  if (has('domain')) out.domain = recDomain(field(data.domain, 'Domain', 300), true) || (out.website ? recDomain(out.website) : null);
  if (has('linkedinUrl')) out.linkedin_url = recLinkedIn(field(data.linkedinUrl, 'LinkedIn', 300), true);
  if (has('kind')) out.kind = recPick(data.kind ?? 'employer', REC_COMPANY_KINDS, 'company type');
  if (has('industry')) out.industry = field(data.industry, 'Industry', 80) || null;
  if (has('size')) out.size = data.size ? recPick(data.size, REC_SIZES, 'company size') : null;
  if (has('city')) out.city = field(data.city, 'City', 80) || null;
  if (has('owner')) out.owner_email = await recOwner(env, data.owner);
  if (out.domain && await stmt(env.DB, 'SELECT 1 FROM crm_companies WHERE domain = ? AND id <> ?', out.domain, current?.id || '').first()) {
    fail(409, 'A company with this domain is already in Contacts.');
  }
  return out;
}

async function recCompanyRow(db, id) {
  const row = await stmt(db, `SELECT ${REC_COMPANY_FIELDS}, c.merged_into AS mergedInto FROM crm_companies c WHERE c.id = ?`, id).first();
  if (!row || row.mergedInto) fail(404, 'This company is no longer in Contacts.');
  return row;
}

async function recCreateCompany(request, env, user) {
  const db = env.DB;
  const input = await recCompanyInput(env, await readJson(request, 8192));
  const id = crypto.randomUUID();
  const at = now();
  const row = { domain: null, website: null, linkedin_url: null, kind: 'employer', industry: null, size: null, city: null, owner_email: null, ...input };
  const columns = Object.keys(row);
  await batch(db, [
    stmt(db, `INSERT INTO crm_companies (id, ${columns.join(', ')}, source, created_by, created_at, updated_by, updated_at)
      VALUES (?, ${columns.map(() => '?').join(', ')}, 'manual', ?, ?, ?, ?)`, id, ...columns.map((key) => row[key]), user.email, at, user.email, at),
    auditStaff(db, user, 'Added a company to Contacts', id, at),
  ]);
  return json({ id }, 201);
}

async function recUpdateCompany(request, env, user, id) {
  const db = env.DB;
  const data = await readJson(request, 8192);
  const current = await recCompanyRow(db, id);
  if (data.updatedAt !== current.updatedAt) fail(409, 'Someone else changed this company. It has been reloaded.');
  const input = await recCompanyInput(env, data, current);
  // Only what really changed is saved and named on the timeline (the form sends every box).
  const stored = { name: current.name, website: current.website, domain: current.domain, linkedin_url: current.linkedinUrl, kind: current.kind,
    industry: current.industry, size: current.size, city: current.city, owner_email: current.owner };
  const columns = Object.keys(input).filter((key) => (stored[key] ?? null) !== (input[key] ?? null));
  if (!columns.length) return json({ company: current });
  const at = now();
  const result = await batch(db, [
    stmt(db, `UPDATE crm_companies SET ${columns.map((key) => key + ' = ?').join(', ')}, updated_by = ?, updated_at = ? WHERE id = ? AND updated_at = ?`,
      ...columns.map((key) => input[key]), user.email, at, id, current.updatedAt),
    recLog(db, { kind: 'edit', subject: 'Edited', body: 'Changed ' + columns.map((key) => key.replace('_email', '').replace('_url', '').replace('_', ' ')).join(', '),
      companyId: id, user, at }),
    auditStaff(db, user, 'Changed a company in Contacts', id, at, true),
  ]);
  if (!result[0].meta?.changes) fail(409, 'Someone else changed this company. It has been reloaded.');
  return json({ company: await recCompanyRow(db, id) });
}

async function recCompany(env, id) {
  const db = env.DB;
  const company = await recCompanyRow(db, id);
  const today = todayInDublin();
  const [people, deals, activities] = await Promise.all([
    all(stmt(db, `${REC_PEOPLE} SELECT ${REC_PERSON_FIELDS} FROM people x LEFT JOIN crm_companies c ON c.id = x.company_id WHERE x.company_id = ?2
      ORDER BY lower(x.first_name || x.last_name || x.email) LIMIT 200`, today, id)),
    all(stmt(db, `SELECT id, name, stage, amount_cents AS amountCents, close_on AS closeOn FROM crm_deals WHERE company_id = ?
      ORDER BY stage IN ('won', 'lost'), updated_at DESC`, id)),
    all(stmt(db, `SELECT id, kind, direction, subject, body, occurred_at AS at, source, created_by AS createdBy FROM crm_activities
      WHERE company_id = ? ORDER BY occurred_at DESC LIMIT 100`, id)),
  ]);
  return json({ company, people: people.map(recPersonOut), deals, timeline: activities.map((row) => ({ ...row, type: row.kind })) });
}

async function recDeleteCompany(env, user, id) {
  const db = env.DB;
  const company = await recCompanyRow(db, id);
  if (company.people || await stmt(db, 'SELECT 1 FROM crm_deals WHERE company_id = ? LIMIT 1', id).first()) {
    fail(409, 'Move or remove this company\'s people and deals first.');
  }
  await batch(db, [stmt(db, 'DELETE FROM crm_companies WHERE id = ?', id), auditStaff(db, user, 'Removed a company from Contacts', id, now(), true)]);
  return new Response(null, { status: 204 });
}

// ---------- Deals ----------
const REC_DEAL_FIELDS = `d.id, d.name, d.stage, d.amount_cents AS amountCents, d.close_on AS closeOn, d.service, d.person_id AS personId,
  d.company_id AS companyId, d.owner_email AS owner, d.lost_reason AS lostReason, d.closed_at AS closedAt, d.created_by AS createdBy,
  d.created_at AS createdAt, d.updated_at AS updatedAt, p.email AS personEmail,
  CASE WHEN p.first_name || p.last_name = '' THEN p.email ELSE trim(p.first_name || ' ' || p.last_name) END AS personName, c.name AS companyName`;

async function recDeals(env, query) {
  const q = field(query.get('q'), 'Search', 120);
  const rows = await all(stmt(env.DB, `SELECT ${REC_DEAL_FIELDS} FROM crm_deals d LEFT JOIN crm_people p ON p.id = d.person_id
    LEFT JOIN crm_companies c ON c.id = d.company_id
    WHERE (d.stage NOT IN ('won', 'lost') OR d.closed_at >= ?1)
      AND (?2 IS NULL OR instr(${searchSql("d.name || ' ' || COALESCE(p.email, '') || ' ' || COALESCE(c.name, '')")}, ?2) > 0)
    ORDER BY COALESCE(d.close_on, '9999'), d.updated_at DESC LIMIT 400`, new Date(Date.now() - 180 * 86400000).toISOString(), searchText(q)));
  return json({ deals: rows });
}

// A comma counts only as a thousands mark (1,234.50). "349,50" is refused: read without its comma it was a deal of 34,950 euro.
function recCents(value) {
  if (value == null || value === '') return 0;
  const typed = String(value).replace(/[€\s]/g, '');
  const text = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(typed) ? typed.replaceAll(',', '') : typed;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) fail(422, 'Enter an amount in euro, for example 349 or 349.50.');
  const cents = Math.round(Number(text) * 100);
  if (cents > 100000000) fail(422, 'A deal can be at most 1,000,000 euro.');
  return cents;
}

async function recDealInput(env, data, current = null) {
  const has = (key) => current === null || Object.hasOwn(data, key);
  const db = env.DB;
  const out = {};
  if (has('name')) out.name = field(data.name, 'Deal name', 160, true);
  if (has('stage')) out.stage = recPick(data.stage ?? 'new', REC_DEAL_STAGES, 'deal stage');
  if (has('amount')) out.amount_cents = recCents(data.amount);
  if (has('closeOn')) {
    const day = field(data.closeOn, 'Close date', 10);
    if (day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day + 'T00:00:00Z')))) fail(422, 'Choose a valid close date.');
    out.close_on = day || null;
  }
  if (has('service')) out.service = data.service ? recPick(data.service, [...SERVICE_ACCESS.keys()], 'service') : null;
  if (has('personId')) {
    const personId = field(data.personId, 'Person', 80);
    if (personId && !await stmt(db, 'SELECT 1 FROM crm_people WHERE id = ? AND merged_into IS NULL', personId).first()) fail(422, 'Choose a person in Contacts.');
    out.person_id = personId || null;
  }
  if (has('companyId')) {
    const companyId = field(data.companyId, 'Company', 80);
    if (companyId && !await stmt(db, 'SELECT 1 FROM crm_companies WHERE id = ? AND merged_into IS NULL', companyId).first()) fail(422, 'Choose a company in Contacts.');
    out.company_id = companyId || null;
  }
  if (has('owner')) out.owner_email = await recOwner(env, data.owner);
  if (has('lostReason')) out.lost_reason = field(data.lostReason, 'Lost reason', 200);
  const stage = out.stage ?? current?.stage;
  if (out.stage && out.stage !== current?.stage) out.closed_at = ['won', 'lost'].includes(stage) ? now() : null;
  if (stage !== 'lost' && has('stage')) out.lost_reason = '';
  if (current === null && !out.person_id && !out.company_id) fail(422, 'Link the deal to a person or a company.');
  return out;
}

async function recDealRow(db, id) {
  const row = await stmt(db, `SELECT ${REC_DEAL_FIELDS} FROM crm_deals d LEFT JOIN crm_people p ON p.id = d.person_id
    LEFT JOIN crm_companies c ON c.id = d.company_id WHERE d.id = ?`, id).first();
  if (!row) fail(404, 'This deal was removed.');
  return row;
}

async function recCreateDeal(request, env, user) {
  const db = env.DB;
  const input = await recDealInput(env, await readJson(request, 8192));
  const id = crypto.randomUUID();
  const at = now();
  const row = { stage: 'new', amount_cents: 0, close_on: null, service: null, person_id: null, company_id: null, owner_email: null, lost_reason: '',
    closed_at: null, ...input };
  const columns = Object.keys(row);
  await batch(db, [
    stmt(db, `INSERT INTO crm_deals (id, ${columns.join(', ')}, created_by, created_at, updated_by, updated_at) VALUES (?, ${columns.map(() => '?').join(', ')}, ?, ?, ?, ?)`,
      id, ...columns.map((key) => row[key]), user.email, at, user.email, at),
    recLog(db, { kind: 'stage', subject: 'Deal opened: ' + row.name, personId: row.person_id, companyId: row.company_id, dealId: id, user, at }),
    auditStaff(db, user, 'Opened a deal in Contacts', id, at),
  ]);
  return json({ id }, 201);
}

async function recUpdateDeal(request, env, user, id) {
  const db = env.DB;
  const data = await readJson(request, 8192);
  const current = await recDealRow(db, id);
  if (data.updatedAt !== current.updatedAt) fail(409, 'Someone else changed this deal. It has been reloaded.');
  const input = await recDealInput(env, data, current);
  const columns = Object.keys(input);
  if (!columns.length) return json({ deal: current });
  const at = now();
  const moved = input.stage && input.stage !== current.stage;
  const result = await batch(db, [
    stmt(db, `UPDATE crm_deals SET ${columns.map((key) => key + ' = ?').join(', ')}, updated_by = ?, updated_at = ? WHERE id = ? AND updated_at = ?`,
      ...columns.map((key) => input[key]), user.email, at, id, current.updatedAt),
    recLog(db, { kind: moved ? 'stage' : 'edit', user, at, dealId: id, personId: input.person_id ?? current.personId, companyId: input.company_id ?? current.companyId,
      subject: moved ? 'Deal ' + (input.name || current.name) + ': ' + REC_DEAL_STAGE_LABELS[current.stage] + ' to ' + REC_DEAL_STAGE_LABELS[input.stage]
        : 'Deal edited: ' + (input.name || current.name),
      body: input.stage === 'lost' && input.lost_reason ? 'Lost because: ' + input.lost_reason : '' }),
    auditStaff(db, user, moved ? 'Moved a deal to ' + REC_DEAL_STAGE_LABELS[input.stage] : 'Changed a deal', id, at, true),
  ]);
  if (!result[0].meta?.changes) fail(409, 'Someone else changed this deal. It has been reloaded.');
  return json({ deal: await recDealRow(db, id) });
}

async function recDeleteDeal(env, user, id) {
  const db = env.DB;
  await recDealRow(db, id);
  await batch(db, [stmt(db, 'DELETE FROM crm_deals WHERE id = ?', id), auditStaff(db, user, 'Removed a deal from Contacts', id, now(), true)]);
  return new Response(null, { status: 204 });
}

// ---------- Saved lists (team-wide filters) ----------
function recListFilter(value) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const query = new URLSearchParams();
  for (const key of ['segment', 'stage', 'source', 'sort', 'q', 'owner', 'tag', 'company']) {
    if (typeof input[key] === 'string' && input[key]) query.set(key, input[key]);
  }
  for (const key of ['review', 'dnc']) if (input[key] === true || input[key] === '1') query.set(key, '1');
  const clean = recPeopleFilter(query);
  return Object.fromEntries(Object.entries(clean).filter(([key, item]) => item && !(key === 'sort' && item === 'recent')));
}

async function recLists(env) {
  const rows = await all(stmt(env.DB, 'SELECT id, name, object, filter, created_by AS createdBy, updated_at AS updatedAt FROM crm_lists ORDER BY lower(name)'));
  return json({ lists: rows.map((row) => ({ ...row, filter: JSON.parse(row.filter) })) });
}

async function recSaveList(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 4096);
  const name = field(data.name, 'List name', 60, true);
  const filter = recListFilter(data.filter);
  if (!Object.keys(filter).length) fail(422, 'Choose at least one filter before saving a list.');
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO crm_lists (id, name, object, filter, created_by, created_at, updated_at) VALUES (?, ?, 'people', ?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET filter = excluded.filter, updated_at = excluded.updated_at`, crypto.randomUUID(), name, JSON.stringify(filter), user.email, at, at),
    auditStaff(db, user, 'Saved a Contacts list', name, at),
  ]);
  return recLists(env);
}

async function recDeleteList(env, user, id) {
  const db = env.DB;
  await batch(db, [stmt(db, 'DELETE FROM crm_lists WHERE id = ?', id), auditStaff(db, user, 'Removed a Contacts list', id, now(), true)]);
  return recLists(env);
}

// ---------- Imports and the scraper feed ----------
// One row of an import or feed, cleaned. Returns null with a reason when the row cannot be used.
function recImportRow(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problem: 'Not a row' };
  const email = cleanEmail(recLoose(raw.email, 254));
  if (!email) return { problem: 'No valid email' };
  let first = recLoose(raw.firstName, 80);
  let last = recLoose(raw.lastName, 80);
  if (!first && !last && raw.name) ({ first, last } = recSplitName(raw.name));
  const website = recLoose(raw.website, 300);
  const domain = recDomain(raw.domain) || recDomain(website) || null;
  const status = REC_EMAIL_STATUS.includes(raw.emailStatus) ? raw.emailStatus : 'unknown';
  const confidence = Number.isInteger(raw.confidence) && raw.confidence >= 0 && raw.confidence <= 100 ? raw.confidence : null;
  const phone = recPhone(raw.phone);
  return { email, first, last, phone, phoneDropped: Boolean(!phone && recLoose(raw.phone, 40)), jobTitle: recLoose(raw.jobTitle, 120) || null, company: recLoose(raw.company, 160) || null,
    domain, linkedin: recLinkedIn(raw.linkedinUrl), city: recLoose(raw.city, 80) || null, tags: JSON.stringify(recTagList(raw.tags)), emailStatus: status, confidence };
}

// Adds people from an import or the feed. New emails become people in the chosen segment; known people only get blank
// fields filled. Companies are matched by domain, then by name, and created when missing. A phone that cannot be used never
// leaves the person out: phonesDropped counts them and phoneProblems says which rows.
async function recUpsert(env, { rows, importId, source, sourceDetail, kind, stage, consent, consentNote, actor }) {
  const db = env.DB;
  const at = now();
  const problems = [];
  const phoneProblems = [];
  const clean = new Map();
  rows.forEach((raw, index) => {
    const { phoneDropped, ...row } = recImportRow(raw);
    if (row.problem) problems.push({ row: index + 1, reason: row.problem });
    else if (clean.has(row.email)) problems.push({ row: index + 1, reason: 'Repeated email' });
    else {
      clean.set(row.email, { ...row, id: crypto.randomUUID(), hash: '' });
      if (phoneDropped) phoneProblems.push({ row: index + 1, reason: 'Phone not saved: ' + recLoose(raw.phone, 40) });
    }
  });
  for (const row of clean.values()) row.hash = await recHash(row.email);
  const list = [...clean.values()];
  const [suppressed, existing] = list.length ? await Promise.all([
    all(stmt(db, 'SELECT email_hash AS hash FROM crm_suppressions WHERE email_hash IN (SELECT json_extract(value, \'$.hash\') FROM json_each(?))', JSON.stringify(list))),
    all(stmt(db, 'SELECT email, COALESCE(merged_into, id) AS target FROM crm_people WHERE email IN (SELECT json_extract(value, \'$.email\') FROM json_each(?))',
      JSON.stringify(list))),
  ]) : [[], []];
  const blocked = new Set(suppressed.map((row) => row.hash));
  const known = new Map(existing.map((row) => [row.email, row.target]));
  const fresh = [];
  const update = [];
  for (const row of list) {
    if (blocked.has(row.hash)) problems.push({ row: rows.findIndex((raw) => cleanEmail(recLoose(raw?.email, 254)) === row.email) + 1, reason: 'Erased earlier; left out' });
    else if (known.has(row.email)) update.push({ ...row, target: known.get(row.email) });
    else fresh.push(row);
  }
  const companyKind = kind === 'employer' ? 'employer' : kind === 'partner' ? 'partner' : 'other';
  const companies = new Map();
  for (const row of [...fresh, ...update]) {
    if (!row.company && !row.domain) continue;
    const key = row.domain || row.company.toLowerCase();
    if (!companies.has(key)) companies.set(key, { id: crypto.randomUUID(), name: row.company || row.domain, domain: row.domain });
  }
  // Two lookups, not one with OR: each uses its own index, so a row never reads through every company.
  const byDomain = `SELECT c.id FROM crm_companies c WHERE c.domain = json_extract(j.value, '$.domain') AND c.merged_into IS NULL`;
  const byName = (key) => `SELECT c.id FROM crm_companies c WHERE c.merged_into IS NULL AND c.name = json_extract(j.value, '$.${key}') COLLATE NOCASE`;
  const company = `COALESCE((${byDomain}), (${byName('company')} ORDER BY c.domain IS json_extract(j.value, '$.domain') DESC LIMIT 1))`;
  const statements = [];
  if (companies.size) {
    statements.push(stmt(db, `INSERT OR IGNORE INTO crm_companies (id, name, domain, website, kind, source, source_detail, import_id, created_by, created_at, updated_by, updated_at)
      SELECT json_extract(j.value, '$.id'), json_extract(j.value, '$.name'), json_extract(j.value, '$.domain'),
        CASE WHEN json_extract(j.value, '$.domain') IS NOT NULL THEN 'https://' || json_extract(j.value, '$.domain') || '/' END, ?2, ?3, ?4, ?5, ?6, ?7, ?6, ?7
      FROM json_each(?1) j WHERE NOT EXISTS (${byDomain}) AND NOT EXISTS (${byName('name')})`,
    JSON.stringify([...companies.values()]), companyKind, source, sourceDetail, importId, actor, at));
  }
  let insertAt = -1;
  if (fresh.length) {
    insertAt = statements.length;
    statements.push(stmt(db, `INSERT OR IGNORE INTO crm_people (id, email, first_name, last_name, phone, job_title, company_id, linkedin_url, city, kind, lifecycle,
        source, source_detail, consent, consent_at, consent_note, email_status, confidence, tags, candidate_id, import_id, created_by, created_at, updated_by, updated_at)
      SELECT json_extract(j.value, '$.id'), json_extract(j.value, '$.email'), json_extract(j.value, '$.first'), json_extract(j.value, '$.last'),
        json_extract(j.value, '$.phone'), json_extract(j.value, '$.jobTitle'), ${company}, json_extract(j.value, '$.linkedin'), json_extract(j.value, '$.city'),
        ?2, ?3, ?4, ?5, ?6, CASE WHEN ?6 = 'none' THEN NULL ELSE ?10 END, ?7, json_extract(j.value, '$.emailStatus'), json_extract(j.value, '$.confidence'),
        json_extract(j.value, '$.tags'), (SELECT c.id FROM candidates c WHERE c.email = json_extract(j.value, '$.email') COLLATE NOCASE LIMIT 1), ?8, ?9, ?10, ?9, ?10
      FROM json_each(?1) j`, JSON.stringify(fresh), kind, stage, source, sourceDetail, consent, consentNote, importId, actor, at));
  }
  if (update.length) {
    statements.push(stmt(db, `UPDATE crm_people AS p SET
        first_name = CASE WHEN p.first_name = '' AND p.last_name = '' THEN r.first ELSE p.first_name END,
        last_name = CASE WHEN p.first_name = '' AND p.last_name = '' THEN r.last ELSE p.last_name END,
        phone = COALESCE(p.phone, r.phone), job_title = COALESCE(p.job_title, r.jobTitle), company_id = COALESCE(p.company_id, r.companyId),
        linkedin_url = COALESCE(p.linkedin_url, r.linkedin), city = COALESCE(p.city, r.city),
        email_status = CASE WHEN p.email_status = 'unknown' THEN r.emailStatus ELSE p.email_status END, confidence = COALESCE(p.confidence, r.confidence),
        latest_source = ?2, latest_source_at = ?3
      FROM (SELECT json_extract(j.value, '$.target') AS target, json_extract(j.value, '$.first') AS first, json_extract(j.value, '$.last') AS last,
          json_extract(j.value, '$.phone') AS phone, json_extract(j.value, '$.jobTitle') AS jobTitle, ${company} AS companyId,
          json_extract(j.value, '$.linkedin') AS linkedin, json_extract(j.value, '$.city') AS city, json_extract(j.value, '$.emailStatus') AS emailStatus,
          json_extract(j.value, '$.confidence') AS confidence FROM json_each(?1) j) AS r
      WHERE p.id = r.target`, JSON.stringify(update), source, at));
  }
  if (fresh.length) statements.push(recFlagDuplicates(db, 'import_id = ?1', importId));
  // rows_added counts what is there, so a repeated part never counts a person twice.
  statements.push(stmt(db, `UPDATE crm_imports SET rows_total = rows_total + ?, rows_updated = rows_updated + ?, rows_skipped = rows_skipped + ?,
    rows_added = (SELECT COUNT(*) FROM crm_people WHERE import_id = ?) WHERE id = ?`, rows.length, update.length, problems.length, importId, importId));
  const results = await batch(db, statements);
  const added = insertAt >= 0 ? results[insertAt]?.meta?.changes ?? 0 : 0;
  return { added, updated: update.length, skipped: problems.length + (fresh.length - added), problems: problems.slice(0, 25),
    phonesDropped: phoneProblems.length, phoneProblems: phoneProblems.slice(0, 25) };
}

async function recImports(env) {
  const rows = await all(stmt(env.DB, `SELECT i.id, i.object, i.source, i.source_detail AS sourceDetail, i.file_name AS fileName, i.rows_total AS total,
    i.rows_added AS added, i.rows_updated AS updated, i.rows_skipped AS skipped, i.created_by AS createdBy, i.created_at AS createdAt,
    i.undone_by AS undoneBy, i.undone_at AS undoneAt, (SELECT COUNT(*) FROM crm_people p WHERE p.import_id = i.id AND p.merged_into IS NULL) AS stillThere
    FROM crm_imports i ORDER BY i.created_at DESC LIMIT 60`));
  return json({ imports: rows, feed: recFeedOn(env) });
}

// POST /api/staff/crm/imports: a CSV the browser has read and mapped, in parts of at most 500 rows. The first part opens
// the import; the next parts name its id. One import holds at most REC_IMPORT_MAX rows.
async function recImport(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 1024 * 1024);
  const rows = Array.isArray(data.rows) ? data.rows : [];
  if (!rows.length || rows.length > REC_IMPORT_ROWS) fail(422, 'Send between 1 and ' + REC_IMPORT_ROWS + ' rows at a time.');
  const kind = recPick(data.kind ?? 'graduate', REC_KINDS, 'type');
  const stage = recPick(data.stage ?? 'prospect', REC_STAGES, 'stage');
  const consent = recPick(data.consent ?? 'none', ['none', 'opt_in', 'legitimate_interest'], 'consent');
  const consentNote = field(data.consentNote, 'Consent note', 200);
  if (consent === 'opt_in' && !consentNote) fail(422, 'Say where these people agreed to marketing emails.');
  const sourceDetail = field(data.sourceDetail, 'Where the list came from', 120);
  let importId = field(data.importId, 'Import', 80);
  const at = now();
  if (importId) {
    const open = await stmt(db, 'SELECT undone_at AS undoneAt, rows_total AS total FROM crm_imports WHERE id = ?', importId).first();
    if (!open || open.undoneAt) fail(409, 'This import was undone. Start it again.');
    if (open.total + rows.length > REC_IMPORT_MAX) fail(422, 'Import at most 5,000 people at a time.');
  } else {
    importId = crypto.randomUUID();
    await batch(db, [
      stmt(db, `INSERT INTO crm_imports (id, object, source, source_detail, file_name, created_by, created_at) VALUES (?, 'people', 'import', ?, ?, ?, ?)`,
        importId, sourceDetail, field(data.fileName, 'File name', 200), user.email, at),
      auditStaff(db, user, 'Imported people into Contacts', importId, at),
    ]);
  }
  const result = await recUpsert(env, { rows, importId, source: 'import', sourceDetail, kind, stage, consent, consentNote, actor: user.email });
  return json({ importId, ...result });
}

// Undo removes the people and companies an import added, except anyone the team has worked on since (a note, an edit,
// a deal or a merge), anyone who came back through the website, and customers. Blank fields it filled stay filled.
async function recUndoImport(env, user, id) {
  const db = env.DB;
  const row = await stmt(db, 'SELECT undone_at AS undoneAt FROM crm_imports WHERE id = ?', id).first();
  if (!row) fail(404, 'This import was not found.');
  if (row.undoneAt) fail(409, 'This import was already undone.');
  const at = now();
  const result = await batch(db, [
    stmt(db, `DELETE FROM crm_people WHERE import_id = ?1 AND source IN ('import', 'scraper') AND candidate_id IS NULL AND merged_into IS NULL
      AND (latest_source IS NULL OR latest_source IN ('import', 'scraper'))
      AND NOT EXISTS (SELECT 1 FROM crm_activities a WHERE a.person_id = crm_people.id)
      AND NOT EXISTS (SELECT 1 FROM crm_deals d WHERE d.person_id = crm_people.id)
      AND NOT EXISTS (SELECT 1 FROM crm_people m WHERE m.merged_into = crm_people.id)`, id),
    stmt(db, `DELETE FROM crm_companies WHERE import_id = ?1 AND NOT EXISTS (SELECT 1 FROM crm_people p WHERE p.company_id = crm_companies.id)
      AND NOT EXISTS (SELECT 1 FROM crm_deals d WHERE d.company_id = crm_companies.id)
      AND NOT EXISTS (SELECT 1 FROM crm_activities a WHERE a.company_id = crm_companies.id)`, id),
    stmt(db, 'UPDATE crm_imports SET undone_by = ?, undone_at = ? WHERE id = ?', user.email, at, id),
    auditStaff(db, user, 'Undid an import in Contacts', id, at),
  ]);
  const kept = (await stmt(db, 'SELECT COUNT(*) AS total FROM crm_people WHERE import_id = ? AND merged_into IS NULL', id).first()).total;
  return json({ removed: result[0].meta?.changes ?? 0, companies: result[1].meta?.changes ?? 0, kept });
}

// The scraper feed: POST /api/feed/people with "Authorization: Bearer <GRADHARBOUR_FEED_KEY>" (32+ characters; off without
// it). Each call is one batch of at most 200 people, added as prospects with no marketing consent, and can be undone.
function recFeedOn(env) {
  return typeof env.GRADHARBOUR_FEED_KEY === 'string' && env.GRADHARBOUR_FEED_KEY.length >= 32;
}

async function recFeedRoute(request, env, url) {
  if (!recFeedOn(env)) fail(404, 'The contacts feed is not connected.');
  if (request.method !== 'POST') fail(405, 'Use POST.');
  if (!await crmSameSecret(request.headers.get('Authorization') ?? '', 'Bearer ' + env.GRADHARBOUR_FEED_KEY)) fail(401, 'Feed authorisation is required.');
  if (url.pathname !== '/api/feed/people') fail(404, 'This page was not found.');
  const data = await readJson(request, 512 * 1024);
  const rows = Array.isArray(data.people) ? data.people : [];
  if (!rows.length || rows.length > REC_FEED_ROWS) fail(422, 'Send between 1 and ' + REC_FEED_ROWS + ' people at a time.');
  const kind = recPick(data.kind ?? 'employer', REC_KINDS, 'type');
  const sourceDetail = field(data.source, 'Source', 120) || 'Scraper feed';
  const db = env.DB;
  const importId = crypto.randomUUID();
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO crm_imports (id, object, source, source_detail, file_name, created_by, created_at) VALUES (?, 'people', 'scraper', ?, '', 'feed', ?)`,
      importId, sourceDetail, at),
    trackActivity(db, 'system', { id: 'feed', email: 'feed' }, 'Contacts feed sent people', importId, at),
  ]);
  const result = await recUpsert(env, { rows, importId, source: 'scraper', sourceDetail, kind, stage: 'prospect', consent: 'none', consentNote: '', actor: 'feed' });
  return json({ importId, ...result });
}

// ---------- Export (one sheet each, added to the CRM workbook and the Google Sheet) ----------
async function recExportSheets(db, { start = null, end = null } = {}) {
  const range = [start, start, end, end];
  const today = todayInDublin();
  const [people, companies, deals] = await Promise.all([
    all(stmt(db, `${REC_PEOPLE} SELECT ${REC_PERSON_FIELDS} FROM people x LEFT JOIN crm_companies c ON c.id = x.company_id
      WHERE (?2 IS NULL OR x.created_at >= ?3) AND (?4 IS NULL OR x.created_at < ?5) ORDER BY x.created_at, x.id`, today, ...range)),
    all(stmt(db, `SELECT ${REC_COMPANY_FIELDS} FROM crm_companies c WHERE c.merged_into IS NULL AND (? IS NULL OR c.created_at >= ?)
      AND (? IS NULL OR c.created_at < ?) ORDER BY c.created_at, c.id`, ...range)),
    all(stmt(db, `SELECT ${REC_DEAL_FIELDS} FROM crm_deals d LEFT JOIN crm_people p ON p.id = d.person_id LEFT JOIN crm_companies c ON c.id = d.company_id
      WHERE (? IS NULL OR d.created_at >= ?) AND (? IS NULL OR d.created_at < ?) ORDER BY d.created_at, d.id`, ...range)),
  ]);
  const segments = { customers: 'Customers', past: 'Past customers', leads: 'Leads', prospects: 'Prospects', employers: 'Employers and partners', other: 'Other' };
  return [
    { name: 'People', columns: crmColumns([['Added', 'datetime'], ['Email'], ['First name'], ['Last name'], ['Segment'], ['Stage'], ['Type'],
      ['Lead status'], ['Company'], ['Job title'], ['Phone'], ['City'], ['LinkedIn'], ['Owner'], ['Source'], ['Source details'], ['Marketing consent'],
      ['Do not contact'], ['Email status'], ['Tags'], ['Last activity', 'datetime'], ['Reference']]),
    rows: people.map(recPersonOut).map((row) => [row.createdAt, row.email, row.firstName, row.lastName, segments[row.segment], row.stageLabel, row.kind,
      row.leadStatus.replace('_', ' '), row.companyName, row.jobTitle, row.phone, row.city, row.linkedinUrl, row.owner, row.source, row.sourceDetail,
      row.consent.replace('_', ' '), row.dnc ? 'Yes' : 'No', row.emailStatus, row.tags.join(', '), row.lastActivityAt, row.id].map(crmCell)) },
    { name: 'Companies', columns: crmColumns([['Added', 'datetime'], ['Name'], ['Domain'], ['Type'], ['Industry'], ['Size'], ['City'],
      ['LinkedIn'], ['People', 'number'], ['Open deals', 'number'], ['Open value (EUR)', 'number'], ['Owner'], ['Source'], ['Reference']]),
    rows: companies.map((row) => [row.createdAt, row.name, row.domain, row.kind, row.industry, row.size, row.city, row.linkedinUrl, row.people,
      row.openDeals, row.openCents / 100, row.owner, row.source, row.id].map(crmCell)) },
    { name: 'Deals', columns: crmColumns([['Opened', 'datetime'], ['Deal'], ['Stage'], ['Amount (EUR)', 'number'], ['Close date', 'date'],
      ['Service'], ['Person'], ['Person email'], ['Company'], ['Owner'], ['Closed', 'datetime'], ['Lost reason'], ['Reference']]),
    rows: deals.map((row) => [row.createdAt, row.name, row.stage, row.amountCents / 100, row.closeOn, SERVICE_ACCESS.get(row.service) || row.service,
      row.personName, row.personEmail, row.companyName, row.owner, row.closedAt, row.lostReason, row.id].map(crmCell)) },
  ];
}

// What the screens need once: the team for owners, services for deals, and whether the feed is connected.
async function recMeta(env) {
  return json({ team: await crmTeam(env), services: serviceAccessList(), feed: recFeedOn(env),
    stages: REC_STAGES, kinds: REC_KINDS, companyKinds: REC_COMPANY_KINDS, sizes: REC_SIZES, dealStages: REC_DEAL_STAGES });
}

// ---------- Routes (/api/staff/crm/...; the role check is in worker.mjs, see staffNeed) ----------
async function recRoute(request, env, url, user) {
  const { pathname, searchParams } = url;
  const method = request.method;
  const id = (pattern) => {
    const match = pathname.match(pattern);
    return match ? decodePath(match[1]) : null;
  };
  if (pathname === '/api/staff/crm/meta' && method === 'GET') return recMeta(env);
  if (pathname === '/api/staff/crm/people') {
    if (method === 'GET') return recPeople(env, searchParams);
    if (method === 'POST') return recCreatePerson(request, env, user);
    fail(405, 'Use GET or POST.');
  }
  if (pathname === '/api/staff/crm/people/bulk' && method === 'POST') return recBulk(request, env, user);
  let key = id(/^\/api\/staff\/crm\/people\/([^/]+)$/);
  if (key) {
    if (method === 'GET') return recPerson(env, user, key);
    if (method === 'PATCH') return recUpdatePerson(request, env, user, key);
    if (method === 'DELETE') return recErase(env, user, key);
    fail(405, 'Use GET, PATCH or DELETE.');
  }
  if ((key = id(/^\/api\/staff\/crm\/people\/([^/]+)\/duplicates$/)) && method === 'GET') return recDuplicates(env, key);
  if ((key = id(/^\/api\/staff\/crm\/people\/([^/]+)\/merge$/)) && method === 'POST') return recMerge(request, env, user, key);
  if (pathname === '/api/staff/crm/activities' && method === 'POST') return recAddActivity(request, env, user);
  if ((key = id(/^\/api\/staff\/crm\/activities\/([^/]+)$/)) && method === 'DELETE') return recDeleteActivity(env, user, key);
  if (pathname === '/api/staff/crm/companies') {
    if (method === 'GET') return recCompanies(env, searchParams);
    if (method === 'POST') return recCreateCompany(request, env, user);
    fail(405, 'Use GET or POST.');
  }
  if ((key = id(/^\/api\/staff\/crm\/companies\/([^/]+)$/))) {
    if (method === 'GET') return recCompany(env, key);
    if (method === 'PATCH') return recUpdateCompany(request, env, user, key);
    if (method === 'DELETE') return recDeleteCompany(env, user, key);
    fail(405, 'Use GET, PATCH or DELETE.');
  }
  if (pathname === '/api/staff/crm/deals') {
    if (method === 'GET') return recDeals(env, searchParams);
    if (method === 'POST') return recCreateDeal(request, env, user);
    fail(405, 'Use GET or POST.');
  }
  if ((key = id(/^\/api\/staff\/crm\/deals\/([^/]+)$/))) {
    if (method === 'PATCH') return recUpdateDeal(request, env, user, key);
    if (method === 'DELETE') return recDeleteDeal(env, user, key);
    fail(405, 'Use PATCH or DELETE.');
  }
  if (pathname === '/api/staff/crm/lists') {
    if (method === 'GET') return recLists(env);
    if (method === 'POST') return recSaveList(request, env, user);
    fail(405, 'Use GET or POST.');
  }
  if ((key = id(/^\/api\/staff\/crm\/lists\/([^/]+)$/)) && method === 'DELETE') return recDeleteList(env, user, key);
  if (pathname === '/api/staff/crm/imports') {
    if (method === 'GET') return recImports(env);
    if (method === 'POST') return recImport(request, env, user);
    fail(405, 'Use GET or POST.');
  }
  if ((key = id(/^\/api\/staff\/crm\/imports\/([^/]+)\/undo$/)) && method === 'POST') return recUndoImport(env, user, key);
  return null;
}
