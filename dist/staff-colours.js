// Operations > Settings > Colour: the colour of the buttons, of the open page in the menu and of the graphs. Blue is the standard.
// The choice is this person's on this device, like dark mode: nobody else sees it and nothing is sent to the server. staff-side.js puts it on
// the page before it is drawn (data-look). A new colour is one line here and two blocks in staff-look.css, part 1.
import { byId } from '/portal-shared.js';
import { el } from '/staff-crm-kit.js';

const COLOURS = { blue: 'Blue', gold: 'Golden', silver: 'Silver', purple: 'Purple', ruby: 'Ruby', green: 'Green' };
const root = document.documentElement, body = byId('colour-body'), line = byId('colour-summary');
const now = () => (Object.hasOwn(COLOURS, root.dataset.look || '') ? root.dataset.look : 'blue');

function tick() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  path.setAttribute('d', 'm5.5 12.5 4.3 4.3 8.7-9.3');
  svg.append(path);
  return svg;
}
if (body && line) {
  const inputs = Object.entries(COLOURS).map(([name, words]) => ({ name, words, input: el('input', { type: 'radio', name: 'look', value: name }) }));
  const paint = () => {
    for (const { name, input } of inputs) input.checked = name === now();
    line.textContent = COLOURS[now()];
  };
  for (const { name, input } of inputs) input.addEventListener('change', () => dispatchEvent(new CustomEvent('gh:menu', { detail: { colour: name } })));
  body.append(el('p', { text: 'For the buttons, the menu and the graphs. Only you see it, on this device.' }),
    el('fieldset', { class: 'lk-colours' }, el('legend', { class: 'c-sr', text: 'Colour' }),
      inputs.map(({ name, words, input }) => el('label', {}, input, el('span', { class: 'lk-dot', 'data-look': name, 'aria-hidden': 'true' }, tick()), words))));
  paint();
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ['data-look'] }); // also when another tab changes it
}
