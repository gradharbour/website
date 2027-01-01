// Activity log for routes whose handlers do not write their own row: customer changes, website visitor forms and a few
// staff routes. After a successful write the router adds one row with a plain label. A handler that logs its own change
// (trackActivity, auditStaff) marks the request as tracked, so nothing is logged twice. Sign-ins: trackSignIn.
const ACTIVITY_LABELS = [
  [/^\/api\/cv$/, 'CV uploaded'],
  [/^\/api\/cv\/([^/]+)$/, 'CV deleted'],
  [/^\/api\/support$/, 'Support message sent'],
  [/^\/api\/sessions$/, 'Session booked'],
  [/^\/api\/application-service$/, 'Application service setting saved'],
  [/^\/api\/application-service\/deletion$/, 'Data deletion requested'],
  [/^\/api\/application-service\/mailbox\/connect$/, 'Job mailbox connected'],
  [/^\/api\/application-service\/mailbox\/disconnect$/, 'Job mailbox disconnected'],
  [/^\/api\/contact$/, 'Website message received'],
  [/^\/api\/book$/, 'Booking enquiry received'],
  [/^\/api\/fit-check$/, 'Fit check received'],
  [/^\/api\/cv-check-lead$/, 'CV check request received'],
  [/^\/api\/intro-call$/, 'Intro call booked'],
  [/^\/api\/signup$/, 'Early access sign-up'],
  [/^\/api\/staff\/contact\/([^/]+)$/, 'Website message updated'],
  [/^\/api\/staff\/leads\/([^/]+)$/, 'Lead status changed'],
  [/^\/api\/staff\/support\/([^/]+)$/, 'Support reply sent'],
  [/^\/api\/staff\/candidates\/([^/]+)\/deliverables$/, 'Deliverable saved'],
  [/^\/api\/staff\/application-service\/deletion$/, 'Account data deletion approved'],
  [/^\/api\/staff\/application-service\/integrations$/, 'Engine integration switched'],
  [/^\/api\/staff\/cv-cleanup$/, 'CV cleanup run'],
  [/^\/api\/staff\/app\/rooms$/, 'Rules of the Rooms saved'],
  [/^\/api\/staff\/alerts$/, 'Own alerts chosen'],
  [/^\/api\/staff\/push\/test$/, 'Test alert sent'],
  [/^\/api\/staff\/employer-emails\/read$/, 'Employer emails read now'],
  // These write a line of their own when something changed. Without a change, or with a part that was refused, this is the name.
  [/^\/api\/staff\/push\/telegram$/, 'Own Telegram link made'],
  [/^\/api\/staff\/notices\/read$/, 'Own news read'],
  [/^\/api\/staff\/customers$/, 'Several customers changed'],
  [/^\/api\/staff\/job-fits$/, 'Jobs found decided'],
  [/^\/api\/staff\/apply-queue\/decline$/, 'Several roles declined'],
  [/^\/api\/staff\/application-updates\/([^/]+)\/interview$/, 'Interview date saved'],
  [/^\/api\/staff\/candidates\/([^/]+)\/(?:weekly|monthly)-email$/, 'Report by email asked for'],
  [/^\/api\/staff\/candidates\/([^/]+)\/details-checklist\/ask$/, 'Update of the details asked for'],
  [/^\/api\/staff\/linkedin\/([^/]+)\/deliver$/, 'LinkedIn texts given to the customer'],
  [/^\/api\/staff\/outreach\/uploads$/, 'People for HR emails read from a file'],
  [/^\/api\/staff\/outreach\/mails$/, 'HR email written by hand'],
  [/^\/api\/staff\/outreach\/rounds\/([^/]+)\/plan$/, 'Round of HR emails planned'],
  [/^\/api\/staff\/crm\/activities$/, 'Note in Contacts saved'],
  [/^\/api\/staff\/crm\/imports$/, 'File with people read into Contacts'],
  [/^\/api\/staff\/data\/one$/, 'Record looked through on the Database page'],
  [/^\/api\/staff\/knowledge\/(?:seed|import-templates)$/, 'Starter texts of the library loaded'],
  [/^\/api\/staff\/knowledge\/([^/]+)$/, 'Knowledge entry saved'],
  [/^\/api\/intro-call\/manage$/, 'Intro call changed by the visitor'],
  [/^\/api\/support\/([^/]+)\/replies$/, 'Support message answered by the customer'],
  [/^\/api\/me\/addresses\/again$/, 'Link for the own address sent again'],
];
const ACTIVITY_VISITOR = { id: 'visitor', email: 'website visitor' };

async function trackRequest(env, kind, actor, request, pathname, response, candidateId = null) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method) || !response || response.status >= 400 || actor.tracked) return;
  const found = ACTIVITY_LABELS.find(([pattern]) => pattern.test(pathname));
  let action = found ? found[1] : request.method + ' ' + pathname.replace(/\/[^/]{24,}(?=\/|$)/g, '/:id');
  let details = null;
  if (found?.[1] === 'Application service setting saved') {
    try {
      const body = await response.clone().json();
      if (body.mode) {
        details = { mode: body.mode, revision: body.revision ?? null };
        // The change by name. The same setting pressed again is not a change and keeps the general label.
        const before = await stmt(env.DB, 'SELECT mode FROM application_permission_events WHERE candidate_id = ? AND revision = ?', candidateId || actor.id, (body.revision || 0) - 1).first();
        if (before?.mode !== body.mode) action = { active: 'Application service turned on', paused: 'Application service paused', withdrawn: 'Application service stopped' }[body.mode] || action;
      }
    } catch { /* The label alone is enough. */ }
  }
  const subject = found ? pathname.match(found[0])[1] || (candidateId || pathname) : pathname;
  try {
    await run(trackActivity(env.DB, kind, actor, action, subject, now(), { candidateId, details }));
  } catch (error) {
    console.error('Activity log write failed:', error?.name || 'Error');
  }
}

// Work the system does on its own: the application engine and the mail sender. One row per new submission, employer
// update and sent email; afterWrite keeps it to writes that really happened (a retry that changes nothing logs nothing).
const ACTIVITY_ENGINE = { id: 'system:engine', email: 'application engine' };
const ACTIVITY_MAILER = { id: 'system:mail', email: 'mail sender' };
function systemActivity(db, actor, action, subjectId, candidateId, at, details = null) {
  return trackActivity(db, 'system', actor, action, subjectId, at, { candidateId, details, afterWrite: true });
}
function mailActivity(db, row, at) {
  const label = { weekly: 'Weekly report sent', monthly: 'Monthly report sent', access: 'Service email sent', 'service-mode': 'Application service email sent', 'account-setup': 'Account set-up email sent' }[row.kind];
  return systemActivity(db, ACTIVITY_MAILER, label || 'Email sent: ' + String(row.kind).replace(/-/g, ' '),
    row.id, row.candidate_id, at);
}

// Sign-ins. With Google sign-in each sign-in and sign-out is logged when it happens. With the hosting platform's sign-in
// there is no sign-in request, so the first visit in 12 hours is logged as the sign-in. With the request, the row also
// keeps the country and the browser and system family (signInPlace in customer-file.mjs), never the IP address.
async function trackSignIn(env, user, method, action = 'Signed in', request = null) {
  if (!user) return;
  try {
    const role = await operationsRole(env, user);
    const at = now();
    await run(trackActivity(env.DB, role ? 'staff' : 'customer', user, action, user.id, at, {
      candidateId: role ? null : user.id, details: { method, ...signInPlace(request), ...(role ? { role } : {}) },
      onceSince: method === 'platform' && action === 'Signed in' ? new Date(Date.parse(at) - 12 * 3600000).toISOString() : null,
    }));
  } catch (error) {
    console.error('Activity log write failed:', error?.name || 'Error');
  }
}
