// An open page and a new release (dist/newer.js). Every answer of the server names the release it comes from. A page that hears of another one loads itself again, on the same place, in a moment
// in which nobody is in the middle of something, and never over words that were not saved. Played in a real Chrome on the three pages that stay open for days: Operations, the app and a
// customer's dashboard. The app's own window on a computer: server/check-apply-window.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, makeWorld, origin, worker } from '../scripts/data-world.mjs';
import { fillApp, PEOPLE } from '../scripts/app-world.mjs';

const site = await makeWorld(['use']);
await fillApp(site);

// ---------- 1 Every answer names its release ----------
const answer = (path, who) => worker.fetch(new Request(origin + path, { headers: who ? as(who) : {} }), site.env, { waitUntil() {} });
const version = await answer('/api/version'), { commit } = await version.json(), name = commit && commit.slice(0, 12);
assert.equal(version.headers.get('x-site-build'), name);
for (const [path, who, status] of [['/api/staff/app', 'owner', 200], ['/api/staff/app', '', 401], ['/api/no-such-thing', 'owner', 404]]) {
  const said = await answer(path, who);
  assert.deepEqual([said.status, said.headers.get('x-site-build')], [status, name], path);
}
assert.equal((await answer('/login')).headers.get('x-site-build'), null, 'a page is no answer');

// ---------- 2 What both kinds of pages load says nothing about how we work ----------
assert(!/desk|scrape|studio|hound|jet|\bAI\b|robot|engine|\bagent/i.test(await readFile(new URL('../dist/newer.js', import.meta.url), 'utf8')), 'customers load dist/newer.js too');

// ---------- 3 The pages ----------
let build = 'release-a';
const live = { fetch: async (request, env, ctx) => {
  const said = await worker.fetch(request, env, ctx), headers = new Headers(said.headers);
  if (headers.has('x-site-build') || new URL(request.url).pathname.startsWith('/api/')) headers.set('x-site-build', build);
  return new Response(said.body, { status: said.status, headers });
} };
const browser = await openBrowser('new-release', { worker: live, env: site.env, people: { owner: as('owner'), customer: as(PEOPLE[0].id) } });
if (browser) {
  const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
  const pages = await Promise.all([['owner', '/staff#customers'], ['owner', '/staff/app#customers'], ['customer', '/dashboard#applications']].map(async ([who, path]) => ({ path, page: await browser.open(who, path) })));
  const all = (run) => Promise.all(pages.map(run)), code = (text) => all(({ page }) => page.run(text + '; 1'));
  const later = (minutes) => code(`globalThis.real ??= Date.now.bind(Date); Date.now = () => real() + ${minutes} * 60000`);
  const ready = () => all(async ({ page }) => { await page.until("document.readyState === 'complete' && !document.querySelector('.is-filling, .is-coming')", 'the page'); await page.quiet(); await page.run('globalThis.stays = true; 1'); });
  const asks = () => code("dispatchEvent(new Event('online'))"); // the page's own question for news, now
  const stays = async (why) => { await asks(); await wait(8500); for (const { path, page } of pages) assert.equal(await page.run('globalThis.stays === true'), true, path + ': ' + why); };
  const goes = async (why) => { const from = Date.now(); await all(({ path, page }) => page.until('globalThis.stays === undefined', path + ': ' + why, 12000)); const took = Date.now() - from; await all(({ path, page }) => page.until("document.readyState === 'complete'", path)); for (const { path, page } of pages) assert.equal(await page.run('location.pathname + location.hash'), path, 'the same place'); await ready(); return took; };
  const places = () => all(async (one) => { one.path = await one.page.run('location.pathname + location.hash'); });
  await ready(); await places();
  await stays('the same release answers, so nothing happens');

  // Somebody wrote half a sentence and went for a coffee. Two minutes without a touch are enough for a page on which nothing waits.
  await code(`const one = document.createElement('textarea'); one.id = 'made-up'; document.body.append(one); one.value = 'Half a sentence'; one.dispatchEvent(new Event('input', { bubbles: true }))`);
  build = 'release-b'; await later(3); await stays('words that were not saved');
  assert.deepEqual(await all(({ page }) => page.run("document.getElementById('made-up').value")), pages.map(() => 'Half a sentence'));
  await code("document.getElementById('made-up').value = ''"); await goes('nobody is in the middle of something any more');

  // A window stands open: somebody may be reading there, for ten minutes at most.
  build = 'release-c'; await later(40); await code("dispatchEvent(new Event('pointerdown')); const one = document.createElement('dialog'); one.textContent = 'To read'; document.body.append(one); one.showModal()");
  await later(43); await stays('somebody reads in a window'); await later(51); await goes('nobody touched it for eleven minutes');

  // Somebody presses, looks at something else and comes back. After half a minute they go on where they were; after a minute and a half the page is the new one at once, although
  // the two minutes without a touch are not over.
  const press = "dispatchEvent(new Event('pointerdown'));";
  const away = (now, first = '') => code(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => globalThis.away }); ${first} globalThis.away = ${now}; document.dispatchEvent(new Event('visibilitychange'))`);
  build = 'release-d'; await later(80); await away(true, press); await later(80.5); await away(false); await stays('away for half a minute only');
  await later(81); await away(true, press); await later(82.5); await away(false);
  const took = await goes('somebody came back'); assert.ok(took < 3000, 'at once: ' + took + ' ms');

  // Who comes back and goes on at once is not disturbed when the page hears of the release a moment later.
  await later(90); await away(true, press); await later(91.5); await away(false); await code(press); build = 'release-e'; await stays('somebody came back and goes on');
  await later(95); await goes('and then nobody touched it');

  // While a release goes out, the old one and the new one answer in turn: no page loads itself again and again.
  build = 'release-d'; await later(98); await stays('once in five minutes at most');
  assert.deepEqual(pages.flatMap(({ page }) => page.problems), [], 'no error on the pages');
  await browser.close();
}
console.log('PASS an open page goes over to a new release by itself, never over words that were not saved, and not twice in five minutes');
process.exit(0);
