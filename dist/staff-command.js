// Founder command centre (owner only): KPIs, who is behind, today's actions, funnel and sources,
// the application pipeline across customers with filters and bulk status change, a per-customer drill-down,
// engine health, this week's bookings, the weekly mail run and recent activity.
// Uses existing founder routes plus the read-only /api/staff/overview. The server checks owner access on every call.
import { api, byId, dateLabel } from '/portal-shared.js';

const root = byId('command-centre');
const STATUS = { submitted: ['Submitted', 'info'], interview: ['Interview', 'warn'], offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'] };
const SERVICE = { not_started: ['Not started', 'muted'], in_progress: ['In progress', 'warn'], delivered: ['Delivered', 'good'] };
const STAGE = { shortlisted: 'Shortlisted', approved: 'Approved', submitted: 'Submitted', reply: 'Employer replied', interview: 'Interview', offer: 'Offer', rejected: 'Unsuccessful', withdrawn: 'Withdrawn' };
const DAY = 86400000;
let data = {};
const selected = new Set();
const filters = { status: '', customer: '', q: '' };

const el = (tag, attrs = {}, ...kids) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value; else if (key === 'text') element.textContent = value; else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return element;
};
const chip = (key, map = STATUS) => { const [label, tone] = map[key] || [key, 'muted']; return el('span', { class: 'd-chip', 'data-tone': tone, text: label }); };
const head = (id, title, extra) => el('div', { class: 'd-card-head' }, el('h2', { id, text: title }), extra || null);
const card = (id, title, extra, ...body) => el('section', { class: 'd-card', 'aria-labelledby': id }, head(id, title, extra), ...body);
const empty = (strong, text) => el('div', { class: 'd-empty' }, el('strong', { text: strong }), text ? el('span', { text }) : null);
const fmtTime = (value) => new Date(value).toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
const ago = (value) => {
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 1440) return Math.round(minutes / 60) + ' h ago';
  return dateLabel(value);
};

function kpi(label, value, base, cls = '') {
  return el('div', { class: 'd-kpi ' + cls }, el('dt', { text: label }), el('dd', {}, el('span', { class: 'd-num', text: value }), base ? el('span', { class: 'd-base', text: base }) : null));
}

function skeleton() {
  root.setAttribute('aria-busy', 'true');
  root.replaceChildren(el('dl', { class: 'd-kpis' }, ...Array.from({ length: 10 }, () => el('div', { class: 'd-kpi' }, el('span', { class: 'd-skel' }), el('span', { class: 'd-skel is-big' })))),
    el('div', { class: 'f-row' }, el('div', { class: 'd-card' }, el('span', { class: 'd-skel is-block' })), el('div', { class: 'd-card' }, el('span', { class: 'd-skel is-block' }))));
}

async function load() {
  skeleton();
  const settled = await Promise.allSettled([api('/api/staff/overview'), api('/api/staff/progress'), api('/api/staff/funnel'),
    api('/api/staff/application-service'), api('/api/staff/activity')]);
  const [overview, progress, funnel, engine, activity] = settled.map((result) => (result.status === 'fulfilled' ? result.value : null));
  if (!overview) {
    root.removeAttribute('aria-busy');
    const retry = el('button', { class: 'button secondary', type: 'button', text: 'Try again' });
    retry.addEventListener('click', load);
    root.replaceChildren(el('div', { class: 'd-error', role: 'alert' }, el('span', { text: settled[0].reason?.message || 'The command centre could not load.' }), retry));
    return;
  }
  data = { overview, progress, funnel, engine, activity: activity?.activity || [] };
  render();
}

function render() {
  const { overview, progress, funnel, engine, activity } = data;
  const t = overview.totals;
  const updated = el('span', { class: 'd-pill', text: 'Updated ' + new Date().toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' }) });
  const refresh = el('button', { class: 'button secondary compact', type: 'button', text: 'Refresh' });
  refresh.addEventListener('click', load);
  const top = el('div', { class: 'd-card-head', style: 'margin:0' }, el('h2', { id: 'cc-title', class: 'f-tools-title', style: 'margin:0', text: 'Command centre' }), el('div', { class: 'd-actions' }, updated, refresh));

  const kpis = el('dl', { class: 'd-kpis', 'aria-label': 'Key numbers' },
    kpi('Active customers', t.activeCustomers, 'with roles in 30 days', 'is-lead'),
    el('div', { class: 'd-kpi' }, el('dt', { text: 'Applications' }), el('dd', {}, el('div', { class: 'd-split' },
      el('span', {}, el('b', { text: t.applicationsToday }), 'today'), el('span', {}, el('b', { text: t.applicationsWeek }), '7 days'), el('span', {}, el('b', { text: t.applicationsMonth }), '30 days')))),
    kpi('Reply rate', t.replyRate == null ? '—' : t.replyRate + '%', t.replies + ' replies in 30 days'),
    kpi('Interviews', t.interviews, (t.offers || 0) + ' offers in 30 days'),
    kpi('New leads', t.newLeads, 'last 7 days'),
    kpi('Calls booked today', t.callsToday, 'intro calls and sessions'),
    kpi('Customers behind', progress ? progress.behind : '—', progress ? 'of ' + progress.customers.length : 'not loaded'),
    kpi('Approvals waiting', progress ? progress.customers.reduce((sum, row) => sum + (row.pendingReview || 0), 0) : '—', 'roles with customers'),
    kpi('Engine', engine ? (engine.health.issues.length ? engine.health.issues.length + ' issue' + (engine.health.issues.length === 1 ? '' : 's') : 'Healthy') : '—', engine?.health.lastRun ? 'last run ' + ago(engine.health.lastRun) : 'no run recorded'),
    kpi('Revenue', 'Not tracked', 'Placeholder. Payments are arranged manually.', 'is-placeholder'));

  root.removeAttribute('aria-busy');
  root.replaceChildren(top, kpis,
    el('div', { class: 'f-row' }, behindCard(progress), actionsCard(progress, funnel)),
    el('div', { class: 'f-row' }, funnelCard(funnel), sourcesCard(funnel)),
    pipelineCard(overview),
    el('div', { class: 'f-row is-3' }, engineCard(engine), weeklyCard(overview), activityCard(activity)),
    bookingsCard(overview));
}

function behindCard(progress) {
  if (!progress) return card('behind-title', 'Customers behind on their plan', null, empty('Progress did not load', 'Use Refresh to try again.'));
  const rows = progress.customers.map((row) => ({ ...row, gap: Math.max(0, (row.weeklyGoal || 0) - row.appliedThisWeek) }))
    .filter((row) => row.behind.length).sort((a, b) => b.gap - a.gap || b.pendingReview - a.pendingReview);
  return card('behind-title', 'Customers behind on their plan', el('span', { class: 'd-sub', text: 'Sorted by gap to weekly goal' }),
    rows.length ? el('ul', { class: 'd-rows' }, rows.map((row) => {
      const open = el('button', { class: 'button secondary compact', type: 'button', text: 'Open' });
      open.addEventListener('click', () => drill(row.id, row.email));
      const share = row.weeklyGoal ? Math.min(100, Math.round((row.appliedThisWeek / row.weeklyGoal) * 100)) : 0;
      return el('li', {},
        el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: row.name || row.email }), el('p', { text: row.behind.join(' · ') })), open),
        row.weeklyGoal ? el('div', { class: 'f-gap' },
          el('div', { class: 'd-track', role: 'img', 'aria-label': row.appliedThisWeek + ' of ' + row.weeklyGoal + ' applications this week' }, el('span', { style: 'width:' + share + '%' })),
          el('span', { class: 'd-sub', text: row.appliedThisWeek + ' of ' + row.weeklyGoal }), el('b', { text: row.gap ? '−' + row.gap : '0' })) : null);
    })) : empty('Everyone is on plan', 'No customer is below their weekly goal or waiting on approvals.'));
}

function actionsCard(progress, funnel) {
  const items = [];
  const approvals = progress ? progress.customers.filter((row) => row.pendingReview) : [];
  for (const row of approvals) items.push(['Approval', 'warn', row.pendingReview + ' role' + (row.pendingReview === 1 ? '' : 's') + ' waiting for ' + (row.name || row.email)]);
  for (const text of progress?.actions || []) items.push([/^Follow up/.test(text) ? 'Follow-up' : /^Finish/.test(text) ? 'Delivery' : /call|Session/i.test(text) ? 'Call' : 'Lead', /^Follow up/.test(text) ? 'info' : 'muted', text]);
  for (const item of funnel?.followUps || []) items.push([item.reason === 'No-show' ? 'No-show' : /quote/i.test(item.reason) ? 'Quote' : 'Lead', item.reason === 'No-show' ? 'bad' : 'warn', item.reason + ': ' + (item.name || item.email || '')]);
  for (const call of funnel?.callsAwaitingOutcome || []) items.push(['Outcome', 'warn', 'Record the outcome of the call with ' + (call.name || call.email || 'a lead')]);
  return card('actions-title', 'Today’s actions', el('span', { class: 'd-sub', text: items.length + ' open' }),
    items.length ? el('ul', { class: 'd-rows' }, items.slice(0, 12).map(([label, tone, text]) => el('li', {}, el('div', { class: 'd-row-main' }, el('p', { style: 'color:var(--ink)', text }), chip(label, { [label]: [label, tone] }))))) :
      empty('Nothing waiting today', 'Approvals, follow-ups, no-shows and quotes show here.'));
}

function funnelCard(funnel) {
  if (!funnel) return card('funnel-cc-title', 'Funnel, last 30 days', null, empty('Funnel did not load'));
  const steps = funnel.steps;
  const top = Math.max(1, ...steps.map((step) => step.total));
  return card('funnel-cc-title', 'Funnel, last 30 days', el('span', { class: 'd-sub', text: 'Anonymous step totals since ' + dateLabel(funnel.since) }),
    el('ol', { class: 'd-funnel', 'aria-label': steps.map((step) => step.label + ' ' + step.total).join(', ') }, steps.map((step, index) => el('li', { class: step.key === 'customers' ? 'is-key' : null },
      el('span', { text: step.label }), el('span', { class: 'd-bar', 'aria-hidden': 'true' }, el('span', { style: 'width:' + Math.round((step.total / top) * 100) + '%' })), el('b', { text: step.total }),
      index && steps[index - 1].total ? el('small', { text: Math.round((step.total / steps[index - 1].total) * 100) + '% of previous step' }) : null))));
}

function sourcesCard(funnel) {
  const sources = funnel?.sources || [];
  const top = Math.max(1, ...sources.map((row) => row.leads));
  return card('sources-title', 'Leads by source', el('span', { class: 'd-sub', text: '30 days' }),
    sources.length ? el('ol', { class: 'd-funnel' }, sources.map((row) => el('li', {}, el('span', { text: row.source }),
      el('span', { class: 'd-bar', 'aria-hidden': 'true' }, el('span', { style: 'width:' + Math.round((row.leads / top) * 100) + '%' })), el('b', { text: row.leads }),
      el('small', { text: row.customers + ' became customers' })))) : empty('No leads in 30 days'));
}

function pipelineCard(overview) {
  const customers = [...new Map(overview.pipeline.map((row) => [row.candidateId, row.email])).entries()];
  const status = el('select', { name: 'status' }, el('option', { value: '', text: 'All statuses' }), Object.entries(STATUS).map(([key, [label]]) => el('option', { value: key, text: label })));
  const customer = el('select', { name: 'customer' }, el('option', { value: '', text: 'All customers' }), customers.map(([id, email]) => el('option', { value: id, text: email })));
  const search = el('input', { type: 'search', name: 'q', placeholder: 'Company or role', maxlength: '120' });
  status.value = filters.status; customer.value = filters.customer; search.value = filters.q;
  const tbody = el('tbody');
  const count = el('span', { class: 'd-sub', role: 'status' });
  const bulkStatus = el('select', { 'aria-label': 'New status for selected applications' }, Object.entries(STATUS).map(([key, [label]]) => el('option', { value: key, text: label })));
  const apply = el('button', { class: 'button primary compact', type: 'button', text: 'Change status' });
  const clear = el('button', { class: 'button secondary compact', type: 'button', text: 'Clear selection' });
  const bulkInfo = el('span');
  const bulk = el('div', { class: 'd-bulk', hidden: true }, bulkInfo, bulkStatus, apply, clear);
  const feedback = el('p', { class: 'd-sub', role: 'status' });
  const all = el('input', { type: 'checkbox', 'aria-label': 'Select all shown applications' });

  const shown = () => overview.pipeline.filter((row) => (!filters.status || row.status === filters.status) && (!filters.customer || row.candidateId === filters.customer)
    && (!filters.q || (row.company + ' ' + row.role).toLowerCase().includes(filters.q.toLowerCase())));
  function paint() {
    const rows = shown();
    count.textContent = rows.length + ' of ' + overview.pipeline.length + ' applications';
    bulk.hidden = !selected.size;
    bulkInfo.textContent = selected.size + ' selected';
    all.checked = rows.length > 0 && rows.every((row) => selected.has(row.id));
    tbody.replaceChildren(...(rows.length ? rows.map((row) => {
      const box = el('input', { type: 'checkbox', 'aria-label': 'Select ' + row.role + ' at ' + row.company });
      box.checked = selected.has(row.id);
      box.addEventListener('change', () => { box.checked ? selected.add(row.id) : selected.delete(row.id); paint(); });
      const who = el('button', { class: 'd-linkish', type: 'button', text: row.email });
      who.addEventListener('click', () => drill(row.candidateId, row.email));
      const overdue = row.followUpOn && row.followUpOn <= overview.today && ['submitted', 'interview'].includes(row.status);
      return el('tr', { class: selected.has(row.id) ? 'is-selected' : null },
        el('td', {}, box), el('td', { class: 'd-who' }, who), el('td', {}, el('strong', { text: row.role }), el('br'), el('span', { class: 'd-sub', text: row.company })),
        el('td', {}, chip(row.status)), el('td', { text: row.submittedOn ? dateLabel(row.submittedOn) : '—' }),
        el('td', {}, row.followUpOn ? el('span', {}, dateLabel(row.followUpOn), overdue ? el('span', { class: 'd-chip', 'data-tone': 'warn', style: 'margin-left:6px', text: 'Due' }) : null) : '—'));
    }) : [el('tr', {}, el('td', { colspan: '6' }, empty('No applications match these filters')))]));
  }
  for (const [control, key] of [[status, 'status'], [customer, 'customer']]) control.addEventListener('change', () => { filters[key] = control.value; paint(); });
  search.addEventListener('input', () => { filters.q = search.value.trim(); paint(); });
  all.addEventListener('change', () => { for (const row of shown()) all.checked ? selected.add(row.id) : selected.delete(row.id); paint(); });
  clear.addEventListener('click', () => { selected.clear(); paint(); });
  apply.addEventListener('click', async () => {
    const rows = overview.pipeline.filter((row) => selected.has(row.id));
    if (!rows.length) return;
    apply.disabled = true;
    feedback.textContent = 'Saving ' + rows.length + '…';
    let saved = 0;
    const failed = [];
    for (const row of rows) {
      try {
        const result = await api('/api/staff/applications/' + encodeURIComponent(row.id), { method: 'PATCH', data: { status: bulkStatus.value, previousUpdatedAt: row.updatedAt } });
        const next = result.application || {};
        row.status = next.status || bulkStatus.value;
        if (next.updatedAt) row.updatedAt = next.updatedAt;
        saved++;
      } catch (error) { failed.push(row.role + ' (' + error.message + ')'); }
    }
    apply.disabled = false;
    selected.clear();
    feedback.textContent = 'Updated ' + saved + ' of ' + rows.length + '.' + (failed.length ? ' Not saved: ' + failed.join('; ') : '');
    paint();
  });
  paint();
  return el('section', { class: 'd-card', 'aria-labelledby': 'pipeline-title' }, head('pipeline-title', 'Application pipeline', count),
    el('div', { class: 'd-toolbar' }, el('label', {}, 'Status', status), el('label', {}, 'Customer', customer), el('label', {}, 'Search', search), el('span', { class: 'd-spacer' })),
    bulk, feedback,
    el('div', { class: 'd-table-wrap', style: 'max-height:520px' }, el('table', { class: 'd-table' },
      el('caption', { class: 'signup-trap', text: 'Applications across all customers, newest change first' }),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, all), ...['Customer', 'Role', 'Status', 'Submitted', 'Follow-up'].map((text) => el('th', { scope: 'col', text })))),
      tbody)));
}

function engineCard(engine) {
  if (!engine) return card('engine-title', 'Engine health', null, empty('Engine status did not load'));
  const h = engine.health;
  const integrations = Object.entries(engine.integrations || {});
  return card('engine-title', 'Engine health', el('span', { class: 'd-pill', 'data-state': h.issues.length ? 'warn' : null, text: h.issues.length ? 'Needs attention' : 'Healthy' }),
    el('ul', { class: 'd-health' },
      el('li', {}, el('span', { text: 'Last run' }), el('b', { text: h.lastRun ? ago(h.lastRun) : 'None recorded' })),
      el('li', {}, el('span', { text: 'Recent runs' }), el('b', { text: h.recentRuns.length })),
      el('li', {}, el('span', { text: 'Mail queue' }), el('b', { text: engine.email.pending + ' waiting · ' + engine.email.retrying + ' retrying' })),
      el('li', {}, el('span', { text: 'Failed mail' }), el('b', { text: h.failedEmail })),
      el('li', {}, el('span', { text: 'Unfinished work' }), el('b', { text: engine.unfinished })),
      el('li', {}, el('span', { text: 'Disconnected mailboxes' }), el('b', { text: h.disconnected })),
      el('li', {}, el('span', { text: 'Switches' }), el('b', { text: integrations.map(([key, on]) => key + (on ? ' on' : ' off')).join(', ') }))),
    h.issues.length ? el('ul', { class: 'd-rows', style: 'margin-top:12px' }, h.issues.map((issue) => el('li', {}, el('div', { class: 'd-row-main' }, el('p', { style: 'color:var(--ink)', text: issue }), chip('Issue', { Issue: ['Issue', 'warn'] }))))) : null,
    el('p', { class: 'd-sub', style: 'margin-top:12px' }, el('a', { class: 'd-link', href: '#service-operations', text: 'Open application service controls' })));
}

function weeklyCard(overview) {
  const w = overview.weekly;
  return card('weekly-title', 'Weekly report run', null,
    el('ul', { class: 'd-health' },
      el('li', {}, el('span', { text: 'Last weekly email sent' }), el('b', { text: w.lastSent ? fmtTime(w.lastSent) : 'None recorded' })),
      el('li', {}, el('span', { text: 'Waiting to send' }), el('b', { text: w.pending }))),
    el('p', { class: 'd-sub', style: 'margin-top:12px', text: 'Customers can open their summary any time from their dashboard.' }));
}

function activityCard(activity) {
  return card('feed-title', 'Recent activity', null,
    activity.length ? el('ul', { class: 'd-feed' }, activity.slice(0, 8).map((item) => el('li', {},
      el('span', { class: 'd-avatar', 'aria-hidden': 'true', text: (item.actorEmail || '?').slice(0, 1) }),
      el('span', { text: item.action + (item.subjectId ? ' · ' + item.subjectId : '') }), el('time', { datetime: item.occurredAt, text: ago(item.occurredAt) })))) :
      empty('No activity yet'));
}

function bookingsCard(overview) {
  const start = Date.parse(overview.today + 'T00:00:00Z');
  const days = Array.from({ length: 7 }, (_, index) => new Date(start + index * DAY));
  const dayKey = (value) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
  return card('bookings-title', 'Bookings, next 7 days', el('span', { class: 'd-sub', text: overview.bookings.length + ' booked' }),
    el('div', { class: 'd-week' }, days.map((date, index) => {
      const key = date.toISOString().slice(0, 10);
      const events = overview.bookings.filter((item) => dayKey(item.startsAt) === key);
      return el('section', { class: 'd-day' + (index === 0 ? ' is-today' : ''), 'aria-label': date.toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }) },
        el('h3', { text: (index === 0 ? 'Today · ' : '') + date.toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }) }),
        events.length ? events.map((item) => el('div', { class: 'd-event', 'data-kind': item.kind === 'session' ? 'session' : 'intro' },
          el('b', { text: new Date(item.startsAt).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' }) + ' ' + (item.kind === 'session' ? 'Session' : 'Intro call') }),
          el('span', { text: item.name }), item.status !== 'booked' ? el('span', { class: 'd-sub', text: item.status.replace('_', ' ') }) : null)) : el('span', { class: 'd-sub', text: 'Free' }));
    })));
}

// Per-customer drill-down in a side panel. Escape or the close button returns focus to where it came from.
const panel = el('aside', { class: 'f-drill dash', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'drill-title', tabindex: '-1' });
const scrim = el('div', { class: 'f-scrim', hidden: true });
let returnFocus = null;
function closeDrill() { panel.hidden = true; scrim.hidden = true; returnFocus?.focus(); }
scrim.addEventListener('click', closeDrill);
panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeDrill(); });

async function drill(id, email) {
  returnFocus = document.activeElement;
  const close = el('button', { class: 'button secondary compact', type: 'button', text: 'Close' });
  close.addEventListener('click', closeDrill);
  panel.replaceChildren(el('div', { class: 'f-drill-head' }, el('div', {}, el('p', { class: 'd-sub', text: 'Customer' }), el('h2', { id: 'drill-title', text: email })), close),
    el('span', { class: 'd-skel is-block' }));
  panel.hidden = false; scrim.hidden = false; panel.focus();
  try {
    const detail = await api('/api/staff/candidates/' + encodeURIComponent(id) + '/progress');
    const row = data.progress?.customers.find((item) => item.id === id);
    const tools = el('button', { class: 'button primary compact', type: 'button', text: 'Open full candidate tools' });
    tools.addEventListener('click', () => {
      closeDrill();
      const select = byId('candidate-select');
      if (select && [...select.options].some((option) => option.value === id)) { select.value = id; select.dispatchEvent(new Event('change', { bubbles: true })); }
      byId('candidates')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    const p = detail.permission;
    panel.replaceChildren(panel.firstChild,
      el('section', {}, el('h3', { text: 'Profile' }), el('ul', { class: 'd-health' },
        el('li', {}, el('span', { text: 'Name' }), el('b', { text: row?.name || '—' })),
        el('li', {}, el('span', { text: 'This week' }), el('b', { text: row ? row.appliedThisWeek + ' of ' + (row.weeklyGoal || '—') : '—' })),
        el('li', {}, el('span', { text: 'Waiting for approval' }), el('b', { text: row?.pendingReview ?? '—' })),
        el('li', {}, el('span', { text: 'Average CV match' }), el('b', { text: row?.atsAverage != null ? row.atsAverage + '%' : '—' })),
        el('li', {}, el('span', { text: 'Permission (self-declared)' }), el('b', { text: p?.end ? (p.type || 'Permission') + ' · ' + p.daysLeft + ' days left' : 'Not given' })))),
      el('section', {}, el('h3', { text: 'Deliverables' }), el('ul', { class: 'd-rows' }, detail.deliverables.map((item) => el('li', {}, el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: item.label }), item.note ? el('p', { text: item.note }) : null), chip(item.status, SERVICE)))))),
      el('section', {}, el('h3', { text: 'Applications and timeline' }), detail.applications.length ? el('ul', { class: 'd-rows' }, detail.applications.map((item) => el('li', {},
        el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: item.role }), el('p', { text: item.company + (Number.isFinite(item.atsScore) ? ' · CV match ' + item.atsScore + '%' : '') })), el('span', { class: 'd-chip', text: STAGE[item.stage] || item.stage })),
        el('ol', { class: 'd-timeline' }, item.timeline.map((step) => el('li', {}, el('span', { text: STAGE[step.stage] || step.stage }), el('time', { datetime: step.date, text: dateLabel(step.date) }))))))) : empty('No applications yet')),
      el('section', {}, el('h3', { text: 'Sessions' }), detail.sessions.length ? el('ul', { class: 'd-rows' }, detail.sessions.map((s) => el('li', { text: fmtTime(s.startsAt) + ' · ' + s.status }))) : el('p', { class: 'd-sub', text: 'No sessions booked' })),
      el('section', {}, el('div', { class: 'd-actions' }, tools, el('a', { class: 'd-link', href: '/api/staff/candidates/' + encodeURIComponent(id) + '/weekly', target: '_blank', rel: 'noopener', text: 'Weekly summary' }))));
  } catch (error) {
    panel.replaceChildren(panel.firstChild, el('div', { class: 'd-error', role: 'alert', text: error.message }));
  }
}

async function start() {
  if (!root) return;
  let user;
  try { user = (await api('/api/session')).user; } catch { return; }
  if (!user?.isOwner) return;
  root.hidden = false;
  document.body.append(scrim, panel);
  load();
}
start();
