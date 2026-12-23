// Shared pieces of the desk screens of Operations: Messages (staff-inbox.js, staff-crm.js, staff-support.js, staff-mail-drafts.js),
// Contacts, Tasks, WhatsApp and Hiring contacts. When a list asks the server, the way from a person to their customer window and
// dashboard, and what keeps a screen short: long texts, long lists and the filters on a phone open on request.
import { api } from '/portal-shared.js';
import { customerDashboard, el, firstLoad, whenStaffReady } from '/staff-crm-kit.js';

let session = null;
whenStaffReady((staff) => { session = staff; });

// ---------- When a list asks the server ----------
// Two lists can show the same messages ("All in one" and the list of one channel). An answer younger than a minute serves both; fresh
// asks again, for Refresh and after a change. Every caller gets its own copy.
const answers = new Map();
export function shared(path, { fresh = false, seconds = 60 } = {}) {
  const known = answers.get(path);
  if (fresh || !known || Date.now() - known.at > seconds * 1000) {
    const entry = { at: Date.now(), answer: api(path) };
    answers.set(path, entry);
    entry.answer.catch(() => { if (answers.get(path) === entry) answers.delete(path); });
  }
  return answers.get(path).answer.then((answer) => structuredClone(answer));
}

// Runs each time the tab that holds this element is opened. A tab nobody opens costs nothing.
export const onScreen = (element) => Boolean(element?.closest('.s-view')?.classList.contains('is-active'));
export function onTabOpen(element, run) {
  const view = element?.closest('.s-view');
  if (!view) return;
  let open = false;
  const look = () => {
    const now = onScreen(view);
    if (now && !open) run();
    open = now;
  };
  new MutationObserver(look).observe(view, { attributes: true, attributeFilter: ['class'] });
  look();
}
// Asked more than a minute (or the seconds given) ago: a list that is opened again reads what came in meanwhile, without pressing
// Refresh. A list notes when it asks (askedAt) and sets that back to 0 when it did not load, so opening the tab tries again.
export const isOld = (askedAt, seconds = 60) => Date.now() - (askedAt || 0) > seconds * 1000;

// ---------- Customers ----------
// Names by account id. The support list names an email address only (staffSupport in server/staff.mjs), so the names come from the list
// of accounts: the 50 newest. Anyone else shows with their email address.
let names = null;
export function customerNames() {
  names ||= firstLoad('/api/staff/candidates?q=&offset=0')
    .then(({ candidates }) => new Map(candidates.map(({ id, name, profile }) => [id, name || profile?.name || ''])))
    .catch(() => { names = null; return new Map(); });
  return names;
}

// The customer's own dashboard, read only, in a new tab. Only owners and admins may open it (server/customer-view.mjs).
export const dashboardLink = (id, part = '') => (id && session?.can.has('audit')
  ? el('a', { class: 'button secondary', href: customerDashboard(id, part), target: '_blank', rel: 'noopener', text: 'Dashboard' }) : null);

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
