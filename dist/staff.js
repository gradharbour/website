// The tab router must be listening before init() announces the role (gh:staff-ready), however the modules load.
// The CRM screens (Messages, the Growth pipeline and channels, Tasks and Settings, docs/CRM.md) start once staffReady
// hands them the signed-in teammate. Contacts, Settings, Workflow and Control are read when they are opened (see below).
import '/staff-views.js';
import { orderMenu } from '/staff-menu.js';
import '/staff-my-work.js';
import '/staff-team-work.js';
import '/staff-work-board.js';
import '/staff-bell.js';
import '/staff-agents.js';
import '/staff-apply-queue.js';
import '/staff-crm.js';
import '/staff-support.js';
import '/staff-tasks.js';
import { seeButtons, seenBy } from '/staff-see-as.js';
import { api, node, button, byId, tell, showList, underWay } from './portal-shared.js';
import { openAnimals, personFace, use as useAnimals } from '/staff-animals.js';
import { mayHave, workName } from '/staff-give.js';
import { askLeaving, openWorkSettings } from '/staff-work-settings.js';
import { customerChanged, el, staffReady, teamChanged, whenViewOpens } from '/staff-crm-kit.js';

let can = new Set();
const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', applications: 'Applications', bookings: 'Bookings', none: 'No access' };
// What an access means for the person who gets it. It stands under the row before anything is saved.
const ACCESS_SAYS = {
  admin: 'They see every customer with profile, CVs, applications and messages. They can not change access or settings, and delete nothing.',
  applications: 'They apply for the roles they get or take, with the CV, the letter, the answers and the log-in of that job site. They see their own tasks, no list of customers and no messages.',
  bookings: 'They see website messages, WhatsApp chats and their own tasks. They can not open customers or roles.',
  none: 'They can not open Operations any more, from their next click on. What they did stays in the log.',
};

// The activity log is read when the Team page is first opened (staff-activity.js). A change made on another page before that has nothing to refresh.
let refreshAudit = () => {};
async function openAudit() {
  const said = byId('activity-feedback');
  try {
    refreshAudit = (await import('/staff-activity.js')).openActivity();
    said.hidden = true;
  } catch (error) {
    tell(said, 'The activity log did not open. Reload the page. ' + error.message, true);
  }
}

// The computers of the team, read the same way (staff-computers.js).
function openTeamComputers() {
  whenViewOpens(byId('computers'), () => import('/staff-computers.js').then(({ openComputers }) => openComputers())
    .catch(() => tell(byId('computer-feedback'), 'The computers did not open. Reload the page.', true)));
}

// An update for the team by email (staff-team-email.js), for owners.
function openTeamMail() {
  whenViewOpens(byId('team-email'), () => import('/staff-team-email.js').then(({ openTeamEmail }) => openTeamEmail())
    .catch(() => tell(byId('team-email-feedback'), 'This part did not open. Reload the page.', true)));
}

// The marketing emails, a part of Growth (staff-mailings.js), for owners and admins.
function openMarketing() {
  whenViewOpens(byId('mailings'), () => import('/staff-mailings.js').then(({ openMailings }) => openMailings())
    .catch(() => tell(byId('mailings-feedback'), 'This part did not open. Reload the page.', true)));
}

const accessForm = byId('booking-access-form');
const accessFeedback = byId('access-feedback');
const membersList = byId('booking-members');
let accessUpdating = false;
let teammates = []; // as the list shows them

// Team access (owner only; the server checks it too). One row for each person with one choice, "Access". Choosing saves nothing: a line under the
// row says what changes, with Save and Cancel. Owners stand first and locked.
const accessOf = (person) => (person?.enabled ? person.role : 'none');
let closeChoice = () => {}; // the one row with a choice that is not saved
async function renderStaffAccess() {
  const { roles, opens, owners, members } = await api('/api/staff/access');
  teammates = members;
  renderOpens(['owner', ...roles], opens);
  byId('see-as').replaceChildren(...seeButtons(roles));
  closeChoice = () => {};
  // People who left stand last.
  showList(membersList, [...owners.map((owner, n) => ownerRow(owner, !n)), ...[...members].sort((a, b) => b.enabled - a.enabled).map((person) => memberRow(person, [...roles, 'none']))], 'No teammates yet.');
}
// "What each access opens": every line comes from the server's own list of permissions (accessOpens, server/staff.mjs).
const OPENS = { yes: 'Yes', some: 'Some', no: 'No' };
function renderOpens(levels, opens) {
  byId('access-opens-head').replaceChildren(el('th', { scope: 'col', text: 'What it opens' }), ...levels.map((level) => el('th', { scope: 'col', text: ROLE_LABEL[level] || level })));
  byId('access-opens').replaceChildren(...opens.map(({ name, by, some }) => el('tr', {}, el('th', { scope: 'row' }, name, ...levels.filter((level) => by[level] === 'some').map((level) => el('span', { class: 'gh-small', text: ROLE_LABEL[level] + ': ' + some + '.' }))),
    ...levels.map((level) => el('td', { 'data-label': ROLE_LABEL[level] || level, class: 'is-' + by[level], text: OPENS[by[level]] })))));
}
const accessPick = (email, levels, now) => {
  const select = el('select', { name: 'access', 'aria-label': 'Access of ' + email }, levels.map((level) => el('option', { value: level, text: ROLE_LABEL[level] || level })));
  select.value = now;
  return select;
};
function accessLine(email, says, select, work = null) {
  const row = el('li', { class: 's-member', 'data-email': email }, el('h3', { class: 'pf-line' }, personFace(email), el('span', { text: email })), says ? el('p', { text: says }) : null,
    el('div', { class: 'portal-actions' }, el('label', { class: 's-access-pick' }, el('span', { text: 'Access' }), select), work));
  return row;
}
function ownerRow({ email, you }, first) {
  const select = accessPick(email, ['owner'], 'owner');
  select.disabled = true;
  return accessLine(email, [you && 'You.', first && 'Owners are set in the site settings.'].filter(Boolean).join(' '), select);
}
function memberRow(person, levels) {
  const { email, role, enabled, source } = person, now = accessOf(person), select = accessPick(email, levels, now);
  const work = enabled ? button('Work', () => openWorkSettings(work, { email, roles: mayHave(role, 'role') })) : null;
  work?.setAttribute('aria-label', 'Work settings of ' + email);
  const row = accessLine(email, !enabled ? 'No access. Had ' + (ROLE_LABEL[role] || role) + ' before.' : source === 'settings' ? 'From the site settings.' : 'Given by ' + (person.grantedBy || 'an owner') + '.', select, work);
  let line = null;
  const close = () => { line?.remove(); line = null; select.value = now; closeChoice = () => {}; };
  select.addEventListener('change', () => {
    const next = select.value;
    line?.remove();
    if (!line) closeChoice(); // the choice of another row
    if (next === now) { close(); return; }
    closeChoice = close;
    const save = button('Save', async () => {
      const leaving = now !== 'none' && next !== 'admin' ? await askLeaving(save, { email, role, next, computers: person.computers }) : null;
      if (now === 'none' || next === 'admin' || leaving) await saveStaffAccess(email, next, now, leaving);
    }, true);
    save.classList.add('compact');
    line = el('div', { class: 's-access-change', role: 'group', 'aria-label': 'Change the access of ' + email }, el('p', { role: 'status' }, el('strong', { text: ROLE_LABEL[now] + ' to ' + ROLE_LABEL[next] + '. ' }), ACCESS_SAYS[next]),
      el('div', { class: 'cd-actions' }, save, el('button', { type: 'button', class: 'button secondary compact', text: 'Cancel', onclick: () => { close(); select.focus(); } })));
    row.append(line);
  });
  row.addEventListener('keydown', (event) => { if (event.key === 'Escape' && line && !event.defaultPrevented) { close(); select.focus(); event.stopPropagation(); } });
  return row;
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
// next: the access to give, or 'none'. was: what this page showed, so a change of another owner is never written over.
async function saveStaffAccess(email, next, was, leaving = null) {
  if (accessUpdating) return;
  const enabled = next !== 'none', role = enabled ? next : undefined;
  if (enabled && role === 'admin' && !window.confirm('Give ' + email + ' admin access? They will see every customer’s profile, CVs and applications.')) return;
  accessUpdating = true;
  const controls = [...accessForm.elements, ...membersList.querySelectorAll('button, select')].filter((control) => !control.disabled);
  for (const control of controls) control.disabled = true;
  accessFeedback.hidden = true;
  try {
    const { member, given, computers, steps } = await api('/api/staff/access', { method: 'PUT', data: { email, role, enabled, was, ...(leaving?.giveTo ? { giveTo: leaving.giveTo } : {}) } });
    accessForm.reset();
    tell(accessFeedback, (member.enabled ? ROLE_LABEL[member.role] + ' access for ' + member.email + '.' : 'Access removed for ' + member.email + '.') + (leaving ? whoHasIt(leaving, given) : '') + (computers ? ' ' + (computers === 1 ? 'Their computer stops' : 'Their ' + computers + ' computers stop') + ' now.' : '') + (steps ? ' The steps to connect their computer are emailed.' : ''));
    teamChanged();
    if (leaving) customerChanged(null, { live: true, all: true }); // the lead of many customers can be another one now: every list asks again when it is seen
    await renderStaffAccess().catch(() => {
      tell(accessFeedback, 'Access was saved. Reload the page to update this list.');
    });
    refreshAudit();
  } catch (error) {
    if (error.status === 409) await renderStaffAccess().catch(() => {}); // another owner was faster: their choice is shown
    tell(accessFeedback, error.message, true);
  } finally {
    accessUpdating = false;
    for (const control of controls) control.disabled = false;
    accessFeedback.focus();
  }
}

accessForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = accessForm.elements.email.value.trim(), next = accessForm.elements.role.value, known = teammates.find((person) => person.email === email.toLowerCase()), now = accessOf(known);
  // Somebody who is on the team and gets less here is asked about like in the list.
  const less = now !== 'none' && next !== 'admin' && next !== now;
  const leaving = less ? await askLeaving(accessForm.querySelector('[type=submit]'), { email: known.email, role: known.role, next, computers: known.computers }) : null;
  if (!less || leaving) saveStaffAccess(email, next, now, leaving);
});

// ---------- Screens that are read when they are opened ----------
// Their scripts are a quarter of all scripts here and nobody needs them to begin with. The keys of the outside tools stand in Settings and
// come from staff-automations.js; the Workflow tab reads that one too, with the map (staff-workflow.js).
const LATER = {
  contacts: () => import('/staff-contacts.js'),
  settings: () => Promise.all([import('/staff-settings.js'), import('/staff-automations.js')]),
  workflow: () => import('/staff-workflow.js'),
  control: () => import('/staff-control.js'),
  'hiring-contacts': () => import('/staff-outreach.js'),
  'jobs-found': () => import('/staff-jobs-found.js'),
  database: () => import('/staff-data.js'),
};
const isRead = new Set();
// The mouse on its name, or the keyboard: the browser fetches the script already, so the page opens at once. It does not run before it is opened.
for (const [name, read] of Object.entries(LATER)) for (const type of ['pointerenter', 'focus']) document.querySelector(`#staff-tabs a[href="#${name}"]`)?.addEventListener(type, () => {
  if (!isRead.has(name)) for (const [, href] of String(read).matchAll(/import\(["'`]([^"'`]+)["'`]\)/g)) if (!document.head.querySelector(`link[href="${href}"]`)) document.head.append(Object.assign(document.createElement('link'), { rel: 'prefetch', as: 'script', href }));
}, { once: true });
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
    await underWay(LATER[name]());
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
  seenBy(user?.seeing);
  document.body.classList.toggle('is-shut', !user?.isStaff);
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
  byId('staff-picture').addEventListener('click', () => openAnimals(byId('staff-account-button')));
  useAnimals(user.animals || {});
  staffReady({ role: user.role, email: user.email, can: user.can });
  document.dispatchEvent(new CustomEvent('gh:staff-ready', { detail: { role: user.role } }));
  // The bookings role sees only the older engine in Control, and no script of the rest is asked for.
  for (const name of Object.keys(LATER)) if (!byId(name).hidden && (name !== 'control' || can.has('ops'))) whenViewOpens(byId(name), () => openScreen(name));
  if (can.has('ops')) openMarketing();
  // Who has access and the activity log are only on the Team tab, so they are read when it opens.
  whenViewOpens(byId('access'), () => {
    if (can.has('team')) openStaffAccess();
    if (can.has('audit')) { openAudit(); openTeamComputers(); }
    if (can.has('team')) openTeamMail();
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
