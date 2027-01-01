// How a page of the ApplyJet app looks, for its checks: on a computer, a tablet and a phone, light and dark, with the letters of this computer and with wider ones (GitHub's are).
// Nothing stands out at the side, no word is cut or lies on another one, every word can be read, nothing that is pressed on a phone is smaller than a finger, and no word of the program is shown.
//   await look(page, 'start');                  every size; look(page, 'start', ['phone']) one of them. Afterwards the page is as wide as on a computer again
//   PICTURES=<folder>                           keeps a picture of each
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

export const SIZES = { computer: [1536, 780, 'light', false], dark: [1280, 720, 'dark', false], tablet: [820, 1180, 'dark', true], phone: [390, 844, 'light', true] };
export const MEASURE = `(phone, within) => {
  const root = document.querySelector('dialog[open]') ?? document.querySelector(within || 'body'), faults = [];
  const parts = (text) => { const all = (text.match(/[\\d.]+/g) || []).map(Number), many = /^color/.test(text) ? 255 : 1; return [all[0] * many, all[1] * many, all[2] * many, all[3] ?? 1]; };
  const over = ([r, g, b, a], under) => [r, g, b].map((one, index) => one * a + under[index] * (1 - a));
  const ground = (node) => { const all = []; for (let at = node; at; at = at.parentElement) all.unshift(parts(getComputedStyle(at).backgroundColor)); return all.reduce((under, one) => over(one, under), [255, 255, 255]); };
  const light = (color) => { const [r, g, b] = color.map((one) => one / 255).map((one) => (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  if (document.documentElement.scrollWidth > innerWidth) faults.push('the page scrolls sideways');
  for (const node of root.querySelectorAll('*')) {
    if (!node.checkVisibility({ visibilityProperty: true }) || node.closest('svg, .paper, .screen, .toast')) continue;
    const at = node.getBoundingClientRect(), what = node.tagName + '.' + node.className + ' ' + (node.getAttribute('aria-label') || node.textContent).trim().slice(0, 50), box = node.closest('.card, dialog')?.getBoundingClientRect();
    if (at.width && box && !node.closest('.filter, [data-slides]') && (at.right > box.right + 1 || at.left < box.left - 1)) faults.push(what + ' stands out'); // a row that a finger moves sideways may be wider
    if (node.matches('.btn, .chip, h2, label') && node.scrollWidth > node.clientWidth + 1) faults.push(what + ' is cut');
    if (phone && node.matches('.btn, .button, select, input:not([type=checkbox], [type=radio]), textarea, summary, label:has(> [type=radio], > [type=checkbox])') && at.height < 38) faults.push(what + ' is ' + Math.round(at.height) + ' high');
    if ([...node.childNodes].some((kid) => kid.nodeType === 3 && kid.data.trim()) && !node.closest(':disabled')) {
      const under = ground(node), [x, y] = [light(over(parts(getComputedStyle(node).color), under)), light(under)].sort((a, b) => b - a);
      if ((x + 0.05) / (y + 0.05) < 4.5) faults.push(what + ' is hard to read: ' + ((x + 0.05) / (y + 0.05)).toFixed(2));
    }
  }
  // Words that lie on other words of the same card, line by line, and only the part of them that is seen. What stays in its place while the rest slides under it covers that.
  const stays = (one, other) => { for (let box = one.text.parentElement; box && !box.contains(other.text); box = box.parentElement) if (/sticky|fixed/.test(getComputedStyle(box).position)) return true; return false; };
  const lines = [], texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text; (text = texts.nextNode());) {
    const holder = text.parentElement;
    if (!text.data.trim() || !holder.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || holder.closest('svg, .paper, .screen, .toast, option, script, style')) continue;
    let [left, top, right, bottom] = [0, 0, innerWidth, innerHeight];
    for (let box = holder; box && box !== document.documentElement; box = box.parentElement) { const style = getComputedStyle(box), at = box.getBoundingClientRect(); if (style.overflowX !== 'visible') [left, right] = [Math.max(left, at.left), Math.min(right, at.right)]; if (style.overflowY !== 'visible') [top, bottom] = [Math.max(top, at.top), Math.min(bottom, at.bottom)]; }
    const range = document.createRange(); range.selectNodeContents(text);
    for (const at of range.getClientRects()) { const one = { text, home: holder.closest('.card, dialog, header, nav'), left: Math.max(left, at.left), right: Math.min(right, at.right), top: Math.max(top, at.top), bottom: Math.min(bottom, at.bottom) }; if (one.right - one.left > 3 && one.bottom - one.top > 6) lines.push(one); }
  }
  for (const [n, a] of lines.entries()) for (const b of lines.slice(n + 1)) if (a.text !== b.text && a.home === b.home && !stays(a, b) && !stays(b, a) && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.4 * Math.min(a.bottom - a.top, b.bottom - b.top))
    faults.push('"' + a.text.data.trim().slice(0, 40) + '" and "' + b.text.data.trim().slice(0, 40) + '" lie on each other');
  if (/\\b(?:undefined|null|NaN)\\b|\\[object/.test(root.innerText)) faults.push('a word of the program: ' + root.innerText.slice(0, 400));
  if (root.querySelector('[placeholder]')) faults.push('a box with an example in it');
  return [...new Set(faults)].slice(0, 25);
}`;

const shape = (page, [width, height, theme, phone]) => Promise.all([page.ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone }), page.ask('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: phone ? 5 : 1 }),
  page.ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: theme }] })]);
export async function look(page, name, sizes = Object.keys(SIZES), { within = '', after = 'computer' } = {}) {
  const faults = [];
  for (const size of sizes) {
    await shape(page, SIZES[size]);
    await page.quiet();
    if (process.env.PICTURES) {
      await page.ask('Page.bringToFront', {}); // a tab behind another one is not always painted, and then no picture comes
      await writeFile(`${process.env.PICTURES}/${name}-${size}.png`, Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    for (const letters of ['', "const wide = new CSSStyleSheet(); wide.replaceSync('* { font-family: Verdana, DejaVu Sans, sans-serif !important; letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [wide]; "])
      faults.push(...(await page.run(`(() => { ${letters}const faults = (${MEASURE})(${SIZES[size][3]}, ${JSON.stringify(within)}); document.adoptedStyleSheets = []; return faults; })()`)).map((one) => `${name}, ${size}${letters && ', wide letters'}: ${one}`));
  }
  await shape(page, SIZES[after]);
  await page.quiet();
  assert.deepEqual(faults, []);
}
