// "See Operations as": an owner looks at the pages with a smaller access. The choice belongs to this one browser tab and goes with every request
// as a header; the server answers with the rights of that access and refuses every change (seeAs, server/staff.mjs). Nobody but an owner gets
// anything from it. This file stands before the other scripts of the page, so no request leaves without the choice.
const KEY = 'gh-see-as', NAMES = { admin: 'Admin', applications: 'Applications', bookings: 'Bookings' };
let level = null;
try { level = sessionStorage.getItem(KEY); } catch { /* no storage: nobody can choose */ }

function choose(next) {
  if (next) sessionStorage.setItem(KEY, next); else sessionStorage.removeItem(KEY);
  location.assign('/staff'); // the first page of that access, read anew
}
const node = (tag, props, ...kids) => { const one = Object.assign(document.createElement(tag), props); one.append(...kids); return one; };

let bar = null;
if (level) {
  const ask = window.fetch.bind(window);
  window.fetch = (path, options = {}) => {
    if (typeof path !== 'string' || !path.startsWith('/api/')) return ask(path, options);
    const headers = new Headers(options.headers);
    headers.set('x-gh-see', level);
    return ask(path, { ...options, headers });
  };
  bar = node('div', { className: 'wk-bar g-float s-see-bar' }, node('strong', { textContent: 'You see Operations as ' + (NAMES[level] || level) }),
    node('button', { type: 'button', className: 'button primary compact', textContent: 'Back to your own', onclick: () => choose(null) }));
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'See Operations as');
  document.body.append(bar);
  document.body.classList.add('is-seeing');
}
// What the server says: seen is the access it answers with. Left on by somebody who is no owner any more, the choice does nothing, so it goes.
export function seenBy(seen) {
  if (!level || seen === level) return;
  try { sessionStorage.removeItem(KEY); } catch { /* nothing is kept */ }
  bar.remove();
  document.body.classList.remove('is-seeing');
}
// The buttons on the Team page, for each access that is not the owner's.
export const seeButtons = (levels) => levels.map((one) => node('button', { type: 'button', className: 'button secondary compact', textContent: NAMES[one] || one, onclick: () => choose(one) }));
