// "Share out": gives many roles, or customers without a lead, to several teammates at once (POST /api/staff/work/share, server/team-work.mjs).
//   openShare(button)              asks what: customers without a lead first, the shared list, or the roles of one person
//   openShare(button, { chosen })  what the person ticked or was offered: { label, what: 'roles' or 'customers', from: [ids], without: an address not to give it to }
// The server works out who gets what and shows it before anything is written. "Share out" sends the same question with the plan of that preview:
// when it is not true any more, nothing is written and the new preview is shown.
import { closeSheet, openSheet } from '/dash-detail.js';
import { api } from '/portal-shared.js';
import { dayLabel, el } from '/staff-crm-kit.js';
import { labelled, plural } from '/staff-customer-kit.js';
import { shortWhen } from '/staff-desk.js';
import { load, mayHave, shareWork, staffTeam, workName, workToast } from '/staff-give.js';

export async function openShare(button, { chosen = null } = {}) {
  let team;
  button.setAttribute('aria-busy', 'true');
  try { team = await staffTeam(true); } catch (error) { workToast('The team did not load: ' + error.message, { bad: true }); return; } finally { button.removeAttribute('aria-busy'); }
  if (!button.isConnected) return;
  const people = team.people.filter(({ role }) => mayHave(role, 'role')).sort((a, b) => workName(a.email).localeCompare(workName(b.email)));
  const what = [chosen && ['chosen', chosen.label], team.none.customers && ['leads', 'Customers without a lead (' + team.none.customers + ')'], team.none.kinds.role && ['shared', 'Roles nobody has (' + team.none.kinds.role + ')'],
    ...people.filter(({ kinds }) => kinds.role).map(({ email, kinds }) => ['of:' + email, 'Roles of ' + workName(email) + ' (' + kinds.role + ')'])].filter(Boolean);
  if (!what.length) { workToast('There is nothing to share out.'); return; }

  const kind = labelled('What', 'what', { options: what, value: what[0][0] });
  const day = labelled('Due day', 'day', { options: [['', 'Each role keeps its day'], [team.today, 'Today'], [team.nextWorkday, 'Next working day, ' + dayLabel(team.nextWorkday)], ['choose', 'Choose a day']] });
  const date = labelled('Day', 'date', { kind: 'date', min: team.today, max: '2100-12-31', value: team.nextWorkday });
  const who = el('div', { class: 'sh-who' }), told = el('div', { class: 'sh-told', role: 'status' }), said = el('p', { class: 'cd-said', role: 'alert', tabindex: '-1' });
  const send = el('button', { type: 'submit', class: 'button primary compact', text: 'Share out', disabled: true });
  const form = el('form', { class: 'cd-form sh-form' }, kind, el('fieldset', {}, el('legend', { text: 'Who' }), who), day, date, told, el('div', { class: 'cd-actions' }, send), said);
  const field = form.elements;
  const without = new Set(); // whom this person took off the list

  // What the server is asked. Days come with roles only.
  const asked = () => {
    const [name, of] = field.what.value.split(/:(.*)/), roles = name === 'chosen' ? chosen.what === 'roles' : name !== 'leads', due = field.day.value === 'choose' ? field.date.value : field.day.value;
    return { what: roles ? 'roles' : 'customers', from: name === 'chosen' ? chosen.from : of || 'shared', people: [...who.querySelectorAll('input')].filter((box) => box.checked).map(({ value }) => value), ...(roles && due ? { due } : {}) };
  };
  // Somebody away on that day can not get anything, and who has too much does not get it back unless this person says so.
  function draw() {
    const { what: now, due } = asked(), roles = now === 'roles', on = (roles && due) || team.today;
    day.hidden = !roles;
    date.hidden = !roles || field.day.value !== 'choose';
    who.replaceChildren(...people.filter(({ role }) => mayHave(role, roles ? 'role' : 'lead')).map((person) => {
      const away = [person.away, person.next].find((days) => days && days.from <= on && on <= days.until);
      return el('label', {}, el('input', { type: 'checkbox', value: person.email, checked: !away && !without.has(person.email), disabled: Boolean(away), onchange: ({ target }) => { target.checked ? without.delete(person.email) : without.add(person.email); look(); } }),
        el('span', {}, workName(person.email), el('small', { text: away ? 'away to ' + shortWhen(away.until) : load({ ...person, away: null }) })));
    }));
    look();
  }
  let ticket = 0, plan = null;
  async function look() {
    const mine = ++ticket, question = asked();
    [plan, send.disabled] = [null, true];
    said.textContent = '';
    if (!question.people.length) { told.replaceChildren(el('p', { class: 'cd-ws-sub', text: 'Choose who gets it.' })); return; }
    told.setAttribute('aria-busy', 'true');
    try {
      const answer = await api('/api/staff/work/share', { method: 'POST', data: { ...question, preview: true } });
      if (mine === ticket) show(question, answer);
    } catch (error) { if (mine === ticket) { told.replaceChildren(); fail(error.message); } }
    if (mine === ticket) told.removeAttribute('aria-busy');
  }
  const fail = (text) => { said.textContent = text; said.setAttribute('data-error', ''); };
  // One line for each person who gets something, then what stays and why.
  function show(question, answer) {
    const roles = question.what === 'roles', gets = answer.people.filter((person) => person.gets);
    plan = gets.length ? { ...question, plan: answer.plan } : null;
    send.disabled = !plan;
    told.replaceChildren(...[gets.length ? el('ul', { class: 'sh-lines' }, [...gets].sort((a, b) => (a.email < b.email ? -1 : 1)).map((person) => el('li', { class: 'sh-line' }, el('strong', { text: workName(person.email) }), ' ' + (roles ? person.gets : plural(person.gets, 'customer')) + ', then ' + person.open + (roles ? ' open' : person.open === 1 ? ' open role' : ' open roles'))))
      : el('p', { class: 'cd-ws-sub', text: answer.left ? 'Nobody can get this now.' : 'There is nothing to share out.' }),
    answer.left || answer.why.length ? el('p', { class: 'cd-ws-sub sh-why', text: [answer.left ? plural(answer.left, roles ? 'role' : 'customer') + (answer.left === 1 ? ' stays' : ' stay') + ' as now' : '', ...answer.why].filter(Boolean).join('. ') + '.' }) : null].filter(Boolean));
  }
  field.what.addEventListener('change', () => { without.clear(); const { from } = asked(); if (field.what.value.startsWith('of:')) without.add(from); else if (field.what.value === 'chosen' && chosen.without) without.add(chosen.without); draw(); });
  field.day.addEventListener('change', draw);
  field.date.addEventListener('change', draw);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!plan || send.disabled) return;
    const question = plan;
    send.disabled = true;
    try { await shareWork(question); closeSheet(); } catch (error) {
      if (!form.isConnected) { workToast(error.message, { bad: true }); return; }
      if (error.status === 409 && error.answer?.plan) show(question, error.answer); else send.disabled = false;
      fail(error.message);
      said.focus({ preventScroll: true });
    }
  });
  if (chosen?.without) without.add(chosen.without);
  if (what[0][0].startsWith('of:')) without.add(what[0][0].slice(3));
  openSheet({ title: 'Share out', body: form, opener: button, closed: () => { ticket += 1; } });
  draw();
}
