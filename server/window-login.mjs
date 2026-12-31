// Log-ins for the ApplyJet window on a computer of the team (docs/PASSWORDS.md). Many career pages let nobody apply without an account. Where an owner switched it on for a customer,
// the window signs in by itself, makes an account where there is none, and puts in the code that the page sends by email (Deepak, 31 December 2026). The passwords are in the vault
// (applydesk-vault.mjs), and this file decides which one goes out, when, and to whom. Rules:
//   - One password at a time, at the moment a page asks for it, for the role this computer has in hand and for the host of that page. The computer types it and forgets it.
//   - Only on career pages: the employer's own site, or an application system that employers rent (LOGIN_SYSTEMS). On the job sites, at Google, Microsoft and the like, a person signs in by hand.
//   - Nothing goes out while an owner has not switched it on for this very customer, nor for a form that does not stand open on this computer.
//   - A password that a site refused twice is not tried again. A person puts the right one in, and the form goes on by itself.
//   - A code or a link to confirm comes only from the Gmail that the customer connected, from a proven sender that belongs to the page, and only when it came after the page asked. It is given to
//     the window and kept nowhere.
//   - Every step stands in the activity log with its site, never the password, the code or the link. What is refused in words (409) is not written down: the window asks again and again.
// The computer, with its key (docs/APPLYJET-WINDOW.md):
//   POST /api/agent/window/roles/:matchId/login       { url, want: 'in' or 'new' } -> { host, email, password, isNew, terms } or { none: true, terms }. "new" gives the log-in that is saved, when there is
//                                                     one; else it is saved first and then given. terms: the window may accept the terms of the page when it makes the account
//   POST /api/agent/window/roles/:matchId/login/said  { url, how: 'in', 'made', 'refused', 'exists' or 'closed' } -> { again }: may the window try once more?
//   POST /api/agent/window/roles/:matchId/code        { url, since } -> { code, link } (what the email has) or { none: true }. since: the moment before the page asked
const LOGIN_OPEN_MS = 3 * 60000; // a window that is open tells of its forms at least every 20 seconds
const LOGIN_REFUSED = 2; // times
const LOGIN_CODE_BACK_MS = 30 * 60000; // no code is older than this, whatever the window says
const LOGIN_MAILS = 8; // the newest emails that are looked at for a code
const LOGIN_OFF = 'Signing in by itself is not switched on for this customer.';
const LOGIN_SHUT = 'This form is not open on this computer any more.';
const LOGIN_UNDECIDED = 'No password for new accounts is chosen for this customer. Choose one under Passwords.';
const LOGIN_NO_EMAIL = 'This customer has no job email yet, so no account can be made for them.';
const LOGIN_NO_MAILBOX = 'No Gmail is connected for this customer, so the code has to be put in by hand.';
const LOGIN_NO_PAGE = 'This page has no address that a log-in belongs to. A person signs in there.';
const LOGIN_MANY = 'Many employers share this address, and this one can not be told apart. A person signs in there.';
const LOGIN_WRONG = 'The site refused this password twice. Put the right one in.';
const LOGIN_EXISTS = 'An account exists there already. Put its password in.';
// What the window says about a log-in, as it stands in the activity log.
const LOGIN_SAID = { in: 'ApplyJet signed in on a career page', made: 'ApplyJet made an account on a career page', refused: 'ApplyJet: a career page refused the password', exists: 'ApplyJet: a career page has an account already',
  closed: 'ApplyJet: a career page went away before it said yes' };

// ---------- Where a log-in may go ----------
// The application systems, each with the domains of its pages (on) and the ones it sends its emails from besides (mail). A page there is a career page, and an account belongs to its very host, as
// acme.wd3.myworkdayjobs.com is the one of Acme. Where many employers share a host (shared), by finds the employer in the address, and the account is kept as <employer>.<first domain>, or
// as as() names it. one: a single account for all employers, and the host where to sign in. Only domains that belong to the maker of the system: a free one could be bought by a stranger.
const LOGIN_SYSTEMS = [
  // A page of myworkdaysite.com is another door to the same account.
  { on: ['myworkdayjobs.com', 'myworkdaysite.com', 'myworkday.com', 'workday.com'], shared: /(?:^|\.)myworkdaysite\.com$/, by: /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?recruiting\/([^/?]+)/i,
    as: (name, host) => name + '.' + host.replace(/myworkdaysite\.com$/, 'myworkdayjobs.com') },
  { on: ['greenhouse.io'], mail: ['greenhouse-mail.io'], one: 'my.greenhouse.io' },
  { on: ['smartrecruiters.com'], one: 'my.smartrecruiters.com' },
  { on: ['rezoomo.com'], one: 'www.rezoomo.com' },
  { on: ['successfactors.com', 'successfactors.eu', 'sapsf.com', 'sapsf.eu', 'hr.cloud.sap'], shared: /./, by: /[?&](?:company|career_company)=([^&]+)/i },
  { on: ['taleo.net'], shared: /(?:^|\.)tbe\.taleo\.net$/, by: /[?&]org=([^&]+)/i },
  { on: ['ultipro.com', 'ukg.net'], shared: /./, by: /^\/([^/?]+)\/JobBoard\b/i },
  { on: ['dayforcehcm.com', 'dayforce.com'], shared: /./, by: /^\/(?:CandidatePortal\/)?(?:[a-z]{2}-[a-z]{2}\/)?([^/?]+)/i },
  { on: ['brassring.com'], shared: /./, by: /[?&]partnerid=(\d+)/i },
  { on: ['corehr.com'], shared: /^my\.corehr\.com$/, by: /^\/pls\/([^/?]+)/i },
  { on: ['candidatemanager.net'], shared: /./, by: /[?&]mid=([^&]+)/i },
  { on: ['jobtrain.co.uk'], shared: /^(?:www\.)?jobtrain\.co\.uk$/, by: /^\/([^/?]+)/ },
  { on: ['pageuppeople.com'], shared: /./, by: /^\/(?:apply\/)?(\d+)\//i },
  { on: ['jobvite.com'], shared: /./, by: /^\/(?:careers\/)?([^/?]+)\/(?:jobs?|search|apply|positions)\b/i },
  { on: ['eightfold.ai'], shared: /^app\.eightfold\.ai$/, by: /[?&]domain=([^&]+)/i },
  { on: ['oraclecloud.com'], only: /\.fa\.(?:[a-z0-9-]+\.)*oraclecloud\.com$/, mail: ['cloud.oracle.com'] },
  { on: ['workable.com'], mail: ['workablemail.com'] },
  { on: ['csod.com', 'cornerstoneondemand.com'] },
  { on: ['personio.com', 'personio.de'] },
  ...['lever.co', 'ashbyhq.com', 'icims.com', 'avature.net', 'bamboohr.com', 'recruitee.com', 'teamtailor.com', 'phenompeople.com', 'pinpointhq.com', 'breezy.hr', 'applytojob.com', 'rippling.com', 'occupop.com', 'hirehive.com', 'tal.net',
    'eploy.net', 'networxrecruitment.com', 'tribepad.com', 'softgarden.io', 'hibob.com', 'talent-soft.com'].map((domain) => ({ on: [domain] })),
];
// Here a person signs in by hand, whoever the employer is: the big accounts that open much more than one application, and places where anybody can put up a page. With the job sites of
// job-boards.mjs and BOARD_JOB_SITES these are the hosts that never get a password from us.
const LOGIN_NEVER = [...APPLYDESK_CODE_GENERAL, 'twitter.com', 'x.com', 'okta.com', 'auth0.com', 'azurewebsites.net', 'herokuapp.com', 'netlify.app', 'vercel.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com', 'force.com', 'sharepoint.com',
  'typeform.com', 'jotform.com', 'weebly.com', 'webflow.io', 'blogspot.com', 'gradharbour.com'];
const LOGIN_JOB_SITES = ['linkedin.', 'indeed.', 'glassdoor.', 'jobsireland.', 'recruitireland.', 'jobrapido.', 'careerjet.', 'simplyhired.', 'careerbuilder.', 'welcometothejungle.', 'xing.', 'naukri.', 'cv-library.', 'cwjobs.', 'nijobs.', 'efinancialcareers.',
  'wellfound.com', 'otta.com', 'dice.com'];
// Parts of a host that say nothing about whose it is: an account of careers.acme.ie is the one of jobs.acme.ie too, and the one of ie.acme.com.
const LOGIN_PLAIN = /^(?:www|careers?|jobs?|apply|applications?|recruit(?:ment|ing)?|hiring|join|talent|candidates?|applicants?|log-?in|sign-?in|auth|accounts?|id|my|portal|work|vacancies|people|hr|global|international|emea|eu|ie|uk|gb|us|ca|au|nz|in|sg|hk|za|ae|de|at|ch|fr|be|nl|lu|es|pt|it|pl|cz|sk|hu|ro|se|no|dk|fi|jp|en|ga)$/;

const loginWithin = (host, domain) => host === domain || host.endsWith('.' + domain);
const loginSystem = (host) => LOGIN_SYSTEMS.find(({ on, only }) => on.some((domain) => loginWithin(host, domain)) && (!only || only.test(host))) || null;
function loginRead(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.port && !url.username && !url.password && /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(url.hostname) ? url : null; } catch { return null; }
}
// Who signs in on this host: null for a program, else the name of the site where only a person does.
function loginByHand(host) {
  const site = connectionSite(connectionSiteOf(host)), base = applydeskRegistrable(host) || host;
  if (site) return site.label;
  return LOGIN_NEVER.includes(base) || [...BOARD_JOB_SITES, ...LOGIN_JOB_SITES].some((name) => (name.endsWith('.') ? base.startsWith(name) : base === name || base.startsWith(name + '.'))) ? base : null;
}

// The employer in an address that many employers share, as one word of a host: "ACME Ireland" is acme-ireland.
const loginWord = (text) => String(text || '').toLowerCase().replace(/%[0-9a-f]{2}/g, '-').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');
function loginEmployer(system, url) {
  const word = loginWord(system.by.exec(url.pathname + url.search)?.[1]);
  return LOGIN_PLAIN.test(word) || word === 'candidateportal' ? '' : word;
}
// The page as it is kept, to open the site again. The rest of a link that confirms something is left out, and so is everything behind the question mark but the name of the employer.
const LOGIN_SECRET = /activat|verif|confirm|reset|token|magic|^code$|(?=[a-z]*\d)(?=\d*[a-z])[a-z0-9]{20,}|[0-9a-f]{8}-[0-9a-f]{4}-/i;
function loginPageKept(url, system) {
  const named = system?.by ? system.by.exec(url.pathname + url.search)?.[0] || '' : '', parts = url.pathname.split('/').slice(1), end = parts.findIndex((part) => LOGIN_SECRET.test(part));
  const page = url.origin + '/' + (end < 0 ? parts : parts.slice(0, end)).join('/') + (/^[?&]/.test(named) ? '?' + named.slice(1) : '');
  return page.length <= 500 ? page : null;
}
// Where the account of this page is kept: { host, page }. role: the role in hand, whose own address and employer help where the page does not name the employer. Null: nobody can tell whose it is.
function loginPlace(url, role = null) {
  const host = url.hostname, system = loginSystem(host);
  if (system?.one) return { host: system.on[0], page: loginPageKept(url, system) };
  if (!system?.shared?.test(host)) return { host, page: loginPageKept(url, system) };
  const own = role && loginRead(role.url), from = [url, own && loginSystem(own.hostname) === system ? own : null].find((one) => one && loginEmployer(system, one));
  const base = own && !loginSystem(own.hostname) && !loginByHand(own.hostname) ? applydeskRegistrable(own.hostname).split('.')[0] : applydeskCompanyKey(role?.company), name = from ? loginEmployer(system, from) : loginWord(base);
  if (!name) return null;
  return { host: system.as ? system.as(name, host) : name + '.' + system.on[0], page: from ? loginPageKept(from, system) : null };
}
// Whether a saved log-in is the one for the page of a role (apply-level.mjs, the pack of the Apply queue).
function loginFits(role, host) {
  const url = loginRead(role.url);
  return Boolean(url) && loginPlace(url, role)?.host === host;
}
// The address where a person signs in with a saved log-in, or null.
function loginOpens(row, site) {
  const system = loginSystem(row.host), at = (host) => 'https://' + host + '/';
  if (site !== 'other') return { linkedin: 'https://www.linkedin.com/login', gmail: 'https://mail.google.com/' }[site] || at('www.' + row.host);
  return row.page || (system?.one ? at(system.one) : system?.shared?.test(row.host) ? null : at(row.host));
}

// ---------- What a computer may have ----------
const loginLine = (env, agent, role, action, host, at, afterWrite = false) => trackActivity(env.DB, 'agent', { id: 'agent:' + agent.name, email: agent.holder, computer: agent.label || agent.name }, action, role.id, at,
  { candidateId: role.candidateId, details: { host }, afterWrite });
const loginAddress = (value) => (typeof value === 'string' && value.length <= 4000 ? loginRead(value) || fail(409, LOGIN_NO_PAGE) : fail(422, 'Send the address of the page as url.'));

// The role in hand and the page, once everything is in order. Else the person at the computer reads why not.
async function loginRole(env, agent, matchId, url) {
  const db = env.DB, { candidate_id: candidateId } = await windowRole(env, agent, matchId);
  const role = await stmt(db, `SELECT m.id, m.url, m.company, v.signs_in AS signsIn, v.accepts_terms AS acceptsTerms, EXISTS (SELECT 1 FROM window_forms f WHERE f.agent = ?2 AND f.match_id = m.id AND f.practice = 0
      AND f.state NOT IN ('queue', 'paused', 'stop', 'sent') AND f.seen_at > ?3) AS open FROM matches m LEFT JOIN customer_vaults v ON v.candidate_id = m.candidate_id WHERE m.id = ?1`, matchId, agent.name, windowBefore(now(), LOGIN_OPEN_MS)).first();
  if (!role.signsIn) fail(409, LOGIN_OFF);
  if (!role.open) fail(409, LOGIN_SHUT);
  await applydeskRequireEligible(db, { id: 'agent:' + agent.name, email: agent.holder }, candidateId);
  const hand = loginByHand(url.hostname);
  if (hand) fail(409, hand + ' is for a person. Sign in there by hand, with the log-in from Passwords.');
  if (!loginSystem(url.hostname) && !applydeskIsEmployer(role, url.hostname)) fail(409, 'This page is neither the employer\u2019s own site nor a known application system. A person signs in there.');
  return { ...role, candidateId };
}

// The saved log-in for a page. At an application system only the one of this very place. On the employer's own site also the one of its whole domain, or of a host that differs in plain words alone.
async function loginSaved(db, candidateId, host) {
  const rows = await all(stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE candidate_id = ? ORDER BY updated_at DESC, id', candidateId)), system = loginSystem(host), exact = rows.find((row) => row.host === host);
  if (exact || system) return exact || (system.one && rows.find((row) => loginWithin(row.host, host))) || null;
  const base = applydeskRegistrable(host), plain = (one) => loginWithin(one, base) && one.slice(0, -base.length).split('.').every((label) => !label || LOGIN_PLAIN.test(label));
  return rows.find((row) => row.host === base) || (plain(host) && rows.find((row) => plain(row.host))) || null;
}

async function loginGive(request, env, agent, matchId) {
  const db = env.DB, data = await readJson(request, 6000), url = loginAddress(data.url);
  if (data.want !== 'in' && data.want !== 'new') fail(422, 'Send want as "in" or "new".');
  const role = await loginRole(env, agent, matchId, url), keys = vaultKeys(env) || fail(409, VAULT_UNSET), place = loginPlace(url, role) || fail(409, LOGIN_MANY), terms = role.acceptsTerms === 1;
  // Somebody else can save, delete or make the same log-in at this very moment. Then what was read is not true any more, nothing is given, and it is read again.
  for (let turn = 0; turn < 3; turn++) {
    const at = now(), row = await loginSaved(db, role.candidateId, place.host);
    if (row?.status === 'needs-attention') fail(409, 'Passwords, ' + row.host + ': ' + row.attention_reason);
    // A new account whose password the site refused was not made: the window makes it (again).
    if (data.want === 'in' && (!row || (row.making && row.refused))) return json({ none: true, terms });
    let password, write, given = row;
    if (row) {
      password = await vaultDecrypt(keys, row);
      write = stmt(db, "UPDATE applydesk_portal_accounts SET page = COALESCE(?, page), making = ? WHERE id = ? AND secret_enc = ? AND status <> 'needs-attention'", place.page, row.making && data.want === 'new' ? 2 : row.making, row.id, row.secret_enc);
    } else {
      const [address, chosen] = await Promise.all([jobAddressRow(db, role.candidateId), vaultNewRow(db, role.candidateId)]);
      if (!address || address.disconnected_at) fail(409, LOGIN_NO_EMAIL);
      password = chosen?.new_password === 'own' ? vaultStrong() : await vaultDecrypt(keys, vaultNewSealed(chosen) || fail(409, LOGIN_UNDECIDED));
      given = { id: crypto.randomUUID(), host: place.host, login_email: cleanEmail(address.address), making: 1 };
      // It is saved before the site hears of it, and only while the owner's decision is still the one that was read.
      write = stmt(db, `INSERT INTO applydesk_portal_accounts (id, candidate_id, host, login_email, secret_enc, key_version, created_by, created_at, updated_by, updated_at, site, page, making)
        SELECT ?1, v.candidate_id, ?3, ?4, ?5, ?6, ?7, ?8, ?7, ?8, 'other', ?9, 1 FROM customer_vaults v WHERE v.candidate_id = ?2 AND v.version = ?10 AND v.signs_in = 1 AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = ?2)
        ON CONFLICT (candidate_id, host) DO NOTHING`, given.id, role.candidateId, place.host, given.login_email, await vaultEncrypt(keys.current, given.id, role.candidateId, place.host, password), keys.current.version, 'agent:' + agent.name, at, place.page, chosen.version);
    }
    const isNew = data.want === 'new' && given.making > 0;
    const [done] = await batch(db, [write, loginLine(env, agent, role, isNew ? 'ApplyJet was given a password for a new account' : 'ApplyJet was given a log-in for a career page', given.host, at, true)]);
    if (done.meta?.changes) return json({ host: given.host, email: given.login_email, password, isNew, terms });
  }
  return fail(409, 'This log-in is being changed at this moment. Try again.');
}

// What came of it. A site can refuse a password once by a slip of its page; twice is a wrong one.
async function loginTold(request, env, agent, matchId) {
  const db = env.DB, data = await readJson(request, 6000), url = loginAddress(data.url), { how } = data, at = now();
  if (typeof how !== 'string' || !Object.hasOwn(LOGIN_SAID, how)) fail(422, 'Send how as one of ' + Object.keys(LOGIN_SAID).join(', ') + '.');
  const { candidate_id: candidateId } = await windowRole(env, agent, matchId), role = { ...await stmt(db, 'SELECT id, url, company FROM matches WHERE id = ?', matchId).first(), candidateId };
  const place = loginPlace(url, role), row = place && await loginSaved(db, candidateId, place.host);
  if (!row) fail(409, 'No log-in is saved for this page.');
  const set = (text, ...values) => stmt(db, `UPDATE applydesk_portal_accounts SET ${text} WHERE id = ?1`, row.id, ...values);
  const mark = (why, when) => stmt(db, `UPDATE applydesk_portal_accounts SET status = 'needs-attention', attention_reason = ?2, attention_at = ?3, attention_by = ?4 WHERE id = ?1 AND status <> 'needs-attention' AND ${when}`, row.id, why, at, 'agent:' + agent.name);
  const steps = how === 'refused' ? [set('refused = refused + 1'), mark(LOGIN_WRONG, 'refused >= ' + LOGIN_REFUSED)]
    // The site knows this email already. A finished log-in is ours. So is a new one whose password went out twice and was never refused: the first time it was made, and the answer got lost.
    : how === 'exists' ? [mark(LOGIN_EXISTS, '(making = 1 OR (making = 2 AND refused > 0))'), set('making = 0')]
    : how === 'closed' ? [] : [set('used_at = ?2, made_at = CASE WHEN making > 0 THEN ?2 ELSE made_at END, making = 0, refused = 0', at)];
  const results = await batch(db, [...steps, loginLine(env, agent, role, LOGIN_SAID[how === 'in' && row.making ? 'made' : how], row.host, at), stmt(db, 'SELECT status FROM applydesk_portal_accounts WHERE id = ?', row.id)]);
  return json({ again: ['refused', 'exists', 'closed'].includes(how) && results.at(-1).results?.[0]?.status === 'connected' });
}

// ---------- The code or the link that the page sends ----------
const LOGIN_MAIL_SURE = /\bcode\b|verif|passcode|one[- ]time|\botp\b|\bpin\b|activat|(?:confirm|validate) (?:your|this|the) (?:e-?mail|account|address|registration|identity)|e-?mail (?:address )?confirm|bestätig|aktivier/i;
const LOGIN_MAIL_MAYBE = /sign(?:ing)?[- ]?(?:in|up)|log(?:ging)?[- ]?(?:in|on)\b|regist|\baccount\b|\bprofile\b|anmeld|\bkonto\b/i;
const LOGIN_MAYBE_MS = 15000; // an email that only welcomes somebody can come before the one with the code
const LOGIN_LINK_SURE = /verif|confirm|activat|validat|bestätig|aktivier|complete (?:your )?regist/i;
const LOGIN_LINK_MAYBE = /sign[- ]?in|log[- ]?in|anmeld/i;
const LOGIN_LINK_NOT = /unsubscri|abmeld|cancel|preferences|privacy|datenschutz|\bterms|reset|forgot|\bhelp\b|support|\bfaq|contact|delete|did(?:n.t| not)|not (?:you|me)\b|ignore/i;
const LOGIN_CODE_WORD = /\b(?:code(?!\s+of\b)|pin|otp|passcode|einmalpasswort)\b/gi; // not "code of conduct"
const LOGIN_CODE_OTHER = /\b(?:job|ref(?:erence)?|requisition|posting|position|vacancy|post(?:al)?|zip|promo|discount|voucher|country|dial(?:l?ing)?|area|dress|source|qr|error|eir)[\s-]*$/i; // "job code" is another one
const LOGIN_CODE_FORM = '(?<![A-Za-z0-9-])(\\d{3}[ -]\\d{3}|\\d{4,8}|\\d(?: \\d){3,7}|[A-Za-z0-9]{6,10})(?![A-Za-z0-9-])';
const LOGIN_CODE_RIGHT = new RegExp(`^(?:\\s+(?:is|lautet))?\\s*[:=]?\\s*${LOGIN_CODE_FORM}`), LOGIN_CODE_FIRST = new RegExp(`${LOGIN_CODE_FORM}["'.,:]?\\s+(?:is|ist) (?:your|the|ihr|dein)\\b[^.\\n]{0,60}\\b(?:code|pin|otp|passcode)\\b`);
const LOGIN_CODE_ALONE = new RegExp(`^${LOGIN_CODE_FORM}$`), LOGIN_CODE_NEAR = new RegExp(LOGIN_CODE_FORM, 'g');
// 4 to 8 digits, also in two groups or one by one, or 6 to 10 letters and digits mixed, also capital and small letters as no word has them. A year is none.
function loginCodeOf(text) {
  if (!text || /^(?:19|20)\d\d$/.test(text)) return null;
  if (/^[\d -]+$/.test(text)) return text.replace(/\D/g, '');
  return /\d/.test(text) || (/[a-z]/.test(text) && /[A-Z]/.test(text.slice(1)) && !/^(?:LinkedIn|YouTube|WhatsApp|TikTok|GitHub|JavaScript|PayPal|WordPress|OneDrive)$/i.test(text)) ? text : null;
}
function loginCodeIn(text) {
  const words = text.replace(/https?:\/\/\S+|\S+@\S+/g, ' ').replace(/[\u034f\u200b-\u200d\u00ad]/g, '').replace(/\u00a0/g, ' '), lines = words.split('\n').map((line) => line.trim()).filter(Boolean);
  const speaks = (part) => [...part.matchAll(LOGIN_CODE_WORD)].filter((hit) => !LOGIN_CODE_OTHER.test(part.slice(0, hit.index))).map((hit) => part.slice(hit.index + hit[0].length)), said = speaks(words);
  // "your code is 123456" or "123456 is your code"; then one on a line of its own, close to where the email speaks of a code; then one with a digit shortly after the word.
  for (const rest of said) { const code = loginCodeOf(LOGIN_CODE_RIGHT.exec(rest)?.[1]); if (code) return code; }
  const first = loginCodeOf(LOGIN_CODE_FIRST.exec(words)?.[1]);
  if (first) return first;
  for (const [at, line] of lines.entries()) { const code = loginCodeOf(LOGIN_CODE_ALONE.exec(line)?.[1]); if (code && lines.slice(Math.max(0, at - 6), at + 3).some((near) => speaks(near).length)) return code; }
  for (const rest of said) for (const [token] of rest.slice(0, 90).matchAll(LOGIN_CODE_NEAR)) if (/\d/.test(token) && loginCodeOf(token)) return loginCodeOf(token);
  return null;
}
// The link that confirms the email, else the one that signs in. Its words stand before it, on its own line or on the one above.
function loginLinkIn(text, host, allowed) {
  let best = null;
  for (const hit of text.matchAll(/https:\/\/[^\s<>"'\])]+/g)) {
    const url = loginRead(hit[0].replace(/[.,;:!?]+$/, '')), end = hit.index + hit[0].length;
    if (!url || url.href.length > 2000 || !allowed(url.hostname)) continue;
    const line = text.slice(Math.max(0, hit.index - 400), hit.index).split('\n').map((part) => part.trim()).filter(Boolean).at(-1)?.replace(/https?:\/\/\S+/g, ' ').slice(-100) || '', behind = text.slice(end, end + 80).split('\n')[0];
    const sure = LOGIN_LINK_SURE.test(url.pathname + url.search);
    if (LOGIN_LINK_NOT.test(url.pathname) || (!sure && LOGIN_LINK_NOT.test(line))) continue;
    const worth = (sure || LOGIN_LINK_SURE.test(line + ' ' + behind) ? 4 : LOGIN_LINK_MAYBE.test(line + ' ' + url.pathname) ? 2 : 0) + (url.hostname === host ? 1 : 0);
    if (worth > 1 && worth > (best?.worth || 0)) best = { worth, link: url.href };
  }
  return best?.link || null;
}

// The newest email that can have it: { code, link }, or null. Of the others only the headers and the first words are read, and of this one nothing is kept.
async function loginMail(env, role, url, since, account) {
  const host = url.hostname, system = loginSystem(host), domains = (one) => [...one.on, ...(one.mail || [])], portal = applydeskCodePortal(role.url);
  // Who may send it: the page's own system or site, and the employer. The employer's own site can have any application system behind it.
  const from = [...(system ? domains(system) : [applydeskRegistrable(host), ...LOGIN_SYSTEMS.flatMap(domains)]), ...(portal ? [portal] : [])];
  const trusted = (domain) => !loginByHand(domain) && (from.some((one) => loginWithin(domain, one)) || applydeskIsEmployer(role, domain));
  const allowed = (one) => !loginByHand(one) && (one === host || (system ? system.on.some((domain) => loginWithin(one, domain)) : loginWithin(one, applydeskRegistrable(host)) || Boolean(loginSystem(one))));
  // Several forms of this customer can wait for their codes at once. An email that names the employer of another one, and not ours, is not for us.
  const others = (await all(stmt(env.DB, `SELECT DISTINCT m.company FROM window_forms f JOIN matches m ON m.id = f.match_id WHERE f.candidate_id = ? AND f.match_id <> ? AND f.practice = 0 AND f.state NOT IN ('queue', 'paused', 'stop', 'sent') AND f.seen_at > ?`,
    role.candidateId, role.id, windowBefore(now(), LOGIN_OPEN_MS)))).map(applydeskCompanySlug).filter((name) => name.length > 3), ours = applydeskCompanySlug(role);
  const mails = (await applydeskProvenMails(env, role.candidateId, account, { query: '', most: LOGIN_MAILS, since, trusted })).map(({ message, millis }) => {
    const words = jobHeader(message, 'Subject') + '\n' + mailUnescaped(String(message.snippet || '')), plain = (jobHeader(message, 'From') + words).toLowerCase().replace(/[^a-z0-9]/g, '');
    return { id: message.id, millis, words, sure: LOGIN_MAIL_SURE.test(words), named: ours.length > 3 && plain.includes(ours), other: others.some((name) => name !== ours && plain.includes(name)) };
  }).filter((mail) => (mail.sure || (LOGIN_MAIL_MAYBE.test(mail.words) && mail.millis < Date.now() - LOGIN_MAYBE_MS)) && (mail.named || !mail.other));
  const [mail] = mails.sort((a, b) => b.sure - a.sure || b.named - a.named || b.millis - a.millis);
  if (!mail) return null;
  const message = await applydeskWholeMail(env, role.candidateId, account, mail.id, false), { body } = mailOpen(message, { links: true, page: true });
  const code = loginCodeIn(mail.words + '\n\n' + body), link = loginLinkIn(body, host, allowed);
  return code || link ? { ...(code ? { code } : {}), ...(link ? { link } : {}) } : null;
}

async function loginCode(request, env, agent, matchId) {
  const data = await readJson(request, 6000), url = loginAddress(data.url), at = Date.now(), asked = typeof data.since === 'string' ? Date.parse(data.since) : NaN;
  if (!Number.isFinite(asked)) fail(422, 'Send since as a time.');
  const role = await loginRole(env, agent, matchId, url);
  // A computer whose clock runs ahead names a moment that has not come: then the last minute and a half counts, which is as long as the window asks.
  const since = asked > at ? at - 90000 : Math.max(asked, at - LOGIN_CODE_BACK_MS);
  let found = null, account = null;
  try { account = await jobMailboxAccess(env, role.candidateId); if (account) found = await loginMail(env, role, url, since, account); }
  catch (error) {
    console.error('ApplyJet could not read a mailbox for a code:', error?.name || 'Error');
    fail(502, 'The mailbox could not be read. Try again in a minute.');
  }
  if (!account) fail(409, LOGIN_NO_MAILBOX);
  if (!found) return json({ none: true });
  // Written down first: when that fails, nothing is given.
  await batch(env.DB, [loginLine(env, agent, role, found.code ? 'ApplyJet used an emailed code' : 'ApplyJet used an emailed link', url.hostname, now())]);
  return json(found);
}

// After the other addresses of the window (windowAgentRoute), which has asked for the key of a teammate's computer.
async function windowLoginRoute(request, env, url, agent) {
  const [, role, what] = url.pathname.match(/^\/api\/agent\/window\/roles\/([^/]+)\/(login|login\/said|code)$/) || [];
  if (!role) return null;
  if (request.method !== 'POST') fail(405, 'Use POST for log-ins and codes.');
  return { login: loginGive, 'login/said': loginTold, code: loginCode }[what](request, env, agent, decodePath(role));
}
