// Operations > Overview: the founder report. One folded row at the end of the page; the numbers are read when it is opened (QA 23 Dec 2026).
import { api, byId } from '/portal-shared.js';
import { chart as graph } from '/staff-charts.js';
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
  const fold = el('details', { class: 'set-row' },
    el('summary', {}, el('h2', { text: 'Founder report' }), el('span', { class: 'crm-summary', text: 'Results by day, and the workload now' })),
    el('div', { class: 'set-body is-wide' }, form, state, body));
  root.replaceChildren(fold);
  let ticket = 0;
  let loaded = false;

  function report(data) {
    const totals = (key) => data.daily.reduce((sum, item) => sum + item[key], 0);
    const conversion = data.cohort.applications ? Math.round(100 * data.cohort.interviews / data.cohort.applications) + '%' : 'None yet';
    const stats = (metrics) => el('dl', { class: 'harbour-report-cards' }, metrics.map(([label, value, note]) =>
      el('div', {}, el('dt', { text: label }), el('dd', { text: typeof value === 'number' ? fmt.format(value) : value }),
        note ? el('dd', { class: 'crm-meta harbour-report-note', text: note }) : null)));
    const group = el('select', { 'aria-label': 'Chart metric' }, columns.map(([value, text]) => el('option', { value, text })));
    const chart = el('div');
    const dataTable = el('details', { class: 's-fold' }, el('summary', { text: 'Daily data table' }),
      el('div', { class: 'd-table-wrap' }, el('table', { class: 'd-table' },
        el('thead', {}, el('tr', {}, ['Date', ...columns.map(([, label]) => label)].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, data.daily.map((day) => el('tr', {}, el('th', { scope: 'row', text: dayLabel(day.day) }),
          columns.map(([key]) => el('td', { text: fmt.format(day[key]) }))))))));
    function draw() {
      const key = group.value, name = columns.find(([one]) => one === key)[1];
      // These are counted by the day something was written down. No page has a list by that day, so the bars open nothing.
      chart.replaceChildren(graph({ id: 'daily', title: name + ' by day', level: 'h4', parts: [{ name }], rows: data.daily.map((item) => ({ name: dayLabel(item.day), n: [item[key]] })), empty: 'No activity in this range.' }));
    }
    group.addEventListener('change', draw);
    draw();
    const moreMetrics = el('details', { class: 's-fold' },
      el('summary', { text: 'More period metrics' }),
      stats([...columns.slice(3).map(([key, label]) => [label, totals(key)]),
        ['Bookings', data.bookingCount, 'Active bookings in this range'],
        ['Scheduled interviews', data.scheduledInterviews, 'Confirmed dates in this range']]));
    body.replaceChildren(el('h3', { text: 'Selected period' }),
      stats([...columns.slice(0, 3).map(([key, label]) => [label, totals(key)]),
        ['Interview conversion', conversion, 'Of these applications, so far']]),
      el('section', { class: 'harbour-report-trend', 'aria-labelledby': 'harbour-trend-title' },
        el('div', { class: 'crm-row harbour-report-chart-tools' },
          el('h3', { id: 'harbour-trend-title', text: 'Daily activity' }), el('label', {}, 'Metric', group)),
        chart, dataTable, moreMetrics),
      // Where the jobs were found that we applied for, and how many employers answered. A bar opens the Pipeline with those applications.
      graph({ id: 'sources', title: 'Answers by where the job was found', note: 'applications sent in these days', lying: true, empty: 'No application was sent in these days.', parts: [{ name: 'Sent' }, { name: 'Answered' }], all: { source: '' },
        rows: data.sources.map(({ name, sent, answered }) => ({ name: name || 'Not recorded', source: name || 'none', n: [sent, answered] })),
        open: ({ source }, part) => window.dispatchEvent(new CustomEvent('gh:open-pipeline', { detail: { sent: data.from + '..' + data.to, source, reply: part ? 'yes' : '' } })) }),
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
      state.textContent = (data.from === data.to ? dayLabel(data.from) : dayLabel(data.from) + ' to ' + dayLabel(data.to)) + ' · Ireland time · read at ' + new Date().toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Europe/Dublin' });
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
  fold.addEventListener('toggle', () => {
    if (!fold.open || loaded) return;
    loaded = true;
    load();
  });
  // The menu of Overview puts the focus on this panel, and a link names it: both want to read the report, not a closed row.
  const reveal = () => { fold.open = true; };
  const named = () => { if (location.hash === '#' + root.id) reveal(); };
  root.addEventListener('focus', reveal);
  window.addEventListener('hashchange', named);
  named();
}

whenStaffReady(start);
