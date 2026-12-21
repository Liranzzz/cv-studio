import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { COOLDOWN_DAYS, SPACE_NAMED_CV_RE, TRACKER_STATUSES, type CompanyFolder, type TrackerEntry, type TrackerStatus } from "@/lib/types";

// The data folder: $CV_HOME when set (e.g. a cloned repo elsewhere), else ~/CV.
export const CV_DIR = process.env.CV_HOME ? path.resolve(process.env.CV_HOME.replace(/^~(?=\/|$)/, os.homedir())) : path.join(os.homedir(), "CV");
export const CANDIDATES_PATH = path.join(CV_DIR, "candidates.json");
export const IGNORED_PATH = path.join(CV_DIR, "_ignored_jobs.json");
export const TRACKER_PATH = path.join(CV_DIR, "_tracker_status.json");

// Same exclusions as fetch_jobs.py's get_cooldown_companies(), plus this app.
const SKIP_DIRS = new Set(["dashboard", "ui", "scripts", "__pycache__", "venv", ".venv", "node_modules", "community_watchlists", "interview_prep", "recordings"]);

// CV Markdown files the Studio can open: any .md whose name has a delimited "CV" word, e.g. the current naming
// ("Jane Doe CV <Role>.md"), the previous dashboard naming (Liran_Zehavi_CV_-_<Role>.md) and older ones such as
// "Liran Zehave CV - PM.md", "Liran Zehavi CV - Wiliot GenAI PM.md", "Liran_Zehavi_CV_Product_Lead_Yaballe.md",
// "cv_tailored_<company>_<role>.md".
export const CV_FILE_RE = /^(?!cover[ _-]?letter|personal[ _-]?note)(?:.*[ _-])?cv(?:[ _-].*)?\.md$/i;
/** Files named by the dashboard itself (CLAUDE.md §5.2, current and previous scheme); anything else matching CV_FILE_RE is an older CV. */
export const CURRENT_CV_FILE_RE = new RegExp(`${SPACE_NAMED_CV_RE.source}|^.+_CV_-_.+\\.md$`, "u");
const ANY_CV_PDF_RE = /^(?!cover[ _-]?letter)(?:.*[ _-])?cv(?:[ _-].*)?\.pdf$/i; // also older "Name CV - X.pdf" files

/** Resolve a company folder name from a request, refusing anything outside ~/CV. */
export function safeFolder(name: unknown): string {
  if (typeof name !== "string" || !name || name.includes("/") || name.includes("\\") || name.startsWith(".") || name.startsWith("_")) {
    throw new Error("Invalid folder name");
  }
  const full = path.join(CV_DIR, name);
  if (path.dirname(full) !== CV_DIR || SKIP_DIRS.has(name.toLowerCase()) || !fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Folder not found: ${name}`);
  }
  return full;
}

/** Resolve a file inside a company folder, refusing path tricks. */
export function safeFileInFolder(folder: string, file: unknown): string {
  if (typeof file !== "string" || !file || file !== path.basename(file) || file.startsWith(".")) {
    throw new Error("Invalid file name");
  }
  return path.join(safeFolder(folder), file);
}

function latestMtime(dir: string, depth = 0): number {
  let latest = fs.statSync(dir).mtimeMs;
  if (depth > 2) return latest;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const p = path.join(dir, entry.name);
    try {
      latest = Math.max(latest, entry.isDirectory() ? latestMtime(p, depth + 1) : fs.statSync(p).mtimeMs);
    } catch {
      /* unreadable entry: ignore */
    }
  }
  return latest;
}

/** Reads both formats: {"Folder": "Applied"} (legacy) and {"Folder": {"status": "Applied", "applied_at": "2026-11-29"}}. */
export function readTracker(): Record<string, TrackerEntry> {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(fs.readFileSync(TRACKER_PATH, "utf8"));
  } catch {
    return {};
  }
  const out: Record<string, TrackerEntry> = {};
  for (const [name, v] of Object.entries(raw ?? {})) {
    const o = (typeof v === "string" ? { status: v } : v ?? {}) as Partial<Omit<TrackerEntry, "status">> & { status?: string };
    // Legacy "Generated" predates Draft/Applied; those folders were created before this workflow, so count them as applied.
    const status = (o.status === "Generated" ? "Applied" : o.status) as TrackerStatus;
    if (!TRACKER_STATUSES.includes(status)) continue;
    // Keep every other field (e.g. the Gmail sync's email_*), so a status change never drops them.
    out[name] = { ...o, status, applied_at: status === "Draft" ? null : (o.applied_at ?? null), job_url: o.job_url ?? null };
  }
  return out;
}

export function writeTracker(data: Record<string, TrackerEntry>) {
  fs.writeFileSync(TRACKER_PATH, JSON.stringify(data, null, 2) + "\n");
}

export function listCompanyFolders(): CompanyFolder[] {
  const tracker = readTracker();
  const now = Date.now();
  const folders: CompanyFolder[] = [];
  for (const entry of fs.readdirSync(CV_DIR, { withFileTypes: true })) {
    const name = entry.name;
    if (!entry.isDirectory() || name.startsWith(".") || name.startsWith("_") || SKIP_DIRS.has(name.toLowerCase())) continue;
    const full = path.join(CV_DIR, name);
    let files: string[] = [];
    try {
      files = fs.readdirSync(full);
    } catch {
      continue;
    }
    const mtime = latestMtime(full);
    const cvFiles = files.filter((f) => CV_FILE_RE.test(f)).sort();
    const tracked = tracker[name];
    const appliedAt = tracked?.status === "Draft" ? null : (tracked?.applied_at ?? new Date(mtime).toISOString().slice(0, 10));
    folders.push({
      name,
      lastModified: new Date(mtime).toISOString(),
      daysAgo: Math.floor((now - mtime) / 86_400_000),
      hasMd: cvFiles.length > 0,
      hasPdf: files.some((f) => ANY_CV_PDF_RE.test(f)),
      hasNotes: files.includes("Personal_Note.md") || files.includes("personal_notes.txt"),
      hasPrep: files.includes("interview_prep.html"),
      prepAt: files.includes("interview_prep.html") ? fs.statSync(path.join(full, "interview_prep.html")).mtime.toISOString() : null,
      cvFiles,
      status: tracked?.status ?? null,
      appliedAt,
      cooldownDaysAgo: appliedAt === null ? null : Math.max(0, Math.floor((now - Date.parse(appliedAt)) / 86_400_000)),
      jobUrl: tracked?.job_url ?? null,
      email:
        tracked?.email_signal && tracked.email_date
          ? {
              signal: tracked.email_signal,
              date: tracked.email_date,
              subject: tracked.email_subject ?? "",
              snippet: tracked.email_snippet ?? "",
              from: tracked.email_from ?? "",
              url: tracked.email_url ?? null,
            }
          : null,
    });
  }
  return folders.sort((a, b) => b.lastModified.localeCompare(a.lastModified));
}

// --- Company-name matching (mirrors normalize_company + word-prefix matching in fetch_jobs.py) ---

export function normalizeCompany(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(inc|ltd|corp|co|ai|technologies|tech|io|labs|israel|group)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

/** Find the existing folder for a company: full name first, then shorter leading word groups. */
export function findFolderForCompany(company: string, folders: CompanyFolder[]): CompanyFolder | null {
  const byNorm = new Map<string, CompanyFolder>();
  for (const f of folders) {
    const n = normalizeCompany(f.name);
    if (n.length >= 3 && !byNorm.has(n)) byNorm.set(n, f);
  }
  const words = company.split(/\s+/).filter(Boolean);
  for (let k = words.length; k > 0; k--) {
    const hit = byNorm.get(normalizeCompany(words.slice(0, k).join(" ")));
    if (hit) return hit;
  }
  return null;
}

/** Inside the 180-day cooldown. Drafts are never locked. */
export function isLocked(folder: CompanyFolder) {
  return folder.cooldownDaysAgo !== null && folder.cooldownDaysAgo < COOLDOWN_DAYS;
}

export const isDraft = (folder: CompanyFolder) => folder.status === "Draft";

/** Folder name per CLAUDE.md §5.1, e.g. "Sympera AI" -> "Sympera_AI". */
export function folderNameFor(company: string) {
  return company.replace(/[^A-Za-z0-9 .&+-]/g, "").trim().replace(/\s+/g, "_") || "Unknown_Company";
}

/**
 * Writing files bumps a folder's modified date, which is the cooldown clock for tracker entries without applied_at.
 * Call before rewriting a CV so the write never restarts (or starts) a cooldown. Draft stays Draft.
 */
export function pinCooldownClock(folder: string) {
  const before = listCompanyFolders().find((f) => f.name === folder);
  const tracker = readTracker();
  const prev = tracker[folder];
  if (before && prev?.status !== "Draft" && !prev?.applied_at && before.appliedAt) {
    tracker[folder] = { status: prev?.status ?? "Applied", applied_at: before.appliedAt, job_url: prev?.job_url ?? null };
    writeTracker(tracker);
  }
  return prev;
}
