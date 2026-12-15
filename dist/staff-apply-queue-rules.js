// Pure rules for the Apply queue view (no DOM, so server/check-applydesk-autopilot.mjs runs them in Node).
// The server rechecks every move; these only decide what the page offers.

// States an owner may close even when the customer is blocked. Mirrors QUEUE_MOVES in server/applydesk-autopilot.mjs.
const OWNER_CLOSEABLE = ['ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply'];
export const canCloseBlocked = (item, owner) => Boolean(owner && item.blocked && OWNER_CLOSEABLE.includes(item.state));

// Work that is waiting for a person and nobody holds yet.
export const needsHands = (item) => !item.blocked && !item.takenBy
  && (item.state === 'needs-person' || item.state === 'ready-to-apply' || (item.state === 'ready-to-decide' && item.teamDecides));

// Cloud apply controls (#63). Session states mirror server/applydesk-cloud.mjs: opening, running, paused, review, manual, submitting are live;
// done, closed and failed are over. Only the holder of the take or an owner may act; the server rechecks every call and is the real gate.
const CLOUD_LIVE = ['opening', 'running', 'paused', 'review', 'manual', 'submitting'];
export const cloudLive = (session) => Boolean(session && CLOUD_LIVE.includes(session.state));

// The cloud buttons a row offers, in order: 'start', 'continue', 'approve', 'close'. Approve only on review, never for a by-hand job-board
// session, and nothing while the submit is running.
export function cloudControls({ item, session, holder, owner }) {
  if (!(holder || owner) || item.blocked) return [];
  if (!cloudLive(session)) return item.state === 'ready-to-apply' ? ['start'] : [];
  const state = session.state;
  if (state === 'submitting') return [];
  const buttons = [];
  if (state === 'paused' || state === 'manual') buttons.push('continue');
  if (state === 'review' && session.route !== 'job-board') buttons.push('approve');
  buttons.push('close');
  return buttons;
}

// The live view link is offered while the person can use the session; the server only returns a link in these states.
export const showLiveView = (session, canAct) => Boolean(canAct && session && ['running', 'paused', 'review', 'manual'].includes(session.state));
