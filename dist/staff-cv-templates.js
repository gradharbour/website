// Operations > Control > Writer's rules > CV templates: the looks the tool brings and our own, for everybody or for one customer. A template is a name and
// a value for each setting of the look; the server checks each of them again (server/cv-templates.mjs). "Read a Word file" takes the look of a file in this
// browser (staff-docx-look.js). Which template a customer uses is their setting "Template": in the tab CVs and in their settings.
//   templatesView(box)                    the page
//   newTemplate({ customer, saved })      only the window for a new one, for this customer: from their CVs and from their settings. saved(id, name)
import { api } from '/portal-shared.js';
import { keepFocus, shortWhen } from '/staff-desk.js';
import { samplePage, sampleDialog } from '/staff-cv-sample.js';
import { settingBox, valueText } from '/staff-setting-box.js';
import { act, chip, drop, el, fold, line, note, plural, shortList } from '/staff-customer-kit.js';

const ADDRESS = '/api/staff/cv-templates';
const ABOUT = { classic: 'Calibri, the name in the middle, headings in capitals', modern: 'Arial, everything on the left, no capitals', compact: 'Calibri, smaller, more on a page',
  recruiter: 'Arial, the company first, teal headings and purple companies' };
const item = (text, onclick) => el('button', { type: 'button', class: 'cd-pop-item', text, onclick });

// ---------- One template ----------
// start: { id, version, name, customer, customerName, values } to change one, without id a new one. file: ask for a Word file at once.
function editor(model, start, { file = false, saveText = 'Save the template', saved }) {
  let values = { ...start.values }, touched = false, busy = false;
  const page = el('div', { class: 'cvt-sample' }), rows = el('div', { class: 'cvt-rows' }), read = el('div', { class: 'cvt-word', role: 'status' }), said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  const name = el('input', { type: 'text', maxlength: '60', required: true, autocomplete: 'off', value: start.name || '', oninput: () => { touched = true; } });
  const looks = [...model.looks, ...model.templates.filter((one) => one.id !== start.id && !one.archivedAt && (!one.customer || one.customer === start.customer))];
  const from = start.id ? null : el('select', { onchange: () => { values = { ...looks.find((one) => one.id === from.value).values }; read.replaceChildren(); touched = true; draw(); } }, looks.map((one) => el('option', { value: one.id, text: one.name, selected: one.id === start.from })));
  const who = !start.id && !start.customer ? el('select', {}, el('option', { value: '', text: 'Everybody' }), model.customers.map((one) => el('option', { value: one.id, text: one.name }))) : null;
  const set = (entry, value) => { if (value === null) delete values[entry.key]; else values[entry.key] = value; touched = true; draw(); };
  const box = (entry) => el('div', { class: 'es-row', 'data-setting': entry.key }, settingBox(entry, { value: values[entry.key] ?? null, none: entry.standard === null && values[entry.key] === undefined || entry.key === 'gh.sections' ? valueText(entry, null) : '', change: (value) => set(entry, value) }));
  const opened = new Set(['look']);
  function draw() {
    keepFocus(rows, () => {
      const on = model.catalogue.filter((entry) => entry.part);
      const group = (id, title, entries, extra = null) => { const part = fold(title, '', [extra, el('div', { class: 'es-rows' }, entries.map(box))].filter(Boolean), { open: opened.has(id) }); part.addEventListener('toggle', () => { if (part.open) opened.add(id); else opened.delete(id); }); return part; };
      rows.replaceChildren(group('look', 'Look', model.catalogue.filter((entry) => entry.group === 'look')),
        group('sections', 'Sections', model.catalogue.filter((entry) => entry.group === 'sections' && !entry.part), el('fieldset', { class: 'es-ticks' }, el('legend', {}, 'Sections in the CV'), el('div', {}, on.map((entry) => el('label', { class: 'crm-check' },
          el('input', { type: 'checkbox', checked: values[entry.key] !== false, 'data-id': entry.key + ':0', onchange: ({ target }) => set(entry, target.checked) }), el('span', { text: entry.label })))))),
        group('more', 'Paper and bullets', model.catalogue.filter((entry) => !['look', 'sections'].includes(entry.group))));
    });
    page.replaceChildren(samplePage(values), note('The words on this page are made up.'));
  }

  // ---------- The Word file ----------
  const chooser = el('input', { type: 'file', class: 'cvt-file', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'aria-label': 'Word file of a CV', tabindex: '-1' });
  chooser.addEventListener('change', async () => {
    const [chosen] = chooser.files;
    chooser.value = '';
    if (!chosen) return;
    read.replaceChildren(note('Reading the file…'));
    try {
      const { readLook } = await import('/staff-docx-look.js'), look = await readLook(chosen, model.catalogue);
      values = { ...model.looks[0].values, ...look.values };
      touched = true;
      const list = (title, items, tone = null) => (items.length ? el('div', { 'data-tone': tone }, el('h3', { text: title }), el('ul', { class: 'wr-lines' }, items.map((text) => el('li', { text })))) : null);
      read.replaceChildren(...[list('What cannot be taken', look.lost, 'warn'), list('Taken from the file', look.found), note('Look at the page beside it and change what is not right.')].filter(Boolean));
      draw();
      if (!name.value) name.focus({ preventScroll: true });
    } catch (error) { read.replaceChildren(el('p', { class: 'cd-said', 'data-error': true, text: error.message })); }
  });

  const save = el('button', { type: 'submit', class: 'button primary compact', text: saveText });
  const form = el('form', { class: 'cvt-form', novalidate: true, onsubmit: async (event) => {
    event.preventDefault();
    const tell = (text) => { said.textContent = text; said.toggleAttribute('data-error', true); said.scrollIntoView({ block: 'nearest' }); };
    if (busy) return;
    if (!name.value.trim()) { tell('Give the template a name.'); name.focus(); return; }
    busy = save.disabled = true;
    said.textContent = '';
    try {
      const title = name.value.trim(), answer = start.id ? await api(ADDRESS + '/' + start.id, { method: 'PUT', data: { version: start.version, name: title, values } })
        : await api(ADDRESS, { method: 'POST', data: { name: title, customer: start.customer || who?.value || null, values } });
      touched = false;
      dialog.close();
      saved(answer, title);
    } catch (error) {
      // Somebody else saved it first: this version goes over theirs only when the person presses again.
      const now = error.answer?.current?.templates.find((one) => one.id === start.id);
      if (now) { start.version = now.version; tell('Somebody else changed this template meanwhile. What you chose is still here and is not saved. If you save it now, it takes the place of theirs.'); } else tell(error.message);
    }
    busy = save.disabled = false;
  } }, el('div', { class: 'cd-fields' }, el('label', { class: 'es-field' }, 'Name', name), who ? el('label', { class: 'es-field' }, 'For', who) : null, from ? el('label', { class: 'es-field' }, 'Begin with', from) : null),
  who ? null : note(start.customer ? 'For ' + start.customerName + ' only.' : 'For everybody.'),
  el('div', { class: 'cvt-take' }, act('Read a Word file', () => chooser.click()), chooser, note('Only the look is taken, never the words. The file stays on this computer: it is not sent and not kept.')),
  read, rows, el('div', { class: 'cvt-save' }, save, said));
  const dialog = sampleDialog(start.id ? 'Change ' + start.name : 'New template', el('div', { class: 'cvt-two is-edit' }, form, page), { leave: () => !touched || window.confirm('What you changed is not saved. Close anyway?') });
  draw();
  if (file) chooser.click(); else name.focus({ preventScroll: true });
  return dialog;
}

export async function newTemplate({ customer, saved }) {
  const model = await api(ADDRESS);
  editor(model, { customer: customer.id, customerName: customer.name, from: 'classic', values: model.looks[0].values }, { saveText: 'Save and use it', saved: (answer, name) => saved(answer.id, name) });
}

// ---------- The page ----------
export async function templatesView(box) {
  const content = el('div', { class: 'wr cvt' }, note('Loading the templates…')), said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  let model = null, busy = false;
  box.replaceChildren(content, said);
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); if (text) said.scrollIntoView({ block: 'nearest' }); };
  const done = (words) => (answer) => { model = answer; draw(); tell(words); content.querySelector('[data-template="' + CSS.escape(answer.id) + '"] button')?.focus({ preventScroll: true }); };
  const fresh = (more, option = {}) => editor(model, { from: 'classic', values: model.looks[0].values, ...more }, { saved: done('The template is saved. Choose it in a customer\'s tab CVs or in their settings.'), ...option });

  async function send(one, path, data, words) {
    if (busy) return;
    busy = true;
    tell('Saving…');
    try { model = await api(ADDRESS + '/' + one.id + path, { method: 'POST', data: { version: one.version, ...data } }); draw(); tell(words); }
    catch (error) { if (error.answer?.current) { model = error.answer.current; draw(); } tell(error.message, true); }
    busy = false;
  }
  const look = (one) => sampleDialog(one.name, el('div', { class: 'cvt-one' }, samplePage(one.values), note('The words on this page are made up.')));
  function row(one) {
    const print = [(one.customer ? 'For ' + one.customerName : 'For everybody') + ' · ' + (one.uses ? 'used by ' + plural(one.uses, 'customer') : 'nobody chose it yet'), 'Changed ' + shortWhen(one.updatedAt) + ' by ' + one.updatedBy];
    const more = drop('More', () => [item('See the page', () => look(one)), one.customer ? null : item('New one from this', () => fresh({ values: one.values, from: one.id })),
      item(one.archivedAt ? 'Offer it again' : 'Archive', () => send(one, '/archive', { archived: !one.archivedAt }, one.archivedAt ? 'It can be chosen again.' : 'Archived. Who uses it keeps it, and nobody new can choose it.')),
      one.uses || one.everybody ? null : item('Delete', () => { if (window.confirm('Delete the template "' + one.name + '"? This cannot be undone.')) send(one, '/delete', {}, 'The template is deleted.'); })], { name: 'More for ' + one.name });
    const made = line(one.name, print, one.everybody ? chip('In use for everybody', 'good') : null, one.archivedAt ? chip('Archived', 'muted') : null, act('Change', () => editor(model, one, { saved: done(one.uses || one.everybody ? 'Saved. It counts from the next CV.' : 'Saved.') }), { 'aria-label': 'Change ' + one.name }), more);
    made.dataset.template = one.id;
    return made;
  }
  function draw() {
    const live = model.templates.filter((one) => !one.archivedAt), old = model.templates.filter((one) => one.archivedAt);
    content.replaceChildren(note('A template is the look of a CV: font, sizes, margins, headings and sections. The words come from the customer\'s facts. Choose one in a customer\'s tab CVs or in their settings.'),
      el('div', { class: 'cd-ws-actions' }, el('button', { type: 'button', class: 'button primary compact', text: 'New template', onclick: () => fresh({}) }), act('New from a Word file', () => fresh({}, { file: true }))),
      el('section', { class: 'wr-versions' }, el('h3', { text: 'Our templates' }), shortList(live.map(row), 'None yet. Begin with one of the looks below, or with a Word file.', 10)),
      ...(old.length ? [fold('Archived', String(old.length), () => shortList(old.map(row), '', 10))] : []),
      el('section', { class: 'wr-versions' }, el('h3', { text: 'Looks of the tool' }), el('ul', { class: 'cd-cv-list' }, model.looks.map((one) => line(one.name, ABOUT[one.id] || '', model.everybody === one.id ? chip('In use for everybody', 'good') : null, act('See the page', () => look(one), { 'aria-label': 'See the page of ' + one.name }),
        act('New one from this', () => fresh({ values: one.values, from: one.id }), { 'aria-label': 'New template from ' + one.name })))), note('These belong to the tool and stay as they are. The one for everybody is chosen under Defaults.')));
  }
  try { model = await api(ADDRESS); if (content.isConnected) draw(); }
  catch (error) { content.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The templates did not load: ' + error.message }), act('Try again', () => templatesView(box))); }
}
