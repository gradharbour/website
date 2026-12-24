// Operations > Workflow > Canvas: built-in automations (docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, 5.2-5.6).
// Each rule is a card on free ground with a line from its step, an icon for what it does, and its last run as a word and a
// colour. Owners drag from a step's right port (or use "Add automation" in its sheet) to make one, and edit, turn on and delete rules;
// admins see rules read-only and may run tests. Settings > Automation keys makes keys for outside tools (owners only).
// Starter automations (owners) switch on ready-made rules in one press. A customer email draft only makes a draft from a
// published library email template in Operations > Messages > Emails to approve; a team member sends it.
// Presentation only: the server checks every permission (server/automations.mjs, server/automation-api.mjs).
import { api, byId, refocus } from '/portal-shared.js';
import { openSheet, closeSheet } from '/dash-detail.js';
import { FILTER_VALUES } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { whenStaffReady, whenViewOpens, el, chip, say, showAnswer, when } from '/staff-crm-kit.js';
import { canvasSetExtras, canvasPorts, canvasOnSheet } from '/staff-canvas.js';

// What an automation does: in one or two words, in full, and its icon on the map.
const ACTIONS = { task: ['Task', 'Create task', 'task'], email: ['Email team', 'Email the team', 'mail'], webhook: ['Webhook', 'Call a webhook', 'webhook'],
  'customer-email': ['Customer email', 'Customer email draft', 'mail'] };
const ALL_STEPS = 'all-steps';
const LAST = { ok: ['OK', 'good'], failed: ['Failed', 'bad'], queued: ['Waiting', 'warn'] };
const WEEK = 7 * 86400000;
const au = { me: null, owner: false, rules: [], events: {}, team: [], steps: {}, templates: [], customerEvents: [], starters: [], filterValues: {}, neverRed: [], loading: null, unread: false };

const select = (name, choices, value) => {
  const input = el('select', { name }, choices.map(([key, label]) => el('option', { value: key, text: label })));
  input.value = choices.some(([key]) => key === value) ? value : choices[0]?.[0] ?? '';
  return input;
};
const stepName = (id) => (id === ALL_STEPS ? 'Any step' : au.steps[id]?.name || id);
// What an event and a filter field are called for a person.
const eventName = (type, step) => (type === 'step.stuck' ? (step === ALL_STEPS ? 'Any step turns Stuck' : 'Step turns Stuck') : au.events[type]?.label || type);
const fieldName = (name) => name[0].toUpperCase() + name.slice(1).replaceAll('_', ' ');
// The events of a step a customer email draft may follow (each is about one customer).
const customerEventsOf = (step) => Object.entries(au.events).filter(([type, spec]) => spec.step === step && au.customerEvents.includes(type));
const ruleById = (id) => au.rules.find((rule) => rule.id === id);
const lastWord = (rule) => LAST[rule.lastRun?.status] || ['Never run', 'muted'];

// Where the keyboard goes on after a sheet: the card it was about, or the step that card hung on. The map draws its cards again after a
// change, so the card is looked up by its id (QA 23 Dec 2026).
const cardOf = (id) => document.querySelector(`.wf-node[data-id="${CSS.escape(id || '')}"]`);
const toCard = (...ids) => (ids.map(cardOf).find(Boolean) || byId('wf-arrange')).focus({ preventScroll: true });

// ---------- Canvas nodes ----------
function paint() {
  const nodes = au.rules.map((rule) => {
    const [word, tone] = rule.enabled ? lastWord(rule) : ['Off', 'off'];
    const [action, does, icon] = ACTIONS[rule.action];
    return { id: 'rule:' + rule.id, label: rule.name, action, icon, tone, word, detail: rule.test ? 'Test' : '', anchor: rule.step,
      facts: [['When', eventName(rule.event, rule.step)], ['Does', does], ['Last run', rule.lastRun ? lastWord(rule)[0] + ', ' + when(rule.lastRun.at) : 'Never'], ['Test mode', rule.test ? 'On' : 'Off']] };
  });
  const edges = au.rules.map((rule) => ({ from: rule.step, to: 'rule:' + rule.id,
    active: Boolean(rule.enabled && rule.lastRun && Date.now() - Date.parse(rule.lastRun.at) < WEEK) }));
  canvasSetExtras(nodes, edges);
  const testing = au.rules.filter((rule) => rule.test).length;
  const badge = byId('wf-test-badge');
  badge.hidden = !testing;
  badge.textContent = 'Test mode · ' + testing;
  badge.setAttribute('data-tip', testing + (testing === 1 ? ' automation is' : ' automations are') + ' in test mode: tasks and emails go to the owner, webhooks are marked test.');
}

// True when the automations were read. A failure is said under the map until a later read works.
async function load() {
  au.loading ??= api('/api/staff/automations').then((data) => {
    au.rules = data.rules || [];
    au.events = data.events || {};
    au.team = data.team || [];
    au.templates = data.templates || [];
    au.customerEvents = data.customerEvents || [];
    au.starters = data.starters || [];
    au.filterValues = data.filterValues || {};
    au.neverRed = data.neverRed || [];
    paint();
    if (au.unread) say(byId('wf-canvas-note'), '');
    au.unread = false;
    return true;
  }).catch((error) => {
    au.unread = true;
    say(byId('wf-canvas-note'), 'Automations: ' + error.message, true);
    return false;
  }).finally(() => { au.loading = null; });
  return au.loading;
}

// ---------- New rule menu ----------
function menu(step) {
  if (!au.owner) return;
  const closed = () => toCard(step);
  // Interviews and offers has no event yet: nothing to start an automation from (QA 23 Dec 2026, F7).
  if (!eventChoices(step).length) {
    openSheet({ kicker: 'New automation', title: 'After ' + stepName(step), body: [el('p', { text: 'No events at this step yet.' })], closed });
    return;
  }
  openSheet({ kicker: 'New automation', title: 'After ' + stepName(step), body: [
    el('p', { text: 'Choose what it does. Next you set when it runs.' }),
    el('div', { class: 'wf-menu' }, Object.entries(ACTIONS).filter(([action]) => action !== 'customer-email' || customerEventsOf(step).length).map(([action, [, label]]) =>
      el('button', { type: 'button', class: 'button secondary', text: label, onclick: () => ruleSheet(null, { step, action }) }))),
  ], closed });
  document.querySelector('.wf-menu button')?.focus();
}

// ---------- Rule sheet ----------
// kept: the event of a rule that is already saved. It stays in the list although a new rule could not choose it.
function eventChoices(step, action, kept) {
  if (step === ALL_STEPS) return [['step.stuck', eventName('step.stuck', step)]];
  if (action === 'customer-email') return customerEventsOf(step).map(([type, spec]) => [type, spec.label]);
  const own = Object.entries(au.events).filter(([, spec]) => spec.step === step).map(([type, spec]) => [type, spec.label]);
  return au.neverRed.includes(step) && kept !== 'step.stuck' ? own : [...own, ['step.stuck', eventName('step.stuck', step)]];
}

function actionFields(action, config, readOnly) {
  if (action === 'task') {
    const people = au.team.map((email) => [email, email]);
    if (config.assignee && !au.team.includes(config.assignee)) people.push([config.assignee, config.assignee + ' (no access now)']);
    return [
      el('label', {}, 'Task title', el('input', { name: 'title', type: 'text', maxlength: '160', required: true, value: config.title || '' }),
        el('small', { class: 'crm-meta', text: 'You can add {event}, {step} or {id}.' })),
      el('div', { class: 'fields-2' }, el('label', {}, 'Assign to', select('assignee', people, config.assignee || au.me)),
        el('label', {}, 'Due in days', el('input', { name: 'dueDays', type: 'number', min: '0', max: '30', step: '1', value: String(config.dueDays ?? 1) }))),
    ];
  }
  if (action === 'email') {
    const picked = new Set(config.to || []);
    return [
      el('fieldset', { class: 'crm-fieldset' }, el('legend', { text: 'Send to (1 to 5 team members)' }),
        au.team.map((email) => el('label', { class: 'wf-check' }, el('input', { type: 'checkbox', name: 'to', value: email, checked: picked.has(email), disabled: readOnly }), email))),
      el('label', {}, 'Subject', el('input', { name: 'subject', type: 'text', maxlength: '120', required: true, value: config.subject || '' })),
      el('label', {}, 'Text', Object.assign(el('textarea', { name: 'text', rows: '4', maxlength: '1000', required: true }), { value: config.text || '' }),
        el('small', { class: 'crm-meta', text: 'You can add {event}, {step} or {id}. A link to this map is added.' })),
    ];
  }
  if (action === 'customer-email') {
    const templates = au.templates.map((item) => [item.id, item.title]);
    if (config.template && !templates.some(([id]) => id === config.template)) templates.push([config.template, config.template + ' (not published now)']);
    return [
      el('p', { class: 'crm-meta', text: 'This makes a draft for the customer in Operations > Messages > Emails to approve. Nothing is sent until a team member reads it and presses Send.' }),
      templates.length
        ? el('label', {}, 'Email template', select('template', templates, config.template),
          el('small', { class: 'crm-meta', text: 'Published email templates from the knowledge library. Placeholders such as {first_name} are filled for the customer.' }))
        : el('p', { class: 'portal-feedback', 'data-error': true, text: 'Publish an email template in the knowledge library first.' }),
    ];
  }
  return [el('label', {}, 'Webhook address', el('input', { name: 'url', type: 'url', maxlength: '500', required: true, autocomplete: 'off', value: config.url || '' }),
    el('small', { class: 'crm-meta', text: 'https on a public host. Each call is signed (x-gradharbour-signature); see docs/OPERATIONS.md.' }))];
}

function runRow(run) {
  const [word, tone] = LAST[run.status] || ['Waiting', 'warn'];
  return el('li', { class: 'wf-run' }, chip(word, tone), ' ', el('span', { text: when(run.doneAt || run.createdAt) }),
    run.test ? el('span', { class: 'crm-meta', text: ' · test' }) : null,
    el('span', { class: 'crm-meta', text: ' · ' + eventName(run.event.type) + (run.attempts > 1 ? ' · ' + run.attempts + ' tries' : '') }),
    run.note ? el('p', { class: 'crm-meta', text: run.note }) : null);
}

async function loadRuns(id, list) {
  try {
    const { runs } = await api('/api/staff/automations/' + encodeURIComponent(id) + '/runs');
    if (!list.isConnected) return;
    list.replaceChildren(...(runs.length ? runs.map(runRow) : [el('li', { class: 'crm-meta', text: 'No runs yet. Run a test to see what it does.' })]));
  } catch (error) {
    if (list.isConnected) list.replaceChildren(el('li', { class: 'portal-feedback', 'data-error': true, text: error.message }));
  }
}

function readForm(form, action) {
  const field = (name) => form.elements[name]?.value?.trim() ?? '';
  const ticked = (name) => Boolean(form.elements[name]?.checked);
  const config = action === 'task' ? { title: field('title'), assignee: field('assignee'), dueDays: Number(field('dueDays')) }
    : action === 'email' ? { to: [...form.querySelectorAll('input[name="to"]:checked')].map((box) => box.value), subject: field('subject'), text: field('text') }
      : action === 'customer-email' ? { template: field('template') } : { url: field('url') };
  const filterField = field('filterField');
  return { name: field('name'), step: form.dataset.step, event: field('event'), filterField: filterField || null,
    filterValue: filterField ? field('filterValue') : null, action, config, enabled: ticked('enabled'), test: ticked('test') };
}

function ruleSheet(rule, fresh = {}) {
  const readOnly = !au.owner;
  const step = rule?.step || fresh.step;
  const action = rule?.action || fresh.action;
  const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const choices = eventChoices(step, action, rule?.event);
  const event = select('event', choices, rule?.event || choices[0]?.[0]);
  const filterField = el('select', { name: 'filterField' });
  // The value: a list where the server knows every value a field can have, or staff-lists.js does. A saved value that is not in the
  // server's list stays visible, marked, so the owner sees why the rule never runs. The reasons of a WhatsApp chat can also be typed, because
  // some of them name an answer of the knowledge library.
  const valueBox = el('div'); // there once a field is chosen
  const filterRow = el('div', { class: 'wf-filter' }, el('label', {}, 'Only when', filterField), valueBox);
  const drawValue = () => {
    const known = au.filterValues[event.value]?.[filterField.value];
    const values = known ? known.map((item) => [item.value, item.label]) : [...(FILTER_VALUES[event.value]?.[filterField.value] || [])];
    const saved = rule?.event === event.value && rule.filterField === filterField.value ? rule.filterValue || '' : '';
    if (values.length && saved && !values.some(([value]) => value === saved)) values.push([saved, known ? saved + ' (never happens: choose another)' : saved]);
    const more = { maxlength: '80', disabled: readOnly };
    valueBox.replaceChildren(!filterField.value ? '' : event.value === 'whatsapp.handoff'
      ? pick('is', 'filterValue', { value: saved, choices: values.map(([value, label]) => ({ value, label })), own: true, ...more })
      : el('label', {}, 'is', values.length ? Object.assign(select('filterValue', values, saved), { disabled: readOnly })
        : el('input', { name: 'filterValue', type: 'text', autocomplete: 'off', value: saved, ...more })));
  };
  const drawFilter = () => {
    const fields = au.events[event.value]?.fields || [];
    filterField.replaceChildren(el('option', { value: '', text: 'Always (no filter)' }), ...fields.map((name) => el('option', { value: name, text: fieldName(name) })));
    filterField.value = fields.includes(rule?.filterField) ? rule.filterField : '';
    filterRow.hidden = !fields.length;
    drawValue();
  };
  event.addEventListener('change', drawFilter);
  filterField.addEventListener('change', drawValue);
  drawFilter();
  const test = el('input', { type: 'checkbox', name: 'test', checked: rule ? rule.test : true, disabled: !rule });
  const on = el('input', { type: 'checkbox', name: 'enabled', checked: rule ? rule.enabled : false });
  const fields = el('fieldset', { class: 'wf-rule-fields', disabled: readOnly },
    el('label', {}, 'Name', el('input', { name: 'name', type: 'text', maxlength: '80', required: true, value: rule?.name || '' })),
    el('label', {}, 'When', event),
    filterRow,
    ...actionFields(action, rule?.config || {}, readOnly),
    // Read-only: the state in words (a disabled checkbox's tick is hard to see, above all in dark mode).
    readOnly ? el('p', { class: 'portal-actions' }, chip(rule.test ? 'Test mode on' : 'Test mode off', rule.test ? 'warn' : 'muted'),
      chip(rule.enabled ? 'On' : 'Off', rule.enabled ? 'good' : 'muted')) : null,
    readOnly ? null : el('label', { class: 'wf-check' }, test, rule ? 'Test mode: tasks, emails and drafts go to the owner, webhooks are marked test' : 'Test mode (a new automation always starts in test mode)'),
    readOnly ? null : el('label', { class: 'wf-check' }, on, 'On: run it for new events'));
  const form = el('form', { class: 'portal-form wf-rule-form', novalidate: true, 'data-step': step }, fields);
  const buttons = [];
  if (!readOnly) buttons.push(el('button', { type: 'submit', class: 'button primary', text: rule ? 'Save changes' : 'Create automation' }));
  // A test runs what is saved, so what was typed since is saved first (QA 23 Dec 2026: "Test OK" was said about the old words).
  const typed = () => JSON.stringify(readForm(form, action));
  const asSaved = typed();
  if (rule) buttons.push(el('button', { type: 'button', class: 'button secondary', text: 'Run test', onclick: (e) => {
    if (typed() === asSaved) return runTest(rule, e.currentTarget, feedback, runs);
    say(feedback, 'Save your changes first. A test runs what is saved.', true);
    showAnswer(e.currentTarget, feedback, true);
  } }));
  if (rule && !readOnly) buttons.push(el('button', { type: 'button', class: 'button secondary wf-danger', text: 'Delete', onclick: (e) => remove(rule, e.currentTarget, feedback) }));
  form.append(el('div', { class: 'portal-actions' }, buttons), feedback);
  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    if (readOnly) return;
    const save = form.querySelector('button[type="submit"]');
    save.disabled = true;
    say(feedback, '');
    try {
      const data = readForm(form, action);
      const { rule: saved } = rule
        ? await api('/api/staff/automations/' + encodeURIComponent(rule.id), { method: 'PUT', data: { ...data, version: rule.version } })
        : await api('/api/staff/automations', { method: 'POST', data });
      await load();
      ruleSheet(ruleById(saved.id) || saved);
      // The sheet is a new one and the pressed button is gone: the message has the keyboard, which also brings it into view.
      const news = document.querySelector('.wf-rule-form .portal-feedback');
      say(news, rule ? 'Saved.' : 'Automation created in test mode. Run a test to see what it does.');
      news.focus();
    } catch (error) {
      save.disabled = false;
      say(feedback, error.message, true);
      feedback.focus();
    }
  });
  const runs = el('ul', { class: 'wf-runs', 'aria-label': 'Last 20 runs' });
  const status = () => (rule ? (rule.enabled ? lastWord(rule) : ['Off', 'muted']) : ['New', 'info']);
  const badge = chip(...status());
  badge.classList.add('wf-rule-status');
  const body = [el('p', {}, badge,
    readOnly ? el('span', { class: 'crm-meta', text: ' · only an owner can change automations' }) : null), form];
  if (rule) {
    body.push(el('h3', { class: 'wf-runs-head', text: 'Last 20 runs' }), runs);
    loadRuns(rule.id, runs);
  }
  openSheet({ kicker: 'Automation · ' + stepName(step) + ' · ' + ACTIONS[action][1], title: rule?.name || 'New automation', body,
    closed: () => toCard(rule && 'rule:' + rule.id, step),
    leave: () => readOnly || typed() === asSaved || window.confirm('Close without saving? What you typed is lost.') });
  if (!readOnly && !rule) form.elements.name.focus();
}

async function runTest(rule, button, feedback, runs) {
  let failed = true;
  button.disabled = true;
  say(feedback, 'Running a test…');
  try {
    const { run } = await api('/api/staff/automations/' + encodeURIComponent(rule.id) + '/test', { method: 'POST', data: {} });
    failed = run.status !== 'ok';
    say(feedback, (run.status === 'ok' ? 'Test OK: ' : 'Test failed: ') + (run.note || ''), run.status !== 'ok');
    await Promise.all([loadRuns(rule.id, runs), load()]);
    // The status chip at the top of the sheet follows the latest run.
    const fresh = ruleById(rule.id);
    const badge = document.querySelector('.d-sheet .wf-rule-status');
    if (fresh && badge?.isConnected) {
      const [word, tone] = fresh.enabled ? lastWord(fresh) : ['Off', 'muted'];
      badge.textContent = word;
      badge.dataset.tone = tone;
    }
  } catch (error) {
    say(feedback, error.message, true);
  } finally {
    button.disabled = false;
    showAnswer(button, feedback, failed);
  }
}

async function remove(rule, button, feedback) {
  if (!window.confirm('Delete the automation "' + rule.name + '"? Runs still waiting are cancelled. This cannot be undone.')) return;
  button.disabled = true;
  try {
    await api('/api/staff/automations/' + encodeURIComponent(rule.id), { method: 'DELETE' });
    closeSheet();
    await load();
    say(byId('wf-canvas-note'), 'Automation deleted.');
    toCard(rule.step);
  } catch (error) {
    button.disabled = false;
    say(feedback, error.message, true);
    refocus(button, feedback, true);
  }
}

// ---------- Starter automations (owners) ----------
function startersSheet() {
  const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const list = el('ul', { class: 'portal-list' });
  const draw = () => list.replaceChildren(...au.starters.map((starter) => el('li', { class: 'wf-starter' },
    el('strong', { text: starter.name }),
    starter.added ? chip('Added', 'good')
      : el('button', { type: 'button', class: 'button secondary', text: 'Switch on', onclick: async (e) => {
        const control = e.currentTarget;
        control.disabled = true;
        try {
          await api('/api/staff/automations/starters', { method: 'POST', data: { key: starter.key } });
          await load();
          draw();
          say(feedback, 'Switched on in test mode: "' + starter.name + '". Open its card on the map to run a test.');
        } catch (error) {
          control.disabled = false;
          say(feedback, error.message, true);
        }
        refocus(control, feedback, true); // the button that was pressed is gone or off: the message has the keyboard
      } }))));
  draw();
  openSheet({ kicker: 'Automations', title: 'Starter automations', body: [
    el('p', { text: 'Ready-made, for the owner. Each one starts in test mode; open its card on the map to change or delete it.' }),
    list, feedback] });
}

// ---------- Settings > Automation keys (owners) ----------
// A row of the Settings list (staff.html): how many keys work, the keys, and under "Make a new key" the form.
const keys = { list: byId('automation-key-list'), form: byId('automation-key-form'), feedback: byId('automation-key-feedback'),
  reveal: byId('automation-key'), value: byId('automation-key-value'), line: byId('automation-key-summary') };
const PERMISSION_WORDS = { 'steps:read': 'reads step counts', 'tasks:write': 'adds staff tasks' };

async function loadKeys() {
  try {
    const data = await api('/api/staff/automation-keys');
    const working = data.keys.filter((key) => !key.revokedAt);
    keys.line.textContent = working.length ? (working.length === 1 ? '1 key works: ' : working.length + ' keys work: ') + working.map((key) => key.name).join(', ') + '.' : 'No key works now.';
    keys.list.replaceChildren(...(data.keys.length ? [...working, ...data.keys.filter((key) => key.revokedAt)].map((key) => {
      const row = el('li', { class: 's-member' }, el('h3', { text: key.name + (key.revokedAt ? ' · revoked' : '') }),
        el('p', { text: key.permissions.map((permission) => PERMISSION_WORDS[permission] || permission).join(' and ') + ' · '
          + (key.revokedAt ? 'revoked ' + when(key.revokedAt) : 'last used ' + (key.lastSeenAt ? when(key.lastSeenAt) : 'never')) }));
      if (!key.revokedAt) {
        row.append(el('div', { class: 'portal-actions' }, el('button', { type: 'button', class: 'button secondary', text: 'Revoke key', onclick: async (e) => {
          const control = e.currentTarget;
          if (!window.confirm('Revoke the key "' + key.name + '"? It stops working at once.')) return;
          control.disabled = true;
          try {
            await api('/api/staff/automation-keys/' + encodeURIComponent(key.id), { method: 'DELETE' });
            say(keys.feedback, 'Key revoked: ' + key.name + '.');
            await loadKeys();
            keys.feedback.focus();
          } catch (error) { control.disabled = false; say(keys.feedback, error.message, true); refocus(control, keys.feedback, true); }
        } })));
      }
      return row;
    }) : [el('li', { class: 'crm-meta', text: 'No keys yet.' })]));
  } catch (error) {
    keys.line.textContent = 'Not loaded.';
    say(keys.feedback, error.message, true);
  }
}

function startKeys() {
  keys.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = keys.form.querySelector('button[type="submit"]');
    const name = keys.form.elements.name.value.trim();
    const permissions = [...keys.form.querySelectorAll('input[name="perm"]:checked')].map((box) => box.value);
    let failed = false;
    submit.disabled = true;
    say(keys.feedback, '');
    try {
      const made = await api('/api/staff/automation-keys', { method: 'POST', data: { name, permissions } });
      keys.form.reset();
      byId('automation-key-name').textContent = made.name;
      keys.value.value = made.key;
      keys.reveal.hidden = false;
      keys.value.focus();
      keys.value.select();
      await loadKeys();
    } catch (error) {
      failed = true;
      say(keys.feedback, error.message, true);
    } finally {
      submit.disabled = false;
      refocus(submit, keys.feedback, failed);
    }
  });
  byId('automation-key-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(keys.value.value);
      say(keys.feedback, 'Key copied. Paste it into the outside tool as a Bearer token.');
    } catch {
      keys.value.select();
      say(keys.feedback, 'Select the key and copy it.', true);
    }
    keys.feedback.scrollIntoView({ block: 'nearest' });
  });
  byId('automation-key-done').addEventListener('click', () => {
    keys.value.value = '';
    keys.reveal.hidden = true;
    keys.form.closest('details').querySelector('summary').focus();
  });
  whenViewOpens(byId('automation-keys'), loadKeys);
  byId('refresh-settings')?.addEventListener('click', loadKeys);
}

// ---------- Start ----------
document.addEventListener('gh:workflow-steps', (event) => {
  au.steps = Object.fromEntries((event.detail?.steps || []).map((step) => [step.id, step]));
});
document.addEventListener('gh:canvas-port', (event) => menu(event.detail?.step));
document.addEventListener('gh:canvas-open', (event) => {
  const rule = ruleById(String(event.detail?.id || '').slice(5));
  if (rule) ruleSheet(rule);
});

whenStaffReady((session) => {
  au.me = session.email;
  au.owner = session.can.has('automations');
  if (au.owner) startKeys();
  if (!session.can.has('workflow')) return;
  canvasPorts(au.owner);
  canvasOnSheet((step) => (au.owner && !step.team ? el('button', { type: 'button', class: 'button secondary', text: 'Add automation', onclick: () => menu(step.id) }) : null));
  byId('refresh-workflow').addEventListener('click', load);
  const starters = byId('wf-starters');
  starters.hidden = !au.owner;
  starters.addEventListener('click', async () => {
    // Without the list there is nothing to switch on: the note under the map says why (QA 23 Dec 2026).
    if (await load() || au.starters.length) startersSheet(); else refocus(starters, byId('wf-canvas-note'), true);
  });
  whenViewOpens(byId('workflow'), load);
});
