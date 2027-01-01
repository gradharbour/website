import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// One address per script (QA 17 Dec H1). A browser runs a module once per address, so /staff.js?v=<hash> (named by the
// page) and /staff.js (named by an import) ran the same script twice: every click on the staff console sent two
// requests. server/build.mjs now names every local import with the same ?v=<hash> the pages use. This check reads the
// built worker's files and fails when a script is named by two different addresses, or an import has no hash.
const root = new URL('../', import.meta.url);
const built = await readFile(new URL('dist/server/index.js', root), 'utf8');
const last = built.slice(built.lastIndexOf('export default createWorker(new Map(') + 'export default createWorker(new Map('.length).trim();
const assets = new Map(JSON.parse(last.replace(/\)\);\s*$/, '')));
const hashOf = (name) => assets.get('/' + name)?.hash;
const text = (entry) => (entry.binary || entry.external ? '' : entry.content);

// Every address each local script is named by, and who names it.
const named = new Map();
const note = (name, address, by) => {
  if (!named.has(name)) named.set(name, new Map());
  const list = named.get(name);
  list.set(address, [...(list.get(address) || []), by]);
};
const LOCAL = /^(?:\.?\/)?([A-Za-z0-9._-]+\.m?js)(\?v=[0-9a-f]+)?$/;
let imports = 0;
let pages = 0;
for (const [path, entry] of assets) {
  const body = text(entry);
  if (/\.m?js$/.test(path)) {
    // import('/staff-contacts.js') as well: a screen of Operations that is read when it is opened. The PDF reader has its version in its name.
    for (const match of body.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\1/g)) {
      const found = LOCAL.exec(match[2]);
      if (/^\/pdf-reader-[\d.]+\.mjs$/.test(match[2])) continue;
      if (!found || !assets.has('/' + found[1])) continue;
      imports += 1;
      assert.equal(match[2], `/${found[1]}?v=${hashOf(found[1])}`, `${path} imports ${match[2]}: an import must name /${found[1]} with its content hash`);
      note(found[1], match[2], path);
    }
  } else if (entry.type.startsWith('text/html')) {
    pages += 1;
    for (const match of body.matchAll(/<(?:script\b[^>]*\bsrc|link rel="modulepreload" href)="([^"]+)"/g)) {
      const found = LOCAL.exec(match[1]);
      if (found && assets.has('/' + found[1])) note(found[1], match[1].replace(/^(?!\/)/, '/'), path);
    }
  }
}
assert.ok(imports >= 50, `the site's scripts import each other (${imports} imports found)`);
assert.ok(pages >= 15, 'the built pages are read');
for (const [name, list] of named) {
  assert.equal(list.size, 1, `${name} is named by ${list.size} addresses, so it would run ${list.size} times: ${JSON.stringify(Object.fromEntries(list))}`);
}

// The three staff scripts from the QA report: the page and the importing scripts use one address each. staff.js was the third one that
// another script imported (the support rows, for "All in one"); those rows are in staff-support.js now, which both import (QA 23 Dec 2026).
for (const name of ['staff.js', 'staff-whatsapp.js', 'staff-views.js']) {
  const list = named.get(name);
  assert.ok(list, `${name} is used`);
  const [address, by] = [...list][0];
  assert.equal(address, `/${name}?v=${hashOf(name)}`);
  assert.ok(by.includes('/staff.html'), `${name} is loaded by the staff page`);
  assert.equal(by.some((file) => file.endsWith('.js')), name !== 'staff.js', `${name} and the scripts that import it`);
}
const support = [...named.get('staff-support.js')][0];
assert.deepEqual([support[0], support[1].filter((by) => by.endsWith('.js')).sort()], [`/staff-support.js?v=${hashOf('staff-support.js')}`, ['/staff-inbox.js', '/staff.js']]);

// The two pages behind the log-in name every script they start with, so the browser asks for all of them at once instead of one step of
// imports after the other. A screen that is read when it is opened is not among them, nor on the page: import() in staff.js names it.
const importsOf = (name) => [...text(assets.get('/' + name)).matchAll(/(?:\bfrom\s*|\bimport\s*)['"]\/([A-Za-z0-9._-]+\.m?js)\?v=/g)].map((match) => match[1]);
const startOf = (page) => {
  const html = text(assets.get('/' + page));
  const scripts = [...html.matchAll(/<script type="module" src="\/?([A-Za-z0-9._-]+)\?v=/g)].map((match) => match[1]);
  const preloaded = [...html.matchAll(/<link rel="modulepreload" href="\/([A-Za-z0-9._-]+)\?v=/g)].map((match) => match[1]);
  const tree = new Set(scripts);
  for (const name of tree) importsOf(name).forEach((other) => tree.add(other));
  assert.deepEqual([...scripts, ...preloaded].sort(), [...tree].sort(), page + ' names each script it starts with once');
  assert.ok(html.indexOf('modulepreload') < html.indexOf('<script type="module"'), 'before the first of them runs');
  return tree;
};
const [customerStart, staffStart] = ['dashboard.html', 'staff.html'].map(startOf);
assert.ok(customerStart.has('portal-shared.js') && ![...customerStart].some((name) => name.startsWith('staff-')), 'no script of the team on the page of the customer');
const LATER = ['staff-questions.js', 'staff-add-computer.js', 'staff-customer-list.js', 'staff-outreach-start.js', 'staff-outreach-kit.js', 'staff-contacts.js', 'staff-settings.js', 'staff-canvas.js', 'staff-canvas-model.js', 'staff-workflow.js', 'staff-automations.js', 'staff-control.js', 'staff-control-runs.js', 'staff-engine-sheet.js', 'staff-writer-rules.js', 'staff-cv-sample.js', 'staff-start.js', 'staff-setting-box.js', 'staff-cv-templates.js', 'staff-cv-read.js', 'staff-pdf-lines.js', 'staff-cv-layout.js', 'staff-cv-draw.js', 'staff-cv-pages.js', 'staff-cv-formats.js', 'staff-activity.js', 'staff-computers.js', 'staff-outreach.js', 'staff-outreach-upload.js',
  'staff-jobs-found.js', 'staff-jobs-board.js', 'staff-jobs-search.js', 'staff-jobs-rows.js', 'staff-jobs-fits.js', 'staff-jobs-one.js', 'staff-jobs-people.js', 'staff-jobs-keep.js', 'staff-jobs-ask.js', 'staff-jobs-employers.js', 'staff-jobs-score.js', 'staff-filter-row.js', 'staff-data.js', 'staff-data-list.js', 'staff-data-one.js', 'staff-mailings.js', 'staff-mailing-write.js'];
for (const name of LATER) assert.ok(assets.has('/' + name) && !staffStart.has(name), name + ' is read when its tab is opened');
assert.deepEqual([...text(assets.get('/staff.js')).matchAll(/\bimport\('\/([\w-]+\.js)\?v=/g)].map((match) => match[1]).sort(),
  ['staff-activity.js', 'staff-automations.js', 'staff-computers.js', 'staff-contacts.js', 'staff-control.js', 'staff-data.js', 'staff-jobs-found.js', 'staff-mailings.js', 'staff-outreach.js', 'staff-settings.js', 'staff-team-email.js', 'staff-workflow.js']);

// The hash in an import is the hash of the file as served, so the year-long cache rule in the worker applies to it.
// (The team's own scripts are for the team alone: check-team-only.mjs.)
const worker = (await import(new URL('dist/server/index.js?module-urls', root).href)).default;
const response = await worker.fetch(new Request(`https://gradharbour.com/portal-shared.js?v=${hashOf('portal-shared.js')}`), {});
assert.equal(response.status, 200);
assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');

// A screen whose script does not come says so and has "Try again"; it is never an empty page. Real source of staff.js, with a stand-in for import().
{
  const { openPage } = await import('../scripts/page-probe.mjs');
  const page = await openPage({ html: ['contacts', 'settings'], modules: ['portal-shared.js'], fetch: async () => Response.json({ user: null }) });
  const { byId, node, tell, button, api, underWay } = page.modules.portalShared;
  const source = (await readFile(new URL('dist/staff.js', root), 'utf8')).replace(/\r/g, '');
  const part = source.slice(source.indexOf('const LATER = {'), source.indexOf('async function init()')).replace(/\bimport\(/g, 'load(');
  let [lost, reloads] = [true, 0];
  const read = [];
  const load = async (name) => { if (lost) throw new TypeError('Failed to fetch dynamically imported module: ' + name); read.push(name); };
  const openScreen = new Function('byId', 'node', 'tell', 'button', 'api', 'underWay', 'location', 'load', part + ';return openScreen;')(byId, node, tell, button, api, underWay, { reload: () => { reloads += 1; } }, load);
  const said = (name) => page.document.getElementById(name).querySelectorAll('.portal-feedback').filter((item) => !item.hidden).map((item) => item.textContent.trim());
  const asked = [];
  page.document.addEventListener('gh:open-contact', (event) => asked.push(event.detail.email));
  page.document.dispatchEvent(new CustomEvent('gh:open-contact', { detail: { email: 'ann@example.com' } }));
  for (const name of ['contacts', 'settings']) {
    await openScreen(name);
    assert.deepEqual(said(name), ['This screen could not be opened. Check your connection. Try again'], name);
  }
  // It fails again while the site answers: some browsers keep a failed script as failed, so the page is loaded anew.
  page.button('Try again').click();
  await page.settle();
  assert.deepEqual([reloads, said('contacts').length, read], [1, 1, []]);
  lost = false;
  for (const name of ['contacts', 'settings']) {
    page.button('Try again', page.document.getElementById(name)).click();
    await page.settle();
    assert.deepEqual(said(name), [], name);
  }
  assert.deepEqual([reloads, read, asked], [1, ['/staff-contacts.js', '/staff-settings.js', '/staff-automations.js'], ['ann@example.com', 'ann@example.com']], 'the person who was asked for meanwhile is opened');
}

console.log(`module urls: ${imports} imports and ${pages} pages name ${named.size} scripts with one hashed address each`);
