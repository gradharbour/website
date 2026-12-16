import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

// The Apple-style look of the public website (dist/apple.css), the same system as the dashboard's glass.css.
// 1. apple.css is the last stylesheet on every public page (body.gh-public), so its tokens win over the older layers.
// 2. Text and control colours meet WCAG contrast in light and dark: body and muted text 4.5:1 on the page and on
//    cards, blue link text 4.5:1, white text on the blue button 4.5:1.
// 3. No teal or green brand colour is left among the tokens or anywhere in apple.css.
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

console.log(`public look: apple.css last on ${pages.length} public pages; contrast and colour tokens pass in light and dark`);
