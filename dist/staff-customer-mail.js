// The Emails & reports tab of a customer's window (staff-customer-window.js): the weekly and monthly reports, every other email they got from us
// with what became of it, the employers' emails, their messages to support, and the calls.
import { act, chip, el, fold, later, line, plural, shortList, when, words } from '/staff-customer-kit.js';
import { reportsPart } from '/staff-customer-reports.js';

const MAIL = { welcome: 'Welcome', onboarding: 'Reminder to finish the set-up', reconnect: 'Connect the mailbox again', connect: 'Connect the job email', 'sent-email': 'Application sent', 'account-setup': 'Account set up by the team',
  'service-mode': 'Applications started, paused or stopped', access: 'Service given or changed' };
const EMPLOYER_TONE = { interview: 'good', offer: 'good', rejection: 'bad' };

export function mailTab(pane) {
  return [reportsPart(pane.id), later(() => pane.ask('file'), (file) => mail(pane, file), 'the other emails')];
}

function mail(pane, { mail: { items, employerUpdates }, support, calls }) {
  const ours = items.filter((item) => !['weekly', 'monthly'].includes(item.kind));
  const late = ours.filter((item) => !item.sentAt).length;
  const waiting = support.filter((item) => !item.repliedAt).length;
  const next = calls.filter((item) => item.status === 'booked').length;
  return [
    fold('Emails from employers', employerUpdates.length ? plural(employerUpdates.length, 'email') : 'None', () => shortList(employerUpdates.map((item) => line(item.subject || words(item.category), [item.sender, when(item.receivedAt)].filter(Boolean).join(' · '),
      chip(words(item.category), EMPLOYER_TONE[item.category] || 'info'))), 'None written down yet. They come from the job mailbox, or a teammate adds one to the role.', 5), { open: employerUpdates.length > 0 }),
    fold('Messages to support', waiting ? chip(waiting + ' waiting', 'warn') : support.length ? plural(support.length, 'message') : 'None', () => [shortList(support.map((item) => line(item.message, 'Sent ' + when(item.sentAt) + (item.replies ? ' · ' + plural(item.replies, 'reply') : ''),
      chip(item.repliedAt ? 'Answered' : 'Waiting', item.repliedAt ? 'good' : 'warn'))), 'No message.', 4), support.length ? el('div', { class: 'cd-ws-actions' }, act('Answer in Messages', () => { location.hash = '#inbox'; })) : null], { open: waiting > 0 }),
    fold('Calls and sessions', next ? plural(next, 'call') + ' booked' : calls.length ? plural(calls.length, 'call') : 'None', () => shortList(calls.map((item) => line((item.kind === 'session' ? '1-on-1 session' : 'Intro call') + ' · ' + when(item.startsAt), item.minutes + ' minutes · booked ' + when(item.bookedAt),
      chip(words(item.status), item.status === 'done' ? 'good' : item.status === 'booked' ? 'info' : 'muted'))), 'No call booked.', 4)),
    fold('Other emails from us', late ? chip(late + ' not sent', 'warn') : plural(ours.length, 'email'), () => shortList(ours.map((item) => line(MAIL[item.kind] || words(item.kind), item.sentAt ? 'Sent ' + when(item.sentAt) : item.ended ? item.ended
      : 'Waits since ' + when(item.queuedFor) + (item.attempts ? ' · ' + plural(item.attempts, 'try') + ' so far' : ''), chip(...(item.sentAt ? ['Sent', 'good'] : item.ended ? ['Not sent', 'bad'] : ['Waiting', 'warn'])))), 'No other email yet.', 6)),
  ];
}
