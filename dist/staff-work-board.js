// Operations > My work > Board: the same work as in the list, in four columns (docs/OPERATIONS.md, Team work). GET /api/staff/work/board puts
// each card where its record stands, so no column is written down anywhere. A task has a status of its own: its card is dragged, or moved with
// the Status box on it. Every other card says in one line what moves it, and has the button for that.
// The title of a card opens it beside the board: who has it, what can be done with it, and everything that happened with it.
// What changes is read again by its kind, when nobody is at work in the columns: no card moves under a finger.
import { api } from '/portal-shared.js';
import { REASONS } from '/staff-apply-queue-rules.js';
import { chip, dayLabel, draggable, dropTarget, dublinDay, el, openCustomer, recall, remember, shiftDay, whenStaffReady } from '/staff-crm-kit.js';
import { act, facts, plural } from '/staff-customer-kit.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { personFace } from '/staff-animals.js';
import { dayAndTime, inUse, isOld, keepPlace, onScreen, onTabOpen, pause, shortList, shortWhen, timeOf, whenFree } from '/staff-desk.js';
import { canGive, dismissTasks, giveItems, givesWork, hasDue, moveTasks, openDue, openGive, openStatus, paintWorkBar, whose, workLater, workName, workToast, you } from '/staff-give.js';
import { helpButton } from '/staff-help.js';
import { lineMenu } from '/staff-line-menu.js';
import { callName, openWork, showWork, workSwitch } from '/staff-my-work.js';
import { storyList } from '/staff-timeline.js';

const root = document.getElementById('work-board');
const PATH = '/api/staff/work/board', KEPT = 'gh-work-board';
const AGAIN = 10 * 60; // seconds: older than this all of it is read again
const PHONE = matchMedia('(max-width: 720px)');
const COLUMNS = { todo: 'To do', doing: 'Doing', waiting: 'Waiting', done: 'Done' };
const KIND = { role: 'Role', support: 'Message', website: 'Website message', chat: 'WhatsApp', call: 'Call', task: 'Task', 'follow-up': 'Follow-up', draft: 'Email to approve', service: 'Service work' };
const KINDS = { role: 'Roles', support: 'Customer messages', website: 'Website messages', chat: 'WhatsApp', call: 'Calls', task: 'Tasks', 'follow-up': 'Follow-ups', draft: 'Emails to approve', service: 'Service work' };
const TIMES = [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']];
// What moves a card that follows its record.
const MOVES = { role: 'Done when the application is recorded', support: 'Done when it is answered', website: 'Done when it is answered', chat: 'Goes when the chat is closed', call: 'Done when you say how it went', 'follow-up': 'Done when you followed up', draft: 'Done when it is sent', service: 'Done when it is delivered' };
const WORDS = ['support', 'website', 'chat']; // the first words of a message stand under its name

let me = { email: '', can: new Set() };
let choice = { person: 'me', by: '', kind: '', done: 'today' };
let board = null; // the last answer, kept in step
let askedAt = 0;
let asking = null;
let saves = 0; // an answer counts only when nothing was changed here since its question
let problem = '';
let parts = null;
let now = 'todo'; // the column a phone shows
const stale = new Set(); // the kinds that changed since they were read, or 'all'
const ticked = new Set(); // the chosen cards, by their keys
let sheet = null; // the card that is open beside the board
const leaving = new Set(); // calls answered here and not saved yet: an answer of the server that still has one does not bring it back

const keyOf = (item) => item.kind + ' ' + item.id;
const all = () => Object.values(board?.columns || {}).flatMap(({ items }) => items);
const byKey = (key) => all().find((item) => keyOf(item) === key);
const chosen = () => [...ticked].map(byKey).filter(Boolean);
const columnOf = (item) => Object.keys(COLUMNS).find((name) => board.columns[name].items.includes(item));
const sum = (name, at) => Object.values(board.columns[name].kinds).reduce((total, counts) => total + counts[at], 0);
// What my access can have on it.
const myKinds = () => Object.keys(KINDS).filter((kind) => me.can.has('ops') || kind === 'task' || me.can.has(kind === 'role' ? 'apply' : 'bookings') && ['role', 'website', 'chat'].includes(kind));
// What somebody who only applies has sent is followed by owners and admins, and is not theirs to open any more.
const isClosed = (item) => item.kind === 'role' && item.at && !me.can.has('ops');
const tell = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));

// ---------- Reading ----------
function query(kinds = null) {
  const asked = new URLSearchParams({ person: choice.person, done: choice.done });
  if (choice.by) asked.set('by', choice.by);
  if (kinds || choice.kind) asked.set('kind', kinds ? kinds.join(',') : choice.kind);
  return PATH + '?' + asked;
}
const HOT = { late: 0, today: 1, later: 2 };
const order = (item) => [HOT[item.when] ?? 2, item.due || (item.kind === 'task' ? '9' : item.since) || '9', item.since || '9', item.id].join(' ');
function inOrder(name) {
  const { items } = board.columns[name];
  if (name === 'done') items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1));
  else items.sort((a, b) => (order(a) < order(b) ? -1 : 1));
}
// A small answer takes the place of the cards of its kinds.
function putIn(answer, kinds) {
  for (const name of Object.keys(COLUMNS)) {
    const column = board.columns[name], part = answer.columns[name];
    for (const kind of kinds) { delete column.kinds[kind]; if (part.kinds[kind]) column.kinds[kind] = part.kinds[kind]; }
    column.items = [...column.items.filter((item) => !kinds.includes(item.kind)), ...part.items];
    inOrder(name);
  }
  if (kinds.includes('role')) board.stopped = answer.stopped;
}
// One question at a time. What changed meanwhile is asked for afterwards.
const read = (news = false) => (asking ??= ask(news).finally(() => { asking = null; if (!problem) catchUp(); }));
async function ask(news) {
  const whole = !board || stale.has('all'), kinds = whole ? null : [...stale], path = query(kinds), before = saves, at = Date.now();
  if (!whole && !kinds.length) return;
  const back = () => (whole ? ['all'] : kinds).forEach((kind) => stale.add(kind)), resume = news ? () => {} : pause(parts.refresh);
  stale.clear();
  try {
    const answer = await api(path);
    // Chosen anew or saved here since, or somebody is at work in the columns by now: it is read again.
    if (path !== query(kinds) || before !== saves || (board && news && busy())) { back(); return; }
    if (whole) [board, askedAt] = [answer, at]; else putIn(answer, kinds);
    for (const item of all()) if (leaving.has(keyOf(item))) shift(item);
    problem = '';
  } catch (error) {
    back();
    // Somebody who left the team was chosen the last time.
    if (error.status === 404 && choice.person !== 'me') { choose({ person: 'me' }); return; }
    if (news && board) return;
    problem = error.message;
  } finally { resume(); }
  paint();
  opened()?.news();
}
// Behind an open card nobody touches the columns, and the card wants the news.
const opened = () => (sheet?.box.isConnected ? sheet : (sheet = null));
const busy = () => !opened() && inUse(parts.board);
function catchUp() {
  if (opened() && stale.size) { read(true); return; }
  if (parts && stale.size && onScreen(root)) whenFree('work-board', () => { if (onScreen(root)) read(true); }, parts.board);
}
function changed(...kinds) {
  if (!board) return;
  for (const kind of kinds) if (kind === 'all' || !choice.kind || kind === choice.kind) stale.add(kind);
  catchUp();
}
const mine = (...kinds) => { saves += 1; changed(...kinds); };
// What one person finished today, for the graph of the team. It is a look, so the choice this browser keeps stays as it was.
export function showDone(person) {
  choice = { person, by: '', kind: '', done: 'today' };
  now = 'done';
  stale.add('all');
  if (parts) paintChoice();
  showWork('board');
}
function choose(change) {
  choice = { ...choice, ...change };
  // What I gave to others is with others.
  if (change.by && choice.person === 'me') choice.person = 'all';
  if (change.person === 'me') choice.by = '';
  remember(KEPT, choice);
  stale.add('all');
  problem = '';
  parts.board.setAttribute('aria-busy', 'true');
  paintChoice();
  read();
}

// ---------- Moving ----------
// Takes a card out of its column, and puts it in another one when there is one.
function shift(item, to = null) {
  const from = columnOf(item);
  put(item, from, -1);
  put(item, to);
  return from;
}
function put(item, name, by = 1) {
  if (name) {
    const column = board.columns[name], counts = column.kinds[item.kind] ||= [0, 0];
    counts[0] += by;
    if (item.when === 'late' && name !== 'done') counts[1] += by;
    column.items = by < 0 ? column.items.filter((other) => other !== item) : [...column.items, item];
    inOrder(name);
  }
}
// One or several tasks. The cards move at once; what the server refuses goes back, and is read again.
async function setStatus(items, to, others = 0) {
  const moved = items.map((item) => ({ item, from: columnOf(item), was: { ...item } })).filter(({ from }) => from && from !== to);
  if (!moved.length) return null;
  saves += 1;
  const done = to === 'done', when = ({ due }) => (!due ? 'later' : due < board.today ? 'late' : due === board.today ? 'today' : 'later');
  for (const { item } of moved) { Object.assign(item, done ? { at: new Date().toISOString(), doneBy: me.email } : { at: null, doneBy: null, step: to, when: when(item) }); shift(item, to); }
  paint();
  const answer = await moveTasks(moved.map(({ was }) => was), to, others), kept = new Map(answer?.changed.map((row) => [row.id, row]));
  for (const { item, from, was } of moved) {
    if (kept.has(item.id)) Object.assign(item, { version: kept.get(item.id).version, doneBy: kept.get(item.id).doneBy });
    else if (board.columns[to].items.includes(item)) { shift(item); Object.assign(item, was); put(item, from); }
  }
  if (moved.some(({ item }) => !kept.has(item.id))) paint();
  mine('task');
  return answer;
}
// The outcome of a call can send an email, so it is saved after six seconds, as in My work.
function outcome(item, status, words) {
  const key = keyOf(item);
  let from = null;
  workLater(callName(item) + ': ' + words + '.', { apply: () => { leaving.add(key); from = shift(item); paint(); }, revert: () => { leaving.delete(key); if (from && !byKey(key)) shift(item, from); paint(); },
    save: () => api('/api/staff/intro-calls/' + encodeURIComponent(item.id), { method: 'PATCH', keepalive: true, data: { status } }).then(() => { leaving.delete(key); mine('call'); tell('gh:inbox-changed'); }) });
}
// The next look at this application is in a week, as on the list of applications.
async function followedUp(item, button) {
  const path = '/api/staff/applications/' + encodeURIComponent(item.id), resume = pause(button), next = shiftDay(dublinDay(), 7);
  const save = async (followUpOn, previousUpdatedAt) => (await api(path, { method: 'PATCH', data: { status: item.step, followUpOn, previousUpdatedAt } })).application.updatedAt;
  const told = () => { mine('follow-up'); window.dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: item.customer.id } })); };
  try {
    const version = await save(next, item.version);
    told();
    workToast('Followed up: ' + item.title + '. The next look is on ' + dayLabel(next) + '.', { undo: async () => { await save(item.due, version); told(); } });
  } catch (error) { mine('follow-up'); workToast(error.message, { bad: true }); } finally { resume(); }
}

// ---------- A card ----------
const isOver = (item) => Date.parse(item.since) <= Date.now(); // a call
function whenOf(item) {
  if (item.at) return 'Done ' + shortWhen(item.at) + (item.doneBy ? ' by ' + workName(item.doneBy) + you(item.doneBy) : '');
  if (item.kind === 'call') return (item.when === 'late' ? 'Late, was ' : '') + dayAndTime(item.since);
  return !item.due ? '' : item.when === 'late' ? 'Late, was due ' + shortWhen(item.due) : 'Due ' + shortWhen(item.due);
}
const titleOf = (item) => (item.kind === 'call' ? callName(item) : WORDS.includes(item.kind) ? item.who || item.customer?.name || (item.kind === 'chat' ? 'WhatsApp number' : 'A visitor') : item.title);
function stateOf(item) {
  if (item.kind !== 'role' || item.at) return null;
  if (item.held) return el('p', { class: 'crm-meta', text: (item.held.by === me.email ? 'You have it open' : workName(item.held.by) + ' has it open') + ' until ' + timeOf(item.held.until) });
  if (item.step === 'needs-person') return chip('Needs a person' + (item.reason ? ': ' + (REASONS[item.reason] || item.reason) : ''), 'warn');
  return item.step === 'waiting-customer' ? chip('Waits for the customer') : null;
}
const press = (text, run, about) => el('button', { type: 'button', class: 'button secondary compact', text, 'aria-label': text + ': ' + about, onclick: ({ currentTarget, detail }) => { if (!(detail > 1)) run(currentTarget); } });
// The button for what moves the card.
function buttonsOf(item) {
  const about = titleOf(item);
  if (item.kind === 'call' && isOver(item)) return [press('Showed up', () => outcome(item, 'done', 'showed up'), about), press('No-show', () => outcome(item, 'no_show', 'no-show'), about)];
  if (item.kind === 'follow-up') return [press('Followed up', (button) => followedUp(item, button), about)];
  return [press({ support: 'Answer', website: 'Answer', chat: 'Answer', draft: 'Read' }[item.kind] || 'Open', () => openWork(item), about)];
}
// The menu of a card is the one of a line in the list (staff-line-menu.js).
function menuOf(item, name) {
  const title = titleOf(item), task = item.kind === 'task', over = item.kind === 'call' && isOver(item), mail = task && /^mail-[0-9a-f]{32}$/.test(item.id); // an email somebody has to read is finished by its answer
  const open = ['open', task ? 'Open' : { support: 'Answer', website: 'Answer', chat: 'Answer', draft: 'Read' }[item.kind] || 'Open', () => openWork(item)];
  return { item, title, about: [item.customer?.name !== title ? item.customer?.name : '', whenOf(item)].filter(Boolean).join(' · '),
    main: over ? [['done', 'Showed up', () => outcome(item, 'done', 'showed up')], ['dismiss', 'No-show', () => outcome(item, 'no_show', 'no-show')]] : task && !mail ? [['done', 'Done', () => setStatus([item], 'done')], open] : [open],
    status: task && !mail ? [name, (to) => setStatus([item], to)] : null, dismiss: task && !mail ? () => dismissed([item]) : null,
    more: [over ? open : null, item.customer && me.can.has('ops') ? ['person', 'Open customer', () => openCustomer({ id: item.customer.id })] : null].filter(Boolean) };
}
// Tasks that nobody has to do leave their column at once. The column Done has them when it is read again.
async function dismissed(items) {
  const moved = items.filter(({ kind }) => kind === 'task').map((item) => ({ item, from: columnOf(item) })).filter(({ from }) => from);
  if (!moved.length) return null;
  saves += 1;
  for (const { item } of moved) shift(item);
  paint();
  const answer = await dismissTasks(items), kept = new Set(answer?.changed.map(({ id }) => id));
  for (const { item, from } of moved) if (!kept.has(item.id) && !byKey(keyOf(item))) put(item, from);
  if (kept.size < moved.length) paint();
  mine('task');
  return answer;
}
function statusBox(item, value) {
  const select = el('select', { 'aria-label': 'Status of ' + item.title, onchange: ({ target }) => setStatus([item], target.value) }, Object.entries(COLUMNS).map(([key, text]) => el('option', { value: key, text })));
  select.value = value;
  return el('label', { class: 'wb-status' }, el('span', { text: 'Status' }), select);
}
function cardOf(item, name) {
  const title = titleOf(item), task = item.kind === 'task', done = name === 'done', customer = item.customer?.name;
  const card = el('li', { class: 'crm-card wb-card' + (item.when === 'late' && !done ? ' is-late' : ''), 'data-id': keyOf(item) },
    el('div', { class: 'wb-head' }, done || !(task || (givesWork() && canGive(item))) ? null : el('label', { class: 'wk-tick' }, el('input', { type: 'checkbox', checked: ticked.has(keyOf(item)), 'aria-label': 'Choose ' + title, onchange: ({ target }) => { if (target.checked) ticked.add(keyOf(item)); else ticked.delete(keyOf(item)); paintBar(); } })), el('span', { class: 'wk-kind', text: KIND[item.kind] }), !done ? lineMenu('More for ' + title, () => menuOf(item, name)) : null),
    el('h4', {}, el('button', { type: 'button', class: 'crm-link', text: title, onclick: () => openCard(item) })),
    WORDS.includes(item.kind) && item.title ? el('p', { class: 'wb-words', text: '“' + item.title + '”' }) : null,
    customer && customer !== title ? el('p', { class: 'crm-meta', text: customer }) : null,
    done ? null : el('p', { class: 'crm-meta pf-line' }, item.person ? personFace(item.person) : null, whose(item) + you(item.person) + (item.given && item.given !== item.person ? ', from ' + workName(item.given) : '')),
    el('p', { class: 'crm-meta wb-when', 'data-tone': item.when === 'late' && !done ? 'bad' : null, text: whenOf(item) }), stateOf(item),
    task ? statusBox(item, name) : done ? null : el('div', { class: 'wb-moves' }, el('span', { text: MOVES[item.kind] }), el('div', { class: 'wb-buttons' }, buttonsOf(item))));
  // With a finger the card would be dragged instead of the page: there the Status box does it.
  if (task && !PHONE.matches) draggable(card, 'board:' + keyOf(item)); else card.classList.add('is-fixed');
  return card;
}
// ---------- A card, opened ----------
const storyPath = (item) => (['role', 'follow-up'].includes(item.kind) ? '/api/staff/roles/' + encodeURIComponent(item.role || item.id) + '/timeline' : '/api/staff/work/history?' + new URLSearchParams({ kind: item.kind, id: item.id }));
function openCard(first) {
  const key = keyOf(first), box = el('div', { class: 'wb-facts' }), current = () => byKey(key);
  let item = first;
  const story = isClosed(first) ? null : storyList(({ before }) => api(storyPath(first) + (before ? '?before=' + encodeURIComponent(before) : '')), { label: 'What happened with it', empty: 'Nothing happened yet.', shown: 12 });
  const talk = first.kind === 'task' ? commentForm(() => current() || item, story) : null;
  const sure = () => !talk?.typed() || window.confirm('Close without saving? What you typed is lost.');
  // Goes on to another page or window: this one makes room.
  const go = (run) => () => { if (sure()) { closeSheet(); run(); } };
  const draw = () => {
    item = current() || item;
    const column = columnOf(item), done = column === 'done', on = column && !done, given = item.given && item.given !== item.person ? workName(item.given) + you(item.given) : '';
    const more = on && givesWork() && canGive(item) ? [act('Give to', ({ currentTarget }) => openGive(currentTarget, [item])), hasDue(item) ? act('Due day', ({ currentTarget }) => openDue(currentTarget, [item])) : null] : [];
    const quick = on && item.kind === 'call' && isOver(item) ? [act('Showed up', go(() => outcome(item, 'done', 'showed up'))), act('No-show', go(() => outcome(item, 'no_show', 'no-show')))] : on && item.kind === 'follow-up' ? [act('Followed up', ({ currentTarget }) => followedUp(item, currentTarget))] : [];
    box.replaceChildren(el('div', { 'data-id': key }, facts([['Customer', item.customer?.name], ['Who has it', done || !column ? '' : whose(item) + you(item.person)], ['Given by', given], ['Stands in', !column ? 'Not on this board any more' : item.kind === 'task' ? '' : COLUMNS[column]],
      done ? ['Done', whenOf(item).slice(5)] : [item.kind === 'call' ? 'Time' : 'Due', whenOf(item).replace(/^(Late, was )?([Dd]ue )?/, '') + (item.when === 'late' ? ', late' : ''), item.when === 'late' ? 'bad' : '']]),
      on ? stateOf(item) : null, item.kind === 'task' && column ? statusBox(item, column) : null,
      el('div', { class: 'wb-actions' }, isClosed(item) ? el('p', { class: 'crm-meta', text: 'It is sent. Owners and admins follow what comes of it.' }) : el('button', { type: 'button', class: 'button primary compact', text: { support: 'Answer', website: 'Answer', chat: 'Answer', draft: 'Read', task: 'Open the task' }[item.kind] || 'Open', onclick: go(() => openWork(item)) }), quick, more, item.customer && me.can.has('ops') ? act('Open customer', go(() => openCustomer({ id: item.customer.id }))) : null)));
  };
  draw();
  openSheet({ kicker: KIND[first.kind], title: titleOf(first), body: [box, story && el('section', { class: 'wb-story' }, el('h3', { text: 'What happened' }), talk?.box, story.box)], leave: sure, closed: () => {
    sheet = null;
    catchUp();
    if (parts.board.contains(document.activeElement)) return;
    [...parts.board.querySelectorAll('.wb-card')].find((card) => card.dataset.id === key)?.querySelector('h4 button').focus({ preventScroll: true });
  } });
  // draw: at once, after a change made here. news: the answer of the server came, so the history has something new too.
  sheet = { box, draw: () => keepPlace(box, draw), news: () => story?.again() };
}
function commentForm(current, story) {
  const text = el('textarea', { rows: '2', maxlength: '2000' }), post = el('button', { type: 'submit', class: 'button secondary compact', text: 'Add comment' });
  const form = el('form', { class: 'portal-form wb-comment' }, el('label', {}, 'New comment', text), post);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = text.value.trim();
    if (!body) { text.focus(); return; }
    if (post.disabled) return;
    const resume = pause(post);
    try {
      const { createdAt } = await api('/api/staff/tasks/' + encodeURIComponent(current().id) + '/comments', { method: 'POST', data: { body } });
      current().version = createdAt; // a comment changes the version of its task
      if (text.value.trim() === body) text.value = '';
      await story.again();
      story.tell('Comment added.');
      mine('task');
      tell('gh:task-saved', { created: '' });
    } catch (error) { story.tell('Not added: ' + error.message, true); } finally { resume(); }
  });
  return { box: form, typed: () => Boolean(text.value.trim()) };
}
function columnBox(name) {
  const { items } = board.columns[name], total = sum(name, 0), late = name === 'done' ? 0 : sum(name, 1);
  const cards = el('ul', { class: 'crm-cards' }, shortList(items.map((item) => cardOf(item, name)), 'board ' + name, PHONE.matches ? 10 : 8));
  dropTarget(cards, 'board', (key) => { const item = byKey(key); if (item) setStatus(ticked.has(key) ? chosen().filter(({ kind }) => kind === 'task') : [item], name); });
  if (!items.length) cards.append(el('li', { class: 'crm-none', text: name === 'done' && choice.person === 'none' ? 'What is done was done by somebody.' : 'Nothing here.' }));
  return el('section', { class: 'crm-col wb-col', 'data-stage': name, 'aria-label': COLUMNS[name] },
    el('h3', {}, COLUMNS[name], late ? el('span', { class: 'wb-late', text: late + ' late' }) : null, el('span', { class: 'crm-col-count', text: String(total) })), cards,
    total > items.length ? el('p', { class: 'tw-facts', text: (name === 'done' ? 'The last ' : 'The most urgent ') + items.length + ' of ' + total + ' are here.' }) : null);
}

// ---------- Several at once ----------
function paintBar() {
  const items = chosen(), change = async (menu, button, ...more) => {
    const answer = await menu(button, items, ...more);
    for (const row of answer?.changed || []) ticked.delete(keyOf(row));
    showTicks();
  };
  paintWorkBar(parts.bar, items.length, [...(givesWork() ? [['Give to', (button) => change(openGive, button)], ['Due day', (button) => change(openDue, button), items.some(hasDue)]] : []), ['Status', (button) => change(openStatus, button, setStatus), items.some(({ kind }) => kind === 'task')], ['Dismiss', (button) => change((_, some) => dismissed(some), button), items.some(({ kind }) => kind === 'task')]],
    { clear: () => { ticked.clear(); showTicks(); }, home: () => parts.board.querySelector('.wk-tick input') || parts.refresh });
}
function showTicks() {
  for (const box of parts.board.querySelectorAll('.wk-tick input')) box.checked = ticked.has(box.closest('.wb-card').dataset.id);
  paintBar();
}

// ---------- The page ----------
const option = (value, text) => el('option', { value, text });
const field = (label, key) => { const select = el('select', { onchange: ({ target }) => choose({ [key]: target.value }) }); return [select, el('label', {}, label, select)]; };
function build() {
  const [person, personBox] = field('Person', 'person'), [by, byBox] = field('Given by', 'by'), [kind, kindBox] = field('Kind', 'kind'), [done, doneBox] = field('Done', 'done');
  parts = { person, by, kind, done, sub: el('span', { class: 'd-sub' }), refresh: act('Refresh', () => { stale.add('all'); read(); }), said: el('p', { class: 'portal-feedback', role: 'status', hidden: true }), foot: el('div'), bar: el('div', { class: 'wk-bar g-float', role: 'group', 'aria-label': 'The chosen cards', hidden: true }),
    pick: el('select', { class: 'wk-pick', 'aria-label': 'Which column', onchange: ({ target }) => { now = target.value; paint(); } }), board: el('div', { class: 'crm-board wb-board', role: 'group', 'aria-label': 'The work, by where it stands' }) };
  parts.refresh.classList.add('lk-refresh');
  by.append(option('', 'Anyone'), option('me', 'Me'));
  done.append(...TIMES.map(([value, text]) => option(value, text)));
  root.replaceChildren(el('div', { class: 'wk-head' }, el('h2', { id: 'work-board-title' }, 'Board ', helpButton('board'), ' ', parts.sub), workSwitch('board'), el('div', { class: 'wk-tools' }, parts.refresh)),
    el('div', { class: 'crm-toolbar wb-choice' }, givesWork() ? [personBox, byBox] : null, kindBox, doneBox), parts.said, parts.pick, parts.board, parts.foot, parts.bar);
  paintChoice();
}
function paintChoice() {
  const people = (board?.people || []).filter(({ email }) => email !== me.email).sort((a, b) => workName(a.email).localeCompare(workName(b.email)));
  if (choice.person.includes('@') && !people.some(({ email }) => email === choice.person)) people.push({ email: choice.person });
  parts.person.replaceChildren(option('me', 'Me'), option('all', 'Everybody'), ...people.map(({ email, away }) => option(email, workName(email) + (away ? ' (away)' : ''))), option('none', 'Nobody'));
  const kinds = board?.kinds || myKinds();
  parts.kind.replaceChildren(option('', 'All'), ...kinds.map((kind) => option(kind, KINDS[kind])));
  for (const key of Object.keys(choice)) parts[key].value = choice[key];
}
function paint() {
  parts.said.hidden = !problem;
  parts.said.toggleAttribute('data-error', Boolean(problem));
  parts.said.textContent = problem ? 'The board did not load: ' + problem : '';
  if (problem || !stale.has('all')) parts.board.removeAttribute('aria-busy');
  if (!board) return;
  if (!parts.person.contains(document.activeElement)) paintChoice();
  const open = ['todo', 'doing', 'waiting'], late = open.reduce((total, name) => total + sum(name, 1), 0);
  parts.sub.textContent = open.reduce((total, name) => total + sum(name, 0), 0) + ' open' + (late ? ' · ' + late + ' late' : '');
  parts.pick.replaceChildren(...Object.entries(COLUMNS).map(([name, text]) => option(name, text + ', ' + sum(name, 0))));
  parts.pick.value = now;
  const left = parts.board.scrollLeft, at = parts.board.contains(document.activeElement) ? document.activeElement : null, column = at?.closest('.wb-col')?.dataset.stage, place = [...(at?.closest('.wb-col')?.querySelectorAll('.wb-card') || [])].indexOf(at?.closest('.wb-card'));
  keepPlace(parts.board, () => { parts.board.replaceChildren(...Object.keys(COLUMNS).map(columnBox)); for (const one of parts.board.children) one.classList.toggle('is-now', one.dataset.stage === now); });
  // The card is gone, or stands in a column the phone does not show: the keyboard goes on with the next card of that column.
  if (at && (!parts.board.contains(document.activeElement) || !document.activeElement.checkVisibility())) {
    const next = [...parts.board.querySelectorAll('.wb-col[data-stage="' + column + '"] .wb-card')].filter((card) => card.checkVisibility());
    ((next[place] || next.at(-1))?.querySelector('h4 button') || (PHONE.matches ? parts.pick : parts.refresh)).focus({ preventScroll: true });
  }
  parts.board.scrollLeft = left;
  for (const key of [...ticked]) { const item = byKey(key); if (!item || columnOf(item) === 'done') ticked.delete(key); }
  paintBar();
  opened()?.draw();
  parts.foot.replaceChildren(...(board.stopped ? [el('p', { class: 'wk-grey' }, el('span', { text: plural(board.stopped, 'role') + (board.stopped === 1 ? ' waits or is over' : ' wait or are over') + '. ' + (board.stopped === 1 ? 'It has' : 'They have') + ' no card.' }))] : []));
}

// ---------- In step ----------
const AREAS = { queue: ['role', 'follow-up'], engine: ['role'], messages: ['support', 'website', 'call', 'chat', 'draft'], tasks: ['task'], other: ['call', 'service', 'role', 'follow-up'] };
function follow({ all: everything, changes }) {
  if (everything || changes.some(({ area }) => area === 'work')) { changed('all'); return; }
  const kinds = new Set(changes.flatMap(({ area }) => AREAS[area] || []));
  if (kinds.size) changed(...[...kinds].filter((kind) => !board || board.kinds.includes(kind)));
}

whenStaffReady((session) => {
  if (!root || !session.can.has('tasks')) return;
  me = session;
  const kept = recall(KEPT);
  if (kept && typeof kept === 'object') for (const key of Object.keys(choice)) if (typeof kept[key] === 'string') choice[key] = kept[key];
  if (!TIMES.some(([value]) => value === choice.done)) choice.done = 'today';
  if (!myKinds().includes(choice.kind)) choice.kind = '';
  if (!givesWork()) Object.assign(choice, { person: 'me', by: '' });
  root.addEventListener('gh:open', build, { once: true });
  onTabOpen(root, () => { if (!board || isOld(askedAt, AGAIN)) stale.add('all'); if (stale.size) read(); else paint(); });
  PHONE.addEventListener('change', () => { if (board && onScreen(root)) paint(); });
  addEventListener('gh:changed', ({ detail }) => follow(detail));
  addEventListener('gh:live', () => { if (!board) return; if (isOld(askedAt, AGAIN) || board.today !== dublinDay()) stale.add('all'); catchUp(); });
  addEventListener('gh:customer-changed', ({ detail }) => { if (!detail.live) mine(...board?.kinds.filter((kind) => !['website', 'chat'].includes(kind)) || []); });
  addEventListener('gh:work-changed', ({ detail }) => (detail.team || detail.leads.length ? mine('all') : mine(...new Set([...detail.changed, ...detail.refused].map(({ kind }) => kind).filter((kind) => Object.hasOwn(KINDS, kind))))));
  addEventListener('gh:roles-done', () => mine('role'));
  document.addEventListener('gh:inbox-changed', () => mine(...AREAS.messages.filter((kind) => !board || board.kinds.includes(kind))));
  document.addEventListener('gh:task-saved', () => mine('task'));
});
