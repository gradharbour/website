// Operations > Control: every setting of the tool that finds roles and writes CVs. The list of settings comes with the answer of the server
// (server/engine-settings.mjs) and nothing here repeats it: a new setting shows by itself, in its group.
//   openSettings   the sheet of one customer: their own values, or the ones for everybody
//   defaultsView   the values for everybody and for the team, in Control > Defaults
// What is stored is a code, what is shown is its label. A value is saved as soon as it is chosen, with the version this page last saw.
import { api } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { customerChanged, dublinDay, openCustomer } from '/staff-crm-kit.js';
import { writeAgain } from '/staff-cv-again.js';
import { choiceRow } from '/staff-pick.js';
import { keepFocus, shortWhen } from '/staff-desk.js';
import { act, chip, el, longDay, note, person, plural } from '/staff-customer-kit.js';

// ---------- Words ----------
const EMPTY = { goal: 'None', owner: 'Nobody', 'gh.sections': 'As "Order of sections"' };
const choicesOf = (entry) => (entry.kind === 'switch' ? [{ value: true, label: 'On' }, { value: false, label: 'Off' }] : entry.choices || []);
// A value in words. null: nothing was chosen, so the look of the CV decides (or nobody, or no goal).
export function valueText(entry, value) {
  if (value === null || value === undefined) return EMPTY[entry.key] || 'As the look';
  if (entry.kind === 'hours') return value[0].start + ' to ' + value[0].end;
  if (entry.kind === 'text') return value ? 'Written' : 'Empty';
  if (entry.kind === 'list' && value.length === entry.choices.length) return 'All';
  if (entry.kind === 'list' || entry.kind === 'order') return value.map((item) => entry.choices.find((choice) => choice.value === item)?.label || item).join(', ');
  return choicesOf(entry).find((choice) => choice.value === value)?.label ?? String(value);
}
// Where a customer stands: running, paused, ready or blocked. From the server's own state (autopilotStatesFor in applydesk-autopilot.mjs),
// and blocked too when nobody can start them because their permission to work has ended.
export const place = (row) => (row.running && !['service-off', 'service-ended'].includes(row.state) ? 'running' : ['paused', 'ready'].includes(row.state) && !row.visaEnded ? row.state : 'blocked');
export const stateChip = (row) => (row.deleting ? chip('Being deleted', 'bad') : chip(...{ running: ['Running', 'good'], paused: [row.pausedUntil ? 'Paused until ' + longDay(row.pausedUntil) : 'Paused', 'warn'], ready: ['Ready', 'info'], blocked: ['Blocked', 'bad'] }[place(row)]));
// Why the tool does nothing for a customer, and where that is repaired: the tab of their window and the part of it.
export function problemOf(row) {
  if (row.deleting) return ['Being deleted', 'account'];
  if (row.state === 'missing-cv') return ['CV missing', 'details', 'CV'];
  if (row.state === 'no-facts') return ['Details missing', 'details'];
  if (row.state === 'service-off') return ['Applications are off in Details', 'details'];
  if (row.state === 'service-ended') return ['Service ended' + (row.endedOn ? ' ' + shortWhen(row.endedOn) : ''), 'services'];
  if (row.visaEnded) return ['Permission to work ended', 'details', 'Right to work'];
  if (row.facts === 'check') return ['Facts to check', 'details', 'Facts for the CV'];
  return null;
}

// The box for the day of a pause: from tomorrow on in Dublin, up to a year. pick(day) is called when the button is pressed, so typing a date
// changes nothing yet.
export function dayBox(button, pick) {
  const ahead = (days) => dublinDay(new Date(Date.parse(dublinDay() + 'T12:00:00Z') + days * 86400000));
  const day = el('input', { type: 'date', name: 'pausedUntil', required: true, min: ahead(1), max: ahead(364), 'data-id': 'until:day' });
  return el('form', { class: 'es-until', onsubmit: (event) => { event.preventDefault(); if (day.reportValidity()) pick(day.value); } },
    el('label', { class: 'es-field' }, 'Start again by itself on', day), el('button', { type: 'submit', class: 'button secondary compact', 'data-id': 'until:save', text: button }));
}

// ---------- One control ----------
let boxes = 0;
// What a person changes one setting with. value: what counts now, odd: a saved value that is no choice any more, none: the words of the
// choice "nothing" (null). blank: nothing is chosen yet, for a change of many. change(value) is called with the code to store. Up to four short choices stand side by side, more are a list.
export function settingBox(entry, { value, odd, none = '', blank = false, disabled = false, change }) {
  const name = 'setting-' + ++boxes, hint = entry.hint ? el('small', { text: entry.hint }) : null;
  const mark = (index) => entry.key + ':' + index; // finds the same control again after it was drawn anew
  if (entry.kind === 'text') return textBox(entry, { value, disabled, change, hint });
  if (entry.kind === 'order') return orderBox(entry, { value, none, disabled, change, hint, mark });
  if (entry.kind === 'hours') return hoursBox(entry, { value, disabled, change, hint, name });
  if (entry.kind === 'list') {
    const ticks = entry.choices.map((choice, index) => el('input', { type: 'checkbox', checked: value.includes(choice.value), disabled, 'data-id': mark(index), onchange: ({ target }) => {
      const next = entry.choices.filter((item, at) => ticks[at].checked).map((item) => item.value);
      if (next.length) change(next); else target.checked = true; // nothing at all is no answer: the last one stays
    } }));
    return el('fieldset', { class: 'es-ticks' }, el('legend', {}, entry.label, hint), el('div', {}, ticks.map((tick, index) => el('label', { class: 'crm-check' }, tick, el('span', { text: entry.choices[index].label })))));
  }
  const choices = [...(none ? [{ value: null, label: none }] : []), ...choicesOf(entry)];
  if (entry.kind === 'number' && !choices.length) return el('label', { class: 'es-field' }, entry.label, hint, numberInput(entry, value, disabled, mark(0), change));
  const at = choices.findIndex((choice) => choice.value === value);
  if ((blank || at >= 0) && odd === undefined && entry.kind !== 'number' && choices.length <= 4 && choices.every((choice) => choice.label.length <= 11)) {
    const row = choiceRow(entry.label, name, choices.map((choice, index) => [String(index), choice.label]), String(at));
    row.classList.add('es-choice');
    if (hint) row.querySelector('legend').append(hint);
    row.querySelectorAll('input').forEach((radio, index) => {
      radio.disabled = disabled;
      radio.dataset.id = mark(index);
      radio.addEventListener('change', () => change(choices[index].value));
    });
    return row;
  }
  const select = el('select', { 'data-id': mark(0), disabled }, choices.map((choice, index) => el('option', { value: String(index), text: choice.label })));
  if (blank) select.prepend(el('option', { value: 'odd', text: 'Choose' }));
  else if (odd !== undefined || at < 0) select.append(el('option', { value: 'odd', text: odd === undefined && entry.kind === 'number' ? String(value) : 'Other: ' + (odd === undefined ? value : valueText(entry, odd)) }));
  const other = entry.kind === 'number' ? el('span', { class: 'es-other', hidden: true }, numberInput(entry, value, disabled, mark(1), change, entry.label + ', another number')) : null;
  if (other) select.append(el('option', { value: 'other', text: 'Another number' }));
  const now = select.value = odd !== undefined || at < 0 ? 'odd' : String(at);
  select.addEventListener('change', () => {
    if (other) other.hidden = select.value !== 'other';
    if (select.value === 'other') other.querySelector('input').focus();
    else if (select.value !== 'odd' && select.value !== now) change(choices[Number(select.value)].value);
  });
  return el('div', { class: 'es-field' }, el('label', {}, entry.label, hint, select), other);
}

function numberInput(entry, value, disabled, id, change, label = null) {
  const input = el('input', { type: 'number', min: entry.min, max: entry.max, step: '1', inputmode: 'numeric', required: true, autocomplete: 'off', disabled, 'data-id': id, 'aria-label': label, value: value ?? '' });
  input.addEventListener('change', () => { if (input.reportValidity() && Number(input.value) !== value) change(Number(input.value)); });
  return input;
}

// All of the choices, one under the other, each with a button that moves it up. Nothing chosen yet: the button begins with the order of the list.
function orderBox(entry, { value, none, disabled, change, hint, mark }) {
  const now = value ?? entry.choices.map((choice) => choice.value), name = (item) => entry.choices.find((choice) => choice.value === item).label;
  const up = (at) => change(now.with(at - 1, now[at]).with(at, now[at - 1]));
  return el('fieldset', { class: 'es-ticks' }, el('legend', {}, entry.label, hint, value || !none ? null : el('small', { text: 'Now: ' + none.toLowerCase() })),
    el('ol', { class: 'es-order' }, now.map((item, at) => el('li', {}, el('span', { text: name(item) }),
      at ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': mark(item), disabled, 'aria-label': name(item) + ': move up', text: 'Move up', onclick: () => up(at) }) : null))));
}

const hour = (at) => String(at).padStart(2, '0') + ':00';
function hoursBox(entry, { value, disabled, change, hint, name }) {
  const [{ start, end }] = value;
  const list = (label, now, first, last, id) => {
    const times = [...new Set([...Array.from({ length: last - first + 1 }, (item, index) => hour(first + index)), now])].sort();
    return el('label', { for: name + id }, label, el('select', { id: name + id, disabled, 'data-id': entry.key + ':' + id, onchange: save }, times.map((time) => el('option', { value: time, text: time, selected: time === now }))));
  };
  const from = list('From', start, 0, 23, 0), to = list('To', end, 1, 24, 1);
  const box = el('fieldset', { class: 'es-ticks' }, el('legend', {}, entry.label, hint), el('div', { class: 'es-hours' }, from, to));
  function save() {
    const [first, last] = [from, to].map((part) => part.querySelector('select').value);
    // The end lies after the start: said at the box, and nothing is saved until it does.
    to.querySelector('select').setCustomValidity(first < last ? '' : 'Choose an end after the start.');
    if (to.querySelector('select').reportValidity()) change([{ start: first, end: last }]);
  }
  return box;
}

// What was typed and not saved yet: a save of another setting, a refusal or a lost connection does not take it away. It goes when it is stored.
const typed = new Map();
const stored = (key, value) => { if ((typed.get(key) ?? '').trim() === (value ?? '')) typed.delete(key); };
function textBox(entry, { value, disabled, change, hint }) {
  const count = el('small', { 'aria-hidden': 'true' });
  const box = el('textarea', { rows: '4', maxlength: entry.max, disabled, 'data-id': entry.key + ':0', value: typed.get(entry.key) ?? value });
  const press = act('Save the text', () => change(box.value.trim() || null), { 'data-id': entry.key + ':1' });
  const show = () => {
    if (box.value === value) typed.delete(entry.key); else typed.set(entry.key, box.value);
    press.hidden = !typed.has(entry.key);
    count.textContent = box.value.length + ' of ' + entry.max;
  };
  box.addEventListener('input', show);
  show();
  return el('div', { class: 'es-field' }, el('label', {}, entry.label, hint, box), el('div', { class: 'es-under' }, press, count));
}

// ---------- The settings of a group ----------
// Each setting once, with its control and under it where its value comes from. own: the values saved here. base: what counts without them
// (null: nothing). words: how the two are called here. Settings with the same part (the places to look, the sections) are ticks together.
function settingRows(entries, { own, odd, base, value = (entry) => own[entry.key] ?? base(entry), disabled = false, reads, words, more = () => null, change, clear }) {
  // What reads the setting now. A switch that nothing reads says so, it does not look as if it did something.
  const use = (entry) => (entry.unknownTo ? 'New: ' + entry.unknownTo.join(', ') + (entry.unknownTo.length > 1 ? ' do' : ' does') + ' not know ' + (entry.part ? '“' + entry.label + '”' : 'it') + ' yet' : reads || entry.by === 'server' ? '' : entry.by === 'both' ? 'Used by our pages. The tool does not read it yet.' : 'Not in use yet');
  const back = (entry) => { const now = base(entry); return words.back + ' (' + valueText(entry, now) + ')'; };
  const row = (entry) => {
    const shared = base(entry), mine = Object.hasOwn(own, entry.key), wrong = odd[entry.key];
    const box = settingBox(entry, { value: value(entry), odd: wrong, none: shared === null || shared === undefined ? valueText(entry, null) : '', disabled, change: (next) => change(entry, next) });
    const lines = [use(entry), wrong !== undefined ? words.odd : mine ? words.own : words.same, more(entry)].filter(Boolean);
    return el('div', { class: 'es-row', 'data-setting': entry.key }, box, el('p', { class: 'es-line' }, el('span', { text: lines.join(' · ') }),
      (mine || wrong !== undefined) && !disabled ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': entry.key + ':back', text: back(entry), onclick: () => clear([entry.key]) }) : null));
  };
  const ticks = (part, list) => {
    const mine = list.filter((entry) => Object.hasOwn(own, entry.key) || odd[entry.key] !== undefined);
    return el('div', { class: 'es-row' }, el('fieldset', { class: 'es-ticks' }, el('legend', {}, part, list[0].partHint ? el('small', { text: list[0].partHint }) : null), el('div', {}, list.map((entry) => el('label', { class: 'crm-check', 'data-setting': entry.key },
      el('input', { type: 'checkbox', checked: value(entry), disabled, 'data-id': entry.key + ':0', onchange: ({ target }) => (target.checked === base(entry) && Object.hasOwn(own, entry.key) ? clear([entry.key]) : change(entry, target.checked)) }),
      el('span', {}, entry.label, Object.hasOwn(own, entry.key) ? el('small', { text: ' ' + words.mark }) : null))))),
    el('p', { class: 'es-line' }, el('span', { text: [use(list.find((entry) => entry.unknownTo) || list[0]), mine.length ? plural(mine.length, words.mark + ' choice') : words.same].filter(Boolean).join(' · ') }),
      mine.length && !disabled ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': part + ':back', text: words.back + ' for these', onclick: () => clear(mine.map((entry) => entry.key)) }) : null));
  };
  const parts = Map.groupBy(entries, (entry) => entry.part || entry.key);
  return [...parts].map(([part, list]) => (list[0].part ? ticks(part, list) : row(list[0])));
}
// The change as the routes take it. Three values have a home of their own.
export const changeOf = (entry, value) => (['running', 'dailyCap', 'goal'].includes(entry.key) ? { [entry.key]: value } : { settings: { [entry.key]: value } });
const typing = (text, error = false) => ({ text, error });

// Draws box now, or as soon as the person in it lets go: not while a list is open, a number is typed or a button is held down.
function calmly(box, draw) {
  const field = 'select, input[type=number]';
  let [at, held, late] = [false, false, false];
  const paint = () => { late = at || held; if (!late) draw(); };
  const free = () => setTimeout(() => { if (late) paint(); });
  box.addEventListener('pointerdown', ({ target }) => {
    if (target.matches(field)) { at = true; return; }
    held = true;
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { held = false; free(); }, { once: true });
  });
  for (const type of ['keydown', 'input']) box.addEventListener(type, ({ target }) => { if (target.matches(field)) at = true; });
  // "Another number" is no answer yet: its own box has the keyboard then.
  box.addEventListener('change', ({ target }) => { at = target.value === 'other'; free(); });
  box.addEventListener('focusout', ({ target, relatedTarget }) => { at = Boolean(relatedTarget?.matches(field) && target.closest('.es-field')?.contains(relatedTarget)); free(); });
  return paint;
}

// ---------- The sheet of one customer ----------
let openFor = null; // the customer whose sheet is open, and what draws it again
export async function openSettings({ id, name = '', opener = null, tab = 'search', closed = () => {} }) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), content = el('div', { class: 'es-sheet' }, note('Loading the settings…'));
  // news: read after somebody else's change, and taken when it is drawn. Until then a save goes with what this person sees, so the server says
  // when that is no longer so.
  let model = null, news = null, waiting = 0, untilOpen = false, chain = Promise.resolve();
  const paint = calmly(content, () => { if (!waiting) draw(); }), again = writeAgain(id); // the same part each time, so what is open in it stays
  typed.clear();
  const mine = openFor = { id, answer: (next) => { if (!waiting) { news = next; paint(); } } };
  openSheet({ kicker: 'Settings', title: name || 'Customer', body: [content, said], opener,
    leave: () => !typed.size || window.confirm('What you typed is not saved. Close anyway?'), closed: () => { if (openFor === mine) { openFor = null; typed.clear(); } closed(); } });
  const tell = ({ text, error }) => { said.textContent = text; said.toggleAttribute('data-error', error); };

  // One save after the other, each with the version the one before it brought.
  function save(change, told = 'Saved.') {
    waiting += 1;
    tell(typing('Saving…'));
    chain = chain.then(async () => {
      let words = typing(told);
      try {
        model = await api(person(id, 'engine'), { method: 'PUT', data: { version: model.version, change } });
        for (const [key, value] of Object.entries(change.settings || {})) stored(key, value);
        customerChanged(id, { engine: model });
      } catch (error) {
        if (error.answer?.current) model = error.answer.current;
        words = typing(error.message, true);
      }
      news = null; // the answer of a save is newer
      waiting -= 1;
      if (openFor !== mine) return;
      paint();
      tell(words);
    });
  }

  const leaveFor = (detail) => { closeSheet(); openCustomer({ id, email: model.customer.email, ...detail }); };
  function head() {
    const { state, running, missing, usedSince, toolReads, changed, started, pausedUntil } = model;
    const can = running || ['ready', 'paused'].includes(state) && !missing.length, problem = problemOf(model);
    return el('div', { class: 'es-head', 'data-setting': 'running' },
      el('div', { class: 'cd-ws-row' }, stateChip(model), el('button', { type: 'button', class: 'button ' + (running ? 'secondary' : 'primary') + ' compact', 'data-id': 'running', disabled: !can, text: running ? 'Pause' : 'Start',
        onclick: () => save({ running: !running }, running ? 'Paused. Nothing new is done for this customer.' : 'Started. The customer gets an email.') }),
        started && !model.deleting && !untilOpen ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': 'until', text: pausedUntil ? 'Another day' : 'Pause until a day', onclick: () => { untilOpen = true; draw(); content.querySelector('[data-id="until:day"]').focus(); } }) : null,
        pausedUntil && !untilOpen ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': 'until:none', text: 'Stay paused without a day', onclick: () => save({ running: false }, 'Paused until somebody starts it again.') }) : null),
      untilOpen ? dayBox('Pause until this day', (day) => { untilOpen = false; save({ pausedUntil: day }, 'Paused. It starts again by itself in the morning of ' + longDay(day) + '.'); }) : null,
      missing.length ? el('ul', { class: 'cd-needs' }, missing.map((text) => el('li', { text }))) : null,
      problem ? act(problem[0] + ': go there', () => leaveFor({ tab: problem[1], part: problem[2] })) : null,
      note(usedSince ? 'The tool works with these settings since ' + shortWhen(usedSince) + '.' : toolReads ? 'The tool takes these settings with its next run.' : 'No tool that reads these settings is connected yet. They are kept for it.'),
      el('p', { class: 'es-line' }, el('span', { text: changed ? 'Last change ' + shortWhen(changed.updatedAt) + ' by ' + changed.updatedBy : 'Nothing was changed for this customer yet.' }),
        changed ? el('button', { type: 'button', class: 'gh-link-button', text: 'History', onclick: () => leaveFor({ tab: 'timeline', topic: 'runs' }) }) : null));
  }
  function draw() {
    const kept = typed.size;
    if (news) [model, news] = [news, null];
    keepFocus(content, () => {
      const entries = model.catalogue.filter((entry) => entry.group === tab && entry.key !== 'running'), mineToo = Object.keys(model.own).length;
      content.replaceChildren(...[head(), model.deleting ? null : again,
        el('div', { class: 'cd-seg', role: 'group', 'aria-label': 'Part of the settings' }, model.groups.map((group) => el('button', { type: 'button', text: group.label, 'data-id': 'group:' + group.id, 'aria-pressed': String(group.id === tab), onclick: () => { tab = group.id; tell(typing('')); draw(); } }))),
        el('div', { class: 'es-rows' }, settingRows(entries, { own: model.own, odd: model.odd, reads: model.toolReads,
          base: (entry) => (entry.home === 'engine_settings' ? model.shared[entry.key] ?? entry.standard : entry.key === 'goal' ? null : entry.standard),
          value: (entry) => (entry.home === 'engine_settings' ? model.settings[entry.key] ?? null : model[entry.key]),
          words: { own: 'Own value', same: '', odd: 'This is no choice any more, so the shared value counts', mark: 'own', back: 'Use the shared value' },
          more: (entry) => (entry.home !== 'engine_settings' ? 'For this customer only' : Object.hasOwn(model.own, entry.key) || model.odd[entry.key] !== undefined ? '' : 'Same for everybody'),
          change: (entry, value) => save(changeOf(entry, value)), clear: (keys) => save({ clear: keys }, 'The shared value counts again.') }),
        tab === 'search' ? el('div', { class: 'es-row' }, el('p', { class: 'es-line' }, el('span', { text: 'Roles, places, languages, pay and employers to leave out are the customer’s own answers.' }), act('Open Details', () => leaveFor({ tab: 'details', part: 'Job wanted' })))) : null),
        mineToo ? el('div', { class: 'cd-ws-actions' }, el('button', { type: 'button', class: 'button secondary compact', 'data-id': 'clear', text: 'Use the shared values for everything', onclick: () => save({ clear: 'all' }, 'The shared values count again.') })) : null].filter(Boolean));
    });
    if (kept) content.querySelectorAll('textarea').forEach((box) => box.dispatchEvent(new Event('input')));
  }

  try {
    model = await api(person(id, 'engine'));
    if (openFor !== mine) return;
    document.getElementById('d-sheet-title').textContent = model.customer.name;
    draw();
  } catch (error) {
    if (openFor === mine) content.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The settings did not load: ' + error.message }), act('Try again', () => { closeSheet(); openSettings({ id, name, opener, tab, closed }); }));
  }
}
// Somebody else changed this customer while their sheet is open: read again, unless something is typed in it.
export async function settingsChanged(id) {
  const sheet = openFor;
  if (sheet?.id !== id || typed.size) return;
  const model = await api(person(id, 'engine')).catch(() => null);
  if (model && openFor === sheet && !typed.size) sheet.answer(model);
}

// ---------- The values for everybody ----------
// Owners change, admins read. The two rows that stood in Settings keep their own routes and versions (route in the list).
export async function defaultsView(box, { owner, changed = () => {} }) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  let model = null, waiting = 0, chain = Promise.resolve();
  const content = el('div', { class: 'es-defaults' }, note('Loading the defaults…')), paint = calmly(content, () => { if (!waiting && content.isConnected) draw(); });
  box.replaceChildren(content, said);
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };

  async function put(entry, value) {
    if (entry.home === 'crm_settings.applydesk') await api(entry.route, { method: 'PUT', data: { owner: model.team.owner, parallel: model.team.parallel, [entry.key]: value, version: model.desk.version } });
    else if (entry.home === 'crm_settings.spend') await api(entry.route, { method: 'PUT', data: { key: 'spend', value: { ...model.spend.value, cloudRuns: value }, version: model.spend.version } });
    else return api('/api/staff/engine/defaults', { method: 'PUT', data: { version: model.version, change: { [entry.group === 'team' ? 'team' : 'customer']: { [entry.key]: value } } } });
    return api('/api/staff/engine/defaults');
  }
  function save(work, told = 'Saved.') {
    waiting += 1;
    tell('Saving…');
    chain = chain.then(async () => {
      let words = [told];
      try { model = await work(); changed(); }
      catch (error) {
        // Somebody else was first, here or in one of the two other places: their values show, with the reason under them.
        const now = error.answer?.current?.catalogue ? error.answer.current : error.status === 409 ? await api('/api/staff/engine/defaults').catch(() => null) : null;
        if (now) model = now;
        words = [error.message, true];
      }
      waiting -= 1;
      paint();
      tell(...words);
    });
  }
  const clear = (keys) => save(() => api('/api/staff/engine/defaults', { method: 'PUT', data: { version: model.version, change: { [model.catalogue.find((entry) => entry.key === keys[0]).group === 'team' ? 'team' : 'customer']: Object.fromEntries(keys.map((key) => [key, null])) } } }), 'The standard counts again.');

  function draw() {
    const open = content.querySelector('details[open]')?.dataset.group ?? 'team';
    const shown = model.catalogue.map((entry) => (entry.key === 'owner' ? { ...entry, choices: model.desk.team.map((email) => ({ value: email, label: email })) } : entry));
    const groups = [...model.groups].sort((a, b) => (b.id === 'team') - (a.id === 'team'));
    keepFocus(content, () => content.replaceChildren(
      note((owner ? 'A customer without a value of their own gets what is chosen here.' : 'Only an owner changes these values. You can read them.')
        + (model.changed ? ' Last change ' + shortWhen(model.changed.updatedAt) + ' by ' + model.changed.updatedBy + '.' : '')),
      el('div', { class: 'set-list' }, groups.map((group) => {
        const team = group.id === 'team', entries = shown.filter((entry) => entry.group === group.id && (team || entry.home === 'engine_settings'));
        const ours = team ? Object.fromEntries(entries.filter((entry) => entry.home !== 'crm_settings.engine' ? false : model.team[entry.key] !== entry.standard).map((entry) => [entry.key, model.team[entry.key]])) : model.customer;
        const count = entries.filter((entry) => Object.hasOwn(ours, entry.key)).length;
        const gone = team && model.team.owner && !model.desk.team.includes(model.team.owner);
        return el('details', { class: 'set-row', name: 'control-defaults', 'data-group': group.id, open: open === group.id },
          el('summary', { 'data-id': 'group:' + group.id }, el('h3', { text: team ? 'Team' : group.label }), el('span', { class: 'crm-summary', text: team ? 'Reminders, limits and what happens by itself' : count ? plural(count, 'value') + ' set by us' : 'As delivered' })),
          el('div', { class: 'set-body es-rows' }, settingRows(entries, { own: ours, odd: gone ? { ...model.odd, owner: model.team.owner + ' (no access now)' } : model.odd, reads: model.toolReads, disabled: !owner,
            base: (entry) => entry.standard, value: (entry) => (team ? model.team[entry.key] : model.customer[entry.key] ?? entry.standard),
            words: { own: 'Set by us', same: '', odd: gone ? 'This person has no access now, so the first site owner gets the tasks' : 'This is no choice any more, so the standard counts', mark: 'set by us', back: 'Use the standard' },
            more: (entry) => (team ? '' : model.own[entry.key] ? plural(model.own[entry.key], 'customer') + (model.own[entry.key] === 1 ? ' has' : ' have') + ' a value of their own' : ''),
            change: (entry, value) => save(() => put(entry, value).then((next) => { stored(entry.key, value); return next; })), clear: (keys) => (keys[0] === 'owner' ? save(() => put(shown.find((entry) => entry.key === 'owner'), null)) : clear(keys)) }),
          team ? el('p', { class: 'es-line' }, el('span', { text: 'Cloud applying is ' + (model.desk.cloudLive ? 'on' : 'off') + ' and the wording about account access is ' + (model.desk.accountAccessLive ? 'on' : 'off') + '. Nothing on this page changes these two.' })) : null));
      }))));
  }
  try { model = await api('/api/staff/engine/defaults'); draw(); }
  catch (error) { content.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The defaults did not load: ' + error.message }), act('Try again', () => defaultsView(box, { owner, changed }))); }
}
