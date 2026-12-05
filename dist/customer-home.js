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
    if (key === 'class') element.className = value; else if (key === 'text') element.textContent = value; else element.setAttribute(key, value === true ? '' : value);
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

async function load() {
  skeleton();
  try {
    const [progress, matches, applications, report, profile, site] = await Promise.all([
      api('/api/progress'), api('/api/matches'), allApplications(), api('/api/report').catch(() => null),
      api('/api/profile').catch(() => null), fetch('/api/site-info').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    render({ progress, matches: matches.matches, applications, report: report?.report, profile: profile?.profile, site });
  } catch (error) {
    failed(error.message);
  }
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
  const approvals = card(head('approve-title', 'Needs your approval', pending.length ? el('span', { class: 'd-sub', text: plural(pending.length, 'role') }) : null), 'approve-title',
    pending.length ? el('ul', { class: 'd-rows' }, pending.slice(0, 5).map(approvalRow)) :
      empty('Nothing to approve right now', 'New roles from the team appear here first.'));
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
  const sorted = apps.filter((item) => item.stage !== 'shortlisted').sort((a, b) => (Date.parse(b.timeline.at(-1)?.date) || 0) - (Date.parse(a.timeline.at(-1)?.date) || 0));
  const list = card(head('apps-title', 'Your applications', el('a', { href: '#applications', text: 'Open tracker' })), 'apps-title',
    sorted.length ? el('ul', { class: 'd-rows' }, sorted.slice(0, 8).map((item) => applicationRow(item, byMatch.get(item.id)))) :
      empty('No applications yet', 'Approve a role above and the team prepares your tailored CV.'));
  if (sorted.length > 8) list.append(el('p', { class: 'd-sub' }, el('a', { class: 'd-link', href: '#applications', text: 'See all ' + sorted.length + ' applications' })));

  // 7. Services, 8. weekly report, 9. contact.
  const services = servicesCard(progress);
  const weekly = reportCard(report);
  const contact = card(head('contact-title', 'Questions?'), 'contact-title',
    el('p', { class: 'd-sub', text: 'Message the team from your dashboard. We reply by email.' }),
    el('div', { class: 'c-contact' }, el('a', { class: 'button primary', href: '#support', text: 'Message the team' }),
      site?.whatsappUrl && /^https:\/\/wa\.me\/[1-9]\d{7,14}$/.test(site.whatsappUrl) ? el('a', { class: 'button secondary', href: site.whatsappUrl, target: '_blank', rel: 'noopener noreferrer', text: 'WhatsApp us' }) : null,
      el('a', { class: 'button secondary', href: '#services', text: 'Book a 1-on-1' })));

  root.removeAttribute('aria-busy');
  root.replaceChildren(header, approvals, kpis,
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

function approvalRow(match) {
  const feedback = el('p', { class: 'd-sub', role: 'status' });
  const actions = el('div', { class: 'd-actions' });
  const decide = async (decision, buttonEl) => {
    for (const control of actions.querySelectorAll('button')) control.disabled = true;
    buttonEl.textContent = decision === 'approved' ? 'Approving…' : 'Skipping…';
    try {
      await api('/api/matches/' + encodeURIComponent(match.id) + '/decision', { method: 'POST', data: { decision, cvVersionId: match.reviewCvId || '' } });
      feedback.textContent = decision === 'approved' ? 'Approved. The team takes it from here.' : 'Skipped.';
      byId('refresh-dashboard')?.click();
      setTimeout(load, 600);
    } catch (error) {
      feedback.textContent = error.message;
      for (const control of actions.querySelectorAll('button')) control.disabled = false;
      buttonEl.textContent = decision === 'approved' ? 'Approve' : 'Skip';
    }
  };
  if (user?.canManageAccount !== false) {
    const approve = el('button', { class: 'button primary', type: 'button', text: match.reviewCvId ? 'Approve role and CV' : 'Approve' });
    const skip = el('button', { class: 'button secondary', type: 'button', text: 'Skip' });
    approve.addEventListener('click', () => decide('approved', approve));
    skip.addEventListener('click', () => decide('declined', skip));
    actions.append(approve, skip);
  }
  if (match.reviewCvId) actions.append(el('a', { class: 'd-link', href: '/api/cv/' + encodeURIComponent(match.reviewCvId), text: 'Review tailored CV' }));
  if (/^https:\/\//.test(match.url)) actions.append(el('a', { class: 'd-link', href: match.url, target: '_blank', rel: 'noopener noreferrer', text: 'Job advert' }));
  return el('li', {},
    el('div', { class: 'd-row-main' },
      el('div', {}, el('h3', { text: match.role }), el('p', { text: [match.company, match.location].filter(Boolean).join(' · ') })),
      chip('shortlisted')),
    match.notes ? el('p', { class: 'd-row-note', text: match.notes }) : null, actions, feedback);
}

function applicationRow(item, record) {
  const stage = item.stage;
  const last = item.timeline.at(-1);
  const drawer = el('details', { class: 'd-drawer' }, el('summary', { text: 'Timeline and CV' }),
    el('div', { class: 'd-drawer-body' },
      el('ol', { class: 'd-timeline', 'aria-label': 'Timeline for ' + item.role }, item.timeline.map((step) => el('li', {}, el('span', { text: STAGE[step.stage]?.[0] || step.stage }), time(step.date)))),
      item.atsMissing?.length ? el('p', { class: 'd-sub', text: 'Not found in the tailored CV: ' + item.atsMissing.join(', ') }) : null,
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
    next ? el('p', {}, el('strong', { text: new Date(next.startsAt).toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' }) }), ' Irish time') : el('p', { class: 'd-sub', text: 'No session booked.' }),
    el('a', { class: 'button secondary', href: '#services', text: next ? 'Manage sessions' : 'Book a 1-on-1' }));
  return card(head('services-home-title', 'My services', el('a', { href: '#services', text: 'Details' })), 'services-home-title',
    el('ul', { class: 'd-rows' }, rows), el('div', { class: 'd-grid', style: 'margin-top:16px' }, visa, session));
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
  load();
}

const workspace = byId('workspace');
if (workspace && !workspace.hidden) start();
else if (workspace) new MutationObserver((changes, observer) => { if (!workspace.hidden) { observer.disconnect(); start(); } }).observe(workspace, { attributes: true, attributeFilter: ['hidden'] });
