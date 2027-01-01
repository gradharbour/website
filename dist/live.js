// Keeps an open page up to date. It asks the server now and then whether something is new (server/live.mjs) and tells the page with
// events on the window; a screen then reads only what changed. Both pages load this file, so nothing about how we work stands in it.
//   gh:live              after every answer, also when nothing is new: the page is up to date. detail: the server's answer
//   gh:changed           detail: the server's answer: { id, all, changes, runs } for the team, { id } on the customer's page
//   gh:customer-changed  detail: { id, live: true } for each customer in it; { id: null, live: true, all: true } when there is too much to name. own: true when all of it was saved on this very page
// The team's page asks every 5 seconds while somebody uses it and every 15 when nobody did for 2 minutes, the customer's page every 10
// seconds and then every 30. A page nobody can see asks nothing, and asks at once when it is looked at again.
import { api, saves } from '/portal-shared.js';

const PATHS = { customer: '/api/changes', team: '/api/staff/changes' };
const SECOND = 1000;
const PACE = { team: [5, 15], customer: [10, 30] }; // seconds between two questions: while the page is used, and when nobody used it for 2 minutes
const LEAST = 3 * SECOND; // between two questions, also for somebody who goes back and forth between tabs
const AFTER = 2 * SECOND; // a save can write one more line a moment after its answer, as an email that went out
const MOST = 300 * SECOND; // the longest wait while the connection or the server is away
// A log-in that ended, a page this person may not open, or a newer release that is asked in another way: asking again would not help.
const OVER = [401, 403, 404, 405, 422];

export function keepUp({ team, ask = api, own = saves, page = document, win = window, now = Date.now, wait = setTimeout, stop = clearTimeout }) {
  const opened = now();
  let id = null; // the number of the last answer
  let asked = -Infinity;
  let before = -Infinity; // the question before that one
  let used = opened;
  let fails = 0;
  let timer = 0;
  let [asking, over, soon, runs] = [false, false, true, ''];
  // What this page saved itself, with the time: customers by their id, the messages, and who does what. The screen shows that already, so it is left out when
  // it comes back. A change of a colleague to the same customer is never left out: the server says whose line it is.
  const mine = new Map();
  const saved = (key) => mine.set(key, now());

  const [quick, calm] = PACE[team ? 'team' : 'customer'];
  const gap = () => (soon ? LEAST : Math.min((now() - used < 120 * SECOND ? quick : calm) * SECOND * 2 ** fails, MOST));
  function plan() {
    stop(timer);
    if (!page.hidden && !over && !asking) timer = wait(question, Math.max(0, asked + gap() - now()));
  }

  async function question() {
    if (page.hidden || asking) return;
    [asking, soon, before, asked] = [true, false, asked, now()];
    const at = asked;
    try {
      const answer = await ask(!team ? PATHS.customer : PATHS.team + (id === null ? '' : '?since=' + id));
      if (!Number.isInteger(answer?.id)) over = true;
      else { tell(answer, at); win.dispatchEvent(new CustomEvent('gh:live', { detail: answer })); }
      fails = 0;
    } catch (error) {
      if (OVER.includes(error.status)) over = true; else fails = Math.min(fails + 1, 5);
    }
    asking = false;
    plan();
  }

  function tell(answer, at) {
    // The first number is the start. When it comes late (a page opened behind another one, no connection), the screens are older than it.
    const first = id === null;
    const late = first && at - opened > 5 * SECOND;
    const moved = first ? late : answer.id !== id;
    id = answer.id;
    const send = (name, detail) => win.dispatchEvent(new CustomEvent(name, { detail }));
    if (!team) { if (moved) send('gh:changed', answer); return; }
    const all = answer.all || late;
    const news = answer.changes.filter((change) => !(change.own && (mine.has(change.customer) || (change.area === 'work' && mine.has('work')))));
    // The line of a save on this page can be here before the page has told of it: the save is still on its way, or the page reads the new list first. It is told, so that every list follows,
    // but as this page's own.
    const ours = (change) => change.own && [change.customer, ''].some((key) => { const one = own.get(key); return one && (one.going > 0 || one.at > before - AFTER); });
    const rest = news.filter((change) => !(change.own && change.area === 'messages' && mine.has('messages')));
    // Saved after this question was asked: its line can still be on its way.
    for (const [key, when] of mine) if (when <= at) mine.delete(key);
    const steps = JSON.stringify(answer.runs);
    const step = !first && steps !== runs;
    runs = steps;
    if (all || rest.length || step) send('gh:changed', { ...answer, all, changes: rest });
    if (all) send('gh:customer-changed', { id: null, live: true, all: true });
    else for (const [customer, lines] of Map.groupBy(news, (change) => change.customer)) if (customer) send('gh:customer-changed', { id: customer, live: true, ...(lines.every(ours) ? { own: true } : {}) });
  }

  // Looked at again, or the connection is back: one question at once, whatever went wrong before.
  function look() {
    if (page.hidden) { stop(timer); return; }
    [over, fails, soon, used] = [false, 0, true, now()];
    plan();
  }
  function use() {
    const idle = now() - used >= 120 * SECOND;
    used = now();
    if (idle) plan();
  }
  page.addEventListener('visibilitychange', look);
  win.addEventListener('online', look);
  win.addEventListener('pageshow', (event) => { if (event.persisted) look(); });
  for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'focus']) win.addEventListener(name, use, { passive: true, capture: true });
  win.addEventListener('gh:customer-changed', ({ detail }) => { if (detail?.id && !detail.live) saved(detail.id); });
  page.addEventListener('gh:inbox-changed', () => saved('messages'));
  win.addEventListener('gh:work-changed', () => saved('work'));
  plan();
}

if (globalThis.document) keepUp({ team: document.body.classList.contains('staff-page') });
