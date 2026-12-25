// Operations > Settings (owners only, docs/CRM.md): the company Gmail bridge's health, then one row per setting:
// new-form alerts, AI spend caps and the founder digest, call booking hours, support hours, reply templates, the company's social
// pages, the values of team work, task emails and the Google Sheet, where the values of the applying tool are (Control > Defaults), old CV files,
// and the data export (one Excel workbook, or one sheet as CSV). Each row says in one line what is set now and folds its
// form away; one row is open at a time, so the page stays short (QA 23 Dec 2026). The launch checklist, the company details
// (staff-launch.js) and the automation keys (staff-automations.js) are rows of the same list.
// Nothing is read before Settings is opened. Each form saves one setting with PUT /api/staff/crm/settings (team work with its own route), and the server
// checks every value again. A save carries the version this page read: when someone else saved first the server refuses it,
// the form keeps what was typed and offers Reload. Built with DOM calls only (no HTML strings), like the other Operations
// screens. check-staff-settings.mjs runs this file against the real server.
import { api, byId, refocus } from '/portal-shared.js';
import { REPLY_TIMES } from '/staff-lists.js';
import { whenStaffReady, whenViewOpens, el, chip, say, showAnswer, answerList, when, dayLabel, dublinDay, teamChanged, dateFilter, templates } from '/staff-crm-kit.js';
import { buildXlsx, buildCsv, download, XLSX_TYPE } from '/staff-export.js';

const ROLE = { owner: 'Owner', admin: 'Admin', applications: 'Applications', bookings: 'Bookings' };
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const PAGES = [['linkedin', 'LinkedIn'], ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['x', 'X']];
// Every sheet of the export, in the order of the workbook (server/crm-export.mjs; check-crm.mjs compares the two lists).
const SHEETS = ['Contact messages', 'Session requests', 'Fit checks', 'CV checks', 'Intro calls', '1-on-1 sessions', 'Tasks', 'Applications',
  'Service deliverables', 'People', 'Companies', 'Deals'];
const FILL_INS = ['first_name', 'name', 'email', 'booking_link', 'fit_check_link', 'site', ...PAGES.map(([key]) => key)].map((key) => '{' + key + '}');

const s = { root: byId('settings-root'), bridge: byId('bridge-status'), bridgeLine: byId('bridge-summary'), feedback: byId('settings-feedback'), refresh: byId('refresh-settings'),
  data: null, work: null, me: null, loading: false };

// ---------- Small builders ----------
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
const joined = (items) => items.length <= 2 ? items.join(' and ') : items.slice(0, -1).join(', ') + ' and ' + items.at(-1);
const status = () => el('p', { class: 'portal-feedback', role: 'status', hidden: true });
function toggle(text, checked) {
  const input = el('input', { type: 'checkbox', checked });
  return { input, label: el('label', { class: 'crm-check' }, input, el('span', { text })) };
}
function number(value, min, max) {
  return el('input', { type: 'number', min: String(min), max: String(max), step: '1', value: String(value), required: true, inputmode: 'numeric' });
}
function picker(values, value, text) {
  return el('select', {}, values.map((item) => el('option', { value: String(item), text: text(item), selected: item === value })));
}
const field = (text, control, hint = '') => el('label', {}, text, control, hint ? el('small', { class: 'crm-meta', text: hint }) : null);
const whole = (input) => Number(input.value);

// One setting is one row: its title and, in words, what is set now. Opened, it shows the form. The rows share a name, so the
// browser closes the open one when another is opened. A form that was typed in and not saved marks its row, also when it is closed.
function panel(id, title, intro, summary, ...content) {
  const line = el('span', { class: 'crm-summary', text: summary });
  const section = el('details', { class: 'crm-setting set-row', id: 'setting-' + id, name: 'settings' },
    el('summary', {}, el('h3', { text: title }), el('span', { class: 'd-chip set-edited', 'data-tone': 'warn', hidden: true, text: 'Not saved' }), line),
    el('div', { class: 'set-body' }, el('p', { text: intro }), ...content));
  const form = section.querySelector('form');
  form?.addEventListener('input', () => edited(form));
  return { section, line };
}
function edited(form, on = true) {
  const mark = form?.closest('.crm-setting')?.querySelector('.set-edited');
  if (mark) mark.hidden = !on;
}

// Sends one save and says how it went. Null when it failed. reload brings in the other person's version after a clash.
async function saving(form, feedback, send, reload) {
  const submit = form?.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  form?.setAttribute('aria-busy', 'true');
  say(feedback, 'Saving…');
  let failed = false;
  try {
    const result = await send();
    edited(form, false);
    say(feedback, 'Saved at ' + new Date().toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' }) + '.');
    return result;
  } catch (error) {
    failed = true;
    // Somebody else saved first. The status says it, not the words: the server's sentence names the tool, and that name changes.
    if (error.status === 409) offerReload(feedback, error.message + (form ? ' What you typed is kept.' : ''), reload);
    else say(feedback, error.message, true);
    return null;
  } finally {
    if (submit) submit.disabled = false;
    form?.removeAttribute('aria-busy');
    if (submit) showAnswer(submit, feedback, failed);
  }
}

// What a form does not send, and why: said and brought into view as the server's answers are (QA 23 Dec 2026).
function refuse(feedback, text) {
  say(feedback, text, true);
  showAnswer(feedback.closest('form').querySelector('button[type="submit"]'), feedback, true);
}

// Saves one setting with the version this page read. The page keeps the value the server returns, which is the cleaned one it stored.
async function save(key, value, form, feedback) {
  const result = await saving(form, feedback,
    () => api('/api/staff/crm/settings', { method: 'PUT', data: { key, value, version: s.data.versions[key] } }),
    () => reloadSetting(key, feedback));
  if (!result) return null;
  s.data.settings[key] = result.value;
  s.data.versions[key] = result.version;
  return result.value;
}

function offerReload(feedback, text, reload) {
  say(feedback, text, true);
  const button = el('button', { type: 'button', class: 'button secondary', text: 'Reload', onclick: async () => {
    button.disabled = true;
    try { await reload(); } catch (error) { offerReload(feedback, error.message, reload); refocus(button, feedback, true); }
  } });
  feedback.append(' ', button);
}

// Takes over this one setting only. The other forms on the page keep the version they were filled in from, so an older one
// among them is still refused and cannot undo a teammate's change.
async function reloadSetting(key, feedback) {
  const fresh = await api('/api/staff/crm/settings');
  s.data.settings[key] = fresh.settings[key];
  s.data.versions[key] = fresh.versions[key];
  s.data.team = fresh.team;
  swap(feedback, PANELS[key]());
}

// Puts a rebuilt row in place of the one this message is in, open. The form that was refused moves under it, to read and copy from:
// nothing typed is lost, not even after a second clash.
function swap(feedback, section) {
  const old = feedback.closest('.crm-setting');
  const typed = old.querySelector('form');
  const kept = old.querySelectorAll('.crm-typed');
  const news = section.querySelector('.portal-feedback');
  const body = section.querySelector('.set-body');
  if (typed) {
    // Read-only text can still be selected and copied; a disabled submit button also stops Enter from saving.
    for (const control of typed.querySelectorAll('input, select, textarea, button')) {
      if (control.matches('select, button, input[type="checkbox"]')) control.disabled = true;
      else control.readOnly = true;
      if (control.matches('button')) control.hidden = true;
    }
    say(feedback, '');
    typed.setAttribute('aria-label', 'What you typed before the reload');
    body.append(el('details', { class: 's-fold crm-typed' }, el('summary', { text: 'What you typed before the reload' }), typed));
  }
  body.append(...kept);
  say(news, 'This is the version saved now.' + (typed ? ' What you typed is under it, to copy from.' : ''));
  old.replaceWith(section);
  section.open = true;
  news.tabIndex = -1;
  news.focus();
}

// ---------- The company Gmail bridge ----------
function ago(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 120) return plural(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  return hours < 48 ? plural(hours, 'hour') : plural(Math.round(hours / 24), 'day');
}
function paintBridge() {
  const { bridge, jobs } = s.data;
  const age = bridge.lastSeen ? Date.now() - Date.parse(bridge.lastSeen) : null;
  const [state, tone, help] = !bridge.connected ? ['Not set up', 'muted', 'Add the GRADHARBOUR_BRIDGE_KEY secret, then the script in docs/crm-bridge.gs (docs/CRM.md).']
    : age === null ? ['Waiting for its first check-in', 'warn', 'Run the script once in Apps Script and turn on its 5-minute trigger.']
      : age < 20 * 60000 ? ['Working', 'good', '']
        : ['Not seen for ' + ago(age), 'bad', 'Open the Apps Script project and check its trigger and its log.'];
  const failed = jobs.failed ? plural(jobs.failed, 'job') + ' failed this week' : '';
  // The row says whether it works; what to do about it stands inside.
  s.bridgeLine?.replaceChildren(chip(state, tone), failed ? ' ' + failed : '');
  s.bridge.replaceChildren(help ? el('p', { text: help }) : '', failed ? el('p', { text: failed + '. Each email or event is tried up to 5 times. The Apps Script log says why.' }) : '', answerList([
    ['Last check-in', bridge.lastSeen ? when(bridge.lastSeen) : 'Never'],
    ['Gmail sends left today', bridge.quota == null ? 'Not known yet' : String(bridge.quota)],
    ['Google Calendar and Meet', bridge.calendar == null ? 'Not known yet' : bridge.calendar ? 'On' : 'Off'],
    ['Busy times from the calendar', bridge.busyUpdatedAt ? plural(bridge.busyCount, 'busy time') + ', read ' + when(bridge.busyUpdatedAt) : 'Not read yet'],
    ['Emails and events waiting', String(jobs.waiting)],
    ['Sent in the last 7 days', String(jobs.done)],
  ]));
  // The latest that did not go: what it was, when, why, and whether it is still being tried.
  const problems = s.data.problems || [];
  if (problems.length) {
    s.bridge.append(el('h4', { text: 'Recent problems' }), el('ul', { class: 'crm-meta' }, problems.map((item) =>
      el('li', { text: item.what + ' · ' + when(item.at) + ' · ' + item.error + (item.retrying ? ' (trying again)' : '') }))));
  }
}

// ---------- New form alerts ----------
function alertsSummary(value) {
  if (!value.enabled) return 'Off. Nobody gets an email when a form comes in.';
  const forms = s.data.forms.filter(([key]) => value.forms?.[key] !== false).map(([, label]) => label);
  // Somebody who left the team gets no alert any more (crmAlertRecipients in server/crm.mjs), so the line does not name them.
  const people = value.recipients.filter((email) => s.data.team.some((person) => person.email === email));
  const which = forms.length === s.data.forms.length ? 'every form' : forms.length ? joined(forms) : 'no forms';
  return 'On for ' + which + '. Alerts go to ' + (people.length ? joined(people) : 'the owners') + ', up to ' + value.dailyCap
    + ' a day' + (value.suspect ? ', including possible spam.' : '. Possible spam is left out.');
}
function alertsPanel() {
  const value = s.data.settings.alerts;
  const enabled = toggle('Email us when someone fills in a website form', value.enabled);
  const forms = s.data.forms.map(([key, label]) => ({ key, ...toggle(label, value.forms?.[key] !== false) }));
  const people = s.data.team.map((person) => ({ email: person.email, ...toggle(person.email + ' (' + (ROLE[person.role] || person.role) + ')', value.recipients.includes(person.email)) }));
  const suspect = toggle('Also alert for messages that might be spam', value.suspect);
  const cap = number(value.dailyCap, 1, 80);
  const feedback = status();
  const form = el('form', { class: 'portal-form', 'aria-label': 'New form alerts' }, enabled.label,
    el('fieldset', { class: 'crm-fieldset' }, el('legend', { text: 'Forms that send an alert' }), forms.map((item) => item.label)),
    el('fieldset', { class: 'crm-fieldset' }, el('legend', { text: 'Who gets them' }), el('p', { class: 'crm-meta', text: 'Tick nobody and the owners get them.' }),
      people.map((item) => item.label)),
    suspect.label, field('Most alerts in one day', cap, 'Stops a flood of emails if a bot finds the forms.'),
    el('button', { class: 'button primary', type: 'submit', text: 'Save alerts' }), feedback);
  const { section, line } = panel('alerts', 'New form alerts', 'An email from the company Gmail as soon as someone sends a website form, with their answers and a link to Operations.',
    alertsSummary(value), form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const recipients = people.filter((item) => item.input.checked).map((item) => item.email);
    if (recipients.length > 10) return refuse(feedback, 'Choose up to 10 people.');
    const saved = await save('alerts', { enabled: enabled.input.checked, recipients, suspect: suspect.input.checked, dailyCap: whole(cap),
      forms: Object.fromEntries(forms.map((item) => [item.key, item.input.checked])) }, form, feedback);
    if (saved) line.textContent = alertsSummary(saved);
  });
  return section;
}

// ---------- Call booking hours ----------
// Mon to Fri, Sun: runs of three or more days read as a range.
function dayRuns(days) {
  const on = DAYS.map(([day]) => days.includes(day));
  const parts = [];
  for (let start = 0; start < DAYS.length; start++) {
    if (!on[start]) continue;
    let end = start;
    while (end + 1 < DAYS.length && on[end + 1]) end++;
    parts.push(end - start >= 2 ? DAYS[start][1] + ' to ' + DAYS[end][1] : DAYS.slice(start, end + 1).map(([, label]) => label).join(', '));
    start = end;
  }
  return parts.join(', ');
}
function bookingSummary(value) {
  const blocked = value.blocked.filter((day) => day >= dublinDay());
  return dayRuns(value.days) + ', ' + value.start + ' to ' + value.end + ' Irish time. ' + value.minutes + '-minute calls'
    + (value.buffer ? ' with ' + value.buffer + ' minutes between' : '') + ', at least ' + plural(value.noticeHours, 'hour') + ' notice, '
    + plural(value.bookableDays, 'day') + ' offered, up to ' + plural(value.dailyCap, 'new booking') + ' in 24 hours.' + (blocked.length ? ' ' + plural(blocked.length, 'blocked date') + '.' : '');
}
function bookingPanel() {
  const value = s.data.settings.booking;
  const days = DAYS.map(([day, label]) => ({ day, ...toggle(label, value.days.includes(day)) }));
  const clock = (time) => el('input', { type: 'time', min: '06:00', max: '22:00', step: '300', value: time, required: true });
  const start = clock(value.start);
  const end = clock(value.end);
  const minutes = picker([15, 20, 30, 45, 60], value.minutes, (item) => item + ' minutes');
  const buffer = picker([0, 5, 10, 15, 30], value.buffer ?? 0, (item) => item ? item + ' minutes' : 'No break');
  const notice = number(value.noticeHours, 0, 168);
  const ahead = number(value.bookableDays, 1, 60);
  const cap = number(value.dailyCap, 1, 200);
  const calendar = toggle('Add each call to Google Calendar with a Meet link', value.calendar);
  const reminders = toggle('Email the guest a reminder 24 hours before the call', value.reminders);
  const busy = toggle('Hide times when the company calendar is busy', value.busy);
  let blocked = value.blocked.filter((day) => day >= dublinDay());
  const blockedList = el('ul', { class: 'crm-chips crm-blocked', 'aria-label': 'Blocked dates' });
  const paintBlocked = () => blockedList.replaceChildren(...(blocked.length ? blocked.map((day) => el('li', { class: 'd-chip', 'data-tone': 'muted' },
    el('span', { text: dayLabel(day) + ' ' + day.slice(0, 4) }),
    el('button', { type: 'button', class: 'crm-x', 'aria-label': 'Open ' + dayLabel(day) + ' again', text: '×', onclick: () => {
      blocked = blocked.filter((item) => item !== day);
      paintBlocked();
      edited(form);
      blockDay.focus();
    } }))) : [el('li', { class: 'crm-none', text: 'No blocked dates.' })]));
  paintBlocked();
  const blockDay = el('input', { type: 'date', min: dublinDay(), max: '2100-12-31' });
  const feedback = status();
  // A double click's second click finds the field already emptied by the first. Within 2 seconds of an add it does
  // nothing, rather than showing "Choose today or a later date" under the date it just added (QA 17 Dec H14).
  let addedAt = 0;
  const blockButton = el('button', { type: 'button', class: 'button secondary', text: 'Block this date', onclick: () => {
    const day = blockDay.value;
    if (!day && Date.now() - addedAt < 2000) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < dublinDay()) return refuse(feedback, 'Choose today or a later date to block.');
    if (blocked.length >= 120) return refuse(feedback, 'List up to 120 blocked dates.');
    if (!blocked.includes(day)) blocked = [...blocked, day].sort();
    blockDay.value = '';
    addedAt = Date.now();
    paintBlocked();
    say(feedback, dayLabel(day) + ' ' + day.slice(0, 4) + ' added. Save booking hours to keep it.');
    showAnswer(blockButton, feedback); // it stood below the edge, and the date looks saved without it (QA 23 Dec 2026)
  } });
  const form = el('form', { class: 'portal-form', 'aria-label': 'Call booking hours' },
    el('fieldset', { class: 'crm-fieldset crm-inline' }, el('legend', { text: 'Days people can book' }), days.map((item) => item.label)),
    el('div', { class: 'fields-2' }, field('First call starts', start), field('Last call ends by', end)),
    el('div', { class: 'fields-2' }, field('Call length', minutes), field('Break between calls', buffer)),
    el('div', { class: 'fields-2' }, field('Shortest notice, in hours', notice), field('Days offered to book', ahead, 'Open days only. Blocked dates are skipped.')),
    // The server counts bookings made in the last 24 hours (funnel.mjs), a guard against floods, not calls held on one day.
    field('Most new bookings in 24 hours', cap, 'After this many, the booking page asks people to email instead.'),
    el('fieldset', { class: 'crm-fieldset' }, el('legend', { text: 'Blocked dates' }), el('p', { class: 'crm-meta', text: 'Days off. Irish public holidays are always closed.' }), blockedList,
      el('div', { class: 'crm-inline' }, field('Date to block', blockDay), blockButton)),
    calendar.label, reminders.label, busy.label,
    el('button', { class: 'button primary', type: 'submit', text: 'Save booking hours' }), feedback);
  const { section, line } = panel('booking', 'Call booking hours', 'When people can book a free Google Meet call on /book-call. Guests see the times in their own time zone. Calls already booked stay as they are.',
    bookingSummary(value), form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = days.filter((item) => item.input.checked).map((item) => item.day);
    if (!chosen.length) return refuse(feedback, 'Choose at least one day people can book.');
    const saved = await save('booking', { days: chosen, start: start.value, end: end.value, minutes: whole(minutes), buffer: whole(buffer),
      noticeHours: whole(notice), bookableDays: whole(ahead), dailyCap: whole(cap), blocked, calendar: calendar.input.checked,
      reminders: reminders.input.checked, busy: busy.input.checked }, form, feedback);
    if (saved) line.textContent = bookingSummary(saved);
  });
  return section;
}

// ---------- Support hours ----------
const clockInput = (time) => el('input', { type: 'time', step: '300', value: time, required: true });
// Days with the same times together: "Mon to Thu, 09:00 to 17:00; Fri, 09:00 to 15:00 Irish time."
function supportSummary(value) {
  const times = [...new Set(value.hours.map((row) => row.start + ' to ' + row.end))];
  return times.map((time) => dayRuns(value.hours.filter((row) => row.start + ' to ' + row.end === time).map((row) => row.day)) + ', ' + time).join('; ')
    + ' Irish time. Replies ' + value.replyTime + '.';
}
function supportPanel() {
  const value = s.data.settings.support;
  const rows = DAYS.map(([day, label]) => {
    const saved = value.hours.find((row) => row.day === day);
    const on = toggle(label, Boolean(saved));
    const start = clockInput(saved?.start || '10:00');
    const end = clockInput(saved?.end || '18:00');
    start.setAttribute('aria-label', label + ' from');
    end.setAttribute('aria-label', label + ' until');
    const sync = () => { start.disabled = end.disabled = !on.input.checked; };
    on.input.addEventListener('change', sync);
    sync();
    return { day, on, start, end, line: el('div', { class: 'set-day' }, on.label, start, el('span', { 'aria-hidden': 'true', text: 'to' }), end) };
  });
  // Words from before this list stay as they are until somebody chooses.
  const reply = el('select', {}, [...new Set([value.replyTime, ...REPLY_TIMES])].sort((a, b) => REPLY_TIMES.indexOf(a) - REPLY_TIMES.indexOf(b)).map((words) => el('option', { value: words, text: words })));
  reply.value = value.replyTime;
  const feedback = status();
  const form = el('form', { class: 'portal-form', 'aria-label': 'Support hours' },
    el('fieldset', { class: 'crm-fieldset' }, el('legend', { text: 'Days and times the team answers (Irish time)' }), rows.map((row) => row.line)),
    field('We reply', reply),
    el('p', { class: 'crm-meta', text: 'The website pages and customer emails still have their own text for the reply time. Change them too if you change this.' }),
    el('button', { class: 'button primary', type: 'submit', text: 'Save support hours' }), feedback);
  const { section, line } = panel('support', 'Support hours', 'When a person answers messages, and how fast. Knowledge library entries use them as {support_hours} and {reply_time}. Irish public holidays are closed.',
    supportSummary(value), form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const hours = rows.filter((row) => row.on.input.checked).map((row) => ({ day: row.day, start: row.start.value, end: row.end.value }));
    if (!hours.length) return refuse(feedback, 'Choose at least one day.');
    const saved = await save('support', { hours, replyTime: reply.value }, form, feedback);
    if (saved) line.textContent = supportSummary(saved);
  });
  return section;
}

// ---------- Reply templates ----------
const templatesSummary = (items) => items.length ? plural(items.length, 'template') + ': ' + joined(items.map((item) => item.name)) + '.' : 'No templates yet.';
function templatesPanel() {
  let items = s.data.settings.templates.items.map((item) => ({ ...item }));
  const list = el('div', { class: 'crm-template-list' });
  const feedback = status();
  const add = el('button', { type: 'button', class: 'button secondary', text: 'Add a template' });
  const form = el('form', { class: 'portal-form', 'aria-label': 'Reply templates' },
    el('p', { class: 'crm-meta', text: 'Fill-ins, replaced for the person you write to: ' + FILL_INS.join(', ') + '. {email} works in an email only.' }), list,
    el('div', { class: 'portal-actions' }, add, el('button', { class: 'button primary', type: 'submit', text: 'Save templates' })), feedback);
  const editor = (item, open) => {
    const title = el('span');
    const name = el('input', { maxlength: '60', required: true, value: item.name, autocomplete: 'off' });
    const channel = picker(['email', 'whatsapp'], item.channel, (kind) => kind === 'email' ? 'Email' : 'WhatsApp');
    const subject = el('input', { maxlength: '150', value: item.subject || '', autocomplete: 'off' });
    const subjectField = field('Email subject', subject);
    const body = el('textarea', { rows: '8', maxlength: '2000', required: true, value: item.body });
    const sync = () => {
      Object.assign(item, { name: name.value, channel: channel.value, subject: subject.value, body: body.value });
      subjectField.hidden = channel.value !== 'email';
      title.textContent = (name.value.trim() || 'New template') + ' · ' + (channel.value === 'email' ? 'Email' : 'WhatsApp');
    };
    for (const control of [name, channel, subject, body]) control.addEventListener('input', sync);
    sync();
    const remove = el('button', { type: 'button', class: 'button secondary', text: 'Remove this template', onclick: () => {
      if (!window.confirm('Remove "' + (name.value.trim() || 'New template') + '"? It goes once you save the templates.')) return;
      items = items.filter((other) => other !== item);
      paint();
      edited(form);
      add.focus();
    } });
    const fold = el('details', { class: 's-fold crm-template', open }, el('summary', {}, title),
      el('div', { class: 'fields-2' }, field('Name', name), field('Sent by', channel)), subjectField, field('Text', body), remove);
    // An empty name or text stops the save. In a closed template the browser cannot point at it, and the button seemed dead (QA 23 Dec 2026).
    for (const control of [name, body]) control.addEventListener('invalid', () => { fold.open = true; });
    return fold;
  };
  const paint = (openLast = false) => {
    list.replaceChildren(...(items.length ? items.map((item, index) => editor(item, openLast && index === items.length - 1))
      : [el('p', { class: 'crm-none', text: 'No templates. Add one.' })]));
    add.disabled = items.length >= 20;
  };
  add.addEventListener('click', () => {
    items.push({ id: '', name: '', channel: 'email', subject: '', body: '' });
    paint(true);
    list.lastElementChild?.querySelector('input')?.focus();
  });
  paint();
  const { section, line } = panel('templates', 'Reply templates', 'Ready-made replies for Gmail and WhatsApp. Everyone with Messages can use them from a message or a person. A template published in the knowledge library (Workflow) replaces the one here with the same id.',
    templatesSummary(items), form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const saved = await save('templates', { items: items.map((item) => ({ id: item.id, name: item.name.trim(), channel: item.channel,
      subject: item.channel === 'email' ? item.subject.trim() : '', body: item.body })) }, form, feedback);
    if (!saved) return;
    items = saved.items.map((item) => ({ ...item }));
    paint();
    line.textContent = templatesSummary(items);
    templates(true).catch(() => {});
  });
  return section;
}

// ---------- The company's social pages ----------
function pagesSummary(value) {
  const set = PAGES.filter(([key]) => value[key]).map(([, label]) => label);
  return set.length ? 'Saved: ' + joined(set) + '.' : 'None saved yet.';
}
function pagesPanel() {
  const value = s.data.settings.channels;
  const inputs = PAGES.map(([key, label]) => ({ key, input: el('input', { type: 'url', maxlength: '500', value: value[key] || '', autocomplete: 'off' }), label }));
  const feedback = status();
  const form = el('form', { class: 'portal-form', 'aria-label': 'Company social pages' },
    el('div', { class: 'fields-2' }, inputs.map((item) => field(item.label + ' page', item.input))),
    el('button', { class: 'button primary', type: 'submit', text: 'Save pages' }), feedback);
  const { section, line } = panel('pages', 'Social pages', 'Your company pages. Growth links to them next to the tracked links, and replies can include them with fill-ins like {linkedin}.',
    pagesSummary(value), form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const saved = await save('channels', Object.fromEntries(inputs.map((item) => [item.key, item.input.value.trim()])), form, feedback);
    if (!saved) return;
    line.textContent = pagesSummary(saved);
    templates(true).catch(() => {});
  });
  return section;
}

// ---------- AI spend caps and the founder digest (founder-ops.mjs, audit items 89 and 90) ----------
function spendSummary(value) {
  const cap = (count, word) => (count ? 'at most ' + plural(count, word) : 'no ' + word + 's');
  return 'Each Irish day: ' + cap(value.whatsappAi, 'WhatsApp AI answer') + '. The daily digest email is '
    + (value.digest ? 'on.' : 'off.');
}
function spendUse() {
  const today = s.data.spendToday;
  if (!today) return '';
  const minutes = today.browserMinutes;
  return 'Today so far: ' + plural(today.whatsappAi.used, 'AI answer') + (today.whatsappAi.refused ? ' (' + today.whatsappAi.refused + ' stopped)' : '') + ', '
    + plural(today.cloudRuns.used, 'cloud run') + (today.cloudRuns.refused ? ' (' + today.cloudRuns.refused + ' stopped)' : '') + ', '
    + minutes.used + ' of ' + minutes.cap + ' cloud browser minutes (set by ' + minutes.setting + ').';
}
function spendPanel() {
  const value = s.data.settings.spend;
  const ai = number(value.whatsappAi, 0, 2000);
  const digest = toggle('Email the owners a daily digest, and a weekly report on Mondays', value.digest);
  const feedback = status();
  const form = el('form', { class: 'portal-form', 'aria-label': 'AI spend caps' },
    field('WhatsApp AI answers a day', ai, 'Past this, messages go to a person. 0 turns AI answers off.'),
    digest.label, el('button', { class: 'button primary', type: 'submit', text: 'Save limits' }), feedback);
  const { section, line } = panel('spend', 'AI spend caps', 'Daily limits on the AI and cloud work that costs money, counted per Irish day. When a limit is reached the work stops for the day with a clear reason, and the owners get an alert.',
    spendSummary(value), el('p', { class: 'crm-meta', text: spendUse() }), form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    // The runs a day belong to the same setting and are changed in Control > Defaults: they are sent as they were read, with their version.
    const saved = await save('spend', { whatsappAi: whole(ai), cloudRuns: s.data.settings.spend.cloudRuns, digest: digest.input.checked }, form, feedback);
    if (saved) line.textContent = spendSummary(saved);
  });
  return section;
}

// ---------- Task emails and the Google Sheet (switches save at once) ----------
function switchesSummary() {
  const { tasks, sheet } = s.data.settings;
  return 'Task emails ' + (tasks.assignMail ? 'on' : 'off') + ', Google Sheet ' + (sheet.enabled ? 'on' : 'off') + '.';
}
function switchesPanel() {
  const feedback = status();
  const assign = toggle('Email a teammate when someone gives them a task or a chat', s.data.settings.tasks.assignMail);
  const sheet = toggle('Keep a Google Sheet of every form up to date', s.data.settings.sheet.enabled);
  const wire = ({ input }, key, value) => input.addEventListener('change', async () => {
    input.disabled = true;
    const saved = await save(key, value(input.checked), null, feedback);
    if (!saved) input.checked = !input.checked;
    line.textContent = switchesSummary();
    input.disabled = false;
    showAnswer(input, feedback, !saved);
  });
  wire(assign, 'tasks', (on) => ({ assignMail: on }));
  wire(sheet, 'sheet', (on) => ({ enabled: on }));
  const { section, line } = panel('switches', 'Task emails and Google Sheet', 'Each switch saves as soon as you change it.', switchesSummary(), assign.label,
    sheet.label, el('p', { class: 'crm-meta', text: 'The company Gmail bridge copies each form into a Google Sheet in the company Drive, one tab per form, every few minutes.' }),
    feedback);
  return section;
}

// ---------- Team work (docs/OPERATIONS.md) ----------
// When work is due, the days off, how much one person gets and the emails about it, for everybody. What one person set for themselves
// (staff-work-settings.js) wins for roles a day and for the morning email. It has its own route, so it does not travel with the settings above.
const WORK = '/api/staff/work/settings';
const after = (days) => (days ? 'after ' + plural(days, 'working day') : 'the same day');
const mailTime = (hour) => String(hour).padStart(2, '0') + ':15'; // the hourly run sends at a quarter past
function workSummary(value) {
  return 'Roles are due ' + after(value.roleDays) + ', messages ' + after(value.messageDays) + '. ' + (value.daysOff.length ? 'Days off: ' + dayRuns(value.daysOff) : 'No days off') + '. '
    + (value.roleLimit ? value.roleLimit + ' roles a day for each person' : 'No limit of roles a day') + '. ' + (value.mail ? 'Morning email at ' + mailTime(value.mailHour) : 'No morning email') + '.';
}
function workPanel() {
  const { settings: value } = s.work, sameDay = (days) => (days ? plural(days, 'working day') : 'The same day');
  const role = picker([0, 1, 2, 3], value.roleDays, sameDay), message = picker([0, 1, 2], value.messageDays, sameDay);
  const days = DAYS.map(([day, label]) => ({ day, ...toggle(label, value.daysOff.includes(day)) }));
  const limit = picker([0, ...Array.from({ length: 26 }, (_, n) => n + 5)], value.roleLimit, (count) => (count ? String(count) : 'No limit'));
  const mail = picker(['off', 8, 9, 10], value.mail ? value.mailHour : 'off', (hour) => (hour === 'off' ? 'Off' : 'At ' + mailTime(hour)));
  const needs = picker([true, false], value.needsMail, (on) => (on ? 'On' : 'Off'));
  const feedback = status();
  const form = el('form', { class: 'portal-form', 'aria-label': 'Team work' },
    field('A role is due after', role, 'Counted from the day it came. Later than that it stands under Late. A role can also get a day of its own.'),
    field('A message is due after', message, 'Counted from the day it came, for customers and for the website.'),
    el('fieldset', { class: 'crm-fieldset crm-inline' }, el('legend', { text: 'Days off, for everybody' }), days.map((item) => item.label), el('small', { class: 'crm-meta', text: 'Nothing is due on these days and no morning email goes out. Irish public holidays count too.' })),
    field('Roles a day, for each person', limit, 'My work and the Team view say when somebody has more. Nothing is taken away. One person can have another number: Team, Team access, "Work".'),
    field('Morning email', mail, 'What is late or due today, to each person who has something. Everybody can turn their own on or off.'),
    field('Email when a role needs a person', needs, 'Goes to who has the role, at most once an hour. The role stands in My work also without it.'),
    el('button', { class: 'button primary', type: 'submit', text: 'Save team work' }), feedback);
  const { section, line } = panel('team-work', 'Team work', 'When work is due, how much one person gets in a day, and the emails about it.', workSummary(value), form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const daysOff = days.filter((item) => item.input.checked).map((item) => item.day);
    if (daysOff.length === DAYS.length) return refuse(feedback, 'Leave at least one working day.');
    const data = { version: s.work.version, roleDays: whole(role), messageDays: whole(message), daysOff, roleLimit: whole(limit), needsMail: needs.value === 'true', mail: mail.value !== 'off', ...(mail.value === 'off' ? {} : { mailHour: whole(mail) }) };
    const saved = await saving(form, feedback, () => api(WORK, { method: 'PATCH', data }).catch((error) => {
      if (error.status === 409) error.message = 'Someone else changed this setting after you opened it.'; // the words of the server are for a form that shows the newer values at once
      throw error;
    }), async () => { s.work = await api(WORK); swap(feedback, workPanel()); });
    if (!saved) return;
    s.work = saved;
    line.textContent = workSummary(saved.settings);
    teamChanged();
  });
  return section;
}

// ---------- What moved to Control ----------
// The owner of the queue, how many customers one run works on and the runs a day are values of the applying tool. They have one place, with its
// other values: Control > Defaults (staff-engine-sheet.js). This row says where, for who looks here.
function applyingPanel() {
  return panel('applydesk', 'Applying', 'Who looks after the queue, how many customers one run works on and how many runs start in a day.', 'In Control, under Defaults',
    el('p', {}, el('a', { class: 'd-link', href: '#control?view=defaults', text: 'Open the defaults' }))).section;
}

// ---------- Old CV files (cvs.mjs, flushCvCleanup) ----------
// The site deletes an old file itself when a CV is replaced or removed. A file stays on the list when that did not work, or
// when an upload did not finish. One press takes up to 25 files that no customer CV and no application uses.
function cvFilesPanel() {
  const feedback = status();
  const button = el('button', { type: 'button', class: 'button secondary', text: 'Delete old CV files', onclick: async () => {
    if (!window.confirm('Delete CV files that no record uses? Up to 25 files are deleted at a time. This cannot be undone.')) return;
    button.disabled = true;
    say(feedback, 'Deleting…');
    let failed = false;
    try {
      const { removed, retrying } = await api('/api/staff/cv-cleanup', { method: 'POST', data: {} });
      failed = retrying > 0;
      say(feedback, [removed ? 'Deleted ' + plural(removed, 'old CV file') + '.' : '',
        retrying ? plural(retrying, 'file') + ' could not be deleted. ' + (retrying === 1 ? 'It stays' : 'They stay') + ' on the list for the next try.' : '',
        removed + retrying >= 25 ? 'There may be more: press the button again.' : '',
        removed + retrying ? '' : 'There are no old CV files to delete.'].filter(Boolean).join(' '), failed);
    } catch (error) {
      failed = true;
      say(feedback, error.message, true);
    } finally {
      button.disabled = false;
      showAnswer(button, feedback, failed);
    }
  } });
  return panel('cv-files', 'Old CV files', 'When a CV is replaced or removed, the site deletes the old file. A file is left over when that did not work or an upload did not finish. This deletes those files. CVs that a customer or an application still uses stay.',
    'Delete files that no record uses.', el('div', { class: 'portal-actions' }, button), feedback).section;
}

// ---------- Export ----------
function exportName(range, extension, sheet = '') {
  const today = dublinDay();
  const span = range.from || range.to ? (range.from || 'start') + '-to-' + (range.to || today) : 'all-' + today;
  return 'gradharbour-' + (sheet ? sheet.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : 'crm') + '-' + span + '.' + extension;
}
function exportPanel() {
  const dates = dateFilter('export', 'all', () => {});
  const spam = toggle('Include messages marked as spam', false);
  const sheetPick = el('select', { id: 'export-sheet' }, SHEETS.map((name) => el('option', { value: name, text: name })));
  const feedback = status();
  const excel = el('button', { type: 'button', class: 'button primary', text: 'Download Excel file' });
  const csv = el('button', { type: 'button', class: 'button secondary', text: 'Download CSV' });
  const busy = (on) => { excel.disabled = csv.disabled = on; };
  const ready = (button) => { busy(false); showAnswer(button, feedback, feedback.hasAttribute('data-error')); };
  // One sheet per request, in parts, joined here: the whole export in one answer was too much work for the server at once
  // (QA 23 Dec 2026, H11). The dates and the spam choice are read once, so every part answers the same question, and the log
  // number the first answer gives keeps it one line in the activity log.
  const fetchSheets = async (names) => {
    const query = dates.query(new URLSearchParams());
    if (spam.input.checked) query.set('spam', 'include');
    const sheets = [];
    for (const name of names) {
      if (names.length > 1) say(feedback, 'Preparing the file… sheet ' + (sheets.length + 1) + ' of ' + names.length);
      query.set('sheet', name);
      query.delete('after');
      let sheet = null;
      let next = null;
      do {
        const part = await api('/api/staff/crm/export?' + query);
        if (sheet) sheet.rows.push(...part.sheets[0].rows); else sheet = part.sheets[0];
        ({ next } = part);
        query.set('log', part.log);
        if (next) query.set('after', next);
      } while (next);
      sheets.push(sheet);
    }
    return sheets;
  };
  const range = () => (dates.describe() ? ' ' + dates.describe() : '');
  excel.addEventListener('click', async () => {
    busy(true);
    say(feedback, 'Preparing the file…');
    // The file is named after the dates it was asked for, also when someone changes them while it loads.
    const [name, span] = [exportName(dates.value(), 'xlsx'), range()];
    try {
      const sheets = await fetchSheets(SHEETS);
      const rows = sheets.reduce((total, sheet) => total + sheet.rows.length, 0);
      download(buildXlsx(sheets), name, XLSX_TYPE);
      say(feedback, 'Downloaded ' + plural(rows, 'row') + ' in ' + plural(sheets.length, 'sheet') + span + '.');
    } catch (error) {
      say(feedback, error.message, true);
    } finally {
      ready(excel);
    }
  });
  csv.addEventListener('click', async () => {
    busy(true);
    say(feedback, 'Preparing the file…');
    const [name, span] = [exportName(dates.value(), 'csv', sheetPick.value), range()];
    try {
      const [sheet] = await fetchSheets([sheetPick.value]);
      download(buildCsv(sheet), name, 'text/csv;charset=utf-8');
      say(feedback, 'Downloaded ' + plural(sheet.rows.length, 'row') + ' of ' + sheet.name + span + '.');
    } catch (error) {
      say(feedback, error.message, true);
    } finally {
      ready(csv);
    }
  });
  return panel('export', 'Export data', 'A sheet for each form, and for tasks, applications, service deliverables, people, companies and deals, with dates in Irish time. Google Sheets opens the file too (File, Import, Upload). Every export is in the activity log.',
    'One Excel file, or one sheet as CSV.', el('div', { class: 'crm-toolbar' }, dates.element), spam.label,
    el('div', { class: 'portal-actions' }, excel),
    el('div', { class: 'crm-toolbar' }, el('label', {}, 'Or one sheet as CSV', sheetPick), csv), feedback).section;
}

// ---------- Start ----------
// The row each saved setting is shown in, to build it again after a clash.
const PANELS = { alerts: alertsPanel, spend: spendPanel, booking: bookingPanel, support: supportPanel, templates: templatesPanel, channels: pagesPanel,
  tasks: switchesPanel, sheet: switchesPanel };

// Reads the settings and builds the rows again. The open row stays open. False when nothing was read: the person kept their typing.
async function load() {
  if (s.loading) return false;
  const typed = [...s.root.querySelectorAll('.set-edited')].some((mark) => !mark.hidden);
  if (typed && !window.confirm('Refresh drops what you typed and did not save. Refresh anyway?')) return false;
  const open = [...s.root.querySelectorAll('.crm-setting')].find((row) => row.open)?.getAttribute('id');
  s.loading = true;
  s.refresh.disabled = true;
  s.root.setAttribute('aria-busy', 'true');
  try {
    [s.data, s.work] = await Promise.all([api('/api/staff/crm/settings'), api(WORK)]);
    paintBridge();
    const panels = [alertsPanel(), spendPanel(), bookingPanel(), supportPanel(), templatesPanel(), pagesPanel(), workPanel(), switchesPanel(), applyingPanel()];
    if (s.me.can.has('service-control')) panels.push(cvFilesPanel());
    if (s.me.can.has('export')) panels.splice(0, 0, exportPanel());
    s.root.replaceChildren(...panels);
    const again = open && byId(open);
    if (again) again.open = true;
    say(s.feedback, '');
  } catch (error) {
    say(s.feedback, error.message, true);
    if (!s.data) s.bridgeLine.textContent = 'Not loaded.'; // it said "Opening…" for ever (QA 23 Dec 2026)
  } finally {
    s.loading = false;
    s.refresh.disabled = false;
    s.root.removeAttribute('aria-busy');
  }
  return true;
}

whenStaffReady((session) => {
  if (!session.can.has('settings') || !s.root) return;
  s.me = session;
  s.refresh.addEventListener('click', () => load().then((read) => {
    if (!read) return;
    const failed = s.feedback.hasAttribute('data-error');
    if (!failed) say(s.feedback, 'Settings refreshed.');
    refocus(s.refresh, s.feedback, failed);
  }));
  whenViewOpens(s.root, load);
});
