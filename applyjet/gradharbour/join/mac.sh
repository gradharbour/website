#!/bin/bash
# Adds this computer to GradHarbour's team. The line that started this is good once.
main() {
  set -eu
  url='{{URL}}'; ticket='{{TICKET}}'
  dir="${GRADHARBOUR_HOME:-$HOME/Library/Application Support/GradHarbour}"
  export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
  stop() { echo "This computer was not added: $1" >&2; exit 1; }
  find_python() {
    for p in python3.13 python3.12 python3.11 python3.10 python3; do
      if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then command -v "$p"; return; fi
    done
  }
  ask() { printf '%s Press Enter to install it, or close this window. ' "$1 is missing."; read -r _ </dev/tty; }
  echo "This adds your computer to GradHarbour. While it is on, it finds roles and writes CVs by itself."
  echo "It needs Python, LibreOffice and Claude. What is missing is installed, and you are asked first."
  python="$(find_python)"
  if [ -z "$python" ]; then
    command -v brew >/dev/null 2>&1 || stop "Python 3.10 or newer is missing. Install it from python.org, then paste a new line."
    ask Python; brew install python@3.12 >/dev/null; python="$(find_python)"
  fi
  if [ ! -x /Applications/LibreOffice.app/Contents/MacOS/soffice ] && ! command -v soffice >/dev/null 2>&1; then
    command -v brew >/dev/null 2>&1 || stop "LibreOffice is missing. Install it from libreoffice.org, then paste a new line."
    ask LibreOffice; brew install --cask libreoffice >/dev/null
  fi
  command -v claude >/dev/null 2>&1 || { ask Claude; curl -fsSL https://claude.ai/install.sh | bash >/dev/null; }
  mkdir -p "$dir"; chmod 700 "$dir"
  curl -fsSL "$url/api/agent/join/$ticket/app" -o "$dir/app.zip" || stop "The program could not be loaded."
  rm -rf "$dir/first"; mkdir "$dir/first"; unzip -q "$dir/app.zip" -d "$dir/first"
  GRADHARBOUR_TICKET="$ticket" "$python" -X utf8 "$dir/first/gradharbour/pc.py" setup --url "$url" --zip "$dir/app.zip" </dev/tty
}
main
