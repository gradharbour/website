export const byId = (id) => document.getElementById(id);

// The team's read-only look at one customer's dashboard: /dashboard?customer=<id> (server/customer-view.mjs). viewing is
// that customer's id, or null on every other page. own() gives a customer address (/api/...) its address in the view, so
// each link and read shows that customer's records; api() below also refuses every change before it leaves the browser.
const page = globalThis.location; // The checks load this file without a page.
export const viewing = (page?.pathname === '/dashboard' && new URLSearchParams(page.search).get('customer')) || null;
export const own = (path) => (viewing && path.startsWith('/api/') ? '/api/staff/candidates/' + encodeURIComponent(viewing) + '/view/' + path.slice(5) : path);

export function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function button(text, action, primary = false) {
  const element = node('button', text, 'button ' + (primary ? 'primary' : 'secondary'));
  element.type = 'button';
  if (action) element.addEventListener('click', action);
  return element;
}

export function link(text, url, { external = false, buttonStyle } = {}) {
  if (external) {
    try { if (new URL(url).protocol !== 'https:') return null; } catch { return null; }
  }
  const element = node('a', text, buttonStyle ? 'button ' + buttonStyle : undefined);
  element.href = url;
  if (external) { element.target = '_blank'; element.rel = 'noopener noreferrer'; }
  return element;
}

export function addLink(parent, text, url, options) {
  const element = link(text, url, options);
  if (element) parent.append(element);
}

// What this page saved itself: the customer in the address ('' when it names none) -> how many of these are on their way, and when the last one was answered. dist/live.js reads it: the line
// that such a save writes is no news here.
export const saves = new Map();
const customerIn = (path) => decodeURIComponent(/^\/api\/staff\/candidates\/([^/?]+)/.exec(path)?.[1] ?? '');

// timeout: milliseconds before giving up (20 seconds; a CV upload passes longer, as a slow phone connection needs it).
// keepalive: the browser finishes this request even when the page is closing (small saves only). A refused request throws
// the server's sentence; error.status is its HTTP status and error.answer the whole answer, for screens that treat one answer in a special way.
// cache: 'default' lets the browser keep an answer as long as the server says (an address with a version in it). Everything else is asked for anew.
export const api = (path, more) => {
  if (more?.method && more.method !== 'GET') { early.clear(); return ask(path, more); }
  hearing?.push(path);
  const one = early.get(path);
  early.delete(path);
  return underWay(one && performance.now() - one.at < EARLY ? one.answer.catch(() => ask(path, more)) : ask(path, more));
};
// A question that goes out before a page needs it: api() takes the answer that is on its way or here, once, for a few seconds and until something is saved. When it failed, api() asks itself.
const EARLY = 4000, early = new Map();
export function askEarly(path) {
  if (performance.now() - early.get(path)?.at < EARLY) return;
  const answer = ask(path);
  answer.catch(() => {});
  early.set(path, { at: performance.now(), answer });
}
// What is asked from now on, until the next call: listen([]) writes the addresses down, listen(null) stops it.
let hearing = null;
export const listen = (list) => { hearing = list; };
// How much a page still waits for: what it asked the server, and scripts it is fetching. answered(most, element) comes when all of that is here and nothing in the element has changed
// for a moment (true), and at the latest after so many ms (false).
let waiting = 0, asked = 0;
export async function underWay(promise) {
  waiting += 1; asked += 1;
  try { return await promise; } finally { waiting -= 1; }
}
export const answered = (most, element) => new Promise((resolve) => {
  const end = performance.now() + most, before = asked;
  let since = performance.now(); // nothing was under way and nothing changed since then
  const drawing = new MutationObserver(() => { since = performance.now(); });
  drawing.observe(element, { childList: true, subtree: true, attributes: true, characterData: true });
  const done = (all) => { drawing.disconnect(); resolve(all); };
  const look = () => {
    const time = performance.now();
    if (waiting) since = time;
    if (time - since > (asked > before ? 60 : 90)) done(true); else if (time >= end) done(false); else setTimeout(look, 16);
  };
  setTimeout(look, 16);
  setTimeout(done, most + 50, false); // a window that nobody sees looks once a second
});

async function ask(path, { method = 'GET', data, body, headers = {}, timeout = 20000, keepalive = false, cache = 'no-store' } = {}) {
  if (viewing && method !== 'GET') throw new Error('You are only looking at this customer’s dashboard. Make the change in Operations.');
  const request = { method, headers, body, credentials: 'same-origin', cache, signal: AbortSignal.timeout(timeout), ...(keepalive ? { keepalive: true } : {}) };
  if (data !== undefined) {
    request.body = JSON.stringify(data);
    request.headers = { ...headers, 'content-type': 'application/json' };
  }
  if (method === 'GET') return answerOf(path, request);
  const key = customerIn(path), one = saves.get(key) || { going: 0, at: 0 };
  saves.set(key, one); one.going += 1;
  try { return await answerOf(path, request); } finally { one.going -= 1; one.at = Date.now(); }
}
let answers = ''; // the release that answers (server/worker.mjs). When another one does, an open page hears of it (newer.js)
function hearRelease(build) {
  if (!build || build === answers) return;
  const before = answers; answers = build;
  if (before) dispatchEvent(new CustomEvent('gh:build'));
}
async function answerOf(path, request) {
  let response;
  try { response = await fetch(own(path), request); } catch {
    const verb = request.method === 'GET' ? 'load this information' : 'complete that request';
    throw new Error('We couldn’t ' + verb + '. Please try again.');
  }
  hearRelease(response.headers?.get('x-site-build'));
  if (response.status === 204) return null;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = new Error(result?.error || (response.status === 401 ? 'Log in again to continue.' : 'This request could not be completed.'));
    error.status = response.status;
    error.answer = result;
    throw error;
  }
  return result;
}

// done: it worked, and a tick beside the words says so (customer-board.css).
export function tell(element, text, error = false, done = false) {
  element.textContent = text;
  element.hidden = false;
  element.toggleAttribute('data-error', error);
  element.toggleAttribute('data-done', done && !error);
}

export async function run(form, feedback, operation) {
  const submit = form.querySelector('button[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  form.setAttribute('aria-busy', 'true');
  feedback.hidden = true;
  let failed = false;
  try { await operation(); } catch (error) { failed = true; tell(feedback, error.message, true); } finally {
    submit.disabled = false;
    form.removeAttribute('aria-busy');
    refocus(submit, feedback, failed);
  }
}

// To a place of this page, also when its address stands there already: the browser would do nothing then, and the press would lead nowhere.
export const goTo = (hash) => { if (location.hash === hash) window.dispatchEvent(new Event('hashchange')); else location.hash = hash; };

// A button disabled while it saves drops the keyboard focus to the page body (QA 17 Dec H14). Call this once the button
// is enabled again: after a failure the message takes the focus, so it is read out and the keyboard stays in place;
// otherwise the button gets it back. Focus the person moved elsewhere in the meantime is left alone.
export function refocus(button, feedback, failed) {
  const active = document.activeElement;
  if (active && active !== document.body && active !== button) return;
  if (failed && feedback?.isConnected && !feedback.hidden) {
    if (!feedback.hasAttribute('tabindex')) feedback.tabIndex = -1;
    feedback.focus();
  } else if (button?.isConnected && !button.disabled) button.focus();
}

export function showList(container, rows, empty) {
  container.replaceChildren(...(rows.length ? rows : [node('li', empty, 'empty')]));
}

// A YYYY-MM-DD day is the same day everywhere. A moment (a timestamp) shows the Irish day it happened on, so a message
// sent at 00:30 Irish summer time (23:30 UTC the day before) shows the day the Operations date filters count it in.
// A text as every search box on a page compares it: small letters without their marks. "omer" finds "Ömer" and "lodz" finds "Łódź".
const BARE = { 'ł': 'l', 'ø': 'o', 'đ': 'd', 'ı': 'i', 'ß': 'ss' };
export const plainText = (text) => String(text ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[łøđıß]/g, (letter) => BARE[letter]);

// A short day names its year only when it has to. Less than half a year away "31 Dec" can be one day only, also on 1 January; further away it could be two.
export const farOff = (at, now = Date.now()) => Math.abs(new Date(at) - now) > 182 * 86400000;

export function dateLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  const day = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return Number.isNaN(date.valueOf()) ? '' : date.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: day ? 'UTC' : 'Europe/Dublin' });
}

export const applicationLabels = { submitted: 'Submitted', interview: 'Interview', offer: 'Offer', rejected: 'Unsuccessful', withdrawn: 'Withdrawn' };
