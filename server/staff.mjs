// Staff and agent changes go to the activity log (trackActivity in common.mjs) with a tracking id.
// details.role: the role a line is about when its subject is the customer, so it stands in the timeline of the role too (role-timeline.mjs).
function auditStaff(db, user, action, subjectId, at, afterWrite = false, details = null) {
  return trackActivity(db, user.isAgent ? 'agent' : 'staff', user, action, subjectId, at, { afterWrite, details });
}

function legacyBookingAccounts(env) {
  return String(env.HIREBRIDGE_STAFF_EMAILS ?? '').split(',').map(cleanEmail).filter(Boolean);
}

// Operations roles. Owners come from GRADHARBOUR_OWNER_EMAIL (one email, or several separated by commas) and are never changed here.
// The owner grants each teammate one access, stored in booking_access (the table is older than the admin role):
//   admin        : the whole operations dashboard and every task, except team access, permanent deletion, engine switches,
//                  CRM settings, exports, publishing library entries and giving or removing a customer's paid services (admins see them)
//   applications : the Apply queue for the roles this person has or may take (apply-level.mjs), and their own tasks. Stored as role 'bookings'
//                  with access 'applications' beside it, so a version of the site that does not know the column never gives more than Bookings
//   bookings     : website messages and booking enquiries, their own tasks, plus engine status
// The role is read again on every request (with the session, account-auth.mjs), so a change or removal applies to the person's next request.
const STAFF_ROLES = ['admin', 'applications', 'bookings'];
const ROLE_CAN = {
  owner: ['ops', 'apply', 'bookings', 'service', 'audit', 'team', 'delete', 'service-control', 'settings', 'export', 'tasks', 'tasks-all', 'service-access',
    'workflow', 'knowledge', 'knowledge-publish', 'automations'],
  admin: ['ops', 'apply', 'bookings', 'service', 'audit', 'tasks', 'tasks-all', 'workflow', 'knowledge'],
  applications: ['apply', 'tasks'],
  bookings: ['bookings', 'service', 'tasks'],
};
// What each permission opens, in the words of the team. The table "What each access opens" on the Team page is made from this and from ROLE_CAN,
// so it says what the server does. A permission without a line here stops check-staff-levels.
const RIGHT_NAMES = {
  apply: 'The Apply queue: a role with its CV, letter, answers, log-in and code',
  tasks: 'Their own tasks and their own list in My work',
  bookings: 'Website messages and WhatsApp chats',
  service: 'How the service runs, to read',
  ops: 'Customers with profile, CVs, applications and messages, deciding on roles, Contacts and reports',
  'tasks-all': 'Everybody’s tasks and work, and sharing work out',
  audit: 'The activity log, the agents and a customer’s whole history',
  workflow: 'Workflow, and the runs and tests of automations',
  knowledge: 'Drafts for the library',
  'knowledge-publish': 'Publishing and archiving in the library',
  automations: 'Making and changing automations and their keys',
  'service-access': 'Giving, changing and taking away a customer’s services',
  settings: 'Settings and the values for everybody',
  export: 'Exporting messages, tasks, applications and contacts as a file',
  delete: 'Deleting: contacts, tasks, messages and everything else on the Database page, and customers with all of theirs',
  'service-control': 'The main switches, and approving that a customer’s data is deleted',
  team: 'Team access and the keys of agents',
};
const APPLY_SAYS = 'only the roles this person has or may take, while they are still to be applied for';
// One line for each permission: its name, and for each level 'yes', 'some' or 'no'. some: "apply" without the customers (apply-level.mjs).
function accessOpens() {
  const rights = [...new Set([...Object.keys(RIGHT_NAMES), ...Object.values(ROLE_CAN).flat()])];
  const has = (level, right) => (!ROLE_CAN[level].includes(right) ? 'no' : right === 'apply' && applyOnly(ROLE_CAN[level]) ? 'some' : 'yes');
  return rights.map((right) => ({ name: RIGHT_NAMES[right] || right, by: Object.fromEntries(Object.keys(ROLE_CAN).map((level) => [level, has(level, right)])), ...(right === 'apply' ? { some: APPLY_SAYS } : {}) }));
}
// The access a row of booking_access stands for, or null for a role the app does not know. Nothing else reads role and access.
const staffLevel = ({ role, access }) => (role === 'admin' ? 'admin' : role === 'bookings' ? access || 'bookings' : null);
function roleCan(role) {
  return ROLE_CAN[role] || [];
}

// What a staff request needs. Anything not listed is day-to-day operations work ('ops').
function staffNeed(pathname, method) {
  if (['/api/staff/access', '/api/staff/team-email'].includes(pathname)) return 'team'; // who is on the team, and an email to them (team-email.mjs): owners only
  if (pathname === '/api/staff/activity') return 'audit';
  // The team's computers (computers.mjs): owners and admins see and add them, the handler looks whose it is. Allowing the one of an admin is for owners.
  if (pathname.startsWith('/api/staff/computers/requests/')) return 'team';
  if (pathname === '/api/staff/agents' || pathname.startsWith('/api/staff/agents/')) return method === 'GET' ? 'audit' : 'team';
  if (pathname === '/api/staff/application-service') return method === 'GET' ? 'service' : 'service-control';
  if (pathname.startsWith('/api/staff/application-service/') || pathname === '/api/staff/cv-cleanup') return 'service-control';
  if (pathname === '/api/staff/contact' && method === 'GET') return 'bookings';
  if (/^\/api\/staff\/contact\/[^/]+$/.test(pathname)) return method === 'PATCH' ? 'bookings' : method === 'DELETE' ? 'delete' : 'ops';
  // Operations CRM (crm.mjs): settings and exports are for owners; anyone with tasks sees their own tasks.
  if (/^\/api\/staff\/contact\/[^/]+\/spam$/.test(pathname) || ['/api/staff/crm/person', '/api/staff/crm/templates'].includes(pathname)) return 'bookings';
  if (pathname === '/api/staff/crm/settings') return 'settings';
  if (pathname === '/api/staff/mail-drafts/settings' && method !== 'GET') return 'settings';
  // Launch checklist and company details (launch.mjs): owners only.
  if (pathname === '/api/staff/launch' || pathname === '/api/staff/company') return 'settings';
  // Alerts, job runs and backups (ops-alerts.mjs): owners only.
  if (pathname === '/api/staff/alerts') return 'settings';
  if (pathname === '/api/staff/crm/export') return 'export';
  // Contacts (crm-records.mjs): the owner and admins; removing a person or a company is for owners.
  if (/^\/api\/staff\/crm\/(people|companies)\/[^/]+$/.test(pathname) && method === 'DELETE') return 'delete';
  if (pathname === '/api/staff/tasks' || pathname.startsWith('/api/staff/tasks/')) return method === 'DELETE' ? 'delete' : 'tasks';
  if (/^\/api\/staff\/application-updates\/[^/]+$/.test(pathname)) return 'delete';
  // A customer's paid services (service-access.mjs): the team sees them; only owners give, change or remove them.
  if (/^\/api\/staff\/candidates\/[^/]+\/services(\/[^/]+)?$/.test(pathname)) return method === 'GET' ? 'ops' : 'service-access';
  // The email that connects a customer's Gmail (connect-link.mjs): also for the access "Applications", for the customers of their roles (applyGate).
  if (/^\/api\/staff\/candidates\/[^/]+\/connect-email$/.test(pathname)) return 'apply';
  // ApplyJet autopilot Start / Pause (applydesk-autopilot.mjs): owners and admins.
  if (/^\/api\/staff\/candidates\/[^/]+\/autopilot$/.test(pathname)) return 'ops';
  // Details checklist (details-checklist.mjs): read it, ask the customer to update, tick the LinkedIn item: 'ops'.
  if (/^\/api\/staff\/candidates\/[^/]+\/details-checklist(\/(ask|tick))?$/.test(pathname)) return 'ops';
  // Portal accounts vault (applydesk-vault.mjs): list, save and delete are 'ops'; the reveal route is open to any team role ('tasks') and
  // the handler decides (owner, admin, or a live take on the customer).
  if (/^\/api\/staff\/candidates\/[^/]+\/portal-accounts\/[^/]+\/reveal$/.test(pathname)) return 'tasks';
  if (/^\/api\/staff\/candidates\/[^/]+\/portal-accounts(\/[^/]+)?$/.test(pathname)) return 'ops';
  // What is decided about new accounts on career pages, in the same file. Its two switches need an owner, which the handler asks; its reveal follows the rule of the accounts.
  if (/^\/api\/staff\/candidates\/[^/]+\/vault\/reveal$/.test(pathname)) return 'tasks';
  if (/^\/api\/staff\/candidates\/[^/]+\/vault$/.test(pathname)) return 'ops';
  // Connections panel, needs-attention marks and collect-login links (applydesk-connections.mjs): owners and admins.
  if (/^\/api\/staff\/candidates\/[^/]+\/portal-accounts\/[^/]+\/attention$/.test(pathname)) return 'ops';
  if (/^\/api\/staff\/candidates\/[^/]+\/(?:connections|collect-links(?:\/[^/]+)?)$/.test(pathname)) return 'ops';
  // Sign-in code for a role (applydesk-autopilot.mjs): any team role may ask; the handler allows only the person who holds the role, or an owner.
  if (/^\/api\/staff\/apply-queue\/[^/]+\/code$/.test(pathname)) return 'tasks';
  // Cloud session of a role (applydesk-cloud.mjs): any team role may call; the handler allows only the person who holds the role, or an owner (view and close: or an admin).
  if (/^\/api\/staff\/apply-queue\/[^/]+\/cloud(\/(start|continue|approve|close))?$/.test(pathname)) return 'bookings';
  // Apply queue: reading it and working on a role is 'apply'. Deciding, declining, closing a job for good and the results are 'ops'. With 'apply'
  // alone every one of these also asks which role it is about (applyGate, apply-level.mjs), and so do the CV, the timeline and the notes of a role.
  if (['/api/staff/apply-queue/decline', '/api/staff/apply-queue/results'].includes(pathname)) return 'ops';
  if (method === 'GET' && (/^\/api\/staff\/apply-queue(\/[^/]+(\/pack)?)?$/.test(pathname) || /^\/api\/staff\/cvs\/[^/]+(\/(word|letter\.docx|letter\.pdf))?$/.test(pathname)
    || /^\/api\/staff\/candidates\/[^/]+\/cv\/[^/]+$/.test(pathname) || /^\/api\/staff\/roles\/[^/]+(\/(timeline|advert))?$/.test(pathname))) return 'apply';
  if (method === 'POST' && (/^\/api\/staff\/apply-queue\/[^/]+\/(take|release|move|open)$/.test(pathname) || /^\/api\/staff\/roles\/[^/]+\/notes$/.test(pathname))) return 'apply';
  // The questions of a form that no saved answer covers (form-questions.mjs): whoever applies answers them, for the roles they may work on.
  if (pathname === '/api/staff/apply-queue/questions') return 'apply';
  if (pathname === '/api/staff/apply-queue' || pathname.startsWith('/api/staff/apply-queue/')) return 'ops';
  // ApplyJet settings: everyone with 'ops' reads them, only owners change them. The team's approval of a queued role is 'ops'.
  if (pathname === '/api/staff/applydesk/settings') return method === 'GET' ? 'ops' : 'settings';
  if (pathname === '/api/staff/applydesk/window' || pathname === '/api/staff/applydesk/gpt') return 'settings';
  // Control (engine-staff.mjs): everyone with 'ops' reads the values for everybody, only owners change them. Its other routes, CVs and jobs that fit are 'ops'.
  if (pathname === '/api/staff/engine/defaults') return method === 'GET' ? 'ops' : 'settings';
  // The dashboard of one customer and of all of them (customer-board.mjs).
  if (pathname === '/api/staff/board') return 'ops';
  // Applications from before as a list, and the search for roles and employers (role-lists.mjs).
  if (pathname === '/api/staff/matches/list' || pathname === '/api/staff/search') return 'ops';
  // HR emails (outreach.mjs): owners and admins plan and start rounds; only owners change the settings, allow sending, ask for a test and take somebody off the list of never.
  if (pathname === '/api/staff/outreach/never' && method === 'DELETE') return 'settings';
  if (['settings', 'allow', 'test'].some((name) => pathname === '/api/staff/outreach/' + name)) return 'settings';
  if (pathname === '/api/staff/outreach' || pathname.startsWith('/api/staff/outreach/')) return 'ops';
  // LinkedIn: the profile of a customer, and the people they write to there (linkedin.mjs): owners and admins.
  if (pathname.startsWith('/api/staff/linkedin/')) return 'ops';
  // The writer's rules (writer-rules.mjs): 'ops' reads them and saves a draft, only owners publish or take an earlier version again.
  if (/^\/api\/staff\/writer-rules\/[^/]+\/(publish|again)$/.test(pathname)) return 'settings';
  // The templates of a CV (cv-templates.mjs): owners and admins make, change and choose them.
  if (pathname === '/api/staff/cv-templates' || pathname.startsWith('/api/staff/cv-templates/')) return 'ops';
  if (/^\/api\/staff\/candidates\/[^/]+\/formats$/.test(pathname)) return 'ops'; // up to three of them for one customer (cv-formats.mjs)
  // Employers' emails and what they say (employer-mail.mjs): 'ops', as every decision on a role.
  if (pathname === '/api/staff/employer-emails' || pathname.startsWith('/api/staff/employer-emails/')) return 'ops';
  // The page to prepare an interview (interview-pages.mjs): owners and admins.
  if (/^\/api\/staff\/roles\/[^/]+\/interview-page$/.test(pathname)) return 'ops';
  // Who does what (team-work.mjs): everyone reads and gives back their own work, the handler looks at each kind and person again. Work of
  // others is 'tasks-all', the lead of a customer 'ops', the values for everybody 'settings'.
  if (pathname === '/api/staff/work/team' || pathname === '/api/staff/work/share') return 'tasks-all';
  if (pathname === '/api/staff/work/leads') return 'ops';
  if (pathname === '/api/staff/work/settings') return method === 'GET' ? 'tasks' : 'settings';
  if (pathname === '/api/staff/work' || pathname.startsWith('/api/staff/work/')) return 'tasks';
  // What is new (live.mjs): every team role, and the answer leaves out what a role may not open.
  if (pathname === '/api/staff/changes') return 'tasks';
  // The bell (notices.mjs): everybody reads their own lines, owners and admins write news.
  if (pathname === '/api/staff/notices' || pathname === '/api/staff/notices/read') return 'tasks';
  if (pathname.startsWith('/api/staff/notices/')) return 'tasks-all';
  // A customer's whole file and timeline, sign-ins and account security included (customer-file.mjs): owners and admins.
  if (/^\/api\/staff\/candidates\/[^/]+\/(file|timeline)$/.test(pathname)) return 'audit';
  // The customer's own dashboard, read only (customer-view.mjs): owners and admins.
  if (/^\/api\/staff\/candidates\/[^/]+\/view\//.test(pathname)) return 'audit';
  // Workflow tab (workflow.mjs, knowledge.mjs): admins read the steps and edit library drafts; only owners publish,
  // archive, roll back or load the starter library.
  if (['/api/staff/workflow', '/api/staff/workflow/layout', '/api/staff/workflow/customers'].includes(pathname)) return 'workflow';
  // Automations (automations.mjs): admins see rules, their runs and run tests; only owners make, change or delete rules and keys.
  if (pathname === '/api/staff/automations' && method === 'GET') return 'workflow';
  if (/^\/api\/staff\/automations\/[^/]+\/(runs|test)$/.test(pathname)) return 'workflow';
  if (pathname.startsWith('/api/staff/automations')) return 'automations';
  if (['seed', 'import-templates', 'facts-ack'].some((name) => pathname === '/api/staff/knowledge/' + name)
    || /^\/api\/staff\/knowledge\/[^/]+\/(publish|archive|rollback)$/.test(pathname)) return 'knowledge-publish';
  if (pathname === '/api/staff/knowledge' || pathname.startsWith('/api/staff/knowledge/')) return 'knowledge';
  // WhatsApp (whatsapp.mjs): everyone who answers messages works the inbox; only owners change the number and the assistant.
  if (pathname === '/api/staff/whatsapp/settings') return 'settings';
  if (pathname === '/api/staff/whatsapp' || pathname.startsWith('/api/staff/whatsapp/')) return 'bookings';
  // Database (data-page.mjs): owners and admins find, change, archive and put back; deleting is for owners.
  if (['delete', 'erase', 'leave'].some((name) => pathname === '/api/staff/data/' + name)) return 'delete';
  return 'ops';
}

// "See Operations as": an owner looks at the pages with a smaller access. The page sends the level with every request while it is on
// (dist/staff-see-as.js). It only makes less: it counts for an owner alone, the copy of the person is no owner any more, so a place that reads
// neither the level nor the role gives nothing, and whatever is not a read is refused before it is looked at.
const seenAs = new WeakMap();
function seeAs(request, user) {
  const level = request.headers.get('x-gh-see');
  if (!level || !user?.isOwner || !STAFF_ROLES.includes(level)) return user;
  if (!['GET', 'HEAD'].includes(request.method)) fail(403, 'You are only looking, as ' + level[0].toUpperCase() + level.slice(1) + '. Nothing was saved. Press Back to your own to work.');
  const looking = { ...user, isOwner: false };
  seenAs.set(looking, level);
  return looking;
}

async function operationsRole(env, user) {
  if (seenAs.has(user)) return seenAs.get(user);
  if (user.isOwner) return 'owner';
  if (isRetiredOperator(env, user.email)) return null;
  const { grant } = await accountStanding.of(env, user);
  if (grant) return grant.enabled === 1 ? staffLevel(grant) : null;
  return legacyBookingAccounts(env).includes(user.email) ? 'bookings' : null;
}

async function listStaffAccess(env, owner) {
  const members = new Map(legacyBookingAccounts(env).map((email) => [email, { email, role: 'bookings', enabled: true, source: 'settings', grantedBy: null, updatedAt: null }]));
  const rows = await all(stmt(env.DB, `SELECT email, enabled, role, access, granted_by AS grantedBy, updated_at AS updatedAt,
    (SELECT COUNT(*) FROM agent_keys k WHERE k.holder = booking_access.email AND k.revoked_at IS NULL) AS computers FROM booking_access`));
  for (const row of rows) members.set(row.email, { email: row.email, role: staffLevel(row), enabled: row.enabled === 1, source: 'team', grantedBy: row.grantedBy, updatedAt: row.updatedAt, ...(row.computers ? { computers: row.computers } : {}) });
  members.delete(owner.email);
  for (const email of ownerEmails(env)) members.delete(email);
  // The owners stand in the list for the screen, beside the members and never among them: nobody changes them here.
  const owners = [...new Set([owner.email, ...ownerEmails(env)])].map((email) => ({ email, you: email === owner.email }));
  return json({ roles: STAFF_ROLES, opens: accessOpens(), owners, members: [...members.values()].filter((member) => !isRetiredOperator(env, member.email))
    .sort((first, second) => Number(second.enabled) - Number(first.enabled) || first.email.localeCompare(second.email)) });
}

// Grant, change or remove a teammate's role (owner only, checked in worker.mjs). Removing keeps the last role on
// record, so the list still shows who had which access. Only a real change writes a row and an audit entry.
// was: the access the screen showed ('none' for no access). When another owner changed it meanwhile, nothing is written and the answer is 409.
const accessNow = (env, email, row) => (row ? (row.enabled === 1 ? staffLevel(row) : 'none') : legacyBookingAccounts(env).includes(email) ? 'bookings' : 'none');
const accessRow = (db, email) => stmt(db, 'SELECT enabled, role, access FROM booking_access WHERE email = ?', email);
const accessText = (row) => row && row.enabled + ' ' + row.role + ' ' + row.access;
const accessChanged = (env, email, row) => json({ error: 'Somebody changed this access a moment ago. The list shows it as it is now.', current: accessNow(env, email, row) }, 409);
async function updateStaffAccess(request, env, owner) {
  const input = await readJson(request, 1024);
  const email = cleanEmail(input.email);
  const role = input.role ?? 'bookings';
  if (!email || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || typeof input.enabled !== 'boolean') {
    fail(422, 'Enter a valid email address and choose an access action.');
  }
  if (!STAFF_ROLES.includes(role)) fail(422, 'Choose Admin, Applications or Bookings.');
  if (email === owner.email || isOwnerEmail(env, email) || isRetiredOperator(env, email)) {
    fail(422, 'Access for this account is managed through the site settings.');
  }
  const db = env.DB;
  const at = now();
  const before = await accessRow(db, email).first(), stood = accessText(before), level = accessNow(env, email, before);
  if (input.was !== undefined && input.was !== level) return accessChanged(env, email, before);
  // What this person may not do any more.
  const left = input.enabled ? roleCan(role) : [], lost = roleCan(level).filter((right) => !left.includes(right));
  // giveTo: who gets the open work of somebody who leaves the team or may do less. Without it the work shows on the shared list.
  let over = null;
  if (input.giveTo !== undefined && input.giveTo !== null) {
    if (input.enabled && !lost.some((right) => WORK_RIGHTS.includes(right))) fail(422, 'This person keeps their work.');
    const to = cleanEmail(input.giveTo), team = await workTeam(env);
    if (to === email) fail(422, 'Choose somebody else for the work.');
    // It goes to somebody who may do all of it.
    const wrong = (level === 'none' ? ['ops'] : WORK_RIGHTS.filter((right) => lost.includes(right))).map((right) => workReceiver(team, to, right)).find(Boolean);
    if (wrong) fail(422, wrong);
    over = workHandOver(db, owner, team, email, to, lost, !input.enabled, at);
  }
  owner.tracked = true; // The batch below writes its own activity row, only when access really changes.
  // Their computers stop at once (computers.mjs). Only an owner or an admin has one.
  const computers = left.includes('ops') ? [] : computersEnd(db, { holder: email }, at);
  let results;
  try {
    // The first statement fails, and with it the whole batch, when the row is not the one read above any more: two owners never mix.
    [, ...results] = await batch(db, [
    stmt(db, `SELECT json(CASE WHEN (SELECT enabled || ' ' || role || ' ' || access FROM booking_access WHERE email = ?1) IS ?2 THEN '{}' ELSE 'changed' END) AS same`, email, stood),
    stmt(db, `INSERT INTO booking_access (email, enabled, role, access, granted_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET enabled = excluded.enabled,
        role = CASE WHEN excluded.enabled = 1 THEN excluded.role ELSE booking_access.role END,
        access = CASE WHEN excluded.enabled = 1 THEN excluded.access ELSE booking_access.access END,
        granted_by = excluded.granted_by, updated_at = excluded.updated_at
      WHERE booking_access.enabled <> excluded.enabled OR (excluded.enabled = 1 AND (booking_access.role <> excluded.role OR booking_access.access <> excluded.access))`,
    email, input.enabled ? 1 : 0, role === 'admin' ? 'admin' : 'bookings', role === 'applications' ? role : '', owner.email, at),
    stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at)
      SELECT ?, 'staff', ?, ?, CASE WHEN enabled = 1 THEN 'Granted ' ELSE 'Removed ' END || CASE WHEN role = 'admin' THEN 'admin' WHEN access <> '' THEN access ELSE 'booking' END || ' access', email, ?
      FROM booking_access WHERE email = ? AND changes() > 0`, trackingId(at), owner.id, owner.email, at, email),
    ...(over ? over.statements : []),
    // Without the queue nobody holds a role: its passwords and codes close for this person at once, and a colleague can take it.
    ...(left.includes('apply') ? [] : applyLetGo(db, owner, email, at)),
    // Somebody who left gets no line of the bell any more (notices.mjs), and starts with an empty one when they come back.
    ...(input.enabled && level !== 'none' ? [] : [stmt(db, 'DELETE FROM staff_notices WHERE email = ?', email)]),
    ...computers,
    accessRow(db, email),
    ]);
  } catch (error) {
    const row = await accessRow(db, email).first();
    if (accessText(row) !== stood) return accessChanged(env, email, row);
    throw error;
  }
  const [saved] = results.at(-1).results;
  const stopped = computers.length ? results.at(-1 - computers.length).results.length : 0;
  // Somebody who becomes an admin can connect a computer: the steps come by email.
  const steps = role === 'admin' && input.enabled && level !== 'admin' ? await computerMail(env, email, email, computerFirstMail(env, email), at, engineLater(at, -COMPUTER_MAIL_MINUTES)) : null;
  return json({ saved: true, ...(stopped ? { computers: stopped } : {}), ...(steps === 'sent' ? { steps } : {}), member: { email, role: staffLevel(saved), enabled: saved.enabled === 1 }, ...(over ? { given: over.given(results.slice(2)) } : {}) });
}

const ENQUIRY_STATES = new Map([
  ['new', 'Reopened website message'],
  ['replied', 'Marked website message replied'],
  ['closed', 'Closed website message'],
]);
const ENQUIRY_PAGE_SIZE = 50;

const ENQUIRY_SPAM_VIEWS = ['hide', 'only', 'all'];

// Website messages for Operations, newest first, 50 a page. Filters: status, whole Irish days (from, to), spam (hide:
// clean and possible spam, only: spam, all), form type, and a search over name, email and message text. Each message
// carries its form's own answers (fit check, CV check or booking), where the person came from and their phone.
// Who has a message: how its rows say it for ?whose= (workWhose, team-work.mjs).
const WORK_WEBSITE_ROWS = { kind: 'website', own: 'e.assignee_email', lead: '(SELECT c.lead_email FROM candidates c WHERE c.email = e.reply_email COLLATE NOCASE)' };
const WORK_SUPPORT_ROWS = { kind: 'support', own: 's.assignee_email', lead: 'c.lead_email' };

// One list of Messages, with who has each message today. Somebody who may not open customers gets no lead by name, and can not find out by
// asking for the messages of a teammate either: for them a person has only what was given to that person.
async function messagesOf(env, user, query, list, how, rows) {
  const asked = query.get('whose'), full = roleCan(await operationsRole(env, user)).includes('ops'), team = asked ? await workTeam(env) : workTeam(env);
  return json(await workNamed(env, list(env.DB, query, asked && workWhose(team, asked, user, full || asked === 'none' ? how : { ...how, lead: 'NULL' })), team, { kind: how.kind, rows, full }));
}

// whose: only the messages of one person, or those nobody has.
async function listEnquiries(db, query, whose = null) {
  const state = query.get('status') || 'all';
  const afterDate = query.get('before');
  const afterId = query.get('after');
  const spam = query.get('spam') || 'hide';
  const form = query.get('form') || 'all';
  const search = searchWays(field(query.get('q'), 'Search', 100));
  const range = crmRange(query);
  if (state !== 'all' && !ENQUIRY_STATES.has(state)) fail(422, 'Choose a valid enquiry status.');
  if (!ENQUIRY_SPAM_VIEWS.includes(spam)) fail(422, 'Choose a valid spam view.');
  if (form !== 'all' && !CRM_FORMS.has(form)) fail(422, 'Choose a listed form.');
  if ((afterDate !== null || afterId !== null) &&
      (!afterDate || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(afterDate) ||
       !afterId || !/^[0-9a-f-]{36}$/i.test(afterId))) fail(422, 'Choose a valid message page.');
  // Every filter but the spam view, in two parts, as the search comes last. The hidden-spam count uses these, so it counts only the spam the other filters let through.
  const others = `e.shelf IS NULL AND (?1 = 'all' OR e.workflow_status = ?1) AND (?2 IS NULL OR e.created_at >= ?2) AND (?3 IS NULL OR e.created_at < ?3)
    AND (?5 = 'all' OR ${CRM_FORM_KIND} = ?5) AND ${whose ? whose[0].replaceAll('??', '?7') : '?7 IS NULL'}`;
  const found = `(?6 IS NULL OR ${searchIn("concat_ws(' ', e.customer_name, e.reply_email, e.message)", '?6')})`;
  const shown = "(?4 = 'all' OR (?4 = 'only' AND e.spam_status = 'spam') OR (?4 = 'hide' AND e.spam_status <> 'spam'))";
  const params = [state, range.start, range.end, spam, form, search, whose && whose[1]];
  const [rows, counts, blocked, held] = await Promise.all([
    all(stmt(db, `SELECT ${CRM_ENQUIRY_FIELDS}, ${CRM_FORM_KIND} AS form, ${WORK_WEBSITE_ROWS.own} AS own, ${WORK_WEBSITE_ROWS.lead} AS lead,
      (SELECT thread_id FROM booking_mail b WHERE b.enquiry_id = e.id AND b.kind = 'customer') AS replyThread
      FROM public_enquiries e WHERE ${others} AND ${shown} AND (?8 IS NULL OR e.created_at < ?8 OR (e.created_at = ?8 AND e.id > ?9)) AND ${found}
      ORDER BY e.created_at DESC, e.id LIMIT ?10`, ...params, afterDate, afterId, ENQUIRY_PAGE_SIZE + 1)),
    stmt(db, `SELECT COALESCE(SUM(${shown}), 0) AS total, COALESCE(SUM(e.spam_status = 'spam'), 0) AS spam,
      (SELECT COUNT(*) FROM public_enquiries WHERE workflow_status = 'new' AND spam_status <> 'spam' AND shelf IS NULL) AS waiting,
      (SELECT COUNT(*) FROM support_messages m WHERE m.shelf IS NULL AND NOT EXISTS (SELECT 1 FROM support_replies r WHERE r.message_id = m.id)) AS support,
      (SELECT COALESCE(SUM(${WA_NEEDS_REPLY}), 0) FROM wa_chats c WHERE c.shelf IS NULL AND c.state IN ('waiting', 'human')) AS whatsapp
      FROM public_enquiries e WHERE ${others} AND ${found}`, ...params).first(),
    // Bots and fake, throwaway or misspelled email addresses are refused, so only their daily counts exist.
    all(stmt(db, 'SELECT name, SUM(total) AS total FROM crm_daily_counts WHERE (? IS NULL OR day >= ?) AND (? IS NULL OR day <= ?) GROUP BY name',
      range.from, range.from, range.to, range.to)),
    // Emails a daily limit or a failed send held back (crmCountHeld): saved forms whose email did not go.
    all(stmt(db, 'SELECT name, SUM(total) AS total FROM mail_held_counts WHERE (? IS NULL OR day >= ?) AND (? IS NULL OR day <= ?) GROUP BY name',
      range.from, range.from, range.to, range.to)),
  ]);
  const enquiries = rows.slice(0, ENQUIRY_PAGE_SIZE).map(({ leadJson, callJson, ...row }) => {
    const lead = leadJson ? JSON.parse(leadJson) : null;
    const call = callJson ? JSON.parse(callJson) : null;
    const phone = call?.phone || lead?.phone || null;
    return { ...row, details: enquiryDetails({ ...row, leadJson, callJson }), sourceLabel: row.source ? crmChannelLabel(row.source) : null,
      phone, whatsapp: crmWhatsApp(phone), callId: call?.id || null };
  });
  const last = enquiries.at(-1);
  return { enquiries, total: counts?.total || 0, waiting: counts?.waiting || 0, alsoWaiting: { support: counts?.support || 0, whatsapp: counts?.whatsapp || 0 }, spam: counts?.spam || 0,
    blocked: Object.fromEntries(blocked.map((row) => [row.name, row.total])), held: Object.fromEntries(held.map((row) => [row.name, row.total])),
    from: range.from, to: range.to,
    next: rows.length > ENQUIRY_PAGE_SIZE ? { before: last.createdAt, after: last.id } : null };
}

async function changeEnquiryState(request, db, user, id) {
  const { status, previousStatus } = await readJson(request, 1024);
  if (!ENQUIRY_STATES.has(status) || !ENQUIRY_STATES.has(previousStatus)) fail(422, 'Choose a valid enquiry status.');
  const [, , current] = await batch(db, [
    stmt(db, `UPDATE public_enquiries SET workflow_status = ?,
      replied_by=CASE WHEN ?='replied' THEN ? ELSE replied_by END,
      replied_at=CASE WHEN ?='replied' THEN ? ELSE replied_at END
      WHERE id = ? AND workflow_status = ? AND workflow_status <> ?`, status,status,user.email,status,now(),id,previousStatus,status),
    auditStaff(db, user, ENQUIRY_STATES.get(status), id, now(), true),
    stmt(db, 'SELECT workflow_status AS status FROM public_enquiries WHERE id = ?', id),
  ]);
  const saved = current.results?.[0];
  if (!saved) fail(404, 'This website message was removed.');
  if (saved.status !== status) fail(409, 'Another staff member updated this message. Refresh messages and try again.');
  return json(saved);
}

// shownName: the name to show for the customer, also when only the team's set-up has it (CUSTOMER_NAME; a function here, because
// customer-services.mjs comes later in the bundle). profile is what the customer saved themselves, or null.
const staffCandidateQuery = () => `SELECT c.id AS candidateId, c.email, ${CUSTOMER_NAME} AS shownName, p.name, p.location,
  p.education_level AS educationLevel, p.target_roles AS targetRoles, p.skills,
  p.employment_preferences AS employmentPreferences, p.updated_at AS updatedAt,
  v.id AS cvId, v.filename AS cvFilename, v.bytes AS cvBytes, v.created_at AS cvCreatedAt
  FROM candidates c ${CUSTOMER_NAME_JOINS}
  LEFT JOIN candidate_cvs v ON v.candidate_id = c.id`;

function staffCandidateRecord({ candidateId, email, shownName, cvId, cvFilename, cvBytes, cvCreatedAt, ...profile }) {
  return {
    id: candidateId, email, name: shownName, profile: profile.updatedAt ? profile : null,
    cv: cvId ? { id: cvId, filename: cvFilename, bytes: cvBytes, createdAt: cvCreatedAt } : null,
  };
}

async function staffCandidates(db, query) {
  const keyword = searchWays(field(query.get('q'), 'Candidate search', 160));
  const offset = Number(query.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) fail(422, 'Choose a valid candidate page.');
  const size = 50;
  const rows = await all(stmt(db, `${staffCandidateQuery()}
    WHERE ${accountShown('c.id')} AND (?1 IS NULL OR ${searchIn(`concat_ws(' ', c.email, ${CUSTOMER_NAME})`, '?1')})
    ORDER BY c.created_at DESC, c.id LIMIT ?2 OFFSET ?3`, keyword, size + 1, offset));
  return json({ candidates: rows.slice(0, size).map(staffCandidateRecord), nextOffset: rows.length > size ? offset + size : null });
}

async function staffCandidate(db, id) {
  const candidate = await stmt(db, staffCandidateQuery() + ' WHERE c.id = ?', id).first();
  if (!candidate) fail(404, 'This candidate was not found.');
  const [preferences, service, draft] = await Promise.all([getSearchPreferences(db, id),
    stmt(db, 'SELECT mode, profile_json AS profile, updated_at AS updatedAt FROM application_permissions WHERE candidate_id = ?', id).first(),
    stmt(db, 'SELECT profile_json AS profile, updated_at AS updatedAt FROM onboarding_drafts WHERE candidate_id = ?', id).first()]);
  // The application service answers: the saved permission, or the unfinished draft when the service was never switched on.
  const saved = service || draft;
  return json({ candidate: { ...staffCandidateRecord(candidate), preferences, linkedin: await linkedinFor(db, id), service: saved ? {
    status: service ? FORM_SERVICE_MODES.get(service.mode) || service.mode : 'Draft, not switched on',
    updatedAt: saved.updatedAt, answers: serviceAnswers(JSON.parse(saved.profile || '{}')),
  } : null } });
}

// A role a team member adds by hand joins the Apply queue in the same batch, waiting for the decision, whether or not ApplyJet runs
// for the customer: the queue is the only place a role can be decided, so without a row it could never be applied for (QA 23 Dec 2026).
// The duplicate rule never closes it, because a person chose it: the note and the answer say what it looks like, and the team decides.
// An agent's role gets its row from agentQueueRow (agents.mjs), with the run's reason and route; there a duplicate is closed.
async function addMatch(request, db, user) {
  const data = await readJson(request);
  const candidateId = field(data.candidateId, 'Candidate', 200, true);
  const company = field(data.company, 'Company', 160, true);
  const role = field(data.role, 'Role', 160, true);
  const location = field(data.location, 'Location', 160, true);
  const url = httpsUrl(data.url, 'Vacancy URL', true);
  const notes = field(data.notes, 'Notes', 1000);
  if (!await candidateExists(db, candidateId)) fail(404, 'This candidate was not found.');
  const id = crypto.randomUUID();
  const at = now();
  const duplicate = user.isAgent ? null : applydeskDuplicateIn(applydeskJobKeys({ company, role, url }), await applydeskJobsBefore(readTogether(db).list, candidateId, '', at));
  const queue = { state: 'ready-to-decide', note: duplicate ? applydeskLooksDuplicate(duplicate) : null };
  const [inserted] = await batch(db, [
    stmt(db, `INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
      WHERE NOT EXISTS (SELECT 1 FROM matches WHERE candidate_id = ?2 AND url = ?6)
      RETURNING id`, id, candidateId, company, role, location, url, notes, at),
    auditStaff(db, user, 'Match added', id, at, true),
    ...(user.isAgent ? [] : [stmt(db, `INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at)
      SELECT id, candidate_id, ?2, ?3, ?4, ?4 FROM matches WHERE id = ?1 ON CONFLICT(match_id) DO NOTHING`, id, queue.state, queue.note, at)]),
  ]);
  if (!inserted.results?.length) fail(409, 'This job advert is already on this candidate’s shortlist. Find the existing match below.');
  return json({ match: await getMatch(db, id), ...(user.isAgent ? {} : { queue }) }, 201);
}

// A follow-up date a person could mean: a real day from 2020 to 2100, as everywhere else in the CRM (crmDay). A slip like 1900 or 9999
// was saved before and the reminder never came at the right time (QA 23 Dec 2026).
function followUpDay(value, wrong = '') {
  calendarDate(value, wrong || 'Choose a valid follow-up date.');
  if (value < '2020-01-01' || value > '2100-12-31') fail(422, wrong || 'Choose a follow-up date from 2020 to 2100.');
}

// link (ApplyJet, applydeskMove): { guard: [sql, ...params] only inserts while the queue row is still as expected, after(timestamp) -> statements run in the same batch }.
// Without link (the customer record, the agent link) the queue row follows the application here, so the two never disagree.
async function recordApplication(request, db, user, link = null) {
  const data = await readJson(request);
  const matchId = field(data.matchId, 'Match', 200, true);
  const notes = field(data.notes, 'Notes', 1000);
  const evidenceUrl = httpsUrl(data.evidenceUrl, 'Evidence URL');
  const cvVersionId = field(data.cvVersionId, 'Approved CV version', 36);
  const today = todayInDublin();
  const submittedOn = field(data.submittedOn ?? today, 'Submission date', 10, true);
  calendarDate(submittedOn, 'Choose a valid submission date.');
  if (submittedOn > today) fail(422, 'Choose a submission date up to today.');
  const followUpOn = field(data.followUpOn, 'Follow-up date', 10);
  if (followUpOn) followUpDay(followUpOn);
  // Saved without one, the date follows the customer's setting (gh.follow_days), counted from the day it was sent. "Never" gives none, and
  // neither does an application that was sent so long ago that the day has passed.
  // Whether a cover letter went with the application: true, false, or left out when not known.
  if (data.coverLetter !== undefined && data.coverLetter !== null && typeof data.coverLetter !== 'boolean') fail(422, 'Send coverLetter as true or false.');
  const coverLetter = typeof data.coverLetter === 'boolean' ? Number(data.coverLetter) : null;
  const id = crypto.randomUUID();
  const timestamp = now();
  const [inserted] = await batch(db, [
    stmt(db, `INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, cv_version_id, follow_up_on, cover_letter, recorded_by)
      SELECT ?, m.id, 'submitted', ?, ?, ?, ?, ?, v.id,
        COALESCE(?, (SELECT CASE WHEN f.day >= ? THEN f.day END FROM (SELECT date(?, '+' || ${engineFollowDays('m.candidate_id')} || ' days') AS day) f)), ?, ? FROM matches m
      LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id AND v.match_id = m.id AND v.candidate_id = m.candidate_id
      WHERE m.id = ? AND m.decision = 'approved' AND m.closed_at IS NULL AND COALESCE(m.review_cv_id, '') = ?
        AND (m.review_cv_id IS NULL OR v.id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM applications a JOIN matches existing ON existing.id = a.match_id
          WHERE existing.candidate_id = m.candidate_id AND existing.url = m.url)
        ${link ? 'AND ' + link.guard[0] : ''}
      ON CONFLICT(match_id) DO NOTHING RETURNING id`, id, notes, evidenceUrl, timestamp, timestamp, submittedOn, followUpOn || null, today, submittedOn, coverLetter, user.isAgent ? null : user.email, matchId, cvVersionId, ...(link ? link.guard.slice(1) : [])),
    auditStaff(db, user, 'Application recorded', id, timestamp, true),
    ...(notes ? [roleNoteKept(db, 'application', 'a.id = ?5', notes, user, timestamp, id)] : []),
    ...(link ? [...link.after(timestamp, id), applydeskTaskDone(db, matchId, timestamp)] : agentQueueFollows(db, matchId, 'applied', null, timestamp)),
  ]);
  if (inserted.results?.length) return json({ application: await getApplication(db, id) }, 201);

  const match = await getMatch(db, matchId);
  if (!match) fail(404, 'This match was not found.');
  if (match.closedAt) fail(409, 'This job was closed before anyone applied. Nothing can be recorded for it.');
  // The same job link already has an application under another of the customer's roles (QA minor, staff console): say which.
  const other = await stmt(db, `SELECT e.company, e.role, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS submittedOn
    FROM applications a JOIN matches e ON e.id = a.match_id JOIN matches m ON m.id = ?1
    WHERE e.candidate_id = m.candidate_id AND e.url = m.url AND e.id <> m.id LIMIT 1`, matchId).first();
  if (other) {
    const named = [other.role, other.company].filter(Boolean).join(' at ');
    fail(409, 'This job link was already applied to under another role' + (named ? ' (' + named + ')' : '') + (other.submittedOn ? ' on ' + other.submittedOn : '')
      + '. Nothing new was recorded. Close this role instead.');
  }
  if (match.decision !== 'approved') fail(409, 'The team must approve this role before an application can be recorded.');
  if ((match.reviewCvId || '') !== cvVersionId) fail(409, 'Choose the exact CV approved for this job.');
  if (link && !await stmt(db, 'SELECT 1 FROM applications WHERE match_id = ?', matchId).first()) fail(409, 'This role changed while you were moving it. Reload and try again.');
  fail(409, 'An application is already recorded for this job advert. Find it in the candidate’s applications.');
}

// The last day of an offer is one task: it is made when the day is saved, moves with it, and opens again when an answered offer gets a new day. It
// goes to the lead of the customer, or to the person who saves it while there is no lead. The triggers of migration 0053 close it.
// It stands before the change itself, so it sees the day and the status from before.
const offerTask = (db, user, id, previous, at, status, until) => stmt(db, `INSERT INTO staff_tasks (id, title, notes, status, priority, assignee_email, due_on, checklist, position, created_by, created_at, updated_at, candidate_id, match_id)
  SELECT 'offer-' || a.id, substr('Answer the offer: ' || m.role || ' at ' || m.company, 1, 160), 'The last day to answer. This task closes by itself when the application is no longer an offer, or when the day is taken out.', 'todo', 'high',
    CASE WHEN c.lead_email IS NULL THEN ?3 END, COALESCE(?6, a.offer_until), '[]', ?7, ?3, ?4, ?4, m.candidate_id, m.id
  FROM applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
  WHERE a.id = ?1 AND a.updated_at = ?2 AND ?5 = 'offer' AND COALESCE(?6, a.offer_until, '') <> '' AND (a.status <> 'offer' OR a.offer_until IS NOT COALESCE(?6, a.offer_until))
  ON CONFLICT(id) DO UPDATE SET due_on = excluded.due_on, updated_at = excluded.updated_at, done_at = NULL, done_by = NULL, status = CASE staff_tasks.status WHEN 'done' THEN 'todo' ELSE staff_tasks.status END`,
id, previous, user.email, at, status, until, Date.now());

async function updateApplication(request, db, user, id) {
  const data = await readJson(request);
  if (!APPLICATION_STATUSES.has(data.status)) fail(422, 'Choose a valid application status.');
  // note: a new note, and nothing happens when it is empty. notes: what stands there now, in full. Both keep the note before it (role_notes).
  const notes = 'note' in data ? field(data.note, 'Note', 1000) || null : 'notes' in data ? field(data.notes, 'Notes', 1000) : null;
  const evidenceUrl = 'evidenceUrl' in data ? httpsUrl(data.evidenceUrl, 'Evidence URL') : null;
  const followUpOn = data.followUpOn === undefined ? null : field(data.followUpOn, 'Follow-up date', 10);
  if (followUpOn) followUpDay(followUpOn);
  // An offer: what they offer and the last day to answer it. Left out they stay as they are, empty they go. For the team only.
  const [offerTerms, offerUntil] = [['offerTerms', 'What they offer', 200], ['offerUntil', 'Answer until', 10]].map(([name, label, most]) => (data[name] === undefined ? null : field(data[name], label, most)));
  if (offerUntil) followUpDay(offerUntil, 'Choose a valid last day to answer the offer.');
  if ((offerTerms || offerUntil) && data.status !== 'offer') fail(422, 'What they offer and the last day to answer belong to an application with the status Offer.');
  const previous = field(data.previousUpdatedAt, 'Previous update', 24, true);
  const previousTime = Date.parse(previous);
  if (!Number.isFinite(previousTime) || new Date(previousTime).toISOString() !== previous) {
    fail(422, 'Refresh to get the current application before updating it.');
  }
  // Each save advances the comparison token, including writes in the same millisecond.
  const at = new Date(Math.max(Date.now(), previousTime + 1)).toISOString();
  // A follow-up that was due is ticked when its day is taken out or goes further than tomorrow. Tomorrow is only later (Snooze). A day that
  // is due again takes the tick back (Undo).
  const followedUp = "?6 IS NOT NULL AND follow_up_on <> '' AND follow_up_on <= ?11 AND (?6 = '' OR ?6 > date(?11, '+1 day'))";
  // The dates go with the status: put back to Submitted there was no interview and no offer, put back to Interview there was no offer
  // yet (a wrong pick that was corrected). Rejected and withdrawn keep them: those can follow an interview or an offer.
  const [, , , updated, , current] = await batch(db, [
    offerTask(db, user, id, previous, at, data.status, offerUntil),
    // Before the application changes: who saves what stands there already did not write it, and a new note with the same words is a note again.
    roleNoteKept(db, 'application', "?2 <> '' AND a.id = ?5 AND a.updated_at = ?6 AND (?7 OR a.notes IS NOT ?2)", notes, user, at, id, previous, Number('note' in data)),
    // The queue goes back from Reply to Applied when an outcome is corrected to Submitted, unless the employer really wrote (a recorded
    // update, or the reply task that the mail tick made before 25 Dec 2026). It runs first, while the application still has the status being corrected.
    stmt(db, `UPDATE applydesk_queue SET state = 'applied', state_at = ?1, updated_at = ?1 WHERE ?2 = 'submitted' AND state = 'reply'
      AND match_id = (SELECT match_id FROM applications WHERE id = ?3 AND updated_at = ?4 AND status IN ('interview', 'offer', 'rejected'))
      AND NOT EXISTS (SELECT 1 FROM application_updates WHERE application_id = ?3)
      AND NOT EXISTS (SELECT 1 FROM automation_state WHERE key = 'applydesk-reply:' || ?3)`, at, data.status, id, previous),
    stmt(db, `UPDATE applications SET status = ?1, notes = coalesce(?2, notes),
      evidence_url = coalesce(?3, evidence_url), updated_at = ?4,
      follow_up_on = CASE WHEN ?6 IS NULL THEN follow_up_on ELSE nullif(?6, '') END,
      followed_up_at = CASE WHEN ${followedUp} THEN ?4 WHEN ?6 <> '' AND ?6 <= ?11 THEN NULL ELSE followed_up_at END, followed_up_by = CASE WHEN ${followedUp} THEN ?10 WHEN ?6 <> '' AND ?6 <= ?11 THEN NULL ELSE followed_up_by END,
      first_interview_at = CASE ?1 WHEN 'interview' THEN coalesce(first_interview_at, ?4) WHEN 'submitted' THEN NULL ELSE first_interview_at END,
      first_offer_at = CASE WHEN ?1 = 'offer' THEN coalesce(first_offer_at, ?4) WHEN ?1 IN ('submitted', 'interview') THEN NULL ELSE first_offer_at END,
      offer_terms = CASE WHEN ?1 IN ('submitted', 'interview') THEN NULL WHEN ?8 IS NULL THEN offer_terms ELSE nullif(?8, '') END,
      offer_until = CASE WHEN ?1 IN ('submitted', 'interview') THEN NULL WHEN ?9 IS NULL THEN offer_until ELSE nullif(?9, '') END
      WHERE id = ?5 AND updated_at = ?7 RETURNING id`, data.status, notes, evidenceUrl, at, id, followUpOn, previous, offerTerms, offerUntil, user.isAgent ? null : user.email, todayInDublin()),
    auditStaff(db, user, 'Application updated', id, at, true),
    stmt(db, `SELECT ${APPLICATION_COLUMNS} ${APPLICATION_SOURCE} WHERE a.id = ?`, id),
    // An answer from the employer saved here moves the queue to Reply with it (audited above as the application's update).
    stmt(db, `UPDATE applydesk_queue SET state = 'reply', state_at = ?1, updated_at = ?1 WHERE state = 'applied'
      AND match_id = (SELECT match_id FROM applications WHERE id = ?2 AND updated_at = ?1 AND status IN ('interview', 'offer', 'rejected'))`, at, id),
  ]);
  const application = current.results?.[0];
  if (!application) fail(404, 'This application was not found.');
  if (!updated.results?.length) fail(409, 'Someone else changed this application. Refresh and try again.');
  return json({ application });
}

const STAFF_SUPPORT_PAGE_SIZE = 50;

// byEmail: it came to support@ by email, so the reply is emailed in full. cut: the email was longer than the thread keeps.
// attachments: files that came with it and are not kept here (the copy in the owner's mailbox has them).
async function staffSupport(db, query, whose = null) {
  const before = query.get('before');
  const after = query.get('after');
  if ((before !== null || after !== null) && (!before || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(before) ||
      !after || after.length > 200)) fail(422, 'Choose a valid support message page.');
  const rows = await all(stmt(db, `SELECT s.id, s.candidate_id AS candidateId, c.email, s.message,
      s.created_at AS createdAt, s.reply, s.replied_at AS repliedAt, s.assignee_email AS own, c.lead_email AS lead, m.id AS roleId, m.role, m.company, i.id IS NOT NULL AS byEmail,
      COALESCE(length(COALESCE(i.subject || char(10) || char(10), '') || COALESCE(i.body, '')) > ${INBOUND_MAX_THREAD}, 0) AS cut, COALESCE(i.attachments, 0) AS attachments
    FROM support_messages s JOIN candidates c ON c.id = s.candidate_id LEFT JOIN matches m ON m.id = s.match_id AND m.candidate_id = s.candidate_id
      LEFT JOIN inbound_mail i ON i.candidate_id = s.candidate_id AND i.support_message_id = s.id AND i.status = 'accepted'
    WHERE s.shelf IS NULL AND (?1 IS NULL OR s.created_at < ?1 OR (s.created_at = ?1 AND s.id > ?2)) AND ${whose ? whose[0].replaceAll('??', '?4') : '?4 IS NULL'}
    ORDER BY s.created_at DESC, s.id LIMIT ?3`, before, after, STAFF_SUPPORT_PAGE_SIZE + 1, whose && whose[1]));
  const messages = rows.slice(0, STAFF_SUPPORT_PAGE_SIZE).map(row=>{
    const message = { ...row, byEmail: Boolean(row.byEmail), cut: Boolean(row.cut) };
    if(message.reply) return message;
    const complaint=SUPPORT_REFUND_PATTERN.test(message.message);
    return {...message,reviewKind:complaint?'Complaint or billing decision':'Needs a founder reply',
      suggestedReply:complaint
        ? 'Thanks for telling us what happened. The GradHarbour team will review your request and follow up here with the next step.'
        : 'Thanks for getting in touch. The GradHarbour team will look into your request and follow up here.'};
  });
  const last = messages.at(-1);
  return { messages, next: rows.length > STAFF_SUPPORT_PAGE_SIZE ? { before: last.createdAt, after: last.id } : null };
}

async function staffSupportReplies(db, id, query) {
  const before = query.get('before');
  const cursor = before === null ? null : Number(before);
  if (before !== null && (!Number.isSafeInteger(cursor) || cursor < 1)) fail(422, 'Choose a valid support reply page.');
  const rows = await all(stmt(db, `SELECT id, reply, created_at AS createdAt, actor_email AS actorEmail
    FROM support_replies WHERE message_id = ?1 AND (?2 IS NULL OR id < ?2)
    ORDER BY id DESC LIMIT ?3`, id, cursor, STAFF_SUPPORT_PAGE_SIZE + 1));
  if (!rows.length && before === null) {
    const message = await stmt(db, `SELECT reply, COALESCE(replied_at, created_at) AS createdAt
      FROM support_messages WHERE id = ?`, id).first();
    if (!message) fail(404, 'This support message was not found.');
    return json({ replies: message.reply ? [message] : [], next: null });
  }
  const replies = rows.slice(0, STAFF_SUPPORT_PAGE_SIZE);
  return json({ replies, next: rows.length > STAFF_SUPPORT_PAGE_SIZE ? replies.at(-1).id : null });
}

// The answer to a customer's message. It shows in their dashboard, and one email goes for each saved reply: the answer in full
// to a customer who wrote by email, a short notice to one who wrote in the dashboard (support-drafts.mjs).
async function replySupport(request, env, user, id, origin) {
  const db = env.DB;
  const data = await readJson(request);
  const reply = field(data.reply, 'Reply', 2000, true);
  const thread = await stmt(db, `SELECT s.id, s.candidate_id AS candidateId, i.id AS mailId, i.from_address AS mailFrom, i.subject AS mailSubject
    FROM support_messages s LEFT JOIN inbound_mail i ON i.candidate_id = s.candidate_id AND i.support_message_id = s.id AND i.status = 'accepted'
    WHERE s.id = ?`, id).first();
  if (!thread) fail(404, 'This support message was not found.');
  const mail = thread.mailId ? { id: thread.mailId, from: thread.mailFrom, subject: thread.mailSubject } : null;
  const problems = mail ? copyProblems(reply, 'email') : [];
  if (problems.length) fail(422, 'This reply is emailed to the customer, so change it first. ' + problems.join('. ') + '.');
  const at = now();
  const [, , , , saved] = await batch(db, [
    stmt(db, `INSERT INTO support_replies (message_id, reply, created_at)
      SELECT id, reply, COALESCE(replied_at, created_at) FROM support_messages
      WHERE id = ? AND reply IS NOT NULL AND reply <> ?
        AND NOT EXISTS (SELECT 1 FROM support_replies WHERE message_id = ?)`, id, reply, id),
    stmt(db, `UPDATE support_messages SET reply = ?, replied_at = ? WHERE id = ?
      AND (reply IS NULL OR reply <> ?)`, reply, at, id, reply),
    auditStaff(db, user, 'Support reply sent', id, at, true),
    stmt(db, `INSERT INTO support_replies (message_id, reply, created_at, actor_email)
      SELECT id, ?, ?, ? FROM support_messages WHERE id = ? AND changes() > 0`, reply, at, user.email, id),
    stmt(db, `SELECT s.id, s.candidate_id AS candidateId, s.message, s.created_at AS createdAt,
      s.reply, s.replied_at AS repliedAt, c.email FROM support_messages s
      JOIN candidates c ON c.id = s.candidate_id WHERE s.id = ?`, id),
    ...supportReplyMail(db, thread, mail, reply, user, at),
  ]);
  const message = saved.results?.[0];
  if (!message) fail(404, 'This support message was not found.');
  if (message.repliedAt !== at) return json({ message, emailed: false, emailKind: null, emailNote: 'This reply was already saved, so no new email went.' });
  return json({ message, ...await supportReplySend(env, origin, 'support-reply-' + id + '-' + at, mail ? 'reply' : 'notice') });
}

// Activity log search: newest first, 50 a page. q matches a tracking id, an email (actor or person), an action, or a
// subject or candidate id; kind filters customer, staff, agent, system or visitor rows.
const ACTIVITY_KINDS = ['customer', 'staff', 'agent', 'system', 'visitor'];
// The log of everything, the newest first, 50 lines at a time. topic: as in the timeline of a customer (role-timeline.mjs). person: what one teammate
// did. from, to: Irish days. choices=1: also what the page can choose from. Every line has the words and the role that a timeline shows.
async function staffActivity(env, query) {
  const db = gatherReads(env.DB);
  const kind = query.get('kind') || '', topic = query.get('topic') || '';
  if (kind && !ACTIVITY_KINDS.includes(kind)) fail(422, 'Choose a valid activity type.');
  if (topic && !Object.hasOwn(TIMELINE_TOPICS, topic)) fail(422, 'Choose a topic: ' + Object.keys(TIMELINE_TOPICS).join(', ') + '.');
  const q = field(query.get('q'), 'Search', 120), customer = field(query.get('customer'), 'Customer', 200), person = field(query.get('person'), 'Person', 254);
  const before = query.get('before') ? Number(query.get('before')) : null;
  if (before !== null && !Number.isSafeInteger(before)) fail(422, 'Choose a valid page.');
  const { start, end } = crmRange(query);
  const about = timelineTopicSql(topic, '?9');
  const [rows, team, customers] = await Promise.all([all(stmt(db, `SELECT s.id, s.tracking_id AS trackingId, s.actor_kind AS kind, s.actor_id AS actorId, s.actor_email AS actorEmail, s.action,
      s.subject_id AS subjectId, s.candidate_id AS candidateId, c.email AS candidateEmail, ${CUSTOMER_NAME} AS customer, s.details, s.occurred_at AS occurredAt, m.id AS roleId, m.role, m.company
    FROM staff_activity s LEFT JOIN candidates c ON c.id = s.candidate_id ${CUSTOMER_NAME_JOINS} LEFT JOIN matches m ON m.id = ${TIMELINE_LOG_ROLE} AND m.candidate_id = s.candidate_id
    WHERE (?1 = '' OR s.actor_kind = ?1) AND (?2 IS NULL OR s.id < ?2) AND (?5 = '' OR s.candidate_id = ?5) AND (?6 = '' OR (s.actor_kind = 'staff' AND s.actor_email = ?6 COLLATE NOCASE))
      AND (?7 IS NULL OR s.occurred_at >= ?7) AND (?8 IS NULL OR s.occurred_at < ?8) AND (?9 = '' OR ${about.sql})
      AND (?3 IS NULL OR upper(s.tracking_id) = upper(?4) OR s.subject_id = ?4 OR s.candidate_id = ?4
        OR ${searchIn("concat_ws(' ', s.actor_email, c.email, s.action)", '?3')})
    ORDER BY s.id DESC LIMIT 51`, kind, before, searchWays(q), q, customer, person, start, end, topic ? about.words : '')),
  ...(query.get('choices') ? [crmTeam({ ...env, DB: db }), all(stmt(db, `SELECT c.id, c.email, ${CUSTOMER_NAME} AS name FROM candidates c ${CUSTOMER_NAME_JOINS} ORDER BY COALESCE(${CUSTOMER_NAME}, c.email) COLLATE NOCASE LIMIT 5000`))] : [])]);
  const page = rows.slice(0, 50).map((row) => {
    const details = jsonOr(row.details, null), of = timelineTopicOf(row.action);
    return { ...row, details, topic: TIMELINE_TOPICS[of], title: timelineWords(row.action), alert: TIMELINE_ALERTS.has(row.action), from: of === 'account' ? [details?.device, timelineCountry(details?.country)].filter(Boolean).join(', ') : '' };
  });
  return json({ activity: page, nextBefore: rows.length > 50 ? page.at(-1).id : null,
    ...(team ? { choices: { topics: Object.entries(TIMELINE_TOPICS), people: team.map(({ email }) => email).sort(), customers } } : {}) });
}

async function staffRoute(request, env, url, user) {
  const { DB } = env;
  const { pathname, searchParams } = url;
  const method = request.method;
  const crmResponse = await crmStaffRoute(request, env, url, user);
  if (crmResponse) return crmResponse;
  const launchResponse = await launchRoute(request, env, url, user);
  if (launchResponse) return launchResponse;
  if (pathname === '/api/staff/computers' || pathname.startsWith('/api/staff/computers/')) return staffComputersRoute(request, env, url, user);
  // The forms in the windows on those computers (window-link.mjs), and alerts on a phone (push.mjs).
  const windowOrPush = pathname.startsWith('/api/staff/window') ? await staffWindowRoute(request, env, url, user) : pathname.startsWith('/api/staff/push') ? await staffPushRoute(request, env, url, user) : null;
  if (windowOrPush) return windowOrPush;
  const alertsResponse = await opsAlertsRoute(request, env, url);
  if (alertsResponse) return alertsResponse;
  if (method === 'GET') {
    if (pathname === '/api/staff/calendar') return json(await opsAppointments(DB, opsDateRange(searchParams, 62), controlledPilot(env), true));
    if (pathname === '/api/staff/reporting') return opsReport(DB, opsDateRange(searchParams, 90), controlledPilot(env));
    if (pathname === '/api/staff/employer-inbox') return opsEmployerInbox(DB, searchParams, controlledPilot(env));
  }
  if (pathname === '/api/staff/workflow' && method === 'GET') return workflowSteps(env, searchParams.has('customer') ? searchParams.get('customer') : null);
  if (pathname === '/api/staff/workflow/customers' && method === 'GET') return workflowCustomers(env);
  if (pathname === '/api/staff/workflow/layout') {
    if (method === 'GET') return workflowLayout(env);
    if (method === 'PUT') return workflowSaveLayout(request, env, user);
    fail(405, 'Use GET or PUT for the workflow layout.');
  }
  const automationsResponse = await automationsRoute(request, env, user, url);
  if (automationsResponse) return automationsResponse;
  const rulesResponse = await writerRulesRoute(request, env, url, user);
  if (rulesResponse) return rulesResponse;
  const templatesResponse = await cvTemplatesRoute(request, env, url, user) || await cvFormatsRoute(request, env, url, user);
  if (templatesResponse) return templatesResponse;
  const knowledgeResponse = await knowledgeRoute(request, env, url, user);
  if (knowledgeResponse) return knowledgeResponse;
  if (pathname === '/api/staff/access') {
    if (method === 'GET') return listStaffAccess(env, user);
    if (method === 'PUT') return updateStaffAccess(request, env, user);
    fail(405, 'Use GET or PUT to manage team access.');
  }
  if (pathname === '/api/staff/candidates' && method === 'GET') return staffCandidates(DB, searchParams);
  const fileResponse = await staffCustomerFileRoute(request, env, url, user);
  if (fileResponse) return fileResponse;
  const viewResponse = await customerViewRoute(request, env, url, user);
  if (viewResponse) return viewResponse;
  const funnelResponse = await staffFunnelRoute(request, env, url, user);
  if (funnelResponse) return funnelResponse;
  const servicesResponse = await staffServicesRoute(request, env, url, user);
  if (servicesResponse) return servicesResponse;
  const boardResponse = await customerBoardRoute(request, env, url);
  if (boardResponse) return boardResponse;
  const appResponse = await appBoardRoute(request, env, url, user) || await appWishRoute(request, env, url, user) || await appRoomsRoute(request, env, url, user) || await appAutoRoute(request, env, url, user);
  if (appResponse) return appResponse;
  const listsResponse = await roleListsRoute(request, env, url, user);
  if (listsResponse) return listsResponse;
  const reportsResponse = await staffReportsRoute(request, env, url, user);
  if (reportsResponse) return reportsResponse;
  const linksResponse = await staffLinksRoute(request, env, url, user);
  if (linksResponse) return linksResponse;
  const accessResponse = await staffAccessRoute(request, env, url, user);
  if (accessResponse) return accessResponse;
  const setupResponse = await customerSetupRoute(request, env, url, user);
  if (setupResponse) return setupResponse;
  const questionsResponse = await formQuestionsRoute(request, env, url, user);
  if (questionsResponse) return questionsResponse;
  const autopilotResponse = await applydeskAutopilotRoute(request, env, url, user);
  if (autopilotResponse) return autopilotResponse;
  const cloudResponse = await applydeskCloudRoute(request, env, url, user);
  if (cloudResponse) return cloudResponse;
  const vaultResponse = await applydeskVaultRoute(request, env, url, user);
  if (vaultResponse) return vaultResponse;
  const connectionsResponse = await applydeskConnectionsRoute(request, env, url, user);
  if (connectionsResponse) return connectionsResponse;
  const hiringContactsResponse = await hiringContactsStaffRoute(request, env, url, user);
  if (hiringContactsResponse) return hiringContactsResponse;
  const studioResponse = await scrapeStudioStaffRoute(request, env, url, user);
  if (studioResponse) return studioResponse;
  const engineResponse = await engineStaffRoute(request, env, url, user) || await cvPanelRoute(request, env, url, user) || await interviewPageRoute(request, env, url, user) || await jobFitsRoute(request, env, url, user) || await outreachStaffRoute(request, env, url, user) || await linkedinStaffRoute(request, env, url, user) || await liveStaffRoute(request, env, url, user) || await workRoute(request, env, url, user) || await teamMailRoute(request, env, url, user) || await mailingsRoute(request, env, url, user) || await roleTimelineRoute(request, env, url, user) || await employerMailRoute(request, env, url, user);
  if (engineResponse) return engineResponse;
  const noticesResponse = await noticesRoute(request, env, url, user);
  if (noticesResponse) return noticesResponse;
  const detailsResponse = await detailsStaffRoute(request, env, url, user) || await staffWeeklyGoal(request, env, url, user) || await staffDetails(request, env, url, user) || await connectStaffRoute(request, env, url, user) || await connectManyRoute(request, env, url, user) || await mailboxStaffRoute(request, env, url, user);
  if (detailsResponse) return detailsResponse;
  const whatsappResponse = await whatsappStaffRoute(request, env, url, user);
  if (whatsappResponse) return whatsappResponse;
  const dataResponse = await dataPageRoute(request, env, url, user);
  if (dataResponse) return dataResponse;
  const candidate = pathname.match(/^\/api\/staff\/candidates\/([^/]+)$/);
  if (candidate && method === 'GET') return staffCandidate(DB, decodePath(candidate[1]));
  if (pathname === '/api/staff/contact' && method === 'GET') return messagesOf(env, user, searchParams, listEnquiries, WORK_WEBSITE_ROWS, 'enquiries');
  const enquiry = pathname.match(/^\/api\/staff\/contact\/([^/]+)$/);
  if (enquiry && method === 'PATCH') return changeEnquiryState(request, DB, user, decodePath(enquiry[1]));
  if (enquiry && method === 'DELETE') {
    const id = decodePath(enquiry[1]);
    // The message row holds the only button that cancels its call, so a call that is still to come is cancelled first
    // (QA 23 Dec 2026). Otherwise the time stays taken and the guest is still expected.
    const at = now();
    const upcoming = "SELECT starts_at AS startsAt FROM intro_calls WHERE enquiry_id = ?1 AND status = 'booked' AND starts_at > ?2";
    await batch(DB, [
      dpToBin(DB, 'public_enquiries', id, user, at, ` AND NOT EXISTS (${upcoming})`),
      auditStaff(DB, user, 'Deleted website message', id, at, true),
    ]);
    const call = await stmt(DB, upcoming, id, at).first();
    if (call) fail(409, 'Cancel the call first. This message has a call booked for ' + introCallLabel(call.startsAt) + '. Choose “Cancel call” under “More”, then delete the message.');
    return new Response(null, { status: 204 });
  }
  // Fit check leads: reached by the owner and admins (see staffNeed and the role check in worker.mjs).
  if (pathname === '/api/staff/leads' && method === 'GET') return staffLeads(DB, searchParams);
  const lead = pathname.match(/^\/api\/staff\/leads\/([^/]+)$/);
  if (lead && method === 'PATCH') return changeLeadStatus(request, DB, user, decodePath(lead[1]));
  if (pathname === '/api/staff/cv-cleanup' && method === 'POST') return json(await flushCvCleanup(env));
  if (pathname === '/api/staff/support' && method === 'GET') return messagesOf(env, user, searchParams, staffSupport, WORK_SUPPORT_ROWS, 'messages');
  if (pathname === '/api/staff/activity' && method === 'GET') return staffActivity(env, searchParams);
  if (pathname === '/api/staff/agents' || pathname.startsWith('/api/staff/agents/')) return staffAgentsRoute(request, env, url, user);
  if (pathname === '/api/staff/matches' && method === 'POST') return addMatch(request, DB, user);
  if (pathname === '/api/staff/applications' && method === 'POST') return recordApplication(request, DB, user);
  const tailored = pathname.match(/^\/api\/staff\/matches\/([^/]+)\/cv$/);
  if (tailored && method === 'POST') return saveTailoredCv(request, env, user, decodePath(tailored[1]));

  const cv = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/cv\/([^/]+)$/);
  if (cv && method === 'GET') {
    const cvId = decodePath(cv[2]);
    const file = await downloadCv(env, decodePath(cv[1]), cvId);
    await run(auditStaff(DB, user, 'CV downloaded', cvId, now()));
    return file;
  }

  const support = pathname.match(/^\/api\/staff\/support\/([^/]+)$/);
  if (support && method === 'PATCH') return replySupport(request, env, user, decodePath(support[1]), url.origin);
  if (support && method === 'GET') return staffSupportReplies(DB, decodePath(support[1]), searchParams);

  const app = pathname.match(/^\/api\/staff\/applications\/([^/]+)$/);
  if (app && method === 'PATCH') return updateApplication(request, DB, user, decodePath(app[1]));

  if (method === 'GET' && (pathname === '/api/staff/matches' || pathname === '/api/staff/applications')) {
    const candidateId = field(searchParams.get('candidateId'), 'Candidate', 200, true);
    if (!await candidateExists(DB, candidateId)) fail(404, 'This candidate was not found.');
    return pathname.endsWith('/matches')
      ? json({ matches: await listMatches(DB, candidateId) })
      : applicationPage(DB, candidateId, searchParams);
  }
  fail(404, 'This page was not found.');
}
