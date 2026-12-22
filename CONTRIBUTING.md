# Contributing to CV Studio

Thank you for helping improve CV Studio! Because this is a **100% local-first** application, please keep a few repository rules in mind:

## Local Setup
1. Clone the repository and run `./setup.sh` (creates `.venv`, installs dashboard dependencies, and sets up git-ignored local config files).
2. Start the dev server with `./start_dashboard.sh` (`http://localhost:3333`).

## Important Privacy & Git Rules
- **Allow-list `.gitignore`:** The repository `.gitignore` blocks all personal files (`Master_CV.md`, `CLAUDE.md`, `user_config.json`, `.env.local`, and generated company folders) by default. If you add a new source file, explicitly allow it in `.gitignore` (`!path/to/file`).
- **Zero Personal Data:** Never include real resumes, API keys, company folders, or personal emails in commits, tests, or screenshots.

## Submitting Changes
1. Open an Issue first for major feature ideas or architectural changes.
2. Run TypeScript checks (`cd dashboard && npx tsc --noEmit`) before opening a Pull Request.
