// What is wrong with the scrolling of a page, asked in the page itself: [] when nothing is.
//   const wrong = await page.run(LOOK);        with scripts/browser-probe.mjs, or page.evaluate(LOOK) with another tool
// SIDEWAYS  the page is wider than the screen                       CUT  a text lies outside its box and cannot be scrolled to
// BOX       a part that scrolls does not reach its end, or only the mouse can scroll it
// PAGE      the page does not reach its end                         SQUEEZED  a column so narrow that its text is gone
// COVERED   at the end of the page something lies on one of the last controls
export const LOOK = `(${look})()`;

function look() {
  const root = document.documentElement, found = [];
  const HIDDEN = 'svg, option, [aria-hidden="true"], .c-sr, .sr-only, .c-odo';
  const seen = (node) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.getClientRects().length > 0;
  const name = (node) => node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + (typeof node.className === 'string' && node.className.trim() ? '.' + node.className.trim().split(/\s+/).slice(0, 3).join('.') : '');
  const place = (node) => (node.parentElement && node.parentElement !== document.body ? name(node.parentElement) + ' > ' : '') + name(node);
  const FIELD = /^(INPUT|SELECT|TEXTAREA|IMG|VIDEO)$/;
  // The first text that lies outside the box, if there is one. A drawing that goes over the edge is meant to.
  const lost = (node, down) => {
    const box = node.getBoundingClientRect(), walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      const parent = text.parentElement;
      if (!text.data.trim() || !seen(parent) || parent.closest(HIDDEN) || getComputedStyle(parent).clipPath !== 'none') continue;
      let reached = false; // it stands in a part that scrolls, or that ends in dots
      for (let up = parent; up !== node && !reached; up = up.parentElement) reached = /auto|scroll/.test(getComputedStyle(up)[down ? 'overflowY' : 'overflowX']) || getComputedStyle(up).textOverflow === 'ellipsis';
      if (reached) continue;
      range.selectNodeContents(text);
      for (const line of range.getClientRects()) if (line.width > 1 && (down ? line.bottom > box.bottom + 4 || line.top < box.top - 4 : line.right > box.right + 4 || line.left < box.left - 4)) return text.data.trim().slice(0, 40);
    }
    return '';
  };

  if (root.scrollWidth > innerWidth + 1) found.push('SIDEWAYS ' + root.scrollWidth + ' px on ' + innerWidth + ': ' + [...document.body.querySelectorAll('*')].filter((node) => seen(node) && node.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map(place).join(' | '));
  const boxes = [];
  for (const node of document.body.querySelectorAll('*')) {
    if (!seen(node) || node.closest(HIDDEN)) continue;
    const style = getComputedStyle(node), box = node.getBoundingClientRect(), down = node.scrollHeight - node.clientHeight, across = node.scrollWidth - node.clientWidth;
    if (box.width <= 2 && box.height <= 2) continue; // only for screen readers
    const own = [...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.data.trim()).join(' ').trim();
    if (own.length > 3 && style.clipPath === 'none' && box.width < 20 && node.scrollWidth > box.width + 8) found.push('SQUEEZED to ' + Math.round(box.width) + ' px: ' + place(node) + ' "' + own.slice(0, 30) + '"');
    if (!node.clientHeight || !node.clientWidth || FIELD.test(node.tagName) || style.webkitLineClamp !== 'none') continue;
    if (/auto|scroll/.test(style.overflowY) && down > 2) boxes.push([node, true]);
    else if (/hidden|clip/.test(style.overflowY) && down > 6 && lost(node, true)) found.push('CUT below: ' + place(node) + ' "' + lost(node, true) + '"');
    if (/auto|scroll/.test(style.overflowX) && across > 2) boxes.push([node, false]);
    else if (/hidden|clip/.test(style.overflowX) && across > 6 && style.textOverflow !== 'ellipsis' && lost(node, false)) found.push('CUT at the side: ' + place(node) + ' "' + lost(node, false) + '"');
  }
  for (const [node, down] of boxes) {
    const [at, size, all] = down ? ['scrollTop', 'clientHeight', 'scrollHeight'] : ['scrollLeft', 'clientWidth', 'scrollWidth'], was = node[at];
    node.style.setProperty('scroll-behavior', 'auto', 'important');
    node[at] = 1e7;
    if (node[at] + node[size] < node[all] - 2) found.push('BOX stops ' + Math.round(node[all] - node[size] - node[at]) + ' px before its end: ' + place(node));
    if (node.tabIndex < 0 && !node.querySelector('a[href], button, input, select, textarea, summary, [tabindex]')) found.push('BOX without the keyboard: ' + place(node));
    node[at] = was;
    node.style.removeProperty('scroll-behavior');
  }

  const was = scrollY;
  root.style.setProperty('scroll-behavior', 'auto', 'important');
  scrollTo(0, 1e7);
  if (scrollY + innerHeight < root.scrollHeight - 2) found.push('PAGE stops ' + (root.scrollHeight - innerHeight - scrollY) + ' px before its end');
  const view = [...document.querySelectorAll('.s-view')].find(seen) ?? document.querySelector('main') ?? document.body;
  if (!document.querySelector('dialog[open], .d-sheet:not([hidden])')) for (const node of [...view.querySelectorAll('a[href], button, input, select, textarea, summary')].filter((one) => seen(one) && !one.disabled && !one.closest('.g-float')).slice(-3)) {
    node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }); // it can stand in a list that scrolls
    const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (y < innerHeight / 2 || x < 0 || x > innerWidth) continue; // what stands higher can be scrolled away from under anything
    const top = y >= innerHeight ? null : document.elementFromPoint(x, y);
    if (!top) found.push('COVERED: ' + place(node) + ' stays below the screen');
    else if (!node.contains(top) && !top.contains(node) && ![...(node.labels ?? [])].some((label) => label.contains(top))) found.push('COVERED: ' + place(node) + ' by ' + place(top));
  }
  scrollTo(0, was);
  root.style.removeProperty('scroll-behavior');
  return found;
}
