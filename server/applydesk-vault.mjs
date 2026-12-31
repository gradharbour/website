// ApplyJet portal accounts vault (spec 2026-12-13-apply-desk-autopilot-design.md, "Portal accounts"; docs/PASSWORDS.md): the passwords of a customer's accounts on
// career pages, on the job sites and of their Gmail, kept encrypted, one row per customer and host, and what the founder decided about new accounts.
// Routes (a person on the team; the password is never listed, logged, put in an error or in the activity text):
//   GET    /api/staff/candidates/:id/portal-accounts                       'ops'  -> { accounts: [vaultAccount] }
//   PUT    /api/staff/candidates/:id/portal-accounts                       'ops'  body { page, loginEmail, password } -> { account }
//   POST   /api/staff/candidates/:id/portal-accounts/:accountId/reveal     owner or admin, or a team member holding a live take on one of the customer's queue rows -> { password } (no-store)
//   POST   /api/staff/candidates/:id/portal-accounts/:accountId/attention  'ops' body { needsAttention: true, reason } or { needsAttention: false } -> { account }
//   DELETE /api/staff/candidates/:id/portal-accounts/:accountId            'ops'
//   GET    /api/staff/candidates/:id/vault                                 'ops'  -> { ready, mayChange, signsIn, acceptsTerms, way, hasPassword, email, mailbox, codes, version }
//   PUT    /api/staff/candidates/:id/vault                                 'ops', the two switches only an owner. body { version, signsIn, acceptsTerms, way, password }, each but version only when it changes
//   POST   /api/staff/candidates/:id/vault/reveal                          as the reveal of an account, for the password of new accounts
// Both reveals together open 20 different passwords for one person within an hour (VAULT_LOOKS), then they answer 429.
// PUT may name a site (body { site, loginEmail, password }, sites in job-boards.mjs) or a plain host ({ host, ... }) instead of the page: a named job site keeps its own host.
// Saving clears "needs attention". The Connections panel (applydesk-connections.mjs) reads the same rows, and so does the ApplyJet window on a computer, which gets one
// password at a time for the career page that asks for it (window-login.mjs). Gmail and the named job sites are for a person alone.
// Key: GRADHARBOUR_PORTAL_VAULT_KEY (32+ characters). Missing or short: every route answers 503 and nothing is stored; GET vault says ready: false.
// Rotation: GRADHARBOUR_PORTAL_VAULT_KEY_VERSION (default 1) numbers the current key; GRADHARBOUR_PORTAL_VAULT_KEY_OLD is the
// previous one (version - 1). A row is read with the key of its own key_version; revealing an old row seals it again with the current key.
// Login email: the customer's connected job mailbox address on employer portals ("Other portal"). On the named job sites (LinkedIn, Indeed,
// Glassdoor, IrishJobs, Jobs.ie) and for Gmail any valid login email is accepted, as the customer's existing account may use their own address.
// The 5-minute tick deletes the rows of a customer whose paid service ended more than 30 days ago (applydeskVaultPurge).
const VAULT_UNSET = 'The portal vault is not set up yet.';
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
// The address of a career page as somebody pasted it, with or without https:// in front.
function vaultPage(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  let url = null;
  if (text && text.length <= 2000) try { url = new URL(/^https?:\/\//i.test(text) ? text.replace(/^http:/i, 'https:') : 'https://' + text); } catch { /* said below */ }
  if (!url || url.port || url.username || url.password) fail(422, 'Paste the address of the page where this customer signs in.');
  vaultHost(url.hostname);
  return url;
}
// One saved log-in as a person sees it, without its password. state: "works", the ApplyJet window signed in with it since it was saved; "new", nothing did yet; "attention", with the
// reason. byHand: only a person signs in there. making: the window has it for a new account, and the site has not said yes. opens: where to sign in, null when nobody knows the page.
function vaultAccount(row) {
  const site = connectionSiteOf(row.host), named = connectionSite(site), attention = row.status === 'needs-attention';
  return { id: row.id, host: row.host, site, label: named?.label || row.host, loginEmail: row.login_email, state: attention ? 'attention' : row.used_at && row.used_at >= row.updated_at ? 'works' : 'new',
    reason: attention ? row.attention_reason : null, byHand: Boolean(named), making: row.making > 0, madeAt: row.made_at, usedAt: row.used_at, createdAt: row.created_at, updatedAt: row.updated_at,
    lastRevealedAt: row.last_revealed_at, opens: loginOpens(row, site) };
}
// The most passwords one person looks at within an hour, in the app and in Operations together. The key file of a computer in the wrong hands would open every saved password of
// every customer at one go otherwise. It is counted from the diary, so that deleting a log-in makes no room and the look of somebody else does not count; the same password
// again counts once. The list of words stands the same in the index staff_activity_viewed (0079), else SQLite reads the whole diary.
const VAULT_LOOKS = 20;
const VAULT_LOOKED = `staff_activity WHERE action IN ('Portal password viewed', 'Gmail password viewed', 'LinkedIn password viewed', 'Indeed password viewed', 'Glassdoor password viewed', 'IrishJobs password viewed', 'Jobs.ie password viewed', 'Portal password limit reached')
  AND actor_email = ? AND occurred_at > ?`;
const VAULT_MAY_LOOK = `(SELECT COUNT(DISTINCT candidate_id || ' ' || json_extract(details, '$.host')) FROM ${VAULT_LOOKED}
  AND action <> 'Portal password limit reached' AND NOT (candidate_id = ? AND json_extract(details, '$.host') = ?)) < ${VAULT_LOOKS}`;
const vaultLook = (user, candidateId, host) => [user.email, new Date(Date.now() - 3600000).toISOString(), candidateId, host];
// The password was not opened. Because of the limit: then the diary says so once an hour, and not at every try. Else the log-in is gone or another one by now, which the caller says.
async function vaultLookLimit(db, user, look) {
  if ((await stmt(db, `SELECT ${VAULT_MAY_LOOK} AS may`, ...look).first()).may) return;
  if (!await stmt(db, `SELECT 1 FROM ${VAULT_LOOKED} AND action = 'Portal password limit reached' LIMIT 1`, look[0], look[1]).first()) {
    await trackActivity(db, 'staff', user, 'Portal password limit reached', '', now(), { onceSince: look[1] }).run();
  }
  fail(429, VAULT_LOOKS + ' passwords were looked at within an hour. Wait a while, or ask an owner to look into Team > Computers.');
}
const vaultAudit = (db, user, action, candidateId, host, at) => trackActivity(db, user.isAgent ? 'agent' : 'staff', user, action, candidateId, at, { candidateId, details: host ? { host } : null, afterWrite: true });

// The site and host a save or a collect link is for. body { site } names a job site (its own host) or 'other', { page } is the address of a career page, { host } a plain host
// name; both are read as the site they belong to. Many employers can share one address, and then the employer stands in front of the host (loginPlace, window-login.mjs).
// How our software reads the job mailbox is another thing: it is connected with Google (job-mailbox.mjs), never with a password.
async function vaultTarget(db, candidateId, data) {
  if (data.site != null) {
    if (typeof data.site !== 'string' || !connectionVaultSite(data.site)) fail(422, 'Choose a site: ' + CONNECTION_VAULT_SITES.map((site) => site.label).join(', ') + ' or Other portal.');
    if (data.site !== 'other') return { site: data.site, host: connectionSite(data.site).host, page: null };
  }
  const page = data.page == null ? null : vaultPage(data.page), host = vaultHost(page ? page.hostname : data.host), site = connectionSiteOf(host);
  if (site !== 'other') return { site, host, page: null };
  // Somebody changes a log-in that is there, and names it as the list does.
  if (!page && await stmt(db, 'SELECT 1 AS yes FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?', candidateId, host).first()) return { site, host, page: null };
  const place = loginPlace(page || new URL('https://' + host));
  if (!place) fail(422, 'Many employers share this address. Paste the whole address of the employer\u2019s own page there.');
  return { site, host: place.host, page: page && place.page };
}

// The login email for a site: any valid address on a named job site; the customer's email for applications on an employer portal.
async function vaultLoginEmail(db, candidateId, site, value) {
  const loginEmail = cleanEmail(value), mailbox = site === 'other' ? await jobAddressRow(db, candidateId) : null;
  if (site === 'other' && (!mailbox || mailbox.disconnected_at)) fail(409, 'Connect the customer\'s job email first.');
  if (!loginEmail || loginEmail.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(loginEmail)) fail(422, 'Enter a valid login email.');
  if (mailbox && cleanEmail(mailbox.address) !== loginEmail) fail(422, 'Use the customer\'s job email for portal accounts.');
  return loginEmail;
}
function vaultPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 200) fail(422, 'The password must be 8 to 200 characters.');
  return value;
}

// The write for one account (insert, or update of the same customer and host), sealed with the row's own id. Saving marks it connected and
// clears any "needs attention" and what the window counted. received: the collect-link time (null for a team save). guard: an extra SQL condition and its arguments.
// The column site knows the job sites of its first day; which site a row belongs to is read from its host, so Gmail stands there without a name.
async function vaultWrite(db, keys, { candidateId, host, site, loginEmail, password, by, at, page = null, received = null, guard = null }) {
  const existing = await stmt(db, 'SELECT id FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?', candidateId, host).first();
  const id = existing?.id || crypto.randomUUID();
  const secret = await vaultEncrypt(keys.current, id, candidateId, host, password);
  const [where, ...args] = guard || ['1'], name = site === 'gmail' ? null : site;
  const query = existing
    ? stmt(db, `UPDATE applydesk_portal_accounts SET login_email = ?, secret_enc = ?, key_version = ?, updated_by = ?, updated_at = ?, site = ?, status = 'connected',
        attention_reason = NULL, attention_at = NULL, attention_by = NULL, refused = 0, making = 0, page = COALESCE(?, page), received_at = ? WHERE id = ? AND candidate_id = ? AND ${where}`,
      loginEmail, secret, keys.current.version, by, at, name, page, received, id, candidateId, ...args)
    : stmt(db, `INSERT INTO applydesk_portal_accounts (id, candidate_id, host, login_email, secret_enc, key_version, created_by, created_at, updated_by, updated_at, site, page, received_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${where} ON CONFLICT (candidate_id, host) DO NOTHING`,
      id, candidateId, host, loginEmail, secret, keys.current.version, by, at, by, at, name, page, received, ...args);
  return { id, query };
}

async function vaultSave(request, env, user, candidateId) {
  const keys = vaultRequireKeys(env);
  const db = env.DB;
  const data = await readJson(request, 6000); // a career page can have a long address
  const { site, host, page } = await vaultTarget(db, candidateId, data);
  const loginEmail = await vaultLoginEmail(db, candidateId, site, data.loginEmail);
  const password = vaultPassword(data.password);
  if (site === 'gmail' && await vaultSame(keys, vaultNewSealed(await vaultNewRow(db, candidateId)), password)) fail(422, VAULT_APART);
  const at = now();
  const { id, query } = await vaultWrite(db, keys, { candidateId, host, site, loginEmail, password, by: user.email, at, page });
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
    // "It works again" begins a new count for the window as well (window-login.mjs).
    stmt(db, `UPDATE applydesk_portal_accounts SET status = ?, attention_reason = ?, attention_at = ?, attention_by = ?${data.needsAttention ? '' : ', refused = 0, making = 0'} WHERE id = ? AND candidate_id = ?`,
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
  const site = connectionSiteOf(row.host);
  // With the password of the mailbox every other account can be taken over: it needs more than a role in hand.
  if (site === 'gmail' && role !== 'owner' && role !== 'admin') fail(403, 'Only an owner or an admin sees the password of the mailbox.');
  if (role === 'applications' && !await applyMayReveal(env, user, candidateId, row.host)) fail(403, 'Only the log-in for the job site of a role you hold opens for you.');
  // The account-access consent gate was removed on 15 Dec 2026 (founder's decision): a job-site password opens on the same rule as any other.
  await applydeskRequireEligible(db, user, candidateId);
  const password = await vaultDecrypt(keys, row);
  const at = now(), look = vaultLook(user, candidateId, row.host);
  const queries = [];
  // An old-version row is sealed again with the current key in this request (only while it is still the row we read).
  if (row.key_version !== keys.current.version) {
    queries.push(stmt(db, 'UPDATE applydesk_portal_accounts SET secret_enc = ?, key_version = ? WHERE id = ? AND secret_enc = ?',
      await vaultEncrypt(keys.current, row.id, candidateId, row.host, password), keys.current.version, row.id, row.secret_enc));
  }
  queries.push(stmt(db, `UPDATE applydesk_portal_accounts SET last_revealed_at = ?, last_revealed_by = ? WHERE id = ? AND ${VAULT_MAY_LOOK}`, at, user.email, row.id, ...look),
    vaultAudit(db, user, site === 'other' ? 'Portal password viewed' : connectionSite(site).label + ' password viewed', candidateId, row.host, at));
  const results = await batch(db, queries);
  // Too many within an hour, or the row was deleted (staff delete or the purge) after we read it: no audit row was written, so no password goes out.
  if (!results[queries.length - 2]?.meta?.changes) {
    await vaultLookLimit(db, user, look);
    fail(404, 'No portal account has this ID.');
  }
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

// ---------- Passwords for new accounts ----------
// What the founder decided for a customer (Deepak, 31 December 2026), one row in customer_vaults (0079): the password of a new account, the same one everywhere or a strong one of its own
// for each site, and two switches that only an owner moves: the window signs in and makes accounts by itself, and it accepts the terms of the career page when it makes one. No row: nothing
// is decided and nothing is switched on.
const VAULT_APART = 'The password for new accounts goes to every career page, so it can not be the one of the mailbox. Choose another one.';
const VAULT_KINDS = ['abcdefghijkmnpqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%*-_']; // without letters that look alike, and only signs that career pages take
const vaultNewRow = (db, candidateId) => stmt(db, 'SELECT * FROM customer_vaults WHERE candidate_id = ?', candidateId).first();
// Its password as vaultDecrypt reads it. It is sealed for this customer and these two words, so the seal of an account never fits here, nor this one there.
const vaultNewSealed = (row) => (row?.secret_enc ? { ...row, id: 'customer-vault', host: 'new-accounts' } : null);
const vaultNewSeal = (key, candidateId, password) => vaultEncrypt(key, 'customer-vault', candidateId, 'new-accounts', password);
// Is this the password that is sealed there? One that can not be read any more counts as another one.
async function vaultSame(keys, sealed, password) {
  try { return Boolean(sealed) && await vaultDecrypt(keys, sealed) === password; } catch { return false; }
}
// A strong password that career pages take: 16 letters, as some take no more, of all four kinds. It begins with a letter, and no letter stands twice in a row, because some sites refuse that.
function vaultStrong() {
  for (;;) {
    const word = randomWord(16, VAULT_KINDS.join(''));
    if (/^[a-z]/i.test(word) && !/(.)\1/.test(word) && VAULT_KINDS.every((kind) => [...word].some((letter) => kind.includes(letter)))) return word;
  }
}
// The one the founder chose for all of them: most career pages ask for a letter of each kind.
function vaultChosen(value) {
  if (typeof value !== 'string' || !/^[!-~]{8,64}$/.test(value) || ![/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].every((kind) => kind.test(value))) {
    fail(422, 'Career pages ask for 8 characters or more, with a small letter, a capital letter, a digit and a sign such as ! or #, without spaces.');
  }
  return value;
}

async function vaultNewView(env, user, candidateId) {
  const db = env.DB;
  const [row, address, box] = await Promise.all([vaultNewRow(db, candidateId), jobAddressRow(db, candidateId), jobMailboxRow(db, candidateId)]), connected = Boolean(box && !box.disconnected_at);
  return json({ ready: Boolean(vaultKeys(env)), mayChange: Boolean(user.isOwner), signsIn: row?.signs_in === 1, acceptsTerms: row?.accepts_terms === 1, way: row?.new_password || 'same', hasPassword: Boolean(row?.secret_enc),
    // The email new accounts are made with, and whether the codes of career pages can be read: only from a Gmail that the customer connected.
    email: address && !address.disconnected_at ? address.address : null, mailbox: connected ? 'connected' : address?.heardAt ? 'forwarding' : 'none', codes: connected && jobMailboxEnabled(env), version: row?.version || 0 });
}

async function vaultNewSave(request, env, user, candidateId) {
  const keys = vaultRequireKeys(env), db = env.DB, data = await readJson(request, 2000), at = now();
  if (!Number.isInteger(data.version) || data.version < 0) fail(422, 'Send the version you saw.');
  if (['signsIn', 'acceptsTerms'].some((name) => data[name] !== undefined && typeof data[name] !== 'boolean')) fail(422, 'A switch is on or off.');
  if (data.way !== undefined && !['same', 'own'].includes(data.way)) fail(422, 'Choose one password for all, or a strong one for each site.');
  if (data.password !== undefined && data.way === 'own') fail(422, 'With a strong password for each site there is none to put in.');
  const [row, address, deleting] = await Promise.all([vaultNewRow(db, candidateId), jobAddressRow(db, candidateId), stmt(db, 'SELECT 1 AS yes FROM service_deletion_requests WHERE candidate_id = ?', candidateId).first()]);
  if (deleting) fail(409, 'This customer asked for their data to be deleted.');
  const again = () => fail(409, 'Somebody else changed this meanwhile. Look at it again, then save.');
  if (data.version !== (row?.version || 0)) again();
  const was = { signs: row?.signs_in === 1, terms: row?.accepts_terms === 1, way: row?.new_password || 'same' };
  const next = { signs: data.signsIn ?? was.signs, terms: data.acceptsTerms ?? was.terms, way: data.way ?? (data.password === undefined ? was.way : 'same') };
  if ((next.signs !== was.signs || next.terms !== was.terms) && !user.isOwner) fail(403, 'Only an owner switches this on or off.');
  const password = data.password === undefined ? null : vaultChosen(data.password);
  if (password && await vaultSame(keys, await stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?', candidateId, connectionSite('gmail').host).first(), password)) fail(422, VAULT_APART);
  if (next.signs) {
    if (next.way === 'same' && !password && !row?.secret_enc) fail(409, 'Put in the password for new accounts first, or choose a strong one for each site.');
    if (!was.signs && (!address || address.disconnected_at)) fail(409, 'This customer has no job email yet. New accounts are made with it.');
  }
  const says = [next.signs !== was.signs && 'Log-ins on career pages switched ' + (next.signs ? 'on' : 'off'), next.terms !== was.terms && 'Log-ins on career pages: ' + (next.terms ? 'terms accepted for new accounts' : 'terms left to a person'),
    next.way !== was.way && 'Log-ins on career pages: ' + (next.way === 'own' ? 'a strong password for each site' : 'one password for all'), password && 'Log-ins on career pages: password for new accounts saved'].filter(Boolean);
  if (!says.length) return vaultNewView(env, user, candidateId);
  const sealed = next.way === 'own' ? null : password ? await vaultNewSeal(keys.current, candidateId, password) : row?.secret_enc ?? null, version = sealed && (password ? keys.current.version : row.key_version);
  const [written] = await batch(db, [stmt(db, `INSERT INTO customer_vaults (candidate_id, signs_in, signs_in_by, signs_in_at, accepts_terms, accepts_terms_by, accepts_terms_at, new_password, secret_enc, key_version, updated_by, updated_at)
      SELECT ?1, ?2, CASE WHEN ?2 = 1 THEN ?7 END, CASE WHEN ?2 = 1 THEN ?8 END, ?3, CASE WHEN ?3 = 1 THEN ?7 END, CASE WHEN ?3 = 1 THEN ?8 END, ?4, ?5, ?6, ?7, ?8 WHERE ?9 = 0 OR EXISTS (SELECT 1 FROM customer_vaults WHERE candidate_id = ?1)
      ON CONFLICT (candidate_id) DO UPDATE SET version = version + 1, signs_in_by = CASE WHEN signs_in = ?2 THEN signs_in_by ELSE ?7 END, signs_in_at = CASE WHEN signs_in = ?2 THEN signs_in_at ELSE ?8 END, signs_in = ?2,
        accepts_terms_by = CASE WHEN accepts_terms = ?3 THEN accepts_terms_by ELSE ?7 END, accepts_terms_at = CASE WHEN accepts_terms = ?3 THEN accepts_terms_at ELSE ?8 END, accepts_terms = ?3,
        new_password = ?4, secret_enc = ?5, key_version = ?6, updated_by = ?7, updated_at = ?8 WHERE version = ?9`,
  candidateId, next.signs ? 1 : 0, next.terms ? 1 : 0, next.way, sealed, version, user.email, at, data.version), ...says.map((action) => vaultAudit(db, user, action, candidateId, null, at))]);
  if (!written.meta?.changes) again();
  return vaultNewView(env, user, candidateId);
}

async function vaultNewReveal(env, user, candidateId) {
  const keys = vaultRequireKeys(env), db = env.DB, role = await operationsRole(env, user);
  // It opens every account that was made with it. The access "Applications" sees the log-in of the site of its own role, and not this one.
  if (role !== 'owner' && role !== 'admin' && !(role && role !== 'applications' && await applydeskTaker(db, user.email, candidateId))) fail(403, 'Only an owner, an admin or the person working on this customer can see this password.');
  const row = await vaultNewRow(db, candidateId), sealed = vaultNewSealed(row);
  if (!sealed) fail(404, 'No password for new accounts is saved for this customer.');
  await applydeskRequireEligible(db, user, candidateId);
  const password = await vaultDecrypt(keys, sealed), fresh = row.key_version === keys.current.version ? row.secret_enc : await vaultNewSeal(keys.current, candidateId, password);
  const look = vaultLook(user, candidateId, 'new accounts');
  const [seen] = await batch(db, [stmt(db, `UPDATE customer_vaults SET secret_enc = ?, key_version = ? WHERE candidate_id = ? AND secret_enc = ? AND ${VAULT_MAY_LOOK}`, fresh, keys.current.version, candidateId, row.secret_enc, ...look),
    vaultAudit(db, user, 'Portal password viewed', candidateId, 'new accounts', now())]);
  // Too many within an hour, or changed or deleted after we read it: nothing was written down, so no password goes out.
  if (!seen.meta?.changes) {
    await vaultLookLimit(db, user, look);
    fail(409, 'Somebody changed this password at this moment. Open it again.');
  }
  return json({ password });
}

async function applydeskVaultRoute(request, env, url, user) {
  const { pathname } = url, chosen = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/vault(\/reveal)?$/);
  if (chosen) {
    const id = decodePath(chosen[1]);
    if (!await stmt(env.DB, 'SELECT id FROM candidates WHERE id = ?', id).first()) fail(404, 'No customer has this ID.');
    if (chosen[2]) return request.method === 'POST' ? vaultNewReveal(env, user, id) : fail(405, 'Use POST to see this password.');
    if (request.method === 'GET') return vaultNewView(env, user, id);
    return request.method === 'PUT' ? vaultNewSave(request, env, user, id) : fail(405, 'Use GET or PUT for the passwords of new accounts.');
  }
  const match = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/portal-accounts(?:\/([^/]+)(?:\/(reveal|attention))?)?$/);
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
// day it was removed when that is before its expiry. Customers who never had a paid service are left alone. What was decided about new
// accounts goes with them, and its password: an owner switches it on again when the customer comes back.
const VAULT_ROWS = `(SELECT id, candidate_id, host, created_at, updated_at FROM applydesk_portal_accounts UNION ALL SELECT NULL, candidate_id, NULL, updated_at, updated_at FROM customer_vaults)`;
// One of these rows is deleted, and the log says why. Two statements for a batch.
const vaultGone = (db, row, why, at) => [row.id ? stmt(db, 'DELETE FROM applydesk_portal_accounts WHERE id = ?', row.id) : stmt(db, 'DELETE FROM customer_vaults WHERE candidate_id = ?', row.candidateId),
  trackActivity(db, 'system', applydeskSystem(), row.id ? 'Portal password deleted (' + why + ')' : 'Log-ins on career pages: settings deleted (' + why + ')', row.candidateId, at, { candidateId: row.candidateId, details: row.id ? { host: row.host } : null, afterWrite: true })];
async function applydeskVaultPurge(env, at = now(), { limit = VAULT_PURGE_PER_TICK } = {}) {
  const db = env.DB;
  const today = todayInDublin();
  const cutoff = new Date(Date.parse(today + 'T00:00:00Z') - VAULT_PURGE_DAYS * 86400000).toISOString().slice(0, 10);
  const endOf = `(SELECT MAX(CASE WHEN s.removed_at IS NOT NULL AND substr(s.removed_at, 1, 10) < s.expires_on THEN substr(s.removed_at, 1, 10) ELSE s.expires_on END)
    FROM customer_services s WHERE s.candidate_id = v.candidate_id)`;
  const due = await all(stmt(db, `SELECT v.id, v.candidate_id AS candidateId, v.host FROM ${VAULT_ROWS} v
    WHERE NOT EXISTS (SELECT 1 FROM customer_services s WHERE s.candidate_id = v.candidate_id AND s.removed_at IS NULL AND s.expires_on >= ?1)
      AND ${endOf} < ?2 ORDER BY ${endOf}, v.created_at, v.id LIMIT ?3`, today, cutoff, limit));
  for (const row of due) await batch(db, vaultGone(db, row, 'service ended', at));
  return due.length;
}

// The 5-minute tick: a few rows still sealed with the previous key are sealed again with the current one, so GRADHARBOUR_PORTAL_VAULT_KEY_OLD
// can be dropped without every row being revealed first: the log-ins, and the passwords for new accounts. Nothing secret is logged. Returns how many rows it re-sealed.
async function applydeskVaultReseal(env, { limit = 3 } = {}) {
  const keys = vaultKeys(env);
  if (!keys?.old) return 0;
  const db = env.DB;
  const [chosen, accounts] = (await batch(db, [stmt(db, 'SELECT * FROM customer_vaults WHERE key_version = ? ORDER BY updated_at, candidate_id LIMIT ?', keys.old.version, limit),
    stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE key_version = ? ORDER BY updated_at, id LIMIT ?', keys.old.version, limit)])).map((result) => result.results || []);
  let done = 0;
  for (const row of [...chosen.map(vaultNewSealed), ...accounts].slice(0, limit)) {
    try {
      const sealed = await vaultEncrypt(keys.current, row.id, row.candidate_id, row.host, await vaultDecrypt(keys, row));
      const [result] = await batch(db, [row.id === 'customer-vault' ? stmt(db, 'UPDATE customer_vaults SET secret_enc = ?, key_version = ? WHERE candidate_id = ? AND secret_enc = ?', sealed, keys.current.version, row.candidate_id, row.secret_enc)
        : stmt(db, 'UPDATE applydesk_portal_accounts SET secret_enc = ?, key_version = ? WHERE id = ? AND secret_enc = ?', sealed, keys.current.version, row.id, row.secret_enc)]);
      done += result.meta?.changes ? 1 : 0;
    } catch { console.error('Portal vault re-seal skipped a row it cannot read'); }
  }
  return done;
}
