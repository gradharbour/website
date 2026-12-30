// The one drop-down of Operations for a list that needs a search, or where several things are chosen. A short list stays the browser's own
// select, and up to four short choices stand side by side (choiceRow, below).
//   pick('Target roles', 'roles', { value, choices, many: true, own: true, maxlength: '400' })
// The box is a real field of its form: form.elements.roles.value is exactly what a text box would hold, several choices joined with ", ".
// It is written only when somebody chooses or types, so an answer from before this list stays letter for letter as it is, also when it is not in
// the list. own: what is typed can be used as it is. choices: words, { value, label, more, face } (face makes a small picture before it), or a function that gives them when it opens.
import { plainText } from '/portal-shared.js';
import { el } from '/staff-crm-kit.js';

const MOST = 200; // lines drawn at once: with more, typing is quicker than looking
const same = (a, b) => plainText(a) === plainText(b);
const asChoice = (item) => (typeof item === 'string' ? { value: item, label: item } : item);
// Several answers in one text, as the server reads them (serviceList in application-service.mjs).
export const splitList = (text) => String(text ?? '').split(/[,;\n]/).map((part) => part.trim()).filter(Boolean);
// The choices with every typed word in them, those that begin with it first.
export function matching(choices, typed) {
  const text = plainText(typed).trim();
  if (!text) return choices;
  const parts = text.split(/\s+/);
  const found = choices.filter((item) => { const line = plainText(item.label + ' ' + (item.more || '')); return parts.every((part) => line.includes(part)); });
  const first = (item) => plainText(item.label).startsWith(text);
  return [...found.filter(first), ...found.filter((item) => !first(item))];
}

// Keeps an open panel beside its box, over it when there is more room there. The style sheet makes it a sheet on a phone, above the keyboard (--keys).
// The function it gives is told when the panel opens and closes. shut: the box has left the screen. Also for the filters of Jobs found (staff-filter-row.js).
// tall and least: how tall and how wide it is at most and at least.
export function beside(pop, box, shut, { tall = 380, least = 260 } = {}) {
  const place = () => {
    const spot = box.getBoundingClientRect();
    const under = innerHeight - spot.bottom - 18;
    const over = spot.top - 18;
    const above = under < 280 && over > under;
    const width = Math.min(Math.max(spot.width, least), innerWidth - 24);
    pop.toggleAttribute('data-above', above);
    for (const [key, size] of [['--w', width], ['--x', Math.max(12, Math.min(spot.left, innerWidth - width - 12))], ['--y', above ? innerHeight - spot.top + 6 : spot.bottom + 6], ['--h', Math.min(tall, above ? over : under)],
      ['--keys', Math.max(0, innerHeight - (globalThis.visualViewport ? visualViewport.height + visualViewport.offsetTop : innerHeight))]]) pop.style.setProperty(key, Math.round(size) + 'px');
    if (spot.bottom < 0 || spot.top > innerHeight) shut();
  };
  const moved = (event) => { if (!(event.target instanceof Node && pop.contains(event.target))) place(); };
  return (open) => {
    for (const [target, type] of [[window, 'scroll'], [window, 'resize'], [globalThis.visualViewport, 'resize']]) target?.[open ? 'addEventListener' : 'removeEventListener'](type, moved, { capture: true, passive: true });
    if (open) place();
  };
}

let made = 0;
export function pick(label, name, { value = '', choices = [], many = false, own = false, empty = '', wide = false, hint = '', ...more } = {}) {
  const id = 'pick-' + ++made;
  // What the form sends. It lies invisible under the box; a press on the label or a missing answer brings the keyboard to the box.
  const field = el('input', { id, class: 'pick-value', name, type: 'text', tabindex: '-1', autocomplete: 'off', ...more, value: value ?? '' });
  const opener = el('button', { type: 'button', class: 'pick-open', popovertarget: id + '-pop', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', disabled: more.disabled });
  const chips = el('span', { class: 'pick-chips' });
  const box = el('div', { class: 'pick-box' }, field, opener, chips);
  const find = el('input', { class: 'pick-find', type: 'text', role: 'combobox', 'aria-label': 'Find in ' + label, 'aria-autocomplete': 'list', 'aria-expanded': 'true', 'aria-controls': id + '-list',
    autocomplete: 'off', spellcheck: 'false', maxlength: more.maxlength });
  const list = el('ul', { class: 'pick-lines', id: id + '-list', role: 'listbox', tabindex: '-1', 'aria-label': label, 'aria-multiselectable': many ? 'true' : null });
  const told = el('p', { class: 'pick-note', role: 'status' });
  // On a phone it is a sheet from the bottom, with its name and a button to leave it.
  const pop = el('div', { class: 'pick-pop g-float', id: id + '-pop', popover: 'auto' },
    el('div', { class: 'pick-head' }, el('strong', { text: label }), el('button', { type: 'button', class: 'button secondary compact', text: 'Done', onclick: () => shut() })), el('div', { class: 'pick-search' }, find), list, told);
  const root = el('div', { class: 'pick' + (many ? ' is-many' : '') + (wide ? ' is-wide' : '') }, el('label', { for: id }, label, hint ? el('small', { text: hint }) : null), box, pop);

  // Where several stand in one text, a choice with a comma in it (an employer "Example, Inc.") would be read as two: it is not offered.
  const known = () => (typeof choices === 'function' ? choices() : choices).map(asChoice).filter((item) => !many || splitList(item.value).length === 1);
  // The line that takes the answer out again, for one choice that may stay open.
  const none = () => (!many && !more.required && (empty || field.value) ? [{ value: '', label: empty || 'None' }] : []);
  const chosen = () => (many ? splitList(field.value) : field.value ? [field.value] : []);
  const nameOf = (text, all = known()) => all.find((item) => same(item.value, text))?.label || text;
  let lines = [];
  let at = 0;
  let walked = false; // the arrows were used since the last letter

  function paint() {
    const all = known();
    const have = chosen().map((text) => [text, nameOf(text, all)]);
    opener.setAttribute('aria-label', label + ': ' + (have.map(([, text]) => text).join(', ') || empty || 'nothing chosen'));
    opener.textContent = many ? '' : have[0]?.[1] || empty;
    chips.replaceChildren(...(many ? have.map(([text, shown]) => el('span', { class: 'pick-chip' }, shown, more.disabled ? null
      : el('button', { type: 'button', 'aria-label': 'Remove ' + shown, text: '×', onclick: () => { write(chosen().filter((item) => item !== text)); opener.focus(); } }))) : []));
  }
  // False when the answer would be longer than the server takes.
  function write(next) {
    const text = many ? next.join(', ') : next[0] ?? '';
    if (field.maxLength > 0 && text.length > field.maxLength) { told.textContent = 'There is no room for more.'; return false; }
    field.value = text;
    told.textContent = '';
    box.classList.remove('is-missing');
    paint();
    for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
    return true;
  }
  function choose(item) {
    if (!item) return;
    if (!many) { if (write(item.value ? [item.value] : [])) { find.value = ''; shut(); } return; }
    const have = chosen();
    const on = have.some((text) => same(text, item.value));
    // Several can be typed at once: "Berlin, Hamburg".
    const added = item.own ? splitList(item.value).filter((text) => !have.some((other) => same(other, text))) : [item.value];
    if (!write(on ? have.filter((text) => !same(text, item.value)) : [...have, ...added])) return;
    find.value = '';
    draw(item.value);
  }
  // What is typed and not chosen is used when somebody goes on to something else, as in a text box: the one line with those very words, or
  // the words themselves where own words are allowed. Never a line that is only like them, or one of two with the same name.
  function keep() {
    const typed = find.value.trim();
    find.value = '';
    if (!typed) return;
    const all = [...none(), ...known()];
    const have = chosen();
    const used = (many ? splitList(typed) : [typed]).map((text) => {
      const fits = all.filter((item) => same(item.label, text) || same(item.value, text));
      return fits.length === 1 ? fits[0] : own ? asChoice(text) : null;
    }).filter((item) => item && !have.some((text) => same(text, item.value))).map((item) => item.value);
    if (used.length) write(many ? [...have, ...used] : used);
  }

  // The lines of the list. stay: the line the keyboard stays on.
  function draw(stay = null) {
    const typed = find.value.trim();
    const have = chosen();
    const all = known();
    // What is chosen and not in the list stands on top, so it can be seen and taken out.
    const others = have.filter((text) => !all.some((item) => same(item.value, text))).map(asChoice);
    const every = [...others, ...all];
    lines = matching(every, typed);
    const over = lines.length - MOST;
    lines = lines.slice(0, MOST);
    lines.unshift(...none().filter((item) => !typed || same(item.label, typed)));
    if (own && typed && ![...lines, ...every].some((item) => same(item.label, typed) || same(item.value, typed))) lines.push({ value: typed, label: (many ? 'Add “' : 'Use “') + typed + '”', own: true });
    const isOn = (item) => (item.value ? have.some((text) => same(text, item.value)) : !have.length);
    list.replaceChildren(...lines.map((item, index) => el('li', { role: 'option', id: id + '-' + index, class: item.own ? 'pick-line is-own' : 'pick-line', 'aria-selected': String(!item.own && isOn(item)), onclick: () => { at = index; choose(item); } },
      item.face?.() || null, el('span', { text: item.label }), item.more ? el('small', { text: item.more }) : null)));
    told.textContent = !lines.length ? (own ? 'Type it in the box above.' : 'Nothing here fits.') : over > 0 ? over + ' more. Type to find them.' : '';
    const kept = stay === null ? (typed ? 0 : lines.findIndex((item) => item.value && isOn(item))) : lines.findIndex((item) => same(item.value, stay));
    go(many && stay === null ? 0 : Math.max(0, kept));
  }
  // A list without a search goes to the next line with that letter, as a select does.
  function jump(letter) {
    const next = [...lines.keys()].map((step) => (at + 1 + step) % lines.length).find((index) => plainText(lines[index].label).startsWith(plainText(letter)));
    if (next !== undefined) go(next);
  }
  function go(index) {
    if (!lines.length) { find.removeAttribute('aria-activedescendant'); list.removeAttribute('aria-activedescendant'); return; }
    at = (index + lines.length) % lines.length;
    [...list.children].forEach((line, place) => line.classList.toggle('is-at', place === at));
    for (const part of [find, list]) part.setAttribute('aria-activedescendant', id + '-' + at);
    const line = list.children[at];
    if (line.offsetTop < list.scrollTop) list.scrollTop = line.offsetTop;
    else if (line.offsetTop + line.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = line.offsetTop + line.offsetHeight - list.clientHeight;
  }

  const hold = beside(pop, box, () => shut());
  function shut() {
    if (!pop.matches?.(':popover-open')) return;
    pop.hidePopover();
    opener.focus({ preventScroll: true });
  }
  // What the panel is tall when it opens: a sheet, or a panel over its box, keeps that while lines go (--open in staff-premium.css).
  const settle = () => pop.style.setProperty('--open', pop.offsetHeight + 'px');
  function begin(typed = '') {
    if (opener.disabled || !pop.showPopover) return;
    if (!pop.matches(':popover-open')) { pop.showPopover(); settle(); }
    find.value = find.hidden ? '' : typed;
    draw();
    if (find.hidden && typed) jump(typed);
    (find.hidden ? list : find).focus({ preventScroll: true });
  }
  pop.addEventListener('beforetoggle', (event) => {
    const open = event.newState === 'open';
    opener.setAttribute('aria-expanded', String(open));
    if (!open) { hold(false); pop.style.removeProperty('--open'); keep(); return; }
    find.value = '';
    find.hidden = !own && known().length <= 8;
    draw();
    hold(true);
  });
  // With a finger the keyboard of the phone comes only when the search is pressed.
  pop.addEventListener('toggle', (event) => {
    if (event.newState !== 'open' || pop.contains(document.activeElement)) return;
    draw();
    settle();
    (find.hidden || matchMedia('(pointer: coarse)').matches ? list : find).focus({ preventScroll: true });
  });
  find.addEventListener('input', () => { walked = false; draw(); });
  // Pressing a line leaves the keyboard where it is.
  list.addEventListener('mousedown', (event) => event.preventDefault());
  pop.addEventListener('keydown', (event) => {
    if (event.isComposing || event.target.closest('.pick-head')) { if (event.key !== 'Escape') return; }
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: lines.length - 1 }[event.key];
    if (step !== undefined) { walked = true; go(step); }
    else if (event.key === 'Enter' || (event.key === ' ' && event.target === list)) choose(lines[at]);
    // Only this list closes, not the window or the sheet it stands in.
    else if (event.key === 'Escape') { event.stopPropagation(); find.value = ''; shut(); }
    else if (event.key === 'Backspace' && many && !find.value && chosen().length) { write(chosen().slice(0, -1)); draw(); }
    // On to the next box, from this one: with the line the arrows went to, or with what was typed (keep).
    else if (event.key === 'Tab') {
      if (walked && find.value.trim() && lines[at]) {
        if (!many || !chosen().some((text) => same(text, lines[at].value))) choose(lines[at]);
        find.value = '';
      }
      shut();
      return;
    } else if (event.target === list && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) jump(event.key);
    else return;
    event.preventDefault();
  });
  // A letter on the closed box opens it and is the first of the search.
  opener.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') begin();
    else if (event.key.length === 1 && event.key !== ' ') begin(event.key);
    else return;
    event.preventDefault();
  });
  field.addEventListener('focus', () => opener.focus());
  field.addEventListener('invalid', (event) => {
    event.preventDefault();
    box.classList.add('is-missing');
    opener.setAttribute('aria-label', label + ': an answer is needed');
    if (field.form?.querySelector(':invalid:not(fieldset)') === field) opener.focus();
  });
  // Another part of the page fills the box in: root.fill('Dublin').
  root.fill = (text) => { field.value = text ?? ''; box.classList.remove('is-missing'); paint(); };
  // The choices are known now, or are others: an open list shows them, and what is typed and the line of the keyboard stay.
  root.again = () => { paint(); if (pop.matches?.(':popover-open')) draw(lines[at]?.value ?? null); };
  root.field = field;
  root.opener = opener;
  paint();
  return root;
}

// Up to four short choices side by side. It is one group of radio buttons, so form.elements[name].value is the chosen one, and row.value too.
export function choiceRow(label, name, choices, value) {
  const buttons = choices.map(([key, text]) => el('label', {}, el('input', { type: 'radio', name, value: key, checked: key === value }), el('span', { text })));
  const row = el('fieldset', { class: 'pick-row' }, el('legend', { text: label }), el('div', {}, buttons));
  const radios = buttons.map((button) => button.querySelector('input'));
  Object.defineProperty(row, 'value', { get: () => radios.find((radio) => radio.checked)?.value ?? '', set: (key) => { for (const radio of radios) radio.checked = radio.value === key; } });
  return row;
}
