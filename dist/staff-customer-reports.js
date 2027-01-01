// The weekly and monthly reports of one customer, for the team (GET /api/staff/candidates/:id/reports, server/customer-reports.mjs):
// this week and this month so far, every report with what became of its email, and "send now" for both. A line opens the report as the
// customer sees it. The customer has the same list in the Reports tab of their dashboard (customer-reports.js).
import { api } from '/portal-shared.js';
import { chip, coming, el, line, note, part, person, plural, shortList, when } from '/staff-customer-kit.js';

const KIND = { weekly: 'Weekly', monthly: 'Monthly' };
const SAID = { sent: 'report emailed.', handed: 'report is on its way through the company Gmail. It goes out within a few minutes.',
  queued: 'report saved. The customer sees it now; the email goes out once an email sender is set up.',
  failed: 'report saved, but the email did not go out. It is tried again by itself.', 'already-sent': 'report was emailed already.' };
const dayOf = (moment) => new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', day: 'numeric', month: 'short' }).format(new Date(moment));

// "2 sent · 1 reply". A number an older report did not count is left out.
const counts = ({ submitted, replies, interviews, offers }) => [submitted ? submitted + ' sent' : 'nothing sent',
  ...[[replies, 'reply'], [interviews, 'interview'], [offers, 'offer']].filter(([number]) => number).map(([number, word]) => plural(number, word))].join(' · ');
const STATE = { emailed: (item) => chip('Emailed ' + dayOf(item.at), 'good'), waiting: () => chip('Email waiting', 'warn'), 'not-sent': () => chip('Not emailed', 'bad') };

export function reportsPart(id) {
  const body = el('div', { class: 'cd-reports', 'aria-live': 'polite' }, note('Loading the reports…'));
  const page = (item, text) => el('a', { class: 'd-link', href: item.href, target: '_blank', rel: 'noopener', text });

  function paint(answer, said = '') {
    const rows = answer.reports.map((item) => line(page(item, item.label), [KIND[item.kind] + ' · ' + counts(item.counts), item.note], STATE[item.state]?.(item)));
    const send = Object.entries(answer.send).map(([kind, next]) => {
      const name = KIND[kind] + ' report, ' + next.label;
      if (next.refused) return next.refused;
      if (next.sentAt) return name + ': emailed ' + when(next.sentAt) + '.';
      return el('button', { type: 'button', class: 'button secondary compact', text: 'Email the ' + kind + ' report now', 'aria-label': 'Email now: ' + name, 'data-tip': next.label,
        onclick: (event) => sendNow(event.currentTarget, kind) });
    });
    const sentences = [...new Set(send.filter((item) => typeof item === 'string'))];
    body.replaceChildren(
      el('ul', { class: 'cd-cv-list' }, line(page(answer.current.week, 'This week so far'), counts(answer.current.week.counts)), line(page(answer.current.month, 'This month so far'), counts(answer.current.month.counts))),
      shortList(rows, 'No report made yet. The first one comes on the Monday after their applications start.', 6),
      ...(answer.mail.ready ? [] : [note('No email sender is set up, so reports wait. The customer sees them in their dashboard all the same.')]),
      el('div', { class: 'cd-ws-actions' }, send.filter((item) => typeof item !== 'string')), ...sentences.map(note),
      ...(said ? [el('p', { class: 'cd-said', role: 'status', tabindex: '-1', text: said })] : []));
    body.querySelector('.cd-said')?.focus();
  }

  async function sendNow(button, kind) {
    button.disabled = true;
    try {
      const answer = await api(person(id, kind + '-email'), { method: 'POST', data: {} });
      paint(answer, KIND[kind] + ' ' + (SAID[answer.state] || 'report saved.'));
    } catch (error) {
      button.disabled = false;
      body.querySelector('.cd-said')?.remove();
      body.append(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, tabindex: '-1', text: 'Not sent: ' + error.message }));
      body.querySelector('.cd-said').focus();
    }
  }

  const load = () => api(person(id, 'reports')).then((answer) => paint(answer), (error) => body.replaceChildren(
    el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The reports did not load: ' + error.message }),
    el('button', { type: 'button', class: 'button secondary compact', text: 'Try again', onclick: load })));
  return part('Weekly and monthly reports', coming(body, load()));
}
