// Shared detail layer for the customer dashboard and the founder command centre:
// one tooltip for every [data-tip] element (on hover and on keyboard focus, so a tap shows it too),
// clickable rows and tiles (Enter or Space opens), and a side sheet (bottom sheet on phones) that Esc closes.
// Text comes from the caller's real data only; this file never makes up a number.

let tipNode = null;
let tipOwner = null;
// A pointer tooltip waits a moment, so a passing pointer does not flash one. Once one has been open,
// the next opens at once and without its entrance, for a short while after it closes.
const TIP_DELAY = 300, TIP_WARM = 600;
let tipTimer = 0, tipPending = null, tipWarmUntil = 0;

function ensureTip() {
  if (tipNode) return tipNode;
  tipNode = document.createElement('div');
  tipNode.className = 'd-tip';
  tipNode.id = 'd-tip';
  tipNode.setAttribute('role', 'tooltip');
  tipNode.hidden = true;
  document.body.append(tipNode);
  return tipNode;
}

function place(owner) {
  const box = owner.getBoundingClientRect();
  const tip = ensureTip();
  const width = tip.offsetWidth, height = tip.offsetHeight, gap = 8;
  // Beside it, for a column of icons (data-tip-side): above or below it would lie on the next one.
  if (owner.hasAttribute('data-tip-side')) {
    tip.style.translate = `${Math.round(box.right + gap)}px ${Math.round(Math.max(8, Math.min(innerHeight - height - 8, box.top + (box.height - height) / 2)))}px`;
    tip.style.transformOrigin = '0 50%';
    return;
  }
  let top = box.top - height - gap;
  const below = top < 8;
  if (below) top = box.bottom + gap;
  const middle = box.left + box.width / 2;
  const left = Math.round(Math.max(8, Math.min(innerWidth - width - 8, middle - width / 2)));
  // The translate property (not transform) positions it, so the entrance scale grows out of the owner's edge.
  tip.style.translate = `${left}px ${Math.round(top)}px`;
  tip.style.transformOrigin = `${Math.round(middle - left)}px ${below ? '0' : '100%'}`;
}

export function showTip(owner, instant = false) {
  const text = owner?.getAttribute('data-tip');
  if (!text) return;
  clearTimeout(tipTimer);
  tipPending = null;
  const tip = ensureTip();
  if (tipOwner && tipOwner !== owner) hideTip();
  tipOwner = owner;
  tip.textContent = text;
  tip.toggleAttribute('data-instant', instant);
  tip.hidden = false;
  const described = (owner.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
  if (!described.includes('d-tip') && !(owner.getAttribute('aria-label') ?? owner.textContent).includes(text)) // what a screen reader reads anyway is not read twice
    owner.setAttribute('aria-describedby', [...described, 'd-tip'].join(' '));
  place(owner);
}

export function hideTip() {
  clearTimeout(tipTimer);
  tipPending = null;
  if (!tipNode || !tipOwner) return;
  tipWarmUntil = performance.now() + TIP_WARM;
  tipNode.hidden = true;
  const rest = (tipOwner.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== 'd-tip');
  rest.length ? tipOwner.setAttribute('aria-describedby', rest.join(' ')) : tipOwner.removeAttribute('aria-describedby');
  tipOwner = null;
}

let bound = false;
export function bindTips() {
  if (bound) return;
  bound = true;
  const owner = (event) => event.target instanceof Element ? event.target.closest('[data-tip]') : null;
  document.addEventListener('pointerover', (event) => {
    const node = owner(event);
    if (!node || event.pointerType === 'touch' || node === tipOwner || node === tipPending) return;
    clearTimeout(tipTimer);
    tipPending = null;
    if (tipOwner || performance.now() < tipWarmUntil) return showTip(node, true);
    tipPending = node;
    tipTimer = setTimeout(() => { tipPending = null; showTip(node); }, TIP_DELAY);
  });
  document.addEventListener('pointerout', (event) => {
    const node = owner(event);
    if (!node || node.contains(event.relatedTarget)) return;
    if (node === tipPending) { clearTimeout(tipTimer); tipPending = null; }
    if (node === tipOwner) hideTip();
  });
  document.addEventListener('focusin', (event) => { const node = owner(event); node ? showTip(node) : hideTip(); });
  document.addEventListener('focusout', (event) => { if (owner(event) === tipOwner) hideTip(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && tipOwner && sheet.hidden) hideTip(); });
  addEventListener('scroll', () => { if (tipOwner) place(tipOwner); }, { passive: true, capture: true });
  // A phone changes the height of the page when its address bar comes or goes: the text goes along with what it belongs to.
  addEventListener('resize', () => { if (tipOwner) tipOwner.getClientRects().length ? place(tipOwner) : hideTip(); });
}

// Make any element act as a button: focusable, Enter or Space runs it, with a hover state from CSS.
export function clickable(node, run, label) {
  node.classList.add('d-hit');
  if (!/^(BUTTON|A)$/.test(node.tagName)) {
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    node.addEventListener('keydown', (event) => {
      if (event.target !== node || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      run(event);
    });
  }
  if (label) node.setAttribute('aria-label', label);
  node.addEventListener('click', (event) => {
    const inner = event.target instanceof Element ? event.target.closest('a,button,input,select,textarea,summary,label,[role="button"],details') : null;
    if (inner && inner !== node && node.contains(inner)) return;
    run(event);
  });
  return node;
}

// ---------- Side sheet ----------
const sheet = document.createElement('aside');
sheet.className = 'd-sheet';
sheet.hidden = true;
sheet.setAttribute('role', 'dialog');
sheet.setAttribute('aria-modal', 'true');
sheet.setAttribute('aria-labelledby', 'd-sheet-title');
sheet.tabIndex = -1;
const scrim = document.createElement('div');
scrim.className = 'd-sheet-scrim';
scrim.hidden = true;
let back = null;
let onClose = null;
let mayLeave = null;

// The person closes the sheet: Escape, Close or a press beside it. A sheet with typing in it may ask first.
const leave = () => { if (!mayLeave || mayLeave()) closeSheet(); };

export function closeSheet() {
  if (sheet.hidden) return;
  mayLeave = null;
  sheet.hidden = true;
  scrim.hidden = true;
  document.documentElement.classList.remove('d-sheet-open');
  onClose?.();
  onClose = null;
  if (back?.isConnected) back.focus({ preventScroll: true });
}
// Not on the second click of a double click: it was meant for the row under it, which opened this sheet with the first one.
scrim.addEventListener('click', (event) => { if (!(event.detail > 1)) leave(); });
sheet.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); leave(); return; }
  if (event.key !== 'Tab') return;
  // What lies in a closed fold has an offsetParent and cannot be reached, so Tab after the last fold left the sheet (QA 23 Dec 2026).
  const items = [...sheet.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,summary,[tabindex="0"]')].filter((item) => item.checkVisibility?.() ?? item.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items.at(-1);
  if (event.shiftKey && [first, sheet].includes(document.activeElement)) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});
// A button is switched off while it works, and a row that is drawn again is gone: the keyboard then stands on the page, where the sheet does not
// hear it. Escape still closes the sheet, and nothing that lies under it (QA 23 Dec 2026).
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || sheet.hidden || document.activeElement !== document.body || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  leave();
});

// opener: the control focus returns to on close. By default the focused element; pass it when the sheet opens after an
// await, or from a click in a browser that does not focus buttons on click (QA 17 Dec H14: Escape on "Add a person").
// leave: asked before the person closes the sheet; false keeps it open, so what they typed is not lost by one key.
export function openSheet({ kicker = '', title, body = [], closed, opener, leave: ask } = {}) {
  if (!sheet.isConnected) document.body.append(scrim, sheet);
  hideTip();
  back = opener?.isConnected ? opener : document.activeElement;
  onClose = closed || null;
  mayLeave = ask || null;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'button secondary compact d-sheet-close';
  close.textContent = 'Close';
  close.addEventListener('click', leave);
  const head = document.createElement('div');
  head.className = 'd-sheet-head';
  const text = document.createElement('div');
  if (kicker) { const k = document.createElement('p'); k.className = 'd-sub'; k.append(...[kicker].flat()); text.append(k); }
  const h = document.createElement('h2');
  h.id = 'd-sheet-title';
  h.textContent = title;
  text.append(h);
  head.append(text, close);
  const content = document.createElement('div');
  content.className = 'd-sheet-body';
  content.append(...[body].flat().filter(Boolean));
  sheet.replaceChildren(head, content);
  sheet.hidden = false;
  scrim.hidden = false;
  document.documentElement.classList.add('d-sheet-open');
  sheet.scrollTop = 0;
  sheet.focus({ preventScroll: true });
  return content;
}

export const sheetIsOpen = () => !sheet.hidden;
