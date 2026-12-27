import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';

// Light or dark (dist/theme.js): the visitor's own pick with the toggle wins and is kept for the next page and other tabs.
// With nothing picked, the page follows the phone or computer setting (prefers-color-scheme) and follows it when it changes.
// The browser bar colour (theme-color) is the Apple grey in light and black in dark, never the old mint or green-black.
const source = await readFile(new URL('../dist/theme.js', import.meta.url), 'utf8');
const LIGHT = '#f2f2f7';
const DARK = '#000000';

// Runs theme.js on a stand-in page with one toggle button and the two theme-color tags. deviceDark is the device setting.
function page({ stored = null, deviceDark = false } = {}) {
  const store = new Map(stored === null ? [] : [['hirebridge-theme', stored]]);
  const listeners = { document: {}, window: {}, media: [] };
  const metas = [LIGHT, DARK].map((content) => ({ content, setAttribute(name, value) { this[name] = value; } }));
  const label = { textContent: '' };
  const button = {
    hidden: true, attributes: {}, onClick: null, querySelector: () => label,
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, handler) { if (type === 'click') this.onClick = handler; },
  };
  const document = {
    documentElement: { dataset: {} },
    querySelector: (selector) => selector === 'meta[name="theme-color"]' ? metas[0] : null,
    querySelectorAll: (selector) => selector === '[data-theme-toggle]' ? [button] : selector === 'meta[name="theme-color"]' ? metas : [],
    addEventListener: (type, handler) => { listeners.document[type] = handler; },
  };
  const media = { get matches() { return deviceDark; }, addEventListener: (type, handler) => { if (type === 'change') listeners.media.push(handler); } };
  vm.runInNewContext(source, {
    document,
    window: { addEventListener: (type, handler) => { listeners.window[type] = handler; } },
    localStorage: { getItem: (name) => store.get(name) ?? null, setItem: (name, value) => store.set(name, String(value)) },
    matchMedia: (query) => /prefers-color-scheme:\s*dark/.test(query) ? media : { matches: false, addEventListener() {} },
  });
  listeners.document.DOMContentLoaded();
  const setDevice = (dark) => { deviceDark = dark; for (const handler of listeners.media) handler({ matches: dark }); };
  return { theme: () => document.documentElement.dataset.theme, metas, label, button, store, listeners, setDevice };
}
const colours = (p) => p.metas.map((meta) => meta.content);

// Nothing picked: a device set to dark opens dark, a device set to light opens light, and the bar colour matches.
const darkDevice = page({ deviceDark: true });
assert.equal(darkDevice.theme(), 'dark');
assert.deepEqual(colours(darkDevice), [DARK, DARK]);
assert.deepEqual([darkDevice.label.textContent, darkDevice.button.attributes['aria-label'], darkDevice.button.hidden], ['Light', 'Switch to light mode', false]);
const lightDevice = page({ deviceDark: false });
assert.equal(lightDevice.theme(), 'light');
assert.deepEqual(colours(lightDevice), [LIGHT, LIGHT]);
assert.equal(lightDevice.label.textContent, 'Dark');

// Nothing picked and the device setting changes while the page is open: the page follows it.
lightDevice.setDevice(true);
assert.equal(lightDevice.theme(), 'dark');
lightDevice.setDevice(false);
assert.equal(lightDevice.theme(), 'light');

// Picking dark keeps it, on this page and the next one, even on a device set to light; the device change is then ignored.
lightDevice.button.onClick();
assert.deepEqual([lightDevice.theme(), lightDevice.store.get('hirebridge-theme'), lightDevice.metas[0].content, lightDevice.label.textContent], ['dark', 'dark', DARK, 'Light']);
lightDevice.setDevice(false);
assert.equal(lightDevice.theme(), 'dark', 'a picked theme is not changed by the device setting');
assert.equal(page({ stored: 'dark', deviceDark: false }).theme(), 'dark');

// Picking light keeps it, even on a device set to dark.
lightDevice.button.onClick();
assert.deepEqual([lightDevice.theme(), lightDevice.store.get('hirebridge-theme')], ['light', 'light']);
assert.equal(page({ stored: 'light', deviceDark: true }).theme(), 'light');

// A stored value that is neither counts as nothing picked; the choice cleared in another tab falls back to the device.
assert.equal(page({ stored: 'blue', deviceDark: false }).theme(), 'light');
assert.equal(page({ stored: 'blue', deviceDark: true }).theme(), 'dark');
const other = page({ stored: 'dark', deviceDark: false });
other.listeners.window.storage({ key: 'hirebridge-theme', newValue: null });
assert.equal(other.theme(), 'light');
other.listeners.window.storage({ key: 'hirebridge-theme', newValue: 'dark' });
assert.equal(other.theme(), 'dark');

// The circle effect: hirebridge.css has it, for the whole page at once, and theme.js skips it with reduced motion.
const css = await readFile(new URL('../dist/hirebridge.css', import.meta.url), 'utf8');
assert.match(css, /html\.theme-wipe::view-transition-new\(root\) \{ animation: theme-wipe /);
assert.match(css, /html\.theme-wipe \*[^{]*\{ view-transition-name: none !important; transition: none !important; \}/);
assert.match(source, /startViewTransition && !matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches\) wipe\(button, flip\);\s*else flip\(\);/);

// Every page that loads theme.js carries the two theme-color tags (light and dark), and no page keeps the old colours.
const dist = new URL('../dist/', import.meta.url);
let pages = 0;
for (const name of (await readdir(dist)).filter((file) => file.endsWith('.html'))) {
  const html = await readFile(new URL(name, dist), 'utf8');
  assert.doesNotMatch(html, /#f5faf8|#fffdf7|#101b17/i, `${name}: an old mint or green-black theme colour is left`);
  if (!/<script src="\/?theme\.js"><\/script>/.test(html)) continue;
  pages++;
  assert.match(html, new RegExp(`<meta name="theme-color" content="${LIGHT}" media="\\(prefers-color-scheme: light\\)">`), `${name}: light theme-color tag`);
  assert.match(html, new RegExp(`<meta name="theme-color" content="${DARK}" media="\\(prefers-color-scheme: dark\\)">`), `${name}: dark theme-color tag`);
}
assert.ok(pages >= 17, `expected theme.js on at least 17 pages, found ${pages}`);
assert.doesNotMatch(source, /#f5faf8|#fffdf7|#101b17/i);

console.log(`Passed theme: follows the device when nothing is picked, the visitor's pick wins and is kept; theme-color tags on ${pages} pages.`);
