import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import vm from 'node:vm';

// The home page campus video (dist/hero-video.js, audit item 75): a pause and play button that works by keyboard and
// screen reader, no video and no download for people who ask for reduced motion or data saver, and on phones a smaller
// upright cut of the same video. The still behind it is the video's first frame, so nothing jumps when it starts.
const dist = new URL('../dist/', import.meta.url);
const html = await readFile(new URL('index.html', dist), 'utf8');
const source = await readFile(new URL('hero-video.js', dist), 'utf8');

const video = html.match(/<video\b[^>]*>[\s\S]*?<\/video>/)?.[0];
assert.ok(video, 'the home page has the campus video');
assert.doesNotMatch(video, /\bautoplay\b/, 'the video does not start by itself before the script decides');
assert.doesNotMatch(video, /<source\b|\ssrc=|\sposter=/, 'no file is named in the markup, so nothing downloads on its own');
assert.match(video, /\bpreload="none"/);
assert.match(video, /\bdata-src="\/hero-campus\.mp4"/);
assert.match(video, /\bdata-src-phone="\/hero-campus-phone\.mp4"/, 'phones get their own cut');
assert.match(video, /\bmuted\b[^>]*\bplaysinline\b/, 'phones only play a silent video inside the page');
const still = html.match(/<picture class="v6-media">[\s\S]*?<\/picture>/)?.[0] || '';
assert.match(still, /<source media="\(max-width: 720px\)"[^>]*srcset="\/hero-campus-phone\.webp"/, 'the phone still is the phone cut\'s first frame');
assert.match(still, /<img src="\/hero-campus-poster\.webp"[^>]*fetchpriority="high"/, 'the wide still is the wide video\'s first frame');
const size = async (name) => (await stat(new URL(name, dist))).size;
assert.ok(await size('hero-campus-phone.mp4') < 400_000, 'the phone video stays under 400 KB');
assert.ok(await size('hero-campus-phone.webp') < 40_000, 'the phone still stays under 40 KB');
assert.match(video, /\bhidden\b/, 'the video is hidden until the script starts it');
const button = html.match(/<button\b[^>]*class="[^"]*\bv6-video-toggle\b[^"]*"[^>]*>/)?.[0];
assert.ok(button, 'the home page has the video pause button');
assert.match(button, /type="button"/);
assert.match(button, /\bhidden\b/, 'the button shows only while there is a video to pause');
assert.match(button, /aria-label="Pause background video"/);
// Right after the button and async, so the video starts without waiting for the rest of the page.
assert.match(html, /v6-video-toggle[\s\S]{0,250}<script async src="\/hero-video\.js"><\/script>/);

// Runs hero-video.js on a stand-in page. phone: a phone screen; reduce: reduced motion; saveData: data saver.
function page({ phone = false, reduce = false, saveData = false, playFails = false } = {}) {
  const media = {};
  const query = (text) => (media[text] ||= { matches: /max-width: 720px/.test(text) ? phone : /reduce/.test(text) ? reduce : false, handlers: [], addEventListener(type, fn) { if (type === 'change') this.handlers.push(fn); } });
  const el = (extra) => ({ hidden: true, attributes: {}, dataset: {}, listeners: {}, setAttribute(n, v) { this.attributes[n] = String(v); }, getAttribute(n) { return this.attributes[n] ?? null; }, removeAttribute(n) { delete this.attributes[n]; }, addEventListener(t, fn) { this.listeners[t] = fn; }, ...extra });
  const videoEl = el({ dataset: { src: '/hero-campus.mp4', srcPhone: '/hero-campus-phone.mp4' }, parentElement: {}, src: '', paused: true, plays: 0, blocked: playFails,
    play() { this.plays++; if (this.blocked) return Promise.reject(new Error('blocked')); this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; } });
  const buttonEl = el({ attributes: { 'aria-label': 'Pause background video' } });
  const on = {};
  let seen;
  const document = { hidden: false, addEventListener(type, fn) { on[type] = fn; }, querySelector: (s) => (s === '.v6-video' ? videoEl : s === '.v6-video-toggle' ? buttonEl : null) };
  vm.runInNewContext(source, { document, matchMedia: query, navigator: { connection: saveData ? { saveData: true } : undefined }, Promise,
    IntersectionObserver: class { constructor(fn) { seen = (isIntersecting) => fn([{ isIntersecting }]); } observe() {} } });
  return { on, seen: (v) => seen(v), video: videoEl, button: buttonEl, media, query, flush: () => new Promise((r) => setImmediate(r)) };
}

// Wide screen, motion allowed: the video loads, plays, and the button appears.
const desk = page();
await desk.flush();
assert.equal(desk.video.src, '/hero-campus.mp4');
assert.equal(desk.video.hidden, false);
assert.equal(desk.video.plays, 1);
assert.equal(desk.button.hidden, false);
assert.equal(desk.button.attributes['aria-label'], 'Pause background video');
assert.equal(desk.button.attributes['aria-pressed'], undefined, 'the label says what the button does; no pressed state');

// The button pauses and plays again, and its label follows (Enter and Space work because it is a real button).
desk.button.listeners.click();
assert.equal(desk.video.paused, true);
assert.equal(desk.button.attributes['aria-label'], 'Play background video');
assert.equal(desk.button.dataset.state, 'paused');
desk.button.listeners.click();
await desk.flush();
assert.equal(desk.video.paused, false);
assert.equal(desk.button.attributes['aria-label'], 'Pause background video');
assert.equal(desk.button.dataset.state, 'playing');

// Reduced motion switched on while it plays: the video stops and hides, the button goes.
desk.query('(prefers-reduced-motion: reduce)').matches = true;
for (const fn of desk.query('(prefers-reduced-motion: reduce)').handlers) fn();
assert.equal(desk.video.paused, true);
assert.equal(desk.video.hidden, true);
assert.equal(desk.button.hidden, true);

// A phone plays the phone cut, with the same button.
const small = page({ phone: true });
await small.flush();
assert.equal(small.video.src, '/hero-campus-phone.mp4');
assert.equal(small.video.hidden, false);
assert.equal(small.button.hidden, false);

// Turned to a wide screen it changes to the wide file.
small.query('(max-width: 720px)').matches = false;
for (const fn of small.query('(max-width: 720px)').handlers) fn();
await small.flush();
assert.equal(small.video.src, '/hero-campus.mp4');
assert.equal(small.video.hidden, false);

// Out of sight it rests, back in sight it plays; paused by the visitor it stays paused, whatever they press or scroll.
small.seen(false);
assert.equal(small.video.paused, true);
small.seen(true);
await small.flush();
assert.equal(small.video.paused, false);
small.button.listeners.click();
small.seen(false);
small.seen(true);
small.on.touchend();
small.on.visibilitychange();
await small.flush();
assert.equal(small.video.paused, true, 'a visitor who paused it keeps it paused');

// Reduced motion and data saver: nothing is downloaded, the still stays, no button, also after a touch.
for (const [name, options] of [['reduced motion', { reduce: true }], ['data saver', { saveData: true }]]) {
  const p = page(options);
  await p.flush();
  p.on.touchend();
  await p.flush();
  assert.equal(p.video.src, '', `${name}: no video download`);
  assert.equal(p.video.hidden, true, `${name}: the photo shows`);
  assert.equal(p.button.hidden, true, `${name}: no button`);
  assert.equal(p.video.plays, 0, `${name}: nothing plays`);
}

// A browser that blocks playing: the video stays hidden behind the photo and no button is offered.
const blocked = page({ playFails: true });
await blocked.flush();
await blocked.flush();
assert.equal(blocked.video.hidden, true);
assert.equal(blocked.button.hidden, true);
// Phones in low power mode allow it once the visitor touches the page.
blocked.video.blocked = false;
blocked.on.touchend();
await blocked.flush();
assert.equal(blocked.video.hidden, false);
assert.equal(blocked.button.hidden, false);

// The button is styled as a capsule with a visible keyboard focus ring.
const css = await readFile(new URL('apple.css', dist), 'utf8');
assert.match(css, /\.v6-video-toggle\s*\{[^}]*border-radius:\s*980px/);
assert.match(css, /\.v6-video-toggle:focus-visible\s*\{[^}]*outline:/);

console.log('Passed hero video: pause/play button with labels, a phone cut on phones, reduced motion and data saver respected.');
