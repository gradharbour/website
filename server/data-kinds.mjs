// Operations > Database: the kinds of data the site keeps, one entry each (docs/DATABASE-PAGE.md). data-page.mjs reads them and does the rest, so a new table that
// people should find there is one entry here. In every SQL piece r is the record, and c, p, ap and d are the customer it belongs to (CUSTOMER_NAME_JOINS).
//   group, name, one     where it stands, its name, and the name of one of them: "Website messages", "website message" (as the log and the page say it)
//   area, need, page     whose screens hear of a change (LIVE_AREAS, live.mjs): the area, who may hear it, and whether the customer's own page shows it
//   table, id, number    the table and its key ('id'); number: the key is a number
//   join, base           other tables a list needs, and which rows of the table are meant, when not all of them
//   by, email, phone     whom a record is about: the condition on c, an address, a number. Without all three it is about nobody
//   at, title, sub       when it came (never empty), its name, and one line about it. person: the title is somebody's name. titles: words for a title that is a code
//   state, states        what it stands at, and the words and the colour of each state
//   find                 what the search looks through
//   keeps                how long it is kept, when a rule of the site removes it by itself. For an account: what counts in each place (use, archived, deleted)
//   fields, more         what the opened record shows: [label, column, kind of value]; more: columns that are worked out for it (r only)
//   text, thread         its long text, and the messages under it as [at, who, text]
//   links                what hangs on it: a kind and the condition on r there, with ?1 for the number of this record
//   edit, editIf         what may be changed: column: [label, kind of value, most letters or the choices, needed, what stands there when it is empty]; and when
//   touch, also, note    a change also moves updated_at; other columns that follow from it; more statements that belong to it
//   shelf                true: it can be archived and deleted. 'delete': only deleted, 'archive': only archived. 'churn': kept, churned (which is its "archive") or deleted. 'leave': an account, which
//                        goes with everything
//   mark, put, days      an account without a service has no shelf in its own table: mark tells where it stands, put gives the statements for each act ({ before, count, after }: the middle one
//                        says how many), and days is how long a deletion can be taken back. leave: an owner may let it go at once, as a customer. guard: who is never deleted here
//   stop                 when that has to wait: [condition on r, what to do first, the act or the acts it is for; without them for "archive" and "delete"]
//   fixed                why nothing can be changed, archived or deleted here
//   moves                an act moves updated_at too: something else tells by it that the list is another one
//   out                  the statements for what goes with it at once when it is archived or deleted; ids is a JSON list
//   gone                 the statements that remove it for good (its row, when it does not say); ids is a JSON list, night: its days in the bin are over
const DP_GROUPS = [['people', 'People'], ['messages', 'Messages'], ['emails', 'Emails'], ['jobs', 'Jobs'], ['files', 'Files'], ['team', 'Team']];

const DP_CUSTOMER = 'c.id = r.candidate_id';
// Who has a service, or had one, is a customer. An account that never had one stands in a list of its own.
const DP_SERVED = accountServed('r.id');
const DP_LEAVING = 'EXISTS (SELECT 1 FROM service_deletion_requests x WHERE x.candidate_id = r.id)';
const dpLeaves = (what) => `(SELECT ${what} FROM service_deletion_requests x WHERE x.candidate_id = r.id)`;
const DP_CHURNED = "r.standing IS 'churned'", DP_KEPT = `r.standing IS 'kept' AND NOT ${DP_LEAVING}`;
const dpDay = (day) => `CAST(substr(${day}, 9, 2) AS INTEGER) || ' ' || substr('JanFebMarAprMayJunJulAugSepOctNovDec', substr(${day}, 6, 2) * 3 - 2, 3) || ' ' || substr(${day}, 1, 4)`; // 27 Jan 2027
const dpAgo = (days) => `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${days} days')`;
const DP_TEAMMATE = 'This is the account of a teammate, so it is not deleted here.';
const DP_ROLE = 'LEFT JOIN matches m ON m.id = r.match_id';
const DP_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const dpOf = (email) => `c.email = ${email} COLLATE NOCASE`;
const dpOwn = (email) => `${DP_CUSTOMER} OR (r.candidate_id IS NULL AND ${dpOf(email)})`; // filed under a customer, else found by the address
const dpIn = 'IN (SELECT value FROM json_each(?1))';
const dpLong = (days) => (days % 365 ? days + ' days' : days === 365 ? 'a year' : days / 365 + ' years');
const dpBin = (db, table, ids, id = 'id') => stmt(db, `DELETE FROM ${table} WHERE ${id} ${dpIn} AND shelf = 'deleted'`, ids);

const DP_KINDS = {
  // ---------- People ----------
  customer: { group: 'people', name: 'Customers', one: 'customer', table: 'candidates', by: 'c.id = r.id', email: 'r.email', at: 'r.created_at', base: DP_SERVED, person: true, title: `COALESCE(${CUSTOMER_NAME}, r.email)`,
    sub: "concat_ws(' · ', r.email, p.target_roles, p.location)",
    state: `CASE WHEN ${DP_LEAVING} THEN 'leaving' WHEN EXISTS (SELECT 1 FROM customer_services x WHERE x.candidate_id = r.id AND x.removed_at IS NULL AND x.expires_on >= date('now')) THEN 'service' ELSE 'over' END`,
    states: { service: ['Has a service', 'good'], over: ['Service over', 'muted'], leaving: ['Being deleted', 'bad'] },
    find: ['r.email', CUSTOMER_NAME, 'p.location', 'p.target_roles', 'p.skills'],
    more: `(SELECT group_concat(DISTINCT service) FROM customer_services WHERE candidate_id = r.id AND removed_at IS NULL) AS services, (SELECT mode FROM application_permissions WHERE candidate_id = r.id) AS mode,
      (SELECT location FROM candidate_profiles WHERE candidate_id = r.id) AS location, (SELECT target_roles FROM candidate_profiles WHERE candidate_id = r.id) AS roles`,
    fields: [['Email', 'email', 'email'], ['Account since', 'created_at', 'when'], ['Wants to work in', 'location'], ['Looks for', 'roles'], ['Services', 'services', 'services'], ['Applications', 'mode', 'words'], ['Responsible', 'lead_email', 'staff']],
    shelf: 'leave', fixed: 'A customer is changed in their own window. An account cannot be archived: when it goes, everything of theirs goes with it.' },
  account: { group: 'people', name: 'Accounts without a service', one: 'account', area: 'other', page: true, table: 'candidates', by: 'c.id = r.id', email: 'r.email', at: 'r.created_at', base: 'NOT ' + DP_SERVED, person: true, title: `COALESCE(${CUSTOMER_NAME}, r.email)`,
    sub: `concat_ws(' · ', 'Goes on ' || (SELECT ${dpDay('x.goes_on')} FROM service_deletion_requests x WHERE x.candidate_id = r.id), r.email, p.target_roles, p.location)`,
    state: `COALESCE(${dpLeaves("COALESCE(x.how, 'asked')")}, CASE WHEN ${DP_CHURNED} THEN CASE r.standing_by WHEN 'self' THEN 'left' ELSE 'churned' END WHEN r.standing = 'kept' THEN 'kept' WHEN r.created_at >= ${dpAgo(30)} THEN 'new' WHEN ${accountUsedOn('r')} >= date('now', '-30 days') THEN 'used' WHEN ${accountUsedOn('r')} >= date('now', '-182 days') THEN 'month' ELSE 'half' END)`,
    states: { new: ['New', 'info'], used: ['Used this month', 'good'], month: ['Unused for a month', 'warn'], half: ['Unused for 6 months', 'muted'], kept: ['Kept', 'good'], churned: ['Churned', 'muted'], left: ['They left', 'muted'],
      self: ['They deleted it', 'bad'], team: ['Our team deleted it', 'bad'], asked: ['Asked us to delete it', 'bad'] },
    find: ['r.email', CUSTOMER_NAME, 'p.location', 'p.target_roles', 'p.skills'],
    more: `(SELECT location FROM candidate_profiles WHERE candidate_id = r.id) AS location, (SELECT target_roles FROM candidate_profiles WHERE candidate_id = r.id) AS roles, (SELECT filename FROM candidate_cvs WHERE candidate_id = r.id) AS cv,
      CASE WHEN ${mailTipsAgreed('r.email')} THEN 'agreed' WHEN r.tips = 'no' THEN 'said-no' ELSE 'no-answer-yet' END AS tips_say,
      COALESCE(${dpLeaves('x.requested_at')}, r.standing_at) AS shelf_at, CASE WHEN ${DP_LEAVING} THEN ${dpLeaves('x.by_email')} ELSE r.standing_by END AS shelf_by, ${dpLeaves('x.goes_on')} AS goes_on,
      CASE WHEN ${DP_LEAVING} THEN COALESCE(${dpLeaves('x.how')}, 'asked') WHEN r.standing_by = 'self' THEN 'left' ELSE 'churned' END AS how, CASE WHEN ${DP_KEPT} THEN r.standing_by END AS kept_by, CASE WHEN ${DP_KEPT} THEN r.standing_at END AS kept_at`,
    fields: [['Email', 'email', 'email'], ['Signed up', 'created_at', 'when'], ['Last used', 'used_on', 'day'], ['Wants to work in', 'location'], ['Looks for', 'roles'], ['Their CV', 'cv'], ['Tips and offers by email', 'tips_say', 'words'], ['Responsible', 'lead_email', 'staff'], ['Kept by', 'kept_by', 'staff'], ['Kept on', 'kept_at', 'when']],
    shelf: 'churn', leave: true, days: ACCOUNT_DAYS, mark: `CASE WHEN ${DP_LEAVING} THEN 'deleted' WHEN ${DP_CHURNED} THEN 'archived' END`, put: accountDecides,
    guard: async (env) => { const team = await teamAccounts(env); return ({ email }) => (team.has(String(email).toLowerCase()) ? DP_TEAMMATE : ''); },
    stop: [[`${dpLeaves('x.how')} = 'self'`, 'They deleted the account themselves. Only they can keep it, in their own dashboard.', ['keep', 'restore']],
      [`${DP_LEAVING} AND ${dpLeaves('x.goes_on')} IS NULL`, 'They asked us to delete their data. Press “Delete account for good…”.', ['keep', 'restore']],
      [`${DP_CHURNED} AND r.standing_by = 'self' AND NOT ${DP_LEAVING}`, 'They left by themselves, and are back as soon as they log in.', ['keep', 'restore']],
      [DP_KEPT, 'It is kept already.', 'keep'], [`r.standing IS NULL AND NOT ${DP_LEAVING}`, 'It is in use already.', 'restore']],
    keeps: { use: 'Nothing goes by itself: your team decides.', archived: 'Out of the daily lists and without automatic emails. Their data stays.', deleted: `Each goes for good after ${ACCOUNT_DAYS} days, with an email before.` },
    fixed: 'They never had a service. When an account goes, everything of theirs goes with it.' },
  lead: { group: 'people', name: 'Leads', one: 'lead', area: 'messages', need: 'bookings', table: 'funnel_leads', by: dpOf('r.email'), email: 'r.email', at: 'r.created_at', person: true, title: 'r.name', sub: "concat_ws(' · ', r.target_role, r.email, r.phone)",
    state: 'r.status', states: { new: ['New', 'info'], contacted: ['Contacted', 'info'], call_booked: ['Call booked', 'warn'], converted: ['Customer', 'good'], closed: ['Closed', 'muted'] },
    find: ['r.name', 'r.email', 'r.phone', 'r.target_role'], keeps: `Deleted ${dpLong(KEEP_LEADS_DAYS)} after the last change, but for those who became customers.`,
    fields: [['Email', 'email', 'email'], ['Phone', 'phone', 'phone'], ['Looks for', 'target_role'], ['Country', 'country', 'countries'], ['Permission to work', 'visa_type', 'words'], ['Until', 'permission_end', 'day'],
      ['What stands in the way', 'blocker', 'words'], ['Service we named', 'recommended_service', 'services'], ['Score', 'score'], ['CV score', 'cv_score'], ['Form', 'source', 'words'], ['Tips by email', 'marketing_opt_in', 'yes'],
      ['Came', 'created_at', 'when'], ['Quote sent', 'quote_sent_at', 'when']],
    links: { website: 'r.id = (SELECT enquiry_id FROM funnel_leads WHERE id = ?1)', call: 'r.lead_id = ?1', draft: 'r.lead_id = ?1' },
    edit: { name: ['Name', 'line', 120, true], phone: ['Phone', 'phone', 40], target_role: ['Looks for', 'line', 160, true] }, touch: true, shelf: true },
  contact: { group: 'people', name: 'Contacts', one: 'contact', area: 'other', table: 'crm_people', by: DP_CUSTOMER, email: 'r.email', at: 'r.created_at', base: 'r.merged_into IS NULL', person: true,
    title: "COALESCE(NULLIF(trim(r.first_name || ' ' || r.last_name), ''), r.email)", sub: "concat_ws(' · ', r.job_title, (SELECT w.name FROM crm_companies w WHERE w.id = r.company_id), r.email)",
    state: 'r.kind', states: { graduate: ['Graduate', 'info'], employer: ['Employer', 'info'], partner: ['Partner', 'good'], other: ['Other', 'muted'] },
    find: ['r.first_name', 'r.last_name', 'r.email', 'r.phone', 'r.job_title', 'r.city', 'r.tags'], more: '(SELECT name FROM crm_companies WHERE id = r.company_id) AS company',
    fields: [['Email', 'email', 'email'], ['Phone', 'phone', 'phone'], ['Job title', 'job_title'], ['Company', 'company'], ['City', 'city'], ['LinkedIn', 'linkedin_url', 'link'], ['Stage', 'lifecycle', 'words'], ['Lead', 'lead_status', 'words'],
      ['Belongs to', 'owner_email', 'staff'], ['Came from', 'source', 'words'], ['May be written to', 'consent', 'words'], ['Do not contact', 'do_not_contact', 'yes'], ['Tags', 'tags', 'list'], ['Last contact', 'last_activity_at', 'when'], ['Added', 'created_at', 'when']],
    links: { company: 'r.id = (SELECT company_id FROM crm_people WHERE id = ?1)' },
    thread: "SELECT x.occurred_at AS at, x.created_by AS who, trim(x.subject || char(10) || x.body) AS text FROM crm_activities x WHERE x.person_id = ?1",
    edit: { first_name: ['First name', 'line', 80, false, ''], last_name: ['Last name', 'line', 80, false, ''], phone: ['Phone', 'phone', 40], job_title: ['Job title', 'line', 120], city: ['City', 'line', 80] }, touch: true,
    note: (db, id, words, user, at) => recLog(db, { kind: 'edit', subject: 'Edited', body: 'Changed ' + words, personId: id, user, at }), shelf: true,
    stop: [['EXISTS (SELECT 1 FROM candidates x WHERE x.id = r.candidate_id)', 'This is a customer. The contact goes with their account.'],
      ['r.do_not_contact = 1', 'Nobody may write to this person, and the record keeps that promise. Archive it instead.', 'delete']],
    gone: async (db, ids, { user, at }) => {
      const rows = await all(stmt(db, `SELECT email FROM crm_people WHERE merged_into ${dpIn} OR (id ${dpIn} AND shelf = 'deleted')`, ids));
      return [stmt(db, `DELETE FROM mailing_sends WHERE person_id IN (SELECT id FROM crm_people WHERE id ${dpIn} AND shelf = 'deleted')`, ids), // which marketing email they got
        stmt(db, `DELETE FROM crm_people WHERE merged_into ${dpIn}`, ids), dpBin(db, 'crm_people', ids), // an import does not bring them back (crm-records.mjs)
        stmt(db, "INSERT OR IGNORE INTO crm_suppressions (email_hash, reason, created_by, created_at) SELECT value, 'erased', ?2, ?3 FROM json_each(?1)", JSON.stringify(await Promise.all(rows.map((row) => recHash(row.email.toLowerCase())))), user, at)];
    } },
  company: { group: 'people', name: 'Companies', one: 'company', area: 'other', table: 'crm_companies', at: 'r.created_at', base: 'r.merged_into IS NULL', title: 'r.name', sub: "concat_ws(' · ', r.domain, r.industry, r.city)",
    state: 'r.kind', states: { employer: ['Employer', 'info'], university: ['University', 'info'], agency: ['Agency', 'info'], partner: ['Partner', 'good'], other: ['Other', 'muted'] },
    find: ['r.name', 'r.domain', 'r.industry', 'r.city'], fields: [['Website', 'website', 'link'], ['Domain', 'domain'], ['LinkedIn', 'linkedin_url', 'link'], ['Industry', 'industry'], ['Size', 'size'], ['City', 'city'], ['Belongs to', 'owner_email', 'staff'],
      ['Came from', 'source', 'words'], ['Added', 'created_at', 'when']],
    links: { contact: 'r.company_id = ?1' }, thread: "SELECT x.occurred_at AS at, x.created_by AS who, trim(x.subject || char(10) || x.body) AS text FROM crm_activities x WHERE x.company_id = ?1",
    edit: { name: ['Name', 'line', 160, true], industry: ['Industry', 'line', 80], city: ['City', 'line', 80] }, touch: true,
    note: (db, id, words, user, at) => recLog(db, { kind: 'edit', subject: 'Edited', body: 'Changed ' + words, companyId: id, user, at }), shelf: true,
    stop: [['EXISTS (SELECT 1 FROM crm_people x WHERE x.company_id = r.id AND x.merged_into IS NULL AND x.shelf IS NULL)', 'People of this company are in Contacts. Archive or delete them first.', 'delete']],
    gone: (db, ids) => [stmt(db, `DELETE FROM crm_companies WHERE merged_into ${dpIn}`, ids), dpBin(db, 'crm_companies', ids)] },
  hr: { group: 'people', name: 'HR contacts', one: 'HR contact', area: 'queue', table: 'hiring_contacts', email: 'r.email', at: 'r.created_at', person: true, title: "COALESCE(NULLIF(trim(r.full_name), ''), r.email)", sub: "concat_ws(' · ', r.title, r.company, r.email)",
    state: 'r.kind', states: { hr: ['HR', 'info'], talent: ['Talent', 'info'], 'hiring-manager': ['Hiring manager', 'info'], inbox: ['Company inbox', 'muted'], other: ['Other', 'muted'] },
    find: ['r.full_name', 'r.email', 'r.company', 'r.title', 'r.tag'], keeps: `Deleted ${dpLong(RETENTION.hiringContactDays)} after the last change, one from an upload that nobody wrote to after ${dpLong(OUTREACH_KEEP.unwritten)}.`,
    fields: [['Email', 'email', 'email'], ['Title', 'title'], ['Company', 'company'], ['Domain', 'company_domain'], ['Country', 'country', 'countries'], ['Function', 'job_function', 'words'], ['Address', 'verification', 'words'], ['Tag', 'tag'], ['Note', 'note'],
      ['Seen on', 'source_url', 'link'], ['Seen', 'source_on', 'day'], ['Last email to them', 'last_mail_at', 'when'], ['Rests until', 'rest_until', 'day'], ['Added', 'created_at', 'when']],
    links: { hrmail: 'r.email = (SELECT email FROM hiring_contacts WHERE id = ?1) COLLATE NOCASE', job: "r.status = 'open' AND r.company = (SELECT company FROM hiring_contacts WHERE id = ?1) COLLATE NOCASE" },
    edit: { full_name: ['Name', 'line', 120], title: ['Title', 'line', 120], company: ['Company', 'line', 160, true], tag: ['Tag', 'line', 60], note: ['Note', 'text', 300] }, touch: true,
    also: (set) => ({ ...('full_name' in set ? { first_name: null } : {}), ...('company' in set ? { company_key: hcCompanyKey(set.company) || null } : {}) }), shelf: true },
  call: { group: 'people', name: 'Calls', one: 'call', area: 'messages', need: 'bookings', table: 'intro_calls', by: dpOwn('r.email'), email: 'r.email', at: 'r.starts_at', person: true, title: 'r.name',
    sub: "concat_ws(' · ', CASE r.kind WHEN 'session' THEN '1-on-1 session' ELSE 'First call' END, r.email)",
    state: 'r.status', states: { booked: ['Booked', 'warn'], done: ['Showed up', 'good'], no_show: ['No-show', 'bad'], cancelled: ['Cancelled', 'muted'] }, find: ['r.name', 'r.email', 'r.phone'],
    keeps: `A first call is deleted ${dpLong(KEEP_LEADS_DAYS)} later, but for those who became customers.`,
    fields: [['Starts', 'starts_at', 'when'], ['Minutes', 'duration_min'], ['Email', 'email', 'email'], ['Phone', 'phone', 'phone'], ['Meeting', 'meet_url', 'link'], ['Given to', 'assignee_email', 'staff'], ['Booked', 'created_at', 'when'], ['Cancelled', 'cancelled_at', 'when'],
      ['Settled by', 'done_by', 'staff']],
    links: { website: 'r.id = (SELECT enquiry_id FROM intro_calls WHERE id = ?1)', lead: 'r.id = (SELECT lead_id FROM intro_calls WHERE id = ?1)' },
    edit: { name: ['Name', 'line', 120, true], phone: ['Phone', 'phone', 40] }, shelf: true,
    stop: [[`r.status = 'booked' AND r.starts_at > ${DP_NOW}`, 'This call is still to come. Cancel it first: Messages > Website, “Cancel call” under “More”.']] },
  signup: { group: 'people', name: 'Early sign-ups', one: 'early sign-up', area: 'other', table: 'early_access_signups', id: 'rowid', number: true, by: dpOf('r.email'), email: 'r.email', at: 'r.created_at', title: 'r.email', sub: "'Asked to hear when we open'",
    find: ['r.email'], fields: [['Email', 'email', 'email'], ['Signed up', 'created_at', 'when']], shelf: true },

  // ---------- Messages ----------
  website: { group: 'messages', name: 'Website messages', one: 'website message', area: 'messages', need: 'bookings', table: 'public_enquiries', by: dpOf('r.reply_email'), email: 'r.reply_email', at: 'r.created_at', person: true,
    title: "COALESCE(NULLIF(trim(r.customer_name), ''), r.reply_email, 'Nobody named')", sub: 'r.message', state: "CASE WHEN r.spam_status = 'spam' THEN 'spam' ELSE r.workflow_status END",
    states: { new: ['New', 'info'], replied: ['Replied', 'good'], closed: ['Closed', 'muted'], spam: ['Spam', 'bad'] }, find: ['r.customer_name', 'r.reply_email', 'r.message'], keeps: `Deleted after ${dpLong(RETENTION_DAYS)}.`,
    fields: [['Email', 'reply_email', 'email'], ['Came', 'created_at', 'when'], ['Came from', 'source', 'words'], ['Answered', 'replied_at', 'when'], ['Answered by', 'replied_by', 'staff'], ['Given to', 'assignee_email', 'staff']], text: 'message',
    links: { lead: 'r.enquiry_id = ?1', call: 'r.enquiry_id = ?1', mail: 'r.enquiry_id = ?1', task: 'r.enquiry_id = ?1' },
    edit: { customer_name: ['Name', 'line', 120], reply_email: ['Email', 'email', 254] }, shelf: true,
    stop: [[`EXISTS (SELECT 1 FROM intro_calls x WHERE x.enquiry_id = r.id AND x.status = 'booked' AND x.starts_at > ${DP_NOW})`, 'A call of this person is still to come. Cancel it first: Messages > Website, “Cancel call” under “More”.']] },
  support: { group: 'messages', name: 'Customers’ messages', one: 'customer message', area: 'messages', page: true, table: 'support_messages', by: DP_CUSTOMER, at: 'r.created_at', person: true, title: `COALESCE(${CUSTOMER_NAME}, c.email)`, sub: 'r.message',
    state: "CASE WHEN r.reply IS NOT NULL OR EXISTS (SELECT 1 FROM support_replies x WHERE x.message_id = r.id) THEN 'answered' ELSE 'waiting' END", states: { waiting: ['Waiting', 'warn'], answered: ['Answered', 'good'] },
    find: ['r.message', 'r.reply', 'c.email', CUSTOMER_NAME], more: "(SELECT m.role || ', ' || m.company FROM matches m WHERE m.id = r.match_id) AS role",
    fields: [['Came', 'created_at', 'when'], ['About', 'role'], ['Answered', 'replied_at', 'when'], ['Given to', 'assignee_email', 'staff']], text: 'message',
    thread: 'SELECT x.created_at AS at, x.actor_email AS who, x.reply AS text FROM support_replies x WHERE x.message_id = ?1',
    links: { mail: 'r.support_message_id = ?1', role: 'r.id = (SELECT match_id FROM support_messages WHERE id = ?1)' }, shelf: true,
    gone: (db, ids) => [stmt(db, `UPDATE inbound_mail SET support_message_id = NULL WHERE support_message_id ${dpIn}`, ids), stmt(db, `DELETE FROM support_replies WHERE message_id ${dpIn}`, ids), dpBin(db, 'support_messages', ids)] },
  mail: { group: 'messages', name: 'Support emails', one: 'support email', area: 'messages', table: 'inbound_mail', by: dpOwn('r.from_address'), email: 'r.from_address', at: 'r.received_at',
    title: "COALESCE(NULLIF(trim(r.subject), ''), 'No subject')", sub: "concat_ws(' · ', r.from_address, r.body)", state: 'r.status', states: { accepted: ['Received', 'good'], rejected: ['Refused', 'bad'], duplicate: ['Came twice', 'muted'] },
    find: ['r.subject', 'r.from_address', 'r.body'], keeps: `Deleted after ${dpLong(RETENTION_DAYS)}, a customer’s after ${dpLong(RETENTION.inboundCustomerDays)}.`,
    fields: [['From', 'from_address', 'email'], ['Came', 'received_at', 'when'], ['Attachments, not kept', 'attachments', 'some']], text: 'body',
    links: { support: 'r.id = (SELECT support_message_id FROM inbound_mail WHERE id = ?1)', website: 'r.id = (SELECT enquiry_id FROM inbound_mail WHERE id = ?1)', draft: "r.source_key = 'support-answer:' || ?1" }, shelf: true },
  chat: { group: 'messages', name: 'WhatsApp chats', one: 'WhatsApp chat', area: 'messages', need: 'bookings', table: 'wa_chats', phone: 'r.wa_id', at: 'COALESCE(r.last_in_at, r.updated_at)', person: true,
    base: "NOT (r.shelf IS 'deleted' AND r.last_in_at IS NULL)", // the bare number of somebody who said STOP is kept, and nobody can do anything with it
    title: "COALESCE(NULLIF(trim(r.name), ''), '+' || r.wa_id)", sub: '(SELECT x.body FROM wa_messages x WHERE x.chat_id = r.id ORDER BY x.created_at DESC LIMIT 1)',
    state: 'r.state', states: { waiting: ['Needs a person', 'warn'], human: ['With the team', 'info'], bot: ['Assistant', 'good'], closed: ['Closed', 'muted'] },
    find: ['r.name', 'r.wa_id'], keeps: `Its messages are deleted after ${dpLong(RETENTION.whatsappDays)}.`, fields: [['Number', 'wa_id', 'number'], ['Last message from them', 'last_in_at', 'when'], ['With', 'assigned_to', 'staff'], ['Asked for a person', 'handoff_reason', 'words'],
      ['Said STOP', 'opted_out', 'yes'], ['Began', 'created_at', 'when']],
    thread: "SELECT x.created_at AS at, CASE x.direction WHEN 'in' THEN '' ELSE x.author END AS who, x.body AS text FROM wa_messages x WHERE x.chat_id = ?1", edit: { name: ['Name', 'line', 120, false, ''] }, shelf: true,
    gone: (db, ids) => forgetChatRows(db, JSON.parse(ids)) },
  reply: { group: 'messages', name: 'Inbox replies', one: 'inbox reply', area: 'queue', page: true, table: 'employer_mails', by: DP_CUSTOMER, at: 'r.received_at', join: 'LEFT JOIN applications a ON a.id = r.application_id LEFT JOIN matches m ON m.id = a.match_id',
    title: "COALESCE(NULLIF(trim(r.subject), ''), 'No subject')", sub: "concat_ws(' · ', m.company, r.sender, r.said)", state: 'r.state', states: { ask: ['To decide', 'warn'], done: ['Read', 'good'], undone: ['Taken back', 'muted'] },
    find: ['r.subject', 'r.sender', 'r.said', 'm.company', 'm.role', CUSTOMER_NAME],
    fields: [['From', 'sender'], ['Came', 'received_at', 'when'], ['It says', 'answer', 'words'], ['Decided by', 'decided_by', 'staff'], ['Decided', 'decided_at', 'when']], text: 'said',
    links: { application: 'r.id = (SELECT application_id FROM employer_mails WHERE id = ?1)', task: 'r.id = (SELECT task_id FROM employer_mails WHERE id = ?1)' }, shelf: true,
    stop: [["r.state = 'ask'", 'Nobody has decided yet what this email says. Do that first, under Messages > Inbox replies.']] },

  // ---------- Emails ----------
  draft: { group: 'emails', name: 'Emails we approve', one: 'email', area: 'messages', table: 'mail_drafts', by: dpOwn('r.to_email'), email: 'r.to_email', at: 'COALESCE(r.sent_at, r.created_at)', base: "NOT (r.shelf IS 'deleted' AND r.body = '-')", title: 'r.subject', sub: "concat_ws(' · ', r.to_email, r.body)",
    state: 'r.state', states: { draft: ['To approve', 'warn'], sending: ['On its way', 'info'], sent: ['Sent', 'good'], discarded: ['Not sent', 'muted'], failed: ['Failed', 'bad'] }, find: ['r.subject', 'r.to_email', 'r.body', CUSTOMER_NAME],
    fields: [['To', 'to_email', 'email'], ['About', 'kind', 'words'], ['Written', 'created_at', 'when'], ['Sent', 'sent_at', 'when'], ['Decided by', 'decided_by', 'staff'], ['What went wrong', 'last_error'], ['Note', 'note']], text: 'body',
    keeps: `Deleted ${dpLong(MAIL_DRAFT_KEEP_DAYS)} after it was sent or put aside.`, links: { lead: 'r.id = (SELECT lead_id FROM mail_drafts WHERE id = ?1)', mail: "'support-answer:' || r.id = (SELECT source_key FROM mail_drafts WHERE id = ?1)" },
    edit: { subject: ['Subject', 'line', 180, true], body: ['Text', 'text', 12000, true] }, editIf: ["r.state IN ('draft', 'failed')", 'Only an email that still waits for a yes can be changed.'], shelf: true,
    stop: [["r.state = 'sending'", 'This email is being sent right now. Try again in a minute.']],
    // The row says that this email was written. Without it the same one would be written again, so until its days in the bin are over only the words go ("-": they may not be empty).
    gone: (db, ids, { night }) => [night ? dpBin(db, 'mail_drafts', ids) : stmt(db, `UPDATE mail_drafts SET subject = '-', body = '-', to_email = '', note = NULL, last_error = NULL, state = 'discarded' WHERE id ${dpIn} AND shelf = 'deleted'`, ids)] },
  report: { group: 'emails', name: 'Emails to customers', one: 'email to a customer', table: 'service_mail', by: DP_CUSTOMER, at: 'COALESCE(r.sent_at, r.next_at)', title: 'r.kind', titles: (code) => dpWords(code), sub: `COALESCE(${CUSTOMER_NAME}, c.email)`,
    state: "CASE WHEN r.sent_at IS NOT NULL THEN 'sent' WHEN r.attempts >= 5 THEN 'failed' ELSE 'waits' END", states: { sent: ['Sent', 'good'], waits: ['Waits', 'info'], failed: ['Not sent', 'bad'] }, find: ['r.kind', 'c.email', CUSTOMER_NAME],
    fields: [['Sent', 'sent_at', 'when'], ['Planned for', 'next_at', 'when'], ['Tries', 'attempts', 'some']], fixed: 'It stands in the customer’s own Reports, and keeps the same email from going twice.' },
  hrmail: { group: 'emails', name: 'HR emails', one: 'HR email', area: 'queue', table: 'outreach_mails', by: DP_CUSTOMER, email: 'r.email', at: 'COALESCE(r.sent_at, r.made_at)', title: 'r.subject', sub: "concat_ws(' · ', r.company, r.email)", state: 'r.state',
    states: { planned: ['Planned', 'info'], held: ['Not ticked', 'warn'], sending: ['On its way', 'info'], unsure: ['Not certain', 'warn'], sent: ['Sent', 'good'], bounced: ['Did not arrive', 'bad'], stopped: ['Not sent', 'muted'] },
    find: ['r.subject', 'r.company', 'r.email', 'r.body', CUSTOMER_NAME], keeps: `Deleted ${dpLong(OUTREACH_KEEP.sent)} after it was sent.`,
    fields: [['To', 'email', 'email'], ['Company', 'company'], ['Written', 'made_at', 'when'], ['Sent', 'sent_at', 'when'], ['By hand', 'by_hand', 'yes'], ['Why not', 'why', 'words'], ['Answer', 'answer', 'words'], ['Answered', 'answer_at', 'when']], text: 'body',
    links: { hr: 'r.email = (SELECT email FROM outreach_mails WHERE id = ?1) COLLATE NOCASE', role: 'r.id = (SELECT match_id FROM outreach_mails WHERE id = ?1)', job: 'r.id = (SELECT job_id FROM outreach_mails WHERE id = ?1)' }, shelf: 'archive',
    fixed: 'It says what we wrote to whom, so it cannot be deleted or changed here. Its text is changed in its round, under Hiring contacts.',
    stop: [["r.state NOT IN ('sent', 'bounced', 'stopped')", 'This email still belongs to a round. Stop the round first, under Hiring contacts.']] },
  offer: { group: 'emails', name: 'Marketing emails', one: 'marketing email', table: 'mailing_sends', join: 'JOIN mailings g ON g.id = r.mailing_id', by: dpOf('r.email'), email: 'r.email', at: 'COALESCE(r.sent_at, r.made_at)', title: 'g.subject',
    sub: "concat_ws(' · ', NULLIF(r.first_name, ''), r.email)", state: "CASE WHEN r.left_at IS NOT NULL THEN 'left' WHEN r.state = 'waiting' AND g.state = 'stopped' THEN 'stopped' ELSE r.state END",
    states: { waiting: ['Waits', 'info'], sending: ['On its way', 'info'], sent: ['Sent', 'good'], left: ['Unsubscribed', 'warn'], failed: ['Not sent', 'bad'], skipped: ['Took it back', 'muted'], stopped: ['Stopped', 'muted'] }, find: ['g.subject', 'r.email', 'r.first_name'],
    more: '(SELECT body FROM mailings WHERE id = r.mailing_id) AS body, (SELECT by_email FROM mailings WHERE id = r.mailing_id) AS by_email', fields: [['To', 'email', 'email'], ['Sent', 'sent_at', 'when'], ['Unsubscribed', 'left_at', 'when'], ['Written by', 'by_email', 'staff']], text: 'body',
    keeps: `Deleted ${dpLong(MAILING_KEEP_DAYS)} after everybody had it.`, fixed: 'It says what we wrote to whom. An email is written, stopped and sent on under Growth, Email marketing.' },
  auto: { group: 'emails', name: 'Automatic emails', one: 'automatic email', table: 'crm_jobs', base: "r.kind = 'mail'", by: dpOf('r.recipient'), email: 'r.recipient', at: 'r.created_at', title: "r.topic || ' ' || r.dedupe",
    titles: (text) => crmJobLabel(text.split(' ')[0], text.slice(text.indexOf(' ') + 1)), sub: "COALESCE(r.recipient, 'The team')",
    state: "CASE WHEN r.done_at IS NULL THEN 'waits' WHEN r.error IS NOT NULL THEN 'failed' ELSE 'sent' END", states: { sent: ['Done', 'good'], waits: ['Waits', 'info'], failed: ['Failed', 'bad'] }, find: ['r.topic', 'r.recipient'], keeps: 'Deleted 30 days after it went.',
    fields: [['To', 'recipient', 'email'], ['Made', 'created_at', 'when'], ['Done', 'done_at', 'when'], ['Tries', 'attempts', 'some'], ['What went wrong', 'error']], fixed: 'The site writes these itself. The list keeps the same email from going twice.' },

  // ---------- Jobs ----------
  job: { group: 'jobs', name: 'Jobs found', one: 'job found', area: 'jobs', table: 'job_finds', number: true, base: "r.status <> 'dropped'", at: 'r.fresh_on', title: 'r.title', sub: "concat_ws(' · ', r.company, r.place, r.pay)", state: 'r.status',
    states: { open: ['Open', 'good'], closed: ['Closed', 'muted'] }, find: ['r.title', 'r.company', 'r.place', 'r.department'], keeps: 'Deleted some days after the employer last showed it. The days are set under Jobs found > Requests.',
    fields: [['Company', 'company'], ['Website', 'company_site', 'site'], ['Place', 'place'], ['Countries', 'country', 'countries'], ['Languages', 'speaks', 'languages'], ['Level', 'level', 'words'], ['Pay', 'pay'], ['Posted', 'posted_on', 'day'], ['Posted again', 'reposted_on', 'day'],
      ['Open until', 'valid_until', 'day'], ['Advert', 'url', 'link'], ['Read', 'checked_at', 'when'], ['Closed', 'closed_at', 'when'], ['Why closed', 'closed_reason']],
    links: { role: 'r.id IN (SELECT match_id FROM job_fits WHERE job_id = ?1)', hr: 'r.company = (SELECT company FROM job_finds WHERE id = ?1) COLLATE NOCASE OR r.company_domain = (SELECT company_site FROM job_finds WHERE id = ?1)' }, shelf: 'delete', moves: true,
    out: (db, ids) => [stmt(db, `DELETE FROM job_fits WHERE state = 'suggested' AND job_id ${dpIn}`, ids)], // nobody is offered it any more. Put back, it is compared again (jobsFillTick)
    fixed: 'What an employer writes is not changed here: the next reading would write it again. A deleted job stays away for as long as the employer shows it.' },
  role: { group: 'jobs', name: 'Roles for customers', one: 'role', table: 'matches', by: DP_CUSTOMER, at: 'r.created_at', join: 'LEFT JOIN applydesk_queue q ON q.match_id = r.id LEFT JOIN applications a ON a.match_id = r.id', title: 'r.role',
    sub: `concat_ws(' · ', r.company, COALESCE(${CUSTOMER_NAME}, c.email))`, state: "CASE WHEN a.id IS NOT NULL THEN 'applied' WHEN r.withdrawn_at IS NOT NULL THEN 'stopped' WHEN r.closed_at IS NOT NULL THEN 'closed' WHEN r.decision = 'declined' THEN 'declined' ELSE COALESCE(q.state, r.decision) END",
    states: { 'ready-to-decide': ['Ready to decide', 'info'], 'ready-to-apply': ['Ready to apply', 'info'], 'needs-person': ['Needs a person', 'warn'], 'waiting-customer': ['Waiting on customer', 'warn'], pending: ['Not decided', 'info'], approved: ['Approved', 'info'],
      applied: ['Applied', 'good'], reply: ['Employer replied', 'good'], declined: ['Declined', 'muted'], stopped: ['Stopped', 'muted'], closed: ['Closed', 'muted'] },
    find: ['r.role', 'r.company', 'r.location', 'c.email', CUSTOMER_NAME],
    fields: [['Company', 'company'], ['Place', 'location'], ['Advert', 'url', 'link'], ['Came from', 'source', 'words'], ['Came', 'created_at', 'when'], ['Decided', 'decided_at', 'when'], ['Why declined', 'decline_reason'], ['Closed', 'closed_at', 'when'], ['Why closed', 'closed_reason']], text: 'notes',
    links: { application: 'r.match_id = ?1', version: 'r.match_id = ?1', support: 'r.match_id = ?1', hrmail: 'r.match_id = ?1', job: 'r.id IN (SELECT job_id FROM job_fits WHERE match_id = ?1)', task: 'r.match_id = ?1' },
    fixed: 'A role is decided, changed and stopped in the customer’s window. It stays on their list, so nobody applies there twice.' },
  application: { group: 'jobs', name: 'Applications', one: 'application', table: 'applications', by: 'c.id = m.candidate_id', at: 'r.created_at', join: 'JOIN matches m ON m.id = r.match_id', title: 'm.role', sub: `concat_ws(' · ', m.company, COALESCE(${CUSTOMER_NAME}, c.email))`,
    state: 'r.status', states: { submitted: ['Applied', 'info'], interview: ['Interview', 'good'], offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'] }, find: ['m.role', 'm.company', 'c.email', CUSTOMER_NAME],
    more: '(SELECT m.company FROM matches m WHERE m.id = r.match_id) AS company, (SELECT m.url FROM matches m WHERE m.id = r.match_id) AS url',
    fields: [['Company', 'company'], ['Advert', 'url', 'link'], ['Sent on', 'submitted_on', 'day'], ['Recorded', 'created_at', 'when'], ['Recorded by', 'recorded_by', 'staff'], ['Follow up on', 'follow_up_on', 'day'], ['First interview', 'first_interview_at', 'when'], ['Offer', 'offer_terms'],
      ['Answer the offer by', 'offer_until', 'day'], ['Last change', 'updated_at', 'when']], text: 'notes',
    links: { role: 'r.id = (SELECT match_id FROM applications WHERE id = ?1)', version: 'r.id = (SELECT cv_version_id FROM applications WHERE id = ?1)', update: 'r.application_id = ?1', reply: 'r.application_id = ?1' },
    fixed: 'It is what we did for a customer, and the customer sees it. Its result and its notes are changed in the customer’s window.' },
  update: { group: 'jobs', name: 'Employer updates', one: 'employer update', table: 'application_updates', by: DP_CUSTOMER, at: 'r.received_at', join: 'LEFT JOIN applications a ON a.id = r.application_id LEFT JOIN matches m ON m.id = a.match_id', title: "COALESCE(m.company, r.sender, 'Employer')",
    sub: "concat_ws(' · ', m.role, r.subject)", state: 'r.category', states: { received: ['Received', 'info'], assessment: ['Test', 'warn'], interview: ['Interview', 'good'], offer: ['Offer', 'good'], rejection: ['Unsuccessful', 'bad'], info: ['Asks for something', 'warn'] },
    find: ['r.subject', 'r.sender', 'm.company', 'm.role', CUSTOMER_NAME], fields: [['From', 'sender'], ['Subject', 'subject'], ['Came', 'received_at', 'when'], ['Read from', 'source', 'words'], ['Added by', 'added_by', 'staff']],
    links: { application: 'r.id = (SELECT application_id FROM application_updates WHERE id = ?1)', reply: 'r.update_id = ?1' }, fixed: 'The customer sees it. A wrong one is taken back in the customer’s window, at its role.' },

  // ---------- Files ----------
  cv: { group: 'files', name: 'Customers’ own CVs', one: 'CV of a customer', table: 'candidate_cvs', by: DP_CUSTOMER, at: 'r.created_at', title: 'r.filename', sub: `COALESCE(${CUSTOMER_NAME}, c.email)`, find: ['r.filename', 'c.email', CUSTOMER_NAME],
    fields: [['File', 'filename'], ['Size', 'bytes', 'bytes'], ['Uploaded', 'created_at', 'when']], fixed: 'It is the customer’s file. A new upload in their window takes its place, and it goes with the account.' },
  version: { group: 'files', name: 'CVs we wrote', one: 'CV for a role', table: 'application_cv_versions', by: DP_CUSTOMER, at: 'r.created_at', join: DP_ROLE, title: 'r.filename', sub: `concat_ws(' · ', m.company, m.role, COALESCE(${CUSTOMER_NAME}, c.email))`,
    find: ['r.filename', 'm.company', 'm.role', 'c.email', CUSTOMER_NAME], more: "(SELECT m.role || ', ' || m.company FROM matches m WHERE m.id = r.match_id) AS role",
    fields: [['File', 'filename'], ['Role', 'role'], ['Word file', 'docx_filename'], ['Score', 'ats_score'], ['Size', 'bytes', 'bytes'], ['Written', 'created_at', 'when']], text: 'cover_letter_text',
    links: { role: 'r.id = (SELECT match_id FROM application_cv_versions WHERE id = ?1)', application: 'r.cv_version_id = ?1' }, fixed: 'It belongs to its role, as the proof of what was sent. It goes with the customer’s account.' },

  // ---------- Team ----------
  task: { group: 'team', name: 'Tasks', one: 'task', area: 'tasks', need: 'tasks', table: 'staff_tasks', by: DP_CUSTOMER, email: 'r.contact_email', at: 'r.created_at', title: 'r.title', sub: "concat_ws(' · ', r.assignee_email, r.notes)", state: 'r.status',
    states: { todo: ['To do', 'info'], doing: ['Doing', 'info'], waiting: ['Waiting', 'warn'], done: ['Done', 'good'] }, find: ['r.title', 'r.notes', 'r.contact_email', 'r.assignee_email'],
    fields: [['Given to', 'assignee_email', 'staff'], ['Due', 'due_on', 'day'], ['Priority', 'priority', 'words'], ['About', 'contact_email', 'email'], ['Made by', 'created_by', 'staff'], ['Made', 'created_at', 'when'], ['Done', 'done_at', 'when']], text: 'notes',
    thread: 'SELECT x.created_at AS at, x.author_email AS who, x.body AS text FROM staff_task_comments x WHERE x.task_id = ?1',
    links: { website: 'r.id = (SELECT enquiry_id FROM staff_tasks WHERE id = ?1)', role: 'r.id = (SELECT match_id FROM staff_tasks WHERE id = ?1)' },
    edit: { title: ['Title', 'line', 160, true], due_on: ['Due', 'day'], notes: ['Notes', 'text', 4000] }, touch: true, shelf: true,
    gone: (db, ids) => [stmt(db, `DELETE FROM staff_task_comments WHERE task_id ${dpIn}`, ids), dpBin(db, 'staff_tasks', ids)] },
  log: { group: 'team', name: 'Activity log', one: 'line of the log', table: 'staff_activity', number: true, by: DP_CUSTOMER, at: 'r.occurred_at', title: 'r.action', sub: "concat_ws(' · ', r.actor_email, r.tracking_id)", find: ['r.action', 'r.actor_email', 'r.tracking_id'],
    keeps: `Deleted after ${dpLong(RETENTION.activityDays)}.`, fields: [['Who', 'actor_email'], ['When', 'occurred_at', 'when'], ['Number', 'tracking_id']], fixed: 'The log says who did what. Nobody changes it.',
    many: '(SELECT MAX(id) FROM staff_activity) - (SELECT MIN(id) FROM staff_activity) + 1' }, // the longest table: its number without reading it
};
for (const kind of Object.values(DP_KINDS)) kind.id ??= 'id';
// The names of what happens to them in the log start like this, for the table of live.mjs.
const dpLogWords = (kind) => 'Database: ' + kind.one + ' ';
