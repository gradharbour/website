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
    for (const match of body.matchAll(/(?:\bfrom\s*|\bimport\s*)(['"])([^'"\n]+)\1/g)) {
      const found = LOCAL.exec(match[2]);
      if (!found || !assets.has('/' + found[1])) continue;
      imports += 1;
      assert.equal(match[2], `/${found[1]}?v=${hashOf(found[1])}`, `${path} imports ${match[2]}: an import must name /${found[1]} with its content hash`);
      note(found[1], match[2], path);
    }
  } else if (entry.type.startsWith('text/html')) {
    pages += 1;
    for (const match of body.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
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
assert.deepEqual([support[0], support[1].sort()], [`/staff-support.js?v=${hashOf('staff-support.js')}`, ['/staff-inbox.js', '/staff.js']]);

// The hash in an import is the hash of the file as served, so the year-long cache rule in the worker applies to it.
// (The team's own scripts are for the team alone: check-team-only.mjs.)
const worker = (await import(new URL('dist/server/index.js?module-urls', root).href)).default;
const response = await worker.fetch(new Request(`https://gradharbour.com/portal-shared.js?v=${hashOf('portal-shared.js')}`), {});
assert.equal(response.status, 200);
assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');

console.log(`module urls: ${imports} imports and ${pages} pages name ${named.size} scripts with one hashed address each`);
