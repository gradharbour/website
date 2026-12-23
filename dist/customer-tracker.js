import { api, node, button, addLink, byId, tell, showList, dateLabel, applicationLabels, own } from './portal-shared.js';

const filters = byId('tracker-filters');
const more = byId('more-applications');
const feedback = byId('tracker-feedback');
const list = byId('application-list');
const context = node('div', null, 'tracker-context portal-actions');
context.hidden = true;
feedback.before(context);

let cursor;
let displayedFilters = new URLSearchParams();
let recentScope = '';
let requestId = 0;

function svgNode(tag, attrs, value) {
  const part = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, content] of Object.entries(attrs)) part.setAttribute(name, content);
  if (value !== undefined) part.textContent = value;
  return part;
}

const UPDATE_TONE = { received: 'info', assessment: 'warn', interview: 'good', offer: 'good', rejection: 'bad', info: 'info' };

// A tailored CV's score: the keyword match out of 100 (ATS Hound), or the share of the advert's listed requirements found in the CV.
export function cvScore(score, kind) {
  if (!Number.isFinite(score)) return null;
  const chip = node('span', kind === 'requirements' ? 'Requirements found ' + score + '%' : 'Keyword match ' + score + ' of 100', 'va-score');
  chip.dataset.tone = score >= 75 ? 'good' : score >= 60 ? 'warn' : 'bad';
  chip.title = kind === 'requirements' ? 'Share of the job advert’s listed requirements found in this CV' : 'How many of the job advert’s keywords this CV uses, out of 100. A guide, not a prediction.';
  return chip;
}

export function badge(stage, label = applicationLabels[stage]) {
  return node('span', label, 'stage-badge stage-' + stage);
}

// Decorative company initial for list rows (Applications and Shortlist); hidden from assistive tech.
export function monogram(company) {
  const mark = node('span', (String(company || '').trim()[0] || '·').toUpperCase(), 'va-mono');
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

function trendChart(days) {
  const host = byId('trend');
  const highest = Math.max(...days.map(({ total }) => total));
  if (!highest) {
    host.replaceChildren(node('p', 'No submissions recorded in the last 14 days.', 'customer-muted'));
    return;
  }
  const chart = svgNode('svg', {
    class: 'customer-chart', viewBox: '0 0 280 90', preserveAspectRatio: 'none', 'aria-hidden': 'true',
  });
  const points = days.map(({ total }, index) => [5 + 270 * index / (days.length - 1), 85 - 75 * total / highest]);
  const coordinates = points.map(([x, y]) => x + ',' + y).join(' ');
  chart.append(svgNode('polygon', { class: 'area', points: '5,85 ' + coordinates + ' 275,85' }),
    svgNode('polyline', { class: 'line', points: coordinates }));
  const caption = node('div', null, 'chart-caption');
  caption.append(node('span', dateLabel(days[0].day)), node('span', dateLabel(days.at(-1).day)));

  const axis = node('div', null, 'tracker-y-axis');
  axis.setAttribute('aria-hidden', 'true');
  axis.append(node('span', highest), node('span', '0'));
  const graphic = node('div');
  graphic.append(chart, caption);
  const plot = node('div', null, 'tracker-trend-plot');
  plot.append(axis, graphic);

  const data = node('details', null, 'trend-data tracker-details');
  data.append(node('summary', 'View daily submission counts'));
  const table = node('table');
  const header = table.createTHead().insertRow();
  for (const label of ['Date', 'Submissions']) {
    const cell = node('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const day of days) {
    const row = body.insertRow();
    const label = node('th', dateLabel(day.day));
    label.scope = 'row';
    row.append(label, node('td', day.total));
  }
  data.append(table);
  host.replaceChildren(plot, data);
}

function stageChart(stages, total) {
  const host = byId('stage-chart');
  if (!total) {
    host.replaceChildren(node('p', 'No applications recorded yet.', 'customer-muted'));
    return;
  }
  const ring = svgNode('svg', { viewBox: '0 0 44 44', 'aria-hidden': 'true' });
  const dimensions = { cx: 22, cy: 22, r: 16, fill: 'none', 'stroke-width': 5, pathLength: 100 };
  ring.append(svgNode('circle', { ...dimensions, class: 'ring-base' }));
  const legend = node('ul', null, 'stage-legend');
  let offset = 0;
  for (const [stage, label] of Object.entries(applicationLabels)) {
    const count = stages.get(stage) || 0;
    if (!count) continue;
    const percent = 100 * count / total;
    ring.append(svgNode('circle', { ...dimensions, class: 'stage-' + stage, transform: 'rotate(-90 22 22)',
      'stroke-dasharray': percent + ' ' + (100 - percent), 'stroke-dashoffset': -offset }));
    offset += percent;
    const item = node('li');
    const key = node('span');
    key.append(node('i', null, 'stage-dot stage-' + stage), node('span', label));
    const stageLink = node('a', null, 'tracker-stage-link');
    stageLink.href = applicationHash({ status: stage });
    stageLink.setAttribute('aria-label', 'View ' + label.toLowerCase() + ' applications, ' + count);
    stageLink.append(key, node('strong', count));
    item.append(stageLink);
    legend.append(item);
  }
  ring.append(svgNode('text', { x: 22, y: 25, 'text-anchor': 'middle' }, total));
  const figure = node('div', null, 'stage-visual');
  figure.append(ring, legend);
  host.replaceChildren(figure);
}

function applicationHash(params) {
  const query = new URLSearchParams(params).toString();
  return '#applications' + (query ? '?' + query : '');
}

function overviewNote(listElement, total, shown, description, href, linkLabel) {
  let note = listElement.nextElementSibling;
  if (!note?.classList.contains('tracker-summary-note')) {
    note = node('p', null, 'tracker-summary-note customer-muted');
    listElement.after(note);
  }
  note.hidden = total <= shown;
  note.textContent = 'Showing ' + shown + ' of ' + total + ' ' + description + '.';
  if (href && !note.hidden) {
    note.append(' ');
    addLink(note, linkLabel, href);
  }
}

export async function refreshOverview() {
  const { today, days, stages, companies, companyTotal, followUps, followUpTotal, readyToReview } = await api('/api/overview');
  const stageMap = new Map(stages.map(({ status, total }) => [status, total]));
  const total = stages.reduce((sum, stage) => sum + stage.total, 0);
  byId('metric-applications').textContent = total;
  byId('metric-recent').textContent = days.reduce((sum, day) => sum + day.total, 0);
  byId('metric-interviews').textContent = stageMap.get('interview') || 0;
  byId('metric-offers').textContent = stageMap.get('offer') || 0;
  byId('metric-matches').textContent = readyToReview;
  trendChart(days);
  stageChart(stageMap, total);
  const companyList = byId('company-list');
  showList(companyList, companies.map(({ company, total: count }) => {
    const item = node('li', null, 'company-row');
    const open = button(company, () => { location.hash = applicationHash({ company }); });
    open.setAttribute('aria-label', 'View applications at ' + company);
    const meter = node('meter');
    meter.max = companies[0].total;
    meter.value = count;
    meter.setAttribute('aria-hidden', 'true');
    item.append(open, meter, node('strong', count));
    return item;
  }), 'Companies will appear here after the first submission.');
  overviewNote(companyList, companyTotal, companies.length, 'companies', '#applications', 'View all applications');
  const followUpList = byId('followups');
  showList(followUpList, followUps.map(({ id, role, company, followUpOn }) => {
    const item = node('li');
    item.append(node('h3', role + ' · ' + company));
    const due = followUpOn < today ? 'Overdue' : followUpOn === today ? 'Due today' : 'Upcoming';
    item.append(node('p', due + ' · ' + dateLabel(followUpOn)));
    addLink(item, 'View application', applicationHash({ application: id }), { buttonStyle: 'secondary' });
    return item;
  }), 'There are no follow-ups scheduled.');
  overviewNote(followUpList, followUpTotal, followUps.length, 'scheduled follow-ups',
    applicationHash({ followups: '1' }), 'View all follow-ups');
}

function applicationRow(application, expandHistory = false) {
  const item = node('li', null, 'tracker-row va-row');
  item.dataset.stage = application.status;
  item.append(monogram(application.company));
  const header = node('div', null, 'tracker-heading');
  const title = node('div');
  const recordedDate = dateLabel(application.submittedOn);
  // An application the person sent on their own (and told the team about) says so: "Applied by you".
  const byYou = application.appliedBy === 'customer' ? 'Applied by you' : null;
  title.append(node('h3', application.role), node('p', [application.company, application.location, byYou, recordedDate && 'Submitted ' + recordedDate].filter(Boolean).join(' · ')));
  header.append(title, badge(application.status));
  item.append(header);
  if (application.followUpOn) item.append(node('p', 'Follow-up ' + dateLabel(application.followUpOn), 'va-meta'));
  // The newest email from the employer about this job, read in the job-search mailbox or added by the team.
  const update = application.latestUpdate;
  if (update) {
    const line = node('p', null, 'va-update');
    line.dataset.tone = UPDATE_TONE[update.category] || 'info';
    line.append(node('strong', update.label), node('span', [update.sender, update.subject].filter(Boolean).join(' · ')),
      node('time', dateLabel(update.receivedAt)));
    line.querySelector('time').dateTime = update.receivedAt;
    item.append(line);
  }
  if (application.notes) item.append(node('p', application.notes, 'va-note'));
  const links = node('div', null, 'portal-actions va-links');
  addLink(links, 'Job advert', application.url, { external: true, buttonStyle: 'secondary' });
  addLink(links, 'Submission evidence', application.evidenceUrl, { external: true, buttonStyle: 'secondary' });
  if (application.cvVersionId && application.cvFilename) {
    addLink(links, 'CV used: ' + application.cvFilename, own('/api/cv/' + encodeURIComponent(application.cvVersionId)), { buttonStyle: 'secondary' });
  }
  const score = cvScore(application.atsScore, application.atsKind);
  if (score) links.append(score);
  if (links.childElementCount) item.append(links);
  const detail = node('details', null, 'tracker-details');
  const history = node('div');
  history.setAttribute('aria-live', 'polite');
  detail.append(node('summary', 'Status history'), history);
  let requested = false;
  detail.addEventListener('toggle', async () => {
    if (!detail.open || requested) return;
    requested = true;
    history.replaceChildren(node('p', 'Loading status history.'));
    try {
      const result = await api('/api/applications/' + encodeURIComponent(application.id) + '/history');
      const events = node('ol');
      for (const event of result.history) {
        events.append(node('li', dateLabel(event.date) + ' · ' + (event.update
          ? 'Email: ' + event.update.label + ([event.update.sender, event.update.subject].some(Boolean) ? ' (' + [event.update.sender, event.update.subject].filter(Boolean).join(', ') + ')' : '')
          : applicationLabels[event.status])));
      }
      history.replaceChildren(events);
    } catch (error) {
      requested = false;
      history.replaceChildren(node('p', error.message + ' Close and reopen status history to retry.', 'portal-feedback'));
    }
  });
  detail.open = expandHistory;
  item.append(detail);
  return item;
}

function routeScope() {
  const [route, search] = location.hash.slice(1).split('?', 2);
  const input = new URLSearchParams(route === 'applications' ? search : '');
  const scope = new URLSearchParams();
  if (input.get('application')) scope.set('application', input.get('application'));
  else if (input.get('company')) scope.set('company', input.get('company'));
  else if (input.get('followups') === '1') scope.set('followups', '1');
  const status = input.get('status');
  if (!scope.has('application') && Object.hasOwn(applicationLabels, status)) scope.set('status', status);
  return scope;
}

function showContext(scope) {
  const label = scope.get('application') ? 'Selected application' :
    scope.get('company') ? 'Applications at ' + scope.get('company') : scope.get('followups') ? 'Scheduled follow-ups' : '';
  context.hidden = !label;
  context.replaceChildren();
  if (label) {
    context.append(node('strong', label));
    addLink(context, 'Show all applications', '#applications', { buttonStyle: 'secondary' });
  }
}

async function loadApplications(filtersForRequest, append = false) {
  const id = ++requestId;
  const query = new URLSearchParams(filtersForRequest);
  if (append && cursor) for (const [name, value] of Object.entries(cursor)) query.set(name, value);
  more.disabled = true;
  feedback.hidden = true;
  list.setAttribute('aria-busy', 'true');
  try {
    const result = await api('/api/applications?' + query);
    if (id !== requestId) return;
    const selected = filtersForRequest.get('application');
    const rows = result.applications.map((application) => applicationRow(application, application.id === selected));
    if (append) list.append(...rows);
    else {
      const constrained = [...filtersForRequest.values()].some(Boolean);
      const empty = selected ? 'This application was not found.' :
        constrained ? 'No applications match these filters.' : 'No applications recorded yet. Confirmed submissions will appear here.';
      showList(list, rows, empty);
    }
    displayedFilters = filtersForRequest;
    showContext(filtersForRequest);
    cursor = result.next;
    more.hidden = !cursor;
    if (append && rows.length) {
      rows[0].tabIndex = -1;
      rows[0].focus();
    }
  } catch (error) {
    if (id !== requestId) return;
    const message = error.message + (list.querySelector('.tracker-row') ? ' Previously loaded applications are still shown.' : '');
    if (!list.childElementCount) showList(list, [], 'Applications could not be loaded.');
    tell(feedback, message, true);
    throw error;
  } finally {
    if (id === requestId) {
      more.disabled = false;
      list.removeAttribute('aria-busy');
    }
  }
}

export function refreshApplications() {
  const scope = routeScope();
  if (recentScope !== scope.toString()) {
    filters.reset();
    filters.elements.status.value = scope.get('status') || '';
  }
  recentScope = scope.toString();
  const selected = scope.has('application');
  filters.hidden = selected;
  if (!selected) {
    for (const [name, value] of new FormData(filters)) scope.set(name, value);
  }
  return loadApplications(scope);
}

function refreshFromTracker() {
  return refreshApplications().catch(() => { /* The tracker displays its own error. */ });
}
filters.addEventListener('submit', (event) => {
  event.preventDefault();
  refreshFromTracker();
});
filters.elements.status.addEventListener('change', () => {
  const scope = routeScope();
  const status = filters.elements.status.value;
  if (status) scope.set('status', status);
  else scope.delete('status');
  history.replaceState(history.state, '', applicationHash(scope));
  recentScope = scope.toString();
  refreshFromTracker();
});
more.addEventListener('click', () => loadApplications(displayedFilters, true).catch(() => {}));
window.addEventListener('hashchange', () => {
  if (location.hash.split('?', 1)[0] !== '#applications') return;
  if (recentScope !== routeScope().toString()) refreshFromTracker();
});
