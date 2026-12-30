import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import worker from '../dist/server/index.js';

// Security checks (server/security.mjs, docs/SECURITY.md): headers on every answer, the strict page policy, URL injection,
// http:// to https://, rate limits, cross-site request checks, sign-out, security.txt, and source rules that keep the
// pages working under the policy (no inline scripts, style attributes or HTML-from-text in the site's own code).
const root = new URL('../', import.meta.url);
const home = 'https://gradharbour.example';
const send = (url, init = {}, env = { GRADHARBOUR_ACCOUNT_ORIGIN: home }) => worker.fetch(new Request(url, init), env);
// The worker logs each blocked request; the expected ones below are kept out of the output.
const realWarn = console.warn;
console.warn = () => {};
const sha256 = (text) => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const policy = (response) => new Map((response.headers.get('content-security-policy') || '').split(';').map((part) => part.trim()).filter(Boolean)
  .map((part) => { const [name, ...values] = part.split(/\s+/); return [name, values.join(' ')]; }));
function limiter(...answers) {
  const keys = [];
  return {
    keys,
    async limit({ key }) {
      keys.push(key);
      const next = answers.length ? answers.shift() : true;
      if (next instanceof Error) throw next;
      return { success: next };
    },
  };
}

// The hash in the policy is the page-fade line, and every inline <style> in the site matches a hash in the policy.
const fadeSource = await readFile(new URL('server/common.mjs', root), 'utf8');
const fade = /const PAGE_FADE = '<style>(.*?)<\/style>';/.exec(fadeSource)[1];

// 1. Pages: strict Content-Security-Policy and the full set of security headers.
const common = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', 'origin-agent-cluster': '?1',
  'x-permitted-cross-domain-policies': 'none', 'x-dns-prefetch-control': 'off', 'x-xss-protection': '0',
};
for (const path of ['/', '/about', '/login', '/contact', '/book', '/dashboard-tour', '/fit-check', '/no-such-page']) {
  const response = await send(home + path);
  assert.match(response.headers.get('content-type'), /^text\/html/, path);
  for (const [name, value] of Object.entries(common)) assert.equal(response.headers.get(name), value, path + ' ' + name);
  assert.equal(response.headers.get('strict-transport-security'), 'max-age=63072000; includeSubDomains', path);
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin', path);
  assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp', path);
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin', path);
  assert.equal(response.headers.get('reporting-endpoints'), 'csp="' + home + '/api/csp-report"', path);
  const permissions = response.headers.get('permissions-policy');
  for (const feature of ['camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()', 'clipboard-read=()', 'clipboard-write=(self)']) {
    assert.ok(permissions.split(', ').includes(feature), path + ' ' + feature);
  }
  const csp = policy(response);
  assert.equal(csp.get('default-src'), "'self'", path);
  assert.equal(csp.get('script-src'), "'self'", path + ': no inline or eval scripts');
  assert.equal(csp.get('script-src-attr'), "'none'", path);
  assert.equal(csp.get('style-src'), "'self' " + sha256(fade), path + ': only the page-fade line is inline');
  assert.equal(csp.get('style-src-attr'), "'none'", path);
  assert.equal(csp.get('object-src'), "'none'", path);
  assert.equal(csp.get('base-uri'), "'none'", path);
  assert.equal(csp.get('frame-ancestors'), "'none'", path);
  assert.equal(csp.get('frame-src'), "'none'", path);
  assert.equal(csp.get('form-action'), "'self'", path);
  assert.equal(csp.get('require-trusted-types-for'), "'script'", path);
  assert.equal(csp.get('trusted-types'), 'default', path);
  assert.ok(csp.has('upgrade-insecure-requests'), path);
  assert.equal(csp.get('report-uri'), '/api/csp-report', path);
  assert.doesNotMatch(response.headers.get('content-security-policy'), /unsafe-|\*|https?:/, path + ': no unsafe keywords, wildcards or other hosts');
}
// HEAD answers carry the same headers.
let response = await send(home + '/', { method: 'HEAD' });
assert.equal(response.status, 200);
assert.ok(policy(response).has('script-src'));
// Signed-in pages: the redirect to log in keeps its own referrer policy and is not indexed.
response = await send(home + '/dashboard');
assert.equal(response.status, 303);
assert.equal(response.headers.get('referrer-policy'), 'no-referrer', 'A header the answer sets is kept.');
assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
assert.equal(response.headers.get('x-frame-options'), 'DENY');

// 2. Other answers: JSON gets a deny-all policy; images may be shown elsewhere; scripts opt in to isolation for workers.
response = await send(home + '/api/site-info');
assert.equal(response.status, 200);
assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'; sandbox");
assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
assert.equal(response.headers.get('cross-origin-embedder-policy'), null, 'Isolation headers are for pages and scripts only.');
assert.equal(response.headers.get('origin-agent-cluster'), null, 'A sandboxed answer has no origin of its own to key (Chrome warns).');
assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
assert.equal(response.headers.get('cache-control'), 'no-store');
response = await send(home + '/logo-76.png');
assert.equal(response.status, 200);
assert.equal(response.headers.get('cross-origin-resource-policy'), 'cross-origin');
assert.equal(response.headers.get('content-security-policy'), null);
response = await send(home + '/pdf-worker-6.5.438.mjs', { method: 'HEAD' });
assert.equal(response.status, 200);
assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp', 'The PDF reader worker may start inside an isolated page.');
assert.equal(response.headers.get('content-security-policy'), null, 'Scripts get no page policy (a worker would inherit it).');

// 3. URL injection: hidden control characters, encoded slashes and double encoding are refused before any route runs.
for (const path of ['/%00', '/about%0a', '/api/cv/a%2Fb', '/api/cv/a%2fb', '/api/cv/..%2F..%2Fcandidates', '/a%5Cb', '/api/cv/%252e%252e',
  '/?next=%0d%0aSet-Cookie:%20x=1', '/login?area=staff%00', '/%7f']) {
  response = await send(home + path);
  assert.equal(response.status, 400, path);
  assert.equal(await response.text(), 'This address is not valid.', path);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
  assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'; sandbox", path);
  assert.equal(response.headers.get('origin-agent-cluster'), null, path);
}
response = await send(home + '/?q=' + 'a'.repeat(4100));
assert.equal(response.status, 414, 'Addresses longer than 4,096 characters are refused.');
// Real addresses still work: Google's sign-in answer has encoded slashes in its query, which is allowed.
response = await send(home + '/auth/google/callback?state=x&code=4%2F0AbCd&scope=email%20openid%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.email');
assert.notEqual(response.status, 400);
assert.notEqual(response.status, 414);
response = await send(home + '/services?plan=launch%20plus&ref=a%2Fb');
assert.equal(response.status, 200);
// No open redirects: every redirect stays on this site, whatever the address asks for.
for (const [path, location] of [['/dashboard.html?next=https://evil.example', home + '/dashboard?next=https://evil.example'],
  ['/login.html?area=https://evil.example', home + '/login?area=https://evil.example'], ['/about/?u=//evil.example', home + '/about?u=//evil.example']]) {
  response = await send(home + path);
  assert.equal(response.status, 308, path);
  assert.equal(response.headers.get('location'), location, path);
}
response = await send(home + '//evil.example/');
assert.equal(response.headers.get('location'), null, 'A path that looks like another site is just a missing page here.');
response = await send(home + '/dashboard?area=https://evil.example', { headers: { cookie: '__Host-gh_session=x' } });
assert.equal(response.headers.get('location'), '/login');

// 4. http:// on the site's own domain moves to https:// on the same host; other methods are refused. Local stays http.
response = await send('http://gradharbour.example/about?x=1');
assert.equal(response.status, 301);
assert.equal(response.headers.get('location'), home + '/about?x=1');
assert.equal(response.headers.get('strict-transport-security'), null, 'HSTS is sent over https only.');
response = await send('http://www.gradharbour.example/', { method: 'HEAD' });
assert.equal(response.headers.get('location'), 'https://www.gradharbour.example/');
response = await send('http://gradharbour.example/api/contact', { method: 'POST', body: '{}' });
assert.equal(response.status, 403);
response = await send('http://127.0.0.1:8787/');
assert.equal(response.status, 200, 'The local test server is not redirected.');
assert.equal(response.headers.get('strict-transport-security'), null);
assert.ok(!policy(response).has('upgrade-insecure-requests'));
response = await send('http://gradharbour.example/', {}, { GRADHARBOUR_ACCOUNT_ORIGIN: 'http://gradharbour.example' });
assert.equal(response.status, 200, 'Only an exact https home address turns the redirect on.');

// 5. security.txt (RFC 9116), with an expiry date that is renewed before it passes.
response = await send(home + '/.well-known/security.txt');
assert.equal(response.status, 200);
assert.match(response.headers.get('content-type'), /^text\/plain/);
const securityTxt = await response.text();
assert.match(securityTxt, /^Contact: mailto:gradharbour@gmail\.com$/m);
assert.match(await (await send(home + '/.well-known/security.txt', {}, { GRADHARBOUR_PUBLIC_EMAIL: 'hello@gradharbour.example' })).text(),
  /^Contact: mailto:hello@gradharbour\.example$/m, 'the address set on the host wins');
assert.match(securityTxt, new RegExp('^Canonical: ' + home + '/\\.well-known/security\\.txt$', 'm'));
const expires = Date.parse(/^Expires: (.+)$/m.exec(securityTxt)[1]);
assert.ok(expires > Date.now() + 30 * 86400000, 'security.txt expires within 30 days: renew SECURITY_TXT_EXPIRES in server/security.mjs.');
assert.ok(expires < Date.now() + 366 * 86400000, 'security.txt must expire within a year (RFC 9116).');
response = await send(home + '/security.txt');
assert.equal(response.status, 301);
assert.equal(response.headers.get('location'), home + '/.well-known/security.txt');
response = await send(home + '/.well-known/security.txt', { method: 'POST' });
assert.equal(response.status, 405);

// 6. Cross-site request forgery: only same-origin requests may change anything.
const post = (headers) => send(home + '/api/account', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
for (const headers of [{ origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site', origin: home },
  { 'sec-fetch-site': 'none' }, { origin: 'null' }, { cookie: '__Host-gh_session=' + 'a'.repeat(43) }]) {
  response = await post(headers);
  assert.equal(response.status, 403, JSON.stringify(headers));
}
for (const headers of [{ origin: home, 'sec-fetch-site': 'same-origin' }, { origin: home, cookie: '__Host-gh_session=' + 'a'.repeat(43) }, {}]) {
  response = await post(headers);
  assert.equal(response.status, 401, 'Same-site requests pass the check and reach sign-in: ' + JSON.stringify(headers));
}

// 7. Sign-out clears this site's cookies and cached files in the browser.
response = await send(home + '/api/auth/sign-out', { method: 'POST', headers: { origin: home, 'sec-fetch-site': 'same-origin' } },
  { GRADHARBOUR_ACCOUNT_ORIGIN: home, GRADHARBOUR_ACCOUNT_SIGN_IN: 'google' });
assert.equal(response.status, 303);
assert.equal(response.headers.get('clear-site-data'), '"cache", "cookies"');
assert.equal(response.headers.get('location'), '/?signed_out=1');
assert.equal(response.headers.get('referrer-policy'), 'no-referrer');

// 8. Rate limits per client network: sign-in, public forms and the rest of the API each have their own allowance.
const limits = () => ({ RATE_LIMIT_SIGN_IN: limiter(false), RATE_LIMIT_FORMS: limiter(false), RATE_LIMIT_API: limiter(false) });
let env = { GRADHARBOUR_ACCOUNT_ORIGIN: home, ...limits() };
response = await send(home + '/auth/sign-in', { headers: { 'cf-connecting-ip': '203.0.113.7' } }, env);
assert.equal(response.status, 429);
assert.equal(response.headers.get('retry-after'), '60');
assert.match(await response.text(), /Too many sign-in attempts/);
assert.deepEqual(env.RATE_LIMIT_SIGN_IN.keys, ['sign-in:203.0.113.7']);
response = await send(home + '/api/contact', { method: 'POST', headers: { origin: home, 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=b' }, env);
assert.equal(response.status, 429, 'The native contact form shows the limit as a page.');
assert.match(response.headers.get('content-type'), /^text\/html/);
assert.equal(response.headers.get('retry-after'), '60');
assert.deepEqual(env.RATE_LIMIT_FORMS.keys, ['form:local']);
response = await send(home + '/api/session', { headers: { 'cf-connecting-ip': '2001:db8:aa:bb:1:2:3:4' } }, env);
assert.equal(response.status, 429);
assert.deepEqual(await response.json(), { error: 'Too many requests. Wait a minute, then try again.' });
assert.deepEqual(env.RATE_LIMIT_API.keys, ['api:2001:db8:aa:bb::/64'], 'IPv6 is counted per /64 network.');
// Addresses in one IPv6 /64 share an allowance; IPv4-mapped IPv6 counts as its IPv4 address.
env = { GRADHARBOUR_ACCOUNT_ORIGIN: home, RATE_LIMIT_API: limiter() };
for (const address of ['2001:db8:aa:bb::9', '2001:0db8:00aa:00bb:ffff::', '::ffff:198.51.100.4', '198.51.100.4', '::1']) {
  await send(home + '/api/session', { headers: { 'cf-connecting-ip': address } }, env);
}
assert.deepEqual(env.RATE_LIMIT_API.keys, ['api:2001:db8:aa:bb::/64', 'api:2001:db8:aa:bb::/64', 'api:198.51.100.4', 'api:198.51.100.4', 'api:0:0:0:0::/64']);
// Service routes check their own keys and are never limited; a failing limiter lets requests through.
env = { GRADHARBOUR_ACCOUNT_ORIGIN: home, ...limits() };
response = await send(home + '/api/agent/jobs', {}, env);
assert.notEqual(response.status, 429);
assert.deepEqual(env.RATE_LIMIT_API.keys, []);
env = { GRADHARBOUR_ACCOUNT_ORIGIN: home, RATE_LIMIT_API: limiter(new Error('down')) };
response = await send(home + '/api/site-info', {}, env);
assert.equal(response.status, 200);
// Pages are not limited.
response = await send(home + '/', {}, { GRADHARBOUR_ACCOUNT_ORIGIN: home, ...limits() });
assert.equal(response.status, 200);

// 9. Content policy reports are accepted in both browser formats and only logged.
const report = (type, body, extra = {}) => send(home + '/api/csp-report', { method: 'POST', headers: { 'content-type': type, ...extra }, body }, env);
const warn = console.warn;
const logged = [];
console.warn = (...args) => logged.push(args);
try {
  response = await report('application/csp-report', JSON.stringify({ 'csp-report': { 'document-uri': home + '/?email=a@b.example',
    'effective-directive': 'script-src-elem', 'blocked-uri': 'https://evil.example/x.js?token=1', 'line-number': 3 } }));
  assert.equal(response.status, 204);
  response = await report('application/reports+json', JSON.stringify([{ type: 'csp-violation', body: { documentURL: home + '/dashboard',
    effectiveDirective: 'require-trusted-types-for', blockedURL: 'trusted-types-sink', sample: 'Element innerHTML|<p>private</p>' } },
  { type: 'deprecation', body: { id: 'x' } }]), { origin: home });
  assert.equal(response.status, 204);
} finally {
  console.warn = warn;
}
assert.equal(logged.length, 2, 'One log line per violation; other report types are ignored.');
assert.deepEqual(logged[0][1], { directive: 'script-src-elem', blocked: 'https://evil.example/x.js', page: home + '/', source: null, line: 3, sink: null });
assert.deepEqual(logged[1][1], { directive: 'require-trusted-types-for', blocked: 'trusted-types-sink', page: home + '/dashboard', source: null, line: null, sink: 'Element innerHTML' });
assert.ok(!JSON.stringify(logged).includes('private') && !JSON.stringify(logged).includes('a@b.example'), 'No query strings or samples are logged.');
assert.equal((await report('application/json', '{}')).status, 415);
assert.equal((await report('application/csp-report', 'x'.repeat(17000))).status, 413);
assert.equal((await report('application/csp-report', '{')).status, 400);
assert.equal((await send(home + '/api/csp-report')).status, 405);
response = await send(home + '/api/csp-report', { method: 'POST', headers: { 'content-type': 'application/csp-report' }, body: '{}' },
  { GRADHARBOUR_ACCOUNT_ORIGIN: home, RATE_LIMIT_FORMS: limiter(false) });
assert.equal(response.status, 429, 'Reports have a rate limit too.');

// 10. An unexpected failure answers with a plain message and the same headers, never a stack trace.
const broken = new Proxy({}, { get(target, name) { if (name === 'GRADHARBOUR_STAGE_ACCESS_REQUIRED') throw new Error('secret detail'); } });
const error = console.error;
console.error = () => {};
try {
  response = await send(home + '/', {}, broken);
} finally {
  console.error = error;
}
assert.equal(response.status, 500);
assert.equal(await response.text(), 'GradHarbour is temporarily unavailable. Please try again.');
assert.equal(response.headers.get('x-frame-options'), 'DENY');

// 11. The pilot access page keeps its own stricter policy.
response = await send(home + '/', {}, { GRADHARBOUR_ACCOUNT_ORIGIN: home, GRADHARBOUR_STAGE_ACCESS_REQUIRED: 'true' });
assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; form-action 'self'; frame-ancestors 'none'");

// 12. Source rules that keep every page inside the policy.
const allowedStyles = new Set([sha256(fade)]);
const dist = new URL('dist/', root);
const files = (await readdir(dist)).sort();
for (const name of files.filter((file) => file.endsWith('.html'))) {
  const html = await readFile(new URL(name, dist), 'utf8');
  for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc=/.test(attributes)) {
      const src = /\bsrc="([^"]+)"/.exec(attributes)[1];
      assert.match(src, /^\/?[\w.-]+$/, name + ': scripts come from this site');
      assert.ok(files.includes(src.replace(/^\//, '')), name + ': ' + src + ' exists');
    } else {
      assert.match(attributes, /type="application\/ld\+json"/, name + ': no inline scripts (data blocks only)');
      assert.doesNotThrow(() => JSON.parse(body), name + ': data block is JSON');
    }
  }
  for (const [, css] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) assert.ok(allowedStyles.has(sha256(css)), name + ': inline style matches a policy hash');
  assert.doesNotMatch(html, /<[a-z][^>]*\sstyle\s*=/i, name + ': no style attributes');
  assert.doesNotMatch(html, /<[a-z][^>]*\son[a-z]+\s*=/i, name + ': no inline event handlers');
  assert.doesNotMatch(html, /(?:href|src|action)\s*=\s*["']?\s*javascript:/i, name + ': no javascript: links');
  assert.doesNotMatch(html, /<(?:iframe|object|embed|base)\b/i, name);
}
// The site's own scripts never turn text into HTML or code, and never set style attributes. Vendored libraries are
// left as published (pdf.js, JSZip): their workers and scripts load through the CV checker's Trusted Types policy.
const vendored = /^(?:pdf-(?:reader|worker)-[\d.]+\.mjs|jszip-[\d.]+\.js)$/;
const sinks = [/\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function\b/, /\bsrcdoc\b/,
  /createContextualFragment/, /setAttribute\(\s*['"](?:style|on\w+)['"]/i, /\.cssText\b/, /setHTMLUnsafe/, /parseFromString/,
  // el() helpers take a style object; a style string would become a blocked style attribute. (Intl's style option is fine.)
  /\bstyle:\s*['"`](?!(?:currency|percent|decimal|unit)['"`])/];
for (const name of files.filter((file) => /\.m?js$/.test(file) && !vendored.test(file))) {
  const code = await readFile(new URL(name, dist), 'utf8');
  for (const sink of sinks) assert.doesNotMatch(code, sink, name + ' uses ' + sink);
}
// Pages built by the worker: no inline scripts or style attributes either (emails are not pages).
for (const name of (await readdir(new URL('server/', root))).filter((file) => file.endsWith('.mjs') && !/^(?:check-|build)/.test(file) && file !== 'funnel-emails.mjs')) {
  const code = await readFile(new URL('server/' + name, root), 'utf8');
  assert.doesNotMatch(code, /<script>|<script(?![^>]*\bsrc=)[^>]*>/i, name + ': no inline scripts');
  if (!['team-email.mjs', 'mailings.mjs'].includes(name)) assert.doesNotMatch(code, /\sstyle=\\?["']/i, name + ': no style attributes'); // these two write one email each and answer in JSON only
  // Workers fetch accepts redirect 'follow' or 'manual' only: 'error' passes the Node checks but throws on the live site.
  assert.doesNotMatch(code, /redirect\s*:\s*['"]error['"]/, name + ": fetch redirect is 'follow' or 'manual'");
  // cv-files.mjs writes the CV as a file to download, which carries its own look. The site never shows it as a page (the answer is an attachment, checked in check-cv-layout.mjs).
  if (name !== 'cv-files.mjs') for (const [, css] of code.matchAll(/<style>(.*?)<\/style>/g)) assert.ok(allowedStyles.has(sha256(css)), name + ': inline style matches a policy hash');
}

// 13. Settings: rate limits and logs in wrangler.jsonc, and GitHub Actions pinned to exact commits.
const settings = JSON.parse((await readFile(new URL('wrangler.jsonc', root), 'utf8')).split(/\r?\n/).filter((line) => !/^\s*\/\//.test(line)).join('\n'));
const bindings = Object.fromEntries(settings.ratelimits.map((item) => [item.name, item]));
for (const name of ['RATE_LIMIT_SIGN_IN', 'RATE_LIMIT_FORMS', 'RATE_LIMIT_API']) {
  assert.ok(bindings[name], name);
  assert.match(bindings[name].namespace_id, /^\d+$/);
  assert.ok([10, 60].includes(bindings[name].simple.period), name + ' period is 10 or 60 seconds');
  assert.ok(bindings[name].simple.limit > 0);
}
assert.equal(new Set(settings.ratelimits.map((item) => item.namespace_id)).size, settings.ratelimits.length, 'Each limit has its own counter.');
assert.equal(settings.observability?.enabled, true);
assert.equal(settings.observability?.logs?.invocation_logs, false, 'Request lines (with one-time sign-in codes) are not logged.');
const workflow = await readFile(new URL('.github/workflows/checks.yml', root), 'utf8');
const applyjetWorkflow = await readFile(new URL('.github/workflows/applyjet.yml', root), 'utf8');
for (const [, action] of (workflow + applyjetWorkflow).matchAll(/uses:\s*(\S+)/g)) assert.match(action, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, action + ' is pinned to a commit');
for (const text of [workflow, applyjetWorkflow]) assert.match(text, /persist-credentials: false/);
// GitHub runs every check by its name (server/check-*.mjs), this one too, and no step may fail in silence.
assert.match(workflow, /^ +run: sh scripts\/run-checks\.sh \.\r?$/m);
assert.match(await readFile(new URL('scripts/run-checks.sh', root), 'utf8'), /^ls server\/check-\*\.mjs > /m);
for (const text of [workflow, applyjetWorkflow]) assert.doesNotMatch(text, /continue-on-error|\|\| true/);

console.warn = realWarn;
console.log('Security checks passed.');
