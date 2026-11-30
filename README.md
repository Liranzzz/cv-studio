# CV Control Center

A local-first job-search cockpit for product managers: it scans job boards, filters out roles you shouldn't
apply to (duplicates within 180 days, stale posts, junior roles), tailors your CV to each job with your own AI
key, and tracks every application through Drafts → Applied → Interviewing, including replies from your inbox.

Everything runs on your computer. Your CV, applications, emails and API keys never leave it (apart from the
AI requests you make with your own key).

## Quickstart

Requirements: macOS or Linux, Python 3.10+, Node.js 20+, and for PDFs `pandoc` + `poppler`
(macOS: `brew install pandoc poppler`).

```bash
git clone <this repo> ~/CV
cd ~/CV
./setup.sh
```

`setup.sh` creates your local files from the templates (it never overwrites them), installs dependencies and
opens **http://localhost:3333**. Then go to **Settings** and follow the 4 steps:

1. **Connect AI Key**: Anthropic Claude or OpenAI (stored in `dashboard/.env.local`).
2. **Import / Build Master CV**: upload your current CV (PDF, DOCX, TXT or MD); it becomes `Master_CV.md`, the
   knowledge bank every tailored CV is built from. Review it and save.
3. **Import Past Applications**: paste `Company, YYYY-MM-DD, Status` lines, upload a CSV, or scan the last 90
   days of your inbox, so the 180-day cooldown works from day one.
4. **Configure Target Roles & Sources**: role titles, negative keywords, and job sources (paste any careers or
   ATS board URL: Greenhouse, Lever, Ashby, Workable, Comeet, or a plain careers page).

Next time, start it with `./setup.sh` again (fast once installed) or
`CV_HOME=~/CV npm --prefix dashboard run dev -- -p 3333 -H 127.0.0.1`.
The data folder defaults to `~/CV`; set `CV_HOME` to keep it elsewhere.

## Email sync

The Applied & Cooldown Radar can read replies to your applications (received / interview / rejected) and update
statuses for you. It only ever reads mail. Two ways to connect:

- **IMAP** (simplest): Settings → Email Inbox Sync → IMAP, with a Gmail or Outlook *app password*.
- **Gmail sign-in**: the Google OAuth connection used for job-alert emails (`~/.gmail-mcp`).

Point the sync at one label/folder (e.g. `Job Search`); the settings page gives you a ready-made Gmail filter
query and Outlook rule keywords to fill it automatically.

## What stays private

`.gitignore` is an allow-list: only the app's code and the `*.example.*` templates can be committed. Your
`Master_CV.md`, `CLAUDE.md`, `user_config.json`, company folders, trackers, scan results and
`dashboard/.env.local` are always ignored.

**Anonymous usage pulse (off by default, opt-in).** If you tick the opt-in box in Settings and a telemetry endpoint is configured, the app sends anonymous event counts
(`install_initialized`, `cv_generated`, `application_applied`, `gmail_synced`, `job_source_added`) with a random
install ID, the app version and the OS. No names, emails, CV text, company names or URLs. Change it any time in
Settings → Privacy & Feedback.

## Feedback

Use **💬 Feedback** in the top bar (it opens a GitHub issue on the repo set as
`feedback_repo_url`).

## Files

| File | What it is |
| --- | --- |
| `fetch_jobs.py` | Job scanner (boards, ATS APIs, alert emails) → `candidates.json` |
| `sync_gmail.py` | Read-only inbox scan for application replies and history |
| `cv_config.py` | Reads `user_config.json` (shared by the scripts and the dashboard) |
| `style.css` | PDF styling (font and size are set in Settings) |
| `CLAUDE.example.md` | Starter tailoring rules → your `CLAUDE.md` |
| `Master_CV.example.md` | Starter master CV structure → your `Master_CV.md` |
| `user_config.example.json` | Starter settings → your `user_config.json` |
| `dashboard/` | The Next.js app (http://localhost:3333) |
