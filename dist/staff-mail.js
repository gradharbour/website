// "What does this email say?" (server/employer-mail.mjs). A clear email of an employer moves its role by itself. One that is not clear waits here, in Operations >
// Messages > Job inbox, and as one line in My work: the sentences that matter, why a person has to read them, and one press for each answer. The press does
// what the rules would have done. "This was wrong" takes it back, whoever or whatever answered it. For the team only: a customer sees nothing of an email that waits.
// The job inbox has every email about an application, of all customers, with the open one beside the list. The whole email comes out of the customer's Gmail in that moment:
// nothing of it is kept with us, and the log says who opened it.
import { api, byId, dateLabel, refocus } from '/portal-shared.js';
import { chip, customerChanged, el, openCustomer, say, whenStaffReady } from '/staff-crm-kit.js';
import { act, outLink } from '/staff-customer-kit.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { chatRow, goOn, isOld, onNews, onTabOpen, panelCount, pause, time } from '/staff-desk.js';
import { workName } from '/staff-give.js';
import { correctInterviewForm, interviewWords } from '/staff-interview.js';

const PATH = '/api/staff/employer-emails';
// [the button, the chip once it is answered]
const ANSWERS = { no: ['No', 'No', 'bad'], interview: ['Interview', 'Interview', 'good'], test: ['Test', 'Test', 'info'], offer: ['Offer', 'Offer', 'good'], needs: ['They need something', 'They need something', 'warn'],
  receipt: ['Application received', 'Received', 'muted'], nothing: ['Nothing', 'Nothing', 'muted'] };
const READS_LIKE = { rejection: 'a no', interview: 'an interview', assessment: 'a test', offer: 'an offer', action: 'a request for something', acknowledgement: 'a confirmation that the application arrived' };
// Why a person reads it: the words of EMPLOYER_MAIL_WHY on the server.
const WHY = {
  unclear: ['Not clear', 'The words can mean more than one thing.'], which: ['Which job?', 'More than one application fits. Choose the one it is about.'],
  address: ['Another address', 'It does not come from the employer’s own address.'], sender: ['Sender not proven', 'Gmail could not prove who sent it.'], spam: ['In spam', 'It was in the spam folder.'],
  program: ['Strange text', 'It has words that are meant for a computer program. Read it in the mailbox.'], long: ['Not read to the end', 'It is too long to read here, or it did not open. Read it in the mailbox.'],
  old: ['Old', 'It is more than two weeks old.'], over: ['The role moved on', 'It does not fit how the role stands now.'], moved: ['New time?', 'An interview may be off or get another time, and no new day is sure.'],
};
const list = { rows: byId('employer-emails-list'), more: byId('employer-emails-more'), open: byId('employer-emails-open'), space: byId('employer-emails-space'), boxes: byId('employer-emails-box'), find: byId('employer-emails-find'),
  only: byId('employer-emails-only'), refresh: byId('refresh-employer-emails'), feedback: byId('employer-emails-feedback'), askedAt: 0 };

// What followed from the answer, in one sentence.
function followed(mail) {
  if (mail.noted) return 'Only written down: the role had a newer answer.';
  if (mail.answer === 'no') return 'The role is closed. The customer reads it kindly on their page.';
  if (mail.answer === 'interview') return mail.update?.interview ? interviewWords(mail.update.interview) + '.' : 'The role stands at Interview. Nobody has written down the day yet.';
  if (mail.answer === 'test') return 'A task is made. ' + (mail.lastDay ? 'Last day: ' + dateLabel(mail.lastDay) + '.' : 'The email names no last day.');
  if (mail.answer === 'offer') return 'The role stands at Offer, and a task is made.';
  if (mail.answer === 'needs') return 'A task is made for today.';
  return mail.answer === 'receipt' ? 'The application arrived. Nothing else changed.' : 'Nothing changed.';
}

// ---------- The whole email ----------
// Its words with the links in them. Only their site is shown, because the address of such a link can be ten lines long. They can be pressed when Gmail proved who sent the email.
function wordsOf(whole) {
  const parts = whole.text.split(/(https?:\/\/[^\s<>"')\]]+)/);
  return parts.map((part, index) => {
    if (index % 2 === 0) return part;
    let site = '';
    try { site = new URL(part).hostname.replace(/^www\./, ''); } catch { return part; }
    return whole.links ? outLink(part, site) : site;
  });
}
// open: it is asked for at once, else with a button. An email that came by forwarding, or whose Gmail is not connected any more, has only its sentences. drop: what goes away once the whole email is there.
function wholeOf(mail, open, drop) {
  const place = el('div', { class: 'em-whole' });
  if (!mail.whole) { if (open) place.append(el('p', { class: 'crm-meta', text: 'Only these sentences are kept here. The rest is in the mailbox of the customer.' })); return place; }
  const said = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const button = act('Read the whole email', () => read(true));
  async function read(pressed) {
    say(said, '');
    button.disabled = true;
    place.setAttribute('aria-busy', 'true');
    try {
      const { whole } = await api(PATH + '/' + mail.id + '/whole');
      const text = el('div', { class: 'em-text', tabindex: '0', role: 'group', 'aria-label': 'The whole email' }, whole.text ? wordsOf(whole) : 'This email has no words, only pictures or files.');
      place.replaceChildren(...[text, whole.files.length ? el('p', { class: 'crm-meta', text: 'Files in it, to open in the mailbox: ' + whole.files.join(', ') }) : null, whole.cut ? el('p', { class: 'crm-meta', text: 'It is longer than this. The rest is in the mailbox.' }) : null,
        whole.links ? null : el('p', { class: 'crm-meta', text: 'Its links cannot be pressed here, because nobody proved who sent it.' })].filter(Boolean));
      drop?.remove();
      if (pressed) text.focus({ preventScroll: true });
    } catch (error) {
      button.disabled = false;
      place.replaceChildren(button, said);
      say(said, error.message, true);
    }
    place.removeAttribute('aria-busy');
  }
  if (open) { place.append(el('p', { class: 'crm-meta', text: 'Loading the whole email…' })); read(false); } else place.append(button, said);
  return place;
}

// One email. It stands beside the list and in the box that My work opens, and draws itself again with the server's answer. whole: the whole email is asked for at once.
function card(mail, tag, changed, { whole = false, place: kept = null } = {}) {
  const box = el(tag, { class: 'crm-msg em-card', 'data-id': mail.id, tabindex: '-1' });
  const said = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const waits = mail.state === 'ask';
  let busy = false;
  async function send(data, pressed) {
    if (busy) return;
    busy = true;
    say(said, '');
    box.setAttribute('aria-busy', 'true');
    let next = null;
    try { next = (await api(PATH + '/' + mail.id, { method: 'POST', data: { act: mail.act, ...data } })).email; }
    catch (error) {
      // Somebody was faster: the email as it stands now, with the reason.
      if (error.status === 409) { try { next = (await api(PATH + '/' + mail.id)).email; if (next.act === mail.act) next = null; } catch { next = null; } }
      if (!next) say(said, error.message, true);
    }
    busy = false;
    box.removeAttribute('aria-busy');
    if (!next) return refocus(pressed, said, true);
    show(next, mail.candidateId);
  }
  const show = (next, about) => {
    // The whole email that stands here already is not asked for again.
    const fresh = card(next, tag, changed, { whole, place: box.querySelector('.em-text') && box.querySelector('.em-whole') });
    const here = box.contains(document.activeElement) || document.activeElement === document.body;
    box.replaceWith(fresh);
    if (here) fresh.focus({ preventScroll: true });
    changed(next, about);
  };
  const choose = mail.jobs.length > 1 && mail.state !== 'done' ? el('label', { class: 'em-which' }, 'Which application', el('select', { name: 'application', required: true }, el('option', { value: '', text: 'Choose one' }),
    mail.jobs.map((job) => el('option', { value: job.id, text: job.role + ', ' + job.company + (job.sentOn ? ', sent ' + dateLabel(job.sentOn) : '') })))) : null;
  if (choose && mail.applicationId) choose.querySelector('select').value = mail.applicationId; // it was answered for this one before
  const answer = (name) => (event) => {
    const which = choose?.querySelector('select');
    if (which && name !== 'nothing' && !which.value) { say(said, 'Choose which application it is about.', true); which.focus(); return; }
    send({ answer: name, ...(which?.value ? { application: which.value } : {}), ...(name === 'interview' && mail.interview ? { interview: mail.interview } : {}), ...(mail.lastDay && ['test', 'needs'].includes(name) ? { lastDay: mail.lastDay } : {}) }, event.currentTarget);
  };
  const answers = () => el('div', { class: 'em-answers', role: 'group', 'aria-label': 'What does this email say?' }, el('p', { class: 'em-ask', 'aria-hidden': 'true', text: 'What does this email say?' }),
    el('div', { class: 'portal-actions' }, Object.entries(ANSWERS).map(([name, [text]]) => act(text, answer(name)))));
  const [why, reason] = WHY[mail.why] || WHY.unclear, like = READS_LIKE[mail.label];
  const parts = [el('div', { class: 'crm-msg-head' }, el('h3', { text: [mail.company, mail.role].filter(Boolean).join(', ') || 'An employer' }),
    el('span', { class: 'crm-chips' }, waits ? chip(why, 'warn') : mail.state === 'undone' ? chip('Taken back', 'muted') : chip(ANSWERS[mail.answer][1], ANSWERS[mail.answer][2]))),
  el('p', { class: 'crm-meta' }, [mail.customer, 'from ' + (mail.sender || 'an unknown address')].join(' · ') + ' · ', time(mail.receivedAt)),
  mail.subject ? el('p', { class: 'em-subject', text: mail.subject }) : null];
  const sentences = mail.said && !kept ? el('blockquote', { class: 'em-said', text: mail.said }) : null;
  parts.push(sentences, kept || wholeOf(mail, whole, sentences));
  const open = act('Open customer', () => { closeSheet(); openCustomer({ id: mail.candidateId, tab: 'jobs', ...(mail.roleId ? { job: mail.roleId } : {}) }); });
  // Gmail itself, for whoever is signed in to this mailbox.
  const gmail = mail.gmail ? el('a', { class: 'button secondary compact', href: mail.gmail, target: '_blank', rel: 'noopener noreferrer', text: 'Open in Gmail ↗', title: 'Opens only where this Gmail is signed in' }) : null;
  if (waits) {
    parts.push(el('p', { class: 'crm-meta', text: reason + (like ? ' It reads like ' + like + '.' : '') }), mail.interview?.day ? el('p', { class: 'crm-meta', text: 'The day in it: ' + interviewWords(mail.interview) + '.' }) : null,
      choose, el('div', { class: 'em-foot' }, answers(), open, gmail), said);
  } else if (mail.state === 'undone') {
    const again = act('Say what it says', () => { if (choose) again.parentElement.before(choose); again.replaceWith(answers()); box.querySelector('.em-answers button').focus(); });
    parts.push(el('p', { class: 'crm-meta', text: workName(mail.decidedBy) + ' took it back. It changes nothing by itself any more.' }), el('div', { class: 'em-foot' }, again, open, gmail), said);
  } else {
    parts.push(el('p', { class: 'crm-meta' }, followed(mail) + ' ' + (mail.byItself ? 'By itself, ' : 'By ' + workName(mail.decidedBy) + ', '), time(mail.decidedAt)));
    const place = el('div', { class: 'em-day' });
    const day = mail.answer === 'interview' && mail.update ? act(mail.update.interview ? 'Change the day' : 'Write down the day', () => {
      const close = () => { place.replaceChildren(); day.hidden = false; day.focus(); };
      place.replaceChildren(correctInterviewForm({ id: mail.update.id, subject: mail.subject, interview: mail.update.interview }, { onCancel: close, saved: async () => show((await api(PATH + '/' + mail.id)).email, mail.candidateId) }));
      day.hidden = true;
      place.querySelector('input, select').focus();
    }) : null;
    const back = act('This was wrong', (event) => {
      const button = event.currentTarget;
      if (window.confirm('Take this answer back? The role goes back to where it was, and so does the customer’s page.' + (mail.told ? ' The customer already got our email about it, so write to them as well.' : ''))) send({ undo: true }, button);
    });
    parts.push(place, el('div', { class: 'portal-actions' }, day, back, open, gmail), said);
  }
  box.append(...parts.filter(Boolean));
  return box;
}

// ---------- The job inbox ----------
// box: the kind that somebody chose. Until then the server says what is shown: the ones that need an answer, or all of them when none does. customer: only of this one (a link from the customer's window).
const inbox = { box: '', shown: 'ask', find: '', customer: '', emails: new Map(), next: null, open: null, ticket: 0, readAt: 0 };
const EMPTY = { ask: 'No email waits for an answer.', all: 'No emails yet. They come as soon as a customer has connected their Gmail and an employer writes.', interview: 'No interviews yet.', offer: 'No offers yet.', test: 'No tests yet.' };
const pressedBox = () => inbox.box || inbox.shown;
const stateOf = (mail) => (mail.state === 'ask' ? chip('Needs an answer', 'warn') : mail.state === 'undone' ? chip('Taken back', 'muted') : chip(ANSWERS[mail.answer][1], ANSWERS[mail.answer][2]));

function paint() {
  const held = list.rows.contains(document.activeElement) ? document.activeElement.dataset.email : null, emails = [...inbox.emails.values()];
  list.rows.replaceChildren(...(emails.length ? emails.map((mail) => chatRow({ name: 'data-email', key: mail.id, current: inbox.open === mail.id, onOpen: () => openHere(mail.id), title: mail.company || mail.sender || 'An employer',
    about: [mail.customer, mail.role].filter(Boolean).join(', '), at: mail.receivedAt, words: mail.subject || mail.said, state: stateOf(mail) }))
    : [el('li', { class: 'empty', text: inbox.find ? 'Nothing found. Try fewer words, or All.' : EMPTY[pressedBox()] })]));
  if (held) [...list.rows.querySelectorAll('button')].find((item) => item.dataset.email === held)?.focus({ preventScroll: true });
  for (const item of list.boxes.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item.dataset.box === pressedBox()));
  list.more.hidden = !inbox.next;
}
function countIs(number) {
  panelCount('employer-emails', number);
  const badge = list.boxes.querySelector('.crm-col-count');
  badge.hidden = !number;
  badge.textContent = String(number);
}
// An answered email stays in the list until it is read again, so nothing jumps under the pointer.
const tell = (mail, about) => { customerChanged(about); if (inbox.emails.has(mail.id)) { inbox.emails.set(mail.id, mail); paint(); } list.askedAt = 0; count(); };
async function count() {
  try { countIs((await api(PATH + '?box=ask')).count); } catch { /* the number follows with the next reading */ }
}

function closeHere(back = true) {
  const was = inbox.open;
  inbox.open = null;
  list.space.classList.remove('has-conversation');
  list.open.replaceChildren(el('p', { class: 'crm-counts', text: 'Choose an email to read it.' }));
  paint();
  if (back) ([...list.rows.querySelectorAll('button')].find((item) => item.dataset.email === was) || list.find).focus();
}
function openHere(id) {
  const mail = inbox.emails.get(id);
  if (!mail) return;
  inbox.open = id;
  list.space.classList.add('has-conversation');
  list.open.replaceChildren(el('button', { type: 'button', class: 'button secondary compact crm-back', text: 'Back to the emails', onclick: () => closeHere() }), card(mail, 'div', tell, { whole: true }));
  paint();
  // On a phone it takes the place of the list, which can be far down the page.
  if (list.open.getBoundingClientRect().top < 0) byId('employer-emails').scrollIntoView({ block: 'start' });
  const title = list.open.querySelector('h3');
  title.tabIndex = -1;
  goOn(title, list.rows);
}

async function load({ news = null, more = false } = {}) {
  const mine = ++inbox.ticket;
  list.askedAt = Date.now();
  const resume = pause(list.refresh, list.more);
  try {
    const data = await api(PATH + '?' + new URLSearchParams({ box: inbox.box || 'first', ...(inbox.find ? { find: inbox.find } : {}), ...(inbox.customer ? { customer: inbox.customer } : {}), ...(more && inbox.next ? { before: inbox.next } : {}) }));
    if (mine !== inbox.ticket) return;
    if (news && !news()) return;
    say(list.feedback, '');
    inbox.shown = data.box;
    if (!more) inbox.emails.clear();
    for (const mail of data.emails) inbox.emails.set(mail.id, mail);
    inbox.next = data.next;
    list.only.hidden = !inbox.customer;
    list.only.replaceChildren(...(inbox.customer ? ['Only the emails of ' + (data.customer || 'this customer') + '. ', act('Show everybody', () => { inbox.customer = ''; history.replaceState(history.state, '', '#employer-emails'); closeHere(false); load(); list.find.focus(); }),
      ...(data.gmail ? [' ', el('a', { class: 'button secondary compact', href: data.gmail, target: '_blank', rel: 'noopener noreferrer', text: 'Open Gmail ↗', title: 'Opens only where this Gmail is signed in' })] : [])] : []));
    paint();
    countIs(data.count);
  } catch (error) {
    if (mine !== inbox.ticket || news) return;
    list.askedAt = 0;
    say(list.feedback, error.message, true);
  } finally { resume(); }
}
// Refresh, and opening the list after some minutes: the mailboxes that wait longest are read now, and then the list. pressed: with the button.
const READ_AGAIN = 4 * 60000;
async function readNow(pressed) {
  if (!pressed && Date.now() - inbox.readAt < READ_AGAIN) return;
  inbox.readAt = Date.now();
  if (pressed) say(list.feedback, 'Reading the mailboxes…');
  const resume = pressed ? pause(list.refresh) : () => {};
  let read = 0;
  try { read = (await api(PATH + '/read', { method: 'POST', data: {} })).read; } catch { /* the list says it when the server does not answer */ }
  resume();
  if (pressed || read) await load(pressed ? {} : { news: () => !inbox.open });
}
function choose(box) {
  inbox.box = box;
  closeHere(false);
  load();
}
let typing = 0;
function search() {
  clearTimeout(typing);
  typing = setTimeout(() => {
    const words = list.find.value.trim();
    if (words === inbox.find) return;
    inbox.find = words;
    // Words are looked for in all emails, unless somebody chose a kind.
    inbox.box ||= 'all';
    closeHere(false);
    load();
  }, 300);
}

// ---------- One email, from My work, a task or a link ----------
async function openEmail(id, opener = document.activeElement) {
  let body = null;
  try { body = card((await api(PATH + '/' + id)).email, 'div', tell); } catch (error) { body = el('p', { class: 'portal-feedback', 'data-error': '', text: error.message }); }
  openSheet({ kicker: 'Employer email', title: 'What does this email say?', body, opener });
}
function follow() {
  // From the customer's window: only this customer, and from one of their jobs only the employer.
  const only = location.hash.startsWith('#employer-emails?') ? new URLSearchParams(location.hash.split('?')[1]) : null;
  if (only?.get('customer')) {
    inbox.customer = only.get('customer').slice(0, 200);
    inbox.box = 'all';
    inbox.find = list.find.value = (only.get('find') || '').slice(0, 100);
    closeHere(false);
    load();
    return;
  }
  const id = /^#messages\?email=([0-9a-f]{32})$/.exec(location.hash)?.[1];
  if (!id) return;
  document.querySelector('#message-switch [data-panel="employer-emails"]')?.click();
  openEmail(id);
}

whenStaffReady((session) => {
  if (!list.rows || !session.can.has('ops')) return;
  closeHere(false);
  list.refresh.addEventListener('click', () => readNow(true));
  list.more.addEventListener('click', () => load({ more: true }));
  list.find.addEventListener('input', search);
  for (const item of list.boxes.querySelectorAll('button')) item.addEventListener('click', () => choose(item.dataset.box));
  list.open.addEventListener('keydown', (event) => { if (event.key === 'Escape' && inbox.open && !/^(TEXTAREA|INPUT|SELECT)$/.test(event.target.tagName)) closeHere(); });
  onNews(list.rows, { key: 'employer-emails', about: ({ area }) => ['queue', 'messages'].includes(area), read: (news) => load({ news }), off: () => { list.askedAt = 0; } });
  for (const part of [byId('message-switch'), list.rows]) onTabOpen(part, () => { if (!isOld(list.askedAt)) return; load(); if (part === list.rows) readNow(false); });
  // Such a task is answered in the box, not on the card of a task (staff-tasks.js, which hears the same event).
  document.addEventListener('gh:open-task', (event) => {
    const id = /^mail-([0-9a-f]{32})$/.exec(event.detail?.id || '')?.[1];
    if (id) { event.stopImmediatePropagation(); openEmail(id); }
  }, true);
  addEventListener('hashchange', follow);
  follow();
});
