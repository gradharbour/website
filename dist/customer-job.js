// One role, the same everywhere on the dashboard: the words for each step, its line in a list, and the sheet with everything about it. The
// customer sees the job, where it stands, what was sent and what the employer said. How our team works on it stays with the team.
import { api, own, tell, viewing } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { chip, el, go, moment, read, sure, time, toast, zone } from '/customer-kit.js';

// The steps in their order, as the server counts them (PROGRESS_REACH): a later step also counts as the earlier ones.
export const ORDER = ['shortlisted', 'approved', 'submitted', 'reply', 'interview', 'offer'];
// What the customer reads for each step: the word, its colour, and one plain sentence.
export const STAGE = {
  shortlisted: ['Being prepared', 'info', 'Our team is preparing this application.'],
  approved: ['Being prepared', 'info', 'Our team is preparing this application.'],
  submitted: ['Applied', 'info', 'We applied for this role for you.'],
  unconfirmed: ['Not confirmed yet', 'muted', 'We sent your application by email. The employer has not confirmed it yet.'],
  reply: ['Employer replied', 'good', 'The employer replied to this application.'],
  interview: ['Interview', 'warn', 'This application reached the interview stage.'],
  offer: ['Offer', 'good', 'The employer made you an offer.'],
  rejected: ['Unsuccessful', 'bad', 'The employer did not go ahead with this application.'],
  withdrawn: ['Withdrawn', 'muted', 'This application was withdrawn.'],
  stopped: ['Stopped by you', 'muted', 'You stopped this role, so we do not apply for it.'],
  closed: ['Closed', 'muted', 'The employer closed this job before we could apply. Nothing is needed from you.'],
  declined: ['Skipped', 'muted', 'We do not apply for this role.'],
};
// The status to show. A role that the customer stopped is saved as declined, like one the team did not choose.
export const stageOf = (item) => (item.stage === 'declined' && item.stoppedByCustomer ? 'stopped' : item.stage === 'submitted' && item.unconfirmed ? 'unconfirmed' : item.stage);
export const stageChip = (item) => chip(...(STAGE[stageOf(item)] || [item.stage, 'muted']).slice(0, 2));
export const applied = (item) => item.timeline.some((step) => step.stage === 'submitted');
export const lastDate = (item) => item.timeline.reduce((latest, step) => (step.date > latest ? step.date : latest), '');

// The first moment a role reached a step or a later one (an interview counts as an employer reply), or null.
export function firstReach(item, stage) {
  const from = ORDER.indexOf(stage);
  const dates = item.timeline.filter((step) => step.date && ORDER.indexOf(step.stage) >= from).map((step) => Date.parse(step.date)).filter(Number.isFinite);
  return dates.length ? Math.min(...dates) : null;
}

// One dated step in words. What the employer wrote says more than the name of the step: "Interview invitation", "Application received".
export function stepText(item, step) {
  if (step.stage === 'shortlisted') return 'Role found';
  const note = step.note && step.note !== step.stage ? step.note[0].toUpperCase() + step.note.slice(1) : '';
  if (step.stage === 'submitted') return note || (item.appliedBy === 'customer' ? 'Applied by you' : 'Applied');
  return note || STAGE[step.stage === 'declined' && item.stoppedByCustomer ? 'stopped' : step.stage]?.[0] || step.stage;
}

// What the employer wrote and what our team noted about it on the same day is one thing. It is told once, in the employer's words.
const SAID = { interview: 'Interview invitation', offer: 'Offer', rejected: 'Not progressing' };
export function stepsOf(item) {
  const told = item.timeline.map((step) => ({ step, text: stepText(item, step), day: String(step.date).slice(0, 10) }));
  // Only the bare step goes: "Interview rescheduled" is news of its own.
  const bare = (one) => one.text === STAGE[one.step.stage]?.[0];
  return told.filter((one, index) => !told.some((other, at) => other.day === one.day && (other.text === one.text ? at < index : bare(one) && other.text === SAID[one.step.stage])))
    .map(({ step }) => step);
}

const place = (item) => [item.company, item.location].filter(Boolean).join(' · ');

// A role as one line. open: what a click does, by default the sheet with everything about the role.
export function jobRow(item, open = (event) => jobSheet(item, { opener: event.currentTarget })) {
  return el('li', {}, el('button', { type: 'button', class: 'cp-row', 'data-job': item.id, onclick: open },
    el('span', { class: 'cp-mono', 'aria-hidden': 'true', text: (item.company.match(/[\p{L}\p{N}]/u)?.[0] || '·').toUpperCase() }),
    el('span', { class: 'cp-row-main' }, el('strong', { text: item.role }), el('span', { text: place(item) })),
    el('span', { class: 'cp-row-end' }, stageChip(item), time(lastDate(item))), go()));
}

// ---------- The sheet ----------
const https = (url) => /^https:\/\//.test(url || '');
const paper = (label, href, external = false) => el('li', {}, el('a', { class: 'cp-line', href, target: external && '_blank', rel: external && 'noopener noreferrer' },
  el('span', { text: label }), external ? el('span', { class: 'c-sr', text: ' (opens in a new tab)' }) : null, go()));

function interviewPart({ id, interview, prep }) {
  if (!interview) return null;
  const { start, timeZone, format, location, link, cancelled } = interview;
  const ahead = !cancelled && Date.parse(start) > Date.now();
  return el('section', { class: 'cp-box' }, el('h3', { text: cancelled ? 'Interview cancelled' : ahead ? 'Your interview' : 'Interview' }),
    el('p', { class: 'cp-big', text: moment(start, timeZone) }),
    el('p', { text: [zone(timeZone), format, location].filter(Boolean).join(' · ') }),
    ahead ? el('div', { class: 'cp-actions' },
      el('a', { class: 'button secondary compact', href: own('/api/application-service/' + encodeURIComponent(id) + '/interview.ics'), text: 'Add to calendar' }),
      https(link) ? el('a', { class: 'button secondary compact', href: link, target: '_blank', rel: 'noopener noreferrer', text: 'Open the call link' }) : null,
      prep ? null : el('a', { class: 'd-link', href: '#book', text: 'Prepare with us', onclick: closeSheet })) : null);
}

// The employer's newest message: what it is, its subject and who sent it. The message itself is in the customer's mailbox.
function updatePart({ update }) {
  if (!update) return null;
  return el('section', { class: 'cp-box' }, el('h3', { text: 'From the employer' }), el('p', {}, el('strong', { text: update.label })),
    update.subject ? el('p', { text: '“' + update.subject + '”' }) : null,
    el('p', { class: 'cp-small' }, update.sender ? update.sender + ' · ' : null, time(update.receivedAt)));
}

function papersPart(item) {
  const id = encodeURIComponent(item.id);
  const rows = [
    item.prep && paper('Interview preparation', own('/api/application-service/' + id + '/interview-prep')),
    item.cvId && paper(item.appliedBy === 'customer' ? 'The CV you sent' : 'The CV we sent', own('/api/cv/' + encodeURIComponent(item.cvId))),
    item.cover && paper('The cover letter we sent', own('/api/application-service/' + id + '/cover')),
    https(item.proofUrl) && paper('Confirmation', item.proofUrl, true),
    https(item.url) && paper('Job advert', item.url, true),
  ].filter(Boolean);
  return rows.length ? el('ul', { class: 'cp-lines' }, rows) : null;
}

function stopPart(item) {
  if (viewing || !['shortlisted', 'approved'].includes(item.stage)) return null;
  const said = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const ask = el('button', { type: 'button', class: 'button secondary', text: 'Stop this application' });
  const box = sure(ask, { question: 'Stop this application?', text: 'We will not apply for this role.', yes: 'Yes, stop', no: 'Keep it', run: async () => {
    try {
      await api('/api/me/applications/stop', { method: 'POST', data: { matchId: item.id } });
      closeSheet();
      toast('Stopped. We will not apply for this role.');
    } catch (error) { tell(said, error.message, true); }
    await read('progress', { fresh: true }).catch(() => {});
  } });
  return el('section', { class: 'cp-stop' }, ask, box, said);
}

// opener: the control that gets the focus back. back: { label, open }, the list this role was opened from.
export function jobSheet(item, { opener, back } = {}) {
  const sentence = item.stage === 'submitted' && item.appliedBy === 'customer' ? 'You applied for this role yourself.' : STAGE[stageOf(item)]?.[2];
  openSheet({ kicker: place(item), title: item.role, opener, body: [
    back ? el('button', { type: 'button', class: 'cp-back', text: '‹ ' + back.label, onclick: back.open }) : null,
    el('div', { class: 'cp-lead' }, stageChip(item), sentence ? el('p', { text: sentence }) : null),
    interviewPart(item), updatePart(item), papersPart(item),
    el('section', {}, el('h3', { text: 'History' }), el('ol', { class: 'd-timeline' }, stepsOf(item).map((step) => el('li', {}, el('span', { text: stepText(item, step) }), time(step.date))))),
    stopPart(item),
  ] });
}
