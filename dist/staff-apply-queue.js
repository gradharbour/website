// Operations > Apply queue: every role the Apply Desk hands to the team, by state. The page only presents and sends the
// person's choice; the server (server/applydesk-autopilot.mjs) checks the role, the take, the customer's permission and every move.
// It shows the customer note field only for "Ask the customer" and never shows the internal note.
import { api } from './portal-shared.js';
import { whenStaffReady, el, chip, say } from '/staff-crm-kit.js';
import { cvView } from '/staff-cv-view.js';
import { canCloseBlocked, needsHands, cloudLive, cloudControls, showLiveView } from '/staff-apply-queue-rules.js';

// The backend sections, in this order and with these words (server APPLYDESK_SECTIONS: a view over the queue states).
const SECTIONS = [['new', 'New in the last hour'], ['scored', 'Scored'], ['closed', 'Closed or duplicate'], ['preparing', 'Being prepared'],
  ['needs-person', 'Needs a person'], ['waiting-customer', 'Waiting on customer'], ['unconfirmed', 'Submitted, not confirmed'], ['sent', 'Sent with proof'],
  ['contacts', 'Hiring contacts']];
const SECTION_LABELS = Object.fromEntries(SECTIONS);
const CONTACTS_LINK = '/staff#hiring-contacts';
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
let sectionCounts = {};
let filter = 'needs-person';
let focus = null;
const packs = new Map(); // matchId -> apply pack of a role this person holds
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
  // Counts only the items loaded here: the server caps the list at 500, so past that the red count is a floor.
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
    const seen = el('input', { type: 'checkbox', name: 'open', checked: item.postingOpen });
    const label = item.postingOpen ? null : el('label', { class: 'aq-check' }, seen, 'I saw the posting is still open');
    bar.append(label, el('button', { type: 'button', class: 'button primary compact', text: 'Take', onclick: async () => {
      if (!item.postingOpen) {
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
  row.append(el('div', { class: 'aq-head' }, el('strong', { text: item.customer }), chip(LABELS[item.state], item.state === 'needs-person' ? 'warn' : 'muted')),
    el('p', { class: 'aq-role', text: item.role + ' at ' + item.company }), el('p', { class: 'cd-ws-sub', text: facts }));
  // The score is for the team only; the customer sees the reason alone.
  if (item.roleScore || item.roleReason) row.append(el('p', { class: 'cd-ws-sub aq-score', text: [item.roleScore ? 'Score ' + item.roleScore + ' of 5' : null, item.roleReason].filter(Boolean).join(' · ') }));
  if (item.cvId) row.append(cvView('/api/staff/candidates/' + encodeURIComponent(item.candidateId) + '/cv/' + encodeURIComponent(item.cvId), 'Tailored CV.pdf'));
  if (item.proof) row.append(proofPanel(item));
  const actions = rowActions(item, row);
  if (actions) row.append(actions);
  const cloud = cloudPanel(item);
  if (cloud) row.append(cloud);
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

// Proof of sending: an applied role is "Submitted, not confirmed" until the employer's side confirmed it and the proof is kept
// (a screenshot of the thank-you page or the status, or the confirmation email). A named person adds it here; it is audited.
const PROOF_LABELS = { sent: 'Sent with proof', unconfirmed: 'Submitted, not confirmed' };
const RECEIPTS = { 'thank-you': 'Thank-you page', email: 'Confirmation email in the job mailbox', 'ats-status': 'Status on the employer\'s system' };
const asBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
  reader.onerror = () => reject(new Error('The screenshot could not be read.'));
  reader.readAsDataURL(file);
});
function proofPanel(item) {
  const body = el('div', { class: 'aq-proof-body' });
  const panel = el('details', { class: 'aq-proof' }, el('summary', {}, 'Proof of sending ', chip(PROOF_LABELS[item.proof], item.proof === 'sent' ? 'good' : 'warn')), body);
  const paintProof = (data) => {
    const facts = data.proof ? [data.proof.receiptLabel, data.proof.receiptText, data.proof.hasScreenshot ? 'Screenshot kept' : 'No screenshot',
      data.proof.changedSince ? 'The CV changed after sending' : null].filter(Boolean).join(' · ') : 'No proof yet.';
    const receipt = el('select', { name: 'receipt', required: true }, Object.entries(RECEIPTS).map(([value, label]) => el('option', { value, text: label })));
    const text = el('input', { type: 'text', name: 'receiptText', maxlength: 300 });
    const file = el('input', { type: 'file', name: 'screenshot', accept: 'image/png,image/jpeg' });
    const result = el('p', { class: 'portal-feedback', role: 'status', 'aria-live': 'polite', hidden: true });
    const form = el('form', { class: 'aq-proof-form' }, el('label', {}, 'What confirmed it', receipt), el('label', {}, 'Confirmation text', text),
      el('label', {}, 'Screenshot', file), el('button', { type: 'submit', class: 'button secondary', text: 'Add proof' }), result);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const shot = file.files[0];
        if (shot && shot.size > 1500000) throw new Error('Use a screenshot under 1.5 MB.');
        const next = await api(path(item, 'proof'), { method: 'POST', data: { receipt: receipt.value, receiptText: text.value.trim() || undefined,
          screenshot: shot ? await asBase64(shot) : undefined } });
        item.proof = next.state;
        paintProof(next);
        say(result, 'Proof added.');
      } catch (error) {
        say(result, error.message, true);
      }
    });
    body.replaceChildren(el('p', { class: 'cd-ws-sub', text: facts }),
      data.proof?.hasScreenshot ? el('a', { href: path(item, 'proof/screenshot'), target: '_blank', rel: 'noopener', text: 'Open the screenshot' }) : '',
      data.entries?.length ? el('p', { class: 'cd-ws-sub', text: data.entries.length + ' form answers kept' }) : '', form);
  };
  panel.addEventListener('toggle', async () => {
    if (!panel.open) return;
    try { paintProof(await api(path(item, 'proof'))); } catch (error) { body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message })); }
  });
  return panel;
}

// Answers to approve: form questions the browser could not answer for a customer. A team member writes the answer (a dropdown:
// one of the form's own options), and the browser reuses it only for the same question, word for word. Software never approves.
function answersPanel() {
  const body = el('div', { class: 'aq-answers-body' }, el('p', { class: 'cd-ws-sub', text: 'Opening…' }));
  const panel = el('details', { class: 'aq-results aq-answers' }, el('summary', { text: 'Answers to approve' }), body);
  const load = async () => {
    const data = await api(BASE + '/answers?state=waiting');
    if (!data.answers.length) { body.replaceChildren(el('p', { class: 'cd-ws-sub', text: 'No questions waiting.' })); return; }
    body.replaceChildren(el('ul', { class: 'aq-list' }, data.answers.map((a) => {
      const choices = a.kind === 'checkbox' ? ['Yes', 'No'] : a.options;
      const control = choices.length
        ? el('select', { name: 'answer', required: true }, el('option', { value: '', text: 'Choose' }), choices.map((o) => el('option', { value: o, text: o })))
        : el('input', { type: 'text', name: 'answer', required: true, maxlength: 500 });
      const result = el('p', { class: 'portal-feedback', role: 'status', 'aria-live': 'polite', hidden: true });
      const send = async (action) => {
        try {
          await api(BASE + '/answers/' + encodeURIComponent(a.id), { method: 'POST', data: { action, answer: control.value, version: a.version } });
          await load();
        } catch (error) { say(result, error.message, true); }
      };
      const form = el('form', {}, el('label', {}, 'Answer', control), el('button', { type: 'submit', class: 'button secondary', text: 'Approve' }),
        el('button', { type: 'button', class: 'button secondary', text: 'Not needed', onclick: () => send('retire') }), result);
      form.addEventListener('submit', (event) => { event.preventDefault(); send('approve'); });
      return el('li', { class: 'aq-row' }, el('strong', { text: a.customer }), el('p', { class: 'aq-role', text: a.question }),
        el('p', { class: 'cd-ws-sub', text: [a.role && a.company ? a.role + ' at ' + a.company : null, 'Kept ' + a.updatedAt.slice(0, 10)].filter(Boolean).join(' · ') }), form);
    })));
  };
  panel.addEventListener('toggle', () => { if (panel.open) load().catch((error) => body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message }))); });
  return panel;
}

// "Can we apply here?": a team member pastes a job link and reads its route (portal, account, job-board, closed). The answer only
// informs the team's decision; nothing is saved.
const ROUTES = { portal: 'Employer form', account: 'Needs an account first', 'job-board': 'Job board: apply by hand', closed: 'Closed' };
function routeCheckPanel() {
  const input = el('input', { type: 'url', name: 'url', required: true, maxlength: 2000, autocomplete: 'off' });
  const result = el('p', { class: 'portal-feedback', role: 'status', 'aria-live': 'polite', hidden: true });
  const button = el('button', { type: 'submit', class: 'button secondary', text: 'Check' });
  const form = el('form', { class: 'aq-route-form' }, el('label', {}, 'Job link', input), button, result);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    say(result, 'Checking…');
    try {
      const data = await api(BASE + '/route-check', { method: 'POST', data: { url: input.value.trim() } });
      say(result, (ROUTES[data.route] || data.route) + '. ' + data.why);
    } catch (error) {
      say(result, error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  return el('details', { class: 'aq-results aq-route' }, el('summary', { text: 'Can we apply here?' }), form);
}

async function holdPacks() {
  await Promise.all(items.filter((item) => item.takenBy === me.email && !item.blocked && !packs.has(item.matchId) && ['ready-to-apply', 'needs-person'].includes(item.state))
    .map(async (item) => { try { packs.set(item.matchId, (await api(path(item, 'pack'))).pack); } catch { /* the row just has no portal link */ } }));
}

// Reads the cloud session of the roles this person holds, and of the linked role (the phone link) when they may act on it.
async function holdClouds() {
  clouds.clear();
  const open = ['ready-to-apply', 'needs-person'];
  await Promise.all(items.filter((item) => !item.blocked && open.includes(item.state) && (item.takenBy === me.email || (me.owner && item.matchId === focus)))
    .map(async (item) => { try { clouds.set(item.matchId, await api(path(item, 'cloud'))); } catch { /* no session shown; Start still reports why it cannot run */ } }));
}

function paintRows() {
  const query = search.trim().toLowerCase();
  const shown = items.filter((item) => [item.customer, item.role, item.company, item.takenBy].some((value) =>
    String(value || '').toLowerCase().includes(query)));
  const empty = (section) => el('li', { class: 'empty', text: 'No matching roles in ' + SECTION_LABELS[section] + '.' });
  if (boardMode) {
    list.replaceChildren(...SECTIONS.map(([section, label]) => {
      const id = 'aq-lane-' + section;
      if (section === 'contacts') {
        return el('section', { class: 'harbour-lane', 'aria-labelledby': id }, el('h3', { id }, label),
          el('p', { class: 'cd-ws-sub' }, el('a', { href: CONTACTS_LINK, text: 'Open the hiring contacts' })));
      }
      const rows = shown.filter((item) => item.section === section);
      return el('section', { class: 'harbour-lane', 'aria-labelledby': id },
        el('h3', { id }, label, chip(String(rows.length), 'muted')),
        el('ul', {}, rows.length ? rows.map(rowFor) : empty(section)));
    }));
  } else {
    const rows = shown.filter((item) => item.section === filter);
    list.replaceChildren(el('ul', { class: 'aq-list' }, rows.length ? rows.map(rowFor) : empty(filter)));
  }
}

function paint() {
  const toolbar = el('div', { class: 'aq-toolbar' });
  const input = el('input', { type: 'search', maxlength: 120, value: search, oninput: (event) => { search = event.target.value; paintRows(); } });
  // Hiring contacts is a link to the contacts page, not a list here.
  const chips = el('div', { class: 'crm-seg aq-chips', role: 'group', 'aria-label': 'Show roles in section' }, SECTIONS.map(([section, label]) => (section === 'contacts'
    ? el('a', { class: 'aq-contacts-link', href: CONTACTS_LINK, text: label })
    : el('button', { type: 'button', 'aria-pressed': String(filter === section), onclick: () => {
      filter = section;
      for (const button of chips.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.getAttribute('data-section') === section));
      paintRows();
    }, 'data-section': section, text: label + ' ' + (sectionCounts[section] ?? 0) }))));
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
  sectionCounts = Object.fromEntries((data.sections || []).map((x) => [x.id, x.count]));
  await holdPacks();
  await holdClouds();
  paint();
  if (keep) say(status, keep[0], keep[1]);
  host.querySelector('.is-focus')?.scrollIntoView({ block: 'center' });
}

// The owner's email links to /staff#apply-queue?match=<id>: open that role's state and mark the role.
function fromLink() {
  focus = new URLSearchParams(location.hash.split('?')[1] || '').get('match');
  const item = items.find((entry) => entry.matchId === focus);
  if (item) { filter = item.section; search = ''; }
}

whenStaffReady((session) => {
  if (!root || !session.can.has('ops')) return;
  me = { email: session.email, owner: session.role === 'owner' };
  host = el('div', { class: 'aq-host' });
  root.replaceChildren(el('h2', { text: 'Apply queue' }), el('p', { text: 'Roles the Apply Desk hands to the team. Take a role to work on it; the take lasts 2 hours.' }),
    el('button', { type: 'button', class: 'button secondary', text: 'Refresh queue', onclick: () => reload().catch((error) => say(status, error.message, true)) }), host, routeCheckPanel(), answersPanel(), resultsPanel());
  api(BASE).then((data) => { items = data.items; sectionCounts = Object.fromEntries((data.sections || []).map((x) => [x.id, x.count])); fromLink(); return Promise.all([holdPacks(), holdClouds()]); }).then(() => { paint(); host.querySelector('.is-focus')?.scrollIntoView({ block: 'center' }); })
    .catch((error) => { host.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message })); });
  window.addEventListener('hashchange', () => { if (location.hash.startsWith('#apply-queue')) { fromLink(); paint(); holdClouds().then(paint).catch(() => {}); } });
});
