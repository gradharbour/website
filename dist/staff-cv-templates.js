// Operations > Control > CV and prompts > CV templates: the looks the tool brings and our own, for everybody or for one customer. A template is a name, a
// value for each setting of the look, and how the CV is written, for the AI. The server checks all of it again (server/cv-templates.mjs). An inspiration CV is
// a Word or PDF file that somebody likes: this browser reads its look and counts how it is written (staff-cv-read.js), and the two become a template. Which
// template a customer uses is their setting "Template": in the tab CVs and in their settings.
//   templatesView(box)                    the page
//   newTemplate({ customer, file, saved }) only the window for a new one, for this customer: from their CVs and from their settings. file: with an inspiration CV. saved(id, name)
import { api } from '/portal-shared.js';
import { keepFocus, shortWhen } from '/staff-desk.js';
import { samplePage, sampleDialog } from '/staff-cv-sample.js';
import { settingBox, valueText } from '/staff-setting-box.js';
import { act, chip, drop, el, fold, line, note, plural, shortList } from '/staff-customer-kit.js';

const ADDRESS = '/api/staff/cv-templates', STYLE = 'gh.style';
const ABOUT = { gradharbour: 'Calibri in dark blue, the job title with its dates first, then the company', classic: 'Calibri, the name in the middle, headings in capitals', modern: 'Arial, everything on the left, no capitals', compact: 'Calibri, smaller, more on a page',
  recruiter: 'Arial, the company first, teal headings and purple companies' };
const item = (text, onclick) => el('button', { type: 'button', class: 'cd-pop-item', text, onclick });

// ---------- One template ----------
// start: { id, version, name, customer, customerName, values } to change one, without id a new one. file: ask for the inspiration CV at once.
function editor(model, start, { file = false, saveText = 'Save the template', saved }) {
  let values = { ...start.values }, touched = false, busy = false;
  const page = el('div', { class: 'cvt-sample' }), rows = el('div', { class: 'cvt-rows' }), read = el('div', { class: 'cvt-word', role: 'status' }), said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  const name = el('input', { type: 'text', maxlength: '60', required: true, autocomplete: 'off', value: start.name || '', oninput: () => { touched = true; } });
  const looks = [...model.looks, ...model.templates.filter((one) => one.id !== start.id && !one.archivedAt && (!one.customer || one.customer === start.customer))];
  const from = start.id ? null : el('select', { onchange: () => { values = { ...looks.find((one) => one.id === from.value).values, [STYLE]: looks.find((one) => one.id === from.value).values[STYLE] || values[STYLE] }; read.replaceChildren(); touched = true; draw(); } }, looks.map((one) => el('option', { value: one.id, text: one.name, selected: one.id === start.from })));
  const who = !start.id && !start.customer ? el('select', {}, el('option', { value: '', text: 'Everybody' }), model.customers.map((one) => el('option', { value: one.id, text: one.name }))) : null;
  const set = (entry, value) => { if (value === null) delete values[entry.key]; else values[entry.key] = value; touched = true; draw(); };
  const box = (entry) => el('div', { class: 'es-row', 'data-setting': entry.key }, settingBox(entry, { value: values[entry.key] ?? null, none: entry.standard === null && values[entry.key] === undefined || entry.key === 'gh.sections' ? valueText(entry, null) : '', change: (value) => set(entry, value) }));
  // How it is written: what was counted in a CV that somebody likes, or what the team writes itself. The AI reads it with its rules.
  const most = model.catalogue.find((entry) => entry.key === STYLE).max, style = el('textarea', { rows: '5', maxlength: most, 'data-id': STYLE + ':0', oninput: () => { values[STYLE] = style.value; touched = true; long(); } }), count = el('small', { 'aria-hidden': 'true' });
  const long = () => { count.textContent = style.value.length + ' of ' + most; };
  const written = fold('How it is written', '', [el('label', { class: 'es-field' }, 'For the AI, one point in a line', style), el('div', { class: 'es-under' }, count),
    note('It counts where the prompts leave room, and only with the facts of the customer. Empty: the prompts alone.')], { open: file || Boolean(values[STYLE]) });
  const opened = new Set(['look']);
  function draw() {
    keepFocus(rows, () => {
      const on = model.catalogue.filter((entry) => entry.part);
      const group = (id, title, entries, extra = null) => { const part = fold(title, '', [extra, el('div', { class: 'es-rows' }, entries.map(box))].filter(Boolean), { open: opened.has(id) }); part.addEventListener('toggle', () => { if (part.open) opened.add(id); else opened.delete(id); }); return part; };
      rows.replaceChildren(group('look', 'Look', model.catalogue.filter((entry) => entry.group === 'look')),
        group('sections', 'Sections', model.catalogue.filter((entry) => entry.group === 'sections' && !entry.part), el('fieldset', { class: 'es-ticks' }, el('legend', {}, 'Sections in the CV'), el('div', {}, on.map((entry) => el('label', { class: 'crm-check' },
          el('input', { type: 'checkbox', checked: values[entry.key] !== false, 'data-id': entry.key + ':0', onchange: ({ target }) => set(entry, target.checked) }), el('span', { text: entry.label })))))),
        group('more', 'Paper and bullets', model.catalogue.filter((entry) => !['look', 'sections'].includes(entry.group) && entry.key !== STYLE)));
    });
    if (style.value.trim() !== (values[STYLE] || '').trim()) style.value = values[STYLE] || '';
    long();
    page.replaceChildren(samplePage(values), note('The words on this page are made up.'));
  }

  // ---------- The inspiration CV ----------
  const chooser = el('input', { type: 'file', class: 'cvt-file', accept: '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'aria-label': 'Word or PDF file of a CV', tabindex: '-1' });
  chooser.addEventListener('change', async () => {
    const [chosen] = chooser.files;
    chooser.value = '';
    if (!chosen) return;
    read.replaceChildren(note('Reading the file…'));
    try {
      const { readLook } = await import('/staff-cv-read.js'), look = await readLook(chosen, model.catalogue);
      const before = values, tick = (text) => el('input', { type: 'checkbox', checked: true, 'aria-label': text, onchange: () => take() }), [its, how] = [tick('Its look'), tick('How it is written')];
      const take = () => { values = { ...(its.checked ? { ...model.looks.find((one) => one.id === 'classic').values, ...look.values } : before), [STYLE]: how.checked && look.style || before[STYLE] || '' }; touched = true; if (look.style && how.checked) written.open = true; draw(); };
      const list = (title, items, tone = 'plain') => (items.length ? el('div', { 'data-tone': tone }, el('h3', { text: title }), el('ul', { class: 'wr-lines' }, items.map((text) => el('li', { text })))) : null);
      read.replaceChildren(...[el('fieldset', { class: 'es-ticks' }, el('legend', { text: 'Take from this CV' }), el('div', {}, [[its, 'Its look'], [how, 'How it is written']].map(([box, text]) => el('label', { class: 'crm-check' }, box, el('span', { text }))))),
        list('What cannot be taken', look.lost, 'warn'), list('Taken from the file', look.found), look.style ? null : note('There was too little text to say how it is written.'), note('Look at the sample page and change what is not right.')].filter(Boolean));
      how.checked = Boolean(look.style); how.disabled = !look.style;
      take();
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
  el('div', { class: 'cvt-take' }, act('Read a CV you like', () => chooser.click()), chooser, note('Word or PDF. Its look and how it is written are taken, never its words or whose it is. The file is not sent and not kept.')),
  read, written, rows, el('div', { class: 'cvt-save' }, save, said));
  const dialog = sampleDialog(start.id ? 'Change ' + start.name : 'New template', el('div', { class: 'cvt-two is-edit' }, form, page), { leave: () => !touched || window.confirm('What you changed is not saved. Close anyway?') });
  draw();
  if (file) chooser.click(); else name.focus({ preventScroll: true });
  return dialog;
}

export async function newTemplate({ customer, file = false, saved }) {
  const model = await api(ADDRESS);
  editor(model, { customer: customer.id, customerName: customer.name, from: model.looks[0].id, values: model.looks[0].values }, { file, saveText: 'Save and use it', saved: (answer, name) => saved(answer.id, name) });
}

// ---------- The page ----------
export async function templatesView(box) {
  const content = el('div', { class: 'wr cvt' }, note('Loading the templates…')), said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  let model = null, busy = false;
  box.replaceChildren(content, said);
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); if (text) said.scrollIntoView({ block: 'nearest' }); };
  const done = (words) => (answer) => { model = answer; draw(); tell(words); content.querySelector('[data-template="' + CSS.escape(answer.id) + '"] button')?.focus({ preventScroll: true }); };
  const fresh = (more, option = {}) => editor(model, { from: model.looks[0].id, values: model.looks[0].values, ...more }, { saved: done('The template is saved. Choose it in a customer\'s tab CVs or in their settings.'), ...option });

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
    const print = [(one.customer ? 'For ' + one.customerName : 'For everybody') + ' · ' + (one.uses ? 'used by ' + plural(one.uses, 'customer') : 'nobody chose it yet'), one.values[STYLE] ? 'Look and how it is written' : null, 'Changed ' + shortWhen(one.updatedAt) + ' by ' + one.updatedBy];
    const more = drop('More', () => [item('See the page', () => look(one)), one.customer ? null : item('New one from this', () => fresh({ values: one.values, from: one.id })),
      item(one.archivedAt ? 'Offer it again' : 'Archive', () => send(one, '/archive', { archived: !one.archivedAt }, one.archivedAt ? 'It can be chosen again.' : 'Archived. Who uses it keeps it, and nobody new can choose it.')),
      one.uses || one.everybody ? null : item('Delete', () => { if (window.confirm('Delete the template "' + one.name + '"? This cannot be undone.')) send(one, '/delete', {}, 'The template is deleted.'); })], { name: 'More for ' + one.name });
    const made = line(one.name, print, one.everybody ? chip('In use for everybody', 'good') : null, one.archivedAt ? chip('Archived', 'muted') : null, act('Change', () => editor(model, one, { saved: done(one.uses || one.everybody ? 'Saved. It counts from the next CV.' : 'Saved.') }), { 'aria-label': 'Change ' + one.name }), more);
    made.dataset.template = one.id;
    return made;
  }
  function draw() {
    const live = model.templates.filter((one) => !one.archivedAt), old = model.templates.filter((one) => one.archivedAt);
    content.replaceChildren(note('A template is the look of a CV and, if you want, how it is written. The words come from the customer\'s facts. Choose one in a customer\'s tab CVs or in their settings.'),
      el('div', { class: 'cd-ws-actions' }, el('button', { type: 'button', class: 'button primary compact', text: 'New template', onclick: () => fresh({}) }), act('Add an inspiration CV', () => fresh({}, { file: true }))),
      el('section', { class: 'wr-versions' }, el('h3', { text: 'Our templates' }), shortList(live.map(row), 'None yet. Begin with one of the looks below, or with a CV you like.', 10)),
      ...(old.length ? [fold('Archived', String(old.length), () => shortList(old.map(row), '', 10))] : []),
      el('section', { class: 'wr-versions' }, el('h3', { text: 'Looks of the tool' }), el('ul', { class: 'cd-cv-list' }, model.looks.map((one) => line(one.name, ABOUT[one.id] || '', model.everybody === one.id ? chip('In use for everybody', 'good') : null, act('See the page', () => look(one), { 'aria-label': 'See the page of ' + one.name }),
        act('New one from this', () => fresh({ values: one.values, from: one.id }), { 'aria-label': 'New template from ' + one.name })))), note('These belong to the tool and stay as they are. The one for everybody is chosen under Defaults.')));
  }
  try { model = await api(ADDRESS); if (content.isConnected) draw(); }
  catch (error) { content.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The templates did not load: ' + error.message }), act('Try again', () => templatesView(box))); }
}
