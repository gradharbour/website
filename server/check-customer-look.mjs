import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The look of the customer's dashboard (dist/customer-board.css): words stay readable (4.5:1) on a see-through card, on a row under the mouse and on
// a tinted mark, over the page and over each light behind it, where the glass is thinnest and where it shines most. People who asked for less
// transparency get solid cards. glass.css still loads last.
const read = (name) => readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
const [css, look, page] = await Promise.all(['customer-board.css', 'glass.css', 'dashboard.html'].map(read));
assert.ok(page.indexOf('/customer-board.css') > 0 && page.indexOf('/customer-board.css') < page.indexOf('/glass.css'));

const tokens = (text, selector) => {
  const start = text.indexOf('\n' + selector + ' {');
  assert.ok(start >= 0, 'no block for ' + selector);
  return Object.fromEntries([...text.slice(start, text.indexOf('}', start)).matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
};
const hex = (value) => { assert.match(value, /^#[0-9a-f]{6}$/i, 'a solid colour, not ' + value); return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)); };
const over = (value, under) => { const [, r, g, b, a] = value.match(/rgb\((\d+) (\d+) (\d+) \/ (\.\d+)\)/); // of a gradient the first stop, its brightest
  return [r, g, b].map((part, at) => part * a + under[at] * (1 - a)); };
const light = (colour) => { const [r, g, b] = colour.map((part) => part / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

const body = 'body.customer-page.dash';
const day = { ...tokens(look, body), ...tokens(css, ':root'), ...tokens(css, `html:root[data-theme] ${body}`) };
const night = { ...day, ...tokens(look, `:root[data-theme="dark"] ${body}`), ...tokens(css, `html:root[data-theme] ${body}`), ...tokens(css, ':root[data-theme="dark"]'), ...tokens(css, `html:root[data-theme="dark"] ${body}`) };
const less = css.slice(css.indexOf('@media (prefers-reduced-transparency: reduce), (prefers-contrast: more)'));
assert.match(less, /--cg-card: var\(--g-card\);[\s\S]*::before \{ background: var\(--cg-page\); \}/);
assert.equal(day['--k-rgb'], hex(day['--k']).join(' '), '--k-rgb is --k');
let lowest = 99;
for (const [theme, t] of [['light', day], ['dark', night]]) {
  const readable = (what, text, under) => { const ratio = contrast(text, under); lowest = Math.min(lowest, ratio); assert.ok(ratio >= 4.5, `${theme}: ${what} is ${ratio.toFixed(2)}:1, needs 4.5:1`); };
  const words = hex(t['--k-text']);
  readable('white on a button', [255, 255, 255], hex(t['--k']));
  readable('white on a pressed button', [255, 255, 255], hex(t['--k-press']));
  for (const ground of ['--cg-page', '--wash-1', '--wash-2']) {
    const behind = hex(t[ground]), card = over(t['--cg-card'], behind), shine = over(t['--cg-sheen'], card);
    const places = [['the page', behind], ['a card', card], ['the shine of a card', shine], ['a row under the mouse', over(t['--cg-row'], card)], ['a shining row under the mouse', over(t['--cg-row'], shine)]];
    for (const [where, under] of places) {
      readable(`a title on ${where} over ${ground}`, hex(t['--ink']), under);
      readable(`small words on ${where} over ${ground}`, hex(t['--muted']), under);
      readable(`a link on ${where} over ${ground}`, words, under);
    }
    for (const under of [card, shine]) readable(`a tinted mark on a card over ${ground}`, words, over(t['--g-accent-tint'].replace('var(--k-rgb)', t['--k-rgb']), under));
  }
}
console.log(`Passed the look of the customer's dashboard: glass cards in light and dark, the lowest contrast ${lowest.toFixed(2)}:1, solid cards for less transparency.`);
