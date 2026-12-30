// Operations > Overview: site alerts, the last run of each scheduled job and the backup state (server/ops-alerts.mjs). Owners only.
// One row that says how things are. It stands open while something is wrong, and is read when Overview opens (QA 23 Dec 2026).
import { api, byId, refocus } from '/portal-shared.js';
import { chip, el, say, when, whenStaffReady, whenViewOpens } from '/staff-crm-kit.js';

const root = byId('ops-alerts');
const STATUS = { ok: ['OK', 'good'], failed: ['Failed', 'bad'], part: ['Partly', 'warn'], skipped: ['Skipped', 'warn'] };

function alertItem(alert) {
  const open = !alert.resolvedAt;
  return el('li', { class: 'ops-alert' },
    chip(open ? (alert.level === 'red' ? 'Red' : 'Amber') : 'Resolved', open ? (alert.level === 'red' ? 'bad' : 'warn') : 'muted'),
    el('b', { text: ' ' + alert.title }),
    alert.detail ? el('span', { class: 'launch-detail', text: alert.detail }) : null,
    el('span', { class: 'launch-detail', text: open ? 'Since ' + when(alert.firstAt) + (alert.emailedAt ? ' · emailed ' + when(alert.emailedAt) : '')
      : 'Resolved ' + when(alert.resolvedAt) }));
}

function paint(data, stay = false) {
  const open = data.alerts.filter((alert) => !alert.resolvedAt);
  const resolved = data.alerts.filter((alert) => alert.resolvedAt);
  const red = open.filter((alert) => alert.level === 'red').length;
  const status = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const mark = open.length ? chip(open.length + ' open', red ? 'bad' : 'warn') : data.selfCheckAt ? chip('All clear', 'good') : chip('Not checked yet', 'muted');
  const check = el('button', { type: 'button', class: 'button secondary', text: 'Check now' });
  check.addEventListener('click', async () => {
    check.disabled = true;
    try {
      const after = paint(await api('/api/staff/alerts', { method: 'POST', data: {} }), true);
      say(after.status, 'Checked just now.');
      after.check.focus();
    } catch (error) { say(status, error.message, true); check.disabled = false; refocus(check, status, true); }
  });
  const backup = data.backup.bound
    ? 'Backups: on. ' + data.backup.files + ' file' + (data.backup.files === 1 ? '' : 's') + ' copied' + (data.backup.lastCopy ? ', the newest on ' + when(data.backup.lastCopy) : '')
      + '. Kept ' + data.backup.keepDays + ' days.'
    : 'Backups: off. The gradharbour-backups bucket is not connected yet.';
  const runs = el('details', { class: 's-fold' },
    el('summary', { text: 'Scheduled jobs (' + data.runs.length + ')' }),
    data.runs.length ? el('ul', { class: 'portal-list launch-list' }, data.runs.map((run) => {
      const [label, tone] = STATUS[run.status] || [run.status, 'muted'];
      return el('li', {}, chip(label, tone), el('b', { text: ' ' + run.label }), el('span', { class: 'launch-detail', text: when(run.startedAt) + (run.failed?.length ? ' · failed in the last 24 hours: ' + run.failed.join(', ') : '') }));
    })) : el('p', { text: 'No job has run yet.' }));
  const history = resolved.length ? el('details', { class: 's-fold' },
    el('summary', { text: 'Resolved this week (' + resolved.length + ')' }),
    el('ul', { class: 'portal-list launch-list' }, resolved.map(alertItem))) : null;
  root.replaceChildren(el('details', { class: 'set-row', open: stay || open.length > 0 },
    el('summary', {}, el('h2', { id: 'ops-alerts-title', text: 'Alerts' }), mark,
      el('span', { class: 'crm-summary', text: (data.selfCheckAt ? 'Last check ' + when(data.selfCheckAt) : 'The hourly check has not run yet') + '. Backups are ' + (data.backup.bound ? 'on.' : 'off.') })),
    el('div', { class: 'set-body is-wide' },
      open.length ? el('ul', { class: 'portal-list launch-list' }, open.map(alertItem)) : null,
      el('div', { class: 'portal-actions' }, check), status,
      el('p', { class: 'launch-detail', text: backup + ' Owners get one email a day while a problem lasts' + (data.mail === 'none' ? ', once email is set up.' : '.') }), runs, history)));
  return { status, check };
}

async function load(again = false) {
  try {
    paint(await api('/api/staff/alerts'));
    if (again) root.querySelector('summary').focus();
  } catch (error) {
    const news = el('p', { class: 'portal-feedback', 'data-error': '', tabindex: '-1', text: error.message });
    root.replaceChildren(el('h2', { id: 'ops-alerts-title', text: 'Alerts' }), news,
      el('div', { class: 'portal-actions' }, el('button', { type: 'button', class: 'button secondary', text: 'Try again', onclick: () => load(true) })));
    if (again) news.focus();
  }
}

whenStaffReady((session) => {
  if (!root || !session.can.has('settings')) return;
  root.hidden = false;
  whenViewOpens(root, load);
});
