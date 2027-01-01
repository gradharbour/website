// Shared pieces of Operations > Customers: the page (staff-customers.js), one customer's window (staff-customer-window.js) and its tabs.
// One place for the words and the small parts, so a date, a count, a status or a line of a list reads the same in all of them.
import { api, dateLabel, refocus } from '/portal-shared.js';
import { chip, copy, customerChanged, el } from '/staff-crm-kit.js';
import { scoreText, scoreTone, scoreWord } from '/staff-scores.js';

export { chip, customerChanged, el };
export const person = (id, part) => '/api/staff/candidates/' + encodeURIComponent(id) + '/' + part;
export const plural = (count, word) => count + ' ' + (count === 1 ? word : /[^aeiou]y$/.test(word) ? word.slice(0, -1) + 'ies' : word + 's');

const moment = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
export const when = (value) => (value ? moment.format(new Date(value)) : '');

// The job emails of one customer. Without a connected mailbox there are none: then the block where it is connected opens, and says how it stands.
export async function openMailbox(pane) {
  try {
    const { heardAt, state } = await pane.ask('job-mailbox');
    if (heardAt || ['connected', 'silent'].includes(state)) location.hash = '#employer-emails?customer=' + encodeURIComponent(pane.id);
    else pane.go('account', { part: 'Job mailbox' });
  } catch (error) { pane.say(error.message, true); }
}

// The part of a tab about one thing: a heading and what belongs to it.
export const part = (title, ...kids) => el('section', { class: 'cd-ws-card' }, title ? el('h3', { text: title }) : null, ...kids);
export const note = (text) => el('p', { class: 'cd-ws-sub', text });
// One line of a list: what it is, the small print under it, and a chip or buttons at its end.
export const line = (title, print, ...side) => el('li', {}, el('div', { class: 'cd-cv-main' }, typeof title === 'string' ? el('strong', { text: title }) : title,
  ...[print].flat().filter(Boolean).map((text) => (typeof text === 'string' ? el('span', { class: 'cd-ws-sub', text }) : text))),
side.some(Boolean) ? el('div', { class: 'cd-cv-side' }, side) : null);

// One line of a list of things that have to be right: tone is good, now, wait, warn or bad. For the window of Start
// (staff-start.js) and the steps of adding a computer (staff-computers.js).
export const checkLine = (tone, text, { small = '', side = null } = {}) => el('li', { class: 'ck', 'data-tone': tone }, el('span', { class: 'ck-dot', 'aria-hidden': 'true' }),
  el('div', { class: 'ck-main' }, el('span', { class: 'c-sr', text: { good: 'Done: ', warn: 'Missing: ', bad: 'Stopped: ', wait: 'Not yet: ', now: 'Now: ' }[tone] || '' }), el('span', { text }), small ? el('small', { text: small }) : null), side);

// A list that shows its first rows and folds the rest behind "Show all N". One row over the limit shows in full, as in compact.js,
// which only knows the lists that are in the page from the start.
export function shortList(rows, empty, limit = 5) {
  if (!rows.length) return note(empty);
  const list = el('ul', { class: 'cd-cv-list' }, rows);
  if (rows.length <= limit + 1) return list;
  const more = el('button', { type: 'button', class: 'button secondary compact cd-more' });
  const fold = (open) => {
    rows.forEach((row, index) => { row.hidden = !open && index >= limit; });
    more.setAttribute('aria-expanded', String(open));
    more.textContent = open ? 'Show fewer' : 'Show all ' + rows.length;
  };
  more.addEventListener('click', () => {
    const open = more.getAttribute('aria-expanded') !== 'true';
    fold(open);
    if (open) { rows[limit].tabIndex = -1; rows[limit].focus({ preventScroll: true }); }
  });
  fold(false);
  return el('div', { class: 'cd-folded' }, list, more);
}

// ---------- Words ----------
export const words = (text) => String(text || '').replace(/[-_]+/g, ' ').replace(/^./, (first) => first.toUpperCase());
export const nameOf = (row) => row.name || row.email;
export const initials = (row) => nameOf(row).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('') || '?';
export const average = (list) => (list.length ? Math.round(list.reduce((sum, value) => sum + value, 0) / list.length) : null);
export const outLink = (href, text) => el('a', { class: 'd-link', href, target: '_blank', rel: 'noopener noreferrer', text });
export const act = (text, onclick, more = {}) => el('button', { type: 'button', class: 'button secondary compact', text, onclick, ...more });
export function copyButton(text, value) {
  const button = el('button', { type: 'button', class: 'gh-link-button', text });
  button.addEventListener('click', async () => {
    button.textContent = await copy(value) ? 'Copied' : 'Select and copy';
    setTimeout(() => { button.textContent = text; }, 1600);
  });
  return button;
}

// The steps of a run of the tool, in words (staff-control-runs.js, and the line in a customer's window).
export const RUN_STEPS = { find: 'Finds jobs', shortlist: 'Picks jobs', 'open-check': 'Checks the adverts', read: 'Reads the adverts', evaluate: 'Rates the fit', write: 'Writes CVs', build: 'Makes the files', check: 'Checks the CVs', letter: 'Writes letters', push: 'Hands them to us' };

// ---------- One status for a customer ----------
// Only one, on the card, in the table and at the top of the window. row: a customer of GET /api/staff/progress. The engine's own state is
// the server's (autopilotState in server/applydesk-autopilot.mjs).
export const paying = (row) => (row.services || []).length > 0;
const applying = (row) => (row.services || []).some((item) => ['application-support', 'job-search'].includes(item.service));
const ENGINE = { 'missing-cv': ['CV missing', 'warn'], 'no-facts': ['Details missing', 'warn'], 'service-off': ['Applications are off', 'warn'], paused: ['Paused by us', 'warn'],
  ready: ['Ready to start', 'info'] };
export function applyStatus(row) {
  const auto = row.autopilotState || {};
  if (row.deleting) return ['Being deleted', 'bad'];
  if (row.team) return ['Team account', 'info'];
  if (!paying(row)) return auto.state === 'service-ended' ? ['Service ended', 'bad'] : ['No service yet', 'muted'];
  if (!applying(row)) return row.behind.length ? ['Work to do', 'warn'] : ['Active', 'good'];
  if (row.serviceMode === 'withdrawn') return ['Stopped', 'bad'];
  if (row.serviceMode === 'paused') return ['Paused', 'warn'];
  if (auto.running && auto.state === 'running') return ['Applying', 'good'];
  return ENGINE[auto.state] || ['Active', 'good'];
}

// ---------- A role and where it stands ----------
export const STAGE = { shortlisted: ['Waiting for the team', 'warn'], approved: ['Approved, not sent', 'info'], declined: ['Declined', 'muted'], closed: ['Closed', 'muted'],
  submitted: ['Applied', 'info'], reply: ['Employer replied', 'info'], interview: ['Interview', 'good'], offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'],
  withdrawn: ['Withdrawn', 'muted'] };
export const stageChip = (item) => chip(...(item.stoppedByCustomer ? ['Stopped by the customer', 'muted'] : STAGE[item.stage] || [words(item.stage), 'muted']));
// Which steps a role has reached. A reply, an interview, an offer or "unsuccessful" means it was sent.
export function reached(item) {
  const has = new Set([item.stage, ...item.timeline.map((step) => step.stage)]);
  const offer = has.has('offer');
  const interview = offer || has.has('interview');
  const reply = interview || has.has('reply') || has.has('rejected');
  const submitted = reply || has.has('submitted') || (has.has('withdrawn') && Boolean(item.applicationId));
  return { shortlisted: true, approved: submitted || has.has('approved'), submitted, reply, interview, offer };
}

// The score of a CV: who scored it, the points, and what they mean (staff-scores.js holds the limits; limits here are those of one customer).
export { scoreText };
export const scoreChip = (score, kind, limits) => (Number.isFinite(score) ? chip([scoreText(score, kind), scoreWord(score, kind, limits)].filter(Boolean).join(' · '), scoreTone(score, kind, limits)) : null);
// The same for one CV of a customer: the goal it was measured against, else the customer's own of today (cvLimits of their progress), as in its panel.
export const cvChip = (cv, limits) => scoreChip(cv.atsScore, cv.atsKind, cv.atsKind === 'ats-hound' ? { ...limits, goal: cv.atsDetail?.goal ?? limits.goal } : {});

// ---------- Small parts ----------
export function meter(ratio, label, tone = '') {
  const share = Math.max(0, Math.min(1, ratio));
  const bar = el('span', { class: 'cd-meter', role: 'img', 'data-tone': tone || null, 'aria-label': label + ': ' + Math.round(share * 100) + '%' }, el('span'));
  bar.style.setProperty('--p', String(share));
  return bar;
}
// Facts as label and value; an empty value leaves its line out.
export function facts(pairs) {
  const rows = pairs.filter((pair) => pair && pair[1] != null && pair[1] !== '' && pair[1] !== false)
    .map(([label, value, tone]) => el('div', { 'data-tone': tone || null }, el('dt', { text: label }), el('dd', {}, value)));
  return rows.length ? el('dl', { class: 'cd-facts' }, rows) : null;
}
// A part that stays closed until somebody needs it. Its content is made when it opens the first time, when kids is a function.
export function fold(title, now, kids, { open = false } = {}) {
  const box = el('details', { class: 'cd-fold', open }, el('summary', {}, el('h3', { text: title }), el('span', { class: 'cd-fold-now' }, now || null)));
  const fill = () => box.append(el('div', { class: 'cd-fold-body' }, typeof kids === 'function' ? kids() : kids));
  if (open || typeof kids !== 'function') fill();
  else box.addEventListener('toggle', fill, { once: true });
  return box;
}
// A box that opens beside its button (popover and popovertarget in the markup). The browser closes it on Escape and on a press beside it.
export function hang(pop, opener, fill = () => {}) {
  const close = () => pop.hidePopover?.();
  opener.setAttribute('aria-expanded', 'false');
  pop.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    fill();
    const at = opener.getBoundingClientRect();
    const width = Math.min(340, innerWidth - 24);
    pop.style.setProperty('--x', Math.max(12, Math.min(at.left, innerWidth - width - 12)) + 'px');
    const above = at.bottom > innerHeight * .62;
    pop.toggleAttribute('data-above', above);
    pop.style.setProperty('--y', (above ? innerHeight - at.top + 6 : at.bottom + 6) + 'px');
  });
  pop.addEventListener('toggle', (event) => {
    const open = event.newState === 'open';
    opener.setAttribute('aria-expanded', String(open));
    // The list stands where its button was: scrolling the page under it closes it.
    const away = (scroll) => { if (!pop.contains(scroll.target)) close(); };
    if (open) addEventListener('scroll', pop.away = away, { capture: true, passive: true });
    else removeEventListener('scroll', pop.away, { capture: true });
  });
  return close;
}
// A drop-down with links, buttons or a short list. kids can be a function: what it holds is made when it opens.
let drops = 0;
export function drop(label, kids, { name = '', quiet = false, form = false } = {}) {
  const pop = el('div', { class: 'cd-pop' + (form ? ' is-form' : ''), popover: 'auto', id: 'cd-pop-' + ++drops });
  const opener = el('button', { type: 'button', class: quiet ? 'cd-drop is-quiet' : 'button secondary compact cd-drop', popovertarget: pop.id, 'aria-label': name || null }, label);
  if (label === '…') opener.classList.add('is-dots'); // three dots alone: a round button (staff-look.css)
  const close = hang(pop, opener, () => pop.replaceChildren(...[typeof kids === 'function' ? kids() : kids].flat().filter(Boolean)));
  // A choice closes the list; a press on its plain text does not.
  pop.addEventListener('click', (event) => { if (event.target.closest('a, button')) close(); });
  return el('span', { class: 'cd-drop-box' }, opener, pop);
}
// "Application Support · 21 days left" for every service that runs. tone: the soonest end.
export const daysText = (item) => (item.daysLeft === 0 ? 'ends today' : item.daysLeft > 365 ? 'until ' + dateLabel(item.expiresOn) : plural(item.daysLeft, 'day') + ' left');
export function servicesDrop(row, manage, { quiet = false } = {}) {
  const list = row.services || [];
  if (!list.length) return el('button', { type: 'button', class: 'cd-drop is-quiet', text: 'No paid service', 'aria-label': 'No paid service. Services of ' + nameOf(row), onclick: manage });
  const soon = list.filter((item) => item.daysLeft <= 14), old = list.filter((item) => item.onSale === false); // server/services.mjs says which are offered today
  return drop([plural(list.length, 'service'), soon.length ? chip(soon.some((item) => item.daysLeft <= 7) ? daysText(soon.reduce((a, b) => (a.daysLeft <= b.daysLeft ? a : b))) : 'ends soon', 'warn') : null], [
    el('ul', { class: 'cd-pop-list' }, list.filter((item) => !old.includes(item)).map((item) => el('li', {}, el('strong', { text: item.label }), el('span', { 'data-tone': item.daysLeft <= 14 ? 'warn' : null, text: daysText(item) + ' · to ' + dateLabel(item.expiresOn) }))),
      old.length ? el('li', {}, el('strong', { text: plural(old.length, 'service') + ' no longer offered' }), el('span', { text: old.map((item) => item.label).join(', ') })) : null),
    el('button', { type: 'button', class: 'button secondary compact', text: old.length ? 'Move to today’s services' : 'Manage services', onclick: manage })], { quiet, name: plural(list.length, 'service') + ' of ' + nameOf(row) });
}

// Something that is asked for when its place is on the page: "Loading…", then what render makes of it, or the reason and a way to try again.
export function later(ask, render, what) {
  const box = el('div', { class: 'cd-later' }, note('Loading ' + what + '…'));
  const load = () => ask().then((answer) => { box.replaceChildren(...[render(answer)].flat().filter(Boolean)); },
    (error) => box.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: words(what) + ' did not load: ' + error.message }), act('Try again', load)));
  return coming(box, load());
}
// A part whose answer is on its way. Nobody knows yet how much room it takes, so while a tab opens the window does not show what stands after it (staff-customer-window.js): nothing moves away under a finger.
export function coming(box, answer) {
  box.dataset.loading = '';
  answer.finally(() => { delete box.dataset.loading; box.dispatchEvent(new CustomEvent('gh:part-there', { bubbles: true })); });
  return box;
}

// A small form with labelled boxes. onSave gets the form; what it answers is told under the button, or the reason when it fails.
export function miniForm(title, fields, saveText, onSave, { onCancel = null, tone = 'primary' } = {}) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  const save = el('button', { type: 'submit', class: 'button ' + tone + ' compact', text: saveText });
  const form = el('form', { class: 'cd-form', 'aria-label': title }, fields, el('div', { class: 'cd-actions' }, save, onCancel ? act('Cancel', onCancel) : null), said);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.disabled || !form.reportValidity()) return;
    save.disabled = true;
    said.textContent = '';
    let failed = false;
    try { said.textContent = await onSave(form) || ''; said.removeAttribute('data-error'); }
    catch (error) { failed = true; said.textContent = error.message; said.setAttribute('data-error', ''); }
    save.disabled = false;
    refocus(save, said, failed);
  });
  return form;
}
export function labelled(label, name, { kind = 'text', value = '', options = null, wide = false, hint = '', ...more } = {}) {
  const input = options ? el('select', { name, ...more }, options.map(([id, text]) => el('option', { value: id, text })))
    : el(kind === 'textarea' ? 'textarea' : 'input', { name, type: kind === 'textarea' ? null : kind, autocomplete: 'off', ...more });
  // An answer from an older form that is no choice any more stays as it is.
  if (options && value && !options.some(([id]) => id === value)) input.append(el('option', { value, text: value }));
  input.value = value ?? '';
  return el('label', { class: wide ? 'is-wide' : null }, label, hint ? el('small', { text: hint }) : null, input);
}

// The LinkedIn link: open, add or change it. The customer sees a saved link under Details. said(text, error) tells what happened.
export function linkedinControl(row, said) {
  const box = el('span', { class: 'cd-li' });
  const who = nameOf(row);
  const show = () => box.replaceChildren(...[row.linkedin ? outLink(row.linkedin, 'Open profile') : null, el('button', { type: 'button', class: 'gh-link-button', text: row.linkedin ? 'Change' : 'Add a link',
    'aria-label': (row.linkedin ? 'Change' : 'Add') + ' the LinkedIn link of ' + who, onclick: edit })].filter(Boolean));
  function edit() {
    // Plain text, not type=url: people type links without https://, and the server adds it.
    const input = el('input', { type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', name: 'url', maxlength: '300', value: row.linkedin || '', 'aria-label': 'LinkedIn link of ' + who });
    const save = el('button', { type: 'submit', class: 'button primary compact', text: 'Save' });
    const form = el('form', { class: 'gh-li-form' }, input, save, act('Cancel', () => { show(); box.querySelector('button')?.focus(); }));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      save.disabled = true;
      try {
        row.linkedin = (await api(person(row.id, 'linkedin'), { method: 'PUT', data: { url: input.value.trim() } })).linkedin.url;
        show();
        box.querySelector('button')?.focus();
        said(row.linkedin ? 'LinkedIn link saved.' : 'LinkedIn link removed.');
      } catch (error) { save.disabled = false; said(error.message, true); input.focus(); }
    });
    box.replaceChildren(form);
    input.focus();
  }
  show();
  return box;
}

// The engine's switch: the one step that makes sense now. can: it could be taken at once. Else the window of Start says what is missing, with the button for it.
// A pause can have a day on which the tool starts again by itself: "6 January". It lies within a year, so it needs no year.
export const longDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { day: 'numeric', month: 'long', timeZone: 'UTC' });
export const engineStep = (auto) => (auto.running ? { action: 'pause', label: 'Pause applying', can: true }
  : { action: 'start', label: auto.state === 'paused' ? 'Start applying again' : 'Start applying', can: ['ready', 'paused'].includes(auto.state) });
export const engineShown = (row) => { const auto = row.autopilotState || {}; return !row.team && !row.deleting && (applying(row) || auto.running || auto.state === 'service-ended'); };
// "Goal a day" of a customer as a dropdown (the setting gh.day_goal). row: a customer of the dashboard's answer; choices: its dayGoals. The first
// line takes their own value away. say(text, error) tells what came of it, done() reads the numbers again.
export function dayGoalPick(row, name, choices, { say, done }) {
  const own = row.goalOwn === 'week' ? row.goalDay : row.goalOwn, list = [...new Set([...choices, ...(own ? [own] : [])])].sort((a, b) => a - b);
  const pick = el('select', { class: 'cb-goal-pick', 'aria-label': 'Goal a day of ' + name }, el('option', { value: '', text: row.goalAuto ? row.goalAuto + ' (auto)' : 'No goal' }), list.map((value) => el('option', { value: String(value), text: String(value) })));
  pick.value = own ? String(own) : '';
  pick.addEventListener('change', async () => {
    const value = pick.value ? Number(pick.value) : null;
    pick.disabled = true;
    try {
      const { version, dailyCap } = await api(person(row.id, 'engine'));
      await api(person(row.id, 'engine'), { method: 'PUT', data: { version, change: { settings: { 'gh.day_goal': value } } } });
      say('Goal of ' + name + ': ' + (value ? value + ' a day.' + (value > dailyCap ? ' The tool makes at most ' + dailyCap + ' CVs a day. Raise that in Settings too.' : '') : row.goalAuto ? row.goalAuto + ' a day, worked out by itself.' : 'none.'), false);
      await done();
    } catch (error) { pick.value = own ? String(own) : ''; say('The goal was not saved: ' + error.message, true); }
    pick.disabled = false;
  });
  return pick;
}
// Before the ApplyJet window may fill in the real forms of a customer (staff-start.js and staff-engine-sheet.js ask the same): an owner says yes, for one customer at a time.
export const sureForms = (name) => window.confirm('Fill in real forms for ' + name + ' on the computers of the team? A form begins by itself when its role is approved. A person presses Submit on every form.');
export const engineSave = async (id, version, data) => (await api(person(id, 'autopilot'), { method: 'PUT', data: { ...data, version } })).autopilot;
