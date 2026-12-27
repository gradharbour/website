// Jobs: every role we applied for, and the ones in preparation. One line for each role; the line opens everything about it (customer-job.js).
import { byId, plainText } from '/portal-shared.js';
import { el, have, plural, problem, time, toast, use } from '/customer-kit.js';
import { STAGE, applied, closeRole, jobRow, jobSheet, lastDate, roleInAddress, roleIsOpen, stageOf } from '/customer-job.js';

const list = byId('job-list');
const kinds = [...byId('matches').children];
const tools = byId('job-tools');
const SEARCH_FROM = 6; // a shorter list needs no search
let chosen = null; // Applied or In preparation, once the customer picks one or an address asks for it

const label = (item) => (STAGE[stageOf(item)] || [item.stage])[0];

function paint() {
  const roles = [...have('progress').applications].sort((a, b) => (lastDate(a) < lastDate(b) ? 1 : -1));
  const groups = { applied: roles.filter(applied), preparing: roles.filter((item) => !applied(item)) };
  const kind = chosen || (groups.applied.length || !groups.preparing.length ? 'applied' : 'preparing');
  for (const button of kinds) {
    button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
    button.querySelector('span').textContent = String(groups[button.dataset.kind].length);
  }
  const all = groups[kind];
  const { q, stage } = tools.elements;
  // The steps that are in the list, with their numbers. A step with nothing left in it goes back to all.
  const counts = new Map();
  for (const item of all) counts.set(label(item), (counts.get(label(item)) || 0) + 1);
  const picked = counts.has(stage.value) ? stage.value : '';
  stage.replaceChildren(el('option', { value: '', text: 'All steps' }), ...[...counts].map(([name, count]) => el('option', { value: name, text: name + ' (' + count + ')' })));
  stage.value = picked;
  stage.parentElement.hidden = counts.size < 2;
  tools.hidden = all.length < SEARCH_FROM && !q.value;
  const words = plainText(q.value).trim();
  const rows = all.filter((item) => (!picked || label(item) === picked) && (!words || plainText([item.role, item.company, item.location].join(' ')).includes(words)));
  const focused = document.activeElement?.dataset?.job;
  list.replaceChildren(...(rows.length ? rows.map((item) => jobRow(item)) : [nothing(kind, all.length > 0)]));
  if (focused) [...list.querySelectorAll('[data-job]')].find((row) => row.dataset.job === focused)?.focus({ preventScroll: true });
  drawWrote(have('progress').wroteTo);
  byId('job-count').textContent = words || picked ? plural(rows.length, 'role') + ' of ' + all.length : '';
}

// The employers we wrote to for them, under the list. Without one there is no line.
const wrote = el('details', { class: 'cp-fold', hidden: true });
function drawWrote(rows = []) {
  wrote.hidden = !rows.length;
  if (!wrote.isConnected) list.after(wrote);
  wrote.replaceChildren(el('summary', {}, el('h3', { text: 'We wrote to ' + plural(rows.length, 'employer') + ' for you' })), el('ul', { class: 'cp-lines' }, rows.map((row) => el('li', {}, el('strong', { text: row.company }), row.role ? ' · ' + row.role : '', ' · ', time(row.day)))));
}

function nothing(kind, filtered) {
  const [title, text] = filtered ? ['No role fits', 'Try another word or step.']
    : kind === 'applied' ? ['No applications yet', 'Each one appears here as soon as it is sent.']
      : ['Nothing in preparation right now', 'New roles appear here while we prepare them.'];
  return el('li', { class: 'empty' }, el('strong', { text: title }), ' ', el('span', { text }),
    filtered ? el('button', { type: 'button', class: 'cp-link', text: 'Show all roles', onclick: () => { tools.reset(); paint(); tools.elements.q.focus(); } }) : null);
}

for (const button of kinds) button.addEventListener('click', () => {
  chosen = button.dataset.kind;
  tools.reset();
  paint();
});
tools.addEventListener('input', paint);
tools.addEventListener('submit', (event) => event.preventDefault());

// #matches opens In preparation; #applications?job=<id> opens that role, and an address without a role closes the one that is open.
function follow() {
  if (!have('progress')) return;
  if (location.hash === '#matches' && chosen !== 'preparing') { chosen = 'preparing'; paint(); }
  const id = roleInAddress();
  if (!id) { closeRole(); return; }
  if (roleIsOpen(id)) return; // its row was pressed, which wrote the address
  const item = have('progress').applications.find((role) => role.id === id);
  if (!item) {
    history.replaceState(null, '', '#applications');
    closeRole();
    toast('This role is not in your list any more.', false);
    return;
  }
  chosen = applied(item) ? 'applied' : 'preparing';
  paint();
  jobSheet(item, { opener: [...list.querySelectorAll('[data-job]')].find((row) => row.dataset.job === id) });
}
addEventListener('hashchange', follow);

use('progress', () => { paint(); follow(); }, (error) => list.replaceChildren(el('li', {}, problem('progress', error))));
