// Apply Desk portal accounts vault (spec 2026-12-13-apply-desk-autopilot-design.md, "Portal accounts"): the passwords of the
// accounts the team makes on employers' portals for a customer, kept encrypted, one row per customer and host.
// Routes (a person on the team; the password is never listed, logged, put in an error or in the activity text):
//   GET    /api/staff/candidates/:id/portal-accounts                       'ops'  -> { accounts: [{ id, host, loginEmail, createdAt, updatedAt, lastRevealedAt }] }
//   PUT    /api/staff/candidates/:id/portal-accounts                       'ops'  body { host, loginEmail, password } -> { account }
//   POST   /api/staff/candidates/:id/portal-accounts/:accountId/reveal     owner or admin, or a team member holding a live take on one of the customer's queue rows -> { password } (no-store)
//   DELETE /api/staff/candidates/:id/portal-accounts/:accountId            'ops'
// Key: GRADHARBOUR_PORTAL_VAULT_KEY (32+ characters). Missing or short: every route answers 503 and nothing is stored.
// Rotation: GRADHARBOUR_PORTAL_VAULT_KEY_VERSION (default 1) numbers the current key; GRADHARBOUR_PORTAL_VAULT_KEY_OLD is the
// previous one (version - 1). A row is read with the key of its own key_version; revealing an old row seals it again with the current key.
// Login email: the customer's connected job mailbox address, except on LinkedIn and Indeed, where the customer's own login email is used.
// The 5-minute tick deletes the rows of a customer whose paid service ended more than 30 days ago (applydeskVaultPurge).
const VAULT_UNSET = 'The portal vault is not set up yet.';
const VAULT_BOARDS = new Map([['linkedin.com', 'LinkedIn'], ['www.linkedin.com', 'LinkedIn'], ['indeed.com', 'Indeed'], ['ie.indeed.com', 'Indeed']]);
// A LinkedIn or Indeed link, any country: linkedin.com and its subdomains, indeed.com and its subdomains, other indeed.<tld> hosts.
// The server decides the job-board route from the role's own link (never from what a client sends); route 'job-board' is also kept.
function applydeskIsBoard(...values) {
  return values.some((value) => {
    if (value === 'job-board') return true;
    let host = '';
    try { host = new URL(String(value)).hostname.toLowerCase(); } catch { return false; }
    return /(?:^|\.)linkedin\.com$/.test(host) || /(?:^|\.)indeed\.(?:com|[a-z]{2,3}|co\.[a-z]{2})$/.test(host);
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

// A bare hostname, lower case; LinkedIn and Indeed hosts become linkedin.com and indeed.com.
function vaultHost(value) {
  const host = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!host || host.length > 200 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host)) fail(422, 'Enter the website as a plain host name, like careers.example.com.');
  return VAULT_BOARDS.has(host) ? host.replace(/^(?:www|ie)\./, '') : host;
}
const vaultBoard = (host) => VAULT_BOARDS.get(host) || null;
const vaultAccount = (row) => ({ id: row.id, host: row.host, loginEmail: row.login_email, createdAt: row.created_at, updatedAt: row.updated_at, lastRevealedAt: row.last_revealed_at });
const vaultAudit = (db, user, action, candidateId, host, at) => trackActivity(db, user.isAgent ? 'agent' : 'staff', user, action, candidateId, at, { candidateId, details: { host }, afterWrite: true });

async function vaultSave(request, env, user, candidateId) {
  const keys = vaultRequireKeys(env);
  const db = env.DB;
  const data = await readJson(request, 2000);
  const host = vaultHost(data.host);
  const loginEmail = cleanEmail(data.loginEmail);
  if (!loginEmail || loginEmail.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(loginEmail)) fail(422, 'Enter a valid login email.');
  if (typeof data.password !== 'string' || data.password.length < 8 || data.password.length > 200) fail(422, 'The password must be 8 to 200 characters.');
  if (!vaultBoard(host)) {
    const mailbox = await jobMailboxRow(db, candidateId);
    if (!mailbox || mailbox.disconnected_at) fail(409, 'Connect the customer\'s job email first.');
    if (cleanEmail(mailbox.address) !== loginEmail) fail(422, 'Use the customer\'s job email for portal accounts.');
  }
  const at = now();
  const existing = await stmt(db, 'SELECT id FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?', candidateId, host).first();
  const id = existing?.id || crypto.randomUUID();
  const secret = await vaultEncrypt(keys.current, id, candidateId, host, data.password);
  const write = existing
    ? stmt(db, 'UPDATE applydesk_portal_accounts SET login_email = ?, secret_enc = ?, key_version = ?, updated_by = ?, updated_at = ? WHERE id = ? AND candidate_id = ?',
      loginEmail, secret, keys.current.version, user.email, at, id, candidateId)
    : stmt(db, `INSERT INTO applydesk_portal_accounts (id, candidate_id, host, login_email, secret_enc, key_version, created_by, created_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (candidate_id, host) DO NOTHING`, id, candidateId, host, loginEmail, secret, keys.current.version, user.email, at, user.email, at);
  const [written] = await batch(db, [write, vaultAudit(db, user, 'Portal password saved', candidateId, host, at)]);
  if (!written.meta?.changes) fail(409, 'Someone else saved this portal account at the same time. Try again.');
  return json({ account: vaultAccount(await stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE id = ?', id).first()) });
}

async function vaultReveal(env, user, candidateId, accountId) {
  const keys = vaultRequireKeys(env);
  const db = env.DB;
  const role = await operationsRole(env, user);
  if (role !== 'owner' && role !== 'admin' && !(role && await applydeskTaker(db, user.email, candidateId))) fail(403, 'Only an owner, an admin or the person working on this customer can see a portal password.');
  const row = await stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE id = ? AND candidate_id = ?', accountId, candidateId).first();
  if (!row) fail(404, 'No portal account has this ID.');
  const board = vaultBoard(row.host);
  // A LinkedIn or Indeed password is opened only with the customer's account-access consent.
  await applydeskRequireEligible(db, user, candidateId, { route: board ? 'job-board' : null });
  const password = await vaultDecrypt(keys, row);
  const at = now();
  const queries = [];
  // An old-version row is sealed again with the current key in this request (only while it is still the row we read).
  if (row.key_version !== keys.current.version) {
    queries.push(stmt(db, 'UPDATE applydesk_portal_accounts SET secret_enc = ?, key_version = ? WHERE id = ? AND secret_enc = ?',
      await vaultEncrypt(keys.current, row.id, candidateId, row.host, password), keys.current.version, row.id, row.secret_enc));
  }
  queries.push(stmt(db, 'UPDATE applydesk_portal_accounts SET last_revealed_at = ? WHERE id = ?', at, row.id),
    vaultAudit(db, user, board ? board + ' password viewed' : 'Portal password viewed', candidateId, row.host, at));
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
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/portal-accounts(?:\/([^/]+)(\/reveal)?)?$/);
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
  if (match[3]) {
    if (request.method !== 'POST') fail(405, 'Use POST to see a portal password.');
    return vaultReveal(env, user, candidateId, accountId);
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
