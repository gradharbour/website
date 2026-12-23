// Contacts (docs/CRM.md, "Contacts"): people, companies and deals, kept in clean segments. Every person sits in exactly
// one segment, and customers come only from paid services. A CSV import is read and mapped here in the browser and sent
// in parts; the server only ever fills blank fields and can undo it. Pages are built with DOM calls only (no HTML
// strings), for the site's Content-Security-Policy and Trusted Types. Presentation only: the server checks every request.
import { api, byId, link, button, refocus } from '/portal-shared.js';
import { openSheet, closeSheet } from '/dash-detail.js';
import { el, chip, say, when, dayLabel, whenStaffReady, templates, gmailCompose, linkedinSearch, copy, draggable, dropTarget } from '/staff-crm-kit.js';
import { isOld, onTabOpen } from '/staff-desk.js';

const SEGMENTS = [['', 'Everyone'], ['customers', 'Customers'], ['past', 'Past customers'], ['leads', 'Leads'], ['prospects', 'Prospects'],
  ['employers', 'Employers and partners'], ['other', 'Other']];
const SEGMENT_LABEL = Object.fromEntries(SEGMENTS.filter(([key]) => key));
const STAGE = { prospect: ['Prospect', 'muted'], subscriber: ['Subscriber', 'info'], lead: ['Lead', 'info'], qualified: ['Qualified', 'warn'],
  other: ['Other', 'muted'], customer: ['Customer', 'good'], past_customer: ['Past customer', 'muted'] };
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
const options = (map, chosen = '', first = null) => [
  ...(first ? [el('option', { value: '', text: first })] : []),
  ...Object.entries(map).map(([value, text]) => el('option', { value, text, selected: value === chosen || null })),
];
const nameOf = (person) => person.name || person.email;
// The person with exactly this email, also when it is the old email of a merged record.
async function personByEmail(typed) {
  const email = String(typed || '').trim().toLowerCase();
  const { people } = await api('/api/staff/crm/people?q=' + encodeURIComponent(email));
  return people.find((person) => person.email === email) || people.find((person) => person.mergedEmails.includes(email));
}
// The open sheet's heading is made by dash-detail.js, so it is looked up when needed.
const sheetTitle = (text) => { const heading = document.getElementById('d-sheet-title'); if (heading) heading.textContent = text; };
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
const loadMeta = () => metaAsked ||= api('/api/staff/crm/meta').then((answer) => { meta = answer; }, (error) => { metaAsked = null; fail(error); });
const root = byId('contacts-root');
const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
const body = el('div', { class: 'ct-body' });
const state = {
  object: 'people',
  filter: { segment: '', q: '', owner: '', stage: '', source: '', tag: '', sort: 'recent', review: false, dnc: false },
  page: 0, people: [], chosen: new Set(), lists: [], list: '', askedAt: 0, company: { kind: '', q: '', page: 0, ticket: 0 },
};

function fail(error, where = feedback) {
  say(where, error?.message || String(error), true);
  if (where === feedback) feedback.focus({ preventScroll: true });
}

// ---------- The frame: object switch and actions ----------
const objects = el('div', { class: 'crm-seg ct-objects', role: 'group', 'aria-label': 'Show' });
const actions = el('div', { class: 'portal-actions ct-actions' });
function frame() {
  for (const [key, label] of [['people', 'People'], ['companies', 'Companies'], ['deals', 'Deals'], ['imports', 'Imports']]) {
    objects.append(el('button', { type: 'button', 'data-object': key, 'aria-pressed': String(key === state.object), text: label,
      onclick: () => { state.object = key; show(); } }));
  }
  root.append(
    el('div', { class: 'ct-head' },
      el('div', {}, el('h2', { id: 'contacts-title', text: 'Contacts' }),
        el('p', { text: 'Everyone GradHarbour knows: one record per email, each in one segment. Website forms and customer accounts arrive on their own; customers come only from paid services.' })),
      actions),
    objects, feedback, body);
}

function show() {
  for (const item of objects.children) item.setAttribute('aria-pressed', String(item.dataset.object === state.object));
  say(feedback, '');
  actions.replaceChildren();
  if (state.object === 'people') {
    actions.append(button('Add person', (event) => personForm(event.currentTarget), true), button('Import a CSV', () => { state.object = 'imports'; show(); }));
    return showPeople();
  }
  if (state.object === 'companies') {
    actions.append(button('Add company', () => companyForm(), true));
    return showCompanies();
  }
  if (state.object === 'deals') {
    actions.append(button('New deal', () => dealForm(), true));
    return showDeals();
  }
  return showImports();
}

// ---------- People ----------
const segRow = el('div', { class: 'ct-segments', role: 'group', 'aria-label': 'Segments' });
const qualityRow = el('div', { class: 'ct-quality' });
const search = el('input', { type: 'search', maxlength: '120', autocomplete: 'off' });
const ownerSelect = el('select');
const stageSelect = el('select', {}, options({ prospect: 'Prospect', subscriber: 'Subscriber', lead: 'Lead', qualified: 'Qualified', other: 'Other' }, '', 'Any stage'));
const sourceSelect = el('select', {}, options(SOURCES, '', 'Any source'));
const tagSelect = el('select');
const orderSelect = el('select', {}, options(ORDERS, 'recent'));
const listSelect = el('select');
const peopleRows = el('tbody');
const allBox = el('input', { type: 'checkbox', 'aria-label': 'Choose everyone shown' });
const moreButton = button('Show more', () => loadPeople(true));
const bulkBar = el('div', { class: 'ct-bulk', hidden: true, role: 'region', 'aria-label': 'Change the chosen people' });
const counts = el('p', { class: 'crm-counts', 'aria-live': 'polite' });
let peopleView = null;

function peopleScreen() {
  if (peopleView) return peopleView;
  let typing = 0;
  search.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { state.filter.q = search.value.trim(); loadPeople(); }, 250); });
  for (const [select, key] of [[ownerSelect, 'owner'], [stageSelect, 'stage'], [sourceSelect, 'source'], [tagSelect, 'tag'], [orderSelect, 'sort']]) {
    select.addEventListener('change', () => { state.filter[key] = select.value; state.list = ''; listSelect.value = ''; loadPeople(); });
  }
  listSelect.addEventListener('change', () => applyList(listSelect.value));
  allBox.addEventListener('change', () => {
    for (const person of state.people) allBox.checked ? state.chosen.add(person.id) : state.chosen.delete(person.id);
    paintRows();
  });
  const toolbar = el('form', { class: 'crm-toolbar ct-toolbar', role: 'search', 'aria-label': 'Filter people', onsubmit: (event) => event.preventDefault() },
    el('label', { class: 'crm-grow' }, 'Search', search), el('label', {}, 'Owner', ownerSelect), el('label', {}, 'Stage', stageSelect),
    el('label', {}, 'Source', sourceSelect), el('label', {}, 'Tag', tagSelect), el('label', {}, 'Order', orderSelect));
  const table = el('div', { class: 'gh-table-scroll ct-scroll' }, el('table', { class: 'gh-founder-table ct-table ct-people' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', class: 'ct-check' }, allBox), ...['Name', 'Segment', 'Company', 'Owner', 'Source', 'Last activity']
      .map((text) => el('th', { scope: 'col', text })))), peopleRows));
  peopleView = el('div', { class: 'ct-people-view' }, segRow, qualityRow, toolbar, counts, bulkBar, table, el('div', { class: 'portal-actions' }, moreButton));
  return peopleView;
}

function paintFilters(data) {
  segRow.replaceChildren(...SEGMENTS.map(([key, label]) => el('button', { type: 'button', class: 'ct-seg', 'data-segment': key || 'all',
    'aria-pressed': String(state.filter.segment === key), onclick: () => { state.filter.segment = key; state.list = ''; listSelect.value = ''; loadPeople(); } },
  el('span', { class: 'ct-seg-name', text: label }), el('span', { class: 'ct-seg-count', text: String(data.counts[key || 'all'] ?? 0) }))));
  const toggle = (key, label, total, tone) => el('button', { type: 'button', class: 'ct-flag', 'data-tone': tone, 'aria-pressed': String(state.filter[key]),
    onclick: () => { state.filter[key] = !state.filter[key]; loadPeople(); } }, label + ' ', el('strong', { text: String(total) }));
  const saveList = button('Save this view', () => saveListForm(saveList));
  const removeList = state.list ? button('Remove this list', async () => {
    try {
      state.lists = (await api('/api/staff/crm/lists/' + encodeURIComponent(state.list), { method: 'DELETE' })).lists;
      state.list = '';
      paintLists();
      say(feedback, 'List removed.');
    } catch (error) { fail(error); }
  }) : null;
  qualityRow.replaceChildren(toggle('review', 'Needs review', data.counts.review, 'warn'), toggle('dnc', 'Do not contact', data.counts.dnc, 'bad'),
    el('label', { class: 'ct-lists' }, 'Saved lists', listSelect), saveList, ...(removeList ? [removeList] : []));
  const team = meta?.team || [];
  ownerSelect.replaceChildren(el('option', { value: '', text: 'Anyone' }), el('option', { value: '-', text: 'Nobody yet' }),
    ...team.map((person) => el('option', { value: person.email, text: person.email })));
  ownerSelect.value = state.filter.owner;
  tagSelect.replaceChildren(el('option', { value: '', text: 'Any tag' }), ...data.tags.map((row) => el('option', { value: row.tag, text: row.tag + ' (' + row.total + ')' })));
  tagSelect.value = state.filter.tag;
  stageSelect.value = state.filter.stage;
  sourceSelect.value = state.filter.source;
  orderSelect.value = state.filter.sort;
}

function paintLists() {
  listSelect.replaceChildren(el('option', { value: '', text: state.lists.length ? 'Choose a list' : 'No saved lists yet' }),
    ...state.lists.map((list) => el('option', { value: list.id, text: list.name })));
  listSelect.value = state.list;
}

function saveListForm(anchor) {
  const name = el('input', { type: 'text', maxlength: '60', required: true });
  const note = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const form = el('form', { class: 'ct-inline-form', onsubmit: async (event) => {
    event.preventDefault();
    try {
      const { segment, q, owner, stage, source, tag, sort, review, dnc } = state.filter;
      state.lists = (await api('/api/staff/crm/lists', { method: 'POST', data: { name: name.value, filter: { segment, q, owner, stage, source, tag, sort, review, dnc } } })).lists;
      state.list = state.lists.find((list) => list.name === name.value.trim())?.id || '';
      form.remove();
      paintLists();
      say(feedback, 'Saved. The whole team sees this list.');
      loadPeople();
    } catch (error) { say(note, error.message, true); }
  } }, labelled('List name', name), el('div', { class: 'portal-actions' }, el('button', { class: 'button primary', type: 'submit', text: 'Save list' }),
    button('Cancel', () => form.remove())), note);
  anchor.after(form);
  name.focus();
}

function applyList(id) {
  state.list = id;
  const list = state.lists.find((item) => item.id === id);
  state.filter = { segment: '', q: '', owner: '', stage: '', source: '', tag: '', sort: 'recent', review: false, dnc: false };
  if (list) Object.assign(state.filter, list.filter, { review: Boolean(list.filter.review), dnc: Boolean(list.filter.dnc) });
  search.value = state.filter.q;
  loadPeople();
}

function personRow(person) {
  const [label, tone] = STAGE[person.stage] || [person.stage, 'muted'];
  const box = el('input', { type: 'checkbox', 'aria-label': 'Choose ' + nameOf(person), checked: state.chosen.has(person.id) || null,
    onchange: () => { box.checked ? state.chosen.add(person.id) : state.chosen.delete(person.id); paintBulk(); } });
  const flags = el('span', { class: 'crm-chips' }, chip(label, tone), person.dnc ? chip('Do not contact', 'bad') : null,
    person.needsReview ? chip('Review', 'warn', person.reviewReason) : null);
  return el('tr', { 'data-segment': person.segment },
    el('td', { class: 'ct-check' }, box),
    el('td', { class: 'ct-name' }, el('button', { type: 'button', class: 'crm-link ct-open', text: nameOf(person), onclick: () => openPerson(person.id) }),
      person.name ? el('span', { class: 'gh-small ct-email', text: person.email }) : null),
    el('td', {}, el('span', { class: 'ct-seg-label', text: SEGMENT_LABEL[person.segment] }), flags),
    el('td', { 'data-label': 'Company', text: [person.companyName, person.jobTitle].filter(Boolean).join(' · ') || '—' }),
    el('td', { 'data-label': 'Owner', text: person.owner || '—' }),
    el('td', { 'data-label': 'Source', text: SOURCES[person.source] || person.source }),
    el('td', { 'data-label': 'Last activity', text: when(person.lastActivityAt || person.updatedAt) }));
}

function paintRows() {
  peopleRows.replaceChildren(...(state.people.length ? state.people.map(personRow)
    : [el('tr', {}, el('td', { colspan: '7', class: 'crm-none', text: 'Nobody matches these filters.' }))]));
  allBox.checked = state.people.length > 0 && state.people.every((person) => state.chosen.has(person.id));
  paintBulk();
}

async function loadPeople(more = false) {
  state.page = more ? state.page + 1 : 0;
  if (!more) state.chosen.clear();
  const query = new URLSearchParams({ page: String(state.page) });
  for (const [key, value] of Object.entries(state.filter)) if (value) query.set(key, value === true ? '1' : value);
  moreButton.disabled = true;
  if (!more) state.askedAt = Date.now();
  try {
    const [data] = await Promise.all([api('/api/staff/crm/people?' + query), loadMeta()]);
    state.people = more ? [...state.people, ...data.people] : data.people;
    paintFilters(data);
    const total = state.filter.segment ? data.counts[state.filter.segment] : data.counts.all;
    counts.textContent = 'Showing ' + state.people.length + (data.more ? '+' : '') + ' of ' + total + ' in ' + (SEGMENT_LABEL[state.filter.segment] || 'everyone').toLowerCase()
      + (state.filter.q || state.filter.owner || state.filter.stage || state.filter.source || state.filter.tag || state.filter.review || state.filter.dnc ? ', filtered' : '') + '.';
    moreButton.hidden = !data.more;
    paintRows();
  } catch (error) {
    if (!more) state.askedAt = 0;
    fail(error);
  } finally {
    moreButton.disabled = false;
  }
}

async function showPeople() {
  body.replaceChildren(peopleScreen());
  try {
    state.lists = (await api('/api/staff/crm/lists')).lists;
    paintLists();
  } catch (error) { fail(error); }
  loadPeople();
}

// ---------- Bulk changes ----------
const BULK = { owner: 'Set the owner', stage: 'Set the stage', kind: 'Set the type', leadStatus: 'Set the lead status', tag: 'Add a tag', untag: 'Remove a tag',
  dncOn: 'Mark do not contact', dncOff: 'Allow contact again' };
function paintBulk() {
  const total = state.chosen.size;
  bulkBar.hidden = total === 0;
  if (!total) return bulkBar.replaceChildren();
  if (bulkBar.childElementCount) { bulkBar.querySelector('.ct-bulk-count').textContent = total + ' chosen'; return; }
  const action = el('select', {}, options(BULK, 'owner'));
  const slot = el('span', { class: 'ct-bulk-value' });
  const note = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  let value = null;
  const pick = () => {
    const kind = action.value;
    value = kind === 'owner' ? el('select', {}, el('option', { value: '', text: 'Nobody' }), ...(meta?.team || []).map((person) => el('option', { value: person.email, text: person.email })))
      : kind === 'stage' ? el('select', {}, options({ prospect: 'Prospect', subscriber: 'Subscriber', lead: 'Lead', qualified: 'Qualified', other: 'Other' }, 'lead'))
        : kind === 'kind' ? el('select', {}, options(KINDS, 'graduate'))
          : kind === 'leadStatus' ? el('select', {}, options(LEAD_STATUS, 'new'))
            : kind === 'dncOff' ? null : el('input', { type: 'text', maxlength: kind === 'dncOn' ? '200' : '30', required: kind !== 'dncOn' });
    slot.replaceChildren(value ? labelled(kind === 'dncOn' ? 'Reason' : kind === 'tag' || kind === 'untag' ? 'Tag' : 'Change to', value) : '');
  };
  action.addEventListener('change', pick);
  pick();
  const apply = el('button', { type: 'submit', class: 'button primary', text: 'Apply' });
  bulkBar.replaceChildren(el('form', { class: 'ct-bulk-form', onsubmit: async (event) => {
    event.preventDefault();
    const kind = action.value;
    const data = { ids: [...state.chosen], action: kind.startsWith('dnc') ? 'dnc' : kind,
      value: kind === 'dncOn' ? true : kind === 'dncOff' ? false : value?.value ?? '' };
    if (kind === 'dncOn') data.reason = value.value;
    apply.disabled = true;
    try {
      const result = await api('/api/staff/crm/people/bulk', { method: 'POST', data });
      say(feedback, 'Changed ' + result.changed + ' of ' + data.ids.length + (data.ids.length === 1 ? ' person.' : ' people.')
        + (result.changed < data.ids.length ? ' The rest already had it.' : ''));
      state.chosen.clear();
      loadPeople();
    } catch (error) { say(note, error.message, true); } finally { apply.disabled = false; }
  } }, el('strong', { class: 'ct-bulk-count', text: total + ' chosen' }), labelled('Change', action), slot,
  el('div', { class: 'portal-actions' }, apply, button('Clear choice', () => { state.chosen.clear(); paintRows(); }))), note);
}

// ---------- One person ----------
const sheetNote = () => el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });

function entryList(items, { onRemove } = {}) {
  if (!items.length) return el('p', { class: 'crm-meta', text: 'Nothing on record yet.' });
  return el('ol', { class: 'crm-timeline ct-timeline' }, items.map((item) => {
    const title = item.title || item.subject || ENTRY[item.type] || item.type;
    const detail = item.detail || item.body || '';
    const tone = { active: 'good', expired: 'muted', removed: 'bad', spam: 'bad', booked: 'info', done: 'good', cancelled: 'muted', new: 'info',
      replied: 'good', closed: 'muted', converted: 'good' }[item.status];
    const remove = onRemove && item.source === 'manual' && item.createdBy && LOG_KINDS[item.type] && (item.createdBy === me.email || me.role === 'owner')
      ? el('button', { type: 'button', class: 'crm-link', text: 'Remove', onclick: () => onRemove(item) }) : null;
    return el('li', { 'data-type': item.type },
      el('p', { class: 'crm-meta', text: [ENTRY[item.type] || item.type, item.direction === 'in' ? 'from them' : item.direction === 'out' ? 'from us' : '',
        when(item.at), item.createdBy && LOG_KINDS[item.type] ? 'by ' + item.createdBy : ''].filter(Boolean).join(' · ') }),
      el('div', { class: 'crm-msg-head' }, el('h4', { text: title }), item.status ? chip(item.status.replace('_', ' '), tone || 'muted') : null),
      detail ? el('p', { class: 'ct-pre', text: detail }) : null, remove);
  }));
}

function logForm({ personId = null, companyId = null, dealId = null }, done) {
  const kind = el('select', {}, options(LOG_KINDS, 'note'));
  const direction = el('select', {}, el('option', { value: '', text: 'Not set' }), el('option', { value: 'out', text: 'From us' }), el('option', { value: 'in', text: 'From them' }));
  const subject = el('input', { type: 'text', maxlength: '200' });
  const text = el('textarea', { rows: '3', maxlength: '4000' });
  const at = el('input', { type: 'datetime-local' });
  const note = sheetNote();
  const sync = () => { direction.closest('.ct-field').hidden = kind.value === 'note'; };
  kind.addEventListener('change', sync);
  const form = el('form', { class: 'ct-grid', onsubmit: async (event) => {
    event.preventDefault();
    try {
      await api('/api/staff/crm/activities', { method: 'POST', data: { personId, companyId, dealId, kind: kind.value, direction: kind.value === 'note' ? '' : direction.value,
        subject: subject.value, body: text.value, occurredAt: at.value ? new Date(at.value).toISOString() : '' } });
      done();
    } catch (error) { say(note, error.message, true); }
  } }, labelled('Type', kind), labelled('Direction', direction), labelled('Subject', subject, { wide: true }), labelled('Note', text, { wide: true }),
  labelled('When', at, { hint: 'Leave empty for now.' }), el('div', { class: 'portal-actions is-wide' }, el('button', { type: 'submit', class: 'button primary', text: 'Add to timeline' })), note);
  sync();
  return el('details', { class: 's-fold ct-fold' }, el('summary', {}, el('h3', { text: 'Log a note, call or email' })), form);
}

async function companyChoices() {
  try {
    return (await api('/api/staff/crm/companies?page=0')).companies;
  } catch {
    return [];
  }
}

// The company box: pick from Contacts, or type a new name to add the company.
async function companyField(currentName = '') {
  const input = el('input', { type: 'text', maxlength: '160', list: 'ct-companies-' + ++fieldCount, value: currentName || '' });
  const list = el('datalist', { id: input.getAttribute('list') });
  const companies = await companyChoices();
  list.append(...companies.map((company) => el('option', { value: company.name })));
  const resolve = async (kind = 'employer') => {
    const name = input.value.trim();
    if (!name) return '';
    const found = companies.find((company) => company.name.toLowerCase() === name.toLowerCase())
      || (await api('/api/staff/crm/companies?q=' + encodeURIComponent(name))).companies.find((company) => company.name.toLowerCase() === name.toLowerCase());
    if (found) return found.id;
    return (await api('/api/staff/crm/companies', { method: 'POST', data: { name, kind } })).id;
  };
  return { field: el('div', { class: 'ct-field' }, el('label', { for: input.id || (input.id = 'ct-field-' + ++fieldCount), text: 'Company' }), input, list), resolve };
}

function teamSelect(chosen = '') {
  return el('select', {}, el('option', { value: '', text: 'Nobody yet' }),
    ...(meta?.team || []).map((person) => el('option', { value: person.email, text: person.email, selected: person.email === chosen || null })));
}

async function personDetails(person, refresh) {
  const customer = person.stage === 'customer' || person.stage === 'past_customer';
  const f = {
    firstName: el('input', { type: 'text', maxlength: '80', value: person.firstName, autocomplete: 'off' }),
    lastName: el('input', { type: 'text', maxlength: '80', value: person.lastName, autocomplete: 'off' }),
    email: el('input', { type: 'email', maxlength: '254', value: person.email, disabled: Boolean(person.candidateId) || null, autocomplete: 'off' }),
    phone: el('input', { type: 'tel', maxlength: '30', value: person.phone || '', autocomplete: 'off' }),
    jobTitle: el('input', { type: 'text', maxlength: '120', value: person.jobTitle || '' }),
    linkedinUrl: el('input', { type: 'url', maxlength: '300', value: person.linkedinUrl || '' }),
    city: el('input', { type: 'text', maxlength: '80', value: person.city || '' }),
    kind: el('select', {}, options(KINDS, person.kind)),
    stage: el('select', {}, options({ prospect: 'Prospect', subscriber: 'Subscriber', lead: 'Lead', qualified: 'Qualified', other: 'Other' }, person.lifecycle)),
    leadStatus: el('select', {}, options(LEAD_STATUS, person.leadStatus)),
    owner: teamSelect(person.owner),
    emailStatus: el('select', {}, options(EMAIL_STATUS, person.emailStatus)),
    tags: el('input', { type: 'text', maxlength: '330', value: person.tags.join(', ') }),
    consent: el('select', {}, options(CONSENT, person.consent)),
    consentNote: el('input', { type: 'text', maxlength: '200', value: person.consentNote || '' }),
    dnc: el('input', { type: 'checkbox', checked: person.dnc || null }),
    dncReason: el('input', { type: 'text', maxlength: '200', value: person.dncReason || '' }),
  };
  const company = await companyField(person.companyName);
  const note = sheetNote();
  const noteField = labelled('Where they agreed', f.consentNote, { wide: true });
  const reasonField = labelled('Reason', f.dncReason, { wide: true });
  const sync = () => { noteField.hidden = f.consent.value === 'none'; reasonField.hidden = !f.dnc.checked; };
  f.consent.addEventListener('change', sync);
  f.dnc.addEventListener('change', sync);
  sync();
  const save = el('button', { type: 'submit', class: 'button primary', text: 'Save changes' });
  const form = el('form', { class: 'ct-grid', onsubmit: async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const data = { updatedAt: person.updatedAt, firstName: f.firstName.value, lastName: f.lastName.value, phone: f.phone.value, jobTitle: f.jobTitle.value,
        linkedinUrl: f.linkedinUrl.value, city: f.city.value, kind: f.kind.value, stage: f.stage.value, leadStatus: f.leadStatus.value, owner: f.owner.value,
        emailStatus: f.emailStatus.value, tags: f.tags.value.split(','), consent: f.consent.value, consentNote: f.consentNote.value,
        dnc: f.dnc.checked, dncReason: f.dncReason.value, companyId: await company.resolve(f.kind.value === 'partner' ? 'partner' : 'employer') };
      if (!person.candidateId) data.email = f.email.value;
      await api('/api/staff/crm/people/' + encodeURIComponent(person.id), { method: 'PATCH', data });
      refresh('Saved.');
    } catch (error) {
      say(note, error.message, true);
      if (/changed this person/.test(error.message)) setTimeout(() => refresh(''), 1200);
    } finally { save.disabled = false; }
  } },
  labelled('First name', f.firstName), labelled('Last name', f.lastName), labelled('Email', f.email, { hint: person.candidateId ? 'From their customer account.' : '' }),
  labelled('Phone', f.phone), labelled('Job title', f.jobTitle), company.field, labelled('LinkedIn', f.linkedinUrl), labelled('City', f.city),
  labelled('Type', f.kind), customer ? el('div', { class: 'ct-field' }, el('span', { class: 'ct-label', text: 'Stage' }),
    el('p', { class: 'ct-fixed', text: STAGE[person.stage][0] + ', from paid services' })) : labelled('Stage', f.stage),
  labelled('Lead status', f.leadStatus), labelled('Owner', f.owner), labelled('Email status', f.emailStatus),
  labelled('Tags', f.tags, { hint: 'Separate tags with commas.' }), labelled('Marketing consent', f.consent), noteField,
  el('label', { class: 'ct-check-line is-wide' }, f.dnc, 'Do not contact'), reasonField,
  el('div', { class: 'portal-actions is-wide' }, save), note);
  return form;
}

async function openPerson(id, message = '') {
  const content = el('div', { class: 'crm-person ct-sheet' }, el('p', { class: 'crm-meta', text: 'Loading…' }));
  openSheet({ kicker: 'Person', title: 'Loading…', body: content, closed: () => { if (state.object === 'people') loadPeople(); } });
  try {
    const [data, kit] = await Promise.all([api('/api/staff/crm/people/' + encodeURIComponent(id)), templates().catch(() => null), loadMeta()]);
    if (!content.isConnected) return;
    const { person } = data;
    const refresh = (text) => openPerson(person.id, text);
    sheetTitle(nameOf(person));
    const [label, tone] = STAGE[person.stage] || [person.stage, 'muted'];
    const chips = el('div', { class: 'crm-chips' }, chip(SEGMENT_LABEL[person.segment], 'info'), chip(label, tone), chip(KINDS[person.kind], 'muted'),
      person.dnc ? chip('Do not contact', 'bad', person.dncReason) : null, chip(CONSENT[person.consent], person.consent === 'none' ? 'muted' : 'good'),
      person.emailStatus !== 'unknown' ? chip('Email ' + EMAIL_STATUS[person.emailStatus].toLowerCase(), person.emailStatus === 'valid' ? 'good' : 'warn') : null);
    const quick = el('div', { class: 'portal-actions crm-quick' });
    const addLink = (item) => { if (item) quick.append(item); };
    if (!person.dnc) addLink(link('Email in Gmail', gmailCompose(kit?.mailbox || '', person.email), { external: true, buttonStyle: 'secondary' }));
    if (person.whatsapp && !person.dnc) addLink(link('WhatsApp', person.whatsapp, { external: true, buttonStyle: 'secondary' }));
    if (person.linkedinUrl) addLink(link('LinkedIn', person.linkedinUrl, { external: true, buttonStyle: 'secondary' }));
    else if (person.name) addLink(link('Find on LinkedIn', linkedinSearch(person.name), { external: true, buttonStyle: 'secondary' }));
    const copyButton = button('Copy email', async () => { copyButton.textContent = await copy(person.email) ? 'Copied' : 'Copy did not work'; });
    quick.append(copyButton);
    if (person.candidateId) quick.append(button('Open customer record', () => {
      closeSheet();
      document.dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: person.candidateId, email: person.email } }));
    }));
    const note = sheetNote();
    if (message) say(note, message);
    const review = person.needsReview ? el('div', { class: 'ct-review' }, el('p', {}, el('strong', { text: 'Check this record. ' }), person.reviewReason || ''),
      el('div', { class: 'portal-actions' }, button('Show possible duplicates', () => duplicates.open = true), button('It is fine', async () => {
        try {
          await api('/api/staff/crm/people/' + encodeURIComponent(person.id), { method: 'PATCH', data: { updatedAt: person.updatedAt, needsReview: false } });
          refresh('Marked as checked.');
        } catch (error) { say(note, error.message, true); }
      }))) : null;
    const removeEntry = async (item) => {
      try {
        await api('/api/staff/crm/activities/' + encodeURIComponent(item.id), { method: 'DELETE' });
        refresh('Entry removed.');
      } catch (error) { say(note, error.message, true); }
    };
    const deals = el('div', { class: 'ct-mini' }, ...(data.deals.length ? data.deals.map((deal) => el('button', { type: 'button', class: 'ct-mini-row',
      onclick: () => openDeal(deal.id) }, el('span', { text: deal.name }), el('span', { class: 'gh-small', text: DEAL_STAGES[deal.stage] + ' · ' + money(deal.amountCents) })))
      : [el('p', { class: 'crm-meta', text: 'No deals yet.' })]),
    button('New deal', () => dealForm({ personId: person.id, personEmail: person.email, name: (person.name || person.email) + ' · ' })));
    const duplicates = mergePanel(person, refresh);
    const parts = [chips, quick, note, review,
      el('details', { class: 's-fold ct-fold', open: true }, el('summary', {}, el('h3', { text: 'Details' })), await personDetails(person, refresh)),
      el('h3', { text: 'Deals' }), deals];
    if (data.services.length) {
      parts.push(el('h3', { text: 'Paid services' }), el('ul', { class: 'ct-mini' }, data.services.map((service) => el('li', { class: 'ct-mini-row' },
        el('span', { text: service.label }), chip(service.removedAt ? 'Removed' : service.expiresOn < new Date().toISOString().slice(0, 10) ? 'Ended ' + dayLabel(service.expiresOn)
          : 'Until ' + dayLabel(service.expiresOn), service.removedAt ? 'bad' : service.expiresOn < new Date().toISOString().slice(0, 10) ? 'muted' : 'good')))));
    }
    parts.push(logForm({ personId: person.id }, () => refresh('Added to the timeline.')), el('h3', { text: 'Timeline' }),
      entryList(data.timeline, { onRemove: removeEntry }), duplicates);
    if (person.emails.length > 1) parts.push(el('p', { class: 'crm-meta', text: 'Also known as ' + person.emails.slice(1).join(', ') + ' (merged).' }));
    if (me.can.has('delete')) parts.push(erasePanel(person));
    content.replaceChildren(...parts.filter(Boolean));
  } catch (error) {
    if (content.isConnected) content.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': true, text: error.message }));
  }
}

function mergePanel(person, refresh) {
  const results = el('div', { class: 'ct-mini' });
  const note = sheetNote();
  const email = el('input', { type: 'email', maxlength: '254', autocomplete: 'off' });
  const offer = (other) => el('div', { class: 'ct-mini-row' }, el('span', {}, el('strong', { text: nameOf(other) }), ' ', el('span', { class: 'gh-small', text: other.email })),
    button('Merge into this person', async (event) => {
      const go = event.currentTarget;
      if (go.dataset.sure !== '1') { go.dataset.sure = '1'; go.textContent = 'Merge ' + other.email + ' now?'; return; }
      try {
        await api('/api/staff/crm/people/' + encodeURIComponent(person.id) + '/merge', { method: 'POST', data: { otherId: other.id } });
        refresh('Merged. ' + other.email + ' now opens this record.');
      } catch (error) { say(note, error.message, true); }
    }));
  const panel = el('details', { class: 's-fold ct-fold' }, el('summary', {}, el('h3', { text: 'Duplicates and merging' })),
    el('p', { class: 'crm-meta', text: 'Merging keeps this record, fills its blanks from the other one, and moves the other\'s timeline and deals here. The other email keeps pointing to this person.' }),
    results,
    el('form', { class: 'ct-grid', onsubmit: async (event) => {
      event.preventDefault();
      try {
        const found = await personByEmail(email.value);
        if (!found || found.id === person.id) { say(note, 'Nobody else in Contacts has that email.', true); return; }
        results.replaceChildren(offer(found));
        say(note, '');
      } catch (error) { say(note, error.message, true); }
    } }, labelled('Merge another email into this person', email, { wide: true }), el('div', { class: 'portal-actions is-wide' }, el('button', { type: 'submit', class: 'button secondary', text: 'Find' }))),
    note);
  panel.addEventListener('toggle', async () => {
    if (!panel.open || results.dataset.loaded) return;
    results.dataset.loaded = '1';
    try {
      const found = (await api('/api/staff/crm/people/' + encodeURIComponent(person.id) + '/duplicates')).people;
      results.replaceChildren(...(found.length ? found.map(offer) : [el('p', { class: 'crm-meta', text: 'No likely duplicates: no one shares this phone, full name or LinkedIn page.' })]));
    } catch (error) { say(note, error.message, true); }
  });
  return panel;
}

function erasePanel(person) {
  const note = sheetNote();
  const go = el('button', { type: 'button', class: 'button secondary ct-danger', text: 'Erase this person' });
  go.addEventListener('click', async () => {
    if (go.dataset.sure !== '1') {
      go.dataset.sure = '1';
      go.textContent = 'Erase ' + person.email + ' for good?';
      say(note, 'This removes their record, timeline, website forms, the email drafts to them and the emails they sent to support, and keeps their email out of imports and the scraper feed. It cannot be undone.');
      return;
    }
    try {
      await api('/api/staff/crm/people/' + encodeURIComponent(person.id), { method: 'DELETE' });
      closeSheet();
      say(feedback, person.email + ' was erased.');
    } catch (error) { say(note, error.message, true); }
  });
  return el('details', { class: 's-fold ct-fold ct-erase' }, el('summary', {}, el('h3', { text: 'Erase (owner)' })),
    el('p', { class: 'crm-meta', text: 'For a request to be forgotten. Customers are deleted from Customers, which removes this record too.' }), go, note);
}

async function personForm(opener) {
  await loadMeta();
  const f = {
    email: el('input', { type: 'email', maxlength: '254', required: true, autocomplete: 'off' }),
    firstName: el('input', { type: 'text', maxlength: '80', autocomplete: 'off' }),
    lastName: el('input', { type: 'text', maxlength: '80', autocomplete: 'off' }),
    phone: el('input', { type: 'tel', maxlength: '30', autocomplete: 'off' }),
    jobTitle: el('input', { type: 'text', maxlength: '120' }),
    kind: el('select', {}, options(KINDS, 'graduate')),
    stage: el('select', {}, options({ prospect: 'Prospect', subscriber: 'Subscriber', lead: 'Lead', qualified: 'Qualified', other: 'Other' }, 'lead')),
    owner: teamSelect(me.email),
  };
  const company = await companyField();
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
      openPerson(id, 'Added to Contacts.');
    } catch (error) {
      say(note, error.message, true);
      submit.disabled = false;
      refocus(submit, note, true);
    }
  } }, labelled('Email', f.email, { wide: true }), labelled('First name', f.firstName), labelled('Last name', f.lastName), labelled('Phone', f.phone),
  labelled('Job title', f.jobTitle), company.field, labelled('Type', f.kind), labelled('Stage', f.stage), labelled('Owner', f.owner),
  el('div', { class: 'portal-actions is-wide' }, submit), note);
  openSheet({ kicker: 'Contacts', title: 'Add a person', body: content, opener });
  f.email.focus();
}

// ---------- Companies ----------
const companyRows = el('tbody');
const companyKinds = el('div', { class: 'ct-segments', role: 'group', 'aria-label': 'Company types' });
const companySearch = el('input', { type: 'search', maxlength: '120', autocomplete: 'off' });
const moreCompanies = button('Show more', () => loadCompanies(true));
let companyView = null;

async function loadCompanies(more = false) {
  // An answer that comes after a newer search or type was chosen is dropped.
  const ticket = ++state.company.ticket;
  const page = more ? state.company.page + 1 : 0;
  moreCompanies.disabled = true;
  try {
    const query = new URLSearchParams({ page: String(page) });
    if (state.company.kind) query.set('kind', state.company.kind);
    if (state.company.q) query.set('q', state.company.q);
    const data = await api('/api/staff/crm/companies?' + query);
    if (ticket !== state.company.ticket) return;
    state.company.page = page;
    moreCompanies.hidden = !data.more;
    companyKinds.replaceChildren(...[['', 'All'], ...Object.entries(COMPANY_KINDS)].map(([key, label]) => el('button', { type: 'button', class: 'ct-seg',
      'aria-pressed': String(state.company.kind === key), onclick: () => { state.company.kind = key; loadCompanies(); } },
    el('span', { class: 'ct-seg-name', text: label }), el('span', { class: 'ct-seg-count', text: String(data.counts[key || 'all'] ?? 0) }))));
    if (!more) companyRows.replaceChildren();
    companyRows.append(...(data.companies.length ? data.companies.map((company) => el('tr', {},
      el('td', { class: 'ct-name' }, el('button', { type: 'button', class: 'crm-link ct-open', text: company.name, onclick: () => openCompany(company.id) }),
        company.domain ? el('span', { class: 'gh-small ct-email', text: company.domain }) : null),
      el('td', { 'data-label': 'Type', text: COMPANY_KINDS[company.kind] }), el('td', { 'data-label': 'People', text: String(company.people) }),
      el('td', { 'data-label': 'Open deals', text: company.openDeals ? company.openDeals + ' · ' + money(company.openCents) : '—' }),
      el('td', { 'data-label': 'Industry and city', text: [company.industry, company.city].filter(Boolean).join(' · ') || '—' }),
      el('td', { 'data-label': 'Owner', text: company.owner || '—' })))
      : more ? [] : [el('tr', {}, el('td', { colspan: '6', class: 'crm-none', text: 'No companies match.' }))]));
  } catch (error) {
    if (ticket === state.company.ticket) fail(error);
  } finally {
    if (ticket === state.company.ticket) moreCompanies.disabled = false;
  }
}

function showCompanies() {
  if (!companyView) {
    let typing = 0;
    companySearch.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { state.company.q = companySearch.value.trim(); loadCompanies(); }, 250); });
    companyView = el('div', { class: 'ct-company-view' }, companyKinds,
      el('form', { class: 'crm-toolbar', role: 'search', 'aria-label': 'Filter companies', onsubmit: (event) => event.preventDefault() },
        el('label', { class: 'crm-grow' }, 'Search', companySearch)),
      el('div', { class: 'gh-table-scroll ct-scroll' }, el('table', { class: 'gh-founder-table ct-table ct-companies' },
        el('thead', {}, el('tr', {}, ...['Company', 'Type', 'People', 'Open deals', 'Industry and city', 'Owner'].map((text) => el('th', { scope: 'col', text })))), companyRows)),
      el('div', { class: 'portal-actions' }, moreCompanies));
  }
  body.replaceChildren(companyView);
  loadCompanies();
}

function companyFields(company = {}) {
  return {
    name: el('input', { type: 'text', maxlength: '160', required: true, value: company.name || '' }),
    website: el('input', { type: 'text', maxlength: '300', value: company.website || '' }),
    linkedinUrl: el('input', { type: 'url', maxlength: '300', value: company.linkedinUrl || '' }),
    kind: el('select', {}, options(COMPANY_KINDS, company.kind || 'employer')),
    industry: el('input', { type: 'text', maxlength: '80', value: company.industry || '' }),
    size: el('select', {}, el('option', { value: '', text: 'Not known' }), ...['1-10', '11-50', '51-200', '201-1000', '1000+']
      .map((size) => el('option', { value: size, text: size + ' people', selected: size === company.size || null }))),
    city: el('input', { type: 'text', maxlength: '80', value: company.city || '' }),
    owner: teamSelect(company.owner || ''),
  };
}
const companyData = (f) => ({ name: f.name.value, website: f.website.value, domain: '', linkedinUrl: f.linkedinUrl.value, kind: f.kind.value,
  industry: f.industry.value, size: f.size.value, city: f.city.value, owner: f.owner.value });
const companyGrid = (f) => [labelled('Name', f.name, { wide: true }), labelled('Website', f.website), labelled('LinkedIn page', f.linkedinUrl),
  labelled('Type', f.kind), labelled('Industry', f.industry), labelled('Size', f.size), labelled('City', f.city), labelled('Owner', f.owner)];

async function companyForm() {
  await loadMeta();
  const f = companyFields();
  const note = sheetNote();
  const content = el('form', { class: 'ct-grid', onsubmit: async (event) => {
    event.preventDefault();
    try {
      const { id } = await api('/api/staff/crm/companies', { method: 'POST', data: companyData(f) });
      openCompany(id, 'Company added.');
    } catch (error) { say(note, error.message, true); }
  } }, ...companyGrid(f), el('div', { class: 'portal-actions is-wide' }, el('button', { type: 'submit', class: 'button primary', text: 'Add company' })), note);
  openSheet({ kicker: 'Contacts', title: 'Add a company', body: content, closed: () => { if (state.object === 'companies') loadCompanies(); } });
  f.name.focus();
}

async function openCompany(id, message = '') {
  const content = el('div', { class: 'crm-person ct-sheet' }, el('p', { class: 'crm-meta', text: 'Loading…' }));
  openSheet({ kicker: 'Company', title: 'Loading…', body: content, closed: () => { if (state.object === 'companies') loadCompanies(); } });
  try {
    const data = await api('/api/staff/crm/companies/' + encodeURIComponent(id));
    if (!content.isConnected) return;
    const { company } = data;
    const refresh = (text) => openCompany(id, text);
    sheetTitle(company.name);
    const f = companyFields(company);
    const note = sheetNote();
    if (message) say(note, message);
    const form = el('form', { class: 'ct-grid', onsubmit: async (event) => {
      event.preventDefault();
      try {
        const { domain, ...changes } = companyData(f);
        await api('/api/staff/crm/companies/' + encodeURIComponent(id), { method: 'PATCH', data: { ...changes, updatedAt: company.updatedAt } });
        refresh('Saved.');
      } catch (error) { say(note, error.message, true); }
    } }, ...companyGrid(f), el('div', { class: 'portal-actions is-wide' }, el('button', { type: 'submit', class: 'button primary', text: 'Save changes' })));
    const people = el('div', { class: 'ct-mini' }, ...(data.people.length ? data.people.map((person) => el('button', { type: 'button', class: 'ct-mini-row',
      onclick: () => openPerson(person.id) }, el('span', { text: nameOf(person) }), el('span', { class: 'gh-small', text: [person.jobTitle, STAGE[person.stage]?.[0]].filter(Boolean).join(' · ') })))
      : [el('p', { class: 'crm-meta', text: 'Nobody linked yet. Set the company on a person to link them.' })]));
    const deals = el('div', { class: 'ct-mini' }, ...data.deals.map((deal) => el('button', { type: 'button', class: 'ct-mini-row', onclick: () => openDeal(deal.id) },
      el('span', { text: deal.name }), el('span', { class: 'gh-small', text: DEAL_STAGES[deal.stage] + ' · ' + money(deal.amountCents) }))),
    button('New deal', () => dealForm({ companyId: company.id, companyName: company.name, name: company.name + ' · ' })));
    const parts = [el('div', { class: 'crm-chips' }, chip(COMPANY_KINDS[company.kind], 'info'), company.domain ? chip(company.domain, 'muted') : null), note,
      el('details', { class: 's-fold ct-fold', open: true }, el('summary', {}, el('h3', { text: 'Details' })), form),
      el('h3', { text: 'People (' + data.people.length + ')' }), people, el('h3', { text: 'Deals' }), deals,
      logForm({ companyId: company.id }, () => refresh('Added to the timeline.')), el('h3', { text: 'Timeline' }), entryList(data.timeline)];
    if (me.can.has('delete')) {
      parts.push(el('div', { class: 'portal-actions' }, button('Remove company', async () => {
        try {
          await api('/api/staff/crm/companies/' + encodeURIComponent(id), { method: 'DELETE' });
          closeSheet();
          say(feedback, company.name + ' was removed.');
        } catch (error) { say(note, error.message, true); }
      })));
    }
    content.replaceChildren(...parts);
  } catch (error) {
    if (content.isConnected) content.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': true, text: error.message }));
  }
}

// ---------- Deals ----------
const board = el('div', { class: 'crm-board ct-deals', 'aria-label': 'Deals by stage' });
let deals = [];

async function loadDeals() {
  try {
    deals = (await api('/api/staff/crm/deals')).deals;
    const today = new Date().toISOString().slice(0, 10);
    board.replaceChildren(...Object.entries(DEAL_STAGES).map(([stage, label]) => {
      const mine = deals.filter((deal) => deal.stage === stage);
      const cards = el('ul', { class: 'crm-cards' }, ...(mine.length ? mine.map((deal) => {
        const card = el('li', { class: 'crm-card' + (deal.closeOn && deal.closeOn < today && !['won', 'lost'].includes(stage) ? ' is-late' : ''), tabindex: '0',
          role: 'button', 'aria-label': deal.name + ', ' + money(deal.amountCents) + ', ' + label,
          onclick: () => openDeal(deal.id), onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openDeal(deal.id); } } },
        el('h4', { text: deal.name }), el('p', { class: 'crm-meta', text: [money(deal.amountCents), deal.personName || deal.companyName].filter(Boolean).join(' · ') }),
        deal.closeOn ? chip((stage === 'won' || stage === 'lost' ? 'Closed ' : 'Closes ') + dayLabel(deal.closeOn), deal.closeOn < today && !['won', 'lost'].includes(stage) ? 'bad' : 'muted') : null);
        draggable(card, 'deal:' + deal.id);
        return card;
      }) : [el('li', { class: 'crm-none', text: 'None' })]));
      dropTarget(cards, 'deal', (id) => moveDeal(id, stage));
      const value = mine.reduce((sum, deal) => sum + deal.amountCents, 0);
      return el('section', { class: 'crm-col', 'data-stage': stage }, el('h3', {}, label, el('span', { class: 'crm-col-count', text: String(mine.length) })),
        el('p', { class: 'crm-meta ct-col-value', text: money(value) }), cards);
    }));
  } catch (error) { fail(error); }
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
  body.replaceChildren(el('p', { class: 'crm-meta', text: 'Drag a deal to change its stage, or open it. Won and lost deals stay here for 180 days.' }), board);
  loadDeals();
}

async function dealFields(deal = {}) {
  const [company] = await Promise.all([companyField(deal.companyName || ''), loadMeta()]);
  return {
    name: el('input', { type: 'text', maxlength: '160', required: true, value: deal.name || '' }),
    stage: el('select', {}, options(DEAL_STAGES, deal.stage || 'new')),
    amount: el('input', { type: 'text', inputmode: 'decimal', maxlength: '12', value: deal.amountCents ? (deal.amountCents / 100).toFixed(2) : '' }),
    closeOn: el('input', { type: 'date', value: deal.closeOn || '' }),
    service: el('select', {}, el('option', { value: '', text: 'Not a listed service' }),
      ...(meta?.services || []).map((service) => el('option', { value: service.service, text: service.label, selected: service.service === deal.service || null }))),
    person: el('input', { type: 'email', maxlength: '254', value: deal.personEmail || '', autocomplete: 'off' }),
    company,
    owner: teamSelect(deal.owner ?? me.email),
    lostReason: el('input', { type: 'text', maxlength: '200', value: deal.lostReason || '' }),
  };
}

async function dealData(f) {
  let personId = '';
  const email = f.person.value.trim().toLowerCase();
  if (email) {
    const found = await personByEmail(email);
    if (!found) throw new Error('Add ' + email + ' to Contacts first, or leave the person empty.');
    personId = found.id;
  }
  return { name: f.name.value, stage: f.stage.value, amount: f.amount.value, closeOn: f.closeOn.value, service: f.service.value, personId,
    companyId: await f.company.resolve(), owner: f.owner.value, lostReason: f.lostReason.value };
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
  const f = await dealFields(start);
  const note = sheetNote();
  const content = el('form', { class: 'ct-grid', onsubmit: async (event) => {
    event.preventDefault();
    try {
      const { id } = await api('/api/staff/crm/deals', { method: 'POST', data: await dealData(f) });
      openDeal(id, 'Deal opened.');
    } catch (error) { say(note, error.message, true); }
  } }, ...dealGrid(f), el('div', { class: 'portal-actions is-wide' }, el('button', { type: 'submit', class: 'button primary', text: 'Open deal' })), note);
  openSheet({ kicker: 'Contacts', title: 'New deal', body: content, closed: () => { if (state.object === 'deals') loadDeals(); } });
  f.name.focus();
}

async function openDeal(id, message = '') {
  const content = el('div', { class: 'crm-person ct-sheet' }, el('p', { class: 'crm-meta', text: 'Loading…' }));
  openSheet({ kicker: 'Deal', title: 'Loading…', body: content, closed: () => { if (state.object === 'deals') loadDeals(); } });
  try {
    const deal = (await api('/api/staff/crm/deals')).deals.find((item) => item.id === id);
    if (!deal) throw new Error('This deal was removed, or it closed more than 180 days ago.');
    if (!content.isConnected) return;
    sheetTitle(deal.name);
    const f = await dealFields(deal);
    const note = sheetNote();
    if (message) say(note, message);
    const form = el('form', { class: 'ct-grid', onsubmit: async (event) => {
      event.preventDefault();
      try {
        await api('/api/staff/crm/deals/' + encodeURIComponent(id), { method: 'PATCH', data: { ...await dealData(f), updatedAt: deal.updatedAt } });
        openDeal(id, 'Saved.');
      } catch (error) { say(note, error.message, true); }
    } }, ...dealGrid(f), el('div', { class: 'portal-actions is-wide' }, el('button', { type: 'submit', class: 'button primary', text: 'Save changes' })), note);
    const links = el('div', { class: 'portal-actions' });
    if (deal.personId) links.append(button('Open ' + (deal.personName || 'person'), () => openPerson(deal.personId)));
    if (deal.companyId) links.append(button('Open ' + (deal.companyName || 'company'), () => openCompany(deal.companyId)));
    if (me.can.has('delete')) links.append(button('Remove deal', async () => {
      try {
        await api('/api/staff/crm/deals/' + encodeURIComponent(id), { method: 'DELETE' });
        closeSheet();
        say(feedback, 'Deal removed.');
      } catch (error) { say(note, error.message, true); }
    }));
    content.replaceChildren(el('div', { class: 'crm-chips' }, chip(DEAL_STAGES[deal.stage], deal.stage === 'won' ? 'good' : deal.stage === 'lost' ? 'muted' : 'info'),
      chip(money(deal.amountCents), 'muted')), form, links, logForm({ dealId: id, personId: deal.personId, companyId: deal.companyId }, () => openDeal(id, 'Added to the timeline.')));
  } catch (error) {
    if (content.isConnected) content.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': true, text: error.message }));
  }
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
  const note = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  file.addEventListener('change', async () => {
    say(note, '');
    area.replaceChildren();
    const chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 5 * 1024 * 1024) { say(note, 'Choose a CSV of 5 MB or less, or split it into parts.', true); return; }
    let rows;
    try { rows = parseCsv(csvText(await chosen.arrayBuffer())); } catch { say(note, 'This file could not be read as a CSV.', true); return; }
    if (rows.length < 2) { say(note, 'The file needs a header row and at least one person.', true); return; }
    if (rows.length > IMPORT_MAX + 1) { say(note, 'Import at most 5,000 people at a time. Split this file into parts.', true); return; }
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
    const stage = el('select', {}, options({ prospect: 'Prospect', subscriber: 'Subscriber', lead: 'Lead', qualified: 'Qualified', other: 'Other' }, 'prospect'));
    const sourceDetail = el('input', { type: 'text', maxlength: '120', required: true });
    const consent = el('select', {}, options({ none: CONSENT.none, opt_in: CONSENT.opt_in, legitimate_interest: CONSENT.legitimate_interest }, 'none'));
    const consentNote = el('input', { type: 'text', maxlength: '200' });
    const consentField = labelled('Where they agreed', consentNote, { wide: true });
    const syncConsent = () => { consentField.hidden = consent.value !== 'opt_in'; };
    consent.addEventListener('change', syncConsent);
    syncConsent();
    const summary = el('p', { class: 'crm-counts' });
    const sample = el('tbody');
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
      summary.textContent = hasEmail ? `${rows.length} rows: ${valid} with an email${repeated ? ', ' + repeated + ' repeated' : ''}, ${rows.length - valid - repeated} without a usable email.`
        : 'Choose which column holds the email address.';
      go.disabled = !hasEmail || !valid;
      sample.replaceChildren(...people.slice(0, 5).map((person) => el('tr', {}, ...[person.email, person.name || [person.firstName, person.lastName].filter(Boolean).join(' '),
        person.company || person.domain || person.website, person.jobTitle].map((text) => el('td', { text: text || '—' })))));
    }
    preview();
    const result = el('div', { class: 'ct-result' });
    const form = el('form', { class: 'ct-import', onsubmit: async (event) => {
      event.preventDefault();
      go.disabled = true;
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
        say(note, '');
        const reasons = (problems) => (problems.length ? el('ul', { class: 'ct-problems' }, problems.slice(0, 25).map((problem) => el('li', { text: 'Row ' + problem.row + ': ' + problem.reason }))) : null);
        result.replaceChildren(...[el('p', {}, el('strong', { text: 'Done. ' }), `${totals.added} added, ${totals.updated} already in Contacts (only their blank fields were filled), ${totals.skipped} left out.`),
          reasons(totals.problems),
          totals.phones ? el('p', { text: (totals.phones === 1 ? '1 phone number was' : totals.phones + ' phone numbers were')
            + ' not saved, because the cell does not hold one phone number. The people are in Contacts.' }) : null,
          reasons(totals.phoneProblems),
          el('p', { class: 'crm-meta', text: 'Changed your mind? Undo it below: people the team has not touched yet are removed.' })].filter(Boolean));
        onDone();
      } catch (error) {
        say(note, error.message + (importId ? ' The rows sent before this stay in the import; you can undo it below.' : ''), true);
        if (importId) onDone();
      } finally { go.disabled = false; }
    } },
    el('h3', { text: 'Match the columns' }),
    el('div', { class: 'ct-map' }, ...headers.map((header, index) => el('div', { class: 'ct-map-row' },
      el('span', { class: 'ct-map-head' }, el('strong', { text: header || 'Column ' + (index + 1) }), el('span', { class: 'gh-small', text: rows[0]?.[index] || '' })), selects[index]))),
    el('h3', { text: 'These people are' }),
    el('div', { class: 'ct-grid' }, labelled('Type', kind), labelled('Stage', stage), labelled('Where the list came from', sourceDetail, { wide: true }),
      labelled('Marketing consent', consent, { wide: true, hint: 'Choose consent only when you can show where they agreed. Imported people are never emailed in bulk without it.' }), consentField),
    el('h3', { text: 'Check' }), summary,
    el('div', { class: 'gh-table-scroll ct-scroll' }, el('table', { class: 'gh-founder-table ct-table' }, el('thead', {}, el('tr', {}, ...['Email', 'Name', 'Company', 'Job title']
      .map((text) => el('th', { scope: 'col', text })))), sample)),
    el('div', { class: 'portal-actions' }, go), result);
    area.replaceChildren(form);
  }
  return el('section', { class: 'ct-card' }, el('h3', { text: 'Import a CSV' }),
    el('p', { class: 'crm-meta', text: 'A header row and one person per row, with an email. At most 5,000 people and 5 MB in one file. Known emails only get their blank fields filled; nothing anyone typed is overwritten. Erased people are left out.' }),
    labelled('CSV file', file), note, area);
}

const importRows = el('tbody');
async function loadImports() {
  try {
    const data = await api('/api/staff/crm/imports');
    feedLine.replaceChildren(chip(data.feed ? 'Scraper feed connected' : 'Scraper feed not connected', data.feed ? 'good' : 'muted'),
      el('span', { class: 'crm-meta', text: data.feed ? ' GradHarbour tools can send prospects to /api/feed/people. Each batch shows here and can be undone.'
        : ' Set the GRADHARBOUR_FEED_KEY secret (32+ characters) to let a GradHarbour scraper send prospects here.' }));
    importRows.replaceChildren(...(data.imports.length ? data.imports.map((item) => {
      const undo = !item.undoneAt ? button('Undo', async (event) => {
        const go = event.currentTarget;
        if (go.dataset.sure !== '1') { go.dataset.sure = '1'; go.textContent = 'Undo this import?'; return; }
        try {
          const done = await api('/api/staff/crm/imports/' + encodeURIComponent(item.id) + '/undo', { method: 'POST' });
          say(feedback, `Undone: ${done.removed} ${done.removed === 1 ? 'person' : 'people'} and ${done.companies} ${done.companies === 1 ? 'company' : 'companies'} removed.`
            + (done.kept ? ` ${done.kept} stayed because the team worked on them or they came back through the website.` : ''));
          loadImports();
        } catch (error) { fail(error); }
      }) : chip('Undone', 'muted', 'By ' + item.undoneBy + ', ' + when(item.undoneAt));
      return el('tr', {}, el('td', { text: when(item.createdAt) }),
        el('td', {}, el('strong', { text: item.fileName || item.sourceDetail || (item.source === 'scraper' ? 'Scraper feed' : 'Import') }),
          item.fileName && item.sourceDetail ? el('span', { class: 'gh-small ct-email', text: item.sourceDetail }) : null),
        el('td', { text: item.createdBy === 'feed' ? 'Scraper feed' : item.createdBy }), el('td', { text: String(item.added) }), el('td', { text: String(item.updated) }),
        el('td', { text: String(item.skipped) }), el('td', { text: String(item.stillThere) }), el('td', {}, undo));
    }) : [el('tr', {}, el('td', { colspan: '8', class: 'crm-none', text: 'No imports yet.' }))]));
  } catch (error) { fail(error); }
}
const feedLine = el('p', { class: 'ct-feed' });
let importView = null;
function showImports() {
  importView ||= el('div', { class: 'ct-imports' }, importer(loadImports), el('h3', { text: 'Past imports' }), feedLine,
    el('div', { class: 'gh-table-scroll ct-scroll' }, el('table', { class: 'gh-founder-table ct-table ct-import-list' },
      el('thead', {}, el('tr', {}, ...['When', 'List', 'By', 'Added', 'Already there', 'Left out', 'Still in Contacts', ''].map((text) => el('th', { scope: 'col', text })))), importRows)));
  body.replaceChildren(importView);
  loadImports();
}

// ---------- Start ----------
whenStaffReady((session) => {
  if (!root || !session.can.has('ops')) return;
  me = session;
  frame();
  // Open Contacts on a person from elsewhere: gh:open-contact with an email.
  document.addEventListener('gh:open-contact', async (event) => {
    try {
      const found = await personByEmail(event.detail?.email);
      if (found) openPerson(found.id);
      else say(feedback, event.detail?.email + ' is not in Contacts.', true);
    } catch (error) { fail(error); }
  });
  // Opened again after a minute, the list reads what came in meanwhile, unless someone is in the middle of it: people chosen for a
  // change, or more of the list shown.
  let shown = false;
  onTabOpen(root, () => {
    if (shown && (state.object !== 'people' || state.chosen.size || state.page || !isOld(state.askedAt))) return;
    shown = true;
    show();
  });
});
