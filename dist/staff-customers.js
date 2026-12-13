// Operations > Customers: the customer dashboard (owners and admins; GET /api/staff/progress in customer-services.mjs).
// Totals for paying customers (team accounts are left out), today's jobs for the team, then every account grouped:
// needs attention, on track, no paid service yet, team accounts. Every total, card, number and today's job is clickable.
// A card opens the customer's workspace on this page, with four tabs:
//   Overview        this week, results, what needs doing, permission, LinkedIn and the path from CV to offer
//   Plan & access   each paid service, what it lets the agents do, and (owners) give, change or remove access
//   Resume & CVs    CV, LinkedIn, cover letter and interview work, every tailored CV with its score and the
//                   keywords the adverts asked for that the CVs lacked, and how CV scores line up with replies
//   Workflow        shortlisted to offer as a funnel, then every application with the CV it used and its timeline
// Presentation only: the server decides who may see and change what (a 403 keeps the panel hidden; staff-access.js
// shows the access buttons only to owners).
import { api, byId, dateLabel } from './portal-shared.js';
import { el, chip, say } from '/staff-crm-kit.js';
import { accessSection, accessReady } from '/staff-access.js';
import { cvView } from '/staff-cv-view.js';

const KEY = 'gh-customers-view';
const MODE = { active: ['Auto-apply on', 'good'], paused: ['Auto-apply paused', 'warn'], withdrawn: ['Auto-apply withdrawn', 'bad'] };
const MODE_OFF = ['Auto-apply off', 'muted'];
const STATUS = { attention: ['Needs attention', 'warn'], track: ['On track', 'good'], new: ['No service yet', 'muted'], team: ['Team account', 'info'] };
const GROUPS = [
  ['attention', 'Needs attention', 'Paying customers who are behind, or waiting on the team.'],
  ['track', 'On track', 'Paying customers with nothing waiting on the team.'],
  ['new', 'No paid service yet', 'Accounts without a paid service. Give one under Plan & access.'],
  ['team', 'Team accounts', 'Owners and teammates. Left out of the totals.'],
];
const SHOW = [['customers', 'Customers'], ['attention', 'Need attention'], ['track', 'On track'], ['new', 'No service yet'], ['all', 'All accounts']];
// Filters reached from the totals at the top; the count line names them.
const SHOW_MORE = { review: 'Waiting for customers', results: 'Interviews or offers', ending: 'Service ending in 14 days' };
const SORTS = [
  ['attention', 'Most to do first'], ['behind', 'Furthest behind weekly goal'], ['recent', 'Latest activity'],
  ['service-end', 'Service ending soonest'], ['permission', 'Permission ending soonest'], ['newest', 'Newest account'], ['name', 'Name A to Z'],
];
const GROUP_LIMIT = 6;
const LIST_LIMIT = 10;
const TABS = [['overview', 'Overview'], ['plan', 'Plan & access'], ['resume', 'Resume & CVs'], ['workflow', 'Workflow'],
  ['account', 'Account & sign-ins'], ['emails', 'Emails & reports'], ['timeline', 'Timeline']];
// The customer file (customer-file.mjs): sign-in methods, timeline groups and the steps worth flagging.
const METHOD = { google: 'Google', password: 'Email and password', email: 'Emailed code', platform: 'Hosting sign-in' };
const KIND = { customer: 'Customer', staff: 'Team', agent: 'Agent', system: 'System', visitor: 'Website' };
const TIMELINE = [['all', 'All'], ['account', 'Sign-in and security'], ['customer', 'Customer'], ['team', 'Team'], ['agent', 'Agents'], ['system', 'System'], ['website', 'Website']];
const ALERT = new Set(['Wrong password entered', 'Sign-in paused after wrong passwords', 'Emailed code locked after wrong tries']);
const MAIL = { weekly: 'Weekly report', welcome: 'Welcome email', onboarding: 'Finish setting up reminder', reconnect: 'Reconnect mailbox',
  'sent-email': 'Application email sent' };
const words = (text) => String(text || '').replace(/[-_]+/g, ' ').replace(/^./, (first) => first.toUpperCase());
const moment = new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Dublin' });
const when = (value) => value ? moment.format(new Date(value)) : '—';
const regions = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const where = (details) => [details?.method ? METHOD[details.method] || details.method : '',
  details?.country ? (regions?.of(details.country) || details.country) : '', details?.device].filter(Boolean).join(' · ');
// Digits only, for a wa.me link; an Irish number written 087... becomes 35387...
const waDigits = (phone) => { const digits = String(phone).replace(/\D/g, ''); return digits.startsWith('0') && !digits.startsWith('00') ? '353' + digits.slice(1) : digits.replace(/^00/, ''); };
// What each paid service lets the Apply Desk agents do (server/agents.mjs, AGENT_*_SERVICES).
const COVERS = {
  'application-support': 'Finds jobs, tailors a CV and cover letter for each, and applies.',
  'job-search': 'Finds and shortlists jobs for the customer to approve.',
  'interview-prep': 'Mock interviews and interview preparation.',
  'cv-rewrite': 'A full rewrite of the base CV.',
  linkedin: 'LinkedIn profile rewrite, scored before and after.',
  'career-launch': 'CV rewrite, LinkedIn, cover letters and mock interviews.',
};
const WORK = [
  ['Find jobs', ['application-support', 'job-search']], ['Tailor CVs', ['application-support']], ['Apply', ['application-support']],
  ['CV rewrite', ['cv-rewrite', 'career-launch']], ['LinkedIn', ['linkedin', 'career-launch']],
  ['Cover letters', ['application-support', 'career-launch']], ['Mock interview', ['interview-prep', 'career-launch']],
];
const DELIVERABLE_SERVICES = { cv: WORK[3][1], linkedin: WORK[4][1], 'cover-letter': WORK[5][1], interview: WORK[6][1] };
const DELIVERABLE = { not_started: ['Not started', 'muted'], in_progress: ['In progress', 'warn'], delivered: ['Delivered', 'good'] };
const STAGE = { shortlisted: ['Waiting for customer', 'warn'], approved: ['Approved', 'info'], declined: ['Declined', 'muted'], closed: ['Job closed', 'muted'],
  submitted: ['Submitted', 'info'], reply: ['Employer replied', 'info'], interview: ['Interview', 'good'], offer: ['Offer', 'good'],
  rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'] };
const FUNNEL = [['shortlisted', 'Shortlisted'], ['approved', 'Approved'], ['submitted', 'Submitted'], ['reply', 'Replied'], ['interview', 'Interview'], ['offer', 'Offer']];
const STAGE_FILTERS = [['all', 'All'], ['waiting', 'Waiting for customer'], ['approved', 'Approved, not sent'], ['submitted', 'Submitted'],
  ['reply', 'Replied'], ['interview', 'Interview'], ['offer', 'Offer'], ['ended', 'Ended']];
const ATS_KIND = { 'ats-hound': ['ATS', ''], requirements: ['Match', '%'] };

const cd = { rows: [], actions: [], show: 'customers', mode: '', service: '', sort: 'attention', q: '', view: 'cards', open: new Set(), todayAll: false };
const feedback = byId('progress-feedback');
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
const nameOf = (row) => row.name || row.email;
const paying = (row) => (row.services || []).length > 0;
const statusOf = (row) => row.team ? 'team' : !paying(row) ? 'new' : row.behind.length ? 'attention' : 'track';
const initials = (row) => (row.name || row.email || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('');
const soonestService = (row) => Math.min(...(row.services || []).map((item) => item.daysLeft ?? Infinity), Infinity);
const person = (id, part) => '/api/staff/candidates/' + encodeURIComponent(id) + '/' + part;
const openRecord = (row) => document.dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: row.id, email: row.email } }));
const average = (list) => list.length ? Math.round(list.reduce((sum, value) => sum + value, 0) / list.length) : null;
const scoreText = (score, kind) => (ATS_KIND[kind]?.[0] || 'Score') + ' ' + score + (ATS_KIND[kind]?.[1] || '');
const scoreTone = (score) => score >= 80 ? 'good' : score >= 65 ? 'warn' : 'bad';
const scoreChip = (score, kind) => Number.isFinite(score) ? chip(scoreText(score, kind), scoreTone(score)) : null;
const stageChip = (stage) => chip(...(STAGE[stage] || [stage, 'muted']));
// Clicks on a link, button or field inside a card do their own job; anywhere else on the card opens the customer.
const isControl = (target) => Boolean(target.closest('a, button, input, select, textarea, label, form, summary'));

function remember() {
  sessionStorage.setItem(KEY, JSON.stringify({ show: cd.show, mode: cd.mode, service: cd.service, sort: cd.sort, view: cd.view }));
}
function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || '{}') || {};
    if (SHOW.some(([id]) => id === saved.show) || SHOW_MORE[saved.show]) cd.show = saved.show;
    if (['', 'active', 'paused', 'withdrawn', 'off'].includes(saved.mode)) cd.mode = saved.mode;
    if (typeof saved.service === 'string') cd.service = saved.service;
    if (SORTS.some(([id]) => id === saved.sort)) cd.sort = saved.sort;
    if (saved.view === 'table' || saved.view === 'cards') cd.view = saved.view;
  } catch { /* a broken saved view falls back to the defaults */ }
}

function meter(ratio, label, tone = '') {
  const bar = el('span', { class: 'cd-meter', role: 'img', 'data-tone': tone || null, 'aria-label': label + ': ' + Math.round(Math.max(0, Math.min(1, ratio)) * 100) + '%' }, el('span'));
  bar.style.setProperty('--p', String(Math.max(0, Math.min(1, ratio))));
  return bar;
}

// ---------- Totals ----------
function kpi(label, value, detail, { tone = '', show = null, bar = null, onclick = null, pressed = null } = {}) {
  const press = show ? () => setShow(cd.show === show ? 'customers' : show) : onclick;
  return el(press ? 'button' : 'div', { class: 'cd-kpi', type: press ? 'button' : null, 'data-tone': tone || null,
    'aria-pressed': show ? String(cd.show === show) : pressed === null ? null : String(pressed), onclick: press },
  el('span', { class: 'cd-kpi-label', text: label }), el('strong', { class: 'cd-kpi-value', text: value }),
  bar === null ? null : meter(bar, label), el('span', { class: 'cd-kpi-detail', text: detail }));
}

function paintTotals() {
  const people = cd.rows.filter((row) => !row.team);
  const customers = people.filter(paying);
  const team = cd.rows.length - people.length;
  const attention = customers.filter((row) => row.behind.length).length;
  const goal = customers.reduce((sum, row) => sum + (row.weeklyGoal || 0), 0);
  const appliedGoal = customers.reduce((sum, row) => sum + (row.weeklyGoal ? Math.min(row.appliedThisWeek, row.weeklyGoal) : 0), 0);
  const applied = people.reduce((sum, row) => sum + row.appliedThisWeek, 0);
  const waiting = people.filter((row) => row.pendingReview);
  const review = waiting.reduce((sum, row) => sum + row.pendingReview, 0);
  const interviews = people.reduce((sum, row) => sum + row.interviews, 0);
  const offers = people.reduce((sum, row) => sum + row.offers, 0);
  const ending = people.filter((row) => soonestService(row) <= 14).length;
  const behindFirst = cd.sort === 'behind' && cd.show === 'customers';
  byId('cd-kpis').replaceChildren(
    kpi('Paying customers', String(customers.length), [plural(people.length - customers.length, 'account') + ' without a service', team ? plural(team, 'team account') : ''].filter(Boolean).join(' · '), { show: 'customers' }),
    kpi('Need attention', String(attention), attention ? 'Press to see who' : 'Every customer is on track', { tone: attention ? 'warn' : 'good', show: 'attention' }),
    kpi('Applied this week', String(applied), goal ? appliedGoal + ' of ' + goal + ' toward weekly goals · press to sort' : 'No weekly goals set', { bar: goal ? appliedGoal / goal : null,
      pressed: behindFirst, onclick: () => { cd.sort = behindFirst ? 'attention' : 'behind'; cd.show = 'customers'; refresh(); } }),
    kpi('Waiting for customers', String(review), review ? 'Jobs to approve, across ' + plural(waiting.length, 'customer') : 'Nothing to review', { tone: review ? 'info' : '', show: 'review' }),
    kpi('Interviews · offers', interviews + ' · ' + offers, 'All time, every customer', { tone: offers ? 'good' : '', show: 'results' }),
    kpi('Ending in 14 days', String(ending), ending ? 'Services to renew or close' : 'No service ends soon', { tone: ending ? 'warn' : '', show: 'ending' }));
}

// ---------- Today ----------
function paintToday() {
  const list = byId('founder-actions');
  const byEmail = new Map(cd.rows.map((row) => [row.email.toLowerCase(), row]));
  const item = (text) => {
    const email = text.match(/[^\s@,;:()]+@[^\s@,;:()]+\.[a-z]{2,}/i)?.[0]?.toLowerCase();
    const row = email && byEmail.get(email);
    return el('li', {}, row ? el('button', { type: 'button', class: 'cd-today-item', text, 'aria-label': text + '. Open ' + nameOf(row),
      onclick: () => openWorkspace(row, 'overview') }) : el('span', { text }));
  };
  const shown = cd.todayAll ? cd.actions : cd.actions.slice(0, 4);
  list.replaceChildren(...(cd.actions.length ? shown.map(item) : [el('li', { class: 'cd-empty', text: 'Nothing scheduled for today.' })]),
    ...(cd.actions.length > 4 ? [el('li', { class: 'cd-more-row' }, el('button', { type: 'button', class: 'gh-link-button', 'aria-expanded': String(cd.todayAll),
      text: cd.todayAll ? 'Show fewer' : 'Show all ' + cd.actions.length, onclick: () => { cd.todayAll = !cd.todayAll; paintToday(); list.querySelector('.cd-more-row button')?.focus(); } }))] : []));
  byId('cd-today-count').textContent = cd.actions.length ? String(cd.actions.length) : '';
}

// ---------- Controls ----------
function refresh() {
  remember();
  paintControls();
  paintTotals();
  paintList();
}
function setShow(show) {
  cd.show = show;
  refresh();
}

function paintControls() {
  byId('cd-show').replaceChildren(...SHOW.map(([id, label]) => el('button', { type: 'button', 'aria-pressed': String(cd.show === id), text: label,
    onclick: () => setShow(id) })));
  const services = [...new Map(cd.rows.flatMap((row) => (row.services || []).map((item) => [item.service, item.label]))).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const service = byId('cd-service');
  service.replaceChildren(el('option', { value: '', text: 'Any service' }), ...services.map(([id, label]) => el('option', { value: id, text: label })));
  service.value = services.some(([id]) => id === cd.service) ? cd.service : '';
  byId('cd-mode').value = cd.mode;
  byId('cd-sort').value = cd.sort;
  for (const [id, view] of [['cd-view-cards', 'cards'], ['cd-view-table', 'table']]) byId(id).setAttribute('aria-pressed', String(cd.view === view));
}

function matchesShow(row) {
  switch (cd.show) {
    case 'all': return true;
    case 'customers': return !row.team && paying(row);
    case 'review': return !row.team && row.pendingReview > 0;
    case 'results': return !row.team && (row.interviews > 0 || row.offers > 0);
    case 'ending': return !row.team && soonestService(row) <= 14;
    default: return statusOf(row) === cd.show;
  }
}

function matches(row) {
  if (!matchesShow(row)) return false;
  if (cd.mode && (cd.mode === 'off' ? MODE[row.serviceMode] : row.serviceMode !== cd.mode)) return false;
  if (cd.service && !(row.services || []).some((item) => item.service === cd.service)) return false;
  if (cd.q) {
    const text = [row.name, row.email, ...(row.services || []).map((item) => item.label)].join(' ').toLowerCase();
    if (!cd.q.split(/\s+/).every((word) => text.includes(word))) return false;
  }
  return true;
}

const SORT_BY = {
  attention: (a, b) => b.behind.length - a.behind.length || b.pendingReview - a.pendingReview || nameOf(a).localeCompare(nameOf(b)),
  behind: (a, b) => ((b.weeklyGoal || 0) - b.appliedThisWeek) - ((a.weeklyGoal || 0) - a.appliedThisWeek) || nameOf(a).localeCompare(nameOf(b)),
  recent: (a, b) => String(b.lastUpdate || '').localeCompare(String(a.lastUpdate || '')),
  'service-end': (a, b) => soonestService(a) - soonestService(b),
  permission: (a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity),
  newest: (a, b) => String(b.joinedAt || '').localeCompare(String(a.joinedAt || '')),
  name: (a, b) => nameOf(a).localeCompare(nameOf(b)),
};

// ---------- LinkedIn link (open, add or change; the customer sees a saved link in Profile and My services) ----------
function linkedinControl(row, tag = 'div') {
  const box = el(tag, { class: 'cd-li' });
  const who = nameOf(row);
  const show = () => {
    box.replaceChildren();
    if (row.linkedin) box.append(el('a', { class: 'd-link', href: row.linkedin, target: '_blank', rel: 'noopener noreferrer', text: 'LinkedIn', title: row.linkedin }), ' ');
    box.append(el('button', { type: 'button', class: 'gh-link-button', text: row.linkedin ? 'Edit' : 'Add LinkedIn',
      'aria-label': (row.linkedin ? 'Edit' : 'Add') + ' the LinkedIn link for ' + who, onclick: edit }));
  };
  function edit() {
    // Plain text, not type=url: people type links without https://, and the server adds it.
    const input = el('input', { type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', name: 'url', maxlength: '300', value: row.linkedin || '',
      'aria-label': 'LinkedIn link for ' + who });
    const save = el('button', { type: 'submit', class: 'button primary compact', text: 'Save' });
    const form = el('form', { class: 'gh-li-form' }, input, save,
      el('button', { type: 'button', class: 'button secondary compact', text: 'Cancel', onclick: () => { show(); box.querySelector('button')?.focus(); } }));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      save.disabled = true;
      try {
        const result = await api(person(row.id, 'linkedin'), { method: 'PUT', data: { url: input.value.trim() } });
        row.linkedin = result.linkedin.url;
        show();
        say(feedback, row.linkedin ? 'LinkedIn link saved for ' + who + '.' : 'LinkedIn link removed for ' + who + '.');
      } catch (error) {
        save.disabled = false;
        say(feedback, error.message, true);
        input.focus();
      }
    });
    box.replaceChildren(form);
    input.focus();
  }
  show();
  return box;
}

// ---------- One customer card ----------
function permissionText(row) {
  if (!row.permissionType && row.daysLeft === null) return 'Permission not given';
  return (row.permissionType || 'Permission type not given') + (row.daysLeft === null ? '' : ' · ' + row.daysLeft + ' days left');
}

// A number on a card; pressing it opens the workspace at the tab (and filter) the number is about.
function stat(row, value, label, tone, tab, options = {}) {
  return el('button', { type: 'button', class: 'cd-stat', 'data-tone': tone || null, 'aria-label': value + ' ' + label + '. Open ' + nameOf(row),
    onclick: () => openWorkspace(row, tab, options) }, el('strong', { text: value }), el('span', { text: label }));
}

function serviceChips(row) {
  const services = (row.services || []).map((item) => el('button', { type: 'button', class: 'cd-service', 'data-tone': item.daysLeft <= 7 ? 'warn' : null,
    'aria-label': item.label + ', ' + (item.daysLeft === 0 ? 'ends today' : item.daysLeft + ' days left') + '. Open plan and access for ' + nameOf(row),
    onclick: () => openWorkspace(row, 'plan') },
  item.label, el('small', { text: item.daysLeft <= 7 ? (item.daysLeft === 0 ? ' · ends today' : ' · ends in ' + plural(item.daysLeft, 'day')) : ' · to ' + dateLabel(item.expiresOn) })));
  return services.length ? services : [el('button', { type: 'button', class: 'cd-service is-none', text: 'No paid service · Plan & access',
    onclick: () => openWorkspace(row, 'plan') })];
}

// ---------- Apply Desk switch (Start / Pause) ----------
// The state words are the server's autopilotState (server/applydesk-autopilot.mjs). A button that cannot work is disabled and says why.
const AUTO = { ready: ['Ready to start', 'info'], 'missing-cv': ['Missing CV', 'warn'], 'needs-consent': ['Needs consent', 'warn'], 'no-facts': ['Missing facts', 'warn'],
  running: ['Running', 'good'], paused: ['Paused', 'muted'], 'service-ended': ['Service ended', 'bad'] };
const autoChip = (auto) => chip(...(AUTO[auto?.state] || ['Unknown', 'muted']));

// Sends one action with the version last seen. A stale version (409) asks the person to reload and refreshes the list.
async function autopilotAct(row, version, data, tell) {
  try {
    const result = await api(person(row.id, 'autopilot'), { method: 'PUT', data: { ...data, version } });
    tell('');
    return result.autopilot;
  } catch (error) {
    tell(error.message, true);
    // A stale version repaints the list from the server; the message is shown again on the page's own status line afterwards.
    if (/Reload/.test(error.message)) { await reload(); say(feedback, error.message, true); }
    return null;
  }
}

// A running customer can always be paused, even when a blocker (missing CV, no consent, service ended) wins the state word.
const autoButton = (auto) => {
  const step = auto.running ? { action: 'pause', label: 'Pause Apply Desk' } : { action: 'start', label: 'Start Apply Desk' };
  const can = auto.running || ['ready', 'paused'].includes(auto.state);
  return { ...step, can };
};
const autoShown = (row) => { const auto = row.autopilotState || {}; return !row.team && (paying(row) || auto.running || auto.state === 'service-ended'); };

function autopilotControl(row) {
  const auto = row.autopilotState;
  const box = el('div', { class: 'cd-auto' });
  if (!auto) return box;
  const note = el('small', { class: 'cd-auto-note', role: 'status', 'aria-live': 'polite' });
  const say2 = (text, error = false) => { note.textContent = text; note.toggleAttribute('data-error', error); };
  const who = nameOf(row);
  const { can, action, label } = autoButton(auto);
  const button = el('button', { type: 'button', class: 'button ' + (action === 'pause' ? 'secondary' : 'primary') + ' compact', text: label, 'aria-label': label + ' for ' + who,
    disabled: can ? null : true, title: can ? null : auto.missing.join(' ') });
  button.addEventListener('click', async () => {
    button.disabled = true;
    const saved = await autopilotAct(row, auto.version, { action }, say2);
    if (saved) { await reload(); return; }
    button.disabled = false;
  });
  box.append(autoChip(auto), button, can ? null : el('small', { class: 'cd-auto-why', text: auto.missing[0] || '' }), note);
  return box;
}

function card(row) {
  const status = statusOf(row);
  const [mode, modeTone] = MODE[row.serviceMode] || MODE_OFF;
  const goal = row.weeklyGoal || 0;
  const scores = [row.atsAverage === null ? '' : 'ATS ' + row.atsAverage, row.matchAverage === null ? '' : 'Match ' + row.matchAverage + '%'].filter(Boolean).join(' · ');
  const facts = [
    el('li', { 'data-tone': row.daysLeft !== null && row.daysLeft <= 60 ? 'warn' : null, text: permissionText(row) }),
    row.nextSession ? el('li', { text: 'Next session ' + dateLabel(row.nextSession) }) : null,
    row.deliverablesOpen ? el('li', { text: plural(row.deliverablesOpen, 'CV or LinkedIn job') + ' in progress' }) : null,
    el('li', { text: row.lastUpdate ? 'Last update ' + dateLabel(row.lastUpdate) : 'No updates yet' }),
  ];
  const item = el('li', { class: 'cd-card', 'data-status': status, 'data-id': row.id },
    el('div', { class: 'cd-card-head' },
      el('span', { class: 'cd-avatar', 'aria-hidden': 'true', text: initials(row) }),
      el('div', { class: 'cd-who' },
        el('button', { type: 'button', class: 'gh-link-button cd-name', text: nameOf(row), 'aria-label': 'Open ' + nameOf(row), onclick: () => openWorkspace(row, 'overview') }),
        el('span', { class: 'cd-email', text: row.email })),
      chip(...STATUS[status])),
    el('div', { class: 'cd-chips' }, row.team && !paying(row) ? null : chip(mode, modeTone), ...serviceChips(row)),
    el('div', { class: 'cd-week' },
      el('div', { class: 'cd-week-text' }, el('span', { text: 'This week' }),
        el('strong', { text: goal ? row.appliedThisWeek + ' of ' + goal + ' applied' : row.appliedThisWeek + ' applied · no goal set' })),
      goal ? meter(row.appliedThisWeek / goal, nameOf(row) + ' this week') : null),
    el('div', { class: 'cd-stats' },
      stat(row, String(row.pendingReview), 'to review', row.pendingReview ? 'info' : '', 'workflow', { stage: 'waiting' }),
      stat(row, String(row.appliedTotal), 'applied', '', 'workflow', { stage: 'submitted' }),
      stat(row, String(row.interviews), row.interviews === 1 ? 'interview' : 'interviews', row.interviews ? 'good' : '', 'workflow', { stage: 'interview' }),
      stat(row, String(row.offers), row.offers === 1 ? 'offer' : 'offers', row.offers ? 'good' : '', 'workflow', { stage: 'offer' }),
      stat(row, scores || '–', scores ? 'CV score' : 'no tailored CVs', '', 'resume')),
    row.behind.length && !row.team ? el('ul', { class: 'cd-needs', 'aria-label': 'What needs doing' }, row.behind.map((text) => el('li', { text }))) : null,
    el('ul', { class: 'cd-facts' }, facts),
    el('div', { class: 'cd-actions' },
      el('button', { type: 'button', class: 'button primary compact', text: 'Open', 'aria-label': 'Open ' + nameOf(row), onclick: () => openWorkspace(row, 'overview') }),
      el('button', { type: 'button', class: 'button secondary compact', text: 'Plan & access', 'aria-label': 'Plan and access for ' + nameOf(row), onclick: () => openWorkspace(row, 'plan') }),
      el('a', { class: 'button secondary compact', href: person(row.id, 'weekly'), target: '_blank', rel: 'noopener',
        text: 'Weekly summary', 'aria-label': 'Open the weekly summary for ' + nameOf(row) }),
      linkedinControl(row)),
    autoShown(row) ? autopilotControl(row) : null);
  item.addEventListener('click', (event) => { if (!isControl(event.target)) openWorkspace(row, 'overview'); });
  return item;
}

function tableRow(row) {
  const [mode, tone] = MODE[row.serviceMode] || MODE_OFF;
  const who = el('td', {}, el('button', { type: 'button', class: 'gh-link-button gh-row-open', text: nameOf(row), onclick: () => openWorkspace(row, 'overview') }),
    el('br'), el('span', { class: 'gh-small', text: row.email }));
  const service = el('td', {}, chip(mode, tone), ...(row.services || []).slice(0, 3).flatMap((item) => [el('br'), el('span', { class: 'gh-small', text: item.label + ' · to ' + dateLabel(item.expiresOn) })]));
  const week = el('td', {}, row.appliedThisWeek + (row.weeklyGoal ? ' of ' + row.weeklyGoal : '') + ' applied',
    row.pendingReview ? [el('br'), el('span', { class: 'gh-small', text: row.pendingReview + ' to review' })] : null);
  const results = [row.interviews ? plural(row.interviews, 'interview') : '', row.offers ? plural(row.offers, 'offer') : ''].filter(Boolean).join(' · ');
  const total = el('td', {}, row.appliedTotal + ' applied', results ? [el('br'), el('span', { class: 'gh-small', text: results })] : null);
  const scores = [row.atsAverage === null ? '' : 'ATS ' + row.atsAverage + ' of 100', row.matchAverage === null ? '' : 'Match ' + row.matchAverage + '%'].filter(Boolean).join(' · ');
  const status = statusOf(row);
  const needs = el('td', {}, status === 'attention' ? el('span', { text: row.behind.join('; ') }) : chip(...STATUS[status]),
    el('br'), el('span', { class: 'gh-small', text: permissionText(row) }));
  return el('tr', {}, who, linkedinControl(row, 'td'), service, week, total, el('td', { text: scores || 'No tailored CVs' }),
    el('td', { text: row.lastUpdate ? dateLabel(row.lastUpdate) : 'None yet' }), needs);
}

// One group of cards with its own "Show all N" (these lists are drawn after load, so compact.js does not see them).
function group([key, title, blurb], rows) {
  const open = cd.open.has(key);
  const shown = open ? rows : rows.slice(0, GROUP_LIMIT);
  const more = rows.length > GROUP_LIMIT ? el('button', { type: 'button', class: 'button secondary compact cd-group-more', 'aria-expanded': String(open),
    text: open ? 'Show fewer' : 'Show all ' + rows.length, onclick: () => {
      if (open) cd.open.delete(key); else cd.open.add(key);
      paintList();
      byId('cd-cards').querySelector('[data-group="' + key + '"] .cd-group-more')?.focus();
    } }) : null;
  return el('section', { class: 'cd-group', 'data-group': key, 'aria-labelledby': 'cd-group-' + key },
    el('div', { class: 'cd-group-head' },
      el('h3', { id: 'cd-group-' + key }, title, el('span', { class: 'cd-group-count', text: String(rows.length) })),
      el('p', { text: blurb })),
    el('ul', { class: 'cd-cards' }, shown.map(card)), more);
}

function paintList() {
  const shown = cd.rows.filter(matches).sort(SORT_BY[cd.sort] || SORT_BY.attention);
  const cards = byId('cd-cards');
  const table = byId('founder-customers');
  byId('cd-cards-box').hidden = cd.view !== 'cards';
  byId('cd-table-box').hidden = cd.view !== 'table';
  const empty = cd.rows.length ? 'No accounts match. Clear the filters or choose All accounts.' : 'No customers yet.';
  if (cd.view === 'cards') {
    const groups = GROUPS.map((entry) => [entry, shown.filter((row) => statusOf(row) === entry[0])]).filter(([, rows]) => rows.length);
    cards.replaceChildren(...(groups.length ? groups.map(([entry, rows]) => group(entry, rows)) : [el('p', { class: 'cd-empty', text: empty })]));
    table.replaceChildren();
  } else {
    table.replaceChildren(...(shown.length ? shown.map(tableRow) : [el('tr', {}, el('td', { colspan: '8', class: 'cd-empty', text: empty }))]));
    cards.replaceChildren();
  }
  const label = SHOW_MORE[cd.show] || SHOW.find(([id]) => id === cd.show)?.[1] || '';
  const narrowed = cd.mode || cd.service || cd.q || cd.show !== 'customers';
  byId('cd-count').textContent = (narrowed ? 'Showing ' + plural(shown.length, 'account') + ' · ' + label : plural(shown.length, 'paying customer'))
    + ' · ' + plural(cd.rows.length, 'account') + ' in all';
  byId('cd-clear').hidden = !narrowed;
}

// ---------- The customer workspace ----------
const ws = { dialog: null, row: null, tab: 'overview', stage: 'all', focusApp: null, detail: null, access: null, file: null, error: '', returnTo: null, token: 0,
  listAll: false, group: 'all', events: [], before: null };

function dialog() {
  if (ws.dialog) return ws.dialog;
  const box = el('dialog', { class: 'cd-ws dash', 'aria-labelledby': 'cd-ws-title' },
    el('div', { class: 'cd-ws-head', id: 'cd-ws-head' }),
    el('div', { class: 'cd-ws-tabs', id: 'cd-ws-tabs', role: 'tablist', 'aria-label': 'Customer workspace' }),
    el('p', { class: 'cd-ws-status', id: 'cd-ws-status', role: 'status', 'aria-live': 'polite' }),
    el('div', { class: 'cd-ws-body', id: 'cd-ws-body', role: 'tabpanel', tabindex: '-1' }));
  // A press on the dimmed page around the window closes it, like Escape.
  box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
  box.addEventListener('close', () => {
    ws.token++;
    const back = ws.returnTo?.isConnected ? ws.returnTo : byId('cd-cards').querySelector('[data-id="' + CSS.escape(ws.row?.id || '') + '"] .cd-name');
    back?.focus();
  });
  document.body.append(box);
  ws.dialog = box;
  return box;
}

const wsSay = (text, error = false) => { const line = byId('cd-ws-status'); line.textContent = text; line.toggleAttribute('data-error', error); };

async function openWorkspace(row, tab = 'overview', { stage = 'all', app = null } = {}) {
  const box = dialog();
  const same = ws.row?.id === row.id && box.open;
  Object.assign(ws, { row, tab, stage, focusApp: app, listAll: false });
  if (!box.open) { ws.returnTo = document.activeElement; box.showModal(); }
  paintHead();
  paintTabs();
  wsSay('');
  if (same && ws.detail) { paintBody(); return; }
  Object.assign(ws, { detail: null, access: null, file: null, autopilot: null, error: '', group: 'all', events: [], before: null, timelineLoaded: false });
  byId('cd-ws-body').replaceChildren(el('p', { class: 'cd-ws-loading', text: 'Loading ' + nameOf(row) + '…' }));
  const token = ++ws.token;
  try {
    const [detail, access, file, autopilot] = await Promise.all([api(person(row.id, 'progress')), api(person(row.id, 'services')).catch(() => null),
      api(person(row.id, 'file')).then((result) => result.file).catch(() => null), api(person(row.id, 'autopilot')).then((result) => result.autopilot).catch(() => null), accessReady]);
    if (token !== ws.token) return;
    Object.assign(ws, { detail, access, file, autopilot });
  } catch (error) {
    if (token !== ws.token) return;
    ws.error = error.message;
  }
  paintBody();
}

function paintHead() {
  const row = ws.row;
  const [mode, modeTone] = MODE[row.serviceMode] || MODE_OFF;
  byId('cd-ws-head').replaceChildren(
    el('span', { class: 'cd-avatar is-large', 'aria-hidden': 'true', text: initials(row) }),
    el('div', { class: 'cd-ws-who' },
      el('h2', { id: 'cd-ws-title', text: nameOf(row) }),
      el('p', {}, el('span', { text: row.email }), row.joinedAt ? el('span', { text: ' · joined ' + dateLabel(row.joinedAt) }) : null),
      el('div', { class: 'cd-chips' }, chip(...STATUS[statusOf(row)]), chip(mode, modeTone), ...(row.services || []).map((item) => chip(item.label + ' · ' + (item.daysLeft > 365 ? 'to ' + dateLabel(item.expiresOn) : plural(item.daysLeft, 'day') + ' left'), item.daysLeft <= 7 ? 'warn' : 'info')))),
    el('button', { type: 'button', class: 'button secondary compact cd-ws-close', text: 'Close', onclick: () => ws.dialog.close() }));
}

function setTab(tab, options = {}) {
  if (tab === 'timeline' && ws.tab !== 'timeline') ws.timelineLoaded = false;
  Object.assign(ws, { tab, stage: options.stage || ws.stage, focusApp: options.app ?? null, listAll: false });
  if (!options.stage && tab !== 'workflow') ws.stage = 'all';
  paintTabs();
  paintBody();
  byId('cd-ws-tabs').querySelector('[aria-selected="true"]')?.focus();
}

function paintTabs() {
  const list = byId('cd-ws-tabs');
  list.replaceChildren(...TABS.map(([id, label]) => el('button', { type: 'button', role: 'tab', id: 'cd-ws-tab-' + id, 'aria-controls': 'cd-ws-body',
    'aria-selected': String(ws.tab === id), tabindex: ws.tab === id ? '0' : '-1', text: label, onclick: () => setTab(id) })));
  byId('cd-ws-body').setAttribute('aria-labelledby', 'cd-ws-tab-' + ws.tab);
  list.onkeydown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -TABS.length, End: TABS.length }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = TABS.findIndex(([id]) => id === ws.tab);
    setTab(TABS[Math.max(0, Math.min(TABS.length - 1, index + step))][0]);
  };
}

function paintBody() {
  const body = byId('cd-ws-body');
  if (ws.error) { body.replaceChildren(el('p', { class: 'cd-ws-error', role: 'alert', text: 'Could not load this customer: ' + ws.error })); return; }
  if (!ws.detail) return;
  const paint = { overview: overviewTab, plan: planTab, resume: resumeTab, workflow: workflowTab, account: accountTab, emails: emailsTab, timeline: timelineTab }[ws.tab] || overviewTab;
  body.replaceChildren(...paint());
  if (ws.focusApp) {
    const target = body.querySelector('[data-app="' + CSS.escape(ws.focusApp) + '"]');
    if (target) {
      target.classList.add('is-focus');
      target.querySelector('details')?.setAttribute('open', '');
      target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }
}

// Which stages an application has reached, from its timeline. A reply, interview, offer or "unsuccessful" means it was sent.
function reached(app) {
  const has = new Set([app.stage, ...app.timeline.map((step) => step.stage)]);
  const offer = has.has('offer');
  const interview = offer || has.has('interview');
  const reply = interview || has.has('reply') || has.has('rejected');
  const submitted = reply || has.has('submitted') || has.has('withdrawn');
  return { shortlisted: true, approved: submitted || has.has('approved'), submitted, reply, interview, offer };
}

function stageMatch(app, filter) {
  const done = reached(app);
  switch (filter) {
    case 'all': return true;
    case 'waiting': return app.stage === 'shortlisted';
    case 'approved': return app.stage === 'approved';
    case 'ended': return ['declined', 'closed', 'rejected', 'withdrawn'].includes(app.stage);
    default: return Boolean(done[filter]);
  }
}

const card2 = (title, ...kids) => el('section', { class: 'cd-ws-card' }, title ? el('h3', { text: title }) : null, ...kids);
const fact = (label, value, tone = '') => el('li', { 'data-tone': tone || null }, el('span', { text: label }), el('b', {}, value));

// The path from CV to offer in one line: each step opens the tab it is about.
function journey(detail) {
  const apps = detail.applications;
  const cv = detail.deliverables.find((item) => item.service === 'cv');
  const tailored = apps.filter((app) => app.cvVersionId);
  const scores = tailored.filter((app) => Number.isFinite(app.atsScore)).map((app) => app.atsScore);
  const counts = FUNNEL.map(([key]) => apps.filter((app) => reached(app)[key]).length);
  const steps = [
    ['CV rewrite', cv ? DELIVERABLE[cv.status][0] : '—', 'resume', {}],
    ['Tailored CVs', tailored.length + (scores.length ? ' · avg ' + average(scores) : ''), 'resume', {}],
    ['Shortlisted', String(counts[0]), 'workflow', { stage: 'all' }],
    ['Submitted', String(counts[2]), 'workflow', { stage: 'submitted' }],
    ['Replied', String(counts[3]), 'workflow', { stage: 'reply' }],
    ['Interview', String(counts[4]), 'workflow', { stage: 'interview' }],
    ['Offer', String(counts[5]), 'workflow', { stage: 'offer' }],
  ];
  return el('ol', { class: 'cd-journey', 'aria-label': 'From CV to offer' }, steps.map(([label, value, tab, options]) =>
    el('li', {}, el('button', { type: 'button', onclick: () => setTab(tab, options), 'aria-label': label + ': ' + value + '. Open ' + (tab === 'resume' ? 'Resume and CVs' : 'Workflow') },
      el('strong', { text: value }), el('span', { text: label })))));
}

function overviewTab() {
  const row = ws.row;
  const detail = ws.detail;
  const goal = row.weeklyGoal || 0;
  const next = detail.sessions.find((item) => item.status === 'booked' && item.startsAt > new Date().toISOString());
  const p = detail.permission;
  return [
    card2('From CV to offer', journey(detail)),
    contactCard(),
    el('div', { class: 'cd-ws-grid' },
      card2('This week',
        el('p', { class: 'cd-ws-big', text: goal ? row.appliedThisWeek + ' of ' + goal + ' applied' : row.appliedThisWeek + ' applied' }),
        goal ? meter(row.appliedThisWeek / goal, 'This week toward the goal', row.appliedThisWeek >= goal ? 'good' : '') : el('p', { class: 'cd-ws-sub', text: 'No weekly goal set by the customer.' }),
        el('div', { class: 'cd-stats is-wide' },
          stat(row, String(row.pendingReview), 'to review', row.pendingReview ? 'info' : '', 'workflow', { stage: 'waiting' }),
          stat(row, String(row.appliedTotal), 'applied', '', 'workflow', { stage: 'submitted' }),
          stat(row, String(row.interviews), row.interviews === 1 ? 'interview' : 'interviews', row.interviews ? 'good' : '', 'workflow', { stage: 'interview' }),
          stat(row, String(row.offers), row.offers === 1 ? 'offer' : 'offers', row.offers ? 'good' : '', 'workflow', { stage: 'offer' }))),
      card2('What needs doing', row.behind.length
        ? el('ul', { class: 'cd-needs' }, row.behind.map((text) => el('li', { text })))
        : el('p', { class: 'cd-ws-sub', text: row.team ? 'Team account: nothing is tracked.' : paying(row) ? 'Nothing is waiting on the team.' : 'No paid service yet. Give one under Plan & access.' }),
      paying(row) ? null : el('button', { type: 'button', class: 'button secondary compact', text: 'Go to Plan & access', onclick: () => setTab('plan') }))),
    autoShown(row) ? autopilotPanel() : null,
    card2('Details', el('ul', { class: 'cd-ws-facts' },
      fact('Permission (self-declared)', p?.end ? (p.type || 'Permission') + ' · ends ' + dateLabel(p.end) + ' · ' + plural(p.daysLeft, 'day') + ' left' : 'Not given', p?.daysLeft !== null && p?.daysLeft <= 60 ? 'warn' : ''),
      fact('Next 1-on-1 session', next ? dateLabel(next.startsAt) : 'None booked'),
      fact('Last update', row.lastUpdate ? dateLabel(row.lastUpdate) : 'None yet'),
      fact('Joined', row.joinedAt ? dateLabel(row.joinedAt) : '—'),
      ws.file ? null : fact('LinkedIn', linkedinControl(row, 'span')))),
    el('div', { class: 'cd-ws-actions' },
      el('a', { class: 'button secondary compact', href: 'mailto:' + row.email, text: 'Email ' + (row.name ? row.name.split(' ')[0] : 'customer') }),
      el('a', { class: 'button secondary compact', href: person(row.id, 'weekly'), target: '_blank', rel: 'noopener', text: 'Weekly summary' }),
      el('button', { type: 'button', class: 'button secondary compact', text: 'Open the full record', onclick: () => { ws.dialog.close(); openRecord(row); } })),
  ];
}

// ---------- Apply Desk panel (customer file) ----------
function autopilotPanel() {
  const row = ws.row;
  const auto = ws.autopilot;
  if (!auto) return null;
  const note = el('p', { class: 'cd-ws-sub cd-auto-note', role: 'status', 'aria-live': 'polite' });
  const say2 = (text, error = false) => { note.textContent = text; note.toggleAttribute('data-error', error); };
  // A saved change repaints the panel from the server's answer and refreshes the list behind it.
  const act = async (data) => {
    const saved = await autopilotAct(row, auto.version, data, say2);
    if (saved) { ws.autopilot = saved; reload(); paintBody(); } else { try { ws.autopilot = (await api(person(row.id, 'autopilot'))).autopilot; } catch { /* keeps the old panel */ } }
  };
  const run = auto.lastRun;
  const { can, action: nextAction, label: nextLabel } = autoButton(auto);
  const goal = row.weeklyGoal || 0;
  const start = el('button', { type: 'button', class: 'button ' + (nextAction === 'pause' ? 'secondary' : 'primary') + ' compact', text: nextLabel,
    disabled: can ? null : true, onclick: () => act({ action: nextAction }) });
  const capInput = el('input', { type: 'number', min: '1', max: '20', step: '1', inputmode: 'numeric', name: 'dailyCap', value: String(auto.dailyCap) });
  const capForm = el('form', { class: 'cd-auto-form', onsubmit: (event) => { event.preventDefault(); act({ action: 'cap', dailyCap: Number(capInput.value) }); } },
    el('label', {}, 'Daily cap', capInput), el('button', { type: 'submit', class: 'button secondary compact', text: 'Save cap' }));
  let standing;
  if (auto.teamRecorded) {
    const c = auto.teamConsent;
    standing = el('div', {},
      el('p', { class: 'cd-ws-sub', text: 'Recorded ' + dateLabel(c.at) + ' by ' + c.by + ' (' + c.channel + '): ' + c.note + (c.confirmedAt ? ' Customer confirmed ' + dateLabel(c.confirmedAt) + '.' : ' Waiting for the customer to confirm.') }),
      el('button', { type: 'button', class: 'button secondary compact', text: 'Withdraw standing OK', onclick: () => act({ action: 'team-off' }) }));
  } else {
    const channel = el('select', { name: 'channel' }, ['form', 'email', 'call'].map((id) => el('option', { value: id, text: { form: 'Form', email: 'Email', call: 'Call' }[id] })));
    const text = el('textarea', { name: 'note', rows: '2', maxlength: '500' });
    standing = el('form', { class: 'cd-auto-form is-stack', onsubmit: (event) => { event.preventDefault(); act({ action: 'team-on', channel: channel.value, note: text.value }); } },
      el('label', {}, 'How the customer agreed', channel), el('label', {}, 'Note', text),
      el('button', { type: 'submit', class: 'button secondary compact', text: 'Record standing OK' }));
  }
  return card2('Apply Desk',
    el('div', { class: 'cd-auto' }, autoChip(auto), start, can ? null : el('small', { class: 'cd-auto-why', text: auto.missing.join(' ') })),
    el('ul', { class: 'cd-ws-facts' },
      fact('Last run', run ? dateLabel(run.finishedAt) + ' · found ' + (run.found ?? 0) + ' · built ' + (run.built ?? 0) + (run.avgAts == null ? '' : ' · average ATS ' + run.avgAts) : 'No run yet'),
      fact('Applied this week', goal ? row.appliedThisWeek + ' of ' + goal : row.appliedThisWeek + ' · no goal set'),
      fact('Email tracking', auto.mailbox ? 'On' : auto.mailboxReconnect ? 'Off · mailbox needs reconnecting' : 'Off', auto.mailboxReconnect ? 'warn' : ''),
      fact('Daily cap', capForm),
      fact('Standing OK', standing)),
    note);
}

// ---------- Plan & access ----------
const ws_plan = { summary: null };

function planSummary() {
  const services = (ws.access?.services || ws.detail.services || []);
  const active = services.filter((item) => item.state === 'active');
  const live = new Set(active.map((item) => item.service));
  const cards = active.length ? el('ul', { class: 'cd-plans' }, active.map((item) => {
    const total = Math.max(1, Math.round((Date.parse(item.expiresOn) - Date.parse(item.purchasedOn)) / 86400000) + 1);
    const left = (item.daysLeft ?? 0) + 1;
    return el('li', { class: 'cd-plan', 'data-tone': item.daysLeft <= 14 ? 'warn' : null },
      el('div', { class: 'cd-plan-head' }, el('strong', { text: item.label }), chip(item.daysLeft === 0 ? 'Ends today' : item.daysLeft > 365 ? 'Over a year left' : plural(item.daysLeft, 'day') + ' left', item.daysLeft <= 14 ? 'warn' : 'good')),
      el('p', { class: 'cd-ws-sub', text: COVERS[item.service] || '' }),
      meter(left / total, item.label + ', time left', item.daysLeft <= 14 ? 'warn' : ''),
      el('p', { class: 'cd-plan-dates' }, el('span', { text: 'Bought ' + dateLabel(item.purchasedOn) }), el('span', { text: 'Expires ' + dateLabel(item.expiresOn) })));
  })) : el('p', { class: 'cd-ws-sub', text: 'No active paid service. The agents do no new work for this customer until one is given.' });
  const work = el('ul', { class: 'cd-work', 'aria-label': 'What the agents can do now' }, WORK.map(([label, needs]) => {
    const on = needs.some((service) => live.has(service));
    return el('li', { 'data-on': on ? 'true' : null }, el('span', { class: 'cd-dot', 'aria-hidden': 'true' }), label, el('span', { class: 'cd-hidden', text: on ? ': on' : ': off' }));
  }));
  return el('div', {}, card2('Active plans', cards), card2('What the agents can do now', work,
    el('p', { class: 'cd-ws-sub', text: 'Each kind of work runs only while a service that covers it is live. Removing access stops new work at once.' })));
}

function planTab() {
  ws_plan.summary = el('div', { class: 'cd-plan-summary' }, planSummary());
  return [ws_plan.summary,
    ws.access ? el('div', { class: 'cd-ws-card cd-ws-access' }, accessSection(ws.row.id, ws.access.services, ws.access.catalogue))
      : card2('Paid services', el('p', { class: 'cd-ws-error', text: 'Could not load the services. Press Refresh on the page and try again.' }))];
}

// After access is given, changed or removed: refresh the plan cards and the header, keep the access list as it is.
async function accessChanged(event) {
  reload();
  if (!ws.dialog?.open || event.detail?.id !== ws.row?.id) return;
  try {
    ws.access = await api(person(ws.row.id, 'services'));
    const fresh = ws.access.services.filter((item) => item.state === 'active').map(({ service, label, expiresOn, daysLeft }) => ({ service, label, expiresOn, daysLeft }));
    ws.row = { ...ws.row, services: fresh };
    paintHead();
    if (ws.tab === 'plan' && ws_plan.summary?.isConnected) ws_plan.summary.replaceChildren(planSummary());
  } catch { /* the access section already said what went wrong */ }
}

// ---------- Resume & CVs ----------
function deliverableRow(item, live) {
  const covered = (DELIVERABLE_SERVICES[item.service] || []).some((service) => live.has(service));
  const select = el('select', { 'aria-label': 'Status of ' + item.label }, Object.entries(DELIVERABLE).map(([key, [label]]) => el('option', { value: key, text: label })));
  select.value = item.status;
  const badge = el('span', {}, chip(...DELIVERABLE[item.status]));
  select.addEventListener('change', async () => {
    const previous = item.status;
    const next = select.value;
    select.disabled = true;
    try {
      await api(person(ws.row.id, 'deliverables'), { method: 'PUT', data: { service: item.service, status: next, note: item.note || '', fileUrl: item.fileUrl || '' } });
      item.status = next;
      badge.replaceChildren(chip(...DELIVERABLE[next]));
      wsSay(item.label + ' set to ' + DELIVERABLE[next][0].toLowerCase() + '.');
      reload();
    } catch (error) {
      select.value = previous;
      wsSay('Not saved: ' + error.message, true);
    }
    select.disabled = false;
  });
  const score = Number.isFinite(item.score) ? el('span', { class: 'cd-score-move' }, Number.isFinite(item.scoreBefore) ? item.scoreBefore + ' → ' : '', el('b', { text: String(item.score) }), ' of 100') : null;
  return el('li', { class: 'cd-deliv' },
    el('div', { class: 'cd-deliv-main' }, el('strong', { text: item.label }),
      el('span', { class: 'cd-ws-sub' }, covered ? 'In their plan' : 'Not in their plan', item.updatedAt ? ' · updated ' + dateLabel(item.updatedAt) : ''),
      item.note ? el('span', { class: 'cd-ws-sub', text: item.note }) : null, score),
    el('div', { class: 'cd-deliv-side' }, badge, select,
      item.fileUrl ? el('a', { class: 'd-link', href: item.fileUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open file' }) : null));
}

function resumeTab() {
  const detail = ws.detail;
  const live = new Set((ws.access?.services || detail.services || []).filter((item) => item.state === 'active').map((item) => item.service));
  const apps = detail.applications;
  const tailored = apps.filter((app) => app.cvVersionId || Number.isFinite(app.atsScore));
  const ats = tailored.filter((app) => app.atsKind === 'ats-hound' && Number.isFinite(app.atsScore)).map((app) => app.atsScore);
  const match = tailored.filter((app) => app.atsKind === 'requirements' && Number.isFinite(app.atsScore)).map((app) => app.atsScore);
  const scored = tailored.filter((app) => Number.isFinite(app.atsScore));
  const lowest = scored.reduce((low, app) => !low || app.atsScore < low.atsScore ? app : low, null);

  // Keywords the adverts asked for that the tailored CVs lacked, most often first.
  const missing = new Map();
  for (const app of tailored) for (const word of app.atsMissing || []) {
    const key = String(word).trim();
    if (key) missing.set(key, (missing.get(key) || 0) + 1);
  }
  const top = [...missing.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);

  // Do higher-scoring CVs get more replies? Compared only when both groups have a scored CV.
  const sent = scored.filter((app) => reached(app).submitted);
  const answered = sent.filter((app) => reached(app).reply).map((app) => app.atsScore);
  const silent = sent.filter((app) => !reached(app).reply).map((app) => app.atsScore);
  const link = answered.length && silent.length ? card2('CV score and replies',
    el('div', { class: 'cd-compare' },
      el('div', {}, el('strong', { text: String(average(answered)) }), el('span', { text: 'average score of ' + plural(answered.length, 'application') + ' that got a reply' })),
      el('div', {}, el('strong', { text: String(average(silent)) }), el('span', { text: 'average score of ' + plural(silent.length, 'application') + ' with no reply yet' }))),
    el('p', { class: 'cd-ws-sub', text: average(answered) > average(silent) ? 'Higher-scoring CVs are getting more replies for this customer.' : 'Score is not what is holding replies back here: look at the roles and timing too.' })) : null;

  const versions = ws.file?.resumes?.tailored;
  const appByCv = new Map(apps.filter((app) => app.cvVersionId).map((app) => [app.cvVersionId, app]));
  const cvRows = versions ? versions.map((cv) => ({ ...(appByCv.get(cv.id) || { stage: cv.sent ? 'submitted' : 'shortlisted', timeline: [] }), cvVersionId: cv.id,
    cvFilename: cv.filename, atsScore: cv.atsScore, atsKind: cv.atsKind, atsMissing: cv.atsMissing, role: cv.role || 'CV version', company: cv.company || '',
    location: appByCv.get(cv.id)?.location || '', sent: cv.sent, current: cv.current, createdAt: cv.createdAt })) : tailored;
  const list = cvRows.length ? el('ul', { class: 'cd-cv-list' }, (ws.listAll ? cvRows : cvRows.slice(0, LIST_LIMIT)).map((app) => el('li', {},
    el('div', { class: 'cd-cv-main' }, el('strong', { text: app.role }), el('span', { class: 'cd-ws-sub', text: app.company + (app.location ? ' · ' + app.location : '') }),
      app.cvVersionId ? cvView(person(ws.row.id, 'cv/' + encodeURIComponent(app.cvVersionId)), app.cvFilename || 'Tailored CV.pdf')
        : el('span', { class: 'cd-ws-sub', text: 'CV file not recorded' }),
      app.atsMissing?.length ? el('span', { class: 'cd-ws-sub', text: 'Missing: ' + app.atsMissing.slice(0, 6).join(', ') + (app.atsMissing.length > 6 ? '…' : '') }) : null,
      app.createdAt ? el('span', { class: 'cd-ws-sub', text: 'Made ' + when(app.createdAt) + (app.sent ? ' · sent with the application' : app.current ? ' · waiting for the customer' : ' · not sent') }) : null),
    el('div', { class: 'cd-cv-side' }, scoreChip(app.atsScore, app.atsKind),
      !app.id ? null : el('button', { type: 'button', class: 'cd-stage-link', onclick: () => setTab('workflow', { stage: 'all', app: app.id }), 'aria-label': (STAGE[app.stage]?.[0] || app.stage) + '. See ' + app.role + ' in the workflow' },
        stageChip(app.stage)))))) : el('p', { class: 'cd-ws-sub', text: 'No tailored CVs yet. They appear here as the agents tailor a CV for each job.' });

  const uploaded = ws.file?.resumes?.uploaded || [];
  return [
    card2('CVs they uploaded', uploaded.length ? el('ul', { class: 'cd-cv-list' }, uploaded.map((cv, index) => el('li', {},
      el('div', { class: 'cd-cv-main' }, cvView(person(ws.row.id, 'cv/' + encodeURIComponent(cv.id)), cv.filename), el('span', { class: 'cd-ws-sub', text: 'Uploaded ' + when(cv.createdAt) + ' · ' + Math.max(1, Math.round(cv.bytes / 1024)) + ' KB' })),
      index === 0 ? chip('Base CV now', 'info') : null))) : el('p', { class: 'cd-ws-sub', text: ws.file ? 'No CV uploaded yet.' : 'Only owners and admins see uploaded CVs.' })),
    card2('CV, LinkedIn and interview work', el('ul', { class: 'cd-delivs' }, detail.deliverables.map((item) => deliverableRow(item, live)))),
    el('div', { class: 'cd-kpis is-inner' },
      kpi('Tailored CVs', String(tailored.length), plural(apps.length, 'job') + ' shortlisted'),
      kpi('Average ATS', ats.length ? String(average(ats)) : '–', ats.length ? 'Out of 100, ' + plural(ats.length, 'CV') : 'No ATS Hound scores', { tone: ats.length ? scoreTone(average(ats)) : '' }),
      kpi('Average match', match.length ? average(match) + '%' : '–', match.length ? 'Requirements found, ' + plural(match.length, 'CV') : 'No match scores', { tone: match.length ? scoreTone(average(match)) : '' }),
      kpi('Lowest score', lowest ? scoreText(lowest.atsScore, lowest.atsKind) : '–', lowest ? lowest.role + ' · ' + lowest.company : 'Nothing scored yet',
        lowest ? { tone: scoreTone(lowest.atsScore), onclick: () => setTab('workflow', { stage: 'all', app: lowest.id }) } : {})),
    top.length ? card2('Keywords their CVs keep missing', el('ul', { class: 'cd-keywords' }, top.map(([word, count]) =>
      el('li', {}, word, el('b', { text: '×' + count })))),
    el('p', { class: 'cd-ws-sub', text: 'Asked for by the adverts but not found in the tailored CV. Add the ones that are true to the base CV so every next CV starts stronger.' })) : null,
    link,
    card2('Every tailored CV · ' + cvRows.length, list, cvRows.length > LIST_LIMIT ? el('button', { type: 'button', class: 'button secondary compact', 'aria-expanded': String(ws.listAll),
      text: ws.listAll ? 'Show fewer' : 'Show all ' + cvRows.length, onclick: () => { ws.listAll = !ws.listAll; paintBody(); } }) : null),
  ];
}

// ---------- Workflow ----------
function workflowTab() {
  const row = ws.row;
  const apps = ws.detail.applications;
  const counts = FUNNEL.map(([key]) => apps.filter((app) => reached(app)[key]).length);
  const [mode, modeTone] = MODE[row.serviceMode] || MODE_OFF;
  const funnel = el('ol', { class: 'cd-funnel' }, FUNNEL.map(([key, label], index) => {
    const rate = index && counts[index - 1] ? Math.round(counts[index] / counts[index - 1] * 100) + '% of ' + FUNNEL[index - 1][1].toLowerCase() : index ? '—' : 'every job found';
    const filter = key === 'shortlisted' ? 'all' : key;
    return el('li', {}, el('button', { type: 'button', 'aria-pressed': String(ws.stage === filter), onclick: () => setTab('workflow', { stage: filter }),
      'aria-label': label + ': ' + counts[index] + ', ' + rate + '. Show these applications' },
    el('strong', { text: String(counts[index]) }), el('span', { class: 'cd-funnel-label', text: label }),
    meter(counts[0] ? counts[index] / counts[0] : 0, label), el('span', { class: 'cd-funnel-rate', text: rate })));
  }));
  const ended = ['declined', 'closed', 'rejected', 'withdrawn'].map((stage) => [stage, apps.filter((app) => app.stage === stage).length]).filter(([, count]) => count);
  const shown = apps.filter((app) => stageMatch(app, ws.stage));
  const list = shown.length ? el('ul', { class: 'cd-apps' }, (ws.listAll || ws.focusApp ? shown : shown.slice(0, LIST_LIMIT)).map((app) => el('li', { class: 'cd-app', 'data-app': app.id },
    el('div', { class: 'cd-app-head' },
      el('div', { class: 'cd-cv-main' }, el('strong', { text: app.role }), el('span', { class: 'cd-ws-sub', text: app.company + (app.location ? ' · ' + app.location : '') })),
      stageChip(app.stage)),
    el('div', { class: 'cd-app-cv' },
      el('span', { class: 'cd-ws-sub', text: 'CV used:' }),
      app.cvVersionId ? el('a', { class: 'd-link', href: person(row.id, 'cv/' + encodeURIComponent(app.cvVersionId)), target: '_blank', rel: 'noopener', text: app.cvFilename || 'Tailored CV' })
        : el('span', { text: 'none recorded' }),
      scoreChip(app.atsScore, app.atsKind),
      app.atsMissing?.length ? el('button', { type: 'button', class: 'gh-link-button', text: plural(app.atsMissing.length, 'missing keyword'), onclick: () => setTab('resume') }) : null,
      app.url ? el('a', { class: 'd-link', href: app.url, target: '_blank', rel: 'noopener noreferrer', text: 'Advert' }) : null,
      app.evidenceUrl ? el('a', { class: 'd-link', href: app.evidenceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Proof of sending' }) : null),
    el('details', { class: 'cd-app-time' }, el('summary', { text: 'Timeline · ' + plural(app.timeline.length, 'step') }),
      el('ol', {}, app.timeline.map((step) => el('li', {}, el('span', { text: (step.stage === 'shortlisted' ? 'Shortlisted' : STAGE[step.stage]?.[0] || step.stage) + (step.note ? ' · ' + step.note : '') }),
        el('time', { datetime: step.date || '', text: step.date ? dateLabel(step.date) : '—' })))))))) : el('p', { class: 'cd-ws-sub', text: apps.length ? 'No applications at this step.' : 'No jobs shortlisted yet.' });
  return [
    card2('Pipeline', el('p', { class: 'cd-ws-sub' }, chip(mode, modeTone), ' ', row.weeklyGoal ? 'Weekly goal: ' + row.weeklyGoal + ' applications.' : 'No weekly goal set.'), funnel,
      ended.length ? el('p', { class: 'cd-ws-sub', text: 'Ended: ' + ended.map(([stage, count]) => count + ' ' + STAGE[stage][0].toLowerCase()).join(' · ') }) : null),
    el('div', { class: 'cd-seg cd-stage-filter', role: 'group', 'aria-label': 'Show applications at' }, STAGE_FILTERS.map(([id, label]) => el('button', { type: 'button',
      'aria-pressed': String(ws.stage === id), text: label + ' ' + apps.filter((app) => stageMatch(app, id)).length, onclick: () => setTab('workflow', { stage: id }) }))),
    card2(null, list, !ws.listAll && !ws.focusApp && shown.length > LIST_LIMIT ? el('button', { type: 'button', class: 'button secondary compact', 'aria-expanded': 'false',
      text: 'Show all ' + shown.length, onclick: () => { ws.listAll = true; paintBody(); } }) : null),
  ];
}

// ---------- Contact, account, emails and timeline (the customer file) ----------
const noFile = () => card2(null, el('p', { class: 'cd-ws-sub', text: 'The customer file did not load. Only owners and admins can open it.' }));

function contactCard() {
  const row = ws.row;
  const file = ws.file;
  if (!file) return null;
  const { customer, profile } = file;
  const prefs = profile.preferences || {};
  const phone = customer.phone ? el('span', { class: 'cd-contact' }, el('a', { class: 'd-link', href: 'tel:' + customer.phone.replace(/[^\d+]/g, ''), text: customer.phone }),
    el('a', { class: 'button secondary compact', href: 'https://wa.me/' + waDigits(customer.phone), target: '_blank', rel: 'noopener noreferrer', text: 'WhatsApp' }),
    el('small', { class: 'cd-ws-sub', text: 'from their ' + customer.phoneFrom })) : 'Not given';
  const pay = prefs.minimumAnnualPay ? prefs.currency + ' ' + Number(prefs.minimumAnnualPay).toLocaleString('en-IE') + ' a year or more' : '';
  return card2('Contact and profile', el('ul', { class: 'cd-ws-facts' },
    fact('Email', el('span', { class: 'cd-contact' }, el('a', { class: 'd-link', href: 'mailto:' + customer.email, text: customer.email }))),
    fact('Phone · WhatsApp', phone),
    fact('LinkedIn', linkedinControl(row, 'span')),
    fact('Location', profile.location || '—'),
    fact('Education', profile.educationLevel || '—'),
    fact('Target roles', profile.targetRoles || prefs.roleFamily || '—'),
    fact('Skills', profile.skills || '—'),
    fact('Work preferences', profile.employmentPreferences || '—'),
    fact('Job search', [prefs.roleFamily, prefs.seniority ? words(prefs.seniority) + ' level' : '', prefs.keywords ? 'keywords: ' + prefs.keywords : '', pay].filter(Boolean).join(' · ') || '—'),
    fact('Last seen', customer.lastSeenAt ? when(customer.lastSeenAt) + (customer.lastSeenAction ? ' · ' + customer.lastSeenAction : '') : 'Not yet'),
    fact('Profile updated', profile.updatedAt ? when(profile.updatedAt) : '—')),
  profile.answers?.length ? el('details', { class: 'cd-app-time' }, el('summary', { text: 'Application service answers · ' + profile.answers.length }),
    el('ul', { class: 'cd-ws-facts' }, profile.answers.map(([label, value]) => fact(label, value)))) : null);
}

function accountTab() {
  const file = ws.file;
  if (!file) return [noFile()];
  const account = file.account;
  const wrong = account.wrongPasswords;
  const lines = (items, render, empty) => items.length ? el('ul', { class: 'cd-cv-list' }, items.map(render)) : el('p', { class: 'cd-ws-sub', text: empty });
  return [
    el('div', { class: 'cd-kpis is-inner' },
      kpi('Sign-ins, 30 days', String(account.signIns30Days), account.lastSignIn ? 'Last ' + when(account.lastSignIn.at) : 'No sign-in recorded', { tone: account.signIns30Days ? 'good' : 'warn' }),
      kpi('Signed in now', String(account.sessions.length), account.sessions.length ? 'Open sessions' : 'Not signed in anywhere'),
      kpi('Security steps', String(account.events), 'Sign-ins, sign-outs, resets', { onclick: () => { ws.group = 'account'; ws.events = []; ws.before = null; setTab('timeline'); } }),
      kpi('Wrong passwords', wrong ? String(wrong.count) : '0', wrong?.pausedUntil ? 'Paused until ' + when(wrong.pausedUntil) : wrong ? 'Last ' + when(wrong.lastAt) : 'None now', { tone: wrong ? 'warn' : '' })),
    card2('How they sign in', el('ul', { class: 'cd-ws-facts' },
      fact('Methods', account.methods.map((method) => METHOD[method] || method).join(', ') || 'Not recorded yet'),
      fact('Last sign-in', account.lastSignIn ? when(account.lastSignIn.at) + (where(account.lastSignIn) ? ' · ' + where(account.lastSignIn) : '') : '—'),
      fact('Email password set', account.password ? when(account.password.setAt) : 'No email password'),
      fact('Password last changed', account.password && account.password.changedAt !== account.password.setAt ? when(account.password.changedAt) : '—'),
      fact('Account opened', when(file.customer.joinedAt)))),
    card2('Signed in now', lines(account.sessions, (item) => el('li', {}, el('div', { class: 'cd-cv-main' }, el('strong', { text: METHOD[item.method] || item.method }),
      el('span', { class: 'cd-ws-sub', text: 'Since ' + when(item.startedAt) + ' · ends ' + when(item.expiresAt) }))), 'Not signed in anywhere now.')),
    card2('Emailed codes, last 24 hours', lines(account.codes, (item) => el('li', {}, el('div', { class: 'cd-cv-main' },
      el('strong', { text: item.purpose === 'reset' ? 'Password reset code' : 'New account code' }), el('span', { class: 'cd-ws-sub', text: 'Sent ' + when(item.sentAt) })),
    chip(item.live ? 'Still valid' : item.wrongTries >= 5 ? 'Locked' : 'Expired', item.live ? 'info' : item.wrongTries >= 5 ? 'bad' : 'muted')), 'No code emailed in the last 24 hours.')),
    el('div', { class: 'cd-ws-actions' }, el('button', { type: 'button', class: 'button secondary compact', text: 'See every sign-in in the timeline',
      onclick: () => { ws.group = 'account'; ws.events = []; ws.before = null; setTab('timeline'); } })),
  ];
}

async function sendWeekly(button) {
  button.disabled = true;
  try {
    const result = await api(person(ws.row.id, 'weekly-email'), { method: 'POST', data: {} });
    wsSay(result.state === 'already-sent' ? 'This week’s report was already sent ' + when(result.sentAt) + '.' : result.state === 'sent' ? 'Weekly report sent.' : 'Weekly report queued; it goes out when the mail sender is ready.');
    ws.file = (await api(person(ws.row.id, 'file'))).file;
    paintBody();
  } catch (error) {
    wsSay('Not sent: ' + error.message, true);
    button.disabled = false;
  }
}

function emailsTab() {
  const file = ws.file;
  if (!file) return [noFile()];
  const items = file.mail.items;
  const weekly = items.filter((item) => item.kind === 'weekly');
  const mailRow = (item) => el('li', {}, el('div', { class: 'cd-cv-main' }, el('strong', { text: MAIL[item.kind] || words(item.kind) }),
    el('span', { class: 'cd-ws-sub', text: item.sentAt ? 'Sent ' + when(item.sentAt) : 'Queued for ' + when(item.queuedFor) + (item.attempts ? ' · ' + plural(item.attempts, 'try') + ' so far' : '') })),
  chip(item.sentAt ? 'Sent' : 'Waiting', item.sentAt ? 'good' : 'warn'));
  const list = (rows, empty) => rows.length ? el('ul', { class: 'cd-cv-list' }, rows) : el('p', { class: 'cd-ws-sub', text: empty });
  return [
    el('div', { class: 'cd-kpis is-inner' },
      kpi('Emails sent', String(file.mail.sent), plural(items.length - file.mail.sent, 'waiting')),
      kpi('Weekly reports', String(weekly.filter((item) => item.sentAt).length), weekly[0]?.sentAt ? 'Last ' + when(weekly[0].sentAt) : 'None sent yet'),
      kpi('Employer emails', String(file.mail.employerUpdates.length), 'Replies to their applications', { tone: file.mail.employerUpdates.length ? 'info' : '' }),
      kpi('Support messages', String(file.support.length), file.support.some((item) => !item.repliedAt) ? 'Some waiting for a reply' : 'All answered', { tone: file.support.some((item) => !item.repliedAt) ? 'warn' : '' })),
    card2('Weekly reports', list(weekly.map(mailRow), 'No weekly report sent yet.'),
      el('div', { class: 'cd-ws-actions' },
        el('a', { class: 'button secondary compact', href: person(ws.row.id, 'weekly'), target: '_blank', rel: 'noopener', text: 'See this week’s report' }),
        el('button', { type: 'button', class: 'button primary compact', text: 'Send weekly report now', onclick: (event) => sendWeekly(event.currentTarget) }))),
    card2('Every email GradHarbour sent them', list(items.filter((item) => item.kind !== 'weekly').map(mailRow), 'No other email sent yet.')),
    card2('Emails from employers', list(file.mail.employerUpdates.map((item) => el('li', {}, el('div', { class: 'cd-cv-main' },
      el('strong', { text: item.subject || words(item.category) }), el('span', { class: 'cd-ws-sub', text: [item.sender, when(item.receivedAt)].filter(Boolean).join(' · ') })),
    chip(words(item.category), item.category === 'interview' || item.category === 'offer' ? 'good' : item.category === 'rejection' ? 'bad' : 'info'))), 'No employer email recorded.')),
    card2('Support messages', list(file.support.map((item) => el('li', {}, el('div', { class: 'cd-cv-main' }, el('strong', { text: item.message }),
      el('span', { class: 'cd-ws-sub', text: 'Sent ' + when(item.sentAt) + ' · ' + plural(item.replies, 'reply') })),
    chip(item.repliedAt ? 'Answered' : 'Waiting', item.repliedAt ? 'good' : 'warn'))), 'No support message.')),
    card2('Calls and sessions', list(file.calls.map((item) => el('li', {}, el('div', { class: 'cd-cv-main' },
      el('strong', { text: (item.kind === 'session' ? '1-on-1 session' : 'Intro call') + ' · ' + when(item.startsAt) }), el('span', { class: 'cd-ws-sub', text: item.minutes + ' minutes · booked ' + when(item.bookedAt) })),
    chip(words(item.status), item.status === 'done' ? 'good' : item.status === 'booked' ? 'info' : 'muted'))), 'No call booked.')),
  ];
}

async function loadTimeline(append = false) {
  const token = ws.token;
  const query = new URLSearchParams({ group: ws.group });
  if (append && ws.before) query.set('before', ws.before);
  try {
    const data = await api(person(ws.row.id, 'timeline') + '?' + query);
    if (token !== ws.token || ws.tab !== 'timeline') return;
    ws.events = append ? [...ws.events, ...data.events] : data.events;
    ws.before = data.nextBefore;
    ws.timelineLoaded = true;
  } catch (error) {
    wsSay('Timeline did not load: ' + error.message, true);
    ws.timelineLoaded = true;
  }
  paintBody();
}

function timelineTab() {
  if (!ws.file) return [noFile()];
  if (!ws.timelineLoaded) { loadTimeline(); return [el('p', { class: 'cd-ws-loading', text: 'Loading the timeline…' })]; }
  const pick = (group) => { ws.group = group; ws.events = []; ws.before = null; ws.timelineLoaded = false; paintBody(); };
  const counts = ws.file.activity.byKind || {};
  return [
    el('div', { class: 'cd-seg cd-stage-filter', role: 'group', 'aria-label': 'Which steps to show' }, TIMELINE.map(([id, label]) => el('button', { type: 'button',
      'aria-pressed': String(ws.group === id), onclick: () => pick(id),
      text: label + (id === 'all' ? ' ' + ws.file.activity.total : id === 'account' ? ' ' + ws.file.activity.account : counts[{ team: 'staff', website: 'visitor' }[id] || id] ? ' ' + counts[{ team: 'staff', website: 'visitor' }[id] || id] : '') }))),
    card2(null, ws.events.length ? el('ol', { class: 'cd-timeline' }, ws.events.map((item) => el('li', { 'data-kind': item.kind, 'data-alert': ALERT.has(item.action) ? 'true' : null },
      el('span', { class: 'cd-dot', 'aria-hidden': 'true' }),
      el('div', { class: 'cd-cv-main' }, el('strong', { text: item.action }),
        el('span', { class: 'cd-ws-sub', text: [item.kind === 'customer' ? 'Customer' : [KIND[item.kind] || item.kind, item.actorEmail].filter(Boolean).join(' · '), where(item.details)].filter(Boolean).join(' · ') })),
      el('time', { datetime: item.occurredAt, text: when(item.occurredAt) })))) : el('p', { class: 'cd-ws-sub', text: 'Nothing recorded for this filter.' }),
    ws.before ? el('button', { type: 'button', class: 'button secondary compact', text: 'Load older steps', onclick: () => loadTimeline(true) }) : null),
  ];
}

// ---------- Load ----------
async function load() {
  const data = await api('/api/staff/progress');
  cd.rows = data.customers || [];
  cd.actions = data.actions || [];
  if (ws.dialog?.open && ws.row) {
    const fresh = cd.rows.find((row) => row.id === ws.row.id);
    if (fresh) { ws.row = fresh; paintHead(); }
  }
  paintTotals();
  paintToday();
  paintControls();
  paintList();
  say(feedback, '');
}
const reload = () => load().catch((error) => say(feedback, error.message, true));

function start() {
  restore();
  const search = byId('cd-search');
  let timer = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { cd.q = search.value.trim().toLowerCase(); paintList(); }, 150);
  });
  byId('cd-tools').addEventListener('submit', (event) => event.preventDefault());
  byId('cd-service').addEventListener('change', (event) => { cd.service = event.target.value; remember(); paintList(); });
  byId('cd-mode').addEventListener('change', (event) => { cd.mode = event.target.value; remember(); paintList(); });
  byId('cd-sort').addEventListener('change', (event) => { cd.sort = event.target.value; refresh(); });
  byId('cd-view-cards').addEventListener('click', () => { cd.view = 'cards'; refresh(); });
  byId('cd-view-table').addEventListener('click', () => { cd.view = 'table'; refresh(); });
  byId('cd-clear').addEventListener('click', () => {
    Object.assign(cd, { show: 'customers', mode: '', service: '', q: '' });
    search.value = '';
    refresh();
    search.focus();
  });
  byId('refresh-progress').addEventListener('click', reload);
  // A link saved, or a service given, changed or removed (here or in the customer panel) shows at once.
  document.addEventListener('gh:linkedin-saved', reload);
  document.addEventListener('gh:access-changed', accessChanged);
  reload();
}

byId('cd-sort').replaceChildren(...SORTS.map(([id, label]) => el('option', { value: id, text: label })));
// The dashboard is for owners and admins; a bookings teammate gets 403 and the panel stays hidden.
fetch('/api/staff/progress', { credentials: 'same-origin', cache: 'no-store' }).then((response) => { if (response.ok) start(); }).catch(() => {});
