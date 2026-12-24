/**
 * Proactive interview loop storage + nudges. Two git-ignored files in ~/CV:
 *   interviews.json           upcoming / past interview timestamps (from Gmail sync or "+ Log Interview Time")
 *   interview_learnings.json  60-second post-interview debriefs
 * Zero calendar: nothing is ever written to a calendar. Timestamps only drive in-app banners and
 * optional macOS notifications at T-2h (prep) and T+5m (debrief).
 */
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DEBRIEF_DELAY_MS,
  DEBRIEF_EXPIRY_MS,
  DEFAULT_DURATION_MIN,
  PREP_URGENT_MS,
  PREP_WINDOW_MS,
  type DebriefDraft,
  type Interview,
  type Learning,
  type Nudge,
} from "../interviewLoop";
import { INTERVIEW_STAGES, isInterviewStage, type InterviewStage } from "../interviewStages";
import { reviewStatus } from "../interviewReview";
import { CV_DIR, listCompanyFolders } from "./folders";
import { listReviews } from "./interviewReview";
import { readUserConfig } from "./userConfig";

export const INTERVIEWS_PATH = path.join(CV_DIR, "interviews.json");
export const LEARNINGS_PATH = path.join(CV_DIR, "interview_learnings.json");

// ---------- storage ----------
function readArray<T>(file: string): T[] {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(data) ? (data as T[]) : [];
  } catch {
    return [];
  }
}

function writeArray(file: string, data: unknown[]) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
const validIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const localDate = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const strList = (v: unknown, max = 8) =>
  (Array.isArray(v) ? v : [])
    .map((x) => String(x ?? "").trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, max);

export function listInterviews(folder?: string): Interview[] {
  const all = readArray<Interview>(INTERVIEWS_PATH).filter((i) => i && validIso(i.startTime) && validIso(i.endTime));
  return (folder ? all.filter((i) => i.folder === folder) : all).sort((a, b) => a.startTime.localeCompare(b.startTime));
}

export function listLearnings(folder?: string): Learning[] {
  const all = readArray<Learning>(LEARNINGS_PATH).filter((l) => l && typeof l.folder === "string");
  return (folder ? all.filter((l) => l.folder === folder) : all).sort((a, b) => b.date.localeCompare(a.date));
}

export type InterviewInput = {
  company: string;
  folder: string;
  stage?: InterviewStage;
  startTime: string;
  endTime?: string;
  source: Interview["source"];
};

/** The stage after the latest one already known for this company (HR when there is none). */
export function nextStageFor(folder: string, before?: string): InterviewStage {
  const known = listInterviews(folder).filter((i) => !before || i.startTime < before);
  const last = known.at(-1)?.stage;
  if (!last) return "hr";
  const idx = INTERVIEW_STAGES.findIndex((s) => s.id === last);
  return INTERVIEW_STAGES[Math.min(idx + 1, INTERVIEW_STAGES.length - 1)].id;
}

/**
 * Insert or update an interview, deduped by company folder + local start date.
 * A manual entry is never overwritten by a Gmail-derived one (the user knows best).
 */
export function upsertInterview(input: InterviewInput): { interview: Interview; created: boolean; changed: boolean } {
  if (!validIso(input.startTime)) throw new Error("Invalid start time");
  const startTime = new Date(input.startTime).toISOString();
  const endTime = validIso(input.endTime) && Date.parse(input.endTime) > Date.parse(startTime)
    ? new Date(input.endTime).toISOString()
    : new Date(Date.parse(startTime) + DEFAULT_DURATION_MIN * 60_000).toISOString();
  const all = readArray<Interview>(INTERVIEWS_PATH);
  const day = localDate(startTime);
  const existing = all.find((i) => i.folder === input.folder && validIso(i.startTime) && localDate(i.startTime) === day);

  if (existing) {
    if (existing.source === "manual" && input.source === "gmail") return { interview: existing, created: false, changed: false };
    const stage = input.stage && isInterviewStage(input.stage) ? input.stage : existing.stage;
    const changed = existing.startTime !== startTime || existing.endTime !== endTime || existing.stage !== stage;
    if (changed) {
      // A moved interview gets fresh reminders.
      if (existing.startTime !== startTime) existing.notified = {};
      Object.assign(existing, { startTime, endTime, stage, source: input.source });
      writeArray(INTERVIEWS_PATH, all);
    }
    return { interview: existing, created: false, changed };
  }

  const interview: Interview = {
    id: newId("int"),
    company: input.company.trim() || input.folder,
    folder: input.folder,
    stage: input.stage && isInterviewStage(input.stage) ? input.stage : nextStageFor(input.folder, startTime),
    startTime,
    endTime,
    source: input.source,
    debriefed: false,
    createdAt: new Date().toISOString(),
  };
  all.push(interview);
  writeArray(INTERVIEWS_PATH, all);
  return { interview, created: true, changed: true };
}

export function updateInterview(id: string, patch: Partial<Pick<Interview, "stage" | "startTime" | "endTime" | "debriefed">>): Interview {
  const all = readArray<Interview>(INTERVIEWS_PATH);
  const it = all.find((i) => i.id === id);
  if (!it) throw new Error("Interview not found");
  if (patch.stage !== undefined) {
    if (!isInterviewStage(patch.stage)) throw new Error("Invalid stage");
    it.stage = patch.stage;
  }
  if (patch.startTime !== undefined) {
    if (!validIso(patch.startTime)) throw new Error("Invalid start time");
    const day = localDate(patch.startTime);
    if (all.some((i) => i.id !== id && i.folder === it.folder && validIso(i.startTime) && localDate(i.startTime) === day)) {
      throw new Error("Another interview with this company is already logged that day. Edit that one instead.");
    }
    const dur = Date.parse(it.endTime) - Date.parse(it.startTime);
    it.startTime = new Date(patch.startTime).toISOString();
    it.endTime = new Date(Date.parse(it.startTime) + (dur > 0 ? dur : DEFAULT_DURATION_MIN * 60_000)).toISOString();
    it.notified = {};
  }
  if (patch.endTime !== undefined) {
    if (!validIso(patch.endTime) || Date.parse(patch.endTime) <= Date.parse(it.startTime)) throw new Error("End time must be after the start");
    it.endTime = new Date(patch.endTime).toISOString();
  }
  if (patch.debriefed !== undefined) it.debriefed = Boolean(patch.debriefed);
  // A time or stage the user edited is theirs: a later Gmail sync must not overwrite it.
  if (patch.startTime !== undefined || patch.endTime !== undefined || patch.stage !== undefined) it.source = "manual";
  writeArray(INTERVIEWS_PATH, all);
  return it;
}

export function deleteInterview(id: string) {
  const all = readArray<Interview>(INTERVIEWS_PATH);
  writeArray(INTERVIEWS_PATH, all.filter((i) => i.id !== id));
}

export type LearningInput = Partial<Omit<Learning, "id" | "createdAt">> & { folder: string };

/** Save a debrief; marks its interview as debriefed. */
export function addLearning(input: LearningInput): Learning {
  const interviews = readArray<Interview>(INTERVIEWS_PATH);
  const interview = input.interviewId ? interviews.find((i) => i.id === input.interviewId) : undefined;
  const learning: Learning = {
    id: newId("lrn"),
    interviewId: interview?.id ?? null,
    company: (input.company || interview?.company || input.folder).trim(),
    folder: input.folder,
    date: interview ? localDate(interview.startTime) : /^\d{4}-\d{2}-\d{2}$/.test(input.date ?? "") ? input.date! : localDate(new Date().toISOString()),
    stage: input.stage && isInterviewStage(input.stage) ? input.stage : (interview?.stage ?? "hr"),
    wentWell: strList(input.wentWell),
    stumbledOn: strList(input.stumbledOn),
    communicationTriggers: strList(input.communicationTriggers, 12),
    nextRoundFocus: String(input.nextRoundFocus ?? "").trim().slice(0, 600),
    createdAt: new Date().toISOString(),
  };
  if (!learning.wentWell.length && !learning.stumbledOn.length && !learning.communicationTriggers.length && !learning.nextRoundFocus) {
    throw new Error("Add at least one note before saving the debrief");
  }
  const all = readArray<Learning>(LEARNINGS_PATH);
  all.push(learning);
  writeArray(LEARNINGS_PATH, all);
  if (interview) {
    interview.debriefed = true;
    writeArray(INTERVIEWS_PATH, interviews);
  }
  return learning;
}

export function deleteLearning(id: string) {
  writeArray(LEARNINGS_PATH, readArray<Learning>(LEARNINGS_PATH).filter((l) => l.id !== id));
}

// ---------- learnings summary (fed into interview prep) ----------
const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();

/** Most frequent items (case/punctuation-insensitive), keeping the first wording seen. */
function topItems(lists: string[][], limit: number, minCount = 1): { text: string; count: number }[] {
  const counts = new Map<string, { text: string; count: number }>();
  for (const list of lists) {
    for (const item of new Set(list.map((x) => x.trim()).filter(Boolean))) {
      const k = key(item);
      if (!k) continue;
      const cur = counts.get(k);
      if (cur) cur.count++;
      else counts.set(k, { text: item, count: 1 });
    }
  }
  return [...counts.values()].filter((x) => x.count >= minCount).sort((a, b) => b.count - a.count).slice(0, limit);
}

export type LearningsSummary = {
  sameCompany: Learning[];
  recurringStumbles: { text: string; count: number }[];
  recurringTriggers: { text: string; count: number }[];
  provenStrengths: { text: string; count: number }[];
  text: string;
};

/**
 * Active learnings for a prep: prior rounds at the same company, plus the top recurring
 * cross-company stumbles/triggers and proven strengths. `text` is "" when nothing is logged.
 */
export function summarizeActiveLearnings(companyFolder?: string): LearningsSummary {
  const all = listLearnings();
  const sameCompany = companyFolder ? all.filter((l) => l.folder === companyFolder) : [];
  const recurringStumbles = topItems(all.map((l) => l.stumbledOn), 5);
  const recurringTriggers = topItems(all.map((l) => l.communicationTriggers), 5);
  const provenStrengths = topItems(all.map((l) => l.wentWell), 5);

  const lines: string[] = [];
  if (sameCompany.length) {
    lines.push("Previous rounds with this company (oldest first):");
    for (const l of [...sameCompany].reverse()) {
      const stage = INTERVIEW_STAGES.find((s) => s.id === l.stage)?.label ?? l.stage;
      lines.push(`- ${l.date}, ${stage}:`);
      if (l.wentWell.length) lines.push(`  Went well: ${l.wentWell.join("; ")}`);
      if (l.stumbledOn.length) lines.push(`  Stumbled on: ${l.stumbledOn.join("; ")}`);
      if (l.communicationTriggers.length) lines.push(`  Communication triggers: ${l.communicationTriggers.join("; ")}`);
      if (l.nextRoundFocus) lines.push(`  Planned focus for the next round: ${l.nextRoundFocus}`);
    }
  }
  const fmt = (xs: { text: string; count: number }[]) => xs.map((x) => `- ${x.text}${x.count > 1 ? ` (${x.count} interviews)` : ""}`);
  if (all.length) {
    if (recurringStumbles.length) lines.push("", `Recurring gaps across all ${all.length} debriefed interviews:`, ...fmt(recurringStumbles));
    if (recurringTriggers.length) lines.push("", "Recurring communication triggers:", ...fmt(recurringTriggers));
    if (provenStrengths.length) lines.push("", "Proven strengths (stories that landed):", ...fmt(provenStrengths));
  }
  return { sameCompany, recurringStumbles, recurringTriggers, provenStrengths, text: lines.join("\n").trim() };
}

/** One-line "Confidence & Focus Anchor" for a prep nudge, or null with no learnings yet. */
export function confidenceAnchor(folder: string): string | null {
  const s = summarizeActiveLearnings(folder);
  const lastSame = s.sameCompany[0];
  const strength = lastSame?.wentWell[0] ?? s.provenStrengths[0]?.text;
  const watch = s.recurringTriggers[0]?.text ?? s.recurringStumbles[0]?.text;
  const focus = lastSame?.nextRoundFocus;
  const parts = [strength && `Lean on: ${strength}.`, focus ? `Focus: ${focus}.` : watch && `Watch: ${watch}.`].filter(Boolean);
  return parts.length ? parts.join(" ").replace(/\.\./g, ".") : null;
}

// ---------- nudges ----------
function sentCvPdf(folder: string, cvFiles: string[]): string | null {
  for (const md of [...cvFiles].reverse()) {
    if (fs.existsSync(path.join(CV_DIR, folder, md.replace(/\.md$/, ".pdf")))) {
      return `/api/pdf?folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(md)}`;
    }
  }
  return null;
}

export function computeNudges(now = Date.now(), interviews = listInterviews()): Nudge[] {
  const folders = new Map(listCompanyFolders().map((f) => [f.name, f]));
  const nudges: Nudge[] = [];
  for (const it of interviews) {
    const start = Date.parse(it.startTime);
    const end = Date.parse(it.endTime);
    if (now < start && start - now <= PREP_WINDOW_MS) {
      const f = folders.get(it.folder);
      nudges.push({
        kind: "prep",
        window: start - now <= PREP_URGENT_MS ? "T-2h" : "T-24h",
        interview: it,
        prepReady: Boolean(f?.hasPrep),
        prepUrl: `/api/cv/interview-prep?folder=${encodeURIComponent(it.folder)}`,
        cvPdfUrl: f ? sentCvPdf(it.folder, f.cvFiles) : null,
        anchor: confidenceAnchor(it.folder),
      });
    } else if (!it.debriefed && now >= end + DEBRIEF_DELAY_MS && now <= end + DEBRIEF_EXPIRY_MS) {
      nudges.push({ kind: "debrief", interview: it });
    }
  }
  // Soonest prep first, then debriefs (most recent call first).
  return nudges.sort((a, b) =>
    a.kind !== b.kind ? (a.kind === "prep" ? -1 : 1) : a.kind === "prep" ? a.interview.startTime.localeCompare(b.interview.startTime) : b.interview.endTime.localeCompare(a.interview.endTime),
  );
}

/** Debrief draft from the latest complete Interview Review for a company (mapping only, no AI). */
export function debriefDraftFromReview(folder: string): DebriefDraft | null {
  const review = listReviews(folder).find((r) => reviewStatus(r) === "complete" && r.report);
  const rep = review?.report;
  if (!rep) return null;
  return {
    wentWell: rep.strengths.map((s) => s.point).filter(Boolean).slice(0, 4),
    stumbledOn: rep.missed_opportunities.map((m) => m.item).filter(Boolean).slice(0, 4),
    communicationTriggers: rep.communication_feedback.map((c) => c.observation).filter(Boolean).slice(0, 4),
    nextRoundFocus: rep.next_interview_questions.map((q) => q.question).filter(Boolean).slice(0, 3).join(" / "),
  };
}

// ---------- macOS notifications (optional, non-blocking) ----------
const NOTIFY_LATE_MS = 3 * 3_600_000; // never pop a stale "debrief now" hours after the call

function notificationsOn(): boolean {
  if (process.platform !== "darwin" || process.env.CV_NO_NOTIFY) return false;
  try {
    return (readUserConfig() as unknown as { interview_notifications?: boolean }).interview_notifications !== false;
  } catch {
    return true;
  }
}

function notify(title: string, message: string) {
  // argv avoids any AppleScript string escaping.
  execFile(
    "osascript",
    ["-e", "on run argv", "-e", "display notification (item 1 of argv) with title (item 2 of argv)", "-e", "end run", message, title],
    { timeout: 5000 },
    () => {},
  );
}

/** Fire each interview's T-2h prep and T+5m debrief notification at most once. */
export function tickNotifications(now = Date.now()) {
  if (!notificationsOn()) return;
  let all: Interview[];
  try {
    all = readArray<Interview>(INTERVIEWS_PATH);
  } catch {
    return;
  }
  let dirty = false;
  for (const it of all) {
    if (!validIso(it.startTime) || !validIso(it.endTime)) continue;
    const start = Date.parse(it.startTime);
    const end = Date.parse(it.endTime);
    it.notified ??= {};
    if (!it.notified.prep && now < start && start - now <= PREP_URGENT_MS) {
      const anchor = confidenceAnchor(it.folder);
      notify(`Interview with ${it.company} ${relative(start - now)}`, `Open Interview Prep 🎯 in CV Studio.${anchor ? ` ${anchor}` : ""}`);
      it.notified.prep = new Date(now).toISOString();
      dirty = true;
    }
    if (!it.notified.debrief && !it.debriefed && now >= end + DEBRIEF_DELAY_MS && now - end <= NOTIFY_LATE_MS) {
      notify(`How did ${it.company} go?`, "60-Second Interview Debrief 📝 while it's fresh. Open CV Studio.");
      it.notified.debrief = new Date(now).toISOString();
      dirty = true;
    }
  }
  if (dirty) writeArray(INTERVIEWS_PATH, all);
}

function relative(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m >= 60 ? `in ${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `in ${m}m`;
}
