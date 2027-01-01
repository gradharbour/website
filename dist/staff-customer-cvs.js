// The CVs tab of a customer's window (staff-customer-window.js): each CV made for a role in a list beside the open one (staff-cv-panel.js), and
// folded under the list the CV the customer gave us, the keywords that are missing again and again, and whether higher scores bring more replies.
// Where the tab is narrow, as on a phone, the open CV takes the place of the list.
import { api, plainText } from '/portal-shared.js';
import { cvPanel, templateOf } from '/staff-cv-panel.js';
import { cvView } from '/staff-cv-view.js';
import { act, average, chip, customerChanged, el, fold, later, line, note, part, person, plural, reached, shortList, stageChip, when } from '/staff-customer-kit.js';
import { points, scorer, scoreTone, scoreWord } from '/staff-scores.js';

const FIRST = 30; // CVs in the list before "Show all N"
const WIDE = 720; // the width of the tab from which the list and the CV stand beside each other, as in staff-customers.css

export function cvsTab(pane) {
  lookAsked(pane).catch(() => {}); // at the same time as the CVs
  return [later(() => Promise.all([pane.ask('file'), pane.ask('progress')]), ([file, detail]) => cvs(pane, file.resumes, detail), 'the CVs')];
}

const day = (value) => when(value).replace(/,[^,]*$/, '');
const roleName = (cv) => cv.role || 'The role was removed';

// Which template the next CVs of this customer get. It is their setting "Template", so it stands in their settings too. With the switch on there are up to three, in their order (server/cv-formats.mjs), and that
// template is number 1.
const PLACE = ['1. Goes out by itself', '2. Second choice', '3. Third choice'];
// The settings, and the formats with what draws them: null for those when they did not load.
const lookAsked = (pane) => Promise.all([pane.ask('engine'), Promise.all([pane.ask('formats'), import('/staff-cv-formats.js'), import('/staff-cv-pages.js')]).catch(() => null)]);
// The card stands above the list of the CVs. Until the answer is there it has the same lines, shut, so the list has its place from the first moment on and never moves by itself, also when nothing comes.
const COMING = 'Loading…', shut = (on) => ({ on, places: PLACE, model: { places: PLACE, page: null }, look: () => null, offers: () => [] });
// on: more than one format, as their progress says it. changed: other formats, for the CV that stands open beside it.
function template(pane, on, changed = () => {}) {
  const box = el('section', { class: 'cd-ws-card cvs-template' }), said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), formats = person(pane.id, 'formats');
  let engine = null, choice = null, draws = null, lost = false; // choice: the formats (staff-cv-formats.js), draws: their pictures (staff-cv-pages.js), lost: they did not load
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };
  const start = (model, { formatChoice }) => formatChoice(model, { read: () => pane.again('formats'), changed: (error) => { if (error) tell(error.message, true); draw(engine); },
    save: async (data) => { tell('Saving…'); const answer = await api(formats, { method: 'PUT', data }); engine = await pane.again('engine').catch(() => engine); customerChanged(pane.id, { engine }); tell('Saved. It counts for the next CV, and for those that wait.'); changed(); return answer; } });
  async function use(change, words) {
    let model;
    tell('Saving…');
    try { model = await api(person(pane.id, 'engine'), { method: 'PUT', data: { version: (await pane.ask('engine')).version, change } }); customerChanged(pane.id, { engine: model }); tell(words); }
    catch (error) { model = error.answer?.current; tell(error.message, true); }
    model = model ? (await pane.again('engine').catch(() => model)) : await pane.ask('engine');
    engine = model;
    if (choice) await choice.again().catch(() => {});
    draw(model);
    box.querySelector('select')?.focus({ preventScroll: true });
  }
  const large = async (look) => { const { sampleDialog } = await import('/staff-cv-sample.js'); sampleDialog(look.name, el('div', { class: 'cvt-one' }, draws.firstPage(choice.model.page, look.layout), choice.model.page ? null : note('The words on this page are made up.'))); };
  // One place: a small picture of the first page of their newest CV, the choice, and its place in the order. first: the select of the template itself.
  function row(at, first) {
    const number = at + 1, last = choice.places.length - 1, look = choice.look(choice.places[at]), offers = choice.offers(at), taken = (id) => offers.find((one) => one.id === id)?.taken;
    const select = first ?? el('select', { disabled: at > last + 1, onchange: () => choice.pick(at, select.value) }, el('option', { value: '', text: engine ? 'None' : COMING }), offers.map((one) => el('option', { value: one.id, text: one.name })));
    for (const option of select.options) if (taken(option.value)) { option.disabled = true; option.textContent += ' (number ' + taken(option.value) + ')'; }
    if (!first) select.value = look?.id ?? '';
    select.dataset.mark = 'pick-' + number;
    const move = (sign, word, by, shut) => el('button', { type: 'button', class: 'button secondary compact', text: sign, 'aria-label': 'Move format ' + number + ' ' + word, 'data-mark': word + '-' + number, disabled: shut || !look, onclick: () => choice.move(at, by) });
    return el('div', { class: 'cvs-format', 'data-place': number }, look ? el('button', { type: 'button', class: 'cvs-look', 'aria-label': 'See format ' + number + ' large', title: 'See it large', onclick: () => large(look) }, draws.firstPage(choice.model.page, look.layout)) : el('span', { class: 'cvs-look' }),
      el('label', { class: 'cvs-search' }, PLACE[at], select), el('div', { class: 'cvs-moves' }, move('↑', 'up', -1, !at), move('↓', 'down', 1, at === last)));
  }
  function draw(model) {
    const mark = box.contains(document.activeElement) ? document.activeElement.dataset.mark : '';
    const entry = model.catalogue.find((one) => one.key === 'resume.template'), name = (id) => entry.choices.find((one) => one.value === id)?.label || 'Classic', now = model.own[entry.key] ?? '';
    const group = (label, keep) => { const list = entry.choices.filter(keep); return list.length ? el('optgroup', { label }, list.map((one) => el('option', { value: one.value, text: one.label }))) : null; };
    const ours = (one) => String(one.value).startsWith('own-');
    const select = el('select', { disabled: model.deleting, onchange: () => (select.value ? use({ settings: { [entry.key]: select.value } }, 'Saved. The next CV has this template.') : use({ clear: [entry.key] }, 'Saved. The template for everybody counts.')) },
      el('option', { value: '', text: engine ? 'As for everybody (' + name(model.shared[entry.key] ?? entry.standard) + ')' : COMING }), group('Looks of the tool', (one) => !ours(one)), group('Our templates', (one) => ours(one) && !one.own), group('Only for this customer', (one) => one.own));
    // A place that was moved just now is shown before it is saved.
    select.value = choice?.on && choice.places[0] !== choice.model.places[0] ? choice.places[0] : now;
    const more = model.deleting ? null : choice ? el('label', { class: 'crm-check' }, el('input', { type: 'checkbox', checked: choice.on, 'data-mark': 'on', onchange: (event) => choice.turn(event.target.checked) }), el('span', { text: 'More than one CV format' }))
      : lost ? el('div', { class: 'crm-check' }, el('span', { text: 'Formats did not load.' }), act('Try again', load, { class: 'gh-link-button' })) : null;
    box.replaceChildren(...(more && choice?.on ? [el('h3', { text: 'Templates for the next CVs' }), ...PLACE.map((_, at) => row(at, at ? null : select))] : [el('label', { class: 'cvs-search' }, 'Template for the next CVs', select)]), ...(more ? [more] : []), ...(model.deleting ? [] : [...[['New template for this customer', false], ['Add an inspiration CV', true]].map(([text, file]) => el('button', { type: 'button', class: 'gh-link-button', text, onclick: async () => {
      try { await (await import('/staff-cv-templates.js')).newTemplate({ customer: { id: pane.id, name: model.customer.name }, file, saved: (id) => use({ settings: { [entry.key]: id } }, 'Saved. The next CV has this template.') }); }
      catch (error) { tell(error.message, true); }
    } }))]), said);
    // The keyboard stays where it was. A button that is shut now leaves it to the choice beside it.
    const same = mark && box.querySelector(`[data-mark="${mark}"]`);
    if (same) (same.disabled ? same.closest('.cvs-format').querySelector('select') : same).focus({ preventScroll: true });
  }
  async function load() {
    [engine, lost, choice, box.inert] = [null, false, shut(on), true];
    draw({ catalogue: [{ key: 'resume.template', choices: [], standard: '' }], own: {}, shared: {}, deleting: pane.row.deleting });
    try {
      const [model, more] = await lookAsked(pane);
      // Without the formats the template can be chosen all the same.
      [engine, lost, choice] = [model, !more, null];
      if (more) { draws = more[2]; choice = start(more[0], more[1]); }
      hold(lost);
      draw(model);
    } catch (error) { hold(true); box.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The template did not load: ' + error.message }), act('Try again', load)); }
    box.inert = false;
  }
  const hold = (whole) => { box.style.minHeight = whole ? box.offsetHeight + 'px' : ''; }; // what says that something did not load takes the place that is there
  load();
  return box;
}

function cvs(pane, { uploaded, tailored }, { applications: roles, cvLimits, cvFormats }) {
  const view = (cv) => cvView(person(pane.id, 'cv/' + encodeURIComponent(cv.id)), cv.filename);
  const roleOf = new Map(roles.filter((item) => item.cvVersionId).map((item) => [item.cvVersionId, item]));
  const hound = tailored.filter((cv) => cv.atsKind !== 'requirements' && Number.isFinite(cv.atsScore)).map((cv) => cv.atsScore);

  // The keywords the adverts asked for and the CVs did not have, most often first.
  const missing = new Map();
  for (const cv of tailored) for (const word of cv.atsMissing || []) { const key = String(word).trim(); if (key) missing.set(key, (missing.get(key) || 0) + 1); }
  const often = [...missing].filter(([, times]) => times > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);

  // Compared only when there is a scored CV with a reply and one without.
  const sent = roles.filter((item) => reached(item).submitted && item.atsKind !== 'requirements' && Number.isFinite(item.atsScore));
  const [answered, silent] = [sent.filter((item) => reached(item).reply), sent.filter((item) => !reached(item).reply)].map((list) => list.map((item) => item.atsScore));

  // ---------- The list and the open one ----------
  const box = el('div', { class: 'cvs' }), list = el('ul', { class: 'cvs-list', id: 'cvs-list' }), count = el('p', { class: 'cd-ws-sub', role: 'status' }), place = el('div', { class: 'cvs-open' });
  const search = el('input', { type: 'search', maxlength: '120', autocomplete: 'off', oninput: () => { all = false; show(); } });
  let open = null, all = false;

  const state = (cv) => (cv.sent ? 'sent' : cv.current ? 'not sent yet' : 'an older version');
  // Its score with the goal it was measured against, else the customer's own of today, as in its panel.
  function score(cv) {
    if (!Number.isFinite(cv.atsScore)) return el('span', { class: 'cvs-score' }, el('small', { text: 'No score' }));
    const limits = cv.atsKind === 'ats-hound' ? { ...cvLimits, goal: cv.atsDetail?.goal ?? cvLimits.goal } : {};
    return el('span', { class: 'cvs-score', 'data-tone': scoreTone(cv.atsScore, cv.atsKind, limits) }, el('strong', { text: points(cv.atsScore, cv.atsKind) }), el('small', { text: scoreWord(cv.atsScore, cv.atsKind, limits) }));
  }
  const row = (cv) => el('li', {}, el('button', { type: 'button', 'data-cv': cv.id, 'aria-current': String(cv === open), onclick: () => see(cv, true) },
    el('span', { class: 'cvs-what' }, el('strong', { text: roleName(cv) }), el('span', { text: [cv.company, day(cv.createdAt)].filter(Boolean).join(' · ') }), el('span', { text: state(cv)[0].toUpperCase() + state(cv).slice(1) + ' · Template: ' + templateOf(cv.made) })), score(cv)));

  function show() {
    const text = plainText(search.value).trim(), found = tailored.filter((cv) => !text || plainText([cv.role, cv.company, cv.filename].join(' ')).includes(text)), cut = all || found.length <= FIRST + 1 ? found : found.slice(0, FIRST);
    count.textContent = !text ? plural(tailored.length, 'CV') + (hound.length ? ', ' + scorer('ats-hound') + ' ' + average(hound) + ' on average' : '') : found.length ? found.length + ' of ' + plural(tailored.length, 'CV') : 'No CV with these words.';
    list.replaceChildren(...cut.map(row), ...(found.length > cut.length ? [el('li', {}, act('Show all ' + found.length, () => { all = true; show(); list.children[FIRST]?.querySelector('button')?.focus(); }))] : []));
  }
  // Where the application of this CV stands, with the way to it.
  function standing(cv) {
    const role = roleOf.get(cv.id);
    return [role ? stageChip(role) : chip(cv.sent ? 'Sent' : cv.current ? 'Not sent yet' : 'An older version', 'muted'), role ? el('button', { type: 'button', class: 'gh-link-button', text: 'See the role', 'aria-label': 'See the role ' + role.role, onclick: () => pane.go('jobs', { job: role.id }) }) : null].filter(Boolean);
  }
  // A new version with another layout is there: the list and the role are read again, and the CV of that role stands open.
  async function again(cv) {
    const role = roleOf.get(cv.id)?.id;
    await Promise.all([pane.again('file'), pane.again('progress')]);
    pane.changed();
    pane.go('resume', { job: role, open: true });
    pane.say('The CV has its new layout.');
  }
  const panelOf = (cv) => cvPanel(cv.id, { role: () => standing(cv), made: () => again(cv) });
  function see(cv, focus) {
    open = cv;
    list.querySelectorAll('[data-cv]').forEach((button) => button.setAttribute('aria-current', String(button.dataset.cv === cv.id)));
    const back = act('Back to the list', () => { box.removeAttribute('data-open'); list.querySelector('[data-cv="' + CSS.escape(cv.id) + '"]')?.focus(); }, { class: 'button secondary compact cvs-back' });
    place.replaceChildren(back, panelOf(cv));
    box.toggleAttribute('data-open', focus);
    if (focus && box.clientWidth < WIDE) { back.focus({ preventScroll: true }); box.scrollIntoView({ block: 'start' }); }
  }

  const more = [
    fold('The CV they gave us', uploaded.length ? 'Uploaded ' + day(uploaded[0].createdAt) : 'No CV yet', [uploaded.length ? shortList(uploaded.map((cv, index) => line(view(cv), 'Uploaded ' + when(cv.createdAt), index ? null : chip('In use', 'info'))), '', 2) : null,
      el('div', { class: 'cd-ws-actions' }, act(uploaded.length ? 'Upload a newer one' : 'Upload their CV', () => pane.go('details', { part: 'CV' })))].filter(Boolean), { open: !tailored.length }),
    often.length ? fold('Keywords missing in more than one CV', plural(often.length, 'word'), [el('ul', { class: 'cd-keywords' }, often.map(([word, times]) => el('li', {}, word, el('b', { text: '×' + times })))), note('Add the ones that are true to their own CV, and every next one starts stronger.')]) : null,
    answered.length && silent.length ? fold('Score and replies', '', [el('div', { class: 'cd-compare' }, [[answered, 'with a reply'], [silent, 'without one yet']].map(([scores, text]) => el('div', {}, el('strong', { text: String(average(scores)) }), el('span', { text: 'average of ' + scorer('ats-hound') + ' for ' + plural(scores.length, 'application') + ' ' + text })))),
      note(average(answered) > average(silent) ? 'CVs with a higher score bring more replies here.' : 'The score is not what holds replies back here. Look at the roles and the timing.')]) : null,
  ].filter(Boolean);
  if (!tailored.length) return [template(pane, cvFormats), part('CVs made for a role', note('None yet. They appear here as they are made.')), ...more];

  show();
  box.append(el('div', { class: 'cvs-side' }, template(pane, cvFormats, () => { if (open) place.lastElementChild.replaceWith(panelOf(open)); }), el('section', { class: 'cd-ws-card' }, el('h3', { text: 'CVs made for a role' }), el('label', { class: 'cvs-search' }, 'Search', search), count, list), ...more), place);
  // Beside the list one CV is always open: the newest, or that of the role the address names. A phone begins with the list, except after a new layout (open).
  const first = tailored.find((cv) => pane.options.job && roleOf.get(cv.id)?.id === pane.options.job) || tailored[0];
  new ResizeObserver(() => { if (!open && (box.clientWidth >= WIDE || pane.options.open)) see(first, Boolean(pane.options.open)); }).observe(box);
  return box;
}
