// Shared pieces of Operations > Customers: the page (staff-customers.js), one customer's window and its tabs. One place for the words
// and the small parts, so a date, a count or a line of a list reads the same in all of them.
import { chip, el } from '/staff-crm-kit.js';

export { chip, el };
export const person = (id, part) => '/api/staff/candidates/' + encodeURIComponent(id) + '/' + part;
export const plural = (count, word) => count + ' ' + (count === 1 ? word : /[^aeiou]y$/.test(word) ? word.slice(0, -1) + 'ies' : word + 's');

const moment = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
export const when = (value) => (value ? moment.format(new Date(value)) : '');

// The part of a tab about one thing: a heading and what belongs to it.
export const part = (title, ...kids) => el('section', { class: 'cd-ws-card' }, title ? el('h3', { text: title }) : null, ...kids);
export const note = (text) => el('p', { class: 'cd-ws-sub', text });
// One line of a list: what it is, the small print under it, and a chip or buttons at its end.
export const line = (title, print, ...side) => el('li', {}, el('div', { class: 'cd-cv-main' }, typeof title === 'string' ? el('strong', { text: title }) : title,
  ...[print].flat().filter(Boolean).map((text) => (typeof text === 'string' ? el('span', { class: 'cd-ws-sub', text }) : text))),
side.some(Boolean) ? el('div', { class: 'cd-cv-side' }, side) : null);

// A list that shows its first rows and folds the rest behind "Show all N". One row over the limit shows in full, as in compact.js,
// which only knows the lists that are in the page from the start.
export function shortList(rows, empty, limit = 5) {
  if (!rows.length) return note(empty);
  const list = el('ul', { class: 'cd-cv-list' }, rows);
  if (rows.length <= limit + 1) return list;
  const more = el('button', { type: 'button', class: 'button secondary compact cd-more' });
  const fold = (open) => {
    rows.forEach((row, index) => { row.hidden = !open && index >= limit; });
    more.setAttribute('aria-expanded', String(open));
    more.textContent = open ? 'Show fewer' : 'Show all ' + rows.length;
  };
  more.addEventListener('click', () => {
    const open = more.getAttribute('aria-expanded') !== 'true';
    fold(open);
    if (open) { rows[limit].tabIndex = -1; rows[limit].focus({ preventScroll: true }); }
  });
  fold(false);
  return el('div', { class: 'cd-folded' }, list, more);
}
