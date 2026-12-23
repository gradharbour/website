// Customer dashboard overview: one monitor. Week / Month / So far buttons drive four numbers and the activity chart;
// "Next for you" lists only what needs the student, each line pointing to the one view that holds it. No list is repeated here.
// Reads only the signed-in customer's own routes. Phone first.
import { api, byId, dateLabel, own } from '/portal-shared.js';
import { bindTips, clickable, openSheet, closeSheet } from '/dash-detail.js';

const ORDER = ['shortlisted', 'approved', 'submitted', 'reply', 'interview', 'offer'];
const STAGE = {
  shortlisted: ['Shortlisted', 'muted'], approved: ['Being prepared', 'info'], submitted: ['Submitted', 'info'], reply: ['Employer replied', 'good'],
  interview: ['Interview', 'warn'], offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'],
  declined: ['Skipped', 'muted'], stopped: ['Stopped by you', 'muted'], closed: ['Closed before we applied', 'muted'],
};
// The status to show: a role the customer stopped is saved as declined, like one the team did not choose, and says so here.
const stageOf = (item, stage = item.stage) => (stage === 'declined' && item.stoppedByCustomer ? 'stopped' : stage);
const SERVICE = { not_started: ['Not started', 'muted'], in_progress: ['In progress', 'warn'], delivered: ['Delivered', 'good'] };
const DAY = 86400000;
const root = byId('customer-home');
let user = null;

const el = (tag, attrs = {}, ...kids) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value; else if (key === 'text') element.textContent = value;
    else if (key === 'style') for (const [name, setting] of Object.entries(value)) element.style.setProperty(name, String(setting));
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value); else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return element;
};
// Plain explanations shown when you hover or focus a status chip.
const STAGE_TIP = {
  shortlisted: 'The team found this role for you and is reviewing it.', approved: 'Our team chose this role and is preparing the application.',
  submitted: 'The team submitted this application to the employer.', reply: 'The employer replied to this application.',
  interview: 'This application reached the interview stage.', offer: 'The employer made an offer.', rejected: 'The employer did not go ahead with this application.',
  withdrawn: 'This application was withdrawn.', declined: 'This role was skipped.', stopped: 'You stopped this role, so we do not apply for it.',
  closed: 'The employer closed this job before we could apply. Nothing is needed from you.',
};
// A CV's score is either its keyword match out of 100 (ATS Hound) or, for CVs from the application engine, the share of
// the advert's listed requirements found in the CV. The label says which, so the two are never read as the same number.
// Customers never see "ATS score": real applicant tracking systems do not score CVs this way (audit item 67).
const scoreOf = (item) => item.atsKind === 'requirements'
  ? { value: item.atsScore + '%', label: 'Requirements found', tip: 'Share of the job advert’s listed requirements found in the CV tailored for this job',
    text: item.atsScore + '% of the advert’s listed requirements found in the tailored CV', tone: item.atsScore >= 75 ? 'good' : item.atsScore >= 60 ? 'warn' : 'bad' }
  : { value: String(item.atsScore), label: 'Keyword match', tip: 'How many of the job advert’s keywords the CV tailored for this job uses, out of 100. A guide, not a prediction.',
    text: 'Keyword match ' + item.atsScore + ' out of 100 for the tailored CV', tone: item.atsScore >= 75 ? 'good' : item.atsScore >= 60 ? 'warn' : 'bad' };
const SERVICE_TIP = { not_started: 'Work on this has not started yet.', in_progress: 'The team is working on this now.', delivered: 'Finished and delivered to you.' };
const chip = (key, map = STAGE) => {
  const [label, tone] = map[key] || [key, 'muted'];
  const tip = (map === STAGE ? STAGE_TIP : map === SERVICE ? SERVICE_TIP : null)?.[key];
  return el('span', { class: 'd-chip', 'data-tone': tone, 'data-tip': tip || null, text: label });
};
// Chips that explain themselves get keyboard focus too, unless they sit inside something that is already clickable.
const focusChips = (scope) => { for (const node of scope.querySelectorAll('.d-chip[data-tip]')) if (!node.closest('.d-hit,button,a,summary')) node.tabIndex = 0; };
const plural = (count, word, many = word + 's') => count + ' ' + (count === 1 ? word : many);
const card = (title, id, ...body) => el('section', { class: 'd-card d-fade', 'aria-labelledby': id }, ...(title ? [title] : []), ...body);
const head = (id, text, extra) => el('div', { class: 'd-card-head' }, el('h2', { id, text }), extra || null);
const empty = (strong, text, action) => el('div', { class: 'd-empty' }, el('strong', { text: strong }), text ? el('span', { text }) : null, action || null);
const time = (value) => el('time', { datetime: value, text: dateLabel(value) });
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Rolling numbers: each digit is a column of 0 to 9 that slides from the number shown before to the new one
// (from zero on first paint). The real number is hidden text for screen readers; the columns only draw it.
const shown = {};
function odometer(value, from) {
  const text = String(value);
  const start = String(Math.max(0, from)).padStart(text.length, '0').slice(-text.length);
  return el('span', { class: 'c-odo' }, el('span', { class: 'c-sr', text }),
    [...text].map((digit, index) => el('span', { class: 'c-odo-col', 'aria-hidden': 'true', 'data-to': digit, style: { '--d': start[index] } },
      [...'0123456789'].map((cell) => el('span', { text: cell })))));
}
// The start digits must be on screen before the move, so the roll runs on the next frame.
const roll = (scope) => requestAnimationFrame(() => {
  void scope.offsetWidth;
  for (const column of scope.querySelectorAll('.c-odo-col')) column.style.setProperty('--d', column.dataset.to);
});
// The earliest date an application reached a stage or any later one (an interview counts as an employer reply).
const firstReach = (item, stage) => {
  const index = ORDER.indexOf(stage);
  const dates = item.timeline.filter((step) => ORDER.indexOf(step.stage) >= index && step.date).map((step) => Date.parse(step.date)).filter(Number.isFinite);
  return dates.length ? Math.min(...dates) : null;
};

function weekStart(date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  return new Date(day - ((day.getUTCDay() + 6) % 7) * DAY);
}

function skeleton() {
  root.setAttribute('aria-busy', 'true');
  root.replaceChildren(el('div', { class: 'd-head' }, el('span', { class: 'd-skel is-big' }), el('span', { class: 'd-skel' })),
    el('div', { class: 'd-kpis' }, ...[1, 2, 3, 4, 5].map(() => el('div', { class: 'd-kpi' }, el('span', { class: 'd-skel' }), el('span', { class: 'd-skel is-big' })))),
    el('div', { class: 'd-card' }, el('span', { class: 'd-skel is-block' })));
}

function failed(message) {
  root.removeAttribute('aria-busy');
  const retry = el('button', { class: 'button secondary', type: 'button', text: 'Try again' });
  retry.addEventListener('click', load);
  root.replaceChildren(el('div', { class: 'd-error', role: 'alert' }, el('span', { text: message || 'We could not load your dashboard.' }), retry));
}

async function allApplications() {
  const rows = [];
  let query = '';
  for (let page = 0; page < 5; page++) {
    const result = await api('/api/applications' + query);
    rows.push(...result.applications);
    if (!result.next) break;
    query = '?' + new URLSearchParams(result.next);
  }
  return rows;
}

async function load({ quiet = false } = {}) {
  if (!quiet) skeleton();
  try {
    const [progress, matches, applications, profile, cv, known, messages] = await Promise.all([
      api('/api/progress'), api('/api/matches'), allApplications(),
      api('/api/profile').then((result) => result.profile || null).catch(() => undefined),
      api('/api/cv').then((result) => result.cv || null).catch(() => undefined),
      // Answers given in any form (Profile, My services, the application form), so the next step never asks for them again.
      api('/api/me/details-checklist').then((result) => result.answers || {}).catch(() => undefined),
      // Help messages, so a new answer from the team shows here; without them the page still loads.
      api('/api/support').then((result) => result.messages || []).catch(() => []), goalReady(),
    ]);
    render({ progress, matches: matches.matches, applications, profile, cv, known, messages, animate: !quiet });
  } catch (error) {
    if (!quiet) failed(error.message);
  }
}

// "What changed since your last visit": compared with the time you last marked updates as seen on this device.
const seenKey = () => 'gh-seen-' + (user?.id || 'me');
function changesSince(apps, pending, deliverables, messages) {
  const since = Number(localStorage.getItem(seenKey()) || 0);
  if (!since) { localStorage.setItem(seenKey(), String(Date.now())); return { since: 0, items: [] }; }
  const items = [];
  for (const item of apps) for (const step of item.timeline) {
    const at = Date.parse(step.date);
    if (at > since && step.stage !== 'shortlisted') items.push({ at, text: item.role + ' at ' + item.company + ': ' + (STAGE[stageOf(item, step.stage)]?.[0] || step.stage).toLowerCase(), tone: step.stage });
  }
  for (const match of pending) if (Date.parse(match.createdAt) > since) items.push({ at: Date.parse(match.createdAt), text: 'New role found: ' + match.role + ' at ' + match.company, tone: 'shortlisted' });
  for (const item of deliverables) if (item.updatedAt && Date.parse(item.updatedAt) > since) items.push({ at: Date.parse(item.updatedAt), text: item.label + ': ' + (SERVICE[item.status]?.[0] || item.status).toLowerCase(), tone: item.status === 'delivered' ? 'offer' : 'submitted' });
  // The team answers help messages on the page only, so a new answer is an update (QA 23 Dec 2026, I9). An answer given at
  // once, while the customer was writing, is not news.
  for (const message of messages) if (message.reply && message.repliedAt !== message.createdAt && Date.parse(message.repliedAt) > since) {
    items.push({ at: Date.parse(message.repliedAt), text: 'The team answered your message “' + (message.message.length > 60 ? message.message.slice(0, 57).trimEnd() + '…' : message.message) + '”', tone: 'reply', href: '#support' });
  }
  return { since, items: items.sort((a, b) => b.at - a.at) };
}

// Pull down at the top of the page on a phone to refresh.
function pullToRefresh() {
  let startY = null, pulled = 0;
  const hint = el('div', { class: 'c-pull', 'aria-hidden': 'true', text: 'Pull to refresh' });
  document.body.append(hint);
  addEventListener('touchstart', (event) => { startY = scrollY <= 0 && !event.target.closest('input,textarea,select') ? event.touches[0].clientY : null; pulled = 0; }, { passive: true });
  addEventListener('touchmove', (event) => {
    if (startY == null) return;
    pulled = Math.max(0, event.touches[0].clientY - startY);
    hint.classList.toggle('is-visible', pulled > 20);
    hint.textContent = pulled > 80 ? 'Release to refresh' : 'Pull to refresh';
    hint.style.setProperty('--pull', Math.min(pulled, 90) + 'px');
  }, { passive: true });
  addEventListener('touchend', () => {
    if (startY != null && pulled > 80 && !byId('workspace')?.hidden) {
      hint.textContent = 'Refreshing…';
      byId('refresh-dashboard')?.click();
      load({ quiet: true }).finally(() => hint.classList.remove('is-visible'));
    } else hint.classList.remove('is-visible');
    startY = null;
  });
}

function render({ progress, matches, applications, profile, cv, known, messages = [], animate = true }) {
  const now = new Date();
  const apps = progress.applications;
  const byMatch = new Map(applications.map((row) => [row.matchId, row]));
  detail = { byMatch, profile, apps };
  const pending = matches.filter((match) => match.decision === 'pending' && !match.withdrawnAt && !match.closedAt);
  // Monday 00:00 Irish time from the server: the same week as the report page and the weekly email.
  const thisWeek = Number.isFinite(Date.parse(progress.week?.start)) ? Date.parse(progress.week.start) : weekStart(now).valueOf();
  const accountName = user?.name && user.name !== user.email ? user.name : '';
  const firstName = ((profile && profile.name) || accountName).trim().split(/\s+/)[0];

  // 1. Greeting with a mood emoji earned from the data, and one line: updates since your last visit (opens them) or today's date.
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const changes = changesSince(apps, pending, progress.deliverables, messages);
  const sub = el('p', { class: 'c-greet-sub' });
  const paintSub = () => sub.replaceChildren(changes.items.length
    ? el('button', { type: 'button', class: 'c-news', onclick: () => openChanges(changes, () => { changes.items = []; paintSub(); }) },
      el('span', { class: 'c-news-dot', 'aria-hidden': 'true' }), plural(changes.items.length, 'update') + ' since your last visit')
    : document.createTextNode(now.toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Dublin' })));
  paintSub();
  const view = monitor(apps, now, thisWeek, animate);
  const header = el('header', { class: 'd-head c-greet' },
    el('div', { class: 'c-greet-text' },
      el('h2', { class: 'c-title', id: 'portal-home-title', tabindex: '-1' }, greeting + (firstName ? ', ' + firstName : '')),
      sub),
    view.toggle);

  // 2. Numbers and the chart follow the range buttons. 3. Next for you: only what needs you, each a link to the one view that holds it.
  root.removeAttribute('aria-busy');
  root.replaceChildren(header, view.stats, el('div', { class: 'c-row' }, nextCard({ pending, profile, cv, progress, now, known }), view.chart), view.distribution);
  focusChips(root);
  if (animate && !calm()) {
    [...root.children].forEach((child, index) => child.style.setProperty('--i', String(index)));
    root.classList.remove('c-stagger');
    void root.offsetWidth;
    root.classList.add('c-stagger');
  }
}

// ---------- Detail sheets ----------
let detail = null;
function openTracker(status) {
  closeSheet();
  location.hash = '#applications';
  const form = byId('tracker-filters');
  if (!form) return;
  form.elements.q.value = '';
  form.elements.status.value = status || '';
  form.requestSubmit();
}
// A list of applications behind a number. Key facts first; each row opens that application.
function stageSheet(title, kicker, rows, note, trackerStatus) {
  const list = rows.sort((a, b) => (b.at || 0) - (a.at || 0));
  const body = openSheet({ kicker: kicker + ' · ' + plural(list.length, 'application'), title, body: [
    list.length ? el('ul', { class: 'd-rows' }, list.map(({ item, at, extra }) => clickable(el('li', {},
      el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: item.role }), el('p', {}, item.company + ' · ', extra ? extra + ' · ' : '', at ? time(new Date(at).toISOString()) : '')), chip(stageOf(item)))),
    () => appSheet(item), 'Open ' + item.role + ' at ' + item.company))) : empty('None yet'),
    note ? el('details', { class: 'c-howto' }, el('summary', { text: 'How this is counted' }), el('p', { class: 'd-sheet-note', text: note })) : null,
    el('div', { class: 'd-actions' }, el('button', { class: 'button secondary compact', type: 'button', text: 'Open in tracker', onclick: () => openTracker(trackerStatus) })),
  ] });
  focusChips(body);
}
// One application: status and date first, then the links, the timeline, and why this job (collapsed).
function appSheet(item) {
  const record = detail?.byMatch.get(item.id);
  const last = item.timeline.at(-1);
  const close = () => closeSheet();
  const why = whyTable(item, detail?.profile);
  const body = openSheet({ kicker: item.company + (item.location ? ' · ' + item.location : ''), title: item.role, body: [
    el('div', { class: 'c-sheet-facts' }, chip(stageOf(item)), last ? el('span', { class: 'd-sub' }, 'Updated ', time(last.date)) : null,
      Number.isFinite(item.atsScore) ? el('span', { class: 'd-score', tabindex: '0', 'data-tip': scoreOf(item).tip }, el('span', { text: scoreOf(item).value }), el('small', { text: scoreOf(item).label })) : null),
    el('div', { class: 'd-actions' },
      record?.cvVersionId ? el('a', { class: 'button secondary compact', href: own('/api/cv/' + encodeURIComponent(record.cvVersionId)), text: 'Tailored CV' }) : null,
      /^https:\/\//.test(record?.url || '') ? el('a', { class: 'd-link', href: record.url, target: '_blank', rel: 'noopener noreferrer', text: 'Job advert' }) : null,
      item.stage === 'closed' ? null : item.stage === 'shortlisted' ? el('a', { class: 'd-link', href: '#matches', text: 'See role', onclick: close })
        : el('a', { class: 'd-link', href: '#applications', text: 'Open tracker', onclick: close })),
    el('section', {}, el('h3', { text: 'Timeline' }), el('ol', { class: 'd-timeline', 'aria-label': 'Timeline for ' + item.role }, item.timeline.map((step) => el('li', {}, el('span', { text: STAGE[stageOf(item, step.stage)]?.[0] || step.stage }), time(step.date))))),
    why ? el('details', { class: 'c-howto' }, el('summary', { text: 'Why this job' }), why) : null,
  ] });
  focusChips(body);
}

// ---------- Monitor: one range (Week, Month, So far) drives the four numbers and the chart ----------
// The arrow icon is built as SVG elements: the page never turns text into HTML (Trusted Types, see server/security.mjs).
function arrowIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M8 16 16 8M9 8h7v7');
  svg.append(path);
  return svg;
}
const sentAt = (item) => firstReach(item, 'submitted');
const shortDay = (value) => new Date(value).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDay = (value) => new Date(value).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const inWindow = (at, from, to) => at != null && at >= from && at < to;

// The greeting emoji, earned from the data: an offer in 30 days, the weekly goal reached, more sent than last week, or a smile.


let goalCache = null;
const goalReady = () => goalCache ? Promise.resolve(goalCache) : api('/api/search-preferences').then(({ preferences }) => (goalCache = preferences || {})).catch(() => ({}));

function monitor(apps, now, thisWeek, animate) {
  const t = now.valueOf();
  const sent = apps.filter((item) => sentAt(item) != null);
  const first = sent.length ? Math.min(...sent.map(sentAt)) : t;
  const RANGES = {
    week: { label: 'Week', from: thisWeek, words: 'this week', sheet: 'This week' },
    month: { label: 'Month', from: t - 30 * DAY, words: 'in the last 30 days', sheet: 'Last 30 days' },
    all: { label: 'So far', from: -Infinity, words: 'so far', sheet: 'All time' },
  };
  const CARDS = [
    ['submitted', 'Applications sent', ''],
    ['reply', 'Employer replies', 'An interview or an offer also counts as a reply.'],
    ['interview', 'Interviews', 'An offer also counts, because it comes after an interview.'],
    ['offer', 'Offers', ''],
  ];
  let active = sessionStorage.getItem('gh-range');
  if (!RANGES[active]) active = 'week';
  const buttons = Object.entries(RANGES).map(([key, range]) => el('button', { type: 'button', class: 'c-range-btn', 'data-key': key, 'aria-pressed': 'false', text: range.label, onclick: () => select(key) }));
  const toggle = el('div', { class: 'c-range', role: 'group', 'aria-label': 'Show numbers for' }, buttons);
  const grid = el('div', { class: 'c-stats-grid', id: 'range-stats', 'aria-live': 'polite' });
  const stats = el('section', { class: 'c-stats', 'aria-label': 'Your numbers' }, grid);
  const chartSub = el('span', { class: 'd-sub' });
  const chartBody = el('div', { class: 'c-act-body' });
  const goalSlot = el('div', { class: 'c-act-goal' });
  const chart = el('section', { class: 'd-card c-act', 'aria-labelledby': 'act-title' },
    el('div', { class: 'd-card-head' }, el('h2', { id: 'act-title' }), chartSub), chartBody, goalSlot);
  const chartTitle = chart.querySelector('#act-title');
  const statusList = el('div', { class: 'harbour-status-list' });
  const distribution = el('section', { class: 'd-card', 'aria-labelledby': 'harbour-status-title' },
    el('div', { class: 'd-card-head' }, el('h2', { id: 'harbour-status-title', text: 'Current application status' })), statusList);

  function paintDistribution(key) {
    const rows = sent.filter((item) => inWindow(sentAt(item), RANGES[key].from, t + 1));
    if (!rows.length) {
      statusList.replaceChildren(empty('No submitted applications in this range'));
      return;
    }
    const counts = new Map();
    for (const item of rows) counts.set(item.stage, (counts.get(item.stage) || 0) + 1);
    const list = [...counts].sort((a, b) => b[1] - a[1]);
    const conversion = rows.filter((item) => firstReach(item, 'interview') !== null).length;
    statusList.replaceChildren(
      el('p', { class: 'd-sub', text: conversion + ' of ' + rows.length + ' submitted applications reached interview or offer' }),
      el('ul', {}, list.map(([stage, count]) => {
        const label = STAGE[stage]?.[0] || stage;
        return el('li', {}, el('span', { text: label }), el('meter', { min: '0', max: String(rows.length),
          value: String(count), 'aria-label': label }), el('b', { text: String(count) }));
      })));
  }

  // Buckets for the chart. Week: Monday to Sunday. Month: the weeks in the last 30 days. So far: weeks, or months after 12 weeks.
  function buckets(key) {
    if (key === 'week') return Array.from({ length: 7 }, (_, index) => {
      const from = thisWeek + index * DAY;
      return { from, to: from + DAY, label: 'MTWTFSS'[index], name: longDay(from), later: from > t, now: t >= from && t < from + DAY };
    });
    const start = key === 'month' ? t - 30 * DAY : first;
    const firstWeek = weekStart(new Date(start)).valueOf();
    const weeks = Math.round((thisWeek - firstWeek) / (7 * DAY)) + 1;
    if (key === 'all' && weeks > 12) {
      const a = new Date(first), list = [];
      for (let y = a.getUTCFullYear(), m = a.getUTCMonth(); Date.UTC(y, m, 1) <= t; m++) {
        const from = Date.UTC(y, m, 1), to = Date.UTC(y, m + 1, 1);
        list.push({ from, to, label: new Date(from).toLocaleDateString('en-IE', { month: 'short', timeZone: 'UTC' }), name: new Date(from).toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' }), now: t >= from && t < to });
      }
      return list;
    }
    return Array.from({ length: Math.max(1, weeks) }, (_, index) => {
      const week = firstWeek + index * 7 * DAY;
      const from = Math.max(week, key === 'month' ? start : -Infinity);
      return { from, to: week + 7 * DAY, label: index === weeks - 1 ? 'Now' : shortDay(from), name: from > week ? longDay(from) + ' to ' + longDay(week + 6 * DAY) : 'Week of ' + longDay(week), now: index === weeks - 1 };
    });
  }

  function paintStats(key) {
    const range = RANGES[key];
    const rowsFor = (stage) => apps.map((item) => ({ item, at: firstReach(item, stage) })).filter((row) => inWindow(row.at, range.from, Infinity));
    const sentCount = rowsFor('submitted').length;
    const before = key === 'all' ? null : apps.filter((item) => inWindow(sentAt(item), key === 'week' ? thisWeek - 7 * DAY : t - 60 * DAY, range.from)).length;
    grid.replaceChildren(...CARDS.map(([stage, title, note]) => {
      const rows = rowsFor(stage);
      const count = rows.length;
      const from = shown[stage] ?? (animate ? 0 : count);
      shown[stage] = count;
      const hot = stage === 'submitted' && before != null && count > before && count > 0;
      const sub = stage === 'submitted'
        ? (key === 'all' ? (sent.length ? 'since ' + shortDay(first) : 'none yet') : before == null ? range.words : (hot ? 'up from ' : count < before ? 'down from ' : 'same as ') + before + (key === 'week' ? ' last week' : ' the 30 days before'))
        : key === 'all' && sentCount && count ? Math.round((count / sentCount) * 100) + '% of applications sent' : range.words;
      const arrow = el('span', { class: 'c-stat-go', 'aria-hidden': 'true' }, arrowIcon());
      const tile = el('div', { class: 'c-stat' + (stage === 'submitted' ? ' is-lead' : ''), 'data-stage': stage, 'data-tip': title + ' ' + range.words + ': ' + count + '. Click to see them.' },
        el('div', { class: 'c-stat-top' }, el('span', { class: 'c-stat-label', text: title }), arrow),
        el('p', { class: 'c-stat-num' }, odometer(count, from)),
        el('p', { class: 'c-stat-sub', text: sub }));
      return clickable(tile, () => stageSheet(title, range.sheet, rows, ['Counted by the first date each application reached this step or a later one.', note].filter(Boolean).join(' '), ['interview', 'offer'].includes(stage) ? stage : ''),
        title + ' ' + range.words + ': ' + count + '. Show them');
    }));
  }

  function paintChart(key) {
    const list = buckets(key).map((bucket) => ({ ...bucket, rows: sent.filter((item) => inWindow(sentAt(item), bucket.from, bucket.to)) }));
    const max = Math.max(1, ...list.map((bucket) => bucket.rows.length));
    chartSub.textContent = key === 'week' ? shortDay(thisWeek) + ' to ' + shortDay(thisWeek + 6 * DAY) : key === 'month' ? 'Last 30 days' : sent.length ? 'Since ' + shortDay(first) : 'All time';
    chart.dataset.range = key;
    chartTitle.textContent = key === 'week' ? 'Sent each day' : list.length && list[0].to - list[0].from > 8 * DAY ? 'Sent each month' : 'Sent each week';
    // An empty range says so instead of drawing a row of empty bars.
    const none = !list.some((bucket) => bucket.rows.length);
    chartBody.replaceChildren(none ? empty(sent.length ? 'None sent ' + RANGES[key].words : 'No applications sent yet', 'They appear here as the team submits them.') :
      el('ol', { class: 'c-bars' + (list.length > 8 ? ' is-dense' : ''), style: { '--n': list.length }, 'aria-label': 'Applications sent ' + RANGES[key].words },
        list.map((bucket, index) => {
          const count = bucket.rows.length;
          const text = bucket.name + ': ' + (bucket.later ? 'still to come' : plural(count, 'application') + ' sent');
          const parts = [
            el('span', { class: 'c-bar', 'aria-hidden': 'true' }, count ? el('b', { text: String(count) }) : null),
            el('span', { class: 'c-bar-label', 'aria-hidden': 'true', text: bucket.label }),
            el('span', { class: 'c-sr', text: text }),
          ];
          const cell = count ? el('button', { type: 'button', class: 'c-bar-btn', 'data-tip': text + '. Click to see them.', onclick: () => stageSheet('Applications sent', bucket.name, bucket.rows.map((item) => ({ item, at: sentAt(item) })), '', '') }, parts)
            : el('span', { class: 'c-bar-btn', 'data-tip': text }, parts);
          return el('li', { class: [bucket.now ? 'is-now' : '', bucket.later ? 'is-later' : '', count ? 'has-n' : ''].filter(Boolean).join(' ') || null, style: { '--h': Math.round((count / max) * 100) + '%', '--i': index } }, cell);
        })));
    goalSlot.replaceChildren();
    if (key !== 'week') return;
    goalReady().then((preferences) => {
      const goal = preferences.weeklyGoal;
      if (!goal || chart.dataset.range !== 'week') return;
      const done = list.reduce((sum, bucket) => sum + bucket.rows.length, 0);
      const share = Math.min(100, Math.round((done / goal) * 100));
      const left = Math.max(0, goal - done);
      goalSlot.replaceChildren(el('div', { class: 'd-goal' },
        el('div', { class: 'd-goal-row' }, el('span', {}, el('span', { class: 'c-emoji', 'aria-hidden': 'true', text: left ? '🎯 ' : '😎 ' }), 'Weekly goal'), el('span', { text: done + ' of ' + goal + (left ? ' · ' + left + ' to go' : ' · reached') })),
        el('div', { class: 'd-track', role: 'progressbar', 'aria-label': 'Weekly goal', 'aria-valuemin': '0', 'aria-valuemax': String(goal), 'aria-valuenow': String(Math.min(done, goal)) }, el('span', { style: { width: share + '%' } }))));
    });
  }

  // The cards stay put and their numbers roll. Bars rise quickly on a switch and in turn on first paint; a quiet refresh does not move them.
  function select(key, mode = 'switch') {
    active = key;
    sessionStorage.setItem('gh-range', key);
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.key === key));
    paintStats(key);
    paintChart(key);
    paintDistribution(key);
    chartBody.classList.remove('is-swap', 'is-first');
    if (mode !== 'quiet') {
      void chartBody.offsetWidth;
      chartBody.classList.add('is-swap');
      if (mode === 'first') chartBody.classList.add('is-first');
    }
    roll(grid);
  }
  select(active, animate ? 'first' : 'quiet');
  return { toggle, stats, chart, distribution };
}

// Next for you: only what needs the student now. Each line points to the one view that holds it. Empty means all caught up.
function nextCard({ pending, profile, cv, progress, now, known }) {
  const items = [];
  if (cv === null) items.push(['Upload your CV', 'The team tailors it for each role we apply to.', '#cv', 'is-key']);
  if (profile !== undefined && !((profile?.targetRoles || known?.roles?.length) && (profile?.skills || known?.skills?.length))) items.push(['Finish your profile', 'Target roles and skills guide the roles we find.', '#profile', '']);
  const booked = progress.sessions.filter((session) => session.status === 'booked' && Date.parse(session.startsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  if (booked) items.push(['1-on-1 on ' + when(booked.startsAt), 'Irish time', '#services', '']);
  // An application reached interview in the last 3 weeks and no 1-on-1 is booked: offer one to prepare.
  const interviews = progress.applications.filter((item) => item.stage === 'interview' && firstReach(item, 'interview') > now - 21 * DAY);
  if (!booked && interviews.length) items.push([interviews.length === 1 ? 'Prepare for ' + interviews[0].company : 'Prepare for ' + plural(interviews.length, 'interview'), 'Book a 1-on-1 with the team.', '#services', 'is-key']);
  const days = progress.permission?.daysLeft;
  if (days != null && days <= 60) items.push([days >= 0 ? 'Permission ends in ' + plural(days, 'day') : 'Permission end date passed', 'Based on the date you gave us.', '#services', 'is-warn']);
  return el('section', { class: 'd-card c-next', 'aria-labelledby': 'next-title' },
    el('div', { class: 'd-card-head' }, el('h2', { id: 'next-title', text: 'Next for you' }), items.length ? el('span', { class: 'c-next-count', text: String(items.length) }) : null),
    items.length ? el('ul', { class: 'c-next-list' }, items.map(([title, text, href, tone]) => el('li', {},
      el('a', { class: ['c-next-item', tone].filter(Boolean).join(' '), href },
        el('span', { class: 'c-next-text' }, el('strong', { text: title }), el('span', { text })),
        el('span', { class: 'c-next-go', 'aria-hidden': 'true', text: '›' })))))
      : el('div', { class: 'c-next-clear' }, el('strong', { text: 'All caught up' }), el('span', { text: 'New roles our team finds show up here first.' })),
    el('p', { class: 'c-next-foot' }, el('a', { class: 'd-link', href: own('/api/report/weekly'), target: '_blank', rel: 'noopener', text: 'This week’s summary ↗' })));
}

// Updates since your last visit, in a sheet. "Mark as seen" resets the count on this device.
function openChanges(changes, seen) {
  openSheet({ kicker: 'Since your last visit', title: plural(changes.items.length, 'update'), body: [
    el('ul', { class: 'd-feed' }, changes.items.slice(0, 20).map((item) => el('li', {},
      el('span', { class: 'd-dot', 'data-tone': STAGE[item.tone]?.[1] || 'info', 'aria-hidden': 'true' }),
      el('span', {}, item.text, item.href ? [' ', el('a', { class: 'd-link', href: item.href, text: 'Read the answer', onclick: () => closeSheet() })] : null),
      el('time', { datetime: new Date(item.at).toISOString(), text: dateLabel(new Date(item.at)) })))),
    el('div', { class: 'd-actions' }, el('button', { class: 'button primary compact', type: 'button', text: 'Mark as seen', onclick: () => {
      localStorage.setItem(seenKey(), String(Date.now()));
      closeSheet();
      seen();
    } })),
  ] });
}

// "Why this job": a plain match table from what you told us and the tailored CV check. Nothing is guessed.
const words = (text) => (text || '').toLowerCase().split(/[^a-z0-9+#]+/).filter((word) => word.length > 2 && !['and', 'the', 'for', 'with', 'junior', 'graduate', 'senior'].includes(word));
function whyTable(item, profile) {
  const rows = [];
  const targets = (profile?.targetRoles || '').split(/[,;\n]/).map((role) => role.trim()).filter(Boolean);
  if (targets.length) {
    const roleWords = new Set(words(item.role));
    const hit = targets.find((target) => words(target).some((word) => roleWords.has(word)));
    rows.push(['Role', hit ? 'Matches your target “' + hit + '”' : 'Outside your listed targets', hit ? 'good' : 'muted']);
  }
  if (profile?.location && item.location) {
    const near = words(item.location).some((word) => words(profile.location).includes(word)) || /remote|hybrid/i.test(item.location);
    rows.push(['Location', item.location + (near ? ' · fits ' + profile.location : ' · not ' + profile.location), near ? 'good' : 'warn']);
  }
  if (Number.isFinite(item.atsScore)) rows.push([scoreOf(item).label, scoreOf(item).text, scoreOf(item).tone]);
  if (item.atsMissing?.length) rows.push(['Gaps', 'Not found in the CV: ' + item.atsMissing.join(', '), 'warn']);
  else if (Number.isFinite(item.atsScore)) rows.push(['Gaps', 'No missing keywords found', 'good']);
  if (!rows.length) return null;
  const label = { good: 'Fits', warn: 'Check', bad: 'Gap', muted: 'Info' };
  return el('table', { class: 'c-why' }, el('caption', { class: 'c-sr', text: 'Why this job' }),
    el('tbody', {}, rows.map(([name, text, tone]) => el('tr', {}, el('th', { scope: 'row', text: name }), el('td', { text }),
      el('td', {}, el('span', { class: 'd-chip', 'data-tone': tone, text: label[tone] }))))));
}

const when = (value) => new Date(value).toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });

async function start() {
  if (!root) return;
  try { user = (await api('/api/session')).user; } catch {
    // The dashboard shows the error and a "Try again" button (portal.js); the home view starts again with it.
    byId('retry-session')?.addEventListener('click', () => start(), { once: true });
    return;
  }
  if (!user) return;
  shell();
  bindTips();
  if (matchMedia('(pointer: coarse)').matches) pullToRefresh();
  // Shortlist decisions, CV uploads, profile saves and bookings elsewhere keep these numbers current.
  document.addEventListener('gh:changed', (event) => {
    if (event.detail?.preferences) goalCache = event.detail.preferences;
    load({ quiet: true });
  });
  load();
}

// Top bar and rail: shown once signed in, initials in the avatar, the refresh button, the active tab kept in view.
function shell() {
  document.body.classList.add('c-in');
  const name = byId('account-name'), initials = byId('account-initials');
  const paint = () => {
    const text = (name?.textContent || '').trim();
    const source = text && text !== 'Your account' && !text.includes('@') ? text : (user?.email || '');
    const parts = source.split(/[\s@._-]+/).filter(Boolean);
    if (initials) initials.textContent = ((parts[0]?.[0] || '') + (text && text !== 'Your account' && parts.length > 1 ? parts.at(-1)[0] : '')).toUpperCase();
  };
  if (name) new MutationObserver(paint).observe(name, { childList: true, characterData: true, subtree: true });
  paint();
  byId('c-refresh-quick')?.addEventListener('click', () => byId('c-refresh')?.click());
  byId('c-refresh')?.addEventListener('click', () => {
    byId('refresh-dashboard')?.click();
    load({ quiet: true });
  });
  const keepTabInView = () => {
    const tabs = document.querySelector('.c-tabs'), tab = tabs?.querySelector('a[aria-current]');
    if (!tab || tabs.scrollWidth <= tabs.clientWidth) return;
    tabs.scrollTo({ left: tab.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2, behavior: calm() ? 'auto' : 'smooth' });
  };
  addEventListener('hashchange', () => requestAnimationFrame(keepTabInView));
  requestAnimationFrame(keepTabInView);
}

const workspace = byId('workspace');
if (workspace && !workspace.hidden) start();
else if (workspace) new MutationObserver((changes, observer) => { if (!workspace.hidden) { observer.disconnect(); start(); } }).observe(workspace, { attributes: true, attributeFilter: ['hidden'] });
