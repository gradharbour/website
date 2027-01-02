// Shared pieces of the ApplyJet app (staff-app.js, docs/APPLYJET-APP.md): building the page, buttons, small windows, words. The same files run on the website, for a phone, and in the
// window on a computer of the team, so nothing here knows where it runs. Built with DOM calls only: no HTML strings, so the page's security rules hold everywhere.

import { farOff } from '/portal-shared.js';
export { plainText } from '/portal-shared.js'; // two names are compared without capitals and accents, by the one rule of all pages

// ---------- Building ----------
// el('div', { class, text, on, hidden, data }, ...kids). on: the press of a button, or the submit of a form. A press that takes a moment keeps the button closed until it is over, and
// what goes wrong is said in words.
export function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'on') node.addEventListener(tag === 'form' ? 'submit' : 'click', pressed(value));
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'indeterminate') node[key] = value;
    else if (key === 'vars') for (const [name, amount] of Object.entries(value)) node.style.setProperty('--' + name, String(amount));
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...kids.flat(3).filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return node;
}
const pressed = (work) => async (event) => {
  const it = event.currentTarget, button = it.tagName === 'FORM' ? it.querySelector('[type=submit]') : it;
  if (it.tagName === 'FORM') event.preventDefault();
  if (button?.dataset.busy) return;
  try {
    const going = work(event);
    if (!going?.then) return;
    if (button) { button.dataset.busy = '1'; button.setAttribute('aria-busy', 'true'); }
    await going;
  } catch (error) { toast(error.message || 'That did not work. Try again.', 'stop'); } finally { if (button) { delete button.dataset.busy; button.removeAttribute('aria-busy'); } }
};
const ICONS = {
  mic: 'M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3',
  jobs: 'M4 8.5h16v10a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM9 8.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v2.5M4 13h16',
  cv: 'M7 3.5h7l4 4v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM14 3.5v4h4M9 12h6M9 15.5h6',
  linkedin: 'M4 5.5h16v13H4zM8.5 12a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5zM5.8 16c.3-1.6 1.3-2.4 2.7-2.4s2.4.8 2.7 2.4M14 9.5h3.5M14 13h3.5',
  hr: 'M4 6h16v12H4zM4.5 6.5l7.5 6 7.5-6', people: 'M9 11.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM3 19c.4-3 2.7-4.7 6-4.7s5.6 1.7 6 4.7M16 5.3a3 3 0 0 1 0 5.9M17.5 14.5c2 .5 3.2 2 3.5 4.5',
  key: 'M15.5 13a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12.3 11.7L4 20M7.2 16.8l2.6 2.6M10.2 13.8l2 2', plus: 'M12 6v12M6 12h12', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', down: 'M6 9l6 6 6-6', up: 'M6 15l6-6 6 6', check: 'M5 12.5l4.5 4.5L19 7.5', close: 'M6 6l12 12M18 6L6 18', gear: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8',
  phone: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2', play: 'M8 5.5v13l10.5-6.5z', pause: 'M8.5 6v12M15.5 6v12', hand: 'M12 4v8M8 7v7.5M16 6v7M8 14.5L6 12.5a1.4 1.4 0 0 0-2 2l3.5 4.3A5 5 0 0 0 11.4 20.5H14a5 5 0 0 0 5-5V9',
  live: 'M4 6h16v10H4zM9 20h6M12 16v4', rules: 'M4 8h9M19 8h1M4 16h1M11 16h9M16 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 13.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', rooms: 'M4 5h4.5v14H4zM10 5h4.5v9H10zM16 5h4.5v5H16z', copy: 'M9 9h10v10H9zM5 15V5h10', open: 'M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4', search: 'M11 17a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM15.5 15.5L20 20', more: 'M5 12h.01M12 12h.01M19 12h.01', wide: 'M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4', browser: 'M4 5h16v14H4zM4 9.5h16M6.8 7.2h.01M9.3 7.2h.01', bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4',
};
export function icon(name, more = {}) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'icon' + (more.class ? ' ' + more.class : ''));
  path.setAttribute('d', ICONS[name].replace(/(\.\d*?)0+(?=\D|$)/g, '$1').replace(/\.(?=\D|$)/g, '')); svg.append(path);
  return svg;
}
// look: main (one in each place), soft, link, bad.
export const button = (text, look, on, more = {}) => { const { sign, ...rest } = more; return el('button', { type: 'button', class: 'btn ' + look, on, ...rest }, sign && icon(sign), el('span', { text })); };
export const round = (sign, label, on, more = {}) => el('button', { type: 'button', class: 'btn round soft', on, 'aria-label': label, title: label, ...more }, icon(sign));
export const chip = (text, tone = '') => el('span', { class: 'chip ' + tone, text });
export const card = (title, ...kids) => el('section', { class: 'card' }, title && el('h3', { text: title }), kids);
// One row in a card: what it is, a small line under it, and what can be pressed at its end.
export const line = (title, small, ...side) => el('div', { class: 'line' }, el('div', { class: 'grow' }, typeof title === 'string' ? el('b', { text: title }) : title, small && (typeof small === 'string' ? el('span', { class: 'small', text: small }) : small)), side);
export const field = (label, input) => el('label', { class: 'field' }, el('span', { text: label }), input);
export const note = (text, tone = '') => el('p', { class: 'note ' + tone, role: tone === 'stop' ? 'alert' : null, text });
export const fold = (title, ...kids) => el('details', { class: 'fold', 'data-keep': title }, el('summary', {}, title, icon('down')), kids);
export const empty = (title, text, ...acts) => el('div', { class: 'empty' }, el('b', { text: title }), text && el('p', { text }), acts.length ? el('div', { class: 'acts' }, acts) : null);
export const toggle = (label, on, change, more = {}) => el('button', { type: 'button', role: 'switch', class: 'switch', 'aria-checked': String(Boolean(on)), 'aria-label': label, title: label, on: () => change(!on), ...more }, el('i'));
export const meter = (part, label, tone = '') => el('i', { class: 'meter ' + tone, ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }), vars: { part: Math.max(0, Math.min(1, part || 0)) } });
export const steps = (list) => el('ol', { class: 'steps' }, list.map(({ title, state }, index) => el('li', { 'data-state': state, 'aria-current': state === 'now' ? 'step' : null }, el('span', { class: 'dot' }, state === 'done' ? icon('check') : String(index + 1)), title)));
export function tabs(label, list, chosen, choose) {
  const box = el('div', { class: 'tabs', role: 'tablist', 'aria-label': label }, list.map(({ id, text, sign, count }) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(id === chosen), 'data-tab': id, on: () => choose(id) }, sign && icon(sign), el('span', { text }), count ? el('i', { class: 'count warn', text: count }) : null)));
  // On a phone the row slides: the chosen one stands in the middle, not out of sight.
  queueMicrotask(() => { const one = box.querySelector('[aria-selected=true]'); if (one && box.scrollWidth > box.clientWidth) { const mine = one.getBoundingClientRect(), all = box.getBoundingClientRect(); box.scrollLeft += mine.left + mine.width / 2 - all.left - all.width / 2; } });
  return box;
}
// A choice: { value: text }.
// data-chosen: the choice is made and its list is shut, so what stands around it may be drawn again (place). Until then a new picture would shut the list under a hand.
const opens = ({ currentTarget }) => { delete currentTarget.dataset.chosen; };
export const select = (choices, chosen, change, more = {}) => el('select', { onpointerdown: opens, onkeydown: opens, onchange: (event) => { event.currentTarget.dataset.chosen = ''; return Promise.resolve(change(event.currentTarget.value)).catch((error) => toast(error.message, 'stop')); }, ...more }, Object.entries(choices).map(([value, text]) => el('option', { value, text, selected: value === String(chosen ?? '') })));

// ---------- Words ----------
export const many = (count, one, several = one + 's') => count.toLocaleString('en-IE') + ' ' + (count === 1 ? one : several);
export const initials = (name) => name.replace(/[^\p{L}\s'-]/gu, '').split(/\s+/).filter(Boolean).map((word) => word[0]).slice(0, 2).join('').toUpperCase() || '?';
export const face = (name, look = '') => el('span', { class: 'face ' + look, 'aria-hidden': 'true', text: initials(name) });
export const firstName = (name) => name.split(/\s+/)[0];
const clock = new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), [date, dated] = [{}, { year: 'numeric' }].map((year) => new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', day: 'numeric', month: 'short', ...year }));
export const dayWords = (day) => (farOff(day) ? dated : date).format(new Date(day.length === 10 ? day + 'T12:00:00Z' : day));
export const timeWords = (iso) => clock.format(new Date(iso));
export const when = (iso) => (dated.format(new Date(iso)) === dated.format(new Date()) ? timeWords(iso) : dayWords(iso));
export function ago(iso) {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return minutes < 1 ? 'just now' : minutes < 60 ? minutes + ' min ago' : minutes < 1440 ? many(Math.round(minutes / 60), 'hour') + ' ago' : 'on ' + dayWords(iso);
}

// How a computer of the team stands. needs: it is on and writes no CV before somebody does something there. rests: its AI is at its limit, and it goes on by itself.
export const stands = (one) => (!one.on ? 'off' : one.works === 'paused' ? 'paused' : !one.stops ? 'on' : one.stops.rests ? 'rests' : 'needs');
export const STANDS = { on: ['On', 'good'], off: ['Off', ''], paused: ['Paused', 'warn'], rests: ['Rests', 'warn'], needs: ['Needs you', 'warn'] };

// ---------- What is said over the page ----------
export const top = () => [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body; // a window that is open stands over everything
let toastEnds;
// act: one thing that can be pressed in it, { text, work, ms }: "Undo", for as long as it stands there.
export function toast(text, tone = '', act = null) {
  let box = document.getElementById('app-toast');
  if (!box) { box = el('div', { id: 'app-toast', class: 'toast', role: 'status' }); document.body.append(box); }
  clearTimeout(toastEnds);
  top().append(box);
  box.className = 'toast ' + tone; box.replaceChildren(text, ...(act ? [el('button', { type: 'button', class: 'act', on: () => { box.hidden = true; act.work(); } }, act.text)] : [])); box.hidden = false;
  toastEnds = setTimeout(() => { box.hidden = true; }, act?.ms || (tone === 'stop' ? 9000 : 5000));
}
export async function copy(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); } catch {
    const box = el('textarea', { class: 'away', value: text }); top().append(box); box.select();
    const done = document.execCommand('copy'); box.remove(); if (!done) throw new Error('This browser does not let the page copy. Mark the text and copy it by hand.');
  }
  toast(what);
}
// What was typed into a list of an employer's page and is not in it (server/applydesk-browser.mjs): whoever is asked sees it, and does not write the same again.
export const unlisted = ({ missed, options }) => (missed ? el('small', { class: 'small warn', text: `The page’s list has no “${missed}”. ` + (options?.length ? 'Choose one of these.' : 'Try other words.') }) : null);
// A window over the page. sheet(title, ...kids) -> the dialog; close it with its button, Escape or a press beside it.
export function sheet(title, ...kids) {
  const end = round('close', 'Close', () => box.close()), box = el('dialog', { class: 'sheet', 'aria-label': title }, el('header', {}, el('h2', { text: title }), end), el('div', { class: 'body' }, kids));
  box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
  box.addEventListener('close', () => { const said = box.querySelector('#app-toast'); box.remove(); if (said) top().append(said); }); // what was said last stays when its window goes
  document.body.append(box); box.showModal();
  return box;
}
export const sure = (title, text, yes, look = 'main') => new Promise((resolve) => {
  let said = false;
  const box = sheet(title, el('p', { text }), el('div', { class: 'acts' }, button(yes, look, () => { said = true; box.close(); }), button('Cancel', 'soft', () => box.close())));
  box.classList.add('small-sheet'); box.dataset.sure = ''; box.addEventListener('close', () => resolve(said)); // data-sure: a question, which can be answered by voice too
  box.addEventListener('click', (event) => { if (event.detail > 1) { event.stopImmediatePropagation(); event.preventDefault(); } }, true); // the second half of a double click on what opened it is no answer
});

// ---------- Drawing again ----------
// A part of the page is drawn again only when what it shows is different (key). While somebody holds a button down, writes in it or has a list of it open, it waits. What was open
// stays open, the place in a list stays, and the keyboard stays where it was.
let held = false, end = 0;
const waits = new Set(), HOLDS = 4000; // HOLDS: whoever holds a button down for so long does not press it
const letGo = () => { clearTimeout(end); held = false; for (const again of [...waits]) { waits.delete(again); again(); } };
addEventListener('pointerdown', (event) => { clearTimeout(end); held = !event.button; missed = elsewhere(event); }, true);
// The browser ticks a choice, sends a form and opens a fold after the click itself, and only while they are on the page: what waits is drawn right after that.
addEventListener('click', () => { clearTimeout(end); end = setTimeout(letGo); });
for (const name of ['pointerup', 'pointercancel', 'blur']) addEventListener(name, (event) => { if (name === 'blur' && event.target !== window) return; clearTimeout(end); end = setTimeout(letGo, 60); }, true); // a finger that moved: no click comes
// What comes from outside, an answer of the server or a form that went on, changes the page only after this: when a press has done its work, and with what stands where written down.
export async function calm() {
  if (held) await new Promise((done) => { waits.add(done); setTimeout(done, HOLDS); });
  moves();
}
const placed = new WeakMap(), wishes = new WeakMap();
// How a button is known when its part is drawn again. data-look: one whose word changes, as Show and Hide.
const markOf = (one) => one.dataset.look || one.getAttribute('aria-label') || one.textContent;

// ---------- A press and a page that moves ----------
// News come at any moment, also in the one when somebody presses. Nobody sees a change sooner than SEEN ms, so a press in that time was meant for what stood at this spot before. When
// something else stands there now, it does not count, and the app says so. moves(): called before anything goes to another place; it writes down what stands where. What came within one
// STEP is one move. Several lists are kept, for what stood there SEEN ms ago counts, however often something else moved since.
const SEEN = 300, STEP = 100, PRESSED = 'a, button, label, summary', MOVED = 'The page moved just then. Press again.';
let stood = [], missed = false;
// Whose button it is, and which: by its words without their numbers, which change while it is read. A whole tile or cell of a table is known by its place in its row.
const known = (one) => {
  const row = one.closest('[data-job], [data-customer], [data-form], li, .line, .card'), said = one.dataset.look || one.getAttribute('aria-label') || (one.className && !one.matches('.btn, .fold *') && one.tagName === 'BUTTON' ? one.className.split(' ')[0] + [...one.parentElement.children].indexOf(one) : one.textContent);
  return (row ? row.dataset.job || row.dataset.customer || row.dataset.form || row.querySelector('b, h1, h2, h3')?.textContent || '' : '') + '|' + said.replace(/\d+/g, '');
};
export function moves() {
  const now = performance.now();
  if (now - (stood.at(-1)?.at ?? -STEP) < STEP) return;
  const list = [...top().querySelectorAll(PRESSED)].map((one) => [one, one.getBoundingClientRect()]).filter(([, box]) => box.width && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth);
  stood = [...stood.filter((one) => now - one.at < SEEN), { at: now, list: list.map(([one, box]) => ({ one, box, name: known(one) })) }];
}
function elsewhere({ target, clientX: x, clientY: y }) {
  const since = performance.now() - SEEN, then = stood.find((was) => was.at > since), one = then && !target.matches?.('input:not([type=checkbox], [type=radio]), textarea, select') && (target.closest?.('label') || target.closest?.(PRESSED));
  if (!one) return false;
  const name = known(one);
  return !then.list.some((was) => (was.one === one || was.name === name) && x >= was.box.left && x <= was.box.right && y >= was.box.top && y <= was.box.bottom);
}
// The window got another width: everything stands somewhere else, and no list says where.
let wide = innerWidth;
addEventListener('resize', () => { if (innerWidth === wide) return; wide = innerWidth; stood = [{ at: performance.now(), list: [] }]; });
export function uncounted(event) {
  event.stopImmediatePropagation(); event.preventDefault();
  if (event.detail === 1) toast(MOVED);
  dispatchEvent(new Event('gh:missed'));
}
// A key, and a press by a program, name what they press: they count always (detail is 0). The second half of a double click is no new press, so nothing is said about it.
addEventListener('click', (event) => {
  if (!missed || !event.detail) { const said = document.getElementById('app-toast'); if (said?.textContent === MOVED) said.hidden = true; return; } // pressed again: that is done
  uncounted(event);
}, true);

export function place(box, key, build) {
  const word = typeof key === 'string' ? key : JSON.stringify(key), wish = {}, later = () => { if (wishes.get(box) === wish) place(box, key, build); }; // one that waited never draws over a newer one
  wishes.set(box, wish);
  if (placed.get(box) === word) return false;
  if (held) { waits.add(later); return false; }
  const at = document.activeElement, mine = at && box.contains(at) && at !== box, typing = mine && at.matches('input:not([type=checkbox], [type=radio]), textarea, select:not([data-chosen])');
  if (typing) { at.addEventListener('blur', () => setTimeout(later, 80), { once: true }); return false; }
  moves();
  const mark = mine ? markOf(at) : null, open = [...box.querySelectorAll('details[open]')].map((one) => one.dataset.keep), rolls = [...box.querySelectorAll('[data-rolls]')].map((one) => [one.dataset.rolls, one.scrollTop, one.scrollLeft]), high = box.scrollTop;
  placed.set(box, word);
  box.replaceChildren(...[build()].flat(3).filter(Boolean));
  for (const one of box.querySelectorAll('details')) if (open.includes(one.dataset.keep)) one.open = true;
  for (const [name, top, left] of rolls) { const one = box.querySelector(`[data-rolls="${name}"]`); if (one) { one.scrollTop = top; one.scrollLeft = left; } }
  box.scrollTop = high;
  const same = mark && [...box.querySelectorAll('button, summary, a, select')].find((one) => markOf(one) === mark);
  if (same) { if (same.matches('select')) same.dataset.chosen = ''; same.focus({ preventScroll: true }); }
  return true;
}
export const forget = (box) => placed.delete(box);

// An open window that goes on looking: work() again after gap() milliseconds, as long as the window is there, and at once when the page is seen again. A page that nobody sees asks nothing.
// keep(…).again(): something was changed just now, so the time until the next look counts anew.
export function keep(box, work, gap) {
  let timer = 0, busy = false;
  const look = async () => {
    clearTimeout(timer);
    if (!box.isConnected) return document.removeEventListener('visibilitychange', look);
    if (!document.hidden && !busy) { busy = true; await work().catch(() => {}); busy = false; }
    look.again();
  };
  look.again = () => { clearTimeout(timer); timer = setTimeout(look, gap()); };
  document.addEventListener('visibilitychange', look);
  look.again();
  return look;
}
