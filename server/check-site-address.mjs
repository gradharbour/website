import assert from 'node:assert/strict';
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

console.log('Site address checks passed.');
