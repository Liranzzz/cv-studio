#!/bin/zsh
# Launch the CV Control Center on http://localhost:3333
# - Loads ~/.zshrc so ANTHROPIC_API_KEY (used by "Approve & Generate CV") reaches the server.
# - Binds to 127.0.0.1 only: the API routes run scripts and write files in ~/CV, so they
#   must not be reachable from other devices on the network.
source ~/.zshrc >/dev/null 2>&1
cd ~/CV/dashboard && npm run dev -- -p 3333 -H 127.0.0.1
