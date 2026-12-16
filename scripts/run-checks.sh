#!/bin/sh
# Runs the same steps as .github/workflows/checks.yml; prints PASS/FAIL per check.
cd "$1" || exit 2
fail=0
for s in dist/*.js server/*.mjs; do node --check "$s" >/dev/null 2>&1 || { echo "SYNTAX FAIL $s"; fail=1; }; done
# Browser modules: node --check can miss a syntax error in a .js file with import lines, so parse them as modules too.
for s in $(grep -lE '^(import|export) ' dist/*.js); do node --input-type=module --check < "$s" >/dev/null 2>&1 || { echo "SYNTAX FAIL $s"; fail=1; }; done
node server/build.mjs >/dev/null 2>&1 || { echo "BUILD FAIL"; node server/build.mjs 2>&1 | tail -5; exit 1; }
node --check dist/server/index.js || fail=1
for c in $(grep -o 'node server/check-[a-z0-9-]*\.mjs' .github/workflows/checks.yml | awk '{print $2}'); do
  out=$(node "$c" 2>&1); rc=$?
  if [ $rc -eq 0 ]; then echo "PASS $c"; else echo "FAIL $c"; echo "$out" | tail -8; fail=1; fi
done
exit $fail
