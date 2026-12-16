import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The Apple-style look of the staff Operations page and the customer dashboard (dist/glass.css, master prompt Phase 1).
// 1. glass.css is the last stylesheet on both pages, so its tokens win over the older layers.
// 2. Text and control colours meet WCAG contrast in light and dark: body text 4.5:1, filled button text 4.5:1,
//    tinted links 4.5:1 on cards.
// 3. No teal or green brand colour is left among the tokens: green belongs to status chips only.
const read = (path) => readFile(new URL('../dist/' + path, import.meta.url), 'utf8');

for (const page of ['staff.html', 'dashboard.html']) {
  const html = await read(page);
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="\/?([^"]+)"/g)].map((match) => match[1]);
  assert.equal(sheets.at(-1), 'glass.css', `${page}: glass.css must be the last stylesheet, found ${sheets.at(-1)}`);
}

const css = await read('glass.css');
function block(selector) {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, `glass.css has no block for ${selector}`);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gm)].map((match) => [match[1], match[2].trim()]));
}
const light = block('body.customer-page.dash');
const dark = { ...light, ...block(':root[data-theme="dark"] body.customer-page.dash') };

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

for (const [theme, t] of [['light', light], ['dark', dark]]) {
  const pairs = [
    ['--ink', '--g-card'], ['--ink', '--g-bg'], ['--muted', '--g-card'], ['--muted', '--g-bg'],
    ['--g-accent-text', '--g-card'], ['--g-on-accent', '--g-accent'], ['--g-selected-ink', '--g-selected'],
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrast(t[fg], t[bg]);
    assert.ok(ratio >= 4.5, `${theme}: ${fg} ${t[fg]} on ${bg} ${t[bg]} is ${ratio.toFixed(2)}:1, needs 4.5:1`);
  }
  for (const [name, value] of Object.entries(t)) {
    const hex = value.match(/^#([0-9a-f]{6})$/i);
    if (!hex) continue;
    const [r, g, b] = rgb(value).map((c) => c * 255);
    assert.ok(!(g > r + 18 && g >= b - 10 && Math.max(r, g, b) - Math.min(r, g, b) > 25), `${theme}: ${name} ${value} is a green or teal`);
  }
}

console.log('dashboard look: glass.css last on both pages; contrast and colour tokens pass in light and dark');
