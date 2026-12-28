// Operations > Settings > Colour: the colour of the buttons, of the open page in the menu and of the graphs. Every day of the week has its own;
// who wants one colour turns that off, or presses the colour. The choice is this person's on this device, like dark mode: nobody else sees it and
// nothing is sent to the server. staff-side.js puts the colour on the page before it is drawn (data-look) and has the order of the week.
// To change a colour: its two blocks in staff-look.css, part 1. To change a day: WEEK in staff-side.js and the day here.
import { byId } from '/portal-shared.js';
import { el } from '/staff-crm-kit.js';

const COLOURS = { blue: ['Blue', 'Monday'], green: ['Green', 'Tuesday'], purple: ['Purple', 'Wednesday'], rose: ['Rose gold', 'Thursday'], gold: ['Golden', 'Friday'], silver: ['Silver', 'Saturday'], ruby: ['Ruby', 'Sunday'] };
const root = document.documentElement, body = byId('colour-body'), line = byId('colour-summary');
const now = () => root.dataset.look || 'blue';
const isDaily = () => { try { return localStorage.getItem('gh-staff-daily') !== 'off'; } catch { return true; } };
const tell = (detail) => dispatchEvent(new CustomEvent('gh:menu', { detail }));

function tick() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  path.setAttribute('d', 'm5.5 12.5 4.3 4.3 8.7-9.3');
  svg.append(path);
  return svg;
}
if (body && line) {
  const inputs = Object.keys(COLOURS).map((name) => el('input', { type: 'radio', name: 'look', value: name }));
  const daily = el('input', { type: 'checkbox', role: 'switch', id: 'colour-daily' });
  const paint = () => {
    daily.checked = isDaily();
    for (const input of inputs) input.checked = input.value === now();
    line.textContent = COLOURS[now()][0] + (daily.checked ? ' today, a new colour every day' : ', every day');
  };
  // Turned off, the colour of today stays until another one is pressed. A press on a colour means that one, so it turns the week off.
  daily.addEventListener('change', () => { tell(daily.checked ? { daily: 'on' } : { daily: 'off', colour: now() }); paint(); });
  for (const input of inputs) input.addEventListener('change', () => { tell({ daily: 'off', colour: input.value }); paint(); });
  body.append(el('label', { class: 'lk-switch' }, 'A new colour every day', daily),
    el('fieldset', { class: 'lk-colours' }, el('legend', { class: 'c-sr', text: 'Colour' }),
      inputs.map((input) => el('label', {}, input, el('span', { class: 'lk-dot', 'data-look': input.value, 'aria-hidden': 'true' }, tick()), COLOURS[input.value][0], el('small', { text: COLOURS[input.value][1] })))),
    el('p', { class: 'crm-meta', text: 'Press a colour to keep it every day. Only you see it, on this device.' }));
  paint();
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ['data-look'] }); // another tab changed it, or another day began
  addEventListener('storage', paint);
}
