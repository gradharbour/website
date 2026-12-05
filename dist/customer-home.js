// Customer dashboard overview: this week in one sentence, what needs approval, KPI tiles, the stage funnel,
// eight weeks of activity, each application with its timeline and CV, services, the weekly report and contact.
// Reads only the signed-in customer's own routes. Phone first.
import { api, byId, node, dateLabel } from '/portal-shared.js';

const ORDER = ['shortlisted', 'approved', 'submitted', 'reply', 'interview', 'offer'];
const STAGE = {
  shortlisted: ['Shortlisted', 'muted'], approved: ['Approved', 'info'], submitted: ['Submitted', 'info'], reply: ['Employer replied', 'good'],
  interview: ['Interview', 'warn'], offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'],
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
const chip = (key, map = STAGE) => { const [label, tone] = map[key] || [key, 'muted']; return el('span', { class: 'd-chip', 'data-tone': tone, text: label }); };
const plural = (count, word, many = word + 's') => count + ' ' + (count === 1 ? word : many);
const card = (title, id, ...body) => el('section', { class: 'd-card d-fade', 'aria-labelledby': id }, ...(title ? [title] : []), ...body);
const head = (id, text, extra) => el('div', { class: 'd-card-head' }, el('h2', { id, text }), extra || null);
const empty = (strong, text, action) => el('div', { class: 'd-empty' }, el('strong', { text: strong }), text ? el('span', { text }) : null, action || null);
const time = (value) => el('time', { datetime: value, text: dateLabel(value) });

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
    render({ progress, matches: matches.matches, applications, report: report?.report, profile: profile?.profile, site });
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

function render({ progress, matches, applications, report, profile, site }) {
  const now = new Date();
  const apps = progress.applications;
  const byMatch = new Map(applications.map((row) => [row.matchId, row]));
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
  const firstName = (profile?.name || '').split(' ')[0];

  // 1. Header: this week in one sentence.
  const sentence = [];
  sentence.push(weekCount ? 'We submitted ' + plural(weekCount, 'application') + ' for you this week.' : 'No applications submitted yet this week.');
  if (pending.length) sentence.push(' ' + plural(pending.length, 'role needs', 'roles need') + ' your approval.');
  else if (interviews) sentence.push(' ' + plural(interviews, 'application has', 'applications have') + ' reached interview.');
  const header = el('header', { class: 'd-head' },
    el('p', { class: 'd-meta' }, el('span', { text: firstName ? firstName + '’s job search' : 'Your job search' }), el('span', { 'aria-hidden': 'true', text: '·' }), el('span', { text: 'Week of ' + dateLabel(new Date(thisWeek)) })),
    el('h1', { id: 'portal-home-title', tabindex: '-1', text: 'This week' }),
    el('p', { class: 'd-lede' }, ...sentence.map((part, index) => (index ? part : el('strong', { text: part })))));
  goalBar(header, weekCount);

  // 2. Needs your approval.
  const allClear = empty('Nothing to approve right now', 'New roles from the team appear here first.');
  allClear.classList.add('c-approvals-empty');
  allClear.hidden = pending.length > 0;
  const approvals = card(head('approve-title', 'Needs your approval', el('span', { class: 'd-sub', id: 'approve-count', text: plural(pending.length, 'role') })), 'approve-title',
    pending.length && user?.canManageAccount !== false ? el('p', { class: 'd-sub c-swipe-hint', text: 'Tip: on a phone, swipe a role right to approve or left to skip. You can undo for 5 seconds.' }) : null,
    pending.length ? el('ul', { class: 'd-rows' }, pending.slice(0, 5).map(approvalRow)) : null, allClear);
  if (pending.length > 5) approvals.append(el('p', { class: 'd-sub' }, el('a', { class: 'd-link', href: '#matches', text: 'See all ' + pending.length + ' roles' })));

  // 3. KPI tiles.
  const delta = month - lastMonth;
  const kpis = el('dl', { class: 'd-kpis', 'aria-label': 'Your numbers' },
    kpi('Applications, last 30 days', month, delta === 0 ? 'same as the 30 days before' : (delta > 0 ? '+' : '−') + Math.abs(delta) + ' vs the 30 days before', true),
    kpi('Employer replies', replies, submitted.length ? Math.round((replies / submitted.length) * 100) + '% of submitted' : 'none yet'),
    kpi('Interviews', interviews, 'all time'),
    kpi('Offers', offers, 'all time'),
    kpi('Average CV match', average == null ? '—' : average + '%', scores.length ? 'across ' + plural(scores.length, 'tailored CV') : 'no tailored CVs yet', false, 'c-kpi-wide'));

  // 4. Funnel and 5. eight weeks.
  const funnelCounts = ORDER.map((stage) => [stage, reached(stage)]);
  const top = Math.max(1, funnelCounts[0][1]);
  const funnel = card(head('funnel-title', 'Where your applications are', el('span', { class: 'd-sub', text: 'All time' })), 'funnel-title',
    apps.length ? el('ol', { class: 'd-funnel' }, funnelCounts.map(([stage, count], index) => {
      const prev = index ? funnelCounts[index - 1][1] : null;
      return el('li', { class: stage === 'submitted' ? 'is-key' : null },
        el('span', { text: STAGE[stage][0] }),
        el('span', { class: 'd-bar', 'aria-hidden': 'true' }, el('span', { style: 'width:' + Math.round((count / top) * 100) + '%' })),
        el('b', { text: count }),
        prev ? el('small', { text: Math.round((count / prev) * 100) + '% of ' + STAGE[ORDER[index - 1]][0].toLowerCase() }) : null);
    })) : empty('No applications yet', 'When the team shortlists roles for you, each step shows here.'));

  const weeks = Array.from({ length: 8 }, (_, index) => {
    const from = thisWeek - (7 - index) * 7 * DAY;
    return { from, count: submitted.filter((item) => inRange(item, from, from + 7 * DAY)).length };
  });
  const activity = card(head('activity-title', 'Applications per week', el('span', { class: 'd-sub', text: 'Last 8 weeks' })), 'activity-title', weekChart(weeks));

  // 6. Applications.
  const latest = (item) => Date.parse(item.timeline.at(-1)?.date) || 0;
  const sorted = [...apps].sort((a, b) => latest(b) - latest(a));
  const FILTERS = [
    ['all', 'All', (item) => item.stage !== 'shortlisted'],
    ['you', 'Waiting on you', (item) => item.stage === 'shortlisted'],
    ['submitted', 'Submitted', (item) => ['submitted', 'reply'].includes(item.stage)],
    ['interview', 'Interviews', (item) => ['interview', 'offer'].includes(item.stage)],
  ];
  let active = sessionStorage.getItem('gh-app-filter') || 'all';
  const listBody = el('div');
  const more = el('p', { class: 'd-sub' });
  const buttons = FILTERS.map(([key, label, test]) => {
    const count = sorted.filter(test).length;
    return el('button', { type: 'button', class: 'c-filter', 'data-key': key, 'aria-pressed': String(key === active), onclick: () => { active = key; sessionStorage.setItem('gh-app-filter', key); paintApps(); } },
      label, el('span', { class: 'c-filter-count', text: count }));
  });
  function paintApps() {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.key === active));
    const [, label, test] = FILTERS.find(([key]) => key === active) || FILTERS[0];
    const rows = sorted.filter(test);
    listBody.replaceChildren(rows.length ? el('ul', { class: 'd-rows' }, rows.slice(0, 8).map((item) => applicationRow(item, byMatch.get(item.id), profile))) :
      empty(active === 'you' ? 'Nothing waiting on you' : 'No applications here yet', active === 'all' ? 'Approve a role above and the team prepares your tailored CV.' : 'Pick another filter to see the rest.'));
    more.replaceChildren(...(rows.length > 8 ? [el('a', { class: 'd-link', href: '#applications', text: 'See all ' + rows.length + ' in your tracker' })] : []));
    listBody.setAttribute('aria-label', label);
  }
  paintApps();
  const list = card(head('apps-title', 'Your applications', el('a', { href: '#applications', text: 'Open tracker' })), 'apps-title',
    el('div', { class: 'c-filters', role: 'group', 'aria-label': 'Filter applications' }, buttons), listBody, more);

  // 7. Services, 8. weekly report, 9. contact.
  const services = servicesCard(progress);
  const weekly = reportCard(report);
  const contact = card(head('contact-title', 'Questions?'), 'contact-title',
    el('p', { class: 'd-sub', text: 'Message the team from your dashboard. We reply by email.' }),
    el('div', { class: 'c-contact' }, el('a', { class: 'button primary', href: '#support', text: 'Message the team' }),
      site?.whatsappUrl && /^https:\/\/wa\.me\/[1-9]\d{7,14}$/.test(site.whatsappUrl) ? el('a', { class: 'button secondary', href: site.whatsappUrl, target: '_blank', rel: 'noopener noreferrer', text: 'WhatsApp us' }) : null,
      el('a', { class: 'button secondary', href: '#services', text: 'Book a 1-on-1' })));

  root.removeAttribute('aria-busy');
  root.replaceChildren(header, changesCard(changesSince(apps, pending, progress.deliverables)) || '', approvals, kpis,
    el('div', { class: 'c-two' }, funnel, activity), list,
    el('div', { class: 'c-two' }, services, el('div', { class: 'c-home' }, weekly, contact)));
}

function goalBar(header, weekCount) {
  api('/api/search-preferences').then(({ preferences }) => {
    const goal = preferences?.weeklyGoal;
    if (!goal) return;
    const share = Math.min(100, Math.round((weekCount / goal) * 100));
    header.append(el('div', { class: 'd-goal' },
      el('div', { class: 'd-goal-row' }, el('span', { text: 'Weekly goal' }), el('span', { text: weekCount + ' of ' + goal })),
      el('div', { class: 'd-track', role: 'progressbar', 'aria-label': 'Weekly application goal', 'aria-valuemin': '0', 'aria-valuemax': String(goal), 'aria-valuenow': String(Math.min(weekCount, goal)) },
        el('span', { style: 'width:' + share + '%' }))));
  }).catch(() => {});
}

function kpi(label, value, base, lead = false, extra = '') {
  return el('div', { class: ['d-kpi', lead ? 'is-lead' : '', extra].filter(Boolean).join(' ') },
    el('dt', { text: label }), el('dd', {}, el('span', { class: 'd-num', text: value }), base ? el('span', { class: 'd-base', text: base }) : null));
}

function weekChart(weeks) {
  const width = 320, height = 150, pad = 22, max = Math.max(1, ...weeks.map((week) => week.count));
  const step = (width - 8) / weeks.length, barWidth = step * 0.62;
  const total = weeks.reduce((sum, week) => sum + week.count, 0);
  const best = weeks.reduce((a, b) => (b.count > a.count ? b : a));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height + pad}`);
  svg.setAttribute('class', 'd-chart');
  svg.setAttribute('role', 'img');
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
  const decide = (decision) => {
    const label = decision === 'approved' ? 'Approved: ' + match.role : 'Skipped: ' + match.role;
    withUndo(label, {
      apply: () => { row.hidden = true; updateApprovalCount(); },
      revert: () => { row.hidden = false; row.style.transform = ''; updateApprovalCount(); row.querySelector('button')?.focus(); },
      save: () => api('/api/matches/' + encodeURIComponent(match.id) + '/decision', { method: 'POST', data: { decision, cvVersionId: match.reviewCvId || '' } }),
      done: reloadSoon,
    });
  };
  const canDecide = user?.canManageAccount !== false;
  if (canDecide) {
    actions.append(
      el('button', { class: 'button primary', type: 'button', text: match.reviewCvId ? 'Approve role and CV' : 'Approve', onclick: () => decide('approved') }),
      el('button', { class: 'button secondary', type: 'button', text: 'Skip', onclick: () => decide('declined') }));
  }
  if (match.reviewCvId) actions.append(el('a', { class: 'd-link', href: '/api/cv/' + encodeURIComponent(match.reviewCvId), text: 'Review tailored CV' }));
  if (/^https:\/\//.test(match.url)) actions.append(el('a', { class: 'd-link', href: match.url, target: '_blank', rel: 'noopener noreferrer', text: 'Job advert' }));
  row.append(
    el('div', { class: 'd-row-main' },
      el('div', {}, el('h3', { text: match.role }), el('p', { text: [match.company, match.location].filter(Boolean).join(' · ') })),
      chip('shortlisted')),
    ...(match.notes ? [el('p', { class: 'd-row-note', text: match.notes })] : []), actions);
  if (canDecide) swipeable(row, decide);
  return row;
}

// Swipe right to approve, left to skip, on touch screens. The buttons do the same for mouse and keyboard.
function swipeable(row, decide) {
  let startX = 0, startY = 0, dx = 0, tracking = false;
  row.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || event.target.closest('a,button')) return;
    startX = event.clientX; startY = event.clientY; dx = 0; tracking = true;
  });
  row.addEventListener('pointermove', (event) => {
    if (!tracking) return;
    dx = event.clientX - startX;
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

function updateApprovalCount() {
  const left = root.querySelectorAll('.c-approval:not([hidden])').length;
  const count = byId('approve-count');
  if (count) count.textContent = plural(left, 'role');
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

function applicationRow(item, record, profile) {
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
    el('div', { class: 'd-row-main' },
      el('div', {}, el('h3', { text: item.role }), el('p', {}, item.company + (item.location ? ' · ' + item.location : '') + ' · ', last ? time(last.date) : '')),
      chip(stage)),
    Number.isFinite(item.atsScore) ? el('p', { class: 'd-score' }, el('span', { text: item.atsScore + '%' }), el('small', { text: 'CV match' })) : null,
    drawer);
}

function servicesCard(progress) {
  const rows = progress.deliverables.map((item) => el('li', {}, el('div', { class: 'c-service' },
    el('h3', { text: item.label, style: 'font:600 var(--text-base,16px)/1.3 var(--font)' }), chip(item.status, SERVICE),
    item.note || item.updatedAt ? el('p', {}, [item.note, item.updatedAt ? 'updated ' + dateLabel(item.updatedAt) : ''].filter(Boolean).join(' · ')) : null,
    item.fileUrl ? el('p', {}, el('a', { class: 'd-link', href: item.fileUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open file' })) : null)));
  const permission = progress.permission;
  const days = permission?.daysLeft;
  const visa = el('div', { class: 'd-card', style: 'background:var(--d-bg)' },
    el('h3', { class: 'd-sub', text: 'Permission to work (as you told us)' }),
    permission?.end ? el('p', {}, el('span', { class: 'c-big', text: days }), ' ', el('span', { text: 'days left on your ' + (permission.type || 'permission') })) :
      el('p', { class: 'd-sub' }, 'Add your permission end date in ', el('a', { href: '#services', text: 'My services' }), ' to plan around it.'),
    days != null && days <= 60 ? el('p', {}, chip('warn-days', { 'warn-days': ['Under 60 days', 'warn'] })) : null,
    el('p', { class: 'd-sub' }, 'Official sources: ', el('a', { href: 'https://www.irishimmigration.ie/', target: '_blank', rel: 'noopener noreferrer', text: 'Irish Immigration Service' }), ' · ',
      el('a', { href: 'https://www.gov.uk/browse/visas-immigration', target: '_blank', rel: 'noopener noreferrer', text: 'GOV.UK' })));
  const next = progress.sessions.find((session) => session.status === 'booked' && Date.parse(session.startsAt) > Date.now());
  const session = el('div', { class: 'd-card', style: 'background:var(--d-bg)' },
    el('h3', { class: 'd-sub', text: 'Next 1-on-1' }),
    next ? el('p', {}, el('strong', { text: when(next.startsAt) }), ' Irish time') : el('p', { class: 'd-sub', text: 'No session booked.' }),
    el('div', { class: 'd-actions' }, el('a', { class: next ? 'button secondary' : 'd-link', href: '#services', text: next ? 'Manage sessions' : 'Choose another time' })));
  if (!next && user?.canManageAccount !== false) quickBook(session);
  return card(head('services-home-title', 'My services', el('a', { href: '#services', text: 'Details' })), 'services-home-title',
    el('ul', { class: 'd-rows' }, rows), el('div', { class: 'd-grid', style: 'margin-top:16px' }, visa, session));
}

const when = (value) => new Date(value).toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });

// One tap books the next free 1-on-1 slot, with a few seconds to undo before it is sent.
function quickBook(box) {
  api('/api/sessions/slots').then(({ days }) => {
    const slot = (days || []).flatMap((day) => day.slots || []).find((item) => Date.parse(item.startsAt) > Date.now() + 3600000);
    if (!slot) return;
    const status = box.querySelector('p');
    const button = el('button', { class: 'button primary', type: 'button', text: 'Book ' + when(slot.startsAt) });
    button.addEventListener('click', () => withUndo('1-on-1 booked for ' + when(slot.startsAt), {
      apply: () => { button.hidden = true; status.replaceChildren(el('strong', { text: when(slot.startsAt) }), ' Irish time'); },
      revert: () => { button.hidden = false; status.className = 'd-sub'; status.textContent = 'No session booked.'; },
      save: () => api('/api/sessions', { method: 'POST', data: { startsAt: slot.startsAt } }),
      done: reloadSoon,
    }));
    box.querySelector('.d-actions')?.prepend(button);
    box.append(el('p', { class: 'd-sub', text: 'This is the next free slot. Pick another time if it does not suit.' }));
  }).catch(() => {});
}

function reportCard(report) {
  if (!report) return card(head('report-home-title', 'This week’s report'), 'report-home-title', empty('Report not available', 'Try again later or open the weekly report page.', el('a', { class: 'd-link', href: '#reports', text: 'Weekly report' })));
  const c = report.counts;
  const items = [['Shortlisted', c.matched], ['You approved', c.approved], ['Submitted', c.submitted], ['At interview', c.atInterview]];
  return el('section', { class: 'd-card c-report d-fade', 'aria-labelledby': 'report-home-title' },
    head('report-home-title', 'This week’s report', el('span', { class: 'd-sub', text: dateLabel(report.weekStart) + ' to ' + dateLabel(new Date(Date.parse(report.weekEnd) - DAY)) })),
    el('dl', {}, items.map(([label, value]) => el('div', {}, el('dt', { text: label }), el('dd', { text: value ?? 0 })))),
    el('div', { class: 'd-actions' }, el('a', { class: 'd-link', href: '/api/report/weekly', target: '_blank', rel: 'noopener', text: 'Open the full summary with next steps' })));
}

async function start() {
  if (!root) return;
  try { user = (await api('/api/session')).user; } catch { user = null; }
  if (!user) return;
  if (matchMedia('(pointer: coarse)').matches) pullToRefresh();
  load();
}

const workspace = byId('workspace');
if (workspace && !workspace.hidden) start();
else if (workspace) new MutationObserver((changes, observer) => { if (!workspace.hidden) { observer.disconnect(); start(); } }).observe(workspace, { attributes: true, attributeFilter: ['hidden'] });
