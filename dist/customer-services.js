import { api, byId, node, tell, dateLabel } from './portal-shared.js';

// My services view: application progress, CV and LinkedIn work, permission dates and 1-on-1 sessions.
const section = byId('services');
const stageNames = { shortlisted: 'Shortlisted', approved: 'Approved by you', declined: 'Declined by you', submitted: 'Submitted',
  reply: 'Employer reply', interview: 'Interview', offer: 'Offer', rejected: 'Not progressed', withdrawn: 'Withdrawn' };
const stateNames = { not_started: 'Not started', in_progress: 'In progress', delivered: 'Delivered' };
const zone = 'Europe/Dublin';
const timeLabel = (iso) => new Intl.DateTimeFormat('en-IE', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) + ' (Irish time)';
let days = [];
let chosenDay = '';
let chosenSlot = '';
let loaded = false;

function renderProgress(applications) {
  const list = byId('progress-list');
  if (!applications.length) { list.replaceChildren(node('li', 'Your shortlisted jobs will appear here.')); return; }
  list.replaceChildren(...applications.map((item) => {
    const row = node('li');
    row.append(node('strong', item.role + ' at ' + item.company));
    if (item.atsScore !== null) {
      row.append(node('p', 'CV keyword match: ' + item.atsScore + '%' + (item.atsMissing.length ? '. Not found: ' + item.atsMissing.join(', ') + '.' : '.'), 'gh-small'));
    }
    const steps = node('ol', null, 'gh-timeline');
    steps.setAttribute('aria-label', 'Progress for ' + item.role);
    for (const step of item.timeline) {
      const entry = node('li', (stageNames[step.stage] || step.stage) + (step.date ? ' · ' + dateLabel(step.date) : ''));
      if (step.stage === item.stage) { entry.className = 'is-current'; entry.setAttribute('aria-current', 'step'); }
      steps.append(entry);
    }
    row.append(steps);
    return row;
  }));
}

function renderDeliverables(items) {
  byId('deliverables-list').replaceChildren(...items.map((item) => {
    const row = node('li');
    row.append(node('strong', item.label + ' '), node('span', stateNames[item.status], 'gh-state'));
    if (item.note) row.append(node('p', item.note, 'gh-small'));
    if (item.fileUrl) {
      const file = node('a', 'Open the file');
      file.href = item.fileUrl;
      file.target = '_blank';
      file.rel = 'noopener noreferrer';
      row.append(file);
    }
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
  days.textContent = permission.daysLeft >= 0
    ? permission.daysLeft + ' days left on the permission end date you gave us.'
    : 'The permission end date you gave us has passed. Please check your position with the official source.';
}

function renderSessions(sessions) {
  const upcoming = sessions.filter((item) => item.status === 'booked' && item.startsAt > new Date().toISOString());
  byId('session-list').replaceChildren(...upcoming.map((item) => node('li', 'Booked: ' + timeLabel(item.startsAt))));
}

function slotButton(text, pressed, action) {
  const element = node('button', text);
  element.type = 'button';
  element.setAttribute('aria-pressed', String(pressed));
  element.addEventListener('click', action);
  return element;
}

function renderSlots() {
  const dayLabel = (day) => new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(day + 'T12:00:00Z'));
  byId('session-days').replaceChildren(...days.filter((day) => day.slots.length).map((day) =>
    slotButton(dayLabel(day.date), day.date === chosenDay, () => { chosenDay = day.date; chosenSlot = ''; renderSlots(); })));
  const day = days.find((item) => item.date === chosenDay);
  byId('session-times').replaceChildren(...(day ? day.slots.map((slot) =>
    slotButton(slot.time, slot.startsAt === chosenSlot, () => { chosenSlot = slot.startsAt; renderSlots(); byId('session-times').querySelector('[aria-pressed="true"]')?.focus(); })) : []));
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
    renderProgress(progress.applications);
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
