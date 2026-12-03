# CV Studio ✈️

**Local-first AI job triage, tailored CVs and an application radar, running on your own machine with your own AI key.**

CV Studio scans the job boards you care about, shows the roles that match in one Daily Triage list, tailors your CV to each role from your real experience only, and keeps track of every application you send.

**You don't need an AI API key or Gmail to start.** Out of the box, CV Studio runs in **Manual copy-paste mode**: it builds the complete tailoring prompt, you paste it into any free AI chat (ChatGPT, Claude, Gemini), and you paste the reply back. When you want one-click generation, connect a free Gemini or Groq key, a local Ollama model, your Claude Pro/Max plan through the Claude Code CLI, or any paid API key.

### 🔒 100% local-first and private (BYOK)

- **Your data stays in your folder.** Your CV, application history, API keys and generated PDFs live in `~/CV` on your computer. There's no CV Studio account, server or cloud database.
- **AI calls go straight from your computer to the provider you choose:** Anthropic Claude, OpenAI, Google Gemini, OpenRouter, Groq, any OpenAI-compatible endpoint, your Claude Pro/Max plan via the Claude Code CLI, or **Ollama, which runs entirely offline**. In Manual mode, CV Studio makes no AI calls at all.
- **Every application is filed automatically.** Each company you apply to gets its own folder (e.g. `Acme_Robotics/`) holding the job description, the tailored `CV.md` and the exported PDF. The application date is recorded in your tracker, so before a recruiter call you can reopen exactly what you sent.
- **Telemetry is off by default.** If you opt in, it sends anonymous event counts only: no names, emails, CVs, companies or URLs.

---

## Who is this for?

**1. You're starting a job search.**
Build one structured `Master_CV.md`: import your existing PDF or DOCX, or paste your CV text. Collect roles from company ATS boards, VC job boards and your job-alert emails into a single Daily Triage list. Then tailor a CV for each role in one click instead of sending the same generic resume everywhere.

**2. You're already mid-process.**
Never lose track of which CV version went where. Every application gets its own folder, with the date it was sent recorded in your tracker. The **Applied Radar** tracks each application's status (Applied, Interviewing, Rejected, Offer), and a 180-day cooldown stops you from applying to the same company twice by accident. Optional email sync picks up recruiter replies, interview invites and rejections, so you don't have to maintain a spreadsheet.

> **Current scope:** the job scanner keeps only roles **located in Israel**, and the built-in boards and community watchlists are Israeli. CV tailoring, the Studio and the Radar work anywhere. Making location configurable is the next step; see the [roadmap](#-product-vision--roadmap).

---

## ✨ What's inside

| Workspace | What it does |
|-----------|--------------|
| **Daily Triage** | Scans company ATS boards (Greenhouse, Lever, Ashby, Workable, Comeet), VC job boards, careers pages and optional job-alert emails. Filters roles by your target titles, keywords and excluded companies, and skips any company you applied to in the last 180 days. Reject a role with one click (it won't come back), approve it to tailor a CV, or paste a job URL to add it yourself. |
| **CV Studio** | Tailors your `Master_CV.md` to the job, then checks the result automatically (see the FAQ). Edit the Markdown side by side with an ATS-friendly PDF preview. Optionally generate a cover letter or recruiter note in your own voice. New users can click **Load Sample Job (Sandbox)** to try it on a fictional posting first. |
| **Applied Radar** | Every submitted application with its date, status, CV version and cooldown. Optional Gmail or IMAP sync updates statuses from replies. |
| **Settings** | AI provider and key, Master CV import, search profile, job sources (paste any company job URL and the ATS is detected for you), email sync, PDF layout and writing voice. A 4-step setup checklist guides first-time setup. |

---

## ✅ Prerequisites

- **macOS or Linux** (on Windows, use [WSL](https://learn.microsoft.com/windows/wsl/install))
- **Python 3.9+** and **Node.js 20+**
- **Git**
- **pandoc** and **poppler**, for PDF export and for importing a PDF CV: `brew install pandoc poppler` (macOS) or `sudo apt install pandoc poppler-utils` (Debian/Ubuntu)
- **No AI key required.** Choose any one of these, and switch any time:
  - **Manual copy-paste** (the default): free, no key, works with any AI chat
  - **[Ollama](https://ollama.com):** free, local and offline (`ollama pull llama3.2`)
  - **Free-tier keys:** [Google Gemini](https://aistudio.google.com/apikey) or [Groq](https://console.groq.com/keys)
  - **Claude Pro/Max subscription:** via the [Claude Code CLI](https://github.com/anthropics/claude-code) (`claude -p`), no API key
  - **Paid API keys:** Anthropic, OpenAI, OpenRouter, or any OpenAI-compatible endpoint
- **No Gmail required.** Email sync is optional and off by default. If you turn it on, a Google or Microsoft **App Password** for IMAP doesn't expire, unlike Gmail sign-in tokens.

## 🚀 5-minute quickstart

```bash
git clone https://github.com/Liranzzz/cv-studio.git ~/CV
cd ~/CV
./setup.sh               # installs everything, creates your private files, opens the app
```

After that, start it any time with:

```bash
./start_dashboard.sh     # → http://localhost:3333
```

Then follow the **4-step checklist** on the dashboard:

1. **Choose how AI runs.** Keep **Manual copy-paste** (no key), or pick Ollama, the Claude Code CLI or an API key in Settings → AI Provider, then click **Test Connection**.
2. **Get your Master CV ready.** Import a PDF or DOCX, or paste your CV. Include every role, project and metric: the tailoring picks the most relevant parts for each job.
3. **Set your search profile.** Add your name and the roles you're targeting.
4. **Add your first job source.** Paste a company job URL in Job Sources or import a [community watchlist](community_watchlists/). Email sync is optional.

Then click **Run First Job Scan**.

---

## 📁 Files you control (all git-ignored)

| File | What it is |
|------|------------|
| `Master_CV.md` | Your complete career source of truth. CV Studio never adds facts that aren't in it. |
| `CLAUDE.md` | Your tailoring rules, positioning and voice (used with every provider, despite the name). |
| `user_config.json` | Identity, target roles, filters, job sources, email settings. |
| `dashboard/.env.local` | AI provider settings, keys and optional IMAP password. `setup.sh` creates it from [`dashboard/.env.example`](dashboard/.env.example) (which documents every option), and Settings updates it. |
| `_ats_watchlist.json` | The company ATS boards your scans check. It grows automatically as boards are discovered. |
| `<Company>/` | One folder per application: `job_description.txt`, tailored CV, PDF, and optional cover letter or note. |

---

## ❓ FAQ

**Does the AI invent experience or metrics?**
It's designed not to, and every CV is checked in code after it's generated. Your `Master_CV.md` is a closed world. Without making any AI calls, CV Studio checks each tailored CV: section headings and role headers (`Company | Title | Dates`) must match the master exactly and in order; **every number in the CV must appear in the master** (`400K` = `400,000`, `three` = `3`); and bullets must keep their key metrics. If a check fails, the AI gets one corrective pass with the exact violations. Anything still wrong is shown to you as a warning before you send anything.

**Do I need an AI API key?**
No. In **Manual copy-paste mode**, approving a job creates its folder and job description, and CV Studio shows a **Manual AI Mode (Free)** panel. Click **Copy Full Tailoring Prompt 📋** (it includes your Master CV, your rules and the job), paste it into any AI chat, then paste the reply into **Paste AI Response & Render PDF ✨**. The pasted CV gets the same fact checks as a generated one. Importing your Master CV from a PDF or DOCX works the same way. Cover letters, outreach notes and email classification need a connected provider.

**How much does it cost to run every day?**
The software is free. Finding jobs uses **no AI tokens**: scanning, filtering, deduplication and the cooldown checks are plain local code. You only pay your AI provider when you generate something (a tailored CV, cover letter or note) or classify the inbox emails that pass a keyword pre-filter. Cost depends on the model: frontier models cost more per CV, and fast or small models (Gemini Flash, Groq, Claude Haiku) cost much less. **Manual mode, Ollama and the free tiers of Gemini and Groq cost nothing.** The Claude Code CLI uses your existing Claude subscription.

**Do I need to connect Gmail?**
No. Email sync is **off by default**, and ATS board scanning works completely on its own. If you turn it on (Settings → Email Inbox Sync), it's used for two things: detecting replies for the Radar, which works with an IMAP App Password or Gmail sign-in (OAuth), and reading job-alert emails (LinkedIn, Glassdoor…) into Triage, which currently needs Gmail sign-in.

**Which AI provider should I pick?**
Any of them works. Claude and the GPT models give the strongest tailoring; with a Claude Pro or Max plan, the Claude Code CLI option uses it without an API key. Gemini and Groq are fast and have free tiers. OpenRouter gives you dozens of models with one key. Ollama keeps everything on your computer. Manual mode works with no account at all.

---

## 🧭 Product vision & roadmap

| Stage | What it is |
|-------|------------|
| **1. Now** | **Local-first, single-player AI job triage and CV Studio.** |
| **2. Community watchlists** | Shared JSON presets of public ATS boards by domain and region in [`community_watchlists/`](community_watchlists/). Import one with `python3 fetch_jobs.py --import-watchlist <file>`, or extend one with a pull request. *Started:* two Israeli presets are included. Next: configurable job locations, so presets for other regions work too. |
| **3. Privacy-preserving federated job pool** | Opt-in sharing of **public job metadata and URLs only**, never CVs or application history. Each user's machine filters the shared pool locally. |
| **4. Direct channel for recruiters and hiring managers** | Verified job postings from employers, delivered only to candidates whose local AI finds a strong match. Relevant roles reach you, and recruiter spam doesn't. |

---

## 💬 Feedback & ideas

Found a bug, or have an idea? I'd love to hear it:

- **GitHub:** [open an issue](https://github.com/Liranzzz/cv-studio/issues)
- **Email:** [liranzzz@gmail.com](mailto:liranzzz@gmail.com?subject=CV%20Studio%20Feedback)

You can also use the **Feedback & Ideas** links at the bottom of the app.

## License

[MIT](LICENSE)
