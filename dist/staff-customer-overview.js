// The Overview tab of a customer's window (staff-customer-window.js): the path from CV to offer, this week against the goal, what waits for the
// team, the switch of the applying engine, how to reach the customer, the team's tasks, and what they sent before they had an account.
import { api, dateLabel } from '/portal-shared.js';
import { newTask, whatsappLink } from '/staff-crm-kit.js';
import { scorer, scoreText } from '/staff-scores.js';
import { act, average, chip, copyButton, el, engineSave, engineShown, engineStep, facts, fold, labelled, later, line, linkedinControl, meter, miniForm, note, outLink, part, paying, person,
  plural, reached, shortList, when, words } from '/staff-customer-kit.js';

const DELIVERED = { not_started: 'Not started', in_progress: 'In progress', delivered: 'Delivered' };

// From CV to offer: each step opens the tab it is about.
function path(pane, detail) {
  const roles = detail.applications;
  const cv = detail.deliverables.find((item) => item.service === 'cv');
  const scores = roles.filter((item) => item.cvVersionId && Number.isFinite(item.atsScore) && item.atsKind !== 'requirements').map((item) => item.atsScore);
  const count = (step) => String(roles.filter((item) => reached(item)[step]).length);
  const steps = [cv ? ['CV rewrite', DELIVERED[cv.status], 'services'] : null, ['Tailored CVs', String(roles.filter((item) => item.cvVersionId).length), 'resume'], scores.length ? [scorer('ats-hound') + ', average', String(average(scores)), 'resume'] : null,
    ['Roles found', String(roles.length), 'jobs', 'all'], ['Applied', count('submitted'), 'jobs', 'applied'], ['Replied', count('reply'), 'jobs', 'reply'], ['Interviews', count('interview'), 'jobs', 'interview'],
    ['Offers', count('offer'), 'jobs', 'offer']].filter(Boolean);
  return el('ol', { class: 'cd-path', 'aria-label': 'From CV to offer' }, steps.map(([label, value, tab, filter]) => el('li', {},
    el('button', { type: 'button', 'aria-label': label + ': ' + value, onclick: () => pane.go(tab, { filter }) }, el('strong', { text: value }), el('span', { text: label })))));
}

function week(pane) {
  const { row } = pane;
  const box = part('This week');
  const show = () => {
    const goal = row.weeklyGoal || 0;
    box.replaceChildren(el('h3', { text: 'This week' }), el('p', { class: 'cd-ws-big', text: goal ? row.appliedThisWeek + ' of ' + goal + ' applied' : row.appliedThisWeek + ' applied' }),
      goal ? meter(row.appliedThisWeek / goal, 'This week toward the goal', row.appliedThisWeek >= goal ? 'good' : '') : note('No weekly goal yet.'),
      el('div', { class: 'cd-ws-actions' }, act(goal ? 'Change the goal' : 'Set a weekly goal', edit)));
  };
  function edit() {
    const form = miniForm('Weekly goal', labelled('Applications a week', 'weeklyGoal', { kind: 'number', min: '1', max: '250', step: '1', inputmode: 'numeric', required: true, value: row.weeklyGoal || '' }), 'Save goal', async (sent) => {
      const weeklyGoal = Number(sent.elements.weeklyGoal.value);
      await api(person(pane.id, 'weekly-goal'), { method: 'PUT', data: { weeklyGoal } });
      row.weeklyGoal = weeklyGoal;
      show();
      pane.say('Weekly goal saved. The customer sees it on their dashboard.');
      pane.changed();
    }, { onCancel: () => { show(); box.querySelector('button').focus(); } });
    box.querySelector('.cd-ws-actions').replaceWith(form);
    form.elements.weeklyGoal.focus();
  }
  show();
  return box;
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

// ---------- The applying engine ----------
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
    box.replaceChildren(el('h3', { text: 'Applying for them' }),
      ...(can || !auto.missing?.length ? [] : [el('ul', { class: 'cd-needs' }, auto.missing.map((text) => el('li', { text })))]),
      facts([['Last run', run ? when(run.finishedAt) + ' · ' + (run.found ?? 0) + ' found · ' + plural(run.built ?? 0, 'CV') + ' made' + (run.avgAts == null ? '' : ' · average ' + scoreText(run.avgAts, 'ats-hound')) : 'None yet'],
        ['Employer emails', auto.mailbox ? 'Read from their job mailbox' : auto.mailboxReconnect ? 'Mailbox has to be connected again' : 'No job mailbox connected', auto.mailboxReconnect ? 'warn' : '']]),
      ...(run?.problems?.length ? [fold('Problems in the last run', String(run.problems.length), () => el('ul', { class: 'cd-needs' }, run.problems.map((text) => el('li', { text }))))] : []),
      el('div', { class: 'cd-ws-actions' }, press),
      fold('Daily limit', auto.dailyCap + ' a day', () => miniForm('Daily limit', labelled('Applications a day, 1 to 20', 'dailyCap', { kind: 'number', min: '1', max: '20', step: '1', inputmode: 'numeric', required: true, value: String(auto.dailyCap) }), 'Save limit',
        (form) => save({ action: 'cap', dailyCap: Number(form.elements.dailyCap.value) }).then(() => { said.textContent = 'Daily limit saved.'; said.removeAttribute('data-error'); }), { tone: 'secondary' })), said);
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
  const rows = [...open, ...list.filter((item) => item.doneAt)].map((item) => line(item.title, [item.assignee, item.doneAt ? 'done ' + when(item.doneAt) : item.dueOn ? 'due ' + dateLabel(item.dueOn) : ''].filter(Boolean).join(' · '), chip(words(item.status), TASK[item.status] || 'muted')));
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
    later(() => pane.ask('progress'), (detail) => path(pane, detail), 'the numbers'),
    el('div', { class: 'cd-ws-grid' }, week(pane), todo(pane)),
    el('div', { class: 'cd-ws-grid' }, engineShown(row) ? later(() => pane.ask('autopilot'), (auto) => engine(pane, auto), 'the switch') : null, later(() => pane.ask('file'), (file) => contact(pane, file), 'the contact details')),
    later(() => pane.ask('file'), (file) => [tasks(pane, file.tasks), before(file.before)], 'tasks'),
  ];
}
