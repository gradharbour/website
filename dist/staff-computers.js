// Operations > Team > Computers: which computers of the team work, what each does now and what stops it. Everybody adds and changes their
// own; an owner changes all of them and allows a new one of an admin. Presentation only: server/computers.mjs asks for the right again.
import { api } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { copy, el, openCustomer, say } from '/staff-crm-kit.js';
import { inUse, keepFocus, onScreen, shortWhen } from '/staff-desk.js';
import { act, checkLine, chip, drop, labelled, plural } from '/staff-customer-kit.js';
import { workName } from '/staff-give.js';
import { stepText } from '/staff-control-runs.js';
import { follow, HOW, joins, progress, SYSTEM } from '/staff-add-computer.js';

const COMPUTERS = '/api/staff/computers';
const LIMITS = { 'claude-limit': 'Waits for Claude', 'gpt-limit': 'Waits for ChatGPT' }; // these end by themselves
const WORKS = [['auto', 'By itself'], ['asked', 'Only when asked'], ['paused', 'Paused']];
const byId = (id) => document.getElementById(id);
const panel = byId('computers'), list = byId('computer-list'), said = byId('computer-feedback'), told = byId('computer-now'), add = byId('computer-add');
const at = (name) => COMPUTERS + '/' + encodeURIComponent(name);
const clock = (value) => (/^\d\d:/.test(shortWhen(value)) ? 'at ' : 'on ') + shortWhen(value);
const who = (row) => (row.mine ? 'Yours' : workName(row.holder));
let answer = null;

// One sentence for what a computer does now. What stops it comes first, then its work.
function stateOf(row) {
  // On a new computer what is missing is on its way (applyjet/gradharbour/needs.py): nobody has to do anything.
  const comes = /-missing$/.test(row.problem?.code) && answer.joining.some((one) => one.name === row.name && !one.steps.test && !one.stuck);
  if (row.problem?.stops) return [LIMITS[row.problem.code] ? chip(LIMITS[row.problem.code], 'warn') : comes ? chip('Being added', 'info') : chip('Needs you', 'bad'), row.problem.text.replace(/\.?$/, '.') + (row.problem.until ? ' It goes on by itself ' + clock(row.problem.until) + '.' : '')];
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
  const lost = row.problem?.stops ? !LIMITS[row.problem.code] : !row.on && row.works !== 'paused';
  const old = answer.newest && row.version && !row.version.includes(answer.newest) ? 'gets the new version by itself' : '';
  // What is rarely needed stands behind the three dots; they have the keyboard again after it.
  const more = drop('…', () => [act('Rename', () => rename(row, dots), { 'aria-label': 'Rename ' + row.label }), lost ? mailButton({ name: row.name }, row.mine, row.name) : null, act('Remove', () => remove(row, dots), { 'aria-label': 'Remove ' + row.label })], { name: 'More for ' + row.label, quiet: true }), dots = more.children[0];
  dots.dataset.id = 'more:' + row.name;
  return el('li', { class: 's-member', 'data-computer': row.name }, el('h3', {}, row.label, ' ', word),
    el('p', {}, sentence), row.problem && !row.problem.stops ? el('p', { text: 'Last problem: ' + row.problem.text }) : null,
    el('p', { class: 'gh-small', text: [who(row), SYSTEM[row.system], old, lost && mailed(row)].filter(Boolean).join(' · ') }),
    row.may ? el('div', { class: 'portal-actions' }, works, more) : null);
}
// The email with the steps, to the person of a computer that is lost or needs them, or to somebody who has none yet.
const mailButton = (data, mine, key) => act(mine ? 'Email me the steps' : 'Email the steps', async ({ currentTarget }) => {
  currentTarget.disabled = true;
  try {
    await api(COMPUTERS + '/email', { method: 'POST', data });
    await read();
    say(said, mine ? 'The steps are in your mailbox.' : 'The steps are emailed.');
  } catch (error) {
    currentTarget.disabled = false;
    say(said, error.message, true);
  }
  said.focus();
}, { 'data-id': 'mail:' + key });
const mailed = (row) => (row.mailedAt ? 'emailed ' + clock(row.mailedAt) : '');
const withoutRow = (row) => el('li', { class: 's-member', 'data-without': row.email }, el('h3', {}, row.mine ? 'Your computer' : workName(row.email), ' ', chip('Not connected yet', 'muted')),
  el('p', { class: 'gh-small', text: ['The email says how to connect one', mailed(row)].filter(Boolean).join(' · ') }), el('div', { class: 'portal-actions' }, mailButton({ email: row.email }, row.mine, row.email)));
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

// A computer that somebody began to add and that does not work yet, so that a stop is seen without the window. The one on the list tells it itself.
function joiningRow(row) {
  const now = joins(row, answer.computers);
  return now && el('li', { class: 's-member', 'data-joining': row.id }, el('h3', {}, 'New ' + SYSTEM[row.system] + ' computer ', chip(now.word, now.tone)), el('p', { text: now.text }),
    el('p', { class: 'gh-small', text: who(row) + (row.stuck ? ' · ' + clock(row.stuck.at) : '') }));
}
function paint() {
  const { computers, requests, waiting, held } = answer, ready = computers.filter((row) => row.on && row.works !== 'paused'), on = ready.filter((row) => !row.problem?.stops).length, stuck = ready.length - on;
  told.textContent = !computers.length ? 'No computer works yet.' : [on ? plural(on, 'computer') + ' on' : stuck ? plural(stuck, 'computer') + (stuck === 1 ? ' is on and can’t write CVs now' : ' are on and can’t write CVs now') : 'No computer is on', waiting ? plural(waiting, 'order') + (waiting === 1 ? ' waits' : ' wait') : 'no order waits'].join(', ') + '.'
    + (held ? ' ' + plural(held, 'order') + (held === 1 ? ' is' : ' are') + ' for a paused customer.' : '') + (!on && waiting ? ' An order waits 24 hours at most.' : '');
  keepFocus(list, () => list.replaceChildren(...requests.map(requestRow), ...answer.joining.map(joiningRow).filter(Boolean), ...computers.map(computerRow), ...answer.without.map(withoutRow)));
  list.hidden = !list.children.length;
}
async function read() {
  answer = await api(COMPUTERS);
  paint();
  return answer;
}

// ---------- Add a computer ----------
// The line is good once and for half an hour. While the window is open every step of that computer is seen here (staff-add-computer.js).
function addComputer() {
  const wrong = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), place = el('div', { class: 'cp-line' });
  let stop = () => {}, open = true;
  async function make(system, button) {
    stop();
    for (const other of button.parentNode.children) other.disabled = true;
    wrong.textContent = '';
    try {
      const { id, line, expiresAt } = await api(COMPUTERS + '/invites', { method: 'POST', data: { system } });
      if (!open) return;
      const box = el('textarea', { class: 'cp-code', readonly: true, rows: '4', spellcheck: 'false', 'aria-label': 'Line for ' + SYSTEM[system] }), now = el('p', { class: 'cd-ws-sub', role: 'status', text: 'Waiting for the computer.' }), steps = el('ul', { class: 'ck-list', 'aria-label': 'Steps' });
      box.value = line;
      const copied = el('button', { type: 'button', class: 'button primary compact', text: 'Copy line', onclick: async () => { copied.textContent = await copy(line) ? 'Copied' : 'Select and copy'; setTimeout(() => { copied.textContent = 'Copy line'; }, 1600); } });
      place.replaceChildren(el('ol', { class: 'cp-steps' }, HOW(system, shortWhen(expiresAt)).map((text) => el('li', { text }))), box, el('div', { class: 'cd-actions' }, copied), now, steps);
      copied.focus();
      const seen = (state) => {
        steps.replaceChildren(...state.steps.map(({ text, tone, small, at }) => checkLine(tone, text, { small, side: at ? el('time', { datetime: at, text: shortWhen(at) }) : null })));
        if (now.textContent !== state.text) say(now, state.text, state.bad);
        if (state.done) now.className = 'cd-said';
      };
      seen(progress(answer, id, expiresAt));
      stop = follow(read, id, expiresAt, seen);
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
