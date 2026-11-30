import fs from "node:fs";
import path from "node:path";
import { CV_DIR, findFolderForCompany, folderNameFor, listCompanyFolders, readTracker, writeTracker } from "@/lib/server/folders";
import { llmJson } from "@/lib/server/llm";
import { runPythonJson } from "@/lib/server/settings";
import { candidateName } from "@/lib/server/userConfig";
import type { TrackerStatus } from "@/lib/types";

type Row = { company: string; date: string; status: TrackerStatus; evidence?: string; existing?: string | null; folderOnly?: string | null; error?: string };
const STATUSES: TrackerStatus[] = ["Applied", "Interviewing", "Rejected", "Archived"];

function normStatus(s: string): TrackerStatus {
  const hit = STATUSES.find((x) => x.toLowerCase() === s.trim().toLowerCase());
  if (hit) return hit;
  if (/interview/i.test(s)) return "Interviewing";
  if (/reject|declin|no\b/i.test(s)) return "Rejected";
  return "Applied";
}

function normDate(s: string): string | null {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t))) return t;
  const d = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(t); // 25/11/2026 (day first)
  if (d) return `${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`;
  const parsed = Date.parse(t);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString().slice(0, 10);
}

/** Mark rows whose company already has a folder (and so already counts for the cooldown). */
function withExisting(rows: Row[]): Row[] {
  const folders = listCompanyFolders();
  const tracker = readTracker();
  return rows.map((r) => {
    const f = findFolderForCompany(r.company, folders);
    // existing: already tracked (skipped on import). folderOnly: a pre-tracker folder; importing adds its application date.
    return { ...r, existing: f && tracker[f.name] ? f.name : null, folderOnly: f && !tracker[f.name] ? f.name : null };
  });
}

/** "Company, YYYY-MM-DD, Status" per line (CSV; a header row and quotes are fine). */
function parseLines(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.match(/("([^"]|"")*"|[^,;\t]+)/g)?.map((c) => c.trim().replace(/^"|"$/g, "").replace(/""/g, '"')) ?? [];
    if (!cells.length || !cells[0] || /^company$/i.test(cells[0])) continue;
    const date = normDate(cells[1] ?? "");
    rows.push({ company: cells[0], date: date ?? "", status: normStatus(cells[2] ?? "Applied"), error: date ? undefined : "Missing or unreadable date (use YYYY-MM-DD)" });
  }
  return rows;
}

const SCAN_SCHEMA = {
  type: "object",
  properties: {
    applications: {
      type: "array",
      items: {
        type: "object",
        properties: {
          company: { type: "string" },
          date: { type: "string", description: "YYYY-MM-DD of the application (or of the earliest email about it)" },
          status: { type: "string", enum: ["Applied", "Interviewing", "Rejected"] },
          evidence: { type: "string", description: "max 12 words, e.g. the subject line" },
        },
        required: ["company", "date", "status", "evidence"],
        additionalProperties: false,
      },
    },
  },
  required: ["applications"],
  additionalProperties: false,
};

/** Scan the last N days of mail (sync_gmail.py --history) and let the AI list the companies applied to. */
async function scanInbox(days: number): Promise<Row[]> {
  const { emails } = await runPythonJson<{ emails: { id: string; from: string; to: string; subject: string; date: string; text: string; sent: boolean }[] }>(
    "sync_gmail.py",
    ["--history", String(days)],
    240_000, // Gmail's per-minute quota can make this take ~1-2 minutes
  );
  if (!emails.length) return [];
  const name = candidateName();
  const list = emails
    .map((e) => `<email sent_by_me="${e.sent}">\nFrom: ${e.from}\nTo: ${e.to}\nSubject: ${e.subject}\nDate: ${e.date}\n\n${e.text}\n</email>`)
    .join("\n\n");
  const { applications } = await llmJson<{ applications: { company: string; date: string; status: TrackerStatus; evidence: string }[] }>({
    prompt: `These are emails from ${name}'s mailbox. List every company ${name} applied to for a job, one entry per company.
Count only real applications: an application confirmation, a recruiter or ATS email about ${name}'s candidacy, an interview invitation, a rejection, or an application email ${name} sent.
Ignore job alerts, newsletters, marketing and recruiter cold outreach with no application. Use the company's plain name (not the ATS vendor).
status: Rejected if a rejection arrived, else Interviewing if an interview was offered, else Applied. date: when the application happened.

${list}`,
    schema: SCAN_SCHEMA,
    maxTokens: 16000,
    effort: "medium",
  });
  const byCompany = new Map<string, Row>();
  for (const a of applications) {
    const key = a.company.trim().toLowerCase();
    const prev = byCompany.get(key);
    const date = normDate(a.date) ?? "";
    // Keep the earliest date (the application) and the most advanced status.
    const rank = (s: TrackerStatus) => STATUSES.indexOf(s);
    byCompany.set(key, {
      company: a.company.trim(),
      date: prev && prev.date && prev.date < date ? prev.date : date,
      status: prev && rank(prev.status) > rank(a.status) ? prev.status : a.status,
      evidence: a.evidence,
    });
  }
  return [...byCompany.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/** Create the company folder (if needed) and a tracker entry with the application date: the 180-day cooldown starts now. */
function commit(rows: Row[]) {
  const tracker = readTracker();
  const folders = listCompanyFolders();
  let created = 0;
  const skipped: string[] = [];
  for (const r of rows) {
    const date = normDate(r.date);
    if (!r.company?.trim() || !date) continue;
    const existing = findFolderForCompany(r.company, folders);
    const folder = existing?.name ?? folderNameFor(r.company);
    if (tracker[folder]) {
      skipped.push(r.company); // never overwrite a tracked application
      continue;
    }
    fs.mkdirSync(path.join(CV_DIR, folder), { recursive: true });
    tracker[folder] = { status: STATUSES.includes(r.status) ? r.status : "Applied", applied_at: date, job_url: null };
    created++;
  }
  writeTracker(tracker);
  return { created, skipped };
}

/** Past Applications History: {mode: "parse", text} | {mode: "scan", days} | {mode: "commit", rows}. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  try {
    if (body.mode === "parse") return Response.json({ rows: withExisting(parseLines(String(body.text ?? ""))) });
    if (body.mode === "scan") return Response.json({ rows: withExisting(await scanInbox(Math.min(365, Math.max(7, Number(body.days) || 90)))) });
    if (body.mode === "commit") return Response.json({ ok: true, ...commit(Array.isArray(body.rows) ? body.rows : []) });
    return Response.json({ error: "mode must be parse, scan or commit" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
