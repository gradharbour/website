// Operations views: one tab at a time (My work, Overview, Pipeline, Customers, Messages, Tasks, Workflow, Growth, Team, Settings, Control).
// The hash names a view (#today) or any element inside one (#enquiries, #cc-pipeline). With no usable hash the
// first page of the person's own menu opens (staff-menu.js), as standard My work. So do the old addresses of lists it took the place of (#cc-actions, #founder-actions). Views and tabs a role cannot use stay hidden: staff.js shows each
// [data-need] element the role allows and then fires gh:staff-ready. Presentation only; the server checks every request.

// A link such as /staff#tasks keeps its place through the log-in: login.js keeps it in this browser tab (QA 23 Dec 2026, I7).
// It is put back before any screen reads the address.
try {
  const place = sessionStorage.getItem('gh-place-staff');
  sessionStorage.removeItem('gh-place-staff');
  if (place && !location.hash) history.replaceState(null, '', location.pathname + location.search + place);
} catch { /* this browser keeps nothing: the first tab opens */ }

import { answered, askEarly, listen } from '/portal-shared.js';

const tabs = document.getElementById('staff-tabs');
// Addresses from before a tab got its name, in emails and bookmarks.
const MOVED = { engine: 'control' };
// Windows with an address of their own: they open over the page that is there (staff-bell.js).
const WINDOWS = ['your-alerts'];
const views = () => [...document.querySelectorAll('.s-view')];
const usable = (view) => !view.hidden;
let ready = false;

// The first time a page is opened, its parts ask the server for what they show. Until they are drawn the page before stays, at most PATIENCE ms, so nothing builds up piece by
// piece before one's eyes. The new page is there all the while, unseen (is-coming, staff-premium.css), so its parts can load, measure and take the keyboard. It has the width it will
// have and no place in the page: Chrome goes to the part that an address names, and would take the page before along to where the new one lies.
// When the server needs longer, the page shows its name, and the rest comes in one go as soon as it is here, or after FILLING ms (is-filling).
const PATIENCE = 450, FILLING = 4000, seen = new WeakSet();
let change = null; // { from: the page that stays, to: the one that comes, held: what had the keyboard there, then: what waits until the new one is seen }
export const whenShown = (run) => { if (change) change.then.push(run); else run(); };

// Two columns that fill from the top (.s-stack, staff-look.css): the part with data-even stands under the shorter one, so no place stays empty beside the longer one, however many teammates
// and computers there are. It goes over only at the moment in which its page is shown, never while somebody looks at it.
const even = (view) => {
  const part = view.querySelector(':scope > .s-stack > [data-even]'), stacks = part ? [...view.querySelectorAll(':scope > .s-stack')] : [];
  if (!part || part.contains(document.activeElement) || getComputedStyle(part.parentElement).display !== 'grid' || stacks.some((one) => one.offsetTop !== stacks[0].offsetTop)) return;
  const tall = (stack) => [...stack.children].reduce((sum, one) => (one === part ? sum : sum + one.offsetHeight), 0), low = stacks.reduce((best, one) => (tall(one) < tall(best) ? one : best));
  if (part.parentElement !== low) low.append(part);
};

// The browser writes down what a page asked the server when it was opened from the menu. The next time these questions go out while the mouse rests on its name, or when a finger
// touches it, so the answers are there when the page is. Only addresses are kept, none that names a person, and each question still goes out once.
const ASKS = 'gh-first-asks', REST = 70;
const asks = () => { try { return JSON.parse(localStorage.getItem(ASKS)) || {}; } catch { return {}; } };
function learn(page, list) {
  const paths = [...new Set(list)].filter((path) => path.startsWith('/api/staff/') && !/^\/api\/staff\/live|@|%40/.test(path)).slice(0, 12);
  try { localStorage.setItem(ASKS, JSON.stringify({ ...asks(), [page]: paths })); } catch { /* this browser keeps nothing: the page asks when it opens */ }
}
function expect(link) {
  const page = link.hash.slice(1), view = document.getElementById(page);
  if (!ready || !view?.classList.contains('s-view') || seen.has(view)) return;
  for (const path of [asks()[page]].flat()) if (typeof path === 'string' && path.startsWith('/api/staff/')) askEarly(path);
}
let rest = 0, under = null; // the link the mouse is on
const linkOf = (event) => event.target.closest?.('a[href^="#"]') || null;
document.addEventListener('pointerover', (event) => {
  const link = event.pointerType === 'mouse' ? linkOf(event) : null;
  if (link === under) return;
  under = link;
  clearTimeout(rest);
  if (link) rest = setTimeout(expect, REST, link);
});
document.addEventListener('pointerdown', (event) => { const link = linkOf(event); if (link) expect(link); });

export function showView(view) {
  if (!view || !usable(view)) return false;
  if (change?.to === view) return true; // It is coming already: a press on the menu is told twice (popstate and hashchange).
  const all = views(), before = change, from = before?.from || all.find((item) => item.classList.contains('is-active')), waits = Boolean(from) && from !== view && !seen.has(view);
  const held = from?.contains(document.activeElement) ? document.activeElement : before?.held;
  const heard = waits && location.hash === '#' + view.id ? [] : null;
  change = waits ? { from, to: view, held, then: [] } : null;
  listen(heard);
  seen.add(view);
  if (waits) view.style.setProperty('--coming', from.offsetWidth + 'px');
  const paint = () => { for (const item of all) {
    item.classList.toggle('is-active', item === view || Boolean(change) && item === from);
    item.classList.toggle('is-coming', Boolean(change) && item === view);
  } };
  paint();
  if (!waits) { even(view); if (!from) answered(FILLING, view).then(() => { if (view.classList.contains('is-active')) even(view); }); }
  // What was pressed to come here gives the keyboard up at once, as if its page were gone: the new one takes it. Who turns back before that has it where it was,
  // now and in the next picture: Chrome takes it away when the address names a part of the page.
  const back = () => { if (!change && document.activeElement === document.body) held?.focus({ preventScroll: true }); };
  if (waits) held?.blur(); else if (before && view === from) { back(); requestAnimationFrame(back); }
  if (waits) { const mine = change; answered(PATIENCE, view).then((all) => {
    if (change !== mine) return;
    change = null;
    if (all) { listen(null); if (heard) learn(view.id, heard); }
    else view.classList.add('is-filling');
    paint();
    if (all) even(view);
    for (const run of mine.then) run();
    const y = window.scrollY;
    if (!all) answered(FILLING, view).then(() => {
      view.classList.remove('is-filling');
      even(view);
      if (!change) listen(null);
      if (heard) learn(view.id, heard);
      if (view.classList.contains('is-active') && !change && window.scrollY === y) for (const run of mine.then) run(); // what it goes to has its place only now; whoever moved the page meanwhile stays
    });
  }); }
  for (const link of tabs?.querySelectorAll('a') || []) {
    if (link.getAttribute('href') === '#' + view.id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  // The tab's name only: its count badge ("Messages 11") stays out of the browser tab title.
  const current = tabs?.querySelector('a[aria-current]');
  const label = (current?.querySelector('.s-tab-name') || current)?.textContent.trim();
  document.title = (label ? label + ' | ' : '') + 'GradHarbour operations';
  return true;
}

// Make sure the view holding this element is on screen (used before scrolling to a card or section).
export function showViewFor(element) {
  const view = element?.closest?.('.s-view');
  // What stands in a closed fold is opened with it, and a fold that is asked for by its own name.
  for (let fold = element?.closest?.('details'); fold; fold = fold.parentElement?.closest('details')) fold.open = true;
  if (view && (!view.classList.contains('is-active') || view === change?.from)) showView(view);
  return view;
}

function route() {
  if (!ready) return;
  let id = '';
  try { id = decodeURIComponent(location.hash.slice(1).split('?')[0]); } catch { /* not a place on this page: the first tab opens (A10) */ }
  if (WINDOWS.includes(id) && views().some((view) => view.classList.contains('is-active'))) return;
  const target = id ? document.getElementById(MOVED[id] || id) : null;
  const view = target?.classList.contains('s-view') ? target : target?.closest('.s-view');
  if (view && showView(view)) {
    showViewFor(target);
    whenShown(() => { if (target === view) window.scrollTo({ top: 0 }); else target.scrollIntoView({ block: 'start' }); });
    return;
  }
  const first = [...(tabs?.querySelectorAll('a:not([hidden])') || [])].map((link) => document.getElementById(link.hash.slice(1))).find((page) => page && usable(page)) || views().find(usable);
  if (first) showView(first);
}

window.addEventListener('hashchange', route);
// Back and Forward between addresses with other filters as well (?status=…): Chrome sends no hashchange for those.
window.addEventListener('popstate', route);
document.addEventListener('gh:staff-ready', () => {
  ready = true;
  if (tabs) tabs.hidden = false;
  document.body.classList.add('c-in');
  route();
});
