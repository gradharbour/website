// The dashboard of one customer (Overview of their window) and of all of them (Operations > Customers > Dashboard): one drawing for the answer
// of GET /api/staff/board (server/customer-board.mjs), so the two always look and count alike. Each number opens the list it counts, each line
// its role, email or task. Presentation only.
// how: { one,                        true for one customer, false for everybody: then each line says whose it is
//   list(name, filter, only),        opens the applications behind a number. filter: applied, quiet, interview-now, offer or answered (the names of
//                                    staff-customer-jobs.js). only: { from, to, place, kind }
//   role(row), task(row), mail(row)  open one line }
import { chart } from '/staff-charts.js';
import { chip, dayLabel, dublinDay, el } from '/staff-crm-kit.js';
import { facts, line, meter, note, part, plural, shortList, stageChip, when } from '/staff-customer-kit.js';

const LINES = 6, SOON = 5; // how many lines a card shows first
const shortDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fullDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('en-IE', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Dublin' });
const number = (value) => value.toLocaleString('en-IE');
const ago = (days) => (days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago');

// ---------- The four numbers ----------
export function boardTiles({ totals }, how) {
  const tile = (label, value, detail, filter) => {
    const kids = [el('span', { class: 'cb-tile-name', text: label }), el('strong', { text: number(value) }), el('span', { class: 'cb-tile-more', text: detail })];
    return value ? el('button', { type: 'button', class: 'cb-tile', 'data-tile': filter, 'aria-label': label + ': ' + value + '. ' + detail + '. Open the list', onclick: () => how.list(label, filter) }, kids) : el('div', { class: 'cb-tile', 'data-tile': filter }, kids);
  };
  return el('div', { class: 'cb-tiles', role: 'group', 'aria-label': 'The applications in numbers' },
    tile('Applications sent', totals.sent, number(totals.month) + ' this month', 'applied'), tile('Interview stage', totals.interview, totals.interviews === totals.interview ? 'At an interview now' : number(totals.interviews) + ' since the start', 'interview-now'),
    tile('Offers', totals.offers, totals.offerFrom ? 'Newest: ' + totals.offerFrom : 'None yet', 'offer'), tile('Awaiting reply', totals.waiting, totals.waiting ? 'Oldest sent ' + ago(totals.waitingDays) : 'Nothing waits', 'quiet'));
}

// ---------- Today ----------
function ring(done, goal) {
  const make = (tag, attrs) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value); return node; };
  const svg = make('svg', { viewBox: '0 0 36 36', 'aria-hidden': 'true', focusable: 'false' }), circle = { cx: 18, cy: 18, r: 15.5, pathLength: 100 };
  svg.append(make('circle', { ...circle, class: 'cb-ring-track' }));
  const share = goal ? Math.min(100, done / goal * 100) : 0;
  if (share) svg.append(make('circle', { ...circle, class: 'cb-ring-fill', 'stroke-dasharray': share + ' 100' }));
  return el('div', { class: 'cb-ring', role: 'img', 'data-tone': goal && done >= goal ? 'good' : null, 'aria-label': goal ? done + ' of ' + goal + ' sent today' : done + ' sent today' }, svg,
    el('span', { class: 'cb-ring-in', 'aria-hidden': 'true' }, el('strong', { text: number(done) }), goal ? el('span', { text: 'of ' + number(goal) }) : null, el('span', { text: 'sent today' })));
}
// The last seven days. The line is the goal of a day; a press on a day opens what was sent on it.
function week({ days, goal }, how) {
  const most = Math.max(1, goal.day, ...days.map(({ sent }) => sent)), line = goal.day > 0;
  const plot = el('ol', { class: 'cb-days' + (line ? ' has-goal' : ''), 'aria-label': 'The last 7 days' + (line ? ', with a goal of ' + goal.day + ' a day' : '') }, days.map(({ day, sent }) => {
    const name = fullDay(day) + ': ' + plural(sent, 'application') + ' sent', bar = el('span', { class: 'cb-day-bar', 'data-tone': line && sent >= goal.day ? 'good' : null });
    bar.style.setProperty('--h', String(sent / most));
    const kids = [el('span', { class: 'cb-day-room' }, sent ? [el('b', { text: number(sent) }), bar] : null), el('span', { class: 'cb-day-name', text: dayLabel(day).slice(0, 3) })];
    return el('li', {}, sent ? el('button', { type: 'button', class: 'cb-day', 'aria-label': name + '. Open the list', onclick: () => how.list('Sent on ' + fullDay(day), 'applied', { from: day, to: day }) }, kids) : el('span', { class: 'cb-day', role: 'img', 'aria-label': name }, kids));
  }));
  plot.style.setProperty('--goal', String(goal.day / most));
  return el('div', { class: 'cb-week' }, el('p', { class: 'cd-ws-sub', text: 'The last 7 days' + (line ? '. The line is the goal: ' + goal.day + ' a day' : '') }), plot);
}
// When the tool works again. next: nextRun of a customer; on: a computer with the tool was heard of just now.
export function nextRunText(next, on) {
  if (!next) return 'No time is chosen';
  if (next.state === 'now') return 'Working now';
  if (next.state === 'asked') return on ? 'Asked for, it starts in a moment' : 'Asked for, it starts when the computer is on';
  const at = next.at && (dublinDay(new Date(next.at)) === dublinDay() ? 'Today' : dayLabel(dublinDay(new Date(next.at)))) + ', ' + clock.format(new Date(next.at));
  if (next.state === 'later') return at;
  return on ? at || 'Today, before ' + clock.format(new Date(next.until)) : 'When the computer is on again';
}
// run: [label, value] lines about the tool; buttons: what can be done now. Both can come later, so they are drawn where they are given.
export function boardToday(board, how, { run = [], buttons = null } = {}) {
  const { totals, goal } = board;
  return el('section', { class: 'cd-ws-card cb-today', 'aria-label': 'Today' }, el('h3', { text: 'Today' }),
    el('div', { class: 'cb-today-top' }, ring(totals.today, goal.day),
      el('div', { class: 'cb-today-facts' }, el('div', { class: 'cb-goal' }, el('span', { text: 'This week' }), el('strong', { text: goal.week ? number(totals.week) + ' of ' + number(goal.week) : number(totals.week) + ' sent' }),
        goal.week ? meter(totals.week / goal.week, 'This week toward the goal', totals.week >= goal.week ? 'good' : '') : el('span', { class: 'cd-ws-sub', text: 'No weekly goal yet' })), facts(run))),
    week(board, how), buttons);
}

// ---------- Reminders, the newest applications and replies ----------
const about = (row, how, more = '') => [how.one ? '' : row.name, more].filter(Boolean).join(' · ');
// A line of a card that opens something: the whole line is the button.
const opens = (title, print, side, onclick, label) => el('li', {}, el('button', { type: 'button', class: 'cb-line', 'aria-label': label, onclick }, el('span', { class: 'cb-line-main' }, el('strong', { text: title }), print ? el('span', { class: 'cd-ws-sub', text: print }) : null), el('span', { class: 'cb-line-side' }, side)));
// One application of the list behind a number for everybody.
export const boardLine = (row, onclick) => opens(row.company, [row.name, row.title].join(' · '), [el('time', { text: dayLabel(row.day) }), stageChip(row)], onclick, row.title + ' at ' + row.company + ', ' + row.name);
const REMIND = { interview: 'Interview', follow: 'Follow up', task: 'Task' };
export function boardReminders({ reminders, remindersTotal, today }, how) {
  const rows = reminders.map((row) => {
    const late = row.day && (row.kind === 'interview' ? false : row.day < today), day = !row.day ? row.kind === 'interview' ? 'No date yet' : 'No due day' : row.day === today ? 'Today' : dayLabel(row.day);
    const time = row.start ? ', ' + clock.format(new Date(row.start)) : '', title = row.kind === 'task' ? row.what : row.what + (row.title ? ', ' + row.title : '');
    return opens(title, about(row, how, REMIND[row.kind]), chip(day + time, late ? 'bad' : row.day === today || row.kind === 'interview' ? 'warn' : 'muted'), () => (row.kind === 'task' ? how.task(row) : how.role(row)), REMIND[row.kind] + ': ' + title + (how.one ? '' : ', ' + row.name) + '. ' + day + time);
  });
  const more = remindersTotal > reminders.length ? note('The first ' + reminders.length + ' of ' + remindersTotal + '.') : null;
  return part('Reminders', shortList(rows, 'No interview, follow-up or task waits.', SOON), more);
}
export function boardNewest({ newest }, how) {
  return part('Latest applications', shortList(newest.map((row) => opens(row.company, about(row, how, row.title), [el('time', { text: shortDay(row.day) }), stageChip(row)], () => how.role(row), row.title + ' at ' + row.company + (how.one ? '' : ', ' + row.name))), 'No application was sent yet.', LINES));
}
const SAID = { received: ['Received', 'muted'], interview: ['Interview', 'good'], refusal: ['Refusal', 'bad'], offer: ['Offer', 'good'], unclear: ['Not clear', 'warn'], assessment: ['Assessment', 'info'], update: ['Update', 'info'] };
export function boardReplies({ replies }, how) {
  return part('Employers’ replies', shortList(replies.map((row) => {
    const who = row.company || 'An employer', print = about(row, how, row.title || row.subject || '');
    return opens(who, print, [el('time', { text: when(row.at).replace(/ \d{4},/, ',') }), chip(...SAID[row.kind])], () => (row.mail ? how.mail(row) : how.role(row)), SAID[row.kind][0] + ' from ' + who + (row.title ? ', ' + row.title : '') + (how.one ? '' : ', ' + row.name) + (row.mail ? '. Open the email' : ''));
  }), 'No message of an employer is here yet.', LINES));
}

// ---------- The graphs ----------
const PARTS = [{ name: 'Sent', tone: 'rest' }, { name: 'Answered', tone: 'main' }];
const graph = (how, options, words) => part('', chart({ parts: PARTS, ...options, empty: 'No application was sent yet.', open: (row, at) => how.list((at ? 'Answered, ' : 'Sent, ') + words(row), at ? 'answered' : 'applied', row.only) }));
export function boardGraphs({ weeks, places, kinds }, how) {
  const id = how.one ? 'one' : 'all', rows = (list, key) => list.map((row) => ({ name: row.name, label: row.name, n: [row.sent, row.answered], only: { [key]: row.id } }));
  return [graph(how, { id: 'board-weeks-' + id, title: 'Applications by week', note: 'the last ' + weeks.length + ' weeks', rows: weeks.map(({ from, to, sent, answered }) => ({ name: 'Week of ' + shortDay(from), label: shortDay(from), n: [sent, answered], only: { from, to } })) }, (row) => 'week of ' + row.label),
    graph(how, { id: 'board-places-' + id, title: 'Where we applied', lying: true, rows: rows(places, 'place') }, (row) => row.name), graph(how, { id: 'board-kinds-' + id, title: 'Kind of job', lying: true, rows: rows(kinds, 'kind') }, (row) => row.name)];
}
