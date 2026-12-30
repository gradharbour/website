// The people a round writes to: uploads of the team, the list, and who is never written to. hiring_contacts is the list (work addresses only, applydesk-contacts.mjs); what is
// there from Scrape Studio and the Ops Console is in it too, and gets no email until somebody says where the address comes from.
//   GET   /api/staff/outreach/people?q=&show=&upload=&page=   50 a page. show: ready, missing, resting, never
//   POST  /api/staff/outreach/uploads            { upload, kind: 'people' | 'never', boxes, rows (50), preview } -> { rows: [{ pile, why, email }] }
//   POST  /api/staff/outreach/uploads/undo       { upload, kind }: people nobody wrote to go again; a list of "never" only by an owner
//   PATCH /api/staff/outreach/people             { ids (100), country, tag, sourceUrl, sourceOn, invites }: fills what is missing
//   POST  /api/staff/outreach/never              { email } or { site }: nobody writes there any more, for every customer and for ever
// Only Ireland is open: other countries have other laws about such emails, and nobody has looked them up yet.
const OUTREACH_IRELAND = /^(?:ie|irl|ireland|republic of ireland|roi|eire|\u00e9ire)$/i;
const OUTREACH_PART = 50;
const OUTREACH_DAY_PEOPLE = 4000;
const OUTREACH_UNDO_DAYS = 30;
// Endings that say nothing about the country. Any other two letters are a country, and then a site in Germany is not in Ireland because a box above the table says so.
const OUTREACH_OPEN_ENDS = new Set(['io', 'ai', 'co', 'me', 'eu', 'ie']);
const OUTREACH_INBOX = /^(?:jobs?|careers?|recruit(?:ment|ing)?|hr|people|talent|hiring|vacanc(?:y|ies)|apply|applications?|cvs?|work(?:withus)?|join(?:us)?)(?:[._-]?(?:ie|irl|ireland|dublin|team|hr))?$/;
const OUTREACH_DESK = /^(?:info|hello|office|contact|admin|enquir(?:y|ies)|reception|mail|general)$/;
const OUTREACH_NO_DESK = /^(?:no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|alerts?|newsletter|news|webmaster|abuse|support|help|helpdesk|service|sales|privacy|legal|gdpr|dpo|dataprotection|data-protection|accounts?|billing|invoices?|press|media|marketing)$/;
const OUTREACH_LEADS = /\b(?:manager|director|head|lead|chief|founder|owner|partner|vp|vice president|president|principal|supervisor|c[eotmfp]o|managing)\b/i;
const outreachPlainKey = (text) => hcCompanyKey(text).replace(/ /g, '');

// One row of a file, checked without the database: { pile: 'new' | 'parked' | 'refused', why, contact }. boxes: what stands above the table for rows without their own.
function outreachPerson(row, boxes = {}) {
  const cell = (key, max = 500) => outreachLine(row?.[key], max), own = (key, max) => cell(key, max) || outreachLine(boxes[key], max);
  const no = (why, email = '') => ({ pile: 'refused', why, email });
  const found = cell('email', 1000).match(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/g) || [];
  if (!found.length) return no('No email address');
  if (new Set(found.map((one) => one.toLowerCase())).size > 1) return no('Two addresses in one box');
  const email = cleanEmail(found[0].replace(/^mailto:/i, '').replace(/\.+$/, ''));
  if (!email) return no('This is no email address');
  const [local, domain] = email.split('@'), mailSite = hcSite(domain);
  if (hcWebmail(domain) || hcWebmail(mailSite)) return no('A private address, not one of a company', email);
  if (OUTREACH_NO_DESK.test(local)) return no('This desk does not read applications', email);
  // nora+jobs@ is Nora: her "no" stands under the plain address.
  if (local.includes('+')) return no('An address with a plus: use the one without it', email);
  const company = cell('company', 160), title = cell('title', 160), typed = cell('website', 300), sourceUrl = own('sourceUrl');
  if (!company) return no('The company has no name', email);
  const site = typed ? hcSite(hcDomain(typed.replace(/^(?!https?:)/i, 'https://'))) : '';
  if (typed && !site) return no('The website is not one', email);
  if (site && site !== mailSite) return no('The address is not at the website of the company', email);
  let source = '';
  if (sourceUrl) { try { const url = new URL(/^https?:/i.test(sourceUrl) ? sourceUrl : 'https://' + sourceUrl); source = /^https?:$/.test(url.protocol) && !url.username ? url.href.slice(0, 500) : ''; } catch { source = ''; } }
  if (sourceUrl && !source) return no('The source is no link', email);
  // Ireland, because the row says so, or because the site ends in .ie. The box above the table counts for sites that do not name another country.
  const end = domain.split('.').at(-1), abroad = end.length === 2 && !OUTREACH_OPEN_ENDS.has(end), said = cell('country', 60) || (end === 'ie' ? 'IE' : abroad ? '' : outreachLine(boxes.country, 60));
  if (said && !OUTREACH_IRELAND.test(said)) return no(said + ': only Ireland is open. Nobody has looked up yet what the law there says', email);
  if (!said && abroad) return no('A site ending in .' + end + ': only Ireland is open', email);
  const day = own('sourceOn', 30), sourceOn = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && day <= todayInDublin() ? day : /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.test(day) ? day.replace(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/, (_, d, m, y) => y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0')) : '';
  if (day && (!sourceOn || Number.isNaN(Date.parse(sourceOn)) || sourceOn > todayInDublin())) return no('The day of the source is not a day like 2026-12-25', email);
  const asked = cell('invites', 20), inbox = OUTREACH_INBOX.test(local) || OUTREACH_DESK.test(local), first = cell('first', 60), last = cell('last', 60);
  const fullName = inbox ? null : (cell('name', 120) || [first, last].filter(Boolean).join(' ')) || null, about = hcFunction(title), field = hcFunction(cell('field', 80));
  const kind = inbox ? 'inbox' : about === 'people' ? (/\b(?:talent|recruit\w*)\b/i.test(title) ? 'talent' : 'hr') : title && about && OUTREACH_LEADS.test(title) || /\b(?:founder|owner|ceo|managing director)\b/i.test(title) ? 'hiring-manager' : 'other';
  const contact = { email, fullName: fullName && !fullName.includes('@') ? fullName : null, firstName: inbox ? null : first || null, title: title || null, company, companyDomain: mailSite, companyKey: hcCompanyKey(company), kind,
    jobFunction: field || (kind === 'hiring-manager' ? about : null), verification: 'unknown', source: 'Upload', country: said ? 'IE' : null, tag: own('tag', 60) || null, note: cell('note', 300) || null, sourceUrl: source || null, sourceOn: source && sourceOn || null,
    invites: /^(?:yes|y|true|1|x|ja)$/i.test(asked) || (!asked && OUTREACH_INBOX.test(local) && Boolean(source)) ? 1 : 0, mailState: '' };
  // A website comes out of the address only when the name of the company or the source agrees. Else every private provider that is not on our list would pass as a company.
  const label = mailSite.split('.')[0].replace(/-/g, ''), key = outreachPlainKey(company), agrees = Boolean(site) || (key.length > 2 && (label.startsWith(key) || key.startsWith(label))) || (source && hcSite(new URL(source).hostname) === mailSite);
  const person = outreachPlainKey(fullName || [first, last].join(' ')), whyNot = !agrees ? 'The website is only guessed: add the website or a source on it' : person.length > 4 && label === person ? 'The website is the person’s own name: a one-person firm is a private person' : '';
  if (whyNot) contact.mailState = 'look';
  const missing = outreachMissing(contact);
  return whyNot || missing ? { pile: 'parked', why: whyNot || missing, email, contact } : { pile: 'new', why: '', email, contact };
}
// Why nobody writes to a saved person yet, in words, or ''. The same rule in SQL is OUTREACH_READY (h: hiring_contacts), which also leaves out who was archived or deleted.
function outreachMissing(contact) {
  if (contact.mailState) return { look: 'The website is only guessed', bounced: 'Their address does not work', left: 'They have left the company' }[contact.mailState];
  const no = [!contact.country && 'country', !contact.sourceUrl && 'source link', !contact.sourceOn && 'source day'].filter(Boolean);
  if (no.length) return 'Missing: ' + no.join(', ');
  if (contact.verification === 'pattern') return 'The address is only guessed';
  if (contact.email.includes('+')) return 'An address with a plus: use the one without it';
  return contact.kind === 'other' ? (contact.title ? 'The job title has nothing to do with hiring' : 'The job title is missing') : '';
}
const OUTREACH_READY = `h.shelf IS NULL AND h.country = 'IE' AND h.source_url IS NOT NULL AND h.source_on IS NOT NULL AND h.mail_state = '' AND h.verification <> 'pattern' AND h.kind <> 'other' AND instr(h.email, '+') = 0`;

// ---------- Who is never written to ----------
// The four lists, and everybody who is a customer or one of us. A company stands in hiring_contact_optouts as *@its-site. The address and its site are SQL expressions.
const outreachStopSql = (email, site) => `(EXISTS (SELECT 1 FROM hiring_contact_optouts o WHERE o.email = ${email}) OR EXISTS (SELECT 1 FROM hiring_contact_optouts o WHERE o.email = '*@' || ${site})
  OR EXISTS (SELECT 1 FROM crm_people r WHERE r.email = ${email} AND r.do_not_contact = 1) OR EXISTS (SELECT 1 FROM candidates k WHERE k.email = ${email} COLLATE NOCASE)
  OR EXISTS (SELECT 1 FROM customer_addresses k WHERE k.jobs_email = ${email}) OR EXISTS (SELECT 1 FROM customer_addresses k WHERE k.personal_email = ${email}) OR EXISTS (SELECT 1 FROM job_mailboxes k WHERE k.address = ${email} COLLATE NOCASE)
  OR EXISTS (SELECT 1 FROM booking_access k WHERE k.email = ${email} COLLATE NOCASE))`;
// Those of a list of addresses that may not be written to: the four lists in one read, erased people by the hash of the address, and us.
async function outreachStopped(env, db, emails) {
  const hashes = await Promise.all(emails.map(recHash)), ours = await forgetOurs(env);
  const [listed, erased] = await batch(db, [stmt(db, `SELECT a.value AS email FROM json_each(?1) a WHERE ${outreachStopSql('a.value', "''")} OR EXISTS (SELECT 1 FROM hiring_contact_optouts o JOIN json_each(?2) s ON s.key = a.key WHERE o.email = '*@' || s.value)`,
    JSON.stringify(emails), JSON.stringify(emails.map((email) => hcSite(email.split('@')[1])))), stmt(db, 'SELECT email_hash AS hash FROM crm_suppressions WHERE email_hash IN (SELECT value FROM json_each(?))', JSON.stringify(hashes))]);
  const gone = new Set(erased.results.map((row) => row.hash));
  return new Set([...listed.results.map((row) => row.email), ...emails.filter((email, index) => gone.has(hashes[index]) || ours.has(email) || email.endsWith('@' + INBOUND_DOMAIN))]);
}
// Never again: the address goes on the list, the contact goes, and nothing planned for it leaves. site: the whole company as well. Returns statements.
// An address that stands there because of an uploaded list gets the new reason, so that undoing the list does not take a person's own "no" away.
function outreachNeverStatements(db, { emails, site = null, reason, by, at }) {
  const list = JSON.stringify([...new Set([...emails.map((email) => email.toLowerCase()).flatMap((email) => [email, email.replace(/\+[^@]*@/, '@')]), ...(site ? ['*@' + site] : [])])]), all = "email IN (SELECT value FROM json_each(?1)) OR ('*@' || {site}) IN (SELECT value FROM json_each(?1))";
  return [stmt(db, `INSERT INTO hiring_contact_optouts (email, source, reason, recorded_by, recorded_at) SELECT value, 'gradharbour', ?2, ?3, ?4 FROM json_each(?1) WHERE true
      ON CONFLICT(email) DO UPDATE SET reason = excluded.reason, recorded_by = excluded.recorded_by WHERE substr(COALESCE(hiring_contact_optouts.reason, ''), 1, 6) = 'List: '`, list, reason, by, at),
    stmt(db, `DELETE FROM hiring_contacts WHERE ${all.replace('{site}', 'company_domain')}`, list),
    stmt(db, `UPDATE outreach_mails SET state = 'stopped', why = 'Do not contact', updated_at = ?2 WHERE state IN ('planned', 'held') AND (${all.replace('{site}', "COALESCE(site, '')")})`, list, at)];
}

// ---------- Uploads ----------
const OUTREACH_COLUMNS = ['fullName', 'firstName', 'title', 'company', 'country', 'tag', 'note', 'sourceUrl', 'sourceOn'];
async function outreachUpload(request, env, user) {
  const db = env.DB, sent = await readJson(request, 300000), at = now(), kind = sent.kind === 'never' ? 'never' : 'people';
  const upload = field(sent.upload, 'Upload', 160, true), boxes = sent.boxes && typeof sent.boxes === 'object' ? sent.boxes : {};
  if (!Array.isArray(sent.rows) || !sent.rows.length || sent.rows.length > OUTREACH_PART) fail(422, 'Send 1 to ' + OUTREACH_PART + ' rows at a time.');
  if (kind === 'never') return outreachNeverUpload(env, user, sent, upload, at);
  await outreachFirmNames(db, sent.rows);
  const checked = sent.rows.map((row) => outreachPerson(row, boxes)), emails = [...new Set(checked.map((one) => one.email).filter(Boolean))];
  const stopped = emails.length ? await outreachStopped(env, db, emails) : new Set();
  const [there, today] = await batch(db, [stmt(db, `SELECT id, email, full_name AS fullName, first_name AS firstName, title, company, country, tag, note, source_url AS sourceUrl, source_on AS sourceOn, kind, invites, upload_id AS upload, shelf FROM hiring_contacts WHERE email IN (SELECT value FROM json_each(?))`, JSON.stringify(emails)),
    stmt(db, 'SELECT COUNT(*) AS n FROM hiring_contacts WHERE upload_id IS NOT NULL AND created_at >= ?', dublinMidnight(todayInDublin()))]);
  const known = new Map(there.results.map((row) => [row.email.toLowerCase(), row])), seen = new Set(), add = [], fill = [];
  let room = OUTREACH_DAY_PEOPLE - today.results[0].n;
  const rows = checked.map(({ pile, why, email, contact }) => {
    if (pile === 'refused') return { pile, why, email };
    if (seen.has(email)) return { pile: 'refused', why: 'The same address twice in the file', email };
    seen.add(email);
    if (stopped.has(email)) return { pile: 'refused', why: 'Never to be written to: on a list, a customer, or one of us', email };
    const old = known.get(email);
    if (old?.shelf) return { id: old.id, pile: 'here', why: `It was ${old.shelf}. Put it back on the Database page`, email };
    if (old) {
      const fills = OUTREACH_COLUMNS.filter((key) => !old[key] && contact[key]);
      if (fills.length) fill.push({ ...contact, id: old.id });
      return { id: old.id, pile: 'here', why: old.upload === upload ? 'Saved from this file' : fills.length ? 'Here already, empty boxes are filled' : 'Here already', email };
    }
    if (room-- <= 0) return { pile: 'refused', why: 'More than ' + OUTREACH_DAY_PEOPLE + ' new people today. Go on tomorrow with the same file', email };
    add.push({ ...contact, id: crypto.randomUUID() });
    return { id: add.at(-1).id, pile, why, email };
  });
  if (sent.preview !== false) return json({ rows });
  await batch(db, [
    stmt(db, `INSERT INTO hiring_contacts (id, email, full_name, first_name, title, company, company_domain, company_key, kind, job_function, verification, source, country, tag, note, source_url, source_on, invites, mail_state, upload_id, synced_by, created_at, updated_at)
      SELECT j ->> 'id', j ->> 'email', j ->> 'fullName', j ->> 'firstName', j ->> 'title', j ->> 'company', j ->> 'companyDomain', j ->> 'companyKey', j ->> 'kind', j ->> 'jobFunction', j ->> 'verification', j ->> 'source', j ->> 'country', j ->> 'tag', j ->> 'note', j ->> 'sourceUrl', j ->> 'sourceOn',
        j ->> 'invites', j ->> 'mailState', ?2, ?3, ?4, ?4 FROM (SELECT value AS j FROM json_each(?1)) WHERE true ON CONFLICT(email) DO NOTHING`, JSON.stringify(add), upload, user.email, at),
    stmt(db, `UPDATE hiring_contacts SET full_name = COALESCE(full_name, x.j ->> 'fullName'), first_name = COALESCE(first_name, x.j ->> 'firstName'), title = COALESCE(title, x.j ->> 'title'), country = COALESCE(country, x.j ->> 'country'), tag = COALESCE(tag, x.j ->> 'tag'),
        note = COALESCE(note, x.j ->> 'note'), source_on = CASE WHEN source_url IS NULL THEN x.j ->> 'sourceOn' ELSE COALESCE(source_on, x.j ->> 'sourceOn') END, source_url = COALESCE(source_url, x.j ->> 'sourceUrl'), company_key = COALESCE(company_key, x.j ->> 'companyKey'),
        kind = CASE WHEN kind = 'other' THEN x.j ->> 'kind' ELSE kind END, updated_at = ?2 FROM (SELECT value AS j FROM json_each(?1)) x WHERE hiring_contacts.id = x.j ->> 'id'`, JSON.stringify(fill), at),
    ...(add.length ? [trackActivity(db, 'staff', user, 'Outreach people uploaded', upload, at, { details: { people: add.length } })] : [])]);
  user.tracked = true;
  return json({ rows });
}
// A list of bare addresses has no company. The name we know for exactly this website comes in: from the employer's own advert or from a person who is here already. Never one made out of the address.
async function outreachFirmNames(db, rows) {
  const bare = rows.map((row) => ({ row, site: row && !outreachLine(row.company, 160) ? hcSite((outreachLine(row.email, 500).match(/@([^\s<>()"',;:]+)/)?.[1] || '').toLowerCase()) : '' })).filter((one) => one.site && !hcWebmail(one.site));
  if (!bare.length) return;
  const names = await all(stmt(db, `SELECT s.value AS site, COALESCE((SELECT h.company FROM hiring_contacts h WHERE h.company_domain = s.value AND h.mail_state <> 'look' LIMIT 1), (SELECT j.company FROM job_finds j WHERE j.company_site = s.value AND COALESCE(j.agency, 0) = 0 LIMIT 1)) AS company FROM json_each(?) s`, JSON.stringify([...new Set(bare.map((one) => one.site))])));
  const known = new Map(names.filter((one) => one.company).map((one) => [one.site, one.company]));
  for (const { row, site } of bare) if (known.has(site)) Object.assign(row, { company: known.get(site), website: row.website || site });
}
// A list of people never to write to: an address, or the website of a company. Each row has its own millisecond, because the Ops Console reads this list page by page by its time.
async function outreachNeverUpload(env, user, sent, upload, at) {
  const db = env.DB, seen = new Set();
  const rows = sent.rows.map((row) => {
    const email = cleanEmail((outreachLine(row?.email, 500).match(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/) || [''])[0]), typed = outreachLine(row?.website, 300), site = email ? '' : typed && hcSite(hcDomain(typed.replace(/^(?!https?:)/i, 'https://'))), key = email || (site && !hcWebmail(site) ? '*@' + site : '');
    if (!key) return { pile: 'refused', why: 'No address and no website of a company', email: '' };
    if (seen.has(key)) return { pile: 'refused', why: 'Twice in the file', email: key };
    seen.add(key);
    return { pile: 'new', why: '', email: key };
  });
  const keys = rows.filter((row) => row.pile === 'new').map((row) => row.email);
  const there = new Set((await all(stmt(db, 'SELECT email FROM hiring_contact_optouts WHERE email IN (SELECT value FROM json_each(?))', JSON.stringify(keys)))).map((row) => row.email.toLowerCase()));
  for (const row of rows) if (there.has(row.email)) Object.assign(row, { pile: 'here', why: 'On the list already' });
  if (sent.preview !== false) return json({ rows });
  const last = await stmt(db, 'SELECT MAX(recorded_at) AS at FROM hiring_contact_optouts').first(), from = Math.max(Date.parse(at), Date.parse(last?.at || 0) + 1);
  const add = keys.filter((key) => !there.has(key)).map((key, index) => ({ key, at: new Date(from + index).toISOString() })), list = JSON.stringify(add);
  await batch(db, [stmt(db, `INSERT INTO hiring_contact_optouts (email, source, reason, recorded_by, recorded_at) SELECT value ->> 'key', 'gradharbour', ?2, ?3, value ->> 'at' FROM json_each(?1) WHERE true ON CONFLICT(email) DO NOTHING`, list, ('List: ' + upload).slice(0, 200), user.email),
    stmt(db, "UPDATE hiring_contact_optouts SET reason = 'In two lists' WHERE email IN (SELECT value FROM json_each(?1)) AND substr(reason, 1, 6) = 'List: ' AND reason <> ?2", JSON.stringify(keys), ('List: ' + upload).slice(0, 200)),
    ...outreachNeverStatements(db, { emails: keys.filter((key) => key[0] !== '*'), reason: null, by: user.email, at }).slice(1),
    ...keys.filter((key) => key[0] === '*').length ? outreachNeverStatements(db, { emails: keys.filter((key) => key[0] === '*'), reason: null, by: user.email, at }).slice(1) : [],
    ...(add.length ? [trackActivity(db, 'staff', user, 'Outreach list of never saved', upload, at, { details: { rows: add.length } })] : [])]);
  user.tracked = true;
  return json({ rows });
}
async function outreachUndo(request, env, user) {
  const db = env.DB, sent = await readJson(request, 1000), upload = field(sent.upload, 'Upload', 160, true), at = now();
  if (sent.kind === 'never') {
    if (!user.isOwner) fail(403, 'Only an owner takes somebody off the list of people we never write to.');
    const [gone] = await batch(db, [stmt(db, "DELETE FROM hiring_contact_optouts WHERE reason = ?1 AND source = 'gradharbour' RETURNING email", ('List: ' + upload).slice(0, 200)), trackActivity(db, 'staff', user, 'Outreach upload undone', upload, at, { afterWrite: true })]);
    return json({ gone: gone.results.length, stay: 0 });
  }
  const since = new Date(Date.parse(at) - OUTREACH_UNDO_DAYS * 86400000).toISOString();
  const [gone, , stay] = await batch(db, [stmt(db, `DELETE FROM hiring_contacts WHERE upload_id = ?1 AND created_at >= ?2 AND last_mail_at IS NULL AND NOT EXISTS (SELECT 1 FROM outreach_mails m WHERE m.email = hiring_contacts.email AND (m.taken_at IS NOT NULL
      OR (m.state IN ('planned', 'held') AND EXISTS (SELECT 1 FROM outreach_rounds r WHERE r.id = m.round_id AND r.state = 'running')))) RETURNING id`, upload, since),
  trackActivity(db, 'staff', user, 'Outreach upload undone', upload, at, { afterWrite: true }), stmt(db, 'SELECT COUNT(*) AS n FROM hiring_contacts WHERE upload_id = ?', upload)]);
  return json({ gone: gone.results.length, stay: stay.results[0].n, why: stay.results[0].n ? 'Somebody wrote to them, they stand in a round that runs, or the upload is older than ' + OUTREACH_UNDO_DAYS + ' days.' : '' });
}

// ---------- The list ----------
const OUTREACH_SHOWS = { ready: `${OUTREACH_READY} AND COALESCE(h.last_mail_at, '') < ?3 AND COALESCE(h.rest_until, '') <= ?4`, missing: `NOT (${OUTREACH_READY}) AND h.mail_state <> 'bounced' AND h.mail_state <> 'left'`, resting: `(h.last_mail_at >= ?3 OR h.rest_until > ?4)`, gone: "h.mail_state IN ('bounced', 'left')" };
async function outreachPeople(env, url) {
  const db = env.DB, ask = url.searchParams, page = Math.max(0, Math.min(400, Number(ask.get('page')) || 0)), show = OUTREACH_SHOWS[ask.get('show')] || '1', at = now(), settings = await outreachSettings(db);
  const where = `h.shelf IS NULL AND (?1 IS NULL OR h.upload_id = ?1) AND ?3 = ?3 AND ?4 = ?4 AND ${show} AND (?2 IS NULL OR (${searchIn("h.email || ' ' || COALESCE(h.full_name, '') || ' ' || h.company || ' ' || COALESCE(h.tag, '')", '?2')}))`;
  const params = [field(ask.get('upload'), 'Upload', 160) || null, searchWays(field(ask.get('q'), 'Search', 80)), outreachDaysAgo(at, settings.rest), at];
  const { list, one } = readTogether(db);
  const [rows, count, uploads, tags] = await Promise.all([
    list(`SELECT h.id, h.email, h.full_name AS fullName, h.title, h.company, h.company_domain AS site, h.kind, h.country, h.tag, h.note, h.source_url AS sourceUrl, h.source_on AS sourceOn, h.invites, h.verification, h.mail_state AS mailState, h.last_mail_at AS lastMailAt, h.rest_until AS restUntil, h.upload_id AS upload
      FROM hiring_contacts h WHERE ${where} ORDER BY h.updated_at DESC, h.id LIMIT ${OUTREACH_PART} OFFSET ${page * OUTREACH_PART}`, ...params),
    one(`SELECT COUNT(*) AS n FROM hiring_contacts h WHERE ${where}`, ...params),
    list('SELECT upload_id AS id, COUNT(*) AS n, MIN(created_at) AS at, SUM(last_mail_at IS NOT NULL) AS written FROM hiring_contacts WHERE upload_id IS NOT NULL AND shelf IS NULL GROUP BY upload_id ORDER BY at DESC LIMIT 50'),
    list(`SELECT h.tag AS id, COUNT(*) AS n, SUM(${OUTREACH_READY}) AS ready FROM hiring_contacts h WHERE h.tag IS NOT NULL AND h.shelf IS NULL GROUP BY h.tag ORDER BY MAX(h.updated_at) DESC LIMIT 50`)]);
  return json({ people: rows.map((row) => ({ ...row, kindLabel: HC_KINDS[row.kind], missing: outreachMissing(row) })), count: count.n, uploads, tags });
}
async function outreachPeopleFill(request, env, user) {
  const db = env.DB, sent = await readJson(request, 20000), at = now(), ids = Array.isArray(sent.ids) ? sent.ids.filter((id) => typeof id === 'string').slice(0, 100) : [];
  if (!ids.length) fail(422, 'Choose at least one person.');
  const country = field(sent.country, 'Country', 60), url = sent.sourceUrl ? field(sent.sourceUrl, 'Source link', 500) : '', on = field(sent.sourceOn, 'Source day', 10), tag = field(sent.tag, 'Tag', 60);
  if (country && !OUTREACH_IRELAND.test(country)) fail(422, 'Only Ireland is open.');
  if (url && !/^https?:\/\/[^\s@]+\.[^\s]+$/i.test(url)) fail(422, 'The source must be a link, like the page on which the address stands.');
  if (on) calendarDate(on, 'The day of the source is not a day.');
  if (on > todayInDublin()) fail(422, 'The day of the source is still to come.');
  const invites = typeof sent.invites === 'boolean' ? Number(sent.invites) : null;
  // A new source has its own day: the old day belongs to the old one. A website that ends in another country's letters does not take "Ireland" from a box for many, as in an upload.
  const abroad = `(substr(company_domain, -3, 1) = '.' AND lower(substr(company_domain, -2)) NOT IN (${[...OUTREACH_OPEN_ENDS].map((end) => `'${end}'`).join(', ')}))`;
  const [done] = await batch(db, [stmt(db, `UPDATE hiring_contacts SET country = CASE WHEN ${abroad} THEN country ELSE COALESCE(?2, country) END, source_url = COALESCE(?3, source_url), source_on = COALESCE(?4, CASE WHEN ?3 IS NULL OR ?3 = source_url THEN source_on END), tag = COALESCE(?5, tag), invites = COALESCE(?6, invites), updated_at = ?7
      WHERE id IN (SELECT value FROM json_each(?1)) RETURNING id, country IS NULL AND ${abroad} AS abroad`, JSON.stringify(ids), country ? 'IE' : null, url || null, on || null, tag || null, invites, at), trackActivity(db, 'staff', user, 'Outreach people changed', 'people', at, { afterWrite: true })]);
  return json({ changed: done.results.length, ...(country ? { abroad: done.results.filter((row) => row.abroad).length } : {}) });
}
async function outreachNever(request, env, user) {
  const db = env.DB, sent = await readJson(request, 1000), at = now(), email = sent.email ? cleanEmail(sent.email) : null, site = sent.site ? hcSite(hcDomain(sent.site)) : null;
  if (!email && !site) fail(422, 'Give an address or the website of a company.');
  if (site && hcWebmail(site)) fail(422, 'This is a mail provider, not a company.');
  await batch(db, [...outreachNeverStatements(db, { emails: email ? [email] : [], site, reason: field(sent.reason, 'Reason', 200) || null, by: user.email, at }), trackActivity(db, 'staff', user, 'Hiring contact set to do not contact', site ? 'company' : 'address', at)]);
  return json({ never: true });
}
// Only an owner takes an address off the list again, and says why.
async function outreachNeverBack(request, env, user) {
  const db = env.DB, sent = await readJson(request, 1000), key = sent.site ? '*@' + hcSite(hcDomain(sent.site)) : cleanEmail(sent.email) || fail(422, 'Give the address.');
  const reason = field(sent.reason, 'Reason', 200, true);
  const [done] = await batch(db, [stmt(db, 'DELETE FROM hiring_contact_optouts WHERE email = ? RETURNING email', key), trackActivity(db, 'staff', user, 'Outreach address taken off the list of never', 'address', now(), { afterWrite: true, details: { reason } })]);
  if (!done.results.length) fail(404, 'This address is not on the list.');
  return json({ back: true });
}
