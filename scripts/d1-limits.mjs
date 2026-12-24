// Gives every in-memory database of the checks Cloudflare D1's own limits, so a query D1 would refuse on the live site fails here too
// (https://developers.cloudflare.com/d1/platform/limits/). Loaded before a check: node --import ./scripts/d1-limits.mjs server/check-....mjs
// (scripts/run-checks.sh and .github/workflows/checks.yml do that with NODE_OPTIONS).
import { DatabaseSync } from 'node:sqlite';

export const D1_LIMITS = Object.freeze({ likePatternLength: 50, variableNumber: 100, functionArg: 127, sqlLength: 100000, compoundSelect: 5, exprDepth: 100 });

const limited = new WeakSet();
for (const name of ['exec', 'prepare']) {
  const real = DatabaseSync.prototype[name];
  DatabaseSync.prototype[name] = function withD1Limits(...args) {
    if (!limited.has(this)) {
      limited.add(this);
      Object.assign(this.limits, D1_LIMITS);
    }
    return real.apply(this, args);
  };
}
