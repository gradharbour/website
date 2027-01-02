// The window behind "Start applying": who is responsible, who steps in, which computer works, how many CVs a day, and what is still missing with the
// button that puts it right. The same window changes these while the tool is on. Loaded when somebody presses the button.
//   openStart({ id, name, lead, running }, { done, go })   done(auto, text): saved, with the switch as it is now. go(tab, options): another tab of the customer
// Every answer has its own place on the server and is asked there again: the lead (team-work.mjs), who steps in (their own days away), the switch
// with the computer and the limit (applydesk-autopilot.mjs). The switch is saved last, so nothing starts when something before it was refused.
import { api, goTo } from '/portal-shared.js';
import { sampleDialog } from '/staff-cv-sample.js';
import { NOBODY, giveLeads, givesWork, load, mayHave, staffTeam, workName, you } from '/staff-give.js';
import { act, checkLine, el, engineSave, labelled, note, person, plural, sureForms } from '/staff-customer-kit.js';

const CAPS = [1, 2, 3, 5, 8, 10, 12, 15, 20];
const works = (row) => row.on && row.works !== 'paused' && !row.problem?.stops;
const ofWhom = (row) => (row.mine ? 'yours' : workName(row.holder));
const whyNot = (row) => (row.problem?.stops ? 'needs help' : row.works === 'paused' ? 'paused' : 'off now');

export async function openStart({ id, name, lead = null, running = false }, { done = () => {}, go = () => {} } = {}) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), body = el('div', { class: 'cd-form st-form' }, note('One moment…'));
  const box = sampleDialog((running ? 'Applying for ' : 'Start applying for ') + name, body);
  box.classList.add('st-dialog');
  const leave = (tab, options) => { box.close(); go(tab, options); };
  let auto, machines, facts, mail, team;
  try {
    // What only informs may fail alone: its line then says so.
    [auto, machines, facts, mail, team] = await Promise.all([api(person(id, 'autopilot')).then((answer) => answer.autopilot), api('/api/staff/computers'),
      api(person(id, 'facts')).catch(() => null), api(person(id, 'job-mailbox')).catch(() => null), staffTeam().catch(() => null)]);
  } catch (error) {
    if (box.isConnected) body.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'This did not load: ' + error.message }));
    return;
  }
  if (!box.isConnected) return;
  const can = running || ['ready', 'paused'].includes(auto.state);

  // ---- Who
  const leads = (team?.people || []).filter(({ role }) => mayHave(role, 'lead'));
  const who = labelled('Who is responsible?', 'lead', { options: [...leads.map((row) => [row.email, workName(row.email) + you(row.email) + ', ' + load(row)]), [NOBODY, 'Nobody (shared list)']], value: lead || NOBODY,
    disabled: !team || !givesWork(), hint: 'Gets every question about this customer.' });
  const standIn = el('div', { class: 'st-cover' });
  let cover = null; // { email, version, was }: who steps in for the person who is responsible, when we may change it
  async function drawCover() {
    const email = who.querySelector('select').value;
    cover = null;
    standIn.replaceChildren();
    if (email === NOBODY) return;
    const own = await api('/api/staff/work/people/' + encodeURIComponent(email)).catch(() => null);
    if (!own || who.querySelector('select').value !== email) return; // an admin sees only their own
    cover = { email, version: own.version, was: own.cover || '' };
    standIn.replaceChildren(labelled('Who steps in when ' + workName(email) + ' is away?', 'cover', { options: [['', 'Nobody'], ...own.mayCover.map((other) => [other, workName(other) + you(other)])], value: cover.was,
      hint: 'Counts for all customers of ' + workName(email) + '.' }));
  }
  who.querySelector('select').addEventListener('change', drawCover);

  // ---- Which computer, and how many
  const list = [...machines.computers].sort((a, b) => works(b) - works(a) || (a.label < b.label ? -1 : 1)), there = list.some((row) => row.name === auto.computer);
  const which = labelled('Which computer works for them?', 'computer', { options: [['', 'Automatic: the first one that is free'], ...list.map((row) => [row.name, row.label + ' (Claude, ' + ofWhom(row) + ')' + (works(row) ? '' : ', ' + whyNot(row))])], value: there ? auto.computer : '',
    hint: 'When the chosen one is off, the next free one goes on.' });
  const most = labelled('How many CVs a day, at most?', 'cap', { options: [...new Set([...CAPS, auto.dailyCap])].sort((a, b) => a - b).map((value) => [String(value), String(value)]), value: String(auto.dailyCap) });

  // ---- What has to be right
  const checks = el('ul', { class: 'ck-list', 'aria-label': 'What is ready and what is missing' });
  function drawChecks() {
    const on = list.filter(works), stuck = list.find((row) => row.on && row.works !== 'paused' && row.problem?.stops), chosen = list.find((row) => row.name === which.querySelector('select').value), rows = [];
    if (can) rows.push(checkLine('good', 'Service, CV and answers are complete'));
    else for (const text of auto.missing) rows.push(checkLine('bad', text, { side: /paid service/.test(text) ? act('Services', () => leave('services')) : /CV is not uploaded/.test(text) ? act('CVs', () => leave('resume')) : /data to be deleted/.test(text) ? null : act('Details', () => leave('details')) }));
    if (facts) rows.push(facts.state === 'confirmed' ? checkLine('good', 'Facts from the CV are confirmed') : facts.state === 'check' ? checkLine('warn', 'Facts from the CV wait for your look', { small: 'No CV is written before that.', side: act('Look', () => leave('details', { part: 'Facts for the CV' })) })
      : checkLine('wait', 'Facts from the CV are read first', { small: 'You confirm them once, then the CVs are written.' }));
    if (facts?.confirmed && facts.asked?.length) rows.push(checkLine('warn', 'Adverts ask for ' + plural(facts.asked.length, 'skill') + ' that no fact says', { small: 'Add the ones that are true, and more CVs score high enough.', side: act('Look', () => leave('details', { part: 'Facts for the CV' })) }));
    if (chosen && !works(chosen) && on.length) rows.push(checkLine('warn', chosen.label + ' is ' + whyNot(chosen), { small: on[0].label + ' starts instead.' }));
    else rows.push(on.length ? checkLine('good', (chosen || on[0]).label + ' is on', { small: !chosen && on.length > 1 ? plural(on.length, 'computer') + ' can start.' : '' })
      : stuck ? checkLine('warn', stuck.label + ' is on and can’t write CVs now', { small: stuck.problem.text, side: act('Computers', toComputers) })
      : checkLine('warn', 'No computer is on', { small: list.length ? 'The work begins when one is on.' : 'The work waits until one is added.', side: act(list.length ? 'Computers' : 'Add a computer', toComputers) }));
    rows.push(mailLine());
    rows.push(formsLine());
    // The last run wrote no CV, and said why.
    const { lastRun } = auto;
    if (lastRun && !lastRun.built && lastRun.problems.length) rows.push(checkLine('wait', 'The last run made no CV', { small: lastRun.problems[0], side: act('Pipeline', () => leave('jobs')) }));
    checks.replaceChildren(...rows);
  }
  // What happens after Approve. The switch is an owner's, for one customer at a time (windowFor in the ApplyJet settings).
  function formsLine() {
    if (auto.forms.on) return checkLine('good', 'After Approve, the form fills itself in', { small: 'A person looks at it and presses Submit.' });
    const on = auto.forms.mayChange && can ? act('Switch on', async () => {
      if (!sureForms(name)) return;
      on.disabled = true;
      try {
        await api('/api/staff/applydesk/window', { method: 'PUT', data: { customer: id, on: true } });
        auto.forms.on = true;
        drawChecks();
        tell('Switched on. After Approve the form is filled in by itself, up to Submit.');
      } catch (error) { on.disabled = false; tell(error.message, true); }
      said.focus();
    }) : null;
    return checkLine('warn', 'After Approve, a person fills in the form', { small: auto.forms.mayChange ? 'Switch it on, and a computer of the team does it, up to Submit.' : 'An owner can switch on that a computer does it.', side: on });
  }
  function mailLine() {
    if (!mail) return checkLine('warn', 'The inbox did not load', { side: act('Look', () => leave('account')) });
    if (['connected', 'silent'].includes(mail.state)) return checkLine('good', 'Inbox is connected');
    const asked = ['waiting', 'sent', 'opened'].includes(mail.connect?.state);
    const small = asked ? 'The link: ' + mail.connect.word.toLowerCase() + '.' : mail.self && mail.googleSet && !mail.left ? (running ? 'The link goes to the customer by itself in a few minutes.' : 'The link goes to the customer by itself when you start.') : 'You can start without it. Codes and answers of employers are not read yet.';
    if (!mail.googleSet || mail.left || mail.deleting) return checkLine('warn', 'Inbox is not connected', { small, side: act('Connect', () => leave('account')) });
    const send = act(asked ? 'Send again' : 'Send link', async () => {
      send.disabled = true;
      try {
        await api(person(id, 'connect-email'), { method: 'POST', data: {} });
        mail = await api(person(id, 'job-mailbox'));
        drawChecks();
        tell(mail.connect?.state === 'sent' ? 'The link went to the customer.' : 'The link goes out in a few minutes.');
      } catch (error) { send.disabled = false; tell(error.message, true); }
      said.focus();
    });
    return checkLine('warn', 'Inbox is not connected', { small, side: send });
  }
  async function toComputers() {
    box.close();
    document.querySelector('.cd-ws[open]')?.close();
    goTo('#team');
    const { openComputers } = await import('/staff-computers.js');
    openComputers(true);
  }
  which.querySelector('select').addEventListener('change', drawChecks);

  // ---- Save
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };
  const save = el('button', { type: 'submit', class: 'button primary compact', text: running ? 'Save' : 'Start applying', disabled: !can });
  const form = el('form', { class: 'cd-form st-form' }, el('div', { class: 'st-two' }, who, standIn, which, most), checks, said, el('div', { class: 'cd-actions' }, save, act('Cancel', () => box.close())));
  const of = (field) => form.elements[field]?.value ?? '';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    tell('');
    try {
      const to = of('lead') === NOBODY ? null : of('lead');
      if (givesWork() && team && to !== (lead || null)) {
        const answer = await giveLeads([{ id, name, lead }], to);
        if (!answer?.changed.length) throw new Error('The responsible teammate was not saved. Close this window and try again.');
        lead = to;
      }
      if (cover && of('cover') !== cover.was) {
        const saved = await api('/api/staff/work/people/' + encodeURIComponent(cover.email), { method: 'PATCH', data: { version: cover.version, cover: of('cover') || null } });
        cover = { ...cover, version: saved.version, was: saved.cover || '' };
      }
      const now = await engineSave(id, auto.version, { action: running ? 'cap' : 'start', dailyCap: Number(of('cap')), computer: of('computer') || null });
      const chosen = list.find((row) => row.name === now.computer);
      done(now, running ? 'Saved.' : 'Started. ' + (chosen && works(chosen) ? chosen.label + ' begins in a moment.' : list.some(works) ? 'The next free computer begins in a moment.' : 'It begins when a computer is on.'));
      box.close();
    } catch (error) {
      // Somebody else changed the switch: the window works with it as it stands now.
      auto = await api(person(id, 'autopilot')).then((answer) => answer.autopilot, () => auto);
      save.disabled = false;
      tell(error.message, true);
      said.focus();
    }
  });
  drawChecks();
  if (!can) tell('It can start when everything marked red is there.', true);
  body.replaceChildren(form);
  body.className = '';
  (can ? save : checks.querySelector('button') || form.querySelector('select')).focus();
  await drawCover();
}
