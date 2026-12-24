// Operations > Apply queue: every role the Apply Desk hands to the team, by state. The page only presents and sends the
// person's choice; the server (server/applydesk-autopilot.mjs) checks the role, the take, whether the customer's applications are on, and every move.
// The note on a role is for the team: it stands on the row and never reaches the customer. The message for the customer has its own box,
// under "Ask the customer".
import { api, dateLabel } from './portal-shared.js';
import { whenStaffReady, whenViewOpens, firstLoad, openCustomer, customerDashboard, el, chip, say, copy, answerList } from '/staff-crm-kit.js';
import { cvView } from '/staff-cv-view.js';
import { canCloseBlocked, recordsBlocked, needsHands, asksPosting, readsCode, asksCustomer, answerText, wantsPack, cloudLive, cloudControls, showLiveView } from '/staff-apply-queue-rules.js';

const STATES = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed'];
const LABELS = { 'ready-to-decide': 'Ready to decide', 'ready-to-apply': 'Ready to apply', 'needs-person': 'Needs a person', 'waiting-customer': 'Waiting on customer', applied: 'Applied', reply: 'Reply', closed: 'Closed' };
const DONE = ['applied', 'reply', 'closed']; // nobody waits for these
const REASONS = { captcha: 'A CAPTCHA', 'sign-in': 'Log-in', account: 'New account', code: 'Log-in code', unreadable: 'Page unreadable' };
// Why the team declined a role (the server's APPLYDESK_DECLINE_REASONS): kept on the match, so the cloud run ranks similar roles lower.
const DECLINE_REASONS = { level: 'Wrong level', field: 'Wrong kind of role', location: 'Wrong place', employer: 'Not this employer',
  pay: 'Pay too low', permission: 'Right-to-work wording', language: 'Needs another language', other: 'Other' };
const JOB_GONE = 'gone'; // on the same list for the person, but it is the employer's doing and no decision of ours (jobGone)
const CLOUD_STATES = { opening: 'Opening the page', running: 'Filling the form', paused: 'Waiting for a person', manual: 'Apply by hand in the live view', review: 'Ready to submit',
  submitting: 'Submitting', done: 'Submitted', closed: 'Closed', failed: 'Did not finish' };
const BASE = '/api/staff/apply-queue';

const root = document.getElementById('aq-root');
const tab = document.querySelector('#staff-tabs a[href="#apply-queue"]');
let me = { email: '', owner: false, dashboards: false };
let items = [];
let counts = {};
let filter = 'needs-person';
let focus = null;
const packs = new Map(); // matchId -> apply pack of a role this person holds
const openPacks = new Set(); // the packs left unfolded, so a repaint does not fold them
const codes = new Map(); // matchId -> a log-in code this person asked for: in memory only, and gone after CODE_MINUTES (the server keeps none)
const CODE_MINUTES = 10;
const left = new Map(); // matchId -> what this person left open on the role: its forms with the words typed in them, its "More"
const cvs = new Map(); // cvId -> its viewer, so an open preview stays open
const busy = new Set(); // roles with a request under way: a double click sends once
let whole = new Set(); // states read on their own since the last full read
const clouds = new Map(); // matchId -> { session, liveUrl } read from the server on each load; held in memory only, never written anywhere
const SHOWN = 10; // rows of a state before "Show all"
const SHOWN_IN_LANE = 4; // and of a lane on the board
const LISTED = 500; // the most roles of one state the server lists (applydeskQueueList)
const unfolded = new Set(); // the states that show every role
const STALE = 2 * 60000; // opened again after this long, the queue is read again
let readAt = 0;
let reading = 0;
let parts = null; // the parts of the page that stay while the roles change: search, layout, chips, status, list
let boardMode = false;
let search = '';

const path = (item, verb) => BASE + '/' + encodeURIComponent(item.matchId) + '/' + verb;
const waited = (hours) => (hours < 1 ? 'under an hour' : hours < 48 ? Math.round(hours) + ' h' : Math.round(hours / 24) + ' days');
const isLink = (url) => /^https:\/\//.test(url || '');
const datesInWords = (text) => String(text).replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => dateLabel(day) || day); // 1 Dec 2026, not 2026-12-01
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

// The message line stays in sight while the list scrolls. Good news goes by itself; an error stays until the next action.
let fading = 0;
function tell(text, error = false) {
  clearTimeout(fading);
  if (!parts) return;
  say(parts.status, text, error);
  if (text && !error) fading = setTimeout(() => say(parts.status, ''), 12000);
}

const rowOf = (id) => parts && [...parts.list.querySelectorAll('.aq-row')].find((row) => row.getAttribute('data-match') === id);

// The code this person read, on its row only. It is never put in the status line, which stays on screen.
function codeLine(item) {
  const found = codes.get(item.matchId);
  if (!found) return null;
  return el('p', { class: 'aq-code', role: 'status' }, 'Log-in code: ', el('strong', { text: found.code }), ' (from an email sent by ' + found.from + ')');
}
function dropCode(id) {
  codes.delete(id);
  rowOf(id)?.querySelector('.aq-code')?.remove();
}
async function readCode(item) {
  const found = await act(item, 'code', {}, 'The code is on the role below. It is hidden again in ' + CODE_MINUTES + ' minutes.', 'never');
  if (!found?.code) return;
  codes.set(item.matchId, found);
  paintRows();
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
  const panel = el('details', { class: 's-fold aq-pack', open: openPacks.has(item.matchId) }, el('summary', { text: 'Apply pack' }),
    answers.length ? answerList(answers.map((answer) => [answer.label, datesInWords(answerText(answer))])) : line('Answers', 'none saved yet.'),
    missing.length ? line('Missing answers', missing.join(', ')) : null,
    claims.length ? line('Never claim these, the customer did not confirm them', claims.join(', ')) : null,
    pack.coverLetter ? labelled('Cover letter', el('textarea', { rows: '10', readonly: true, value: pack.coverLetter })) : line('Cover letter', 'none for this CV.'),
    pack.coverLetter ? el('button', { type: 'button', class: 'button secondary compact', text: 'Copy the letter', onclick: async () => {
      if (await copy(pack.coverLetter)) tell('Cover letter copied.');
      else tell('This browser does not let the page copy. Select the letter and copy it.', true);
    } }) : null);
  panel.addEventListener('toggle', () => { if (panel.open) openPacks.add(item.matchId); else openPacks.delete(item.matchId); });
  return panel;
}

// Sends one choice, then reads the queue again. The role stays busy until its new row is drawn: a second press while the list was still on
// its way sent the choice once more, and the refusal it got took the place of the good message (QA 23 Dec 2026).
// again: 'saved', 'always' (also after a refusal) or 'never' (the caller goes on).
// Returns the server's answer, null when it refused, undefined when an earlier choice is still being saved.
async function act(item, verb, data, done, again = 'saved') {
  if (busy.has(item.matchId)) return undefined;
  busy.add(item.matchId);
  rowOf(item.matchId)?.setAttribute('aria-busy', 'true');
  let saved = null;
  let fresh = false;
  try {
    saved = await api(path(item, verb), { method: 'POST', data: data ?? {} });
    tell(done);
  } catch (error) {
    tell(error.message, true);
  }
  try {
    if (again === 'always' || (saved && again === 'saved')) fresh = await readQueue();
  } catch {
    if (saved) tell(done + ' The list could not be read again. Press Refresh queue.', true);
  }
  busy.delete(item.matchId);
  rowOf(item.matchId)?.removeAttribute('aria-busy');
  if (fresh) {
    paint();
    await readDetails();
  }
  return saved;
}

// ---------- Forms on a row ----------
// One form at a time is open on a role. Pressed again, its button folds it and what was typed stays; so it does when the list is
// drawn again. Once the role moves on, or changes hands, nothing is left open on it.
function leftOn(item) {
  const stage = [item.state, item.takenBy, item.blocked].join('|');
  if (left.get(item.matchId)?.stage !== stage) left.set(item.matchId, { stage, form: null, forms: new Map(), more: false });
  return left.get(item.matchId);
}
const buttonNamed = (row, title) => [...(row?.querySelectorAll('button') || [])].find((one) => one.textContent === title);
// title: the button that opens it. fields: the controls. send() returns what to do, or a string that says what is missing.
function openForm(item, title, fields, submit, onSend) {
  const kept = leftOn(item);
  kept.form = kept.form === title ? null : title;
  if (kept.form && !kept.forms.has(title)) {
    const form = el('form', { class: 'aq-form' }, fields(), el('button', { type: 'submit', class: 'button primary compact', text: submit }));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const sent = onSend(form);
      if (typeof sent === 'string') tell(sent, true);
      else await sent();
    });
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      kept.form = null;
      paintRows();
      const row = rowOf(item.matchId);
      const opener = buttonNamed(row, title);
      (opener?.closest('.aq-more[hidden]') ? buttonNamed(row, 'More') : opener)?.focus();
    });
    kept.forms.set(title, form);
  }
  paintRows();
  if (kept.form) kept.forms.get(title).querySelector('select, input, textarea, button')?.focus();
}

const labelled = (text, control) => el('label', {}, text, control);

// ---------- What a person may do with a role ----------
const choice = (text, run, { main = false, primary = false } = {}) =>
  ({ main, node: el('button', { type: 'button', class: 'button ' + (primary ? 'primary' : 'secondary') + ' compact', text, onclick: run }) });
const outside = (text, href, primary = false) =>
  el('a', { class: 'button ' + (primary ? 'primary' : 'secondary') + ' compact', href, target: '_blank', rel: 'noopener noreferrer', text });

// A refused take usually means another person got there first: the queue is read again then too, so the row stops offering Take.
const take = (item) => act(item, 'take', {}, 'You took this role for 2 hours.', 'always');
// The job is gone: the role closes as the employer's doing. The customer does not read that the team said no, and no similar role is ranked
// lower for it.
const jobGone = (item) => act(item, 'gone', {}, 'Closed. The employer closed this job.');
const askJobGone = (item) => async () => { if (window.confirm('Close this role because the job is closed? It leaves the queue.')) await jobGone(item); };
// Nothing is sent to an employer for a job that is gone, so a role nobody checked in the last 24 hours asks this first.
const takeForm = (item) => openForm(item, 'Take', () => [el('p', { text: 'Look at the posting first. Is it still open?' }),
  isLink(item.jobUrl) ? outside('Open the posting', item.jobUrl)
    : el('button', { type: 'button', class: 'button secondary compact', text: 'Show the job', onclick: () => showJob(item) }),
  el('button', { type: 'button', class: 'button secondary compact', text: 'No, the job is closed', onclick: askJobGone(item) })], 'Yes, it is open. Take the role', () => async () => {
  if (await act(item, 'open', {}, 'Posting recorded as open.', 'never')) await take(item);
});

// In the order of the work. main: the next steps of the person who holds the role; the rest waits under "More" (see actionParts).
function choicesFor(item) {
  const mine = item.takenBy === me.email;
  const move = (to, extra, done) => () => act(item, 'move', { to, ...extra }, done);
  const close = () => choice('Close', async () => {
    if (window.confirm('Close this role? It leaves the queue.')) await move('closed', {}, 'Role closed.')();
  });
  // A confirmation number or the confirmation screen: the server records no application without a proof.
  const markApplied = (extra) => choice('Mark applied', () => openForm(item, 'Mark applied', () => [item.blocked ? el('p', { text: 'Only for an application that was already sent.' }) : null,
    labelled('Confirmation number', el('input', { type: 'text', name: 'confirmation', maxlength: '80', autocomplete: 'off' })),
    el('label', { class: 'aq-check' }, el('input', { type: 'checkbox', name: 'screenSeen' }), 'I saw the confirmation screen')], 'Record application', (form) => {
    const [number, screen] = form.querySelectorAll('input');
    return number.value.trim() || screen.checked
      ? move('applied', number.value.trim() ? { confirmation: number.value.trim() } : { screenSeen: true }, 'Application recorded.')
      : 'Add the confirmation number or tick that you saw the confirmation screen.';
  }), extra);
  // What is left on a role the team may not work on now (see the rules). The server checks it again and keeps the reason in the log.
  if (item.blocked) return [recordsBlocked(item, mine) ? markApplied({ main: true }) : null, canCloseBlocked(item, mine || me.owner) ? close() : null].filter(Boolean);
  if (item.state === 'closed') return [];
  // Its advert was seen closed, so that is settled before anything else is done for the role.
  const flagged = Boolean(item.advertClosedAt);
  const markGone = () => choice('Mark job closed', askJobGone(item), { main: flagged, primary: flagged });
  if (item.state === 'ready-to-decide') {
    // Nothing is approved before its tailored CV is there (the server refuses it), so then the next step is the CV itself.
    return [flagged ? markGone() : null, item.cvId ? choice('Approve', () => act(item, 'decide', { decision: 'approve' }, 'Role approved.'), { main: true, primary: !flagged })
      : choice('Add the CV', () => showJob(item), { main: true, primary: !flagged }), choice('Decline', () => openForm(item, 'Decline', () => [labelled('Why decline this role',
      el('select', { name: 'declineReason' }, el('option', { value: '', text: 'Choose a reason' }), [...Object.entries(DECLINE_REASONS), [JOB_GONE, 'The job is closed']].map(([id, text]) => el('option', { value: id, text }))))], 'Decline role', (form) => {
      const reason = form.querySelector('select').value;
      if (reason === JOB_GONE) return () => jobGone(item);
      return reason ? () => act(item, 'decide', { decision: 'decline', reason }, 'Role declined.') : 'Say why you decline this role.';
    }), { main: true })].filter(Boolean);
  }
  const all = [];
  if (flagged && (!item.takenBy || mine || me.owner)) all.push(markGone());
  if (!item.takenBy) {
    all.push(choice('Take', () => (asksPosting(item) ? takeForm(item) : take(item)), { main: true, primary: !flagged }));
  } else if (mine) {
    all.push(choice('Release', () => act(item, 'release', {}, 'Released.')));
  }
  if (!mine && !me.owner) return all;
  const found = clouds.get(item.matchId);
  const next = { main: mine };
  const pack = packs.get(item.matchId);
  if (isLink(pack?.jobUrl) && ['ready-to-apply', 'needs-person'].includes(item.state)) {
    all.push({ main: true, node: outside('Open portal', pack.jobUrl, !flagged && !cloudLive(found?.session)) });
  }
  if (cloudControls({ item, session: found?.session, holder: mine, owner: me.owner }).includes('start')) {
    all.push(choice('Start in the cloud', cloudRun(item, 'start', 'Cloud session started.'), next));
  }
  if (readsCode(item, true)) all.push(choice('Get log-in code', () => readCode(item), next));
  if (item.state === 'ready-to-apply' || item.state === 'waiting-customer') {
    all.push(choice('Mark needs a person', () => openForm(item, 'Mark needs a person', () => [labelled('Why a person is needed',
      el('select', { name: 'reason' }, el('option', { value: '', text: 'Choose a reason' }), Object.entries(REASONS).map(([id, text]) => el('option', { value: id, text }))))], 'Save', (form) => {
      const reason = form.querySelector('select').value;
      return reason ? move('needs-person', { reason }, 'Marked as needing a person.') : 'Say why a person is needed.';
    }), { main: mine && item.state === 'waiting-customer' }));
  }
  if (asksCustomer(item)) {
    all.push(choice('Ask the customer', () => openForm(item, 'Ask the customer', () => [labelled('Message for the customer (never type a password or a code)',
      el('textarea', { name: 'customerNote', rows: '3', maxlength: '500' }))], 'Send to the customer', (form) =>
      move('waiting-customer', { askCustomer: true, customerNote: form.querySelector('textarea').value.trim() || undefined }, 'The customer has been asked.')), next));
  }
  if (item.state === 'ready-to-apply' || item.state === 'needs-person') all.push(markApplied(next));
  if (item.state === 'applied') all.push(choice('Mark reply', move('reply', {}, 'Moved to Reply.'), next));
  if (!flagged && !DONE.includes(item.state)) all.push(markGone());
  all.push(close());
  return all;
}

// Up to three choices stand side by side. With more, the next steps stay and the rest folds under "More". A single choice is never folded.
function actionParts(item) {
  const all = choicesFor(item);
  if (!all.length) return [];
  const main = all.filter((one) => one.main);
  const fold = all.length > 1 && main.length < all.length && (all.length > 3 || !main.length);
  const bar = el('div', { class: 'portal-actions aq-actions' }, (fold ? main : all).map((one) => one.node));
  if (!fold) return [bar];
  const kept = leftOn(item);
  const rest = el('div', { class: 'portal-actions aq-more', hidden: !kept.more }, all.filter((one) => !one.main).map((one) => one.node));
  const more = el('button', { type: 'button', class: 'button secondary compact', 'aria-expanded': String(kept.more), text: 'More', onclick: () => unfold(!kept.more) });
  const unfold = (open) => { kept.more = open; rest.hidden = !open; more.setAttribute('aria-expanded', String(open)); };
  rest.addEventListener('keydown', (event) => { if (event.key === 'Escape') { unfold(false); more.focus(); } });
  bar.append(more);
  return [bar, rest];
}

// Cloud apply: the live session for a role this person may act on. The server gates every call (and answers 409/503 when cloud applying
// is off or no browser is connected); that message shows in the status line. The live-view link goes only into the link's href.
const cloudRun = (item, verb, done) => () => act(item, 'cloud/' + verb, {}, done);
function cloudPanel(item) {
  const found = clouds.get(item.matchId);
  const session = found?.session;
  if (!cloudLive(session)) return null;
  const mine = item.takenBy === me.email;
  const buttons = cloudControls({ item, session, holder: mine, owner: me.owner });
  const make = {
    continue: () => choice('Done, continue', cloudRun(item, 'continue', 'Continuing in the cloud.')),
    approve: () => choice('Approve and submit', async () => {
      if (window.confirm('You checked the filled page in the live view. Submit this application now?')) await cloudRun(item, 'approve', 'Approved. The application is being submitted.')();
    }, { primary: true }),
    close: () => choice('Close session', async () => {
      if (window.confirm('Close this cloud session? It is wiped.')) await cloudRun(item, 'close', 'Cloud session closed.')();
    }),
  };
  return el('div', { class: 'aq-cloud portal-actions', 'data-cloud': session.state },
    el('p', { class: 'cd-ws-sub aq-cloud-state', text: 'Cloud session: ' + (CLOUD_STATES[session.state] || session.state) + (session.pauseReason ? ' (' + (REASONS[session.pauseReason] || session.pauseReason) + ')' : '') }),
    showLiveView(session, mine || me.owner) && isLink(found.liveUrl) ? outside('Open live view', found.liveUrl, !buttons.includes('approve')) : null,
    buttons.map((name) => make[name]().node));
}

function cvOf(item) {
  if (!item.cvId) return null;
  if (!cvs.has(item.cvId)) {
    const viewer = cvView('/api/staff/candidates/' + encodeURIComponent(item.candidateId) + '/cv/' + encodeURIComponent(item.cvId), 'Tailored CV.pdf');
    cvs.set(item.cvId, { line: viewer.querySelector('.cv-view-row'), pages: viewer.querySelector('.cv-view-pages') });
  }
  return cvs.get(item.cvId);
}
// The customer's name opens their window on this job; Dashboard is their own page, read only.
const showJob = (item) => openCustomer({ id: item.candidateId, tab: 'jobs', job: item.matchId });
// The role opens its posting while it is still to do (the server sends the link only then).
function roleOf(item) {
  const text = item.role + ' at ' + item.company;
  return isLink(item.jobUrl) ? el('a', { class: 'aq-post', href: item.jobUrl, target: '_blank', rel: 'noopener noreferrer', 'aria-label': text + ', opens the posting in a new tab', text }) : el('span', { text });
}
function rowFor(item) {
  const row = el('li', { class: 'aq-row' + (focus === item.matchId ? ' is-focus' : ''), 'data-match': item.matchId });
  const facts = [DONE.includes(item.state) ? LABELS[item.state] + ' ' + waited(item.waitedHours) + ' ago' : 'Waiting ' + waited(item.waitedHours),
    item.takenBy ? (item.takenBy === me.email ? 'Taken by you' : 'Taken by ' + item.takenBy) : null].filter(Boolean);
  row.append(el('div', { class: 'aq-who' },
    el('div', { class: 'aq-head' }, el('button', { type: 'button', class: 'crm-link aq-name', title: 'Open their jobs applied', text: item.customer, onclick: () => showJob(item) }),
      // The list and the lane already say the state. The chip says why a person or an answer is needed.
      item.reason && !DONE.includes(item.state) ? chip(REASONS[item.reason] || item.reason, item.state === 'needs-person' ? 'warn' : 'muted') : null,
      item.advertClosedAt ? chip('Advert closed', 'warn') : null,
      // A role the customer applied to on their own (recorded by Apply Desk) says so.
      item.appliedBy === 'customer' ? chip('Applied by the customer', 'muted') : null,
      me.dashboards ? el('a', { class: 'aq-dash', href: customerDashboard(item.candidateId, 'applications'), target: '_blank', rel: 'noopener',
        'aria-label': 'Dashboard of ' + item.customer + ', opens in a new tab', text: 'Dashboard' }) : null),
    el('p', { class: 'aq-role' }, roleOf(item), facts.map((fact) => el('span', { class: 'aq-fact', text: fact }))),
    item.blocked && item.state !== 'closed' ? el('p', { class: 'aq-blocked', text: item.blocked }) : null,
    item.advertClosedAt ? el('p', { class: 'aq-note', text: 'Scrape Studio saw the advert closed on ' + dateLabel(item.advertClosedAt.slice(0, 10)) + '.' }) : null,
    item.note ? el('p', { class: 'aq-note', text: 'Note: ' + datesInWords(item.note) }) : null));
  const kept = leftOn(item);
  const [bar, more] = actionParts(item);
  const cv = cvOf(item);
  // The pages that View draws need the whole width, so they stand under the row and not beside the buttons.
  const line = cv?.line || (item.state === 'ready-to-decide' ? el('span', { class: 'cd-ws-sub', text: 'No tailored CV yet' }) : null);
  for (const part of [bar || line ? el('div', { class: 'aq-side' }, line, bar) : null, more, kept.forms.get(kept.form), codeLine(item), packPanel(item), cloudPanel(item), cv?.pages]) if (part) row.append(part);
  if (busy.has(item.matchId)) row.setAttribute('aria-busy', 'true');
  return row;
}

// Results by source and by job-site system: read when the person opens the section, never on page load.
const COLUMNS = [['found', 'Found'], ['approved', 'Approved'], ['declined', 'Declined'], ['applied', 'Applied'], ['interviews', 'Interviews'], ['offers', 'Offers']];
function resultsTable(caption, first, groups) {
  return el('table', { class: 'gh-founder-table aq-results-table' }, el('caption', { text: caption }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: first }), COLUMNS.map(([, label]) => el('th', { scope: 'col', text: label })))),
    el('tbody', {}, groups.length ? groups.map((g) => el('tr', {}, el('th', { scope: 'row', text: g.name }), COLUMNS.map(([key, label]) => el('td', { 'data-label': label, text: String(g[key] ?? 0) }))))
      : el('tr', {}, el('td', { colspan: String(COLUMNS.length + 1), text: 'No roles yet.' }))));
}
function resultsPanel() {
  const body = el('div', { class: 'aq-results-body' }, el('p', { class: 'cd-ws-sub', text: 'Opening…' }));
  const panel = el('details', { class: 's-fold aq-results' }, el('summary', { text: 'Results by source' }), body);
  panel.addEventListener('toggle', async () => {
    if (!panel.open) return;
    try {
      const data = await api(BASE + '/results');
      const declines = data.declineReasons.length ? data.declineReasons.map((r) => r.label + ' ' + r.count).join(' · ') : 'None yet.';
      body.replaceChildren(el('p', { class: 'cd-ws-sub', text: 'Roles found since ' + dateLabel(data.since) + '.' }),
        el('div', { class: 'aq-results-scroll' }, resultsTable('By source', 'Source', data.bySource)),
        el('div', { class: 'aq-results-scroll' }, resultsTable('By job-site system', 'System', data.bySystem)),
        el('p', { class: 'cd-ws-sub', text: 'Why the team declined: ' + declines }));
    } catch (error) {
      body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message }));
    }
  });
  return panel;
}

// ---------- Reading ----------
const roleById = (id) => items.find((item) => item.matchId === id);
// A pack goes with the role, and is read again when the CV it belongs to was replaced. So does a code.
function dropPacks() {
  for (const [id, pack] of packs) {
    const item = roleById(id);
    if (!item || !wantsPack(item, me.email) || (pack.cv?.id ?? null) !== (item.cvId ?? null)) packs.delete(id);
  }
  for (const id of [...codes.keys()]) {
    const item = roleById(id);
    if (!item || !readsCode(item, item.takenBy === me.email || me.owner)) codes.delete(id);
  }
}
async function holdPacks() {
  dropPacks();
  await Promise.all(items.filter((item) => wantsPack(item, me.email) && !packs.has(item.matchId))
    .map(async (item) => { try { packs.set(item.matchId, (await api(path(item, 'pack'))).pack); } catch { /* the row just has no portal link */ } }));
}

// Reads the cloud session of the roles this person holds, and of the linked role (the phone link) when they may act on it.
async function holdClouds() {
  const open = ['ready-to-apply', 'needs-person'];
  const wanted = items.filter((item) => !item.blocked && open.includes(item.state) && (item.takenBy === me.email || (me.owner && item.matchId === focus)));
  for (const id of [...clouds.keys()]) if (!wanted.some((item) => item.matchId === id)) clouds.delete(id);
  await Promise.all(wanted.map(async (item) => {
    try { clouds.set(item.matchId, await api(path(item, 'cloud'))); } catch { clouds.delete(item.matchId); /* no session shown; Start still reports why it cannot run */ }
  }));
}

// The full list stops at 500 roles. A state that counts more than it lists is read on its own, once after each full read.
// Returns true when the roles changed.
async function readState(state) {
  if (whole.has(state) || (counts[state] ?? 0) <= items.filter((item) => item.state === state).length) return false;
  const reads = whole;
  reads.add(state);
  let data;
  try { data = await api(BASE + '?state=' + encodeURIComponent(state)); } catch (error) { reads.delete(state); throw error; }
  if (reads !== whole) return false; // the queue was read again meanwhile
  const found = new Set(data.items.map((item) => item.matchId));
  items = [...items.filter((item) => item.state !== state && !found.has(item.matchId)), ...data.items];
  if (data.items.some((item) => item.takenBy === me.email)) await Promise.all([holdPacks(), holdClouds()]);
  return true;
}
// A search and the board look at every state.
async function readShown() {
  try { return (await Promise.all((boardMode || search.trim() ? STATES : [filter]).map(readState))).includes(true); }
  catch (error) { tell(error.message, true); return false; }
}

// One role by its id, also when it is past the 500 listed: the states with more roles are read until it is found. A role that came in after
// the queue was read here (added by hand on another tab) is found by reading the queue again (QA 23 Dec 2026).
async function findRole(id) {
  const look = async () => {
    for (const state of STATES) {
      if (roleById(id)) break;
      await readState(state).catch(() => false);
    }
    return roleById(id) || null;
  };
  return await look() || (await readQueue().catch(() => false) ? look() : null);
}

// ---------- The list ----------
// Whether a state holds more roles than the server lists. The page says so: a search and a link see only the listed ones.
const isCut = (state) => (counts[state] ?? 0) > LISTED && items.filter((item) => item.state === state).length >= LISTED;
function matching() {
  const query = search.trim().toLowerCase();
  return query ? items.filter((item) => [item.customer, item.role, item.company, item.takenBy].some((value) => String(value || '').toLowerCase().includes(query))) : items;
}

// The number beside a state: what the search found in it, else all of it.
const countOf = (state, found) => (found ? found.filter((item) => item.state === state).length : counts[state] ?? 0);

// One state: its first rows and "Show all". When a search finds nothing here, it says where the roles are.
function roleList(state, shown, limit) {
  const rows = shown.filter((item) => item.state === state);
  // Hiding a single row saves no space, so a list one row over the limit shows in full.
  const long = rows.length > limit + 1;
  const all = !long || unfolded.has(state);
  const list = el('ul', { class: 'aq-list' }, (all ? rows : rows.slice(0, limit)).map(rowFor));
  if (!rows.length) {
    const others = search.trim() && !boardMode ? STATES.filter((other) => shown.some((item) => item.state === other)) : [];
    list.append(el('li', { class: 'empty' }, search.trim() ? 'No matching roles in ' + LABELS[state] + '.' : 'No roles in ' + LABELS[state] + '.',
      others.length ? ' Found in ' : null, others.map((other) => el('button', { type: 'button', class: 'crm-link', text: LABELS[other] + ' ' + shown.filter((item) => item.state === other).length, onclick: () => showState(other) }))));
  }
  return [list, long ? el('button', { type: 'button', class: 'button secondary gh-more', 'aria-expanded': String(all), text: all ? 'Show fewer' : 'Show all ' + rows.length, onclick: () => {
    if (all) unfolded.delete(state); else unfolded.add(state);
    paintRows();
    // The keyboard goes on at the first row that was hidden.
    rowOf(rows[all ? 0 : limit].matchId)?.querySelector('.aq-name')?.focus();
  } }) : null, isCut(state) ? el('p', { class: 'cd-ws-sub', text: 'Only the first ' + LISTED + ' of the ' + counts[state] + ' roles in ' + LABELS[state] + ' are listed here.' }) : null];
}
function drawRows() {
  const shown = matching();
  if (boardMode) {
    parts.list.replaceChildren(...STATES.map((state) => {
      const id = 'aq-lane-' + state;
      return el('section', { class: 'harbour-lane', 'aria-labelledby': id },
        el('h3', { id }, LABELS[state], el('span', { class: 'crm-col-count', text: String(countOf(state, search.trim() ? shown : null)) })), roleList(state, shown, SHOWN_IN_LANE));
    }));
  } else parts.list.replaceChildren(...roleList(filter, shown, SHOWN).filter(Boolean));
}
// Drawing the rows again takes the pressed button away. The keyboard then goes on in the same row, or in the one that took its place.
function paintRows() {
  const { list } = parts;
  const active = document.activeElement;
  const row = active && list.contains(active) ? active.closest('.aq-row') : null;
  const id = row?.getAttribute('data-match');
  const place = row ? [...list.querySelectorAll('.aq-row')].indexOf(row) : 0;
  drawRows();
  if (!row) return;
  if (list.contains(active)) { active.focus({ preventScroll: true }); return; } // a form that was kept
  const rows = [...list.querySelectorAll('.aq-row')];
  const same = rowOf(id);
  const next = same || rows[Math.min(place, rows.length - 1)];
  ((same && buttonNamed(same, active.textContent)) || next?.querySelector('.aq-name') || parts.box)?.focus({ preventScroll: true });
}

function paint() {
  const { chips, list, box, toggle } = parts;
  const found = search.trim() ? matching() : null;
  if (box.value !== search) box.value = search;
  chips.hidden = boardMode;
  for (const button of chips.querySelectorAll('button')) {
    const state = button.getAttribute('data-state');
    button.textContent = LABELS[state] + ' ' + countOf(state, found);
    button.setAttribute('aria-pressed', String(filter === state));
    // On a phone the states are one sideways row: the chosen one is moved to its middle.
    if (filter === state) chips.scrollLeft = button.offsetLeft - (chips.clientWidth - button.offsetWidth) / 2;
  }
  for (const button of toggle.querySelectorAll('button')) button.setAttribute('aria-pressed', String(boardMode === (button.textContent === 'Board')));
  list.className = boardMode ? 'harbour-board aq-board' : 'aq-list-wrap';
  if (boardMode) list.setAttribute('tabindex', '0'); else list.removeAttribute('tabindex');
  paintRows();
  showCount();
}
const paintShown = () => { paint(); return readShown().then((changed) => { if (changed) paint(); }); };
function showState(state) {
  filter = state;
  tell('');
  return paintShown();
}

// The parts that stay: only their contents change, so a search being typed and the message line survive a refresh.
function frame() {
  const box = el('input', { type: 'search', maxlength: 120, value: search, oninput: () => { search = box.value; tell(''); paintShown(); } });
  const chips = el('div', { class: 'crm-seg aq-chips', role: 'group', 'aria-label': 'Show roles in state' }, STATES.map((state) =>
    el('button', { type: 'button', 'aria-pressed': 'false', 'data-state': state, text: LABELS[state], onclick: () => showState(state) })));
  const toggle = el('div', { class: 'crm-seg harbour-board-toggle', role: 'group', 'aria-label': 'Apply queue layout' },
    ['List', 'Board'].map((label) => el('button', { type: 'button', text: label, 'aria-pressed': 'false', onclick: () => { boardMode = label === 'Board'; tell(''); paintShown(); } })));
  parts = { box, chips, toggle, status: el('p', { class: 'portal-feedback aq-status', role: 'status', 'aria-live': 'polite', hidden: true }),
    list: el('div', { class: 'aq-list-wrap', role: 'region', 'aria-label': 'Apply queue roles' }, el('p', { class: 'cd-ws-sub', text: 'Loading the queue…' })) };
  return el('div', { class: 'aq-host' }, el('div', { class: 'aq-toolbar' }, toggle, el('label', {}, 'Search the apply queue', box)), chips, parts.status, parts.list);
}

// Reads the queue. first: the answer every screen shares while Operations opens. Returns false when a newer read is on its way.
async function readQueue(first = false) {
  const ticket = ++reading;
  const data = await (first ? firstLoad(BASE) : api(BASE));
  if (ticket !== reading) return false;
  items = data.items;
  counts = data.counts;
  whole = new Set();
  readAt = Date.now();
  dropPacks();
  showCount();
  return true;
}
async function readDetails() {
  await Promise.all([holdPacks(), holdClouds()]);
  await readShown();
  paint();
}
async function reload() {
  if (!await readQueue()) return;
  paint();
  await readDetails();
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
      if (matching().filter((one) => one.state === filter).indexOf(item) >= SHOWN) unfolded.add(filter);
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
  tell(!gone ? '' : STATES.some(isCut) ? 'This role is not in the list. It left the queue, or it stands behind the first ' + LISTED + ' roles of its state.'
    : 'This role is no longer in the Apply queue.', gone);
  parts.list.querySelector('.is-focus')?.scrollIntoView({ block: 'center' });
}
const linkedRole = () => new URLSearchParams(location.hash.split('?')[1] || '').get('match');

whenStaffReady((session) => {
  if (!root || !session.can.has('ops')) return;
  me = { email: session.email, owner: session.role === 'owner', dashboards: session.can.has('audit') };
  // The list alone is read at once, for the number in the menu. The rest waits until the tab is opened.
  const started = readQueue(true);
  started.catch(() => {});
  const opened = new Promise((resolve) => whenViewOpens(root, resolve)).then(async () => {
    const refresh = () => { tell(''); return reload().catch((error) => tell(error.message, true)); };
    root.replaceChildren(el('h2', { text: 'Apply queue' }), el('p', { text: 'Roles the Apply Desk hands to the team. Take a role to work on it; the take lasts 2 hours.' }),
      el('button', { type: 'button', class: 'button secondary', text: 'Refresh queue', onclick: refresh }), frame(), resultsPanel());
    try {
      await started;
      if (Date.now() - readAt > STALE) await readQueue();
    } catch (error) {
      parts.list.replaceChildren();
      tell(error.message + ' Press Refresh queue.', true);
      return;
    }
    paintLinked(linkedRole() ? await show({ match: linkedRole() }) : false);
    readDetails().catch(() => {});
  });
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#apply-queue')) return;
    const match = linkedRole();
    opened.then(async () => {
      // The plain tab address changes neither state nor role: another part of the page may just have asked for one. It only reads
      // the queue again when the numbers on screen are old.
      if (!match) { if (Date.now() - readAt > STALE) await reload(); return; }
      paintLinked(await show({ match }));
      await holdClouds();
      paintRows();
    }).catch((error) => tell(error.message + ' Press Refresh queue.', true)); // the roles on screen are old, so that is said
  });
  // Another part of Operations opens the queue at a state, or at one role: detail { state, match }, match is the role's id.
  window.addEventListener('gh:apply-queue', (event) => {
    const { state, match } = event.detail || {};
    if (!match && !STATES.includes(state)) return;
    opened.then(async () => {
      const gone = await show({ state, match: match ? String(match) : null, narrow: true });
      root.scrollIntoView({ block: 'start' });
      paintLinked(gone);
      await paintShown();
      if (match) { await holdClouds(); paintRows(); }
    }).catch(() => {});
  });
});
