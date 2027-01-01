// Shared pieces of the desk screens of Operations: Messages (staff-inbox.js, staff-crm.js, staff-support.js, staff-mail-drafts.js),
// Contacts, Tasks, WhatsApp and Hiring contacts. When a list asks the server, the way from a person to their customer window and
// dashboard, and what keeps a screen short: long texts, long lists and the filters on a phone open on request.
import { api, button, farOff } from '/portal-shared.js';
import { closeSheet, sheetIsOpen } from '/dash-detail.js';
import { chip, customerDashboard, dublinDay, el, firstLoad, openCustomer, say, when, whenStaffReady } from '/staff-crm-kit.js';

let session = null;
whenStaffReady((staff) => { session = staff; });

// ---------- When a list asks the server ----------
// Two lists can show the same messages ("All in one" and the list of one channel). An answer younger than a minute serves both; fresh
// asks again, for Refresh. After a change, forget drops the answers of that address, with every filter. Every caller gets its own copy.
const answers = new Map();
export const forget = (path) => { for (const key of [...answers.keys()]) if (key.startsWith(path)) answers.delete(key); };
export function shared(path, { fresh = false, seconds = 60 } = {}) {
  const known = answers.get(path);
  if (fresh || !known || Date.now() - known.at > seconds * 1000) {
    const entry = { at: Date.now(), answer: api(path) };
    answers.set(path, entry);
    entry.answer.catch(() => { if (answers.get(path) === entry) answers.delete(path); });
  }
  return answers.get(path).answer.then((answer) => structuredClone(answer));
}

// On screen: its tab is open and, in Messages, its list is the one chosen on the switch (.is-off, staff-inbox.js).
export const onScreen = (element) => Boolean(element?.closest('.s-view')?.classList.contains('is-active') && !element.closest('.is-off'));
// Runs each time this element comes on screen. A tab or a list nobody opens costs nothing.
export function onTabOpen(element, run) {
  const view = element?.closest('.s-view');
  if (!view) return;
  let open = false;
  const look = () => {
    const now = onScreen(element);
    if (now && !open) run();
    open = now;
  };
  // One link can open a tab and choose a list in it, one after the other: look when both have happened.
  const watch = new MutationObserver(() => setTimeout(look));
  for (const part of [view, element.closest('.portal-panel')]) if (part) watch.observe(part, { attributes: true, attributeFilter: ['class'] });
  look();
}
// Asked more than a minute (or the seconds given) ago: a list that is opened again reads what came in meanwhile, without pressing
// Refresh. A list notes when it asks (askedAt) and sets that back to 0 when it did not load, so opening the tab tries again.
export const isOld = (askedAt, seconds = 60) => Date.now() - (askedAt || 0) > seconds * 1000;

// ---------- News from the server ----------
// The open page hears by itself what a colleague or the engine changed (live.js), and each screen reads only that again. Nothing is drawn
// under a finger: an answer that comes by itself waits while a sheet, a window, a list or a menu is open, while the mouse or a finger holds
// something, while a pressed button waits for the answer that opens its menu, and while somebody types or marks words in the part it would change. part: that part of the page. A page nobody sees waits too.
let held = false;
document.addEventListener('pointerdown', () => { held = true; }, true);
// When a drag begins the browser takes the pointer away (pointercancel), and the card is still in the hand. If its line goes meanwhile it
// does not tell that the drag ended: then the next move of the mouse does.
let dragged = false;
document.addEventListener('dragstart', () => { dragged = true; }, true);
for (const name of ['dragend', 'drop']) document.addEventListener(name, () => setTimeout(() => { dragged = false; }, 50), true);
document.addEventListener('pointermove', () => { dragged = false; }, { capture: true, passive: true });
// The click comes after the finger is up: what it hits still stands there.
for (const name of ['pointerup', 'pointercancel', 'dragend']) document.addEventListener(name, () => setTimeout(() => { held = false; }, 50), true);
// A list that hangs from its button (staff-pick.js, staff-customer-kit.js) tells when it opens and closes. part: only those that hang in it.
const lists = new Set();
for (const name of ['beforetoggle', 'toggle']) document.addEventListener(name, ({ target, newState }) => { if (target.hasAttribute?.('popover')) newState === 'open' ? lists.add(target) : lists.delete(target); }, true);
export const listHangs = (part = document) => [...lists].some((list) => part.contains(list) && list.matches(':popover-open'));
// A list that was asked for at a pressed button and waits for its answer. Nothing is drawn anew meanwhile: the list would have no button to open at.
let asking = 0;
export async function beforeList(answer) {
  asking += 1;
  try { return await answer; } finally { setTimeout(() => { asking -= 1; }, 50); } // by then the list is open
}
const writesIn = (part) => part?.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]):not([type=radio]), textarea, select');
// Words that somebody marks, to copy them. After a minute they are left over.
let marked = 0;
document.addEventListener('selectionchange', () => { marked = Date.now(); });
function marksIn(part) {
  const words = !isOld(marked) && globalThis.getSelection?.();
  return words && words.type === 'Range' && (!part || part.contains(words.anchorNode));
}
export const inUse = (part = null) => Boolean(document.hidden || held || dragged || asking || sheetIsOpen() || document.body.classList.contains('gh-menu-open') || document.querySelector('dialog[open], button[aria-busy="true"]')
  || listHangs() || writesIn(part) || marksIn(part));

// Runs run as soon as nobody is at work in part. The same key asked again meanwhile still runs once.
const later = new Map();
let looks = 0;
export function whenFree(key, run, part = null) {
  later.set(key, { run, part });
  lookAgain();
}
function lookAgain() {
  clearTimeout(looks);
  for (const [key, { run, part }] of [...later]) {
    if (inUse(part)) continue;
    later.delete(key);
    run();
  }
  if (later.size) looks = setTimeout(lookAgain, 1000);
}

// A list that keeps up by itself. about: which changes are its own (area and customer, server/live.mjs). read: reads it again, when it is
// on screen and free. An answer can take seconds, so read gets a function to ask before it draws: false when somebody is at work by then,
// and it is read again afterwards. off: it is not on screen, so it is asked again when it is opened. askedAt: for a list that also gets what no line of the
// log tells (an email or a WhatsApp message that comes in): it is read once a minute while it is looked at. drawn: what the answer draws anew,
// when that is less than the whole part, so somebody who types beside it does not hold it up.
export function onNews(part, { key, about, read, off = () => {}, askedAt = null, drawn = part }) {
  const ask = () => read(() => !inUse(drawn) || whenFree(key, ask, drawn) || false);
  addEventListener('gh:changed', ({ detail }) => {
    if (!detail.all && !detail.changes.some(about)) return;
    if (onScreen(part)) whenFree(key, ask, drawn); else off();
  });
  if (askedAt) addEventListener('gh:live', () => { if (onScreen(part) && isOld(askedAt())) whenFree(key, ask, drawn); });
}
// The answers that several lists of Messages share are dropped once, before those lists hear of it: the first one asks, the others share it.
addEventListener('gh:changed', ({ detail }) => {
  if (detail.all || detail.changes.some(({ area }) => ['messages', 'work'].includes(area))) forgetMessages();
});
addEventListener('gh:work-changed', forgetMessages); // who has a message stands in the same answers
function forgetMessages() { for (const path of ['/api/staff/contact', '/api/staff/support', '/api/staff/whatsapp', '/api/staff/employer-inbox']) forget(path); }

// One customer's line on the lists. since: when it changed (the time of the event), so the list and the window share one question.
const customers = new Map();
// A lead given on this page is newer than an answer that was asked for before: lines asked for at that time say the new one.
const leads = new Map();
addEventListener('gh:work-changed', ({ detail }) => { for (const { id, lead } of detail.leads) leads.set(id, { lead, at: performance.now() }); });
export const withLeads = (rows, asked) => rows.map((row) => (row && leads.get(row.id)?.at >= asked ? { ...row, lead: leads.get(row.id).lead } : row));
export function customerRow(id, since = performance.now()) {
  if (!(customers.get(id)?.at >= since)) {
    const at = performance.now();
    const asked = { at, answer: api('/api/staff/progress?customer=' + encodeURIComponent(id)).then((answer) => withLeads(answer.customers, at)[0]), here: false };
    const come = () => { asked.here = true; };
    asked.answer.then(come, come);
    customers.set(id, asked);
  }
  return customers.get(id).answer;
}
// The same line while it is on its way, or null.
export const rowOnItsWay = (id) => (customers.get(id)?.here === false ? customers.get(id).answer : null);

// ---------- A double click ----------
// Many people double-click everything. The second click belongs to what was pressed first, not to what stands under the pointer by then:
// the row that moved up when the first one was sent, the button that took its place, or the window that just opened over it. Before this,
// a double click on a card opened its sheet and shut it again (QA 23 Dec 2026). Only for clicks that start in a desk tab or in a sheet.
const CONTROLS = 'a, button, summary, label, li, tr';
const DESK = '#my-work, #messages, #contacts, #hiring-contacts, #tasks, #whatsapp, #leads, #database, .d-sheet';
let pressed = { control: null, desk: false };
const controlOf = (event) => event.target.closest?.(CONTROLS) || null;
const astray = (event) => event.detail > 1 && pressed.desk && controlOf(event) !== pressed.control;
document.addEventListener('click', (event) => {
  if (astray(event)) { event.preventDefault(); event.stopPropagation(); return; }
  const control = controlOf(event);
  pressed = { control, desk: Boolean(control?.closest(DESK)) };
}, true);
// Pressing the mouse button moves the focus: it stays where the first click put it, so Escape closes the sheet.
document.addEventListener('mousedown', (event) => { if (astray(event)) event.preventDefault(); }, true);

// ---------- The keyboard ----------
// A button that is switched off while its answer is on the way drops the focus to the page (QA 17 Dec H14), or to the sheet around it when
// it is clicked once more. This switches the buttons off and returns what switches them on again: the one that was pressed has the focus
// back, or next has it (the reason why something did not work, or the first of the rows that came in). Someone who went on with something
// else meanwhile is left there.
export function pause(...buttons) {
  const held = buttons.find((item) => item === document.activeElement);
  for (const item of buttons) item.disabled = true;
  return (next = null) => {
    for (const item of buttons) item.disabled = false;
    const at = document.activeElement;
    if (held && (!at || at === document.body || at.contains(held))) (next || held).focus({ preventScroll: !next });
  };
}
// What was opened, or came in, has the focus next: when nobody went on with something else while it was on the way. Then the focus is on
// what is around it (the page, or its main part after a double click on a button that is switched off by the second half). from: what had
// the focus when it was asked for, or the list around it.
export function goOn(next, from = null) {
  const at = document.activeElement;
  if (at?.contains(next) || (from !== document.body && from?.contains(at))) next?.focus({ preventScroll: true });
}
// Escape closes a sheet also when the focus fell out of it, because what had it was drawn anew or is gone (dash-detail.js listens inside
// the sheet only).
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.activeElement === document.body && sheetIsOpen()) closeSheet();
});

// ---------- A sheet that is closed while its answer is on the way ----------
// Or another one has its place by then, which stays as it is. What did not work is said beside its button (line) while that can be seen,
// and above the list when not: before this a change that was refused was gone without a word (QA 23 Dec 2026).
export const inSight = (part) => part.isConnected && (sheetIsOpen() || !part.closest('.d-sheet'));
export const sayWhy = (line, above, error) => (inSight(line) ? say(line, error.message, true) : say(above, 'That did not work. ' + error.message, true));

// ---------- Customers ----------
// The 50 newest accounts, which the Customers tab reads at the start as well.
let newest = null;
const newestAccounts = () => (newest ||= firstLoad('/api/staff/candidates?q=&offset=0').then(({ candidates }) => candidates)
  .catch(() => { newest = null; return []; }));
// The same accounts, to choose one of them. Only owners and admins may see customers, so nobody else asks.
export const customerList = () => (session?.can.has('ops') ? newestAccounts() : Promise.resolve([]));
// Names by account id. The support list names an email address only (staffSupport in server/staff.mjs), so the names come from that list.
// Anyone else shows with their email address.
export const customerNames = () => newestAccounts().then((list) => new Map(list.map(({ id, name, profile }) => [id, name || profile?.name || ''])));

// The account of a person, { id, email }, or null when they are no customer. A task, a website message and the person sheet know an
// email address; a WhatsApp chat knows a number, and Contacts holds the account next to the number (server/crm-records.mjs). Only owners
// and admins may see customers, so nobody else asks.
export async function findCustomer({ email = '', phone = '' }) {
  if (!session?.can.has('ops')) return null;
  const address = email.trim().toLowerCase();
  if (address) {
    const same = (list) => list.find((row) => row.email.toLowerCase() === address);
    const row = same(await newestAccounts()) || same((await shared('/api/staff/candidates?q=' + encodeURIComponent(address) + '&offset=0')).candidates);
    return row ? { id: row.id, email: row.email } : null;
  }
  // A number is written in many ways ("086 333 3333", "+353 86 3333333"): search for its last four digits, then compare the last nine.
  const ending = (value) => String(value || '').replace(/\D/g, '').slice(-9);
  const wanted = ending(phone);
  if (wanted.length < 9) return null;
  const { people } = await shared('/api/staff/crm/people?q=' + wanted.slice(-4));
  const person = people.find((row) => row.candidateId && ending(row.phone) === wanted);
  return person ? { id: person.candidateId, email: person.email } : null;
}

// The customer's own dashboard, read only, in a new tab. Only owners and admins may open it (server/customer-view.mjs).
export const dashboardLink = (id, part = '') => (id && session?.can.has('audit')
  ? el('a', { class: 'button secondary', href: customerDashboard(id, part), target: '_blank', rel: 'noopener', text: 'Dashboard' }) : null);
// Opens the customer window (staff-customer-window.js). An open sheet closes first, so there is one thing to read and one way back.
const customerButton = (text, customer, tab) => button(text, () => { closeSheet(); openCustomer({ ...customer, tab }); });
// From a person to what they are to us as a customer: their window and their dashboard. An id or an email is enough for the window.
// job: the role to open there, on the tab "jobs". Empty for someone who is no customer.
export const customerButtons = ({ id, email, tab = 'overview', part = '', job }) => (id || email
  ? [customerButton('Open customer', { id, email, ...(job ? { job } : {}) }, tab), dashboardLink(id, part)].filter(Boolean) : []);

// The same line wherever a person is shown who can be a customer (Contacts, the person sheet, a task, a WhatsApp chat): their window, the
// jobs we applied for, their dashboard. It stays out of sight until the account is found, and for good when there is none.
// named: false where the screen says already what they are to us (Contacts: a customer there has paid, a lead can have an account too).
export function customerLine({ id = '', email = '', phone = '', named = true }) {
  const line = el('div', { class: 'crm-customer', hidden: true });
  const show = (customer) => {
    if (!customer) return;
    line.append(...[named ? chip('Customer', 'good') : null, customerButton('Open customer', customer, 'overview'), customerButton('Jobs applied', customer, 'jobs'), dashboardLink(customer.id)].filter(Boolean));
    line.hidden = false;
  };
  if (id) show({ id, email }); else if (email || phone) findCustomer({ email, phone }).then(show, () => {});
  return line;
}

// "Do not contact", with the reason, at the top of everything we know about a person.
export const noContact = (reason) => el('p', { class: 'crm-why is-stop' }, el('strong', { text: 'Do not contact' + (reason ? '.' : '') }), reason ? ' ' + reason : '');

// The same for someone we know by their email address only: a lead, or the person a task is about. It shows when the answer is in.
export function stopLine(email) {
  const line = el('div', { hidden: true });
  if (email && session?.can.has('bookings')) {
    shared('/api/staff/crm/person?email=' + encodeURIComponent(email)).then((person) => {
      if (!person.dnc) return;
      line.append(noContact(person.dncReason));
      line.hidden = false;
    }, () => {});
  }
  return line;
}

// ---------- Messages: how many wait in each list ----------
// The number on the switch (staff-inbox.js). more: the server has older ones that are not counted.
export function panelCount(panel, count, more = false) {
  const badge = document.querySelector('#message-switch [data-panel="' + panel + '"] .crm-col-count');
  if (!badge) return;
  badge.hidden = !count;
  badge.textContent = count > 99 ? '99+' : count + (more ? '+' : '');
}

// ---------- Short dates ----------
// As few letters as a row in a list needs: the time today, else the day ("14:05", "8 Dec", and "8 Dec 2025" half a year later). The whole date is its title.
// A day without a time ("2026-12-08") stays that day, and is "today" today.
const justDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const clock = new Intl.DateTimeFormat('en-IE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
export function shortWhen(value) {
  const date = new Date(justDay(value) ? value + 'T12:00:00Z' : value || '');
  if (Number.isNaN(date.valueOf())) return '';
  if (dublinDay(date) === dublinDay()) return justDay(value) ? 'today' : clock.format(date);
  return date.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', ...(farOff(date) ? { year: 'numeric' } : {}), timeZone: 'Europe/Dublin' });
}
export const time = (value) => (value ? el('time', { datetime: value, title: justDay(value) ? null : when(value), text: shortWhen(value) }) : null);
// The time of day, and the day with it, for a call: "14:00", "today, 14:00", "8 Dec, 14:00".
export const timeOf = (value) => clock.format(new Date(value));
export const dayAndTime = (value) => shortWhen(dublinDay(new Date(value))) + ', ' + timeOf(value);

// The facts of a card as one line of words. When the line breaks, it breaks between two facts and not inside one ("due Fri, 1 Jan").
export const oneLine = (facts) => el('p', { class: 'crm-meta' }, facts.filter(Boolean).flatMap((fact, index) => [index ? ' · ' : '', el('span', { class: 'crm-whole', text: fact })]));

// ---------- One conversation in a list ----------
// Two short lines, the same in "All in one" (staff-inbox.js) and in the WhatsApp tab (staff-whatsapp.js): who, what it is and when, then
// the last words and what it waits for. name: the attribute a list finds its row by (data-id is for redraw).
export const chatRow = ({ name, key, current, onOpen, title, about, at, words, state }) => el('li', {},
  el('button', { type: 'button', class: 'wa-chat', [name]: key, 'data-id': key, 'aria-current': current ? 'true' : null, onclick: onOpen },
    el('span', { class: 'wa-chat-top' }, el('strong', { text: title }), el('span', { class: 'crm-chat-about', text: about || '' }), time(at)),
    el('span', { class: 'crm-chat-words' }, el('span', { class: 'wa-chat-last', text: words || '' }), state)));

// ---------- Filters ----------
// The search box stays in sight; the other filters wait behind one button that says how many are on: on a phone, or everywhere (always).
// on() counts the filters that are not at their usual choice. Returns the function that counts them again.
export function foldFilters(toolbar, on, { always = false } = {}) {
  const count = el('span', { class: 'crm-col-count', hidden: true });
  const toggle = el('button', { type: 'button', class: 'button secondary crm-filters', 'aria-expanded': 'false' }, 'Filters', count);
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    toolbar.classList.toggle('is-folded', !open);
  });
  toolbar.classList.add('is-folded', ...(always ? ['is-always'] : []));
  toolbar.querySelector('.crm-grow')?.after(toggle);
  const update = () => {
    const number = on();
    count.hidden = !number;
    count.textContent = String(number);
  };
  toolbar.addEventListener('change', update);
  update();
  return update;
}

// ---------- A reply that is being typed ----------
// It stays with its conversation (key): when another one is opened in between, when it is drawn again after a button or after the answer of
// a colleague, and in the other list that shows it ("All in one" and the list of its channel).
const typed = new Map();
const boxesOf = (part, key) => [...part.querySelectorAll('[data-typed]')].filter((box) => box.dataset.typed === key);
export function keepTyped(box, key) {
  box.dataset.typed = key;
  box.value = typed.get(key) || '';
  const share = (text) => {
    typed.set(key, text);
    for (const other of boxesOf(document, key)) if (other !== box) other.value = text;
  };
  const keep = () => share(box.value);
  box.addEventListener('input', keep);
  // keep: a button changed the text. sending: it is on its way, so it is not offered a second time. refused: it was not sent.
  return { keep, sending: () => share(''), refused: () => { if (!typed.get(key)) keep(); } };
}

// ---------- Drawn anew ----------
// A board, a list or a conversation is drawn anew after each change, which takes the keyboard focus away. What had it has it again
// afterwards: the same element when it was only moved, the box with the same reply, or the new card in its place (data-id). So somebody
// goes on from there and not from the top of the page, and what they type does not end up in the console's shortcuts (QA 23 Dec 2026).
export const cardOf = (box, id) => [...box.querySelectorAll('[data-id]')].find((card) => card.dataset.id === id);
// A fold that somebody opened stays open as well: the one at the same place in the same card.
const foldsIn = (box) => [...box.querySelectorAll('[data-id] details')].map((fold) => {
  const card = fold.closest('[data-id]');
  return [fold, [...card.querySelectorAll('details')].indexOf(fold) + ' ' + card.dataset.id];
});
export function keepFocus(box, draw) {
  const at = box.contains(document.activeElement) ? document.activeElement : null;
  const cursor = at?.dataset.typed && [at.selectionStart, at.selectionEnd];
  const open = new Set(foldsIn(box).filter(([fold]) => fold.open).map(([, name]) => name));
  draw();
  if (open.size) for (const [fold, name] of foldsIn(box)) if (open.has(name)) fold.open = true;
  if (!at || document.activeElement === at) return;
  const now = box.contains(at) ? at : cursor ? boxesOf(box, at.dataset.typed)[0] : cardOf(box, at.dataset.id);
  now?.focus({ preventScroll: true });
  if (cursor && now !== at) now?.setSelectionRange?.(...cursor);
}
export const redraw = (box, ...parts) => keepFocus(box, () => {
  // What stays is not taken off the page and put back: on a phone that closes the keyboard under somebody who is typing.
  const staying = new Set(parts);
  for (const child of [...box.children]) if (!staying.has(child)) child.remove();
  parts.forEach((part, index) => {
    if (box.children[index] === part) return;
    if (index) box.children[index - 1].after(part); else box.prepend(part);
  });
});

// The same for rows with several buttons (data-id or data-customer): the button at the same place in the same row has the focus again.
const PRESSED = 'a, button, input, select, textarea, summary';
export function keepPlace(box, draw) {
  const at = box.contains(document.activeElement) ? document.activeElement : null;
  const nameOf = (row) => row.dataset.id || row.dataset.customer;
  const row = at?.closest('[data-id], [data-customer]');
  const place = row ? [...row.querySelectorAll(PRESSED)].indexOf(at) : -1;
  draw();
  if (!row || at.isConnected) return;
  const now = [...box.querySelectorAll('[data-id], [data-customer]')].find((item) => nameOf(item) === nameOf(row));
  (now?.querySelectorAll(PRESSED)[place] || now?.querySelector(PRESSED))?.focus({ preventScroll: true });
}

// A line that is finished folds away instead of jumping out of the list. Asked before the list is drawn anew; what it gives is called after.
// Only a picture of the line folds: nobody can press it, and a list drawn anew meanwhile simply takes it away.
export function foldAway(line) {
  const next = line?.nextElementSibling?.dataset.id, list = line?.parentElement;
  if (!next || matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const height = line.offsetHeight, shadow = line.cloneNode(true), box = list.closest('.portal-panel');
  for (const part of [shadow, ...shadow.querySelectorAll('*')]) for (const name of ['id', 'data-id', 'popovertarget']) part.removeAttribute(name);
  shadow.inert = true;
  shadow.setAttribute('aria-hidden', 'true');
  return () => {
    const below = box && cardOf(box, next);
    if (!below || !height) return null;
    below.before(shadow);
    const folding = shadow.animate([{ height: height + 'px', opacity: 1, overflow: 'hidden' }, { height: height + 'px', opacity: 0, overflow: 'hidden', translate: '12px 0', offset: .4 }, { height: 0, minHeight: 0, paddingBlock: 0, opacity: 0, overflow: 'hidden', translate: '12px 0' }], { duration: 280, easing: 'cubic-bezier(.3, .7, .2, 1)', fill: 'forwards' });
    folding.onfinish = folding.oncancel = () => shadow.remove();
    return new Promise((done) => { setTimeout(done, 280); }); // the list is drawn anew after it, not in the middle of it
  };
}

// ---------- Long columns ----------
// A column of cards, or a timeline, shows its first entries and the rest on request. One entry over the limit shows in full, because a
// button would take the same room. key: what was opened stays open when the list is drawn again. wrap: the button as one more entry.
const unfolded = new Set();
export function shortList(items, key, limit = 5, wrap = (toggle) => el('li', { class: 'crm-all' }, toggle)) {
  if (items.length <= limit + 1) return items;
  const rest = items.slice(limit);
  const toggle = el('button', { type: 'button', class: 'button secondary compact' });
  const paint = () => {
    const open = unfolded.has(key);
    for (const item of rest) item.hidden = !open;
    toggle.textContent = open ? 'Show fewer' : 'Show all ' + items.length;
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => {
    if (!unfolded.delete(key)) unfolded.add(key);
    paint();
  });
  paint();
  return [...items, wrap(toggle)];
}

// ---------- Long texts ----------
// A long text shows its first lines and opens on request. The line breaks of the person who wrote it stay.
export function longText(text) {
  const body = el('p', { class: 'crm-text', text });
  if (text.length <= 240 && text.split('\n').length <= 4) return body;
  body.classList.add('is-short');
  const more = el('button', { type: 'button', class: 'crm-link', 'aria-expanded': 'false', text: 'Show all', onclick: () => {
    const open = more.getAttribute('aria-expanded') !== 'true';
    more.setAttribute('aria-expanded', String(open));
    more.textContent = open ? 'Show less' : 'Show all';
    body.classList.toggle('is-short', !open);
  } });
  return el('div', { class: 'crm-text-box' }, body, more);
}
