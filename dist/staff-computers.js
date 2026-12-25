// Operations > Team > Computers: which computers of the team work, what each does now and what stops it. Everybody adds and changes their
// own; an owner changes all of them and allows a new one of an admin. Presentation only: server/computers.mjs asks for the right again.
import { api } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { copy, el, openCustomer, say } from '/staff-crm-kit.js';
import { inUse, keepFocus, onScreen, shortWhen } from '/staff-desk.js';
import { act, chip, labelled, plural } from '/staff-customer-kit.js';
import { workName } from '/staff-give.js';
import { stepText } from '/staff-control-runs.js';

const COMPUTERS = '/api/staff/computers';
const SYSTEM = { windows: 'Windows', mac: 'Mac' };
const WORKS = [['auto', 'By itself'], ['asked', 'Only when asked'], ['paused', 'Paused']];
const byId = (id) => document.getElementById(id);
const panel = byId('computers'), list = byId('computer-list'), said = byId('computer-feedback'), told = byId('computer-now'), add = byId('computer-add');
const at = (name) => COMPUTERS + '/' + encodeURIComponent(name);
const clock = (value) => (/^\d\d:/.test(shortWhen(value)) ? 'at ' : 'on ') + shortWhen(value);
const who = (row) => (row.mine ? 'Yours' : workName(row.holder));
let answer = null;

// One sentence for what a computer does now. What stops it comes first, then its work.
function stateOf(row) {
  if (row.problem?.stops) return [row.problem.code === 'claude-limit' ? chip('Waits for Claude', 'warn') : chip('Needs you', 'bad'), row.problem.text.replace(/\.?$/, '.') + (row.problem.until ? ' It goes on by itself ' + clock(row.problem.until) + '.' : '')];
  if (row.works === 'paused') return [chip('Paused', 'muted'), 'It takes no work until somebody changes that.'];
  if (row.now && row.on) return [chip('At work', 'info'), ['For ', el('button', { type: 'button', class: 'crm-link', text: row.now.name, onclick: () => openCustomer({ id: row.now.customer }) }), ': ' + stepText(row.now).replace(/^./, (first) => first.toLowerCase()) + '.']];
  if (!row.lastSeenAt) return [chip('Not seen yet', 'muted'), 'It shows here as soon as it looks for the first time.'];
  if (!row.on) return [chip('Off', 'muted'), 'Last seen ' + shortWhen(row.lastSeenAt) + '. It goes on when the computer is on again.'];
  return [chip('On', 'good'), 'It waits for work.' + (row.nextRunAt && Date.parse(row.nextRunAt) > Date.now() ? ' It looks again ' + clock(row.nextRunAt) + '.' : '')];
}

async function change(row, data, done) {
  try {
    await api(at(row.name), { method: 'PATCH', data });
    await read();
    say(said, done);
  } catch (error) {
    await read().catch(() => {});
    say(said, error.message, true);
    said.focus();
  }
}
function rename(row, opener) {
  const name = labelled('Name', 'label', { value: row.label, maxlength: '40', required: true }), wrong = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  const form = el('form', { class: 'cd-form' }, name, el('div', { class: 'cd-actions' }, el('button', { type: 'submit', class: 'button primary compact', text: 'Save' })), wrong);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const save = form.querySelector('[type=submit]'), label = form.elements.label.value.trim();
    save.disabled = true;
    try {
      await api(at(row.name), { method: 'PATCH', data: { label } });
      closeSheet();
      await read();
      say(said, 'The computer is called ' + label + ' now.');
    } catch (error) {
      save.disabled = false;
      say(wrong, error.message, true);
      wrong.focus();
    }
  });
  openSheet({ title: 'Name of the computer', kicker: row.label, body: form, opener });
  form.elements.label.focus();
}
async function remove(row, button) {
  if (!window.confirm('Remove ' + row.label + '? It stops within minutes, and its work goes to the others. To use it again it is added anew.')) return;
  button.disabled = true;
  try {
    await api(at(row.name), { method: 'DELETE' });
    await read();
    say(said, row.label + ' is removed.');
  } catch (error) {
    button.disabled = false;
    say(said, error.message, true);
  }
  said.focus();
}
function computerRow(row) {
  const [word, sentence] = stateOf(row), works = el('select', { 'data-id': 'works:' + row.name, 'aria-label': 'How ' + row.label + ' works' }, WORKS.map(([value, text]) => el('option', { value, text })));
  works.value = row.works;
  works.addEventListener('change', () => { works.disabled = true; change(row, { works: works.value }, row.label + ': ' + WORKS.find(([value]) => value === works.value)[1].toLowerCase() + '.'); });
  const old = answer.newest && row.version && !row.version.includes(answer.newest) ? 'gets the new version by itself' : '';
  return el('li', { class: 's-member', 'data-computer': row.name }, el('h3', {}, row.label, ' ', word),
    el('p', {}, sentence), row.problem && !row.problem.stops ? el('p', { text: 'Last problem: ' + row.problem.text }) : null,
    el('p', { class: 'gh-small', text: [who(row), SYSTEM[row.system], old].filter(Boolean).join(' · ') }),
    row.may ? el('div', { class: 'portal-actions' }, works, act('Rename', ({ currentTarget }) => rename(row, currentTarget), { 'data-id': 'name:' + row.name, 'aria-label': 'Rename ' + row.label }),
      act('Remove', ({ currentTarget }) => remove(row, currentTarget), { 'data-id': 'gone:' + row.name, 'aria-label': 'Remove ' + row.label })) : null);
}
function requestRow(row) {
  const decide = async (allow, button) => {
    for (const other of button.parentNode.children) other.disabled = true;
    try {
      await api(COMPUTERS + '/requests/' + encodeURIComponent(row.id), { method: 'POST', data: { allow } });
      await read();
      say(said, allow ? row.label + ' is allowed. It begins within a minute.' : row.label + ' is refused.');
    } catch (error) {
      await read().catch(() => {});
      say(said, error.message, true);
    }
    said.focus();
  };
  return el('li', { class: 's-member', 'data-request': row.id }, el('h3', {}, row.label, ' ', chip('Waits for an owner', 'warn')),
    el('p', { text: row.mine ? 'An owner has to allow your computer. It begins by itself after that.' : workName(row.holder) + ' wants to add this ' + SYSTEM[row.system] + ' computer. It will read the data of the customers it works for.' }),
    answer.mayAllow ? el('div', { class: 'portal-actions' }, act('Allow', ({ currentTarget }) => decide(true, currentTarget), { 'aria-label': 'Allow ' + row.label }), act('Refuse', ({ currentTarget }) => decide(false, currentTarget), { 'aria-label': 'Refuse ' + row.label })) : null);
}

function paint() {
  const { computers, requests, waiting } = answer, on = computers.filter((row) => row.on && row.works !== 'paused' && !row.problem?.stops).length;
  told.textContent = !computers.length ? 'No computer works yet.' : [on ? plural(on, 'computer') + ' on' : 'No computer is on', waiting ? plural(waiting, 'order') + (waiting === 1 ? ' waits' : ' wait') : 'no order waits'].join(', ') + '.'
    + (!on && waiting ? ' An order waits 24 hours at most.' : '');
  keepFocus(list, () => list.replaceChildren(...requests.map(requestRow), ...computers.map(computerRow)));
  list.hidden = !list.children.length;
}
async function read() {
  answer = await api(COMPUTERS);
  paint();
  return answer;
}

// ---------- Add a computer ----------
// The line is good once and for half an hour. While the window is open it looks every four seconds whether the computer is there.
function addComputer() {
  const wrong = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), place = el('div', { class: 'cp-line' });
  let timer = 0, open = true, asked = 0;
  const known = new Set((answer?.computers || []).map((row) => row.name));
  const stop = () => { clearTimeout(timer); timer = 0; };
  async function look(id, until, now) {
    stop();
    if (!open) return;
    try {
      if (!document.hidden) await read();
      const waits = answer.requests.find((row) => row.id === id), here = answer.computers.find((row) => row.mine && !known.has(row.name));
      if (id !== asked) return;
      if (here) { now.className = 'cd-said'; say(now, here.label + ' is added. You can close this window. Its name can be changed in the list.'); return; }
      if (waits) say(now, waits.label + ' is here. An owner has to allow it, then it begins by itself.');
      else if (Date.now() > Date.parse(until)) { now.className = 'cd-said'; say(now, 'This line is over. Make a new one.', true); return; }
    } catch { /* the next look tells */ }
    if (open && id === asked) timer = setTimeout(() => look(id, until, now), 4000);
  }
  async function make(system, button) {
    stop();
    for (const other of button.parentNode.children) other.disabled = true;
    wrong.textContent = '';
    try {
      const { id, line, expiresAt } = await api(COMPUTERS + '/invites', { method: 'POST', data: { system } });
      asked = id;
      const box = el('textarea', { class: 'cp-code', readonly: true, rows: '4', spellcheck: 'false', 'aria-label': 'Line for ' + SYSTEM[system] }), now = el('p', { class: 'cd-ws-sub', role: 'status', text: 'Waiting for the computer.' });
      box.value = line;
      const copied = el('button', { type: 'button', class: 'button primary compact', text: 'Copy line', onclick: async () => { copied.textContent = await copy(line) ? 'Copied' : 'Select and copy'; setTimeout(() => { copied.textContent = 'Copy line'; }, 1600); } });
      place.replaceChildren(el('ol', { class: 'cp-steps' },
        el('li', { text: system === 'windows' ? 'On that computer, press the Windows key, type PowerShell and open it.' : 'On that Mac, open Terminal. You find it with Cmd and Space.' }),
        el('li', { text: 'Paste this line and press Enter. It is good once, until ' + shortWhen(expiresAt) + '.' }),
        el('li', { text: 'Log in to Claude with your own account when the window asks. That is needed once.' })), box, el('div', { class: 'cd-actions' }, copied), now);
      copied.focus();
      look(id, expiresAt, now);
    } catch (error) {
      say(wrong, error.message, true);
      wrong.focus();
    } finally {
      for (const other of button.parentNode.children) { other.disabled = false; other.setAttribute('aria-pressed', String(other === button && Boolean(place.children.length))); }
    }
  }
  openSheet({ title: 'Add a computer', opener: add, closed: () => { open = false; stop(); }, body: el('div', { class: 'cd-form' },
    el('p', { class: 'cd-ws-sub', text: 'The computer will be yours and works with your Claude account. Each teammate adds their own.' + (answer && !answer.mayAllow ? ' An owner allows it before it begins.' : '') }),
    el('div', { class: 'cd-actions', role: 'group', 'aria-label': 'What kind of computer' }, Object.entries(SYSTEM).map(([system, text]) => act(text, ({ currentTarget }) => make(system, currentTarget), { 'aria-pressed': 'false' }))), wrong, place) });
}

add.addEventListener('click', addComputer);
export async function openComputers(again = false) {
  try {
    await read();
    said.hidden = true;
    if (again) add.focus();
  } catch (error) {
    say(said, 'The computers did not load. ' + error.message, true);
    said.append(' ', act('Try again', () => openComputers(true)));
  }
}
// What a computer does changes by itself: once a minute while somebody looks at it and does nothing with it.
setInterval(() => { if (answer && onScreen(panel) && !inUse(panel)) read().catch(() => {}); }, 60000);
