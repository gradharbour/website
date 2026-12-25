// The interview an employer's message is about, as the team writes it down (staff-customer-jobs.js). One set of boxes, used when a message is
// added and when its interview is corrected later. The day and the time are what the employer wrote, with their time zone, so nobody counts
// hours. The server checks it and says it the same everywhere (server/interviews.mjs).
import { api } from '/portal-shared.js';
import { dublinDay, el } from '/staff-crm-kit.js';
import { pick } from '/staff-pick.js';
import { act, labelled, miniForm } from '/staff-customer-kit.js';

const HOME = 'Europe/Dublin';
const CARRIES = ['interview', 'info']; // the kinds of a message that can have one
const STATES = [['confirmed', 'It takes place'], ['moved', 'New day or time'], ['cancelled', 'Cancelled']];
const FORMATS = ['Video call', 'Phone call', 'At their office', 'Online test with a talk'];
const zoneName = (zone) => (zone === HOME ? 'Irish time (Dublin)' : zone.replaceAll('_', ' '));
const zones = () => [...new Set([HOME, 'Europe/London', 'Europe/Berlin', 'Europe/Paris', ...Intl.supportedValuesOf('timeZone')])].map((zone) => ({ value: zone, label: zoneName(zone) }));
export const canCarry = (category) => CARRIES.includes(category);

// ---------- In words ----------
const inZone = (moment, zone, options) => new Intl.DateTimeFormat('en-IE', { timeZone: zone, ...options }).format(new Date(moment));
// What a role knows of its interview ({ start, end, timeZone, … }) as the boxes hold it.
export function boxesOf({ start, end, timeZone, format, location, link, with: who, state }) {
  const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(start)).split(' ');
  return { state, day, time, minutes: end ? Math.round((Date.parse(end) - Date.parse(start)) / 60000) : null, timeZone, format, location, link, with: who };
}
// "Tue 5 Jan 2027, 14:30 (Europe/Berlin) · 45 min · Video call". Irish time has no zone behind it, as everywhere in Operations.
export function interviewWords({ day, time, minutes, timeZone, format, location, with: who, state }) {
  if (!day) return state === 'cancelled' ? 'Cancelled' : '';
  const date = inZone(day + 'T12:00:00Z', 'UTC', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(',', '');
  return [(state === 'cancelled' ? 'Cancelled: ' : state === 'moved' ? 'New time: ' : '') + date + ', ' + time + (timeZone === HOME ? '' : ' (' + zoneName(timeZone) + ')'),
    minutes ? minutes + ' min' : '', format, location, who && 'With ' + who].filter(Boolean).join(' · ');
}

// ---------- The boxes ----------
// known: the interview as it is, or null. free: a choice for "this message says nothing about one". value() is what the server takes: null when
// there is none, so an invitation can be written down before the employer names a day.
function interviewBoxes(known, { free = false } = {}) {
  const had = known || {};
  const state = labelled('The interview', 'interviewState', { options: [...(free ? [['', 'This message is not about one']] : []), ...STATES], value: known ? had.state : free ? '' : 'confirmed' });
  const day = labelled('Day', 'interviewDay', { kind: 'date', value: had.day, min: dublinDay(new Date(Date.now() - 365 * 86400000)) });
  const time = labelled('Time', 'interviewTime', { kind: 'time', value: had.time });
  const boxes = el('div', { class: 'cd-fields' }, day, time,
    pick('Time zone', 'interviewZone', { value: had.timeZone || HOME, choices: zones, required: true }),
    labelled('Length in minutes', 'interviewMinutes', { kind: 'number', min: '5', max: '720', value: had.minutes }),
    pick('Format', 'interviewFormat', { value: had.format, choices: FORMATS, own: true, maxlength: '100' }),
    labelled('With', 'interviewWith', { maxlength: '200', value: had.with }),
    labelled('Place', 'interviewPlace', { maxlength: '250', value: had.location }), labelled('Link of the call (https)', 'interviewLink', { kind: 'url', maxlength: '2048', value: had.link }));
  const box = el('div', { class: 'cd-interview' }, el('div', { class: 'cd-fields' }, state), boxes);
  const [stateBox, dayBox, timeBox] = [state, day, time].map((label) => label.querySelector('select, input'));
  // A day without its time, or the other way round, is asked for before anything is sent. So are both when the employer moved it.
  const show = () => {
    boxes.hidden = !stateBox.value || stateBox.value === 'cancelled';
    for (const input of boxes.querySelectorAll('input')) input.disabled = boxes.hidden;
    dayBox.required = timeBox.required = !boxes.hidden && Boolean(known || dayBox.value || timeBox.value || stateBox.value === 'moved');
  };
  for (const input of [stateBox, dayBox, timeBox]) input.addEventListener('input', show);
  show();
  const value = () => {
    if (box.hidden || !stateBox.value) return null;
    if (stateBox.value === 'cancelled') return { state: 'cancelled' };
    if (!dayBox.value && !timeBox.value) return null;
    const of = (name) => box.querySelector('[name="' + name + '"]').value;
    return { state: stateBox.value, day: dayBox.value, time: timeBox.value, minutes: of('interviewMinutes') || null, timeZone: of('interviewZone'), format: of('interviewFormat'), location: of('interviewPlace'),
      link: of('interviewLink'), with: of('interviewWith') };
  };
  return { box, value };
}

// ---------- The forms ----------
// An employer's message that somebody writes down. known: the interview the older mailbox reader found. Its messages are never changed, so a
// correction is a new message, with everything it knew in the boxes.
export function employerMessageForm(item, kinds, { saved, onCancel, known = null }) {
  const kind = labelled('What it says', 'category', { options: kinds, value: known ? 'info' : 'interview' });
  const place = el('div', {});
  let boxes = null;
  const show = () => {
    const { value } = kind.querySelector('select');
    boxes = canCarry(value) ? interviewBoxes(known && { ...known, state: 'moved' }, { free: value === 'info' && !known }) : null;
    place.replaceChildren(...(boxes ? [boxes.box] : []));
  };
  kind.querySelector('select').addEventListener('change', show);
  show();
  return miniForm('An employer email about ' + item.role, [el('div', { class: 'cd-fields' }, kind,
    labelled('Arrived on', 'receivedOn', { kind: 'date', required: true, max: dublinDay(), value: dublinDay() }), labelled('From', 'sender', { maxlength: '200' }), labelled('Subject', 'subject', { maxlength: '200' })), place], 'Add', async (form) => {
    const of = (name) => form.elements[name].value;
    const interview = boxes?.value();
    await api('/api/staff/applications/' + encodeURIComponent(item.applicationId) + '/updates', { method: 'POST',
      data: { category: of('category'), receivedOn: of('receivedOn'), sender: of('sender'), subject: of('subject'), ...(interview ? { interview } : {}) } });
    await saved('Employer email added. The customer sees it with this application.');
  }, { onCancel });
}

// The interview of a message that is there already: written, corrected or cancelled. It says which interview it was opened with, so a form that
// stood open does not write over a teammate's words.
export function correctInterviewForm(mail, { saved, onCancel }) {
  const { interview = null } = mail;
  const { box, value } = interviewBoxes(interview);
  const save = (next) => api('/api/staff/application-updates/' + encodeURIComponent(mail.id) + '/interview', { method: 'PUT', data: { interview: next, was: interview } });
  const form = miniForm('The interview of ' + (mail.subject || mail.label), box, 'Save the interview', async () => {
    const next = value();
    if (!next) throw new Error('Enter the day and the time the employer wrote.');
    await save(next);
    await saved(next.state === 'cancelled' ? 'The interview is cancelled. The customer sees it on their page.' : 'Interview saved. The customer sees it on their page.');
  }, { onCancel });
  if (interview) form.querySelector('.cd-actions').append(act('Take it off this message', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await save(null); await saved('This message has no interview any more.'); }
    catch (error) { button.disabled = false; const said = form.querySelector('.cd-said'); said.textContent = error.message; said.setAttribute('data-error', ''); }
  }));
  return form;
}
