// One setting of the tool as a person changes it, and its value in words: in the settings of a customer and the values for everybody
// (staff-engine-sheet.js), for many customers at once (staff-control.js) and in a CV template (staff-cv-templates.js).
import { choiceRow } from '/staff-pick.js';
import { act, el } from '/staff-customer-kit.js';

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
export const typed = new Map();
export const stored = (key, value) => { if ((typed.get(key) ?? '').trim() === (value ?? '')) typed.delete(key); };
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
