// What is wrong with a page of Operations to the eye, as a list of sentences; empty when nothing is. For the checks in a real Chrome (view.run(faultsOf('control'))) and for a look at the
// live site (paste what faultsOf gives into the console). A part of a page or a window over it goes by its class: faultsOf('.ph'). It measures what a person can press and read:
//   pulled    something round that is far taller than a line: its row has pulled it out of shape
//   cut       words that are longer than their button, tab or title and end without "…"
//   touching  two names under the columns of a graph with no room between them (a name may be wider than its column: nothing is drawn around that one)
//   edge      words that touch the edge of the coloured box they stand in
//   words     what a program says and no person: [object Object], undefined, NaN, null
//   over      words that run over the edge of the panel or window they stand in, or over the edge of the screen, where nothing scrolls sideways
//   covered   two things to press that lie on each other, or a button on the word that says how something stands
//   outside   something to press that stands beyond the edge of the window, where nothing scrolls sideways
//   squeezed  a panel so thin that nobody can read it, because its neighbours took the room
//   empty     a place of the page with nothing in it: under a panel while the next one stands far below, or at the end of a panel (docs/LOOK.md, rule 9)
const ROOM = 100, THIN = 150;
export const faultsOf = (page) => `(() => {
  const ROOM = ${ROOM};
  const root = document.querySelector(${JSON.stringify(/^\./.test(page) ? page : '#' + page)}), said = [], name = (one) => '"' + (one.textContent.trim() || one.getAttribute('aria-label') || one.className || one.tagName).replace(/\\s+/g, ' ').slice(0, 40) + '"';
  if (!root) return ['no page ' + ${JSON.stringify(page)}];
  const seen = (one) => one.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && one.offsetWidth > 1 && one.offsetHeight > 1;
  // What a box that scrolls or hides leaves of it, and whether it is out of reach: a box that slides sideways brings its parts into reach, so then its own place counts.
  const beyond = (at) => at.right > innerWidth + 1 || at.left < -1;
  const shown = (one) => { let { left, right, top, bottom } = one.getBoundingClientRect(), lost = beyond({ left, right });
    for (let box = one.parentElement; box && box !== document.body; box = box.parentElement) { const style = getComputedStyle(box); if (style.overflowX === 'visible' && style.overflowY === 'visible') continue; const at = box.getBoundingClientRect();
      if (style.overflowX !== 'visible') { left = Math.max(left, at.left); right = Math.min(right, at.right); if (/auto|scroll/.test(style.overflowX)) lost = beyond(at); } if (style.overflowY !== 'visible') { top = Math.max(top, at.top); bottom = Math.min(bottom, at.bottom); } }
    return { one, left, right, top, bottom, lost }; };
  const press = [...root.querySelectorAll('button, a.button, select, input:not([type=hidden]), summary, textarea')].filter(seen);
  for (const one of [...press, ...root.querySelectorAll('.d-chip, .badge')].filter(seen)) if (one.offsetHeight > 56 && one.tagName !== 'TEXTAREA' && parseFloat(getComputedStyle(one).borderTopLeftRadius) >= one.offsetHeight / 3) said.push(name(one) + ' is pulled out of shape: ' + one.offsetWidth + ' by ' + one.offsetHeight);
  const PANEL = '.portal-panel, .d-card, .lk-folds, .s-band', FRAME = PANEL + ', .d-sheet, dialog';
  const HOLDS = 'button, a.button, [role=tab], .d-chip, h2, h3, th', texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  // The box with a colour of its own and round corners that words stand in.
  const filled = new Map(), fillOf = (one) => {
    if (!root.contains(one)) return null;
    if (!filled.has(one)) { const style = getComputedStyle(one); filled.set(one, one.offsetWidth >= 120 && parseFloat(style.borderTopLeftRadius) >= 8 && !/, 0\\)$|^transparent$/.test(style.backgroundColor) ? one : one.scrollLeft ? null : fillOf(one.parentElement)); }
    return filled.get(one);
  };
  for (let text; (text = texts.nextNode());) {
    if (/\\[object |\\b(?:undefined|NaN|null)\\b/.test(text.data) && seen(text.parentElement)) said.push('"' + text.data.trim().slice(0, 40) + '" is no word that a person writes');
    const frame = text.data.trim() && seen(text.parentElement) ? text.parentElement.closest(FRAME) : null;
    if (frame && !/auto|scroll/.test(getComputedStyle(frame).overflowX)) { // a box that slides itself shows the rest when it slides
      let one = text.parentElement;
      while (one !== frame && getComputedStyle(one).overflowX === 'visible' && !/absolute|fixed/.test(getComputedStyle(one).position)) one = one.parentElement;
      let slides = false; // a row of boxes that slides sideways: what stands beyond the screen comes into reach
      for (let box = frame; box && !slides; box = box.parentElement) slides = /auto|scroll/.test(getComputedStyle(box).overflowX);
      const range = document.createRange(); range.selectNodeContents(text);
      const words = range.getBoundingClientRect(), edge = frame.getBoundingClientRect(), right = slides ? edge.right : Math.min(edge.right, innerWidth), left = slides ? edge.left : Math.max(edge.left, 0);
      if (one === frame && words.width >= 1 && (words.right > right + 1 || words.left < left - 1)) said.push('"' + text.data.trim().slice(0, 40) + '" runs over the edge of its box');
    }
    const fill = text.data.trim() && seen(text.parentElement) ? fillOf(text.parentElement) : null;
    if (fill) {
      const range = document.createRange(); range.selectNodeContents(text);
      const words = range.getBoundingClientRect(), room = words.left - fill.getBoundingClientRect().left;
      if (words.width >= 1 && room < 4 && room > -3) said.push('"' + text.data.trim().slice(0, 40) + '" touches the edge of its box');
    }
    const one = text.parentElement.closest(HOLDS);
    if (!text.data.trim() || !one || one.matches('.ch-stage .ch-cell') || !root.contains(one) || !seen(one) || !seen(text.parentElement)) continue;
    // The box these words have to stay in: the first one that hides what is too long, or else the button itself. With "…", or cut after some lines, it is meant so.
    let box = text.parentElement;
    while (box !== one && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
    const style = getComputedStyle(box), range = document.createRange();
    if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none' || /auto|scroll/.test(style.overflowX) || getComputedStyle(one).display === 'inline') continue;
    range.selectNodeContents(text);
    const words = range.getBoundingClientRect(), room = box.getBoundingClientRect();
    if (words.width >= 1 && (words.right > room.right + 3 || words.left < room.left - 3)) said.push(name(one) + ' is cut off: ' + Math.round(words.width) + ' in ' + Math.round(room.width));
  }
  for (const graph of root.querySelectorAll('.ch-stage .ch-plot')) {
    const names = [...graph.querySelectorAll('.ch-label')].filter((one) => one.textContent && seen(one)).map((one) => { const range = document.createRange(); range.selectNodeContents(one); return { one, at: range.getBoundingClientRect() }; });
    names.forEach(({ one, at }, n) => { const next = names[n + 1]; if (next && at.right > next.at.left - 2) said.push(name(one) + ' and ' + name(next.one) + ' touch each other under a graph'); });
  }
  const all = [...press, ...[...root.querySelectorAll('.d-chip')].filter((one) => seen(one) && !one.closest('button, a, summary'))].map(shown), boxes = all.filter((box) => box.right - box.left > 2 && box.bottom - box.top > 2);
  for (const box of all) if (box.lost) said.push(name(box.one) + ' stands beyond the edge');
  for (const [n, a] of boxes.entries()) {
    for (const b of boxes.slice(n + 1)) if (!a.one.contains(b.one) && !b.one.contains(a.one) && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4 && getComputedStyle(a.one).position !== 'fixed' && getComputedStyle(b.one).position !== 'fixed'
      && ![a.one, b.one].some((one) => one.matches('input[type=checkbox], input[type=radio], input[type=file]') || one.closest('.is-sticky'))) said.push(name(a.one) + ' and ' + name(b.one) + ' lie on each other');
  }
  // The panels as one sees them: a box in a box belongs to the outer one. What a box ends with is the lowest thing in it that has words, a line or a colour of its own.
  const panels = [...root.querySelectorAll(PANEL)].filter((one) => seen(one) && getComputedStyle(one).position !== 'fixed' && !one.parentElement.closest(PANEL)).map((one) => ({ one, at: one.getBoundingClientRect() }));
  const called = (one) => name(one.querySelector('h2, h3') || one);
  for (const { one, at } of panels) {
    if (at.width < ${THIN}) said.push(called(one) + ' is squeezed to ' + Math.round(at.width) + ' points');
    const under = panels.filter((two) => two.at.top >= at.bottom - 2 && Math.min(two.at.right, at.right) - Math.max(two.at.left, at.left) > 40).map((two) => two.at.top), next = Math.min(...under);
    if (under.length && next - at.bottom > ROOM) said.push('under ' + called(one) + ' stand ' + Math.round(next - at.bottom) + ' points of nothing');
    let end = at.top;
    for (const part of one.querySelectorAll('*')) if (part.childElementCount === 0 || part.matches('button, a, svg, ul, ol, table')) { const box = part.getBoundingClientRect(); if (box.height && box.width && part.checkVisibility({ opacityProperty: true, visibilityProperty: true })) end = Math.max(end, Math.min(box.bottom, at.bottom)); }
    if (at.bottom - end > ROOM) said.push(called(one) + ' ends with ' + Math.round(at.bottom - end) + ' points of nothing');
  }
  return said.slice(0, 12);
})()`;
