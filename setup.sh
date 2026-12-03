#!/usr/bin/env bash
# CV Control Center: one-command setup. Safe to re-run: it never overwrites your personal files.
#   ./setup.sh          set up and launch http://localhost:3333
#   ./setup.sh --no-run set up only
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
export CV_HOME="$ROOT"   # the scripts and the dashboard read and write data here

say() { printf "\033[1;34m==>\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m!!\033[0m %s\n" "$*"; }

say "Checking prerequisites"
command -v python3 >/dev/null || { echo "python3 is required (https://www.python.org/downloads/)"; exit 1; }
python3 -c "import sys; sys.exit(sys.version_info < (3, 9))" || { echo "Python 3.9+ is required (found $(python3 --version 2>&1)). https://www.python.org/downloads/"; exit 1; }
command -v npm >/dev/null || { echo "Node.js 20+ is required (https://nodejs.org)"; exit 1; }
command -v pandoc >/dev/null || warn "pandoc missing: PDF export needs it (macOS: brew install pandoc)"
command -v pdftotext >/dev/null || warn "pdftotext missing: importing a PDF CV needs it (macOS: brew install poppler)"

say "Creating your local files from the templates (existing files are kept)"
python3 cv_config.py init >/dev/null                       # user_config.json with a fresh anonymous install_id
[ -f Master_CV.md ] || cp Master_CV.example.md Master_CV.md # replace it in Profile & Settings ⚙️ → Master CV
[ -f CLAUDE.md ] || cp CLAUDE.example.md CLAUDE.md          # your tailoring rules; edit freely
[ -f _tracker_status.json ] || echo '{}' > _tracker_status.json
[ -f _ignored_jobs.json ] || echo '[]' > _ignored_jobs.json
if [ ! -f dashboard/.env.local ]; then
  # Starts in Manual (copy-paste) AI mode: no key needed. Pick a provider any time in Settings → AI Provider.
  cp dashboard/.env.example dashboard/.env.local
  chmod 600 dashboard/.env.local
fi

say "Installing Python packages"
python3 -m pip install --quiet --user requests beautifulsoup4 google-api-python-client google-auth weasyprint \
  || warn "pip install failed: install requests beautifulsoup4 google-api-python-client google-auth weasyprint manually"

say "Installing dashboard packages"
(cd dashboard && npm install --no-fund --no-audit)

if [ "${1:-}" = "--no-run" ]; then
  say "Done. Start any time with: CV_HOME=\"$ROOT\" npm --prefix dashboard run dev -- -p 3333 -H 127.0.0.1"
  exit 0
fi

say "Launching http://localhost:3333 (Ctrl+C to stop). Open Profile & Settings ⚙️ to finish setup."
( sleep 4 && (command -v open >/dev/null && open http://localhost:3333 || true) ) &
# WeasyPrint on Apple Silicon finds Homebrew's libraries through this path.
export DYLD_FALLBACK_LIBRARY_PATH="${DYLD_FALLBACK_LIBRARY_PATH:-/opt/homebrew/lib}"
# 127.0.0.1 only: the API runs scripts and writes files, so it must not be reachable from the network.
cd dashboard && exec npm run dev -- -p 3333 -H 127.0.0.1
