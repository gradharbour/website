// One customer's window in Operations (owners and admins): what the team knows of this customer and does for them, in eight tabs over whatever
// screen is open. Every name in Operations opens it (openCustomer in staff-crm-kit.js), and so does an address, which the window keeps while it
// is open: /staff#customers?customer=<id or email>&tab=jobs&job=<match or application>, or
// &tab=timeline&topic=<topic>, or &tab=details&part=facts. Each tab is a module of its own and gets a `pane`:
//   id, row, can, options   the customer, their line of the list (GET /api/staff/progress), what the teammate may do, how the tab was opened
//   given                   what the open tab does when a role or the customer got another person
//   ask(part), again(part)  one answer about the customer, asked for once, or anew: 'progress', 'file', 'services', 'autopilot', 'board', …
//   go(tab, options)        another tab
//   keep(options)           what the open tab wants to find again in its address
//   say(text, error)        the line under the tabs
//   changed()               something was saved: the top of the window, the list behind it and the other screens show it
// Presentation only: the server checks every request.
import { api } from '/portal-shared.js';
import { customerDashboard, whenStaffReady } from '/staff-crm-kit.js';
import { act, applyStatus, chip, copyButton, customerChanged, el, initials, nameOf, note, openMailbox, person, servicesDrop, when } from '/staff-customer-kit.js';
import { customerRow, rowOnItsWay } from '/staff-desk.js';
import { moveWork } from '/staff-give.js';
import { overviewTab } from '/staff-customer-overview.js';
import { jobsTab } from '/staff-customer-jobs.js';
import { detailsTab } from '/staff-customer-setup.js';
import { servicesTab } from '/staff-customer-services.js';
import { cvsTab } from '/staff-customer-cvs.js';
import { mailTab } from '/staff-customer-mail.js';
import { accountTab } from '/staff-customer-account.js';
import { timelineTab } from '/staff-timeline.js';

// Each tab: its name in an address, its label, its module, and the answers it needs first.
// What a tab is made of: the answers it asks for, and of the large ones only what it shows. News about anything else is none for whoever is at work in it.
const TABS = [['overview', 'Overview', overviewTab, ['board', 'progress', ['file', ({ customer, linkedin, tasks, before }) => [customer.phone, linkedin, tasks, before]]]], ['jobs', 'Pipeline', jobsTab, ['progress']], ['timeline', 'Timeline', timelineTab, ['timeline']],
  ['details', 'Details', detailsTab, ['details-checklist', 'application-service']], ['services', 'Services', servicesTab, ['services', 'progress']], ['resume', 'CVs', cvsTab, [['file', ({ resumes }) => resumes], 'progress']], ['emails', 'Emails & reports', mailTab, ['file']],
  ['account', 'Account', accountTab, ['connections', 'vault', ['file', ({ account, service }) => [account, service.history]], 'job-mailbox']]];
const PLACE = '#customers?';
// These answers have the record inside a key of the same name.
const INSIDE = new Set(['file', 'autopilot']);

const win = { box: null, pane: null, tab: 'overview', opener: null, address: null, can: new Set(), used: false }; // used: somebody did something in the open tab

function makePane(id, row) {
  const answers = new Map();
  const pane = {
    id, row, can: win.can, options: {},
    ask(part) {
      if (!answers.has(part)) {
        const asked = api(part === 'board' ? '/api/staff/board?customer=' + encodeURIComponent(pane.id) : person(pane.id, part)).then((answer) => (INSIDE.has(part) ? answer[part] : answer));
        asked.catch(() => { if (answers.get(part) === asked) answers.delete(part); });
        answers.set(part, asked);
      }
      return answers.get(part);
    },
    known: (part) => answers.get(part)?.catch(() => null), // only when it was asked for
    again(part) { answers.delete(part); return pane.ask(part); },
    forget: () => answers.clear(),
    keep(options) { if (win.pane === pane) { Object.assign(pane.options, options); keepAddress(); } },
    go: (tab, options) => { if (win.pane === pane) go(tab, options, true); },
    say: (text, error = false) => { if (win.pane === pane) say(text, error); },
    changed: () => customerChanged(pane.id),
  };
  return pane;
}

// ---------- The window ----------
const at = (name) => win.box.querySelector('.cd-ws-' + name);
// The head is glass and lies over the body: the body begins under it, however many lines a name takes.
const under = () => win.box.style.setProperty('--top', at('top').offsetHeight + 'px');
function frame() {
  if (win.box) return win.box;
  const box = el('dialog', { class: 'cd-ws dash', 'aria-labelledby': 'cd-ws-title' },
    el('div', { class: 'cd-ws-top' }, el('div', { class: 'cd-ws-head' }), el('div', { class: 'cd-ws-tabs', role: 'tablist', 'aria-label': 'Customer' })),
    // What was saved, and what is new. It floats over the foot of the window: nothing moves under a hand that is about to press.
    el('p', { class: 'cd-ws-status g-float', role: 'status', 'aria-live': 'polite' }),
    el('div', { class: 'cd-ws-body', id: 'cd-ws-body', role: 'tabpanel', tabindex: '-1' }));
  // A press on the dimmed page around the window closes it, as Escape does.
  box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
  // The browser tells about a close a moment later: by then the window can be open again, on somebody else.
  box.addEventListener('close', () => { if (!box.open) closed(); });
  document.body.append(box);
  win.box = box;
  for (const name of ['pointerdown', 'keydown', 'input']) at('body').addEventListener(name, () => { win.used = true; }, true);
  at('body').addEventListener('gh:part-there', allThere);
  new ResizeObserver(under).observe(at('top'));
  return box;
}
let read = 0;
function say(text, error = false) {
  const status = at('status');
  clearTimeout(read);
  status.textContent = text;
  status.toggleAttribute('data-error', error);
  if (!text) return;
  at('body').dataset.room = ''; // what stands last in the tab can be scrolled out from under it
  if (!error) read = setTimeout(() => { status.textContent = ''; }, 9000); // good news has been read by then, what went wrong stays
}

function closed() {
  const { pane } = win;
  if (!pane) return;
  win.pane = null;
  at('body').replaceChildren();
  // The address of the screen under the window comes back, unless the page has gone to another one by now.
  const { address } = win;
  win.address = null;
  if (address === null) return;
  // After a window of its own step that is a second step at the same address: the next window opened from here takes it (keepAddress).
  // The browser tells about a close with its next picture. An address that somebody opened before that is the way to another customer, and stays.
  if (location.hash === win.here) history.replaceState(win.stepped ? { windowAt: address } : null, '', location.pathname + location.search + address);
  const back = win.opener?.isConnected ? win.opener : document.querySelector('[data-customer="' + CSS.escape(pane?.id || '') + '"] .cd-name');
  back?.focus();
}
// A window that a button opened is a step further, so that Back closes it and leads to where the person was. What happens in it, and a window
// that an address opened, stays the same step.
function keepAddress() {
  const { pane } = win;
  const query = new URLSearchParams({ customer: pane.id, tab: win.tab });
  for (const name of ['job', 'topic']) if (pane.options[name]) query.set(name, pane.options[name]);
  const inside = location.hash.startsWith(PLACE);
  if (!inside) win.stepped = true;
  const same = inside || (history.state?.windowAt ?? null) === location.hash;
  history[same ? 'replaceState' : 'pushState'](null, '', location.pathname + location.search + PLACE + query);
  win.here = location.hash;
}

function paintHead() {
  const { pane } = win;
  const { row } = pane;
  const flags = el('span', { class: 'cd-ws-flags' });
  at('head').replaceChildren(
    el('span', { class: 'cd-avatar is-large', 'aria-hidden': 'true', text: initials(row) }),
    el('div', { class: 'cd-ws-who' },
      el('div', { class: 'cd-ws-name' }, el('h2', { id: 'cd-ws-title', text: nameOf(row) }), chip(...applyStatus(row)), flags),
      row.name ? el('p', {}, el('span', { text: row.email }), copyButton('Copy', row.email)) : el('p', {}, el('span', { text: 'No name yet' }), copyButton('Copy email', row.email))),
    el('div', { class: 'cd-ws-side' }, servicesDrop(row, () => pane.go('services')),
      act('Mailbox', () => openMailbox(pane), { 'aria-label': 'Open the job mailbox of ' + nameOf(row) }),
      el('a', { class: 'button primary compact', href: customerDashboard(row.id), target: '_blank', rel: 'noopener', text: 'Dashboard ↗', 'aria-label': 'Open the dashboard of ' + nameOf(row) + ' as they see it' })),
    act('Close', () => win.box.close(), { class: 'button secondary compact cd-ws-close' }));
  return flags;
}
// The head again after a change: the keyboard stays on the button it was on, and an open list is left alone until it is closed.
const PRESSED = 'a, button:not([popover] *)';
function paintHeadAgain(pane) {
  const list = at('head').querySelector('[popover]:popover-open');
  if (list) { list.addEventListener('toggle', () => { if (win.pane === pane) paintHeadAgain(pane); }, { once: true }); return; }
  const place = [...at('head').querySelectorAll(PRESSED)].indexOf(document.activeElement);
  paintFlags(pane, paintHead());
  if (place >= 0) at('head').querySelectorAll(PRESSED)[place]?.focus({ preventScroll: true });
}
// Two things that stop work and are easy to miss: said at the top, on every tab.
function paintFlags(pane, flags) {
  pane.ask('file').then(({ account, service }) => flags.replaceChildren(...[
    service.deletionRequestedAt && !pane.row.deleting ? chip('Asked to delete their data', 'bad') : null,
    account.wrongPasswords?.pausedUntil ? chip('Log-in paused until ' + when(account.wrongPasswords.pausedUntil), 'bad') : null].filter(Boolean)), () => {});
}

function paintTabs() {
  at('tabs').replaceChildren(...TABS.map(([id, label]) => el('button', { type: 'button', role: 'tab', id: 'cd-ws-tab-' + id, 'aria-controls': 'cd-ws-body', 'aria-selected': String(win.tab === id),
    tabindex: win.tab === id ? '0' : '-1', text: label, onclick: () => go(id, {}, true) })));
  at('tabs').onkeydown = (event) => {
    const now = TABS.findIndex(([id]) => id === win.tab);
    const next = { ArrowRight: now + 1, ArrowLeft: now - 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    go(TABS[(next + TABS.length) % TABS.length][0], {}, true);
  };
  at('body').setAttribute('aria-labelledby', 'cd-ws-tab-' + win.tab);
  win.box.dataset.tab = win.tab;
  const tab = at('tabs').querySelector('[aria-selected="true"]');
  at('tabs').scrollLeft = tab.offsetLeft - (at('tabs').clientWidth - tab.offsetWidth) / 2; // on a phone the row of tabs is wider than the screen
  return tab;
}

function go(tab, options = {}, focus = false) {
  const { pane } = win;
  win.tab = TABS.some(([id]) => id === tab) ? tab : 'overview';
  pane.options = options;
  const selected = paintTabs();
  say('');
  keepAddress();
  if (focus) selected.focus({ preventScroll: true });
  paintBody();
}
// A tab opens from the top down: what stands after a part that still loads is shown when that part is there (coming in staff-customer-kit.js). So nothing that can be pressed ever moves by itself, however late an
// answer is. Once all parts are there it is over: what a press loads later hides nothing.
function allThere() { if (!at('body').querySelector('[data-loading]')) delete at('body').dataset.opens; }
function paintBody() {
  win.pane.given = null;
  under(); // the new head is measured first, so the tab is drawn in its place and not moved there
  at('body').dataset.opens = '';
  at('body').replaceChildren(...TABS.find(([id]) => id === win.tab)[2](win.pane).flat().filter(Boolean));
  allThere();
  at('body').scrollTop = 0;
  at('body').toggleAttribute('data-room', Boolean(at('status').textContent));
  win.used = false;
}

// ---------- Opening ----------
// Old names of tabs, in links that were sent before 24 December 2026.
const tabOf = (tab) => ({ plan: 'services', workflow: 'jobs' }[tab] || tab || 'overview');
async function open({ id = '', email = '', row = null, tab = 'overview', job = '', filter = '', part = '', topic = '' } = {}) {
  const who = row?.id || id || email;
  if (!who) return;
  const options = { job, filter, part, topic };
  const box = frame();
  if (!box.open) closed(); // closed this moment: what that leaves behind is done before the next one opens
  const now = box.open && win.pane?.row;
  if (now && [now.id, now.email.toLowerCase()].includes(who.toLowerCase())) { go(tabOf(tab), options); return; }
  const pane = makePane(row?.id || id, row);
  const coming = row && rowOnItsWay(row.id); // something was saved a moment ago, and the line of the list is the one from before
  win.pane = pane;
  win.tab = tabOf(tab);
  if (!box.open) {
    win.opener = document.activeElement;
    // An address that opened the window is no place to come back to.
    win.address = location.hash.startsWith(PLACE) ? '#customers' : location.hash;
    win.here = location.hash.startsWith(PLACE) ? location.hash : null;
    win.scrolled = scrollY;
    win.stepped = false;
    box.showModal();
  }
  // The answers of the first tab are asked for at the same time as the customer.
  if (pane.id) for (const need of TABS.find(([name]) => name === win.tab)?.[3] || []) pane.ask([need].flat()[0]).catch(() => {});
  if (!row) {
    at('head').replaceChildren(el('h2', { id: 'cd-ws-title', text: 'Loading…' }), act('Close', () => box.close(), { class: 'button secondary compact cd-ws-close' }));
    at('tabs').replaceChildren();
    at('body').replaceChildren(note('Loading this customer…'));
    under();
    say('');
    try { pane.row = (await api('/api/staff/progress?customer=' + encodeURIComponent(who))).customers[0]; }
    catch (error) {
      if (win.pane !== pane) return;
      box.querySelector('#cd-ws-title').textContent = 'Customer';
      at('body').replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'This customer did not load: ' + error.message }),
        act('Try again', () => { win.pane = null; open({ id, email, tab, job, filter, part, topic }); }));
      return;
    }
    if (win.pane !== pane) return;
    pane.id = pane.row.id;
  }
  paintFlags(pane, paintHead());
  go(win.tab, options);
  at('tabs').querySelector('[aria-selected="true"]').focus({ preventScroll: true });
  const newer = await coming?.catch(() => null);
  if (!newer || win.pane !== pane || JSON.stringify(newer) === JSON.stringify(pane.row)) return;
  pane.row = newer;
  paintHeadAgain(pane);
  if (win.tab === 'overview') showNews();
}

// A change here or on another screen: this customer's line is asked for again. The tab that saved something shows it itself (own). When it was
// somebody else (live) and the answers of the open tab are other ones now, the tab is drawn again as long as nobody did anything in it. After
// that it stays as it is, with what was typed and opened in it, and a line under the tabs offers what is new.
const needs = () => TABS.find(([id]) => id === win.tab)[3];
const answersOf = (pane, parts) => Promise.all(parts.map((one) => { const [part, shown = (answer) => answer] = [one].flat(); return pane.ask(part).then((answer) => JSON.stringify(shown(answer)), () => null); }));
async function follow({ detail, timeStamp }, old = null) {
  const { pane } = win;
  if (!pane?.row || (detail?.id !== pane.id && !detail?.all)) return;
  const [tab, parts] = [win.tab, detail.live && !detail.own ? needs() : []];
  const rowOf = () => (tab === 'overview' ? JSON.stringify(pane.row) : ''); // the Overview shows the line itself too
  const before = old?.tab === tab ? old.before : [rowOf(), ...await answersOf(pane, parts)];
  // News is told once. When the server does not answer now, it is asked again as soon as it is heard again.
  const later = () => { if (detail.live) window.addEventListener('gh:live', () => follow({ detail, timeStamp: performance.now() }, { tab, before }), { once: true }); };
  pane.forget();
  try { pane.row = await customerRow(pane.id, timeStamp); } catch { later(); return; }
  if (win.pane !== pane) return;
  paintHeadAgain(pane);
  // The next news is compared with what the tab shows since this save: asked for now, not when that news is here already.
  if (!detail.live || detail.own) { answersOf(pane, needs()); return; }
  const now = [rowOf(), ...await answersOf(pane, parts)];
  if (now.includes(null)) { later(); return; }
  if (win.pane !== pane || win.tab !== tab || now.every((answer, index) => answer === before[index])) return;
  showNews();
}
function showNews() {
  if (!win.used && !at('body').scrollTop) { paintBody(); return; }
  say('Something changed here meanwhile.');
  clearTimeout(read); // it stays until somebody presses
  at('status').append(' ', act('Show it', () => { say(''); paintBody(); at('body').focus({ preventScroll: true }); }, { class: 'button secondary compact' }));
}
window.addEventListener('gh:customer-changed', (event) => follow(event));
// A run that begins writes no line of its own: the news say for whom one works now, and that is asked for again when it begins or ends.
let atWork = new Set();
window.addEventListener('gh:changed', ({ detail, timeStamp }) => {
  const before = atWork, { pane } = win;
  atWork = new Set((detail.runs || []).map(({ customer }) => customer));
  if (pane?.row && before.has(pane.id) !== atWork.has(pane.id) && !detail.all && !detail.changes.some(({ customer }) => customer === pane.id)) follow({ detail: { id: pane.id, live: true }, timeStamp });
});
// A role or the customer was given to somebody on this page: the answers that are here say it from now on, and nothing is asked for again.
window.addEventListener('gh:work-changed', async ({ detail }) => {
  const { pane } = win;
  if (!pane?.row) return;
  const lead = detail.leads.find((one) => one.id === pane.id);
  if (lead) pane.row = { ...pane.row, lead: lead.lead };
  const [progress, file] = await Promise.all([pane.known('progress'), pane.known('file')]);
  for (const role of progress?.applications || []) moveWork(role, detail, 'role', pane.id);
  if (lead) for (const task of file?.tasks || []) Object.assign(task, { lead: lead.lead }, task.assignee ? {} : { person: lead.person });
  pane.given?.();
});

const PARTS = { facts: 'Facts for the CV' }; // the parts an address can open
function fromAddress() {
  if (location.hash.startsWith(PLACE)) {
    const query = new URLSearchParams(location.hash.slice(PLACE.length));
    if (query.get('customer')) { win.stepped = false; open({ id: query.get('customer'), tab: query.get('tab') || '', job: query.get('job') || '', topic: query.get('topic') || '', part: PARTS[query.get('part')] || '' }); return; }
  }
  // A link in the window went to another screen, or the person went back: the window closes and leaves the address alone. Back where it was
  // opened, the page stands as far down as before and the keyboard is on what opened it.
  if (!win.box?.open) return;
  if (win.address === location.hash) scrollTo({ top: win.scrolled, behavior: 'instant' });
  else win.address = null;
  win.box.close();
}

whenStaffReady((staff) => {
  if (!staff.can.has('ops')) return;
  win.can = staff.can;
  window.addEventListener('gh:open-customer', (event) => open(event.detail || {}));
  window.addEventListener('hashchange', fromAddress);
  if (location.hash.startsWith(PLACE)) fromAddress();
});
