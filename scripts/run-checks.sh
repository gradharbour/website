#!/bin/sh
# Runs the same steps as .github/workflows/checks.yml; prints PASS/FAIL per check. JOBS of them (6) run at the same time.
cd "$1" || exit 2
JOBS=${JOBS:-6}
fail=0
ls dist/*.js server/*.mjs scripts/*.mjs | xargs -P "$JOBS" -n 1 node --check || { echo "SYNTAX FAIL"; fail=1; }
# Browser modules: node --check can miss a syntax error in a .js file with import lines, so parse them as modules too.
for s in $(grep -lE '^(import|export) ' dist/*.js); do node --input-type=module --check < "$s" >/dev/null 2>&1 || { echo "SYNTAX FAIL $s"; fail=1; }; done
node server/build.mjs >/dev/null 2>&1 || { echo "BUILD FAIL"; node server/build.mjs 2>&1 | tail -5; exit 1; }
node --check dist/server/index.js || fail=1
# Every in-memory database gets Cloudflare D1's own limits, as in CI.
export NODE_OPTIONS="--import ./scripts/d1-limits.mjs"
logs=$(mktemp -d)
# The checks that open a browser take longest, so they start first.
grep -o 'node server/check-[a-z0-9-]*\.mjs' .github/workflows/checks.yml | awk '{print $2}' > "$logs/list"
run='
  log="$1/$(basename "$2" .mjs).log"
  if node "$2" > "$log" 2>&1; then echo "PASS $2"; else printf "FAIL %s\n%s\n" "$2" "$(tail -8 "$log")"; fi'
# check-static-assets builds the worker in another shape and back, so it runs alone, after the others.
{ { grep -E 'browser|-look|forms' "$logs/list"; grep -vE 'browser|-look|forms|static-assets' "$logs/list"; } | xargs -P "$JOBS" -I{} sh -c "$run" sh "$logs" {}
  grep static-assets "$logs/list" | xargs -I{} sh -c "$run" sh "$logs" {}; } | tee "$logs/result"
grep -q '^FAIL' "$logs/result" && fail=1
rm -rf "$logs"
exit $fail
