// A page of a CV with made-up words, in the look that the values of a template say, and what opens from "Written with" and "Template" of a CV
// (staff-cv-panel.js). Loaded when somebody opens one of them. The page is drawn by staff-cv-pages.js, as the pages of a real CV are.
//   samplePage(values)              the page, as wide as its place

//   valuesList(values, model)       the values in words. model: the answer of GET /api/staff/cv-templates
//   sampleDialog(title, body, …)    a window over everything else, also over a customer's window. Escape closes it and nothing under it
//   showRules(writer)               the texts a CV was written with, exactly as they were, to read only
//   showTemplate(made)              the look a CV was made with
import { api } from '/portal-shared.js';
import { layoutOf } from '/staff-cv-draw.js';
import { SAMPLE, firstPage } from '/staff-cv-pages.js';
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
const SECTION = /^resume\.sections\.([a-z]+)\.(on|l)$/;
export function samplePage(values) {
  const off = [], names = {};
  for (const [key, value] of Object.entries(values)) { const [, id, what] = SECTION.exec(key) || []; if (what === 'on' && value === false) off.push(id); if (what === 'l' && value) names[id] = value; }
  const contact = (values['resume.contact'] ?? Object.keys(SAMPLE.contact)).map((id) => SAMPLE.contact[id]).filter(Boolean).join(values['resume.contact_sep'] ?? '  |  ');
  const page = { name: SAMPLE.name, contact, source: SAMPLE.words(values['gh.bullets'] === 'short'), sections: { off, names, order: Array.isArray(values['gh.sections']) ? values['gh.sections'] : null } };
  return el('figure', { class: 'cvt-sheet', role: 'img', 'aria-label': 'A sample page with made-up words' }, firstPage(page, layoutOf(values)));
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
