// Retention limits and deletion reminders (audit items 84 and 85; docs/OPERATIONS.md "Alerts, backups and retention").
// Run once a day by the hourly ops cron at 03:15 UTC (opsHourly in ops-alerts.mjs). The periods the privacy notice states
// are kept where they were: website messages (RETENTION_DAYS, facts.mjs), fit-check and call bookings (KEEP_LEADS_DAYS,
// public.mjs) and job-site logins after a service ends (VAULT_PURGE_DAYS, applydesk-vault.mjs). The notice does not name
// the periods below, so they are cautious ones that keep records only while the team still needs them. Change a period here
// and in docs/OPERATIONS.md together.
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
  // Job-site logins of a customer who never had a paid service, counted from when the login was last saved.
  vaultNoServiceDays: 30,
  // Ops records: scheduled job runs, server error counts and resolved alerts.
  opsDays: 90,
  // Deletion requests (GDPR gives one month): a task for the owner at day 21, a red alert from day 28.
  deletionTaskDays: 21,
  deletionAlertDays: 28,
});
const RETENTION_PROOFS_PER_RUN = 50;
const RETENTION_VAULT_PER_RUN = 20;

const retentionBefore = (at, days) => new Date(Date.parse(at) - days * 86400000).toISOString();
const retentionChanges = (result) => result?.meta?.changes ?? 0;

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
    stmt(db, 'DELETE FROM ops_runs WHERE started_at < ?', before(RETENTION.opsDays)),
    stmt(db, 'DELETE FROM ops_error_counts WHERE day < ?', before(RETENTION.opsDays).slice(0, 10)),
    stmt(db, 'DELETE FROM ops_alerts WHERE resolved_at IS NOT NULL AND resolved_at < ?', before(RETENTION.opsDays)),
  ]);
  const [whatsappMessages, whatsappChats, whatsappOptOuts, activity, imports, inboundRefused, inboundCustomer, opsRuns, opsErrors, opsAlerts] = results.map(retentionChanges);
  // Screenshots: the file first, then the key, so a file that can not be removed is tried again tomorrow.
  let proofs = 0;
  for (const row of await all(stmt(db, `SELECT id, proof_key AS proofKey FROM applydesk_cloud_sessions WHERE proof_key IS NOT NULL
    AND COALESCE(closed_at, updated_at) < ? ORDER BY COALESCE(closed_at, updated_at) LIMIT ?`, before(RETENTION.proofDays), RETENTION_PROOFS_PER_RUN))) {
    try {
      await env.BUCKET.delete(row.proofKey);
      await run(stmt(db, 'UPDATE applydesk_cloud_sessions SET proof_key = NULL WHERE id = ? AND proof_key = ?', row.id, row.proofKey));
      await run(stmt(db, 'UPDATE applydesk_proofs SET screenshot_key = NULL WHERE screenshot_key = ?', row.proofKey)); // the role stays Sent with proof
      proofs += 1;
    } catch {
      console.error('Retention: a confirmation screenshot could not be removed; it is tried again tomorrow');
    }
  }
  // Screenshots a team member added as proof of sending (job engine v2): the same year, the same order.
  for (const row of await all(stmt(db, `SELECT match_id AS matchId, screenshot_key AS proofKey FROM applydesk_proofs WHERE screenshot_key IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM applydesk_cloud_sessions s WHERE s.proof_key = applydesk_proofs.screenshot_key) AND updated_at < ? ORDER BY updated_at LIMIT ?`,
  before(RETENTION.proofDays), RETENTION_PROOFS_PER_RUN))) {
    try {
      await env.BUCKET.delete(row.proofKey);
      await run(stmt(db, 'UPDATE applydesk_proofs SET screenshot_key = NULL WHERE match_id = ? AND screenshot_key = ?', row.matchId, row.proofKey));
      proofs += 1;
    } catch {
      console.error('Retention: a confirmation screenshot could not be removed; it is tried again tomorrow');
    }
  }
  // Job-site logins of customers who never had a paid service (applydeskVaultPurge covers those whose service ended).
  let logins = 0;
  for (const row of await all(stmt(db, `SELECT v.id, v.candidate_id AS candidateId, v.host FROM applydesk_portal_accounts v
    WHERE NOT EXISTS (SELECT 1 FROM customer_services s WHERE s.candidate_id = v.candidate_id) AND v.updated_at < ?
    ORDER BY v.updated_at, v.id LIMIT ?`, before(RETENTION.vaultNoServiceDays), RETENTION_VAULT_PER_RUN))) {
    await batch(db, [stmt(db, 'DELETE FROM applydesk_portal_accounts WHERE id = ?', row.id),
      trackActivity(db, 'system', applydeskSystem(), 'Portal password deleted (no paid service)', row.candidateId, at,
        { candidateId: row.candidateId, details: { host: row.host }, afterWrite: true })]);
    logins += 1;
  }
  return { detail: { whatsappMessages, whatsappChats, whatsappOptOuts, activity, imports, inboundRefused, inboundCustomer, proofs, logins,
    opsRuns, opsErrors, opsAlerts } };
}

// Day 21 of a deletion request: one task for the first owner, due at day 28, naming no customer. Made once per request (the
// marker goes when the customer is deleted, in serviceApproveDeletion). The red alert from day 28 is in opsProblems.
async function deletionReminders(env, at = now()) {
  const db = env.DB;
  const owner = ownerEmails(env)[0];
  if (!owner) return { status: 'skipped', detail: { reason: 'no owner email' } };
  const due = await all(stmt(db, `SELECT d.candidate_id AS id, d.requested_at AS requestedAt FROM service_deletion_requests d
    WHERE d.requested_at <= ? AND NOT EXISTS (SELECT 1 FROM automation_state s WHERE s.key = 'deletion-task:' || d.candidate_id)
    ORDER BY d.requested_at LIMIT 20`, retentionBefore(at, RETENTION.deletionTaskDays)));
  const day = (iso, plus = 0) => new Date(Date.parse(iso) + plus * 86400000).toISOString().slice(0, 10);
  for (const row of due) {
    const key = 'deletion-task:' + row.id;
    const notes = `A customer asked for their data to be deleted on ${day(row.requestedAt)}. GDPR gives one month: complete it by `
      + `${day(row.requestedAt, 30)} in Operations > Application service > Deletion requests. From day ${RETENTION.deletionAlertDays} the owners get a red alert.`;
    await batch(db, [
      stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
        checklist, position, created_by, created_at, updated_at, done_at) SELECT ?1, NULL, ?2, ?3, 'todo', 'high', ?4, ?5, NULL, NULL, '[]', ?6, 'automation', ?7, ?7, NULL
        WHERE NOT EXISTS (SELECT 1 FROM automation_state WHERE key = ?8)`,
      crypto.randomUUID(), 'Deletion request waiting ' + RETENTION.deletionTaskDays + ' days', notes, owner, day(row.requestedAt, RETENTION.deletionAlertDays),
      Date.now(), at, key),
      stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING', key, '1', at),
    ]);
  }
  return { detail: { tasks: due.length } };
}
