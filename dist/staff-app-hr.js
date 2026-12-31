// The HR emails of one customer in the ApplyJet app: the switch and what still stands in the way, the answers that wait for a person, a round of emails from the first press to Start,
// and what went out. What may go, when and to whom is decided by the server (server/outreach.mjs, outreach-read.mjs): its reasons and refusals stand here in its own words. "Allow
// sending", the name of the firm and the list of people belong to Operations; here stand only the buttons that lead there.
import { button, chip, copy, dayWords, el, empty, field, firstName, icon, line, many, meter, note, place, select, sheet, sure, toast, toggle, when } from '/staff-app-kit.js';

const PART = 50, ROWS = 5, ASKS = 3, ROUNDS = 6, SLOT = 300000; // one page of the server, the rows and the answers before "Show more", the rounds that are read, and after 5 minutes everything is read again
const LOOK = 'Same name, look', BY_HAND = 'To send by hand'; // the one reason that a look settles, and the one that is no fault
const ABOUT = { best: 'The best for each company', applied: 'About sent applications', role: 'About open jobs', open: 'Open applications' };
const MEANS = { interested: 'Interested', notnow: 'Not now', somebody: 'Ask somebody else', left: 'Has left', unclear: 'Unclear', stop: 'No more emails', company: 'Nobody at this company' };
const SAID = { ...MEANS, away: 'Out of office', bounced: 'Did not arrive' }, TONE = { interested: 'good', somebody: 'warn', unclear: 'warn', stop: 'stop', bounced: 'stop' };
const STATES = { planned: ['Planned'], held: ['Look at it', 'warn'], sending: ['On its way', 'work'], unsure: ['Not certain', 'warn'], sent: ['Sent'], bounced: ['Did not arrive', 'stop'], stopped: ['Not sent'] };
const LISTS = { left: 'Sent', answered: 'Answered', follow: 'Second emails', byHand: 'By hand', ours: 'Our answers', bounced: 'Did not arrive' }, ORDER = ['draft', 'running', 'stopped'];
const known = new Map(); // customer -> what was read, what somebody chose here and what they began to write

const waits = (mail) => ['somebody', 'interested', 'unclear'].includes(mail.answer) && !mail.answeredBy; // as outreach-read.mjs has it
const isOpen = (mail) => ['planned', 'held', 'sending', 'unsure'].includes(mail.state);
const whom = (mail) => [mail.company, mail.person || mail.title].filter(Boolean).join(', ');
const address = (mail) => (mail.answerFrom || mail.email).split(' ')[0]; // who answered: "x@y (sender not proven)"
const plain = (text) => text.replace(/\.$/, '');
// The text, and the last lines that nobody changes: the firm, where the address is from, and the link that says no.
const parts = (body) => { const at = body.lastIndexOf('\n\n--\n'); return at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at + 5).trim()]; };
// A mailbox at Google, with the conversation with one address open in it.
const gmail = (mailbox, who = '') => 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(mailbox) + '#' + (who ? 'search/' + encodeURIComponent(who) : 'inbox');
// A page of Operations opens beside this one. Whoever comes back finds here what they changed there.
let away = false;
function leave(app, page, id) {
  if (!away) { away = true; addEventListener('focus', () => { away = false; app.changed(); }, { once: true }); }
  app.operations(page, id);
}
// A window with a form. A refusal stays in it, so nothing that was typed is lost. work sends it and returns what follows once the window is closed.
function form(title, kids, yes, work, ...more) {
  const said = el('p', { class: 'note stop', role: 'alert', hidden: true }), box = sheet(title, el('form', { class: 'hr-form', on: async () => {
    let then;
    said.hidden = true;
    try { then = await work(); } catch (error) { said.textContent = error.message; said.hidden = false; return; }
    box.close(); await then();
  } }, kids, said, el('div', { class: 'acts' }, el('button', { type: 'submit', class: 'btn main', text: yes }), more)));
  return box;
}
const tick = (text, input) => el('label', { class: 'hr-tick' }, input, text);

export async function draw(app, one, box) {
  const id = encodeURIComponent(one.id), first = firstName(one.name), { owner } = app.data.me, ask = (path) => app.api('GET', 'outreach' + path);
  const mine = known.get(one.id) || { key: '', kind: 'best', per: '5', cv: 'asked', show: 'left', day: '', rows: ROWS, asks: ASKS, lists: {}, typed: new Map(), none: '', stuck: '', looked: '' };
  known.set(one.id, mine);
  if (!box.children.length) box.append(el('section', { class: 'card', id: 'hr-state' }, el('p', { class: 'small', text: 'Loading…' })),
    el('div', { class: 'stage hr', hidden: true }, el('div', { class: 'tab' }, el('section', { class: 'card', id: 'hr-answers' }), el('div', { class: 'tab', id: 'hr-rounds' })), el('section', { class: 'card', id: 'hr-days' }), el('section', { class: 'card', id: 'hr-list' })));
  const [stateBox, stage] = box.children, [answersBox, roundsBox, daysBox, listBox] = ['answers', 'rounds', 'days', 'list'].map((name) => stage.querySelector('#hr-' + name));

  // ---------- Reading ----------
  async function read() {
    const { planned, answers } = one.hr, [card, home, { days }, said, shown, ...open] = await Promise.all([ask('/customers/' + id), ask('?customers=' + id), ask('/numbers?customer=' + id), answers ? ask('/answers?customer=' + id) : { answers: [] }, begin(mine.show),
      ...(planned ? [page('planned'), page('held')] : [])]);
    const waiting = [...open.flat(), ...(card.counts.out ? await page('out') : [])], lists = { [shown.name]: shown }, { counts } = card;
    counts.left = counts.sent + counts.byHand + counts.follow + counts.ours;
    const rounds = await Promise.all([...new Set(waiting.map((mail) => mail.round).filter(Boolean))].slice(0, ROUNDS).map(async (number) => {
      const path = '/rounds/' + encodeURIComponent(number), round = await ask(path);
      // The name of the firm was written after these emails were made: it comes under them now.
      return round.state === 'draft' && round.bare && round.firm && round.of === 1 ? app.api('POST', 'outreach' + path + '/plan', {}) : round;
    }));
    if (!counts[mine.show]) Object.assign(mine, { show: Object.keys(LISTS).find((each) => counts[each]) || 'left', day: '' });
    lists[mine.show] ||= await begin(mine.show);
    if (mine.day) await reach(lists[mine.show], mine.day);
    return { data: { card, home, me: home.customers.find((each) => each.id === one.id) || { cannot: '' }, days, answers: said.answers, waiting, rounds: rounds.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)) }, lists };
  }
  // A list of emails, the newest first, a page at a time.
  async function page(name, from = 0) { return (await ask(`/mails?customer=${id}&show=${name}&page=${from}`)).mails; }
  async function begin(name) { const mails = await page(name); return { name, pages: 1, mails, end: mails.length < PART }; }
  async function further(list) { const there = new Set(list.mails.map((mail) => mail.id)), next = await page(list.name, list.pages); list.pages += 1; list.end = next.length < PART; list.mails.push(...next.filter((mail) => !there.has(mail.id))); }
  // Reads on until the list goes back to that day.
  async function reach(list, day) { while (!list.end && Date.parse(list.mails.at(-1).sentAt) > Date.parse(day) - 3600000) await further(list); }

  // ---------- After a press ----------
  // The app is read again, and this tab with it. The button stays closed until the new state stands here.
  async function again(said) { if (said) toast(said); await app.changed(); const now = app.customer(one.id); if (now && box.isConnected) await draw(app, now, box); }
  function behind(said) { mine.settled = again(said).catch(() => {}); }
  // Another person was faster: what stands here is old.
  async function send(method, path, body) { try { return await app.api(method, 'outreach/' + path, body); } catch (error) { if ([404, 409].includes(error.status)) behind(); throw error; } }
  // One email as the server has it now, wherever it stands on this page. The numbers follow behind it.
  function put(now, said) {
    const swap = (list) => list.map((mail) => (mail.id === now.id ? { ...mail, ...now } : mail)), { data } = mine;
    Object.assign(data, { waiting: swap(data.waiting), answers: swap(data.answers), rounds: data.rounds.map((round) => ({ ...round, mails: swap(round.mails) })) });
    for (const list of Object.values(mine.lists)) list.mails = swap(list.mails);
    show(); behind(said);
  }
  const patch = async (mail, act, more = {}) => (await send('PATCH', 'mails/' + encodeURIComponent(mail.id), { act, version: mail.version, ...more })).mail;
  const decide = async (mail, body) => (await send('POST', 'answers/' + encodeURIComponent(mail.id), body)).answer;
  const act = async (mail, what, said) => put(await patch(mail, what), said);

  function show() {
    const { data } = mine, asks = data.answers.filter(waits), loose = data.waiting.filter((mail) => !mail.round && isOpen(mail)), sent = data.days.some((day) => day.sent);
    stage.hidden = false;
    // Two columns while there is something to look at; else the choices of a round and the graph side by side, and the emails under them.
    stage.dataset.look = asks.length || data.rounds.length || loose.length ? 'busy' : sent ? 'calm' : 'plain';
    drawState(); drawAnswers(asks); drawRounds(loose); drawDays(sent); drawList();
  }

  // ---------- 1 On or off, and what still stands in the way ----------
  function inTheWay() {
    const { card, home, me } = mine.data, out = [], say = (title, small, ...acts) => out.push({ title, small, acts }), { waits: why } = card, cannot = me.cannot || '', runs = !/^ApplyJet (?:is|was) /.test(cannot);
    if (runs) mine.stuck = '';
    if (!card.on) return out;
    if (!runs) say(plain(cannot), mine.stuck || 'HR emails go out only while it runs.', mine.stuck ? button('Open customer', 'link', () => leave(app, 'customer', one.id)) : null, button('Start it', 'soft', startIt));
    else if (/^"Works now at"/.test(cannot)) say('Where does ' + first + ' work now?', 'That company never gets an email, so it has to be known first.', button('Write it', 'soft', () => settings('employer')));
    else if (cannot) say(plain(cannot), 'No email is written until this is settled.', button(me.repair?.text || 'Open customer', 'soft', () => leave(app, 'customer', one.id)));
    if (/^The mailbox stopped/.test(why)) say('The mailbox stopped', plain(card.stopped || '') + '. Look into the mailbox first.', card.mailbox ? button('Open the mailbox', 'link', () => app.open(gmail(card.mailbox), one.id)) : null,
      button('Send again', 'soft', async () => { await send('POST', `customers/${id}/go-on`, {}); await again('This mailbox may send again.'); }));
    else if (/written yes/.test(why)) say(why, 'Write the day on which it came.', button('Write the day', 'soft', () => settings('yesOn')));
    else if (/^The mailbox is new/.test(why)) say(why, 'There is nothing to do. Emails can be prepared meanwhile.');
    else if (why && runs) say(why, 'Emails can be prepared, and they wait for it.', button('Open "Job mailbox"', 'soft', () => leave(app, 'customer', one.id)));
    const firm = home.blocks.some((each) => each.key === 'firm'), help = owner ? '' : ' An owner does this in Control.', open = owner ? button('Open Control', 'soft', () => leave(app, 'outreach')) : null;
    if (!home.state.on) say('Sending is off for every customer', (home.state.why ? plain(home.state.why) + '. ' : '') + (firm ? 'First the name and address of the firm are written: they stand under every email.' : 'Emails can be prepared, and nothing leaves until it is allowed.') + help, open);
    else if (firm) say('The name and address of the firm are missing', 'They stand under every email.' + help, open);
    return out;
  }
  // It does not start while answers are missing in the profile. What is missing stands here until it starts, with the way to the page where it is written.
  async function startIt() {
    try { await app.turnOn(one, true, true); } catch (error) { mine.stuck = error.message; show(); return; }
    await again();
  }
  function drawState() {
    const { card, home, me, days } = mine.data, { counts } = card, { planned } = one.hr, more = planned - counts.planned - counts.held, week = days.slice(-7).reduce((sum, day) => sum + day.sent, 0), today = days.at(-1).sent;
    place(stateBox, [card, me.cannot, mine.stuck, home.state.on, home.state.why, home.blocks.map((each) => each.key), week, today, planned, owner], () => {
      const stands = inTheWay(), [word, tone] = !card.on ? ['Off', ''] : /^The mailbox stopped/.test(card.waits) ? ['Stopped', 'stop'] : stands.length ? ['Waits', 'warn'] : ['On', 'good'];
      const facts = [week ? week + ' sent in 7 days' + (today ? ', ' + today + ' of them today' : '') : counts.left ? 'Nothing sent in 7 days' : 'No email has gone out yet', counts.answered && many(counts.answered, 'answer'), counts.interested && counts.interested + ' interested', more > 0 && more + ' more planned'];
      const off = 'Nothing is written for ' + first + ', and nothing leaves.' + (planned ? ' ' + many(planned, 'prepared email') + (planned === 1 ? ' waits.' : ' wait.') : '');
      return [el('div', { class: 'card-head hr-head' }, el('h2', { text: 'HR emails' }), chip(word, tone), el('span', { class: 'small', text: card.on ? facts.filter(Boolean).join(' · ') : off }),
        el('span', { class: 'acts' }, home.state.on ? button('Stop all', 'link', stopAll, { 'aria-label': 'Stop the HR emails of every customer' }) : null, button('Settings', 'soft', () => settings(), { 'aria-label': 'Settings of the HR emails' }),
          toggle('HR emails for ' + one.name, card.on, async (on) => { await save({ on }); await again(on ? 'On. Emails can go out for ' + first + ' again.' : 'Off. No more emails for ' + first + '.'); }))),
      stands.map(({ title, small, acts }) => line(title, small, ...acts)),
      card.on && card.resultLost ? line('The sentence about the best result is not used any more', 'Its line left the confirmed facts.', button('Choose another', 'soft', () => settings('from'))) : null];
    });
  }
  // Everything is sent back as it is, with the change. A sentence whose line is gone would be refused, so it goes.
  function save(change) {
    const { on, yesOn, from, result, resultLost, employer, leaveOut, version } = mine.data.card;
    return send('PUT', 'customers/' + id, { on, yesOn, from: resultLost ? '' : from, result: resultLost ? '' : result, employer, leaveOut, version, ...change });
  }
  async function stopAll() {
    if (!await sure('Stop all HR emails?', 'At once, for every customer. What is planned stays here. Only an owner can allow sending again, in Control.', 'Stop all', 'bad')) return;
    const { onTheirWay } = await send('POST', 'stop-all', {});
    await again('Sending is off for every customer.' + (onTheirWay.length ? ' ' + many(onTheirWay.length, 'email') + ' had left a moment before.' : ''));
  }
  function settings(name = 'yesOn') {
    const { card } = mine.data, lines = [...new Set([card.resultLost ? '' : card.from, ...card.lines].filter(Boolean))], none = card.employer === 'none', fit = () => { inputs.employer.disabled = inputs.none.checked; about.hidden = !inputs.from.value; };
    const inputs = { yesOn: el('input', { type: 'date', max: app.data.day, value: card.yesOn || '' }), employer: el('input', { maxlength: 120, value: none ? '' : card.employer }), none: el('input', { type: 'checkbox', checked: none, onchange: () => fit() }), leaveOut: el('textarea', { rows: 3, maxlength: 2000, value: card.leaveOut }),
      from: select({ '': 'No sentence', ...Object.fromEntries(lines.map((text) => [text, text])) }, card.resultLost ? '' : card.from, () => fit()), result: el('input', { maxlength: 200, value: card.resultLost ? '' : card.result }) };
    const about = el('div', { class: 'hr-form' }, field('Best result in one sentence', inputs.result), el('p', { class: 'small', text: 'It begins with "I", ends with a full stop and says nothing that the line does not say.' }));
    fit();
    form('HR emails for ' + one.name, [el('div', { class: 'hr-pair' }, field('Day of their written yes', inputs.yesOn), el('div', { class: 'hr-form' }, field('Works now at', inputs.employer), tick('No job now', inputs.none))), field('Never write to these companies, one on each line', inputs.leaveOut),
      lines.length ? field('Line of the confirmed facts that the emails may name', inputs.from) : el('p', { class: 'small', text: 'The emails name no result: no confirmed fact holds a number yet.' }), about], 'Save', async () => {
      await save({ yesOn: inputs.yesOn.value, employer: inputs.none.checked ? 'none' : inputs.employer.value.trim(), leaveOut: inputs.leaveOut.value, from: inputs.from.value, result: inputs.from.value ? inputs.result.value.trim() : '' });
      return () => again('Saved.');
    });
    inputs[name].focus();
  }

  // ---------- 2 Answers that wait ----------
  const able = () => { const { card, home, me } = mine.data; return home.state.on && !card.waits && !me.cannot; }; // the mailbox of the customer can send
  const reply = (mail, look) => button('Write an answer', look, () => write(mail), { 'aria-label': 'Write an answer to ' + mail.company });
  const mailbox = (mail, look) => { const own = mine.data.card.mailbox; return own ? button('Open the mailbox', look, () => app.open(gmail(own, address(mail)), one.id), { 'aria-label': 'Open the mailbox at ' + address(mail) }) : null; };
  function drawAnswers(asks) {
    answersBox.hidden = !asks.length;
    const some = asks.length <= mine.asks + 1 ? asks : asks.slice(0, mine.asks), left = asks.length - some.length;
    if (asks.length) place(answersBox, [asks, left, able(), mine.data.card.mailbox], () => [el('div', { class: 'card-head' }, el('h2', { text: 'Answers for you' }), el('span', { class: 'count warn', text: String(asks.length) })), some.map((mail) => el('article', { class: 'hr-said' },
      el('div', { class: 'acts' }, el('b', { text: whom(mail) }), chip(SAID[mail.answer], TONE[mail.answer]), el('span', { class: 'small', text: when(mail.answerAt) + (/not proven/.test(mail.answerFrom || '') ? ', sender not proven' : '') })), theirs(mail, able()),
      el('div', { class: 'acts' }, able() ? reply(mail, 'main') : mailbox(mail, 'main'), button('Answered', 'soft', async () => put(await decide(mail, { act: 'done', version: mail.version }), 'Noted as answered.'), { 'aria-label': 'Answered: ' + mail.company }), means(mail)),
      el('details', { class: 'hr-ours', 'data-keep': 'ours ' + mail.id }, el('summary', {}, 'Our email', icon('down')), letter(mail)))),
      left ? el('div', { class: 'acts' }, button('Show ' + left + ' more', 'link', () => { mine.asks = asks.length; show(); })) : null]);
  }
  // Their words, and their address: to copy, and to find the conversation in the mailbox.
  const theirs = (mail, open) => [el('blockquote', { text: mail.answerText || 'No words came with it.' }), el('div', { class: 'acts hr-address' }, el('span', { class: 'small', text: address(mail) }), button('Copy', 'link', () => copy(address(mail), 'Address copied.'), { 'aria-label': 'Copy the address ' + address(mail) }), open ? mailbox(mail, 'link') : null)];
  function letter(mail) {
    const [text, last] = parts(mail.body || '');
    return el('div', { class: 'hr-letter' }, el('b', { text: mail.subject }), el('p', { class: 'advert', text }), last ? el('p', { class: 'advert small', text: last }) : null);
  }
  // What our rules read the answer as. A person corrects it here; a "no" goes on the list for every customer, so it is asked again.
  function means(mail) {
    const chosen = select({ ...(MEANS[mail.answer] ? {} : { [mail.answer]: SAID[mail.answer] }), ...MEANS }, mail.answer, async (value) => {
      const company = value === 'company', no = company || value === 'stop';
      chosen.blur();
      try {
        if (no && !await sure('Never write to ' + (company ? 'anybody at ' + mail.company : mail.email) + ' again?', 'For every customer. Only an owner can take an address off this list.', 'Never again', 'bad')) { chosen.value = mail.answer; return; }
        put(await decide(mail, { act: 'mean', answer: no ? 'stop' : value, ...(company ? { company } : {}), version: mail.version }), no ? 'On the list of people we never write to.' : 'Noted: ' + MEANS[value] + '.');
      } catch (error) { chosen.value = mail.answer; throw error; }
    }, { class: 'pick', 'aria-label': 'What the answer of ' + mail.company + ' means' });
    return el('label', { class: 'acts small' }, 'It means', chosen);
  }
  // Our own answer. Its number stays the same until it is sent, so two presses send one email.
  function write(mail) {
    const name = 'answer ' + mail.id, kept = mine.typed.get(name) || { id: crypto.randomUUID(), text: '', cv: false }, keep = () => { mine.typed.set(name, Object.assign(kept, { text: area.value, cv: file.checked })); };
    const area = el('textarea', { rows: 8, maxlength: 4000, value: kept.text, oninput: keep }), file = el('input', { type: 'checkbox', checked: kept.cv, onchange: keep });
    form('Answer to ' + mail.company, [el('blockquote', { text: mail.answerText || 'No words came with it.' }), field('Your answer, as ' + first, area), tick('With the CV', file)], 'Send from the mailbox', async () => {
      if (!area.value.trim()) throw new Error('Write the answer first.');
      const now = await decide(mail, { act: 'send', id: kept.id, text: area.value, cv: file.checked });
      mine.typed.delete(name);
      return () => put(now, 'It leaves from the mailbox of ' + first + ' in the next minutes.');
    }, button('Copy the text', 'link', () => copy(area.value, 'Copied. Send it from the mailbox of ' + first + ', then press "Answered".')));
    area.focus();
  }

  // ---------- 3 A round: prepare, look, start ----------
  // A round of this customer alone brings its emails with it; of a larger one stand here only the emails of this customer. Second emails that left stand among those that wait.
  const mailsOf = (round) => [...(round.of === 1 ? round.mails : []), ...mine.data.waiting.filter((mail) => mail.round === round.id && (round.of !== 1 || mail.step > 1))].filter(isOpen);
  const marks = (round) => mailsOf(round).map((mail) => mail.id + ' ' + mail.version).join();
  const roundAct = (round, what, body = {}) => (what === 'delete' ? send('DELETE', 'rounds/' + encodeURIComponent(round.id)) : send('POST', 'rounds/' + encodeURIComponent(round.id) + '/' + what, body));
  const still = () => { const { card, home, me } = mine.data; return !home.state.on ? 'sending is off' : plain(me.cannot || card.waits).split(': ')[0]; }; // why nothing leaves now; the rest of it stands at the top
  function drawRounds(loose) {
    const { rounds, card, me, home } = mine.data, draft = rounds.some((round) => round.state === 'draft');
    place(roundsBox, [rounds, rounds.map(mailsOf), loose, card.on, card.waits, me.cannot, home.state.on, home.people.ready, mine.none, owner], () => [rounds.map(roundCard),
      loose.length ? el('section', { class: 'card', id: 'hr-loose' }, el('div', { class: 'card-head' }, el('h2', { text: 'To send by hand' })), loose.map((mail) => row(mail, { hand: !me.cannot }))) : null, draft ? null : newRound()]);
  }
  function newRound() {
    const { card, me, home } = mine.data, { ready } = home.people, shut = !card.on ? 'Closed: HR emails are off for ' + first + '.' : me.cannot ? 'Closed: ' + plain(me.cannot) + '.' : '', people = (look) => button('Add people', look, () => leave(app, 'outreach', 'people'));
    const pick = (name, choices, label) => select(choices, mine[name], (value) => { mine[name] = value; }, { class: 'pick', 'aria-label': label });
    return el('section', { class: 'card', id: 'hr-new' }, el('div', { class: 'card-head' }, el('h2', { text: 'Write to people who hire' }), ready ? el('span', { class: 'small', text: many(ready, 'person', 'people') + ' in the list' }) : null),
      ready ? [el('div', { class: 'acts' }, pick('kind', ABOUT, 'What the emails are about'), pick('cv', { asked: 'CV where they ask for it', never: 'Without the CV' }, 'When the CV goes with it'), pick('per', { 1: '1 email', 3: 'Up to 3 emails', 5: 'Up to 5 emails', 10: 'Up to 10 emails' }, 'How many emails'), button('Prepare the emails', 'main', prepare, { disabled: Boolean(shut) })),
        shut ? note(shut, 'warn') : mine.none ? [note('No email was made. ' + mine.none + '.', 'warn'), el('div', { class: 'acts' }, people('soft'), owner && /in Control$/.test(mine.none) ? button('Open Control', 'soft', () => leave(app, 'outreach')) : null)] : el('p', { class: 'small', text: 'You look at every email first. Nothing leaves before you press Start.' })]
        : empty('Nobody is in the list yet', 'First the people who hire are needed: a list you have, or a search.', people('main')));
  }
  async function prepare() {
    mine.none = '';
    const round = await send('POST', 'rounds', { customers: [one.id], kind: mine.kind, per: Number(mine.per), cv: mine.cv, name: (one.name + ', ' + dayWords(app.data.day)).slice(0, 120) });
    let view;
    // A draft that did not come to its end is taken away again: nobody would find it.
    try { do view = await roundAct(round, 'plan'); while (view.done < view.of); } catch (error) { await roundAct(round, 'delete').catch(() => {}); throw error; }
    const count = view.counts.planned + view.counts.held, why = (view.left[0] || round.left[0])?.why || '';
    if (count) { await again(many(count, 'email') + ' to look at.'); return; }
    await roundAct(round, 'delete');
    mine.none = !why || /^Nobody in the list/.test(why) ? 'Nobody in the list fits now: an email goes to a company where ' + first + ' applied 7 to 45 days ago, to one with an open job that fits, or to an address that asks for applications' : plain(why);
    show();
  }
  function roundCard(round) {
    const { card, me } = mine.data, list = mailsOf(round), may = list.filter((mail) => mail.state === 'planned').length, alone = round.of === 1, draft = round.state === 'draft', runs = round.state === 'running', stands = still();
    const rows = list.map((mail, index) => row(mail, { round, open: draft && !index && mine.looked !== round.id, hand: runs && Boolean(card.waits) && !me.cannot })), gone = round.mails.filter((mail) => ['sent', 'bounced'].includes(mail.state)).length, all = gone + round.mails.filter(isOpen).length;
    if (draft) mine.looked = round.id;
    const head = (title, word, tone, side) => el('div', { class: 'card-head' }, el('h2', { text: title }), chip(word, tone), el('span', { class: 'grow' }), side), body = (...kids) => el('section', { class: 'card hr-round', 'data-round': round.id }, kids), small = (text) => el('p', { class: 'small', text });
    if (draft) {
      const drop = async () => { if (!await sure('Delete this draft?', many(list.length, 'email') + ' will be gone. Nothing was sent.', 'Delete', 'bad')) return; await roundAct(round, 'delete'); await again('Deleted.'); };
      if (!alone) return body(head('Emails to look at', 'Draft'), rows, small('This draft is for ' + many(round.of, 'customer') + ', so it is started in Operations. Here stand the emails of ' + first + '.'), el('div', { class: 'acts' }, button('Open it in Operations', 'soft', () => leave(app, 'outreach', 'rounds'))));
      return body(head('Emails to look at', 'Draft', '', button('Delete the draft', 'link', drop)), rows, small(round.bare ? 'First the name and address of the firm: they come under these emails by themselves.' : !may ? 'None of them may go yet. Open them and look.'
        : many(may, 'email') + ', at most ' + round.limits.perMailbox + ' a day from the mailbox. The last one on about ' + dayWords(round.lastDay) + '.' + (stands ? ' You can start now, and they wait: ' + stands + '.' : '')), el('div', { class: 'acts' }, button(may ? 'Start ' + many(may, 'email') : 'Start', 'main', () => start(round), { disabled: !may || round.bare })));
    }
    const stop = async () => { if (!alone && !await sure('Stop this round for all ' + round.of + ' customers?', 'What was not sent yet stays here, and it can go on later.', 'Stop', 'bad')) return; await roundAct(round, 'stop'); await again('Stopped. What was not sent yet stays here.'); };
    const go = async () => { await roundAct(round, 'go'); await again('It goes on.'); };
    return body(runs ? head('Round of ' + dayWords(round.startedAt), 'Running', 'work', button('Stop', 'soft', stop, { 'aria-label': 'Stop this round' })) : head('Round of ' + dayWords(round.startedAt), 'Stopped', 'warn', button('Go on', 'main', go, { 'aria-label': 'Let this round go on' })),
      alone ? [meter(gone / all), small(gone + ' of ' + all + ' sent' + (!runs ? '. The others wait until it goes on.' : stands ? '. Nothing leaves now: ' + stands + '.' : '. The last one on about ' + dayWords(round.lastDay) + '.'))]
        : small('It is for ' + many(round.of, 'customer') + '. Here stand the emails of ' + first + ' that still wait' + (stands && runs ? ': ' + stands : '') + '.'), rows);
  }
  // Start names what was looked at. Somebody else changed it meanwhile: it has to be looked at again.
  async function start(round) {
    const seen = marks(round);
    await mine.settled;
    const now = mine.data.rounds.find((each) => each.id === round.id);
    if (!now || marks(now) !== seen) throw new Error('This round has changed since you looked at it. Look at it again.');
    await roundAct(round, 'start', { plan: now.plan });
    const { home, card } = mine.data;
    await again('Started. ' + (!home.state.on ? 'Sending is off: nothing goes out until an owner allows it in Control.' : card.waits ? 'The emails wait: ' + plain(card.waits) + '.' : 'They leave one by one, on working days from 9:00 to ' + (home.settings.mornings ? '12:00' : '16:30') + '.'));
  }

  // ---------- One email ----------
  // Closed it is a line; open it shows the text and what can be done. round: it still waits in this round. hand: a person may send it by hand.
  function row(mail, { round = null, open = false, hand = false } = {}) {
    const plan = ['planned', 'held'].includes(mail.state), same = mail.why === LOOK, fault = mail.why === BY_HAND ? '' : mail.why || '', out = mail.state === 'unsure' || (mail.state === 'sending' && mail.byHand), named = (text) => ({ 'aria-label': text + ': ' + mail.company });
    const [word, tone] = mail.answer ? [SAID[mail.answer] || 'Answered', TONE[mail.answer]] : plan && !mail.round && !fault ? ['To send'] : STATES[mail.state];
    const facts = ['To ' + mail.email, mail.reason, mail.cv && 'with the CV', mail.sentAt && 'sent ' + when(mail.sentAt)], text = 'To: ' + mail.email + '\nSubject: ' + mail.subject + '\n\n' + mail.body, copied = 'Copied. Send it now from the mailbox of ' + first + ', then say here if it was sent.';
    const why = same ? 'The company has the same name, but this address belongs to another website. Is it the same company?' : fault && plain(fault) + '.' + (plan && round ? ' Press "Change", look at the text and save it: then it may go.' : ''), last = round?.state === 'draft' && round.of === 1 && mailsOf(round).length === 1;
    const drop = async () => { if (!last) { await act(mail, 'leave-out', 'Left out.'); return; } await roundAct(round, 'delete'); await again('Left out. It was the last email, so the draft is gone.'); };
    const acts = plan ? [same ? button('It is the same company', 'soft', () => act(mail, 'tick', 'Noted. It may go now.'), named('It is the same company')) : null, button('Change', 'soft', () => change(mail), named('Change')),
      hand && !same && mine.data.home.state.on ? button('Copy to send by hand', 'soft', async () => { await act(mail, 'by-hand'); await copy(text, copied); }, named('Copy to send by hand')) : null, button('Leave out', 'link', drop, named('Leave out'))]
      : out ? [button('It was sent', 'soft', () => act(mail, 'was-sent', 'Noted as sent.'), named('It was sent')), button('It was not sent', 'soft', () => act(mail, 'not-sent', 'Noted. It stays here.'), named('It was not sent')), button('Copy it again', 'link', () => copy(text, copied), named('Copy it again'))]
      : mail.answer && !['stop', 'left', 'bounced'].includes(mail.answer) ? [able() && mail.answer !== 'away' ? reply(mail, 'soft') : null, means(mail)] : [];
    return el('details', { class: 'mail', 'data-keep': mail.id, open }, el('summary', {}, el('div', { class: 'grow' }, el('b', { text: whom(mail) }), el('span', { class: 'small', text: [mail.sentAt && when(mail.sentAt), mail.step > 2 ? 'our answer' : mail.step > 1 && 'second email', mail.byHand && 'by hand', mail.subject].filter(Boolean).join(' · ') })), ['planned', 'sent'].includes(mail.state) && !mail.answer ? null : chip(word, tone), icon('down')),
      el('div', { class: 'mail-in' }, el('p', { class: 'small', text: facts.filter(Boolean).join(' · ') }), why ? note(why, 'warn') : null, mail.answer && mail.answer !== 'bounced' ? theirs(mail, true) : null, letter(mail), acts.some(Boolean) ? el('div', { class: 'acts' }, acts) : null));
  }
  function change(mail) {
    const [text, last] = parts(mail.body), name = 'text ' + mail.id, there = mine.typed.get(name), kept = there?.version === mail.version ? there : { subject: mail.subject, text }, keep = () => { mine.typed.set(name, { version: mail.version, subject: subject.value, text: area.value }); };
    const subject = el('input', { maxlength: 200, value: kept.subject, oninput: keep }), area = el('textarea', { rows: 12, maxlength: 6000, value: kept.text, oninput: keep });
    form('Email to ' + whom(mail), [field('Subject', subject), field('Text', area), last ? el('p', { class: 'small', text: 'The last lines stay as they are: ' + last.replace(/\n+/g, ' ') }) : null], 'Save the text', async () => {
      const now = await patch(mail, 'text', { subject: subject.value, body: area.value });
      mine.typed.delete(name);
      return () => put(now, 'Saved.');
    }).classList.add('tall-sheet');
    area.focus();
  }

  // ---------- 4 What went out ----------
  function drawDays(sent) {
    const { days } = mine.data, most = Math.max(1, ...days.map((day) => day.sent)), all = days.reduce((sum, day) => sum + day.sent, 0);
    daysBox.hidden = !sent;
    if (sent) place(daysBox, [days, mine.day], () => [el('div', { class: 'card-head' }, el('h2', { text: 'Sent' }), el('span', { class: 'small', text: all + ' in two weeks' })),
      el('div', { class: 'bars' }, days.map(({ day, sent: count }, index) => el('button', { type: 'button', 'aria-label': dayWords(day) + ': ' + many(count, 'email'), 'aria-pressed': String(mine.day === day), disabled: !count, on: () => choose('left', mine.day === day ? '' : day) }, el('i', { vars: { part: count / most }, 'data-count': String(count) }), index === days.length - 1 ? 'Today' : String(Number(day.slice(8))))))]);
  }
  async function choose(name, day = '') {
    const list = mine.lists[name] || await begin(name);
    if (day) await reach(list, day);
    mine.lists[name] = list; Object.assign(mine, { show: name, day, rows: ROWS }); show();
  }
  function drawList() {
    const { counts } = mine.data.card, there = Object.keys(LISTS).filter((each) => counts[each]), list = mine.lists[mine.show];
    listBox.hidden = !there.length;
    if (!list) { choose(mine.show, mine.day).catch(() => {}); return; } // somebody chose it while the page was being read
    const fits = mine.day ? list.mails.filter((mail) => dayWords(mail.sentAt) === dayWords(mine.day)) : list.mails, all = mine.day || list.end ? fits.length : Math.max(counts[mine.show], fits.length);
    const rows = fits.length <= mine.rows + 2 ? fits.length : mine.rows, left = Math.min(PART, all - rows); // nobody has to press for one or two more
    if (there.length) place(listBox, [mine.show, mine.day, rows, fits, all, there.map((each) => counts[each]), mine.data.card.mailbox, able()], () => [el('div', { class: 'card-head' }, el('h2', { text: 'Emails' }), el('div', { class: 'filter acts', role: 'group', 'aria-label': 'Show' }, there.map((each) => el('button', { type: 'button', class: 'btn', 'aria-pressed': String(each === mine.show), on: () => choose(each) }, LISTS[each] + ' ', el('span', { class: 'num', text: String(counts[each]) }))))),
      mine.day ? el('div', { class: 'acts' }, el('span', { class: 'small', text: many(fits.length, 'email') + ' sent on ' + dayWords(mine.day) }), button('Show all days', 'link', () => choose('left'))) : null, fits.slice(0, rows).map((mail) => row(mail)),
      left > 0 ? el('div', { class: 'acts' }, button('Show ' + left + ' more', 'link', async () => { mine.rows += PART; while (!list.end && list.mails.length < mine.rows) await further(list); show(); })) : null]);
  }

  // ---------- Now ----------
  // What is known stands here at once, and is read anew behind it. Two questions at the same time are one.
  if (mine.data) show();
  const key = JSON.stringify([app.presses, one.hr, app.data.sending, one.jobs.on, Math.floor(Date.now() / SLOT)]);
  if (key !== mine.key) {
    if (mine.asking?.key !== key) {
      const going = { key };
      going.work = read().then((news) => { if (mine.asking === going) Object.assign(mine, news, { key }); }).finally(() => { if (mine.asking === going) mine.asking = null; });
      mine.asking = going;
    }
    try { await mine.asking.work; } catch (error) { if (!mine.data) box.replaceChildren(); throw error; }
  }
  if (box.isConnected && mine.data) show();
}
