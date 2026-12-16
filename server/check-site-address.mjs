import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker from '../dist/server/index.js';

// The site's own address (docs/HOSTING.md). A page or file opened on www.<domain> or on the workers.dev address moves
// to GRADHARBOUR_ACCOUNT_ORIGIN with a permanent redirect. /api/ calls and other methods are answered where they arrive.
const home = 'https://gradharbour.example';
const old = 'https://www.gradharbour.workers.dev';
const settings = (origin) => (origin === undefined ? {} : { GRADHARBOUR_ACCOUNT_ORIGIN: origin });
const send = (url, init = {}, env = settings(home)) => worker.fetch(new Request(url, init), env);
async function movedTo(url, init, env) {
  const response = await send(url, init, env);
  if (response.status !== 301) {
    assert.equal(response.headers.get('location'), null, url + ' answers without a redirect');
    return null;
  }
  assert.equal(response.headers.get('cache-control'), 'public, max-age=3600', 'A redirect is cached for an hour only.');
  return response.headers.get('location');
}

// Pages and files on www and on workers.dev move to the home address, with the same path and query.
assert.equal(await movedTo('https://www.gradharbour.example/services?plan=launch'), home + '/services?plan=launch');
assert.equal(await movedTo('https://www.gradharbour.example/', { method: 'HEAD' }), home + '/');
assert.equal(await movedTo(old + '/'), home + '/');
assert.equal(await movedTo(old + '/fit-check?from=old'), home + '/fit-check?from=old');
assert.equal(await movedTo(old + '/hero-campus.mp4', { method: 'HEAD' }), home + '/hero-campus.mp4');
assert.equal(await movedTo(old + '/auth/google/sign-in?next=%2Fdashboard'), home + '/auth/google/sign-in?next=%2Fdashboard');
// A path that looks like another address still stays on the home address.
const tricky = await movedTo(old + '//evil.example/page');
assert.equal(new URL(tricky).origin, home);
assert.equal(tricky, home + '//evil.example/page');

// The home address itself answers normally.
let response = await send(home + '/');
assert.equal(response.status, 200);
assert.match(response.headers.get('content-type') || '', /text\/html/);
assert.equal(await movedTo(home + '/services'), null);

// /api/ calls are answered where they arrive, so scripts and agents on the old address keep working.
response = await send(old + '/api/site-info');
assert.equal(response.status, 200, 'GET /api/ on workers.dev is answered there.');
assert.equal(typeof (await response.json()), 'object');
assert.equal(await movedTo('https://www.gradharbour.example/api/site-info'), null);
response = await send(old + '/api/contact', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
assert.equal(response.status, 403, 'A form post keeps its own checks and is never turned into a redirect.');
// Other methods on pages are not redirected either: a 301 would turn a POST into a GET.
response = await send(old + '/pilot-access', { method: 'POST' });
assert.equal(response.status, 405);
assert.equal(response.headers.get('location'), null);
response = await send('https://www.gradharbour.example/', { method: 'OPTIONS' });
assert.equal(response.status, 405);

// Other hosts are left alone.
for (const url of ['https://gradharbour.example.net/', 'https://wwwgradharbour.example/', 'https://www.www.gradharbour.example/',
  'https://shop.gradharbour.example/', 'https://evilworkers.dev/', 'http://127.0.0.1:8787/']) {
  assert.equal(await movedTo(url), null, url);
}

// Only an exact https origin turns the redirect on. Today's workers.dev setting and local settings change nothing.
assert.equal(await movedTo(old + '/', {}, settings(old)), null);
assert.equal(await movedTo('https://www.gradharbour.example/', {}, settings(old)), null);
for (const origin of [undefined, '', 'http://gradharbour.example', 'https://gradharbour.example/', 'https://gradharbour.example/path',
  'gradharbour.example', 'not a url', 'http://127.0.0.1:8787']) {
  assert.equal(await movedTo(old + '/', {}, settings(origin)), null, String(origin));
  assert.equal(await movedTo('https://www.gradharbour.example/', {}, settings(origin)), null, String(origin));
}

// The old ChatGPT Sites address (SITE_OLD_HOSTS in server/worker.mjs, docs/RELEASE.md): once that project runs this
// code, its pages move to https://gradharbour.com with the same path and query, whatever the host settings say.
const oldSite = 'https://hirebridge-ireland.akshaykumardbs1.chatgpt.site';
const live = 'https://gradharbour.com';
for (const env of [settings(home), settings(undefined), settings('https://hirebridge-ireland.akshaykumardbs1.chatgpt.site')]) {
  assert.equal(await movedTo(oldSite + '/services?plan=launch', {}, env), live + '/services?plan=launch');
  assert.equal(await movedTo(oldSite + '/', { method: 'HEAD' }, env), live + '/');
  assert.equal(await movedTo(oldSite + '/fit-check', {}, env), live + '/fit-check');
  const path = await movedTo(oldSite + '//evil.example/page', {}, env);
  assert.equal(new URL(path).origin, live);
}
// Its forms and /api/ calls get 410 Gone with the new address, so nothing new is saved in the old database.
for (const [path, init] of [
  ['/api/site-info', {}],
  ['/api/version', {}],
  ['/api/contact', { method: 'POST', headers: { origin: oldSite, 'content-type': 'application/json' }, body: '{}' }],
  ['/api/fit-check', { method: 'POST', headers: { origin: oldSite, 'content-type': 'application/json' }, body: '{}' }],
  ['/contact', { method: 'POST' }],
  ['/', { method: 'OPTIONS' }],
]) {
  response = await send(oldSite + path, init);
  assert.equal(response.status, 410, oldSite + path);
  assert.equal(response.headers.get('location'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual({ ...(await response.json()) }, { error: 'GradHarbour has moved to https://gradharbour.com. Please use that address.', movedTo: live });
}
// Only that exact host: the pilot test site and look-alike hosts keep their own address.
for (const url of ['https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site/', 'https://hirebridge-ireland.akshaykumardbs1.chatgpt.site.example/',
  'https://evil-hirebridge-ireland.akshaykumardbs1.chatgpt.site/', 'https://other.chatgpt.site/']) {
  assert.equal(await movedTo(url), null, url);
}

// /api/version names the GitHub commit this build came from (server/build.mjs), so anyone can check what is live.
response = await send(home + '/api/version');
assert.equal(response.status, 200);
const version = { ...(await response.json()) };
assert.deepEqual(Object.keys(version).sort(), ['commit', 'dirty', 'facts']);
assert.ok(version.commit === null ? version.dirty === null : /^[0-9a-f]{40}$/.test(version.commit) && typeof version.dirty === 'boolean', JSON.stringify(version));
response = await send(old + '/api/version');
assert.equal(response.status, 200, '/api/version answers on workers.dev too.');

// The company WhatsApp number (GRADHARBOUR_WHATSAPP_NUMBER in wrangler.jsonc) becomes the wa.me link that the footer,
// the Contact page and the booking page show. Anything that is not a number in international format hides them.
const configured = /"GRADHARBOUR_WHATSAPP_NUMBER": "([^"]*)"/.exec(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'))?.[1];
assert.match(configured || '', /^\+[1-9]\d{7,14}$/, 'wrangler.jsonc sets the company WhatsApp number in international format, Irish or not');
for (const [number, link] of [[configured, 'https://wa.me/' + configured.slice(1)], ['+353 89 407 2044', 'https://wa.me/353894072044'],
  ['', null], [undefined, null], ['call us', null], ['+0123456789', null], ['12345', null]]) {
  response = await send(home + '/api/site-info', {}, { ...settings(home), GRADHARBOUR_WHATSAPP_NUMBER: number });
  assert.equal((await response.json()).whatsappUrl, link, String(number));
}

console.log('Site address checks passed.');
