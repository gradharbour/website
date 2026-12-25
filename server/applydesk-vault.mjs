// ApplyJet portal accounts vault (spec 2026-12-13-apply-desk-autopilot-design.md, "Portal accounts"): the passwords of the
// accounts the team makes on employers' portals for a customer, kept encrypted, one row per customer and host.
// Routes (a person on the team; the password is never listed, logged, put in an error or in the activity text):
//   GET    /api/staff/candidates/:id/portal-accounts                       'ops'  -> { accounts: [{ id, host, loginEmail, createdAt, updatedAt, lastRevealedAt }] }
//   PUT    /api/staff/candidates/:id/portal-accounts                       'ops'  body { host, loginEmail, password } -> { account }
//   POST   /api/staff/candidates/:id/portal-accounts/:accountId/reveal     owner or admin, or a team member holding a live take on one of the customer's queue rows -> { password } (no-store)
//   POST   /api/staff/candidates/:id/portal-accounts/:accountId/attention  'ops' body { needsAttention: true, reason } or { needsAttention: false } -> { account }
//   DELETE /api/staff/candidates/:id/portal-accounts/:accountId            'ops'
// PUT may name a site instead of a host (body { site, loginEmail, password }, sites in applydesk-connections.mjs): a named job site keeps its own host.
// Saving clears "needs attention". The Connections panel (applydesk-connections.mjs) reads the same rows.
// Key: GRADHARBOUR_PORTAL_VAULT_KEY (32+ characters). Missing or short: every route answers 503 and nothing is stored.
// Rotation: GRADHARBOUR_PORTAL_VAULT_KEY_VERSION (default 1) numbers the current key; GRADHARBOUR_PORTAL_VAULT_KEY_OLD is the
// previous one (version - 1). A row is read with the key of its own key_version; revealing an old row seals it again with the current key.
// Login email: the customer's connected job mailbox address on employer portals ("Other portal"). On the named job sites (LinkedIn, Indeed,
// Glassdoor, IrishJobs, Jobs.ie) any valid login email is accepted, as the customer's existing account may use their own address.
// The 5-minute tick deletes the rows of a customer whose paid service ended more than 30 days ago (applydeskVaultPurge).
const VAULT_UNSET = 'The portal vault is not set up yet.';
// A LinkedIn, Indeed or Glassdoor link, any country: linkedin.com and its subdomains, indeed.com and its subdomains, other indeed.<tld>
// hosts, glassdoor.com and its country domains (glassdoor.ie, glassdoor.co.uk, glassdoor.com.au, ...): CONNECTION_SITES in applydesk-connections.mjs.
// These are by hand only.
// The server decides the job-board route from the role's own link (never from what a client sends); route 'job-board' is also kept.
function applydeskIsBoard(...values) {
  return values.some((value) => {
    if (value === 'job-board') return true;
    if (!value) return false;
    // A plain address is not parsed: the queue asks this for up to 1,600 roles in one answer, and parsing was most of its computing time.
    const plain = PLAIN_LINK.exec(value);
    if (plain) return CONNECTION_BOARD_NAME.test(plain[1]) && connectionBoardHost(plain[1]);
    let host = '';
    try { host = new URL(String(value)).hostname.toLowerCase(); } catch { return false; }
    return connectionBoardHost(host);
  });
}
const VAULT_PURGE_DAYS = 30;
const VAULT_PURGE_PER_TICK = 3;
const vaultEncoder = new TextEncoder();
const vaultDecoder = new TextDecoder();

// { current: { secret, version }, old: { secret, version } | null }, or null when the vault is not set up.
function vaultKeys(env) {
  const usable = (value) => typeof value === 'string' && value.length >= 32;
  if (!usable(env.GRADHARBOUR_PORTAL_VAULT_KEY)) return null;
  const parsed = Number(env.GRADHARBOUR_PORTAL_VAULT_KEY_VERSION);
  const version = Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
  return { current: { secret: env.GRADHARBOUR_PORTAL_VAULT_KEY, version },
    old: usable(env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD) && version > 1 ? { secret: env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD, version: version - 1 } : null };
}
const vaultRequireKeys = (env) => vaultKeys(env) || fail(503, VAULT_UNSET);
async function vaultCryptoKey(secret) {
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', vaultEncoder.encode(secret)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const vaultAad = (id, candidateId, host) => vaultEncoder.encode(JSON.stringify([id, candidateId, host]));
async function vaultEncrypt(key, id, candidateId, host, password) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: vaultAad(id, candidateId, host) }, await vaultCryptoKey(key.secret), vaultEncoder.encode(password));
  return jobBase64Url(iv) + '.' + jobBase64Url(new Uint8Array(sealed));
}
// The password, or a 409 (never the reason in detail): no key for the row's version, or the row does not belong to this customer and host.
async function vaultDecrypt(keys, row) {
  const key = row.key_version === keys.current.version ? keys.current : row.key_version === keys.old?.version ? keys.old : null;
  const unreadable = () => fail(409, 'This saved password cannot be read. Save it again.');
  if (!key) unreadable();
  try {
    const [iv, sealed] = row.secret_enc.split('.');
    const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: jobUnbase64(iv), additionalData: vaultAad(row.id, row.candidate_id, row.host) }, await vaultCryptoKey(key.secret), jobUnbase64(sealed));
    return vaultDecoder.decode(opened);
  } catch { return unreadable(); }
}

// A bare hostname, lower case; a named job site's hosts become its one host (www.linkedin.com and uk.linkedin.com: linkedin.com;
// ie.indeed.com: indeed.com; glassdoor.ie: glassdoor.com; www.irishjobs.ie: irishjobs.ie; www.jobs.ie: jobs.ie).
function vaultHost(value) {
  const host = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!host || host.length > 200 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host)) fail(422, 'Enter the website as a plain host name, like careers.example.com.');
  const site = connectionSiteOf(host);
  return site === 'other' ? host : connectionSite(site).host;
}
const vaultAccount = (row) => ({ id: row.id, host: row.host, loginEmail: row.login_email, createdAt: row.created_at, updatedAt: row.updated_at, lastRevealedAt: row.last_revealed_at });
const vaultAudit = (db, user, action, candidateId, host, at) => trackActivity(db, user.isAgent ? 'agent' : 'staff', user, action, candidateId, at, { candidateId, details: { host }, afterWrite: true });

// The site and host a save or a collect link is for: body { site } names a job site (its own host) or 'other' (with { host }); body { host }
// alone is read as the site it belongs to. The Gmail job email is never a vault row (it is connected with Google, job-mailbox.mjs).
function vaultTarget(data) {
  if (data.site != null) {
    if (typeof data.site !== 'string' || !connectionVaultSite(data.site)) fail(422, 'Choose a site: ' + CONNECTION_VAULT_SITES.map((site) => site.label).join(', ') + ' or Other portal.');
    if (data.site !== 'other') return { site: data.site, host: connectionSite(data.site).host };
  }
  const host = vaultHost(data.host);
  return { site: connectionSiteOf(host), host };
}

// The login email for a site: any valid address on a named job site; the customer's email for applications on an employer portal.
async function vaultLoginEmail(db, candidateId, site, value) {
  const loginEmail = cleanEmail(value);
  if (!loginEmail || loginEmail.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(loginEmail)) fail(422, 'Enter a valid login email.');
  if (site === 'other') {
    const mailbox = await jobAddressRow(db, candidateId);
    if (!mailbox || mailbox.disconnected_at) fail(409, 'Connect the customer\'s job email first.');
    if (cleanEmail(mailbox.address) !== loginEmail) fail(422, 'Use the customer\'s job email for portal accounts.');
  }
  return loginEmail;
}
function vaultPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 200) fail(422, 'The password must be 8 to 200 characters.');
  return value;
}

// The write for one account (insert, or update of the same customer and host), sealed with the row's own id. Saving marks it connected and
// clears any "needs attention". received: the collect-link time (null for a team save). guard: an extra SQL condition and its arguments.
async function vaultWrite(db, keys, { candidateId, host, site, loginEmail, password, by, at, received = null, guard = null }) {
  const existing = await stmt(db, 'SELECT id FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?', candidateId, host).first();
  const id = existing?.id || crypto.randomUUID();
  const secret = await vaultEncrypt(keys.current, id, candidateId, host, password);
  const [where, ...args] = guard || ['1'];
  const query = existing
    ? stmt(db, `UPDATE applydesk_portal_accounts SET login_email = ?, secret_enc = ?, key_version = ?, updated_by = ?, updated_at = ?, site = ?, status = 'connected',
        attention_reason = NULL, attention_at = NULL, attention_by = NULL, received_at = ? WHERE id = ? AND candidate_id = ? AND ${where}`,
      loginEmail, secret, keys.current.version, by, at, site, received, id, candidateId, ...args)
    : stmt(db, `INSERT INTO applydesk_portal_accounts (id, candidate_id, host, login_email, secret_enc, key_version, created_by, created_at, updated_by, updated_at, site, received_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${where} ON CONFLICT (candidate_id, host) DO NOTHING`,
      id, candidateId, host, loginEmail, secret, keys.current.version, by, at, by, at, site, received, ...args);
  return { id, query };
}

async function vaultSave(request, env, user, candidateId) {
  const keys = vaultRequireKeys(env);
  const db = env.DB;
  const data = await readJson(request, 2000);
  const { site, host } = vaultTarget(data);
  const loginEmail = await vaultLoginEmail(db, candidateId, site, data.loginEmail);
  const password = vaultPassword(data.password);
  const at = now();
  const { id, query } = await vaultWrite(db, keys, { candidateId, host, site, loginEmail, password, by: user.email, at });
  const [written] = await batch(db, [query, vaultAudit(db, user, 'Portal password saved', candidateId, host, at)]);
  if (!written.meta?.changes) fail(409, 'Someone else saved this portal account at the same time. Try again.');
  return json({ account: vaultAccount(await stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE id = ?', id).first()) });
}

// "Mark needs attention" with a short reason (password changed, account locked), or back to connected. The reason is shown on the panel
// only: the audit names the site, never the reason, the customer's name or an email.
async function vaultAttention(request, env, user, candidateId, accountId) {
  const db = env.DB;
  const data = await readJson(request, 1000);
  if (typeof data.needsAttention !== 'boolean') fail(422, 'Say whether the account needs attention.');
  const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
  if (data.needsAttention && (!reason || reason.length > 200)) fail(422, 'Give a short reason, up to 200 characters.');
  const row = await stmt(db, 'SELECT id, host, site FROM applydesk_portal_accounts WHERE id = ? AND candidate_id = ?', accountId, candidateId).first();
  if (!row) fail(404, 'No portal account has this ID.');
  const at = now();
  const label = connectionLabelOf(row);
  await batch(db, [
    stmt(db, `UPDATE applydesk_portal_accounts SET status = ?, attention_reason = ?, attention_at = ?, attention_by = ? WHERE id = ? AND candidate_id = ?`,
      data.needsAttention ? 'needs-attention' : 'connected', data.needsAttention ? reason : null, data.needsAttention ? at : null, data.needsAttention ? user.email : null, row.id, candidateId),
    vaultAudit(db, user, label + (data.needsAttention ? ' account marked needs attention' : ' account marked connected'), candidateId, row.host, at),
  ]);
  return json({ account: vaultAccount(await stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE id = ?', row.id).first()) });
}

async function vaultReveal(env, user, candidateId, accountId) {
  const keys = vaultRequireKeys(env);
  const db = env.DB;
  const role = await operationsRole(env, user);
  if (role !== 'owner' && role !== 'admin' && !(role && await applydeskTaker(db, user.email, candidateId))) fail(403, 'Only an owner, an admin or the person working on this customer can see a portal password.');
  const row = await stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE id = ? AND candidate_id = ?', accountId, candidateId).first();
  if (!row) fail(404, 'No portal account has this ID.');
  if (role === 'applications' && !await applyMayReveal(env, user, candidateId, row.host)) fail(403, 'Only the log-in for the job site of a role you hold opens for you.');
  const site = connectionSiteOf(row.host);
  // The account-access consent gate was removed on 15 Dec 2026 (founder's decision): a job-site password opens on the same rule as any other.
  await applydeskRequireEligible(db, user, candidateId);
  const password = await vaultDecrypt(keys, row);
  const at = now();
  const queries = [];
  // An old-version row is sealed again with the current key in this request (only while it is still the row we read).
  if (row.key_version !== keys.current.version) {
    queries.push(stmt(db, 'UPDATE applydesk_portal_accounts SET secret_enc = ?, key_version = ? WHERE id = ? AND secret_enc = ?',
      await vaultEncrypt(keys.current, row.id, candidateId, row.host, password), keys.current.version, row.id, row.secret_enc));
  }
  queries.push(stmt(db, 'UPDATE applydesk_portal_accounts SET last_revealed_at = ?, last_revealed_by = ? WHERE id = ?', at, user.email, row.id),
    vaultAudit(db, user, site === 'other' ? 'Portal password viewed' : connectionSite(site).label + ' password viewed', candidateId, row.host, at));
  const results = await batch(db, queries);
  // The row was deleted (staff delete or the purge) after we read it: no audit row was written, so no password goes out.
  if (!results[queries.length - 2]?.meta?.changes) fail(404, 'No portal account has this ID.');
  return json({ password });
}

async function vaultDelete(env, user, candidateId, accountId) {
  vaultRequireKeys(env);
  const db = env.DB;
  const row = await stmt(db, 'SELECT id, host FROM applydesk_portal_accounts WHERE id = ? AND candidate_id = ?', accountId, candidateId).first();
  if (!row) fail(404, 'No portal account has this ID.');
  if (!user.isOwner) await applydeskRequireEligible(db, user, candidateId);
  await batch(db, [stmt(db, 'DELETE FROM applydesk_portal_accounts WHERE id = ?', row.id), vaultAudit(db, user, 'Portal password deleted', candidateId, row.host, now())]);
  return json({ deleted: true });
}

async function applydeskVaultRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/portal-accounts(?:\/([^/]+)(?:\/(reveal|attention))?)?$/);
  if (!match) return null;
  vaultRequireKeys(env);
  const candidateId = decodePath(match[1]);
  const accountId = match[2] ? decodePath(match[2]) : null;
  if (!await stmt(env.DB, 'SELECT id FROM candidates WHERE id = ?', candidateId).first()) fail(404, 'No customer has this ID.');
  if (!accountId) {
    if (request.method === 'GET') {
      const rows = await all(stmt(env.DB, 'SELECT * FROM applydesk_portal_accounts WHERE candidate_id = ? ORDER BY host', candidateId));
      return json({ accounts: rows.map(vaultAccount) });
    }
    if (request.method === 'PUT') return vaultSave(request, env, user, candidateId);
    fail(405, 'Use GET or PUT for portal accounts.');
  }
  if (match[3] === 'reveal') {
    if (request.method !== 'POST') fail(405, 'Use POST to see a portal password.');
    return vaultReveal(env, user, candidateId, accountId);
  }
  if (match[3] === 'attention') {
    if (request.method !== 'POST') fail(405, 'Use POST to mark an account.');
    return vaultAttention(request, env, user, candidateId, accountId);
  }
  if (request.method !== 'DELETE') fail(405, 'Use DELETE to remove a portal account.');
  return vaultDelete(env, user, candidateId, accountId);
}

// The 5-minute tick: a customer whose paid services have all ended (none live today, as agentLiveServices reads them) and whose last
// one ended more than 30 days ago loses their portal passwords, longest-ended first, a few per tick. A removed service ends on the
// day it was removed when that is before its expiry. Customers who never had a paid service are left alone.
async function applydeskVaultPurge(env, at = now(), { limit = VAULT_PURGE_PER_TICK } = {}) {
  const db = env.DB;
  const today = todayInDublin();
  const cutoff = new Date(Date.parse(today + 'T00:00:00Z') - VAULT_PURGE_DAYS * 86400000).toISOString().slice(0, 10);
  const endOf = `(SELECT MAX(CASE WHEN s.removed_at IS NOT NULL AND substr(s.removed_at, 1, 10) < s.expires_on THEN substr(s.removed_at, 1, 10) ELSE s.expires_on END)
    FROM customer_services s WHERE s.candidate_id = v.candidate_id)`;
  const due = await all(stmt(db, `SELECT v.id, v.candidate_id AS candidateId, v.host FROM applydesk_portal_accounts v
    WHERE NOT EXISTS (SELECT 1 FROM customer_services s WHERE s.candidate_id = v.candidate_id AND s.removed_at IS NULL AND s.expires_on >= ?1)
      AND ${endOf} < ?2 ORDER BY ${endOf}, v.created_at, v.id LIMIT ?3`, today, cutoff, limit));
  for (const row of due) {
    const actor = applydeskSystem();
    await batch(db, [stmt(db, 'DELETE FROM applydesk_portal_accounts WHERE id = ?', row.id),
      trackActivity(db, 'system', actor, 'Portal password deleted (service ended)', row.candidateId, at, { candidateId: row.candidateId, details: { host: row.host }, afterWrite: true })]);
  }
  return due.length;
}

// The 5-minute tick: a few rows still sealed with the previous key are sealed again with the current one, so GRADHARBOUR_PORTAL_VAULT_KEY_OLD
// can be dropped without every row being revealed first. Nothing secret is logged. Returns how many rows it re-sealed.
async function applydeskVaultReseal(env, { limit = 3 } = {}) {
  const keys = vaultKeys(env);
  if (!keys?.old) return 0;
  const db = env.DB;
  const rows = await all(stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE key_version = ? ORDER BY updated_at, id LIMIT ?', keys.old.version, limit));
  let done = 0;
  for (const row of rows) {
    try {
      const sealed = await vaultEncrypt(keys.current, row.id, row.candidate_id, row.host, await vaultDecrypt(keys, row));
      const [result] = await batch(db, [stmt(db, 'UPDATE applydesk_portal_accounts SET secret_enc = ?, key_version = ? WHERE id = ? AND secret_enc = ?', sealed, keys.current.version, row.id, row.secret_enc)]);
      done += result.meta?.changes ? 1 : 0;
    } catch { console.error('Portal vault re-seal skipped a row it cannot read'); }
  }
  return done;
}
