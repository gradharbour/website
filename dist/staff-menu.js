// The menu of Operations as each person wants it (docs/CRM.md, The menu).
// The order of the pages: they are dragged with the mouse where they stand, or put in order in the list "Arrange the menu" with a finger, the
// mouse or two buttons. It is kept with the account (PUT /api/staff/work/menu), so it is the same on every device, and the page that stands
// first opens first (staff-views.js).
// The standard order has four groups, each with its name over its first page. An order of somebody's own keeps the names as long as the pages of
// each group stand together.
// A phone has a bar at its foot: four pages and More, which opens all of them. They are the first four of an order of the person's own.
// The round button, which a phone that is turned always has and a computer when the person wants it: it is dragged to where it is out of the way,
// and opens all pages in its place. Where it stands is kept on this device (staff-side.js).
import { api } from '/portal-shared.js';
import { bindTips, hideTip, openSheet } from '/dash-detail.js';
import { el } from '/staff-crm-kit.js';
import { workToast } from '/staff-give.js';

const root = document.documentElement, side = document.getElementById('staff-side'), nav = document.getElementById('staff-tabs');
const calm = matchMedia('(prefers-reduced-motion: reduce)'), small = matchMedia('(max-width: 720px), (max-height: 560px)'), barred = matchMedia('(max-width: 720px)');
const pageOf = (link) => link.hash.slice(1);
const nameOf = (link) => link.querySelector('.s-tab-name').textContent.trim();
const links = () => [...nav.querySelectorAll('a:not([hidden])')];
const STANDARD = [...nav.querySelectorAll('a')].map(pageOf);
function drawing(...paths) {
  const [box, line] = ['svg', 'path'].map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag));
  box.setAttribute('viewBox', '0 0 24 24');
  box.setAttribute('aria-hidden', 'true');
  line.setAttribute('d', paths.join(''));
  box.append(line);
  return box;
}
const tell = (detail) => dispatchEvent(new CustomEvent('gh:menu', { detail }));

// ---------- The order ----------
let kept = null; // what the server has; null is the standard order
let list = null; // the open list "Arrange the menu"
function arrange(own) {
  drop?.(); // the list a hand holds something of is about to change
  const all = new Map([...nav.querySelectorAll('a')].map((link) => [pageOf(link), link]));
  const order = (own || []).filter((page) => all.has(page));
  // A page that this person never placed, because it is new or came with another role, stands behind the one it follows in the standard order.
  STANDARD.forEach((page, index) => { if (!order.includes(page)) order.splice(index ? order.indexOf(STANDARD[index - 1]) + 1 : 0, 0, page); });
  nav.append(...order.map((page) => all.get(page)));
  group();
  dispatchEvent(new Event('resize')); // the mark under the open page measures again (dash-premium.js)
}
// The names of the groups, over the first page of each that this person has. A short menu needs none.
function group() {
  if (nav.querySelector('.is-carried')) return; // the names stay where they are while a page is held, or the pages would jump under the hand
  const shown = links(), starts = shown.filter((link, index) => link.dataset.group !== shown[index - 1]?.dataset.group);
  const together = shown.length > 6 && new Set(starts.map((link) => link.dataset.group)).size === starts.length;
  for (const link of nav.querySelectorAll('a')) {
    if (together && starts.includes(link)) { if (link.dataset.head !== link.dataset.group) link.dataset.head = link.dataset.group; } else if (link.dataset.head) delete link.dataset.head;
  }
  nav.classList.toggle('has-groups', together);
  drawBar();
}
export function orderMenu(own) { kept = own ?? null; arrange(kept); }

// One save at a time. What is moved meanwhile goes in the next one, so an older order never comes after a newer one.
let waiting, saving = false;
const send = (pages) => api('/api/staff/work/menu', { method: 'PUT', data: { pages }, keepalive: true });
// The page is left: what still waits for its turn goes now, or it would be lost.
addEventListener('pagehide', () => { if (waiting !== undefined) { send(waiting).catch(() => {}); kept = waiting; waiting = undefined; } });
async function save(order) {
  waiting = order;
  if (saving) return;
  saving = true;
  while (waiting !== undefined) {
    const pages = waiting;
    waiting = undefined;
    try {
      await send(pages);
      kept = pages;
    } catch (error) {
      if (waiting !== undefined) continue; // the next one says whether it is kept
      arrange(kept);
      list?.draw();
      workToast('The order of the menu was not saved. ' + error.message, { bad: true });
    }
  }
  saving = false;
}
// The menu has another order now: the standard one is kept as "none", so that it stays the standard one when a page is added.
function changed() {
  const now = links().map(pageOf), standard = STANDARD.filter((page) => now.includes(page));
  group();
  save(now.join() === standard.join() ? null : now);
}

// ---------- The bar at the foot of a phone ----------
const FIRST = ['my-work', 'today', 'customers', 'messages', 'tasks', 'whatsapp'];
const more = el('button', { type: 'button', id: 'staff-bar-more', popovertarget: side.id, 'aria-label': 'More: all pages' }, drawing('M7 7h.01M17 7h.01M7 17h.01M17 17h.01'), el('span', { text: 'More' }));
const bar = el('nav', { class: 'cp-bar s-bar', 'aria-label': 'Main pages', hidden: true });
let drawn = '';
function drawBar() {
  const shown = links(), own = shown.map(pageOf), standard = own.join() === STANDARD.filter((page) => own.includes(page)).join();
  const four = (standard ? FIRST.filter((page) => own.includes(page)).map((page) => shown[own.indexOf(page)]) : shown).slice(0, 4);
  const waits = shown.some((link) => !four.includes(link) && link.querySelector('.s-count:not([hidden])')), here = shown.find((link) => link.hasAttribute('aria-current'));
  const now = JSON.stringify([four.map((link) => [link.hash, link.querySelector('.s-count:not([hidden])')?.textContent]), here?.hash, waits]);
  if (now === drawn) return;
  drawn = now;
  const at = document.activeElement?.closest?.('.s-bar a')?.hash;
  bar.replaceChildren(...four.map((link) => el('a', { href: link.hash, 'aria-current': link === here ? 'page' : null }, link.querySelector('svg').cloneNode(true), el('span', { text: nameOf(link) }), link.querySelector('.s-count:not([hidden])')?.cloneNode(true) || null)), more);
  more.classList.toggle('is-on', Boolean(here) && !four.includes(here));
  more.classList.toggle('has-news', waits);
  if (at) bar.querySelector('a[href="' + at + '"]')?.focus({ preventScroll: true });
}
new MutationObserver(group).observe(nav, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-current', 'hidden'] });

// ---------- Dragging one entry of a list ----------
// The entry goes with the pointer and its neighbours step aside one by one. It is never taken out of the page itself, so it keeps the pointer
// and the keyboard. Escape puts everything back, and so does a window that gets another shape: what is held stands somewhere else then.
// done(true) when it stands somewhere else than before.
let drop = null; // puts back what is held now
let muted = 0; // the press that ends a drag is not a press on what was dragged
addEventListener('click', (event) => {
  if (performance.now() < muted && event.detail && event.target.closest?.('#staff-tabs a, #staff-menu-button')) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);
addEventListener('pointerdown', () => { muted = 0; }, true); // a new press is meant
const letGo = () => { muted = performance.now() + 400; };
function follow(down, target, { from, move, end }) {
  if (drop && !down.isPrimary) return; // a second finger: one thing at a time
  drop?.(); // the end of the drag before never came
  let held = false;
  const wide = innerWidth, low = small.matches, other = () => innerWidth !== wide || small.matches !== low;
  const go = (event) => {
    if (event.pointerId !== down.pointerId) return;
    if (!event.buttons) { finish(false); letGo(); return; } // it was let go where the page did not hear it
    if (!held) {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 7) return;
      held = true;
      target.setPointerCapture(down.pointerId);
      target.classList.add('is-dragging');
      from?.();
    }
    hideTip(); // the mouse goes over it all the time, and the name would stand where it was
    move(event);
  };
  const stop = (event) => {
    if (event.pointerId !== down.pointerId) return;
    if (held) letGo();
    finish(event.type === 'pointerup' && !other()); // it may be let go before the page hears that the window has another shape
  };
  const key = (event) => { if (event.key === 'Escape' && held) { event.preventDefault(); event.stopImmediatePropagation(); drop(); } };
  const turned = () => { if (other()) drop(); }; // not when only the address bar of a phone goes away
  const heard = [['pointermove', go], ['pointerup', stop], ['pointercancel', stop], ['keydown', key, true], ['resize', turned]];
  const finish = (keep) => {
    for (const one of heard) removeEventListener(...one);
    drop = null;
    if (!held) return;
    target.classList.remove('is-dragging');
    end(keep);
  };
  // The hand still holds it: letting go later is no press either.
  drop = () => { if (held) { muted = Infinity; addEventListener('pointerup', letGo, { once: true }); } finish(false); };
  for (const one of heard) addEventListener(...one);
}
function carry(down, entry, handle, entries, done) {
  const scroller = entry.closest('.d-sheet, .s-tabs'), top = entry.offsetTop, start = down.clientY + scroller.scrollTop, before = entries();
  const first = before[0].offsetTop, last = before.at(-1).offsetTop + before.at(-1).offsetHeight - entry.offsetHeight;
  let y = down.clientY, frame = 0;
  const step = (other, move) => {
    const was = other.offsetTop;
    move();
    if (!calm.matches) other.animate([{ translate: '0 ' + (was - other.offsetTop) + 'px' }, { translate: '0 0' }], { duration: 160, easing: 'ease-out' });
  };
  const draw = () => {
    const at = Math.min(last, Math.max(first, top + y + scroller.scrollTop - start)); // never out of the list: it would grow and scroll without end
    for (;;) {
      const now = entries(), index = now.indexOf(entry), above = now[index - 1], below = now[index + 1];
      if (above && at < above.offsetTop + above.offsetHeight / 2) step(above, () => entry.after(above));
      else if (below && at + entry.offsetHeight > below.offsetTop + below.offsetHeight / 2) step(below, () => entry.before(below));
      else break;
    }
    entry.style.setProperty('translate', '0 ' + (at - entry.offsetTop) + 'px');
  };
  // Near the upper or lower edge of a list that scrolls, it scrolls.
  const edge = () => {
    const box = scroller.getBoundingClientRect(), was = scroller.scrollTop;
    scroller.scrollTop += y < box.top + 50 ? -9 : y > box.bottom - 50 ? 9 : 0;
    if (scroller.scrollTop !== was) draw();
    frame = requestAnimationFrame(edge);
  };
  follow(down, handle, {
    from: () => { entry.classList.add('is-carried'); frame = requestAnimationFrame(edge); },
    move: (event) => { y = event.clientY; draw(); },
    end: (keep) => {
      cancelAnimationFrame(frame);
      entry.classList.remove('is-carried');
      entry.style.removeProperty('translate');
      const place = before.indexOf(entry);
      if (!keep) { entry.before(...before.slice(0, place)); entry.after(...before.slice(place + 1)); }
      done(keep && entries().indexOf(entry) !== place);
    },
  });
}

bindTips(); // the names beside the icons of a minimized menu
// At the side: the mouse takes a page where it stands. A finger scrolls there, and uses the list.
nav.addEventListener('dragstart', (event) => event.preventDefault());
nav.addEventListener('pointerdown', (event) => {
  const link = event.target.closest('a');
  if (!link || event.button || event.pointerType !== 'mouse' || event.ctrlKey || event.metaKey || event.shiftKey || side.hasAttribute('popover')) return;
  carry(event, link, link, links, (elsewhere) => {
    dispatchEvent(new Event('resize'));
    if (elsewhere) changed();
  });
});

// ---------- The list "Arrange the menu" ----------
const UP = 'm6 14.5 6-6 6 6', DOWN = 'm6 9.5 6 6 6-6', GRIP = 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01';
const PLACES = { 'right high': 'Right, at the top', 'right middle': 'Right, in the middle', 'right low': 'Right, at the bottom', 'left high': 'Left, at the top', 'left middle': 'Left, in the middle', 'left low': 'Left, at the bottom' };
const HEIGHTS = { high: 0.05, middle: 0.5, low: 0.97 };
const standsAt = () => [root.classList.contains('s-menu-left') ? 'left' : 'right', Number(getComputedStyle(root).getPropertyValue('--menu-at'))];
function openArrange(event) {
  const said = el('p', { class: 'c-sr', role: 'status' }), rows = el('ol', { class: 's-order' });
  const pages = () => [...rows.children];
  const paint = () => pages().forEach((row, index, all) => { row.querySelector('[data-by="-1"]').disabled = index === 0; row.querySelector('[data-by="1"]').disabled = index === all.length - 1; });
  const moved = (row) => {
    arrange(pages().map((other) => other.dataset.page));
    paint();
    said.textContent = row.dataset.name + ' is now number ' + (pages().indexOf(row) + 1) + ' of ' + pages().length + '.';
    changed();
  };
  const arrow = (row, by, path, words) => el('button', { type: 'button', class: 's-move', 'data-by': by, 'aria-label': 'Move ' + row.dataset.name + ' ' + words, onclick: ({ currentTarget }) => {
    const other = by < 0 ? row.previousElementSibling : row.nextElementSibling;
    if (by < 0) row.after(other); else row.before(other);
    moved(row);
    // At the end of the list this button can do no more: the keyboard goes to the other one.
    if (currentTarget.disabled) row.querySelector('.s-move:not(:disabled)')?.focus();
    row.scrollIntoView({ block: 'nearest' });
  } }, drawing(path));
  const line = (link) => {
    const row = el('li', { 'data-page': pageOf(link), 'data-name': nameOf(link) });
    const grip = el('span', { class: 's-grip', 'aria-hidden': 'true' }, drawing(GRIP));
    grip.addEventListener('pointerdown', (down) => { if (!down.button) { down.preventDefault(); carry(down, row, grip, pages, (elsewhere) => { if (elsewhere) moved(row); }); } });
    row.append(grip, link.querySelector('svg').cloneNode(true), el('strong', { text: nameOf(link) }), arrow(row, -1, UP, 'up'), arrow(row, 1, DOWN, 'down'));
    return row;
  };
  const draw = () => {
    const at = document.activeElement.closest?.('.s-order li')?.dataset.page, by = document.activeElement.dataset?.by; // the keyboard stays with its page
    rows.replaceChildren(...links().map(line));
    paint();
    if (at) rows.querySelector('[data-page="' + at + '"] ' + (by ? '[data-by="' + by + '"]' : 'button') + ':not(:disabled)')?.focus();
  };
  list = { draw };
  draw();
  const choice = el('select', { name: 'menu', onchange: () => { tell({ choice: choice.value }); where(); } }, new Option('At the side, with names', 'open'), new Option('At the side, icons only', 'min'), new Option('A round button that can be moved', 'float'));
  choice.value = root.classList.contains('s-side-off') ? 'float' : root.classList.contains('s-side-min') ? 'min' : 'open';
  const place = el('select', { name: 'place', onchange: () => { const [at, height] = place.value.split(' '); tell({ place: at + ' ' + HEIGHTS[height] }); where(); } });
  const placed = el('label', {}, 'Place of the round button', place);
  const where = () => {
    const [at, down] = standsAt(), named = Object.keys(HEIGHTS).find((height) => Math.abs(HEIGHTS[height] - down) < 0.02);
    place.replaceChildren(...Object.entries(PLACES).map(([value, words]) => new Option(words, value)));
    if (!named) { const own = new Option('Where you put it', ''); own.disabled = true; place.prepend(own); }
    place.value = named ? at + ' ' + named : '';
    placed.hidden = barred.matches || !root.classList.contains('s-side-off');
  };
  where();
  openSheet({ title: 'Arrange the menu', opener: event?.currentTarget, closed: () => {
    drop?.();
    list = null;
    // The menu went to another place meanwhile, and the button that opened this list went with it.
    setTimeout(() => { if (document.activeElement === document.body || !document.activeElement.checkVisibility()) (barred.matches ? more : root.classList.contains('s-side-off') ? button : arrangeIcon).focus(); });
  }, body: [
    el('div', { class: 's-arrange' }, small.matches ? null : el('label', {}, 'Menu', choice), placed),
    el('p', { class: 'd-sub', text: 'Drag a page, or use the arrows. The first page opens first, and on a phone the first four stand at the foot. The order is yours alone, on every device.' }), rows, said,
    el('button', { type: 'button', class: 'button secondary compact', text: 'Back to the standard order', onclick: () => { arrange(null); draw(); said.textContent = 'The menu has its standard order.'; changed(); } })] });
}

// ---------- The round button ----------
const hint = el('p', { class: 'd-sub', text: 'Drag the round button to where you like it.' });
const button = el('button', { type: 'button', id: 'staff-menu-button', class: 's-fab g-float', popovertarget: side.id, 'aria-label': 'Menu', 'aria-description': 'Drag it, or move it with the arrow keys', hidden: true },
  drawing('M5 7.5h14M5 12h14M5 16.5h14'));
const arrangeIcon = document.getElementById('staff-side-arrange');
arrangeIcon.addEventListener('click', openArrange);
const inPanel = el('div', { class: 's-side-foot' }, el('button', { type: 'button', class: 'button secondary compact', text: 'Arrange the menu', onclick: () => { side.hidePopover(); openArrange({ currentTarget: barred.matches ? more : button }); } }), hint);
const headOfPanel = el('div', { class: 's-side-head' }, el('h2', { text: 'All pages' }), el('button', { type: 'button', class: 's-side-close', 'aria-label': 'Close', onclick: () => side.hidePopover() }, drawing('m7 7 10 10M17 7 7 17')));
side.prepend(headOfPanel);
side.append(inPanel);
document.body.append(button, bar);
document.addEventListener('gh:staff-ready', () => { button.hidden = false; bar.hidden = false; group(); });
// A page is chosen: the panel goes. So does it when an address opens a page, or Back.
const shut = () => { if (side.matches(':popover-open')) side.hidePopover(); };
nav.addEventListener('click', (event) => { if (event.target.closest('a')) shut(); });
addEventListener('hashchange', shut);
side.addEventListener('toggle', ({ newState }) => { more.classList.toggle('is-open', newState === 'open'); dispatchEvent(new Event('resize')); });
side.addEventListener('beforetoggle', () => { let own = null; try { own = localStorage.getItem('gh-menu-button'); } catch { /* private mode */ } hint.hidden = Boolean(own); });

// How far down the button stands, from its upper edge: the other way round of what staff-premium.css does with --menu-at.
const header = () => document.querySelector('.c-top')?.offsetHeight || 0;
const downOf = (top) => Math.min(1, Math.max(0, (top - header() - 8) / Math.max(1, innerHeight - header() - 72)));
const put = (at, down) => tell({ place: at + ' ' + Number(down.toFixed(3)) });
button.addEventListener('pointerdown', (down) => {
  if (down.button) return;
  const start = button.getBoundingClientRect(), within = (value, low, high) => Math.min(high, Math.max(low, value));
  let last = start;
  follow(down, button, {
    from: shut,
    move: (event) => {
      const x = within(event.clientX - down.clientX, 4 - start.left, innerWidth - 4 - start.right), y = within(event.clientY - down.clientY, header() + 4 - start.top, innerHeight - 4 - start.bottom);
      button.style.setProperty('translate', x + 'px ' + y + 'px');
      last = new DOMRect(start.left + x, start.top + y, start.width, start.height);
    },
    end: (keep) => {
      button.style.removeProperty('translate');
      if (!keep) return;
      put(last.left + last.width / 2 < innerWidth / 2 ? 'left' : 'right', downOf(last.top));
      const to = button.getBoundingClientRect(); // it glides to the side from where it was let go
      if (!calm.matches) button.animate([{ translate: (last.left - to.left) + 'px ' + (last.top - to.top) + 'px' }, { translate: '0 0' }], { duration: 240, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    },
  });
});
button.addEventListener('keydown', (event) => {
  const [at, down] = standsAt();
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') put(event.key === 'ArrowLeft' ? 'left' : 'right', down);
  else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') put(at, Math.min(1, Math.max(0, down + (event.key === 'ArrowUp' ? -0.1 : 0.1))));
  else return;
  event.preventDefault();
});

// ---------- Refresh ----------
// Every Refresh button answers a press: its arrow turns until the server has answered, then a tick, also when nothing is new. The button's own page does the work.
const answered = el('p', { class: 'c-sr', role: 'status' });
document.body.append(answered);
document.addEventListener('click', (event) => {
  const button = event.target.closest?.('.lk-refresh');
  if (!button || button.classList.contains('is-turning')) return;
  const pressed = performance.now(), answers = [];
  const seen = new PerformanceObserver((list) => answers.push(...list.getEntries().filter((one) => one.startTime >= pressed - 5 && new URL(one.name).pathname.startsWith('/api/'))));
  seen.observe({ type: 'resource' });
  answered.textContent = '';
  button.classList.remove('is-fresh');
  button.classList.add('is-turning');
  const look = setInterval(() => {
    const now = performance.now(), last = Math.max(pressed, ...answers.map((one) => one.responseEnd));
    if (now - pressed < 15000 && (now - pressed < 500 || !answers.length || now - last < 300)) return;
    clearInterval(look);
    seen.disconnect();
    button.classList.remove('is-turning');
    if (!answers.length || answers.some((one) => one.responseStatus >= 400)) return; // the page says what went wrong
    button.classList.add('is-fresh');
    answered.textContent = 'Up to date.';
    setTimeout(() => button.classList.remove('is-fresh'), 1800);
  }, 100);
}, true);
