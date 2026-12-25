// What one teammate sets about their work: days away, who covers, roles a day, the morning email (GET, PATCH /api/staff/work/people/<email>,
// server/team-work.mjs). Everybody has their own from "…" on My work, an owner those of a colleague from Team access.
//   openWorkSettings(button, { email, own, roles })   own: it is this person's; roles: does this person apply for customers ("bookings" do not)
// Only what was changed is sent. When somebody else saved meanwhile, nothing is written and the newer values are shown.
import { closeSheet, openSheet } from '/dash-detail.js';
import { api } from '/portal-shared.js';
import { dayLabel, dublinDay, el } from '/staff-crm-kit.js';
import { labelled } from '/staff-customer-kit.js';
import { teamChanged, workName, workToast, you } from '/staff-give.js';

export const LIMITS = [5, 8, 10, 12, 15, 20, 25, 30];
const FIELDS = ['awayFrom', 'awayUntil', 'cover', 'limit', 'mail'];
// How a value stands in its box, and back.
const TEXT = { limit: (value) => (value === null ? '' : String(value)), mail: (value) => (value === null ? '' : value ? 'on' : 'off') };
const VALUE = { limit: (text) => (text === '' ? null : Number(text)), mail: (text) => (text === '' ? null : text === 'on') };
const shown = (values, name) => (TEXT[name] || ((value) => value || ''))(values[name]);

export async function openWorkSettings(button, { email, own = false, roles = true }) {
  const path = '/api/staff/work/people/' + encodeURIComponent(email);
  let was;
  button.setAttribute('aria-busy', 'true');
  try { was = await api(path); } catch (error) { workToast('These settings did not load: ' + error.message, { bad: true }); return; } finally { button.removeAttribute('aria-busy'); }
  if (!button.isConnected) return;
  const { everybody } = was, day = (label, name) => labelled(label, name, { kind: 'date', max: '2100-12-31' });
  const cover = labelled('Covered by', 'cover', { hint: 'Gets the work on these days. It comes back by itself.', options: [['', 'Nobody, the work goes to the shared list'], ...was.mayCover.map((who) => [who, workName(who) + you(who)]).sort((a, b) => a[1].localeCompare(b[1]))] });
  const limit = roles ? labelled('Roles a day', 'limit', { disabled: !was.mayLimit, hint: was.mayLimit ? 'The Team view says when somebody has more. Nothing is taken away.' : 'An owner changes this.',
    options: [['', 'As everybody (' + (everybody.limit || 'no limit') + ')'], ['0', 'No limit'], ...LIMITS.map((count) => [String(count), String(count)])] }) : null;
  const mail = labelled('Morning email', 'mail', { hint: 'What is late or due today, on working days. No email when there is nothing.', options: [['', 'As everybody (' + (everybody.mail ? 'on, at ' + String(everybody.mailHour).padStart(2, '0') + ':15' : 'off') + ')'], ['on', 'On'], ['off', 'Off']] });
  const none = el('button', { type: 'button', class: 'gh-link-button', text: 'Clear the days', onclick: () => { field.awayFrom.value = field.awayUntil.value = ''; field.awayFrom.focus(); } });
  const said = el('p', { class: 'cd-said', role: 'alert', tabindex: '-1' }), save = el('button', { type: 'submit', class: 'button primary compact', text: 'Save' });
  const form = el('form', { class: 'cd-form sh-form', novalidate: true }, el('div', { class: 'ws-days' }, day('Away from', 'awayFrom'), day('Away until', 'awayUntil'), none), cover, limit, mail, el('div', { class: 'cd-actions' }, save), said);
  const field = form.elements;
  const fill = () => {
    for (const name of FIELDS) if (field[name]) field[name].value = shown(was, name);
    for (const name of ['awayFrom', 'awayUntil']) field[name].min = [was[name], dublinDay()].filter(Boolean).sort()[0]; // days that run already may stay
  };
  fill();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const data = Object.fromEntries(FIELDS.filter((name) => field[name] && !field[name].disabled && field[name].value !== shown(was, name)).map((name) => [name, (VALUE[name] || ((text) => text || null))(field[name].value)]));
    if (!Object.keys(data).length) { closeSheet(); return; }
    save.disabled = true;
    try {
      const now = await api(path, { method: 'PATCH', data: { version: was.version, ...data } });
      if (form.isConnected) closeSheet();
      teamChanged();
      workToast('Saved.' + (now.awayFrom && now.awayUntil >= dublinDay() ? ' ' + (own ? 'You are' : workName(email) + ' is') + ' away from ' + dayLabel(now.awayFrom) + ' to ' + dayLabel(now.awayUntil) + ', ' + (now.cover ? workName(now.cover) + ' covers.' : 'nobody covers.') : ''));
    } catch (error) {
      if (!form.isConnected) { workToast(error.message, { bad: true }); return; }
      if (error.status === 409 && error.answer?.current) { was = error.answer.current; fill(); }
      save.disabled = false;
      said.textContent = error.message;
      said.setAttribute('data-error', '');
      said.focus({ preventScroll: true });
    }
  });
  openSheet({ title: own ? 'My work settings' : 'Work settings of ' + workName(email), body: form, opener: button });
}
