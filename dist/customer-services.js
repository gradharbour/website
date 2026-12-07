import { api, byId, node, tell } from './portal-shared.js';

// My services view: CV and LinkedIn work, 1-on-1 sessions, permission dates and application progress.
const section = byId('services');
const stateNames = { not_started: 'Not started', in_progress: 'In progress', delivered: 'Delivered' };
const stateTones = { not_started: 'muted', in_progress: 'warn', delivered: 'good' };
const zone = 'Europe/Dublin';
const timeLabel = (iso) => new Intl.DateTimeFormat('en-IE', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) + ' (Irish time)';
const shortTime = (iso) => new Intl.DateTimeFormat('en-IE', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
let days = [];
let chosenDay = '';
let chosenSlot = '';
let loaded = false;

function chip(text, tone, className = '') {
  const element = node('span', text, ('d-chip ' + className).trim());
  element.dataset.tone = tone;
  return element;
}

function renderDeliverables(items) {
  const done = items.filter((item) => item.status === 'delivered').length;
  const busy = items.filter((item) => item.status === 'in_progress').length;
  byId('deliverables-count').textContent = items.length ? done + ' of ' + items.length + ' delivered' : '';
  const meter = byId('deliverables-meter');
  meter.hidden = !items.length;
  meter.setAttribute('aria-label', done + ' of ' + items.length + ' delivered, ' + busy + ' in progress');
  meter.replaceChildren(...items.map((item) => { const part = node('span'); part.dataset.state = item.status; return part; }));
  byId('deliverables-list').replaceChildren(...items.map((item) => {
    const row = node('li', null, 'c-svc');
    row.dataset.state = item.status;
    const dot = node('span', null, 'c-svc-dot');
    dot.setAttribute('aria-hidden', 'true');
    const text = node('div', null, 'c-svc-text');
    text.append(node('h3', item.label));
    if (item.note) text.append(node('p', item.note));
    // A score the team measured, such as the LinkedIn profile out of 100 before and after the work, with the points per part.
    if (Number.isFinite(item.score)) {
      const name = item.service === 'linkedin' ? 'Profile score' : 'Score';
      text.append(node('p', Number.isFinite(item.scoreBefore) ? name + ': ' + item.scoreBefore + ' before, ' + item.score + ' now (out of 100)'
        : name + ': ' + item.score + ' out of 100', 'c-svc-score'));
    }
    if (item.detail?.parts?.length) {
      const parts = node('details', null, 'c-howto');
      const list = node('ul', null, 'c-svc-parts');
      list.append(...item.detail.parts.map((part) => node('li', part.label + ': ' + (Number.isFinite(part.before) ? part.before + ' before, ' : '')
        + (Number.isFinite(part.after) ? part.after + ' now' : 'not scored yet') + ' (out of ' + part.max + ')')));
      parts.append(node('summary', 'Score by part'), list);
      text.append(parts);
    }
    if (/^https:\/\//.test(item.fileUrl || '')) {
      const file = node('a', 'Open the file', 'd-link');
      file.href = item.fileUrl;
      file.target = '_blank';
      file.rel = 'noopener noreferrer';
      text.append(file);
    }
    row.append(dot, text, chip(stateNames[item.status], stateTones[item.status] || 'muted', 'gh-state'));
    return row;
  }));
}

function renderPermission(permission) {
  const form = byId('permission-form');
  form.elements.permissionType.value = permission.type;
  form.elements.permissionEnd.value = permission.end || '';
  const days = byId('permission-days');
  days.hidden = permission.daysLeft === null;
  if (permission.daysLeft === null) return;
  days.toggleAttribute('data-warn', permission.daysLeft <= 60);
  if (permission.daysLeft >= 0) {
    days.replaceChildren(node('b', String(permission.daysLeft)),
      node('span', (permission.daysLeft === 1 ? 'day' : 'days') + ' left on the end date you gave us' + (permission.type ? ' · ' + permission.type : '')));
  } else {
    days.replaceChildren(node('span', 'The permission end date you gave us has passed. Please check your position with the official source.'));
  }
}

function renderSessions(sessions) {
  const upcoming = sessions.filter((item) => item.status === 'booked' && item.startsAt > new Date().toISOString());
  byId('session-list').replaceChildren(...upcoming.map((item) => {
    const row = node('li', null, 'vs-booked');
    row.append(node('span', 'Booked', 'vs-booked-tag'), node('strong', shortTime(item.startsAt)), node('span', 'Irish time', 'vs-booked-zone'));
    return row;
  }));
}

function slotButton(content, pressed, action, label) {
  const element = node('button');
  element.append(...content);
  element.type = 'button';
  if (label) element.setAttribute('aria-label', label);
  element.setAttribute('aria-pressed', String(pressed));
  element.addEventListener('click', action);
  return element;
}

function renderSlots() {
  const part = (day, options) => new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', ...options }).format(new Date(day + 'T12:00:00Z'));
  const dayLabel = (day) => part(day, { weekday: 'short', day: 'numeric', month: 'short' });
  byId('session-days').replaceChildren(...days.filter((day) => day.slots.length).map((day) =>
    slotButton([node('small', part(day.date, { weekday: 'short' })), node('b', part(day.date, { day: 'numeric' })), node('small', part(day.date, { month: 'short' }))],
      day.date === chosenDay, () => { chosenDay = day.date; chosenSlot = ''; renderSlots(); byId('session-days').querySelector('[aria-pressed="true"]')?.focus(); }, dayLabel(day.date))));
  const day = days.find((item) => item.date === chosenDay);
  byId('session-times').replaceChildren(...(day ? day.slots.map((slot) =>
    slotButton([slot.time], slot.startsAt === chosenSlot, () => { chosenSlot = slot.startsAt; renderSlots(); byId('session-times').querySelector('[aria-pressed="true"]')?.focus(); })) : []));
}

async function loadSlots() {
  days = (await api('/api/sessions/slots')).days;
  const first = days.find((day) => day.slots.length);
  if (first && !days.some((day) => day.date === chosenDay && day.slots.length)) chosenDay = first.date;
  renderSlots();
}

async function load() {
  try {
    const progress = await api('/api/progress');
    renderDeliverables(progress.deliverables);
    renderPermission(progress.permission);
    renderSessions(progress.sessions);
    await loadSlots();
    loaded = true;
  } catch (error) {
    tell(byId('services-feedback'), error.message, true);
  }
}

byId('permission-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const feedback = byId('permission-feedback');
  try {
    // Keep the rest of the search preferences as saved.
    const { preferences } = await api('/api/search-preferences');
    await api('/api/search-preferences', { method: 'PUT', data: { ...preferences,
      permissionType: form.elements.permissionType.value, permissionEnd: form.elements.permissionEnd.value } });
    renderPermission((await api('/api/progress')).permission);
    tell(feedback, 'Saved.');
    document.dispatchEvent(new CustomEvent('gh:changed'));
  } catch (error) {
    tell(feedback, error.message, true);
  }
});

byId('session-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const feedback = byId('session-feedback');
  if (!chosenSlot) { tell(feedback, 'Choose a day and a time first.', true); return; }
  const submit = event.currentTarget.querySelector('button[type=submit]');
  submit.disabled = true;
  try {
    await api('/api/sessions', { method: 'POST', data: { startsAt: chosenSlot, note: event.currentTarget.elements.note.value.trim() } });
    tell(feedback, 'Booked for ' + timeLabel(chosenSlot) + '. We will email you a confirmation.');
    document.dispatchEvent(new CustomEvent('gh:changed'));
    chosenSlot = '';
    renderSessions((await api('/api/sessions')).sessions);
    await loadSlots();
  } catch (error) {
    tell(feedback, error.message, true);
    if (/taken/.test(error.message)) await loadSlots().catch(() => {});
  } finally {
    submit.disabled = false;
  }
});

// Load when the view opens, so other views stay as fast as before.
function check() { if (section && !section.hidden && !loaded) load(); }
window.addEventListener('hashchange', () => setTimeout(check));
setTimeout(check, 500);
