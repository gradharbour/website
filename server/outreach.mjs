// Emails to people who hire, for many customers. A person of the team makes a round, looks at every email and presses Start. Then the helper inside each customer's own job
// mailbox (mailbox-helper.mjs) asks for its next email, and this file hands out at most one, inside the limits. The Worker itself sends nothing and calls nobody.
// Three locks, and one alone keeps everything silent: no job mailbox can send until somebody has connected it; "Allow sending" is off until an owner turns it on; no first email
// and no follow-up without a round that a person has started. An answer of ours (step 3 and more) and the owner's test (step 0) leave only by a person's own press.
// Every rule is asked when a round is planned, and again in the one statement that hands an email out (outreachTake). In doubt nothing goes out.
//   GET  /api/staff/outreach?customers=         the state, the limits, the rounds, what waits, what still stands in the way of sending, and who cannot start with the reason (customers: also these, for Start outreach)
//   POST /api/staff/outreach/rounds             { name, customers: 'all' | [ids], lead, kind, per, upload, tag, people: [ids], cv } -> a draft
//   POST /api/staff/outreach/rounds/:id/plan    the next 10 customers; /start { plan }, /stop, /go; GET and DELETE (a draft) without a word behind the id
//   POST /api/staff/outreach/mails              { matchId, contactId }: one email to send by hand, for a sent application
//   GET  /api/staff/outreach/mails?show=        the emails behind a number, 50 a page (customer, round, page); show=left is all that left
//   PATCH /api/staff/outreach/mails/:id         { act: 'text' | 'leave-out' | 'tick' | 'by-hand' | 'was-sent' | 'not-sent' }
//   GET  /api/staff/outreach/numbers?customer=  14 days for the graphs, of all together or of one customer
//   GET, PUT /api/staff/outreach/customers/:id  on or off, the written yes, the best result, where they work now, companies left out; /go-on lets a stopped mailbox send again
//   POST /api/staff/outreach/stop-all           at once, every owner and admin; /allow, /test and PUT /settings only owners
//   GET  /api/staff/outreach/answers?customer=, POST /answers/:id: outreach-read.mjs. People and uploads: outreach-people.mjs
const OUTREACH_DEFAULTS = { firm: '', legal: '', address: '', everybody: false, rest: 30, perMailbox: 5, perDay: 50, follow: 7, mornings: false, wordings: {} };
const OUTREACH_CHOICES = { rest: [30, 60, 90], perMailbox: [3, 5, 10], perDay: [25, 50, 100], follow: [7, 10, 0] };
const OUTREACH_FIRM_DAYS = 30, OUTREACH_NEW_DAYS = 21, OUTREACH_WARM_DAYS = 28, OUTREACH_LATE_DAYS = 10, OUTREACH_START_DAYS = 45, OUTREACH_APART = 20, OUTREACH_TAKE = 3, OUTREACH_SILENT = 10;
const OUTREACH_LIST = 700; // as many as fit in the choices of a round
const OUTREACH_CUSTOMERS = 200, OUTREACH_MAILS = 500, OUTREACH_PLAN = 5;
const outreachDaysAgo = (at, days) => new Date(Date.parse(at) - days * 86400000).toISOString();
const outreachLater = (at, minutes) => new Date(Date.parse(at) + minutes * 60000).toISOString();
const OUTREACH_OFF = 'Sending is off. An owner turns it on in Control.';

function outreachSettingsOf(rows) {
  const by = new Map(rows.map((row) => [row.key, row])), saved = jsonOr(by.get('outreach')?.value, {}) || {}, light = jsonOr(by.get('outreach_switch')?.value, {}) || {};
  const out = { ...OUTREACH_DEFAULTS, version: by.get('outreach')?.at || '', on: light.on === true, onBy: light.by || null, onAt: light.at || null, why: light.why || null };
  for (const key of ['firm', 'legal', 'address']) if (typeof saved[key] === 'string') out[key] = saved[key];
  for (const [key, choices] of Object.entries(OUTREACH_CHOICES)) if (choices.includes(saved[key])) out[key] = saved[key];
  return { ...out, everybody: saved.everybody === true, mornings: saved.mornings === true, wordings: saved.wordings && typeof saved.wordings === 'object' ? saved.wordings : {} };
}
const OUTREACH_SETTINGS_SQL = "SELECT key, value, updated_at AS at FROM crm_settings WHERE key IN ('outreach', 'outreach_switch')";
const outreachSettings = async (db) => outreachSettingsOf(await all(stmt(db, OUTREACH_SETTINGS_SQL)));

// ---------- Hours: working days, 09:00 to 16:30 in Ireland, no public holiday ----------
const outreachWorkday = (day) => new Date(day + 'T12:00:00Z').getUTCDay() % 6 !== 0 && !irishPublicHolidays(Number(day.slice(0, 4))).has(day);
const outreachNextDay = (day, days = 1) => new Date(Date.parse(day + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
function outreachOpen(at, settings) {
  const now_ = new Date(at), parts = dublinParts(now_), minutes = parts.hour * 60 + parts.minute;
  return outreachWorkday(dublinDay(now_)) && minutes >= 540 && minutes < (settings.mornings ? 720 : 990);
}
// The next opening: today's when it is still to come, else the next working day. A follow-up after so many days starts then too.
function outreachOpening(at, days = 0) {
  let day = outreachNextDay(dublinDay(new Date(at)), days);
  while (!outreachWorkday(day) || dublinToUtc(day, 9, 0).toISOString() <= at) day = outreachNextDay(day);
  return dublinToUtc(day, 9, 0).toISOString();
}
// So many minutes after the opening, another number for each customer and day: 200 mailboxes do not all ask at nine.
const outreachMinute = (id, day) => [...(id + day)].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) % 90;

// ---------- One customer ----------
// What the team wrote down (applydesk_autopilot.outreach_json), and what the mailbox can do.
const OUTREACH_CUSTOMER_SQL = `SELECT c.id, ${CUSTOMER_NAME} AS name, ${applicationEmailSql('c')} AS mailbox, c.lead_email AS lead, x.running, x.outreach_json AS json, json_extract(ap.profile_json, '$.roles') AS roles, json_extract(ap.profile_json, '$.city') AS city,
    json_extract(ap.profile_json, '$.exclusions') AS exclusions, json_extract(ap.profile_json, '$.currentEmployer') AS worksAt, (SELECT v.id FROM candidate_cvs v WHERE v.candidate_id = c.id ORDER BY v.created_at DESC LIMIT 1) AS cv,
    i.helper_since AS helperSince, i.helper_version AS helperVersion, i.helper_heard_at AS helperHeardAt, i.heard_at AS heardAt, i.helper_key_hash IS NOT NULL AS helper, EXISTS (SELECT 1 FROM job_mailboxes g WHERE g.candidate_id = c.id AND g.disconnected_at IS NULL) AS reads, (SELECT value FROM automation_state WHERE key = 'outreach-stop:' || c.id) AS stopped,
    COALESCE(instr((SELECT f.confirmed_text FROM customer_facts f WHERE f.candidate_id = c.id), json_extract(x.outreach_json, '$.from')), 0) > 0 AS proven
  FROM candidates c ${customerNameJoins('c.id')} LEFT JOIN applydesk_autopilot x ON x.candidate_id = c.id LEFT JOIN job_inboxes i ON i.candidate_id = c.id`;
const OUTREACH_NOT_RUNNING = 'ApplyJet is not running for this customer';
const outreachList = (value) => (Array.isArray(value) ? value : String(value || '').split(/[,;\n]+/)).map((one) => outreachLine(one, 160)).filter(Boolean);
function outreachCustomer(row, at) {
  const own = jsonOr(row.json, {}) || {}, employer = own.employer || outreachLine(row.worksAt, 120), noJob = /^(?:none|no|n\/a|-|not working|unemployed)$/i.test(employer);
  const mailbox = row.running !== 1 ? OUTREACH_NOT_RUNNING : !row.helper ? (row.reads ? 'The job mailbox is connected for reading only. To send, it needs the forwarding as well' : 'No job mailbox is connected') : !own.yesOn ? 'The written yes for the mailbox is missing' : row.stopped ? 'The mailbox stopped: ' + row.stopped : row.helperSince > outreachDaysAgo(at, OUTREACH_NEW_DAYS) ? 'The mailbox is new and waits until ' + formDate(outreachDaysAgo(row.helperSince, -OUTREACH_NEW_DAYS).slice(0, 10))
    : !row.helperHeardAt || row.helperHeardAt < applydeskHoursAgo(at, 48) ? 'The helper in the mailbox is silent' : !row.heardAt || row.heardAt < outreachDaysAgo(at, JOBS_SILENT_DAYS) ? 'Its forwarding is silent, so a no would not reach us' : '';
  return { ...row, on: own.on !== false, own, employer: noJob ? 'none' : employer, result: row.proven && own.result ? own.result : '', resultLost: Boolean(own.result && !row.proven), waits: mailbox,
    leave: [...(noJob || !employer ? [] : [employer]), ...outreachList(own.leaveOut), ...outreachList(row.exclusions)].map((name) => ({ name, key: hcCompanyKey(name), site: hcSite(hcDomain(name)), plain: outreachPlainKey(name) })),
    fields: [...new Set(outreachList(row.roles).map(hcFunction).filter((one) => one && one !== 'people'))] };
}
// Why nothing is planned for a customer, or ''. A missing mailbox is no reason: those emails wait.
const outreachLeftOut = (customer, may) => (!may?.ok ? may?.reason || BLOCK_SERVICE_OFF : customer.running !== 1 ? OUTREACH_NOT_RUNNING : !customer.on ? 'HR emails are off for this customer'
  : !customer.employer ? '"Works now at" is empty: write the company or choose "No job now"' : !String(customer.name || '').trim() ? 'The customer has no name' : '');
// The same for the sheet "Start outreach": the reason, and where in the customer's window it is repaired. fix: for a reason, or for a mailbox that waits.
const outreachRepair = (why) => (!why ? null : /^ApplyJet (?:is|was)/.test(why) ? { text: 'Start it', tab: 'overview' } : /^HR emails are off/.test(why) ? { text: 'Turn them on', tab: 'overview' } : /^"Works now at"/.test(why) ? { text: 'Write where they work', tab: 'overview' }
  : /no name$/.test(why) ? { text: 'Write the name', tab: 'details' } : /written yes|^The mailbox stopped/.test(why) ? { text: 'Open "HR emails"', tab: 'overview' } : /mailbox|forwarding/.test(why) ? { text: 'Open "Job mailbox"', tab: 'account' } : /service has ended/.test(why) ? { text: 'Open the services', tab: 'services' } : /permission to work/.test(why) ? { text: 'Open the details', tab: 'details' } : { text: 'Open customer', tab: 'overview' });
// What stands under the emails of a round that was prepared before an owner wrote the firm's name. Such a round cannot start (bare).
const OUTREACH_BARE = 'The name and address of the firm come here';
// The company a customer works at, and those they or the team left out: the same name, one name that begins with the other, or the website that carries it.
function outreachKeptOut(customer, firm) {
  const key = firm.key || hcCompanyKey(firm.company), label = String(firm.site || '').split('.')[0].replace(/-/g, '');
  return customer.leave.find((one) => (one.site && one.site === firm.site) || (one.key && key && (one.key === key || key.startsWith(one.key + ' ') || one.key.startsWith(key + ' '))) || (one.plain.length > 3 && label.length > 3 && (label === one.plain || label.startsWith(one.plain) || one.plain.startsWith(label))))?.name || '';
}
// Applications of some customers, newest first. The site of an employer comes from the role's link, or from the advert in Jobs found with the same link.
const OUTREACH_APPS_SQL = `SELECT * FROM (SELECT m.candidate_id AS customer, m.id AS matchId, m.company, m.role, m.url, a.status, ${SENT_DAY} AS day, m.withdrawn_at IS NOT NULL AS gone, m.closed_at IS NOT NULL AS closed, a.cv_version_id AS cv,
    (SELECT j.company_site FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = m.candidate_id AND f.match_id = m.id) AS site,
    EXISTS (SELECT 1 FROM employer_mails e WHERE e.application_id = a.id AND e.answer IS NOT NULL AND e.answer NOT IN ('receipt', 'nothing')) AS answered, ROW_NUMBER() OVER (PARTITION BY m.candidate_id ORDER BY a.created_at DESC) AS n
  FROM matches m JOIN applications a ON a.match_id = m.id WHERE m.candidate_id IN (SELECT value FROM json_each(?1))) WHERE n <= 300`;
const OUTREACH_OVER = new Set(['rejected', 'withdrawn']);
const OUTREACH_JOB_OPEN = "EXISTS (SELECT 1 FROM job_finds j WHERE j.id = outreach_mails.job_id AND j.status = 'open' AND j.shelf IS NULL)"; // the job an email is about
const outreachAppOpen = (app) => !app.gone && !app.closed && !OUTREACH_OVER.has(app.status);
const outreachAppSite = (app) => app.site || hcRoleDomain(app.url);

// ---------- Rounds ----------
async function outreachRoundNew(request, env, user) {
  const db = env.DB, sent = await readJson(request, 60000), at = now(), settings = await outreachSettings(db), id = crypto.randomUUID();
  const kind = ['best', 'applied', 'role', 'open'].includes(sent.kind) ? sent.kind : 'best', per = [1, 3, 5, 10].includes(sent.per) ? sent.per : 5;
  const asked = Array.isArray(sent.customers) ? sent.customers.filter((one) => typeof one === 'string').slice(0, OUTREACH_CUSTOMERS) : null;
  if (asked && !asked.length) fail(422, 'Choose at least one customer.');
  // The people of a list that was just read, also those who were here before it: their numbers, never their addresses.
  const only = Array.isArray(sent.people) ? sent.people.filter((one) => typeof one === 'string' && one.length <= 40).slice(0, OUTREACH_LIST) : null;
  if (only && !only.length) fail(422, 'There is nobody in this list.');
  // Who got the fewest emails in the last 30 days comes first.
  const rows = await all(stmt(db, OUTREACH_CUSTOMER_SQL + ` WHERE (?1 IS NULL OR c.id IN (SELECT value FROM json_each(?1))) AND (?2 IS NULL OR c.lead_email = ?2 COLLATE NOCASE) AND (?1 IS NOT NULL OR x.running = 1)
    ORDER BY (SELECT COUNT(*) FROM outreach_mails m WHERE m.candidate_id = c.id AND m.taken_at >= ?3), c.id LIMIT ${OUTREACH_CUSTOMERS}`, asked && JSON.stringify(asked), field(sent.lead, 'Lead', 254) || null, outreachDaysAgo(at, 30)));
  const may = await applydeskEligibleFor(db, rows.map((row) => row.id)), who = [], left = [];
  for (const row of rows) { const customer = outreachCustomer(row, at), why = outreachLeftOut(customer, may.get(row.id)); if (why) left.push({ id: row.id, name: row.name || row.mailbox, why }); else who.push(row.id); }
  const choice = { kind, per, upload: field(sent.upload, 'Upload', 160) || null, tag: field(sent.tag, 'Tag', 60) || null, ...(only ? { only } : {}), cv: sent.cv === 'never' ? 'never' : 'asked', customers: asked ? 'chosen' : 'all', lead: sent.lead || null, asked, who, left, done: 0, bare: !settings.firm || !settings.address };
  const name = field(sent.name, 'Name', 120) || 'Round of ' + formDate(todayInDublin());
  await batch(db, [stmt(db, "INSERT INTO outreach_rounds (id, name, state, choice_json, made_by, made_at) VALUES (?1, ?2, 'draft', ?3, ?4, ?5)", id, name, JSON.stringify(choice), user.email, at), trackActivity(db, 'staff', user, 'Outreach round made', id, at)]);
  return json({ id, name, customers: who.length, left }, 201);
}
const outreachRound = async (db, id) => await stmt(db, 'SELECT * FROM outreach_rounds WHERE id = ?', id).first() || fail(404, 'This round was not found.');
// Contacts from before this page have no name to compare by yet: 200 at a time get it.
async function outreachKeys(db) {
  const rows = await all(stmt(db, 'SELECT id, company FROM hiring_contacts WHERE company_key IS NULL LIMIT 200'));
  if (rows.length) await stmt(db, "UPDATE hiring_contacts SET company_key = (SELECT value ->> 'key' FROM json_each(?1) WHERE value ->> 'id' = hiring_contacts.id) WHERE id IN (SELECT value ->> 'id' FROM json_each(?1))", JSON.stringify(rows.map((row) => ({ id: row.id, key: hcCompanyKey(row.company) })))).run();
}

const OUTREACH_CONTACT = `h.id, h.email, h.full_name AS fullName, h.first_name AS firstName, h.title, h.company, h.company_domain AS companyDomain, h.company_key AS key, h.kind, h.job_function AS jobFunction, h.verification, h.source_url AS sourceUrl, h.source_on AS sourceOn, h.invites`;
const outreachNamesOf = async (db) => all(stmt(db, `SELECT c.id, ${CUSTOMER_NAME} AS name FROM applydesk_autopilot x JOIN candidates c ON c.id = x.candidate_id ${customerNameJoins('c.id')} WHERE x.running = 1 LIMIT 1000`));

// One email as it will stand in the table. what: { kind, contact, app, job, field, certain }. Returns the row, held with the reason when the check finds something.
function outreachMake({ env, customer, what, settings, choice, taken, others }) {
  const { kind, contact, app, job } = what, token = randomWord(32, MAILBOX_LETTERS), wording = outreachWordingOf(settings, kind, customer.id, taken), title = app?.role || job?.title || '';
  const fields = { first: contact.kind === 'inbox' ? '' : outreachFirstName(contact.firstName, contact.fullName), role: outreachRole(title), company: outreachLine(contact.company, 80), day: app ? outreachDay(app.day) : '', advert: job && /^https?:\/\/[^\s"<>]+$/i.test(job.url) ? job.url : '',
    field: OUTREACH_FIELD_NAMES[what.field] || '', place: outreachLine(customer.city, 60), result: customer.result, name: customer.name, mailbox: customer.mailbox };
  const last = outreachLastLines({ firm: { name: settings.firm, legal: settings.legal, address: settings.address }, sourceUrl: contact.sourceUrl, sourceOn: contact.sourceOn, link: automationOrigin(env) + '/w/' + token });
  const text = outreachFill(wording, fields), body = text.body + last, cv = choice.cv === 'asked' && contact.invites ? customer.cv : null;
  const wrong = outreachCheck({ subject: text.subject, body }, { step: 1, last, lines: [customer.result, fields.role, fields.company, fields.day, customer.name], names: [fields.role, fields.company], mailbox: customer.mailbox, links: [fields.advert, automationOrigin(env) + '/w/' + token], others, self: customer.name, file: cv });
  const reason = kind === 'applied' ? 'Applied on ' + fields.day + ' for ' + fields.role + ', no answer yet' : kind === 'role' ? 'Open job in Jobs found: ' + fields.role : 'Works in ' + fields.field + (contact.invites ? ', and the address asks for applications' : '');
  return { id: crypto.randomUUID(), customer: customer.id, contact: contact.id, email: contact.email, company: contact.company, key: contact.key || hcCompanyKey(contact.company), site: contact.companyDomain, kind, known: what.known ? 1 : 0, match: app?.matchId || null, job: job?.id || null, wording: wording.index, subject: text.subject.slice(0, 200), body,
    reason, cv, state: wrong.length || !what.certain ? 'held' : 'planned', why: wrong[0] || (what.certain ? null : 'Same name, look'), token };
}
const OUTREACH_INSERT = `INSERT OR IGNORE INTO outreach_mails (id, round_id, candidate_id, contact_id, email, company, company_key, site, kind, step, known, match_id, job_id, wording, subject, body, reason, cv_id, state, why, token, made_at, changed_by, updated_at)
  SELECT j ->> 'id', ?2, j ->> 'customer', j ->> 'contact', j ->> 'email', j ->> 'company', j ->> 'key', j ->> 'site', j ->> 'kind', 1, j ->> 'known', j ->> 'match', j ->> 'job', j ->> 'wording', j ->> 'subject', j ->> 'body', j ->> 'reason', j ->> 'cv', j ->> 'state', j ->> 'why', j ->> 'token', ?3, ?4, ?3
  FROM (SELECT value AS j FROM json_each(?1))`;

// The next 5 customers of a draft: with 5,000 people 10 of them took too long for one request. SQL brings the people of the employers in question and at most 600 for open applications; who gets whom is decided here, the best fit first.
async function outreachPlan(env, user, id) {
  const db = env.DB, at = now(), round = await outreachRound(db, id), choice = jsonOr(round.choice_json, {});
  if (round.state !== 'draft') fail(409, 'This round is not a draft any more.');
  const ids = choice.who.slice(choice.done, choice.done + OUTREACH_PLAN);
  if (!ids.length) { if (choice.bare) await outreachFirmIn(db, id, choice, user, at); return json(await outreachRoundView(env, id)); }
  await outreachKeys(db);
  const asked = JSON.stringify(ids), first = readTogether(db);
  const [setting, people, apps, jobs, names, may] = await Promise.all([first.list(OUTREACH_SETTINGS_SQL), first.list(OUTREACH_CUSTOMER_SQL + ' WHERE c.id IN (SELECT value FROM json_each(?))', asked), first.list(OUTREACH_APPS_SQL, asked),
    first.list(`SELECT * FROM (SELECT f.candidate_id AS customer, f.state, f.score, j.id, j.title, j.company, j.company_site AS site, j.url, j.status, j.agency, MAX(COALESCE(j.listed_at, ''), COALESCE(j.checked_at, '')) AS seen, ROW_NUMBER() OVER (PARTITION BY f.candidate_id ORDER BY f.score DESC, j.id DESC) AS n
      FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id IN (SELECT value FROM json_each(?1)) AND j.company_site IS NOT NULL AND j.shelf IS NULL AND j.fresh_on >= ?2) WHERE n <= 60`, asked, outreachDaysAgo(at, 60).slice(0, 10)),
    outreachNamesOf(db), applydeskEligibleFor(db, ids)]);
  const settings = outreachSettingsOf(setting), customers = people.map((row) => outreachCustomer(row, at)), left = [];
  if (choice.bare) Object.assign(settings, { firm: OUTREACH_BARE, legal: '', address: '' });
  // The advert in Jobs found with the same link knows the employer's own website.
  const linked = new Map(apps.filter((app) => !app.site && !hcRoleDomain(app.url)).map((app) => [agentUrlKey(app.url || ''), app]));
  if (linked.size) for (const row of await all(stmt(db, 'SELECT link, company_site AS site FROM job_finds WHERE link IN (SELECT value FROM json_each(?)) AND company_site IS NOT NULL', JSON.stringify([...linked.keys()])))) for (const app of apps) if (!app.site && agentUrlKey(app.url || '') === row.link) app.site = row.site;
  const keyOf = new Map(), firmKey = (name) => { if (!keyOf.has(name)) keyOf.set(name, hcCompanyKey(name)); return keyOf.get(name); };
  for (const app of apps) { app.site = outreachAppSite(app); app.key = firmKey(app.company); }
  const sites = [...new Set([...apps.map((app) => app.site), ...jobs.map((job) => job.site)].filter(Boolean))], keys = [...new Set(apps.map((app) => app.key).filter(Boolean))], fields = [...new Set(customers.flatMap((one) => one.fields))];
  const free = `${OUTREACH_READY} AND COALESCE(h.rest_until, '') <= :at AND COALESCE(h.last_mail_at, '') < :since AND (:upload IS NULL OR h.upload_id = :upload) AND (:tag IS NULL OR h.tag = :tag)${choice.only ? ' AND h.id IN (SELECT value FROM json_each(:only))' : ''} AND NOT ${outreachStopSql('h.email', 'h.company_domain')}`;
  const values = { at, since: outreachDaysAgo(at, settings.rest), upload: choice.upload, tag: choice.tag, only: JSON.stringify(choice.only || []), sites: JSON.stringify(sites), keys: JSON.stringify(keys), fields: JSON.stringify(fields) }, second = readTogether(db), wanted = (kind) => choice.kind === 'best' || choice.kind === kind;
  const [near, wide] = await Promise.all([second.list(...workQuery(`SELECT ${OUTREACH_CONTACT} FROM hiring_contacts h WHERE (h.company_domain IN (SELECT value FROM json_each(:sites)) OR h.company_key IN (SELECT value FROM json_each(:keys))) AND ${free} LIMIT 1500`, values)),
    wanted('open') ? second.list(...workQuery(`SELECT ${OUTREACH_CONTACT} FROM hiring_contacts h WHERE ((h.kind = 'inbox' AND h.invites = 1) OR h.job_function IN (SELECT value FROM json_each(:fields))) AND ${free} ORDER BY h.invites DESC, COALESCE(h.last_mail_at, ''), h.id LIMIT 600`, values)) : []]);
  const everyone = [...new Map([...near, ...wide].map((one) => [one.id, one])).values()], put = (map, key, one) => { if (key) map.has(key) ? map.get(key).push(one) : map.set(key, [one]); }, bySite = new Map(), byKey = new Map();
  for (const one of everyone) { put(bySite, one.companyDomain, one); put(byKey, one.key, one); }
  // Who already has an email in this round or in one that runs, and who heard from us in the last 30 days at the same companies.
  const spots = JSON.stringify([...bySite.keys()]), spotKeys = JSON.stringify([...byKey.keys()]), third = readTogether(db);
  const [busy, heard, total] = await Promise.all([third.list(`SELECT m.email, m.site, m.company_key AS key, m.candidate_id AS customer, m.wording FROM outreach_mails m LEFT JOIN outreach_rounds r ON r.id = m.round_id WHERE m.step = 1 AND (m.site IN (SELECT value FROM json_each(?1)) OR m.company_key IN (SELECT value FROM json_each(?2)))
      AND (m.taken_at >= ?3 OR (m.state IN ('planned', 'held') AND (r.id = ?4 OR r.state = 'running')))`, spots, spotKeys, outreachDaysAgo(at, OUTREACH_FIRM_DAYS), id),
    third.list('SELECT email, company_domain AS site, company_key AS key FROM hiring_contacts WHERE last_mail_at >= ?3 AND (company_domain IN (SELECT value FROM json_each(?1)) OR company_key IN (SELECT value FROM json_each(?2)))', spots, spotKeys, outreachDaysAgo(at, OUTREACH_FIRM_DAYS)),
    third.one('SELECT COUNT(*) AS n FROM outreach_mails WHERE round_id = ?', id)]);
  const people_ = new Set(), at_ = new Map(), mark = (spot, row) => { if (!spot) return; const seen = at_.get(spot) || { emails: new Set(), customers: new Set(), wordings: [] }; seen.emails.add(row.email.toLowerCase()); if (row.customer) seen.customers.add(row.customer); if (row.wording != null) seen.wordings.push(row.wording); at_.set(spot, seen); };
  const note = (row) => { people_.add(row.email.toLowerCase()); mark('s:' + row.site, row); if (row.key) mark('k:' + row.key, row); };
  [...busy, ...heard].forEach(note);
  const others = outreachNames(names.map((row) => row.name)), today = todayInDublin(Date.parse(at)), [oldest, newest] = [45, 7].map((days) => outreachNextDay(today, -days)), fresh = outreachDaysAgo(at, 7).slice(0, 10), mails = [];
  let room = OUTREACH_MAILS - total.n;
  for (const customer of customers) {
    const why = outreachLeftOut(customer, may.get(customer.id));
    if (why) { left.push({ id: customer.id, name: customer.name || customer.mailbox, why }); continue; }
    const mine = apps.filter((app) => app.customer === customer.id), at_site = new Set(mine.map((app) => app.site).filter(Boolean)), at_key = new Set(mine.map((app) => app.key).filter(Boolean)), openAt = mine.filter(outreachAppOpen), openSite = new Set(openAt.map((app) => app.site)), openKey = new Set(openAt.map((app) => app.key));
    const pairs = [], jobsOf = jobs.filter((job) => job.customer === customer.id);
    if (wanted('applied')) for (const app of mine.slice(0, 60).filter((one) => one.status === 'submitted' && !one.gone && !one.closed && !one.answered && one.day >= oldest && one.day <= newest).sort((a, b) => a.day.localeCompare(b.day))) {
      const found = [...new Set([...(bySite.get(app.site) || []), ...(byKey.get(app.key) || [])])];
      for (const contact of hcRoleContacts({ url: app.site ? 'https://' + app.site : '', company: app.company, role: app.role }, found)) pairs.push({ kind: 'applied', contact, app, certain: Boolean(app.site) && contact.companyDomain === app.site });
    }
    if (wanted('role')) for (const job of jobsOf.filter((one) => ['suggested', 'added'].includes(one.state) && one.status === 'open' && !one.agency && one.seen >= fresh && !at_site.has(one.site) && !at_key.has(firmKey(one.company))))
      for (const contact of hcRoleContacts({ url: 'https://' + job.site, company: '', role: job.title }, bySite.get(job.site) || [])) pairs.push({ kind: 'role', contact, job, certain: true });
    if (wanted('open')) {
      const hires = new Map(jobsOf.map((job) => [job.site, hcFunction(job.title)]));
      for (const contact of everyone) {
        const about = customer.fields.includes(contact.jobFunction) ? contact.jobFunction : ['hr', 'talent'].includes(contact.kind) && customer.fields.includes(hires.get(contact.companyDomain)) ? hires.get(contact.companyDomain) : contact.kind === 'inbox' && contact.invites ? customer.fields[0] : null;
        if (about && !openSite.has(contact.companyDomain) && !openKey.has(contact.key)) pairs.push({ kind: 'open', contact, field: about, certain: true });
      }
    }
    let got = 0, closed = 0;
    const firms = new Set();
    for (const what of pairs) {
      if (got >= choice.per || room <= 0) break;
      const { contact } = what, email = contact.email.toLowerCase(), spots_ = [at_.get('s:' + contact.companyDomain), at_.get('k:' + contact.key)].filter(Boolean);
      if (people_.has(email) || firms.has(contact.companyDomain) || firms.has(contact.key) || outreachKeptOut(customer, { company: contact.company, key: contact.key, site: contact.companyDomain })) continue;
      if (spots_.some((spot) => spot.emails.size >= 2 || spot.customers.has(customer.id))) continue;
      what.known = Boolean(contact.invites || at_site.has(contact.companyDomain) || at_key.has(contact.key));
      if (!what.known && !settings.everybody) { closed++; continue; }
      const mail = outreachMake({ env, customer, what, settings, choice, taken: spots_.flatMap((spot) => spot.wordings), others });
      mails.push(mail); note({ ...mail, customer: customer.id }); firms.add(contact.companyDomain).add(contact.key); got++; room--;
    }
    if (!got) left.push({ id: customer.id, name: customer.name, why: closed ? 'A named person gets an email only at a company this customer applied to. An owner can change that in Control' : 'Nobody in the list fits' });
  }
  const no = mails.length ? await outreachStopped(env, db, mails.map((mail) => mail.email.toLowerCase())) : new Set(), done = choice.done + ids.length;
  const open = "EXISTS (SELECT 1 FROM outreach_rounds r WHERE r.id = ?2 AND r.state = 'draft' AND json_extract(r.choice_json, '$.done') = ?5)";
  await batch(db, [stmt(db, OUTREACH_INSERT + ' WHERE ' + open, JSON.stringify(mails.filter((mail) => !no.has(mail.email.toLowerCase()))), id, at, user.email, choice.done),
    stmt(db, "UPDATE outreach_rounds SET choice_json = ?1 WHERE id = ?2 AND state = 'draft' AND json_extract(choice_json, '$.done') = ?3", JSON.stringify({ ...choice, left: [...choice.left, ...left], done }), id, choice.done)]);
  user.tracked = true;
  return json(await outreachRoundView(env, id));
}

// The firm's name was written after the emails were made: it comes under each of them, and what a person changed in the texts stays.
async function outreachFirmIn(db, id, choice, user, at) {
  const settings = await outreachSettings(db), firm = [settings.firm, settings.legal, settings.address].map((part) => outreachLine(part, 300)).filter(Boolean).join(', ');
  if (!settings.firm || !settings.address) return;
  const bare = "EXISTS (SELECT 1 FROM outreach_rounds r WHERE r.id = ?1 AND r.state = 'draft' AND json_extract(r.choice_json, '$.bare') = 1)";
  await batch(db, [stmt(db, `UPDATE outreach_mails SET body = replace(body, ?2, ?3), changed_by = ?4, updated_at = ?5 WHERE round_id = ?1 AND ${bare}`, id, '\n\n--\n' + OUTREACH_BARE, '\n\n--\n' + firm, user.email, at),
    stmt(db, `UPDATE outreach_rounds SET choice_json = ?2 WHERE id = ?1 AND ${bare}`, id, JSON.stringify({ ...choice, bare: false }))]);
}

// What a round holds. plan: a mark of what was shown; Start asks for the same one.
const OUTREACH_MARK = "COUNT(*) || '.' || COALESCE(SUM(state = 'planned'), 0) || '.' || COALESCE(MAX(updated_at), '')";
async function outreachRoundView(env, id, page = 0) {
  const db = env.DB, at = now(), { one, list } = readTogether(db);
  const [round, setting, sums, mails, waits, used] = await Promise.all([one('SELECT * FROM outreach_rounds WHERE id = ?', id), list(OUTREACH_SETTINGS_SQL), one(`SELECT ${OUTREACH_MARK} AS mark, ${OUTREACH_SUMS} FROM outreach_mails m WHERE m.round_id = ?`, id),
    list(`SELECT ${OUTREACH_MAIL_VIEW} WHERE m.round_id = ?1 AND m.step = 1 ORDER BY m.kind, m.made_at, m.id LIMIT 50 OFFSET ?2`, id, page * 50),
    list(OUTREACH_CUSTOMER_SQL + ' WHERE c.id IN (SELECT m.candidate_id FROM outreach_mails m WHERE m.round_id = ?)', id), one("SELECT COUNT(*) AS n FROM outreach_mails WHERE state IN ('planned') AND round_id IN (SELECT id FROM outreach_rounds WHERE state = 'running')")]);
  if (!round) fail(404, 'This round was not found.');
  const choice = jsonOr(round.choice_json, {}), settings = outreachSettingsOf(setting), customers = waits.map((row) => outreachCustomer(row, at)), waiting = customers.filter((one) => one.waits);
  // The last day by the tightest limit: all together a day, or one mailbox a day. A new mailbox and what others still wait for count too.
  const per = Math.max(1, ...customers.map((one) => mails.filter((mail) => mail.customer === one.id).length), choice.per || 0), days = Math.max(Math.ceil((sums.planned + used.n) / settings.perDay), Math.ceil(per / settings.perMailbox));
  let last = dublinDay(new Date(at)), left = days;
  for (const one of customers) if (one.helperSince && outreachDaysAgo(one.helperSince, -OUTREACH_NEW_DAYS).slice(0, 10) > last) last = outreachDaysAgo(one.helperSince, -OUTREACH_NEW_DAYS).slice(0, 10);
  while (left > 0) { last = outreachNextDay(last); if (outreachWorkday(last)) left--; }
  return { id: round.id, name: round.name, state: round.state, kind: choice.kind, per: choice.per, upload: choice.upload, tag: choice.tag, list: choice.only?.length || 0, cv: choice.cv, lead: choice.lead, asked: choice.asked, bare: Boolean(choice.bare), firm: Boolean(settings.firm && settings.address), madeBy: round.made_by, madeAt: round.made_at, startedBy: round.started_by, startedAt: round.started_at, stoppedBy: round.stopped_by,
    done: Math.min(choice.done, choice.who?.length || 0), of: choice.who?.length || 0, left: choice.left || [], plan: sums.mark, counts: outreachCountsOf(sums), mails, page, limits: { perMailbox: settings.perMailbox, perDay: settings.perDay }, lastDay: last,
    people: customers.map((one) => ({ id: one.id, name: one.name, employer: one.employer, result: one.result, waits: one.waits })), waiting: waiting.length };
}
// One condition for each number, and the list behind a number uses the same one (outreachMailList).
const OUTREACH_NUMBERS = { planned: "m.step = 1 AND m.state = 'planned'", held: "m.step = 1 AND m.state = 'held'", sent: "m.step = 1 AND m.state = 'sent' AND m.by_hand = 0", byHand: "m.step = 1 AND m.state = 'sent' AND m.by_hand = 1", follow: "m.step = 2 AND m.state = 'sent'", ours: "m.step > 2 AND m.state = 'sent'",
  answered: "m.step = 1 AND m.answer IS NOT NULL AND m.answer <> 'away'", interested: "m.step = 1 AND m.answer = 'interested'", bounced: "m.step IN (1, 2) AND m.state = 'bounced'", unsure: "m.step > 0 AND m.state = 'unsure'", out: "m.step IN (1, 2) AND m.state IN ('sending', 'unsure')" };
const OUTREACH_LEFT = "m.step > 0 AND m.state = 'sent'"; // all that left for one customer: first and second emails, by the mailbox and by hand, and our answers
const OUTREACH_SUMS = Object.entries(OUTREACH_NUMBERS).map(([key, when]) => `COALESCE(SUM(${when}), 0) AS ${key}`).join(', ');
const outreachCountsOf = (row) => Object.fromEntries(Object.keys(OUTREACH_NUMBERS).map((key) => [key, row?.[key] || 0]));
const outreachCounts = async (db, { round = null, customer = null, from = '', to = '9999' } = {}) => outreachCountsOf(await stmt(db, `SELECT ${OUTREACH_SUMS} FROM outreach_mails m WHERE (?1 IS NULL OR m.round_id = ?1) AND (?2 IS NULL OR m.candidate_id = ?2) AND COALESCE(m.sent_at, m.made_at) >= ?3 AND COALESCE(m.sent_at, m.made_at) < ?4`, round, customer, from, to).first());
const OUTREACH_MAIL_VIEW = `m.id, m.round_id AS round, m.candidate_id AS customer, ${CUSTOMER_NAME} AS name, h.full_name AS person, h.title, m.email, m.company, m.kind, m.step, m.match_id AS matchId, m.subject, m.body, m.reason, m.cv_id IS NOT NULL AS cv, m.state, m.why, m.not_before AS notBefore, m.taken_at AS takenAt, m.sent_at AS sentAt, m.by_hand AS byHand,
    m.answer, m.answer_text AS answerText, m.answer_from AS answerFrom, m.answer_at AS answerAt, m.answered_by AS answeredBy, m.updated_at AS version FROM outreach_mails m LEFT JOIN candidates c ON c.id = m.candidate_id LEFT JOIN hiring_contacts h ON h.id = m.contact_id ${customerNameJoins('c.id')}`;
async function outreachMailList(env, url) {
  const ask = url.searchParams, what = ask.get('show') === 'left' ? OUTREACH_LEFT : OUTREACH_NUMBERS[ask.get('show')] || fail(422, 'Choose a number.'), page = Math.max(0, Math.min(400, Number(ask.get('page')) || 0));
  return json({ mails: await all(stmt(env.DB, `SELECT ${OUTREACH_MAIL_VIEW} WHERE ${what} AND (?1 IS NULL OR m.round_id = ?1) AND (?2 IS NULL OR m.candidate_id = ?2) ORDER BY COALESCE(m.sent_at, m.made_at) DESC, m.id LIMIT 50 OFFSET ?3`, ask.get('round') || null, ask.get('customer') || null, page * 50)) });
}

async function outreachRoundAct(request, env, user, id, act) {
  const db = env.DB, at = now(), round = await outreachRound(db, id), choice = jsonOr(round.choice_json, {});
  user.tracked = true;
  if (act === 'delete') {
    await batch(db, [stmt(db, "DELETE FROM outreach_rounds WHERE id = ? AND state = 'draft' RETURNING id", id), trackActivity(db, 'staff', user, 'Outreach draft deleted', id, at, { afterWrite: true })]).then(([gone]) => gone.results.length || fail(409, 'Only a draft can be deleted. Stop the round instead.'));
    return json({ deleted: true });
  }
  const sent = await readJson(request, 2000), log = (what) => trackActivity(db, 'staff', user, what, id, at, { afterWrite: true });
  if (act === 'start') {
    if (choice.done < choice.who.length) fail(409, 'The round is not planned to its end yet.');
    if (choice.bare) fail(409, 'The name and address of the firm are missing under these emails. An owner writes them in Control, HR outreach.');
    const [done] = await batch(db, [stmt(db, `UPDATE outreach_rounds SET state = 'running', started_by = ?2, started_at = ?3 WHERE id = ?1 AND state = 'draft' AND COALESCE(json_extract(choice_json, '$.bare'), 0) = 0 AND (SELECT ${OUTREACH_MARK} FROM outreach_mails WHERE round_id = ?1) = ?4 AND EXISTS (SELECT 1 FROM outreach_mails WHERE round_id = ?1 AND state = 'planned') RETURNING id`, id, user.email, at, String(sent.plan || '')), log('Outreach round started')]);
    if (!done.results.length) fail(409, 'The round has changed since you looked at it, or it holds no email that may go. Look at it again.');
  } else if (act === 'stop') {
    const [done] = await batch(db, [stmt(db, "UPDATE outreach_rounds SET state = 'stopped', stopped_by = ?2, stopped_at = ?3 WHERE id = ?1 AND state = 'running' RETURNING id", id, user.email, at), log('Outreach round stopped')]);
    if (!done.results.length) fail(409, 'This round does not run.');
  } else {
    const [done] = await batch(db, [stmt(db, "UPDATE outreach_rounds SET state = 'running', stopped_by = NULL, stopped_at = NULL WHERE id = ? AND state = 'stopped' RETURNING id", id), log('Outreach round started')]);
    if (!done.results.length) fail(409, 'This round was not stopped.');
  }
  return json(await outreachRoundView(env, id));
}

// ---------- Handing out ----------
// The one statement that lets an email go. Everything a switch, a limit or a list can say stands in its WHERE, so two mailboxes that ask in the same moment cannot both win, and
// nothing goes out between a Stop and the next question. by hand: a person takes it instead of the helper, and only the hours and the mailbox's own limits are left out.
const OUTREACH_FIRM = '(x.site = outreach_mails.site OR x.company_key = outreach_mails.company_key)';
function outreachTake(db, mail, { at, act, settings, customer, byHand, hash, limit }) {
  const first = mail.step === 1, ours = mail.step > 2, test = mail.step === 0, letter = first || mail.step === 2;
  const when = ["outreach_mails.id = :id", byHand ? "outreach_mails.state IN ('planned', 'held') AND COALESCE(outreach_mails.why, '') NOT IN ('Same name, look')" : "outreach_mails.state = 'planned'", 'outreach_mails.candidate_id = :customer',
    'NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = :customer)'];
  if (!test) when.push("EXISTS (SELECT 1 FROM crm_settings s WHERE s.key = 'outreach_switch' AND json_extract(s.value, '$.on') = 1)", 'EXISTS (SELECT 1 FROM applydesk_autopilot p WHERE p.candidate_id = :customer AND p.running = 1 AND p.outreach_json IS :json)',
    "EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id = :customer AND p.mode = 'active')", `NOT ${outreachStopSql('outreach_mails.email', "COALESCE(outreach_mails.site, '')")}`, 'NOT EXISTS (SELECT 1 FROM crm_suppressions s WHERE s.email_hash = :hash)');
  if (!byHand) when.push("NOT EXISTS (SELECT 1 FROM outreach_mails o WHERE o.candidate_id = :customer AND o.by_hand = 0 AND (o.state = 'sending' OR (o.state = 'unsure' AND o.why IS NULL)))",
    '(outreach_mails.not_before IS NULL OR outreach_mails.not_before <= :at)', '(SELECT COUNT(*) FROM outreach_mails o WHERE o.taken_at >= :day AND o.by_hand = 0) < :perDay');
  if (!byHand && letter) when.push('NOT EXISTS (SELECT 1 FROM outreach_mails o WHERE o.candidate_id = :customer AND o.step > 0 AND o.by_hand = 0 AND o.taken_at > :apart)', '(SELECT COUNT(*) FROM outreach_mails o WHERE o.candidate_id = :customer AND o.by_hand = 0 AND o.step > 0 AND o.taken_at >= :day) < :limit',
    "NOT EXISTS (SELECT 1 FROM automation_state s WHERE s.key = 'outreach-stop:' || :customer)");
  if (letter) when.push(byHand ? "(outreach_mails.round_id IS NULL OR EXISTS (SELECT 1 FROM outreach_rounds r WHERE r.id = outreach_mails.round_id AND r.state = 'running'))" : `EXISTS (SELECT 1 FROM outreach_rounds r WHERE r.id = outreach_mails.round_id AND r.state = 'running' AND r.started_at >= :started)`,
    `EXISTS (SELECT 1 FROM hiring_contacts h WHERE h.id = outreach_mails.contact_id AND h.email = outreach_mails.email AND h.company_domain = outreach_mails.site AND ${OUTREACH_READY} AND COALESCE(h.rest_until, '') <= :at${first ? " AND COALESCE(h.last_mail_at, '') < :since" : ''})`, '(outreach_mails.known = 1 OR :everybody = 1)');
  if (first) when.push(`(SELECT COUNT(*) FROM (SELECT x.email FROM (SELECT email, company_domain AS site, company_key, last_mail_at AS day FROM hiring_contacts) x WHERE x.day >= :firm AND ${OUTREACH_FIRM} AND x.email <> outreach_mails.email COLLATE NOCASE
      UNION SELECT x.email FROM outreach_mails x WHERE x.taken_at >= :firm AND x.step = 1 AND x.state IN ('sending', 'unsure', 'sent', 'bounced') AND ${OUTREACH_FIRM} AND x.email <> outreach_mails.email)) < 2`,
  `NOT EXISTS (SELECT 1 FROM outreach_mails x WHERE x.candidate_id = :customer AND x.taken_at >= :firm AND x.step = 1 AND x.state IN ('sending', 'unsure', 'sent', 'bounced') AND ${OUTREACH_FIRM} AND x.id <> outreach_mails.id)`,
  `NOT EXISTS (SELECT 1 FROM outreach_mails x WHERE x.email = outreach_mails.email AND x.step > 0 AND x.taken_at >= :since AND x.state IN ('sending', 'unsure', 'sent', 'bounced') AND x.id <> outreach_mails.id)`);
  if (letter && mail.kind === 'applied') when.push(`EXISTS (SELECT 1 FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.id = outreach_mails.match_id AND a.status = 'submitted' AND m.withdrawn_at IS NULL AND m.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM employer_mails e WHERE e.application_id = a.id AND e.answer IS NOT NULL AND e.answer NOT IN ('receipt', 'nothing')))`);
  if (letter && mail.kind === 'role') when.push(OUTREACH_JOB_OPEN);
  if (mail.step === 2) when.push("EXISTS (SELECT 1 FROM outreach_mails o WHERE o.id = outreach_mails.parent_id AND o.state = 'sent' AND (o.answer IS NULL OR o.answer = 'away'))");
  if (ours) when.push("NOT EXISTS (SELECT 1 FROM outreach_mails o WHERE o.id = outreach_mails.parent_id AND o.answer = 'stop')");
  const values = { id: mail.id, customer: customer.id, at, act, json: customer.json, hash, day: dublinMidnight(todayInDublin(Date.parse(at))), perDay: settings.perDay, limit, apart: outreachLater(at, -OUTREACH_APART), started: outreachDaysAgo(at, OUTREACH_START_DAYS), since: outreachDaysAgo(at, settings.rest), firm: outreachDaysAgo(at, OUTREACH_FIRM_DAYS), everybody: settings.everybody ? 1 : 0, hand: byHand ? 1 : 0, email: mail.email };
  return [stmt(db, ...workQuery(`UPDATE outreach_mails SET state = 'sending', act = :act, taken_at = :at, updated_at = :at, why = NULL, by_hand = :hand, before_json = (SELECT json_object('last', h.last_mail_at, 'rest', h.rest_until) FROM hiring_contacts h WHERE h.email = outreach_mails.email) WHERE ${when.join(' AND ')} RETURNING id`, values)),
    ...(letter ? [stmt(db, ...workQuery('UPDATE hiring_contacts SET last_mail_at = :at WHERE email = :email AND EXISTS (SELECT 1 FROM outreach_mails m WHERE m.id = :id AND m.act = :act)', values))] : [])];
}
// It never left: the person's rest goes back to what it was, or the second try would block itself.
const outreachGiveBack = (db, id, act) => stmt(db, `UPDATE hiring_contacts SET last_mail_at = (SELECT json_extract(m.before_json, '$.last') FROM outreach_mails m WHERE m.id = ?1), rest_until = (SELECT json_extract(m.before_json, '$.rest') FROM outreach_mails m WHERE m.id = ?1)
  WHERE email = (SELECT m.email FROM outreach_mails m WHERE m.id = ?1 AND m.act = ?2 AND m.step IN (1, 2) AND m.before_json IS NOT NULL AND m.taken_at = hiring_contacts.last_mail_at)`, id, act);

// What a query cannot compare: names of companies, the line behind the result, the day the mailbox was connected. Returns why the email may not go, or ''. for good: it never will.
async function outreachStill(env, mail, customer, may, at, byHand) {
  if (mail.step === 0) return null;
  const why = outreachLeftOut(customer, may);
  if (why) return { why, wait: true };
  if (!byHand && customer.waits) return { why: customer.waits, wait: true };
  if (mail.step > 2) return null;
  const kept = outreachKeptOut(customer, { company: mail.company, key: mail.company_key, site: mail.site });
  if (kept) return { why: 'Left out for this customer: ' + kept };
  if (customer.own.result && mail.body.includes(customer.own.result) && !customer.result) return { why: 'The sentence about the best result stands in no confirmed fact any more', hold: true };
  if (mail.kind !== 'applied') {
    const apps = await all(stmt(env.DB, OUTREACH_APPS_SQL, JSON.stringify([customer.id])));
    if (apps.filter(outreachAppOpen).some((app) => (outreachAppSite(app) && outreachAppSite(app) === mail.site) || hcCompanyKey(app.company) === mail.company_key)) return { why: 'The customer has an open application there now' };
  }
  return null;
}
// A helper of version 1 answers an email of its own to itself, so it gets the second email without the conversation.
const outreachMailFor = (env, mail, customer, at) => ({ id: mail.id, act: mail.act, to: mail.email, subject: mail.subject, text: mail.body, name: customer.name, thread: mail.step > 2 || (mail.step === 2 && Number(customer.helperVersion) >= 2) ? mail.thread_id || undefined : undefined, follow: mail.step === 2 || undefined, since: at, sendBefore: outreachLater(at, OUTREACH_TAKE), ...(mail.cv_id ? { cv: automationOrigin(env) + '/api/mailbox/cv/' + mail.id } : {}) });

// The helper of one mailbox asks for its next email. At most 8 calls: two reads together, up to two tries, and what an older email needs.
async function outreachNext(env, mailbox, at) {
  const db = env.DB, id = mailbox.candidateId, day = dublinMidnight(todayInDublin(Date.parse(at))), { one, list } = readTogether(db);
  if (!mailbox.canSend || !sameMailbox(mailbox.provenAddress, mailbox.address)) return null;
  const [setting, row, stuck, due, count, may] = await Promise.all([list(OUTREACH_SETTINGS_SQL), one(OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', id),
    one("SELECT id, act, email, subject, taken_at AS takenAt, state FROM outreach_mails WHERE candidate_id = ?1 AND by_hand = 0 AND (state = 'sending' OR (state = 'unsure' AND why IS NULL)) ORDER BY taken_at LIMIT 1", id),
    list(`SELECT m.*, r.state AS round, r.started_at AS startedAt FROM outreach_mails m LEFT JOIN outreach_rounds r ON r.id = m.round_id WHERE m.candidate_id = ?1 AND m.state = 'planned' AND (m.not_before IS NULL OR m.not_before <= ?2) AND (m.step IN (0, 3) OR m.step > 3 OR r.state = 'running')
      ORDER BY m.step IN (1, 2), m.step = 1, COALESCE(m.not_before, r.started_at, m.made_at), m.made_at, m.id LIMIT 3`, id, at),
    one(`SELECT (SELECT COUNT(*) FROM outreach_mails WHERE taken_at >= ?2 AND by_hand = 0) AS allToday, (SELECT COUNT(*) FROM outreach_mails WHERE candidate_id = ?1 AND by_hand = 0 AND step > 0 AND taken_at >= ?2) AS mine, (SELECT MAX(taken_at) FROM outreach_mails WHERE candidate_id = ?1 AND by_hand = 0 AND step > 0) AS last,
      (SELECT MIN(sent_at) FROM outreach_mails WHERE candidate_id = ?1 AND by_hand = 0 AND step IN (1, 2)) AS firstSent, (SELECT COUNT(*) FROM outreach_mails WHERE candidate_id = ?1 AND state = 'bounced' AND taken_at >= ?3) AS bounces`, id, day, outreachDaysAgo(at, OUTREACH_WARM_DAYS)), applydeskEligibleFor(db, [id])]);
  const settings = outreachSettingsOf(setting), soon = outreachLater(at, 60);
  // An email without a report is asked about before anything else, and nothing else leaves meanwhile. It is never handed out again by itself.
  if (stuck) {
    if (stuck.takenAt > outreachLater(at, -OUTREACH_SILENT)) return { askAgainAt: outreachLater(stuck.takenAt, OUTREACH_SILENT + 1) };
    if (stuck.state === 'sending') await stmt(db, "UPDATE outreach_mails SET state = 'unsure', updated_at = ?2 WHERE id = ?1 AND state = 'sending'", stuck.id, at).run();
    return { look: { id: stuck.id, act: stuck.act, to: stuck.email, subject: stuck.subject, since: stuck.takenAt }, askAgainAt: outreachLater(at, 15) };
  }
  const letters = due.filter((mail) => mail.step === 1 || mail.step === 2), quick = due.filter((mail) => !letters.includes(mail)), open = outreachOpen(at, settings);
  // The next opening, but never longer than 12 hours: a helper that is not heard from counts as silent.
  const morning = outreachOpening(at), calm = [outreachLater(at, 12 * 60), outreachLater(morning, outreachMinute(id, morning.slice(0, 10)))].sort()[0];
  if (!quick.length && (!settings.on || !row || !letters.length)) return { askAgainAt: open ? soon : calm };
  const customer = outreachCustomer(row, at), limit = settings.perMailbox === 10 && !(count.firstSent && count.firstSent <= outreachDaysAgo(at, OUTREACH_WARM_DAYS) && !count.bounces) ? 5 : settings.perMailbox;
  let ready = quick;
  if (!quick.length) {
    if (!open || count.mine >= limit) return { askAgainAt: calm };
    if (count.allToday >= settings.perDay) return { askAgainAt: calm };
    if (count.last && count.last > outreachLater(at, -OUTREACH_APART)) return { askAgainAt: outreachLater(count.last, OUTREACH_APART) };
    // Everybody gets a turn: when the places that are left today are needed by mailboxes that can send and waited longer, this one waits an hour.
    const before = await stmt(db, ...workQuery(`SELECT COUNT(*) AS n FROM job_inboxes i JOIN applydesk_autopilot p ON p.candidate_id = i.candidate_id AND p.running = 1 WHERE i.candidate_id <> :id AND i.helper_heard_at >= :heard AND i.helper_since <= :old AND i.heard_at >= :silent
        AND COALESCE(p.outreach_json ->> '$.yesOn', '') <> '' AND COALESCE(p.outreach_json ->> '$.on', 1) = 1 AND NOT EXISTS (SELECT 1 FROM automation_state s WHERE s.key = 'outreach-stop:' || i.candidate_id) AND EXISTS (SELECT 1 FROM outreach_mails m JOIN outreach_rounds r ON r.id = m.round_id
        WHERE m.candidate_id = i.candidate_id AND m.state = 'planned' AND (m.not_before IS NULL OR m.not_before <= :at) AND r.state = 'running') AND COALESCE((SELECT MAX(o.taken_at) FROM outreach_mails o WHERE o.candidate_id = i.candidate_id AND o.step > 0 AND o.by_hand = 0), '') < :last`, { id, at, heard: applydeskHoursAgo(at, 14), old: outreachDaysAgo(at, OUTREACH_NEW_DAYS), silent: outreachDaysAgo(at, JOBS_SILENT_DAYS), last: count.last || '' })).first();
    if (before.n >= settings.perDay - count.allToday) return { askAgainAt: soon };
    ready = letters;
  }
  for (const mail of ready.slice(0, 2)) {
    const late = mail.step === 1 ? mail.startedAt < outreachDaysAgo(at, OUTREACH_START_DAYS) : mail.step === 2 && mail.not_before < outreachDaysAgo(at, OUTREACH_LATE_DAYS);
    const no = late ? { why: 'Too late: it waited too long' } : await outreachStill(env, mail, customer, may.get(id), at, false);
    if (no?.wait) return { askAgainAt: open ? soon : calm };
    if (no) { await stmt(db, 'UPDATE outreach_mails SET state = ?3, why = ?2, updated_at = ?4 WHERE id = ?1 AND state = \'planned\'', mail.id, no.why, no.hold ? 'held' : 'stopped', at).run(); continue; }
    if ((await forgetOurs(env)).has(mail.email.toLowerCase()) && mail.step > 0) { await stmt(db, "UPDATE outreach_mails SET state = 'stopped', why = 'This is one of us', updated_at = ?2 WHERE id = ?1 AND state = 'planned'", mail.id, at).run(); continue; }
    mail.act = crypto.randomUUID();
    const [took] = await batch(db, outreachTake(db, mail, { at, act: mail.act, settings, customer, byHand: false, hash: await recHash(mail.email), limit }));
    if (took.results.length) return { mail: outreachMailFor(env, mail, customer, at), askAgainAt: outreachLater(at, OUTREACH_APART) };
    await outreachWhyNot(db, mail, at, await recHash(mail.email));
  }
  return { askAgainAt: open ? outreachLater(at, OUTREACH_APART) : calm };
}
// An email the statement refused does not stand in the way of the next one. One that never may go is stopped. A first email that only waits (its person rests) is tried again on the next
// working day, and a second email is given up: after a week of waiting it would come out of nowhere.
async function outreachWhyNot(db, mail, at, hash) {
  if (mail.step === 0) return;
  const never = `(${outreachStopSql('outreach_mails.email', "COALESCE(outreach_mails.site, '')")} OR EXISTS (SELECT 1 FROM crm_suppressions s WHERE s.email_hash = :hash))`;
  const over = `NOT EXISTS (SELECT 1 FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.id = outreach_mails.match_id AND a.status = 'submitted' AND m.withdrawn_at IS NULL AND m.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM employer_mails e WHERE e.application_id = a.id AND e.answer IS NOT NULL AND e.answer NOT IN ('receipt', 'nothing')))`;
  await batch(db, [stmt(db, ...workQuery(`UPDATE outreach_mails SET state = 'stopped', why = CASE WHEN ${never} THEN 'Do not contact' WHEN outreach_mails.kind = 'applied' AND outreach_mails.step < 3 AND ${over} THEN 'The application is over or has an answer'
      WHEN outreach_mails.kind = 'role' AND outreach_mails.step < 3 AND NOT ${OUTREACH_JOB_OPEN} THEN 'The job is closed' ELSE 'The person is not in the list any more, or has answered' END, updated_at = :at
    WHERE id = :id AND state = 'planned' AND (${never} OR (outreach_mails.step < 3 AND (NOT EXISTS (SELECT 1 FROM hiring_contacts h WHERE h.id = outreach_mails.contact_id AND h.email = outreach_mails.email AND ${OUTREACH_READY})
      OR (outreach_mails.kind = 'applied' AND ${over})
      OR (outreach_mails.kind = 'role' AND NOT ${OUTREACH_JOB_OPEN}) OR (outreach_mails.step = 2 AND EXISTS (SELECT 1 FROM outreach_mails o WHERE o.id = outreach_mails.parent_id AND (o.state = 'bounced' OR o.answer NOT IN ('away')))))))`, { id: mail.id, at, hash })),
    stmt(db, "UPDATE outreach_mails SET not_before = ?2 WHERE id = ?1 AND state = 'planned' AND step = 1", mail.id, outreachOpening(at)),
    stmt(db, "UPDATE outreach_mails SET state = 'stopped', why = 'The person rests, or a limit stood in the way', updated_at = ?2 WHERE id = ?1 AND state = 'planned' AND step = 2", mail.id, at)]);
}

// ---------- What happened to an email ----------
// It left, with Gmail's number as the proof, or a person says so. Only the first report counts: it plans the follow-up, writes the log and closes the day to follow up. A late "sent" wins over
// everything but itself, also when somebody said meanwhile that it never left: act stays from the first hand-out.
async function outreachSent(env, id, customerId, { at, gmailId = null, threadId = null, rfcId = null, by = null }) {
  const db = env.DB, [done] = await batch(db, [stmt(db, `UPDATE outreach_mails SET state = 'sent', why = NULL, sent_at = COALESCE(taken_at, ?3), taken_at = COALESCE(taken_at, ?3), gmail_id = COALESCE(?4, gmail_id), thread_id = COALESCE(?5, thread_id), rfc_id = COALESCE(?6, rfc_id), changed_by = COALESCE(?7, changed_by), updated_at = ?3
      WHERE id = ?1 AND candidate_id = ?2 AND state NOT IN ('sent', 'bounced') AND act IS NOT NULL RETURNING *`, id, customerId, at, gmailId, threadId, rfcId, by),
  trackActivity(db, by ? 'staff' : 'system', by ? { id: by, email: by } : applydeskSystem(), 'Outreach email sent', id, at, { candidateId: customerId, afterWrite: true })]);
  const mail = done.results[0];
  if (!mail || mail.step === 0) return Boolean(mail);
  const writes = [stmt(db, "UPDATE hiring_contacts SET last_mail_at = MAX(COALESCE(last_mail_at, ''), ?2) WHERE email = ?1", mail.email, mail.sent_at)];
  if (mail.step === 1 && mail.kind === 'applied') writes.push(stmt(db, "UPDATE applications SET follow_up_on = NULL WHERE match_id = ?1 AND follow_up_on IS NOT NULL", mail.match_id),
    stmt(db, "UPDATE staff_tasks SET status = 'done', done_at = ?2, updated_at = ?2 WHERE match_id = ?1 AND status <> 'done' AND created_by = 'applydesk' AND substr(title, 1, 11) = 'Follow up: '", mail.match_id, at));
  if (mail.step === 1 && !mail.by_hand) {
    const settings = await outreachSettings(db);
    if (settings.follow) writes.push(...await outreachFollow(env, mail, settings, at));
  }
  await batch(db, writes);
  return true;
}
async function outreachFollow(env, mail, settings, at) {
  const db = env.DB, [row, contact] = await Promise.all([stmt(db, OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', mail.candidate_id).first(), stmt(db, `SELECT ${OUTREACH_CONTACT} FROM hiring_contacts h WHERE h.email = ? AND h.shelf IS NULL`, mail.email).first()]);
  if (!row || !contact) return [];
  const customer = outreachCustomer(row, at), token = randomWord(32, MAILBOX_LETTERS), day = outreachDay(todayInDublin(Date.parse(mail.sent_at))), link = automationOrigin(env) + '/w/' + token, wording = outreachWordingOf(settings, 'follow', customer.id);
  const last = outreachLastLines({ firm: { name: settings.firm, legal: settings.legal, address: settings.address }, sourceUrl: contact.sourceUrl, sourceOn: contact.sourceOn, link });
  const body = outreachFill({ ...wording, subject: '' }, { first: contact.kind === 'inbox' ? '' : outreachFirstName(contact.firstName, contact.fullName), day, subject: mail.subject, name: customer.name, mailbox: customer.mailbox }).body + last;
  const wrong = outreachCheck({ subject: mail.subject, body }, { step: 2, last, lines: [day, mail.subject, customer.name], names: [mail.subject, mail.company], mailbox: customer.mailbox, links: [link] });
  return [stmt(db, `INSERT OR IGNORE INTO outreach_mails (id, round_id, candidate_id, contact_id, email, company, company_key, site, kind, step, known, match_id, job_id, parent_id, subject, body, reason, state, why, not_before, thread_id, token, made_at, updated_at)
      SELECT ?2, round_id, candidate_id, contact_id, email, company, company_key, site, kind, 2, known, match_id, job_id, id, subject, ?3, 'No answer to the first email', ?4, ?5, ?6, thread_id, ?7, ?8, ?8 FROM outreach_mails WHERE id = ?1 AND state = 'sent' AND round_id IS NOT NULL AND (answer IS NULL OR answer = 'away')`,
    mail.id, crypto.randomUUID(), body, wrong.length ? 'held' : 'planned', wrong[0] || null, outreachOpening(mail.sent_at, settings.follow), token, at)];
}
// One mailbox stops until a person has looked. Its lead gets one task.
async function outreachStopMailbox(env, customerId, why, at) {
  const [new_] = await batch(env.DB, [stmt(env.DB, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO NOTHING RETURNING key', 'outreach-stop:' + customerId, why.slice(0, 300), at), trackActivity(env.DB, 'system', applydeskSystem(), 'Outreach mailbox stopped', customerId, at, { candidateId: customerId, afterWrite: true })]);
  if (new_.results.length) await applydeskKeyedTask(env, env.DB, at, 'outreach-stopped:' + customerId + ':' + at.slice(0, 10), 'A job mailbox stopped sending', why + ' Open the customer, tab Overview, card "HR emails". Look into the mailbox, then press "Send again".', todayInDublin(), { customer: customerId });
}
async function outreachReport(env, mailbox, report, at) {
  const db = env.DB, text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null), id = text(report?.id, 100), act = text(report?.act, 100), result = report?.result;
  if (!id) return;
  const mail = await stmt(db, 'SELECT id, step, state, act, tries, parent_id AS parent FROM outreach_mails WHERE id = ? AND candidate_id = ?', id, mailbox.candidateId).first();
  // An id of another customer, or one that is gone: refused.
  if (!mail) return;
  if (result === 'sent') { await outreachSent(env, id, mailbox.candidateId, { at, gmailId: text(report.gmailId, 200), threadId: text(report.threadId, 200), rfcId: text(report.rfcId, 500) }); return; }
  // Everything else must speak of the hand-out that is still open: an old report changes nothing.
  if (mail.act !== act || !['sending', 'unsure'].includes(mail.state)) return;
  const set = (state, why, more = '') => stmt(db, `UPDATE outreach_mails SET state = ?3, why = ?4, updated_at = ?5${more} WHERE id = ?1 AND act = ?2 AND state IN ('sending', 'unsure')`, id, act, state, why, at);
  if (result === 'not-found') { await set('unsure', 'It is not in Sent. Did it leave? Look into the mailbox.').run(); return; }
  if (result === 'answered') { await batch(db, [outreachGiveBack(db, id, act), set('stopped', 'Somebody has answered in the conversation')]); return; }
  if (result === 'refused') { await batch(db, [outreachGiveBack(db, id, act), set('held', ('Google did not take it. ' + (text(report.error, 200) || '')).trim())]); return; }
  if (result !== 'late' && result !== 'never-began' && result !== 'limit') return;
  await batch(db, [outreachGiveBack(db, id, act), mail.tries >= 2 ? set('held', 'It did not leave three times') : set('planned', null, ', tries = tries + 1, taken_at = NULL')]);
  if (result === 'limit') await outreachStopMailbox(env, mailbox.candidateId, 'Google says the limit for sending is reached.', at);
}
// A code pasted into the wrong mailbox: nothing leaves, and the lead hears it once a day at most.
const outreachWrongMailbox = (env, candidateId, at) => applydeskKeyedTask(env, env.DB, at, 'outreach-wrong:' + candidateId + ':' + at.slice(0, 10), 'The helper sits in the wrong mailbox', 'The helper of this customer runs in another Google account. Nothing is sent. Open the customer, Account, "Job mailbox", and connect it again in the right one.', todayInDublin(), { customer: candidateId });
// The CV of an email that this mailbox is sending in this moment, and no other file.
async function outreachCvFile(env, box, id) {
  const mail = await stmt(env.DB, "SELECT m.cv_id AS cv, v.filename FROM outreach_mails m JOIN candidate_cvs v ON v.id = m.cv_id AND v.candidate_id = m.candidate_id WHERE m.id = ? AND m.candidate_id = ? AND m.state = 'sending'", id, box.id).first();
  const file = mail && await env.BUCKET?.get(cvKey(mail.cv));
  if (!file) fail(404, 'Not found.');
  return new Response(file.body, { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${mail.filename.replace(/[^\w. -]+/g, '_')}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

// ---------- One email, by a person ----------
async function outreachMailAct(request, env, user, id) {
  const db = env.DB, sent = await readJson(request, 20000), at = now(), mail = await stmt(db, 'SELECT * FROM outreach_mails WHERE id = ?', id).first() || fail(404, 'This email was not found.');
  const { act } = sent, view = async () => json({ mail: await stmt(db, `SELECT ${OUTREACH_MAIL_VIEW} WHERE m.id = ?`, id).first() });
  user.tracked = true;
  if (!mail.candidate_id) fail(409, 'This customer was deleted.');
  const lost = 'This email has changed. Look at it again.', open = ['planned', 'held'].includes(mail.state);
  if (act === 'leave-out') {
    const done = await stmt(db, "UPDATE outreach_mails SET state = 'stopped', why = 'Left out', changed_by = ?2, updated_at = ?3 WHERE id = ?1 AND state IN ('planned', 'held') RETURNING id", id, user.email, at).first();
    return done ? view() : fail(409, lost);
  }
  if (act === 'tick' || act === 'text') {
    if (!open || mail.updated_at !== sent.version) fail(409, lost);
    const round = mail.round_id && await outreachRound(db, mail.round_id);
    const [row, names] = await Promise.all([stmt(db, OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', mail.candidate_id).first(), outreachNamesOf(db)]), customer = outreachCustomer(row, at), cut = mail.body.lastIndexOf('\n\n--\n'), last = mail.body.slice(cut);
    const role = mail.match_id ? await stmt(db, `SELECT m.role, m.url, ${SENT_DAY} AS day FROM matches m LEFT JOIN applications a ON a.match_id = m.id WHERE m.id = ?`, mail.match_id).first() : mail.job_id ? await stmt(db, 'SELECT title AS role, url FROM job_finds WHERE id = ?', mail.job_id).first() : null;
    const subject = act === 'text' ? field(sent.subject, 'Subject', 200, true) : mail.subject, body = act === 'text' ? String(sent.body || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() + last : mail.body;
    if (body.length > 8000) fail(422, 'The text is too long.');
    const wrong = outreachCheck({ subject, body }, { step: mail.step, last, lines: [customer.result, role?.role, mail.company, outreachDay(role?.day), customer.name, mail.step === 2 ? mail.body.slice(0, cut) : ''], names: [outreachRole(role?.role), mail.company], mailbox: customer.mailbox, links: [role?.url, last.match(/https?:\/\/\S+/)?.[0]], others: outreachNames(names.filter((one) => one.id !== customer.id).map((one) => one.name)), file: mail.cv_id });
    if (wrong.length) fail(422, wrong.join('. ') + '.');
    // An email without a round is only ever sent by hand: it stays held.
    const kept = await stmt(db, 'UPDATE outreach_mails SET subject = ?2, body = ?3, state = ?4, why = NULL, changed_by = ?5, updated_at = ?6 WHERE id = ?1 AND state IN (\'planned\', \'held\') AND updated_at = ?7 RETURNING id', id, subject, body, round || mail.step > 2 ? 'planned' : 'held', user.email, at, mail.updated_at).first();
    return kept ? view() : fail(409, lost);
  }
  if (act === 'by-hand') {
    if (!open) fail(409, lost);
    const [row, settings, may] = await Promise.all([stmt(db, OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', mail.candidate_id).first(), outreachSettings(db), applydeskEligibleFor(db, [mail.candidate_id])]), customer = outreachCustomer(row, at);
    if (!settings.on) fail(409, OUTREACH_OFF);
    const no = await outreachStill(env, mail, customer, may.get(mail.candidate_id), at, true);
    if (no) fail(409, no.why + '.');
    if ((await forgetOurs(env)).has(mail.email.toLowerCase())) fail(409, 'This is one of us.');
    const [took] = await batch(db, outreachTake(db, mail, { at, act: crypto.randomUUID(), settings, customer, byHand: true, hash: await recHash(mail.email), limit: 0 }));
    if (!took.results.length) fail(409, 'This email may not go now: a limit, the list of people we never write to, a round that does not run, or it is on its way already.');
    return view();
  }
  if (act === 'was-sent' || act === 'not-sent') {
    if (!(mail.state === 'unsure' || (mail.state === 'sending' && (mail.by_hand || mail.taken_at < outreachLater(at, -OUTREACH_SILENT))))) fail(409, lost);
    if (act === 'was-sent') await outreachSent(env, id, mail.candidate_id, { at, by: user.email });
    else await batch(db, [outreachGiveBack(db, id, mail.act), stmt(db, "UPDATE outreach_mails SET state = 'held', why = 'It did not leave, says ' || ?3, taken_at = NULL, by_hand = 0, changed_by = ?3, updated_at = ?4 WHERE id = ?1 AND act = ?2 AND state IN ('sending', 'unsure')", id, mail.act, user.email, at)]);
    return view();
  }
  fail(422, 'Choose what to do.');
}
// "By role": the same email for one sent application and one contact, to look at and to send by hand. No round, so no mailbox ever sends it.
async function outreachMailNew(request, env, user) {
  const db = env.DB, sent = await readJson(request, 1000), at = now(), { role, contact } = await hcRoleAndContact(db, sent);
  const there = await stmt(db, `SELECT ${OUTREACH_MAIL_VIEW} WHERE m.match_id = ?1 AND m.email = ?2 AND m.step = 1 AND m.state <> 'stopped' ORDER BY m.made_at DESC LIMIT 1`, role.matchId, contact.email).first();
  if (there) return json({ mail: there });
  const [row, settings, names, person] = await Promise.all([stmt(db, OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', role.candidateId).first(), outreachSettings(db), outreachNamesOf(db), stmt(db, `SELECT ${OUTREACH_CONTACT} FROM hiring_contacts h WHERE h.id = ? AND ${OUTREACH_READY}`, contact.id).first()]);
  if (!settings.firm || !settings.address) fail(409, 'First an owner writes the name and address of the firm in Control, HR outreach. They stand under every email.');
  if (!person) fail(409, 'This person may not be written to yet: open People and fill what is missing.');
  const customer = outreachCustomer(row, at);
  if (!customer.name) fail(409, 'The customer has no name.');
  const mail = outreachMake({ env, customer, what: { kind: 'applied', contact: person, app: { matchId: role.matchId, role: role.role, day: role.appliedAt.slice(0, 10) }, known: true, certain: true }, settings, choice: { cv: 'never' }, taken: [], others: outreachNames(names.filter((one) => one.id !== customer.id).map((one) => one.name)) });
  Object.assign(mail, { state: 'held', why: mail.why || 'To send by hand' });
  await stmt(db, OUTREACH_INSERT, JSON.stringify([mail]), null, at, user.email).run();
  user.tracked = true;
  return json({ mail: await stmt(db, `SELECT ${OUTREACH_MAIL_VIEW} WHERE m.id = ?`, mail.id).first() }, 201);
}

// ---------- One customer's card, and the switches ----------
async function outreachCustomerView(env, id) {
  const db = env.DB, at = now(), [row, counts, facts, settings, box] = await Promise.all([stmt(db, OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', id).first(), outreachCounts(db, { customer: id }), stmt(db, 'SELECT confirmed_text AS text FROM customer_facts WHERE candidate_id = ?', id).first(), outreachSettings(db),
    stmt(db, 'SELECT COALESCE((SELECT helper_address FROM job_inboxes WHERE candidate_id = ?1 AND helper_key_hash IS NOT NULL), (SELECT address FROM job_mailboxes WHERE candidate_id = ?1 AND disconnected_at IS NULL)) AS address', id).first()]);
  if (!row) fail(404, 'This customer was not found.');
  const one = outreachCustomer(row, at);
  return { id, name: one.name, on: one.on, yesOn: one.own.yesOn || null, result: one.own.result || '', from: one.own.from || '', resultLost: one.resultLost, employer: one.employer, leaveOut: outreachList(one.own.leaveOut).join('\n'), version: one.own.version || 0, waits: one.waits, stopped: row.stopped || null, mailbox: box?.address || '', counts, sendingOn: settings.on,
    lines: String(facts?.text || '').split('\n').map((line) => outreachLine(line.replace(/^[\s*#-]+/, ''), 400)).filter((line) => /\d/.test(line) && line.length > 15).slice(0, 40) };
}
async function outreachCustomerSave(request, env, user, id) {
  const db = env.DB, sent = await readJson(request, 6000), at = now(), row = await stmt(db, OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', id).first() || fail(404, 'This customer was not found.'), own = jsonOr(row.json, {}) || {};
  if (row.running == null) fail(409, 'ApplyJet was never started for this customer. Start it first.');
  const next = { on: sent.on !== false, yesOn: null, result: field(sent.result, 'Best result', 200), from: field(sent.from, 'Line of the facts', 400), employer: field(sent.employer, 'Works now at', 120), leaveOut: outreachList(sent.leaveOut).slice(0, 40), by: user.email, at, version: (own.version || 0) + 1 };
  if (sent.yesOn) { calendarDate(sent.yesOn, 'The day of the written yes is not a day.'); next.yesOn = sent.yesOn; }
  if (next.yesOn > todayInDublin()) fail(422, 'The day of the written yes is still to come.');
  if (next.result) {
    const facts = (await stmt(db, 'SELECT confirmed_text AS text FROM customer_facts WHERE candidate_id = ?', id).first())?.text || '';
    if (!/^I\b/.test(next.result) || !/[.]$/.test(next.result)) fail(422, 'Write the best result as one sentence that begins with "I" and ends with a full stop.');
    if (!next.from || !facts.includes(next.from)) fail(422, 'Choose the line of the confirmed facts that the sentence comes from.');
    const known = new Set(next.from.match(/\d+/g) || []), number = (next.result.match(/\d+/g) || []).find((one) => !known.has(one));
    if (number) fail(422, 'The number ' + number + ' does not stand in the line of the facts.');
    const wrong = outreachCheck({ subject: 'x', body: next.result }, { step: 1, lines: [next.from], mailbox: row.mailbox });
    if (wrong.length) fail(422, wrong.join('. ') + '.');
  } else next.from = '';
  const [done] = await batch(db, [stmt(db, 'UPDATE applydesk_autopilot SET outreach_json = ?2 WHERE candidate_id = ?1 AND outreach_json IS ?3 RETURNING candidate_id', id, JSON.stringify(next), sent.version === (own.version || 0) ? row.json : '{"version":"old"}'), trackActivity(db, 'staff', user, 'Outreach settings of a customer changed', id, at, { candidateId: id, afterWrite: true, details: { on: next.on } })]);
  if (!done.results.length) fail(409, 'Somebody changed this in the meantime. Look at it again.');
  return json(await outreachCustomerView(env, id));
}
async function outreachGoOn(env, user, id) {
  const [done] = await batch(env.DB, [stmt(env.DB, 'DELETE FROM automation_state WHERE key = ? RETURNING key', 'outreach-stop:' + id), trackActivity(env.DB, 'staff', user, 'Outreach mailbox may send again', id, now(), { candidateId: id, afterWrite: true })]);
  if (!done.results.length) fail(409, 'This mailbox was not stopped.');
  return json(await outreachCustomerView(env, id));
}
const outreachSwitch = (db, value, by, at) => stmt(db, "INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('outreach_switch', ?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at", JSON.stringify(value), by, at);
async function outreachStopAll(env, user) {
  const db = env.DB, at = now();
  await batch(db, [outreachSwitch(db, { on: false, by: user.email, at }, user.email, at), trackActivity(db, 'staff', user, 'Outreach sending stopped', 'outreach', at)]);
  return json({ stopped: true, onTheirWay: await all(stmt(db, `SELECT ${OUTREACH_MAIL_VIEW} WHERE m.state = 'sending' AND m.by_hand = 0 AND m.taken_at >= ?`, outreachLater(at, -OUTREACH_TAKE))) });
}
async function outreachAllow(request, env, user) {
  const db = env.DB, sent = await readJson(request, 1000), at = now(), settings = await outreachSettings(db);
  if (!['privacy', 'solicitor', 'test'].every((tick) => sent[tick] === true)) fail(422, 'Tick all three: the privacy page is live, the solicitor has answered about the licence, and the test email arrived.');
  if (!settings.firm || !settings.address) fail(409, 'First write the name and address of the firm.');
  await batch(db, [outreachSwitch(db, { on: true, by: user.email, at, ticks: ['privacy', 'solicitor', 'test'] }, user.email, at), trackActivity(db, 'staff', user, 'Outreach sending allowed', 'outreach', at)]);
  return json(await outreachHome(env));
}
async function outreachSettingsSave(request, env, user) {
  const db = env.DB, sent = await readJson(request, 20000), at = now(), next = { firm: field(sent.firm, 'Name of the firm', 120), legal: field(sent.legal, 'Legal form and number', 120), address: field(sent.address, 'Address', 200), everybody: sent.everybody === true, mornings: sent.mornings === true, wordings: {} };
  for (const [key, choices] of Object.entries(OUTREACH_CHOICES)) next[key] = choices.includes(sent[key]) ? sent[key] : fail(422, 'Choose one of the values.');
  for (const kind of Object.keys(OUTREACH_WORDINGS)) next.wordings[kind] = OUTREACH_WORDINGS[kind].map((standard, index) => {
    const own = sent.wordings?.[kind]?.[index] || {}, out = {};
    for (const key of ['subject', 'body']) { const text = key === 'subject' ? outreachLine(own.subject, 120) : String(own.body || '').replace(/\r\n?/g, '\n').trim().slice(0, 1200); if (text && text !== standard[key]) out[key] = text; }
    const words = (out.subject || '') + ' ' + (out.body || ''), strange = (words.match(/\{(\w+)\}/g) || []).find((one) => !['{role}', '{company}', '{day}', '{advert}', '{field}', '{place}', '{result}', '{subject}'].includes(one));
    if (strange) fail(422, strange + ' is no field.');
    const wrong = outreachCheck({ subject: 'x', body: words.replace(/\{\w+\}/g, 'word') }, { step: 1, lines: [] });
    if (words.trim() && wrong.length) fail(422, wrong.join('. ') + '.');
    return out;
  });
  const [done] = await batch(db, [stmt(db, `INSERT INTO crm_settings (key, value, updated_by, updated_at) SELECT 'outreach', ?1, ?2, ?3 WHERE ?4 = COALESCE((SELECT updated_at FROM crm_settings WHERE key = 'outreach'), '')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at RETURNING key`, JSON.stringify(next), user.email, at, String(sent.version || '')), trackActivity(db, 'staff', user, 'Outreach settings changed', 'outreach', at, { afterWrite: true })]);
  if (!done.results.length) fail(409, 'Somebody changed the settings in the meantime. Look at them again.');
  return json(await outreachHome(env));
}
// The owner's test: one email from a chosen mailbox, only to the address the owner is logged in with. It counts in no number and puts nobody on a list.
async function outreachTest(request, env, user) {
  const db = env.DB, sent = await readJson(request, 1000), at = now(), id = field(sent.customer, 'Customer', 200, true), [row, settings] = await Promise.all([stmt(db, OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', id).first(), outreachSettings(db)]);
  if (!row) fail(404, 'This customer was not found.');
  if (!row.helper) fail(409, 'This customer has no connected job mailbox.');
  if (!settings.firm || !settings.address) fail(409, 'First write the name and address of the firm.');
  const token = randomWord(32, MAILBOX_LETTERS), last = outreachLastLines({ firm: { name: settings.firm, legal: settings.legal, address: settings.address }, sourceUrl: '', sourceOn: '', link: automationOrigin(env) + '/w/' + token });
  await batch(db, [stmt(db, "UPDATE outreach_mails SET state = 'stopped', why = 'A newer test' WHERE step = 0 AND candidate_id = ? AND state = 'planned'", id),
    stmt(db, "INSERT INTO outreach_mails (id, candidate_id, email, company, kind, step, subject, body, reason, state, token, made_at, changed_by, updated_at) VALUES (?1, ?2, ?3, 'Test', 'test', 0, 'test of the job mailbox', ?4, 'Test by an owner', 'planned', ?5, ?6, ?3, ?6)", crypto.randomUUID(), id, user.email, 'Hello,\n\nThis is a test. Answer "no" and look at it in Answers.\n\n' + (row.name || '') + last, token, at), trackActivity(db, 'staff', user, 'Outreach test asked for', id, at, { candidateId: id })]);
  return json({ planned: true });
}

// ---------- The page ----------
// asked: customers that somebody ticked on another page. They are in the list with their reason also when nothing runs for them.
async function outreachHome(env, asked = '') {
  const db = env.DB, at = now(), ticked = JSON.stringify(String(asked || '').split(',').filter(Boolean).slice(0, OUTREACH_CUSTOMERS)), { list, one } = readTogether(db), day = dublinMidnight(todayInDublin(Date.parse(at)));
  const [setting, rounds, today, waiting, people, boxes] = await Promise.all([list(OUTREACH_SETTINGS_SQL),
    list(`SELECT r.id, r.name, r.state, r.made_by AS madeBy, r.made_at AS madeAt, r.started_at AS startedAt, r.stopped_at AS stoppedAt, json_array_length(r.choice_json, '$.who') AS customers, ${OUTREACH_SUMS}, COALESCE(SUM(m.step IN (1, 2) AND m.state IN ('planned', 'held', 'sending', 'unsure')), 0) AS open
      FROM outreach_rounds r LEFT JOIN outreach_mails m ON m.round_id = r.id GROUP BY r.id ORDER BY r.made_at DESC LIMIT 50`),
    one(`SELECT COUNT(*) AS n, COALESCE(SUM(state = 'sending'), 0) AS out FROM outreach_mails WHERE taken_at >= ? AND by_hand = 0`, day), one(`SELECT COUNT(*) AS n FROM outreach_mails m WHERE ${OUTREACH_WAITS}`), one(`SELECT COUNT(*) AS n, COALESCE(SUM(${OUTREACH_READY}), 0) AS ready, (SELECT COUNT(*) FROM hiring_contact_optouts) AS never FROM hiring_contacts h WHERE h.shelf IS NULL`),
    list(OUTREACH_CUSTOMER_SQL + ` WHERE x.running = 1 OR i.helper_key_hash IS NOT NULL OR c.id IN (SELECT value FROM json_each(?1)) ORDER BY c.id NOT IN (SELECT value FROM json_each(?1)), name LIMIT ${OUTREACH_CUSTOMERS}`, ticked)]);
  const settings = outreachSettingsOf(setting), customers = boxes.map((row) => outreachCustomer(row, at)).sort((a, b) => String(a.name || a.mailbox).localeCompare(String(b.name || b.mailbox))), may = await applydeskEligibleFor(db, customers.map((one) => one.id));
  for (const one of customers) one.cannot = outreachLeftOut(one, may.get(one.id));
  // What still stands in the way of sending, in words. Each goes away by itself when it is solved.
  const can = customers.filter((one) => !one.waits), blocks = [(!settings.firm || !settings.address) && { key: 'firm', text: 'The name and address of the firm are missing. They stand under every email.' },
    !settings.on && { key: 'switch', text: 'Sending is not allowed yet' + (settings.why ? ' (' + settings.why + ')' : '') + '.' }, !can.length && { key: 'mailbox', text: 'No job mailbox can send yet.', customer: customers.find((one) => one.running === 1)?.id || null }].filter(Boolean);
  return { blocks, owners: ownerEmails(env), state: { on: settings.on, by: settings.onBy, at: settings.onAt, why: settings.why, today: today.n, perDay: settings.perDay, out: today.out, open: outreachOpen(at, settings), can: can.length, mailboxes: customers.filter((one) => one.helper).length, running: customers.filter((one) => one.running === 1).length }, settings: { ...settings, choices: OUTREACH_CHOICES }, wordings: OUTREACH_WORDINGS, kinds: OUTREACH_KINDS,
    rounds: rounds.map((row) => ({ id: row.id, name: row.name, state: row.state === 'running' && !row.open ? 'done' : row.state, madeBy: row.madeBy, madeAt: row.madeAt, startedAt: row.startedAt, stoppedAt: row.stoppedAt, customers: row.customers, counts: outreachCountsOf(row) })), waiting: waiting.n, people,
    customers: customers.map((one) => ({ id: one.id, name: one.name || one.mailbox, lead: one.lead, on: one.on, waits: one.waits, stopped: one.stopped || null, helper: Boolean(one.helper), missing: one.employer ? '' : 'employer', cannot: one.cannot, repair: outreachRepair(one.cannot || one.waits) })) };
}
// 14 days for the graphs: what was sent, answered and interested on each day. customer: only the emails of this one, and all that left.
async function outreachNumbers(env, customer) {
  const db = env.DB, today = todayInDublin(), days = Array.from({ length: 14 }, (_, index) => outreachNextDay(today, index - 13)), rows = await all(stmt(db, `SELECT m.sent_at AS sent, m.answer_at AS answered, m.answer FROM outreach_mails m WHERE ${customer ? OUTREACH_LEFT : OUTREACH_NUMBERS.sent} AND (m.sent_at >= ?1 OR m.answer_at >= ?1) AND (?2 IS NULL OR m.candidate_id = ?2)`, dublinMidnight(days[0]), customer || null));
  const on = (iso) => iso && todayInDublin(Date.parse(iso));
  return json({ days: days.map((day) => ({ day, sent: rows.filter((row) => on(row.sent) === day).length, answered: rows.filter((row) => row.answer && row.answer !== 'away' && on(row.answered) === day).length, interested: rows.filter((row) => row.answer === 'interested' && on(row.answered) === day).length })) });
}

async function outreachStaffRoute(request, env, url, user) {
  const found = /^\/api\/staff\/outreach(?:\/([a-z-]+)(?:\/([^/]+)(?:\/([a-z-]+))?)?)?$/.exec(url.pathname);
  if (!found) return null;
  const [, part = '', raw, act = ''] = found, id = raw && decodePath(raw), way = request.method + ' ' + part + (raw ? '/x' : '') + (act ? '/' + act : '');
  switch (way) {
    case 'GET ': return json(await outreachHome(env, url.searchParams.get('customers')));
    case 'GET numbers': return outreachNumbers(env, url.searchParams.get('customer'));
    case 'GET people': return outreachPeople(env, url);
    case 'PATCH people': return outreachPeopleFill(request, env, user);
    case 'POST uploads': return outreachUpload(request, env, user);
    case 'POST uploads/x': return id === 'undo' ? outreachUndo(request, env, user) : fail(404, 'Not found.');
    case 'POST never': return outreachNever(request, env, user);
    case 'DELETE never': return outreachNeverBack(request, env, user);
    case 'POST rounds': return outreachRoundNew(request, env, user);
    case 'GET rounds/x': return json(await outreachRoundView(env, id, Math.max(0, Math.min(20, Number(url.searchParams.get('page')) || 0))));
    case 'DELETE rounds/x': return outreachRoundAct(request, env, user, id, 'delete');
    case 'POST rounds/x/plan': return outreachPlan(env, user, id);
    case 'POST rounds/x/start': case 'POST rounds/x/stop': case 'POST rounds/x/go': return outreachRoundAct(request, env, user, id, act);
    case 'GET mails': return outreachMailList(env, url);
    case 'POST mails': return outreachMailNew(request, env, user);
    case 'PATCH mails/x': return outreachMailAct(request, env, user, id);
    case 'GET answers': return outreachAnswers(env, url);
    case 'POST answers/x': return outreachDecide(request, env, user, id);
    case 'GET customers/x': return json(await outreachCustomerView(env, id));
    case 'PUT customers/x': return outreachCustomerSave(request, env, user, id);
    case 'POST customers/x/go-on': return outreachGoOn(env, user, id);
    case 'POST stop-all': return outreachStopAll(env, user);
    case 'POST allow': return outreachAllow(request, env, user);
    case 'POST test': return outreachTest(request, env, user);
    case 'PUT settings': return outreachSettingsSave(request, env, user);
    default: return fail(405, 'This is not possible here.');
  }
}
