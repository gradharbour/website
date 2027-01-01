// Operations > Control: every customer the tool works for in one list, to start, pause and set them up one by one or up to 100 at once, with
// the runs (staff-control-runs.js), the values for everybody (staff-engine-sheet.js) and the prompts (staff-writer-rules.js). What has a home on another screen is linked.
//   #control   #control?view=runs&customer=&state=   #control?run=   #control?view=defaults   #control?view=outreach   #control?view=rules   #control?settings=
// The list is read when the tab opens. After that a save changes its line from its own answer, a change by somebody else reads only that
// customer, and what the tool does now comes with the page's own live answer (live.js). The whole list is never read by a clock.
import { api, plainText } from '/portal-shared.js';
import { bindTips, closeSheet, openSheet } from '/dash-detail.js';
import { customerChanged, customerDashboard, openCustomer, say, whenStaffReady } from '/staff-crm-kit.js';
import { pick } from '/staff-pick.js';
import { chooseLead, hasLead, leadButton, leadFilter } from '/staff-give.js';
import { foldFilters, inUse, keepFocus, listHangs, onScreen, onTabOpen, shortWhen, whenFree } from '/staff-desk.js';
import { act, drop, el, longDay, note, person, plural, shortList } from '/staff-customer-kit.js';
import { scoreTone, scoreWord } from '/staff-scores.js';
import { changeOf, dayBox, defaultsView, openSettings, place, problemOf, settingBox, settingsChanged, stateChip, valueText } from '/staff-engine-sheet.js';
import { rulesView } from '/staff-writer-rules.js';
import { orderName, quiet, runsView, runSheet, stepText } from '/staff-control-runs.js';

const ENGINE = '/api/staff/engine';
const VIEWS = [['customers', 'Customers'], ['runs', 'Runs'], ['defaults', 'Defaults'], ['outreach', 'HR outreach'], ['rules', 'CV and prompts']];
const ROWS = 50, MOST = 100, FEW = 5; // drawn at once, changed at once (server/engine-staff.mjs), read one by one after somebody else's change
const byId = (id) => document.getElementById(id);
const panel = byId('control-panel'), root = byId('control-root'), feedback = byId('control-feedback');

const s = { me: null, view: '', rows: null, catalogue: [], tool: null, more: false, state: '', lead: '', q: '', shown: ROWS, picked: new Set(), stale: new Set(), all: false, mine: new Set(), runs: null };
const part = {}; // the places of the customers' view

// ---------- What the numbers mean ----------
// Counted here from the lines, so they follow each change.
const failed = (row) => row.lastRun?.state === 'failed' && !row.now;
const TESTS = { running: (row) => place(row) === 'running', paused: (row) => place(row) === 'paused', ready: (row) => place(row) === 'ready', blocked: (row) => place(row) === 'blocked',
  failed, silent: (row) => Boolean(row.now?.silent), check: (row) => row.facts === 'check',
  // Not connected: no mail of theirs ever reached us.
  mailbox: (row) => !['connected', 'silent'].includes(row.mailbox.state), 'mailbox-silent': (row) => row.mailbox.state === 'silent' };
const FILTERS = [['', 'All states'], ['running', 'Running'], ['paused', 'Paused'], ['ready', 'Ready to start'], ['blocked', 'Blocked'], ['failed', 'Last run failed'], ['silent', 'No sign from the tool'], ['check', 'Facts to check'], ['mailbox', 'Mailbox not connected'], ['mailbox-silent', 'Mailbox silent']];
const sum = (name) => s.rows.reduce((total, row) => total + row[name], 0);
const queue = (state) => { window.dispatchEvent(new CustomEvent('gh:apply-queue', { detail: { state } })); location.hash = '#apply-queue'; };
const startable = (row) => !row.running && ['ready', 'paused'].includes(row.state) && !row.visaEnded && !row.deleting;

// ---------- The lines ----------
const seen = () => {
  const words = plainText(s.q).trim().split(/\s+/).filter(Boolean);
  return s.rows.filter((row) => (!s.state || TESTS[s.state](row)) && hasLead(row, s.lead) && words.every((word) => plainText(row.name + ' ' + row.email).includes(word)));
};
const rowOf = (id) => s.rows?.find((row) => row.id === id);
const entryOf = (key) => s.catalogue.find((entry) => entry.key === key);
const go = (row, tab, more = {}) => openCustomer({ id: row.id, email: row.email, tab, ...more });
// A menu in a line. Its button has a name of its own, so the keyboard finds it again when the line is drawn anew.
function menu(id, label, kids, name) {
  const box = drop(label, kids, { quiet: true, name }), [button, pop] = box.children;
  button.dataset.id = id;
  // Its place is worked out for a wide list. A short one opens under its own button, also at the right edge of a phone.
  pop.addEventListener('toggle', ({ newState }) => { if (newState === 'open') pop.style.setProperty('--x', Math.max(12, Math.min(button.getBoundingClientRect().left, innerWidth - pop.offsetWidth - 12)) + 'px'); });
  return box;
}
// Where a sheet was opened from: the button, or the button of the menu it stood in. When the sheet closes the keyboard goes back there, also
// when the line was drawn anew meanwhile. Is it gone (the bar for many), the keyboard stands at the top of the page.
const startedFrom = () => { const on = document.activeElement; return (on?.closest('.cd-pop')?.previousElementSibling ?? on)?.dataset?.id; };
const giveBack = (id) => setTimeout(() => {
  if (document.activeElement !== document.body && document.activeElement?.checkVisibility()) return;
  const place = id && [...root.querySelectorAll('[data-id]')].find((one) => one.dataset.id === id && one.checkVisibility());
  (place || byId('control-views').querySelector('[aria-pressed="true"]'))?.focus({ preventScroll: true });
});
const item = (text, run, more = {}) => el('button', { type: 'button', class: 'cd-pop-item', text, onclick: run, ...more });

// A setting in the list: the browser's own list, saved as soon as it is chosen.
function cell(row, key, value, change) {
  const { label, choices } = entryOf(key), at = choices.findIndex((choice) => choice.value === value);
  const select = el('select', { 'data-id': row.id + ':' + key, 'aria-label': label + ' of ' + row.name }, choices.map((choice, index) => el('option', { value: String(index), text: choice.label })));
  if (at < 0) select.append(el('option', { value: '-1', text: (typeof value === 'number' ? '' : 'Other: ') + value }));
  select.value = String(at);
  // Nothing is drawn anew while its list is open.
  for (const type of ['pointerdown', 'keydown']) select.addEventListener(type, () => { s.choosing = true; });
  select.addEventListener('blur', () => { s.choosing = false; });
  select.addEventListener('change', () => { s.choosing = false; if (select.value !== '-1') saveOne(row.id, changeOf(entryOf(key), choices[Number(select.value)].value), change); });
  return select;
}

function stateCell(row) {
  const problem = problemOf(row);
  return menu(row.id + ':state', stateChip(row), () => [
    row.missing.length ? el('ul', { class: 'cd-pop-list' }, row.missing.map((text) => el('li', { text }))) : null,
    row.running ? item('Pause', () => saveOne(row.id, { running: false }, 'Paused')) : startable(row) ? item('Start', () => saveOne(row.id, { running: true }, 'Started')) : null,
    row.started && !row.deleting ? item(row.pausedUntil ? 'Another day' : 'Pause until a day', () => pauseUntil(row)) : null,
    row.pausedUntil ? item('Stay paused without a day', () => saveOne(row.id, { running: false }, 'Paused')) : null,
    problem ? item(problem[0] + ': go there', () => go(row, problem[1], { part: problem[2] })) : null,
  ], stateChip(row).textContent + '. Start or pause ' + row.name);
}

function nowCell(row) {
  const run = row.now, order = row.orders[0], last = row.lastRun;
  const open = (id, text, tone = '') => el('button', { type: 'button', class: 'crm-link', 'data-id': row.id + ':now', 'data-tone': tone || null, text, 'aria-label': text + '. Open the run of ' + row.name, onclick: ({ currentTarget }) => openRun(id, currentTarget) });
  if (run) return open(run.id, run.silent ? 'No sign since ' + shortWhen(run.beatAt) : stepText(run), run.silent ? 'warn' : '');
  if (order) return menu(row.id + ':now', (order.state === 'taken' ? 'Taken ' : 'Asked ') + shortWhen(order.askedAt), () => [
    el('ul', { class: 'cd-pop-list' }, row.orders.map((one) => el('li', {}, el('strong', { text: orderName(one.kind) }), el('span', { text: 'Asked by ' + one.askedBy })))),
    item('Take it back', () => takeBack(row, order.id))], 'Asked ' + shortWhen(order.askedAt) + ' for ' + row.name);
  if (row.running && row.facts === 'check' && !last) return el('button', { type: 'button', class: 'crm-link', 'data-id': row.id + ':now', 'data-tone': 'warn', text: 'Facts to confirm', 'aria-label': 'Facts of ' + row.name + ' to confirm', onclick: () => go(row, 'details', { part: 'Facts for the CV' }) });
  if (last) return failed(row) ? open(last.id, 'Failed ' + shortWhen(last.finishedAt), 'bad') : open(last.id, 'Last run ' + shortWhen(last.finishedAt));
  return el('span', { class: 'crm-meta', text: 'No run yet' });
}

function tr(row) {
  const problem = problemOf(row), who = row.name, box = el('input', { type: 'checkbox', checked: s.picked.has(row.id), 'data-id': row.id + ':tick', 'aria-label': 'Choose ' + who, onchange: () => { if (box.checked) s.picked.add(row.id); else s.picked.delete(row.id); paintBulk(); } });
  const score = row.cvScore, tone = scoreTone(score, 'ats-hound', row.cvLimits);
  const td = (name, label, ...kids) => el('td', { class: 'ctl-' + name, 'data-label': label }, kids);
  const settings = () => showSettings(row.id);
  return el('tr', { 'data-customer': row.id, class: s.picked.has(row.id) ? 'is-selected' : null },
    td('tick', '', el('label', { class: 'ctl-box' }, box)),
    td('who', '', el('button', { type: 'button', class: 'cd-name', 'data-id': row.id + ':name', text: who, onclick: () => go(row, 'overview') }),
      problem ? el('button', { type: 'button', class: 'crm-link ctl-problem', 'data-id': row.id + ':problem', text: problem[0], 'aria-label': problem[0] + '. Open it for ' + who, onclick: () => go(row, problem[1], { part: problem[2] }) }) : null,
      row.said ? el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: row.said }) : null),
    td(row.pausedUntil || row.deleting ? 'state is-until' : 'state', '', stateCell(row)), td('lead', 'Lead', leadButton(row, { 'data-id': row.id + ':lead' })), td('now', 'Now', nowCell(row)),
    td('decide', 'To decide', row.toDecide ? el('button', { type: 'button', class: 'crm-link', 'data-id': row.id + ':decide', text: String(row.toDecide), 'aria-label': plural(row.toDecide, 'role') + ' of ' + who + ' to decide', onclick: () => go(row, 'jobs', { filter: 'waiting' }) }) : el('span', { text: '0' })),
    td('week', 'This week', row.appliedThisWeek + (row.goal ? ' of ' + row.goal : '')),
    td('cap', 'CVs a day', cell(row, 'dailyCap', row.dailyCap, 'CVs a day saved')),
    td('fit', 'Lowest fit', cell(row, 'schedule.min_fit', row.minFit, 'Lowest fit saved')),
    td('jobs', 'Jobs found', cell(row, 'gh.jobs', row.jobs.mode, 'Jobs found saved'), row.jobs.waiting ? el('button', { type: 'button', class: 'crm-link', 'data-id': row.id + ':found', text: '+' + (row.jobs.waiting > 99 ? '99' : row.jobs.waiting), 'aria-label': plural(row.jobs.waiting, 'found job') + ' of ' + who + ' to look at', onclick: () => found(row) }) : null),
    td('score', 'CV score', Number.isFinite(score) ? el('span', { class: 'ctl-score', 'data-tone': tone, 'data-tip': 'ATS Hound, the average of the CVs of the last 30 days. ' + scoreWord(score, 'ats-hound', row.cvLimits) + ': goal ' + row.cvLimits.goal + ', lowest ' + row.cvLimits.lowest + '.', tabindex: '0', text: String(score) }) : el('span', { text: '-', 'aria-label': 'None yet' })),
    td('mail', 'Mailbox', el('button', { type: 'button', class: 'crm-link', 'data-id': row.id + ':mailbox', 'data-tone': ['silent', 'check', 'stopped'].includes(row.mailbox.state) ? 'warn' : null, text: row.mailbox.word, 'aria-label': 'Mailbox of ' + who + ': ' + row.mailbox.word, onclick: () => go(row, 'account', { part: 'Job mailbox' }) })),
    td('more', '', el('button', { type: 'button', class: 'button secondary compact ctl-set', 'data-id': row.id + ':settings', text: 'Settings', 'aria-label': 'Settings of ' + who, onclick: settings }),
      menu(row.id + ':more', 'More', () => [item('Settings', settings, { class: 'cd-pop-item ctl-wide' }), row.running ? item('Run now', () => askMany('run', [row.id])) : null, item('Overview', () => go(row, 'overview')), item('Details', () => go(row, 'details')), item('Jobs applied', () => go(row, 'jobs')), item('CVs', () => go(row, 'resume')), item('Reports and emails', () => go(row, 'emails')), ['connected', 'silent'].includes(row.mailbox.state) ? item('Open mailbox', () => { location.hash = '#employer-emails?customer=' + encodeURIComponent(row.id); }) : null,
        item('Messages', () => document.dispatchEvent(new CustomEvent('gh:open-message', { detail: { name: row.email } }))), item('Their runs', () => setView('runs', { customer: row.id })), item('Jobs found', () => found(row)),
        s.me.can.has('audit') ? el('a', { class: 'cd-pop-item', href: customerDashboard(row.id), target: '_blank', rel: 'noopener', text: 'Their page as they see it' }) : null], 'More for ' + who)));
}
const found = (row) => { location.hash = '#jobs-found?customer=' + encodeURIComponent(row.id); };

// ---------- Drawing ----------
const HEADS = ['Customer', 'State', 'Lead', 'Now', 'To decide', 'Week', 'A day', 'Fit', 'Jobs found', 'CVs', 'Mailbox', ''];
function buildCustomers() {
  part.strip = el('div', { class: 'ctl-strip', role: 'group', 'aria-label': 'What stands where' });
  part.tool = el('div', { class: 'ctl-tool' });
  part.state = el('select', { onchange: () => setFilter(part.state.value) }, FILTERS.map(([value, text]) => el('option', { value, text })));
  part.lead = el('select', { name: 'lead', onchange: () => { s.lead = part.lead.value; s.shown = ROWS; paintRows(); } });
  part.find = el('input', { type: 'search', autocomplete: 'off', maxlength: '120', value: s.q, oninput: () => { s.q = part.find.value; s.shown = ROWS; paintRows(); } });
  part.all = el('input', { type: 'checkbox', 'aria-label': 'Choose all customers shown', onchange: () => { chooseShown(part.all.checked); } });
  part.body = el('tbody');
  part.table = el('table', { class: 'd-table ctl-table' }, el('caption', { class: 'c-sr', text: 'Customers the tool works for' }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, el('label', { class: 'ctl-box' }, part.all)), HEADS.map((text) => el('th', { scope: 'col', text: text || null, 'aria-label': text ? null : 'More' })))), part.body);
  part.empty = el('p', { class: 'cd-ws-sub', role: 'status', hidden: true });
  part.more = act('Show more', () => { s.shown += ROWS; paintRows(); });
  part.bulk = el('div', { class: 'ct-bulk ctl-bulk', hidden: true, role: 'region', 'aria-label': 'Change the chosen customers' });
  part.box = el('div', { class: 'ctl-customers' }, part.strip, part.tool, el('form', { class: 'crm-toolbar', role: 'search', onsubmit: (event) => event.preventDefault() }, el('label', { class: 'crm-grow' }, 'Search a name', part.find), el('label', {}, 'State', part.state), el('label', {}, 'Lead', part.lead)),
    el('div', { class: 'd-table-wrap ctl-wrap' }, part.table), part.empty, part.more, part.bulk);
  part.count = foldFilters(part.box.querySelector('.crm-toolbar'), () => [part.state.value, part.lead.value].filter(Boolean).length);
}

function paintStrip() {
  const count = (test) => s.rows.filter(TESTS[test]).length;
  const filter = (test, words) => ({ n: count(test), words, pressed: s.state === test, run: () => setFilter(s.state === test ? '' : test) });
  const items = [filter('running', 'running'), filter('paused', 'paused'), filter('ready', 'ready to start'), filter('blocked', 'blocked'),
    { n: sum('toDecide'), words: 'to decide', run: () => queue('ready-to-decide') }, { n: sum('needsPerson'), words: sum('needsPerson') === 1 ? 'needs a person' : 'need a person', run: () => queue('needs-person') },
    filter('failed', 'failed'), filter('silent', 'without a sign'), filter('check', 'with facts to check'), filter('mailbox-silent', 'with a silent mailbox')];
  keepFocus(part.strip, () => part.strip.replaceChildren(...items.filter((one, index) => one.n || !index || one.pressed).map(({ n, words, pressed, run }) =>
    el('button', { type: 'button', 'data-id': 'strip:' + words, 'aria-pressed': pressed === undefined ? null : String(pressed), onclick: run }, el('strong', { text: String(n) }), ' ' + words))));
}
// Settings that only one side knows yet (docs/NEW-VERSIONS.md). Nothing stops for them.
function newSettings(news) {
  const few = (names) => names.slice(0, 4).join(', ') + (names.length > 4 ? ' and ' + (names.length - 4) + ' more' : '');
  const older = Map.groupBy(news?.unknown || [], (one) => one.tools.join(', '));
  return [...[...older].map(([tools, list]) => 'New here: ' + few(list.map((one) => one.label)) + '. ' + tools + ' is older and works without ' + (list.length > 1 ? 'them' : 'it') + ' until it has the new version.'),
    ...(news?.more.length ? ['New in ApplyJet: ' + few(news.more) + '. ' + (news.more.length > 1 ? 'They are' : 'It is') + ' not in these settings yet, so the tool uses its own standard.'] : [])];
}
function paintTool() {
  const { agents, reads, runsToday, runsMost, google, news } = s.tool, tool = agents.find((one) => one.version) || agents[0];
  const on = agents.filter((one) => Date.now() - Date.parse(one.lastSeenAt || 0) < 5 * 60000 || Date.parse(one.nextRunAt || 0) > Date.now()).length;
  // The name and the version, which only somebody who repairs it needs, stand in the tooltip.
  const words = !tool ? ['No tool is connected yet. Add a computer under Team.'] : [on > 1 ? on + ' computers are on' : on ? 'A computer is on' : 'No computer is on, an order waits up to 24 hours', tool.lastSeenAt ? 'last seen ' + shortWhen(tool.lastSeenAt) : 'never seen',
    tool.nextRunAt && Date.parse(tool.nextRunAt) > Date.now() ? 'next run ' + shortWhen(tool.nextRunAt) : '', reads ? '' : 'it does not read these settings yet', runsToday ? runsToday + ' of ' + plural(runsMost, 'cloud run') + ' today' : ''];
  const used = google.used + ' of ' + google.most + ' Gmail connections used', near = google.used >= google.most * 0.8; // said by itself only when it matters
  // More than fit in one question: first those who can be asked for now and were not asked for yet, so the next press takes the rest.
  const running = s.rows.filter((row) => row.running), free = running.length > MOST ? running.filter((row) => row.state === 'running' && !row.now && !row.orders.length) : [], next = free.length ? free : running;
  keepFocus(part.tool, () => part.tool.replaceChildren(...[el('p', { class: 'cd-ws-sub', title: tool ? [tool.name, tool.version].filter(Boolean).join(' ') : null, text: words.filter(Boolean).join(' · ') }),
    ...newSettings(news).map((text) => el('p', { class: 'cd-ws-sub ctl-new', text })),
    el('button', { type: 'button', class: 'button secondary compact', 'data-id': 'run-now', text: 'Run now', disabled: !running.length, 'aria-label': 'Run now for the running customers', onclick: () => askMany('run', next.slice(0, MOST).map((row) => row.id), next.length - MOST) }),
    google.ready && s.rows.some(TESTS.mailbox) ? el('button', { type: 'button', class: 'button secondary compact', 'data-id': 'connect-all', text: 'Send connect emails', title: used, 'aria-label': 'Send connect emails to the customers without a mailbox', onclick: () => askMany('connect', null) }) : null,
    near ? el('p', { class: 'cd-ws-sub ctl-google', 'data-tone': 'warn', text: used + (google.used >= google.most ? '. No more connect emails go out until Google has reviewed our app.' : '. Google has to review our app before the next ones. Start that now.') }) : null].filter(Boolean)));
}
function paintRows() {
  const rows = seen();
  keepFocus(part.body, () => part.body.replaceChildren(...rows.slice(0, s.shown).map(tr)));
  part.table.parentElement.hidden = !rows.length;
  say(part.empty, rows.length ? s.more ? 'Only the first ' + s.rows.length + ' customers are in this list.' : '' : s.rows.length ? 'No customer fits this search.' : 'No customer has a service yet. They show here as soon as an owner gives one.');
  part.more.hidden = rows.length <= s.shown;
  part.more.textContent = 'Show ' + Math.min(ROWS, rows.length - s.shown) + ' more of ' + rows.length;
  paintBulk();
}
function paint() {
  if (s.view !== 'customers' || !s.rows) return;
  if (!part.box) buildCustomers();
  // An answer can come while a menu hangs from a line. It would close with that line, under a finger, so the list waits until it is closed.
  if (listHangs(part.box)) { drawWhenFree(); return; }
  if (!part.box.isConnected) root.replaceChildren(part.box);
  part.state.value = s.state;
  s.lead = leadFilter(part.lead, s.rows, s.lead);
  part.count();
  paintStrip(); paintTool(); paintRows();
}
function setFilter(state) { s.state = state; s.shown = ROWS; paint(); }

// ---------- Reading ----------
async function readAll() {
  s.all = false;
  s.stale.clear();
  const asked = s.saves;
  const answer = await api(ENGINE);
  // Somebody saved here while the answer was on its way: it can be older than what was saved.
  if (s.saves !== asked) return readAll();
  const said = new Map((s.rows || []).map((row) => [row.id, row.said]));
  // A line keeps its place when the list is read again: nothing jumps because somebody was paused. Who is new comes last.
  const place = new Map((s.rows || []).map((row, index) => [row.id, index]));
  s.rows = answer.customers.sort((a, b) => (place.get(a.id) ?? place.size) - (place.get(b.id) ?? place.size));
  for (const row of s.rows) row.said = said.get(row.id);
  s.catalogue = answer.catalogue; s.tool = answer.tool; s.more = answer.more;
  for (const id of s.picked) if (!rowOf(id)) s.picked.delete(id);
  return paint();
}
s.saves = 0;
async function readRow(id) {
  s.stale.delete(id);
  const asked = s.saves;
  const answer = await api(ENGINE + '?customer=' + encodeURIComponent(id)).catch((error) => { if (error.status === 404) return { customers: [] }; throw error; });
  if (s.saves !== asked) { s.stale.add(id); return follow(); }
  const at = s.rows.findIndex((row) => row.id === id), [next] = answer.customers;
  if (!next || next.deleting) { if (at >= 0) s.rows.splice(at, 1); s.picked.delete(id); }
  else if (at >= 0) s.rows[at] = { ...next, said: s.rows[at].said };
  // Somebody without a service and without a switch is not in the whole list either.
  else if (next.state !== 'service-ended' || next.running) s.rows.push(next);
  if (answer.tool) s.tool = answer.tool;
  return null;
}
async function load() {
  root.setAttribute('aria-busy', 'true');
  if (!s.rows) root.replaceChildren(note('Loading the customers…'));
  const reading = s.reading = readAll();
  try { await reading; say(feedback, ''); }
  catch (error) {
    if (s.rows) say(feedback, error.message, true);
    else root.replaceChildren(el('div', { class: 'd-error', role: 'alert' }, el('span', { text: error.message }), act('Try again', load)));
  } finally { if (s.reading === reading) { s.reading = null; root.removeAttribute('aria-busy'); } }
}

// What somebody else changed: only those customers are read, when the list is on screen and nobody is at work in it.
function follow() {
  if (!s.rows || !onScreen(panel) || s.view !== 'customers' || (!s.all && !s.stale.size)) return;
  whenFree('control', async () => {
    if (s.choosing) { setTimeout(follow, 1000); return; }
    try {
      if (s.all || s.stale.size > FEW) await readAll();
      else await Promise.all([...s.stale].map(readRow));
    } catch { return; } // the next news asks again
    drawWhenFree();
  });
}
const drawWhenFree = () => whenFree('control-draw', () => { if (s.choosing) setTimeout(drawWhenFree, 1000); else paint(); });
function hear({ detail }) {
  if (!s.rows) return;
  if (detail.all) { s.all = true; s.mine.clear(); } // too much to name: what this page changed is not told again either
  for (const { area, customer, subject, own } of detail.changes) {
    if (!['engine', 'queue', 'jobs', 'work', 'other'].includes(area)) continue;
    if (own && s.mine.delete(customer)) continue; // a change for many, which this list has read already
    if (customer) { if (rowOf(customer) || area !== 'jobs') s.stale.add(customer); } else if (area === 'engine' || (area === 'work' && !subject)) s.all = true; // the second: somebody left the team, and their customers have another lead
    if (customer) settingsChanged(customer);
  }
  // The runs that work now, all of them: their step shows without another question. One that ended is read again, for its result.
  const runs = new Map(detail.runs.map((run) => [run.customer, run]));
  let moved = false;
  for (const row of s.rows) {
    const run = runs.get(row.id);
    if (run && (run.id !== row.now?.id || run.step !== row.now.step || run.done !== row.now.done || run.total !== row.now.total || run.at !== row.now.beatAt)) {
      row.now = { ...row.now, id: run.id, state: 'working', step: run.step, done: run.done, total: run.total, beatAt: run.at };
      moved = true;
    } else if (!run && row.now) s.stale.add(row.id);
  }
  if (moved) drawWhenFree();
  watch();
  if (s.view === 'runs' && onScreen(panel)) s.runs?.follow(detail.runs, () => !inUse(root));
  follow();
}

// Which tools went silent since the last answer, or are back.
function watch() {
  if ((s.rows || []).map((row) => row.now && quiet(row.now)).some(Boolean)) drawWhenFree();
  if (s.view === 'runs' && onScreen(panel)) s.runs?.watch(() => !inUse(root));
}

// ---------- One customer ----------
// The answer of a save (engineCustomer in server/engine-staff.mjs) into its line. What it does not tell stays as it was.
function apply(id, model) {
  const row = rowOf(id);
  if (!row) return;
  Object.assign(row, { version: model.version, state: model.state, missing: model.missing, running: model.running, started: model.started, pausedUntil: model.pausedUntil, visaEnded: model.visaEnded, dailyCap: model.dailyCap, goal: model.goal, minFit: model.settings['schedule.min_fit'], facts: model.facts, changed: model.changed,
    ownSettings: Object.keys(model.own).length, jobs: { ...row.jobs, mode: model.settings['gh.jobs'] }, cvLimits: { goal: model.settings['resume.limits.aim'], lowest: model.settings['resume.limits.ats'] } });
}
function pauseUntil(row) {
  const from = startedFrom();
  openSheet({ kicker: row.name, title: 'Pause until a day', closed: () => giveBack(from), body: [el('div', { class: 'es-sheet' }, note('Until then nothing new is done for this customer. It starts again in the morning of that day.' + (row.running ? ' The customer gets an email.' : '')),
    dayBox('Pause until this day', (day) => { closeSheet(); saveOne(row.id, { pausedUntil: day }, 'Paused until ' + longDay(day)); }))] });
}
const lines = new Map(); // one save after the other for each customer, each with the version the one before it brought
function saveOne(id, change, told) {
  const work = (lines.get(id) || Promise.resolve()).then(async () => {
    const row = rowOf(id);
    if (!row) return;
    row.said = '';
    try {
      const engine = await api(person(id, 'engine'), { method: 'PUT', data: { version: row.version, change } });
      customerChanged(id, { engine }); // heard below, where the answer goes into the line
      say(feedback, told + ' for ' + row.name + '.');
    } catch (error) {
      // The old value is back, or the one somebody else chose meanwhile, with who it was under the name.
      if (error.answer?.current) apply(id, error.answer.current);
      row.said = error.message;
      paint();
    }
  });
  lines.set(id, work);
  return work;
}
async function takeBack(row, order) {
  try { await api(ENGINE + '/orders/' + order, { method: 'DELETE' }); row.said = ''; customerChanged(row.id); say(feedback, 'Taken back for ' + row.name + '.'); }
  catch (error) { row.said = error.message; paint(); }
}

// ---------- Many customers ----------
// Preview and result are the same question to the server, once with preview: true. The words of a refusal are the server's.
const WHY = { 'missing-cv': 'CV missing', 'no-facts': 'details missing', 'service-off': 'applications are off', off: 'applications are off', 'service-ended': 'service ended', ended: 'service ended', visa: 'permission to work ended', deleting: 'being deleted', stopped: 'stopped', paused: 'paused',
  'not-started': 'not started', open: 'already asked', changed: 'changed by somebody else just now', scores: 'the goal would lie under the lowest score', unknown: 'not found',
  address: 'the address is not at Gmail', team: 'the address belongs to the team', soon: 'asked a few minutes ago', asked: 'the last email still works', blocked: 'nobody may act for them now', full: 'all Gmail connections are used' };
const MANY = {
  start: { title: 'Start', ask: 'Start for', done: 'Started for', no: 'cannot start', same: ['is running already', 'are running already'], button: 'Start', change: { running: true }, more: 'Each of them gets an email.' },
  pause: { title: 'Pause', ask: 'Pause for', done: 'Paused for', no: 'cannot be paused', same: ['is not running', 'are not running'], button: 'Pause', change: { running: false }, more: 'Nothing new is done for them until somebody starts them again. Each of them gets an email.' },
  until: { title: 'Pause until a day', ask: 'Pause for', done: 'Paused for', no: 'cannot be paused', same: ['is paused until that day already', 'are paused until that day already'], button: 'Pause', more: 'Until then nothing new is done for them. They start again by themselves in the morning of that day. Who is running now gets an email.' },
  run: { title: 'Run now', ask: 'Ask for a run for', done: 'Asked for', no: 'cannot be asked for', same: ['', ''], button: 'Ask', more: 'The tool begins with its next look.' },
  connect: { title: 'Send connect email', ask: 'Send it to', done: 'Asked for', no: 'cannot get one', same: ['has a mailbox already', 'have a mailbox already'], button: 'Send connect email', more: 'The emails go out in the next minutes. The button in each one works for 7 days, and it ends the button of an older email.' },
  change: { title: 'Change a setting', ask: 'Change it for', done: 'Changed for', no: 'cannot be changed', same: ['has this value already', 'have this value already'], button: 'Change' },
  copy: { title: 'Copy the settings from', ask: 'Copy to', done: 'Copied to', no: 'cannot be changed', same: ['has the same already', 'have the same already'], button: 'Copy', more: 'Their own values are replaced. The notes for the writer stay as they are.' },
  clear: { title: 'Use the shared values', ask: 'Use the shared values for', done: 'The shared values count for', no: 'cannot be changed', same: ['has no own value', 'have no own value'], button: 'Use the shared values', change: { clear: 'all' }, more: 'All their own values go, the notes for the writer too.' },
};
function sentence(kind, count, refused, done = false) {
  const { ask, done: told, no, same } = MANY[kind], alike = refused.filter((one) => one.code === 'same').length, reasons = new Map();
  for (const { code } of refused) if (code !== 'same') reasons.set(WHY[code] || code, (reasons.get(WHY[code] || code) || 0) + 1);
  const cannot = refused.length - alike;
  return [count ? (done ? told : ask) + ' ' + plural(count, 'customer') + '.' : done ? 'Nobody was changed.' : 'There is nobody to do this for.',
    cannot ? cannot + ' ' + (done ? no.replace('cannot', 'could not') : no) + ': ' + [...reasons].map(([why, times]) => why + ' (' + times + ')').join(', ') + '.' : '',
    alike ? alike + ' ' + same[alike === 1 ? 0 : 1] + '.' : ''].filter(Boolean).join(' ');
}
async function askServer(kind, ids, change, preview) {
  if (kind === 'run') {
    const { asked, refused } = await api(ENGINE + '/orders', { method: 'POST', data: { preview, kind: 'run', customers: ids } });
    return { changed: asked.map((one) => one.customer), refused: refused.map((one) => ({ ...one, id: one.customer })), orders: asked };
  }
  if (kind === 'connect') {
    const { customers, refused, rest } = await api('/api/staff/connect-emails', { method: 'POST', data: { preview, customers: ids } });
    return { changed: customers.map(({ id }) => id), refused, people: customers, rest };
  }
  const { customers, refused } = await api(ENGINE + '/bulk', { method: 'POST', data: { preview, customers: ids.map((id) => ({ id, version: rowOf(id)?.version || '0.0' })), change } });
  return { changed: customers, refused };
}

// rest: how many more there are than fit in one question. ids null: everybody it can be for, which the server knows (connect).
function askMany(kind, ids, rest = 0) {
  const words = MANY[kind], names = new Map(s.rows.map((row) => [row.id, row.name]));
  const choose = el('div', { class: 'es-sheet ctl-choose' }), out = el('div', { class: 'ctl-outcome', role: 'status', tabindex: '-1' });
  let ticket = 0;
  const from = startedFrom();
  openSheet({ kicker: ids ? plural(ids.length, 'customer') + ' chosen' : 'Customers without a mailbox', title: words.title, body: [choose, out], closed: () => giveBack(from) });
  const why = (refused) => { const list = refused.filter((one) => one.code !== 'same'); return list.length ? shortList(list.map((one) => el('li', {}, el('div', { class: 'cd-cv-main' }, el('strong', { text: names.get(one.id) || one.name || one.id }), el('span', { class: 'cd-ws-sub', text: one.why })))), '') : null; };
  const failedWith = (error, again) => out.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: error.message }), act('Try again', again));

  async function look(change) {
    const mine = ++ticket;
    out.replaceChildren(note('Looking who this is for…'));
    try {
      await s.reading?.catch(() => {}); // straight after another change: with the versions that change made
      const { changed, refused, people, rest: left = rest } = await askServer(kind, ids, change, true);
      if (mine !== ticket || !out.isConnected) return;
      const press = el('button', { type: 'button', class: 'button primary', text: words.button + (changed.length ? ' for ' + plural(changed.length, 'customer') : ''), onclick: () => commit(change, press, people ? changed : ids) });
      out.replaceChildren(el('p', { class: 'ctl-sentence', text: sentence(kind, changed.length, refused) }), ...[people?.length ? shortList(people.map((one) => el('li', {}, el('div', { class: 'cd-cv-main' }, el('strong', { text: one.name }), el('span', { class: 'cd-ws-sub', text: one.address })))), '') : null, why(refused), changed.length && words.more ? note(words.more) : null, left > 0 ? note(left + (left === 1 ? ' more is' : ' more are') + (people ? ' left' : ' running') + '. Press "' + words.title + '" again for them.') : null, changed.length ? el('div', { class: 'cd-ws-actions' }, press) : null].filter(Boolean));
      if (!choose.childElementCount) press.focus({ preventScroll: true });
    } catch (error) { if (mine === ticket) failedWith(error, () => look(change)); }
  }
  async function commit(change, press, ids) {
    press.disabled = true;
    try {
      const { changed, refused, orders = [] } = await askServer(kind, ids, change, false);
      s.saves += 1;
      for (const id of changed) s.mine.add(id);
      // An order stands in its line from this answer, so the next Run now takes those who were not asked for yet.
      for (const { id, customer } of orders) rowOf(customer)?.orders.unshift({ id, kind: 'run', state: 'waiting', askedAt: new Date().toISOString(), askedBy: 'you' });
      choose.replaceChildren();
      out.replaceChildren(...[el('p', { class: 'ctl-sentence', text: sentence(kind, changed.length, refused, true) }), why(refused), el('div', { class: 'cd-ws-actions' }, act('Close', closeSheet))].filter(Boolean));
      out.focus({ preventScroll: true });
      s.picked.clear();
      paint(); // the bar goes now: closed before the list is back, the sheet would give the keyboard to a button that goes a moment later
      await load(); // once, after all of them
    } catch (error) { failedWith(error, () => look(change)); }
  }

  if (kind === 'change') {
    // The note for the writer is about one person, and Start and Pause have their own buttons.
    const list = s.catalogue.filter((entry) => entry.who === 'ops' && !['running', 'gh.note'].includes(entry.key));
    const which = pick('Setting', 'setting', { choices: list.map((entry) => ({ value: entry.key, label: (entry.part ? entry.part + ': ' : '') + entry.label })) }), slot = el('div');
    which.addEventListener('change', ({ target }) => {
      const entry = target === which.field && list.find((one) => one.key === which.field.value);
      if (!entry) return;
      ticket += 1;
      out.replaceChildren();
      const whole = ['list', 'hours'].includes(entry.kind);
      slot.replaceChildren(settingBox(entry, { value: whole ? entry.standard : undefined, blank: true, none: entry.standard !== null ? '' : entry.home === 'engine_settings' ? 'The shared value' : valueText(entry, null), change: (value) => look(changeOf(entry, value)) }));
      if (whole) look(changeOf(entry, entry.standard));
    });
    choose.append(which, slot);
  } else if (kind === 'copy') {
    const from = pick('Customer', 'from', { choices: s.rows.map((row) => ({ value: row.id, label: row.name, more: row.ownSettings ? plural(row.ownSettings, 'own value') : 'no own value' })) });
    from.addEventListener('change', ({ target }) => { if (target === from.field && from.field.value) look({ copyFrom: from.field.value }); });
    choose.append(from);
  } else if (kind === 'until') {
    choose.append(dayBox('Look who this is for', (day) => look({ pausedUntil: day })));
    choose.querySelector('input').addEventListener('input', () => { ticket += 1; out.replaceChildren(); }); // another day needs another look
  } else look(words.change);
}

function chooseShown(on) {
  for (const row of seen().slice(0, s.shown)) if (on) s.picked.add(row.id); else s.picked.delete(row.id);
  paintRows();
}
function paintBulk() {
  const shown = seen().slice(0, s.shown), count = s.picked.size, on = shown.filter((row) => s.picked.has(row.id)).length;
  part.all.checked = Boolean(on) && on === shown.length;
  part.all.indeterminate = Boolean(on) && on < shown.length;
  for (const line of part.body.children) line.classList.toggle('is-selected', s.picked.has(line.dataset.customer));
  part.bulk.hidden = !count;
  if (!count) { part.bulk.replaceChildren(); return; }
  const ids = [...s.picked], many = count > MOST;
  const button = (kind, text, run = () => askMany(kind, ids)) => el('button', { type: 'button', class: 'button secondary compact', 'data-id': 'bulk:' + kind, text, disabled: many, onclick: run });
  // Who is the lead is no setting of the tool, so it has no preview: the menu of all screens, and Undo in its message.
  const lead = async ({ currentTarget }) => { if (await chooseLead(currentTarget, ids.map(rowOf))) { s.picked.clear(); paintRows(); } };
  keepFocus(part.bulk, () => part.bulk.replaceChildren(el('strong', { class: 'ct-bulk-count', role: 'status', text: many ? count + ' chosen, at most ' + MOST : count + ' chosen' }),
    el('div', { class: 'ctl-bulk-row' }, on < shown.length ? el('button', { type: 'button', class: 'button secondary compact', 'data-id': 'bulk:all', text: 'All ' + shown.length + ' shown', onclick: () => chooseShown(true) }) : null,
      button('start', 'Start'), button('pause', 'Pause'), button('until', 'Pause until'), button('run', 'Run now'), button('connect', 'Send connect email'), button('change', 'Change'), button('lead', 'Lead', lead), button('outreach', 'Start outreach', ({ currentTarget }) => import('/staff-outreach.js').then(({ startOutreach }) => startOutreach(currentTarget, { customers: ids }))), button('copy', 'Copy from'), button('clear', 'Use shared values')),
    el('button', { type: 'button', class: 'button secondary compact ctl-clear', 'data-id': 'bulk:none', text: 'Clear', 'aria-label': 'Choose nobody', onclick: () => { s.picked.clear(); paintRows(); part.all.focus(); } })));
}

// ---------- The address ----------
const address = (more = {}) => { const query = new URLSearchParams({ ...(s.view === 'customers' ? {} : { view: s.view }), ...Object.fromEntries(Object.entries(more).filter(([, value]) => value)) }).toString(); return '#control' + (query ? '?' + query : ''); };
let read = ''; // what of the address is on screen already
const write = (how, more) => { const next = address(more); read = next.split('?')[1] || ''; history[how](how === 'pushState' ? null : history.state, '', location.pathname + location.search + next); };
const stay = (more) => { if (/^#(control|engine)\b/.test(location.hash)) write('replaceState', more); };
const inAddress = () => { const { customer, state } = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || '')); return { customer, state }; };
let shownRun = '';
function openRun(id, opener = null) {
  const now = s.view === 'runs' ? inAddress() : {}, from = startedFrom();
  stay({ ...now, run: id });
  shownRun = id;
  runSheet(id, { opener, closed: () => { shownRun = ''; stay(now); giveBack(from); } });
}
function showSettings(id) {
  const row = rowOf(id), from = startedFrom();
  stay({ settings: id });
  openSettings({ id, name: row?.name, closed: () => { stay(); giveBack(from); } });
}
function setView(view, more = {}) {
  s.view = view;
  write('pushState', more);
  show(more);
}
function show({ customer = '', state = '', page = '' } = {}) {
  byId('control-views').replaceChildren(el('div', { class: 'cd-seg', role: 'group', 'aria-label': 'Part of Control' }, VIEWS.map(([id, text]) => el('button', { type: 'button', text, 'aria-pressed': String(id === s.view), onclick: ({ currentTarget }) => {
    if (id === s.view) return;
    setView(id);
    byId('control-views').querySelectorAll('button')[[...VIEWS.map(([name]) => name)].indexOf(id)].focus({ preventScroll: true });
    currentTarget.blur?.();
  } }))));
  // On a phone the row slides: the chosen part is brought into sight.
  const views = byId('control-views').firstChild, chosen = views.querySelector('[aria-pressed="true"]');
  if (chosen && views.scrollWidth > views.clientWidth) views.scrollLeft = chosen.offsetLeft - views.offsetLeft - (views.clientWidth - chosen.offsetWidth) / 2;
  say(feedback, '');
  s.runs = null;
  if (s.view === 'customers') { if (s.rows) { paint(); follow(); } else load(); }
  else if (s.view === 'runs') withCustomers(() => { const box = el('div'); root.replaceChildren(box); s.runs = runsView(box, { customers: s.rows, customer, state, opened: openRun, filtered: (now) => stay(now) }); });
  else if (s.view === 'rules') rulesPages(page);
  // A value for everybody can move every line, so the list is read again when it is opened.
  else if (s.view === 'outreach') { const box = el('div'); root.replaceChildren(box); import('/staff-outreach.js').then((screen) => screen.outreachControl(box, { owner: s.me.can.has('settings') }), (error) => say(feedback, error.message, true)); }
  else { const box = el('div'); root.replaceChildren(box); defaultsView(box, { owner: s.me.can.has('settings'), changed: () => { s.all = true; } }); }
}
// The two pages of "CV and prompts": what the AI is told, and how the CV looks.
function rulesPages(page) {
  const box = el('div'), seg = el('div', { class: 'cd-seg ctl-pages', role: 'group', 'aria-label': 'Part of CV and prompts' });
  const see = (id) => {
    [...seg.children].forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.page === id)));
    if (id === 'templates') import('/staff-cv-templates.js').then((screen) => screen.templatesView(box), (error) => say(feedback, error.message, true)); else rulesView(box, { owner: s.me.can.has('settings') });
  };
  seg.append(...[['rules', 'Prompts'], ['templates', 'CV templates']].map(([id, text]) => el('button', { type: 'button', text, 'data-page': id, onclick: ({ currentTarget }) => {
    if (currentTarget.getAttribute('aria-pressed') === 'true') return;
    stay(id === 'templates' ? { page: id } : {});
    see(id);
  } })));
  root.replaceChildren(seg, box);
  see(page === 'templates' ? page : 'rules');
}
// The runs are filtered by a customer of the list, so it is read first.
async function withCustomers(next) {
  const view = s.view;
  if (!s.rows) await load();
  if (s.rows && s.view === view) next();
}
function readAddress() {
  const [name, query = ''] = location.hash.slice(1).split('?');
  // A link in the sheet of a run, or the way back: the sheet goes with its address, and the address stays as it is.
  if (shownRun && new URLSearchParams(query).get('run') !== shownRun) closeSheet();
  const at = Object.fromEntries(new URLSearchParams(query));
  if (!['control', 'engine'].includes(name) || (s.view && read === query && (at.run || '') === shownRun)) return;
  read = query;
  s.view = at.run && !at.view ? 'runs' : VIEWS.some(([id]) => id === at.view) ? at.view : 'customers';
  show(at);
  if (at.run) openRun(at.run);
  else if (at.settings) showSettings(at.settings);
}

whenStaffReady((session) => {
  if (!panel || !session.can.has('ops')) return;
  s.me = session;
  bindTips();
  readAddress();
  if (!s.view) { s.view = 'customers'; show(); }
  for (const name of ['hashchange', 'popstate']) window.addEventListener(name, readAddress);
  onTabOpen(panel, follow);
  window.addEventListener('gh:changed', hear);
  window.addEventListener('gh:live', watch);
  // The lead, given on this page: the answer says it already.
  window.addEventListener('gh:work-changed', ({ detail: { leads } }) => {
    if (!s.rows || !leads.length) return;
    s.saves += 1; // an answer that is on its way can be older
    for (const { id, lead } of leads) { const row = rowOf(id); if (row) row.lead = lead; }
    paint();
  });
  window.addEventListener('gh:customer-changed', ({ detail }) => {
    if (detail.all) s.all = true; // somebody left the team, and their customers have another lead
    if (detail.live || !detail.id || !s.rows) return;
    s.saves += 1;
    if (detail.engine) { apply(detail.id, detail.engine); paint(); } else { s.stale.add(detail.id); follow(); }
  });
});
