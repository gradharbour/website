// Contacts (docs/CRM.md, "Contacts"): people, companies and deals, kept in clean segments. Every person sits in exactly
// one segment, and customers come only from paid services. A CSV import is read and mapped here in the browser and sent
// in parts; the server only ever fills blank fields and can undo it. Pages are built with DOM calls only (no HTML
// strings), for the site's Content-Security-Policy and Trusted Types. Presentation only: the server checks every request.
// Lists are short: 15 rows and "Show more", with the filters in a drop-down. Everything else about a person is in their sheet.
import { api, byId, dateLabel, link, button, refocus } from '/portal-shared.js';
import { openSheet, closeSheet, sheetIsOpen } from '/dash-detail.js';
import { el, chip, say, answerList, when, dayLabel, dublinDay, whenStaffReady, templates, gmailCompose, linkedinSearch, copy, draggable, dropTarget, whatStays } from '/staff-crm-kit.js';
import { customerLine, foldFilters, forget, goOn, inSight, isOld, longText, noContact, oneLine, onTabOpen, redraw, sayWhy, shortList, shortWhen, time } from '/staff-desk.js';

const SEGMENTS = [['', 'Everyone'], ['customers', 'Customers'], ['past', 'Past customers'], ['leads', 'Leads'], ['prospects', 'Prospects'],
  ['employers', 'Employers and partners'], ['other', 'Other']];
const SEGMENT_LABEL = Object.fromEntries(SEGMENTS.filter(([key]) => key));
const STAGE = { prospect: ['Prospect', 'muted'], subscriber: ['Subscriber', 'info'], lead: ['Lead', 'info'], qualified: ['Qualified', 'warn'],
  other: ['Other', 'muted'], customer: ['Customer', 'good'], past_customer: ['Past customer', 'muted'] };
// The stages someone can be given. The two customer stages come from paid services only.
const STAGES = Object.fromEntries(['prospect', 'subscriber', 'lead', 'qualified', 'other'].map((key) => [key, STAGE[key][0]]));
const KINDS = { graduate: 'Graduate', employer: 'Employer contact', partner: 'Partner', other: 'Other' };
const LEAD_STATUS = { new: 'New', attempting: 'Trying to reach', connected: 'Talking', bad_timing: 'Bad timing', unqualified: 'Not a fit' };
const CONSENT = { none: 'No marketing consent', opt_in: 'Agreed to marketing emails', customer: 'Customer (service emails)',
  legitimate_interest: 'Legitimate interest (business contact)' };
const EMAIL_STATUS = { unknown: 'Not checked', valid: 'Valid', risky: 'Risky', invalid: 'Invalid', bounced: 'Bounced' };
const SOURCES = { website: 'Website', account: 'Customer account', import: 'Import', scraper: 'Scraper feed', manual: 'Added by hand' };
const COMPANY_KINDS = { employer: 'Employer', university: 'University', agency: 'Agency', partner: 'Partner', other: 'Other' };
const DEAL_STAGES = { new: 'New', qualified: 'Qualified', proposal: 'Proposal sent', won: 'Won', lost: 'Lost' };
const LOG_KINDS = { note: 'Note', call: 'Call', email: 'Email', meeting: 'Meeting', linkedin: 'LinkedIn message', social: 'Social media' };
const ENTRY = { note: 'Note', call: 'Call', email: 'Email', meeting: 'Meeting', linkedin: 'LinkedIn', social: 'Social', stage: 'Stage', edit: 'Edit',
  merge: 'Merge', import: 'Import', message: 'Form', lead: 'Lead', task: 'Task', service: 'Paid service', added: 'Added' };
const ORDERS = { recent: 'Latest activity', name: 'Name', created: 'Newest first' };
const euro = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
const money = (cents) => euro.format((cents || 0) / 100);
const many = (total, one, more) => total.toLocaleString('en-IE') + ' ' + (total === 1 ? one : more);
const options = (map, chosen = '', first = null) => [
  ...(first ? [el('option', { value: '', text: first })] : []),
  ...Object.entries(map).map(([value, text]) => el('option', { value, text, selected: value === chosen || null })),
];
const nameOf = (person) => person.name || person.email;
// The person with exactly this email, also when it is the old email of a merged record.
async function personByEmail(typed) {
  const email = String(typed || '').trim().toLowerCase();
  const { people: found } = await api('/api/staff/crm/people?q=' + encodeURIComponent(email));
  return found.find((person) => person.email === email) || found.find((person) => person.mergedEmails.includes(email));
}
let fieldCount = 0;
// A labelled control. The label is the only text: form boxes carry no example text.
function labelled(text, control, { wide = false, hint = '' } = {}) {
  control.id ||= 'ct-field-' + ++fieldCount;
  return el('div', { class: 'ct-field' + (wide ? ' is-wide' : '') }, el('label', { for: control.id, text }), control,
    hint ? el('p', { class: 'crm-meta', text: hint }) : null);
}

let me = null;
// The team and the paid services, for the choices in filters and forms: asked once, when Contacts is first used.
let meta = null;
let metaAsked = null;
const loadMeta = () => metaAsked ||= api('/api/staff/crm/meta').then((answer) => { meta = answer; }, (error) => { metaAsked = null; notLoaded(error); });
const ownerName = (email) => (email === me.email ? 'You' : email || '');
const root = byId('contacts-root');
const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
const body = el('div', { class: 'ct-body' });
const noFilter = () => ({ segment: '', q: '', owner: '', stage: '', source: '', tag: '', sort: 'recent', review: false, dnc: false });
// chosen: the people ticked for a change. changed: something was saved in a sheet, so the list behind it is read again when it closes.
const state = { object: 'people', filter: noFilter(), chosen: new Set(), lists: [], list: '', company: { kind: '', q: '' }, changed: false, askedAt: 0 };

// What went wrong, above the list. It has the focus, unless somebody went on with something else meanwhile.
function fail(error, pressed = null) {
  say(feedback, error?.message || String(error), true);
  refocus(pressed, feedback, true);
}
// A list that did not load says why there, with a button that asks once more. The line goes when a list is asked for again.
const retry = button('Load the list again', () => {
  objects.querySelector('[aria-pressed="true"]').focus(); // the line goes now, and this button with it
  show();
});
retry.className = 'crm-link';
function notLoaded(error) {
  state.askedAt = 0;
  fail(error);
  feedback.append(' ', retry);
}
function asking() {
  state.askedAt = Date.now();
  if (feedback.contains(retry)) say(feedback, '');
}

// One request per press (QA 17 Dec H14): a second click while the first is on its way does nothing. What went wrong is said beside it.
async function once(control, note, work) {
  if (control.disabled) return;
  control.disabled = true;
  try {
    await work();
    control.disabled = false;
  } catch (error) {
    control.disabled = false;
    if (note === feedback) return fail(error, control);
    sayWhy(note, feedback, error);
    refocus(control, note, true);
  }
}
// Something that cannot be taken back: the first press asks, the second does it. warn: more to know before the second.
function sureButton(text, question, note, work, { danger = false, warn = '' } = {}) {
  const calm = () => { control.dataset.sure = ''; control.textContent = text; };
  const control = button(text, async (event) => {
    if (event.detail > 1) return; // the second half of a double click is no answer to the question
    if (control.dataset.sure) { await once(control, note, work); return calm(); }
    control.dataset.sure = '1';
    control.textContent = question;
    if (warn) say(note, warn);
  });
  // Whoever goes on with something else did not mean it.
  control.addEventListener('blur', () => { if (!control.disabled) calm(); });
  if (danger) control.classList.add('ct-danger');
  return control;
}

// ---------- The frame: what to look at, how many there are, and the one thing to add ----------
const objects = el('div', { class: 'crm-seg ct-objects', role: 'group', 'aria-label': 'Show' });
const counts = el('p', { class: 'crm-counts', 'aria-live': 'polite' });
const actions = el('div', { class: 'portal-actions' });
// add: the button of the tab. open: shows it from the start. again: reads the same list again, where it is.
const OBJECTS = {
  people: { label: 'People', add: ['Add person', (event) => personForm(event.currentTarget)], open: showPeople, again: () => people.again() },
  companies: { label: 'Companies', add: ['Add company', () => companyForm()], open: showCompanies, again: () => companies.again() },
  deals: { label: 'Deals', add: ['New deal', () => dealForm()], open: showDeals, again: loadDeals },
  imports: { label: 'Imports', open: showImports, again: loadImports },
};
function frame() {
  objects.append(...Object.entries(OBJECTS).map(([key, { label }]) => el('button', { type: 'button', 'data-object': key, text: label,
    onclick: () => { state.object = key; show(); } })));
  root.append(el('h2', { id: 'contacts-title', class: 'c-sr', text: 'Contacts' }), el('div', { class: 'ct-head' }, objects, counts, actions), feedback, body);
}

function show() {
  const { add, open } = OBJECTS[state.object];
  for (const item of objects.children) item.setAttribute('aria-pressed', String(item.dataset.object === state.object));
  say(feedback, '');
  counts.textContent = '';
  actions.replaceChildren(...(add ? [button(...add, true)] : []));
  return open();
}

// Every sheet of Contacts. The focus goes back to what opened the first one, and a change saved in one shows in the list behind it.
let cameFrom = null;
function showSheet(kicker, title, content) {
  if (!sheetIsOpen()) cameFrom = document.activeElement;
  openSheet({ kicker, title, body: content, closed: sheetClosed, opener: cameFrom });
}
function sheet(kicker) {
  const content = el('div', { class: 'crm-person ct-sheet' }, el('p', { class: 'crm-meta', text: 'Loading…' }));
  showSheet(kicker, 'Loading…', content);
  return content;
}
// What other screens remember about people (staff-desk.js) is old after a change here.
const peopleChanged = () => { forget('/api/staff/crm/people'); forget('/api/staff/crm/person'); };
// The list is read again when the sheet closes, or now when it was closed while this was saved.
function saved() {
  state.changed = true;
  peopleChanged();
  if (!sheetIsOpen()) sheetClosed();
}
function sheetClosed() {
  if (!state.changed) return;
  state.changed = false;
  OBJECTS[state.object].again();
}
// Added: its sheet opens, or the line above the list says so when the form was closed meanwhile.
function added(control, open, text) {
  const here = inSight(control);
  saved();
  if (here) open(text); else say(feedback, text);
}
// The record is gone: its sheet closes, and what happened is said above the list. The focus goes there, because its row is gone too.
function leaveSheet(note, text) {
  const here = inSight(note);
  saved();
  if (here) closeSheet();
  say(feedback, text);
  if (here) feedback.focus();
}
// The open sheet's heading is made by dash-detail.js, so it is looked up when needed.
const sheetTitle = (text) => { const heading = document.getElementById('d-sheet-title'); if (heading) heading.textContent = text; };
const sheetFailed = (content, error) => { if (content.isConnected) content.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': true, text: error.message })); };

// ---------- Long lists ----------
// People and companies show 15 rows, and 15 more with each "Show more". The server sends 50 at a time; the next 50 are asked for when
// those on hand are used up. An answer that comes after a newer question (another filter, typed on) is dropped.
const STEP = 15;
function longList(ask, paint) {
  const list = { rows: [], limit: STEP, left: false, data: null };
  let ticket = 0;
  let pages = 0;
  const more = button('Show more', async () => {
    const from = list.limit;
    const at = document.activeElement;
    const here = at.closest('tbody') || at; // the rows are drawn anew
    if (list.left && list.rows.length < from + STEP && !await read([pages], true)) return;
    list.limit += STEP;
    draw();
    // On to the first row that is new. The button may be gone.
    goOn(body.querySelectorAll('.ct-open')[from], here);
  });
  more.hidden = true; // until there is something to show more of
  function draw() {
    more.hidden = !list.left && list.rows.length <= list.limit;
    paint();
  }
  async function read(wanted, keep = false) {
    const mine = ++ticket;
    more.disabled = true;
    asking();
    if (!list.data) counts.textContent = 'Loading…';
    try {
      const answers = await Promise.all(wanted.map(ask));
      if (mine !== ticket) return false;
      // A row can move to another page between two questions: each is shown once, as it is now.
      list.rows = [...new Map([...(keep ? list.rows : []), ...answers.flatMap((answer) => answer.rows)].map((row) => [row.id, row])).values()];
      list.data = answers.at(-1).data;
      list.left = list.data.more;
      pages = wanted.at(-1) + 1;
      if (!keep) draw();
      return true;
    } catch (error) {
      if (mine !== ticket) return false;
      if (!list.data) counts.textContent = '';
      notLoaded(error);
      return false;
    } finally {
      if (mine === ticket) more.disabled = false;
    }
  }
  return Object.assign(list, { button: more, draw,
    // A new question starts at the top. The same question again keeps as many rows as were on screen, which stay until the answer is in.
    // open: the tab is chosen again, so what is known is said at once.
    first: () => { list.limit = STEP; return read([0]); },
    again: () => read([...Array(Math.max(pages, 1)).keys()]),
    open() { if (list.data) draw(); return list.again(); } });
}
// "15 of 62 people", "15 of 27 people in Leads", "15 of 50+ people found". total: null when a filter leaves the server's total unknown.
function countLine(list, total, [one, more], where = '') {
  // The answer can come after another tab was chosen, which has its own number here.
  if (!list.button.isConnected) return;
  const shown = Math.min(list.limit, list.rows.length);
  const all = total ?? list.rows.length;
  const open = total === null && list.left;
  const noun = all === 1 ? one : more;
  counts.textContent = (shown < all || open ? shown + ' of ' : '') + all.toLocaleString('en-IE') + (open ? '+ ' : ' ') + noun + (total === null ? ' found' : where);
}
// One sideways row of buttons, each a choice with its number. Built once, so the focus stays where it is when the numbers change.
function pickRow(label, choices, onPick) {
  const buttons = choices.map(([key, text]) => [key, el('button', { type: 'button', class: 'ct-seg', 'aria-pressed': 'false', onclick: () => onPick(key) },
    el('span', { class: 'ct-seg-name', text }), el('span', { class: 'ct-seg-count' }))]);
  return { row: el('div', { class: 'ct-segments', role: 'group', 'aria-label': label }, buttons.map(([, item]) => item)), paint(numbers, chosen) {
    for (const [key, item] of buttons) {
      item.setAttribute('aria-pressed', String(key === chosen));
      item.querySelector('.ct-seg-count').textContent = String(numbers[key || 'all'] ?? 0);
    }
  } };
}

// ---------- People ----------
const people = longList(async (page) => {
  const query = new URLSearchParams({ page: String(page) });
  for (const [key, value] of Object.entries(state.filter)) if (value) query.set(key, value === true ? '1' : value);
  const [data] = await Promise.all([api('/api/staff/crm/people?' + query), loadMeta()]);
  return { rows: data.people, data };
}, paintPeople);
const filtered = () => Object.entries(state.filter).some(([key, value]) => value && key !== 'sort');
// Another filter is another list: nobody in it is chosen yet.
function askPeople() {
  if (state.chosen.size) { state.chosen.clear(); paintRows(); }
  return people.first();
}
const segments = pickRow('Segments', SEGMENTS, (key) => filterBy({ segment: key }));
const search = el('input', { type: 'search', maxlength: '120', autocomplete: 'off' });
const ownerSelect = el('select');
const stageSelect = el('select', {}, options(STAGES, '', 'Any stage'));
const sourceSelect = el('select', {}, options(SOURCES, '', 'Any source'));
const tagSelect = el('select');
const orderSelect = el('select', {}, options(ORDERS, 'recent'));
const listSelect = el('select');
const flag = (key, label, tone) => el('button', { type: 'button', class: 'ct-flag crm-wide', 'data-tone': tone, 'aria-pressed': 'false', hidden: true,
  onclick: () => filterBy({ [key]: !state.filter[key] }, { keepList: true }) }, label + ' ', el('strong', { text: '0' }));
const flags = { review: flag('review', 'Needs review', 'warn'), dnc: flag('dnc', 'Do not contact', 'bad') };
const saveList = button('Save this view', () => saveListForm());
const removeList = sureButton('Remove this list', 'Remove it for everyone?', feedback, async () => {
  state.lists = (await api('/api/staff/crm/lists/' + encodeURIComponent(state.list), { method: 'DELETE' })).lists;
  state.list = '';
  paintLists();
  say(feedback, 'List removed.');
});
const moreFilters = el('div', { class: 'ct-filters' }, el('label', {}, 'Owner', ownerSelect), el('label', {}, 'Stage', stageSelect), el('label', {}, 'Source', sourceSelect),
  el('label', {}, 'Tag', tagSelect), el('label', {}, 'Saved lists', listSelect), saveList, removeList);
const peopleRows = el('tbody');
const allBox = el('input', { type: 'checkbox', 'aria-label': 'Choose everyone shown' });
const bulkBar = el('div', { class: 'ct-bulk', hidden: true, role: 'region', 'aria-label': 'Change the chosen people' });
const small = window.matchMedia?.('(max-width: 720px)');
let countFilters = () => {};
let peopleView = null;

// keepList: the two flags narrow a saved list down, every other filter leaves it.
function filterBy(change, { keepList = false } = {}) {
  Object.assign(state.filter, change);
  if (!keepList) { state.list = ''; listSelect.value = ''; }
  return askPeople();
}

function peopleScreen() {
  if (peopleView) return peopleView;
  let typing = 0;
  search.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => filterBy({ q: search.value.trim() }, { keepList: true }), 250); });
  for (const [select, key] of [[ownerSelect, 'owner'], [stageSelect, 'stage'], [sourceSelect, 'source'], [tagSelect, 'tag'], [orderSelect, 'sort']]) {
    select.addEventListener('change', () => filterBy({ [key]: select.value }));
  }
  listSelect.addEventListener('change', () => applyList(listSelect.value));
  allBox.addEventListener('change', () => chooseShown(allBox.checked));
  // The search box and the two flags are in sight on a wide screen; a phone shows the search box and the button for the rest.
  const toolbar = el('form', { class: 'crm-toolbar', role: 'search', 'aria-label': 'Filter people', onsubmit: (event) => event.preventDefault() },
    el('label', { class: 'crm-grow' }, 'Search', search), el('label', { class: 'crm-wide' }, 'Order', orderSelect), flags.review, flags.dnc, moreFilters);
  countFilters = foldFilters(toolbar, () => ['owner', 'stage', 'source', 'tag', ...(small?.matches ? ['review', 'dnc'] : [])].filter((key) => state.filter[key]).length, { always: true });
  const table = el('table', { class: 'gh-founder-table ct-table ct-people' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col', class: 'ct-check' }, el('label', { class: 'ct-pick' }, allBox)),
    ...[['Name', 'ct-name'], ['Stage', 'ct-state'], ['Company', 'ct-wide'], ['Owner', 'ct-owner'], ['Last activity', 'ct-when']].map(([text, name]) => el('th', { scope: 'col', class: name, text })))), peopleRows);
  peopleView = el('div', { class: 'ct-people-view' }, segments.row, toolbar, table, el('div', { class: 'portal-actions' }, people.button), bulkBar);
  return peopleView;
}

function paintPeople() {
  const { counts: numbers, tags } = people.data;
  const { segment, owner, stage, source, tag, sort } = state.filter;
  segments.paint(numbers, segment);
  for (const [key, item] of Object.entries(flags)) {
    item.setAttribute('aria-pressed', String(state.filter[key]));
    item.querySelector('strong').textContent = String(numbers[key]);
    item.hidden = !numbers[key] && !state.filter[key];
  }
  setChoices(ownerSelect, [['', 'Anyone'], ['-', 'Nobody yet'], ...(meta?.team || []).map((person) => [person.email, person.email === me.email ? 'You' : person.email])], owner);
  setChoices(tagSelect, [['', 'Any tag'], ...tags.map((row) => [row.tag, row.tag + ' (' + row.total + ')'])], tag);
  stageSelect.value = stage;
  sourceSelect.value = source;
  orderSelect.value = sort;
  removeList.hidden = !state.list;
  countFilters();
  // The server counts the segments, not what a filter leaves of them.
  const narrowed = Object.entries(state.filter).some(([key, value]) => value && !['segment', 'sort'].includes(key));
  countLine(people, narrowed ? null : numbers[segment || 'all'], ['person', 'people'], segment ? ' in ' + SEGMENT_LABEL[segment] : '');
  // Someone can have left this list since they were chosen.
  const here = new Set(people.rows.map((person) => person.id));
  for (const id of state.chosen) if (!here.has(id)) state.chosen.delete(id);
  paintRows();
}
// The choices of a drop-down. They are only drawn again when they changed, so one that is open stays as it is.
const drawn = new WeakMap();
function setChoices(select, choices, value) {
  if (value && !choices.some(([key]) => key === value)) choices.push([value, value]);
  const key = JSON.stringify(choices);
  if (drawn.get(select) !== key) {
    drawn.set(select, key);
    select.replaceChildren(...choices.map(([own, text]) => el('option', { value: own, text })));
  }
  select.value = value;
}

function paintLists() {
  setChoices(listSelect, [['', state.lists.length ? 'Choose a list' : 'No saved lists yet'], ...state.lists.map((list) => [list.id, list.name])], state.list);
  removeList.hidden = !state.list;
}

function saveListForm() {
  if (moreFilters.querySelector('form')) return;
  const name = el('input', { type: 'text', maxlength: '60', required: true });
  const note = sheetNote();
  const save = button('Save list', () => go(), true);
  const close = () => { form.remove(); saveList.focus(); };
  // Not a form of its own: it stands inside the filters, which are one.
  const form = el('div', { class: 'ct-inline-form', role: 'group', 'aria-label': 'Save this view' }, labelled('List name', name, { hint: 'The whole team sees it.' }),
    el('div', { class: 'portal-actions' }, save, button('Cancel', close)), note);
  name.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); go(); } });
  const go = () => once(save, note, async () => {
    if (!name.value.trim()) throw new Error('Give the list a name.');
    const { segment, q, owner, stage, source, tag, sort, review, dnc } = state.filter;
    state.lists = (await api('/api/staff/crm/lists', { method: 'POST', data: { name: name.value, filter: { segment, q, owner, stage, source, tag, sort, review, dnc } } })).lists;
    state.list = state.lists.find((list) => list.name === name.value.trim())?.id || '';
    close();
    paintLists();
    say(feedback, 'Saved. The whole team sees this list.');
  });
  moreFilters.append(form);
  name.focus();
}

function applyList(id) {
  state.list = id;
  const list = state.lists.find((item) => item.id === id);
  state.filter = noFilter();
  if (list) Object.assign(state.filter, list.filter, { review: Boolean(list.filter.review), dnc: Boolean(list.filter.dnc) });
  search.value = state.filter.q;
  removeList.hidden = !id;
  return askPeople();
}

const noneRow = (columns, text) => el('tr', {}, el('td', { colspan: String(columns), class: 'crm-none', text }));
// What someone is to us, said once. Employers and partners: what they are, and the stage only when they are past the first one.
function stateChips(person) {
  const [label, tone] = STAGE[person.stage] || [person.stage, 'muted'];
  const business = person.segment === 'employers';
  return [business ? chip(KINDS[person.kind], 'muted') : null, business && ['prospect', 'other'].includes(person.stage) ? null : chip(label, tone)];
}

function personRow(person) {
  const box = el('input', { type: 'checkbox', 'aria-label': 'Choose ' + nameOf(person), checked: state.chosen.has(person.id) || null, onchange: () => {
    if (box.checked) state.chosen.add(person.id); else state.chosen.delete(person.id);
    paintChosen();
  } });
  const work = [person.companyName, person.jobTitle].filter(Boolean).join(' · ');
  return el('tr', { 'data-person': person.id }, el('td', { class: 'ct-check' }, el('label', { class: 'ct-pick' }, box)),
    el('td', { class: 'ct-name' }, el('button', { type: 'button', class: 'crm-link ct-open', title: nameOf(person), text: nameOf(person), onclick: () => openPerson(person.id) }),
      person.name ? el('span', { class: 'ct-email', title: person.email, text: person.email }) : null),
    el('td', { class: 'ct-state' }, el('span', { class: 'crm-chips' }, stateChips(person), person.dnc ? chip('Do not contact', 'bad', person.dncReason) : null,
      person.needsReview ? chip('Review', 'warn', person.reviewReason) : null)),
    el('td', { class: 'ct-wide', title: work || null, text: work || '—' }), el('td', { class: 'ct-owner', title: person.owner || null, text: ownerName(person.owner) || '—' }),
    el('td', { class: 'ct-when' }, time(person.lastActivityAt || person.updatedAt)));
}

function paintRows() {
  const shown = people.rows.slice(0, people.limit);
  // The rows are drawn again, so the focus goes back to the same person: to the name, or to the box in front of it.
  const held = peopleRows.contains(document.activeElement) ? document.activeElement : null;
  peopleRows.replaceChildren(...(shown.length ? shown.map(personRow) : [noneRow(6, filtered() ? 'Nobody matches these filters.' : 'Nobody here yet.')]));
  if (held) rowOf(held.closest('tr').dataset.person)?.querySelector(held.tagName)?.focus({ preventScroll: true });
  paintChosen();
}
const rowOf = (id) => [...peopleRows.children].find((row) => row.dataset.person === id);

async function showPeople() {
  body.replaceChildren(peopleScreen());
  const lists = api('/api/staff/crm/lists').then((answer) => { state.lists = answer.lists; paintLists(); }, notLoaded);
  await Promise.all([people.open(), lists]);
}

// ---------- Bulk changes ----------
const BULK = { owner: 'Set the owner', stage: 'Set the stage', kind: 'Set the type', leadStatus: 'Set the lead status', tag: 'Add a tag', untag: 'Remove a tag',
  dncOn: 'Mark do not contact', dncOff: 'Allow contact again' };
function chooseShown(on) {
  for (const person of people.rows.slice(0, people.limit)) if (on) state.chosen.add(person.id); else state.chosen.delete(person.id);
  paintRows();
}
// The box that chooses everyone shown, and the bar at the bottom of the list while someone is chosen.
function paintChosen() {
  const shown = people.rows.slice(0, people.limit);
  const total = state.chosen.size;
  allBox.checked = shown.length > 0 && shown.every((person) => state.chosen.has(person.id));
  bulkBar.hidden = !total;
  if (!total) return bulkBar.replaceChildren();
  if (!bulkBar.childElementCount) bulkBar.append(bulkForm());
  bulkBar.querySelector('.ct-bulk-count').textContent = many(total, 'person', 'people') + ' chosen';
  const all = bulkBar.querySelector('.ct-all');
  all.textContent = 'Choose all ' + shown.length + ' shown';
  all.hidden = allBox.checked;
}
function bulkForm() {
  const action = el('select', {}, options(BULK, 'owner'));
  const slot = el('div', { class: 'ct-bulk-value' });
  const note = sheetNote();
  const apply = el('button', { type: 'submit', class: 'button primary', text: 'Apply' });
  const words = (maxlength, required) => () => el('input', { type: 'text', autocomplete: 'off', maxlength, required });
  const values = { owner: ['Owner', () => teamSelect()], stage: ['Stage', () => el('select', {}, options(STAGES, 'lead'))], kind: ['Type', () => el('select', {}, options(KINDS, 'graduate'))],
    leadStatus: ['Lead status', () => el('select', {}, options(LEAD_STATUS, 'new'))], tag: ['Tag', words('30', true)], untag: ['Tag', words('30', true)], dncOn: ['Reason', words('200')] };
  let value = null;
  const pick = () => {
    const [label, make] = values[action.value] || [];
    value = make?.() || null;
    slot.replaceChildren(...(value ? [labelled(label, value)] : []));
  };
  action.addEventListener('change', pick);
  pick();
  const clear = () => {
    const [first] = state.chosen;
    state.chosen.clear();
    paintRows();
    rowOf(first)?.querySelector('input').focus({ preventScroll: true });
  };
  return el('form', { class: 'ct-bulk-form', onsubmit: (event) => {
    event.preventDefault();
    once(apply, note, async () => {
      const kind = action.value;
      const ids = [...state.chosen];
      const change = { dncOn: { action: 'dnc', value: true, reason: value?.value }, dncOff: { action: 'dnc', value: false } }[kind] || { action: kind, value: value.value };
      const { changed } = await api('/api/staff/crm/people/bulk', { method: 'POST', data: { ids, ...change } });
      peopleChanged();
      state.chosen.clear();
      paintRows();
      say(feedback, !changed ? 'Nobody changed: it was so already.' : 'Changed ' + changed + ' of ' + many(ids.length, 'person', 'people') + '.' + (changed < ids.length ? ' The rest had it already.' : ''));
      goOn(feedback);
      await people.again();
    });
  } }, el('strong', { class: 'ct-bulk-count' }), el('button', { type: 'button', class: 'crm-link ct-all', onclick: () => chooseShown(true) }), labelled('Change', action), slot,
  el('div', { class: 'portal-actions' }, apply, button('Clear choice', clear)), note);
}

// ---------- Shared parts of the sheets ----------
const sheetNote = () => el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
// A fold of a sheet. title: its heading, or [its heading, what the closed fold says beside it].
const fold = (title, ...parts) => {
  const [text, about] = [title].flat();
  return el('details', { class: 's-fold ct-fold' }, el('summary', {}, el('h3', { text }), about ? el('span', { class: 'gh-small', text: about }) : null), ...parts);
};
// A part of a sheet: its heading, and beside it what can be added there.
const part = (title, action = null) => el('div', { class: 'ct-part' }, el('h3', { text: title }), action);
// Only what we know: an empty line says nothing.
const facts = (list) => answerList(list.filter(([, value]) => value));
const miniRow = (name, about, open) => el('li', {}, el('button', { type: 'button', class: 'ct-mini-row', onclick: open }, el('span', { text: name }), el('span', { class: 'gh-small', text: about })));
const miniList = (rows, key) => (rows.length ? el('ul', { class: 'ct-mini' }, shortList(rows, key)) : null);
const dealRows = (deals, key) => miniList(deals.map((deal) => miniRow(deal.name, DEAL_STAGES[deal.stage] + ' · ' + money(deal.amountCents), () => openDeal(deal.id))), 'deals:' + key);
// Someone else saved this record first. Nothing of ours was saved, and the sheet shows it as it is now.
const orReload = (note, refresh, work) => work().catch((error) => {
  if (!/^Someone else changed/.test(error.message) || !inSight(note)) throw error;
  return refresh(error.message);
});
// The sheet is drawn again after a change, and what was done is said at the top, where the focus goes. What was typed in its other forms
// and not saved yet is put back, and whoever is typing there stays there: before this, a note was gone when the details were saved first
// (QA 23 Dec 2026).
const boxesIn = (form) => [...form.querySelectorAll('input, select, textarea')];
const valueOf = (box) => (box.type === 'checkbox' ? Boolean(box.checked) : box.value);
const asDrawn = new WeakMap(); // form -> what its boxes held when it was drawn
function drawSheet(content, parts, note, message) {
  const kept = [];
  const at = document.activeElement;
  [...content.querySelectorAll('form')].forEach((form, place) => {
    if (form.querySelector('[type="submit"]').disabled) return; // the one that was saved
    boxesIn(form).forEach((box, index, all) => {
      const typed = valueOf(box) !== asDrawn.get(form)[index];
      if (typed || box === at) kept.push({ place, index, of: all.length, typed, value: valueOf(box), held: box === at, cursor: box === at && box.selectionStart });
    });
  });
  content.replaceChildren(...parts.flat().filter(Boolean));
  const forms = [...content.querySelectorAll('form')];
  for (const form of forms) asDrawn.set(form, boxesIn(form).map(valueOf));
  let back = null;
  for (const { place, index, of, typed, value, held, cursor } of kept) {
    const boxes = forms[place] ? boxesIn(forms[place]) : [];
    if (boxes.length !== of) continue; // other boxes than before: a lead became a customer meanwhile
    const box = boxes[index];
    if (typed) {
      box[box.type === 'checkbox' ? 'checked' : 'value'] = value;
      box.dispatchEvent(new Event('change')); // what shows or hides with it
    }
    const around = box.closest('details');
    if (around) around.open = true;
    if (held) back = { box, cursor };
  }
  if (!message) return;
  say(note, message);
  if (!back) return note.focus();
  back.box.focus();
  if (Number.isInteger(back.cursor)) back.box.setSelectionRange?.(back.cursor, back.cursor);
}

const ENTRY_TONE = { active: 'good', removed: 'bad', spam: 'bad', booked: 'info', done: 'good', new: 'info', replied: 'good', converted: 'good' };
const inWords = (status) => status.charAt(0).toUpperCase() + status.slice(1).replace('_', ' ');
function entryList(items, key, onRemove = null) {
  if (!items.length) return el('p', { class: 'crm-meta', text: 'Nothing on record yet.' });
  return el('ol', { class: 'crm-timeline ct-timeline' }, shortList(items.map((item) => {
    const title = item.title || item.subject;
    const detail = item.detail || item.body;
    const byHand = item.createdBy && LOG_KINDS[item.type];
    const remove = onRemove && item.source === 'manual' && byHand && (item.createdBy === me.email || me.role === 'owner')
      ? el('button', { type: 'button', class: 'crm-link', text: 'Remove', 'aria-label': 'Remove this ' + ENTRY[item.type].toLowerCase(), onclick: (event) => onRemove(item, event.currentTarget) }) : null;
    return el('li', { 'data-type': item.type },
      el('p', { class: 'crm-meta', text: [ENTRY[item.type] || item.type, item.direction === 'in' ? 'from them' : item.direction === 'out' ? 'from us' : '',
        // A paid service has the day it was bought and no time (recPerson in server/crm-records.mjs sends noon).
        item.type === 'service' ? dateLabel(item.at) : when(item.at), byHand ? 'by ' + (item.createdBy === me.email ? 'you' : item.createdBy) : ''].filter(Boolean).join(' · ') }),
      title || item.status ? el('div', { class: 'crm-msg-head' }, title ? el('h4', { text: title }) : null,
        item.status ? chip(inWords(item.status), ENTRY_TONE[item.status]) : null) : null,
      detail ? longText(detail) : null, remove);
  }), key, 8));
}

function logForm({ personId = null, companyId = null, dealId = null }, done) {
  const kind = el('select', {}, options(LOG_KINDS, 'note'));
  const direction = el('select', {}, el('option', { value: '', text: 'Not set' }), el('option', { value: 'out', text: 'From us' }), el('option', { value: 'in', text: 'From them' }));
  const subject = el('input', { type: 'text', maxlength: '200' });
  const text = el('textarea', { rows: '3', maxlength: '4000' });
  const at = el('input', { type: 'datetime-local' });
  const note = sheetNote();
  const add = el('button', { type: 'submit', class: 'button primary', text: 'Add to timeline' });
  const way = labelled('Direction', direction);
  const sync = () => { way.hidden = kind.value === 'note'; };
  kind.addEventListener('change', sync);
  sync();
  return fold('Log a note, call or email', el('form', { class: 'ct-grid', onsubmit: (event) => {
    event.preventDefault();
    once(add, note, async () => {
      await api('/api/staff/crm/activities', { method: 'POST', data: { personId, companyId, dealId, kind: kind.value, direction: kind.value === 'note' ? '' : direction.value,
        subject: subject.value, body: text.value, occurredAt: at.value ? new Date(at.value).toISOString() : '' } });
      saved();
      await done('Added to the timeline.');
    });
  } }, labelled('Type', kind), way, labelled('Subject', subject, { wide: true }), labelled('Note', text, { wide: true }),
  labelled('When', at, { hint: 'Leave it empty for now.' }), el('div', { class: 'portal-actions is-wide' }, add), note));
}

// The company box: pick one from Contacts, or type a new name to add the company. The names are asked for when the box is used.
let companyNames = null;
function companyField(current = '', currentId = '') {
  const id = 'ct-companies-' + ++fieldCount;
  const list = el('datalist', { id });
  const input = el('input', { type: 'text', maxlength: '160', autocomplete: 'off', list: id, value: current || '' });
  input.addEventListener('focus', async () => {
    companyNames ||= api('/api/staff/crm/companies?page=0').then(({ companies: found }) => found.map((company) => company.name), () => { companyNames = null; return []; });
    list.replaceChildren(...(await companyNames).map((name) => el('option', { value: name })));
  }, { once: true });
  const field = labelled('Company', input);
  field.append(list);
  return { field, async resolve(kind = 'employer') {
    const name = input.value.trim();
    if (!name || name === current) return name ? currentId : '';
    const found = (await api('/api/staff/crm/companies?q=' + encodeURIComponent(name))).companies.find((company) => company.name.toLowerCase() === name.toLowerCase());
    if (found) return found.id;
    companyNames = null;
    return (await api('/api/staff/crm/companies', { method: 'POST', data: { name, kind } })).id;
  } };
}

const teamSelect = (chosen = '') => el('select', {}, el('option', { value: '', text: 'Nobody' }),
  ...(meta?.team || []).map((person) => el('option', { value: person.email, text: ownerName(person.email), selected: person.email === chosen || null })));

// ---------- One person ----------
function personDetails(person, refresh) {
  const customer = person.stage === 'customer' || person.stage === 'past_customer';
  const box = (type, maxlength, value) => el('input', { type, maxlength, value: value || '', autocomplete: 'off' });
  const f = {
    firstName: box('text', '80', person.firstName), lastName: box('text', '80', person.lastName), email: box('email', '254', person.email), phone: box('tel', '30', person.phone),
    jobTitle: box('text', '120', person.jobTitle), linkedinUrl: box('url', '300', person.linkedinUrl), city: box('text', '80', person.city),
    kind: el('select', {}, options(KINDS, person.kind)), stage: el('select', {}, options(STAGES, person.lifecycle)), leadStatus: el('select', {}, options(LEAD_STATUS, person.leadStatus)),
    owner: teamSelect(person.owner), emailStatus: el('select', {}, options(EMAIL_STATUS, person.emailStatus)), tags: box('text', '330', person.tags.join(', ')),
    consent: el('select', {}, options(CONSENT, person.consent)), consentNote: box('text', '200', person.consentNote),
    dnc: el('input', { type: 'checkbox', checked: person.dnc || null }), dncReason: box('text', '200', person.dncReason),
  };
  f.email.disabled = Boolean(person.candidateId);
  const company = companyField(person.companyName, person.companyId);
  const note = sheetNote();
  const noteField = labelled('Where they agreed', f.consentNote, { wide: true });
  const reasonField = labelled('Reason', f.dncReason, { wide: true });
  const sync = () => { noteField.hidden = f.consent.value === 'none'; reasonField.hidden = !f.dnc.checked; };
  f.consent.addEventListener('change', sync);
  f.dnc.addEventListener('change', sync);
  sync();
  const save = el('button', { type: 'submit', class: 'button primary', text: 'Save changes' });
  return el('form', { class: 'ct-grid', onsubmit: (event) => {
    event.preventDefault();
    once(save, note, () => orReload(note, refresh, async () => {
      const data = { updatedAt: person.updatedAt, tags: f.tags.value.split(','), dnc: f.dnc.checked, companyId: await company.resolve(f.kind.value === 'partner' ? 'partner' : 'employer') };
      for (const key of ['firstName', 'lastName', 'phone', 'jobTitle', 'linkedinUrl', 'city', 'kind', 'stage', 'leadStatus', 'owner', 'emailStatus', 'consent', 'consentNote', 'dncReason']) data[key] = f[key].value;
      if (!person.candidateId) data.email = f.email.value;
      await api('/api/staff/crm/people/' + encodeURIComponent(person.id), { method: 'PATCH', data });
      saved();
      await refresh('Saved.');
    }));
  } },
  labelled('First name', f.firstName), labelled('Last name', f.lastName), labelled('Email', f.email, { hint: person.candidateId ? 'From their customer account.' : '' }),
  labelled('Phone', f.phone), labelled('Job title', f.jobTitle), company.field, labelled('LinkedIn', f.linkedinUrl), labelled('City', f.city),
  labelled('Type', f.kind), customer ? el('div', { class: 'ct-field' }, el('span', { class: 'ct-label', text: 'Stage' }),
    el('p', { class: 'ct-fixed', text: STAGE[person.stage][0] + ', from paid services' })) : labelled('Stage', f.stage),
  labelled('Lead status', f.leadStatus), labelled('Owner', f.owner), labelled('Email status', f.emailStatus),
  labelled('Tags', f.tags, { hint: 'Separate tags with commas.' }), labelled('Marketing consent', f.consent), noteField,
  el('label', { class: 'ct-check-line is-wide' }, f.dnc, 'Do not contact'), reasonField,
  el('div', { class: 'portal-actions is-wide' }, save), note);
}

const openPerson = (id, message = '') => fillPerson(sheet('Person'), id, message);
async function fillPerson(content, id, message = '') {
  try {
    const [data, kit] = await Promise.all([api('/api/staff/crm/people/' + encodeURIComponent(id)), templates().catch(() => null), loadMeta()]);
    if (!content.isConnected) return;
    const { person } = data;
    const refresh = (text) => fillPerson(content, person.id, text);
    sheetTitle(nameOf(person));
    const note = sheetNote();
    const outside = (text, url, buttonStyle = 'secondary') => (url ? link(text, url, { external: true, buttonStyle }) : null);
    const copyButton = button('Copy email', async () => { copyButton.textContent = await copy(person.email) ? 'Copied' : 'Copy did not work'; });
    const quick = el('div', { class: 'portal-actions crm-quick' }, person.dnc ? null : outside('Email in Gmail', gmailCompose(kit?.mailbox || '', person.email), 'primary'),
      person.dnc ? null : outside('WhatsApp', person.whatsapp), person.linkedinUrl ? outside('LinkedIn', person.linkedinUrl) : person.name ? outside('Find on LinkedIn', linkedinSearch(person.name)) : null,
      copyButton, person.companyId ? button('Open company', () => openCompany(person.companyId)) : null);
    const duplicates = mergePanel(person, refresh);
    const fine = button('It is fine', () => once(fine, note, () => orReload(note, refresh, async () => {
      await api('/api/staff/crm/people/' + encodeURIComponent(person.id), { method: 'PATCH', data: { updatedAt: person.updatedAt, needsReview: false } });
      saved();
      await refresh('Marked as checked.');
    })));
    const review = person.needsReview ? el('div', { class: 'ct-review' }, el('p', {}, el('strong', { text: 'Check this record. ' }), person.reviewReason || ''),
      el('div', { class: 'portal-actions' }, button('Show possible duplicates', () => { duplicates.open = true; duplicates.querySelector('summary').focus(); }), fine)) : null;
    const removeEntry = (item, control) => once(control, note, async () => {
      await api('/api/staff/crm/activities/' + encodeURIComponent(item.id), { method: 'DELETE' });
      saved();
      await refresh('Entry removed.');
    });
    const today = dublinDay();
    const running = data.services.filter((service) => !service.removedAt && service.expiresOn >= today).length;
    const services = data.services.map((service) => el('li', { class: 'ct-mini-row' }, el('span', { text: service.label }),
      service.removedAt ? chip('Removed', 'bad') : service.expiresOn < today ? chip('Ended ' + dayLabel(service.expiresOn)) : chip('Until ' + dayLabel(service.expiresOn), 'good')));
    drawSheet(content, [person.dnc ? noContact(person.dncReason) : null,
      el('div', { class: 'crm-chips' }, stateChips(person), person.emailStatus === 'unknown' ? null : chip('Email ' + EMAIL_STATUS[person.emailStatus].toLowerCase(), person.emailStatus === 'valid' ? 'good' : 'warn')),
      person.candidateId ? customerLine({ id: person.candidateId, email: person.email, named: false }) : null, quick, note, review,
      facts([['Email', person.name ? person.email : ''], ['Phone', person.phone], ['Company', [person.companyName, person.jobTitle].filter(Boolean).join(' · ')], ['City', person.city], ['Owner', ownerName(person.owner)],
        ['Lead status', person.leadStatus === 'new' ? '' : LEAD_STATUS[person.leadStatus]], ['Tags', person.tags.join(', ')], ['Source', [...new Set([SOURCES[person.source] || person.source, person.sourceDetail])].filter(Boolean).join(' · ')],
        ['Marketing consent', [CONSENT[person.consent], person.consentNote].filter(Boolean).join(' · ')], ['Also known as', person.emails.slice(1).join(', ')]]),
      services.length ? fold(['Paid services', running ? running + ' active' : 'None active'], miniList(services, 'services:' + person.id)) : null,
      fold('Edit details', personDetails(person, refresh)), logForm({ personId: person.id }, refresh),
      part('Deals', button('New deal', () => dealForm({ personId: person.id, personEmail: person.email, name: nameOf(person) + ' · ' }))), dealRows(data.deals, person.id),
      part('Timeline'), entryList(data.timeline, 'timeline:' + person.id, removeEntry), duplicates, me.can.has('delete') ? erasePanel(person) : null], note, message);
  } catch (error) { sheetFailed(content, error); }
}

function mergePanel(person, refresh) {
  const results = el('ul', { class: 'ct-mini' });
  const note = sheetNote();
  const email = el('input', { type: 'email', maxlength: '254', autocomplete: 'off', required: true });
  const offer = (other) => el('li', { class: 'ct-mini-row' }, el('span', {}, el('strong', { text: nameOf(other) }), ' ', el('span', { class: 'gh-small', text: other.email })),
    sureButton('Merge into this person', 'Merge ' + other.email + ' now?', note, async () => {
      await api('/api/staff/crm/people/' + encodeURIComponent(person.id) + '/merge', { method: 'POST', data: { otherId: other.id } });
      saved();
      email.value = '';
      await refresh('Merged. ' + other.email + ' now opens this record.');
    }));
  const find = el('button', { type: 'submit', class: 'button secondary', text: 'Find' });
  const panel = fold('Duplicates and merging',
    el('p', { class: 'crm-meta', text: 'Merging keeps this record, fills its blanks from the other one, and moves the other’s timeline and deals here. The other email keeps pointing to this person.' }),
    results,
    el('form', { class: 'ct-grid', onsubmit: (event) => {
      event.preventDefault();
      once(find, note, async () => {
        const found = await personByEmail(email.value);
        if (!found || found.id === person.id) throw new Error('Nobody else in Contacts has that email.');
        results.replaceChildren(offer(found));
        say(note, '');
      });
    } }, labelled('Merge another email into this person', email, { wide: true }), el('div', { class: 'portal-actions is-wide' }, find)), note);
  panel.addEventListener('toggle', async () => {
    if (!panel.open || results.dataset.loaded) return;
    results.dataset.loaded = '1';
    try {
      const found = (await api('/api/staff/crm/people/' + encodeURIComponent(person.id) + '/duplicates')).people;
      results.replaceChildren(...(found.length ? found.map(offer) : [el('li', { class: 'crm-meta', text: 'No likely duplicates: no one shares this phone, full name or LinkedIn page.' })]));
    } catch (error) { results.dataset.loaded = ''; say(note, error.message, true); }
  });
  return panel;
}

function erasePanel(person) {
  const note = sheetNote();
  // Addresses the team merged into this person go too, so they stand in the question: a wrong merge can be seen here.
  const merged = person.emails.slice(1).join(', ');
  const panel = fold('Erase (owner)', ...person.candidateId
    ? [el('p', { class: 'crm-meta', text: 'This person is a customer, so the record goes with their account. They ask for it on their dashboard, and you complete it in Operations > Engine.' })]
    : [el('p', { class: 'crm-meta', text: 'For a request to be forgotten.' }), sureButton('Erase this person', 'Erase ' + person.email + ' for good?', note, async () => {
      const result = await api('/api/staff/crm/people/' + encodeURIComponent(person.id), { method: 'DELETE' });
      state.chosen.delete(person.id);
      leaveSheet(note, person.email + ' was erased.' + whatStays(result));
    }, { danger: true, warn: 'This removes their record, timeline, log-in, website forms, WhatsApp chat, the email drafts to them, the emails they sent to support and a saved list that searches for them' + (merged ? ', also what came from ' + merged : '')
      + '. It takes their email out of every task and note, and their name out of those about them. It keeps their email out of imports, the scraper feed and Hiring contacts. It cannot be undone.' }), note]);
  panel.classList.add('ct-erase');
  return panel;
}

async function personForm(opener) {
  await loadMeta();
  const box = (type, maxlength) => el('input', { type, maxlength, autocomplete: 'off' });
  const f = { email: box('email', '254'), firstName: box('text', '80'), lastName: box('text', '80'), phone: box('tel', '30'), jobTitle: box('text', '120'),
    kind: el('select', {}, options(KINDS, 'graduate')), stage: el('select', {}, options(STAGES, 'lead')), owner: teamSelect(me.email) };
  f.email.required = true;
  const company = companyField();
  const note = sheetNote();
  const submit = el('button', { type: 'submit', class: 'button primary', text: 'Add person' });
  const content = el('form', { class: 'ct-grid', onsubmit: async (event) => {
    event.preventDefault();
    // One request per add: a double click found the first still saving and sent a second (QA 17 Dec H14).
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const companyId = await company.resolve(f.kind.value === 'partner' ? 'partner' : 'employer');
      const { id } = await api('/api/staff/crm/people', { method: 'POST', data: { email: f.email.value, firstName: f.firstName.value, lastName: f.lastName.value,
        phone: f.phone.value, jobTitle: f.jobTitle.value, kind: f.kind.value, stage: f.stage.value, owner: f.owner.value, companyId } });
      added(submit, (text) => openPerson(id, text), 'Added to Contacts.');
    } catch (error) {
      sayWhy(note, feedback, error);
      submit.disabled = false;
      refocus(submit, note, true);
    }
  } }, labelled('Email', f.email, { wide: true }), labelled('First name', f.firstName), labelled('Last name', f.lastName), labelled('Phone', f.phone),
  labelled('Job title', f.jobTitle), company.field, labelled('Type', f.kind), labelled('Stage', f.stage), labelled('Owner', f.owner),
  el('div', { class: 'portal-actions is-wide' }, submit), note);
  cameFrom = opener;
  openSheet({ kicker: 'Contacts', title: 'Add a person', body: content, opener });
  f.email.focus();
}

// ---------- Companies ----------
const companyRows = el('tbody');
const companySearch = el('input', { type: 'search', maxlength: '120', autocomplete: 'off' });
const companyKinds = pickRow('Company types', [['', 'All'], ...Object.entries(COMPANY_KINDS)], (key) => { state.company.kind = key; return companies.first(); });
const companies = longList(async (page) => {
  const query = new URLSearchParams({ page: String(page) });
  for (const [key, value] of Object.entries(state.company)) if (value) query.set(key, value);
  const data = await api('/api/staff/crm/companies?' + query);
  return { rows: data.companies, data };
}, paintCompanies);
let companyView = null;

function paintCompanies() {
  const { kind, q } = state.company;
  companyKinds.paint(companies.data.counts, kind);
  countLine(companies, q ? null : companies.data.counts[kind || 'all'], ['company', 'companies']);
  const cell = (name, text) => el('td', { class: name, title: text || null, text: text || '—' });
  redraw(companyRows, ...(companies.rows.length ? companies.rows.slice(0, companies.limit).map((company) => el('tr', {},
    el('td', { class: 'ct-name' }, el('button', { type: 'button', class: 'crm-link ct-open', 'data-id': company.id, title: company.name, text: company.name, onclick: () => openCompany(company.id) }),
      company.domain ? el('span', { class: 'ct-email', title: company.domain, text: company.domain }) : null),
    cell('ct-kind', COMPANY_KINDS[company.kind]), cell('ct-people-count', String(company.people)), cell('ct-wide', company.openDeals ? company.openDeals + ' · ' + money(company.openCents) : ''),
    cell('ct-wide', [company.industry, company.city].filter(Boolean).join(' · ')), cell('ct-owner', ownerName(company.owner))))
    : [noneRow(6, kind || q ? 'No companies match.' : 'No companies yet.')]));
}

function showCompanies() {
  if (!companyView) {
    let typing = 0;
    companySearch.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { state.company.q = companySearch.value.trim(); companies.first(); }, 250); });
    companyView = el('div', { class: 'ct-company-view' }, companyKinds.row,
      el('form', { class: 'crm-toolbar', role: 'search', 'aria-label': 'Filter companies', onsubmit: (event) => event.preventDefault() }, el('label', { class: 'crm-grow' }, 'Search', companySearch)),
      el('table', { class: 'gh-founder-table ct-table ct-companies' }, el('thead', {}, el('tr', {}, [['Company', 'ct-name'], ['Type', 'ct-kind'], ['People', 'ct-people-count'], ['Open deals', 'ct-wide'],
        ['Industry and city', 'ct-wide'], ['Owner', 'ct-owner']].map(([text, name]) => el('th', { scope: 'col', class: name, text })))), companyRows),
      el('div', { class: 'portal-actions' }, companies.button));
  }
  body.replaceChildren(companyView);
  return companies.open();
}

const COMPANY_SIZES = Object.fromEntries(['1-10', '11-50', '51-200', '201-1000', '1000+'].map((size) => [size, size + ' people']));
function companyFields(company = {}) {
  const box = (type, maxlength, value) => el('input', { type, maxlength, value: value || '', autocomplete: 'off' });
  const f = { name: box('text', '160', company.name), website: box('text', '300', company.website), linkedinUrl: box('url', '300', company.linkedinUrl),
    kind: el('select', {}, options(COMPANY_KINDS, company.kind || 'employer')), industry: box('text', '80', company.industry), size: el('select', {}, options(COMPANY_SIZES, company.size, 'Not known')),
    city: box('text', '80', company.city), owner: teamSelect(company.owner) };
  f.name.required = true;
  return f;
}
const companyData = (f) => Object.fromEntries(Object.entries(f).map(([key, control]) => [key, control.value]));
const companyGrid = (f) => [labelled('Name', f.name, { wide: true }), labelled('Website', f.website), labelled('LinkedIn page', f.linkedinUrl),
  labelled('Type', f.kind), labelled('Industry', f.industry), labelled('Size', f.size), labelled('City', f.city), labelled('Owner', f.owner)];

async function companyForm() {
  await loadMeta();
  const f = companyFields();
  const note = sheetNote();
  const add = el('button', { type: 'submit', class: 'button primary', text: 'Add company' });
  showSheet('Contacts', 'Add a company', el('form', { class: 'ct-grid', onsubmit: (event) => {
    event.preventDefault();
    once(add, note, async () => {
      const { id } = await api('/api/staff/crm/companies', { method: 'POST', data: { ...companyData(f), domain: '' } });
      companyNames = null;
      added(add, (text) => openCompany(id, text), 'Company added.');
    });
  } }, companyGrid(f), el('div', { class: 'portal-actions is-wide' }, add), note));
  f.name.focus();
}

const openCompany = (id, message = '') => fillCompany(sheet('Company'), id, message);
async function fillCompany(content, id, message = '') {
  try {
    const [data] = await Promise.all([api('/api/staff/crm/companies/' + encodeURIComponent(id)), loadMeta()]);
    if (!content.isConnected) return;
    const { company } = data;
    const refresh = (text) => fillCompany(content, id, text);
    const address = '/api/staff/crm/companies/' + encodeURIComponent(id);
    sheetTitle(company.name);
    const f = companyFields(company);
    const note = sheetNote();
    const formNote = sheetNote();
    const save = el('button', { type: 'submit', class: 'button primary', text: 'Save changes' });
    const form = el('form', { class: 'ct-grid', onsubmit: (event) => {
      event.preventDefault();
      once(save, formNote, () => orReload(formNote, refresh, async () => {
        await api(address, { method: 'PATCH', data: { ...companyData(f), updatedAt: company.updatedAt } });
        saved();
        companyNames = null;
        await refresh('Saved.');
      }));
    } }, companyGrid(f), el('div', { class: 'portal-actions is-wide' }, save), formNote);
    const outside = (text, url) => (url ? link(text, url, { external: true, buttonStyle: 'secondary' }) : null);
    const people = data.people.map((person) => miniRow(nameOf(person), [person.jobTitle, STAGE[person.stage]?.[0]].filter(Boolean).join(' · '), () => openPerson(person.id)));
    const open = [outside(company.domain || 'Website', company.website), outside('LinkedIn', company.linkedinUrl)].filter(Boolean);
    drawSheet(content, [open.length ? el('div', { class: 'portal-actions crm-quick' }, open) : null, note,
      facts([['Type', COMPANY_KINDS[company.kind]], ['Website', company.website ? null : company.domain], ['Industry', company.industry], ['Size', COMPANY_SIZES[company.size]], ['City', company.city], ['Owner', ownerName(company.owner)]]),
      fold('Edit details', form), logForm({ companyId: company.id }, refresh),
      part('People'), miniList(people, 'people:' + id) || el('p', { class: 'crm-meta', text: 'Nobody yet. Choose this company on a person to link them.' }),
      part('Deals', button('New deal', () => dealForm({ companyId: company.id, companyName: company.name, name: company.name + ' · ' }))), dealRows(data.deals, id),
      part('Timeline'), entryList(data.timeline, 'timeline:' + id),
      me.can.has('delete') ? el('div', { class: 'portal-actions' }, sureButton('Remove company', 'Remove ' + company.name + ' for good?', note, async () => {
        await api(address, { method: 'DELETE' });
        companyNames = null;
        leaveSheet(note, company.name + ' was removed.');
      }, { danger: true })) : null], note, message);
  } catch (error) { sheetFailed(content, error); }
}

// ---------- Deals ----------
const board = el('div', { class: 'crm-board ct-deals', 'aria-label': 'Deals by stage' });
const CLOSED = ['won', 'lost'];
let deals = [];

function dealCard(deal) {
  const closed = CLOSED.includes(deal.stage);
  const late = Boolean(!closed && deal.closeOn && deal.closeOn < dublinDay());
  const open = () => openDeal(deal.id);
  const card = el('li', { class: 'crm-card' + (late ? ' is-late' : ''), 'data-id': deal.id, tabindex: '0', role: 'button', 'aria-label': deal.name + ', ' + money(deal.amountCents) + ', ' + DEAL_STAGES[deal.stage],
    onclick: open, onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } } },
  el('h4', { text: deal.name }), oneLine([money(deal.amountCents), deal.personName || deal.companyName, deal.closeOn && !late ? (closed ? 'closed ' : 'closes ') + dayLabel(deal.closeOn) : '']),
  // Colour is for what needs someone now: a day that has passed.
  late ? chip('Overdue, ' + shortWhen(deal.closeOn), 'bad') : null);
  draggable(card, 'deal:' + deal.id);
  return card;
}

async function loadDeals() {
  asking();
  try {
    deals = (await api('/api/staff/crm/deals')).deals;
  } catch (error) { return notLoaded(error); }
  if (state.object !== 'deals') return;
  const open = deals.filter((deal) => !CLOSED.includes(deal.stage));
  const total = (list) => money(list.reduce((sum, deal) => sum + deal.amountCents, 0));
  counts.textContent = open.length ? many(open.length, 'open deal', 'open deals') + ' · ' + total(open) : 'No open deals';
  redraw(board, ...Object.entries(DEAL_STAGES).map(([stage, label]) => {
    const mine = deals.filter((deal) => deal.stage === stage);
    const cards = el('ul', { class: 'crm-cards' }, mine.length ? shortList(mine.map(dealCard), 'stage:' + stage) : el('li', { class: 'crm-none', text: 'None' }));
    dropTarget(cards, 'deal', (id) => moveDeal(id, stage));
    return el('section', { class: 'crm-col', 'data-stage': stage }, el('h3', {}, label, el('span', { class: 'crm-col-count', text: String(mine.length) })),
      mine.length ? el('p', { class: 'crm-meta ct-col-value', text: total(mine) }) : null, cards);
  }));
}

async function moveDeal(id, stage) {
  const deal = deals.find((item) => item.id === id);
  if (!deal || deal.stage === stage) return;
  try {
    await api('/api/staff/crm/deals/' + encodeURIComponent(id), { method: 'PATCH', data: { updatedAt: deal.updatedAt, stage } });
    say(feedback, deal.name + ' moved to ' + DEAL_STAGES[stage] + '.');
  } catch (error) { fail(error); }
  loadDeals();
}

function showDeals() {
  body.replaceChildren(board, el('p', { class: 'crm-meta' }, 'Open a deal to change it', el('span', { class: 'crm-drag', text: ', or drag it to another stage' }),
    '. Won and lost deals stay here for 180 days.'));
  return loadDeals();
}

function dealFields(deal = {}) {
  const f = {
    name: el('input', { type: 'text', maxlength: '160', required: true, autocomplete: 'off', value: deal.name || '' }), stage: el('select', {}, options(DEAL_STAGES, deal.stage || 'new')),
    amount: el('input', { type: 'text', inputmode: 'decimal', maxlength: '12', autocomplete: 'off', value: deal.amountCents ? (deal.amountCents / 100).toFixed(2) : '' }),
    closeOn: el('input', { type: 'date', value: deal.closeOn || '' }),
    service: el('select', {}, options(Object.fromEntries((meta?.services || []).map((service) => [service.service, service.label])), deal.service || '', 'Not a listed service')),
    person: el('input', { type: 'email', maxlength: '254', value: deal.personEmail || '', autocomplete: 'off' }), company: companyField(deal.companyName, deal.companyId),
    owner: teamSelect(deal.owner ?? me.email), lostReason: el('input', { type: 'text', maxlength: '200', autocomplete: 'off', value: deal.lostReason || '' }),
  };
  return { ...f, async data() {
    const email = f.person.value.trim().toLowerCase();
    const found = email ? await personByEmail(email) : null;
    if (email && !found) throw new Error('Add ' + email + ' to Contacts first, or leave the person empty.');
    return { name: f.name.value, stage: f.stage.value, amount: f.amount.value, closeOn: f.closeOn.value, service: f.service.value, personId: found?.id || '',
      companyId: await f.company.resolve(), owner: f.owner.value, lostReason: f.lostReason.value };
  } };
}

function dealGrid(f) {
  const lost = labelled('Why it was lost', f.lostReason, { wide: true });
  const sync = () => { lost.hidden = f.stage.value !== 'lost'; };
  f.stage.addEventListener('change', sync);
  sync();
  return [labelled('Deal', f.name, { wide: true }), labelled('Stage', f.stage), labelled('Amount (euro)', f.amount), labelled('Close date', f.closeOn),
    labelled('Service', f.service), labelled('Person (email)', f.person), f.company.field, labelled('Owner', f.owner), lost];
}

async function dealForm(start = {}) {
  await loadMeta();
  const f = dealFields(start);
  const note = sheetNote();
  const add = el('button', { type: 'submit', class: 'button primary', text: 'Open deal' });
  showSheet('Contacts', 'New deal', el('form', { class: 'ct-grid', onsubmit: (event) => {
    event.preventDefault();
    once(add, note, async () => {
      const { id } = await api('/api/staff/crm/deals', { method: 'POST', data: await f.data() });
      added(add, (text) => openDeal(id, text), 'Deal opened.');
    });
  } }, dealGrid(f), el('div', { class: 'portal-actions is-wide' }, add), note));
  f.name.focus();
}

const openDeal = (id, message = '') => fillDeal(sheet('Deal'), id, message);
async function fillDeal(content, id, message = '') {
  try {
    const [answer] = await Promise.all([api('/api/staff/crm/deals'), loadMeta()]);
    const deal = answer.deals.find((item) => item.id === id);
    if (!deal) throw new Error('This deal was removed, or it closed more than 180 days ago.');
    if (!content.isConnected) return;
    const address = '/api/staff/crm/deals/' + encodeURIComponent(id);
    const refresh = (text) => fillDeal(content, id, text);
    sheetTitle(deal.name);
    const f = dealFields(deal);
    const note = sheetNote();
    const formNote = sheetNote();
    const save = el('button', { type: 'submit', class: 'button primary', text: 'Save changes' });
    const form = el('form', { class: 'ct-grid', onsubmit: (event) => {
      event.preventDefault();
      once(save, formNote, () => orReload(formNote, refresh, async () => {
        await api(address, { method: 'PATCH', data: { ...await f.data(), updatedAt: deal.updatedAt } });
        saved();
        await refresh('Saved.');
      }));
    } }, dealGrid(f), el('div', { class: 'portal-actions is-wide' }, save), formNote);
    const links = [deal.personId ? button('Open ' + (deal.personName || 'person'), () => openPerson(deal.personId)) : null,
      deal.companyId ? button('Open ' + (deal.companyName || 'company'), () => openCompany(deal.companyId)) : null,
      me.can.has('delete') ? sureButton('Remove deal', 'Remove it for good?', note, async () => {
        await api(address, { method: 'DELETE' });
        leaveSheet(note, 'Deal removed.');
      }, { danger: true }) : null].filter(Boolean);
    drawSheet(content, [note, form, el('div', { class: 'portal-actions' }, links), logForm({ dealId: id, personId: deal.personId, companyId: deal.companyId }, refresh)], note, message);
  } catch (error) { sheetFailed(content, error); }
}

// ---------- Imports ----------
// RFC 4180 CSV: quoted cells, doubled quotes, line breaks inside quotes, a byte-order mark, and comma, semicolon or tab.
export function parseCsv(text) {
  const source = text.replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const count = (character) => firstLine.split(character).length - 1;
  const delimiter = count('\t') > count(',') && count('\t') > count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const character = source[i];
    if (quoted) {
      if (character === '"' && source[i + 1] === '"') { cell += '"'; i++; } else if (character === '"') quoted = false; else cell += character;
    } else if (character === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (character === delimiter) { row.push(cell); cell = ''; }
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += character;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((cells) => cells.map((value) => value.trim())).filter((cells) => cells.some(Boolean));
}

// The text of a CSV file. Excel's plain "CSV" is Windows-1252, not UTF-8: read as UTF-8, "Seán" lost its fada (QA 23 Dec 2026).
export function csvText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

// The server holds the same limit (REC_IMPORT_MAX in crm-records.mjs).
const IMPORT_MAX = 5000;
const FIELDS = { '': 'Leave out', email: 'Email', firstName: 'First name', lastName: 'Last name', name: 'Full name', phone: 'Phone', jobTitle: 'Job title',
  company: 'Company', domain: 'Company domain', website: 'Company website', linkedinUrl: 'LinkedIn', city: 'City', tags: 'Tags', emailStatus: 'Email status' };
const GUESSES = [[/e-?mail.*(status|valid|verif)|verification/i, 'emailStatus'], [/linked\s*in/i, 'linkedinUrl'], [/e-?mail/i, 'email'],
  [/^(first|given|fore)/i, 'firstName'], [/^(last|sur|family)/i, 'lastName'], [/^(full\s*)?name$|^contact(\s*name)?$/i, 'name'], [/phone|mobile|tel/i, 'phone'],
  [/domain/i, 'domain'], [/web\s*site|^url$|homepage/i, 'website'], [/title|position|job|role/i, 'jobTitle'], [/company|organi[sz]ation|employer|account|business/i, 'company'],
  [/city|town|location/i, 'city'], [/tags?$|labels?$|groups?$/i, 'tags']];
function guessField(header, taken) {
  for (const [pattern, key] of GUESSES) if (pattern.test(header) && !taken.has(key)) return key;
  return '';
}
const STATUS_WORDS = [[/^(valid|verified|deliverable|ok)$/i, 'valid'], [/risky|catch.?all|accept.?all|unknown/i, 'risky'], [/invalid|undeliverable|bad/i, 'invalid'], [/bounce/i, 'bounced']];
const emailState = (value) => STATUS_WORDS.find(([pattern]) => pattern.test(value || ''))?.[1] || 'unknown';
const looksLikeEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || '').trim());

function importer(onDone) {
  const file = el('input', { type: 'file', accept: '.csv,text/csv' });
  const area = el('div', { class: 'ct-import-area' });
  const note = sheetNote();
  const stop = (text) => { say(note, text, true); note.focus(); };
  file.addEventListener('change', async () => {
    say(note, '');
    area.replaceChildren();
    const chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 5 * 1024 * 1024) return stop('Choose a CSV of 5 MB or less, or split it into parts.');
    let rows;
    try { rows = parseCsv(csvText(await chosen.arrayBuffer())); } catch { return stop('This file could not be read as a CSV.'); }
    if (rows.length < 2) return stop('The file needs a header row and at least one person.');
    if (rows.length > IMPORT_MAX + 1) return stop('Import at most 5,000 people at a time. Split this file into parts.');
    mapping(chosen.name, rows[0], rows.slice(1));
  });
  function mapping(fileName, headers, rows) {
    const taken = new Set();
    const selects = headers.map((header, index) => {
      const guess = guessField(header, taken);
      if (guess) taken.add(guess);
      const select = el('select', { 'aria-label': 'Field for column ' + (header || index + 1) }, options(FIELDS, guess));
      select.addEventListener('change', preview);
      return select;
    });
    const kind = el('select', {}, options(KINDS, 'graduate'));
    const stage = el('select', {}, options(STAGES, 'prospect'));
    const sourceDetail = el('input', { type: 'text', maxlength: '120', required: true, autocomplete: 'off' });
    const consent = el('select', {}, options({ none: CONSENT.none, opt_in: CONSENT.opt_in, legitimate_interest: CONSENT.legitimate_interest }, 'none'));
    const consentNote = el('input', { type: 'text', maxlength: '200', autocomplete: 'off' });
    const consentField = labelled('Where they agreed', consentNote, { wide: true });
    const syncConsent = () => { consentField.hidden = consent.value !== 'opt_in'; };
    consent.addEventListener('change', syncConsent);
    syncConsent();
    const summary = el('p', { class: 'crm-counts', 'aria-live': 'polite' });
    const sample = el('ul', { class: 'ct-sample' });
    const go = el('button', { type: 'submit', class: 'button primary', text: 'Import' });
    const mapped = () => {
      const map = Object.fromEntries(selects.map((select, index) => [select.value, index]).filter(([key]) => key));
      return rows.map((cells) => {
        const person = {};
        for (const [key, index] of Object.entries(map)) person[key] = cells[index] ?? '';
        if ('emailStatus' in person) person.emailStatus = emailState(person.emailStatus);
        return person;
      });
    };
    function preview() {
      const seen = new Set();
      const people = mapped();
      let valid = 0;
      let repeated = 0;
      for (const person of people) {
        const email = String(person.email || '').trim().toLowerCase();
        if (!looksLikeEmail(email)) continue;
        if (seen.has(email)) repeated++; else { seen.add(email); valid++; }
      }
      const hasEmail = selects.some((select) => select.value === 'email');
      summary.textContent = hasEmail ? `${many(rows.length, 'row', 'rows')}: ${valid} with an email${repeated ? ', ' + repeated + ' repeated' : ''}, ${rows.length - valid - repeated} without a usable email. The first ones:`
        : 'Choose which column holds the email address.';
      go.disabled = !hasEmail || !valid;
      sample.replaceChildren(...people.slice(0, 3).map((person) => el('li', { text: [person.name || [person.firstName, person.lastName].filter(Boolean).join(' '), person.email,
        person.company || person.domain || person.website, person.jobTitle].filter(Boolean).join(' · ') || 'An empty row' })));
    }
    preview();
    const result = el('div', { class: 'ct-result', tabindex: '-1' });
    const form = el('form', { class: 'ct-import', onsubmit: (event) => {
      event.preventDefault();
      once(go, note, async () => {
        const people = mapped();
        const totals = { added: 0, updated: 0, skipped: 0, problems: [], phones: 0, phoneProblems: [] };
        let importId = '';
        try {
          for (let start = 0; start < people.length; start += 500) {
            say(note, 'Importing ' + Math.min(start + 500, people.length) + ' of ' + people.length + '…');
            const part = await api('/api/staff/crm/imports', { method: 'POST', data: { importId, fileName, kind: kind.value, stage: stage.value, sourceDetail: sourceDetail.value,
              consent: consent.value, consentNote: consentNote.value, rows: people.slice(start, start + 500) } });
            importId = part.importId;
            totals.added += part.added; totals.updated += part.updated; totals.skipped += part.skipped;
            const inFile = (problem) => ({ ...problem, row: problem.row + start + 1 });
            totals.problems.push(...part.problems.map(inFile));
            totals.phones += part.phonesDropped;
            totals.phoneProblems.push(...part.phoneProblems.map(inFile));
          }
        } catch (error) {
          if (importId) onDone();
          throw new Error(error.message + (importId ? ' The rows sent before this stay in the import; you can undo it below.' : ''));
        }
        peopleChanged();
        companyNames = null;
        say(note, '');
        const reasons = (problems) => (problems.length ? el('ul', { class: 'ct-problems' }, problems.slice(0, 25).map((problem) => el('li', { text: 'Row ' + problem.row + ': ' + problem.reason }))) : null);
        result.replaceChildren(...[el('p', {}, el('strong', { text: 'Done. ' }), `${totals.added} added, ${totals.updated} already in Contacts (only their blank fields were filled), ${totals.skipped} left out.`),
          reasons(totals.problems),
          totals.phones ? el('p', { text: (totals.phones === 1 ? '1 phone number was' : totals.phones + ' phone numbers were')
            + ' not saved, because the cell does not hold one phone number. The people are in Contacts.' }) : null,
          reasons(totals.phoneProblems),
          el('p', { class: 'crm-meta', text: 'Changed your mind? Undo it below: people the team has not touched yet are removed.' })].filter(Boolean));
        // Done once: the same rows are not sent again by a second press.
        form.replaceChildren(result);
        file.value = '';
        result.focus();
        onDone();
      });
    } },
    el('h3', { text: 'Match the columns' }),
    el('div', { class: 'ct-map' }, headers.map((header, index) => el('div', { class: 'ct-map-row' },
      el('span', { class: 'ct-map-head', title: [header, rows[0]?.[index]].filter(Boolean).join(': ') || null }, el('strong', { text: header || 'Column ' + (index + 1) }), el('span', { class: 'gh-small', text: rows[0]?.[index] || '' })), selects[index]))),
    summary, sample,
    el('h3', { text: 'These people are' }),
    el('div', { class: 'ct-grid' }, labelled('Type', kind), labelled('Stage', stage), labelled('Where the list came from', sourceDetail, { wide: true }),
      labelled('Marketing consent', consent, { wide: true, hint: 'Choose consent only when you can show where they agreed. Imported people are never emailed in bulk without it.' }), consentField),
    el('div', { class: 'portal-actions' }, go));
    area.replaceChildren(form);
  }
  return el('section', { class: 'ct-card' }, el('h3', { text: 'Import a CSV' }),
    el('p', { class: 'crm-meta', text: 'One header row, then one person per row with an email: at most 5,000 people and 5\u00a0MB. People who are in Contacts already only get their empty fields filled.' }),
    labelled('CSV file', file), note, area);
}

const importRows = el('tbody');
const feedLine = el('details', { class: 's-fold ct-feed' });
let importView = null;
function importRow(item) {
  const cell = (label, value) => el('td', { 'data-label': label }, value);
  const undo = item.undoneAt ? chip('Undone', 'muted', 'By ' + item.undoneBy + ', ' + when(item.undoneAt)) : sureButton('Undo', 'Undo this import?', feedback, async () => {
    const done = await api('/api/staff/crm/imports/' + encodeURIComponent(item.id) + '/undo', { method: 'POST' });
    peopleChanged();
    companyNames = null;
    await loadImports();
    say(feedback, `Undone: ${many(done.removed, 'person', 'people')} and ${many(done.companies, 'company', 'companies')} removed.`
      + (done.kept ? ` ${done.kept} stayed because the team worked on them or they came back through the website.` : ''));
    goOn(feedback);
  });
  return el('tr', {}, el('td', { class: 'ct-name' }, el('strong', { text: item.fileName || item.sourceDetail || (item.source === 'scraper' ? 'Scraper feed' : 'Import') }),
    item.fileName && item.sourceDetail ? el('span', { class: 'ct-email', title: item.sourceDetail, text: item.sourceDetail }) : null),
  cell('When', time(item.createdAt)), cell('By', item.createdBy === 'feed' ? 'Scraper feed' : ownerName(item.createdBy)), cell('Added', String(item.added)), cell('Already there', String(item.updated)),
  cell('Left out', String(item.skipped)), cell('Still here', String(item.stillThere)), el('td', { class: 'ct-undo' }, undo));
}
async function loadImports() {
  asking();
  try {
    const { feed, imports } = await api('/api/staff/crm/imports');
    feedLine.replaceChildren(el('summary', {}, 'Scraper feed ', chip(feed ? 'Connected' : 'Not connected', feed ? 'good' : 'muted')),
      el('p', { class: 'crm-meta', text: feed ? 'GradHarbour tools can send prospects to /api/feed/people. Each batch shows in this list and can be undone.'
        : 'Set the GRADHARBOUR_FEED_KEY secret (32+ characters) to let a GradHarbour scraper send prospects here.' }));
    importRows.replaceChildren(...(imports.length ? shortList(imports.map(importRow), 'imports', 5, (toggle) => el('tr', {}, el('td', { colspan: '8', class: 'crm-all' }, toggle))) : [noneRow(8, 'No imports yet.')]));
  } catch (error) { notLoaded(error); }
}
function showImports() {
  importView ||= el('div', { class: 'ct-imports' }, importer(loadImports), part('Past imports'),
    el('table', { class: 'gh-founder-table ct-table ct-import-list' }, el('thead', {}, el('tr', {}, ['List', 'When', 'By', 'Added', 'Already there', 'Left out', 'Still here', '']
      .map((text, index) => el('th', { scope: 'col', class: { 0: 'ct-name', 7: 'ct-undo' }[index], text })))), importRows), feedLine);
  body.replaceChildren(importView);
  return loadImports();
}

// ---------- Start ----------
whenStaffReady((session) => {
  if (!root || !session.can.has('ops')) return;
  me = session;
  frame();
  // Open Contacts on a person from elsewhere: gh:open-contact with an email. The sheet that was open there is closed, so the focus waits
  // on the switch, where it comes back to when this one closes.
  document.addEventListener('gh:open-contact', async (event) => {
    const place = [...objects.children].find((item) => item.dataset.object === state.object);
    place.focus({ preventScroll: true });
    try {
      const found = await personByEmail(event.detail?.email);
      if (found) openPerson(found.id);
      else fail(event.detail?.email + ' is not in Contacts.', place);
    } catch (error) { fail(error, place); }
  });
  // Opened again after a minute, the list reads what came in meanwhile, and stays where it was. What did not load starts anew.
  let shown = false;
  onTabOpen(root, () => {
    if (shown && state.askedAt) return isOld(state.askedAt) && OBJECTS[state.object].again();
    shown = true;
    show();
  });
});
