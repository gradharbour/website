// Two drawings of what happened, the same on every page: the strip (the steps of one thing, from left to right) and the list (what comes next
// first, then what happened, newest first). They only draw. What goes in them, and who may read it, is decided by the page that asks.
//
// A step of the strip is { label, state, day }, with state 'done', 'now', 'todo' or 'end'.
// An entry of the list is { at, day, timed, topic, kind, title, text, who, ref, next, late }:
//   at     the moment, or only a day such as '2026-12-23'      day    the Dublin day; read from "at" when it is left out
//   timed  the time of day is known and shown                  topic  one word for the group it belongs to, shown when it is there
//   kind   the colour of the dot: 'good', 'bad', 'warn' or ''  title, text, who   the words
//   ref    the address of the record, so the title is a link   next, late   it is still to come, and it should have happened already
//   action { text, label, run }: a small button under the entry
const SHOWN = 6; // entries at first
const MORE = 20; // and with each "Show more"
const FOLD = 140; // a longer text is folded
const ZONE = 'Europe/Dublin';

function make(tag, name, text) {
  const node = document.createElement(tag);
  if (name) node.className = name;
  if (text != null) node.textContent = text;
  return node;
}

// ---------- The strip ----------
// Something that ended shows the steps it reached and one cross, and no step that will never come.
export function stripSteps(steps) {
  const end = steps.findIndex((step) => step.state === 'end');
  return end < 0 ? steps : [...steps.slice(0, end).filter((step) => step.state !== 'todo'), steps[end]];
}
const STATE = { done: 'done', now: 'now', todo: 'not yet', end: 'ended here' };
export function strip(steps, { label = 'Steps' } = {}) {
  const list = make('ol', 'tl-strip');
  list.setAttribute('aria-label', label);
  for (const step of stripSteps(steps)) {
    const item = make('li');
    item.dataset.state = step.state;
    if (step.state === 'now') item.setAttribute('aria-current', 'step');
    const mark = make('span', 'tl-mark');
    mark.setAttribute('aria-hidden', 'true');
    item.append(mark, make('span', 'tl-name', step.label), make('span', 'tl-hidden', ', ' + STATE[step.state]));
    if (step.day) item.append(timeOf({ at: step.day, day: step.day }));
    list.append(item);
  }
  return list;
}

// ---------- The days ----------
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);
export const dublinDay = (value) => (isDay(value) ? value : new Date(value).toLocaleDateString('en-CA', { timeZone: ZONE }));
const dayOf = (entry) => entry.day || dublinDay(entry.at);

// "23 Dec", with the year when it is half a year away or more, the day of the week for what is to come, and the time when it is known.
export function whenText(entry, now = Date.now()) {
  const day = dayOf(entry);
  const words = new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { timeZone: 'UTC', day: 'numeric', month: 'short',
    ...(entry.next ? { weekday: 'short' } : {}), ...(Math.abs(Date.parse(day) - now) > 182 * 86400000 ? { year: 'numeric' } : {}) });
  return entry.timed ? words + ', ' + new Date(entry.at).toLocaleTimeString('en-IE', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : words;
}
// "Today", "Yesterday" or "Wed 23 Dec", over the entries of that day.
export function dayText(day, now = Date.now()) {
  if (day === dublinDay(now)) return 'Today';
  if (day === dublinDay(Date.parse(dublinDay(now) + 'T12:00:00Z') - 86400000)) return 'Yesterday';
  return whenText({ day, next: true }, now).replace(',', '');
}
function timeOf(entry, now) {
  const time = make('time', '', whenText(entry, now));
  time.dateTime = entry.timed ? entry.at : dayOf(entry);
  return time;
}

// ---------- The list ----------
// What is to come, the soonest first, and what was, the newest first. Within one day the time decides when all of it has one. Otherwise the
// order in which the page gave the entries, the last one being the newest: a day alone does not say what came first.
export function arrange(entries) {
  const next = entries.filter((entry) => entry.next).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const days = new Map();
  for (const entry of entries) if (!entry.next) {
    const day = dayOf(entry);
    if (!days.has(day)) days.set(day, []);
    days.get(day).unshift(entry);
  }
  const past = [...days.keys()].sort().reverse().flatMap((day) => {
    const list = days.get(day);
    return list.every((entry) => entry.timed) ? list.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) : list;
  });
  return [...next, ...past];
}

const keyOf = (entry) => [entry.at, entry.title, entry.text, entry.next ? 'next' : ''].join('|');

function words(entry, state) {
  const { text } = entry;
  if (text.length <= FOLD) return [make('p', 'tl-text', text)];
  const cut = text.slice(0, FOLD);
  const short = cut.slice(0, cut.lastIndexOf(' ') > FOLD / 2 ? cut.lastIndexOf(' ') : FOLD).trimEnd() + '…';
  const body = make('p', 'tl-text');
  const button = make('button', 'tl-link');
  button.type = 'button';
  const show = () => {
    const open = state.open.has(keyOf(entry));
    body.textContent = open ? text : short;
    button.textContent = open ? 'Show less' : 'Show all';
    button.setAttribute('aria-expanded', String(open));
  };
  button.addEventListener('click', () => {
    if (!state.open.delete(keyOf(entry))) state.open.add(keyOf(entry));
    show();
  });
  show();
  return [body, button];
}

function row(entry, state, now, days) {
  const item = make('li');
  if (entry.kind) item.dataset.kind = entry.kind;
  if (entry.next) item.dataset.next = '';
  if (entry.late) item.dataset.late = '';
  const mark = make('span', 'tl-mark');
  mark.setAttribute('aria-hidden', 'true');
  const title = make(entry.ref ? 'a' : 'span', 'tl-title', entry.title);
  if (entry.ref) title.href = entry.ref;
  const head = make('div', 'tl-head');
  const time = timeOf(entry, now);
  if (days && entry.timed) time.textContent = time.textContent.split(', ').at(-1);
  head.append(title, time);
  const body = make('div', 'tl-body');
  body.append(head);
  const small = [entry.late ? 'Late' : entry.next ? 'Next' : '', entry.topic, entry.who].filter(Boolean).join(' · ');
  if (small) body.append(make('p', 'tl-small', small));
  if (entry.text) body.append(...words(entry, state));
  if (entry.action) {
    const button = make('button', 'tl-link', entry.action.text);
    button.type = 'button';
    button.setAttribute('aria-label', entry.action.label || entry.action.text);
    button.addEventListener('click', entry.action.run);
    body.append(button);
  }
  item.append(mark, body);
  return item;
}

// state: what the reader opened. A page that draws the list again gives the same object back, so nothing folds up under the reader.
export const listState = () => ({ shown: SHOWN, open: new Set() });
// days: every day has its name once, over its entries. older: asks for the entries before these, when there are some. The page then draws the list again, with the same state.
export function timeline(entries, { label = 'Timeline', empty = 'Nothing yet.', state = listState(), now = Date.now(), older = null, days = false } = {}) {
  const box = make('div', 'tl');
  if (!entries.length && !older) {
    box.append(make('p', 'tl-empty', empty));
    return box;
  }
  const sorted = arrange(entries);
  const list = make('ol', 'tl-list');
  list.setAttribute('aria-label', label);
  const more = make('button', 'tl-link tl-more', 'Show more');
  more.type = 'button';
  const draw = (from) => {
    const rows = sorted.slice(from, state.shown).map((entry) => row(entry, state, now, days));
    rows.forEach((item, index) => {
      const day = dayOf(sorted[from + index]), at = from + index;
      if (days && (!at || dayOf(sorted[at - 1]) !== day)) list.append(make('li', 'tl-day', dayText(day, now)));
      list.append(item);
    });
    more.hidden = state.shown >= sorted.length && !older;
    return rows;
  };
  more.addEventListener('click', async () => {
    const from = state.shown;
    if (from >= sorted.length) {
      more.disabled = true;
      state.shown = sorted.length + MORE;
      state.next = sorted.length;
      try { await older(); } catch { state.shown = from; delete state.next; more.disabled = false; }
      return;
    }
    state.shown += MORE;
    const [first] = draw(from);
    // The button may be gone now: the keyboard goes on with the first new entry.
    if (first) { first.tabIndex = -1; first.focus({ preventScroll: true }); }
  });
  const all = draw(0);
  box.append(list, more);
  // Older entries came: the keyboard goes on with the first of them, as after "Show more".
  if (state.next != null) {
    const first = all[state.next];
    delete state.next;
    if (first) { first.tabIndex = -1; setTimeout(() => first.focus({ preventScroll: true })); }
  }
  return box;
}
