// The Overview tab of a customer's window (staff-customer-window.js): the path from CV to offer, this week against the goal, what waits for the
// team, the switch of the applying tool, how to reach the customer, the team's tasks, and what they sent before they had an account.
import { api, dateLabel } from '/portal-shared.js';
import { chart } from '/staff-charts.js';
import { newTask, whatsappLink } from '/staff-crm-kit.js';
import { givesWork, openLeads, whose, workName } from '/staff-give.js';
import { scorer, scoreText } from '/staff-scores.js';
import { act, applyStatus, average, chip, copyButton, el, engineSave, engineShown, engineStep, facts, fold, later, line, linkedinControl, longDay, meter, note, outLink, part, paying, person,
  plural, reached, shortList, when, words } from '/staff-customer-kit.js';

const DELIVERED = { not_started: 'Not started', in_progress: 'In progress', delivered: 'Delivered' };

// The CVs in numbers, then the way of the roles from found to offer. Each opens the tab it is about, with the list it counts.
function path(pane, detail) {
  const roles = detail.applications;
  const cv = detail.deliverables.find((item) => item.service === 'cv');
  const scores = roles.filter((item) => item.cvVersionId && Number.isFinite(item.atsScore) && item.atsKind !== 'requirements').map((item) => item.atsScore);
  const count = (step) => roles.filter((item) => reached(item)[step]).length;
  const steps = [cv ? ['CV rewrite', DELIVERED[cv.status], 'services'] : null, ['Tailored CVs', String(roles.filter((item) => item.cvVersionId).length), 'resume'], scores.length ? [scorer('ats-hound') + ', average', String(average(scores)), 'resume'] : null].filter(Boolean);
  return [el('ol', { class: 'cd-path', 'aria-label': 'Their CVs' }, steps.map(([label, value, tab]) => el('li', {},
    el('button', { type: 'button', 'aria-label': label + ': ' + value, onclick: () => pane.go(tab) }, el('strong', { text: value }), el('span', { text: label }))))),
  part('', chart({ id: 'customer', title: 'From found to offer', lying: true, empty: 'No role was found for this customer yet.', parts: [{ name: 'Roles', tone: 'main' }], open: ({ filter }) => pane.go('jobs', { filter }),
    rows: [['Found', roles.length, 'all'], ['Chosen', count('approved'), 'chosen'], ['Applied', count('submitted'), 'applied'], ['Answered', count('reply'), 'reply'], ['Interviews', count('interview'), 'interview'], ['Offers', count('offer'), 'offer']]
      .map(([name, value, filter]) => ({ name, n: [value], filter })) }))];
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

function week(pane) {
  const { row } = pane, goal = row.weeklyGoal || 0;
  return part('This week', el('p', { class: 'cd-ws-big', text: goal ? row.appliedThisWeek + ' of ' + goal + ' applied' : row.appliedThisWeek + ' applied' }),
    goal ? meter(row.appliedThisWeek / goal, 'This week toward the goal', row.appliedThisWeek >= goal ? 'good' : '') : note('No weekly goal yet.'),
    row.team || row.deleting ? null : el('div', { class: 'cd-ws-actions' }, act(goal ? 'Change the goal' : 'Set a weekly goal', () => settings(pane, 'rhythm'))));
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
function engine(pane, first) {
  const { row } = pane;
  const box = part('Applying for them');
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  const show = (auto) => {
    const { action, label, can } = engineStep(auto);
    row.autopilotState = { ...row.autopilotState, ...auto };
    const save = async (data, done) => {
      const answer = await engineSave(pane.id, auto.version, data);
      show(answer);
      pane.changed();
      return done;
    };
    const press = act(label, async () => {
      press.disabled = true;
      said.textContent = '';
      said.removeAttribute('data-error');
      try { said.textContent = await save({ action }, action === 'pause' ? 'Paused. Nothing new goes out for this customer.' : 'Started. The next run works for this customer.'); }
      catch (error) {
        said.textContent = error.message;
        said.setAttribute('data-error', '');
        // Somebody else changed it: the switch as it stands now, with the reason still under it.
        await pane.again('autopilot').then(show, () => { press.disabled = false; });
      }
      said.focus();
    }, { class: 'button ' + (action === 'pause' ? 'secondary' : 'primary') + ' compact', disabled: can ? null : true });
    const run = auto.lastRun;
    const [word, tone] = applyStatus(row);
    box.replaceChildren(el('div', { class: 'cd-ws-row' }, el('h3', { text: 'Applying for them' }), chip(word, tone)), note(switches(row, auto)),
      ...(can || !auto.missing?.length ? [] : [el('ul', { class: 'cd-needs' }, auto.missing.map((text) => el('li', { text })))]),
      facts([['Last run', run ? when(run.finishedAt) + ' · ' + (run.found ?? 0) + ' found · ' + plural(run.built ?? 0, 'CV') + ' made' + (run.avgAts == null ? '' : ' · average ' + scoreText(run.avgAts, 'ats-hound')) : 'None yet'],
        ['Employer emails', auto.mailbox ? 'Read from their job mailbox' : auto.mailboxReconnect ? 'Mailbox has to be connected again' : 'No job mailbox connected', auto.mailboxReconnect ? 'warn' : '']]),
      ...(run?.problems?.length ? [fold('Problems in the last run', String(run.problems.length), () => el('ul', { class: 'cd-needs' }, run.problems.map((text) => el('li', { text }))))] : []),
      el('div', { class: 'cd-ws-actions' }, press, act('Settings', () => settings(pane, 'search')),
        row.serviceMode === 'active' ? null : act('Details', () => pane.go('details'))), said);
  };
  show(first);
  return box;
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
  const { row } = pane;
  return [
    lead(pane),
    later(() => pane.ask('progress'), (detail) => path(pane, detail), 'the numbers'),
    el('div', { class: 'cd-ws-grid' }, week(pane), todo(pane)),
    el('div', { class: 'cd-ws-grid' }, engineShown(row) ? later(() => pane.ask('autopilot'), (auto) => engine(pane, auto), 'the switch') : null, later(() => pane.ask('file'), (file) => contact(pane, file), 'the contact details')),
    engineShown(row) ? later(() => Promise.all([import('/staff-outreach.js'), api('/api/staff/outreach/customers/' + encodeURIComponent(pane.id))]), ([screen, card]) => screen.outreachCard(card), 'the HR emails') : null,
    later(() => pane.ask('file'), (file) => [tasks(pane, file.tasks), before(file.before)], 'tasks'),
  ];
}
