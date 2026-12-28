// The picture of a teammate: an animal they chose, or the first letters of their name (docs/LOOK.md, "People"). Only Operations has these.
//   personFace(email, name)   the square picture, for beside a name. It follows by itself when somebody chooses another animal.
//   openAnimals(button)       the choice, from "My picture" in the account menu
// A new animal is one entry in DRAWINGS and its name in WORK_ANIMALS (server/team-work.mjs). ground: the colour behind it. Its parts lie on a field
// of 48 by 48, the first one at the back: ['c', x, y, radius, colour], ['e', x, y, wide, high, colour, turned], ['p', path, colour] and ['l', path, colour, width].
// Presentation only: the name always stands beside it.
import { closeSheet, openSheet } from '/dash-detail.js';
import { api } from '/portal-shared.js';
import { el, whenStaffReady } from '/staff-crm-kit.js';

const INK = '#2b2522', WHITE = '#ffffff';
const eyes = (left, right, y, size = 1.9, colour = INK) => [['c', left, y, size, colour], ['c', right, y, size, colour], ['c', left + .7, y - .7, size * .32, WHITE], ['c', right + .7, y - .7, size * .32, WHITE]];
const nose = (y, colour = INK) => [['e', 24, y, 2.5, 1.8, colour], ['l', `M24 ${y + 1.6}v1.6c-.4 1.7-2.9 1.9-3.9.5M24 ${y + 3.2}c.4 1.7 2.9 1.9 3.9.5`, colour, 1.1]];
const DRAWINGS = {
  fox: { ground: '#ffdcc2', parts: [['p', 'M8 7l13 9-10 11z', '#d9541e'], ['p', 'M40 7l-13 9 10 11z', '#d9541e'], ['p', 'M11 11l7 6-5 6z', '#5a2a1a'], ['p', 'M37 11l-7 6 5 6z', '#5a2a1a'], ['p', 'M7.5 22C12 13 36 13 40.5 22 40 31 30 41 24 41S8 31 7.5 22z', '#f07a35'],
    ['p', 'M7.5 23c7-1 13 5 16.5 18-7 0-15.5-8-16.5-18z', '#fff6ec'], ['p', 'M40.5 23c-7-1-13 5-16.5 18 7 0 15.5-8 16.5-18z', '#fff6ec'], ...eyes(17, 31, 25), ['e', 24, 38, 2.8, 2.1, INK]] },
  cat: { ground: '#ded9fb', parts: [['p', 'M9 8l12 8-11 11z', '#6b6590'], ['p', 'M39 8l-12 8 11 11z', '#6b6590'], ['p', 'M12 13l6 4-5.5 5z', '#f3a9bb'], ['p', 'M36 13l-6 4 5.5 5z', '#f3a9bb'], ['e', 24, 27, 15.5, 13, '#847eab'], ['p', 'M24 14l2 6h-4z', '#6b6590'],
    ['e', 24, 33, 7, 5, '#f4f1ff'], ['e', 17.5, 26, 2.9, 3.2, '#ffe28a'], ['e', 30.5, 26, 2.9, 3.2, '#ffe28a'], ['e', 17.5, 26, 1.2, 2.7, INK], ['e', 30.5, 26, 1.2, 2.7, INK], ...nose(31, '#d8657f'), ['l', 'M13 31l-6-1M13 34l-6 1M35 31l6-1M35 34l6 1', '#f4f1ff', 1]] },
  dog: { ground: '#d3efdd', parts: [['e', 24, 25, 13.5, 14.5, '#e0a869'], ['e', 11.5, 23, 5, 11, '#8a5230', 14], ['e', 36.5, 23, 5, 11, '#8a5230', -14], ['p', 'M20.5 11.5c2-1.5 5-1.5 7 0L26 24h-4z', '#fff3e2'], ['e', 24, 32, 8.5, 6.5, '#fff3e2'], ['p', 'M21.5 35.5h5v3.2a2.5 2.5 0 0 1-5 0z', '#ef7f8d'],
    ...eyes(18, 30, 24), ...nose(29.5)] },
  panda: { ground: '#cfe6f8', parts: [['c', 11.5, 13.5, 5.8, '#23262b'], ['c', 36.5, 13.5, 5.8, '#23262b'], ['c', 24, 26, 15.5, WHITE], ['e', 17, 25.5, 4.2, 5.4, '#23262b', 28], ['e', 31, 25.5, 4.2, 5.4, '#23262b', -28], ['c', 17.8, 25, 1.7, WHITE], ['c', 30.2, 25, 1.7, WHITE], ...nose(31.5)] },
  lion: { ground: '#ffedb5', parts: [['c', 24, 25, 18.5, '#c0682a'], ['c', 12.5, 13.5, 4.6, '#c0682a'], ['c', 35.5, 13.5, 4.6, '#c0682a'], ['c', 14.5, 16, 3, '#f7bd55'], ['c', 33.5, 16, 3, '#f7bd55'], ['c', 24, 26, 13, '#f7bd55'], ['e', 24, 32, 7, 5.2, '#fff0cc'], ...eyes(18, 30, 24.5), ...nose(29.8, '#6b3416')] },
  tiger: { ground: '#ffe2c0', parts: [['c', 12, 14, 5, '#ef8b25'], ['c', 36, 14, 5, '#ef8b25'], ['c', 12, 14, 2.4, WHITE], ['c', 36, 14, 2.4, WHITE], ['c', 24, 26, 15.5, '#f99f3c'], ['p', 'M24 10.5l2.2 7h-4.4zM17.5 12.3l3 5.7-3.5-1zM30.5 12.3l-3 5.7 3.5-1z', INK],
    ['p', 'M8.7 24l6 1.5-6 1.3zM9.8 31l5.5-.5-4.3 3zM39.3 24l-6 1.5 6 1.3zM38.2 31l-5.5-.5 4.3 3z', INK], ['e', 24, 32.5, 7.5, 5.6, '#fff5e6'], ...eyes(18, 30, 24.5), ...nose(30.3, '#c8505f')] },
  bear: { ground: '#f0dac6', parts: [['c', 11.5, 14, 5.8, '#7f4f33'], ['c', 36.5, 14, 5.8, '#7f4f33'], ['c', 11.5, 14, 3, '#cf9671'], ['c', 36.5, 14, 3, '#cf9671'], ['c', 24, 26, 15.5, '#9c6543'], ['e', 24, 32, 7.5, 6, '#efd2b5'], ...eyes(17.5, 30.5, 24.5), ...nose(30)] },
  koala: { ground: '#d9ebe7', parts: [['c', 9.5, 19, 7.8, '#8796a3'], ['c', 38.5, 19, 7.8, '#8796a3'], ['c', 9.5, 19, 4.7, '#f3cbd4'], ['c', 38.5, 19, 4.7, '#f3cbd4'], ['e', 24, 26.5, 14, 13.5, '#a7b5c0'], ...eyes(17, 31, 25), ['e', 24, 28, 3.4, 5.2, '#2f353b'], ['l', 'M21 36c1.5 1.3 4.5 1.3 6 0', '#2f353b', 1.2]] },
  owl: { ground: '#e6d9f6', parts: [['p', 'M10 8l10 6-9 7zM38 8l-10 6 9 7z', '#5f4175'], ['e', 24, 26, 15, 15.5, '#7a5790'], ['e', 24, 36, 8.5, 5.5, '#cdb2dc'], ['c', 17.3, 23, 7, WHITE], ['c', 30.7, 23, 7, WHITE], ...eyes(18, 30, 23, 3.2), ['p', 'M21 27h6l-3 5.5z', '#f6a821']] },
  penguin: { ground: '#c9ebf5', parts: [['c', 24, 25, 16.5, '#22304a'], ['e', 18, 27, 7.4, 8.5, WHITE], ['e', 30, 27, 7.4, 8.5, WHITE], ['e', 24, 33.5, 9, 6.5, WHITE], ['c', 14.5, 31, 2.2, '#ffc9d2'], ['c', 33.5, 31, 2.2, '#ffc9d2'], ...eyes(18.5, 29.5, 25.5, 2.1), ['p', 'M20 29h8l-4 4.5z', '#f59b23']] },
  rabbit: { ground: '#fbd9e4', parts: [['e', 17, 12, 4.4, 10.5, WHITE, -6], ['e', 31, 12, 4.4, 10.5, WHITE, 6], ['e', 17, 12.5, 2.1, 7.4, '#f7b0c3', -6], ['e', 31, 12.5, 2.1, 7.4, '#f7b0c3', 6], ['e', 24, 29.5, 13.5, 11.5, WHITE], ['c', 15.5, 33, 2.6, '#fcd3dd'], ['c', 32.5, 33, 2.6, '#fcd3dd'], ...eyes(18.5, 29.5, 28), ...nose(32, '#e8718c')] },
  frog: { ground: '#d5f1c8', parts: [['c', 14, 15, 6.8, '#58ab45'], ['c', 34, 15, 6.8, '#58ab45'], ['e', 24, 27.5, 16.5, 12.5, '#6cc458'], ['c', 14, 14.5, 4.3, WHITE], ['c', 34, 14.5, 4.3, WHITE], ...eyes(14.5, 33.5, 14.8, 2.3), ['c', 12.5, 29, 2.4, '#f6a9a0'], ['c', 35.5, 29, 2.4, '#f6a9a0'], ['c', 22.3, 23.5, .7, '#2f6b2a'], ['c', 25.7, 23.5, .7, '#2f6b2a'], ['l', 'M14.5 29c4.5 6 14.5 6 19 0', '#2f6b2a', 1.8]] },
};
const TITLE = (name) => name[0].toUpperCase() + name.slice(1);
const svg = (tag, attributes) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value); return node; };
const PART = {
  c: ([x, y, r, fill]) => svg('circle', { cx: x, cy: y, r, fill }),
  e: ([x, y, rx, ry, fill, turned]) => svg('ellipse', { cx: x, cy: y, rx, ry, fill, ...(turned ? { transform: `rotate(${turned} ${x} ${y})` } : {}) }),
  p: ([d, fill]) => svg('path', { d, fill }),
  l: ([d, stroke, width]) => svg('path', { d, stroke, 'stroke-width': width, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
};
function drawing(name) {
  const { ground, parts } = DRAWINGS[name], picture = svg('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true' });
  picture.append(svg('rect', { width: 48, height: 48, fill: ground }), ...parts.map(([kind, ...rest]) => PART[kind](rest)));
  return picture;
}

// ---------- Who has which ----------
const KEPT = 'gh-animals'; // for this browser tab only, so a page that is loaded again does not show the letters first
const PATH = '/api/staff/work/animal';
let animals = {};
let me = '';
try { animals = JSON.parse(sessionStorage.getItem(KEPT)) || {}; } catch { /* this browser keeps nothing */ }
const faces = new Set(); // the pictures on the page, as far as they are still there
const TONES = ['', 'violet', 'teal', 'rose'];
const lettersOf = (name) => name.replace(/@.*/, '').split(/[\s._+-]+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('') || '?';
function draw(face) {
  const { email, name } = face.about, animal = Object.hasOwn(DRAWINGS, animals[email] ?? '') ? animals[email] : null;
  face.toggleAttribute('data-animal', Boolean(animal));
  if (animal) { face.removeAttribute('data-tone'); face.replaceChildren(drawing(animal)); return; }
  face.dataset.tone = TONES[[...email].reduce((sum, letter) => sum + letter.codePointAt(0), 0) % TONES.length];
  face.textContent = lettersOf(name || email);
}
export function personFace(email, name = '') {
  const face = el('span', { class: 'pf', 'aria-hidden': 'true' });
  face.about = { email: email || '', name };
  draw(face);
  faces.add(new WeakRef(face));
  return face;
}
function use(next) {
  animals = next;
  try { sessionStorage.setItem(KEPT, JSON.stringify(animals)); } catch { /* it is asked for again */ }
  for (const ref of faces) { const face = ref.deref(); if (face) draw(face); else faces.delete(ref); }
}
const account = document.getElementById('staff-initials');
whenStaffReady((session) => {
  me = session.email;
  if (account) { const face = personFace(me, document.getElementById('staff-name')?.textContent); face.classList.add('is-fill'); account.replaceChildren(face); }
  if (session.can.has('tasks')) api(PATH).then((answer) => use(answer.animals), () => { /* the letters stay */ });
});

// ---------- The choice ----------
export function openAnimals(opener) {
  const said = el('p', { class: 'cd-said', role: 'status' }), grid = el('div', { class: 'pf-grid', role: 'group', 'aria-label': 'My picture' });
  const mark = () => { for (const button of grid.children) button.setAttribute('aria-pressed', String(button.dataset.animal === (animals[me] || ''))); };
  const choose = async (animal) => {
    const before = { ...animals }, next = { ...animals };
    if (animal) next[me] = animal; else delete next[me];
    use(next);
    mark();
    said.textContent = '';
    said.removeAttribute('data-error');
    try { await api(PATH, { method: 'PUT', data: { animal: animal || null } }); said.textContent = animal ? 'The ' + animal + ' is your picture now.' : 'Your letters are your picture now.'; } catch (error) {
      use(before);
      mark();
      said.textContent = 'Not saved: ' + error.message;
      said.setAttribute('data-error', '');
    }
  };
  const letters = el('span', { class: 'pf', 'data-tone': '', 'aria-hidden': 'true', text: lettersOf(document.getElementById('staff-name')?.textContent || me) });
  grid.append(...Object.keys(DRAWINGS).map((name) => el('button', { type: 'button', 'data-animal': name, onclick: () => choose(name) }, el('span', { class: 'pf', 'data-animal': true, 'aria-hidden': 'true' }, drawing(name)), el('span', { text: TITLE(name) }))),
    el('button', { type: 'button', 'data-animal': '', onclick: () => choose('') }, letters, el('span', { text: 'Letters' })));
  mark();
  openSheet({ title: 'My picture', body: [el('p', { class: 'crm-meta', text: 'Your team sees it beside your name.' }), grid, said, el('div', { class: 'cd-actions' }, el('button', { type: 'button', class: 'button primary compact', text: 'Done', onclick: () => closeSheet() }))], opener });
}
