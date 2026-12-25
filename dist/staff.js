// The tab router must be listening before init() announces the role (gh:staff-ready), however the modules load.
// The CRM screens (Messages, the Growth pipeline and channels, Tasks and Settings, docs/CRM.md) start once staffReady
// hands them the signed-in teammate. Contacts, Settings, Workflow and Control are read when they are opened (see below).
import '/staff-views.js';
import { orderMenu } from '/staff-menu.js';
import '/staff-my-work.js';
import '/staff-team-work.js';
import '/staff-agents.js';
import '/staff-apply-queue.js';
import '/staff-crm.js';
import '/staff-support.js';
import '/staff-tasks.js';
import { api, node, button, byId, tell, showList } from './portal-shared.js';
import { workName } from '/staff-give.js';
import { askLeaving, openWorkSettings } from '/staff-work-settings.js';
import { customerChanged, staffReady, teamChanged, whenViewOpens } from '/staff-crm-kit.js';

let can = new Set();
const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', bookings: 'Bookings' };

// Activity log: newest first, 50 at a time. Each row: what, for whom, tracking ID, who did it, Dublin date and time.
const ACTIVITY_KIND = { customer: 'Customer', staff: 'Team', agent: 'Agent', system: 'System', visitor: 'Website' };
const activityTime = new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Dublin' });
const activitySearch = byId('activity-search');
const moreActivity = byId('more-activity');
let activityBefore = null;
let activityTicket = 0;
// The search whose rows are on screen. "Show earlier" goes on with it, not with words typed since (QA 23 Dec 2026, G10).
let activityQuery = { q: '', kind: '' };
async function loadAudit(append = false) {
  const ticket = ++activityTicket;
  if (!append) activityQuery = { q: activitySearch.elements.q.value.trim(), kind: activitySearch.elements.kind.value };
  const query = new URLSearchParams(activityQuery);
  if (append && activityBefore) query.set('before', activityBefore);
  const { activity, nextBefore } = await api('/api/staff/activity?' + query);
  // A newer search started while this one loaded (say, Who changed twice): only the newest one shows.
  if (ticket !== activityTicket) return;
  const rows = activity.map((event) => {
    const row = node('li', '', 's-log');
    // What the event was about: the person whose data it is, else the subject id when it is not the actor themself.
    const subject = event.subjectId && !event.subjectId.startsWith('/') && ![event.actorId, event.actorEmail].includes(event.subjectId) ? event.subjectId : '';
    const about = event.candidateEmail || subject;
    const line = node('p');
    const who = [ACTIVITY_KIND[event.kind] || event.kind, event.details?.role ? ROLE_LABEL[event.details.role] || event.details.role : ''];
    line.append(node('code', event.trackingId), ' · ' + [...who, event.actorEmail].filter(Boolean).join(' · ') + ' · ', node('span', activityTime.format(new Date(event.occurredAt))));
    row.append(node('h3', event.action + (about && about !== event.actorEmail ? ' · ' + about : '')), line);
    return row;
  });
  if (append) byId('staff-activity').append(...rows);
  else showList(byId('staff-activity'), rows, 'Nothing recorded for this search.');
  activityBefore = nextBefore;
  moreActivity.hidden = !nextBefore;
}

// The log is read when the Team tab is first opened. A change made on another tab before that has nothing to refresh.
let activityOpened = false;
function refreshAudit(append = false) {
  if (!activityOpened) return Promise.resolve();
  const feedback = byId('activity-feedback');
  feedback.hidden = true;
  const load = loadAudit(append === true);
  const ticket = activityTicket;
  return load.catch((error) => {
    if (ticket !== activityTicket) return; // a newer search is on its way
    tell(feedback, error.message, true);
    if (append === true) return;
    // The rows of an earlier search are no answer to this one, and they stood between the search and this message (QA 23 Dec 2026).
    byId('staff-activity').replaceChildren();
    moreActivity.hidden = true;
  });
}

// A press here that fails: the reason stands under the list and comes into view (QA 23 Dec 2026).
async function readAudit(append = false) {
  await refreshAudit(append);
  const feedback = byId('activity-feedback');
  if (!feedback.hidden) feedback.scrollIntoView({ block: 'nearest' });
}
byId('refresh-staff-activity').addEventListener('click', () => readAudit());
moreActivity.addEventListener('click', () => readAudit(true));
activitySearch.addEventListener('submit', (event) => {
  event.preventDefault();
  readAudit();
});
// Picking whose activity to see shows it at once, as the filters on the other tabs do.
activitySearch.elements.kind.addEventListener('change', () => readAudit());

const accessForm = byId('booking-access-form');
const accessFeedback = byId('access-feedback');
const membersList = byId('booking-members');
let accessUpdating = false;
let teammates = []; // as the list shows them

// Team access (owner only; the server checks it too). One row per teammate: role, change role, remove or give back.
async function renderStaffAccess() {
  const { members } = await api('/api/staff/access');
  teammates = members;
  // People who left stand last.
  showList(membersList, [...members].sort((a, b) => b.enabled - a.enabled).map(({ email, role, enabled, source }) => {
    const row = node('li', '', 's-member');
    row.dataset.email = email;
    const label = ROLE_LABEL[role] || role;
    row.append(node('h3', email), node('p', enabled ? label + (source === 'settings' ? ' · from site settings' : '') : 'No access · was ' + label));
    const actions = node('div', '', 'portal-actions');
    if (enabled) {
      const other = role === 'admin' ? 'bookings' : 'admin';
      const work = button('Work', () => openWorkSettings(work, { email, roles: role !== 'bookings' }));
      work.setAttribute('aria-label', 'Work settings of ' + email);
      // The question names what this person has and asks who gets it (staff-work-settings.js).
      const leaving = (text, next, enabled) => {
        const ask = button(text, async () => {
          const answer = await askLeaving(ask, { email, role, leaves: !enabled });
          if (answer) await saveStaffAccess(email, next, enabled, answer);
        });
        return ask;
      };
      actions.append(work, other === 'admin' ? button('Make Admin', () => saveStaffAccess(email, other, true)) : leaving('Make Bookings', other, true), leaving('Remove access', role, false));
    } else {
      actions.append(button('Give ' + label + ' access back', () => saveStaffAccess(email, role, true)));
    }
    row.append(actions);
    return row;
  }), 'No teammates yet.');
}

// This panel has no Refresh, so a first read that fails can be tried again in its message (QA 23 Dec 2026).
async function openStaffAccess(again = false) {
  try {
    await renderStaffAccess();
    if (!again) return;
    accessFeedback.hidden = true;
    membersList.querySelector('button')?.focus();
  } catch (error) {
    tell(accessFeedback, error.message, true);
    accessFeedback.append(' ', button('Try again', () => openStaffAccess(true)));
    if (again) accessFeedback.focus();
  }
}

// leaving: the answer to the question who gets the work. given: how much went over (updateStaffAccess, server/staff.mjs).
const GIVEN = { customers: 'customer', roles: 'role', messages: 'message', website: 'website message', calls: 'call', tasks: 'task', chats: 'chat' };
function whoHasIt({ giveTo, shared }, given = {}) {
  if (!giveTo) return shared ? ' The open work is on the shared list.' : '';
  const parts = Object.entries(GIVEN).filter(([key]) => given[key]).map(([key, word]) => given[key] + ' ' + word + (given[key] === 1 ? '' : 's'));
  return parts.length ? ' ' + workName(giveTo) + ' got ' + parts.join(', ') + '.' : ' There was nothing to give to ' + workName(giveTo) + '.';
}
async function saveStaffAccess(email, role, enabled, leaving = null) {
  if (accessUpdating) return;
  if (enabled && role === 'admin' && !window.confirm('Give ' + email + ' admin access? They will see every customer’s profile, CVs and applications.')) return;
  accessUpdating = true;
  const controls = [...accessForm.elements, ...membersList.querySelectorAll('button')];
  for (const control of controls) control.disabled = true;
  accessFeedback.hidden = true;
  try {
    const { member, given } = await api('/api/staff/access', { method: 'PUT', data: { email, role, enabled, ...(leaving?.giveTo ? { giveTo: leaving.giveTo } : {}) } });
    accessForm.reset();
    tell(accessFeedback, (member.enabled ? ROLE_LABEL[member.role] + ' access for ' + member.email + '.' : 'Access removed for ' + member.email + '.') + (leaving ? whoHasIt(leaving, given) : ''));
    teamChanged();
    if (leaving) customerChanged(null, { live: true, all: true }); // the lead of many customers can be another one now: every list asks again when it is seen
    await renderStaffAccess().catch(() => {
      tell(accessFeedback, 'Access was saved. Reload the page to update this list.');
    });
    refreshAudit();
  } catch (error) {
    tell(accessFeedback, error.message, true);
  } finally {
    accessUpdating = false;
    for (const control of controls) control.disabled = false;
    accessFeedback.focus();
  }
}

accessForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = accessForm.elements.email.value.trim(), role = accessForm.elements.role.value;
  // An admin who gets "bookings" here is asked about like in the list.
  const admin = role === 'bookings' && teammates.find((person) => person.enabled && person.role === 'admin' && person.email === email.toLowerCase());
  const leaving = admin ? await askLeaving(accessForm.querySelector('[type=submit]'), { email: admin.email, role: 'admin', leaves: false }) : null;
  if (!admin || leaving) saveStaffAccess(email, role, true, leaving);
});

// ---------- Screens that are read when they are opened ----------
// Their scripts are a quarter of all scripts here and nobody needs them to begin with. The keys of the outside tools stand in Settings and
// come from staff-automations.js; the Workflow tab reads that one too, with the map (staff-workflow.js).
const LATER = {
  contacts: () => import('/staff-contacts.js'),
  settings: () => Promise.all([import('/staff-settings.js'), import('/staff-automations.js')]),
  workflow: () => import('/staff-workflow.js'),
  control: () => import('/staff-control.js'),
};
const isRead = new Set();
let contactAsked = null; // somebody pressed "Open in Contacts" before Contacts was there
document.addEventListener('gh:open-contact', (event) => { if (!isRead.has('contacts')) contactAsked = event.detail; });

async function openScreen(name, again = false) {
  const panel = byId(name).querySelector('.portal-panel');
  const said = byId(name + '-feedback') || panel.querySelector('.portal-feedback') || node('p', '', 'portal-feedback');
  if (!said.parentNode) panel.append(said);
  said.setAttribute('role', 'status');
  said.tabIndex = -1;
  // Said only when it takes a moment, so a quick answer does not flash.
  const slow = setTimeout(() => tell(said, 'Opening…'), 400);
  try {
    await LATER[name]();
    clearTimeout(slow);
    isRead.add(name);
    if (said.id) said.hidden = true; else said.remove();
    if (again) panel.querySelector('button:not([hidden])')?.focus();
    if (name === 'contacts' && contactAsked) document.dispatchEvent(new CustomEvent('gh:open-contact', { detail: contactAsked }));
  } catch (error) {
    clearTimeout(slow);
    // The browser's own words for a script that did not come are for programmers.
    tell(said, /new version/.test(error.message) ? error.message : 'This screen could not be opened. Check your connection.', true);
    said.append(' ', button('Try again', () => tryAgain(name)));
    if (again) said.focus();
  }
}

// Some browsers keep a script that failed as failed until the page is loaded anew. So when the second try fails while the site does
// answer, the page is loaded again: it comes back to the same tab.
async function tryAgain(name) {
  await openScreen(name, true);
  if (isRead.has(name)) return;
  const answers = await api('/api/session').then(() => true, () => false);
  if (answers) location.reload();
}

async function init() {
  const { user } = await api('/api/session');
  if (!user) {
    byId('staff-signin').hidden = false;
    byId('staff-loading').hidden = true;
    return;
  }
  byId('staff-signout').hidden = false;
  byId('staff-account-wrap').hidden = false;
  document.body.classList.add('c-in');
  // Name for the account pill: the sign-in name, or the email's first part ("deepak.s" becomes "Deepak S").
  const name = user.name && user.name !== user.email ? user.name
    : (user.email || '?').replace(/@.*/, '').split(/[._-]+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(' ');
  byId('staff-initials').textContent = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  byId('staff-name').textContent = name;
  byId('staff-account').textContent = name;
  byId('staff-account-email').textContent = user.email;
  if (!user.isStaff) {
    byId('staff-role').textContent = 'No access';
    tell(byId('staff-loading'), 'This account does not have GradHarbour Operations access.');
    return;
  }
  // What this role can use. Presentation only: the server checks the role on every request.
  can = new Set(user.can || []);
  byId('staff-role').textContent = ROLE_LABEL[user.role] || 'Team';
  for (const element of document.querySelectorAll('[data-need]')) element.hidden = !can.has(element.dataset.need);
  byId('staff-workspace').hidden = false;
  byId('staff-loading').hidden = true;
  orderMenu(user.menu);
  staffReady({ role: user.role, email: user.email, can: user.can });
  document.dispatchEvent(new CustomEvent('gh:staff-ready', { detail: { role: user.role } }));
  // The bookings role sees only the older engine in Control, and no script of the rest is asked for.
  for (const name of Object.keys(LATER)) if (!byId(name).hidden && (name !== 'control' || can.has('ops'))) whenViewOpens(byId(name), () => openScreen(name));
  // Who has access and the activity log are only on the Team tab, so they are read when it opens.
  whenViewOpens(byId('access'), () => {
    if (can.has('team')) openStaffAccess();
    if (can.has('audit')) { activityOpened = true; refreshAudit(); }
  });
}

init().catch((error) => {
  const box = byId('staff-loading');
  tell(box, error.message, true);
  // A failed first load (connection, timeout) gets a way back without hunting for the browser's reload.
  const again = Object.assign(document.createElement('button'), { type: 'button', className: 'button secondary', textContent: 'Try again' });
  again.addEventListener('click', () => location.reload());
  box.append(' ', again);
});
