// Retention limits and deletion reminders (audit items 84 and 85; docs/OPERATIONS.md "Alerts, backups and retention").
// Run once a day by the hourly ops cron at 03:15 UTC (opsHourly in ops-alerts.mjs). The periods the privacy notice states
// are kept where they were: website messages (RETENTION_DAYS, facts.mjs), fit-check and call bookings (KEEP_LEADS_DAYS,
// public.mjs) and job-site logins after a service ends (VAULT_PURGE_DAYS, applydesk-vault.mjs). The periods below are
// cautious ones that keep records only while the team still needs them. The privacy notice states them too (dist/privacy.html
// and dist/data-privacy.html, "How long we keep it"; server/check-public-legal.mjs compares them). Change a period here, in
// docs/OPERATIONS.md and in both privacy pages together. Rows are read and written in batches, never one call per row: the hour's
// other jobs share the same 50 database calls (QA 23 Dec 2026, A1).
const RETENTION = Object.freeze({
  // WhatsApp messages with the company number. A chat with no message left goes too, unless the person opted out: then
  // only the number stays (name cleared), so the opt-out is still honoured.
  whatsappDays: 90,
  // The activity log (staff_activity): who did what, kept for a year for security checks and disputes.
  activityDays: 365,
  // Contacts import records (file name and counts). The people and companies imported stay; only the link to the import goes.
  crmImportsDays: 365,
  // Mail to support@: refused or duplicate copies (no thread made). A customer's copies go after a year; the thread they
  // started stays in their support messages until the account is deleted. Other copies: RETENTION_DAYS (public.mjs).
  inboundRefusedDays: 30,
  inboundCustomerDays: 365,
  // Cloud-run confirmation screenshots in the file store, counted from when the session closed. They are the proof that an
  // application was sent, so they stay long enough for an Interview Guarantee claim.
  proofDays: 365,
  // Hiring contacts (hiring_contacts: work addresses of employers' HR, talent and hiring-manager staff), counted from when the
  // record last changed. A contact that a customer's application record still names (hiring_contact_sends, which goes when
  // that customer is deleted) stays. The do-not-contact list (hiring_contact_optouts) is kept for ever, so an opt-out holds.
  hiringContactDays: 730,
  // Jobs from Scrape Studio (job_finds; adverts, no personal data) and the requests to it that are over have no period here: the team sets it under
  // Operations > Jobs found > Requests (studio-set.mjs; 7 days to start with). See jobsNightly.
  // Hashes of the Message-IDs that came to a job mailbox's address (job_inbox_ids). The helper compares the last two days with them.
  mailIdDays: 5,
  // The link that connects a customer's Gmail (connect_links: its hash and the days), counted from when it was used or ended, or a week after it was asked for.
  connectLinkDays: 30,
  // Job-site logins of a customer who never had a paid service, counted from when the login was last saved.
  vaultNoServiceDays: 30,
  // Ops records: scheduled job runs, server error counts, resolved alerts, and what the team asked the tool that finds roles and its runs
  // (engine_orders, engine_runs), counted from when they ended. The report of a run stays (applydesk_runs).
  opsDays: 90,
  // The lines of the bell of each teammate (staff_notices): numbers of records, and the news an owner or admin wrote.
  noticeDays: 60,
  // Deletion requests (GDPR gives one month): a task for the owner at day 21, a red alert from day 28.
  deletionTaskDays: 21,
  deletionAlertDays: 28,
});
// Where the owner completes a deletion request, in the words of the menu (application-operations.js, "Needs attention").
const DELETION_PLACE = 'Operations > Control > Older engine > Needs attention';
const RETENTION_PROOFS_PER_RUN = 50;
const RETENTION_VAULT_PER_RUN = 20;

const retentionBefore = (at, days) => new Date(Date.parse(at) - days * 86400000).toISOString();
const retentionChanges = (result) => result?.meta?.changes ?? 0;

// Jobs that were found are kept only for some days (Deepak, 30 Dec 2026: "no more than 7days", and "a option where i can ... change any time"), counted from when
// the employer last showed them: a job on the list that was read, or its advert when it was opened. This runs once a day, so what would be too old before the
// next time goes now. What nobody wants any more goes at once (SR_OVER, studio-set.mjs), and so does what was taken out, a "dropped" one. Which customers a job
// suited (job_fits) goes with it; the roles made from it stay.
// The row with the highest number stays, taken out: the next job gets the number after it, and no number may ever mean two jobs.
// At most as many go in one night as can come in a day (SR_NEW_DAY), the oldest first. A request that is over goes after the same days; one that repeats stays
// until somebody cancels it.
function jobsNightly(db, set, at) {
  const over = srOverAt(set, at);
  return [
    stmt(db, `DELETE FROM job_finds WHERE id IN (SELECT id FROM job_finds WHERE id < (SELECT MAX(id) FROM job_finds) AND (status = 'dropped' OR ${SR_OVER}) ORDER BY id LIMIT ${SR_NEW_DAY})`, ...over),
    stmt(db, "DELETE FROM scrape_requests WHERE state IN ('done', 'failed', 'cancelled') AND repeat IS NULL AND COALESCE(done_at, asked_at) < ?", over[0]),
    stmt(db, `UPDATE job_finds SET status = 'dropped', closed_at = ?7, closed_reason = 'Its days here are over.' WHERE id = (SELECT MAX(id) FROM job_finds) AND status <> 'dropped' AND ${SR_OVER}`, ...over, at),
  ];
}

async function retentionRun(env, at = now()) {
  const db = env.DB;
  const before = (days) => retentionBefore(at, days);
  const wa = before(RETENTION.whatsappDays);
  const noMessages = 'NOT EXISTS (SELECT 1 FROM wa_messages m WHERE m.chat_id = wa_chats.id)';
  const results = await batch(db, [
    stmt(db, 'DELETE FROM wa_messages WHERE created_at < ?', wa),
    stmt(db, `DELETE FROM wa_chats WHERE updated_at < ? AND opted_out = 0 AND ${noMessages}`, wa),
    stmt(db, `UPDATE wa_chats SET name = '' WHERE updated_at < ? AND opted_out = 1 AND name <> '' AND ${noMessages}`, wa),
    stmt(db, 'DELETE FROM staff_activity WHERE occurred_at < ?', before(RETENTION.activityDays)),
    stmt(db, 'DELETE FROM crm_imports WHERE created_at < ?', before(RETENTION.crmImportsDays)),
    stmt(db, "DELETE FROM inbound_mail WHERE status IN ('rejected', 'duplicate') AND received_at < ?", before(RETENTION.inboundRefusedDays)),
    stmt(db, 'DELETE FROM inbound_mail WHERE candidate_id IS NOT NULL AND received_at < ?', before(RETENTION.inboundCustomerDays)),
    stmt(db, `DELETE FROM hiring_contacts WHERE updated_at < ? AND NOT EXISTS (SELECT 1 FROM hiring_contact_sends s
      WHERE s.email = hiring_contacts.email)`, before(RETENTION.hiringContactDays)),
    stmt(db, 'DELETE FROM ops_runs WHERE started_at < ?', before(RETENTION.opsDays)),
    stmt(db, 'DELETE FROM ops_error_counts WHERE day < ?', before(RETENTION.opsDays).slice(0, 10)),
    stmt(db, 'DELETE FROM ops_alerts WHERE resolved_at IS NOT NULL AND resolved_at < ?', before(RETENTION.opsDays)),
    stmt(db, 'DELETE FROM engine_orders WHERE COALESCE(done_at, expires_at) < ?', before(RETENTION.opsDays)),
    stmt(db, 'DELETE FROM engine_runs WHERE COALESCE(finished_at, beat_at) < ?', before(RETENTION.opsDays)),
    stmt(db, 'DELETE FROM job_inbox_ids WHERE heard_at < ?', before(RETENTION.mailIdDays)),
    stmt(db, 'DELETE FROM connect_links WHERE COALESCE(used_at, ended_at) < ?1 OR (COALESCE(used_at, ended_at) IS NULL AND asked_at < ?2)', before(RETENTION.connectLinkDays), before(RETENTION.connectLinkDays + CONNECT_DAYS)),
    stmt(db, 'DELETE FROM job_mailbox_states WHERE created_at < ?', before(1)),
    stmt(db, 'DELETE FROM staff_notices WHERE created_at < ?', before(RETENTION.noticeDays)),
    stmt(db, 'DELETE FROM agent_invites WHERE expires_at < ?', before(RETENTION.opsDays)),
    stmt(db, 'DELETE FROM mailing_sends WHERE mailing_id IN (SELECT id FROM mailings WHERE COALESCE(over_at, created_at) < ?)', before(MAILING_KEEP_DAYS)), // who got which marketing email. Its numbers stay
    ...outreachNightly(db, at), // HR emails, their rounds and the people of an upload (OUTREACH_KEEP, outreach-keep.mjs)
    ...linkedinNightly(db, at), // the people a customer writes to on LinkedIn, and the page of a profile (linkedin.mjs). Counted with the ones above
    stmt(db, `SELECT id, proof_key AS proofKey FROM applydesk_cloud_sessions WHERE proof_key IS NOT NULL
      AND COALESCE(closed_at, updated_at) < ? ORDER BY COALESCE(closed_at, updated_at) LIMIT ?`, before(RETENTION.proofDays), RETENTION_PROOFS_PER_RUN),
    // Job-site logins of customers who never had a paid service (applydeskVaultPurge covers those whose service ended).
    stmt(db, `SELECT v.id, v.candidate_id AS candidateId, v.host FROM applydesk_portal_accounts v
      WHERE NOT EXISTS (SELECT 1 FROM customer_services s WHERE s.candidate_id = v.candidate_id) AND v.updated_at < ?
      ORDER BY v.updated_at, v.id LIMIT ?`, before(RETENTION.vaultNoServiceDays), RETENTION_VAULT_PER_RUN),
  ]);
  const [oldProofs, oldLogins] = results.slice(-2).map((result) => result.results || []);
  const [whatsappMessages, whatsappChats, whatsappOptOuts, activity, imports, inboundRefused, inboundCustomer, hiringContacts, opsRuns, opsErrors, opsAlerts, toolOrders, toolRuns, mailIds, connectLinks, connectStates, notices, , mailings, ...outreach] = results.slice(0, -2).map(retentionChanges);
  // Screenshots: the file first, then the key, so a file that can not be removed is tried again tomorrow.
  const removed = [];
  for (const row of oldProofs) {
    try {
      await env.BUCKET.delete(row.proofKey);
      removed.push(stmt(db, 'UPDATE applydesk_cloud_sessions SET proof_key = NULL WHERE id = ? AND proof_key = ?', row.id, row.proofKey));
    } catch {
      console.error('Retention: a confirmation screenshot could not be removed; it is tried again tomorrow');
    }
  }
  // Each login's activity row follows its own delete in the batch, so it is written only when that delete removed the login.
  const writes = [...removed, ...oldLogins.flatMap((row) => [stmt(db, 'DELETE FROM applydesk_portal_accounts WHERE id = ?', row.id),
    trackActivity(db, 'system', applydeskSystem(), 'Portal password deleted (no paid service)', row.candidateId, at,
      { candidateId: row.candidateId, details: { host: row.host }, afterWrite: true })])];
  if (writes.length) await batch(db, writes);
  const deleted = await dpNightly(db, at); // what somebody deleted on the Database page and nobody put back (data-page.mjs)
  // The jobs come last and alone: there are thousands of them, and a fault there stops nothing that has to go by law. Then this night counts as failed.
  const [jobsFound, scrapeRequests] = (await batch(db, jobsNightly(db, await srKept(db, Date.parse(at)), at))).map(retentionChanges);
  return { detail: { whatsappMessages, whatsappChats, whatsappOptOuts, activity, imports, inboundRefused, inboundCustomer, hiringContacts, jobsFound, scrapeRequests, deleted,
    proofs: removed.length, logins: oldLogins.length,
    opsRuns, opsErrors, opsAlerts, toolOrders, toolRuns, mailIds, connectLinks: connectLinks + connectStates, notices, mailings, outreach: outreach.reduce((sum, n) => sum + n, 0) } };
}

// Day 21 of a deletion request that waits for an owner (without a day of its own, accounts.mjs): one task for the first owner, due at day 28, naming no customer. Made once per request (the
// marker goes when the customer is deleted, in serviceApproveDeletion). The red alert from day 28 is in opsProblems.
async function deletionReminders(env, at = now()) {
  const db = env.DB;
  const owner = ownerEmails(env)[0];
  if (!owner) return { status: 'skipped', detail: { reason: 'no owner email' } };
  const due = await all(stmt(db, `SELECT d.candidate_id AS id, d.requested_at AS requestedAt FROM service_deletion_requests d
    WHERE d.requested_at <= ? AND d.goes_on IS NULL AND NOT EXISTS (SELECT 1 FROM automation_state s WHERE s.key = 'deletion-task:' || d.candidate_id)
    ORDER BY d.requested_at LIMIT 20`, retentionBefore(at, RETENTION.deletionTaskDays)));
  const day = (iso, plus = 0) => new Date(Date.parse(iso) + plus * 86400000).toISOString().slice(0, 10);
  const writes = due.flatMap((row) => {
    const key = 'deletion-task:' + row.id;
    const notes = `A customer asked for their data to be deleted on ${day(row.requestedAt)}. GDPR gives one month: complete it by `
      + `${day(row.requestedAt, 30)} in ${DELETION_PLACE} (${automationOrigin(env)}/staff#service-operations). From day ${RETENTION.deletionAlertDays} the owners get a red alert.`;
    return [
      stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
        checklist, position, created_by, created_at, updated_at, done_at) SELECT ?1, NULL, ?2, ?3, 'todo', 'high', ?4, ?5, NULL, NULL, '[]', ?6, 'automation', ?7, ?7, NULL
        WHERE NOT EXISTS (SELECT 1 FROM automation_state WHERE key = ?8)`,
      crypto.randomUUID(), 'Deletion request waiting ' + RETENTION.deletionTaskDays + ' days', notes, owner, day(row.requestedAt, RETENTION.deletionAlertDays),
      Date.now(), at, key),
      stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING', key, '1', at),
    ];
  });
  if (writes.length) await batch(db, writes);
  return { detail: { tasks: due.length } };
}
