// Shared pieces for the Operations CRM screens (Messages, Growth, Tasks and Settings, docs/CRM.md): the signed-in
// teammate, a small DOM builder, status chips, Irish dates, the remembered date filter, form answers, reply templates
// and the links that open Gmail, WhatsApp or LinkedIn. Pages are built with DOM calls only (no HTML strings), so they
// work under the site's Content-Security-Policy and Trusted Types.
import { api, node, refocus } from '/portal-shared.js';

// ---------- The signed-in teammate ----------
// staff.js calls staffReady once it knows the role. Each CRM screen starts from whenStaffReady, whatever order the
// modules load in. Presentation only: the server checks the role on every request.
// A page that stayed open over a release and then opens a screen for the first time gets the new script of that screen, and with it a
// second copy of this file, which never hears who is signed in: that screen would stay empty. It stops here, and staff.js says so.
if (document.ghStaffKit) throw new Error('Operations has a new version. Try again to read it.');
document.ghStaffKit = true;
let session = null;
const waiting = [];
export function staffReady({ role, email, can }) {
  session = Object.freeze({ role, email, can: new Set(can || []) });
  for (const start of waiting.splice(0)) {
    try { start(session); } catch (error) { console.error('Operations: a screen did not start', error); }
  }
}
export function whenStaffReady(start) {
  if (session) start(session); else waiting.push(start);
}

// ---------- Loading ----------
// While Operations opens, several screens need the same answer. firstLoad asks each address once and gives every screen
// its own copy. After the first 20 seconds, and for a Refresh or a reload after a save, use api(): that asks again.
const firstAnswers = new Map();
export function firstLoad(path) {
  if (performance.now() > 20000) return api(path);
  if (!firstAnswers.has(path)) firstAnswers.set(path, api(path));
  return firstAnswers.get(path).then((answer) => structuredClone(answer));
}

// Runs load once, the first time the tab that holds this element is opened. A tab nobody opens costs nothing.
export function whenViewOpens(element, load) {
  const view = element?.closest('.s-view');
  if (!view) return;
  let opened = false;
  const look = () => {
    if (opened || !view.classList.contains('is-active')) return;
    opened = true;
    watch.disconnect();
    load();
  };
  const watch = new MutationObserver(look);
  watch.observe(view, { attributes: true, attributeFilter: ['class'] });
  look();
}

// ---------- One customer ----------
// Opens the customer's window over whatever tab is open (staff-customer-window.js). An id or an email is enough.
// tab: overview, jobs, details, services, resume, emails, account or timeline. job: the application or match to open in Pipeline.
export const openCustomer = (detail) => window.dispatchEvent(new CustomEvent('gh:open-customer', { detail }));
// Something about a customer was saved: their window and the lists they stand in (Customers, Service access) ask for it again.
export const customerChanged = (id, more = {}) => window.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id, ...more } }));
// Somebody on the team is away or back, has another limit or left, or the values for everybody are new: My work, the Team view and the menu
// "Give to" ask again what everybody has.
export const teamChanged = () => window.dispatchEvent(new CustomEvent('gh:work-changed', { detail: { changed: [], leads: [], refused: [], team: true } }));
// A role in the window of its customer.
export const roleAddress = (customer, role) => '#customers?' + new URLSearchParams({ customer, tab: 'jobs', job: role });
// The customer's own dashboard as they see it, read only (server/customer-view.mjs; owners and admins).
export const customerDashboard = (id, part = '') => '/dashboard?customer=' + encodeURIComponent(id) + (part ? '#' + part : '');

// ---------- DOM ----------
// el('a', { href, class, text, onclick }, ...children). Attributes set to null or false are left out.
export function el(tag, attrs = {}, ...kids) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key === 'value') element.value = value;
    else if (key === 'checked') element.checked = Boolean(value);
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  element.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return element;
}

export const chip = (label, tone = 'muted', tip = '') =>
  el('span', { class: 'd-chip', 'data-tone': tone, text: label, 'data-tip': tip || null, tabindex: tip ? '0' : null });

// A choice this person made, kept on this device.
export const remember = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };
export const recall = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };

// A status line under a form or list. Errors are marked for screen readers and styled red.
export function say(element, text, error = false) {
  element.textContent = text;
  element.hidden = !text;
  element.toggleAttribute('data-error', error);
}
// After a press: the button has the keyboard again, or its message has when the press failed (refocus). The message stands under the button
// and was out of sight at the lower edge of a screen or a sheet: it comes into view, unless the person went on elsewhere (QA 23 Dec 2026).
export function showAnswer(button, message, failed = false) {
  refocus(button, message, failed);
  if (message.parentElement?.contains(document.activeElement)) message.scrollIntoView({ block: 'nearest' });
}

// Turns a page's own select options into a lookup: { value: label }.
export const options = (select) => Object.fromEntries([...select.options].map((option) => [option.value, option.textContent]));

// Form answers as one labelled grid. Long answers take a full row; very long ones open on request.
export function answerList(fields, { list = [], listLabel = '', text = '' } = {}) {
  const facts = node('dl', null, 's-facts');
  const add = (label, value) => {
    const pair = node('div', null, typeof value !== 'string' || value.length > 60 || value.includes('\n') ? 's-wide' : '');
    const answer = node('dd');
    if (typeof value !== 'string') {
      answer.append(value);
    } else if (value.length > 400) {
      const more = node('details');
      more.append(node('summary', 'Show (' + value.length.toLocaleString('en-IE') + ' characters)'), node('div', value));
      answer.append(more);
    } else {
      answer.textContent = value;
    }
    pair.append(node('dt', label), answer);
    facts.append(pair);
  };
  for (const [label, value] of fields) add(label, String(value));
  if (list.length) {
    const items = node('ul');
    for (const entry of list) items.append(node('li', entry));
    add(listLabel, items);
  }
  if (text) add('Message', text);
  return facts;
}

// ---------- Dates (Irish time) ----------
const DAY = 86400000;
export const dublinDay = (date = new Date()) => date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Dublin' });
export function shiftDay(day, offset) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
}
const whenFormat = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
export const when = (value) => {
  const date = new Date(value || '');
  return Number.isNaN(date.valueOf()) ? '' : whenFormat.format(date);
};
// A YYYY-MM-DD day as "Mon 8 Dec".
export const dayLabel = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day || '')
  ? new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
// The day of a coming interview and the last day of an offer, short, for a card or a row: [words, tone] for each. item: interviewOn, offerUntil
// and, where the list has it, its status now.
export const daysAhead = ({ interviewOn, offerUntil, status = null }) => [
  interviewOn && interviewOn >= dublinDay() && !['rejected', 'withdrawn'].includes(status) ? ['Interview ' + dayLabel(interviewOn).replace(',', ''), 'warn'] : null,
  offerUntil && ['offer', null].includes(status) ? ['Answer by ' + dayLabel(offerUntil).replace(',', ''), offerUntil <= dublinDay() ? 'bad' : 'warn'] : null].filter(Boolean);
// Whole days since a moment (0 on the first day).
export const daysSince = (value) => {
  const days = Math.floor((Date.now() - Date.parse(value)) / DAY);
  return Number.isFinite(days) && days > 0 ? days : 0;
};
// "Waiting 3 days" for work nobody has answered yet: amber from 2 days, red from 7 (Pipedrive's "rotting" deals).
export function waitingChip(since) {
  const days = daysSince(since);
  return days >= 2 ? chip('Waiting ' + days + ' days', days >= 7 ? 'bad' : 'warn', 'Nobody has answered this for ' + days + ' days.') : null;
}

// ---------- The date filter ----------
// Today, Last 7 days, Last 30 days, This month, All time or Custom. Each screen remembers its own choice on this device.
const RANGES = [['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month'], ['all', 'All time'], ['custom', 'Custom dates']];
export function rangeFor(choice, from = '', to = '') {
  const today = dublinDay();
  if (choice === 'today') return { from: today, to: today };
  if (choice === '7d') return { from: shiftDay(today, -6), to: today };
  if (choice === '30d') return { from: shiftDay(today, -29), to: today };
  if (choice === 'month') return { from: today.slice(0, 8) + '01', to: today };
  if (choice === 'custom') return { from, to };
  return { from: '', to: '' };
}

let filterCount = 0;
export function dateFilter(key, fallback, onChange, { label = 'Dates' } = {}) {
  const storeKey = 'gh-crm-dates:' + key;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch { saved = {}; }
  const id = 'crm-dates-' + key + '-' + ++filterCount;
  const select = el('select', { id }, RANGES.map(([value, text]) => el('option', { value, text })));
  select.value = RANGES.some(([value]) => value === saved.choice) ? saved.choice : fallback;
  const day = (name, value) => el('input', { type: 'date', name, min: '2020-01-01', max: '2100-12-31', value: /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '' });
  const from = day('from', saved.from);
  const to = day('to', saved.to);
  const custom = el('span', { class: 'crm-custom' }, el('label', {}, 'From', from), el('label', {}, 'To', to));
  const value = () => rangeFor(select.value, from.value, to.value);
  const changed = () => {
    custom.hidden = select.value !== 'custom';
    try { localStorage.setItem(storeKey, JSON.stringify({ choice: select.value, from: from.value, to: to.value })); } catch { /* private mode */ }
    onChange(value());
  };
  for (const control of [select, from, to]) control.addEventListener('change', changed);
  custom.hidden = select.value !== 'custom';
  return {
    element: el('div', { class: 'crm-dates' }, el('label', { for: id, text: label }), select, custom),
    value,
    // The range as words after a count: "from Mon 1 Dec to Sat 6 Dec", "since Mon 1 Dec", "up to Sat 6 Dec",
    // "on Sat 6 Dec", or '' for all dates.
    describe() {
      const { from: start, to: end } = value();
      if (!start && !end) return '';
      if (start && start === end) return 'on ' + dayLabel(start);
      if (!end) return 'since ' + dayLabel(start);
      if (!start) return 'up to ' + dayLabel(end);
      return 'from ' + dayLabel(start) + ' to ' + dayLabel(end);
    },
    query(params = new URLSearchParams()) {
      const { from: start, to: end } = value();
      if (start) params.set('from', start);
      if (end) params.set('to', end);
      return params;
    },
  };
}

// ---------- Reply templates and outside links ----------
let templateCache = null;
export function templates(fresh = false) {
  if (fresh || !templateCache) {
    templateCache = api('/api/staff/crm/templates');
    templateCache.catch(() => { templateCache = null; });
  }
  return templateCache;
}

// A person's real name, or '' when there is none. A customer who books a 1-on-1 session without a profile name is
// saved under their email address (customer-services.mjs), which is no name to greet or search for.
export const realName = (name) => {
  const text = String(name || '').trim();
  return text.includes('@') ? '' : text;
};

// {first_name}, {name}, {email}, {booking_link}, {fit_check_link}, {site} and the company's social pages ({linkedin},
// {facebook}, {instagram}, {youtube}, {x}) filled in for one person.
export function fill(text, person = {}, links = {}) {
  const name = realName(person.name);
  const values = { first_name: name.split(/\s+/)[0] || 'there', name: name || 'there', email: person.email || '', ...links };
  return String(text || '').replace(/\{(first_name|name|email|booking_link|fit_check_link|site|linkedin|facebook|instagram|youtube|x)\}/g, (_, key) => values[key] ?? '');
}

const part = (key, value) => key + '=' + encodeURIComponent(value);
// A new email in the company Gmail, ready to send. It goes to any provider (Gmail, Outlook, Yahoo and the rest).
export function gmailCompose(mailbox, to, subject = '', body = '') {
  return 'https://mail.google.com/mail/?' + [mailbox ? part('authuser', mailbox) : '', 'view=cm', 'fs=1', part('to', to), part('su', subject), part('body', body)]
    .filter(Boolean).join('&');
}
export const gmailThread = (mailbox, thread) =>
  'https://mail.google.com/mail/u/?' + part('authuser', mailbox || '') + '#all/' + encodeURIComponent(thread);
export const whatsappText = (chat, text = '') => chat + (text ? '?text=' + encodeURIComponent(text) : '');
// A phone number as it was typed, as a WhatsApp chat link, or null when it leads nowhere: an Irish mobile may be written
// 08x xxx xxxx, others need their country code. The same rule as crmWhatsApp in server/crm.mjs.
export function whatsappLink(phone) {
  let number = String(phone || '').trim();
  if (/^(\+|00)/.test(number)) number = number.replace(/\(\s*0\s*\)/, '');
  number = number.replace(/[\s().-]/g, '').replace(/^00/, '+').replace(/^0(?=8[35679]\d{7}$)/, '+353');
  return /^\+[1-9]\d{7,14}$/.test(number) ? 'https://wa.me/' + number.slice(1) : null;
}
export const linkedinSearch = (name) => 'https://www.linkedin.com/search/results/people/?' + part('keywords', name);

export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Some browsers refuse the Clipboard API (older ones, or a locked-down work laptop): copy through a hidden text box.
    const box = el('textarea', { class: 'crm-copy-buffer', readonly: true, tabindex: '-1', 'aria-hidden': 'true' });
    box.value = text;
    const back = document.activeElement;
    document.body.append(box);
    box.select();
    let done = false;
    try { done = document.execCommand('copy'); } catch { done = false; }
    box.remove();
    if (back instanceof HTMLElement) back.focus({ preventScroll: true });
    return done;
  }
}

// Other screens ask for a person sheet or a new task through these events (staff-crm.js and staff-tasks.js answer).
// Said after somebody was deleted, here and in Operations > Control > Older engine: what stays, and why (server/forget.mjs).
export const whatStays = ({ stays = [], textsLeft }) => stays.map((what) => ' ' + {
  chat: 'The WhatsApp chat stays, because somebody else gave the same number.',
  calendar: 'A call with them may still stand in the Google Calendar of the team: delete it there.',
  lists: 'A list saved in Contacts holds their name or address: look at it there.',
  name: 'Only one name of theirs is known, so a task, a note or a saved list may still hold it: search for it there.',
  list: 'Their address stays on the do-not-contact list of Hiring contacts, so that nobody writes to it.',
  inbox: 'Their address is the inbox of a company in Hiring contacts, so it stays there without a name.',
  shared: 'Somebody who stays uses one of their addresses too, so an email, a draft or a form with it may stay with that person.',
}[what]).join('')
  + (textsLeft ? ' Their name still stands in ' + (textsLeft === 1 ? '1 text' : textsLeft + ' texts') + ' of the team, maybe about somebody else: search Tasks and Contacts for it.' : '');
export const openPerson = (email) => document.dispatchEvent(new CustomEvent('gh:open-person', { detail: { email } }));
export const newTask = (detail) => document.dispatchEvent(new CustomEvent('gh:new-task', { detail }));

// Drag and drop between columns. The id carries its kind (lead: or task:), so a board ignores cards from another board.
export function draggable(card, id) {
  card.draggable = true;
  card.addEventListener('dragstart', (event) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
    card.classList.add('is-dragging', 'is-lifted'); // lifted: only for the picture the browser takes now and carries under the mouse
    requestAnimationFrame(() => card.classList.remove('is-lifted'));
  });
  card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
}
export function dropTarget(zone, kind, onDrop) {
  zone.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('text/plain')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    zone.classList.add('is-over');
  });
  zone.addEventListener('dragleave', (event) => { if (!zone.contains(event.relatedTarget)) zone.classList.remove('is-over'); });
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('is-over');
    const id = event.dataTransfer.getData('text/plain');
    if (id.startsWith(kind + ':')) onDrop(id.slice(kind.length + 1));
  });
}
