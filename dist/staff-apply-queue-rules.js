// Pure rules for the Apply queue view (no DOM, so server/check-applydesk-autopilot.mjs runs them in Node).
// The server rechecks every move; these only decide what the page offers.

// A role the team may not work on now (its customer is blocked, or the role was stopped) can still be closed by the person who holds it
// or an owner, so it does not stay in the queue for ever. Mirrors mayClearBlocked in server/applydesk-autopilot.mjs.
export const canCloseBlocked = (item, canAct) => Boolean(canAct && item.blocked && item.state !== 'closed');
// The person who holds it may also write down an application that was sent just before the block. Mirrors applydeskMove.
export const recordsBlocked = (item, holder) => Boolean(holder && item.blocked && ['ready-to-apply', 'needs-person'].includes(item.state));

// Work that is waiting for a person and nobody holds yet.
export const needsHands = (item) => !item.blocked && !item.takenBy
  && (item.state === 'needs-person' || item.state === 'ready-to-apply' || item.state === 'ready-to-decide');

// A posting is checked before anything is sent; once applied it is often gone, so nobody is asked. Mirrors applydeskTake.
export const asksPosting = (item) => !item.postingOpen && !['applied', 'reply', 'closed'].includes(item.state);

// The log-in code can be read from the customer's job mailbox while the role needs a code or a new account.
// The server checks again who is asking. Mirrors applydeskWantsCode.
export const readsCode = (item, canAct) => Boolean(canAct && !item.blocked && ['needs-person', 'waiting-customer'].includes(item.state) && ['code', 'account'].includes(item.reason));

// A question for the customer: never a log-in code (Deepak, 23 Dec 2026), and never a CAPTCHA, which nobody can solve for us.
export const asksCustomer = (item) => item.state === 'needs-person' && !['code', 'captcha'].includes(item.reason);

// What the team reads after adding a role by hand: where it waits, and what the queue already knows about it, such as a role that looks
// like one applied for before. queue: { state, note }, the answer of POST /api/staff/matches.
export const addedText = (queue) => ['Job match added.', queue?.state === 'closed' ? null : 'It waits in the Apply queue, under Ready to decide.', queue?.note].filter(Boolean).join(' ');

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
