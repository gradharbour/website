// Security for every request and answer (docs/SECURITY.md lists each protection and the owner's Cloudflare settings).
// Values follow the OWASP Secure Headers Project, the OWASP Content Security Policy cheat sheet and OWASP ASVS 5.0.
// - Bad addresses are refused before any route runs: hidden control characters, encoded slashes, double encoding and
//   addresses longer than 4,096 characters. Plain http:// on the site's own domain moves to https://.
// - Pages get a strict Content-Security-Policy: scripts, styles, images and connections only from this site, no inline
//   scripts or style attributes, the one page-fade <style> line allowed by its hash, Trusted Types for the page's HTML
//   and script sinks, and no framing. Browsers report blocked content to /api/csp-report, which only logs it.
// - Every answer gets nosniff, a same-origin referrer, a deny-by-default Permissions-Policy and cross-origin isolation
//   headers. A header that an answer already sets (the CV download, the pilot access page, sign-in redirects) is kept.
// - Sign-in, the public forms and the API have edge rate limits per client network (the ratelimits in wrangler.jsonc).

// sha256 of the page-fade line inside <style> (PAGE_FADE in common.mjs). server/check-security.mjs checks that every
// inline <style> in dist/*.html and in pages built by the worker matches this list.
const SECURITY_STYLE_HASHES = ["'sha256-1iO180xHVw21Wyg4ubt+HN40EYO1MbwlNpn3UxHVIEM='"];
const SECURITY_REPORT_PATH = '/api/csp-report';
const SECURITY_TXT_PATH = '/.well-known/security.txt';
// RFC 9116 asks for an expiry less than a year ahead. server/check-security.mjs fails 30 days before it, as a reminder.
const SECURITY_TXT_EXPIRES = '2027-11-30T23:59:59.000Z';
const SECURITY_MAX_URL = 4096;
const SECURITY_PERMISSIONS = ['accelerometer=()', 'autoplay=(self)', 'bluetooth=()', 'camera=()', 'clipboard-read=()',
  'clipboard-write=(self)', 'cross-origin-isolated=()', 'display-capture=()', 'encrypted-media=()', 'fullscreen=(self)',
  'gamepad=()', 'geolocation=()', 'gyroscope=()', 'hid=()', 'identity-credentials-get=()', 'idle-detection=()',
  'keyboard-map=()', 'local-fonts=()', 'magnetometer=()', 'microphone=()', 'midi=()', 'otp-credentials=()', 'payment=()',
  'picture-in-picture=()', 'publickey-credentials-get=()', 'screen-wake-lock=()', 'serial=()', 'storage-access=()',
  'sync-xhr=()', 'usb=()', 'web-share=()', 'xr-spatial-tracking=()'].join(', ');
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': SECURITY_PERMISSIONS,
  'X-Permitted-Cross-Domain-Policies': 'none',
  'X-DNS-Prefetch-Control': 'off',
  // Turns off the old browser XSS filter, which could itself be abused. The Content-Security-Policy replaces it.
  'X-XSS-Protection': '0',
};
// Public forms share one allowance per client network; every other /api/ call shares a bigger one.
const SECURITY_FORMS = new Set(['/api/signup', '/api/contact', '/api/book', '/api/fit-check', '/api/cv-check-lead',
  '/api/funnel-event', '/api/intro-call', '/api/intro-call/manage', '/api/collect-login', '/api/collect-login/check']);
// These routes check their own service keys and are called by GradHarbour's own scripts and agents.
const SECURITY_SERVICE_ROUTES = /^\/api\/(?:agent|booking-mail|background|bridge|feed)\//;

function securityText(status, message, headers = {}) {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}

// The site's own host names (GRADHARBOUR_ACCOUNT_ORIGIN and its www. name), or none when the setting is not an exact
// https origin, as in siteAddressRedirect.
function securityHomeHosts(env) {
  let home;
  try { home = new URL(env.GRADHARBOUR_ACCOUNT_ORIGIN || ''); } catch { return []; }
  return home.protocol === 'https:' && home.origin === env.GRADHARBOUR_ACCOUNT_ORIGIN ? [home.hostname, 'www.' + home.hostname] : [];
}

// URL injection: refuse addresses that no page, file or API route uses and that are common in attacks. The URL parser
// has already encoded spaces, quotes and angle brackets and removed ../ steps, so what is left to refuse is encoded.
// Control characters (%00-%1F, %7F) can split headers or end strings early. An encoded slash or backslash in the path,
// or a double-encoded character (%25), can make one route read part of another address as an ID.
function securityBadAddress(request, url) {
  if (request.url.length > SECURITY_MAX_URL) return securityText(414, 'This address is too long.');
  if (/%(?:[01][0-9a-f]|7f)/i.test(url.pathname + url.search) || /%(?:2f|5c|25)/i.test(url.pathname)) {
    return securityText(400, 'This address is not valid.');
  }
  return null;
}

// Plain http:// on the site's own domain moves to https:// on the same host (www then moves on to the home address).
// A form or API call sent over http:// is refused, not redirected: its data has already crossed the network unprotected.
function securityHttpsRedirect(request, env, url) {
  if (url.protocol !== 'http:' || !securityHomeHosts(env).includes(url.hostname)) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return securityText(403, 'Use https:// for this site.');
  const secure = new URL(url);
  secure.protocol = 'https:';
  return new Response(null, { status: 301, headers: { Location: secure.href, 'Cache-Control': 'public, max-age=3600' } });
}

// RFC 9116: how to report a security problem. /security.txt moves to the standard address.
function securitySecurityTxt(request, env, url) {
  if (url.pathname === '/security.txt') return new Response(null, { status: 301, headers: { Location: url.origin + SECURITY_TXT_PATH, 'Cache-Control': 'public, max-age=3600' } });
  if (request.method !== 'GET' && request.method !== 'HEAD') return securityText(405, 'Method not allowed', { Allow: 'GET, HEAD' });
  const text = ['Contact: mailto:' + crmSite(env).email, 'Contact: ' + url.origin + '/contact', 'Expires: ' + SECURITY_TXT_EXPIRES,
    'Preferred-Languages: en', 'Canonical: ' + url.origin + SECURITY_TXT_PATH, ''].join('\n');
  return new Response(request.method === 'HEAD' ? null : text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
}

// Rate limits count per client network: one IPv4 address, or one IPv6 /64 (the block one home or office line gets).
function securityClient(request) {
  const address = (request.headers.get('CF-Connecting-IP') || '').trim().toLowerCase();
  if (!address) return 'local';
  if (!address.includes(':') || address.includes('.')) return address.slice(address.lastIndexOf(':') + 1);
  const [head, tail = ''] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

// Cloudflare counts each limit separately in each of its locations, so a limit is a ceiling against floods and
// guessing, not an exact count. Without the binding (local checks) or if it fails, the request goes through.
async function securityRateLimit(request, env, pathname) {
  if (SECURITY_SERVICE_ROUTES.test(pathname)) return;
  const write = request.method !== 'GET' && request.method !== 'HEAD';
  const [kind, limiter] = pathname === ACCOUNT_SIGN_IN || pathname === ACCOUNT_CALLBACK || ACCOUNT_EMAIL_ROUTES.includes(pathname) ? ['sign-in', env.RATE_LIMIT_SIGN_IN]
    : pathname === SECURITY_REPORT_PATH ? ['report', env.RATE_LIMIT_FORMS]
      : write && SECURITY_FORMS.has(pathname) ? ['form', env.RATE_LIMIT_FORMS] : ['api', env.RATE_LIMIT_API];
  if (typeof limiter?.limit !== 'function') return;
  let allowed = true;
  try {
    allowed = (await limiter.limit({ key: kind + ':' + securityClient(request) })).success !== false;
  } catch (error) {
    console.warn('Security: rate limiter unavailable', { kind, error: error?.name || 'Error' });
  }
  if (allowed) return;
  console.warn('Security: rate limit reached', { kind, path: pathname });
  fail(429, kind === 'sign-in' ? 'Too many sign-in attempts. Wait a minute, then try again.' : 'Too many requests. Wait a minute, then try again.');
}

function securityLogValue(value, size = 80) {
  return typeof value === 'string' ? value.slice(0, size) : null;
}

// Only where blocked content came from is logged, never the query string, which can hold personal details.
function securityLogPlace(value) {
  if (typeof value !== 'string') return null;
  try {
    const place = new URL(value);
    return (place.origin + place.pathname).slice(0, 200);
  } catch {
    return value.slice(0, 40);
  }
}

// Content-Security-Policy violation reports, in both browser formats. They are logged for the team (Workers Logs) and
// never stored, so a flood of fake reports costs nothing but log lines, and the rate limit caps those too.
async function securityReport(request) {
  if (request.method !== 'POST') fail(405, 'Use POST to send a report.');
  const type = contentType(request);
  if (type !== 'application/csp-report' && type !== 'application/reports+json') fail(415, 'Send a content security policy report.');
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(await readBody(request, 16384)));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    fail(400, 'We could not read the report.');
  }
  const reports = Array.isArray(data) ? data.filter((item) => item?.type === 'csp-violation').map((item) => item.body) : [data?.['csp-report']];
  for (const report of reports.slice(0, 10)) {
    if (!report || typeof report !== 'object') continue;
    const directive = securityLogValue(report.effectiveDirective ?? report['effective-directive'] ?? report['violated-directive']);
    const line = report.lineNumber ?? report['line-number'];
    console.warn('Security: content policy report', {
      directive,
      blocked: securityLogPlace(report.blockedURL ?? report['blocked-uri']),
      page: securityLogPlace(report.documentURL ?? report['document-uri']),
      source: securityLogPlace(report.sourceFile ?? report['source-file']),
      line: Number.isSafeInteger(line) ? line : null,
      // For a Trusted Types report the sample starts with the blocked sink, such as "Element innerHTML|...".
      sink: directive === 'require-trusted-types-for' ? securityLogValue(String(report.sample ?? report['script-sample'] ?? '').split('|')[0], 60) : null,
    });
  }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

function securityPagePolicy(url) {
  return ["default-src 'self'", "script-src 'self'", "script-src-attr 'none'", "style-src 'self' " + SECURITY_STYLE_HASHES.join(' '),
    "style-src-attr 'none'", "img-src 'self' data:", "font-src 'self'", // Safari before 18 does not count our own WebSocket (live-line.mjs) as 'self'.
    "connect-src 'self' " + (url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host, "media-src 'self'",
    "worker-src 'self'", "manifest-src 'self'", "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
    "frame-ancestors 'none'", ...(url.protocol === 'https:' ? ['upgrade-insecure-requests'] : []),
    "require-trusted-types-for 'script'", 'trusted-types default', 'report-uri ' + SECURITY_REPORT_PATH, 'report-to csp'].join('; ');
}

// Adds the security headers to an answer. Headers the answer already has are kept.
function securityHeaders(response, url) {
  const secured = new Response(response.body, response);
  const headers = secured.headers;
  const add = (name, value) => { if (!headers.has(name)) headers.set(name, value); };
  const type = (headers.get('Content-Type') || '').toLowerCase();
  const page = type.startsWith('text/html');
  // The ApplyJet app can be spoken to (docs/VOICE.md). It asks for the microphone when somebody switches that on; no other page of this site may.
  if (page && url.pathname === '/staff/app') add('Permissions-Policy', SECURITY_PERMISSIONS.replace('microphone=()', 'microphone=(self), on-device-speech-recognition=(self)'));
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) add(name, value);
  // Public images may be shown by other sites, for example in an email. Everything else stays on this site.
  add('Cross-Origin-Resource-Policy', type.startsWith('image/') && !url.pathname.startsWith('/api/') ? 'cross-origin' : 'same-origin');
  if (page || type.startsWith('text/javascript')) {
    // Pages, and scripts that can start a worker (the CV checker's PDF reader), opt in to cross-origin isolation.
    add('Cross-Origin-Embedder-Policy', 'require-corp');
    add('Cross-Origin-Opener-Policy', 'same-origin');
  }
  if (url.protocol === 'https:') add('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  if (page) {
    // Pages get their own agent cluster. Sandboxed answers (below) have no origin of their own, so they do not ask for one:
    // Chrome warns when a sandboxed answer asks.
    add('Origin-Agent-Cluster', '?1');
    add('Content-Security-Policy', securityPagePolicy(url));
    add('Reporting-Endpoints', 'csp="' + url.origin + SECURITY_REPORT_PATH + '"');
  } else if (secured.status === 304) {
    // A 304 has no type of its own. Browsers merge its headers into the saved copy, so a deny-all policy here would
    // sandbox a saved page and block its stylesheets, pictures and scripts on reload. It gets no policy.
  } else if (!type || type.startsWith('application/json') || type.startsWith('text/plain')) {
    add('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
  }
  if (/^\/(?:api|auth)\/|^\/(?:dashboard|staff)$/.test(url.pathname)) add('X-Robots-Tag', 'noindex, nofollow');
  if (secured.status === 429) add('Retry-After', '60');
  return secured;
}
