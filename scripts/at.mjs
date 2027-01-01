// The clock of a check, moved to AT=2027-01-02T04:06:00Z and running on from there: NODE_OPTIONS="--import ./scripts/d1-limits.mjs --import ./scripts/at.mjs" node server/check-….mjs
const Real = Date, shift = Real.parse(process.env.AT) - Real.now();
process.env.AT_SHIFT ??= String(shift);
const by = Number(process.env.AT_SHIFT);
globalThis.Date = class extends Real { constructor(...args) { if (args.length) super(...args); else super(Real.now() + by); } static now() { return Real.now() + by; } };
