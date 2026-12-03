import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { EmailSignal, TrackerStatus } from "@/lib/types";
import { envWithLocal } from "./envLocal";
import { CV_DIR, readTracker, writeTracker } from "./folders";
import { llmJson } from "./llm";
import { candidateName, readUserConfig } from "./userConfig";
import { pythonBin } from "./python";

const STATE_PATH = path.join(CV_DIR, "_gmail_sync_state.json");

export type Stage1Email = { id: string; thread_id: string; folder: string; company: string; from: string; subject: string; date: string; text: string };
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
        },
        required: ["id", "signal", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

const INSTRUCTIONS = (name: string) => `You classify emails for ${name}'s job-application tracker. Each email below was matched to a company ${name} applied to.
For each email, decide what it says about ${name}'s own application to THAT company:
- RECEIVED: the company or its applicant tracking system confirms it received the application or that it is under review.
- INTERVIEW: an invitation to an interview, call, assignment, or a request to schedule a next step.
- REJECTED: the company decided not to move forward with the application (polite "thank you for your interest, we decided to..." emails are REJECTED).
- OTHER: anything else, including newsletters, marketing, product sign-ups, job alerts, emails about a different company, or emails not about this application.
When unsure, choose OTHER. Give a short reason (max 15 words) for each.`;

/** Stage 2: classify the matched emails in one request with structured output. */
async function classify(emails: Stage1Email[]): Promise<Map<string, { signal: Signal; reason: string }>> {
  const list = emails
    .map((e) => `<email id="${e.id}">\nTracked company: ${e.company}\nFrom: ${e.from}\nSubject: ${e.subject}\nDate: ${e.date}\n\n${e.text}\n</email>`)
    .join("\n\n");
  const parsed = await llmJson<{ results: { id: string; signal: Signal; reason: string }[] }>({
    prompt: `${INSTRUCTIONS(candidateName())}\n\n${list}`,
    schema: SCHEMA,
    maxTokens: 16000,
    effort: "low",
  });
  return new Map(parsed.results.map((r) => [r.id, { signal: r.signal, reason: r.reason }]));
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
};

/**
 * Full sync: stage 1 scan, stage 2 classification, then the tracker update. For each company the newest
 * RECEIVED / INTERVIEW / REJECTED email wins (only if newer than the one on file):
 *   INTERVIEW -> status "Interviewing" (from Applied), REJECTED -> "Rejected" (from Applied / Interviewing),
 *   RECEIVED  -> status unchanged ("📩 CV Received" badge). applied_at is never touched (the cooldown keeps its date).
 */
export async function syncGmail(): Promise<SyncSummary> {
  const stage1 = await runSyncScript<{ emails: Stage1Email[]; scanned: number }>();
  const state = readState();
  const summary: SyncSummary = { scanned: stage1.scanned, matched: stage1.emails.length, classified: [], updates: [] };

  if (stage1.emails.length) {
    const results = await classify(stage1.emails);
    const best = new Map<string, Stage1Email & { signal: EmailSignal }>();
    for (const e of stage1.emails) {
      const r = results.get(e.id) ?? { signal: "OTHER" as Signal, reason: "not classified" };
      summary.classified.push({ company: e.company, subject: e.subject, signal: r.signal, reason: r.reason });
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
