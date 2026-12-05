import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, rm } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

// Split build for a host with its own file store (Cloudflare Workers Free plan, see docs/HOSTING.md): big files leave the
// worker so it stays under the 3 MiB compressed limit, and the worker still serves them with its own headers.
// The normal build is restored at the end, so the other checks keep testing it.
const root = new URL('../', import.meta.url);
const folder = 'dist/server/check-files';
const build = (...options) => execFileSync(process.execPath, ['server/build.mjs', ...options], { cwd: root, stdio: 'inherit' });
try {
  build(`--external-assets=${folder}`, '--site-origin=https://site.example');
  const bundle = await readFile(new URL('dist/server/index.js', root));
  assert.ok(gzipSync(bundle, { level: 9 }).length < 3 * 1024 * 1024, 'The split worker must stay under 3 MiB compressed.');
  const names = await readdir(new URL(folder + '/', root));
  assert.ok(names.includes('hero-campus.mp4') && names.includes('pdf-worker-6.5.438.mjs'), 'Big files leave the worker.');
  assert.ok(names.every((name) => !name.endsWith('.html')), 'Pages stay inside the worker.');

  const etag = '"stored-1"';
  const asked = [];
  const ASSETS = {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      asked.push(path);
      let bytes;
      try { bytes = await readFile(new URL(folder + path, root)); } catch { return new Response('Not found', { status: 404 }); }
      if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } });
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') || '');
      if (range) {
        const [start, end] = [Number(range[1]), Number(range[2])];
        return new Response(bytes.subarray(start, end + 1), { status: 206, headers: { etag, 'content-range': `bytes ${start}-${end}/${bytes.length}` } });
      }
      return new Response(request.method === 'HEAD' ? null : bytes, { headers: { etag, 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate' } });
    },
  };
  const worker = (await import(new URL('dist/server/index.js?split', root).href)).default;
  const get = (path, init = {}, env = { ASSETS }) => worker.fetch(new Request('https://site.example' + path, init), env);

  const video = await readFile(new URL(folder + '/hero-campus.mp4', root));
  let response = await get('/hero-campus.mp4');
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), video);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('etag'), etag);

  response = await get('/hero-campus.mp4', { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(response.body, null);

  response = await get('/hero-campus.mp4', { headers: { range: 'bytes=0-9' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), `bytes 0-9/${video.length}`);
  assert.equal((await response.arrayBuffer()).byteLength, 10);

  response = await get('/pdf-worker-6.5.438.mjs', { headers: { 'if-none-match': etag } });
  assert.equal(response.status, 304);
  assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');

  // Only files listed in the build are read from the store.
  asked.length = 0;
  for (const path of ['/index.js', '/server/index.js', '/check-files/hero-campus.mp4', '/missing.webp']) {
    response = await get(path);
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get('content-type'), /^text\/html/);
  }
  assert.deepEqual(asked, []);

  // Without the store, or when it lacks a file, visitors get the normal not-found page.
  assert.equal((await get('/hero-campus.mp4', {}, {})).status, 404);
  const empty = { fetch: async () => new Response('Not found', { status: 404 }) };
  assert.equal((await get('/hero-campus.mp4', {}, { ASSETS: empty })).status, 404);

  // Pages stay inside the worker and carry the site address given to the build.
  response = await get('/');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<link rel="canonical" href="https:\/\/site\.example\/">/);
} finally {
  build();
  await rm(new URL(folder + '/', root), { recursive: true, force: true });
}
console.log('static files: split build and file store checks passed');
