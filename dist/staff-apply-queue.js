// Operations > Apply queue: every role the Apply Desk hands to the team, by state. The page only presents and sends the
// person's choice; the server (server/applydesk-autopilot.mjs) checks the role, the take, the customer's permission and every move.
// It shows the customer note field only for "Ask the customer" and never shows the internal note.
import { api } from './portal-shared.js';
import { whenStaffReady, el, chip, say } from '/staff-crm-kit.js';
import { cvView } from '/staff-cv-view.js';

const STATES = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed'];
const LABELS = { 'ready-to-decide': 'Ready to decide', 'ready-to-apply': 'Ready to apply', 'needs-person': 'Needs a person', 'waiting-customer': 'Waiting on customer', applied: 'Applied', reply: 'Reply', closed: 'Closed' };
const REASONS = { captcha: 'A CAPTCHA', 'sign-in': 'Sign-in', account: 'Account', code: 'Sign-in code', unreadable: 'Page unreadable' };
const BASE = '/api/staff/apply-queue';

const root = document.getElementById('aq-root');
const tab = document.querySelector('#staff-tabs a[href="#apply-queue"]');
let me = { email: '', owner: false };
let items = [];
let counts = {};
let filter = 'needs-person';
let focus = null;
const packs = new Map(); // matchId -> apply pack of a role this person holds
let host = null;
let status = null;
let list;
let boardMode = false;
let search = '';

const path = (item, verb) => BASE + '/' + encodeURIComponent(item.matchId) + '/' + verb;
const waited = (hours) => (hours < 1 ? 'under an hour' : hours < 48 ? Math.round(hours) + ' h' : Math.round(hours / 24) + ' days');
// Work that is waiting for a person and nobody holds yet.
const needsHands = (item) => !item.blocked && !item.takenBy
  && (item.state === 'needs-person' || item.state === 'ready-to-apply' || (item.state === 'ready-to-decide' && item.teamDecides));

function showCount() {
  if (!tab) return;
  const total = items.filter(needsHands).length;
  let badge = tab.querySelector('.s-count');
  if (!badge) tab.append(badge = el('span', { class: 's-count is-red' }));
  badge.classList.add('is-red');
  badge.hidden = !total;
  badge.textContent = total > 99 ? '99+' : String(total);
  tab.setAttribute('aria-label', total ? 'Apply queue, ' + total + ' waiting for a person' : 'Apply queue');
}

async function act(item, verb, data, done) {
  try {
    const saved = await api(path(item, verb), { method: 'POST', data: data ?? {} });
    say(status, done);
    return saved;
  } catch (error) {
    say(status, error.message, true);
    return null;
  }
}

// An inline form opened by its button. fields: the controls; send() returns the move body, or a string that says what is missing.
function openForm(row, name, title, fields, submit, onSend) {
  const old = row.querySelector('form[data-form="' + name + '"]');
  if (old) { old.remove(); return; }
  const form = el('form', { class: 'aq-form', 'data-form': name }, fields, el('button', { type: 'submit', class: 'button primary compact', text: submit }));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const sent = onSend();
    if (typeof sent === 'string') { say(status, sent, true); return; }
    form.querySelector('button').disabled = true;
    await sent();
    form.querySelector('button')?.removeAttribute('disabled');
  });
  row.append(form);
  form.querySelector('select, input, textarea')?.focus();
}

const labelled = (text, control) => el('label', {}, text, control);

function rowActions(item, row) {
  const mine = item.takenBy === me.email;
  const can = mine || me.owner;
  const bar = el('div', { class: 'portal-actions aq-actions' });
  const move = (to, extra, done) => async () => {
    const saved = await act(item, 'move', { to, ...extra }, done);
    if (saved) await reload();
  };
  if (item.blocked) return el('p', { class: 'cd-ws-sub aq-blocked', text: item.blocked });
  if (item.state === 'ready-to-decide') {
    if (!item.teamDecides) return el('p', { class: 'cd-ws-sub', text: 'The customer decides this role.' });
    for (const [label, decision] of [['Approve', 'approve'], ['Decline', 'decline']]) {
      bar.append(el('button', { type: 'button', class: 'button ' + (decision === 'approve' ? 'primary' : 'secondary') + ' compact', text: label, onclick: async () => {
        if (await act(item, 'decide', { decision }, 'Role ' + (decision === 'approve' ? 'approved' : 'declined') + '.')) await reload();
      } }));
    }
    return bar;
  }
  if (item.state === 'closed') return null;
  if (!item.takenBy) {
    const seen = el('input', { type: 'checkbox', name: 'open', checked: item.postingOpen });
    const label = item.postingOpen ? null : el('label', { class: 'aq-check' }, seen, 'I saw the posting is still open');
    bar.append(label, el('button', { type: 'button', class: 'button primary compact', text: 'Take', onclick: async () => {
      if (!item.postingOpen) {
        if (!seen.checked) { say(status, 'Check the posting is still open first.', true); return; }
        if (!await act(item, 'open', {}, 'Posting recorded as open.')) return;
      }
      if (await act(item, 'take', {}, 'You took this role for 2 hours.')) await reload();
    } }));
    if (!me.owner) return bar;
  } else if (mine) {
    bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Release', onclick: async () => {
      if (await act(item, 'release', {}, 'Released.')) { packs.delete(item.matchId); await reload(); }
    } }));
  } else if (!me.owner) {
    return el('p', { class: 'cd-ws-sub', text: item.takenBy + ' is working on this role.' });
  }
  if (!can) return bar;
  const pack = packs.get(item.matchId);
  if (pack?.jobUrl && /^https:\/\//.test(pack.jobUrl) && ['ready-to-apply', 'needs-person'].includes(item.state)) {
    bar.append(el('a', { class: 'button secondary compact', href: pack.jobUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open portal' }));
  }
  const reasonSelect = () => el('select', { name: 'reason' }, el('option', { value: '', text: 'Choose a reason' }), Object.entries(REASONS).map(([id, text]) => el('option', { value: id, text })));
  if (item.state === 'ready-to-apply' || item.state === 'waiting-customer') {
    bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Mark needs a person', onclick: () => {
      const reason = reasonSelect();
      openForm(row, 'needs', 'Mark needs a person', [labelled('Why a person is needed', reason)], 'Save',
        () => (reason.value ? move('needs-person', { reason: reason.value }, 'Marked as needing a person.') : 'Say why a person is needed.'));
    } }));
  }
  if (item.state === 'needs-person') {
    bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Ask the customer', onclick: () => {
      const text = el('textarea', { name: 'customerNote', rows: '3', maxlength: '500' });
      openForm(row, 'ask', 'Ask the customer', [labelled('Message for the customer (never type a password or a code)', text)], 'Send to the customer',
        () => move('waiting-customer', { askCustomer: true, customerNote: text.value.trim() || undefined }, 'The customer has been asked.'));
    } }));
  }
  if (item.state === 'ready-to-apply' || item.state === 'needs-person') {
    bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Mark applied', onclick: () => {
      const number = el('input', { type: 'text', name: 'confirmation', maxlength: '80', autocomplete: 'off' });
      const screen = el('input', { type: 'checkbox', name: 'screenSeen' });
      openForm(row, 'applied', 'Mark applied', [labelled('Confirmation number', number), el('label', { class: 'aq-check' }, screen, 'I saw the confirmation screen')], 'Record application',
        () => (number.value.trim() || screen.checked
          ? move('applied', number.value.trim() ? { confirmation: number.value.trim() } : { screenSeen: true }, 'Application recorded.')
          : 'Add the confirmation number or tick that you saw the confirmation screen.'));
    } }));
  }
  bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Close', onclick: async () => {
    if (window.confirm('Close this role? It leaves the queue.')) await move('closed', {}, 'Role closed.')();
  } }));
  return bar;
}

function rowFor(item) {
  const row = el('li', { class: 'aq-row' + (focus === item.matchId ? ' is-focus' : ''), 'data-match': item.matchId });
  const facts = [item.reason ? 'Reason: ' + (REASONS[item.reason] || item.reason) : null, 'Waiting ' + waited(item.waitedHours),
    item.takenBy ? 'Taken by ' + item.takenBy : null].filter(Boolean).join(' · ');
  row.append(el('div', { class: 'aq-head' }, el('strong', { text: item.customer }), chip(LABELS[item.state], item.state === 'needs-person' ? 'warn' : 'muted')),
    el('p', { class: 'aq-role', text: item.role + ' at ' + item.company }), el('p', { class: 'cd-ws-sub', text: facts }));
  if (item.cvId) row.append(cvView('/api/staff/candidates/' + encodeURIComponent(item.candidateId) + '/cv/' + encodeURIComponent(item.cvId), 'Tailored CV.pdf'));
  const actions = rowActions(item, row);
  if (actions) row.append(actions);
  return row;
}

async function holdPacks() {
  await Promise.all(items.filter((item) => item.takenBy === me.email && !item.blocked && !packs.has(item.matchId) && ['ready-to-apply', 'needs-person'].includes(item.state))
    .map(async (item) => { try { packs.set(item.matchId, (await api(path(item, 'pack'))).pack); } catch { /* the row just has no portal link */ } }));
}

function paintRows() {
  const query = search.trim().toLowerCase();
  const shown = items.filter((item) => [item.customer, item.role, item.company, item.takenBy].some((value) =>
    String(value || '').toLowerCase().includes(query)));
  const empty = (state) => el('li', { class: 'empty', text: 'No matching roles in ' + LABELS[state] + '.' });
  if (boardMode) {
    list.replaceChildren(...STATES.map((state) => {
      const rows = shown.filter((item) => item.state === state);
      const id = 'aq-lane-' + state;
      return el('section', { class: 'harbour-lane', 'aria-labelledby': id },
        el('h3', { id }, LABELS[state], chip(String(rows.length), 'muted')),
        el('ul', {}, rows.length ? rows.map(rowFor) : empty(state)));
    }));
  } else {
    const rows = shown.filter((item) => item.state === filter);
    list.replaceChildren(el('ul', { class: 'aq-list' }, rows.length ? rows.map(rowFor) : empty(filter)));
  }
}

function paint() {
  const toolbar = el('div', { class: 'aq-toolbar' });
  const input = el('input', { type: 'search', maxlength: 120, value: search, oninput: (event) => { search = event.target.value; paintRows(); } });
  const chips = el('div', { class: 'crm-seg aq-chips', role: 'group', 'aria-label': 'Show roles in state' }, STATES.map((state) =>
    el('button', { type: 'button', 'aria-pressed': String(filter === state), onclick: () => {
      filter = state;
      for (const button of chips.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.state === state));
      paintRows();
    }, 'data-state': state, text: LABELS[state] + ' ' + (counts[state] ?? 0) })));
  chips.hidden = boardMode;
  list = el('div', { class: boardMode ? 'harbour-board aq-board' : 'aq-list-wrap',
    role: 'region', 'aria-label': 'Apply queue roles', tabindex: boardMode ? '0' : null });
  const toggle = el('div', { class: 'crm-seg harbour-board-toggle', role: 'group', 'aria-label': 'Apply queue layout' },
    ['List', 'Board'].map((label) => el('button', { type: 'button', text: label,
      'aria-pressed': String(boardMode === (label === 'Board')), onclick: (event) => {
        boardMode = label === 'Board';
        for (const button of toggle.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button === event.currentTarget));
        chips.hidden = boardMode;
        list.className = boardMode ? 'harbour-board aq-board' : 'aq-list-wrap';
        if (boardMode) list.tabIndex = 0;
        else list.removeAttribute('tabindex');
        paintRows();
      } })));
  status = el('p', { class: 'portal-feedback aq-status', role: 'status', 'aria-live': 'polite', hidden: true });
  toolbar.append(toggle, el('label', {}, 'Search the apply queue', input));
  host.replaceChildren(toolbar, chips, status, list);
  paintRows();
  showCount();
}

async function reload() {
  const keep = status && !status.hidden ? [status.textContent, status.hasAttribute('data-error')] : null;
  const data = await api(BASE);
  items = data.items;
  counts = data.counts;
  await holdPacks();
  paint();
  if (keep) say(status, keep[0], keep[1]);
  host.querySelector('.is-focus')?.scrollIntoView({ block: 'center' });
}

// The owner's email links to /staff#apply-queue?match=<id>: open that role's state and mark the role.
function fromLink() {
  focus = new URLSearchParams(location.hash.split('?')[1] || '').get('match');
  const item = items.find((entry) => entry.matchId === focus);
  if (item) { filter = item.state; search = ''; }
}

whenStaffReady((session) => {
  if (!root || !session.can.has('ops')) return;
  me = { email: session.email, owner: session.role === 'owner' };
  host = el('div', { class: 'aq-host' });
  root.replaceChildren(el('h2', { text: 'Apply queue' }), el('p', { text: 'Roles the Apply Desk hands to the team. Take a role to work on it; the take lasts 2 hours.' }),
    el('button', { type: 'button', class: 'button secondary', text: 'Refresh queue', onclick: () => reload().catch((error) => say(status, error.message, true)) }), host);
  api(BASE).then((data) => { items = data.items; counts = data.counts; fromLink(); return holdPacks(); }).then(() => { paint(); host.querySelector('.is-focus')?.scrollIntoView({ block: 'center' }); })
    .catch((error) => { host.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message })); });
  window.addEventListener('hashchange', () => { if (location.hash.startsWith('#apply-queue')) { fromLink(); paint(); } });
});
