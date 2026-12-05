// Shared detail layer for the customer dashboard and the founder command centre:
// one tooltip for every [data-tip] element (on hover and on keyboard focus, so a tap shows it too),
// clickable rows and tiles (Enter or Space opens), and a side sheet (bottom sheet on phones) that Esc closes.
// Text comes from the caller's real data only; this file never makes up a number.

let tipNode = null;
let tipOwner = null;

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
  let top = box.top - height - gap;
  if (top < 8) top = box.bottom + gap;
  let left = box.left + box.width / 2 - width / 2;
  left = Math.max(8, Math.min(innerWidth - width - 8, left));
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

export function showTip(owner) {
  const text = owner?.getAttribute('data-tip');
  if (!text) return;
  const tip = ensureTip();
  if (tipOwner && tipOwner !== owner) hideTip();
  tipOwner = owner;
  tip.textContent = text;
  tip.hidden = false;
  const described = (owner.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
  if (!described.includes('d-tip')) owner.setAttribute('aria-describedby', [...described, 'd-tip'].join(' '));
  place(owner);
}

export function hideTip() {
  if (!tipNode || !tipOwner) return;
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
  document.addEventListener('pointerover', (event) => { const node = owner(event); if (node && event.pointerType !== 'touch') showTip(node); });
  document.addEventListener('pointerout', (event) => { const node = owner(event); if (node && node === tipOwner && !node.contains(event.relatedTarget)) hideTip(); });
  document.addEventListener('focusin', (event) => { const node = owner(event); node ? showTip(node) : hideTip(); });
  document.addEventListener('focusout', (event) => { if (owner(event) === tipOwner) hideTip(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && tipOwner && sheet.hidden) hideTip(); });
  addEventListener('scroll', () => { if (tipOwner) place(tipOwner); }, { passive: true, capture: true });
  addEventListener('resize', hideTip);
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

export function closeSheet() {
  if (sheet.hidden) return;
  sheet.hidden = true;
  scrim.hidden = true;
  document.documentElement.classList.remove('d-sheet-open');
  onClose?.();
  onClose = null;
  if (back?.isConnected) back.focus({ preventScroll: true });
}
scrim.addEventListener('click', closeSheet);
sheet.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSheet(); return; }
  if (event.key !== 'Tab') return;
  const items = [...sheet.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,summary,[tabindex="0"]')].filter((item) => item.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

export function openSheet({ kicker = '', title, body = [], closed } = {}) {
  if (!sheet.isConnected) document.body.append(scrim, sheet);
  hideTip();
  back = document.activeElement;
  onClose = closed || null;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'button secondary compact d-sheet-close';
  close.textContent = 'Close';
  close.addEventListener('click', closeSheet);
  const head = document.createElement('div');
  head.className = 'd-sheet-head';
  const text = document.createElement('div');
  if (kicker) { const k = document.createElement('p'); k.className = 'd-sub'; k.textContent = kicker; text.append(k); }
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
