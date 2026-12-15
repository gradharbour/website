// Apply Desk Connections (spec 2026-12-15-apply-desk-connections-design.md, approved by the founder): the team connects and runs every one of a
// customer's job accounts (job Gmail, LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie, any employer portal); the customer never signs in.
// Passwords live in the encrypted vault (applydesk-vault.mjs) and are write-only: no list, log, error, audit, email or WhatsApp text has one.
// Routes:
//   GET    /api/staff/candidates/:id/connections             'ops' -> { vaultReady, connections: [connectionRow], links: [openLink] }
//   POST   /api/staff/candidates/:id/collect-links           'ops' body { site, host? } -> { link, url } (the url holds the token; shown once)
//   DELETE /api/staff/candidates/:id/collect-links/:linkId   'ops' cancels an open link
//   POST   /api/collect-login/check                          public body { token } -> { site, expiresAt } (the site's name only)
//   POST   /api/collect-login                                public body { token, loginEmail, password } -> { saved: true, site }
//   GET    /api/me/job-accounts                              the signed-in customer -> { accounts: [{ site, label, status: 'connected' | 'not-set-up' }] }
//   GET    /api/agent/people/:id/connections                 an agent, header X-Candidate-Email -> { connections } (that one customer only)
// The collect link: 32 random bytes in the link's #fragment (never sent to the server in the address, so never in a log); only its SHA-256
// is stored. It lasts 48 hours, works once and is for one customer and one site. /collect-login is no-store and noindex. The public routes
// share the per-network form limit (limitPublicForm, 10 tries in 15 minutes, keyed with the vault key) and the edge form limit (security.mjs).
// Agents and cloud runs read a customer's connections only by that customer's id (and email): no route lists another customer's rows.
// The job boards' real domains, an explicit list (never "any short top-level domain"): a lookalike such as glassdoor.top, indeed.app or
// linkedin.com.evil.com is an employer portal, is never a job board and is never offered the customer's account. Subdomains of a listed domain
// count (ie.indeed.com, www.glassdoor.ie); a trailing dot or a user part in the link does not (the URL's hostname is matched as it is).
const CONNECTION_BOARD_DOMAINS = {
  linkedin: ['linkedin.com'],
  indeed: ['indeed.com', 'indeed.ie', 'indeed.co.uk', 'indeed.ca', 'indeed.com.au', 'indeed.de', 'indeed.fr', 'indeed.nl', 'indeed.es', 'indeed.it',
    'indeed.co.in', 'indeed.be', 'indeed.ch', 'indeed.at', 'indeed.pt', 'indeed.pl', 'indeed.se', 'indeed.jp', 'indeed.com.br', 'indeed.com.mx',
    'indeed.com.sg', 'indeed.hk', 'indeed.co.nz', 'indeed.co.za', 'indeed.ae', 'indeed.lu'],
  glassdoor: ['glassdoor.com', 'glassdoor.ie', 'glassdoor.co.uk', 'glassdoor.ca', 'glassdoor.com.au', 'glassdoor.de', 'glassdoor.fr', 'glassdoor.nl',
    'glassdoor.co.in', 'glassdoor.com.hk', 'glassdoor.sg', 'glassdoor.be', 'glassdoor.at', 'glassdoor.ch', 'glassdoor.es', 'glassdoor.it',
    'glassdoor.com.br', 'glassdoor.co.nz', 'glassdoor.com.mx'],
};
const connectionDomainMatch = (domains) => new RegExp('(?:^|\\.)(?:' + domains.map((domain) => domain.replace(/\./g, '\\.')).join('|') + ')$');
const CONNECTION_SITES = [
  { key: 'job-email', label: 'Job email (Gmail)', host: null, match: null },
  { key: 'linkedin', label: 'LinkedIn', host: 'linkedin.com', match: connectionDomainMatch(CONNECTION_BOARD_DOMAINS.linkedin), board: true },
  { key: 'indeed', label: 'Indeed', host: 'indeed.com', match: connectionDomainMatch(CONNECTION_BOARD_DOMAINS.indeed), board: true },
  { key: 'glassdoor', label: 'Glassdoor', host: 'glassdoor.com', match: connectionDomainMatch(CONNECTION_BOARD_DOMAINS.glassdoor), board: true },
  { key: 'irishjobs', label: 'IrishJobs', host: 'irishjobs.ie', match: /(?:^|\.)irishjobs\.ie$/ },
  { key: 'jobs-ie', label: 'Jobs.ie', host: 'jobs.ie', match: /(?:^|\.)jobs\.ie$/ },
];
const CONNECTION_VAULT_SITES = CONNECTION_SITES.filter((site) => site.host);
const CONNECTION_LINK_HOURS = 48;
const CONNECTION_GONE = 'This link has expired or was already used. Ask GradHarbour for a new one.';
const CONNECTION_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const CONNECTION_COLLECTOR = { id: 'collect-link', email: 'collect-link@gradharbour' };

const connectionSite = (key) => CONNECTION_SITES.find((site) => site.key === key) || null;
const connectionVaultSite = (key) => key === 'other' || CONNECTION_VAULT_SITES.some((site) => site.key === key);
// The named job site a host belongs to, or 'other' (an employer portal).
function connectionSiteOf(host) {
  const value = String(host || '').toLowerCase();
  return CONNECTION_VAULT_SITES.find((site) => site.match.test(value))?.key || 'other';
}
const connectionBoardHost = (host) => Boolean(connectionSite(connectionSiteOf(host))?.board);
// The site name in audit text: the job site, or "Portal" (an employer host is not named in the action text; it is in the details).
const connectionLabelOf = (row) => connectionSite(row.site || connectionSiteOf(row.host))?.label || 'Portal';
const connectionHostOf = (href) => { try { return new URL(String(href)).hostname.toLowerCase(); } catch { return ''; } };
const connectionLater = (...values) => values.filter(Boolean).sort().pop() || null;

// When each account was last used: a reveal, a take on one of the customer's roles on that site, or a cloud session on such a role.
// Roles are read for this customer only. Named sites match by site; an employer portal by its host (or a subdomain of it).
async function connectionUses(db, candidateId) {
  const [takes, sessions] = await Promise.all([
    all(stmt(db, `SELECT q.taken_at AS at, m.url FROM applydesk_queue q JOIN matches m ON m.id = q.match_id
      WHERE q.candidate_id = ? AND q.taken_at IS NOT NULL ORDER BY q.taken_at DESC LIMIT 500`, candidateId)),
    all(stmt(db, `SELECT s.last_activity_at AS at, m.url FROM applydesk_cloud_sessions s JOIN matches m ON m.id = s.match_id
      WHERE s.candidate_id = ? ORDER BY s.last_activity_at DESC LIMIT 500`, candidateId)),
  ]);
  return [...takes, ...sessions].map((use) => ({ at: use.at, host: connectionHostOf(use.url) })).filter((use) => use.host)
    .map((use) => ({ ...use, site: connectionSiteOf(use.host) }));
}
function connectionLastUse(uses, row, site) {
  const mine = uses.filter((use) => (site === 'other' ? use.site === 'other' && (use.host === row.host || use.host.endsWith('.' + row.host)) : use.site === site));
  return connectionLater(row.last_revealed_at, ...mine.map((use) => use.at));
}

function connectionRow(row, site, uses) {
  const named = connectionSite(site);
  return { site, label: named?.label || row.host, host: row.host, accountId: row.id, loginEmail: row.login_email,
    status: row.status === 'needs-attention' ? 'needs-attention' : 'connected', attentionReason: row.attention_reason ?? null, attentionAt: row.attention_at ?? null,
    lastUsedAt: connectionLastUse(uses, row, site), lastRevealedAt: row.last_revealed_at ?? null, lastRevealedBy: row.last_revealed_by ?? null,
    receivedAt: row.received_at ?? null, updatedAt: row.updated_at };
}
const connectionEmpty = (site) => ({ site: site.key, label: site.label, host: site.host, accountId: null, loginEmail: null, status: 'not-set-up', attentionReason: null,
  attentionAt: null, lastUsedAt: null, lastRevealedAt: null, lastRevealedBy: null, receivedAt: null, updatedAt: null });

// Every connection of one customer, in a fixed order: job email, the named job sites, then employer portals by host. No secrets.
async function connectionsFor(db, candidateId) {
  const [rows, mailbox, uses] = await Promise.all([
    all(stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE candidate_id = ? ORDER BY host', candidateId)),
    jobMailboxRow(db, candidateId),
    connectionUses(db, candidateId),
  ]);
  const gmail = connectionEmpty(CONNECTION_SITES[0]);
  if (mailbox) {
    Object.assign(gmail, { loginEmail: mailbox.address, updatedAt: mailbox.connected_at, status: mailbox.disconnected_at ? 'needs-attention' : 'connected',
      attentionReason: mailbox.disconnected_at ? 'Disconnected from Google. Connect it again.' : null, attentionAt: mailbox.disconnected_at || null });
  }
  const list = [gmail];
  const left = [...rows];
  for (const site of CONNECTION_VAULT_SITES) {
    const index = left.findIndex((row) => row.host === site.host) >= 0 ? left.findIndex((row) => row.host === site.host)
      : left.findIndex((row) => connectionSiteOf(row.host) === site.key);
    list.push(index >= 0 ? connectionRow(left.splice(index, 1)[0], site.key, uses) : connectionEmpty(site));
  }
  for (const row of left) list.push(connectionRow(row, connectionSiteOf(row.host), uses));
  return list;
}

const connectionLink = (row) => ({ id: row.id, site: row.site, label: connectionSite(row.site)?.label || row.host, host: row.host, expiresAt: row.expires_at,
  createdAt: row.created_at, createdBy: row.created_by });
const connectionOpenLinks = (db, candidateId, at) => all(stmt(db, `SELECT * FROM applydesk_collect_links WHERE candidate_id = ? AND used_at IS NULL AND revoked_at IS NULL
  AND expires_at > ? ORDER BY created_at, id`, candidateId, at));

async function connectionsList(env, candidateId) {
  const db = env.DB;
  const [connections, links] = await Promise.all([connectionsFor(db, candidateId), connectionOpenLinks(db, candidateId, now())]);
  return json({ vaultReady: Boolean(vaultKeys(env)), connections, links: links.map(connectionLink) });
}

const connectionAudit = (db, user, action, candidateId, details, at) => trackActivity(db, user.isAgent ? 'agent' : 'staff', user, action, candidateId, at,
  { candidateId, details, afterWrite: true });

// A new collect link for one customer and one site. An open link for the same customer and site is cancelled in the same batch.
// The address collect links are built on: GRADHARBOUR_ACCOUNT_ORIGIN only, never the request's host. https, or plain http for a local test copy.
function connectionHome(env) {
  let home = null;
  try { home = new URL(String(env.GRADHARBOUR_ACCOUNT_ORIGIN || '')); } catch { home = null; }
  const local = home && ['localhost', '127.0.0.1', '[::1]'].includes(home.hostname);
  if (!home || !(home.protocol === 'https:' || (home.protocol === 'http:' && local))) fail(503, 'Collect links are not set up: the site address is missing.');
  return home.origin;
}

async function connectionLinkMake(request, env, url, user, candidateId) {
  vaultRequireKeys(env);
  const home = connectionHome(env);
  const db = env.DB;
  const data = await readJson(request, 1000);
  if (data.site === 'job-email') fail(422, 'The job email is connected with Google from the customer file, not with a link.');
  const { site, host } = vaultTarget(data);
  if (await stmt(db, 'SELECT 1 AS yes FROM service_deletion_requests WHERE candidate_id = ?', candidateId).first()) fail(409, 'This customer asked for their data to be deleted.');
  const token = jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const at = now();
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.parse(at) + CONNECTION_LINK_HOURS * 3600000).toISOString();
  await batch(db, [
    stmt(db, 'UPDATE applydesk_collect_links SET revoked_at = ? WHERE candidate_id = ? AND site = ? AND host = ? AND used_at IS NULL AND revoked_at IS NULL', at, candidateId, site, host),
    stmt(db, `INSERT INTO applydesk_collect_links (id, candidate_id, site, host, token_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id, candidateId, site, host, await serviceHex(jobEncoder.encode(token)), user.email, at, expiresAt),
    connectionAudit(db, user, 'Login collect link made for ' + connectionLabelOf({ site, host }), candidateId, { host, linkId: id }, at),
  ]);
  const row = await stmt(db, 'SELECT * FROM applydesk_collect_links WHERE id = ?', id).first();
  return json({ link: connectionLink(row), url: home + '/collect-login#' + token });
}

async function connectionLinkCancel(env, user, candidateId, linkId) {
  const db = env.DB;
  const row = await stmt(db, 'SELECT * FROM applydesk_collect_links WHERE id = ? AND candidate_id = ?', linkId, candidateId).first();
  if (!row) fail(404, 'No collect link has this ID.');
  const at = now();
  await batch(db, [
    stmt(db, 'UPDATE applydesk_collect_links SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL', at, row.id),
    connectionAudit(db, user, 'Login collect link cancelled for ' + connectionLabelOf(row), candidateId, { host: row.host, linkId: row.id }, at),
  ]);
  return json({ cancelled: true });
}

async function applydeskConnectionsRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/(connections|collect-links)(?:\/([^/]+))?$/);
  if (!match || (match[2] === 'connections' && match[3])) return null;
  const candidateId = decodePath(match[1]);
  if (!await stmt(env.DB, 'SELECT id FROM candidates WHERE id = ?', candidateId).first()) fail(404, 'No customer has this ID.');
  if (match[2] === 'connections') {
    if (request.method !== 'GET') fail(405, 'Use GET to read the connections.');
    return connectionsList(env, candidateId);
  }
  if (match[3]) {
    if (request.method !== 'DELETE') fail(405, 'Use DELETE to cancel a collect link.');
    return connectionLinkCancel(env, user, candidateId, decodePath(match[3]));
  }
  if (request.method !== 'POST') fail(405, 'Use POST to make a collect link.');
  return connectionLinkMake(request, env, url, user, candidateId);
}

// ---------- The public collect-login form ----------
// The live link for a token, or a 410 with one plain message (wrong, used, cancelled, expired, or the customer is being deleted).
async function connectionLinkFor(db, token, at) {
  if (typeof token !== 'string' || !CONNECTION_TOKEN.test(token)) fail(410, CONNECTION_GONE);
  const row = await stmt(db, `SELECT l.* FROM applydesk_collect_links l WHERE l.token_hash = ? AND l.used_at IS NULL AND l.revoked_at IS NULL AND l.expires_at > ?
    AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = l.candidate_id)`, await serviceHex(jobEncoder.encode(token)), at).first();
  if (!row) fail(410, CONNECTION_GONE);
  return row;
}

async function collectLoginRoute(request, env, url) {
  if (request.method !== 'POST') fail(405, 'Use POST for this form.');
  const keys = vaultKeys(env);
  if (!keys) fail(503, 'This form is not available right now. Ask GradHarbour for help.');
  const db = env.DB;
  await limitPublicForm(request, db, keys.current.secret, 'collect-login', 10);
  const data = await readJson(request, 2000);
  const at = now();
  const link = await connectionLinkFor(db, data.token, at);
  const label = connectionSite(link.site)?.label || link.host;
  if (url.pathname === '/api/collect-login/check') return json({ site: label, expiresAt: link.expires_at });
  // The form is checked before the link is used, so a typing mistake does not spend it.
  const loginEmail = await vaultLoginEmail(db, link.candidate_id, link.site, data.loginEmail);
  const password = vaultPassword(data.password);
  const { id, query } = await vaultWrite(db, keys, { candidateId: link.candidate_id, host: link.host, site: link.site, loginEmail, password,
    by: CONNECTION_COLLECTOR.email, at, received: at, guard: ['EXISTS (SELECT 1 FROM applydesk_collect_links WHERE id = ? AND used_at = ?)', link.id, at] });
  const [claimed, written] = await batch(db, [
    stmt(db, `UPDATE applydesk_collect_links SET used_at = ?1, account_id = ?2 WHERE id = ?3 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?1 RETURNING id`, at, id, link.id),
    query,
    trackActivity(db, 'customer', CONNECTION_COLLECTOR, connectionLabelOf(link) + ' login received from the customer', link.candidate_id, at,
      { candidateId: link.candidate_id, details: { host: link.host, linkId: link.id }, afterWrite: true }),
  ]);
  if (!claimed.results?.length) fail(410, CONNECTION_GONE);
  if (!written.meta?.changes) fail(409, 'This login could not be saved. Ask GradHarbour for a new link.');
  return json({ saved: true, site: label });
}

// ---------- The customer's dashboard and the agents ----------
// The customer sees each site with Connected or Not set up: never an email, a password or a team note.
async function connectionsMine(db, candidateId) {
  const list = await connectionsFor(db, candidateId);
  return json({ accounts: list.map((row) => ({ site: row.site, label: row.site === 'other' ? row.host : row.label,
    status: row.status === 'not-set-up' || (row.site === 'job-email' && row.status !== 'connected') ? 'not-set-up' : 'connected' })) });
}

// An agent reads one customer's connections: that customer's id and email must match (agentPerson), and no secret is returned.
async function agentConnections(request, env, candidateId) {
  const db = env.DB;
  const person = await agentPerson(db, candidateId, request.headers.get('X-Candidate-Email'));
  if (person.deleting) return json({ connections: [] });
  const list = await connectionsFor(db, person.candidateId);
  return json({ connections: list.map(({ site, label, host, status, loginEmail, attentionReason }) => ({ site, label, host, status, loginEmail, attentionReason })) });
}
