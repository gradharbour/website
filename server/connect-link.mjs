// A customer connects their Gmail by a button in an email (Deepak and Akshay, 25 Dec 2026; docs/JOB-MAILBOX.md). No log-in: the link is the key.
//   connectLinkPage     GET, POST /connect-email/<token>: what we ask for, and one button. Opening it changes nothing but "Opened", because mail scanners open links
//   connectCallback     what Google answers to that button. The customer's own button on the dashboard keeps its own way (jobMailboxRoute, job-mailbox.mjs)
// One link for a customer (connect_links): a new email ends the one before. The link is made out of the id of its email and our key when the email goes out, so
// it stands in no table, no list and no log; the table has its hash. It ends after 7 days, once a mailbox is connected, and while nobody may work for the customer.
const CONNECT_PATH = '/connect-email/';
const CONNECT_DAYS = 7;
const CONNECT_STATE = 'link.';
const CONNECT_COOKIE = '__Host-gh-connect';
const CONNECT_MINUTES = 15; // from the button to the answer of Google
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

// The customer behind a link that still works, else null: guessed, used, ended and foreign are all the same to who asks.
async function connectLinkOf(env, token) {
  if (!/^[\w-]{43}$/.test(token || '')) return null;
  const db = env.DB, row = await stmt(db, `SELECT l.candidate_id AS id, l.token_hash AS hash, l.opened_at AS openedAt FROM connect_links l WHERE l.token_hash = ?1 AND NOT ${CONNECT_ENDED.replace('??', '?2')}`,
    await connectHash(token), connectDaysAgo(now(), CONNECT_DAYS)).first();
  if (!row || !(await applydeskEligible(db, row.id)).ok) return null;
  const who = await jobMailboxExpected(env, row.id);
  return who && !who.deleting && jobMailboxPermitted(env, who) ? { ...row, token, expected: who.expected } : null;
}

// ---------- The page ----------
const CONNECT_ASK = 'Write to <a href="mailto:support@gradharbour.com">support@gradharbour.com</a>';
const CONNECT_TRY = (token) => '<p><a href="' + CONNECT_PATH + token + '">Try again</a></p>';
// The small page of the links in our emails (mailLinkPage), with two things of its own: no address goes on to another site, and the button may lead to Google.
function connectPage(request, status, title, lines, more = {}) {
  const page = mailLinkPage(request, status, title, lines);
  page.headers.set('referrer-policy', 'no-referrer');
  page.headers.set('content-security-policy', MAIL_LINK_POLICY.replace("form-action 'self'", "form-action 'self' https://accounts.google.com"));
  for (const [name, value] of Object.entries(more)) page.headers.set(name, value);
  return page;
}
const connectDead = (request, more) => connectPage(request, 404, 'This link does not work any more', ['<p>Ask us for a new one. ' + CONNECT_ASK + ' or answer our email.</p>'], more);

async function connectLinkPage(request, env, url) {
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  try {
    const db = env.DB, link = await connectLinkOf(env, url.pathname.slice(CONNECT_PATH.length));
    if (!link) return connectDead(request);
    if (!jobMailboxEnabled(env)) return connectPage(request, 503, 'This is not possible right now', ['<p>Please try again later. ' + CONNECT_ASK + ' when it does not work tomorrow.</p>']);
    if (request.method === 'POST') return await connectStart(request, env, url, link);
    if (request.method === 'GET' && !link.openedAt) await run(stmt(db, 'UPDATE connect_links SET opened_at = ?2 WHERE token_hash = ?1 AND opened_at IS NULL', link.hash, now()));
    return connectPage(request, 200, 'Connect your job email', ['<p>We apply for you with <strong>' + outreachHtml(link.expected) + '</strong>. Choose this address at Google, no other one.</p>',
      '<p>What we do with it:</p><ul><li>We search this mailbox for emails about your job applications: from the employers, and from the sites we apply on.</li>',
      '<li>People of our team read those emails to keep your applications up to date. That includes a code that a job site sends while we apply for you.</li>',
      '<li>We only read. We do not send, change or delete anything in your mailbox.</li><li>You can end it at any time, on your dashboard or in your Google account.</li></ul>',
      '<p>Google has not reviewed our app yet, so it shows a warning first. Choose "Advanced", then "Continue to gradharbour.com".</p>',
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
  const page = (status, title, text, again = true) => connectPage(request, status, title, ['<p>' + text + '</p>', again && token ? CONNECT_TRY(token) : ''], over);
  try {
    const state = url.searchParams.get('state'), code = url.searchParams.get('code') || '';
    const claimed = word && /^link\.[\w-]{43}$/.test(state) ? (await batch(db, [stmt(db, 'DELETE FROM job_mailbox_states WHERE state_hash = ? AND created_at >= ? RETURNING candidate_id AS id, verifier', await connectHash(state + ':' + word), serviceFuture(-CONNECT_MINUTES))]))[0].results[0] : null;
    if (!claimed) return page(400, 'Nothing is connected yet', 'That took longer than 15 minutes, or it went on in another browser. Open the link in our email again and stay in one browser.');
    const link = await connectLinkOf(env, token);
    if (!link || link.id !== claimed.id) return connectDead(request, over);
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
    if (result.is === 'unticked') return page(200, 'Reading was not allowed', 'Nothing was connected. At Google, tick the box that lets us read your email, then continue.');
    if (result.is === 'taken') return page(200, 'This address can not be connected', CONNECT_ASK + ', and we help you.', false);
    if (result.is === 'ended') return connectDead(request, over);
    return page(200, 'Google did not answer', 'Nothing was connected. Please try again in a few minutes.');
  } catch (error) {
    console.error('Connect answer failed:', error?.name || 'Error');
    return page(503, 'Nothing is connected yet', 'Something went wrong on our side. Please try again in a few minutes.');
  }
}
