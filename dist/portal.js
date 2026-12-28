// The customer's dashboard: who is logged in, the five tabs and the address, Refresh, and the team's look at a customer's page. What each
// tab shows is in its own file (customer-home, -jobs, -reports, -details, -support); they share the server's answers (customer-kit.js).
import { addLink, api, byId, node, tell, viewing } from '/portal-shared.js';
import { bindTips, sheetIsOpen } from '/dash-detail.js';
import { el, me, read, toast, use } from '/customer-kit.js';
import { roleIsOpen } from '/customer-job.js';

// A link such as /dashboard#services keeps its place through the log-in, which itself opens Details: login.js keeps it in this
// browser tab, and it is put back before anything here reads the address (QA 23 Dec 2026, I7).
try {
  const place = sessionStorage.getItem('gh-place');
  sessionStorage.removeItem('gh-place');
  if (place && ['', '#profile'].includes(location.hash)) history.replaceState(null, '', location.pathname + location.search + place);
} catch { /* this browser keeps nothing: Details opens */ }

// ---------- Tabs and the address ----------
// The address names a tab (#applications) or a part inside one (#cv, #services, #book). What follows a "?" is for the tab itself.
const views = [...document.querySelectorAll('[data-view]')];
const tabs = [...document.querySelectorAll('[data-tabs] a')];

// A line around the part that a link led to, for a moment. It may have been in sight already, and then nothing else would move.
let placeEnds = 0;
function showPlace(part) {
  const place = part.closest('.d-card, .portal-panel') || part;
  for (const old of document.querySelectorAll('.is-here')) old.classList.remove('is-here');
  place.classList.add('is-here');
  clearTimeout(placeEnds);
  placeEnds = setTimeout(() => place.classList.remove('is-here'), 1800);
}

// moved: the customer went somewhere, so the page goes to the top and the focus to the new title. Not so when the page opens.
function navigate(moved) {
  const name = location.hash.slice(1).split('?')[0];
  if (name === 'main' && moved) return; // "Skip to content"
  const part = name ? byId(name) : null;
  const view = part?.closest('[data-view]') || views[0];
  for (const candidate of views) candidate.hidden = candidate !== view;
  for (const tab of tabs) {
    if (tab.hash === '#' + view.id) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  if (part && part !== view) {
    if (part.tagName === 'DETAILS') part.open = true;
    part.scrollIntoView({ block: 'start' });
    if (moved) {
      (part.querySelector('summary, h2, button') || part).focus({ preventScroll: true });
      showPlace(part);
    }
  } else if (moved) {
    scrollTo(0, 0);
    view.querySelector('.c-title')?.focus({ preventScroll: true });
  }
}
// Opening and closing a role changes the address, and the page under it stays where it is.
const aboutRole = (address) => new URL(address).hash.startsWith('#applications?job=');
addEventListener('hashchange', ({ oldURL, newURL }) => {
  const view = byId(location.hash.slice(1).split('?')[0] || views[0].id);
  if (view && !view.hidden && views.includes(view) && (aboutRole(oldURL) || aboutRole(newURL))) return;
  navigate(!byId('workspace').hidden);
});

// A link to the place that the address names already: the address does not change, so the browser says nothing. The place is shown again.
document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[href^="#"]');
  if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || link.hash !== location.hash || /^#(main|applications\?)/.test(link.hash)) return;
  event.preventDefault();
  navigate(true);
});

// ---------- The answers ----------
let registered = false;
let missed = false; // an answer did not come
async function load(news = null) {
  const asks = ['progress', 'details', 'support'].map((name) => read(name, { fresh: true, news }));
  // A first visit after a Google log-in: this makes the account.
  if (!registered && !me.fixed) asks.push(api('/api/account', { method: 'POST' }).then(() => { registered = true; }));
  const results = await Promise.allSettled(asks);
  missed = results.slice(0, 3).some((result) => result.status === 'rejected');
  return results.every((result) => result.status === 'fulfilled');
}

let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  document.body.classList.add('is-refreshing');
  document.dispatchEvent(new CustomEvent('gh:refresh')); // the reports have an answer of their own
  const all = await load();
  toast(all ? 'Up to date.' : 'We could not load everything. Please try again.', all);
  document.body.classList.remove('is-refreshing');
  refreshing = false;
}
byId('c-refresh-quick').addEventListener('click', refresh);

// ---------- Something is new ----------
// The page hears it by itself (live.js) and reads its answers again without a word. Nothing is drawn under a finger: while a list in a sheet, a
// menu or a question is open, a box of Details or a dropdown has the keyboard, words are marked or the finger is down, it waits. An open role
// takes what is new without losing the place (customer-job.js), and a message that is being written is never drawn again. News is told once, so
// what did not load is asked for again when the server is heard again.
let held = false;
addEventListener('pointerdown', () => { held = true; }, true);
for (const name of ['pointerup', 'pointercancel']) addEventListener(name, () => setTimeout(() => { held = false; }, 50), true);
const inUse = () => document.hidden || held || refreshing || document.body.classList.contains('gh-menu-open')
  || (sheetIsOpen() && !roleIsOpen()) || document.querySelector('dialog[open], .c-confirm:not([hidden]), form[aria-busy="true"]')
  || document.activeElement?.matches('select, #profile :is(textarea, input:not([type=checkbox], [type=radio]))') || marks();
// Words that somebody marks, to copy them. After a minute they are left over.
let marked = 0;
document.addEventListener('selectionchange', () => { marked = Date.now(); });
const marks = () => Date.now() - marked < 60000 && getSelection()?.type === 'Range';
let waits = 0;
async function follow() {
  clearTimeout(waits);
  if (inUse()) { waits = setTimeout(follow, 1000); return; }
  // An answer can take seconds. When somebody is at work by then it is not drawn, and asked for again afterwards.
  let late = false;
  const free = () => !inUse() || !(late = true);
  document.dispatchEvent(new CustomEvent('gh:refresh', { detail: { free: () => !inUse() } }));
  // The keyboard stays on the button it was on, when that is drawn anew.
  const at = document.activeElement;
  const same = (item) => item.tagName === at.tagName && item.className === at.className && item.textContent === at.textContent;
  const place = [...document.querySelectorAll(at.tagName)].filter(same).indexOf(at);
  await load(free);
  if (!at.isConnected && document.activeElement === document.body) [...document.querySelectorAll(at.tagName)].filter(same)[place]?.focus({ preventScroll: true });
  if (late) follow();
}
addEventListener('gh:changed', () => { if (me.user) follow(); });
addEventListener('gh:live', () => { if (me.user && missed) { missed = false; follow(); } });

// Pull down at the top of the page on a phone.
function pullToRefresh() {
  let from = null;
  let pulled = 0;
  const hint = el('div', { class: 'c-pull', 'aria-hidden': 'true' });
  document.body.append(hint);
  addEventListener('touchstart', (event) => {
    from = scrollY <= 0 && !event.target.closest('input, textarea, select, .d-sheet') ? event.touches[0].clientY : null;
    pulled = 0;
  }, { passive: true });
  addEventListener('touchmove', (event) => {
    if (from === null) return;
    pulled = Math.max(0, event.touches[0].clientY - from);
    hint.classList.toggle('is-visible', pulled > 20);
    hint.textContent = pulled > 80 ? 'Release to refresh' : 'Pull to refresh';
    hint.style.setProperty('--pull', Math.min(pulled, 90) + 'px');
  }, { passive: true });
  addEventListener('touchend', async () => {
    const enough = from !== null && pulled > 80;
    from = null;
    if (enough) { hint.textContent = 'Refreshing…'; await refresh(); }
    hint.classList.remove('is-visible');
  });
}

// ---------- Who is logged in ----------
function showAccount({ name, email, isStaff }) {
  const known = name && name !== email ? name : '';
  byId('account-name').textContent = known || 'Your account';
  byId('account-email').textContent = email;
  byId('details-email').textContent = email;
  const parts = (known || email).split(/[\s@._-]+/).filter(Boolean);
  byId('account-initials').textContent = ((parts[0]?.[0] || '') + (known && parts.length > 1 ? parts.at(-1)[0] : '')).toUpperCase();
  // In the team's look the way back is Operations, and logging out stays there.
  byId('signout').hidden = Boolean(viewing);
  byId('staff-link').hidden = !isStaff && !viewing;
}

// Our own mailbox is no customer: it gets the way out instead of a dashboard, and the way to Operations if it has one.
function showCompany(user) {
  const box = byId('signin'), [text] = box.querySelectorAll('p'), go = box.querySelector('.button'), out = byId('signout').cloneNode(true);
  byId('signin-title').textContent = 'This is our own mailbox.';
  text.textContent = user.email + ' is the GradHarbour company address, so it has no customer dashboard. Log out, then log in with your own email address.';
  out.removeAttribute('id');
  out.hidden = false;
  out.className = 'company-out';
  const press = out.querySelector('button');
  press.removeAttribute('role');
  press.className = 'button ' + (user.isStaff ? 'secondary' : 'primary');
  press.textContent = 'Log out';
  box.querySelector('.c-tour-link').remove();
  if (user.isStaff) Object.assign(go, { href: '/staff', textContent: 'Open Operations' });
  else go.remove();
  text.after(out);
  if (user.isStaff) out.prepend(go);
}

// The name the customer gave in Details, once it is there.
use('details', ({ answers }) => { if (answers.name) showAccount({ ...me.user, name: answers.name }); });

// The team's look: whose dashboard this is, that nothing can be changed, and the way back to this customer.
function showViewing({ name, email }) {
  const title = (name || email) + '’s dashboard';
  const back = '/staff#customers?customer=' + encodeURIComponent(viewing);
  document.title = title + ' | GradHarbour';
  document.body.classList.add('is-viewing');
  byId('staff-link').href = back;
  if (byId('viewing-banner')) return;
  const text = node('p');
  text.append(node('strong', title), node('span', 'This is what they see. Nothing can be changed here.'));
  const banner = el('div', { class: 'c-viewing', id: 'viewing-banner', role: 'note' }, text);
  addLink(banner, 'Back to Operations', back, { buttonStyle: 'secondary' });
  byId('main').prepend(banner);
}

async function start() {
  const loading = byId('loading');
  byId('session-recovery').hidden = true;
  tell(loading, 'Loading your dashboard.');
  try {
    const { user } = await api('/api/session');
    loading.hidden = true;
    byId('signin').hidden = Boolean(user) && !user.isCompany;
    if (!user) return;
    if (user.isCompany) return showCompany(user);
    me.user = user;
    me.fixed = Boolean(viewing) || user.canManageAccount === false;
    document.body.classList.toggle('is-fixed', me.fixed);
    showAccount(user);
    if (viewing) showViewing(user);
    bindTips();
    if (matchMedia('(pointer: coarse)').matches) pullToRefresh();
    byId('workspace').hidden = false;
    document.body.classList.add('c-in');
    navigate(false);
    await load();
  } catch (error) {
    tell(loading, error.message, true);
    byId('session-recovery').hidden = false;
  }
}
byId('retry-session').addEventListener('click', start);
start();
