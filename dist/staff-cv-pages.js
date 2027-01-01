// The pages of a CV, drawn in the browser from its words and a layout (staff-cv-draw.js): for the window "Layout" (staff-cv-layout.js), for the formats of a CV that waits (staff-cv-formats.js) and for
// small pictures of a look. The same file runs in Operations and in the app, so it knows the kit of neither. Loaded when something is drawn.
//   pagesView(page)                 { host, show(layout), count(layout) }: all pages, cut where the PDF cuts them
//   pageStarts(lines, heights, spaces, room)   where each page begins. Tested against the printed PDF in server/check-cv-layout.mjs
//   firstPage(page, layout)         the first page alone, as wide as its place: the picture of a look. page: null for made-up words
//   SAMPLE                          those words
//   drawn(part), lettersOf(layout)  a line of staff-cv-draw.js as an element, and the letters of a font that this computer may not have
import { CV_FONTS, cvBefore, cvCss, cvDraw, cvHeight, cvPaper, cvStyles, cvTree } from '/staff-cv-draw.js';

const part = (tag, attrs, ...kids) => { const node = document.createElement(tag); for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value); node.append(...kids); return node; };

// ---------- Letters and lines ----------
// The letters that this computer may not have come with the site, the same that the PDF carries (scripts/cv-fonts.py).
const letters = new Map();
export function lettersOf(layout) {
  const { file, called } = CV_FONTS[layout.font];
  if (!file) return null;
  if (!letters.has(file)) {
    letters.set(file, (async () => {
      const answer = await fetch('/staff-cv-font-' + file + '.txt', { credentials: 'same-origin' });
      if (!answer.ok) throw new Error('The font did not load.');
      const [, ...both] = (await answer.text()).split('\n').map((line) => line.trim());
      await Promise.all([[both[0], '400'], [both[1], '700']].map(async ([text, weight]) => { document.fonts.add(await new FontFace(called, Uint8Array.from(atob(text), (sign) => sign.charCodeAt(0)), { weight }).load()); }));
      return true;
    })().catch((error) => { letters.delete(file); throw error; }));
  }
  return letters.get(file);
}

// The links of a page do nothing here: a press on one would leave the dashboard.
export const drawn = (part) => {
  if (typeof part === 'string') return document.createTextNode(part);
  const made = document.createElement(part.tag);
  if (part.cls) made.className = part.cls;
  made.append(...part.kids.map(drawn));
  return made;
};

const CONTACT = { city: 'Dublin', phone: '000 000 0000', email: 'name@example.com', linkedin: 'linkedin.com/in/name', website: 'example.com' };
// The words as the tool sends those of a real CV. short: few bullets.
const WORDS = (short) => `Headline: Present job title

## Summary
Three years of work with numbers and people. Here stand two or three sentences that say what this person does and for which kind of work.

## Skills
**First group:** one skill, a second skill, a third skill
**Second group:** one skill, a second skill

## Experience
**Present job title**
First company | Dublin | 2024 to now
- What was done, for whom, and what came of it.
- A second line of the same length about another part of the work.
${short ? '' : '- A third line with a number that is true.\n- A fourth line that says how it was done and who used it afterwards.\n'}**Job title before**
Second company | Cork | 2022 to 2024
- What was done there in one line.
${short ? '' : '- Another line about it.\n'}
## Projects
- **Name of a project (what it was made with):** What it was for and what was built.

## Education
- Name of the degree | Name of the university, Limerick | 2021

## Certifications
- Name of a certificate | 2023`;
export const SAMPLE = { name: 'Name Surname', contact: CONTACT, words: WORDS };

// ---------- The pages ----------
const PX = 96 / 72; // a point on the screen
// The PDF is printed three times as large (CV_PRINT_ZOOM, server/cv-files.mjs), and there a browser counts the paper in whole pixels and what stands on it in
// 64ths of one, always the smaller one. Counted the same here, a page that is full to a hair ends where it ends in the PDF. The pages of the window are as large and
// are shown smaller: the same words in a smaller size can need a row more, and then every line after them stands somewhere else.
const PRINTED = 3, HAIR = .03; // HAIR: what the roundings of a full page can come to, in pixels (measured in all fonts)
const onPaper = (points) => Math.floor(Math.round(points * 1000) / 1000 * PX * PRINTED * 64 + 1e-6) / 64 / PRINTED;
const whole = (points) => Math.ceil(points * PX * PRINTED - 1e-6); // the paper: a part of a pixel counts as one
const sides = (paper) => [paper.top, paper.right, paper.bottom, paper.left].map((side) => side * PX * PRINTED + 'px').join(' ');
// A line is never cut in two, a line marked "keep" stays with the next one, between two lines stands the larger of their two spaces, and none at the top of a page.
export function pageStarts(lines, heights, spaces, room) {
  const starts = [0];
  let first = 0, used = 0;
  for (let at = 0; at < lines.length; at += 1) {
    const gap = at === first ? 0 : Math.max(spaces[at - 1].after, spaces[at].before);
    if (at > first && used + gap + heights[at] > room - HAIR) {
      let cut = at;
      while (cut > first && lines[cut - 1].keep) cut -= 1;
      if (cut === first) cut = at; // longer than a page: it is cut here all the same
      starts.push(cut);
      [first, used, at] = [cut, 0, cut - 1];
    } else used += gap + heights[at];
  }
  return { starts, full: Math.min(1, used / room) };
}

const SHEETS = `:host { display: grid; justify-items: center; align-content: start; gap: var(--sheet-gap, 16px); position: relative; }
.aside { position: absolute; top: 0; left: 0; width: 0; height: 0; overflow: hidden; visibility: hidden; }
.measure { box-sizing: border-box; }
.sheet { position: relative; width: 100%; overflow: hidden; border-radius: 3px; background: #fff; box-shadow: 0 1px 5px rgb(0 0 0 / 24%); }
.sheet > .cv { position: absolute; top: 0; left: 0; box-sizing: border-box; transform-origin: 0 0; }`;
export function pagesView(page) {
  const host = part('div', { class: 'cvl-sheets' }), root = host.attachShadow({ mode: 'open' }), [fixed, look] = [new CSSStyleSheet(), new CSSStyleSheet()], measure = part('div', { class: 'measure cv' }), sheets = [];
  fixed.replaceSync(SHEETS);
  root.adoptedStyleSheets = [look, fixed];
  root.append(part('div', { class: 'aside', 'aria-hidden': 'true' }, measure));
  // A place that is hidden has no width: the pages keep their size until it is seen again.
  const scale = () => { if (host.clientWidth) for (const sheet of sheets) { const [cv, { width, height }] = [sheet.firstChild, sheet.paper], by = sheet.clientWidth / whole(width); sheet.style.height = whole(height) * by + 'px'; cv.style.transform = 'scale(' + by + ')'; } };
  new ResizeObserver(scale).observe(host);
  // How many pages a layout gives, and how full the last one is.
  function count(layout) {
    const lines = cvDraw(page, layout), styles = cvStyles(layout), paper = cvPaper(layout), nodes = cvTree(lines, layout, false).map(drawn);
    look.replaceSync(cvCss(layout, PRINTED));
    Object.assign(measure.style, { width: whole(paper.width) + 'px', padding: sides(paper) });
    measure.replaceChildren(...nodes);
    // The page says how many rows the words of a line take, and the measures say how high that is. A screen rounds heights and thin rules, each in its own way.
    const heights = lines.map((line, at) => {
      const words = nodes[at].matches('.l') ? nodes[at] : nodes[at].querySelector('.l'), rules = cvHeight(line, styles[line.t], layout, 0), one = cvHeight(line, styles[line.t], layout) - rules;
      return Math.max(1, Math.round((words.getBoundingClientRect().height / PRINTED - rules * PX) / (one * PX))) * onPaper(one) + onPaper(rules);
    });
    const spaces = lines.map((line) => ({ before: onPaper(cvBefore(line, styles[line.t], layout)), after: onPaper(styles[line.t].after) })), room = whole(paper.height) / PRINTED - onPaper(paper.top) - onPaper(paper.bottom);
    return { ...pageStarts(lines, heights, spaces, room), nodes, paper };
  }
  function show(layout) {
    const { starts, full, nodes, paper } = count(layout);
    sheets.splice(0).forEach((sheet) => sheet.remove());
    for (const [at, start] of starts.entries()) {
      const words = nodes.slice(start, starts[at + 1]), cv = part('div', { class: 'cv' }, ...words), sheet = part('div', { class: 'sheet', role: 'group', 'aria-label': 'Page ' + (at + 1) }, cv), top = words[0]?.matches('.l') ? words[0] : words[0]?.querySelector('.l');
      if (at && top) top.style.marginTop = '0';
      Object.assign(cv.style, { width: whole(paper.width) + 'px', height: whole(paper.height) + 'px', padding: sides(paper) });
      sheet.paper = paper;
      sheets.push(sheet);
    }
    root.append(...sheets);
    scale();
    return { pages: starts.length, full };
  }
  return { host, show, count: (layout) => count(layout).starts.length };
}

// ---------- One page as a picture ----------
const PAGE = `:host { display: block; position: relative; overflow: hidden; border-radius: 4px; background: #fff; box-shadow: 0 1px 4px rgb(0 0 0 / 22%); }
.cv { position: absolute; top: 0; left: 0; box-sizing: border-box; transform-origin: 0 0; }`;

export function firstPage(page, layout) {
  const paper = cvPaper(layout), host = part('div', { class: 'cvt-page', lang: 'en' }), sheet = new CSSStyleSheet(), cv = part('div', { class: 'cv' }, ...cvTree(cvDraw(page ?? { name: SAMPLE.name, contact: Object.values(SAMPLE.contact).join('  |  '), source: SAMPLE.words(false) }, layout), layout).map(drawn)), root = host.attachShadow({ mode: 'open' });
  sheet.replaceSync(cvCss(layout) + PAGE);
  root.adoptedStyleSheets = [sheet];
  root.append(cv);
  host.style.aspectRatio = paper.width + ' / ' + paper.height;
  Object.assign(cv.style, { width: paper.width * PX + 'px', height: paper.height * PX + 'px', padding: [paper.top, paper.right, paper.bottom, paper.left].map((side) => side * PX + 'px').join(' ') });
  new ResizeObserver(() => { cv.style.transform = 'scale(' + host.clientWidth / (paper.width * PX) + ')'; }).observe(host);
  lettersOf(layout)?.catch(() => {}); // without them the page has the closest letters of this computer
  return host;
}
