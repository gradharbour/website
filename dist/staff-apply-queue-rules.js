// Pure rules for the Apply queue view (no DOM, so server/check-applydesk-autopilot.mjs runs them in Node).
// The server rechecks every move; these only decide what the page offers.

// A role the team may not work on now (its customer is blocked, or the role was stopped) can still be closed by the person who holds it
// or an owner, so it does not stay in the queue for ever. Mirrors mayClearBlocked in server/applydesk-autopilot.mjs.
export const canCloseBlocked = (item, canAct) => Boolean(canAct && item.blocked && item.state !== 'closed');
// The person who holds it may also write down an application that was sent just before the block (mirrors applydeskMove), except on a role
// that is over: nothing can be recorded for it any more. The server says so in these words (APPLYDESK_STOPPED).
const OVER = ['The customer stopped this application.', 'The team declined this role.', 'This job was closed.'];
export const recordsBlocked = (item, holder) => Boolean(holder && item.blocked && !OVER.includes(item.blocked) && ['ready-to-apply', 'needs-person'].includes(item.state));

// Why a role needs a person, in short words: for the queue and for My work.
export const REASONS = { captcha: 'A CAPTCHA', 'sign-in': 'Log-in', account: 'New account', code: 'Log-in code', unreadable: 'Page unreadable' };

// The lowest score, as the run said it beside what the facts reach (thin in applyjet/gradharbour/truth.py): a customer may have a lower one than 85.
export const lowestSaid = (text) => /(\d+) is the lowest/.exec(text)?.[1] || '85';
// Why a role to decide has no CV yet, in a few words, and what a person can do about it. left: what the last run said about it (queueLeft in server/applydesk-autopilot.mjs).
export function cvMissing(item) {
  if (item.state !== 'ready-to-decide' || item.cvId) return null;
  const { kind, text = '' } = item.left || {};
  if (kind === 'asked') return { why: 'a computer of the team writes it', step: 'wait' };
  if (item.factsWait) return { why: 'the facts are not confirmed', step: 'facts' };
  if (item.employerFull) return { why: item.employerFull, step: '' };
  if (kind === 'fact') { const reach = /it can reach (\d+)/.exec(text)?.[1]; return { why: reach ? 'the confirmed facts reach ' + reach + ' of ' + lowestSaid(text) : 'the confirmed facts are too thin for this advert', step: 'facts' }; }
  if (kind === 'cv') return { why: /did not take/.test(text) ? 'it was written, and the website did not take it' : 'no version passed our checks', step: 'again', said: text };
  if (kind === 'form' || kind === 'login' || item.reason === 'unreadable') return { why: 'no program can read the advert', step: 'paste', said: text };
  return { why: '', step: '' };
}
// The advert that a person pasted is whole: with fewer words the server refuses it (ADVERT_LEAST in server/role-timeline.mjs).
export const ADVERT_LEAST = 60;
export const wordsOf = (text) => String(text || '').split(/\s+/).filter(Boolean).length;

// Work that is waiting for a person and nobody holds yet.
export const needsHands = (item) => !item.blocked && !item.takenBy
  && (item.state === 'needs-person' || item.state === 'ready-to-apply' || item.state === 'ready-to-decide');

// The state the queue opens on: the first one, in this order, with a role this person can work on now, because they hold it or nobody does.
// Without one, the first that has any role. states: what this person has at all. items: the first rows of each state, counts: how many there are.
export function firstState(items, counts, me, states) {
  const order = ['needs-person', 'ready-to-apply', 'ready-to-decide'].filter((state) => states.includes(state));
  const work = (item) => needsHands(item) || (item.takenBy === me && needsHands({ ...item, takenBy: null }));
  return order.find((state) => items.some((item) => item.state === state && work(item))) || order.find((state) => counts[state]) || order[0];
}

// A posting is checked before anything is sent; once applied it is often gone, so nobody is asked. Mirrors applydeskTake. When Scrape
// Studio saw the advert closed after the last look (advertClosedAt), the question comes again.
export const asksPosting = (item) => (!item.postingOpen || Boolean(item.advertClosedAt)) && !['applied', 'reply', 'closed'].includes(item.state);

// The log-in code can be read from the customer's job mailbox while the role needs a code or a new account.
// The server checks again who is asking. Mirrors applydeskWantsCode.
export const readsCode = (item, canAct) => Boolean(canAct && !item.blocked && ['needs-person', 'waiting-customer'].includes(item.state) && ['code', 'account'].includes(item.reason));

// A question for the customer: never a log-in code (Deepak, 23 Dec 2026), and never a CAPTCHA, which nobody can solve for us.
export const asksCustomer = (item) => item.state === 'needs-person' && !['code', 'captcha'].includes(item.reason);

// What the team reads after adding a role by hand: where it waits, and what the queue already knows about it, such as a role that looks
// like one applied for before. queue: { state, note }, the answer of POST /api/staff/matches.
export const addedText = (queue) => ['Job match added.', queue?.state === 'closed' ? null : 'It waits in the Apply queue, under Ready to decide.', queue?.note].filter(Boolean).join(' ');

// The apply pack holds the customer's answers as they are saved ("stamp-1g", "no"). The person who fills in a form with them reads the
// words of the customer's own form (dashboard.html; check-applydesk-autopilot.mjs compares the two). key: the item of the details checklist.
const YES_NO = { yes: 'Yes', no: 'No' };
const ANSWER_WORDS = {
  'visa-type': { citizen: 'Citizen or permanent resident where I want to work', 'eu-eea-uk': 'EU, EEA or UK citizen', 'stamp-4': 'Stamp 4', 'stamp-1g': 'Stamp 1G', 'stamp-2': 'Stamp 2',
    'critical-skills': 'Critical Skills Employment Permit', 'general-employment': 'General Employment Permit', other: 'Other', none: 'No permission yet' },
  'notice-period': { immediate: 'Immediate', '1-week': '1 week', '2-weeks': '2 weeks', '1-month': '1 month', '2-months': '2 months', '3-months': '3 months' },
  'education-level': { secondary: 'Secondary school', certificate: 'Certificate or diploma', bachelor: "Bachelor's degree", master: "Master's degree", phd: 'PhD', other: 'Other' },
  sponsorship: { needs: 'Needs sponsorship', no: 'Does not need sponsorship' }, relocate: YES_NO, 'driving-licence': YES_NO,
};
export const answerText = ({ key, value }) => ANSWER_WORDS[key]?.[value] ?? value;

// Roles that can go together in one Decline: they wait for a decision, nobody else holds them, and a blocked one is this person's to clear away
// (the server asks the same again for every role, applydeskDeclineMany).
export function canTick(item, { email, owner }) {
  const mine = item.takenBy === email;
  return item.state === 'ready-to-decide' && (!item.takenBy || mine) && (!item.blocked || canCloseBlocked(item, mine || owner));
}
// "Approve and take" in one step: its CV is there, its posting was seen open in the last 24 hours, and nobody else has it. Not for a form that a computer of the team
// fills in by itself (fills): whoever took it would keep it from that computer.
export const takesAtOnce = (item, email) => Boolean(item.state === 'ready-to-decide' && !item.blocked && item.cvId && !item.fills && item.postingOpen && !item.advertClosedAt && (!item.takenBy || item.takenBy === email));

// What happens with the form of a role that begins by itself: after Approve, and in Ready to apply.
export const FILLS = { on: ['Approved. A computer of the team fills in the form now. Then you read it and press Submit.', 'A computer of the team fills in this form by itself.'],
  off: ['Approved. The form is filled in as soon as a computer of the team is on.', 'No computer of the team is on. The form is filled in as soon as one is.'] };

// What a person who is using a role reads when somebody else changed it meanwhile; '' when nothing they would care about changed. now: the role
// as it is, or null when it left the queue.
export function newsOf(old, now, email, labels) {
  if (!now) return 'This role left the queue.';
  if (now.state !== old.state) return 'This role is now in ' + labels[now.state] + '.' + (now.takenBy && now.takenBy !== email ? ' ' + now.takenBy + ' has it.' : '');
  if (now.takenBy !== old.takenBy) return now.takenBy === email ? 'You took this role on another screen.' : now.takenBy ? now.takenBy + ' took this role.' : 'This role was released. Nobody has it now.';
  if (now.blocked !== old.blocked) return now.blocked || 'This role can be worked on again.';
  return now.cvId !== old.cvId ? 'This role has another CV now.' : '';
}

// The apply pack is kept only for a role this person holds and can apply to now.
export const wantsPack = (item, email) => item.takenBy === email && !item.blocked && ['ready-to-apply', 'needs-person'].includes(item.state);

// Cloud apply controls (#63). Session states mirror server/applydesk-cloud.mjs: opening, running, paused, review, manual, submitting are live;
// done, closed and failed are over. Only the holder of the take or an owner may act; the server rechecks every call and is the real gate.
const CLOUD_LIVE = ['opening', 'running', 'paused', 'review', 'manual', 'submitting'];
export const cloudLive = (session) => Boolean(session && CLOUD_LIVE.includes(session.state));

// The cloud buttons a row offers, in order: 'start', 'continue', 'approve', 'close'. Continue only on paused: a by-hand session has no
// software step to go on with, and the server refuses it. Approve only on review, never for a by-hand job-board session, and nothing
// while the submit is running.
export function cloudControls({ item, session, holder, owner }) {
  if (!(holder || owner) || item.blocked) return [];
  if (!cloudLive(session)) return item.state === 'ready-to-apply' ? ['start'] : [];
  const state = session.state;
  if (state === 'submitting') return [];
  const buttons = [];
  if (state === 'paused') buttons.push('continue');
  if (state === 'review' && session.route !== 'job-board') buttons.push('approve');
  buttons.push('close');
  return buttons;
}

// The live view link is offered while the person can use the session; the server only returns a link in these states.
export const showLiveView = (session, canAct) => Boolean(canAct && session && ['running', 'paused', 'review', 'manual'].includes(session.state));

// How far a form is in the ApplyJet window on a computer (server/window-link.mjs).
export const FORM_STATE = { queue: ['Waits its turn', 'muted'], work: ['Being filled in', 'info'], ask: ['Has a question', 'warn'], you: ['Needs a person', 'warn'], ready: ['Ready to submit', 'good'], paused: ['Stopped', 'muted'], stop: ['Look at it', 'bad'], sent: ['Sent', 'good'] };
