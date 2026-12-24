import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The Apple-style look of the staff Operations page and the customer dashboard (dist/glass.css, master prompt Phase 1).
// 1. glass.css is the last stylesheet on both pages, so its tokens win over the older layers.
// 2. Text and control colours meet WCAG contrast in light and dark: body text 4.5:1, filled button text 4.5:1,
//    tinted links 4.5:1 on cards.
// 3. No teal or green brand colour is left among the tokens: green belongs to status chips only.
// 4. Liquid Glass: every text on it can be read whatever lies behind it, and everything that floats has the same material, with a
//    solid version for people who asked for less transparency or more contrast, for forced colours and for a browser without blur.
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

// ---------- 4. Liquid Glass ----------
// A see-through colour over what lies behind it. Blur and saturation only mix what is there, so every backdrop of a real page lies between
// black and white, and so does its luminance: what can be read over both can be read over all of them.
function layer(value, under) {
  const [, r, g, b, alpha = '1'] = value.match(/^rgb\((\d+) (\d+) (\d+)(?: \/ (\.?\d*\.?\d+))?\)$/) || assert.fail('expected rgb(r g b / a), found ' + value);
  return '#' + [r, g, b].map((part, at) => Math.round(Number(part) * Number(alpha) + parseInt(under.slice(1 + at * 2, 3 + at * 2), 16) * (1 - Number(alpha))).toString(16).padStart(2, '0')).join('');
}
const dash = await read('dash.css');
assert.match(dash, /\.c-menu-signout svg \{ color: var\(--d-bad\); \}/);
const worst = {};
for (const [theme, t] of [['light', light], ['dark', dark]]) {
  for (const name of ['--g-thick', '--g-rim', '--g-hair', '--g-float', '--g-scrim', '--g-small']) assert.ok(t[name], `${theme}: ${name} is missing`);
  // The pages as they are: their ground, a card, a row in a card, the filled button and the darkest part of the customer's first card.
  const behind = { black: '#000000', white: '#ffffff', page: t['--g-bg'], card: t['--g-card'], row: t['--g-card-2'], button: t['--g-accent'], lead: t['--c-hero-a'] };
  // The words that stand on glass, and the two that are not grey: red for Log out and a save that failed, green for a save that worked.
  const said = ['--d-bad', '--d-good'].map((name) => [...dash.matchAll(new RegExp('^\\s*' + name + ': (#[0-9a-f]{6});', 'gm'))][theme === 'light' ? 0 : 1][1]);
  for (const [glass, words] of [['--g-thick', [t['--ink'], t['--g-small'], ...said]], ['--g-material', [t['--ink'], t['--g-small']]]]) {
    for (const [where, colour] of Object.entries(behind)) {
      const plain = layer(t[glass], colour);
      // A line under the pointer, and the line of the search that Enter opens, are a tint darker or lighter.
      for (const ground of glass === '--g-thick' ? [plain, layer(t['--hover-surface'], plain), layer(t['--d-accent-soft'], plain)] : [plain]) for (const word of words) {
        if (ground !== plain && word === said[1]) continue; // a saved line is no line of a list
        const ratio = contrast(word, ground);
        const key = `${theme} ${glass} ${word}`;
        worst[key] = Math.min(worst[key] ?? 99, ratio);
        assert.ok(ratio >= 4.5, `${theme}: ${word} on ${glass} over ${where} is ${ratio.toFixed(2)}:1, needs 4.5:1`);
      }
      // The blue is a mark on glass (a check mark, an icon, the line under a tab): 3:1, too little for small words.
      assert.ok(contrast(t['--g-accent-text'], plain) >= 3, `${theme}: the blue as a mark on ${glass} over ${where}`);
    }
  }
}
// One list of what floats, in one material. Small words on it are --g-small and links are ink, never the blue.
const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
const float = plain.match(/:is\((\.g-float,[^)]*)\) \{([^}]*)\}/);
assert.ok(float, 'glass.css has the one rule for what floats');
const FLOATS = ['.g-float', '.c-menu', '.s-menu', '.cd-pop', '.d-palette', '.d-bulk', '.ct-bulk', '.d-toast', '.d-tip', '.wf-tip'];
for (const name of FLOATS) assert.ok(float[1].split(/,\s*/).includes(name), name + ' floats, so it is glass');
for (const rule of ['background: var(--g-thick)', 'border: 1px solid var(--g-hair)', 'box-shadow: inset 0 1px 0 var(--g-rim), var(--g-float)', 'backdrop-filter: var(--g-blur)',
  '--muted: var(--g-small)', '--d-ink-2: var(--g-small)', '--g-accent-text: var(--ink)']) assert.ok(float[2].includes(rule), 'what floats has ' + rule);
// Nothing below may paint a menu solid again, and no card, table, form or body of a sheet is glass.
assert.doesNotMatch(plain, /\.c-top \.c-menu \{/, 'a menu in the bar has the material of every menu');
for (const name of ['.d-card', '.portal-panel', '.d-table', 'table', 'form', '.d-sheet-body', '.cd-ws-body', '.cd-ws-card']) assert.ok(!float[1].split(/,\s*/).includes(name), name + ' carries text, so it is solid');
// The solid version: every glass part is in the list of each case.
const GLASS = [...FLOATS, '.d-sheet-head', '.cd-ws-top', '.c-top', '.c-tabs', '.cp-bar', '.s-side .s-tabs'];
for (const query of ['@media (prefers-reduced-transparency: reduce), (prefers-contrast: more)', '@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))', '@media (forced-colors: active)']) {
  const at = plain.indexOf(query);
  assert.ok(at >= 0, 'glass.css answers ' + query);
  const answer = plain.slice(at, plain.indexOf('\n}', at));
  for (const name of GLASS) assert.ok(answer.includes(name + ',') || answer.includes(name + ')'), name + ' is solid for ' + query);
}
// A menu inside a bar of glass would find nothing behind it to blur, so it goes to the top layer of the page.
assert.match(await read('account-menu.js'), /showPopover/, 'the account menu lies in the top layer');
console.log('worst contrast on glass, over black, white and the pages: ' + Object.entries(worst).map(([name, ratio]) => name + ' ' + ratio.toFixed(1)).join(', '));

console.log('dashboard look: glass.css last on both pages; contrast and colour tokens pass in light and dark');
