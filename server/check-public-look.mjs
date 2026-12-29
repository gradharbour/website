import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

// The Apple-style look of the public website (dist/apple.css), the same system as the dashboard's glass.css.
// 1. apple.css is the last stylesheet on every public page (body.gh-public), so its tokens win over the older layers.
// 2. Text and control colours meet WCAG contrast in light and dark: body and muted text 4.5:1 on the page and on
//    cards, blue link text 4.5:1, white text on the blue button 4.5:1.
// 3. No teal or green brand colour is left among the tokens or anywhere in apple.css, site-v3.css or grad-motion.css.
// 4. The logo, favicons and share image are the one blue, not teal or mint.
// 5. In a real Chrome (light and dark, desktop and phone width): site-v3.css's own dark tokens lose to apple.css, no
//    element, border, pseudo-element or drawn tick on the page computes to a teal or green, and every text link on a plain
//    background has 4.5:1 contrast. Green stays for status only.
// 6. Fit check, book call and contact: one card, not a card inside a card; card headings at most 28px; time and day chips
//    are capsules.
// 7. The fit check on a slow connection: its script comes a second late, and nothing on the page moves when it does, on every screen, upright and sideways.
const dist = new URL('../dist/', import.meta.url);
const read = (path) => readFile(new URL(path, dist), 'utf8');

const pages = [];
for (const name of (await readdir(dist)).filter((file) => file.endsWith('.html'))) {
  const html = await read(name);
  if (!/<body class="[^"]*\bgh-public\b/.test(html)) continue;
  pages.push(name);
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="\/?([^"]+)"/g)].map((match) => match[1]);
  assert.equal(sheets.at(-1), 'apple.css', `${name}: apple.css must be the last stylesheet, found ${sheets.at(-1)}`);
}
assert.ok(pages.length >= 17, `expected at least 17 public pages, found ${pages.length}`);

const css = await read('apple.css');
function block(selector) {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, `apple.css has no block for ${selector}`);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gm)].map((match) => [match[1], match[2].trim()]));
}
const light = block('body.gh-public.gh-v3');
const dark = { ...light, ...block(':root[data-theme="dark"] body.gh-public.gh-v3') };

function rgb(value) {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  assert.ok(hex, `expected a solid hex colour, found ${value}`);
  return [0, 2, 4].map((at) => parseInt(hex[1].slice(at, at + 2), 16) / 255);
}
function luminance(value) {
  const [r, g, b] = rgb(value).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
const isGreen = (value) => {
  const [r, g, b] = rgb(value).map((c) => c * 255);
  return g > r + 18 && g >= b - 10 && Math.max(r, g, b) - Math.min(r, g, b) > 25;
};

for (const [theme, t] of [['light', light], ['dark', dark]]) {
  const pairs = [
    ['--a-ink', '--a-card'], ['--a-ink', '--a-bg'], ['--a-ink', '--a-card-2'],
    ['--a-muted', '--a-card'], ['--a-muted', '--a-bg'], ['--a-muted', '--a-card-2'],
    ['--a-accent-text', '--a-card'], ['--a-accent-text', '--a-bg'], ['--a-on-accent', '--a-accent'],
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrast(t[fg], t[bg]);
    assert.ok(ratio >= 4.5, `${theme}: ${fg} ${t[fg]} on ${bg} ${t[bg]} is ${ratio.toFixed(2)}:1, needs 4.5:1`);
  }
  for (const [name, value] of Object.entries(t)) {
    if (/^#[0-9a-f]{6}$/i.test(value)) assert.ok(!isGreen(value), `${theme}: ${name} ${value} is a green or teal`);
  }
}
for (const [hex] of css.matchAll(/#[0-9a-f]{6}\b/gi)) assert.ok(!isGreen(hex), `apple.css uses ${hex}, a green or teal`);

// site-v3.css and grad-motion.css load on public pages only: no green or teal colour of any form is left in them.
const tinted = (r, g, b) => {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 5) return false;
  let h = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  const l = (max + min) / 510;
  return h >= 70 && h <= 195 && d / 255 / (1 - Math.abs(2 * l - 1)) > 0.08;
};
for (const name of ['site-v3.css', 'grad-motion.css']) {
  const text = await read(name);
  for (const match of text.matchAll(/(?:#|%23)([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-f])|rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/gi)) {
    let channels;
    if (match[1]) { const h = match[1].length <= 4 ? [...match[1]].map((c) => c + c).join('') : match[1]; channels = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }
    else channels = [match[2], match[3], match[4]].map(Number);
    assert.ok(!tinted(...channels), `${name} still uses ${match[0]}, a green or teal`);
  }
}

// The logo files: the average colour of the opaque pixels is blue, not teal (8-bit PNGs, decoded here without a library).
function averageColour(png) {
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  let at = 8, width, height, colourType, idat = [];
  while (at < png.length) {
    const size = png.readUInt32BE(at), kind = png.toString('latin1', at + 4, at + 8), data = png.subarray(at + 8, at + 8 + size);
    if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); assert.equal(data[8], 8, '8-bit PNG'); colourType = data[9]; assert.equal(data[12], 0, 'not interlaced'); }
    if (kind === 'IDAT') idat.push(data);
    at += 12 + size;
  }
  const channels = { 2: 3, 6: 4 }[colourType];
  assert.ok(channels, 'RGB or RGBA PNG');
  const raw = inflateSync(Buffer.concat(idat)), stride = width * channels, out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= channels && y ? out[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const predictor = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      out[y * stride + x] = (line[x] + predictor) & 255;
    }
  }
  const sum = [0, 0, 0]; let count = 0;
  for (let i = 0; i < out.length; i += channels) if (channels === 3 || out[i + 3] > 200) { sum[0] += out[i]; sum[1] += out[i + 1]; sum[2] += out[i + 2]; count++; }
  return sum.map((v) => Math.round(v / count));
}
for (const name of ['logo.png', 'logo-76.png', 'favicon-32.png', 'favicon-192.png', 'favicon-512.png', 'apple-touch-icon.png']) {
  const [r, g, b] = averageColour(await readFile(new URL(name, dist)));
  assert.ok(b > g + 40 && b > r + 60, `${name} is not the blue logo (average rgb ${r},${g},${b})`);
}
const ogTeal = await (async () => { const [r, g, b] = averageColour(await readFile(new URL('og-image.png', dist))); return tinted(r, g, b); })();
assert.ok(!ogTeal, 'the share image is not teal overall');
const svgPng = Buffer.from((await read('favicon.svg')).match(/base64,([A-Za-z0-9+/=]+)/)[1], 'base64');
{ const [r, g, b] = averageColour(svgPng); assert.ok(b > g + 40 && b > r + 60, `favicon.svg is not the blue logo (${r},${g},${b})`); }
assert.doesNotMatch(await read('site.webmanifest'), /#0f4d44|#f1f3f2/i, 'the app manifest colours are not teal');

// Part 5: a real Chrome over the DevTools protocol (as check-applydesk-browser.mjs). CHROME_PATH, else the usual places.
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find((path) => path && existsSync(path));
if (!chromePath) {
  if (process.env.CI) throw new Error('No Chrome found for the public look check: set CHROME_PATH.');
  console.log(`public look: apple.css last on ${pages.length} public pages; tokens, colours and logo pass; no local Chrome, so the computed colours were skipped.`);
  process.exit(0);
}
const worker = (await import(new URL('../dist/server/index.js?public-look', import.meta.url).href)).default;
let late = 0; // how many milliseconds the page's scripts take longer than the page. theme.js stands in the head and comes first
const server = createServer(async (request, response) => {
  if (late && /\.js(\?|$)/.test(request.url) && !request.url.startsWith('/theme.js')) await new Promise((resolve) => setTimeout(resolve, late));
  const answer = await worker.fetch(new Request('http://127.0.0.1' + request.url, { headers: { 'CF-Connecting-IP': '192.0.2.40' } }), {});
  response.writeHead(answer.status, Object.fromEntries(answer.headers));
  response.end(Buffer.from(await answer.arrayBuffer()));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const profile = await mkdtemp(join(tmpdir(), 'gh-public-look-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run',
  '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
// Runs in the page: teal or green computed colours (status pills excepted) and text links under 4.5:1 on a plain background.
const audit = `(() => {
  const parse = (c) => { const m = c && c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const drawn = (s) => [...(s || '').matchAll(/%23([0-9a-f]{6})|#([0-9a-f]{6})/gi)].map((m) => { const h = m[1] || m[2]; return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 }; });
  const teal = (c) => { if (!c || c.a <= 0.25) return false; const mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b), d = mx - mn; if (d < 6) return false; let h = mx === c.r ? 60 * (((c.g - c.b) / d) % 6) : mx === c.g ? 60 * ((c.b - c.r) / d + 2) : 60 * ((c.r - c.g) / d + 4); if (h < 0) h += 360; const l = (mx + mn) / 510; return h >= 85 && h <= 195 && d / 255 / (1 - Math.abs(2 * l - 1)) > 0.12; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const name = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).slice(0, 3).join('.') : '');
  const problems = [];
  for (const e of document.querySelectorAll('body *')) {
    const box = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (!box.width || !box.height || cs.visibility === 'hidden' || e.closest('[class*="status"],[class*="pill"],[data-status]')) continue;
    const found = { color: (e.textContent || '').trim() ? parse(cs.color) : null, background: parse(cs.backgroundColor) };
    if (parseFloat(cs.borderTopWidth) > 0) found.border = parse(cs.borderTopColor);
    drawn(cs.backgroundImage).forEach((c, i) => { found['picture' + i] = c; });
    for (const pseudo of ['::before', '::after']) {
      const ps = getComputedStyle(e, pseudo);
      if (ps.content === 'none' || ps.content === 'normal') continue;
      found[pseudo] = parse(ps.backgroundColor);
      drawn(ps.backgroundImage).forEach((c, i) => { found[pseudo + ' picture' + i] = c; });
    }
    for (const [part, c] of Object.entries(found)) if (teal(c)) problems.push(name(e) + ' ' + part + ' rgb(' + [c.r, c.g, c.b] + ')');
    if (e.tagName === 'A' && e.textContent.trim()) {
      let bg = null, photo = false;
      for (let n = e; n && n !== document.documentElement; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (/url\\(|image-set/.test(s.backgroundImage)) { photo = true; break; }
        const c = parse(s.backgroundColor);
        if (c && c.a > 0.5) { bg = c; break; }
      }
      if (photo) continue;
      const r = ratio(parse(cs.color), bg || { r: 255, g: 255, b: 255 });
      if (r < 4.5) problems.push(name(e) + ' link "' + e.textContent.trim().slice(0, 30) + '" contrast ' + r.toFixed(2));
    }
  }
  const body = getComputedStyle(document.body);
  return { problems: [...new Set(problems)], tokens: ['--v3-teal', '--v3-teal-soft', '--v3-card', '--glass-strong'].map((t) => body.getPropertyValue(t).trim()),
    apple: ['--a-accent-text', '--a-accent-tint', '--a-card'].map((t) => body.getPropertyValue(t).trim()) };
})()`;
try {
  let socketUrl = null;
  for (let i = 0; i < 100 && !socketUrl; i++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    try { const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); socketUrl = `ws://127.0.0.1:${port}${path}`; } catch { /* starting */ }
  }
  assert.ok(socketUrl, 'Chrome started');
  const socket = await new Promise((resolve, reject) => {
    const ws = new WebSocket(socketUrl);
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', () => reject(new Error('no connection to Chrome')), { once: true });
  });
  let next = 0;
  const waiting = new Map(), events = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); } else events.push(message);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, (message) => (message.error ? reject(new Error(method + ': ' + message.error.message)) : resolve(message.result)));
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const LAYOUT_SHIFT = ` window.__ghShifts = []; try { new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__ghShifts.push(entry); }).observe({ type: 'layout-shift', buffered: true }); } catch {}` +
    ` window.__ghShift = () => ({ total: window.__ghShifts.reduce((sum, e) => sum + e.value, 0), sources: window.__ghShifts.flatMap((e) => e.sources.map((s) => String(s.node && (s.node.className || s.node.nodeName)))) });`;
  let checked = 0;
  for (const theme of ['light', 'dark']) for (const width of [1280, 390]) for (const path of ['/', '/services', '/fit-check', '/book-call', '/faq', '/contact']) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 }, sessionId);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('hirebridge-theme', '${theme}'); } catch {}` + LAYOUT_SHIFT }, sessionId);
    events.length = 0;
    await send('Page.navigate', { url: origin + path }, sessionId);
    for (let i = 0; i < 100 && !events.some((e) => e.method === 'Page.loadEventFired' && e.sessionId === sessionId); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const { result } = await send('Runtime.evaluate', { expression: audit, returnByValue: true }, sessionId);
    const where = `${path} ${theme} ${width}px`;
    assert.ok(result.value, `${where}: the page audit ran`);
    assert.deepEqual(result.value.problems, [], `${where}: teal or faint colours`);
    assert.deepEqual(result.value.tokens.slice(0, 2), result.value.apple.slice(0, 2), `${where}: site-v3 accent tokens follow apple.css`);
    assert.equal(result.value.tokens[2], result.value.apple[2], `${where}: site-v3 card colour follows apple.css`);
    if (['/fit-check', '/book-call', '/contact'].includes(path)) {
      const { result: cards } = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
        const outer = document.querySelector('.gh-book-card, .contact-panel');
        const inner = [...outer.querySelectorAll('.contact-form, .gh-book-form, .gh-fit-card, .gh-quiz, .gh-quiz-step')].map((e) => getComputedStyle(e))
          .filter((cs) => cs.display !== 'none').map((cs) => ({ background: cs.backgroundColor, shadow: cs.boxShadow }));
        const headings = [...outer.querySelectorAll('h2')].filter((h) => h.getClientRects().length).map((h) => parseFloat(getComputedStyle(h).fontSize));
        const chips = [...document.querySelectorAll('.gh-slot-days button, .gh-slot-grid:not(.gh-soonest) button')].filter((b) => b.getClientRects().length)
          .map((b) => parseFloat(getComputedStyle(b).borderTopLeftRadius) >= b.getBoundingClientRect().height / 2 - 1);
        return { inner, headings, chips };
      })()` }, sessionId);
      for (const box of cards.value.inner) {
        assert.match(box.background, /rgba\(0, 0, 0, 0\)|transparent/, `${where}: a form inside the card has its own card background`);
        assert.equal(box.shadow, 'none', `${where}: a form inside the card has its own shadow`);
      }
      assert.ok(cards.value.headings.length, `${where}: the card has a heading`);
      for (const size of cards.value.headings) assert.ok(size <= 28, `${where}: a card heading is ${size}px, more than 28px`);
      assert.ok(cards.value.chips.every(Boolean), `${where}: time and day chips are capsules`);
    }
    if (path === '/services' && theme === 'light' && width === 1280) {
      // Audit 79: the Services photo has no teal left (the notebook and highlights were teal).
      const { result: photo } = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const out = {};
        for (const name of ['/ph-services-800.webp', '/ph-services-1600.webp']) {
          const bitmap = await createImageBitmap(await (await fetch(name)).blob());
          const canvas = new OffscreenCanvas(160, 90); const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0, 160, 90);
          const data = context.getImageData(0, 0, 160, 90).data; let teal = 0;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255, max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
            if (!d || max < .15 || d / max < .25) continue;
            const hue = (max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
            if (hue >= 85 && hue <= 195) teal++;
          }
          out[name] = teal / (160 * 90);
        }
        return out;
      })()` }, sessionId);
      for (const [name, share] of Object.entries(photo.value)) assert.ok(share < 0.005, `${name}: ${(share * 100).toFixed(1)}% of the photo is teal`);
    }
    // Audit 79: nothing jumps while the page loads (the booking times and the FAQ search used to push the page down).
    await new Promise((resolve) => setTimeout(resolve, 700));
    const { result: shift } = await send('Runtime.evaluate', { returnByValue: true, expression: 'window.__ghShift ? window.__ghShift() : null' }, sessionId);
    assert.ok(shift.value, `${where}: layout shift measured`);
    assert.ok(shift.value.total < 0.02, `${where}: the page moves while loading (layout shift ${shift.value.total.toFixed(3)}: ${shift.value.sources.join(', ')})`);
    await send('Target.closeTarget', { targetId });
    checked++;
  }
  // The fit check with its scripts a second late, as on a slow phone. Its first question keeps its room from the first paint.
  for (const theme of ['light', 'dark']) for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1024, 768], [1280, 900]]) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const run = async (expression) => { const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true }, sessionId); assert.ok(!exceptionDetails, exceptionDetails?.exception?.description); return result.value; };
    const until = async (what, expression) => { for (let i = 0; i < 200; i++) { if (await run(expression)) return; await new Promise((resolve) => setTimeout(resolve, 50)); } assert.fail(`/fit-check ${theme} ${width}x${height}: waited in vain for ${what}`); };
    await send('Page.enable', {}, sessionId);
    await send('Network.enable', {}, sessionId);
    await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 }, sessionId);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('hirebridge-theme', '${theme}'); } catch {}` + LAYOUT_SHIFT }, sessionId);
    late = 1200;
    await send('Page.navigate', { url: origin + '/fit-check' }, sessionId);
    // Places in the layout, without the slide-in of grad-motion.js, which moves nothing else.
    const measure = `(() => { const top = (css) => { let sum = 0; for (let e = document.querySelector(css); e; e = e.offsetParent) sum += e.offsetTop; return sum; };
      return { card: top('.gh-book-card'), cardHeight: document.querySelector('.gh-book-card').offsetHeight, after: top('.gh-book-after'), footer: top('footer') }; })()`;

    await until('the page', "document.querySelector('footer') && document.styleSheets.length > 5 && performance.getEntriesByName('first-contentful-paint').length");
    assert.equal(await run("document.getElementById('fit-check-form').hidden"), true, 'the script is not there yet');
    const before = await run(measure);
    await until('the first question', "!document.getElementById('fit-check-form').hidden");
    late = 0;
    await new Promise((resolve) => setTimeout(resolve, 500));
    const where = `/fit-check ${theme} ${width}x${height}, slow scripts`, shift = await run('window.__ghShift()');
    assert.deepEqual(await run(measure), before, `${where}: the card, the note below it and the footer stay where they were`);
    assert.ok(shift.total < 0.02, `${where}: the page moves while loading (layout shift ${shift.total.toFixed(3)}: ${shift.sources.join(', ')})`);
    // A visitor who comes back finds the question where they stopped, with the answer kept; "Clear my answers" starts again.
    const at = "[...document.querySelectorAll('.gh-quiz-step')].findIndex((step) => !step.hidden)", chosen = `document.querySelector('input[name="visaType"]:checked')?.value ?? ''`;
    await run(`document.querySelector('input[name="visaType"][value="I live outside Ireland"]').click(); document.getElementById('fit-next').click()`);
    assert.equal(await run(at), 2, `${where}: nobody outside Ireland is asked for Irish dates`);
    await send('Page.reload', {}, sessionId);
    await until('the question where the visitor stopped', `document.getElementById('fit-check-form') && !document.getElementById('fit-check-form').hidden && ${at} === 2`);
    assert.equal(await run(chosen), 'I live outside Ireland', `${where}: the answer is kept in this tab`);
    await run("document.getElementById('fit-restart').click()");
    assert.deepEqual([await run(at), await run(chosen)], [0, ''], `${where}: "Clear my answers" starts again`);
    // The reading takes the place of the form: no empty room stays above it.
    assert.ok(await run(`(() => { const form = document.getElementById('fit-check-form'), panel = document.getElementById('fit-result'); form.hidden = true; panel.hidden = false;
      return form.getClientRects().length === 0 && panel.getBoundingClientRect().top - panel.parentElement.getBoundingClientRect().top < 60; })()`), `${where}: the reading stands at the top of the card`);
    await send('Target.closeTarget', { targetId });
    checked++;
  }
  // Without JavaScript: the line that says so, and no empty box.
  {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
    await send('Emulation.setScriptExecutionDisabled', { value: true }, sessionId);
    events.length = 0;
    await send('Page.navigate', { url: origin + '/fit-check' }, sessionId);
    for (let i = 0; i < 100 && !events.some((e) => e.method === 'Page.loadEventFired' && e.sessionId === sessionId); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    const { root } = await send('DOM.getDocument', {}, sessionId);
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '.gh-book-card' }, sessionId);
    const { model } = await send('DOM.getBoxModel', { nodeId }, sessionId);
    assert.ok(model.height > 60 && model.height < 200, `/fit-check without JavaScript: a card of ${model.height}px for one line`);
    await send('Target.closeTarget', { targetId });
  }
  socket.close();
  console.log(`public look: apple.css last on ${pages.length} public pages; tokens, colours and logo pass; ${checked} page views in Chrome have no teal, no faint links and no layout shift`);
} finally {
  chrome.kill();
  server.close();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
