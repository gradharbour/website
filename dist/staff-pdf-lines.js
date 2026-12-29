// The lines of a CV out of a PDF, for staff-cv-read.js: what stands in each paragraph and how it looks. Everything happens in this browser, with the reader
// that shows PDFs on these pages. A PDF knows letters at places on a page and nothing about paragraphs or bullets, so they are put together again here.
//   pdfLines(bytes)   -> { lines, paper: { wide, high } in points, margin: { top, side } in centimetres, pages, badly: ['columns', 'pictures'] }
import { loadReader } from '/cv-pages.js';

const PAGES = 6; // of a CV, the rest says nothing new about its look
const MARK = /^[\u2022\u25aa\u25cf\u25e6\u2023\u25cb\u25a0\u25a1\u00b7\u2043\u2219\uf0b7\uf0a7\uf0d8\u27a2\u2794\u2713*\u2013-]$/;
const POINTS = 28.35; // of one centimetre
const FONTS = ['Calibri', 'Arial', 'Georgia', 'Cambria', 'Garamond', 'Helvetica', 'Times New Roman', 'Verdana', 'Carlito', 'Liberation Sans', 'Liberation Serif', 'Caladea', 'Helvetica Neue', 'EB Garamond'];
// How high one line is for a size of 1, where the font says nothing else.
const HIGH = { Calibri: 1.22, Carlito: 1.22, Verdana: 1.215, Cambria: 1.17, Georgia: 1.136, Garamond: 1.12 };
const most = (list) => { const count = new Map(); for (const [value, weight] of list) count.set(value, (count.get(value) || 0) + weight); return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]; };

// "BCDEEE+TimesNewRomanPS-BoldMT" -> Times New Roman, bold.
function fontOf(from) {
  const own = String(from?.name || '').replace(/^[A-Z]{6}\+/, ''), flat = own.replace(/[-,].*$/, '').replace(/(?:PS)?(?:MT)?$/, ''), key = flat.replace(/[^a-z]/gi, '').toLowerCase();
  return { font: FONTS.find((one) => one.replaceAll(' ', '').toLowerCase() === key) || flat.replace(/([a-z])([A-Z])/g, '$1 $2').slice(0, 40), bold: /bold|black|heavy|demi/i.test(own) || Boolean(from?.bold || from?.black) };
}
const times = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const hex = (args) => (typeof args?.[0] === 'string' ? args[0].replace('#', '').slice(0, 6) : [...(args || [])].slice(0, 3).map((one) => Math.round(one <= 1 ? one * 255 : one).toString(16).padStart(2, '0')).join('')).toUpperCase();

// What is drawn: the long thin lines, the dots that some programs draw as bullets, the colour of each letter and whether there are pictures.
function drawn({ fnArray, argsArray }, { OPS }) {
  const rules = [], dots = [], kept = [], tints = [];
  let now = { at: [1, 0, 0, 1, 0, 0], tint: '000000' }, letters = '', pictures = false;
  fnArray.forEach((op, n) => {
    const args = argsArray[n];
    if (op === OPS.save) kept.push({ ...now });
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) now = kept.pop() || now;
    else if (op === OPS.paintFormXObjectBegin) { kept.push({ ...now }); if (args?.[0]) now.at = times(now.at, args[0]); }
    else if (op === OPS.transform) now.at = times(now.at, args);
    else if (op === OPS.setFillRGBColor) now.tint = hex(args);
    else if (op === OPS.constructPath && args?.[2]) {
      const [a, b, c, d] = args[2], [x, y, right, top] = [now.at[0] * a + now.at[2] * b + now.at[4], now.at[1] * a + now.at[3] * b + now.at[5], now.at[0] * c + now.at[2] * d + now.at[4], now.at[1] * c + now.at[3] * d + now.at[5]];
      const long = Math.abs(right - x), high = Math.abs(top - y);
      if (high < 3 && long > 20) rules.push({ y: Math.min(y, top), x: Math.min(x, right), long });
      else if (long > 1 && long < 7 && Math.abs(long - high) < 1) dots.push({ x: Math.min(x, right), y: Math.min(y, top) });
    } else if (op === OPS.showText) for (const one of args?.[0] || []) { const text = String(one?.unicode || '').replace(/\s/g, ''); letters += text; for (let k = 0; k < text.length; k += 1) tints.push(now.tint); }
    else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject].includes(op)) pictures = true;
  });
  return { rules, dots, letters, tints, pictures };
}

// The pieces of a page as lines from top to bottom. A page with two columns gives the one with more words first.
function rowsOf(pieces, dots, wide) {
  const rows = [];
  for (const piece of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.find((one) => Math.abs(one.y - piece.y) < Math.min(one.size, piece.size) * .35);
    if (row) { row.pieces.push(piece); row.size = Math.max(row.size, piece.size); } else rows.push({ y: piece.y, size: piece.size, pieces: [piece] });
  }
  const built = (list) => list.map(({ pieces: own }) => {
    let text = '', end = null;
    own.sort((a, b) => a.x - b.x);
    const { y } = own[0];
    for (const one of own) { const gap = end === null ? 0 : one.x - end; text += (gap > one.size * 1.5 ? '\t' : gap > one.size * .12 && !/\s$/.test(text) ? ' ' : '') + one.text; end = one.x + one.wide; }
    const share = (key) => most(own.map((one) => [one[key], one.text.trim().length || .1]));
    // The mark of a bullet counts as a mark only when words follow it.
    const drawn = dots.some((dot) => dot.y > y - 1 && dot.y < y + own[0].size * .8 && dot.x < own[0].x && dot.x > own[0].x - own[0].size * 2.5);
    const mark = drawn ? own[0].x : own.length > 1 && MARK.test(own[0].text.trim()) ? own[1].x : /^[\u2022\u25aa\u25cf\u25e6\uf0b7\uf0a7]\s*\S/.test(own[0].text) ? own[0].x + own[0].size * .6 : null;
    return { y, x: own[0].x, end, at: mark ?? own[0].x, list: mark !== null, text: (mark === null || drawn ? text : text.trim().slice(1)).trim(), size: share('size'), font: share('font'), bold: own.some((one) => one.bold && one.text.trim()), heavy: share('bold'), first: own.find((one) => one.x >= (mark ?? own[0].x)) ?? own[0], final: own.at(-1), cells: text.includes('\t') };
  }).filter((row) => row.text);
  // A second column: many lines begin at the same place in the middle, with a gap before it.
  const starts = new Map();
  for (const { pieces: own } of rows) own.sort((a, b) => a.x - b.x).forEach((one, n) => { const before = own[n - 1]; if (one.x > wide * .25 && one.x < wide * .75 && (!before || one.x - before.x - before.wide > one.size)) { const place = Math.round(one.x / 3) * 3; starts.set(place, (starts.get(place) || 0) + 1); } });
  const [place, count] = [...starts].sort((a, b) => b[1] - a[1])[0] || [0, 0];
  if (count < 8 || count < rows.length * .3) return { rows: built(rows).map((row) => ({ ...row, room: wide })), columns: false };
  const side = (right) => rows.map((row) => ({ ...row, pieces: row.pieces.filter((one) => (one.x >= place - 3) === right) })).filter((row) => row.pieces.length);
  const parts = [[false, place], [true, wide - place]].map(([right, room]) => built(side(right)).map((row) => ({ ...row, room }))), letters = (list) => list.reduce((sum, row) => sum + row.text.length, 0);
  return { rows: parts.sort((a, b) => letters(b) - letters(a)).flat(), columns: true };
}

export async function pdfLines(bytes) {
  const pdf = await loadReader(), task = pdf.getDocument({ data: bytes, isEvalSupported: false, fontExtraProperties: true }); // the last one: the name of a font comes along
  try {
    const doc = await task.promise, lines = [], badly = new Set();
    let paper = null, left = Infinity, top = null;
    const heights = [];
    for (let n = 1; n <= Math.min(doc.numPages, PAGES); n += 1) {
      const page = await doc.getPage(n), look = drawn(await page.getOperatorList(), pdf), { items } = await page.getTextContent(), [x0, y0, x1, y1] = page.view, wide = x1 - x0;
      paper ??= { wide, high: y1 - y0 };
      if (look.pictures) badly.add('pictures');
      const fonts = new Map(), named = (id) => fonts.get(id);
      // A font arrives a moment after the page. One that never comes has no name.
      await Promise.all([...new Set(items.map((one) => one.fontName).filter(Boolean))].map((id) => Promise.race([new Promise((resolve) => { page.commonObjs.get(id, resolve); }), new Promise((resolve) => { setTimeout(resolve, 3000); })])
        .then((font) => fonts.set(id, fontOf(font)))));
      // Only what stands upright.
      const pieces = items.filter((one) => one.str?.trim() && Math.abs(one.transform[1]) < .01).map((one) => ({ text: one.str, x: one.transform[4] - x0, y: one.transform[5] - y0, wide: one.width, size: Math.round(Math.hypot(one.transform[2], one.transform[3]) * 10) / 10, ...named(one.fontName) }));
      const { rows, columns } = rowsOf(pieces, look.dots, wide);
      if (columns) badly.add('columns');
      let found = 0, last = null;
      const right = Math.max(...rows.map((row) => row.end), 0);
      for (const row of rows) {
        const flat = row.text.replace(/\s/g, ''), place = look.letters.indexOf(flat, found);
        if (place >= 0) found = place;
        const color = look.tints[place >= 0 ? place : look.letters.indexOf(flat.slice(0, 6))] || '000000';
        // The next line of the same paragraph: under the words of a bullet, or under a line that went to the edge.
        const down = last ? last.low - row.y : 0, on = last && !row.list && down > 0 && down < row.size * 1.9 && Math.abs(last.size - row.size) < .3 && last.heavy === row.heavy && !last.cells && !(row.first.bold && !last.final.bold)
          && (last.list ? Math.abs(row.x - last.at) < row.size * .5 : Math.abs(row.x - last.x) < 2 && last.end > (columns ? last.x + last.room * .6 : right - wide * .14) && !last.rule);
        const under = look.rules.filter((rule) => rule.y < row.y + 1 && rule.y > row.y - row.size * 1.1 && rule.x > row.x - 40 && rule.x < row.x + row.room).reduce((sum, rule) => sum + rule.long, 0) > row.room * .4;
        if (on) { last.text += ' ' + row.text; last.low = row.y; last.end = row.end; last.final = row.final; last.rule ||= under; heights.push([Math.round(down / (row.size * (HIGH[row.font] || 1.15)) * 50) / 50, 1]); continue; }
        const middle = (row.x + row.end) / 2;
        last = { ...row, low: row.y, color, rule: under, align: Math.abs(middle - wide / 2) < 5 && row.x > wide * .15 ? 'center' : 'left', style: '' };
        lines.push(last);
        if (!row.list) left = Math.min(left, row.x);
        if (n === 1) top = Math.max(top ?? 0, row.y + row.size * .95);
      }
    }
    const line = most(heights) ?? 1.1;
    return { lines: lines.map(({ text, size, font, bold, color, rule, align, list, style, first }) => ({ text: text.replace(/[ \t]+/g, ' '), size, first: first.size, font, bold, color, rule, align, list, style, line })), paper,
      margin: Number.isFinite(left) && top !== null ? { top: (paper.high - top) / POINTS, side: left / POINTS } : null, pages: doc.numPages, badly: [...badly] };
  } finally { await task.destroy().catch(() => {}); }
}
