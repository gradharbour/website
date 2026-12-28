// Customer dashboard polish layer: a sliding highlight under the selected tab (top pill nav and every segmented
// control), a soft light that follows the pointer over cards, and a header that firms up once the page scrolls.
// Presentation only: it reads aria-selected / aria-current that the page already sets and never changes content.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');

// ---------- Sliding tab highlight ----------
const LISTS = '.c-seg[role="tablist"], .c-tabs';
const current = (list) => list.querySelector(':scope > [aria-selected="true"], :scope > [aria-current]');

function ink(list) {
  let mark = list.querySelector(':scope > .c-seg-ink');
  if (!mark) {
    mark = document.createElement('span');
    mark.className = 'c-seg-ink';
    mark.setAttribute('aria-hidden', 'true');
    list.prepend(mark);
  }
  return mark;
}

// The tabs of a menu can change height or place with no click at all (a window, a count, a letter size): then the mark is measured again.
const watched = new WeakSet(), sizes = 'ResizeObserver' in window ? new ResizeObserver(() => placeAll()) : null;
function watch(node) {
  if (!sizes || watched.has(node)) return; // watching the same one twice would report it again, for ever
  watched.add(node);
  sizes.observe(node);
}

function place(list) {
  const tab = current(list);
  if (!tab || !tab.offsetWidth) return;
  watch(list); watch(tab);
  const mark = ink(list);
  mark.style.width = tab.offsetWidth + 'px';
  mark.style.height = tab.offsetHeight + 'px';
  mark.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
  list.classList.add('has-ink');
  // The first placement jumps; later ones glide.
  if (!mark.classList.contains('is-ready')) requestAnimationFrame(() => requestAnimationFrame(() => mark.classList.add('is-ready')));
}

let queued = false;
function placeAll() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    document.querySelectorAll(LISTS).forEach(place);
  });
}

new MutationObserver(placeAll).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'aria-current', 'hidden'] });
addEventListener('resize', placeAll, { passive: true });
addEventListener('hashchange', placeAll);
document.fonts?.ready.then(placeAll);
placeAll();

// ---------- Pointer light on cards ----------
const LIT = '.d-kpi, .c-hero, .c-approvals, .c-explore';
let lit = null;
document.addEventListener('pointermove', (event) => {
  if (!finePointer.matches || calm.matches || event.pointerType !== 'mouse') return;
  const card = event.target instanceof Element ? event.target.closest(LIT) : null;
  if (lit && lit !== card) lit.classList.remove('is-lit');
  lit = card;
  if (!card) return;
  const box = card.getBoundingClientRect();
  card.style.setProperty('--mx', Math.round(event.clientX - box.left) + 'px');
  card.style.setProperty('--my', Math.round(event.clientY - box.top) + 'px');
  card.classList.add('is-lit');
}, { passive: true });
document.addEventListener('pointerleave', () => { lit?.classList.remove('is-lit'); lit = null; });

// ---------- Header firms up after scrolling ----------
const top = document.querySelector('.c-top');
if (top) {
  // Only its shade changes, never its height: a header that got lower moved the page and the menu of Operations
  // (QA 23 and 28 Dec 2026). Two limits, so that a small scroll does not go to and fro.
  const paint = () => top.classList.toggle('is-scrolled', scrollY > (top.classList.contains('is-scrolled') ? 6 : 24));
  addEventListener('scroll', paint, { passive: true });
  paint();
}

// ---------- Hover pill: a soft highlight glides to the tab under the mouse (Apple-style nav) ----------
document.querySelectorAll('.c-tabs').forEach((list) => {
  const ghost = document.createElement('span');
  ghost.className = 'c-tab-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  list.prepend(ghost);
  let shown = false;
  let under = null;
  const hide = () => { ghost.classList.remove('is-on'); shown = false; };
  list.addEventListener('pointerover', (event) => {
    if (!finePointer.matches || event.pointerType !== 'mouse') return;
    const tab = event.target instanceof Element ? event.target.closest('.c-tabs > a') : null;
    under = tab;
    if (!tab || tab.hasAttribute('aria-current')) { hide(); return; }
    ghost.style.width = tab.offsetWidth + 'px';
    ghost.style.height = tab.offsetHeight + 'px';
    ghost.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
    // Appear in place the first time, glide after that.
    ghost.classList.toggle('is-gliding', shown && !calm.matches);
    ghost.classList.add('is-on');
    shown = true;
  });
  list.addEventListener('pointerleave', () => { under = null; hide(); });
  // A click makes the tab under the mouse the selected one: drop the hover pill so the selected pill shows at once.
  new MutationObserver(() => { if (under?.hasAttribute('aria-current')) hide(); })
    .observe(list, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
});
