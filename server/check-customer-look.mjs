import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The look of the customer's dashboard (dist/customer-board.css): a plain white or black page without a glow, and words that stay readable (4.5:1) on
// the page, on a card, where the card shines most, on a row under the mouse and on a tinted mark. glass.css still loads last.
const read = (name) => readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
const [css, look, page] = await Promise.all(['customer-board.css', 'glass.css', 'dashboard.html'].map(read));
assert.ok(page.indexOf('/customer-board.css') > 0 && page.indexOf('/customer-board.css') < page.indexOf('/glass.css'));

const tokens = (text, selector) => {
  const start = text.indexOf('\n' + selector + ' {');
  assert.ok(start >= 0, 'no block for ' + selector);
  return Object.fromEntries([...text.slice(start, text.indexOf('}', start)).matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
};
const hex = (value) => { assert.match(value, /^#[0-9a-f]{6}$/i, 'a solid colour, not ' + value); return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)); };
const over = (value, under) => { const [, r, g, b, a] = value.match(/rgb\((\d+) (\d+) (\d+) \/ (\.\d+)\)/); return [r, g, b].map((part, at) => part * a + under[at] * (1 - a)); };
const light = (colour) => { const [r, g, b] = colour.map((part) => part / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

const body = 'body.customer-page.dash';
const day = { ...tokens(look, body), ...tokens(css, ':root'), ...tokens(css, `html:root[data-theme] ${body}`) };
const night = { ...day, ...tokens(look, `:root[data-theme="dark"] ${body}`), ...tokens(css, `html:root[data-theme] ${body}`), ...tokens(css, ':root[data-theme="dark"]'), ...tokens(css, `html:root[data-theme="dark"] ${body}`) };
assert.deepEqual([day['--cg-page'], night['--cg-page']], ['#ffffff', '#000000'], 'white by day, black by night');
assert.ok(css.includes(`html:root[data-theme] ${body}::before { content: none; }`), 'no glow behind the page');
const less = css.slice(css.indexOf('@media (prefers-reduced-transparency: reduce), (prefers-contrast: more)'));
assert.match(less, /--cg-card: var\(--g-card\); --cg-sheen: linear-gradient\(transparent, transparent\)/);
assert.equal(day['--k-rgb'], hex(day['--k']).join(' '), '--k-rgb is --k');
let lowest = 99;
for (const [theme, t] of [['light', day], ['dark', night]]) {
  const readable = (what, text, under) => { const ratio = contrast(text, under); lowest = Math.min(lowest, ratio); assert.ok(ratio >= 4.5, `${theme}: ${what} is ${ratio.toFixed(2)}:1, needs 4.5:1`); };
  const words = hex(t['--k-text']);
  readable('white on a button', [255, 255, 255], hex(t['--k']));
  readable('white on a pressed button', [255, 255, 255], hex(t['--k-press']));
  const card = hex(t['--cg-card']), shines = [...t['--cg-sheen'].matchAll(/rgb\([^)]*\)/g)].map(([stop]) => over(stop, card));
  assert.equal(shines.length, 3);
  for (const [where, under] of [['the page', hex(t['--cg-page'])], ...[card, ...shines].flatMap((face) => [['a card', face], ['a row under the mouse', over(t['--cg-row'], face)]])]) {
    readable('a title on ' + where, hex(t['--ink']), under);
    readable('small words on ' + where, hex(t['--muted']), under);
    readable('a link on ' + where, words, under);
  }
  for (const face of [card, ...shines]) readable('a tinted mark on a card', words, over(t['--g-accent-tint'].replace('var(--k-rgb)', t['--k-rgb']), face));
}
console.log(`Passed the look of the customer's dashboard: a plain white and black page, no glow, the lowest contrast ${lowest.toFixed(2)}:1.`);
