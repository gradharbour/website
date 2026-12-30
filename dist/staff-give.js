// Who has a piece of work, and the menu that gives it to somebody: the same on every screen of Operations (server/team-work.mjs).
//   whose(item)                    "Anna", "Anna (lead)", "Ben for Anna", "Nobody"
//   openGive(button, items)        the menu at the pressed button: the lead first, then who has the least open, "Nobody" last
//   openDue(button, items)         the due day of roles and tasks
//   openLeads(button, customers)   who is the lead of these customers: [{ id, name, lead }]
//   leadButton(row), leadFilter, hasLead   the lead in a list of customers and its filter (Customers, Control)
//   workBadge(item)                "Anna (lead)" on a line of any screen, which follows what is given on this page by itself; workMenu(item) its button
//   paintWorkBar(bar, …)            the bar of what is ticked on a page: how many, its buttons, and × to choose nothing
//   giveItems, giveLeads           the same without a menu, for a button that says already who gets it
//   giveChoices(team, items), openDay(button, items), dismissTasks(items)   parts of the menu of one line (staff-line-menu.js)
//   openStatus(button, tasks)     the statuses, for tasks with their version. moveTasks(tasks, status) moves them without asking
//   chooseAt(button, null, label, choices)  the menu itself, for another question about work
// items: { kind, id, own, lead, person, title, customer: { id, name } }, a line of GET /api/staff/work or made by the screen. Every one of them
// answers with what the server says ({ changed, refused, undo }, or null when nothing was chosen), shows it in one message with Undo, and
// tells the page with gh:work-changed: { changed: [{ kind, id, own, person, due, customer }], leads: [{ id, lead, person }], refused }.
// teamChanged() (staff-crm-kit.js) says with the same event, and team: true in it, that somebody is away or back, has another limit or left.
import { api } from '/portal-shared.js';
import { sheetIsOpen } from '/dash-detail.js';
import { dayLabel, el, whenStaffReady } from '/staff-crm-kit.js';
import { hang } from '/staff-customer-kit.js';
import { personFace } from '/staff-animals.js';
import { beforeList } from '/staff-desk.js';
import { pick } from '/staff-pick.js';

let me = { email: '', can: new Set() };
whenStaffReady((session) => { me = session; });
export const givesWork = () => me.can.has('tasks-all'); // the server asks again
// What somebody with each access can have: the kinds of work, and 'lead' of a customer. Owners and admins can have all of it (ROLE_CAN and WORK_GROUPS on the server).
const HAS = { applications: ['role', 'task'], bookings: ['website', 'chat', 'task'], none: [] };
export const mayHave = (role, kind) => !HAS[role] || HAS[role].includes(kind);

// ---------- Names ----------
// The part before the @, as in Tasks. When two people share it, the whole address says who it is.
const shorts = new Map();
const shortName = (email) => { const name = email.split(/[@.+_-]/)[0]; if (name === 'applydesk') return 'ApplyJet'; return name.charAt(0).toUpperCase() + name.slice(1); };
export function workName(email) {
  if (!email) return 'Nobody';
  const short = shortName(email);
  const all = shorts.get(short) || shorts.set(short, new Set()).get(short);
  all.add(email);
  return all.size > 1 ? email : short;
}
export const you = (email) => (email === me.email ? ' (you)' : '');
// own: its own person, or assignee as a task says it. person: who does it today, which is somebody else while its person is away.
export function whose({ own, assignee, lead, person }) {
  const its = own ?? assignee ?? null;
  if (!person) return 'Nobody';
  if (person === its) return workName(person);
  if (!its && person === lead) return workName(person) + ' (lead)';
  return workName(person) + ' for ' + workName(its || lead);
}

// ---------- On a line of another screen ----------
// The badge writes what was given into its item, so the menu of the same line knows who has it now. Without anybody it is empty and not seen.
const badges = new Set();
export function workBadge(item) {
  const badge = el('span', { class: 'wk-with' });
  badge.item = item;
  drawBadge(badge);
  badges.add(new WeakRef(badge));
  return badge;
}
function drawBadge(badge) {
  badge.hidden = !badge.item.person;
  badge.textContent = badge.item.person ? whose(badge.item) : '';
  badge.title = badge.hidden ? '' : 'Who does this';
}
export const workMenu = (item, text = 'Give to') => (givesWork() && canGive(item) ? el('button', { type: 'button', class: 'button secondary compact', text, onclick: ({ currentTarget }) => openGive(currentTarget, [item]) }) : null);
// An item, or a row of a list with the same names, after something was given. true when it is about this one.
export function moveWork(item, { changed, leads }, kind = item.kind, customer = item.customer?.id) {
  const mine = changed.find((row) => row.kind === kind && row.id === item.id), lead = customer && leads.find((row) => row.id === customer);
  if (mine) Object.assign(item, { own: mine.own, person: mine.person }, mine.due === undefined ? {} : { due: mine.due });
  if (lead) Object.assign(item, { lead: lead.lead }, item.own ? {} : { person: lead.person });
  return Boolean(mine || lead);
}
window.addEventListener('gh:work-changed', ({ detail }) => {
  if (detail.team) known = null;
  for (const ref of badges) { const badge = ref.deref(); if (!badge) badges.delete(ref); else if (moveWork(badge.item, detail)) drawBadge(badge); }
});

// ---------- The bar of ticked lines ----------
// actions: [text, run(button), can it be pressed]. open: also seen with nothing ticked (a phone that is choosing). home: what gets the focus when the bar goes away.
export function paintWorkBar(bar, count, actions, { clear, home, open = false }) {
  const at = [...bar.children].indexOf(document.activeElement);
  bar.hidden = !count && !open;
  bar.replaceChildren(...(bar.hidden ? [] : [el('strong', { text: count + ' chosen', role: 'status' }),
    ...actions.map(([text, run, can = count > 0]) => el('button', { type: 'button', class: 'button secondary compact', text, disabled: !can, onclick: ({ currentTarget }) => run(currentTarget) })),
    el('button', { type: 'button', class: 'wk-x', 'aria-label': 'Choose nothing', text: '×', onclick: clear })]));
  if (at < 0) return;
  const next = bar.children[at];
  (next && !next.disabled ? next : bar.hidden ? home() : bar.lastElementChild)?.focus({ preventScroll: true });
}

// ---------- The order of today's roles ----------
// My work leaves it in this browser tab, the Apply queue offers the next one of it: [{ id, title, due, name }].
export const keepNext = (roles) => { try { sessionStorage.setItem('gh-work-next', JSON.stringify(roles)); } catch { /* this browser keeps nothing: no "Next" */ } };
export const nextRoles = () => { try { return JSON.parse(sessionStorage.getItem('gh-work-next') || '[]'); } catch { return []; } };

// ---------- The team and how much each has ----------
// The answer counts all open work, so it is kept for ten minutes and what is given here moves in it meanwhile.
let known = null;
let askedAt = 0;
export function staffTeam(fresh = false) {
  if (fresh || !known || Date.now() - askedAt > 600000) {
    askedAt = Date.now();
    const asked = known = api('/api/staff/work/team').then((answer) => { answer.people.forEach(({ email }) => workName(email)); return answer; });
    asked.catch(() => { if (known === asked) known = null; });
  }
  return known;
}
const change = (from, to, count = 1) => known?.then(({ people }) => {
  for (const person of people) {
    if (person.email === from) person.open = Math.max(0, person.open - count);
    if (person.email === to) person.open += count;
  }
}, () => {});

// ---------- The message ----------
// Its words are read out. It stays longer than other messages, because Undo here takes back what is saved, and it goes with its ×.
// In a window that is open over the page (a customer), nothing behind it can be pressed: there the message is in the window. About something that was done in an open sheet it stands over that sheet.
const region = () => {
  const over = [...document.querySelectorAll('dialog[open]')].at(-1);
  return (over ? over.querySelector('.d-toasts') : document.querySelector('body > .d-toasts')) || (over || document.body).appendChild(el('div', { class: 'd-toasts', role: 'status', 'aria-live': 'polite' }));
};
export function workToast(text, { undo = null, bad = false, seconds = undo ? 30 : 8 } = {}) {
  const back = undo ? el('button', { type: 'button', class: 'wk-undo', text: 'Undo' }) : null;
  const kept = seconds > 60; // what was shared out can be taken back for ten minutes, also when something else is done meanwhile
  const toast = el('div', { class: 'd-toast wk-toast' + (bad ? ' is-error' : '') + (kept ? ' is-kept' : '') + (sheetIsOpen() ? ' is-over' : '') }, el('span', { text }), back,
    el('button', { type: 'button', class: 'wk-toast-x', 'aria-label': 'Close this message', text: '×', onclick: () => toast.remove() }));
  const box = region();
  document.querySelectorAll(kept ? '.wk-toast' : '.wk-toast:not(.is-kept)').forEach((other) => other.remove()); // the newest one only: its Undo is about what was pressed last
  box.append(toast);
  const timer = setTimeout(() => toast.remove(), seconds * 1000);
  back?.addEventListener('click', async () => {
    clearTimeout(timer);
    back.disabled = true;
    try { await undo(); if (toast.isConnected) toast.remove(); } catch (error) { toast.remove(); workToast('That was not undone. ' + error.message, { bad: true }); }
  });
  return toast;
}
// For what can not be taken back once it is saved (the outcome of a call can send an email): it is saved after six seconds, or when the page is left.
const waiting = new Set();
export function workLater(text, { apply, revert, save }) {
  apply();
  const finish = () => {
    if (!waiting.delete(finish)) return;
    clearTimeout(timer);
    save().catch((error) => { revert(); workToast('Not saved: ' + error.message, { bad: true }); });
  };
  const timer = setTimeout(finish, 6000);
  waiting.add(finish);
  workToast(text, { seconds: 6, undo: async () => { if (waiting.delete(finish)) { clearTimeout(timer); revert(); } } });
}
window.addEventListener('pagehide', () => [...waiting].forEach((finish) => finish()));

// ---------- Giving ----------
const tellPage = (detail) => window.dispatchEvent(new CustomEvent('gh:work-changed', { detail: { changed: [], leads: [], refused: [], ...detail } }));
const post = (path, data) => api('/api/staff/work/' + path, { method: 'POST', data });
const keyOf = ({ kind, id }) => kind + ' ' + id;
const GIVEN = ['role', 'support', 'website', 'call', 'task'];
const DATED = ['role', 'task'];
export const canGive = ({ kind }) => GIVEN.includes(kind) || kind === 'chat';
export const hasDue = ({ kind }) => DATED.includes(kind);
const count = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);
const WORDS = { role: 'role', support: 'message', website: 'message', call: 'call', task: 'task', chat: 'WhatsApp chat' };
// "A. Example, 6 roles", "Data Analyst at Example Ltd", "9 pieces of work".
function about(items) {
  if (items.length === 1) return items[0].title && ['role', 'task'].includes(items[0].kind) ? items[0].title : (items[0].who || items[0].customer?.name || 'One ' + WORDS[items[0].kind]) + (items[0].title || items[0].who || items[0].customer ? ', ' + WORDS[items[0].kind] : '');
  const words = new Set(items.map(({ kind }) => WORDS[kind])), customers = new Set(items.map(({ customer }) => customer?.id || ''));
  const what = words.size === 1 ? count(items.length, [...words][0]) : items.length + ' pieces of work';
  return customers.size === 1 && items[0].customer ? items[0].customer.name + ', ' + what : what;
}
// Why some stayed as they were, each reason once.
function whyNot(refused, all) {
  if (!refused.length) return '';
  const reasons = [...new Set(refused.map(({ why }) => why))];
  return (all === refused.length ? '' : ' ' + count(refused.length, 'was', 'were') + ' not changed.') + ' ' + reasons.slice(0, 2).join(' ') + (reasons.length > 2 ? ' And ' + count(reasons.length - 2, 'other reason') + '.' : '');
}
// What Undo did: a piece that somebody changed since stays as it is now.
function undone({ changed, refused }) {
  if (!refused.length) return 'Undone.';
  return (changed.length ? 'Undone: ' + changed.length + ' back, ' : 'Nothing was undone: ') + count(refused.length, 'was', 'were') + ' changed since.';
}
const inParts = async (rows, most, send) => {
  const all = { changed: [], refused: [], undo: [] };
  for (let at = 0; at < rows.length; at += most) {
    const answer = await send(rows.slice(at, at + most));
    for (const key of Object.keys(all)) all[key].push(...answer[key]);
  }
  return all;
};
// A chat has its own way, with its version: a second person who answers it changes that.
async function giveChats(chats, to) {
  const answer = { changed: [], refused: [], undo: [] };
  for (const item of chats) {
    if (!to) { answer.refused.push({ kind: 'chat', id: item.id, now: item.own ?? null, why: 'A WhatsApp chat stays with a person. Hand it back to the assistant in the chat.' }); continue; }
    try {
      const { chat } = await api('/api/staff/whatsapp/chats/' + encodeURIComponent(item.id), { method: 'POST', data: { action: 'assign', to, version: item.version } });
      answer.changed.push({ kind: 'chat', id: item.id, own: chat.assignedTo, person: chat.assignedTo, version: chat.version });
      if (item.own) answer.undo.push({ ...item, own: chat.assignedTo, to: item.own, version: chat.version });
    } catch (error) { answer.refused.push({ kind: 'chat', id: item.id, now: item.own ?? null, why: error.message }); }
  }
  return answer;
}
// Somebody who is away gets it too, and the one who covers does it. person: who does the work of `to` today.
const standIn = (to, person) => (person === to ? '' : person ? ' (' + workName(person) + ' covers)' : ' (away)');
// to: an address, null for nobody (back to the lead), or undefined when only the due day changes.
export async function giveItems(items, to, { due } = {}) {
  const dated = due !== undefined, chosen = items.filter(dated ? hasDue : canGive), chats = chosen.filter(({ kind }) => kind === 'chat');
  const known_ = new Map(items.map((item) => [keyOf(item), item]));
  let answer;
  try {
    answer = await inParts(chosen.filter(({ kind }) => kind !== 'chat'), 500, (some) => post('assign', { items: some.map(({ kind, id, own = null }) => ({ kind, id, was: own, to: to === undefined ? own : to, ...(dated ? { due } : {}) })) }));
  } catch (error) { workToast(error.message, { bad: true }); return null; }
  const more = await giveChats(chats, to);
  for (const key of ['changed', 'refused']) answer[key].push(...more[key]);
  answer.refused.push(...items.filter((item) => !chosen.includes(item)).map(({ kind, id, own = null }) => ({ kind, id, now: own, why: dated ? 'Only a role or a task has a due day.' : 'Follow-ups, emails to approve and service work are always with the lead.' })));
  const at = (row) => ({ ...row, customer: known_.get(keyOf(row))?.customer || null });
  answer.changed = answer.changed.map(at);
  for (const row of answer.changed) if (!dated) change(known_.get(keyOf(row)).person, row.person);
  tellPage({ changed: answer.changed, refused: answer.refused });
  const done = answer.changed.map((row) => known_.get(keyOf(row))), people = [...new Set(answer.changed.map(({ person }) => person))];
  const who = to ? workName(to) + (people.length > 1 ? '' : standIn(to, people[0])) : people.length > 1 ? 'their leads' : people[0] ? workName(people[0]) : 'nobody';
  const where = dated ? due ? ', now due ' + dayLabel(due) : ', the due day is the usual one again' : ', now with ' + who;
  const back = answer.undo.length || more.undo.length ? async () => {
    const again = await inParts(answer.undo, 500, (some) => post('assign', { items: some }));
    for (const item of more.undo) { const one = await giveChats([item], item.to); again.changed.push(...one.changed); again.refused.push(...one.refused); }
    again.changed = again.changed.map(at);
    const before = new Map(answer.changed.map((row) => [keyOf(row), row]));
    for (const row of again.changed) if (!dated) change(before.get(keyOf(row))?.person, row.person);
    tellPage({ changed: again.changed, refused: again.refused });
    workToast(undone(again), { bad: !again.changed.length });
  } : null;
  workToast((done.length ? about(done) + where + '.' : 'Nothing was changed.') + whyNot(answer.refused, items.length), { undo: back, bad: !done.length });
  return answer;
}
// to: a status, or 'dismissed' for a task that nobody has to do. It is closed then without a person who did it.
// tasks: { id, title, version }. Of two people who move the same task only the first one does, and the second one hears of it.
export const TASK_STATUS = { todo: 'To do', doing: 'Doing', waiting: 'Waiting', done: 'Done' };
export async function moveTasks(tasks, to, others = 0) {
  const names = new Map(tasks.map(({ id, title }) => [id, title])), send = (rows) => inParts(rows, 500, (items) => post('status', { items }));
  const saved = () => document.dispatchEvent(new CustomEvent('gh:task-saved', { detail: { created: '' } }));
  let answer;
  try { answer = await send(tasks.map(({ id, version }) => ({ id, was: version, to }))); } catch (error) { workToast(error.message, { bad: true }); return null; }
  saved();
  const n = answer.changed.length, left = others ? ' ' + count(others, 'other follows its', 'others follow their') + ' record.' : '';
  workToast((n ? (n === 1 ? names.get(answer.changed[0].id) || 'One task' : count(n, 'task')) + ': ' + (to === 'dismissed' ? 'dismissed' : TASK_STATUS[to]) + '.' : 'Nothing was changed.') + whyNot(answer.refused, tasks.length) + left, { bad: !n, undo: answer.undo.length ? async () => {
    const again = await send(answer.undo);
    saved();
    workToast(undone(again), { bad: !again.changed.length });
  } : null });
  return answer;
}
export const dismissTasks = (items) => { const tasks = items.filter(({ kind }) => kind === 'task'); return moveTasks(tasks, 'dismissed', items.length - tasks.length); };
// move: how the screen moves them, when it shows more than a message.
export async function openStatus(button, items, move = moveTasks) {
  const tasks = items.filter(({ kind }) => kind === 'task'), to = await chooseAt(button, null, 'Status', Object.entries(TASK_STATUS).map(([value, label]) => ({ value, label })));
  return to === null ? null : move(tasks, to, items.length - tasks.length);
}
// customers: [{ id, name, lead }]. to: an address, or null for no lead.
export async function giveLeads(customers, to) {
  const names = new Map(customers.map(({ id, name }) => [id, name])), send = (some) => post('leads', some);
  let answer;
  try { answer = await inParts(customers, 200, (some) => send({ customers: some.map(({ id, lead = null }) => ({ id, was: lead })), to })); } catch (error) { workToast(error.message, { bad: true }); return null; }
  known = null; // all open work of these customers moved
  tellPage({ leads: answer.changed, refused: answer.refused.map((row) => ({ kind: 'customer', ...row })) });
  const n = answer.changed.length, what = n === 1 ? names.get(answer.changed[0].id) || 'One customer' : count(n, 'customer');
  workToast((n ? what + (to ? ', lead: ' + workName(to) + standIn(to, answer.changed[0].person) : ', no lead now') + '.' : 'Nothing was changed.') + whyNot(answer.refused, customers.length), { bad: !n, undo: answer.undo.length ? async () => {
    const again = await inParts(answer.undo, 200, (some) => send({ customers: some }));
    known = null;
    tellPage({ leads: again.changed, refused: again.refused.map((row) => ({ kind: 'customer', ...row })) });
    workToast(undone(again), { bad: !again.changed.length });
  } : null });
  return answer;
}

// Shares out what the preview showed (staff-share-out.js): choice is its question with its plan. Throws with the new preview when it is not true any more.
export async function shareWork(choice) {
  const roles = choice.what === 'roles', tell = (answer) => tellPage(roles ? { changed: answer.changed, refused: answer.refused } : { leads: answer.changed, refused: answer.refused.map((row) => ({ kind: 'customer', ...row })) });
  const answer = await post('share', { ...choice, preview: false }), n = answer.changed.length, gets = new Map();
  known = null;
  for (const { person } of answer.changed) gets.set(person, (gets.get(person) || 0) + 1);
  tell(answer);
  workToast((n ? count(n, roles ? 'role' : 'customer') + ' shared out: ' + [...gets].sort().map(([person, m]) => workName(person) + ' ' + m).join(', ') + '.' : 'Nothing was changed.') + whyNot(answer.refused, n + answer.refused.length), { bad: !n, ...(answer.undo.length ? { seconds: 600, undo: async () => {
    const again = await (roles ? inParts(answer.undo, 500, (items) => post('assign', { items })) : inParts(answer.undo, 200, (customers) => post('leads', { customers })));
    known = null;
    tell(again);
    workToast(undone(again), { bad: !again.changed.length });
  } } : {}) });
  return answer;
}

// ---------- The menu ----------
export const NOBODY = 'nobody';
// The drop-down of staff-pick.js, opened at the button that was pressed. Resolves with the choice, or with null when it was closed.
// place: where it stood when it was pressed (placeOf). It can be drawn anew while the team is on its way. Null: nothing was waited for.
export function chooseAt(button, place, label, choices, value = '') {
  place ??= placeOf(button);
  return new Promise((done) => {
    const here = button.isConnected, before = document.activeElement, at = here ? button.getBoundingClientRect() : place.at, root = pick(label, 'work', { value, choices, required: true });
    let chosen = null;
    root.classList.add('wk-float');
    for (const [key, size] of [['--x', at.left], ['--y', at.top], ['--w', at.width], ['--h', at.height]]) root.style.setProperty(key, Math.round(size) + 'px');
    // Inside a window that is open, else what is behind it could not be pressed.
    (place.inside || document.body).append(root);
    root.field.addEventListener('change', () => { chosen = root.field.value; });
    root.querySelector('.pick-pop').addEventListener('toggle', ({ newState }) => {
      if (newState !== 'closed') return;
      const held = root.contains(document.activeElement) || document.activeElement === document.body;
      root.remove();
      const back = here ? button : before; // the list that drew the button anew gave the keyboard to the new one
      if (held && back?.isConnected) back.focus({ preventScroll: true });
      done(chosen);
    });
    root.opener.click();
  });
}
// How much somebody has: "31 open, 7 of 10 today", or who works for them.
export const load = ({ away, open, rolesToday, limit }) => (away ? 'away: ' + (away.cover ? workName(away.cover) + ' covers' : 'nobody covers') : open + ' open' + (limit ? ', ' + rolesToday + ' of ' + limit + ' today' : ''));
const placeOf = (button) => ({ at: button.getBoundingClientRect(), inside: button.closest('dialog, .d-sheet') });
// Who is on the team, and the place of the pressed button. Null when that did not load, or when somebody went on with something else and the button is gone.
async function teamFor(button) {
  const place = placeOf(button), page = location.hash;
  let wentOn = false;
  const goOn = () => { wentOn = true; };
  for (const name of ['pointerdown', 'keydown']) document.addEventListener(name, goOn, true);
  button.setAttribute('aria-busy', 'true');
  try {
    const team = await beforeList(staffTeam());
    return button.isConnected || (!wentOn && location.hash === page && (!place.inside || place.inside.isConnected)) ? { ...team, place } : null;
  } catch (error) { workToast('The team did not load: ' + error.message, { bad: true }); return null; } finally {
    for (const name of ['pointerdown', 'keydown']) document.removeEventListener(name, goOn, true);
    button.removeAttribute('aria-busy');
  }
}
const oneOf = (values) => { const all = new Set(values.map((value) => value ?? null)); return all.size === 1 ? [...all][0] : null; };
function choicesOf(people, lead) {
  const byOpen = [...people].sort((a, b) => Boolean(a.away) - Boolean(b.away) || a.open - b.open || (a.email < b.email ? -1 : 1));
  const first = byOpen.filter(({ email }) => email === lead);
  return [...first, ...byOpen.filter(({ email }) => email !== lead)].map((person) => ({ value: person.email, label: (person.email === lead ? 'Lead: ' : '') + workName(person.email) + you(person.email), more: load(person), face: () => personFace(person.email) }));
}
// Who can get these items: the lead first, then who has the least open, "Nobody" last. has: who has them all now.
export function giveChoices(team, items) {
  const lead = oneOf(items.map((item) => item.lead)), has = oneOf(items.map((item) => item.own || item.lead));
  // A role that waits for a decision is for somebody who may decide on it, as a lead does.
  const people = team.people.filter(({ role }) => items.every(({ kind, step }) => mayHave(role, kind) && (kind !== 'role' || step !== 'ready-to-decide' || mayHave(role, 'lead'))));
  const leads = items.some((item) => item.lead);
  return { has, choices: [...choicesOf(people, lead), { value: NOBODY, label: leads ? 'Nobody (back to the lead)' : 'Nobody (shared list)' }] };
}
export async function openGive(button, items) {
  const team = await teamFor(button);
  if (!team) return null;
  const { has, choices } = giveChoices(team, items), to = await chooseAt(button, team.place, 'Give to', choices, has || '');
  return to === null ? null : giveItems(items, to === NOBODY ? null : to);
}
export async function openLeads(button, customers) {
  const team = await teamFor(button);
  if (!team) return null;
  const lead = oneOf(customers.map((row) => row.lead));
  const to = await chooseAt(button, team.place, 'Lead', [...choicesOf(team.people.filter(({ role }) => mayHave(role, 'lead')), null), { value: NOBODY, label: 'Nobody' }], lead || (customers.every((row) => !row.lead) ? NOBODY : ''));
  return to === null || (to === NOBODY ? null : to) === lead && customers.every((row) => (row.lead ?? null) === lead) ? null : giveLeads(customers, to === NOBODY ? null : to);
}
// The filter "Lead" over a list of customers: the leads there are, the own name first, and those without one. Answers with what is chosen now.
export function leadFilter(select, rows, value) {
  const leads = [...new Set(rows.map((row) => row.lead).filter(Boolean))].sort((a, b) => Number(b === me.email) - Number(a === me.email) || a.localeCompare(b));
  select.replaceChildren(el('option', { value: '', text: 'Anybody' }), ...leads.map((email) => el('option', { value: email, text: workName(email) + you(email) })), el('option', { value: NOBODY, text: 'Nobody' }));
  select.value = leads.includes(value) || value === NOBODY ? value : '';
  return select.value;
}
export const hasLead = (row, value) => !value || (value === NOBODY ? !row.lead && !row.team : row.lead === value); // a team account has none
// The lead of one customer in a list: the name is a button that changes it. rows: for many at once.
export const chooseLead = (button, rows) => openLeads(button, rows.map((row) => ({ id: row.id, name: row.name || row.email, lead: row.lead })));
export const leadButton = (row, more = {}) => (row.team ? null : el('button', { type: 'button', class: 'cd-drop is-quiet cd-lead', 'aria-haspopup': 'listbox', 'data-tone': row.lead ? null : 'muted', 'aria-label': 'Lead of ' + (row.name || row.email) + ': ' + workName(row.lead) + '. Change', text: workName(row.lead), onclick: ({ currentTarget }) => chooseLead(currentTarget, [row]), ...more }));
export async function openDue(button, items) {
  const team = await teamFor(button);
  if (!team) return null;
  const own = items.some(({ due }) => due);
  const day = await chooseAt(button, team.place, 'Due day', [{ value: team.today, label: 'Today' }, { value: team.nextWorkday, label: 'Next working day', more: dayLabel(team.nextWorkday) }, { value: 'choose', label: 'Choose a day' },
    ...(own ? [{ value: 'usual', label: items.every(({ kind }) => kind === 'task') ? 'No due day' : 'The usual day' }] : [])], '');
  if (day === 'choose') return chooseDay(button, team.place, team.today, items);
  return day === null ? null : giveItems(items, undefined, { due: day === 'usual' ? null : day });
}
// Another day than the ones a menu offers by name.
export async function openDay(button, items) {
  const team = await teamFor(button);
  return team && chooseDay(button, team.place, team.today, items);
}
// A small form at the button, with one date.
function chooseDay(button, place, today, items) {
  return new Promise((done) => {
    const day = el('input', { type: 'date', name: 'day', required: true, min: today, max: '2100-12-31', value: today });
    const pop = el('form', { class: 'cd-pop is-form wk-day', popover: 'auto', 'aria-label': 'Due day' }, el('label', {}, 'Due day', day), el('button', { type: 'submit', class: 'button primary compact', text: 'Set the day' }));
    let answer = null;
    pop.addEventListener('submit', (event) => { event.preventDefault(); answer = giveItems(items, undefined, { due: day.value }); pop.hidePopover(); });
    pop.addEventListener('toggle', ({ newState }) => {
      if (newState === 'open') { day.focus({ preventScroll: true }); return; }
      const held = pop.contains(document.activeElement) || document.activeElement === document.body;
      pop.remove();
      button.removeAttribute('aria-expanded');
      if (held && button.isConnected) button.focus({ preventScroll: true });
      done(answer);
    });
    // Without the button the form hangs where it was.
    hang(pop, button.isConnected ? button : Object.assign(el('span'), { getBoundingClientRect: () => place.at }));
    (place.inside || document.body).append(pop);
    pop.showPopover();
  });
}
