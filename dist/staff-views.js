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

import { answered } from '/portal-shared.js';

const tabs = document.getElementById('staff-tabs');
// Addresses from before a tab got its name, in emails and bookmarks.
const MOVED = { engine: 'control' };
const views = () => [...document.querySelectorAll('.s-view')];
const usable = (view) => !view.hidden;
let ready = false;

// The first time a page is opened, its parts ask the server for what they show. Until they are drawn the page before stays, at most PATIENCE ms, so nothing builds up piece by
// piece before one's eyes. The new page is there all the while, unseen (is-coming, staff-premium.css), so its parts can load, measure and take the keyboard. It has the width it will
// have and no place in the page: Chrome goes to the part that an address names, and would take the page before along to where the new one lies.
const PATIENCE = 450, seen = new WeakSet();
let change = null; // { from: the page that stays, to: the one that comes, held: what had the keyboard there, then: what waits until the new one is seen }
export const whenShown = (run) => { if (change) change.then.push(run); else run(); };

export function showView(view) {
  if (!view || !usable(view)) return false;
  if (change?.to === view) return true; // It is coming already: a press on the menu is told twice (popstate and hashchange).
  const all = views(), before = change, from = before?.from || all.find((item) => item.classList.contains('is-active')), waits = Boolean(from) && from !== view && !seen.has(view);
  const held = from?.contains(document.activeElement) ? document.activeElement : before?.held;
  change = waits ? { from, to: view, held, then: [] } : null;
  seen.add(view);
  if (waits) view.style.setProperty('--coming', from.offsetWidth + 'px');
  const paint = () => { for (const item of all) {
    item.classList.toggle('is-active', item === view || Boolean(change) && item === from);
    item.classList.toggle('is-coming', Boolean(change) && item === view);
  } };
  paint();
  // What was pressed to come here gives the keyboard up at once, as if its page were gone: the new one takes it. Who turns back before that has it where it was,
  // now and in the next picture: Chrome takes it away when the address names a part of the page.
  const back = () => { if (!change && document.activeElement === document.body) held?.focus({ preventScroll: true }); };
  if (waits) held?.blur(); else if (before && view === from) { back(); requestAnimationFrame(back); }
  if (waits) { const mine = change; answered(PATIENCE, view).then(() => { if (change !== mine) return; change = null; paint(); for (const run of mine.then) run(); }); }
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
  // What stands in a closed fold is opened with it.
  for (let fold = element?.parentElement?.closest('details'); fold; fold = fold.parentElement.closest('details')) fold.open = true;
  if (view && (!view.classList.contains('is-active') || view === change?.from)) showView(view);
  return view;
}

function route() {
  if (!ready) return;
  let id = '';
  try { id = decodeURIComponent(location.hash.slice(1).split('?')[0]); } catch { /* not a place on this page: the first tab opens (A10) */ }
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
