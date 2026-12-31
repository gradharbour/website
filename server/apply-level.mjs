// The access "Applications" (staff.mjs): somebody who applies and does nothing else. Owners and admins work on every role; this person on the roles
// they have, by themselves or because they cover for a colleague, the ones they hold, and the ones nobody has. Only while the role is still to
// be applied for: whether it is applied for at all is decided before, and what came of it is followed after, by owners and admins.
// A role of a customer with a lead is the lead's until somebody gives it on ("Give to", "Share out").
const applyOnly = (can) => can.includes('apply') && !can.includes('ops');
const APPLY_STATES = ['ready-to-apply', 'needs-person', 'waiting-customer'];
const APPLY_NOT_YOURS = 'This role is not with you. Somebody else has it, or there is nothing left to apply for.';

// The condition on applydesk_queue q as workWhose gives one: the text with ?? for the place of its value, and the value.
function applyScope(team, email) {
  const { own, lead } = WORK_ROLE_ROWS, doing = (group) => [...team.does[group]].filter(([, who]) => who), among = (list) => `IN (SELECT value FROM json_each(??, '$.${list}'))`;
  return [`q.state IN (${APPLY_STATES.map((state) => `'${state}'`).join(', ')}) AND (${own} ${among('mine')} OR CASE WHEN q.taken_at > (?? ->> 'cut') AND q.taken_by IS NOT NULL THEN q.taken_by = (?? ->> 'me')
    ELSE (${own} IS NULL OR ${own} NOT ${among('does')}) AND COALESCE(${lead}, '') NOT ${among('leads')} END)`,
  JSON.stringify({ me: email, cut: takeCutoff(), mine: doing('apply').filter(([, who]) => who === email).map(([one]) => one), does: doing('apply').map(([one]) => one), leads: doing('ops').map(([one]) => one) })];
}
// What a list of the queue is narrowed to: null for owners and admins.
const applyScopeOf = async (env, user) => (applyOnly(roleCan(await operationsRole(env, user))) ? applyScope(await workTeam(env), user.email) : null);

// The customer of a role that is in this person's scope, or null. The role by its id, or by one of its CVs (cv, and the customer the address names).
async function applyRole(env, user, { match = null, cv = null, customer = null }) {
  const [text, value] = applyScope(await workTeam(env), user.email);
  const row = await stmt(env.DB, `SELECT q.match_id AS id, q.candidate_id AS customer FROM applydesk_queue q WHERE q.match_id = ${cv ? '(SELECT v.match_id FROM application_cv_versions v WHERE v.id = ?1 AND (?2 IS NULL OR v.candidate_id = ?2))' : 'COALESCE(?1, ?2)'}
    AND ${QUEUE_SHOWN} AND ${text.replaceAll('??', '?3')}`, cv || match, cv ? customer : null, value).first();
  return row || null;
}

// Whether this person has a role of the customer to work on: { customer }, or null.
async function applyCustomer(env, user, customer) {
  const [text, value] = applyScope(await workTeam(env), user.email);
  return await stmt(env.DB, `SELECT q.candidate_id AS customer FROM applydesk_queue q WHERE q.candidate_id = ?1 AND ${QUEUE_SHOWN} AND ${text.replaceAll('??', '?2')} LIMIT 1`, customer, value).first() || null;
}

// Asked by api() (worker.mjs) before every request that needs 'apply' and comes from somebody without 'ops'. The two lists narrow themselves. Any
// other address must name a role in scope; an address this function does not know is refused, so a new route is closed until it is written here.
async function applyGate(env, url, user) {
  const path = url.pathname.slice('/api/staff/'.length), part = (pattern) => path.match(pattern)?.slice(1).map((text) => text && decodePath(text));
  if (path === 'apply-queue' || path === 'apply-queue/count' || path === 'apply-queue/questions') return;
  const [match] = part(/^(?:apply-queue|roles)\/([^/]+)(?:\/[a-z]+)?$/) || [], [cv] = part(/^cvs\/([^/]+)(?:\/(?:word|letter\.docx|letter\.pdf))?$/) || [], [customer, file] = part(/^candidates\/([^/]+)\/cv\/([^/]+)$/) || [], [whose] = part(/^candidates\/([^/]+)\/connect-email$/) || [];
  const found = whose ? await applyCustomer(env, user, whose) : match || cv || file ? await applyRole(env, user, match ? { match } : { cv: cv || file, customer: customer || null }) : null;
  if (!found) fail(404, APPLY_NOT_YOURS);
  // The queue says itself why nobody may work for a customer now. A CV, the timeline and the notes stay shut as well.
  if (!path.startsWith('apply-queue/')) await applydeskRequireEligible(env.DB, user, found.customer);
}

// Whether a saved log-in belongs to the page of a role ({ url, company }): the same site, another address of the same portal, or the employer's own part of an address that
// many employers share (loginPlace, window-login.mjs). The one of the mailbox belongs to no role.
function applySiteFits(role, host) {
  const jobHost = applydeskHostOf(role.url), site = connectionSiteOf(host), bare = host.replace(/^www\./, '');
  if (site !== 'other') return site !== 'gmail' && site === connectionSiteOf(jobHost);
  return jobHost === bare || jobHost.endsWith('.' + bare) || loginFits(role, host);
}
// The log-in of a job site opens for this person only while they hold a role of this customer on that site.
async function applyMayReveal(env, user, customer, host) {
  const [text, value] = applyScope(await workTeam(env), user.email);
  const rows = await all(stmt(env.DB, `SELECT m.url, m.company FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.candidate_id = ?1 AND q.taken_by = ?2 AND q.taken_at > ?3 AND ${text.replaceAll('??', '?4')}`, customer, user.email, takeCutoff(), value));
  return rows.some((role) => applySiteFits(role, host));
}

// The panel of a CV without what belongs to the customer and not to the role: their own CV, the run behind it, the hiring contacts, changing its words, and asking for a new one.
const applyCvPanel = (answer) => ({ ...answer, cv: { ...answer.cv, runId: null }, own: null, contacts: 0, improve: null, edit: { newest: false, older: false, failed: null } });
// One role without the ways to other pages, and of its timeline only what is about applying.
const APPLY_TOPICS = ['jobs', 'cvs', 'applications'];
const applyEntries = ({ entries, ...page }) => ({ ...page, entries: entries.filter(({ topic, note, next }) => !next && (note || APPLY_TOPICS.some((name) => TIMELINE_TOPICS[name] === topic))).map(({ note: _, ...entry }) => ({ ...entry, ref: null })) });
const applyRoleStory = (answer) => ({ ...applyEntries(answer), links: [], role: { ...answer.role, customerId: null } });

// The roles somebody holds are free again: when their access does not have the queue any more (updateStaffAccess, staff.mjs). Two statements for its batch.
function applyLetGo(db, user, email, at) {
  const held = JSON.stringify([{ email, cut: takeCutoff() }]);
  return [workLogMany(db, user, 'ApplyJet released a role', at, held, { subject: 'q.candidate_id', customer: 'q.candidate_id', details: "json_object('role', q.match_id)",
    from: "CROSS JOIN applydesk_queue q ON q.taken_by = j.value->>'email' AND q.taken_at > j.value->>'cut'" }),
  stmt(db, 'UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL, updated_at = ?2 WHERE taken_by = ?1', email, at)];
}
