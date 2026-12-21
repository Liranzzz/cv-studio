import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { COOLDOWN_DAYS, urlKey } from "@/lib/types";
import { CANDIDATES_PATH, CV_DIR, findFolderForCompany, listCompanyFolders, normalizeCompany } from "./folders";
import { readIgnored, writeIgnored } from "./jobs";
import { pythonBin } from "./python";
export { seniorityFlag } from "./jobs";

export const COOLDOWN_HISTORY_PATH = path.join(CV_DIR, "_cooldown_history.json");
export const MANUAL_SOURCE = "Added by you";

export type CooldownHit = { name: string; lastApplied: string; daysAgo: number; locked: boolean };

const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));

/**
 * Optional ~/CV/_cooldown_history.json: applications that have no folder (or whose folder was deleted).
 * Accepts {"Company": "2026-05-01"}, {"Company": {"last_applied": "..."}} or [{"company": "...", "applied_at": "..."}].
 */
function readCooldownHistory(): { name: string; date: string }[] {
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(COOLDOWN_HISTORY_PATH, "utf8"));
  } catch {
    return [];
  }
  const dateOf = (v: unknown): string | undefined => {
    if (typeof v === "string") return v;
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      return [o.last_applied, o.applied_at, o.date, o.lastApplied].find((x): x is string => typeof x === "string");
    }
  };
  const rows = Array.isArray(data)
    ? data.map((e) => ({ name: String((e as Record<string, unknown>)?.company ?? ""), date: dateOf(e) }))
    : data && typeof data === "object"
      ? Object.entries(data).map(([name, v]) => ({ name, date: dateOf(v) }))
      : [];
  return rows.filter((r): r is { name: string; date: string } => Boolean(r.name && r.date && !Number.isNaN(Date.parse(r.date))));
}

/** Same 180-day check as the scanner (company folders), plus _cooldown_history.json. Most recent application wins. */
export function checkCooldown(company: string): CooldownHit | null {
  const hits: CooldownHit[] = [];
  const folder = findFolderForCompany(company, listCompanyFolders());
  // Draft folders (CV generated, never submitted) don't count; legacy folders without a tracker entry do.
  if (folder && folder.appliedAt !== null) hits.push({ name: folder.name, lastApplied: folder.appliedAt, daysAgo: folder.cooldownDaysAgo!, locked: false });

  const words = company.split(/\s+/).filter(Boolean);
  const prefixes = new Set(words.map((_, i) => normalizeCompany(words.slice(0, i + 1).join(" "))).filter((n) => n.length >= 3));
  for (const h of readCooldownHistory()) {
    if (prefixes.has(normalizeCompany(h.name))) hits.push({ name: h.name, lastApplied: h.date.slice(0, 10), daysAgo: daysSince(h.date), locked: false });
  }
  if (!hits.length) return null;
  const latest = hits.reduce((a, b) => (b.daysAgo < a.daysAgo ? b : a));
  return { ...latest, locked: latest.daysAgo < COOLDOWN_DAYS };
}

/** Fetch + clean a job page with fetch_and_clean_job_page() from ~/CV/fetch_jobs.py, so parsing matches the scanner. */
export function fetchJobPage(url: string): Promise<{ company: string; title: string; posted_age: string; raw_text: string }> {
  const code = [
    "import sys, json",
    `sys.path.insert(0, ${JSON.stringify(CV_DIR)})`,
    "import fetch_jobs as fj",
    `r = fj.fetch_and_clean_job_page(sys.argv[1], ${JSON.stringify(MANUAL_SOURCE)})`,
    "print(json.dumps(r or {'error': fj.SKIPPED[-1]['reason'] if fj.SKIPPED else 'unreadable page'}))",
  ].join("\n");
  return new Promise((resolve, reject) => {
    const proc = spawn(pythonBin(), ["-c", code, url], { cwd: CV_DIR });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("Fetching the job page timed out."));
    }, 90_000); // LinkedIn retries can take ~45s
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Couldn't start python3: ${e.message}`));
    });
    proc.on("close", () => {
      clearTimeout(timer);
      try {
        const result = JSON.parse(out.trim().split("\n").pop() ?? "");
        if (result.error) reject(new Error(result.error));
        else resolve(result);
      } catch {
        reject(new Error(err.trim().split("\n").pop() || "Couldn't parse the job page."));
      }
    });
  });
}

/** Best-effort role title from pasted JD text: prefer explicit labels, then the first short line. */
export function guessTitle(text: string): string {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l && l.length <= 100);
  const label = /^(?:job title|position|role|שם המשרה|תפקיד)\s*[:：]\s*(.+)$/i;
  return lines.find((l) => label.test(l))?.match(label)?.[1] ?? lines[0] ?? "Application";
}

export type ManualCandidate = {
  company: string;
  title: string;
  url: string;
  source: string;
  manual: true;
  added_at: string;
  age_days: 0;
  posted_age: "Added today";
  raw_text: string;
  reapply_last_applied?: string; // cooldown passed (>= 180 days)
  cooldown_override?: { last_applied: string; days_ago: number }; // added despite the cooldown
  seniority_flag: string | null; // junior / 1-4 year posting (same regex check as fetch_jobs.py)
};

/** Put the job at the top of candidates.json (replacing any entry with the same URL) and un-reject it. */
export function insertManualCandidate(entry: ManualCandidate) {
  let data: { candidates?: { url: string }[] } & Record<string, unknown>;
  try {
    data = JSON.parse(fs.readFileSync(CANDIDATES_PATH, "utf8"));
  } catch {
    data = { generated_at: null, total_scanned: 0, candidates: [] };
  }
  const clean = urlKey(entry.url);
  data.candidates = [entry, ...(data.candidates ?? []).filter((c) => urlKey(c.url) !== clean)];
  data.candidates_count = data.candidates.length;
  fs.writeFileSync(CANDIDATES_PATH, JSON.stringify(data, null, 2) + "\n");

  const ignored = readIgnored();
  if (ignored.some((e) => urlKey(e.url) === clean)) writeIgnored(ignored.filter((e) => urlKey(e.url) !== clean));
}
