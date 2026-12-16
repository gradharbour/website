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
  // Like Cloudflare's file store: it answers a byte-range request with the whole file.
  const ASSETS = {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      asked.push(path);
      let bytes;
      try { bytes = await readFile(new URL(folder + path, root)); } catch { return new Response('Not found', { status: 404 }); }
      if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } });
      return new Response(request.method === 'HEAD' ? null : bytes, { headers: { etag, 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate' } });
    },
  };
  // A file store that answers byte ranges itself is passed through.
  const rangedStore = {
    async fetch(request) {
      const bytes = await readFile(new URL(folder + new URL(request.url).pathname, root));
      const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range'));
      return new Response(bytes.subarray(Number(start), Number(end) + 1), { status: 206, headers: { etag, 'content-range': `bytes ${start}-${end}/${bytes.length}` } });
    },
  };
  const worker = (await import(new URL('dist/server/index.js?split', root).href)).default;
  const get = (path, init = {}, env = { ASSETS }) => worker.fetch(new Request('https://site.example' + path, init), env);

  const video = await readFile(new URL(folder + '/hero-campus.mp4', root));
  let response = await get('/hero-campus.mp4');
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), video);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=86400', 'video from the file store: kept a day (check-asset-cache.mjs)');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.equal(response.headers.get('etag'), etag);

  response = await get('/hero-campus.mp4', { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(response.body, null);

  await checkRanges(get, video, etag);
  response = await get('/hero-campus.mp4', { headers: { range: 'bytes=0-9' } }, { ASSETS: rangedStore });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), `bytes 0-9/${video.length}`);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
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

// The normal build keeps the video inside the worker and answers byte ranges the same way.
{
  const worker = (await import(new URL('dist/server/index.js?normal', root).href)).default;
  const get = (path, init = {}) => worker.fetch(new Request('https://site.example' + path, init), {});
  const video = await readFile(new URL('dist/hero-campus.mp4', root));
  const response = await get('/hero-campus.mp4');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), video);
  await checkRanges(get, video);
}
console.log('static files: split build, file store and byte range checks passed');

// iPhone Safari asks for "bytes=0-1" first and plays the video only after a 206 answer.
async function checkRanges(get, video, etag) {
  const size = video.length;
  const part = async (range, extra = {}) => {
    const response = await get('/hero-campus.mp4', { headers: { range, ...extra } });
    return { response, bytes: Buffer.from(await response.arrayBuffer()) };
  };
  for (const [range, start, end] of [['bytes=0-1', 0, 1], ['bytes=100-', 100, size - 1], ['bytes=-500', size - 500, size - 1], [`bytes=${size - 10}-${size + 99}`, size - 10, size - 1]]) {
    const { response, bytes } = await part(range);
    assert.equal(response.status, 206, range);
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${size}`, range);
    assert.equal(response.headers.get('content-type'), 'video/mp4', range);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', range);
    if (etag) assert.equal(response.headers.get('etag'), etag, range);
    assert.deepEqual(bytes, video.subarray(start, end + 1), range);
  }
  for (const range of [`bytes=${size}-`, 'bytes=-0']) {
    const { response } = await part(range);
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('content-range'), `bytes */${size}`, range);
  }
  // Ranges this worker does not cut, and an If-Range for an older file, get the whole file.
  for (const [range, extra] of [['bytes=10-5'], ['bytes=0-1,5-6'], ['items=0-1'], ['bytes=0-1', { 'if-range': '"older"' }]]) {
    const { response, bytes } = await part(range, extra);
    assert.equal(response.status, 200, range);
    assert.equal(bytes.length, size, range);
  }
  if (etag) assert.equal((await part('bytes=0-1', { 'if-range': etag })).response.status, 206);
}
