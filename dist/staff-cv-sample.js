// A page of a CV with made-up words, in the look that the values of a template say, and what opens from "Written with" and "Template" of a CV
// (staff-cv-panel.js). Loaded when somebody opens one of them. The page is drawn by staff-cv-draw.js, as the pages and files of a real CV are.
//   samplePage(values)              the page, as wide as its place
//   drawn(part), lettersOf(layout)  a line of staff-cv-draw.js as an element, and the letters of a font that this computer may not have
//   valuesList(values, model)       the values in words. model: the answer of GET /api/staff/cv-templates
//   sampleDialog(title, body, …)    a window over everything else, also over a customer's window. Escape closes it and nothing under it
//   showRules(writer)               the texts a CV was written with, exactly as they were, to read only
//   showTemplate(made)              the look a CV was made with
import { api } from '/portal-shared.js';
import { CV_FONTS, cvCss, cvDraw, cvPaper, cvTree, layoutOf } from '/staff-cv-draw.js';
import { valueText } from '/staff-setting-box.js';
import { act, el, note, plural } from '/staff-customer-kit.js';

export function sampleDialog(title, body, { tools = [], leave = () => true, closed = () => {} } = {}) {
  const box = el('dialog', { class: 'cv-view-dialog cvt-dialog', 'aria-label': title });
  const close = () => { if (leave()) box.close(); };
  box.append(el('div', { class: 'cv-view-bar' }, el('h2', { class: 'cv-view-name', text: title }), tools, act('Close', close)), el('div', { class: 'cvt-body' }, body));
  // Only its own: a file window that is closed without a file says "cancel" too, and that one bubbles up to here.
  box.addEventListener('cancel', (event) => { if (event.target !== box) return; event.preventDefault(); close(); });
  box.addEventListener('keydown', (event) => { if (event.key === 'Escape') event.stopPropagation(); }); // the window under it stays open
  box.addEventListener('click', (event) => { if (event.target === box) close(); });
  box.addEventListener('close', () => { box.remove(); closed(); });
  document.body.append(box);
  box.showModal();
  return box;
}

// ---------- The page ----------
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
const SECTION = /^resume\.sections\.([a-z]+)\.(on|l)$/;
const PAGE = `:host { display: block; position: relative; overflow: hidden; border-radius: 4px; background: #fff; box-shadow: 0 1px 4px rgb(0 0 0 / 22%); }
.cv { position: absolute; top: 0; left: 0; box-sizing: border-box; transform-origin: 0 0; }`;

export function samplePage(values) {
  const layout = layoutOf(values), paper = cvPaper(layout), px = 96 / 72, off = [], names = {}; // px: a point on the screen
  for (const [key, value] of Object.entries(values)) { const [, id, what] = SECTION.exec(key) || []; if (what === 'on' && value === false) off.push(id); if (what === 'l' && value) names[id] = value; }
  const contact = (values['resume.contact'] ?? Object.keys(CONTACT)).map((id) => CONTACT[id]).filter(Boolean).join(values['resume.contact_sep'] ?? '  |  ');
  const lines = cvDraw({ name: 'Name Surname', contact, source: WORDS(values['gh.bullets'] === 'short'), sections: { off, names, order: Array.isArray(values['gh.sections']) ? values['gh.sections'] : null } }, layout);
  const host = el('div', { class: 'cvt-page', lang: 'en' }), sheet = new CSSStyleSheet(), cv = el('div', { class: 'cv' }, cvTree(lines, layout).map(drawn)), root = host.attachShadow({ mode: 'open' });
  sheet.replaceSync(cvCss(layout) + PAGE);
  root.adoptedStyleSheets = [sheet];
  root.append(cv);
  host.style.aspectRatio = paper.width + ' / ' + paper.height;
  Object.assign(cv.style, { width: paper.width * px + 'px', height: paper.height * px + 'px', padding: [paper.top, paper.right, paper.bottom, paper.left].map((side) => side * px + 'px').join(' ') });
  new ResizeObserver(() => { cv.style.transform = 'scale(' + host.clientWidth / (paper.width * px) + ')'; }).observe(host);
  lettersOf(layout)?.catch(() => {}); // without them the page has the closest letters of this computer
  return el('figure', { class: 'cvt-sheet', role: 'img', 'aria-label': 'A sample page with made-up words' }, host);
}

// ---------- The values in words ----------
export function valuesList(values, { catalogue, groups }) {
  const known = catalogue.filter((entry) => values[entry.key] !== undefined && !entry.part), off = catalogue.filter((entry) => entry.part && values[entry.key] === false);
  return Map.groupBy(known, (entry) => entry.group).entries().map(([group, entries]) => el('section', { class: 'cvt-values' }, el('h3', { text: groups.find((item) => item.id === group)?.label || group }),
    el('dl', { class: 'cd-facts' }, entries.map((entry) => el('div', {}, el('dt', { text: entry.label }), el('dd', { text: valueText(entry, values[entry.key]) }))),
      group === 'sections' && off.length ? el('div', {}, el('dt', { text: 'Left out' }), el('dd', { text: off.map((entry) => entry.label).join(', ') })) : null))).toArray();
}

// ---------- What a CV was written with ----------
const RULES = { advert: 'Reading an advert', cv: 'CV', words: 'Human wording', letter: 'Letter' };
export async function showRules(writer) {
  const body = el('div', { class: 'cvt-read' }, note('Loading the text…'));
  sampleDialog('Written with', body);
  try {
    const texts = await Promise.all(Object.entries(writer).filter(([kind]) => RULES[kind]).map(async ([kind, number]) => [kind, number, (await api('/api/staff/writer-rules/' + kind + '/' + number)).text]));
    body.replaceChildren(note('This is what the writer was told when this CV was written. It can only be read here.'), ...texts.flatMap(([kind, number, text]) => [el('h3', { text: RULES[kind] + ': ' + (number ? 'version ' + number : 'the standard text') }),
      el('ul', { class: 'wr-lines' }, text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => el('li', { text: line.replace(/^- /, '') })))]));
  } catch (error) { body.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The text did not load: ' + error.message })); }
}

export async function showTemplate(made) {
  const list = el('div', { class: 'cvt-read' }, note('Loading the values…'));
  sampleDialog('Template: ' + made.template, el('div', { class: 'cvt-two' }, samplePage(made.values), list));
  const words = [note('The values this CV was made with. The page beside them has made-up words.'), made.own ? note(plural(made.own, 'value') + ' of this customer stood over the template.') : null];
  try {
    const model = await api('/api/staff/cv-templates'), now = model.templates.find((item) => item.id === made.templateId);
    list.replaceChildren(...[...words, now ? note(now.archivedAt ? 'The template is archived.' : 'The template stands in Control under "CV and prompts", "CV templates". It can have changed since.') : made.templateId.startsWith('own-') ? note('The template was deleted since.') : null, ...valuesList(made.values, model)].filter(Boolean));
  } catch (error) { list.replaceChildren(...words.filter(Boolean), el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The values did not load: ' + error.message })); }
}
