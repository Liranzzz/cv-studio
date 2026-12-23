# CV Studio `v1.2.0`
**Local-First AI Job Triage, Fact-Locked CV Generator, Application Radar & Interview Suite**

CV Studio is a private, local-first workbench for job seekers. Instead of uploading your personal career history to a third-party cloud service, everything runs locally on your computer (`http://localhost:3333`).

It scans dozens of company career boards, bypasses LinkedIn login walls via official ATS career pages, tailors ATS-friendly PDF resumes grounded strictly in your real experience, tracks applications without spreadsheets, and prepares & debriefs your interviews end-to-end.

---

## Architecture & Closed-Loop Pipeline

```mermaid
flowchart LR
    A[40+ ATS Boards & Gmail Label] -->|Zero-Token Scan| B(Daily Triage Inbox)
    B -->|Approve Role| C[Fact-Locked CV Engine]
    C -->|cvValidate.ts Guardrails| D[Clean ATS PDF + Dated Folder]
    D -->|Confirm Applied| E(Applied Radar: 180d Cooldown & Mail Sync)
    E -->|Invite Parsing / Logged Time| F[Proactive Interview Loop: T-24h / T-2h Prep + InterviewHUD]
    F -->|Interview Ends| G[T+5m Debrief & Interview Review]
    G -->|summarizeActiveLearnings| H(Cross-Interview Learning Loop)
    H -.->|Lessons From Previous Interviews| F
```

`Job Discovery (40+ ATS Boards & Gmail Label) → Daily Triage → Fact-Locked CV Tailoring → Applied Radar (180d Cooldown & Mail Sync) → Proactive Interview Loop (T-24h / T-2h Prep Surfacing + InterviewHUD) → T+5m Debrief & Interview Review → Cross-Interview Learning Loop`

### How Zero-Hallucination Fact-Locking Works
AI is the core intelligence engine behind tailoring and interview prep—CV Studio wraps it in deterministic guardrails before saving or rendering any document:

```text
Master_CV.md (Locked Source of Truth)
   │
   ▼  LLM Tailoring (Dynamic depth & JD terminology alignment)
Generated CV Markdown
   │
   ▼  cvValidate.ts (Zero-token post-generation audit)
   ├── 1. Verifies all ## headings & role dates match Master_CV.md verbatim
   ├── 2. Extracts all numbers, %, currencies & timeframes — flags any ungrounded metric
   ├── 3. Enforces pure ASCII characters (e.g., AI, H.I.T.) & strips forbidden URLs
   └── 4. Auto-runs one targeted repair pass if any check fails
   │
   ▼
Production-Ready PDF (~/CV/<Company>/<Full Name> CV <Role>.pdf)
```

---



> All data below is a fictional demo profile (Maya Ben-Ami and made-up companies). No real resumes, companies or interviews.

**Daily Triage:** every new role from company career pages, ATS boards and your Gmail job-alert label, in one inbox.
![Daily Triage: scanned roles with source, tags and requirements](docs/screenshots/01-job-radar.png)

**CV Studio:** the tailored CV in Markdown next to its rendered PDF. Every line is checked against your Master CV before it is saved.
![CV Studio: tailored CV editor and PDF preview](docs/screenshots/02-cv-tailoring.png)

**Interview Prep:** a brief for the person you are meeting (here, a Hiring Manager round), with recall anchors. Briefs can be generated in 7 languages, including Hebrew (RTL).
![Interview Prep: interactive workspace for a Hiring Manager round](docs/screenshots/03-interview-prep.png)

**Interview Review:** a stereo recording (interviewer and you on separate channels) turned into what went well, missed opportunities from your CV, and the next round's likely questions. Runs on a local model, your own API key, or no AI.
![Interview Review: report from a locally transcribed stereo recording](docs/screenshots/04-interview-review.png)

---

## 1. What It Does (The 4 Workspaces)

The dashboard is organized into **4 tabs**:

### 1. Daily Triage (Your Job Inbox)
* **Automated Board Scanning:** Fetches open roles directly from public ATS APIs (Greenhouse, Lever, Comeet, Ashby, Workable) and tech communities, plus any job URL or text you add manually.
* **Fast Filtering:** Review job descriptions side-by-side. Reject irrelevant roles with one click (they stay hidden across future scans), or promote promising roles into **CV Studio**.

### 2. CV Studio (Tailoring & PDF Export)
* **Fact-Locked Tailoring:** Adapts your resume to a specific job description using **only** the roles, dates, and metrics in your `Master_CV.md` — never inventing experience.
* **Clean ATS PDFs:** Exports crisp, reverse-chronological PDFs with 1-2 bolded quantified achievements per bullet.
* **Optional Extras (Off by Default):** Check a box only when you want to generate a formal **Cover Letter** or a short 3-4 sentence **Personal Outreach Note** (for LinkedIn DM / recruiter email).
* **Interview Prep:** One click builds `<Company>/interview_prep.html`, an offline interactive workspace (stories, likely questions, gaps, readiness checklist) aligned with the exact CV you sent. Pick the **Interview focus** first — `HR / Recruiter Screen`, `Hiring Manager / Intro`, `Professional / Deep-Dive` or `Executive / VP / Founder` — and optionally describe the interviewer (e.g. "VP R&D — focus on AI evaluation"): the stories, questions, emergency card and terms are rebuilt for that round. Mac users can also send it to the **InterviewHUD** companion (see below).
* **Interview Review (post-interview debrief):** CV Studio → company → 🎙️ **Interview Review**. Drop the interview recording (`.m4a` / `.mp3` / `.wav` / `.webm`, up to 200 MB) or paste a transcript, and get cards for **what went well**, **missed opportunities** (CV achievements the JD wanted but you didn't mention), **communication feedback** and **3 likely next-round questions**, in your Interview Prep language (Hebrew renders right-to-left). The audio is routed by the keys you already have, so it costs the app nothing:
  * **Gemini key** → the audio goes straight to Gemini with your CV and the JD: speaker-separated transcript and report in one pass (large files use Gemini's Files API and are deleted right after).
  * **OpenAI key** → `gpt-4o-transcribe-diarize` (up to 25 MB; larger files fall back to local), then your configured provider writes the report.
  * **Claude / Ollama / No key / Manual mode** → transcribed **in the browser** with Whisper (transformers.js on WebGPU, else WebAssembly; the model downloads once from Hugging Face, the audio never leaves your computer). Stereo recordings (you and them on separate channels) separate speakers perfectly; mono recordings are separated from the content.
  * A quick **who-is-who check** (with Swap) shows the first lines before the report. In **No-AI mode**, **Copy Prompt for ChatGPT / Claude / Gemini** and paste the reply back to get the same cards.
  * Reviews are saved under `<Company>/interview_reviews/` (transcript + report; the audio is never stored). **Record on Desktop** connects to the stereo desktop recorder (see below).
  * **Desktop recorder hand-off:** the recorder app (local control API on `127.0.0.1:48921`: `GET /health`, `POST /record` with `{company, jobId, importUrl}`; launched by `cvstudio-recorder://start?company=…&jobId=…` when not running) sends the finished file to `POST /api/interview-review/import` (multipart: `audio` = .wav/.m4a/.mp3/.webm, optional `company`, `jobId` = company folder name, `stereoChannels` = `left-interviewer` | `right-interviewer`) and opens the returned `redirectUrl`. CV Studio opens that job's Interview Review and transcribes the recording right away. With `stereoChannels` the speakers are known, so the who-is-who check is skipped for local transcription. The file waits in `$TMPDIR/cv-studio-imports/` until it is pulled once (then deleted) and is removed after an hour either way.

### 3. Applied Radar (Pipeline & Cooldown Tracker)
* **Draft vs. Applied Protection:** Generating a CV saves a **Draft** first so you never accidentally lock yourself out of a company before submitting. Once you mark a role **Applied**, a **180-day cooldown** prevents duplicate applications.
* **Automatic Status Updates:** Tracks `Draft`, `Applied`, `Interviewing`, `Rejected`, and `Archived` statuses alongside the exact CV version sent.
* **Interviewing rows:** show the next interview time, **`Open Prep 🎯`** in the last 24 hours, **`Log Debrief 📝`** once the call is over, and **`+ Log Interview Time`** when no time is known yet.

### Proactive Interview Loop & Cross-Interview Learning System
Interview times are plain timestamps used to surface the right thing at the right moment. There is no calendar grid, and nothing is ever written to an external calendar.

* **Automatic Invite Parsing & Manual Time Logging (Zero Calendar-Grid Clutter):** `sync_gmail.py` parses attached `.ics` calendar invites (handling time zones, UTC, all-day and cancelled events) and the Gmail sync also reads interview times and stages from interview emails. Attached invites are preferred over email text, and a missing end time defaults to 45 minutes. Times are stored in `interviews.json`, one entry per company per day, and a synced time never overwrites one you logged yourself. You can log or change a time anytime with **`+ Log Interview Time`** (date, time, stage) in Applied Radar or on the Interview Prep / Interview Review tabs.
* **Timely Prep Reminders (`T-24h` & `T-2h`):** From 24 hours before an interview, a banner at the top of the dashboard (marked urgent in the final 2 hours) offers **`Open Interview Prep 🎯`** (or **`Generate Prep`** when none exists), **`Open Sent CV PDF 📄`**, and a one-line **Confidence & Focus Anchor** synthesized from your past debriefs. Banners can be dismissed for the session.
* **`T+5m` Post-Interview Debrief & Cross-Interview Learning Loop (`interview_learnings.json`):** From 5 minutes after the interview ends, a banner opens the **Post-Interview Debrief & Learnings 📝** drawer: quick trigger chips (e.g. "Rambled on long answers", "Missing numbers / metrics"), three concise fields (what went well, where you stumbled, focus for the next round), and **`Pull from Interview Review 🎙️`** to copy fields from a finished review with zero AI calls. Logged wins, stumbles and communication triggers feed `summarizeActiveLearnings()`, so future **Interview Prep** workspaces automatically address recurring gaps, reuse proven stories, build on earlier rounds with the same company, and adapt the emergency card and readiness checklist.
* **Native macOS Notifications:** Optional local notifications fire once at `T-2h` before and `T+5m` after each interview (checked every minute by the dashboard server, so no browser tab needs to be open). Disable them anytime with `"interview_notifications": false` in `user_config.json`.

### 4. Settings (2-Step Quick Setup)
* Organized into a calm sidebar with **Advanced Options** tucked away until you need them:
  1. **Profile & Master CV** *(Required)* — Upload your existing CV (PDF/DOCX/MD) to build `Master_CV.md` and set your **Target Roles**.
  2. **AI Engine** *(Required — includes Free / No-Key modes)* — Choose how AI runs (see below). Paste a key and the provider is detected from its prefix (`sk-ant-` Anthropic, `AIza` Gemini, `sk-or-` OpenRouter, `gsk_` Groq, `sk-` OpenAI); the **Model** list loads live from the provider (cached; **Refresh list** to update), a cost-safe model is preselected (newest Sonnet, OpenAI "sol"/"mini", Gemini Flash, first local Ollama model — never an Opus/Fable/Pro-class model), each model shows a cost tag (⚡ Budget · ⭐ Recommended · 💎 Premium), and **Custom model…** accepts any model ID.
  3. **Job Sources & Schedule** *(Optional)* — Add custom company career URLs, connect email, or enable scheduled daily scans.
  4. **Advanced & PDF Styling** *(Optional)* — Import past applications from CSV/folders, customize PDF fonts, or add writing voice examples.

---

## 2. How AI Is Used (Why It Helps & Why It Is Optional)

### What works with ZERO AI and ZERO cost:
* Scanning 40+ job boards, filtering by target roles and location, adding manual job links, exporting styled PDFs, and tracking applications in Applied Radar all run **100% locally without any AI**.

### Where AI helps:
* **CV Tailoring:** Reordering and phrasing your real bullet points from `Master_CV.md` to match each job description.
* **Email Reply Classification:** Reading matched recruiter emails to detect interview invites or rejections.

### 4 Ways to Run AI (No Paid API Key Required):
1. **No API Key — Manual Copy-Paste Mode (100% Free):** Click **Copy Full Tailoring Prompt** in CV Studio, paste it into your free web chat (ChatGPT, Claude, or Gemini), and paste the result back to render your PDF.
2. **Free-Tier API Keys (No Credit Card Required):** Get a free API key in 30 seconds from **Google AI Studio (Gemini)** or **Groq** and paste it in **Settings -> AI Engine**.
3. **Local Offline Models (Ollama):** Run open-source models (like `llama3.2` or `qwen2.5`) directly on your Mac with zero internet and zero API keys.
4. **Paid API Keys or Claude Pro CLI:** Connect **Anthropic**, **OpenAI**, **OpenRouter**, or your local `claude -p` CLI.

---

## 3. Email Sync (Gmail / IMAP) — Optional & Why It Is Useful

Connecting your email is **completely optional** — all job board scrapers work without it.

### Why connect it?
* **Auto-Detect Replies in Applied Radar:** Scans recent emails from companies you applied to and automatically updates their status when an **Application Confirmation**, **Interview Invite**, or **Rejection** arrives.
* **Job Alert Ingestion:** Pulls job links from recruiter alert emails directly into Daily Triage.

### Two Ways to Connect (Settings -> Job Sources & Schedule):
1. **IMAP with a Google App Password (Recommended — Never Expires):** Uses read-only IMAP (`imap.gmail.com`) with a 16-character Google App Password. Unlike OAuth test tokens, it never expires after 7 days.
2. **Gmail OAuth:** Connects directly via local Google OAuth credentials.

---

## 4. Button & Feature Guide (No Surprises)

* **`Run New Scan` / `Stop Scan`:** Scans your enabled job boards for roles matching your Target Roles and Location Filter. While running, the button turns into a red **Stop Scan** button that safely stops the scan and keeps every job already found.
* **`Approve & Generate CV` (in Triage):** Creates a company folder (`<Company>/`), saves the job description, and opens the role in **CV Studio** as a **Draft**.
* **`Mark as Applied` (in CV Studio):** Stamps today as your application date, adds the company to **Applied Radar**, and starts the **180-day cooldown** clock.
  The job card stays open (the status pill turns `Applied ✓ · <date>`) and a compact next-steps bar points to Outreach, Interview Prep and Interview Review.
* **Job card lifecycle tabs (CV Studio):** every job opens with four tabs, each one click away: `📄 Resume & Cover` (tailored CV edit/PDF/download plus the cover letter), `✉️ Outreach` (recruiter / hiring-manager note), `🎯 Interview Prep` (incl. InterviewHUD) and `🎙️ Interview Review`. A green ✓ marks tabs that already have content (CV PDF, note written, prep ready, review saved). Opening a job lands on its stage: Draft → Resume & Cover, Applied → Outreach, Interviewing → Interview Prep, Rejected/Archived → Interview Review (when a review exists). The **Submitted applications** list starts collapsed only on first load.
* **`Edit JD` & `Regenerate CV`:** Lets you paste or fix a job description (e.g., from behind a login wall) and re-generate your CV without losing your application history.
* **`Load Sample Job (Sandbox)`:** Creates a fictional sample job (`Sandbox_Northwind_Labs/`) so you can test CV tailoring safely and delete it afterward.
* **`Sync Gmail`:** Runs a two-stage check (free local keyword filter first, AI classification only on matched recruiter emails) and updates statuses in Applied Radar.

### InterviewHUD Companion (macOS only)

**InterviewHUD** is a separate, optional macOS menu-bar app: a discreet floating teleprompter that sits under the MacBook notch during Zoom / Meet / Teams calls. It is **completely hidden from screen sharing, screenshots and recordings**, and shows only your memory anchors in real time.

* **`Open in InterviewHUD (Mac)`** (CV Studio → company → 🎯 Interview Prep, once the prep is ready) hands the prep page to the app through a deep link:
  `interviewhud://open?path=<URL-encoded absolute path to interview_prep.html>`
  InterviewHUD loads the file immediately and switches to Pill Mode, ready for the call (`⌥ Space` expands it). The browser may ask once whether to allow opening InterviewHUD.
* **Same file, no conversion:** `interview_prep.html` already embeds `<script id="prep-data" type="application/json">` (`meta`, `emergency`, `interview`, `terms`), the format InterviewHUD reads. The page looks the same in a browser.
* **Requirements:** macOS 14+ with `InterviewHUD.app` installed in `/Applications` (build it with `./build.sh` in the InterviewHUD project). Without it, nothing opens; load the file from the HUD's 📁 button instead (CV Studio shows the path).
* **Windows, Linux and web users:** the button is disabled. Keep using **Open Interactive Workspace ↗**, the standalone HTML prep page, which works in any browser.
* **Hosted CV Studio:** if CV Studio runs online rather than on your Mac, it can't reach your disk, so the button downloads the prep file instead; drag it onto the HUD.

---

## 5. Quickstart (3 Minutes)

### Prerequisites
* **macOS** (with [Homebrew](https://brew.sh) recommended) or **Linux**
* **Node.js 20+** and **Python 3.10+** *(on macOS, `./setup.sh` automatically installs missing tools and creates an isolated `.venv`)*

### Install & Launch
    git clone https://github.com/Liranzzz/cv-studio.git ~/CV
    cd ~/CV
    ./setup.sh

`./setup.sh` creates your private local config files, sets up `.venv`, installs dashboard dependencies, and opens **http://localhost:3333** automatically.

To start the dashboard any time later:
    ./start_dashboard.sh

---

## 6. Privacy, Cost & License

* **100% Local & Git-Ignored Personal Data:** `Master_CV.md`, `CLAUDE.md`, `user_config.json`, `interviews.json`, `interview_learnings.json`, `dashboard/.env.local`, and all `<Company>/` folders stay strictly on your disk and are excluded from Git.
* **Anonymous usage pulse (on by default, one click to turn off):** CV Studio counts a few events (app started, scan completed, CV generated, application marked applied, interview prep generated, interview reviewed, Gmail synced) with a random install ID, the app version, the OS and non-identifying details (AI provider type, language codes, interview stage). It never sends names, emails, CVs, job descriptions, company names, URLs or notes, and never blocks the app (2-second timeout, silent failure). Turn it off in **Settings → Privacy & Feedback**, or set `"telemetry_enabled": false` in `user_config.json`.
* **Cost:** Free & Open Source (**MIT License**). You pay $0 in Manual/Ollama/Free-Tier modes, or pennies per CV if using paid API keys.
* **Feedback & Ideas:** Click **Feedback & Ideas** in the app header/footer or open an issue on [GitHub Issues](https://github.com/Liranzzz/cv-studio/issues).
