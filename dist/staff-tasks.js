// Operations > Tasks (docs/CRM.md), after Asana and Linear: projects with progress, and tasks on a board (drag a card
// between To do, Doing, Waiting and Done), in a list, or in a calendar next to the calls, interviews and follow-ups. Filters:
// assigned to, due (overdue, today, the next 7 days, this month, no due date or custom dates), project and search, remembered on this
// device. The task sheet edits title, notes, project, assignee, due date, priority, status, checklist and the person it is about, and
// holds the comments.
// Owners and admins manage every task and project. Bookings teammates see and update their own tasks. Only an owner
// deletes. The server checks all of this on every request.
import { api, button, byId, link, refocus } from '/portal-shared.js';
import { openSheet, closeSheet, clickable } from '/dash-detail.js';
import { whenStaffReady, el, chip, say, when, dayLabel, dublinDay, shiftDay, openCustomer, openPerson, roleAddress, draggable, dropTarget } from '/staff-crm-kit.js';
import { personFace } from '/staff-animals.js';
import { choiceRow, pick } from '/staff-pick.js';
import { dismissTasks, openDue, openGive, openStatus, paintWorkBar, whose, workName } from '/staff-give.js';
import { lineMenu } from '/staff-line-menu.js';
import { cardOf, customerLine, customerList, findCustomer, foldFilters, forget, inSight, isOld, oneLine, onNews, onScreen, onTabOpen, pause, redraw, sayWhy, shared, shortList, shortWhen, stopLine, timeOf } from '/staff-desk.js';

const STATUS = [['todo', 'To do'], ['doing', 'Doing'], ['waiting', 'Waiting'], ['done', 'Done']];
const STATUS_LABEL = Object.fromEntries(STATUS);
const PRIORITY = [['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']];
const PRIORITY_LABEL = Object.fromEntries(PRIORITY);
const PRIORITY_TONE = { high: 'warn', urgent: 'bad' };
const PROJECT_STATUS = [['active', 'Active'], ['paused', 'Paused'], ['done', 'Done']];
const PROJECT_LABEL = Object.fromEntries(PROJECT_STATUS);
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');

const tasks = {
  board: byId('task-board'), table: byId('task-table'), rows: byId('task-rows'), feedback: byId('task-feedback'), counts: byId('task-counts'),
  projects: byId('task-projects'), projectFeedback: byId('project-feedback'), refresh: byId('refresh-tasks'), add: byId('new-task'),
  addProject: byId('new-project'), filters: byId('task-filters'), who: byId('task-who'), due: byId('task-due'), project: byId('task-project'),
  dueCustom: byId('task-due-custom'), dueFrom: byId('task-due-from'), dueTo: byId('task-due-to'),
  search: byId('task-search'), views: byId('task-views'), tab: document.querySelector('#staff-tabs a[href="#tasks"]'),
  bar: byId('task-bar'), ticked: new Set(), data: null, view: 'board', ticket: 0, started: false, me: null, askedAt: 0, drawn: false, countFilters: null,
};

// created: the confirmation for a new task, so Messages and the leads board can show it when the task was made there.
const notify = (created = '') => document.dispatchEvent(new CustomEvent('gh:task-saved', { detail: { created } }));
const nameOf = (email) => !email ? 'Not assigned' : email === tasks.data?.me ? 'You' : workName(email);
// Who does it: its own person, else the lead of its customer, else who covers one of them. What is done stays with its own person.
const whoHas = (task) => !task.person || task.status === 'done' ? nameOf(task.assignee) : task.person === tasks.data?.me ? whose(task).replace(workName(task.person), 'You') : whose(task);
const late = (task) => Boolean(task.dueOn) && task.status !== 'done' && task.dueOn < dublinDay();
// What is due first stands first, on the same day the most urgent, and what has no date comes last. Done tasks follow, the latest on top.
// The server's order was the order they were made in, with a moved task at the end of its column (QA 23 Dec 2026).
const urgency = (task) => PRIORITY.findIndex(([key]) => key === task.priority);
const byDue = (a, b) => Number(a.status === 'done') - Number(b.status === 'done')
  || (a.status === 'done' ? (b.doneAt || '').localeCompare(a.doneAt || '') : (a.dueOn || '9999').localeCompare(b.dueOn || '9999') || urgency(b) - urgency(a));

// Colour is for what needs someone now: overdue, due today, high or urgent. The rest of a task is plain words.
const dueChip = (task) => late(task) ? chip('Overdue, ' + shortWhen(task.dueOn), 'bad')
  : task.dueOn && task.status !== 'done' && task.dueOn === dublinDay() ? chip('Due today', 'warn') : null;
const priorityChip = (task) => ['high', 'urgent'].includes(task.priority) ? chip(PRIORITY_LABEL[task.priority], PRIORITY_TONE[task.priority]) : null;

function select(name, choices, value) {
  const input = el('select', { name }, choices.map(([key, label]) => el('option', { value: key, text: label })));
  input.value = choices.some(([key]) => key === value) ? value : choices[0][0];
  return input;
}

// The Due choice in words for the count line: "due today", "no due date", "due from Mon 1 Dec to Sat 6 Dec".
function dueWords() {
  const t = tasks;
  if (t.due.value !== 'custom') return t.due.value ? t.due.selectedOptions[0].textContent.toLowerCase() : '';
  const [from, to] = [t.dueFrom.value, t.dueTo.value];
  if (from && from === to) return 'due on ' + dayLabel(from);
  return from || to ? 'due ' + [from ? 'from ' + dayLabel(from) : '', to ? (from ? 'to ' : 'by ') + dayLabel(to) : ''].filter(Boolean).join(' ') : '';
}

function saveFilters() {
  const t = tasks;
  try {
    localStorage.setItem('gh-crm-tasks', JSON.stringify({ who: t.who.value, due: t.due.value, from: t.dueFrom.value, to: t.dueTo.value,
      project: t.project.value, view: t.view, span: cal.span, kind: cal.kind }));
  } catch { /* private mode */ }
}

// ---------- Loading and painting ----------
// news: read by itself (onNews). An answer that says the same is not drawn again, none is drawn while somebody is at work, and a failure is not told.
async function loadTasks({ news = null } = {}) {
  const t = tasks;
  const ticket = ++t.ticket;
  const query = new URLSearchParams();
  if (t.me.can.has('tasks-all') && t.who.value) query.set('assignee', t.who.value);
  if (t.due.value) query.set('due', t.due.value);
  if (t.due.value === 'custom') {
    if (t.dueFrom.value) query.set('from', t.dueFrom.value);
    if (t.dueTo.value) query.set('to', t.dueTo.value);
  }
  if (t.project.value) query.set('project', t.project.value);
  const search = t.search.value.trim();
  if (search) query.set('q', search);
  t.askedAt = Date.now();
  const resume = pause(t.refresh);
  t.board.setAttribute('aria-busy', 'true');
  try {
    const data = await api('/api/staff/tasks?' + query);
    if (ticket !== t.ticket || (news && !news())) return null;
    const text = JSON.stringify(data);
    if (news && t.data && text === t.text) return data;
    t.text = text;
    t.data = data;
    const asked = [t.who.value, t.project.value];
    fillChoices(data);
    // A saved teammate or project that is gone falls back to everyone or all projects, and the list loads again.
    if (asked[0] !== t.who.value || asked[1] !== t.project.value) {
      saveFilters();
      return loadTasks();
    }
    // A load error from earlier filters (say, a start date after the end date) goes once the list loads again.
    // Messages about a change just made stay.
    if (t.failed) say(t.feedback, '');
    t.failed = false;
    paint();
    return data;
  } catch (error) {
    if (ticket !== t.ticket || news) return null;
    // As in Messages: nothing from the earlier filters stays on screen under filters that did not load.
    t.failed = true;
    t.askedAt = 0;
    t.data = null;
    t.counts.textContent = '';
    t.board.replaceChildren();
    t.rows.replaceChildren();
    cal.ticket++;
    cal.days?.replaceChildren();
    if (cal.note) say(cal.note, '');
    say(t.feedback, error.message, true);
    return null;
  } finally {
    if (ticket === t.ticket) {
      resume();
      t.board.removeAttribute('aria-busy');
    }
  }
}

// Project and teammate choices come from the server, so they always match what it accepts.
function fillChoices(data) {
  const t = tasks;
  const keep = (input, choices) => {
    const current = input.value;
    input.replaceChildren(...choices.map(([value, label]) => el('option', { value, text: label })));
    input.value = choices.some(([value]) => value === current) ? current : choices[0][0];
  };
  keep(t.project, [['', 'All projects'], ...data.projects.map((project) => [project.id, project.name])]);
  keep(t.who, [['', 'Everyone'], ['me', 'Me'], ...data.team.filter((person) => person.email !== data.me).map((person) => [person.email, person.email])]);
  t.countFilters();
}

// Board, list or calendar: which one shows, and which button is pressed.
function showView() {
  const t = tasks;
  t.board.hidden = t.view !== 'board';
  t.table.hidden = t.view !== 'list';
  cal.box.hidden = t.view !== 'calendar';
  byId('task-drag').hidden = t.view !== 'board';
  for (const choice of t.views.querySelectorAll('button')) choice.setAttribute('aria-pressed', String(choice.dataset.view === t.view));
}

function paint() {
  const t = tasks;
  const data = t.data;
  const shown = data.tasks.sort(byDue);
  const open = shown.filter((task) => task.status !== 'done');
  const range = dueWords();
  t.counts.textContent = [plural(open.length, 'open task') + (range ? ' ' + range : ''), data.counts.mine + ' for you',
    // Managers' overdue count covers everyone's tasks (crmListTasks), whatever the filters show, so it says so.
    data.counts.overdue ? data.counts.overdue + ' overdue' + (data.canManage ? ' across the team' : '') : 'nothing overdue'].join(' · ');
  if (t.tab) {
    let badge = t.tab.querySelector('.s-count');
    if (!badge) t.tab.append(badge = el('span', { class: 's-count' }));
    badge.hidden = !data.counts.mine;
    badge.textContent = data.counts.mine > 99 ? '99+' : String(data.counts.mine);
    t.tab.setAttribute('aria-label', data.counts.mine ? 'Tasks, ' + data.counts.mine + ' open for you' : 'Tasks');
  }
  // The menu needs the number only. The board, or the calendar with its own question to the server, waits until the tab is open.
  t.drawn = onScreen(t.board);
  if (!t.drawn) return;
  showView();
  for (const id of t.ticked) if (t.view !== 'list' || !open.some((task) => task.id === id)) t.ticked.delete(id);
  paintBar();
  if (t.view === 'board') paintBoard(shown);
  else if (t.view === 'calendar') paintCalendar();
  else paintList(shown);
  paintProjects(data.projects);
}

// A task as staff-give.js knows a piece of work, and its menu (staff-line-menu.js), the same as in My work.
const asWork = (task) => ({ kind: 'task', id: task.id, own: task.assignee, lead: task.lead, person: task.person, due: task.dueOn, title: task.title, version: task.updatedAt });
const menuOf = (task) => (task.status === 'done' ? null : lineMenu('More for ' + task.title, () => ({ item: asWork(task), title: task.title, about: [whoHas(task), task.dueOn ? 'due ' + dayLabel(task.dueOn) : ''].filter(Boolean).join(' · '),
  main: [['done', 'Done', () => moveTask(task, 'done')], ['open', 'Open', () => openTask(task.id)]], status: [task.status, (to) => moveTask(task, to)],
  more: task.customerId && tasks.me.can.has('ops') ? [['person', 'Open customer', () => openCustomer({ id: task.customerId })]] : [],
  dismiss: /^mail-[0-9a-f]{32}$/.test(task.id) ? null : () => dismissTasks([asWork(task)]) })));
function taskCard(task) {
  const total = task.checklist.length;
  const ticked = task.checklist.filter((item) => item.done).length;
  const due = dueChip(task);
  const priority = priorityChip(task);
  const card = el('li', { class: 'crm-card' + (late(task) ? ' is-late' : ''), 'data-id': task.id },
    el('div', { class: 'tk-top' }, el('h4', { text: task.title }), menuOf(task)),
    el('div', { class: 'pf-line' }, task.person || task.assignee ? personFace(task.person || task.assignee) : null, oneLine([whoHas(task), task.projectName, !due && task.dueOn ? 'due ' + dayLabel(task.dueOn) : '', task.priority === 'low' ? 'low priority' : '',
      total ? ticked + ' of ' + total + ' done' : '', task.commentCount ? plural(task.commentCount, 'comment') : ''])),
    due || priority ? el('div', { class: 'crm-chips' }, due, priority) : null);
  draggable(card, 'task:' + task.id);
  return clickable(card, () => openTask(task.id), 'Open task ' + task.title);
}

function paintBoard(list) {
  const t = tasks;
  const filtered = [t.search.value.trim(), t.who.value, t.due.value, t.project.value].some(Boolean);
  redraw(t.board, ...STATUS.map(([status, label]) => {
    const rows = list.filter((task) => task.status === status);
    const column = el('ul', { class: 'crm-cards', 'aria-label': label },
      rows.length ? shortList(rows.map(taskCard), 'tasks ' + status, 6) : el('li', { class: 'crm-none', text: status === 'done' && !filtered ? 'Nothing done in the last 30 days' : 'No tasks here' }));
    dropTarget(column, 'task', (id) => {
      const task = t.data.tasks.find((row) => row.id === id);
      if (task && task.status !== status) moveTask(task, status);
    });
    return el('section', { class: 'crm-col', 'data-stage': status }, el('h3', {}, label, el('span', { class: 'crm-col-count', text: String(rows.length) })), column);
  }));
}

// The ticked tasks of the list, for who gives work to others. What was given is not ticked any more.
function paintBar() {
  const t = tasks;
  const chosen = t.data.tasks.filter((task) => t.ticked.has(task.id)).map(asWork);
  const change = async (menu, button) => { const answer = await menu(button, chosen); for (const { id } of answer?.changed || []) t.ticked.delete(id); showTicks(); };
  paintWorkBar(t.bar, chosen.length, [['Give to', (button) => change(openGive, button)], ['Due day', (button) => change(openDue, button)], ['Status', (button) => change(openStatus, button)], ['Dismiss', (button) => change((_, some) => dismissTasks(some), button)],
    ['Choose all', () => { for (const box of t.rows.querySelectorAll('tr:not([hidden]) .wk-tick input')) t.ticked.add(box.closest('tr').dataset.id); showTicks(); }]],
  { clear: () => { t.ticked.clear(); showTicks(); }, home: () => t.rows.querySelector('.wk-tick input') || t.refresh });
}
function showTicks() {
  for (const box of tasks.rows.querySelectorAll('.wk-tick input')) box.checked = tasks.ticked.has(box.closest('tr').dataset.id);
  if (tasks.data) paintBar();
}
const tickOf = (task) => (tasks.data.canManage && task.status !== 'done' ? el('label', { class: 'wk-tick' }, el('input', { type: 'checkbox', checked: tasks.ticked.has(task.id), 'aria-label': 'Choose ' + task.title,
  onchange: ({ target }) => { if (target.checked) tasks.ticked.add(task.id); else tasks.ticked.delete(task.id); paintBar(); } })) : null);

function paintList(list) {
  const t = tasks;
  redraw(t.rows, ...(list.length ? list.map((task) => clickable(el('tr', { class: late(task) ? 'is-late' : null, 'data-id': task.id },
    // data-label names each cell on a phone, where the rows stack as small cards (staff-crm.css).
    el('th', { scope: 'row' }, el('div', { class: 'wk-named' }, tickOf(task), el('span', { text: task.title }), menuOf(task))), el('td', { 'data-label': 'Project', text: task.projectName || '' }),
    el('td', { 'data-label': 'Assigned to', text: whoHas(task) }), el('td', { 'data-label': 'Due' }, dueChip(task) || dayLabel(task.dueOn)),
    // Most tasks have the normal priority, so a phone leaves it out.
    el('td', { 'data-label': 'Priority', class: task.priority === 'normal' ? 'is-usual' : null }, priorityChip(task) || PRIORITY_LABEL[task.priority]),
    el('td', { 'data-label': 'Status', text: STATUS_LABEL[task.status] })), () => openTask(task.id), 'Open task ' + task.title))
    : [el('tr', {}, el('td', { colspan: '6', text: 'No tasks match these filters.' }))]));
}

// ---------- The calendar ----------
// Tasks with a due date and, for owners and admins, the calls, interviews and follow-ups of the same days (/api/staff/calendar). The bar
// above the days is made once and only its words change, so a button keeps the focus and a screen reader hears the new dates.
const PERIOD = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
const ENTRIES = [['all', 'Everything'], ['tasks', 'Tasks'], ['bookings', 'Calls'], ['interviews', 'Interviews'], ['followUps', 'Follow-ups']];
const cal = { box: byId('task-calendar'), day: '', span: 'week', kind: 'all', ticket: 0, title: null, note: null, days: null };
const inWords = (day, parts) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { ...parts, timeZone: 'UTC' });

// The days on screen: one day, the week from Monday, or a whole month. skip: the empty places before the first of a month, so that each
// weekday has a column of its own.
function calendarDays() {
  const day = cal.day || dublinDay();
  const weekday = (value) => (new Date(value + 'T12:00:00Z').getUTCDay() + 6) % 7;
  if (cal.span === 'day') return { from: day, to: day, skip: 0 };
  if (cal.span === 'month') {
    const first = day.slice(0, 8) + '01';
    return { from: first, to: shiftDay(shiftDay(first, 31).slice(0, 8) + '01', -1), skip: weekday(first) };
  }
  const monday = shiftDay(day, -weekday(day));
  return { from: monday, to: shiftDay(monday, 6), skip: 0 };
}

// "Wednesday 23 December 2026", "21 to 27 December 2026", "28 December 2026 to 3 January 2027", "December 2026".
function daysInWords({ from, to }) {
  if (cal.span === 'month') return inWords(from, { month: 'long', year: 'numeric' });
  if (from === to) return inWords(from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const start = { day: 'numeric' };
  if (from.slice(0, 7) !== to.slice(0, 7)) start.month = 'long';
  if (from.slice(0, 4) !== to.slice(0, 4)) start.year = 'numeric';
  return inWords(from, start) + ' to ' + inWords(to, { day: 'numeric', month: 'long', year: 'numeric' });
}

function calendarBar() {
  const step = (text, day) => el('button', { type: 'button', class: 'button secondary compact', text, onclick: () => { cal.day = day(calendarDays()); paintCalendar(); } });
  // The first day of the days before or after, so changing from a month to a week shows the first week of that month. Back at the days
  // with today in them it is today again: from the week of 28 December to 3 January, a month on 1 January is January.
  const next = (day) => {
    cal.day = day;
    const { from, to } = calendarDays();
    return from <= dublinDay() && dublinDay() <= to ? '' : from;
  };
  const choice = (label, key, choices) => {
    const input = select(key, choices, cal[key]);
    input.addEventListener('change', () => { cal[key] = input.value; saveFilters(); paintCalendar(); });
    return el('label', {}, label, input);
  };
  cal.title = el('strong', { class: 'crm-cal-title', role: 'status' });
  cal.note = el('p', { class: 'crm-counts', role: 'status', hidden: true });
  cal.days = el('ol', { class: 'crm-cal' });
  cal.box.replaceChildren(el('div', { class: 'crm-toolbar crm-cal-bar' },
    el('div', { class: 'crm-cal-steps' }, step('Previous', ({ from }) => next(shiftDay(from, -1))), step('Today', () => ''), step('Next', ({ to }) => next(shiftDay(to, 1)))),
    cal.title, choice('Period', 'span', PERIOD), tasks.me.can.has('ops') ? choice('Show', 'kind', ENTRIES) : null), cal.note, cal.days);
}

// One entry. order: its place in the day: calls and interviews by the clock, then what is late, the other tasks, the follow-ups. Its name
// is a button (run) or a link (href), and the whole box belongs to it (.crm-cal-open::after in staff-crm.css).
const calendarEntry = ({ day, order, kind, id, title, about, state = '', run, href }) => ({ id, day, order,
  item: el('li', { class: 'crm-cal-entry' + (state ? ' is-' + state : ''), 'data-kind': kind },
    el(run ? 'button' : 'a', { ...(run ? { type: 'button', onclick: run } : { href }), class: 'crm-cal-open', 'data-id': id, title: title + ' · ' + about, text: title }),
    el('p', { class: 'crm-meta', text: about }), state === 'late' ? chip('Overdue', 'bad') : null) });

const taskEntry = (task) => calendarEntry({ day: task.dueOn, order: late(task) ? '1' : task.status === 'done' ? '4' : '2', kind: 'task', id: task.id,
  title: task.title, about: whoHas(task) + ' · ' + STATUS_LABEL[task.status].toLowerCase(), state: late(task) ? 'late' : task.status === 'done' ? 'done' : '',
  run: () => openTask(task.id) });

function otherEntries({ bookings, interviews, followUps = [], offers = [] }) {
  const wanted = (kind, list) => (['all', kind].includes(cal.kind) ? list : []);
  const timed = (item, entry) => (Number.isFinite(Date.parse(item.startsAt)) ? [calendarEntry({ ...entry, id: item.id, day: dublinDay(new Date(item.startsAt)),
    order: '0' + new Date(item.startsAt).toISOString(), title: timeOf(item.startsAt) + ' ' + entry.title })] : []);
  // An application opens the window of its customer on that role, or the pipeline when the server does not say whose it is.
  const place = (item) => (item.candidateId ? { run: () => openCustomer({ id: item.candidateId, tab: 'jobs', job: item.id }) } : { href: '#pipeline' });
  return [
    // A call opens the message it was booked with: how to join it and how to cancel it stand there (staff-crm.js).
    ...wanted('bookings', bookings).flatMap((item) => timed(item, { kind: 'booking', title: item.name,
      about: (item.kind === 'session' ? '1-on-1 session' : 'Intro call') + ' · ' + (item.durationMin || 30) + ' min',
      run: () => document.dispatchEvent(new CustomEvent('gh:open-message', { detail: { id: item.enquiryId, name: item.name } })) })),
    ...wanted('interviews', interviews).flatMap((item) => timed(item, { kind: 'interview', title: item.company + ' · ' + item.role, about: 'Interview · ' + item.customer, ...place(item) })),
    ...wanted('followUps', followUps).map((item) => calendarEntry({ day: item.dueOn, order: '3', kind: 'follow-up', id: item.id, title: item.company + ' · ' + item.role,
      about: 'Follow up · ' + item.customer, ...place(item) })),
    ...wanted('followUps', offers).map((item) => calendarEntry({ day: item.dueOn, order: '1', kind: 'offer', id: item.id, title: item.company + ' · ' + item.role,
      about: 'Last day to answer the offer · ' + item.customer, state: item.dueOn < dublinDay() ? 'late' : '', ...place(item) })),
  ];
}

function drawDays(entries) {
  const { from, to, skip } = calendarDays();
  const today = dublinDay();
  const days = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const list = entries.filter((entry) => entry.day === day).sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)).map((entry) => entry.item);
    days.push(el('li', { class: 'crm-cal-day' + (list.length ? '' : ' is-empty') + (day === today ? ' is-today' : '') },
      el('h3', {}, el('time', { datetime: day, 'aria-current': day === today ? 'date' : null },
        el('span', { class: 'crm-cal-weekday', text: inWords(day, { weekday: 'short' }) }), ' ', el('span', { class: 'crm-cal-number', text: String(Number(day.slice(8))) }))),
      list.length ? el('ul', { class: 'crm-cal-entries' }, shortList(list, 'calendar ' + day, cal.span === 'month' ? 3 : 5)) : null));
  }
  // The first row of a month names the weekdays for the rows under it, so its empty places have a name too.
  const blanks = Array.from({ length: skip }, (_, index) => el('li', { class: 'crm-cal-blank', 'aria-hidden': 'true' },
    el('span', { class: 'crm-cal-weekday', text: inWords(shiftDay(from, index - skip), { weekday: 'short' }) })));
  cal.days.dataset.span = cal.span;
  redraw(cal.days, ...blanks, ...days);
}

function paintCalendar() {
  if (!cal.days) calendarBar();
  const range = calendarDays();
  const words = daysInWords(range);
  if (cal.title.textContent !== words) cal.title.textContent = words;
  const own = (['all', 'tasks'].includes(cal.kind) && tasks.data?.tasks || []).filter((task) => task.dueOn && task.dueOn >= range.from && task.dueOn <= range.to).map(taskEntry);
  drawDays(own);
  const ticket = ++cal.ticket;
  const none = 'Nothing in these days.';
  if (!tasks.me.can.has('ops') || cal.kind === 'tasks') return say(cal.note, own.length ? '' : none);
  say(cal.note, 'Loading calls and interviews…');
  shared('/api/staff/calendar?' + new URLSearchParams({ from: range.from, to: range.to })).then((answer) => {
    if (cal.ticket !== ticket) return;
    // The task to answer an offer and the offer stand on the same day: the offer is shown.
    const offered = new Set((answer.offers || []).map((item) => 'offer-' + item.id));
    const entries = [...own.filter((entry) => !offered.has(entry.id)), ...otherEntries(answer)];
    drawDays(entries);
    say(cal.note, entries.length ? 'Irish time. The filters above are for tasks only.' : none);
  }).catch((error) => { if (cal.ticket === ticket) say(cal.note, 'Calls and interviews could not load. ' + error.message, true); });
}

function paintProjects(projects) {
  const t = tasks;
  t.projects.replaceChildren(...(projects.length ? projects.map((project) => {
    const card = el('li', { class: 'crm-project' + (project.status === 'done' ? ' is-done' : '') },
      // Active is what a project usually is, so only the others say so.
      el('div', { class: 'crm-msg-head' }, el('h3', { text: project.name }), project.status === 'active' ? null : chip(PROJECT_LABEL[project.status] || project.status)),
      el('progress', { max: String(Math.max(project.total, 1)), value: String(project.done), 'aria-label': project.name + ' progress' }),
      oneLine([project.done + ' of ' + plural(project.total, 'task') + ' done', project.owner ? 'led by ' + (project.owner === tasks.data?.me ? 'you' : nameOf(project.owner)) : '',
        project.dueOn ? 'due ' + dayLabel(project.dueOn) : '']));
    return clickable(card, () => projectSheet(project), 'Open project ' + project.name);
  }) : [el('li', { class: 'crm-none', text: t.me.can.has('tasks-all') ? 'No projects yet. Add one to group tasks.' : 'No projects yet.' })]));
}

// ---------- Changes ----------
async function moveTask(task, status) {
  const t = tasks;
  const previous = { status: task.status, position: task.position };
  task.status = status;
  task.position = Date.now();
  paint();
  try {
    await api('/api/staff/tasks/' + encodeURIComponent(task.id), { method: 'PATCH', data: { status, position: task.position, updatedAt: task.updatedAt } });
    say(t.feedback, task.title + ' moved to ' + STATUS_LABEL[status] + '.');
    notify();
  } catch (error) {
    Object.assign(task, previous);
    paint();
    say(t.feedback, error.message, true);
  }
  await loadTasks();
}

async function ensureData() {
  if (!tasks.data) await loadTasks();
  return tasks.data || { tasks: [], projects: [], team: [], me: tasks.me.email, canManage: false, canDelete: false };
}

// The links in a task's notes, as buttons: an ApplyJet task names the role that waits ("…/staff#apply-queue?match=…",
// applydeskNeedsTask in server/applydesk-autopilot.mjs), and in a text box nobody can press it. A link to this console closes the sheet
// and goes there; anything else opens in a new tab.
function noteLinks(notes) {
  const found = [...new Set((notes || '').match(/https?:\/\/[^\s<>"]+/g) || [])].slice(0, 4);
  return found.map((text) => {
    let url;
    try { url = new URL(text.replace(/[.,;:)]+$/, '')); } catch { return null; }
    if (url.pathname !== '/staff') return link(url.hostname, url.href, { external: true, buttonStyle: 'secondary' });
    const tab = [...document.querySelectorAll('#staff-tabs a')].find((item) => !item.hidden && item.getAttribute('href') === url.hash.split('?')[0]);
    return tab ? button('Open in ' + (tab.querySelector('.s-tab-name') || tab).textContent, () => { closeSheet(); location.hash = url.hash; }) : null;
  }).filter(Boolean);
}

// The role a task is about, once its customer is known. Tasks have no field for it, so its link goes into the notes, where it is a button
// (noteLinks) for everybody who opens the task. Another choice takes the line of this list out again and leaves all other notes alone.
const ROLE_LINK = /\/staff#apply-queue\?match=([\w-]+)/g;
function roleOfTask(person, notes) {
  let roles = [];
  let asked;
  const line = (item) => item.role + ', ' + item.company + ': ' + location.origin + '/staff#apply-queue?match=' + encodeURIComponent(item.id);
  const box = pick('Role', 'role', { empty: 'No role', choices: () => roles.map((item) => ({ value: item.id, label: item.role, more: item.company })) });
  box.hidden = true;
  const show = async () => {
    const mine = asked = {};
    // Also a customer who is not among the newest that the list shows.
    const found = await findCustomer({ email: person.value }).then((customer) => customer && shared('/api/staff/candidates/' + encodeURIComponent(customer.id) + '/progress')).catch(() => null);
    if (asked !== mine) return; // another one was chosen meanwhile
    roles = found?.applications || [];
    // The last one: the notes of an ApplyJet task name a role above the line of this list.
    box.fill([...notes.value.matchAll(ROLE_LINK)].map(([, id]) => id).filter((id) => roles.some((item) => item.id === id)).at(-1));
    box.hidden = !roles.length;
  };
  // Notes without a line this list wrote.
  const others = () => notes.value.split('\n').filter((text) => !roles.some((item) => text === line(item)));
  person.addEventListener('change', () => { notes.value = others().join('\n'); roles = []; box.hidden = true; show(); });
  box.field.addEventListener('change', () => {
    const chosen = roles.find((item) => item.id === box.field.value);
    notes.value = [...others(), ...(chosen ? [line(chosen)] : [])].join('\n').replace(/^\n+/, '');
  });
  return { box, show };
}

// The task sheet: a new task (prefill from a message, person or lead) or an existing one with its comments.
function taskForm(data, task, comments, prefill = {}) {
  const manage = data.canManage;
  const value = task || {
    // A new task starts with the person making it, as in most CRMs; a manager can pick someone else.
    title: prefill.title || '', notes: '', status: 'todo', priority: 'normal', assignee: data.me, dueOn: '',
    projectId: prefill.projectId || '', contactEmail: prefill.contactEmail || '', checklist: [], enquiryId: prefill.enquiryId || '',
  };
  let checklist = value.checklist.map((item) => ({ text: item.text, done: item.done }));
  const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const title = el('input', { name: 'title', type: 'text', maxlength: '160', required: true, value: value.title });
  const notes = el('textarea', { name: 'notes', rows: '4', maxlength: '4000' });
  notes.value = value.notes || '';
  const status = choiceRow('Status', 'status', STATUS, value.status);
  const priority = choiceRow('Priority', 'priority', PRIORITY, value.priority);
  // A task keeps its project and person even when they are not in today's lists (a teammate whose access was removed),
  // so saving another field never clears them.
  const projects = data.projects.map((item) => [item.id, item.name]);
  if (value.projectId && !projects.some(([id]) => id === value.projectId)) projects.push([value.projectId, value.projectName || 'Current project']);
  const project = select('projectId', [['', 'No project'], ...projects], value.projectId || '');
  const people = data.team.map((person) => [person.email, person.email === data.me ? person.email + ' (you)' : person.email]);
  if (value.assignee && !people.some(([email]) => email === value.assignee)) people.push([value.assignee, value.assignee + ' (no access now)']);
  const assignee = select('assignee', manage ? [['', task?.lead ? 'The lead of the customer: ' + workName(task.lead) : 'Not assigned'], ...people] : [[data.me, data.me + ' (you)']], value.assignee || '');
  assignee.disabled = !manage;
  const due = el('input', { name: 'dueOn', type: 'date', min: '2020-01-01', max: '2100-12-31', value: value.dueOn || '' });
  // Who it is about: a customer by name, or anybody else by email address. What is saved is the address. Somebody who only applies is not told.
  const knows = tasks.me.can.has('bookings');
  let customers = [];
  const contact = pick('Customer, or another email', 'contactEmail', { value: value.contactEmail || '', own: true, maxlength: '254', empty: 'Nobody',
    choices: () => customers.map((row) => ({ value: row.email, label: row.name || row.profile?.name || row.email, more: row.name || row.profile?.name ? row.email : '' })) });
  const ofRole = roleOfTask(contact.field, notes);
  if (knows) customerList().then((list) => { customers = list; contact.fill(contact.field.value); });
  ofRole.show();

  // Checklist: on a saved task each change saves at once; on a new task it is saved with the task.
  const items = el('ul', { class: 'crm-checklist' });
  const progress = el('p', { class: 'crm-meta' });
  const newItem = el('input', { type: 'text', maxlength: '200', 'aria-label': 'New checklist item' });
  // Saves run one after another, each with the task's latest "updated" time, so quick ticks never clash. False when the last one did not work.
  let saving = Promise.resolve(true);
  const saveChecklist = () => {
    if (!task) return saving;
    saving = saving.then(async () => {
      try {
        const saved = await api('/api/staff/tasks/' + encodeURIComponent(task.id), { method: 'PATCH', data: { checklist, updatedAt: task.updatedAt } });
        task.updatedAt = saved.updatedAt;
        task.checklist = saved.checklist;
        say(feedback, 'Checklist saved.');
        notify();
        loadTasks();
        return true;
      } catch (error) {
        if (!await newer(error)) sayWhy(feedback, tasks.feedback, error);
        return false;
      }
    });
    return saving;
  };
  const drawChecklist = () => {
    // Drawn again after each tick: the keyboard stays at the same place in the list (QA 23 Dec 2026).
    const held = items.contains(document.activeElement) ? document.activeElement : null;
    const place = held && [...items.children].indexOf(held.closest('li'));
    items.replaceChildren(...checklist.map((item, index) => {
      const box = el('input', { type: 'checkbox', checked: item.done });
      box.addEventListener('change', () => { item.done = box.checked; drawChecklist(); saveChecklist(); });
      // A small × beside the text, away from "Add item", so a quick double click on "Add item" never removes the new item.
      const remove = el('button', { type: 'button', class: 'crm-x', 'aria-label': 'Remove ' + item.text, title: 'Remove', text: '×',
        onclick: () => { checklist.splice(index, 1); drawChecklist(); saveChecklist(); } });
      return el('li', { class: item.done ? 'is-done' : null }, el('label', { class: 'crm-check' }, box, el('span', { text: item.text })), remove);
    }));
    const ticked = checklist.filter((item) => item.done).length;
    progress.textContent = checklist.length ? ticked + ' of ' + checklist.length + ' done' : 'No checklist items yet.';
    if (held) (items.children[Math.min(place, checklist.length - 1)]?.querySelector(held.tagName) || newItem).focus({ preventScroll: true });
  };
  // Adds the step that is typed. Not a promise when there is none.
  const addTyped = () => {
    const text = newItem.value.trim();
    if (!text) return null;
    if (checklist.length >= 30) { say(feedback, 'A checklist can have up to 30 items.', true); return null; }
    checklist.push({ text, done: false });
    newItem.value = '';
    drawChecklist();
    return saveChecklist();
  };
  const addItem = button('Add item', () => { addTyped(); newItem.focus(); });
  newItem.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addItem.click();
  });
  drawChecklist();

  // Somebody else changed the task while this sheet was open: what they changed comes into the form, what is typed here stays. Without this the next
  // save wrote the old words back over theirs. True when both changed the same box: then the sheet says so before a save replaces theirs.
  const boxes = () => [['title', 'the title', title], ['notes', 'the notes', notes], ['status', 'the status', status], ['priority', 'the priority', priority], ['dueOn', 'the due date', due],
    ['projectId', 'the project', project, 'projectName'], ...(knows ? [['contactEmail', 'who it is about', contact.field]] : []), ...(manage ? [['assignee', 'who has it', assignee]] : [])];
  function takeNewer(fresh) {
    const both = [];
    for (const [key, words, box, label] of boxes()) {
      const was = String(task[key] || '').trim(), now = fresh[key] || '', here = String(box.value).trim();
      if (now === was || here === now) continue;
      if (here !== was) { both.push(words); continue; }
      if (box.tagName === 'SELECT' && ![...box.options].some((option) => option.value === now)) box.append(el('option', { value: now, text: fresh[label] || now }));
      if (key === 'contactEmail') contact.fill(now); else box.value = now;
    }
    Object.assign(task, fresh);
    checklist = task.checklist.map((item) => ({ text: item.text, done: item.done }));
    drawChecklist();
    showQuick();
    if (both.length) say(feedback, 'Both of you changed ' + both.join(' and ') + '. Yours is still here: saving again replaces what they wrote.', true);
    return both.length > 0;
  }
  // The save was refused because of that. False when it was something else.
  async function newer(error) {
    if (!task || error.status !== 409) return false;
    const fresh = await api('/api/staff/tasks/' + encodeURIComponent(task.id)).catch(() => null);
    if (!fresh) return false;
    if (!takeNewer(fresh.task)) say(feedback, 'Someone else changed this task. What they changed is here now, and yours is kept. Look at it and press again.', true);
    return true;
  }

  const save = el('button', { type: 'submit', class: 'button primary', text: task ? 'Save changes' : 'Create task' });
  const actions = el('div', { class: 'portal-actions' }, save);
  // The change that is made most, in one press and with whatever else was changed here. On a phone a card cannot be dragged.
  const quick = task ? button('Mark done', async () => {
    // This closes the sheet, so a comment that is typed and not added yet goes first.
    if (task.status !== 'done' && !await talk.send(quick)) return;
    status.value = task.status === 'done' ? 'todo' : 'done';
    if (!await store()) { status.value = task.status; return; }
    if (task.status !== 'done') return;
    close();
    say(tasks.feedback, 'Done: ' + task.title + '.');
  }) : null;
  // Nobody has to do it any more. A typed comment goes first here too, and Undo opens it again.
  const drop = task && !/^mail-[0-9a-f]{32}$/.test(task.id) ? button('Dismiss', async () => {
    if (!await talk.send(drop)) return;
    if (!(await dismissTasks([asWork(task)]))?.changed.length) return;
    close();
    loadTasks();
  }) : null;
  const close = () => { if (inSight(form)) closeSheet(); };
  // Who the task is about and where its notes point, above everything that can be changed.
  const about = el('div', { class: 'crm-about' });
  const drawAbout = () => {
    about.replaceChildren(...[task.contactEmail ? stopLine(task.contactEmail) : null, el('div', { class: 'portal-actions' }, quick, drop,
      task.customerId && task.roleId && tasks.me.can.has('ops') ? link('Open the role', roleAddress(task.customerId, task.roleId), { buttonStyle: 'secondary' }) : null,
      task.contactEmail ? button('Person and history', () => openPerson(task.contactEmail)) : null, noteLinks(task.notes)),
    task.customerId || task.contactEmail ? customerLine({ id: (tasks.me.can.has('ops') && task.customerId) || '', email: task.contactEmail || '' }) : null].filter(Boolean));
  };
  const showQuick = () => { quick.textContent = task.status === 'done' ? 'Open again' : 'Mark done'; if (drop) drop.hidden = task.status === 'done'; };
  if (task) { showQuick(); drawAbout(); }
  if (task && data.canDelete) {
    const remove = button('Delete task', async () => {
      if (!window.confirm('Delete this task and its comments? This cannot be undone.')) return;
      try {
        await api('/api/staff/tasks/' + encodeURIComponent(task.id), { method: 'DELETE' });
        close();
        say(tasks.feedback, 'Task deleted.');
        notify();
        loadTasks();
      } catch (error) {
        sayWhy(feedback, tasks.feedback, error);
        refocus(remove, feedback, true);
      }
    });
    remove.classList.add('ct-danger');
    actions.append(remove);
  }
  const form = el('form', { class: 'portal-form crm-task-form', novalidate: true },
    el('label', {}, 'Title', title),
    status, priority,
    el('div', { class: 'fields-2' }, el('label', {}, 'Assigned to', assignee), el('label', {}, 'Due date', due)),
    el('div', { class: 'fields-2' }, el('label', {}, 'Project', project), knows ? contact : null),
    ofRole.box,
    el('label', {}, 'Notes', notes),
    el('fieldset', { class: 'crm-fieldset' }, el('legend', { text: 'Checklist' }), progress, items,
      el('div', { class: 'crm-inline' }, newItem, addItem)),
    actions, feedback);
  // Saves what is in the form. True when the server has it.
  async function store() {
    if (!title.value.trim()) {
      say(feedback, 'Give the task a title.', true);
      title.focus();
      return false;
    }
    const fields = { title: title.value.trim(), notes: notes.value.trim(), status: status.value, priority: priority.value, dueOn: due.value || null,
      projectId: project.value || null, ...(knows ? { contactEmail: contact.field.value.trim() || null } : {}) };
    if (manage) fields.assignee = assignee.value || null;
    const step = addTyped(); // typed, and "Add item" not pressed yet
    const resume = pause(...[save, quick].filter(Boolean));
    let created = '';
    let refused = false;
    try {
      const stepped = await saving;
      if (step && !stepped) { refused = true; return false; }
      if (task) {
        const before = { title: task.title, notes: task.notes || '', status: task.status, priority: task.priority, dueOn: task.dueOn || null,
          projectId: task.projectId || null, contactEmail: task.contactEmail || null, assignee: task.assignee || null };
        const changes = Object.fromEntries(Object.entries(fields).filter(([key, next]) => (next ?? null) !== (before[key] ?? null)));
        if (!Object.keys(changes).length) {
          if (!step) say(feedback, 'Nothing to save.');
          return true;
        }
        const saved = await api('/api/staff/tasks/' + encodeURIComponent(task.id), { method: 'PATCH', data: { ...changes, updatedAt: task.updatedAt } });
        Object.assign(task, saved);
        if (inSight(form)) document.getElementById('d-sheet-title').textContent = saved.title;
        showQuick();
        if ('contactEmail' in changes || 'notes' in changes) drawAbout();
        say(feedback, 'Task saved.');
      } else {
        const made = await api('/api/staff/tasks', { method: 'POST', data: { ...fields, checklist, enquiryId: value.enquiryId || null } });
        close();
        created = 'Task created: ' + made.title + (made.assignee && made.assignee !== data.me ? '. ' + workName(made.assignee) + ' has it in My work.' : '.');
        say(tasks.feedback, created);
      }
      notify(created);
      loadTasks();
      return true;
    } catch (error) {
      refused = true;
      if (!await newer(error)) sayWhy(feedback, tasks.feedback, error);
      return false;
    } finally {
      resume(refused ? feedback : null);
    }
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); store(); });
  const talk = task ? commentsBox(task, comments, takeNewer) : null;
  return task ? [about, form, talk.box] : [form];
}

function commentsBox(task, comments, takeNewer) {
  const item = (comment) => el('li', {}, el('p', { class: 'crm-meta', text: nameOf(comment.author) + ' · ' + when(comment.createdAt) }), el('p', { text: comment.body }));
  const list = el('ol', { class: 'crm-comments' }, comments.length ? comments.map(item) : el('li', { class: 'crm-none', text: 'No comments yet.' }));
  const text = el('textarea', { rows: '3', maxlength: '2000' });
  const post = el('button', { type: 'submit', class: 'button secondary', text: 'Add comment' });
  const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const form = el('form', { class: 'portal-form' }, el('label', {}, 'New comment', text), post, feedback);
  form.addEventListener('submit', (event) => { event.preventDefault(); if (text.value.trim()) send(post); else text.focus(); });
  // Adds the comment that is typed. True when none is left and nobody else changed the same box, so the sheet can close. pressed: the button that asked for it.
  async function send(pressed) {
    if (post.disabled) return false;
    const body = text.value.trim();
    if (!body) return true;
    const resume = pause(...new Set([post, pressed]));
    let refused = false;
    try {
      await api('/api/staff/tasks/' + encodeURIComponent(task.id) + '/comments', { method: 'POST', data: { body } });
      // A comment changes the task's "updated" time, so the sheet takes the fresh task before the next save, with what somebody else changed in it.
      const fresh = await api('/api/staff/tasks/' + encodeURIComponent(task.id));
      if (takeNewer(fresh.task)) refused = true;
      list.replaceChildren(...fresh.comments.map(item));
      text.value = '';
      say(feedback, 'Comment added.');
      loadTasks();
    } catch (error) {
      refused = true;
      sayWhy(feedback, tasks.feedback, error);
    } finally {
      resume(refused ? feedback : null);
    }
    return !refused;
  }
  return { box: el('section', { class: 'crm-comments-box' }, el('h3', { text: 'Comments' }), list, form), send };
}

// The task of an address (#tasks?task=). The address stays while its sheet is open, and a way to another screen closes the sheet.
const linkedTask = () => (location.hash.startsWith('#tasks?') ? new URLSearchParams(location.hash.split('?')[1]).get('task') || '' : '');
let fromLink = '';
function followTask() {
  const id = linkedTask();
  if (id === fromLink) return;
  if (fromLink) closeSheet();
  if (id) { fromLink = id; openTask(id); }
}
async function openTask(id) {
  const body = el('div', {}, el('p', { class: 'crm-meta', text: 'Loading…' }));
  // After a change the card this sheet was opened from is gone, and a new one has its place: that one gets the focus.
  const opener = document.activeElement;
  const shown = { board: tasks.board, list: tasks.rows, calendar: cal.box }[tasks.view];
  openSheet({ kicker: 'Task', title: 'Task', body, closed: () => {
    if (linkedTask() === id) history.replaceState(history.state, '', location.pathname + location.search + '#tasks');
    fromLink = '';
    if (!opener?.isConnected && onScreen(shown)) cardOf(shown, id)?.focus({ preventScroll: true });
  } });
  try {
    const [data, result] = await Promise.all([ensureData(), api('/api/staff/tasks/' + encodeURIComponent(id))]);
    if (!body.isConnected) return;
    document.getElementById('d-sheet-title').textContent = result.task.title;
    const { task } = result;
    const facts = el('p', { class: 'crm-meta', text: ['Created ' + when(task.createdAt) + ' by ' + nameOf(task.createdBy), task.givenBy && task.givenBy !== task.assignee && task.givenBy !== task.createdBy ? 'given by ' + nameOf(task.givenBy) : '', task.doneAt ? 'done ' + when(task.doneAt) + (task.doneBy ? ' by ' + nameOf(task.doneBy) : '') : ''].filter(Boolean).join(' · ') });
    body.replaceChildren(facts, ...taskForm(data, task, result.comments));
  } catch (error) {
    if (body.isConnected) body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': true, role: 'alert', text: error.status === 404 ? 'This task is not here any more. It was deleted, or it belongs to somebody else.' : error.message }));
  }
}

async function newTaskSheet(prefill = {}) {
  const data = await ensureData();
  openSheet({ kicker: prefill.contactEmail ? 'For ' + prefill.contactEmail : 'Tasks', title: 'New task', body: taskForm(data, null, [], prefill) });
  document.querySelector('.d-sheet input[name="title"]')?.focus();
}

// ---------- Projects ----------
function projectSheet(project) {
  const data = tasks.data;
  const manage = data?.canManage;
  const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  // All of them: the other filters go, and so does the calendar, which has no place for a task without a date.
  const show = button('Show its tasks', () => {
    const t = tasks;
    t.project.value = project.id;
    t.search.value = t.due.value = t.who.value = '';
    t.dueCustom.hidden = true;
    if (t.view === 'calendar') t.view = 'board';
    saveFilters();
    closeSheet();
    loadTasks();
  });
  const body = [el('p', { class: 'crm-meta', text: project ? project.done + ' of ' + plural(project.total, 'task') + ' done' : 'Group related tasks and follow their progress.' })];
  if (project?.description && !manage) body.push(el('p', { text: project.description }));
  if (project) body.push(el('div', { class: 'crm-about' }, el('div', { class: 'portal-actions' }, show)));
  if (manage) {
    const name = el('input', { name: 'name', type: 'text', maxlength: '80', required: true, value: project?.name || '' });
    const description = el('textarea', { name: 'description', rows: '3', maxlength: '2000' });
    description.value = project?.description || '';
    const leads = data.team.map((person) => [person.email, person.email]);
    if (project?.owner && !leads.some(([email]) => email === project.owner)) leads.push([project.owner, project.owner + ' (no access now)']);
    const owner = select('owner', [['', 'No lead'], ...leads], project?.owner || '');
    const status = select('status', PROJECT_STATUS, project?.status || 'active');
    const due = el('input', { name: 'dueOn', type: 'date', min: '2020-01-01', max: '2100-12-31', value: project?.dueOn || '' });
    const save = el('button', { type: 'submit', class: 'button primary', text: project ? 'Save project' : 'Create project' });
    const actions = el('div', { class: 'portal-actions' }, save);
    if (project && data.canDelete) {
      const remove = button('Delete project', async () => {
        if (!window.confirm('Delete this project? Its tasks stay, without a project.')) return;
        try {
          await api('/api/staff/projects/' + encodeURIComponent(project.id), { method: 'DELETE' });
          if (tasks.project.value === project.id) tasks.project.value = '';
          close();
          say(tasks.projectFeedback, 'Project deleted. Its tasks are kept.');
          loadTasks();
        } catch (error) {
          sayWhy(feedback, tasks.projectFeedback, error);
          refocus(remove, feedback, true);
        }
      });
      remove.classList.add('ct-danger');
      actions.append(remove);
    }
    const form = el('form', { class: 'portal-form crm-task-form', novalidate: true }, el('label', {}, 'Name', name), el('label', {}, 'Description', description),
      el('div', { class: 'fields-2' }, el('label', {}, 'Lead', owner), el('label', {}, 'Status', status)), el('label', {}, 'Due date', due), actions, feedback);
    const close = () => { if (inSight(form)) closeSheet(); };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!name.value.trim()) {
        say(feedback, 'Give the project a name.', true);
        return name.focus();
      }
      const fields = { name: name.value.trim(), description: description.value.trim(), owner: owner.value || null, status: status.value, dueOn: due.value || null };
      // An edit sends only what changed, so a lead who has since lost access stays unless someone picks another.
      const data = project ? Object.fromEntries(Object.entries(fields).filter(([key, next]) => (next ?? null) !== ((key === 'description' ? project.description || '' : project[key]) ?? null))) : fields;
      if (project && !Object.keys(data).length) return say(feedback, 'Nothing to save.');
      // The version this sheet was opened with, so an old copy never replaces a newer one (QA 23 Dec 2026, G7).
      if (project) data.updatedAt = project.updatedAt;
      const resume = pause(save);
      let refused = false;
      try {
        await api(project ? '/api/staff/projects/' + encodeURIComponent(project.id) : '/api/staff/projects', { method: project ? 'PATCH' : 'POST', data });
        close();
        say(tasks.projectFeedback, project ? 'Project saved.' : 'Project created: ' + fields.name + '.');
        loadTasks();
      } catch (error) {
        refused = true;
        sayWhy(feedback, tasks.projectFeedback, error);
      } finally {
        resume(refused ? feedback : null);
      }
    });
    body.push(form);
  }
  openSheet({ kicker: project ? 'Project · ' + (PROJECT_LABEL[project.status] || project.status) : 'New project', title: project?.name || 'New project', body: el('div', {}, ...body) });
}

// ---------- Start ----------
function start() {
  const t = tasks;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('gh-crm-tasks') || '{}') || {}; } catch { saved = {}; }
  t.view = ['board', 'list', 'calendar'].includes(saved.view) ? saved.view : 'board';
  if (PERIOD.some(([value]) => value === saved.span)) cal.span = saved.span;
  if (t.me.can.has('ops') && ENTRIES.some(([value]) => value === saved.kind)) cal.kind = saved.kind;
  if ([...t.due.options].some((option) => option.value === saved.due)) t.due.value = saved.due;
  for (const [input, value] of [[t.dueFrom, saved.from], [t.dueTo, saved.to]]) input.value = /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '';
  t.dueCustom.hidden = t.due.value !== 'custom';
  // Teammate and project choices arrive with the first load; the saved ones are put back then.
  t.who.append(el('option', { value: saved.who || '', text: saved.who || 'Everyone' }));
  t.who.value = saved.who || '';
  t.project.append(el('option', { value: saved.project || '', text: saved.project ? 'Saved project' : 'All projects' }));
  t.project.value = saved.project || '';
  t.countFilters = foldFilters(t.filters, () => [t.who.value, t.due.value, t.project.value].filter(Boolean).length);
  t.started = true;
  for (const input of [t.who, t.due, t.project, t.dueFrom, t.dueTo]) {
    input.addEventListener('change', () => {
      t.dueCustom.hidden = t.due.value !== 'custom';
      saveFilters();
      loadTasks();
    });
  }
  let typing = 0;
  t.search.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => loadTasks(), 350); });
  t.filters.addEventListener('submit', (event) => { event.preventDefault(); clearTimeout(typing); loadTasks(); });
  for (const choice of t.views.querySelectorAll('button')) {
    choice.addEventListener('click', () => {
      t.view = choice.dataset.view;
      saveFilters();
      if (t.data) paint(); else showView();
    });
  }
  t.refresh.addEventListener('click', () => { say(t.feedback, ''); forget('/api/staff/calendar'); loadTasks(); });
  t.add.addEventListener('click', () => newTaskSheet());
  // The choices in the form come with the tasks. When those did not load, they are asked for once more.
  t.addProject.addEventListener('click', async () => {
    const resume = pause(t.addProject);
    await ensureData();
    resume();
    say(t.projectFeedback, t.data ? '' : 'The projects did not load. Try again in a moment.', true);
    if (t.data) projectSheet(null);
  });
  loadTasks();
  onTabOpen(t.board, () => {
    if (t.data && !t.drawn) paint();
    if (isOld(t.askedAt)) loadTasks();
  });
  // The number in the menu follows also while another screen is open.
  // Another person was given one, or a customer whose tasks are with the lead has another lead.
  const given = ({ area, customer }) => area === 'work' && (!customer || Boolean(t.data?.tasks.some((task) => task.contactEmail && !task.assignee)));
  onNews(t.board, { key: 'tasks', about: (change) => change.area === 'tasks' || given(change), read: (news) => loadTasks({ news }), off: () => loadTasks({ news: () => true }), askedAt: () => t.askedAt });
}

window.addEventListener('gh:work-changed', ({ detail }) => { if (tasks.started && (detail.leads.length || detail.changed.some(({ kind }) => kind === 'task'))) loadTasks(); });
const ready = () => Boolean(tasks.me?.can.has('tasks') && tasks.started);
// A call that was cancelled in Messages is off the calendar when Tasks is opened next.
document.addEventListener('gh:inbox-changed', ({ detail }) => {
  if (detail !== 'website') return;
  forget('/api/staff/calendar');
  if (tasks.view === 'calendar') tasks.askedAt = 0;
});
document.addEventListener('gh:new-task', (event) => { if (ready()) newTaskSheet(event.detail || {}); });
document.addEventListener('gh:open-task', (event) => { if (ready() && event.detail?.id) openTask(event.detail.id); });
whenStaffReady((session) => {
  tasks.me = session;
  if (!session.can.has('tasks')) return;
  start();
  window.addEventListener('hashchange', followTask);
  followTask();
});
