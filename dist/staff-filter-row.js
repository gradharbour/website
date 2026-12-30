// A row of filters as on a job portal: one button for each, which says what is chosen and opens a box with its choices and how many each of them has.
// The row is one line that slides on a narrow screen. For the job search and the HR emails of Operations > Jobs found.
//   filterRow([{ name, press, on, count } or { name, says, clear, parts, find, more }], { label, show, any, reset }) -> { node, paint }
// press: a filter without a box, on and off with one press; count(): how many it leaves, null while nobody knows. says(): what is chosen in words, '' for
// nothing. clear(): takes it off.
// parts: the groups of the box, each { label, one, lines, has, set }. one: only one of its lines can be on. lines(): [[value, words, how many]].
// find: the name of a search over the lines, for a list that can be long. more: a line under them, [words, what a press does].
// show(): the words of the button that closes a box, "Show 1,234 jobs". any(): something is chosen, so "Clear all" is there. reset(): takes everything off.
import { el } from '/staff-crm-kit.js';
import { beside, matching } from '/staff-pick.js';

const DRAWN = 80;  // lines at once: with more, typing is quicker than looking
const LONG = 10;   // a list that gets its search
const number = (value) => Number(value || 0).toLocaleString('en-IE');
let made = 0;

function boxOf(one, show) {
  const id = 'filter-' + ++made, touch = () => matchMedia('(pointer: coarse)').matches;
  let drawn = []; // the lines on screen: { part, value, input, line, small }
  const find = one.find ? el('input', { type: 'search', class: 'pick-find', 'aria-label': one.find, autocomplete: 'off', spellcheck: 'false', maxlength: '80', oninput: () => draw() }) : null;
  const search = find ? el('div', { class: 'pick-search' }, find) : null, told = el('p', { class: 'pick-note', role: 'status' });
  const groups = one.parts.map((part) => el('fieldset', { class: 'ff-part' }, part.label ? el('legend', { text: part.label }) : null, el('div', {})));
  const clear = el('button', { type: 'button', class: 'button secondary compact', text: 'Clear', onclick: () => one.clear() }), done = el('button', { type: 'button', class: 'button primary compact', onclick: () => shut() });
  const more = one.more ? el('button', { type: 'button', class: 'ff-more', text: one.more[0], onclick: () => { shut(); one.more[1](); } }) : null;
  const pop = el('div', { class: 'pick-pop ff-box g-float', id, popover: 'auto', role: 'dialog', tabindex: '-1', 'aria-label': one.name },
    el('div', { class: 'pick-head' }, el('strong', { text: one.name })), search, el('div', { class: 'ff-parts' }, groups, told, more), el('div', { class: 'ff-foot' }, clear, done));
  const opener = el('button', { type: 'button', class: 'ff-button', popovertarget: id, 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
  const isOpen = () => opener.getAttribute('aria-expanded') === 'true';
  function shut() {
    if (!isOpen() || !pop.hidePopover) return;
    pop.hidePopover();
    opener.focus({ preventScroll: true });
  }

  function draw() {
    const typed = find ? find.value.trim() : '';
    let left = 0, long = false;
    drawn = [];
    one.parts.forEach((part, index) => {
      let lines = part.lines().map(([value, label, n]) => ({ value, label, n }));
      long ||= lines.length > LONG;
      if (typed) lines = part.one ? [] : matching(lines, typed);
      // What is chosen stands on top of a long list, so it can be seen and taken off.
      else if (find && !part.one) lines = [...lines.filter((line) => part.has(line.value)), ...lines.filter((line) => !part.has(line.value))];
      left += Math.max(0, lines.length - DRAWN);
      groups[index].hidden = !lines.length;
      groups[index].querySelector('div').replaceChildren(...lines.slice(0, DRAWN).map(({ value, label }) => {
        const input = el('input', { type: part.one ? 'radio' : 'checkbox', name: id + '-' + index, value }), small = el('small');
        input.addEventListener('change', () => part.set(value, input.checked));
        const line = el('label', { class: 'ff-line' }, input, el('span', { text: label }), small);
        drawn.push({ part, value, input, line, small });
        return line;
      }));
    });
    if (search) search.hidden = !long;
    told.textContent = !drawn.length ? 'Nothing here fits.' : left ? number(left) + ' more. Type to find them.' : '';
    renew();
  }
  // The ticks and the numbers of the lines on screen. The lines stay where they are, so nothing moves under a finger.
  function renew() {
    const now = new Map(one.parts.map((part) => [part, new Map(part.lines().map(([value, , n]) => [value, n]))]));
    for (const { part, value, input, line, small } of drawn) {
      const n = now.get(part).get(value);
      input.checked = part.has(value);
      small.textContent = n == null ? '' : number(n);
      line.toggleAttribute('data-none', n === 0 && !input.checked);
    }
    done.textContent = show();
    clear.disabled = !one.says();
  }

  const hold = beside(pop, opener, shut, { tall: 480, least: 300 });
  pop.addEventListener('beforetoggle', ({ newState }) => {
    opener.setAttribute('aria-expanded', String(newState === 'open'));
    if (newState !== 'open') { hold(false); pop.style.removeProperty('--open'); return; }
    if (find) find.value = '';
    draw();
    hold(true);
  });
  // With a finger the keyboard of the phone comes only when the search is pressed.
  pop.addEventListener('toggle', ({ newState }) => {
    if (newState !== 'open') return;
    pop.style.setProperty('--open', pop.offsetHeight + 'px'); // a sheet keeps this height while lines go
    (touch() ? pop : find && !search.hidden ? find : drawn.find(({ input }) => input.checked)?.input || drawn[0]?.input || pop).focus({ preventScroll: true });
  });
  function paint() {
    const said = one.says();
    opener.textContent = said ? one.name + ': ' + said : one.rest?.() || one.name;
    opener.toggleAttribute('data-on', Boolean(said));
    if (isOpen()) renew();
  }
  return { nodes: [opener, pop], paint };
}

function pressOf(one) {
  const small = el('small'), button = el('button', { type: 'button', class: 'ff-button is-press', 'aria-pressed': 'false', onclick: one.press }, one.name, small);
  return { nodes: [button], paint() {
    button.setAttribute('aria-pressed', String(one.on()));
    button.toggleAttribute('data-on', one.on());
    const n = one.count();
    small.textContent = n == null ? '' : number(n);
  } };
}

export function filterRow(filters, { label, show, any, reset }) {
  const parts = filters.map((one) => (one.press ? pressOf(one) : boxOf(one, show)));
  const clear = el('button', { type: 'button', class: 'ff-clear', text: 'Clear all', onclick: () => { reset(); parts[0].nodes[0].focus(); } });
  return { node: el('div', { class: 'ff-row', role: 'group', 'aria-label': label }, parts.flatMap((part) => part.nodes), clear), paint() {
    for (const part of parts) part.paint();
    clear.hidden = !any();
  } };
}
// For the lines of a box where several can be on: the list with this value put in or taken out.
export const switched = (list, value, on) => [...list.filter((one) => one !== value), ...(on ? [value] : [])];
// "Ireland", "Ireland and 2 more".
export const shortly = (names) => (names.length > 1 ? names[0] + ' and ' + (names.length - 1) + ' more' : names[0] || '');
