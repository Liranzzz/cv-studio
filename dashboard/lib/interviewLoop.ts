/**
 * Proactive interview loop: shared, client-safe types and helpers.
 * No calendar: interviews are only timestamps used to surface prep before a call (T-24h / T-2h)
 * and a 60-second debrief right after it (T+5m). Storage lives in lib/server/interviewLoop.ts.
 */
import { INTERVIEW_STAGES, type InterviewStage } from "./interviewStages";

export type Interview = {
  id: string;
  company: string;
  folder: string;
  stage: InterviewStage;
  startTime: string; // ISO
  endTime: string; // ISO
  source: "gmail" | "manual";
  debriefed: boolean;
  createdAt?: string;
  /** Server-side bookkeeping: macOS notifications already shown for this interview. */
  notified?: { prep?: string; debrief?: string };
};

export type Learning = {
  id: string;
  interviewId: string | null;
  company: string;
  folder: string;
  date: string; // YYYY-MM-DD
  stage: InterviewStage;
  wentWell: string[];
  stumbledOn: string[];
  communicationTriggers: string[];
  nextRoundFocus: string;
  createdAt?: string;
};

export type PrepNudge = {
  kind: "prep";
  window: "T-24h" | "T-2h";
  interview: Interview;
  prepReady: boolean;
  prepUrl: string;
  /** The tailored CV sent to the company, when its PDF exists: /api/pdf URL. */
  cvPdfUrl: string | null;
  anchor: string | null;
};
export type DebriefNudge = { kind: "debrief"; interview: Interview };
export type Nudge = PrepNudge | DebriefNudge;

export type LoopResponse = { interviews: Interview[]; learnings: Learning[]; nudges: Nudge[] };

/** Debrief draft pulled from a saved Interview Review (no AI call). */
export type DebriefDraft = Pick<Learning, "wentWell" | "stumbledOn" | "communicationTriggers" | "nextRoundFocus">;

export const HOUR = 3_600_000;
export const DEFAULT_DURATION_MIN = 45;
export const PREP_WINDOW_MS = 24 * HOUR;
export const PREP_URGENT_MS = 2 * HOUR;
export const DEBRIEF_DELAY_MS = 5 * 60_000;
/** A debrief nudge stays up for a week after the call, then quietly expires. */
export const DEBRIEF_EXPIRY_MS = 7 * 24 * HOUR;

/** Quick chips for the debrief's communication triggers. */
export const TRIGGER_CHIPS = [
  "Rambled on long answers",
  "Spoke too fast",
  "Missing numbers / metrics",
  "Undersold my ownership",
  "Blanked on a question",
  "Too technical for the audience",
  "Weak questions at the end",
  "Nervous opening",
];

export const stageLabel = (s: InterviewStage) => INTERVIEW_STAGES.find((x) => x.id === s)?.label ?? s;
export const stageShort = (s: InterviewStage) => ({ hr: "HR", hiring_manager: "Hiring Manager", professional: "Professional", executive: "Executive" })[s] ?? s;

/** "in 1h 40m", "in 23h", "12m ago". */
export function relativeTo(iso: string, now = Date.now()): string {
  const diff = Date.parse(iso) - now;
  const abs = Math.abs(diff);
  const h = Math.floor(abs / HOUR);
  const m = Math.round((abs % HOUR) / 60_000);
  const span = h >= 24 ? `${Math.round(h / 24)}d` : h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
  return diff >= 0 ? `in ${span}` : `${span} ago`;
}

/** "Thu 24 Dec, 14:00" in the viewer's locale and timezone. */
export const whenLabel = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
