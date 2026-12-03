#!/usr/bin/env bash
# CV Studio: one-command setup. Safe to re-run: it never overwrites your personal files
# (Master_CV.md, CLAUDE.md, user_config.json, trackers, company folders, dashboard/.env.local).
#   ./setup.sh          set up, then launch http://localhost:3333
#   ./setup.sh --no-run set up only
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
export CV_HOME="$ROOT"   # the scripts and the dashboard read and write data here

say() { printf "\033[1;34m==>\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m!!\033[0m %s\n" "$*"; }
die() { printf "\033[1;31mxx\033[0m %s\n" "$*"; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }
HAS_BREW=false; has brew && HAS_BREW=true

# --- 1. System tools (installed with Homebrew when missing) ---------------------------------
say "Checking system tools"
missing=()
has node || missing+=(node)
has pandoc || missing+=(pandoc)             # Markdown -> PDF
has pdftotext || missing+=(poppler)         # reading an uploaded PDF CV
if $HAS_BREW && ! brew list --versions pango >/dev/null 2>&1; then missing+=(pango); fi  # WeasyPrint's text engine
if [ ${#missing[@]} -gt 0 ]; then
  if $HAS_BREW; then
    say "Installing with Homebrew: ${missing[*]}"
    brew install "${missing[@]}"
  else
    warn "Missing: ${missing[*]}. Install them first (Debian/Ubuntu: sudo apt install nodejs npm pandoc poppler-utils libpango-1.0-0 libpangoft2-1.0-0)."
    has node || die "Node.js 20+ is required: https://nodejs.org"
  fi
fi
node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 20 ? 1 : 0)' || die "Node.js 20+ is required (found $(node --version)). Update it: brew upgrade node"

# --- 2. Python 3.10+ in a project virtual environment (~/CV/.venv) ---------------------------
find_python() {
  local c
  for c in python3.13 python3.12 python3.11 python3.10 /opt/homebrew/bin/python3.12 /usr/local/bin/python3.12 python3; do
    if has "$c" && "$c" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then command -v "$c"; return 0; fi
  done
  return 1
}
say "Finding Python 3.10+"
PY="$(find_python || true)"
if [ -z "$PY" ]; then
  if $HAS_BREW; then
    say "Only an older Python was found ($(python3 --version 2>&1 || echo none)). Installing python@3.12 with Homebrew"
    brew install python@3.12
    PY="$(find_python || true)"
  fi
  [ -n "$PY" ] || die "Python 3.10+ is required: https://www.python.org/downloads/ (or install Homebrew from https://brew.sh and re-run)"
fi
say "Using $PY ($("$PY" --version 2>&1))"

VENV="$ROOT/.venv"
if [ -x "$VENV/bin/python3" ] && ! "$VENV/bin/python3" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then
  warn "Rebuilding .venv (it was made with Python < 3.10)"; rm -rf "$VENV"
fi
[ -x "$VENV/bin/python3" ] || "$PY" -m venv "$VENV"
say "Installing Python packages into .venv"
"$VENV/bin/python3" -m pip install --quiet --upgrade pip
"$VENV/bin/python3" -m pip install --quiet requests beautifulsoup4 pypdf python-docx weasyprint \
  google-api-python-client google-auth google-auth-httplib2 google-auth-oauthlib

# --- 3. Your private files, created from templates only when missing -------------------------
say "Creating your local files from the templates (existing files are kept)"
"$VENV/bin/python3" cv_config.py init >/dev/null           # user_config.json with a fresh anonymous install_id
[ -f Master_CV.md ] || cp Master_CV.example.md Master_CV.md # replace it in Settings → Profile & Master CV
[ -f CLAUDE.md ] || cp CLAUDE.example.md CLAUDE.md          # your tailoring rules; edit freely
[ -f _tracker_status.json ] || echo '{}' > _tracker_status.json
[ -f _ignored_jobs.json ] || echo '[]' > _ignored_jobs.json
if [ ! -f dashboard/.env.local ]; then
  # Starts in Manual (copy-paste) AI mode: no key needed. Pick an AI engine any time in Settings.
  cp dashboard/.env.example dashboard/.env.local
  chmod 600 dashboard/.env.local
fi
if [ ! -f LICENSE ]; then
  cat > LICENSE <<'MIT'
MIT License

Copyright (c) 2026 Liran Zehavi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
MIT
fi

# --- 4. Dashboard ----------------------------------------------------------------------------
say "Installing dashboard packages"
(cd dashboard && npm install --no-fund --no-audit)

if [ "${1:-}" = "--no-run" ]; then
  say "Done. Start any time with: ./start_dashboard.sh"
  exit 0
fi
exec "$ROOT/start_dashboard.sh"
