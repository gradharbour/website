// What the parts of the customer's dashboard share: who is looking, the server's answers (each is read once for the whole page) and a few
// small builders.
import { api, byId, dateLabel, viewing } from '/portal-shared.js';

// user: the logged-in person, or the customer whose dashboard the team looks at. fixed: nothing can be changed here. That is so in the team's
// look, and for somebody who used to be an operator, whose account stays as it is.
export const me = { user: null, fixed: Boolean(viewing) };

// ---------- The server's answers ----------
// progress fills Overview and Jobs, details the Details tab, support the messages. A part says once what it paints from an answer (use). From
// then on every new answer paints it, whoever asked for it.
const PATHS = { progress: '/api/progress', details: '/api/me/details', support: '/api/support' };
const answers = new Map(Object.keys(PATHS).map((name) => [name, { value: undefined, turn: 0, running: null, parts: [] }]));

export const have = (name) => answers.get(name).value;

// failed: called when the first answer does not come. Later failures leave what is on the page.
export function use(name, paint, failed = () => {}) {
  const answer = answers.get(name);
  answer.parts.push({ paint, failed });
  if (answer.value !== undefined) paint(answer.value);
}

export function set(name, value) {
  const answer = answers.get(name);
  answer.turn += 1; // an answer that is still on its way is older than this one
  answer.value = value;
  for (const { paint } of answer.parts) {
    try { paint(value); } catch (error) { console.error(error); } // one broken part leaves the others alone
  }
}

// fresh: ask again although an answer is on its way, because something changed after it was asked for. news: the page asks by itself
// (portal.js), so an answer that says the same is not drawn again, and no other one either while news() says that somebody is at work.
export function read(name, { fresh = false, news = null } = {}) {
  const answer = answers.get(name);
  if (answer.running && !fresh) return answer.running;
  const turn = answer.turn += 1;
  const running = api(PATHS[name]).then((value) => {
    if (turn === answer.turn && !(news && (JSON.stringify(value) === JSON.stringify(answer.value) || !news()))) set(name, value);
  }, (error) => {
    if (turn === answer.turn && answer.value === undefined) for (const { failed } of answer.parts) failed(error);
    throw error;
  }).finally(() => { if (answer.running === running) answer.running = null; });
  answer.running = running;
  return running;
}

// Whether we apply for this customer, so the details for application forms are needed. Somebody who has no service yet is asked for them too.
export function weApply() {
  const active = have('progress')?.services.filter((item) => item.state === 'active') || [];
  return !active.length || active.some((item) => ['application-support', 'job-search'].includes(item.service));
}

// ---------- Builders ----------
export function el(tag, attrs = {}, ...kids) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key === 'style') for (const [name, setting] of Object.entries(value)) element.style.setProperty(name, String(setting));
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value);
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return element;
}

export const plural = (count, word, many = word + 's') => count + ' ' + (count === 1 ? word : many);
export const chip = (label, tone = 'muted') => el('span', { class: 'd-chip', 'data-tone': tone, text: label });
// "23 Dec", with the year only when it is another one.
const thisYear = dateLabel(new Date().toISOString()).slice(-5);
export const time = (value) => el('time', { datetime: value, text: dateLabel(value).replace(thisYear, '') });
export const go = () => el('span', { class: 'cp-go', 'aria-hidden': 'true', text: '›' });
// "Fri 9 Jan, 14:30", in Irish time unless the moment has its own time zone.
export const moment = (value, timeZone = 'Europe/Dublin') => new Intl.DateTimeFormat('en-IE',
  { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));

export const zone = (timeZone = 'Europe/Dublin') => (timeZone === 'Europe/Dublin' ? 'Irish' : timeZone.split('/').pop().replaceAll('_', ' ')) + ' time';

// In place of what could not be loaded, with a way to try again.
export function problem(name, error) {
  const again = el('button', { type: 'button', class: 'button secondary compact', text: 'Try again', onclick: () => {
    again.disabled = true;
    read(name, { fresh: true }).catch(() => {});
  } });
  return el('div', { class: 'd-error', role: 'alert' }, el('span', { text: error.message }), again);
}

// One line at the bottom of the page for what just happened. A screen reader reads it out.
let toastEnds = 0;
export function toast(text) {
  const box = byId('page-said');
  box.replaceChildren(el('div', { class: 'd-toast', text }));
  clearTimeout(toastEnds);
  toastEnds = setTimeout(() => box.replaceChildren(), 6000);
}

// A second step before something that is not undone with one click: a question, yes and no. ask: the button that opens it.
export function sure(ask, { question, text, yes, no, run }) {
  const close = () => { box.hidden = true; ask.setAttribute('aria-expanded', 'false'); };
  const confirm = el('button', { type: 'button', class: 'button danger', text: yes, onclick: async () => {
    confirm.disabled = true;
    try { await run(); close(); } finally { confirm.disabled = false; }
  } });
  const keep = el('button', { type: 'button', class: 'button secondary', text: no, onclick: () => { close(); ask.focus(); } });
  const box = el('div', { class: 'c-confirm', role: 'group', 'aria-label': question, hidden: true },
    el('p', {}, el('strong', { text: question }), ' ' + text), el('div', { class: 'cp-actions' }, confirm, keep));
  ask.setAttribute('aria-expanded', 'false');
  ask.addEventListener('click', () => {
    box.hidden = !box.hidden;
    ask.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) keep.focus();
  });
  return box;
}
