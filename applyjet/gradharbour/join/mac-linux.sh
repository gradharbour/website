#!/bin/bash
# Puts the ApplyJet app on this Mac or Linux computer and adds it to GradHarbour's team. The line that started this is good once.
# It needs no administrator and asks nothing. Everything lies in one folder of yours, and "remove" takes all of it away again:
#   Mac: ~/Library/Application Support/GradHarbour      Linux: ~/.local/share/GradHarbour
#   python/  a Python for ApplyJet alone. One that you have is not touched      app/  the program itself, from the website of GradHarbour
# LibreOffice and Claude come later, in the app, where you see each of them.
main() {
  set -eu
  url='{{URL}}'; ticket='{{TICKET}}'; at=python; why=''
  # One release for all systems, because CPython 3.12 is what our tests run with. A newer one: github.com/astral-sh/python-build-standalone/releases, its name and its lines in SHA256SUMS, here and in windows.ps1.
  release='20261215/cpython-3.12.16+20261215'

  # $1 goes into the file $2. $3: what this calls itself there. A line on which nothing comes for a minute is opened again.
  load() { if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 2 --connect-timeout 30 --speed-limit 1000 --speed-time 60 ${3:+-A "$3"} -o "$2" "$1"; else wget -q -T 60 ${3:+-U "$3"} -O "$2" "$1"; fi; }
  # Which step is finished, or what stops it, for the window in Operations. Nothing here waits for it or ends because of it.
  tell() {
    local to="$url/api/agent/join/$ticket/step" kind='Content-Type: application/json'
    { if command -v curl; then curl -fsS -m 10 -X POST -H "$kind" -d "$1" "$to"; else wget -q -T 10 -O - --header="$kind" --post-data="$1" "$to"; fi; } >/dev/null 2>&1 || true
  }
  stop() { trap - EXIT; tell "{\"step\":\"$at\",\"stuck\":\"$1\"}"; echo "ApplyJet was not installed. $1" >&2; exit 1; }
  trap '[ $? -eq 0 ] || stop "It ended here. The window on that computer says why."' EXIT

  # Does this Python start, and has it what we need?
  works() { [ -x "$1" ] && "$1" -c 'import sys, ensurepip, ssl, venv; sys.exit(sys.version_info < (3, 10))' >/dev/null 2>&1; }
  sum_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1; }
  # A Python of our own: loaded, compared with its sum, unpacked beside its place, and only then put there.
  get_python() {
    local build='' sum='' machine
    machine="$(uname -m)"
    [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ] && machine=arm64 # an Intel program on a Mac with Apple's own chip asks
    case "$(uname -s) $machine" in
      'Darwin arm64') build=aarch64-apple-darwin; sum=608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255 ;;
      'Darwin x86_64') build=x86_64-apple-darwin; sum=c6383b7e07bfda82bde259e716b1a66b57e794601bc883c4a60a14d5685fa995 ;;
      'Linux x86_64') build=x86_64-unknown-linux-gnu; sum=482ab7e324d42b0701f9ae88a8a86e9591b84a9a89d69e91d760796474609aad ;;
      'Linux aarch64') build=aarch64-unknown-linux-gnu; sum=377068f63325422b75679c9c1b3f9a73d5630ea545b289cfe4bc6b969dfd1c20 ;;
      *) why='ApplyJet runs on Windows, Mac and Linux, with a 64-bit processor.'; return 1 ;;
    esac
    echo 'Loading Python for ApplyJet, 22 to 31 MB, from github.com/astral-sh/python-build-standalone.'
    local file="$dir/python.tar.gz" new="$dir/python.new" from="https://github.com/astral-sh/python-build-standalone/releases/download/$release-$build-install_only_stripped.tar.gz"
    rm -rf "$new"; mkdir "$new"
    if ! load "${from//+/%2B}" "$file" setup/1.0; then why='It could not be loaded from github.com. Is there internet?'
    elif [ "$(sum_of "$file")" != "$sum" ]; then why='It did not arrive as its maker published it.'
    elif ! tar -xzf "$file" -C "$new"; then why='It could not be unpacked. Is the disk full?'
    else rm -rf "$dir/python"; mv "$new/python" "$dir/python"; why='This system did not let it start.'
    fi
    rm -rf "$new" "$file"
  }
  # Only when ours can not be loaded: one that is here. The python3 of a Mac without Apple's command line tools opens a window that asks to install them: that one is left alone.
  find_python() {
    local name path
    for name in python3.13 python3.12 python3.11 python3.10 python3; do
      path="$(command -v "$name" || true)"
      if [ "$path" = /usr/bin/python3 ] && [ "$(uname -s)" = Darwin ] && ! xcode-select -p >/dev/null 2>&1; then continue; fi
      if [ -n "$path" ] && works "$path"; then echo "$path"; return; fi
    done
  }

  if [ "$(uname -s)" = Darwin ]; then dir="$HOME/Library/Application Support/GradHarbour"; else dir="$HOME/.local/share/GradHarbour"; fi
  dir="${GRADHARBOUR_HOME:-$dir}"
  [ "$(id -u)" != 0 ] || [ "${SUDO_USER:-root}" = root ] || stop 'Paste the line as yourself, without sudo: ApplyJet belongs to one person.'
  mkdir -p "$dir"; chmod 700 "$dir"
  echo 'This puts ApplyJet on your computer. It takes about a minute, and the app opens by itself.'

  # A computer that has ApplyJet already goes on with the Python that it has.
  python="$dir/py/bin/python"
  works "$python" || python="$dir/python/bin/python3"
  if ! works "$python"; then
    get_python || true
    works "$python" || python="$(find_python)"
    [ -n "$python" ] || stop "Python could not be put on this computer. $why"
  fi
  tell "{\"step\":\"$at\"}"; at=program

  load "$url/api/agent/join/$ticket/app" "$dir/app.zip" || stop 'The program could not be loaded.'
  rm -rf "$dir/first"
  "$python" -m zipfile -e "$dir/app.zip" "$dir/first" || stop 'The program could not be unpacked. Is the disk full?'
  trap - EXIT # from here on the program says itself what happens
  GRADHARBOUR_TICKET="$ticket" "$python" -X utf8 "$dir/first/gradharbour/pc.py" setup --url "$url" --zip "$dir/app.zip" </dev/null
}
main
