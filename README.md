# CV Studio ✈️
**Local-First AI Job Triage, Tailored CV Generator & Application Radar**

CV Studio is a private, local-first workbench for job seekers. Instead of uploading your personal career history to third-party SaaS platforms, everything runs locally on your machine (`http://localhost:3333`) using your own AI API key (BYOK).

It scans your target job boards, helps you triage relevant roles, generates ATS-friendly tailored PDFs grounded strictly in your real experience, and tracks your applications via folder history and email sync.

---

## ✨ What It Does & Product Tour

The dashboard is organized into **4 focused workspaces**:

### 1. Daily Triage
* **Automated Job Scanning:** Scans your configured company career pages and ATS boards (Greenhouse, Lever, Comeet, Ashby, Workable, etc.) plus manual job links you paste in.
* **Freshness & Source Chips:** Shows when each role was posted, discovered, or alerted via email (`Posted`, `Email Alert`, `Found`).
* **Fast Triage:** Review job descriptions side-by-side, reject irrelevant roles with one click (so they never reappear), or promote promising roles into **CV Studio**.

### 2. CV Studio
* **Zero-Fabrication Tailoring:** Generates a tailored resume for a specific job description strictly from your `Master_CV.md` — never inventing employers, titles, or metrics.
* **ATS-Compliant PDF Export:** Renders clean, reverse-chronological PDFs with 1-2 bolded quantified achievements per bullet, customizable typography, and target word-count ranges.
* **Optional Cover Letters & Outreach Notes:** Unchecked by default; generate a custom cover letter or a short recruiter outreach/LinkedIn message on demand using your own voice examples.

### 3. Applied Radar
* **Application Pipeline Tracker:** Tracks every company you applied to, the tailored CV version sent, application date, and current status (`Applied`, `Interviewing`, `Rejected`, `Offer`).
* **Smart Email Sync (Gmail / IMAP):** Scans your inbox for recruiter replies, interview invites, and rejections using a zero-token pre-filter before lightweight AI classification, automatically updating your radar status.

### 4. Profile & Settings
* **AI Provider (BYOK):** Connect your **Anthropic (Claude)** or **OpenAI** API key (stored locally in `.env.local`).
* **Master CV & Writing Voice:** Upload or edit your `Master_CV.md`, set core positioning pillars, forbidden cliches, and paste sample cover letters / outreach notes so the AI matches your personal tone.
* **Import Past Applications & CVs:**
  * **Existing CV Folders:** Point CV Studio to an existing local folder of past application subfolders (via `CV_HOME`) to automatically index historical CVs and block duplicate applications.
  * **Spreadsheet / CSV Import:** Paste rows or import a CSV/Excel export of past applications to populate your tracker in seconds.
  * **90-Day Inbox Scan:** Automatically discover unlogged applications from recent confirmation emails in your inbox.
* **Job Sources Manager:** Add or toggle company career URLs with automatic ATS platform detection and live scrape testing.

---

## 🚀 Quick Onboarding (3 Minutes)

### Prerequisites
* **macOS or Linux**
* **Node.js** (v18+) and **Python 3** (v3.10+)
* An **Anthropic** or **OpenAI** API key

### Step 1: Clone & Run Setup
    git clone https://github.com/Liranzzz/cv-studio.git ~/CV
    cd ~/CV
    ./setup.sh

### Step 2: Launch the Dashboard
    ./start_dashboard.sh

Open http://localhost:3333 in your browser.

### Step 3: Complete the 4-Step In-App Checklist (Settings)
1. **Add Your AI Key:** Paste your Anthropic or OpenAI API key and click **Test**.
2. **Load Your Master CV:** Upload an existing CV (PDF/DOCX/Markdown) to convert it into `Master_CV.md` — include all roles, projects, and metrics; the AI will select and tailor the most relevant parts per job.
3. **Add Writing Context (Optional):** Add your LinkedIn URL, core career pillars, and optional voice examples for cover letters and outreach notes (`CLAUDE.md` / Settings).
4. **Connect Your History & Sources (Optional):** Import past applications from a CSV/spreadsheet, your existing CV folders, or a 90-day Gmail/IMAP scan, and add target company career pages in **Job Sources**.

---

## 📁 What Files You Control (All Git-Ignored & Private)

Your personal data never leaves your machine and is excluded from Git by default:
* `Master_CV.md` — Your complete career source of truth (roles, dates, achievements).
* `CLAUDE.md` — Your personal tailoring rules, positioning pillars, and voice guidelines.
* `user_config.json` — Your identity, LinkedIn link, email label settings, and job sources.
* `dashboard/.env.local` — Your API keys and optional email app password.
* `<Company_Name>/` — Automatically created folders storing the `JD.md`, tailored `CV.md`, exported `PDF`, cover letter, and outreach notes per application.

---

## 💰 Cost & Privacy

* **Software Cost:** **Free & Open Source** (MIT). No subscriptions, no accounts, no cloud backend.
* **AI API Cost (BYOK):** You pay only your AI provider directly per token used:
  * **Tailoring a CV + Cover Letter + Outreach Note:** ~$0.01 - $0.04 per job (depending on model choice, e.g., Claude Sonnet / Haiku or GPT-4o / mini).
  * **Inbox Sync:** Uses local keyword/sender pre-filtering first so irrelevant emails cost **$0**; classifying relevant recruiter emails costs fractions of a cent per sync.
  * **Job Board Scraping:** **$0** (runs locally via Python).
* **Telemetry:** **Off by default (`false`)**. You can optionally enable anonymous event counts (zero names, emails, or company data) in Settings.

---

## 💬 Feedback & Ideas
Found a bug or have a feature idea? Click the **Feedback** button in the top-right header of the app or open an issue on [GitHub Issues](https://github.com/Liranzzz/cv-studio/issues).
