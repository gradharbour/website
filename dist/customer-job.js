// One role, the same everywhere on the dashboard: the words for each step, its line in a list, and the sheet with everything about it. The
// customer sees the job, where it stands, what was sent and what the employer said. How our team works on it stays with the team.
import { api, own, tell, viewing } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { chip, el, go, have, moment, read, sure, time, toast, use, zone } from '/customer-kit.js';
import { dublinDay, listState, strip, timeline } from '/timeline.js';

// The steps in their order, as the server counts them (PROGRESS_REACH): a later step also counts as the earlier ones.
export const ORDER = ['shortlisted', 'approved', 'submitted', 'reply', 'interview', 'offer'];
// What the customer reads for each step: the word, its colour, and one plain sentence.
export const STAGE = {
  shortlisted: ['Being prepared', 'info', 'Our team is preparing this application.'],
  approved: ['Being prepared', 'info', 'Our team is preparing this application.'],
  submitted: ['Applied', 'info', 'We applied for this role for you.'],
  unconfirmed: ['Not confirmed yet', 'muted', 'We sent your application by email. The employer has not confirmed it yet.'],
  reply: ['Employer replied', 'good', 'The employer replied to this application.'],
  interview: ['Interview', 'warn', 'This application reached the interview stage.'],
  offer: ['Offer', 'good', 'The employer made you an offer.'],
  rejected: ['Unsuccessful', 'bad', 'The employer did not go ahead with this application.'],
  withdrawn: ['Withdrawn', 'muted', 'This application was withdrawn.'],
  stopped: ['Stopped by you', 'muted', 'You stopped this role, so we do not apply for it.'],
  closed: ['Closed', 'muted', 'The employer closed this job before we could apply. Nothing is needed from you.'],
  declined: ['Skipped', 'muted', 'We do not apply for this role.'],
};
// The status to show. A role that the customer stopped is saved as declined, like one the team did not choose.
export const stageOf = (item) => (item.stage === 'declined' && item.stoppedByCustomer ? 'stopped' : item.stage === 'submitted' && item.unconfirmed ? 'unconfirmed' : item.stage);
export const stageChip = (item) => chip(...(STAGE[stageOf(item)] || [item.stage, 'muted']).slice(0, 2));
export const applied = (item) => item.timeline.some((step) => step.stage === 'submitted');
export const lastDate = (item) => item.timeline.reduce((latest, step) => (step.date > latest ? step.date : latest), '');

// The first moment a role reached a step or a later one (an interview counts as an employer reply), or null.
export function firstReach(item, stage) {
  const from = ORDER.indexOf(stage);
  const dates = item.timeline.filter((step) => step.date && ORDER.indexOf(step.stage) >= from).map((step) => Date.parse(step.date)).filter(Number.isFinite);
  return dates.length ? Math.min(...dates) : null;
}

// One dated step in words. What the employer wrote says more than the name of the step: "Interview invitation", "Application received".
export function stepText(item, step) {
  if (step.stage === 'shortlisted') return 'Role found';
  const note = step.note && step.note !== step.stage ? step.note[0].toUpperCase() + step.note.slice(1) : '';
  if (step.stage === 'submitted') return note || (item.appliedBy === 'customer' ? 'Applied by you' : 'Applied');
  return note || STAGE[step.stage === 'declined' && item.stoppedByCustomer ? 'stopped' : step.stage]?.[0] || step.stage;
}

// What the employer wrote and what our team noted about it on the same day is one thing. It is told once, in the employer's words.
const SAID = { interview: 'Interview invitation', offer: 'Offer', rejected: 'Not progressing' };
export function stepsOf(item) {
  const told = item.timeline.map((step) => ({ step, text: stepText(item, step), day: dublinDay(step.date) }));
  // Only the bare step goes: "Interview rescheduled" is news of its own. Two messages with the same name are two when their subjects or senders differ;
  // of two that are one, the line that says more stays.
  const bare = (one) => one.text === STAGE[one.step.stage]?.[0];
  const words = ({ step }) => (step.subject ? 2 : 0) + (step.sender ? 1 : 0);
  const same = (other, one, key) => !one.step[key] || one.step[key] === other.step[key];
  const covers = (other, at, one, index) => same(other, one, 'subject') && same(other, one, 'sender') && (words(other) === words(one) ? at < index : words(other) > words(one));
  return told.filter((one, index) => !told.some((other, at) => other.day === one.day && (other.text === one.text ? covers(other, at, one, index) : bare(one) && other.text === SAID[one.step.stage])))
    .map(({ step }) => step);
}

const place = (item) => [item.company, item.location].filter(Boolean).join(' · ');

// A role as one line. open: what a click does, by default the sheet with everything about the role.
export function jobRow(item, open = (event) => jobSheet(item, { opener: event.currentTarget })) {
  return el('li', {}, el('button', { type: 'button', class: 'cp-row', 'data-job': item.id, onclick: open },
    el('span', { class: 'cp-mono', 'aria-hidden': 'true', text: (item.company.match(/[\p{L}\p{N}]/u)?.[0] || '·').toUpperCase() }),
    el('span', { class: 'cp-row-main' }, el('strong', { text: item.role }), el('span', { text: place(item) })),
    el('span', { class: 'cp-row-end' }, stageChip(item), time(lastDate(item))), go()));
}

// ---------- Whether we work on it ----------
// Paused, stopped or without a running service nobody acts, so no sentence may say that we do. Before the details are here it says nothing else.
function working() {
  const details = have('details');
  const services = have('progress')?.services || [];
  return !details || (!details.deletion && details.service.mode === 'active' && services.some((item) => item.state === 'active' && ['application-support', 'job-search'].includes(item.service)));
}
const ENDED = ['rejected', 'withdrawn', 'declined', 'closed'];
const PREPARING = ['shortlisted', 'approved'];
const ended = (item) => ENDED.includes(item.stage);
const TESTS = ['assessment']; // the kind of message in which the employer sets a test
const REFUSALS = ['rejection', 'rejected']; // and says no, also before our team set the status
const INVITES = ['interview', 'interview-rescheduled'];
const newest = (item) => item.timeline.filter((step) => step.kind).at(-1);
const refused = (item) => REFUSALS.includes(newest(item)?.kind);
const stands = (item) => item.interview && item.interview.state !== 'cancelled' && !ended(item) && !refused(item);
const HOUR = 3600000; // an interview without a known end counts as over after this time
// It is still to come or runs now: somebody who is late still finds the link of the call.
export const ahead = (item) => stands(item) && (Date.parse(item.interview.end) || Date.parse(item.interview.start) + HOUR) > Date.now();
// The interview step is reached and the interview is not over: a time that is still to come, or none known yet. A second invitation counts again.
export const toPrepare = (item) => item.stage === 'interview' && !refused(item) && (item.interview ? ahead(item) || invitedAgain(item) : true);
const after = (item) => Boolean(item.interview) && dublinDay(newest(item)?.date || item.interview.start) > dublinDay(item.interview.start);
const invitedAgain = (item) => after(item) && INVITES.includes(newest(item).kind);

// What happens next, in one sentence. ask: the words at its end that open a message to us about this role.
export function nextText(item) {
  const on = working();
  const others = on ? ' Work on your other roles goes on.' : '';
  if (ended(item)) return { text: (STAGE[stageOf(item)]?.[2] || 'This one is finished.') + others };
  if (refused(item)) return { text: STAGE.rejected[2] + others };
  if (item.stage === 'offer') return { text: 'Congratulations. ', ask: 'Talk to us before you answer, if you like.' };
  if (ahead(item)) {
    const { start, timeZone } = item.interview;
    return { text: 'Your interview is on ' + moment(start, timeZone) + (moment(start) === moment(start, timeZone) ? '' : ', ' + zone(timeZone)) + '.' };
  }
  // What the employer wrote after the interview says more than the interview.
  if (stands(item) && !after(item)) return { text: 'We wait for the result. How did it go? ', ask: 'Tell us.' };
  if (TESTS.includes(newest(item)?.kind)) return { text: 'The employer asks you to take a test. Check your email for the link.' };
  if (item.interview?.state === 'cancelled') return { text: 'The employer cancelled the interview.' + (on ? ' We tell you if they name a new day.' : '') };
  if (PREPARING.includes(item.stage)) return { text: on ? 'We are preparing this application.' : 'We are not working on this application right now. ', ask: on ? '' : 'Ask us about it.' };
  if (item.stage === 'interview' && (!after(item) || invitedAgain(item))) return { text: 'The employer wants to talk to you. Check your email for the day and time.' };
  if (['reply', 'interview'].includes(item.stage)) return { text: on ? 'We read the message and tell you if you need to do something.' : 'The employer replied. Check your email for the message.' };
  if (item.unconfirmed) return { text: STAGE.unconfirmed[2] };
  if (item.appliedBy === 'customer') return { text: 'You applied for this role yourself.' };
  return { text: on ? 'We watch for an answer.' : 'We applied for this role for you.' };
}

// ---------- Its steps and its history ----------
// The steps it reached and the ones that can still come. An interview that never was is left out when an offer came without one.
const STRIP = [['shortlisted', 'Preparing'], ['submitted', 'Applied'], ['reply', 'Reply'], ['interview', 'Interview'], ['offer', 'Offer']];
export function stripOf(item) {
  const most = Math.max(...item.timeline.map((step) => ORDER.indexOf(step.stage)));
  const over = ended(item);
  const steps = STRIP.map(([stage, label]) => {
    const at = ORDER.indexOf(stage);
    const next = ORDER[at + (stage === 'shortlisted' ? 2 : 1)]; // 'approved' is no step of its own
    const now = !over && most >= at && !(next && most >= ORDER.indexOf(next));
    return { stage, label, state: now ? 'now' : most >= at ? 'done' : 'todo' };
  }).filter((step) => step.stage !== 'interview' || step.state !== 'done' || item.timeline.some((one) => one.stage === 'interview'));
  if (over) steps.push({ label: STAGE[stageOf(item)][0], state: 'end' });
  return steps;
}

const TONE = { good: 'good', bad: 'bad', warn: 'warn' };
// "Tue 5 Jan, 14:00 to 14:30". The day is said once.
function span({ start, end, timeZone }) {
  const [from, to] = [start, end].map((at) => at && moment(at, timeZone));
  const cut = from.lastIndexOf(', ');
  return to ? from + ' to ' + (to.startsWith(from.slice(0, cut + 2)) ? to.slice(cut + 2) : to) : from;
}
function entriesOf(item) {
  const list = stepsOf(item).map((step) => ({ at: step.date, kind: step.stage === 'submitted' ? '' : TONE[STAGE[step.stage]?.[1]], title: stepText(item, step),
    text: step.subject ? '“' + step.subject + '”' : '', who: step.sender }));
  if (ahead(item)) {
    const { start, timeZone } = item.interview;
    const irish = timeZone === 'Europe/Dublin';
    list.push({ at: start, timed: irish, next: true, title: 'Your interview', text: irish ? '' : span(item.interview) + ', ' + zone(timeZone),
      day: irish ? undefined : new Date(start).toLocaleDateString('en-CA', { timeZone }) });
  }
  return list;
}

// ---------- The sheet ----------
// The role whose sheet is open: { item, opener, back, content, list, reading }. Its address is #applications?job=<id>, so the browser's Back closes
// it, a reload opens it again, and an email can lead to it. Newer data is drawn into the open sheet, and the reader keeps the place.
let open = null;
let leaving = false; // the address is on its way back
let keyboard = null; // where the keyboard goes when it is there: the browser takes the focus away as it moves back
addEventListener('popstate', () => { leaving = false; });
addEventListener('hashchange', () => {
  const to = keyboard;
  keyboard = null;
  if (to) setTimeout(() => { if (document.activeElement === document.body) to.focus({ preventScroll: true }); });
});
export const roleIsOpen = (id) => Boolean(open) && (!id || open.item.id === id);
export const roleInAddress = () => {
  const [name, query] = location.hash.slice(1).split('?');
  return name === 'applications' && !leaving ? new URLSearchParams(query).get('job') || '' : '';
};
const addressOf = (id) => '#applications?job=' + encodeURIComponent(id);
const pushed = () => Boolean(history.state?.role);
function enter(id) {
  if (roleInAddress() === id) return;
  history[pushed() ? 'replaceState' : 'pushState']({ role: true }, '', addressOf(id));
}
function leave() {
  if (!roleInAddress()) return;
  if (pushed()) { leaving = true; history.back(); }
  else history.replaceState(null, '', '#applications');
}
// The address went back by itself: the list the role was opened from, or the page.
export function closeRole() {
  if (!open) return;
  const { back } = open;
  if (back) { drop(); back.open(); } else { closeSheet(); }
}
function drop() {
  open?.content.parentElement.classList.remove('is-reading');
  open = null;
}
function closed() {
  if (!open) return;
  const { item, opener } = open;
  drop();
  // The list may have been drawn anew meanwhile: the keyboard goes to the same role in it.
  const to = opener?.isConnected ? opener : [...document.querySelectorAll('[data-job]')].find((row) => row.dataset.job === item.id && row.checkVisibility());
  to?.focus({ preventScroll: true });
  leave();
  if (leaving) keyboard = to;
}
// A link inside the sheet leads to another part of the page: the sheet goes, and Back from there comes to the tab that lies under it.
function away() {
  drop();
  if (roleInAddress()) history.replaceState(null, '', '#' + document.querySelector('[data-view]:not([hidden])').id);
  closeSheet();
}

const https = (url) => /^https:\/\//.test(url || '');

function nextPart(item) {
  const { text, ask } = nextText(item);
  return el('div', { class: 'cp-lead', 'data-part': 'next' }, strip(stripOf(item), { label: 'Where it stands' }),
    el('p', { class: 'cp-next' }, text, ask ? (viewing ? ask : el('a', { href: '#support?job=' + encodeURIComponent(item.id), text: ask, onclick: away })) : null));
}

function interviewPart(item) {
  const { id, interview } = item;
  if (!interview || (!ahead(item) && interview.state !== 'cancelled' && Date.parse(interview.start) > Date.now())) return null; // refused before it took place
  const { start, timeZone, format, location, link, state } = interview;
  const cancelled = state === 'cancelled';
  const coming = ahead(item);
  const role = encodeURIComponent(id);
  return el('section', { class: 'cp-box', 'data-part': 'interview' }, el('h3', { text: cancelled ? 'Interview cancelled' : coming ? (state === 'moved' ? 'Your interview, at a new time' : 'Your interview') : 'Interview' }),
    el('p', { class: 'cp-big' + (cancelled ? ' is-off' : ''), text: span(interview) }),
    el('p', { text: [zone(timeZone), format, location].filter(Boolean).join(' · ') }),
    cancelled || moment(start) === moment(start, timeZone) ? null : el('p', { text: moment(start) + ' in Irish time' }),
    interview.with ? el('p', { text: 'With ' + interview.with }) : null,
    coming ? el('div', { class: 'cp-actions' },
      el('a', { class: 'button secondary compact', href: own('/api/application-service/' + role + '/interview.ics'), text: 'Add to calendar' }),
      https(link) ? el('a', { class: 'button secondary compact', href: link, target: '_blank', rel: 'noopener noreferrer', text: 'Open the call link' }) : null,
      viewing ? null : el('a', { class: 'button secondary compact', href: '#book?job=' + role, text: 'Book a 1-on-1', onclick: away })) : null);
}

// The page our team made for this interview. It comes with the text of the paper (readPaper).
const PREPARE = 'Prepare for your interview';
function preparePart(item) {
  if (!item.prepared) return null;
  const href = own('/api/application-service/' + encodeURIComponent(item.id) + '/interview-prep');
  return el('section', { class: 'cp-box', 'data-part': 'prepare' }, el('h3', { text: PREPARE }), el('p', { text: 'Questions they may ask, examples from your own experience and what to ask them.' }),
    el('div', { class: 'cp-actions' }, el('button', { type: 'button', class: 'button secondary compact', 'data-paper': PREPARE, text: 'Open the page', onclick: () => readPaper({ label: PREPARE, href, words: true }) })));
}

// What we sent. The CV and the letter are read here; a page of somebody else opens in its own tab.
function papersPart(item) {
  const id = encodeURIComponent(item.id);
  const byYou = item.appliedBy === 'customer';
  const read = (label, href, how = {}) => el('li', {}, el('button', { type: 'button', class: 'cp-line', 'data-paper': label, onclick: () => readPaper({ label, href, ...how }) }, el('span', { text: label }), go()));
  const outside = (label, href) => el('li', {}, el('a', { class: 'cp-line', href, target: '_blank', rel: 'noopener noreferrer' },
    el('span', { text: label }), el('span', { class: 'c-sr', text: ' (opens in a new tab)' }), el('span', { class: 'cp-go is-out', 'aria-hidden': 'true', text: '↗' })));
  const rows = [
    item.cvId && read(byYou ? 'The CV you sent' : 'The CV we sent', own('/api/cv/' + encodeURIComponent(item.cvId))),
    item.cover && read('The cover letter we sent', own('/api/application-service/' + id + '/cover'), { words: true }),
    https(item.proofUrl) && outside('Confirmation', item.proofUrl),
    https(item.url) && outside('Job advert', item.url),
    item.prep && !item.prepared && read('Interview preparation', own('/api/application-service/' + id + '/interview-prep'), { words: true }),
  ].filter(Boolean);
  if (!rows.length) return null;
  return el('section', { 'data-part': 'papers' }, el('h3', { text: !applied(item) ? 'The job' : byYou ? 'What you sent' : 'What we sent' }), el('ul', { class: 'cp-lines' }, rows));
}

// The reading view: one paper in the place of the role, with "Download" beside it. The CV is drawn by a file of its own, loaded now.
async function readPaper({ label, href, words = false }) {
  const mine = open;
  const { content } = mine;
  const sheet = content.parentElement;
  mine.reading = label;
  mine.top = sheet.scrollTop;
  const back = el('button', { type: 'button', class: 'cp-back', text: '‹ Back to the role', onclick: () => {
    mine.reading = null;
    draw();
    sheet.scrollTop = mine.top;
    content.querySelector('[data-paper="' + label + '"]')?.focus({ preventScroll: true });
  } });
  const box = el('div', { class: words ? 'cp-letter' : 'cp-pages' }, el('p', { class: 'cp-small', role: 'status', text: 'Loading…' }));
  sheet.classList.add('is-reading');
  content.replaceChildren(back, el('div', { class: 'cp-read-head' }, el('h3', { text: label }), el('a', { class: 'button secondary compact', href, download: '', text: 'Download' })), box);
  sheet.scrollTop = 0;
  back.focus({ preventScroll: true });
  if (!words) {
    try { await (await import('/cv-pages.js')).cvPages(href, box, label); } catch { box.replaceChildren(el('p', { class: 'cp-small', role: 'alert', text: 'The CV could not be shown here. Use Download instead.' })); }
    return;
  }
  try {
    const response = await fetch(href, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('missing');
    const text = (await response.text()).trim();
    // The page for the interview: a title, and then blocks with a heading and one point in a line.
    const [title, ...parts] = text.split('\n\n').map((part) => part.split('\n'));
    box.replaceChildren(...(title[0] === PREPARE ? [el('p', { text: title.slice(1).join('\n') }), ...parts.map(([name, ...lines]) => el('div', { class: 'cp-points' }, el('h4', { text: name }), el('ul', {}, lines.map((line) => el('li', { text: line.replace(/^- /, '') })))))] : [el('p', { text })]));
  } catch { box.replaceChildren(el('p', { class: 'cp-small', role: 'alert', text: 'This could not be shown here. Use Download instead.' })); }
}

function lastPart(item) {
  if (viewing) return null;
  const ask = el('a', { class: 'button secondary', href: '#support?job=' + encodeURIComponent(item.id), text: 'Ask about this role', onclick: away });
  if (!PREPARING.includes(item.stage)) return el('section', { class: 'cp-stop', 'data-part': 'last' }, el('div', { class: 'cp-actions' }, ask));
  const said = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const stop = el('button', { type: 'button', class: 'button secondary', text: 'Stop this application' });
  const box = sure(stop, { question: 'Stop this application?', text: 'We will not apply for this role.', yes: 'Yes, stop', no: 'Keep it', run: async () => {
    try {
      await api('/api/me/applications/stop', { method: 'POST', data: { matchId: item.id } });
      closeSheet();
      toast('Stopped. We will not apply for this role.');
    } catch (error) { tell(said, error.message, true); }
    await read('progress', { fresh: true }).catch(() => {});
    if (said.hidden || said.isConnected || open?.item.id !== item.id) return;
    // It was not stopped, and the role was drawn again as it is now (we had just sent it, for example): the answer goes with it.
    open.content.querySelector('[data-part="last"]')?.append(said);
    said.tabIndex = -1;
    said.focus();
  } });
  return el('section', { class: 'cp-stop', 'data-part': 'last' }, el('div', { class: 'cp-actions' }, ask, stop), box, said);
}

const wordsOf = (item) => JSON.stringify([item, nextText(item)]);
function draw() {
  const { item, back, content } = open;
  content.parentElement.classList.remove('is-reading');
  open.words = wordsOf(item);
  content.replaceChildren(...[
    back ? el('button', { type: 'button', class: 'cp-back', text: '‹ ' + back.label, onclick: () => { drop(); leave(); back.open(); } }) : null,
    nextPart(item), interviewPart(item), preparePart(item), papersPart(item),
    el('section', { 'data-part': 'history' }, el('h3', { text: 'History' }), timeline(entriesOf(item), { label: 'History', state: open.list })),
    lastPart(item),
  ].filter(Boolean));
}

// Something is new while the sheet is open. What the reader looks at stays where it is on the screen, the keyboard stays on its control, and what
// was unfolded stays open. A paper that is being read stays; the role behind it is drawn when the reader goes back.
function follow() {
  if (!open) return;
  const item = have('progress')?.applications.find((role) => role.id === open.item.id);
  if (item) open.item = item;
  if (open.reading || wordsOf(open.item) === open.words) return;
  const { content } = open;
  const sheet = content.parentElement;
  const line = sheet.getBoundingClientRect().top + 90; // under the head of the sheet
  const seen = [...content.children].find((part) => part.dataset.part && part.getBoundingClientRect().bottom > line);
  const from = seen?.getBoundingClientRect().top;
  const at = document.activeElement;
  const had = content.contains(at) && [at.tagName, at.textContent];
  draw();
  if (seen && sheet.scrollTop) {
    const same = content.querySelector('[data-part="' + seen.dataset.part + '"]');
    if (same) sheet.scrollTop += same.getBoundingClientRect().top - from;
  }
  if (had) ([...content.querySelectorAll(had[0])].find((control) => control.textContent === had[1]) || sheet).focus({ preventScroll: true });
}
use('progress', follow);
use('details', follow);

// opener: the control that gets the focus back. back: { label, open }, the list this role was opened from.
export function jobSheet(item, { opener, back } = {}) {
  enter(item.id);
  const known = have('progress')?.applications.find((role) => role.id === item.id) || item;
  const content = openSheet({ kicker: place(known), title: known.role, opener, closed });
  open = { item: known, opener, back, content, list: listState() };
  draw();
}
