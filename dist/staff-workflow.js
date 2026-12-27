// Operations > Workflow (docs/superpowers/specs/2026-12-10-workflow-tab-design.md). Two parts:
// 1. Steps: one light per major step from first enquiry to interview (GET /api/staff/workflow). The light is always a
//    word as well as a colour: Moving, Slow, Stuck or Not measured.
// 2. Knowledge library: what we tell customers (GET /api/staff/knowledge). Owners and admins edit drafts; only owners
//    publish, archive, roll back, load the starter library, copy the reply templates in and acknowledge changed code facts.
// Both are read when the Workflow tab opens, not before (QA 23 Dec 2026). On a phone a table row is a name with its state and,
// under it, the other cells with their data-label.
// Built with DOM calls only (no HTML strings), so entry text always shows as text. The server checks every request.
import { api, byId, dateLabel, plainText, refocus } from '/portal-shared.js';
import { openSheet, clickable } from '/dash-detail.js';
import { whenStaffReady, whenViewOpens, openCustomer, customerDashboard, el, chip, say, when } from '/staff-crm-kit.js';
import { canvasAge, canvasWaited } from '/staff-canvas-model.js';
// The map and its automations hear the steps from this script (gh:workflow-steps), so they are there before it asks for them.
import '/staff-canvas.js';
import '/staff-automations.js';

const LIGHTS = { green: ['Moving', 'good'], amber: ['Slow', 'warn'], red: ['Stuck', 'bad'], grey: ['Not measured', 'muted'] };
const KINDS = { faq: 'FAQ answer', fact: 'Fact', policy: 'Policy', service: 'Service', template: 'Reply template' };
const TOPICS = [['services', 'Services'], ['booking', 'Booking a call'], ['how-it-works', 'How it works'], ['data', 'Data and privacy'],
  ['refunds', 'Refunds and cancelling'], ['prices', 'Prices and quotes'], ['visa', 'Visa questions'], ['complaint', 'Complaints'],
  ['account', 'Account'], ['greeting', 'Greeting'], ['other', 'Other']];
const SURFACES = [['bot', 'WhatsApp replies'], ['bot-system', 'Bot system messages'], ['faq', 'FAQ page'], ['home', 'Home page'],
  ['site', 'Other site pages'], ['llms', 'llms.txt'], ['templates', 'Reply templates'], ['agents', 'Agent notes']];
// Which fields each kind uses. Hidden fields keep their saved value.
const USES = { question: ['faq', 'policy'], legal_anchor: ['policy'], service_id: ['service'], channel: ['template'], subject: ['template'],
  bot_mode: ['faq', 'fact', 'policy', 'service'], match: ['faq', 'fact', 'policy', 'service'] };

const wf = { me: null, steps: null, loadedAt: 0, entries: [], library: 0, facts: null, services: null, serviceChoices: [], loaded: false, customer: '', load: 0, listError: '' };
// The customer switcher (Workflow for): whole team, or one paying customer's own workflow. Kept for this browser tab.
const CUSTOMER_KEY = 'gh-wf-customer';
const TEAM_WIDE = ['Team-wide', 'muted'];
// A customer's journey marks (GET /api/staff/workflow?customer= adds progress to each journey step and a stage).
// What a waiting item means at each journey step, in the customer's terms.
const HELD_UP = {
  'sign-ups': () => 'No CV uploaded yet', 'cv-uploads': () => 'Old CV files are still being removed',
  'paid-services': (n) => n === 1 ? 'A paid service is not delivered yet' : n + ' paid services are not delivered yet',
  'job-search': () => 'No job search settings yet, so the job scraper cannot start',
  'cv-tailoring': (n) => n === 1 ? '1 match needs a tailored CV' : n + ' matches need a tailored CV',
  matches: (n) => n === 1 ? '1 match is waiting for our team to decide' : n + ' matches are waiting for our team to decide',
  applications: (n) => n === 1 ? '1 approved match is not applied for yet' : n + ' approved matches are not applied for yet',
};
const PROGRESS = { now: ['Now here', 'info'], waiting: ['Waiting', 'warn'], done: ['Done', 'good'], 'not-yet': ['Not yet', 'muted'] };

// ---------- Steps ----------
function stepRow(step) {
  // A cell without a value is left out on a phone.
  const cell = (name, text) => el('td', { 'data-label': name, class: text === '–' ? 'row-none' : null, text });
  // One customer's step says where they are: Done, Waiting, Now here. The light stands beside it only when it is slow or stuck.
  const place = PROGRESS[step.progress];
  const light = step.team ? TEAM_WIDE : LIGHTS[step.light] || LIGHTS.grey;
  const states = [place, !place || ['amber', 'red'].includes(step.light) ? light : null].filter(Boolean);
  const failed = step.errors ? el('span', { class: 'crm-meta wf-failed', text: step.errors + ' failed' }) : null;
  return el('tr', { 'data-light': step.light },
    el('th', { scope: 'row', class: step.progress ? 'wf-at-' + step.progress : null, text: step.name }),
    el('td', { class: 'row-state' }, states.map((state) => chip(...state)), failed),
    cell('7 days', String(step.week ?? 0)),
    cell('Waiting', step.waiting === null ? '–' : String(step.waiting ?? 0)),
    cell('Oldest', step.waiting ? canvasAge(step.oldestAt) : '–'),
    el('td', { class: 'row-go' }, el('a', { href: step.opens, text: 'Open', 'aria-label': 'Open ' + step.name })));
}

function paintSteps() {
  const rows = byId('workflow-rows');
  const steps = wf.steps?.steps || [];
  rows.replaceChildren(...steps.map(stepRow));
  const count = (light) => steps.filter((step) => step.light === light && !step.team).length;
  const parts = [[count('red'), 'stuck'], [count('amber'), 'slow'], [count('green'), 'moving'], [count('grey'), 'not measured']]
    .filter(([n]) => n).map(([n, word]) => n + ' ' + word);
  const label = wf.steps?.customer ? customerLabel(wf.steps.customer) : '';
  paintJourney(label);
  document.dispatchEvent(new CustomEvent('gh:workflow-steps', { detail: { ...wf.steps, customerLabel: label } }));
  byId('workflow-counts').textContent = steps.length
    ? (label ? label + '’s workflow: ' : '') + parts.join(', ') + '. Checked ' + when(wf.steps.at) + '.' : '';
}

// The banner says plainly where the customer is now and what else is held up. The map and the table under it mark every step, so it does
// not list them again. The name opens the customer's window; Dashboard is their own page, read only (QA 23 Dec 2026).
function paintJourney(label) {
  const box = byId('wf-journey');
  const stage = wf.steps?.stage;
  const steps = wf.steps?.steps || [];
  const now = stage && steps.find((step) => step.id === stage.now);
  box.hidden = !now;
  if (!now) { box.replaceChildren(); return; }
  const id = wf.steps.customer;
  const byStep = Object.fromEntries(steps.map((step) => [step.id, step]));
  const why = (step) => (step.errors ? step.errors + ' failed' + (step.waiting ? '; ' : '') : '')
    + (step.waiting ? (HELD_UP[step.id] ? HELD_UP[step.id](step.waiting) : step.waiting + ' waiting') + canvasWaited(step.oldestAt) : '');
  const next = byStep[stage.next];
  const detail = (stage.waiting ? why(now) + '.' : 'Nothing is waiting here.') + (next ? ' Next: ' + next.name + '.' : '');
  const heldUp = stage.heldUp.map((id) => byStep[id]).filter(Boolean);
  // DOM replaceChildren() prints a null as the word "null": the held-up list goes in only when there is one.
  box.replaceChildren(...[
    el('p', { class: 'wf-journey-head' },
      el('span', {}, el('button', { type: 'button', class: 'crm-link aq-name', title: 'Open this customer', text: label, onclick: () => openCustomer({ id }) }), ' is at ', el('strong', { text: now.name })),
      chip(...(stage.waiting ? [now.light === 'red' ? 'Stuck' : 'Waiting', now.light === 'red' ? 'bad' : 'warn'] : ['Up to date', 'good'])),
      el('a', { class: 'aq-dash', href: customerDashboard(id), target: '_blank', rel: 'noopener', 'aria-label': 'Dashboard of ' + label + ', opens in a new tab', text: 'Dashboard' })),
    el('p', { class: 'wf-journey-detail', text: detail }),
    heldUp.length ? el('ul', { class: 'wf-journey-held', 'aria-label': 'Also held up' }, heldUp.map((step) => el('li', {},
      el('strong', { text: step.name + ': ' }), why(step) + '.'))) : null].filter((kid) => kid != null));
}

function customerLabel(id) {
  return [...byId('wf-customer').options].find((option) => option.value === id)?.textContent || 'This customer';
}

async function loadSteps() {
  const feedback = byId('workflow-feedback');
  const refresh = byId('refresh-workflow');
  const load = ++wf.load; // a slower answer for an earlier choice never paints over a newer one
  refresh.disabled = true;
  try {
    const steps = await api('/api/staff/workflow' + (wf.customer ? '?customer=' + encodeURIComponent(wf.customer) : ''));
    if (load !== wf.load) return true;
    wf.steps = steps;
    wf.loadedAt = Date.now();
    say(feedback, wf.listError, Boolean(wf.listError));
    paintSteps();
    return true;
  } catch (error) {
    if (load !== wf.load) return true;
    // The map and the table still show the last answer, so the choice goes back to whose steps those are (QA 23 Dec 2026).
    if (wf.steps) keepCustomer(wf.steps.customer || '');
    say(feedback, error.message, true);
    return false;
  } finally {
    if (load === wf.load) refresh.disabled = false;
  }
}

// Whose workflow is chosen. The list names them, also when the names could not be read.
function keepCustomer(id) {
  const select = byId('wf-customer');
  wf.customer = id;
  if (id && ![...select.options].some((option) => option.value === id)) select.append(el('option', { value: id, text: 'This customer' }));
  select.value = id;
  try { if (id) sessionStorage.setItem(CUSTOMER_KEY, id); else sessionStorage.removeItem(CUSTOMER_KEY); } catch { /* storage off: still switches */ }
}

function chooseCustomer(id) {
  keepCustomer(id);
  loadSteps();
}

// Fills the switcher with customers who have a live paid service. A remembered customer no longer listed falls back
// to the whole team.
async function loadCustomers() {
  const select = byId('wf-customer');
  try {
    const { customers } = await api('/api/staff/workflow/customers');
    wf.listError = '';
    select.replaceChildren(el('option', { value: '', text: 'Whole team' }),
      ...customers.map((customer) => el('option', { value: customer.id, text: customer.label })));
    const listed = customers.some((customer) => customer.id === wf.customer);
    select.value = listed ? wf.customer : '';
    if (wf.customer && !listed) chooseCustomer('');
    else if (wf.steps) paintSteps(); // the counts line can now name the customer
  } catch {
    // The choice stays, because the steps on screen may be this customer's. Refresh steps reads the list again.
    keepCustomer(wf.customer);
    wf.listError = 'We couldn’t load the list of customers. Press Refresh steps.';
    say(byId('workflow-feedback'), wf.listError, true);
  }
}

// ---------- Knowledge library ----------
const canPublish = () => Boolean(wf.me?.can.has('knowledge-publish'));
const entryPath = (id, action = '') => '/api/staff/knowledge/' + encodeURIComponent(id) + (action ? '/' + action : '');

function stateChip(entry) {
  if (entry.state === 'archived') return chip('Archived', 'muted');
  if (entry.state === 'published') return entry.has_changes ? chip('Changes waiting', 'warn') : chip('Published', 'good');
  return chip('Draft', 'muted');
}

function matches(entry) {
  const kind = byId('kb-kind').value;
  const state = byId('kb-state').value;
  const words = plainText(byId('kb-search').value).trim();
  if (kind && entry.kind !== kind) return false;
  if (state === 'changes' && !(entry.state === 'published' && entry.has_changes)) return false;
  if (state === 'problems' && !entry.problems.length) return false;
  if (state && !['changes', 'problems'].includes(state) && entry.state !== state) return false;
  return !words || [entry.id, entry.title, entry.question, entry.answer].some((text) => plainText(text).includes(words));
}

function paintLibrary() {
  const rows = byId('kb-rows');
  const shown = wf.entries.filter(matches);
  rows.replaceChildren(...(shown.length ? shown.map((entry) => clickable(el('tr', { 'data-id': entry.id },
    el('th', { scope: 'row', text: entry.title }),
    el('td', { class: 'row-state' }, stateChip(entry)),
    el('td', { text: KINDS[entry.kind] || entry.kind }),
    el('td', { class: entry.problems.length ? null : 'row-none' }, entry.problems.length ? chip(entry.problems.length + ' to fix', 'bad', entry.problems.join(' · ')) : '–'),
    el('td', { 'data-label': 'Updated', text: dateLabel(entry.updated_at) })), () => openEntry(entry.id), 'Open ' + entry.title))
    : [el('tr', {}, el('td', { colspan: '5', class: 'empty', text: wf.entries.length ? 'No entries match these filters.' : 'The library is empty.' }))]));
  const live = wf.entries.filter((entry) => entry.state === 'published').length;
  byId('kb-counts').textContent = wf.entries.length
    ? wf.entries.length + ' entries, ' + live + ' published. Library version ' + wf.library + '.' + (shown.length < wf.entries.length ? ' Showing ' + shown.length + '.' : '')
    : '';
  byId('kb-seed').hidden = !(canPublish() && wf.loaded && !wf.entries.length);
  byId('kb-import').hidden = !(canPublish() && wf.loaded);
  paintNotices();
}

// Two notices above the list: a release changed a fact that lives in code, and services that do not match the library.
function paintNotices() {
  const { facts, services } = wf;
  const changed = byId('kb-facts');
  changed.hidden = !(wf.entries.length && facts && !facts.acknowledged);
  if (!changed.hidden) {
    byId('kb-facts-text').textContent = facts.review.length
      ? 'Code facts changed in this release. Review these entries: ' + facts.review.map((item) => item.title).join(', ') + '.'
      : 'Code facts changed in this release. No entry here states them.';
    byId('kb-facts-ack').hidden = !canPublish();
  }
  const lines = [];
  if (services?.noEntry.length) lines.push('On sale, with no entry here: ' + services.noEntry.join(', ') + '.');
  if (services?.notOnSale.length) lines.push('In the library but not on sale: ' + services.notOnSale.join(', ') + '.');
  const gaps = byId('kb-services');
  gaps.textContent = lines.join(' ');
  gaps.hidden = !(wf.entries.length && lines.length);
}

// feedback: the message line next to the button that asked.
async function loadLibrary(feedback = byId('kb-feedback')) {
  try {
    const data = await api('/api/staff/knowledge');
    wf.entries = data.entries;
    wf.library = data.library;
    wf.facts = data.facts;
    wf.services = data.services; wf.serviceChoices = data.serviceChoices || [];
    wf.loaded = true;
    paintLibrary();
    return true;
  } catch (error) {
    say(feedback, error.message, true);
    return false;
  }
}

function keep(entry) {
  const index = wf.entries.findIndex((item) => item.id === entry.id);
  if (index >= 0) wf.entries[index] = entry; else wf.entries.push(entry);
  paintLibrary();
}

// Publish and roll back answer 422 with the list of problems; api() keeps only the message, so these read the body.
async function send(path, data) {
  let response;
  try {
    response = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data), signal: AbortSignal.timeout(20000) });
  } catch { throw new Error('We couldn’t complete that request. Please try again.'); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok && !Array.isArray(body.problems)) throw new Error(body.error || 'This request could not be completed.');
  return { ok: response.ok, body };
}

const field = (label, input, key) => el('label', { 'data-field': key || null }, label, input);

function selectFrom(name, choices, value) {
  const input = el('select', { name }, choices.map(([key, label]) => el('option', { value: key, text: label })));
  input.value = choices.some(([key]) => key === value) ? value : choices[0][0];
  return input;
}

// "Fix these before publishing: Link not allowed: evil.example." The list also shows at the top of the sheet.
const refused = (body) => body.problems.length ? body.error.replace(/\.$/, '') + ': ' + body.problems.join('; ') + '.' : body.error;

function openEntry(id) {
  const entry = wf.entries.find((item) => item.id === id);
  if (entry) editor(entry);
}

function editor(start) {
  let entry = start;
  let dirty = false;
  const owner = canPublish();
  const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const problemList = el('ul', { class: 'kb-problems', 'aria-label': 'To fix before publishing' });
  const meta = el('p', { class: 'crm-meta' });

  const id = el('input', { name: 'id', type: 'text', maxlength: '60', pattern: '[a-z0-9-]{2,60}', required: true, autocomplete: 'off', value: entry?.id || '' });
  const kind = selectFrom('kind', Object.entries(KINDS), entry?.kind || byId('kb-kind').value || 'faq');
  const topic = selectFrom('topic', TOPICS, entry?.topic || 'other');
  const title = el('input', { name: 'title', type: 'text', maxlength: '120', required: true, value: entry?.title || '' });
  const question = el('input', { name: 'question', type: 'text', maxlength: '300', value: entry?.question || '' });
  const answer = el('textarea', { name: 'answer', rows: '7', maxlength: '4000' });
  answer.value = entry?.answer || '';
  const short = el('textarea', { name: 'short', rows: '2', maxlength: '400' });
  short.value = entry?.short || '';
  const legal = el('input', { name: 'legal_anchor', type: 'text', maxlength: '120', value: entry?.legal_anchor || '' });
  const offered = wf.serviceChoices, own = entry?.service_id || '';
  const service = selectFrom('service_id', [['', 'Choose a service'], ...offered, ...(own && !offered.some(([id]) => id === own) ? [[own, own]] : [])], own);
  const channel = selectFrom('channel', [['email', 'Email'], ['whatsapp', 'WhatsApp']], entry?.channel || 'email');
  const subject = el('input', { name: 'subject', type: 'text', maxlength: '200', value: entry?.subject || '' });
  const botMode = selectFrom('bot_mode', [['answer', 'Answer it'], ['handoff', 'Hand it to a person']], entry?.bot_mode || 'answer');
  const match = el('input', { name: 'match', type: 'text', maxlength: '400', value: entry?.match || '' });
  const chosen = new Set(entry?.surfaces || []);
  const surfaces = el('fieldset', { class: 'kb-surfaces' }, el('legend', { text: 'Where it is meant to show' }),
    SURFACES.map(([key, label]) => el('label', {}, el('input', { type: 'checkbox', name: 'surface', value: key, checked: chosen.has(key) }), label)));
  const tick = el('input', { type: 'checkbox', name: 'checkedTerms' });
  const tickRow = el('label', { class: 'kb-tick' }, tick, 'I checked this against the Terms');
  // The assistant repeats numbers word for word, so the owner confirms the ones shown here. Any edit clears the tick.
  const numbersTick = el('input', { type: 'checkbox', name: 'checkedNumbers' });
  const numbersText = el('span');
  const numbersRow = el('label', { class: 'kb-tick' }, numbersTick, numbersText);
  let numbers = [];

  const save = el('button', { type: 'submit', class: 'button primary', text: 'Save draft' });
  const publish = owner ? el('button', { type: 'button', class: 'button secondary', text: 'Publish' }) : null;
  const archive = owner ? el('button', { type: 'button', class: 'button secondary', text: 'Archive' }) : null;
  const historyButton = el('button', { type: 'button', class: 'button secondary', text: 'History' });
  const history = el('ul', { class: 'kb-history', hidden: true, 'aria-label': 'Versions' });
  const live = el('details', { class: 'kb-live' });

  const form = el('form', { class: 'portal-form kb-form', novalidate: true },
    field('Id (lowercase letters, digits and dashes)', id, 'id'),
    field('Kind', kind), field('Topic', topic), field('Title', title),
    field('Question a customer asks', question, 'question'), field('Answer', answer),
    el('p', { class: 'crm-meta', text: 'Placeholders are filled in for every reader: {booking_link}, {fit_check_link}, {company_email}, {site}, {call_minutes}, '
      + '{booking_hours}, {whatsapp_link}, {reply_time}, {support_hours}, {retention_days}. Templates may also use {first_name}.' }),
    field('Short form (for small spaces)', short), field('Legal page it follows (for example /refunds)', legal, 'legal_anchor'),
    field('Service', service, 'service_id'), field('Channel', channel, 'channel'), field('Email subject', subject, 'subject'),
    field('On WhatsApp', botMode, 'bot_mode'), field('Words that bring this answer up', match, 'match'), surfaces,
    owner ? tickRow : null, owner ? numbersRow : null,
    el('div', { class: 'portal-actions' }, save, publish, archive, historyButton),
    owner ? null : el('p', { class: 'crm-meta', text: 'An owner checks and publishes each entry.' }),
    feedback);

  const showFields = () => {
    for (const [key, kinds] of Object.entries(USES)) {
      const wrap = form.querySelector('[data-field="' + key + '"]');
      if (wrap) wrap.hidden = !kinds.includes(kind.value);
    }
    tickRow.hidden = kind.value !== 'policy';
    form.querySelector('[data-field="id"]').hidden = Boolean(entry);
  };

  const showEntry = (problems) => {
    const list = problems || entry?.problems || [];
    problemList.replaceChildren(...list.map((text) => el('li', { text })));
    problemList.hidden = !list.length;
    if (String(numbers) !== String(entry?.numbers || [])) numbersTick.checked = false;
    numbers = entry?.numbers || [];
    numbersText.textContent = 'These numbers are right: ' + numbers.join('; ');
    numbersRow.hidden = !numbers.length;
    meta.textContent = entry
      ? [KINDS[entry.kind], entry.state === 'published' ? (entry.has_changes ? 'published, with changes waiting' : 'published') : entry.state,
        'version ' + entry.version, 'updated ' + when(entry.updated_at) + (entry.updated_by ? ' by ' + entry.updated_by : '')].join(' · ')
      : 'A new entry is saved as a draft.';
    if (entry?.published) {
      live.replaceChildren(el('summary', { text: 'Live version (published ' + when(entry.published_at) + ')' }),
        el('p', { class: 'kb-live-text', text: entry.published.answer || '' }));
      live.hidden = false;
    } else {
      live.hidden = true;
    }
    if (archive) archive.hidden = !entry || entry.state === 'archived';
    historyButton.hidden = !entry;
  };

  const collect = () => ({
    version: entry ? entry.version : 0, kind: kind.value, topic: topic.value, title: title.value, question: question.value, answer: answer.value,
    short: short.value, legal_anchor: legal.value, service_id: service.value, channel: kind.value === 'template' ? channel.value : null,
    subject: subject.value, bot_mode: botMode.value, match: match.value, sort: entry?.sort ?? (wf.entries.length + 1) * 10, also_on: entry?.also_on || [],
    surfaces: [...surfaces.querySelectorAll('input:checked')].map((box) => box.value),
  });

  const busy = (on) => { for (const button of [save, publish, archive, historyButton]) if (button) button.disabled = on; };

  const saveDraft = async () => {
    const key = entry ? entry.id : id.value.trim();
    if (!entry && !/^[a-z0-9-]{2,60}$/.test(key)) throw new Error('Use 2 to 60 lowercase letters, digits or dashes for the id.');
    const result = await api(entryPath(key), { method: 'PUT', data: collect() });
    entry = result.entry;
    dirty = false;
    keep(entry);
    document.getElementById('d-sheet-title').textContent = entry.title;
    showFields();
    showEntry();
  };

  // Buttons are disabled while a request runs, which drops keyboard focus; it comes back to the same button, or to the
  // status line when that button was redrawn (Roll back) or hidden (Archive), so Escape and Tab keep working in the sheet.
  const act = async (work) => {
    const from = document.activeElement;
    busy(true);
    say(feedback, '');
    try { await work(); } catch (error) { say(feedback, error.message, true); } finally {
      busy(false);
      const sheet = form.closest('.d-sheet');
      if (sheet && !sheet.contains(document.activeElement)) (from?.isConnected && sheet.contains(from) && from.offsetParent !== null ? from : feedback.hidden ? save : feedback).focus();
      feedback.scrollIntoView({ block: 'nearest' }); // it stands under the buttons, below the edge of the sheet (QA 23 Dec 2026)
    }
  };

  form.addEventListener('input', (event) => {
    if (event.target === tick || event.target === numbersTick) return;
    dirty = true;
    numbersTick.checked = false;
  });
  kind.addEventListener('change', showFields);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    act(async () => { await saveDraft(); say(feedback, 'Draft saved.'); });
  });
  publish?.addEventListener('click', () => act(async () => {
    if (!entry || dirty) await saveDraft();
    const { ok, body } = await send(entryPath(entry.id, 'publish'), { version: entry.version, checkedTerms: tick.checked,
      checkedNumbers: numbersTick.checked ? numbers : [] });
    if (!ok) {
      showEntry(body.problems);
      say(feedback, refused(body), true);
      return;
    }
    entry = body.entry;
    tick.checked = false;
    keep(entry);
    showEntry();
    if (!history.hidden) await showHistory();
    // These pages repeat the entry in their own words, so an owner changes them separately.
    say(feedback, 'Published.' + (entry.also_on?.length ? ' The same facts are also in ' + entry.also_on.join(', ') + '. Check those too.' : ''));
    loadLibrary();
  }));
  archive?.addEventListener('click', () => act(async () => {
    if (!window.confirm('Archive "' + entry.title + '"? It stops being used until an owner publishes it again.')) return;
    const result = await api(entryPath(entry.id, 'archive'), { method: 'POST', data: { version: entry.version } });
    entry = result.entry;
    keep(entry);
    showEntry();
    if (!history.hidden) await showHistory();
    say(feedback, 'Archived.');
    loadLibrary();
  }));

  const rollBack = (to) => act(() => rollBackTo(to));
  const rollBackTo = async (to, confirmed = []) => {
    const discardDraft = Boolean(entry.has_changes);
    if (!confirmed.length && (dirty || discardDraft) && !window.confirm(discardDraft
      ? 'This entry has saved changes that are not published. Roll back and discard them?'
      : 'Roll back and lose the changes you have not saved?')) return;
    const { ok, body } = await send(entryPath(entry.id, 'rollback'), { version: entry.version, to, checkedTerms: tick.checked, discardDraft,
      checkedNumbers: confirmed });
    if (!ok) {
      // The older version's numbers are in none of the fields on screen, so the owner confirms them here and it runs again.
      const asked = body.problems.length === 1 && /^Tick: these numbers are right \((.+)\)$/.exec(body.problems[0]);
      if (asked && !confirmed.length && window.confirm('That version has these numbers: ' + asked[1] + '. Are they still right?')) return rollBackTo(to, asked[1].split('; '));
      showEntry(body.problems);
      say(feedback, refused(body), true);
      return;
    }
    entry = body.entry;
    dirty = false;
    sheetValues(entry);
    keep(entry);
    showEntry();
    await showHistory();
    say(feedback, 'Rolled back to version ' + to + '.');
    loadLibrary();
  };

  const showHistory = async () => {
    const { versions } = await api(entryPath(entry.id, 'history'));
    const names = { publish: 'Published', archive: 'Archived', rollback: 'Rolled back' };
    history.replaceChildren(...(versions.length ? versions.map((row, index) => el('li', {},
      el('span', { text: names[row.action] + ' · version ' + row.version + ' · ' + when(row.at) + ' by ' + row.actor + (row.note ? ' · ' + row.note : '') }),
      owner && index > 0 && row.action !== 'archive'
        ? el('button', { type: 'button', class: 'button secondary compact', text: 'Roll back to this', onclick: () => rollBack(row.version) }) : null))
      : [el('li', { class: 'empty', text: 'Not published yet.' })]));
    history.hidden = false;
  };
  historyButton.addEventListener('click', () => act(showHistory).then(() => history.scrollIntoView({ block: 'nearest' })));

  // After a roll back the form shows the restored text.
  const sheetValues = (item) => {
    kind.value = item.kind; topic.value = item.topic; title.value = item.title || ''; question.value = item.question || '';
    answer.value = item.answer || ''; short.value = item.short || ''; legal.value = item.legal_anchor || ''; service.value = item.service_id || '';
    channel.value = item.channel || 'email'; subject.value = item.subject || ''; botMode.value = item.bot_mode || 'answer'; match.value = item.match || '';
    const on = new Set(item.surfaces || []);
    for (const box of surfaces.querySelectorAll('input')) box.checked = on.has(box.value);
    showFields();
  };

  // The list is redrawn after each change, so closing the sheet returns focus to this entry's new row.
  const closed = () => setTimeout(() => {
    const now = document.activeElement;
    if (now && now !== document.body && now.isConnected && !form.closest('.d-sheet')?.contains(now)) return; // focus already went somewhere
    const row = entry && [...byId('kb-rows').children].find((item) => item.dataset.id === entry.id);
    (row || byId('kb-new')).focus();
  });
  openSheet({ kicker: entry ? KINDS[entry.kind] : 'Knowledge library', title: entry ? entry.title : 'New entry', body: [meta, problemList, live, form, history], closed,
    leave: () => !dirty || window.confirm('Close without saving? What you typed is lost.') });
  showFields();
  showEntry();
  (entry ? title : id).focus();
}

function startLibrary() {
  for (const input of ['kb-kind', 'kb-state']) byId(input).addEventListener('change', paintLibrary);
  byId('kb-search').addEventListener('input', paintLibrary);
  byId('kb-filters').addEventListener('submit', (event) => event.preventDefault());
  // The buttons under the list have a message line of their own: the one above the list may be out of sight.
  const near = byId('kb-more-feedback');
  const refresh = byId('kb-refresh');
  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    say(byId('kb-feedback'), '');
    const read = await loadLibrary(near);
    if (read) say(near, 'Library refreshed.');
    refresh.disabled = false;
    refocus(refresh, near, !read);
  });
  byId('kb-new').addEventListener('click', () => editor(null));
  const seed = byId('kb-seed');
  seed.addEventListener('click', async () => {
    seed.disabled = true;
    try {
      const { added } = await api('/api/staff/knowledge/seed', { method: 'POST', data: {} });
      say(byId('kb-feedback'), added ? 'Added ' + added + ' entries as drafts. Check each one, then publish it.' : 'The starter library was already loaded.');
      await loadLibrary();
    } catch (error) {
      say(byId('kb-feedback'), error.message, true);
    } finally {
      seed.disabled = false;
    }
  });
  const copy = byId('kb-import');
  copy.addEventListener('click', async () => {
    copy.disabled = true;
    try {
      const { added, kept, problems } = await api('/api/staff/knowledge/import-templates', { method: 'POST', data: {} });
      const differs = kept.filter((item) => item.differs).map((item) => item.title);
      const text = [added ? 'Copied ' + added + (added === 1 ? ' template as a draft.' : ' templates as drafts.') : 'No new templates to copy.',
        differs.length ? 'Already in the library with different text, left as they are: ' + differs.join(', ') + '.' : '',
        problems.length ? 'To fix before publishing: ' + problems.map((item) => item.title + ' (' + item.problems.join('; ') + ')').join(', ') + '.' : ''];
      if (await loadLibrary(near)) say(near, text.filter(Boolean).join(' '));
    } catch (error) {
      say(near, error.message, true);
    } finally {
      copy.disabled = false;
      refocus(copy, near, near.hasAttribute('data-error'));
    }
  });
  const ack = byId('kb-facts-ack');
  ack.addEventListener('click', async () => {
    ack.disabled = true;
    try {
      await api('/api/staff/knowledge/facts-ack', { method: 'POST', data: { hash: wf.facts.hash } });
      await loadLibrary();
      say(byId('kb-feedback'), 'Marked as reviewed.');
      byId('kb-feedback').focus();
    } catch (error) {
      say(byId('kb-feedback'), error.message, true);
    } finally {
      ack.disabled = false;
    }
  });
  whenViewOpens(byId('workflow-library'), () => loadLibrary());
}

whenStaffReady((session) => {
  wf.me = session;
  if (!session.can.has('workflow')) return;
  const view = byId('workflow');
  const refresh = byId('refresh-workflow');
  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    if (wf.listError) await loadCustomers();
    const read = await loadSteps();
    refocus(refresh, byId('workflow-feedback'), !read);
  });
  try { wf.customer = sessionStorage.getItem(CUSTOMER_KEY) || ''; } catch { wf.customer = ''; }
  byId('wf-customer').addEventListener('change', (event) => chooseCustomer(event.target.value));
  whenViewOpens(view, () => {
    loadSteps();
    loadCustomers();
    // Opening the tab again refreshes the lights when they are more than a minute old.
    new MutationObserver(() => {
      if (view.classList.contains('is-active') && wf.loadedAt && Date.now() - wf.loadedAt > 60000) loadSteps();
    }).observe(view, { attributes: true, attributeFilter: ['class'] });
  });
  if (session.can.has('knowledge')) startLibrary();
});
