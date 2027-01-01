// An open page goes over to a new release by itself. Every answer of the server names the release it comes from (server/worker.mjs). When that is another one than the one this page began with,
// the page loads itself again, in a moment in which nobody is in the middle of something. What somebody typed and did not save always stays: the page waits for it, however long that takes.
// Every page with a log-in has this file, so nothing about how we work stands in it.
const MINUTE = 60000, LOOK = 5000, ONCE = 5 * MINUTE, KEY = 'gh-newer';
const WORDS = 'textarea, input:not([type=search], [type=checkbox], [type=radio], [type=range], [type=file], [type=hidden])';
const typed = new Set();
let used = Date.now(), pressed = 0, left = 0, back = 0, first = '', timer = 0;

for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(name, () => { used = Date.now(); if (name !== 'pointermove') pressed = used; }, { passive: true, capture: true });
addEventListener('input', ({ target }) => { if (target.matches?.(WORDS)) typed.add(target); }, { capture: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) left = Date.now(); else { back = Date.now(); if (timer) look(); } });

// Words in a field that were not saved, a question "Leave this page?" that a part of the page would ask, a picture that moves, a microphone that listens.
function atWork() {
  for (const one of typed) if (!one.isConnected) typed.delete(one);
  return [...typed].some((one) => one.value && one.value !== one.defaultValue) || !dispatchEvent(new Event('beforeunload', { cancelable: true }))
    || Boolean(document.querySelector('dialog[open] :is(video, canvas), .ear[aria-pressed=true]'));
}
// A window that stands open. Some of them are always in the page and take no room while they are closed: the list of the bell.
const over = () => [...document.querySelectorAll('dialog[open], [role=dialog]')].some((one) => one.getClientRects().length);
// Nobody touched the page for two minutes, or for ten when a window stands open on it: somebody may be reading there.
export const atRest = () => Date.now() - used > (over() ? 10 : 2) * MINUTE && !atWork();
// Somebody comes back to a page that stood behind others for a while. They have not begun anything yet.
const justBack = () => left && back - left > MINUTE && Date.now() - back < 10000 && pressed < back && !over() && !atWork();

function look() {
  if (document.hidden ? !atRest() : !atRest() && !justBack()) return;
  // Once in five minutes at most: while a release goes out, the one before it may still answer now and then.
  try { if (Date.now() - Number(sessionStorage.getItem(KEY)) < ONCE) return; sessionStorage.setItem(KEY, String(Date.now())); } catch { return; }
  location.reload();
}
function begin() { if (!timer) { timer = setInterval(look, LOOK); look(); } }
// build: the release that answered just now.
export function release(build) { if (!build) return; first ||= build; if (build !== first) begin(); }
addEventListener('gh:build', begin); // another release answers (portal-shared.js)
