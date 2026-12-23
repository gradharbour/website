// Shared pieces of the desk screens of Operations: Messages (staff-crm.js, staff-support.js, staff-inbox.js, staff-mail-drafts.js),
// Contacts, Tasks, WhatsApp and Hiring contacts. The way from a person to their customer window and dashboard, and long texts that
// open on request.
import { customerDashboard, el, firstLoad, whenStaffReady } from '/staff-crm-kit.js';

let session = null;
whenStaffReady((staff) => { session = staff; });

// ---------- Customers ----------
// Names by account id. The support list names an email address only (staffSupport in server/staff.mjs), so the names come from the list
// of accounts: the 50 newest. Anyone else shows with their email address.
let names = null;
export function customerNames() {
  names ||= firstLoad('/api/staff/candidates?q=&offset=0')
    .then(({ candidates }) => new Map(candidates.map(({ id, profile }) => [id, profile?.name || ''])))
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
