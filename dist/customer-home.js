// Customer dashboard overview: this week in one sentence, what needs approval, KPI tiles, the stage funnel,
// eight weeks of activity, each application with its timeline and CV, services, the weekly report and contact.
// Reads only the signed-in customer's own routes. Phone first.
import { api, byId, node, dateLabel } from '/portal-shared.js';
import { bindTips, clickable, openSheet, closeSheet } from '/dash-detail.js';

const ORDER = ['shortlisted', 'approved', 'submitted', 'reply', 'interview', 'offer'];
const STAGE = {
  shortlisted: ['Shortlisted', 'muted'], approved: ['Approved', 'info'], submitted: ['Submitted', 'info'], reply: ['Employer replied', 'good'],
  interview: ['Interview', 'warn'], offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'],
  declined: ['Skipped', 'muted'],
};
// Line icons for the activity list (stroke only, inherit the text colour).
const ICONS = {
  shortlisted: '<path d="M7 4h10v16l-5-4-5 4z"/>', approved: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', declined: '<path d="M7 7l10 10M17 7L7 17"/>',
  submitted: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>', reply: '<path d="M4 5h16v11H9l-5 4z"/>',
  interview: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/>', offer: '<path d="M12 3.5l2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.4l-5.1 2.8 1.1-5.7-4.3-4 5.8-.7z"/>',
  rejected: '<path d="M7 7l10 10M17 7L7 17"/>', withdrawn: '<path d="M6 12h12"/>',
};
const SERVICE = { not_started: ['Not started', 'muted'], in_progress: ['In progress', 'warn'], delivered: ['Delivered', 'good'] };
const DAY = 86400000;
const root = byId('customer-home');
let user = null;

const el = (tag, attrs = {}, ...kids) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value; else if (key === 'text') element.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value); else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return element;
};
// Plain explanations shown when you hover or focus a status chip.
const STAGE_TIP = {
  shortlisted: 'The team found this role for you. It waits for your approval.', approved: 'You approved this role. The team prepares the application.',
  submitted: 'The team submitted this application to the employer.', reply: 'The employer replied to this application.',
  interview: 'This application reached the interview stage.', offer: 'The employer made an offer.', rejected: 'The employer did not go ahead with this application.',
  withdrawn: 'This application was withdrawn.', declined: 'You skipped this role.',
};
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
const icon = (name) => {
  const span = el('span', { class: 'c-ico', 'data-stage': name, 'aria-hidden': 'true' });
  span.innerHTML = '<svg viewBox="0 0 24 24">' + (ICONS[name] || ICONS.submitted) + '</svg>';
  return span;
};
// Numbers count up from zero once on first paint. The final value is in the markup, so nothing depends on the animation.
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const num = (value, suffix = '') => el('span', { class: 'c-count', 'data-count': String(value), 'data-suffix': suffix, text: value + suffix });
function countUp(scope) {
  if (calm()) return;
  for (const node of scope.querySelectorAll('[data-count]')) {
    const target = Number(node.dataset.count), suffix = node.dataset.suffix || '';
    if (!Number.isInteger(target) || target <= 0) continue;
    const begin = performance.now(), length = Math.min(900, 420 + target * 40);
    const step = (now) => {
      const progress = Math.min(1, (now - begin) / length);
      node.textContent = Math.round(target * (1 - (1 - progress) ** 3)) + suffix;
      if (progress < 1) requestAnimationFrame(step);
    };
    node.textContent = '0' + suffix;
    requestAnimationFrame(step);
  }
}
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
const submittedAt = (item) => item.timeline.find((step) => step.stage === 'submitted')?.date;
const reachedIndex = (item) => Math.max(-1, ...item.timeline.map((step) => ORDER.indexOf(step.stage)));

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
    const [progress, matches, applications, report, profile, site] = await Promise.all([
      api('/api/progress'), api('/api/matches'), allApplications(), api('/api/report').catch(() => null),
      api('/api/profile').catch(() => null), fetch('/api/site-info').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    render({ progress, matches: matches.matches, applications, report: report?.report, profile: profile?.profile, site, animate: !quiet });
  } catch (error) {
    if (!quiet) failed(error.message);
  }
}

// "What changed since your last visit": compared with the time you last marked updates as seen on this device.
const seenKey = () => 'gh-seen-' + (user?.id || 'me');
function changesSince(apps, pending, deliverables) {
  const since = Number(localStorage.getItem(seenKey()) || 0);
  if (!since) { localStorage.setItem(seenKey(), String(Date.now())); return { since: 0, items: [] }; }
  const items = [];
  for (const item of apps) for (const step of item.timeline) {
    const at = Date.parse(step.date);
    if (at > since && step.stage !== 'shortlisted') items.push({ at, text: item.role + ' at ' + item.company + ': ' + (STAGE[step.stage]?.[0] || step.stage).toLowerCase(), tone: step.stage });
  }
  for (const match of pending) if (Date.parse(match.createdAt) > since) items.push({ at: Date.parse(match.createdAt), text: 'New role to approve: ' + match.role + ' at ' + match.company, tone: 'shortlisted' });
  for (const item of deliverables) if (item.updatedAt && Date.parse(item.updatedAt) > since) items.push({ at: Date.parse(item.updatedAt), text: item.label + ': ' + (SERVICE[item.status]?.[0] || item.status).toLowerCase(), tone: item.status === 'delivered' ? 'offer' : 'submitted' });
  return { since, items: items.sort((a, b) => b.at - a.at) };
}

function changesCard(changes) {
  if (!changes.items.length) return null;
  const section = el('section', { class: 'd-card c-changes d-fade', 'aria-labelledby': 'changes-title' });
  const seen = el('button', { class: 'button secondary compact', type: 'button', text: 'Mark as seen', onclick: () => {
    localStorage.setItem(seenKey(), String(Date.now()));
    section.remove();
    byId('portal-home-title')?.focus();
  } });
  section.append(head('changes-title', plural(changes.items.length, 'update') + ' since your last visit', seen),
    el('ul', { class: 'd-feed' }, changes.items.slice(0, 8).map((item) => el('li', {},
      el('span', { class: 'd-dot', 'data-tone': STAGE[item.tone]?.[1] || 'info', 'aria-hidden': 'true' }), el('span', { text: item.text }),
      el('time', { datetime: new Date(item.at).toISOString(), text: dateLabel(new Date(item.at)) })))),
    changes.items.length > 8 ? el('p', { class: 'd-sub', text: 'And ' + (changes.items.length - 8) + ' more in your tracker.' }) : null);
  return section;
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
    if (startY != null && pulled > 80 && !byId('workspace')?.hidden && !waiting.size) {
      hint.textContent = 'Refreshing…';
      byId('refresh-dashboard')?.click();
      load({ quiet: true }).finally(() => hint.classList.remove('is-visible'));
    } else hint.classList.remove('is-visible');
    startY = null;
  });
}

function render({ progress, matches, applications, report, profile, site, animate = true }) {
  const now = new Date();
  const apps = progress.applications;
  const byMatch = new Map(applications.map((row) => [row.matchId, row]));
  detail = { byMatch, profile, apps };
  const pending = matches.filter((match) => match.decision === 'pending' && !match.withdrawnAt);
  const submitted = apps.filter((item) => submittedAt(item));
  const thisWeek = weekStart(now).valueOf();
  const inRange = (item, from, to = Infinity) => { const at = Date.parse(submittedAt(item)); return at >= from && at < to; };
  const weekCount = submitted.filter((item) => inRange(item, thisWeek)).length;
  const month = submitted.filter((item) => inRange(item, now - 30 * DAY)).length;
  const lastMonth = submitted.filter((item) => inRange(item, now - 60 * DAY, now - 30 * DAY)).length;
  const reached = (stage) => apps.filter((item) => reachedIndex(item) >= ORDER.indexOf(stage)).length;
  const replies = reached('reply'), interviews = reached('interview'), offers = reached('offer');
  const scores = apps.map((item) => item.atsScore).filter((score) => Number.isFinite(score));
  const average = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const accountName = user?.name && user.name !== user.email ? user.name : '';
  const firstName = (profile?.name || accountName).trim().split(/\s+/)[0];

  // 1. Greeting, time-of-day aware, with this week in one grey line.
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const sentence = [weekCount ? 'We submitted ' + plural(weekCount, 'application') + ' for you this week.' : 'No applications submitted yet this week.'];
  if (pending.length) sentence.push(plural(pending.length, 'role needs', 'roles need') + ' your approval.');
  else if (interviews) sentence.push(plural(interviews, 'application has', 'applications have') + ' reached interview.');
  const header = el('header', { class: 'd-head c-greet' },
    el('h2', { class: 'c-title', id: 'portal-home-title', tabindex: '-1', text: greeting + (firstName ? ', ' + firstName : '') }),
    el('p', { class: 'c-greet-sub', text: sentence.join(' ') }));

  // 1b. Hero: the week's headline number, the weekly goal and one action.
  const goalSlot = el('div', { class: 'c-hero-goal' });
  // Day strip: submissions per day this week (Mon to Sun), today marked, later days dimmed.
  const todayIndex = Math.floor((now - thisWeek) / DAY);
  const dayCounts = Array.from({ length: 7 }, (_, index) => submitted.filter((item) => inRange(item, thisWeek + index * DAY, thisWeek + (index + 1) * DAY)).length);
  const dayMax = Math.max(1, ...dayCounts);
  const dayStrip = el('ol', { class: 'c-hero-week', 'aria-label': 'Submitted each day this week' },
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((name, index) => el('li', {
      class: [index === todayIndex ? 'is-today' : '', index > todayIndex ? 'is-later' : '', dayCounts[index] ? 'has-apps' : ''].filter(Boolean).join(' ') || null,
      style: '--h:' + Math.round((dayCounts[index] / dayMax) * 100) + '%;--i:' + index,
      'aria-label': name + ': ' + (index > todayIndex ? 'still to come' : plural(dayCounts[index], 'application')) },
      el('span', { class: 'c-day-bar', 'aria-hidden': 'true' }, dayCounts[index] ? el('b', { text: String(dayCounts[index]) }) : null),
      el('span', { class: 'c-day-name', 'aria-hidden': 'true', text: name.charAt(0) }))));
  const hero = el('section', { class: 'c-hero', 'aria-labelledby': 'hero-title' },
    el('div', { class: 'c-hero-top' }, el('h2', { id: 'hero-title', text: 'Submitted for you this week' }), el('span', { class: 'c-hero-tag', text: 'Week of ' + dateLabel(new Date(thisWeek)) })),
    el('p', { class: 'c-hero-num' }, num(weekCount), el('span', { text: weekCount === 1 ? 'application' : 'applications' })),
    dayStrip,
    goalSlot,
    el('div', { class: 'c-hero-foot' },
      el('a', { class: 'c-pill-btn', href: '#matches', text: 'Review roles' })));
  goalBar(goalSlot, weekCount, hero);
  const period = periodCard(apps, now, thisWeek);

  // 2. Needs your approval.
  pendingTotal = pending.length;
  const allClear = empty('Nothing to approve', 'New roles appear here first.');
  allClear.classList.add('c-approvals-empty');
  allClear.hidden = pending.length > 0;
  const approvals = card(head('approve-title', 'Needs your approval', el('span', { class: 'd-sub', id: 'approve-count', text: plural(pending.length, 'role') })), 'approve-title',
    pending.length && user?.canManageAccount !== false ? el('p', { class: 'd-sub c-swipe-hint', text: 'Swipe right to approve, left to skip.' }) : null,
    pending.length ? el('ul', { class: 'd-rows c-approval-list', id: 'approval-list' }, pending.map((match, index) => { const row = approvalRow(match); if (index >= 3) row.dataset.fold = ''; return row; })) : null, allClear,
    pending.length > 3 ? el('button', { class: 'c-expand', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'approval-list', text: 'Show ' + (pending.length - 3) + ' more',
      onclick: (event) => { const open = approvals.classList.toggle('is-open'); event.currentTarget.setAttribute('aria-expanded', String(open)); event.currentTarget.textContent = open ? 'Show fewer' : 'Show ' + (pending.length - 3) + ' more'; } }) : null);
  approvals.classList.add('c-approvals');

  // 3. KPI tiles. Each tile carries a mini bar chart of the same count over the last 8 weeks (aria-hidden; the number is the content).
  const weeks = Array.from({ length: 8 }, (_, index) => {
    const from = thisWeek - (7 - index) * 7 * DAY;
    return { from, count: submitted.filter((item) => inRange(item, from, from + 7 * DAY)).length };
  });
  const series = (stage) => weeks.map((week) => apps.filter((item) => { const at = firstReach(item, stage); return at != null && at >= week.from && at < week.from + 7 * DAY; }).length);
  const delta = month - lastMonth;
  const recent = (stage) => apps.filter((item) => { const at = firstReach(item, stage); return at != null && at >= now - 30 * DAY; }).length;
  const fresh = (count, word) => ({ text: '+' + count, tone: count > 0 ? 'up' : 'flat', tip: plural(count, 'application') + ' reached ' + word + ' in the last 30 days.' });
  const reachedRows = (stage) => apps.map((item) => ({ item, at: firstReach(item, stage) })).filter((row) => row.at != null && reachedIndex(row.item) >= ORDER.indexOf(stage));
  const submittedRows = submitted.filter((item) => inRange(item, now - 30 * DAY)).map((item) => ({ item, at: Date.parse(submittedAt(item)) }));
  const replyShare = submitted.length ? Math.round((replies / submitted.length) * 100) : null;
  const kpis = el('dl', { class: 'd-kpis', 'aria-label': 'Your numbers' },
    kpi('Applications, last 30 days', month, 'vs the 30 days before', { text: delta === 0 ? '±0' : (delta > 0 ? '+' : '−') + Math.abs(delta), tone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat', tip: month + ' in the last 30 days, ' + lastMonth + ' in the 30 days before.' }, '', '', {
      tip: 'Applications the team submitted for you in the last 30 days, counted by submission date: ' + month + '. The 30 days before: ' + lastMonth + '.',
      spark: weeks.map((week) => week.count),
      open: () => stageSheet('Applications, last 30 days', 'Submitted ' + dateLabel(new Date(now - 30 * DAY)) + ' to today', submittedRows, 'Counted by the date the team submitted each application.', '') }),
    kpi('Employer replies', replies, replyShare != null ? 'in 30 days · ' + replyShare + '% of submitted' : 'in 30 days', fresh(recent('reply'), 'an employer reply'), '', '', {
      tip: 'Applications where the employer replied, all time: ' + replies + (replyShare != null ? ', which is ' + replyShare + '% of ' + submitted.length + ' submitted' : '') + '. An interview or offer also counts as a reply.',
      spark: series('reply'),
      open: () => stageSheet('Employer replies', 'All time', reachedRows('reply'), 'An interview or an offer also counts as a reply.', '') }),
    kpi('Interviews', interviews, 'in 30 days', fresh(recent('interview'), 'interview'), '', '', {
      tip: 'Applications that reached interview, all time: ' + interviews + '. ' + recent('interview') + ' of them in the last 30 days.',
      spark: series('interview'),
      open: () => stageSheet('Interviews', 'All time', reachedRows('interview'), 'An offer also counts, because it comes after an interview.', 'interview') }),
    kpi('Offers', offers, 'in 30 days', fresh(recent('offer'), 'offer'), '', '', {
      tip: 'Applications with an offer, all time: ' + offers + '. ' + recent('offer') + ' of them in the last 30 days.',
      spark: series('offer'),
      open: () => stageSheet('Offers', 'All time', reachedRows('offer'), '', 'offer') }));
  const matchKpi = kpi('Average CV match', average, scores.length ? 'across ' + plural(scores.length, 'tailored CV') : 'no tailored CVs yet', null, 'c-kpi-wide', '%', {
      tip: 'Average keyword match across ' + plural(scores.length, 'tailored CV') + ': how many of the employer’s listed requirements appear in the CV. A guide, not a prediction.',
      open: () => stageSheet('CV match by application', plural(scores.length, 'tailored CV'),
        apps.filter((item) => Number.isFinite(item.atsScore)).sort((a, b) => b.atsScore - a.atsScore).map((item) => ({ item, at: Date.parse(item.timeline.at(-1)?.date), extra: item.atsScore + '% match' })),
        'The share of the employer’s listed requirements found in the CV the team tailored for that job.', '') });

  // 4. Trends: the stage funnel and eight weeks. Each step and bar explains itself and filters the application list.
  const funnelCounts = ORDER.map((stage) => [stage, reached(stage)]);
  const top = Math.max(1, funnelCounts[0][1]);
  const funnel = block('funnel-title', 'Where your applications are', 'All time',
    apps.length ? el('ol', { class: 'd-funnel' }, funnelCounts.map(([stage, count], index) => {
      const prev = index ? funnelCounts[index - 1][1] : null;
      const share = prev ? Math.round((count / prev) * 100) : null;
      const label = STAGE[stage][0];
      const step = el('li', { class: stage === 'submitted' ? 'is-key' : null, 'data-tip': label + ': ' + plural(count, 'application') + (share != null ? ' · ' + share + '% of ' + STAGE[ORDER[index - 1]][0].toLowerCase() : '') + '. All time.' },
        el('span', { text: label }),
        el('span', { class: 'd-bar', 'aria-hidden': 'true' }, el('span', { style: 'width:' + Math.round((count / top) * 100) + '%' })),
        el('b', { text: count }));
      return clickable(step, () => pick(label, (item) => reachedIndex(item) >= index), 'Show applications that reached ' + label.toLowerCase() + ': ' + count);
    })) : empty('No applications yet'));

  const activity = block('activity-title', 'Applications per week', 'Last 8 weeks',
    weekChart(weeks, (week) => pick('Week of ' + dateLabel(new Date(week.from)), (item) => inRange(item, week.from, week.from + 7 * DAY))));

  // 5. Applications: five rows, quick filters, and a filter set from the charts.
  const latest = (item) => Date.parse(item.timeline.at(-1)?.date) || 0;
  const sorted = [...apps].sort((a, b) => latest(b) - latest(a));
  const FILTERS = [
    ['all', 'All', (item) => item.stage !== 'shortlisted'],
    ['you', 'Waiting on you', (item) => item.stage === 'shortlisted'],
    ['submitted', 'Submitted', (item) => ['submitted', 'reply'].includes(item.stage)],
    ['interview', 'Interviews', (item) => ['interview', 'offer'].includes(item.stage)],
  ];
  let active = sessionStorage.getItem('gh-app-filter') || 'all';
  if (!FILTERS.some(([key]) => key === active)) active = 'all';
  let custom = null;
  const listBody = el('div');
  const more = el('p', { class: 'c-more' });
  const customSlot = el('span', { class: 'c-filter-custom' });
  const buttons = FILTERS.map(([key, label, test]) => {
    const count = sorted.filter(test).length;
    return el('button', { type: 'button', class: 'c-filter', 'data-key': key, 'aria-pressed': String(key === active), onclick: () => { active = key; custom = null; sessionStorage.setItem('gh-app-filter', key); paintApps(); } },
      label, el('span', { class: 'c-filter-count', text: count }));
  });
  function paintApps() {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.key === active));
    const [, label, test] = active === 'custom' && custom ? ['custom', custom.label, custom.test] : FILTERS.find(([key]) => key === active) || FILTERS[0];
    const rows = sorted.filter(test);
    customSlot.replaceChildren(...(active === 'custom' && custom ? [el('button', { type: 'button', class: 'c-filter', 'aria-pressed': 'true', 'aria-label': 'Clear filter: ' + custom.label, 'data-tip': 'Clear this filter',
      onclick: () => { custom = null; active = 'all'; paintApps(); buttons[0].focus(); } }, custom.label, el('span', { class: 'c-filter-count', text: rows.length }), el('span', { 'aria-hidden': 'true', text: '×' }))] : []));
    listBody.replaceChildren(rows.length ? el('ul', { class: 'd-rows' }, rows.slice(0, 5).map((item) => applicationRow(item))) :
      empty(active === 'you' ? 'Nothing waiting on you' : 'Nothing here yet'));
    more.replaceChildren(...(rows.length > 5 ? [el('a', { class: 'd-link', href: '#applications', text: 'Show all ' + rows.length + ' in your tracker' })] : []));
    listBody.setAttribute('aria-label', label);
    focusChips(listBody);
  }
  paintApps();
  const list = block('apps-title', 'Your applications', el('a', { class: 'd-link', href: '#applications', text: 'Open tracker' }),
    el('div', { class: 'c-filters', role: 'group', 'aria-label': 'Filter applications' }, buttons, customSlot), listBody, more);
  function pick(label, test) {
    custom = { label, test };
    active = 'custom';
    paintApps();
    showTab('apps');
    customSlot.querySelector('button')?.focus({ preventScroll: true });
  }

  // 6. Services, weekly report and contact.
  const services = servicesCard(progress);
  const weekly = reportCard(report);
  const contact = card(head('contact-title', 'Need a hand?'), 'contact-title',
    el('div', { class: 'c-contact' }, el('a', { class: 'button primary', href: '#support', text: 'Message the team' }),
      site?.whatsappUrl && /^https:\/\/wa\.me\/[1-9]\d{7,14}$/.test(site.whatsappUrl) ? el('a', { class: 'button secondary', href: site.whatsappUrl, target: '_blank', rel: 'noopener noreferrer', text: 'WhatsApp us' }) : null,
      el('a', { class: 'button secondary', href: '#services', text: 'Book a 1-on-1' })));

  // 7. Everything beyond the essentials sits in one tabbed card.
  const changes = changesCard(changesSince(apps, pending, progress.deliverables));
  const PANELS = [
    ['recent', 'Recent', el('div', { class: 'c-stack' }, changes, historyCard(apps))],
    ['apps', 'Applications', list],
    ['pipeline', 'Pipeline', el('div', { class: 'c-two' }, period, matchKpi)],
    ['trends', 'Trends', el('div', { class: 'c-two' }, funnel, activity)],
    ['services', 'Services', el('div', { class: 'c-two' }, services, el('div', { class: 'c-stack' }, weekly, contact))],
  ];
  let tab = sessionStorage.getItem('gh-explore') || 'recent';
  if (!PANELS.some(([key]) => key === tab)) tab = 'recent';
  const tabButtons = PANELS.map(([key, label]) => el('button', { type: 'button', role: 'tab', id: 'explore-tab-' + key, 'aria-controls': 'explore-' + key, class: 'c-seg-tab', 'data-key': key, text: label }));
  const panels = PANELS.map(([key, , body]) => el('div', { class: 'c-tabpanel', role: 'tabpanel', id: 'explore-' + key, 'aria-labelledby': 'explore-tab-' + key, tabindex: '0' }, body));
  function showTab(key, focus = false) {
    tab = key;
    sessionStorage.setItem('gh-explore', key);
    tabButtons.forEach((button, index) => {
      const on = button.dataset.key === key;
      button.setAttribute('aria-selected', String(on));
      button.tabIndex = on ? 0 : -1;
      panels[index].hidden = !on;
      if (on) { panels[index].classList.remove('is-swap'); void panels[index].offsetWidth; panels[index].classList.add('is-swap'); countUp(panels[index]); }
      if (on && focus) button.focus();
    });
  }
  for (const button of tabButtons) {
    button.addEventListener('click', () => showTab(button.dataset.key));
    button.addEventListener('keydown', (event) => {
      const index = tabButtons.indexOf(button);
      const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabButtons.length - 1 }[event.key];
      if (next == null) return;
      event.preventDefault();
      showTab(tabButtons[(next + tabButtons.length) % tabButtons.length].dataset.key, true);
    });
  }
  const explore = el('section', { class: 'd-card c-explore', 'aria-label': 'More about your search' },
    el('div', { class: 'c-seg c-explore-tabs', role: 'tablist', 'aria-label': 'More about your search' }, tabButtons), panels);
  showTab(tab);

  root.removeAttribute('aria-busy');
  root.replaceChildren(header, el('div', { class: 'c-lead' }, hero, approvals), kpis, explore);
  focusChips(root);
  if (animate && !calm()) {
    [...root.children].forEach((child, index) => child.style.setProperty('--i', String(index)));
    root.classList.remove('c-stagger');
    void root.offsetWidth;
    root.classList.add('c-stagger');
    countUp(root);
  }
}

// A titled block inside the tabbed card (lighter than a card: no box of its own).
function block(id, title, extra, ...body) {
  return el('section', { class: 'c-block', 'aria-labelledby': id }, head(id, title, typeof extra === 'string' ? el('span', { class: 'd-sub', text: extra }) : extra), ...body);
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
      el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: item.role }), el('p', {}, item.company + ' · ', extra ? extra + ' · ' : '', at ? time(new Date(at).toISOString()) : '')), chip(item.stage))),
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
    el('div', { class: 'c-sheet-facts' }, chip(item.stage), last ? el('span', { class: 'd-sub' }, 'Updated ', time(last.date)) : null,
      Number.isFinite(item.atsScore) ? el('span', { class: 'd-score', tabindex: '0', 'data-tip': 'Keyword match on the CV tailored for this job' }, el('span', { text: item.atsScore + '%' }), el('small', { text: 'CV match' })) : null),
    el('div', { class: 'd-actions' },
      record?.cvVersionId ? el('a', { class: 'button secondary compact', href: '/api/cv/' + encodeURIComponent(record.cvVersionId), text: 'Tailored CV' }) : null,
      /^https:\/\//.test(record?.url || '') ? el('a', { class: 'd-link', href: record.url, target: '_blank', rel: 'noopener noreferrer', text: 'Job advert' }) : null,
      item.stage === 'shortlisted' ? el('a', { class: 'd-link', href: '#matches', text: 'Approve or skip', onclick: close }) : el('a', { class: 'd-link', href: '#applications', text: 'Open tracker', onclick: close })),
    el('section', {}, el('h3', { text: 'Timeline' }), el('ol', { class: 'd-timeline', 'aria-label': 'Timeline for ' + item.role }, item.timeline.map((step) => el('li', {}, el('span', { text: STAGE[step.stage]?.[0] || step.stage }), time(step.date))))),
    why ? el('details', { class: 'c-howto' }, el('summary', { text: 'Why this job' }), why) : null,
  ] });
  focusChips(body);
}

// Goal ring beside the headline number: the weekly goal as a progress ring (replaces the old bar; same value, read as a progress bar).
function goalRing(share, attrs) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 120 120');
  svg.setAttribute('aria-hidden', 'true');
  for (const [cls, extra] of [['c-ring-track', {}], ['c-ring-fill', { pathLength: '100', 'stroke-dasharray': share + ' 100' }]]) {
    const circle = document.createElementNS(ns, 'circle');
    Object.entries({ cx: '60', cy: '60', r: '50', class: cls, ...extra }).forEach(([key, value]) => circle.setAttribute(key, value));
    svg.append(circle);
  }
  return el('div', { class: 'c-hero-ring', ...attrs }, svg,
    el('span', { class: 'c-ring-label', 'aria-hidden': 'true' }, el('b', { text: share + '%' }), el('span', { text: 'of goal' })));
}

function goalBar(slot, weekCount, hero) {
  api('/api/search-preferences').then(({ preferences }) => {
    const goal = preferences?.weeklyGoal;
    if (!goal) {
      slot.append(el('p', { class: 'c-hero-note' }, el('a', { href: '#profile', text: 'Set a weekly goal' }), ' in your profile to track progress here.'));
      return;
    }
    const share = Math.min(100, Math.round((weekCount / goal) * 100));
    const left = Math.max(0, goal - weekCount);
    const now = new Date();
    const daysLeft = Math.max(0, Math.ceil((weekStart(now).valueOf() + 7 * DAY - now) / DAY));
    const tip = weekCount + ' done of your goal of ' + goal + (left ? ' · ' + left + ' to go' : ' · goal reached') + ' · ' + plural(daysLeft, 'day') + ' left this week';
    const meter = { role: 'progressbar', tabindex: '0', 'data-tip': tip, 'aria-label': 'Weekly application goal', 'aria-valuemin': '0', 'aria-valuemax': String(goal), 'aria-valuenow': String(Math.min(weekCount, goal)) };
    const row = el('div', { class: 'd-goal-row' }, el('span', { text: 'Weekly goal' }), el('span', { text: weekCount + ' of ' + goal + (left ? ' · ' + left + ' to go' : ' · reached') }));
    if (hero) {
      slot.append(el('div', { class: 'd-goal' }, row));
      if (!hero.querySelector('.c-hero-ring')) hero.append(goalRing(share, meter));
      return;
    }
    slot.append(el('div', { class: 'd-goal' }, row, el('div', { class: 'd-track', ...meter }, el('span', { style: 'width:' + share + '%' }))));
  }).catch(() => {});
}

// A KPI tile: hover or focus explains the number, a click or Enter opens the applications behind it.
function kpi(label, value, base, change = null, extra = '', suffix = '', opts = {}) {
  const known = value != null && Number.isFinite(Number(value));
  const tile = el('div', { class: ['d-kpi', extra].filter(Boolean).join(' '), 'data-tip': opts.tip || null },
    el('dt', { text: label }),
    el('dd', {},
      el('span', { class: 'd-num' }, known ? num(value, suffix) : '—'),
      opts.spark ? spark(opts.spark) : null,
      el('span', { class: 'd-base' }, change ? el('span', { class: 'c-delta', 'data-tone': change.tone, 'data-tip': change.tip || null, text: change.text }) : null, base ? el('span', { text: base }) : null)));
  if (opts.open) clickable(tile, opts.open, label + ': ' + (known ? value + suffix : 'none') + '. Show details');
  return tile;
}

// Mini bar chart for a KPI tile: one bar per week, oldest first, this week highlighted. Decoration only.
function spark(values) {
  const max = Math.max(1, ...values);
  return el('span', { class: 'c-spark', 'aria-hidden': 'true' }, values.map((value, index) => el('i', {
    class: [index === values.length - 1 ? 'is-now' : '', value ? '' : 'is-zero'].filter(Boolean).join(' ') || null,
    style: '--h:' + (value ? Math.max(18, Math.round((value / max) * 100)) : 8) + '%;--n:' + index })));
}

// Side card: the same stages over three windows, switched with a small segmented control.
function periodCard(apps, now, thisWeek) {
  const PERIODS = [['week', 'This week', thisWeek], ['30', '30 days', now - 30 * DAY], ['all', 'All time', -Infinity]];
  const ROWS = [['shortlisted', 'Shortlisted'], ['approved', 'You approved'], ['submitted', 'Submitted'], ['reply', 'Employer replies'], ['interview', 'Interviews'], ['offer', 'Offers']];
  let active = sessionStorage.getItem('gh-period') || 'week';
  if (!PERIODS.some(([key]) => key === active)) active = 'week';
  const panel = el('div', { class: 'c-period-body', role: 'tabpanel', id: 'period-panel', tabindex: '0' });
  const tabs = PERIODS.map(([key, label]) => el('button', { type: 'button', role: 'tab', id: 'period-tab-' + key, 'aria-controls': 'period-panel', class: 'c-seg-tab', 'data-key': key, text: label }));
  const select = (key, focus = false) => {
    active = key;
    sessionStorage.setItem('gh-period', key);
    for (const tab of tabs) {
      const on = tab.dataset.key === key;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    }
    const from = PERIODS.find(([k]) => k === key)[2];
    const periodLabel = PERIODS.find(([k]) => k === key)[1];
    const counts = ROWS.map(([stage, label]) => {
      const rows = apps.map((item) => ({ item, at: firstReach(item, stage) })).filter((row) => row.at != null && row.at >= from);
      return [stage, label, rows];
    });
    const top = Math.max(1, ...counts.map(([, , rows]) => rows.length));
    panel.setAttribute('aria-labelledby', 'period-tab-' + key);
    panel.replaceChildren(el('dl', { class: 'c-period-list' }, counts.map(([stage, label, rows]) => clickable(el('div', { class: 'c-period-row', 'data-tip': label + ', ' + periodLabel.toLowerCase() + ': ' + plural(rows.length, 'application') + '. Click to list them.' },
      el('dt', {}, icon(stage), el('span', { text: label })),
      el('dd', {}, el('span', { class: 'c-period-bar', 'aria-hidden': 'true' }, el('span', { style: 'width:' + Math.round((rows.length / top) * 100) + '%' })), num(rows.length))),
    () => stageSheet(label, periodLabel, rows, 'Counted by the first date each application reached this step or a later one.', ['interview', 'offer'].includes(stage) ? stage : ''),
    label + ', ' + periodLabel + ': ' + rows.length + '. Show applications'))));
    panel.classList.remove('is-swap');
    void panel.offsetWidth;
    panel.classList.add('is-swap');
    countUp(panel);
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => select(tab.dataset.key));
    tab.addEventListener('keydown', (event) => {
      const index = tabs.indexOf(tab);
      const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next == null) return;
      event.preventDefault();
      select(tabs[(next + tabs.length) % tabs.length].dataset.key, true);
    });
  }
  const section = el('section', { class: 'd-card c-period', 'aria-labelledby': 'period-title' },
    el('div', { class: 'd-card-head' }, el('h2', { id: 'period-title', text: 'Your pipeline' }),
      el('div', { class: 'c-seg', role: 'tablist', 'aria-label': 'Time period' }, tabs)),
    panel);
  select(active);
  return section;
}

// History list: the latest steps across every application, newest first.
function historyCard(apps) {
  const steps = apps.flatMap((item) => item.timeline.filter((step) => step.date).map((step) => ({ item, step })))
    .sort((a, b) => Date.parse(b.step.date) - Date.parse(a.step.date));
  const rows = (list) => el('ul', { class: 'c-hist' }, list.map(({ item, step }) => clickable(el('li', { 'data-tip': (STAGE[step.stage]?.[0] || step.stage) + ' on ' + dateLabel(step.date) + '. Click for details.' },
    icon(step.stage),
    el('div', { class: 'c-hist-main' }, el('strong', { text: item.role }), el('span', {}, item.company + ' · ', time(step.date))),
    chip(step.stage)), () => appSheet(item), item.role + ' at ' + item.company + ': ' + (STAGE[step.stage]?.[0] || step.stage) + ', ' + dateLabel(step.date))));
  const all = steps.length > 3 ? el('p', { class: 'c-more' }, el('button', { type: 'button', class: 'd-link c-link-btn', text: 'See all activity (' + steps.length + ')',
    onclick: () => openSheet({ kicker: 'All applications', title: 'Recent activity', body: rows(steps) }) })) : null;
  return card(head('history-title', 'Recent activity', el('a', { class: 'd-link', href: '#applications', text: 'Open tracker' })), 'history-title',
    steps.length ? rows(steps.slice(0, 3)) : empty('No activity yet'), all);
}

function weekChart(weeks, onPick) {
  const width = 320, height = 150, pad = 22, max = Math.max(1, ...weeks.map((week) => week.count));
  const step = (width - 8) / weeks.length, barWidth = step * 0.62;
  const total = weeks.reduce((sum, week) => sum + week.count, 0);
  const best = weeks.reduce((a, b) => (b.count > a.count ? b : a));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height + pad}`);
  svg.setAttribute('class', 'd-chart');
  svg.setAttribute('role', onPick ? 'group' : 'img');
  svg.setAttribute('aria-labelledby', 'week-chart-title week-chart-desc');
  const ns = (tag, attrs, text) => { const e = document.createElementNS(svg.namespaceURI, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text != null) e.textContent = text; svg.append(e); return e; };
  ns('title', { id: 'week-chart-title' }, 'Applications submitted per week, last 8 weeks');
  ns('desc', { id: 'week-chart-desc' }, weeks.map((week) => 'Week of ' + dateLabel(new Date(week.from)) + ': ' + week.count).join('. '));
  ns('line', { class: 'grid', x1: 0, x2: width, y1: height, y2: height });
  weeks.forEach((week, index) => {
    const h = week.count ? Math.max(3, (week.count / max) * (height - 22)) : 0;
    const x = 4 + index * step + (step - barWidth) / 2;
    if (h) ns('rect', { class: 'bar' + (index === weeks.length - 1 ? ' is-current' : ''), x, y: height - h, width: barWidth, height: h, rx: 4 });
    ns('text', { class: 'val', x: x + barWidth / 2, y: height - h - 6, 'text-anchor': 'middle' }, week.count);
    const d = new Date(week.from);
    ns('text', { x: x + barWidth / 2, y: height + 16, 'text-anchor': 'middle' }, index === weeks.length - 1 ? 'Now' : d.getUTCDate() + ' ' + d.toLocaleString('en-IE', { month: 'short', timeZone: 'UTC' }));
    // A full-height hit area per week: the tooltip gives the exact count and dates, a click lists that week.
    const end = new Date(week.from + 6 * DAY);
    const text = 'Week of ' + dateLabel(new Date(week.from)) + ' to ' + dateLabel(end) + ': ' + plural(week.count, 'application') + ' submitted';
    const hit = ns('rect', { class: 'hit', x: 4 + index * step, y: 0, width: step, height: height + pad, 'data-tip': text });
    if (onPick) clickable(hit, () => onPick(week), text + '. Show them');
  });
  return el('figure', { style: 'margin:0' }, svg,
    el('figcaption', { class: 'd-chart-summary', text: total ? plural(total, 'application') + ' in 8 weeks. Busiest week: ' + dateLabel(new Date(best.from)) + ' with ' + best.count + '. This week so far: ' + weeks.at(-1).count + '.' : 'No applications in the last 8 weeks yet.' }));
}

// Undo toast: a decision or booking waits a few seconds before it is sent, so a mis-tap costs nothing.
const UNDO_MS = 5000;
const toasts = el('div', { class: 'd-toasts', role: 'status', 'aria-live': 'polite' });
const waiting = new Set();
function withUndo(message, { apply, revert, save, done }) {
  apply();
  const entry = { finished: false };
  const undo = el('button', { type: 'button', class: 'd-toast-undo', text: 'Undo' });
  const toast = el('div', { class: 'd-toast' }, el('span', { text: message }), undo);
  entry.flush = async () => {
    if (entry.finished) return;
    entry.finished = true; waiting.delete(entry); clearTimeout(entry.timer); undo.remove();
    try { await save(); toast.firstChild.textContent = message + ' · saved'; done?.(); }
    catch (error) { revert(); toast.classList.add('is-error'); toast.firstChild.textContent = 'Not saved: ' + error.message; }
    setTimeout(() => toast.remove(), 3000);
  };
  undo.addEventListener('click', () => {
    if (entry.finished) return;
    entry.finished = true; waiting.delete(entry); clearTimeout(entry.timer);
    revert(); toast.remove();
  });
  entry.timer = setTimeout(entry.flush, UNDO_MS);
  waiting.add(entry);
  if (!toasts.isConnected) document.body.append(toasts);
  toasts.append(toast);
  undo.focus({ preventScroll: true });
}
addEventListener('pagehide', () => { for (const entry of [...waiting]) entry.flush(); });
let reloadTimer = 0;
const reloadSoon = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => { if (!waiting.size) { byId('refresh-dashboard')?.click(); load({ quiet: true }); } }, 400); };

function approvalRow(match) {
  const actions = el('div', { class: 'd-actions' });
  const row = el('li', { class: 'c-approval', 'data-match': match.id });
  let leaving = 0;
  const decide = (decision) => {
    const label = decision === 'approved' ? 'Approved: ' + match.role : 'Skipped: ' + match.role;
    withUndo(label, {
      apply: () => { leaving = leave(row, decision === 'approved' ? 1 : -1); },
      revert: () => { clearTimeout(leaving); row.dataset.leaveId = String(Number(row.dataset.leaveId || 0) + 1); row.style.overflow = ''; row.getAnimations().forEach((a) => a.cancel()); row.removeAttribute('data-leave'); row.hidden = false; row.style.transform = ''; updateApprovalCount(); row.querySelector('button')?.focus(); },
      save: () => api('/api/matches/' + encodeURIComponent(match.id) + '/decision', { method: 'POST', data: { decision, cvVersionId: match.reviewCvId || '' } }),
      done: reloadSoon,
    });
  };
  const canDecide = user?.canManageAccount !== false;
  // Approve is the primary action and Skip sits beside it; the job advert sits in the row's "More actions" menu.
  const more = [];
  if (canDecide) {
    actions.append(el('button', { class: 'button primary', type: 'button', text: match.reviewCvId ? 'Approve role and CV' : 'Approve', onclick: () => decide('approved') }));
    actions.append(el('button', { class: 'c-skip', type: 'button', text: 'Skip', 'aria-label': 'Skip ' + match.role, onclick: () => decide('declined') }));
  }
  if (match.reviewCvId) actions.append(el('a', { class: 'd-link', href: '/api/cv/' + encodeURIComponent(match.reviewCvId), text: 'Review tailored CV' }));
  if (/^https:\/\//.test(match.url)) more.push(el('a', { role: 'menuitem', href: match.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open job advert' }));
  if (more.length) {
    const menuId = 'more-' + String(match.id).replace(/[^\w-]/g, '');
    const button = el('button', { class: 'c-more-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': menuId, 'aria-label': 'More actions for ' + match.role, title: 'More actions' });
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
    const menu = el('div', { class: 'c-menu', id: menuId, role: 'menu', 'aria-label': 'More actions for ' + match.role }, ...more);
    menu.hidden = true;
    actions.append(el('div', { class: 'c-rowmenu' }, button, menu));
  }
  const main = el('div', { class: 'd-row-main' },
    el('div', {}, el('h3', { text: match.role }), el('p', { text: [match.company, match.location].filter(Boolean).join(' · ') })));
  const item = detail?.apps?.find((app) => app.id === match.id);
  if (item) clickable(main, () => { if (row.dataset.moved !== '1') appSheet(item); }, 'Open ' + match.role + ' at ' + match.company + ', ' + STAGE.shortlisted[0]);
  row.append(main,
    ...(match.notes ? [el('p', { class: 'd-row-note', text: match.notes })] : []), actions);
  if (canDecide) swipeable(row, decide);
  return row;
}

// Swipe right to approve, left to skip, on touch screens. The buttons do the same for mouse and keyboard.
function swipeable(row, decide) {
  let startX = 0, startY = 0, dx = 0, tracking = false;
  row.addEventListener('pointerdown', (event) => {
    row.dataset.moved = '';
    if (event.pointerType !== 'touch' || event.target.closest('a,button')) return;
    startX = event.clientX; startY = event.clientY; dx = 0; tracking = true;
  });
  row.addEventListener('pointermove', (event) => {
    if (!tracking) return;
    dx = event.clientX - startX;
    if (Math.abs(dx) > 10) row.dataset.moved = '1';
    if (Math.abs(event.clientY - startY) > Math.abs(dx)) { tracking = false; row.style.transform = ''; return; }
    row.style.transform = 'translateX(' + Math.max(-120, Math.min(120, dx)) + 'px)';
    row.dataset.swipe = dx > 60 ? 'approve' : dx < -60 ? 'skip' : '';
  });
  const end = () => {
    if (!tracking) return;
    tracking = false; row.style.transform = ''; row.dataset.swipe = '';
    if (dx > 90) decide('approved'); else if (dx < -90) decide('declined');
  };
  row.addEventListener('pointerup', end);
  row.addEventListener('pointercancel', () => { tracking = false; row.style.transform = ''; row.dataset.swipe = ''; });
}

// A decided row slides toward its decision, folds away, then hides. Instant under reduced motion. Returns a timer the undo can cancel.
function leave(row, direction) {
  const id = row.dataset.leaveId || '0';
  const finish = () => { if ((row.dataset.leaveId || '0') !== id) return; row.hidden = true; row.style.transform = ''; row.removeAttribute('data-leave'); updateApprovalCount(); };
  if (calm() || !row.animate) { finish(); return 0; }
  row.dataset.leave = direction > 0 ? 'approve' : 'skip';
  const from = row.style.transform || 'translateX(0)';
  const height = row.offsetHeight;
  row.animate([{ transform: from, opacity: 1 }, { transform: 'translateX(' + direction * 56 + 'px)', opacity: 0 }], { duration: 240, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
  return setTimeout(() => {
    if ((row.dataset.leaveId || '0') !== id) return;
    row.animate([{ height: height + 'px', paddingTop: getComputedStyle(row).paddingTop, paddingBottom: getComputedStyle(row).paddingBottom }, { height: '0px', paddingTop: '0px', paddingBottom: '0px' }],
      { duration: 200, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    row.style.overflow = 'hidden';
    setTimeout(() => { if ((row.dataset.leaveId || '0') !== id) return; row.getAnimations().forEach((a) => a.cancel()); row.style.overflow = ''; finish(); }, 210);
  }, 230);
}

let pendingTotal = 0;
function updateApprovalCount() {
  const left = Math.max(0, pendingTotal - root.querySelectorAll('.c-approval[hidden]').length);
  const count = byId('approve-count');
  if (count) count.textContent = plural(left, 'role');
  // Keep three roles in view: when one is decided, the next folded role moves up.
  const live = [...root.querySelectorAll('.c-approval:not([hidden])')];
  live.forEach((row, index) => { if (index < 3) delete row.dataset.fold; else if (!('fold' in row.dataset)) row.dataset.fold = ''; });
  const expand = root.querySelector('.c-approvals .c-expand');
  if (expand) { expand.hidden = live.length <= 3; if (expand.getAttribute('aria-expanded') !== 'true') expand.textContent = 'Show ' + (live.length - 3) + ' more'; }
  const list = root.querySelector('.c-approvals-empty');
  if (list) list.hidden = left > 0;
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
  if (Number.isFinite(item.atsScore)) rows.push(['CV match', item.atsScore + '% keyword match on the tailored CV', item.atsScore >= 75 ? 'good' : item.atsScore >= 60 ? 'warn' : 'bad']);
  if (item.atsMissing?.length) rows.push(['Gaps', 'Not found in the CV: ' + item.atsMissing.join(', '), 'warn']);
  else if (Number.isFinite(item.atsScore)) rows.push(['Gaps', 'No missing keywords found', 'good']);
  if (!rows.length) return null;
  const label = { good: 'Fits', warn: 'Check', bad: 'Gap', muted: 'Info' };
  return el('table', { class: 'c-why' }, el('caption', { text: 'Why this job' }),
    el('tbody', {}, rows.map(([name, text, tone]) => el('tr', {}, el('th', { scope: 'row', text: name }), el('td', { text }),
      el('td', {}, el('span', { class: 'd-chip', 'data-tone': tone, text: label[tone] }))))));
}

function applicationRow(item) {
  const record = detail?.byMatch.get(item.id), profile = detail?.profile;
  const stage = item.stage;
  const last = item.timeline.at(-1);
  const drawer = el('details', { class: 'd-drawer' }, el('summary', { text: 'Why this job, timeline and CV' }),
    el('div', { class: 'd-drawer-body' },
      whyTable(item, profile),
      el('ol', { class: 'd-timeline', 'aria-label': 'Timeline for ' + item.role }, item.timeline.map((step) => el('li', {}, el('span', { text: STAGE[step.stage]?.[0] || step.stage }), time(step.date)))),
      stage === 'shortlisted' ? el('p', {}, el('a', { class: 'd-link', href: '#approve-title', text: 'Approve or skip this role above' })) : null,
      el('div', { class: 'd-actions' },
        record?.cvVersionId ? el('a', { class: 'button secondary', href: '/api/cv/' + encodeURIComponent(record.cvVersionId), text: 'Download tailored CV' }) : el('span', { class: 'd-sub', text: 'No tailored CV for this role yet' }),
        record?.url && /^https:\/\//.test(record.url) ? el('a', { class: 'd-link', href: record.url, target: '_blank', rel: 'noopener noreferrer', text: 'Job advert' }) : null)));
  return el('li', {},
    clickable(el('div', { class: 'd-row-main' },
      el('div', {}, el('h3', { text: item.role }), el('p', {}, item.company + (item.location ? ' · ' + item.location : '') + ' · ', last ? time(last.date) : '')),
      chip(stage)), () => appSheet(item), 'Open ' + item.role + ' at ' + item.company + ', ' + (STAGE[stage]?.[0] || stage)),
    Number.isFinite(item.atsScore) ? el('p', { class: 'd-score', tabindex: '0', 'data-tip': 'Keyword match on the CV tailored for this job' }, el('span', { text: item.atsScore + '%' }), el('small', { text: 'CV match' })) : null,
    drawer);
}

function servicesCard(progress) {
  const list = progress.deliverables;
  const done = list.filter((item) => item.status === 'delivered').length;
  const busy = list.filter((item) => item.status === 'in_progress').length;
  // One segment per service, coloured by status: progress at a glance.
  const meter = el('div', { class: 'c-svc-meter', role: 'img', 'aria-label': done + ' of ' + list.length + ' services delivered, ' + busy + ' in progress' },
    list.map((item) => el('span', { 'data-state': item.status })));
  const rows = list.map((item) => el('li', { class: 'c-svc', 'data-state': item.status },
    el('span', { class: 'c-svc-dot', 'aria-hidden': 'true' }),
    el('div', { class: 'c-svc-text' },
      el('h3', { text: item.label }),
      item.note || item.updatedAt ? el('p', {}, [item.note, item.updatedAt ? 'Updated ' + dateLabel(item.updatedAt) : ''].filter(Boolean).join(' · ')) : null,
      item.fileUrl ? el('a', { class: 'd-link', href: item.fileUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open file' }) : null),
    chip(item.status, SERVICE)));
  const permission = progress.permission;
  const days = permission?.daysLeft;
  const visa = el('div', { class: 'c-tile' + (days != null && days <= 60 ? ' is-warn' : '') },
    el('h3', { class: 'c-tile-label', text: 'Permission to work' }),
    permission?.end ? el('p', { class: 'c-tile-num' }, el('b', { text: days }), el('span', { text: 'days left · ' + (permission.type || 'permission') })) :
      el('p', { class: 'd-sub' }, el('a', { href: '#services', text: 'Add your end date' }), ' to plan around it.'),
    el('p', { class: 'c-tile-foot' }, 'As you told us · ', el('a', { href: 'https://www.irishimmigration.ie/', target: '_blank', rel: 'noopener noreferrer', text: 'Official source' })));
  const next = progress.sessions.find((session) => session.status === 'booked' && Date.parse(session.startsAt) > Date.now());
  const session = el('div', { class: 'c-tile' },
    el('h3', { class: 'c-tile-label', text: 'Next 1-on-1' }),
    next ? el('p', { class: 'c-tile-when' }, el('b', { text: when(next.startsAt) }), el('span', { text: 'Irish time' })) : el('p', { class: 'd-sub', text: 'Not booked yet.' }),
    el('div', { class: 'd-actions' }, el('a', { class: next ? 'button secondary' : 'd-link', href: '#services', text: next ? 'Manage' : 'Other times' })));
  if (!next && user?.canManageAccount !== false) quickBook(session);
  return card(head('services-home-title', 'My services', el('span', { class: 'd-sub c-svc-count', text: done + ' of ' + list.length + ' delivered' })), 'services-home-title',
    meter, el('ul', { class: 'c-svc-list' }, rows), el('div', { class: 'c-tiles' }, visa, session),
    el('p', { class: 'c-svc-more' }, el('a', { class: 'd-link', href: '#services', text: 'All service details' })));
}

const when = (value) => new Date(value).toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });

// One tap books the next free 1-on-1 slot, with a few seconds to undo before it is sent.
function quickBook(box) {
  api('/api/sessions/slots').then(({ days }) => {
    const slot = (days || []).flatMap((day) => day.slots || []).find((item) => Date.parse(item.startsAt) > Date.now() + 3600000);
    if (!slot) return;
    const status = box.querySelector('p');
    const button = el('button', { class: 'button primary', type: 'button', text: 'Book ' + when(slot.startsAt) });
    box.classList.add('has-slot');
    button.addEventListener('click', () => withUndo('1-on-1 booked for ' + when(slot.startsAt), {
      apply: () => { button.hidden = true; status.replaceChildren(el('strong', { text: when(slot.startsAt) }), ' Irish time'); },
      revert: () => { button.hidden = false; status.className = 'd-sub'; status.textContent = 'Not booked yet.'; },
      save: () => api('/api/sessions', { method: 'POST', data: { startsAt: slot.startsAt } }),
      done: reloadSoon,
    }));
    box.querySelector('.d-actions')?.prepend(button);
    button.dataset.tip = 'The next free slot. Pick another time if it does not suit.';
  }).catch(() => {});
}

function reportCard(report) {
  if (!report) return card(head('report-home-title', 'This week’s report'), 'report-home-title', empty('Report not available', 'Try again later or open the weekly report page.', el('a', { class: 'd-link', href: '#reports', text: 'Weekly report' })));
  const c = report.counts;
  const items = [['Shortlisted', c.matched], ['You approved', c.approved], ['Submitted', c.submitted], ['At interview', c.atInterview]];
  return el('section', { class: 'd-card c-report d-fade', 'aria-labelledby': 'report-home-title' },
    head('report-home-title', 'This week’s report', el('span', { class: 'd-sub', text: dateLabel(report.weekStart) + ' to ' + dateLabel(new Date(Date.parse(report.weekEnd) - DAY)) })),
    el('dl', {}, items.map(([label, value]) => el('div', {}, el('dt', { text: label }), el('dd', { text: value ?? 0 })))),
    el('div', { class: 'd-actions' }, el('a', { class: 'd-link', href: '/api/report/weekly', target: '_blank', rel: 'noopener', text: 'Full report and next steps' })));
}

async function start() {
  if (!root) return;
  try { user = (await api('/api/session')).user; } catch { user = null; }
  if (!user) return;
  shell();
  bindTips();
  if (matchMedia('(pointer: coarse)').matches) pullToRefresh();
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
    if (waiting.size) return;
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
