// The customer's own dashboard for the team, read only (Deepak, 22 Dec 2026: "make an easy access to customer dashboard
// and jobs applied"). Owners and admins (the 'audit' permission, as for the customer file) open /dashboard?customer=<id>
// and see the page exactly as that customer sees it.
//   GET /api/staff/candidates/:id/view/<path>   the answer the customer gets from /api/<path>
// Only the reads the dashboard makes are open (VIEW_READS). Every change is refused, so the team can not act as the
// customer: no change of a setting, no upload, no support message. The data export stays closed too. A look is never
// recorded as something the customer did; who looked goes on the customer's timeline, once an hour per teammate.
const VIEW_OPENED = 'Customer dashboard viewed';
const customerLook = (id) => '/dashboard?customer=' + encodeURIComponent(id);
const VIEW_READS = [
  /^(?:profile|cv|cv-versions|matches|applications|overview|progress|services|linkedin|report\/(?:weekly|monthly)|search-preferences|sessions|sessions\/slots|support)$/,
  /^cv\/[^/]+$/,
  /^applications\/[^/]+\/history$/,
  /^support\/[^/]+\/replies$/,
  /^application-service(?:\/(?:draft|mailbox|linkedin-copy|[^/]+\/(?:cover|interview-prep|interview\.ics)))?$/,
  /^me\/(?:details-checklist|job-accounts|reports)$/,
];

// One activity row when a teammate opens something about a customer, at most once an hour for the same teammate,
// customer and action. A log that can not be written never stops the page.
async function trackLook(db, user, id, action) {
  const at = now();
  try {
    await run(stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL WHERE NOT EXISTS (SELECT 1 FROM staff_activity WHERE candidate_id = ? AND actor_id = ? AND action = ? AND occurred_at > ?)`,
      trackingId(at), user.isAgent ? 'agent' : 'staff', user.id, user.email, action, id, at, id,
      id, user.id, action, new Date(Date.parse(at) - 3600000).toISOString()));
  } catch (error) {
    console.error('Activity log write failed:', error?.name || 'Error');
  }
}

async function customerViewRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/view\/(.*)$/);
  if (!match) return null;
  if (request.method !== 'GET') fail(405, 'You are only looking at this customer’s dashboard. Nothing can be changed here.');
  const id = decodePath(match[1]);
  const person = await stmt(env.DB, `SELECT c.id, c.email, p.name FROM candidates c LEFT JOIN candidate_profiles p ON p.candidate_id = c.id
    WHERE c.id = ?`, id).first();
  if (!person) fail(404, 'This customer was not found.');
  const customer = { id: person.id, email: person.email, name: person.name || person.email };
  if (match[2] === 'session') {
    await trackLook(env.DB, user, person.id, VIEW_OPENED);
    // No role and no right to manage: the page shows no team link, disables its forms and opens no account.
    return json({ user: { ...customer, role: null, can: [], isStaff: false, canManageAccount: false } });
  }
  if (!VIEW_READS.some((path) => path.test(match[2]))) fail(404, 'This page was not found.');
  const address = new URL(url);
  address.pathname = '/api/' + match[2];
  // look: a page with a link back to the dashboard leads back to this look at it, not to the teammate's own.
  return outsideAnswer(await candidateRoute(new Request(address, { headers: request.headers }), env, address, { ...customer, look: customerLook(person.id) }));
}
