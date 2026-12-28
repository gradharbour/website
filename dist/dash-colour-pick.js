// The choice of the colour of a dashboard: "Colour" in the account menu opens it, and Settings has it too. Every day of the week has its own
// colour; who wants one colour turns that off, or presses the colour. Only this person sees it, on this device. dash-colour.js keeps it and puts it
// on the page. To change a colour: its two blocks in dash-colours.css. To change a day: WEEK in dash-colour.js and the day here.
import { openSheet } from '/dash-detail.js';

const COLOURS = { blue: ['Blue', 'Monday'], green: ['Green', 'Tuesday'], purple: ['Purple', 'Wednesday'], rose: ['Rose gold', 'Thursday'], gold: ['Golden', 'Friday'], silver: ['Silver', 'Saturday'], ruby: ['Ruby', 'Sunday'] };
const root = document.documentElement, body = document.getElementById('colour-body'), line = document.getElementById('colour-summary');
const now = () => root.dataset.look || 'blue';
const isDaily = () => { try { return localStorage.getItem('gh-colour-daily') !== 'off'; } catch { return true; } };
const tell = (detail) => dispatchEvent(new CustomEvent('gh:colour', { detail }));
const make = (tag, props = {}, ...inside) => { const node = Object.assign(document.createElement(tag), props); node.append(...inside); return node; };
const says = () => COLOURS[now()][0] + (isDaily() ? ' today, a new colour every day' : ', every day');

function dot(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  path.setAttribute('d', 'm5.5 12.5 4.3 4.3 8.7-9.3');
  svg.append(path);
  const round = make('span', { className: 'lk-dot' }, svg);
  round.dataset.look = name;
  round.setAttribute('aria-hidden', 'true');
  return round;
}
// Two of them can be on one page (Settings and the menu), so each has its own group of names.
function choice(group) {
  const inputs = Object.keys(COLOURS).map((name) => make('input', { type: 'radio', name: group, value: name }));
  const daily = make('input', { type: 'checkbox', id: group + '-daily' });
  daily.setAttribute('role', 'switch');
  const paint = () => {
    daily.checked = isDaily();
    for (const input of inputs) input.checked = input.value === now();
  };
  // Turned off, the colour of today stays until another one is pressed. A press on a colour means that one, so it turns the week off.
  daily.addEventListener('change', () => tell(daily.checked ? { daily: 'on' } : { daily: 'off', colour: now() }));
  // A click, not a change: the colour of today is on already, and pressing it means to keep it. The arrow keys click too.
  for (const input of inputs) input.addEventListener('click', () => tell({ daily: 'off', colour: input.value }));
  paint();
  return { paint, parts: [make('label', { className: 'lk-switch' }, 'A new colour every day', daily),
    make('fieldset', { className: 'lk-colours' }, make('legend', { className: 'c-sr', textContent: 'Colour' }),
      ...inputs.map((input) => make('label', {}, input, dot(input.value), COLOURS[input.value][0], make('small', { textContent: COLOURS[input.value][1] })))),
    make('p', { className: 'lk-note', textContent: 'Press a colour to keep it every day. Only you see it, on this device.' })] };
}

const open = new Set();
const paintAll = () => { for (const paint of open) paint(); };
addEventListener('gh:colour', paintAll); // dash-colour.js heard it first and has painted the page
addEventListener('storage', paintAll);
new MutationObserver(paintAll).observe(root, { attributes: true, attributeFilter: ['data-look'] }); // another day began
if (body && line) {
  const panel = choice('colour');
  open.add(() => { panel.paint(); line.textContent = says(); });
  body.append(...panel.parts);
  paintAll();
}
for (const button of document.querySelectorAll('[data-colour-open]')) button.addEventListener('click', () => {
  const sheet = choice('sheet-colour');
  open.add(sheet.paint);
  openSheet({ title: 'Colour', body: sheet.parts, opener: document.querySelector(`[aria-controls="${button.closest('[role="menu"]').id}"]`), closed: () => open.delete(sheet.paint) });
});
