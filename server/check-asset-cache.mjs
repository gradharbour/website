import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Browser caching of the site's files (server/build.mjs + the static file handler in server/worker.mjs, audit item 76).
// - Pages name each file with ?v=<content hash>, so that address never changes content: cached for a year, immutable.
// - The same file without the hash (or with an old one) is cached briefly or revalidated, so a new release shows at once.
// - Every file and public page carries an ETag; a browser that already has it gets a short 304 instead of the file again.
// - Pages stay no-cache (revalidated each visit); private and form pages stay no-store with no ETag.
const root = new URL('../', import.meta.url);
const worker = (await import(new URL('dist/server/index.js?cache-check', root).href)).default;
const get = (path, headers = {}, env = {}) => worker.fetch(new Request('https://gradharbour.com' + path, { headers }), env);
// The hash is of the file as served (a stylesheet's own picture addresses are hashed inside it first).
const hashOf = async (name) => createHash('sha256').update(Buffer.from(await (await get('/' + name)).arrayBuffer())).digest('hex').slice(0, 12);
const YEAR = 'public, max-age=31536000, immutable';

// 1. Pages name their files with the content hash.
const home = await get('/');
assert.equal(home.status, 200);
const html = await home.text();
const named = [...html.matchAll(/\s(?:href|src)="\/?([a-z0-9._-]+\.(?:css|js|png|webp|svg|jpg))(\?v=([0-9a-f]+))?"/g)];
assert.ok(named.length >= 10, 'the home page names its files');
for (const [, name, , v] of named) assert.equal(v, await hashOf(name), `${name} on the home page is named with its content hash`);
for (const name of ['hirebridge.css', 'apple.css', 'site-v3.js', 'theme.js', 'logo-76.png']) assert.ok(named.some((m) => m[1] === name), `home page uses ${name}`);
assert.match(html, /srcset="\/dashboard-mobile-300\.webp\?v=[0-9a-f]{12} 300w, \/dashboard-mobile-600\.webp\?v=[0-9a-f]{12} 600w"/, 'srcset candidates are hashed too');
assert.match(html, /data-src="\/hero-campus\.mp4\?v=[0-9a-f]{12}"/, 'the campus video address is hashed');
assert.match(html, /data-src-phone="\/hero-campus-phone\.mp4\?v=[0-9a-f]{12}"/, 'the phone video address is hashed');
assert.match(html, /<link rel="canonical" href="https:\/\/gradharbour\.com\/">/, 'page links and absolute addresses are left alone');
assert.match(html, /<a class="button primary gh-main-cta" href="\/fit-check">/);
const css = await (await get('/site-v3.css?v=' + await hashOf('site-v3.css'))).text();
assert.match(css, /url\("\/ph-services-800\.webp\?v=[0-9a-f]{12}"\)/, 'pictures named inside stylesheets are hashed');

// 2. A hashed address: a year, immutable, with an ETag; the same file with a stale hash is not kept for a year.
const v = await hashOf('apple.css');
let response = await get('/apple.css?v=' + v);
assert.equal(response.status, 200);
assert.equal(response.headers.get('cache-control'), YEAR);
assert.equal(response.headers.get('etag'), `"${v}"`);
assert.equal(response.headers.get('content-type'), 'text/css; charset=utf-8');
response = await get('/apple.css?v=000000000000');
assert.equal(response.status, 200);
assert.equal(response.headers.get('cache-control'), 'no-cache', 'an old hash gets today\'s file, revalidated');

// 3. Without the hash: stylesheets and scripts are revalidated; a matching ETag answers 304 with no body.
response = await get('/apple.css');
assert.equal(response.headers.get('cache-control'), 'no-cache');
const etag = response.headers.get('etag');
assert.equal(etag, `"${v}"`);
response = await get('/apple.css', { 'if-none-match': etag });
assert.equal(response.status, 304);
assert.equal(response.body, null);
assert.equal(response.headers.get('etag'), etag);
assert.equal(response.headers.get('x-content-type-options'), 'nosniff', 'a 304 keeps the security headers');
response = await get('/apple.css', { 'if-none-match': `"other", ${etag}` });
assert.equal(response.status, 304, 'an ETag in a list matches');
response = await get('/apple.css', { 'if-none-match': '"other"' });
assert.equal(response.status, 200, 'a different ETag gets the file');

// 4. Pictures and video without the hash: a day. Vendored files with a version in the name: a year.
response = await get('/ph-services-800.webp');
assert.equal(response.headers.get('cache-control'), 'public, max-age=86400');
assert.equal((await get('/ph-services-800.webp', { 'if-none-match': response.headers.get('etag') })).status, 304);
assert.equal((await get('/hero-campus.mp4')).headers.get('cache-control'), 'public, max-age=86400');
for (const name of ['/jszip-3.10.1.js', '/pdf-reader-6.5.438.mjs']) assert.equal((await get(name)).headers.get('cache-control'), YEAR, name);

// 5. Byte ranges still work, and If-Range with the current ETag keeps the range.
const videoTag = `"${await hashOf('hero-campus.mp4')}"`;
response = await get('/hero-campus.mp4', { range: 'bytes=0-1', 'if-range': videoTag });
assert.equal(response.status, 206);
assert.equal(response.headers.get('etag'), videoTag);
assert.equal((await get('/hero-campus.mp4', { range: 'bytes=0-1', 'if-range': '"older"' })).status, 200);

// 6. Pages: public pages no-cache with an ETag and 304; form pages and log-in no-store without one; not found never cached long.
response = await get('/services');
assert.equal(response.headers.get('cache-control'), 'no-cache');
assert.match(response.headers.get('etag'), /^"[0-9a-f]{12}"$/);
assert.equal((await get('/services', { 'if-none-match': response.headers.get('etag') })).status, 304);
// A 304 must not carry a policy the page did not have: browsers merge a 304's headers into the saved page,
// so a sandbox here would block every stylesheet, picture and script on the next reload.
for (const path of ['/', '/services', '/apple.css', '/logo-76.png']) {
  const first = await get(path);
  const again = await get(path, { 'if-none-match': first.headers.get('etag') });
  assert.equal(again.status, 304, path);
  assert.doesNotMatch(again.headers.get('content-security-policy') || '', /sandbox|default-src 'none'/, `${path}: a 304 never sandboxes the saved page`);
}
for (const path of ['/contact', '/book', '/login']) {
  response = await get(path);
  assert.match(response.headers.get('cache-control'), /no-store/, path);
  assert.equal(response.headers.get('etag'), null, `${path}: no ETag on a page made per visit`);
}
response = await get('/missing.css');
assert.equal(response.status, 404);
assert.equal(response.headers.get('etag'), null);
assert.doesNotMatch(response.headers.get('cache-control') || '', /max-age=31536000/);
response = await get('/missing.css?v=' + v);
assert.equal(response.status, 404, 'a hash never makes a missing file appear');

// 7. A staging copy behind the stage gate is never cached for a year.
response = await get('/apple.css?v=' + v, {}, { GRADHARBOUR_STAGE_ACCESS_REQUIRED: 'true' });
assert.doesNotMatch(response.headers.get('cache-control') || '', /immutable|max-age/);

console.log(`asset cache: ${named.length} home page files hashed; immutable, revalidate, 304 and page rules pass`);
