// Operations > My work > Team: who has what, one column for each teammate and "Without a person" first (docs/OPERATIONS.md, Team work).
// A card is one customer with the roles that person has. Dragging a card and "Move to" ask the same: these roles, or the customer for good.
// There is no score here, no order of people but the alphabet, no colour for "few done", and no "0 done".
// GET /api/staff/work/team counts all open work, so it is asked for when the page is opened and older than ten minutes, after an own
// change, and by itself at most every five minutes while somebody uses the page. Else a line says that something changed.
import { api } from '/portal-shared.js';
import { chart } from '/staff-charts.js';
import { draggable, dropTarget, el, openCustomer, whenStaffReady } from '/staff-crm-kit.js';
import { act, plural } from '/staff-customer-kit.js';
import { inUse, isOld, keepPlace, onScreen, onTabOpen, pause, shortList, shortWhen, timeOf, whenFree } from '/staff-desk.js';
import { chooseAt, giveItems, giveLeads, givesWork, load, mayHave, staffTeam, workName, workToast } from '/staff-give.js';
import { showWork, workSwitch } from '/staff-my-work.js';
import { helpButton } from '/staff-help.js';
import { openShare } from '/staff-share-out.js';
import { showDone } from '/staff-work-board.js';

const root = document.getElementById('team-work');
const NONE = 'none'; // the column of what nobody has
const AGAIN = 10 * 60, QUIET = 5 * 60, USED = 2 * 60; // seconds
const KIND = { role: 'Roles', support: 'Messages', website: 'Website', chat: 'WhatsApp', call: 'Calls', task: 'Tasks', 'follow-up': 'Follow-ups', draft: 'Emails', service: 'Service work' };

let me = { email: '' };
let team = null; // the last answer, kept in step by what is moved here
let askedAt = 0;
let changedAt = 0; // when the first change of a colleague came that is not shown yet
let stale = false; // changed here: it is read again at the next chance
let saves = 0, reads = 0; // an answer counts only when nothing was changed here and nothing was asked again since its question
let usedAt = 0; // when somebody last moved, pressed or typed something on the page
let problem = '';
let parts = null;
let now = NONE; // the column a phone shows

const nameOf = (who) => (who === NONE ? 'Without a person' : workName(who) + (who === me.email ? ' (you)' : ''));
const mayDoRoles = ({ role }) => mayHave(role, 'role');
const columns = () => [{ email: NONE, ...team.none }, ...[...team.people].sort((a, b) => workName(a.email).localeCompare(workName(b.email)))];
const columnOf = (who) => (who === NONE ? team.none : team.people.find(({ email }) => email === who));
// Who does the roles of this person today: they, who covers, or nobody.
const doing = (email) => { const person = columnOf(email); return !person || !mayDoRoles(person) ? null : person.away ? person.away.cover : email; };

// ---------- Reading ----------
// An answer is drawn over columns that stand here only when nobody is at work in them by then, whoever asked for it.
const mayDraw = () => !team || !inUse(parts.board) || (catchUp(), false);
async function read({ news = false } = {}) {
  const at = Date.now(), known = changedAt, before = saves, ticket = ++reads;
  stale = false; // what changes while the answer is on its way is asked for again
  const resume = news ? () => {} : pause(parts.refresh);
  try {
    const answer = structuredClone(await staffTeam(true));
    if (ticket !== reads) return;
    if (before !== saves) { stale = true; if (team) catchUp(); else await read({ news }); return; }
    if (!mayDraw()) { stale = true; return; }
    [team, askedAt, problem] = [answer, at, ''];
    if (changedAt === known) changedAt = 0; // what changed while it was asked for is not in it
  } catch (error) { if (ticket !== reads) return; stale = Boolean(team); if (news) return; problem = error.message; } finally { resume(); }
  paint();
}
const catchUp = () => whenFree('team-work', () => { if (onScreen(root)) read({ news: true }); }, parts.board);
const newsIsDue = () => isOld(askedAt, QUIET) && !isOld(usedAt, USED);
function heard() {
  changedAt ||= Date.now();
  if (!team || !onScreen(root)) return;
  if (newsIsDue()) catchUp(); else stamp();
}
function mine() {
  saves += 1;
  stale = true;
  if (team && onScreen(root)) catchUp();
}

// ---------- Moving a card ----------
// The roles of this customer that stand in this column, with who has each and the lead of the customer.
const rolesOf = async (who, customer) => (await api('/api/staff/work?person=' + (who === NONE ? 'shared' : encodeURIComponent(who)) + '&customers=' + encodeURIComponent(customer))).items.filter(({ kind, why }) => kind === 'role' && why !== 'held');
// Both ways end here: which roles, or the customer for good. Resolves with true when something moved.
async function move(button, from, customer, to) {
  const target = to === NONE ? null : to;
  button.setAttribute('aria-busy', 'true');
  let roles;
  try { roles = await rolesOf(from, customer.id); } catch (error) { workToast(error.message, { bad: true }); return false; } finally { button.removeAttribute('aria-busy'); }
  if (!roles.length) { workToast(customer.name + ' has no roles here any more.', { bad: true }); read(); return false; }
  if (!button.isConnected) return false;
  // staying: given to one person, and done in this column because of that, so another lead does not move them. What was given to somebody who left goes along.
  const lead = roles[0].lead ?? null, staying = roles.filter(({ own }) => own && doing(own) === from), these = roles.length === 1 ? 'This role' : 'These ' + roles.length + ' roles', all = staying.length === roles.length;
  const choices = [];
  // To nobody: what was given to one person goes back to the lead, or to the shared list when there is none. What is there because of the lead can only lose the lead.
  if (target || all || !lead) choices.push({ value: 'roles', label: these, more: target ? 'only what is open now' : lead ? 'back to ' + workName(lead) + ', the lead' : 'back to the shared list' });
  if (target ? target !== lead && mayHave(columnOf(target).role, 'lead') : lead && !all) choices.push({ value: 'lead', label: 'The customer for good', more: (target ? workName(target) + ' is the lead: messages, calls and new roles too' : 'no lead: the work goes to the shared list') + (staying.length ? '. ' + (all ? these : staying.length + ' of these roles') + ' stay' + (staying.length === 1 ? 's' : '') + ' with ' + workName(staying[0].own) : '') });
  const what = await chooseAt(button, null, customer.name + ' to ' + nameOf(to), choices);
  if (!what) return false;
  const answer = what === 'roles' ? await giveItems(roles, target) : await giveLeads([{ id: customer.id, name: customer.name, lead }], target);
  if (!answer) return false;
  const gone = what === 'roles' ? new Map(answer.changed.map(({ id, person }) => [id, person])) : new Map(answer.changed.length ? roles.filter((item) => !staying.includes(item)).map(({ id }) => [id, answer.changed[0].person]) : []);
  for (const item of roles) if (gone.has(item.id)) shift(from, gone.get(item.id) || NONE, customer, item);
  if (team) paint();
  return gone.size > 0;
}
// One role goes from column to column, until the whole is read again a moment later.
function shift(from, to, customer, { when }) {
  for (const [who, by] of [[from, -1], [to, 1]]) {
    const column = columnOf(who);
    if (!column || from === to) continue;
    let group = column.groups.find((one) => one.customer.id === customer.id);
    if (!group) column.groups.push(group = { customer, roles: 0, late: 0, today: 0 });
    group.roles += by;
    column.open += by;
    column.kinds.role = (column.kinds.role || 0) + by;
    if (when !== 'later') { group[when] += by; column[when] += by; if (column.rolesToday !== undefined) column.rolesToday += by; }
    column.groups = column.groups.filter(({ roles }) => roles > 0).sort((a, b) => b.late - a.late || b.today - a.today || b.roles - a.roles || (a.customer.id < b.customer.id ? -1 : 1));
  }
}
async function chooseColumn(button, from, customer) {
  const people = columns().filter((column) => column.email !== from && (column.email === NONE || mayDoRoles(column)));
  const to = await chooseAt(button, null, 'Move ' + customer.name + ' to', [...people.filter(({ email }) => email !== NONE), ...people.filter(({ email }) => email === NONE)].map((column) => ({ value: column.email, label: nameOf(column.email), more: column.email === NONE ? '' : load(column) })));
  if (to) await move(button, from, customer, to);
}
// The card lies where it was dropped while the question is open, and goes back when there is no answer.
async function dropped(id, to) {
  const { from, customer } = JSON.parse(id), card = [...parts.board.querySelectorAll('.tw-card')].find((one) => one.dataset.id === from + ' ' + customer.id);
  if (!card || from === to || card.querySelector('[aria-busy]')) return; // the last one: it was dropped a moment ago, and its question is on the way
  const [list, next, target] = [card.parentElement, card.nextElementSibling, [...parts.board.children].find(({ dataset }) => dataset.who === to).querySelector('.crm-cards')];
  target.prepend(card);
  if (await move(card.querySelector('.tw-move'), from, customer, to) || !card.isConnected || card.parentElement !== target) return;
  const at = card.contains(document.activeElement) ? document.activeElement : null;
  list.insertBefore(card, next?.parentElement === list ? next : null);
  at?.focus({ preventScroll: true }); // a node that is moved loses the keyboard
}

// More roles for today than the limit: the least urgent ones of today, exactly as many as it is too much, to the others.
async function shareRest(button, who, over) {
  button.setAttribute('aria-busy', 'true');
  let roles;
  try { roles = (await api('/api/staff/work?person=' + encodeURIComponent(who))).items.filter(({ kind, why, when, held }) => kind === 'role' && why !== 'held' && when !== 'later' && !held).slice(-over); } catch (error) { workToast(error.message, { bad: true }); return; } finally { button.removeAttribute('aria-busy'); }
  if (!roles.length) { workToast('These roles are open with somebody now.'); return; }
  openShare(button, { chosen: { label: (roles.length === 1 ? 'The least urgent role' : 'The ' + roles.length + ' least urgent roles') + ' of ' + workName(who), what: 'roles', from: roles.map(({ id }) => id), without: who } });
}

// ---------- The columns ----------
function cardOf(who, { customer, roles, late, why }) {
  const card = el('li', { class: 'crm-card tw-card' + (late ? ' is-late' : ''), 'data-id': who + ' ' + customer.id, 'data-customer': customer.id },
    el('h4', {}, el('button', { type: 'button', class: 'crm-link', text: customer.name, onclick: () => openCustomer({ id: customer.id }) })),
    el('p', { class: 'crm-meta', text: plural(roles, 'role') + (late ? ', ' + late + ' late' : '') + (why === 'cover' ? ', covered' : '') }),
    el('button', { type: 'button', class: 'button secondary compact tw-move', text: 'Move to', 'aria-label': 'Move to: ' + customer.name, onclick: ({ currentTarget }) => chooseColumn(currentTarget, who, customer) }));
  draggable(card, 'team:' + JSON.stringify({ from: who, customer }));
  return card;
}
const facts = (...all) => el('p', { class: 'tw-facts' }, all.filter(Boolean).flatMap((fact, index) => [index ? ' · ' : '', typeof fact === 'string' ? el('span', { text: fact }) : fact]));
const kindsOf = (kinds, without = []) => Object.entries(KIND).filter(([kind]) => kinds[kind] && !without.includes(kind)).map(([kind, text]) => text + ' ' + kinds[kind]);
function columnBox(column) {
  const { email: who, away, limit, open, late, today, done, rolesToday, kinds, groups, groupsMore, customers } = column, none = who === NONE;
  const over = limit ? rolesToday - limit : 0, others = kindsOf(kinds, none ? [] : ['role']);
  const cards = el('ul', { class: 'crm-cards' }, shortList(groups.map((group) => cardOf(who, group)), 'team ' + who, 5));
  if (none || mayDoRoles(column)) dropTarget(cards, 'team', (id) => dropped(id, who));
  if (!groups.length) cards.append(el('li', { class: 'crm-none', text: 'No roles' }));
  return el('section', { class: 'crm-col tw-col', 'data-who': who, 'aria-label': nameOf(who) },
    el('h3', {}, el('button', { type: 'button', class: 'tw-name', text: nameOf(who) + (away ? ', away to ' + shortWhen(away.until) : ''), onclick: () => showWork('list', none ? 'shared' : who) })),
    // Somebody who is away has nothing now: it is with who covers.
    away ? facts(away.cover ? workName(away.cover) + ' covers' : 'Nobody covers', customers ? plural(customers, 'customer') : '')
      : facts(open + ' open', late ? el('span', { 'data-tone': 'bad', text: late + ' late' }) : ''),
    away || none || !(today + done) ? null : facts(today ? today + ' today' : '', done ? done + ' done' : ''),
    limit && !away ? el('p', { class: 'tw-facts tw-limit' }, el('span', { 'data-over': over > 0, text: rolesToday + ' of ' + limit + ' roles' }), over > 0 ? act('Share ' + over + ' out', ({ currentTarget }) => shareRest(currentTarget, who, over)) : null) : null,
    others.length ? facts(...others) : null,
    none && customers ? el('p', { class: 'tw-facts', text: plural(customers, 'customer') + ' without a lead' }) : null,
    cards,
    groupsMore ? el('p', { class: 'tw-facts', text: 'And ' + plural(groupsMore, 'more customer') + ' in the list.' }) : null);
}

// ---------- The page ----------
function build() {
  parts = {
    sub: el('span', { class: 'd-sub' }), stamp: el('span', { class: 'd-sub tw-stamp', role: 'status' }), refresh: act('Refresh', () => read()), said: el('p', { class: 'portal-feedback', role: 'status', hidden: true }),
    pick: el('select', { class: 'wk-pick', 'aria-label': 'Whose column', onchange: ({ target }) => { now = target.value; paint(); } }), graph: el('div', { class: 'tw-graph' }), board: el('div', { class: 'crm-board tw-board', role: 'group', 'aria-label': 'The team, one column for each person' }),
  };
  parts.refresh.classList.add('lk-refresh');
  root.replaceChildren(el('div', { class: 'wk-head' }, el('h2', { id: 'team-work-title' }, 'Team ', helpButton('team-work'), ' ', parts.sub), workSwitch('team'), el('div', { class: 'wk-tools' }, parts.stamp, parts.refresh, el('button', { type: 'button', class: 'button primary compact', text: 'Share out', onclick: ({ currentTarget }) => openShare(currentTarget) }))), parts.said, parts.graph, parts.pick, parts.board);
}
function stamp() {
  const minutes = Math.floor((Date.now() - changedAt) / 60000);
  parts.stamp.textContent = !team ? '' : changedAt ? 'Changed ' + (minutes ? plural(minutes, 'minute') + ' ago' : 'just now') : timeOf(new Date(askedAt));
  parts.stamp.title = changedAt ? 'Something changed since this was read.' : 'The team was read at this time.';
}
function paint() {
  parts.said.hidden = !problem;
  parts.said.toggleAttribute('data-error', Boolean(problem));
  parts.said.textContent = problem ? 'The team did not load: ' + problem : '';
  stamp();
  if (!team) return;
  const all = columns(), away = team.people.filter((person) => person.away).length;
  parts.sub.textContent = [team.people.length - away + ' ' + (team.people.length - away === 1 ? 'person' : 'people') + ' in', away ? away + ' away' : '', team.none.open ? team.none.open + ' without a person' : ''].filter(Boolean).join(' · ');
  if (!all.some(({ email }) => email === now)) now = NONE;
  parts.pick.replaceChildren(...all.map((column) => el('option', { value: column.email, text: nameOf(column.email) + ', ' + (column.away ? 'away' : column.open + ' open') })));
  parts.pick.value = now;
  const left = parts.board.scrollLeft, at = parts.board.contains(document.activeElement) ? document.activeElement : null, column = at?.closest('.tw-col'), place = [...(column?.querySelectorAll('.tw-card') || [])].indexOf(at?.closest('.tw-card'));
  keepPlace(parts.board, () => parts.board.replaceChildren(...all.map(columnBox)));
  for (const one of parts.board.children) one.classList.toggle('is-now', one.dataset.who === now);
  // The card or the button that had the keyboard is gone: it goes on with the next card of that column, or with its name.
  if (column && !parts.board.contains(document.activeElement)) {
    const same = [...parts.board.children].find(({ dataset }) => dataset.who === column.dataset.who), cards = [...(same?.querySelectorAll('.tw-card') || [])].filter((card) => card.checkVisibility());
    ((place >= 0 && (cards[place] || cards.at(-1))?.querySelector('.tw-move')) || same?.querySelector('.tw-name'))?.focus({ preventScroll: true });
  }
  parts.board.scrollLeft = left;
  paintGraph(all);
}
// Open and finished work of each person, in the order of the columns. The blue bar opens their list, the grey one the board with what they finished
// today. Somebody with nothing has no bar, and nobody is told "0 finished".
function paintGraph(all) {
  if (parts.graph.contains(document.activeElement)) return;
  parts.graph.replaceChildren(chart({ id: 'team', title: 'Open and finished work', note: 'now and today', lying: true, apart: true, zeros: false, empty: 'Nobody has open work.', parts: [{ name: 'Open' }, { name: 'Finished today' }],
    rows: all.map((column) => ({ who: column.email, name: nameOf(column.email), n: [column.open, column.done || 0] })), open: ({ who }, part) => (part ? showDone(who === me.email ? 'me' : who) : showWork('list', who === NONE ? 'shared' : who)) }));
}

whenStaffReady((session) => {
  if (!root || !givesWork()) return;
  me = session;
  root.addEventListener('gh:open', build, { once: true });
  onTabOpen(root, () => { if (!team || stale || changedAt || isOld(askedAt, AGAIN)) read(); else paint(); });
  addEventListener('gh:changed', ({ detail }) => { if (detail.all || detail.changes.some(({ area }) => ['work', 'queue', 'messages', 'tasks', 'engine', 'other'].includes(area))) heard(); });
  addEventListener('gh:live', () => { if (!team || !onScreen(root)) return; if (stale || (changedAt && newsIsDue())) catchUp(); else stamp(); });
  for (const name of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(name, () => { usedAt = Date.now(); }, { capture: true, passive: true });
  for (const name of ['gh:work-changed', 'gh:roles-done']) addEventListener(name, mine);
  addEventListener('gh:customer-changed', ({ detail }) => { if (!detail.live) mine(); });
  for (const name of ['gh:inbox-changed', 'gh:task-saved']) document.addEventListener(name, mine);
});
