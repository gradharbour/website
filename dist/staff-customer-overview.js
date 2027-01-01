// The Overview tab of a customer's window (staff-customer-window.js): their dashboard (staff-board.js) with the switch of the applying tool in
// Today. Under it who is the lead, what waits for the team, how the applying stands, how to reach the customer, their CVs in numbers, HR emails,
// the team's tasks, and what they sent before they had an account.
import { api, dateLabel } from '/portal-shared.js';
import { boardGraphs, boardNewest, boardReminders, boardReplies, boardTiles, boardToday, nextRunText } from '/staff-board.js';
import { chart } from '/staff-charts.js';
import { newTask, whatsappLink } from '/staff-crm-kit.js';
import { givesWork, openLeads, whose, workName } from '/staff-give.js';
import { scorer, scoreText } from '/staff-scores.js';
import { RUN_STEPS, act, applyStatus, average, chip, coming, copyButton, dayGoalPick, el, engineSave, engineShown, engineStep, facts, fold, later, line, linkedinControl, longDay, note, outLink, part, paying, openMailbox,
  plural, reached, shortList, when, words } from '/staff-customer-kit.js';

const DELIVERED = { not_started: 'Not started', in_progress: 'In progress', delivered: 'Delivered' };

// The CVs in numbers. Each opens the tab it is about.
function path(pane, detail) {
  const roles = detail.applications;
  const cv = detail.deliverables.find((item) => item.service === 'cv');
  const scores = roles.filter((item) => item.cvVersionId && Number.isFinite(item.atsScore) && item.atsKind !== 'requirements').map((item) => item.atsScore);
  const steps = [cv ? ['CV rewrite', DELIVERED[cv.status], 'services'] : null, ['Tailored CVs', String(roles.filter((item) => item.cvVersionId).length), 'resume'], scores.length ? [scorer('ats-hound') + ', average', String(average(scores)), 'resume'] : null].filter(Boolean);
  return el('ol', { class: 'cd-path', 'aria-label': 'Their CVs' }, steps.map(([label, value, tab]) => el('li', {},
    el('button', { type: 'button', 'aria-label': label + ': ' + value, onclick: () => pane.go(tab) }, el('strong', { text: value }), el('span', { text: label })))));
}
// The way of the roles from found to offer, each bar with the list it counts.
function steps(pane, { applications: roles }) {
  const count = (step) => roles.filter((item) => reached(item)[step]).length;
  const applied = count('submitted');
  return part('', chart({ id: 'customer', title: 'From found to offer', lying: true, empty: 'No role was found for this customer yet.', parts: [{ name: 'Roles' }],
    says: applied ? 'Applied for ' + applied + ' of ' + plural(roles.length, 'role') : '', side: ({ name, n: [value] }) => (value && name !== 'Found' ? Math.round(value / roles.length * 100) + '%' : ''), open: ({ filter }) => pane.go('jobs', { filter }),
    rows: [['Found', roles.length, 'all'], ['Chosen', count('approved'), 'chosen'], ['Applied', applied, 'applied'], ['Answered', roles.filter((item) => item.answered).length, 'reply'], ['Interviews', count('interview'), 'interview'], ['Offers', count('offer'), 'offer']]
      .map(([name, value, filter]) => ({ name, n: [value], filter })) }));
}

// The settings of the applying tool have one place, the sheet of Control. It opens beside the page, so this window makes room for it.
async function settings(pane, tab) {
  const { openSettings } = await import('/staff-engine-sheet.js');
  const { row } = pane, box = document.querySelector('.cd-ws');
  // First the window gives the keyboard back to where it was opened, then the sheet takes it.
  await new Promise((done) => { box.addEventListener('close', done, { once: true }); box.close(); });
  openSettings({ id: pane.id, name: row.name || row.email, tab });
}

// Who is the lead, and whose the open roles are.
const OPEN = ['ready-to-decide', 'ready-to-apply', 'needs-person'];
function lead(pane) {
  if (pane.row.team) return null;
  const change = el('button', { type: 'button', class: 'button secondary compact cd-drop', 'aria-haspopup': 'listbox', disabled: !givesWork(), onclick: () => openLeads(change, [{ id: pane.id, name: pane.row.name || pane.row.email, lead: pane.row.lead }]) });
  const print = el('p', { class: 'cd-ws-sub', role: 'status' });
  const show = async () => {
    const { row } = pane;
    change.textContent = workName(row.lead);
    change.setAttribute('aria-label', 'Lead: ' + workName(row.lead) + '. Change');
    const roles = (await pane.ask('progress')).applications.filter((item) => OPEN.includes(item.queue));
    const others = new Map();
    for (const { person } of roles) if (person !== row.lead) others.set(person, (others.get(person) || 0) + 1);
    print.textContent = roles.length ? plural(roles.length, 'open role') + [...others].map(([person, count]) => ', ' + (count === roles.length ? 'all' : count) + (count === 1 ? ' is' : ' are') + (person ? ' with ' + workName(person) : ' with nobody')).join('') : 'No open role now.';
  };
  pane.given = () => show().catch(() => {});
  show().catch(() => {}); // why it did not load stands under the numbers
  return el('div', { class: 'cd-ws-lead' }, el('span', { class: 'cd-ws-lead-name', text: 'Lead' }), change, print);
}

// What waits for the team, each with the place where it is done. The server writes the lines (behind in customer-services.mjs).
function todo(pane) {
  const { row } = pane;
  const place = (text) => (/decide/.test(text) ? ['Decide', 'jobs', { filter: 'waiting' }] : /weekly goal/i.test(text) ? ['Approved roles', 'jobs', { filter: 'approved' }] : /Permission/.test(text) ? ['Details', 'details', { part: 'Right to work' }] : null);
  const items = row.behind.map((text) => { const go = place(text); return line(text, null, go ? act(go[0], () => pane.go(go[1], go[2]), { 'aria-label': go[0] + ': ' + text }) : null); });
  if (row.deleting) items.push(line('This account is being deleted', 'Nothing more is done for this customer.'));
  else if (!row.team && !paying(row)) items.push(line(row.autopilotState?.state === 'service-ended' ? 'The paid service has ended' : 'No paid service yet', 'Nothing is done for this customer until an owner gives one.', act('Services', () => pane.go('services'))));
  return part('What waits for the team', row.team ? note('A team account: nothing is counted here.') : items.length ? el('ul', { class: 'cd-cv-list' }, items) : note('Nothing.'));
}

// ---------- The applying tool ----------
// Two switches have to be on: the customer's applications (consent, in Details) and the tool (Start and Pause, here and in Control). One
// sentence says how the two stand and names the one that is off.
function switches(row, auto) {
  const agreed = row.serviceMode === 'active';
  if (agreed && auto.running) return auto.state === 'running' ? 'On: their applications in Details, and the tool here.' : 'Both switches are on, and still nothing is done.';
  if (auto.pausedUntil) return 'Paused until ' + longDay(auto.pausedUntil) + '. The tool starts again by itself in the morning of that day' + (agreed ? '.' : ', if their applications are on in Details by then. If not, press Start here later.');
  if (agreed) return 'The tool is off here. Their applications are on in Details.';
  return auto.running ? 'Their applications are off in Details, so nothing is done. The tool is on here.' : 'Their applications are off in Details, and the tool is off here.';
}
// What happens now, in one line: which computer works for them and at what, what waits for a look, and what only a person can answer.
function liveText(own, on) {
  const { nextRun: next, work, ready, needs, missed } = own || {};
  const now = next?.state === 'now' ? (work?.computer || 'A computer') + ' ' + (RUN_STEPS[work?.step]?.replace(/^./, (first) => first.toLowerCase()) || 'is at work') + (work?.total ? ', ' + (work.done || 0) + ' of ' + work.total : '') + '.'
    : next?.state === 'asked' ? on ? 'Asked for. A computer begins in a moment.' : 'Asked for. It begins when a computer is on.'
    : next?.state === 'facts' ? 'The CV is read. Confirm its facts once, then the work goes on by itself.' : missed ? 'The last start did nothing. ' + missed : '';
  return [now, ready ? plural(ready, 'job') + (ready === 1 ? ' is' : ' are') + ' ready to look at.' : '', needs ? plural(needs, 'question') + ' for you.' : ''].filter(Boolean).join(' ');
}
// The button and what it did stand in Today (press), how it stands and what is missing on a card of its own (box).
// redraw: the dashboard again with new numbers, after a press here.
function engine(pane, redraw) {
  let last = null; // the switch as it was heard last. The customer's line (pane.row) is another one after every change, so it is never kept here.
  let next = null; // when it works again (nextRun of the dashboard's answer)
  const live = el('p', { class: 'cb-live', hidden: true });
  let timer = 0;
  // While a computer works or is about to, the line is read again three times a minute. Only the line: what somebody has open stays as it is.
  const follow = (board) => {
    clearTimeout(timer);
    const own = board?.customers[0], text = liveText(own, board?.tool.on);
    live.replaceChildren(text, ...(own?.nextRun?.state === 'facts' ? [act('Look and confirm', () => pane.go('details', { part: 'Facts for the CV' }), { class: 'button primary compact' })] : []));
    live.hidden = !text;
    if (['now', 'asked'].includes(own?.nextRun?.state)) timer = setTimeout(async () => { if (press.isConnected && !document.hidden) follow(await pane.again('board').catch(() => board)); else if (press.isConnected) follow(board); }, 20000);
  };
  const press = el('div', { class: 'cb-press' }), box = part('Applying for them');
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };
  // When it works again is another time now. What the press did is saved, so numbers that do not come change nothing here.
  const again = async () => { const board = await pane.again('board').catch(() => null); if (!board) return; next = board.customers[0]?.nextRun; follow(board); show(last); redraw(board); };
  const show = (auto) => {
    const { action, label, can } = engineStep(auto), works = auto.running && auto.state === 'running', { row } = pane;
    last = auto;
    row.autopilotState = { ...row.autopilotState, ...auto };
    // Start asks who, which computer and how many first (staff-start.js). While it is on, the same window changes them.
    const form = async (running) => (await import('/staff-start.js')).openStart({ id: pane.id, name: row.name || row.email, lead: row.lead ?? null, running }, { go: (tab, options) => pane.go(tab, options), done: async (saved, text) => { show(saved); pane.changed(); tell(text); await again(); said.focus(); } });
    const step = act(label, async () => {
      if (action === 'start') { await form(false).catch((error) => tell('This did not open: ' + error.message, true)); return; }
      step.disabled = true;
      tell('');
      try {
        show(await engineSave(pane.id, auto.version, { action }));
        pane.changed();
        tell('Paused. Nothing new goes out for this customer.');
        await again();
      } catch (error) {
        tell(error.message, true);
        // Somebody else changed it: the switch as it stands now, with the reason still under it.
        await pane.again('autopilot').then(show, () => { step.disabled = false; });
      }
      said.focus();
    }, { class: 'button ' + (action === 'pause' ? 'secondary' : 'primary') + ' compact' });
    const run = works && !['now', 'asked', 'facts'].includes(next?.state) ? act('Run now', async () => {
      run.disabled = true;
      tell('');
      try {
        const { asked, refused } = await api('/api/staff/engine/orders', { method: 'POST', data: { kind: 'run', customers: [pane.id] } });
        if (!asked.length) throw new Error(refused[0]?.why || 'Nothing was asked for.');
        run.remove();
        tell('Asked for. The next free computer starts the run.');
        pane.changed();
        await again();
      } catch (error) { run.disabled = false; tell(error.message, true); }
      said.focus();
    }, { class: 'button primary compact' }) : null;
    press.replaceChildren(live, el('div', { class: 'cd-ws-actions' }, run, step, action === 'pause' ? act('Who does it', () => form(true).catch((error) => tell('This did not open: ' + error.message, true))) : null, act(row.weeklyGoal ? 'Change the weekly goal' : 'Set a weekly goal', () => settings(pane, 'rhythm'))), said);
    const { lastRun } = auto, [word, tone] = applyStatus(row);
    box.replaceChildren(el('div', { class: 'cd-ws-row' }, el('h3', { text: 'Applying for them' }), chip(word, tone)), note(switches(row, auto)),
      ...(can || !auto.missing?.length ? [] : [el('ul', { class: 'cd-needs' }, auto.missing.map((text) => el('li', { text })))]),
      facts([['The last run', lastRun ? (lastRun.found ?? 0) + ' found · ' + plural(lastRun.built ?? 0, 'CV') + ' made' + (lastRun.avgAts == null ? '' : ' · average ' + scoreText(lastRun.avgAts, 'ats-hound')) : ''],
        ['Employer emails', auto.mailbox ? 'Read from their job mailbox' : auto.mailboxReconnect ? 'Mailbox has to be connected again' : 'No job mailbox connected', auto.mailboxReconnect ? 'warn' : '']]),
      ...(lastRun?.problems?.length ? [fold('Problems in the last run', String(lastRun.problems.length), () => el('ul', { class: 'cd-needs' }, lastRun.problems.map((text) => el('li', { text }))))] : []),
      el('div', { class: 'cd-ws-actions' }, act('Settings', () => settings(pane, 'search')),
        row.serviceMode === 'active' ? null : act('Details', () => pane.go('details'))));
  };
  const load = () => Promise.all([pane.ask('autopilot'), pane.ask('board').catch(() => null)]).then(([auto, board]) => { next = board?.customers[0]?.nextRun; follow(board); show(auto); }, (error) => press.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The switch did not load: ' + error.message }), act('Try again', load)));
  const loads = load();
  return { press: coming(press, loads), box: coming(box, loads), again };
}

// ---------- The dashboard ----------
function dashboard(pane, board, tool) {
  const { row } = pane, [own] = board.customers;
  const leave = (event, detail) => { document.querySelector('.cd-ws').close(); document.dispatchEvent(new CustomEvent(event, { detail })); }; // a task and an email open beside the page
  const how = { one: true, mailbox: pane.can.has('ops') ? () => openMailbox(pane) : null, list: (name, filter, only) => pane.go('jobs', { filter: filter === 'answered' ? 'reply' : filter, only: only && { ...only, name } }), role: (item) => pane.go('jobs', { job: item.role }),
    task: ({ id }) => leave('gh:open-task', { id }), mail: ({ mail }) => leave('gh:open-task', { id: 'mail-' + mail }) };
  const auto = row.autopilotState || {};
  const next = !tool ? '' : auto.state === 'running' ? nextRunText(own?.nextRun, board.tool.on) : auto.pausedUntil || own?.pausedUntil ? longDay(auto.pausedUntil || own.pausedUntil) : 'Not started';
  const places = own?.places ? el('span', { class: 'cb-places', text: own.places }) : '';
  return el('div', { class: 'cb' }, boardTiles(board, how), el('div', { class: 'cb-grid' },
    boardToday(board, how, { run: [...(tool && own ? [['Goal a day', dayGoalPick(own, row.name || row.email, board.dayGoals, { say: (text, error) => pane.say(text, error), done: tool.again })]] : []), ['Next run', next], ['Last run', tool ? own?.lastRun ? when(own.lastRun) : 'None yet' : ''], ['Places', places]],
      buttons: tool ? tool.press : row.team || row.deleting ? null : el('div', { class: 'cd-ws-actions' }, act(row.weeklyGoal ? 'Change the weekly goal' : 'Set a weekly goal', () => settings(pane, 'rhythm'))) }),
    boardReminders(board, how), boardNewest(board, how), boardReplies(board, how), ...boardGraphs(board, how), later(() => pane.ask('progress'), (detail) => steps(pane, detail), 'the steps')));
}

// ---------- The customer ----------
function contact(pane, { customer, linkedin }) {
  const { row } = pane;
  const phone = customer.phone;
  const chat = whatsappLink(phone);
  const by = !linkedin.by ? '' : linkedin.by === 'customer' ? 'added by the customer' : linkedin.by === 'application-service' ? 'from their form' : String(linkedin.by).startsWith('agent:') ? 'found by our software' : 'added by ' + linkedin.by;
  return part('Contact', facts([
    ['Email', el('span', { class: 'cd-ws-inline' }, el('a', { class: 'd-link', href: 'mailto:' + row.email, text: row.email }), copyButton('Copy', row.email))],
    ['Phone', phone ? el('span', { class: 'cd-ws-inline' }, el('a', { class: 'd-link', href: 'tel:' + phone.replace(/[^\d+]/g, ''), text: phone }), copyButton('Copy', phone), chat ? outLink(chat, 'WhatsApp') : null) : 'Not given'],
    ['LinkedIn', el('span', { class: 'cd-ws-inline' }, linkedinControl(row, (text, error) => { pane.say(text, error); if (!error) pane.changed(); }), by && row.linkedin ? el('small', { text: by }) : null)],
    ['Joined', dateLabel(row.joinedAt)],
    ['Last seen', customer.lastSeenAt ? when(customer.lastSeenAt) + (customer.lastSeenAction ? ' · ' + customer.lastSeenAction : '') : 'Not yet'],
    ['Next 1-on-1 session', row.nextSession ? dateLabel(row.nextSession) : 'None booked'],
  ]));
}

const TASK = { done: 'good', blocked: 'bad' };
function tasks(pane, list) {
  const open = list.filter((item) => !item.doneAt);
  const rows = [...open, ...list.filter((item) => item.doneAt)].map((item) => line(item.title, [item.doneAt ? item.assignee && workName(item.assignee) : item.person && whose(item), item.doneAt ? 'done ' + when(item.doneAt) : item.dueOn ? 'due ' + dateLabel(item.dueOn) : ''].filter(Boolean).join(' · '), chip(words(item.status), TASK[item.status] || 'muted')));
  // The form for a task opens beside the page, so this window makes room for it.
  const add = act('New task', () => { document.querySelector('.cd-ws').close(); newTask({ contactEmail: pane.row.email }); });
  return fold('Team tasks', open.length ? plural(open.length, 'open task') : 'None open', () => [shortList(rows, 'No task about this customer.'), el('div', { class: 'cd-ws-actions' }, add)]);
}

function before({ earlyAccessAt, leads, enquiries }) {
  const count = leads.length + enquiries.length + (earlyAccessAt ? 1 : 0);
  if (!count) return null;
  return fold('Before they had an account', plural(count, 'record'), () => el('ul', { class: 'cd-cv-list' },
    earlyAccessAt ? line('Early access', when(earlyAccessAt)) : null,
    leads.map((item) => line(words(item.source || 'lead'), [when(item.createdAt), [item.score == null ? '' : 'fit ' + item.score, item.cvScore == null ? '' : 'CV ' + item.cvScore, item.recommendedService ? 'suggested ' + words(item.recommendedService) : '',
      item.utmSource ? 'from ' + item.utmSource + (item.utmCampaign ? ' / ' + item.utmCampaign : '') : '', item.quoteSentAt ? 'quote sent ' + when(item.quoteSentAt) : ''].filter(Boolean).join(' · ')], chip(words(item.status), 'muted'))),
    enquiries.map((item) => line(item.message, [words(item.source || 'website') + ' · ' + when(item.sentAt), item.repliedAt ? 'answered ' + when(item.repliedAt) : ''], chip(words(item.status), item.repliedAt ? 'good' : 'muted')))));
}

export function overviewTab(pane) {
  const { row } = pane, numbers = el('div', { class: 'cd-later' }), tool = engineShown(row) ? engine(pane, (board) => numbers.replaceChildren(dashboard(pane, board, tool))) : null;
  numbers.append(later(() => pane.ask('board'), (board) => dashboard(pane, board, tool), 'the numbers'));
  return [
    numbers,
    lead(pane),
    el('div', { class: 'cd-ws-grid' }, todo(pane), tool?.box, later(() => pane.ask('file'), (file) => contact(pane, file), 'the contact details')),
    later(() => pane.ask('progress'), (detail) => path(pane, detail), 'the CVs in numbers'),
    engineShown(row) ? later(() => Promise.all([import('/staff-outreach.js'), api('/api/staff/outreach/customers/' + encodeURIComponent(pane.id))]), ([screen, card]) => screen.outreachCard(card), 'the HR emails') : null,
    later(() => pane.ask('file'), (file) => [tasks(pane, file.tasks), before(file.before)], 'tasks'),
  ];
}
