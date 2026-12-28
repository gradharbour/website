// Operations > Customers, for owners and admins: a dashboard of all customers (GET /api/staff/board, drawn by staff-board.js) with one line for
// each of them, or the totals and every customer as a card or a line, with their status, this week, the numbers and their services in a drop-down. A name opens the customer's window (staff-customer-window.js). Data: GET
// /api/staff/progress (customer-services.mjs) holds up to 200 accounts, those with a paid service first; the search also asks for the others.
// Presentation only: the server decides who may see and change what.
import { api, byId } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { boardGraphs, boardLine, boardNewest, boardReminders, boardReplies, boardTiles, boardToday, nextRunText } from '/staff-board.js';
import { customerDashboard, firstLoad, openCustomer, recall, remember as keep, say, whenStaffReady } from '/staff-crm-kit.js';
import { act, applyStatus, chip, customerChanged, dayGoalPick, drop, el, engineSave, engineShown, engineStep, hang, initials, labelled, meter, miniForm, nameOf, note, part, paying, plural, servicesDrop, shortList, when } from '/staff-customer-kit.js';
import { customerRow, inUse, isOld, keepPlace, onScreen, onTabOpen, whenFree, withLeads } from '/staff-desk.js';
import { chooseLead, hasLead, leadButton, leadFilter, paintWorkBar } from '/staff-give.js';
import { points, scorer } from '/staff-scores.js';
import { openShare } from '/staff-share-out.js';
import '/staff-customer-window.js';
import '/staff-access.js';

const KEY = 'gh-customers-view', VIEW = 'gh-customers-screen'; // the filters last as long as the tab, the view is remembered on this computer
const VIEWS = ['dashboard', 'cards', 'table'];
const soonest = (row) => Math.min(...(row.services || []).map((item) => item.daysLeft ?? Infinity), Infinity);
const groupOf = (row) => (row.team ? 'team' : !paying(row) ? 'new' : row.behind.length ? 'attention' : 'track');
const GROUPS = [['attention', 'Something to do'], ['track', 'On track'], ['new', 'No paid service yet'], ['team', 'Team accounts']];
// What the list shows. The totals at the top choose one of these too.
const SHOW = [['customers', 'Paying customers', (row) => !row.team && paying(row)], ['attention', 'Something to do', (row) => groupOf(row) === 'attention'], ['track', 'On track', (row) => groupOf(row) === 'track'],
  ['review', 'Roles to decide', (row) => !row.team && row.pendingReview > 0], ['results', 'Interviews or offers', (row) => !row.team && (row.interviews > 0 || row.offers > 0)],
  ['ending', 'Service ends in 14 days', (row) => !row.team && soonest(row) <= 14], ['new', 'No paid service yet', (row) => groupOf(row) === 'new'], ['all', 'All accounts', () => true]];
const byName = (a, b) => nameOf(a).localeCompare(nameOf(b));
const SORTS = [['attention', 'Most to do first', (a, b) => b.behind.length - a.behind.length || b.pendingReview - a.pendingReview || byName(a, b)],
  ['behind', 'Furthest behind the goal', (a, b) => ((b.weeklyGoal || 0) - b.appliedThisWeek) - ((a.weeklyGoal || 0) - a.appliedThisWeek) || byName(a, b)],
  ['recent', 'Latest activity', (a, b) => String(b.lastUpdate || '').localeCompare(String(a.lastUpdate || ''))], ['service-end', 'Service ends soonest', (a, b) => soonest(a) - soonest(b) || byName(a, b)],
  ['permission', 'Permission ends soonest', (a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || byName(a, b)], ['newest', 'Newest account', (a, b) => String(b.joinedAt || '').localeCompare(String(a.joinedAt || ''))], ['name', 'Name A to Z', byName]];
const MODES = ['active', 'paused', 'withdrawn', 'off'];
const CHANNELS = [['whatsapp-call', 'WhatsApp call'], ['whatsapp', 'WhatsApp message'], ['phone', 'Phone call'], ['email', 'Email'], ['in-person', 'In person']]; // SETUP_CHANNELS in server/customer-setup.mjs
const GROUP_LIMIT = 6;

const cd = { rows: [], total: 0, show: 'customers', mode: '', service: '', lead: '', sort: 'attention', q: '', view: 'dashboard', board: null, open: new Set(), ticked: new Set(), others: [] };
const feedback = byId('progress-feedback');
const open = (row, tab = 'overview', more = {}) => openCustomer({ row, tab, ...more });

function remember() {
  const { show, mode, service, lead, sort } = cd;
  try { sessionStorage.setItem(KEY, JSON.stringify({ show, mode, service, lead, sort })); } catch { /* this browser keeps nothing */ }
}
function restore() {
  const view = recall(VIEW);
  if (VIEWS.includes(view)) cd.view = view;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || '{}') || {};
    if (SHOW.some(([id]) => id === saved.show)) cd.show = saved.show;
    if (MODES.includes(saved.mode)) cd.mode = saved.mode;
    if (typeof saved.service === 'string') cd.service = saved.service;
    if (typeof saved.lead === 'string') cd.lead = saved.lead;
    if (SORTS.some(([id]) => id === saved.sort)) cd.sort = saved.sort;
  } catch { /* a broken saved view falls back to the first one */ }
}

// ---------- Totals ----------
function tile(label, value, detail, { tone = '', show = '', bar = null, pressed = cd.show === show, onclick = () => setShow(cd.show === show ? 'customers' : show) }) {
  return el('button', { type: 'button', class: 'cd-kpi', 'data-tone': tone || null, 'aria-pressed': String(pressed), onclick }, el('span', { class: 'cd-kpi-label', text: label }), el('strong', { class: 'cd-kpi-value', text: value }),
    bar === null ? null : meter(bar, label), el('span', { class: 'cd-kpi-detail', text: detail }));
}
function paintTotals() {
  const people = cd.rows.filter((row) => !row.team);
  const customers = people.filter(paying);
  const sum = (list, value) => list.reduce((total, row) => total + value(row), 0);
  const attention = customers.filter((row) => row.behind.length).length;
  const goal = sum(customers, (row) => row.weeklyGoal || 0);
  const toGoal = sum(customers, (row) => (row.weeklyGoal ? Math.min(row.appliedThisWeek, row.weeklyGoal) : 0));
  const waiting = people.filter((row) => row.pendingReview);
  const [interviews, offers] = [sum(people, (row) => row.interviews), sum(people, (row) => row.offers)];
  const ending = people.filter((row) => soonest(row) <= 14).length;
  const behindFirst = cd.sort === 'behind' && cd.show === 'customers';
  byId('cd-kpis').replaceChildren(
    tile('Paying customers', String(customers.length), plural(people.length - customers.length, 'account') + ' without a service', { show: 'customers' }),
    tile('Something to do', String(attention), attention ? 'See who' : 'Everyone is on track', { tone: attention ? 'warn' : 'good', show: 'attention' }),
    tile('Applied this week', String(sum(people, (row) => row.appliedThisWeek)), 'Since Monday · ' + (goal ? toGoal + ' of ' + goal + ' toward the goals' : 'no weekly goals set'), { bar: goal ? toGoal / goal : null, pressed: behindFirst,
      onclick: () => { cd.sort = behindFirst ? 'attention' : 'behind'; cd.show = 'customers'; refresh(); } }),
    tile('Roles to decide', String(sum(waiting, (row) => row.pendingReview)), waiting.length ? 'For ' + plural(waiting.length, 'customer') : 'Nothing waits', { tone: waiting.length ? 'info' : '', show: 'review' }),
    tile('Interviews · offers', interviews + ' · ' + offers, 'Since the start', { tone: offers ? 'good' : '', show: 'results' }),
    tile('Ending in 14 days', String(ending), ending ? 'Services to renew' : 'No service ends soon', { tone: ending ? 'warn' : '', show: 'ending' }));
}

// ---------- One line for finding, filtering and sorting ----------
function refresh() { remember(); paintControls(); paintTotals(); paintList(); }
function setShow(show) { cd.show = show; refresh(); }

const service = byId('cd-service');
const mode = byId('cd-mode');
const lead = byId('cd-lead');
function paintControls() {
  byId('cd-show').replaceChildren(...SHOW.map(([id, label, keep]) => el('option', { value: id, text: label + ' (' + cd.rows.filter(keep).length + ')' })));
  byId('cd-show').value = cd.show;
  const services = [...new Map(cd.rows.flatMap((row) => (row.services || []).map((item) => [item.service, item.label])))].sort((a, b) => a[1].localeCompare(b[1]));
  service.replaceChildren(el('option', { value: '', text: 'Any service' }), ...services.map(([id, label]) => el('option', { value: id, text: label })));
  if (!services.some(([id]) => id === cd.service)) cd.service = '';
  service.value = cd.service;
  mode.value = cd.mode;
  const wanted = cd.lead;
  cd.lead = leadFilter(lead, cd.rows, wanted);
  leadFilter(byId('cd-board-lead'), cd.rows, wanted);
  byId('cd-sort').value = cd.sort;
  const filters = [cd.service, cd.mode, cd.lead].filter(Boolean).length;
  byId('cd-filters-count').textContent = filters ? String(filters) : '';
  const board = cd.view === 'dashboard';
  for (const view of VIEWS) byId('cd-view-' + view).setAttribute('aria-pressed', String(cd.view === view));
  byId('cd-board').hidden = byId('cd-board-lead-box').hidden = !board;
  byId('cd-lists').hidden = board;
}

// A search looks through every account, whatever the list shows now.
const found = (row) => { const text = [row.name, row.email, ...(row.services || []).map((item) => item.label)].join(' ').toLowerCase(); return cd.q.toLowerCase().split(/\s+/).every((word) => text.includes(word)); };
const matches = (row) => (cd.q ? found(row) : SHOW.find(([id]) => id === cd.show)[2](row)
  && (!cd.mode || (cd.mode === 'off' ? !MODES.includes(row.serviceMode) : row.serviceMode === cd.mode)) && (!cd.service || (row.services || []).some((item) => item.service === cd.service))
  && hasLead(row, cd.lead));

// ---------- A customer ----------
const tickOf = (row) => (row.team ? null : el('label', { class: 'wk-tick' }, el('input', { type: 'checkbox', checked: cd.ticked.has(row.id), 'aria-label': 'Choose ' + nameOf(row), onchange: ({ target }) => { if (target.checked) cd.ticked.add(row.id); else cd.ticked.delete(row.id); paintBar(); } })));
function paintBar() {
  const shown = new Set([...byId('founder-customers').querySelectorAll('tr[data-customer]')].map((line) => line.dataset.customer)); // what is ticked is in sight, or not ticked
  for (const id of cd.ticked) if (!shown.has(id)) cd.ticked.delete(id);
  const chosen = cd.rows.filter((row) => cd.ticked.has(row.id));
  const free = chosen.filter((row) => paying(row) && !row.lead);
  const boxes = () => byId('founder-customers').querySelectorAll('.wk-tick input');
  const tick = (box, on) => { box.checked = on; if (on) cd.ticked.add(box.closest('tr').dataset.customer); };
  paintWorkBar(byId('cd-bar'), chosen.length, [['Lead', async (button) => { if (await chooseLead(button, chosen)) { cd.ticked.clear(); boxes().forEach((box) => tick(box, false)); paintBar(); } }],
    // The chosen ones without a lead, to several teammates at once. Only a customer with a service needs a lead.
    ['Share out', (button) => openShare(button, { chosen: { label: free.length + ' chosen ' + (free.length === 1 ? 'customer' : 'customers') + ' without a lead', what: 'customers', from: free.map(({ id }) => id) } }), free.length > 0],
    ['Start outreach', (button) => import('/staff-outreach.js').then(({ startOutreach }) => startOutreach(button, { customers: chosen.map(({ id }) => id) }))],
    ['Choose all', () => { boxes().forEach((box) => tick(box, !box.closest('tr').hidden)); paintBar(); }]],
  { clear: () => { cd.ticked.clear(); boxes().forEach((box) => tick(box, false)); paintBar(); }, home: () => boxes()[0] || byId('cd-view-table') });
}
// Everything else the window has, and the applying switch, one press away.
function moreDrop(row, quiet = false) {
  const go = (text, tab) => el('button', { type: 'button', class: 'cd-pop-item', text, onclick: () => open(row, tab) });
  return drop('More', () => {
    const auto = row.autopilotState || {};
    const step = engineStep(auto);
    return [engineShown(row) ? el('button', { type: 'button', class: 'cd-pop-item', text: step.label, onclick: () => press(row, step) }) : null,
      go('Details', 'details'), go('CVs', 'resume'), go('Emails & reports', 'emails'), go('Account', 'account'), el('a', { class: 'cd-pop-item', href: 'mailto:' + row.email, text: 'Send an email' })];
  }, { quiet, name: 'More for ' + nameOf(row) });
}
async function press(row, step) {
  try {
    if (step.action !== 'start') {
      await engineSave(row.id, row.autopilotState.version, { action: step.action });
      customerChanged(row.id);
      say(feedback, 'Applying is paused for ' + nameOf(row) + '.');
      return;
    }
    const { openStart } = await import('/staff-start.js'); // who, which computer, how many, and what is missing
    await openStart({ id: row.id, name: nameOf(row), lead: row.lead ?? null }, { go: (tab, options) => open(row, tab, options), done: (auto, text) => { customerChanged(row.id); say(feedback, nameOf(row) + ': ' + text); } });
  } catch (error) { customerChanged(row.id); say(feedback, error.message, true); }
}
const jobsButton = (row) => act('Jobs applied' + (row.appliedTotal ? ' (' + row.appliedTotal + ')' : ''), () => open(row, 'jobs'), { 'aria-label': 'Jobs applied for ' + nameOf(row) });
const dashboardLink = (row, style = 'button secondary compact') => el('a', { class: style, href: customerDashboard(row.id), target: '_blank', rel: 'noopener', text: 'Dashboard ↗', 'aria-label': 'Open the dashboard of ' + nameOf(row) + ' as they see it' });
// Each scorer has its own average, and its name stands with it.
const scores = (row) => [[row.atsAverage, 'ats-hound'], [row.matchAverage, 'requirements']].filter(([value]) => value !== null);
// What needs doing, without what the numbers on the card say already.
const needs = (row) => (row.team ? [] : row.behind.filter((text) => !/weekly goal|decide/.test(text)));

function stat(row, value, label, tab, filter, tone = '') {
  return el('button', { type: 'button', class: 'cd-stat', 'data-tone': tone || null, 'aria-label': value + ' ' + label + ', ' + nameOf(row), onclick: () => open(row, tab, { filter }) }, el('strong', { text: value }), el('span', { text: label }));
}

function card(row) {
  const goal = row.weeklyGoal || 0;
  const todo = needs(row);
  const works = paying(row) || row.appliedTotal > 0;
  const item = el('li', { class: 'cd-card', 'data-customer': row.id },
    el('div', { class: 'cd-card-head' }, el('span', { class: 'cd-avatar', 'aria-hidden': 'true', text: initials(row) }),
      el('div', { class: 'cd-who' }, el('button', { type: 'button', class: 'gh-link-button cd-name', text: nameOf(row), 'aria-label': 'Open ' + nameOf(row), onclick: () => open(row) }), row.name ? el('span', { text: row.email }) : null, row.lead ? el('span', {}, 'Lead: ', leadButton(row)) : null), chip(...applyStatus(row))),
    works ? el('div', { class: 'cd-week' }, el('span', { text: 'This week' }), el('strong', { text: goal ? row.appliedThisWeek + ' of ' + goal + ' applied' : row.appliedThisWeek + ' applied' }), goal ? meter(row.appliedThisWeek / goal, nameOf(row) + ' this week') : null) : null,
    works ? el('div', { class: 'cd-stats' }, stat(row, String(row.pendingReview), 'to decide', 'jobs', 'waiting', row.pendingReview ? 'info' : ''), stat(row, String(row.appliedTotal), 'applied', 'jobs', 'applied'),
      stat(row, String(row.interviews), row.interviews === 1 ? 'interview' : 'interviews', 'jobs', 'interview', row.interviews ? 'good' : ''), stat(row, String(row.offers), row.offers === 1 ? 'offer' : 'offers', 'jobs', 'offer', row.offers ? 'good' : ''),
      stat(row, scores(row).map((one) => points(...one)).join(' · ') || '–', scores(row).map(([, kind]) => scorer(kind)).join(' · ') || 'CV score', 'resume')) : null,
    todo.length ? el('ul', { class: 'cd-needs', 'aria-label': 'What needs doing' }, todo.map((text) => el('li', { text }))) : null,
    el('div', { class: 'cd-card-actions' }, jobsButton(row), dashboardLink(row), servicesDrop(row, () => open(row, 'services')), moreDrop(row)));
  // Anywhere on the card that is no button of its own opens the customer.
  item.addEventListener('click', (event) => { if (!event.target.closest('a, button, input, select, [popover]')) open(row); });
  return item;
}

const number = (row, value, what, filter) => (value ? el('button', { type: 'button', class: 'gh-link-button', text: String(value), 'aria-label': value + ' ' + what + ', ' + nameOf(row), onclick: () => open(row, 'jobs', { filter }) }) : '–');
function tableRow(row) {
  const cell = (label, ...kids) => el('td', { 'data-label': label }, ...kids);
  return el('tr', { 'data-customer': row.id }, cell('Customer', el('div', { class: 'wk-named' }, tickOf(row), el('div', {}, el('button', { type: 'button', class: 'gh-link-button gh-row-open cd-name', text: nameOf(row), onclick: () => open(row) }), row.name ? el('span', { class: 'gh-small', title: row.email, text: row.email }) : null))),
    cell('Status', chip(...applyStatus(row)), ...needs(row).map((text) => el('span', { class: 'gh-small', text }))), cell('Lead', leadButton(row)), cell('Services', servicesDrop(row, () => open(row, 'services'), { quiet: true })),
    cell('This week', row.appliedThisWeek + (row.weeklyGoal ? ' of ' + row.weeklyGoal : '')), cell('To decide', number(row, row.pendingReview, 'to decide', 'waiting')),
    cell('Applied', number(row, row.appliedTotal, 'jobs applied', 'applied')), cell('Interviews · offers', row.interviews + ' · ' + row.offers), cell('CV score', ...(scores(row).length ? scores(row).map(([value, kind]) => el('span', { class: 'gh-small' }, el('b', { text: points(value, kind) }), ' ' + scorer(kind))) : ['–'])), cell('', el('span', { class: 'cd-row-side' }, dashboardLink(row, 'd-link'), moreDrop(row, true))));
}

// ---------- The dashboard of all of them ----------
// It is asked for when it is on screen: Operations opens on other pages, and their answers are enough then.
let boardTicket = 0, boardAsks = null; // boardAsks: the lead an answer is on its way for
async function loadBoard(free = null) {
  const mine = ++boardTicket, who = boardAsks = cd.lead;
  boardOld = false; // what changes from here on is news again
  try {
    const board = await api('/api/staff/board' + (who ? '?lead=' + encodeURIComponent(who) : ''));
    if (mine !== boardTicket) return true;
    boardAsks = null;
    if (free && !free()) return false;
    Object.assign(cd, { board: { ...board, lead: who }, boardError: '', boardAt: Date.now() });
  } catch (error) {
    if (mine !== boardTicket) return true;
    boardAsks = null;
    if (free && cd.board) return false; // what is there stays, and it is asked for again
    cd.boardError = error.message;
  }
  if (cd.view === 'dashboard') keepPlace(byId('customers'), paintBoard);
  return true;
}
// The dashboard keeps up with the news of live.js. It counts every application, so what others do is read at most once a minute (often), and
// what somebody saved here at once. What has to wait is looked at with the next answer of live.js, or when the page is opened again.
let boardOld = false;
function followBoard(now = false) {
  if (!boardOld || cd.view !== 'dashboard' || !cd.board || !onScreen(byId('customers')) || !(now || isOld(cd.boardAt, often()))) return;
  whenFree('customers-board', async () => { if (!await loadBoard(free)) boardOld = true; });
}
let atWork = ''; // the customers a run works for now
const how = { one: false, mailbox: () => { location.hash = '#employer-emails'; }, role: (row) => openCustomer({ id: row.customer, tab: 'jobs', job: row.role }), task: ({ id }) => document.dispatchEvent(new CustomEvent('gh:open-task', { detail: { id } })),
  mail: ({ mail }) => document.dispatchEvent(new CustomEvent('gh:open-task', { detail: { id: 'mail-' + mail } })), list: (name, filter, only = {}) => listSheet(name, filter, only) };
// The applications behind a number, in a sheet: each line opens its role.
const LISTS = { applied: 'sent', answered: 'sent', quiet: 'waiting', 'interview-now': 'interview', offer: 'offers' };
async function listSheet(name, filter, only) {
  const box = el('div', { class: 'cb-list' }, note('Loading the list…')), who = cd.board?.lead || '';
  openSheet({ kicker: who ? 'The customers of one lead' : 'All customers', title: name, body: [box] });
  const load = async () => {
    try {
      const { total, roles } = await api('/api/staff/board?' + new URLSearchParams({ list: LISTS[filter], ...only, ...(filter === 'answered' ? { answered: '1' } : {}), ...(who ? { lead: who } : {}) }));
      box.replaceChildren(note(plural(total, 'application') + (total > roles.length ? ', the newest ' + roles.length + ' are here' : '')), shortList(roles.map((row) => boardLine(row, () => { closeSheet(); how.role(row); })), 'No application is here any more.', 25));
    } catch (error) { box.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The list did not load: ' + error.message }), act('Try again', load)); }
  };
  await load();
}
// One line for each customer: the numbers of the dashboard, and what the list of customers knows (to decide, state, lead).
function peopleTable(board) {
  const numbers = new Map(board.customers.map((row) => [row.id, row]));
  const rows = cd.rows.filter((row) => !row.team && !row.deleting && (paying(row) || numbers.get(row.id)?.sent) && hasLead(row, board.lead)).sort(SORTS[0][2]);
  if (!rows.length) return part('Each customer', note('Nobody here now.'));
  const whole = cd.open.has('board') || rows.length <= 13;
  const lines = (whole ? rows : rows.slice(0, 12)).map((row) => {
    const own = numbers.get(row.id), { today = 0, week = 0, goal = 0, goalDay = 0, interview = 0, offers = 0, waiting = 0, lastRun = null } = own || {}, cell = (label, ...kids) => el('td', { 'data-label': label }, ...kids);
    return el('tr', { 'data-board-customer': row.id }, cell('Customer', el('button', { type: 'button', class: 'gh-link-button gh-row-open cd-name', text: nameOf(row), onclick: () => open(row) })),
      cell('Today', el('span', { class: 'cb-today-cell', 'data-tone': goalDay && today >= goalDay ? 'good' : null }, el('span', { text: today + (goalDay ? ' of' : '') }), own && paying(row) ? dayGoalPick(own, nameOf(row), board.dayGoals, { say: (text, error) => say(feedback, text, error), done: () => loadBoard() }) : goalDay ? String(goalDay) : null)),
      cell('This week', el('span', { class: 'cb-week-cell' }, goal ? week + ' of ' + goal : String(week), goal ? meter(week / goal, nameOf(row) + ' this week', week >= goal ? 'good' : '') : null)),
      cell('To decide', number(row, row.pendingReview, 'to decide', 'waiting')), cell('At interview', number(row, interview, 'at an interview now', 'interview-now')), cell('Offers', number(row, offers, 'offers', 'offer')), cell('Awaiting reply', number(row, waiting, 'waiting for a reply', 'quiet')),
      cell('Last run', lastRun ? when(lastRun).replace(/ \d{4},/, ',') : 'None yet'), cell('State', chip(...applyStatus(row))), cell('Lead', leadButton(row)));
  });
  return part('Each customer', el('div', { class: 'gh-table-scroll' }, el('table', { class: 'gh-founder-table cd-table cb-table' }, el('thead', {}, el('tr', {}, ['Customer', 'Today', 'This week', 'To decide', 'At interview', 'Offers', 'Awaiting reply', 'Last run', 'State', 'Lead'].map((text) => el('th', { scope: 'col', text })))), el('tbody', {}, lines))),
    whole && rows.length <= 13 ? null : act(whole ? 'Show fewer' : 'Show all ' + rows.length, () => { if (!cd.open.delete('board')) cd.open.add('board'); paintBoard(); byId('cd-board').querySelector('.cb-people-more').focus(); }, { class: 'button secondary compact cb-people-more', 'aria-expanded': String(whole) }));
}
function paintBoard() {
  const { board, boardError } = cd;
  if (!board || boardError || board.lead !== cd.lead) {
    if (!boardError && boardAsks !== cd.lead && onScreen(byId('customers'))) loadBoard();
    byId('cd-board').replaceChildren(...(boardError ? [el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The numbers did not load: ' + boardError }), act('Try again', () => { cd.boardError = ''; paintBoard(); loadBoard(); })] : [note('Loading the numbers…')]));
    return;
  }
  // The tool runs for a customer when its own list says so: the switch alone is not enough (autopilotState).
  const on = new Set(cd.rows.filter((row) => row.autopilotState?.state === 'running').map((row) => row.id)), running = board.customers.filter((row) => on.has(row.id));
  const order = (next) => (!next ? 4 : next.state === 'now' ? 0 : next.state === 'asked' ? 1 : next.state === 'open' ? 2 : next.state === 'later' ? 3 : 4);
  const [first] = running.map((row) => row.nextRun).sort((a, b) => order(a) - order(b) || String(a?.at).localeCompare(String(b?.at))), last = board.customers.map((row) => row.lastRun).filter(Boolean).sort().at(-1);
  byId('cd-board').replaceChildren(el('div', { class: 'cb' }, boardTiles(board, how), el('div', { class: 'cb-grid' },
    boardToday(board, how, { run: [['Running for', plural(running.length, 'customer')], ['Next run', running.length ? nextRunText(first, board.tool.on) : ''], ['Last run', last ? when(last) : 'None yet']],
      buttons: cd.control ? el('div', { class: 'cd-ws-actions' }, el('a', { class: 'button secondary compact', href: '#control', text: 'Open Control' })) : null }),
    boardReminders(board, how), boardNewest(board, how), boardReplies(board, how), ...boardGraphs(board, how)), peopleTable(board)));
}

// One group of cards with its own "Show all N".
function group([key, title], rows) {
  const whole = cd.open.has(key) || rows.length <= GROUP_LIMIT + 1;
  const more = rows.length > GROUP_LIMIT + 1 ? act(cd.open.has(key) ? 'Show fewer' : 'Show all ' + rows.length, () => {
    if (!cd.open.delete(key)) cd.open.add(key);
    paintList();
    byId('cd-cards').querySelector('[data-group="' + key + '"] .cd-group-more').focus();
  }, { class: 'button secondary compact cd-group-more', 'aria-expanded': String(cd.open.has(key)) }) : null;
  return el('section', { class: 'cd-group', 'data-group': key, 'aria-labelledby': 'cd-group-' + key }, el('h3', { id: 'cd-group-' + key }, title, el('span', { class: 'cd-group-count', text: String(rows.length) })),
    el('ul', { class: 'cd-cards' }, (whole ? rows : rows.slice(0, GROUP_LIMIT)).map(card)), more);
}

function paintList() {
  if (cd.view === 'dashboard') { paintBoard(); return; }
  const shown = cd.rows.filter(matches).sort(SORTS.find(([id]) => id === cd.sort)[2]);
  const table = cd.view === 'table';
  byId('cd-cards-box').hidden = table;
  byId('cd-table-box').hidden = !table;
  const empty = !cd.rows.length ? 'No customers yet.' : cd.q ? 'Nobody in this list.' : 'Nobody here now.';
  byId('founder-customers').replaceChildren(...(table ? shown.length ? shown.map(tableRow) : [el('tr', {}, el('td', { colspan: '10', class: 'cd-empty', text: empty }))] : []));
  const groups = GROUPS.map((entry) => [entry, shown.filter((row) => groupOf(row) === entry[0])]).filter(([, rows]) => rows.length);
  byId('cd-cards').replaceChildren(...(table ? [] : groups.length ? groups.map(([entry, rows]) => group(entry, rows)) : [el('p', { class: 'cd-empty', text: empty })]));
  paintBar();
  const others = cd.q ? cd.others.filter((item) => !cd.rows.some((row) => row.id === item.id)) : [];
  byId('cd-others').replaceChildren(...(others.length ? [el('h3', { text: 'Other accounts' }), el('ul', { class: 'cd-others' }, others.map((item) => el('li', {}, el('button', { type: 'button', class: 'gh-link-button', text: item.profile?.name || item.email, onclick: () => openCustomer({ id: item.id }) }),
    item.profile?.name ? el('span', { class: 'gh-small', text: item.email }) : null)))] : []));
  byId('cd-count').textContent = cd.q ? plural(shown.length + others.length, 'account') + ' found' : plural(shown.length, 'account') + ' of ' + cd.total + (cd.total > cd.rows.length ? ' · search to find the older ones' : '');
  byId('cd-clear').hidden = !(cd.q || cd.mode || cd.service || cd.lead || cd.show !== 'customers');
}

// ---------- Load ----------
// free: nobody pressed anything, so an answer that comes while somebody is at work is not drawn, and asked for again afterwards.
const free = () => !inUse();
let askedAt = 0;
async function load(ask = api, free = null) {
  askedAt = Date.now();
  const asked = performance.now();
  const data = await ask('/api/staff/progress');
  if (free && !free()) { everything = true; followNews(); return; }
  Object.assign(cd, { rows: withLeads(data.customers || [], asked), total: Math.max(data.totalAccounts || 0, (data.customers || []).length) });
  keepPlace(byId('customers'), () => { paintTotals(); paintControls(); paintList(); });
}
const reload = (ask) => load(ask).then(() => say(feedback, ''), (error) => say(feedback, error.message, true));

// One customer changed, here or in their window: only their line is asked for again. A line that says the same is not drawn again.
async function changed(id, since, free = null) {
  let row = null; // the account is deleted
  // The list keeps what it had. News is told once, so this line is asked for again a little later.
  try { row = await customerRow(id, since); } catch (error) { if (error.status !== 404) { news.set(id, performance.now()); return; } }
  const at = cd.rows.findIndex((item) => item.id === id);
  if (JSON.stringify(cd.rows[at] || null) === JSON.stringify(row)) return;
  if (free && !free()) { news.set(id, since); readAt.delete(id); followNews(); return; }
  if (at < 0) cd.rows.push(row); else cd.rows.splice(at, 1, ...(row ? [row] : []));
  keepPlace(byId('customers'), () => { paintTotals(); paintControls(); paintList(); });
}

// What a colleague or the engine changed (live.js): the lines of these customers, when the list is on screen and nobody is at work in it. For
// many of them, and after half an hour (the days that are left), the whole list is one question.
// The answers go through every role of these customers, the engine writes a line for each role it works on, and the free plan of the database
// counts the rows. So one customer is asked for at most once a minute, and the list with one more minute for every 20 customers. What has to
// wait is looked at with the next answer of live.js. Somebody who opens the tab waits for nothing.
const news = new Map(); // customer: when it changed
let everything = false;
const readAt = new Map(); // customer: when their line was asked for
const often = () => 60 * Math.min(15, 1 + Math.floor(cd.total / 20));
function followNews(opened = false) {
  if (!cd.rows.length || !(everything || news.size) && !isOld(askedAt, 1800)) return;
  whenFree('customers', () => {
    const lines = [...news].filter(([id]) => opened || isOld(readAt.get(id))).slice(0, 5);
    if ((everything || news.size > 5 || isOld(askedAt, 1800)) && (opened || isOld(askedAt, often()))) { everything = false; news.clear(); load(api, free).catch(() => { everything = true; }); return; }
    for (const [id, since] of lines) { news.delete(id); readAt.set(id, Date.now()); changed(id, since, free); }
  });
}
function hear({ detail: { id, live, all }, timeStamp }) {
  const seen = onScreen(byId('customers'));
  if (!live && seen) { changed(id, timeStamp); return; }
  if (all) everything = true; else news.set(id, timeStamp);
  if (seen) followNews();
}

function newCustomer() {
  const place = byId('cd-new');
  if (place.firstChild) { place.replaceChildren(); return; }
  const form = miniForm('Set up a new customer', [el('h3', { text: 'New customer' }), el('p', { class: 'cd-ws-sub', text: 'For somebody who gave us their details on a call or in a message. They get an email that says we set up their account.' }), el('div', { class: 'cd-fields' },
    labelled('Email', 'email', { kind: 'email', maxlength: '254', required: true }), labelled('Full name', 'name', { maxlength: '120', required: true }), labelled('Details came by', 'channel', { options: CHANNELS, value: 'whatsapp-call' }),
    labelled('Note for the team', 'note', { maxlength: '300' }))], 'Set up', async (sent) => {
    const { id, created } = await api('/api/staff/customers', { method: 'POST', data: Object.fromEntries(new FormData(sent)) });
    place.replaceChildren();
    say(feedback, created ? 'Customer set up. They got an email.' : 'This email has an account already.');
    changed(id);
    openCustomer({ id, tab: 'details' });
  }, { onCancel: () => { place.replaceChildren(); byId('cd-new-open').focus(); } });
  place.replaceChildren(form);
  form.elements.email.focus();
}

function start(staff) {
  cd.control = staff.can.has('service'); // who may open Control gets a link to it
  restore();
  const search = byId('cd-search');
  let timer = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      cd.q = search.value.trim();
      cd.others = [];
      paintList();
      // Accounts outside this list are found by the server.
      if (cd.q.length < 2 || cd.total <= cd.rows.length) return;
      const asked = cd.q;
      const answer = await api('/api/staff/candidates?' + new URLSearchParams({ q: asked })).catch(() => null);
      if (answer && asked === cd.q) { cd.others = answer.candidates; paintList(); }
    }, 200);
  });
  byId('cd-tools').addEventListener('submit', (event) => event.preventDefault());
  hang(byId('cd-filters'), byId('cd-filters-open'));
  byId('cd-show').addEventListener('change', (event) => setShow(event.target.value));
  service.addEventListener('change', () => { cd.service = service.value; refresh(); });
  lead.addEventListener('change', () => { cd.lead = lead.value; refresh(); });
  byId('cd-board-lead').addEventListener('change', ({ target }) => { cd.lead = target.value; refresh(); });
  mode.addEventListener('change', () => { cd.mode = mode.value; refresh(); });
  byId('cd-sort').addEventListener('change', (event) => { cd.sort = event.target.value; refresh(); });
  for (const view of VIEWS) byId('cd-view-' + view).addEventListener('click', () => { cd.view = view; keep(VIEW, view); refresh(); });
  byId('cd-clear').addEventListener('click', () => { Object.assign(cd, { show: 'customers', mode: '', service: '', lead: '', q: '', others: [] }); search.value = ''; refresh(); search.focus(); });
  byId('cd-new-open').addEventListener('click', newCustomer);
  byId('refresh-progress').addEventListener('click', () => { reload(); if (cd.view === 'dashboard') loadBoard(); });
  window.addEventListener('gh:customer-changed', hear);
  window.addEventListener('gh:customer-changed', ({ detail }) => { boardOld = true; followBoard(!detail.live); });
  window.addEventListener('gh:changed', ({ detail }) => {
    const runs = [...new Set((detail.runs || []).map(({ customer }) => customer))].sort().join(' '), started = runs !== atWork;
    atWork = runs;
    if (started || detail.changes.some(({ area }) => area === 'tasks')) { boardOld = true; followBoard(); }
  });
  // Somebody left the team, and their customers have another lead. That line names no customer.
  window.addEventListener('gh:changed', ({ detail }) => { if (detail.changes.some(({ area, customer, subject }) => area === 'work' && !customer && !subject)) hear({ detail: { all: true, live: true } }); });
  // Another lead, given on this page: the answer says it already.
  window.addEventListener('gh:work-changed', ({ detail: { leads } }) => {
    const now = new Map(leads.map((one) => [one.id, one.lead]));
    if (!cd.rows.some((row) => now.has(row.id))) return;
    cd.rows = cd.rows.map((row) => (now.has(row.id) ? { ...row, lead: now.get(row.id) } : row));
    keepPlace(byId('customers'), () => { paintControls(); paintList(); });
  });
  onTabOpen(byId('customers'), () => { followNews(true); if (isOld(cd.boardAt)) boardOld = true; followBoard(true); if (cd.view === 'dashboard' && !cd.board && cd.rows.length) paintBoard(); });
  window.addEventListener('gh:live', () => { followBoard(); if ((everything || news.size) && onScreen(byId('customers'))) followNews(); });
  reload(firstLoad); // Overview asks the same at the start
}

byId('cd-sort').replaceChildren(...SORTS.map(([id, label]) => el('option', { value: id, text: label })));
// For owners and admins (the 'ops' permission). A bookings teammate never asks for it, so their console shows no refused requests
// (QA 17 Dec H15); the server refuses them anyway.
whenStaffReady((staff) => { if (staff.can.has('ops')) start(staff); });
