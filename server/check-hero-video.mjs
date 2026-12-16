import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// The home page campus video (dist/hero-video.js, audit item 75): a pause and play button that works by keyboard and
// screen reader, no video for people who ask for reduced motion, and no 700 KB download on phones or with data saver.
// Without the video the campus photo behind it shows, so the page looks the same.
const dist = new URL('../dist/', import.meta.url);
const html = await readFile(new URL('index.html', dist), 'utf8');
const source = await readFile(new URL('hero-video.js', dist), 'utf8');

const video = html.match(/<video\b[^>]*>[\s\S]*?<\/video>/)?.[0];
assert.ok(video, 'the home page has the campus video');
assert.doesNotMatch(video, /\bautoplay\b/, 'the video does not start by itself before the script decides');
assert.doesNotMatch(video, /<source\b|\ssrc=|\sposter=/, 'no file is named in the markup, so nothing downloads on its own');
assert.match(video, /\bpreload="none"/);
assert.match(video, /\bdata-src="\/hero-campus\.mp4"/);
assert.match(video, /\bdata-poster="\/hero-campus-poster\.webp"/);
assert.match(video, /\bhidden\b/, 'the video is hidden until the script starts it');
const button = html.match(/<button\b[^>]*class="[^"]*\bv6-video-toggle\b[^"]*"[^>]*>/)?.[0];
assert.ok(button, 'the home page has the video pause button');
assert.match(button, /type="button"/);
assert.match(button, /\bhidden\b/, 'the button shows only while there is a video to pause');
assert.match(button, /aria-label="Pause background video"/);
assert.match(html, /<script defer src="\/hero-video\.js"><\/script>/);

// Runs hero-video.js on a stand-in page. wide: a screen wider than a phone; reduce: reduced motion; saveData: data saver.
function page({ wide = true, reduce = false, saveData = false, playFails = false } = {}) {
  const media = {};
  const query = (text) => (media[text] ||= { matches: /min-width/.test(text) ? wide : /reduce/.test(text) ? reduce : false, handlers: [], addEventListener(type, fn) { if (type === 'change') this.handlers.push(fn); } });
  const el = (extra) => ({ hidden: true, attributes: {}, dataset: {}, listeners: {}, setAttribute(n, v) { this.attributes[n] = String(v); }, getAttribute(n) { return this.attributes[n] ?? null; }, removeAttribute(n) { delete this.attributes[n]; }, addEventListener(t, fn) { this.listeners[t] = fn; }, ...extra });
  const videoEl = el({ dataset: { src: '/hero-campus.mp4', poster: '/hero-campus-poster.webp' }, src: '', poster: '', paused: true, plays: 0, loads: 0,
    play() { this.plays++; if (playFails) return Promise.reject(new Error('blocked')); this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; }, load() { this.loads++; } });
  const buttonEl = el({ attributes: { 'aria-label': 'Pause background video' } });
  const document = { querySelector: (s) => (s === '.v6-video' ? videoEl : s === '.v6-video-toggle' ? buttonEl : null) };
  vm.runInNewContext(source, { document, matchMedia: query, navigator: { connection: saveData ? { saveData: true } : undefined }, Promise });
  return { video: videoEl, button: buttonEl, media, query, flush: () => new Promise((r) => setImmediate(r)) };
}

// Wide screen, motion allowed: the video loads, plays, and the button appears.
const desk = page();
await desk.flush();
assert.equal(desk.video.src, '/hero-campus.mp4');
assert.equal(desk.video.poster, '/hero-campus-poster.webp');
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

// Phones, reduced motion and data saver: nothing is downloaded, the photo stays, no button.
for (const [name, options] of [['phone', { wide: false }], ['reduced motion', { reduce: true }], ['data saver', { saveData: true }]]) {
  const p = page(options);
  await p.flush();
  assert.equal(p.video.src, '', `${name}: no video download`);
  assert.equal(p.video.poster, '', `${name}: no poster download`);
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

// The button is styled as a capsule with a visible keyboard focus ring.
const css = await readFile(new URL('apple.css', dist), 'utf8');
assert.match(css, /\.v6-video-toggle\s*\{[^}]*border-radius:\s*980px/);
assert.match(css, /\.v6-video-toggle:focus-visible\s*\{[^}]*outline:/);

console.log('Passed hero video: pause/play button with labels, reduced motion respected, no download on phones or data saver.');
