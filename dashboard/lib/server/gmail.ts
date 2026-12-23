import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { EmailSignal, TrackerStatus } from "@/lib/types";
import { envWithLocal } from "./envLocal";
import { CV_DIR, readTracker, writeTracker } from "./folders";
import { llmJson } from "./llm";
import { candidateName, readUserConfig } from "./userConfig";
import { pythonBin } from "./python";
import { upsertInterview } from "./interviewLoop";
import { DEFAULT_DURATION_MIN } from "@/lib/interviewLoop";
import { isInterviewStage, type InterviewStage } from "@/lib/interviewStages";

const STATE_PATH = path.join(CV_DIR, "_gmail_sync_state.json");

export type Stage1Email = { id: string; thread_id: string; folder: string; company: string; from: string; subject: string; date: string; text: string;
  /** Parsed .ics / Google Calendar invite attached to the email (sync_gmail.py), if any. */
  invite?: { start: string; end: string; summary: string } | null;
};
type Signal = EmailSignal | "OTHER";

/** Run ~/CV/sync_gmail.py (stage 1, zero tokens) and parse its one-line JSON output. */
export const EMAIL_OFF_MESSAGE = "Email sync is off (it's optional: ATS job boards work without email). Turn it on in Settings → Email Inbox Sync.";

export function runSyncScript<T>(args: string[] = []): Promise<T> {
  // Email is optional: with it switched off, only the Settings connection test / label list may run.
  if (!readUserConfig().email_enabled && !args.includes("--test") && !args.includes("--labels")) return Promise.reject(new Error(EMAIL_OFF_MESSAGE));
  return new Promise((resolve, reject) => {
    // .env.local carries the optional IMAP credentials (EMAIL_IMAP_HOST / EMAIL_ADDRESS / EMAIL_APP_PASSWORD).
    const proc = spawn(pythonBin(), [path.join(CV_DIR, "sync_gmail.py"), ...args], { cwd: CV_DIR, env: envWithLocal() });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("The Gmail scan timed out after 3 minutes."));
    }, 180_000);
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Couldn't start python3: ${e.message}`));
    });
    proc.on("close", () => {
      clearTimeout(timer);
      try {
        const data = JSON.parse(out.trim().split("\n").pop() ?? "");
        if (data.error) reject(new Error(data.error));
        else resolve(data as T);
      } catch {
        reject(new Error(err.trim().split("\n").pop() || "The Gmail scan returned no output."));
      }
    });
  });
}

const SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          signal: { type: "string", enum: ["RECEIVED", "INTERVIEW", "REJECTED", "OTHER"] },
          reason: { type: "string" },
          startTime: { type: "string" },
          endTime: { type: "string" },
          stage: { type: "string", enum: ["hr", "hiring_manager", "professional", "executive", "unknown"] },
        },
        required: ["id", "signal", "reason", "startTime", "endTime", "stage"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const INSTRUCTIONS = (name: string) => `You classify emails for ${name}'s job-application tracker. Each email below was matched to a company ${name} applied to.
For each email, decide what it says about ${name}'s own application to THAT company:
- RECEIVED: the company or its applicant tracking system confirms it received the application or that it is under review.
- INTERVIEW: an invitation to an interview, call, assignment, or a request to schedule a next step.
- REJECTED: the company decided not to move forward with the application (polite "thank you for your interest, we decided to..." emails are REJECTED).
- OTHER: anything else, including newsletters, marketing, product sign-ups, job alerts, emails about a different company, or emails not about this application.
When unsure, choose OTHER. Give a short reason (max 15 words) for each.
For INTERVIEW emails that state a concrete date AND time for the interview, also fill:
- startTime / endTime: ISO 8601 with UTC offset (e.g. 2026-12-24T14:00:00+02:00). Interpret times in the timezone the email states, else ${tz()}; resolve relative dates ("tomorrow", "Thursday") against the email's Date. Leave endTime "" if no end or duration is given.
- stage: hr (recruiter / HR screen), hiring_manager, professional (technical / home assignment / deep-dive / panel), executive (VP / C-level / founder), or unknown.
Otherwise (no concrete time, or not INTERVIEW) use "" for startTime and endTime and "unknown" for stage. Never invent a time.`;

/** Stage 2: classify the matched emails in one request with structured output. */
type Classified = { signal: Signal; reason: string; startTime?: string; endTime?: string; stage?: string };

async function classify(emails: Stage1Email[]): Promise<Map<string, Classified>> {
  const list = emails
    .map((e) => `<email id="${e.id}">\nTracked company: ${e.company}\nFrom: ${e.from}\nSubject: ${e.subject}\nDate: ${e.date}${e.invite ? `\nCalendar invite attached: ${e.invite.summary || "(untitled)"}, ${e.invite.start} to ${e.invite.end}` : ""}\n\n${e.text}\n</email>`)
    .join("\n\n");
  const parsed = await llmJson<{ results: ({ id: string } & Classified)[] }>({
    prompt: `${INSTRUCTIONS(candidateName())}\n\n${list}`,
    schema: SCHEMA,
    maxTokens: 16000,
    effort: "low",
  });
  return new Map(parsed.results.map(({ id, ...r }) => [id, r]));
}

type SyncState = { processed: Record<string, { folder: string; signal: Signal; date: string }>; last_sync: string | null };

function readState(): SyncState {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    return { processed: s.processed ?? {}, last_sync: s.last_sync ?? null };
  } catch {
    return { processed: {}, last_sync: null };
  }
}

export const lastSync = () => readState().last_sync;

export type SyncSummary = {
  scanned: number;
  matched: number;
  classified: { company: string; subject: string; signal: Signal; reason: string }[];
  updates: { folder: string; signal: EmailSignal; statusFrom: TrackerStatus | null; statusTo: TrackerStatus | null }[];
  /** Interview times saved to interviews.json from invites / scheduling emails (no calendar is touched). */
  interviews: { company: string; startTime: string; created: boolean }[];
};

const isoOrNull = (v: string | undefined) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

/**
 * Interview time from an email: the attached invite wins, else the times the classifier read from the text.
 * Sanity window: from a day before the email up to 90 days after it (filters hallucinated / stale dates).
 */
function interviewTime(e: Stage1Email, r: Classified): { start: string; end: string; stage?: InterviewStage } | null {
  const start = isoOrNull(e.invite?.start) ?? isoOrNull(r.startTime);
  if (!start) return null;
  const sent = Date.parse(e.date) || Date.now();
  const t = Date.parse(start);
  if (t < sent - 86_400_000 || t > sent + 90 * 86_400_000) return null;
  const endRaw = e.invite?.start ? isoOrNull(e.invite.end) : isoOrNull(r.endTime);
  const end = endRaw && Date.parse(endRaw) > t ? endRaw : new Date(t + DEFAULT_DURATION_MIN * 60_000).toISOString();
  return { start, end, stage: isInterviewStage(r.stage) ? r.stage : undefined };
}

/**
 * Full sync: stage 1 scan, stage 2 classification, then the tracker update. For each company the newest
 * RECEIVED / INTERVIEW / REJECTED email wins (only if newer than the one on file):
 *   INTERVIEW -> status "Interviewing" (from Applied), REJECTED -> "Rejected" (from Applied / Interviewing),
 *   RECEIVED  -> status unchanged ("📩 CV Received" badge). applied_at is never touched (the cooldown keeps its date).
 */
export async function syncGmail(): Promise<SyncSummary> {
  const stage1 = await runSyncScript<{ emails: Stage1Email[]; scanned: number }>();
  const state = readState();
  const summary: SyncSummary = { scanned: stage1.scanned, matched: stage1.emails.length, classified: [], updates: [], interviews: [] };

  if (stage1.emails.length) {
    const results = await classify(stage1.emails);
    const best = new Map<string, Stage1Email & { signal: EmailSignal }>();
    for (const e of stage1.emails) {
      const r: Classified = results.get(e.id) ?? { signal: "OTHER", reason: "not classified" };
      summary.classified.push({ company: e.company, subject: e.subject, signal: r.signal, reason: r.reason });
      // Interview time: INTERVIEW emails, or any non-rejection carrying a calendar invite. Deduped per company + day.
      if (r.signal === "INTERVIEW" || (e.invite && r.signal !== "REJECTED")) {
        const when = interviewTime(e, r);
        if (when) {
          try {
            const res = upsertInterview({ company: e.company, folder: e.folder, stage: when.stage, startTime: when.start, endTime: when.end, source: "gmail" });
            if (res.changed) summary.interviews.push({ company: e.company, startTime: res.interview.startTime, created: res.created });
          } catch {}
        }
      }
      state.processed[e.id] = { folder: e.folder, signal: r.signal, date: e.date };
      if (r.signal !== "OTHER" && e.date >= (best.get(e.folder)?.date ?? "")) best.set(e.folder, { ...e, signal: r.signal });
    }

    const tracker = readTracker();
    for (const [folder, e] of best) {
      const entry = tracker[folder];
      if (!entry || (entry.email_date && entry.email_date >= e.date)) continue;
      const from = entry.status;
      let to: TrackerStatus = from;
      if (e.signal === "INTERVIEW" && from === "Applied") to = "Interviewing";
      if (e.signal === "REJECTED" && (from === "Applied" || from === "Interviewing")) to = "Rejected";
      tracker[folder] = {
        ...entry,
        status: to,
        email_signal: e.signal,
        email_date: e.date,
        email_subject: e.subject,
        email_snippet: e.text.slice(0, 1000),
        email_from: e.from,
        email_url: e.thread_id ? `https://mail.google.com/mail/u/0/#all/${e.thread_id}` : null,
      };
      summary.updates.push({ folder, signal: e.signal, statusFrom: from, statusTo: to });
    }
    if (summary.updates.length) writeTracker(tracker);
  }

  state.last_sync = new Date().toISOString();
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + "\n");
  return summary;
}
