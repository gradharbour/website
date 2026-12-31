// The bell at the top of Operations: what somebody else did that I want to know (server/notices.mjs). A round button with the number of new
// lines, for every role. A press opens the list: first up to three lines that are counted at that moment and not stored (what is late or due, an
// open alert), then the lines, the newest first, 20 at a time. A line opens its record and is read by that. Owners and admins write news here.
// The number comes with the question of live.js that is asked anyway, so a page that only stands open costs nothing more.
import { api } from '/portal-shared.js';
import { openSheet } from '/dash-detail.js';
import { el, openCustomer, whenStaffReady } from '/staff-crm-kit.js';
import { act, drop, labelled, miniForm, note, when } from '/staff-customer-kit.js';
import { shortWhen, timeOf } from '/staff-desk.js';
import { staffTeam, workName, workToast } from '/staff-give.js';
import { openWork, workCounts } from '/staff-my-work.js';
import { openAlerts } from '/staff-phone.js';

const PATH = '/api/staff/notices';
const button = document.getElementById('s-bell');
const badge = button.querySelector('.s-bell-n');
let me = { email: '', can: new Set() };
let fresh = 0;
let answer = null; // the first lines, the next number to ask from, and what the server says beside them
let counts = null;
let problem = '';
let asking = false;
let marking = 0; // how many "read" are on their way: until they are saved, the number of the page is newer than that of the server

const go = (hash) => { if (location.hash === hash) window.dispatchEvent(new Event('hashchange')); else location.hash = hash; };
// "10:24" today, "23 Dec, 10:24" before.
const stamp = (at) => el('time', { datetime: at, title: when(at), text: shortWhen(at).includes(':') ? shortWhen(at) : shortWhen(at) + ', ' + timeOf(at) });

// ---------- The button ----------
function setFresh(n) {
  fresh = Math.max(0, n);
  badge.hidden = !fresh;
  badge.textContent = Math.min(fresh, 99);
  button.setAttribute('aria-label', 'Notifications' + (fresh ? ', ' + (fresh > 99 ? 'more than 99' : fresh) + ' new' : ''));
}
window.addEventListener('gh:live', ({ detail }) => {
  if (marking || !Number.isInteger(detail?.fresh) || detail.fresh === fresh) return;
  const more = detail.fresh > fresh;
  setFresh(detail.fresh);
  // Nothing moves under a finger: while the list is open, what is new waits behind a button.
  if (more && isOpen()) { news.hidden = false; }
});

// ---------- The list ----------
const list = el('ul', { class: 'nb-list' }), now = el('div', { class: 'nb-now' }), said = el('p', { class: 'nb-said', role: 'status' });
const all = el('button', { type: 'button', class: 'gh-link-button', text: 'Mark all as read', onclick: readAll });
const news = el('button', { type: 'button', class: 'button secondary compact nb-new', text: 'Show what is new', hidden: true, onclick: () => { load(); panel.focus(); } });
const more = el('button', { type: 'button', class: 'button secondary compact', text: 'Show more', hidden: true, onclick: showMore });
const write = el('button', { type: 'button', class: 'gh-link-button', text: 'News for the team', hidden: true, onclick: () => { close(); openNews(); } });
const device = el('button', { type: 'button', class: 'gh-link-button', text: 'Your alerts', hidden: true, onclick: () => { close(); openAlerts(); } });
const panel = el('div', { class: 'g-float nb', id: 's-bell-list', popover: 'auto', role: 'dialog', 'aria-labelledby': 's-bell-title', tabindex: '-1' },
  el('div', { class: 'nb-head' }, el('h2', { id: 's-bell-title', text: 'Notifications' }), all), el('div', { class: 'nb-body' }, now, news, said, list, more), el('div', { class: 'nb-foot' }, write, device));
document.body.append(panel);
const isOpen = () => panel.matches(':popover-open');
const close = () => { if (isOpen()) panel.hidePopover(); };
button.setAttribute('popovertarget', panel.id); // the browser opens and closes it: Escape and a press outside close it, and the focus comes back
panel.addEventListener('beforetoggle', (event) => {
  if (event.newState !== 'open') return;
  const at = button.getBoundingClientRect();
  panel.style.setProperty('--y', Math.round(at.bottom + 8) + 'px');
  panel.style.setProperty('--r', Math.round(Math.max(12, document.documentElement.clientWidth - at.right)) + 'px');
  paint();
  load();
});
panel.addEventListener('toggle', (event) => {
  const open = event.newState === 'open';
  button.setAttribute('aria-expanded', String(open));
  if (open) panel.focus();
});
// The list follows its button when the window changes its size.
addEventListener('resize', () => { if (isOpen()) panel.style.setProperty('--r', Math.round(Math.max(12, document.documentElement.clientWidth - button.getBoundingClientRect().right)) + 'px'); });

async function load() {
  if (asking) return;
  asking = true;
  news.hidden = true;
  try {
    const [first, work] = await Promise.all([api(PATH), workCounts().catch(() => null)]);
    [answer, counts, problem] = [first, work, ''];
    if (!marking) setFresh(first.fresh);
  } catch (error) { problem = error.message; }
  asking = false;
  if (isOpen()) paint();
}
async function showMore() {
  if (asking || !answer?.more) return;
  asking = true;
  more.disabled = true;
  const last = answer.items.length;
  try {
    const next = await api(PATH + '?before=' + answer.more);
    const known = new Set(answer.items.map(({ id }) => id));
    answer = { ...answer, items: [...answer.items, ...next.items.filter(({ id }) => !known.has(id))], more: next.more };
    problem = '';
  } catch (error) { problem = error.message; }
  [asking, more.disabled] = [false, false];
  paint();
  list.children[last]?.querySelector('button')?.focus();
}
function paint() {
  const items = answer?.items || [];
  // Counted now, stored nowhere.
  const late = [counts?.late ? counts.late + ' late' : '', counts?.today ? counts.today + ' due today' : ''].filter(Boolean).join(', '), alerts = answer?.alerts || 0;
  now.replaceChildren(...[late ? counted(late, counts.late, () => go('#my-work')) : null,
    alerts ? counted(alerts === 1 ? '1 alert is open' : alerts + ' alerts are open', true, () => go('#ops-alerts')) : null].filter(Boolean));
  now.hidden = !now.children.length;
  all.hidden = !fresh || looking();
  write.hidden = !answer?.writes;
  device.hidden = !me.can.has('ops');
  write.parentElement.hidden = write.hidden && device.hidden;
  more.hidden = !answer?.more;
  said.textContent = problem ? 'This did not load: ' + problem : !answer ? 'Loading…' : items.length ? '' : 'Nothing here yet. You see here what colleagues give you' + (me.can.has('ops') ? ', what they finish, and what your customers write.' : ' and what they tell the team.');
  said.hidden = !said.textContent;
  said.toggleAttribute('data-error', Boolean(problem));
  list.replaceChildren(...items.map(row));
}
const counted = (text, bad, run) => el('button', { type: 'button', class: 'nb-count', 'data-tone': bad ? 'bad' : null, text, onclick: () => { close(); run(); } });
function row(item) {
  const isNews = item.kind === 'news';
  const line = el('button', { type: 'button', class: 'nb-line' + (item.read ? '' : ' is-new'), onclick: () => (isNews ? readNews(item, line) : open(item)) },
    el('span', { class: 'nb-text' }, item.read ? null : el('span', { class: 'c-sr', text: 'New: ' }), isNews ? el('strong', { text: item.text }) : item.text),
    isNews && item.body ? el('span', { class: 'nb-words', text: item.body }) : null,
    el('span', { class: 'nb-when' }, isNews ? workName(item.by) + ' · ' : null, stamp(item.at)));
  return el('li', {}, line);
}

// ---------- Reading ----------
// An owner who looks at the pages as another access reads nothing away: the server would refuse to save it.
const looking = () => document.body.classList.contains('is-seeing');
async function mark(data) {
  marking += 1;
  try { const saved = await api(PATH + '/read', { method: 'POST', data, keepalive: true }); marking -= 1; if (!marking) { setFresh(saved.fresh); if (isOpen()) all.hidden = !fresh; } }
  catch { marking -= 1; } // the number comes right with the next answer of the server
}
function read(item) {
  if (item.read || looking()) return;
  item.read = true;
  if (fresh < 100) setFresh(fresh - 1);
  mark({ ids: [item.id] });
}
function readNews(item, line) {
  if (looking()) return;
  read(item);
  line.classList.remove('is-new');
  line.querySelector('.c-sr')?.remove();
  all.hidden = !fresh;
}
function readAll() {
  if (!answer?.items.length) return;
  for (const item of answer.items) item.read = true;
  setFresh(0);
  panel.focus();
  paint();
  mark({ all: answer.items[0].id });
}
function open(item) {
  read(item);
  close();
  const to = item.open;
  if (to.kind === 'work') go('#my-work');
  else if (to.kind === 'customer') openCustomer({ id: to.id, ...(to.job ? { tab: 'jobs', job: to.job } : {}) });
  else openWork({ kind: to.kind, id: to.id, title: '', who: to.who, customer: to.customer ? { id: to.customer } : null });
}

// ---------- News for the team ----------
async function openNews() {
  const written = el('div', { class: 'nb-written' }, note('Loading…'));
  const people = await staffTeam().then((team) => team.people.map(({ email }) => email).filter((email) => email !== me.email), () => []);
  const form = miniForm('News for the team', [labelled('Title', 'title', { required: true, maxlength: '80', wide: true }), labelled('Text', 'text', { kind: 'textarea', maxlength: '500', rows: '4', wide: true }),
    labelled('For', 'to', { options: [['', 'Everybody'], ...people.map((email) => [email, workName(email)])] })], 'Send to the team', async () => {
    const { title, text, to } = form.elements;
    const { readers } = await api(PATH + '/news', { method: 'POST', data: { title: title.value, text: text.value, to: to.value } });
    form.reset();
    show();
    return 'Sent to ' + (readers === 1 ? '1 person' : readers + ' people') + '.';
  });
  const typed = () => Boolean(form.elements.title.value.trim() || form.elements.text.value.trim());
  async function show() {
    try {
      const { items } = await api(PATH + '/news');
      written.replaceChildren(...(items.length ? items.map(one) : [note('No news in the last 60 days.')]));
    } catch (error) { written.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The news did not load: ' + error.message }), act('Try again', show)); }
  }
  function one(item) {
    const has = item.readers.filter(({ read: at }) => at), not = item.readers.filter(({ read: at }) => !at), names = (rows) => rows.map(({ email }) => workName(email)).join(', ');
    const take = item.mine ? drop('Take back', [note('It goes from the list of everybody.'), act('Take it back', async () => {
      try { await api(PATH + '/news/' + item.id, { method: 'DELETE' }); workToast('The news is taken back.'); } catch (error) { workToast(error.message, { bad: true }); }
      await show();
      written.tabIndex = -1;
      written.focus();
    })], { name: 'Take back: ' + item.title }) : null;
    return el('article', { class: 'nb-news' }, el('div', { class: 'nb-news-head' }, el('h4', { text: item.title }), take), item.text ? el('p', { text: item.text }) : null,
      el('p', { class: 'nb-when' }, workName(item.by) + ' · ', stamp(item.at)),
      el('p', { class: 'nb-when', text: [has.length ? 'Read by ' + names(has) : '', not.length ? 'Not yet: ' + names(not) : ''].filter(Boolean).join('. ') + '.' }));
  }
  openSheet({ kicker: 'Team', title: 'News for the team', opener: button, body: [form, el('section', { class: 'wb-story' }, el('h3', { text: 'Sent' }), written)], leave: () => !typed() || confirm('Leave without sending your news?') });
  show();
}

// "Your alerts" has an address, /staff#your-alerts: the ApplyJet app leads there. It opens over the page that is there, and the address is that page's again.
function alerts() {
  if (location.hash !== '#your-alerts' || !me.can.has('ops')) return;
  const page = document.querySelector('.s-view.is-active:not(.is-coming)') || document.querySelector('.s-view.is-active');
  history.replaceState(null, '', location.pathname + location.search + (page ? '#' + page.id : ''));
  openAlerts();
}
whenStaffReady((session) => { me = session; button.hidden = false; setFresh(fresh); alerts(); });
window.addEventListener('hashchange', () => { close(); alerts(); });
