// Operations command centre (owner and admins): Today (what to do first, the numbers, who is behind, the next calls), the
// Pipeline (applications across customers) and the engine cards. Each tab asks only for what it shows, when it is opened.
// A customer's name opens the customer window over whatever tab is open (openCustomer in staff-crm-kit.js).
// Convenience layer: command palette (Ctrl/Cmd+K), keyboard shortcuts with a "?" window, saved views, inline edits, bulk
// changes, an undo toast for every change, filters kept in the address, a refresh every minute and a CSV export.
// Every write goes through existing owner-guarded routes; the server checks access on every call.
import { api, byId, dateLabel } from '/portal-shared.js';
import { bindTips, clickable, openSheet, closeSheet, hideTip, sheetIsOpen } from '/dash-detail.js';
import { customerDashboard, dayLabel, draggable, dropTarget, dublinDay, firstLoad, openCustomer, openPerson, realName, shiftDay, whatsappLink, whatsappText, whenStaffReady } from '/staff-crm-kit.js';
import { showViewFor } from '/staff-views.js';

const root = byId('command-centre');
const pipelineRoot = byId('pipeline-root');
const engineRoot = byId('engine-root');
const STATUS = { submitted: ['Submitted', 'info'], interview: ['Interview', 'warn'], offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'] };
const MINUTE = 60000;
const UNDO_MS = 6000;
const PRESET_VIEWS = [
  { name: 'All applications', filters: {} },
  { name: 'Follow-ups due', filters: { due: '1' } },
  { name: 'Interviews', filters: { status: 'interview' } },
  { name: 'Offers', filters: { status: 'offer' } },
  { name: 'Submitted, no reply yet', filters: { status: 'submitted' } },
];
let started = false;
let paused = localStorage.getItem('gh-cc-paused') === '1';
let canAudit = false; // may open a customer's own dashboard and read the activity log
const filters = readFilters();

const el = (tag, attrs = {}, ...kids) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value; else if (key === 'text') element.textContent = value;
    else if (key === 'style') for (const [name, setting] of Object.entries(value)) element.style.setProperty(name, String(setting));
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value); else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return element;
};
const chip = (key, map = STATUS) => { const [label, tone] = map[key] || [key, 'muted']; return el('span', { class: 'd-chip', 'data-tone': tone, text: label }); };
// A CV's score is either ATS Hound's score out of 100 (Apply Desk agents) or the share of the advert's listed
// requirements found in the CV (the application engine). The label says which, so the two are never read as one number.
const ATS_KIND = { 'ats-hound': ['ATS', 'ATS Hound score out of 100', 'ATS Hound (out of 100)'],
  requirements: ['Match', 'Share of the advert’s listed requirements found in the CV', 'Requirements found (%)'] };
const scoreText = (score, kind) => (ATS_KIND[kind]?.[0] || 'Score') + ' ' + score + (kind === 'requirements' ? '%' : '');
// ATS Hound: green at the target (85), amber from the floor (60) to 84, red under the floor. A requirements match (%) keeps 80 and 65.
const atsTone = (score, kind) => kind === 'requirements' ? (score >= 80 ? 'good' : score >= 65 ? 'warn' : 'bad') : score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad';
const scoreChip = (score, kind) => Number.isFinite(score)
  ? el('span', { class: 'd-chip', 'data-tone': atsTone(score, kind), text: scoreText(score, kind) }) : null;
const coverText = (value) => value === 1 ? 'Sent' : value === 0 ? 'Not sent' : 'Not recorded';
const head = (id, title, extra) => el('div', { class: 'd-card-head' }, el('h2', { id, text: title }), extra || null);
const card = (id, title, extra, ...body) => el('section', { class: 'd-card', id: 'cc-' + id.replace('-title', ''), 'aria-labelledby': id, tabindex: '-1' }, head(id, title, extra), ...body);
const quiet = (text) => el('p', { class: 'd-sub s-quiet', text });
const fmtTime = (value) => new Date(value).toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
const isoDay = (offset = 0) => shiftDay(dublinDay(), offset);
// "12 Dec", and the year only when it is another one.
const shortDay = (day) => dateLabel(day).replace(' ' + dublinDay().slice(0, 4), '');
const ago = (value) => {
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 1440) return Math.round(minutes / 60) + ' h ago';
  return dateLabel(value);
};
const plural = (count, one, more = one + 's') => count.toLocaleString('en-IE') + ' ' + (count === 1 ? one : more);
const typing = (target) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName));
const nameOf = (person) => person.name || person.email || '';
// For searching: small letters without accents, so "siobhan" finds Siobhán.
const plain = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const onTouch = () => matchMedia('(hover: none)').matches; // a phone: no keys to press, so none are named
const withKey = (tip, key) => (onTouch() ? tip : tip + ' (' + key + ')');
// When a press takes its line or row away, the next one moves up under the pointer. The second click of a double click
// would answer for that person, so it is left out (QA 23 Dec 2026).
const once = (run) => (event) => { if (!(event.detail > 1)) run(event); };
const clock = (value) => new Date(value).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
// "Today 15:00", "Tomorrow 10:30", "Mon 28 Dec 11:00".
function dayAndTime(value) {
  const day = dublinDay(new Date(value));
  return (day === isoDay() ? 'Today' : day === isoDay(1) ? 'Tomorrow' : dayLabel(day)) + ' ' + clock(value);
}
// "Aoife, Mei and 3 more".
function someNames(people, most = 3) {
  const names = people.map(nameOf);
  return new Intl.ListFormat('en-IE').format(names.length > most ? [...names.slice(0, most - 1), names.length - most + 1 + ' more'] : names);
}
// A customer's own dashboard, as they see it, in a new tab. Only for people who may look at it.
const dashboardLink = (person, attrs = {}) => canAudit ? el('a', { class: 'd-link', href: customerDashboard(person.id), target: '_blank', rel: 'noopener',
  'aria-label': 'Dashboard of ' + nameOf(person) + ' (opens in a new tab)', text: 'Dashboard', ...attrs }) : null;

// ---------- URL state ----------
function readFilters() {
  const params = new URLSearchParams(location.search);
  const status = params.get('status') || '';
  // A status nobody knows, from an address somebody typed, is no filter: the drop-down could not show it.
  return { status: Object.hasOwn(STATUS, status) ? status : '', customer: params.get('customer') || '', q: params.get('q') || '', due: params.get('due') === '1' ? '1' : '' };
}
function writeFilters() {
  const params = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(filters)) value ? params.set(key, value) : params.delete(key);
  const query = params.toString();
  history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + location.hash);
}

// ---------- Undo toast: every change waits a few seconds before it is saved ----------
const toastRegion = el('div', { class: 'd-toasts', role: 'status', 'aria-live': 'polite' });
const waiting = new Set(); // changes that can still be undone
let saving = 0; // changes on their way to the server
function showToast(...content) {
  const toast = el('div', { class: 'd-toast' }, ...content);
  toastRegion.append(toast);
  // Room for four. A message about a failed save is never the one that goes.
  while (toastRegion.children.length > 4) ([...toastRegion.children].find((item) => !item.classList.contains('is-error')) || toastRegion.children[0]).remove();
  return toast;
}
// message: the toast's words, or a function that gives them (a change of many can lose one of them while it waits).
function withUndo(message, { apply, revert, save }) {
  const words = () => (typeof message === 'function' ? message() : message);
  apply();
  const said = el('span', { text: words() });
  const undo = el('button', { type: 'button', class: 'd-toast-undo', text: 'Undo' });
  const toast = showToast(said, undo);
  const entry = {};
  entry.finish = async () => {
    if (!waiting.delete(entry)) return;
    clearTimeout(entry.timer);
    undo.remove();
    saving += 1;
    try {
      await save();
      said.textContent = words() + ' · saved';
      setTimeout(() => toast.remove(), 3000);
    } catch (error) {
      revert();
      // A change that was not saved must be seen: the message stays longer, and comes back if newer ones pushed it out.
      said.textContent = 'Not saved: ' + error.message;
      toast.classList.add('is-error');
      if (!toast.isConnected) toastRegion.append(toast);
      setTimeout(() => toast.remove(), 10000);
    }
    saving -= 1;
  };
  entry.drop = () => {
    if (!waiting.delete(entry)) return false;
    clearTimeout(entry.timer);
    revert();
    toast.remove();
    return true;
  };
  entry.reword = () => { said.textContent = words(); };
  undo.addEventListener('click', () => { if (entry.drop()) announce('Undone: ' + words()); });
  entry.timer = setTimeout(entry.finish, UNDO_MS);
  waiting.add(entry);
  return entry;
}
function announce(text, failed = false) {
  const note = showToast(el('span', { text }));
  note.classList.toggle('is-error', failed);
  setTimeout(() => note.remove(), failed ? 10000 : 2500);
}
// Closing the page, or leaving it on a phone, saves at once what still waits for its undo, and the browser finishes those
// requests (QA 23 Dec 2026, B10). Closing also asks first, while anything waits, is being saved or is being typed.
function saveAll() {
  sendAtOnce = Infinity;
  for (const entry of [...waiting]) entry.finish();
}
addEventListener('pagehide', saveAll);
let mailing = 0; // when an email link was pressed: it opens the mail program and the page stays, so that asks nothing
addEventListener('click', (event) => { if (event.target.closest?.('a[href^="mailto:"]')) mailing = Date.now(); }, true);
addEventListener('beforeunload', (event) => { if ((waiting.size || saving || pipeline?.typing()) && Date.now() - mailing > 300) event.preventDefault(); });

// ---------- Applications: one object each, one request at a time ----------
// Every list holds the same object for an application, so a change shows in all of them. row.saved is what the server
// has, row.changes what somebody changed since (it waits for its undo, or is on its way). The screen shows both together.
const rowsById = new Map();
const dueRows = new Set(); // rows with a change to send
let sendAtOnce = 6;
let sending = 0;
const savedPart = ({ status, notes, followUpOn }) => ({ status, notes: notes || '', followUpOn: followUpOn || '' });
const blend = (row) => Object.assign(row, row.saved, ...row.changes.map((change) => change.values));
function adopt(fresh) {
  const row = rowsById.get(fresh.id) || { changes: [] };
  rowsById.set(fresh.id, row);
  // An answer from before our own save, or while a change is on its way, must not put the old value back on screen.
  if (row.changes.length || (row.updatedAt && fresh.updatedAt < row.updatedAt)) return row;
  return blend(Object.assign(row, fresh, { saved: savedPart(fresh) }));
}
// The server refuses a save that does not know the one before it (previousUpdatedAt), so an application never has two
// requests at once: all that is due for it goes in one.
function sendDue() {
  for (const row of [...dueRows]) {
    if (sending >= sendAtOnce) return;
    if (row.sending) continue;
    dueRows.delete(row);
    sendRow(row);
  }
}
async function sendRow(row) {
  const changes = row.changes.filter((change) => change.due);
  if (!changes.length) return;
  row.sending = true;
  sending += 1;
  let failure = null;
  try {
    const { application } = await api('/api/staff/applications/' + encodeURIComponent(row.id), { method: 'PATCH', keepalive: true,
      data: { status: row.saved.status, ...Object.assign({}, ...changes.map((change) => change.values)), previousUpdatedAt: row.updatedAt } });
    row.saved = savedPart(application);
    row.updatedAt = application.updatedAt;
  } catch (error) { failure = error; }
  row.sending = false;
  sending -= 1;
  row.changes = row.changes.filter((change) => !changes.includes(change));
  blend(row);
  for (const change of changes) change.settle(row, failure);
  if (row.changes.some((change) => change.due)) dueRows.add(row);
  sendDue();
}
// Changes one or more applications: values is { status?, notes?, followUpOn? }. message: the toast's text, or a function of
// how many change. Undo takes back this change only; another change of the same application stays.
function changeRows(rows, values, message) {
  // A new status takes the place of one that still waits for its undo. Going through the list with the arrow keys would
  // otherwise save an interview and an offer on the way to Unsuccessful, and the customer sees those (QA 23 Dec 2026).
  if ('status' in values) for (const row of rows) for (const older of [...row.changes]) if (!older.due && 'status' in older.values) older.without(row);
  const changed = rows.filter((row) => Object.entries(values).some(([key, value]) => row[key] !== value));
  if (!changed.length) { pipeline?.repaint(rows); return announce('Nothing to change'); }
  const failed = [];
  let [left, done] = [new Set(), null]; // on their way to the server
  const change = { values, due: false,
    settle(row, error) {
      left.delete(row);
      if (error) failed.push(error);
      if ('notes' in values) row.unsaved = error ? values.notes : null; // the note box offers it again
      if (!left.size) done();
    },
    without(row) {
      if (changed.length === 1) return entry.drop();
      changed.splice(changed.indexOf(row), 1);
      row.changes = row.changes.filter((item) => item !== change);
      blend(row);
      entry.reword();
    } };
  const entry = withUndo(() => (typeof message === 'function' ? message(changed.length) : message), {
    apply: () => { for (const row of changed) { row.changes.push(change); blend(row); } pipeline?.repaint(changed); },
    revert: () => { for (const row of changed) { row.changes = row.changes.filter((item) => item !== change); blend(row); } pipeline?.repaint(changed); },
    save: async () => {
      change.due = true;
      left = new Set(changed);
      for (const row of changed) dueRows.add(row);
      queueMicrotask(sendDue); // after this turn, so changes that fall due together share one request
      await new Promise((resolve) => { done = resolve; });
      if (!failed.length) return;
      // Show what changed meanwhile, say a teammate's edit. That is the refresh the server's sentence asks for.
      setTimeout(() => show(openView(), { again: true }), 0);
      const why = failed[0].message.replace('Refresh and try again.', 'The list shows what it is now.');
      throw new Error((changed.length === 1 ? why : failed.length + ' of ' + changed.length + ' applications. ' + why) + ('notes' in values ? ' Open the note to find your text.' : ''));
    },
  });
}

// ---------- Loading: each tab asks for what it shows ----------
const [OVERVIEW, PROGRESS, FUNNEL, ENGINE, ACTIVITY, LEADS] = ['overview', 'progress', 'funnel', 'application-service', 'activity', 'leads'].map((name) => '/api/staff/' + name);
// The latest applications, or every application of the customer in the filter.
const listPath = () => OVERVIEW + (filters.customer ? '?customer=' + encodeURIComponent(filters.customer) : '');
const answers = new Map(); // address: { value, rows, at, version, error }
const asking = new Map();
const known = (path) => answers.get(path)?.value || null;
const data = {
  get overview() { return known(OVERVIEW); }, get progress() { return known(PROGRESS); }, get funnel() { return known(FUNNEL); }, get engine() { return known(ENGINE); },
  get leads() { return known(LEADS)?.leads || []; },
};
// Asks one address. The first answer is shared with the other screens (firstLoad). When a refresh fails, the last answer stays.
function ask(path) {
  if (!asking.has(path)) {
    const before = answers.get(path);
    asking.set(path, (before ? api : firstLoad)(path).then((value) => {
      const text = JSON.stringify(value);
      answers.set(path, { value, text, rows: value.pipeline?.map(adopt), at: Date.now(), version: (before?.version || 0) + (text === before?.text ? 0 : 1) });
    }, (error) => { answers.set(path, { version: 0, ...before, at: Date.now(), error }); }).finally(() => asking.delete(path)));
  }
  return asking.get(path);
}
// What a tab shows, and after how many minutes it is asked again while the tab stays open (0: once is enough).
const NEEDS = {
  today: () => [[OVERVIEW, 1], [PROGRESS, 1], [FUNNEL, 5], [ENGINE, 5], ...(folds.has('activity') ? [[ACTIVITY, 1]] : [])],
  pipeline: () => [[listPath(), 1], [PROGRESS, 0]],
  engine: () => [[ENGINE, 1], [OVERVIEW, 5]],
};
const isOld = ([path, minutes]) => {
  const answer = answers.get(path);
  return !answer || (Date.now() - answer.at >= (answer.error ? 1 : minutes) * MINUTE && Boolean(minutes || answer.error));
};
const VIEWS = { today: root, pipeline: pipelineRoot, engine: engineRoot };
const viewOf = (name) => VIEWS[name]?.closest('.s-view');
const openView = () => Object.keys(VIEWS).find((name) => viewOf(name)?.classList.contains('is-active'));
// Draws a tab from what is known, asks for what is missing or old, and draws it again. again: ask now, whatever the age (Refresh).
async function show(name = openView(), { again = false } = {}) {
  if (!name) return;
  // The questions go out first, so what is drawn can say that they are on their way.
  const asks = NEEDS[name]().filter((need) => (again && need[1]) || isOld(need)).map(([path]) => ask(path));
  DRAW[name]();
  if (!asks.length) return;
  await Promise.all(asks);
  DRAW[name]();
}
// A refresh waits while a change is being made or saved, or something is open over the page.
const busy = () => waiting.size || saving || pipeline?.busy() || menuIsOpen() || sheetIsOpen() || document.querySelector('dialog[open]');
function lookAtTheClock() {
  const name = document.hidden ? '' : openView();
  if (!name) return;
  setStamp();
  if (!paused && !busy() && NEEDS[name]().some(isOld)) show(name);
}
// Draws a part of the page again without losing the place in it: the keyboard stays on the control it was on. A part that
// reads the same, from the same answers, is left alone. The answers count too: the note of a call, a name behind "+2" and a
// tip can change while the words on the page stay.
const drawnFrom = new WeakMap();
function redraw(box, ...content) {
  const fresh = el('div', {}, ...content);
  const from = JSON.stringify([...answers].map(([path, answer]) => [path, answer.version]));
  if (box.childElementCount && box.textContent === fresh.textContent && drawnFrom.get(box) === from) return;
  drawnFrom.set(box, from);
  const label = (node) => node.getAttribute('aria-label') || node.textContent;
  const active = box.contains(document.activeElement) && document.activeElement !== box ? document.activeElement : null;
  const [tag, name] = active ? [active.tagName, label(active)] : [];
  const index = active ? [...box.querySelectorAll(tag)].indexOf(active) : -1;
  hideTip();
  box.replaceChildren(...fresh.children);
  if (!active) return;
  const same = [...box.querySelectorAll(tag)];
  (same.find((node) => label(node) === name) || same[Math.min(index, same.length - 1)])?.focus({ preventScroll: true });
}

// ---------- Small menus ----------
// One floating box for every drop-down on these tabs. It belongs to the button that opened it: Escape, a press elsewhere or
// the Tab key past its end closes it, and the keyboard goes back to that button.
const menu = el('div', { class: 's-menu', id: 'cc-menu', role: 'group', tabindex: '-1', hidden: true });
let menuOwner = null;
const menuIsOpen = () => !menu.hidden;
function placeMenu() {
  if (menu.hidden || !menuOwner.isConnected) return;
  const [box, gap, edge] = [menuOwner.getBoundingClientRect(), 6, 8];
  const [above, below] = [box.top - gap - edge, innerHeight - box.bottom - gap - edge];
  const up = menu.scrollHeight > below && above > below;
  menu.style.setProperty('max-height', Math.max(120, up ? above : below) + 'px');
  menu.style.setProperty('left', Math.max(edge, Math.min(box.right, innerWidth - edge) - menu.offsetWidth) + 'px');
  menu.style.setProperty('top', (up ? Math.max(edge, box.top - gap - menu.offsetHeight) : box.bottom + gap) + 'px');
}
function openMenu(owner, label, ...content) {
  if (menuOwner === owner) return closeMenu();
  closeMenu(false);
  hideTip();
  menuOwner = owner;
  menu.setAttribute('aria-label', label);
  menu.replaceChildren(...content.flat().filter(Boolean));
  menu.hidden = false;
  owner.setAttribute('aria-expanded', 'true');
  owner.setAttribute('aria-controls', menu.id);
  placeMenu();
  (menu.querySelector('button, a, input') || menu).focus({ preventScroll: true });
}
function closeMenu(back = true) {
  if (menu.hidden) return;
  const owner = menuOwner;
  menuOwner = null;
  menu.hidden = true;
  owner.setAttribute('aria-expanded', 'false');
  if (back && owner.isConnected) owner.focus({ preventScroll: true });
}
const menuItem = (text, run, attrs = {}) => el('button', { class: 's-menu-item', type: 'button', text, onclick: () => { closeMenu(); run(); }, ...attrs });
const menuLink = (text, href, attrs = {}) => el('a', { class: 's-menu-item', href, text, onclick: () => closeMenu(), ...attrs });
const inNewTab = { target: '_blank', rel: 'noopener noreferrer' };
menu.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const items = [...menu.querySelectorAll('button, a, input')];
  items[(items.indexOf(document.activeElement) + step + items.length) % items.length]?.focus();
});
menu.addEventListener('focusout', (event) => { if (event.relatedTarget && !menu.contains(event.relatedTarget)) closeMenu(false); });
document.addEventListener('pointerdown', (event) => { if (menuOwner && !menu.contains(event.target) && !menuOwner.contains(event.target)) closeMenu(false); });
addEventListener('resize', placeMenu);
addEventListener('scroll', placeMenu, { passive: true, capture: true });

// A KPI tile: hover or focus explains the number; a click or Enter jumps to the list behind it.
function kpi(label, value, base, cls = '', opts = {}) {
  const tile = el('div', { class: 'd-kpi ' + cls, 'data-tip': opts.tip || null }, el('dt', { text: label }), el('dd', {}, el('span', { class: 'd-num', text: value }), base ? el('span', { class: 'd-base', text: base }) : null));
  if (opts.open) clickable(tile, opts.open, label + ': ' + value + '. ' + (opts.action || 'Show details'));
  else if (opts.tip) tile.tabIndex = 0;
  return tile;
}

// The sheets of Today: a list of people, a booking. What one of them holds, while it is the sheet on screen.
let ownSheet = null;
const showSheet = (options) => { ownSheet = openSheet(options); };
const closeOwnSheet = () => { if (ownSheet?.isConnected) closeSheet(); };

// ---------- Lists of lines ----------
// One line: a chip or a time, what it is, what can be done at once, and links. Pressing the line opens the place where the
// work is done. links: [text, what it runs or its address, how many] about one thing (about); a narrow list has them in a
// menu, and so do the ones after the third. A long name ends in dots: the words of the line keep their room.
function line({ lead, text, sub, tip, run, actions, about, links = [] }) {
  const full = ([name, , many]) => name + (many ? ' (' + many + ')' : '');
  const open = (event) => openMenu(event.currentTarget, 'More: ' + about, el('p', { class: 's-menu-head', text: about }),
    links.map((link) => (typeof link[1] === 'string' ? menuLink(full(link), link[1], inNewTab) : menuItem(full(link), link[1]))));
  return el('li', {}, lead || null,
    el('div', { class: 's-line' }, el('button', { class: 'd-action-link', type: 'button', text, 'data-tip': tip, onclick: once(run) }), sub ? el('span', { class: 'd-sub', text: sub }) : null),
    actions || links.length ? el('div', { class: 's-line-side' }, actions || null,
      links.slice(0, 3).map((link) => {
        const [name, go, many] = link;
        return typeof go === 'string' ? el('a', { class: 'd-link', href: go, ...inNewTab, 'aria-label': name + ', ' + about + ' (opens in a new tab)', text: name })
          : el('button', { class: 'd-linkish', type: 'button', 'aria-label': full(link) + ', ' + about, 'data-tip': name.length > 18 ? name : null, onclick: go }, el('span', { class: 's-name', text: name }), many ? ' (' + many + ')' : null);
      }),
      links.length > 3 ? el('button', { class: 'd-linkish', type: 'button', 'aria-expanded': 'false', 'aria-label': links.length - 3 + ' more: ' + about, text: '+' + (links.length - 3), onclick: open }) : null,
      links.length ? el('button', { class: 's-dots', type: 'button', 'aria-expanded': 'false', 'aria-label': 'More: ' + about, onclick: open }, el('span', { 'aria-hidden': 'true', text: '•••' })) : null) : null);
}
// The two places people look for next to a customer's name.
const customerLinks = (person, leave = () => {}) => [
  ['Jobs applied', () => { leave(); openCustomer({ id: person.id, email: person.email, tab: 'jobs' }); }],
  canAudit && person.id ? ['Dashboard', customerDashboard(person.id)] : null].filter(Boolean);

// A list shows its first lines and "Show all N". One line over the limit shows in full: hiding a single one saves no space.
// folds: the lists and parts somebody opened. They stay open when the tab is drawn again.
const folds = new Set();
function lines(items, { name, limit = Infinity, lead = '' } = {}) {
  const list = el('ul', { class: 's-lines' + (lead && ' has-lead is-' + lead) }, items);
  if (items.length <= limit + 1) return [list];
  const more = el('button', { class: 'button secondary compact d-fold-more', type: 'button', onclick: () => {
    folds.has(name) ? folds.delete(name) : folds.add(name);
    paint();
    if (folds.has(name)) items[limit].querySelector('button').focus({ preventScroll: true });
  } });
  const paint = () => {
    const open = folds.has(name);
    items.forEach((item, index) => { item.hidden = index >= limit && !open; });
    more.textContent = open ? 'Show fewer' : 'Show all ' + items.length;
    more.setAttribute('aria-expanded', String(open));
  };
  paint();
  return [list, more];
}

// ---------- Today ----------
const refresh = () => show(openView(), { again: true });
let today = null; // the parts of the tab that are drawn again
function setStamp() {
  const answer = answers.get(OVERVIEW);
  if (!today || !answer?.value) return;
  const minutes = Math.floor((Date.now() - answer.at) / MINUTE);
  const text = asking.has(OVERVIEW) ? 'Refreshing…' : answer.error?.status === 401 ? 'Not refreshed. Reload the page to log in again'
    : (paused ? 'Paused · ' : '') + (answer.error ? 'Not refreshed' + (paused ? '' : '. Trying again in a minute') : minutes < 1 ? 'Updated just now' : 'Updated ' + minutes + ' min ago');
  if (today.stamp.textContent !== text) today.stamp.textContent = text;
}
function togglePause() {
  paused = !paused;
  localStorage.setItem('gh-cc-paused', paused ? '1' : '0');
  setStamp();
  announce(paused ? 'Auto-refresh paused' : 'Auto-refresh every minute');
}
function skeleton(box) {
  if (box.childElementCount) return;
  box.setAttribute('aria-busy', 'true');
  box.replaceChildren(...[1, 2].map(() => el('div', { class: 'd-card' }, el('span', { class: 'd-skel is-block' }))));
}
// Nothing to show yet: a quiet placeholder while the first answer is on its way, or what went wrong and a way to try again.
function drawWithout(box, path) {
  const { error } = answers.get(path) || {};
  if (!error || asking.has(path)) return skeleton(box);
  box.removeAttribute('aria-busy');
  box.replaceChildren(el('div', { class: 'd-error', role: 'alert' }, el('span', { text: error.message }), el('button', { class: 'button secondary', type: 'button', text: 'Try again', onclick: () => { box.replaceChildren(); refresh(); } })));
}
// A part that did not load, with a button to ask again. The button says so while that is being done.
const failure = (text, path) => el('div', { class: 'd-error' }, el('span', { text }), el('button', { class: 'button secondary compact', type: 'button', text: asking.has(path) ? 'Trying…' : 'Try again', onclick: refresh }));
const DRAW = { today: drawToday, pipeline: drawPipeline, engine: drawEngine };
function drawEngine() {
  if (!engineRoot) return;
  if (!data.engine && !data.overview) return drawWithout(engineRoot, ENGINE);
  engineRoot.removeAttribute('aria-busy');
  redraw(engineRoot, engineCard(data.engine), data.overview ? weeklyCard(data.overview) : null);
}

// The tab from top to bottom: what to do first, the numbers, who is behind and the next calls, and the activity log, folded.
function todayParts() {
  const more = el('button', { class: 'button secondary compact s-caret', id: 'cc-today-more', type: 'button', 'aria-expanded': 'false', text: 'More', onclick: () => openMenu(more, 'More for Today',
    menuItem(paused ? 'Resume auto-refresh' : 'Pause auto-refresh', togglePause), menuItem('Founder report', () => goTo('operations-reporting')), onTouch() ? null : menuItem('Keyboard shortcuts', openHelp)) });
  const log = el('div');
  const feed = el('details', { class: 'd-card s-fold', id: 'cc-feed' }, el('summary', {}, el('h2', { text: 'Recent activity' })), log);
  feed.addEventListener('toggle', () => {
    if (feed.open === folds.has('activity')) return;
    feed.open ? folds.add('activity') : folds.delete('activity');
    show('today');
  });
  const parts = { day: el('span', { class: 'd-sub' }), stamp: el('span', { class: 'd-sub', id: 'cc-stamp' }), first: el('div'),
    tiles: el('dl', { class: 's-band', 'aria-label': 'The numbers' }), cards: el('div', { class: 'f-row' }), log };
  root.replaceChildren(el('div', { class: 'd-card-head f-cc-head' }, el('h2', { id: 'cc-title', class: 'f-tools-title' }, 'Today ', parts.day),
    el('div', { class: 'd-actions' }, parts.stamp, el('button', { class: 'button secondary compact', id: 'cc-refresh', type: 'button', text: 'Refresh', 'data-tip': onTouch() ? null : 'Refresh (r)', onclick: refresh }), more)),
  parts.first, parts.tiles, parts.cards, ...(canAudit ? [feed] : []));
  return parts;
}
function drawToday() {
  if (!root) return;
  const { overview, progress } = data;
  if (!overview) { today = null; return drawWithout(root, OVERVIEW); }
  root.removeAttribute('aria-busy');
  today ||= todayParts();
  today.day.textContent = new Date(overview.today + 'T12:00:00Z').toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  redraw(today.first, firstCard());
  redraw(today.tiles, ...tiles(overview.totals));
  redraw(today.cards, behindCard(progress), callsCard(overview));
  redraw(today.log, ...recentActivity());
  setStamp();
}

// The numbers, in one row. Each tile opens the list behind it.
const tiles = (t) => [
  kpi('Applications', t.applicationsWeek, 'this week, ' + t.applicationsToday + ' today', '', { tip: 'Applications sent: ' + t.applicationsToday + ' today, ' + t.applicationsWeek + ' this week (since Monday), ' + t.applicationsMonth
    + ' in the last 30 days. Opens the Pipeline.', open: () => setFilters({}, true), action: 'Open the Pipeline' }),
  kpi('Reply rate', t.replyRate == null ? '–' : t.replyRate + '%', 'last 30 days', '', { tip: (t.replyRate == null ? 'No applications were sent in the last 30 days.' : t.replies + ' of the ' + plural(t.applicationsMonth, 'application')
    + ' sent in the last 30 days got a reply from the employer.') + ' Opens the applications that wait for one.', open: () => setFilters({ status: 'submitted' }, true), action: 'Open the applications that wait for a reply' }),
  kpi('Interviews', t.interviews, 'last 30 days', '', { tip: plural(t.interviews, 'application') + ' reached an interview in the last 30 days. Opens the applications that are at Interview now.', open: () => setFilters({ status: 'interview' }, true),
    action: 'Open the applications at Interview' }),
  kpi('Offers', t.offers || 0, 'last 30 days', '', { tip: plural(t.offers || 0, 'offer') + ' in the last 30 days. Opens the applications that are at Offer now.', open: () => setFilters({ status: 'offer' }, true), action: 'Open the applications at Offer' }),
  kpi('Active customers', t.activeCustomers, 'last 30 days', '', { tip: 'Customers with a new role in the last 30 days. Opens the list.', open: (event) => customersSheet(event.currentTarget), action: 'Open the list' }),
  kpi('New leads', t.newLeads, 'last 7 days', '', { tip: 'People who sent a form in the last 7 days. Opens the leads board for those days.', open: () => leadsFrom('7d'), action: 'Open the leads board' }),
];

// The customers behind the number on the tile: those with a new role in the last 30 days (QA 23 Dec 2026, A14).
async function customersSheet(opener) {
  if (!data.progress) await ask(PROGRESS);
  if (openView() !== 'today') return; // somebody went on to another tab before the answer was here
  const rows = (data.progress?.customers || []).filter((row) => row.active).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const all = data.overview.totals.activeCustomers;
  // With over 200 accounts the server leaves some out: then the list says how many of them it holds.
  showSheet({ opener, kicker: (rows.length < all ? rows.length + ' of ' : '') + plural(all, 'customer') + ' with a new role in the last 30 days', title: 'Active customers', body: rows.length ? lines(rows.map((row) => line({
    text: nameOf(row), about: nameOf(row), sub: (row.weeklyGoal ? row.appliedThisWeek + ' of ' + row.weeklyGoal : row.appliedThisWeek) + ' sent this week',
    run: () => { closeSheet(); openCustomer({ id: row.id, email: row.email }); }, links: customerLinks(row, closeSheet),
    actions: !row.onPlan ? null : row.behind.length ? chip('behind', { behind: ['Behind', 'warn'] }) : chip('fine', { fine: ['On plan', 'good'] }) })))
    : quiet(data.progress ? 'No customer has a new role yet.' : 'The list did not load. Close this and press Refresh.') });
}

// ----- What to do first -----
// The Apply queue at the roles the team has to decide: the only screen where a role is decided (QA 23 Dec 2026, A6).
function openQueue() {
  window.dispatchEvent(new CustomEvent('gh:apply-queue', { detail: { state: 'ready-to-decide' } }));
  location.hash = '#apply-queue';
}
// Who an email belongs to. The server names customers by email in its list of actions.
function personOf(email) {
  const row = data.progress?.customers.find((item) => item.email === email);
  if (row) return row;
  const job = answers.get(OVERVIEW)?.rows?.find((item) => item.email === email);
  return job ? customerOf(job) : { email };
}
const callName = (item) => (item.kind === 'session' ? '1-on-1 session' : 'Intro call');
const isOver = (item) => Date.parse(item.startsAt) + (item.durationMin || 30) * MINUTE <= Date.now();
const nextCalls = (overview) => overview.bookings.filter((item) => item.status === 'booked' && !isOver(item)).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

// Did they come? Saved here, with undo. A no-show then comes back as a person to offer a new time.
const answered = new Set(); // calls whose outcome was just chosen
function setOutcome(call, status, words) {
  withUndo(nameOf(call) + ': ' + words, {
    apply: () => { answered.add(call.id); drawToday(); },
    revert: () => { answered.delete(call.id); drawToday(); },
    save: async () => {
      await api('/api/staff/intro-calls/' + encodeURIComponent(call.id), { method: 'PATCH', keepalive: true, data: { status } });
      ask(FUNNEL).then(drawToday);
    },
  });
}

// Everything that waits for somebody, the most urgent first. Applications, leads and calls come from the lists on this
// page; what the server words itself (work in progress, a service that ends) is read from its list of actions.
function toDo() {
  const { overview, progress, funnel, engine } = data;
  const items = [];
  const add = (kind, tone, text, run, more = {}) => items.push(line({ lead: chip(kind, { [kind]: [kind, tone] }), text, run, ...more }));
  const forCustomer = (email, tab) => { const person = personOf(email); return [nameOf(person), () => openCustomer({ id: person.id, email, tab }), { about: nameOf(person), links: customerLinks(person) }]; };

  for (const item of nextCalls(overview)) {
    const minutes = Math.round((Date.parse(item.startsAt) - Date.now()) / MINUTE);
    if (minutes <= 60) add('Call', 'warn', callName(item) + ' with ' + nameOf(item) + ' at ' + clock(item.startsAt), () => bookingSheet(item), { sub: minutes > 0 ? 'Starts in ' + plural(minutes, 'minute') : 'On now', tip: 'Opens the booking: their phone number and their note' });
  }
  if (engine?.health.issues.length) add('Engine', 'bad', 'The engine needs attention', () => goTo('engine'), { sub: engine.health.issues.join(' '), tip: 'Opens the Engine tab' });

  const waits = (progress?.customers || []).filter((row) => row.pendingReview).sort((a, b) => b.pendingReview - a.pendingReview);
  const roles = waits.reduce((sum, row) => sum + row.pendingReview, 0);
  if (roles) add('Approval', 'warn', plural(roles, 'role') + (roles === 1 ? ' waits' : ' wait') + ' for the team to decide', openQueue, { tip: 'Opens the Apply queue at Ready to decide. The team decides, and a named person checks each application',
    about: 'Jobs applied', links: waits.map((row) => [nameOf(row), customerLinks(row)[0][1], row.pendingReview]) });

  // Follow-ups that are due, by customer. The list on this page holds the latest applications; the server also names the
  // ones on older applications, which show when the customer is chosen.
  const latest = answers.get(OVERVIEW).rows;
  const due = latest.filter(isDue);
  const listed = new Set(latest.map((row) => 'Follow up ' + row.role + ' at ' + row.company + ' for ' + row.email));
  const older = (progress?.actions || []).filter((text) => /^Follow up /.test(text) && !listed.has(text)).map((text) => text.split(' ').at(-1));
  const byCustomer = new Map();
  for (const email of [...due.map((row) => row.email), ...older]) byCustomer.set(email, (byCustomer.get(email) || 0) + 1);
  if (byCustomer.size) {
    const dueOf = (email) => () => setFilters({ due: '1', customer: personOf(email).id || '' }, true);
    const first = due.map((row) => row.followUpOn).sort()[0];
    add('Follow-up', 'warn', plural(due.length + older.length, 'follow-up') + (due.length + older.length === 1 ? ' is' : ' are') + ' due', due.length ? () => setFilters({ due: '1' }, true) : dueOf(older[0]), {
      sub: [first < isoDay() ? 'The oldest was due ' + shortDay(first) : '', older.length ? older.length + ' on older applications: choose the customer' : ''].filter(Boolean).join('. '),
      tip: 'Opens the Pipeline at the follow-ups that are due', about: 'Follow-ups due', links: [...byCustomer].sort((a, b) => b[1] - a[1]).map(([email, count]) => [nameOf(personOf(email)), dueOf(email), count]) });
  }

  const leads = Number((progress?.actions || []).map((text) => text.match(/^Contact (\d+) new lead/)?.[1]).find(Boolean) || 0);
  const people = (reason) => (funnel?.followUps || []).filter((item) => reason.test(item.reason));
  if (leads) {
    const unfinished = people(/^Booking/);
    add('Lead', 'info', 'Contact ' + plural(leads, 'new lead'), () => leadsFrom('all'), { sub: unfinished.length ? 'Did not finish booking a call: ' + someNames(unfinished) : '', tip: 'Opens the leads board' });
  }

  for (const call of funnel?.callsAwaitingOutcome || []) {
    // A call that is still going on has no outcome yet.
    if (answered.has(call.id) || !isOver({ ...call, ...overview.bookings.find((item) => item.id === call.id) })) continue;
    const answer = (status, text) => el('button', { class: 'button secondary compact', type: 'button', text, 'aria-label': text + ', ' + nameOf(call), onclick: once(() => setOutcome(call, status, text.toLowerCase())) });
    add('Outcome', 'info', 'How did the ' + (call.kind === 'session' ? 'session' : 'call') + ' with ' + nameOf(call) + ' go?', () => openPerson(call.email), { sub: dayAndTime(call.startsAt), tip: 'Opens this person and their history',
      actions: [answer('done', 'Showed up'), answer('no_show', 'No-show')] });
  }

  const work = new Map(); // email: the services in progress
  const [ending, rest] = [[], []];
  for (const text of progress?.actions || []) {
    const [, service, email] = text.match(/^Finish (.+) for (\S+@\S+)$/) || [];
    const [, plan, owner, end] = text.match(/^(.+) for (\S+@\S+) ends (today|in \d+ days?)$/) || [];
    if (service) work.set(email, [...(work.get(email) || []), service]);
    else if (plan) ending.push({ days: Number(end.match(/\d+/)?.[0] || 0), plan, owner, end });
    else if (!/^(Follow up |Contact \d|Session with|Intro call with)/.test(text)) rest.push(text);
  }
  for (const { days, plan, owner, end } of ending.sort((a, b) => a.days - b.days)) {
    const [name, run, more] = forCustomer(owner, 'services');
    add('Renewal', days <= 2 ? 'warn' : 'info', plan + ' for ' + name + ' ends ' + end, run, { ...more, tip: 'Opens the customer at Services, where it is renewed' });
  }

  // Several people for the same reason are one line, which opens their names.
  const groupOf = (kind, found, one, many, title, sub) => {
    if (found.length === 1) add(kind, 'info', one(nameOf(found[0])), () => openPerson(found[0].email), { sub: sub + ' ' + shortDay(found[0].since), tip: 'Opens this person, with their history and email templates' });
    else if (found.length) add(kind, 'info', many(found.length), (event) => peopleSheet(title, found, sub, event.currentTarget), { sub: someNames(found), tip: 'Opens the list' });
  };
  groupOf('No-show', people(/^No-show/), (name) => 'Offer ' + name + ' a new time', (count) => 'Offer ' + count + ' people a new time', 'Missed their call', 'Missed the call on');
  groupOf('Quote', people(/^Quote/), (name) => 'Follow up the quote for ' + name, (count) => 'Follow up ' + count + ' quotes', 'Quotes with no answer', 'Sent');

  for (const [email, services] of work) {
    const [name, run, more] = forCustomer(email, 'services');
    add('Delivery', 'muted', 'Finish ' + new Intl.ListFormat('en-IE').format(services) + ' for ' + name, run, { ...more, tip: 'Opens the customer at Services' });
  }
  for (const text of rest) add('To do', 'muted', text, () => goTo('customers'));
  return items;
}
function peopleSheet(title, people, sub, opener) {
  showSheet({ opener, kicker: plural(people.length, 'person', 'people'), title, body: lines(people.map((person) => line({ text: nameOf(person), sub: sub + ' ' + shortDay(person.since), run: () => { closeSheet(); openPerson(person.email); } }))) });
}
function firstCard() {
  const items = toDo();
  // The list is made from these too. It is whole when all are here: before that it says that it is loading, or what is missing.
  const rest = [PROGRESS, FUNNEL, ENGINE].filter((path) => !known(path));
  const missing = rest.filter((path) => answers.get(path)?.error);
  const loading = rest.length > missing.length;
  const count = loading ? 'Loading…' : missing.length ? '' : items.length + ' open';
  return card('actions-title', 'What to do first', items.length && count ? el('span', { class: 'd-sub', text: count }) : null,
    items.length ? lines(items, { name: 'first', limit: 6, lead: 'chip' }) : loading ? quiet('Loading…') : missing.length ? null : quiet('Nothing is waiting.'),
    missing.length ? failure('Part of this list did not load.', missing[0]) : null);
}

// ----- Who is behind, and the next calls -----
function behindCard(progress) {
  if (!progress) return card('behind-title', 'Behind on their plan', null, quiet(answers.get(PROGRESS)?.error ? 'This list did not load. Press Refresh to try again.' : 'Loading…'));
  const gap = (row) => Math.max(0, (row.weeklyGoal || 0) - row.appliedThisWeek);
  const rows = progress.customers.filter((row) => row.onPlan && row.behind.length).sort((a, b) => gap(b) - gap(a) || b.pendingReview - a.pendingReview);
  return card('behind-title', 'Behind on their plan', progress.onPlan ? el('span', { class: 'd-sub', text: progress.behind + ' of ' + progress.onPlan + (progress.onPlan === 1 ? ' customer' : ' customers') }) : null,
    rows.length ? lines(rows.map((row) => line({ text: nameOf(row), sub: row.behind.join(' · '), tip: 'Opens the customer', about: nameOf(row), links: customerLinks(row), run: () => openCustomer({ id: row.id, email: row.email }) })), { name: 'behind', limit: 4 })
      : quiet(progress.onPlan ? 'Everyone is on plan.' : 'No customer has a service yet.'));
}

function callsCard(overview) {
  const calls = nextCalls(overview);
  return card('bookings-title', 'Calls, next 7 days', calls.length ? el('span', { class: 'd-sub', text: calls.length + ' booked' }) : null, calls.length
    ? lines(calls.map((item) => line({ lead: el('time', { class: 's-when', datetime: item.startsAt, text: dayAndTime(item.startsAt) }), text: nameOf(item) || 'A contact', sub: callName(item), tip: 'Opens the booking', run: () => bookingSheet(item) })), { name: 'calls', limit: 4, lead: 'time' })
    : quiet('No calls are booked.'));
}

// Everything the person gave when booking. Answers they left empty are not shown.
function bookingSheet(item) {
  const customer = data.progress?.customers.find((row) => row.email === item.email);
  const facts = [['When', dayAndTime(item.startsAt) + ' Irish time'], ['Length', (item.durationMin || 30) + ' minutes'], ['Email', item.email], ['Phone', item.phone],
    item.kind === 'session' ? null : ['Fit check', item.leadScore == null ? 'None on file' : 'Score ' + item.leadScore + ' of 100' + (item.leadRole ? ' · ' + item.leadRole : '')],
    ['Note', item.note], ['Booked', item.createdAt ? dayAndTime(item.createdAt) : '']].filter((fact) => fact && fact[1]);
  const go = (text, run) => el('button', { class: 'button secondary compact', type: 'button', text, onclick: () => { closeSheet(); run(); } });
  showSheet({ kicker: callName(item), title: nameOf(item) || 'Booking', body: [
    el('ul', { class: 'd-health s-booking' }, facts.map(([label, value]) => el('li', {}, el('span', { text: label }), el('b', { text: value })))),
    item.email ? el('div', { class: 'd-actions' }, el('a', { class: 'button secondary compact', href: 'mailto:' + item.email, text: 'Email' }), go('Person and history', () => openPerson(item.email)),
      customer ? go('Open the customer', () => openCustomer({ id: customer.id, email: customer.email })) : null) : null,
  ] });
}

// ----- Recent activity, folded -----
// Who an entry is about: the customer, else another person it names by email, else the person who did it. The id of a call or
// a task says nothing here; Team > Activity log has it.
const activityAbout = (item) => item.candidateEmail || (item.subjectId?.includes('@') ? item.subjectId : '') || item.actorEmail || '';
function recentActivity() {
  if (!folds.has('activity')) return [];
  const { value, error } = answers.get(ACTIVITY) || {};
  if (!value) return [quiet(error ? 'The activity log did not load. Press Refresh to try again.' : 'Loading…')];
  return [value.activity.length ? el('ul', { class: 's-feed' }, value.activity.slice(0, 8).map((item) => {
    const about = activityAbout(item);
    return el('li', {}, el('span', { text: item.action + (about ? ' · ' + about : '') }), el('time', { class: 'd-sub', datetime: item.occurredAt, text: ago(item.occurredAt) }));
  })) : quiet('Nothing recorded yet.'), el('button', { class: 'd-linkish', type: 'button', text: 'Open the activity log', onclick: () => goTo('staff-activity') })];
}

// ---------- Filters and saved views ----------
const savedViews = () => { try { return JSON.parse(localStorage.getItem('gh-cc-views')) || []; } catch { return []; } };
const saveViews = (views) => localStorage.setItem('gh-cc-views', JSON.stringify(views));
const filtered = () => Object.values(filters).some(Boolean);
// go: also open the Pipeline. That comes first, so the address of the tab that is left stays as it was.
function setFilters(next, go = false) {
  if (go) goTo('pipeline');
  Object.assign(filters, { status: '', customer: '', q: '', due: '' }, next);
  writeFilters();
  pipeline?.fresh();
  if (openView() === 'pipeline') show('pipeline');
}
// Back and Forward: the filters are the ones in the address, and what is open over the page goes with the tab it was opened
// on. A booking stayed on the screen, over another tab (QA 23 Dec 2026).
addEventListener('popstate', () => {
  closeMenu(false);
  closeOwnSheet();
  for (const box of [palette, help]) if (box.open) box.close();
  Object.assign(filters, readFilters());
  if (openView() === 'pipeline') show('pipeline');
});

// ---------- Pipeline ----------
let pipeline = null;
const isDue = (row) => Boolean(row.followUpOn) && row.followUpOn <= dublinDay() && ['submitted', 'interview'].includes(row.status);
const firstRows = () => (matchMedia('(max-width: 760px)').matches ? 10 : 50); // before "Show all"
const cvPath = (row) => '/api/staff/candidates/' + encodeURIComponent(row.candidateId) + '/cv/' + encodeURIComponent(row.cvVersionId);
const customerOf = (row) => ({ id: row.candidateId, name: row.name, email: row.email });
const openRow = (row) => openCustomer({ id: row.candidateId, email: row.email, tab: 'jobs', job: row.id }); // their jobs applied for, at this one

// The email and WhatsApp text about one application, ready to edit. Without a saved name it greets nobody by their address.
function hello(row) {
  const first = realName(row.name).split(/\s+/)[0];
  return 'Hi' + (first ? ' ' + first : '') + ', a quick update from the GradHarbour team about your ' + row.role + ' application at ' + row.company + '.';
}
const mailTo = (row) => 'mailto:' + row.email + '?subject=' + encodeURIComponent(row.role + ' at ' + row.company) + '&body=' + encodeURIComponent(hello(row));

// How many are listed, and out of how many: with many customers the list holds the latest ones, not all (QA 23 Dec 2026, A3).
function countText(shown, listed, total) {
  const number = (value) => value.toLocaleString('en-IE');
  if (filters.due && !filters.status && !filters.q) return plural(shown, 'follow-up') + ' due';
  if (listed >= total) return shown === listed ? plural(total, 'application') : number(shown) + ' of ' + plural(total, 'application');
  return shown === listed ? 'The latest ' + number(listed) + ' of ' + plural(total, 'application')
    : number(shown) + ' of the latest ' + number(listed) + ' applications (' + number(total) + ' in all)';
}

function pipelineCard() {
  let layout = 'table';
  let limit = 0; // rows on screen; 0 means the first ones only
  let cursor = ''; // the application the keys work on
  let cursorAt = 0;
  let note = null; // the note being typed: { id, input }
  let statusByKey = ''; // the application whose list of statuses the s key opened
  let names = '';
  let painting = false;
  const selected = new Set();
  const lanesOpen = new Set();
  const refreshers = new Map(); // application id: puts its current values in its row
  const option = (value, text) => el('option', { value, text });
  const statusOptions = () => Object.entries(STATUS).map(([key, [label]]) => option(key, label));
  const setStatus = (rows, key) => changeRows(rows, { status: key }, (count) => (rows.length === 1 ? rows[0].role + ' → ' + STATUS[key][0] : STATUS[key][0] + ' set on ' + plural(count, 'application')));
  const followedUp = (rows) => changeRows(rows, { followUpOn: isoDay(7) }, (count) => 'Followed up: ' + (rows.length === 1 ? rows[0].role : plural(count, 'application')) + ', next check ' + shortDay(isoDay(7)));
  const snooze = (rows) => changeRows(rows, { followUpOn: isoDay(1) }, (count) => 'Snoozed to tomorrow: ' + (rows.length === 1 ? rows[0].role : plural(count, 'application')));

  // ----- The controls over the list -----
  const count = el('p', { class: 'd-sub', id: 'cc-count', role: 'status' });
  const layouts = el('div', { class: 'crm-seg', role: 'group', 'aria-label': 'Pipeline layout' }, ['table', 'board'].map((name) =>
    el('button', { type: 'button', text: name === 'board' ? 'Board' : 'Table', 'data-layout': name, onclick: () => { layout = name; paint(); } })));
  const search = el('input', { type: 'search', id: 'cc-search', maxlength: '120', autocomplete: 'off', 'aria-keyshortcuts': '/' });
  const status = el('select', { id: 'cc-status' }, option('', 'All statuses'), statusOptions());
  const customer = el('select', { id: 'cc-customer' });
  const dueOnly = el('button', { class: 's-filter', type: 'button', hidden: true, 'aria-label': 'Follow-ups due: remove this filter', text: 'Follow-ups due', onclick: () => { setFilters({ ...filters, due: '' }); more.focus(); } });
  const more = el('button', { class: 'button secondary compact s-caret', id: 'cc-more', type: 'button', 'aria-expanded': 'false', text: 'More', onclick: () => openMore() });
  const onFilter = () => setFilters({ ...filters, status: status.value, customer: customer.value, q: search.value.trim() });
  for (const control of [status, customer]) control.addEventListener('change', onFilter);
  search.addEventListener('input', onFilter);
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' && event.key !== 'Enter') return;
    event.preventDefault();
    if (layout === 'board') return search.blur();
    if (!current()) return move(0);
    focusOn(cursor);
  });
  function fillCustomers() {
    const people = new Map((data.progress?.customers || []).filter((row) => row.appliedTotal).map((row) => [row.id, nameOf(row)]));
    for (const row of [...(answers.get(OVERVIEW)?.rows || []), ...list().rows]) if (!people.has(row.candidateId)) people.set(row.candidateId, nameOf(row));
    if (filters.customer && !people.has(filters.customer)) people.set(filters.customer, nameOf(data.progress?.customers.find((row) => row.id === filters.customer) || {}) || 'This customer');
    const sorted = [...people].sort((a, b) => a[1].localeCompare(b[1]));
    if (names === JSON.stringify(sorted)) return;
    names = JSON.stringify(sorted);
    customer.replaceChildren(option('', 'All customers'), ...sorted.map(([id, label]) => option(id, label)));
  }
  // What is needed now and then: the follow-ups due, saved views, and the list as a file.
  function openMore() {
    const saved = savedViews();
    const name = el('input', { type: 'text', id: 'cc-view-name', maxlength: '40', required: true, autocomplete: 'off' });
    const keep = el('form', { class: 's-menu-form' }, el('label', { for: 'cc-view-name', text: 'Save these filters as' }), name, el('button', { class: 'button secondary compact', type: 'submit', text: 'Save view' }));
    keep.addEventListener('submit', (event) => {
      event.preventDefault();
      const title = name.value.trim();
      if (!title) return;
      saveViews([...savedViews().filter((view) => view.name !== title), { name: title, filters: { ...filters } }]);
      closeMenu();
      announce('Saved view “' + title + '”');
    });
    openMenu(more, 'More filters and actions',
      menuItem(filters.due ? 'Show all, not only follow-ups due' : 'Follow-ups due', () => setFilters({ ...filters, due: filters.due ? '' : '1' })),
      filtered() ? menuItem('Clear every filter', () => setFilters({})) : null,
      menuItem('Export this list as CSV', exportCsv),
      saved.length ? el('p', { class: 's-menu-head', text: 'Saved views' }) : null,
      saved.map((view) => el('div', { class: 's-menu-row' }, menuItem(view.name, () => setFilters(view.filters)),
        el('button', { class: 'd-linkish', type: 'button', text: 'Delete', 'aria-label': 'Delete the view “' + view.name + '”', onclick: () => {
          closeMenu();
          const others = () => savedViews().filter((item) => item.name !== view.name);
          withUndo('Deleted view “' + view.name + '”', { apply: () => saveViews(others()), revert: () => saveViews(others().toSpliced(saved.indexOf(view), 0, view)), save: async () => {} });
        } }))),
      filtered() ? keep : el('p', { class: 's-menu-note', text: 'Choose a filter first to save it as a view.' }));
  }

  // ----- The list -----
  // One customer's full list takes a moment: until it is here, theirs from the latest ones (total: null).
  function list() {
    const [own, latest] = [answers.get(listPath()), answers.get(OVERVIEW)];
    if (own?.value) return { rows: own.rows, total: own.value.pipelineTotal, error: own.error };
    return { rows: (latest?.rows || []).filter((row) => row.candidateId === filters.customer), total: null, error: own?.error };
  }
  const shown = () => list().rows.filter((row) => (!filters.status || row.status === filters.status) && (!filters.due || isDue(row))
    && (!filters.q || plain([row.company, row.role, row.email, row.name, row.notes, row.cvFilename].join(' ')).includes(plain(filters.q))));
  const chosen = () => shown().filter((row) => selected.has(row.id));
  const current = () => (layout === 'table' && cursor ? shown().find((row) => row.id === cursor) : null) || null;

  const tbody = el('tbody');
  const all = el('input', { type: 'checkbox', 'aria-label': 'Select all shown applications' });
  all.addEventListener('change', () => { for (const id of refreshers.keys()) all.checked ? selected.add(id) : selected.delete(id); paintSelection(); });
  const table = el('div', { class: 'd-table-wrap', id: 'cc-pipeline-scroll' }, el('table', { class: 'd-table s-apps' },
    el('caption', { class: 'signup-trap', text: 'Applications, newest change first. Use j and k to move, x to select, s for the status, n for the note.' }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', class: 's-c-box' }, el('label', { class: 's-box' }, all)),
      ...[['who', 'Customer'], ['role', 'Role'], ['status', 'Status'], ['cv', 'CV'], ['follow', 'Follow-up'], ['note', 'Note to the customer']].map(([key, text]) => el('th', { scope: 'col', class: 's-c-' + key, text })),
      el('th', { scope: 'col', class: 's-c-more' }, el('span', { class: 'c-sr', text: 'More' })))),
    tbody));
  const board = el('div', { class: 'harbour-board s-board', role: 'region', 'aria-label': 'Applications by status', tabindex: '0' });
  const notice = el('div', { class: 's-notice', hidden: true });
  const showAll = el('button', { class: 'button secondary compact d-fold-more', type: 'button', hidden: true, onclick: () => { limit = showAll.getAttribute('aria-expanded') === 'true' ? 0 : Infinity; paint(); } });
  const older = el('p', { class: 'd-sub', hidden: true, text: 'Older applications are not in this list. Choose a customer to see all of theirs.' });

  // ----- Selected applications -----
  // One bar at the foot of the list, so the rows stay where they are when the first box is ticked. One menu says what can be
  // done with them.
  const bulkInfo = el('strong', { role: 'status' });
  const bulkAll = el('button', { class: 'd-linkish', type: 'button', text: 'Select all', onclick: () => { for (const id of refreshers.keys()) selected.add(id); paintSelection(); } });
  const bulk = el('div', { class: 'd-bulk', role: 'group', 'aria-label': 'Selected applications', hidden: true }, bulkInfo,
    el('button', { class: 'button primary compact s-caret', type: 'button', 'aria-expanded': 'false', text: 'Change', onclick: (event) => openMenu(event.currentTarget, 'Change the selected applications',
      Object.entries(STATUS).map(([key, [label]]) => menuItem('Set to ' + label, () => setStatus(chosen(), key))),
      menuItem('Followed up, next check in 7 days', () => followedUp(chosen())), menuItem('Snooze to tomorrow', () => snooze(chosen()))) }),
    bulkAll, el('button', { class: 'd-linkish', type: 'button', text: 'Clear', onclick: () => { selected.clear(); paintSelection(); (itemOf(cursor) || area.querySelector('[data-id]'))?.focus({ preventScroll: true }); } }));
  function paintSelection() {
    const ids = [...refreshers.keys()];
    for (const tr of tbody.querySelectorAll('tr[data-id]')) {
      const on = selected.has(tr.dataset.id);
      tr.classList.toggle('is-selected', on);
      tr.querySelector('[data-part="box"]').checked = on;
    }
    all.checked = ids.length > 0 && ids.every((id) => selected.has(id));
    const number = chosen().length;
    bulkInfo.textContent = number + ' selected';
    bulkAll.hidden = all.checked;
    bulk.hidden = layout === 'board' || !number;
  }

  // ----- One application -----
  // Everything about one application that is not needed at a glance.
  function openRowMenu(owner, row) {
    const chat = whatsappLink(row.phone);
    openMenu(owner, row.role + ' at ' + row.company,
      el('p', { class: 's-menu-head', text: row.role + ' · ' + nameOf(row) }),
      menuItem('Jobs applied', () => openRow(row)),
      canAudit ? menuLink('Dashboard', customerDashboard(row.candidateId), inNewTab) : null,
      menuItem('Followed up, next check in 7 days', () => followedUp([row])),
      menuItem('Snooze to tomorrow', () => snooze([row])),
      layout === 'table' ? menuItem(row.notes ? 'Edit the note to the customer' : 'Add a note to the customer', () => editNote(row)) : null,
      layout === 'board' ? Object.entries(STATUS).filter(([key]) => key !== row.status).map(([key, [label]]) => menuItem('Set to ' + label, () => setStatus([row], key))) : null,
      menuLink('Email', mailTo(row)),
      chat ? menuLink('WhatsApp', whatsappText(chat, hello(row)), inNewTab) : null,
      row.cvVersionId ? menuLink('Open the CV' + (Number.isFinite(row.atsScore) ? ' · ' + scoreText(row.atsScore, row.atsKind) : ''), cvPath(row), inNewTab) : null,
      row.url ? menuLink('Job advert', row.url, inNewTab) : null);
  }
  const moreButton = (row) => el('button', { class: 's-dots', type: 'button', 'data-part': 'more', 'aria-expanded': 'false', 'aria-label': 'More for ' + row.role + ' at ' + row.company, onclick: (event) => openRowMenu(event.currentTarget, row) },
    el('span', { 'aria-hidden': 'true', text: '•••' }));

  // The CV sent with the application: its score opens the file. The tip has the file's name, what the score means, the
  // keywords it misses and whether a cover letter went with it; it also shows on keyboard focus.
  function cvLink(row) {
    if (!row.cvVersionId) return el('span', { class: 'd-sub', tabindex: '0', 'data-tip': 'No tailored CV is recorded for this application', text: 'No CV' });
    const scored = Number.isFinite(row.atsScore);
    const text = scored ? scoreText(row.atsScore, row.atsKind) : 'CV';
    const tip = [row.cvFilename, scored ? ATS_KIND[row.atsKind]?.[1] : '', row.atsMissing?.length ? 'Missing: ' + row.atsMissing.join(', ') : '', 'Cover letter: ' + coverText(row.coverLetter).toLowerCase(), 'Opening it is logged'];
    return el('a', { class: 'd-chip', 'data-tone': scored ? atsTone(row.atsScore, row.atsKind) : 'muted', 'data-part': 'cv', href: cvPath(row), ...inNewTab, 'aria-label': text + ': open the CV', 'data-tip': tip.filter(Boolean).join(' · '), text });
  }

  function rowOf(row) {
    const job = row.role + ' at ' + row.company;
    const box = el('input', { type: 'checkbox', 'data-part': 'box', 'aria-label': 'Select ' + job, onchange: () => { box.checked ? selected.add(row.id) : selected.delete(row.id); paintSelection(); } });
    const stage = el('select', { class: 's-status', 'data-status': row.id, 'data-part': 'status', 'aria-label': 'Status of ' + job }, statusOptions());
    // Opened with the s key, the keyboard goes back to the row, so j and k go on from there. Escape does that too.
    stage.addEventListener('change', () => { setStatus([row], stage.value); if (statusByKey === row.id) focusOn(row.id); statusByKey = ''; });
    stage.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); focusOn(row.id); } });
    const [follow, noteCell] = [el('td', { class: 's-c-follow' }), el('td', { class: 's-c-note d-notes' })];
    const tr = el('tr', { tabindex: '-1', 'data-id': row.id },
      el('td', { class: 's-c-box' }, el('label', { class: 's-box' }, box)),
      el('td', { class: 's-c-who' }, el('button', { class: 'd-linkish', type: 'button', 'data-part': 'who', 'data-tip': row.email, text: nameOf(row), onclick: () => openRow(row) }), dashboardLink(customerOf(row), { 'data-part': 'dashboard' })),
      el('td', { class: 's-c-role' }, el('strong', { text: row.role }), el('span', { class: 'd-sub' }, row.company, row.submittedOn ? [' · ', el('span', { class: 's-nowrap', text: 'sent ' + shortDay(row.submittedOn) })] : null)),
      el('td', { class: 's-c-status' }, stage),
      el('td', { class: 's-c-cv' }, cvLink(row)),
      follow, noteCell,
      el('td', { class: 's-c-more' }, moreButton(row)));
    tr.addEventListener('click', (event) => { if (!event.target.closest('button,a,input,select,label')) setCursor(row.id); });
    refreshers.set(row.id, () => {
      stage.value = row.status;
      stage.dataset.tone = STATUS[row.status]?.[1] || 'muted';
      const due = isDue(row);
      follow.replaceChildren(el('span', { class: 'd-due' }, el('span', { class: 's-lbl', text: 'Follow-up ' }), row.followUpOn ? shortDay(row.followUpOn) : '–', due ? el('span', { class: 'd-chip', 'data-tone': 'warn', text: 'Due' }) : null));
      follow.classList.toggle('is-empty', !row.followUpOn);
      follow.classList.toggle('is-due', due);
      if (due) follow.append(el('span', { class: 's-twin' },
        el('button', { class: 'd-linkish', type: 'button', 'data-part': 'followed', text: 'Followed up', 'data-tip': withKey('Next check in 7 days', 'f'), onclick: once(() => followedUp([row])) }),
        el('button', { class: 'd-linkish', type: 'button', 'data-part': 'snooze', text: 'Snooze', 'data-tip': withKey('Ask again tomorrow', 'z'), onclick: once(() => snooze([row])) })));
      noteCell.classList.toggle('is-empty', !row.notes && note?.id !== row.id);
      if (note?.id === row.id) {
        if (!noteCell.contains(note.input)) noteCell.replaceChildren(note.input, el('span', { class: 'd-sub', id: 'cc-note-hint', text: (note.unsaved ? 'Not saved yet. Enter saves it for the customer' : 'The customer sees this. Enter saves') + (onTouch() ? '.' : ', Esc cancels.') }));
      } else noteCell.replaceChildren(el('button', { class: 'd-inline' + (row.notes ? '' : ' is-empty'), type: 'button', 'data-notes': row.id, 'data-part': 'note', 'data-tip': withKey('Note to the customer: they see it under this job', 'n'), text: row.notes || 'Add note', onclick: () => editNote(row) }));
    });
    refreshers.get(row.id)();
    return tr;
  }

  // The customer reads this note under the job, so the box says so and shows all of it, and half a sentence is never saved
  // because another window came to the front.
  function editNote(row) {
    note?.close(true);
    const input = el('textarea', { rows: '2', maxlength: '1000', 'data-part': 'note', 'aria-label': 'Note to the customer for ' + row.role + ' at ' + row.company, 'aria-describedby': 'cc-note-hint' });
    input.value = row.unsaved ?? (row.notes || ''); // unsaved: what somebody typed here and the server did not take
    const close = (save) => {
      if (note?.input !== input) return;
      note = null;
      row.unsaved = null;
      const value = input.value.replace(/\s+/g, ' ').trim();
      if (save && value !== row.notes) changeRows([row], { notes: value }, 'Note on ' + row.role);
      else repaint([row]);
    };
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(event.key === 'Enter');
      focusOn(row.id, 'note');
    });
    input.addEventListener('blur', () => { if (!painting && document.activeElement !== input) close(true); });
    note = { id: row.id, input, was: row.notes || '', unsaved: row.unsaved != null, close };
    refreshers.get(row.id)?.();
    input.focus();
    input.select();
  }

  // ----- Board -----
  function boardJob(row) {
    const item = el('li', { class: 'harbour-job s-job', tabindex: '-1', 'data-id': row.id },
      el('button', { class: 'd-linkish', type: 'button', 'data-part': 'who', 'aria-label': row.role + ': open ' + nameOf(row), text: row.role, onclick: () => openRow(row) }), moreButton(row),
      el('p', { text: row.company + ' · ' + nameOf(row) }),
      row.followUpOn || Number.isFinite(row.atsScore) ? el('p', { class: 's-job-foot' }, isDue(row) ? el('span', { class: 'd-chip', 'data-tone': 'warn', text: 'Follow-up due' }) : row.followUpOn ? el('span', { text: 'Follow-up ' + shortDay(row.followUpOn) }) : null, scoreChip(row.atsScore, row.atsKind)) : null);
    draggable(item, 'application:' + row.id);
    return item;
  }
  function paintBoard(rows) {
    const few = matchMedia('(max-width: 760px)').matches ? 4 : 6;
    board.replaceChildren(...Object.entries(STATUS).filter(([key]) => !filters.status || key === filters.status).map(([key, [label, tone]]) => {
      const jobs = rows.filter((row) => row.status === key);
      const open = lanesOpen.has(key) || jobs.length <= few + 1;
      const lane = el('section', { class: 'harbour-lane', 'aria-labelledby': 'cc-lane-' + key },
        el('h3', { id: 'cc-lane-' + key }, label, el('span', { class: 'd-chip', 'data-tone': tone, text: String(jobs.length) })),
        jobs.length ? el('ul', {}, (open ? jobs : jobs.slice(0, few)).map(boardJob)) : el('p', { class: 'd-sub', text: 'No applications' }),
        jobs.length > few + 1 ? el('button', { class: 'button secondary compact d-fold-more', type: 'button', 'data-lane': key, text: open ? 'Show fewer' : 'Show all ' + jobs.length, onclick: () => {
          open ? lanesOpen.delete(key) : lanesOpen.add(key);
          paint();
          board.querySelector('[data-lane="' + key + '"]')?.focus({ preventScroll: true });
        } }) : null);
      // A drop only updates an application that is already recorded as sent. Going back to Submitted needs the menu.
      if (key !== 'submitted') dropTarget(lane, 'application', (id) => {
        const row = rows.find((item) => item.id === id);
        if (row && row.status !== key) setStatus([row], key);
      });
      return lane;
    }));
  }

  // ----- Drawing -----
  const area = el('div', { class: 's-list' }, bulk, notice, table, board, showAll, older);
  const itemOf = (id) => [...area.querySelectorAll('[data-id]')].find((item) => item.dataset.id === id);
  function focusOn(id, part) {
    const item = itemOf(id);
    ((part && item?.querySelector('[data-part="' + part + '"]')) || item)?.focus({ preventScroll: true });
  }
  function paint() {
    const { rows: listed, total, error } = list();
    const rows = shown();
    const [onBoard, ids] = [layout === 'board', rows.map((row) => row.id)];
    const active = area.contains(document.activeElement) ? document.activeElement : null;
    const place = active?.closest('[data-id]') ? [active.closest('[data-id]').dataset.id, active.closest('[data-part]')?.dataset.part] : null;
    if (cursor && !ids.includes(cursor)) cursor = ids[Math.min(cursorAt, ids.length - 1)] || '';
    cursorAt = Math.max(0, ids.indexOf(cursor));
    hideTip();
    painting = true;
    count.textContent = total === null ? (error ? '' : 'Loading…') : countText(rows.length, listed.length, total);
    for (const button of layouts.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.layout === layout));
    notice.hidden = !error;
    if (error) notice.replaceChildren(el('div', { class: 'd-error', role: 'alert' }, el('span', { text: total !== null ? 'This list could not be refreshed. It may be out of date.' : error.message + (rows.length ? ' Below is only a part of this customer’s applications.' : '') }),
      el('button', { class: 'button secondary compact', type: 'button', text: 'Try again', onclick: async ({ currentTarget: button }) => {
        button.textContent = 'Trying…';
        await show('pipeline', { again: true });
        button.textContent = 'Try again';
      } }),
      filters.customer && total === null ? el('button', { class: 'button secondary compact', type: 'button', text: 'Show all customers', onclick: () => setFilters({}) }) : null));
    const most = limit || firstRows();
    const visible = onBoard || rows.length <= most + 1 ? rows : rows.slice(0, most);
    table.hidden = onBoard || (total === null && !rows.length);
    board.hidden = !onBoard || (total === null && !rows.length);
    refreshers.clear();
    if (onBoard) paintBoard(rows);
    else tbody.replaceChildren(...(visible.length ? visible.map(rowOf) : [el('tr', {}, el('td', { colspan: '8' }, el('div', { class: 'd-empty' }, el('strong', { text: filtered() ? 'No applications match these filters' : 'No applications yet' }),
      filtered() ? el('button', { class: 'button secondary compact', type: 'button', text: 'Clear every filter', onclick: () => { setFilters({}); search.focus(); } }) : null)))]));
    showAll.hidden = onBoard || rows.length <= firstRows() + 1;
    showAll.textContent = visible.length === rows.length ? 'Show fewer' : 'Show all ' + rows.length;
    showAll.setAttribute('aria-expanded', String(visible.length === rows.length));
    older.hidden = total === null || listed.length >= total;
    paintSelection();
    paintCursor();
    painting = false;
    if (!place) return;
    if (ids.includes(place[0])) focusOn(...place);
    else area.querySelectorAll('[data-id]')[cursorAt]?.focus({ preventScroll: true });
  }
  // After a change of some applications: the same rows in the same order only get their new values, so nothing jumps and the
  // keyboard stays where it is. A row that no longer fits the filter makes the list draw again.
  function repaint(rows) {
    const ids = shown().slice(0, refreshers.size).map((row) => row.id);
    if (layout === 'board' || ids.join() !== [...refreshers.keys()].join()) return paint();
    const at = area.contains(document.activeElement) ? document.activeElement.closest('[data-id]')?.dataset.id : null;
    for (const row of rows) refreshers.get(row.id)?.();
    if (at && !area.contains(document.activeElement)) focusOn(at); // the button that was pressed is gone: "Snooze" on a row that is no longer due
  }
  function paintCursor() {
    for (const tr of tbody.querySelectorAll('tr[data-id]')) tr.classList.toggle('is-cursor', tr.dataset.id === cursor);
  }
  function setCursor(id) {
    cursor = id;
    cursorAt = Math.max(0, shown().findIndex((row) => row.id === id));
    paintCursor();
  }
  function move(step) {
    const rows = shown();
    if (layout === 'board' || !rows.length) return;
    const at = rows.findIndex((row) => row.id === cursor);
    const next = at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + step));
    setCursor(rows[next].id);
    if (!itemOf(cursor)) { limit = next + firstRows(); paint(); }
    focusOn(cursor);
    itemOf(cursor)?.scrollIntoView({ block: 'nearest' });
  }

  async function exportCsv() {
    await asking.get(listPath()); // one customer's full list may still be on its way
    // Leading =, +, - or @ are prefixed so spreadsheet apps never run a cell as a formula.
    const cell = (value) => { let text = String(value ?? ''); if (/^[=+\-@\t\r]/.test(text)) text = "'" + text; return '"' + text.replace(/"/g, '""') + '"'; };
    const [rows, { rows: listed, total }] = [shown(), list()];
    if (total === null) return announce('Not exported: the whole list did not load', true); // what is on screen is only a part of it
    const lines = [['Customer', 'Email', 'Company', 'Role', 'Status', 'Submitted', 'Follow-up', 'Note to the customer', 'CV used', 'CV score', 'Score type', 'Missing keywords',
      'Cover letter', 'Evidence link', 'Job link'].map(cell).join(',')]
      .concat(rows.map((row) => [row.name, row.email, row.company, row.role, STATUS[row.status]?.[0] || row.status, row.submittedOn, row.followUpOn, row.notes,
        row.cvFilename, row.atsScore, ATS_KIND[row.atsKind]?.[2] || '', (row.atsMissing || []).join(', '), coverText(row.coverLetter), row.evidenceUrl, row.url].map(cell).join(',')));
    const link = el('a', { href: URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' })), download: 'gradharbour-applications-' + dublinDay() + '.csv' });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    const text = countText(rows.length, listed.length, total);
    announce('Exported ' + text[0].toLowerCase() + text.slice(1));
  }

  function sync() {
    fillCustomers();
    status.value = filters.status;
    customer.value = filters.customer;
    if (search.value.trim() !== filters.q) search.value = filters.q;
    dueOnly.hidden = !filters.due;
    paint();
  }
  const withRow = (run) => () => { const row = current(); if (row) run(row); };
  // A drop-down that is open would close under somebody's hand. One that only has the keyboard, after a choice, may be drawn again.
  function listIsOpen() {
    const active = document.activeElement;
    if (active?.tagName !== 'SELECT' || !pipelineRoot.contains(active)) return false;
    try { return active.matches(':open'); } catch { return true; } // a browser that cannot tell
  }
  return {
    element: el('section', { class: 'd-card', id: 'cc-pipeline', 'aria-labelledby': 'pipeline-title', tabindex: '-1' },
      el('div', { class: 'd-card-head' }, el('div', { class: 's-title' }, el('h2', { id: 'pipeline-title', text: 'Applications' }), count), layouts),
      el('div', { class: 'd-toolbar' }, el('label', { class: 's-find' }, 'Search', search), el('label', {}, 'Status', status), el('label', {}, 'Customer', customer), more, dueOnly),
      area),
    sync, paint, repaint, move, exportCsv,
    // Other filters: a new list, from the top, with nothing selected.
    fresh() { selected.clear(); lanesOpen.clear(); cursor = ''; limit = 0; },
    typing: () => Boolean(note) && note.input.value.trim() !== note.was,
    busy: () => Boolean(note) || listIsOpen() || Boolean(board.querySelector('.is-dragging')),
    focusSearch: () => { search.focus(); search.select(); },
    toggle: withRow((row) => { selected.has(row.id) ? selected.delete(row.id) : selected.add(row.id); paintSelection(); }),
    status: withRow((row) => { focusOn(row.id, 'status'); try { document.activeElement.showPicker(); statusByKey = row.id; } catch { /* the list opens with a click */ } }),
    notes: withRow(editNote),
    followed: withRow((row) => followedUp([row])),
    snooze: withRow((row) => snooze([row])),
    email: withRow((row) => { const link = el('a', { href: mailTo(row), hidden: true }); document.body.append(link); link.click(); link.remove(); }),
    open: withRow(openRow),
  };
}
let pipelineAs = '';
function drawPipeline() {
  if (!pipelineRoot) return;
  if (!pipeline) {
    pipeline = pipelineCard();
    pipelineRoot.replaceChildren(pipeline.element);
  }
  // An unchanged list is left alone, so a refresh never closes a drop-down or moves the page under somebody's hand.
  const as = JSON.stringify([filters, [listPath(), OVERVIEW, PROGRESS].map((path) => [answers.get(path)?.version, Boolean(answers.get(path)?.error)])]);
  if (as !== pipelineAs) pipeline.sync();
  pipelineAs = as;
}

function engineCard(engine) {
  if (!engine) return card('engine-title', 'Engine health', null, answers.get(ENGINE)?.error ? failure('The engine status did not load.', ENGINE) : quiet('Loading…'));
  const h = engine.health;
  const integrations = Object.entries(engine.integrations || {});
  return card('engine-title', 'Engine health', el('span', { class: 'd-pill', 'data-state': h.issues.length ? 'warn' : null, text: h.issues.length ? 'Needs attention' : 'Healthy' }),
    el('ul', { class: 'd-health' }, [
      ['Last run', h.lastRun ? ago(h.lastRun) : 'None recorded', h.lastRun ? 'Last application service run: ' + fmtTime(h.lastRun) + '.' : 'No run recorded yet.'],
      ['Recent runs', h.recentRuns.length, 'Runs recorded recently.'],
      ['Mail queue', engine.email.pending + ' waiting · ' + engine.email.retrying + ' retrying', 'Emails waiting to send, and emails being retried after an error.'],
      ['Failed mail', h.failedEmail, 'Emails that failed and need a look.'],
      ['Setup not finished', engine.unfinished, 'Customers who have not chosen a CV and given permission yet.'],
      ['Disconnected mailboxes', h.disconnected, 'Customer mailboxes that need reconnecting.'],
      ['Switches', integrations.map(([key, on]) => key + (on ? ' on' : ' off')).join(', '), 'Which integrations are switched on.'],
    ].map(([label, value, tip]) => clickable(el('li', { 'data-tip': tip + ' Click for service controls.' }, el('span', { text: label }), el('b', { text: value })),
      () => goTo('service-operations'), label + ': ' + value + '. Open service controls'))),
    h.issues.length ? el('ul', { class: 'd-rows', style: { 'margin-top': '12px' } }, h.issues.map((issue) => el('li', {}, el('div', { class: 'd-row-main' }, el('p', { style: { color: 'var(--ink)' }, text: issue }), chip('Issue', { Issue: ['Issue', 'warn'] }))))) : null,
    el('p', { class: 'd-sub', style: { 'margin-top': '12px' } }, el('a', { class: 'd-link', href: '#service-operations', text: 'Open application service controls' })));
}

function weeklyCard(overview) {
  const w = overview.weekly;
  return card('weekly-title', 'Weekly report run', null,
    el('ul', { class: 'd-health' },
      el('li', {}, el('span', { text: 'Last weekly email sent' }), el('b', { text: w.lastSent ? fmtTime(w.lastSent) : 'None recorded' })),
      el('li', {}, el('span', { text: 'Waiting to send' }), el('b', { text: w.pending }))),
);
}

// ---------- One customer: deliverables, application facts, LinkedIn, employer emails and the weekly email ----------
// moves to staff-customer-window.js: everything from here to "Navigation". Nothing in this file uses these parts any more.
const SERVICE = { not_started: ['Not started', 'muted'], in_progress: ['In progress', 'warn'], delivered: ['Delivered', 'good'] };
const STAGE = { shortlisted: 'Shortlisted', approved: 'Approved', declined: 'Declined', closed: 'Job closed', submitted: 'Submitted', reply: 'Employer replied', interview: 'Interview', offer: 'Offer', rejected: 'Unsuccessful', withdrawn: 'Withdrawn' };

// moves to staff-customer-window.js
function deliverableRow(id, item) {
  const select = el('select', { class: 'd-inline-select is-visible', 'aria-label': 'Status of ' + item.label }, Object.entries(SERVICE).map(([key, [label]]) => el('option', { value: key, text: label })));
  select.value = item.status;
  const badge = el('span', {}, chip(item.status, SERVICE));
  select.addEventListener('change', () => {
    const previous = item.status; const next = select.value;
    withUndo(item.label + ' → ' + SERVICE[next][0], {
      apply: () => { item.status = next; badge.replaceChildren(chip(next, SERVICE)); },
      revert: () => { item.status = previous; select.value = previous; badge.replaceChildren(chip(previous, SERVICE)); },
      save: () => api('/api/staff/candidates/' + encodeURIComponent(id) + '/deliverables', { method: 'PUT', data: { service: item.service, status: next, note: item.note || '', fileUrl: item.fileUrl || '' } }),
    });
  });
  // Scores an Apply Desk agent sent, such as the LinkedIn profile out of 100 before and after, and the points per part.
  const score = Number.isFinite(item.score) ? el('p', { class: 'd-sub', text: 'Score ' + (Number.isFinite(item.scoreBefore) ? item.scoreBefore + ' → ' : '') + item.score + ' of 100' }) : null;
  const parts = item.detail?.parts?.length ? el('details', { class: 'd-more' }, el('summary', { text: 'Score by part' }),
    el('ul', { class: 'd-health' }, item.detail.parts.map((part) => el('li', {}, el('span', { text: part.label }),
      el('b', { text: (part.before ?? '—') + ' → ' + (part.after ?? '—') + ' of ' + part.max }))))) : null;
  return el('li', {}, el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: item.label }), item.note ? el('p', { text: item.note }) : null, score),
    el('div', { class: 'd-actions' }, badge, select)), parts);
}

// moves to staff-customer-window.js
// One job, folded: the CV used and its score by part, the keywords it misses, Apply Desk's fit, the cover letter, the
// evidence, and when and why the job closed. Only the team's view of progress has these fields.
function applicationFacts(id, item) {
  const ats = item.atsDetail || {};
  const part = (name, label) => Number.isFinite(ats[name]?.pct) ? [label, ats[name].pct + '% · ' + ats[name].got + ' of ' + ats[name].total] : null;
  const link = (href, text) => el('a', { class: 'd-link', href, target: '_blank', rel: 'noopener noreferrer', text });
  const facts = [
    ['CV used', item.cvVersionId ? el('a', { class: 'd-link', href: '/api/staff/candidates/' + encodeURIComponent(id) + '/cv/' + encodeURIComponent(item.cvVersionId),
      target: '_blank', rel: 'noopener', text: item.cvFilename || 'Tailored CV', 'data-tip': 'Open the tailored CV (the download is logged)' }) : 'None yet'],
    Number.isFinite(item.atsScore) ? [ATS_KIND[item.atsKind]?.[2] || 'CV score', String(item.atsScore)] : null,
    part('technical', 'Technical skills'), part('abilities', 'Abilities'), part('other', 'Other keywords'),
    ats.title ? ['Job title', (ats.title.detected || 'Not found in the advert') + (ats.title.inCv ? ' · in the CV' : ' · not in the CV')] : null,
    ats.degree ? ['Degree', (ats.degree.ok ? 'Meets it' : 'Check it') + (ats.degree.note ? ' · ' + ats.degree.note : '')] : null,
    Number.isFinite(ats.audit?.score) ? ['CV audit', ats.audit.score + ' of 100' + (ats.audit.verdict ? ' · ' + ats.audit.verdict : '')] : null,
    Number.isFinite(ats.pages) ? ['Pages', String(ats.pages)] : null,
    Number.isFinite(ats.humanize) ? ['Phrases to humanise', String(ats.humanize)] : null,
    item.atsMissing?.length ? ['Missing keywords', item.atsMissing.join(', ')] : null,
    item.fit ? ['Apply Desk fit', item.fit.score + ' of 100' + (item.fit.verdict ? ' · ' + item.fit.verdict : '')] : null,
    item.fit?.flags?.length ? ['Fit flags', item.fit.flags.join(' · ')] : null,
    item.applicationId ? ['Cover letter', coverText(item.coverLetter)] : null,
    item.evidenceUrl ? ['Evidence', link(item.evidenceUrl, 'Open')] : null,
    item.closedAt ? ['Job closed', dateLabel(item.closedAt) + (item.closedReason ? ' · ' + item.closedReason : '')] : null,
    item.url ? ['Job advert', link(item.url, 'Open')] : null,
  ].filter(Boolean);
  return el('details', { class: 'd-more' }, el('summary', { text: 'CV, score and fit' }),
    el('ul', { class: 'd-health' }, facts.map(([label, value]) => el('li', {}, el('span', { text: label }), el('b', {}, value)))));
}

// moves to staff-customer-window.js
const UPDATE_KIND = { received: ['Application received', 'info'], assessment: ['Assessment', 'warn'], interview: ['Interview invitation', 'good'],
  offer: ['Offer', 'good'], rejection: ['Not progressing', 'bad'], info: ['Employer update', 'muted'] };
const MODE = { active: ['Service on', 'good'], paused: ['Paused', 'warn'], withdrawn: ['Withdrawn', 'bad'] };
let canDelete = false;
const personPath = (id, rest) => '/api/staff/candidates/' + encodeURIComponent(id) + '/' + rest;
const linkedinBy = (by) => by === 'customer' ? 'added by the customer' : by === 'application-service' ? 'from their application form'
  : String(by).startsWith('agent:') ? 'added by Apply Desk' : 'added by ' + by;

// moves to staff-customer-window.js
// The person's LinkedIn profile: open it, see who added it, add, change or remove it. The Customers table and the
// customer's own Profile show the same link.
function linkedinValue(id, link) {
  const value = el('b', { class: 'd-li' });
  // replaceChildren writes a null as the text "null", so leave out the "added by" part when nobody added the link.
  const paint = () => value.replaceChildren(...[
    link.url ? el('a', { class: 'd-link', href: link.url, target: '_blank', rel: 'noopener noreferrer', text: link.url.replace(/^https:\/\/www\./, '') }) : el('span', { text: 'Not added' }),
    link.by ? el('span', { class: 'd-sub', text: ' · ' + linkedinBy(link.by) }) : null, ' ',
    el('button', { class: 'd-linkish', type: 'button', text: link.url ? 'Edit' : 'Add', onclick: edit })].filter((kid) => kid != null));
  function edit() {
    const input = el('input', { type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', value: link.url || '', maxlength: '300', 'aria-label': 'LinkedIn profile link' });
    const save = el('button', { class: 'button primary compact', type: 'submit', text: 'Save' });
    const form = el('form', { class: 'd-inline-form' }, input, save, el('button', { class: 'button secondary compact', type: 'button', text: 'Cancel', onclick: paint }));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      save.disabled = true;
      try {
        link = (await api(personPath(id, 'linkedin'), { method: 'PUT', data: { url: input.value.trim() } })).linkedin;
        const row = data.progress?.customers.find((item) => item.id === id);
        if (row) row.linkedin = link.url;
        document.dispatchEvent(new CustomEvent('gh:linkedin-saved', { detail: { id, url: link.url } }));
        paint();
        announce(link.url ? 'LinkedIn link saved' : 'LinkedIn link removed');
      } catch (error) { save.disabled = false; announce('Not saved: ' + error.message); input.focus(); }
    });
    value.replaceChildren(form);
    input.focus();
  }
  paint();
  return value;
}

// moves to staff-customer-window.js
// Emails from the employer about one application: read in the person's mailbox by Apply Desk, or added here.
function updatesBlock(item) {
  const updates = item.updates || [];
  const list = el('ul', { class: 'd-updates' });
  const paint = () => list.replaceChildren(...(updates.length ? updates.map((update) => el('li', {},
    chip(update.category, UPDATE_KIND),
    el('span', { class: 'd-update-text', text: [update.sender, update.subject].filter(Boolean).join(' · ') || 'No sender or subject' }),
    el('time', { datetime: update.receivedAt, text: dateLabel(update.receivedAt) }),
    el('span', { class: 'd-sub', text: update.source === 'email' ? 'from their mailbox' : 'added by the team' }),
    canDelete ? el('button', { class: 'd-linkish', type: 'button', text: 'Delete', 'aria-label': 'Delete this employer update', onclick: () => {
      const index = updates.indexOf(update);
      withUndo('Employer update deleted', {
        apply: () => { updates.splice(updates.indexOf(update), 1); paint(); },
        revert: () => { updates.splice(Math.min(index, updates.length), 0, update); paint(); },
        save: () => api('/api/staff/application-updates/' + encodeURIComponent(update.id), { method: 'DELETE' }),
      });
    } }) : null)) : [el('li', { class: 'd-sub', text: 'No employer emails yet.' })]));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
  const kind = el('select', { name: 'category', 'aria-label': 'Kind of update' }, Object.entries(UPDATE_KIND).map(([key, [label]]) => el('option', { value: key, text: label })));
  const from = el('input', { name: 'from', maxlength: '200', 'aria-label': 'From' });
  const subject = el('input', { name: 'subject', maxlength: '200', 'aria-label': 'Subject' });
  const day = el('input', { name: 'receivedOn', type: 'date', value: today, max: today, required: true, 'aria-label': 'Date received' });
  const save = el('button', { class: 'button primary compact', type: 'submit', text: 'Save update' });
  const form = el('form', { class: 'd-update-form' }, kind, day, from, subject, save);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const { update } = await api('/api/staff/applications/' + encodeURIComponent(item.applicationId) + '/updates', { method: 'POST',
        data: { category: kind.value, from: from.value.trim(), subject: subject.value.trim(), receivedOn: day.value } });
      updates.push(update);
      updates.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
      paint();
      from.value = ''; subject.value = ''; day.value = today;
      announce('Employer update saved. The customer sees it under this job.');
    } catch (error) { announce('Not saved: ' + error.message); }
    save.disabled = false;
    save.focus();
  });
  paint();
  return el('div', { class: 'd-updates-box' }, el('h4', { text: 'Employer emails' }), list,
    el('details', { class: 'd-more' }, el('summary', { text: 'Add an employer email' }), form));
}

// moves to staff-customer-window.js
const WEEKLY_SAID = { sent: 'Weekly update sent.', queued: 'Weekly update queued: no email sender is set up yet.',
  handed: 'Weekly update queued for the company Gmail. It goes out on the bridge’s next run, within a few minutes.',
  failed: 'The email did not go out. It will be tried again on the next run.', 'already-sent': 'Today’s weekly update was already sent.' };
const WEEKLY_FROM = { gateway: 'Weekly updates go out every Monday morning through the application service.',
  cloudflare: 'Weekly updates go out every Monday morning by Cloudflare Email Sending.',
  gmail: 'Weekly updates go out every Monday morning from the company Gmail, through the Operations bridge.' };
// moves to staff-customer-window.js
// One weekly update's state: sent, waiting for the company Gmail, or why it has not gone out.
function weeklyState(mail, sender) {
  if (mail.sentAt) return 'Sent ' + dateLabel(mail.sentAt);
  const tries = mail.attempts ? ' · ' + mail.attempts + (mail.attempts === 1 ? ' try' : ' tries') : '';
  if (mail.gmailError) return 'Not sent yet' + tries + ' · ' + mail.gmailError;
  if (sender === 'gmail') return 'Waiting for the company Gmail' + tries;
  return mail.attempts ? 'Not sent yet' + tries : 'Waiting to send';
}
// moves to staff-customer-window.js
// The weekly update email: whether email can go out, the last five updates and a button to send this week's now.
function weeklySection(id, row, state) {
  const status = el('p', { class: 'd-sub' });
  const list = el('ul', { class: 'd-health' });
  const paint = (next) => {
    status.textContent = next.ready ? WEEKLY_FROM[next.sender] || 'Email is set up. Weekly updates go out every Monday morning.'
      : 'No email sender is set up yet, so weekly updates wait in the queue and go out once one is added.';
    list.replaceChildren(...(next.recent.length ? next.recent.map((mail) => el('li', {}, el('span', { text: 'Week of ' + dateLabel(mail.queuedAt) }),
      el('b', { text: weeklyState(mail, next.sender) })))
      : [el('li', {}, el('span', { text: 'No weekly updates yet' }))]));
  };
  const active = row?.serviceMode === 'active';
  const send = el('button', { class: 'button primary compact', type: 'button', text: 'Send this week’s update now', disabled: !active });
  send.addEventListener('click', async () => {
    send.disabled = true;
    try {
      const result = await api(personPath(id, 'weekly-email'), { method: 'POST', data: {} });
      paint(result);
      announce(WEEKLY_SAID[result.state] || 'Weekly update saved');
    } catch (error) { announce('Not sent: ' + error.message); }
    send.disabled = false;
    send.focus();
  });
  paint(state || { ready: false, recent: [] });
  return el('section', {}, el('h3', { text: 'Weekly update email' }), status, list,
    active ? null : el('p', { class: 'd-sub', text: 'Their Application Support is not on, so they get no weekly update.' }),
    el('div', { class: 'd-actions' }, send, el('a', { class: 'd-link', href: personPath(id, 'weekly'), target: '_blank', rel: 'noopener', text: 'Preview this week’s summary' })));
}

// ---------- Navigation ----------
// Opens the tab that holds the target, then scrolls to it. The address names the open tab, so a reload opens the same one,
// its tab in the menu works, and Back returns to the tab before (QA 23 Dec 2026, A10).
const TARGETS = { behind: 'cc-behind', bookings: 'cc-bookings', actions: 'cc-actions' };
// The leads board keeps its own date filter (staff-crm.js). A jump to leads first sets the days the click is about, so
// the board shows what was counted: the last 7 days for the New leads tile, every date for one lead's action.
function leadsFrom(choice) {
  const select = byId('leads')?.querySelector('.crm-dates select');
  if (select && select.value !== choice) {
    select.value = choice;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  goTo('leads');
}

async function goTo(key) {
  const id = TARGETS[key] || key;
  // Today draws its cards when it is opened: its tab first, and on to the card when it is here, if the tab is still open.
  if (id.startsWith('cc-') && !byId(id)) {
    jump(viewOf('today'));
    await show('today');
    if (openView() !== 'today') return;
  }
  jump(byId(id));
}
function jump(target) {
  if (!target) return;
  const view = showViewFor(target);
  // A part that is folded opens when somebody asks for it.
  const fold = target.children[0]?.tagName === 'DETAILS' ? target.children[0] : null;
  if (fold) fold.open = true;
  if (view === target) window.scrollTo({ top: 0 });
  else target.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
  const hash = '#' + (view?.id || target.id);
  if (location.hash !== hash) history.pushState(null, '', location.pathname + location.search + hash);
}

// ---------- Command palette ----------
// Ctrl K: find a person or a page, or run an action. With nothing typed it lists a few customers, the ones who are behind
// first, then the pages, views and actions. With a name typed each customer also has the places people go to most: their
// jobs applied for, their services and their own dashboard (QA 23 Dec 2026).
const PALETTE_ROWS = 40;
const PALETTE_FIRST = 5; // customers listed before anything is typed
const paletteInput = el('input', { id: 'cc-palette-input', type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cc-palette-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false' });
const paletteList = el('ul', { id: 'cc-palette-list', role: 'listbox', 'aria-label': 'Results' });
const paletteSays = el('p', { class: 'd-sub d-palette-hint', role: 'status', hidden: true });
const palette = el('dialog', { class: 'd-dialog d-palette', 'aria-labelledby': 'cc-palette-label' },
  el('div', { class: 'd-palette-head' }, el('label', { id: 'cc-palette-label', for: 'cc-palette-input', text: 'Search customers, leads and pages' }),
    el('button', { class: 'button secondary compact', type: 'button', text: 'Close', onclick: () => palette.close() })),
  paletteInput, paletteList, paletteSays, el('p', { class: 'd-sub d-palette-hint s-keys-only', text: '↑ ↓ to move · Enter to open · Esc to close' }));
let paletteItems = [];
let paletteIndex = 0;
// Everything the palette can open or run, each with the words it is found by. Before anything is typed: the short list.
function commands(typed) {
  const [customers, rest] = [[], []];
  const add = (items, group, label, hint, run, words = hint) => items.push({ group, label, hint, run, find: plain(group + ' ' + label + ' ' + words) });

  const people = new Map();
  for (const person of [...(data.progress?.customers || []), ...(answers.get(OVERVIEW)?.rows || []).map(customerOf)]) if (!people.has(person.id)) people.set(person.id, person);
  const waits = (person) => (!typed && person.behind?.length ? 0 : 1);
  const sorted = [...people.values()].sort((a, b) => waits(a) - waits(b) || nameOf(a).localeCompare(nameOf(b)));
  // One over the limit shows too: "the other 1 customer" saves nothing.
  const left = typed || sorted.length <= PALETTE_FIRST + 1 ? 0 : sorted.length - PALETTE_FIRST;
  for (const { id, name, email } of left ? sorted.slice(0, PALETTE_FIRST) : sorted) {
    const [label, hint] = name ? [name, email] : [email, ''];
    add(customers, 'Customer', label, hint, () => openCustomer({ id, email }));
    if (!typed) continue;
    add(customers, 'Customer', 'Jobs applied: ' + label, hint, () => openCustomer({ id, email, tab: 'jobs' }));
    add(customers, 'Customer', 'Services: ' + label, hint, () => openCustomer({ id, email, tab: 'services' }));
    if (canAudit) add(customers, 'Customer', 'Dashboard: ' + label, 'New tab', () => window.open(customerDashboard(id), '_blank', 'noopener'), email);
    add(customers, 'Customer', 'Pipeline: ' + label, hint, () => setFilters({ customer: id }, true));
  }

  for (const link of document.querySelectorAll('#staff-tabs a:not([hidden])')) add(rest, 'Page', (link.querySelector('.s-tab-name') || link).textContent.trim(), '', () => link.click());
  if (typed) {
    for (const [label, key] of [['What to do first', 'actions'], ['Behind on their plan', 'behind'], ['Calls, next 7 days', 'bookings']]) add(rest, 'Page', label, 'Today', () => goTo(key));
    add(rest, 'Page', 'Leads board', '', () => leadsFrom('all'));
  }
  for (const view of [...PRESET_VIEWS, ...savedViews()]) add(rest, 'View', view.name, 'Pipeline', () => setFilters(view.filters, true));
  const key = (name) => (onTouch() ? '' : name);
  add(rest, 'Action', 'Roles the team has to decide', key('a'), openQueue);
  if (openView()) add(rest, 'Action', 'Refresh this page', key('r'), refresh);
  add(rest, 'Action', paused ? 'Resume auto-refresh' : 'Pause auto-refresh', key('p'), togglePause);
  add(rest, 'Action', 'Export the Pipeline as CSV', '', async () => { goTo('pipeline'); await show('pipeline'); pipeline?.exportCsv(); });
  add(rest, 'Action', 'Switch light or dark theme', '', () => document.querySelector('[data-theme-toggle]')?.click());
  if (!onTouch()) add(rest, 'Action', 'Keyboard shortcuts', '?', openHelp);
  if (!typed) return { items: [...customers, ...rest], left };

  for (const lead of data.leads) {
    const label = nameOf(lead);
    add(customers, 'Lead', label, lead.status.replace('_', ' '), () => openPerson(lead.email), lead.email + ' ' + lead.status);
    if (lead.status === 'new') add(customers, 'Lead', 'Mark ' + label + ' contacted', 'With undo', () => withUndo(label + ' marked contacted', {
      apply: () => { lead.status = 'contacted'; }, revert: () => { lead.status = 'new'; },
      save: async () => {
        await api('/api/staff/leads/' + encodeURIComponent(lead.id), { method: 'PATCH', keepalive: true, data: { status: 'contacted', previousStatus: 'new' } });
        if (openView() === 'today') show('today', { again: true });
      },
    }), lead.email);
  }
  return { items: [...rest, ...customers], left };
}
// The marked row is the one that Enter opens.
function markRow(index, { scroll = false } = {}) {
  const rows = paletteList.querySelectorAll('[role="option"]');
  rows[paletteIndex]?.setAttribute('aria-selected', 'false');
  paletteIndex = Math.max(0, Math.min(rows.length - 1, index));
  rows[paletteIndex]?.setAttribute('aria-selected', 'true');
  if (scroll) rows[paletteIndex]?.scrollIntoView({ block: 'nearest' });
  paletteInput.setAttribute('aria-activedescendant', rows[paletteIndex]?.id || '');
}
function paintPalette({ stay = false } = {}) {
  const marked = stay && paletteIndex ? paletteItems[paletteIndex]?.label : null;
  const query = plain(paletteInput.value).trim();
  const words = query.split(/\s+/).filter(Boolean);
  // What starts with the typed words comes first, then what has them at the start of a word.
  const rank = ({ label }) => { const name = plain(label); return name.startsWith(query) ? 0 : words.every((word) => (' ' + name).includes(' ' + word)) ? 1 : 2; };
  const { items, left } = commands(words.length > 0);
  const found = items.filter((item) => words.every((word) => item.find.includes(word)));
  if (words.length) found.sort((a, b) => rank(a) - rank(b));
  paletteItems = found.slice(0, PALETTE_ROWS);
  paletteList.replaceChildren(...paletteItems.map((item, index) => el('li', { role: 'option', id: 'cc-option-' + index, 'aria-selected': 'false', onclick: () => runItem(index), onmousemove: () => { if (paletteIndex !== index) markRow(index); } },
    // What kind of thing it is, said once for the rows that follow each other.
    el('span', { class: 'd-palette-group', text: paletteItems[index - 1]?.group === item.group ? '' : item.group }), el('span', { class: 'd-palette-label', text: item.label }), item.hint ? el('span', { class: 'd-sub', text: item.hint }) : null)));
  const lists = [PROGRESS, LEADS].map((path) => ({ waits: asking.has(path) && !known(path), failed: Boolean(answers.get(path)?.error) && !known(path) }));
  const says = lists.some((item) => item.waits) ? 'Loading customers and leads…' : lists.some((item) => item.failed) ? 'Customers or leads did not load. Close this and open it again.'
    : !found.length ? 'No match. Try a name, an email or a page.' : found.length > PALETTE_ROWS ? (found.length - PALETTE_ROWS) + ' more. Type more of the name.'
      : left ? 'Type a name to find the other ' + left + ' customers.' : '';
  if (paletteSays.textContent !== says) paletteSays.textContent = says;
  paletteSays.hidden = !says;
  markRow(marked ? paletteItems.findIndex((item) => item.label === marked) : 0, { scroll: true });
}
function runItem(index) { const item = paletteItems[index]; if (!item) return; palette.close(); closeOwnSheet(); item.run(); }
function openPalette() {
  if (help.open) help.close();
  paletteInput.value = '';
  // Customers and leads are asked for here, so it works on every tab, and a tab that shows neither never waits for them.
  const asks = [[PROGRESS, 5], [LEADS, 5]].filter(isOld).map(([path]) => ask(path));
  paintPalette();
  if (!palette.open) palette.showModal();
  paletteInput.focus();
  if (asks.length) Promise.all(asks).then(() => { if (palette.open) paintPalette({ stay: true }); });
}
paletteInput.addEventListener('input', () => paintPalette());
paletteInput.addEventListener('keydown', (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) { event.preventDefault(); markRow(paletteIndex + step, { scroll: true }); }
  if (event.key === 'Enter') { event.preventDefault(); runItem(paletteIndex); }
});
palette.addEventListener('click', (event) => { if (event.target === palette) palette.close(); });

// ---------- Shortcut help ----------
const SHORTCUTS = [
  ['On every tab', [['Ctrl K or ⌘ K', 'Search customers, leads and pages, or run an action'], ['/', 'Search the Pipeline'], ['a', 'Roles the team has to decide, in the Apply queue'], ['g then c', 'Who is behind on their plan'],
    ['g then b', 'Calls, next 7 days'], ['g then l', 'Leads board'], ['g then a', 'Pipeline'], ['r', 'Refresh Today, Pipeline or Engine'], ['p', 'Pause or resume auto-refresh'], ['?', 'This list'], ['Esc', 'Close what is open']]],
  ['In the Pipeline', [['j / k', 'Next or previous application'], ['x', 'Select it, or clear it'], ['s', 'Change its status'], ['n', 'Write the note to the customer'], ['f', 'Mark followed up: next check in 7 days'],
    ['z', 'Snooze the follow-up to tomorrow'], ['e', 'Email the customer about it'], ['o or Enter', 'Open the customer at this job']]],
];
// "g then c" is two keys with a word between them; "/" alone is a key.
const keysOf = (keys) => keys.split(' ').map((part, index, all) => (all.length > 1 && /^(or|then|\/)$/.test(part) ? ' ' + part + ' ' : el('kbd', { text: part })));
const help = el('dialog', { class: 'd-dialog d-help', 'aria-labelledby': 'cc-help-title' },
  el('div', { class: 'd-card-head' }, el('h2', { id: 'cc-help-title', text: 'Keyboard shortcuts' }), el('button', { class: 'button secondary compact', type: 'button', text: 'Close', onclick: () => help.close() })),
  el('div', { class: 's-keys' }, SHORTCUTS.map(([where, list]) => el('section', {}, el('h3', { text: where }), el('dl', { class: 'd-keys' }, list.flatMap(([keys, text]) => [el('dt', {}, ...keysOf(keys)), el('dd', { text })]))))),
  el('p', { class: 'd-sub', text: 'Every change shows an Undo button for a few seconds before it is saved.' }));
function openHelp() { if (palette.open) palette.close(); if (!help.open) help.showModal(); }
help.addEventListener('click', (event) => { if (event.target === help) help.close(); });

let goPending = 0;
document.addEventListener('keydown', (event) => {
  if (!started) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); if (!event.repeat) palette.open ? palette.close() : openPalette(); return; }
  if (event.ctrlKey || event.metaKey || event.altKey || typing(event.target) || document.querySelector('dialog[open]') || sheetIsOpen() || menuIsOpen()) return;
  const key = event.key;
  // A key that is held down repeats. That goes on up or down the list, but never changes one application after another.
  if (event.repeat && !'jk'.includes(key)) return;
  if (Date.now() - goPending < 1500) {
    goPending = 0;
    const where = { c: 'behind', l: 'leads', a: 'pipeline', b: 'bookings' }[key];
    if (where) { event.preventDefault(); goTo(where); }
    return;
  }
  // On a row itself. Enter on a button or link inside it presses that button.
  if (key === 'Enter' && event.target.matches?.('tr[data-id]')) { event.preventDefault(); pipeline?.open(); return; }
  // Row keys act on the pipeline only while the Pipeline tab is open.
  if ('jkxsnfzeo'.includes(key) && key.length === 1 && !pipelineRoot?.closest('.s-view')?.classList.contains('is-active')) return;
  const actions = {
    '?': openHelp, '/': () => { goTo('pipeline'); show('pipeline'); pipeline?.focusSearch(); }, j: () => pipeline?.move(1), k: () => pipeline?.move(-1), x: () => pipeline?.toggle(),
    s: () => pipeline?.status(), n: () => pipeline?.notes(), f: () => pipeline?.followed(), z: () => pipeline?.snooze(), e: () => pipeline?.email(),
    o: () => pipeline?.open(), a: openQueue, r: refresh, p: togglePause, g: () => { goPending = Date.now(); },
  };
  if (actions[key]) { event.preventDefault(); actions[key](); }
});

whenStaffReady((session) => {
  if (!root || !session.can.has('ops')) return;
  started = true;
  canDelete = session.can.has('delete');
  canAudit = session.can.has('audit');
  // Some screens still ask for a customer on the document (Customers, Contacts, Service access): the same window answers them.
  document.addEventListener('gh:open-customer', (event) => openCustomer(event.detail));
  root.hidden = false;
  document.body.append(palette, help, toastRegion, menu);
  byId('s-search')?.addEventListener('click', openPalette);
  byId('s-help')?.addEventListener('click', openHelp);
  bindTips();
  // Each time one of the three tabs is opened it shows what is known and asks for what is missing or old.
  const opened = new MutationObserver(() => show());
  for (const name of Object.keys(VIEWS)) if (viewOf(name)) opened.observe(viewOf(name), { attributes: true, attributeFilter: ['class'] });
  show();
  setInterval(lookAtTheClock, 5000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return saveAll();
    sendAtOnce = 6;
    lookAtTheClock();
  });
});
