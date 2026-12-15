// Pure rules for the Apply queue view (no DOM, so server/check-applydesk-autopilot.mjs runs them in Node).
// The server rechecks every move; these only decide what the page offers.

// States an owner may close even when the customer is blocked. Mirrors QUEUE_MOVES in server/applydesk-autopilot.mjs.
const OWNER_CLOSEABLE = ['ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply'];
export const canCloseBlocked = (item, owner) => Boolean(owner && item.blocked && OWNER_CLOSEABLE.includes(item.state));

// Work that is waiting for a person and nobody holds yet.
export const needsHands = (item) => !item.blocked && !item.takenBy
  && (item.state === 'needs-person' || item.state === 'ready-to-apply' || (item.state === 'ready-to-decide' && item.teamDecides));
