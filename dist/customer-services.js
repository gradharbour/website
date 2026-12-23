import { api, byId, node, tell } from './portal-shared.js';

// My services view: the paid services the customer has (purchase date, expiry date, time left), CV and LinkedIn work,
// 1-on-1 sessions, permission dates and application progress.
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

// Paid services, given by the GradHarbour team (server/service-access.mjs). Active ones as cards with the purchase date,
// the expiry date and the time left; past ones (expired or ended) folded below.
const ACCESS_STATE = { active: ['Active', 'good'], ending: ['Ending soon', 'warn'], expired: ['Expired', 'muted'], removed: ['Ended', 'muted'] };
const dayText = (value) => new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value + 'T12:00:00Z'));
const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);

function accessFact(term, value) {
  const item = node('div');
  item.append(node('dt', term), node('dd', value));
  return item;
}

// work: the CV and LinkedIn work. When some of it is in progress or delivered, the card never says "no active services"
// next to it (QA, 17 Dec 2026); it points to that work instead.
function renderAccess(items, work = []) {
  const active = items.filter((item) => item.state === 'active');
  const past = items.filter((item) => item.state !== 'active');
  const working = work.some((item) => item.status === 'in_progress' || item.status === 'delivered');
  byId('access-count').textContent = active.length ? active.length + ' active' : '';
  byId('access-empty').hidden = active.length > 0 || working;
  byId('access-work').hidden = active.length > 0 || !working;
  byId('access-list').replaceChildren(...active.map((item) => {
    const ending = item.daysLeft <= 14;
    const card = node('li', null, 'vs-access-card');
    card.dataset.state = ending ? 'ending' : 'active';
    const top = node('div', null, 'vs-access-top');
    top.append(node('h3', item.label), chip(...ACCESS_STATE[ending ? 'ending' : 'active']));
    const facts = node('dl', null, 'vs-access-dates');
    facts.append(accessFact('Purchased', dayText(item.purchasedOn)), accessFact('Expires', dayText(item.expiresOn)),
      accessFact('Time left', item.daysLeft === 0 ? 'Ends today' : item.daysLeft + (item.daysLeft === 1 ? ' day' : ' days')));
    // Time left as a bar: the share of the days from purchase to expiry (both counted) still to come, today included.
    const total = daysBetween(item.purchasedOn, item.expiresOn) + 1;
    const left = Math.min(total, item.daysLeft + 1);
    const bar = node('div', null, 'vs-access-bar');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', left + ' of ' + total + ' days left');
    const fill = node('span');
    fill.style.setProperty('--left', String(left / total));
    bar.append(fill);
    card.append(top, facts, bar);
    if (ending) {
      const renew = node('p', item.daysLeft === 0 ? 'Ends today. ' : 'Ends in ' + item.daysLeft + (item.daysLeft === 1 ? ' day. ' : ' days. '), 'vs-access-renew');
      const ask = node('a', 'Ask us about renewing');
      ask.href = '/contact';
      renew.append(ask);
      card.append(renew);
    }
    return card;
  }));
  const fold = byId('access-past');
  fold.hidden = !past.length;
  byId('access-past-title').textContent = 'Past services (' + past.length + ')';
  byId('access-past-list').replaceChildren(...past.map((item) => {
    const row = node('li', null, 'vs-access-row');
    const text = node('div');
    text.append(node('h3', item.label), node('p', 'Purchased ' + dayText(item.purchasedOn) + ' · '
      + (item.state === 'expired' ? 'Expired ' : 'Ended ') + dayText(item.endedOn), 'gh-small'));
    row.append(text, chip(...ACCESS_STATE[item.state]));
    return row;
  }));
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
  // The server accepts an end date up to 5 years from today; the date box says the same.
  if (permission.max) form.elements.permissionEnd.max = permission.max;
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

// One upcoming session at a time: while one is booked, the booking form gives way to the booked session (QA, 17 Dec 2026).
function renderSessions(sessions) {
  const upcoming = sessions.filter((item) => item.status === 'booked' && item.startsAt > new Date().toISOString());
  byId('session-form').hidden = upcoming.length > 0;
  byId('session-booked-note').hidden = !upcoming.length;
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
  const offer = await api('/api/sessions/slots');
  days = offer.days;
  // The length and the hours come from the owner's booking settings, as on the Book a call page (QA 23 Dec 2026, G5).
  if (offer.durationMin && offer.hours) byId('session-facts').textContent = offer.durationMin + ' min · ' + offer.hours;
  const first = days.find((day) => day.slots.length);
  if (first && !days.some((day) => day.date === chosenDay && day.slots.length)) chosenDay = first.date;
  renderSlots();
}

async function load() {
  try {
    const progress = await api('/api/progress');
    renderAccess(progress.services || [], progress.deliverables || []);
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
    const booked = await api('/api/sessions', { method: 'POST', data: { startsAt: chosenSlot, note: event.currentTarget.elements.note.value.trim() } });
    // Promise only the email the server will really send (crmBookingPromise): none when mail is off or at its daily limit.
    tell(feedback, 'Booked for ' + timeLabel(chosenSlot) + '. ' + (booked.confirmation === 'email'
      ? 'We will email you a confirmation.' : 'It is in your sessions list below. We will email you the call link before the session.'));
    document.dispatchEvent(new CustomEvent('gh:changed'));
    chosenSlot = '';
    renderSessions((await api('/api/sessions')).sessions);
    await loadSlots();
  } catch (error) {
    tell(feedback, error.message, true);
    // Anything but a taken time: offer the contact page as a way out.
    if (!/taken/.test(error.message)) {
      const [before, after] = error.message.split(/contact us/i);
      const contact = (text) => Object.assign(node('a', text), { href: '/contact' });
      if (after !== undefined) feedback.replaceChildren(before, contact('contact us'), after);
      else feedback.append(' ', contact('Contact us'), ' if it keeps happening.');
    }
    if (/taken/.test(error.message)) await loadSlots().catch(() => {});
  } finally {
    submit.disabled = false;
  }
});

// Load when the view opens, so other views stay as fast as before.
function check() { if (section && !section.hidden && !loaded) load(); }
window.addEventListener('hashchange', () => setTimeout(check));
setTimeout(check, 500);
// "Refresh dashboard" (the top bar's refresh buttons click it too) loads this view again, now or when it opens next.
byId('refresh-dashboard')?.addEventListener('click', () => { loaded = false; check(); });
