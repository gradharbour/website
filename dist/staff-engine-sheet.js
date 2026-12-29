// Operations > Control: every setting of the tool that finds roles and writes CVs. The list of settings comes with the answer of the server
// (server/engine-settings.mjs) and nothing here repeats it: a new setting shows by itself, in its group.
//   openSettings   the sheet of one customer: their own values, or the ones for everybody
//   defaultsView   the values for everybody and for the team, in Control > Defaults
// What is stored is a code, what is shown is its label. A value is saved as soon as it is chosen, with the version this page last saw.
import { api } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { customerChanged, dublinDay, openCustomer } from '/staff-crm-kit.js';
import { writeAgain } from '/staff-cv-again.js';
import { settingBox, stored, typed, valueText } from '/staff-setting-box.js';
import { keepFocus, shortWhen } from '/staff-desk.js';
import { act, chip, el, longDay, note, person, plural } from '/staff-customer-kit.js';

export { settingBox, valueText };

// Where a customer stands: running, paused, ready or blocked. From the server's own state (autopilotStatesFor in applydesk-autopilot.mjs),
// and blocked too when nobody can start them because their permission to work has ended.
export const place = (row) => (row.running && !['service-off', 'service-ended'].includes(row.state) ? 'running' : ['paused', 'ready'].includes(row.state) && !row.visaEnded ? row.state : 'blocked');
export const stateChip = (row) => (row.deleting ? chip('Being deleted', 'bad') : chip(...{ running: ['Running', 'good'], paused: [row.pausedUntil ? 'Paused until ' + longDay(row.pausedUntil) : 'Paused', 'warn'], ready: ['Ready', 'info'], blocked: ['Blocked', 'bad'] }[place(row)]));
// Why the tool does nothing for a customer, and where that is repaired: the tab of their window and the part of it.
export function problemOf(row) {
  if (row.deleting) return ['Being deleted', 'account'];
  if (row.state === 'missing-cv') return ['CV missing', 'details', 'CV'];
  if (row.state === 'no-facts') return ['Details missing', 'details'];
  if (row.state === 'service-off') return ['Applications are off in Details', 'details'];
  if (row.state === 'service-ended') return ['Service ended' + (row.endedOn ? ' ' + shortWhen(row.endedOn) : ''), 'services'];
  if (row.visaEnded) return ['Permission to work ended', 'details', 'Right to work'];
  if (row.facts === 'check') return ['Facts to check', 'details', 'Facts for the CV'];
  return null;
}

// The box for the day of a pause: from tomorrow on in Dublin, up to a year. pick(day) is called when the button is pressed, so typing a date
// changes nothing yet.
export function dayBox(button, pick) {
  const ahead = (days) => dublinDay(new Date(Date.parse(dublinDay() + 'T12:00:00Z') + days * 86400000));
  const day = el('input', { type: 'date', name: 'pausedUntil', required: true, min: ahead(1), max: ahead(364), 'data-id': 'until:day' });
  return el('form', { class: 'es-until', onsubmit: (event) => { event.preventDefault(); if (day.reportValidity()) pick(day.value); } },
    el('label', { class: 'es-field' }, 'Start again by itself on', day), el('button', { type: 'submit', class: 'button secondary compact', 'data-id': 'until:save', text: button }));
}

// ---------- The settings of a group ----------
// Each setting once, with its control and under it where its value comes from. own: the values saved here. base: what counts without them
// (null: nothing). words: how the two are called here. Settings with the same part (the places to look, the sections) are ticks together.
function settingRows(entries, { own, odd, base, value = (entry) => own[entry.key] ?? base(entry), disabled = false, reads, words, more = () => null, change, clear }) {
  // What reads the setting now. A switch that nothing reads says so, it does not look as if it did something.
  const use = (entry) => (entry.unknownTo ? 'New: ' + entry.unknownTo.join(', ') + (entry.unknownTo.length > 1 ? ' do' : ' does') + ' not know ' + (entry.part ? '“' + entry.label + '”' : 'it') + ' yet' : reads || entry.by === 'server' ? '' : entry.by === 'both' ? 'Used by our pages. The tool does not read it yet.' : 'Not in use yet');
  const back = (entry) => { const now = base(entry); return words.back + ' (' + valueText(entry, now) + ')'; };
  const row = (entry) => {
    const shared = base(entry), mine = Object.hasOwn(own, entry.key), wrong = odd[entry.key];
    const box = settingBox(entry, { value: value(entry), odd: wrong, none: shared === null || shared === undefined ? valueText(entry, null) : '', disabled, change: (next) => change(entry, next) });
    const lines = [use(entry), wrong !== undefined ? words.odd : mine ? words.own : words.same, more(entry)].filter(Boolean);
    return el('div', { class: 'es-row', 'data-setting': entry.key }, box, el('p', { class: 'es-line' }, el('span', { text: lines.join(' · ') }),
      (mine || wrong !== undefined) && !disabled ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': entry.key + ':back', text: back(entry), onclick: () => clear([entry.key]) }) : null));
  };
  const ticks = (part, list) => {
    const mine = list.filter((entry) => Object.hasOwn(own, entry.key) || odd[entry.key] !== undefined);
    return el('div', { class: 'es-row' }, el('fieldset', { class: 'es-ticks' }, el('legend', {}, part, list[0].partHint ? el('small', { text: list[0].partHint }) : null), el('div', {}, list.map((entry) => el('label', { class: 'crm-check', 'data-setting': entry.key },
      el('input', { type: 'checkbox', checked: value(entry), disabled, 'data-id': entry.key + ':0', onchange: ({ target }) => (target.checked === base(entry) && Object.hasOwn(own, entry.key) ? clear([entry.key]) : change(entry, target.checked)) }),
      el('span', {}, entry.label, Object.hasOwn(own, entry.key) ? el('small', { text: ' ' + words.mark }) : null))))),
    el('p', { class: 'es-line' }, el('span', { text: [use(list.find((entry) => entry.unknownTo) || list[0]), mine.length ? plural(mine.length, words.mark + ' choice') : words.same].filter(Boolean).join(' · ') }),
      mine.length && !disabled ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': part + ':back', text: words.back + ' for these', onclick: () => clear(mine.map((entry) => entry.key)) }) : null));
  };
  const parts = Map.groupBy(entries, (entry) => entry.part || entry.key);
  return [...parts].map(([part, list]) => (list[0].part ? ticks(part, list) : row(list[0])));
}
// The change as the routes take it. Three values have a home of their own.
export const changeOf = (entry, value) => (['running', 'dailyCap', 'goal'].includes(entry.key) ? { [entry.key]: value } : { settings: { [entry.key]: value } });
const typing = (text, error = false) => ({ text, error });

// Draws box now, or as soon as the person in it lets go: not while a list is open, a number is typed or a button is held down.
function calmly(box, draw) {
  const field = 'select, input[type=number]';
  let [at, held, late] = [false, false, false];
  const paint = () => { late = at || held; if (!late) draw(); };
  const free = () => setTimeout(() => { if (late) paint(); });
  box.addEventListener('pointerdown', ({ target }) => {
    if (target.matches(field)) { at = true; return; }
    held = true;
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { held = false; free(); }, { once: true });
  });
  for (const type of ['keydown', 'input']) box.addEventListener(type, ({ target }) => { if (target.matches(field)) at = true; });
  // "Another number" is no answer yet: its own box has the keyboard then.
  box.addEventListener('change', ({ target }) => { at = target.value === 'other'; free(); });
  box.addEventListener('focusout', ({ target, relatedTarget }) => { at = Boolean(relatedTarget?.matches(field) && target.closest('.es-field')?.contains(relatedTarget)); free(); });
  return paint;
}

// ---------- The sheet of one customer ----------
let openFor = null; // the customer whose sheet is open, and what draws it again
export async function openSettings({ id, name = '', opener = null, tab = 'search', closed = () => {} }) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), content = el('div', { class: 'es-sheet' }, note('Loading the settings…'));
  // news: read after somebody else's change, and taken when it is drawn. Until then a save goes with what this person sees, so the server says
  // when that is no longer so.
  let model = null, news = null, waiting = 0, untilOpen = false, chain = Promise.resolve();
  const paint = calmly(content, () => { if (!waiting) draw(); }), again = writeAgain(id); // the same part each time, so what is open in it stays
  typed.clear();
  const mine = openFor = { id, answer: (next) => { if (!waiting) { news = next; paint(); } } };
  openSheet({ kicker: 'Settings', title: name || 'Customer', body: [content, said], opener,
    leave: () => !typed.size || window.confirm('What you typed is not saved. Close anyway?'), closed: () => { if (openFor === mine) { openFor = null; typed.clear(); } closed(); } });
  const tell = ({ text, error }) => { said.textContent = text; said.toggleAttribute('data-error', error); };

  // One save after the other, each with the version the one before it brought.
  function save(change, told = 'Saved.', put = () => api(person(id, 'engine'), { method: 'PUT', data: { version: model.version, change } })) {
    waiting += 1;
    tell(typing('Saving…'));
    chain = chain.then(async () => {
      let words = typing(told);
      try {
        model = await put();
        for (const [key, value] of Object.entries(change.settings || {})) stored(key, value);
        customerChanged(id, { engine: model });
      } catch (error) {
        if (error.answer?.current) model = error.answer.current;
        words = typing(error.message, true);
      }
      news = null; // the answer of a save is newer
      waiting -= 1;
      if (openFor !== mine) return;
      paint();
      tell(words);
    });
  }

  const fresh = async () => {
    try { await (await import('/staff-cv-templates.js')).newTemplate({ customer: { id, name: model.customer.name }, saved: (template) => save({ settings: { 'resume.template': template } }, 'Saved. The next CV has this template.') }); }
    catch (error) { tell(typing(error.message, true)); }
  };
  // May the ApplyJet window on the team's computers fill in the real forms of this customer? An owner says so, for one customer at a time.
  function realForms({ on, mayChange }) {
    const change = () => {
      if (!on && !window.confirm('Fill in real forms for ' + model.customer.name + ' in the ApplyJet window? A person presses Submit on every form.')) return;
      save({}, on ? 'Switched off. An open form stops within seconds.' : 'Switched on. Roles that are ready show in the ApplyJet window.',
        () => api('/api/staff/applydesk/window', { method: 'PUT', data: { customer: id, on: !on } }).then(() => ({ ...model, realForms: { on: !on, mayChange } })));
    };
    return el('p', { class: 'es-line' }, el('span', { text: 'Real forms in the ApplyJet window: ' + (on ? 'on' : 'off') + (mayChange ? '' : '. Only an owner can switch them ' + (on ? 'off.' : 'on.')) }), mayChange ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': 'window', text: on ? 'Switch off' : 'Switch on', onclick: change }) : null);
  }
  const leaveFor = (detail) => { closeSheet(); openCustomer({ id, email: model.customer.email, ...detail }); };
  function head() {
    const { state, running, missing, usedSince, toolReads, changed, started, pausedUntil } = model;
    const can = running || ['ready', 'paused'].includes(state) && !missing.length, problem = problemOf(model);
    return el('div', { class: 'es-head', 'data-setting': 'running' },
      el('div', { class: 'cd-ws-row' }, stateChip(model), el('button', { type: 'button', class: 'button ' + (running ? 'secondary' : 'primary') + ' compact', 'data-id': 'running', disabled: !can, text: running ? 'Pause' : 'Start',
        onclick: () => save({ running: !running }, running ? 'Paused. Nothing new is done for this customer.' : 'Started. The customer gets an email.') }),
        started && !model.deleting && !untilOpen ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': 'until', text: pausedUntil ? 'Another day' : 'Pause until a day', onclick: () => { untilOpen = true; draw(); content.querySelector('[data-id="until:day"]').focus(); } }) : null,
        pausedUntil && !untilOpen ? el('button', { type: 'button', class: 'gh-link-button', 'data-id': 'until:none', text: 'Stay paused without a day', onclick: () => save({ running: false }, 'Paused until somebody starts it again.') }) : null),
      untilOpen ? dayBox('Pause until this day', (day) => { untilOpen = false; save({ pausedUntil: day }, 'Paused. It starts again by itself in the morning of ' + longDay(day) + '.'); }) : null,
      missing.length ? el('ul', { class: 'cd-needs' }, missing.map((text) => el('li', { text }))) : null,
      problem ? act(problem[0] + ': go there', () => leaveFor({ tab: problem[1], part: problem[2] })) : null,
      note(usedSince ? 'The tool works with these settings since ' + shortWhen(usedSince) + '.' : toolReads ? 'The tool takes these settings with its next run.' : 'No tool that reads these settings is connected yet. They are kept for it.'),
      el('p', { class: 'es-line' }, el('span', { text: changed ? 'Last change ' + shortWhen(changed.updatedAt) + ' by ' + changed.updatedBy : 'Nothing was changed for this customer yet.' }),
        changed ? el('button', { type: 'button', class: 'gh-link-button', text: 'History', onclick: () => leaveFor({ tab: 'timeline', topic: 'runs' }) }) : null),
      model.deleting ? null : realForms(model.realForms));
  }
  function draw() {
    const kept = typed.size;
    if (news) [model, news] = [news, null];
    keepFocus(content, () => {
      const entries = model.catalogue.filter((entry) => entry.group === tab && entry.key !== 'running'), mineToo = Object.keys(model.own).length;
      // What counts without a value of their own: our template first, then the value for everybody. A look of the tool that was chosen for them brings its own.
      const { template } = model, held = (entry) => template && entry.key !== 'resume.template' && Object.hasOwn(template.values, entry.key), toolLook = !template && Object.hasOwn(model.own, 'resume.template');
      content.replaceChildren(...[head(), model.deleting ? null : again,
        el('div', { class: 'cd-seg', role: 'group', 'aria-label': 'Part of the settings' }, model.groups.map((group) => el('button', { type: 'button', text: group.label, 'data-id': 'group:' + group.id, 'aria-pressed': String(group.id === tab), onclick: () => { tab = group.id; tell(typing('')); draw(); } }))),
        el('div', { class: 'es-rows' }, settingRows(entries, { own: model.own, odd: model.odd, reads: model.toolReads,
          base: (entry) => (held(entry) ? template.values[entry.key] : entry.home === 'engine_settings' ? (toolLook && entry.group === 'look' ? null : model.shared[entry.key]) ?? entry.standard : entry.key === 'goal' ? null : entry.standard),
          value: (entry) => (entry.home === 'engine_settings' ? model.settings[entry.key] ?? null : model[entry.key]),
          words: { own: 'Own value', same: '', odd: 'This is no choice any more, so the shared value counts', mark: 'own', back: entries.some(held) && ['look', 'sections'].includes(tab) ? 'Use the value of the template' : 'Use the shared value' },
          more: (entry) => (entry.home !== 'engine_settings' ? 'For this customer only' : Object.hasOwn(model.own, entry.key) || model.odd[entry.key] !== undefined ? '' : held(entry) ? 'From the template ' + template.name : 'Same for everybody'),
          change: (entry, value) => save(changeOf(entry, value)), clear: (keys) => save({ clear: keys }, 'The shared value counts again.') }),
        tab === 'cv' && !model.deleting ? el('div', { class: 'es-row' }, el('p', { class: 'es-line' }, el('span', { text: 'A look that only this customer has:' }), act('New template for this customer', fresh, { 'data-id': 'template:new' }))) : null,
        tab === 'search' ? el('div', { class: 'es-row' }, el('p', { class: 'es-line' }, el('span', { text: 'Roles, places, languages, pay and employers to leave out are the customer’s own answers.' }), act('Open Details', () => leaveFor({ tab: 'details', part: 'Job wanted' })))) : null),
        mineToo ? el('div', { class: 'cd-ws-actions' }, el('button', { type: 'button', class: 'button secondary compact', 'data-id': 'clear', text: 'Use the shared values for everything', onclick: () => save({ clear: 'all' }, 'The shared values count again.') })) : null].filter(Boolean));
    });
    if (kept) content.querySelectorAll('textarea').forEach((box) => box.dispatchEvent(new Event('input')));
  }

  try {
    model = await api(person(id, 'engine'));
    if (openFor !== mine) return;
    document.getElementById('d-sheet-title').textContent = model.customer.name;
    draw();
  } catch (error) {
    if (openFor === mine) content.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The settings did not load: ' + error.message }), act('Try again', () => { closeSheet(); openSettings({ id, name, opener, tab, closed }); }));
  }
}
// Somebody else changed this customer while their sheet is open: read again, unless something is typed in it.
export async function settingsChanged(id) {
  const sheet = openFor;
  if (sheet?.id !== id || typed.size) return;
  const model = await api(person(id, 'engine')).catch(() => null);
  if (model && openFor === sheet && !typed.size) sheet.answer(model);
}

// ---------- The values for everybody ----------
// Owners change, admins read. The two rows that stood in Settings keep their own routes and versions (route in the list).
export async function defaultsView(box, { owner, changed = () => {} }) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  let model = null, waiting = 0, chain = Promise.resolve();
  const content = el('div', { class: 'es-defaults' }, note('Loading the defaults…')), paint = calmly(content, () => { if (!waiting && content.isConnected) draw(); });
  box.replaceChildren(content, said);
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };

  async function put(entry, value) {
    if (entry.home === 'crm_settings.applydesk') await api(entry.route, { method: 'PUT', data: { owner: model.team.owner, parallel: model.team.parallel, [entry.key]: value, version: model.desk.version } });
    else if (entry.home === 'crm_settings.spend') await api(entry.route, { method: 'PUT', data: { key: 'spend', value: { ...model.spend.value, cloudRuns: value }, version: model.spend.version } });
    else return api('/api/staff/engine/defaults', { method: 'PUT', data: { version: model.version, change: { [entry.group === 'team' ? 'team' : 'customer']: { [entry.key]: value } } } });
    return api('/api/staff/engine/defaults');
  }
  function save(work, told = 'Saved.') {
    waiting += 1;
    tell('Saving…');
    chain = chain.then(async () => {
      let words = [told];
      try { model = await work(); changed(); }
      catch (error) {
        // Somebody else was first, here or in one of the two other places: their values show, with the reason under them.
        const now = error.answer?.current?.catalogue ? error.answer.current : error.status === 409 ? await api('/api/staff/engine/defaults').catch(() => null) : null;
        if (now) model = now;
        words = [error.message, true];
      }
      waiting -= 1;
      paint();
      tell(...words);
    });
  }
  const clear = (keys) => save(() => api('/api/staff/engine/defaults', { method: 'PUT', data: { version: model.version, change: { [model.catalogue.find((entry) => entry.key === keys[0]).group === 'team' ? 'team' : 'customer']: Object.fromEntries(keys.map((key) => [key, null])) } } }), 'The standard counts again.');

  function draw() {
    const open = content.querySelector('details[open]')?.dataset.group ?? 'team';
    const shown = model.catalogue.map((entry) => (entry.key === 'owner' ? { ...entry, choices: model.desk.team.map((email) => ({ value: email, label: email })) } : entry));
    const groups = [...model.groups].sort((a, b) => (b.id === 'team') - (a.id === 'team'));
    keepFocus(content, () => content.replaceChildren(
      note((owner ? 'A customer without a value of their own gets what is chosen here.' : 'Only an owner changes these values. You can read them.')
        + (model.changed ? ' Last change ' + shortWhen(model.changed.updatedAt) + ' by ' + model.changed.updatedBy + '.' : '')),
      el('div', { class: 'set-list' }, groups.map((group) => {
        const team = group.id === 'team', entries = shown.filter((entry) => entry.group === group.id && (team || entry.home === 'engine_settings'));
        const ours = team ? Object.fromEntries(entries.filter((entry) => entry.home !== 'crm_settings.engine' ? false : model.team[entry.key] !== entry.standard).map((entry) => [entry.key, model.team[entry.key]])) : model.customer;
        const count = entries.filter((entry) => Object.hasOwn(ours, entry.key)).length;
        const gone = team && model.team.owner && !model.desk.team.includes(model.team.owner);
        return el('details', { class: 'set-row', name: 'control-defaults', 'data-group': group.id, open: open === group.id },
          el('summary', { 'data-id': 'group:' + group.id }, el('h3', { text: team ? 'Team' : group.label }), el('span', { class: 'crm-summary', text: team ? 'Reminders, limits and what happens by itself' : count ? plural(count, 'value') + ' set by us' : 'As delivered' })),
          el('div', { class: 'set-body es-rows' }, settingRows(entries, { own: ours, odd: gone ? { ...model.odd, owner: model.team.owner + ' (no access now)' } : model.odd, reads: model.toolReads, disabled: !owner,
            base: (entry) => entry.standard, value: (entry) => (team ? model.team[entry.key] : model.customer[entry.key] ?? entry.standard),
            words: { own: 'Set by us', same: '', odd: gone ? 'This person has no access now, so the first site owner gets the tasks' : 'This is no choice any more, so the standard counts', mark: 'set by us', back: 'Use the standard' },
            more: (entry) => (team ? '' : model.own[entry.key] ? plural(model.own[entry.key], 'customer') + (model.own[entry.key] === 1 ? ' has' : ' have') + ' a value of their own' : ''),
            change: (entry, value) => save(() => put(entry, value).then((next) => { stored(entry.key, value); return next; })), clear: (keys) => (keys[0] === 'owner' ? save(() => put(shown.find((entry) => entry.key === 'owner'), null)) : clear(keys)) }),
          team ? el('p', { class: 'es-line' }, el('span', { text: 'Cloud applying is ' + (model.desk.cloudLive ? 'on' : 'off') + ', emailed codes are typed ' + (model.desk.cloudCodes ? 'by the cloud browser' : 'by a person') + ', the ApplyJet window fills in real forms for ' + (model.desk.windowFor ? plural(model.desk.windowFor, 'customer') : 'nobody') + ', and the wording about account access is ' + (model.desk.accountAccessLive ? 'on' : 'off') + '. Nothing on this page changes these four.' })) : null));
      }))));
  }
  try { model = await api('/api/staff/engine/defaults'); draw(); }
  catch (error) { content.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The defaults did not load: ' + error.message }), act('Try again', () => defaultsView(box, { owner, changed }))); }
}
