// The round button with two arrows on a box of Operations: it shows the box large, over the page, and the same button puts it back. The box itself moves there and
// back, so its buttons, its open list and its words are the same ones. Every graph has it (staff-charts.js), and the lists of the dashboard (staff-board.js).
// Escape and a press beside the box put it back too. A line or a bar that opens something else puts it back first, so nothing stays behind it.
import { el } from '/staff-crm-kit.js';

const ARROWS = { open: 'M9.5 3H13v3.5M13 3 9 7M6.5 13H3V9.5M3 13l4-4', close: 'M12.5 7H9V3.5M9 7l4-4M3.5 9H7v3.5M7 9l-4 4' };
let over = null, now = null; // the dialog, and what is in it: { node, gap, button, draw }

function putBack() {
  if (!now) return;
  const { node, gap, draw, button } = now;
  now = null;
  // Newer numbers can have drawn the page again meanwhile. Then the box has a new one in its place, and this one goes.
  if (gap.isConnected) gap.replaceWith(node); else node.remove();
  draw(false);
  if (over.open) over.close();
  if (node.isConnected) button.focus({ preventScroll: true });
}
function dialog() {
  if (over) return over;
  over = el('dialog', { class: 'lg' });
  // The browser tells about a close a moment later: by then another box can be large.
  over.addEventListener('close', () => { if (!over.open) putBack(); });
  over.addEventListener('click', (event) => {
    const { left, right, top, bottom } = over.getBoundingClientRect(), beside = event.target === over && event.detail > 0 && (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom);
    if (beside || event.target.closest('.cb-line, .is-open, [data-leaves]')) putBack();
  }, true);
  document.body.append(over);
  return over;
}
// box: gives the node to move, asked for at the press. name: what is in it.
export function largeButton(name, box) {
  const button = el('button', { type: 'button', class: 'ch-switch lg-button', onclick: () => {
    if (now?.button === button) { putBack(); return; }
    putBack();
    const node = box(), gap = node.cloneNode(false), place = dialog();
    // An empty box of the same size keeps the page still.
    gap.removeAttribute('id');
    gap.removeAttribute('aria-labelledby');
    gap.setAttribute('aria-hidden', 'true');
    gap.style.height = node.offsetHeight + 'px';
    node.replaceWith(gap);
    now = { node, gap, button, draw };
    place.setAttribute('aria-label', name);
    place.replaceChildren(node);
    draw(true);
    place.showModal();
    place.scrollTop = 0;
    button.focus({ preventScroll: true });
  } });
  const draw = (large) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    path.setAttribute('d', ARROWS[large ? 'close' : 'open']);
    svg.append(path);
    button.replaceChildren(svg);
    button.setAttribute('aria-label', (large ? 'Make small: ' : 'Show large: ') + name);
    button.title = large ? 'Make small' : 'Show large';
  };
  draw(false);
  return button;
}
