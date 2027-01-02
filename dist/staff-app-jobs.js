// The jobs of one customer in the ApplyJet app: from the advert to "Sent", with what can be done at each step. The words and rules are those of the Apply queue in Operations.
import { button, chip, el, empty, firstName, forget, icon, line, many, note, place, sheet, toast, toggle } from '/staff-app-kit.js';
import { cvMissing } from '/staff-apply-queue-rules.js';
import { agePick, changeLands, jobFilter, lands } from '/staff-app-lands.js';
import { score } from '/staff-app-turn.js';

const STATES = { 'needs-person': 'Need you', 'ready-to-decide': 'To approve', 'ready-to-apply': 'To fill in', 'waiting-customer': 'Asked the customer', applied: 'Sent', reply: 'Answered', closed: 'Closed' };
const known = new Map(); // customer -> { list, counts, key, state }

export async function draw(app, one, box) {
  const mine = known.get(one.id) || { state: '', more: {} }, id = encodeURIComponent(one.id), { jobs } = one, first = firstName(one.name);
  known.set(one.id, mine);
  if (!box.children.length) box.append(el('section', { class: 'card flow' }), el('section', { class: 'card', id: 'jobs-list' }), el('section', { class: 'card' }), el('section', { class: 'card', id: 'jobs-lands' }));
  const [flow, list, more, where] = box.children;
  const steps = [[jobs.found, 'Found today'], [jobs.judged, 'Read today'], [jobs.decide + jobs.write, 'To approve', 'ready-to-decide', jobs.decide ? 'warn' : ''], [jobs.fill, 'To fill in', 'ready-to-apply'], [jobs.person, 'Need you', 'needs-person', jobs.person ? 'warn' : ''], [jobs.week, 'Sent this week', 'applied']];
  place(flow, steps, () => steps.map(([count, text, state, tone]) => el('button', { type: 'button', class: tone || '', disabled: !state, on: () => { mine.state = state; show(); } }, el('b', { text: String(count) }), el('span', { text }))));
  // Asked anew when something of this customer changed.
  const key = JSON.stringify([app.presses, jobs, one.cv, app.data.turn.filter((each) => each.customer === one.id).map((each) => [each.id, each.kind, each.form?.state])]);
  if (key !== mine.key) {
    const [queue, service] = await Promise.all([app.api('GET', 'apply-queue?old=0&customer=' + id), app.api('GET', `candidates/${id}/autopilot`)]);
    Object.assign(mine, { key, items: queue.items, counts: queue.counts, service: service.autopilot, more: {}, old: null });
  }
  if (!box.isConnected) return;
  show(); setting();
  mine.where = await lands(app, one, where, key);
  if (box.isConnected) show();

  function show() {
    const { counts, items } = mine, there = Object.keys(STATES).filter((state) => counts[state]);
    if (!there.includes(mine.state)) mine.state = there[0] || '';
    const { state } = mine, rows = [...items.filter((item) => item.state === state), ...(mine.more[state] || [])];
    place(list, [state, counts, rows, app.data.real.includes(one.id), jobs.days, jobs.old, mine.where, mine.old], () => [
      el('div', { class: 'card-head' }, el('h2', { text: 'Jobs' }), el('div', { class: 'filter acts', role: 'group', 'aria-label': 'Show' }, there.map((each) => el('button', { type: 'button', class: 'btn', 'aria-pressed': String(each === state), on: () => { mine.state = each; show(); } }, STATES[each] + ' ', el('span', { class: 'num', text: String(counts[each]) }))))),
      el('div', { class: 'line search', id: 'job-search' }, el('div', { class: 'grow' }, el('b', { text: 'Job search' }), el('span', { class: 'small', text: mine.where || 'Looks where the customer wants to work' })), el('div', { class: 'acts' }, agePick(one, jobs.days, ages), button('Filter', 'soft', () => jobFilter(app, [{ ...one, ...jobs, id: one.id, name: one.name }], one.id, () => { mine.key = ''; app.changed(); }), { 'aria-label': 'Job filter of ' + one.name }), button('Places', 'soft', () => changeLands(app, one), { 'aria-label': 'Change where ' + one.name + ' looks for work' }))),
      rows.length ? rows.map(row) : empty(jobs.on ? 'No jobs yet' : 'Applying is switched off', jobs.on ? 'The computer looks for jobs with every run. "Run now" starts one.' : 'Switch it on above, and the computer begins to look for jobs.'),
      rows.length < counts[state] ? el('div', { class: 'acts' }, button('Show more', 'link', async () => { const { items: next } = await app.api('GET', `apply-queue?old=0&customer=${id}&state=${state}&from=${rows.length}`); mine.more[state] = [...(mine.more[state] || []), ...next]; show(); })) : null,
      jobs.old ? el('div', { class: 'line', id: 'jobs-old' }, el('div', { class: 'grow' }, el('b', { text: many(jobs.old, 'job') + ' left out by the filter' }), el('span', { class: 'small', text: 'No CV unless you ask for one.' })), button(mine.old ? 'Hide them' : 'Show them', 'link', async () => { mine.old = mine.old ? null : (await app.api('GET', `apply-queue?old=1&customer=${id}`)).items; show(); })) : null,
      jobs.old && mine.old ? mine.old.map(row) : null]);
  }
  async function ages(days) { await app.api('PUT', 'app/rooms', { customers: [one.id], days }); mine.key = ''; app.changed(); toast('Older jobs are left out from now on.'); }
  function row(item) {
    const turn = { kind: 'decide', id: item.matchId, customer: one.id, company: item.company, role: item.role, cv: item.cvId, score: item.atsScore, reason: item.reason, note: item.note }, [words, tone, ...acts] = whatNow(item, turn);
    return el('div', { class: 'line job', 'data-role': item.matchId }, item.atsScore ? score(item.atsScore, 'little', one.floor) : el('span', { class: 'sign' }, icon('jobs')), el('div', { class: 'grow' }, el('b', { text: item.company + ', ' + item.role }), el('span', { class: 'small ' + (tone || ''), text: words })), el('div', { class: 'acts' }, acts));
  }
  // The words of a role, and what a person can do with it.
  function whatNow(item, turn) {
    const { turn: go } = app, page = item.jobUrl ? button('Job page', 'link', () => app.open(item.jobUrl, one.id), { 'aria-label': 'Open the job page of ' + item.company }) : null, about = (text) => ({ 'aria-label': text + ': ' + item.company });
    if (item.blocked) return [item.blocked, 'warn', page];
    if (item.state === 'ready-to-decide') {
      const no = button('Not this one', 'link', () => go.decline(turn), about('Not this one'));
      if (item.cvId && item.atsScore >= one.floor) return ['The CV is written', '', button('Read it', 'soft', () => go.read(turn), about('Read the CV')), button('Approve', 'main', () => go.approve(turn), about('Approve')), no];
      const { why, step } = cvMissing(item) || (item.cvId ? { why: 'the CV reaches ' + item.atsScore + ' of ' + one.floor, step: 'again' } : { why: '', step: '' });
      const write = button('Write the CV', 'soft', async () => { await app.api('POST', 'engine/orders', { customers: [one.id], kind: 'cv', matchId: item.matchId }); app.wake(); app.changed(); }, about('Write the CV'));
      return ['No CV yet' + (why ? ': ' + why : ''), step === 'wait' ? 'work' : step ? 'warn' : '', step === 'facts' ? button('Facts', 'soft', () => app.go(one.id, 'cv'), about('Look at the facts')) : step === 'paste' ? button('Paste the advert', 'soft', () => go.paste(turn), about('Paste the advert')) : step === 'wait' ? null : write, page, no];
    }
    const form = app.forms.list().find((each) => each.match === item.matchId && each.state !== 'sent'), look = form ? button(app.here === 'computer' ? 'Open the form' : 'See it live', 'main', () => app.forms.show(form), about('Open the form')) : null;
    if (item.state === 'ready-to-apply') return [form ? form.note || 'The form is open' : app.data.real.includes(one.id) ? (item.fills === 'on' ? 'The form opens by itself in a moment' : 'The form opens as soon as a computer is on') : 'Real forms are switched off for ' + first, form ? 'work' : '', look, page];
    if (item.state === 'needs-person') return [item.note || 'This form needs a person', 'warn', look || (item.reason === 'unreadable' ? button('Paste the advert', 'soft', () => go.paste(turn), about('Paste the advert')) : null), page, button('Job is closed', 'link', () => go.gone(turn), about('The job is closed'))];
    return [(STATES[item.state] || '') + (item.note ? '. ' + item.note : ''), item.state === 'applied' ? 'good' : '', page];
  }

  // ---------- Real forms, and what is missing ----------
  function setting() {
    const { service } = mine, real = app.data.real.includes(one.id), gpt = app.data.gpt.includes(one.id), sends = app.data.send.includes(one.id), ai = app.data.ai.includes(one.id), missing = service.missing || [];
    place(more, [real, gpt, sends, ai, missing, service.forms, service.mailbox, app.data.me.owner], () => [el('h3', { text: 'How it applies for ' + first }),
      line('Fill in real forms', real ? 'On. The form of an approved job opens by itself on the computer' + (sends ? ', is filled in and sent.' : '. You read it and press Submit.') : 'Off. Approved jobs wait. Nothing opens at an employer.', toggle('Fill in real forms for ' + one.name, real, (on) => switchReal(on), { disabled: !app.data.me.owner })),
      line('Submit by itself', sends ? (real ? 'On. ApplyJet presses Submit when everything is filled in from the confirmed facts. A human check, a question or a doubt still waits for you.' : 'On, and it waits: real forms are switched off.') : 'Off. A person presses Submit.', toggle('Submit by itself for ' + one.name, sends, (on) => switchSend(on), { disabled: !app.data.me.owner })),
      line('ChatGPT may write too', gpt ? 'On. Where Claude can not write, ChatGPT does. It gets the confirmed facts and the job adverts.' : 'Off. Only Claude writes for ' + first + '.', toggle('ChatGPT may write for ' + one.name, gpt, (on) => switchGpt(on), { disabled: !app.data.me.owner })),
      line('Every linked AI', ai ? 'On. Whichever AI is chosen on the computer may help with the forms: Claude, GPT, Grok or Gemini.' : 'Off. Claude helps with the forms' + (gpt ? ', and ChatGPT.' : '.'), toggle('Every linked AI for ' + one.name, ai, (on) => switchAi(on), { disabled: !app.data.me.owner })),
      missing.length ? el('div', { class: 'line' }, el('div', { class: 'grow' }, el('b', { text: 'Still missing' }), missing.map((text) => el('span', { class: 'small', text }))), button('Fill it in', 'soft', () => app.operations('details', one.id))) : null,
      line('Job mailbox', service.mailbox ? 'Connected. Answers of employers come in by themselves.' : 'Not connected. Answers of employers are not seen.', service.mailbox ? chip('Connected', 'good') : button('Connect it', 'soft', () => app.operations('account', one.id))),
      app.data.me.owner ? null : note('Only an owner moves these switches.')]);
  }
  const switchReal = (on) => ownerSwitch(on, 'applydesk/window', 'Real forms for ' + first, 'From now on the form of every approved job opens by itself on a computer of the team and is filled in with the saved details of ' + first + '. It stops at Submit: a person reads it and presses it, unless “Submit by itself” is on.');
  const switchSend = (on) => ownerSwitch(on, 'applydesk/send', 'Submit by itself for ' + first, 'From now on ApplyJet sends the applications of ' + first + ' to employers without asking you each time, only with a CV of 85 or more and only once for a job. What is sent can not be taken back. It never does a human check, and LinkedIn, Indeed and Glassdoor stay by hand.');
  const switchAi = (on) => ownerSwitch(on, 'applydesk/ai', 'Every linked AI for ' + first, 'From now on the confirmed facts of ' + first + ', the job adverts and the questions of the forms may go to the AI that is chosen on the computer: also to OpenAI, xAI or Google. The privacy page does not name them yet: until it does, switch this on only for yourself or for somebody who said yes to it.');
  // OpenAI does not stand on the privacy page yet, so the person who switches it on reads that first.
  const switchGpt = (on) => ownerSwitch(on, 'applydesk/gpt', 'ChatGPT for ' + first, 'From now on the confirmed facts of ' + first + ' and the job adverts may also go to OpenAI, the maker of ChatGPT. The privacy page does not name OpenAI yet: until it does, switch this on only for somebody who said yes to it.');
  const ownerSwitch = (on, address, title, text) => new Promise((resolve, reject) => {
    const send = async () => { await app.api('PUT', address, { customer: one.id, on }); forget(more); mine.key = ''; app.changed(); };
    if (!on) return void send().then(resolve, reject);
    const box = sheet(title, el('p', { text }),
      el('div', { class: 'acts' }, button('Switch it on', 'main', async () => { await send(); box.close(); }), button('Cancel', 'soft', () => box.close())));
    box.classList.add('small-sheet'); box.addEventListener('close', resolve);
  });
}
