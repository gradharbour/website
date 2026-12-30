#!/bin/sh
# Reads the code and finds mistakes without starting anything, in a few seconds: a name that does not exist, a value nobody uses, a
# comparison that is always true. GitHub runs it on every pull request, before the other checks (.github/workflows/checks.yml).
#   sh scripts/check-code.sh .
# The rules stand in .oxlintrc.json. The reader is Oxlint, a free program (github.com/oxc-project/oxc). npx fetches this exact version;
# it is a tool for us and never part of the website. OXLINT names another copy, for a computer without a network.
cd "${1:-.}" || exit 2
OXLINT=${OXLINT:-npx --yes oxlint@1.100.0}
bad=0
$OXLINT || bad=1
# The files of server/ are joined into one, so a file alone does not show whether a name exists or is used. The built Worker does.
node server/build.mjs >/dev/null || { echo "BUILD FAIL"; exit 1; }
$OXLINT -c scripts/code-rules-worker.json --no-ignore dist/server/index.js || bad=1
[ "$bad" = 0 ] && echo "PASS the code has no known mistake"
exit $bad
