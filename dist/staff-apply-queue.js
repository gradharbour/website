// Operations > Apply queue: every role the Apply Desk hands to the team, by state. The page only presents and sends the
// person's choice; the server (server/applydesk-autopilot.mjs) checks the role, the take, the customer's permission and every move.
// It shows the customer note field only for "Ask the customer" and never shows the internal note.
import { api } from './portal-shared.js';
import { whenStaffReady, el, chip, say, answerList } from '/staff-crm-kit.js';
import { cvView } from '/staff-cv-view.js';
import { canCloseBlocked, needsHands, asksPosting, readsCode, wantsPack, cloudLive, cloudControls, showLiveView } from '/staff-apply-queue-rules.js';

const STATES = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed'];
const LABELS = { 'ready-to-decide': 'Ready to decide', 'ready-to-apply': 'Ready to apply', 'needs-person': 'Needs a person', 'waiting-customer': 'Waiting on customer', applied: 'Applied', reply: 'Reply', closed: 'Closed' };
const REASONS = { captcha: 'A CAPTCHA', 'sign-in': 'Log-in', account: 'Account', code: 'Log-in code', unreadable: 'Page unreadable' };
// Why the team declined a role (the server's APPLYDESK_DECLINE_REASONS): kept on the match, so the cloud run ranks similar roles lower.
const DECLINE_REASONS = { level: 'Wrong level', field: 'Wrong kind of role', location: 'Wrong place', employer: 'Not this employer',
  pay: 'Pay too low', permission: 'Right-to-work wording', language: 'Needs another language', other: 'Other' };
const CLOUD_STATES = { opening: 'Opening the page', running: 'Filling the form', paused: 'Waiting for a person', manual: 'Apply by hand in the live view', review: 'Ready to submit',
  submitting: 'Submitting', done: 'Submitted', closed: 'Closed', failed: 'Did not finish' };
const BASE = '/api/staff/apply-queue';

const root = document.getElementById('aq-root');
const tab = document.querySelector('#staff-tabs a[href="#apply-queue"]');
let me = { email: '', owner: false };
let items = [];
let counts = {};
let filter = 'needs-person';
let focus = null;
const packs = new Map(); // matchId -> apply pack of a role this person holds
const openPacks = new Set(); // the packs left unfolded, so a repaint does not fold them
const codes = new Map(); // matchId -> a log-in code this person asked for: in memory only, and gone after CODE_MINUTES (the server keeps it no longer)
const CODE_MINUTES = 10;
let whole = new Set(); // states read on their own since the last full read
const clouds = new Map(); // matchId -> { session, liveUrl } read from the server on each load; held in memory only, never written anywhere
let host = null;
let status = null;
let list;
let boardMode = false;
let search = '';

const path = (item, verb) => BASE + '/' + encodeURIComponent(item.matchId) + '/' + verb;
const waited = (hours) => (hours < 1 ? 'under an hour' : hours < 48 ? Math.round(hours) + ' h' : Math.round(hours / 24) + ' days');
function showCount() {
  if (!tab) return;
  // Counts only the items loaded here: the server lists open work first and stops at 500, so past that the red count is a floor.
  const total = items.filter(needsHands).length;
  let badge = tab.querySelector('.s-count');
  if (!badge) tab.append(badge = el('span', { class: 's-count is-red' }));
  badge.classList.add('is-red');
  badge.hidden = !total;
  badge.textContent = total > 99 ? '99+' : String(total);
  tab.setAttribute('aria-label', total ? 'Apply queue, ' + total + ' waiting for a person' : 'Apply queue');
}

const rowOf = (id) => list && [...list.querySelectorAll('.aq-row')].find((row) => row.getAttribute('data-match') === id);

// The code this person read, on its row only. It is never put in the status line, which stays on screen.
function codeLine(item) {
  const found = codes.get(item.matchId);
  if (!found) return null;
  return el('p', { class: 'aq-code', role: 'status' }, 'Log-in code: ', el('strong', { text: found.code }),
    found.from === 'customer dashboard' ? ' (from the customer\'s dashboard)' : ' (from an email sent by ' + found.from + ')');
}
function dropCode(id) {
  codes.delete(id);
  rowOf(id)?.querySelector('.aq-code')?.remove();
}
async function readCode(item, button) {
  button.disabled = true; // a code the customer sent can be read once, so a double click must not lose it
  const found = await act(item, 'code', {}, 'The code is on the role below. It is hidden again in ' + CODE_MINUTES + ' minutes.');
  button.disabled = false;
  if (!found?.code) return;
  dropCode(item.matchId);
  codes.set(item.matchId, found);
  rowOf(item.matchId)?.append(codeLine(item));
  setTimeout(() => { if (codes.get(item.matchId) === found) dropCode(item.matchId); }, CODE_MINUTES * 60000);
}

// Everything needed to fill in the form, folded under the row the person holds. Read-only; the passwords stay in the customer file.
function packPanel(item) {
  const pack = packs.get(item.matchId);
  if (!pack || !wantsPack(item, me.email)) return null;
  const answers = pack.answers || [];
  const missing = pack.answersMissing || [];
  const claims = pack.claims || [];
  const line = (title, text) => el('p', { class: 'cd-ws-sub' }, el('strong', { text: title + ': ' }), text);
  const panel = el('details', { class: 'aq-pack', open: openPacks.has(item.matchId) }, el('summary', { text: 'Apply pack' }),
    answers.length ? answerList(answers.map((answer) => [answer.label, answer.value])) : line('Answers', 'none saved yet.'),
    missing.length ? line('Missing answers', missing.join(', ')) : null,
    claims.length ? line('Never claim these, the customer did not confirm them', claims.join(', ')) : null,
    pack.coverLetter ? labelled('Cover letter', el('textarea', { rows: '10', readonly: true, value: pack.coverLetter })) : line('Cover letter', 'none for this CV.'));
  panel.addEventListener('toggle', () => { if (panel.open) openPacks.add(item.matchId); else openPacks.delete(item.matchId); });
  return panel;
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
  const closeButton = () => el('button', { type: 'button', class: 'button secondary compact', text: 'Close', onclick: async () => {
    if (window.confirm('Close this role? It leaves the queue.')) await move('closed', {}, 'Role closed.')();
  } });
  if (item.blocked) {
    bar.append(el('p', { class: 'cd-ws-sub aq-blocked', text: item.blocked }));
    // Owner cleanup (rules module mirrors QUEUE_MOVES). The server rechecks the move and audits the block.
    if (canCloseBlocked(item, me.owner)) bar.append(closeButton());
    return bar;
  }
  if (item.state === 'ready-to-decide') {
    bar.append(el('button', { type: 'button', class: 'button primary compact', text: 'Approve', onclick: async () => {
      if (await act(item, 'decide', { decision: 'approve' }, 'Role approved.')) await reload();
    } }), el('button', { type: 'button', class: 'button secondary compact', text: 'Decline', onclick: () => {
      const reason = el('select', { name: 'declineReason' }, el('option', { value: '', text: 'Choose a reason' }),
        Object.entries(DECLINE_REASONS).map(([id, text]) => el('option', { value: id, text })));
      openForm(row, 'decline', 'Decline', [labelled('Why decline this role', reason)], 'Decline role', () => (reason.value
        ? async () => { if (await act(item, 'decide', { decision: 'decline', reason: reason.value }, 'Role declined.')) await reload(); }
        : 'Say why you decline this role.'));
    } }));
    return bar;
  }
  if (item.state === 'closed') return null;
  if (!item.takenBy) {
    const seen = el('input', { type: 'checkbox', name: 'open' });
    const ask = asksPosting(item);
    // Only an unchecked posting gets the tick box: DOM append() would print a null as the word "null" (QA: "Download null Take").
    if (ask) bar.append(el('label', { class: 'aq-check' }, seen, 'I saw the posting is still open'));
    bar.append(el('button', { type: 'button', class: 'button primary compact', text: 'Take', onclick: async () => {
      if (ask) {
        if (!seen.checked) { say(status, 'Check the posting is still open first.', true); return; }
        if (!await act(item, 'open', {}, 'Posting recorded as open.')) return;
      }
      // A failed take usually means another person got there first: reload so the row stops offering Take (reload keeps the message).
      await act(item, 'take', {}, 'You took this role for 2 hours.');
      await reload().catch(() => {});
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
  if (readsCode(item, can)) {
    bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Get log-in code', onclick: (event) => readCode(item, event.currentTarget) }));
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
        // The customer can send a code only while somebody holds the role, so the person who asked must keep it.
        () => move('waiting-customer', { askCustomer: true, customerNote: text.value.trim() || undefined }, ['code', 'account'].includes(item.reason)
          ? 'The customer has been asked. Keep this role: Get log-in code shows their code once they send it.' : 'The customer has been asked.'));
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
  if (item.state === 'applied') {
    bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Mark reply', onclick: move('reply', {}, 'Moved to Reply.') }));
  }
  bar.append(closeButton());
  return bar;
}

// Cloud apply: the live session for a role this person may act on. The server gates every call (and answers 409/503 when cloud applying
// is off or no browser is connected); that message shows in the status line. The live-view link goes only into the link's href.
function cloudPanel(item) {
  const mine = item.takenBy === me.email;
  const found = clouds.get(item.matchId);
  const buttons = cloudControls({ item, session: found?.session, holder: mine, owner: me.owner });
  const session = found?.session;
  const live = cloudLive(session);
  if (!buttons.length && !live) return null;
  const panel = el('div', { class: 'aq-cloud portal-actions', 'data-cloud': session?.state || 'none' });
  if (live) {
    panel.append(el('p', { class: 'cd-ws-sub aq-cloud-state', text: 'Cloud session: ' + (CLOUD_STATES[session.state] || session.state) + (session.pauseReason ? ' (' + (REASONS[session.pauseReason] || session.pauseReason) + ')' : '') }));
  }
  if (showLiveView(session, mine || me.owner) && found.liveUrl && /^https:\/\//.test(found.liveUrl)) {
    panel.append(el('a', { class: 'button primary compact', href: found.liveUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open live view' }));
  }
  const run = (verb, done) => async () => { if (await act(item, 'cloud/' + verb, {}, done)) await reload().catch((error) => say(status, error.message, true)); };
  const make = {
    start: () => el('button', { type: 'button', class: 'button primary compact', text: 'Start in the cloud', onclick: run('start', 'Cloud session started.') }),
    continue: () => el('button', { type: 'button', class: 'button primary compact', text: 'Done, continue', onclick: run('continue', 'Continuing in the cloud.') }),
    approve: () => el('button', { type: 'button', class: 'button primary compact', text: 'Approve and submit', onclick: async () => {
      if (window.confirm('You checked the filled page in the live view. Submit this application now?')) await run('approve', 'Approved. The application is being submitted.')();
    } }),
    close: () => el('button', { type: 'button', class: 'button secondary compact', text: 'Close session', onclick: async () => {
      if (window.confirm('Close this cloud session? It is wiped.')) await run('close', 'Cloud session closed.')();
    } }),
  };
  for (const name of buttons) panel.append(make[name]());
  return panel;
}

function rowFor(item) {
  const row = el('li', { class: 'aq-row' + (focus === item.matchId ? ' is-focus' : ''), 'data-match': item.matchId });
  const facts = [item.reason ? 'Reason: ' + (REASONS[item.reason] || item.reason) : null, 'Waiting ' + waited(item.waitedHours),
    item.takenBy ? 'Taken by ' + item.takenBy : null].filter(Boolean).join(' · ');
  // A role the customer applied to on their own (recorded by Apply Desk) says so.
  row.append(el('div', { class: 'aq-head' }, el('strong', { text: item.customer }), chip(LABELS[item.state], item.state === 'needs-person' ? 'warn' : 'muted'),
    item.appliedBy === 'customer' ? chip('Applied by the customer', 'muted') : null),
    el('p', { class: 'aq-role', text: item.role + ' at ' + item.company }), el('p', { class: 'cd-ws-sub', text: facts }));
  if (item.cvId) row.append(cvView('/api/staff/candidates/' + encodeURIComponent(item.candidateId) + '/cv/' + encodeURIComponent(item.cvId), 'Tailored CV.pdf'));
  const actions = rowActions(item, row);
  for (const part of [actions, codeLine(item), packPanel(item), cloudPanel(item)]) if (part) row.append(part);
  return row;
}

// Results by source and by job-site system: read when the person opens the section, never on page load.
const COLUMNS = [['found', 'Found'], ['approved', 'Approved'], ['declined', 'Declined'], ['applied', 'Applied'], ['interviews', 'Interviews'], ['offers', 'Offers']];
function resultsTable(caption, first, groups) {
  return el('table', { class: 'gh-founder-table aq-results-table' }, el('caption', { text: caption }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: first }), COLUMNS.map(([, label]) => el('th', { scope: 'col', text: label })))),
    el('tbody', {}, groups.length ? groups.map((g) => el('tr', {}, el('th', { scope: 'row', text: g.name }), COLUMNS.map(([key]) => el('td', { text: String(g[key] ?? 0) }))))
      : el('tr', {}, el('td', { colspan: String(COLUMNS.length + 1), text: 'No roles yet.' }))));
}
function resultsPanel() {
  const body = el('div', { class: 'aq-results-body' }, el('p', { class: 'cd-ws-sub', text: 'Opening…' }));
  const panel = el('details', { class: 'aq-results' }, el('summary', { text: 'Results by source' }), body);
  panel.addEventListener('toggle', async () => {
    if (!panel.open) return;
    try {
      const data = await api(BASE + '/results');
      const declines = data.declineReasons.length ? data.declineReasons.map((r) => r.label + ' ' + r.count).join(' · ') : 'None yet.';
      body.replaceChildren(el('p', { class: 'cd-ws-sub', text: 'Roles found since ' + data.since + '.' }),
        el('div', { class: 'aq-results-scroll' }, resultsTable('By source', 'Source', data.bySource)),
        el('div', { class: 'aq-results-scroll' }, resultsTable('By job-site system', 'System', data.bySystem)),
        el('p', { class: 'cd-ws-sub', text: 'Why the team declined: ' + declines }));
    } catch (error) {
      body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message }));
    }
  });
  return panel;
}

async function holdPacks() {
  // A pack goes with the role, and is read again when the CV it belongs to was replaced.
  for (const [id, pack] of packs) {
    const item = items.find((entry) => entry.matchId === id);
    if (!item || !wantsPack(item, me.email) || (pack.cv?.id ?? null) !== (item.cvId ?? null)) packs.delete(id);
  }
  for (const id of [...codes.keys()]) {
    const item = items.find((entry) => entry.matchId === id);
    if (!item || !readsCode(item, item.takenBy === me.email || me.owner)) codes.delete(id);
  }
  await Promise.all(items.filter((item) => wantsPack(item, me.email) && !packs.has(item.matchId))
    .map(async (item) => { try { packs.set(item.matchId, (await api(path(item, 'pack'))).pack); } catch { /* the row just has no portal link */ } }));
}

// Reads the cloud session of the roles this person holds, and of the linked role (the phone link) when they may act on it.
async function holdClouds() {
  clouds.clear();
  const open = ['ready-to-apply', 'needs-person'];
  await Promise.all(items.filter((item) => !item.blocked && open.includes(item.state) && (item.takenBy === me.email || (me.owner && item.matchId === focus)))
    .map(async (item) => { try { clouds.set(item.matchId, await api(path(item, 'cloud'))); } catch { /* no session shown; Start still reports why it cannot run */ } }));
}

// The full list stops at 500 roles. A state that counts more than it lists is read on its own, once after each full read.
// Returns true when the roles changed.
async function readState(state) {
  if (whole.has(state) || (counts[state] ?? 0) <= items.filter((item) => item.state === state).length) return false;
  const reading = whole;
  reading.add(state);
  let data;
  try { data = await api(BASE + '?state=' + encodeURIComponent(state)); } catch (error) { reading.delete(state); throw error; }
  if (reading !== whole) return false; // the queue was read again meanwhile
  const found = new Set(data.items.map((item) => item.matchId));
  items = [...items.filter((item) => item.state !== state && !found.has(item.matchId)), ...data.items];
  if (data.items.some((item) => item.takenBy === me.email)) await Promise.all([holdPacks(), holdClouds()]);
  return true;
}
async function readShown() {
  try { return (await Promise.all((boardMode ? STATES : [filter]).map(readState))).includes(true); }
  catch (error) { say(status, error.message, true); return false; }
}
const paintShown = () => { paintRows(); readShown().then((changed) => { if (changed) { paintRows(); showCount(); } }); };

// One role by its id, also when it is past the 500 listed: the states with more roles are read until it is found.
async function findRole(id) {
  const here = () => items.find((item) => item.matchId === id);
  for (const state of STATES) {
    if (here()) break;
    await readState(state).catch(() => false);
  }
  return here() || null;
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
      for (const button of chips.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.getAttribute('data-state') === state));
      paintShown();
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
        paintShown();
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
  whole = new Set();
  await holdPacks();
  await holdClouds();
  const changed = readShown();
  paint();
  if (keep) say(status, keep[0], keep[1]);
  host.querySelector('.is-focus')?.scrollIntoView({ block: 'center' });
  if (await changed) { paintRows(); showCount(); }
}

// Shows one state or one role: the owner's email link (/staff#apply-queue?match=<id>) and the gh:apply-queue event. A role is shown in the
// state it is in now, marked. narrow: also search for its company, so it is not lost in a long list.
async function show({ state, match, narrow = false }) {
  let gone = false;
  if (match) {
    const item = await findRole(match);
    if (item) {
      focus = item.matchId;
      filter = item.state;
      search = narrow ? item.company : '';
    } else gone = true;
  } else focus = null;
  if (!match || gone) {
    if (STATES.includes(state)) filter = state;
    search = '';
  }
  return gone;
}
function paintLinked(gone) {
  paint();
  if (gone) say(status, 'This role is no longer in the Apply queue.', true);
  host.querySelector('.is-focus')?.scrollIntoView({ block: 'center' });
}
const linkedRole = () => new URLSearchParams(location.hash.split('?')[1] || '').get('match');

whenStaffReady((session) => {
  if (!root || !session.can.has('ops')) return;
  me = { email: session.email, owner: session.role === 'owner' };
  host = el('div', { class: 'aq-host' });
  root.replaceChildren(el('h2', { text: 'Apply queue' }), el('p', { text: 'Roles the Apply Desk hands to the team. Take a role to work on it; the take lasts 2 hours.' }),
    el('button', { type: 'button', class: 'button secondary', text: 'Refresh queue', onclick: () => reload().catch((error) => say(status, error.message, true)) }), host, resultsPanel());
  const started = api(BASE).then(async (data) => {
    items = data.items;
    counts = data.counts;
    const gone = linkedRole() ? await show({ match: linkedRole() }) : false;
    await Promise.all([holdPacks(), holdClouds()]);
    paintLinked(gone);
    paintShown();
  }).catch((error) => { host.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message })); });
  window.addEventListener('hashchange', () => {
    // The plain tab address changes nothing here: another part of the page may just have asked for a state or a role.
    if (!location.hash.startsWith('#apply-queue') || !linkedRole()) return;
    const match = linkedRole();
    started.then(async () => {
      if (!list) return;
      paintLinked(await show({ match }));
      await holdClouds();
      paintRows();
    }).catch(() => {});
  });
  // Another part of Operations opens the queue at a state, or at one role: detail { state, match }, match is the role's id.
  window.addEventListener('gh:apply-queue', (event) => {
    const { state, match } = event.detail || {};
    if (!match && !STATES.includes(state)) return;
    started.then(async () => {
      if (!list) return;
      const gone = await show({ state, match: match ? String(match) : null, narrow: true });
      root.scrollIntoView({ block: 'start' });
      paintLinked(gone);
      paintShown();
      if (match) { await holdClouds(); paintRows(); }
    }).catch(() => {});
  });
});
