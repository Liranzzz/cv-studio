import crypto from "node:crypto";
import fs from "node:fs";
import { urlKey, type CandidatesResponse, type DomainTag, type Job } from "@/lib/types";
import { CANDIDATES_PATH, IGNORED_PATH, findFolderForCompany, isDraft, isLocked, listCompanyFolders, normalizeCompany } from "./folders";

export type RawCandidate = {
  title: string;
  url: string;
  source: string;
  company?: string;
  posted_age?: string;
  age_days?: number | null; // fetch_jobs.py v3 normalizes every source's date into this
  location?: string; // set by the ATS API sources
  also_posted_at?: string[]; // duplicates merged by fetch_jobs.py
  raw_text: string;
  reapply_flag?: string | null;
  // Set by "+ Add Job Manually" (lib/server/manual.ts):
  manual?: boolean;
  added_at?: string;
  reapply_last_applied?: string;
  cooldown_override?: { last_applied: string; days_ago: number };
  seniority_flag?: string | null; // set by fetch_jobs.py / manual add; computed here for older candidates.json files
  posted_at?: string | null; // fetch_jobs.py: YYYY-MM-DD
  discovered_at?: string | null; // fetch_jobs.py: ISO, first seen
  alert_at?: string | null; // fetch_jobs.py: ISO, job-alert email date
  source_type?: "ats" | "email" | "careers";
};

// `candidate` is a snapshot of the job at reject time, so "Restore to Triage" works after a rescan dropped it.
export type IgnoredEntry = { url: string; company?: string; title?: string; rejected_at?: string; candidate?: RawCandidate };

export const jobId = (url: string) => crypto.createHash("sha1").update(urlKey(url)).digest("hex").slice(0, 12);

export function readIgnored(): IgnoredEntry[] {
  try {
    const data = JSON.parse(fs.readFileSync(IGNORED_PATH, "utf8"));
    return Array.isArray(data) ? data.filter((d) => d && typeof d.url === "string") : [];
  } catch {
    return [];
  }
}

export function writeIgnored(entries: IgnoredEntry[]) {
  // fetch_jobs.py reads this as a list of {"url": ...} objects.
  fs.writeFileSync(IGNORED_PATH, JSON.stringify(entries, null, 2) + "\n");
}

// --- Field extraction from the cleaned page text ---

const UNITS: Record<string, number> = { minute: 0, hour: 0, day: 1, week: 7, month: 30 };

/** Days since posting from "3 days ago", "1 week ago", "November 20, 2026" or "2026-11-20". */
export function parseAgeDays(label: string | undefined, now = new Date()): number | null {
  if (!label) return null;
  const rel = label.match(/(\d+)\s+(minute|hour|day|week|month)s?\s+ago/i);
  if (rel) return Number(rel[1]) * UNITS[rel[2].toLowerCase()];
  const ts = Date.parse(label);
  if (Number.isNaN(ts)) return null;
  return Math.max(0, Math.floor((now.getTime() - ts) / 86_400_000));
}

const CITIES = [
  "Tel Aviv", "Herzliya", "Ra'anana", "Raanana", "Netanya", "Kfar Saba", "Hod HaSharon", "Petah Tikva", "Petach Tikva",
  "Ramat Gan", "Givatayim", "Yokneam", "Haifa", "Rishon LeZion", "Rehovot", "Rosh HaAyin", "Bnei Brak", "Caesarea",
];

function extractLocation(text: string): string {
  // Prefer an explicit field: Secret Tel Aviv's menu lists cities, so a bare search would always say "Tel Aviv".
  const field = text.match(/(?:Location of job|Location):?\s*\n?\s*([^\n]{2,60})/)?.[1]?.trim();
  if (field && CITIES.some((c) => field.includes(c))) return field.replace(/\s*\/\s*/g, " / ");
  const hit = CITIES.find((c) => text.includes(c));
  if (hit) return hit.replace("Raanana", "Ra'anana").replace("Petach Tikva", "Petah Tikva");
  if (/center district/i.test(text)) return "Center District";
  return /remote/i.test(text) ? "Israel (Remote)" : "Israel";
}

// Requirement headings vary a lot: "Job Requirements:", "Must-Have Qualifications", "Required experience",
// "All you need is:", "To thrive in this role, you'll need:", "What you need to succeed in this role:".
const REQ_KEYWORDS =
  /(requirements?|qualifications?|required (skills|experience)|what you.ll (bring|need)|what you bring|who you are|about you|you have|looking for|must[- ]have|what it takes|you.ll need|all you need|need to succeed|experience & skills|you.re a fit)/i;
const NOT_REQ = /(preferred|nice to have|bonus|advantage|how many relevant years)/i;
const SECTION_END = /^(nice to have|bonus|advantage|preferred|benefits|what we offer|why join|about (us|the company)|perks|ideal to have|total rewards|skills required|show more|show less)/i;

function isReqHeader(line: string) {
  const l = line.replace(/^[-•*]\s*/, "");
  const headingShaped = l.length <= 70 && /^[A-Z]/.test(l) && (l.endsWith(":") || l.split(/\s+/).length <= 6);
  return headingShaped && REQ_KEYWORDS.test(l) && !NOT_REQ.test(l);
}

function extractRequirements(lines: string[]): string[] {
  const start = lines.findIndex(isReqHeader);
  if (start < 0) return [];
  const reqs: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (SECTION_END.test(line)) break;
    if (isReqHeader(line)) continue; // sub-headings such as "Required experience"
    const clean = line.replace(/^[-•*·]\s*/, "").trim();
    if (clean.length > 15) reqs.push(clean.length > 220 ? clean.slice(0, 217) + "…" : clean);
    if (reqs.length === 3) break;
  }
  return reqs;
}

const BOILERPLATE = /sign in|join now|cookie|privacy|user agreement|apply|subscribe|secret tel aviv|copyright|password/i;

function extractSummary(lines: string[], title: string, company: string): string {
  const para = lines.find(
    (l) => l.length > 90 && !BOILERPLATE.test(l) && !l.startsWith("-") && l !== title && !l.startsWith(company + " ·"),
  );
  if (!para) return "";
  const firstSentence = para.match(/^.{40,260}?[.!?](\s|$)/)?.[0]?.trim() ?? para.slice(0, 220);
  return firstSentence.length < para.length && !/[.!?]$/.test(firstSentence) ? firstSentence + "…" : firstSentence;
}

const TAG_RULES: [DomainTag, RegExp][] = [
  ["AI Agents", /\b(ai agents?|agentic|llms?|genai|generative ai|rag|conversational ai|ai-native)\b/i],
  ["B2B SaaS", /\bb2b\b|\bsaas\b|enterprise (customers|software|platform|saas)/i],
  ["B2C / Consumer", /\bb2c\b|\bconsumer (apps?|products?|subscriptions?)|mobile apps?|millions of users|shoppers?|travell?ers\b/i],
  ["Fintech", /fintech|payments? (platform|products?|flows?|solutions|infrastructure)|\bbank(ing|s)?\b|lending|insurtech|financial services|chargebacks?|payroll|merchants/i],
  ["HealthTech", /digital health|healthcare|health ?tech|clinical|clinicians?|patients?|\bmedical\b|mental health|therapy/i],
  ["Growth / PLG", /\bplg\b|product[- ]led|growth (product|team|pm)|activation|conversion funnels?|user acquisition|retention/i],
];

/** Text used for tagging: title + description, cut before benefits/perks boilerplate ("health insurance", "pension"…). */
function taggingText(title: string, text: string) {
  const cut = text.search(/\n(benefits|perks|what we offer|why join|total rewards|our benefits)/i);
  const body = (cut > 0 ? text.slice(0, cut) : text)
    .slice(0, 6000)
    .replace(/West Bank/g, "") // Secret Tel Aviv's site menu
    .split("\n")
    .filter((l) => !l.includes(" • ")) // Built In sidebar: other companies' industry lists
    .join("\n");
  return `${title}\n${body}`;
}

const ZERO_TO_ONE = /0\s*(->|→|to)\s*1|zero[- ]to[- ]one|from zero|founding|greenfield|from scratch|seed[- ]stage|series a\b|early[- ]stage|first product manager/i;

function cleanTitle(title: string) {
  return title.replace(/\s+[@|].*$/, "").trim(); // "Senior PM @ Wiliot | Grove Ventures Job Board" -> "Senior PM"
}

// --- Seniority (mirrors seniority_flag() in fetch_jobs.py; keep the two in sync) ---

export const JUNIOR_FLAG = "Junior / 2-4y Role (Over-qualification risk)";
const JUNIOR_TITLE = /\b(junior|jr\.?|associate product manager|apm|entry[- ]level|intern(ship)?)\b/i;
const JUNIOR_BODY = new RegExp(
  "(?<!mentor )(?<!mentoring )(?<!coach )(?<!coaching )(?<!manage )(?<!managing )(?<!lead )" +
    "\\b(junior product manager|associate product manager|entry[- ]level (?:role|position|product|pm)|" +
    "(?:designer|engineer|analyst|developer)s?\\b[^.\\n]{0,40}\\b(?:step|move|transition|grow)\\w* into (?:a )?product|" +
    "(?:this is a|a) junior\\b)",
  "i",
);
const LOW_YEARS = /\b(?:[0-3]\s*(?:-|–|to)\s*[1-4]|[12]\s*\+|(?:one|two)\+?)\s*(?:years?|yrs)\b/i;
const SENIOR_YEARS = /(?<![-–\d])(?<![-–\d] )(?<!to )\b(?:[4-9]|1\d)\s*(?:\+|(?:-|–|to)\s*\d+)?\s*(?:years?|yrs)\b|\b(?:four|five|six|seven)\+?\s*years\b/i;

/** Flags (never drops) postings aimed at junior / 1-4 year profiles. */
export function seniorityFlag(title: string, text: string): string | null {
  if (JUNIOR_TITLE.test(title) || JUNIOR_BODY.test(text)) return JUNIOR_FLAG;
  if (LOW_YEARS.test(text) && !SENIOR_YEARS.test(text)) return JUNIOR_FLAG;
  return null;
}

// --- Public API ---

export function loadCandidates(): CandidatesResponse {
  let data: { generated_at?: string; total_scanned?: number; skipped_count?: number; candidates?: RawCandidate[] };
  try {
    data = JSON.parse(fs.readFileSync(CANDIDATES_PATH, "utf8"));
  } catch {
    return { generatedAt: null, totalScanned: 0, skippedCount: 0, inPipelineCount: 0, jobs: [] };
  }

  const ignored = new Set(readIgnored().map((i) => urlKey(i.url)));
  const folders = listCompanyFolders();
  const byKey = new Map<string, Job>();
  const seenIds = new Set<string>(); // older candidates.json files can list the same job twice: one entry per id
  let inPipeline = 0;

  for (const c of data.candidates ?? []) {
    const url = urlKey(c.url);
    if (ignored.has(url) || seenIds.has(jobId(url))) continue;
    seenIds.add(jobId(url));
    const text = c.raw_text ?? "";
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const company = (c.company ?? "").trim() || "Unknown company";
    const title = cleanTitle(c.title);
    const folder = findFolderForCompany(company, folders);
    // Daily Triage is the untouched inbox: once the company is in the pipeline (a Draft CV, or applied and still
    // inside the cooldown) the job lives in Drafts & CV Studio / Applied & Cooldown Radar instead.
    // Exception: a job added by hand after that point (e.g. "Add anyway" past a cooldown) stays until a CV is generated.
    if (folder && (isDraft(folder) || isLocked(folder)) && !(c.manual && folder.lastModified <= (c.added_at ?? ""))) {
      inPipeline++;
      continue;
    }

    const manualAge = c.manual && c.added_at ? Math.max(0, Math.floor((Date.now() - Date.parse(c.added_at)) / 86_400_000)) : null;
    const reapplyDate = c.reapply_last_applied?.slice(0, 10);

    // Older candidates.json files have no posted_at / discovered_at / source_type: derive them.
    const scannedAt = data.generated_at ?? null;
    const ageDays = manualAge ?? (typeof c.age_days === "number" ? c.age_days : parseAgeDays(c.posted_age));
    const postedAt =
      c.manual ? null : c.posted_at ?? (ageDays !== null && scannedAt ? new Date(Date.parse(scannedAt) - ageDays * 86_400_000).toISOString().slice(0, 10) : null);
    const sourceType: Job["sourceType"] = c.manual
      ? "manual"
      : (c.source_type ?? (/comeet|greenhouse|lever|ashby|workable/i.test(c.source) ? "ats" : /gmail|alert|linkedin/i.test(c.source) ? "email" : "careers"));

    const job: Job = {
      id: jobId(url),
      url: c.url,
      company,
      title,
      source: c.source,
      location: c.location && CITIES.some((city) => c.location!.includes(city)) ? c.location : extractLocation(text),
      postedLabel: manualAge !== null ? (manualAge === 0 ? "Added today" : `Added ${manualAge} days ago`) : (c.posted_age ?? ""),
      ageDays,
      postedAt,
      discoveredAt: c.manual ? (c.added_at ?? null) : (c.discovered_at ?? scannedAt),
      alertAt: c.alert_at ?? null,
      sourceType,
      stage: ZERO_TO_ONE.test(`${title}\n${text}`) ? "0->1" : "Scale",
      tags: TAG_RULES.filter(([, re]) => re.test(taggingText(title, text))).map(([tag]) => tag),
      summary: extractSummary(lines, c.title, company),
      requirements: extractRequirements(lines),
      reapply:
        folder && !isDraft(folder) && !isLocked(folder)
          ? { lastApplied: folder.appliedAt!, daysAgo: folder.cooldownDaysAgo! }
          : !folder && reapplyDate
            ? { lastApplied: reapplyDate, daysAgo: parseAgeDays(reapplyDate) ?? 0 }
            : null,
      alsoPostedAt: [...(c.also_posted_at ?? [])],
      // An overridden cooldown means "make a new CV anyway", unless one was generated after the job was added.
      generatedFolder:
        folder && folder.hasMd && (isLocked(folder) || isDraft(folder)) && (!c.cooldown_override || folder.lastModified > (c.added_at ?? ""))
          ? folder.name
          : null,
      draftFolder: folder && folder.hasMd && isDraft(folder) ? folder.name : null,
      manual: Boolean(c.manual),
      seniorityFlag: c.seniority_flag !== undefined ? c.seniority_flag : seniorityFlag(c.title, text),
      cooldownOverride: c.cooldown_override ? { lastApplied: c.cooldown_override.last_applied, daysAgo: c.cooldown_override.days_ago } : null,
    };

    // Merge duplicate postings of the same role (e.g. one role under two LinkedIn IDs), keeping the newest.
    // Generic titles ("Senior Product Manager") are shared by different roles, so the first requirement must match too.
    const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const key = job.manual ? job.id : `${normalizeCompany(company)}|${squash(title)}|${squash(job.requirements[0] ?? job.summary).slice(0, 60)}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, job);
    } else if ((job.ageDays ?? Infinity) < (existing.ageDays ?? Infinity)) {
      byKey.set(key, { ...job, alsoPostedAt: [existing.url, ...existing.alsoPostedAt] });
    } else {
      existing.alsoPostedAt.push(job.url);
    }
  }

  // Two postings merged above can never leave two cards with one id, but guard anyway: React keys must be unique.
  const unique = new Map<string, Job>();
  for (const j of byKey.values()) if (!unique.has(j.id)) unique.set(j.id, j);

  // Manually added jobs stay pinned at the top (newest first, as stored), then everything else newest-first.
  const jobs = [...unique.values()].sort((a, b) => Number(b.manual) - Number(a.manual) || (a.manual ? 0 : (a.ageDays ?? Infinity) - (b.ageDays ?? Infinity)));
  return {
    generatedAt: data.generated_at ?? null,
    totalScanned: data.total_scanned ?? 0,
    skippedCount: data.skipped_count ?? 0,
    inPipelineCount: inPipeline,
    jobs,
  };
}

export function findRawCandidate(id: string): RawCandidate | null {
  try {
    const data = JSON.parse(fs.readFileSync(CANDIDATES_PATH, "utf8"));
    return (data.candidates as RawCandidate[]).find((c) => jobId(c.url) === id) ?? null;
  } catch {
    return null;
  }
}
