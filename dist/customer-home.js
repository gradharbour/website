// Overview: one monitor, laid out as the dashboard of Operations (staff-board.js), with which it shares the ring and the counting
// (board-parts.js). Week, Month and So far drive four numbers and the chart. "This week" is the goal. "Next for you" lists only what needs the
// customer, each line pointing to the one place that holds it. Then what employers wrote, the newest steps and the services. Everything comes
// from the answers the page has read already (customer-kit.js).
import { byId, dateLabel, viewing } from '/portal-shared.js';
import { clickable, closeSheet, openSheet } from '/dash-detail.js';
import { boardNumbers, ring } from '/board-parts.js';
import { chip, el, go, have, icon, me, moment, plural, problem, saveTips, time, toast, use, weApply, zone } from '/customer-kit.js';
import { ahead, firstReach, jobRow, jobSheet, stepText, stepsOf, toPrepare } from '/customer-job.js';

const DAY = 86400000;
const root = byId('customer-home');
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const irishDay = (value) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
const shortDay = (value) => new Date(value).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', timeZone: 'Europe/Dublin' });
const longDay = (value) => new Date(value).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Dublin' });
// The first moment of the calendar month of this day (YYYY-MM-DD), in Irish time: midnight, which is an hour earlier in summer time.
function monthStart(day) {
  const first = Date.parse(day.slice(0, 7) + '-01T00:00:00Z');
  return first - Number(new Date(first).toLocaleTimeString('en-IE', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Dublin' }).slice(0, 2)) * 3600000;
}
const empty = (strong, text, more) => el('div', { class: 'd-empty' }, el('strong', { text: strong }), text ? el('span', { text }) : null, more);

// The icon and colour of what happened, by the step of a role.
const STEP_ICON = { submitted: ['send', 'info'], reply: ['mail', 'warn'], interview: ['day', 'violet'], offer: ['star', 'good'], rejected: ['no', 'muted'], withdrawn: ['no', 'muted'], declined: ['no', 'muted'], closed: ['no', 'muted'] };

// ---------- What happened, newest first ----------
// Steps of the roles, answers from the team and finished work. A sent application has a day and no time.
function events() {
  const list = [];
  const progress = have('progress');
  for (const item of progress.applications) for (const step of stepsOf(item)) if (step.date && step.stage !== 'shortlisted') {
    list.push({ key: item.id + ' ' + step.stage + ' ' + step.date, date: step.date, icon: STEP_ICON[step.stage], title: stepText(item, step), text: item.role + ' at ' + item.company, mail: Boolean(step.kind),
      open: (from) => jobSheet(item, from) });
  }
  for (const item of progress.deliverables) if (item.updatedAt && item.status !== 'not_started') {
    list.push({ key: item.service + ' ' + item.updatedAt, date: item.updatedAt, icon: ['done', 'good'], title: item.label, text: item.status === 'delivered' ? 'Delivered' : 'In progress', href: '#services' });
  }
  // An answer that came at once, while the customer was writing, is no news.
  for (const item of have('support')?.messages || []) if (item.reply && item.repliedAt !== item.createdAt) {
    list.push({ key: item.id + ' ' + item.repliedAt, date: item.repliedAt, icon: ['talk', 'info'], title: 'Our team answered you', text: item.message.length > 60 ? item.message.slice(0, 57).trimEnd() + '…' : item.message, href: '#support' });
  }
  return list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function eventRow(event, { opener, back } = {}) {
  const inside = [icon(...(event.icon || ['paper', 'info'])),
    el('span', { class: 'cp-row-main' }, el('strong', { text: event.title }), el('span', { text: event.text })), time(event.date), go()];
  return el('li', {}, event.href ? el('a', { class: 'cp-line is-event', href: event.href, onclick: closeSheet }, inside)
    : el('button', { type: 'button', class: 'cp-line is-event', onclick: (click) => event.open({ opener: opener || click.currentTarget, back }) }, inside));
}

// "3 updates since your last visit", on this device. Opening them marks them as seen. An event that has only a day is new on that day until it
// was seen, and the clock behind an event can be ahead of this one: so the keys of today's events are kept too. The team's look counts nothing.
const seenKey = () => 'gh-seen-' + me.user.id;
function seen() {
  try {
    const saved = JSON.parse(localStorage.getItem(seenKey()));
    return typeof saved === 'number' ? { at: saved, keys: [] } : saved;
  } catch { return null; }
}
function markSeen(list) {
  const at = Date.now();
  try { localStorage.setItem(seenKey(), JSON.stringify({ at, keys: list.filter((event) => event.date >= irishDay(at)).map((event) => event.key) })); } catch { /* this browser keeps nothing */ }
}
function news(list) {
  if (viewing) return [];
  const last = seen();
  if (!last) { markSeen(list); return []; }
  return list.filter((event) => !last.keys.includes(event.key) && (event.date.length === 10 ? event.date >= irishDay(last.at) : Date.parse(event.date) > last.at));
}

function greeting(list) {
  const now = new Date();
  const hour = Number(now.toLocaleTimeString('en-IE', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Dublin' }).slice(0, 2));
  const name = (have('details')?.answers.name || (me.user.name === me.user.email ? '' : me.user.name) || '').trim().split(/\s+/)[0];
  const sub = byId('home-sub');
  byId('home-title').textContent = 'Good ' + (hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening') + (name ? ', ' + name : '');
  const fresh = news(list);
  const today = () => sub.replaceChildren(now.toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Dublin' }));
  if (!fresh.length) { today(); return; }
  const words = plural(fresh.length, 'update');
  const opener = byId('home-title');
  const open = () => openSheet({ kicker: 'Since your last visit', title: words, opener,
    body: el('ul', { class: 'cp-lines' }, fresh.slice(0, 30).map((event) => eventRow(event, { opener, back: { label: 'Updates', open } }))) });
  sub.replaceChildren(el('button', { type: 'button', class: 'c-news', onclick: () => { markSeen(list); today(); open(); } },
    el('span', { class: 'c-news-dot', 'aria-hidden': 'true' }), words + ' since your last visit'));
}

// The week in one line, in the bar at the top: what we have in hand now, and what went out and came back since Monday.
function weekLine() {
  const { applications, week, goal } = have('progress');
  const since = Date.parse(week.start);
  const numbers = boardNumbers(applications, since);
  const replies = applications.filter((item) => within(firstReach(item, 'reply'), since, Infinity)).length;
  byId('home-week').textContent = 'This week: ' + numbers.preparing + ' in preparation, ' + numbers.week + ' sent, ' + plural(replies, 'answer') + '.' + (goal ? ' Goal ' + goal + '.' : '');
}

// The card "This week": the ring toward the weekly goal and three facts. The same whatever the numbers above show.
function goalCard() {
  const { applications, week, goal } = have('progress');
  const since = Date.parse(week.start);
  const { week: sent, waiting, preparing } = boardNumbers(applications, since);
  byId('act-goal').replaceChildren(ring(sent, goal, 'sent this week'));
  const fact = (label, value) => el('div', {}, el('dt', { text: label }), el('dd', { text: String(value) }));
  byId('home-facts').replaceChildren(...[goal ? fact('Weekly goal', sent < goal ? goal - sent + ' to go' : 'Reached') : null, fact('In preparation', preparing), fact('Awaiting reply', waiting)].filter(Boolean));
}

// ---------- Next for you ----------
// Only what the customer has to do or to know now, the most important first.
function nextSteps() {
  const { applications, sessions, services, permission } = have('progress');
  const details = have('details');
  const now = Date.now();
  const steps = [];
  const add = (picture, title, text, target, tone) => steps.push({ picture, title, text, target, tone });
  const active = services.filter((item) => item.state === 'active');
  if (details?.goesOn) add('clock', 'Your account will be deleted on ' + dateLabel(details.goesOn), 'Until then you can keep it.', '#your-data', 'is-warn');
  if (details && !details.deletion) {
    const cv = details.items.find((item) => item.key === 'cv');
    const open = details.items.filter((item) => item !== cv && item.required && item.status !== 'done').length;
    if (cv?.status === 'missing') add('paper', 'Upload your CV', 'Our team tailors it for each role.', '#cv', 'is-key');
    if (open && weApply()) add('person', plural(open, 'detail') + ' to add or update', 'We need them for application forms.', '#profile', 'is-key');
    if (cv?.status === 'out-of-date') add('paper', 'Is your CV up to date?', 'It is more than six months old.', '#cv');
    if (active.some((item) => item.service === 'application-support')) {
      if (['paused', 'withdrawn'].includes(details.service.mode)) add('send', 'Applications are ' + (details.service.mode === 'paused' ? 'paused' : 'stopped'), 'Start again when you want us to continue.', '#applying', 'is-warn');
      if (!details.service.mode && details.complete) add('send', 'Start your applications', 'We have everything we need.', '#applying', 'is-key');
    }
  }
  for (const item of applications.filter(ahead)
    .sort((a, b) => Date.parse(a.interview.start) - Date.parse(b.interview.start))) {
    add('day', 'Interview with ' + item.company, moment(item.interview.start, item.interview.timeZone) + ', ' + zone(item.interview.timeZone),
      (event) => jobSheet(item, { opener: event.currentTarget }), 'is-key');
  }
  const booked = sessions.filter((item) => item.status === 'booked' && Date.parse(item.startsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  if (booked) add('talk', '1-on-1 with our team', moment(booked.startsAt) + ', ' + zone(), '#book');
  if (details?.deletion) return steps; // they asked us to delete the account: nothing to prepare, to book or to renew
  // An application reached the interview step in the last three weeks and the interview is not over: a 1-on-1 helps to prepare for it.
  const interviews = applications.filter((item) => toPrepare(item) && firstReach(item, 'interview') > now - 21 * DAY);
  if (!booked && interviews.length) add('talk', interviews.length === 1 ? 'Prepare for ' + interviews[0].company : 'Prepare for ' + plural(interviews.length, 'interview'), 'Book a 1-on-1 with our team.', '#book' + (interviews.length === 1 ? '?job=' + encodeURIComponent(interviews[0].id) : ''));
  if (permission.daysLeft !== null && permission.daysLeft <= 60) {
    add('clock', permission.daysLeft < 0 ? 'Your permission date has passed' : 'Your permission ends in ' + plural(permission.daysLeft, 'day'), 'From the date you gave us.', '#your-right-to-work', 'is-warn');
  }
  for (const item of active) if (item.daysLeft <= 14) {
    add('clock', item.label + (item.daysLeft ? ' ends in ' + plural(item.daysLeft, 'day') : ' ends today'), 'Ask us about renewing.', '#support', 'is-warn');
  }
  return steps;
}

// One question, once, to somebody without a service: may we write to them? Both answers weigh the same. It is no step, so it is not counted, and it goes with the answer.
function tipsQuestion() {
  const { tips, deletion } = have('details') || {};
  if (!tips?.ask || deletion || me.fixed) return null;
  const answer = (text, yes) => el('button', { type: 'button', class: 'button secondary compact', text, 'aria-describedby': 'tips-question', onclick: async ({ currentTarget }) => {
    const both = [...currentTarget.parentElement.children];
    for (const button of both) button.disabled = true;
    try { await saveTips(yes); byId('home-title').focus({ preventScroll: true }); } catch (error) {
      for (const button of both) button.disabled = false;
      toast(error.message, false);
    }
  } });
  return el('li', {}, el('div', { class: 'c-next-item is-ask' }, icon('mail', 'info'),
    el('span', { class: 'c-next-text' }, el('strong', { id: 'tips-question', text: 'Career tips and offers by email?' }), el('span', { text: 'You can stop at any time.' })),
    el('span', { class: 'c-next-answers' }, answer('Yes', true), answer('No, thanks', false))));
}
function nextCard() {
  const steps = nextSteps(), question = tipsQuestion();
  const line = ({ picture, title, text, target, tone }) => {
    const inside = [icon(picture, tone === 'is-warn' ? 'warn' : picture === 'day' ? 'violet' : 'info'), el('span', { class: 'c-next-text' }, el('strong', { text: title }), el('span', { text })), go()];
    const css = ['c-next-item', tone].filter(Boolean).join(' ');
    return el('li', {}, typeof target === 'string' ? el('a', { class: css, href: target }, inside) : el('button', { type: 'button', class: css, onclick: target }, inside));
  };
  return el('section', { class: 'd-card c-next', 'aria-labelledby': 'next-title' },
    el('div', { class: 'd-card-head' }, el('h2', { id: 'next-title', text: 'Next for you' }), steps.length ? el('span', { class: 'c-next-count', text: String(steps.length) }) : null),
    steps.length || question ? el('ul', { class: 'c-next-list' }, steps.map(line), question) : el('p', { class: 'cp-calm', text: 'Nothing needs you right now.' }));
}
// What an employer wrote stands in Inbox replies, so it is not said here again.
function latestCard(events) {
  const list = events.filter((event) => !event.mail);
  return el('section', { class: 'd-card c-latest', 'aria-labelledby': 'latest-title' },
    el('div', { class: 'd-card-head' }, el('h2', { id: 'latest-title', text: 'Latest' })),
    list.length ? el('ul', { class: 'cp-lines' }, list.slice(0, 3).map((event) => eventRow(event))) : el('p', { class: 'cp-calm', text: 'News about your applications appears here.' }));
}

// ---------- Inbox replies ----------
// What employers wrote about an application, the newest first: what it says as a sign, the company, the kind in one word and the subject of the
// email. A receipt that comes by itself is no reply, as in the number "Employer replies". The line opens the role.
const REPLY = { interview: ['Interview', 'done', 'good'], 'interview-rescheduled': ['Interview time changed', 'day', 'violet'], 'interview-cancelled': ['Interview cancelled', 'no', 'bad'],
  offer: ['Offer', 'done', 'good'], rejection: ['Rejection', 'no', 'bad'], rejected: ['Rejection', 'no', 'bad'], assessment: ['Assessment', 'paper', 'warn'] };
const NAMED = { 'Interview time changed': 'interview-rescheduled', 'Interview cancelled': 'interview-cancelled' };
const REPLIES_SHOWN = 4;
function replies() {
  return have('progress').applications.flatMap((item) => stepsOf(item).filter((step) => step.kind && step.kind !== 'received')
    .map((step) => ({ item, step, says: REPLY[NAMED[step.note] || step.kind] || ['Update', 'mail', 'info'] })))
    .sort((a, b) => (a.step.date < b.step.date ? 1 : a.step.date > b.step.date ? -1 : 0));
}
function replyRow({ item, step, says: [word, picture, tone] }, { opener, back } = {}) {
  return el('li', {}, el('button', { type: 'button', class: 'cp-line is-event is-reply', onclick: (event) => jobSheet(item, { opener: opener || event.currentTarget, back }) }, icon(picture, tone),
    el('span', { class: 'cp-row-main' }, el('strong', { text: item.company }), el('span', { text: word + ': ' + (step.subject || item.role) })), time(step.date), go()));
}
function repliesCard() {
  const list = replies();
  const more = el('button', { type: 'button', class: 'cp-link', text: 'Show all ' + list.length, onclick: () => {
    const open = () => openSheet({ kicker: plural(list.length, 'message') + ' from employers', title: 'Inbox replies', opener: more,
      body: el('ul', { class: 'cp-lines' }, list.map((row) => replyRow(row, { opener: more, back: { label: 'Inbox replies', open } }))) });
    open();
  } });
  return el('section', { class: 'd-card c-replies', 'aria-labelledby': 'replies-title' },
    el('div', { class: 'd-card-head' }, el('h2', { id: 'replies-title', text: 'Inbox replies' }), list.length > REPLIES_SHOWN ? more : null),
    list.length ? el('ul', { class: 'cp-lines' }, list.slice(0, REPLIES_SHOWN).map((row) => replyRow(row))) : el('p', { class: 'cp-calm', text: 'Answers from employers appear here.' }));
}

// ---------- The numbers and the chart ----------
// Rolling numbers: each digit is a column of 0 to 9 that slides from the number shown before to the new one (from zero on first paint). The
// number itself is hidden text for screen readers; the columns only draw it.
const shown = {};
function odometer(value, from) {
  const text = String(value);
  const start = String(Math.max(0, from)).padStart(text.length, '0').slice(-text.length);
  return el('span', { class: 'c-odo' }, el('span', { class: 'c-sr', text }), [...text].map((digit, index) =>
    el('span', { class: 'c-odo-col', 'aria-hidden': 'true', 'data-to': digit, style: { '--d': start[index] } }, [...'0123456789'].map((cell) => el('span', { text: cell })))));
}
// The start digits must be on screen before the move, so the roll runs on the next frame.
const roll = (scope) => requestAnimationFrame(() => {
  void scope.offsetWidth;
  for (const column of scope.querySelectorAll('.c-odo-col')) column.style.setProperty('--d', column.dataset.to);
});
const sentAt = (item) => firstReach(item, 'submitted');
const within = (at, from, to) => at !== null && at >= from && at < to;
const CARDS = [
  ['submitted', 'Applications sent', '', 'send', 'info'],
  ['reply', 'Employer replies', 'An interview or an offer also counts as a reply.', 'mail', 'warn'],
  ['interview', 'Interviews', 'An offer also counts, because it comes after an interview.', 'day', 'violet'],
  ['offer', 'Offers', '', 'star', 'good'],
];

// The roles behind a number or a bar. rows: [{ item, at }].
function rolesSheet({ title, kicker, rows, note, opener }) {
  const open = () => openSheet({ kicker: kicker + ' · ' + plural(rows.length, 'application'), title, opener, body: [
    rows.length ? el('ul', { class: 'cp-rows' }, [...rows].sort((a, b) => b.at - a.at).map(({ item }) => jobRow(item, () => jobSheet(item, { opener, back: { label: title, open } })))) : empty('None yet'),
    note ? el('details', { class: 'c-howto' }, el('summary', { text: 'How this is counted' }), el('p', { class: 'd-sheet-note', text: note })) : null,
  ] });
  open();
}

// The chart's bars. Week: Monday to Sunday. Month: the weeks of this calendar month, as the monthly report counts it. So far: weeks, or months
// after 12 weeks.
function bars(range, { now, week, month, first }) {
  const weekOf = (at) => { const day = new Date(Date.UTC(new Date(at).getUTCFullYear(), new Date(at).getUTCMonth(), new Date(at).getUTCDate())); return day - ((day.getUTCDay() + 6) % 7) * DAY; };
  if (range === 'week') return Array.from({ length: 7 }, (_, index) => {
    const from = week + index * DAY;
    return { from, to: from + DAY, label: 'MTWTFSS'[index], name: longDay(from), later: from > now, now: now >= from && now < from + DAY };
  });
  const start = range === 'month' ? month : first;
  // The month begins at midnight in Ireland, which can be the evening before in world time.
  const firstWeek = weekOf(range === 'month' ? start + DAY / 2 : start);
  const weeks = Math.round((week - firstWeek) / (7 * DAY)) + 1;
  if (range === 'all' && weeks > 12) {
    const list = [];
    const begin = new Date(first);
    for (let month = 0; Date.UTC(begin.getUTCFullYear(), begin.getUTCMonth() + month, 1) <= now; month += 1) {
      const [from, to] = [month, month + 1].map((step) => Date.UTC(begin.getUTCFullYear(), begin.getUTCMonth() + step, 1));
      const words = (options) => new Date(from).toLocaleDateString('en-IE', { timeZone: 'UTC', ...options });
      list.push({ from, to, label: words({ month: 'short' }), name: words({ month: 'long', year: 'numeric' }), now: now < to });
    }
    return list;
  }
  return Array.from({ length: Math.max(1, weeks) }, (_, index) => {
    const monday = firstWeek + index * 7 * DAY;
    const from = Math.max(monday, range === 'month' ? start : -Infinity);
    return { from, to: monday + 7 * DAY, label: index === weeks - 1 ? 'Now' : shortDay(from), name: from > monday ? longDay(from) + ' to ' + longDay(monday + 6 * DAY) : 'Week of ' + longDay(monday), now: index === weeks - 1 };
  });
}

const RANGES = [['week', 'Week', 'this week', 'This week'], ['month', 'Month', 'this month', 'This month'], ['all', 'So far', 'so far', 'All time']];
const rangeButtons = byId('home-range');
let range = 'week';
try { if (RANGES.some(([key]) => key === sessionStorage.getItem('gh-range'))) range = sessionStorage.getItem('gh-range'); } catch { /* this browser keeps nothing */ }
for (const [key, label] of RANGES) {
  rangeButtons.append(el('button', { type: 'button', class: 'c-range-btn', 'data-key': key, 'aria-pressed': String(key === range), text: label, onclick: () => {
    range = key;
    try { sessionStorage.setItem('gh-range', key); } catch { /* this browser keeps nothing */ }
    for (const button of rangeButtons.children) button.setAttribute('aria-pressed', String(button.dataset.key === key));
    paintNumbers('switch');
  } }));
}

// how: 'first' when the page opens, 'switch' for another range, 'quiet' when newer numbers arrive.
function paintNumbers(how) {
  const { applications, week } = have('progress');
  const now = Date.now();
  const thisWeek = Date.parse(week.start); // Monday 00:00 Irish time, the same week as the reports
  const month = monthStart(irishDay(now));
  const sent = applications.filter((item) => sentAt(item) !== null);
  const first = sent.length ? Math.min(...sent.map(sentAt)) : now;
  const [, , words, sheetWords] = RANGES.find(([key]) => key === range);
  const from = { week: thisWeek, month, all: -Infinity }[range];
  const reached = (stage) => applications.map((item) => ({ item, at: firstReach(item, stage) })).filter((row) => within(row.at, from, Infinity));
  const sentCount = reached('submitted').length;
  const before = range === 'all' ? null : sent.filter((item) => within(sentAt(item), range === 'week' ? thisWeek - 7 * DAY : monthStart(irishDay(month - DAY)), from)).length;
  const grid = byId('home-stats');
  grid.replaceChildren(...CARDS.map(([stage, title, note, picture, tone]) => {
    const rows = reached(stage);
    const count = rows.length;
    const start = shown[stage] ?? (how === 'first' ? 0 : count);
    shown[stage] = count;
    const sub = stage === 'submitted'
      ? range === 'all' ? (sent.length ? 'since ' + shortDay(first) : 'none yet') : !count && !before ? words : (count > before ? 'up from ' : count < before ? 'down from ' : 'same as ') + before + (range === 'week' ? ' last week' : ' last month')
      : range === 'all' && sentCount && count ? Math.round((count / sentCount) * 100) + '% of applications sent' : words;
    const tile = el('div', { class: 'c-stat', 'data-stage': stage }, icon(picture, tone),
      el('p', { class: 'c-stat-num' }, odometer(count, start)), el('p', { class: 'c-stat-label', text: title }), el('p', { class: 'c-stat-sub', text: sub }));
    return clickable(tile, () => rolesSheet({ title, kicker: sheetWords, rows, opener: tile, note: ['Counted by the first date each application reached this step or a later one.', note].filter(Boolean).join(' ') }),
      title + ' ' + words + ': ' + count + '. Show them');
  }));
  roll(grid);

  const list = bars(range, { now, week: thisWeek, month, first }).map((bar) => ({ ...bar, rows: sent.filter((item) => within(sentAt(item), bar.from, bar.to)).map((item) => ({ item, at: sentAt(item) })) }));
  const most = Math.max(1, ...list.map((bar) => bar.rows.length));
  byId('home-chart').dataset.range = range;
  byId('act-title').textContent = range === 'week' ? 'Sent each day' : list[0].to - list[0].from > 8 * DAY ? 'Sent each month' : 'Sent each week';
  byId('act-dates').textContent = range === 'week' ? shortDay(thisWeek) + ' to ' + shortDay(thisWeek + 6 * DAY) : range === 'month' ? new Date(now).toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'Europe/Dublin' }) : sent.length ? 'Since ' + shortDay(first) : 'All time';
  const body = byId('act-body');
  // An empty range says so instead of drawing a row of empty bars, and one or two weeks are said in words: that is no chart yet.
  const show = (bar, opener) => rolesSheet({ title: 'Applications sent', kicker: bar.name, rows: bar.rows, opener });
  body.replaceChildren(!list.some((bar) => bar.rows.length) ? (sent.length
    ? empty('None sent ' + words, '', el('button', { type: 'button', class: 'cp-link', text: 'Show all so far', onclick: () => { const all = rangeButtons.querySelector('[data-key="all"]'); all.click(); all.focus(); } }))
    : empty('No applications sent yet', 'They appear here as our team sends them.'))
    : list.length < 3 ? el('div', { class: 'd-empty' }, el('p', {}, list.flatMap((bar, index) => [index ? ' · ' : '', bar.name + ': ', bar.rows.length ? el('button', { type: 'button', class: 'c-link-btn', text: plural(bar.rows.length, 'application'), onclick: (event) => show(bar, event.currentTarget) }) : 'none'])))
    : el('ol', { class: 'c-bars' + (list.length > 8 ? ' is-dense' : ''), style: { '--n': list.length }, 'aria-label': 'Applications sent ' + words }, list.map((bar, index) => {
      const count = bar.rows.length;
      const text = bar.name + ': ' + (bar.later ? 'still to come' : plural(count, 'application') + ' sent');
      const inside = [el('span', { class: 'c-bar', 'aria-hidden': 'true' }, count ? el('b', { text: String(count) }) : null),
        el('span', { class: 'c-bar-label', 'aria-hidden': 'true', text: bar.label }), el('span', { class: 'c-sr', text })];
      return el('li', { class: [bar.now && 'is-now', bar.later && 'is-later', count && 'has-n'].filter(Boolean).join(' ') || null, style: { '--h': Math.round((count / most) * 100) + '%', '--i': index } },
        count ? el('button', { type: 'button', class: 'c-bar-btn', 'data-tip': text, onclick: (event) => show(bar, event.currentTarget) }, inside)
          : el('span', { class: 'c-bar-btn', 'data-tip': text }, inside));
    })));
  body.classList.remove('is-swap', 'is-first');
  if (how !== 'quiet') {
    void body.offsetWidth;
    body.classList.add('is-swap');
    if (how === 'first') body.classList.add('is-first');
  }
}

// ---------- Services ----------
const WORK = { not_started: ['Not started', 'muted'], in_progress: ['In progress', 'warn'], delivered: ['Delivered', 'good'] };
const dayText = (value) => new Date(value + 'T12:00:00Z').toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function servicesCard({ services, deliverables }) {
  const active = services.filter((item) => item.state === 'active');
  const past = services.filter((item) => item.state !== 'active');
  const begun = deliverables.filter((item) => item.status !== 'not_started');
  const left = (item) => (item.daysLeft ? plural(item.daysLeft, 'day') + ' left' : 'Ends today');
  // Services that began and end on the same days are one line with one bar: six alike lines say nothing more.
  const groups = [];
  for (const item of active) { const like = groups.find(([one]) => one.purchasedOn === item.purchasedOn && one.expiresOn === item.expiresOn); if (like) like.push(item); else groups.push([item]); }
  const service = (item, others = [item]) => {
    const running = item.state === 'active';
    // The time left as a bar: the share of the days from the start to the end, today included.
    const total = Math.round((Date.parse(item.expiresOn) - Date.parse(item.purchasedOn)) / DAY) + 1;
    return el('li', { class: 'cp-service' }, el('div', { class: 'cp-service-head' }, el('strong', { text: others.length > 1 ? plural(others.length, 'service') : item.label }),
      running ? chip(left(item), item.daysLeft <= 14 ? 'warn' : 'good') : chip(item.state === 'expired' ? 'Expired' : 'Ended')),
    others.length > 1 ? el('ul', { class: 'cp-service-names' }, others.map((one) => el('li', { text: one.label }))) : null,
    el('p', { class: 'cp-small', text: dayText(item.purchasedOn) + ' to ' + dayText(running ? item.expiresOn : item.endedOn) }),
    running ? el('div', { class: 'd-track', 'aria-hidden': 'true' }, el('span', { style: { width: Math.max(2, Math.min(100, Math.round(((item.daysLeft + 1) / total) * 100))) + '%' } })) : null);
  };
  const work = (item) => el('li', { class: 'cp-service' }, el('div', { class: 'cp-service-head' }, el('strong', { text: item.label }), chip(...(WORK[item.status] || WORK.not_started))),
    item.note ? el('p', { text: item.note }) : null,
    Number.isFinite(item.score) ? el('p', { class: 'cp-small', text: 'Profile score out of 100: ' + (Number.isFinite(item.scoreBefore) ? item.scoreBefore + ' before, ' + item.score + ' now' : item.score) }) : null,
    /^https:\/\//.test(item.fileUrl || '') ? el('a', { class: 'd-link', href: item.fileUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open the file' }) : null);
  byId('services-body').replaceChildren(...[
    active.length ? el('ul', { class: 'cp-services' }, groups.map((group) => service(group[0], group)))
      : begun.length ? null // "no active services" would be odd beside work that we do or did
        : el('p', {}, 'You have no active services right now. ', el('a', { href: '/services', text: 'See our services' }), ' or ', el('a', { href: '/book-call', text: 'book a free call' }), '.'),
    deliverables.length ? [el('h3', { class: 'cp-sub', text: 'Work on your documents' }), el('ul', { class: 'cp-services' }, deliverables.map(work))] : null,
    past.length ? el('details', { class: 'c-howto', open: byId('services-body').querySelector('details')?.open }, el('summary', { text: 'Past services (' + past.length + ')' }), el('ul', { class: 'cp-services' }, past.map((item) => service(item)))) : null,
  ].flat().filter(Boolean));
}

// ---------- Painting ----------
let painted = false;
// The parts that also read the details and the messages, which may come later than the roles.
function paintWords() {
  if (!have('progress')) return;
  const list = events();
  greeting(list);
  weekLine();
  goalCard();
  byId('home-next').replaceChildren(nextCard());
  byId('home-replies').replaceChildren(repliesCard());
  byId('home-latest').replaceChildren(latestCard(list));
}
function paint(progress) {
  const how = painted || calm() ? 'quiet' : 'first';
  painted = true;
  root.classList.remove('is-loading', 'has-failed');
  byId('home-problem').replaceChildren();
  paintWords();
  paintNumbers(how);
  servicesCard(progress);
}
use('progress', paint, (error) => {
  root.classList.remove('is-loading');
  root.classList.add('has-failed');
  byId('home-sub').textContent = '';
  byId('home-problem').replaceChildren(problem('progress', error));
});
use('details', paintWords);
use('support', paintWords);
