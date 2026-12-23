// Jobs: every role we applied for, and the ones in preparation. One line for each role; the line opens everything about it (customer-job.js).
import { byId } from '/portal-shared.js';
import { el, have, plural, problem, use } from '/customer-kit.js';
import { STAGE, applied, jobRow, jobSheet, lastDate, stageOf } from '/customer-job.js';

const list = byId('job-list');
const kinds = [...byId('matches').children];
const tools = byId('job-tools');
const SEARCH_FROM = 6; // a shorter list needs no search
let chosen = null; // Applied or In preparation, once the customer picks one or an address asks for it
let opened = ''; // the role that the address asked for, so a refresh does not open it again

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
  const words = q.value.trim().toLowerCase();
  const rows = all.filter((item) => (!picked || label(item) === picked) && (!words || [item.role, item.company, item.location].join(' ').toLowerCase().includes(words)));
  const focused = document.activeElement?.dataset?.job;
  list.replaceChildren(...(rows.length ? rows.map((item) => jobRow(item)) : [nothing(kind, all.length > 0)]));
  if (focused) [...list.querySelectorAll('[data-job]')].find((row) => row.dataset.job === focused)?.focus({ preventScroll: true });
  byId('job-count').textContent = words || picked ? plural(rows.length, 'role') + ' of ' + all.length : '';
}

function nothing(kind, filtered) {
  const [title, text] = filtered ? ['No role fits', 'Try another word or step.']
    : kind === 'applied' ? ['No applications yet', 'Each one appears here as soon as we apply for you.']
      : ['Nothing in preparation right now', 'New roles appear here while we prepare them.'];
  return el('li', { class: 'empty' }, el('strong', { text: title }), ' ', el('span', { text }));
}

for (const button of kinds) button.addEventListener('click', () => {
  chosen = button.dataset.kind;
  tools.reset();
  paint();
});
tools.addEventListener('input', paint);
tools.addEventListener('submit', (event) => event.preventDefault());

// #matches opens In preparation; #applications?job=<id> opens that role.
function follow() {
  const [name, query] = location.hash.slice(1).split('?');
  if (!have('progress') || !['matches', 'applications'].includes(name)) { opened = ''; return; }
  if (name === 'matches' && chosen !== 'preparing') { chosen = 'preparing'; paint(); }
  const id = new URLSearchParams(query).get('job') || '';
  if (!id || id === opened) return;
  opened = id;
  const item = have('progress').applications.find((role) => role.id === id);
  if (!item) return;
  chosen = applied(item) ? 'applied' : 'preparing';
  paint();
  jobSheet(item, { opener: [...list.querySelectorAll('[data-job]')].find((row) => row.dataset.job === id) });
}
addEventListener('hashchange', follow);

use('progress', () => { paint(); follow(); }, (error) => list.replaceChildren(el('li', {}, problem('progress', error))));
