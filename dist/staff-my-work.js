// Operations > My work (#my-work): the first page for everybody on the team. What I have to do, late and today first, the roles of one customer
// together, and one button on each line that opens the place where the work is done. This page takes no role and answers nothing by itself.
// GET /api/staff/work gives the list (server/team-work.mjs). It is read once and then kept in step: a change of a colleague or of my own reads
// only that customer or that kind again. Giving work to somebody is staff-give.js, the same menu as everywhere.
// From the Team view (staff-team-work.js), another part of this page, it shows the list of a colleague or the shared list the same way. The third
// part is the board (staff-work-board.js).
import { api } from '/portal-shared.js';
import { REASONS } from '/staff-apply-queue-rules.js';
import { chip, dayLabel, daysSince, dublinDay, el, firstLoad, openCustomer, teamChanged, whenStaffReady } from '/staff-crm-kit.js';
import { drop, plural } from '/staff-customer-kit.js';
import { lineMenu } from '/staff-line-menu.js';
import { cardOf, foldAway, inUse, isOld, onScreen, onTabOpen, pause, shortWhen, timeOf, whenFree } from '/staff-desk.js';
import { canGive, dismissTasks, giveItems, givesWork, hasDue, keepNext, moveTasks, openDue, openGive, paintWorkBar, workLater, workName, workToast } from '/staff-give.js';
import { helpButton } from '/staff-help.js';
import { openWorkSettings } from '/staff-work-settings.js';

const root = document.getElementById('my-work-list');
const team = document.getElementById('team-work');
const board = document.getElementById('work-board');
const PATH = '/api/staff/work';
const HOUR = 3600000;
const SHOWN = matchMedia('(max-width: 720px)').matches ? 8 : 15; // lines of a part before "Show all"
const AGAIN = 60 * 60; // seconds: older than this the whole list is read again
const GROUP = { role: 'roles', 'follow-up': 'roles', support: 'messages', website: 'messages', chat: 'messages', draft: 'messages', call: 'calls', task: 'tasks', service: 'tasks' };
const FREE = ['website', 'call', 'chat', 'task']; // the kinds that can be without a customer, read again by themselves
const FILTERS = [['all', 'All'], ['roles', 'Roles'], ['messages', 'Messages'], ['calls', 'Calls'], ['tasks', 'Tasks']];
const PRIORITY = { high: ['High', 'warn'], urgent: ['Urgent', 'bad'] };

let me = { email: '', can: new Set() };
let whom = null; // whose list this is: null for mine, an address for a colleague's, 'shared' for what nobody has
let own = null; // the last answer about that person, kept in step
let shared = null; // and the one about the shared list, read when it is opened
let sharedOpen = null; // null: nobody chose yet, so it is open when I have nothing to do
let askingShared = false;
let laterOpen = false;
let filter = 'all';
let askedAt = 0;
let first = true; // my list is asked for while the page starts (firstLoad)
let problem = '';
let picking = false; // on a phone the ticks come with "Select"
const ticked = new Set();
const unfolded = new Set();
const old = { all: false, customers: new Set(), kinds: new Set() }; // what changed since it was read
const leaving = new Set(); // answered here and not saved yet: an answer of the server that still has it does not bring it back
let parts = null;

const keyOf = (item) => item.kind + ' ' + item.id;
const lines = () => [...(own?.items || []), ...(shared?.items || [])];
const isShared = (item) => item.why === 'shared';
const his = () => (whom === null ? me.email : whom === 'shared' ? null : whom);
// The address of this list, or of a part of it.
const asks = (query = '') => { const all = [whom ? 'person=' + encodeURIComponent(whom) : '', query].filter(Boolean).join('&'); return PATH + (all ? '?' + all : ''); };
const counted = (item) => item.why !== 'held';
const byKey = (key) => lines().find((item) => keyOf(item) === key);

// ---------- The order ----------
// As the server has it (workOrder): calls within the hour, late, today, later; the roles of one customer together, the most urgent one first.
function inOrder(items) {
  const now = Date.now();
  const keyed = items.map((item) => {
    const at = Date.parse(item.since);
    const part = item.kind === 'call' && at <= now + HOUR && at > now - HOUR ? 0 : { late: 1, today: 2, later: 3 }[item.when];
    return { item, part, block: part + ' ' + (item.kind === 'role' ? 'customer ' + item.customer.id : keyOf(item)), key: [part, item.step === 'needs-person' ? 0 : 1, item.due || '9', item.since || '9', item.id].join(' ') };
  }).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const first = new Map();
  for (const { block, key } of keyed) if (!first.has(block)) first.set(block, key);
  return keyed.sort((a, b) => (first.get(a.block) < first.get(b.block) ? -1 : first.get(a.block) > first.get(b.block) ? 1 : 0));
}
// "Next" on the Apply queue goes through these (staff-apply-queue.js). A role somebody else holds is not one of them.
function keepOrder() {
  if (whom || !onScreen(root)) return; // the queue goes on in the order it was left with
  const roles = inOrder(own.items).map(({ item }) => item).filter((item) => item.kind === 'role' && !(item.held && item.held.by !== me.email));
  keepNext(roles.map(({ id, title, due, customer }) => ({ id, title, due, name: customer.name })));
}

// ---------- Reading ----------
const count = (answer, items, by) => { for (const item of items) if (counted(item)) { answer.counts.open += by; if (item.when !== 'later') answer.counts[item.when] += by; } };
// A small answer takes the place of the lines it is about. The numbers move by the difference, because a long list is not here in full.
function putIn(answer, part, about) {
  const gone = answer.items.filter(about);
  count(answer, gone, -1);
  count(answer, part.items, 1);
  answer.items = [...answer.items.filter((item) => !about(item)), ...part.items];
  if (answer.waits && part.waits) {
    for (const [id, n] of Object.entries(answer.waits)) if (about({ customer: { id } })) { answer.counts.stopped -= n; delete answer.waits[id]; }
    for (const [id, n] of Object.entries(part.waits)) { answer.counts.stopped += n; answer.waits[id] = n; }
  }
  for (const key of ['done', 'sent']) if (part.counts[key] !== undefined) answer.counts[key] = part.counts[key];
}
// What I gave or saved on this page since an answer was asked for is newer than that answer: it is asked for again.
let saves = 0;
// news: nobody asked for it, so a list that does not load says nothing. Asked for or not, a new answer takes the place of lines that stand
// here only when nobody is at work in them by then: somebody who pressed Refresh may have a menu open when it comes.
const mayDraw = () => !own || !parts || !inUse(parts.body) || (whenFree('my-work', catchUp, parts.body), false);
async function read({ news = false, quiet = false } = {}) {
  const before = saves;
  const at = Date.now(), list = whom;
  const all = !own || old.all || isOld(askedAt, AGAIN) || old.customers.size > 60;
  const [customers, kinds] = [[...old.customers], [...old.kinds]];
  const about = [...Array(Math.ceil(customers.length / 20)).keys()].map((n) => ({ query: 'customers=' + customers.slice(n * 20, n * 20 + 20).map(encodeURIComponent).join(','), of: (item) => item.customer && customers.slice(n * 20, n * 20 + 20).includes(item.customer.id) }));
  if (kinds.length) about.push({ query: 'kinds=' + kinds.join(','), of: (item) => kinds.includes(item.kind) });
  if (!all && !about.length) return;
  const wantShared = !whom && (sharedOpen || (shared && sharedOpen !== false));
  // Cleared before asking: what changes while the answer is on its way is asked again.
  [old.all, old.customers, old.kinds] = [false, new Set(), new Set()];
  const again = () => { old.all ||= all; customers.forEach((id) => old.customers.add(id)); kinds.forEach((kind) => old.kinds.add(kind)); };
  // False: this answer is not used, and what it is about is asked for again, at once or when nobody is at work.
  const good = () => { if (before === saves && mayDraw()) return true; again(); return false; };
  const askAgain = () => (before === saves ? undefined : read({ news, quiet }));
  const resume = parts && !quiet && !news ? pause(parts.refresh) : () => {};
  try {
    if (all) {
      const [mine, theirs] = await Promise.all([first && !whom && !saves ? firstLoad(PATH) : api(asks()), wantShared ? api(PATH + '?person=shared') : null]);
      if (list !== whom) return; // another list is asked for by now
      if (!whom) first = false;
      if (!good()) return await askAgain();
      [own, shared, askedAt] = [mine, theirs, at];
    } else {
      const answers = await Promise.all(about.map(({ query }) => Promise.all([api(asks(query)), shared ? api(PATH + '?person=shared&' + query) : null])));
      if (list !== whom) return;
      if (!good()) return await askAgain();
      answers.forEach(([mine, theirs], index) => { putIn(own, mine, about[index].of); if (shared && theirs) putIn(shared, theirs, about[index].of); });
    }
    leave();
    problem = '';
  } catch (error) {
    if (list !== whom) return;
    if (own) again();
    if (news) return;
    problem = error.message;
  } finally { resume(); }
  if (sharedOpen === null && !whom && own && !shared && !own.items.length && !problem) { await readShared(); return; }
  paint();
}
async function readShared() {
  if (askingShared) return;
  askingShared = true;
  try {
    let before, answer;
    do { before = saves; answer = await api(PATH + '?person=shared'); } while (before !== saves);
    if (!whom) { shared = answer; leave(); problem = ''; } // the list of a teammate has no shared one beside it
  } catch (error) { if (!whom) problem = error.message; }
  askingShared = false;
  if (whom) return;
  paint();
}

// ---------- One line ----------
const goTo = (hash) => { if (location.hash === hash) window.dispatchEvent(new Event('hashchange')); else location.hash = hash; };
const send = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
// The line opens after its page is shown: what is hidden can not get the focus.
const goToLine = (hash, detail) => { window.addEventListener('hashchange', () => send('gh:open-line', detail), { once: true }); goTo(hash); };
const minutesTo = (item) => Math.round((Date.parse(item.since) - Date.now()) / 60000);
export const callName = (item) => (item.step === 'session' ? '1-on-1 session' : 'Intro call') + ' with ' + (item.who || item.customer?.name || 'a visitor');
// Where the work is done: the pack of a role, the message, the task. Nothing is taken by opening it.
const OPEN = {
  role: (item) => goTo('#apply-queue?match=' + encodeURIComponent(item.id)),
  support: (item) => goToLine('#inbox', { kind: 'support', id: item.id }),
  // Found by the name on the form, and without one by its first words.
  website: (item) => send('gh:open-message', { id: item.id, name: item.who || item.title.trim().split(/\s+/).slice(0, 6).join(' ').slice(0, 100) }),
  chat: (item) => goToLine('#whatsapp', { kind: 'chat', id: item.id }),
  call: (item) => (item.who ? send('gh:open-message', { name: item.who }) : openCustomer({ id: item.customer?.id })),
  task: (item) => send('gh:open-task', { id: item.id }),
  'follow-up': (item) => openCustomer({ id: item.customer.id, tab: 'jobs', job: item.role }),
  draft: (item) => goToLine('#mail-drafts', { kind: 'draft', id: item.id }),
  service: (item) => openCustomer({ id: item.customer.id, tab: 'services' }),
};
export const openWork = (item) => OPEN[item.kind](item);
// What is late and due for me, for the bell: from the list that stands here, or asked for when that is old or somebody else's.
export const workCounts = async () => (own && !whom && !isStale() && !isOld(askedAt, 300) ? own : await api(PATH)).counts;
const LABEL = { support: 'Message', website: 'Message', chat: 'WhatsApp', call: 'Call', task: 'Task', 'follow-up': 'Follow up', draft: 'Email to approve', service: 'Service work' };
const BUTTON = { support: 'Answer', website: 'Answer', chat: 'Answer', draft: 'Read' };
// "Done" takes the line away and the next one moves up under the pointer: the second click of a double click would answer for that one.
const press = (text, run, about) => el('button', { type: 'button', class: 'button secondary compact wk-main', text, 'aria-label': text + ': ' + about, onclick: (event) => { if (!(event.detail > 1)) run(event); } });

// What stands between the title and the button: what it waits for, and who has it open.
function stateOf(item) {
  const out = [];
  if (item.kind === 'role') {
    out.push(item.questions ? chip(plural(item.questions, 'question') + ' to answer', 'warn') : item.step === 'needs-person' ? chip('Needs a person' + (item.reason ? ': ' + (REASONS[item.reason] || item.reason) : ''), 'warn') : el('span', { text: item.step === 'ready-to-decide' ? 'To decide' : 'Ready to apply' }));
    if (item.held) out.push(el('span', { text: (item.held.by === me.email ? 'You have it open' : workName(item.held.by) + ' has it open') + ' until ' + timeOf(item.held.until) }));
    if (item.why === 'held') out.push(el('span', { text: item.own || item.lead ? workName(item.own || item.lead) + '’s role' : 'Nobody’s own role' }));
  }
  if (item.why === 'cover') out.push(chip(workName(item.own || item.lead) + '’s', 'info', (whom ? workName(whom) + ' covers' : 'You cover') + ' for ' + workName(item.own || item.lead) + '.'));
  if (PRIORITY[item.priority]) out.push(chip(...PRIORITY[item.priority]));
  // Why nobody has it. Only a customer has a lead, so a visitor's message says nothing about one.
  if (isShared(item) && (item.customer || item.nobody !== 'No lead')) out.push(el('span', { class: 'wk-why', text: item.nobody }));
  return out;
}
function whenOf(item) {
  if (item.kind === 'call') {
    const left = minutesTo(item);
    return left <= 0 ? 'was ' + (left > -60 ? plural(-left, 'minute') + ' ago' : dublinDay(new Date(item.since)) === own.today ? 'today, ' + timeOf(item.since) : dayLabel(dublinDay(new Date(item.since))) + ', ' + timeOf(item.since))
      : left <= 60 ? 'in ' + plural(left, 'minute') : (dublinDay(new Date(item.since)) === own.today ? 'today' : dayLabel(dublinDay(new Date(item.since)))) + ', ' + timeOf(item.since);
  }
  if (['support', 'website', 'chat', 'draft'].includes(item.kind)) return item.since ? daysSince(item.since) ? plural(daysSince(item.since), 'day') : shortWhen(item.since) : '';
  return item.due ? 'due ' + shortWhen(item.due) : '';
}
function mainOf(item) {
  const about = item.title || item.who || LABEL[item.kind];
  if (isShared(item) && (canGive(item) && (me.can.has('ops') || ['website', 'chat'].includes(item.kind)))) return [press(givesWork() ? 'Give to me' : 'Take it', () => giveItems([item], me.email), about)];
  if (item.kind === 'role' && item.questions && !whom && asked?.asks(item.id) && (!item.held || item.held.by === me.email)) return [press('Answer', () => asked.show(item.customer.id), about)];
  if (item.kind === 'role') return item.held && item.held.by !== me.email ? [] : [press(item.step === 'ready-to-decide' ? 'Decide' : 'Open', () => OPEN.role(item), about)];
  if (item.kind === 'call') {
    const left = minutesTo(item);
    if (left <= 0) return [press('Showed up', () => outcome(item, 'done', 'showed up'), callName(item)), press('No-show', () => outcome(item, 'no_show', 'no-show'), callName(item)),
      ...(left > -60 && item.link ? [join(item)] : [])];
    return left <= 60 && item.link ? [join(item)] : [press('Open', () => OPEN.call(item), callName(item))];
  }
  // An employer's email that a person has to read is answered in its box (staff-mail.js), and the answer finishes the task.
  if (isMail(item)) return [press('Read', () => OPEN.task(item), about)];
  if (item.kind === 'task') return [press('Done', () => taskDone(item), about)];
  return [press(BUTTON[item.kind] || 'Open', () => OPEN[item.kind](item), about)];
}
const join = (item) => el('a', { class: 'button secondary compact wk-main', href: item.link, target: '_blank', rel: 'noopener noreferrer', text: 'Join', 'aria-label': 'Join: ' + callName(item) });

function row(item, grouped = false) {
  const key = keyOf(item), name = item.customer?.name || '';
  const title = item.kind === 'call' ? callName(item) : ['support', 'website', 'chat'].includes(item.kind) ? item.who || name || (item.kind === 'chat' ? 'WhatsApp number' : 'A visitor') : item.title;
  const words = ['support', 'website', 'chat'].includes(item.kind) && item.title ? '“' + item.title + '”' : '';
  const tick = givesWork() && canGive(item) ? el('label', { class: 'wk-tick' }, el('input', { type: 'checkbox', checked: ticked.has(key), 'aria-label': 'Choose ' + title, onchange: ({ target }) => { target.checked ? ticked.add(key) : ticked.delete(key); paintBar(); } })) : null;
  return el('li', { class: 'wk-line' + (grouped ? ' is-grouped' : ''), 'data-id': key, 'data-when': item.when, tabindex: '-1' }, tick ?? el('span', { class: 'wk-tick' }),
    el('div', { class: 'wk-what' }, LABEL[item.kind] ? el('span', { class: 'wk-kind', text: LABEL[item.kind] }) : null, el('button', { type: 'button', class: 'wk-title', text: title, onclick: () => OPEN[item.kind](item) }),
      words ? el('span', { class: 'wk-words', text: words }) : null, !grouped && name && name !== title ? el('span', { class: 'wk-about', text: name }) : null),
    el('div', { class: 'wk-mid' }, el('div', { class: 'wk-state' }, stateOf(item)), el('span', { class: 'wk-when', text: whenOf(item) })),
    el('div', { class: 'wk-side' }, mainOf(item), lineMenu('More for ' + title, () => menuOf(item, title))));
}
// The menu of a line (staff-line-menu.js): what can be done with it, who gets it, which day, and for a task where it stands or that nobody has to do it.
const isMail = (item) => item.kind === 'task' && /^mail-[0-9a-f]{32}$/.test(item.id); // an email that somebody has to read
function menuOf(item, title) {
  const over = item.kind === 'call' && minutesTo(item) <= 0, task = item.kind === 'task', own = !isShared(item), open = ['open', task || !BUTTON[item.kind] ? 'Open' : BUTTON[item.kind], () => OPEN[item.kind](item)];
  // How a call went can be said by whoever knows it, also when nobody has the call.
  const main = over ? [['done', 'Showed up', () => outcome(item, 'done', 'showed up')], ['dismiss', 'No-show', () => outcome(item, 'no_show', 'no-show')]] : task && !isMail(item) && (own || givesWork()) ? [['done', 'Done', () => taskDone(item)], open] : [open];
  const back = item.own && canGive(item) && item.kind !== 'chat' && (givesWork() || (item.kind === 'website' && item.own === me.email));
  return { item, title, about: [item.customer?.name !== title ? item.customer?.name : '', whenOf(item)].filter(Boolean).join(' · '), main,
    status: task && !isMail(item) && (own || givesWork()) ? [item.step, (to) => moveTasks([item], to)] : null,
    more: [over ? open : null, back && !givesWork() ? ['back', 'Put it back', () => giveItems([item], null)] : null, item.customer && me.can.has('ops') ? ['person', 'Open customer', () => openCustomer({ id: item.customer.id })] : null,
      givesWork() && canGive(item) ? ['select', 'Choose several', () => { picking = true; ticked.add(keyOf(item)); paint(); }] : null].filter(Boolean),
    dismiss: task && !isMail(item) && (own || givesWork()) ? () => dismissed(item) : null };
}

// ---------- What is done here at once ----------
// Takes a line off the lists (a role nobody has that I hold stands in both). What it returns puts it back, once, also when the lists were read again.
function take(item) {
  const same = (one) => keyOf(one) === keyOf(item);
  const was = [() => own, () => shared].map((list) => [list, list()?.items.find(same)]).filter(([, line]) => line);
  for (const [list, line] of was) { count(list(), [line], -1); list().items = list().items.filter((one) => one !== line); }
  return () => { for (const [list, line] of was) if (list() && !list().items.some(same)) { count(list(), [line], 1); list().items.push(line); } };
}
const leave = () => { for (const key of leaving) { const item = byKey(key); if (item) take(item); } };
function outcome(item, status, words) {
  const key = keyOf(item);
  let back = () => {};
  workLater(callName(item) + ': ' + words + '.', { apply: () => { leaving.add(key); back = take(item); paint(); }, revert: () => { leaving.delete(key); back(); paint(); },
    save: () => api('/api/staff/intro-calls/' + encodeURIComponent(item.id), { method: 'PATCH', keepalive: true, data: { status } }).then(() => { saves += 1; leaving.delete(key); stale(item.customer?.id, 'call'); catchUp(); }) });
}
async function taskDone(item) {
  const save = (status, updatedAt) => api('/api/staff/tasks/' + encodeURIComponent(item.id), { method: 'PATCH', data: { status, updatedAt } });
  const key = keyOf(item), fold = foldAway(cardOf(root, key)), back = take(item);
  leaving.add(key);
  own.counts.done += 1;
  paint();
  const folded = fold();
  try {
    const saved = await save('done', item.version);
    await folded;
    leaving.delete(key);
    send('gh:task-saved', { created: '' });
    workToast('Done: ' + item.title, { undo: async () => { const { updatedAt } = await save(item.step, saved.updatedAt); item.version = updatedAt; own.counts.done -= 1; back(); paint(); send('gh:task-saved', { created: '' }); } });
  } catch (error) { leaving.delete(key); own.counts.done -= 1; back(); old.kinds.add('task'); paint(); workToast(error.message, { bad: true }); read({ quiet: true }); }
}
// Nobody has to do it: the line folds away as with Done, and Undo brings it back (moveTasks says both).
async function dismissed(item) {
  const key = keyOf(item), fold = foldAway(cardOf(root, key)), back = take(item);
  leaving.add(key);
  paint();
  await fold();
  const answer = await dismissTasks([item]);
  leaving.delete(key);
  if (answer?.changed.length) return;
  back();
  old.kinds.add('task');
  paint();
  read({ quiet: true });
}
// What was given, here or on another screen of this page: the line moves by the answer it got. What is not here is read.
function given({ changed, leads, refused, team: everybody }) {
  saves += 1;
  if (!own) return;
  if (everybody) old.all = true;
  for (const change of changed) {
    const item = byKey(change.kind + ' ' + change.id);
    // Shared out on this page: the answer names the role and not its customer.
    if (!item) { if (change.person === his() || (!change.person && shared)) change.kind === 'role' && !change.customer ? old.all = true : stale(change.customer?.id, change.kind); continue; }
    const holds = !whom && item.held?.by === me.email; // I have it open now, so it stays in my list whoever gets it, and on the shared list when nobody does
    const wasDue = item.due;
    take(item);
    Object.assign(item, { own: change.own }, change.version !== undefined ? { version: change.version } : {});
    if (change.due !== undefined && hasDue(item)) item.due = change.due;
    if (item.kind === 'role' && !item.due) stale(item.customer?.id, item.kind); // the usual day is worked out by the server
    else if (item.due !== wasDue) item.when = !item.due ? 'later' : item.due < own.today ? 'late' : item.due === own.today ? 'today' : 'later';
    delete item.nobody;
    const nobody = change.person ? null : item.own ? workName(item.own) + ' is away' : item.lead ? workName(item.lead) + ' is away' : 'No lead';
    if (change.person === his() || holds) {
      // Mine without an own person and without a lead that this page knows: somebody made me the lead meanwhile. The customer is read again.
      if (his() && change.person === his() && !change.own && !item.lead) { item.lead = his(); stale(item.customer?.id, item.kind); }
      item.why = change.person !== his() ? 'held' : !his() ? 'shared' : change.own === his() ? 'own' : change.own ? 'cover' : item.lead === his() ? 'lead' : 'cover';
      if (nobody) item.nobody = nobody;
      own.items.push(item); count(own, [item], 1);
    }
    if (!change.person && shared) { const free = { ...item, why: 'shared', nobody }; shared.items.push(free); count(shared, [free], 1); }
    ticked.delete(keyOf(item));
  }
  for (const { id } of leads) stale(id);
  for (const item of refused) { const line = byKey(item.kind + ' ' + item.id); if (line) stale(line.customer?.id, line.kind); }
  paint();
  catchUp();
}

// ---------- The page ----------
const day = () => new Date(own.today + 'T12:00:00Z').toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
// "My work | Board | Team", in the head of each part. Only who may see the work of colleagues has a Team view.
export const workSwitch = (now) => el('div', { class: 'crm-seg wk-switch', role: 'group', 'aria-label': 'Show the work as' },
  [['list', 'My work'], ['board', 'Board'], ...(givesWork() ? [['team', 'Team']] : [])].map(([part, text]) => el('button', { type: 'button', text, 'aria-pressed': String(part === now), onclick: () => showWork(part) })));
// Shows one of the three. person: whose list, as his() reads it; the switch goes back to my own.
export function showWork(part, person = null) {
  const list = part === 'list';
  if (list && (person !== whom || !parts)) {
    [whom, own, shared, sharedOpen, laterOpen, filter, picking, problem] = [person, null, null, null, false, 'all', false, ''];
    [ticked, unfolded].forEach((set) => set.clear());
    build();
    parts.body.replaceChildren(el('p', { class: 'wk-grey', text: 'Reading the list…' }));
  }
  const open = list && onScreen(root);
  root.classList.toggle('is-off', !list);
  team.classList.toggle('is-off', part !== 'team');
  board.classList.toggle('is-off', part !== 'board');
  if (open && !own) read({ quiet: true }); // else it is read because it comes on screen
  const shown = { list: root, team, board }[part];
  if (!list) shown.dispatchEvent(new Event('gh:open')); // its head is made the first time, and the keyboard goes there
  (shown.querySelector(person ? '.wk-back' : '.wk-switch [aria-pressed="true"]') || shown).focus({ preventScroll: true });
}
function build() {
  const kinds = me.can.has('ops') ? FILTERS : FILTERS.filter(([key]) => ['all', 'tasks', me.can.has('apply') ? 'roles' : 'messages'].includes(key));
  const choose = (key) => { filter = key; paint(); };
  parts = {
    day: el('span', { class: 'd-sub' }), stamp: el('span', { class: 'd-sub' }), refresh: el('button', { type: 'button', class: 'button secondary compact lk-refresh', text: 'Refresh', onclick: () => { old.all = true; read(); } }),
    counts: el('p', { class: 'wk-counts' }), limit: el('p', { class: 'wk-limit' }), notes: el('div', { class: 'wk-notes' }), asked: el('div', {}, asked), said: el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true }), body: el('div', { class: 'wk-body' }), bar: el('div', { class: 'wk-bar g-float', role: 'group', 'aria-label': 'The chosen lines', hidden: true }),
    seg: el('div', { class: 'crm-seg wk-seg', role: 'group', 'aria-label': 'Show' }, kinds.map(([key, text]) => el('button', { type: 'button', 'data-key': key, text, onclick: () => choose(key) }))),
    select: el('select', { 'aria-label': 'Show', class: 'wk-pick', onchange: ({ target }) => choose(target.value) }, kinds.map(([value, text]) => el('option', { value, text }))),
  };
  root.replaceChildren(el('div', { class: 'wk-head' }, el('h2', { id: 'my-work-title' }, (whom === 'shared' ? 'Without a person' : whom ? workName(whom) + '’s work' : 'My work') + ' ', whom ? null : helpButton('my-work'), ' ', parts.day),
    workSwitch(whom ? 'team' : 'list'), el('div', { class: 'wk-tools' }, parts.stamp, parts.refresh, whom ? el('button', { type: 'button', class: 'button secondary compact wk-back', text: 'Back to the team', onclick: () => showWork('team') }) : drop('…', settings, { quiet: true, name: 'More for My work' }))),
  el('div', { class: 'wk-sums' }, parts.counts, parts.limit, parts.seg, parts.select), parts.notes, parts.asked, parts.said, parts.body, parts.bar);
}
// Own settings: a sheet of its own (staff-work-settings.js).
const settings = () => [el('button', { type: 'button', class: 'cd-pop-item', text: 'Days away and morning email', onclick: () => openWorkSettings(root.querySelector('.wk-tools .cd-drop'), { email: me.email, own: true, roles: me.can.has('apply') }) }),
  el('p', { class: 'wk-keys', text: 'Keys in the list: up and down, Enter opens' + (givesWork() ? ', Space chooses, G gives to somebody' : '') + '.' })];
async function iAmBack(event) {
  const resume = pause(event.currentTarget), path = PATH + '/people/' + encodeURIComponent(me.email);
  try { const { version } = await api(path); await api(path, { method: 'PATCH', data: { version, awayFrom: null, awayUntil: null } }); teamChanged(); await read({ quiet: true }); workToast('Welcome back. Your work is with you again.'); } catch (error) { workToast(error.message, { bad: true }); } finally { resume(); }
}

function part(name, title, items, kids = []) {
  const box = el('section', { class: 'wk-part', 'data-part': name }, el('h3', {}, title, items.length ? el('span', { class: 'crm-col-count', text: String(items.length) }) : null, ...kids));
  const open = unfolded.has(name), shown = open || items.length <= SHOWN + 2 ? items : items.slice(0, SHOWN);
  const list = el('ul', { class: 'wk-list' });
  let last = null;
  shown.forEach(({ item }, index) => {
    const group = item.kind === 'role' && items.filter((other) => other.item.kind === 'role' && other.item.customer.id === item.customer.id).length;
    if (group > 1 && last !== item.customer.id) list.append(el('li', { class: 'wk-group' }, el('strong', { text: item.customer.name + ', ' + group + ' roles' }), me.can.has('ops') ? el('button', { type: 'button', class: 'gh-link-button', text: 'Open customer', 'aria-label': 'Open customer ' + item.customer.name, onclick: () => openCustomer({ id: item.customer.id }) }) : null));
    last = group > 1 ? item.customer.id : index;
    list.append(row(item, group > 1));
  });
  if (shown.length) box.append(list);
  if (items.length > SHOWN + 2) box.append(el('button', { type: 'button', class: 'button secondary compact', 'aria-expanded': String(open), text: open ? 'Show fewer' : 'Show all ' + items.length, onclick: () => { open ? unfolded.delete(name) : unfolded.add(name); paint(); } }));
  return box;
}
const foldButton = (open, run, about) => el('button', { type: 'button', class: 'gh-link-button', 'aria-expanded': String(open), 'aria-label': (open ? 'Hide ' : 'Show ') + about, text: open ? 'Hide' : 'Show', onclick: run });
const wanted = ({ item }) => filter === 'all' || GROUP[item.kind] === filter;

// What the forms of my roles ask, over the list (staff-questions.js). Read again when a role of mine has other questions than before.
let asked = null, askedOf = '';
async function readAsked() {
  parts.asked.hidden = Boolean(whom);
  if (whom) return;
  const roles = own.items.filter(({ kind, questions }) => kind === 'role' && questions), now = roles.map(({ id, questions }) => id + ':' + questions).sort().join(' ');
  if (now === askedOf) return;
  askedOf = now;
  try {
    const { questionsBox } = await import('/staff-questions.js');
    const fresh = !asked;
    asked ||= questionsBox({ only: () => new Set((whom ? [] : own?.items || []).filter(({ questions }) => questions).map(({ id }) => id)) });
    if (!parts.asked.contains(asked)) parts.asked.replaceChildren(asked);
    await asked.read();
    if (fresh) paint(); // the lines get their button Answer
  } catch { askedOf = ''; }
}

function paint() {
  if (!root) return;
  if (!own) { if (problem) (parts?.body || root).replaceChildren(el('div', { class: 'd-error', role: 'alert' }, el('span', { text: (whom ? 'This list' : 'My work') + ' did not load. ' + problem }), el('button', { type: 'button', class: 'button secondary compact', text: 'Try again', onclick: () => read() }))); return; }
  if (!parts || !root.contains(parts.body)) build();
  root.removeAttribute('aria-busy');
  const { counts, me: mine = { covers: [] } } = own; // the shared list is nobody's
  keepOrder();
  for (const key of [...ticked]) if (!byKey(key)) ticked.delete(key);
  parts.day.textContent = day();
  parts.stamp.textContent = timeOf(new Date(askedAt));
  parts.stamp.title = 'The whole list was read at this time. What changes comes by itself.';
  const later = counts.open - counts.late - counts.today;
  parts.counts.replaceChildren(...[[counts.late, 'late', 'bad'], [counts.today, 'today'], [later, 'later'], ...(counts.done === undefined ? [] : [[counts.done, 'done today']])].flatMap(([n, word, tone], index) => [index ? ' · ' : '', el('span', { 'data-tone': n && tone ? tone : null }, el('strong', { text: String(n) }), ' ' + word)]));
  const roles = (counts.sent || 0) + own.items.filter((item) => item.kind === 'role' && counted(item) && item.when !== 'later').length;
  parts.limit.textContent = mine.limit ? roles + ' of ' + mine.limit + ' roles for today' : '';
  parts.limit.toggleAttribute('data-over', Boolean(mine.limit && roles > mine.limit));
  for (const button of parts.seg.children) button.setAttribute('aria-pressed', String(button.dataset.key === filter));
  parts.select.value = filter;
  parts.notes.replaceChildren(...[mine.away ? el('p', { class: 'wk-note' }, (whom ? workName(whom) + ' is' : 'You are') + ' away until ' + dayLabel(mine.away.until) + '. ' + (mine.away.cover ? workName(mine.away.cover) + ' covers.' : 'Nobody covers, so ' + (whom ? 'this' : 'your') + ' work is on the shared list.') + ' ', whom ? null : el('button', { type: 'button', class: 'button secondary compact', text: 'I am back', onclick: iAmBack })) : null,
    mine.covers.length ? el('p', { class: 'wk-note', text: (whom ? workName(whom) + ' covers ' : 'You cover ') + mine.covers.map(({ email, until }) => workName(email) + ' until ' + dayLabel(until)).join(' and ') + '.' }) : null].filter(Boolean));
  parts.said.hidden = !problem;
  parts.said.toggleAttribute('data-error', Boolean(problem));
  parts.said.textContent = problem ? 'This did not load: ' + problem : '';

  const ordered = inOrder(own.items).filter(wanted), of = (number) => ordered.filter((line) => line.part === number);
  const [soon, late, today, rest] = [0, 1, 2, 3].map(of);
  const sections = [soon.length ? part('soon', 'Within the hour', soon) : null, late.length ? part('late', 'Late', late) : null, today.length ? part('today', 'Today', today) : null];
  if (rest.length) sections.push(part('later', 'Later', laterOpen ? rest : [], [laterOpen ? null : el('span', { class: 'crm-col-count', text: String(rest.length) }), foldButton(laterOpen, () => { laterOpen = !laterOpen; paint(); }, 'what is due later')]));
  if (!ordered.length) sections.push(el('p', { class: 'empty', text: filter === 'all' ? counts.done ? 'Nothing is left to do.' : whom ? 'Nothing here now.' : 'You have nothing to do now.' : 'Nothing of this kind.' }));
  if (own.more.length) sections.push(el('p', { class: 'wk-grey', text: 'Only the most urgent ones are listed here. The numbers above count all.' }));
  if (counts.stopped && ['all', 'roles'].includes(filter)) sections.push(el('p', { class: 'wk-grey' }, el('span', { text: plural(counts.stopped, 'role') + (counts.stopped === 1 ? ' waits or is over' : ' wait or are over') }), el('button', { type: 'button', class: 'gh-link-button', text: 'Open in the queue', onclick: () => { window.dispatchEvent(new CustomEvent('gh:apply-queue', { detail: { whose: whom === 'shared' ? 'none' : whom || 'mine' } })); goTo('#apply-queue'); } })));
  // With nothing of my own to do it opens by itself, and does not fold again under the hand of who takes the first line of it.
  if (sharedOpen === null && !own.items.length) sharedOpen = true;
  const open = Boolean(sharedOpen) && !whom;
  if (open && !shared && !problem) readShared();
  const free = shared ? inOrder(shared.items).filter(wanted) : [];
  if (!whom) sections.push(part('shared', me.can.has('ops') ? 'Shared list, work nobody has' : me.can.has('apply') ? 'Roles nobody has' : 'Messages nobody has', open ? free : [], [!open && shared ? el('span', { class: 'crm-col-count', text: String(shared.counts.open) }) : null, foldButton(open, () => { sharedOpen = !open; sharedOpen && !shared ? readShared() : paint(); }, 'the shared list')]));
  if (open && shared && !free.length) sections.push(el('p', { class: 'wk-grey', text: 'Nothing here.' }));
  if (open && shared?.more.length) sections.push(el('p', { class: 'wk-grey', text: 'Only the first ones are listed here, of ' + shared.counts.open + '.' }));
  keepLine(() => parts.body.replaceChildren(...sections.filter(Boolean)));
  parts.body.classList.toggle('is-picking', picking || ticked.size > 0);
  paintBar();
  readAsked();
}
function paintBar() {
  const chosen = [...ticked].map(byKey).filter(Boolean);
  paintWorkBar(parts.bar, chosen.length, [['Give to', (button) => openGive(button, chosen)], ['Due day', (button) => openDue(button, chosen), chosen.some(hasDue)], ['Give back', () => giveItems(chosen, null), chosen.some((item) => item.own)],
    ...(chosen.some(({ kind }) => kind === 'task') ? [['Dismiss', async () => { const answer = await dismissTasks(chosen.filter((item) => !isMail(item))); for (const { id } of answer?.changed || []) ticked.delete('task ' + id); paintBar(); }]] : [])],
    { clear: clearTicks, home: () => parts.body.querySelector('.wk-line[tabindex="0"]') || parts.refresh, open: picking && matchMedia('(max-width: 720px)').matches });
}
function clearTicks() { ticked.clear(); picking = false; for (const box of parts.body.querySelectorAll('.wk-tick input')) box.checked = false; parts.body.classList.remove('is-picking'); paintBar(); }

// ---------- The keyboard ----------
// One line of the list can be reached with Tab; the arrows go from line to line. A line that is gone gives the place to the next one.
const all = () => [...parts.body.querySelectorAll('.wk-line')];
let standing = { key: '', place: 0 }; // the line that Tab reaches, also after the page was somewhere else
let onList = false; // the keyboard is in a line, or was there when this page was left
function stand(line) {
  const rows = all();
  for (const other of rows) other.tabIndex = other === line ? 0 : -1;
  if (line) standing = { key: line.dataset.id, place: rows.indexOf(line) };
}
// Back from what was opened: the keyboard goes on at that line, or at the one that took its place.
function comeBack() {
  if (onList && onScreen(root) && document.activeElement === document.body) all().find((line) => line.tabIndex === 0)?.focus();
}
function keepLine(draw) {
  const at = parts.body.contains(document.activeElement) ? document.activeElement : null, line = at?.closest('.wk-line');
  const place = line ? all().indexOf(line) : -1, key = line?.dataset.id, control = line && at !== line ? [...line.querySelectorAll('button, a, input')].indexOf(at) : -1;
  const fold = at && !line ? at.closest('[data-part]')?.dataset.part : null;
  draw();
  const now = all(), same = now.find((item) => item.dataset.id === (line ? key : standing.key)), next = same || now[Math.min(line ? place : standing.place, now.length - 1)];
  if (next || now[0]) stand(next || now[0]);
  if (line) (same && control >= 0 ? same.querySelectorAll('button, a, input')[control] || same : next || parts.refresh).focus({ preventScroll: Boolean(same) });
  else if (at) (parts.body.querySelector('[data-part="' + fold + '"] h3 button') || parts.refresh).focus({ preventScroll: true });
}
async function giveFrom(line, item) {
  stand(line);
  const at = line.querySelector('.cd-drop') || line;
  await openGive(at, ticked.has(keyOf(item)) ? [...ticked].map(byKey).filter(Boolean) : [item]);
  if (document.activeElement === at) line.focus({ preventScroll: true }); // the keyboard was on the line, not on its menu
}
function keys(event) {
  if (event.key === 'Escape' && ticked.size && !event.defaultPrevented) { clearTicks(); event.stopPropagation(); return; }
  const line = event.target.closest('.wk-line');
  if (!line || event.ctrlKey || event.metaKey || event.altKey || event.target.closest('[popover]')) return;
  const rows = all(), item = byKey(line.dataset.id), onLine = event.target === line;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) { const next = rows[rows.indexOf(line) + step]; if (next) { next.focus(); next.scrollIntoView({ block: 'nearest' }); } }
  else if (event.key === 'Enter' && onLine) OPEN[item.kind](item);
  else if (event.key === ' ' && onLine) line.querySelector('.wk-tick input')?.click();
  else if (event.key.toLowerCase() === 'g' && givesWork() && canGive(item)) giveFrom(line, item);
  else return;
  event.preventDefault();
  event.stopPropagation(); // "g" begins a jump to another tab elsewhere (staff-command.js)
}

// ---------- In step ----------
// Only what changed is read again: the customer of a line, or its kind when it has none.
function stale(customer, kind = null) {
  if (customer && me.can.has('apply')) old.customers.add(customer);
  else if (FREE.includes(kind)) old.kinds.add(kind);
  else if (!kind) FREE.forEach((one) => old.kinds.add(one));
}
const isStale = () => old.all || old.customers.size > 0 || old.kinds.size > 0;
function catchUp() {
  if (!own || !isStale() || !onScreen(root)) return; // opened later, it is read then
  whenFree('my-work', () => read({ news: true }), parts?.body);
}
const AREAS = { queue: true, messages: true, tasks: true, work: true, engine: true, other: true };
function follow({ all: everything, changes }) {
  if (everything) old.all = true;
  for (const { area, customer, subject } of changes) {
    if (!AREAS[area]) continue;
    if (customer) stale(customer);
    else if (area === 'queue' && !me.can.has('ops')) old.all = true; // the server does not say whose role moved
    else if (area === 'work' && !subject) old.all = true; // somebody is away, is back, or left the team
    else if (area === 'tasks') old.kinds.add('task');
    else if (area === 'work') stale(null, lines().find((item) => item.id === subject)?.kind || null);
    else if (area === 'messages') ['website', 'call', 'chat'].forEach((kind) => old.kinds.add(kind));
    else if (area === 'other') old.kinds.add('call');
  }
  catchUp();
}

whenStaffReady((session) => {
  if (!root || !session.can.has('tasks')) return;
  me = session;
  root.setAttribute('aria-busy', 'true');
  root.addEventListener('keydown', keys);
  root.addEventListener('focusin', ({ target }) => { const line = target.closest('.wk-line'); if (line) stand(line); onList = Boolean(line); });
  onTabOpen(root, () => { if (!own || isStale() || isOld(askedAt, AGAIN)) read({ quiet: Boolean(own) }).then(comeBack); else { paint(); comeBack(); } });
  addEventListener('gh:changed', ({ detail }) => follow(detail));
  addEventListener('gh:live', () => { if (own && onScreen(root) && (isOld(askedAt, AGAIN) || own.today !== dublinDay())) { old.all = true; catchUp(); } else if (own?.items.some(({ kind }) => kind === 'call') && onScreen(root)) whenFree('my-work-clock', () => paint(), parts?.body); });
  // What this page saved itself on another screen. The news of the server leaves it out (live.js).
  addEventListener('gh:customer-changed', ({ detail }) => { if (detail.live) return; saves += 1; if (detail.id) stale(detail.id); else old.all = true; catchUp(); });
  document.addEventListener('gh:inbox-changed', () => { saves += 1; ['website', 'call', 'chat'].forEach((kind) => old.kinds.add(kind)); for (const item of own?.items || []) if (['support', 'draft'].includes(item.kind)) stale(item.customer?.id); catchUp(); });
  document.addEventListener('gh:task-saved', () => { saves += 1; old.kinds.add('task'); catchUp(); });
  addEventListener('gh:work-changed', ({ detail }) => given(detail));
  addEventListener('gh:roles-done', ({ detail }) => { for (const id of detail.ids) { const item = byKey('role ' + id); if (item) take(item); } if (own) paint(); });
});
