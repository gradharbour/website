// Operations command centre (owner and admins): the Today view (KPIs, today's actions, who is behind, recent
// activity, bookings), the Pipeline view (applications across customers) and engine health in the Engine view,
// plus a per-customer drill-down.
// Convenience layer: command palette (Ctrl/Cmd+K), keyboard shortcuts with a "?" sheet, saved views,
// inline edits, bulk changes, per-row quick actions, an undo toast for every change, filters kept in the URL,
// auto-refresh every 60 s with a pause toggle, and CSV export of the current view.
// Every write goes through existing owner-guarded routes; the server checks access on every call.
import { api, byId, dateLabel } from '/portal-shared.js';
import { bindTips, clickable, openSheet, closeSheet, sheetIsOpen } from '/dash-detail.js';
import { draggable, dropTarget } from '/staff-crm-kit.js';
import { showViewFor } from '/staff-views.js';
import { accessSection, accessReady } from '/staff-access.js';

const root = byId('command-centre');
const pipelineRoot = byId('pipeline-root');
const engineRoot = byId('engine-root');
const STATUS = { submitted: ['Submitted', 'info'], interview: ['Interview', 'warn'], offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'] };
const SERVICE = { not_started: ['Not started', 'muted'], in_progress: ['In progress', 'warn'], delivered: ['Delivered', 'good'] };
const STAGE = { shortlisted: 'Shortlisted', approved: 'Approved', declined: 'Declined', closed: 'Job closed', submitted: 'Submitted', reply: 'Employer replied', interview: 'Interview', offer: 'Offer', rejected: 'Unsuccessful', withdrawn: 'Withdrawn' };
const DAY = 86400000;
const REFRESH_MS = 60000;
const UNDO_MS = 6000;
const PRESET_VIEWS = [
  { name: 'All applications', filters: {} },
  { name: 'Follow-ups due', filters: { due: '1' } },
  { name: 'Interviews', filters: { status: 'interview' } },
  { name: 'Offers', filters: { status: 'offer' } },
  { name: 'Submitted, no reply yet', filters: { status: 'submitted' } },
];
let data = {};
let loadedAt = 0;
let paused = localStorage.getItem('gh-cc-paused') === '1';
let cursor = -1;
const selected = new Set();
const filters = readFilters();
let pipelineApi = null;
let pipelineLayout = 'table';

const el = (tag, attrs = {}, ...kids) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value; else if (key === 'text') element.textContent = value;
    else if (key === 'style') for (const [name, setting] of Object.entries(value)) element.style.setProperty(name, String(setting));
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value); else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return element;
};
const chip = (key, map = STATUS) => { const [label, tone] = map[key] || [key, 'muted']; return el('span', { class: 'd-chip', 'data-tone': tone, text: label }); };
// A CV's score is either ATS Hound's score out of 100 (Apply Desk agents) or the share of the advert's listed
// requirements found in the CV (the application engine). The label says which, so the two are never read as one number.
const ATS_KIND = { 'ats-hound': ['ATS', 'ATS Hound score out of 100', 'ATS Hound (out of 100)'],
  requirements: ['Match', 'Share of the advert’s listed requirements found in the CV', 'Requirements found (%)'] };
const scoreText = (score, kind) => (ATS_KIND[kind]?.[0] || 'Score') + ' ' + score + (kind === 'requirements' ? '%' : '');
// ATS Hound: green at the target (85), amber from the floor (60) to 84, red under the floor. A requirements match (%) keeps 80 and 65.
const atsTone = (score, kind) => kind === 'requirements' ? (score >= 80 ? 'good' : score >= 65 ? 'warn' : 'bad') : score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad';
const scoreChip = (score, kind) => Number.isFinite(score)
  ? el('span', { class: 'd-chip', 'data-tone': atsTone(score, kind), text: scoreText(score, kind) }) : null;
const coverText = (value) => value === 1 ? 'Sent' : value === 0 ? 'Not sent' : 'Not recorded';
const head = (id, title, extra) => el('div', { class: 'd-card-head' }, el('h2', { id, text: title }), extra || null);
const card = (id, title, extra, ...body) => el('section', { class: 'd-card', id: 'cc-' + id.replace('-title', ''), 'aria-labelledby': id, tabindex: '-1' }, head(id, title, extra), ...body);
const empty = (strong, text) => el('div', { class: 'd-empty' }, el('strong', { text: strong }), text ? el('span', { text }) : null);
const fmtTime = (value) => new Date(value).toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
const isoDay = (offset = 0) => new Date(Date.parse((data.overview?.today || new Date().toISOString().slice(0, 10)) + 'T12:00:00Z') + offset * DAY).toISOString().slice(0, 10);
const ago = (value) => {
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 1440) return Math.round(minutes / 60) + ' h ago';
  return dateLabel(value);
};
const typing = (target) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName));
const firstName = (row) => (row.name || '').split(' ')[0] || 'there';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- URL state ----------
function readFilters() {
  const params = new URLSearchParams(location.search);
  return { status: params.get('status') || '', customer: params.get('customer') || '', q: params.get('q') || '', due: params.get('due') || '' };
}
function writeFilters() {
  const params = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(filters)) value ? params.set(key, value) : params.delete(key);
  const query = params.toString();
  history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + location.hash);
}

// ---------- Undo toast: every change waits a few seconds before it is saved ----------
const toastRegion = el('div', { class: 'd-toasts', role: 'status', 'aria-live': 'polite' });
const pending = new Set();
function withUndo(message, { apply, revert, save }) {
  apply();
  const entry = { done: false };
  const undo = el('button', { type: 'button', class: 'd-toast-undo', text: 'Undo' });
  const toast = el('div', { class: 'd-toast' }, el('span', { text: message }), undo);
  const finish = async () => {
    if (entry.done) return;
    entry.done = true; pending.delete(entry); clearTimeout(entry.timer);
    undo.remove();
    try { await save(); toast.firstChild.textContent = message + ' · saved'; }
    catch (error) { revert(error.rows); toast.classList.add('is-error'); toast.firstChild.textContent = 'Not saved: ' + error.message; }
    setTimeout(() => toast.remove(), 3000);
  };
  entry.flush = finish;
  undo.addEventListener('click', () => {
    if (entry.done) return;
    entry.done = true; pending.delete(entry); clearTimeout(entry.timer);
    revert(); toast.remove(); announce('Undone: ' + message);
  });
  entry.timer = setTimeout(finish, UNDO_MS);
  pending.add(entry);
  toastRegion.append(toast);
  while (toastRegion.children.length > 4) toastRegion.firstChild.remove();
}
function announce(text) {
  const note = el('div', { class: 'd-toast' }, el('span', { text }));
  toastRegion.append(note);
  setTimeout(() => note.remove(), 2500);
}
// Leaving the page saves anything still inside its undo window.
addEventListener('pagehide', () => { for (const entry of [...pending]) entry.flush(); });

// One PATCH at a time per application, so each save carries the latest updatedAt token.
const queues = new Map();
function patchApplication(row, changes) {
  const run = async () => {
    const result = await api('/api/staff/applications/' + encodeURIComponent(row.id), { method: 'PATCH', data: {
      status: changes.status ?? row.savedStatus ?? row.status, ...('notes' in changes ? { notes: changes.notes } : {}),
      ...('followUpOn' in changes ? { followUpOn: changes.followUpOn } : {}), previousUpdatedAt: row.updatedAt } });
    const next = result.application || {};
    row.updatedAt = next.updatedAt || row.updatedAt;
    row.savedStatus = next.status || row.status;
  };
  const chain = (queues.get(row.id) || Promise.resolve()).then(run, run);
  queues.set(row.id, chain.catch(() => {}));
  return chain;
}

// Change one or more rows with an undo window. `changes` is { status?, notes?, followUpOn? }.
function changeRows(rows, changes, message) {
  if (!rows.length) return;
  const before = rows.map((row) => ({ row, status: row.status, notes: row.notes, followUpOn: row.followUpOn }));
  withUndo(message, {
    apply: () => { for (const row of rows) Object.assign(row, changes); pipelineApi?.paint(); },
    // only: the rows to put back (a save that failed for some rows); without it, every row (Undo).
    revert: (only) => {
      for (const item of before) if (!only || only.has(item.row)) Object.assign(item.row, { status: item.status, notes: item.notes, followUpOn: item.followUpOn });
      pipelineApi?.paint();
    },
    save: async () => {
      const failed = [];
      for (const row of rows) { try { await patchApplication(row, changes); } catch (error) { failed.push([row, row.role + ': ' + error.message]); } }
      if (failed.length) {
        // The rows that saved keep the change; only the others go back.
        const error = new Error(failed.map(([, text]) => text).join('; '));
        error.rows = new Set(failed.map(([row]) => row));
        // Show what changed meanwhile (say, a teammate's edit), unless another change still waits for its undo.
        setTimeout(() => { if (!pending.size) load({ quiet: true }); }, 0);
        throw error;
      }
    },
  });
}

// ---------- Loading ----------
function skeleton() {
  const tiles = (count, cls) => el('dl', { class: 'd-kpis ' + cls }, ...Array.from({ length: count }, () => el('div', { class: 'd-kpi' }, el('span', { class: 'd-skel' }), el('span', { class: 'd-skel is-big' }))));
  const block = () => el('div', { class: 'd-card' }, el('span', { class: 'd-skel is-block' }));
  root.setAttribute('aria-busy', 'true');
  root.replaceChildren(el('div', { class: 's-band' }, tiles(4, 's-hero'), tiles(6, 's-ops')), el('div', { class: 'f-row is-3' }, block(), block(), block()));
  pipelineRoot?.replaceChildren(block());
  engineRoot?.replaceChildren(block());
}

async function load({ quiet = false } = {}) {
  if (!quiet) skeleton();
  const settled = await Promise.allSettled([api('/api/staff/overview'), api('/api/staff/progress'), api('/api/staff/funnel'),
    api('/api/staff/application-service'), api('/api/staff/activity'), api('/api/staff/leads')]);
  const [overview, progress, funnel, engine, activity, leads] = settled.map((result) => (result.status === 'fulfilled' ? result.value : null));
  if (!overview) {
    if (quiet) { loadedAt = Date.now(); setStamp('Refresh failed. Trying again in 60 s'); return; }
    root.removeAttribute('aria-busy');
    const failure = () => el('div', { class: 'd-error', role: 'alert' }, el('span', { text: settled[0].reason?.message || 'The command centre could not load.' }),
      el('button', { class: 'button secondary', type: 'button', text: 'Try again', onclick: () => load() }));
    root.replaceChildren(failure());
    pipelineRoot?.replaceChildren(failure());
    engineRoot?.replaceChildren(failure());
    return;
  }
  for (const row of overview.pipeline) row.savedStatus = row.status;
  data = { overview, progress, funnel, engine, activity: activity?.activity || [], leads: leads?.leads || [] };
  loadedAt = Date.now();
  const focusId = document.activeElement?.id;
  const scroll = byId('cc-pipeline-scroll')?.scrollTop;
  render();
  if (scroll) byId('cc-pipeline-scroll').scrollTop = scroll;
  if (focusId) byId(focusId)?.focus({ preventScroll: true });
}

// Auto-refresh skips a cycle while something is being edited, a change waits for undo or a panel is open.
let stampNode = null;
function setStamp(text) { if (stampNode) stampNode.textContent = text; }
setInterval(() => {
  if (!loadedAt || !stampNode) return;
  const seconds = Math.round((Date.now() - loadedAt) / 1000);
  if (!stampNode.textContent.startsWith('Refresh failed') || seconds > 5) setStamp((paused ? 'Paused · ' : '') + 'Updated ' + (seconds < 60 ? seconds + ' s' : Math.round(seconds / 60) + ' min') + ' ago');
  const busy = pending.size || typing(document.activeElement) || !panel.hidden || sheetIsOpen() || document.querySelector('dialog[open]') || document.hidden;
  if (!paused && !busy && Date.now() - loadedAt >= REFRESH_MS) load({ quiet: true });
}, 1000);

// A KPI tile: hover or focus explains the number; a click or Enter jumps to the list behind it.
function kpi(label, value, base, cls = '', opts = {}) {
  const tile = el('div', { class: 'd-kpi ' + cls, 'data-tip': opts.tip || null }, el('dt', { text: label }), el('dd', {}, el('span', { class: 'd-num', text: value }), base ? el('span', { class: 'd-base', text: base }) : null));
  if (opts.open) clickable(tile, opts.open, label + ': ' + value + '. ' + (opts.action || 'Show details'));
  else if (opts.tip) tile.tabIndex = 0;
  return tile;
}

// Active customers in a side sheet: this week against goal and approvals waiting. Each row opens the customer.
function customersSheet(progress) {
  const rows = [...(progress?.customers || [])].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  openSheet({ kicker: rows.length + ' customer' + (rows.length === 1 ? '' : 's'), title: 'Active customers', body: rows.length ? el('ul', { class: 'd-rows' }, rows.map((row) => clickable(el('li', {},
    el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: row.name || row.email }), el('p', { text: (row.weeklyGoal ? row.appliedThisWeek + ' of ' + row.weeklyGoal + ' this week' : row.appliedThisWeek + ' this week') + (row.pendingReview ? ' · ' + row.pendingReview + ' to approve' : '') })),
      row.behind.length ? chip('Behind', { Behind: ['Behind', 'warn'] }) : chip('On plan', { 'On plan': ['On plan', 'good'] }))),
  () => { closeSheet(); drill(row.id, row.email); }, 'Open ' + (row.name || row.email)))) : empty('No customers yet') });
}

function render() {
  const { overview, progress, funnel, engine, activity } = data;
  const t = overview.totals;
  stampNode = el('span', { class: 'd-pill', text: 'Updated just now' });
  const pause = el('button', { class: 'button secondary compact', id: 'cc-pause', type: 'button', 'aria-pressed': String(paused), 'aria-label': paused ? 'Resume auto-refresh' : 'Pause auto-refresh', 'data-tip': 'Auto-refresh every 60 s (p)', text: paused ? 'Resume' : 'Pause', onclick: () => togglePause() });
  const day = new Date(Date.parse(overview.today + 'T12:00:00Z')).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const top = el('div', { class: 'd-card-head f-cc-head' },
    el('h2', { id: 'cc-title', class: 'f-tools-title' }, 'Today ', el('span', { class: 'd-sub', text: day })),
    el('div', { class: 'd-actions' }, stampNode, pause,
      el('a', { class: 'button secondary compact', href: '#operations-reporting', text: 'Reports' }),
      el('button', { class: 'button secondary compact', id: 'cc-refresh', type: 'button', text: 'Refresh', 'data-tip': 'Refresh (r)', onclick: () => load({ quiet: true }) })));

  const issues = engine ? engine.health.issues.length : 0;
  const approvals = progress ? progress.customers.reduce((sum, row) => sum + (row.pendingReview || 0), 0) : null;
  const hero = el('dl', { class: 'd-kpis s-hero', 'aria-label': 'Results' },
    clickable(el('div', { class: 'd-kpi is-lead', 'data-tip': 'Applications submitted: ' + t.applicationsToday + ' today, ' + t.applicationsWeek + ' this week (since Monday), ' + t.applicationsMonth + ' in 30 days. Click for the pipeline.' }, el('dt', { text: 'Applications sent' }), el('dd', {}, el('div', { class: 'd-split' },
      el('span', {}, el('b', { text: t.applicationsToday }), 'today'), el('span', {}, el('b', { text: t.applicationsWeek }), 'this week'), el('span', {}, el('b', { text: t.applicationsMonth }), '30 days')))),
    () => setFilters({}, true), 'Applications: ' + t.applicationsToday + ' today, ' + t.applicationsWeek + ' this week since Monday, ' + t.applicationsMonth + ' in 30 days. Open the pipeline'),
    kpi('Reply rate', t.replyRate == null ? '—' : t.replyRate + '%', t.replies + ' replies · 30 days', '', { tip: t.replies + ' employer replies in the last 30 days' + (t.replyRate == null ? '.' : ', a ' + t.replyRate + '% reply rate.') + ' Click for submitted applications still waiting.', open: () => setFilters({ status: 'submitted' }, true), action: 'Show submitted applications' }),
    kpi('Interviews', t.interviews, '30 days', '', { tip: t.interviews + ' interviews in the last 30 days. Click to filter the pipeline.', open: () => setFilters({ status: 'interview' }, true), action: 'Filter the pipeline to interviews' }),
    kpi('Offers', t.offers || 0, '30 days', '', { tip: (t.offers || 0) + ' offers in the last 30 days. Click to filter the pipeline.', open: () => setFilters({ status: 'offer' }, true), action: 'Filter the pipeline to offers' }));
  const ops = el('dl', { class: 'd-kpis s-ops', 'aria-label': 'Work waiting' },
    kpi('Active customers', t.activeCustomers, null, '', { tip: t.activeCustomers + ' customers with roles in the last 30 days. Click for the list.', open: () => customersSheet(progress), action: 'Show the list' }),
    kpi('Approvals waiting', approvals ?? '—', null, approvals ? 'is-warn' : '', progress ? { tip: approvals + ' roles shortlisted and waiting for the team to decide. A named person checks each application. Click for today’s actions.', open: () => goTo('actions'), action: 'Go to today’s actions' } : {}),
    kpi('Behind plan', progress ? progress.behind + ' of ' + progress.onPlan : '—', null, progress?.behind ? 'is-warn' : '', progress ? { tip: progress.behind + ' of ' + progress.onPlan + ' paying customers are below their weekly goal or have roles waiting. Click for the list.', open: () => goTo('customers'), action: 'Go to customers behind' } : {}),
    kpi('New leads · 7 days', t.newLeads, null, '', { tip: t.newLeads + ' new leads in the last 7 days. Click for leads.', open: () => leadsFrom('7d'), action: 'Go to leads' }),
    kpi('Calls today', t.callsToday, null, '', { tip: t.callsToday + ' intro calls and 1-on-1 sessions today. Click for the week.', open: () => goTo('bookings'), action: 'Go to bookings' }),
    kpi('Engine', engine ? (issues ? issues + ' issue' + (issues === 1 ? '' : 's') : 'Healthy') : '—', null, issues ? 'is-warn' : '', engine ? { tip: (issues ? engine.health.issues.join(' · ') : 'No open issues.') + ' Last run ' + (engine.health.lastRun ? ago(engine.health.lastRun) : 'not recorded') + '. Click for the engine.', open: () => goTo('engine'), action: 'Go to the engine' } : {}));

  root.removeAttribute('aria-busy');
  root.replaceChildren(top, el('div', { class: 's-band' }, hero, ops),
    el('div', { class: 'f-row is-3' }, actionsCard(progress, funnel), behindCard(progress), activityCard(activity)),
    bookingsCard(overview));
  pipelineRoot?.replaceChildren(pipelineCard(overview));
  engineRoot?.replaceChildren(engineCard(engine), weeklyCard(overview));
}

function togglePause() {
  paused = !paused;
  localStorage.setItem('gh-cc-paused', paused ? '1' : '0');
  const control = byId('cc-pause');
  if (control) { control.setAttribute('aria-pressed', String(paused)); control.setAttribute('aria-label', paused ? 'Resume auto-refresh' : 'Pause auto-refresh'); control.textContent = paused ? 'Resume' : 'Pause'; }
  announce(paused ? 'Auto-refresh paused' : 'Auto-refresh every 60 s');
}

function behindCard(progress) {
  if (!progress) return card('behind-title', 'Customers behind on their plan', null, empty('Progress did not load', 'Use Refresh to try again.'));
  const rows = progress.customers.map((row) => ({ ...row, gap: Math.max(0, (row.weeklyGoal || 0) - row.appliedThisWeek) }))
    .filter((row) => row.onPlan && row.behind.length).sort((a, b) => b.gap - a.gap || b.pendingReview - a.pendingReview);
  return card('behind-title', 'Customers behind on their plan', el('span', { class: 'd-sub', text: 'By gap to goal' }),
    rows.length ? el('ul', { class: 'd-rows' }, rows.map((row) => {
      const share = row.weeklyGoal ? Math.min(100, Math.round((row.appliedThisWeek / row.weeklyGoal) * 100)) : 0;
      return clickable(el('li', { 'data-tip': (row.weeklyGoal ? row.appliedThisWeek + ' of ' + row.weeklyGoal + ' this week' + (row.gap ? ', ' + row.gap + ' behind' : '') + '. ' : '') + 'Click to open the customer.' },
        el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: row.name || row.email }), el('p', { text: row.behind.join(' · ') })),
          el('div', { class: 'd-actions' },
            el('button', { class: 'button secondary compact', type: 'button', text: 'Applications', onclick: () => setFilters({ customer: row.id }, true) }),
            el('button', { class: 'button secondary compact', type: 'button', text: 'Open', onclick: () => drill(row.id, row.email) }))),
        row.weeklyGoal ? el('div', { class: 'f-gap' },
          el('div', { class: 'd-track', role: 'img', 'aria-label': row.appliedThisWeek + ' of ' + row.weeklyGoal + ' applications this week' }, el('span', { style: { width: share + '%' } })),
          el('span', { class: 'd-sub', text: row.appliedThisWeek + ' of ' + row.weeklyGoal }), el('b', { text: row.gap ? '−' + row.gap : '0' })) : null),
      () => drill(row.id, row.email), 'Open ' + (row.name || row.email) + ': ' + row.behind.join(', '));
    })) : empty('Everyone is on plan'));
}

const ACTION_TIP = { Approval: 'Opens the customer. The team decides the roles there, and a named person checks each application.', 'Follow-up': 'Filters the pipeline to follow-ups due today.', Delivery: 'Goes to customers behind.', Call: 'Goes to bookings.', Lead: 'Goes to leads.', 'No-show': 'Goes to leads.', Quote: 'Goes to leads.', Outcome: 'Goes to leads to record the call outcome.' };
function actionsCard(progress, funnel) {
  const items = [];
  const approvals = progress ? progress.customers.filter((row) => row.pendingReview) : [];
  for (const row of approvals) items.push(['Approval', 'warn', row.pendingReview + ' role' + (row.pendingReview === 1 ? '' : 's') + ' waiting for ' + (row.name || row.email) + ' to approve', () => drill(row.id, row.email)]);
  const due = (data.overview?.pipeline || []).filter((row) => row.followUpOn && row.followUpOn <= data.overview.today && ['submitted', 'interview'].includes(row.status));
  if (due.length) items.push(['Follow-up', 'info', due.length + ' application follow-up' + (due.length === 1 ? '' : 's') + ' due', () => setFilters({ due: '1' }, true)]);
  for (const text of progress?.actions || []) if (!/^Follow up/.test(text)) {
    const label = /^Finish/.test(text) ? 'Delivery' : /call|Session/i.test(text) ? 'Call' : 'Lead';
    items.push([label, 'muted', text, () => (label === 'Lead' ? leadsFrom('all') : goTo(label === 'Delivery' ? 'customers' : 'bookings'))]);
  }
  for (const item of funnel?.followUps || []) items.push([item.reason === 'No-show' ? 'No-show' : /quote/i.test(item.reason) ? 'Quote' : 'Lead', item.reason === 'No-show' ? 'bad' : 'warn', item.reason + ': ' + (item.name || item.email || ''), () => leadsFrom('all')]);
  for (const call of funnel?.callsAwaitingOutcome || []) items.push(['Outcome', 'warn', 'Record the outcome of the call with ' + (call.name || call.email || 'a lead'), () => leadsFrom('all')]);
  const stale = (data.leads || []).filter((lead) => lead.quoteSentAt && Date.now() - Date.parse(lead.quoteSentAt) > 3 * DAY && !['customer', 'closed', 'lost'].includes(lead.status));
  for (const lead of stale) items.push(['Quote', 'warn', 'Quote older than 3 days: ' + (lead.name || lead.email), () => leadsFrom('all')]);
  return card('actions-title', 'Today’s actions', el('span', { class: 'd-sub', text: items.length + ' open' }),
    items.length ? foldList(el('ul', { class: 'd-rows d-fold' }, items.map(([label, tone, text, go]) => el('li', {}, el('div', { class: 'd-row-main' },
      el('button', { class: 'd-linkish d-action-link', type: 'button', text, 'data-tip': ACTION_TIP[label] || null, onclick: go }),
      chip(label, { [label]: [label, tone] }))))), 5) :
      empty('Nothing waiting today'));
}

// A list that shows its first rows and a "Show all N" button (compact.js does the same for lists in the page).
// One row over the limit shows in full: hiding a single row saves no space.
function foldList(list, limit) {
  const rows = [...list.children];
  if (rows.length <= limit + 1) return list;
  rows.forEach((row, index) => { if (index >= limit) row.hidden = true; });
  const more = el('button', { class: 'button secondary compact d-fold-more', type: 'button', 'aria-expanded': 'false', text: 'Show all ' + rows.length });
  more.addEventListener('click', () => {
    const open = more.getAttribute('aria-expanded') !== 'true';
    rows.forEach((row, index) => { if (index >= limit) row.hidden = !open; });
    more.setAttribute('aria-expanded', String(open));
    more.textContent = open ? 'Show fewer' : 'Show all ' + rows.length;
    if (open) rows[limit].querySelector('button')?.focus({ preventScroll: true });
  });
  return el('div', { class: 'd-fold-wrap' }, list, more);
}

// ---------- Saved views ----------
const savedViews = () => { try { return JSON.parse(localStorage.getItem('gh-cc-views') || '[]'); } catch { return []; } };
function setFilters(next, scroll = false) {
  Object.assign(filters, { status: '', customer: '', q: '', due: '' }, next);
  selected.clear(); cursor = -1;
  writeFilters();
  pipelineApi?.sync();
  if (scroll) goTo('pipeline');
}

// ---------- Pipeline ----------
function pipelineCard(overview) {
  const customers = [...new Map(overview.pipeline.map((row) => [row.candidateId, row.name || row.email])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const status = el('select', { name: 'status', id: 'cc-status' }, el('option', { value: '', text: 'All statuses' }), Object.entries(STATUS).map(([key, [label]]) => el('option', { value: key, text: label })));
  const customer = el('select', { name: 'customer', id: 'cc-customer' }, el('option', { value: '', text: 'All customers' }), customers.map(([id, label]) => el('option', { value: id, text: label })));
  const search = el('input', { type: 'search', name: 'q', id: 'cc-search', maxlength: '120', 'aria-keyshortcuts': '/' });
  const due = el('input', { type: 'checkbox', id: 'cc-due' });
  const views = el('select', { id: 'cc-views', 'aria-label': 'Saved views' });
  const tbody = el('tbody');
  const board = el('div', { class: 'harbour-board', role: 'region', 'aria-label': 'Applications by status', tabindex: '0' });
  const layouts = el('div', { class: 'crm-seg harbour-board-toggle', role: 'group', 'aria-label': 'Pipeline layout' },
    ['table', 'board'].map((layout) => el('button', { type: 'button', text: layout === 'board' ? 'Board' : 'Table',
      'data-layout': layout, onclick: () => { pipelineLayout = layout; paint(); } })));
  const table = el('div', { class: 'd-table-wrap', id: 'cc-pipeline-scroll' });
  const count = el('span', { class: 'd-sub', role: 'status' });
  const bulkStatus = el('select', { 'aria-label': 'New status for selected applications' }, Object.entries(STATUS).map(([key, [label]]) => el('option', { value: key, text: label })));
  const bulkInfo = el('strong');
  const chosen = () => overview.pipeline.filter((row) => selected.has(row.id));
  const bulk = el('div', { class: 'd-bulk', hidden: true }, bulkInfo, bulkStatus,
    el('button', { class: 'button primary compact', type: 'button', text: 'Change status', onclick: () => changeRows(chosen(), { status: bulkStatus.value }, 'Status set to ' + STATUS[bulkStatus.value][0] + ' on ' + selected.size) }),
    el('button', { class: 'button secondary compact', type: 'button', text: 'Mark followed up', onclick: () => changeRows(chosen(), { followUpOn: isoDay(7) }, 'Followed up on ' + selected.size + ', next check ' + dateLabel(isoDay(7))) }),
    el('button', { class: 'button secondary compact', type: 'button', text: 'Snooze to tomorrow', onclick: () => changeRows(chosen(), { followUpOn: isoDay(1) }, 'Snoozed ' + selected.size + ' to tomorrow') }),
    el('button', { class: 'button secondary compact', type: 'button', text: 'Clear selection', onclick: () => { selected.clear(); paint(); } }));
  const all = el('input', { type: 'checkbox', 'aria-label': 'Select all shown applications' });

  const shown = () => overview.pipeline.filter((row) => (!filters.status || row.status === filters.status) && (!filters.customer || row.candidateId === filters.customer)
    && (!filters.due || (row.followUpOn && row.followUpOn <= overview.today && ['submitted', 'interview'].includes(row.status)))
    && (!filters.q || [row.company, row.role, row.email, row.name, row.notes, row.cvFilename].join(' ').toLowerCase().includes(filters.q.toLowerCase())));

  function fillViews() {
    const saved = savedViews();
    views.replaceChildren(...[el('option', { value: '', text: 'Views…' }),
      el('optgroup', { label: 'Built in' }, PRESET_VIEWS.map((view, index) => el('option', { value: 'p' + index, text: view.name }))),
      saved.length ? el('optgroup', { label: 'Saved' }, saved.map((view, index) => el('option', { value: 's' + index, text: view.name }))) : null,
      el('option', { value: 'save', text: 'Save current filters as a view…' }),
      saved.length ? el('option', { value: 'delete', text: 'Delete a saved view…' }) : null].filter((kid) => kid != null));
  }
  views.addEventListener('change', () => {
    const value = views.value; views.value = '';
    // Built-in views are p0, p1…; saved ones s0, s1…. "save" also starts with an s, so only a letter and a number is a view.
    const chosen = /^p\d+$/.test(value) ? PRESET_VIEWS[Number(value.slice(1))] : /^s\d+$/.test(value) ? savedViews()[Number(value.slice(1))] : null;
    if (chosen) setFilters(chosen.filters);
    else if (value === 'save') {
      const name = prompt('Name this view')?.trim().slice(0, 40);
      if (!name) return;
      localStorage.setItem('gh-cc-views', JSON.stringify([...savedViews().filter((view) => view.name !== name), { name, filters: { ...filters } }]));
      fillViews(); announce('Saved view “' + name + '”');
    } else if (value === 'delete') {
      const name = prompt('Type the name of the saved view to delete', savedViews()[0]?.name || '')?.trim();
      if (!name) return;
      if (!savedViews().some((view) => view.name === name)) return announce('No saved view is called “' + name + '”');
      localStorage.setItem('gh-cc-views', JSON.stringify(savedViews().filter((view) => view.name !== name)));
      fillViews(); announce('Deleted view “' + name + '”');
    }
  });

  function rowActions(row) {
    const message = 'Hi ' + firstName(row) + ', a quick update from the GradHarbour team about your ' + row.role + ' application at ' + row.company + '.';
    const digits = (row.phone || '').replace(/[^\d]/g, '');
    return el('div', { class: 'd-rowacts' },
      row.cvVersionId ? el('a', { class: 'd-iconbtn', href: '/api/staff/candidates/' + encodeURIComponent(row.candidateId) + '/cv/' + encodeURIComponent(row.cvVersionId), target: '_blank', rel: 'noopener', text: 'CV', 'data-tip': 'Open the tailored CV (the download is logged)' }) : null,
      digits ? el('a', { class: 'd-iconbtn', href: 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message), target: '_blank', rel: 'noopener', text: 'WhatsApp', 'data-tip': 'WhatsApp ' + (row.name || row.email) + ' with a prefilled message' }) : null,
      el('a', { class: 'd-iconbtn', 'data-mail': '', href: 'mailto:' + row.email + '?subject=' + encodeURIComponent(row.role + ' at ' + row.company) + '&body=' + encodeURIComponent(message), text: 'Email', 'data-tip': 'Email ' + row.email + ' (e)' }),
      el('button', { class: 'd-iconbtn', type: 'button', text: 'Followed up', 'data-tip': 'Mark followed up, next check in 7 days (f)', onclick: () => changeRows([row], { followUpOn: isoDay(7) }, 'Followed up: ' + row.role) }),
      el('button', { class: 'd-iconbtn', type: 'button', text: 'Snooze', 'data-tip': 'Snooze the follow-up to tomorrow (z)', onclick: () => changeRows([row], { followUpOn: isoDay(1) }, 'Snoozed to tomorrow: ' + row.role) }));
  }

  // The CV sent with the application: its file name, its score and whether a cover letter went. The tip lists the
  // keywords the CV is missing; the cell takes keyboard focus, so the tip also shows (and is read out) from the keyboard.
  function cvCell(row) {
    if (!row.cvVersionId) return el('td', { class: 'd-cv', 'data-tip': 'No tailored CV recorded for this application', text: '—' });
    const tip = [ATS_KIND[row.atsKind]?.[1], row.atsMissing?.length ? 'Missing: ' + row.atsMissing.join(', ') : '', 'Cover letter: ' + coverText(row.coverLetter).toLowerCase()];
    return el('td', { class: 'd-cv', tabindex: '0', 'data-tip': tip.filter(Boolean).join(' · ') }, el('span', { class: 'd-cv-name', text: row.cvFilename || 'Tailored CV' }),
      el('span', { class: 'd-sub' }, scoreChip(row.atsScore, row.atsKind), row.coverLetter === 1 ? el('span', { text: '+ cover letter' }) : null));
  }

  function notesCell(row) {
    const cell = el('td', { class: 'd-notes' });
    const show = () => cell.replaceChildren(el('button', { class: 'd-inline' + (row.notes ? '' : ' is-empty'), type: 'button', 'data-tip': 'Edit note (n)', 'data-notes': row.id, text: row.notes || 'Add note' }));
    show();
    cell.addEventListener('click', (event) => { if (event.target.closest('[data-notes]')) editNotes(row, cell, show); });
    return cell;
  }
  function editNotes(row, cell, show) {
    const input = el('input', { type: 'text', maxlength: '1000', value: row.notes || '', 'aria-label': 'Note for ' + row.role + ' at ' + row.company, 'aria-describedby': 'cc-note-hint' });
    cell.replaceChildren(input, el('span', { class: 'd-sub', id: 'cc-note-hint', text: 'Enter saves · Esc cancels' }));
    input.focus(); input.select();
    let closed = false;
    const close = (save) => {
      if (closed) return; closed = true;
      const value = input.value.trim();
      show();
      if (save && value !== (row.notes || '')) changeRows([row], { notes: value }, 'Note saved: ' + row.role);
      else cell.querySelector('button')?.focus();
    };
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); close(true); } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(false); } });
    input.addEventListener('blur', () => close(true));
  }

  function boardJob(row) {
    const stage = el('select', { 'aria-label': 'Status for ' + row.role + ' at ' + row.company },
      Object.entries(STATUS).map(([key, [label]]) => el('option', { value: key, text: label })));
    stage.value = row.status;
    stage.addEventListener('change', () => {
      const next = stage.value;
      stage.value = row.status;
      changeRows([row], { status: next }, row.role + ' → ' + STATUS[next][0]);
    });
    const details = el('details', {}, el('summary', { text: row.role }),
      row.notes ? el('p', { text: row.notes }) : null,
      el('label', {}, 'Update recorded status ', stage), rowActions(row));
    const card = el('li', { class: 'harbour-job' }, details,
      el('p', { text: row.company + ' · ' + (row.name || row.email) }),
      row.followUpOn ? el('p', { text: 'Follow-up ' + dateLabel(row.followUpOn) }) : null,
      scoreChip(row.atsScore, row.atsKind));
    draggable(card, 'application:' + row.id);
    return card;
  }

  function paintBoard(rows) {
    const lanes = Object.entries(STATUS).filter(([key]) => !filters.status || key === filters.status);
    board.replaceChildren(...lanes.map(([key, [label, tone]]) => {
      const jobs = rows.filter((row) => row.status === key);
      const lane = el('section', { class: 'harbour-lane', 'aria-labelledby': 'cc-lane-' + key },
        el('h3', { id: 'cc-lane-' + key }, label, el('span', { class: 'd-chip', 'data-tone': tone, text: String(jobs.length) })),
        jobs.length ? el('ul', {}, jobs.map(boardJob)) : el('p', { class: 'd-sub', text: 'No applications' }));
      // A drop only updates an existing application record. Recording a submission requires the explicit status control.
      if (key !== 'submitted') dropTarget(lane, 'application', (id) => {
        const row = rows.find((item) => String(item.id) === id);
        if (row && row.status !== key) changeRows([row], { status: key }, row.role + ' → ' + label);
      });
      return lane;
    }));
  }

  function paint() {
    const rows = shown();
    count.textContent = rows.length + ' of ' + overview.pipeline.length + ' applications' + (filters.due ? ' · follow-ups due' : '');
    const showBoard = pipelineLayout === 'board';
    for (const button of layouts.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.layout === pipelineLayout));
    board.hidden = !showBoard;
    table.hidden = showBoard;
    bulk.hidden = showBoard || !selected.size;
    if (showBoard) { paintBoard(rows); return; }
    bulkInfo.textContent = selected.size + ' selected';
    all.checked = rows.length > 0 && rows.every((row) => selected.has(row.id));
    if (cursor >= rows.length) cursor = rows.length - 1;
    const hadRowFocus = document.activeElement?.matches?.('tbody tr[data-id]') && tbody.contains(document.activeElement);
    tbody.replaceChildren(...(rows.length ? rows.map((row, index) => {
      const box = el('input', { type: 'checkbox', 'aria-label': 'Select ' + row.role + ' at ' + row.company });
      box.checked = selected.has(row.id);
      box.addEventListener('change', () => { box.checked ? selected.add(row.id) : selected.delete(row.id); paint(); });
      const statusSelect = el('select', { class: 'd-inline-select', 'data-status': row.id, 'aria-label': 'Status for ' + row.role + ' at ' + row.company }, Object.entries(STATUS).map(([key, [label]]) => el('option', { value: key, text: label })));
      statusSelect.value = row.status;
      statusSelect.addEventListener('change', () => changeRows([row], { status: statusSelect.value }, row.role + ' → ' + STATUS[statusSelect.value][0]));
      const overdue = row.followUpOn && row.followUpOn <= overview.today && ['submitted', 'interview'].includes(row.status);
      const tr = el('tr', { class: [selected.has(row.id) ? 'is-selected' : '', index === cursor ? 'is-cursor' : ''].join(' ').trim() || null, tabindex: '-1', 'data-id': row.id },
        el('td', {}, box),
        el('td', { class: 'd-who' }, el('button', { class: 'd-linkish', type: 'button', text: row.name || row.email, onclick: () => drill(row.candidateId, row.email) }), row.name ? el('span', { class: 'd-sub', text: row.email }) : null),
        el('td', {}, el('strong', { text: row.role }), el('span', { class: 'd-sub', text: row.company })),
        el('td', {}, el('span', { class: 'd-status-cell' }, chip(row.status), statusSelect)),
        cvCell(row),
        el('td', { class: 'num', text: row.submittedOn ? dateLabel(row.submittedOn) : '—' }),
        el('td', {}, row.followUpOn ? el('span', { class: 'd-due' }, dateLabel(row.followUpOn), overdue ? el('span', { class: 'd-chip', 'data-tone': 'warn', text: 'Due' }) : null) : '—'),
        notesCell(row),
        el('td', {}, rowActions(row)));
      tr.addEventListener('click', (event) => { if (!event.target.closest('button,a,input,select')) { cursor = index; paint(); } });
      return tr;
    }) : [el('tr', {}, el('td', { colspan: '9' }, empty('No applications match these filters', 'Clear the filters or pick another view.')))]));
    if (hadRowFocus) tbody.querySelector('tr.is-cursor')?.focus({ preventScroll: true });
  }
  function sync() {
    status.value = filters.status; customer.value = filters.customer; search.value = filters.q; due.checked = !!filters.due;
    paint();
  }
  const onFilter = () => { Object.assign(filters, { status: status.value, customer: customer.value, q: search.value.trim(), due: due.checked ? '1' : '' }); selected.clear(); cursor = -1; writeFilters(); paint(); };
  for (const control of [status, customer, due]) control.addEventListener('change', onFilter);
  search.addEventListener('input', onFilter);
  search.addEventListener('keydown', (event) => { if (event.key === 'Escape' || event.key === 'Enter') { event.preventDefault(); search.blur(); if (cursor < 0) { cursor = 0; paint(); } tbody.querySelector('tr.is-cursor')?.focus(); } });
  all.addEventListener('change', () => { for (const row of shown()) all.checked ? selected.add(row.id) : selected.delete(row.id); paint(); });

  const current = () => pipelineLayout === 'table' ? shown()[cursor] || null : null;
  function move(step) {
    const rows = shown(); if (pipelineLayout === 'board' || !rows.length) return;
    cursor = Math.max(0, Math.min(rows.length - 1, cursor < 0 ? 0 : cursor + step));
    paint();
    const tr = tbody.querySelector('tr.is-cursor'); tr?.focus({ preventScroll: true }); tr?.scrollIntoView({ block: 'nearest' });
  }
  function exportCsv() {
    // Leading =, +, - or @ are prefixed so spreadsheet apps never run a cell as a formula.
    const cell = (value) => { let text = String(value ?? ''); if (/^[=+\-@\t\r]/.test(text)) text = "'" + text; return '"' + text.replace(/"/g, '""') + '"'; };
    const rows = shown();
    const lines = [['Customer', 'Email', 'Company', 'Role', 'Status', 'Submitted', 'Follow-up', 'Note', 'CV used', 'CV score', 'Score type', 'Missing keywords',
      'Cover letter', 'Evidence link', 'Job link'].map(cell).join(',')]
      .concat(rows.map((row) => [row.name, row.email, row.company, row.role, STATUS[row.status]?.[0] || row.status, row.submittedOn, row.followUpOn, row.notes,
        row.cvFilename, row.atsScore, ATS_KIND[row.atsKind]?.[2] || '', (row.atsMissing || []).join(', '), coverText(row.coverLetter), row.evidenceUrl, row.url].map(cell).join(',')));
    const link = el('a', { href: URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' })), download: 'gradharbour-applications-' + overview.today + '.csv' });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    announce('Exported ' + rows.length + ' applications');
  }
  pipelineApi = { paint, sync, move, exportCsv, shown, focusSearch: () => { search.focus(); search.select(); },
    toggle: () => { const row = current(); if (row) { selected.has(row.id) ? selected.delete(row.id) : selected.add(row.id); paint(); } },
    status: () => { const row = current(); if (row) tbody.querySelector('[data-status="' + CSS.escape(row.id) + '"]')?.focus(); },
    notes: () => { const row = current(); if (row) tbody.querySelector('[data-notes="' + CSS.escape(row.id) + '"]')?.click(); },
    followed: () => { const row = current(); if (row) changeRows([row], { followUpOn: isoDay(7) }, 'Followed up: ' + row.role); },
    snooze: () => { const row = current(); if (row) changeRows([row], { followUpOn: isoDay(1) }, 'Snoozed to tomorrow: ' + row.role); },
    email: () => { if (current()) tbody.querySelector('tr.is-cursor [data-mail]')?.click(); },
    open: () => { const row = current(); if (row) drill(row.candidateId, row.email); } };
  fillViews();
  sync();
  table.append(el('table', { class: 'd-table' },
    el('caption', { class: 'signup-trap', text: 'Applications across all customers, newest change first. Use j and k to move, x to select, s for status, n for a note.' }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, all), ...['Customer', 'Role', 'Status', 'CV used', 'Submitted', 'Follow-up', 'Note', 'Quick actions'].map((text) => el('th', { scope: 'col', text })))),
    tbody));
  return el('section', { class: 'd-card', id: 'cc-pipeline', 'aria-labelledby': 'pipeline-title', tabindex: '-1' }, head('pipeline-title', 'Application pipeline', count),
    el('div', { class: 'd-toolbar' }, el('label', {}, 'Status', status), el('label', {}, 'Customer', customer), el('label', {}, 'Search', search),
      el('label', { class: 'd-check' }, due, 'Follow-ups due'), el('span', { class: 'd-spacer' }), views,
      el('button', { class: 'button secondary compact', type: 'button', text: 'Export CSV', onclick: exportCsv })),
    layouts, bulk, table, board);
}

function engineCard(engine) {
  if (!engine) return card('engine-title', 'Engine health', null, empty('Engine status did not load'));
  const h = engine.health;
  const integrations = Object.entries(engine.integrations || {});
  return card('engine-title', 'Engine health', el('span', { class: 'd-pill', 'data-state': h.issues.length ? 'warn' : null, text: h.issues.length ? 'Needs attention' : 'Healthy' }),
    el('ul', { class: 'd-health' }, [
      ['Last run', h.lastRun ? ago(h.lastRun) : 'None recorded', h.lastRun ? 'Last application service run: ' + fmtTime(h.lastRun) + '.' : 'No run recorded yet.'],
      ['Recent runs', h.recentRuns.length, 'Runs recorded recently.'],
      ['Mail queue', engine.email.pending + ' waiting · ' + engine.email.retrying + ' retrying', 'Emails waiting to send, and emails being retried after an error.'],
      ['Failed mail', h.failedEmail, 'Emails that failed and need a look.'],
      ['Setup not finished', engine.unfinished, 'Customers who have not chosen a CV and given permission yet.'],
      ['Disconnected mailboxes', h.disconnected, 'Customer mailboxes that need reconnecting.'],
      ['Switches', integrations.map(([key, on]) => key + (on ? ' on' : ' off')).join(', '), 'Which integrations are switched on.'],
    ].map(([label, value, tip]) => clickable(el('li', { 'data-tip': tip + ' Click for service controls.' }, el('span', { text: label }), el('b', { text: value })),
      () => goTo('service-operations'), label + ': ' + value + '. Open service controls'))),
    h.issues.length ? el('ul', { class: 'd-rows', style: { 'margin-top': '12px' } }, h.issues.map((issue) => el('li', {}, el('div', { class: 'd-row-main' }, el('p', { style: { color: 'var(--ink)' }, text: issue }), chip('Issue', { Issue: ['Issue', 'warn'] }))))) : null,
    el('p', { class: 'd-sub', style: { 'margin-top': '12px' } }, el('a', { class: 'd-link', href: '#service-operations', text: 'Open application service controls' })));
}

function weeklyCard(overview) {
  const w = overview.weekly;
  return card('weekly-title', 'Weekly report run', null,
    el('ul', { class: 'd-health' },
      el('li', {}, el('span', { text: 'Last weekly email sent' }), el('b', { text: w.lastSent ? fmtTime(w.lastSent) : 'None recorded' })),
      el('li', {}, el('span', { text: 'Waiting to send' }), el('b', { text: w.pending }))),
);
}

// Who or what a row is about, as in Team > Activity log: the customer's email, else the subject when it is not the actor
// themself or a page address, else the person who did it. A sign-in reads "Signed in · their email", not an account id.
function activityAbout(item) {
  const subject = item.subjectId && !item.subjectId.startsWith('/') && ![item.actorId, item.actorEmail].includes(item.subjectId) ? item.subjectId : '';
  return item.candidateEmail || subject || item.actorEmail || '';
}

function activityCard(activity) {
  return card('feed-title', 'Recent activity', null,
    activity.length ? el('ul', { class: 'd-feed' }, activity.slice(0, 8).map((item) => {
      const about = activityAbout(item);
      return el('li', {},
        el('span', { class: 'd-avatar', 'aria-hidden': 'true', text: (item.actorEmail || '?').slice(0, 1) }),
        el('span', { text: item.action + (about ? ' · ' + about : '') }), el('time', { datetime: item.occurredAt, text: ago(item.occurredAt) }));
    })) :
      empty('No activity yet'));
}

function bookingsCard(overview) {
  const start = Date.parse(overview.today + 'T00:00:00Z');
  const days = Array.from({ length: 7 }, (_, index) => new Date(start + index * DAY));
  const dayKey = (value) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
  return card('bookings-title', 'Bookings, next 7 days', el('span', { class: 'd-sub', text: overview.bookings.filter((item) => item.status === 'booked').length + ' booked' }),
    el('div', { class: 'd-week' }, days.map((date, index) => {
      const key = date.toISOString().slice(0, 10);
      const events = overview.bookings.filter((item) => dayKey(item.startsAt) === key);
      return el('section', { class: 'd-day' + (index === 0 ? ' is-today' : ''), 'aria-label': date.toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }) },
        el('h3', { text: (index === 0 ? 'Today · ' : '') + date.toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }) }),
        events.length ? events.map((item) => {
          const kind = item.kind === 'session' ? '1-on-1 session' : 'Intro call';
          const at = new Date(item.startsAt).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
          return clickable(el('div', { class: 'd-event', 'data-kind': item.kind === 'session' ? 'session' : 'intro', 'data-tip': kind + ' at ' + at + ' Irish time with ' + (item.name || item.email || 'a contact') + ' · ' + item.status.replace('_', ' ') },
            el('b', { text: at + ' ' + (item.kind === 'session' ? 'Session' : 'Intro call') }),
            el('span', { text: item.name }), item.status !== 'booked' ? el('span', { class: 'd-sub', text: item.status.replace('_', ' ') }) : null),
          () => bookingSheet(item, kind), kind + ' at ' + at + ' with ' + (item.name || item.email || 'a contact'));
        }) : el('span', { class: 'd-sub', text: 'Free' }));
    })));
}

function bookingSheet(item, kind) {
  // Everything the person gave when booking. Answers they left empty are not shown.
  const facts = [['When', fmtTime(item.startsAt) + ' Irish time'], ['Length', (item.durationMin || 30) + ' minutes'], ['Status', item.status.replace('_', ' ')],
    ['Email', item.email], ['Phone', item.phone],
    item.kind === 'session' ? null : ['Fit check', item.leadScore == null ? 'None on file' : 'Score ' + item.leadScore + ' of 100' + (item.leadRole ? ' · ' + item.leadRole : '')],
    ['Note', item.note], ['Booked', item.createdAt ? fmtTime(item.createdAt) : '']].filter((fact) => fact && fact[1]);
  openSheet({ kicker: kind, title: item.name || item.email || 'Booking', body: [
    el('ul', { class: 'd-health s-booking' }, facts.map(([label, value]) => el('li', {}, el('span', { text: label }), el('b', { text: value })))),
    el('div', { class: 'd-actions', style: { 'margin-top': '12px' } },
      item.email ? el('a', { class: 'button secondary compact', href: 'mailto:' + item.email, text: 'Email' }) : null,
      el('button', { class: 'button secondary compact', type: 'button', text: item.kind === 'session' ? 'Go to bookings' : 'Go to leads', onclick: () => { closeSheet(); if (item.kind === 'session') goTo('bookings'); else leadsFrom('all'); } })),
  ] });
}

// ---------- Drill-down panel with inline deliverable status ----------
const panel = el('aside', { class: 'f-drill dash', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'drill-title', tabindex: '-1' });
const scrim = el('div', { class: 'f-scrim', hidden: true });
let returnFocus = null;
function closeDrill() { if (panel.hidden) return; panel.hidden = true; scrim.hidden = true; returnFocus?.focus(); }
scrim.addEventListener('click', closeDrill);
panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); closeDrill(); } });

function deliverableRow(id, item) {
  const select = el('select', { class: 'd-inline-select is-visible', 'aria-label': 'Status of ' + item.label }, Object.entries(SERVICE).map(([key, [label]]) => el('option', { value: key, text: label })));
  select.value = item.status;
  const badge = el('span', {}, chip(item.status, SERVICE));
  select.addEventListener('change', () => {
    const previous = item.status; const next = select.value;
    withUndo(item.label + ' → ' + SERVICE[next][0], {
      apply: () => { item.status = next; badge.replaceChildren(chip(next, SERVICE)); },
      revert: () => { item.status = previous; select.value = previous; badge.replaceChildren(chip(previous, SERVICE)); },
      save: () => api('/api/staff/candidates/' + encodeURIComponent(id) + '/deliverables', { method: 'PUT', data: { service: item.service, status: next, note: item.note || '', fileUrl: item.fileUrl || '' } }),
    });
  });
  // Scores an Apply Desk agent sent, such as the LinkedIn profile out of 100 before and after, and the points per part.
  const score = Number.isFinite(item.score) ? el('p', { class: 'd-sub', text: 'Score ' + (Number.isFinite(item.scoreBefore) ? item.scoreBefore + ' → ' : '') + item.score + ' of 100' }) : null;
  const parts = item.detail?.parts?.length ? el('details', { class: 'd-more' }, el('summary', { text: 'Score by part' }),
    el('ul', { class: 'd-health' }, item.detail.parts.map((part) => el('li', {}, el('span', { text: part.label }),
      el('b', { text: (part.before ?? '—') + ' → ' + (part.after ?? '—') + ' of ' + part.max }))))) : null;
  return el('li', {}, el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: item.label }), item.note ? el('p', { text: item.note }) : null, score),
    el('div', { class: 'd-actions' }, badge, select)), parts);
}

// One job in the drill-down, folded: the CV used and its score by part, the keywords it misses, Apply Desk's fit, the
// cover letter, the evidence, and when and why the job closed. Only the team's view of progress has these fields.
function applicationFacts(id, item) {
  const ats = item.atsDetail || {};
  const part = (name, label) => Number.isFinite(ats[name]?.pct) ? [label, ats[name].pct + '% · ' + ats[name].got + ' of ' + ats[name].total] : null;
  const link = (href, text) => el('a', { class: 'd-link', href, target: '_blank', rel: 'noopener noreferrer', text });
  const facts = [
    ['CV used', item.cvVersionId ? el('a', { class: 'd-link', href: '/api/staff/candidates/' + encodeURIComponent(id) + '/cv/' + encodeURIComponent(item.cvVersionId),
      target: '_blank', rel: 'noopener', text: item.cvFilename || 'Tailored CV', 'data-tip': 'Open the tailored CV (the download is logged)' }) : 'None yet'],
    Number.isFinite(item.atsScore) ? [ATS_KIND[item.atsKind]?.[2] || 'CV score', String(item.atsScore)] : null,
    part('technical', 'Technical skills'), part('abilities', 'Abilities'), part('other', 'Other keywords'),
    ats.title ? ['Job title', (ats.title.detected || 'Not found in the advert') + (ats.title.inCv ? ' · in the CV' : ' · not in the CV')] : null,
    ats.degree ? ['Degree', (ats.degree.ok ? 'Meets it' : 'Check it') + (ats.degree.note ? ' · ' + ats.degree.note : '')] : null,
    Number.isFinite(ats.audit?.score) ? ['CV audit', ats.audit.score + ' of 100' + (ats.audit.verdict ? ' · ' + ats.audit.verdict : '')] : null,
    Number.isFinite(ats.pages) ? ['Pages', String(ats.pages)] : null,
    Number.isFinite(ats.humanize) ? ['Phrases to humanise', String(ats.humanize)] : null,
    item.atsMissing?.length ? ['Missing keywords', item.atsMissing.join(', ')] : null,
    item.fit ? ['Apply Desk fit', item.fit.score + ' of 100' + (item.fit.verdict ? ' · ' + item.fit.verdict : '')] : null,
    item.fit?.flags?.length ? ['Fit flags', item.fit.flags.join(' · ')] : null,
    item.applicationId ? ['Cover letter', coverText(item.coverLetter)] : null,
    item.evidenceUrl ? ['Evidence', link(item.evidenceUrl, 'Open')] : null,
    item.closedAt ? ['Job closed', dateLabel(item.closedAt) + (item.closedReason ? ' · ' + item.closedReason : '')] : null,
    item.url ? ['Job advert', link(item.url, 'Open')] : null,
  ].filter(Boolean);
  return el('details', { class: 'd-more' }, el('summary', { text: 'CV, score and fit' }),
    el('ul', { class: 'd-health' }, facts.map(([label, value]) => el('li', {}, el('span', { text: label }), el('b', {}, value)))));
}

// ---------- LinkedIn, employer updates and the weekly email in the drill-down ----------
const UPDATE_KIND = { received: ['Application received', 'info'], assessment: ['Assessment', 'warn'], interview: ['Interview invitation', 'good'],
  offer: ['Offer', 'good'], rejection: ['Not progressing', 'bad'], info: ['Employer update', 'muted'] };
const MODE = { active: ['Service on', 'good'], paused: ['Paused', 'warn'], withdrawn: ['Withdrawn', 'bad'] };
let canDelete = false;
const personPath = (id, rest) => '/api/staff/candidates/' + encodeURIComponent(id) + '/' + rest;
const linkedinBy = (by) => by === 'customer' ? 'added by the customer' : by === 'application-service' ? 'from their application form'
  : String(by).startsWith('agent:') ? 'added by Apply Desk' : 'added by ' + by;

// The person's LinkedIn profile: open it, see who added it, add, change or remove it. The Customers table and the
// customer's own Profile show the same link.
function linkedinValue(id, link) {
  const value = el('b', { class: 'd-li' });
  // replaceChildren writes a null as the text "null", so leave out the "added by" part when nobody added the link.
  const paint = () => value.replaceChildren(...[
    link.url ? el('a', { class: 'd-link', href: link.url, target: '_blank', rel: 'noopener noreferrer', text: link.url.replace(/^https:\/\/www\./, '') }) : el('span', { text: 'Not added' }),
    link.by ? el('span', { class: 'd-sub', text: ' · ' + linkedinBy(link.by) }) : null, ' ',
    el('button', { class: 'd-linkish', type: 'button', text: link.url ? 'Edit' : 'Add', onclick: edit })].filter((kid) => kid != null));
  function edit() {
    const input = el('input', { type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', value: link.url || '', maxlength: '300', 'aria-label': 'LinkedIn profile link' });
    const save = el('button', { class: 'button primary compact', type: 'submit', text: 'Save' });
    const form = el('form', { class: 'd-inline-form' }, input, save, el('button', { class: 'button secondary compact', type: 'button', text: 'Cancel', onclick: paint }));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      save.disabled = true;
      try {
        link = (await api(personPath(id, 'linkedin'), { method: 'PUT', data: { url: input.value.trim() } })).linkedin;
        const row = data.progress?.customers.find((item) => item.id === id);
        if (row) row.linkedin = link.url;
        document.dispatchEvent(new CustomEvent('gh:linkedin-saved', { detail: { id, url: link.url } }));
        paint();
        announce(link.url ? 'LinkedIn link saved' : 'LinkedIn link removed');
      } catch (error) { save.disabled = false; announce('Not saved: ' + error.message); input.focus(); }
    });
    value.replaceChildren(form);
    input.focus();
  }
  paint();
  return value;
}

// Emails from the employer about one application: read in the person's mailbox by Apply Desk, or added here.
function updatesBlock(item) {
  const updates = item.updates || [];
  const list = el('ul', { class: 'd-updates' });
  const paint = () => list.replaceChildren(...(updates.length ? updates.map((update) => el('li', {},
    chip(update.category, UPDATE_KIND),
    el('span', { class: 'd-update-text', text: [update.sender, update.subject].filter(Boolean).join(' · ') || 'No sender or subject' }),
    el('time', { datetime: update.receivedAt, text: dateLabel(update.receivedAt) }),
    el('span', { class: 'd-sub', text: update.source === 'email' ? 'from their mailbox' : 'added by the team' }),
    canDelete ? el('button', { class: 'd-linkish', type: 'button', text: 'Delete', 'aria-label': 'Delete this employer update', onclick: () => {
      const index = updates.indexOf(update);
      withUndo('Employer update deleted', {
        apply: () => { updates.splice(updates.indexOf(update), 1); paint(); },
        revert: () => { updates.splice(Math.min(index, updates.length), 0, update); paint(); },
        save: () => api('/api/staff/application-updates/' + encodeURIComponent(update.id), { method: 'DELETE' }),
      });
    } }) : null)) : [el('li', { class: 'd-sub', text: 'No employer emails yet.' })]));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
  const kind = el('select', { name: 'category', 'aria-label': 'Kind of update' }, Object.entries(UPDATE_KIND).map(([key, [label]]) => el('option', { value: key, text: label })));
  const from = el('input', { name: 'from', maxlength: '200', 'aria-label': 'From' });
  const subject = el('input', { name: 'subject', maxlength: '200', 'aria-label': 'Subject' });
  const day = el('input', { name: 'receivedOn', type: 'date', value: today, max: today, required: true, 'aria-label': 'Date received' });
  const save = el('button', { class: 'button primary compact', type: 'submit', text: 'Save update' });
  const form = el('form', { class: 'd-update-form' }, kind, day, from, subject, save);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const { update } = await api('/api/staff/applications/' + encodeURIComponent(item.applicationId) + '/updates', { method: 'POST',
        data: { category: kind.value, from: from.value.trim(), subject: subject.value.trim(), receivedOn: day.value } });
      updates.push(update);
      updates.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
      paint();
      from.value = ''; subject.value = ''; day.value = today;
      announce('Employer update saved. The customer sees it under this job.');
    } catch (error) { announce('Not saved: ' + error.message); }
    save.disabled = false;
    save.focus();
  });
  paint();
  return el('div', { class: 'd-updates-box' }, el('h4', { text: 'Employer emails' }), list,
    el('details', { class: 'd-more' }, el('summary', { text: 'Add an employer email' }), form));
}

const WEEKLY_SAID = { sent: 'Weekly update sent.', queued: 'Weekly update queued: no email sender is set up yet.',
  handed: 'Weekly update queued for the company Gmail. It goes out on the bridge’s next run, within a few minutes.',
  failed: 'The email did not go out. It will be tried again on the next run.', 'already-sent': 'Today’s weekly update was already sent.' };
const WEEKLY_FROM = { gateway: 'Weekly updates go out every Monday morning through the application service.',
  cloudflare: 'Weekly updates go out every Monday morning by Cloudflare Email Sending.',
  gmail: 'Weekly updates go out every Monday morning from the company Gmail, through the Operations bridge.' };
// One weekly update's state: sent, waiting for the company Gmail, or why it has not gone out.
function weeklyState(mail, sender) {
  if (mail.sentAt) return 'Sent ' + dateLabel(mail.sentAt);
  const tries = mail.attempts ? ' · ' + mail.attempts + (mail.attempts === 1 ? ' try' : ' tries') : '';
  if (mail.gmailError) return 'Not sent yet' + tries + ' · ' + mail.gmailError;
  if (sender === 'gmail') return 'Waiting for the company Gmail' + tries;
  return mail.attempts ? 'Not sent yet' + tries : 'Waiting to send';
}
// The weekly update email: whether email can go out, the last five updates and a button to send this week's now.
function weeklySection(id, row, state) {
  const status = el('p', { class: 'd-sub' });
  const list = el('ul', { class: 'd-health' });
  const paint = (next) => {
    status.textContent = next.ready ? WEEKLY_FROM[next.sender] || 'Email is set up. Weekly updates go out every Monday morning.'
      : 'No email sender is set up yet, so weekly updates wait in the queue and go out once one is added.';
    list.replaceChildren(...(next.recent.length ? next.recent.map((mail) => el('li', {}, el('span', { text: 'Week of ' + dateLabel(mail.queuedAt) }),
      el('b', { text: weeklyState(mail, next.sender) })))
      : [el('li', {}, el('span', { text: 'No weekly updates yet' }))]));
  };
  const active = row?.serviceMode === 'active';
  const send = el('button', { class: 'button primary compact', type: 'button', text: 'Send this week’s update now', disabled: !active });
  send.addEventListener('click', async () => {
    send.disabled = true;
    try {
      const result = await api(personPath(id, 'weekly-email'), { method: 'POST', data: {} });
      paint(result);
      announce(WEEKLY_SAID[result.state] || 'Weekly update saved');
    } catch (error) { announce('Not sent: ' + error.message); }
    send.disabled = false;
    send.focus();
  });
  paint(state || { ready: false, recent: [] });
  return el('section', {}, el('h3', { text: 'Weekly update email' }), status, list,
    active ? null : el('p', { class: 'd-sub', text: 'Their Application Support is not on, so they get no weekly update.' }),
    el('div', { class: 'd-actions' }, send, el('a', { class: 'd-link', href: personPath(id, 'weekly'), target: '_blank', rel: 'noopener', text: 'Preview this week’s summary' })));
}

async function drill(id, email) {
  if (!panel.isConnected) document.body.append(scrim, panel, toastRegion);
  returnFocus = document.activeElement;
  const close = el('button', { class: 'button secondary compact', type: 'button', text: 'Close', onclick: closeDrill });
  panel.replaceChildren(el('div', { class: 'f-drill-head' }, el('div', {}, el('p', { class: 'd-sub', text: 'Customer' }), el('h2', { id: 'drill-title', text: email })), close),
    el('span', { class: 'd-skel is-block' }));
  panel.hidden = false; scrim.hidden = false; panel.focus();
  try {
    const [detail, linkedin, weekly, access] = await Promise.all([api(personPath(id, 'progress')),
      api(personPath(id, 'linkedin')).then((result) => result.linkedin).catch(() => ({ url: null, by: null })),
      api(personPath(id, 'weekly-email')).catch(() => null), api(personPath(id, 'services')).catch(() => null), accessReady]);
    const row = data.progress?.customers.find((item) => item.id === id);
    const [mode, modeTone] = MODE[row?.serviceMode] || ['Service off', 'muted'];
    const results = row ? [row.appliedTotal + ' applied', row.interviews ? row.interviews + ' interview' + (row.interviews === 1 ? '' : 's') : '',
      row.offers ? row.offers + ' offer' + (row.offers === 1 ? '' : 's') : ''].filter(Boolean).join(' · ') : '—';
    const tools = el('button', { class: 'button primary compact', type: 'button', text: 'Open full candidate tools' });
    tools.addEventListener('click', () => {
      closeDrill();
      const select = byId('candidate-select');
      if (select && [...select.options].some((option) => option.value === id)) { select.value = id; select.dispatchEvent(new Event('change', { bubbles: true })); }
      goTo('candidates');
    });
    const p = detail.permission;
    // DOM replaceChildren() prints a null as the word "null": a missing part (no access section) is left out.
    panel.replaceChildren(...[panel.firstChild,
      el('section', {}, el('h3', { text: 'Profile' }), el('ul', { class: 'd-health' },
        el('li', {}, el('span', { text: 'Name' }), el('b', { text: row?.name || '—' })),
        el('li', {}, el('span', { text: 'LinkedIn' }), linkedinValue(id, linkedin)),
        el('li', {}, el('span', { text: 'Application service' }), el('b', {}, el('span', { class: 'd-chip', 'data-tone': modeTone, text: mode }))),
        el('li', {}, el('span', { text: 'This week' }), el('b', { text: row ? row.appliedThisWeek + ' of ' + (row.weeklyGoal || '—') : '—' })),
        el('li', {}, el('span', { text: 'All time' }), el('b', { text: results })),
        el('li', {}, el('span', { text: 'Last update' }), el('b', { text: row?.lastUpdate ? dateLabel(row.lastUpdate) : '—' })),
        el('li', {}, el('span', { text: 'Waiting for the team to decide' }), el('b', { text: row?.pendingReview ?? '—' })),
        el('li', {}, el('span', { text: 'Average CV score' }), el('b', { text: [row?.atsAverage != null ? scoreText(row.atsAverage, 'ats-hound') : '',
          row?.matchAverage != null ? scoreText(row.matchAverage, 'requirements') : ''].filter(Boolean).join(' · ') || '—' })),
        el('li', {}, el('span', { text: 'Permission (self-declared)' }), el('b', { text: p?.end ? (p.type || 'Permission') + ' · ' + p.daysLeft + ' days left' : 'Not given' })))),
      el('section', {}, el('div', { class: 'd-actions' },
        el('button', { class: 'button secondary compact', type: 'button', text: 'Show their applications', onclick: () => { closeDrill(); setFilters({ customer: id }, true); } }),
        el('a', { class: 'button secondary compact', href: 'mailto:' + email, text: 'Email' }))),
      // Paid services with the purchase and expiry dates; owners give, change and remove access here (staff-access.js).
      access ? accessSection(id, access.services, access.catalogue) : null,
      el('section', {}, el('h3', { text: 'Deliverables' }), el('ul', { class: 'd-rows' }, detail.deliverables.map((item) => deliverableRow(id, item)))),
      el('section', {}, el('h3', { text: 'Applications and timeline' }), detail.applications.length ? el('ul', { class: 'd-rows' }, detail.applications.map((item) => el('li', {},
        el('div', { class: 'd-row-main' }, el('div', {}, el('h3', { text: item.role }), el('p', { class: 'd-company' }, el('span', { text: item.company }), scoreChip(item.atsScore, item.atsKind))),
          el('span', { class: 'd-chip', 'data-tone': item.stage === 'closed' ? 'muted' : null, text: STAGE[item.stage] || item.stage })),
        el('ol', { class: 'd-timeline' }, item.timeline.map((step) => el('li', {}, el('span', { text: (STAGE[step.stage] || step.stage) + (step.note ? ' · ' + step.note : '') }),
          el('time', { datetime: step.date, text: dateLabel(step.date) })))),
        applicationFacts(id, item), item.applicationId ? updatesBlock(item) : null))) : empty('No applications yet')),
      weeklySection(id, row, weekly),
      el('section', {}, el('h3', { text: 'Sessions' }), detail.sessions.length ? el('ul', { class: 'd-rows' }, detail.sessions.map((s) => el('li', { text: fmtTime(s.startsAt) + ' · ' + s.status }))) : el('p', { class: 'd-sub', text: 'No sessions booked' })),
      el('section', {}, el('div', { class: 'd-actions' }, tools))].filter((kid) => kid != null));
  } catch (error) {
    panel.replaceChildren(panel.firstChild, el('div', { class: 'd-error', role: 'alert', text: error.message }));
  }
}

// ---------- Navigation ----------
// Shows the view that holds the target (Today, Pipeline, Customers...), then scrolls to it. The address keeps the
// view's name, so a reload opens the same view.
const TARGETS = { pipeline: 'cc-pipeline', customers: 'cc-behind', bookings: 'cc-bookings', leads: 'leads', actions: 'cc-actions', engine: 'engine' };
// The leads board keeps its own date filter (staff-crm.js). A jump to leads first sets the days the click is about, so
// the board shows what was counted: the last 7 days for the New leads tile, every date for one lead's action.
function leadsFrom(choice) {
  const select = byId('leads')?.querySelector('.crm-dates select');
  if (select && select.value !== choice) {
    select.value = choice;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  goTo('leads');
}

function goTo(key) {
  const target = byId(TARGETS[key] || key);
  if (!target) return;
  const view = showViewFor(target);
  if (view === target) window.scrollTo({ top: 0 });
  else target.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
  history.replaceState(null, '', location.pathname + location.search + '#' + (view?.id || target.id));
}

// ---------- Command palette ----------
const palette = el('dialog', { class: 'd-dialog d-palette', 'aria-label': 'Command palette' });
const paletteInput = el('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cc-palette-list', 'aria-autocomplete': 'list', 'aria-label': 'Search customers, leads, pages and actions', autocomplete: 'off' });
const paletteList = el('ul', { id: 'cc-palette-list', role: 'listbox', 'aria-label': 'Results' });
palette.append(paletteInput, paletteList, el('p', { class: 'd-sub d-palette-hint', text: '↑ ↓ to move · Enter to run · Esc to close' }));
let paletteItems = [];
let paletteIndex = 0;
function commands() {
  const items = [];
  const people = new Map();
  for (const row of data.progress?.customers || []) people.set(row.id, { name: row.name || row.email, email: row.email });
  for (const row of data.overview?.pipeline || []) if (!people.has(row.candidateId)) people.set(row.candidateId, { name: row.name || row.email, email: row.email });
  for (const [id, person] of people) {
    items.push({ group: 'Customer', label: person.name, hint: person.email, run: () => drill(id, person.email) });
    items.push({ group: 'Customer', label: person.name + ': show applications', hint: person.email, run: () => setFilters({ customer: id }, true) });
  }
  for (const lead of data.leads || []) {
    items.push({ group: 'Lead', label: lead.name || lead.email, hint: lead.email + ' · ' + lead.status.replace('_', ' '), run: () => leadsFrom('all') });
    if (lead.status === 'new') items.push({ group: 'Lead', label: 'Mark ' + (lead.name || lead.email) + ' contacted', hint: 'with undo', run: () => {
      withUndo((lead.name || lead.email) + ' marked contacted', {
        apply: () => { lead.status = 'contacted'; }, revert: () => { lead.status = 'new'; },
        save: () => api('/api/staff/leads/' + encodeURIComponent(lead.id), { method: 'PATCH', data: { status: 'contacted', previousStatus: 'new' } }),
      });
    } });
  }
  for (const link of document.querySelectorAll('#staff-tabs a:not([hidden])')) {
    items.push({ group: 'Page', label: (link.querySelector('.s-tab-name') || link).textContent.trim(), hint: 'Tab', run: () => link.click() });
  }
  for (const [key, label] of [['customers', 'Customers behind'], ['actions', 'Today’s actions'], ['bookings', 'Bookings this week']]) items.push({ group: 'Page', label, hint: 'Today', run: () => goTo(key) });
  for (const view of [...PRESET_VIEWS, ...savedViews()]) items.push({ group: 'View', label: view.name, hint: 'Filter the pipeline', run: () => setFilters(view.filters, true) });
  items.push({ group: 'Action', label: 'Refresh now', hint: 'r', run: () => load({ quiet: true }) });
  items.push({ group: 'Action', label: paused ? 'Resume auto-refresh' : 'Pause auto-refresh', hint: 'p', run: togglePause });
  items.push({ group: 'Action', label: 'Export current view as CSV', hint: 'CSV', run: () => pipelineApi?.exportCsv() });
  items.push({ group: 'Action', label: 'Switch light or dark theme', hint: 'Theme', run: () => document.querySelector('[data-theme-toggle]')?.click() });
  items.push({ group: 'Action', label: 'Show keyboard shortcuts', hint: '?', run: openHelp });
  return items;
}
function paintPalette() {
  const words = paletteInput.value.toLowerCase().split(/\s+/).filter(Boolean);
  paletteItems = commands().filter((item) => words.every((word) => (item.group + ' ' + item.label + ' ' + item.hint).toLowerCase().includes(word))).slice(0, 40);
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
  paletteList.replaceChildren(...(paletteItems.length ? paletteItems.map((item, index) => {
    const option = el('li', { role: 'option', id: 'cc-option-' + index, 'aria-selected': String(index === paletteIndex) },
      el('span', { class: 'd-palette-group', text: item.group }), el('span', { class: 'd-palette-label', text: item.label }), el('span', { class: 'd-sub', text: item.hint }));
    option.addEventListener('click', () => runItem(index));
    option.addEventListener('mousemove', () => { if (paletteIndex !== index) { paletteIndex = index; paintPalette(); } });
    return option;
  }) : [el('li', { class: 'd-empty', text: 'No match. Try a name, an email or a page.' })]));
  paletteInput.setAttribute('aria-activedescendant', paletteItems.length ? 'cc-option-' + paletteIndex : '');
  paletteList.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
function runItem(index) { const item = paletteItems[index]; if (!item) return; palette.close(); item.run(); }
function openPalette() {
  if (!data.overview) return;
  if (help.open) help.close();
  paletteInput.value = ''; paletteIndex = 0; paintPalette();
  if (!palette.open) palette.showModal();
  paletteInput.focus();
}
paletteInput.addEventListener('input', () => { paletteIndex = 0; paintPalette(); });
paletteInput.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') { event.preventDefault(); paletteIndex = Math.min(paletteItems.length - 1, paletteIndex + 1); paintPalette(); }
  if (event.key === 'ArrowUp') { event.preventDefault(); paletteIndex = Math.max(0, paletteIndex - 1); paintPalette(); }
  if (event.key === 'Enter') { event.preventDefault(); runItem(paletteIndex); }
});
palette.addEventListener('click', (event) => { if (event.target === palette) palette.close(); });

// ---------- Shortcut help ----------
const SHORTCUTS = [['Ctrl K or ⌘ K', 'Command palette: customers, leads, pages, views and actions'], ['?', 'This sheet'], ['/', 'Search the pipeline'],
  ['j / k', 'Next or previous application (Pipeline tab; the row keys below work there)'], ['x', 'Select or clear the current row'], ['s', 'Change the status of the current row'], ['n', 'Edit the note of the current row'],
  ['f', 'Mark followed up (next check in 7 days)'], ['z', 'Snooze the follow-up to tomorrow'], ['e', 'Email the customer'], ['o or Enter', 'Open the customer'],
  ['a', 'Approvals waiting (the team decides the roles)'], ['g then c', 'Go to customers behind'], ['g then l', 'Go to leads'], ['g then a', 'Go to applications'], ['g then b', 'Go to bookings'],
  ['r', 'Refresh now'], ['p', 'Pause or resume auto-refresh'], ['Esc', 'Close a panel or dialog']];
const help = el('dialog', { class: 'd-dialog d-help', 'aria-labelledby': 'cc-help-title' },
  el('div', { class: 'd-card-head' }, el('h2', { id: 'cc-help-title', text: 'Keyboard shortcuts' }), el('button', { class: 'button secondary compact', type: 'button', text: 'Close', onclick: () => help.close() })),
  el('dl', { class: 'd-keys' }, SHORTCUTS.map(([keys, text]) => [el('dt', {}, ...keys.split(' ').map((part) => /^(or|then|\/)$/.test(part) ? ' ' + part + ' ' : el('kbd', { text: part }))), el('dd', { text })])),
  el('p', { class: 'd-sub', text: 'Every change shows an Undo button for a few seconds before it is saved.' }));
function openHelp() { if (palette.open) palette.close(); if (!help.open) help.showModal(); }
help.addEventListener('click', (event) => { if (event.target === help) help.close(); });

let goPending = 0;
document.addEventListener('keydown', (event) => {
  // Escape closes the customer panel even when focus left it (a button that was busy loses focus while disabled).
  if (event.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) { closeDrill(); return; }
  if (root.hidden || !data.overview) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); palette.open ? palette.close() : openPalette(); return; }
  if (event.ctrlKey || event.metaKey || event.altKey || typing(event.target) || document.querySelector('dialog[open]') || !panel.hidden || sheetIsOpen()) return;
  const key = event.key;
  if (Date.now() - goPending < 1500) {
    goPending = 0;
    const where = { c: 'customers', l: 'leads', a: 'pipeline', b: 'bookings' }[key];
    if (where) { event.preventDefault(); goTo(where); }
    return;
  }
  if (key === 'Enter' && event.target.closest?.('tr[data-id]')) { event.preventDefault(); pipelineApi?.open(); return; }
  // Row keys act on the pipeline only while the Pipeline tab is open.
  if ('jkxsnfzeo'.includes(key) && key.length === 1 && !pipelineRoot?.closest('.s-view')?.classList.contains('is-active')) return;
  const actions = {
    '?': openHelp, '/': () => { showViewFor(pipelineRoot); pipelineApi?.focusSearch(); }, j: () => pipelineApi?.move(1), k: () => pipelineApi?.move(-1), x: () => pipelineApi?.toggle(),
    s: () => pipelineApi?.status(), n: () => pipelineApi?.notes(), f: () => pipelineApi?.followed(), z: () => pipelineApi?.snooze(), e: () => pipelineApi?.email(),
    o: () => pipelineApi?.open(), a: () => goTo('actions'), r: () => load({ quiet: true }), p: togglePause, g: () => { goPending = Date.now(); },
  };
  if (actions[key]) { event.preventDefault(); actions[key](); }
});

async function start() {
  if (!root) return;
  let user;
  try { user = (await api('/api/session')).user; } catch { return; }
  if (!user?.can?.includes('ops')) return;
  canDelete = user.can.includes('delete');
  // A customer's name in the Customers table (staff-services.js) opens the same panel.
  document.addEventListener('gh:open-customer', (event) => drill(event.detail.id, event.detail.email));
  root.hidden = false;
  document.body.append(scrim, panel, palette, help, toastRegion);
  byId('s-search')?.addEventListener('click', openPalette);
  byId('s-help')?.addEventListener('click', openHelp);
  bindTips();
  load();
}
start();
