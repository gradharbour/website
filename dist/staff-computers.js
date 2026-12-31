// Operations > Team > Computers: which computers of the team work, what each does now and what stops it. Everybody adds and changes their
// own; an owner changes all of them and allows a new one of an admin. Presentation only: server/computers.mjs asks for the right again.
import { api } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { copy, el, openCustomer, say } from '/staff-crm-kit.js';
import { inUse, keepFocus, onScreen, shortWhen } from '/staff-desk.js';
import { act, checkLine, chip, drop, labelled, plural } from '/staff-customer-kit.js';
import { workName } from '/staff-give.js';
import { stepText } from '/staff-control-runs.js';

const COMPUTERS = '/api/staff/computers';
const SYSTEM = { windows: 'Windows', mac: 'Mac' };
const LIMITS = { 'claude-limit': 'Waits for Claude', 'gpt-limit': 'Waits for ChatGPT' }; // these end by themselves
const WORKS = [['auto', 'By itself'], ['asked', 'Only when asked'], ['paused', 'Paused']];
// The steps of adding a computer, in the order of the server (COMPUTER_STEPS, server/computers.mjs).
const STEPS = [['opened', 'The line was started there'], ['python', 'Python'], ['office', 'LibreOffice'], ['claude', 'Claude is installed'], ['program', 'The program of GradHarbour'], ['joined', 'The computer is on the team'],
  ['login', 'Logged in to Claude'], ['test', 'Test with a made-up advert']];
const byId = (id) => document.getElementById(id);
const panel = byId('computers'), list = byId('computer-list'), said = byId('computer-feedback'), told = byId('computer-now'), add = byId('computer-add');
const at = (name) => COMPUTERS + '/' + encodeURIComponent(name);
const clock = (value) => (/^\d\d:/.test(shortWhen(value)) ? 'at ' : 'on ') + shortWhen(value);
const who = (row) => (row.mine ? 'Yours' : workName(row.holder));
let answer = null;

// One sentence for what a computer does now. What stops it comes first, then its work.
function stateOf(row) {
  if (row.problem?.stops) return [LIMITS[row.problem.code] ? chip(LIMITS[row.problem.code], 'warn') : chip('Needs you', 'bad'), row.problem.text.replace(/\.?$/, '.') + (row.problem.until ? ' It goes on by itself ' + clock(row.problem.until) + '.' : '')];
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
  if (row.steps.test || answer.computers.some((one) => one.name === row.name && one.lastSeenAt)) return null;
  const next = STEPS.find(([step]) => !row.steps[step]) || STEPS.at(-1), stuck = row.stuck, stopped = stuck && !stuck.asks;
  return el('li', { class: 's-member', 'data-joining': row.id }, el('h3', {}, 'New ' + SYSTEM[row.system] + ' computer ', stopped ? chip('Stopped', 'bad') : stuck ? chip('Waits for you', 'warn') : chip('Being added', 'info')),
    el('p', { text: stuck?.asks ? stuck.text : stuck ? (STEPS.find(([step]) => step === stuck.step)?.[1] || 'Setting up') + ': ' + stuck.text : 'Now: ' + next[1] + '.' }),
    el('p', { class: 'gh-small', text: who(row) + (stuck ? ' · ' + clock(stuck.at) : '') }));
}
function paint() {
  const { computers, requests, waiting, held } = answer, on = computers.filter((row) => row.on && row.works !== 'paused' && !row.problem?.stops).length;
  told.textContent = !computers.length ? 'No computer works yet.' : [on ? plural(on, 'computer') + ' on' : 'No computer is on', waiting ? plural(waiting, 'order') + (waiting === 1 ? ' waits' : ' wait') : 'no order waits'].join(', ') + '.'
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
// The line is good once and for half an hour. While the window is open it looks every four seconds whether the computer is there.
function addComputer() {
  const wrong = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), place = el('div', { class: 'cp-line' });
  let timer = 0, open = true, asked = 0;
  const stop = () => { clearTimeout(timer); timer = 0; };
  // Each step as the computer tells it, and what has to be done there.
  function drawSteps(steps, id) {
    const row = answer.joining.find((one) => one.id === id), waits = answer.requests.some((one) => one.id === id), here = answer.computers.find((one) => one.name === row?.name);
    const next = row?.stuck ? null : STEPS.find(([step]) => !row?.steps[step])?.[0]; // nothing goes on while it is stopped or waits
    steps.replaceChildren(...STEPS.map(([step, text]) => {
      const at = row?.steps[step], stuck = row?.stuck?.step === step ? row.stuck : null;
      if (stuck) return checkLine(stuck.asks ? 'warn' : 'bad', text, { small: stuck.text });
      if (at && step === 'joined' && waits) return checkLine('warn', text, { small: 'An owner has to allow it. The rest goes on meanwhile.' });
      return checkLine(at ? 'good' : row && step === next ? 'now' : 'wait', text, { side: at ? el('time', { datetime: at, text: shortWhen(at) }) : null });
    }), checkLine(here?.lastSeenAt ? 'good' : row?.steps.test ? 'now' : 'wait', 'First sync with GradHarbour', { side: here?.lastSeenAt ? el('time', { datetime: here.lastSeenAt, text: shortWhen(here.lastSeenAt) }) : null }));
    return { row, waits, here };
  }
  async function look(id, until, now, steps) {
    stop();
    if (!open) return;
    try {
      if (!document.hidden) await read();
      if (id !== asked) return;
      const { row, waits, here } = drawSteps(steps, id), stuck = row?.stuck, tell = (text, bad = false) => { if (now.textContent !== text) say(now, text, bad); };
      if (here?.lastSeenAt && row.steps.test) { now.className = 'cd-said'; tell(here.label + ' is added and works. You can close this window. Its name can be changed in the list.'); return; }
      if (stuck && !stuck.asks) tell('It stopped. Put that right on the computer, then make a new line here and paste it there.', true);
      else if (stuck) tell('The window on that computer waits for you.');
      else if (waits && row?.steps.test) { now.className = 'cd-said'; tell('Everything is ready. An owner has to allow it, then it begins by itself. You can close this window.'); return; }
      else if (here) tell(here.label + ' is added. The last steps go on by themselves.');
      else if (row) tell('It goes on by itself. This takes a few minutes.');
      else if (Date.now() > Date.parse(until)) { now.className = 'cd-said'; tell('This line is over. Make a new one.', true); return; }
    } catch { /* the next look tells */ }
    if (open && id === asked) timer = setTimeout(() => look(id, until, now, steps), 4000);
  }
  async function make(system, button) {
    stop();
    for (const other of button.parentNode.children) other.disabled = true;
    wrong.textContent = '';
    try {
      const { id, line, expiresAt } = await api(COMPUTERS + '/invites', { method: 'POST', data: { system } });
      asked = id;
      const box = el('textarea', { class: 'cp-code', readonly: true, rows: '4', spellcheck: 'false', 'aria-label': 'Line for ' + SYSTEM[system] }), now = el('p', { class: 'cd-ws-sub', role: 'status', text: 'Waiting for the computer.' }), steps = el('ul', { class: 'ck-list', 'aria-label': 'Steps' });
      box.value = line;
      const copied = el('button', { type: 'button', class: 'button primary compact', text: 'Copy line', onclick: async () => { copied.textContent = await copy(line) ? 'Copied' : 'Select and copy'; setTimeout(() => { copied.textContent = 'Copy line'; }, 1600); } });
      place.replaceChildren(el('ol', { class: 'cp-steps' },
        el('li', { text: system === 'windows' ? 'On that computer, press the Windows key, type PowerShell and open it.' : 'On that Mac, open Terminal. You find it with Cmd and Space.' }),
        el('li', { text: 'Paste this line and press Enter. It is good once, until ' + shortWhen(expiresAt) + '.' }),
        el('li', { text: 'What is missing is installed by itself. Log in to Claude with your own account when the window asks. That is needed once.' })), box, el('div', { class: 'cd-actions' }, copied), now, steps);
      copied.focus();
      drawSteps(steps, id);
      look(id, expiresAt, now, steps);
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
