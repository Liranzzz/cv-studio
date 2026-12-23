# Security & Privacy Policy

## 100% Local-First Architecture
CV Studio is designed so your career history, personal contact details, API keys, interview recordings, and job search activity never leave your machine unless you explicitly trigger an external LLM API call.

- **Local Storage Only:** `Master_CV.md`, `CLAUDE.md`, `user_config.json`, `candidates.json`, `_tracker_status.json`, `interviews.json` (logged interview times), `interview_learnings.json` (post-interview debriefs), and all generated company folders reside strictly on your local filesystem.
- **Git Allow-List Protection:** The repository `.gitignore` blocks all personal files, generated company folders, and `.env.local` secrets by default, ensuring personal data is never accidentally committed.
- **Direct BYOK & Local Execution:** API keys are stored locally in `dashboard/.env.local` (`chmod 600`) and sent directly from `127.0.0.1` to your chosen AI provider (Anthropic, OpenAI, Google Gemini, OpenRouter, Groq), or run 100% offline via local Ollama / in-browser Whisper transcription.
- **Read-Only Email Sync:** Optional Gmail/IMAP status tracking only reads confirmation, interview, and rejection messages to update local statuses—it never sends, modifies, or deletes emails.
- **No Calendar Access:** Interview times come from read-only invite parsing or manual logging and are stored only in the git-ignored `interviews.json`. Nothing is ever written to an external calendar; optional reminders are local macOS notifications.
- **No Audio Retention:** Interview recordings uploaded or imported into Interview Review are processed for transcription and immediately discarded—only the text transcript and structured report are saved locally.

## Reporting a Vulnerability
If you discover a security issue (such as a path traversal risk, secret exposure, or unsafe file handling), please **do not** open a public issue with sensitive details. Instead, report it privately via email at **liranzzz@gmail.com** or through GitHub Security Advisories, and it will be addressed promptly.
