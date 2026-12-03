#!/bin/zsh
# Launch CV Studio on http://localhost:3333 (Ctrl+C to stop).
# - An earlier dashboard still holding the port is stopped and replaced (never an unrelated app).
# - Opens the browser as soon as Next.js reports "Ready".
# - Binds to 127.0.0.1 only: the API routes run scripts and write files, so they must not be reachable from the network.
ROOT="${0:A:h}"
PORT="${PORT:-3333}"
URL="http://localhost:$PORT"
export CV_HOME="$ROOT"
# Optional: keys exported in ~/.zshrc (e.g. ANTHROPIC_API_KEY) still reach the server; dashboard/.env.local is the usual place.
[[ -f ~/.zshrc ]] && source ~/.zshrc >/dev/null 2>&1
# The project's Python (.venv, from setup.sh) first, so scans and PDF export (weasyprint) use it.
export PATH="$ROOT/.venv/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
# WeasyPrint on Apple Silicon finds Homebrew's Pango libraries through this path.
export DYLD_FALLBACK_LIBRARY_PATH="${DYLD_FALLBACK_LIBRARY_PATH:-/opt/homebrew/lib}"

# Free the port if a previous dashboard (a node process) is still running on it.
pids=(${(f)"$(lsof -nP -t -iTCP:$PORT -sTCP:LISTEN 2>/dev/null)"})
if (( ${#pids} )); then
  for pid in $pids; do
    cmd="$(ps -p $pid -o comm= 2>/dev/null)"
    if [[ "$cmd" != *node* ]]; then
      print -u2 "Port $PORT is used by another app ($cmd, pid $pid). Close it or run: PORT=3334 $0"
      exit 1
    fi
  done
  print "Restarting CV Studio (stopping the dashboard already running on port $PORT)…"
  kill -TERM $pids 2>/dev/null
  for _ in {1..20}; do lsof -nP -t -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 || break; sleep 0.25; done
  lsof -nP -t -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 && kill -KILL $pids 2>/dev/null
fi

cd "$ROOT/dashboard" || exit 1
[[ -d node_modules ]] || { print "Installing dashboard packages (first run)…"; npm install --no-fund --no-audit || exit 1; }

opened=false
npm run dev -- -p "$PORT" -H 127.0.0.1 2>&1 | while IFS= read -r line; do
  print -r -- "$line"
  if ! $opened && [[ "$line" == *Ready* ]]; then
    opened=true
    print "\n  CV Studio is running at $URL\n"
    command -v open >/dev/null && open "$URL"
  fi
done
