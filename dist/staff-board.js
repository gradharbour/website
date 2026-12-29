// The dashboard of one customer (Overview of their window) and of all of them (Operations > Customers > Dashboard): one drawing for the answer
// of GET /api/staff/board (server/customer-board.mjs), so the two always look and count alike. Each number opens the list it counts, each line
// its role, email or task. Presentation only.
// how: { one,                        true for one customer, false for everybody: then each line says whose it is
//   list(name, filter, only),        opens the applications behind a number. filter: applied, quiet, interview-now, offer or answered (the names of
//                                    staff-customer-jobs.js). only: { from, to, place, kind }
//   role(row), task(row), mail(row)  open one line }
import { ring } from '/board-parts.js';
import { chart, plotOf } from '/staff-charts.js';
import { icon } from '/staff-icons.js';
import { largeButton } from '/staff-large.js';
import { chip, dayLabel, dublinDay, el } from '/staff-crm-kit.js';
import { act, facts, line, meter, note, part, plural, stageChip, when } from '/staff-customer-kit.js';

const shortDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fullDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('en-IE', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Dublin' });
const number = (value) => value.toLocaleString('en-IE');
const ago = (days) => (days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago');

// ---------- The four numbers ----------
export function boardTiles({ totals }, how) {
  const tile = (label, value, detail, filter, picture) => {
    const kids = [el('span', { class: 'cb-tile-name', text: label }), el('strong', { text: number(value) }), el('span', { class: 'cb-tile-more', text: detail }), icon(...picture)];
    return value ? el('button', { type: 'button', class: 'cb-tile', 'data-tile': filter, 'aria-label': label + ': ' + value + '. ' + detail + '. Open the list', onclick: () => how.list(label, filter) }, kids) : el('div', { class: 'cb-tile', 'data-tile': filter }, kids);
  };
  return el('div', { class: 'cb-tiles', role: 'group', 'aria-label': 'The applications in numbers' },
    tile('Applications sent', totals.sent, number(totals.month) + ' this month', 'applied', ['sent']), tile('Interview stage', totals.interview, totals.interviews === totals.interview ? 'At an interview now' : number(totals.interviews) + ' since the start', 'interview-now', ['calendar', 'warn']),
    tile('Offers', totals.offers, totals.offerFrom ? 'Newest: ' + totals.offerFrom : 'None yet', 'offer', ['star', 'good']), tile('Awaiting reply', totals.waiting, totals.waiting ? 'Oldest sent ' + ago(totals.waitingDays) : 'Nothing waits', 'quiet', ['clock', 'violet']));
}

// ---------- Today ----------
// The last seven days. The line is the goal of a day; a press on a day opens what was sent on it.
function week({ days, goal }, how) {
  const words = 'The last 7 days', line = goal.day ? '. The line is the goal: ' + goal.day + ' a day' : '';
  return el('div', { class: 'cb-week' }, el('p', { class: 'cd-ws-sub', text: words + line }), plotOf({ id: 'board-days-' + (how.one ? 'one' : 'all'), label: words + (goal.day ? ', with a goal of ' + goal.day + ' a day' : ''), parts: [{ name: 'Sent' }], goal: goal.day,
    rows: days.map(({ day, sent }) => ({ name: fullDay(day), label: dayLabel(day).slice(0, 3), n: [sent], from: day, to: day })), open: ({ from, to }) => how.list('Sent on ' + fullDay(from), 'applied', { from, to }) }));
}
// When the tool works again. next: nextRun of a customer; on: a computer with the tool was heard of just now.
export function nextRunText(next, on) {
  if (!next) return 'No time is chosen';
  if (next.state === 'now') return 'Working now';
  if (next.state === 'facts') return 'When the facts are confirmed';
  if (next.state === 'asked') return on ? 'Asked for, it starts in a moment' : 'Asked for, it starts when the computer is on';
  const at = next.at && (dublinDay(new Date(next.at)) === dublinDay() ? 'Today' : dayLabel(dublinDay(new Date(next.at)))) + ', ' + clock.format(new Date(next.at));
  if (next.state === 'later') return at;
  return on ? at || 'Today, before ' + clock.format(new Date(next.until)) : 'When the computer is on again';
}
// run: [label, value] lines about the tool; buttons: what can be done now. Both can come later, so they are drawn where they are given.
export function boardToday(board, how, { run = [], buttons = null } = {}) {
  const { totals, goal } = board;
  return el('section', { class: 'cd-ws-card cb-today', 'aria-label': 'Today' }, el('h3', { text: 'Today' }),
    el('div', { class: 'cb-today-top' }, ring(totals.today, goal.day, 'sent today'),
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
// A card with a list: the first six lines show, the rest comes with scrolling inside the card, and the round button shows all of it large. foot: what stands under the list.
function listCard(title, rows, empty, foot = null) {
  const list = rows.length ? el('ul', { class: 'cd-cv-list' }, rows) : note(empty);
  const card = part('', el('div', { class: 'cb-head' }, el('h3', { text: title }), rows.length ? largeButton(title, () => card) : null),
    rows.length > 6 ? el('div', { class: 'cb-scroll', tabindex: '0', role: 'group', 'aria-label': title + ', ' + rows.length + ' lines' }, list) : list, foot);
  return card;
}
const REMIND = { interview: 'Interview', follow: 'Follow up', task: 'Task' };
export function boardReminders({ reminders, remindersTotal, today }, how) {
  const rows = reminders.map((row) => {
    const late = row.day && (row.kind === 'interview' ? false : row.day < today), day = !row.day ? row.kind === 'interview' ? 'No date yet' : 'No due day' : row.day === today ? 'Today' : dayLabel(row.day);
    const time = row.start ? ', ' + clock.format(new Date(row.start)) : '', title = row.kind === 'task' ? row.what : row.what + (row.title ? ', ' + row.title : '');
    return opens(title, about(row, how, REMIND[row.kind]), chip(day + time, late ? 'bad' : row.day === today || row.kind === 'interview' ? 'warn' : 'muted'), () => (row.kind === 'task' ? how.task(row) : how.role(row)), REMIND[row.kind] + ': ' + title + (how.one ? '' : ', ' + row.name) + '. ' + day + time);
  });
  const more = remindersTotal > reminders.length ? note('The first ' + reminders.length + ' of ' + remindersTotal + '.') : null;
  return listCard('Reminders', rows, 'No interview, follow-up or task waits.', more);
}
export function boardNewest({ newest, totals }, how) {
  return listCard('Latest applications', newest.map((row) => opens(row.company, about(row, how, row.title), [el('time', { text: shortDay(row.day) }), stageChip(row)], () => how.role(row), row.title + ' at ' + row.company + (how.one ? '' : ', ' + row.name))), 'No application was sent yet.',
    totals.sent > newest.length ? act('Open all ' + number(totals.sent), () => how.list('Applications sent', 'applied'), { class: 'button secondary compact cb-foot', 'data-leaves': '' }) : null);
}
const SAID = { received: ['Received', 'muted'], interview: ['Interview', 'good'], refusal: ['Refusal', 'bad'], offer: ['Offer', 'good'], unclear: ['Not clear', 'warn'], assessment: ['Assessment', 'info'], update: ['Update', 'info'] };
export function boardReplies({ replies }, how) {
  return listCard('Employers’ replies', replies.map((row) => {
    const who = row.company || 'An employer', print = about(row, how, row.title || row.subject || '');
    return opens(who, print, [el('time', { text: when(row.at).replace(/ \d{4},/, ',') }), chip(...SAID[row.kind])], () => (row.mail ? how.mail(row) : how.role(row)), SAID[row.kind][0] + ' from ' + who + (row.title ? ', ' + row.title : '') + (how.one ? '' : ', ' + row.name) + (row.mail ? '. Open the email' : ''));
  }), 'No message of an employer is here yet.', how.mailbox ? act('Open mailbox', how.mailbox, { class: 'button secondary compact cb-foot', 'data-leaves': '' }) : null);
}

// ---------- The graphs ----------
const PARTS = [{ name: 'Sent' }, { name: 'Answered' }];
const graph = (how, options, words) => part('', chart({ parts: PARTS, ...options, empty: 'No application was sent yet.', open: (row, at) => how.list([at ? 'Answered' : 'Sent', words(row)].filter(Boolean).join(', '), at ? 'answered' : 'applied', row.only) }));
export function boardGraphs({ weeks, places, kinds }, how) {
  const id = how.one ? 'one' : 'all', days = 'the last ' + weeks.length + ' weeks', rows = (list, key) => list.map((row) => ({ name: row.name, n: [row.sent, row.answered], only: { [key]: row.id } }));
  const lying = (key, title, list) => graph(how, { id: 'board-' + key + 's-' + id, title, lying: true, rows: rows(list, key), all: {} }, (row) => row.name);
  return [graph(how, { id: 'board-weeks-' + id, title: 'Applications by week', note: days, all: { name: days, only: { from: weeks[0].from, to: weeks.at(-1).to } },
    rows: weeks.map(({ from, to, sent, answered }) => ({ name: 'Week of ' + shortDay(from), label: shortDay(from), n: [sent, answered], from, to, only: { from, to } })) }, (row) => row.name.replace('Week', 'week')),
  lying('place', 'Where we applied', places), lying('kind', 'Kind of job', kinds)];
}
