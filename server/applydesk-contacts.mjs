// Hiring contacts for the team (job engine v2, spec section 6, master plan Contract 3; Deepak's decisions of 17 Dec 2026).
// The DSM Ops Console finds HR, talent and hiring-manager work addresses (Scrape Studio contact finder, Enrow and Findymail
// checks) and copies them here one way. The team sees the contacts of each employer it has sent a role to. The emails to them are
// written and handed out by outreach.mjs: in a round that a person has looked at and started, from the customer's own job mailbox, or
// by hand. This file sends nothing.
// Irish ePrivacy (S.I. 336/2011) and GDPR rules kept here:
//   - work addresses only: an address at the company's own domain; personal webmail (Gmail, Outlook, Hotmail, Yahoo, iCloud
//     and the rest of HC_WEBMAIL) is refused, and so is a one-person firm;
//   - a do-not-contact list kept forever (hiring_contact_optouts): an address on it is never stored again and never drafted;
//     an opt-out made on either side is honoured on both (the Ops Console marks it do-not-contact; GET .../optouts returns ours);
//   - a whole company can be on that list too: a row '*@its-site', which the Ops Console does not get.
// hiring_contact_sends holds the emails the team sent by hand before December 2026. Nothing new is written there.
// Routes:
//   POST /api/agent/contacts                  an agent: { contacts: [contract record] } -> { results: [{ email, state, reason? }], counts }
//   GET  /api/agent/contacts/optouts?since=   an agent -> { optouts: [{ email, opted_out_at, source }], next }
//   GET  /api/staff/hiring-contacts           'ops' -> { roles: [{ ...role, contacts: [{ ...contact, sent, lastSent, missing }] }], counts }
//   POST /api/staff/hiring-contacts/do-not-contact   'ops' { contactId } or { email }, reason?, company? -> { optedOut: true }
// Contract record: { email, full_name, title, company, company_domain, kind: hr|talent|hiring-manager|inbox|other,
//   verification: printed|vendor|pattern|unknown, source, do_not_contact, opted_out_at, company_size?, country?, source_url?, source_on?, ask? }. Country and source say where the address is from: without them nobody writes to it. ask is the number of the team's wish that found it. A record with
//   do_not_contact true or an opted_out_at is never stored: it puts the address on the do-not-contact list and removes any copy.

const HC_KINDS = { hr: 'HR', talent: 'Talent', 'hiring-manager': 'Hiring manager', inbox: 'Hiring inbox', other: 'Other' };
// Verification shown as words, strongest first.
const HC_VERIFICATION = { printed: 'Printed on their site', vendor: 'Vendor verified', pattern: 'Pattern guess', unknown: 'Unknown' };
const HC_BATCH_MAX = 200;
const HC_ROLE_LIMIT = 200;
const HC_OPTOUT_PAGE = 500;

// Personal webmail: never a work address. Provider families are matched in any country (gmail.*, hotmail.*, outlook.*, yahoo.* ...),
// plus a list of single domains, Irish and UK home broadband mail among them. Employers whose staff use their own brand's domain
// (eir.ie, sky.uk, vodafone.com) are not on it.
const HC_WEBMAIL_FAMILY = /^(?:g(?:oogle)?mail|hotmail|outlook|live|msn|yahoo|ymail|rocketmail|icloud|aol|gmx|protonmail|proton|yandex|zohomail|tutanota|mail)\.(?:[a-z]{2,6})(?:\.[a-z]{2})?$/;
const HC_WEBMAIL = new Set(['me.com', 'mac.com', 'pm.me', 'aim.com', 'email.com', 'inbox.com', 'hey.com', 'fastmail.com', 'fastmail.fm', 'hushmail.com',
  'rediffmail.com', 'qq.com', '163.com', '126.com', 'web.de', 't-online.de', 'libero.it', 'laposte.net', 'wanadoo.fr', 'free.fr', 'orange.fr',
  'btinternet.com', 'sky.com', 'talktalk.net', 'ntlworld.com', 'virginmedia.com', 'blueyonder.co.uk', 'eircom.net', 'iol.ie', 'upcmail.ie', 'indigo.ie',
  'vodafone.ie', 'posteo.de', 'posteo.net', 'seznam.cz', 'naver.com', 'daum.net', 'hanmail.net', 'tuta.io', 'tuta.com', 'zoho.com', 'mailbox.org',
  'runbox.com', 'yahoo.co.jp', 'live.co.uk', 'hotmail.co.uk', 'outlook.co.uk', 'icloud.ie', 'duck.com', 'skiff.com']);
function hcWebmail(domain) {
  const host = String(domain || '').toLowerCase().replace(/\.$/, '');
  return HC_WEBMAIL_FAMILY.test(host) || HC_WEBMAIL.has(host);
}

// The registrable part of a host: the last two labels, or three under a two-level suffix (co.uk, com.au, gov.ie ...).
const HC_SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ltd', 'plc', 'nhs', 'sch']);
function hcSite(host) {
  const labels = String(host || '').toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (labels.length < 2) return '';
  const two = labels.slice(-2);
  if (labels.length >= 3 && two[1].length === 2 && HC_SECOND_LEVEL.has(two[0])) return labels.slice(-3).join('.');
  return two.join('.');
}

// A company domain as the contract sends it: bare host, no scheme, path or www.
function hcDomain(value) {
  let text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!text) return '';
  if (/^https?:\/\//.test(text)) {
    try { text = new URL(text).hostname; } catch { return ''; }
  }
  text = text.replace(/^www\./, '').replace(/\.$/, '');
  return /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(text) ? text : '';
}

// Hiring systems and job boards: a role on one of these tells nothing about the employer's own domain.
const HC_JOB_HOSTS = ['greenhouse.io', 'lever.co', 'workable.com', 'myworkdayjobs.com', 'myworkdaysite.com', 'workday.com', 'personio.de', 'personio.com',
  'ashbyhq.com', 'smartrecruiters.com', 'teamtailor.com', 'recruitee.com', 'bamboohr.com', 'jobvite.com', 'icims.com', 'successfactors.com',
  'successfactors.eu', 'taleo.net', 'oraclecloud.com', 'breezy.hr', 'pinpointhq.com', 'rippling.com', 'applytojob.com', 'jazzhr.com', 'hibob.com',
  'dover.com', 'wellfound.com', 'otta.com', 'welcometothejungle.com', 'linkedin.com', 'indeed.com', 'indeed.ie', 'glassdoor.com', 'glassdoor.ie',
  'irishjobs.ie', 'jobs.ie', 'publicjobs.ie', 'gradireland.com', 'monster.ie', 'recruiterflow.com', 'join.com', 'homerun.co', 'jobs.lever.co',
  'eightfold.ai', 'phenompeople.com', 'avature.net', 'cornerstoneondemand.com', 'csod.com', 'adp.com', 'paylocity.com', 'ukg.com', 'jobylon.com',
  'occupop.com', 'hirehive.com', 'zohorecruit.com', 'zohorecruit.eu', 'freshteam.com', 'comeet.com', 'gem.com', 'trakstar.com', 'dublinstartupmap.ie'];
const HC_JOB_HOST = new RegExp('(?:^|\\.)(?:' + HC_JOB_HOSTS.map((host) => host.replace(/\./g, '\\.')).join('|') + ')$');

// The employer's domain from a role's link: the link's own site unless it is a hiring system or job board.
function hcRoleDomain(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return ''; }
  if (!host || HC_JOB_HOST.test(host) || hcWebmail(host)) return '';
  return hcSite(host);
}

// A company name for matching: lower case, no punctuation, no legal ending. "Acme Ltd." and "ACME Limited" are the same.
function hcCompanyKey(name) {
  let text = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ');
  for (let i = 0; i < 3; i++) text = text.trim().replace(/\s+(?:ltd|limited|inc|incorporated|plc|dac|uc|llc|llp|gmbh|bv|sa|teoranta|teo|co|company|corp|corporation|group|holdings)$/, '');
  return text.replace(/\s+/g, ' ').trim();
}

// The job function of a role or a hiring manager's title, so a sales role is matched with the sales manager. Order matters.
const HC_FUNCTIONS = [
  ['people', /\b(?:hr|human resources|people (?:partner|operations|ops|team|lead|director|manager)|talent|recruit\w*|chief people)\b/i],
  ['customer', /\b(?:customer success|customer support|customer service|customer experience|client services|support (?:engineer|specialist|agent)|cx)\b/i],
  ['sales', /\b(?:sales|account executive|business development|bdr|sdr|account manager|revenue|commercial|partnerships?)\b/i],
  ['marketing', /\b(?:marketing|growth|brand|content|seo|communications|demand gen\w*|social media|pr)\b/i],
  ['finance', /\b(?:finance|financial|accounting|accountant|cfo|payroll|controller|audit\w*|tax|treasury)\b/i],
  ['data', /\b(?:data|analytics|analyst|machine learning|ml|ai|scientist|bi)\b/i],
  ['design', /\b(?:design\w*|ux|ui)\b/i],
  ['product', /\b(?:product)\b/i],
  ['engineering', /\b(?:engineer\w*|developer|software|devops|sre|platform|cto|architect|qa|test\w*|technical|technology|it)\b/i],
  ['legal', /\b(?:legal|counsel|compliance|solicitor|lawyer)\b/i],
  ['operations', /\b(?:operations|ops|supply chain|logistics|coo|project manager|programme manager|program manager|office manager)\b/i],
];
function hcFunction(text) {
  const words = String(text || '');
  return HC_FUNCTIONS.find(([, pattern]) => pattern.test(words))?.[0] ?? null;
}

// One contract record checked. Returns { ok: true, contact } or { ok: false, reason, optOut? } where optOut means the address
// goes on the do-not-contact list. Pure: no database, so the check can cover every rule.
function hcCheckContact(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, reason: 'invalid' };
  const email = cleanEmail(record.email);
  if (!email) return { ok: false, reason: 'invalid-email' };
  if (record.do_not_contact === true || (record.opted_out_at != null && record.opted_out_at !== '' && record.opted_out_at !== false)) {
    return { ok: false, reason: 'do-not-contact', email, optOut: true };
  }
  if (record.do_not_contact != null && typeof record.do_not_contact !== 'boolean') return { ok: false, reason: 'invalid', email };
  const mailDomain = email.split('@')[1];
  if (hcWebmail(mailDomain) || hcWebmail(hcSite(mailDomain))) return { ok: false, reason: 'personal-webmail', email };
  if (record.one_person === true || (record.company_size != null && (!Number.isInteger(record.company_size) || record.company_size < 2))) {
    return { ok: false, reason: 'one-person-firm', email };
  }
  const companyDomain = hcDomain(record.company_domain);
  if (!companyDomain || hcWebmail(companyDomain)) return { ok: false, reason: 'invalid-company-domain', email };
  // A work address is an address at the company's own domain (or one of its sub-domains).
  if (hcSite(mailDomain) !== hcSite(companyDomain)) return { ok: false, reason: 'not-company-address', email };
  const text = (value, max) => {
    if (value == null || value === '') return null;
    if (typeof value !== 'string') return undefined;
    const clean = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return null;
    return clean.length > max ? undefined : clean;
  };
  const fullName = text(record.full_name, 120);
  const title = text(record.title, 160);
  const company = text(record.company, 160);
  const source = text(record.source, 60);
  if ([fullName, title, company, source].includes(undefined) || !company) return { ok: false, reason: 'invalid', email };
  if (fullName && fullName.includes('@')) return { ok: false, reason: 'invalid', email };
  if (!Object.hasOwn(HC_KINDS, record.kind)) return { ok: false, reason: 'invalid-kind', email };
  if (!Object.hasOwn(HC_VERIFICATION, record.verification)) return { ok: false, reason: 'invalid-verification', email };
  // Where the address is from. A value that is none is left out, not a reason to refuse the row: older versions do not send it.
  const link = text(record.source_url, 500), day = text(record.source_on, 10), land = text(record.country, 2);
  const from = { country: /^[a-z]{2}$/i.test(land || '') ? land.toUpperCase() : null, sourceUrl: /^https?:\/\/[^\s@]+$/i.test(link || '') ? link : null, sourceOn: /^\d{4}-\d{2}-\d{2}$/.test(day || '') && !Number.isNaN(Date.parse(day)) ? day : null };
  // The number of the team's wish that found this person: a round can then take exactly these.
  const tag = Number.isInteger(record.ask) && record.ask > 0 ? 'Search ' + record.ask : null;
  return { ok: true, contact: { email, fullName, title, company, tag, companyDomain: hcSite(companyDomain) || companyDomain, kind: record.kind,
    jobFunction: record.kind === 'hiring-manager' ? hcFunction(title) : null, verification: record.verification, source, ...from } };
}

// ---------- Agent routes ----------
async function hcAgentPush(request, env, agent) {
  const data = await readJson(request, 262144);
  if (!Array.isArray(data.contacts)) fail(422, 'Send { contacts: [...] }.');
  if (data.contacts.length > HC_BATCH_MAX) fail(413, `Send at most ${HC_BATCH_MAX} contacts at a time.`);
  return json(await hcTake(env.DB, data.contacts, agent));
}
// The same for the Scrape Studio inside (studio-run.mjs): the do-not-contact list and people who were erased count there too.
async function hcTake(db, contacts, agent) {
  const at = now();
  const actor = 'agent:' + agent.name;
  const checked = contacts.map(hcCheckContact);
  const emails = [...new Set(checked.map((c) => c.email || c.contact?.email).filter(Boolean))];
  const existing = new Map();
  const optedOut = new Set();
  const erased = new Set();
  // Read the stored rows and the do-not-contact list for this batch, 50 addresses a query.
  for (let i = 0; i < emails.length; i += 50) {
    const part = emails.slice(i, i + 50);
    const marks = part.map(() => '?').join(',');
    for (const row of await all(stmt(db, `SELECT id, email, full_name AS fullName, title, company, company_domain AS companyDomain, kind,
        job_function AS jobFunction, verification, source, country, source_url AS sourceUrl, source_on AS sourceOn, tag, upload_id AS upload FROM hiring_contacts WHERE email IN (${marks})`, ...part))) existing.set(row.email.toLowerCase(), row);
    for (const row of await all(stmt(db, `SELECT email FROM hiring_contact_optouts WHERE email IN (${marks})`, ...part))) optedOut.add(row.email.toLowerCase());
    // Somebody who was deleted or erased: only a hash of the address stays (crm-records.mjs).
    const hashes = await Promise.all(part.map(recHash));
    for (const row of await all(stmt(db, `SELECT email_hash AS hash FROM crm_suppressions WHERE email_hash IN (${marks})`, ...hashes))) erased.add(part[hashes.indexOf(row.hash)]);
  }
  const seen = new Set();
  const writes = [];
  const results = [];
  const counts = { created: 0, updated: 0, unchanged: 0, rejected: 0, removed: 0 };
  // Refused for good: a copy that is stored goes too.
  const refuse = (email, reason, keep = false) => {
    const removed = !keep && existing.delete(email);
    if (removed) writes.push(stmt(db, 'DELETE FROM hiring_contacts WHERE email = ?', email));
    results.push({ email, state: 'rejected', reason, ...(removed ? { removed } : {}) });
    counts.rejected++;
    counts.removed += removed;
  };
  for (const check of checked) {
    const email = check.email || check.contact?.email || null;
    if (email && seen.has(email)) { results.push({ email, state: 'rejected', reason: 'duplicate' }); counts.rejected++; continue; }
    if (email) seen.add(email);
    if (check.optOut) {
      // Marked do-not-contact or opted out in the Ops Console: never stored, kept on the list forever, any copy removed.
      if (!optedOut.has(email)) {
        writes.push(stmt(db, `INSERT INTO hiring_contact_optouts (email, source, reason, recorded_by, recorded_at) VALUES (?, 'ops-console', ?, ?, ?)
          ON CONFLICT(email) DO NOTHING`, email, 'Do not contact in the DSM Ops Console', actor, at));
        optedOut.add(email);
      }
      refuse(email, check.reason);
      continue;
    }
    if (!check.ok) { results.push({ email, state: 'rejected', reason: check.reason }); counts.rejected++; continue; }
    const contact = check.contact;
    if (optedOut.has(email)) { refuse(email, 'opted-out'); continue; }
    if (erased.has(email)) {
      // The inbox of a company stays the company's, without the person who once wrote from it and was erased.
      if (contact.kind !== 'inbox') { refuse(email, 'opted-out', existing.get(email)?.kind === 'inbox'); continue; }
      contact.fullName = contact.title = null;
    }
    const old = existing.get(email);
    // What a person uploaded is never written over: only its empty boxes are filled. Where an address is from is filled once and stays, for every row.
    for (const key of ['country', 'sourceUrl', 'sourceOn']) if (old?.[key]) contact[key] = old[key];
    if (old?.tag && !(contact.tag && old.tag.startsWith('Search '))) contact.tag = old.tag; // a tag of the team stays, the newest wish has the people it found
    if (old?.upload) for (const key of ['fullName', 'title', 'company', 'companyDomain', 'kind', 'jobFunction', 'verification', 'source']) if (old[key]) contact[key] = old[key];
    const same = old && ['fullName', 'title', 'company', 'companyDomain', 'kind', 'jobFunction', 'verification', 'source', 'country', 'sourceUrl', 'sourceOn', 'tag']
      .every((key) => (old[key] ?? null) === (contact[key] ?? null));
    if (same) { results.push({ email, state: 'unchanged' }); counts.unchanged++; continue; }
    writes.push(stmt(db, `INSERT INTO hiring_contacts (id, email, full_name, title, company, company_domain, kind, job_function, verification, source, synced_by,
        created_at, updated_at, company_key, country, source_url, source_on, tag) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12, ?13, ?14, ?15, ?16, ?17)
      ON CONFLICT(email) DO UPDATE SET full_name = excluded.full_name, title = excluded.title, company = excluded.company,
        company_domain = excluded.company_domain, kind = excluded.kind, job_function = excluded.job_function, verification = excluded.verification,
        source = excluded.source, synced_by = excluded.synced_by, updated_at = excluded.updated_at, company_key = excluded.company_key,
        country = excluded.country, source_url = excluded.source_url, source_on = excluded.source_on, tag = excluded.tag`,
    old?.id || crypto.randomUUID(), email, contact.fullName, contact.title, contact.company, contact.companyDomain, contact.kind, contact.jobFunction,
    contact.verification, contact.source, actor, at, hcCompanyKey(contact.company), contact.country, contact.sourceUrl, contact.sourceOn, contact.tag));
    results.push({ email, state: old ? 'updated' : 'created' });
    counts[old ? 'updated' : 'created']++;
  }
  // Every write is audited: one entry a batch, with counts only (no address or name in the log).
  writes.push(trackActivity(db, 'agent', agent, 'Hiring contacts synced', agent.name, at, { details: counts }));
  await batch(db, writes);
  return { results, counts };
}

async function hcAgentOptouts(env, url) {
  const raw = url.searchParams.get('since') || '';
  let since = '1970-01-01T00:00:00.000Z';
  if (raw) {
    const time = Date.parse(raw);
    if (!Number.isFinite(time)) fail(422, 'since must be a date and time, for example 2026-12-17T00:00:00Z.');
    since = new Date(time).toISOString();
  }
  const rows = await all(stmt(env.DB, `SELECT email, recorded_at AS opted_out_at, source FROM hiring_contact_optouts WHERE recorded_at > ? AND substr(email, 1, 2) <> '*@'
    ORDER BY recorded_at, email LIMIT ${HC_OPTOUT_PAGE}`, since));
  return json({ optouts: rows, next: rows.length === HC_OPTOUT_PAGE ? rows.at(-1).opted_out_at : null });
}

// Called from agentRoute (agents.mjs) after the agent key is checked. null when the path is not ours.
async function hiringContactsAgentRoute(request, env, url, agent) {
  if (url.pathname === '/api/agent/contacts') {
    if (request.method !== 'POST') fail(405, 'Use POST to send contacts.');
    return hcAgentPush(request, env, agent);
  }
  if (url.pathname === '/api/agent/contacts/optouts') {
    if (request.method !== 'GET') fail(405, 'Use GET to read opt-outs.');
    return hcAgentOptouts(env, url);
  }
  return null;
}

// ---------- Linking ----------
// The order the team works a role's contacts: HR and talent first, then the hiring manager for the role's function, then
// the company's hiring inbox. Within a group, the best-verified address first. Hiring managers of other functions and
// other contacts are left out.
const HC_VERIFY_RANK = { printed: 0, vendor: 1, pattern: 2, unknown: 3 };
function hcRoleContacts(role, contacts) {
  const domain = hcRoleDomain(role.url);
  const key = hcCompanyKey(role.company);
  const roleFunction = hcFunction(role.role);
  const group = (contact) => {
    if (contact.kind === 'hr' || contact.kind === 'talent') return 0;
    if (contact.kind === 'hiring-manager') return roleFunction && contact.jobFunction === roleFunction ? 1 : null;
    if (contact.kind === 'inbox') return 2;
    return null;
  };
  return contacts
    .filter((contact) => (domain && contact.companyDomain === domain) || (key && hcCompanyKey(contact.company) === key))
    .map((contact) => ({ contact, group: group(contact) }))
    .filter((item) => item.group !== null)
    .sort((a, b) => a.group - b.group || HC_VERIFY_RANK[a.contact.verification] - HC_VERIFY_RANK[b.contact.verification]
      || String(a.contact.email).localeCompare(String(b.contact.email)))
    .map((item) => item.contact);
}

// Sent roles the team can follow up: applied and still open (submitted or at interview), the customer not withdrawn.
const HC_ROLE_SQL = `SELECT m.id AS matchId, m.candidate_id AS candidateId, m.company, m.role, m.location, m.url,
    COALESCE(a.submitted_on, a.created_at) AS appliedAt, a.status, ${CUSTOMER_NAME} AS customerName
  FROM applications a JOIN matches m ON m.id = a.match_id
  ${customerNameJoins('m.candidate_id')}
  WHERE a.status IN ('submitted', 'interview') AND m.withdrawn_at IS NULL AND COALESCE(ap.mode, '') <> 'withdrawn'`;
const HC_CONTACT_SQL = `SELECT id, email, full_name AS fullName, title, company, company_domain AS companyDomain, kind, job_function AS jobFunction,
  verification, source, country, source_url AS sourceUrl, source_on AS sourceOn, mail_state AS mailState, updated_at AS updatedAt FROM hiring_contacts ORDER BY company_domain, email LIMIT 5000`;

// sent: this contact's email for this role. lastSent: the latest email to this address for any role, so the team sees that this person
// already heard from us before writing about another role. missing: why nobody may write to them yet.
function hcContactView(contact, { sent, lastSent }) {
  return { id: contact.id, email: contact.email, fullName: contact.fullName, title: contact.title, kind: contact.kind, kindLabel: HC_KINDS[contact.kind],
    verification: contact.verification, verificationLabel: HC_VERIFICATION[contact.verification], source: contact.source, sent, lastSent, missing: outreachMissing(contact) };
}

// The contacts that can belong to a role, found by domain or company name without reading everyone again for each role: with
// 800 contacts and 200 roles that took over ten times the 10 ms a request gets (QA 23 Dec 2026). hcRoleContacts then
// applies the rules and the order.
function hcContactFinder(contacts) {
  const byDomain = new Map();
  const byCompany = new Map();
  const put = (map, key, contact) => { if (key) map.has(key) ? map.get(key).push(contact) : map.set(key, [contact]); };
  for (const contact of contacts) {
    put(byDomain, contact.companyDomain, contact);
    put(byCompany, hcCompanyKey(contact.company), contact);
  }
  return (role) => hcRoleContacts(role, [...new Set([...(byDomain.get(hcRoleDomain(role.url)) || []), ...(byCompany.get(hcCompanyKey(role.company)) || [])])]);
}

// role: the one a link leads to. It is in the answer also when there are many newer ones.
async function hcStaffList(env, role = '') {
  const db = env.DB;
  const roles = await all(stmt(db, HC_ROLE_SQL + ` ORDER BY m.id = ? DESC, appliedAt DESC LIMIT ${HC_ROLE_LIMIT}`, role));
  // Only the people of these employers, by website and by name, and only what was sent to them. A row from before December 2026 has no name to compare by until outreachKeys has seen it.
  const sites = JSON.stringify([...new Set(roles.map((one) => hcRoleDomain(one.url)).filter(Boolean))]), keys = JSON.stringify([...new Set(roles.map((one) => hcCompanyKey(one.company)).filter(Boolean))]);
  const here = 'SELECT h.email FROM hiring_contacts h WHERE h.company_domain IN (SELECT value FROM json_each(?1)) OR h.company_key IN (SELECT value FROM json_each(?2))';
  const { list, one } = readTogether(db);
  await outreachKeys(db);
  const [contacts, sends, optouts] = await Promise.all([list(HC_CONTACT_SQL.replace('ORDER BY', `WHERE shelf IS NULL AND email IN (${here} OR h.company_key IS NULL) ORDER BY`), sites, keys),
    list(`SELECT email, match_id AS matchId, sent_by AS sentBy, sent_at AS sentAt FROM hiring_contact_sends WHERE email IN (${here})
      UNION ALL SELECT email, match_id, COALESCE(changed_by, 'the job mailbox'), sent_at FROM outreach_mails WHERE state = 'sent' AND step = 1 AND email IN (${here})`, sites, keys),
    one('SELECT COUNT(*) AS n, (SELECT COUNT(*) FROM hiring_contacts WHERE shelf IS NULL) AS contacts FROM hiring_contact_optouts')]);
  const sent = new Map();
  const last = new Map();
  for (const s of sends) {
    const email = s.email.toLowerCase();
    const send = { by: s.sentBy, at: s.sentAt };
    sent.set(s.matchId + '|' + email, send);
    if (!last.has(email) || last.get(email).at < send.at) last.set(email, send);
  }
  const contactsOf = hcContactFinder(contacts);
  const out = roles.map((role) => {
    const linked = contactsOf(role).map((contact) => {
      const email = contact.email.toLowerCase();
      const done = sent.get(role.matchId + '|' + email) || null;
      return hcContactView(contact, { sent: done, lastSent: last.get(email) || null });
    });
    return { matchId: role.matchId, candidateId: role.candidateId, customerName: role.customerName || null, company: role.company, role: role.role,
      location: role.location, url: role.url, appliedAt: role.appliedAt, status: role.status, contacts: linked };
  });
  return json({ roles: out, counts: { roles: out.length, withContacts: out.filter((r) => r.contacts.length).length, contacts: optouts?.contacts || 0,
    sent: sends.length, doNotContact: optouts?.n || 0 } });
}

// One role the team can follow up and one contact of its employer, or a clear refusal. Used to write and to mark a message.
async function hcRoleAndContact(db, input) {
  const matchId = field(input.matchId, 'Role', 200, true);
  const contactId = field(input.contactId, 'Contact', 200, true);
  const role = await stmt(db, HC_ROLE_SQL + ' AND m.id = ?', matchId).first();
  if (!role) fail(404, 'This role is not a sent role the team can follow up.');
  const contact = await stmt(db, HC_CONTACT_SQL.replace(' ORDER BY company_domain, email LIMIT 5000', ' WHERE id = ? AND shelf IS NULL'), contactId).first();
  if (!contact) fail(404, 'This contact was not found. It may be on the do-not-contact list.');
  if (!hcRoleContacts(role, [contact]).length) fail(422, 'This contact is not linked to this role\'s employer.');
  const optedOut = await stmt(db, 'SELECT 1 AS x FROM hiring_contact_optouts WHERE email = ?', contact.email).first();
  if (optedOut) fail(409, 'This address is on the do-not-contact list.');
  return { role, contact };
}

async function hcStaffDoNotContact(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 1024);
  const reason = field(data.reason, 'Reason', 200) || null;
  let email = null;
  let contactId = null;
  let site = null;
  if (data.contactId != null) {
    contactId = field(data.contactId, 'Contact', 200, true);
    const contact = await stmt(db, 'SELECT email, company_domain AS site FROM hiring_contacts WHERE id = ?', contactId).first();
    if (!contact) fail(404, 'This contact was not found. It may already be on the do-not-contact list.');
    email = contact.email.toLowerCase();
    // "Nobody at this company": its whole website goes on the list.
    if (data.company === true) site = contact.site;
  } else {
    email = cleanEmail(data.email);
    if (!email) fail(422, 'Give the contact or a valid email address.');
  }
  const at = now();
  await batch(db, [
    ...outreachNeverStatements(db, { emails: [email], site, reason, by: user.email, at }),
    trackActivity(db, 'staff', user, 'Hiring contact set to do not contact', contactId || 'address', at),
  ]);
  return json({ optedOut: true });
}

// Called from staffRoute (staff.mjs). null when the path is not ours. Permission: 'ops' (staffNeed's default).
async function hiringContactsStaffRoute(request, env, url, user) {
  const { pathname } = url;
  if (pathname === '/api/staff/hiring-contacts') {
    if (request.method !== 'GET') fail(405, 'Use GET to read hiring contacts.');
    return hcStaffList(env, field(url.searchParams.get('role'), 'Role', 200));
  }
  if (pathname === '/api/staff/hiring-contacts/do-not-contact') {
    if (request.method !== 'POST') fail(405, 'Use POST to add an address to the do-not-contact list.');
    return hcStaffDoNotContact(request, env, user);
  }
  return null;
}
