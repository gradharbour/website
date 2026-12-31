#!/bin/sh
# Every check of the website, on this computer and on GitHub (.github/workflows/checks.yml starts this file too). Prints PASS or FAIL
# with the seconds for each check, and the names of the failed ones at the end.
#   sh scripts/run-checks.sh .      JOBS: how many run at the same time (6). TAIL: how many lines of a failed check are shown (20).
#   PART=2/3 sh scripts/run-checks.sh .   the second of three parts, for computers that share the work. Every check is in exactly one part.
# A check is a file named server/check-*.mjs. A new one runs by itself; a helper that is no check of its own has another name.
cd "$1" || exit 2
JOBS=${JOBS:-6}
share=${PART:-1/1}
unset PART # some checks have parts of their own, by the same name
# These wait for pages for a minute and more each, the longest first. The parts get them in turn, there and back, so each part takes about as long.
LONG='window-real apply-window applydesk-browser window-live window-login window-vault'
long="/check-($(echo $LONG | tr ' ' '|'))\\.mjs"
export TAIL="${TAIL:-20}"
fail=0
ls dist/*.js server/*.mjs scripts/*.mjs | xargs -P "$JOBS" -n 1 node --check || { echo "SYNTAX FAIL"; fail=1; }
# Browser modules: node --check can miss a syntax error in a .js file with import lines, so parse them as modules too.
for s in $(grep -lE '^(import|export) ' dist/*.js); do node --input-type=module --check < "$s" || { echo "SYNTAX FAIL $s"; fail=1; }; done
node server/build.mjs >/dev/null 2>&1 || { echo "BUILD FAIL"; node server/build.mjs 2>&1 | tail -5; exit 1; }
node --check dist/server/index.js || fail=1
# Every in-memory database gets Cloudflare D1's own limits, so a query D1 would refuse fails here.
export NODE_OPTIONS="--import ./scripts/d1-limits.mjs"
logs=$(mktemp -d)
ls server/check-*.mjs > "$logs/all"
{ for name in $LONG; do grep "/check-$name\.mjs" "$logs/all"; done; grep -vE "$long" "$logs/all"; } |
  awk -v part="${share%/*}" -v parts="${share#*/}" '{ at = (NR - 1) % parts; if (int((NR - 1) / parts) % 2) at = parts - 1 - at; if (at + 1 == part) print }' > "$logs/list"
[ -s "$logs/list" ] || { echo "There is no part $share"; exit 2; }
run='
  log="$1/$(basename "$2" .mjs).log"; start=$(date +%s)
  if node "$2" > "$log" 2>&1; then echo "PASS $2 ($(($(date +%s) - start)) s)"; else printf "FAIL %s\n%s\n" "$2" "$(tail -n "$TAIL" "$log")"; fi'
some() { xargs -P "$1" -I{} sh -c "$run" sh "$logs" {}; }
{
  # The long ones run one after the other beside the others, also when those run one at a time.
  grep -E "$long" "$logs/list" | some 1 &
  # Of the others, those that open a browser take longest, so they start first.
  { grep -E -- '-look|-forms|-questions|-my-work' "$logs/list"; grep -vE -- '-look|-forms|-questions|-my-work|static-assets' "$logs/list" | grep -vE "$long"; } | some $((JOBS > 1 ? JOBS - 1 : 1))
  wait
  # This one builds the worker in another shape and back, so it runs alone, after the others.
  grep static-assets "$logs/list" | some 1
} | tee "$logs/result"
# A check without a result (its process was stopped) is a failed check too.
failed=$(while read -r name; do grep -q "^PASS $name " "$logs/result" || echo "$name"; done < "$logs/list")
if [ -n "$failed" ]; then echo; echo "FAILED:"; echo "$failed"; fail=1; elif [ $fail = 0 ]; then echo "All $(($(wc -l < "$logs/list"))) checks of part $share passed."; else echo "FAILED: the syntax of a script, named above"; fi
rm -rf "$logs"
exit $fail
