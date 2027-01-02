// Operations > Apply queue: every role ApplyJet hands to the team, by state. The page only presents and sends the
// person's choice; the server (server/applydesk-autopilot.mjs) checks the role, the take, whether the customer's applications are on, and every move.
// The note on a role is for the team: it stands on the row and never reaches the customer. The message for the customer has its own box,
// under "Ask the customer".
// With 2,000 roles waiting the page holds the first rows of every state and asks for more when somebody wants them; the server filters, sorts,
// searches and counts. After an action one row is replaced, from the server's own answer. What others change comes in by the event gh:changed
// (dist/live.js): only a row that reads differently is drawn again, and never one that somebody is using.
import { api, dateLabel } from './portal-shared.js';
import { whenStaffReady, whenViewOpens, firstLoad, openCustomer, customerChanged, customerDashboard, el, chip, say, copy, answerList, daysAhead, dublinDay, remember, recall } from '/staff-crm-kit.js';
import { plural, scoreChip } from '/staff-customer-kit.js';
import { foldFilters } from '/staff-desk.js';
import { cvPanel, shownFormat } from '/staff-cv-panel.js';
import { lowestToSend, tooLow } from '/staff-scores.js';
import { roleStory } from '/staff-timeline.js';
import { letterLinks } from '/staff-cv-view.js';
import { pick } from '/staff-pick.js';
import { givesWork, keepNext, nextRoles, openDue, openGive, whose as whoseName, workName } from '/staff-give.js';
import { helpButton } from '/staff-help.js';
import { whenShown } from '/staff-views.js';
import { REASONS, ADVERT_LEAST, cvMissing, wordsOf, canCloseBlocked, recordsBlocked, needsHands, firstState, asksPosting, readsCode, asksCustomer, answerText, wantsPack, canTick, takesAtOnce, FILLS, newsOf, cloudLive, cloudControls, showLiveView } from '/staff-apply-queue-rules.js';

let STATES = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed'];
const LABELS = { 'ready-to-decide': 'Ready to decide', 'ready-to-apply': 'Ready to apply', 'needs-person': 'Needs a person', 'waiting-customer': 'Waiting on customer', applied: 'Applied', reply: 'Reply', closed: 'Closed' };
const DONE = ['applied', 'reply', 'closed']; // nobody waits for these
const TO_APPLY = ['needs-person', 'ready-to-apply', 'waiting-customer']; // all that somebody with the access Applications has here
// Why the team declined a role (the server's APPLYDESK_DECLINE_REASONS): kept on the match, so the cloud run ranks similar roles lower.
const DECLINE_REASONS = { level: 'Wrong level', field: 'Wrong kind of role', location: 'Wrong place', employer: 'Not this employer',
  pay: 'Pay too low', permission: 'Right-to-work wording', language: 'Needs another language', other: 'Other' };
const JOB_GONE = 'gone'; // on the same list for the person, but it is the employer's doing and no decision of ours (jobGone)
const CLOUD_STATES = { opening: 'Opening the page', running: 'Filling the form', paused: 'Waiting for a person', manual: 'Apply by hand in the live view', review: 'Ready to submit',
  submitting: 'Submitting', done: 'Submitted', closed: 'Closed', failed: 'Did not finish' };
const BASE = '/api/staff/apply-queue';
const MANY = 100; // the most roles in one Decline (DECLINE_MOST on the server)
const FOLLOWED = ['queue', 'jobs', 'engine']; // the changes that can alter a role here. Who has it (area work) is read for its customer only
const GIVEN = ['ready-to-decide', 'ready-to-apply', 'needs-person']; // the states in which a role can be given to somebody

const root = document.getElementById('aq-root');
const tab = document.querySelector('#staff-tabs a[href="#apply-queue"]');
let me = { email: '', owner: false, dashboards: false, decides: false }; // decides: owners and admins. The others apply, and close nothing
let items = []; // the rows read so far, in the order of the server
let counts = {}; // how many there are of each state, for the customer and the search. Finished roles are counted up to 1,000 (QUEUE_COUNTED on the server)
const COUNTED = 1000;
const numberOf = (count) => (count > COUNTED ? '1,000+' : String(count));
let hands = 0; // the number in the menu: roles of all customers that wait for a person
let customers = []; // for the filter
let filter = 'needs-person'; // when the tab is opened: the first state with something to do (firstState)
let focus = null; // the role a link or another screen asked for
let opened = null; // the role whose CV and pack are shown
const packs = new Map(); // matchId -> apply pack of a role this person holds
const foldedPacks = new Set(); // the packs somebody folded, so a repaint does not unfold them
const codes = new Map(); // matchId -> a log-in code this person asked for: in memory only, and gone after CODE_MINUTES (the server keeps none)
const CODE_MINUTES = 10;
const readsSaid = new Set(); // the roles whose answers of the AI are open to read
const left = new Map(); // matchId -> what this person left open on the role: its forms with the words typed in them, its "More"
let cv = { id: null, panel: null }; // the CV panel of the opened role, so a repaint keeps what is open in it
let story = { id: null, panel: null }; // the same for what happened with it (staff-timeline.js)
const busy = new Set(); // roles with a request under way: a double click sends once
const clouds = new Map(); // matchId -> { session, liveUrl } read from the server; held in memory only, never written anywhere
const ticked = new Set(); // the roles chosen for one Decline
const news = new Map(); // matchId -> what somebody else did with a role that is in use here
const SHOWN = 10; // rows of a state before "Show more"
const SHOWN_IN_LANE = 4; // and of a lane on the board
const NEXT = 50; // rows that "Show more" adds
const MOST = 200; // the most rows of a state in one answer (QUEUE_ROWS on the server)
const limits = new Map(); // state -> rows shown, after "Show more"
const SORTS = { wait: 'Longest waiting', fit: 'Fit', cv: 'CV score' };
const STALE = 2 * 60000; // opened again after this long, the queue is read again
let readAt = 0;
let reading = 0;
let parts = null; // the parts of the page that stay while the roles change: search, filter, layout, chips, status, list, bar
let boardMode = false;
let search = '';
let customer = '';
let sort = 'wait';
let whose = recall('gh-aq-whose') || ''; // '', mine, none or an address. Kept on this device
let team = []; // the addresses of who can have a role

const path = (item, verb) => BASE + '/' + encodeURIComponent(item.matchId) + '/' + verb;
const waited = (hours) => (hours < 1 ? 'under an hour' : hours < 48 ? Math.round(hours) + ' h' : Math.round(hours / 24) + ' days');
const isLink = (url) => /^https:\/\//.test(url || '');
const datesInWords = (text) => String(text).replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => dateLabel(day) || day); // 1 Dec 2026, not 2026-12-01
function showCount() {
  if (!tab) return;
  let badge = tab.querySelector('.s-count');
  if (!badge) tab.append(badge = el('span', { class: 's-count is-red' }));
  badge.classList.add('is-red');
  badge.hidden = !hands;
  badge.textContent = hands > 99 ? '99+' : String(hands);
  tab.setAttribute('aria-label', hands ? 'Apply queue, ' + hands + ' waiting for a person' : 'Apply queue');
}
// The number alone: the server counts, no role is read.
async function readCount(first = false) {
  hands = (await (first ? firstLoad : api)(BASE + '/count')).hands;
  showCount();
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
  const found = await act(item, 'code', {}, 'The code is on the role below. It is hidden again in ' + CODE_MINUTES + ' minutes.', false);
  if (!found?.code) return;
  codes.set(item.matchId, found);
  paintRows();
  setTimeout(() => { if (codes.get(item.matchId) === found) dropCode(item.matchId); }, CODE_MINUTES * 60000);
}

// Everything needed to fill in the form, inside the opened role that this person holds. Read-only; the passwords stay in the customer file.
function packPanel(item) {
  const pack = packs.get(item.matchId);
  if (!pack || !wantsPack(item, me.email)) return null;
  const answers = pack.answers || [];
  const missing = pack.answersMissing || [];
  const claims = pack.claims || [];
  const line = (title, text) => el('p', { class: 'cd-ws-sub' }, el('strong', { text: title + ': ' }), text);
  const panel = el('details', { class: 's-fold aq-pack', open: !foldedPacks.has(item.matchId) }, el('summary', { text: 'Apply pack' }),
    answers.length ? answerList(answers.map((answer) => [answer.label, datesInWords(answerText(answer))])) : line('Answers', 'none saved yet.'),
    missing.length ? line('Missing answers', missing.join(', ')) : null,
    claims.length ? line('Never claim these, the customer did not confirm them', claims.join(', ')) : null,
    pack.coverLetter ? labelled('Cover letter', el('textarea', { rows: '10', readonly: true, value: pack.coverLetter })) : line('Cover letter', 'none for this CV.'),
    pack.coverLetter ? el('div', { class: 'cd-ws-actions' }, el('button', { type: 'button', class: 'button secondary compact', text: 'Copy the letter', onclick: async () => {
      if (await copy(pack.coverLetter)) tell('Cover letter copied.');
      else tell('This browser does not let the page copy. Select the letter and copy it.', true);
    } }), letterLinks(pack.cv?.id, pack.coverLetterFiles)) : null);
  panel.addEventListener('toggle', () => { if (panel.open) foldedPacks.delete(item.matchId); else foldedPacks.add(item.matchId); });
  return panel;
}

// Sends one choice. The answer carries the role as it is now and only its row is replaced; after a refusal, and after a step of a cloud session,
// the role is asked for, so a role that somebody else took says so. It stays busy until its new row is drawn: a second press in between sent
// the choice once more, and the refusal it got took the place of the good message (QA 23 Dec 2026).
// follow: false when the caller goes on. Returns the server's answer, null when it refused, undefined when an earlier choice is still being saved.
let ownStep = false;
// The customer's window and the lists ask for these customers again, and dist/live.js knows that the step is no news on this page.
function stepTaken(ids) {
  ownStep = true;
  for (const id of new Set(ids.filter(Boolean))) customerChanged(id);
  ownStep = false;
}
// verb: a step of the queue, or a function that does something else with this role and brings the server's answer.
async function act(item, verb, data, done, follow = true) {
  if (busy.has(item.matchId)) return undefined;
  busy.add(item.matchId);
  rowOf(item.matchId)?.setAttribute('aria-busy', 'true');
  let saved = null;
  let fresh;
  try {
    // The cloud browser fills a whole form in one step, and may wait for an emailed code.
    saved = typeof verb === 'function' ? await verb() : await api(path(item, verb), { method: 'POST', data: data ?? {}, ...(verb.startsWith('cloud/') ? { timeout: 150000 } : data?.format ? { timeout: 100000 } : {}) }); // format: its files may be made first
    tell(saved.already ? 'Somebody decided this role before you. It was ' + saved.match.decision + '.' : done);
    stepTaken([item.candidateId]);
  } catch (error) {
    tell(error.message, true);
  }
  if (follow || !saved) {
    try {
      fresh = saved?.item ?? await readOne(item.matchId);
    } catch {
      if (saved) tell(done + ' The role could not be read again. Press Refresh queue.', true);
    }
  }
  busy.delete(item.matchId);
  rowOf(item.matchId)?.removeAttribute('aria-busy');
  if (fresh !== undefined) await put(item.matchId, fresh);
  if (fresh?.questions) { formsAsk = true; readForms(); } // the form it just filled asks for something
  // The work on this role is over for now: sent, closed, decided, or it waits for the customer.
  if (saved && (verb === 'gone' || (verb === 'decide' && !data.take) || (verb === 'move' && ['applied', 'closed', 'waiting-customer'].includes(data.to)))) {
    window.dispatchEvent(new CustomEvent('gh:roles-done', { detail: { ids: [item.matchId] } })); // My work takes it off its list before it reads the customer again
    offerNext([item.matchId]);
  }
  return saved;
}

// One role as it is now, or null when it left the queue.
async function readOne(id) {
  try { return (await api(BASE + '/' + encodeURIComponent(id))).item; } catch (error) { if (error.status === 404) return null; throw error; }
}
// Puts a role in the place of the one that is shown, and keeps the numbers right without asking for them.
async function put(id, fresh) {
  const old = roleById(id);
  if (fresh && !STATES.includes(fresh.state)) fresh = null; // sent: this person has nothing more to do with it
  saves += 1;
  news.delete(id);
  if (!old) return;
  hands += Number(Boolean(fresh && needsHands(fresh))) - Number(needsHands(old));
  if (fresh?.state === old.state) items[items.indexOf(old)] = fresh;
  else {
    items.splice(items.indexOf(old), 1);
    const all = fresh && items.filter((item) => item.state === fresh.state).length === (counts[fresh.state] ?? 0);
    counts[old.state] = Math.max(0, (counts[old.state] ?? 0) - 1);
    if (fresh) counts[fresh.state] = (counts[fresh.state] ?? 0) + 1;
    // Among finished roles it is the newest. Among open ones it waits the shortest, so it stands last: only when all of them are here.
    if (fresh && DONE.includes(fresh.state)) items.unshift(fresh); else if (all) items.push(fresh);
    ticked.delete(id);
    if (opened === id) opened = null;
    if (focus === id) focus = null;
  }
  dropPacks();
  paint();
  if (!fresh) return;
  await Promise.all([readCloud(fresh), opened === id ? readPack(fresh) : null]);
  paintRows();
  await fill();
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
      settleNews(item.matchId);
      const row = rowOf(item.matchId);
      const opener = buttonNamed(row, title);
      (opener?.closest('.aq-more[hidden]') ? buttonNamed(row, 'More') : opener)?.focus();
    });
    kept.forms.set(title, form);
  }
  paintRows();
  if (!kept.form) settleNews(item.matchId);
  if (kept.form) kept.forms.get(title).querySelector('select, input, textarea, button')?.focus();
}

const labelled = (text, control) => el('label', {}, text, control);

// ---------- Who has it ----------
const canGive = (item) => givesWork() && !item.blocked && GIVEN.includes(item.state);
// A role as the menu of staff-give.js knows it.
const asWork = (item) => ({ kind: 'role', id: item.matchId, own: item.own, lead: item.lead, person: item.person, due: item.dueOn, step: item.state, title: item.role + ' at ' + item.company, customer: { id: item.candidateId, name: item.customer } });
async function giveFrom(button, menu, roles) {
  const answer = await menu(button, roles.map(asWork));
  if (answer) for (const { id } of answer.changed) { const kept = left.get(id); if (kept) kept.more = false; }
  if (answer) paintRows();
  return answer;
}
// What was given, here or on another screen of this page.
function given({ changed, leads, refused }) {
  saves += 1;
  const roles = changed.filter(({ kind }) => kind === 'role');
  // A due day alone changes nobody's work, so it offers nothing.
  const gone = roles.filter(({ id, person }) => person !== me.email && roleById(id)?.person !== person).map(({ id }) => id);
  for (const { id, own, person, due } of roles) { const item = roleById(id); if (item) Object.assign(item, { own, person, dueOn: due }); }
  if (parts) paintRows();
  if (gone.length && onScreen()) offerNext(gone);
  if (whose || leads.length || refused.some(({ kind }) => ['role', 'customer'].includes(kind))) follow();
}
// Somebody else gave roles of these customers: only who has them is read again.
async function followWork(ids) {
  const here = [...new Set(ids)].filter((id) => items.some((item) => item.candidateId === id));
  const before = saves;
  if (!onScreen() || !here.length || whose || here.length > 3 || !calm()) { if (!onScreen()) readAt = 0; else if (here.length || whose) follow(); return; }
  try {
    for (const id of here) {
      const { items: rows } = await api(BASE + '?' + new URLSearchParams({ customer: id, limit: MOST }));
      if (before !== saves) { followWork(ids); return; }
      for (const row of rows) { const item = roleById(row.matchId); if (item) Object.assign(item, { own: row.own, lead: row.lead, person: row.person, dueOn: row.dueOn }); }
    }
    paintRows();
  } catch { /* the next change tries again */ }
}

// ---------- From one role to the next ----------
// My work leaves the order of its roles in this browser tab. After a role is sent, closed, decided or given on, the first one of that order that is
// still open, and in nobody else's hands, is offered. A role that is not from that list offers nothing.
async function offerNext(ids) {
  const order = nextRoles(), done = order.filter(({ id }) => ids.includes(id));
  if (!done.length) return;
  const [next] = await stillOpen(order.filter(({ id }) => !ids.includes(id)));
  if (onScreen()) paintNext(next, !next || (isLater(next) && !done.every(isLater)));
}
const isLater = ({ due }) => Boolean(due && due > dublinDay());
// The order from the first role on that can still be done. When that can not be asked, the first one is offered as it is.
async function stillOpen(order) {
  let rest = order;
  try { for (; rest.length; rest = rest.slice(1)) { const item = await readOne(rest[0].id); if (item && canStillDo(item)) break; } } catch { /* opening it says why */ }
  keepNext(rest);
  return rest;
}
// Somebody can take or decide the role between the offer and the press, so it is looked at once more: one press leads to work.
async function goNext({ currentTarget: button }) {
  button.disabled = true;
  const [next] = await stillOpen(nextRoles());
  if (!next) { paintNext(null, true); parts.next.querySelector('.button').focus({ preventScroll: true }); return; }
  hideNext();
  location.hash = '#apply-queue?match=' + encodeURIComponent(next.id);
}
function paintNext(next, last) {
  const button = next ? el('button', { type: 'button', class: 'button primary compact', text: 'Next', onclick: goNext })
    : el('a', { class: 'button primary compact', href: '#my-work', text: 'Back to My work', onclick: hideNext });
  const focused = document.activeElement === document.body || parts.list.contains(document.activeElement);
  parts.next.replaceChildren(el('span', { role: 'status' }, last ? 'That was the last one for today.' + (next ? ' ' : '') : '', next ? el('span', {}, 'Next: ', el('strong', { text: next.title }), ', ' + next.name) : null), button,
    el('button', { type: 'button', class: 'wk-x', 'aria-label': 'Close this line', text: '×', onclick: hideNext }));
  parts.next.hidden = false;
  if (focused) button.focus({ preventScroll: true });
}
const canStillDo = (item) => GIVEN.includes(item.state) && !item.blocked && (!item.takenBy || item.takenBy === me.email) && (!item.person || item.person === me.email || item.takenBy === me.email);
function hideNext() { parts.next.hidden = true; parts.next.replaceChildren(); }

// ---------- What a person may do with a role ----------
const choice = (text, run, { main = false, primary = false } = {}) =>
  ({ main, node: el('button', { type: 'button', class: 'button ' + (primary ? 'primary' : 'secondary') + ' compact', text, onclick: run }) });
const outside = (text, href, primary = false) =>
  el('a', { class: 'button ' + (primary ? 'primary' : 'secondary') + ' compact', href, target: '_blank', rel: 'noopener noreferrer', text });

const take = (item) => act(item, 'take', {}, 'You took this role for 2 hours.');
// The version of this row goes out, and in the format in which it is read when the role stands open (staff-cv-panel.js).
function approveAs(item, more, done) {
  const shown = cv.id === item.cvId && cv.panel ? shownFormat(cv.panel) : null;
  if (shown?.makes) tell('The files are made in ' + shown.name + ' now. Then the role is approved.');
  return act(item, 'decide', { decision: 'approve', ...more, cv: item.cvId, ...shown?.sends }, done);
}
// Approved and taken in one step, when its posting was seen open today. The role then waits in the next state, so the page goes there with it.
async function approveTake(item) {
  const saved = await approveAs(item, { take: true }, 'Approved. You took this role for 2 hours.');
  if (!saved?.item || saved.already) return;
  if (saved.item.takenBy === me.email) await openRole(saved.item);
  else tell('Approved, but not taken: ' + (saved.item.takenBy ? saved.item.takenBy + ' has it.' : 'take it from ' + LABELS[saved.item.state] + '.'));
}
// The job is gone: the role closes as the employer's doing. The customer does not read that the team said no, and no similar role is ranked
// lower for it.
const jobGone = (item) => act(item, 'gone', {}, 'Closed. The employer closed this job.');
const askJobGone = (item) => async () => { if (window.confirm('Close this role because the job is closed? It leaves the queue.')) await jobGone(item); };
// Nothing is sent to an employer for a job that is gone, so a role nobody checked in the last 24 hours asks this first.
const takeForm = (item) => openForm(item, 'Take', () => [el('p', { text: 'Look at the posting first. Is it still open?' }),
  isLink(item.jobUrl) ? outside('Open the posting', item.jobUrl)
    : me.decides ? el('button', { type: 'button', class: 'button secondary compact', text: 'Show the job', onclick: () => showJob(item) }) : null,
  me.decides ? el('button', { type: 'button', class: 'button secondary compact', text: 'No, the job is closed', onclick: askJobGone(item) }) : null], 'Yes, it is open. Take the role', () => async () => {
  if (await act(item, 'open', {}, 'Posting recorded as open.', false)) await take(item);
});

// A computer of the team writes the CV of this role as the next thing, whatever its clock says.
async function orderCv(item) {
  const { asked: [made], refused: [no] } = await api('/api/staff/engine/orders', { method: 'POST', data: { kind: 'cv', customers: [item.candidateId], matchId: item.matchId } });
  if (!made && no?.code !== 'open') throw new Error(no?.why || 'Not asked.');
  return {};
}
const askCv = (item) => act(item, () => orderCv(item), {}, 'Asked. The next computer of the team that is on writes the CV.');
// Some pages let no program read them. A person copies the advert out of the browser, and the CV is written from that.
const askPaste = (item) => () => openForm(item, 'Paste the advert', () => [el('p', {}, isLink(item.jobUrl) ? ['Open ', el('a', { href: item.jobUrl, target: '_blank', rel: 'noopener noreferrer', text: 'the posting' }), ', copy the whole advert and paste it here.'] : 'Copy the whole advert and paste it here.'),
  labelled('Text of the advert', el('textarea', { name: 'advert', rows: '4', maxlength: '60000' }))], 'Write the CV', (form) => {
  const text = form.querySelector('textarea').value, words = wordsOf(text);
  if (words < ADVERT_LEAST) return words ? 'This is not the whole advert: it has only ' + plural(words, 'word') + '. Copy all of it.' : 'Paste the text of the advert first.';
  return async () => {
    const saved = await act(item, async () => {
      await api('/api/staff/roles/' + encodeURIComponent(item.matchId) + '/advert', { method: 'PUT', data: { text } });
      try { return await orderCv(item); } catch (error) { throw new Error('The advert is saved. The CV is not asked for yet: ' + error.message); }
    }, {}, 'Saved. The next computer of the team that is on writes the CV.');
    if (!saved) return;
    const kept = leftOn(item); // the role stays where it is, so its form is folded here
    kept.form = null;
    kept.forms.delete('Paste the advert');
    paintRows();
  };
});
// The next step of a role that has no CV yet, and "Add the CV" for somebody who has one.
function cvSteps(item, primary) {
  const { step } = cvMissing(item), add = (main) => choice('Add the CV', () => showJob(item), main ? { main: true, primary } : {});
  const first = { facts: () => choice(item.factsWait ? 'Confirm the facts' : 'Add true skills', () => openCustomer({ id: item.candidateId, tab: 'details', part: 'Facts for the CV' }), { main: true, primary }),
    paste: () => choice('Paste the advert', askPaste(item), { main: true, primary }), again: () => choice('Write it again', () => askCv(item), { main: true, primary }) }[step];
  return first ? [first(), add()] : [add(step !== 'wait')];
}

// In the order of the work. main: the next steps of the person who holds the role; the rest waits under "More" (see actionParts).
const choicesFor = (item) => [...stepsFor(item), ...(canGive(item) ? [{ ...choice('Give to', ({ currentTarget }) => giveFrom(currentTarget, openGive, [item])), last: true }, { ...choice('Due day', ({ currentTarget }) => giveFrom(currentTarget, openDue, [item])), last: true }] : [])];
function stepsFor(item) {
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
  if (item.blocked) return [recordsBlocked(item, mine) ? markApplied({ main: true }) : null, me.decides && canCloseBlocked(item, mine || me.owner) ? close() : null].filter(Boolean);
  if (item.state === 'closed') return [];
  // Its advert was seen closed, so that is settled before anything else is done for the role.
  const flagged = Boolean(item.advertClosedAt);
  const markGone = () => choice('Mark job closed', askJobGone(item), { main: flagged, primary: flagged });
  // Under 85, or the lower score that an owner gave this customer, nothing goes to an employer: its CV is made better first. "Improve CV" stands under the CV of the opened role.
  const low = Boolean(item.factsWrong) || tooLow(item.atsScore, item.atsKind, item.atsLimits);
  const improve = () => choice('Improve the CV', () => openRole(item), { main: true, primary: !flagged });
  if (item.state === 'ready-to-decide') {
    // Nothing is approved before its tailored CV is there (the server refuses it), so then the next step is the CV itself.
    const atOnce = !low && takesAtOnce(item, me.email);
    return [flagged ? markGone() : null, atOnce ? choice('Approve and take', () => approveTake(item), { main: true, primary: true }) : null,
      low ? improve() : item.cvId ? choice('Approve', () => approveAs(item, {}, FILLS[item.fills]?.[0] || 'Role approved.'), { main: true, primary: !flagged && !atOnce })
      : null, ...(item.cvId ? [] : cvSteps(item, !flagged)), choice('Decline', () => openForm(item, 'Decline', () => [labelled('Why decline this role',
      el('select', { name: 'declineReason' }, el('option', { value: '', text: 'Choose a reason' }), [...Object.entries(DECLINE_REASONS), [JOB_GONE, 'The job is closed']].map(([id, text]) => el('option', { value: id, text }))))], 'Decline role', (form) => {
      const reason = form.querySelector('select').value;
      if (reason === JOB_GONE) return () => jobGone(item);
      return reason ? () => act(item, 'decide', { decision: 'decline', reason }, 'Role declined.') : 'Say why you decline this role.';
    }), { main: true })].filter(Boolean);
  }
  const all = [];
  if (flagged && me.decides && (!item.takenBy || mine || me.owner)) all.push(markGone());
  // What its form asks is answered in the box at the top of the page, for all forms of the customer at once.
  if (item.questions && forms?.asks(item.matchId) && (!item.takenBy || mine || me.owner)) all.push(choice('Answer', () => forms.show(item.candidateId), { main: true, primary: true }));
  if (low && item.state === 'ready-to-apply' && me.decides) all.push(improve());
  if (!item.takenBy) {
    all.push(choice('Take', () => (asksPosting(item) ? takeForm(item) : take(item)), { main: true, primary: !flagged && !low }));
  } else if (mine) {
    all.push(choice('Release', () => act(item, 'release', {}, 'Released.')));
  }
  if (!mine && !me.owner) return all;
  const found = clouds.get(item.matchId);
  const next = { main: mine };
  if (isLink(item.jobUrl) && wantsPack(item, me.email)) all.push({ main: true, node: outside('Open portal', item.jobUrl, !flagged && !cloudLive(found?.session)) });
  if (me.decides && cloudControls({ item, session: found?.session, holder: mine, owner: me.owner }).includes('start')) {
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
      el('textarea', { name: 'customerNote', rows: '3', maxlength: '500', value: item.questions && forms ? forms.textFor(item.matchId) : '' }))], 'Send to the customer', (form) =>
      move('waiting-customer', { askCustomer: true, customerNote: form.querySelector('textarea').value.trim() || undefined }, 'The customer has been asked.')), next));
  }
  if (item.state === 'ready-to-apply' || item.state === 'needs-person') all.push(markApplied(next));
  if (item.state === 'applied') all.push(choice('Mark reply', move('reply', {}, 'Moved to Reply.'), next));
  if (!me.decides) return all;
  if (!flagged && !DONE.includes(item.state)) all.push(markGone());
  all.push(close());
  return all;
}

// Up to three choices stand side by side. With more, the next steps stay and the rest folds under "More". A single choice is never folded.
function actionParts(item) {
  const all = choicesFor(item);
  if (!all.length) return [];
  const main = all.filter((one) => one.main);
  const long = all.length > 1 && main.length < all.length && (all.length > 3 || !main.length);
  const beside = all.filter((one) => (long ? one.main : !one.last));
  const bar = el('div', { class: 'portal-actions aq-actions' }, beside.map((one) => one.node));
  if (beside.length === all.length) return [bar];
  const kept = leftOn(item);
  const rest = el('div', { class: 'portal-actions aq-more', hidden: !kept.more }, all.filter((one) => !beside.includes(one)).map((one) => one.node));
  const more = el('button', { type: 'button', class: 'button secondary compact', 'aria-expanded': String(kept.more), text: 'More', onclick: () => unfold(!kept.more) });
  const unfold = (open) => { kept.more = open; rest.hidden = !open; more.setAttribute('aria-expanded', String(open)); if (!open) settleNews(item.matchId); };
  rest.addEventListener('keydown', (event) => { if (event.key === 'Escape') { unfold(false); more.focus(); } });
  bar.append(more);
  return [bar, rest];
}

// Cloud apply: the live session for a role this person may act on. The server gates every call (and answers 409/503 when cloud applying
// is off or no browser is connected); that message shows in the status line. The live-view link goes only into the link's href.
const cloudRun = (item, verb, done) => () => act(item, 'cloud/' + verb, {}, done);
// What the AI wrote into the form and the fact each answer comes from: to be read before anything is sent.
function aiSaid(item, said) {
  const box = el('details', { class: 'aq-said', open: readsSaid.has(item.matchId) }, el('summary', { text: plural(said.length, 'answer') + ' written by the AI' }),
    el('dl', {}, said.map(({ question, answer, proof }) => el('div', {}, el('dt', { text: question }), el('dd', { text: answer }), proof ? el('dd', { class: 'cd-ws-sub', text: 'From the facts: ' + proof }) : null))));
  box.addEventListener('toggle', () => { if (box.open) readsSaid.add(item.matchId); else readsSaid.delete(item.matchId); });
  return box;
}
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
    el('p', { class: 'cd-ws-sub aq-cloud-state', text: 'Cloud session: ' + (session.answering ? 'The AI answers what the form asks. You are asked only for what is missing.'
      : (CLOUD_STATES[session.state] || session.state) + (session.pauseReason ? ' (' + (item.questions ? 'the form asks something' : REASONS[session.pauseReason] || session.pauseReason) + ')' : '')) }),
    found.said?.length ? aiSaid(item, found.said) : null,
    showLiveView(session, mine || me.owner) && isLink(found.liveUrl) ? outside('Open live view', found.liveUrl, !session.answering && !buttons.includes('approve')) : null,
    buttons.map((name) => make[name]().node));
}

// ---------- An opened role ----------
// Its apply pack for the person who holds it, the CV with its score, why it was chosen and what happened with it. All are read when the role is opened, never for the whole list.
function insideOf(item) {
  if (item.cvId && cv.id !== item.cvId) {
    cv = { id: item.cvId, panel: cvPanel(item.cvId, { story: false, made: async (id, takenBack) => {
      tell('The CV has its new layout.' + (takenBack ? ' The role waits for a decision again.' : ''));
      await put(item.matchId, await readOne(item.matchId).catch(() => ({ ...item, cvId: id })));
    }, asked: async (takenBack) => {
      if (!takenBack) return;
      tell('A new CV was asked for. The role waits for a decision again.');
      await put(item.matchId, await readOne(item.matchId).catch(() => item));
    } }) };
  }
  if (story.id !== item.matchId) story = { id: item.matchId, panel: roleStory(item.matchId, { saved: async () => put(item.matchId, await readOne(item.matchId).catch(() => item)) }) };
  const inside = el('div', { class: 'aq-inside' }, packPanel(item),
    item.cvId ? cv.panel : el('p', { class: 'cd-ws-sub', text: 'No tailored CV yet, so there is nothing to look at.' }), story.panel);
  inside.addEventListener('keydown', (event) => {
    // A form in the panel takes its own Escape.
    if (event.key !== 'Escape' || event.defaultPrevented || event.target.closest('form')) return;
    toggleRole(item);
  });
  return inside;
}
async function readPack(item) {
  if (!wantsPack(item, me.email) || packs.has(item.matchId)) return;
  try { packs.set(item.matchId, (await api(path(item, 'pack'))).pack); } catch { /* the role is shown without it; every step says itself why it cannot be done */ }
}
async function toggleRole(item) {
  // A lane is too narrow for a CV: from the board the role opens in the list.
  if (boardMode) { boardMode = false; await openRole(item); return; }
  opened = opened === item.matchId ? null : item.matchId;
  paintRows();
  const row = rowOf(item.matchId);
  buttonNamed(row, 'Details')?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'nearest' });
  if (opened !== item.matchId) { cv = { id: null, panel: null }; story = { id: null, panel: null }; return; }
  await Promise.all([readPack(item), readCloud(item)]);
  paintRows();
}
// Shows one role in the state it is in, opened and marked, also when it stands far down in its list.
async function openRole(item) {
  if (!roleById(item.matchId)) items.unshift(item);
  focus = opened = item.matchId;
  filter = item.state;
  paint();
  rowOf(item.matchId)?.scrollIntoView({ block: 'start' });
  buttonNamed(rowOf(item.matchId), 'Details')?.focus({ preventScroll: true });
  const before = touched;
  await Promise.all([readPack(item), readCloud(item)]);
  paintRows();
  // A short page could not scroll that far before the role was opened; nobody is moved who went on by themselves.
  if (opened === item.matchId && touched === before) rowOf(item.matchId)?.scrollIntoView({ block: 'start' });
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
    item.takenBy ? (item.takenBy === me.email ? 'Taken by you' : 'Taken by ' + item.takenBy) : null, item.person && !DONE.includes(item.state) ? whoseName(item) : null,
    item.dueOn && !DONE.includes(item.state) ? 'Due ' + (dateLabel(item.dueOn) || item.dueOn) : null].filter(Boolean);
  const about = item.role + ' at ' + item.company + ' for ' + item.customer;
  const lacks = cvMissing(item), told = lacks?.step === 'paste' && item.reason === 'unreadable'; // the line beside the buttons says it already
  row.append(el('div', { class: 'aq-who' },
    el('div', { class: 'aq-head' },
      !boardMode && canChoose(item) ? el('label', { class: 'aq-tick' }, el('input', { type: 'checkbox', class: 'aq-box', checked: ticked.has(item.matchId), 'aria-label': 'Choose ' + about, onchange: (event) => {
        if (event.target.checked) ticked.add(item.matchId); else ticked.delete(item.matchId);
        paintBar();
      } })) : null,
      me.decides ? el('button', { type: 'button', class: 'crm-link aq-name', title: 'Open their jobs applied', text: item.customer, onclick: () => showJob(item) }) : el('span', { class: 'aq-name', tabindex: '-1', text: item.customer }),
      // The list and the lane already say the state. The chip says why a person or an answer is needed.
      item.questions ? chip(plural(item.questions, 'question') + ' to answer', 'warn') : item.reason && !told && !DONE.includes(item.state) ? chip(REASONS[item.reason] || item.reason, item.state === 'needs-person' ? 'warn' : 'muted') : null,
      item.answering ? chip('The AI answers its form') : null,
      item.advertClosedAt ? chip('Advert closed', 'warn') : null,
      daysAhead(item).map((mark) => chip(...mark)),
      // A role the customer applied to on their own (recorded by ApplyJet) says so.
      item.appliedBy === 'customer' ? chip('Applied by the customer', 'muted') : null,
      me.dashboards ? el('a', { class: 'aq-dash', href: customerDashboard(item.candidateId, 'applications?job=' + encodeURIComponent(item.matchId)), target: '_blank', rel: 'noopener',
        'aria-label': 'Dashboard of ' + item.customer + ', opens in a new tab', text: 'Dashboard' }) : null),
    el('p', { class: 'aq-role' }, roleOf(item), facts.map((fact) => el('span', { class: 'aq-fact', text: fact }))),
    Number.isFinite(item.fitScore) || Number.isFinite(item.atsScore) ? el('p', { class: 'aq-scores' },
      Number.isFinite(item.fitScore) ? chip('Fit ' + item.fitScore + ' of 100') : null, scoreChip(item.atsScore, item.atsKind, item.atsLimits ?? {})) : null,
    item.blocked && item.state !== 'closed' ? el('p', { class: 'aq-blocked', text: item.blocked }) : null,
    !item.blocked && ['ready-to-decide', 'ready-to-apply'].includes(item.state) && (item.factsWrong || tooLow(item.atsScore, item.atsKind, item.atsLimits)) ? el('p', { class: 'aq-note', text: item.factsWrong ? item.factsWrong + ' Ask for a new CV first.' : 'Nothing goes to an employer under ' + lowestToSend(item.atsLimits) + '. Ask for a better CV first.' }) : null,
    !item.blocked && item.state === 'ready-to-apply' && FILLS[item.fills] ? el('p', { class: 'aq-note', text: FILLS[item.fills][1] }) : null,
    item.advertClosedAt ? el('p', { class: 'aq-note', text: 'Scrape Studio saw the advert closed on ' + dateLabel(item.advertClosedAt.slice(0, 10)) + '.' }) : null,
    item.note && !(told && /^A program can.t read/.test(item.note)) && !(item.questions && forms?.asks(item.matchId)) ? el('p', { class: 'aq-note', text: 'Note: ' + datesInWords(item.note) }) : null));
  const kept = leftOn(item);
  const [bar, more] = actionParts(item);
  const open = opened === item.matchId;
  const details = el('button', { type: 'button', class: 'button secondary compact aq-details', 'aria-expanded': String(open), 'aria-label': 'Details of ' + about, text: 'Details', onclick: () => toggleRole(item) });
  const side = el('div', { class: 'aq-side' }, lacks ? el('span', { class: 'cd-ws-sub', title: lacks.said || null, text: 'No tailored CV yet' + (lacks.why ? ': ' + lacks.why : '') }) : null, details, bar);
  for (const part of [side, more, kept.forms.get(kept.form), newsLine(item.matchId), codeLine(item), cloudPanel(item), open ? insideOf(item) : null]) if (part) row.append(part);
  if (busy.has(item.matchId)) row.setAttribute('aria-busy', 'true');
  return row;
}

// Everything a row is drawn from. A row that would read the same is left alone, so nothing moves under a finger and what is open stays open.
const drawn = new Map(); // matchId -> { from, row }
const drawnFrom = (item) => JSON.stringify([{ ...item, waitedHours: waited(item.waitedHours) }, focus === item.matchId, opened === item.matchId, boardMode, leftOn(item).form, codes.get(item.matchId),
  opened === item.matchId && packs.get(item.matchId), clouds.get(item.matchId), news.get(item.matchId), Boolean(item.questions && forms?.asks(item.matchId))]);
function rowNode(item) {
  const from = drawnFrom(item);
  const last = drawn.get(item.matchId);
  if (last?.from === from) return last.row;
  if (last && last.row === pressedRow) { drawAgain = true; return last.row; } // the finger is on it: drawn when it is lifted, or the press would be lost
  const row = rowFor(item);
  drawn.set(item.matchId, { from, row });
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

// ---------- One Decline, or one person, for many ----------
const canChoose = (item) => canTick(item, me) || canGive(item);
// What is chosen in the state on screen. Decline takes those that wait for a decision and that this person may decide.
const chosen = () => [...ticked].map(roleById).filter((item) => item?.state === filter);
const toDecline = () => chosen().filter((item) => canTick(item, me)).map((item) => item.matchId);
function declineBar() {
  const why = el('select', { name: 'declineReason' }, el('option', { value: '', text: 'Choose a reason' }), Object.entries(DECLINE_REASONS).map(([id, text]) => el('option', { value: id, text })));
  const count = el('strong', { role: 'status' });
  const send = el('button', { type: 'submit', class: 'button primary compact' });
  const clear = () => { ticked.clear(); paintBar(); };
  const reason = labelled('Why decline', why);
  const gives = givesWork() ? [el('button', { type: 'button', class: 'button secondary compact', text: 'Give to', onclick: ({ currentTarget }) => giveMany(currentTarget, openGive) }), el('button', { type: 'button', class: 'button secondary compact', text: 'Due day', onclick: ({ currentTarget }) => giveMany(currentTarget, openDue) })] : [];
  const giveMany = async (button, menu) => { // what was changed is not chosen any more, what was refused stays
    const answer = await giveFrom(button, menu, chosen().filter(canGive));
    for (const { id } of answer?.changed || []) ticked.delete(id);
    paintBar();
  };
  const bar = el('form', { class: 'aq-bar g-float', 'aria-label': 'The chosen roles', hidden: true }, count, reason, send, gives,
    el('button', { type: 'button', class: 'button secondary compact', text: 'Choose all', onclick: () => {
      for (const row of parts.list.querySelectorAll('.aq-row')) { const item = roleById(row.getAttribute('data-match')); if (canChoose(item)) ticked.add(item.matchId); }
      paintBar();
    } }), el('button', { type: 'button', class: 'button secondary compact', text: 'Clear', onclick: () => { clear(); parts.list.querySelector('.aq-details')?.focus({ preventScroll: true }); } }));
  bar.addEventListener('keydown', (event) => { if (event.key === 'Escape') { clear(); parts.list.querySelector('.aq-details')?.focus({ preventScroll: true }); } });
  bar.addEventListener('submit', async (event) => {
    event.preventDefault();
    const roles = toDecline().slice(0, MANY);
    if (!why.value) { tell('Say why you decline these roles.', true); why.focus(); return; }
    if (send.disabled || !window.confirm('Decline ' + plural(roles.length, 'role') + '? They leave the queue, and nobody can take that back.')) return;
    send.disabled = true;
    const typed = bar.contains(document.activeElement); // the bar goes away, so the keyboard needs another place
    try {
      const { declined, refused } = await api(BASE + '/decline', { method: 'POST', data: { roles, reason: why.value } });
      stepTaken(declined.map((id) => roleById(id)?.candidateId));
      for (const id of roles) ticked.delete(id);
      paintBar();
      why.value = '';
      if (roles.includes(opened)) opened = null;
      const reasons = new Map();
      for (const { why: text } of refused) reasons.set(text, (reasons.get(text) || 0) + 1);
      tell('Declined ' + plural(declined.length, 'role') + '.' + (refused.length ? ' ' + plural(refused.length, 'role') + ' stayed. ' + [...reasons].map(([text, n]) => text + (n > 1 ? ' (' + n + ')' : '')).join(' ') : ''), Boolean(refused.length));
      await readQueue();
      paint();
      if (typed && bar.hidden) (parts.list.querySelector('.aq-details') || parts.box).focus({ preventScroll: true });
    } catch (error) { tell(error.message, true); }
    send.disabled = false;
  });
  return Object.assign(bar, { count, send, reason });
}
function paintBar() {
  const { bar, list } = parts;
  const all = chosen().length, n = toDecline().length;
  bar.hidden = !all || boardMode;
  if (!bar.hidden) hideNext();
  bar.reason.hidden = bar.send.hidden = !n;
  bar.count.textContent = all + ' chosen' + (n > MANY ? ', ' + MANY + ' at a time' : '');
  bar.send.textContent = 'Decline ' + plural(Math.min(n, MANY), 'role');
  for (const box of list.querySelectorAll('.aq-box')) box.checked = ticked.has(box.closest('.aq-row').getAttribute('data-match'));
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
  for (const id of ticked) if (!roleById(id) || !canChoose(roleById(id))) ticked.delete(id);
}

// The cloud session of a role this person holds, or of the opened role (the phone link) for an owner.
async function readCloud(item) {
  if (!me.decides || item.blocked || !['ready-to-apply', 'needs-person'].includes(item.state) || !(item.takenBy === me.email || (me.owner && item.matchId === opened))) { clouds.delete(item.matchId); return; }
  try { clouds.set(item.matchId, await api(path(item, 'cloud'))); } catch { clouds.delete(item.matchId); /* no session shown; Start still reports why it cannot run */ }
}
async function readClouds() {
  const mine = items.filter((item) => item.takenBy === me.email || item.matchId === opened);
  for (const id of clouds.keys()) if (!mine.some((item) => item.matchId === id)) clouds.delete(id);
  await Promise.all(mine.map(readCloud));
}

const address = (more) => BASE + '?' + new URLSearchParams(Object.entries({ customer, whose, search: search.trim(), sort: sort === 'wait' ? '' : sort, ...more }).filter(([, value]) => value !== '' && value !== 0));
// Another question (a customer, a search, an order): the first rows again, and nothing chosen or opened from the last one.
function otherwise() {
  limits.clear();
  ticked.clear();
  focus = opened = null;
}

// The questions of the forms, over the list (staff-questions.js): read when the page opens, with Refresh and after news, if the queue says there are any.
const formsPlace = el('div', { class: 'aq-asked' });
let forms = null;
let formsAsk = false;
async function readForms() {
  if (!formsAsk && !forms?.childElementCount) return;
  try {
    const { questionsBox } = await import('/staff-questions.js');
    if (!forms) formsPlace.replaceChildren(forms = questionsBox());
    await forms.read();
    if (items.some((item) => item.questions)) paintRows();
  } catch { /* the rows say how many questions a form has, and Refresh queue asks again */ }
}

// The forms on the computers of the team (staff-window.js), for who may decide. An alert opens one of them: /staff#apply-queue?live=<id>, with its page live, and ?form=<id> without.
const windowPlace = el('div', { class: 'aq-window' });
let windows = null;
function linkedForm() {
  const asked = location.hash.startsWith('#apply-queue') ? new URLSearchParams(location.hash.split('?')[1] || '') : null, id = asked?.get('live') || asked?.get('form');
  return id ? { id, live: Boolean(asked.get('live')) } : null;
}
// The link did its work: loading the page again does not open the form a second time.
const doneWith = (show) => { if (show.live) history.replaceState(history.state, '', location.pathname + location.search + '#apply-queue'); };
let formsAt = 0; // when the forms were asked for last: news comes every few seconds, and a page without a form asks again after 15 at the earliest
async function readWindows(show = null) {
  if (!me.decides) return;
  formsAt = Date.now();
  try {
    if (!windows) {
      if (!(await api('/api/staff/window')).forms.length) { if (show) { tell('This form does not wait any more. It was sent or closed.'); doneWith(show); } return; }
      const { windowBox } = await import('/staff-window.js');
      windowPlace.replaceChildren(windows ??= windowBox());
    }
    await windows.read();
    if (show) { const over = windows.show(show.id, show.live); if (over) tell(over); doneWith(show); }
  } catch { /* the queue itself says when the server is away */ }
}

// Reads what is on the screen: the first rows of every state, more of a state that shows more, and the linked or opened role when it stands
// further down. quiet: nobody asked for it (gh:changed), so a role that is in use here stays as it is and says what happened to it.
// Returns false when a newer read is on its way. What this person changed while the answer was on its way is newer than the answer: asked again.
let saves = 0;
async function readQueue({ quiet = false } = {}) {
  const [ticket, before] = [++reading, saves];
  for (const state of limits.keys()) if (!boardMode && state !== filter) limits.delete(state);
  const [first, ...more] = await Promise.all([api(address({ limit: SHOWN + 1 })), ...[...limits].map(([state, limit]) => api(address({ state, limit: Math.min(limit + 1, MOST) })))]).catch((error) => {
    // The person chosen on this device is not on the team any more.
    if (error.status !== 422 || !whose || ['mine', 'none'].includes(whose)) throw error;
    chooseWhose('');
    return [null];
  });
  if (!first) return ticket === reading ? readQueue({ quiet }) : false;
  if (ticket !== reading) return false;
  const states = [...limits.keys()];
  let fresh = [...first.items.filter((item) => !states.includes(item.state)), ...more.flatMap((answer) => answer.items)];
  const inUse = quiet ? items.filter((item) => isUsed(item)).map((item) => item.matchId) : [];
  const far = [...new Set([focus, opened, ...inUse])].filter((id) => id && !fresh.some((item) => item.matchId === id));
  const found = (await Promise.all(far.map((id) => readOne(id).catch(() => roleById(id))))).filter(Boolean);
  if (ticket !== reading) return false;
  if (before !== saves) return readQueue({ quiet });
  fresh = [...found, ...fresh];
  if (quiet && !calm()) { // somebody is working in the list: only the rows they look at say what happened, and the rest waits
    const seen = items.filter((item) => rowOf(item.matchId));
    const now = (old) => fresh.find((item) => item.matchId === old.matchId);
    for (const old of seen) if (now(old)) tellNews(old, now(old));
    // A role that is not among the first rows any more went on to another state, or others came before it: asked for, a few at most.
    await Promise.all(seen.filter((old) => !now(old)).slice(0, 5).map(async (old) => { try { tellNews(old, await readOne(old.matchId)); } catch { /* it says so later */ } }));
    laterOn();
    return false;
  }
  for (const id of inUse) {
    const old = roleById(id);
    if (!tellNews(old, fresh.find((item) => item.matchId === id))) continue;
    const place = items.filter((item) => item.state === old.state).indexOf(old);
    fresh = fresh.filter((item) => item !== old && item.matchId !== id);
    const next = fresh.filter((item) => item.state === old.state)[place];
    fresh.splice(next ? fresh.indexOf(next) : fresh.length, 0, old);
  }
  for (const id of [...news.keys()]) if (!inUse.includes(id)) news.delete(id);
  items = fresh;
  ({ counts, hands } = first);
  formsAsk = Boolean(first.questions);
  customers = first.customers || customers;
  team = first.team || team;
  if (focus && !roleById(focus)) focus = null;
  if (opened && !roleById(opened)) opened = null;
  for (const id of drawn.keys()) if (!roleById(id)) drawn.delete(id);
  readAt = Date.now();
  dropPacks();
  showCount();
  return true;
}
// The first rows of the state on screen, filled up again after roles left it.
async function fill() {
  const here = items.filter((item) => item.state === filter).length;
  if (boardMode || here >= Math.min(SHOWN, counts[filter] ?? 0)) return;
  if (await readQueue({ quiet: true }).catch(() => false)) paint();
}
async function showMore(state, all) {
  const have = items.filter((item) => item.state === state);
  const wanted = Math.min(counts[state] ?? 0, all.length + NEXT);
  const button = document.activeElement;
  if (have.length < wanted) {
    button.disabled = true;
    try {
      // A few rows again: a linked role can stand among these without being one of the first, and a role can have left the list meanwhile.
      const from = Math.max(0, have.length - 3);
      const answer = await api(address({ state, from, limit: Math.min(wanted + 1 - from, MOST) }));
      items.push(...answer.items.filter((item) => !roleById(item.matchId)));
      counts[state] = answer.counts[state];
    } catch (error) { tell(error.message, true); button.disabled = false; return; }
  }
  limits.set(state, wanted);
  paintRows();
  // The keyboard goes on at the first row that was hidden.
  const next = items.filter((item) => item.state === state)[all.length];
  rowOf(next?.matchId)?.querySelector('.aq-name')?.focus();
}

// ---------- What others change (gh:changed) ----------
let touched = 0; // when somebody last moved, pressed or typed in the list
let pressed = false;
let pressedRow = null; // the role under the finger or the mouse button
let drawAgain = false;
let later = 0;
const QUIET = 1500;
const calm = () => !pressed && Date.now() - touched > QUIET && !document.querySelector('dialog[open]') && parts.customer.opener.getAttribute('aria-expanded') !== 'true';
// A role with an open form or an open "More", or whose CV panel has the keyboard in a box, is not taken away from the person who works in it.
function isUsed(item) {
  const kept = left.get(item.matchId);
  if (kept?.form || kept?.more || busy.has(item.matchId)) return true;
  const active = document.activeElement;
  return Boolean(active && active.type !== 'checkbox' && ['TEXTAREA', 'SELECT', 'INPUT'].includes(active.tagName) && rowOf(item.matchId)?.contains(active));
}
const newsLine = (id) => (news.has(id) ? el('p', { class: 'aq-news', role: 'status', text: news.get(id) }) : null);
// Says on the row what somebody else did with its role, without drawing the row again. False when nothing happened to it.
function tellNews(old, now) {
  const text = newsOf(old, now, me.email, LABELS);
  if (!text) return false;
  if (news.get(old.matchId) === text) return true;
  news.set(old.matchId, text);
  const row = rowOf(old.matchId);
  row?.querySelector('.aq-news')?.remove();
  row?.append(newsLine(old.matchId));
  if (drawn.has(old.matchId)) drawn.get(old.matchId).from = drawnFrom(old);
  return true;
}
// The form or "More" is closed: now the row may show the role as it is.
async function settleNews(id) {
  if (!news.has(id)) return;
  try { await put(id, await readOne(id)); } catch { /* the next change, or Refresh, brings it */ }
}
function laterOn() {
  clearTimeout(later);
  later = setTimeout(() => (calm() ? follow() : laterOn()), QUIET);
}
const onScreen = () => Boolean(parts && !document.hidden && root.closest('.s-view')?.classList.contains('is-active'));
async function follow() {
  try {
    // Not looked at: the number in the menu is enough, and the queue is read when somebody comes back to it.
    if (!onScreen()) { readAt = 0; await readCount(); return; }
    if (await readQueue({ quiet: true })) paint();
    readForms();
  } catch { /* nobody asked for it; the next change tries again */ }
}

// ---------- The list ----------
// Puts rows into a list without moving the ones that stay: what is not touched keeps the keyboard and its place.
function arrange(box, wanted) {
  for (const old of [...box.children]) if (!wanted.includes(old)) old.remove();
  wanted.forEach((node, at) => { if (box.children[at] !== node) box.insertBefore(node, box.children[at] || null); });
}
const lanes = new Map(); // state -> { box, count, list, foot }
function laneOf(state) {
  if (!lanes.has(state)) {
    const count = el('span', { class: 'crm-col-count' });
    const [list, foot] = [el('ul', { class: 'aq-list' }), el('div', { class: 'aq-foot' })];
    lanes.set(state, { count, list, foot, plain: el('div', {}), lane: el('section', { class: 'harbour-lane', 'aria-labelledby': 'aq-lane-' + state }, el('h3', { id: 'aq-lane-' + state }, LABELS[state], count)) });
  }
  return lanes.get(state);
}
const asked = () => Boolean(search.trim() || customer || whose);
function chooseWhose(next) {
  whose = next;
  remember('gh-aq-whose', next);
}
// One state: its first rows and "Show more". When a search finds nothing here, it says where the roles are.
function paintLane(state) {
  const { count, list, foot, plain, lane } = laneOf(state);
  const box = boardMode ? lane : plain;
  if (list.parentElement !== box) box.append(list, foot);
  const rows = items.filter((item) => item.state === state);
  const total = Math.max(counts[state] ?? 0, rows.length);
  const usual = boardMode ? SHOWN_IN_LANE : SHOWN;
  const limit = limits.get(state) ?? usual;
  // Hiding a single row saves no space, so a list one row over the limit shows in full.
  const shown = total <= limit + 1 ? rows : rows.slice(0, limit);
  const linked = focus && rows.find((item) => item.matchId === focus);
  if (linked && !shown.includes(linked)) shown.unshift(linked);
  count.textContent = numberOf(total);
  const others = !rows.length && asked() && !boardMode ? STATES.filter((other) => counts[other]) : [];
  arrange(list, rows.length ? shown.map(rowNode) : [el('li', { class: 'empty' }, asked() ? 'No matching roles in ' + LABELS[state] + '.' : 'No roles in ' + LABELS[state] + '.',
    others.length ? ' Found in ' : null, others.map((other) => el('button', { type: 'button', class: 'crm-link', text: LABELS[other] + ' ' + numberOf(counts[other]), onclick: () => showState(other) })))]);
  const rest = total - shown.length;
  foot.replaceChildren(...[rest > 0 ? el('button', { type: 'button', class: 'button secondary gh-more', text: rest <= NEXT && total <= COUNTED ? 'Show all ' + total : 'Show ' + NEXT + ' more', onclick: () => showMore(state, shown) }) : null,
    limits.has(state) && shown.length > usual ? el('button', { type: 'button', class: 'button secondary gh-more', text: 'Show fewer', onclick: () => {
      limits.delete(state);
      paintRows();
      list.querySelector('.aq-name')?.focus();
    } }) : null, rest > NEXT ? el('span', { class: 'cd-ws-sub', text: shown.length + ' of ' + numberOf(total) + ' shown' }) : null].filter(Boolean));
  return box;
}
function drawRows() {
  arrange(parts.list, (boardMode ? STATES : [filter]).map(paintLane));
}
// Drawing the rows again takes the pressed button away. The keyboard then goes on in the same row, or in the one that took its place.
function paintRows() {
  const { list } = parts;
  const active = document.activeElement;
  const row = active && list.contains(active) ? active.closest('.aq-row') : null;
  const id = row?.getAttribute('data-match');
  const place = row ? [...list.querySelectorAll('.aq-row')].indexOf(row) : 0;
  drawRows();
  paintBar();
  if (!row || (list.contains(active) && document.activeElement === active)) return; // the row stayed as it was
  if (list.contains(active)) { active.focus({ preventScroll: true }); return; } // a form that was kept
  const rows = [...list.querySelectorAll('.aq-row')];
  const same = rowOf(id);
  const next = same || rows[Math.min(place, rows.length - 1)];
  ((same && buttonNamed(same, active.textContent)) || next?.querySelector('.aq-name') || parts.box)?.focus({ preventScroll: true });
}

function paint() {
  const { chips, list, box, toggle } = parts;
  if (box.value !== search) box.value = search;
  if (parts.sort.value !== sort) parts.sort.value = sort;
  parts.customer.fill(customer);
  const people = [['', 'Everybody'], ['mine', 'Mine'], ['none', 'Without a person'], ...team.filter((email) => email !== me.email).map((email) => [email, workName(email)])];
  if (parts.whose.children.length !== people.length || people.some(([value], at) => parts.whose.children[at].getAttribute('value') !== value)) parts.whose.replaceChildren(...people.map(([value, text]) => el('option', { value, text })));
  parts.whose.value = whose;
  parts.count();
  chips.hidden = boardMode;
  for (const button of chips.querySelectorAll('button')) {
    const state = button.getAttribute('data-state');
    button.textContent = LABELS[state] + ' ' + numberOf(counts[state] ?? 0);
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
function showState(state) {
  filter = state;
  limits.delete(state);
  tell('');
  paint();
}
// Asks the server again for another customer, search or order. The old rows stay until the answer is here.
async function askAgain() {
  tell('');
  otherwise();
  paintBar();
  parts.list.setAttribute('aria-busy', 'true');
  try {
    if (!await readQueue()) return;
    paint();
    await readClouds();
    paintRows();
  } catch (error) { tell(error.message, true); }
  parts.list.removeAttribute('aria-busy');
}

// The parts that stay: only their contents change, so a search being typed and the message line survive a refresh.
function frame() {
  let typing = 0;
  const box = el('input', { type: 'search', maxlength: 120, value: search, oninput: () => {
    search = box.value;
    clearTimeout(typing);
    typing = setTimeout(askAgain, 250);
  } });
  const customerBox = pick('Customer', 'aq-customer', { empty: 'All customers', choices: () => customers.map(({ id, name, open }) => ({ value: id, label: name, more: open ? open + ' to do' : '' })) });
  customerBox.field.addEventListener('change', () => { if (customer !== customerBox.field.value) { customer = customerBox.field.value; askAgain(); } });
  const order = el('select', { name: 'aq-sort', onchange: () => { sort = order.value; askAgain(); } }, Object.entries(SORTS).map(([id, text]) => el('option', { value: id, text })));
  const whoseBox = el('select', { name: 'aq-whose', onchange: () => { chooseWhose(whoseBox.value); askAgain(); } });
  const chips = el('div', { class: 'crm-seg aq-chips', role: 'group', 'aria-label': 'Show roles in state' }, STATES.map((state) =>
    el('button', { type: 'button', 'aria-pressed': 'false', 'data-state': state, text: LABELS[state], onclick: () => showState(state) })));
  const toggle = el('div', { class: 'crm-seg harbour-board-toggle', role: 'group', 'aria-label': 'Apply queue layout' },
    ['List', 'Board'].map((label) => el('button', { type: 'button', text: label, 'aria-pressed': 'false', onclick: () => { boardMode = label === 'Board'; limits.clear(); opened = null; tell(''); paint(); } })));
  const list = el('div', { class: 'aq-list-wrap', role: 'region', 'aria-label': 'Apply queue roles' }, el('p', { class: 'cd-ws-sub', text: 'Loading the queue…' }));
  for (const type of ['pointermove', 'pointerdown', 'wheel', 'keydown']) list.addEventListener(type, ({ target }) => { touched = Date.now(); if (type === 'pointerdown') { pressed = true; pressedRow = target.closest?.('.aq-row') ?? null; } }, { passive: true });
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => {
    pressed = false;
    pressedRow = null;
    if (drawAgain) setTimeout(() => { drawAgain = false; paintRows(); }); // after the click that comes with it
  });
  // Up and down go from role to role, and Enter opens the one the keyboard is on (its Details button has the focus). In a box, in the CV and in
  // the pack the arrows keep their own work.
  list.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target.closest('.aq-inside, .aq-form, select, textarea')) return;
    const rows = [...list.querySelectorAll('.aq-row')];
    const at = rows.indexOf(event.target.closest('.aq-row'));
    const next = rows[at + step];
    if (at < 0 || !next) return;
    event.preventDefault();
    next.querySelector('.aq-details').focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
  });
  parts = { box, chips, toggle, list, customer: customerBox, sort: order, whose: whoseBox, bar: declineBar(), next: el('div', { class: 'wk-bar aq-next g-float', hidden: true }), status: el('p', { class: 'portal-feedback aq-status', role: 'status', 'aria-live': 'polite', hidden: true }) };
  const toolbar = el('div', { class: 'aq-toolbar' }, toggle, el('label', { class: 'crm-grow' }, 'Search the apply queue', box), customerBox, labelled('Whose', whoseBox), labelled('Sort by', order));
  parts.count = foldFilters(toolbar, () => [customer, whose].filter(Boolean).length);
  return el('div', { class: 'aq-host' }, toolbar, chips, parts.status, parts.list, parts.bar, parts.next);
}

async function reload() {
  if (!await readQueue()) return;
  paint();
  readForms();
  readWindows();
  await Promise.all([readClouds(), opened ? readPack(roleById(opened)) : null]);
  paintRows();
}

// Shows one state or one role: the owner's email link (/staff#apply-queue?match=<id>) and the gh:apply-queue event. A role is shown in the
// state it is in now, marked. narrow: also search for its company, so it is not lost in a long list.
async function show({ state, match, narrow = false }) {
  const item = match ? await readOne(match) : null;
  const words = narrow && item ? item.company : '';
  const again = search !== words || customer !== '';
  [search, customer] = [words, ''];
  if (item) {
    if (again) otherwise();
    const old = roleById(match);
    if (old) items[items.indexOf(old)] = item; else items.unshift(item);
    if (old?.state !== item.state) readAt = 0; // it moved, or it came in after the queue was read: the numbers are old too
    [focus, opened, filter] = [match, match, item.state];
    boardMode = false;
  } else {
    [focus, opened] = [null, null];
    if (STATES.includes(state)) filter = state;
  }
  if (again || (match && !item) || Date.now() - readAt > STALE) await readQueue();
  return Boolean(match && !item);
}
async function paintLinked(gone) {
  paint();
  tell(gone ? 'This role is no longer in the Apply queue.' : '', gone);
  whenShown(() => (parts.list.querySelector('.is-focus') || (linkedCustomer() && parts.list.querySelector('.aq-row')))?.scrollIntoView({ block: 'center' }));
  await Promise.all([readClouds(), opened ? readPack(roleById(opened)) : null]);
  paintRows();
  // What was pressed to come here is gone: the keyboard goes on at the role, not at the top of the page.
  if (document.activeElement === document.body && onScreen()) parts.list.querySelector('.is-focus .aq-details')?.focus({ preventScroll: true });
}
const linkedRole = () => new URLSearchParams(location.hash.split('?')[1] || '').get('match');
// The roles of one customer: /staff#apply-queue?customer=<id>, from the ApplyJet window. Where something is to be decided, or else where the work is.
const linkedCustomer = () => (location.hash.startsWith('#apply-queue') ? new URLSearchParams(location.hash.split('?')[1] || '').get('customer') : null);
async function showCustomer(id) {
  otherwise();
  [search, customer, boardMode] = ['', id, false];
  chooseWhose('');
  if (await readQueue()) filter = STATES.includes('ready-to-decide') && counts['ready-to-decide'] ? 'ready-to-decide' : firstState(items, counts, me.email, STATES);
}

whenStaffReady((session) => {
  if (!root || !session.can.has('apply')) return;
  me = { email: session.email, owner: session.role === 'owner', dashboards: session.can.has('audit'), decides: session.can.has('ops') };
  if (!me.decides) STATES = TO_APPLY;
  // The number alone is read at once, for the menu. The roles wait until the tab is opened.
  readCount(true).catch(() => {});
  const started = new Promise((resolve) => whenViewOpens(root, resolve)).then(async () => {
    const refresh = () => { tell(''); return reload().catch((error) => tell(error.message, true)); };
    root.replaceChildren(el('h2', { text: 'Apply queue' }, helpButton('apply-queue')),
      el('button', { type: 'button', class: 'button secondary lk-refresh', text: 'Refresh queue', onclick: refresh }), formsPlace, windowPlace, frame(), ...(me.decides ? [resultsPanel()] : []));
    try {
      const gone = linkedRole() ? await show({ match: linkedRole() }) : false;
      if (linkedCustomer()) await showCustomer(linkedCustomer());
      else if (!linkedRole() || !readAt) await readQueue();
      if (!focus && !linkedCustomer()) filter = firstState(items, counts, me.email, STATES); // a link, or the state another page asks for, comes after this and wins
      paintLinked(gone).catch(() => {});
      readForms();
      await readWindows(linkedForm());
    } catch (error) {
      parts.list.replaceChildren();
      tell(error.message + ' Press Refresh queue.', true);
    }
  });
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#apply-queue')) return;
    const match = linkedRole();
    started.then(async () => {
      // The plain tab address changes neither state nor role: another part of the page may just have asked for one. It only reads
      // the queue again when the numbers on screen are old.
      if (linkedForm()) return readWindows(linkedForm());
      if (linkedCustomer()) { await showCustomer(linkedCustomer()); return paintLinked(false); }
      if (!match) { if (Date.now() - readAt > STALE) await reload(); return; }
      await paintLinked(await show({ match }));
    }).catch((error) => tell(error.message + ' Press Refresh queue.', true)); // the roles on screen are old, so that is said
  });
  // Another part of Operations opens the queue at a state, at one role, or at the roles of one person: detail { state, match, whose }, match is the role's id.
  window.addEventListener('gh:apply-queue', (event) => {
    const { state, match, whose: person } = event.detail || {};
    if (!match && !person && !STATES.includes(state)) return;
    started.then(async () => {
      if (!match && whose !== (person || '')) { chooseWhose(person || ''); readAt = 0; }
      const gone = await show({ state, match: match ? String(match) : null, narrow: true });
      whenShown(() => root.scrollIntoView({ block: 'start' }));
      await paintLinked(gone);
    }).catch(() => {});
  });
  // Somebody changed something (dist/live.js): a role, a CV or a run. The server is asked once, and only what reads differently is drawn.
  window.addEventListener('gh:changed', (event) => {
    const { all, changes = [] } = event.detail || {};
    // Somebody who only applies hears that work moved, and not whose.
    if (all || changes.some(({ area }) => FOLLOWED.includes(area) || (area === 'work' && !me.decides))) follow();
    else { const work = changes.filter(({ area, customer: id }) => area === 'work' && id).map(({ customer: id }) => id); if (work.length) followWork(work); }
  });
  window.addEventListener('gh:work-changed', ({ detail }) => given(detail));
  // The first form on a computer shows by itself. After that the box reads its own news.
  window.addEventListener('gh:live', () => { if (!windows && onScreen()) started.then(() => (Date.now() - formsAt < 14500 ? null : readWindows())); });
  // Saved by this person in the customer's window or on another screen: dist/live.js leaves that out, so the queue asks here.
  window.addEventListener('gh:customer-changed', ({ detail }) => { if (!detail.live && !ownStep) follow(); });
});
