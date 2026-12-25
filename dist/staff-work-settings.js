// What one teammate sets about their work: days away, who covers, roles a day, the morning email (GET, PATCH /api/staff/work/people/<email>,
// server/team-work.mjs). Everybody has their own from "…" on My work, an owner those of a colleague from Team access.
//   openWorkSettings(button, { email, own, roles })   own: it is this person's; roles: does this person apply for customers
//   askLeaving(button, { email, role, next })         before somebody leaves the team (next: 'none') or may do less: what goes from them, and who gets it.
//                                                     Resolves with { giveTo } or, when the question was closed, with null.
// Only what was changed is sent. When somebody else saved meanwhile, nothing is written and the newer values are shown.
import { closeSheet, openSheet } from '/dash-detail.js';
import { api } from '/portal-shared.js';
import { dayLabel, dublinDay, el, teamChanged } from '/staff-crm-kit.js';
import { labelled, plural } from '/staff-customer-kit.js';
import { mayHave, staffTeam, workName, workToast, you } from '/staff-give.js';

const LIMITS = [5, 8, 10, 12, 15, 20, 25, 30];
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
  const daysOf = ({ from, until }) => (from === until ? 'on ' + dayLabel(from) : 'from ' + dayLabel(from) + ' to ' + dayLabel(until)), off = was.coverAway;
  const cover = labelled('Covered by', 'cover', { hint: 'Gets the work on these days. It comes back by itself.', options: [['', 'Nobody, the work goes to the shared list'], ...was.mayCover.map((who) => [who, workName(who) + you(who) + (off[who] ? ', away ' + daysOf(off[who]) : '')]).sort((a, b) => a[1].localeCompare(b[1]))] });
  const limit = roles ? labelled('Roles a day', 'limit', { disabled: !was.mayLimit, hint: was.mayLimit ? 'The Team view says when somebody has more. Nothing is taken away.' : 'An owner changes this.',
    options: [['', 'As everybody (' + (everybody.limit || 'no limit') + ')'], ['0', 'No limit'], ...LIMITS.map((count) => [String(count), String(count)])] }) : null;
  const mail = labelled('Morning email', 'mail', { hint: 'What is late or due today, on working days. No email when there is nothing.', options: [['', 'As everybody (' + (everybody.mail ? 'on, at ' + String(everybody.mailHour).padStart(2, '0') + ':15' : 'off') + ')'], ['on', 'On'], ['off', 'Off']] });
  const none = el('button', { type: 'button', class: 'gh-link-button', text: 'Clear the days', onclick: () => { field.awayFrom.value = field.awayUntil.value = ''; field.awayFrom.focus(); } });
  const said = el('p', { class: 'cd-said', role: 'alert', tabindex: '-1' }), save = el('button', { type: 'submit', class: 'button primary compact', text: 'Save' });
  const form = el('form', { class: 'cd-form sh-form', novalidate: true }, el('div', { class: 'ws-days' }, day('Away from', 'awayFrom'), day('Away until', 'awayUntil'), none), cover, limit, mail, el('div', { class: 'cd-actions' }, save), said);
  const field = form.elements;
  const fill = () => {
    for (const name of FIELDS) if (field[name]) {
      const value = shown(was, name);
      // A number that is not in this list, or a colleague who left, stays until somebody chooses something else.
      if (value && field[name].options && ![...field[name].options].some((line) => line.value === value)) field[name].append(el('option', { value, text: name === 'cover' ? workName(value) + ', not possible any more' : value }));
      field[name].value = value;
    }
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
      const days = now.coverAway[now.cover], both = days && days.from <= now.awayUntil && now.awayFrom <= days.until;
      workToast('Saved.' + (now.awayFrom && now.awayUntil >= dublinDay() ? ' ' + (own ? 'You are' : workName(email) + ' is') + ' away ' + daysOf({ from: now.awayFrom, until: now.awayUntil }) + ', '
        + (now.mayCover.includes(now.cover) ? workName(now.cover) + ' covers' + (both ? ', but is away ' + daysOf(days) + '. Then the work goes to the shared list.' : '.') : 'nobody covers.') : ''));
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

// What goes is what the new access can not have (workHandOver, server/team-work.mjs). The rest stays with the person.
const GOES = [['role', 'roles'], ['support', 'messages'], ['website', 'messages'], ['chat', 'messages'], ['call', 'calls']];
const LEVEL = { applications: 'Applications', bookings: 'Bookings' };
const STAYS = { admin: { applications: 'Roles and tasks stay', bookings: 'Website messages, chats and tasks stay' } };
const OPENS = { applications: 'Applications can not open customers and messages.', bookings: 'Bookings can not open customers and roles.' };
export async function askLeaving(button, { email, role, next, computers = 0 }) {
  const name = workName(email), leaves = next === 'none', gone = GOES.filter(([kind]) => mayHave(role, kind) && !mayHave(next, kind));
  let team = null;
  button.setAttribute('aria-busy', 'true');
  try { team = await staffTeam(true); } catch { /* access can be taken away also when the numbers do not come */ } finally { button.removeAttribute('aria-busy'); }
  if (!button.isConnected) return null;
  const has = team?.people.find((person) => person.email === email), kinds = has?.kinds || {};
  const open = !has ? 0 : leaves ? has.open : gone.reduce((sum, [kind]) => sum + (kinds[kind] || 0), 0), customers = has?.customers || 0;
  const named = [...new Set(gone.map(([, word]) => word))], these = named.length > 1 ? named.slice(0, -1).join(', ') + ' and ' + named.at(-1) : named[0];
  // Who is away has nothing now, and it all comes back to them: this is asked as well.
  const any = customers || open || has?.stopped || has?.away;
  const words = !team ? 'How much ' + name + ' has did not load. All of it goes to the shared list, or close this and try again.' : !any ? name + ' has no open work.' : !customers && !open ? name + ' has no open work today.'
    : name + ' ' + [customers ? 'is the lead of ' + plural(customers, 'customer') : '', open ? 'has ' + (leaves ? plural(open, 'open item') : open + ' open ' + these) : ''].filter(Boolean).join(' and ') + '.';
  // It goes to somebody who can have all of it.
  const may = (person) => person.email !== email && gone.every(([kind]) => mayHave(person.role, kind)) && (!mayHave(role, 'lead') || mayHave(person.role, 'lead'));
  const to = any ? labelled('Give them to', 'giveTo', { hint: 'What is open, and the customers for good.', options: [['', 'Nobody, all goes to the shared list'],
    ...team.people.filter(may).map((person) => [person.email, workName(person.email) + you(person.email) + (person.away ? ', away' : '')]).sort((a, b) => a[1].localeCompare(b[1]))] }) : null;
  return new Promise((done) => {
    const form = el('form', { class: 'cd-form sh-form' }, el('p', { class: 'ws-has', text: words }),
      el('p', { class: 'cd-ws-sub', text: leaves ? 'Access ends on their next click. What they did stays in the log.' : OPENS[next] + ' ' + (STAYS[role]?.[next] || 'Tasks stay') + ' with ' + name + '.' + (computers ? ' ' + (computers === 1 ? 'Their computer stops' : 'Their ' + computers + ' computers stop') + ' at once.' : '') }),
      to, el('div', { class: 'cd-actions' }, el('button', { type: 'submit', class: 'button primary compact', text: leaves ? 'Remove access' : 'Make ' + LEVEL[next] })));
    form.addEventListener('submit', (event) => { event.preventDefault(); done({ giveTo: to?.querySelector('select').value || null, shared: Boolean(any) || !team }); closeSheet(); });
    openSheet({ title: leaves ? 'Remove the access of ' + name : 'Give ' + name + ' the access ' + LEVEL[next], kicker: email, body: form, opener: button, closed: () => done(null) });
  });
}
