import { api, byId } from '/portal-shared.js';
import { dayLabel, dublinDay, el, whenStaffReady } from '/staff-crm-kit.js';

const root = byId('operations-reporting');
const fmt = new Intl.NumberFormat('en-IE');
const columns = [
  ['applications', 'Applications recorded'], ['interviews', 'Reached interview'], ['offers', 'Offers recorded'],
  ['accounts', 'New customer accounts'], ['leads', 'New leads'], ['support', 'Support messages'],
  ['employerUpdates', 'Recorded employer updates'],
];
const currently = [
  ['customers', 'Total customers', 'All customer accounts'],
  ['activeCustomers', 'Active customers', 'Had a match in the last 30 days'],
  ['needsSetup', 'Setup incomplete', 'Missing a profile or CV'],
  ['openTasks', 'Open team tasks', 'All unfinished tasks'],
  ['overdueTasks', 'Overdue team tasks', 'Unfinished and past their due date'],
  ['supportWaiting', 'Support awaiting reply', 'Customer portal'],
  ['websiteWaiting', 'New website messages', 'Spam excluded'],
];
const isoShift = (day, offset) => new Date(Date.parse(day + 'T12:00:00Z') + offset * 86400000).toISOString().slice(0, 10);

function start(session) {
  if (!root || !session.can.has('ops')) return;
  root.hidden = false;
  const title = el('h2', { text: 'Founder reporting' });
  const range = el('select', { 'aria-label': 'Report range' },
    [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['custom', 'Custom dates']]
      .map(([value, text]) => el('option', { value, text })));
  range.value = '30';
  const from = el('input', { type: 'date', required: true });
  const to = el('input', { type: 'date', required: true });
  const dates = el('div', { class: 'crm-row', hidden: true }, el('label', {}, 'From', from), el('label', {}, 'To', to));
  const refresh = el('button', { type: 'submit', class: 'button secondary', text: 'Run report' });
  const form = el('form', { class: 'crm-toolbar harbour-report-tools' }, el('label', {}, 'Date range', range), dates, refresh);
  const state = el('p', { class: 'crm-counts', role: 'status' });
  const body = el('div');
  root.replaceChildren(title, form, state, body);
  let ticket = 0;
  let loaded = false;

  function report(data) {
    const totals = (key) => data.daily.reduce((sum, item) => sum + item[key], 0);
    const conversion = data.cohort.applications ? Math.round(100 * data.cohort.interviews / data.cohort.applications) + '%' : '—';
    const stats = (metrics) => el('dl', { class: 'harbour-report-cards' }, metrics.map(([label, value, note]) =>
      el('div', {}, el('dt', { text: label }), el('dd', { text: typeof value === 'number' ? fmt.format(value) : value }),
        note ? el('dd', { class: 'crm-meta harbour-report-note', text: note }) : null)));
    const group = el('select', { 'aria-label': 'Chart metric' }, columns.map(([value, text]) => el('option', { value, text })));
    const chart = el('div', { class: 'harbour-report-chart', role: 'region', 'aria-label': 'Daily activity chart' });
    const dataTable = el('details', {}, el('summary', { text: 'Daily data table' }),
      el('div', { class: 'd-table-wrap' }, el('table', { class: 'd-table' },
        el('thead', {}, el('tr', {}, ['Date', ...columns.map(([, label]) => label)].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, data.daily.map((day) => el('tr', {}, el('th', { scope: 'row', text: dayLabel(day.day) }),
          columns.map(([key]) => el('td', { text: fmt.format(day[key]) }))))))));
    function draw() {
      const key = group.value;
      const highest = Math.max(0, ...data.daily.map((item) => item[key]));
      if (!highest) { chart.replaceChildren(el('p', { class: 'crm-meta', text: 'No activity in this range.' })); return; }
      chart.replaceChildren(el('ol', {}, data.daily.map((item) => {
        const label = dayLabel(item.day) + ' · ' + fmt.format(item[key]);
        return el('li', { tabindex: '0', title: label, 'aria-label': label },
          el('meter', { min: '0', max: String(highest), value: String(item[key]), 'aria-hidden': 'true' }),
          el('span', { text: label }));
      })));
    }
    group.addEventListener('change', draw);
    draw();
    const moreMetrics = el('details', { class: 'harbour-report-secondary' },
      el('summary', { text: 'More period metrics' }),
      stats([...columns.slice(3).map(([key, label]) => [label, totals(key)]),
        ['Bookings', data.bookingCount, 'Active bookings in this range'],
        ['Scheduled interviews', data.scheduledInterviews, 'Confirmed dates in this range']]));
    body.replaceChildren(el('h3', { text: 'Selected period' }),
      stats([...columns.slice(0, 3).map(([key, label]) => [label, totals(key)]),
        ['Interview conversion', conversion, 'Reached interview or offer to date']]),
      el('section', { class: 'harbour-report-trend', 'aria-labelledby': 'harbour-trend-title' },
        el('div', { class: 'crm-row harbour-report-chart-tools' },
          el('h3', { id: 'harbour-trend-title', text: 'Daily activity' }), el('label', {}, 'Metric', group)),
        chart, dataTable, moreMetrics),
      el('h3', { text: 'Current workload' }),
      stats(currently.map(([key, label, note]) => [label, data.snapshot[key], note])));
  }

  async function load() {
    const selection = ++ticket;
    const today = dublinDay();
    const custom = range.value === 'custom';
    const start = custom ? from.value : isoShift(today, 1 - Number(range.value));
    const end = custom ? to.value : today;
    if (!start || !end) return;
    if (end < start || Date.parse(end) - Date.parse(start) >= 90 * 86400000) {
      body.replaceChildren();
      body.removeAttribute('aria-busy');
      state.textContent = 'Choose a date range of up to 90 days.';
      return;
    }
    body.replaceChildren();
    body.setAttribute('aria-busy', 'true');
    state.textContent = 'Loading report…';
    try {
      const data = await api('/api/staff/reporting?' + new URLSearchParams({ from: start, to: end }));
      if (ticket !== selection) return;
      report(data);
      state.textContent = (data.from === data.to ? dayLabel(data.from) : dayLabel(data.from) + ' to ' + dayLabel(data.to)) + ' · Ireland time';
    } catch (error) {
      if (ticket === selection) state.textContent = error.message;
    } finally { if (ticket === selection) body.removeAttribute('aria-busy'); }
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); load(); });
  range.addEventListener('change', () => {
    dates.hidden = range.value !== 'custom';
    from.disabled = to.disabled = dates.hidden;
    if (dates.hidden) load();
    else {
      const today = dublinDay();
      from.value ||= isoShift(today, -29);
      to.value ||= today;
      from.focus();
    }
  });
  from.disabled = to.disabled = true;
  const view = root.closest('.s-view');
  const activate = () => {
    if (loaded || !view.classList.contains('is-active')) return;
    loaded = true;
    load();
  };
  new MutationObserver(activate).observe(view, { attributes: true, attributeFilter: ['class'] });
  activate();
}

whenStaffReady(start);
