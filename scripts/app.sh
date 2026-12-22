#!/usr/bin/env bash
# OpenBooks as a desktop app: move this checkout up to the latest main, rebuild when that changed, (re)start the server on the new build,
# and open it in its own app window.
#   scripts/app.sh            launch (run it again any time: it updates first)
#   scripts/app.sh --install  add OpenBooks to the app menu / dock (Linux)
#   scripts/app.sh --stop     stop the server
# Books live in $OPENBOOKS_HOME (default ~/openbooks); logs and the server pid in ~/.local/state/openbooks.
set -euo pipefail
self=$(readlink -f "$0" 2>/dev/null || realpath "$0" 2>/dev/null || echo "$0")
root=$(cd "$(dirname "$self")/.." && pwd)
export PATH="$HOME/.bun/bin:$PATH" # app launchers start without the shell's PATH (keep /usr/bin ahead of ~/.local/bin)
export OPENBOOKS_HOME=${OPENBOOKS_HOME:-$HOME/openbooks}
base_port=${OPENBOOKS_PORT:-8765}
state=${XDG_STATE_HOME:-$HOME/.local/state}/openbooks
unit=openbooks-server.service
mkdir -p "$state" "$OPENBOOKS_HOME"
has_systemd_user() { command -v systemd-run >/dev/null && systemctl --user show-environment >/dev/null 2>&1; }
# a zombie (exited, not yet reaped by its parent) is not alive: kill -0 alone would make stop wait forever
alive() { [[ -f $state/server.pid ]] && [[ $(ps -o stat= -p "$(cat "$state/server.pid")" 2>/dev/null || true) == [^Z]* ]]; }
port_free() { ! (exec 3<>/dev/tcp/127.0.0.1/"$1") 2>/dev/null; }
is_openbooks() { curl -fs -o /dev/null "http://127.0.0.1:$1/api/vault"; }
stop() {
  if has_systemd_user && systemctl --user is-active --quiet "$unit" 2>/dev/null; then
    systemctl --user stop "$unit" >/dev/null 2>&1 || true
  fi
  if alive; then
    kill "$(cat "$state/server.pid")" 2>/dev/null && while alive; do sleep 0.1; done
  fi
  rm -f "$state/server.pid" "$state/server.port"
}

case ${1:-} in
  --stop) stop && exit ;;
  --install)
    apps=${XDG_DATA_HOME:-$HOME/.local/share}/applications
    mkdir -p "$apps"
    cat >"$apps/openbooks.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=OpenBooks
Comment=Bookkeeping, taxes and filings
Exec="$root/scripts/app.sh"
Icon=$root/apps/web/static/icon-512.png
Terminal=false
Categories=Office;Finance;
EOF
    echo "OpenBooks is in your app menu ($apps/openbooks.desktop)"
    exit ;;
esac

cd "$root"
# 1. latest main: fast-forward only, and only a tree without local edits; otherwise run what is checked out
if [[ -n $(git status --porcelain --untracked-files=no) ]]; then
  echo "openbooks: local edits here, not updating" >&2
elif ! git fetch -q origin main; then
  echo "openbooks: offline, not updating" >&2
elif ! git merge -q --ff-only origin/main 2>/dev/null; then
  echo "openbooks: this branch has its own commits, not updating" >&2
fi

# 2. rebuild when the commit changed since the last build
rev=$(git rev-parse HEAD)
if [[ $rev != "$(cat "$state/built" 2>/dev/null)" || ! -f apps/web/build/index.html ]]; then
  PUPPETEER_SKIP_DOWNLOAD=1 bun install --silent
  (cd apps/web && bunx vp build) >"$state/build.log" 2>&1 || { echo "openbooks: build failed, see $state/build.log" >&2; exit 1; }
  echo "$rev" >"$state/built"
fi

# 3. a server on the newest build (a restart locks the vault again: unlock it in the app)
port=$(cat "$state/server.port" 2>/dev/null || echo "$base_port")
if alive && { [[ $(cat "$state/server.rev" 2>/dev/null) != "$rev" ]] || ! is_openbooks "$port"; }; then
  stop
fi
if ! alive; then
  port=$base_port
  for p in $(seq "$base_port" $((base_port + 20))); do
    if port_free "$p"; then
      port=$p
      break
    fi
  done
  if has_systemd_user; then
    # Run in its own transient systemd user service so desktop launchers never kill the server when the browser command exits.
    systemctl --user stop "$unit" >/dev/null 2>&1 || true
    systemctl --user reset-failed "$unit" >/dev/null 2>&1 || true
    systemd-run --user --unit="$unit" --collect \
      --working-directory="$root" \
      --setenv="PATH=$PATH" \
      --setenv="OPENBOOKS_HOME=$OPENBOOKS_HOME" \
      --setenv="OPENBOOKS_PORT=$port" \
      --property="StandardOutput=append:$state/server.log" \
      --property="StandardError=append:$state/server.log" \
      "$(command -v bun)" apps/server/src/main.ts >/dev/null 2>&1
    systemctl --user show -p MainPID --value "$unit" >"$state/server.pid"
  else
    # in a subshell, so init adopts the server: this script execs the browser below, which would never reap it
    (OPENBOOKS_PORT="$port" nohup bun apps/server/src/main.ts >>"$state/server.log" 2>&1 </dev/null & echo $! >"$state/server.pid")
  fi
  echo "$rev" >"$state/server.rev"
  echo "$port" >"$state/server.port"
  for _ in $(seq 100); do
    is_openbooks "$port" && break
    alive || { echo "openbooks: server exited, see $state/server.log" >&2; exit 1; }
    sleep 0.1
  done
  is_openbooks "$port" || { echo "openbooks: server did not answer on :$port, see $state/server.log" >&2; exit 1; }
fi
url=http://127.0.0.1:$port

# 4. an app window (any Chromium browser), else the default browser
for b in /usr/bin/ardia helium-browser chromium google-chrome-stable google-chrome brave microsoft-edge; do
  if [[ -x $b ]] || command -v "$b" >/dev/null; then exec "$b" --app="$url" >/dev/null 2>&1; fi
done
if [[ $(uname) == Darwin ]]; then open "$url"; else xdg-open "$url"; fi
