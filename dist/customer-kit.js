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

// A small line icon in a coloured tile. Built as SVG elements: the page never turns text into HTML (Trusted Types, server/security.mjs).
const ICONS = {
  send: 'M21 3 10 14M21 3l-7 18-4-7-7-4z', mail: 'M6 5h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM4 8l8 6 8-6',
  day: 'M7 5h10a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM4 10h16M9 3v4M15 3v4', star: 'm12 4 2.4 5 5.6.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.6-.8z',
  talk: 'M4 5h16v11H9l-5 4z', paper: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6', person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 8v4l3 2', done: 'm5 12.500 4.500 4.500L19 7.500', no: 'M7 7l10 10M17 7 7 17',
};
export function icon(name, tone) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return el('span', { class: 'cp-ico', 'data-tone': tone, 'aria-hidden': 'true' }, svg);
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

// One line at the bottom of the page for what just happened, with a tick when it worked. A screen reader reads it out.
let toastEnds = 0;
export function toast(text, done = true) {
  const box = byId('page-said');
  box.replaceChildren(el('div', { class: 'd-toast' + (done ? ' is-done' : ''), text }));
  clearTimeout(toastEnds);
  toastEnds = setTimeout(() => box.replaceChildren(), 6000);
}

// Tips and offers by email. The question on the first page and the box under Details save the same answer (server/mailings.mjs).
export async function saveTips(yes) {
  const { on } = await api('/api/me/tips', { method: 'PUT', data: { yes } });
  set('details', { ...have('details'), tips: { on, ask: false } });
  toast(on ? 'Thank you. You can stop at any time, here or with the link in each email.' : 'We send you no tips or offers.');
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
