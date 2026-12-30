// Service access: the paid services a customer has, with the purchase date and the expiry date. A GradHarbour owner
// gives, changes and removes access in Operations; the team can see it; the customer sees their own on the Overview of their dashboard.
// Dates are Irish calendar dates, and access runs to the end of the expiry date. Removing access keeps the record, with
// who removed it and when, so the customer and the team still see the history. Every change goes to the activity log.

// Which services there are: server/services.mjs.
const ACCESS_VIEWS = new Set(['active', 'ending', 'expired', 'removed', 'all']);
const ACCESS_ENDING_DAYS = 30;
const ACCESS_MAX_DAYS = 3 * 366;
const ACCESS_COLUMNS = `x.id, x.candidate_id AS candidateId, x.service, x.purchased_on AS purchasedOn, x.expires_on AS expiresOn, x.note,
  x.granted_by AS grantedBy, x.granted_at AS grantedAt, x.updated_by AS updatedBy, x.updated_at AS updatedAt,
  x.removed_by AS removedBy, x.removed_at AS removedAt`;

function accessDayCount(from, to) {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
}

function accessAddDays(day, days) {
  return new Date(Date.parse(day + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}

// The Irish calendar day of a stored time, such as the day access was removed.
function accessIrishDay(iso) {
  const parts = Object.fromEntries(dublinDate.formatToParts(new Date(iso)).map(({ type, value }) => [type, value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function accessDate(value, label) {
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00Z') : null;
  if (!date || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value || value < '2020-01-01' || value > '2100-12-31') {
    fail(422, 'Enter the ' + label + ' as a real date.');
  }
  return value;
}

// The purchase date is the day the customer paid, so it cannot be in the future. The expiry date is on or after it.
function accessDates(input, today) {
  const purchasedOn = accessDate(input.purchasedOn, 'purchase date');
  const expiresOn = accessDate(input.expiresOn, 'expiry date');
  if (purchasedOn > today) fail(422, 'The purchase date cannot be after today.');
  if (expiresOn < purchasedOn) fail(422, 'The expiry date must be on or after the purchase date.');
  if (accessDayCount(purchasedOn, expiresOn) > ACCESS_MAX_DAYS) fail(422, 'Access can run for up to 3 years from the purchase date.');
  return { purchasedOn, expiresOn };
}

// One service as the customer sees it (staff adds the note and who changed it). state: active, expired or removed.
function accessItem(row, today, staff) {
  const state = row.removedAt ? 'removed' : row.expiresOn < today ? 'expired' : 'active';
  const item = { service: row.service, label: SERVICE_ACCESS.get(row.service) || row.service, purchasedOn: row.purchasedOn,
    expiresOn: row.expiresOn, state, daysLeft: state === 'active' ? accessDayCount(today, row.expiresOn) : null,
    endedOn: state === 'removed' ? accessIrishDay(row.removedAt) : state === 'expired' ? row.expiresOn : null };
  if (!staff) return item;
  return { id: row.id, ...item, note: row.note, grantedBy: row.grantedBy, grantedAt: row.grantedAt, updatedBy: row.updatedBy,
    updatedAt: row.updatedAt, removedBy: row.removedBy, removedAt: row.removedAt };
}

// Active first, the one that ends soonest at the top; then what has ended, the most recent first.
function accessOrder(first, second) {
  const live = (item) => item.state === 'active' ? 0 : 1;
  return live(first) - live(second) || (live(first) === 0 ? first.expiresOn.localeCompare(second.expiresOn)
    : second.endedOn.localeCompare(first.endedOn)) || first.label.localeCompare(second.label);
}

async function serviceAccessFor(db, candidateId, { staff = false } = {}) {
  const today = todayInDublin();
  const rows = await all(stmt(db, `SELECT ${ACCESS_COLUMNS} FROM customer_services x WHERE x.candidate_id = ?
    ORDER BY x.granted_at DESC LIMIT 100`, candidateId));
  return rows.map((row) => accessItem(row, today, staff)).sort(accessOrder);
}

async function accessRecord(db, candidateId, grantId) {
  const row = await stmt(db, `SELECT ${ACCESS_COLUMNS} FROM customer_services x WHERE x.id = ? AND x.candidate_id = ?`, grantId, candidateId).first();
  if (!row) fail(404, 'This service was not found for this customer.');
  return row;
}

// The live purchase of a service that would overlap: not removed and not expired, other than the one being changed.
function liveAccess(db, candidateId, service, today, exceptId = '') {
  return stmt(db, `SELECT expires_on AS expiresOn FROM customer_services WHERE candidate_id = ? AND service = ? AND id <> ?
    AND removed_at IS NULL AND expires_on >= ? ORDER BY expires_on DESC LIMIT 1`, candidateId, service, exceptId, today).first();
}

function accessTaken(label, live) {
  fail(409, 'This customer already has ' + label + ' until ' + live.expiresOn + '. Change those dates instead.');
}

// ---------- Service emails ----------
// The customer gets an email when a service is given, renewed, has its dates changed, ends or is removed, and when it
// expires (accessScheduled, daily). Each email is a row in service_mail (kind 'access'), queued in the same batch as
// the change and only if the change was written, then sent at once when a sender is set up (customer-links.mjs:
// deliverWeekly, the gateway, Cloudflare or the company Gmail). A service that ends, by a date change or by expiry,
// shares one row id, so it is told once. The team note is never in an email.
const ACCESS_EXPIRY_DAYS = 2;

// "23 December 2026". Plain text work: a new date formatter for every line of a report cost more time than the rest of the report.
const ACCESS_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function accessDayWords(day) {
  return Number(day.slice(8, 10)) + ' ' + ACCESS_MONTHS[Number(day.slice(5, 7)) - 1] + ' ' + day.slice(0, 4);
}

function accessEndedId(grantId, expiresOn) {
  return 'access-' + grantId + '-ended-' + expiresOn;
}

// Queues one email, only when `written` (SQL that finds the changed row) is true at the end of the batch.
function accessNotice(db, id, candidateId, at, payload, written, ...writtenArgs) {
  return stmt(db, `INSERT OR IGNORE INTO service_mail (id, candidate_id, kind, next_at, payload_json)
    SELECT ?, ?, 'access', ?, ? WHERE EXISTS (${written})`, id, candidateId, at, JSON.stringify(payload), ...writtenArgs);
}

// The customer's email for one service event: [subject, body], or null for another kind of mail.
function serviceNoticeCopy(row, origin) {
  const data = JSON.parse(row.payload_json || '{}');
  const services = origin + '/dashboard#services';
  // Set up or changed by the team (customer-setup.mjs).
  const team = setupNoticeCopy(row, origin);
  if (team) return team;
  if (row.kind === 'service-mode') {
    if (data.mode === 'active') return ['Your GradHarbour Application Support is on', 'GradHarbour Application Support is on for your account. '
      + 'Our team decides which roles to apply for, within the job titles and places you set, and a named team member checks each role and CV before we apply. You can pause it at any time in your dashboard.\n\n' + origin + '/dashboard'];
    if (data.mode === 'paused') return ['Your GradHarbour Application Support is paused', 'You paused GradHarbour Application Support. '
      + 'No new applications go out while it is paused. Turn it back on in your dashboard when you are ready.\n\n' + origin + '/dashboard'];
    return ['Your GradHarbour Application Support is off', 'You stopped GradHarbour Application Support. We send no more applications for you. '
      + 'If this was a mistake, reply to this email or start it again in your dashboard.\n\n' + origin + '/dashboard'];
  }
  if (row.kind !== 'access') return null;
  if (data.event === 'support-reply') return supportReplyCopy(row, data, origin);
  const label = SERVICE_ACCESS.get(data.service) || data.service;
  const span = 'from ' + accessDayWords(data.purchasedOn) + ' to ' + accessDayWords(data.expiresOn) + '.';
  const end = 'Access runs to the end of that day. See your services: ' + services;
  // A purchase (audit item 34): thanks, what happens next, and who contacts the customer and when.
  if (data.event === 'given') return ['Thank you for choosing GradHarbour: ' + label, mailGreeting(row) + 'Thank you for choosing GradHarbour. '
    + label + ' is now on for your account, ' + span + '\n\nWhat happens next:\n' + accessNextSteps(data.service) + '\n\n' + end];
  if (data.event === 'renewed') return ['Your GradHarbour service is on again: ' + label, label + ' is on again for your GradHarbour account. It runs ' + span + '\n\n' + end];
  if (data.event === 'changed') return ['Your GradHarbour service dates changed: ' + label, label + ' now runs ' + span + '\n\n' + end];
  if (data.event === 'removed') return ['Your GradHarbour service has ended: ' + label, label + ' was turned off for your GradHarbour account today. '
    + 'If you think this is a mistake, reply to this email.\n\nSee your services: ' + services];
  // The end of Application Support carries the refund window of /refunds (audit item 35): 14 days after the period ends.
  const refund = data.service === 'application-support' ? '\n\nIf you had no interview invitation during your Application Support period, you can ask for a refund '
    + 'within 14 days after it ended. How to ask: ' + origin + '/refunds#interview-refund' : '';
  return ['Your GradHarbour service has ended: ' + label, label + ' ended on ' + accessDayWords(data.expiresOn) + '. To keep it going, reply to this email.'
    + refund + '\n\nSee your services: ' + services];
}

// What happens after a purchase. The reply promise is read from its home (the support settings default in crm.mjs).
function accessNextSteps(service) {
  const contact = 'A member of our team emails you ' + CRM_DEFAULTS.support.replyTime + ' to agree the next steps.';
  if (service === 'application-support') return '1. Upload your CV and set the job titles and places you want in your dashboard, if you have not yet.\n2. '
    + contact + '\n3. Our team then decides which roles to apply for, and a named team member checks each role and CV before we apply.';
  return '1. Upload your current CV in your dashboard, if you have not yet.\n2. ' + contact;
}

// Sends a queued service email now when a sender is set up. A staff change never fails because of email: a failure
// stays queued and is tried again by the daily run.
async function accessSendNow(env, origin, id) {
  if (!id) return;
  try { await deliverWeekly(env, origin, id); } catch (error) { console.error('Service email not sent:', error?.name || 'Error'); }
}

// Daily (wrangler.jsonc triggers): an email for each service that ended in the last two days and was not removed,
// given again or already told, then send what is queued.
async function accessScheduled(env) {
  const db = env.DB;
  const today = todayInDublin();
  await run(stmt(db, `INSERT OR IGNORE INTO service_mail (id, candidate_id, kind, next_at, payload_json)
    SELECT 'access-' || x.id || '-ended-' || x.expires_on, x.candidate_id, 'access', ?1,
      json_object('event', 'expired', 'service', x.service, 'purchasedOn', x.purchased_on, 'expiresOn', x.expires_on)
    FROM customer_services x WHERE x.removed_at IS NULL AND x.expires_on < ?2 AND x.expires_on >= ?3
      AND NOT EXISTS (SELECT 1 FROM customer_services o WHERE o.candidate_id = x.candidate_id AND o.service = x.service
        AND o.removed_at IS NULL AND o.expires_on >= ?2)
    LIMIT 500`, now(), today, accessAddDays(today, -ACCESS_EXPIRY_DAYS)));
  const origin = String(env.GRADHARBOUR_ACCOUNT_ORIGIN || 'https://gradharbour.com').replace(/\/$/, '');
  console.log('Service emails:', JSON.stringify(await deliverWeekly(env, origin, null, { limit: MAIL_RUN })));
}

// Give a service. One live purchase per service: two at once would show the customer two end dates. The check is in the
// insert itself, so two clicks at the same moment still make one row. A past purchase that has already ended can be
// recorded at any time.
async function grantServiceAccess(request, env, origin, user, candidateId) {
  const db = env.DB;
  const input = await readJson(request, 2048);
  const service = field(input.service, 'Service', 40, true);
  if (!SERVICE_ACCESS.has(service)) fail(422, 'Choose a listed service.');
  const label = SERVICE_ACCESS.get(service);
  const today = todayInDublin();
  const { purchasedOn, expiresOn } = accessDates(input, today);
  const note = field(input.note, 'Note', 300);
  if (isCompanyEmail(env, (await stmt(db, 'SELECT email FROM candidates WHERE id = ?', candidateId).first())?.email)) fail(422, COMPANY_IS_NO_CUSTOMER);
  if (expiresOn >= today) {
    const live = await liveAccess(db, candidateId, service, today);
    if (live) accessTaken(label, live);
  }
  const id = crypto.randomUUID();
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?7, ?8 WHERE ?5 < ?9 OR NOT EXISTS (SELECT 1 FROM customer_services
        WHERE candidate_id = ?2 AND service = ?3 AND removed_at IS NULL AND expires_on >= ?9)`,
    id, candidateId, service, purchasedOn, expiresOn, note, user.email, at, today),
    auditStaff(db, user, 'Gave ' + label + ' access (bought ' + purchasedOn + ', expires ' + expiresOn + ')', candidateId, at, true),
    // A past purchase recorded after it ended is history, not a change the customer needs to hear about.
    ...(expiresOn >= today ? [accessNotice(db, 'access-' + id + '-given', candidateId, at, { event: 'given', service, purchasedOn, expiresOn },
      'SELECT 1 FROM customer_services WHERE id = ?', id)] : []),
    ...accountGetsService(db, candidateId),
  ]);
  if (!await stmt(db, 'SELECT 1 FROM customer_services WHERE id = ?', id).first()) {
    accessTaken(label, await liveAccess(db, candidateId, service, today) || { expiresOn });
  }
  if (expiresOn >= today) await accessSendNow(env, origin, 'access-' + id + '-given');
  return json({ services: await serviceAccessFor(db, candidateId, { staff: true }) }, 201);
}

// Change the dates or the note. Moving an expired purchase's expiry date forward renews it, as long as no other
// purchase of the same service is live. Only a real change writes a row and an audit entry.
async function changeServiceAccess(request, env, origin, user, candidateId, grantId) {
  const db = env.DB;
  const input = await readJson(request, 2048);
  const row = await accessRecord(db, candidateId, grantId);
  if (row.removedAt) fail(409, 'This access was removed. Give the service again instead.');
  const label = SERVICE_ACCESS.get(row.service) || row.service;
  const today = todayInDublin();
  const { purchasedOn, expiresOn } = accessDates(input, today);
  const note = input.note === undefined ? row.note : field(input.note, 'Note', 300);
  if (expiresOn >= today) {
    const live = await liveAccess(db, candidateId, row.service, today, grantId);
    if (live) accessTaken(label, live);
  }
  const at = now();
  // What the customer hears: on again (an ended purchase moved forward), ended (moved into the past), new dates, or
  // nothing (a note, or a correction to a purchase that had already ended).
  const wasLive = row.expiresOn >= today;
  const isLive = expiresOn >= today;
  const datesChanged = row.purchasedOn !== purchasedOn || row.expiresOn !== expiresOn;
  const event = !datesChanged ? null : isLive ? (wasLive ? 'changed' : 'renewed') : wasLive ? 'ended' : null;
  const noticeId = !event ? null : event === 'ended' ? accessEndedId(grantId, expiresOn) : 'access-' + grantId + '-' + event + '-' + at;
  await batch(db, [
    stmt(db, `UPDATE customer_services SET purchased_on = ?1, expires_on = ?2, note = ?3, updated_by = ?4, updated_at = ?5
      WHERE id = ?6 AND candidate_id = ?7 AND removed_at IS NULL AND (purchased_on <> ?1 OR expires_on <> ?2 OR note <> ?3)
        AND (?2 < ?8 OR NOT EXISTS (SELECT 1 FROM customer_services o WHERE o.candidate_id = ?7 AND o.service = customer_services.service
          AND o.id <> ?6 AND o.removed_at IS NULL AND o.expires_on >= ?8))`,
    purchasedOn, expiresOn, note, user.email, at, grantId, candidateId, today),
    auditStaff(db, user, 'Changed ' + label + ' access (bought ' + purchasedOn + ', expires ' + expiresOn + ')', candidateId, at, true),
    ...(event ? [accessNotice(db, noticeId, candidateId, at, { event, service: row.service, purchasedOn, expiresOn },
      'SELECT 1 FROM customer_services WHERE id = ? AND updated_at = ? AND expires_on = ?', grantId, at, expiresOn)] : []),
  ]);
  await accessSendNow(env, origin, noticeId);
  return json({ services: await serviceAccessFor(db, candidateId, { staff: true }) });
}

// Remove access now. The record stays, marked removed, with who did it and when.
async function removeServiceAccess(env, origin, user, candidateId, grantId) {
  const db = env.DB;
  const row = await accessRecord(db, candidateId, grantId);
  if (row.removedAt) fail(409, 'This access was already removed.');
  const at = now();
  // Removing a purchase that had already ended takes nothing away from the customer: no email.
  const noticeId = row.expiresOn >= todayInDublin() ? 'access-' + grantId + '-removed' : null;
  await batch(db, [
    stmt(db, `UPDATE customer_services SET removed_by = ?1, removed_at = ?2, updated_by = ?1, updated_at = ?2
      WHERE id = ?3 AND candidate_id = ?4 AND removed_at IS NULL`, user.email, at, grantId, candidateId),
    auditStaff(db, user, 'Removed ' + (SERVICE_ACCESS.get(row.service) || row.service) + ' access', candidateId, at, true),
    ...(noticeId ? [accessNotice(db, noticeId, candidateId, at, { event: 'removed', service: row.service, purchasedOn: row.purchasedOn, expiresOn: row.expiresOn },
      'SELECT 1 FROM customer_services WHERE id = ? AND removed_at = ?', grantId, at)] : []),
  ]);
  await accessSendNow(env, origin, noticeId);
  return json({ services: await serviceAccessFor(db, candidateId, { staff: true }) });
}

// Move a customer from services we no longer offer to today's, in one step: the old ones end now and stay on record, the chosen ones run at least
// to the day the old ones they replace would have ended. Nothing a customer has is made shorter. No email goes out: the names change, not the
// promise, and the team tells the customer. body: { services: [ids on sale] }
async function moveServiceAccess(request, env, user, candidateId) {
  const db = env.DB, today = todayInDublin(), at = now();
  const { services } = await readJson(request, 2048);
  if (!Array.isArray(services) || !services.length || services.length > SERVICE_CATALOGUE.length || new Set(services).size !== services.length || !services.every(serviceOnSale)) fail(422, 'Choose from the services we offer today.');
  const live = (await all(stmt(db, `SELECT ${ACCESS_COLUMNS} FROM customer_services x WHERE x.candidate_id = ? AND x.removed_at IS NULL AND x.expires_on >= ?`, candidateId, today)));
  const old = live.filter((row) => !serviceOnSale(row.service));
  if (!old.length) fail(409, 'This customer has only services we offer today. Reload the page.');
  const last = (rows) => rows.map((row) => row.expiresOn).sort().at(-1);
  const bought = old.map((row) => row.purchasedOn).sort()[0], note = 'In place of ' + old.map((row) => SERVICE_ACCESS.get(row.service) || row.service).join(', ');
  const steps = [];
  for (const service of services) {
    const label = SERVICE_ACCESS.get(service), from = old.filter((row) => SERVICE_CATALOGUE.find(({ id }) => id === row.service)?.becomes.includes(service));
    const has = live.find((row) => row.service === service), until = last(from.length ? from : old);
    if (has) {
      if (!from.length || has.expiresOn >= until) continue;
      steps.push(stmt(db, 'UPDATE customer_services SET expires_on = ?1, updated_by = ?2, updated_at = ?3 WHERE id = ?4 AND removed_at IS NULL AND expires_on < ?1', until, user.email, at, has.id),
        auditStaff(db, user, 'Changed ' + label + ' access (bought ' + has.purchasedOn + ', expires ' + until + ')', candidateId, at, true));
    } else {
      steps.push(stmt(db, `INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?7, ?8 WHERE NOT EXISTS (SELECT 1 FROM customer_services WHERE candidate_id = ?2 AND service = ?3 AND removed_at IS NULL AND expires_on >= ?9)`,
      crypto.randomUUID(), candidateId, service, bought, until, note.slice(0, 300), user.email, at, today),
        auditStaff(db, user, 'Gave ' + label + ' access (bought ' + bought + ', expires ' + until + ')', candidateId, at, true));
    }
  }
  for (const row of old) steps.push(stmt(db, 'UPDATE customer_services SET removed_by = ?1, removed_at = ?2, updated_by = ?1, updated_at = ?2 WHERE id = ?3 AND candidate_id = ?4 AND removed_at IS NULL', user.email, at, row.id, candidateId),
    auditStaff(db, user, 'Removed ' + (SERVICE_ACCESS.get(row.service) || row.service) + ' access', candidateId, at, true));
  await batch(db, steps);
  return json({ services: await serviceAccessFor(db, candidateId, { staff: true }) });
}

// Every customer's services in one list for Operations: active (the soonest to end first), ending in the next 30 days,
// expired, removed, or all. Counts for each view come with it.
async function serviceAccessOverview(db, query) {
  const view = query.get('view') || 'active';
  if (!ACCESS_VIEWS.has(view)) fail(422, 'Choose a listed view.');
  const today = todayInDublin();
  const soon = accessAddDays(today, ACCESS_ENDING_DAYS);
  const [where, ...params] = { active: ['x.removed_at IS NULL AND x.expires_on >= ?', today],
    ending: ['x.removed_at IS NULL AND x.expires_on >= ? AND x.expires_on <= ?', today, soon],
    expired: ['x.removed_at IS NULL AND x.expires_on < ?', today], removed: ['x.removed_at IS NOT NULL'], all: ['1 = 1'] }[view];
  const order = view === 'active' || view === 'ending' ? 'x.expires_on, c.email' : view === 'expired' ? 'x.expires_on DESC, c.email'
    : view === 'removed' ? 'x.removed_at DESC' : 'x.granted_at DESC';
  const [rows, counts] = await Promise.all([
    all(stmt(db, `SELECT ${ACCESS_COLUMNS}, c.email, ${CUSTOMER_NAME} AS name FROM customer_services x JOIN candidates c ON c.id = x.candidate_id
      ${CUSTOMER_NAME_JOINS} WHERE ${where} ORDER BY ${order} LIMIT 200`, ...params)),
    stmt(db, `SELECT COALESCE(SUM(removed_at IS NULL AND expires_on >= ?1), 0) AS active,
        COALESCE(SUM(removed_at IS NULL AND expires_on >= ?1 AND expires_on <= ?2), 0) AS ending,
        COALESCE(SUM(removed_at IS NULL AND expires_on < ?1), 0) AS expired, COALESCE(SUM(removed_at IS NOT NULL), 0) AS removed,
        COUNT(*) AS "all" FROM customer_services`, today, soon).first(),
  ]);
  return json({ today, view, endingDays: ACCESS_ENDING_DAYS, counts,
    services: rows.map((row) => ({ ...accessItem(row, today, true), candidateId: row.candidateId, email: row.email, name: row.name || null })) });
}

// Each customer's live services, for the Customers table, and the ones ending within a week, for Overview.
async function liveAccessByCustomer(db, today) {
  const rows = await all(stmt(db, `SELECT candidate_id AS candidateId, service, expires_on AS expiresOn FROM customer_services
    WHERE removed_at IS NULL AND expires_on >= ? ORDER BY expires_on LIMIT 1000`, today));
  const byCustomer = new Map();
  for (const row of rows) {
    const list = byCustomer.get(row.candidateId) || [];
    list.push({ service: row.service, label: SERVICE_ACCESS.get(row.service) || row.service, expiresOn: row.expiresOn,
      daysLeft: accessDayCount(today, row.expiresOn), onSale: serviceOnSale(row.service) });
    byCustomer.set(row.candidateId, list);
  }
  return byCustomer;
}

function serviceAccessList() {
  return SERVICE_CATALOGUE.map(({ id, name, onSale, covers, work, becomes }) => ({ service: id, label: name, onSale, covers, work, becomes }));
}

async function staffAccessRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/service-access') {
    if (method !== 'GET') fail(405, 'Use GET to list service access.');
    return serviceAccessOverview(env.DB, url.searchParams);
  }
  const match = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/services(?:\/([^/]+))?$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (!await candidateExists(env.DB, id)) fail(404, 'This customer was not found.');
  if (!match[2]) {
    if (method === 'GET') return json({ services: await serviceAccessFor(env.DB, id, { staff: true }), catalogue: serviceAccessList() });
    if (method === 'POST') return grantServiceAccess(request, env, url.origin, user, id);
    fail(405, 'Use GET or POST for a customer’s services.');
  }
  const grantId = decodePath(match[2]);
  if (grantId === 'move' && method === 'POST') return moveServiceAccess(request, env, user, id);
  if (method === 'PATCH') return changeServiceAccess(request, env, url.origin, user, id, grantId);
  if (method === 'DELETE') return removeServiceAccess(env, url.origin, user, id, grantId);
  fail(405, 'Use PATCH to change or DELETE to remove this service.');
}
