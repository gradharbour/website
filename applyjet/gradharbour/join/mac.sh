#!/bin/bash
# Adds this computer to GradHarbour's team. The line that started this is good once.
main() {
  set -eu
  url='{{URL}}'; ticket='{{TICKET}}'
  dir="${GRADHARBOUR_HOME:-$HOME/Library/Application Support/GradHarbour}"
  export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
  at=python
  # Which step is finished, or what stops it, for the window in Operations. Nothing here waits for it or ends because of it.
  tell() { curl -fsS -m 10 -X POST -H 'Content-Type: application/json' -d "$1" "$url/api/agent/join/$ticket/step" >/dev/null 2>&1 || true; }
  finished() { tell "{\"step\":\"$at\"}"; at="$1"; }
  stop() { tell "{\"step\":\"$at\",\"stuck\":\"$1\"}"; trap - EXIT; echo "This computer was not added: $1" >&2; exit 1; }
  trap '[ $? -eq 0 ] || tell "{\"step\":\"$at\",\"stuck\":\"The program ended here. The window on that Mac says why.\"}"' EXIT
  find_python() {
    for p in python3.13 python3.12 python3.11 python3.10 python3; do
      if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then command -v "$p"; return; fi
    done
  }
  missing() { echo "$1 is missing. Installing it now."; }
  echo "This adds your computer to GradHarbour. While it is on, it finds roles and writes CVs by itself."
  echo "It needs Python, LibreOffice and Claude. What is missing is installed now."
  python="$(find_python)"
  if [ -z "$python" ]; then
    command -v brew >/dev/null 2>&1 || stop "Python 3.10 or newer is missing. Install it from python.org, then paste a new line."
    missing Python; brew install python@3.12 >/dev/null; python="$(find_python)"
    [ -n "$python" ] || stop "Python was installed, but this window does not see it yet. Open a new one and paste a new line."
  fi
  finished office
  if [ ! -x /Applications/LibreOffice.app/Contents/MacOS/soffice ] && ! command -v soffice >/dev/null 2>&1; then
    command -v brew >/dev/null 2>&1 || stop "LibreOffice is missing. Install it from libreoffice.org, then paste a new line."
    missing LibreOffice; brew install --cask libreoffice >/dev/null
  fi
  finished claude
  command -v claude >/dev/null 2>&1 || { missing Claude; curl -fsSL https://claude.ai/install.sh | bash >/dev/null; }
  command -v claude >/dev/null 2>&1 || stop "Claude was not installed. Install it from claude.ai, then paste a new line."
  finished program
  mkdir -p "$dir"; chmod 700 "$dir"
  curl -fsSL "$url/api/agent/join/$ticket/app" -o "$dir/app.zip" || stop "The program could not be loaded."
  rm -rf "$dir/first"; mkdir "$dir/first"; unzip -q "$dir/app.zip" -d "$dir/first"
  trap - EXIT # from here the program says it itself
  GRADHARBOUR_TICKET="$ticket" "$python" -X utf8 "$dir/first/gradharbour/pc.py" setup --url "$url" --zip "$dir/app.zip" </dev/tty
}
main
