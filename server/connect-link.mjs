// A customer connects their Gmail by a button in an email (Deepak and Akshay, 25 Dec 2026; docs/JOB-MAILBOX.md). No log-in: the link is the key.
//   connectStaffRoute   GET, POST /api/staff/candidates/:id/connect-email ('apply'): how it stands for one customer, and "Send connect email"
//   connectManyRoute    POST /api/staff/connect-emails ('ops'): the same for the chosen customers, or for all without a mailbox, 25 at once
//   connectMailLink     the link of an email, made in the moment it goes out (serviceMailCopy, customer-links.mjs)
//   connectLinkPage     GET, POST /connect-email/<token>: what we ask for, and one button. Opening it changes nothing but "Opened", because mail scanners open links
//   connectCallback     what Google answers to that button. The customer's own button on the dashboard keeps its own way (jobMailboxRoute, job-mailbox.mjs)
// One link for a customer (connect_links): a new email ends the one before. The link is made out of the id of its email and our key when the email goes out, so
// it stands in no table, no list and no log; the table has its hash. It ends after 7 days, once a mailbox is connected, and while nobody may work for the customer. A pause
// ends nothing: employers go on writing. The first email and one reminder go out by themselves (connect-self.mjs).
const CONNECT_PATH = '/connect-email/';
const CONNECT_DAYS = 7;
const CONNECT_STATE = 'link.';
const CONNECT_COOKIE = '__Host-gh-connect';
const CONNECT_MINUTES = 15; // from the button to the answer of Google
const CONNECT_GATE = { evenPaused: true };
const connectWord = () => jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const connectHash = (token) => mailboxHash('connect:' + token);
const connectDaysAgo = (at, days) => new Date(Date.parse(at) - days * 86400000).toISOString();

// The same email id gives the same link, also when an email is tried again. Another key of ours (a new version of the vault key) would give another link, so each one is tried.
async function connectTokens(env, mailId) {
  const vault = vaultKeys(env), secrets = [jobMailboxOwnKey(env) ? env.GRADHARBOUR_JOB_MAILBOX_KEY : null, vault?.current.secret, vault?.old?.secret].filter(Boolean), tokens = [];
  for (const secret of secrets) {
    const key = await crypto.subtle.importKey('raw', jobEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    tokens.push(jobBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, jobEncoder.encode('connect-link:' + mailId)))));
  }
  return tokens;
}
// l: connect_links. It counts from the day its email went out, and a mailbox that was connected after it was asked for ends it, whichever way that came.
const CONNECT_ENDED = `(l.ended_at IS NOT NULL OR l.used_at IS NOT NULL OR COALESCE((SELECT s.sent_at FROM service_mail s WHERE s.id = l.mail_id), l.asked_at) <= ??
  OR EXISTS (SELECT 1 FROM job_mailboxes b WHERE b.candidate_id = l.candidate_id AND b.connected_at > l.asked_at))`;

// A link that no email carries: a team computer opened its page itself, in the customer's own browser (connectHere, app-auto.mjs). Its id begins with CONNECT_HERE. It is no email, so nobody counts it as one:
// "Connect email sent" does not stand there, the first email still goes by itself, and it does not have to wait.
const CONNECT_HERE = 'here-', connectOpenedHere = (l) => `substr(${l}.mail_id, 1, ${CONNECT_HERE.length}) = '${CONNECT_HERE}'`;

// The customer behind a link that still works, else null: guessed, used, ended and foreign are all the same to who asks.
async function connectLinkOf(env, token) {
  if (!/^[\w-]{43}$/.test(token || '')) return null;
  const db = env.DB, row = await stmt(db, `SELECT l.candidate_id AS id, l.token_hash AS hash, l.opened_at AS openedAt FROM connect_links l WHERE l.token_hash = ?1 AND NOT ${CONNECT_ENDED.replace('??', '?2')}`,
    await connectHash(token), connectDaysAgo(now(), CONNECT_DAYS)).first();
  if (!row || !(await applydeskEligible(db, row.id, CONNECT_GATE)).ok) return null;
  const who = await jobMailboxExpected(env, row.id);
  return who && !who.deleting && jobMailboxPermitted(env, who) ? { ...row, token, expected: who.expected } : null;
}

// ---------- The email ----------
const CONNECT_AGAIN_MINUTES = 10;
const CONNECT_NO_GOOGLE = /@(?:outlook|hotmail|live|msn|yahoo|ymail|rocketmail|icloud|me|mac)\.(?:com?\.)?[a-z]{2,3}$/i;
// customer: the alias of candidates.
const connectStateSql = (customer) => `(SELECT json_object('asked', l.asked_at, 'here', ${connectOpenedHere('l')}, 'opened', l.opened_at, 'wrong', l.wrong_at, 'used', l.used_at, 'ended', l.ended_at, 'sent', COALESCE(s.sent_at, CASE WHEN s.id IS NULL THEN l.asked_at END),
  'failed', s.sent_at IS NULL AND (s.attempts >= ${SERVICE_MAIL_TRIES} OR substr(s.bridge_error, 1, ${SERVICE_MAIL_ENDED.length}) = '${SERVICE_MAIL_ENDED}'), 'since', (SELECT b.connected_at FROM job_mailboxes b WHERE b.candidate_id = l.candidate_id))
  FROM connect_links l LEFT JOIN service_mail s ON s.id = l.mail_id WHERE l.candidate_id = ${customer}.id) AS connectJson`;
// Where the last connect email of a customer stands: { state, at, word }, or null. 'at' is the moment it came there.
function connectStateOf(json, at = now()) {
  const link = jsonOr(json, null);
  if (!link) return null;
  const say = (state, word, since) => ({ state, word, at: since, sentAt: link.sent || null });
  if (link.used || link.since > link.asked) return say('connected', 'Connected', link.used || link.since);
  if (link.here) return link.wrong && !link.ended ? { ...say('wrong', 'Wrong Gmail chosen', link.wrong), sentAt: null } : null;
  if (link.ended) return say('ended', 'Link ended', link.ended);
  if (link.failed) return say('failed', 'Connect email not sent', link.asked);
  const from = link.sent || link.asked, until = new Date(Date.parse(from) + CONNECT_DAYS * 86400000).toISOString();
  if (until <= at) return say('ended', 'Link ended', until);
  if (link.wrong) return say('wrong', 'Wrong Gmail chosen', link.wrong);
  if (link.opened) return say('opened', 'Opened', link.opened);
  return link.sent ? say('sent', 'Connect email sent', link.sent) : say('waiting', 'Connect email goes out soon', link.asked);
}

// While Google has not reviewed our app, 100 people can connect their Gmail, counted over the whole life of the app. So this number only grows, also when a customer is deleted.
// It says how many and never who. Somebody who connected before has their place already. Added to in jobMailboxFinish, with the save itself.
const CONNECT_MOST = 100, CONNECT_USED = 'google-connections';
const connectUsedSql = `COALESCE((SELECT CAST(u.value AS INTEGER) FROM automation_state u WHERE u.key = '${CONNECT_USED}'), 0)`;
const connectCount = (db, id, at) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT '${CONNECT_USED}', '1', ?2 WHERE EXISTS (SELECT 1 FROM job_mailboxes WHERE candidate_id = ?1 AND connected_at = ?2)
  ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(automation_state.value AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at`, id, at);

// Customers with the reason why no email can go to each, or null: { id, name, email, address, left, code, forwarded, connect }. ids: only these, else everybody who has a service now.
async function connectPeople(env, ids, at = now()) {
  const db = env.DB;
  const rows = await all(stmt(db, `SELECT c.id, c.email, ${CUSTOMER_NAME} AS name, ${applicationEmailSql('c')} AS address, (SELECT b.address FROM job_mailboxes b WHERE b.candidate_id = c.id AND b.disconnected_at IS NULL) AS google, ${connectStateSql('c')},
      (SELECT b.address FROM job_mailboxes b WHERE b.candidate_id = c.id) AS before, ${connectUsedSql} AS used, EXISTS (SELECT 1 FROM job_inboxes i WHERE i.candidate_id = c.id AND i.secret_hash IS NOT NULL AND i.heard_at IS NOT NULL) AS forwarded,
      (SELECT l.asked_at FROM connect_links l WHERE l.candidate_id = c.id AND NOT ${connectOpenedHere('l')}) AS askedAt FROM candidates c ${CUSTOMER_NAME_JOINS}
    WHERE CASE WHEN ?1 IS NULL THEN EXISTS (SELECT 1 FROM customer_services v WHERE v.candidate_id = c.id AND v.removed_at IS NULL AND v.expires_on >= ?2) ELSE c.id IN (SELECT value FROM json_each(?1)) END ORDER BY c.created_at, c.id LIMIT 500`,
  ids && JSON.stringify(ids), todayInDublin()));
  if (!rows.length) return [];
  const may = await applydeskEligibleFor(db, rows.map((row) => row.id), CONNECT_GATE), ours = [...await forgetOurs(env)], pilot = controlledPilot(env), soon = new Date(Date.parse(at) - CONNECT_AGAIN_MINUTES * 60000).toISOString();
  return rows.map(({ google, connectJson, askedAt, before, used, forwarded, ...row }) => {
    const address = pilot?.mailbox || row.address, reason = may.get(row.id)?.reason;
    const [code, left] = google && sameMailbox(google, address) ? ['same', 'This Gmail is connected already.'] : reason ? ['blocked', reason] : !jobMailboxPermitted(env, row) ? ['blocked', 'Only the pilot customer can connect a mailbox now.']
      : CONNECT_NO_GOOGLE.test(address) ? ['address', 'This address is not at Gmail. Use forwarding.'] : ours.some((one) => sameMailbox(one, address)) || address.endsWith('@' + INBOUND_DOMAIN) ? ['team', 'This address belongs to the team or the company.']
        : askedAt > soon ? ['soon', 'An email went out in the last ' + CONNECT_AGAIN_MINUTES + ' minutes.']
          : used >= CONNECT_MOST && !(before && sameMailbox(before, address)) ? ['full', 'All ' + CONNECT_MOST + ' Gmail connections are used. Google has to review our app first. Use forwarding.'] : [null, null];
    return { ...row, name: row.name || 'A customer', address, left, code, forwarded: Boolean(forwarded), connect: connectStateOf(connectJson, at) };
  });
}

// The writes that ask for one email, in one batch: the link of a new email in the place of the old one, unless somebody else was faster (nothing comes back then), the email in the
// queue, and an older one that has not gone yet out of it. kind 'reconnect': Google stopped a mailbox that worked (jobMailboxAccess), by: who asks. again: a reminder, which
// says so in its words (jobMailCopy).
async function connectWrites(env, id, { kind = 'connect', mail = 'connect-' + id + '-' + randomWord(12, MAILBOX_LETTERS), by, at, again = false }) {
  const db = env.DB, [token] = await connectTokens(env, mail);
  return [stmt(db, `INSERT INTO connect_links (candidate_id, token_hash, mail_id, asked_at, asked_by) SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests WHERE candidate_id = ?1)
      ON CONFLICT(candidate_id) DO UPDATE SET token_hash = excluded.token_hash, mail_id = excluded.mail_id, asked_at = excluded.asked_at, asked_by = excluded.asked_by, opened_at = NULL, wrong_at = NULL, used_at = NULL, ended_at = NULL
      WHERE connect_links.asked_at <= ?6 OR ${connectOpenedHere('connect_links')} RETURNING candidate_id AS id`, id, await connectHash(token), mail, at, by, new Date(Date.parse(at) - CONNECT_AGAIN_MINUTES * 60000).toISOString()),
    stmt(db, `INSERT OR IGNORE INTO service_mail (id, candidate_id, kind, next_at, payload_json) SELECT mail_id, candidate_id, ?2, ?3, ?4 FROM connect_links WHERE mail_id = ?1`, mail, kind, at, again ? '{"again":true}' : null),
    stmt(db, `DELETE FROM service_mail WHERE candidate_id = ?1 AND kind IN ('connect', 'reconnect') AND sent_at IS NULL AND id <> ?2 AND EXISTS (SELECT 1 FROM connect_links WHERE mail_id = ?2)`, id, mail)];
}
// The link for one more email about a mailbox that stopped. The one that still works is used again, so that the email of yesterday does not lead to a dead page.
async function connectAgainLink(env, id, mail, at) {
  if (!jobMailboxEnabled(env)) return '';
  const db = env.DB, link = await stmt(db, `SELECT l.mail_id AS mail, l.token_hash AS hash FROM connect_links l WHERE l.candidate_id = ?1 AND NOT ${CONNECT_ENDED.replace('??', '?2')}`, id, connectDaysAgo(at, CONNECT_DAYS)).first();
  for (const token of link ? await connectTokens(env, link.mail) : []) if (await connectHash(token) === link.hash) return automationOrigin(env) + CONNECT_PATH + token;
  const made = await (await connectWrites(env, id, { mail, by: 'system', at }))[0].first();
  return made ? automationOrigin(env) + CONNECT_PATH + (await connectTokens(env, mail))[0] : '';
}
// The team ended the connection itself (automation_state 'mailbox-ended:<customer>', with the day it was connected): nobody is asked to connect it again. b: job_mailboxes.
const CONNECT_TEAM_ENDED = (b) => `EXISTS (SELECT 1 FROM automation_state e WHERE e.key = 'mailbox-ended:' || ${b}.candidate_id AND e.value = ${b}.connected_at)`;
// The customer ended it with the own button (the same key, the value with ' customer' behind it): one email, in case it was a mistake, and no more after that.
const CONNECT_OWN_ENDED = (b) => `EXISTS (SELECT 1 FROM automation_state e WHERE e.key = 'mailbox-ended:' || ${b}.candidate_id AND e.value = ${b}.connected_at || ' customer')`;
// "Disconnect" of the team: given back to Google, and wiped here also when Google does not answer.
async function connectTeamEnd(env, id, user, at) {
  const db = env.DB, row = await jobMailboxRow(db, id);
  if (!row || row.disconnected_at) fail(409, 'No Gmail is connected.');
  const [done] = await batch(db, [stmt(db, "UPDATE job_mailboxes SET disconnected_at = ?1, encrypted_token = '' WHERE candidate_id = ?2 AND connected_at = ?3 AND disconnected_at IS NULL RETURNING candidate_id", at, id, row.connected_at),
    trackActivity(db, 'staff', user, 'Job mailbox: Gmail disconnected by the team', id, at, { candidateId: id, afterWrite: true }),
    stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES ('mailbox-ended:' || ?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, id, row.connected_at, at),
    stmt(db, 'DELETE FROM job_mailbox_states WHERE candidate_id = ?', id), stmt(db, 'UPDATE connect_links SET ended_at = ?2 WHERE candidate_id = ?1 AND ended_at IS NULL AND used_at IS NULL', id, at),
    stmt(db, "DELETE FROM service_mail WHERE candidate_id = ? AND kind IN ('connect', 'reconnect') AND sent_at IS NULL", id)]);
  if (!done.results.length) fail(409, 'Somebody else did this already.');
  try { return await jobGoogleRevoke(await jobDecrypt(env, row)); } catch { return false; }
}
// The address of the button in an email that goes out now: { link, address }. An email for a link that is over: null for a connect email, which then does not go, and no link for a
// reconnect email, which leads to the dashboard as before. When a mailbox was connected in the meantime, neither goes.
async function connectMailLink(env, row, origin) {
  const none = row.kind === 'connect' ? null : { link: '' };
  const link = await stmt(env.DB, `SELECT l.token_hash AS hash, EXISTS (SELECT 1 FROM job_mailboxes b WHERE b.candidate_id = l.candidate_id AND b.connected_at > l.asked_at) AS connected
    FROM connect_links l WHERE l.mail_id = ? AND l.ended_at IS NULL AND l.used_at IS NULL`, row.id).first();
  if (link?.connected) return null; // the customer was faster, with the button on the dashboard
  if (!link || !jobMailboxEnabled(env) || !(await applydeskEligible(env.DB, row.candidate_id, CONNECT_GATE)).ok) return none;
  const who = await jobMailboxExpected(env, row.candidate_id);
  for (const token of await connectTokens(env, row.id)) if (await connectHash(token) === link.hash) return { link: origin + CONNECT_PATH + token, address: who.expected };
  return none;
}

async function connectStaffRoute(request, env, url, user) {
  const one = /^\/api\/staff\/candidates\/([^/]+)\/connect-email$/.exec(url.pathname);
  if (!one) return null;
  if (!['GET', 'POST'].includes(request.method)) fail(405, 'Use GET or POST.');
  const db = env.DB, id = decodePath(one[1]), at = now(), look = async () => (await connectPeople(env, [id]))[0] || fail(404, 'This customer was not found.');
  let person = await look();
  if (request.method === 'POST') {
    user.tracked = true;
    if (!jobMailboxEnabled(env)) fail(503, JOB_MAILBOX_NOT_SET + '.');
    if (person.left) fail(409, person.left);
    const mail = 'connect-' + id + '-' + randomWord(12, MAILBOX_LETTERS), [link, queue, older] = await connectWrites(env, id, { mail, by: user.email, at });
    const [asked] = await batch(db, [link, queue, trackActivity(db, 'staff', user, 'Job mailbox: connect email asked for', id, at, { candidateId: id, afterWrite: true }), older]);
    if (!asked.results.length) fail(409, 'Somebody else asked for this email a moment ago.');
    // It goes out now. When the sender does not take it, the 5-minute tick tries again.
    await deliverWeekly(env, automationOrigin(env), mail, { limit: 1 });
    person = await look();
  }
  return json({ ready: jobMailboxEnabled(env), address: person.address, left: person.left, connect: person.connect });
}

// Many at once: { customers: [ids] or null, preview }. null: everybody with a service whose mailbox we can not read and who has no link that still works. With preview nothing
// is written. The emails wait in the queue and go out with the next ticks. rest: how many more than fit in one time.
const CONNECT_MANY = 25;
async function connectManyRoute(request, env, url, user) {
  if (url.pathname !== '/api/staff/connect-emails') return null;
  if (request.method !== 'POST') fail(405, 'Use POST.');
  user.tracked = true;
  const { customers, preview } = await readJson(request, 20000), at = now(), db = env.DB;
  if (customers !== null && (!Array.isArray(customers) || !customers.length || customers.length > 100 || customers.some((id) => typeof id !== 'string' || !id || id.length > 200))) fail(422, 'Choose 1 to 100 customers.'); // "customers" has to be there: left out by mistake it must not mean everybody
  if (preview !== undefined && typeof preview !== 'boolean') fail(422, 'Send preview as true or false.');
  if (!jobMailboxEnabled(env)) fail(503, JOB_MAILBOX_NOT_SET + '.');
  const ids = customers && [...new Set(customers)], rows = await connectPeople(env, ids, at), refused = [], good = [];
  for (const row of rows) {
    const no = (code, why) => refused.push({ id: row.id, name: row.name, code, why });
    if (row.code) no(row.code, row.left);
    else if (row.forwarded) no('same', 'The emails of this customer are forwarded already.');
    else if (!ids && ['waiting', 'sent', 'opened'].includes(row.connect?.state)) no('asked', 'The link of the last email still works.');
    else good.push(row);
  }
  for (const id of ids || []) if (!rows.some((row) => row.id === id)) refused.push({ id, code: 'unknown', why: 'This customer was not found.' });
  const these = good.slice(0, CONNECT_MANY), rest = good.length - these.length, show = (row) => ({ id: row.id, name: row.name, address: row.address });
  if (preview === true || !these.length) return json({ preview: preview === true, customers: these.map(show), refused, rest });
  const writes = [];
  for (const { id } of these) {
    const [link, queue, older] = await connectWrites(env, id, { by: user.email, at });
    writes.push(link, queue, trackActivity(db, 'staff', user, 'Job mailbox: connect email asked for', id, at, { candidateId: id, afterWrite: true }), older);
  }
  const done = await batch(db, writes), asked = these.filter((row, index) => done[index * 4].results.length);
  for (const row of these) if (!asked.includes(row)) refused.push({ id: row.id, name: row.name, code: 'soon', why: 'Somebody else asked for this email a moment ago.' });
  return json({ preview: false, customers: asked.map(show), refused, rest });
}

// ---------- The page ----------
const connectAsk = (env) => 'Write to <a href="mailto:' + serviceMailReplyTo(env) + '">' + serviceMailReplyTo(env) + '</a>';
const CONNECT_TRY = (token) => '<p><a href="' + CONNECT_PATH + token + '">Try again</a></p>';
// The small page of the links in our emails (mailLinkPage), with two things of its own: no address goes on to another site, and the button may lead to Google.
function connectPage(request, status, title, lines, more = {}) {
  const page = mailLinkPage(request, status, title, lines);
  page.headers.set('referrer-policy', 'no-referrer');
  page.headers.set('content-security-policy', MAIL_LINK_POLICY.replace("form-action 'self'", "form-action 'self' https://accounts.google.com"));
  for (const [name, value] of Object.entries(more)) page.headers.set(name, value);
  return page;
}
const connectDead = (request, env, more) => connectPage(request, 404, 'This link does not work any more', ['<p>Is your Gmail connected already? Then there is nothing more to do. Did you get a newer email from us? Then use the button in that one. If not, ask us for a new link. ' + connectAsk(env) + ' or answer our email.</p>'], more);

async function connectLinkPage(request, env, url) {
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  try {
    const db = env.DB, link = await connectLinkOf(env, url.pathname.slice(CONNECT_PATH.length));
    if (!link) return connectDead(request, env);
    if (!jobMailboxEnabled(env)) return connectPage(request, 503, 'This is not possible right now', ['<p>Please try again later. ' + connectAsk(env) + ' when it does not work tomorrow.</p>']);
    if (request.method === 'POST') return await connectStart(request, env, url, link);
    if (request.method === 'GET' && !link.openedAt) await run(stmt(db, 'UPDATE connect_links SET opened_at = ?2 WHERE token_hash = ?1 AND opened_at IS NULL', link.hash, now()));
    return connectPage(request, 200, 'Connect your job email', ['<p>We use <strong>' + outreachHtml(link.expected) + '</strong> for your job applications. Choose this address at Google, no other one.</p>',
      '<p>What we do with it:</p><ul><li>We search this mailbox for emails about your job applications: from the employers, and from the sites we apply on.</li>',
      '<li>People of our team read those emails to keep your applications up to date. That includes a code that a job site sends for one of your applications.</li>',
      '<li>We only read. We do not send, change or delete anything in your mailbox.</li><li>You can end it at any time, on your dashboard or in your Google account.</li></ul>',
      '<p>Google has not reviewed our app yet, so it shows a warning first. Choose "Advanced", then the link below it that goes to GradHarbour.</p>',
      // Anybody can type an address as the one for applications: whoever owns it must not say yes to a link that a stranger sent on.
      '<p>This link is only for you. Did somebody else send it to you? Then close this page.</p>',
      '<form method="post" action="' + CONNECT_PATH + link.token + '"><button type="submit">Continue with Google</button></form>', '<p><a href="/privacy">How we treat your data</a></p>']);
  } catch (error) {
    // Its own answer, so that the address of this page never reaches the log.
    console.error('Connect link failed:', error?.name || 'Error');
    return connectPage(request, 503, 'This is not possible right now', ['<p>Please try again in a few minutes.</p>']);
  }
}

// ---------- To Google and back ----------
// The state belongs to the customer of the link and to this browser: its hash is made with a word that only the cookie has.
async function connectStart(request, env, url, link) {
  try { await limitPublicForm(request, env.DB, env.GRADHARBOUR_CONTACT_KEY, 'connect-email', 10); } catch (error) {
    if (error?.status === 429) return connectPage(request, 429, 'Please wait a moment', ['<p>Too many presses from your network. Try again in 15 minutes.</p>']);
    throw error;
  }
  const state = CONNECT_STATE + connectWord(), word = connectWord(), verifier = connectWord();
  await batch(env.DB, [stmt(env.DB, 'DELETE FROM job_mailbox_states WHERE candidate_id = ? OR created_at < ?', link.id, serviceFuture(-CONNECT_MINUTES)),
    stmt(env.DB, 'INSERT INTO job_mailbox_states VALUES (?, ?, ?, ?)', await connectHash(state + ':' + word), link.id, verifier, now())]);
  return new Response(null, { status: 303, headers: { location: await jobMailboxConsent(env, url.origin, { state, verifier, address: link.expected }), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
    'set-cookie': CONNECT_COOKIE + '=' + link.token + '.' + word + '; Path=/; Max-Age=' + CONNECT_MINUTES * 60 + '; HttpOnly; Secure; SameSite=Lax' } });
}

const connectIsState = (url) => url.pathname === '/api/application-service/mailbox/callback' && (url.searchParams.get('state') || '').startsWith(CONNECT_STATE);
// Whoever is logged in here, or nobody: what counts is the cookie of the browser that pressed the button.
async function connectCallback(request, env, url) {
  if (request.method !== 'GET') fail(405, 'Use GET.');
  const db = env.DB, [, token, word] = /(?:^|;\s*)__Host-gh-connect=([\w-]{43})\.([\w-]{43})(?:;|$)/.exec(request.headers.get('cookie') || '') || [];
  const over = { 'set-cookie': CONNECT_COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' };
  const page = (status, title, text, again = true, more = over) => connectPage(request, status, title, ['<p>' + text + '</p>', again && token ? CONNECT_TRY(token) : ''], more);
  try {
    const state = url.searchParams.get('state'), code = url.searchParams.get('code') || '';
    const claimed = word && /^link\.[\w-]{43}$/.test(state) ? (await batch(db, [stmt(db, 'DELETE FROM job_mailbox_states WHERE state_hash = ? AND created_at >= ? RETURNING candidate_id AS id, verifier', await connectHash(state + ':' + word), serviceFuture(-CONNECT_MINUTES))]))[0].results[0] : null;
    // Used already (a phone loads the page again when somebody comes back to it), too late, another browser, or an older tab. The cookie stays: it can belong to a newer tab.
    if (!claimed) return page(400, 'This page is over', 'Did it say "Connected" before? Then all is done. If not, open the link in our email again. Stay in one browser, and finish at Google within ' + CONNECT_MINUTES + ' minutes.', true, {});
    const link = await connectLinkOf(env, token);
    if (!link || link.id !== claimed.id) return connectDead(request, env, over);
    if (!code || code.length > 2000) return page(200, 'Nothing is connected', 'You closed the page of Google, or chose Cancel there.');
    const result = await jobMailboxFinish(env, link.id, { code, verifier: claimed.verifier, origin: url.origin });
    if (result.is === 'ok') {
      await batch(db, [stmt(db, 'UPDATE connect_links SET used_at = ?2, wrong_at = NULL WHERE token_hash = ?1', link.hash, now()), trackActivity(db, 'visitor', { ...ACTIVITY_VISITOR }, 'Job mailbox: Gmail connected by the link', link.id, now(), { candidateId: link.id })]);
      return page(200, 'Connected', '<strong>' + outreachHtml(result.address) + '</strong> is connected. There is nothing more to do. You can close this page.', false);
    }
    if (result.is === 'wrong') {
      await batch(db, [stmt(db, 'UPDATE connect_links SET wrong_at = ?2 WHERE token_hash = ?1', link.hash, now()), trackActivity(db, 'visitor', { ...ACTIVITY_VISITOR }, 'Job mailbox: another Gmail was chosen', link.id, now(), { candidateId: link.id })]);
      return page(200, 'This is another Gmail', 'Nothing was connected, and we kept nothing of it. We need <strong>' + outreachHtml(link.expected) + '</strong>. Choose that address at Google.');
    }
    // The page tells the customer what to do. The team reads in the activity log that it was tried.
    if (['unticked', 'failed'].includes(result.is)) await run(trackActivity(db, 'visitor', { ...ACTIVITY_VISITOR }, result.is === 'failed' ? 'Job mailbox: Google gave no connection' : 'Job mailbox: reading was not allowed at Google', link.id, now(), { candidateId: link.id }));
    if (result.is === 'unticked') return page(200, 'Reading was not allowed', 'Nothing was connected. At Google, tick the box that lets us read your email, then continue.');
    if (result.is === 'taken') return page(200, 'This address can not be connected', connectAsk(env) + ', and we help you.', false);
    if (result.is === 'ended') return connectDead(request, env, over);
    return page(200, 'Google did not answer', 'Nothing was connected. Please try again in a few minutes.');
  } catch (error) {
    console.error('Connect answer failed:', error?.name || 'Error');
    return page(503, 'Nothing is connected yet', 'Something went wrong on our side. Please try again in a few minutes.');
  }
}
