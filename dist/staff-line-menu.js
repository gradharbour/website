// The menu behind the three dots of a piece of work, the same on My work, Board and Tasks: everything that can be done with it in one press (docs/LOOK.md).
//   lineMenu(name, make)   the button and its box. name: "More for …". make() is asked when it opens and gives
//     { item, title, about,        the piece of work as staff-give.js knows it, its name, and one line under it
//       main: [[icon, text, run]], the one or two buttons on top
//       status: [now, move(to)],   a task: where it stands, and how this screen moves it
//       more: [[icon, text, run]], the lines at the bottom
//       dismiss: run }             nobody has to do it: the last line, in red
// Who gets it and which day come from staff-give.js, so they are saved, told and undone as everywhere. On a phone the box is a sheet from the bottom.
import { dayLabel, el, shiftDay } from '/staff-crm-kit.js';
import { drop } from '/staff-customer-kit.js';
import { personFace } from '/staff-animals.js';
import { canGive, giveChoices, giveItems, givesWork, hasDue, openDay, openGive, staffTeam, TASK_STATUS } from '/staff-give.js';

const MOST = 5; // teammates in the box itself; "Somebody else" has all of them and a search
const DRAWINGS = {
  done: 'm5.5 12.5 4.2 4.2 9-9.5', open: 'M9 5.5H6.5A2.5 2.5 0 0 0 4 8v9.5A2.5 2.5 0 0 0 6.5 20H16a2.5 2.5 0 0 0 2.5-2.5V15M13 4h7v7M19.5 4.5l-8.5 8.5',
  dismiss: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM9 9l6 6M15 9l-6 6', back: 'm9.5 6-5.5 5.5 5.5 5.5M4 11.5h10.5A5.5 5.5 0 0 1 20 17v1.5',
  person: 'M12 4.5a3.7 3.7 0 1 0 0 7.4 3.7 3.7 0 0 0 0-7.4zM5 20c.7-3.7 3.4-5.7 7-5.7s6.3 2 7 5.7', select: 'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zm1.5 8.2 2.4 2.4 4.6-5',
  search: 'M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM16 16l4 4', nobody: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM6 18 18 6',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', DRAWINGS[name]);
  svg.append(path);
  return svg;
}
const part = (label, ...kids) => el('div', { class: 'lm-part', role: 'group', 'aria-label': label }, el('p', { class: 'lm-label', 'aria-hidden': 'true', text: label }), ...kids);
const line = ([name, text, run], tone = null) => el('button', { type: 'button', class: 'cd-pop-item lm-line', 'data-tone': tone, onclick: run }, icon(name), el('span', { text }));

// The people and the days need to know who is in today: they are filled in when the team is there, in the room that is kept for them.
function people(item, team, at) {
  const { has, choices } = giveChoices(team, [item]), nobody = choices.at(-1), all = choices.slice(0, -1), shown = all.length > MOST + 1 ? all.slice(0, MOST) : all;
  const give = (value, face, label, more) => el('button', { type: 'button', class: 'cd-pop-item lm-line', 'aria-pressed': String(value === (has || nobody.value)), onclick: () => { if (value !== (has || nobody.value)) giveItems([item], value === nobody.value ? null : value); } },
    face, el('span', {}, el('span', { text: label }), more ? el('small', { text: more }) : null));
  return [...shown.map(({ value, label, more }) => give(value, personFace(value), label, more)),
    all.length > shown.length ? line(['search', 'Somebody else', () => openGive(at(), [item])]) : null,
    item.kind === 'chat' ? null : give(nobody.value, el('span', { class: 'pf is-none', 'aria-hidden': 'true' }, icon('nobody')), nobody.label)].filter(Boolean);
}
function days(item, team, at) {
  const set = (text, day, says = text) => el('button', { type: 'button', text, 'aria-label': 'Due ' + says, 'aria-pressed': String((item.due || null) === day), onclick: () => { if ((item.due || null) !== day) giveItems([item], undefined, { due: day }); } });
  const next = team.nextWorkday === shiftDay(team.today, 1) ? 'Tomorrow' : dayLabel(team.nextWorkday).split(' ').slice(0, 3).join(' ');
  return [set('Today', team.today, 'today'), set(next, team.nextWorkday), el('button', { type: 'button', text: 'Pick a day', onclick: () => openDay(at(), [item]) }),
    item.due ? item.kind === 'task' ? set('No day', null, 'no day') : set('Usual', null, 'the usual day') : null].filter(Boolean);
}
function fill(make, at) {
  const { item, title, about = '', main = [], status = null, more = [], dismiss = null } = make();
  const gives = givesWork() && canGive(item), who = gives ? el('div', { class: 'lm-people', 'aria-busy': 'true' }) : null, day = givesWork() && hasDue(item) ? el('div', { class: 'lm-row', 'aria-busy': 'true' }) : null;
  const read = () => staffTeam().then((team) => {
    who?.replaceChildren(...people(item, team, at));
    day?.replaceChildren(...days(item, team, at));
  }, (error) => (who || day).replaceChildren(el('p', { class: 'lm-said', text: 'The team did not load: ' + error.message }), el('button', { type: 'button', class: 'button secondary compact', text: 'Try again', onclick: (event) => { event.stopPropagation(); read(); } })))
    .finally(() => [who, day].forEach((box) => box?.removeAttribute('aria-busy')));
  if (who || day) read();
  return [el('div', { class: 'lm-head' }, el('strong', { text: title }), about ? el('span', { text: about }) : null),
    main.length ? el('div', { class: 'lm-main' }, main.map(([name, text, run], index) => el('button', { type: 'button', class: 'button compact ' + (index ? 'secondary' : 'primary'), onclick: run }, icon(name), text))) : null,
    status ? part('Status', el('div', { class: 'lm-row' }, Object.entries(TASK_STATUS).filter(([key]) => key !== 'done').map(([key, text]) => el('button', { type: 'button', text, 'aria-pressed': String(key === status[0]), onclick: () => { if (key !== status[0]) status[1](key); } })))) : null,
    day ? part('Due', day) : null, who ? part('Give to', who) : null,
    more.length || dismiss ? el('div', { class: 'lm-part lm-end' }, more.map((one) => line(one)), dismiss ? line(['dismiss', 'Dismiss', dismiss], 'bad') : null) : null];
}
export function lineMenu(name, make) {
  const box = drop('…', () => fill(make, () => box.querySelector('.cd-drop')), { quiet: true, name }), pop = box.querySelector('.cd-pop'), opener = box.querySelector('.cd-drop');
  pop.classList.add('lm');
  pop.addEventListener('click', (event) => event.stopPropagation()); // a card under it opens on a press, its menu does not press the card
  // Under the button and in line with its right side, or over it where there is more room. On a phone the style sheet puts it at the bottom.
  pop.addEventListener('beforetoggle', ({ newState }) => {
    if (newState !== 'open') return;
    const spot = opener.getBoundingClientRect(), under = innerHeight - spot.bottom - 18, over = spot.top - 18, above = under < 440 && over > under;
    pop.toggleAttribute('data-above', above);
    for (const [key, size] of [['--x', Math.max(12, Math.min(spot.right - 304, innerWidth - 316))], ['--y', above ? innerHeight - spot.top + 6 : spot.bottom + 6], ['--h', above ? over : under]]) pop.style.setProperty(key, Math.round(size) + 'px');
  });
  // The arrows go from button to button, as in every menu.
  pop.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key], all = [...pop.querySelectorAll('button')];
    if (!step && !['Home', 'End'].includes(event.key)) return;
    all[event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus();
    event.preventDefault();
    event.stopPropagation();
  });
  return box;
}
