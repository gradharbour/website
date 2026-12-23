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
let loaded = false;

// "2 replies · 1 interview". A zero is left out, and so is a number that an older report did not count.
const answers = ({ replies, interviews, offers }) => [[replies, 'reply', 'replies'], [interviews, 'interview'], [offers, 'offer']]
  .filter(([number]) => number).map(([number, ...words]) => count(number, ...words)).join(' · ');

function nowCard(title, { href, counts }) {
  const card = node('a', null, 'vs-now');
  card.href = own(href);
  card.append(node('span', title, 'vs-now-title'), ' ', node('strong', String(counts.submitted)), ' ',
    node('span', counts.submitted === 1 ? 'application sent' : 'applications sent'), ' ', node('span', answers(counts) || 'No answers yet'));
  return card;
}

function reportRow({ kind, label, href, counts, state, at }) {
  const link = node('a', null, 'vs-report');
  link.href = own(href);
  const words = node('span', null, 'vs-report-words');
  words.append(node('strong', label), ' ', node('span', [KIND[kind], counts.submitted ? counts.submitted + ' sent' : 'nothing sent', answers(counts)].filter(Boolean).join(' · ')));
  link.append(words);
  // A report whose email did not go is simply here: that is our problem, and Operations shows it to the team.
  if (state !== 'ready') {
    const chip = node('span', state === 'emailed' ? 'Emailed ' + dayOf(at) : 'Email on its way', 'd-chip');
    chip.dataset.tone = state === 'emailed' ? 'good' : 'info';
    link.append(' ', chip);
  }
  const arrow = node('span', '›', 'vs-report-go');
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
  const rows = reports.filter((item) => chosen === 'all' || item.kind === chosen);
  list.replaceChildren(...(rows.length ? rows.map(reportRow) : [node('li', 'Your first report comes on the Monday after your applications start.', 'empty')]));
}

async function load() {
  loaded = true;
  view.setAttribute('aria-busy', 'true');
  feedback.hidden = true;
  try {
    const result = await api('/api/me/reports');
    reports = result.reports;
    now.replaceChildren(nowCard('This week', result.current.week), nowCard('This month', result.current.month));
    paint();
  } catch (error) {
    loaded = false;
    now.replaceChildren();
    tell(feedback, error.message + ' ', true);
    feedback.append(button('Try again', load));
  } finally {
    view.removeAttribute('aria-busy');
  }
}

const check = () => { if (!view.hidden && !loaded) load(); };
if (view) {
  new MutationObserver(check).observe(view, { attributes: true, attributeFilter: ['hidden'] });
  check();
  // "Refresh" and a change elsewhere on the page load the tab again, now or when it opens next.
  const again = () => { loaded = false; check(); };
  byId('refresh-dashboard')?.addEventListener('click', again);
  document.addEventListener('gh:changed', again);
}
