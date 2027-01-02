function decodePath(segment) {
  let decoded;
  try { decoded = decodeURIComponent(segment); } catch { fail(404, 'This page was not found.'); }
  if (!decoded || decoded.length > 200) fail(404, 'This page was not found.');
  return decoded;
}

async function candidateRoute(request, env, url, user) {
  const { DB } = env;
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/account' && method === 'POST') {
    const at = now();
    await batch(DB, [trackActivity(DB, 'customer', user, 'Account opened', user.id, at, { candidateId: user.id, newCandidate: user.id }),
      ensureCandidate(DB, user), serviceWelcome(DB, user), ...accountUsed(DB, user, at)]);
    return json({ registered: true });
  }
  const dashboardResponse = await customerDashboardRoute(request, env, url, user);
  if (dashboardResponse) return dashboardResponse;
  if (pathname === '/api/application-service' || pathname.startsWith('/api/application-service/')) return servicePrivateRoute(request, env, url, user);
  const serviceResponse = await customerServicesRoute(request, env, url, user);
  if (serviceResponse) return serviceResponse;
  const reportsResponse = await customerReportsRoute(request, env, url, user);
  if (reportsResponse) return reportsResponse;
  if (pathname === '/api/cv' && method === 'POST') {
    const response = await saveCv(request, env, user);
    await detailsAfterCv(env, user, url.origin);
    return response;
  }
  const cv = pathname.match(/^\/api\/cv\/([^/]+)$/);
  if (cv && method === 'GET') return downloadCv(env, user.id, decodePath(cv[1]));
  if (cv && method === 'DELETE') return deleteCv(env, user.id, decodePath(cv[1]));
  if (pathname === '/api/support') {
    if (method === 'POST') return saveSupport(request, DB, user, env);
    if (method === 'GET') return candidateSupportPage(DB, user.id, url.searchParams);
  }
  const supportReplies = pathname.match(/^\/api\/support\/([^/]+)\/replies$/);
  if (supportReplies && method === 'GET') return candidateSupportReplies(DB, user.id, decodePath(supportReplies[1]), url.searchParams);
  fail(404, 'This page was not found.');
}

// The five-minute run: the automations. In two quiet hours of the night every second run has room for accounts that leave (accountsTurn, accounts.mjs), in place of its own work.
async function fiveMinutes(env, time) {
  let leave = null;
  try { leave = await accountsTurn(env, time); } catch (error) { console.error('Accounts that leave not looked at:', opsErrorWords(error)); }
  return leave ? opsJob(env, 'accounts', ...leave) : opsJob(env, 'automations', () => automationTick(env), { recordOk: false, detail: false, label: 'Automation tick' });
}

// What Operations asks when it opens. These only read, and each asked for its lists one call each, although it needed them at the same
// time: the database gets them as one batch (gatherReads, job-updates.mjs), one trip instead of four to eleven.
const READ_TOGETHER = new Set(['contact', 'tasks', 'apply-queue', 'progress', 'alerts', 'application-service', 'whatsapp'].map((name) => '/api/staff/' + name));

// An address of Operations, for a person of the team: with their own log-in (api), or in the app on their computer (app-person.mjs).
async function staffAnswer(request, env, url, user) {
  const { pathname } = url;
  // The role is read on every request; each route needs one permission from roleCan (see staff.mjs).
  const role = await operationsRole(env, user);
  if (!role) fail(403, 'Staff access is required.');
  const need = staffNeed(pathname, request.method);
  if (!roleCan(role).includes(need)) {
    fail(403, ['team', 'delete', 'service-control', 'settings', 'export', 'knowledge-publish'].includes(need) ? 'Primary owner access is required.' : 'Your team role does not include this.');
  }
  // With 'apply' alone (the access "Applications") a role must be this person's to work on (apply-level.mjs).
  if (need === 'apply' && applyOnly(roleCan(role))) await applyGate(env, url, user);
  const answering = request.method === 'GET' && READ_TOGETHER.has(pathname) ? { ...env, DB: gatherReads(env.DB) } : env;
  const response = pathname === '/api/staff/application-service' && request.method === 'GET' ? await serviceOperations(answering, user, role)
    : pathname === '/api/staff/application-service/deletion' ? await serviceApproveDeletion(request, env, user)
      : pathname === '/api/staff/application-service/integrations' ? await jobToggle(request, env, user)
        : await staffRoute(request, answering, url, user);
  await trackRequest(env, 'staff', user, request, pathname, response);
  return teamAnswer(response, pathname);
}

async function api(request, env, url) {
  const { pathname } = url;
  await securityRateLimit(request, env, pathname);
  if (pathname === SECURITY_REPORT_PATH) return securityReport(request);
  // Meta's Cloud API posts WhatsApp messages here, signed with WHATSAPP_APP_SECRET (whatsapp.mjs); it sends no Origin.
  if (pathname === '/api/whatsapp/webhook') return whatsappWebhook(request, env, url);
  // Telegram posts here what the team writes to the bot for alerts, with a word that only it knows (telegram.mjs).
  if (pathname === '/api/telegram/webhook') return telegramWebhook(request, env);
  if (!['GET', 'HEAD'].includes(request.method)) checkOrigin(request);
  if (pathname === '/api/site-info' && request.method === 'GET') return json(await publicSiteInfo(env));
  // Which GitHub commit this copy of the site was built from (server/build.mjs writes SITE_BUILD; docs/RELEASE.md),
  // and the hash of its code-owned customer facts (facts.mjs).
  if (pathname === '/api/version' && request.method === 'GET') {
    return json({ ...(typeof SITE_BUILD === 'object' ? SITE_BUILD : { commit: null, dirty: null }), facts: await factsHash() });
  }
  if (['/api/booking-mail/claim','/api/booking-mail/sent','/api/booking-mail/pilot-claim','/api/booking-mail/pilot-sent'].includes(pathname)) return bookingMailRoute(request,env,url);
  // The company Gmail bridge (docs/crm-bridge.gs) signs each call with GRADHARBOUR_BRIDGE_KEY.
  if (pathname.startsWith('/api/bridge/')) return crmBridgeRoute(request, env, url);
  // A scraper or other GradHarbour tool sends prospects to Contacts with GRADHARBOUR_FEED_KEY (crm-records.mjs).
  if (pathname.startsWith('/api/feed/')) return recFeedRoute(request, env, url);
  // Website forms: each accepted submission gets an activity row (no form content is copied into the log).
  const visitor = async (pending) => {
    const response = await pending;
    await trackRequest(env, 'visitor', { ...ACTIVITY_VISITOR }, request, pathname, response);
    return response;
  };
  if (pathname === '/api/signup') return visitor(earlyAccess(request, env));
  if (pathname === '/api/contact' || pathname === '/api/book') return visitor(publicContact(request, env, pathname === '/api/book'));
  if (pathname === '/api/fit-check') return visitor(saveFunnelLead(request, env));
  if (pathname === '/api/cv-check-lead') return visitor(saveCvCheckLead(request, env));
  if (pathname === '/api/funnel-event') return recordFunnelEvent(request, env);
  if (pathname === '/api/intro-call/slots') return introCallSlots(request, env);
  // The guest's private link to move or cancel a booked call (crm-booking.mjs).
  if (pathname === '/api/intro-call/manage') return request.method === 'GET' ? crmManageRoute(request, env, url) : visitor(crmManageRoute(request, env, url));
  if (pathname === '/api/intro-call') return visitor(bookIntroCall(request, env));
  // The unsubscribe link of a marketing email (customer-mail.mjs): no log-in, the signed link is the key.
  if (pathname === '/api/unsubscribe') return mailUnsubscribe(request, env, url);
  // The link that confirms a customer's personal address, or takes it off (job-inbox.mjs): no log-in, the link is the key.
  if (pathname === '/api/personal-email') return personalEmailLink(request, env, url);
  // What Google answers to the button behind a link in our email (connect-link.mjs): the customer does not have to be logged in.
  if (connectIsState(url)) return connectCallback(request, env, url);
  // The helper inside a job mailbox (mailbox-helper.mjs): its own key for that one mailbox.
  if (pathname.startsWith('/api/mailbox/')) return mailboxHelperRoute(request, env, url);
  // The one-time collect-login form (applydesk-connections.mjs): no sign-in; the link's token is the only key.
  if (pathname === '/api/collect-login' || pathname === '/api/collect-login/check') return collectLoginRoute(request, env, url);
  if (pathname === '/api/background/health') return pilotHealthRoute(request,env);
  // Public health for an outside uptime monitor: states only, no data (ops-alerts.mjs, docs/OPERATIONS.md).
  if (pathname === '/api/health') return opsHealthRoute(request, env);
  if (pathname === '/api/background/application-service') return serviceTick(request, env, url);
  // ApplyJet agents sign each call with their own key and never use a person's session (agents.mjs).
  if (pathname.startsWith('/api/agent/')) return agentRoute(request, env, url);
  // The computer's side of a live look (live-line.mjs): no log-in, the number of the look is the key.
  if (pathname === '/api/live-line') return liveLineOpen(request, env, 'computer');
  const user = seeAs(request, await canonicalUser(env, await accountUser(request, env, url)));
  if (pathname === '/api/session') {
    if (request.method !== 'GET') fail(405, 'Use GET to check your session.');
    if (!user) return json({ user: null });
    if (!usesDirectAccountSignIn(env)) await trackSignIn(env, user, 'platform', 'Signed in', request);
    const role = await operationsRole(env, user);
    return json({ user: { ...user, role, can: roleCan(role), isStaff: Boolean(role), ...(isCompanyEmail(env, user.email) ? { isCompany: true } : {}), canManageAccount: !isRetiredOperator(env, user.email), ...(seenAs.has(user) ? { seeing: role } : role ? { menu: await workMenuOf(env, user), animals: await teamAnimals(env, user) } : {}) } });
  }
  if (!user) {
    const place = mailLinkPlace(request, pathname);
    if (place) return privateRedirect('/dashboard' + place);
    fail(401, 'Log in to continue.');
  }

  if (pathname.startsWith('/api/staff/')) return staffAnswer(request, env, url, user);
  // Our own mailbox has no dashboard, and opening one would make it a customer (facts.mjs).
  if (isCompanyEmail(env, user.email)) fail(403, 'This is the GradHarbour company mailbox, not a customer account.');
  const managesExistingData = (request.method === 'DELETE' && /^\/api\/cv\/[^/]+$/.test(pathname))
    || (request.method === 'POST' && /^\/api\/(?:me\/(?:applications|applydesk)\/stop|matches\/[^/]+\/decision)$/.test(pathname));
  if (isRetiredOperator(env, user.email) && !managesExistingData && !['GET', 'HEAD'].includes(request.method)) {
    fail(403, 'Contact GradHarbour for help with this account.');
  }
  const response = await liveCustomerRoute(request, env, url, user) || await candidateRoute(request, env, url, user);
  await trackRequest(env, 'customer', user, request, pathname, response, user.id);
  return outsideAnswer(response);
}

// Our emails link straight to a report, a CV and an application's papers. A browser that opens one while logged out goes to the log-in,
// and then to the part of the dashboard, or the application, that has it. A script still gets 401.
const MAIL_LINKS = [[/^\/api\/report\//, '#reports'], [/^\/api\/cv\//, '#cv'], [/^\/api\/application-service\/([^/]+)\/[^/]+$/, (id) => customerRolePlace(decodePath(id))]];
function mailLinkPlace(request, pathname) {
  if (request.method !== 'GET' || !/\btext\/html\b/.test(request.headers.get('Accept') || '')) return null;
  for (const [path, place] of MAIL_LINKS) {
    const found = path.exec(pathname);
    if (found) return typeof place === 'string' ? place : place(found[1]);
  }
  return null;
}

function privateRedirect(location) {
  return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
}

function noAccessPage() {
  return new Response('<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' + PAGE_FADE + '<meta name="robots" content="noindex"><title>No access | GradHarbour</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><script src="/theme.js"></script><link rel="stylesheet" href="/hirebridge.css"><link rel="stylesheet" href="/site-v3.css"></head>'
    + '<body class="gh-public gh-v3"><main id="main" class="section shell v3-404"><div class="v3-card v3-404-card"><h1>No access</h1><p>This page is for the GradHarbour team.</p>'
    + '<div class="actions"><a class="button primary" href="/dashboard">Go to my dashboard</a><a class="gh-text-link" href="/">Back to website</a></div></div></main></body></html>',
  { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' } });
}

// iPhone Safari plays a video only when the server answers byte-range requests ("Range: bytes=0-1") with just those
// bytes (206). One range is supported: "start-end", "start-" or "-last". Anything else, or an If-Range that no longer
// matches the file, gets the whole file, as HTTP allows.
// A year for an address that names the file's hash (or a vendored file with its version in the name), a day for pictures
// and video, and revalidate-every-time for the rest, so a release shows at once.
function assetCacheControl(path, entry, version) {
  if (entry.team) return version === entry.hash ? 'private, max-age=31536000, immutable' : 'private, no-cache';
  if (version === entry.hash || /-\d+\.\d+\.\d+\.m?js$/.test(path)) return 'public, max-age=31536000, immutable';
  if (entry.type.startsWith('image/') || entry.type === 'video/mp4') return 'public, max-age=86400';
  return 'no-cache';
}

// The scripts and styles of the team's page show how we work (Deepak, 23 Dec 2026: "its our secret automation"). The build marks
// them (build.mjs, teamFiles). For a visitor or a customer they do not exist: the same answer as for a file that is not there.
async function teamFile(request, env, url, entry) {
  if (!entry?.team) return true;
  const user = await accountUser(request, env, url);
  return Boolean(user && await operationsRole(env, user));
}

function etagMatches(request, etag) {
  const wanted = request.headers.get('If-None-Match');
  return Boolean(wanted && etag) && wanted.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag);
}

function requestedRange(request, etag) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range')?.trim() || '');
  if (!match || match[1] + match[2] === '') return null;
  if (match[1] !== '' && match[2] !== '' && Number(match[2]) < Number(match[1])) return null;
  const ifRange = request.headers.get('If-Range');
  if (ifRange && ifRange !== etag) return null;
  return { start: match[1], end: match[2] };
}

function rangeResponse(bytes, range, headers) {
  const size = bytes.length;
  const start = range.start === '' ? Math.max(0, size - Number(range.end)) : Number(range.start);
  const end = range.start === '' || range.end === '' ? size - 1 : Math.min(Number(range.end), size - 1);
  if (start >= size || (range.start === '' && Number(range.end) === 0)) {
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  }
  return new Response(bytes.subarray(start, end + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}` } });
}

// The address the site had before gradharbour.com: a ChatGPT Sites project in Akshay's account, with its own database.
// GitHub does not publish there. Once that project is published with this code (docs/RELEASE.md, "The old address"),
// every page on it moves to https://gradharbour.com with the same path and query, and its forms and /api/ calls get 410
// Gone with the new address, so nothing new is saved in the old database. The pilot site keeps its own address.
const SITE_OLD_HOSTS = ['hirebridge-ireland.akshaykumardbs1.chatgpt.site'];
const SITE_HOME = 'https://gradharbour.com';

function siteOldAddress(request, url) {
  if (!SITE_OLD_HOSTS.includes(url.hostname)) return null;
  if ((request.method === 'GET' || request.method === 'HEAD') && !url.pathname.startsWith('/api/')) {
    return new Response(null, { status: 301, headers: { Location: SITE_HOME + url.pathname + url.search, 'Cache-Control': 'public, max-age=3600' } });
  }
  return Response.json({ error: 'GradHarbour has moved to ' + SITE_HOME + '. Please use that address.', movedTo: SITE_HOME },
    { status: 410, headers: { 'Cache-Control': 'no-store' } });
}

// The site's own address is GRADHARBOUR_ACCOUNT_ORIGIN, for example https://gradharbour.com. A page or file opened on
// www.<that domain> or on a workers.dev address gets a permanent redirect there, with the same path and query.
// /api/ calls and other methods are answered where they arrive, so scripts and agents that still use the old address
// keep working until they are switched over. The redirect is cached for an hour only, so it can be changed later.
function siteAddressRedirect(request, env, url) {
  const old = siteOldAddress(request, url);
  if (old) return old;
  let home;
  try { home = new URL(env.GRADHARBOUR_ACCOUNT_ORIGIN || ''); } catch { return null; }
  if (home.protocol !== 'https:' || home.origin !== env.GRADHARBOUR_ACCOUNT_ORIGIN || url.hostname === home.hostname) return null;
  if (url.hostname !== 'www.' + home.hostname && !url.hostname.endsWith('.workers.dev')) return null;
  if ((request.method !== 'GET' && request.method !== 'HEAD') || url.pathname.startsWith('/api/')) return null;
  return new Response(null, { status: 301, headers: { Location: home.origin + url.pathname + url.search, 'Cache-Control': 'public, max-age=3600' } });
}

export function createWorker(assets) {
  computerFiles = assets; // the program for the team's computers is one of them (computers.mjs)
  const site = {
    async answer(request, env, url) {
      const bad = securityBadAddress(request, url);
      if (bad) return bad;
      const insecure = securityHttpsRedirect(request, env, url);
      if (insecure) return insecure;
      const moved = siteAddressRedirect(request, env, url);
      if (moved) return moved;
      if (url.pathname === SECURITY_TXT_PATH || url.pathname === '/security.txt') return securitySecurityTxt(request, env, url);
      const gate=await stageAccess(request,env,url);
      if (gate) return gate;
      if ([ACCOUNT_SIGN_IN,ACCOUNT_CALLBACK,ACCOUNT_SIGN_OUT,...ACCOUNT_EMAIL_ROUTES].includes(url.pathname)) {
        try {
          await securityRateLimit(request,env,url.pathname);
          return await accountAuthRoute(request,env,url);
        }
        catch (error) {
          if (error instanceof ApiError) return accountSignInIssue(error.message,error.status);
          return accountSignInIssue('GradHarbour log-in is temporarily unavailable. Try again in a moment.');
        }
      }
      if (url.pathname.startsWith('/api/')) {
        try {
          return await api(request, env, url);
        } catch (error) {
          const booking = url.pathname === '/api/book';
          const nativeContact = (url.pathname === '/api/contact' || booking) && isNativeContactPost(request);
          if (error instanceof ApiError) {
            return nativeContact ? contactFormPage(env, error.status, error.message, booking) : json({ error: error.message }, error.status);
          }
          // Request id, method, route and code location only: no message or request data (ops-alerts.mjs).
          const requestId = await opsLogError(env, request, url, error);
          const message = 'The service is temporarily unavailable. Please try again.';
          const failed = nativeContact ? await contactFormPage(env, 503, message, booking) : json({ error: message }, 503);
          failed.headers.set('X-Request-Id', requestId);
          return failed;
        }
      }
      // The link under an HR email (outreach-read.mjs): its button is a POST, and nothing in the page needs a script.
      if (url.pathname.startsWith('/w/')) return await outreachLinkPage(request, env, url);
      // The link that connects a customer's Gmail (connect-link.mjs).
      if (url.pathname.startsWith(CONNECT_PATH)) return await connectLinkPage(request, env, url);
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
      // The one-time collect-login page (applydesk-connections.mjs): never stored, never indexed, and no address is sent on as a referrer.
      if (url.pathname === '/collect-login.html') return new Response(null, { status: 308, headers: { Location: '/collect-login', 'Cache-Control': 'no-store' } });
      if (url.pathname === '/collect-login' && assets.has('/collect-login.html')) {
        const page = assets.get('/collect-login.html');
        return new Response(request.method === 'HEAD' ? null : page.content, { headers: { 'Content-Type': page.type, 'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' } });
      }
      const publicPage = url.pathname.match(/^\/(contact|about|services|book|fit-check|book-call|faq|dashboard-tour|data-privacy|privacy|terms|refunds|sample-weekly-report)(\/|\.html)?$/);
      if (publicPage?.[2]) {
        url.pathname = '/' + publicPage[1];
        return Response.redirect(url, 308);
      }
      // The signed-in pages live at /dashboard and /staff. Their .html and trailing-slash addresses, and the old
      // /sample-dashboard.html, move there with the query kept (the browser keeps any #section).
      // The team's other page is the ApplyJet app at /staff/app (staff-app.html, docs/APPLYJET-APP.md).
      const signedInPage = url.pathname === '/sample-dashboard.html' ? [url.pathname, 'dashboard', '.html'] : url.pathname === '/staff-app.html' ? [url.pathname, 'staff/app', '.html'] : url.pathname.match(/^\/(dashboard|staff\/app|staff)(\/|\.html)?$/);
      if (signedInPage?.[2]) {
        url.pathname = '/' + signedInPage[1];
        // Never stored, so a rollback can not meet a cached redirect and loop.
        return new Response(null, { status: 308, headers: { Location: url.href, 'Cache-Control': 'private, no-store' } });
      }
      if (url.pathname === '/login.html') return Response.redirect(new URL('/login' + url.search, url), 308);
      // Signed-in pages: no session means no dashboard markup at all, only a redirect to the log-in page.
      const dashboard = Boolean(signedInPage);
      const signedIn = dashboard || url.pathname === '/login' ? await accountUser(request, env, url) : null;
      const forTeam = dashboard && url.pathname.startsWith('/staff');
      if (dashboard && !signedIn) return privateRedirect(forTeam ? '/login?area=' + (url.pathname === '/staff/app' ? 'app' : 'staff') : '/login');
      if (forTeam && !await operationsRole(env, signedIn)) return noAccessPage();
      // /dashboard?customer=<id> is the team's read-only look at one customer's dashboard (customer-view.mjs): anyone who may
      // not look goes to their own dashboard.
      if (url.pathname === '/dashboard' && url.searchParams.has('customer') && !roleCan(await operationsRole(env, signedIn)).includes('audit')) return privateRedirect('/dashboard');
      if (url.pathname === '/login' && signedIn) return privateRedirect(ACCOUNT_DESTINATIONS[accountTeamArea(url) || 'customer']);
      const path = url.pathname === '/' ? '/index.html' : url.pathname === '/login' ? '/login.html' : url.pathname === '/staff/app' ? '/staff-app.html' : publicPage || dashboard ? url.pathname + '.html' : url.pathname;
      const enquiryPage = path === '/contact.html' || path === '/book.html';
      const headers = {
        'Cache-Control': dashboard || path === '/login.html' || env.GRADHARBOUR_STAGE_ACCESS_REQUIRED==='true' ? 'private, no-store' : enquiryPage ? 'no-store' : 'no-cache',
        ...(env.GRADHARBOUR_STAGE_ACCESS_REQUIRED==='true' ? {'X-Robots-Tag':'noindex, nofollow'} : {}),
        // nosniff, the referrer policy and the other security headers are added to every answer by securityHeaders.
      };
      let found = assets.has(path) && path !== '/404.html' && await teamFile(request, env, url, assets.get(path));
      // Browser caching (server/build.mjs names files /file?v=<hash>): a hashed address is kept a year, other files are
      // revalidated (stylesheets, scripts) or kept a day (pictures, video); the hash is the ETag, so revalidating is a 304.
      const entry = found ? assets.get(path) : null;
      if (entry?.hash && env.GRADHARBOUR_STAGE_ACCESS_REQUIRED !== 'true' && (entry.type !== 'text/html; charset=utf-8' || headers['Cache-Control'] === 'no-cache')) {
        if (entry.type !== 'text/html; charset=utf-8') headers['Cache-Control'] = assetCacheControl(path, entry, url.searchParams.get('v'));
        if (!entry.external) headers.ETag = `"${entry.hash}"`;
        if (!entry.external && etagMatches(request, headers.ETag)) return new Response(null, { status: 304, headers });
      }
      // A split build (server/build.mjs --external-assets) keeps big files in the host's file store: the ASSETS binding on
      // Cloudflare. Only files listed in this build are read from it, and they get the same headers as the files inside.
      if (found && assets.get(path).external) {
        const stored = await env.ASSETS?.fetch(new Request(new URL(path, url), { method: request.method, headers: request.headers }));
        if (stored && [200, 206, 304].includes(stored.status)) {
          const storedHeaders = { 'Content-Type': assets.get(path).type, 'Accept-Ranges': 'bytes', ...headers };
          // Cloudflare's file store answers a byte-range request with the whole file, so the worker cuts out the part.
          const etag = stored.headers.get('ETag');
          const range = stored.status === 200 && request.method === 'GET' && requestedRange(request, etag);
          if (range) return rangeResponse(new Uint8Array(await stored.arrayBuffer()), range, etag ? { ...storedHeaders, ETag: etag } : storedHeaders);
          const response = new Response(request.method === 'HEAD' || stored.status === 304 ? null : stored.body, stored);
          for (const [name, value] of Object.entries(storedHeaders)) response.headers.set(name, value);
          return response;
        }
        found = false;
      }
      const asset = assets.get(found ? path : '/404.html');
      let body = asset.content;
      const fileHeaders = { 'Content-Type': asset.type, ...(asset.binary ? { 'Accept-Ranges': 'bytes' } : {}), ...headers };
      if (asset.binary && request.method === 'GET') {
        body = Uint8Array.from(atob(asset.content), (character) => character.charCodeAt(0));
        const range = requestedRange(request, headers.ETag);
        if (range) return rangeResponse(body, range, fileHeaders);
      } else if (enquiryPage && request.method === 'GET') {
        body = await crmStampForm(env, renderPublicEnquiryPage(body, url.searchParams.get('service')));
      } else if (path === '/login.html' && found) {
        body = accountLoginPage(body, env, url);
      }
      return new Response(request.method === 'HEAD' ? null : body, { status: found ? 200 : 404, headers: fileHeaders });
    },
  };
  return {
    // Every answer, redirects and errors included, leaves through securityHeaders (security.mjs).
    async fetch(request, env, ctx) {
      if (ctx) WA_CONTEXT.set(request, ctx);
      let response;
      try {
        response = await site.answer(request, env, new URL(request.url));
      } catch (error) {
        const url = new URL(request.url);
        const requestId = await opsLogError(env, request, url, error);
        response = securityText(500, 'GradHarbour is temporarily unavailable. Please try again.');
        response.headers.set('X-Request-Id', requestId);
      }
      if (response.webSocket) return response; // an open line (live-line.mjs) has no page and no headers
      const url = new URL(request.url), secured = securityHeaders(response, url);
      // Every answer names the release it comes from. A page that is open longer than a release goes over to the new one by itself (dist/newer.js).
      if (url.pathname.startsWith('/api/') && typeof SITE_BUILD === 'object' && SITE_BUILD.commit) secured.headers.set('X-Site-Build', SITE_BUILD.commit.slice(0, 12));
      return secured;
    },
    // Mail to support@gradharbour.com from Cloudflare Email Routing (support-inbox.mjs). Never throws back to the router.
    // When it fails (the database is down), the mail is not lost (QA 17 Dec 2026): it goes to the owner as it came, and with
    // no owner, or a forward that fails too, it is refused, so the sender's mail server reports it to the sender.
    // Mail to a job mailbox's own address, jobs+...@ (job-inbox.mjs), belongs to one customer: when it fails it is refused and never forwarded to anybody.
    async email(message, env, ctx) {
      try {
        if (await jobInboxMail(message, env)) return;
      } catch (error) {
        console.error('Job mailbox mail failed:', error?.name || 'Error');
        try { message.setReject('GradHarbour could not take this email just now. Please send it again later.'); } catch { /* nothing more to do */ }
        return;
      }
      try {
        await supportInbound(message, env);
      } catch (error) {
        console.error('Support mail failed:', error?.name || 'Error');
        const owner = ownerEmails(env)[0];
        try {
          if (!owner) throw new Error('No owner email');
          await message.forward(owner);
        } catch (forward) {
          console.error('Support mail kept by refusing it:', forward?.name || 'Error');
          try { message.setReject('GradHarbour could not take this email just now. Please send it again later.'); } catch { /* nothing more to do */ }
        }
      }
    },
    // Cron triggers (wrangler.jsonc), each running only its own jobs: every 5 minutes the automations tick
    // (automations.mjs), or in its quiet hours an account that leaves (fiveMinutes); 07:00 UTC daily the service emails (service-access.mjs); 08:00 UTC daily the cleanup of old
    // website records (public.mjs) and, on Mondays, the weekly updates (customer-links.mjs); at 15 minutes past every hour
    // the self-check, and at 03:15 UTC first the backup, retention limits and deletion reminders (opsHourly, ops-alerts.mjs).
    // opsJob records each run (the automations tick only when it fails), so a failed or missing run becomes an alert.
    async scheduled(controller, env, ctx) {
      if (controller?.cron === '*/5 * * * *') {
        ctx.waitUntil(Promise.all([fiveMinutes(env, controller.scheduledTime),
          opsJob(env, 'studio', () => studioTick(env), { recordOk: false, detail: false, label: 'Scrape Studio tick' })]));
        return;
      }
      if (controller?.cron === OPS_CRON) {
        ctx.waitUntil(opsHourly(env, controller.scheduledTime));
        return;
      }
      if (controller?.cron === '0 7 * * *') {
        ctx.waitUntil(opsJob(env, 'service-emails', () => accessScheduled(env), { detail: false, label: 'Service email run' }));
        return;
      }
      if (controller?.cron !== '0 8 * * *') return;
      ctx.waitUntil(opsJob(env, 'cleanup', () => publicCleanup(env), { label: 'Daily cleanup' }));
      if (new Date(controller.scheduledTime).getUTCDay() !== 1) return;
      ctx.waitUntil(opsJob(env, 'weekly', () => customerScheduled(env), { detail: false, label: 'Weekly run' }));
    },
  };
}
