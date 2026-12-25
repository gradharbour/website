// "What does this email say?" (server/employer-mail.mjs). A clear email of an employer moves its role by itself. One that is not clear waits here, in Operations >
// Messages > Employer emails, and as one line in My work: the sentences that matter, why a person has to read them, and one press for each answer. The press does
// what the rules would have done. "This was wrong" takes it back, whoever or whatever answered it. For the team only: a customer sees nothing of an email that waits.
import { api, byId, dateLabel, refocus } from '/portal-shared.js';
import { chip, customerChanged, el, openCustomer, say, whenStaffReady } from '/staff-crm-kit.js';
import { act } from '/staff-customer-kit.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { isOld, onNews, onTabOpen, panelCount, pause, redraw, time } from '/staff-desk.js';
import { workName } from '/staff-give.js';
import { correctInterviewForm, interviewWords } from '/staff-interview.js';

const PATH = '/api/staff/employer-emails';
// [the button, the chip once it is answered]
const ANSWERS = { no: ['No', 'No', 'bad'], interview: ['Interview', 'Interview', 'good'], test: ['Test', 'Test', 'info'], offer: ['Offer', 'Offer', 'good'], needs: ['They need something', 'They need something', 'warn'],
  receipt: ['Only a receipt', 'Receipt', 'muted'], nothing: ['Nothing', 'Nothing', 'muted'] };
const READS_LIKE = { rejection: 'a no', interview: 'an interview', assessment: 'a test', offer: 'an offer', action: 'a request for something', acknowledgement: 'a receipt' };
// Why a person reads it: the words of EMPLOYER_MAIL_WHY on the server.
const WHY = {
  unclear: ['Not clear', 'The words can mean more than one thing.'], which: ['Which job?', 'More than one application fits. Choose the one it is about.'],
  address: ['Another address', 'It does not come from the employer’s own address.'], sender: ['Sender not proven', 'Gmail could not prove who sent it.'], spam: ['In spam', 'It was in the spam folder.'],
  program: ['Strange text', 'It has words that are meant for a computer program. Read it in the mailbox.'], long: ['Not read to the end', 'It is too long to read here, or it did not open. Read it in the mailbox.'],
  old: ['Old', 'It is more than two weeks old.'], over: ['The role moved on', 'It does not fit how the role stands now.'], moved: ['New time?', 'An interview may be off or get another time, and no new day is sure.'],
};
const list = { waiting: byId('employer-emails-list'), done: byId('employer-emails-done'), fold: byId('employer-emails-fold'), refresh: byId('refresh-employer-emails'), feedback: byId('employer-emails-feedback'), askedAt: 0 };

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

// One email. It stands in the list and in the box that My work opens, and draws itself again with the server's answer. tag: li in a list.
function card(mail, tag, changed) {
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
    const fresh = card(next, tag, changed);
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
  mail.subject ? el('p', { class: 'em-subject', text: mail.subject }) : null, mail.said ? el('blockquote', { class: 'em-said', text: mail.said }) : null];
  const open = act('Open customer', () => { closeSheet(); openCustomer({ id: mail.candidateId, tab: 'jobs', ...(mail.roleId ? { job: mail.roleId } : {}) }); });
  if (waits) {
    parts.push(el('p', { class: 'crm-meta', text: reason + (like ? ' It reads like ' + like + '.' : '') }), mail.interview?.day ? el('p', { class: 'crm-meta', text: 'The day in it: ' + interviewWords(mail.interview) + '.' }) : null,
      choose, el('div', { class: 'em-foot' }, answers(), open), said);
  } else if (mail.state === 'undone') {
    const again = act('Say what it says', () => { if (choose) again.parentElement.before(choose); again.replaceWith(answers()); box.querySelector('.em-answers button').focus(); });
    parts.push(el('p', { class: 'crm-meta', text: workName(mail.decidedBy) + ' took it back. It changes nothing by itself any more.' }), el('div', { class: 'em-foot' }, again, open), said);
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
    parts.push(place, el('div', { class: 'portal-actions' }, day, back, open), said);
  }
  box.append(...parts.filter(Boolean));
  return box;
}

// ---------- The list ----------
// An answered email stays where it is until the list is read again, so "This was wrong" stands under the pointer and nothing jumps.
const tell = (mail, about) => { customerChanged(about); list.askedAt = 0; count(); };
async function count() {
  try { panelCount('employer-emails', (await api(PATH)).count); } catch { /* the number follows with the next reading */ }
}
async function load({ news = null } = {}) {
  list.askedAt = Date.now();
  const resume = pause(list.refresh);
  try {
    const data = await api(PATH);
    if (news && !news()) return;
    say(list.feedback, '');
    redraw(list.waiting, ...(data.waiting.length ? data.waiting.map((mail) => card(mail, 'li', tell)) : [el('li', { class: 'empty', text: 'No email waits for a person.' })]));
    list.fold.hidden = !data.others.length;
    redraw(list.done, ...data.others.map((mail) => card(mail, 'li', tell)));
    panelCount('employer-emails', data.count);
  } catch (error) {
    if (news) return;
    list.askedAt = 0;
    say(list.feedback, error.message, true);
  } finally { resume(); }
}

// ---------- One email, from My work, a task or a link ----------
async function openEmail(id, opener = document.activeElement) {
  let body = null;
  try { body = card((await api(PATH + '/' + id)).email, 'div', tell); } catch (error) { body = el('p', { class: 'portal-feedback', 'data-error': '', text: error.message }); }
  openSheet({ kicker: 'Employer email', title: 'What does this email say?', body, opener });
}
function follow() {
  const id = /^#messages\?email=([0-9a-f]{32})$/.exec(location.hash)?.[1];
  if (!id) return;
  document.querySelector('#message-switch [data-panel="employer-emails"]')?.click();
  openEmail(id);
}

whenStaffReady((session) => {
  if (!list.waiting || !session.can.has('ops')) return;
  list.refresh.addEventListener('click', () => load());
  onNews(list.waiting, { key: 'employer-emails', about: ({ area }) => ['queue', 'messages'].includes(area), read: (news) => load({ news }), off: () => { list.askedAt = 0; } });
  for (const part of [byId('message-switch'), list.waiting]) onTabOpen(part, () => { if (isOld(list.askedAt)) load(); });
  // Such a task is answered in the box, not on the card of a task (staff-tasks.js, which hears the same event).
  document.addEventListener('gh:open-task', (event) => {
    const id = /^mail-([0-9a-f]{32})$/.exec(event.detail?.id || '')?.[1];
    if (id) { event.stopImmediatePropagation(); openEmail(id); }
  }, true);
  addEventListener('hashchange', follow);
  follow();
});
