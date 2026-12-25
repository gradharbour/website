// Operations > Hiring contacts: Rounds, People and Answers (server/outreach.mjs, outreach-people.mjs, outreach-read.mjs), the panel "HR outreach" in Control and the card "HR emails"
// in a customer's window. By role is staff-hiring-contacts.js, which takes the card of one email from here. Team only.
//   #hiring-contacts   #hiring-contacts?round=   ?view=people&show=   ?answer=   ?role= (By role)
// Nothing goes out from this page. A person starts a round, and the helper in each customer's own mailbox takes one email at a time, when an owner has allowed sending.
import { api, byId, link, refocus } from '/portal-shared.js';
import { chip, copy, dayLabel, dublinDay, el, say, when, whenStaffReady } from '/staff-crm-kit.js';
import { customerButtons, isOld, keepFocus, onNews, onScreen, onTabOpen, shortList, time } from '/staff-desk.js';
import { closeSheet, openSheet } from '/dash-detail.js';

const BASE = '/api/staff/outreach', PART = 50;
const KINDS = { applied: 'About a sent application', role: 'About an open job', open: 'Open application', test: 'Test', answer: 'Our answer' };
const STATES = { planned: ['Planned', 'info'], held: ['Not ticked', 'warn'], sending: ['On its way', 'info'], unsure: ['Not certain', 'warn'], sent: ['Sent', 'good'], bounced: ['Did not arrive', 'bad'], stopped: ['Not sent', 'muted'] };
const ROUNDS = { draft: ['Draft', 'muted'], running: ['Running', 'info'], stopped: ['Stopped', 'warn'], done: ['Done', 'good'] };
const NUMBERS = [['planned', 'planned'], ['held', 'not ticked'], ['out', 'on their way'], ['sent', 'sent'], ['byHand', 'sent by hand'], ['follow', 'second emails'], ['answered', 'answered'], ['interested', 'interested'], ['bounced', 'did not arrive'], ['unsure', 'not certain']];
const ANSWER_TONE = { interested: 'good', somebody: 'info', unclear: 'warn', stop: 'bad', left: 'muted', notnow: 'muted', away: 'muted' };
// replaceChildren writes the word "null" for a part that is not there.
const put_ = (box, ...parts) => box.replaceChildren(...parts.filter((part) => part !== null && part !== undefined && part !== false));
const many = (n, one, more = one + 's') => n.toLocaleString('en-IE') + ' ' + (n === 1 ? one : more);
const press = (text, onclick, more = {}) => el('button', { type: 'button', class: 'button secondary compact', text, onclick, ...more });
const line = () => el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
const choice = (name, pairs, value) => { const select = el('select', { name }, pairs.map(([key, text]) => el('option', { value: key, text }))); select.value = String(value ?? pairs[0]?.[0] ?? ''); return select; };
const labelled = (text, control, hint = '') => el('label', {}, text, control, hint ? el('small', { class: 'crm-meta', text: hint }) : null);
const tick = (name, text, checked = false) => el('label', { class: 'crm-check' }, el('input', { type: 'checkbox', name, checked }), text);
// Asks once, with the button closed meanwhile, and says beside it what went wrong. Answers null then.
async function once(button, said, work) {
  if (button.disabled) return null;
  button.disabled = true;
  say(said, '');
  try { return await work() ?? true; } catch (error) { say(said, error.message, true); return null; } finally { button.disabled = false; refocus(button, said, !said.hidden && said.hasAttribute('data-error')); }
}

// ---------- One email ----------
// The text without its last lines: name and address of the firm, where the address is from and the link. Nobody changes those.
const cutOf = (body) => { const at = body.lastIndexOf('\n\n--\n'); return at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at)]; };
// byHand: whether "Copy to send by hand" may stand there (a round that is not started sends nothing). changed(mail): after each change.
export function mailCard(mail, { open = false, byHand = false, tag = 'li', head = true, changed = () => {} } = {}) {
  const card = el(tag, { class: 'crm-draft or-mail', 'data-id': mail.id });
  let shown = open;
  const draw = (words = '', failed = false) => {
    const said = line(), [text, last] = cutOf(mail.body || ''), [word, tone] = STATES[mail.state] || [mail.state, 'muted'], waits = ['planned', 'held'].includes(mail.state);
    const act = async (button, what, done, more = {}) => {
      const answer = await once(button, said, () => api(BASE + '/mails/' + encodeURIComponent(mail.id), { method: 'PATCH', data: { act: what, version: mail.version, ...more } }));
      if (!answer) return false;
      mail = answer.mail;
      draw(done);
      changed(mail);
      return true;
    };
    const box = el('div', { class: 'or-text' }, el('p', { class: 'crm-meta', text: 'To ' + mail.email }), el('p', {}, el('strong', { text: mail.subject || 'No subject any more' })), el('p', { class: 'crm-text', text }), last ? el('p', { class: 'crm-text or-last', text: last.trim() }) : null);
    const change = press('Change', () => {
      const subject = el('input', { name: 'subject', maxlength: '200', value: mail.subject }), body = el('textarea', { name: 'body', rows: '9', maxlength: '6000' });
      body.value = text;
      const save = el('button', { type: 'button', class: 'button secondary compact', text: 'Save the text', onclick: () => act(save, 'text', 'Saved.', { subject: subject.value, body: body.value }) });
      put_(box, el('div', { class: 'portal-form crm-draft-form' }, labelled('Subject', subject), labelled('Text', body), el('p', { class: 'crm-meta', text: 'The last lines stay as they are.' }), el('div', { class: 'portal-actions' }, save, press('Do not change it', () => draw()))));
      buttons.hidden = true;
      subject.focus();
    });
    const same = mail.why === 'Same name, look';
    const hand = press('Copy to send by hand', async () => {
      const all = 'To: ' + mail.email + '\nSubject: ' + mail.subject + '\n\n' + mail.body;
      if (!await act(hand, 'by-hand', '')) return;
      draw(await copy(all) ? 'Copied. Send it now from the customer\'s own mailbox, then say here if it was sent.' : 'Copy did not work in this browser. Select the text and copy it, then say here if it was sent.');
    });
    const buttons = el('div', { class: 'portal-actions' }, ...(waits ? [same ? press('It is the same company', (event) => act(event.currentTarget, 'tick', 'Ticked.')) : null, change, byHand && !same ? hand : null, press('Leave out', (event) => act(event.currentTarget, 'leave-out', 'Left out.'))]
      : mail.state === 'unsure' || (mail.state === 'sending' && mail.byHand) ? [press('It was sent', (event) => act(event.currentTarget, 'was-sent', 'Noted as sent.')), press('It was not sent', (event) => act(event.currentTarget, 'not-sent', 'Noted. It stays here.'))] : []).filter(Boolean));
    const facts = [KINDS[mail.kind], mail.reason, mail.cv ? 'with the CV' : '', mail.sentAt ? 'sent ' + when(mail.sentAt) + (mail.byHand ? ' by hand' : '') : ''].filter(Boolean).join(' · ');
    const body = el('div', { class: 'crm-draft-form' }, mail.why ? el('p', { class: 'crm-why', text: mail.why }) : null, el('p', { class: 'crm-meta', text: facts }), box, mail.answerText ? el('blockquote', { class: 'or-said', text: mail.answerText }) : null, said, buttons);
    if (!head) card.replaceChildren(body);
    else {
      const details = el('details', { open: shown || null }, el('summary', {}, el('span', { class: 'crm-msg-head' }, el('h3', { text: [mail.person || mail.email, mail.company].filter(Boolean).join(', ') }), el('span', { class: 'crm-chips' }, mail.answer ? chip('Answered', 'good') : null, chip(word, tone))),
        el('span', { class: 'crm-meta or-first', text: [mail.name, text.split('\n').filter(Boolean)[1] || mail.subject].filter(Boolean).join(' · ') })), body);
      details.addEventListener('toggle', () => { shown = details.open; });
      card.replaceChildren(details);
    }
    if (words) { say(said, words, failed); said.focus({ preventScroll: true }); }
  };
  draw();
  return card;
}
// A list behind a number: the same condition on the server counts and lists it.
async function openNumber(title, query, opener) {
  const list = el('ul', { class: 'portal-list' }), said = line(), more = press('Show more', () => load());
  let page = 0;
  openSheet({ title, opener, body: [said, list, more] });
  async function load() {
    const answer = await once(more, said, () => api(BASE + '/mails?' + new URLSearchParams({ ...query, page })));
    if (!answer) return;
    page += 1;
    list.append(...answer.mails.map((mail) => mailCard(mail, { byHand: true })));
    if (!list.children.length) list.append(el('li', { class: 'empty', text: 'Nothing here.' }));
    more.hidden = answer.mails.length < PART;
  }
  await load();
}
const numbers = (counts, query, title) => el('p', { class: 'or-numbers' }, NUMBERS.filter(([key]) => counts[key]).map(([key, word]) => el('button', { type: 'button', class: 'crm-link', text: counts[key].toLocaleString('en-IE') + ' ' + word, onclick: (event) => openNumber(title + ': ' + word, { show: key, ...query }, event.currentTarget) })));

// ---------- The page ----------
let home = null, askedAt = 0;
const bar = byId('outreach-bar'), root = byId('outreach-panel'), role = byId('hc-root');
const VIEWS = [['rounds', 'Rounds'], ['people', 'People'], ['answers', 'Answers'], ['roles', 'By role']];
let view = 'rounds', only = '';
const state = el('p', { class: 'crm-meta or-state' }), top = line(), parts = {};
const tabs = el('div', { class: 'crm-seg crm-switch', role: 'group', 'aria-label': 'What to show' }, VIEWS.map(([id, text]) => el('button', { type: 'button', 'data-view': id, 'aria-pressed': 'false', onclick: () => { only = ''; show(id); history.replaceState(history.state, '', '#hiring-contacts?view=' + id); } }, el('span', { text }), id === 'answers' ? el('span', { class: 'crm-col-count', hidden: true }) : null)));

function sayState() {
  const now = home.state, stop = press('Stop all', async (event) => {
    if (!window.confirm('Stop all HR emails for every customer? Only an owner can allow them again.')) return;
    const answer = await once(event.currentTarget, top, () => api(BASE + '/stop-all', { method: 'POST', data: {} }));
    if (answer) { await load(); say(top, 'Stopped.' + (answer.onTheirWay.length ? ' ' + many(answer.onTheirWay.length, 'email was', 'emails were') + ' handed out a moment ago and may still arrive.' : '')); top.focus(); }
  });
  put_(state, now.on ? 'Sending: ' + now.today + ' of ' + now.perDay + ' today. ' + now.can + ' of ' + many(now.running, 'mailbox', 'mailboxes') + ' can send.' : 'Sending is off' + (now.why ? ' (' + now.why + ')' : '') + '. ' + now.can + ' of ' + many(now.running, 'mailbox', 'mailboxes') + ' can send.', ...(now.on ? [' ', stop] : []));
  const count = tabs.querySelector('.crm-col-count');
  count.textContent = String(home.waiting);
  count.hidden = !home.waiting;
}
async function load() {
  askedAt = Date.now();
  try { home = await api(BASE); say(top, ''); } catch (error) { askedAt = 0; say(top, error.message, true); return; }
  sayState();
  if (view === 'rounds') keepFocus(parts.rounds, drawRounds);
}
function show(id, ask = true) {
  if (ask && id !== view) say(top, '');
  view = VIEWS.some(([key]) => key === id) ? id : 'rounds';
  for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  root.classList.toggle('is-off', view === 'roles');
  role.classList.toggle('is-off', view !== 'roles');
  for (const [key, part] of Object.entries(parts)) part.hidden = key !== view;
  if (!ask || view === 'roles') return;
  if (view === 'rounds' && home) drawRounds(); else if (view === 'people') people(); else if (view === 'answers') answers();
}

// ---------- Rounds ----------
function drawRounds() {
  const box = parts.rounds, make = el('button', { type: 'button', class: 'button primary', text: 'New round', onclick: () => newRound(make) });
  const rows = home.rounds.map((round) => {
    const said = line(), [word, tone] = ROUNDS[round.state], go = async (button, act, words, method = 'POST') => {
      if (!await once(button, said, () => api(BASE + '/rounds/' + encodeURIComponent(round.id) + (act ? '/' + act : ''), { method, data: method === 'POST' ? {} : undefined }))) return;
      await load();
      say(top, words); top.focus();
    };
    const buttons = { draft: [press('Look and start', (event) => lookAt(round.id, event.currentTarget)), press('Delete the draft', (event) => window.confirm('Delete this draft?') && go(event.currentTarget, '', 'Deleted.', 'DELETE'))], running: [press('Stop', (event) => go(event.currentTarget, 'stop', 'Stopped. What was not sent yet stays here.'))],
      stopped: [press('Go on', (event) => go(event.currentTarget, 'go', 'It goes on.'))], done: [] }[round.state];
    return el('li', { class: 'crm-draft or-row', 'data-id': round.id }, el('div', { class: 'crm-msg-head' }, el('h3', { text: round.name }), el('span', { class: 'crm-chips' }, chip(word, tone))),
      el('p', { class: 'crm-meta' }, many(round.customers, 'customer') + ' · made by ' + round.madeBy + ', ', time(round.madeAt), round.startedAt ? ' · started ' : '', time(round.startedAt)), numbers(round.counts, { round: round.id }, round.name), said,
      el('div', { class: 'portal-actions' }, buttons, round.state === 'draft' ? null : press('Same choices again', async (event) => { const old = await once(event.currentTarget, said, () => api(BASE + '/rounds/' + encodeURIComponent(round.id))); if (old) newRound(null, old); })));
  });
  put_(box, el('div', { class: 'crm-msg-head' }, el('h2', { text: 'Rounds' }), make), el('p', { class: 'crm-meta', text: many(home.people.n, 'person', 'people') + ' saved, ' + home.people.ready + ' may be written to.' }),
    el('ul', { class: 'portal-list' }, rows.length ? shortList(rows, 'outreach-rounds', 8) : el('li', { class: 'empty', text: 'No round yet. Upload people first, then press New round.' })));
}

// A new round: who, look, start. old: the round whose choices are taken again.
async function newRound(opener, old = null) {
  const said = line(), form = el('form', { class: 'portal-form or-form' }), content = openSheet({ title: 'New round', opener, body: [said, form] });
  say(said, 'Loading…');
  let people_;
  try { [people_] = await Promise.all([api(BASE + '/people?show=ready'), home ? null : load()]); say(said, ''); } catch (error) { say(said, error.message, true); return; }
  const may = home.customers.filter((one) => one.on), leads = [...new Set(may.map((one) => one.lead).filter(Boolean))].sort();
  const who = choice('customers', [['all', 'All who may'], ...(leads.length ? [['lead', 'All of one lead']] : []), ['choose', 'Choose']], old?.lead ? 'lead' : old?.asked ? 'choose' : 'all'), lead = choice('lead', leads.map((one) => [one, one]), old?.lead || leads[0]), asked = new Set(old?.asked || []);
  const boxes = el('fieldset', { class: 'or-boxes' }, el('legend', { text: 'Customers' }), may.map((one) => tick('customer:' + one.id, one.name, asked.has(one.id))));
  const from = choice('people', [['all', 'Everybody who may be written to'], ...people_.uploads.map((one) => ['upload:' + one.id, one.id + ' (' + one.n + ')']), ['tag', 'One tag']], old?.upload ? 'upload:' + old.upload : old?.tag ? 'tag' : 'all'), tag = el('input', { name: 'tag', maxlength: '60', value: old?.tag || '' });
  const kind = choice('kind', [['best', 'The best for each'], ['applied', KINDS.applied], ['role', KINDS.role], ['open', KINDS.open]], old?.kind || 'best'), per = choice('per', [1, 3, 5, 10].map((n) => [String(n), String(n)]), old?.per || 5), cv = choice('cv', [['asked', 'Only where the address asks for applications'], ['never', 'Never']], old?.cv || 'asked');
  const [leadBox, tagBox] = [labelled('Lead', lead), labelled('Tag', tag)], fit = () => { leadBox.hidden = who.value !== 'lead'; boxes.hidden = who.value !== 'choose'; tagBox.hidden = from.value !== 'tag'; };
  const next = el('button', { type: 'submit', class: 'button primary', text: 'Look at the emails' });
  form.append(labelled('Customers', who), leadBox, boxes, labelled('People', from, many(people_.count, 'person', 'people') + ' in Ireland may be written to now.'), tagBox, labelled('Message', kind), labelled('Emails for each customer', per), labelled('CV', cv), el('div', { class: 'portal-actions' }, next));
  form.addEventListener('change', fit);
  fit();
  who.focus();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = { kind: kind.value, per: Number(per.value), cv: cv.value, customers: who.value === 'choose' ? [...boxes.querySelectorAll('input:checked')].map((one) => one.name.slice(9)) : 'all', lead: who.value === 'lead' ? lead.value : '', upload: from.value.startsWith('upload:') ? from.value.slice(7) : '', tag: from.value === 'tag' ? tag.value : '' };
    if (from.value === 'tag' && !tag.value.trim()) { say(said, 'Write the tag.', true); tag.focus(); return; }
    const made = await once(next, said, () => api(BASE + '/rounds', { method: 'POST', data }));
    if (made) await look(content, made.id);
  });
}
const lookAt = (id, opener) => look(openSheet({ title: 'New round', opener, body: [] }), id);
// The second and third step in the same sheet. Closing it keeps the draft. words: why Start did not work, shown above the list that was read again.
async function look(content, id, words = '') {
  const said = line(), progress = el('p', { class: 'crm-meta', role: 'status', text: 'Loading…' }), address = BASE + '/rounds/' + encodeURIComponent(id);
  content.replaceChildren(progress, said);
  let round;
  try {
    round = await api(address);
    while (round.done < round.of) {
      progress.textContent = 'Writing the emails: ' + round.done + ' of ' + round.of + ' customers.';
      if (!content.isConnected) return load(); // the sheet was closed: the rest is written when the draft is opened again
      round = await api(address + '/plan', { method: 'POST', data: {}, timeout: 60000 });
    }
  } catch (error) { progress.textContent = ''; say(said, error.message, true); content.append(press('Try again', () => look(content, id))); return; }
  load();
  const summary = el('div'), list = el('ul', { class: 'portal-list' }), start = el('div', { class: 'or-start' }), first = new Set();
  const more = press('Show more', async () => { const answer = await once(more, said, () => api(address + '?page=' + (round.page + 1))); if (answer) { round = { ...round, ...answer }; add(answer.mails); } });
  const again = async () => { try { const { mails, page, ...rest } = await api(address); round = { ...round, ...rest }; sum(); } catch (error) { say(said, error.message, true); } };
  const add = (mails) => { list.append(...mails.map((mail) => { const isFirst = mail.state !== 'held' && !first.has(mail.kind); if (isFirst) first.add(mail.kind); return mailCard(mail, { open: isFirst, changed: again }); })); more.hidden = list.children.length >= round.counts.planned + round.counts.held || mails.length < PART; };
  function sum() {
    const { counts } = round, all = counts.planned + counts.held, waits = round.people.filter((one) => one.waits), bare = round.people.filter((one) => !one.result);
    const names = (title, rows) => (rows.length ? el('details', { class: 's-fold' }, el('summary', { text: title }), el('ul', { class: 'or-names' }, rows.map((one) => el('li', {}, one.name || 'Customer', one.why || one.waits ? ': ' + (one.why || one.waits) : '', ' ', customerButtons({ id: one.id }))))) : null);
    put_(summary, el('p', {}, el('strong', { text: many(all, 'email') + ' for ' + many(round.people.length, 'customer') + '.' }), counts.held ? ' ' + many(counts.held, 'email is', 'emails are') + ' not ticked and will not go.' : ''),
      ...[names(many(round.left.length, 'customer') + ' left out', round.left), names(many(waits.length, 'customer') + ' whose mailbox cannot send yet: their emails wait, or you send them by hand', waits), names(many(bare.length, 'customer') + ' without the sentence about their best result', bare), names('Where they work now: nobody there gets an email', round.people.map((one) => ({ id: one.id, name: one.name, why: one.employer === 'none' ? 'no job now' : one.employer })))].filter(Boolean));
    const go = el('button', { type: 'button', class: 'button primary', text: 'Start', disabled: !counts.planned, onclick: async () => {
      const done = await once(go, startSaid, () => api(address + '/start', { method: 'POST', data: { plan: round.plan } }));
      if (!done) return look(content, id, startSaid.textContent);
      closeSheet(); await load(); say(top, 'Started.' + (home.state.on ? '' : ' Sending is off: nothing goes out until an owner allows it in Control.')); top.focus();
    } }), startSaid = line();
    put_(start, el('p', {}, el('strong', { text: many(counts.planned, 'email') + ', at most ' + round.limits.perMailbox + ' a day from each mailbox, ' + round.limits.perDay + ' a day in all.' }), counts.planned ? ' The last one on about ' + dayLabel(round.lastDay) + '.' : ''), home?.state.on ? null : el('p', { class: 'crm-why', text: 'Sending is off. You can start the round, and nothing goes out until an owner allows it in Control.' }), startSaid, el('div', { class: 'portal-actions' }, go));
  }
  sum();
  add(round.mails);
  if (!list.children.length) list.append(el('li', { class: 'empty', text: 'Nobody in the list fits. The reasons stand above.' }));
  content.replaceChildren(summary, said, start, el('h3', { text: 'The emails' }), list, more);
  summary.tabIndex = -1; summary.focus({ preventScroll: true });
  if (words) { say(said, words, true); said.focus(); }
}

// ---------- People ----------
const SHOWS = [['', 'Everybody'], ['ready', 'May be written to'], ['missing', 'Something is missing'], ['resting', 'Resting'], ['gone', 'Address does not work, or left']];
const ask = { q: '', show: '', upload: '', page: 0 }, chosen = new Set();
const lists = { people: el('ul', { class: 'portal-list' }), answers: el('ul', { class: 'portal-list' }) }, said = { people: line(), answers: line() };
async function people() {
  const box = parts.people;
  if (!box.children.length) {
    const search = el('input', { type: 'search', maxlength: '80', autocomplete: 'off', value: ask.q }), showing = choice('show', SHOWS, ask.show), upload = choice('upload', [['', 'All uploads']], ''), undo = press('Undo this upload', () => undone(undo));
    let wait;
    const again = () => { ask.page = 0; people(); };
    search.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(() => { ask.q = search.value.trim(); again(); }, 350); });
    showing.addEventListener('change', () => { ask.show = showing.value; again(); });
    upload.addEventListener('change', () => { ask.upload = upload.value; again(); });
    const add = el('button', { type: 'button', class: 'button primary', text: 'Upload', onclick: async () => { const answer = await once(add, said.people, () => import('/staff-outreach-upload.js')); if (answer) answer.uploadSheet({ opener: add, done: () => { chosen.clear(); again(); load(); } }); } });
    Object.assign(box, { search, showing, upload, undo, total: el('p', { class: 'crm-counts' }), fill: fillBox(), pages: el('div', { class: 'portal-actions' }) });
    box.append(el('div', { class: 'crm-msg-head' }, el('h2', { text: 'People' }), add), el('div', { class: 'crm-toolbar', role: 'search', 'aria-label': 'Find a person' }, el('label', { class: 'crm-grow' }, 'Search', search), el('label', {}, 'Show', showing), el('label', {}, 'Upload', upload), undo), box.total, said.people, box.fill, lists.people, box.pages);
  }
  const asked = JSON.stringify(ask);
  let answer;
  try { answer = await api(BASE + '/people?' + new URLSearchParams(ask)); } catch (error) { say(said.people, error.message, true); return; }
  if (asked !== JSON.stringify(ask)) return;
  box.showing.value = ask.show; if (document.activeElement !== box.search) box.search.value = ask.q;
  box.upload.replaceChildren(el('option', { value: '', text: 'All uploads' }), ...answer.uploads.map((one) => el('option', { value: one.id, text: one.id + ' (' + one.n + ')' })));
  box.upload.value = ask.upload;
  box.undo.hidden = !ask.upload;
  box.total.textContent = many(answer.count, 'person', 'people');
  keepFocus(lists.people, () => lists.people.replaceChildren(...(answer.people.length ? answer.people.map(personRow) : [el('li', { class: 'empty', text: 'Nobody here.' })])));
  const turn = (text, step) => press(text, () => { ask.page += step; people().then(() => box.total.scrollIntoView({ block: 'nearest' })); });
  box.pages.replaceChildren(...(ask.page ? [turn('Newer', -1)] : []), ...((ask.page + 1) * PART < answer.count ? [turn('Older', 1)] : []));
  box.fill.hidden = !chosen.size;
}
function personRow(one) {
  const mark = el('input', { type: 'checkbox', checked: chosen.has(one.id), 'aria-label': 'Choose ' + (one.fullName || one.email), onchange: () => { if (mark.checked && chosen.size < 100) chosen.add(one.id); else { chosen.delete(one.id); mark.checked = false; } parts.people.fill.hidden = !chosen.size; parts.people.fill.count(); } });
  const rests = one.restUntil && one.restUntil > new Date().toISOString() ? 'rests until ' + dayLabel(one.restUntil.slice(0, 10)) : '', note = line();
  const never = async (event, whole) => {
    if (!window.confirm(whole ? 'Never write to anybody at ' + one.site + ' again, for every customer?' : 'Never write to ' + one.email + ' again, for every customer?')) return;
    if (await once(event.currentTarget, note, () => api(BASE + '/never', { method: 'POST', data: whole ? { site: one.site } : { email: one.email } }))) { chosen.delete(one.id); await people(); say(said.people, (whole ? one.site : one.email) + ' is on the list of people we never write to.'); said.people.focus(); }
  };
  return el('li', { class: 'crm-draft or-person', 'data-id': one.id }, el('label', { class: 'or-mark' }, mark), el('details', {}, el('summary', {}, el('span', { class: 'crm-msg-head' }, el('h3', { text: [one.fullName || one.kindLabel, one.company].filter(Boolean).join(', ') }), el('span', { class: 'crm-chips' }, one.missing ? chip(one.mailState && one.mailState !== 'look' ? 'Not used' : 'Not yet', 'warn') : rests ? chip('Resting') : chip('May be written to', 'good'))),
    el('span', { class: 'crm-meta', text: [one.title, one.email, one.lastMailAt ? 'last email ' + when(one.lastMailAt) : '', rests, one.missing].filter(Boolean).join(' · ') })),
  el('div', { class: 'crm-draft-form' }, el('p', { class: 'crm-meta' }, [one.kindLabel, one.country === 'IE' ? 'Ireland' : one.country, one.tag && 'tag ' + one.tag, one.invites ? 'asks for applications' : '', one.upload && 'from ' + one.upload].filter(Boolean).join(' · ')),
    one.sourceUrl ? el('p', { class: 'crm-meta' }, 'Found ' + (one.sourceOn ? 'on ' + dayLabel(one.sourceOn) + ' ' : '') + 'at ', link('this page', one.sourceUrl, { external: true })) : null, one.note ? el('p', { class: 'crm-text', text: one.note }) : null, note,
    el('div', { class: 'portal-actions' }, press('Never write to them', (event) => never(event, false)), press('Nobody at this company', (event) => never(event, true))))));
}
// What is missing, for up to 100 at once.
function fillBox() {
  const country = choice('country', [['', 'Leave as it is'], ['IE', 'Ireland']], ''), url = el('input', { name: 'sourceUrl', maxlength: '500', inputmode: 'url' }), on = el('input', { name: 'sourceOn', type: 'date', max: dublinDay() }), tag = el('input', { name: 'tag', maxlength: '60' }), invites = choice('invites', [['', 'Leave as it is'], ['yes', 'Yes'], ['no', 'No']], ''), count = el('h3');
  const save = el('button', { type: 'submit', class: 'button secondary', text: 'Fill in' });
  const box = el('form', { class: 'portal-form or-fill', hidden: true, onsubmit: async (event) => {
    event.preventDefault();
    const answer = await once(save, said.people, () => api(BASE + '/people', { method: 'PATCH', data: { ids: [...chosen], country: country.value, sourceUrl: url.value.trim(), sourceOn: on.value, tag: tag.value.trim(), ...(invites.value ? { invites: invites.value === 'yes' } : {}) } }));
    if (answer) { chosen.clear(); box.reset(); await people(); say(said.people, many(answer.changed, 'person', 'people') + ' changed.' + (answer.abroad ? ' ' + answer.abroad + ' did not get "Ireland": the website ends in the letters of another country.' : '')); said.people.focus(); }
  } }, count, el('div', { class: 'or-grid' }, labelled('Country', country), labelled('Source link', url), labelled('Source day', on), labelled('Tag', tag), labelled('Asks for applications', invites)), el('div', { class: 'portal-actions' }, save, press('Choose nobody', () => { chosen.clear(); people(); })));
  box.count = () => { count.textContent = many(chosen.size, 'person', 'people') + ' chosen'; };
  return box;
}
async function undone(button) {
  if (!window.confirm('Take away the people of "' + ask.upload + '" to whom nobody has written?')) return;
  const answer = await once(button, said.people, () => api(BASE + '/uploads/undo', { method: 'POST', data: { upload: ask.upload } }));
  if (!answer) return;
  if (!answer.stay) ask.upload = '';
  await people(); load();
  say(said.people, many(answer.gone, 'person', 'people') + ' taken away.' + (answer.stay ? ' ' + answer.stay + ' stay. ' + answer.why : '')); said.people.focus();
}

// ---------- Answers ----------
const reply = new Map(); // what somebody types for an answer, until it is sent
let answersPage = 0, answersShow = '';
async function answers() {
  const box = parts.answers;
  if (!box.children.length) {
    const showing = choice('answers', [['', 'All']], '');
    showing.addEventListener('change', () => { answersShow = showing.value; answersPage = 0; only = ''; answers(); });
    Object.assign(box, { showing, total: el('p', { class: 'crm-counts' }), pages: el('div', { class: 'portal-actions' }) });
    box.append(el('h2', { text: 'Answers' }), el('div', { class: 'crm-toolbar' }, el('label', {}, 'Show', showing)), box.total, said.answers, lists.answers, box.pages);
  }
  let answer;
  try { answer = await api(BASE + '/answers?' + new URLSearchParams({ page: answersPage, show: answersShow, answer: only })); } catch (error) { say(said.answers, error.message, true); return; }
  if (box.showing.options.length < 2) box.showing.append(...Object.entries(answer.words).filter(([key]) => key !== 'bounced').map(([value, text]) => el('option', { value, text })));
  box.showing.value = answersShow;
  put_(box.total, only ? 'One answer. ' : many(answer.count, 'answer') + (answer.waiting ? ', ' + many(answer.waiting, 'waits', 'wait') + ' for you' : ''), only ? press('Show all', () => { only = ''; history.replaceState(history.state, '', '#hiring-contacts?view=answers'); answers(); }) : '');
  keepFocus(lists.answers, () => lists.answers.replaceChildren(...(answer.answers.length ? answer.answers.map((one) => answerCard(one, answer.words)) : [el('li', { class: 'empty', text: only ? 'This answer is not here any more.' : 'No answer yet.' })])));
  const turn = (text, step) => press(text, () => { answersPage += step; answers(); });
  box.pages.replaceChildren(...(answersPage ? [turn('Newer', -1)] : []), ...((answersPage + 1) * PART < answer.count ? [turn('Older', 1)] : []));
}
function answerCard(one, words) {
  const note = line(), no = one.answer === 'stop', key = one.id;
  const tell = async (button, data, done) => {
    if (!await once(button, note, () => api(BASE + '/answers/' + encodeURIComponent(one.id), { method: 'POST', data: { version: data.act === 'send' ? undefined : one.version, ...data } }))) return;
    if (data.act === 'send') reply.delete(key);
    await answers(); load(); say(said.answers, done); said.answers.focus();
  };
  const means = [['interested', 'Interested'], ['notnow', 'Not now'], ['somebody', 'Ask somebody else'], ['left', 'Has left']].filter(([value]) => value !== one.answer);
  const stop = (event, company) => window.confirm(company ? 'Never write to anybody at ' + one.company + ' again, for every customer?' : 'Never write to ' + one.email + ' again, for every customer?') && tell(event.currentTarget, { act: 'mean', answer: 'stop', company }, 'On the list of people we never write to.');
  const text = el('textarea', { name: 'reply', rows: '6', maxlength: '4000', oninput: () => reply.set(key, { ...reply.get(key), text: text.value }) }), cv = tick('cv', 'With the CV');
  text.value = reply.get(key)?.text || '';
  // The number of this answer stays the same until it is sent, so two presses send one email.
  const number = () => { const kept = reply.get(key) || {}; kept.id ||= crypto.randomUUID(); reply.set(key, kept); return kept.id; };
  const send = press('Send from the mailbox', () => (text.value.trim() ? tell(send, { act: 'send', id: number(), text: text.value, cv: cv.querySelector('input').checked }, 'It leaves from the customer\'s mailbox in the next minutes.') : (say(note, 'Write the answer first.', true), text.focus())));
  const write = no || !one.customer ? null : el('details', { open: reply.get(key)?.text ? true : null }, el('summary', { text: 'Write an answer' }), el('div', { class: 'portal-form crm-draft-form' }, labelled('Answer, as the customer', text), cv, el('div', { class: 'portal-actions' }, send, press('Copy', async () => say(note, await copy(text.value) ? 'Copied. Send it from the customer\'s mailbox, then press Done.' : 'Copy did not work in this browser.', false)))));
  return el('li', { class: 'crm-draft or-answer', 'data-id': one.id }, el('div', { class: 'crm-msg-head' }, el('h3', { text: [one.person || one.answerFrom || one.email, one.company].filter(Boolean).join(', ') }), el('span', { class: 'crm-chips' }, one.waits ? chip('Waits for you', 'warn') : null, chip(words[one.answer] || one.answer, ANSWER_TONE[one.answer]))),
    el('p', { class: 'crm-meta' }, 'For ' + (one.name || 'a customer who was deleted') + ' · ', time(one.answerAt), one.answeredBy ? ' · decided by ' + one.answeredBy : '', /not proven/.test(one.answerFrom || '') ? ' · sender not proven' : ''),
    one.answerText ? el('blockquote', { class: 'or-said', text: one.answerText }) : null, el('details', {}, el('summary', { text: 'Our email' }), el('p', { class: 'crm-text', text: [one.subject, one.body].filter(Boolean).join('\n\n') || 'The text was deleted with the customer.' })), write, note,
    el('div', { class: 'crm-customer' }, one.customer ? customerButtons({ id: one.customer, tab: 'jobs', part: 'jobs', job: one.matchId || undefined }) : null),
    no ? null : el('div', { class: 'portal-actions', role: 'group', 'aria-label': 'What it means' }, one.waits ? press('Done', (event) => tell(event.currentTarget, { act: 'done' }, 'Done.')) : null, means.map(([value, label]) => press(label, (event) => tell(event.currentTarget, { act: 'mean', answer: value }, 'Noted: ' + label + '.'))), press('No more emails', (event) => stop(event, false)), press('Nobody at this company', (event) => stop(event, true))));
}

// ---------- Control: the switch and the settings ----------
const FIELDS = { rest: ['Days between two emails to one person', (n) => n + ' days'], perMailbox: ['Emails a day from one mailbox', (n) => String(n)], perDay: ['Emails a day in all', (n) => String(n)], follow: ['Second email when nobody answered', (n) => (n ? 'After ' + n + ' days' : 'Never')] };
export async function outreachControl(box, { owner }) {
  const said_ = line();
  put_(box, el('p', { class: 'cd-note', text: 'Loading…' }));
  let data;
  const read = async () => { data = await api(BASE); draw(); };
  const save = async (button, path, body, words, method = 'POST') => { const answer = await once(button, said_, () => api(BASE + path, { method, data: body })); if (!answer) return; if (answer.state) { data = answer; draw(); } else await read(); say(said_, words); said_.focus(); };
  function draw() {
    const { state: now, settings, wordings, kinds } = data, off = !owner;
    const ticks = [['privacy', 'The privacy page is live with the sentences about these emails'], ['solicitor', 'The solicitor has answered about the licence'], ['test', 'A test email arrived at my address']].map(([name, text]) => tick(name, text));
    const allow = el('button', { type: 'button', class: 'button primary', text: 'Allow sending', onclick: () => save(allow, '/allow', Object.fromEntries(ticks.map((one) => [one.querySelector('input').name, one.querySelector('input').checked])), 'Sending is on.') });
    const stop = el('button', { type: 'button', class: 'button danger', text: 'Stop all', onclick: () => window.confirm('Stop all HR emails for every customer?') && save(stop, '/stop-all', {}, 'Sending is off.') });
    const text = (name, label, max) => labelled(label, el('input', { name, maxlength: String(max), value: settings[name] || '', disabled: off }));
    const words = Object.entries(wordings).map(([kind, rows]) => el('details', { class: 's-fold' }, el('summary', { text: kinds[kind] || kind }), rows.map((standard, index) => { const own = settings.wordings?.[kind]?.[index] || {}, body = el('textarea', { name: kind + ':' + index + ':body', rows: '4', maxlength: '1200', disabled: off }); body.value = own.body || standard.body;
      return el('div', { class: 'or-wording' }, el('h4', { text: 'Wording ' + (index + 1) }), kind === 'follow' ? null : labelled('Subject', el('input', { name: kind + ':' + index + ':subject', maxlength: '120', value: own.subject || standard.subject, disabled: off })), labelled('Text', body)); })));
    const keep = el('button', { type: 'submit', class: 'button secondary', text: 'Save the settings', disabled: off });
    const form = el('form', { class: 'portal-form or-form', onsubmit: (event) => {
      event.preventDefault();
      const value = (name) => form.elements[name], sent = { firm: value('firm').value, legal: value('legal').value, address: value('address').value, everybody: value('everybody').value === 'yes', mornings: value('mornings').checked, version: settings.version, wordings: {} };
      for (const key of Object.keys(FIELDS)) sent[key] = Number(value(key).value);
      for (const [kind, rows] of Object.entries(wordings)) sent.wordings[kind] = rows.map((_, index) => ({ subject: value(kind + ':' + index + ':subject')?.value || '', body: value(kind + ':' + index + ':body').value }));
      save(keep, '/settings', sent, 'Saved.', 'PUT');
    } }, el('h3', { text: 'Settings' }), off ? el('p', { class: 'crm-meta', text: 'Only an owner changes these. You can read them.' }) : null, el('div', { class: 'or-grid' }, text('firm', 'Name of the firm, under every email', 120), text('legal', 'Legal form and number', 120), text('address', 'Address of the firm', 200),
      Object.entries(FIELDS).map(([key, [label, word]]) => { const select = choice(key, settings.choices[key].map((n) => [String(n), word(n)]), settings[key]); select.disabled = off; return labelled(label, select); }), (() => { const select = choice('everybody', [['', 'Only people at companies the customer has to do with'], ['yes', 'Everybody who hires in the customer\'s field']], settings.everybody ? 'yes' : ''); select.disabled = off; return labelled('Whom an open application may go to', select); })()),
    (() => { const mornings = tick('mornings', 'Only in the mornings', settings.mornings); mornings.querySelector('input').disabled = off; return mornings; })(), el('h4', { text: 'Wordings' }), words, el('div', { class: 'portal-actions' }, keep));
    const with_ = data.customers.filter((one) => one.helper), pick = choice('customer', with_.map((one) => [one.id, one.name]), with_[0]?.id), test = press('Send me a test', () => save(test, '/test', { customer: pick.value }, 'The test leaves with the next question of this mailbox, and only goes to your own address.'));
    const blocked = data.customers.filter((one) => one.stopped || one.waits || one.missing), back = el('input', { name: 'back', type: 'email', maxlength: '254' }), reason = el('input', { name: 'reason', maxlength: '200' }), free = press('Take it off the list', () => save(free, '/never', { email: back.value, reason: reason.value }, 'Taken off the list.', 'DELETE'));
    put_(box, el('h2', { text: 'HR outreach' }), el('p', {}, chip(now.on ? 'Sending is on' : 'Sending is off', now.on ? 'good' : 'muted'), ' ', now.on ? now.today + ' of ' + now.perDay + ' today. Allowed by ' + (now.by || 'an owner') + (now.at ? ', ' + when(now.at) : '') + '.' : (now.why ? now.why + '. ' : '') + 'Nothing goes out for anybody.'), said_,
      now.on ? el('div', { class: 'portal-actions' }, stop) : owner ? el('div', { class: 'or-allow' }, ticks, el('div', { class: 'portal-actions' }, allow)) : el('p', { class: 'crm-meta', text: 'Only an owner can allow sending.' }),
      with_.length && owner ? el('div', { class: 'or-inline' }, labelled('Test from the mailbox of', pick), test) : null,
      blocked.length ? el('details', { class: 's-fold' }, el('summary', { text: many(blocked.length, 'customer') + ' whose mailbox waits or stopped' }), el('ul', { class: 'or-names' }, blocked.map((one) => el('li', {}, one.name + ': ' + (one.stopped || one.waits || '"Works now at" is empty') + ' ', customerButtons({ id: one.id }))))) : null,
      form, owner ? el('details', { class: 's-fold' }, el('summary', { text: 'Take an address off the list of people we never write to' }), el('div', { class: 'portal-form or-grid' }, labelled('Address', back), labelled('Reason', reason), el('div', { class: 'portal-actions' }, free))) : null);
  }
  try { await read(); } catch (error) { box.replaceChildren(said_); say(said_, error.message, true); }
}

// ---------- The card in a customer's window ----------
export function outreachCard(first) {
  const box = el('section', { class: 'cd-ws-card or-card' }), address = BASE + '/customers/' + encodeURIComponent(first.id);
  const draw = (data, words = '') => {
    const note = line(), lines = [...new Set([data.from, ...data.lines].filter(Boolean))], on = tick('on', 'Write to employers for this customer', data.on), yesOn = el('input', { name: 'yesOn', type: 'date', max: dublinDay(), value: data.yesOn || '' });
    const from = choice('from', [['', 'No sentence'], ...lines.map((one) => [one, one.length > 90 ? one.slice(0, 89) + '…' : one])], data.from), result = el('input', { name: 'result', maxlength: '200', value: data.result }), none = tick('none', 'No job now', data.employer === 'none'), employer = el('input', { name: 'employer', maxlength: '120', value: data.employer === 'none' ? '' : data.employer });
    const leave = el('textarea', { name: 'leaveOut', rows: '2', maxlength: '2000' }), save = el('button', { type: 'submit', class: 'button secondary compact', text: 'Save' });
    leave.value = data.leaveOut;
    const fit = () => { result.disabled = !from.value; employer.disabled = none.querySelector('input').checked; };
    const put = async (button, call, done) => { const answer = await once(button, note, call); if (answer) draw(answer, done); };
    const form = el('form', { class: 'portal-form', onchange: fit, onsubmit: (event) => { event.preventDefault(); put(save, () => api(address, { method: 'PUT', data: { on: on.querySelector('input').checked, yesOn: yesOn.value, from: from.value, result: from.value ? result.value.trim() : '', employer: none.querySelector('input').checked ? 'none' : employer.value.trim(), leaveOut: leave.value, version: data.version } }), 'Saved.'); } },
      on, labelled('Day of their written yes', yesOn), labelled('Works now at', employer), none, labelled('Never write to these companies', leave, 'One on each line.'), labelled('Line of the confirmed facts', from), labelled('Best result in one sentence', result, 'Begins with "I" and says nothing that the line does not say.'), el('div', { class: 'cd-ws-actions' }, save));
    fit();
    put_(box, el('div', { class: 'cd-ws-row' }, el('h3', { text: 'HR emails' }), chip(data.stopped ? 'Mailbox stopped' : !data.on ? 'Off' : !data.employer || data.waits ? 'Waits' : 'On', data.stopped ? 'bad' : data.on && data.employer && !data.waits ? 'good' : 'muted')),
      data.stopped ? el('p', { class: 'crm-why' }, data.stopped, ' ', press('Send again', (event) => put(event.currentTarget, () => api(address + '/go-on', { method: 'POST', data: {} }), 'This mailbox may send again.'))) : null,
      ...[!data.employer && '"Works now at" is empty: write the company or tick "No job now".', !data.stopped && data.waits, data.resultLost && 'The sentence is not used any more: its line left the confirmed facts.'].filter(Boolean).map((text) => el('p', { class: 'crm-meta', text })), numbers(data.counts, { customer: data.id }, data.name || 'HR emails'), note, el('details', { class: 's-fold' }, el('summary', { text: 'Settings of these emails' }), form));
    if (words) { say(note, words); note.focus(); }
  };
  draw(first);
  return box;
}

// ---------- Start ----------
function start(session) {
  if (!root || !bar || !session.can.has('ops')) return;
  for (const id of ['rounds', 'people', 'answers']) parts[id] = el('div', { hidden: true });
  bar.replaceChildren(tabs, state);
  root.replaceChildren(top, ...Object.values(parts));
  const follow = () => {
    if (location.hash.split('?')[0] !== '#hiring-contacts') return;
    const at = new URLSearchParams(location.hash.split('?')[1] || '');
    only = at.get('answer') || '';
    if (at.get('show')) ask.show = at.get('show');
    show(at.get('role') ? 'roles' : only ? 'answers' : at.get('view') || (location.hash.includes('?') ? 'rounds' : view));
  };
  window.addEventListener('hashchange', follow);
  follow();
  onTabOpen(bar, () => { if (isOld(askedAt)) load(); });
  onNews(root, { key: 'outreach', about: ({ area }) => area === 'queue', read: (free) => { if (free() && onScreen(root)) load().then(() => { if (view === 'answers') answers(); }); }, off: () => { askedAt = 0; } });
}
whenStaffReady(start);
