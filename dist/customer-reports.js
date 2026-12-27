// The Reports tab: this week and this month so far, then every weekly and monthly report we made for this customer, newest first
// (GET /api/me/reports, server/customer-reports.mjs). A line opens the report itself. Loaded when the tab opens, so the others stay fast.
import { api, button, byId, node, own, tell } from '/portal-shared.js';

const view = byId('reports');
const now = byId('reports-now');
const filter = byId('reports-filter');
const list = byId('reports-list');
const feedback = byId('reports-feedback');
const KIND = { weekly: 'Weekly', monthly: 'Monthly' };
const count = (number, word, many = word + 's') => number + ' ' + (number === 1 ? word : many);
const dayOf = (moment) => new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', day: 'numeric', month: 'long' }).format(new Date(moment));
let reports = [];
let chosen = 'all';
const PERIODS_FROM = 13; // a shorter list needs no dropdown
const period = byId('reports-period');
const pick = byId('reports-pick'); // the box with its label
const monthOf = ({ from }) => from.slice(0, 7);
const monthName = (month) => new Date(month + '-15T12:00:00Z').toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
period.addEventListener('change', () => paint());
let loaded = false;

// "2 replies · 1 interview". A zero is left out, and so is a number that an older report did not count.
const answers = ({ replies, interviews, offers }) => [[replies, 'reply', 'replies'], [interviews, 'interview'], [offers, 'offer']]
  .filter(([number]) => number).map(([number, ...words]) => count(number, ...words)).join(' · ');

function nowCard(title, { href, counts }) {
  const card = node('a', null, 'd-card cp-now-card');
  card.href = own(href);
  card.append(node('span', title, 'cp-now-title'), ' ', node('strong', String(counts.submitted)), ' ',
    node('span', counts.submitted === 1 ? 'application sent' : 'applications sent'), ' ', node('span', answers(counts) || 'No answers yet'));
  return card;
}

function reportRow({ kind, label, href, counts, state, at }) {
  const link = node('a', null, 'cp-row');
  link.href = own(href);
  const words = node('span', null, 'cp-row-main');
  words.append(node('strong', label), ' ', node('span', [KIND[kind], counts.submitted ? counts.submitted + ' sent' : 'nothing sent', answers(counts)].filter(Boolean).join(' · ')));
  link.append(words);
  // A report whose email did not go is simply here: that is our problem, and Operations shows it to the team.
  if (state !== 'ready') {
    const chip = node('span', state === 'emailed' ? 'Emailed ' + dayOf(at) : 'Email on its way', 'd-chip');
    chip.dataset.tone = state === 'emailed' ? 'good' : 'info';
    link.append(' ', chip);
  }
  const arrow = node('span', '›', 'cp-go');
  arrow.setAttribute('aria-hidden', 'true');
  link.append(arrow);
  const row = node('li');
  row.append(link);
  return row;
}

function paint() {
  const kinds = new Set(reports.map((item) => item.kind));
  if (chosen !== 'all' && !kinds.has(chosen)) chosen = 'all';
  filter.hidden = kinds.size < 2;
  filter.replaceChildren(...[['all', 'All'], ...Object.entries(KIND)].map(([kind, label]) => {
    const option = node('button', label, 'c-range-btn');
    option.type = 'button';
    option.setAttribute('aria-pressed', String(kind === chosen));
    option.addEventListener('click', () => {
      chosen = kind;
      paint();
      filter.querySelector('[aria-pressed="true"]').focus();
    });
    return option;
  }));
  // The months in which these reports begin, the newest first.
  const months = [...new Set(reports.map(monthOf))].sort().reverse();
  const picked = months.includes(period.value) ? period.value : '';
  period.replaceChildren(...[['', 'All'], ...months.map((month) => [month, monthName(month)])].map(([value, label]) => {
    const option = node('option', label);
    option.value = value;
    return option;
  }));
  period.value = picked;
  pick.hidden = reports.length < PERIODS_FROM;
  const rows = reports.filter((item) => (chosen === 'all' || item.kind === chosen) && (!picked || pick.hidden || monthOf(item) === picked));
  list.replaceChildren(...(rows.length ? rows.map(reportRow) : [nothing()]));
}

// The filters leave nothing, or there is no report yet.
function nothing() {
  const row = node('li', reports.length ? 'No report of this kind in this month.' : 'Your first report comes on the Monday after your applications start.', 'empty');
  if (!reports.length) return row;
  const all = button('Show all reports', () => {
    chosen = 'all';
    period.value = '';
    paint();
    period.focus();
  });
  all.className = 'cp-link';
  row.append(' ', all);
  return row;
}

// free: the page asks by itself because something is new (portal.js). Then nothing is said, an answer that says the same is not drawn again,
// and one that comes while somebody is at work waits.
let last = '';
async function load({ free = null } = {}) {
  loaded = true;
  if (!free) {
    view.setAttribute('aria-busy', 'true');
    feedback.hidden = true;
  }
  try {
    const result = await api('/api/me/reports');
    const text = JSON.stringify(result);
    if (free && text === last) return;
    if (free && !free()) { loaded = false; later(free); return; }
    last = text;
    feedback.hidden = true;
    const at = view.contains(document.activeElement) && document.activeElement.href;
    reports = result.reports;
    now.replaceChildren(nowCard('This week', result.current.week), nowCard('This month', result.current.month));
    paint();
    if (at) [...view.querySelectorAll('a')].find((link) => link.href === at)?.focus({ preventScroll: true });
  } catch (error) {
    loaded = false;
    if (free && last) return; // what is here stays; the next news, or Refresh, asks again
    last = '';
    now.replaceChildren();
    tell(feedback, error.message + ' ', true);
    feedback.append(button('Try again', () => load()));
  } finally {
    view.removeAttribute('aria-busy');
  }
}

const check = (how) => { if (!view.hidden && !loaded) load(how); };
let waits = 0;
function later(free) {
  clearTimeout(waits);
  waits = setTimeout(() => (free() ? check({ free }) : later(free)), 1000);
}
if (view) {
  new MutationObserver(() => check()).observe(view, { attributes: true, attributeFilter: ['hidden'] });
  check();
  // "Refresh", or something new, loads the tab again: now or when it opens next.
  document.addEventListener('gh:refresh', ({ detail }) => { loaded = false; check(detail || {}); });
}
