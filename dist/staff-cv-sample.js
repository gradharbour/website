// A page of a CV with made-up words, in the look that the values of a template say, and what opens from "Written with" and "Template" of a CV
// (staff-cv-panel.js). Loaded when somebody opens one of them. The tool draws the real file (applyjet/tools/docstyle.py); this page shows the same measures.
//   samplePage(values)              the page, as wide as its place
//   valuesList(values, model)       the values in words. model: the answer of GET /api/staff/cv-templates
//   sampleDialog(title, body, …)    a window over everything else, also over a customer's window. Escape closes it and nothing under it
//   showRules(writer)               the texts a CV was written with, exactly as they were, to read only
//   showTemplate(made)              the look a CV was made with
import { api } from '/portal-shared.js';
import { valueText } from '/staff-setting-box.js';
import { act, el, note, plural } from '/staff-customer-kit.js';

export function sampleDialog(title, body, { tools = [], leave = () => true, closed = () => {} } = {}) {
  const box = el('dialog', { class: 'cv-view-dialog cvt-dialog', 'aria-label': title });
  const close = () => { if (leave()) box.close(); };
  box.append(el('div', { class: 'cv-view-bar' }, el('h2', { class: 'cv-view-name', text: title }), tools, act('Close', close)), el('div', { class: 'cvt-body' }, body));
  box.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  box.addEventListener('keydown', (event) => { if (event.key === 'Escape') event.stopPropagation(); }); // the window under it stays open
  box.addEventListener('click', (event) => { if (event.target === box) close(); });
  box.addEventListener('close', () => { box.remove(); closed(); });
  document.body.append(box);
  box.showModal();
  return box;
}

// ---------- The page ----------
const PAPER = { A4: [595.3, 841.9], Letter: [612, 792] }, CM = 28.35; // points
const SPACE = { tight: [1, .75], normal: [1.15, 1], airy: [1.3, 1.4] };
const FAMILY = { Calibri: 'Calibri, Carlito, sans-serif', Arial: 'Arial, Liberation Sans, sans-serif', Georgia: 'Georgia, Gelasio, serif', Cambria: 'Cambria, Caladea, serif', Garamond: 'Garamond, "EB Garamond", serif',
  Helvetica: 'Helvetica, Arial, sans-serif', 'Times New Roman': '"Times New Roman", Tinos, serif', Verdana: 'Verdana, "DejaVu Sans", sans-serif' };
const CONTACT = { city: 'Dublin', phone: '000 000 0000', email: 'name@example.com', linkedin: 'linkedin.com/in/name', website: 'example.com' };
// A job in both layouts: the job title first, or the company with the dates and then the title with the place.
const job = (title, company, lines) => [el('p', { class: 'cvt-job' }, el('strong', { text: title }), el('span', { text: lines[0] })), el('p', { class: 'cvt-company', text: company }),
  el('p', { class: 'cvt-job is-company' }, el('strong', { text: company.split(', ')[0] }), el('span', { text: lines[0] })), el('p', { class: 'cvt-company is-company' }, el('strong', { text: title }), '  |  ' + company.split(', ')[1]),
  el('ul', {}, lines.slice(1).map((line) => el('li', { text: line })))];
const WORDS = {
  summary: () => [el('p', { text: 'Three years of work with numbers and people. Here stand two or three sentences that say what this person does and for which kind of work.' })],
  skills: () => [el('p', {}, el('strong', { text: 'First group: ' }), 'one skill, a second skill, a third skill'), el('p', {}, el('strong', { text: 'Second group: ' }), 'one skill, a second skill')],
  experience: (short) => [...job('Present job title', 'First company, Dublin', ['2024 to now', 'What was done, for whom, and what came of it.', 'A second line of the same length about another part of the work.', ...(short ? [] : ['A third line with a number that is true.', 'A fourth line.'])]),
    ...job('Job title before', 'Second company, Cork', ['2022 to 2024', 'What was done there in one line.', ...(short ? [] : ['Another line about it.'])])],
  projects: () => [el('p', {}, el('strong', { text: 'Name of a project: ' }), 'what it was for and what was built.')],
  education: () => [...job('Name of the degree', 'Name of the university, Limerick', ['2021']).slice(0, 4)],
  certifications: () => [el('p', { text: 'Name of a certificate, 2023' })],
};
const ORDER = Object.keys(WORDS); // where the order is left to the tool

export function samplePage(values) {
  const get = (key, or) => values[key] ?? or, paper = PAPER[get('resume.page')] ? values['resume.page'] : 'A4';
  const [line, gap] = SPACE[get('resume.space', 'normal')] || SPACE.normal, page = el('div', { class: 'cvt-page', lang: 'en' });
  for (const [name, value] of Object.entries({ width: PAPER[paper][0], height: PAPER[paper][1], body: get('resume.size.body', 10.5), name: get('resume.size.name', 20), contact: get('resume.size.contact', 9.5), heading: get('resume.size.heading', 12),
    job: get('resume.size.job', 11), company: get('resume.size.company', 10), top: get('resume.margin.top', 1.5) * CM, side: get('resume.margin.side', 1.7) * CM, line, gap })) page.style.setProperty('--' + name, String(value));
  page.style.setProperty('--family', FAMILY[get('resume.font', 'Calibri')] || 'sans-serif');
  page.style.setProperty('--colour', '#' + get('resume.color', '000000'));
  page.style.setProperty('--colour2', '#' + get('resume.color2', '000000'));
  page.toggleAttribute('data-company', get('resume.layout') === 'company');
  page.toggleAttribute('data-left', get('resume.name_align') === 'left');
  page.toggleAttribute('data-caps', get('resume.heading_caps', true));
  page.toggleAttribute('data-line', get('resume.heading_line', true));
  const parts = (Array.isArray(values['gh.sections']) ? values['gh.sections'] : ORDER).filter((id) => WORDS[id] && values['resume.sections.' + id + '.on'] !== false);
  page.append(el('p', { class: 'cvt-name', text: 'Name Surname' }), el('p', { class: 'cvt-contact', text: get('resume.contact', Object.keys(CONTACT)).map((id) => CONTACT[id]).filter(Boolean).join(get('resume.contact_sep', '  |  ')) }),
    ...parts.flatMap((id) => [el('p', { class: 'cvt-heading', text: get('resume.sections.' + id + '.l', id) }), ...WORDS[id](values['gh.bullets'] === 'short')]));
  return el('figure', { class: 'cvt-sheet', role: 'img', 'aria-label': 'A sample page with made-up words' }, page);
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
    list.replaceChildren(...[...words, now ? note(now.archivedAt ? 'The template is archived.' : 'The template stands in Control under "Writer\'s rules", "CV templates". It can have changed since.') : made.templateId.startsWith('own-') ? note('The template was deleted since.') : null, ...valuesList(made.values, model)].filter(Boolean));
  } catch (error) { list.replaceChildren(...words.filter(Boolean), el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The values did not load: ' + error.message })); }
}
