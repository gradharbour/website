// Operations > Tasks (docs/CRM.md), after Asana and Linear: projects with progress, and tasks on a board (drag a card
// between To do, In progress, Waiting and Done) or in a list. Filters: assigned to, due (overdue, today, the next 7 days,
// this month, no due date or custom dates), project and search, remembered on this device. The task sheet edits title, notes, project, assignee, due date,
// priority, status, checklist and the person it is about, and holds the comments.
// Owners and admins manage every task and project. Bookings teammates see and update their own tasks. Only an owner
// deletes. The server checks all of this on every request.
import { api, button, byId, link, refocus } from '/portal-shared.js';
import { openSheet, closeSheet, clickable } from '/dash-detail.js';
import { whenStaffReady, el, chip, say, when, dayLabel, dublinDay, openPerson, draggable, dropTarget } from '/staff-crm-kit.js';
import { customerLine, foldFilters, isOld, onScreen, onTabOpen, shortList } from '/staff-desk.js';

const STATUS = [['todo', 'To do'], ['doing', 'In progress'], ['waiting', 'Waiting'], ['done', 'Done']];
const STATUS_LABEL = Object.fromEntries(STATUS);
const PRIORITY = [['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']];
const PRIORITY_LABEL = Object.fromEntries(PRIORITY);
const PRIORITY_TONE = { high: 'warn', urgent: 'bad' };
const PROJECT_STATUS = [['active', 'Active'], ['paused', 'Paused'], ['done', 'Done']];
const PROJECT_LABEL = Object.fromEntries(PROJECT_STATUS);
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');

const tasks = {
  calendar: byId('task-calendar'), calendarDate: null, calendarSpan: 'week', calendarKind: 'all', calendarTicket: 0, board: byId('task-board'), table: byId('task-table'), rows: byId('task-rows'), feedback: byId('task-feedback'), counts: byId('task-counts'),
  projects: byId('task-projects'), projectFeedback: byId('project-feedback'), refresh: byId('refresh-tasks'), add: byId('new-task'),
  addProject: byId('new-project'), filters: byId('task-filters'), who: byId('task-who'), due: byId('task-due'), project: byId('task-project'),
  dueCustom: byId('task-due-custom'), dueFrom: byId('task-due-from'), dueTo: byId('task-due-to'),
  search: byId('task-search'), views: byId('task-views'), tab: document.querySelector('#staff-tabs a[href="#tasks"]'),
  data: null, view: 'board', ticket: 0, started: false, me: null, askedAt: 0, drawn: false, countFilters: null,
};

// created: the confirmation for a new task, so Messages and the leads board can show it when the task was made there.
const notify = (created = '') => document.dispatchEvent(new CustomEvent('gh:task-saved', { detail: { created } }));
const nameOf = (email) => !email ? 'Not assigned' : email === tasks.data?.me ? 'You' : email.split('@')[0];
const late = (task) => Boolean(task.dueOn) && task.status !== 'done' && task.dueOn < dublinDay();

// Colour is for what needs someone now: overdue, due today, high or urgent. The rest of a task is plain words.
const dueChip = (task) => late(task) ? chip('Overdue, ' + dayLabel(task.dueOn), 'bad')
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
      project: t.project.value, view: t.view }));
  } catch { /* private mode */ }
}

// ---------- Loading and painting ----------
async function loadTasks() {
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
  t.refresh.disabled = true;
  t.board.setAttribute('aria-busy', 'true');
  try {
    const data = await api('/api/staff/tasks?' + query);
    if (ticket !== t.ticket) return null;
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
    if (ticket !== t.ticket) return null;
    // As in Messages: nothing from the earlier filters stays on screen under filters that did not load.
    t.failed = true;
    t.askedAt = 0;
    t.data = null;
    t.counts.textContent = '';
    t.board.replaceChildren();
    t.rows.replaceChildren();
    t.calendar.replaceChildren();
    say(t.feedback, error.message, true);
    return null;
  } finally {
    if (ticket === t.ticket) {
      t.refresh.disabled = false;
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

// Board or list: which one shows, and which button is pressed.
function showView() {
  const t = tasks;
  t.board.hidden = t.view !== 'board';
  t.table.hidden = t.view !== 'list';
  t.calendar.hidden = t.view !== 'calendar';
  for (const choice of t.views.querySelectorAll('button')) choice.setAttribute('aria-pressed', String(choice.dataset.view === t.view));
}

function paint() {
  const t = tasks;
  const data = t.data;
  const shown = data.tasks;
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
  if (t.view === 'board') paintBoard(shown);
  else if (t.view === 'calendar') paintCalendar(shown);
  else paintList(shown);
  paintProjects(data.projects);
}

function taskCard(task) {
  const total = task.checklist.length;
  const ticked = task.checklist.filter((item) => item.done).length;
  const due = dueChip(task);
  const priority = priorityChip(task);
  const card = el('li', { class: 'crm-card' + (late(task) ? ' is-late' : ''), 'data-id': task.id },
    el('h4', { text: task.title }),
    el('p', { class: 'crm-meta', text: [nameOf(task.assignee), task.projectName, !due && task.dueOn ? 'due ' + dayLabel(task.dueOn) : '', task.priority === 'low' ? 'low priority' : '',
      total ? ticked + ' of ' + total + ' done' : '', task.commentCount ? plural(task.commentCount, 'comment') : ''].filter(Boolean).join(' · ') }),
    due || priority ? el('div', { class: 'crm-chips' }, due, priority) : null);
  draggable(card, 'task:' + task.id);
  return clickable(card, () => openTask(task.id), 'Open task ' + task.title);
}

function paintBoard(list) {
  const t = tasks;
  t.board.replaceChildren(...STATUS.map(([status, label]) => {
    const rows = list.filter((task) => task.status === status);
    const column = el('ul', { class: 'crm-cards', 'aria-label': label },
      rows.length ? shortList(rows.map(taskCard), 'tasks ' + status, 6) : el('li', { class: 'crm-none', text: status === 'done' ? 'Nothing done in the last 30 days' : 'No tasks here' }));
    dropTarget(column, 'task', (id) => {
      const task = t.data.tasks.find((row) => row.id === id);
      if (task && task.status !== status) moveTask(task, status);
    });
    return el('section', { class: 'crm-col', 'data-stage': status }, el('h3', {}, label, el('span', { class: 'crm-col-count', text: String(rows.length) })), column);
  }));
}

function paintList(list) {
  const t = tasks;
  t.rows.replaceChildren(...(list.length ? list.map((task) => clickable(el('tr', { class: late(task) ? 'is-late' : null },
    // data-label names each cell on a phone, where the rows stack as small cards (staff-crm.css).
    el('th', { scope: 'row', text: task.title }), el('td', { 'data-label': 'Project', text: task.projectName || '' }),
    el('td', { 'data-label': 'Assigned to', text: nameOf(task.assignee) }), el('td', { 'data-label': 'Due' }, dueChip(task) || dayLabel(task.dueOn)),
    el('td', { 'data-label': 'Priority' }, priorityChip(task) || PRIORITY_LABEL[task.priority]),
    el('td', { 'data-label': 'Status', text: STATUS_LABEL[task.status] })), () => openTask(task.id), 'Open task ' + task.title))
    : [el('tr', {}, el('td', { colspan: '6', text: 'No tasks match these filters.' }))]));
}

function paintCalendar(tasksList) {
  const t = tasks;
  const calendar = t.calendar;
  const focusKey = calendar.contains(document.activeElement) ? document.activeElement.dataset.calendarControl : null;
  const date = new Date((t.calendarDate || dublinDay()) + 'T12:00:00Z');
  const iso = (day) => day.toISOString().slice(0, 10);
  const shift = (day, offset) => new Date(day.valueOf() + offset * 86400000);
  let start = date;
  let length = 1;
  if (t.calendarSpan === 'week') {
    start = shift(date, -((date.getUTCDay() + 6) % 7));
    length = 7;
  } else if (t.calendarSpan === 'month') {
    start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1, 12));
    length = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  }
  const last = shift(start, length - 1);
  const title = length === 1 ? dayLabel(iso(start)) : dayLabel(iso(start)) + ' – ' + dayLabel(iso(last));
  const selectSpan = el('select', { 'aria-label': 'Calendar range', 'data-calendar-control': 'range',
    onchange: (event) => { t.calendarSpan = event.target.value; paintCalendar(tasksList); } },
    [['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([value, text]) => el('option', { value, text })));
  selectSpan.value = t.calendarSpan;
  const navigate = (direction) => {
    const next = t.calendarSpan === 'month'
      ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + direction, 1, 12))
      : shift(start, direction * length);
    t.calendarDate = iso(next);
    paintCalendar(tasksList);
  };
  const canSeeAppointments = t.me.can.has('ops');
  const kinds = el('select', { 'aria-label': 'Calendar entries', 'data-calendar-control': 'kind',
    onchange: (event) => { t.calendarKind = event.target.value; paintCalendar(tasksList); } },
    [['all', 'All entries'], ['tasks', 'Tasks'], ['bookings', 'Bookings'], ['interviews', 'Interviews'], ['followUps', 'Application follow-ups']]
      .map(([value, text]) => el('option', { value, text })));
  kinds.value = t.calendarKind;
  const nav = el('div', { class: 'crm-row' },
    el('button', { type: 'button', class: 'button secondary compact', text: 'Previous', 'data-calendar-control': 'previous', onclick: () => navigate(-1) }),
    el('button', { type: 'button', class: 'button secondary compact', text: 'Today', 'data-calendar-control': 'today',
      onclick: () => { t.calendarDate = dublinDay(); paintCalendar(tasksList); } }),
    el('button', { type: 'button', class: 'button secondary compact', text: 'Next', 'data-calendar-control': 'next', onclick: () => navigate(1) }),
    selectSpan, canSeeAppointments ? kinds : null, el('strong', { role: 'status', text: title }));
  const schedule = new Map();
  const add = (day, entry) => {
    if (!schedule.has(day)) schedule.set(day, []);
    schedule.get(day).push(entry);
  };
  if (['all', 'tasks'].includes(t.calendarKind)) {
    for (const task of tasksList) if (task.dueOn) {
      add(task.dueOn, el('li', { class: 'harbour-calendar-entry', 'data-kind': 'task' },
        chip('Task', 'muted'), el('button', { type: 'button', class: 'd-linkish', text: task.title, onclick: () => openTask(task.id) }),
        el('span', { class: 'crm-meta', text: nameOf(task.assignee) + ' · ' + STATUS_LABEL[task.status] }),
        late(task) ? chip('Overdue', 'bad') : null));
    }
  }
  const grid = el('ol', { class: 'harbour-calendar-grid' });
  const calendarStatus = el('p', { class: 'crm-counts', role: 'status' });
  const dayLists = new Map();
  for (let index = 0; index < length; index++) {
    const day = iso(shift(start, index));
    const entries = schedule.get(day) || [];
    const list = el('ul', {}, entries.length ? entries : el('li', { class: 'crm-meta', text: 'No entries' }));
    dayLists.set(day, list);
    grid.append(el('li', { class: 'harbour-calendar-day', 'data-today': day === dublinDay() ? '' : null },
      el('h3', {}, el('time', { datetime: day, text: dayLabel(day) })), list));
  }
  calendar.replaceChildren(nav, calendarStatus, grid);
  if (focusKey) [...calendar.querySelectorAll('[data-calendar-control]')].find((item) => item.dataset.calendarControl === focusKey)?.focus();
  const ticket = ++t.calendarTicket;
  if (!canSeeAppointments || t.calendarKind === 'tasks') return;
  calendarStatus.textContent = 'Loading bookings and interviews…';
  const query = new URLSearchParams({ from: iso(start), to: iso(last) });
  api('/api/staff/calendar?' + query).then(({ bookings, interviews, followUps = [] }) => {
    if (t.calendarTicket !== ticket || t.view !== 'calendar') return;
    const show = [
      ...(['all', 'bookings'].includes(t.calendarKind) ? bookings.map((item) => ({ ...item, type: 'booking' })) : []),
      ...(['all', 'interviews'].includes(t.calendarKind) ? interviews.map((item) => ({ ...item, type: 'interview' })) : []),
    ].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
    for (const item of show) {
      const starts = new Date(item.startsAt);
      if (!Number.isFinite(starts.valueOf())) continue;
      const day = dublinDay(starts);
      const list = dayLists.get(day);
      if (!list) continue;
      if (!list.querySelector('.harbour-calendar-entry')) list.replaceChildren();
      const time = starts.toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
      const interview = item.type === 'interview';
      const title = interview ? item.company + ' · ' + item.role : item.name;
      list.append(el('li', { class: 'harbour-calendar-entry', 'data-kind': item.type },
        chip(interview ? 'Interview' : item.kind === 'session' ? '1-on-1' : 'Intro call', interview ? 'warn' : 'info'),
        el('a', { class: 'd-linkish', href: interview ? '#pipeline' : '#enquiries', text: title }),
        el('span', { class: 'crm-meta', text: [time, interview ? item.customer : (item.durationMin || 30) + ' min'].join(' · ') })));
    }
    if (['all', 'followUps'].includes(t.calendarKind)) for (const item of followUps) {
      const list = dayLists.get(item.dueOn);
      if (!list) continue;
      if (!list.querySelector('.harbour-calendar-entry')) list.replaceChildren();
      list.append(el('li', { class: 'harbour-calendar-entry', 'data-kind': 'follow-up' },
        chip('Follow-up', 'muted'), el('a', { class: 'd-linkish', href: '#pipeline', text: item.company + ' · ' + item.role }),
        el('span', { class: 'crm-meta', text: item.customer })));
    }
    calendarStatus.textContent = 'Times shown in Ireland. Task filters apply to tasks only.';
  }).catch((error) => {
    if (t.calendarTicket === ticket) calendarStatus.textContent = 'Bookings and interviews could not load. ' + error.message;
  });
}

function paintProjects(projects) {
  const t = tasks;
  t.projects.replaceChildren(...(projects.length ? projects.map((project) => {
    const card = el('li', { class: 'crm-project' + (project.status === 'done' ? ' is-done' : '') },
      el('div', { class: 'crm-msg-head' }, el('h3', { text: project.name }), chip(PROJECT_LABEL[project.status] || project.status, project.status === 'active' ? 'info' : 'muted')),
      el('progress', { max: String(Math.max(project.total, 1)), value: String(project.done), 'aria-label': project.name + ' progress' }),
      el('p', { class: 'crm-meta', text: [project.done + ' of ' + plural(project.total, 'task') + ' done', project.owner ? 'Lead ' + nameOf(project.owner) : '',
        project.dueOn ? 'due ' + dayLabel(project.dueOn) : ''].filter(Boolean).join(' · ') }));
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

// The links in a task's notes, as buttons: an Apply Desk task names the role that waits ("…/staff#apply-queue?match=…",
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
  const status = select('status', STATUS, value.status);
  const priority = select('priority', PRIORITY, value.priority);
  // A task keeps its project and person even when they are not in today's lists (a teammate whose access was removed),
  // so saving another field never clears them.
  const projects = data.projects.map((item) => [item.id, item.name]);
  if (value.projectId && !projects.some(([id]) => id === value.projectId)) projects.push([value.projectId, value.projectName || 'Current project']);
  const project = select('projectId', [['', 'No project'], ...projects], value.projectId || '');
  const people = data.team.map((person) => [person.email, person.email === data.me ? person.email + ' (you)' : person.email]);
  if (value.assignee && !people.some(([email]) => email === value.assignee)) people.push([value.assignee, value.assignee + ' (no access now)']);
  const assignee = select('assignee', manage ? [['', 'Not assigned'], ...people] : [[data.me, data.me + ' (you)']], value.assignee || '');
  assignee.disabled = !manage;
  const due = el('input', { name: 'dueOn', type: 'date', min: '2020-01-01', max: '2100-12-31', value: value.dueOn || '' });
  const contact = el('input', { name: 'contactEmail', type: 'email', maxlength: '254', autocomplete: 'off', value: value.contactEmail || '' });

  // Checklist: on a saved task each change saves at once; on a new task it is saved with the task.
  const items = el('ul', { class: 'crm-checklist' });
  const progress = el('p', { class: 'crm-meta' });
  const newItem = el('input', { type: 'text', maxlength: '200', 'aria-label': 'New checklist item' });
  // Saves run one after another, each with the task's latest "updated" time, so quick ticks never clash.
  let saving = Promise.resolve();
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
      } catch (error) {
        say(feedback, error.message, true);
      }
    });
    return saving;
  };
  const drawChecklist = () => {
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
  };
  const addItem = button('Add item', () => {
    const text = newItem.value.trim();
    if (!text) return newItem.focus();
    if (checklist.length >= 30) return say(feedback, 'A checklist can have up to 30 items.', true);
    checklist.push({ text, done: false });
    newItem.value = '';
    drawChecklist();
    saveChecklist();
    newItem.focus();
  });
  newItem.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addItem.click();
  });
  drawChecklist();

  const save = el('button', { type: 'submit', class: 'button primary', text: task ? 'Save changes' : 'Create task' });
  const actions = el('div', { class: 'portal-actions' }, save);
  // Who the task is about and where its notes point, above everything that can be changed.
  const about = el('div', { class: 'crm-about' });
  const drawAbout = () => {
    const links = [task.contactEmail ? button('Person and history', () => openPerson(task.contactEmail)) : null, ...noteLinks(task.notes)].filter(Boolean);
    about.replaceChildren(...[links.length ? el('div', { class: 'portal-actions' }, links) : null, task.contactEmail ? customerLine({ email: task.contactEmail }) : null].filter(Boolean));
  };
  if (task) drawAbout();
  if (task && data.canDelete) {
    actions.append(button('Delete task', async () => {
      if (!window.confirm('Delete this task and its comments? This cannot be undone.')) return;
      try {
        await api('/api/staff/tasks/' + encodeURIComponent(task.id), { method: 'DELETE' });
        closeSheet();
        say(tasks.feedback, 'Task deleted.');
        notify();
        loadTasks();
      } catch (error) { say(feedback, error.message, true); }
    }));
  }
  const form = el('form', { class: 'portal-form crm-task-form', novalidate: true },
    el('label', {}, 'Title', title),
    el('div', { class: 'fields-2' }, el('label', {}, 'Status', status), el('label', {}, 'Priority', priority)),
    el('div', { class: 'fields-2' }, el('label', {}, 'Assigned to', assignee), el('label', {}, 'Due date', due)),
    el('div', { class: 'fields-2' }, el('label', {}, 'Project', project), el('label', {}, 'Person’s email (optional)', contact)),
    el('label', {}, 'Notes', notes),
    el('fieldset', { class: 'crm-fieldset' }, el('legend', { text: 'Checklist' }), progress, items,
      el('div', { class: 'crm-inline' }, newItem, addItem)),
    actions, feedback);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!title.value.trim()) {
      say(feedback, 'Give the task a title.', true);
      return title.focus();
    }
    const fields = { title: title.value.trim(), notes: notes.value.trim(), status: status.value, priority: priority.value, dueOn: due.value || null,
      projectId: project.value || null, contactEmail: contact.value.trim() || null };
    if (manage) fields.assignee = assignee.value || null;
    save.disabled = true;
    let created = '';
    try {
      await saving;
      if (task) {
        const before = { title: task.title, notes: task.notes || '', status: task.status, priority: task.priority, dueOn: task.dueOn || null,
          projectId: task.projectId || null, contactEmail: task.contactEmail || null, assignee: task.assignee || null };
        const changes = Object.fromEntries(Object.entries(fields).filter(([key, next]) => (next ?? null) !== (before[key] ?? null)));
        if (!Object.keys(changes).length) return say(feedback, 'Nothing to save.');
        const saved = await api('/api/staff/tasks/' + encodeURIComponent(task.id), { method: 'PATCH', data: { ...changes, updatedAt: task.updatedAt } });
        Object.assign(task, saved);
        document.getElementById('d-sheet-title').textContent = saved.title;
        if ('contactEmail' in changes || 'notes' in changes) drawAbout();
        say(feedback, 'Task saved.');
      } else {
        const made = await api('/api/staff/tasks', { method: 'POST', data: { ...fields, checklist, enquiryId: value.enquiryId || null } });
        closeSheet();
        created = 'Task created: ' + made.title + (made.assignee && made.assignee !== data.me ? '. ' + made.assignee + ' gets an email if task emails are on.' : '.');
        say(tasks.feedback, created);
      }
      notify(created);
      loadTasks();
    } catch (error) {
      say(feedback, error.message, true);
      save.disabled = false;
      refocus(save, feedback, true);
    } finally {
      save.disabled = false;
    }
  });
  return task ? [about, form, commentsBox(task, comments)] : [form];
}

function commentsBox(task, comments) {
  const item = (comment) => el('li', {}, el('p', { class: 'crm-meta', text: nameOf(comment.author) + ' · ' + when(comment.createdAt) }), el('p', { text: comment.body }));
  const list = el('ol', { class: 'crm-comments' }, comments.length ? comments.map(item) : el('li', { class: 'crm-none', text: 'No comments yet.' }));
  const text = el('textarea', { rows: '3', maxlength: '2000' });
  const post = el('button', { type: 'submit', class: 'button secondary', text: 'Add comment' });
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const form = el('form', { class: 'portal-form' }, el('label', {}, 'New comment', text), post, feedback);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = text.value.trim();
    if (!body) return text.focus();
    post.disabled = true;
    try {
      await api('/api/staff/tasks/' + encodeURIComponent(task.id) + '/comments', { method: 'POST', data: { body } });
      // A comment changes the task's "updated" time, so the sheet takes the fresh task before the next save.
      const fresh = await api('/api/staff/tasks/' + encodeURIComponent(task.id));
      Object.assign(task, fresh.task);
      list.replaceChildren(...fresh.comments.map(item));
      text.value = '';
      say(feedback, 'Comment added.');
      loadTasks();
    } catch (error) {
      say(feedback, error.message, true);
    } finally {
      post.disabled = false;
    }
  });
  return el('section', { class: 'crm-comments-box' }, el('h3', { text: 'Comments' }), list, form);
}

async function openTask(id) {
  const body = el('div', {}, el('p', { class: 'crm-meta', text: 'Loading…' }));
  openSheet({ kicker: 'Task', title: 'Task', body });
  try {
    const [data, result] = await Promise.all([ensureData(), api('/api/staff/tasks/' + encodeURIComponent(id))]);
    if (!body.isConnected) return;
    document.getElementById('d-sheet-title').textContent = result.task.title;
    const { task } = result;
    const facts = el('p', { class: 'crm-meta', text: ['Created ' + when(task.createdAt) + ' by ' + nameOf(task.createdBy), task.doneAt ? 'done ' + when(task.doneAt) : ''].filter(Boolean).join(' · ') });
    body.replaceChildren(facts, ...taskForm(data, task, result.comments));
  } catch (error) {
    if (body.isConnected) body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': true, text: error.message }));
  }
}

async function newTaskSheet(prefill = {}) {
  const data = await ensureData();
  openSheet({ kicker: prefill.contactEmail ? 'New task for ' + prefill.contactEmail : 'New task', title: 'New task', body: taskForm(data, null, [], prefill) });
  document.querySelector('.d-sheet input[name="title"]')?.focus();
}

// ---------- Projects ----------
function projectSheet(project) {
  const data = tasks.data;
  const manage = data?.canManage;
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const show = button('Show its tasks', () => {
    tasks.project.value = project.id;
    saveFilters();
    closeSheet();
    loadTasks();
  });
  const body = [el('p', { class: 'crm-meta', text: project ? project.done + ' of ' + plural(project.total, 'task') + ' done' : 'Group related tasks and follow their progress.' })];
  if (project?.description) body.push(el('p', { text: project.description }));
  if (project) body.push(el('div', { class: 'portal-actions' }, show));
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
      actions.append(button('Delete project', async () => {
        if (!window.confirm('Delete this project? Its tasks stay, without a project.')) return;
        try {
          await api('/api/staff/projects/' + encodeURIComponent(project.id), { method: 'DELETE' });
          if (tasks.project.value === project.id) tasks.project.value = '';
          closeSheet();
          say(tasks.projectFeedback, 'Project deleted. Its tasks are kept.');
          loadTasks();
        } catch (error) { say(feedback, error.message, true); }
      }));
    }
    const form = el('form', { class: 'portal-form', novalidate: true }, el('label', {}, 'Name', name), el('label', {}, 'Description', description),
      el('div', { class: 'fields-2' }, el('label', {}, 'Lead', owner), el('label', {}, 'Status', status)), el('label', {}, 'Due date', due), actions, feedback);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!name.value.trim()) {
        say(feedback, 'Give the project a name.', true);
        return name.focus();
      }
      save.disabled = true;
      const fields = { name: name.value.trim(), description: description.value.trim(), owner: owner.value || null, status: status.value, dueOn: due.value || null };
      // An edit sends only what changed, so a lead who has since lost access stays unless someone picks another.
      const data = project ? Object.fromEntries(Object.entries(fields).filter(([key, next]) => (next ?? null) !== ((key === 'description' ? project.description || '' : project[key]) ?? null))) : fields;
      if (project && !Object.keys(data).length) {
        save.disabled = false;
        return say(feedback, 'Nothing to save.');
      }
      // The version this sheet was opened with, so an old copy never replaces a newer one (QA 23 Dec 2026, G7).
      if (project) data.updatedAt = project.updatedAt;
      try {
        await api(project ? '/api/staff/projects/' + encodeURIComponent(project.id) : '/api/staff/projects', { method: project ? 'PATCH' : 'POST', data });
        closeSheet();
        say(tasks.projectFeedback, project ? 'Project saved.' : 'Project created: ' + fields.name + '.');
        loadTasks();
      } catch (error) {
        say(feedback, error.message, true);
      } finally {
        save.disabled = false;
      }
    });
    body.push(form);
  }
  openSheet({ kicker: project ? 'Project · ' + (PROJECT_LABEL[project.status] || project.status) : 'New project', title: project?.name || 'New project', body });
}

// ---------- Start ----------
function start() {
  const t = tasks;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('gh-crm-tasks') || '{}') || {}; } catch { saved = {}; }
  t.view = ['board', 'list', 'calendar'].includes(saved.view) ? saved.view : 'board';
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
  t.search.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(loadTasks, 350); });
  t.filters.addEventListener('submit', (event) => { event.preventDefault(); clearTimeout(typing); loadTasks(); });
  for (const choice of t.views.querySelectorAll('button')) {
    choice.addEventListener('click', () => {
      t.view = choice.dataset.view;
      saveFilters();
      if (t.data) paint(); else showView();
    });
  }
  t.refresh.addEventListener('click', () => { say(t.feedback, ''); loadTasks(); });
  t.add.addEventListener('click', () => newTaskSheet());
  t.addProject.addEventListener('click', () => { if (tasks.data) projectSheet(null); });
  loadTasks();
  onTabOpen(t.board, () => {
    if (t.data && !t.drawn) paint();
    if (isOld(t.askedAt)) loadTasks();
  });
}

const ready = () => Boolean(tasks.me?.can.has('tasks') && tasks.started);
document.addEventListener('gh:new-task', (event) => { if (ready()) newTaskSheet(event.detail || {}); });
document.addEventListener('gh:open-task', (event) => { if (ready() && event.detail?.id) openTask(event.detail.id); });
whenStaffReady((session) => {
  tasks.me = session;
  if (session.can.has('tasks')) start();
});
