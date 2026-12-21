// Shared between API routes and the client UI.

/**
 * Query parameters that identify a posting rather than tracking. Greenhouse-embedded careers pages use one URL for every
 * role (…/job-description/?gh_jid=123), so dropping the whole query would give different roles the same job id.
 * Keep in sync with ID_PARAMS / url_key() in fetch_jobs.py.
 */
const ID_PARAMS = new Set(["gh_jid", "jid", "jobid", "job_id", "job", "id", "posting_id", "positionid", "reqid", "req_id"]);

/** A job URL without tracking parameters: the identity behind job ids, dedupe, ignores and manual adds. */
export function urlKey(url: string): string {
  const q = (url ?? "").indexOf("?");
  if (q < 0) return url ?? "";
  const keep = url
    .slice(q + 1)
    .split("&")
    .filter((part) => {
      const [k, v] = part.split("=", 2);
      return ID_PARAMS.has(k.toLowerCase()) && Boolean(v);
    })
    .sort();
  const base = url.slice(0, q);
  return keep.length ? `${base}?${keep.join("&")}` : base;
}

export type DomainTag = "AI Agents" | "B2B SaaS" | "B2C / Consumer" | "Fintech" | "HealthTech" | "Growth / PLG";
export const DOMAIN_TAGS: DomainTag[] = ["AI Agents", "B2B SaaS", "B2C / Consumer", "Fintech", "HealthTech", "Growth / PLG"];

export type Job = {
  id: string; // stable hash of the URL
  url: string;
  company: string;
  title: string;
  source: string;
  location: string;
  postedLabel: string; // what the source said ("3 days ago", "November 20, 2026", "2026-11-20")
  postedAt: string | null; // YYYY-MM-DD the job was posted (null when the source doesn't say)
  discoveredAt: string | null; // ISO: when the scanner first saw it ("Added to System")
  alertAt: string | null; // ISO: date of the job-alert email it came from
  sourceType: "ats" | "email" | "careers" | "manual";
  ageDays: number | null; // null when the date couldn't be parsed
  stage: "0->1" | "Scale";
  tags: DomainTag[];
  summary: string;
  requirements: string[];
  reapply: { lastApplied: string; daysAgo: number } | null;
  alsoPostedAt: string[]; // URLs of duplicate postings merged into this one
  generatedFolder: string | null; // set once a CV exists for this company
  manual: boolean; // added with "+ Add Job Manually"
  seniorityFlag: string | null; // "Junior / 2-4y Role (Over-qualification risk)"
  draftFolder: string | null; // a Draft CV (not yet applied) already exists for this company
  cooldownOverride: { lastApplied: string; daysAgo: number } | null; // manually added despite the 180-day cooldown
};

export type CandidatesResponse = {
  generatedAt: string | null;
  totalScanned: number;
  skippedCount: number;
  inPipelineCount: number; // scanned jobs hidden from Triage because the company is a Draft or applied
  jobs: Job[];
};

/** A job rejected in Daily Triage (from ~/CV/_ignored_jobs.json). */
export type RejectedJob = { url: string; company: string; title: string; rejectedAt: string | null; restorable: boolean };

// "Draft" = CV generated but not submitted: no cooldown. Every other status counts as applied.
export type TrackerStatus = "Draft" | "Applied" | "Interviewing" | "Rejected" | "Archived";
export const TRACKER_STATUSES: TrackerStatus[] = ["Draft", "Applied", "Interviewing", "Rejected", "Archived"];

/** One entry of ~/CV/_tracker_status.json (older files stored just the status string). */
export type TrackerEntry = {
  status: TrackerStatus;
  applied_at: string | null; // YYYY-MM-DD; null for drafts and for legacy entries (cooldown then uses the folder date)
  job_url?: string | null;
  // Latest application email found by the Gmail sync (sync_gmail.py + /api/gmail/sync).
  email_signal?: EmailSignal | null;
  email_date?: string | null; // ISO
  email_subject?: string | null;
  email_snippet?: string | null;
  email_from?: string | null;
  email_url?: string | null; // Gmail web link to the thread
};

export type EmailSignal = "RECEIVED" | "INTERVIEW" | "REJECTED";
export type EmailInfo = { signal: EmailSignal; date: string; subject: string; snippet: string; from: string; url: string | null };

export type CompanyFolder = {
  name: string;
  lastModified: string; // ISO date
  daysAgo: number;
  hasMd: boolean;
  hasPdf: boolean;
  hasNotes: boolean;
  hasPrep: boolean; // <folder>/interview_prep.html exists (Interview Prep 🎯)
  prepAt: string | null; // ISO time interview_prep.html was last generated
  cvFiles: string[]; // "{Full Name} CV <Role>.md" (and older-named) CV files, editable in CV Studio
  status: TrackerStatus | null; // null = no tracker entry (pre-tracker folder, treated as applied)
  appliedAt: string | null; // YYYY-MM-DD the cooldown counts from; null for drafts
  cooldownDaysAgo: number | null; // days since appliedAt; null for drafts (never locked)
  jobUrl: string | null; // the posting, for the "Open Job Posting" link in CV Studio
  email: EmailInfo | null; // latest application email signal from the Gmail sync
};

export const COOLDOWN_DAYS = 180;

/** Result of the zero-token CV check after tailoring (lib/server/cvValidate.ts). */
export type CvCheck = { ok: boolean; repaired: boolean; violations: string[] };
/** One line for the UI: "" when clean, otherwise what was auto-fixed / what still needs a look. */
export function cvCheckNote(v?: CvCheck | null): string {
  if (!v) return "";
  if (v.ok) return v.repaired ? " 🛡️ CV check: issues auto-fixed (headings, numbers or bold metrics)." : "";
  return ` ⚠️ CV check: ${v.violations.length} issue(s) left, please review in the editor: ${v.violations.join(" ")}`;
}

/** Current CV file naming (CLAUDE.md §5.2): "{Full Name} CV Senior AI Product Manager.md", spaces only. */
export const SPACE_NAMED_CV_RE = /^([^_\-]+ )?CV [\p{L}\p{M}\p{N} ]+\.md$/u;

/** "Jane Doe CV Senior AI Product Manager.md" / "Liran_Zehavi_CV_-_Senior_AI_PM.md" / "cv_tailored_pango_pm.md" -> the role part. */
export function cvRoleLabel(file: string): string {
  return (
    file
      .replace(/\.md$/i, "")
      .replace(/^.*?(?:^|[ _-])cv(?:_tailored)?(?=[ _-]|$)[ _-]*(?:-[ _-]*)?/i, "")
      .replace(/[_]+/g, " ")
      .trim() || file
  );
}

/** First line of a CV file created in Manual (copy-paste) AI mode before the user pastes the AI's reply. */
export const MANUAL_CV_PLACEHOLDER = "<!-- CV-STUDIO: AWAITING MANUAL AI RESPONSE -->";
export const isManualPlaceholder = (md: string) => md.trimStart().startsWith(MANUAL_CV_PLACEHOLDER);
