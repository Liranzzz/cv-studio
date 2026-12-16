# CV Studio `v1.2.0`
**Local-First AI Job Triage, Tailored CV Generator & Application Radar**

CV Studio is a private, local-first workbench for job seekers. Instead of uploading your personal career history to a third-party cloud service, everything runs locally on your computer (`http://localhost:3333`).

It scans dozens of company career boards, helps you filter relevant roles in a clean daily inbox, tailors ATS-friendly PDF resumes grounded strictly in your real experience, and tracks your applications without manual spreadsheets.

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

### 3. Applied Radar (Pipeline & Cooldown Tracker)
* **Draft vs. Applied Protection:** Generating a CV saves a **Draft** first so you never accidentally lock yourself out of a company before submitting. Once you mark a role **Applied**, a **180-day cooldown** prevents duplicate applications.
* **Automatic Status Updates:** Tracks `Draft`, `Applied`, `Interviewing`, `Rejected`, and `Archived` statuses alongside the exact CV version sent.

### 4. Settings (2-Step Quick Setup)
* Organized into a calm sidebar with **Advanced Options** tucked away until you need them:
  1. **Profile & Master CV** *(Required)* — Upload your existing CV (PDF/DOCX/MD) to build `Master_CV.md` and set your **Target Roles**.
  2. **AI Engine** *(Required — includes Free / No-Key modes)* — Choose how AI runs (see below).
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
* **`Mark as Applied` (in CV Studio):** Stamps today as your application date, moves the company to **Applied Radar**, and starts the **180-day cooldown** clock.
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

* **100% Local & Git-Ignored Personal Data:** `Master_CV.md`, `CLAUDE.md`, `user_config.json`, `dashboard/.env.local`, and all `<Company>/` folders stay strictly on your disk and are excluded from Git.
* **Anonymous usage pulse (on by default, one click to turn off):** CV Studio counts a few events (app started, scan completed, CV generated, application marked applied, interview prep generated, Gmail synced) with a random install ID, the app version, the OS and non-identifying details (AI provider type, language codes, interview stage). It never sends names, emails, CVs, job descriptions, company names, URLs or notes, and never blocks the app (2-second timeout, silent failure). Turn it off in **Settings → Privacy & Feedback**, or set `"telemetry_enabled": false` in `user_config.json`.
* **Cost:** Free & Open Source (**MIT License**). You pay $0 in Manual/Ollama/Free-Tier modes, or pennies per CV if using paid API keys.
* **Feedback & Ideas:** Click **Feedback & Ideas** in the app header/footer or open an issue on [GitHub Issues](https://github.com/Liranzzz/cv-studio/issues).
